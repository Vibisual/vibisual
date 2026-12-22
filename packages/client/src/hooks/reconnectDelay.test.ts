import { describe, expect, it } from 'vitest';
import { reconnectDelay } from './reconnectDelay.js';

describe('reconnectDelay', () => {
  it('doubles up to thirty seconds and stays there however long the outage lasts', () => {
    expect([0, 1, 2, 3, 4, 5, 6].map(reconnectDelay)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(reconnectDelay(11)).toBe(30_000);
    expect(reconnectDelay(5_000)).toBe(30_000);
  });
});
