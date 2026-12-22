import type { ClaudeAccountsState, ClaudeAuthStatus } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';

const API_BASE = '';

/**
 * §4 Claude 계정 여러 개 — 서버 창구(`/api/claude-accounts`). 바꾸는 손은 REST 뿐이고 화면은 응답·스냅샷을 그대로 적용한다(§3.1).
 * 실패는 던지지 않고 null/false — 부르는 자리가 "다시 시도" 문구를 고른다.
 */

function applyAccounts(state: ClaudeAccountsState | undefined): void {
  if (state && Array.isArray(state.slots)) useGraphStore.getState().applyClaudeAccounts(state);
}

/** 모든 슬롯을 다시 잰다(Account 탭을 열 때). */
export async function refreshClaudeAccounts(): Promise<ClaudeAccountsState | null> {
  try {
    const res = await fetch(`${API_BASE}/api/claude-accounts/refresh`, { method: 'POST' });
    if (!res.ok) return null;
    const state = await res.json() as ClaudeAccountsState;
    applyAccounts(state);
    return state;
  } catch {
    return null;
  }
}

/** 슬롯 하나를 다시 잰다 — 로그인 창이 "계정 추가" 성패를 이것으로 확인한다. */
export async function refreshClaudeAccountStatus(id: string): Promise<ClaudeAuthStatus | null> {
  try {
    const res = await fetch(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}/refresh`, { method: 'POST' });
    if (!res.ok) return null;
    const status = await res.json() as ClaudeAuthStatus;
    return typeof status?.loggedIn === 'boolean' ? status : null;
  } catch {
    return null;
  }
}

/** 빈 슬롯을 만든다 → 그 id. 실패하면 null. */
export async function createClaudeAccountSlot(): Promise<string | null> {
  try {
    const res = await fetch(`${API_BASE}/api/claude-accounts`, { method: 'POST' });
    const data = await res.json() as { ok?: boolean; id?: string; state?: ClaudeAccountsState };
    applyAccounts(data.state);
    return res.ok && data.ok && typeof data.id === 'string' ? data.id : null;
  } catch {
    return null;
  }
}

/** 슬롯을 고른다. 성공하면 새 로그인 상태·목록을 곧바로 적용한다(스냅샷이 뒤따라와도 같은 값). */
export async function selectClaudeAccount(id: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}/select`, { method: 'POST' });
    if (!res.ok) return false;
    const data = await res.json() as { ok?: boolean; status?: ClaudeAuthStatus; state?: ClaudeAccountsState };
    if (data.status) useGraphStore.getState().applyClaudeAuth(data.status);
    applyAccounts(data.state);
    return data.ok === true;
  } catch {
    return false;
  }
}

/** 슬롯 제거(그 슬롯 로그아웃 → 폴더 삭제). */
export async function removeClaudeAccountSlot(id: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}`, { method: 'DELETE' });
    const data = await res.json() as { ok?: boolean; state?: ClaudeAccountsState };
    applyAccounts(data.state);
    return res.ok && data.ok === true;
  } catch {
    return false;
  }
}

/** 로그인 없이 닫힌 "계정 추가" 슬롯을 치운다 — 다시 재서 로그인돼 있으면 남긴다(방금 로그인이 끝났을 수 있다). */
export async function discardClaudeAccountSlotIfEmpty(id: string): Promise<void> {
  const status = await refreshClaudeAccountStatus(id);
  if (status === null || status.loggedIn || status.error !== undefined) return;
  await removeClaudeAccountSlot(id);
}
