import { useEffect, useMemo } from 'react';
import type { SkillInfo } from '../../hooks/useAvailableSkills.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { codexInventoryScopeKey } from '../../stores/codexInventoryClient.js';
import { claudeEngineOnlySkills, codexEngineOnlySkills, type EngineOnlySkill } from './skillImportList.js';

/**
 * §5.5 #17-4 ⑤ — Claude 칸의 Codex 탭에 세울 「Codex 전용」 줄(기본·플러그인).
 * 탭이 열렸을 때만 스킬 전용 조회를 부른다 — Claude 칸을 연다고 Codex CLI 를 부르지 않는다.
 * 못 읽은 목록은 빈 배열로 온다 — 그때는 묶음만 없다(가져오기 목록은 공유 API 가 따로 본다).
 */
export function useCodexOnlySkills(agentId: string, enabled: boolean): EngineOnlySkill[] | null {
  const scope = useGraphStore((s) => codexInventoryScopeKey(s, agentId));
  const inventory = useGraphStore((s) => s.codexInventories[scope]);
  const refresh = useGraphStore((s) => s.refreshCodexInventory);
  useEffect(() => {
    if (enabled && !inventory) void refresh(agentId, false, 'skills');
  }, [enabled, inventory, scope, agentId, refresh]);
  return useMemo(() => (inventory ? codexEngineOnlySkills(inventory.skills) : null), [inventory]);
}

/** §5.5 #17-4 ⑤ — Codex 칸의 Claude 탭에 세울 「Claude 전용」 줄(플러그인). 목록은 즐겨찾기 때문에 이미 읽어 둔 것을 쓴다. */
export function useClaudeOnlySkills(skills: readonly SkillInfo[] | undefined): EngineOnlySkill[] | null {
  return useMemo(() => (skills ? claudeEngineOnlySkills(skills) : null), [skills]);
}
