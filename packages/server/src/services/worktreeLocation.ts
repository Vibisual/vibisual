/**
 * 워크트리 프로젝트의 자리 판정(순수). §5.16 승인 병합 · §7.6 워크트리 조작 · 사라진 작업 폴더 이주가 같이 쓴다.
 * `.claude/worktrees/<이름>` 밖의 git 워크트리(예: `<repo>/.worktrees/q1`)와 그 하위 폴더에서 일한 세션(`q1/.vibloom`)도 다룬다.
 */
import { normalizePathShape, pathKey, type PlatformName } from '@vibisual/shared';

export interface WorktreeProjectLike {
  path: string;
  parentProjectPath?: string;
  repositoryRoot?: string;
}

function isWithin(child: string, parent: string, platform: PlatformName): boolean {
  const c = pathKey(child, platform);
  const p = pathKey(parent, platform);
  return c === p || c.startsWith(p.endsWith('/') ? p : `${p}/`);
}

/**
 * git 워크트리 뿌리. 하위 폴더에서 일한 프로젝트는 `repositoryRoot` 가 뿌리다.
 * 뿌리 후보가 부모 저장소와 같거나 부모를 품으면 버린다 — 워크트리가 지워진 뒤 다시 계산된 `repositoryRoot` 는
 * 부모 저장소로 떨어지고, 그 값을 워크트리로 알면 삭제 경로가 부모 저장소를 지운다.
 */
export function worktreeRootOf(info: WorktreeProjectLike, platform: PlatformName): string | null {
  const parent = info.parentProjectPath;
  if (!parent) return null;
  for (const candidate of [info.repositoryRoot, info.path]) {
    if (!candidate) continue;
    if (!isWithin(info.path, candidate, platform)) continue;
    if (isWithin(parent, candidate, platform)) continue;
    return normalizePathShape(candidate);
  }
  return null;
}

/**
 * 작업 폴더가 사라졌을 때 옮길 자리. 워크트리면 부모 저장소의 같은 상대 위치, 없으면 부모 뿌리.
 * 워크트리가 아니면 그 폴더를 품은 프로젝트 뿌리. 옮길 곳이 없으면 `null`(호출자는 실행을 멈추고 이유를 말한다).
 */
export function relocateMissingCwd(
  cwd: string,
  info: WorktreeProjectLike | null | undefined,
  platform: PlatformName,
  exists: (p: string) => boolean,
): string | null {
  if (!info) return null;
  const root = worktreeRootOf(info, platform);
  if (root && info.parentProjectPath && isWithin(cwd, root, platform)) {
    const rel = normalizePathShape(cwd).slice(root.length).replace(/^\/+/, '');
    const parent = normalizePathShape(info.parentProjectPath);
    if (rel) {
      const same = `${parent}/${rel}`;
      if (exists(same)) return same;
    }
    return exists(parent) ? parent : null;
  }
  if (info.parentProjectPath) return null;
  const projectRoot = normalizePathShape(info.path);
  if (pathKey(cwd, platform) === pathKey(projectRoot, platform)) return null;
  if (!isWithin(cwd, projectRoot, platform)) return null;
  return exists(projectRoot) ? projectRoot : null;
}
