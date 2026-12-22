import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SessionLedgerEntry } from '@vibisual/shared';
import { formatInsuranceTime } from '../../utils/insuranceView.js';
import { ledgerKindKey, ledgerViaKey } from '../../utils/sessionLedgerView.js';
import { PencilIcon, PinIcon, RestoreIcon, TrashIcon } from './ledgerIcons.js';
import type { LedgerEditRequest } from './useSessionLedger.js';

interface InsuranceLedgerEntryRowProps {
  entry: SessionLedgerEntry;
  busy: boolean;
  onEdit: (req: LedgerEditRequest) => Promise<boolean>;
}

const CHIP = 'shrink-0 rounded border px-1.5 py-0.5 text-[12px] font-semibold';
const BTN = 'inline-flex shrink-0 items-center gap-1 rounded border border-gray-700 px-1.5 py-0.5 text-[12px] text-gray-300 disabled:opacity-40 hover:bg-white/[0.06] pointer-coarse:min-h-8';

/** §7.23 ⑤ 장부 한 줄 — 본문은 사용자·모델의 원문이라 번역하지 않는다. 지운 줄이면 되살리기 하나만 단다. */
export function InsuranceLedgerEntryRow({ entry, busy, onEdit }: InsuranceLedgerEntryRowProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [failed, setFailed] = useState(false);
  const deleted = !!entry.deletedAt;

  const run = async (req: LedgerEditRequest): Promise<void> => {
    const ok = await onEdit(req);
    setFailed(!ok);
    if (ok) { setDraft(null); setConfirmDelete(false); }
  };

  const meta = (
    <span className="flex shrink-0 flex-wrap items-center gap-1 text-[12px] text-gray-500">
      <span className="tabular-nums">{formatInsuranceTime(entry.at)}</span>
      <span className={`${CHIP} border-gray-600/60 bg-gray-700/40 text-gray-400`}>{t(ledgerViaKey(entry.origin.via))}</span>
    </span>
  );

  return (
    <div className={`flex flex-col gap-1 rounded border px-3 py-2 ${deleted ? 'border-gray-800 bg-gray-900/20 opacity-70' : 'border-gray-700/50 bg-gray-900/40'}`}>
      <div className="flex min-w-0 items-center gap-1.5">
        <span className={`${CHIP} ${entry.kind === 'directive' ? 'border-blue-500/40 bg-blue-500/10 text-blue-300' : 'border-violet-500/40 bg-violet-500/10 text-violet-300'}`}>
          {t(ledgerKindKey(entry.kind))}
        </span>
        {entry.pinned && <span className={`${CHIP} border-emerald-500/40 bg-emerald-500/10 text-emerald-300`}>{t('panel.insurance.ledger.pinned')}</span>}
        {entry.editedAt && <span className={`${CHIP} border-gray-600/60 bg-gray-700/40 text-gray-400`}>{t('panel.insurance.ledger.edited')}</span>}
        {entry.truncated && <span className={`${CHIP} border-amber-500/40 bg-amber-500/10 text-amber-300`} title={t('panel.insurance.ledger.truncatedTip')}>{t('panel.insurance.ledger.truncated')}</span>}
        <span className="flex-1" />
        {/* 좁은 창에서는 시각·출처를 본문 아래 줄로 내린다(§7.23 ⑤ UI 규약). */}
        <span className="box-compact:hidden">{meta}</span>
      </div>

      {draft === null
        ? (
          <button
            type="button"
            onClick={() => setOpen((v) => !v)}
            title={open ? t('panel.insurance.ledger.collapse') : t('panel.insurance.ledger.expand')}
            className={`whitespace-pre-wrap break-words text-left text-xs leading-relaxed text-gray-200 ${open ? '' : 'line-clamp-2'}`}
          >
            {entry.text}
          </button>
        )
        : (
          <textarea
            value={draft}
            autoFocus
            rows={Math.min(8, Math.max(2, draft.split('\n').length))}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              // 조합 중 Esc 는 IME 가 쓴다(§6 조합 입력 보호).
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) { e.stopPropagation(); setDraft(null); }
            }}
            aria-label={t('panel.insurance.ledger.editLabel')}
            className="w-full min-w-0 resize-y rounded border border-gray-700 bg-gray-950 px-2 py-1.5 text-xs text-gray-200 outline-none focus:border-blue-500"
          />
        )}

      <div className="hidden box-compact:block">{meta}</div>

      <div className="flex flex-wrap items-center gap-1.5">
        {deleted && (
          <button type="button" disabled={busy} onClick={() => { void run({ op: 'restore', id: entry.id }); }} className={BTN}>
            <RestoreIcon className="h-3 w-3" />{t('panel.insurance.ledger.restore')}
          </button>
        )}
        {!deleted && draft !== null && (
          <>
            <button
              type="button"
              disabled={busy || !draft.trim() || draft === entry.text}
              onClick={() => { void run({ op: 'edit', id: entry.id, text: draft }); }}
              className="shrink-0 rounded bg-blue-600/80 px-2 py-0.5 text-[12px] font-semibold text-white disabled:opacity-40 hover:bg-blue-500 pointer-coarse:min-h-8"
            >
              {t('panel.insurance.ledger.save')}
            </button>
            <button type="button" onClick={() => setDraft(null)} className={BTN}>{t('panel.insurance.ledger.cancel')}</button>
          </>
        )}
        {!deleted && draft === null && !confirmDelete && (
          <>
            <button type="button" disabled={busy} onClick={() => setDraft(entry.text)} className={BTN}>
              <PencilIcon className="h-3 w-3" />{t('panel.insurance.ledger.edit')}
            </button>
            <button type="button" disabled={busy} onClick={() => { void run({ op: entry.pinned ? 'unpin' : 'pin', id: entry.id }); }} className={BTN}>
              <PinIcon className="h-3 w-3" />{entry.pinned ? t('panel.insurance.ledger.unpin') : t('panel.insurance.ledger.pin')}
            </button>
            <button type="button" disabled={busy} onClick={() => setConfirmDelete(true)} className={BTN}>
              <TrashIcon className="h-3 w-3" />{t('panel.insurance.ledger.delete')}
            </button>
          </>
        )}
        {!deleted && confirmDelete && (
          <>
            <span className="text-[12px] text-amber-300">{t('panel.insurance.ledger.deleteConfirm')}</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => { void run({ op: 'delete', id: entry.id }); }}
              className="shrink-0 rounded bg-amber-600/80 px-2 py-0.5 text-[12px] font-semibold text-white disabled:opacity-40 hover:bg-amber-500 pointer-coarse:min-h-8"
            >
              {t('panel.insurance.ledger.delete')}
            </button>
            <button type="button" onClick={() => setConfirmDelete(false)} className={BTN}>{t('panel.insurance.ledger.cancel')}</button>
          </>
        )}
        {failed && <span className="text-[12px] text-amber-300">{t('panel.insurance.ledger.editFailed')}</span>}
      </div>
    </div>
  );
}
