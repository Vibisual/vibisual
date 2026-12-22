/** 경로 정규화와 프로젝트·저장소·워크트리 자리 판정. */
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { CASE_INSENSITIVE_FS, HOST_PLATFORM, pathKey, samePath } from './pathKey.js';
import { worktreeRootOf } from './worktreeLocation.js';
import type { ProjectInfo } from '@vibisual/shared';
import { readGitLocation } from './gitLocation.js';
import { noteWorktreeRoot } from './worktreeLiveness.js';

/**
 * 노드/프로젝트 Map 키 — 슬래시 통일 + 끝 슬래시 제거 + 그 플랫폼이 실제로 무시할 때만 소문자(정책은 `shared/pathCase.ts`).
 * 무조건 접으면 Linux 에서 `Feature-X`·`feature-x` 두 프로젝트가 한 키로 뭉개져 한쪽이 조용히 덮인다.
 */
export function normalize(filePath: string): string {
  return foldCase(filePath.replace(/\\/g, '/').replace(/\/+$/, ''));
}

/**
 * §5.11 정독 게이트 — 설정 맵의 키는 경로다(표시명은 basename 충돌 때 바뀔 수 있어 손으로 정한 설정을 잃는다).
 * 케이스는 `pathKey` 가 그 플랫폼이 무시할 때만 접는다(linux 에서 접으면 케이스만 다른 두 프로젝트가 설정을 나눠 쓴다).
 */
export function specSettingsKey(projectPath: string): string {
  return pathKey(path.resolve(projectPath));
}

/** 프로젝트 탭 이름 — `path.basename` 이 `''` 인 경로(`'/'`·`'C:/'`)는 경로 자체를 적는다(빈 이름이면 배지만 뜬 탭이 된다 — 실측: mac). */
export function projectDisplayName(cwd: string): string {
  const slashed = cwd.replace(/\\/g, '/');
  return path.basename(slashed) || slashed || cwd;
}

/**
 * 이미 정규화된 상대 경로를 `normalize()` 결과와 맞물리게 접는다.
 * 노드 키를 만드는 자리에서만 쓴다(확장자·검색어 소문자화와 혼동 금지).
 */
export function foldCase(s: string): string {
  return CASE_INSENSITIVE_FS ? s.toLowerCase() : s;
}

/** cwd + 상대경로를 합쳐 `..`/`.` 까지 접는다 — `normalize()` 만 쓰면 `..\\foo` 같은 입력(Grep `..\\TEST\\xxx`)이 가짜 `..` 폴더 버블로 박힌다. */
export function resolveRelative(cwd: string, relPath: string): string {
  const joined = `${cwd}/${relPath}`.replace(/\\/g, '/');
  return foldCase(path.posix.normalize(joined).replace(/\/+$/, ''));
}

/**
 * normalize() 결과가 절대 경로인지(Windows 드라이브 또는 POSIX root). 드라이브 문자는 대소문자를 가리지 않는다 —
 * `normalize()` 가 소문자로 접지 않으므로 소문자만 보면 대소문자 구분 FS 에서 `C:/…` 를 상대경로로 오판한다.
 */
export function isAbsoluteNormalized(normalizedPath: string): boolean {
  return /^[a-zA-Z]:\//.test(normalizedPath) || normalizedPath.startsWith('/');
}

interface GitProjectLocation {
  repositoryRoot: string;
  worktreeParent: { parentPath: string; worktreeName: string } | null;
}

const gitProjectLocations = new Map<string, GitProjectLocation | null>();

/**
 * cwd 가 linked 워크트리인지 판정해 메인 워크트리 경로를 낸다(cwd 단위 캐시). `--isolation worktree` 는 repo 밖에도 만들어
 * 경로 패턴만으론 부모를 잘못 잡는다(작업이 `(ext)` 고아로 뜬다). `--show-toplevel` ≠ `--git-common-dir` 의 부모이면 linked.
 */
