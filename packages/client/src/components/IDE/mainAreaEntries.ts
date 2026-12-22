/** 본문에 놓을 줄 만들기 — 스트림 이벤트를 줄로, 줄을 묶음으로, 카드가 대신하는 되풀이를 걷는다(§5.5). */
import type {
  QueuedCommand,
  CommandError,
  SubAgent,
  SubAgentStreamEvent,
  AgentEvent,
  AgentReport,
  AgentQuestions,
  AgentReview,
  AgentList,
  AskUserQuestionRequest,
  RunningSubagentTask,
} from '@vibisual/shared';
import { type StreamDensity } from '@vibisual/shared';
import { isSessionRunning } from '@vibisual/shared';
import type { TodoItem } from '@vibisual/shared';
import {
  parsePlanTodos,
  isSystemSubtypeChip,
  isHiddenSystemSubtype,
  PLAN_TOOL_NAME,
  commandAnchorTs,
  followUpAnchorTs,
  PENDING_COMMAND_TS,
  isCardEchoText,
  isInvisibleStreamText,
  turnCoverageOf,
  dispatchedTurnAnchorsAsc,
  emptyTurnCoverage,
  cardPlacementTs,
  isCardSenderCandidate,
  codexNoticeDisplayEvent,
  type CardSettleRole,
  type TurnCoverage,
  type CardSenderCall,
  type SentCardKind,
} from './streamItems.js';
import { foldTaskChips } from './taskChips.js';
import { parseStreamErrorContent } from './commandError.js';
import { StreamErrorAccumulator } from './streamErrorDedup.js';
import { turnResultText, turnStopLabelKey } from './turnStopLabel.js';
import { type PromptRailEntry } from './promptRail.js';
import type { InlinePermission } from '../../utils/permissionPlacement.js';
import { parseSystemSubtype } from './SystemNode.js';
import { collectThinkRuns, type ThinkTraceView } from './turnSteps.js';
import { type PromptCommandState } from './CollapsiblePrompt.js';
import { followUpDeliveryOf } from './followUpDelivery.js';
import { type LiveLineMode } from '../../utils/sessionActivity.js';
import { buildSessionRunInputs } from '../../utils/sessionStatus.js';
import { type StreamSystem } from './streamItems.js';
import { mainEntryRunEnds, mainStreamTurnIds, orderMainEntries } from './mainStreamCompute.js';
import { MainStreamProjectionCache } from './mainStreamProjectionCache.js';
import { TransportRecoveryAccumulator, type StreamTransportRecovery } from './streamTransportRecovery.js';

/** SDK 가 생각 중 반복 송출하는 system 펄스 subtype — 본문에 쌓이지 않게 라이브 1줄로 대체. */
const THINKING_PULSE_SUBTYPE = 'thinking_tokens';
function isThinkingPulse(evt: { eventType: string; content: string }): boolean {
  return evt.eventType === 'system' && parseSystemSubtype(evt.content) === THINKING_PULSE_SUBTYPE;
}

/** §5.5 #17-15 — "지금 생각하고 있다"를 뜻하는 이벤트(SDK 펄스 + 실제 thinking 델타).
 *  사고 원문은 본문에 쌓지 않는다(Sub 탭 streamItems 와 같은 규칙). 라이브 1줄의 라벨은 이 판정을 쓰지
 *  않는다 — 작동 중이면 늘 `작업 중`이다(§5.5 #17-24 ⑦). */
function isThinkingActivity(evt: { eventType: string; content: string }): boolean {
  return evt.eventType === 'thinking' || isThinkingPulse(evt);
}

/** §5.5 #17-13 ⑤-4 — 어느 밀도에서도 안 그리는 칩(`status`·살림성 `*_changed`)은 항목 자체를 만들지 않는다.
 *  Sub 탭(streamItems)이 항목 조립 단계에서 이미 거르는 것과 **같은 판정**이다(두 탭이 갈라지지 않게). */
function isHiddenSystemEvent(evt: { eventType: string; content: string }): boolean {
  if (evt.eventType !== 'system') return false;
  const subtype = parseSystemSubtype(evt.content);
  return subtype !== null && isHiddenSystemSubtype(subtype);
}

// ─── 통합 터미널 항목 ───

export interface TerminalEntry {
  id: string;
  type: 'command' | 'text' | 'thinking' | 'tool_use' | 'tool_result' | 'result' | 'error' | 'system' | 'step' | 'image' | 'turnstop';
  text: string;
  timestamp: number;
  /** Keep late output before its stop boundary without changing its actual time. */
  sortTimestamp?: number;
  stopLabelKey?: string;
  sessionLabel?: string;
  toolName?: string;
  transportRecovery?: StreamTransportRecovery;
  error?: CommandError;
  /** §5.5 #17-39 — 마지막 조각 도착 시각(`timestamp` 와의 차 = 걸린 시간). step·text 둘 다 쓴다(Sub 탭 `endedAt` 과 대칭). */
  endedAt?: number;
  /** §5.5 #17-39 — 사고 자국의 분량(글자). `text` 는 비어 있다 — 사고 **원문은 담지 않는다**. */
  stepChars?: number;
  /** §5.5 #17-39 ⑩ — 사고 자국의 주인 키(세션 id + 중첩 Task id). 주인이 다르면 합치지 않는다(`sessionLabel` 은 겹칠 수 있어 키 ❌). */
  stepOwner?: string;
  /** §5.25 (O) — 그림이 나온 세션(주소가 `<agentId>/<subAgentId>/<eventId>` 라 필요, `sessionLabel` 은 주소로 못 쓴다). */
  imageSubAgentId?: string;
  /** §5.5 #17-18 ⑦-7 — 줄이 나온 세션. 전체 보기에서 카드 발신 도구를 같은 세션 안에서만 찾을 때 쓴다(`sessionLabel` 은 겹친다). */
  subAgentId?: string;
  /** command 의 보낸 시각. `timestamp` 는 말풍선 자리(#17-18 ⑥ — 나간 시각, 대기 중이면 `PENDING_COMMAND_TS`)라 시각 표기에 못 쓴다. */
  submittedAt?: number;
  /** §5.5 #17-18 ⑤ — command 의 큐 상태. 말풍선이 색을 정하고 대기 중이면 [대기|합치기|즉시]·삭제를 띄운다. */
  command?: PromptCommandState;
  attachments?: string[];
  isFollowUp?: boolean;
}

