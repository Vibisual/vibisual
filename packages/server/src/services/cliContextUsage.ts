import { CLI_CONTEXT_USAGE_SUMMARY_MIN_VERSION, compareVersions } from '@vibisual/shared';
import type { SessionAutoCompact } from '@vibisual/shared';

/**
 * §4 상태바 자동 압축 칸 (B)① — 떠 있는 CLI 에 지금 자동 압축 값을 묻는 순수 판정부. 쓰고 읽는 것은 `subAgentManager` 몫이다.
 * 근거: 공개 Agent SDK 문서의 `getContextUsage()`·`SDKControlGetContextUsageResponse`(code.claude.com/docs/en/agent-sdk/typescript).
 */

const REQUEST_ID_PREFIX = 'vibisual-context-usage-';
let requestSeq = 0;

/** stdin 에 쓸 한 줄(개행 포함). `summary` 를 빼면 CLI 가 물을 때마다 토큰 계산 요청을 내보낸다. */
export function contextUsageRequestLine(): string {
  return `${JSON.stringify({
    type: 'control_request',
    request_id: `${REQUEST_ID_PREFIX}${++requestSeq}`,
    request: { subtype: 'get_context_usage', detail: 'summary' },
  })}\n`;
}

/** 이 판에 물어도 되는가. 판을 모르면 묻지 않는다 — 옛 판은 `summary` 를 모르고 토큰 계산 요청을 낸다. */
export function canAskContextUsage(cliVersion: unknown): boolean {
  return typeof cliVersion === 'string' && /^\d+\.\d+/.test(cliVersion)
    && compareVersions(cliVersion, CLI_CONTEXT_USAGE_SUMMARY_MIN_VERSION) >= 0;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

/** 우리가 물은 것의 답 줄인가 — 거절이어도 참이다(스트림 판정으로 흘리지 않는다). */
export function isContextUsageResponse(obj: Record<string, unknown>): boolean {
  if (obj['type'] !== 'control_response') return false;
  const id = asRecord(obj['response'])?.['request_id'];
  return typeof id === 'string' && id.startsWith(REQUEST_ID_PREFIX);
}

/** 답 → 자동 압축 값. 거절·모르는 모양이면 `null`(앞서 받은 값을 지킨다). */
export function readContextUsageResponse(obj: Record<string, unknown>): { model?: string; contextUsed?: number; autoCompact: SessionAutoCompact } | null {
  const envelope = asRecord(obj['response']);
  const usage = envelope?.['subtype'] === 'success' ? asRecord(envelope['response']) : null;
  if (!usage) return null;
  const window = usage['maxTokens'];
  const enabled = usage['isAutoCompactEnabled'];
  if (typeof window !== 'number' || !Number.isFinite(window) || window <= 0 || typeof enabled !== 'boolean') return null;
  const startsAt = usage['autoCompactThreshold'];
  return {
    ...(typeof usage['model'] === 'string' ? { model: usage['model'] } : {}),
    ...(typeof usage['totalTokens'] === 'number' ? { contextUsed: usage['totalTokens'] } : {}),
    autoCompact: {
      enabled,
      window,
      ...(enabled && typeof startsAt === 'number' && Number.isFinite(startsAt) && startsAt > 0 ? { startsAt } : {}),
    },
  };
}
