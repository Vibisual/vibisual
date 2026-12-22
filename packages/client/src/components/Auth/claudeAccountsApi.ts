import type { ClaudeAccountsState, ClaudeAuthStatus } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { requestJson, requestNotify, requestQuiet } from '../../utils/apiRequest.js';

const API_BASE = '';

/**
 * §4 Claude 계정 여러 개 — 서버 창구(`/api/claude-accounts`). 바꾸는 손은 REST 뿐이고 화면은 응답·스냅샷을 그대로 적용한다(§3.1).
 * 실패는 던지지 않고 null/false — 부르는 자리가 "다시 시도" 문구를 고른다.
 */

function applyAccounts(state: ClaudeAccountsState | undefined): void {
  if (state && Array.isArray(state.slots)) useGraphStore.getState().applyClaudeAccounts(state);
}

/** 모든 슬롯을 다시 잰다. 조용히 — Account 탭을 열 때 저절로 묻고, 못 물어도 아는 상태가 그대로 보인다. */
export async function refreshClaudeAccounts(): Promise<ClaudeAccountsState | null> {
  const got = await requestQuiet<ClaudeAccountsState | undefined>(`${API_BASE}/api/claude-accounts/refresh`, 'POST');
  if (!got.ok || !got.data) return null;
  applyAccounts(got.data);
  return got.data;
}

/** 슬롯 하나를 다시 잰다 — 로그인 창이 "계정 추가" 성패를 이것으로 확인한다. 감시는 조용히, 단추(`pressed`)로 부른 것만 알린다. */
export async function refreshClaudeAccountStatus(id: string, pressed = false): Promise<ClaudeAuthStatus | null> {
  const got = await (pressed ? requestNotify : requestQuiet)<ClaudeAuthStatus | undefined>(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}/refresh`, 'POST');
  return got.ok && typeof got.data?.loggedIn === 'boolean' ? got.data : null;
}

/** 빈 슬롯을 만든다 → 그 id. 실패하면 null. */
export async function createClaudeAccountSlot(): Promise<string | null> {
  const made = await requestJson<{ ok?: boolean; id?: string; state?: ClaudeAccountsState } | undefined>(`${API_BASE}/api/claude-accounts`, 'POST');
  if (!made.ok) return null;
  applyAccounts(made.data?.state);
  return made.data?.ok && typeof made.data.id === 'string' ? made.data.id : null;
}

/** 슬롯을 고른다. 성공하면 새 로그인 상태·목록을 곧바로 적용한다(스냅샷이 뒤따라와도 같은 값). `announce` = 실패를 그 자리에 적을 칸이 없는 길이라 알림이 말한다. */
export async function selectClaudeAccount(id: string, announce = false): Promise<boolean> {
  const picked = await (announce ? requestNotify : requestJson)<{ ok?: boolean; status?: ClaudeAuthStatus; state?: ClaudeAccountsState } | undefined>(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}/select`, 'POST');
  if (!picked.ok) return false;
  if (picked.data?.status) useGraphStore.getState().applyClaudeAuth(picked.data.status);
  applyAccounts(picked.data?.state);
  return picked.data?.ok === true;
}

/** 슬롯 제거(그 슬롯 로그아웃 → 폴더 삭제). */
export async function removeClaudeAccountSlot(id: string): Promise<boolean> {
  const gone = await requestJson<{ ok?: boolean; state?: ClaudeAccountsState } | undefined>(`${API_BASE}/api/claude-accounts/${encodeURIComponent(id)}`, 'DELETE');
  if (!gone.ok) return false;
  applyAccounts(gone.data?.state);
  return gone.data?.ok === true;
}

/** 로그인 없이 닫힌 "계정 추가" 슬롯을 치운다 — 다시 재서 로그인돼 있으면 남긴다(방금 로그인이 끝났을 수 있다). */
export async function discardClaudeAccountSlotIfEmpty(id: string): Promise<void> {
  const status = await refreshClaudeAccountStatus(id);
  if (status === null || status.loggedIn || status.error !== undefined) return;
  await removeClaudeAccountSlot(id);
}
