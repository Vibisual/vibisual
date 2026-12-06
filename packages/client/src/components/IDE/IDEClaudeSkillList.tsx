import { useCallback, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import {
  deleteSkill, installPluginSkill, persistSkillFavorites, persistSkillOrder, type SkillInfo, type SkillOrder,
} from '../../hooks/useAvailableSkills.js';
import { IDESkillGroup, type SkillGroupTone } from './IDESkillGroup.js';
import { IDEClaudeSkillRow, type ClaudeSkillRowHandlers } from './IDEClaudeSkillRow.js';
import { groupClaudeSkills, type ClaudeSkillSource } from './claudeSkillList.js';

interface IDEClaudeSkillListProps {
  agentId: string;
  skills: SkillInfo[];
  order: SkillOrder;
  favorites: string[];
  counts: Readonly<Record<string, number>> | null;
  query: string;
  currentProjectPath: string | null;
  onInsert: (name: string) => void;
}

const GROUPS: { key: ClaudeSkillSource; labelKey: string; tone: SkillGroupTone }[] = [
  { key: 'project', labelKey: 'ide.skills.group.project', tone: 'emerald' },
  { key: 'global', labelKey: 'ide.skills.group.global', tone: 'sky' },
  { key: 'plugin', labelKey: 'ide.skills.group.plugin', tone: 'purple' },
];

/** §5.5 #17-4 — Claude 탭 목록(즐겨찾기 → 이 프로젝트 → 전역 → 플러그인). 같은 출처 안에서만 끌어 순서를 바꾼다. */
export function IDEClaudeSkillList(props: IDEClaudeSkillListProps): React.JSX.Element {
  const { t } = useTranslation();
  const { agentId, skills, order, favorites, counts, query, currentProjectPath, onInsert } = props;
  const seenSkills = useGraphStore((s) => s.seenSkills);
  const markSkillSeen = useGraphStore((s) => s.markSkillSeen);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [copyFor, setCopyFor] = useState<string | null>(null);
  const [liveDrag, setLiveDrag] = useState<{ type: ClaudeSkillSource; names: string[] } | null>(null);
  /** §5.5 #17-33 ⑦ — 깔고 있는 플러그인 스킬(그 줄만 잠근다) · 직전 실패 사유(삼키면 눌러도 조용하다). */
  const [pluginBusy, setPluginBusy] = useState<string | null>(null);
  const [pluginError, setPluginError] = useState<Record<string, string>>({});
  const dragName = useRef<string | null>(null);
  const searching = query.trim().length > 0;
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const groups = useMemo(
    () => groupClaudeSkills({ skills, favorites, order, counts, liveDrag, query }),
    [skills, favorites, order, counts, liveDrag, query],
  );

  const handlers = useMemo<ClaudeSkillRowHandlers>(() => ({
    insert: (s) => { markSkillSeen(`${s.source}:${s.name}`); onInsert(s.name); },
    toggleFavorite: (s) => {
      void persistSkillFavorites(favoriteSet.has(s.name) ? favorites.filter((n) => n !== s.name) : [...favorites, s.name]);
    },
    askDelete: (name) => { setConfirmDelete(name); if (name) setCopyFor(null); },
    remove: (s) => { setConfirmDelete(null); void deleteSkill(s.name, s.source); },
    toggleCopy: setCopyFor,
    fixPlugin: (s, action) => {
      if (!currentProjectPath || !s.pluginId) return;
      setPluginBusy(s.name);
      setPluginError((prev) => { const next = { ...prev }; delete next[s.name]; return next; });
      void installPluginSkill(currentProjectPath, s.pluginId, action).then((res) => {
        if (!res.ok) setPluginError((prev) => ({ ...prev, [s.name]: res.error ?? t('common.skillState.failedUnknown') }));
      }).finally(() => { setPluginBusy(null); });
    },
  }), [markSkillSeen, onInsert, favoriteSet, favorites, currentProjectPath, t]);

  // 검색 중에는 끌기를 끈다 — 걸러진 줄만으로 순서를 저장하면 숨은 스킬의 고정 순서가 지워진다.
  const dragFor = useCallback((type: ClaudeSkillSource, names: string[], name: string) => (searching ? undefined : {
    draggable: true,
    onDragStart: (e: React.DragEvent<HTMLLIElement>) => {
      dragName.current = name;
      setLiveDrag({ type, names });
      e.dataTransfer.effectAllowed = 'move';
      e.dataTransfer.setData('text/plain', name);
    },
    onDragOver: (e: React.DragEvent<HTMLLIElement>) => {
      const dragged = dragName.current;
      if (dragged === null) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      setLiveDrag((prev) => {
        if (!prev || prev.type !== type) return prev; // 출처가 다르면 무시(교차 이동 ❌).
        const next = [...prev.names];
        const from = next.indexOf(dragged);
        const to = next.indexOf(name);
        if (from < 0 || to < 0 || from === to) return prev;
        next.splice(from, 1);
        next.splice(to, 0, dragged);
        return { type, names: next };
      });
    },
    onDragEnd: () => {
      dragName.current = null;
      setLiveDrag((prev) => { if (prev) void persistSkillOrder(prev.type, prev.names); return null; });
    },
  }), [searching]);

  const row = (s: SkillInfo, names: string[] | null): React.JSX.Element => (
    <IDEClaudeSkillRow
      key={`${s.source}:${s.name}`}
      skill={s}
      count={counts?.[s.name] ?? 0}
      favorite={favoriteSet.has(s.name)}
      isNew={!seenSkills.keys[`${s.source}:${s.name}`]}
      confirming={confirmDelete === s.name}
      copying={copyFor === s.name}
      pluginBusy={pluginBusy === s.name}
      pluginError={pluginError[s.name]}
      agentId={agentId}
      currentProjectPath={currentProjectPath}
      handlers={handlers}
      drag={names ? dragFor(s.source, names, s.name) : undefined}
    />
  );

  return (
    <>
      <IDESkillGroup label={t('ide.skills.group.favorites')} count={groups.favorites.length} tone="amber" forceOpen={searching}>
        {groups.favorites.map((s) => row(s, null))}
      </IDESkillGroup>
      {GROUPS.map(({ key, labelKey, tone }) => {
        const list = groups[key];
        const names = list.map((s) => s.name);
        return (
          <IDESkillGroup key={key} label={t(labelKey)} count={list.length} tone={tone} forceOpen={searching}>
            {list.map((s) => row(s, names))}
          </IDESkillGroup>
        );
      })}
    </>
  );
}
