import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GitStatus } from '@vibisual/shared';
import { gitStatusService } from './gitStatusService.js';

/** 쓰는 사람의 전역 git 설정(서명·훅·기본 브랜치)과 훅이 심는 GIT_DIR 이 결과를 바꾸지 않게 이 파일 동안만 갈아 끼운다. */
const ENV_KEYS = ['GIT_CONFIG_GLOBAL', 'GIT_CONFIG_NOSYSTEM', 'GIT_CEILING_DIRECTORIES', 'GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE'] as const;
const savedEnv = new Map<string, string | undefined>();
let root = '';
let repo = '';

function git(cwd: string, ...args: string[]): string {
  return execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
}

function commit(cwd: string, file: string, content: string, ...message: string[]): void {
  fs.writeFileSync(path.join(cwd, file), content);
  git(cwd, 'add', '--', file);
  git(cwd, 'commit', '-q', ...message.flatMap((part) => ['-m', part]));
}

function asRepo(status: GitStatus): Extract<GitStatus, { case: 'repo' }> {
  if (status.case !== 'repo') throw new Error(`expected repo, got ${status.case}`);
  return status;
}

beforeAll(() => {
  for (const key of ENV_KEYS) { savedEnv.set(key, process.env[key]); delete process.env[key]; }
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vib-git-status-')));
  const config = path.join(root, 'gitconfig');
  fs.writeFileSync(config, '[user]\n\tname = Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
  process.env.GIT_CONFIG_GLOBAL = config;
  process.env.GIT_CONFIG_NOSYSTEM = '1';
  process.env.GIT_CEILING_DIRECTORIES = root;
  repo = path.join(root, 'repo');
  fs.mkdirSync(repo);
  git(repo, 'init', '-q');
  commit(repo, 'a.txt', 'one\n', 'first');
  commit(repo, 'b.txt', 'one\n', 'second: 한글 제목', 'body line\n\nCo-Authored-By: Claude <noreply@example.invalid>');
});

afterAll(() => {
  for (const [key, value] of savedEnv) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

beforeEach(() => {
  gitStatusService.setChangeListener(() => undefined);
  for (const name of Object.keys(gitStatusService.getDirtyMap())) gitStatusService.forget(name);
  gitStatusService.invalidate('p');
});

describe('gitStatusService — 실제 git 으로 읽는다', () => {
  it('저장소가 아닌 폴더와 없는 폴더는 not-repo', async () => {
    const plain = path.join(root, 'plain');
    fs.mkdirSync(plain, { recursive: true });
    expect((await gitStatusService.getStatus('p', plain, [], true)).case).toBe('not-repo');
    expect((await gitStatusService.getStatus('p', path.join(root, 'missing'), [], true)).case).toBe('not-repo');
    expect(gitStatusService.getDirtyMap()).toEqual({ p: false });
  });

  it('git 이 PATH 에 없으면 no-git', async () => {
    const saved = Object.entries(process.env).filter(([key]) => key.toUpperCase() === 'PATH');
    try {
      for (const [key] of saved) process.env[key] = path.join(root, 'nowhere');
      expect((await gitStatusService.getStatus('p', repo, [], true)).case).toBe('no-git');
    } finally {
      for (const [key, value] of saved) process.env[key] = value;
    }
  });

  it('브랜치·최근 커밋을 읽고, 본문이 여러 줄이어도 커밋 수가 어긋나지 않는다', async () => {
    const status = asRepo(await gitStatusService.getStatus('p', repo, [], true));
    expect(status).toMatchObject({ branch: 'main', ahead: 0, behind: 0, staged: 0, modified: 0, untracked: 0 });
    expect(status.commits?.map((c) => [c.subject, c.coAuthoredByClaude])).toEqual([
      ['second: 한글 제목', true],
      ['first', false],
    ]);
    expect(status.commits?.[0]?.sha).toMatch(/^[0-9a-f]{7}$/);
    expect(status.commits?.[0]?.timestamp).toBeGreaterThan(1_000_000_000_000);
  });

  it('올린 것·고친 것·새 파일을 따로 세고, 한 파일이 둘 다면 양쪽에 센다', async () => {
    const work = path.join(root, 'changes');
    git(root, 'clone', '-q', repo, work);
    fs.writeFileSync(path.join(work, 'a.txt'), 'staged\n');
    git(work, 'add', '--', 'a.txt');
    fs.writeFileSync(path.join(work, 'a.txt'), 'staged then edited\n');
    fs.writeFileSync(path.join(work, 'b.txt'), 'edited\n');
    fs.writeFileSync(path.join(work, 'new.txt'), 'new\n');
    const status = asRepo(await gitStatusService.getStatus('p', work, [], true));
    expect(status).toMatchObject({ staged: 1, modified: 2, untracked: 1 });
    expect(gitStatusService.getDirtyMap()).toEqual({ p: true });
  });

  it('업스트림과 갈라진 수를 센다', async () => {
    const work = path.join(root, 'diverged');
    git(root, 'clone', '-q', repo, work);
    git(work, 'reset', '-q', '--soft', 'HEAD~1');
    git(work, 'commit', '-q', '-m', 'other');
    commit(work, 'c.txt', 'c\n', 'one more');
    expect(asRepo(await gitStatusService.getStatus('p', work, [], true))).toMatchObject({ ahead: 2, behind: 1 });
  });

  it('브랜치 없이 커밋에 서 있으면 짧은 SHA 를 이름으로 쓴다', async () => {
    const work = path.join(root, 'detached');
    git(root, 'clone', '-q', repo, work);
    git(work, 'checkout', '-q', '--detach');
    const short = git(work, 'rev-parse', '--short', 'HEAD').trim();
    expect(asRepo(await gitStatusService.getStatus('p', work, [], true)).branch).toBe(short);
  });

  it('워크트리마다 가지·앞선 수·고친 여부·마지막 활동을 준다', async () => {
    const tree = path.join(root, 'tree');
    git(repo, 'worktree', 'add', '-q', '-b', 'feature', tree);
    commit(tree, 'w.txt', 'w\n', 'in worktree');
    fs.writeFileSync(path.join(tree, 'dirty.txt'), 'x');
    const status = asRepo(await gitStatusService.getStatus('p', repo, [
      { nodeId: 'n1', name: 'tree', absPath: tree },
      { nodeId: 'n2', name: 'gone', absPath: path.join(root, 'gone') },
    ], true));
    expect(status.worktrees?.[0]).toMatchObject({ nodeId: 'n1', branch: 'feature', ahead: 1, behind: 0, dirty: true });
    expect(status.worktrees?.[0]?.lastActivityAt).toBeGreaterThan(0);
    expect(status.worktrees?.[1]).toMatchObject({ nodeId: 'n2', branch: 'unknown', ahead: 0, behind: 0, dirty: false });
  });
});

describe('gitStatusService — 캐시와 알림', () => {
  it('짧은 사이 다시 물으면 같은 답을 주고, 동시에 물으면 한 번만 조회한다', async () => {
    const [a, b] = await Promise.all([gitStatusService.getStatus('p', repo, []), gitStatusService.getStatus('p', repo, [])]);
    expect(b).toBe(a);
    expect(await gitStatusService.getStatus('p', repo, [])).toBe(a);
    gitStatusService.invalidate('p');
    expect(await gitStatusService.getStatus('p', repo, [])).not.toBe(a);
  });

  it('고친 여부가 바뀔 때만 알린다', async () => {
    const work = path.join(root, 'notify');
    git(root, 'clone', '-q', repo, work);
    const changed = vi.fn();
    gitStatusService.setChangeListener(changed);
    await gitStatusService.getStatus('p', work, [], true);
    await gitStatusService.getStatus('p', work, [], true);
    expect(changed).toHaveBeenCalledTimes(1);
    fs.writeFileSync(path.join(work, 'new.txt'), 'x');
    await gitStatusService.getStatus('p', work, [], true);
    expect(changed).toHaveBeenCalledTimes(2);
    gitStatusService.forget('p');
    expect(changed).toHaveBeenCalledTimes(3);
  });

  it('조회가 도는 사이 지운 프로젝트는 되살아나지 않는다', async () => {
    const pending = gitStatusService.getStatus('p', repo, [], true);
    gitStatusService.forget('p');
    await pending;
    expect(gitStatusService.getDirtyMap()).toEqual({});
  });

  it('조회가 도는 사이 무효화하면 옛 답을 캐시에 넣지 않는다', async () => {
    const stale = gitStatusService.getStatus('p', repo, [], true);
    gitStatusService.invalidate('p');
    const old = await stale;
    expect(await gitStatusService.getStatus('p', repo, [])).not.toBe(old);
  });
});