/** 접을 수 있는 그룹 (tool_use+tool_result 쌍, 연속 text 블록) */
export interface TerminalGroup {
  kind: 'group';
  id: string;
  groupType: 'tool' | 'text';
  header: string;
  toolName?: string;
  timestamp: number;
  sessionLabel?: string;
  entries: TerminalEntry[];
  /** tool이 아직 실행 중 (result 없음) */
  isActive: boolean;
  /** §5.5 #17-12 — 연속 도구를 합친 묶음이면 합쳐진 호출 수(2 이상). 없으면 단일 호출. */
  runCount?: number;
  /** §5.5 #17-13 — 묶음에 등장한 도구 이름(중복 제거, 등장 순서). 헤더 칩 표시용. */
  toolNames?: string[];
}

/** 라이브 1줄 — 에이전트가 작동하는 내내 본문 하단에 1개 떠 있다(§5.5 #17-24 ②, Sub 탭과 동형). */
interface TerminalThinkingLive {
  kind: 'thinking-live';
  id: string;
  /** `working` = 작동 중(사고 포함 — #17-24 ⑦), `waiting` = 줄만 섬(§5.5 #17-18 ⑪), `compacting` = 접는 중(#17-24 ⑥). */
  mode: LiveLineMode;
  timestamp: number;
  /** §2.4 (무응답) — 무응답을 재는 시계(마지막 이벤트 시각). 모르면 `null`(Sub 탭과 동형). */
  lastActivityAt: number | null;
  /** §5.5 #17-10 ⑥-6 (턴 시계) — 평소 적는 경과의 시작점(지금 턴 · 대기면 줄 선 시각). Sub 탭과 동형. */
  turnStartedAt: number | null;
  /** §5.3 #9-1 (P) — 감춘 턴이 도는 중이면 무응답으로 안 뒤집는다(Sub 탭 `StreamThinkingLive` 와 동형). */
  hiddenTurn?: true;
  /** §5.5 #17-24 ⑥ — `compacting` 모드일 때만 — CLI 가 접기 시작한 시각(Sub 탭과 동형). */
  compactingSince?: number;
  waitingForAgentsSince?: number;
}

/** 라이브 1줄의 세 모습 → i18n 키. Sub 탭 `liveLabels` 와 같은 키여야 한다(다르면 탭을 옮길 때 말이 바뀐다, #17-18 ⑪). */
export const MAIN_LIVE_LABEL_KEY: Record<TerminalThinkingLive['mode'], string> = {
  working: 'ide.streamRenderer.working',
  waiting: 'ide.streamRenderer.waiting',
  compacting: 'ide.streamRenderer.compacting',
  delegating: 'ide.streamRenderer.delegating',
};

/** §5.5 #17-12 — 메인 탭에서도 TodoWrite 는 계획 블록으로(Sub 탭 StreamPlan 과 같은 모양 → PlanBlock 재사용). */
interface TerminalPlan {
  kind: 'plan';
  id: string;
  todos: TodoItem[];
  timestamp: number;
  superseded?: boolean;
}

export type TerminalItem = ((TerminalEntry & { kind?: undefined }) | TerminalGroup | TerminalThinkingLive | TerminalPlan) & { sortTimestamp?: number };

/** 메인 탭 타임라인 노드 — 터미널 항목 + 카드류(작업 신고/질문/검수/목록/AskUserQuestion/권한)의 합집합. */
export type MainTimelineNode =
  | { t: 'item'; item: TerminalItem }
  // §5.5 #17-12 — 같은 턴의 검수 요청은 별도 노드가 아니라 이 신고 카드 안쪽 구획으로 흡수된다.
  // §5.5 #17-18 ⑦-2 — `live` = 이 카드가 속한 턴이 아직 도는 중(헤더에 `작업 중` 배지).
  | { t: 'report'; report: AgentReport; review?: AgentReview; live?: boolean }
  | { t: 'question'; questions: AgentQuestions; live?: boolean }
  | { t: 'review'; review: AgentReview; live?: boolean }
  | { t: 'list'; list: AgentList; live?: boolean }
  | { t: 'ask'; request: AskUserQuestionRequest }
  | { t: 'permission'; permission: InlinePermission };

/** 타임라인 노드의 안정 id — Virtuoso key·앞쪽 절단 shift 카운트가 공용(중복 분기 제거). */
export function mainTimelineNodeId(n: MainTimelineNode): string {
  switch (n.t) {
    case 'report': return n.report.id;
    case 'review': return n.review.id;
    case 'list': return n.list.id;
    case 'question': return n.questions.id;
    case 'ask': return n.request.requestId;
    case 'permission': return n.permission.request.requestId;
    case 'item': return n.item.id;
  }
}

