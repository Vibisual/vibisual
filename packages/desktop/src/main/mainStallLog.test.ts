/**
 * §3.7 · §9 「창이 뜬 직후의 메인 스레드」 ④ — 메인 스레드 멈춤을 늘 기록한다(멈추면 제목줄로도 덮개로도 창이 안 따라온다).
 * 판정·줄 모양은 순수 함수로, 시계와 배선은 가짜 타이머·원문으로 고정한다.
 */
import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';

// 기록 파일은 사용자 userData 에 쓴다 — 시험에서는 막는다(이 모듈은 electron 도 함께 끌고 온다).
vi.mock('./crashLog', () => ({ appendLogText: vi.fn() }));
// 긴 멈춤의 프로파일은 청하는지만 본다(실제 측정은 `stallProfiler.test.ts`).
vi.mock('./stallProfiler', () => ({ startStallProfile: vi.fn(() => null) }));

import {
  __resetMainStallLogForTest,
  formatStallLine,
  formatStartupLine,
  logStartupMilestone,
  MAIN_STALL_LOG_MS,
  MAIN_STALL_PROBE_MS,
  MAIN_STALL_PROFILE_MS,
  markMainWindowShown,
  markSplashShown,
  setStallAttribution,
  stallLagMs,
  startMainStallLog,
} from './mainStallLog';
import { startStallProfile } from './stallProfiler';

