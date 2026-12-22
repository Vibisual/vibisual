import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AreaErrorBoundary } from './AreaErrorBoundary.js';
import { AreaFailurePanel } from './AreaFailurePanel.js';
import { OVERLAY_GATES, type OverlayGate, type OverlayKind } from './overlayGates.js';

interface GuardedOverlayProps {
  /** 자리마다 고정이다 — 바뀌면 훅 순서가 어긋난다. */
  readonly kind: OverlayKind;
  readonly children: ReactNode;
}

/** §9 — 늘 마운트된 팝업·게이트 하나를 가둔다. 닫혀 있을 때 난 오류는 조용히 두고, 다음에 열리면 다시 그려 본다. */
export function GuardedOverlay({ kind, children }: GuardedOverlayProps): React.JSX.Element {
  const { t } = useTranslation();
  const gate: OverlayGate = OVERLAY_GATES[kind];
  const openKey = gate.useOpenKey();
  return (
    <AreaErrorBoundary
      area={`overlay:${kind}`}
      resetKeys={[openKey]}
      onClose={gate.close}
      fallback={(failure) => (openKey === null ? null : (
        <AreaFailurePanel
          failure={failure}
          layout="card"
          label={gate.titleKey ? t(gate.titleKey) : undefined}
          layer={gate.layer ?? 'DIALOG'}
        />
      ))}
    >
      {children}
    </AreaErrorBoundary>
  );
}
