import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { DEFAULT_BG_TASK_PROBE_SETTINGS, TASK_CHIP_END_SUBTYPE, TASK_CHIP_START_SUBTYPE } from '@vibisual/shared';

/**
 * §5.5 #17-9 ⑲(e)(g) — 셸 카드의 × 는 장부에서 내리기 **전에** 그 셸의 프로세스를 끊는다(장부만 내리면 상태는 "완료"인데 셸은 계속 돈다).
 * 서브에이전트는 장부만, 명령 원문을 모르면 장부만. Monitor 로 띄운 감시도 같은 창구로 원문을 찾는다. 프로세스 종료는 가짜로 가로챈다.
 */

const killCalls: { pid: number | undefined; command: string }[] = [];
let killResult: number | null = 2;
/** 끊는 동안 일어날 일을 끼워 넣는다 — 그 사이 끝 통지가 먼저 오는 경우를 재현한다. */
let duringKill: (() => void) | null = null;
vi.mock('./processDescendants.js', () => ({
  terminateTaskProcesses: (pid: number | undefined, command: string) => {
    killCalls.push({ pid, command });
    duringKill?.();
    return Promise.resolve(killResult);
  },
}));

const probeCalls: { command: string }[] = [];
vi.mock('./backgroundTaskProbe.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('./backgroundTaskProbe.js')>();
  return {
    ...real,
    runBackgroundTaskProbe: (ev: { command: string }) => {
      probeCalls.push({ command: ev.command });
      return Promise.resolve(null);
    },
  };
});

const { SubAgentManager } = await import('./subAgentManager.js');
const { resetBackgroundTaskOutputCache } = await import('./backgroundTaskOutput.js');
const { resetBackgroundShellScanCache } = await import('./backgroundShellWatcher.js');
const { getSessionJsonlPath } = await import('./sessionDiscovery.js');

const PARENT = 'agent-dismiss-shell';
const SLUG = 'vibisual-dismiss-shell-test';
const SLUG_ROOT = path.join(os.tmpdir(), 'claude', SLUG);
const PROJECT_DIR = path.join(os.tmpdir(), SLUG, 'project');

const BASH_CMD = 'node scripts/long-build.mjs --target release --watch-output build.log';
const MONITOR_CMD = 'tail -n +1 -F "/c/work/Saved/Package/uat.log" 2>/dev/null | grep -E --line-buffered "BUILD SUCCESSFUL|BUILD FAILED|EXIT="';

let m: InstanceType<typeof SubAgentManager>;
let subId: string;
let sessionId: string;
let tasksDir: string;
let jsonlPath: string;

const running = () => m.getRunningSubagentTasks()?.[PARENT] ?? [];
const finished = () => m.getFinishedSubagentTasks()?.[PARENT] ?? [];

/** 트랜스크립트 — 실측 모양 그대로: Bash 는 `ID: …` + 출력 경로, Monitor 는 `Monitor started (task …)`. */
function writeTranscript(): void {
  fs.mkdirSync(path.dirname(jsonlPath), { recursive: true });
  const at = new Date(Date.now() - 60 * 60_000).toISOString();
  const lines = [
    { timestamp: at, message: { content: [{ type: 'tool_use', id: 'toolu_b', name: 'Bash', input: { command: BASH_CMD, run_in_background: true } }] } },
    { timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_b',
      content: `Command running in background with ID: bsh00001. Output is being written to: ${path.join(tasksDir, 'bsh00001.output')}` }] } },
    { timestamp: at, message: { content: [{ type: 'tool_use', id: 'toolu_m', name: 'Monitor', input: { command: MONITOR_CMD, description: 'package build result', timeout_ms: 1_800_000 } }] } },
    { timestamp: at, message: { content: [{ type: 'tool_result', tool_use_id: 'toolu_m',
      content: 'Monitor started (task b2g2wii90, expires in 30m unless the source ends first; you get one notice at expiry). You will be notified on each event.' }] } },
  ];
  fs.writeFileSync(jsonlPath, lines.map((l) => JSON.stringify(l)).join('\n') + '\n', 'utf8');
}

beforeEach(() => {
  killCalls.length = 0;
  probeCalls.length = 0;
  killResult = 2;
  duringKill = null;
  resetBackgroundTaskOutputCache();
  resetBackgroundShellScanCache();

  m = new SubAgentManager();
  m.setProjectResolver(() => ({ id: 'p1', path: PROJECT_DIR, name: 'p1' }));
  m.setBackgroundTaskProbeSettings(DEFAULT_BG_TASK_PROBE_SETTINGS);
  subId = m.create(PARENT).id;
  sessionId = randomUUID();
  m.getSub(subId)!.sessionId = sessionId;
  // 세션은 살아 있다 — 프로세스 소멸 경로가 아니라 사용자의 × 가 내리는 무대다.
  m.markCmdSubActivity(`term:${PARENT}:${subId}`, false);

  tasksDir = path.join(SLUG_ROOT, sessionId, 'tasks');
  fs.mkdirSync(tasksDir, { recursive: true });
  jsonlPath = getSessionJsonlPath(PROJECT_DIR, sessionId);
  writeTranscript();
});

