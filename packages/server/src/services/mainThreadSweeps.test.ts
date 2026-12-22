/**
 * §9 「일하는 동안의 메인 스레드」 — 에이전트가 일하는 동안 메인 스레드를 잡던 세 탐색. 서버가 창의 메인 스레드에서 돌아(§3.7)
 * 그 멈춤이 곧 제목줄 끌기의 끊김·순간이동이었다. 빠르게 만들면서 잃으면 안 되는 것(새 기록은 제때 잡힌다 · ghost 판정은 같다)을 고정한다.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FILE_EXISTENCE_MISS_THRESHOLD, type HookEventPayload } from '@vibisual/shared';
import { readCodexContext } from './codexContext.js';
import {
  PROJECTS_DIR, __resetSessionCachesForTest, discoverSessions, readContextInfo, scanSessionLiveness, scanSessionLivenessAsync, sessionPathRetryDelayMs,
} from './sessionDiscovery.js';
import { __resetCoworkHomeCacheForTest } from './claudeConfigHomes.js';
import { __resetSessionRecordFilesForTest } from './sessionRecordFiles.js';
import { ProjectGraph } from './projectGraph.js';
import { resetTranscriptWatchForTest, transcriptWatchSettled } from './transcriptWatch.js';

const tokenEvent = (used: number) => JSON.stringify({
  type: 'event_msg', payload: { type: 'token_count', info: {
    last_token_usage: { input_tokens: used, cached_input_tokens: 0, output_tokens: 1, total_tokens: used },
    total_token_usage: { input_tokens: used, cached_input_tokens: 0, output_tokens: 1 },
    model_context_window: 258400,
  } },
});

describe('Codex 롤아웃 색인 — 없는 스레드가 트리를 다시 훑지 않는다', () => {
  let home: string;
  beforeEach(() => {
    home = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-rollout-index-'));
    vi.stubEnv('CODEX_HOME', home);
    vi.spyOn(Date, 'now').mockReturnValue(100_000);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    fs.rmSync(home, { recursive: true, force: true });
  });

  const writeRollout = (day: string[], threadId: string, used: number): void => {
    const dir = path.join(home, 'sessions', ...day);
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, `rollout-2026-10-29T00-00-00-${threadId}.jsonl`), `${tokenEvent(used)}\n`);
  };

  it('가장 최근 날짜 폴더에 새로 생긴 롤아웃은 2초 뒤 다시 물으면 잡힌다', () => {
    writeRollout(['2026', '10', '28'], 'old-thread', 10);
    expect(readCodexContext('old-thread')?.contextUsed).toBe(10);
    expect(readCodexContext('fresh-thread')).toBeNull();

    writeRollout(['2026', '10', '29'], 'fresh-thread', 20);
    vi.mocked(Date.now).mockReturnValue(102_500);
    expect(readCodexContext('fresh-thread')?.contextUsed).toBe(20);
  });

  it('없는 스레드는 트리 전체를 다시 훑지 않는다 — 옛 날짜 폴더에 뒤늦게 생긴 것은 1분 주기 전체 탐색이 잡는다', () => {
    writeRollout(['2026', '10', '28'], 'seed-thread', 10);
    writeRollout(['2026', '10', '29'], 'newest-thread', 11);
    expect(readCodexContext('late-thread')).toBeNull();

    // 최근 날짜 폴더 밖 — 최근 길만 다시 읽는 동안은 보이지 않는다(= 트리 전체를 다시 훑지 않았다).
    writeRollout(['2026', '10', '28'], 'late-thread', 30);
    vi.mocked(Date.now).mockReturnValue(103_000);
    expect(readCodexContext('late-thread')).toBeNull();

    vi.mocked(Date.now).mockReturnValue(161_000);
    expect(readCodexContext('late-thread')?.contextUsed).toBe(30);
  });
});

describe('Claude 기록 탐색 — 거듭 없는 세션은 드물게, 새로 생긴 기록은 바로', () => {
  it('다시 찾는 간격은 두 배씩 늘고 1분 언저리에서 멈춘다 · 세션마다 조금씩 어긋난다', () => {
    const id = 'aaaaaaaa-0000-0000-0000-000000000001';
    const delays = [1, 2, 3, 4, 5, 6, 7, 12].map((n) => sessionPathRetryDelayMs(id, n));
    expect(delays[0]).toBeGreaterThanOrEqual(3000);
    expect(delays[0]).toBeLessThanOrEqual(3750);
    for (let i = 1; i < 6; i++) expect(delays[i]).toBeGreaterThan(delays[i - 1]!);
    expect(delays[6]).toBe(delays[7]);
    expect(delays[7]).toBeGreaterThanOrEqual(60_000);
    expect(delays[7]).toBeLessThanOrEqual(75_000);
    const spread = new Set(['a', 'b', 'c', 'd', 'e', 'f'].map((s) => sessionPathRetryDelayMs(`${s}-session`, 4)));
    expect(spread.size).toBeGreaterThan(1);
  });

  it('놓친 세션이라도 기본 폴더에 기록이 생기면 다음 물음에 바로 잡힌다', () => {
    // Exercise slug punctuation on every OS, including macOS temporary-directory names.
    const cwd = path.join(os.tmpdir(), 'vibisual-main_thread-sweep.test');
    const sid = 'mainsweep-0000-0000-0000-000000000001';
    const file = path.join(os.homedir(), '.claude', 'projects', cwd.replace(/[/\\:._]/g, '-'), `${sid}.jsonl`);
    __resetSessionCachesForTest();
    try {
      expect(readContextInfo(cwd, sid)).toBeNull();
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify({
        type: 'assistant',
        message: { model: 'claude-opus-5', content: [], usage: { input_tokens: 42, output_tokens: 1 } },
      })}\n`);
      expect(readContextInfo(cwd, sid)?.contextUsed).toBe(42);
    } finally {
      __resetSessionCachesForTest();
      fs.rmSync(path.dirname(file), { recursive: true, force: true });
    }
  });
});

describe('세션이 여럿 일하는 동안의 스냅샷 비용 — 답은 그대로, 덜 잰다', () => {
  let root: string;
  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-snapshot-cost-')));
    vi.spyOn(Date, 'now').mockReturnValue(1_000_000);
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
  });

  const hook = (sessionId: string, tool: string, file: string, cwd = root): HookEventPayload => (
    { session_id: sessionId, hook_event_name: 'PostToolUse', tool_name: tool, tool_input: { file_path: file }, cwd } as HookEventPayload
  );

  it('권한 창구의 에이전트 조회는 전체 스냅샷의 첫 일치와 같은 답이다 — 숨긴 프로젝트면 둘 다 없다', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(root).name;
    const file = path.join(root, 'a.ts');
    fs.writeFileSync(file, 'x');
    graph.processHookEvent(hook('sess-lookup', 'Write', file));

    const viaSnapshot = graph.getSnapshot().agents.find((a) => a.path === 'sess-lookup');
    expect(viaSnapshot).toBeDefined();
    const direct = graph.findSnapshotAgent(viaSnapshot!.id);
    expect(direct?.id).toBe(viaSnapshot!.id);
    expect(direct?.label).toBe(viaSnapshot!.label);
    expect(direct?.customCreated).toBe(viaSnapshot!.customCreated);
    expect(graph.findSnapshotAgent('no-such-agent')).toBeNull();

    graph.hideProject(projectName);
    vi.mocked(Date.now).mockReturnValue(1_001_000); // 스냅샷 캐시(200ms) 밖에서 비교한다
    expect(graph.getSnapshot().agents.find((a) => a.id === viaSnapshot!.id)).toBeUndefined();
    expect(graph.findSnapshotAgent(viaSnapshot!.id)).toBeNull();
  });

  it('스냅샷의 세션 문맥은 1초 안에는 다시 묻지 않고, 그 뒤 첫 스냅샷이 뒤에서 읽게 해 새 값이 실린다', async () => {
    const sid = 'snapctx-0000-0000-0000-000000000001';
    const graph = new ProjectGraph();
    graph.registerProject(root);
    const file = path.join(root, 'b.ts');
    fs.writeFileSync(file, 'x');
    const line = (used: number): string => `${JSON.stringify({
      type: 'assistant',
      message: { model: 'claude-opus-5', content: [], usage: { input_tokens: used, output_tokens: 1 } },
    })}\n`;
    const jsonl = path.join(os.homedir(), '.claude', 'projects', root.replace(/[/\\:._]/g, '-'), `${sid}.jsonl`);
    __resetSessionCachesForTest();
    resetTranscriptWatchForTest();
    try {
      fs.mkdirSync(path.dirname(jsonl), { recursive: true });
      fs.writeFileSync(jsonl, line(42));
      graph.processHookEvent(hook(sid, 'Write', file));
      const used = (): number | undefined => graph.getSnapshot().agents.find((a) => a.path === sid)?.contextUsed;
      expect(used()).toBe(42);
      await transcriptWatchSettled();

      fs.appendFileSync(jsonl, line(99));
      vi.mocked(Date.now).mockReturnValue(1_000_500);
      graph.processHookEvent(hook(sid, 'Read', file)); // 그래프가 바뀌어 스냅샷은 새로 짓는다
      await transcriptWatchSettled();
      graph.dropSnapshotCache();
      expect(used()).toBe(42);

      vi.mocked(Date.now).mockReturnValue(1_001_200);
      graph.processHookEvent(hook(sid, 'Read', file));
      expect(used()).toBe(42); // 방송은 기다리지 않는다
      await transcriptWatchSettled();
      graph.dropSnapshotCache();
      expect(used()).toBe(99);
    } finally {
      __resetSessionCachesForTest();
      resetTranscriptWatchForTest();
      fs.rmSync(path.dirname(jsonl), { recursive: true, force: true });
    }
  });

  it('파일 크기 척도는 그래프가 그대로면 앞 값을 쓰고, 파일을 만지면 다시 확인해 알린다', async () => {
    const graph = new ProjectGraph();
    graph.registerProject(root);
    const file = path.join(root, 'size.txt');
    fs.writeFileSync(file, 'x'.repeat(10));
    graph.processHookEvent(hook('sess-size', 'Write', file));
    expect(graph.getFileSizeExtent()).toEqual({ min: 10, max: 10 });

    fs.writeFileSync(file, 'x'.repeat(1000));
    vi.mocked(Date.now).mockReturnValue(1_004_000); // stat TTL(3초)은 지났지만 그래프는 그대로
    expect(graph.getFileSizeExtent().max).toBe(10);

    const changed = vi.fn();
    graph.setOnAsyncChange(changed);
    graph.processHookEvent(hook('sess-size', 'Read', file));
    graph.getFileSizeExtent();
    await graph.fileFactsSettled();
    expect(changed).toHaveBeenCalled();
    expect(graph.getFileSizeExtent().max).toBe(1000);
  });
});

describe('파일 존재 스윕 — 메인 스레드 밖에서 돌아도 ghost 판정은 같다', () => {
  let root: string;
  beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-exist-sweep-'))); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });

  const hook = (file: string): HookEventPayload => (
    { session_id: 'cli-sweep', hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file }, cwd: root } as HookEventPayload
  );
  const nodeType = (graph: ProjectGraph, projectName: string, label: string): string | undefined =>
    Object.values(graph.toProjectCheckpoint(projectName).graph.nodes)
      .find((n) => n.label.toLowerCase() === label.toLowerCase())?.bubbleType;

  it('연속으로 없을 때만 ghost 가 되고, 있는 파일은 그대로다', async () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(root).name;
    const gone = path.join(root, 'gone.ts');
    const kept = path.join(root, 'kept.ts');
    fs.writeFileSync(gone, 'x');
    fs.writeFileSync(kept, 'x');
    graph.processHookEvent(hook(gone));
    graph.processHookEvent(hook(kept));
    fs.rmSync(gone);

    for (let i = 1; i < FILE_EXISTENCE_MISS_THRESHOLD; i++) {
      expect(await graph.checkFileExistence()).toBe(0);
      expect(nodeType(graph, projectName, 'gone.ts')).not.toBe('ghost');
    }
    expect(await graph.checkFileExistence()).toBe(1);
    expect(nodeType(graph, projectName, 'gone.ts')).toBe('ghost');
    expect(nodeType(graph, projectName, 'kept.ts')).toBe('file');
  });
});

describe('세션 스캔 — 한 번 읽은 세션 파일을 모든 프로젝트가 나눠 쓴다', () => {
  let home: string;
  let root: string;
  let sessions: string;
  let transcripts: string[] = [];
  beforeEach(() => {
    transcripts = [];
    home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-scan-home-')));
    for (const [name, dir] of [
      ['USERPROFILE', home], ['HOME', home], ['XDG_CONFIG_HOME', path.join(home, '.config')], ['APPDATA', path.join(home, 'AppData', 'Roaming')],
    ] as const) vi.stubEnv(name, dir);
    root = path.join(home, 'work', 'app');
    sessions = path.join(home, '.claude', 'sessions');
    fs.mkdirSync(path.join(root, '.git'), { recursive: true });
    fs.mkdirSync(sessions, { recursive: true });
    for (const name of ['one', 'two']) {
      const wt = path.join(root, '.claude', 'worktrees', name);
      fs.mkdirSync(wt, { recursive: true });
      fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${root}/.git/worktrees/${name}\n`);
    }
    __resetSessionRecordFilesForTest();
    __resetCoworkHomeCacheForTest();
  });
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllEnvs();
    __resetSessionRecordFilesForTest();
    __resetCoworkHomeCacheForTest();
    for (const file of transcripts) fs.rmSync(path.dirname(file), { recursive: true, force: true });
    fs.rmSync(home, { recursive: true, force: true });
  });

  const openSession = (file: string, sessionId: string, cwd: string, pid = process.pid): void => {
    fs.writeFileSync(path.join(sessions, file), JSON.stringify({ pid, sessionId, cwd, startedAt: 1, entrypoint: 'claude-vscode' }));
  };

  it('비동기로 읽은 한 벌로 훑어도 각 프로젝트가 스스로 읽던 것과 같은 세션을 찾는다', async () => {
    openSession('1.json', 'scan-root', root);
    openSession('2.json', 'scan-wt', path.join(root, '.claude', 'worktrees', 'one'));
    openSession('3.json', 'scan-dead', root, 2 ** 30);
    const liveness = await scanSessionLivenessAsync();
    expect(liveness).toEqual(scanSessionLiveness());
    expect(discoverSessions(root, liveness).map((s) => s.sessionId).sort()).toEqual(['scan-root', 'scan-wt']);
    for (const cwd of [root, path.join(root, '.claude', 'worktrees', 'one'), path.join(root, '.claude', 'worktrees', 'two')]) {
      expect(discoverSessions(cwd, liveness)).toEqual(discoverSessions(cwd));
    }
  });

  it('스캔 중에는 세션 폴더를 다시 읽지 않고, 새 세션은 다음 회차에 버블이 된다', async () => {
    const graph = new ProjectGraph();
    graph.registerProject(root);
    const worktree = path.join(root, '.claude', 'worktrees', 'one');
    openSession('1.json', 'scan-root', root);
    openSession('2.json', 'scan-wt', worktree);
    // 첫 입력이 있어야 버블이 된다. 기록 폴더의 뿌리는 모듈을 읽을 때 정해져 이 시험의 홈을 따르지 않는다.
    transcripts = [[root, 'scan-root'], [worktree, 'scan-wt']].map(([cwd, sid]) => path.join(PROJECTS_DIR, cwd!.replace(/[/\\:._]/g, '-'), `${sid!}.jsonl`));
    for (const file of transcripts) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, `${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text: 'hi' }] } })}\n`);
    }
    const liveness = await scanSessionLivenessAsync();

    const list = vi.spyOn(fs, 'readdirSync');
    expect(graph.scanAllProjects(liveness)).toBe(true);
    expect(list.mock.calls.filter(([dir]) => String(dir).startsWith(sessions))).toEqual([]);
    expect(graph.getSessionIds().sort()).toEqual(['scan-root', 'scan-wt']);

    // 턴 끝의 리뷰 판정이 전량 스냅샷 없이 묻는 값 — 스냅샷의 소속과 같은 답이다.
    const snap = graph.getSnapshot();
    for (const agent of snap.agents) {
      const owner = graph.getProjectByName(snap.agentProjects[agent.id]!);
      expect(graph.isAgentInWorktree(agent.id)).toBe(Boolean(owner?.parentProjectPath));
    }
    expect(snap.agents.filter((a) => graph.isAgentInWorktree(a.id)).map((a) => a.path)).toEqual(['scan-wt']);
    expect(graph.isAgentInWorktree('no-such-agent')).toBe(false);
  });
});

describe('답 없이 끝난 턴의 요약 — 방송마다 다시 읽지 않고, 기록이 자라면 채운다', () => {
  it('기록이 그대로면 다시 열지 않고, 답이 뒤늦게 붙으면 다음 방송에 실린다', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-late-summary-')));
    const sid = 'latesum0-0000-4000-8000-000000000001';
    const jsonl = path.join(os.homedir(), '.claude', 'projects', root.replace(/[/\\:._]/g, '-'), `${sid}.jsonl`);
    __resetSessionCachesForTest();
    resetTranscriptWatchForTest();
    try {
      fs.mkdirSync(path.dirname(jsonl), { recursive: true });
      fs.writeFileSync(jsonl, `${JSON.stringify({ type: 'user', message: { content: 'q' } })}\n`);
      const graph = new ProjectGraph();
      graph.registerProject(root);
      const file = path.join(root, 'a.ts');
      fs.writeFileSync(file, 'x');
      graph.processHookEvent({ session_id: sid, hook_event_name: 'PostToolUse', tool_name: 'Write', tool_input: { file_path: file }, cwd: root } as HookEventPayload);
      graph.setAgentStatus(sid, 'completed');
      const summary = (): string | undefined => {
        graph.dropSnapshotCache();
        return graph.getSnapshot().agents.find((a) => a.path === sid)?.summary;
      };
      expect(summary()).toBeUndefined();
      await graph.fileFactsSettled();
      await transcriptWatchSettled();

      const open = vi.spyOn(fs, 'openSync');
      expect(summary()).toBeUndefined();
      expect(open.mock.calls.filter(([p]) => String(p) === jsonl)).toEqual([]);
      open.mockRestore();
      await graph.fileFactsSettled();

      const changed = vi.fn();
      graph.setOnAsyncChange(changed);
      fs.appendFileSync(jsonl, `${JSON.stringify({ type: 'assistant', message: { content: [{ type: 'text', text: '늦은 답' }] } })}\n`);
      expect(summary()).toBeUndefined(); // 이 방송은 기다리지 않는다 — 확인만 걸어 둔다
      await graph.fileFactsSettled();
      expect(changed).toHaveBeenCalled();
      expect(summary()).toBe('늦은 답');
    } finally {
      __resetSessionCachesForTest();
      resetTranscriptWatchForTest();
      fs.rmSync(path.dirname(jsonl), { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('인터럽트 스윕 — 읽는 사이 다시 일한 세션은 끝내지 않는다', () => {
  it('마지막 줄이 표식인 활성 세션만 알리고, 읽는 사이 새 활동이 온 것은 건너뛴다', async () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-interrupt-')));
    const dir = path.join(os.homedir(), '.claude', 'projects', root.replace(/[/\\:._]/g, '-'));
    const line = (type: string, text: string): string => `${JSON.stringify({ type, message: { content: [{ type: 'text', text }] } })}\n`;
    const stopped = 'stopped0-0000-4000-8000-000000000001';
    const busy = 'busy0000-0000-4000-8000-000000000001';
    __resetSessionCachesForTest();
    resetTranscriptWatchForTest();
    try {
      fs.mkdirSync(dir, { recursive: true });
      const file = path.join(root, 'a.ts');
      fs.writeFileSync(file, 'x');
      const graph = new ProjectGraph();
      graph.registerProject(root);
      const touch = (sid: string): void => {
        graph.processHookEvent({ session_id: sid, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_input: { file_path: file }, cwd: root } as HookEventPayload);
      };
      for (const sid of [stopped, busy]) {
        fs.writeFileSync(path.join(dir, `${sid}.jsonl`), line('assistant', 'a') + (sid === busy ? '' : line('user', '[Request interrupted by user]')));
        touch(sid);
      }
      const found: string[] = [];
      await graph.sweepInterruptedSessions((sid) => { found.push(sid); });
      expect(found).toEqual([stopped]);

      // 읽기가 걸린 동안 새 활동이 왔다 — 방금 읽은 판정은 옛것이다.
      const raced: string[] = [];
      const racing = graph.sweepInterruptedSessions((sid) => { raced.push(sid); });
      const seen = Date.now();
      vi.spyOn(Date, 'now').mockReturnValue(seen + 1_000);
      touch(stopped);
      await racing;
      expect(raced).toEqual([]);
    } finally {
      vi.restoreAllMocks();
      __resetSessionCachesForTest();
      resetTranscriptWatchForTest();
      fs.rmSync(dir, { recursive: true, force: true });
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});
