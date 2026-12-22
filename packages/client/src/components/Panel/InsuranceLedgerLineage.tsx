import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionLedgerEntryKind } from '@vibisual/shared';
import { LEDGER_MANUAL_KINDS, ledgerKindKey, ledgerNumberParts, orderLedgerEntries } from '../../utils/sessionLedgerView.js';
import { InsuranceLedgerEntryRow } from './InsuranceLedgerEntryRow.js';
import { ChevronIcon, PlusIcon } from './ledgerIcons.js';
import { useSessionLedger, type LedgerEditRequest } from './useSessionLedger.js';

interface InsuranceLedgerLineageProps {
  projectName: string | null;
  lineageId: string;
  /** 방송된 색인의 `updatedAt` — 바뀌면 줄을 다시 받는다. */
  version: number | undefined;
  agentId?: string | null;
  subAgentId?: string | null;
  /** 빈 장부의 말 — `이 세션` 눈금은 무엇이 언제 여기 남는지까지 적는다. */
  emptyKey: string;
  /** 줄을 고친 뒤 원장(색인·눈금 숫자)을 다시 받는다. */
  onChanged: () => void;
}

/** §7.23 ⑤ 계보 하나 — 직접 적기 · 결정·금지 · 지시(최신부터) · 숫자 줄 · 지운 줄. */
export function InsuranceLedgerLineage({
  projectName, lineageId, version, agentId, subAgentId, emptyKey, onChanged,
}: InsuranceLedgerLineageProps): React.JSX.Element {
  const { t } = useTranslation();
  const ledger = useSessionLedger(projectName, lineageId, version, { agentId, subAgentId });
  const [busy, setBusy] = useState(false);
  const [showDeleted, setShowDeleted] = useState(false);
  const [adding, setAdding] = useState<{ kind: SessionLedgerEntryKind; text: string } | null>(null);
  const ordered = useMemo(() => orderLedgerEntries(ledger.entries), [ledger.entries]);
  const { edit } = ledger;

  const run = useCallback(async (req: LedgerEditRequest): Promise<boolean> => {
    setBusy(true);
    try {
      const ok = await edit(req);
      if (ok) onChanged();
      return ok;
    } finally {
      setBusy(false);
    }
  }, [edit, onChanged]);

  const live = ordered.rules.length + ordered.directives.length;
  const numbers = ledger.index ? ledgerNumberParts(ledger.index) : null;

  return (
    <div className="flex flex-col gap-1.5">
      {/* 직접 적기 — 결정·금지 한 줄. 지시는 큐로 보낸 말이 적히는 자리라 여기서 지어 넣지 않는다. */}
      {adding === null
        ? (
          <button
            type="button"
            onClick={() => setAdding({ kind: 'decision', text: '' })}
            className="inline-flex items-center gap-1 self-start rounded border border-gray-700 px-2 py-0.5 text-[12px] text-gray-300 hover:bg-white/[0.06] pointer-coarse:min-h-8"
          >
            <PlusIcon className="h-3 w-3" />{t('panel.insurance.ledger.add')}
          </button>
        )
        : (
          <div className="flex flex-col gap-1.5 rounded border border-gray-700/60 bg-gray-950/40 px-3 py-2">
            <div className="flex flex-wrap gap-1">
              {LEDGER_MANUAL_KINDS.map((k) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setAdding({ ...adding, kind: k })}
                  className={`rounded px-2 py-0.5 text-[12px] pointer-coarse:min-h-8 ${adding.kind === k ? 'bg-gray-600/70 font-semibold text-gray-100' : 'text-gray-400 hover:bg-white/[0.06]'}`}
                >
                  {t(ledgerKindKey(k))}
                </button>
              ))}
            </div>
            <textarea
              value={adding.text}
              autoFocus
              rows={2}
              placeholder={t('panel.insurance.ledger.addPlaceholder')}
              onChange={(e) => setAdding({ ...adding, text: e.target.value })}
              onKeyDown={(e) => { if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); setAdding(null); } }}
              className="w-full min-w-0 resize-y rounded border border-gray-700 bg-gray-950 px-2 py-1.5 text-xs text-gray-200 outline-none focus:border-blue-500"
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={busy || !adding.text.trim()}
                onClick={() => { void run({ op: 'add', kind: adding.kind, text: adding.text }).then((ok) => { if (ok) setAdding(null); }); }}
                className="rounded bg-blue-600/80 px-2 py-0.5 text-[12px] font-semibold text-white disabled:opacity-40 hover:bg-blue-500 pointer-coarse:min-h-8"
              >
                {t('panel.insurance.ledger.addSubmit')}
              </button>
              <button type="button" onClick={() => setAdding(null)} className="rounded border border-gray-700 px-2 py-0.5 text-[12px] text-gray-300 hover:bg-white/[0.06] pointer-coarse:min-h-8">
                {t('panel.insurance.ledger.cancel')}
              </button>
            </div>
          </div>
        )}

      {ledger.status === 'error' && <p className="text-[12px] text-amber-300">{t('panel.insurance.ledger.loadFailed')}</p>}
      {ledger.index?.missing && <p className="text-[12px] text-amber-300">{t('panel.insurance.ledger.missing')}</p>}
      {ledger.status !== 'loading' && live === 0 && (
        <p className="px-1 py-4 text-center text-[12px] leading-relaxed text-gray-500">{t(emptyKey)}</p>
      )}

      {ordered.rules.map((e) => <InsuranceLedgerEntryRow key={e.id} entry={e} busy={busy} onEdit={run} />)}
      {ordered.directives.map((e) => <InsuranceLedgerEntryRow key={e.id} entry={e} busy={busy} onEdit={run} />)}

      {/* 숫자가 말한다 — 밀린 것·못 적은 것을 숨기면 장부가 거짓말을 한다(§5.26 (K-d)). */}
      {numbers && (
        <p className="flex flex-wrap gap-x-2 gap-y-0.5 px-1 text-[12px] text-gray-500">
          {numbers.kinds.map((p) => <span key={p.key} className="tabular-nums">{t(p.key, { count: p.count })}</span>)}
          {numbers.losses.map((p) => <span key={p.key} className="tabular-nums text-amber-300/90">{t(p.key, { count: p.count })}</span>)}
          {numbers.allCarried && <span>{t('panel.insurance.ledger.count.allKept')}</span>}
          {ledger.briefChars !== null && ledger.briefChars > 0 && (
            <span className="tabular-nums">{t('panel.insurance.ledger.count.briefChars', { count: ledger.briefChars })}</span>
          )}
        </p>
      )}

      {ordered.deleted.length > 0 && (
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            onClick={() => setShowDeleted((v) => !v)}
            className="inline-flex items-center gap-1 self-start px-1 text-[12px] text-gray-500 hover:text-gray-300"
          >
            <ChevronIcon open={showDeleted} className="h-3 w-3" />
            {t('panel.insurance.ledger.deletedFold', { count: ordered.deleted.length })}
          </button>
          {showDeleted && ordered.deleted.map((e) => <InsuranceLedgerEntryRow key={e.id} entry={e} busy={busy} onEdit={run} />)}
        </div>
      )}
    </div>
  );
}