/** §5.3 #12-1 (B) — 권한 카드를 꼬리에 끼운다: 라이브 1줄·대기 말풍선 바로 위(Sub 탭 `mergeCardsIntoItems` 와 같은 자리). */
export function withTailPermission(nodes: MainTimelineNode[], permission: InlinePermission | null): MainTimelineNode[] {
  if (!permission) return nodes;
  let at = nodes.length;
  while (at > 0) {
    const n = nodes[at - 1]!;
    if (n.t !== 'item') break;
    if (n.item.kind !== 'thinking-live' && (n.item.sortTimestamp ?? n.item.timestamp) !== PENDING_COMMAND_TS) break;
    at -= 1;
  }
  return [...nodes.slice(0, at), { t: 'permission', permission }, ...nodes.slice(at)];
}

// ─── §5.5 #17-48: 메인 탭의 내 입력 — 타임라인의 command 줄(큐 명령 `cmd-*` · 훅 프롬프트 `evt-*`) ───

export const EMPTY_PROMPT_OUTLINE: readonly PromptRailEntry[] = [];

/** 내 입력(명령 말풍선) 노드인가 — 레일의 눈금 하나가 된다. */
export function isMainPromptNode(n: MainTimelineNode): boolean {
  return n.t === 'item' && n.item.kind === undefined && n.item.type === 'command';
}

/** 메인 탭 입력 목록(위→아래). 시각은 보낸 시각(`submittedAt`) — 대기 중 꼬리 표식(`timestamp`)은 시각이 아니다. */
export function mainPromptOutlineOf(timeline: readonly MainTimelineNode[]): PromptRailEntry[] {
  const out: PromptRailEntry[] = [];
  for (const n of timeline) {
    if (n.t !== 'item' || n.item.kind !== undefined || n.item.type !== 'command') continue;
    out.push({ id: n.item.id, text: n.item.text, at: n.item.submittedAt });
  }
  return out;
}

// ─── §5.5 #17-18 ⑦-5: 카드 발송 보고 한 줄 걷어내기(메인 탭 판본) ───
//   Sub 탭은 `dropCardEchoTexts`(streamItems.ts)가 같은 일을 한다. 문구 판정은 **같은 함수**
//   (`isCardEchoText`)를 쓴다 — 두 렌더 경로가 갈리면 같은 줄이 탭에 따라 보이고 안 보인다(⑦-3 과 같은 이유).

/** 이 노드 바로 뒤에 붙은 한 줄이라야 발송 보고로 본다. */
const MAIN_ECHO_CARD_TYPES: ReadonlySet<MainTimelineNode['t']> = new Set(['report', 'question', 'review', 'list']);

/** 뒤로 훑을 때 건너뛰는 노드 — 그 자체로는 에이전트가 "한 말"이 아니다(도구 묶음·회색 잡음·라이브 1줄·자국). */
function isMainEchoSkip(n: MainTimelineNode): boolean {
  if (n.t !== 'item') return false;
  const it = n.item;
  if (it.kind === 'group') return it.groupType === 'tool';
  if (it.kind === 'thinking-live') return true;
  // §5.5 #17-39 — 단계 자국(`step`)도 말이 아니다(Sub 탭 CARD_ECHO_SKIP_KINDS 와 같은 목록).
  // §5.5 #17-18 ⑦-6 — 목표 창 블록뿐인 본문도 화면에 안 그려지므로 말이 아니다(Sub 탭 precededByCard 와 같은 함수).
  if (it.kind === undefined) {
    if (it.type === 'text') return isInvisibleStreamText(it.text);
    return it.type === 'system' || it.type === 'tool_use' || it.type === 'tool_result' || it.type === 'step';
  }
  return false;
}

/** 이 노드가 단독 본문 한 줄이면 그 내용, 아니면 null(묶인 본문은 이미 접혀 있어 대상이 아니다). */
function mainEchoTextOf(n: MainTimelineNode): string | null {
  if (n.t !== 'item') return null;
  const it = n.item;
  return it.kind === undefined && it.type === 'text' ? it.text : null;
}

/** `sofar[0..end)` 의 마지막 "말" 이 카드인가(도구·시스템 노드는 건너뛴다). */
function precededByCardNode(sofar: readonly MainTimelineNode[], end: number): boolean {
  for (let k = end - 1; k >= 0; k--) {
    const n = sofar[k]!;
    if (isMainEchoSkip(n)) continue;
    return MAIN_ECHO_CARD_TYPES.has(n.t);
  }
  return false;
}

/** 뺄 것이 하나도 없으면 입력 배열을 그대로 돌려준다(노드 참조 안정 = 재측정 없음). */
export function dropCardEchoNodes(nodes: MainTimelineNode[]): MainTimelineNode[] {
  let out: MainTimelineNode[] | null = null;
  for (let i = 0; i < nodes.length; i++) {
    const n = nodes[i]!;
    const content = mainEchoTextOf(n);
    if (content !== null && isCardEchoText(content) && precededByCardNode(out ?? nodes, out ? out.length : i)) {
      if (!out) out = nodes.slice(0, i);
      continue;
    }
    if (out) out.push(n);
  }
  return out ?? nodes;
}

/** §5.5 #17-18 ⑦-8 메인 탭 판 — 노드의 역할. 도구 묶음·도구 줄은 멈춤, 자국·시스템·라이브 1줄은 건너뜀. */
export function mainCardSettleRole(n: MainTimelineNode): CardSettleRole {
  if (MAIN_ECHO_CARD_TYPES.has(n.t)) return 'card';
  if (n.t !== 'item') return 'stop';
  const it = n.item;
  if (it.kind === 'thinking-live') return 'skip';
  if (it.kind !== undefined) return 'stop';
  if (it.type === 'text') return isInvisibleStreamText(it.text) ? 'skip' : 'text';
  return it.type === 'system' || it.type === 'step' ? 'skip' : 'stop';
}

