import type { SkillInfo, SkillOrder } from '../../hooks/useAvailableSkills.js';

/** §5.5 #17-4 — Claude 스킬 칸의 판정(묶음·검색·고정 순서). 화면 밖이라 시험이 붙는다. */

export type ClaudeSkillSource = SkillInfo['source'];

/** Claude 의 스킬 호출 글자(`/이름 `). Codex 는 `codexSkillInsertText`(`$이름 `). */
export function claudeSkillInsertText(name: string): string {
  return `/${name} `;
}

export interface ClaudeSkillGroups {
  /** 별 누른 순서. 출처 묶음에서는 빠진다(같은 스킬을 두 번 그리지 않는다). */
  favorites: SkillInfo[];
  project: SkillInfo[];
  global: SkillInfo[];
  plugin: SkillInfo[];
  /** 검색으로 걸러진 뒤 개수(즐겨찾기 포함). */
  shown: number;
}

/** 검색어가 이 스킬에 걸리는가 — 이름·설명·플러그인 이름. */
export function claudeSkillMatches(
  skill: Pick<SkillInfo, 'name' | 'description' | 'pluginName'>,
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return skill.name.toLowerCase().includes(q)
    || skill.description.toLowerCase().includes(q)
    || (skill.pluginName?.toLowerCase().includes(q) ?? false);
}

/** 고정 순서(pinned)에 있는 이름은 그 순서로, 나머지는 `cmp` 로 정렬해 뒤에 붙인다. */
export function applyPinnedOrder(
  list: readonly SkillInfo[],
  pinned: readonly string[],
  cmp: (a: SkillInfo, b: SkillInfo) => number,
): SkillInfo[] {
  const byName = new Map(list.map((s) => [s.name, s]));
  const used = new Set<string>();
  const head: SkillInfo[] = [];
  for (const name of pinned) {
    const s = byName.get(name);
    if (s && !used.has(name)) { head.push(s); used.add(name); }
  }
  return [...head, ...list.filter((s) => !used.has(s.name)).sort(cmp)];
}

export function groupClaudeSkills(input: {
  skills: readonly SkillInfo[];
  favorites: readonly string[];
  order: SkillOrder;
  /** 이 프로젝트의 사용 횟수(많이 쓴 것이 위). */
  counts: Readonly<Record<string, number>> | null;
  /** 끌고 있는 동안의 순서 — 놓기 전까지 저장된 순서 대신 쓴다. */
  liveDrag: { type: ClaudeSkillSource; names: string[] } | null;
  query: string;
}): ClaudeSkillGroups {
  const { skills, favorites, order, counts, liveDrag, query } = input;
  const countOf = (name: string): number => counts?.[name] ?? 0;
  const cmp = (a: SkillInfo, b: SkillInfo): number => countOf(b.name) - countOf(a.name) || a.name.localeCompare(b.name);
  const matched = skills.filter((s) => claudeSkillMatches(s, query));
  const byName = new Map(matched.map((s) => [s.name, s]));
  const favoriteSet = new Set(favorites);

  const favoriteSkills: SkillInfo[] = [];
  for (const name of favorites) {
    const s = byName.get(name);
    if (s) favoriteSkills.push(s);
  }
  const buckets: Record<ClaudeSkillSource, SkillInfo[]> = { project: [], global: [], plugin: [] };
  for (const s of matched) {
    if (!favoriteSet.has(s.name)) buckets[s.source].push(s);
  }
  const pinnedFor = (type: ClaudeSkillSource): readonly string[] =>
    liveDrag?.type === type ? liveDrag.names : order[type];
  return {
    favorites: favoriteSkills,
    project: applyPinnedOrder(buckets.project, pinnedFor('project'), cmp),
    global: applyPinnedOrder(buckets.global, pinnedFor('global'), cmp),
    plugin: applyPinnedOrder(buckets.plugin, pinnedFor('plugin'), cmp),
    shown: matched.length,
  };
}
