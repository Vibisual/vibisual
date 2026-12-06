import { useTranslation } from 'react-i18next';

interface IDESkillSearchProps {
  value: string;
  onChange: (value: string) => void;
}

/** §5.5 #17-4 ① — 두 엔진 스킬 칸 공용 검색 칸. 보고 있는 탭에 걸리고 Esc 로 비운다. */
export function IDESkillSearch({ value, onChange }: IDESkillSearchProps): React.JSX.Element {
  const { t } = useTranslation();
  const label = t('ide.skills.searchPlaceholder');
  return (
    <div className="relative flex items-center">
      <svg
        viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
        className="pointer-events-none absolute left-2 h-3.5 w-3.5 text-gray-500" aria-hidden
      >
        <circle cx="11" cy="11" r="7" />
        <path d="m20 20-3.5-3.5" />
      </svg>
      <input
        type="text"
        value={value}
        onChange={(e) => { onChange(e.target.value); }}
        onKeyDown={(e) => {
          // 비어 있을 때의 Esc 는 바깥(창 닫기 등)에 넘긴다.
          if (e.key === 'Escape' && value) { e.stopPropagation(); onChange(''); }
        }}
        placeholder={label}
        aria-label={label}
        className="app-nodrag w-full rounded-md border border-gray-700/70 bg-gray-900/60 py-1 pl-7 pr-7 text-[12px] text-gray-200 placeholder:text-gray-600 focus:border-sky-500/50 focus:outline-none"
      />
      {value && (
        <button
          type="button"
          onClick={() => { onChange(''); }}
          title={t('ide.skills.searchClear')}
          aria-label={t('ide.skills.searchClear')}
          className="app-nodrag absolute right-1 flex h-5 w-5 items-center justify-center rounded text-gray-500 transition-colors hover:bg-gray-700/60 hover:text-gray-200 pointer-coarse:h-7 pointer-coarse:w-7"
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden>
            <path d="M18 6 6 18M6 6l12 12" />
          </svg>
        </button>
      )}
    </div>
  );
}
