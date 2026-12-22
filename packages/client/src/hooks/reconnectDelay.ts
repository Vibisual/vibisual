import { RECONNECT_BASE_DELAY, RECONNECT_MAX_DELAY } from '@vibisual/shared';

/** §9 (E) — `failures` 번 실패한 뒤 기다릴 시간. 두 배씩 늘되 상한에서 멈추고, 포기하지는 않는다. */
export function reconnectDelay(failures: number): number {
  return Math.min(RECONNECT_BASE_DELAY * 2 ** Math.max(0, failures), RECONNECT_MAX_DELAY);
}