/** 같은 세션의 본문만 카드가 넘는다 — 세션을 모르는 카드·줄은 옮기지 않는다. */
export function sameMainCardOwner(card: MainTimelineNode, text: MainTimelineNode): boolean {
  if (text.t !== 'item' || text.item.kind !== undefined || !text.item.subAgentId) return false;
  const sub = card.t === 'report' ? card.report.subAgentId
    : card.t === 'question' ? card.questions.subAgentId
    : card.t === 'review' ? card.review.subAgentId
    : card.t === 'list' ? card.list.subAgentId
    : undefined;
  return sub !== undefined && sub === text.item.subAgentId;
}

// §5.5 #17-18 ⑦-7 — 카드 발신 도구 후보(메인 탭 판). 판정은 Sub 탭과 같은 `cardPlacementTs`, 후보 자리는 그 도구가 든 묶음(카드는 묶음 아래).
// 간결은 묶음이 없어 신고 시각 그대로.

/** 도구 묶음에서 카드 발신 후보를 세션별로 뽑는다. */
export function collectMainCardSenderCalls(items: readonly TerminalItem[]): Map<string, CardSenderCall[]> {
  const bySub = new Map<string, CardSenderCall[]>();
  for (const it of items) {
    if (it.kind !== 'group' || it.groupType !== 'tool') continue;
    const entries = it.entries;
    for (let k = 0; k < entries.length; k++) {
      const use = entries[k]!;
      if (use.type !== 'tool_use' || !use.subAgentId || !isCardSenderCandidate(use.toolName, use.text)) continue;
      // 이 호출의 결과 = 다음 호출 전까지 따라붙은 결과 줄들(`groupEntries` 가 짝지은 그대로).
      let output = '';
      for (let j = k + 1; j < entries.length && entries[j]!.type !== 'tool_use'; j++) {
        if (entries[j]!.type === 'tool_result') output += entries[j]!.text;
      }
      const calls = bySub.get(use.subAgentId);
      const call: CardSenderCall = { at: use.timestamp, sortTs: it.timestamp, input: use.text, output };
      if (calls) calls.push(call); else bySub.set(use.subAgentId, [call]);
    }
  }
  return bySub;
}

/** 이 카드가 설 정렬 키 — 같은 세션의 후보로만 판정한다(세션을 모르는 카드는 신고 시각 그대로). */
export function mainCardPlacementTs(
  kind: SentCardKind,
  card: { id: string; createdAt: number; subAgentId?: string },
  callsBySub: ReadonlyMap<string, readonly CardSenderCall[]>,
): number {
  return cardPlacementTs(kind, card, card.subAgentId ? callsBySub.get(card.subAgentId) : undefined);
}

// ─── §5.5 #17-39 ⑩: 간결에서 이어 붙은 사고 자국 합치기(메인 탭 판본) ───
//   판정은 Sub 탭(`applyStreamDensity`)과 **같은 함수**(`mergeAdjacentThinkTraces`)가 한다 — 여기는 읽기·쓰기만.

/** 타임라인 노드가 사고 자국이면 합치기가 읽는 모양으로, 아니면 `null`(= 구간이 끊긴다 — 본문·카드·라이브 1줄 전부). */
export function readMainStepTrace(n: MainTimelineNode): ThinkTraceView | null {
  if (n.t !== 'item' || n.item.kind !== undefined || n.item.type !== 'step') return null;
  const e = n.item;
  return { ms: (e.endedAt ?? e.timestamp) - e.timestamp, chars: e.stepChars ?? 0, owner: e.stepOwner };
}

/** 합친 시간·분량을 든 새 노드 — id·자리는 첫 자국 그대로, `endedAt` 은 시작 + 사고 시간의 합(Sub 탭과 같은 규약). */
export function writeMainStepTrace(n: MainTimelineNode, ms: number, chars: number): MainTimelineNode {
  if (n.t !== 'item' || n.item.kind !== undefined) return n;
  return { t: 'item', item: { ...n.item, endedAt: n.item.timestamp + ms, stepChars: chars } };
}

/** §5.5 읽기 설정 — 메인 탭은 `.ide-md` 그리드가 없어 도구 줄·도구 묶음만 칼럼 밖으로, 나머지는 칼럼 안. */
export function mainTimelineReadingKind(n: MainTimelineNode): string {
  if (n.t !== 'item') return n.t;
  if (n.item.kind === 'group') return n.item.groupType === 'tool' ? 'toolgroup' : n.item.groupType;
  if (n.item.kind === 'plan' || n.item.kind === 'thinking-live') return n.item.kind;
  return n.item.type === 'tool_use' || n.item.type === 'tool_result' ? 'tool' : n.item.type;
}

