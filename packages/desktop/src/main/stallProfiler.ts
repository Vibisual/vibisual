// §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 긴 멈춤 뒤 이어지는 구간을 CPU 프로파일로 남긴다(`logs/main-stall-*.cpuprofile`).
// 멈춤 줄은 돈 일의 이름까지만 말한다 — 그 안의 함수는 이 파일을 DevTools 성능 탭에 열어 본다.
// 30분에 한 번 · 동시에 하나 · 최근 3개. 판정은 순수 함수(`stallProfiler.test.ts`), 실패는 경고 한 줄로 삼킨다.
// 시작 진입점 쪽(`mainStallLog.ts`)은 이 모듈을 동적으로만 읽는다 — 첫 청크에 inspector 를 싣지 않게. 본체는 정적으로 불러도 된다.

import { app } from 'electron';
import { mkdir, readdir, unlink, writeFile } from 'node:fs/promises';
import { Session } from 'node:inspector';
import { join } from 'node:path';

/** 멈춘 뒤 이어서 잴 길이(ms). */
export const STALL_PROFILE_DURATION_MS = 20_000;

/** 재기 시작과 시작 사이 최소 간격(ms). 재시작을 넘어서도 지킨다(파일 이름의 시각으로). */
export const STALL_PROFILE_MIN_GAP_MS = 30 * 60_000;

/** 남길 파일 수 — 넘으면 오래된 것부터 지운다. */
export const STALL_PROFILE_KEEP = 3;

const PROFILE_FILE = /^main-stall-(\d{4})-(\d{2})-(\d{2})T(\d{2})-(\d{2})-(\d{2})Z\.cpuprofile$/;

/** 지난 시작 `lastAt` 에서 간격이 찼나. 지난 시각이 지금보다 뒤면(벽시계가 뒤로 갔다) 막지 않는다 — 영영 못 재는 것보다 낫다. */
export function stallProfileGapElapsed(lastAt: number | null, now: number, minGapMs = STALL_PROFILE_MIN_GAP_MS): boolean {
  if (lastAt === null) return true;
  const since = now - lastAt;
  return since < 0 || since >= minGapMs;
}

/** 지금 새로 재도 되나 — 재는 중이 아니고 간격이 찼을 때만. */
export function shouldStartStallProfile(busy: boolean, lastStartedAt: number | null, now: number): boolean {
  return !busy && stallProfileGapElapsed(lastStartedAt, now);
}

/** 재기 시작한 시각(epoch ms)의 파일 이름 — UTC 초까지. Windows 는 파일 이름에 `:` 를 못 쓴다. */
export function stallProfileFileName(startedAt: number): string {
  return `main-stall-${new Date(startedAt).toISOString().slice(0, 19).replace(/:/g, '-')}Z.cpuprofile`;
}

/** 이 모듈이 쓴 파일이면 그 시각(epoch ms), 아니면 null — `main-stall.log` 와 그 회전본은 걸리지 않는다. */
export function stallProfileTime(name: string): number | null {
  const m = PROFILE_FILE.exec(name);
  if (!m) return null;
  const at = Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]), Number(m[4]), Number(m[5]), Number(m[6]));
  return Number.isFinite(at) ? at : null;
}

export function newestStallProfileAt(names: readonly string[]): number | null {
  let newest: number | null = null;
  for (const name of names) {
    const at = stallProfileTime(name);
    if (at !== null && (newest === null || at > newest)) newest = at;
  }
  return newest;
}

/** 새것부터 `keep` 개를 남기고 지울 이름들. 이 모듈이 쓴 파일만 본다. */
export function staleStallProfiles(names: readonly string[], keep = STALL_PROFILE_KEEP): string[] {
  const ours: Array<{ name: string; at: number }> = [];
  for (const name of names) {
    const at = stallProfileTime(name);
    if (at !== null) ours.push({ name, at });
  }
  ours.sort((a, b) => b.at - a.at);
  return ours.slice(Math.max(0, keep)).map((file) => file.name);
}

/** 세션 중 쓰는 것만 — `inspector.Session` 이 그대로 맞고, 시험은 가짜를 넣는다. */
export interface ProfilerSession {
  connect(): void;
  post(method: string, callback: (err: Error | null, result?: object) => void): void;
  disconnect(): void;
}

export interface StallProfilerDeps {
  /** 쓸 폴더. */
  dir: () => string;
  createSession: () => ProfilerSession;
  durationMs: number;
  /** 단조 시계(ms) — 이 실행 안의 간격. */
  now: () => number;
  /** 벽시계(epoch ms) — 파일 이름과 재시작을 넘는 간격. */
  wallNow: () => number;
}

/** crash.log·main-stall.log 와 같은 자리 — `crashLog.ts` 의 logDir 과 짝(바꾸면 함께). */
function defaultLogDir(): string {
  let base: string;
  try {
    base = app.getPath('userData');
  } catch {
    base = app.getPath('temp');
  }
  return join(base, 'logs');
}

