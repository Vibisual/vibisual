/**
 * 워크트리 프로젝트는 처음부터 자기 루트 노드를 갖지 않는다(부모 쪽은 그대로) — 만들면 `migrateWorktreeProjects()` 가 10초마다 지우는 왕복으로
 * §3.2.1-3 통째-0 가드 경고가 무한히 쌓인다.
 */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { ProjectGraph } from './projectGraph.js';
import { invalidateWorktreeLiveness } from './worktreeLiveness.js';

let parentRoot: string;
let parentName: string;

const WT_NAME = 'wt-alpha';

beforeEach(() => {
  // native 만 Windows 8.3 짧은 이름(RUNNER~1)을 펴 git 이 돌려주는 긴 경로와 같아진다.
  parentRoot = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-wtroot-')));
  parentName = path.basename(parentRoot);
  // 살아있는 워크트리 = `.git` 이 있는 `<parent>/.claude/worktrees/<이름>`.
  const wt = path.join(parentRoot, '.claude', 'worktrees', WT_NAME);
  fs.mkdirSync(wt, { recursive: true });
  fs.writeFileSync(path.join(wt, '.git'), `gitdir: ${parentRoot}/.git/worktrees/${WT_NAME}\n`, 'utf8');
  invalidateWorktreeLiveness();
});

afterEach(() => {
  try { fs.rmSync(parentRoot, { recursive: true, force: true }); } catch { /* best effort */ }
  invalidateWorktreeLiveness();
});

/** 부모를 등록하면 `discoverWorktrees` 가 `.claude/worktrees/*` 를 훑어 워크트리까지 함께 등록한다. */
function makeGraph(): ProjectGraph {
  const graph = new ProjectGraph();
  graph.registerProject(parentRoot);
  return graph;
}

it('exposes the Git root for a nested project and derives it for older checkpoints', () => {
  execFileSync('git', ['init', '-q', parentRoot], { windowsHide: true });
  const nested = path.join(parentRoot, 'packages', 'editor');
  fs.mkdirSync(nested, { recursive: true });
  const graph = new ProjectGraph();
  const info = graph.registerProject(nested);
  const expected = { path: nested.replace(/\\/g, '/'), repositoryRoot: parentRoot.replace(/\\/g, '/') };
  expect(info).toMatchObject(expected);
  expect(graph.getSnapshot().projects[info.name]).toMatchObject(expected);

  execFileSync('git', ['-C', parentRoot, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', '-c', 'commit.gpgSign=false', 'commit', '--allow-empty', '-qm', 'Base'], { windowsHide: true });
  const linked = path.join(parentRoot, 'linked');
  execFileSync('git', ['-C', parentRoot, 'worktree', 'add', '-q', '--detach', linked], { windowsHide: true });
  const legacy = graph.toProjectCheckpoint(info.name);
  delete legacy.project.repositoryRoot;
  for (const project of Object.values(legacy.graph.projects)) delete project.repositoryRoot;
  for (const checkout of [parentRoot, linked]) {
    // A different project folder has not been through the process-wide Git cache.
    const coldPath = path.join(checkout, 'restored', 'editor').replace(/\\/g, '/');
    fs.mkdirSync(coldPath, { recursive: true });
    legacy.project.path = coldPath;
    for (const project of Object.values(legacy.graph.projects)) project.path = coldPath;
    for (const restore of ['restoreFromCheckpoint', 'mergeFromCheckpoint'] as const) {
      const restored = new ProjectGraph();
      restored[restore](legacy);
      expect(restored.getSnapshot().projects[info.name]).toMatchObject({
        path: coldPath, repositoryRoot: checkout.replace(/\\/g, '/'),
      });
    }
  }
});

function nodeKeys(graph: ProjectGraph, projectName: string): string[] {
  return Object.keys(graph.toProjectCheckpoint(projectName).graph.nodes);
}

function bubbleTypes(graph: ProjectGraph, projectName: string): string[] {
  return Object.values(graph.toProjectCheckpoint(projectName).graph.nodes).map((n) => n.bubbleType);
}

describe('워크트리 프로젝트에는 루트 노드를 만들지 않는다', () => {
  it('등록 직후부터 워크트리 소유 노드가 하나도 없다', () => {
    const graph = makeGraph();

    expect(nodeKeys(graph, WT_NAME)).toEqual([]);
  });

  it('워크트리의 화면 표현은 부모 캔버스의 워크트리 버블이다', () => {
    const graph = makeGraph();

    expect(bubbleTypes(graph, parentName)).toContain('worktree');
    expect(nodeKeys(graph, parentName)).toContain(`__root__:${parentName}`);
  });

  it('주기 스윕을 돌려도 그대로다 — 만들었다 지우는 왕복이 없다', () => {
    const graph = makeGraph();
    const before = nodeKeys(graph, parentName).sort();

    graph.scanAllProjects();
    graph.scanAllProjects();

    expect(nodeKeys(graph, WT_NAME)).toEqual([]);
    expect(nodeKeys(graph, parentName).sort()).toEqual(before);
  });

  it('워크트리를 직접 등록해도(훅이 워크트리 cwd 로 들어오는 경로) 루트 노드가 생기지 않는다', () => {
    const graph = makeGraph();

    graph.registerProject(path.join(parentRoot, '.claude', 'worktrees', WT_NAME));

    expect(nodeKeys(graph, WT_NAME)).toEqual([]);
  });
});

describe('체크포인트 복원에서도 워크트리 루트 노드가 되살아나지 않는다', () => {
  it('부모 체크포인트를 복원해도 워크트리는 빈 채로 남는다 (경고 무한 반복의 발화점)', () => {
    const graph = makeGraph();
    const cp = graph.toProjectCheckpoint(parentName);
    // 부모 체크포인트에는 자식 워크트리의 ProjectInfo 까지 실린다 — 복원 시 이 목록을 훑으며
    // "모든 등록 프로젝트에 루트 노드 보장" 이 워크트리 루트 노드를 만들던 자리다.
    expect(Object.values(cp.graph.projects).some((p) => p.parentProjectPath)).toBe(true);

    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(cp);

    expect(nodeKeys(restored, WT_NAME)).toEqual([]);
    expect(nodeKeys(restored, parentName)).toContain(`__root__:${parentName}`);
  });

  it('다중 프로젝트 병합 경로(mergeFromCheckpoint)도 같다', () => {
    const graph = makeGraph();
    const cp = graph.toProjectCheckpoint(parentName);

    const other = new ProjectGraph();
    other.registerProject(path.join(os.tmpdir(), 'vibi-wtroot-other'));
    other.mergeFromCheckpoint(cp);

    expect(nodeKeys(other, WT_NAME)).toEqual([]);
  });
});

describe('일반 프로젝트는 종전대로 루트 노드를 갖는다', () => {
  it('부모(비워크트리) 프로젝트의 루트 노드는 그대로 생성된다', () => {
    const graph = makeGraph();

    expect(nodeKeys(graph, parentName)).toContain(`__root__:${parentName}`);
  });
});
