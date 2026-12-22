import {
  EXTERNAL_BLOCKED_HEADER, EXTERNAL_INGRESS_VALUE, MOBILE_PAIRING_HEADER, MOBILE_UNPAIRED_CLOSE_CODE,
} from '@vibisual/shared';
import { isPackagedDesktop } from './packaged.js';

/**
 * §4 — 폰 브라우저에서만 도는 두 신호. ① 끊긴 기기 → 새로 고쳐 페어링 화면으로 ② 집 밖이라 막힌 요청 → 이유를 화면에.
 * fetch 를 부르는 곳이 수백이라 자리마다 응답을 읽게 하지 않고 한 곳에서 표식 헤더를 본다. 통합 앱은 IPC 라 손대지 않는다.
 */

/** 새로 고쳐도 표식이 되돌아오면(쿠키가 막힌 브라우저 등) 새로 고침이 끝없이 돈다. */
const RELOAD_GUARD_MS = 30_000;
const RELOAD_GUARD_KEY = 'vibisual:unpaired-reload-at';

const blockedListeners = new Set<() => void>();

export function onExternalBlocked(listener: () => void): () => void {
  blockedListeners.add(listener);
  return () => { blockedListeners.delete(listener); };
}

/** 페어링 화면으로 — 리스너가 미인증 문서 요청에 그 화면을 주므로 새로 고치면 된다. */
function returnToPairing(): void {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_GUARD_KEY) ?? 0);
    if (Date.now() - last < RELOAD_GUARD_MS) return;
    sessionStorage.setItem(RELOAD_GUARD_KEY, String(Date.now()));
  } catch {
    // 저장소가 막힌 브라우저는 되풀이를 셀 수 없다 — 화면이 멈춰 보이더라도 돌지 않게 둔다.
    return;
  }
  window.location.reload();
}

export function readRemoteAccessSignals(method: string, headers: Headers): void {
  if (headers.has(MOBILE_PAIRING_HEADER)) { returnToPairing(); return; }
  // 읽기는 화면이 스스로 부른다 — 누른 것이 없는 사람에게 "안 됩니다"가 뜨지 않게 한다.
  if (method !== 'GET' && method !== 'HEAD' && headers.get(EXTERNAL_BLOCKED_HEADER) === EXTERNAL_INGRESS_VALUE) {
    for (const listener of blockedListeners) listener();
  }
}

/** 실시간 소켓이 닫혔을 때. 다시 이을 필요가 없으면 true. */
export function handleSocketClosed(code: number | undefined, opened: boolean): boolean {
  if (isPackagedDesktop()) return false;
  if (code === MOBILE_UNPAIRED_CLOSE_CODE) { returnToPairing(); return true; }
  // 화면이 꺼진 사이에 끊긴 폰은 닫기 코드를 못 받고 악수만 거절당한다 — 이유는 HTTP 응답이 말해 준다.
  if (!opened) void fetch('/health').catch(() => { /* 서버가 없다 — 재시도가 맡는다 */ });
  return false;
}

export function installRemoteAccessSignals(): void {
  if (typeof window === 'undefined' || isPackagedDesktop()) return;
  const native = window.fetch.bind(window);
  window.fetch = async (input, init) => {
    const response = await native(input, init);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    readRemoteAccessSignals(method.toUpperCase(), response.headers);
    return response;
  };
}
