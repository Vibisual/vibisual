/**
 * §4 API 크레딧 ⑧ — 계정 재연결 감지. 다시 연결되면 그 공급자의 저장 키를 비운다.
 * "모름"(error 있는 탐침)은 끊김이 아니다 — CLI 무응답 한 번에 키가 날아가면 안 된다.
 */

export interface KnownAuth {
  loggedIn: boolean;
  /** 인증 방식·이메일·조직·계정을 이은 문자열. 모르면 ''. */
  identity: string;
}

export function isAccountReconnect(prev: KnownAuth | undefined, next: KnownAuth): boolean {
  if (!next.loggedIn || !prev) return false;
  if (!prev.loggedIn) return true;
  return prev.identity !== '' && next.identity !== '' && prev.identity !== next.identity;
}

export function authIdentity(parts: ReadonlyArray<string | undefined>): string {
  return parts.some((p) => p) ? parts.map((p) => p ?? '').join('|') : '';
}

export class AccountReconnectWatch {
  private last: KnownAuth | undefined;

  constructor(private readonly onReconnect: () => void) {}

  /** 판정된 상태만 기억한다. 다시 연결이면 콜백을 부르고 true. */
  observe(status: { loggedIn: boolean; error?: unknown }, identity: string): boolean {
    if (status.error !== undefined) return false;
    const next: KnownAuth = { loggedIn: status.loggedIn, identity };
    const hit = isAccountReconnect(this.last, next);
    this.last = next;
    if (hit) this.onReconnect();
    return hit;
  }
}
