import type { AvailableSkill, CodexSkillEntry, SkillSharingEntry } from '@vibisual/shared';
import { codexSkillSourceOf } from './codexSkillList.js';

/** §5.5 #17-4 ④⑤⑥ — 가져오기 탭의 판정(상태 묶음·검색·개수). 화면 밖이라 시험이 붙는다. */

/**
 * 상대 엔진에만 있어 가져오지 않는 스킬 — Codex 기본·플러그인, Claude 플러그인(§5.25 (M-1) 제외 규칙).
 * 보여 주기만 한다: 없으면 사용자는 "왜 안 불러와지나"를 화면에서 알 길이 없다.
 */
export interface EngineOnlySkill {
  key: string;
  name: string;
  description?: string;
  kind: 'system' | 'plugin';
  pluginName?: string;
}

export interface SkillImportGroups {
  ready: SkillSharingEntry[];
  imported: SkillSharingEntry[];
  blocked: SkillSharingEntry[];
  engineOnly: EngineOnlySkill[];
  /** 검색으로 걸러진 뒤 전체 줄 수. */
  shown: number;
}

export function isImportBlocked(entry: Pick<SkillSharingEntry, 'status'>): boolean {
  return entry.status === 'conflict' || entry.status === 'unsupported';
}

/** 탭 숫자 — 지금 쓸 수 있는 것(가져올 수 있음 + 가져온 것)만 센다. */
export function usableImportCount(entries: readonly Pick<SkillSharingEntry, 'status'>[]): number {
  return entries.filter((entry) => !isImportBlocked(entry)).length;
}

export function skillImportMatches(
  item: { name: string; description?: string | undefined; pluginName?: string | undefined },
  query: string,
): boolean {
  const q = query.trim().toLowerCase();
  if (!q) return true;
  return [item.name, item.description, item.pluginName].some((text) => text?.toLowerCase().includes(q) ?? false);
}

/** 지금 프로젝트에서 만든 것이 가장 가까운 후보라 먼저, 그다음 이름순. */
function byScopeThenName(a: SkillSharingEntry, b: SkillSharingEntry): number {
  if (a.scope !== b.scope) return a.scope === 'project' ? -1 : 1;
  return a.name.localeCompare(b.name);
}

function byKindThenName(a: EngineOnlySkill, b: EngineOnlySkill): number {
  if (a.kind !== b.kind) return a.kind === 'system' ? -1 : 1;
  return (a.pluginName ?? '').localeCompare(b.pluginName ?? '') || a.name.localeCompare(b.name);
}

export function groupSkillImports(
  entries: readonly SkillSharingEntry[],
  engineOnly: readonly EngineOnlySkill[],
  query: string,
): SkillImportGroups {
  const matched = entries.filter((entry) => skillImportMatches(entry, query)).sort(byScopeThenName);
  const onlyMatched = engineOnly.filter((skill) => skillImportMatches(skill, query)).sort(byKindThenName);
  return {
    ready: matched.filter((entry) => entry.status === 'available'),
    imported: matched.filter((entry) => entry.status === 'shared'),
    blocked: matched.filter(isImportBlocked),
    engineOnly: onlyMatched,
    shown: matched.length + onlyMatched.length,
  };
}

/** Codex 칸이 보여 주는 기본·플러그인 스킬 → Claude 칸 가져오기 탭의 「Codex 전용」 줄. 사용자 스킬은 공유 목록이 따로 본다. */
export function codexEngineOnlySkills(skills: readonly CodexSkillEntry[]): EngineOnlySkill[] {
  const out = new Map<string, EngineOnlySkill>();
  for (const skill of skills) {
    const source = codexSkillSourceOf(skill);
    if (source === 'user') continue;
    out.set(skill.path, {
      key: skill.path, name: skill.name, kind: source,
      ...(skill.description ? { description: skill.description } : {}),
      ...(skill.pluginName ? { pluginName: skill.pluginName } : {}),
    });
  }
  return [...out.values()];
}

/** Claude 플러그인 스킬 → Codex 칸 가져오기 탭의 「Claude 전용」 줄. */
export function claudeEngineOnlySkills(
  skills: readonly Pick<AvailableSkill, 'name' | 'description' | 'source' | 'pluginName' | 'pluginId'>[],
): EngineOnlySkill[] {
  const out = new Map<string, EngineOnlySkill>();
  for (const skill of skills) {
    if (skill.source !== 'plugin') continue;
    const key = `plugin:${skill.pluginId ?? skill.pluginName ?? ''}:${skill.name}`;
    out.set(key, {
      key, name: skill.name, kind: 'plugin',
      ...(skill.description ? { description: skill.description } : {}),
      ...(skill.pluginName ? { pluginName: skill.pluginName } : {}),
    });
  }
  return [...out.values()];
}
