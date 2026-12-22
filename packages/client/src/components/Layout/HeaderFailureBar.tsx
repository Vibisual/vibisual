import { useTranslation } from 'react-i18next';
import { isPackagedDesktop } from '../../transport/index.js';
import { isMac } from '../../utils/platform.js';
import type { AreaFailure } from './AreaErrorBoundary.js';

/** §9 — 헤더 자리의 복구 줄. 높이와 OS 창 단추 자리(mac 왼쪽 · Windows·Linux 오른쪽)를 `Header` 와 같게 둬 창을 옮기고 닫을 수 있다. */
export function HeaderFailureBar({ failure }: { failure: AreaFailure }): React.JSX.Element {
  const { t } = useTranslation();
  const controls = isPackagedDesktop() ? (isMac() ? 'pl-20 pr-1' : 'pl-3 pr-36') : 'px-3';
  return (
    <header role="alert" className={`app-drag relative z-header flex h-9 flex-shrink-0 items-center gap-3 bg-vb-titlebar ${controls}`}>
      <span className="app-drag-label min-w-0 truncate text-[12px] text-gray-200">{t('common.areaError.title')}</span>
      <button
        type="button"
        data-area-action="retry"
        onClick={failure.retry}
        className="app-nodrag flex-shrink-0 rounded bg-blue-600 px-2 py-0.5 text-[12px] font-medium text-white hover:bg-blue-500"
      >
        {t('common.appError.retry')}
      </button>
    </header>
  );
}
