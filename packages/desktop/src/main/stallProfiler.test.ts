/**
 * §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 긴 멈춤 뒤 CPU 프로파일(30분에 한 번 · 동시에 하나 · 최근 3개).
 * 간격·개수·파일 이름은 순수 함수로, 흐름(종료 · 실패 삼킴 · 재시작을 넘는 간격)은 가짜 세션으로, 실제 inspector 로 파일이 나오는지까지 본다.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';

// 기본 폴더는 Electron userData 다 — 시험은 임시 폴더를 넣으므로 불리면 안 된다.
vi.mock('electron', () => ({ app: { getPath: (): string => { throw new Error('electron is not available in unit tests'); } } }));

import {
  __resetStallProfilerForTest,
  __setStallProfilerDepsForTest,
  newestStallProfileAt,
  type ProfilerSession,
  shouldStartStallProfile,
  shutdownStallProfiler,
  STALL_PROFILE_DURATION_MS,
  STALL_PROFILE_KEEP,
  STALL_PROFILE_MIN_GAP_MS,
  stallProfileFileName,
  stallProfileGapElapsed,
  stallProfileTime,
  staleStallProfiles,
  startStallProfile,
} from './stallProfiler';

const MIN = 60_000;

describe('간격 · 동시에 하나', () => {
  it('처음이면 바로, 30분 안이면 막고, 30분이 차면 다시', () => {
    expect(STALL_PROFILE_MIN_GAP_MS).toBe(30 * MIN);
    expect(shouldStartStallProfile(false, null, 5)).toBe(true);
    expect(shouldStartStallProfile(false, 1000, 1000 + 30 * MIN - 1)).toBe(false);
    expect(shouldStartStallProfile(false, 1000, 1000 + 30 * MIN)).toBe(true);
  });

  it('재는 중이면 간격이 차도 새로 재지 않는다', () => {
    expect(shouldStartStallProfile(true, null, 0)).toBe(false);
    expect(shouldStartStallProfile(true, 0, 60 * MIN)).toBe(false);
  });

  it('지난 시각이 지금보다 뒤면(벽시계가 뒤로 갔다) 막지 않는다 — 영영 못 재지 않게', () => {
    expect(stallProfileGapElapsed(10 * MIN, 5 * MIN)).toBe(true);
  });

  it('멈춘 뒤 이어서 재는 길이는 20초', () => {
    expect(STALL_PROFILE_DURATION_MS).toBe(20_000);
  });
});

describe('파일 이름 · 남길 개수', () => {
  const at = Date.UTC(2026, 11, 8, 14, 3, 9, 456);

  it('이름에 콜론이 없고(Windows), 이름에서 시각을 초까지 되읽는다', () => {
    const name = stallProfileFileName(at);
    expect(name).toBe('main-stall-2026-12-08T14-03-09Z.cpuprofile');
    expect(name).not.toContain(':');
    expect(stallProfileTime(name)).toBe(Date.UTC(2026, 11, 8, 14, 3, 9));
  });

  it('이 모듈이 쓴 것만 센다 — 멈춤 기록·그 회전본·다른 프로파일은 아니다', () => {
    for (const other of [
      'main-stall.log', 'main-stall.log.1', 'crash.log', 'renderer.cpuprofile', 'main-stall-latest.cpuprofile',
      'main-stall-2026-12-08T14-03-09Z.cpuprofile.tmp', 'main-stall-2026-12-08T14:03:09Z.cpuprofile',
    ]) {
      expect(stallProfileTime(other), other).toBeNull();
    }
  });

  it('새것부터 3개를 남기고 나머지를 지운다 — 다른 파일은 건드리지 않는다', () => {
    const names = [0, 1, 2, 3, 4].map((h) => stallProfileFileName(at + h * 60 * MIN));
    const [h0, h1, h2, h3, h4] = names;
    const listed = [h2, 'main-stall.log', h0, h4, h1, h3].filter((n): n is string => n !== undefined);
    expect(STALL_PROFILE_KEEP).toBe(3);
    expect(staleStallProfiles(listed).sort()).toEqual([h0, h1]);
    expect(staleStallProfiles(names.slice(0, STALL_PROFILE_KEEP))).toEqual([]);
    expect(newestStallProfileAt(listed)).toBe(at - 456 + 4 * 60 * MIN);
    expect(newestStallProfileAt(['main-stall.log'])).toBeNull();
  });
});

interface FakeSession extends ProfilerSession {
  methods: string[];
  disconnected: boolean;
}

function fakeSession(fail: { connect?: boolean; stop?: boolean } = {}): FakeSession {
  const s: FakeSession = {
    methods: [],
    disconnected: false,
    connect: () => {
      if (fail.connect) throw new Error('inspector unavailable');
    },
    post: (method, callback) => {
      s.methods.push(method);
      setImmediate(() => {
        if (method !== 'Profiler.stop') callback(null, {});
        else if (fail.stop) callback(new Error('profiler stopped elsewhere'));
        else callback(null, { profile: { nodes: [{ id: 1 }], startTime: 0, endTime: 1, samples: [1], timeDeltas: [1] } });
      });
    },
    disconnect: () => {
      s.disconnected = true;
    },
  };
  return s;
}

describe('재기', () => {
  let dir: string;
  let mono: number;
  let wall: number;
  let sessions: FakeSession[];
  let failNext: { connect?: boolean; stop?: boolean };
  let warn: MockInstance<typeof console.warn>;

  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'vibisual-stall-profile-'));
    mono = 1000;
    wall = Date.UTC(2026, 11, 8, 14, 0, 0);
    sessions = [];
    failNext = {};
    warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    __setStallProfilerDepsForTest({
      dir: () => dir,
      createSession: () => {
        const s = fakeSession(failNext);
        sessions.push(s);
        return s;
      },
      durationMs: 20,
      now: () => mono,
      wallNow: () => wall,
    });
  });

  afterEach(() => {
    __resetStallProfilerForTest();
    vi.restoreAllMocks();
    rmSync(dir, { recursive: true, force: true });
  });

  const profiles = (): string[] => readdirSync(dir).filter((name) => name.endsWith('.cpuprofile')).sort();
  const later = (ms: number): void => {
    mono += ms;
    wall += ms;
  };

  it('이어지는 구간을 재 파일로 남기고 최근 3개만 둔다 — 재는 동안 또 청해도 하나다', async () => {
    const old = [5, 4, 3].map((h) => stallProfileFileName(wall - h * 60 * MIN));
    for (const name of old) writeFileSync(join(dir, name), '{}');
    writeFileSync(join(dir, 'main-stall.log'), 'line\n');

    const first = startStallProfile();
    expect(first).not.toBeNull();
    expect(startStallProfile()).toBeNull();
    await first;

    const written = stallProfileFileName(wall);
    expect(profiles()).toEqual([old[1], old[2], written]);
    expect(readdirSync(dir)).toContain('main-stall.log');
    expect(sessions).toHaveLength(1);
    expect(sessions[0]?.methods).toEqual(['Profiler.enable', 'Profiler.start', 'Profiler.stop']);
    expect(sessions[0]?.disconnected).toBe(true);
    const profile: unknown = JSON.parse(readFileSync(join(dir, written), 'utf8'));
    expect(profile).toMatchObject({ nodes: [{ id: 1 }], samples: [1] });
    expect(warn).not.toHaveBeenCalled();
  });

  it('30분 안에는 다시 재지 않고, 30분이 차면 다시 잰다', async () => {
    await startStallProfile();
    later(30 * MIN - 1);
    expect(startStallProfile()).toBeNull();
    later(1);
    const again = startStallProfile();
    expect(again).not.toBeNull();
    await again;
    expect(sessions).toHaveLength(2);
    expect(profiles()).toHaveLength(2);
  });

  it('지난 실행이 30분 안에 남긴 프로파일도 간격에 든다 — 재시작으로 새로 재지 않는다', async () => {
    writeFileSync(join(dir, stallProfileFileName(wall - 10 * MIN)), '{}');
    await startStallProfile();
    expect(sessions).toHaveLength(0);
    expect(profiles()).toHaveLength(1);

    // 그 파일로부터 29분 — 디스크를 다시 보지 않고 막는다.
    later(19 * MIN);
    expect(startStallProfile()).toBeNull();
    later(MIN);
    await startStallProfile();
    expect(sessions).toHaveLength(1);
    expect(profiles()).toHaveLength(2);
  });

  it('종료는 재던 것을 쓰지 않고 끊고, 그 뒤로는 재지 않는다', async () => {
    __setStallProfilerDepsForTest({
      dir: () => dir,
      createSession: () => {
        const s = fakeSession();
        sessions.push(s);
        return s;
      },
      durationMs: 60_000,
      now: () => mono,
      wallNow: () => wall,
    });
    const running = startStallProfile();
    await vi.waitFor(() => expect(sessions[0]?.methods).toEqual(['Profiler.enable', 'Profiler.start']));
    shutdownStallProfiler();
    await running;
    expect(sessions[0]?.disconnected).toBe(true);
    expect(sessions[0]?.methods).not.toContain('Profiler.stop');
    expect(profiles()).toEqual([]);
    later(60 * MIN);
    expect(startStallProfile()).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  });

  it('실패는 경고 한 줄로 삼키고 다음 간격에 다시 해 본다', async () => {
    failNext = { connect: true };
    await expect(startStallProfile()).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalledOnce();
    expect(String(warn.mock.calls[0]?.[0])).toContain('stall profile failed');
    expect(sessions[0]?.disconnected).toBe(true);
    expect(profiles()).toEqual([]);

    later(30 * MIN);
    failNext = { stop: true };
    await startStallProfile();
    expect(warn).toHaveBeenCalledTimes(2);
    expect(profiles()).toEqual([]);

    later(30 * MIN);
    failNext = {};
    __setStallProfilerDepsForTest({
      dir: () => { throw new Error('no logs dir'); },
      now: () => mono,
      wallNow: () => wall,
    });
    await startStallProfile();
    expect(warn).toHaveBeenCalledTimes(3);
  });

  it('실제 inspector 로 DevTools 가 여는 프로파일이 나온다', async () => {
    __setStallProfilerDepsForTest({ dir: () => dir, durationMs: 50, now: () => mono, wallNow: () => wall });
    await startStallProfile();
    expect(warn).not.toHaveBeenCalled();
    expect(profiles()).toEqual([stallProfileFileName(wall)]);
    const profile: unknown = JSON.parse(readFileSync(join(dir, stallProfileFileName(wall)), 'utf8'));
    expect(profile).toMatchObject({ nodes: expect.any(Array), samples: expect.any(Array), startTime: expect.any(Number), endTime: expect.any(Number) });
  });
});
