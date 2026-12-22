import {
  CMD_ATTENTION_DEDUPE_MS,
  CMD_BLOCK_REASON_MAX,
  CMD_ENGINE_TITLE_MAX,
  CMD_HOOK_AUTHORITY_TTL_MS,
  sanitizeCmdEngineText,
} from '@vibisual/shared';
import type { CmdHookAsk, CmdHookSignal } from './cmdHookSignal.js';
import type {
  CmdAttentionEvent,
  CmdBlockedKind,
  CmdEngineStatus,
  CmdTerminalProgress,
  CmdTerminalSignal,
  CmdTerminalState,
  SubAgent,
} from '@vibisual/shared';

// §4 (CMD 2차 ⑩(D)·⑪(E)) — CMD 세션의 상태를 **누구 말로 정하나**: 엔진 다리 → 엔진 신호(OSC 7501) → 훅과 화면 글자 중 **나중 말**.
// 훅이 화면보다 늘 위가 아니다 — Esc 로 끊은 턴과 거절한 물음에는 훅이 오지 않아, 훅만 믿으면 멈춘 탭이 5분 동안 돈다.
// 순수 함수만 둔다. `SubAgent` 에 쓰고 알리는 것은 `SubAgentManager`·라우트 몫이다.

/** pane 하나의 터미널에서 지금까지 들은 것. */
export interface CmdPaneSignalState {
  screen: CmdTerminalState;
  /** 화면 판정이 지금 값으로 **바뀐** 시각 — 훅의 말과 어느 쪽이 나중인지 견준다. */
  screenAt: number;
  /** 화면이 마지막으로 신고한 시각. 도는 화면은 주기로 다시 신고한다 — 끊긴 지 오래면 창이 떠난 것이라 "도는 중"을 믿지 않는다. */
  heardAt: number;
  screenReason?: string;
  /** 엔진이 상태를 말한 적이 있나 — 그 뒤로 이 pane 의 화면 글자는 `blocked` 를 세우지 못한다. */
  engineHeard: boolean;
  engine: CmdEngineStatus | null;
  progress: CmdTerminalProgress | null;
  title: string | null;
}

/** 훅이 pane 하나에 대해 마지막으로 한 말. `leaving` 은 엔진이 떠난 뒤 화면이 조용해질 때까지만 붙드는 표식이다. */
export interface CmdHookMark {
  phase: 'turn' | 'rest';
  at: number;
  leaving?: boolean;
}

/** 훅이 알린 물음. `confirmed` 전에는 화면이나 엔진이 막혔다고 할 때 이름·근거만 보탠다. */
export interface CmdPendingAsk extends CmdHookAsk {
  at: number;
  confirmed: boolean;
}

export interface CmdPaneEvidence {
  pane?: CmdPaneSignalState;
  mark?: CmdHookMark;
  ask?: CmdPendingAsk;
  /** 사용자가 마지막으로 답하는 키를 누른 시각. */
  answeredAt?: number;
}

export interface CmdSessionVerdict {
  state: CmdTerminalState;
  reason?: string;
  kind?: CmdBlockedKind;
  progress?: CmdTerminalProgress;
  title?: string;
}

/** 답한 지 이만큼(ms) 안에 온 확인 알림은 방금 답한 그 물음의 것이다 — 알림은 물음이 뜬 지 6초쯤 뒤에 훅 프로세스를 거쳐 와서 답과 엇갈린다(실측). */
const LATE_ASK_MS = 2_000;

const textOr = (text: string | undefined, max: number): string | undefined =>
  (text ? sanitizeCmdEngineText(text, max) || undefined : undefined);