/** 스트림 이벤트 + 명령 대기열 + agentEvents를 통합하여 터미널 항목 생성 */
export function buildEntries(
  commands: QueuedCommand[],
  subAgents: SubAgent[],
  streams: Record<string, SubAgentStreamEvent[]>,
  activeSessionId: string | null,
  agentEvents: AgentEvent[],
  // §5.5 #17-12 ③ — 실패 사유를 사람 문장으로 바꾸는 로케일 주입(이 함수는 순수하게 유지한다).
  formatError: (error: CommandError) => string,
  // Recovery follows original command states, not displayCommands' promoted queued copies.
  originalCommands: QueuedCommand[] = commands,
  runningTasks?: RunningSubagentTask[],
  projectionCache?: MainStreamProjectionCache<TerminalEntry>,
): TerminalEntry[] {
  const entries: TerminalEntry[] = [];
  projectionCache?.retain(new Set(Object.keys(streams)));
  const subLabelMap = new Map(subAgents.map((s) => [s.id, s.label]));
  const stoppedTurns = new Map<string, { start: number; end: number; labelKey: string }>();
  const eventSortTimestamps = new Map<string, number>();
  const commandsBySession = new Map<QueuedCommand['subAgentId'], QueuedCommand[]>();
  for (const cmd of commands) {
    const sessionCommands = commandsBySession.get(cmd.subAgentId) ?? [];
    sessionCommands.push(cmd);
    commandsBySession.set(cmd.subAgentId, sessionCommands);
  }
  for (const [subId, sessionCommands] of commandsBySession) {
    const anchors = dispatchedTurnAnchorsAsc(sessionCommands);
    const events = subId ? streams[subId] ?? [] : [];
    const eventTurns = mainStreamTurnIds(events, anchors);
    const lastEventAt = new Map<string, number>();
    for (const [index, evt] of events.entries()) {
      const turnId = eventTurns[index];
      if (turnId) lastEventAt.set(turnId, Math.max(lastEventAt.get(turnId) ?? -Infinity, evt.timestamp));
    }
    for (const cmd of sessionCommands) {
      const labelKey = turnStopLabelKey(cmd.stopReason, cmd.status, cmd.result);
      if (cmd.silent || labelKey !== 'ide.turnStop.cancelled') continue;
      const start = commandAnchorTs(cmd);
      const next = anchors.find((anchor) => anchor.ts > start)?.ts;
      const last = Math.max(start + (turnResultText(cmd.result) ? 1 : 0), lastEventAt.get(cmd.id) ?? start);
      // A combined view has several session tails: keep each stop with its own output,
      // rather than sending every session's last stop to the bottom of the entire view.
      const end = Math.min(last + 0.5, next === undefined ? Infinity : next - 0.5);
      stoppedTurns.set(cmd.id, { start, end, labelKey });
    }
    for (const [index, evt] of events.entries()) {
      const turnId = eventTurns[index];
      const stopped = turnId ? stoppedTurns.get(turnId) : undefined;
      if (!stopped) continue;
      const sortTimestamp = Math.max(stopped.start, Math.min(evt.timestamp, stopped.end));
      if (sortTimestamp !== evt.timestamp) {
        eventSortTimestamps.set(evt.id, sortTimestamp);
        if (evt.eventType === 'thinking') eventSortTimestamps.set(`step-${evt.id}`, sortTimestamp);
      }
    }
  }

  /** Main/sub views share the transport accumulator; each session owns a separate episode. */
  const pushStreamEntries = (events: SubAgentStreamEvent[], subId: string, label?: string): void => {
    const sessionCommands = originalCommands.filter((cmd) => cmd.subAgentId === subId);
    const anchors = dispatchedTurnAnchorsAsc(sessionCommands);
    const sub = subAgents.find((candidate) => candidate.id === subId);
    const running = sub !== undefined && isSessionRunning(buildSessionRunInputs({
      sub, commands: originalCommands, runningTasks, acknowledged: false,
    }));
    const cacheInput = { events, anchors, commands: sessionCommands, running, label, formatError };
    const cached = projectionCache?.get(subId, cacheInput);
    if (cached) { for (const row of cached) entries.push(row); return; }
    const streamEntries: TerminalEntry[] = [];
    const eventTurns = mainStreamTurnIds(events, anchors);
    const recovery = new TransportRecoveryAccumulator();
    const errors = new StreamErrorAccumulator();
    const recoveryRows: StreamSystem[] = [];
    const makeStreamEntry = (evt: SubAgentStreamEvent): TerminalEntry => ({
      id: evt.id,
      type: evt.imagePath ? 'image' : evt.eventType,
      text: evt.eventType === 'error' ? formatError(parseStreamErrorContent(evt.content))
        : evt.eventType === 'result' ? turnResultText(evt.content) : evt.content,
      timestamp: evt.timestamp,
      sessionLabel: label,
      toolName: evt.toolName,
      subAgentId: subId,
      ...(evt.eventType === 'error' ? { error: parseStreamErrorContent(evt.content) } : {}),
      ...(evt.imagePath ? { imageSubAgentId: subId } : {}),
    });
    for (const [index, rawEvent] of events.entries()) {
      const evt = codexNoticeDisplayEvent(rawEvent);
      if (evt.eventType === 'result' && !turnResultText(evt.content)) continue;
      // Thinking is evidence of resumed work even though its raw body is hidden below.
      if (recovery.consume(evt, eventTurns[index] ?? null, recoveryRows)) continue;
      if (isThinkingActivity(evt) || isHiddenSystemEvent(evt)) continue;
      if (!errors.consume(evt, eventTurns[index] ?? null, streamEntries, makeStreamEntry, events[index - 1])) streamEntries.push(makeStreamEntry(evt));
    }
    recovery.projectStopped(recoveryRows, sessionCommands, running);
    for (const row of recoveryRows) {
      streamEntries.push({
        id: row.id, type: 'system', text: row.content, timestamp: row.timestamp,
        sessionLabel: label, transportRecovery: row.transportRecovery,
      });
    }
    pushThinkTraces(events, subId, label, streamEntries);
    projectionCache?.set(subId, cacheInput, streamEntries);
    for (const row of streamEntries) entries.push(row);
  };

  /** §5.5 #17-39 — 사고 런 → 단계 자국. 판정은 Sub 탭과 같은 `collectThinkRuns`(펄스·숨김 system 제외) — 탭마다 자국 수가 달라지지 않게. */
  const pushThinkTraces = (events: SubAgentStreamEvent[], subId: string, label: string | undefined, target: TerminalEntry[]): void => {
    for (const run of collectThinkRuns(events, (e) => isThinkingPulse(e) || isHiddenSystemEvent(e))) {
      target.push({
        id: `step-${run.firstId}`,
        type: 'step',
        text: '',
        timestamp: run.startedAt,
        endedAt: run.endedAt,
        stepChars: run.chars,
        // §5.5 #17-39 ⑩ — 런을 끊는 주인(중첩 Task)에 세션까지 더한 키. 전체 보기에서 세션이 섞여 와도 안 섞인다.
        stepOwner: run.nested ? `${subId}/${run.nested}` : subId,
        ...(label ? { sessionLabel: label } : {}),
      });
    }
  };

  // 메인 뷰: Hook 에이전트의 기존 프롬프트+결과 표시
  if (activeSessionId === null && agentEvents.length > 0) {
    for (const evt of agentEvents) {
      entries.push({
        id: `evt-${evt.id}`,
        type: 'command',
        text: evt.message,
        timestamp: evt.timestamp,
        // 훅 이벤트는 큐를 거치지 않는다 — 잡힌 그 시각이 곧 사용자가 보낸 시각이다.
        submittedAt: evt.timestamp,
      });
      if (evt.response) {
        entries.push({
          id: `res-${evt.id}`,
          type: 'result',
          text: evt.response,
          timestamp: evt.timestamp + 1,
        });
      }
    }
  }

  // 대기열 프롬프트는 상태 무관(대기 포함) 내 말풍선으로(§5.5 #17-18 ⑤). 상태는 `command` 로 — 색과 대기 중 방식 칩·삭제는 말풍선이 그린다.
  const targetCmds = activeSessionId === null
    ? commands
    : commands.filter((c) => c.subAgentId === activeSessionId);

  for (const cmd of targetCmds) {
    const sessionLabel = activeSessionId === null && cmd.subAgentId
      ? subLabelMap.get(cmd.subAgentId)
      : undefined;

    entries.push({
      id: `cmd-${cmd.id}`,
      type: 'command',
      text: cmd.text,
      // §5.5 #17-18 ⑥ — 큐에 넣은 시각이 아니라 **나간 시각**에 선다. 대기 중이면 꼬리로 밀려
      //   화면 맨 아래에 남고(=다음에 나갈 것), dispatch 되는 순간 그 자리에 고정돼 턴 경계선이 된다.
      timestamp: commandAnchorTs(cmd),
      // 말풍선이 "언제 보낸 글인가"를 말할 때 쓰는 값은 그 꼬리 표식이 아니라 실제 투입 시각이다.
      submittedAt: cmd.timestamp,
      sessionLabel,
      attachments: cmd.attachments,
      ...(cmd.dispatchMode === 'steer' ? { isFollowUp: true } : {}),
      command: {
        status: cmd.status,
        ...(cmd.dispatchMode ? { dispatchMode: cmd.dispatchMode } : {}),
        commandId: cmd.id,
        ...(cmd.dispatchMode === 'steer' ? { liveDelivery: followUpDeliveryOf(cmd) } : {}),
      },
    });
    for (const message of cmd.followUps ?? []) {
      entries.push({
        // §5.5 #17-18 ⑥-6 — Sub 탭과 같은 자리(엔진이 받은 시각).
        id: `cmd-${message.id}`, type: 'command', text: message.text,
        timestamp: followUpAnchorTs(message), submittedAt: message.timestamp,
        attachments: message.attachments, sessionLabel, isFollowUp: true,
        command: { status: 'completed', dispatchMode: 'steer', liveDelivery: { state: 'delivered' } },
      });
    }
    const stopped = stoppedTurns.get(cmd.id);
    if (stopped) {
      entries.push({
        id: `turnstop-${cmd.id}`, type: 'turnstop', text: 'stop',
        timestamp: stopped.end, stopLabelKey: stopped.labelKey, sessionLabel,
      });
    }
  }

  // 스트림 이벤트에서 실시간 출력
  if (activeSessionId === null) {
    // 전체 보기 — 모든 서브에이전트의 스트림
    for (const [subId, events] of Object.entries(streams)) {
      // 현재 에이전트의 서브에이전트만
      if (!subLabelMap.has(subId) && subAgents.length > 0) continue;
      pushStreamEntries(events, subId, subLabelMap.get(subId));
    }
  } else {
    // 특정 세션만
    const events = streams[activeSessionId];
    if (events) {
      pushStreamEntries(events, activeSessionId);
    }
  }

  // 완료/오류 결과 — 그 턴의 말이 스트림에 없을 때만 cmd.result 폴백(§5.5 #17-12 ③-3, Sub 탭과 같은 턴 단위 `turnCoverageOf`).
  const coverageBySub = new Map<string, TurnCoverage>();
  const coverageFor = (subId: string): TurnCoverage => {
    let cov = coverageBySub.get(subId);
    if (!cov) {
      cov = turnCoverageOf(streams[subId] ?? [], dispatchedTurnAnchorsAsc(commands.filter((c) => c.subAgentId === subId)));
      coverageBySub.set(subId, cov);
    }
    return cov;
  };
  for (const cmd of targetCmds) {
    if (cmd.status !== 'completed' && cmd.status !== 'error') continue;
    const sessionLabel = activeSessionId === null && cmd.subAgentId
      ? subLabelMap.get(cmd.subAgentId)
      : undefined;

    const coverage = cmd.subAgentId ? coverageFor(cmd.subAgentId) : emptyTurnCoverage();
    // §5.5 #17-12 ③ — 실패 사유. 그 턴의 오류 줄이 스트림에 이미 있으면 그 자리가 진짜 시점이므로 겹쳐 쓰지 않는다.
    if (cmd.status === 'error' && cmd.error && !coverage.failed.has(cmd.id)) {
      entries.push({
        id: `cmderr-${cmd.id}`,
        type: 'error',
        // §5.5 #17-18 ⑥ — 결과 줄은 그 명령의 말풍선 **바로 아래**에 붙는다(같은 기준 + 1).
        text: formatError(cmd.error),
        error: cmd.error,
        timestamp: commandAnchorTs(cmd) + 1,
        sessionLabel,
      });
    }
    const result = turnResultText(cmd.result);
    if (!result) continue;
    // 그 턴의 본문·result 줄이 버퍼에 있으면 답은 이미 스트림에서 그려진다 — 창 밖으로 밀려난 턴만 여기서 말한다.
    if (coverage.answered.has(cmd.id)) continue;

    entries.push({
      id: `cmdres-${cmd.id}`,
      type: cmd.status === 'error' ? 'error' : 'result',
      text: result,
      timestamp: commandAnchorTs(cmd) + 1,
      ...(stoppedTurns.has(cmd.id) ? { sortTimestamp: Math.min(commandAnchorTs(cmd) + 1, stoppedTurns.get(cmd.id)!.end) } : {}),
      sessionLabel,
    });
  }

  for (let i = 0; i < entries.length; i++) {
    const entry = entries[i]!;
    const sortTimestamp = eventSortTimestamps.get(entry.id);
    // Cached session rows are shared, so a stop-boundary overlay is always a new object.
    if (sortTimestamp !== undefined) entries[i] = { ...entry, sortTimestamp };
  }
  const ordered = orderMainEntries(entries);
  const runEnds = mainEntryRunEnds(ordered);

  // 같은 세션의 연속 text 는 한 말풍선으로 합친다(델타 조각 — StreamRenderer textBuf 와 같다). 세션이 다르거나 비-text 가 끼면 끊는다.
  const coalesced: TerminalEntry[] = [];
  for (let i = 0; i < ordered.length;) {
    const entry = ordered[i]!;
    if (entry.type !== 'text') { coalesced.push(entry); i++; continue; }
    const end = runEnds[i]!;
    const merged = { ...entry, endedAt: entry.timestamp };
    for (let j = i + 1; j < end; j++) {
      merged.text += ordered[j]!.text;
      // §5.5 #17-39 — 마지막 델타의 실제 시각. 정렬키로 바꾸지 않는다.
      merged.endedAt = ordered[j]!.timestamp;
    }
    coalesced.push(merged);
    i = end;
  }
  return coalesced;
}

