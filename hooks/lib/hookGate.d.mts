/** `hookGate.mjs` 의 타입 — 데스크톱 훅 입구(TS)가 같은 변환을 쓰기 위한 선언. 구현은 .mjs 한 곳. */

export type HookOutput = Record<string, unknown>;

export interface HookGatePayload {
  session_id?: unknown;
  tool_name?: unknown;
  tool_input?: unknown;
  cwd?: unknown;
  turn_id?: unknown;
  permission_mode?: unknown;
  [key: string]: unknown;
}

export interface HookGateIds {
  subAgentId?: string | undefined;
  parentAgentId?: string | undefined;
}

export const HOOK_GATE_HEADER: 'x-vibisual-hook-gate';
export const HOOK_GATE_PRE_TOOL_USE: 'pre-tool-use';
export const HOOK_GATE_HANDLED: 'handled';
export const PARENT_AGENT_ID_HEADER: 'x-vibisual-parent-agent-id';
export const SUBAGENT_ID_HEADER: 'x-vibisual-subagent-id';
export const SERVER_PASSTHROUGH_REASONS: ReadonlySet<string>;
export const CACHEABLE_PASSTHROUGH_REASONS: ReadonlySet<string>;

export function buildPermissionCheckBody(payload: HookGatePayload, ids?: HookGateIds): Record<string, unknown>;
export function buildAskUserQuestionBody(payload: HookGatePayload, ids?: HookGateIds): Record<string, unknown>;
export function mapPermissionAnswer(data: unknown): HookOutput;
export function mapAskUserQuestionAnswer(data: unknown): HookOutput;
export function cacheablePassthroughReason(data: unknown): string | null;
