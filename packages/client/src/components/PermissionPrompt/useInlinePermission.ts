import { useContext, useEffect, useId, useMemo } from 'react';
import { useGraphStore } from '../../stores/graphStore.js';
import { usePermissionViewers } from '../../stores/permissionViewers.js';
import { inlinePermissionsFor, isPermissionPopupWhenAway, type InlinePermission } from '../../utils/permissionPlacement.js';
import { IDEWindowFocusEnabledContext } from '../IDE/splitCellContext.js';

/**
 * §5.3 #12-1 (B) — 이 칸의 대화 끝에 세울 권한 카드(먼저 물은 것 한 장).
 * 대화가 보이는 동안(`streamShown`) 자기를 "보는 자리"로 등록하고, 그 등록이 전역 팝업을 물린다 — 숨은 창·지도·PTY 는 등록하지 않는다.
 * `heldCount` = 대화도 팝업도 못 서는 요청 수(팝업을 꺼 둔 채 지도를 보는 중). 부르는 쪽이 따로 알려야 한다.
 */
export function useInlinePermission(
  agentId: string,
  sessionId: string | null,
  streamShown: boolean,
): { permission: InlinePermission | null; heldCount: number } {
  const key = useId();
  const active = useContext(IDEWindowFocusEnabledContext) && streamShown;
  const register = usePermissionViewers((s) => s.register);
  const unregister = usePermissionViewers((s) => s.unregister);
  const viewers = usePermissionViewers((s) => s.viewers);
  const pending = useGraphStore((s) => s.pendingPermissions);
  const popupWhenAway = useGraphStore((s) => isPermissionPopupWhenAway(s.userDefaults));

  useEffect(() => {
    if (!active) return;
    register({ key, agentId, sessionId });
    return () => unregister(key);
  }, [active, key, agentId, sessionId, register, unregister]);

  // 참조가 바뀌면 대화 목록을 다시 합친다 — 요청·보는 자리가 바뀔 때만 새 객체를 만든다.
  const permission = useMemo<InlinePermission | null>(() => {
    const mine = inlinePermissionsFor(Object.values(pending), viewers, key);
    return mine[0] ? { request: mine[0], total: mine.length } : null;
  }, [pending, viewers, key]);
  const heldCount = useMemo(
    () => (active || popupWhenAway ? 0 : inlinePermissionsFor(Object.values(pending), [{ key, agentId, sessionId }], key).length),
    [active, popupWhenAway, pending, key, agentId, sessionId],
  );
  return { permission, heldCount };
}
