import { initialsRank, matchRank, searchKey } from '../../utils/searchKey.js';

/**
 * 이름으로 찾아 실행하는 판의 순수 판단 — 검색·순서·키(§5.4 #43 (F)(G)). 앱의 명령 찾기와 스튜디오 팔레트가 함께 쓴다.
 */

/** 빈 검색에서 맨 위에 세우는 최근 항목 수. */
export const PALETTE_RECENT_MAX = 5;

export interface PaletteEntry {
  readonly id: string;
  readonly group: string;
  readonly enabled: boolean;
  /** 표 순서(같은 점수의 마지막 순서). */
  readonly order: number;
  /** 찾을 글자 전부를 `searchKey` 로 접은 것. */
  readonly haystack: string;
  /** 그중 이름(지금 언어 + 영문)만. */
  readonly nameKey: string;
}

export type Ranked<R> = R & {
  /** 빈 검색에서 '최근' 칸에 선다. */
  readonly recent: boolean;
};

export interface RankOptions {
  /** 최근에 쓴 id(최근 것 먼저). */
  readonly recent: readonly string[];
  readonly groupOrder: readonly string[];
  /** 고를 수 없는 줄을 맨 뒤로 보낸다. */
  readonly enabledFirst?: boolean;
}

function nameRank(entry: PaletteEntry, needle: string): number {
  return Math.min(matchRank(entry.nameKey, needle), initialsRank(entry.nameKey, needle));
}

/**
 * 검색 → 순서. 빈 검색: 최근 항목(쓴 순서) → 나머지는 묶음 순서·표 순서. 검색: 낱말마다 맞은 줄만, 이름 첫머리 → 이름 안 → 설명 등에만 순,
 * 같으면 최근에 쓴 것 → 묶음·표 순서.
 */
export function rankEntries<R extends PaletteEntry>(rows: readonly R[], query: string, opts: RankOptions): Ranked<R>[] {
  const { recent, groupOrder } = opts;
  const recentIndex = (id: string): number => { const i = recent.indexOf(id); return i < 0 ? Number.MAX_SAFE_INTEGER : i; };
  const last = (r: R): number => (opts.enabledFirst && !r.enabled ? 1 : 0);
  const byGroup = (a: R, b: R): number => groupOrder.indexOf(a.group) - groupOrder.indexOf(b.group);
  const needle = searchKey(query);
  if (needle === '') {
    const head = recent.flatMap((id) => rows.filter((r) => r.id === id && last(r) === 0)).slice(0, PALETTE_RECENT_MAX);
    const headIds = new Set(head.map((r) => r.id));
    const rest = rows.filter((r) => !headIds.has(r.id)).sort((a, b) => last(a) - last(b) || byGroup(a, b) || a.order - b.order);
    return [...head.map((r) => ({ ...r, recent: true })), ...rest.map((r) => ({ ...r, recent: false }))];
  }
  const words = needle.split(/\s+/).filter(Boolean);
  return rows
    .filter((r) => words.every((w) => matchRank(r.haystack, w) < 2 || initialsRank(r.nameKey, w) < 2))
    .map((row) => ({ row, score: nameRank(row, needle) }))
    .sort((a, b) => last(a.row) - last(b.row) || a.score - b.score || recentIndex(a.row.id) - recentIndex(b.row.id)
      || (opts.enabledFirst ? byGroup(a.row, b.row) : 0) || a.row.order - b.row.order)
    .map(({ row }) => ({ ...row, recent: false }));
}

/** 실행한 것을 최근 목록 맨 앞으로(중복 없이 · 상한). */
export function pushRecent(recent: readonly string[], id: string): string[] {
  return [id, ...recent.filter((x) => x !== id)].slice(0, PALETTE_RECENT_MAX);
}

export type PaletteKeyAction =
  | { readonly kind: 'move'; readonly index: number }
  | { readonly kind: 'run' }
  | { readonly kind: 'back' }
  | { readonly kind: 'close' }
  | { readonly kind: 'none' };

/** 다음(위·아래) 실행할 수 있는 줄. 없으면 그대로(가장자리에서 돌지 않는다 — 갤러리와 같다). */
export function nextEnabled(enabled: readonly boolean[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < enabled.length; i += dir) if (enabled[i]) return i;
  return from;
}

/**
 * 검색 칸 키 → 동작. 한글 조합 중에는 어떤 키도 가로채지 않는다(조합 확정 Enter 가 명령을 실행하면 안 된다).
 * `Esc` 는 2단계면 1단계로, 아니면 닫기. 2단계에서 빈 칸의 `Backspace` 는 뒤로.
 */
export function paletteKeyAction(key: string, s: { readonly composing: boolean; readonly enabled: readonly boolean[]; readonly active: number; readonly step: boolean; readonly queryEmpty: boolean }): PaletteKeyAction {
  if (s.composing) return { kind: 'none' };
  switch (key) {
    case 'ArrowDown': return s.enabled.length === 0 ? { kind: 'none' } : { kind: 'move', index: nextEnabled(s.enabled, s.active, 1) };
    case 'ArrowUp': return s.enabled.length === 0 ? { kind: 'none' } : { kind: 'move', index: nextEnabled(s.enabled, s.active, -1) };
    case 'Enter': return s.enabled[s.active] === true ? { kind: 'run' } : { kind: 'none' };
    case 'Escape': return s.step ? { kind: 'back' } : { kind: 'close' };
    case 'Backspace': return s.step && s.queryEmpty ? { kind: 'back' } : { kind: 'none' };
    default: return { kind: 'none' };
  }
}

/** 처음 고를 줄 — 첫 실행 가능한 줄(없으면 -1). */
export function firstEnabled(enabled: readonly boolean[]): number {
  return enabled.indexOf(true);
}
