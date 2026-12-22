import { useTranslation } from 'react-i18next';
import { useScrollReveal } from '../../hooks/useScrollReveal.js';
import { streamItemRaw } from './streamItemRaw.js';
import { streamToggleProps, useStreamToggle } from './streamToggle.js';

interface StreamItemFailureProps {
  readonly itemId: string;
  readonly data: unknown;
}

/** §9 (F) — 그리지 못한 항목의 한 줄 안내와 [원문 보기]. 펼침은 다시 그려 보기·화면 밖 언마운트를 견뎌야 해서 공용 펼침 기억에 둔다. */
export function StreamItemFailure({ itemId, data }: StreamItemFailureProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, toggle] = useStreamToggle(`item-error:${itemId}`);
  const scrollReveal = useScrollReveal();
  return (
    <div data-stream-item-error="" className="my-1 rounded border border-amber-500/30 bg-amber-500/5 px-2 py-1 text-[12px]">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <svg className="h-3.5 w-3.5 flex-shrink-0 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <circle cx="12" cy="12" r="10" />
          <path d="M12 8v4M12 16h.01" />
        </svg>
        <span className="min-w-0 text-gray-300">{t('ide.streamItemError.message')}</span>
        <button
          type="button"
          onClick={toggle}
          {...streamToggleProps(open)}
          className="flex-shrink-0 rounded px-1.5 py-0.5 text-gray-400 underline underline-offset-2 hover:bg-gray-800 hover:text-gray-100 pointer-coarse:py-1.5"
        >
          {t(open ? 'ide.streamItemError.hideRaw' : 'ide.streamItemError.showRaw')}
        </button>
      </div>
      {open && (
        <pre className="scrollbar-thin mt-1 max-h-64 overflow-auto whitespace-pre-wrap break-words rounded bg-gray-950 p-2 text-[12px] text-gray-300" {...scrollReveal}>
          {streamItemRaw(data)}
        </pre>
      )}
    </div>
  );
}
