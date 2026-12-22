import { CMD_BLOCK_REASON_MAX, sanitizeCmdEngineText } from '@vibisual/shared';
import type { CmdAttentionEvent, CmdBlockedKind, HookEventPayload } from '@vibisual/shared';
import { isFailedTurnEnd, isSessionEndEvent, isTurnEndEventName } from './hookEventClass.js';
import { describeToolTarget } from './subagentActivity.js';

// §4 (CMD 2차 ⑩(D)·⑪(E)) — 훅 한 건이 CMD 탭에 무엇을 뜻하나(순수 해석). 쓰고 알리는 것은 `SubAgentManager`·라우트 몫이다.
// Windows 의 Claude 는 제어열로 상태를 말하지 않으므로 "도는 중·막힘·끝남"의 근거는 여기와 화면 글자뿐이다.

/** 엔진이 사용자에게 물은 것. `key` 는 그 물음을 부른 도구 호출의 지문 — 다른 도구의 끝이 이 물음을 걷지 않게. */
export interface CmdHookAsk {
  kind: CmdBlockedKind;
  reason?: string;
  key?: string;
}

/** 훅 한 건이 말하는 것. 없는 칸은 "말하지 않았다". */
export interface CmdHookSignal {
  /** `turn` 턴 안에서 일이 났다 · `rest` 엔진이 입력을 기다린다(턴 끝·세션 열림) · `leave` 엔진이 이 터미널을 떠났다. */
  phase?: 'turn' | 'rest' | 'leave';
  failed?: boolean;
  /** 곧 물음이 뜬다 — 다른 훅이 대신 답하면 창이 안 뜨므로 `asking` 이나 화면 글자가 확인해 줄 때까지는 막힘이 아니다. */
  ask?: CmdHookAsk;
  /** 물음 창이 떠서 사용자를 기다린다(엔진의 확인). */
  asking?: CmdHookAsk;
  /** 이 물음이 걷혔나. 없으면 아무 물음도 걷지 않는다. 도구가 끝날 때마다 오므로 지문은 걸린 물음이 있을 때만 만든다. */
  settles?: (ask: CmdHookAsk) => boolean;
  /** 읽지 않은 주의로 올릴 한 건. */
  attention?: CmdAttentionEvent;
}

/**
 * **턴 안에서만** 나는 이벤트 — 탭을 "실행 중"으로 올리는 근거. 세션 열림·유휴 알림·설정 변경처럼 쉬는 동안에도 오는 것을 넣지 마라 —
 * 짝이 되는 턴 끝이 없어, 아무 일도 안 하는 탭이 `CMD_HOOK_AUTHORITY_TTL_MS` 내내 돈다.
 */
export const CMD_IN_TURN_HOOK_EVENTS: ReadonlySet<string> = new Set([
  'UserPromptSubmit', 'UserPromptExpansion',
  'PreToolUse', 'PostToolUse', 'PostToolUseFailure', 'PostToolBatch',
  'PermissionRequest', 'PermissionDenied', 'Elicitation', 'ElicitationResult',
  'SubagentStart', 'TaskCreated', 'TaskCompleted',
  'PreCompact', 'PostCompact',
]);

/** 부르는 것 자체가 사용자에게 묻는 도구 — 권한이 아니라 답을 기다린다. */
const QUESTION_TOOLS: ReadonlySet<string> = new Set(['AskUserQuestion']);
const PLAN_TOOL = 'ExitPlanMode';

const oneLine = (text: unknown): string | undefined =>
  (typeof text === 'string' ? sanitizeCmdEngineText(text, CMD_BLOCK_REASON_MAX) || undefined : undefined);

const TOOL_KEY_MAX = 2000;

/**
 * 같은 도구 호출인가를 견주는 지문. `PermissionRequest` 에는 `tool_use_id` 가 실리지 않는다(공개 훅 문서).
 * 질문·계획 창은 답하는 사이 입력이 달라져(고른 답이 붙고 계획을 고친다) 이름만 본다 — 한 번에 하나만 뜬다.
 */
function toolKey(body: HookEventPayload): string | undefined {
  if (!body.tool_name) return undefined;
  if (QUESTION_TOOLS.has(body.tool_name) || body.tool_name === PLAN_TOOL) return body.tool_name;
  const input = JSON.stringify(body.tool_input ?? null);
  return `${body.tool_name} ${input.length} ${input.slice(0, TOOL_KEY_MAX)}`;
}

