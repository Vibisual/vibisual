import type { TFunction } from 'i18next';
import type { SkillSharingEntry } from '@vibisual/shared';
import { SKILL_PROVIDER_LABELS, type SkillProvider } from './IDESkillProviderTabs.js';
import type { SkillImportAction, SkillImportRowModel } from './IDESkillImportRow.js';
import { isImportBlocked, type EngineOnlySkill } from './skillImportList.js';

/** §5.5 #17-4 ④⑤ — 가져오기 탭 줄의 화면 모형(번역·동작 고르기). 줄 컴포넌트는 그리기만 한다. */

interface ImportRowContext {
  t: TFunction;
  /** 받는 엔진(이 에이전트). 원본은 그 반대다. */
  target: SkillProvider;
  source: SkillProvider;
  busyId: string | null;
  /** 읽는 중·다른 줄 가져오는 중·에이전트 없음 — 동작 줄만 잠근다(이유 펴기는 늘 된다). */
  locked: boolean;
  onUse: (entry: SkillSharingEntry) => void;
}

/** 출처 색 — 자기 엔진 칸과 같은 약속(프로젝트 emerald · 전역 sky · 플러그인 purple). */
const SCOPE_ACCENT: Record<SkillSharingEntry['scope'], string> = {
  project: 'text-emerald-400',
  global: 'text-sky-400',
};

function actionOf(entry: SkillSharingEntry, busy: boolean): SkillImportAction {
  if (busy) return 'busy';
  if (isImportBlocked(entry)) return 'why';
  return entry.status === 'shared' ? 'use' : 'import';
}

const ACTION_KEY: Record<SkillImportAction, string> = {
  import: 'ide.skillImport.actionImport',
  use: 'ide.skillImport.actionUse',
  why: 'ide.skillImport.actionWhy',
  busy: 'ide.skillImport.actionBusy',
};

/** 문제 코드 → 번역문. 모르는 코드는 상태에 맞는 일반 문장으로 떨어진다. */
function issueTexts(t: TFunction, status: SkillSharingEntry['status'], issues: readonly string[], targetLabel: string): { texts: string[]; fallback: string } {
  const fallback = status === 'conflict'
    ? t('ide.skillSharing.conflictHint')
    : t('ide.skillSharing.unsupportedHint', { provider: targetLabel });
  return { texts: issues.map((issue) => t(`ide.skillSharing.issues.${issue}`, { defaultValue: fallback })), fallback };
}

/** 방금 거절된 가져오기의 이유 한 줄(여러 개면 이어 붙인다). */
export function rejectionReason(
  t: TFunction, rejected: { status: 'conflict' | 'unsupported'; issues: readonly string[] }, targetLabel: string,
): string {
  const { texts, fallback } = issueTexts(t, rejected.status, rejected.issues, targetLabel);
  return texts.length > 0 ? texts.join(' ') : fallback;
}

export function importEntryRow(entry: SkillSharingEntry, ctx: ImportRowContext): SkillImportRowModel {
  const { t } = ctx;
  const blocked = isImportBlocked(entry);
  const action = actionOf(entry, ctx.busyId === entry.id);
  const sourceLabel = SKILL_PROVIDER_LABELS[ctx.source];
  const targetLabel = SKILL_PROVIDER_LABELS[ctx.target];
  const { texts: issues, fallback } = issueTexts(t, entry.status, entry.issues, targetLabel);
  const meta = [t(`ide.skillSharing.${entry.scope}`)];
  if (blocked) {
    meta.push(entry.status === 'conflict'
      ? t('ide.skillImport.statusConflict')
      : t('ide.skillImport.statusUnsupported', { provider: sourceLabel }));
  }
  const primaryLabel = blocked
    ? t('ide.skillImport.rowWhy', { name: entry.name })
    : entry.status === 'shared'
      ? t('ide.skillImport.rowUse', { name: entry.name })
      : t('ide.skillImport.rowImport', { name: entry.name, target: targetLabel });
  return {
    key: entry.id,
    name: entry.name,
    description: entry.description || undefined,
    accent: SCOPE_ACCENT[entry.scope],
    meta,
    noteCount: blocked ? 0 : issues.length,
    action,
    actionLabel: t(ACTION_KEY[action]),
    primaryLabel,
    details: blocked && issues.length === 0 ? [fallback] : issues,
    detailsTone: 'amber',
    path: entry.sourcePath,
    onPrimary: blocked ? undefined : () => { ctx.onUse(entry); },
    disabled: !blocked && ctx.locked,
  };
}

export function engineOnlyRow(skill: EngineOnlySkill, ctx: Pick<ImportRowContext, 't' | 'source'>): SkillImportRowModel {
  const { t } = ctx;
  const sourceLabel = SKILL_PROVIDER_LABELS[ctx.source];
  const plugin = skill.pluginName ?? sourceLabel;
  return {
    key: skill.key,
    name: skill.name,
    description: skill.description,
    accent: skill.kind === 'plugin' ? 'text-purple-400/80' : 'text-gray-400',
    meta: [skill.kind === 'system'
      ? t('ide.skillImport.scopeSystem', { provider: sourceLabel })
      : t('ide.skillImport.scopePlugin', { plugin })],
    noteCount: 0,
    action: 'why',
    actionLabel: t(ACTION_KEY.why),
    primaryLabel: t('ide.skillImport.rowWhy', { name: skill.name }),
    details: [skill.kind === 'system'
      ? t('ide.skillImport.onlySystem', { provider: sourceLabel })
      : t('ide.skillImport.onlyPlugin', { plugin })],
    detailsTone: 'gray',
  };
}
