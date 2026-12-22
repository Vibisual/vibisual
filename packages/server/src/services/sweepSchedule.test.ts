/** §9 — 주기 작업의 자리. 주기는 그대로이고 같은 순간에 몰리지 않으며, 길게 멈춘 뒤에도 제자리로 돌아온다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { nextSweepDelayMs, startSweep, SWEEP_PHASE_MS } from './sweepSchedule.js';

beforeEach(() => { vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'performance'] }); });
afterEach(() => { vi.useRealTimers(); });

describe('주기 작업의 자리', () => {
  it('작업마다 5초 안의 서로 다른 자리에 있다', () => {
    const phases = Object.values(SWEEP_PHASE_MS);
    expect(new Set(phases.map((p) => p % 5_000)).size).toBe(phases.length);
    expect(Math.max(...phases)).toBeLessThan(5_000);
  });

  it('5초·10초·30초 작업을 함께 돌려도 한 순간에 둘이 돌지 않고, 도는 횟수는 주기대로다', () => {
    const start = performance.now();
    const ran: { name: string; at: number }[] = [];
    const every: Record<keyof typeof SWEEP_PHASE_MS, number> = {
      interrupt: 5_000, iframePing: 5_000, playPing: 5_000, sessionScan: 10_000, costMap: 20_000,
      fileExistence: 30_000, idle: 30_000, quietPurge: 30_000, projectUnload: 60_000, sessionProbe: 600_000,
    };
    for (const [name, phase] of Object.entries(SWEEP_PHASE_MS)) {
      startSweep(() => { ran.push({ name, at: Math.round(performance.now() - start) }); }, every[name as keyof typeof every], phase);
    }
    vi.advanceTimersByTime(125_000);
    expect(new Set(ran.map((r) => r.at)).size).toBe(ran.length);
    const count = (name: string): number => ran.filter((r) => r.name === name).length;
    expect([count('interrupt'), count('sessionScan'), count('costMap'), count('idle'), count('projectUnload')]).toEqual([25, 12, 6, 4, 2]);
  });

  it('한 회차가 던져도 주기는 이어지고, 멈추면 더 돌지 않는다', () => {
    let runs = 0;
    const stop = startSweep(() => {
      runs += 1;
      if (runs === 1) throw new Error('one bad round');
    }, 5_000, 500);
    expect(() => vi.advanceTimersByTime(5_500)).toThrow('one bad round');
    vi.advanceTimersByTime(5_000);
    expect(runs).toBe(2);
    stop();
    vi.advanceTimersByTime(20_000);
    expect(runs).toBe(2);
  });
});

describe('다음 회차까지의 시간', () => {
  it('제때 돌았으면 한 주기, 조금 늦었으면 그만큼 당겨 제자리로 간다', () => {
    expect(nextSweepDelayMs(5_000, 0, 5_000)).toBe(5_000);
    expect(nextSweepDelayMs(6_200, 0, 5_000)).toBe(3_800);
  });

  it('길게 멈춰 한꺼번에 밀려 돌아도 각자 제자리로 흩어진다', () => {
    const endOfStall = 17_200;
    const next = [0, 500, 1_000, 1_500].map((phase) => endOfStall + nextSweepDelayMs(endOfStall, phase, 5_000));
    expect(next).toEqual([20_000, 20_500, 21_000, 21_500]);
  });

  it('자리 바로 앞이면 한 주기를 건너뛴다 — 두 회차가 붙지 않는다', () => {
    expect(nextSweepDelayMs(9_500, 0, 5_000)).toBe(5_500);
    expect(nextSweepDelayMs(4_999.5, 0, 5_000)).toBe(5_000.5);
  });
});
