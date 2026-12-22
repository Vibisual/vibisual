import { useCallback, type ReactNode } from 'react';
import { selectDockSlotFrontKey, selectIDEPane, useGraphStore } from '../../stores/graphStore.js';
import { Z_LAYER } from '../../theme/zLayers.js';
import { AreaErrorBoundary, type AreaFailure } from '../Layout/AreaErrorBoundary.js';
import { AreaFailurePanel } from '../Layout/AreaFailurePanel.js';
import { useIDEPaneScope, useIDEPaneValue } from './idePane.js';
import { useIDEDockLayout } from './useIDEDockLayout.js';

/** 죽은 IDE 창의 자리 — 붙어 있던 창은 그 칸을, 독립 창은 창 전체를 채우고, 떠 있던 창은 가운데 상자로 선다. */
function IDEPaneFailure({ failure, fullWindow }: { failure: AreaFailure; fullWindow: boolean }): React.JSX.Element | null {
  const { paneKey } = useIDEPaneScope();
  const slotKey = useIDEPaneValue((o) => o.paneKey);
  const { rects } = useIDEDockLayout();
  const label = useGraphStore((s) => {
    const { agentId } = selectIDEPane(s, paneKey);
    return agentId ? s.nodeMap[agentId]?.label : undefined;
  });
  // 한 칸을 나눠 쓰는 창들 중 뒤에 있는 것은 멀쩡할 때도 그려지지 않는다 — 앞 창을 덮지 않게 비켜 있는다.
  const behind = useGraphStore((s) => !!selectIDEPane(s, paneKey).dockSide && selectDockSlotFrontKey(s, slotKey) !== slotKey);
  if (!fullWindow && behind) return null;

  const rect = fullWindow ? undefined : rects[slotKey];
  if (!fullWindow && !rect) return <AreaFailurePanel failure={failure} layout="card" label={label} />;
  return (
    <div
      data-ide-pane-failure=""
      className={`fixed overflow-hidden border border-gray-700 ${fullWindow ? 'app-drag inset-0 rounded-xl' : ''}`}
      style={{ zIndex: Z_LAYER.IDE_PANE, ...(rect ? { left: rect.x, top: rect.y, width: rect.w, height: rect.h } : {}) }}
    >
      <AreaFailurePanel failure={failure} label={label} />
    </div>
  );
}

interface GuardedIDEPaneProps {
  /** 다른 탭의 창이라 뒤에서만 살아 있다 — 죽어도 화면에 알리지 않는다. */
  readonly background?: boolean;
  /** 오버레이 창처럼 IDE 가 OS 창 전체를 채운다. */
  readonly fullWindow?: boolean;
  readonly children: ReactNode;
}

/** §9 — IDE 창 하나를 가둔다. [닫기]는 그 창의 슬롯을 지우고, 저장 안 한 초안이 있으면 평소처럼 먼저 묻는다. */
export function GuardedIDEPane({ background = false, fullWindow = false, children }: GuardedIDEPaneProps): React.JSX.Element {
  const { paneKey } = useIDEPaneScope();
  const agentId = useIDEPaneValue((o) => o.agentId);
  const sessionId = useIDEPaneValue((o) => o.activeSessionId);
  const close = useCallback(() => useGraphStore.getState().closeIDEOverlay(paneKey), [paneKey]);
  return (
    <AreaErrorBoundary
      area={`ide-pane:${paneKey ?? 'window'}`}
      resetKeys={[agentId, sessionId, background]}
      onClose={close}
      fallback={(failure) => (background || agentId === null ? null : <IDEPaneFailure failure={failure} fullWindow={fullWindow} />)}
    >
      {children}
    </AreaErrorBoundary>
  );
}
