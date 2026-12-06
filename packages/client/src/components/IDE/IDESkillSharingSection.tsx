import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkillSharingState } from './useSkillSharing.js';
import { SKILL_PROVIDER_LABELS, otherSkillProvider, type SkillProvider } from './IDESkillProviderTabs.js';
import { IDESkillGroup } from './IDESkillGroup.js';
import { IDESkillImportRow } from './IDESkillImportRow.js';
import { groupSkillImports, type EngineOnlySkill } from './skillImportList.js';
import { engineOnlyRow, importEntryRow, rejectionReason } from './skillImportRows.js';
import { claudeSkillInsertText } from './claudeSkillList.js';
import { codexSkillInsertText } from './codexSkillList.js';

interface IDESkillSharingSectionProps {
  /** 부모가 `useSkillSharing` 으로 쥔 상태 — 탭 개수와 머리줄 새로고침이 같은 한 벌을 본다. */
  sharing: SkillSharingState;
  /** 받는 쪽(지금 에이전트의 엔진). 원본은 그 반대 엔진이다. */
  provider: SkillProvider;
  agentId: string | null;
  query?: string;
  /** 상대 엔진에만 있어 가져오지 않는 스킬. `null`·없음이면 모른다 — 묶음을 그리지 않는다. */
  engineOnly?: readonly EngineOnlySkill[] | null;
}

/**
 * §5.5 #17-4 ④⑤ · §5.25 (M-1) — 상대 엔진 스킬 가져오기. 줄을 누르면 끝난다(가져오기 → 입력창).
 * 제목·새로고침은 칸 머리줄이 갖는다(같은 손잡이 두 벌 ❌).
 */
export function IDESkillSharingSection(props: IDESkillSharingSectionProps): React.JSX.Element {
  const { t } = useTranslation();
  const { skills, loading, busyId, error, used, rejected, refresh, useSkill } = props.sharing;
  const source = otherSkillProvider(props.provider);
  const sourceLabel = SKILL_PROVIDER_LABELS[source];
  const query = props.query ?? '';
  const searching = query.trim().length > 0;
  const groups = useMemo(
    () => groupSkillImports(skills, props.engineOnly ?? [], query),
    [skills, props.engineOnly, query],
  );
  const ctx = {
    t, target: props.provider, source, busyId,
    locked: loading || busyId !== null || !props.agentId,
    onUse: (entry: Parameters<typeof useSkill>[0]) => { void useSkill(entry); },
  };
  const token = (name: string): string => (props.provider === 'claude' ? claudeSkillInsertText(name) : codexSkillInsertText(name)).trim();

  return (
    <section className="flex flex-col gap-1.5" aria-label={t('ide.skillImport.tab', { provider: sourceLabel })}>
      <p className="px-2 pt-0.5 text-[12px] leading-snug text-gray-500">
        {t('ide.skillImport.intro', { source: sourceLabel, target: SKILL_PROVIDER_LABELS[props.provider] })}
      </p>
      {loading && <p role="status" className="px-2 py-2 text-[12px] text-gray-400">{t('ide.skillImport.loading', { provider: sourceLabel })}</p>}
      {error && (
        <div role="alert" className="mx-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-300">
          <p>{t(error.action === 'load' ? 'ide.skillImport.loadFailed' : 'ide.skillImport.importFailed', {
            provider: sourceLabel,
            reason: error.invalidResponse ? t('ide.skillSharing.invalidResponse') : error.reason,
          })}</p>
          {error.action === 'load' && (
            <button type="button" onClick={refresh} className="app-nodrag mt-1 rounded border border-amber-500/30 px-2 py-0.5 text-amber-200 transition-colors hover:bg-amber-500/15">
              {t('ide.skillSharing.retry')}
            </button>
          )}
        </div>
      )}
      {used && (
        <p role="status" className="mx-1 rounded-md border border-emerald-500/20 bg-emerald-500/10 px-2 py-1.5 text-[12px] text-emerald-300">
          {t(used.imported ? 'ide.skillImport.done' : 'ide.skillImport.usedDone', { token: token(used.name) })}
        </p>
      )}
      {/* 거절된 줄은 접힌 「가져올 수 없음」으로 옮겨 간다 — 눌렀는데 말없이 사라지지 않게 이유를 여기 적는다. */}
      {rejected && (
        <p role="alert" className="mx-1 rounded-md border border-amber-500/20 bg-amber-500/10 px-2 py-1.5 text-[12px] text-amber-300">
          {t('ide.skillImport.rejected', { name: rejected.name, reason: rejectionReason(t, rejected, SKILL_PROVIDER_LABELS[props.provider]) })}
        </p>
      )}
      {!loading && !error && skills.length === 0 && !searching && (
        <p className="px-2 py-2 text-[12px] text-gray-500">{t('ide.skillImport.empty', { provider: sourceLabel })}</p>
      )}
      {!loading && searching && groups.shown === 0 && (
        <p className="px-2 py-2 text-[12px] text-gray-500">{t('ide.skills.noMatch', { query })}</p>
      )}
      <IDESkillGroup label={t('ide.skillImport.groupReady')} count={groups.ready.length} tone="sky">
        {groups.ready.map((entry) => <IDESkillImportRow key={entry.id} row={importEntryRow(entry, ctx)} />)}
      </IDESkillGroup>
      <IDESkillGroup label={t('ide.skillImport.groupImported')} count={groups.imported.length} tone="emerald">
        {groups.imported.map((entry) => <IDESkillImportRow key={entry.id} row={importEntryRow(entry, ctx)} />)}
      </IDESkillGroup>
      <IDESkillGroup label={t('ide.skillImport.groupBlocked')} count={groups.blocked.length} tone="amber" defaultOpen={false} forceOpen={searching}>
        {groups.blocked.map((entry) => <IDESkillImportRow key={entry.id} row={importEntryRow(entry, ctx)} />)}
      </IDESkillGroup>
      <IDESkillGroup
        label={t('ide.skillImport.groupEngineOnly', { provider: sourceLabel })}
        count={groups.engineOnly.length} tone="gray" defaultOpen={false} forceOpen={searching}
        note={t('ide.skillImport.engineOnlyNote', { provider: sourceLabel })}
      >
        {groups.engineOnly.map((skill) => <IDESkillImportRow key={skill.key} row={engineOnlyRow(skill, { t, source })} />)}
      </IDESkillGroup>
    </section>
  );
}
