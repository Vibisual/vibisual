import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { CodexSkillEntry, CodexSkillSource } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { useAvailableSkills, persistSkillFavorites } from '../../hooks/useAvailableSkills.js';
import { useIDEPaneValue } from './idePane.js';
import { useCodexInventory } from './useCodexInventory.js';
import { IDESkillsPane } from './IDESkillsPane.js';
import { IDESkillGroup, type SkillGroupTone } from './IDESkillGroup.js';
import { IDESkillRow } from './IDESkillRow.js';
import { IDESkillIconButton } from './IDESkillIconButton.js';
import { StarGlyph } from './skillGlyphs.js';
import { IDESkillSharingSection } from './IDESkillSharingSection.js';
import { useSkillSharing } from './useSkillSharing.js';
import { SKILL_PROVIDER_LABELS, skillSharingCount, useSkillProviderTab } from './IDESkillProviderTabs.js';
import { useSkillInsert } from './useSkillInsert.js';
import { useClaudeOnlySkills } from './useEngineOnlySkills.js';
import {
  codexFavoriteNames, codexSkillInsertText, codexSkillSourceOf, groupCodexSkills, toggleCodexFavorite,
} from './codexSkillList.js';

/** 출처 색 — Claude 칸과 같은 자리(내가 넣은 것 emerald · 기본 sky · 플러그인 purple). */
const ACCENT: Record<CodexSkillSource, string> = { user: 'text-emerald-400', system: 'text-sky-400', plugin: 'text-purple-400' };

const GROUPS: { key: CodexSkillSource; labelKey: string; tone: SkillGroupTone }[] = [
  { key: 'user', labelKey: 'ide.skills.group.user', tone: 'emerald' },
  { key: 'system', labelKey: 'ide.skills.group.system', tone: 'sky' },
  { key: 'plugin', labelKey: 'ide.skills.group.plugin', tone: 'purple' },
];

/**
 * §5.25 (M-1) · §5.5 #17-4 — Codex 에이전트의 스킬 칸. Codex 탭(자기 스킬)이 첫째·기본이고 Claude 탭에서 가져온다.
 * 홈만 읽으면 대부분 빠진다(실측 15개 중 홈 3 · 기본 5 · 플러그인 7) — 목록은 Codex 가 신고한 것이다.
 * 없는 권한(삭제·복사·순서·횟수)의 손잡이는 만들지 않는다.
 */