afterEach(() => {
  __resetMainStallLogForTest();
  vi.useRealTimers();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

/** 단조 시계를 손으로 돌린다 — 가짜 타이머는 콜백을 제시각에 부르므로 "늦게 깬 시계"를 만들지 못한다. */
function manualProbe(startAt = 0): { lines: string[]; tick: (lateByMs: number) => void } {
  let monotonic = startAt;
  vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const lines: string[] = [];
  startMainStallLog((line) => { lines.push(line); });
  return {
    lines,
    tick: (lateByMs) => {
      monotonic += MAIN_STALL_PROBE_MS + lateByMs;
      vi.advanceTimersByTime(MAIN_STALL_PROBE_MS);
    },
  };
}

describe('멈춤 판정', () => {
  it('제때 깬 시계는 멈춤이 아니다', () => {
    expect(stallLagMs(1000, 1000 + MAIN_STALL_PROBE_MS)).toBe(0);
    expect(stallLagMs(1000, 1000 + MAIN_STALL_PROBE_MS - 5)).toBe(0);
  });

  it('간격을 넘겨 늦은 만큼이 멈춘 시간이다', () => {
    expect(stallLagMs(1000, 1000 + MAIN_STALL_PROBE_MS + 850)).toBe(850);
  });

  it('문턱은 창이 손을 놓치기 시작하는 길이 — 간격보다 길다', () => {
    expect(MAIN_STALL_LOG_MS).toBeGreaterThan(MAIN_STALL_PROBE_MS);
  });
});

describe('기록 한 줄', () => {
  const at = Date.UTC(2026, 9, 12, 9, 0, 1, 500);

  it('창이 뜨기 전의 멈춤(부팅 동기 구간)은 before-window 로 적고, 멈춤이 시작된 시각을 앞에 둔다', () => {
    expect(formatStallLine({ at, stallMs: 1500, uptimeMs: 4200.4, windowShownAt: null }))
      .toBe('[2026-10-12T09:00:00.000Z] main-thread stall 1500ms (before-window, uptime 4200ms)\n');
  });

  it('창이 뜬 뒤면 뜬 때부터 몇 ms 지나 멈췄는지 적는다', () => {
    const shown = at - 2500;
    expect(formatStallLine({ at, stallMs: 400, uptimeMs: 9000, windowShownAt: shown }))
      .toBe('[2026-10-12T09:00:01.100Z] main-thread stall 400ms (window+2100ms, uptime 9000ms)\n');
  });

  // §9 「시작 화면(스플래시)」 — 스플래시만 떠 있던 구간(사용자는 막대가 도는 것을 보고 있었다)은 따로 적는다.
  it('스플래시가 뜬 뒤 본체 창이 보이기 전이면 splash+ 로 적는다', () => {
    const splash = at - 3000;
    expect(formatStallLine({ at, stallMs: 500, uptimeMs: 6000, windowShownAt: null, splashShownAt: splash }))
      .toBe('[2026-10-12T09:00:01.000Z] main-thread stall 500ms (splash+2500ms, uptime 6000ms)\n');
  });

  it('본체 창이 보인 뒤면 스플래시가 있었어도 window+ 가 이긴다', () => {
    expect(formatStallLine({ at, stallMs: 400, uptimeMs: 9000, windowShownAt: at - 2500, splashShownAt: at - 9000 }))
      .toContain('(window+2100ms,');
  });

  it('시작 이정표 한 줄 — 같은 파일에서 "언제 무엇이 보였나"를 읽는다', () => {
    expect(formatStartupLine(at, 'splash shown', 812.6)).toBe('[2026-10-12T09:00:01.500Z] startup splash shown (uptime 813ms)\n');
    const lines: string[] = [];
    logStartupMilestone('main window revealed (ready, 2100ms after the window was created)', (l) => { lines.push(l); });
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/startup main window revealed \(ready, 2100ms after the window was created\) \(uptime \d+ms\)\n$/);
  });
});

describe('시계', () => {
  it('문턱을 넘는 멈춤만 적는다 — 창이 뜬 뒤면 그 기준으로', () => {
    // 단조 시계는 손으로 돌린다 — 가짜 타이머는 콜백을 제시각에 부르므로 "늦게 깬 시계"를 만들지 못한다.
    let monotonic = 0;
    const now = vi.spyOn(performance, 'now').mockImplementation(() => monotonic);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const lines: string[] = [];
    startMainStallLog((line) => { lines.push(line); });
    for (let i = 0; i < 5; i += 1) {
      monotonic += MAIN_STALL_PROBE_MS;
      vi.advanceTimersByTime(MAIN_STALL_PROBE_MS);
    }
    expect(lines).toEqual([]);

    // 문턱 아래로 늦은 것은 적지 않는다.
    monotonic += MAIN_STALL_PROBE_MS + MAIN_STALL_LOG_MS - 1;
    vi.advanceTimersByTime(MAIN_STALL_PROBE_MS);
    expect(lines).toEqual([]);

    // §9 「시작 화면」 — 스플래시만 떠 있던 구간의 멈춤은 splash+ 로 적힌다.
    markSplashShown();
    monotonic += MAIN_STALL_PROBE_MS + 600;
    vi.advanceTimersByTime(MAIN_STALL_PROBE_MS);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/main-thread stall 600ms \(splash\+\d+ms, uptime \d+ms\) heapMB=\d+\n$/);
    lines.length = 0;

    markMainWindowShown();
    // 메인 스레드가 0.9초 막힌 것과 같다 — 시계는 그만큼 늦게 한 번 깬다.
    monotonic += MAIN_STALL_PROBE_MS + 900;
    vi.advanceTimersByTime(MAIN_STALL_PROBE_MS);
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(/main-thread stall 900ms \(window\+\d+ms, uptime \d+ms\) heapMB=\d+\n$/);
    now.mockRestore();
  });

  it('두 번 걸어도 시계는 하나다', () => {
    const spy = vi.spyOn(globalThis, 'setInterval');
    startMainStallLog(() => {});
    startMainStallLog(() => {});
    expect(spy).toHaveBeenCalledOnce();
    spy.mockRestore();
  });
});

