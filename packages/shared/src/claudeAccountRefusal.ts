/**
 * §4 Claude 계정 여러 개 (G) ② — CLI 한 줄이 "이 로그인으로는 답할 수 없다"인가. 같은 자식에 다시 보내도 같은 거절만 돌아온다.
 * 한도(`usageLimitStop`)와 가른다 — 한도는 기다리면 풀리고 주황 표식을 세우지만, 이쪽은 계정을 바꾸거나 결제·로그인을 고쳐야 풀린다.
 * 코드는 Agent SDK 공개 타입 `SDKAssistantMessageError` 의 값이다. 일시 장애(`overloaded`·`server_error`)와 `rate_limit` 은 넣지 않는다.
 */
const ACCOUNT_REFUSAL_CODES: ReadonlySet<string> = new Set([
  /** 결제 연체·조직의 구독 사용 차단(403). */
  'oauth_org_not_allowed',
  'billing_error',
  /** 로그인 만료·폐기. */
  'authentication_failed',
]);

/** 합성 표식을 함께 요구한다 — CLI 가 직접 적은 줄만 인정해 대화 본문의 인용을 세지 않는다. */
export function isClaudeAccountRefusalLine(line: unknown): boolean {
  if (!line || typeof line !== 'object' || Array.isArray(line)) return false;
  const obj = line as Record<string, unknown>;
  if (obj['type'] !== 'assistant') return false;
  const code = obj['error'];
  if (typeof code !== 'string' || !ACCOUNT_REFUSAL_CODES.has(code)) return false;
  const message = obj['message'];
  return !!message && typeof message === 'object' && (message as Record<string, unknown>)['model'] === '<synthetic>';
}
