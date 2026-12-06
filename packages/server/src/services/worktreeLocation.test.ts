/** 워크트리 자리 판정 — `.claude/worktrees` 밖·하위 폴더 워크트리, 사라진 작업 폴더 이주. 세 OS 경로 규칙을 인자로 시험한다. */
import { describe, it, expect, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { relocateMissingCwd, worktreeRootOf } from './worktreeLocation.js';
import {
  __resetKnownWorktreeRootsForTest,
  invalidateWorktreeLiveness,
  isDeadWorktreeProject,
  isUnderDeadWorktree,
  noteWorktreeRoot,
  worktreeRootOf as livenessRootOf,
} from './worktreeLiveness.js';

const subfolderProject = {
  path: 'C:/repo/.worktrees/q1/.engine',
  parentProjectPath: 'C:/repo',
  repositoryRoot: 'C:/repo/.worktrees/q1',
};

describe('worktreeRootOf', () => {
  it('하위 폴더 프로젝트는 git 뿌리(repositoryRoot)를 돌려준다', () => {
    expect(worktreeRootOf(subfolderProject, 'win32')).toBe('C:/repo/.worktrees/q1');
  });

  it('지워진 뒤 다시 잰 repositoryRoot 가 부모로 떨어지면 버리고 프로젝트 경로를 쓴다 — 부모를 워크트리로 지우지 않게', () => {
    expect(worktreeRootOf({ ...subfolderProject, repositoryRoot: 'C:/repo' }, 'win32')).toBe('C:/repo/.worktrees/q1/.engine');
  });

  it('워크트리가 아니면 null', () => {
    expect(worktreeRootOf({ path: 'C:/repo' }, 'win32')).toBeNull();
  });

  it('linux 는 대소문자가 다른 부모를 같은 경로로 보지 않는다', () => {
    const info = { path: '/srv/u/Repo/wt', parentProjectPath: '/srv/u/repo', repositoryRoot: '/srv/u/Repo' };
    expect(worktreeRootOf(info, 'linux')).toBe('/srv/u/Repo');
    expect(worktreeRootOf(info, 'darwin')).toBe('/srv/u/Repo/wt');
  });
});

describe('relocateMissingCwd', () => {
  const existing = (set: string[]) => (p: string) => set.includes(p);

  it('워크트리 하위 폴더는 부모 저장소의 같은 상대 위치로', () => {
    const next = relocateMissingCwd('C:/repo/.worktrees/q1/.engine', subfolderProject, 'win32', existing(['C:/repo', 'C:/repo/.engine']));
    expect(next).toBe('C:/repo/.engine');
  });

  it('같은 자리가 없으면 부모 뿌리로', () => {
    expect(relocateMissingCwd('C:/repo/.worktrees/q1/.engine', subfolderProject, 'win32', existing(['C:/repo']))).toBe('C:/repo');
  });

  it('부모도 없으면 null — 호출자가 실행을 멈추고 이유를 말한다', () => {
    expect(relocateMissingCwd('C:/repo/.worktrees/q1/.engine', subfolderProject, 'win32', existing([]))).toBeNull();
  });

  it('윈도우는 대소문자·역슬래시가 달라도 같은 워크트리로 본다', () => {
    const next = relocateMissingCwd('c:\\repo\\.worktrees\\Q1\\.engine', subfolderProject, 'win32', existing(['C:/repo', 'C:/repo/.engine']));
    expect(next).toBe('C:/repo/.engine');
  });

  it('일반 프로젝트 안의 사라진 하위 폴더는 프로젝트 뿌리로, 뿌리 자체가 사라졌으면 null', () => {
    const info = { path: '/srv/u/app' };
    expect(relocateMissingCwd('/srv/u/app/gone', info, 'linux', existing(['/srv/u/app']))).toBe('/srv/u/app');
    expect(relocateMissingCwd('/srv/u/app', info, 'linux', existing([]))).toBeNull();
  });

  it('프로젝트 정보가 없으면 null', () => {
    expect(relocateMissingCwd('/x', null, 'linux', () => true)).toBeNull();
  });
});

describe('worktreeLiveness — 패턴 밖 워크트리', () => {
  let tmp = '';
  afterEach(() => {
    __resetKnownWorktreeRootsForTest();
    invalidateWorktreeLiveness();
    if (tmp) fs.rmSync(tmp, { recursive: true, force: true });
    tmp = '';
  });

  it('등록된 뿌리 아래 쓰기는 .git 이 사라지면 죽은 워크트리로 막는다', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-loc-'));
    const root = path.join(tmp, '.worktrees', 'q1');
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(path.join(root, '.git'), 'gitdir: x');
    noteWorktreeRoot(root);
    const saveFile = path.join(root, '.vibisual', 'save', 'sub-streams', 'a.jsonl');
    expect(livenessRootOf(saveFile)).toBe(root.replace(/\\/g, '/'));
    expect(isUnderDeadWorktree(saveFile)).toBe(false);

    fs.rmSync(path.join(root, '.git'));
    invalidateWorktreeLiveness();
    expect(isUnderDeadWorktree(saveFile)).toBe(true);
  });

  it('하위 폴더 프로젝트는 뿌리의 .git 으로 생사를 판정한다', () => {
    tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'wt-loc-'));
    const root = path.join(tmp, '.worktrees', 'q1');
    const sub = path.join(root, '.engine');
    fs.mkdirSync(sub, { recursive: true });
    fs.writeFileSync(path.join(root, '.git'), 'gitdir: x');
    noteWorktreeRoot(root);
    expect(isDeadWorktreeProject({ path: sub, parentProjectPath: tmp })).toBe(false);
  });

  it('등록 안 된 일반 경로는 영향이 없다', () => {
    expect(isUnderDeadWorktree('/srv/u/app/.vibisual/save/checkpoint.json')).toBe(false);
  });
});
