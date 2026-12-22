/**
 * §9 — `scanActiveBackgroundShells` 증분 스캔 = 전량 재스캔 결과(최적화가 결과를 바꾸면 안 된다). 트랜스크립트가 세션당 8~26MB 라
 * 통째 읽기는 누적 537GB·CPU 130~160% 였다(실측 2026-08-15).
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  followActiveBackgroundShells,
  scanActiveBackgroundShells,
  resetBackgroundShellScanCache,
  findBackgroundShellCommand,
  parseMonitorStartResponse,
} from './backgroundShellWatcher.js';

let dir: string;
let fp: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-bgshell-'));
  fp = path.join(dir, 'session.jsonl');
  resetBackgroundShellScanCache();
});

afterEach(() => {
  resetBackgroundShellScanCache();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

/** assistant → tool_use(Bash, run_in_background). */
function bashLine(toolUseId: string, command: string): string {
  return JSON.stringify({
    timestamp: '2026-08-15T00:00:00.000Z',
    message: { content: [{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command, run_in_background: true } }] },
  });
}

/** user → tool_result(하니스가 돌려주는 background 안내 문구). */
function resultLine(toolUseId: string, shellId: string): string {
  const text = `Command running in background with ID: ${shellId}. Output is being written to: ${dir}/${shellId}.output. You will be notified when it completes.`;
  return JSON.stringify({
    timestamp: '2026-08-15T00:00:01.000Z',
    message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text }] },
  });
}

/** assistant → tool_use(KillShell). */
function killLine(shellId: string): string {
  return JSON.stringify({
    timestamp: '2026-08-15T00:00:02.000Z',
    message: { content: [{ type: 'tool_use', id: `k-${shellId}`, name: 'KillShell', input: { shell_id: shellId } }] },
  });
}

function append(lines: string[]): void {
  fs.appendFileSync(fp, lines.join('\n') + '\n', 'utf8');
}

/** 캐시를 버리고 파일을 처음부터 다시 훑은 결과 — 비교 기준(= 종전 전량 재스캔). */
function fullRescan(): ReturnType<typeof scanActiveBackgroundShells> {
  resetBackgroundShellScanCache();
  return scanActiveBackgroundShells(fp);
}

describe('scanActiveBackgroundShells — 증분 == 전량 재스캔', () => {
  it('append 를 나눠 먹여도 전량 재스캔과 같다', () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1')]);
    const first = scanActiveBackgroundShells(fp);
    expect(first.map((s) => s.shellId)).toEqual(['sh1']);

    // 이어서 두 번째 셸이 붙는다 — 증분 경로만 탄다.
    append([bashLine('tu2', 'pnpm start'), resultLine('tu2', 'sh2')]);
    const incremental = scanActiveBackgroundShells(fp);
    expect(incremental.map((s) => s.shellId)).toEqual(['sh1', 'sh2']);
    expect(incremental).toEqual(fullRescan());

    // 첫 셸이 죽는다 — kill 은 누적 상태에 남아 이후 조회에서 계속 걸러져야 한다.
    resetBackgroundShellScanCache();
    scanActiveBackgroundShells(fp); // 캐시 워밍(증분 경로 재현)
    append([killLine('sh1')]);
    const afterKill = scanActiveBackgroundShells(fp);
    expect(afterKill.map((s) => s.shellId)).toEqual(['sh2']);
    expect(afterKill).toEqual(fullRescan());
  });

  it('명령·출력경로·toolUseId 가 전량 재스캔과 동일하다', () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1')]);
    scanActiveBackgroundShells(fp);
    append([bashLine('tu2', 'vite preview'), resultLine('tu2', 'sh2')]);
    const incremental = scanActiveBackgroundShells(fp);

    expect(incremental).toEqual(fullRescan());
    expect(incremental[1]).toMatchObject({
      shellId: 'sh2',
      command: 'vite preview',
      toolUseId: 'tu2',
      outputPath: `${dir}/sh2.output`,
    });
  });

  it('파일이 그대로면 같은 결과를 그대로 돌려준다(디스크 재독 없음)', () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1')]);
    const a = scanActiveBackgroundShells(fp);
    const b = scanActiveBackgroundShells(fp);
    const c = scanActiveBackgroundShells(fp);
    expect(b).toEqual(a);
    expect(c).toEqual(a);
  });

  it('파일이 줄어들면(교체·잘림) 상태를 버리고 처음부터 다시 읽는다', () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1'), bashLine('tu2', 'pnpm start'), resultLine('tu2', 'sh2')]);
    expect(scanActiveBackgroundShells(fp).map((s) => s.shellId)).toEqual(['sh1', 'sh2']);

    // 완전히 다른(더 짧은) 내용으로 교체 — 이어 읽으면 엉뚱한 결과가 나온다.
    fs.writeFileSync(fp, [bashLine('tu9', 'python -m http.server'), resultLine('tu9', 'sh9')].join('\n') + '\n', 'utf8');
    const after = scanActiveBackgroundShells(fp);
    expect(after.map((s) => s.shellId)).toEqual(['sh9']);
    expect(after).toEqual(fullRescan());
  });

  it('개행 없이 끊긴 마지막 줄은 완결된 뒤에 한 번만 반영된다', () => {
    append([bashLine('tu1', 'npm run dev')]);
    // tool_result 줄이 반쪽만 기록된 상태(하니스가 쓰는 도중).
    const half = resultLine('tu1', 'sh1');
    fs.appendFileSync(fp, half.slice(0, Math.floor(half.length / 2)), 'utf8');
    expect(scanActiveBackgroundShells(fp)).toEqual([]); // 반쪽 줄은 먹지 않는다

    // 나머지가 붙어 줄이 완결된다.
    fs.appendFileSync(fp, half.slice(Math.floor(half.length / 2)) + '\n', 'utf8');
    const done = scanActiveBackgroundShells(fp);
    expect(done.map((s) => s.shellId)).toEqual(['sh1']);
    expect(done).toEqual(fullRescan());
  });

  it('없는 파일은 빈 배열', () => {
    expect(scanActiveBackgroundShells(path.join(dir, 'nope.jsonl'))).toEqual([]);
  });
});