/** 새 신호를 pane 기록에 얹는다 — 없는 필드는 그대로 두고 `null` 만 걷는다. */
export function foldCmdPaneSignal(prev: CmdPaneSignalState | undefined, signal: CmdTerminalSignal, now: number): CmdPaneSignalState {
  const reason = textOr(signal.reason, CMD_BLOCK_REASON_MAX);
  return {
    screen: signal.state,
    screenAt: prev && prev.screen === signal.state ? prev.screenAt : now,
    heardAt: now,
    ...(reason ? { screenReason: reason } : {}),
    engineHeard: (prev?.engineHeard ?? false) || signal.engine !== undefined,
    engine: signal.engine === undefined ? prev?.engine ?? null : signal.engine,
    progress: signal.progress === undefined ? prev?.progress ?? null : signal.progress,
    title: signal.title === undefined ? prev?.title ?? null : textOr(signal.title ?? undefined, CMD_ENGINE_TITLE_MAX) ?? null,
  };
}

const isFresh = (at: number, now: number): boolean => now - at < CMD_HOOK_AUTHORITY_TTL_MS;

/** 훅의 말이 아직 유효한가 — 지나면 화면 글자가 단독으로 정한다(훅 없는 CLI 로 바꾼 탭). */
export function isCmdHookFresh(mark: CmdHookMark | undefined, now: number): mark is CmdHookMark {
  return mark !== undefined && isFresh(mark.at, now);
}

type PaneVerdict = Pick<CmdSessionVerdict, 'state' | 'reason' | 'kind'>;

const blockedBy = (reason: string | undefined, kind: CmdBlockedKind | undefined, ask: CmdPendingAsk | undefined): PaneVerdict => {
  const said = ask?.reason ?? reason;
  const asked = kind ?? ask?.kind;
  return { state: 'blocked', ...(asked ? { kind: asked } : {}), ...(said ? { reason: said } : {}) };
};

/** pane 하나의 결론. `bridged` 면 엔진 다리가 턴을 직접 알려 주는 세션이라 화면 글자는 막힘만 보탠다. */
export function resolveCmdPane({ pane, mark, ask }: CmdPaneEvidence, now: number, bridged = false): PaneVerdict {
  const heard = pane !== undefined && isFresh(pane.heardAt, now);
  const engine = pane?.engine;
  if (engine) {
    if (engine.state === 'working') return { state: heard ? 'working' : 'idle' };
    if (engine.state !== 'blocked') return { state: 'idle' }; // done·error 도 멈춘 것이다 — 그 차이는 주의 알림이 말한다.
    const said = textOr(engine.message, CMD_BLOCK_REASON_MAX);
    // 설명 없는 막힘의 이유는 화면의 물음 줄로 — 엔진이 종류만 싣는 창이 있다(§4 CMD 2차 ⑩(D)).
    return said ? { state: 'blocked', ...(engine.kind ? { kind: engine.kind } : {}), reason: said } : blockedBy(pane?.screenReason, engine.kind, ask);
  }
  if (ask?.confirmed) return blockedBy(pane?.screenReason, undefined, ask);

  const fresh = isCmdHookFresh(mark, now);
  // 쉬는 동안의 다시 그리기는 일이 아니고, 턴을 맺는 글의 물음표는 막힘이 아니다.
  if (fresh && mark.phase === 'rest') return { state: 'idle' };
  if (pane?.screen === 'blocked') {
    // 쉬는 동안 선 막힘은 그 말의 유효 시간이 지나도 막힘이 아니다 — 아니면 턴이 끝난 지 5분 뒤에 알림이 울린다.
    const hushed = pane.engineHeard || (mark?.phase === 'rest' && isFresh(mark.at, pane.screenAt));
    if (!hushed) return blockedBy(pane.screenReason, undefined, ask);
  }
  if (fresh && (bridged || !pane || mark.at >= pane.screenAt)) return { state: 'working' };
  return { state: !bridged && heard && pane?.screen === 'working' ? 'working' : 'idle' };
}

/** 세션 하나의 결론 — 하나라도 돌면 `working` > 하나라도 막혔으면 `blocked` > 전부 조용하면 `idle`. */
export function mergeCmdPanes(panes: Iterable<CmdPaneEvidence>, now: number, bridged = false): CmdSessionVerdict {
  let verdict: CmdSessionVerdict = { state: 'idle' };
  let progress: CmdTerminalProgress | undefined;
  let title: string | undefined;
  for (const evidence of panes) {
    const one = resolveCmdPane(evidence, now, bridged);
    if (one.state === 'working') verdict = { state: 'working' };
    else if (one.state === 'blocked' && verdict.state === 'idle') verdict = one;
    progress ??= evidence.pane?.progress ?? undefined;
    title ??= evidence.pane?.title ?? undefined;
  }
  return { ...verdict, ...(progress ? { progress } : {}), ...(title ? { title } : {}) };
}

