import { describe, expect, it, vi } from 'vitest';
import type { TFunction } from 'i18next';
import type { SkillSharingEntry } from '@vibisual/shared';
import { engineOnlyRow, importEntryRow, rejectionReason } from './skillImportRows.js';

/** §5.5 #17-4 ④⑤ — 가져오기 줄의 동작 고르기(가져오기·사용·이유·진행 중)와 잠금 규칙. */
const t = ((key: string, options?: { defaultValue?: string }) => (key.startsWith('ide.skillSharing.issues.unknown') ? options?.defaultValue ?? key : key)) as unknown as TFunction;
const base: SkillSharingEntry = {
  id: 'id-1', name: 'review', description: 'Review code', sourceProvider: 'codex', scope: 'project',
  sourcePath: '/project/.agents/skills/review', status: 'available', issues: [],
};
const ctx = (overrides: Partial<Parameters<typeof importEntryRow>[1]> = {}): Parameters<typeof importEntryRow>[1] => ({
  t, target: 'claude', source: 'codex', busyId: null, locked: false, onUse: vi.fn(), ...overrides,
});

describe('import rows', () => {
  it('imports an available skill on the row action and counts advisory notes without spelling them out', () => {
    const onUse = vi.fn();
    const row = importEntryRow({ ...base, issues: ['tool-dependency', 'provider-path'] }, ctx({ onUse }));
    expect(row.action).toBe('import');
    expect(row.actionLabel).toBe('ide.skillImport.actionImport');
    expect(row.noteCount).toBe(2);
    expect(row.details).toEqual(['ide.skillSharing.issues.tool-dependency', 'ide.skillSharing.issues.provider-path']);
    expect(row.meta).toEqual(['ide.skillSharing.project']);
    expect(row.path).toBe('/project/.agents/skills/review');
    row.onPrimary?.();
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ id: 'id-1' }));
  });

  it('offers Use for an imported skill and shows progress on the row being imported', () => {
    expect(importEntryRow({ ...base, status: 'shared' }, ctx()).action).toBe('use');
    const busy = importEntryRow(base, ctx({ busyId: 'id-1', locked: true }));
    expect(busy.action).toBe('busy');
    expect(busy.disabled).toBe(true);
  });

  it('never lets a blocked row act — it opens the reason instead, even while another row is busy', () => {
    const row = importEntryRow({ ...base, status: 'conflict', issues: ['name-conflict'] }, ctx({ locked: true, busyId: 'other' }));
    expect(row.action).toBe('why');
    expect(row.onPrimary).toBeUndefined();
    expect(row.disabled).toBe(false);
    expect(row.noteCount).toBe(0);
    expect(row.details).toEqual(['ide.skillSharing.issues.name-conflict']);
    expect(row.meta).toEqual(['ide.skillSharing.project', 'ide.skillImport.statusConflict']);
  });

  it('falls back to a general reason when a blocked row carries no issue code', () => {
    expect(importEntryRow({ ...base, status: 'unsupported' }, ctx()).details).toEqual(['ide.skillSharing.unsupportedHint']);
  });

  it('explains engine-only skills instead of offering an import', () => {
    const system = engineOnlyRow({ key: 'k', name: 'imagegen', kind: 'system' }, { t, source: 'codex' });
    expect(system.action).toBe('why');
    expect(system.onPrimary).toBeUndefined();
    expect(system.details).toEqual(['ide.skillImport.onlySystem']);
    const plugin = engineOnlyRow({ key: 'p', name: 'visualize', kind: 'plugin', pluginName: 'visualize' }, { t, source: 'codex' });
    expect(plugin.details).toEqual(['ide.skillImport.onlyPlugin']);
    expect(plugin.meta).toEqual(['ide.skillImport.scopePlugin']);
  });

  it('turns a refusal into one readable reason', () => {
    expect(rejectionReason(t, { status: 'conflict', issues: ['name-conflict'] }, 'Claude')).toBe('ide.skillSharing.issues.name-conflict');
    expect(rejectionReason(t, { status: 'conflict', issues: [] }, 'Claude')).toBe('ide.skillSharing.conflictHint');
  });
});
