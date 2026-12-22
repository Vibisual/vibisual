import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CompactMarker, SessionRolloverStatus, SubAgent } from '@vibisual/shared';
import { formatBytes, formatInsuranceTime, shortSessionId } from '../../utils/insuranceView.js';
import { lineageRows, rolloverLayerKey, rolloverReasonKey } from '../../utils/sessionLedgerView.js';
import { SlidersIcon } from './ledgerIcons.js';

interface InsuranceRolloverStatusProps {
  sub: Pick<SubAgent, 'id' | 'sessionId' | 'sessionLineage' | 'sessionLineageRetired' | 'rolloverFailedAt' | 'rolloverFrom'>;
  markers: readonly CompactMarker[] | undefined;
  onOpenTokenSaver: () => void;
  onOpenAgentSettings?: () => void;
}

const LINK = 'inline-flex items-center gap-1 rounded px-1.5 py-0.5 text-[12px] text-blue-300 hover:bg-white/[0.06] hover:text-blue-200 pointer-coarse:min-h-8';

/**
 * §7.23 ⑤ 교대 상태 한 줄(읽기 전용)과 계보 줄. 스위치는 여기 두지 않는다 — 한 값에 손잡이가 셋이면 어느 것이 이겼는지 모른다.
 * 판정은 서버가 `planSessionRollover` 로 낸 것을 그대로 적는다.
 */
export function InsuranceRolloverStatus({ sub, markers, onOpenTokenSaver, onOpenAgentSettings }: InsuranceRolloverStatusProps): React.JSX.Element {
  const { t } = useTranslation();
  const [status, setStatus] = useState<SessionRolloverStatus | null>(null);
  const [failed, setFailed] = useState(false);
  // 세션이 바뀌거나 교대가 걸리고 풀릴 때 다시 묻는다(열어 둔 창이 옛 사유를 말하지 않게).
  const refreshKey = `${sub.id}|${sub.sessionId ?? ''}|${sub.rolloverFrom ? 1 : 0}|${sub.rolloverFailedAt ?? 0}`;

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const res = await fetch(`/api/session-rollover/${encodeURIComponent(sub.id)}`);
        if (!res.ok) throw new Error(String(res.status));
        const data = await res.json() as { status?: SessionRolloverStatus };
        if (!alive) return;
        setStatus(data.status ?? null);
        setFailed(!data.status);
      } catch {
        if (alive) setFailed(true);
      }
    })();
    return () => { alive = false; };
  }, [sub.id, refreshKey]);

  const rows = useMemo(() => lineageRows(sub.sessionLineage, markers), [sub.sessionLineage, markers]);
  const reasonKey = status ? rolloverReasonKey(status) : null;

  return (
    <div className="flex flex-col gap-1.5 rounded border border-gray-700/60 bg-gray-950/30 px-3 py-2">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-gray-400">
        {status && (
          <span className="min-w-0">
            {t('panel.insurance.ledger.rollover.status', {
              state: t(status.switch.enabled ? 'panel.insurance.ledger.rollover.on' : 'panel.insurance.ledger.rollover.off'),
              layer: t(rolloverLayerKey(status.switch.layer)),
            })}
            {status.transcriptBytes !== null && (
              <span className="tabular-nums">
                {' · '}
                {t('panel.insurance.ledger.rollover.size', {
                  size: formatBytes(status.transcriptBytes),
                  threshold: formatBytes(status.switch.thresholdBytes),
                })}
              </span>
            )}
          </span>
        )}
        {failed && !status && <span className="text-amber-300">{t('panel.insurance.ledger.rollover.unavailable')}</span>}
        <span className="flex-1" />
        <button type="button" onClick={onOpenTokenSaver} className={LINK}>
          <SlidersIcon className="h-3 w-3" />{t('panel.insurance.ledger.rollover.linkGlobal')}
        </button>
        {onOpenAgentSettings && (
          <button type="button" onClick={onOpenAgentSettings} className={LINK}>
            <SlidersIcon className="h-3 w-3" />{t('panel.insurance.ledger.rollover.linkAgent')}
          </button>
        )}
      </div>
      {status?.rolling && <p className="text-[12px] text-emerald-300">{t('panel.insurance.ledger.rollover.rolling')}</p>}
      {reasonKey && <p className="text-[12px] leading-relaxed text-gray-500">{t(reasonKey)}</p>}

      {(rows.length > 0 || sub.rolloverFailedAt) && (
        <div className="flex flex-col gap-1 border-t border-gray-800 pt-1.5">
          <span className="text-[12px] font-semibold text-gray-500">{t('panel.insurance.ledger.lineage.title')}</span>
          {/* 교대 실패는 경고색 테두리 칩(빨강 ❌ — §5.26 (D) 색 규칙). */}
          {sub.rolloverFailedAt && (
            <span className="self-start rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[12px] font-semibold text-amber-300">
              {t('panel.insurance.ledger.lineage.failed', { at: formatInsuranceTime(sub.rolloverFailedAt) })}
            </span>
          )}
          {rows.map((r) => (
            <div key={`${r.sessionId}-${r.endedAt}`} className="flex flex-wrap items-center gap-1.5 text-[12px] text-gray-400">
              <span className="font-mono text-gray-300">{shortSessionId(r.sessionId)}</span>
              <span className="tabular-nums">{formatInsuranceTime(r.endedAt)}</span>
              {r.bytes !== undefined && <span className="tabular-nums">{formatBytes(r.bytes)}</span>}
              <span className="rounded border border-gray-600/60 bg-gray-700/40 px-1.5 py-0.5 font-semibold text-gray-400">
                {t(r.reason === 'clear' ? 'panel.insurance.ledger.lineage.clear' : 'panel.insurance.ledger.lineage.rollover')}
              </span>
              <span className={`rounded border px-1.5 py-0.5 font-semibold ${r.copy === 'mirrored' ? 'border-emerald-500/40 bg-emerald-500/10 text-emerald-300' : 'border-gray-600/60 bg-gray-700/40 text-gray-400'}`}>
                {t(r.copy === 'mirrored' ? 'panel.insurance.copyMirrored' : 'panel.insurance.copyIndexOnly')}
              </span>
            </div>
          ))}
          {(sub.sessionLineageRetired ?? 0) > 0 && (
            <span className="text-[12px] text-gray-500">{t('panel.insurance.ledger.lineage.retired', { count: sub.sessionLineageRetired })}</span>
          )}
        </div>
      )}
    </div>
  );
}
