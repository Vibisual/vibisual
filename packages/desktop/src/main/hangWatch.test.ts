import { EventEmitter } from 'node:events';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Worker, WorkerOptions } from 'node:worker_threads';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __resetHangWatchForTest, armHangStop, onHangStopped, startHangWatch, type HangWatchConfig } from './hangWatch';
import { HANG_BEAT_MS, HANG_SLOT, RUN_RECORD_FILE, type RunRecord } from './hangWatchCore';

let dir: string;
beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'vib-hang-')); vi.useFakeTimers(); });
afterEach(() => { __resetHangWatchForTest(); vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

function start(createWorker?: (options: WorkerOptions) => Worker) {
  const worker = Object.assign(new EventEmitter(), { unref: vi.fn() });
  let config: HangWatchConfig | null = null;
  let mark: () => void = () => { throw new Error('no mark'); };
  const reportUncleanRun = vi.fn();
  startHangWatch({
    dir, stallLogFile: 'main-stall.log', version: '9.9.9', reportUncleanRun,
    onCleanExit: (fn) => { mark = fn; },
    createWorker: createWorker ?? ((options) => { config = options.workerData as HangWatchConfig; return worker as unknown as Worker; }),
  });
  const slots = config ? new Int32Array((config as HangWatchConfig).shared) : new Int32Array(4);
  return { worker, slots, reportUncleanRun, endCleanly: () => mark() };
}
const record = (): RunRecord => JSON.parse(readFileSync(join(dir, RUN_RECORD_FILE), 'utf8')) as RunRecord;

describe('startHangWatch', () => {
  it('박동을 올리고, 창이 뜬 뒤에만 끊기를 허락한다', () => {
    const { slots } = start();
    const first = Atomics.load(slots, HANG_SLOT.beat);
    vi.advanceTimersByTime(HANG_BEAT_MS * 3);
    expect(Atomics.load(slots, HANG_SLOT.beat)).toBe(first + 3);
    expect(Atomics.load(slots, HANG_SLOT.heapMB)).toBeGreaterThan(0);
    expect(Atomics.load(slots, HANG_SLOT.armed)).toBe(0);
    armHangStop();
    expect(Atomics.load(slots, HANG_SLOT.armed)).toBe(1);
  });

  it('정상 종료는 워커가 덮지 못하게 표시하고 기록한다', () => {
    const { slots, endCleanly } = start();
    endCleanly();
    expect(Atomics.load(slots, HANG_SLOT.ended)).toBe(1);
    expect(record()).toMatchObject({ pid: process.pid, version: '9.9.9', clean: true });
  });

  it('지난 실행이 멎은 채 끝났으면 한 줄로 알린다', () => {
    writeFileSync(join(dir, RUN_RECORD_FILE), JSON.stringify({
      pid: 1, version: '1.0.0', startedAt: 0, aliveAt: 60_000, heapMB: 10, clean: false, hang: { ms: 60_000, where: 'spin (index.cjs:1)' },
    }));
    const { reportUncleanRun } = start();
    expect(reportUncleanRun).toHaveBeenCalledTimes(1);
    expect(reportUncleanRun.mock.calls[0]?.[0]).toContain('spin (index.cjs:1)');
  });

  it('처음 켰거나 지난 실행이 정상 종료했으면 조용하다', () => {
    const { reportUncleanRun, endCleanly } = start();
    endCleanly();
    __resetHangWatchForTest();
    expect(reportUncleanRun).not.toHaveBeenCalled();
    expect(start().reportUncleanRun).not.toHaveBeenCalled();
  });

  it('끊었다는 소식은 받을 쪽이 늦게 걸려도 잃지 않는다', () => {
    const { worker } = start();
    const stopped = { type: 'stopped', hangMs: 30_000, where: 'spin' } as const;
    worker.emit('message', stopped);
    const handler = vi.fn();
    onHangStopped(handler);
    expect(handler).toHaveBeenCalledWith(stopped);
    worker.emit('message', stopped);
    expect(handler).toHaveBeenCalledTimes(2);
  });

  it('워커가 못 떠도 앱은 그대로 돈다', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    expect(() => start(() => { throw new Error('no worker'); })).not.toThrow();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
