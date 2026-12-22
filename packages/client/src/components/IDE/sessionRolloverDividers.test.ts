import { describe, expect, it } from 'vitest';
import type { StreamItemFull } from './streamItems.js';
import { insertRolloverDividers, parseRolloverDividers, rolloverDividerKey } from './sessionRolloverDividers.js';

function cmd(id: string, timestamp: number, over: Record<string, unknown> = {}): StreamItemFull {
  return { kind: 'command', id, prompt: id, result: '', status: 'completed', timestamp, ...over } as StreamItemFull;
}
function text(id: string, timestamp: number): StreamItemFull {
  return { kind: 'text', id, text: id, timestamp } as unknown as StreamItemFull;
}

describe('rolloverDividerKey / parseRolloverDividers', () => {
  it('keeps rollover hops and the failure time, skips /clear hops', () => {
    const key = rolloverDividerKey({
      sessionLineage: [
        { sessionId: 'a', endedAt: 100, reason: 'clear' },
        { sessionId: 'b', endedAt: 200, reason: 'rollover', transcriptBytes: 9_000_000 },
        { sessionId: 'c', endedAt: 300, reason: 'rollover' },
      ],
      rolloverFailedAt: 250,
    });
    expect(key).toBe('r:200:9000000|r:300:|f:250:');
    expect(parseRolloverDividers(key)).toEqual([
      { at: 200, failed: false, bytes: 9_000_000 },
      { at: 250, failed: true },
      { at: 300, failed: false },
    ]);
  });

  it('is empty for a tab that never rolled over', () => {
    expect(rolloverDividerKey(null)).toBe('');
    expect(rolloverDividerKey({ sessionLineage: [{ sessionId: 'a', endedAt: 1, reason: 'clear' }] })).toBe('');
    expect(parseRolloverDividers('')).toEqual([]);
    expect(parseRolloverDividers('r:abc:')).toEqual([]);
  });
});

describe('insertRolloverDividers', () => {
  it('returns the same list when there is nothing to insert', () => {
    const items = [cmd('c1', 10)];
    expect(insertRolloverDividers(items, [])).toBe(items);
  });

  it('goes right before the last dispatched turn sent at or before the rollover', () => {
    const items = [cmd('c1', 10), text('t1', 11), cmd('c2', 20), text('t2', 21)];
    const out = insertRolloverDividers(items, [{ at: 25, failed: false, bytes: 5 }]);
    expect(out.map((i) => i.id)).toEqual(['c1', 't1', 'rollover-r-25', 'c2', 't2']);
    expect(out[2]).toMatchObject({ kind: 'rollover', failed: false, bytes: 5, timestamp: 25 });
  });

  it('ignores follow-ups and queued bubbles when picking the turn', () => {
    const items = [cmd('c1', 10), cmd('f1', 20, { isFollowUp: true }), cmd('q', 30, { status: 'queued' })];
    const out = insertRolloverDividers(items, [{ at: 40, failed: true }]);
    expect(out.map((i) => i.id)).toEqual(['rollover-f-40', 'c1', 'f1', 'q']);
  });

  it('falls back to time order, staying ahead of trailing live rows', () => {
    const items = [text('t1', 10), { kind: 'thinking-live', id: 'thinking-live', timestamp: 5 } as unknown as StreamItemFull];
    const out = insertRolloverDividers(items, [{ at: 50, failed: false }]);
    expect(out.map((i) => i.id)).toEqual(['t1', 'rollover-r-50', 'thinking-live']);
    expect(insertRolloverDividers([text('t1', 10)], [{ at: 50, failed: false }]).map((i) => i.id))
      .toEqual(['t1', 'rollover-r-50']);
  });
});
