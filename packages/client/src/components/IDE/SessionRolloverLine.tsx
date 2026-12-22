import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { formatBytes } from '../../utils/insuranceView.js';
import { FileSwitchIcon } from '../Panel/ledgerIcons.js';
import type { StreamSessionRollover } from './streamItems.js';

/**
 * §5.26 (P) ⑥ — 대화 사이 가는 줄 하나와 글 한 줄. 누르면 보험 팝업의 장부 갈피가 이 탭 눈금으로 열린다(§7.23).
 * 실패는 경고색이지 빨강이 아니다 — 명령은 옛 대화로 그대로 나갔다(§5.26 (D) 색 규칙).
 */
export const SessionRolloverLine = memo(function SessionRolloverLine({ item }: { item: StreamSessionRollover }): React.JSX.Element {
  const { t } = useTranslation();
  const openInsurance = useGraphStore((s) => s.setInsurancePopupOpen);
  const text = item.failed
    ? t('ide.streamRenderer.sessionRolloverFailed')
    : item.bytes !== undefined
      ? t('ide.streamRenderer.sessionRollover', { size: formatBytes(item.bytes) })
      : t('ide.streamRenderer.sessionRolloverNoSize');
  return (
    <div className="flex items-center gap-2 px-4 py-1.5 max-md:px-1.5">
      <span className={`h-px flex-1 ${item.failed ? 'bg-amber-500/40' : 'bg-gray-600/60'}`} />
      <button
        type="button"
        onClick={() => openInsurance(true, 'ledger')}
        title={t('ide.streamRenderer.sessionRolloverOpen')}
        className={`inline-flex min-w-0 max-w-[80%] items-center gap-1.5 rounded px-1.5 py-0.5 text-[12px] transition-colors hover:bg-white/[0.06] pointer-coarse:min-h-8 ${
          item.failed ? 'text-amber-300' : 'text-gray-400 hover:text-gray-200'}`}
      >
        <FileSwitchIcon className="h-3.5 w-3.5 shrink-0" />
        <span className="min-w-0 text-left">{text}</span>
      </button>
      <span className={`h-px flex-1 ${item.failed ? 'bg-amber-500/40' : 'bg-gray-600/60'}`} />
    </div>
  );
});