// ─── flat 항목 → 그룹화 ───

/** tool_use+tool_result 쌍을 접을 수 있는 그룹으로, 연속 text를 하나로 묶기.
 *  §5.5 #17-15 — 사고는 buildEntries 단계에서 이미 빠졌다(묶을 대상이 없다). */
/** §5.5 #17-12 — 메인 탭 밀도(Sub 탭 streamDensity 와 같은 규칙): 연속 동종 도구(진행 중 제외) → `도구 ×N`, 같은 턴의 옛 계획은 접기. `raw` 는 그대로. */
export function applyMainDensity(items: TerminalItem[], density: StreamDensity): TerminalItem[] {
  // §5.5 #17-13 ⑤-3 — 작업 칩(시작·끝)을 한 줄로 접는다. Sub 탭(`applyStreamDensity`)과 **같은 함수**라
  //   두 탭이 같은 스트림을 같은 모양으로 접는다.
  const folded = foldTaskChips(
    items,
    (it) => (it.kind === undefined && it.type === 'system' && !it.transportRecovery ? it.text : null),
    (it, text) => (it.kind === undefined && it.type === 'system' ? { ...it, text } : it),
  );
  if (density === 'raw') return folded;

  // §5.5 #17-13 ⑤ — SDK 상태 칩(`[task_started]` 레일 점)은 간결/표준에서 그리지 않는다(내용 없는 한 줄).
  //   내용이 있는 system 본문(권한 결정 등)은 subtype 단독 패턴이 아니므로 그대로 남는다.
  // §5.5 #17-15 — 사고는 밀도 축에서 빠졌다(항목 조립 시점에 이미 없다 — 여기서 거를 것이 없다).
  const shown = folded.filter((it) => (
    !(it.kind === undefined && it.type === 'system' && !it.transportRecovery && isSystemSubtypeChip(it.text))
  ));

  // (1) 옛 계획 접기 — 뒤에서부터 훑으며 같은 턴에서 더 새로운 계획을 본 적 있으면 superseded.
  const marked = shown.slice();
  let seenNewerPlan = false;
  for (let k = shown.length - 1; k >= 0; k--) {
    const it = shown[k]!;
    if (it.kind === undefined && it.type === 'command' && !it.isFollowUp) { seenNewerPlan = false; continue; }
    if (it.kind !== 'plan') continue;
    if (seenNewerPlan) { if (!it.superseded) marked[k] = { ...it, superseded: true }; }
    else { seenNewerPlan = true; if (it.superseded) marked[k] = { ...it, superseded: false }; }
  }

  // (2) 도구 실행 묶기 — §5.5 #17-13: 도구 이름을 가리지 않고, 사이에 낀 잡음(빈 줄·system)도 넘어간다.
  //   §5.5 #17-16: **진행 중 도구도 묶고**(밖에 두면 끝나는 순간 흡수되며 화면이 출렁인다), 문턱 없이
  //   1개짜리 런부터 감싼다. 지금 하는 일은 접힌 묶음이 그리는 "최근 도구 한 줄"이 계속 보여준다.
  const groupableTool = (it: TerminalItem): it is TerminalGroup =>
    it.kind === 'group' && it.groupType === 'tool';
  const filler = (it: TerminalItem): boolean => {
    if (it.kind !== undefined) return false;
    if (it.type === 'system') return !it.transportRecovery;
    return it.type === 'text' && it.text.trim() === '';
  };
  const out: TerminalItem[] = [];
  let i = 0;
  while (i < marked.length) {
    const cur = marked[i]!;
    if (groupableTool(cur)) {
      let j = i + 1;
      let lastToolEnd = i + 1; // 꼬리 잡음은 묶지 않는다(다음 대화의 머리).
      let runCount = 1;
      while (j < marked.length) {
        const next = marked[j]!;
        if (groupableTool(next)) { runCount++; j++; lastToolEnd = j; continue; }
        if (filler(next)) { j++; continue; }
        break;
      }
      const entries: TerminalEntry[] = [];
      const toolNames: string[] = [];
      let runActive = false;
      for (let k = i; k < lastToolEnd; k++) {
        const it = marked[k]!;
        if (it.kind === 'group') {
          entries.push(...it.entries);
          const name = it.toolName ?? it.header;
          if (name && !toolNames.includes(name)) toolNames.push(name);
          runActive = it.isActive; // 활성은 런의 마지막 도구에만 — 뒤 도구가 오면 자동으로 덮인다.
        } else if (it.kind === undefined) {
          entries.push(it);
        }
      }
      // id 는 첫 묶음 id 고정 — 묶음이 자라도 펼침 상태가 유지된다(Sub 탭 toolgroup 과 동일 규칙).
      out.push({ ...cur, entries, runCount, toolNames, isActive: runActive });
      i = lastToolEnd;
      continue;
    }
    out.push(cur);
    i++;
  }

  // §5.5 #17-21 ① / #17-24 ① — 간결은 도구 묶음을 진행 중이든 뺀다(남기면 시작·완료마다 깜빡인다 — 작동 중은 라이브 1줄이 알린다).
  // 흡수된 오류·권한 결정 system 본문은 묶음 밖으로 꺼내 남긴다.
  if (density === 'compact') {
    const compacted: TerminalItem[] = [];
    for (const it of out) {
      if (!(it.kind === 'group' && it.groupType === 'tool')) { compacted.push(it); continue; }
      for (const e of it.entries) {
        if (e.type === 'system' && (e.transportRecovery || !isSystemSubtypeChip(e.text))) compacted.push(e);
      }
    }
    // §5.5 #17-43 — 본문은 **하나도 걸러내지 않는다**(Sub 탭 `applyStreamDensity` 와 동일). 종전
    //   규칙(#17-26 ①)의 "턴당 처음·마지막" 상한이 사이의 발견·경고·결정까지 잘라 냈다. 간결이 숨기는
    //   것은 명령창(도구 묶음)뿐이다.
    return compacted;
  }
  return out;
}

