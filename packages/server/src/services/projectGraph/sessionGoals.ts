/** 세션 목표와 단계 · 진행률(§5.5 #17-17). */
import type { SessionGoal, SessionGoalStatus, SessionGoalProgress, SessionGoalProgressSource, SessionGoalStep, SessionGoalStepStatus } from '@vibisual/shared';
import { SESSION_GOAL_NOTE_MAX, SESSION_GOAL_HISTORY_MAX, SESSION_GOAL_STEPS_MAX, SESSION_GOAL_STEP_TEXT_MAX, SESSION_GOAL_TEXT_MAX } from '@vibisual/shared';
import { pushPastText, summarizeGoalSeed, deriveGoalPercent, rebuildGoalSteps, type GoalStepInput, sameGoalSteps } from '../sessionRecordNormalize.js';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type SessionGoalsHost = Pick<ProjectGraph, 'bumpMutationVersion' | 'memoSlice' | 'kinds'>;

export class SessionGoals {
  constructor(private readonly graph: SessionGoalsHost) {}

  /** §5.5 #17-17 — 세션 목표(세션 탭 키). 실행 주체가 아니라 방향 — 명령을 발사하지 않고 매 턴 dispatchContext 에 실려 세션을 조향한다. 영속(체크포인트 + identity.json). */
  sessionGoals = new VersionedMap<string, SessionGoal>();

  // §5.5 #17-17 — 세션 목표(Goal)

  /** 한 세션 탭의 목표 (없으면 undefined). */
  getSessionGoal(subAgentId: string): SessionGoal | undefined {
    return this.sessionGoals.get(subAgentId);
  }

