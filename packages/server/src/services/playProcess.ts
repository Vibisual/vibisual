/**
 * §5.14 — 플레이 버블이 띄운 프로세스의 손잡이. 끌 대상을 포트로 찾지 않는다 — 같은 포트를 남이 다른 주소로 잡거나
 * 우리 서버가 죽은 뒤 이어 잡을 수 있다. 우리가 낳은 셸의 나무(POSIX 는 프로세스 그룹)만 끝낸다.
 */
import type { ChildProcess } from 'node:child_process';

import { respawn } from './processChecker.js';
import { descendantsOf, listProcesses, type ProcessRow } from './processDescendants.js';
import { killTree, terminateChildTree } from './processTree.js';

export interface PlayLaunch {
  /** 우리가 띄운 것이 아직 하나라도 살아 있나 — 셸, 또는 셸이 먼저 끝나며 남긴 자손. */
  alive(): Promise<boolean>;
  /** 우리가 띄운 것만 끝낸다. 끝날 때까지 기다리지 않는다(`alive` 로 확인한다). */
  kill(): Promise<void>;
}

/** OS 접점 — 시험이 세 OS 를 한 기기에서 돌리고 실제 프로세스를 건드리지 않게 갈아 끼운다. */
export interface PlayLaunchTools {
  platform: NodeJS.Platform;
  processes: () => Promise<ProcessRow[] | null>;
  /** 음수면 그 번호의 프로세스 그룹. */
  exists: (pid: number) => boolean;
  killTree: (pid: number) => void;
  terminate: (child: ChildProcess) => void;
}

/** 목록 조회 상한 — Windows 는 PowerShell 기동이라 바쁜 기기에서 수 초가 걸린다. 넘기면 우리 것인지 모르는 채로 둔다. */
const PROCESS_LOOKUP_TIMEOUT_MS = 15_000;

const SYSTEM_TOOLS: PlayLaunchTools = {
  platform: process.platform,
  processes: () => listProcesses(process.platform, PROCESS_LOOKUP_TIMEOUT_MS),
  exists: (pid) => {
    try { process.kill(pid, 0); return true; } catch { return false; }
  },
  killTree: (pid) => killTree(pid),
  terminate: (child) => terminateChildTree(child),
};

function sameProcess(a: ProcessRow, b: ProcessRow): boolean {
  return a.pid === b.pid && a.ppid === b.ppid && a.command === b.command;
}

/** 방금 띄운 셸을 손잡이로 감싼다. 스폰 직후 같은 틱에 불러야 한다 — 늦으면 `exit` 를 놓친다. */
export function trackPlayLaunch(child: ChildProcess, tools: PlayLaunchTools = SYSTEM_TOOLS): PlayLaunch {
  const root = child.pid;
  if (root === undefined) return { alive: async () => false, kill: async () => undefined };

  const isWin = tools.platform === 'win32';
  const shellAlive = (): boolean => child.exitCode === null && child.signalCode === null;
  let killing = false;
  /** Windows — 셸이 끝난 순간의 자손(`start …` 처럼 서버만 남기고 끝나는 명령). */
  let leftovers: ProcessRow[] = [];
  /** POSIX — 셸이 끝난 뒤에도 그룹이 남았나. 한 번 비면 다시 묻지 않는다(번호가 재사용된다). */
  let groupLeft = false;
  let settling: Promise<void> = Promise.resolve();

  child.once('exit', () => {
    if (!isWin) {
      groupLeft = tools.exists(-root);
      return;
    }
    if (killing) return;
    settling = tools.processes().then((rows) => {
      // 셸 번호가 벌써 재사용됐으면 그 자손은 남의 것이다. 목록을 못 읽었으면 우리 것이라 말하지 않는다.
      if (!rows || rows.some((r) => r.pid === root)) return;
      leftovers = descendantsOf(rows, root);
    });
  });

  return {
    async alive() {
      if (shellAlive()) return true;
      await settling;
      if (isWin) return leftovers.some((r) => tools.exists(r.pid));
      if (groupLeft) groupLeft = tools.exists(-root);
      return groupLeft;
    },
    async kill() {
      killing = true;
      if (shellAlive() || (!isWin && groupLeft)) {
        tools.terminate(child);
        return;
      }
      await settling;
      if (leftovers.length === 0) return;
      // 번호만 믿지 않는다 — 그 사이 죽고 남이 같은 번호를 받았을 수 있다.
      const rows = await tools.processes();
      for (const row of leftovers) {
        if (rows?.some((r) => sameProcess(r, row))) tools.killTree(row.pid);
      }
    },
  };
}

/** 명령을 띄우고 손잡이를 돌려준다. 스폰 자체가 안 되면(폴더 없음 등) null — 사유는 `respawn` 이 로그에 남긴다. */
export function launchPlayCommand(command: string, cwd?: string): PlayLaunch | null {
  const child = respawn(command, cwd);
  return child?.pid === undefined ? null : trackPlayLaunch(child);
}
