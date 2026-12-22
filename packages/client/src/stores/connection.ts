import { create } from 'zustand';

/** §9 (E)(F) — 이 창의 실시간 연결이 끊겼는가. `useWebSocket` 이 적고 연결 띠가 읽는다. */
interface ConnectionState {
  /** 끊긴 뒤 아직 다시 열리지 않았다. 일부러 새로 붙는 동안(새로고침)은 끊긴 것이 아니다. */
  readonly lost: boolean;
  /** 지금 다시 붙는다 — 창의 소켓이 등록한다. */
  readonly reconnect: (() => void) | null;
}

export const useConnection = create<ConnectionState>(() => ({ lost: false, reconnect: null }));

export function markConnectionLost(lost: boolean): void {
  if (useConnection.getState().lost !== lost) useConnection.setState({ lost });
}

/** 소켓을 든 화면이 내려가면 걷는다 — 이미 다른 소켓이 등록했으면 그것을 지우지 않는다. */
export function registerReconnect(reconnect: () => void): () => void {
  useConnection.setState({ reconnect });
  return () => {
    if (useConnection.getState().reconnect === reconnect) useConnection.setState({ reconnect: null, lost: false });
  };
}
