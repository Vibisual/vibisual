import { useCallback, useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { refreshAvailableSkills, useAvailableSkills } from '../../hooks/useAvailableSkills.js';
import { useIDEPaneValue } from './idePane.js';
import { IDESkillsPane } from './IDESkillsPane.js';
import { IDESkillSharingSection } from './IDESkillSharingSection.js';
import { IDEClaudeSkillList } from './IDEClaudeSkillList.js';
import { SKILL_PROVIDER_LABELS, skillSharingCount, useSkillProviderTab } from './IDESkillProviderTabs.js';
import { useSkillSharing } from './useSkillSharing.js';
import { useSkillInsert } from './useSkillInsert.js';
import { useCodexOnlySkills } from './useEngineOnlySkills.js';
import { claudeSkillInsertText, claudeSkillMatches } from './claudeSkillList.js';

/**
 * §5.5 #17-4 — Claude 에이전트의 스킬 칸. Claude 탭(자기 스킬)이 첫째·기본이고, Codex 탭에서 가져온다.
 * 껍데기·묶음·줄은 Codex 칸과 같은 부품이다(①②③).
 */
export function IDEClaudeSkillsView({ agentId }: { agentId: string }): React.JSX.Element {
  const { t } = useTranslation();
  // 목록·횟수는 이 에이전트의 프로젝트 것만. 조회 키는 `agentId`(서버가 소속 인스턴스로 path 를 푼다).
  const projectName = useGraphStore((s) => s.agentProjects[agentId]);
  const { skills, order, favorites, loaded, failure } = useAvailableSkills(projectName, agentId);
  const seedSeenSkills = useGraphStore((s) => s.seedSeenSkills);
  const counts = useGraphStore((s) => (projectName ? (s.skillUsageCounts[projectName] ?? null) : null));
  const currentProjectPath = useGraphStore((s) => (projectName ? s.projects[projectName]?.path ?? null : null));
  const activeSessionId = useIDEPaneValue((o) => o.activeSessionId);
  const refreshCodexInventory = useGraphStore((s) => s.refreshCodexInventory);
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const insert = useSkillInsert(agentId, claudeSkillInsertText);

  // 처음 한 번 보이는 스킬을 전부 "본 것"으로 — 첫 로드에 전부 새 스킬로 깜빡이지 않게.
  useEffect(() => {
    if (loaded && skills.length > 0) seedSeenSkills(skills.map((s) => `${s.source}:${s.name}`));
  }, [loaded, skills, seedSeenSkills]);

  const [skillTab, setSkillTab] = useSkillProviderTab('claude', agentId);
  const sharing = useSkillSharing({ agentId, activeSessionId, provider: 'claude', onUse: insert, onShared: refreshAvailableSkills });
  const importing = skillTab !== 'claude';
  const codexOnly = useCodexOnlySkills(agentId, importing);
  const matchCount = useMemo(() => skills.filter((s) => claudeSkillMatches(s, query)).length, [skills, query]);

  const reload = useCallback(() => {
    if (importing) {
      sharing.refresh();
      void refreshCodexInventory(agentId, true, 'skills');
      return;
    }
    setRefreshing(true);
    void refreshAvailableSkills().finally(() => { setTimeout(() => { setRefreshing(false); }, 400); });
  }, [importing, sharing, refreshCodexInventory, agentId]);

  let body: React.ReactNode;
  if (importing) {
    body = <IDESkillSharingSection sharing={sharing} provider="claude" agentId={agentId} query={query} engineOnly={codexOnly} />;
  } else if (!loaded) {
    body = <p className="px-2 py-4 text-center text-[12px] text-gray-500">{t('ide.sidebar.skillsLoading')}</p>;
  } else if (failure !== null) {
    // 못 읽은 것은 "설치된 스킬 없음"이 아니다 — 사유를 적고, 머리줄 새로고침이 다시 읽는다.
    body = (
      <p className="mx-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-300">
        {t('ide.codex.readFailed', { reason: failure })}
      </p>
    );
  } else if (skills.length === 0) {
    body = <p className="px-2 py-4 text-center text-[12px] text-gray-500">{t('ide.sidebar.noSkills')}</p>;
  } else if (matchCount === 0) {
    body = <p className="px-2 py-2 text-[12px] text-gray-500">{t('ide.skills.noMatch', { query })}</p>;
  } else {
    body = (
      <>
        <IDEClaudeSkillList
          agentId={agentId} skills={skills} order={order} favorites={favorites} counts={counts}
          query={query} currentProjectPath={currentProjectPath} onInsert={insert}
        />
        <p className="px-2 pt-1 text-[12px] leading-snug text-gray-600">{t('ide.skills.ownHint', { other: SKILL_PROVIDER_LABELS.codex })}</p>
      </>
    );
  }

  return (
    <IDESkillsPane
      own="claude" tab={skillTab} onTabChange={setSkillTab}
      counts={{ claude: loaded && failure === null ? skills.length : null, codex: skillSharingCount(sharing) }}
      query={query} onQueryChange={setQuery}
      onReload={reload} reloading={importing ? sharing.loading : refreshing}
      reloadDisabled={importing && sharing.busyId !== null}
    >
      {body}
    </IDESkillsPane>
  );
}