/** pane 의 기록에 훅 한 건을 얹는다. */
export function foldCmdHookSignal({ pane, mark, ask, answeredAt }: CmdPaneEvidence, signal: CmdHookSignal, now: number): CmdPaneEvidence {
  const { phase } = signal;
  let nextMark = mark;
  // 떠난 뒤 화면이 이미 조용하면 붙들 것이 없다 — 붙들면 이어서 띄운 다른 프로그램이 유휴로 읽힌다.
  if (phase === 'leave') nextMark = pane && pane.screen !== 'idle' ? { phase: 'rest', at: now, leaving: true } : undefined;
  else if (phase) nextMark = { phase, at: now };
  const settled = ask !== undefined && signal.settles?.(ask) === true;
  let nextAsk = settled ? undefined : ask;
  if (signal.ask) nextAsk = { ...signal.ask, at: now, confirmed: false };
  // 확인 알림에는 도구 이름이 없다 — 먼저 온 물음의 이름·근거를 잃지 않게 확인만 얹는다.
  if (signal.asking && (nextAsk || answeredAt === undefined || now - answeredAt >= LATE_ASK_MS)) {
    nextAsk = { ...signal.asking, at: now, ...nextAsk, confirmed: true };
  }
  // 화면의 막힘은 걷힌 그 물음을 보고 선 것이다 — 화면은 1초 주기로 말해, 두면 다 끝난 물음이 이름을 잃은 채 잠깐 남는다.
  const nextPane = settled && pane?.screen === 'blocked' ? { ...pane, screen: 'working' as const, screenAt: now } : pane;
  return {
    ...(nextPane ? { pane: nextPane } : {}),
    ...(nextMark ? { mark: nextMark } : {}),
    ...(nextAsk ? { ask: nextAsk } : {}),
    ...(answeredAt !== undefined ? { answeredAt } : {}),
  };
}

/** pane 의 기록에 터미널 신호 한 건을 얹는다. */
export function foldCmdTerminalEvidence({ pane, mark, ask, answeredAt }: CmdPaneEvidence, signal: CmdTerminalSignal, now: number): CmdPaneEvidence {
  const answer = signal.answeredAgoMs === undefined ? answeredAt : now - signal.answeredAgoMs;
  // 사용자가 답한 뒤에 선 물음은 그 답의 것이 아니다(프롬프트를 보낸 Enter 가 곧이어 뜬 권한 창을 걷지 않게).
  const settled = ask !== undefined && answer !== undefined && ask.at <= answer;
  const left = mark?.leaving === true && signal.state === 'idle';
  return {
    pane: foldCmdPaneSignal(pane, signal, now),
    ...(mark && !left ? { mark } : {}),
    ...(ask && !settled ? { ask } : {}),
    ...(answer !== undefined ? { answeredAt: answer } : {}),
  };
}

/** 신호 하나를 얹은 결과. `becameBlocked`·`announce` 는 **그 신호로 생긴 가장자리**다 — OS 알림은 이때만 띄운다. */
export interface CmdSignalOutcome {
  changed: boolean;
  becameBlocked: boolean;
  announce: boolean;
}

/** 이 주의 알림을 OS 로도 알릴 때인가 — 턴 하나의 끝이 여러 제어열로 겹쳐 오는 것을 하나로 접는다. */
export function shouldAnnounceCmdAttention(lastAt: number | undefined, now: number): boolean {
  return lastAt === undefined || now - lastAt >= CMD_ATTENTION_DEDUPE_MS;
}

