import { useSyncExternalStore } from 'react';

/**
 * §9 (C) · §5.13 (V) 37-1 — 알림 목록 한 벌. 앱 공용 알림과 스튜디오 알림이 각자 목록을 하나씩 든다.
 * 같은 말은 한 장으로 접고, 상한을 넘으면 오래된 것부터 뺀다. 시간이 정해진 것은 스스로 사라진다.
 */
export interface NoticeQueue<T extends { readonly id: number }> {
  readonly get: () => readonly T[];
  readonly subscribe: (listener: () => void) => () => void;
  /** `ttlMs` 가 없으면 닫을 때까지 남는다. 이미 떠 있는 말이면 남은 시간만 처음부터 다시 센다. */
  readonly push: (notice: Omit<T, 'id'>, ttlMs?: number) => void;
  readonly dismiss: (id: number) => void;
  /** 읽는 동안(가리킴·초점·펼침) 시간을 멈춘다. 놓으면 처음부터 다시 센다. */
  readonly hold: (id: number, on: boolean) => void;
  /** 남은 시계를 모두 걷는다(화면이 내려갈 때). */
  readonly dispose: () => void;
}

interface Clock { readonly ttlMs: number; timer: ReturnType<typeof setTimeout> | null; held: boolean }

/** 떠 있는 것과 새 것이 같은 말인가 — 같으면 남길 한 장(`id` 는 떠 있던 것), 다르면 `null`. */
export type FoldNotices<T> = (shown: T, next: Omit<T, 'id'>) => T | null;

function foldIdentical<T extends { readonly id: number }>(shown: T, next: Omit<T, 'id'>): T | null {
  return JSON.stringify({ ...shown, id: 0 }) === JSON.stringify({ ...next, id: 0 }) ? shown : null;
}

export function createNoticeQueue<T extends { readonly id: number }>(max: number, fold: FoldNotices<T> = foldIdentical): NoticeQueue<T> {
  let notices: readonly T[] = [];
  let seq = 0;
  const listeners = new Set<() => void>();
  const clocks = new Map<number, Clock>();

  const emit = (next: readonly T[]): void => {
    notices = next;
    for (const listener of [...listeners]) listener();
  };
  const stop = (id: number): void => {
    const clock = clocks.get(id);
    if (clock?.timer) clearTimeout(clock.timer);
    clocks.delete(id);
  };
  const dismiss = (id: number): void => {
    stop(id);
    if (notices.some((n) => n.id === id)) emit(notices.filter((n) => n.id !== id));
  };
  const start = (id: number, clock: Clock): void => {
    if (clock.timer) clearTimeout(clock.timer);
    clock.timer = clock.held ? null : setTimeout(() => dismiss(id), clock.ttlMs);
  };

  return {
    get: () => notices,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    push: (notice, ttlMs) => {
      for (const shown of notices) {
        const kept = fold(shown, notice);
        if (!kept) continue;
        const clock = clocks.get(shown.id);
        if (clock) start(shown.id, clock);
        if (kept !== shown) emit(notices.map((n) => (n === shown ? kept : n)));
        return;
      }
      seq += 1;
      const added = { ...notice, id: seq } as T;
      const next = [...notices, added].slice(-max);
      for (const gone of notices) if (!next.includes(gone)) stop(gone.id);
      if (ttlMs !== undefined) {
        const clock: Clock = { ttlMs, timer: null, held: false };
        clocks.set(added.id, clock);
        start(added.id, clock);
      }
      emit(next);
    },
    dismiss,
    hold: (id, on) => {
      const clock = clocks.get(id);
      if (!clock || clock.held === on) return;
      clock.held = on;
      start(id, clock);
    },
    dispose: () => { for (const id of [...clocks.keys()]) stop(id); },
  };
}

export function useNotices<T extends { readonly id: number }>(queue: NoticeQueue<T>): readonly T[] {
  return useSyncExternalStore(queue.subscribe, queue.get, queue.get);
}
