import { useGraphStore } from '../../stores/graphStore.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { useIDEDockLayout } from '../IDE/useIDEDockLayout.js';
import { AreaErrorBoundary, type AreaFailure } from '../Layout/AreaErrorBoundary.js';
import { AreaFailurePanel } from '../Layout/AreaFailurePanel.js';
import { DetailPanel } from './DetailPanel.js';

/** 상세 패널이 서던 자리(IDE 가 붙은 변을 피한다 — `DetailPanel` 과 같은 산식)에 복구 화면을 세운다. */
function DetailPanelFailure({ failure }: { failure: AreaFailure }): React.JSX.Element {
  const { insets } = useIDEDockLayout();
  const isNarrow = useIsNarrowViewport();
  const onLeft = insets.right > 0 && insets.left === 0;
  const style = isNarrow ? undefined : onLeft ? { left: insets.left } : { right: insets.right };
  return <AreaFailurePanel failure={failure} layout="side" style={style} />;
}

/** §9 — 상세 패널의 오류를 그 패널에 가둔다. 다른 것을 고르면 스스로 다시 그려 본다. */
export function GuardedDetailPanel({ onClose }: { onClose: () => void }): React.JSX.Element {
  const nodeId = useGraphStore((s) => s.selectedNodeId);
  const taskEdgeId = useGraphStore((s) => s.selectedTaskEdgeId);
  const commentBoxId = useGraphStore((s) => s.selectedCommentBoxId);
  const captureBubbleId = useGraphStore((s) => s.selectedCaptureBubbleId);
  const appBubbleId = useGraphStore((s) => s.selectedAppBubbleId);
  return (
    <AreaErrorBoundary
      area="detail-panel"
      resetKeys={[nodeId, taskEdgeId, commentBoxId, captureBubbleId, appBubbleId]}
      onClose={onClose}
      fallback={(failure) => <DetailPanelFailure failure={failure} />}
    >
      <DetailPanel onClose={onClose} />
    </AreaErrorBoundary>
  );
}
