/**
 * SCENARIO §3.2.1-6 (A)~(C) — OS 종료·로그오프 때의 마지막 저장: 순서 · 한 번만 · 한 단계가 실패해도 나머지는 돈다 ·
 * 백엔드가 뜨기 전에는 안 돈다 · 다 앉지 않았으면 정상 종료 표식을 남기지 않는다.
 */
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { osEndIsFinal } from './hookLifecycle';
import { createOsEndFlush, describeOsEndFlush, type OsEndFlushDeps, type OsEndFlushReport } from './osEndFlush';

const ALL = ['drafts', 'streams', 'checkpoints', 'disk-queue'];

function setup(overrides: Partial<OsEndFlushDeps> = {}): {
  gate: ReturnType<typeof createOsEndFlush>; calls: string[]; reports: OsEndFlushReport[];
} {
  const calls: string[] = [];
  const reports: OsEndFlushReport[] = [];
  const step = (name: string) => (): number => { calls.push(name); return 0; };
  const gate = createOsEndFlush({
    final: true,
    commitDraftStorage: () => { calls.push('drafts'); },
    flushStreams: step('streams'),
    flushCheckpoints: step('checkpoints'),
    flushDiskQueue: step('disk-queue'),
    markCleanExit: () => { calls.push('clean-exit'); },
    report: (report) => { calls.push('report'); reports.push(report); },
    ...overrides,
  });
  return { gate, calls, reports };
}

describe('OS 종료 저장의 문지기', () => {
  it('스트림 → 체크포인트 → 쓰기 큐 순서로 앉힌 뒤 정상 종료 표식을 남긴다', () => {
    const { gate, calls } = setup();
    gate.markReady();
    expect(gate.flush('os-session-end')).toBe(true);
    expect(calls).toEqual([...ALL, 'report', 'clean-exit']);
  });

  it('백엔드가 뜨기 전에는 아무것도 하지 않고, 뜬 뒤의 신호는 받는다', () => {
    const { gate, calls } = setup();
    expect(gate.flush('os-shutdown')).toBe(false);
    expect(calls).toEqual([]);
    gate.markReady();
    expect(gate.flush('os-shutdown')).toBe(true);
  });

  it('신호가 겹쳐도 한 번만 돈다', () => {
    const { gate, calls } = setup();
    gate.markReady();
    gate.flush('os-session-end');
    const once = [...calls];
    expect(gate.flush('os-session-end')).toBe(false);
    expect(gate.flush('os-shutdown')).toBe(false);
    expect(calls).toEqual(once);
  });

  it.each(['commitDraftStorage', 'flushStreams', 'flushCheckpoints', 'flushDiskQueue'] as const)(
    '%s 가 던져도 나머지는 전부 돌고 표식은 남기지 않는다',
    (broken) => {
      const { gate, calls, reports } = setup({ [broken]: () => { throw new Error('disk full'); } });
      gate.markReady();
      expect(() => gate.flush('os-session-end')).not.toThrow();
      expect(calls.filter((name) => ALL.includes(name))).toHaveLength(ALL.length - 1);
      expect(calls).not.toContain('clean-exit');
      expect(reports[0]?.saved).toBe(false);
    },
  );

  it.each(['flushStreams', 'flushCheckpoints', 'flushDiskQueue'] as const)(
    '%s 가 던지지 않고 남겼다고만 해도 표식을 남기지 않는다',
    (left) => {
      const { gate, calls, reports } = setup({ [left]: () => 2 });
      gate.markReady();
      gate.flush('os-session-end');
      expect(calls).not.toContain('clean-exit');
      expect(reports[0]?.saved).toBe(false);
    },
  );

  it('앱이 되살아날 수 있는 신호면 저장은 하되 표식은 남기지 않는다', () => {
    const { gate, calls, reports } = setup({ final: false });
    gate.markReady();
    gate.flush('os-shutdown');
    expect(calls).toEqual([...ALL, 'report']);
    expect(reports[0]?.saved).toBe(true);
  });

  it('기록이 실패해도 던지지 않고 표식까지 간다', () => {
    const { gate, calls } = setup({ report: () => { throw new Error('log locked'); } });
    gate.markReady();
    expect(() => gate.flush('os-session-end')).not.toThrow();
    expect(calls).toContain('clean-exit');
  });

  it('단계별 걸린 시간과 남은 수를 한 줄로 적는다', () => {
    let clock = 0;
    const lines: string[] = [];
    const { gate } = setup({
      now: () => clock,
      flushStreams: () => { clock += 3; return 0; },
      flushCheckpoints: () => { clock += 80; return 0; },
      flushDiskQueue: () => { clock += 40; return 1; },
      report: (report) => { lines.push(describeOsEndFlush(report)); },
    });
    gate.markReady();
    gate.flush('os-session-end');
    expect(lines).toEqual([
      'final save on os-session-end INCOMPLETE in 123ms — drafts 0ms, streams 3ms, checkpoints 80ms, disk-queue 40ms (1 unsaved)',
    ]);
  });
});

describe('표식을 여기서 남겨도 되는 OS', () => {
  it('mac 의 로그아웃은 취소될 수 있어 뒤따르는 정상 종료에 맡긴다', () => {
    expect(osEndIsFinal('win32')).toBe(true);
    expect(osEndIsFinal('linux')).toBe(true);
    expect(osEndIsFinal('darwin')).toBe(false);
  });
});

describe('본체 배선', () => {
  const index = readFileSync(join(dirname(fileURLToPath(import.meta.url)), 'index.ts'), 'utf8').replace(/\r\n/g, '\n');
  const wiring = index.slice(index.indexOf('const osEndFlush = createOsEndFlush({'), index.indexOf('function handleOsEnd('));

  it('쓰기 큐는 비우기만 하고 내리지 않는다 — 취소된 로그아웃 뒤에도 워커가 산다', () => {
    expect(wiring).toContain('flushPendingDiskWritesSync(); return getDiskWriteQueueStats().unsaved;');
    expect(wiring).not.toContain('shutdownDiskWriteQueue()');
  });

  it('서버 코어가 뜬 뒤에, 훅 설치를 건너뛰는 갈래 밖에서 켠다', () => {
    const ready = index.indexOf('\n  osEndFlush.markReady();\n');
    expect(ready).toBeGreaterThan(index.indexOf('await runServer()'));
    expect(ready).toBeGreaterThan(index.indexOf('hookRetirement.markInstalled();'));
  });

  it('저장이 훅 걷기보다 먼저다', () => {
    const body = index.slice(index.indexOf('function handleOsEnd('));
    expect(body.indexOf('osEndFlush.flush(reason);')).toBeGreaterThan(-1);
    expect(body.indexOf('osEndFlush.flush(reason);')).toBeLessThan(body.indexOf('hookRetirement.retire(reason);'));
  });
});
