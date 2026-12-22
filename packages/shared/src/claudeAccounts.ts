import { CLAUDE_ACCOUNT_DEFAULT_ID } from './constants.js';
import type { PlatformName } from './pathCase.js';

/** §4 Claude 계정 여러 개 (D) — 슬롯 안에서 호스트로 잇는 링크의 종류. `fs.symlinkSync` 의 세 번째 인자 그대로다. */
export type ClaudeAccountLinkKind = 'junction' | 'dir' | 'file';

/**
 * 폴더는 Windows 에서 정션 — 관리자·개발자 모드 없이 걸린다. 파일은 정션이 없어 심볼릭 링크(Windows 는 개발자 모드가 꺼져 있으면 실패 → 호출자가 사본으로 물러선다).
 * mac·linux 의 세 번째 인자는 무시되지만 뜻이 드러나게 `dir` 로 둔다.
 */
export function claudeAccountLinkType(kind: 'dir' | 'file', platform: PlatformName): ClaudeAccountLinkKind {
  if (kind === 'file') return 'file';
  return platform === 'win32' ? 'junction' : 'dir';
}

/** 슬롯 폴더 이름(= id). 영소문자·숫자·`-` 만 — REST 경로 인자로 들어와 폴더 이름이 되므로 `..`·구분자가 끼면 안 된다. */
export function isClaudeAccountSlotDirName(name: unknown): name is string {
  return typeof name === 'string' && name !== CLAUDE_ACCOUNT_DEFAULT_ID && /^[a-z0-9][a-z0-9-]{0,39}$/.test(name);
}

/** 고를 수 있는 id — 기본 슬롯 또는 슬롯 폴더 이름. */
export function isClaudeAccountId(id: unknown): id is string {
  return id === CLAUDE_ACCOUNT_DEFAULT_ID || isClaudeAccountSlotDirName(id);
}

/** 새 슬롯 id. 시각 + 난수 — 사람이 고르는 이름이 아니라 폴더 이름이라 겹치지만 않으면 된다. */
export function newClaudeAccountId(now: number, random: number): string {
  const tail = Math.floor(Math.abs(random) * 36 ** 4).toString(36).padStart(4, '0').slice(0, 4);
  return `acct-${now.toString(36)}${tail}`;
}
