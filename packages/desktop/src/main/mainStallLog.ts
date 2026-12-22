// SCENARIO.md §3.7 · §9 「창이 뜬 직후의 메인 스레드」 ④ — 메인 스레드 멈춤을 늘 기록한다.
// 서버가 창 입력을 받는 메인 스레드에서 함께 돌아(§3.7), 멈춘 동안엔 OS 제목줄로도 로고 덮개로도 창이 따라오지 않는다.
// 짧은 간격 시계가 늦게 깬 만큼이 멈춘 시간이고, 문턱을 넘으면 userData/logs/main-stall.log 에 한 줄 남긴다 — 창이 안 움직이는 증상은 이것부터 읽는다.
// §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 줄 끝에 그 사이 돈 일·힙·상태를 붙이고(`setStallAttribution`), 긴 멈춤은 이어지는 구간을
// CPU 프로파일로 남긴다(`stallProfiler.ts`). 판정·줄 모양은 순수 함수(`mainStallLog.test.ts`).

import { appendLogText } from './crashLog';

/** 시계 간격(ms). 이보다 짧은 멈춤은 재지 못하지만, 창을 붙잡는 멈춤은 그보다 훨씬 길다. */
export const MAIN_STALL_PROBE_MS = 100;

/** 기록 문턱(ms) — 끄는 손에 창이 안 따라온다고 느끼기 시작하는 길이. */
export const MAIN_STALL_LOG_MS = 200;

export const MAIN_STALL_LOG_FILE = 'main-stall.log';

/** 이만큼(ms) 넘게 멈추면 이어지는 구간을 CPU 프로파일로 남긴다(간격·개수 상한은 `stallProfiler.ts`). */
export const MAIN_STALL_PROFILE_MS = 2000;

const STALL_TASKS_MAX_CHARS = 600;
const STALL_CONTEXT_MAX_FIELDS = 12;
const STALL_CONTEXT_VALUE_MAX_CHARS = 80;

/** 직전 시계가 깬 때부터 지금까지, 간격을 넘겨 늦은 만큼(ms). 늦지 않았으면 0. */
export function stallLagMs(prevTickAt: number, now: number, intervalMs = MAIN_STALL_PROBE_MS): number {
  return Math.max(0, now - prevTickAt - intervalMs);
}

export interface MainStallRecord {
  /** 멈춤이 끝난(시계가 깬) 시각 — epoch ms. */
  at: number;
  /** 멈춘 길이(ms). */
  stallMs: number;
  /** 프로세스 가동 시간(ms). */
  uptimeMs: number;
  /** 본체 창이 처음 보인 시각(epoch ms) — 아직이면 null. */
  windowShownAt: number | null;
  /** §9 「시작 화면(스플래시)」 — 스플래시가 보인 시각(epoch ms). 없었거나 아직이면 null. */
  splashShownAt?: number | null;
  /** 그 사이 메인에서 돈 일 요약(`tasks=[…]`). undefined 면(배선 전) 칸째 뺀다 — 빈 글이면 계측된 일이 없었다는 뜻. */
  tasks?: string;
  /** 힙 사용량(MB). */
  heapMB?: number;
  /** 줄 끝 `key=value` — 열린 프로젝트 수·일하는 세션 수·입구 줄 길이 등. */
  context?: Readonly<Record<string, string | number>>;
}

/**
 * 로그 한 줄. 멈춤이 시작된 시각을 앞에 둔다(다른 로그와 맞춰 보는 기준).
 * 기준점은 본체 창이 뜬 뒤면 `window+`, 스플래시만 떠 있던 구간이면 `splash+`, 둘 다 없으면(부팅 동기 구간) `before-window`.
 * 원인 칸은 `)` 뒤에 덧붙기만 한다 — 앞모양을 읽던 도구가 그대로 읽게.
 */
export function formatStallLine(r: MainStallRecord): string {
  const startedAt = r.at - r.stallMs;
  const splashAt = r.splashShownAt ?? null;
  const phase = r.windowShownAt !== null
    ? `window+${Math.max(0, Math.round(startedAt - r.windowShownAt))}ms`
    : splashAt !== null
      ? `splash+${Math.max(0, Math.round(startedAt - splashAt))}ms`
      : 'before-window';
  return `[${new Date(startedAt).toISOString()}] main-thread stall ${Math.round(r.stallMs)}ms `
    + `(${phase}, uptime ${Math.round(r.uptimeMs)}ms)${formatStallCause(r)}\n`;
}

function formatStallCause(r: MainStallRecord): string {
  let out = '';
  if (r.tasks !== undefined) {
    const flat = r.tasks.replace(/[\r\n]+/g, ' ');
    out += ` tasks=[${flat.length > STALL_TASKS_MAX_CHARS ? `${flat.slice(0, STALL_TASKS_MAX_CHARS)}…` : flat}]`;
  }
  if (r.heapMB !== undefined && Number.isFinite(r.heapMB)) out += ` heapMB=${Math.round(r.heapMB)}`;
  let fields = 0;
  for (const [rawKey, value] of Object.entries(r.context ?? {})) {
    const key = rawKey.replace(/[^\w.-]/g, '_');
    if (!key || key === 'tasks' || key === 'heapMB') continue;
    if (fields >= STALL_CONTEXT_MAX_FIELDS) break;
    out += ` ${key}=${formatContextValue(value)}`;
    fields += 1;
  }
  return out;
}

