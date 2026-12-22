import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProjectInsuranceLedger } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import {
  INSURANCE_SCOPE_LABEL_KEY,
  shortSessionId,
  type InsuranceScopeLevel,
  type InsuranceSessionScope,
} from '../../utils/insuranceView.js';
import {
  ledgerLineageLabel,
  ledgerLiveCount,
  scopedLedgerEntryCount,
  scopedLedgerIndexes,
  sessionScopeLineage,
} from '../../utils/sessionLedgerView.js';
import { InsuranceLedgerLineage } from './InsuranceLedgerLineage.js';
import { InsuranceRolloverStatus } from './InsuranceRolloverStatus.js';
import { ChevronIcon } from './ledgerIcons.js';

interface InsuranceLedgerTabProps {
  projectName: string | null;
  led: ProjectInsuranceLedger | undefined;
  level: InsuranceScopeLevel;
  scope: InsuranceSessionScope;
  levels: readonly InsuranceScopeLevel[];
  onWiden: (lv: InsuranceScopeLevel) => void;
  onChanged: () => void;
  onOpenTokenSaver: () => void;
  onOpenAgentSettings?: () => void;
}

/**
 * §7.23 ⑤ 장부 갈피 — `이 세션` 은 그 탭의 계보 하나를 펼쳐 두고(교대 상태·계보 줄 포함),
 * 넓힌 눈금은 계보마다 머리 한 줄(탭 이름·줄 수)로 접는다.
 */
export function InsuranceLedgerTab({
  projectName, led, level, scope, levels, onWiden, onChanged, onOpenTokenSaver, onOpenAgentSettings,
}: InsuranceLedgerTabProps): React.JSX.Element {
  const { t } = useTranslation();
  const subs = useGraphStore((s) => s.subAgents[scope.agentId]);
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());

  if (level === 'session') {
    const lineageId = sessionScopeLineage(scope);
    const sub = scope.subAgentId ? subs?.find((s) => s.id === scope.subAgentId) : undefined;
    const index = (led?.sessionLedgers ?? []).find((i) => i.lineageId === lineageId);
    const wider = levels.slice(levels.indexOf(level) + 1).find((lv) => scopedLedgerEntryCount(led, lv, scope) > 0);
    return (
      <div className="flex flex-col gap-2">
        {sub && (
          <InsuranceRolloverStatus
            sub={sub}
            markers={led?.markers}
            onOpenTokenSaver={onOpenTokenSaver}
            {...(onOpenAgentSettings ? { onOpenAgentSettings } : {})}
          />
        )}
        {lineageId && (
          <InsuranceLedgerLineage
            projectName={projectName}
            lineageId={lineageId}
            version={index?.updatedAt}
            agentId={scope.agentId}
            subAgentId={scope.subAgentId ?? null}
            emptyKey="panel.insurance.ledger.emptySession"
            onChanged={onChanged}
          />
        )}
        {wider && (!index || ledgerLiveCount(index) === 0) && (
          <button
            type="button"
            onClick={() => onWiden(wider)}
            className="self-center rounded border border-gray-700 px-2.5 py-1 text-[12px] text-gray-300 hover:bg-white/[0.06] pointer-coarse:min-h-8"
          >
            {t('panel.insurance.widenTo', { scope: t(INSURANCE_SCOPE_LABEL_KEY[wider]), count: scopedLedgerEntryCount(led, wider, scope) })}
          </button>
        )}
      </div>
    );
  }

  const indexes = scopedLedgerIndexes(led, level, scope);
  if (indexes.length === 0) {
    return <p className="px-1 py-6 text-center text-[12px] leading-relaxed text-gray-500">{t('panel.insurance.ledger.empty')}</p>;
  }
  const single = indexes.length === 1;
  return (
    <div className="flex flex-col gap-1.5">
      {indexes.map((idx) => {
        const expanded = single || open.has(idx.lineageId);
        const label = ledgerLineageLabel(idx, subs);
        return (
          <div key={idx.lineageId} className="flex flex-col gap-1.5 rounded border border-gray-700/40 px-2 py-1.5">
            <button
              type="button"
              disabled={single}
              onClick={() => setOpen((prev) => {
                const next = new Set(prev);
                if (next.has(idx.lineageId)) next.delete(idx.lineageId); else next.add(idx.lineageId);
                return next;
              })}
              className="flex min-w-0 items-center gap-1.5 text-left text-xs text-gray-200 disabled:cursor-default"
            >
              {!single && <ChevronIcon open={expanded} className="h-3 w-3 shrink-0 text-gray-500" />}
              <span className="min-w-0 truncate">{label ?? t('panel.insurance.ledger.untitledLineage')}</span>
              <span className="shrink-0 font-mono text-[12px] text-gray-500">{shortSessionId(idx.rootSessionId ?? idx.lineageId)}</span>
              <span className="shrink-0 text-[12px] tabular-nums text-gray-500">{t('panel.insurance.ledger.lineageCount', { count: ledgerLiveCount(idx) })}</span>
              {idx.missing && (
                <span className="shrink-0 rounded border border-amber-500/40 bg-amber-500/10 px-1.5 py-0.5 text-[12px] font-semibold text-amber-300">
                  {t('panel.insurance.ledger.missingChip')}
                </span>
              )}
            </button>
            {expanded && (
              <InsuranceLedgerLineage
                projectName={projectName}
                lineageId={idx.lineageId}
                version={idx.updatedAt}
                agentId={idx.agentId ?? null}
                subAgentId={idx.subAgentId ?? null}
                emptyKey="panel.insurance.ledger.empty"
                onChanged={onChanged}
              />
            )}
          </div>
        );
      })}
    </div>
  );
}
