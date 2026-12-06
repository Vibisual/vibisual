import { useTranslation } from 'react-i18next';
import type { SkillInfo } from '../../hooks/useAvailableSkills.js';
import { SkillStateTag } from '../SkillStateTag.js';
import { IDESkillRow } from './IDESkillRow.js';
import { IDESkillIconButton } from './IDESkillIconButton.js';
import { IDESkillCopyPanel } from './IDESkillCopyPanel.js';
import { CloseGlyph, CopyGlyph, StarGlyph } from './skillGlyphs.js';

/** 출처 색 — project emerald · global sky · plugin purple(가져오기 탭도 같은 약속). */
const ACCENT: Record<SkillInfo['source'], string> = {
  project: 'text-emerald-400',
  global: 'text-sky-400',
  plugin: 'text-purple-400',
};

export interface ClaudeSkillRowHandlers {
  insert: (skill: SkillInfo) => void;
  toggleFavorite: (skill: SkillInfo) => void;
  askDelete: (name: string | null) => void;
  remove: (skill: SkillInfo) => void;
  toggleCopy: (name: string | null) => void;
  fixPlugin: (skill: SkillInfo, action: 'install' | 'enable') => void;
}

interface IDEClaudeSkillRowProps {
  skill: SkillInfo;
  count: number;
  favorite: boolean;
  isNew: boolean;
  confirming: boolean;
  copying: boolean;
  pluginBusy: boolean;
  pluginError?: string | undefined;
  agentId: string;
  currentProjectPath: string | null;
  handlers: ClaudeSkillRowHandlers;
  drag?: Pick<React.LiHTMLAttributes<HTMLLIElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragEnd'>;
}

/** §5.5 #17-4 — Claude 스킬 한 줄(클릭 삽입 · 별 · 복사/가져오기 · 프로젝트 스킬 삭제 2-step · 플러그인 상태). */
export function IDEClaudeSkillRow({
  skill: s, count, favorite, isNew, confirming, copying, pluginBusy, pluginError, agentId, currentProjectPath, handlers, drag,
}: IDEClaudeSkillRowProps): React.JSX.Element {
  const { t } = useTranslation();
  const open = confirming || copying;
  // 전역·플러그인 스킬은 이 손잡이의 주 용도가 "이 프로젝트로 가져오기"다(⑦).
  const copyLabel = s.source === 'project' ? t('ide.sidebar.copySkillTitle') : t('ide.sidebar.copySkillImportTitle');
  return (
    <IDESkillRow
      token={`/${s.name}`}
      accent={ACCENT[s.source]}
      description={s.description}
      tooltip={open ? undefined : s.description}
      isNew={isNew}
      newLabel={t('ide.sidebar.newSkill')}
      title={open ? undefined : s.description}
      onActivate={() => { if (!open) handlers.insert(s); }}
      drag={drag}
      badges={(
        <>
          {s.source === 'plugin' && s.pluginName && (
            <span className="flex-shrink-0 rounded bg-purple-500/15 px-1 py-0.5 text-[12px] uppercase tracking-wide text-purple-400/80">
              {s.pluginName}
            </span>
          )}
          {/* §5.5 #17-33 ⑦ — 상태 넷(켜짐/꺼짐/다른 프로젝트/미설치)을 다 적는다. 판정·처방은 `SkillStateTag` 안에서만. */}
          <SkillStateTag skill={s} busy={pluginBusy} error={pluginError} onFix={(action) => { handlers.fixPlugin(s, action); }} />
        </>
      )}
      actions={(
        <>
          {count > 0 && (
            <span className="mr-0.5 flex-shrink-0 rounded bg-blue-500/15 px-1 py-0.5 font-mono text-[12px] font-semibold text-blue-300/90">{count}×</span>
          )}
          <IDESkillIconButton
            label={favorite ? t('ide.sidebar.favoriteRemove') : t('ide.sidebar.favoriteAdd')}
            onClick={() => { handlers.toggleFavorite(s); }}
            pinned={favorite}
            tone="amber"
          >
            <StarGlyph filled={favorite} />
          </IDESkillIconButton>
          {!confirming && (
            <IDESkillIconButton label={copyLabel} onClick={() => { handlers.askDelete(null); handlers.toggleCopy(copying ? null : s.name); }} pinned={copying} tone="sky">
              <CopyGlyph />
            </IDESkillIconButton>
          )}
          {s.source === 'project' && !confirming && (
            <IDESkillIconButton label={t('ide.sidebar.deleteSkillTitle')} onClick={() => { handlers.askDelete(s.name); }} tone="red">
              <CloseGlyph />
            </IDESkillIconButton>
          )}
        </>
      )}
      replaceDescription={confirming ? (
        <div className="mt-1 flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
          <span className="min-w-0 truncate text-[12px] text-red-300/90">{t('ide.sidebar.deleteSkillConfirm')}</span>
          <button
            type="button"
            draggable={false}
            onClick={(e) => { e.stopPropagation(); handlers.remove(s); }}
            className="ml-auto flex-shrink-0 rounded bg-red-500/20 px-1.5 py-0.5 text-[12px] font-semibold text-red-300 transition-colors hover:bg-red-500/30"
          >
            {t('ide.sidebar.deleteSkillYes')}
          </button>
          <button
            type="button"
            draggable={false}
            onClick={(e) => { e.stopPropagation(); handlers.askDelete(null); }}
            className="flex-shrink-0 rounded bg-gray-600/40 px-1.5 py-0.5 text-[12px] font-medium text-gray-300 transition-colors hover:bg-gray-600/60"
          >
            {t('ide.sidebar.deleteSkillNo')}
          </button>
        </div>
      ) : undefined}
      extra={copying ? (
        <IDESkillCopyPanel skill={s} agentId={agentId} currentProjectPath={currentProjectPath} onClose={() => { handlers.toggleCopy(null); }} />
      ) : undefined}
    />
  );
}
