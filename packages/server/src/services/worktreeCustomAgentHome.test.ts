/**
 * §5.7 #26 · §7.10 — 워크트리 하나 = 버블 하나, 커스텀 에이전트는 메인 캔버스에 남는다.
 * ① 워크트리 하위 폴더 cwd 는 뿌리 하나로 접힌다(하위 폴더마다 같은 이름 버블이 섰다가 `.git` 이 없어 ghost 로 지워지던 순환)
 * ② 옛 규칙이 세운 하위 폴더 프로젝트는 스윕이 걷는다 ③ 커스텀은 워크트리 파일을 만져도 이주하지 않는다(훅 에이전트는 종전대로)
 * ④ 예전에 이주한 커스텀은 탭 기록을 복사하고 원래 프로젝트로 돌아온다 — 워크트리에서 만든 커스텀은 그대로.
 * 경로 패턴 밖 워크트리(`<repo>/.worktrees/core`)라 진짜 git 저장소로 시험한다.
 */
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import type { HookEventPayload } from '@vibisual/shared';

vi.mock('node:os', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:os')>();
  const homedir = (): string => process.env.__VIBI_FAKE_HOME__ ?? actual.homedir();
  return { ...actual, homedir, default: { ...actual, homedir } };
});

// 세션 기록 뿌리(`~/.claude/projects`)는 모듈을 읽을 때 정해진다 — 가짜 홈을 먼저 세우고 불러온다(실제 홈의 기록·열린 프로젝트 목록을 건드리지 않는다).
const fakeHome = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-wthome-')));
process.env.__VIBI_FAKE_HOME__ = fakeHome;
const { ProjectGraph } = await import('./projectGraph.js');
const { invalidateWorktreeLiveness } = await import('./worktreeLiveness.js');
const { subAgentManager } = await import('./subAgentManager.js');
type Graph = InstanceType<typeof ProjectGraph>;

let repo: string;
let wt: string;
let deep: string;

function git(cwd: string, ...args: string[]): void {
  execFileSync('git', ['-C', cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', ...args], {
    windowsHide: true, stdio: 'ignore',
  });
}

beforeAll(() => {
  // native 만 Windows 8.3 짧은 이름을 펴 git 이 돌려주는 긴 경로와 같아진다.
  repo = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-wtcustom-')));
  execFileSync('git', ['init', '-q', repo], { windowsHide: true, stdio: 'ignore' });
  git(repo, 'commit', '--allow-empty', '-qm', 'Base');
  wt = path.join(repo, '.worktrees', 'core');
  git(repo, 'worktree', 'add', '-q', '--detach', wt);
  deep = path.join(wt, '.engine', 'rust', 'src');
  fs.mkdirSync(deep, { recursive: true });
});

afterEach(() => {
  invalidateWorktreeLiveness();
});

afterAll(() => {
  delete process.env.__VIBI_FAKE_HOME__;
  for (const dir of [repo, fakeHome]) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 시험과 무관 */ }
  }
});

/** 경로 비교는 구분자·대소문자에 흔들리지 않게 — 그래프 키는 win·mac 에서 소문자로 접힌다. */
function samePath(a: string | null | undefined, b: string): boolean {
  if (!a) return false;
  const norm = (p: string): string => p.replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase();
  return norm(a) === norm(b);
}

function makeGraph(): { graph: Graph; parentName: string } {
  const graph = new ProjectGraph();
  const parent = graph.registerProject(repo);
  return { graph, parentName: parent.name };
}

/** 등록된 워크트리 프로젝트 — 스냅샷 `projects` 에는 탭(부모)만 실리므로 등록부를 직접 본다. */
function worktreeProjectPaths(graph: Graph): string[] {
  return [...internals(graph).projects.values()].filter((p) => p.parentProjectPath).map((p) => p.path);
}

function worktreeBubbles(graph: Graph, parentName: string): { id: string; path: string; bubbleType: string }[] {
  return Object.values(graph.toProjectCheckpoint(parentName).graph.nodes)
    .filter((n) => n.bubbleType === 'worktree' || (n.bubbleType === 'ghost' && n.ghostInfo?.originalBubbleType === 'worktree'));
}

/** 그래프 안쪽 — 옛 규칙이 남긴 상태를 그대로 재현할 때만 쓴다. */
function internals(graph: Graph): {
  sessionCwds: Map<string, string>;
  projects: Map<string, { name: string; path: string; parentProjectPath?: string; worktreeName?: string }>;
  ensureWorktreeNode(parentName: string, worktreeName: string, key: string): void;
} {
  return graph as unknown as ReturnType<typeof internals>;
}

/** `cwdToSlug` 의 첫 변환과 같은 규칙 — 이 cwd 에서 `--resume` 이 찾는 기록 자리. */
function transcriptAt(cwd: string, sessionId: string): string {
  return path.join(fakeHome, '.claude', 'projects', cwd.replace(/[:\\/._]/g, '-'), `${sessionId}.jsonl`);
}

