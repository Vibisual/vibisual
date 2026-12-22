/**
 * quietPurge.ts — §3.2.4 J축. 일이 끝나고 사람도 안 만질 때, 한때 커진 메모리를 OS 에 돌려준다.
 * V8 은 키운 힙을 스스로 거의 돌려주지 않는다 — 일반 gc() 도 RSS 를 못 내렸고 메모리 축소 GC(last-resort)만 내렸다(실측 §3.2.4 J (A)).
 * 메인이 수십~수백 ms 멈추므로 일 0 + 입력 유휴일 때만 돈다. 판정은 순수 함수 `decideQuietPurge`.
 */
import v8 from 'node:v8';
import vm from 'node:vm';
import {
  QUIET_PURGE_CACHE_FRACTION,
  QUIET_PURGE_QUIET_MS,
  QUIET_PURGE_REGROW_BYTES,
  QUIET_PURGE_REPEAT_MS,
  QUIET_PURGE_TRAIL_INTERVAL_MS,
  QUIET_PURGE_USER_IDLE_MS,
  type MemorySample,
  type QuietPurgeResult,
  type QuietPurgeStat,
} from '@vibisual/shared';
import { logger } from '../logger.js';
import { sampleMemory, trimEvictableCaches } from './memoryMonitor.js';

/** desktop 이 `runServer()` 앞에서 주입한다. 웹 모드(주입 없음)는 입력 조건 없이 일 0 만 본다. */
export interface QuietPurgeHooks {
  /** 사람이 마지막으로 만진 뒤 지난 ms. 모르면 null. */
  userIdleMs?: () => number | null;
  /** 열린 창마다 렌더러 캐시를 비우라고 알린다(`webFrame.clearCache()`). */
  purgeRenderers?: () => void;
  /** `logs/memory.log` 에 한 줄. */
  appendTrail?: (line: string) => void;
  /** 프로세스 종류별 메모리 한 토막(`Browser=625MB GPU=429MB …`). */
  processSummary?: () => string;
}

export interface QuietPurgeLimits {
  quietMs: number;
  userIdleMs: number;
  repeatMs: number;
  regrowBytes: number;
}

export const DEFAULT_QUIET_PURGE_LIMITS: QuietPurgeLimits = {
  quietMs: QUIET_PURGE_QUIET_MS,
  userIdleMs: QUIET_PURGE_USER_IDLE_MS,
  repeatMs: QUIET_PURGE_REPEAT_MS,
  regrowBytes: QUIET_PURGE_REGROW_BYTES,
};

export interface QuietPurgeInput {
  now: number;
  liveWork: boolean;
  /** 일 0 이 시작된 시각(일이 있으면 null). */
  quietSince: number | null;
  userIdleMs: number | null;
  purgedThisQuiet: boolean;
  lastPurgeAt: number | null;
  rssAtLastPurge: number | null;
  rssNow: number;
}

export type QuietPurgeDecision =
  | { purge: true; reason: 'quiet' | 'regrow' }
  | { purge: false; reason: 'busy' | 'settling' | 'user-active' | 'done' };

/** 지금 회수할 것인가. 구간당 한 번, 같은 구간 재회수는 충분히 지나고 다시 자랐을 때만(§3.2.4 J (B)(C)). */
export function decideQuietPurge(
  input: QuietPurgeInput,
  limits: QuietPurgeLimits = DEFAULT_QUIET_PURGE_LIMITS,
): QuietPurgeDecision {
  if (input.liveWork || input.quietSince === null) return { purge: false, reason: 'busy' };
  if (input.now - input.quietSince < limits.quietMs) return { purge: false, reason: 'settling' };
  if (input.userIdleMs !== null && input.userIdleMs < limits.userIdleMs) return { purge: false, reason: 'user-active' };
  if (!input.purgedThisQuiet) return { purge: true, reason: 'quiet' };
  if (
    input.lastPurgeAt !== null
    && input.rssAtLastPurge !== null
    && input.now - input.lastPurgeAt >= limits.repeatMs
    && input.rssNow - input.rssAtLastPurge >= limits.regrowBytes
  ) {
    return { purge: true, reason: 'regrow' };
  }
  return { purge: false, reason: 'done' };
}

function mb(bytes: number): string {
  return `${Math.round(bytes / 1048576)}MB`;
}

/** 회수 한 줄 — 앞모양은 `main-stall.log` 와 같은 `[ISO] 종류 …`. */
export function formatPurgeTrailLine(r: QuietPurgeResult, reason: string, processSummary = ''): string {
  return `[${new Date(r.at).toISOString()}] quiet-purge reason=${reason} ${Math.round(r.durationMs)}ms gc=${r.gcRan ? 'yes' : 'no'}`
    + ` rss ${mb(r.rssBefore)}->${mb(r.rssAfter)} heapUsed ${mb(r.heapUsedBefore)}->${mb(r.heapUsedAfter)}`
    + ` heapTotal ${mb(r.heapTotalBefore)}->${mb(r.heapTotalAfter)} cacheFreed ${mb(r.cacheFreedBytes)}`
    + `${processSummary ? ` | ${processSummary}` : ''}\n`;
}

/** 주기 표본 한 줄 — 앱이 강제 종료돼도 추이가 디스크에 남는다. */
export function formatSampleTrailLine(sample: MemorySample, liveWork: boolean, processSummary = ''): string {
  return `[${new Date(sample.at).toISOString()}] sample rss ${mb(sample.rss)} heapUsed ${mb(sample.heapUsed)}`
    + ` heapTotal ${mb(sample.heapTotal)} external ${mb(sample.external)} work=${liveWork ? 'busy' : 'quiet'}`
    + ` uptime ${Math.round(process.uptime() / 60)}min${processSummary ? ` | ${processSummary}` : ''}\n`;
}

