import { readRequestFailure } from '../../utils/apiRequest.js';
import { notifyError, notifyRequestFailed } from '../../utils/appNotices.js';

/**
 * §7.11 / §3.5 — 위성 주소의 리스너가 다른 열린 프로젝트 것이면 서버는 손대지 않고 `refused: 'foreign'` 으로 답한다(Stop 200, Restart 409).
 * 읽지 않으면 버튼이 아무 일 없이 남는다(`takeoverFailed` 를 흘리는 것과 같은 이유).
 */
export function isRefusedForOtherProject(body: unknown): boolean {
  return !!body && typeof body === 'object' && (body as Record<string, unknown>)['refused'] === 'foreign';
}

/** 서버 조작 한 번 — "다른 프로젝트의 서버라 손대지 않았다"면 true(그 줄이 말한다). 그 밖의 실패는 알림이 말한다. */
export async function controlServer(path: string, body?: Record<string, unknown>): Promise<boolean> {
  const res = await fetch(path, {
    method: 'POST',
    ...(body ? { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : {}),
  }).catch(() => null);
  const said: unknown = await res?.clone().json().catch(() => null);
  if (isRefusedForOtherProject(said)) return true;
  // 인계 실패는 까닭을 아는 거절이다 — 단추 이름표와 같은 문장으로 말한다.
  if (!!said && typeof said === 'object' && 'takeoverFailed' in said) notifyError('panel.serverList.takeoverFailed');
  else if (!res?.ok) notifyRequestFailed(await readRequestFailure(res), `POST ${path}`);
  return false;
}
