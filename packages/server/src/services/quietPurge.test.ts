/**
 * §3.2.4 J축 시험 — 일 0·지속·입력 유휴가 다 맞을 때만 돌고, 구간당 한 번이며, 같은 구간 재회수는 충분히 지나고 다시 자랐을 때만이다.
 * 회수는 캐시 절반 → 창 캐시 → 메모리 축소 GC 순이고, 기록 줄이 남는다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { EvictableCache } from '@vibisual/shared';
import {
  __resetQuietPurgeForTest,
  DEFAULT_QUIET_PURGE_LIMITS as L,
  decideQuietPurge,
  formatPurgeTrailLine,
  getQuietPurgeStat,
  runQuietPurge,
  setQuietPurgeHooks,
  tickQuietPurge,
  type QuietPurgeInput,
} from './quietPurge.js';
import {
  __resetMemoryMonitorForTest,
  getMemoryDiagnostics,
  registerEvictableCache,
  setQuietPurgeStatSource,
} from './memoryMonitor.js';

const T0 = 1_000_000_000_000;

function input(over: Partial<QuietPurgeInput> = {}): QuietPurgeInput {
  return {
    now: T0 + L.quietMs,
    liveWork: false,
    quietSince: T0,
    userIdleMs: L.userIdleMs,
    purgedThisQuiet: false,
    lastPurgeAt: null,
    rssAtLastPurge: null,
    rssNow: 0,
    ...over,
  };
}

describe('decideQuietPurge', () => {
  it('일이 있으면 돌지 않는다', () => {
    expect(decideQuietPurge(input({ liveWork: true }))).toEqual({ purge: false, reason: 'busy' });
    expect(decideQuietPurge(input({ quietSince: null }))).toEqual({ purge: false, reason: 'busy' });
  });

  it('조용한 상태가 충분히 이어져야 한다', () => {
    expect(decideQuietPurge(input({ now: T0 + L.quietMs - 1 })).reason).toBe('settling');
    expect(decideQuietPurge(input({ now: T0 + L.quietMs })).purge).toBe(true);
  });

  it('사람이 만지는 중이면 미룬다 — 입력을 모르면(null) 이 조건을 건너뛴다', () => {
    expect(decideQuietPurge(input({ userIdleMs: L.userIdleMs - 1 })).reason).toBe('user-active');
    expect(decideQuietPurge(input({ userIdleMs: null }))).toEqual({ purge: true, reason: 'quiet' });
    expect(decideQuietPurge(input({ userIdleMs: Number.POSITIVE_INFINITY })).purge).toBe(true);
  });

  it('구간당 한 번 — 같은 구간 재회수는 시간과 재성장이 둘 다 넘어야 한다', () => {
    const base = { purgedThisQuiet: true, lastPurgeAt: T0, rssAtLastPurge: 500 * 1048576 };
    const later = T0 + L.repeatMs;
    const grown = base.rssAtLastPurge + L.regrowBytes;
    expect(decideQuietPurge(input({ ...base, now: later, rssNow: grown }))).toEqual({ purge: true, reason: 'regrow' });
    expect(decideQuietPurge(input({ ...base, now: later - 1, rssNow: grown })).reason).toBe('done');
    expect(decideQuietPurge(input({ ...base, now: later, rssNow: grown - 1 })).reason).toBe('done');
  });
});

describe('tickQuietPurge / runQuietPurge', () => {
  let gc: ReturnType<typeof vi.fn<(options?: unknown) => void>>;
  let fractions: number[];

  beforeEach(() => {
    __resetMemoryMonitorForTest();
    gc = vi.fn<(options?: unknown) => void>();
    __resetQuietPurgeForTest(gc);
    fractions = [];
    const cache: EvictableCache = {
      cacheName: 'fake',
      currentBytes: () => 1000,
      evictFraction: (f) => { fractions.push(f); return 400; },
      clear: () => 1000,
    };
    registerEvictableCache(cache);
  });

  afterEach(() => {
    __resetQuietPurgeForTest();
    __resetMemoryMonitorForTest();
  });

  it('회수는 캐시 절반 → 창 캐시 → 메모리 축소 GC 순이고 기록 줄이 남는다', () => {
    const order: string[] = [];
    const trail: string[] = [];
    gc.mockImplementation(() => { order.push('gc'); });
    setQuietPurgeHooks({
      purgeRenderers: () => { order.push('renderers'); },
      appendTrail: (line) => { trail.push(line); },
      processSummary: () => 'Browser=600MB',
    });
    const r = runQuietPurge('quiet', T0);
    expect(fractions).toEqual([0.5]);
    expect(order).toEqual(['renderers', 'gc']);
    expect(gc).toHaveBeenCalledWith({ type: 'major', execution: 'sync', flavor: 'last-resort' });
    expect(r.gcRan).toBe(true);
    expect(r.cacheFreedBytes).toBe(400);
    expect(trail).toHaveLength(1);
    expect(trail[0]).toMatch(/quiet-purge reason=quiet .* gc=yes rss \d+MB->\d+MB .* \| Browser=600MB\n$/);
    expect(getQuietPurgeStat()).toEqual({ count: 1, last: r });
  });

  it('옵션을 모르는 V8 이면 일반 GC 로 물러서고, gc 를 못 열면 캐시·창만 정리한다', () => {
    gc.mockImplementationOnce(() => { throw new TypeError('bad options'); });
    expect(runQuietPurge('quiet', T0).gcRan).toBe(true);
    expect(gc).toHaveBeenLastCalledWith();

    __resetQuietPurgeForTest(null);
    const renderers = vi.fn();
    setQuietPurgeHooks({ purgeRenderers: renderers });
    expect(runQuietPurge('quiet', T0).gcRan).toBe(false);
    expect(renderers).toHaveBeenCalledTimes(1);
  });

  it('일이 끝나고 충분히 조용해야 한 번 돌고, 같은 구간에선 다시 돌지 않으며, 일이 생겼다 끝나면 새 구간이다', () => {
    setQuietPurgeHooks({ userIdleMs: () => Number.POSITIVE_INFINITY });
    expect(tickQuietPurge(true, T0)).toBeNull();
    expect(tickQuietPurge(false, T0 + 1)).toBeNull(); // 구간 시작
    expect(tickQuietPurge(false, T0 + 1 + L.quietMs)).not.toBeNull();
    expect(tickQuietPurge(false, T0 + 2 + L.quietMs)).toBeNull();
    expect(gc).toHaveBeenCalledTimes(1);

    expect(tickQuietPurge(true, T0 + 3 * L.quietMs)).toBeNull();
    expect(tickQuietPurge(false, T0 + 4 * L.quietMs)).toBeNull();
    expect(tickQuietPurge(false, T0 + 5 * L.quietMs)).not.toBeNull();
    expect(gc).toHaveBeenCalledTimes(2);
  });

  it('사람이 만지는 동안은 미루고, 손을 떼면 돈다', () => {
    let idle = 0;
    setQuietPurgeHooks({ userIdleMs: () => idle });
    tickQuietPurge(false, T0);
    expect(tickQuietPurge(false, T0 + L.quietMs)).toBeNull();
    idle = L.userIdleMs;
    expect(tickQuietPurge(false, T0 + L.quietMs + 1)).not.toBeNull();
  });

  it('주입된 훅이 던져도 판정·회수는 이어진다', () => {
    setQuietPurgeHooks({
      userIdleMs: () => { throw new Error('x'); },
      purgeRenderers: () => { throw new Error('x'); },
      appendTrail: () => { throw new Error('x'); },
      processSummary: () => { throw new Error('x'); },
    });
    tickQuietPurge(false, T0);
    expect(tickQuietPurge(false, T0 + L.quietMs)).not.toBeNull();
  });

  it('첫 주기와 그 뒤 일정 간격마다 표본 한 줄을 남긴다', () => {
    const trail: string[] = [];
    setQuietPurgeHooks({ appendTrail: (line) => { trail.push(line); }, userIdleMs: () => 0 });
    tickQuietPurge(true, T0);
    tickQuietPurge(true, T0 + 1000);
    expect(trail.filter((l) => l.includes(' sample '))).toHaveLength(1);
    expect(trail[0]).toMatch(/ sample rss \d+MB heapUsed \d+MB heapTotal \d+MB external \d+MB work=busy /);
  });

  it('실제 V8 에서 gc 를 열어 돌리고, 이후 만드는 컨텍스트에는 gc 가 새지 않는다', async () => {
    __resetQuietPurgeForTest();
    expect(runQuietPurge('quiet', T0).gcRan).toBe(true);
    const vm = await import('node:vm');
    const leaked = vm.runInNewContext('typeof gc');
    // vitest 가 --expose-gc 로 띄운 경우만 'function' 이다 — 그땐 전역 gc 를 그대로 쓴 것이라 플래그를 건드리지 않았다.
    expect(leaked === 'undefined' || typeof (globalThis as { gc?: unknown }).gc === 'function').toBe(true);
  });

  it('진단 리포트에 누적·마지막 결과가 실린다', () => {
    setQuietPurgeStatSource(getQuietPurgeStat);
    runQuietPurge('quiet', T0);
    expect(getMemoryDiagnostics().quietPurge?.count).toBe(1);
  });
});

describe('formatPurgeTrailLine', () => {
  it('전·후 바이트를 MB 로 적는다', () => {
    const line = formatPurgeTrailLine({
      at: T0, rssBefore: 2048 * 1048576, rssAfter: 900 * 1048576,
      heapUsedBefore: 800 * 1048576, heapUsedAfter: 300 * 1048576,
      heapTotalBefore: 1500 * 1048576, heapTotalAfter: 350 * 1048576,
      cacheFreedBytes: 64 * 1048576, gcRan: true, durationMs: 412.4,
    }, 'regrow');
    expect(line).toBe(`[${new Date(T0).toISOString()}] quiet-purge reason=regrow 412ms gc=yes rss 2048MB->900MB heapUsed 800MB->300MB heapTotal 1500MB->350MB cacheFreed 64MB\n`);
  });
});
