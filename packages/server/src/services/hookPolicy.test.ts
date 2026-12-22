import { beforeEach, describe, expect, it } from 'vitest';
import {
  bumpHookPolicyEpoch,
  getHookPolicyState,
  resetHookPolicyForTests,
  setHookPolicyLocksPresent,
  subscribeHookPolicy,
  type HookPolicyState,
} from './hookPolicy.js';

beforeEach(() => resetHookPolicyForTests());

describe('hook policy (ingress fast path)', () => {
  it('assumes locks until the first real count — no fast path before it', () => {
    expect(getHookPolicyState()).toEqual({ epoch: 1, locksPresent: true });
  });

  it('moves the epoch and notifies only when lock presence actually changes', () => {
    const seen: HookPolicyState[] = [];
    subscribeHookPolicy((s) => seen.push(s));
    setHookPolicyLocksPresent(true);
    expect(seen).toEqual([]);
    setHookPolicyLocksPresent(false);
    setHookPolicyLocksPresent(false);
    expect(seen).toEqual([{ epoch: 2, locksPresent: false }]);
    setHookPolicyLocksPresent(true);
    expect(seen.at(-1)).toEqual({ epoch: 3, locksPresent: true });
  });

  it('bumps the epoch on demand and stops notifying after unsubscribe', () => {
    const seen: HookPolicyState[] = [];
    const off = subscribeHookPolicy((s) => seen.push(s));
    bumpHookPolicyEpoch();
    expect(seen).toEqual([{ epoch: 2, locksPresent: true }]);
    off();
    bumpHookPolicyEpoch();
    expect(seen).toHaveLength(1);
    expect(getHookPolicyState().epoch).toBe(3);
  });

  it('keeps notifying others when one listener throws', () => {
    const seen: number[] = [];
    subscribeHookPolicy(() => { throw new Error('listener failed'); });
    subscribeHookPolicy((s) => seen.push(s.epoch));
    expect(() => bumpHookPolicyEpoch()).not.toThrow();
    expect(seen).toEqual([2]);
  });

  it('hands out copies, not the live state', () => {
    const a = getHookPolicyState();
    a.locksPresent = false;
    expect(getHookPolicyState().locksPresent).toBe(true);
  });
});
