/** 프로젝트 루트 노드의 키 — `__root__:<프로젝트명>`. 영속 계층의 빈 체크포인트 판정과 같은 접두사를 쓴다. */
import { LEGACY_ROOT_NODE_KEY, ROOT_NODE_KEY_PREFIX } from '@vibisual/shared';

/** 프로젝트명 → 루트 키 */
export function rootKeyFor(projectName: string): string {
  return `${ROOT_NODE_KEY_PREFIX}${projectName}`;
}

/** 루트 키인지 판별 */
export function isRootKey(key: string): boolean {
  return key.startsWith(ROOT_NODE_KEY_PREFIX) || key === LEGACY_ROOT_NODE_KEY;
}

/** 루트 키에서 프로젝트명 추출 */
export function projectNameFromRootKey(key: string): string | null {
  if (key.startsWith(ROOT_NODE_KEY_PREFIX)) {
    return key.substring(ROOT_NODE_KEY_PREFIX.length);
  }
  return null;
}
