import { EventEmitter } from 'node:events';
import type { ChildProcess } from 'node:child_process';
import { describe, expect, it } from 'vitest';

import type { ProcessRow } from './processDescendants.js';
import { trackPlayLaunch, type PlayLaunch } from './playProcess.js';

/** §5.14 — 끌 대상이 우리가 낳은 나무로만 좁혀지는가. 세 OS 를 가짜 프로세스 표로 돌린다(실제 프로세스는 건드리지 않는다). */
const SHELL = 100;

interface World {
  launch: PlayLaunch;
  /** 셸이 끝난 것으로 만든다. */
  exitShell: () => void;
  rows: ProcessRow[] | null;
  /** 살아 있는 번호(음수 = 그룹). */
  live: Set<number>;
  terminated: number;
  treeKilled: number[];
}

function makeWorld(platform: NodeJS.Platform, rows: ProcessRow[] | null = []): World {
  const child = Object.assign(new EventEmitter(), {
    pid: SHELL as number | undefined,
    exitCode: null as number | null,
    signalCode: null as NodeJS.Signals | null,
  });
  const world = { rows, live: new Set<number>(), terminated: 0, treeKilled: [] as number[] } as World;
  world.launch = trackPlayLaunch(child as unknown as ChildProcess, {
    platform,
    processes: async () => world.rows,
    exists: (pid) => world.live.has(pid),
    killTree: (pid) => { world.treeKilled.push(pid); },
    terminate: () => { world.terminated += 1; },
  });
  world.exitShell = () => {
    child.exitCode = 0;
    child.emit('exit', 0, null);
  };
  return world;
}

const row = (pid: number, ppid: number, command = `cmd-${pid}`): ProcessRow => ({ pid, ppid, command });

describe.each(['win32', 'darwin', 'linux'] as const)('셸이 살아 있을 때 — %s', (platform) => {
  it('그 셸의 나무만 끝낸다', async () => {
    const w = makeWorld(platform);
    expect(await w.launch.alive()).toBe(true);
    await w.launch.kill();
    expect(w.terminated).toBe(1);
    expect(w.treeKilled).toEqual([]);
  });

  it('셸이 아무것도 남기지 않고 끝났으면 죽은 것이고, 끄기는 아무 신호도 보내지 않는다', async () => {
    const w = makeWorld(platform, [row(7, 1)]);
    w.exitShell();
    expect(await w.launch.alive()).toBe(false);
    await w.launch.kill();
    expect(w.terminated).toBe(0);
    expect(w.treeKilled).toEqual([]);
  });
});

describe('셸이 먼저 끝나고 서버만 남은 명령 — Windows', () => {
  it('셸이 끝난 순간의 자손을 기억해 그것만 끝낸다', async () => {
    const w = makeWorld('win32', [row(201, SHELL), row(202, 201), row(900, 1, 'user server')]);
    w.live = new Set([201, 202, 900]);
    w.exitShell();
    expect(await w.launch.alive()).toBe(true);
    await w.launch.kill();
    expect(w.treeKilled).toEqual([201, 202]);
  });

  it('그 사이 번호가 남에게 넘어갔으면 건드리지 않는다', async () => {
    const w = makeWorld('win32', [row(201, SHELL)]);
    w.live = new Set([201]);
    w.exitShell();
    await w.launch.alive();
    w.rows = [row(201, 4, 'user server')];
    await w.launch.kill();
    expect(w.treeKilled).toEqual([]);
  });

  it('셸 번호가 벌써 재사용됐거나 목록을 못 읽으면 우리 것이라 하지 않는다', async () => {
    for (const rows of [[row(SHELL, 1), row(201, SHELL)], null]) {
      const w = makeWorld('win32', rows);
      w.live = new Set([SHELL, 201]);
      w.exitShell();
      expect(await w.launch.alive()).toBe(false);
      await w.launch.kill();
      expect(w.treeKilled).toEqual([]);
    }
  });
});

describe.each(['darwin', 'linux'] as const)('셸이 먼저 끝나고 서버만 남은 명령 — %s', (platform) => {
  it('프로세스 그룹이 남아 있으면 그 그룹을 끝낸다', async () => {
    const w = makeWorld(platform);
    w.live = new Set([-SHELL]);
    w.exitShell();
    expect(await w.launch.alive()).toBe(true);
    await w.launch.kill();
    expect(w.terminated).toBe(1);
  });

  it('그룹이 한 번 비면 같은 번호가 다시 나타나도 보내지 않는다', async () => {
    const w = makeWorld(platform);
    w.live = new Set([-SHELL]);
    w.exitShell();
    w.live.clear();
    expect(await w.launch.alive()).toBe(false);
    w.live.add(-SHELL);
    expect(await w.launch.alive()).toBe(false);
    await w.launch.kill();
    expect(w.terminated).toBe(0);
  });
});
