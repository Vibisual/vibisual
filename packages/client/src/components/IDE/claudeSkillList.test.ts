import { describe, expect, it } from 'vitest';
import type { SkillInfo } from '../../hooks/useAvailableSkills.js';
import { claudeSkillInsertText, claudeSkillMatches, groupClaudeSkills } from './claudeSkillList.js';

/** §5.5 #17-4 — Claude 스킬 칸의 묶음·검색·고정 순서. */
const skill = (name: string, source: SkillInfo['source'], extra: Partial<SkillInfo> = {}): SkillInfo => ({ name, description: `${name} does things`, source, ...extra });
const EMPTY_ORDER = { project: [], global: [], plugin: [] };

describe('claude skill list', () => {
  it('inserts the Claude invocation with a trailing space', () => {
    expect(claudeSkillInsertText('review')).toBe('/review ');
  });

  it('matches name, description and plugin name, case-insensitively', () => {
    const s = skill('deploy', 'plugin', { description: 'Ship the build', pluginName: 'Ops-Kit' });
    expect(claudeSkillMatches(s, 'DEPLOY')).toBe(true);
    expect(claudeSkillMatches(s, 'ship')).toBe(true);
    expect(claudeSkillMatches(s, 'ops-kit')).toBe(true);
    expect(claudeSkillMatches(s, 'nothing')).toBe(false);
    expect(claudeSkillMatches(s, '  ')).toBe(true);
  });

  it('lifts favorites out of their source group, in star order', () => {
    const groups = groupClaudeSkills({
      skills: [skill('a', 'project'), skill('b', 'global'), skill('c', 'plugin')],
      favorites: ['c', 'a'], order: EMPTY_ORDER, counts: null, liveDrag: null, query: '',
    });
    expect(groups.favorites.map((s) => s.name)).toEqual(['c', 'a']);
    expect(groups.project).toEqual([]);
    expect(groups.global.map((s) => s.name)).toEqual(['b']);
    expect(groups.plugin).toEqual([]);
    expect(groups.shown).toBe(3);
  });

  it('puts pinned names first, then most used, then by name', () => {
    const groups = groupClaudeSkills({
      skills: [skill('alpha', 'project'), skill('beta', 'project'), skill('gamma', 'project'), skill('delta', 'project')],
      favorites: [], order: { ...EMPTY_ORDER, project: ['gamma'] }, counts: { delta: 3, beta: 3, alpha: 1 }, liveDrag: null, query: '',
    });
    expect(groups.project.map((s) => s.name)).toEqual(['gamma', 'beta', 'delta', 'alpha']);
  });

  it('uses the order being dragged until it is dropped, only for that source', () => {
    const groups = groupClaudeSkills({
      skills: [skill('a', 'project'), skill('b', 'project'), skill('x', 'global'), skill('y', 'global')],
      favorites: [], order: { ...EMPTY_ORDER, global: ['y', 'x'] }, counts: null,
      liveDrag: { type: 'project', names: ['b', 'a'] }, query: '',
    });
    expect(groups.project.map((s) => s.name)).toEqual(['b', 'a']);
    expect(groups.global.map((s) => s.name)).toEqual(['y', 'x']);
  });

  it('filters every group, favorites included, by the search', () => {
    const groups = groupClaudeSkills({
      skills: [skill('review', 'project'), skill('release', 'global'), skill('notes', 'plugin')],
      favorites: ['notes'], order: EMPTY_ORDER, counts: null, liveDrag: null, query: 're',
    });
    expect(groups.favorites).toEqual([]);
    expect([...groups.project, ...groups.global].map((s) => s.name)).toEqual(['review', 'release']);
    expect(groups.shown).toBe(2);
  });
});