// §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 오래 켠 탓인지 세션이 많은 탓인지를 줄만으로 가른다.
describe('원인 칸', () => {
  const at = Date.UTC(2026, 9, 12, 9, 0, 1, 500);
  /** 원인 칸이 붙기 전부터 쓰던 앞모양. */
  const LEGACY_PREFIX = /^\[([^\]]+)\] main-thread stall (\d+)ms \(([^,]+), uptime (\d+)ms\)/;

  it('그 사이 돈 일 · 힙 · 지금 상태를 `)` 뒤에 덧붙인다', () => {
    const line = formatStallLine({
      at, stallMs: 2400, uptimeMs: 9000, windowShownAt: at - 5000,
      tasks: 'snapshot 412ms×3, api:POST /api/hook-event 180ms×42, checkpoint 120ms×1',
      heapMB: 812.4,
      context: { projects: 9, sessions: 4, hookQueue: 12 },
    });
    expect(line).toBe('[2026-10-12T08:59:59.100Z] main-thread stall 2400ms (window+2600ms, uptime 9000ms) '
      + 'tasks=[snapshot 412ms×3, api:POST /api/hook-event 180ms×42, checkpoint 120ms×1] heapMB=812 projects=9 sessions=4 hookQueue=12\n');
  });

  it('앞모양은 그대로다 — 원인 칸을 모르는 도구도 같은 값을 읽는다', () => {
    const base = { at, stallMs: 700, uptimeMs: 5000, windowShownAt: at - 3000 };
    const plain = LEGACY_PREFIX.exec(formatStallLine(base));
    const withCause = LEGACY_PREFIX.exec(formatStallLine({ ...base, tasks: 'sweep 600ms×1', heapMB: 300, context: { projects: 2 } }));
    expect(plain).not.toBeNull();
    expect(withCause?.slice(1)).toEqual(plain?.slice(1));
  });

  it('배선 전이면 tasks 칸이 없고, 배선 뒤 계측된 일이 없었으면 빈 칸으로 남는다', () => {
    const base = { at, stallMs: 300, uptimeMs: 1000, windowShownAt: null };
    expect(formatStallLine(base)).not.toContain('tasks=');
    expect(formatStallLine({ ...base, tasks: '' })).toBe('[2026-10-12T09:00:01.200Z] main-thread stall 300ms (before-window, uptime 1000ms) tasks=[]\n');
  });

  it('한 줄을 지킨다 — 줄바꿈·빈칸·이상한 이름은 접고, 앞의 두 칸 이름은 덮어쓰지 못한다', () => {
    const line = formatStallLine({
      at, stallMs: 300, uptimeMs: 1000, windowShownAt: null,
      tasks: 'a 1ms×1,\r\nb 2ms×1',
      context: { 'open projects': 'two words', tasks: 5, heapMB: 1, load: 0.456 },
    });
    expect(line).toBe('[2026-10-12T09:00:01.200Z] main-thread stall 300ms (before-window, uptime 1000ms) '
      + 'tasks=[a 1ms×1, b 2ms×1] open_projects=two_words load=0.5\n');
    const many = Object.fromEntries(Array.from({ length: 40 }, (_, i) => [`k${i}`, i]));
    expect(formatStallLine({ at, stallMs: 300, uptimeMs: 1000, windowShownAt: null, context: many }).match(/ k\d+=/g)).toHaveLength(12);
  });

  it('원인은 직전 틱부터 이번 틱까지(같은 performance.now 시계)로 묻고, 줄을 쓸 때만 잰다', () => {
    const windows: Array<[number, number]> = [];
    const contextCalls = vi.fn(() => ({ projects: 9, sessions: 4, hookQueue: 12 }));
    setStallAttribution({
      tasksBetween: (t0, t1) => { windows.push([t0, t1]); return 'snapshot 600ms×1'; },
      context: contextCalls,
    });
    const memory = vi.spyOn(process, 'memoryUsage');
    const probe = manualProbe(1000);
    probe.tick(0);
    probe.tick(MAIN_STALL_LOG_MS - 1);
    expect(probe.lines).toEqual([]);
    expect(windows).toEqual([]);
    expect(contextCalls).not.toHaveBeenCalled();
    expect(memory).not.toHaveBeenCalled();

    probe.tick(700);
    const t0 = 1000 + MAIN_STALL_PROBE_MS * 2 + MAIN_STALL_LOG_MS - 1;
    expect(windows).toEqual([[t0, t0 + MAIN_STALL_PROBE_MS + 700]]);
    expect(probe.lines).toHaveLength(1);
    expect(probe.lines[0]).toMatch(/main-thread stall 700ms \(before-window, uptime \d+ms\) tasks=\[snapshot 600ms×1\] heapMB=\d+ projects=9 sessions=4 hookQueue=12\n$/);
    expect(memory).toHaveBeenCalledOnce();
  });

  it('대 주는 쪽이 던져도 멈춤 줄은 남는다 — 그 칸만 빠지고 시계는 계속 돈다', () => {
    setStallAttribution({
      tasksBetween: () => { throw new Error('ring unavailable'); },
      context: () => { throw new Error('graph manager unavailable'); },
    });
    const probe = manualProbe();
    probe.tick(500);
    expect(probe.lines).toHaveLength(1);
    expect(probe.lines[0]).toMatch(/main-thread stall 500ms \(before-window, uptime \d+ms\) heapMB=\d+\n$/);

    // 값을 읽는 순간 던지는 상태도 줄을 막지 못한다.
    setStallAttribution({ tasksBetween: () => 'sweep 250ms×1', context: () => ({ projects: 2, get sessions(): number { throw new Error('session table busy'); } }) });
    probe.tick(300);
    expect(probe.lines).toHaveLength(2);
    expect(probe.lines[1]).toMatch(/main-thread stall 300ms \(before-window, uptime \d+ms\) tasks=\[sweep 250ms×1\] heapMB=\d+\n$/);

    setStallAttribution(null);
    probe.tick(250);
    expect(probe.lines[2]).toMatch(/main-thread stall 250ms \(before-window, uptime \d+ms\) heapMB=\d+\n$/);
  });
});