function gitProjectLocation(cwd: string): GitProjectLocation | null {
  const key = normalize(cwd);
  const cached = gitProjectLocations.get(key);
  if (cached !== undefined) return cached;
  let result: GitProjectLocation | null = null;
  try {
    // §9 (E) ① — 파일로 먼저 읽는다. git 은 파일만으로 못 정할 때만 띄운다(`undefined`).
    const read = readGitLocation(cwd);
    const [topRaw, commonRaw] = read === undefined
      ? execFileSync(
        'git',
        ['-C', cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'],
        { windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
      ).toString().split('\n').map((s) => s.trim()).filter(Boolean)
      : read ? [read.toplevel, read.commonDir] : [];
    if (topRaw && commonRaw) {
      const wtRoot = normalize(topRaw);
      result = { repositoryRoot: topRaw.replace(/\\/g, '/'), worktreeParent: null };
      // linked 워크트리의 common-dir 은 `<메인repo>/.git` → 부모 = 그 디렉토리.
      // 메인 워크트리면 common-dir 이 `<repo>/.git` 이고 toplevel==repo 라 부모가 자기 자신 → 워크트리 아님.
      const commonDir = normalize(commonRaw);
      const mainRoot = normalize(path.dirname(commonRaw));
      if (/(^|\/)\.git$/.test(commonDir) && mainRoot && mainRoot !== wtRoot) {
        result.worktreeParent = { parentPath: mainRoot, worktreeName: path.basename(wtRoot) };
      }
    }
  } catch { /* git 없음 / repo 아님 — 워크트리 아님으로 처리 */ }
  gitProjectLocations.set(key, result);
  return result;
}

export function resolveGitWorktreeParent(cwd: string): GitProjectLocation['worktreeParent'] {
  return gitProjectLocation(cwd)?.worktreeParent ?? null;
}

/** Restoring checkpoints precedes worktree detection. Walk local markers without spawning Git during startup. */
function repositoryRootForFolder(cwd: string): string | undefined {
  const known = gitProjectLocations.get(normalize(cwd));
  if (known !== undefined) return known?.repositoryRoot;
  if (!path.isAbsolute(cwd)) return undefined;
  try {
    let dir = path.resolve(cwd);
    for (;;) {
      const marker = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false });
      if (marker?.isDirectory() || marker?.isFile()) return dir.replace(/\\/g, '/');
      const parent = path.dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
  } catch { return undefined; }
}

export function withRepositoryRoot(info: ProjectInfo): ProjectInfo {
  if (!info?.path) return info;
  const root = repositoryRootForFolder(info.path);
  // 등록·복원이 모두 여기를 지난다 — 패턴 밖 워크트리 뿌리를 죽음 판정기에 알린다. 복원 때는 지워진 뒤라
  //   새로 잰 뿌리가 부모로 떨어지므로 저장돼 있던 값도 함께 넘긴다(부모를 품는 후보는 `worktreeRootOf` 가 버린다).
  //   뿌리는 `.git` 이 있던 `repositoryRoot` 만 — 프로젝트 경로(하위 폴더)를 넣으면 살아 있는 워크트리가 죽음으로 읽힌다.
  if (info.parentProjectPath) {
    for (const candidate of [info.repositoryRoot, root]) {
      if (!candidate) continue;
      const wtRoot = worktreeRootOf({ ...info, repositoryRoot: candidate }, HOST_PLATFORM);
      if (wtRoot && samePath(wtRoot, candidate)) noteWorktreeRoot(wtRoot);
    }
  }
  if (root === info.repositoryRoot) return info;
  const updated = { ...info };
  if (root) updated.repositoryRoot = root;
  else delete updated.repositoryRoot;
  return updated;
}

interface DetectedWorktree {
  parentPath: string;
  worktreeName: string;
  parentAbsPath?: string;
  /** 워크트리 뿌리(`normalize()` 결과). cwd 가 그 안 하위 폴더여도 뿌리다 — 등록 단위는 언제나 뿌리(§5.7 #26). */
  worktreeRoot: string;
  /** git 이 돌려준 뿌리(실제 대소문자 표기). 경로 패턴으로 알아본 것엔 없다. */
  worktreeRootPath?: string;
}

/**
 * worktree cwd 감지 — ① `.claude/worktrees/<name>` 경로 패턴(git 없는 핫패스) ② 빗나가면 `git rev-parse`. 입력은 `normalize()` 결과.
 * `parentAbsPath` 가 있으면 prefix 로 자르지 말고 그 절대경로로 부모를 등록한다.
 */
export function detectWorktree(normalizedCwd: string): DetectedWorktree | null {
  const m = normalizedCwd.match(/^(.+?)\/\.claude\/worktrees\/([^/]+)\/?$/);
  if (m) return { parentPath: m[1]!, worktreeName: m[2]!, worktreeRoot: normalizedCwd.replace(/\/+$/, '') };
  const loc = gitProjectLocation(normalizedCwd);
  const git = loc?.worktreeParent;
  if (loc && git) {
    return { ...git, parentAbsPath: git.parentPath, worktreeRoot: normalize(loc.repositoryRoot), worktreeRootPath: loc.repositoryRoot };
  }
  return null;
}

/**
 * 정규화된 조상 경로를 원본 경로의 표기(대소문자)로 되돌린다 — 등록된 경로가 탭·패널에 그대로 보인다.
 * 원본이 그 조상 아래가 아니면(링크·유니코드 접기로 길이가 어긋남) 정규화 값 그대로.
 */
export function originalCaseAncestor(originalPath: string, normalizedAncestor: string): string {
  const head = originalPath.replace(/\\/g, '/').slice(0, normalizedAncestor.length);
  return normalize(head) === normalizedAncestor ? head : normalizedAncestor;
}
