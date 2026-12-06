import { describe, expect, it } from 'vitest';
import type { SkillSharingEntry } from '@vibisual/shared';
import {
  claudeEngineOnlySkills, codexEngineOnlySkills, groupSkillImports, isImportBlocked, skillImportMatches, usableImportCount,
  type EngineOnlySkill,
} from './skillImportList.js';

/** §5.5 #17-4 ④⑤⑥ — 가져오기 탭의 상태 묶음·검색·개수와 상대 엔진 전용 줄. */
const entry = (id: string, status: SkillSharingEntry['status'], scope: SkillSharingEntry['scope'] = 'global', name = id): SkillSharingEntry => ({
  id, name, description: `${name} helps`, sourceProvider: 'codex', scope, sourcePath: `/skills/${name}`, status, issues: [],
});

describe('skill import list', () => {
  it('treats conflicts and provider-only skills as blocked', () => {
    expect(['available', 'shared', 'conflict', 'unsupported'].map((status) => isImportBlocked({ status: status as SkillSharingEntry['status'] })))
      .toEqual([false, false, true, true]);
  });

  it('counts only what can be used now for the tab number', () => {
    expect(usableImportCount([entry('a', 'available'), entry('b', 'shared'), entry('c', 'conflict'), entry('d', 'unsupported')])).toBe(2);
    expect(usableImportCount([])).toBe(0);
  });

  it('groups by status and lists this project’s skills before global ones', () => {
    const groups = groupSkillImports([
      entry('zeta', 'available', 'global'),
      entry('beta', 'available', 'project'),
      entry('alpha', 'available', 'global'),
      entry('done', 'shared'),
      entry('taken', 'conflict'),
      entry('hooks', 'unsupported'),
    ], [], '');
    expect(groups.ready.map((e) => e.id)).toEqual(['beta', 'alpha', 'zeta']);
    expect(groups.imported.map((e) => e.id)).toEqual(['done']);
    expect(groups.blocked.map((e) => e.id)).toEqual(['hooks', 'taken']);
    expect(groups.shown).toBe(6);
  });

  it('applies the search to imports and engine-only skills alike', () => {
    const only: EngineOnlySkill[] = [
      { key: 'p1', name: 'pdf-router', kind: 'plugin', pluginName: 'documents' },
      { key: 's1', name: 'imagegen', kind: 'system', description: 'Generate images' },
    ];
    const groups = groupSkillImports([entry('review', 'available'), entry('release', 'shared')], only, 'image');
    expect(groups.ready).toEqual([]);
    expect(groups.engineOnly.map((s) => s.name)).toEqual(['imagegen']);
    expect(groups.shown).toBe(1);
    expect(skillImportMatches(only[0]!, 'DOCUMENTS')).toBe(true);
  });

  it('orders engine-only skills built-ins first, then by plugin and name', () => {
    const groups = groupSkillImports([], [
      { key: '3', name: 'b', kind: 'plugin', pluginName: 'zeta' },
      { key: '2', name: 'a', kind: 'plugin', pluginName: 'alpha' },
      { key: '1', name: 'z', kind: 'system' },
    ], '');
    expect(groups.engineOnly.map((s) => s.key)).toEqual(['1', '2', '3']);
  });
});

describe('engine-only skills', () => {
  it('takes Codex built-in and plugin skills but leaves user skills to the sharing list', () => {
    const only = codexEngineOnlySkills([
      { name: 'mine', path: '/srv/.codex/skills/mine' },
      { name: 'imagegen', path: '/srv/.codex/skills/.system/imagegen', source: 'system', description: 'Images' },
      { name: 'visualize', path: '/cache/visualize/skills/visualize', source: 'plugin', pluginName: 'visualize' },
      { name: 'visualize', path: '/cache/visualize/skills/visualize', source: 'plugin', pluginName: 'visualize' },
      { name: 'project', path: '/project/.agents/skills/project', source: 'user' },
    ]);
    expect(only).toEqual([
      { key: '/srv/.codex/skills/.system/imagegen', name: 'imagegen', kind: 'system', description: 'Images' },
      { key: '/cache/visualize/skills/visualize', name: 'visualize', kind: 'plugin', pluginName: 'visualize' },
    ]);
  });

  it('takes only Claude plugin skills', () => {
    const only = claudeEngineOnlySkills([
      { name: 'local', description: 'Project skill', source: 'project' },
      { name: 'home', description: 'Global skill', source: 'global' },
      { name: 'frontend-design', description: 'Design UIs', source: 'plugin', pluginName: 'frontend-design', pluginId: 'frontend-design@claude' },
    ]);
    expect(only).toEqual([{
      key: 'plugin:frontend-design@claude:frontend-design', name: 'frontend-design', kind: 'plugin',
      description: 'Design UIs', pluginName: 'frontend-design',
    }]);
  });
});
