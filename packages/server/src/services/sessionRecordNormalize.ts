/** 디스크·REST 에서 온 세션 목표·검증·루프 기록을 정해진 모양으로 접는 함수들. */
import { parseVerificationTarget, parseVerificationAction, parseVerificationCheck, VERIFICATION_AUTOMATION } from '@vibisual/shared';
import type {
  SessionLoop,
  VerificationRun,
  VerificationDemo,
  VerificationDemoStep,
  VerificationDemoFrame,
  VerifyVerdict,
  SessionLoopContextMode,
  SessionGoal,
  SessionGoalProgress,
  SessionGoalStep,
  SessionGoalStepStatus,
} from '@vibisual/shared';
import {
  SESSION_GOAL_HISTORY_MAX,
  SESSION_GOAL_STEPS_MAX,
  SESSION_GOAL_STEP_TEXT_MAX,
  SESSION_GOAL_PAST_TEXT_MAX,
  mergeGoalSteps,
  VERIFICATION_ATTEMPTS_MAX,
  VERIFICATION_REASON_MAX,
  VERIFICATION_DEMO_STEPS_MAX,
  VERIFICATION_DEMO_STEP_TEXT_MAX,
  VERIFICATION_DEMO_LABEL_MAX,
  VERIFICATION_DEMO_EXPECTED_MAX,
  VERIFICATION_DEMO_FRAMES_MAX,
} from '@vibisual/shared';

// §4 (설정 3층) — 도구 목록 백필은 shared `backfillAgentTools` 한 곳이다 — 전역 프리셋이 빠지면 판올림 전 목록이 신규 에이전트 전부의 상한이 된다(실측 11/48).

/** §5.5 #17-17 — 디스크의 세션 목표 정규화(복원·병합 공용). 빠진 필드를 채우고 퍼센트·이력 길이를 조인다(손상 파일 하나가 UI 게이지를 망치지 않게). */
export function normalizeSessionGoal(goal: SessionGoal): SessionGoal {
  const history: SessionGoalProgress[] = Array.isArray(goal.history)
    ? goal.history.filter((h): h is SessionGoalProgress => !!h && typeof h.at === 'number')
    : [];
  // 구판 체크포인트에는 steps 가 없다(빈 배열로).
  const steps: SessionGoalStep[] = Array.isArray(goal.steps)
    ? goal.steps
        .filter((s): s is SessionGoalStep => !!s && typeof s.text === 'string')
        .slice(0, SESSION_GOAL_STEPS_MAX)
        // §5.5 #17-17 ⑰(a) — 행 표식은 `true` 만 뜻이 있다. 손상된 파일의 `"yes"` 같은 값이 참으로 읽히면
        //   목록이 통째로 한 행이 된다.
        .map((s) => {
          if (s.parallel === true || s.parallel === undefined) return s;
          const { parallel: _bad, ...rest } = s;
          return rest;
        })
    : [];
  // §5.5 #17-17 ⑰(c) — 변천 기록. 구판 파일에는 없다(키를 만들지 않는다) · 상한으로 조인다.
  const pastTexts = Array.isArray(goal.pastTexts)
    ? goal.pastTexts
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .slice(-SESSION_GOAL_PAST_TEXT_MAX)
    : [];
  const { pastTexts: _rawPast, ...base } = goal;
  return {
    ...base,
    // 구판에는 authoredBy 가 없다 — 세션 소유(자동 관리)로 본다.
    authoredBy: goal.authoredBy === 'user' ? 'user' : 'session',
    steps,
    // 단계가 있으면 저장된 숫자를 믿지 않고 체크리스트에서 다시 센다(둘이 어긋난 파일 방어).
    percent: steps.length > 0
      ? deriveGoalPercent(steps)
      : Math.max(0, Math.min(100, Math.round(goal.percent ?? 0))),
    status: goal.status ?? 'active',
    history: history.slice(Math.max(0, history.length - SESSION_GOAL_HISTORY_MAX)),
    revision: typeof goal.revision === 'number' ? goal.revision : 0,
    ...(pastTexts.length > 0 ? { pastTexts } : {}),
  };
}

/** §5.5 #17-17 ⑰(c) — 목표 문장이 바뀔 때 옛 문장을 변천 기록에 붙인다(상한을 넘으면 앞부터). 모든 경로(세션·사용자·새 명령)가 이 한 곳을 지난다 — 따로 쌓으면 기록에 구멍이 난다. */
export function pushPastText(prev: SessionGoal | undefined, oldText: string): string[] | undefined {
  const cur = prev?.pastTexts ?? [];
  const trimmed = oldText.trim();
  if (!trimmed) return cur.length > 0 ? cur : undefined;
  const next = [...cur, trimmed];
  return next.slice(Math.max(0, next.length - SESSION_GOAL_PAST_TEXT_MAX));
}

/** §5.5 #17-17 — 세션 명령에서 목표 머리글 한 줄을 뽑는다(자동 생성 전용 · 사이드바 폭 w-52 에 맞춘다). */
export function summarizeGoalSeed(command: string): string {
  const flat = command.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > GOAL_SEED_MAX ? `${flat.slice(0, GOAL_SEED_MAX).trimEnd()}…` : flat;
}