// §5.5 #17-9 ⑰ — 120초 타임아웃으로 승격된 셸: tool_use 에 `run_in_background` 깃발이 없다(실측). 깃발로 판정하면 놓쳐 조사(⑭) 후보도 못 되고,
// `sort` 처럼 아무것도 안 찍는 명령은 끝 표식(⑬)도 없어 세션이 몇 시간씩 "실행 중"에 묶인다.

/** assistant → tool_use(Bash) — **깃발 없는 전경 호출**. */
function fgBashLine(toolUseId: string, command: string): string {
  return JSON.stringify({
    timestamp: '2026-09-23T00:00:00.000Z',
    message: { content: [{ type: 'tool_use', id: toolUseId, name: 'Bash', input: { command } }] },
  });
}

/** user → tool_result — 승격 안내문(ID 가 **괄호 안**이고, 경로 뒤에 마침표가 붙는다). */
function promotedResultLine(toolUseId: string, shellId: string, outputPath?: string): string {
  const p = outputPath ?? `${dir}/${shellId}.output`;
  const text = `Command did not complete within its 120s timeout and was moved to the background `
    + `(ID: ${shellId}). Output is being written to: ${p}. You will be notified when it completes.`;
  return JSON.stringify({
    timestamp: '2026-09-23T00:00:01.000Z',
    message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text }] },
  });
}

/** user → tool_result — 그냥 끝난 전경 명령의 평범한 답. */
function plainResultLine(toolUseId: string, text: string): string {
  return JSON.stringify({
    timestamp: '2026-09-23T00:00:01.000Z',
    message: { content: [{ type: 'tool_result', tool_use_id: toolUseId, content: text }] },
  });
}