function formatContextValue(value: string | number): string {
  if (typeof value === 'number') return Number.isInteger(value) ? String(value) : value.toFixed(1);
  const flat = value.replace(/\s+/g, '_');
  return flat.length > STALL_CONTEXT_VALUE_MAX_CHARS ? `${flat.slice(0, STALL_CONTEXT_VALUE_MAX_CHARS)}…` : flat;
}

/**
 * §9 「시작 화면(스플래시)」 — 시작의 이정표 한 줄(스플래시가 보였다 · 본체 창이 보였다). 멈춤 줄과 같은 파일에 두어
 * "언제 무엇이 보였고 그 사이 얼마나 멈췄나"를 한 파일에서 읽는다.
 */
export function formatStartupLine(at: number, label: string, uptimeMs: number): string {
  return `[${new Date(at).toISOString()}] startup ${label} (uptime ${Math.round(uptimeMs)}ms)\n`;
}

let timer: ReturnType<typeof setInterval> | null = null;
let windowShownAt: number | null = null;
let splashShownAt: number | null = null;

/** 본체 창이 처음 보였다 — 이후 멈춤은 "창이 뜬 뒤 몇 ms" 로 적힌다. 첫 번만 센다. */
export function markMainWindowShown(now: number = Date.now()): void {
  if (windowShownAt === null) windowShownAt = now;
}

/** §9 「시작 화면(스플래시)」 — 스플래시가 보였다. 본체 창이 보이기 전까지의 멈춤은 "스플래시가 뜬 뒤 몇 ms" 로 적힌다. */
export function markSplashShown(now: number = Date.now()): void {
  if (splashShownAt === null) splashShownAt = now;
}

/** 시작 이정표를 기록한다(콘솔 + main-stall.log). 실패해도 던지지 않는다. */
export function logStartupMilestone(label: string, write: (line: string) => void = writeStallLine): void {
  try {
    write(formatStartupLine(Date.now(), label, process.uptime() * 1000));
  } catch { /* 기록 실패가 앱을 멈추게 하면 안 된다 */ }
}

function writeStallLine(line: string): void {
  console.warn(`[main] ${line.trimEnd()}`);
  appendLogText(MAIN_STALL_LOG_FILE, line);
}

/** §5.13 (Y) 40-12 — 이 길이(ms)를 넘게 걸린 IPC·vibproxy 처리는 경로·크기와 함께 적는다(멈춘 길이만으로는 원인을 가를 수 없다). */
export const TRANSFER_LOG_MS = 100;
/** 이만큼(바이트) 넘게 실어 나른 응답은 걸린 시간과 무관하게 적는다 — IPC 로 큰 본문이 다니는 일 자체가 고칠 거리다. */
export const TRANSFER_LOG_BYTES = 8 * 1024 * 1024;
const TRANSFER_PATH_MAX = 240;

export interface TransferRecord {
  /** 처리가 끝난 시각(epoch ms). */
  at: number;
  /** 통로 이름(`ipc-fetch` · `vibproxy` · `vibproxy-media`). */
  channel: string;
  /** 요청 경로(쿼리 포함 — 길면 자른다). */
  path: string;
  ms: number;
  bytes: number;
}

export function shouldLogTransfer(ms: number, bytes: number): boolean {
  return ms >= TRANSFER_LOG_MS || bytes >= TRANSFER_LOG_BYTES;
}

/** 전송 한 줄 — 시작 시각을 앞에 둔다(멈춤 줄과 같은 기준이라 나란히 읽힌다). */
export function formatTransferLine(r: TransferRecord): string {
  const startedAt = r.at - r.ms;
  const path = r.path.length > TRANSFER_PATH_MAX ? `${r.path.slice(0, TRANSFER_PATH_MAX)}…` : r.path;
  return `[${new Date(startedAt).toISOString()}] transfer ${r.channel} ${Math.round(r.ms)}ms `
    + `${(r.bytes / 1048576).toFixed(1)}MB ${path}\n`;
}

/** 문턱을 넘은 전송만 적는다. 실패해도 던지지 않는다. */
export function logTransfer(r: TransferRecord, write: (line: string) => void = writeStallLine): void {
  if (!shouldLogTransfer(r.ms, r.bytes)) return;
  try { write(formatTransferLine(r)); } catch { /* 기록 실패가 앱을 멈추게 하면 안 된다 */ }
}

const PERF_LINE_MAX = 1200;

