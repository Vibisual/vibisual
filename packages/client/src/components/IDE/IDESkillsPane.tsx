import { useTranslation } from 'react-i18next';
import { ScrollFade } from '../ScrollFade.js';
import { IDESkillProviderTabs, SKILL_PROVIDER_LABELS, type SkillProvider } from './IDESkillProviderTabs.js';
import { IDESkillSearch } from './IDESkillSearch.js';

interface IDESkillsPaneProps {
  /** 이 에이전트의 엔진 — 첫째 탭. */
  own: SkillProvider;
  tab: SkillProvider;
  onTabChange: (tab: SkillProvider) => void;
  counts: Record<SkillProvider, number | null>;
  query: string;
  onQueryChange: (value: string) => void;
  /** 보고 있는 탭의 목록을 다시 읽는다(손잡이는 하나). */
  onReload: () => void;
  reloading: boolean;
  reloadDisabled?: boolean;
  children: React.ReactNode;
}

/**
 * §5.5 #17-4 ① — Claude·Codex 스킬 칸의 같은 껍데기(제목 + 새로고침 · 엔진 탭 · 검색 · 스크롤 본문).
 * 두 칸이 따로 그리면 같은 물건이 엔진마다 다른 얼굴이 된다.
 */
export function IDESkillsPane({
  own, tab, onTabChange, counts, query, onQueryChange, onReload, reloading, reloadDisabled = false, children,
}: IDESkillsPaneProps): React.JSX.Element {
  const { t } = useTranslation();
  const reloadLabel = tab === own
    ? t('ide.sidebar.refreshSkills')
    : t('ide.skillImport.reload', { provider: SKILL_PROVIDER_LABELS[tab] });
  return (
    <div className="flex h-full min-h-0 flex-1 flex-col">
      <div className="flex flex-shrink-0 flex-wrap items-center gap-1 px-3 pb-1 pt-2">
        <span className="min-w-0 flex-1 truncate text-[12px] font-semibold uppercase tracking-wider text-gray-500">
          {t('ide.activityBar.skills')}
        </span>
        <button
          type="button"
          data-skill-reload
          onClick={onReload}
          disabled={reloadDisabled}
          title={reloadLabel}
          aria-label={reloadLabel}
          className="app-nodrag flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-gray-500 transition-colors hover:bg-gray-700/60 hover:text-gray-200 disabled:opacity-50 pointer-coarse:h-8 pointer-coarse:w-8"
        >
          <svg
            viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"
            className={`h-3.5 w-3.5 ${reloading ? 'animate-spin' : ''}`} aria-hidden
          >
            <path d="M21 12a9 9 0 1 1-2.64-6.36" />
            <path d="M21 3v6h-6" />
          </svg>
        </button>
      </div>
      <div className="flex flex-shrink-0 flex-col gap-1.5 px-2 pb-1.5">
        <IDESkillProviderTabs own={own} active={tab} onChange={onTabChange} counts={counts} />
        <IDESkillSearch value={query} onChange={onQueryChange} />
      </div>
      <ScrollFade fill className="min-h-0 flex-1">
        <div className="flex flex-col gap-1.5 px-1.5 pb-3 pt-0.5">{children}</div>
      </ScrollFade>
    </div>
  );
}