/** 자동 생성 목표 머리글의 최대 길이 — 사용자가 적거나 에이전트가 다듬은 문장에는 적용되지 않는다. */
const GOAL_SEED_MAX = 200;

/** §5.5 #17-17 — 체크리스트에서 퍼센트 파생(`done/전체`). 단계가 없으면 0. */
export function deriveGoalPercent(steps: SessionGoalStep[]): number {
  if (steps.length === 0) return 0;
  const done = steps.filter((s) => s.status === 'done').length;
  return Math.round((done / steps.length) * 100);
}

/** §5.5 #17-17 ⑧ — 본문이 같은 기존 단계의 id 를 재사용해 다시 세운다(통째로 다시 보내도 체크박스가 튀지 않게). 같은 본문이 여럿이면 앞에서부터 하나씩. */
export function rebuildGoalSteps(
  prev: SessionGoalStep[],
  incoming: GoalStepInput[],
  now: number,
): SessionGoalStep[] {
  const pool = new Map<string, SessionGoalStep[]>();
  for (const p of prev) {
    const list = pool.get(p.text);
    if (list) list.push(p);
    else pool.set(p.text, [p]);
  }
  const out: SessionGoalStep[] = [];
  for (const raw of incoming.slice(0, SESSION_GOAL_STEPS_MAX)) {
    const text = (raw?.text ?? '').trim().slice(0, SESSION_GOAL_STEP_TEXT_MAX);
    if (!text) continue;
    const status: SessionGoalStepStatus =
      raw.status === 'done' || raw.status === 'in_progress' ? raw.status : 'pending';
    // §5.5 #17-17 ⑪(a)(e) — 에이전트가 실어 보낸 종류·확신은 그대로 받는다(없으면 재사용분 유지).
    const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim().slice(0, 40) : undefined;
    const confidence = raw.confidence === 'low' || raw.confidence === 'high' ? raw.confidence : undefined;
    const reuse = pool.get(text)?.shift();
    const step: SessionGoalStep = reuse
      ? {
          ...reuse,
          status,
          updatedAt: reuse.status === status ? reuse.updatedAt : now,
          ...(kind ? { kind } : {}),
          ...(confidence ? { confidence } : {}),
        }
      : {
          id: `gs-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          text,
          status,
          updatedAt: now,
          ...(kind ? { kind } : {}),
          ...(confidence ? { confidence } : {}),
        };
    // §5.5 #17-17 ⑰(b) — 행 표식. **안 실어 보냈으면(undefined) 같은 본문의 이전 값을 물려받는다** —
    //   사용자가 나란히 놓은 것이 표식을 모르는 신고 한 번에 도로 세로 한 줄이 되면 안 된다.
    //   `false` 는 명시 해제(JSON 으로만 낼 수 있다 — 블록 문법에는 "떼기" 표식이 없다).
    if (raw.parallel === true) step.parallel = true;
    else if (raw.parallel === false) delete step.parallel;
    out.push(step);
  }
  // §5.5 #17-17 ⑪(d) — 사용자가 끼워 넣은 단계는 세션 목록에 없어도 지우지 않는다.
  return mergeGoalSteps(out, prev);
}

/**
 * §5.5 #17-17 — 바깥(REST 체·블록 파서·계획 훅)에서 들어오는 단계 한 줄의 모양.
 * `parallel` 은 3값이다 — `true` 붙임 · `false` 뗌 · 없음 = 이전 값 유지(⑰(b)).
 */
export type GoalStepInput = {
  text: string;
  status?: SessionGoalStepStatus;
  kind?: string;
  confidence?: 'high' | 'low';
  parallel?: boolean;
};

/** 단계 목록이 실질적으로 같은가(본문·순서·상태·행 표식). §5.5 #17-17 ⑰(b) — 행 표식만 바뀌어도 "바뀜"이다(같다고 하면 `∥` 를 붙여도 화면이 그대로다). */
export function sameGoalSteps(a: SessionGoalStep[], b: SessionGoalStep[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((s, i) => s.text === b[i]?.text && s.status === b[i]?.status && !!s.parallel === !!b[i]?.parallel);
}

/**
 * §5.5 #17-11 ⑪·⑫ — `normalizeSessionLoop`: 디스크의 루프 설정을 지금 타입으로(사용자가 짠 설정이라 버릴 수 없다).
 * 새 필드는 "꺼짐 = 종전 동작", 옛 `autoCompact: boolean` 은 `contextMode` 로 승계한다(순수 함수 — 시험이 이 승계를 지킨다).
 */
/** §5.5 #17-35 — 디스크의 검증 한 건을 안전한 모양으로. 여기서 막지 않으면 화면이 아니라 복원 자체가 터진다(§3.2). */
export function normalizeVerificationRun(run: VerificationRun): VerificationRun {
  const attempts = Array.isArray(run.attempts)
    ? run.attempts
        .filter((a) => a && typeof a === 'object' && typeof a.command === 'string')
        .slice(0, VERIFICATION_ATTEMPTS_MAX)
    : [];
  const verdict: VerifyVerdict =
    run.verdict === 'pass' || run.verdict === 'fail' || run.verdict === 'held' ? run.verdict : 'unknown';
  return {
    ...run,
    attempts,
    target: parseVerificationTarget(run.target),
    evidence: Array.isArray(run.evidence) ? run.evidence.filter((e) => e && typeof e.id === 'string' && typeof e.rel === 'string' && typeof e.sha256 === 'string').slice(0, VERIFICATION_AUTOMATION.maxEvidence) : undefined,
    toolEvents: Array.isArray(run.toolEvents) ? run.toolEvents.filter((e) => e && typeof e.id === 'string' && ['observe', 'act', 'check'].includes(e.operation) && typeof e.ok === 'boolean').slice(0, VERIFICATION_AUTOMATION.maxEvents) : undefined,
    procedure: Array.isArray(run.procedure) ? normalizeVerificationSteps(run.procedure) : undefined,
    requiredSteps: typeof run.requiredSteps === 'number' && Number.isInteger(run.requiredSteps) ? Math.max(0, Math.min(VERIFICATION_DEMO_STEPS_MAX, run.requiredSteps)) : undefined,
    verdict,
    reason: typeof run.reason === 'string' ? run.reason.slice(0, VERIFICATION_REASON_MAX) : undefined,
  };
}

/**
 * §5.5 #17-35 ⑧ — 디스크의 시연 한 건을 안전한 모양으로. 프레임은 경로가 문자열인 것만 남기고 파일 존재는 안 본다 —
 * 로드 경로에서 디스크를 뒤지면 복원이 느려지고, 잠시 안 보이는 드라이브가 시연을 지운다(존재는 실릴 때 서버가 확인).
 */
function normalizeVerificationSteps(raw: VerificationDemoStep[]): VerificationDemoStep[] {
  return Array.isArray(raw)
    ? raw
        .filter((st) => st && typeof st === 'object' && typeof st.text === 'string')
        .map((st) => ({
          atMs: typeof st.atMs === 'number' && st.atMs >= 0 ? st.atMs : 0,
          text: st.text.slice(0, VERIFICATION_DEMO_STEP_TEXT_MAX),
          ...(parseVerificationAction(st.action) ? { action: parseVerificationAction(st.action) } : {}),
          ...(parseVerificationCheck(st.check) ? { check: parseVerificationCheck(st.check) } : {}),
        }))
        .slice(0, VERIFICATION_DEMO_STEPS_MAX)
    : [];
}

export function normalizeVerificationDemo(demo: VerificationDemo): VerificationDemo {
  const steps = normalizeVerificationSteps(demo.steps);
  const frames: VerificationDemoFrame[] = Array.isArray(demo.frames)
    ? demo.frames
        .filter((f) => f && typeof f === 'object' && typeof f.rel === 'string' && f.rel.length > 0)
        .map((f) => ({ rel: f.rel, atMs: typeof f.atMs === 'number' && f.atMs >= 0 ? f.atMs : 0 }))
        .slice(0, VERIFICATION_DEMO_FRAMES_MAX)
    : [];
  return {
    ...demo,
    target: parseVerificationTarget(demo.target),
    label: typeof demo.label === 'string' ? demo.label.slice(0, VERIFICATION_DEMO_LABEL_MAX) : '',
    sourceName: typeof demo.sourceName === 'string' ? demo.sourceName : '',
    steps,
    frames,
    expected: typeof demo.expected === 'string'
      ? demo.expected.slice(0, VERIFICATION_DEMO_EXPECTED_MAX)
      : undefined,
    durationMs: typeof demo.durationMs === 'number' && demo.durationMs > 0 ? demo.durationMs : 0,
    recordedAt: typeof demo.recordedAt === 'number' && demo.recordedAt > 0 ? demo.recordedAt : Date.now(),
  };
}

export function normalizeSessionLoop(loop: SessionLoop): SessionLoop {
  const legacyAutoCompact = (loop as SessionLoop & { autoCompact?: boolean }).autoCompact === true;
  const mode = loop.contextMode;
  const contextMode: SessionLoopContextMode =
    mode === 'compact' || mode === 'clear' || mode === 'none'
      ? mode
      : (legacyAutoCompact ? 'compact' : 'none');
  const normalized: SessionLoop = {
    ...loop,
    contextMode,
    spentCostUsd: typeof loop.spentCostUsd === 'number' && loop.spentCostUsd > 0 ? loop.spentCostUsd : 0,
    spentTokens: typeof loop.spentTokens === 'number' && loop.spentTokens > 0 ? loop.spentTokens : 0,
    oneTaskPerRound: loop.oneTaskPerRound === true,
    commitEachRound: loop.commitEachRound === true,
  };
  delete (normalized as SessionLoop & { autoCompact?: boolean }).autoCompact;
  return normalized;
}
