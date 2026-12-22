import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useConnection } from '../../stores/connection.js';
import { AreaErrorBoundary } from './AreaErrorBoundary.js';

/** 이만큼 끊긴 채여야 띠를 세운다 — 첫 재시도(1초)로 바로 붙는 깜빡임까지 알리면 화면만 흔들린다. */
export const CONNECTION_BAND_DELAY_MS = 1_500;

function Band(): React.JSX.Element | null {
  const { t } = useTranslation();
  const lost = useConnection((s) => s.lost);
  const reconnect = useConnection((s) => s.reconnect);
  const [shown, setShown] = useState(false);

  useEffect(() => {
    if (!lost) { setShown(false); return; }
    const timer = setTimeout(() => setShown(true), CONNECTION_BAND_DELAY_MS);
    return () => clearTimeout(timer);
  }, [lost]);

  if (!shown) return null;
  return (
    <div role="status" className="app-nodrag flex min-h-7 shrink-0 items-center justify-center gap-3 border-b border-amber-700/50 bg-amber-950 px-3 py-0.5 text-[12px] text-amber-100">
      <span className="flex min-w-0 items-center gap-2">
        <span className="h-1.5 w-1.5 shrink-0 animate-pulse rounded-full bg-amber-400" aria-hidden="true" />
        <span className="min-w-0 leading-snug">{t('header.conn.lost')}</span>
      </span>
      {reconnect ? (
        <button type="button" onClick={reconnect} className="shrink-0 rounded-md border border-amber-600/60 px-2 py-0.5 font-medium transition-colors hover:bg-amber-900/60 pointer-coarse:py-1.5">
          {t('header.conn.reconnect')}
        </button>
      ) : null}
    </div>
  );
}

/** §9 (F) — 끊긴 동안 머리줄 아래에 서는 띠. 떠 있지 않고 한 줄을 차지해 아무것도 덮지 않는다. 띠가 죽어도 창은 남는다. */
export function ConnectionBand(): React.JSX.Element {
  return (
    <AreaErrorBoundary area="connection-band" fallback={() => null}>
      <Band />
    </AreaErrorBoundary>
  );
}