/** §5.13 (Y) 40-12 — 렌더러 계측 한 줄(`__VIBI_PERF__` 를 켠 창만 보낸다). 같은 파일에 두어 멈춤과 나란히 읽는다. */
export function formatPerfLine(at: number, text: string): string {
  const flat = text.replace(/\s+/g, ' ').trim();
  return `[${new Date(at).toISOString()}] perf ${flat.length > PERF_LINE_MAX ? `${flat.slice(0, PERF_LINE_MAX)}…` : flat}\n`;
}

export function logPerfLine(text: string, write: (line: string) => void = writeStallLine): void {
  try { write(formatPerfLine(Date.now(), text)); } catch { /* 기록 실패가 앱을 멈추게 하면 안 된다 */ }
}

/** 멈춤 줄에 원인을 대 주는 쪽 — 서버 코어가 읽힌 뒤 본체가 건다(이 모듈은 서버 코어를 부를 수 없다). */
export interface StallAttributionSource {
  /** `performance.now()` 시계의 [t0, t1] 동안 메인에서 돈 일 요약 — 서버 `summarizeMainTasks` 를 그대로 넘긴다. */
  tasksBetween?: (t0: number, t1: number) => string;
  /** 줄 끝에 붙일 지금 상태(`projects`·`sessions`·`hookQueue` …). 문자열·수 값만 적힌다. */
  context?: () => Readonly<Record<string, string | number>>;
}

let attribution: StallAttributionSource | null = null;

/** 원인을 대 주는 쪽을 건다(null 이면 걷는다). 대 주는 쪽이 던져도 멈춤 줄은 남는다. */
export function setStallAttribution(source: StallAttributionSource | null): void {
  attribution = source;
}

/** 멈춘 창 [t0, t1](`performance.now()`)의 원인 칸. 칸마다 따로 삼킨다 — 원인 기록이 멈춤 줄을 막으면 안 된다. */
function collectStallCause(t0: number, t1: number): Pick<MainStallRecord, 'tasks' | 'heapMB' | 'context'> {
  const out: Pick<MainStallRecord, 'tasks' | 'heapMB' | 'context'> = {};
  const source = attribution;
  if (source?.tasksBetween) {
    try {
      const tasks = source.tasksBetween(t0, t1);
      if (typeof tasks === 'string') out.tasks = tasks;
    } catch { /* 칸만 뺀다 */ }
  }
  try {
    out.heapMB = process.memoryUsage().heapUsed / 1048576;
  } catch { /* 칸만 뺀다 */ }
  if (source?.context) {
    try {
      const raw: unknown = source.context();
      if (typeof raw === 'object' && raw !== null) {
        // 문자열·수만 옮긴다 — 줄을 만들 때 이상한 값(getter·toString)이 던질 자리를 여기서 끊는다.
        const context: Record<string, string | number> = {};
        for (const [key, value] of Object.entries(raw)) {
          if (typeof value === 'string' || typeof value === 'number') context[key] = value;
        }
        out.context = context;
      }
    } catch { /* 칸만 뺀다 */ }
  }
  return out;
}

/** 긴 멈춤 뒤 프로파일을 청한다. 정적으로 부르면 시작 진입점 청크에 실린다(`bootstrap.test.ts` 가 닿는 모듈을 고정한다). */
function requestStallProfile(): void {
  import('./stallProfiler')
    .then((m) => { void m.startStallProfile(); })
    .catch((err: unknown) => { console.warn('[main] stall profiler failed to load:', err); });
}

/**
 * 시계를 건다. 이미 돌고 있으면 아무것도 하지 않는다. 늦음은 단조 시계(`performance.now`)로 재고, 줄에는
 * 벽시계 시각을 적는다(벽시계가 바뀌어도 가짜 멈춤이 적히지 않게). 원인 창은 직전 틱부터 이번 틱까지 — 같은 단조 시계라 그대로 넘긴다.
 */
export function startMainStallLog(write: (line: string) => void = writeStallLine): void {
  if (timer !== null) return;
  let prev = performance.now();
  timer = setInterval(() => {
    const now = performance.now();
    const lag = stallLagMs(prev, now);
    const since = prev;
    prev = now;
    if (lag < MAIN_STALL_LOG_MS) return;
    try {
      write(formatStallLine({
        at: Date.now(), stallMs: lag, uptimeMs: process.uptime() * 1000, windowShownAt, splashShownAt,
        ...collectStallCause(since, now),
      }));
    } catch { /* 기록 실패가 앱을 멈추게 하면 안 된다 */ }
    if (lag >= MAIN_STALL_PROFILE_MS) requestStallProfile();
  }, MAIN_STALL_PROBE_MS);
  // 이 시계 때문에 프로세스가 종료를 미루지 않게.
  timer.unref?.();
}

export function stopMainStallLog(): void {
  if (timer === null) return;
  clearInterval(timer);
  timer = null;
}

/** 시험 전용 — 모듈 상태를 처음으로 돌린다. */
export function __resetMainStallLogForTest(): void {
  stopMainStallLog();
  windowShownAt = null;
  splashShownAt = null;
  attribution = null;
}
