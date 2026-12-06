import { useEffect } from 'react';
import { useGraphStore } from '../../stores/graphStore.js';
import { codexInventoryScopeKey, type CodexPaneInventory } from '../../stores/codexInventoryClient.js';
import { useIDEPaneValue } from './idePane.js';

/**
 * §5.25 (M) — 코덱스 칸들이 같은 인벤토리 한 벌을 본다. 아직 안 읽었으면 **여기서 한 번 읽어 온다** —
 * 사용자가 칸을 여는 순간이 곧 "지금 무엇이 붙어 있나"를 묻는 순간이라, 그때가 읽을 때다.
 * 스킬 칸은 스킬 전용 조회로 충분하다(MCP·플러그인 응답을 기다리지 않는다 — §5.25 (M-1)).
 */
export function useCodexInventory(section?: 'skills'): { inventory: CodexPaneInventory | null; agentId: string | null } {
  const agentId = useIDEPaneValue((o) => o.agentId);
  const scope = useGraphStore((s) => codexInventoryScopeKey(s, agentId));
  const cached = useGraphStore((s) => s.codexInventories[scope]);
  const inventory = (section === 'skills' || cached?.mcpServers) ? cached ?? null : null;
  const refresh = useGraphStore((s) => s.refreshCodexInventory);
  useEffect(() => {
    if (inventory === null) void refresh(agentId ?? undefined, false, section);
    // 한 번만 — 목록이 비어 있는 것은 정상 상태이므로 빈 배열을 보고 다시 부르지 않는다.
  }, [inventory, scope, agentId, refresh, section]);
  return { inventory, agentId: agentId ?? null };
}
