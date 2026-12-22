import {
  buildAskUserQuestionBody,
  buildPermissionCheckBody,
  cacheablePassthroughReason,
  mapAskUserQuestionAnswer,
  mapPermissionAnswer,
  PARENT_AGENT_ID_HEADER,
  SUBAGENT_ID_HEADER,
  type HookOutput,
} from '../../../../../hooks/lib/hookGate.mjs';
import { headerValue, type IngressHeaders } from './ingressCore';

export interface GateInjectResult {
  statusCode: number;
  payload: string;
}

/** 메인의 in-process 창구 호출. `hold` 면 바깥 호출자가 끊길 때 안쪽 대기도 끊는다(권한 카드 창구). */
export type GateInject = (url: '/api/permission-check' | '/api/ask-user-question', body: string, hold: boolean) => Promise<GateInjectResult>;

export interface GateOutcome {
  output: HookOutput;
  /** 같은 세션의 다음 호출에 재사용해도 되는 "비켜 선다" 답이었다. */
  cacheable: boolean;
}

const CONTINUE: HookOutput = { continue: true };

function bodyString(payload: Record<string, unknown>, key: string): string | undefined {
  const v = payload[key];
  return typeof v === 'string' && v.trim() !== '' ? v.trim() : undefined;
}

function parseJson(text: string): unknown {
  try { return JSON.parse(text); } catch { return null; }
}

/**
 * §3.6 「승인 게이트·프롬프트 주입도 HTTP 로」 — `PreToolUse` 한 번으로 판정을 낸다. 권한 창구(AskUserQuestion 이면 질문 창구)를
 * 부르고 답을 훅 출력으로 바꾼다(변환은 `hooks/lib/hookGate.mjs` — handler.mjs 와 같은 한 곳). 추적은 호출자가 판정 뒤에 세운다.
 * 창구가 답하지 못하면 통과 — 종전 handler.mjs 와 같다(관할 밖 세션을 깨지 않게).
 */
export async function composePreToolUseGate(
  payload: Record<string, unknown>,
  headers: IngressHeaders,
  inject: GateInject,
): Promise<GateOutcome> {
  const ids = {
    subAgentId: headerValue(headers, SUBAGENT_ID_HEADER) ?? bodyString(payload, '_vibisualSubAgentId'),
    parentAgentId: headerValue(headers, PARENT_AGENT_ID_HEADER),
  };
  const isAsk = payload['tool_name'] === 'AskUserQuestion';
  let result: GateInjectResult | null;
  try {
    result = isAsk
      ? await inject('/api/ask-user-question', JSON.stringify(buildAskUserQuestionBody(payload, ids)), false)
      : await inject('/api/permission-check', JSON.stringify(buildPermissionCheckBody(payload, ids)), true);
  } catch {
    result = null;
  }
  if (!result || result.statusCode < 200 || result.statusCode >= 300) return { output: { ...CONTINUE }, cacheable: false };
  const data = parseJson(result.payload);
  if (isAsk) return { output: mapAskUserQuestionAnswer(data), cacheable: false };
  return { output: mapPermissionAnswer(data), cacheable: cacheablePassthroughReason(data) !== null };
}