export function groupEntries(flat: TerminalEntry[]): TerminalItem[] {
  const items: TerminalItem[] = [];
  const runEnds = mainEntryRunEnds(flat);
  let i = 0;

  while (i < flat.length) {
    const cur = flat[i]!;

    // §5.5 #17-15 — 사고는 buildEntries 에서 이미 걸러졌다(그룹으로 묶을 대상 자체가 없다).

    // §5.5 #17-12 — TodoWrite 는 계획 블록으로 승격(짝 tool_result 는 계획에 흡수돼 별도 줄이 되지 않는다).
    if (cur.type === 'tool_use' && cur.toolName === PLAN_TOOL_NAME) {
      const todos = parsePlanTodos(cur.text);
      if (todos) {
        const j = runEnds[i]!;
        items.push({ kind: 'plan', id: `plan-${cur.id}`, todos, timestamp: cur.timestamp, sortTimestamp: cur.sortTimestamp });
        i = j;
        continue;
      }
    }

    // tool_use → 뒤따르는 tool_result(들)까지 그룹 (단독 tool_use도 감쌈 → 활성 표시)
    if (cur.type === 'tool_use') {
      const j = runEnds[i]!;
      const children = flat.slice(i, j);
      const hasResult = children.length > 1;
      items.push({
        kind: 'group',
        id: `grp-${cur.id}`,
        groupType: 'tool',
        header: cur.toolName ?? 'Tool',
        toolName: cur.toolName,
        timestamp: cur.timestamp,
        sortTimestamp: cur.sortTimestamp,
        sessionLabel: cur.sessionLabel,
        entries: children,
        isActive: !hasResult,
      });
      i = j;
      continue;
    }

    // AI 설명(text)은 접어서 숨기지 않는다 — buildEntries 에서 같은 세션 연속 text 는 이미 한 말풍선으로
    // 합쳐졌으므로, 여기선 그대로 인라인 말풍선으로 펼쳐 보인다(전체 탭에서 설명이 "…(+N lines)" 뒤로
    // 숨던 문제 제거). 도구/생각 묶음만 접을 수 있는 그룹으로 유지.

    items.push(cur);
    i++;
  }

  return items;
}