function writeTranscript(cwd: string, sessionId: string): void {
  const file = transcriptAt(cwd, sessionId);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"type":"user","message":{"content":"hello"}}\n', 'utf8');
}

function editEvent(sessionId: string, cwd: string, file: string, extra: Partial<HookEventPayload> = {}): HookEventPayload {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'after', 'utf8');
  return {
    session_id: sessionId,
    hook_event_name: 'PostToolUse',
    tool_name: 'Edit',
    tool_use_id: `toolu-${sessionId}-${path.basename(file)}`,
    tool_input: { file_path: file, old_string: 'before', new_string: 'after' },
    cwd,
    ...extra,
  };
}

let sessionSeq = 0;
function newSessionId(): string {
  sessionSeq += 1;
  return `00000000-0000-4000-8000-${String(sessionSeq).padStart(12, '0')}`;
}

describe('§5.7 #26 워크트리 하나 = 버블 하나', () => {
  it('하위 폴더 cwd 로 등록해도 워크트리 프로젝트·버블은 뿌리 하나다', () => {
    const { graph, parentName } = makeGraph();

    const info = graph.registerProject(deep);
    graph.registerProject(path.join(wt, '.engine'));

    expect(samePath(info.path, wt)).toBe(true);
    const projects = worktreeProjectPaths(graph);
    expect(projects).toHaveLength(1);
    expect(samePath(projects[0], wt)).toBe(true);
    const bubbles = worktreeBubbles(graph, parentName);
    expect(bubbles).toHaveLength(1);
    expect(samePath(bubbles[0]!.path, wt)).toBe(true);
    expect(bubbles[0]!.bubbleType).toBe('worktree');
  });

  it('훅이 하위 폴더 cwd 로 들어와도 뿌리 하나만 선다', () => {
    const { graph, parentName } = makeGraph();

    graph.processHookEvent({ session_id: newSessionId(), hook_event_name: 'PreToolUse', cwd: deep, tool_name: 'Bash', tool_input: { command: 'ls' } });
    graph.processHookEvent({ session_id: newSessionId(), hook_event_name: 'PreToolUse', cwd: path.join(wt, '.engine'), tool_name: 'Bash', tool_input: { command: 'ls' } });

    expect(worktreeProjectPaths(graph)).toHaveLength(1);
    expect(worktreeBubbles(graph, parentName)).toHaveLength(1);
  });

  it('옛 규칙이 세운 하위 폴더 워크트리 프로젝트는 스윕이 걷고 뿌리만 남긴다', () => {
    const { graph, parentName } = makeGraph();
    // 옛 규칙의 흔적 — 하위 폴더가 같은 이름("core") 워크트리 프로젝트·버블로 서 있다.
    const phantomKey = graphKey(deep);
    internals(graph).projects.set(phantomKey, { name: 'src', path: deep.replace(/\\/g, '/'), parentProjectPath: repo.replace(/\\/g, '/'), worktreeName: 'core' });
    internals(graph).ensureWorktreeNode(parentName, 'core', phantomKey);
    expect(worktreeBubbles(graph, parentName)).toHaveLength(1);

    expect(graph.scanAllProjects()).toBe(true);

    const projects = worktreeProjectPaths(graph);
    expect(projects).toHaveLength(1);
    expect(samePath(projects[0], wt)).toBe(true);
    const bubbles = worktreeBubbles(graph, parentName);
    expect(bubbles).toHaveLength(1);
    expect(samePath(bubbles[0]!.path, wt)).toBe(true);
    // 다음 스윕은 할 일이 없다 — 세웠다 지우는 왕복이 없다.
    graph.scanAllProjects();
    expect(worktreeBubbles(graph, parentName)).toHaveLength(1);
  });
});

/** 그래프 키 규칙(`normalize`) — 슬래시로 바꾸고 대소문자를 가리지 않는 파일시스템이면 접는다. */
function graphKey(p: string): string {
  const slashed = p.replace(/\\/g, '/').replace(/\/+$/, '');
  return process.platform === 'win32' || process.platform === 'darwin' ? slashed.toLowerCase() : slashed;
}