describe('긴 멈춤 프로파일', () => {
  it(`${MAIN_STALL_PROFILE_MS}ms 넘게 멈춘 줄만 프로파일을 청한다 — 간격·동시 제한은 프로파일러 몫`, async () => {
    const probe = manualProbe();
    probe.tick(MAIN_STALL_PROFILE_MS - 1);
    await vi.dynamicImportSettled();
    expect(probe.lines).toHaveLength(1);
    expect(startStallProfile).not.toHaveBeenCalled();

    probe.tick(MAIN_STALL_PROFILE_MS);
    await vi.waitFor(() => expect(startStallProfile).toHaveBeenCalledOnce());
    expect(probe.lines).toHaveLength(2);

    probe.tick(MAIN_STALL_PROFILE_MS + 5000);
    await vi.waitFor(() => expect(startStallProfile).toHaveBeenCalledTimes(2));
  });
});

describe('desktop main 배선', () => {
  const main = readFileSync(new URL('./index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const bootstrap = readFileSync(new URL('./bootstrap.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  // §3.7 · §9 「시작 화면(스플래시)」 — 시계는 이제 시작 진입점이 건다. 본체(서버 코어 전부)는 그 뒤에 `import('./index')`
  //   로 읽히므로 본체 읽기·서버 기동의 동기 구간이 전부 시계 안에 든다(종전보다 앞에서 잰다).
  it('본체를 읽기 전에(그래서 백엔드를 띄우기 전에) 시계를 건다 — 부팅의 동기 구간도 한 줄로 남게', () => {
    const start = bootstrap.indexOf('startMainStallLog();');
    expect(start, '시계를 거는 자리가 없다').toBeGreaterThan(-1);
    expect(start).toBeLessThan(bootstrap.indexOf("await import('./index')"));
    expect(main, '본체가 시계를 다시 건다').not.toContain('startMainStallLog(');
  });

  it('스플래시가 보인 순간을 기준점으로 찍는다', () => {
    const at = bootstrap.indexOf('if (splash) {');
    expect(at).toBeGreaterThan(-1);
    expect(bootstrap.slice(at, bootstrap.indexOf('}', at))).toContain('markSplashShown();');
  });

  it('본체 창이 처음 보일 때 멈춤 기록의 기준점을 찍고, 줄에 선 시작 확인을 푼다', () => {
    const at = main.indexOf("mainWindow.once('show', () => {");
    expect(at, '첫 show 배선이 없다').toBeGreaterThan(-1);
    const body = main.slice(at, main.indexOf('});', at));
    expect(body).toContain('markMainWindowShown();');
    expect(body).toContain('releaseStartupJobs();');
  });
});