const DEFAULT_DEPS: StallProfilerDeps = {
  dir: defaultLogDir,
  createSession: () => new Session(),
  durationMs: STALL_PROFILE_DURATION_MS,
  now: () => performance.now(),
  wallNow: () => Date.now(),
};

let deps: StallProfilerDeps = DEFAULT_DEPS;
let busy = false;
let closed = false;
let lastStartedAt: number | null = null;
/** 판 번호 — 종료가 올리면 진행 중이던 갈래는 쓰지도, 상태를 건드리지도 않는다. */
let run = 0;
let session: ProfilerSession | null = null;
let timer: ReturnType<typeof setTimeout> | null = null;
let wake: (() => void) | null = null;

/**
 * 긴 멈춤이 났다 — 조건이 맞으면 이어지는 구간을 잰다. 안 재면 null, 재면 다 쓰고(또는 그만두고) 풀리는 약속.
 * 약속은 거절하지 않는다 — 실패는 경고 한 줄로 끝난다.
 */
export function startStallProfile(): Promise<void> | null {
  const now = deps.now();
  if (closed || !shouldStartStallProfile(busy, lastStartedAt, now)) return null;
  busy = true;
  lastStartedAt = now;
  run += 1;
  return runProfile(run, now);
}

/** 앱 종료 — 재던 것은 쓰지 않고 끊고, 이후 요청은 받지 않는다. */
export function shutdownStallProfiler(): void {
  closed = true;
  run += 1;
  stopWaiting();
  closeSession();
  busy = false;
}

async function runProfile(id: number, startedMono: number): Promise<void> {
  try {
    const dir = deps.dir();
    const newest = newestStallProfileAt(await listDir(dir));
    if (id !== run) return;
    const startedAt = deps.wallNow();
    if (newest !== null && !stallProfileGapElapsed(newest, startedAt)) {
      // 지난 실행이 남긴 것 — 그 시각부터의 간격을 이 실행의 단조 시계로 옮긴다.
      lastStartedAt = startedMono - (startedAt - newest);
      return;
    }
    const s = deps.createSession();
    session = s;
    s.connect();
    await post(s, 'Profiler.enable');
    await post(s, 'Profiler.start');
    if (id !== run) return;
    await sleep(deps.durationMs);
    if (id !== run) return;
    const result = await post(s, 'Profiler.stop');
    closeSession();
    if (id !== run) return;
    const profile = typeof result === 'object' && 'profile' in result ? result.profile : undefined;
    if (typeof profile !== 'object' || profile === null) throw new Error('Profiler.stop returned no profile');
    await mkdir(dir, { recursive: true });
    await writeFile(join(dir, stallProfileFileName(startedAt)), JSON.stringify(profile), 'utf8');
    if (id !== run) return;
    await pruneProfiles(dir);
  } catch (err) {
    if (id === run) console.warn('[main] stall profile failed:', err);
  } finally {
    // 종료가 판을 올렸으면 상태는 종료 몫이다.
    if (id === run) {
      closeSession();
      busy = false;
    }
  }
}

/** 재는 동안 기다린다 — 종료가 깨우면 바로 풀린다. 시계는 종료를 붙잡지 않는다. */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      timer = null;
      wake = null;
      resolve();
    }, ms);
    t.unref?.();
    timer = t;
    wake = resolve;
  });
}

function stopWaiting(): void {
  if (timer !== null) {
    clearTimeout(timer);
    timer = null;
  }
  const w = wake;
  wake = null;
  w?.();
}

async function pruneProfiles(dir: string): Promise<void> {
  const stale = staleStallProfiles(await listDir(dir));
  const results = await Promise.allSettled(stale.map((name) => unlink(join(dir, name))));
  const failed = results.find((r): r is PromiseRejectedResult => r.status === 'rejected');
  if (failed) throw failed.reason;
}

async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch (err) {
    if (typeof err === 'object' && err !== null && 'code' in err && err.code === 'ENOENT') return [];
    throw err;
  }
}

function post(s: ProfilerSession, method: string): Promise<object | undefined> {
  return new Promise((resolve, reject) => {
    s.post(method, (err, result) => {
      if (err) reject(err);
      else resolve(result);
    });
  });
}

function closeSession(): void {
  const s = session;
  session = null;
  if (s === null) return;
  try {
    s.disconnect();
  } catch { /* 이미 끊겼다 */ }
}

/** 시험 전용 — 의존을 바꾼다(준 것만, 나머지는 기본). */
export function __setStallProfilerDepsForTest(overrides: Partial<StallProfilerDeps>): void {
  deps = { ...DEFAULT_DEPS, ...overrides };
}

/** 시험 전용 — 모듈 상태를 처음으로. */
export function __resetStallProfilerForTest(): void {
  shutdownStallProfiler();
  closed = false;
  lastStartedAt = null;
  deps = DEFAULT_DEPS;
}
