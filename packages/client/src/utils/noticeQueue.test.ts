import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createNoticeQueue } from './noticeQueue.js';

interface Note { readonly id: number; readonly text: string }

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

const texts = (queue: { get: () => readonly Note[] }): string[] => queue.get().map((n) => n.text);

describe('noticeQueue', () => {
  it('folds a repeat into the notice that is already up and starts its time over', () => {
    const queue = createNoticeQueue<Note>(3);
    queue.push({ text: 'a' }, 1_000);
    vi.advanceTimersByTime(900);
    queue.push({ text: 'a' }, 1_000);
    vi.advanceTimersByTime(900);
    expect(texts(queue)).toEqual(['a']);
    vi.advanceTimersByTime(100);
    expect(texts(queue)).toEqual([]);
  });

  it('drops the oldest past the limit and never lets its clock touch a newer one', () => {
    const queue = createNoticeQueue<Note>(2);
    for (const text of ['a', 'b', 'c']) queue.push({ text }, 1_000);
    expect(texts(queue)).toEqual(['b', 'c']);
    const listener = vi.fn();
    queue.subscribe(listener);
    vi.advanceTimersByTime(1_000);
    expect(texts(queue)).toEqual([]);
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('keeps a notice while it is held and counts from the start once it is let go', () => {
    const queue = createNoticeQueue<Note>(3);
    queue.push({ text: 'a' }, 1_000);
    const id = queue.get()[0]!.id;
    vi.advanceTimersByTime(900);
    queue.hold(id, true);
    vi.advanceTimersByTime(60_000);
    expect(texts(queue)).toEqual(['a']);
    queue.hold(id, false);
    vi.advanceTimersByTime(999);
    expect(texts(queue)).toEqual(['a']);
    vi.advanceTimersByTime(1);
    expect(texts(queue)).toEqual([]);
  });

  it('leaves a notice without a time up until it is dismissed', () => {
    const queue = createNoticeQueue<Note>(3);
    queue.push({ text: 'a' });
    vi.advanceTimersByTime(60 * 60_000);
    expect(texts(queue)).toEqual(['a']);
    queue.dismiss(queue.get()[0]!.id);
    expect(texts(queue)).toEqual([]);
  });

  it('stops every clock when the screen that owns it goes away', () => {
    const queue = createNoticeQueue<Note>(3);
    queue.push({ text: 'a' }, 1_000);
    queue.dispose();
    expect(vi.getTimerCount()).toBe(0);
  });
});