describe('§7.10 커스텀 에이전트는 메인 캔버스에 남는다', () => {
  it('워크트리 파일을 고쳐도 이주하지 않고, 파일 경로만으로 워크트리 버블이 서서 그리로 화살표가 간다', () => {
    const { graph, parentName } = makeGraph();
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);

    graph.processHookEvent(editEvent(agent.path, repo, path.join(wt, 'src', 'lib.rs'), { _vibisualOwnerAgentId: agent.id }));
    graph.processHookEvent(editEvent(agent.path, repo, path.join(wt, 'src', 'main.rs'), { _vibisualOwnerAgentId: agent.id }));

    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
    expect(graph.getAgentProjectName(agent.id)).toBe(parentName);
    const bubbles = worktreeBubbles(graph, parentName);
    expect(bubbles).toHaveLength(1);
    expect(samePath(bubbles[0]!.path, wt)).toBe(true);
    const wtId = bubbles[0]!.id;
    const linked = graph.getSnapshot().edges.some((e) =>
      (e.source === agent.id && e.target === wtId) || (e.source === wtId && e.target === agent.id));
    expect(linked).toBe(true);
  });

  it('훅 에이전트는 종전대로 워크트리로 이주한다', () => {
    const { graph } = makeGraph();
    graph.registerProject(wt);
    const sid = newSessionId();
    graph.processHookEvent({
      session_id: sid, hook_event_name: 'PostToolUse', tool_name: 'Read', tool_use_id: `toolu-${sid}-read`,
      tool_input: { file_path: path.join(repo, 'README.md') }, cwd: repo,
    });

    graph.processHookEvent(editEvent(sid, repo, path.join(wt, 'src', 'hook.rs')));

    const agentId = graph.findAgentIdBySession(sid)!;
    expect(samePath(graph.getAgentCwdByAgentId(agentId), wt)).toBe(true);
  });

  it('예전 규칙으로 워크트리 하위 폴더에 이주한 커스텀은 원래 프로젝트로 돌아오고 탭 기록이 따라온다(원본 유지)', () => {
    const { graph, parentName } = makeGraph();
    graph.registerProject(wt);
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);
    const sub = subAgentManager.create(agent.id);
    sub.sessionId = newSessionId();
    internals(graph).sessionCwds.set(agent.path, deep);
    writeTranscript(deep, sub.sessionId);

    expect(graph.scanAllProjects()).toBe(true);

    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
    expect(graph.getAgentProjectName(agent.id)).toBe(parentName);
    expect(fs.existsSync(transcriptAt(repo, sub.sessionId))).toBe(true);
    expect(fs.existsSync(transcriptAt(deep, sub.sessionId))).toBe(true);
  });

  it('탭이 도는 동안은 미루고, 멈추면 돌아온다', () => {
    const { graph, parentName } = makeGraph();
    graph.registerProject(wt);
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);
    const sub = subAgentManager.create(agent.id);
    sub.sessionId = newSessionId();
    sub.status = 'active';
    internals(graph).sessionCwds.set(agent.path, deep);
    writeTranscript(deep, sub.sessionId);

    expect(graph.returnMigratedCustomAgentsHome()).toBe(0);
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), deep)).toBe(true);
    expect(fs.existsSync(transcriptAt(repo, sub.sessionId))).toBe(false);

    sub.status = 'idle';
    expect(graph.returnMigratedCustomAgentsHome(agent.path)).toBe(1);
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
  });

  it('부모에서 돌다 워크트리 뿌리로 이주한 커스텀도 돌아온다 — 탭 기록이 부모 자리에 있다', () => {
    const { graph, parentName } = makeGraph();
    graph.registerProject(wt);
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);
    const sub = subAgentManager.create(agent.id);
    sub.sessionId = newSessionId();
    writeTranscript(repo, sub.sessionId);
    internals(graph).sessionCwds.set(agent.path, wt);

    expect(graph.returnMigratedCustomAgentsHome()).toBe(1);
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
  });

  it('워크트리 안에서 만든 커스텀(Agent Lab 등)은 그대로 워크트리에서 돈다', () => {
    const { graph } = makeGraph();
    const wtInfo = graph.registerProject(wt);
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, wtInfo.name);
    const sub = subAgentManager.create(agent.id);
    sub.sessionId = newSessionId();
    writeTranscript(wt, sub.sessionId);

    expect(graph.returnMigratedCustomAgentsHome()).toBe(0);
    graph.scanAllProjects();
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), wt)).toBe(true);
    expect(graph.getAgentProjectName(agent.id)).toBe(wtInfo.name);
  });

  it('지워진 워크트리의 남은 폴더로 이주했던 커스텀도 원래 프로젝트로 돌아온다', () => {
    const { graph, parentName } = makeGraph();
    const leftover = path.join(repo, '.worktrees', 'gone', '.engine');
    fs.mkdirSync(leftover, { recursive: true });
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);
    internals(graph).sessionCwds.set(agent.path, leftover);

    expect(graph.returnMigratedCustomAgentsHome()).toBe(1);
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
  });

  it('원래 프로젝트 뿌리에 있는 커스텀은 건드리지 않는다', () => {
    const { graph, parentName } = makeGraph();
    const agent = graph.createCustomAgent('', { x: 0, y: 0 }, parentName);

    expect(graph.returnMigratedCustomAgentsHome()).toBe(0);
    expect(samePath(graph.getAgentCwdByAgentId(agent.id), repo)).toBe(true);
  });
});
