import { describe, expect, it } from 'vitest';
import { FairQueue, VerdictCache, headerValue, isFastPathCandidate, readHookEnvelope, type QueueItem } from './ingressCore';

const enc = (v: unknown): Uint8Array => new TextEncoder().encode(typeof v === 'string' ? v : JSON.stringify(v));

type V = { tag: string };
const track = (tag: string, interactive = false, bytes = 1): QueueItem<V> => ({ kind: 'track', interactive, bytes, value: { tag } });
const gate = (tag: string): QueueItem<V> => ({ kind: 'gate', interactive: true, bytes: 0, value: { tag } });
const tags = (q: FairQueue<V>): string[] => q.takeReady().map((d) => d.item.value.tag);
const queue = (maxInFlight = 4, maxQueued = 100, maxQueuedBytes = 1_000_000): FairQueue<V> =>
  new FairQueue<V>({ maxInFlight, maxQueued, maxQueuedBytes });

describe('headerValue', () => {
  it('takes the first of repeated headers and trims', () => {
    expect(headerValue({ a: [' x ', 'y'] }, 'a')).toBe('x');
  });
  it('reads an empty value (unset $VAR interpolation) as absent', () => {
    expect(headerValue({ a: '' }, 'a')).toBeUndefined();
    expect(headerValue({ a: '   ' }, 'a')).toBeUndefined();
    expect(headerValue({}, 'a')).toBeUndefined();
  });
});

