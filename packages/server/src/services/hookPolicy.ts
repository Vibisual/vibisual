/**
 * §3.7 「훅 입구는 워커 스레드에서」 — 입구 워커가 관할 밖 세션의 "비켜 선다" 답을 재사용해도 되는지 가르는 두 값.
 * `locksPresent` — 열린 프로젝트 어디에든 자물쇠(§5.3 #12-3)가 있으면 빠른 길을 끈다(관할 밖 세션도 자물쇠는 지난다).
 * `epoch` — 판정에 닿는 상태가 바뀌었다는 신호. 오르면 워커가 기억한 답을 버린다(못 잡는 드문 전환은 워커의 TTL 이 바로잡는다).
 */
export interface HookPolicyState {
  epoch: number;
  locksPresent: boolean;
}

let epoch = 1;
// 첫 계산 전에는 자물쇠가 있다고 본다 — 확인 전 빠른 길로 자물쇠를 비켜 가지 않게.
let locksPresent = true;
const listeners = new Set<(state: HookPolicyState) => void>();

function emit(): void {
  const state = { epoch, locksPresent };
  for (const listener of listeners) {
    try { listener(state); } catch { /* 입구 알림 실패가 판정 경로를 깨지 않게 */ }
  }
}

export function getHookPolicyState(): HookPolicyState {
  return { epoch, locksPresent };
}

export function subscribeHookPolicy(listener: (state: HookPolicyState) => void): () => void {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** 판정에 닿는 상태가 바뀌었다(설정·버블·프로젝트 열고 닫기 등). */
export function bumpHookPolicyEpoch(): void {
  epoch += 1;
  emit();
}

/** 자물쇠 유무가 달라졌을 때만 알린다 — 같으면 아무것도 하지 않는다(스냅샷마다 불려도 싸다). */
export function setHookPolicyLocksPresent(present: boolean): void {
  if (present === locksPresent) return;
  locksPresent = present;
  epoch += 1;
  emit();
}

/** 시험 전용. */
export function resetHookPolicyForTests(): void {
  epoch = 1;
  locksPresent = true;
  listeners.clear();
}