const settlesAny = (): boolean => true;

const MARKDOWN_LEAD_RE = /^(?:#{1,6}\s+|[-*+]\s+|>\s+|\d{1,2}[.)]\s+)+/u;

/** 글의 첫 문장 줄 — 알림·막힘의 근거 한 줄에 쓴다. 코드 펜스·구분선·카드 마커는 건너뛴다. */
export function firstSentenceLine(message: string): string | undefined {
  for (const raw of message.split('\n')) {
    const line = raw.trim();
    if (!line || /^(?:```|~~~|-{3,}$|\*{3,}$|={3,}$|\||::VIBISUAL)/u.test(line)) continue;
    const text = oneLine(line.replace(MARKDOWN_LEAD_RE, '').replace(/\*\*|__|`/gu, ''));
    if (text) return text;
  }
  return undefined;
}

/** 물음의 근거 한 줄 — 질문 도구면 질문 글, 계획 승인이면 계획의 첫 줄, 아니면 `도구 · 대상`. */
function toolAskReason(body: HookEventPayload): string | undefined {
  const tool = body.tool_name;
  if (!tool) return undefined;
  if (QUESTION_TOOLS.has(tool)) {
    const first: unknown = Array.isArray(body.tool_input?.['questions']) ? body.tool_input['questions'][0] : undefined;
    const question = oneLine((first as { question?: unknown } | undefined)?.question);
    if (question) return question;
  }
  if (tool === PLAN_TOOL) {
    const plan: unknown = body.tool_input?.['plan'];
    const title = typeof plan === 'string' ? firstSentenceLine(plan) : undefined;
    if (title) return title;
  }
  return oneLine([tool, describeToolTarget(tool, body.tool_input)].filter(Boolean).join(' · '));
}

/** 훅 본문 → CMD 탭의 신호. `isSubagent` 는 서브에이전트 안에서 난 사건인가(그 끝은 이 터미널의 턴 끝이 아니다). */
export function cmdHookSignalOf(body: HookEventPayload, isSubagent: boolean): CmdHookSignal {
  const event = body.hook_event_name;
  if (isSessionEndEvent(event)) return { phase: 'leave', settles: settlesAny };
  if (isTurnEndEventName(event)) {
    if (isSubagent) return {};
    const failed = isFailedTurnEnd(event);
    const text = firstSentenceLine(body.last_assistant_message ?? '');
    return { phase: 'rest', ...(failed ? { failed } : {}), settles: settlesAny, attention: { kind: failed ? 'error' : 'turnEnd', ...(text ? { text } : {}) } };
  }
  // 압축 뒤의 재시작은 턴 한가운데다 — 쉬는 것으로 읽으면 도는 탭이 꺼진다.
  if (event === 'SessionStart') return body.source === 'compact' ? {} : { phase: 'rest', settles: settlesAny };

  if (event === 'Notification') {
    const type = body.notification_type ?? body.type;
    if (type === 'permission_prompt') return { asking: { kind: 'permission', ...reasonOf(oneLine(body.message)) } };
    if (type === 'elicitation_dialog') return { asking: { kind: 'question', ...reasonOf(oneLine(body.message)) } };
    return {};
  }

  const signal: CmdHookSignal = CMD_IN_TURN_HOOK_EVENTS.has(event) ? { phase: 'turn' } : {};
  if (event === 'PermissionRequest') {
    const kind: CmdBlockedKind = body.tool_name && QUESTION_TOOLS.has(body.tool_name) ? 'question' : 'permission';
    const key = toolKey(body);
    signal.ask = { kind, ...reasonOf(toolAskReason(body)), ...(key ? { key } : {}) };
  } else if (event === 'Elicitation') {
    signal.ask = { kind: 'question', ...reasonOf(oneLine(body.message)) };
  } else if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
    signal.settles = (ask) => ask.key === undefined || ask.key === toolKey(body);
  } else if (event === 'UserPromptSubmit' || event === 'PermissionDenied' || event === 'ElicitationResult') {
    signal.settles = settlesAny;
  }
  return signal;
}

function reasonOf(reason: string | undefined): { reason?: string } {
  return reason ? { reason } : {};
}