afterEach(() => {
  fs.rmSync(SLUG_ROOT, { recursive: true, force: true });
  fs.rmSync(jsonlPath, { force: true });
  resetBackgroundTaskOutputCache();
  resetBackgroundShellScanCache();
});

describe('⑲(e) × 는 셸 프로세스까지 끊는다', () => {
  it('Bash 셸 — 그 명령으로 끊고 나서 내린다. 끝난 카드에 누가 내렸는지와 끊은 수가 남는다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'bsh00001', description: 'release build' });

    const out = await m.dismissRunningTask(PARENT, 'bsh00001');

    expect(out).toEqual({ dismissed: true, killedProcesses: 2 });
    expect(killCalls.map((c) => c.command)).toEqual([BASH_CMD]);
    expect(running()).toEqual([]);
    expect(finished().find((f) => f.id === 'bsh00001')).toMatchObject({ closedBy: 'user', killedProcesses: 2, origin: 'stream' });
  });

  it('Monitor 감시도 원문을 찾아 끊는다 — 종전에는 원문을 못 찾아 아무것도 끊지 못했다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'b2g2wii90', description: 'package build result' });

    const out = await m.dismissRunningTask(PARENT, 'b2g2wii90');

    expect(out.dismissed).toBe(true);
    expect(killCalls.map((c) => c.command)).toEqual([MONITOR_CMD]);
  });

  it('명령 원문을 모르면 끊지 않고 장부만 내린다 — 끊은 수를 지어내지 않는다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'bunknown1', description: '?' });

    const out = await m.dismissRunningTask(PARENT, 'bunknown1');

    expect(out).toEqual({ dismissed: true, killedProcesses: null });
    expect(killCalls).toEqual([]);
    expect(finished().find((f) => f.id === 'bunknown1')?.killedProcesses).toBeUndefined();
  });

  it('목록을 못 떴으면(모름) 장부만 내리고 프로세스에 대해 말하지 않는다', async () => {
    killResult = null;
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'bsh00001', description: 'release build' });

    const out = await m.dismissRunningTask(PARENT, 'bsh00001');

    expect(out).toEqual({ dismissed: true, killedProcesses: null });
    expect(finished().find((f) => f.id === 'bsh00001')?.killedProcesses).toBeUndefined();
  });

  it('끊는 사이 끝 통지가 먼저 오면 그쪽이 이미 내렸다 — "직접 종료함" 카드를 덧붙이지 않는다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'bsh00001', description: 'release build' });
    duringKill = () => m.noteStreamTaskChip(subId, TASK_CHIP_END_SUBTYPE, { id: 'bsh00001', status: 'completed' });

    const out = await m.dismissRunningTask(PARENT, 'bsh00001');

    expect(out.dismissed).toBe(false);
    expect(running()).toEqual([]);
    expect(finished().some((f) => f.id === 'bsh00001' && f.closedBy === 'user')).toBe(false);
  });

  it('스트림으로 온 모델 자식은 끊지 않는다 — 밖에서 하나만 끊을 공개 수단이 없다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'bsh00001', description: 'child', subagentType: 'general-purpose' });

    const out = await m.dismissRunningTask(PARENT, 'bsh00001');

    expect(out).toEqual({ dismissed: true, killedProcesses: null });
    expect(killCalls).toEqual([]);
  });

  it('훅으로 잡힌 서브에이전트도 장부만 내린다', async () => {
    m.noteSubagentTaskStart(PARENT, 'toolu_task', subId, { description: 'review' });

    const out = await m.dismissRunningTask(PARENT, 'toolu_task');

    expect(out).toEqual({ dismissed: true, killedProcesses: null });
    expect(killCalls).toEqual([]);
  });
});

describe('⑲(g) ⑭ 조사도 Monitor 의 원문을 본다', () => {
  it('표식 없이 오래 조용한 Monitor 감시가 판정 후보가 된다 — 종전에는 「원문을 못 찾아 조사 제외」였다', async () => {
    m.noteStreamTaskChip(subId, TASK_CHIP_START_SUBTYPE, { id: 'b2g2wii90', description: 'package build result' });
    const file = path.join(tasksDir, 'b2g2wii90.output');
    fs.writeFileSync(file, 'AutomationTool exiting with ExitCode=0 (Success)\n', 'utf8');
    const quietAt = new Date(Date.now() - 30 * 60_000);
    fs.utimesSync(file, quietAt, quietAt);

    m.maybeProbeQuietBackgroundTasks();
    for (let i = 0; i < 3; i += 1) await new Promise((r) => { setTimeout(r, 0); });

    expect(probeCalls.map((c) => c.command)).toEqual([MONITOR_CMD]);
  });
});
