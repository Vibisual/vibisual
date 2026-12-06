import { useTranslation } from 'react-i18next';
import type { PasteCompactionStats } from '@vibisual/shared';
import { formatTokens } from './contextInventoryView.js';

/** 둘째 줄에 적는 순서 — 대개 많이 아끼는 것부터. 0 인 항목은 적지 않는다. */
const STAT_LABELS: ReadonlyArray<readonly [keyof PasteCompactionStats, string]> = [
  ['escapes', 'ide.mainArea.pasteCompact.statEscapes'],
  ['overwrites', 'ide.mainArea.pasteCompact.statOverwrites'],
  ['repeatedLines', 'ide.mainArea.pasteCompact.statRepeatedLines'],
  ['blankLines', 'ide.mainArea.pasteCompact.statBlankLines'],
  ['trailing', 'ide.mainArea.pasteCompact.statTrailing'],
  ['indent', 'ide.mainArea.pasteCompact.statIndent'],
  ['invisibles', 'ide.mainArea.pasteCompact.statInvisibles'],
  ['spaces', 'ide.mainArea.pasteCompact.statSpaces'],
  ['recomposed', 'ide.mainArea.pasteCompact.statRecomposed'],
];

interface PasteCompactNoticeProps {
  beforeTokens: number;
  afterTokens: number;
  stats: PasteCompactionStats;
  /** 켜져 있을 때만 [끄기]가 선다 — 다시 켜는 곳은 입력칸 우클릭 메뉴다. */
  autoEnabled: boolean;
  onRestore: () => void;
  onTurnOff: () => void;
  onDismiss: () => void;
}

/** §5.5 #17 「붙여넣기 자동 압축」 (D) — 줄인 양과 걷은 것을 늘 보이게 적는다(터치엔 호버가 없다). */
export function PasteCompactNotice({
  beforeTokens, afterTokens, stats, autoEnabled, onRestore, onTurnOff, onDismiss,
}: PasteCompactNoticeProps): React.JSX.Element {
  const { t } = useTranslation();
  const percent = beforeTokens > 0 ? Math.max(0, Math.round((1 - afterTokens / beforeTokens) * 100)) : 0;
  const details = STAT_LABELS
    .filter(([stat]) => stats[stat] > 0)
    .map(([stat, key]) => t(key, { count: stats[stat] }));
  const buttonClass = 'rounded border border-gray-600 px-2 py-1 text-gray-300 transition-colors hover:bg-gray-800 hover:text-gray-100 pointer-coarse:py-1.5';
  return (
    <div role="status" data-paste-compact-notice="" className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] leading-relaxed text-gray-300">
      <svg viewBox="0 0 24 24" className="h-3.5 w-3.5 flex-shrink-0 text-emerald-400" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <polyline points="4 14 10 14 10 20" />
        <polyline points="20 10 14 10 14 4" />
        <line x1="14" y1="10" x2="21" y2="3" />
        <line x1="3" y1="21" x2="10" y2="14" />
      </svg>
      <span className="min-w-0 flex-1 basis-48">
        <span className="block">
          {t('ide.mainArea.pasteCompact.notice', { before: formatTokens(beforeTokens), after: formatTokens(afterTokens), percent })}
        </span>
        {details.length > 0 && <span className="block text-gray-500">{details.join(' · ')}</span>}
      </span>
      <button type="button" onClick={onRestore} title={t('ide.mainArea.pasteCompact.restoreTitle')} className={buttonClass}>
        {t('ide.mainArea.pasteCompact.restore')}
      </button>
      {autoEnabled && (
        <button type="button" onClick={onTurnOff} title={t('ide.mainArea.pasteCompact.turnOffTitle')} className={buttonClass}>
          {t('ide.mainArea.pasteCompact.turnOff')}
        </button>
      )}
      <button
        type="button"
        onClick={onDismiss}
        title={t('ide.mainArea.voiceErrDismiss')}
        aria-label={t('ide.mainArea.voiceErrDismiss')}
        className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-8 pointer-coarse:w-8"
      >
        <svg viewBox="0 0 24 24" className="h-3 w-3" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <line x1="18" y1="6" x2="6" y2="18" />
          <line x1="6" y1="6" x2="18" y2="18" />
        </svg>
      </button>
    </div>
  );
}