describe('타임아웃 승격 셸 — 깃발 ❌, 하니스의 답 ⭕ (§5.5 #17-9 ⑰)', () => {
  it('run_in_background 없이 승격된 셸도 잡는다 — 이걸 놓쳐 세션이 영원히 "실행 중"이었다', () => {
    append([fgBashLine('tu1', 'grep -rhoiE pattern . | sort -u'), promotedResultLine('tu1', 'bspe49nqf')]);
    const shells = scanActiveBackgroundShells(fp);
    expect(shells.map((s) => s.shellId)).toEqual(['bspe49nqf']);
    expect(shells[0]).toMatchObject({
      command: 'grep -rhoiE pattern . | sort -u',
      toolUseId: 'tu1',
      outputPath: `${dir}/bspe49nqf.output`,
    });
  });

  it('괄호 안 ID 에 닫는 괄호가 딸려 오지 않는다 — 그 id 로는 어떤 조회도 맞지 않는다', () => {
    append([fgBashLine('tu1', 'sleep 999'), promotedResultLine('tu1', 'bspe49nqf')]);
    const id = scanActiveBackgroundShells(fp)[0]?.shellId;
    expect(id).toBe('bspe49nqf');
    expect(id).not.toContain(')');
  });

  it('출력 파일명에서 id 를 얻는다 — 안내 문구가 또 바뀌어도 이쪽은 안 흔들린다', () => {
    // 윈도에서 실제로 오는 모양: 역슬래시 경로 + 문장 끝 마침표.
    const winPath = 'D:\\work\\.claude\\tasks\\bshx12ab.output';
    append([fgBashLine('tu1', 'sort big.txt'), promotedResultLine('tu1', 'bshx12ab', winPath)]);
    expect(scanActiveBackgroundShells(fp)[0]).toMatchObject({
      shellId: 'bshx12ab',
      outputPath: winPath,
    });
  });

  it('평범하게 끝난 전경 Bash 는 셸이 되지 않는다 — 모든 Bash 를 담되 답으로 가른다', () => {
    append([
      fgBashLine('tu1', 'echo hi'), plainResultLine('tu1', 'hi'),
      fgBashLine('tu2', 'ls'), plainResultLine('tu2', 'a\nb\nc'),
    ]);
    expect(scanActiveBackgroundShells(fp)).toEqual([]);
  });

  it('승격분도 KillShell 로 지워진다 — 사용자가 끊을 수 있어야 한다', () => {
    append([fgBashLine('tu1', 'sleep 999'), promotedResultLine('tu1', 'bspe49nqf')]);
    scanActiveBackgroundShells(fp); // 캐시 워밍(증분 경로 재현)
    append([killLine('bspe49nqf')]);
    const after = scanActiveBackgroundShells(fp);
    expect(after).toEqual([]);
    expect(after).toEqual(fullRescan());
  });

  it('깃발로 띄운 것과 승격된 것이 한 목록에 섞여도 증분 == 전량 재스캔', () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1')]);
    scanActiveBackgroundShells(fp);
    append([fgBashLine('tu2', 'grep -r x .'), promotedResultLine('tu2', 'sh2')]);
    const incremental = scanActiveBackgroundShells(fp);
    expect(incremental.map((s) => s.shellId)).toEqual(['sh1', 'sh2']);
    expect(incremental).toEqual(fullRescan());
  });
});

/**
 * §5.5 #17-9 ⑲(g) — `Monitor` 감시의 명령 원문. 응답 문구가 Bash 와 달라(실측 `Monitor started (task b2g2wii90, …)`)
 * 종전 스캐너는 원문을 못 찾았고, 그 감시는 × · 고아 회수 · ⑭ 조사 어디에서도 프로세스에 닿지 못했다.
 */
describe('Monitor 감시 — 명령 원문은 찾되 포트 감시 목록에는 넣지 않는다', () => {
  const MONITOR_CMD = 'tail -n +1 -F "/c/work/uat.log" 2>/dev/null | grep -E --line-buffered "BUILD SUCCESSFUL|EXIT="';

  function monitorLines(toolUseId: string, taskId: string): string[] {
    return [
      JSON.stringify({
        timestamp: '2026-11-20T00:00:00.000Z',
        message: { content: [{ type: 'tool_use', id: toolUseId, name: 'Monitor', input: { command: MONITOR_CMD, timeout_ms: 1_800_000 } }] },
      }),
      JSON.stringify({
        timestamp: '2026-11-20T00:00:01.000Z',
        message: { content: [{ type: 'tool_result', tool_use_id: toolUseId,
          content: `Monitor started (task ${taskId}, expires in 30m unless the source ends first; you get one notice at expiry). You will be notified on each event.` }] },
      }),
    ];
  }

  it('응답 문구에서 작업 id 를 뽑는다', () => {
    expect(parseMonitorStartResponse('Monitor started (task b2g2wii90, expires in 30m unless the source ends first)')).toBe('b2g2wii90');
    expect(parseMonitorStartResponse('Monitor started for task bq1w2e3r4 — events will arrive as notifications')).toBe('bq1w2e3r4');
    expect(parseMonitorStartResponse('no id here')).toBeNull();
  });

  it('id 로 원문을 돌려준다 — Bash 와 같은 창구다', () => {
    append([...monitorLines('toolu_m1', 'b2g2wii90'), bashLine('toolu_b1', 'npm run dev -- --port 4800'), resultLine('toolu_b1', 'bsh000001')]);
    expect(findBackgroundShellCommand(fp, 'b2g2wii90')).toBe(MONITOR_CMD);
    expect(findBackgroundShellCommand(fp, 'bsh000001')).toBe('npm run dev -- --port 4800');
    expect(findBackgroundShellCommand(fp, 'nope')).toBeUndefined();
  });

  it('포트 감시 목록에는 감시가 들어가지 않는다 — 감시 출력은 서버 로그가 아니다', () => {
    append(monitorLines('toolu_m1', 'b2g2wii90'));
    expect(scanActiveBackgroundShells(fp).map((s) => s.shellId)).toEqual([]);
  });

  it('증분으로 읽어도 전량 재스캔과 같은 답 — 줄이 나뉘어 와도 짝이 맞는다', () => {
    const [use, result] = monitorLines('toolu_m1', 'b2g2wii90');
    append([use!]);
    expect(findBackgroundShellCommand(fp, 'b2g2wii90')).toBeUndefined();
    append([result!]);
    expect(findBackgroundShellCommand(fp, 'b2g2wii90')).toBe(MONITOR_CMD);
    resetBackgroundShellScanCache();
    expect(findBackgroundShellCommand(fp, 'b2g2wii90')).toBe(MONITOR_CMD);
  });
});