  /**
   * 목표 저장(생성/문장 수정/상태 변경). 진행률·이력은 보존한다 —
   * 사용자가 목표를 다듬는 것과 진행을 되감는 것은 다른 일이기 때문.
   * 문장이 실제로 바뀌면 `revision++` → plan 자동 폴백이 다시 열린다(③).
   */
  setSessionGoal(input: {
    agentId: string;
    subAgentId: string;
    text: string;
    status?: SessionGoalStatus;
    /** §5.5 #17-17 — 최초 생성 때 함께 세우는 단계(이후 편집은 진행 갱신 경로로 간다). */
    steps?: GoalStepInput[];
    /** §5.5 #17-17 — 문장을 쓴 주체. 사용자가 손대면 'user' 로 굳어 자동 교체가 멈춘다(⑧). */
    authoredBy?: 'session' | 'user';
    /** §5.5 #17-17 — 이 목표가 딸려 나온 세션 명령(자동 교체 판단 기준). */
    sourceCommand?: string;
  }): SessionGoal {
    const now = Date.now();
    const prev = this.sessionGoals.get(input.subAgentId);
    const textChanged = !prev || prev.text !== input.text;
    const steps = input.steps ? rebuildGoalSteps(prev?.steps ?? [], input.steps, now) : (prev?.steps ?? []);
    // §5.5 #17-17 ⑰(c) — 문장이 실제로 바뀌면 옛 문장이 변천 기록으로 밀린다(같은 문장 재저장은 아니다).
    const pastTexts = prev && textChanged ? pushPastText(prev, prev.text) : prev?.pastTexts;
    const next: SessionGoal = {
      agentId: input.agentId,
      subAgentId: input.subAgentId,
      text: input.text,
      // 문장을 실제로 바꾼 주체만 주인을 갱신한다 — 상태만 바꾸는 저장이 주인을 뒤집지 않게.
      authoredBy: textChanged ? (input.authoredBy ?? 'user') : (prev?.authoredBy ?? input.authoredBy ?? 'session'),
      ...(input.sourceCommand !== undefined
        ? { sourceCommand: input.sourceCommand }
        : prev?.sourceCommand !== undefined ? { sourceCommand: prev.sourceCommand } : {}),
      steps,
      // 단계가 있으면 퍼센트는 언제나 체크리스트에서 나온다(①③).
      percent: steps.length > 0 ? deriveGoalPercent(steps) : (prev?.percent ?? 0),
      status: input.status ?? prev?.status ?? 'active',
      ...(prev?.note !== undefined ? { note: prev.note } : {}),
      history: prev ? [...prev.history] : [],
      revision: prev ? prev.revision + (textChanged ? 1 : 0) : 0,
      ...(prev?.lastExplicitRevision !== undefined ? { lastExplicitRevision: prev.lastExplicitRevision } : {}),
      ...(prev?.lastExplicitAt !== undefined ? { lastExplicitAt: prev.lastExplicitAt } : {}),
      ...(prev?.lastProgressAt !== undefined ? { lastProgressAt: prev.lastProgressAt } : {}),
      ...(pastTexts && pastTexts.length > 0 ? { pastTexts } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    this.sessionGoals.set(input.subAgentId, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /**
   * 진행 갱신 — §5.5 #17-17 ③: 단계가 있으면 퍼센트는 오직 `done/전체`. 단계가 없을 때만 숫자를 받되 지금 개정판에 명시 신고가 왔으면 `plan` 폴백은 덮지 않는다.
   * 사용자 편집도 이 문으로 온다(`source:'user'` — 이력을 한 곳에). 바뀐 게 없으면 undefined.
   */
  noteSessionGoalProgress(
    subAgentId: string,
    input: {
      percent?: number;
      note?: string;
      steps?: GoalStepInput[];
      /** §5.5 #17-17 — 에이전트가 자기 목표 문장을 다듬을 때(사용자가 쓴 문장은 못 덮는다). */
      goal?: string;
      source: SessionGoalProgressSource;
    },
  ): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const explicit = input.source !== 'plan';
    const now = Date.now();

    // 목표 문장 갱신 — 세션이 쓴 목표일 때만. 사용자가 고친 문장은 세션이 덮지 않는다(⑧).
    const goalText = input.goal?.trim() ? input.goal.trim().slice(0, SESSION_GOAL_TEXT_MAX) : undefined;
    const textChanged = !!goalText && goalText !== cur.text && cur.authoredBy !== 'user';

    // 단계 목록이 왔으면 본문 일치로 기존 id 를 재사용해 다시 세운다(체크박스가 튀지 않게 — ⑧).
    const nextSteps = input.steps ? rebuildGoalSteps(cur.steps, input.steps, now) : cur.steps;
    const stepsChanged = input.steps ? !sameGoalSteps(cur.steps, nextSteps) : false;

    let percent: number;
    if (nextSteps.length > 0) {
      percent = deriveGoalPercent(nextSteps);
    } else {
      if (!explicit && cur.lastExplicitRevision === cur.revision) return undefined;
      if (input.percent === undefined && !textChanged) return undefined;
      percent = input.percent === undefined
        ? cur.percent
        : Math.max(0, Math.min(100, Math.round(input.percent)));
    }

    const note = input.note?.trim() ? input.note.trim().slice(0, SESSION_GOAL_NOTE_MAX) : undefined;
    const changed = stepsChanged || textChanged || percent !== cur.percent || (note !== undefined && note !== cur.note);
    if (!changed) return undefined;

    const entry: SessionGoalProgress = { at: now, percent, source: input.source, ...(note ? { note } : {}) };
    const history = [...cur.history, entry];
    if (history.length > SESSION_GOAL_HISTORY_MAX) history.splice(0, history.length - SESSION_GOAL_HISTORY_MAX);

    // §5.5 #17-17 ⑰(c) — 세션이 문장을 다듬어도 옛 문장은 변천 기록에 남는다.
    const pastTexts = textChanged ? pushPastText(cur, cur.text) : undefined;
    const next: SessionGoal = {
      ...cur,
      ...(textChanged ? { text: goalText!, revision: cur.revision + 1 } : {}),
      ...(pastTexts && pastTexts.length > 0 ? { pastTexts } : {}),
      steps: nextSteps,
      percent,
      ...(note ? { note } : {}),
      history,
      lastProgressAt: now,
      ...(explicit ? { lastExplicitRevision: cur.revision, lastExplicitAt: now } : {}),
      updatedAt: now,
    };
    this.sessionGoals.set(subAgentId, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ① — 세션이 `TodoWrite` 로 세운 계획을 목표 창으로 옮긴다(문장 = 지금 명령, 단계 = 계획).
   * 활성 목표는 명령 문자열이 달라도 유지한다. 닫힌 세션 소유 목표만 새 명령으로 다시 연다.
   * 계획은 현재 목표의 체크리스트를 갱신하며, 바뀐 게 없으면 undefined.
   */
  syncSessionGoalFromPlan(
    subAgentId: string,
    input: { agentId: string; command?: string; steps: { text: string; status?: SessionGoalStepStatus }[] },
  ): SessionGoal | undefined {
    if (input.steps.length === 0) return undefined;
    const cur = this.sessionGoals.get(subAgentId);
    const command = input.command?.trim() ? input.command.trim() : undefined;

    // (a) 아직 목표가 없다 = 이 세션이 처음으로 일을 벌였다 → 목표 카드를 만든다.
    // (b) 명시적으로 닫힌 세션 소유 목표에 다른 명령이 왔다 → 새 목표를 시작한다.
    // 활성 목표의 범위는 후속 질문이 아니라 명시적인 goal 갱신으로 바꾼다.
    const isNewWork = !!cur && cur.status !== 'active' && cur.authoredBy === 'session'
      && !!command && cur.sourceCommand !== command;
    if (!cur || isNewWork) {
      // 명령 전문은 몇 백 줄일 수도 있다 — 사이드바 머리글로 읽히게 첫 문단만 짧게 세운다.
      //   에이전트가 나중에 `goal` 신고로 제대로 된 한 문장으로 다듬는다(⑧ b).
      const text = summarizeGoalSeed(command ?? cur?.text ?? '');
      if (!text) return undefined; // 목표라고 부를 문장조차 없으면 카드를 만들지 않는다
      return this.setSessionGoal({
        agentId: input.agentId,
        subAgentId,
        text,
        status: 'active',
        // 새 일이면 옛 단계를 물려받지 않게 이전 목록을 비우고 시작한다.
        steps: isNewWork ? this.replaceGoalSteps(subAgentId, input.steps) : input.steps,
        authoredBy: 'session',
        ...(command ? { sourceCommand: command } : {}),
      });
    }

    // (c) 같은 일의 계획 갱신 → 체크리스트만 따라 움직인다.
    return this.noteSessionGoalProgress(subAgentId, { steps: input.steps, source: 'plan' });
  }

  /**
   * §5.5 #17-17 ⑨ — 목표는 명령이 세션 탭으로 발사되는 순간 그 머리글로 태어난다(단계는 계획이 오면 붙는다).
   * `TodoWrite` 에만 묶지 마라 — 계획이 없어도 목표를 만든다. 이미 활성인 목표는 후속 입력으로 초기화하지 않는다.
   */
  seedSessionGoalFromCommand(
    subAgentId: string,
    input: { agentId: string; command: string },
  ): SessionGoal | undefined {
    const command = input.command.trim();
    const text = summarizeGoalSeed(command);
    if (!text) return undefined; // 목표라고 부를 문장조차 없으면 카드를 만들지 않는다
    const cur = this.sessionGoals.get(subAgentId);
    if (cur) {
      if (cur.authoredBy === 'user') return undefined; // 사용자가 준 방향은 명령이 지우지 않는다
      if (cur.status === 'active') return undefined; // 후속 입력만으로 작업 범위를 바꾸지 않는다
      if (cur.sourceCommand === command) return undefined; // 같은 일 — 이미 이 명령으로 서 있다
      this.resetGoalForNewWork(subAgentId); // 새 일 — 옛 단계·퍼센트·메모를 물려받지 않는다
    }
    return this.setSessionGoal({
      agentId: input.agentId,
      subAgentId,
      text,
      status: 'active',
      steps: [],
      authoredBy: 'session',
      sourceCommand: command,
    });
  }

  /** 새 일로 갈아탈 때 옛 단계를 먼저 비운다(id 재사용이 옛 목록을 끌고 오지 않게). */
  private replaceGoalSteps(
    subAgentId: string,
    steps: { text: string; status?: SessionGoalStepStatus }[],
  ): { text: string; status?: SessionGoalStepStatus }[] {
    this.resetGoalForNewWork(subAgentId);
    return steps;
  }

  /** 새 일로 갈아타기 전 청소(단계·퍼센트·진행 메모) — 없으면 명령만으로 태어나는 경로(`seedSessionGoalFromCommand`)에 지난 목표의 퍼센트가 얹힌다. */
  private resetGoalForNewWork(subAgentId: string): void {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return;
    const {
      note: _dropped, lastExplicitRevision: _explicitRevision,
      lastExplicitAt: _explicitAt, lastProgressAt: _progressAt, ...rest
    } = cur;
    this.sessionGoals.set(subAgentId, { ...rest, steps: [], percent: 0 });
  }

  /** 목표 삭제 (세션 탭 닫힘/사용자 해제). 지웠으면 true. */
  deleteSessionGoal(subAgentId: string): boolean {
    if (!this.sessionGoals.delete(subAgentId)) return false;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 한 에이전트에 속한 목표 전부 (에이전트 제거 시 순회용). */
  getSessionGoalsForAgent(agentId: string): SessionGoal[] {
    const out: SessionGoal[] = [];
    for (const goal of this.sessionGoals.values()) {
      if (goal.agentId === agentId) out.push(goal);
    }
    return out;
  }

  /** 한 에이전트의 목표 전부 삭제 (에이전트 영구 제거). 지운 subAgentId 목록. */
  deleteSessionGoalsForAgent(agentId: string): string[] {
    const removed: string[] = [];
    for (const [subId, goal] of this.sessionGoals) {
      if (goal.agentId === agentId) removed.push(subId);
    }
    for (const subId of removed) this.sessionGoals.delete(subId);
    if (removed.length > 0) this.graph.bumpMutationVersion();
    return removed;
  }

  /** 목표 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  /**
   * §9 — 세션 목표 전선용 사본 메모(객체 판). 목표는 통째로 교체되고 `steps`/`history` 를 제자리로 고치지 않는다 — 원본 참조가 곧 버전이다.
   * 없으면 매 스냅샷 목표 전부를 깊은 복사한다(실측 93개·171KB).
   */
  private sessionGoalViewCache = new WeakMap<SessionGoal, SessionGoal>();

  getSessionGoalsRecord(): Record<string, SessionGoal> | undefined {
    // §9 (2d) — 바깥층(순회) memo. 안쪽 `sessionGoalViewCache`(값 사본 memo)와 층이 다르다 — **한쪽이 있다고 다른 쪽을 지우지 마라**
    // (이쪽이 없으면 순회가 매번 돌고, 저쪽이 없으면 TTL 마다 참조가 전부 바뀌어 증분이 무너진다).
    return this.graph.memoSlice('sessionGoals', this.sessionGoals, () => {
      if (this.sessionGoals.size === 0) return undefined;
      const out: Record<string, SessionGoal> = {};
      for (const [k, v] of this.sessionGoals) {
        let view = this.sessionGoalViewCache.get(v);
        if (view === undefined) {
          view = { ...v, steps: [...v.steps], history: [...v.history] };
          this.sessionGoalViewCache.set(v, view);
        }
        out[k] = view;
      }
      return out;
    });
  }

  /** §5.5 #17-17 ⑪(d) — 사용자가 단계 목록을 다시 세운다(끼워 넣기·삭제·순서). 본문이 같은 단계의 id·상태는 재사용(⑧). ⑲ — 새 본문만 `user`, 재사용분은 원래 주인. */
  setUserGoalSteps(
    subAgentId: string,
    raw: GoalStepInput[],
  ): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const now = Date.now();
    const pool = new Map<string, SessionGoalStep[]>();
    for (const p of cur.steps) {
      const list = pool.get(p.text);
      if (list) list.push(p);
      else pool.set(p.text, [p]);
    }
    const steps: SessionGoalStep[] = [];
    for (const item of raw.slice(0, SESSION_GOAL_STEPS_MAX)) {
      const text = (item?.text ?? '').trim().slice(0, SESSION_GOAL_STEP_TEXT_MAX);
      if (!text) continue;
      const status: SessionGoalStepStatus =
        item.status === 'done' || item.status === 'in_progress' ? item.status : 'pending';
      const kind = typeof item.kind === 'string' && item.kind.trim() ? item.kind.trim().slice(0, 40) : undefined;
      const confidence = item.confidence === 'low' || item.confidence === 'high' ? item.confidence : undefined;
      const reuse = pool.get(text)?.shift();
      /**
       * §5.5 #17-17 ⑲ — 이 문은 소유를 옮기지 않는다(새 본문만 `user`, 재사용분은 원래 주인 · 표식 없는 옛 단계는 `session`).
       * 통째로 `user` 로 박지 마라 — 순서 바꾸기(⑰(a))도 이 문이라 한 번 끌면 에이전트 단계 전부가 불멸이 되고(`mergeGoalSteps` 가 붙든다) 계획이 바뀔 때마다 쌓여 섞인다.
       */
      const owner: 'session' | 'user' = reuse ? (reuse.authoredBy ?? 'session') : 'user';
      steps.push({
        id: reuse?.id ?? `gs-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        status,
        updatedAt: reuse && reuse.status === status ? reuse.updatedAt : now,
        authoredBy: owner,
        // 끼워 넣은 시각은 사용자 단계에만 뜻이 있다(⑪(d)) — 세션 단계에 붙이면 없는 사실이 된다.
        ...(owner === 'user' ? { injectedAt: reuse?.injectedAt ?? now } : {}),
        ...(kind ? { kind } : {}),
        ...(confidence ? { confidence } : {}),
        // §5.5 #17-17 ⑰(a) — 사용자 목록은 행 표식까지 **완전한 진실**이다(캔버스가 자리에서 매번 다시
        //   판정해 전부 실어 보낸다). 여기서는 물려받지 않는다 — 뗀 것이 되살아나면 안 된다.
        ...(item.parallel === true ? { parallel: true } : {}),
      });
    }
    const percent = deriveGoalPercent(steps);
    const entry: SessionGoalProgress = { at: now, percent, source: 'user' };
    const history = [...cur.history, entry];
    if (history.length > SESSION_GOAL_HISTORY_MAX) history.splice(0, history.length - SESSION_GOAL_HISTORY_MAX);
    const next: SessionGoal = {
      ...cur,
      steps,
      percent,
      history,
      lastProgressAt: now,
      lastExplicitRevision: cur.revision,
      lastExplicitAt: now,
      updatedAt: now,
    };
    this.sessionGoals.set(subAgentId, next);
    // ⑪(c) — 이 목록에 쓰인 종류의 노출을 세고 침전·휴지통 판정을 돌린다.
    this.graph.kinds.sweepVisualKinds(steps.map((s) => s.kind).filter((k): k is string => !!k));
    this.graph.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ⑪(i) — 한 단계의 종류만 바꾼다(종류 고르기는 소유 이동이 아니라 목록을 다시 세우는 `setUserGoalSteps` 를 안 쓴다).
   * `updatedAt` 은 안 건드린다 — 무대의 단계 구간 기준이라(`stepWindow`) 밀리면 남의 단계 일을 그린다.
   */
  setGoalStepKind(subAgentId: string, stepId: string, kind: string | null): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const idx = cur.steps.findIndex((s) => s.id === stepId);
    if (idx < 0) return undefined;
    const target = cur.steps[idx];
    if (!target) return undefined;
    const next = kind ? kind.trim().slice(0, 40) : '';
    if ((target.kind ?? '') === next) return cur;

    const steps = [...cur.steps];
    const patched: SessionGoalStep = { ...target };
    if (next) patched.kind = next;
    else delete patched.kind;
    steps[idx] = patched;

    // 퍼센트·이력은 손대지 않는다(종류는 진행이 아니다). `revision` 도 목표 문장의 것이라 그대로.
    const updated: SessionGoal = { ...cur, steps, updatedAt: Date.now() };
    this.sessionGoals.set(subAgentId, updated);
    if (next) this.graph.kinds.sweepVisualKinds([next]);
    this.graph.bumpMutationVersion();
    return updated;
  }
}