export const IDECodexSkillsView = memo(function IDECodexSkillsView(): React.JSX.Element {
  const { t } = useTranslation();
  const { inventory, agentId } = useCodexInventory('skills');
  const skills = useMemo(() => inventory?.skills ?? [], [inventory]);
  const [query, setQuery] = useState('');
  const [reloading, setReloading] = useState(false);
  // 즐겨찾기는 Claude 와 같은 저장고를 `codex:` 접두로 나눠 쓴다. 같은 목록이 「Claude 전용」 줄(⑤)도 준다.
  const { favorites, skills: claudeSkills } = useAvailableSkills(null, agentId);
  const favoriteNames = useMemo(() => codexFavoriteNames(favorites), [favorites]);
  const favoriteSet = useMemo(() => new Set(favoriteNames), [favoriteNames]);
  const groups = useMemo(() => groupCodexSkills(skills, favoriteNames, query), [skills, favoriteNames, query]);
  const activeSessionId = useIDEPaneValue((o) => o.activeSessionId);
  const refreshInventory = useGraphStore((s) => s.refreshCodexInventory);
  const insert = useSkillInsert(agentId, codexSkillInsertText);
  const refreshSkills = useCallback(() => refreshInventory(agentId ?? undefined, true, 'skills'), [agentId, refreshInventory]);
  const searching = query.trim().length > 0;

  const [skillTab, setSkillTab] = useSkillProviderTab('codex', agentId ?? '');
  const sharing = useSkillSharing({ agentId, activeSessionId, provider: 'codex', onUse: insert, onShared: refreshSkills });
  const importing = skillTab !== 'codex';
  const claudeOnly = useClaudeOnlySkills(claudeSkills);

  const reload = useCallback(() => {
    if (importing) { sharing.refresh(); return; }
    setReloading(true);
    void Promise.resolve(refreshSkills()).finally(() => { setReloading(false); });
  }, [importing, sharing, refreshSkills]);

  const row = (s: CodexSkillEntry): React.JSX.Element => {
    const source = codexSkillSourceOf(s);
    const favorite = favoriteSet.has(s.name);
    return (
      <IDESkillRow
        key={s.path}
        token={`$${s.name}`}
        accent={ACCENT[source]}
        description={s.description}
        tooltip={s.description}
        title={s.description ?? s.path}
        onActivate={() => { insert(s.name); }}
        badges={source === 'plugin' && s.pluginName ? (
          <span className="flex-shrink-0 rounded bg-purple-500/15 px-1 py-0.5 text-[12px] uppercase tracking-wide text-purple-400/80">{s.pluginName}</span>
        ) : undefined}
        actions={(
          <IDESkillIconButton
            label={favorite ? t('ide.sidebar.favoriteRemove') : t('ide.sidebar.favoriteAdd')}
            onClick={() => { void persistSkillFavorites(toggleCodexFavorite(favorites, s.name)); }}
            pinned={favorite}
            tone="amber"
          >
            <StarGlyph filled={favorite} />
          </IDESkillIconButton>
        )}
      />
    );
  };

  let body: React.ReactNode;
  if (importing) {
    body = <IDESkillSharingSection sharing={sharing} provider="codex" agentId={agentId} query={query} engineOnly={claudeOnly} />;
  } else if (inventory === null) {
    // 아직 못 읽었다 — 비어 있다와 다른 말이다.
    body = <p className="px-2 py-4 text-center text-[12px] text-gray-500">{t('ide.codex.loading')}</p>;
  } else {
    // 서버는 못 읽은 갈래를 "빈 목록 + 사유"로 보낸다 — 사유가 빈 목록 안내보다 먼저다(§5.5 #17-4 ③).
    const error = inventory.errors?.skills;
    body = (
      <>
        {error && (
          <p className="mx-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-300">
            {t('ide.codex.readFailed', { reason: error })}
          </p>
        )}
        {groups.total === 0 ? (
          error ? null : <p className="px-2 py-4 text-center text-[12px] text-gray-500">{t('ide.codex.skills.empty')}</p>
        ) : groups.shown === 0 ? (
          <p className="px-2 py-2 text-[12px] text-gray-500">{t('ide.skills.noMatch', { query })}</p>
        ) : (
          <>
            <IDESkillGroup label={t('ide.skills.group.favorites')} count={groups.favorites.length} tone="amber" forceOpen={searching}>
              {groups.favorites.map(row)}
            </IDESkillGroup>
            {GROUPS.map(({ key, labelKey, tone }) => (
              <IDESkillGroup key={key} label={t(labelKey)} count={groups[key].length} tone={tone} forceOpen={searching}>
                {groups[key].map(row)}
              </IDESkillGroup>
            ))}
            <p className="px-2 pt-1 text-[12px] leading-snug text-gray-600">{t('ide.skills.ownHint', { other: SKILL_PROVIDER_LABELS.claude })}</p>
          </>
        )}
      </>
    );
  }

  return (
    <IDESkillsPane
      own="codex" tab={skillTab} onTabChange={setSkillTab}
      // 못 읽었으면 개수를 모른다 — 서버는 그때 빈 목록을 보내므로 그대로 적으면 "Codex 0" 이 된다.
      counts={{ codex: inventory && !inventory.errors?.skills ? groups.total : null, claude: skillSharingCount(sharing) }}
      query={query} onQueryChange={setQuery}
      onReload={reload} reloading={importing ? sharing.loading : reloading}
      reloadDisabled={importing && sharing.busyId !== null}
    >
      {body}
    </IDESkillsPane>
  );
});
