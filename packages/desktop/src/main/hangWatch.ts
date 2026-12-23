// §9 「끝나지 않는 멈춤」 (C)~(E) — 감시 워커의 메인 쪽: 박동을 올리고, 지난 실행의 끝을 옮겨 적고, 끊었다는 소식을 받는다.
// 시작 진입점이 동적으로 읽는다(첫 청크를 가볍게 — `bootstrap.test.ts`).

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { getHeapStatistics } from 'node:v8';
import type { Worker, WorkerOptions } from 'node:worker_threads';
import {
  describeUncleanRun, HANG_BEAT_MS, HANG_SLOT, HANG_SLOT_COUNT, parseRunRecord, RUN_RECORD_FILE, type RunRecord,
} from './hangWatchCore';

export interface HangWatchConfig {
  shared: SharedArrayBuffer;
  /** 멈춘 동안의 줄이 붙는 파일 — 메인의 멈춤 줄과 같은 `main-stall.log`. */
  logFile: string;
  runFile: string;
  run: Pick<RunRecord, 'pid' | 'version' | 'startedAt'>;
}

/** 워커 → 메인. */
export interface HangStopped {
  type: 'stopped';
  hangMs: number;
  where: string;
}

export interface HangWatchOptions {
  /** `userData/logs`. */
  dir: string;
  stallLogFile: string;
  version: string;
  createWorker: (options: WorkerOptions) => Worker;
  /** 지난 실행이 정상 종료하지 않았다 — 한 줄. */
  reportUncleanRun: (line: string) => void;
  /** 정상 종료 때 부를 것을 맡긴다(`crashLog.ts` `onCleanExit`). */
  onCleanExit: (mark: () => void) => void;
}

const HEAP_EVERY_BEATS = 10;

let slots: Int32Array | null = null;
let beatTimer: ReturnType<typeof setInterval> | null = null;
let stoppedHandler: ((stopped: HangStopped) => void) | null = null;
let undelivered: HangStopped | null = null;

function readPreviousRun(file: string): RunRecord | null {
  try { return parseRunRecord(readFileSync(file, 'utf8')); } catch { return null; }
}

/** 한 번만 건다. 워커가 못 뜨면 감시만 없을 뿐 앱은 그대로 돈다. */
export function startHangWatch(opts: HangWatchOptions): void {
  if (slots) return;
  const shared = new SharedArrayBuffer(HANG_SLOT_COUNT * Int32Array.BYTES_PER_ELEMENT);
  const view = new Int32Array(shared);
  slots = view;
  const runFile = join(opts.dir, RUN_RECORD_FILE);
  const run = { pid: process.pid, version: opts.version, startedAt: Date.now() - Math.round(process.uptime() * 1000) };
  try {
    mkdirSync(opts.dir, { recursive: true });
    const unclean = describeUncleanRun(readPreviousRun(runFile));
    if (unclean) opts.reportUncleanRun(unclean);
  } catch { /* 진단 자리가 막혔다 — 감시는 계속한다 */ }

  let beats = 0;
  const beat = (): void => {
    if (beats % HEAP_EVERY_BEATS === 0) Atomics.store(view, HANG_SLOT.heapMB, Math.round(getHeapStatistics().used_heap_size / 1048576));
    beats += 1;
    Atomics.add(view, HANG_SLOT.beat, 1);
  };
  beat();
  beatTimer = setInterval(beat, HANG_BEAT_MS);
  beatTimer.unref?.();

  opts.onCleanExit(() => {
    // 표시가 먼저다 — 워커가 뒤늦게 덮지 않는다.
    Atomics.store(view, HANG_SLOT.ended, 1);
    try {
      writeFileSync(runFile, JSON.stringify({
        ...run, aliveAt: Date.now(), heapMB: Atomics.load(view, HANG_SLOT.heapMB), clean: true,
      } satisfies RunRecord), 'utf8');
    } catch { /* 다음 실행이 비정상 종료로 읽을 뿐이다 */ }
  });

  try {
    const worker = opts.createWorker({
      workerData: { shared, logFile: join(opts.dir, opts.stallLogFile), runFile, run } satisfies HangWatchConfig,
      name: 'vibisual-hang-watch',
    });
    worker.unref();
    worker.on('message', (msg: HangStopped) => {
      if (msg.type !== 'stopped') return;
      if (stoppedHandler) stoppedHandler(msg);
      else undelivered = msg;
    });
    worker.on('error', (err: Error) => console.warn('[main] hang watch stopped:', err.message));
  } catch (err) {
    console.warn('[main] hang watch failed to start:', err);
  }
}

/** 본체 창이 떴다 — 이제부터 폭주한 일을 끊어도 된다. 그 전은 서버를 여는 긴 동기 구간이라 끊지 않는다. */
export function armHangStop(): void {
  if (slots) Atomics.store(slots, HANG_SLOT.armed, 1);
}

/** 일 하나를 끊었다는 소식을 받는다. 걸기 전에 온 것은 거는 순간 넘긴다. */
export function onHangStopped(handler: (stopped: HangStopped) => void): void {
  stoppedHandler = handler;
  const waiting = undelivered;
  undelivered = null;
  if (waiting) handler(waiting);
}

/** 시험 전용. */
export function __resetHangWatchForTest(): void {
  if (beatTimer) clearInterval(beatTimer);
  beatTimer = null;
  slots = null;
  stoppedHandler = null;
  undelivered = null;
}