describe('followActiveBackgroundShells — 비동기로 따라 읽어도 같은 답', () => {
  /** 조각(256KB) 여러 개에 걸치는 기록. 셸은 앞·중간·끝에 흩어 두고, 한 줄은 조각보다 길다. */
  const long = (): string[] => {
    const filler = (n: number, size: number): string => JSON.stringify({ message: { content: [{ type: 'text', text: `${String(n)} ${'가나다 '.repeat(size)}` }] } });
    const lines = [bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1')];
    for (let i = 0; i < 60; i++) lines.push(filler(i, 1_000));
    lines.push(bashLine('tu2', 'pnpm start'), filler(99, 60_000), resultLine('tu2', 'sh2'));
    for (let i = 0; i < 60; i++) lines.push(filler(i, 1_000));
    lines.push(killLine('sh1'), bashLine('tu3', 'vite'), resultLine('tu3', 'sh3'));
    return lines;
  };

  it('처음부터 끝까지 — 전량 동기 스캔과 같다', async () => {
    append(long());
    const followed = await followActiveBackgroundShells(fp);
    expect(followed.map((s) => s.shellId)).toEqual(['sh2', 'sh3']);
    expect(followed).toEqual(fullRescan());
  });

  it('도는 사이 동기 스캔이 끼어들어도 같은 줄을 두 번 먹지 않는다', async () => {
    append(long());
    const pending = followActiveBackgroundShells(fp);
    await new Promise((resolve) => { setTimeout(resolve, 0); });
    const mid = scanActiveBackgroundShells(fp);
    append([bashLine('tu4', 'node server.js'), resultLine('tu4', 'sh4')]);
    const interleaved = scanActiveBackgroundShells(fp);
    await pending;
    expect(mid.map((s) => s.shellId)).toEqual(['sh2', 'sh3']);
    expect(interleaved.map((s) => s.shellId)).toEqual(['sh2', 'sh3', 'sh4']);
    expect(await followActiveBackgroundShells(fp)).toEqual(interleaved);
    expect(interleaved).toEqual(fullRescan());
  });

  it('반쪽 줄은 온전해진 뒤에 먹고, 붙은 줄만 이어 읽는다', async () => {
    append([bashLine('tu1', 'npm run dev')]);
    const result = resultLine('tu1', 'sh1');
    fs.appendFileSync(fp, result.slice(0, 40));
    expect(await followActiveBackgroundShells(fp)).toEqual([]);
    fs.appendFileSync(fp, `${result.slice(40)}\n`);
    expect((await followActiveBackgroundShells(fp)).map((s) => s.shellId)).toEqual(['sh1']);
  });

  it('잘렸다가 다른 내용으로 다시 자라면 처음부터, 지워지면 빈 목록이다', async () => {
    append([bashLine('tu1', 'npm run dev'), resultLine('tu1', 'sh1'), bashLine('tu2', 'pnpm start'), resultLine('tu2', 'sh2')]);
    expect((await followActiveBackgroundShells(fp)).map((s) => s.shellId)).toEqual(['sh1', 'sh2']);
    fs.writeFileSync(fp, `${bashLine('tu9', 'vite')}\n${resultLine('tu9', 'sh9')}\n`);
    expect((await followActiveBackgroundShells(fp)).map((s) => s.shellId)).toEqual(['sh9']);
    fs.rmSync(fp);
    expect(await followActiveBackgroundShells(fp)).toEqual([]);
    append([bashLine('tu5', 'vite'), resultLine('tu5', 'sh5')]);
    expect((await followActiveBackgroundShells(fp)).map((s) => s.shellId)).toEqual(['sh5']);
  });
});