type GcFn = (options?: unknown) => void;
/** undefined = 아직 안 열어 봄, null = 못 연다. */
let gcFn: GcFn | null | undefined;

/** 실행 중에 gc 를 한 번 꺼내고 플래그를 되돌린다 — 이후 만드는 vm 컨텍스트(플러그인 등)에 gc 가 새지 않게. */
function loadGc(): GcFn | null {
  if (gcFn !== undefined) return gcFn;
  try {
    const existing = (globalThis as { gc?: unknown }).gc;
    if (typeof existing === 'function') {
      gcFn = existing as GcFn;
      return gcFn;
    }
    v8.setFlagsFromString('--expose-gc');
    const fn: unknown = vm.runInNewContext('gc');
    v8.setFlagsFromString('--no-expose-gc');
    gcFn = typeof fn === 'function' ? (fn as GcFn) : null;
  } catch {
    gcFn = null;
  }
  return gcFn;
}

/** 메모리 축소 GC. 옵션을 모르는 V8 이면 일반 전체 GC 로 물러선다. 돌렸으면 true. */
function runMemoryReducingGc(): boolean {
  const gc = loadGc();
  if (!gc) return false;
  try {
    gc({ type: 'major', execution: 'sync', flavor: 'last-resort' });
    return true;
  } catch {
    try {
      gc();
      return true;
    } catch {
      return false;
    }
  }
}

let hooks: QuietPurgeHooks = {};
let quietSince: number | null = null;
let purgedThisQuiet = false;
let lastPurgeAt: number | null = null;
let rssAtLastPurge: number | null = null;
let lastTrailAt: number | null = null;
let purgeCount = 0;
let lastResult: QuietPurgeResult | null = null;

/** desktop 주입 — 같은 키는 마지막이 이긴다. 서버 기동 전·후 어느 때 걸어도 된다. */
export function setQuietPurgeHooks(next: QuietPurgeHooks): void {
  hooks = { ...hooks, ...next };
}

export function getQuietPurgeStat(): QuietPurgeStat {
  return { count: purgeCount, last: lastResult };
}

function safeCall<T>(fn: (() => T) | undefined, fallback: T): T {
  if (!fn) return fallback;
  try {
    return fn();
  } catch {
    return fallback;
  }
}

/** 회수 한 번 — 캐시 절반 → 창 캐시 → 메모리 축소 GC 순. 버리는 것은 다시 만들 수 있는 것뿐이다(§3.2.4 J (D)). */
export function runQuietPurge(reason: string, now: number = Date.now()): QuietPurgeResult {
  const t0 = performance.now();
  const before = sampleMemory(now);
  const cacheFreedBytes = trimEvictableCaches(QUIET_PURGE_CACHE_FRACTION);
  safeCall(hooks.purgeRenderers, undefined);
  const gcRan = runMemoryReducingGc();
  const after = sampleMemory(now);
  const result: QuietPurgeResult = {
    at: now,
    rssBefore: before.rss,
    rssAfter: after.rss,
    heapUsedBefore: before.heapUsed,
    heapUsedAfter: after.heapUsed,
    heapTotalBefore: before.heapTotal,
    heapTotalAfter: after.heapTotal,
    cacheFreedBytes,
    gcRan,
    durationMs: performance.now() - t0,
  };
  purgeCount += 1;
  lastResult = result;
  lastPurgeAt = now;
  rssAtLastPurge = after.rss;
  purgedThisQuiet = true;
  const line = formatPurgeTrailLine(result, reason, safeCall(hooks.processSummary, ''));
  logger.info(line.trimEnd());
  safeCall(() => hooks.appendTrail?.(line), undefined);
  return result;
}

/** 주기 한 번(`sweep:quiet-purge`). 회수했으면 결과, 아니면 null. */
export function tickQuietPurge(liveWork: boolean, now: number = Date.now()): QuietPurgeResult | null {
  if (liveWork) {
    quietSince = null;
    purgedThisQuiet = false;
  } else if (quietSince === null) {
    quietSince = now;
  }

  if (lastTrailAt === null || now - lastTrailAt >= QUIET_PURGE_TRAIL_INTERVAL_MS) {
    lastTrailAt = now;
    const line = formatSampleTrailLine(sampleMemory(now), liveWork, safeCall(hooks.processSummary, ''));
    safeCall(() => hooks.appendTrail?.(line), undefined);
  }

  const decision = decideQuietPurge({
    now,
    liveWork,
    quietSince,
    userIdleMs: safeCall(hooks.userIdleMs, null),
    purgedThisQuiet,
    lastPurgeAt,
    rssAtLastPurge,
    // 재회수 판정에만 쓰이므로 회수한 적이 있을 때만 잰다.
    rssNow: rssAtLastPurge === null ? 0 : process.memoryUsage.rss(),
  });
  if (!decision.purge) return null;
  return runQuietPurge(decision.reason, now);
}

/** 시험 전용 — 모듈 상태를 처음으로. `gc` 를 넘기면 그것을 쓴다(null = 못 여는 V8 흉내). */
export function __resetQuietPurgeForTest(gc?: GcFn | null): void {
  hooks = {};
  quietSince = null;
  purgedThisQuiet = false;
  lastPurgeAt = null;
  rssAtLastPurge = null;
  lastTrailAt = null;
  purgeCount = 0;
  lastResult = null;
  gcFn = gc;
}
