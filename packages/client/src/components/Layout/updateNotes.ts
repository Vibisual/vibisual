import { readUpdateDelivery, type UpdateState } from '@vibisual/shared';

/**
 * §4 [바뀐 점] — 지금 업데이트 알약·버튼이 권하는 버전의 글. 없으면 단추를 띄우지 않는다.
 * 0.1.19 를 받아 둔 채 0.1.20 을 받다 실패하면 버튼은 0.1.19 로 돌아가지만 글은 0.1.20 것이라, 버전이 같을 때만 보인다.
 */
export function offeredReleaseNotes(state: UpdateState): { version: string; text: string } | null {
  const { phase } = state;
  const offered = phase === 'available' || phase === 'downloading' || phase === 'downloaded'
    || (phase === 'error' && readUpdateDelivery(state.delivery) === 'self-install');
  if (!offered) return null;
  const version = phase === 'downloaded' ? state.readyVersion ?? state.newVersion : state.newVersion;
  if (!version || !state.releaseNotes || state.releaseNotesVersion !== version) return null;
  return { version, text: state.releaseNotes };
}