describe('readHookEnvelope', () => {
  it('reads session and event', () => {
    const env = readHookEnvelope(enc({ session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Read' }));
    expect(env).toEqual({ sessionId: 's1', event: 'PostToolUse', payload: { session_id: 's1', hook_event_name: 'PostToolUse', tool_name: 'Read' } });
  });
  it('reads a view into a larger buffer without leaking neighbours', () => {
    const big = Buffer.from(`xxxx${JSON.stringify({ session_id: 's', hook_event_name: 'Stop' })}yyyy`);
    const view = new Uint8Array(big.buffer, big.byteOffset + 4, big.length - 8);
    expect(readHookEnvelope(view)?.event).toBe('Stop');
  });
  it('rejects bodies the main thread must judge itself', () => {
    expect(readHookEnvelope(undefined)).toBeNull();
    expect(readHookEnvelope(new Uint8Array(0))).toBeNull();
    expect(readHookEnvelope(enc('not json'))).toBeNull();
    expect(readHookEnvelope(enc([1, 2]))).toBeNull();
    expect(readHookEnvelope(enc({ hook_event_name: 'Stop' }))).toBeNull();
    expect(readHookEnvelope(enc({ session_id: 's', hook_event_name: '' }))).toBeNull();
  });
});

describe('isFastPathCandidate', () => {
  const base = { session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Bash' };
  it('accepts a plain outside session', () => {
    expect(isFastPathCandidate({}, base)).toBe(true);
    // 풀리지 않은 `$VIBISUAL_PARENT_AGENT_ID` 는 빈 헤더로 온다 — 우리 세션 표시가 아니다.
    expect(isFastPathCandidate({ 'x-vibisual-parent-agent-id': '', 'x-vibisual-subagent-id': '' }, base)).toBe(true);
  });
  it('excludes sessions we spawned, AskUserQuestion and codex turns', () => {
    expect(isFastPathCandidate({ 'x-vibisual-parent-agent-id': 'agent-1' }, base)).toBe(false);
    expect(isFastPathCandidate({ 'x-vibisual-subagent-id': 'sub-1' }, base)).toBe(false);
    expect(isFastPathCandidate({}, { ...base, _vibisualSubAgentId: 'sub-1' })).toBe(false);
    expect(isFastPathCandidate({}, { ...base, tool_name: 'AskUserQuestion' })).toBe(false);
    expect(isFastPathCandidate({}, { ...base, turn_id: 't-1' })).toBe(false);
  });
});

describe('VerdictCache', () => {
  it('never passes before the main thread pushed a policy', () => {
    const c = new VerdictCache(1000);
    c.remember('s', -1, 0);
    expect(c.canPass('s', 1)).toBe(false);
  });
  it('passes within TTL of a remembered verdict and expires after', () => {
    const c = new VerdictCache(1000);
    c.setPolicy({ epoch: 1, locksPresent: false });
    c.remember('s', 1, 0);
    expect(c.canPass('s', 999)).toBe(true);
    expect(c.canPass('other', 999)).toBe(false);
    expect(c.canPass('s', 1000)).toBe(false);
    expect(c.size).toBe(0);
  });
  it('forgets everything when the policy epoch moves', () => {
    const c = new VerdictCache(1000);
    c.setPolicy({ epoch: 1, locksPresent: false });
    c.remember('s', 1, 0);
    c.setPolicy({ epoch: 2, locksPresent: false });
    expect(c.canPass('s', 1)).toBe(false);
  });
  it('ignores a verdict judged under an older epoch', () => {
    const c = new VerdictCache(1000);
    c.setPolicy({ epoch: 2, locksPresent: false });
    c.remember('s', 1, 0);
    expect(c.canPass('s', 1)).toBe(false);
  });
  it('never passes while any lock exists', () => {
    const c = new VerdictCache(1000);
    c.setPolicy({ epoch: 3, locksPresent: true });
    c.remember('s', 3, 0);
    expect(c.canPass('s', 1)).toBe(false);
  });
  it('stays bounded', () => {
    const c = new VerdictCache(1000, 2);
    c.setPolicy({ epoch: 1, locksPresent: false });
    c.remember('a', 1, 0);
    c.remember('b', 1, 0);
    c.remember('c', 1, 0);
    expect(c.size).toBe(2);
    expect(c.canPass('a', 1)).toBe(false);
    expect(c.canPass('c', 1)).toBe(true);
  });
});

describe('FairQueue', () => {
  it('keeps one session in arrival order, one event at a time', () => {
    const q = queue();
    q.push('a', track('a1'));
    q.push('a', track('a2'));
    expect(tags(q)).toEqual(['a1']);
    expect(tags(q)).toEqual([]);
    q.complete('a');
    expect(tags(q)).toEqual(['a2']);
  });

  it('does not let one busy session hold back another', () => {
    const q = queue();
    q.push('a', track('a1'));
    q.push('a', track('a2'));
    q.push('b', track('b1'));
    expect(tags(q)).toEqual(['a1', 'b1']);
  });

  it('caps events handed to the main thread at once', () => {
    const q = queue(2);
    q.push('a', track('a1'));
    q.push('b', track('b1'));
    q.push('c', track('c1'));
    expect(tags(q)).toEqual(['a1', 'b1']);
    expect(q.inFlight).toBe(2);
    q.complete('a');
    expect(tags(q)).toEqual(['c1']);
  });

  it('takes turns between sessions instead of draining the first', () => {
    const q = queue(1);
    for (const s of ['a', 'b', 'c']) { q.push(s, track(`${s}1`)); q.push(s, track(`${s}2`)); }
    const order: string[] = [];
    for (let i = 0; i < 6; i += 1) {
      const out = q.takeReady();
      expect(out).toHaveLength(1);
      order.push(out[0]!.item.value.tag);
      q.complete(out[0]!.session);
    }
    expect(order).toEqual(['a1', 'b1', 'c1', 'a2', 'b2', 'c2']);
  });

  it('serves a session with someone waiting on the answer first', () => {
    const q = queue(1);
    q.push('a', track('a-post'));
    q.push('b', track('b-prompt', true));
    expect(tags(q)).toEqual(['b-prompt']);
  });

  it('lets a gate out without blocking the session lane or using a main slot', () => {
    const q = queue(1);
    q.push('a', gate('a-gate'));
    q.push('a', track('a1'));
    expect(tags(q)).toEqual(['a-gate', 'a1']);
    q.push('b', gate('b-gate'));
    // main 칸(1)이 a1 로 차 있어도 게이트는 나간다 — 승인 대기는 사람을 기다린다.
    expect(tags(q)).toEqual(['b-gate']);
  });

  it('holds a gate behind an earlier event of the same session', () => {
    const q = queue();
    q.push('a', track('a1'));
    expect(tags(q)).toEqual(['a1']);
    q.push('a', gate('a-gate'));
    expect(tags(q)).toEqual([]);
    q.complete('a');
    expect(tags(q)).toEqual(['a-gate']);
  });

  it('refuses past the count and byte caps', () => {
    const q = queue(4, 2, 10);
    expect(q.push('a', track('a1', false, 4))).toBe(true);
    expect(q.push('a', track('a2', false, 4))).toBe(true);
    expect(q.push('a', track('a3', false, 1))).toBe(false);
    const qb = queue(4, 100, 10);
    expect(qb.push('a', track('a1', false, 6))).toBe(true);
    expect(qb.push('a', track('a2', false, 6))).toBe(false);
  });

  it('removes an item that has not left yet', () => {
    const q = queue();
    q.push('a', track('a1'));
    expect(tags(q)).toEqual(['a1']);
    q.push('a', gate('a-gate'));
    expect(q.queued).toBe(1);
    expect(q.remove('a', (v) => v.tag === 'a-gate')).toBe(true);
    expect(q.remove('a', (v) => v.tag === 'a-gate')).toBe(false);
    expect(q.queued).toBe(0);
    q.complete('a');
    expect(tags(q)).toEqual([]);
    expect(q.sessions).toBe(0);
  });

  it('drops idle lanes so long-lived apps do not accumulate sessions', () => {
    const q = queue();
    q.push('a', gate('g'));
    expect(tags(q)).toEqual(['g']);
    expect(q.sessions).toBe(0);
    q.push('b', track('b1'));
    tags(q);
    q.complete('b');
    expect(q.sessions).toBe(0);
  });

  it('does not grow its rotation when a session keeps going idle between events', () => {
    const q = queue();
    for (let i = 0; i < 200; i += 1) {
      q.push('a', track(`a${i}`));
      q.push('b', track(`b${i}`));
      expect(tags(q)).toEqual([`a${i}`, `b${i}`]);
      q.complete('a');
      q.complete('b');
    }
    const rotation = (q as unknown as { order: string[] }).order;
    expect(rotation.length).toBeLessThanOrEqual(2);
  });
});
