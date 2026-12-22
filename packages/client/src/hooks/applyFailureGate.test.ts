import { describe, expect, it } from 'vitest';
import { APPLY_FAILURE_WINDOW_MS, APPLY_RESYNC_MAX, createApplyFailureGate } from './applyFailureGate.js';

const err = (message: string): Error => new Error(message);

describe('applyFailureGate', () => {
  it('reloads once for a failure, records the repeat, then stays quiet', () => {
    const gate = createApplyFailureGate();
    expect([1, 2, 3, 4].map((now) => gate.next('graph_snapshot', err('x'), now))).toEqual(['resync', 'record', 'ignore', 'ignore']);
  });

  it('only records what a new connection would not bring back', () => {
    const gate = createApplyFailureGate();
    expect(gate.next('iframe_log_append', err('x'), 1)).toBe('record');
    expect(gate.next('unreadable message', err('x'), 1)).toBe('record');
  });

  it('stops reloading when every failure reads differently', () => {
    const gate = createApplyFailureGate();
    const got = Array.from({ length: APPLY_RESYNC_MAX + 2 }, (_, i) => gate.next('graph_snapshot', err(`#${i}`), i));
    expect(got.filter((action) => action === 'resync')).toHaveLength(APPLY_RESYNC_MAX);
    expect(got.at(-1)).toBe('record');
  });

  it('treats the same failure as new once the window has passed', () => {
    const gate = createApplyFailureGate();
    gate.next('graph_snapshot', err('x'), 0);
    expect(gate.next('graph_snapshot', err('x'), APPLY_FAILURE_WINDOW_MS)).toBe('resync');
  });

  it('does not fill the log when ids make every message look new', () => {
    const gate = createApplyFailureGate();
    const got = Array.from({ length: 500 }, (_, i) => gate.next('iframe_log_append', err(`#${i}`), i));
    expect(got.filter((action) => action === 'record')).toHaveLength(100);
    expect(got.at(-1)).toBe('ignore');
  });
});
