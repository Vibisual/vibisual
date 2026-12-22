/**
 * §3.2.4 J축 — desktop 이 대 주는 입력 유휴 판정·창 캐시 알림·memory.log·프로세스 표본.
 */
import { describe, expect, it, vi } from 'vitest';
import { createQuietPurgeHooks, formatProcessSummary, MEMORY_TRAIL_LOG_FILE, quietUserIdleMs } from './quietPurgeHooks';
import { QUIET_PURGE_RENDERER_CHANNEL } from './quietPurgeChannel';

describe('quietUserIdleMs', () => {
  it('우리 창이 포커스가 없으면 무한대 — 멈춰도 손에 닿지 않는다', () => {
    expect(quietUserIdleMs(0, false)).toBe(Number.POSITIVE_INFINITY);
    expect(quietUserIdleMs(null, false)).toBe(Number.POSITIVE_INFINITY);
  });

  it('포커스가 있으면 시스템 유휴(초)를 ms 로, 못 읽으면 만지는 중(0)으로 본다', () => {
    expect(quietUserIdleMs(150, true)).toBe(150_000);
    expect(quietUserIdleMs(null, true)).toBe(0);
    expect(quietUserIdleMs(Number.NaN, true)).toBe(0);
    expect(quietUserIdleMs(-1, true)).toBe(0);
  });
});

describe('formatProcessSummary', () => {
  it('종류별로 더하고 사적 바이트가 있으면 그것을, 없으면 워킹셋을 쓴다', () => {
    expect(formatProcessSummary([
      { type: 'Browser', memory: { workingSetSize: 700 * 1024, privateBytes: 600 * 1024 } },
      { type: 'Tab', memory: { workingSetSize: 300 * 1024 } },
      { type: 'Tab', memory: { workingSetSize: 200 * 1024 } },
    ])).toBe('Browser=600MB Tab×2=500MB');
  });
});

describe('createQuietPurgeHooks', () => {
  it('살아 있는 창에만 알리고, 기록은 memory.log 로 간다', () => {
    const alive = { isDestroyed: () => false, send: vi.fn() };
    const dead = { isDestroyed: () => true, send: vi.fn() };
    const throwing = { isDestroyed: () => false, send: vi.fn(() => { throw new Error('closing'); }) };
    const appendLog = vi.fn();
    const hooks = createQuietPurgeHooks({
      getSystemIdleTime: () => { throw new Error('unsupported'); },
      getFocusedWindow: () => ({}),
      getAllWebContents: () => [throwing, alive, dead],
      getAppMetrics: () => [],
      appendLog,
    });
    hooks.purgeRenderers();
    expect(alive.send).toHaveBeenCalledWith(QUIET_PURGE_RENDERER_CHANNEL);
    expect(dead.send).not.toHaveBeenCalled();
    hooks.appendTrail('x\n');
    expect(appendLog).toHaveBeenCalledWith(MEMORY_TRAIL_LOG_FILE, 'x\n');
    expect(hooks.userIdleMs()).toBe(0);
    expect(hooks.processSummary()).toBe('');
  });
});