/** 알림 한 건을 읽지 않은 주의로 — 글자는 여기서도 씻는다(루프백 요청의 본문이라 믿지 않는다). */
export function toUnreadCmdAttention(event: CmdAttentionEvent, now: number): NonNullable<SubAgent['attention']> {
  const text = textOr(event.text, CMD_BLOCK_REASON_MAX);
  return { kind: event.kind, at: now, ...(text ? { text } : {}) };
}

/** 터미널에서 온 표식을 전부 걷는다 — 터미널이 끝났거나(§4 CMD 2차 ⑩(F)) 부팅 직후라 PTY 자체가 없을 때. 하나라도 걷었으면 true. */
export function clearCmdVolatileMarks(sub: SubAgent): boolean {
  const had = sub.blocked !== undefined || sub.blockedKind !== undefined || sub.progress !== undefined
    || sub.terminalTitle !== undefined || sub.attention !== undefined || sub.foregroundProcess !== undefined;
  delete sub.blocked;
  delete sub.blockedSince;
  delete sub.blockedReason;
  delete sub.blockedKind;
  delete sub.progress;
  delete sub.terminalTitle;
  delete sub.attention;
  delete sub.foregroundProcess;
  return had;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null;
const oneOf = <T extends string>(allowed: readonly T[], v: unknown): T | undefined => allowed.find((x) => x === v);

function readEngine(v: unknown): CmdEngineStatus | null | undefined {
  if (v === null) return null;
  const state = isRecord(v) ? oneOf(['idle', 'working', 'done', 'blocked', 'error'] as const, v['state']) : undefined;
  if (!isRecord(v) || !state) return undefined;
  const kind = oneOf(['permission', 'question', 'auth'] as const, v['kind']);
  return { state, ...(kind ? { kind } : {}), ...(typeof v['message'] === 'string' ? { message: v['message'] } : {}) };
}

function readProgress(v: unknown): CmdTerminalProgress | null | undefined {
  if (v === null) return null;
  const tone = isRecord(v) ? oneOf(['normal', 'error', 'paused'] as const, v['tone']) : undefined;
  if (!isRecord(v) || !tone) return undefined;
  const percent = v['percent'];
  return typeof percent === 'number' && Number.isFinite(percent)
    ? { tone, percent: Math.round(Math.max(0, Math.min(100, percent))) }
    : { tone };
}

/** `POST /api/cmd-terminal-state` 본문 → 신호. 필수 칸이 어긋나면 이유를, 선택 칸이 어긋나면 그 칸만 버린다. */
export function parseCmdTerminalSignal(body: unknown): CmdTerminalSignal | { error: string } {
  const b = isRecord(body) ? body : {};
  const termId = b['termId'];
  if (typeof termId !== 'string' || !termId) return { error: 'termId required' };
  const state = oneOf(['working', 'idle', 'blocked'] as const, b['state']);
  if (!state) return { error: 'state must be working|idle|blocked' };

  const signal: CmdTerminalSignal = { termId, state };
  const reason = typeof b['reason'] === 'string' ? b['reason'].trim() : '';
  if (reason) signal.reason = reason;
  const process = typeof b['foregroundProcess'] === 'string' ? b['foregroundProcess'].trim() : '';
  if (process) signal.foregroundProcess = process;
  const engine = readEngine(b['engine']);
  if (engine !== undefined) signal.engine = engine;
  const progress = readProgress(b['progress']);
  if (progress !== undefined) signal.progress = progress;
  if (typeof b['title'] === 'string' || b['title'] === null) signal.title = b['title'];
  const attention = b['attention'];
  const kind = isRecord(attention) ? oneOf(['turnEnd', 'notice', 'bell', 'error'] as const, attention['kind']) : undefined;
  if (isRecord(attention) && kind) {
    signal.attention = { kind, ...(typeof attention['text'] === 'string' ? { text: attention['text'] } : {}) };
  }
  if (b['viewing'] === true) signal.viewing = true;
  const answeredAgo = b['answeredAgoMs'];
  if (typeof answeredAgo === 'number' && Number.isFinite(answeredAgo) && answeredAgo >= 0) signal.answeredAgoMs = answeredAgo;
  if (b['exited'] === true) signal.exited = true;
  return signal;
}
