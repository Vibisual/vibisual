/**
 * §9 (E) ① — `git rev-parse --show-toplevel --git-common-dir` 의 답을 git 을 띄우지 않고 파일로 읽는다.
 * 부팅이 프로젝트마다 이 답을 동기로 묻는데, Windows 의 프로세스 생성은 그만큼 창을 멈춘다.
 * 규칙은 git 의 탐색 순서를 따른다: 폴더마다 `.git`(폴더·파일) → 그 폴더 자신이 bare 저장소인가 → 부모.
 */
import fs from 'node:fs';
import path from 'node:path';

export interface GitLocation { toplevel: string; commonDir: string }

/** 이 변수들은 탐색 자체를 바꾼다 — 하나라도 있으면 파일만 보고 답하지 않는다. */
const DISCOVERY_ENV = ['GIT_DIR', 'GIT_WORK_TREE', 'GIT_COMMON_DIR', 'GIT_CEILING_DIRECTORIES'] as const;
/** 작업 폴더 자리를 설정이 바꾸는 저장소(서브모듈·bare·include)는 git 에게 묻는다. */
const LAYOUT_CONFIG_RE = /^\s*(?:worktree\s*=|bare\s*=\s*(?:true|yes|on|1)\b|\[include)/im;
/** 이 확장이 켜진 저장소는 작업 폴더마다 `config.worktree` 를 더 읽는다 — 그 파일이 있으면 git 에게 묻는다. */
const WORKTREE_CONFIG_RE = /^\s*worktreeconfig\b/im;

function kindOf(p: string): 'file' | 'dir' | null {
  const st = fs.statSync(p, { throwIfNoEntry: false });
  if (!st) return null;
  return st.isDirectory() ? 'dir' : 'file';
}

/** git 폴더면 그 공용 폴더(linked 워크트리면 본선의 `.git`), 아니면 `null`. */
function commonDirOf(gitDir: string): string | null {
  if (kindOf(path.join(gitDir, 'HEAD')) !== 'file') return null;
  const marker = path.join(gitDir, 'commondir');
  const common = kindOf(marker) === 'file'
    ? path.resolve(gitDir, fs.readFileSync(marker, 'utf8').trim())
    : gitDir;
  return kindOf(path.join(common, 'objects')) === 'dir' && kindOf(path.join(common, 'refs')) === 'dir' ? common : null;
}

/** 답. git 저장소가 아니면 `null`, 파일만으로 못 정하면 `undefined`(git 에게 물어라). */
export function readGitLocation(cwd: string, env: NodeJS.ProcessEnv = process.env): GitLocation | null | undefined {
  if (DISCOVERY_ENV.some((name) => env[name])) return undefined;
  try {
    if (kindOf(cwd) !== 'dir') return null;
    // git 처럼 실제 자리에서 올라간다 — 링크로 들어온 cwd 의 부모는 링크의 부모가 아니다. 대소문자 표기도 디스크 그대로다.
    let dir = fs.realpathSync.native(cwd);
    for (;;) {
      const marker = path.join(dir, '.git');
      const kind = kindOf(marker);
      let gitDir: string | null = kind === 'dir' ? marker : null;
      if (kind === 'file') {
        const target = /^gitdir:\s*(.+?)\s*$/m.exec(fs.readFileSync(marker, 'utf8'))?.[1];
        if (!target) return null;
        gitDir = path.resolve(dir, target);
      }
      const common = gitDir ? commonDirOf(gitDir) : null;
      if (gitDir && common) {
        const config = fs.readFileSync(path.join(common, 'config'), 'utf8');
        if (LAYOUT_CONFIG_RE.test(config)) return undefined;
        if (WORKTREE_CONFIG_RE.test(config) && kindOf(path.join(gitDir, 'config.worktree'))) return undefined;
        return { toplevel: dir, commonDir: fs.realpathSync.native(common) };
      }
      // `.git` 파일이 가리키는 곳이 없으면 git 은 위로 올라가지 않고 실패한다(지워진 워크트리).
      if (kind === 'file') return null;
      if (commonDirOf(dir)) return null; // bare 저장소 안 — 작업 폴더가 없다
      const parent = path.dirname(dir);
      if (parent === dir) return null;
      dir = parent;
    }
  } catch {
    return undefined;
  }
}
