/** §9 (E) ① — 파일로 읽은 답은 진짜 git 의 답과 같아야 한다(못 정하면 git 에게 넘긴다). */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readGitLocation } from './gitLocation.js';

let root: string;
const at = (...p: string[]): string => path.join(root, ...p);
const slashed = (p: string): string => p.replace(/\\/g, '/');
/** 이 PC 의 전역 설정(서명·훅)이 섞이지 않게 빈 파일을 가리킨다. */
const env = (): NodeJS.ProcessEnv => ({ ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: at('empty.gitconfig') });
const git = (dir: string, ...args: string[]): string => execFileSync(
  'git',
  ['-C', dir, '-c', 'user.name=t', '-c', 'user.email=t@example.com', '-c', 'protocol.file.allow=always', ...args],
  { env: env(), stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true },
).toString();
const init = (dir: string): void => {
  fs.mkdirSync(path.join(dir, 'src', 'deep'), { recursive: true });
  git(dir, 'init', '-q');
  git(dir, 'commit', '-q', '--allow-empty', '-m', 'x');
};

/** 같은 물음에 대한 git 의 답. 실패하면 `null`. */
function asked(dir: string): { toplevel: string; commonDir: string } | null {
  try {
    const [toplevel, commonDir] = git(dir, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir')
      .split('\n').map((s) => s.trim()).filter(Boolean);
    return toplevel && commonDir ? { toplevel, commonDir } : null;
  } catch {
    return null;
  }
}
const read = (dir: string): { toplevel: string; commonDir: string } | null | undefined => {
  const got = readGitLocation(dir);
  return got ? { toplevel: slashed(got.toplevel), commonDir: slashed(got.commonDir) } : got;
};

beforeAll(() => {
  root = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-git-location-')));
  fs.writeFileSync(at('empty.gitconfig'), '');
  init(at('Main'));
  git(at('Main'), 'worktree', 'add', '-q', at('Main', '.claude', 'worktrees', 'inside'));
  git(at('Main'), 'worktree', 'add', '-q', at('Outside'));
  git(at('Main'), 'worktree', 'add', '-q', at('Pruned'));
  fs.rmSync(at('Main', '.git', 'worktrees', 'Pruned'), { recursive: true });
  fs.mkdirSync(at('Outside', 'sub'));
  init(at('PerTree'));
  git(at('PerTree'), 'config', 'extensions.worktreeConfig', 'true');
  git(at('PerTree'), 'worktree', 'add', '-q', at('PerTreeOut'));
  init(at('Lib'));
  git(at('Main'), 'submodule', '--quiet', 'add', at('Lib'), 'libs/lib');
  git(root, 'init', '-q', '--bare', at('Bare.git'));
  fs.mkdirSync(at('Main', 'src', 'hollow', '.git'), { recursive: true });
  fs.mkdirSync(at('Plain', 'x'), { recursive: true });
  fs.symlinkSync(at('Main', 'src'), at('Linked'), process.platform === 'win32' ? 'junction' : 'dir');
});
afterAll(() => { fs.rmSync(root, { recursive: true, force: true }); });

describe('readGitLocation', () => {
  const cases: [string, string[]][] = [
    ['저장소 뿌리', ['Main']],
    ['저장소 안 하위 폴더', ['Main', 'src', 'deep']],
    ['저장소 안 워크트리', ['Main', '.claude', 'worktrees', 'inside']],
    ['저장소 밖 워크트리', ['Outside']],
    ['워크트리의 하위 폴더', ['Outside', 'sub']],
    ['본선에서 지워진 워크트리', ['Pruned']],
    ['bare 저장소', ['Bare.git']],
    ['.git 폴더 안', ['Main', '.git']],
    ['빈 .git 폴더는 건너뛰고 위로 간다', ['Main', 'src', 'hollow']],
    ['저장소가 아닌 폴더', ['Plain', 'x']],
    ['링크로 들어온 폴더', ['Linked', 'deep']],
    ['워크트리별 설정이 켜졌지만 그 파일은 없는 저장소', ['PerTree', 'src']],
    ['그 저장소의 워크트리', ['PerTreeOut']],
    ['없는 폴더', ['Nowhere']],
  ];
  for (const [name, parts] of cases) {
    it(name, () => { expect(read(at(...parts))).toEqual(asked(at(...parts))); });
  }

  it('대소문자를 다르게 적어도 디스크의 표기로 답한다', () => {
    const other = at('MAIN', 'src');
    if (!fs.existsSync(other)) return; // 대소문자를 가리는 파일 시스템
    expect(read(other)).toEqual(asked(other));
  });

  it('워크트리별 설정 파일이 있으면 그 작업 폴더만 git 에게 넘긴다', () => {
    git(at('PerTreeOut'), 'config', '--worktree', 'core.sparseCheckout', 'true');
    expect(readGitLocation(at('PerTreeOut'))).toBeUndefined();
    expect(read(at('PerTree'))).toEqual(asked(at('PerTree')));
  });

  it('작업 폴더 자리를 설정이 정하는 저장소와 탐색을 바꾸는 환경 변수는 git 에게 넘긴다', () => {
    expect(readGitLocation(at('Main', 'libs', 'lib'))).toBeUndefined();
    expect(readGitLocation(at('Main'), { GIT_DIR: at('Lib', '.git') })).toBeUndefined();
    expect(readGitLocation(at('Main'), { GIT_CEILING_DIRECTORIES: root })).toBeUndefined();
  });
});
