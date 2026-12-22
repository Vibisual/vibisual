import { describe, expect, it } from 'vitest';

import { searchKey } from '../../utils/searchKey.js';
import { firstEnabled, nextEnabled, paletteKeyAction, pushRecent, rankEntries, type PaletteEntry } from './paletteModel.js';

const GROUPS = ['command', 'window', 'project', 'agent', 'unavailable'];

function entry(id: string, order: number, name: string, over: Partial<PaletteEntry> & { detail?: string } = {}): PaletteEntry {
  const { detail = '', ...rest } = over;
  return { id, order, group: 'command', enabled: true, haystack: searchKey(`${name} ${detail}`), nameKey: searchKey(name), ...rest };
}

const ids = (rows: readonly PaletteEntry[], query: string, recent: readonly string[] = [], enabledFirst = true): string[] =>
  rankEntries(rows, query, { recent, groupOrder: GROUPS, enabledFirst }).map((r) => r.id);

describe('팔레트 순서 — 한글', () => {
  const rows = [
    entry('undo', 0, '실행 취소 Undo'),
    entry('find', 1, '명령 찾기 Find a command'),
    entry('delete', 2, '선택 항목 지우기 Delete selection', { detail: '캔버스 명령' }),
    entry('open', 3, '폴더 열기 Open folder'),
  ];

  it('이름의 일부만 쳐도 찾고, 이름에 맞은 것이 설명에 맞은 것보다 먼저다', () => {
    expect(ids(rows, '명령')).toEqual(['find', 'delete']);
    expect(ids(rows, '항목')).toEqual(['delete']);
  });

  it('음절이 완성되기 전에도 결과가 사라지지 않는다', () => {
    for (const typing of ['ㅁ', '며', '명', '명ㄹ', '명려', '명령', '명령 ㅊ', '명령 차', '명령 찾']) expect(ids(rows, typing), typing).toContain('find');
    expect(ids(rows, '명렁')).toEqual([]);
  });

  it('첫소리만 쳐도 찾는다 — 이름에만 견준다', () => {
    expect(ids(rows, 'ㅁㄹ')).toEqual(['find']);
    expect(ids(rows, 'ㅅㅎㅊㅅ')).toEqual(['undo']);
    expect(ids(rows, 'ㅋㅂㅅ')).toEqual([]);
  });

  it('띄어쓰기를 빼고 쳐도 찾는다', () => {
    expect(ids(rows, '폴더열기')).toEqual(['open']);
  });

  it('영문 이름으로도 찾는다', () => {
    expect(ids(rows, 'undo')).toEqual(['undo']);
    expect(ids(rows, 'FIND command')).toEqual(['find']);
  });
});

describe('팔레트 순서 — 고를 수 없는 줄과 최근', () => {
  const rows = [
    entry('a', 0, 'Copy text', { enabled: false, group: 'unavailable' }),
    entry('b', 1, 'Copy selection'),
    entry('c', 2, 'Paste copy'),
    entry('p', 3, 'copycat', { group: 'project' }),
  ];

  it('쓸 수 있는 것이 먼저다 — 이름이 더 잘 맞아도 못 쓰는 줄은 뒤로 간다', () => {
    expect(ids(rows, 'copy')).toEqual(['b', 'c', 'p', 'a']);
    expect(ids(rows, '')).toEqual(['b', 'c', 'p', 'a']);
  });

  it('같은 점수면 최근에 쓴 것이 먼저다', () => {
    expect(ids(rows, 'copy', ['p'])).toEqual(['p', 'b', 'c', 'a']);
  });

  it('빈 칸이면 최근에 쓴 것이 맨 위에 서고, 지금 못 쓰는 최근 항목은 세우지 않는다', () => {
    expect(ids(rows, '', ['a', 'p', 'c'])).toEqual(['p', 'c', 'b', 'a']);
    expect(rankEntries(rows, '', { recent: ['p'], groupOrder: GROUPS, enabledFirst: true }).filter((r) => r.recent).map((r) => r.id)).toEqual(['p']);
  });
});

describe('팔레트 — 최근 목록', () => {
  it('맨 앞에 넣고 중복을 지우며 다섯 개를 넘기지 않는다', () => {
    expect(pushRecent([], 'a')).toEqual(['a']);
    expect(pushRecent(['a', 'b', 'c'], 'c')).toEqual(['c', 'a', 'b']);
    expect(pushRecent(['a', 'b', 'c', 'd', 'e'], 'f')).toEqual(['f', 'a', 'b', 'c', 'd']);
  });
});

describe('팔레트 — 검색 칸의 키', () => {
  const state = (over: Partial<Parameters<typeof paletteKeyAction>[1]> = {}): Parameters<typeof paletteKeyAction>[1] => (
    { composing: false, enabled: [true, false, true], active: 0, step: false, queryEmpty: true, ...over });

  it('화살표는 흐린 줄을 건너뛰고 가장자리에서 돌지 않는다', () => {
    expect(nextEnabled([true, false, true], 0, 1)).toBe(2);
    expect(nextEnabled([true, false, true], 2, -1)).toBe(0);
    expect(nextEnabled([true, false, true], 2, 1)).toBe(2);
    expect(nextEnabled([true, false, false], 0, 1)).toBe(0);
    expect(nextEnabled([false, true], -1, 1)).toBe(1);
    expect(paletteKeyAction('ArrowDown', state())).toEqual({ kind: 'move', index: 2 });
    expect(paletteKeyAction('ArrowUp', state({ active: 2 }))).toEqual({ kind: 'move', index: 0 });
    expect(paletteKeyAction('ArrowDown', state({ enabled: [] }))).toEqual({ kind: 'none' });
  });

  it('처음 고를 줄은 첫 실행 가능한 줄이다', () => {
    expect(firstEnabled([false, false, true])).toBe(2);
    expect(firstEnabled([false])).toBe(-1);
    expect(firstEnabled([])).toBe(-1);
  });

  it('Enter 는 실행할 수 있는 줄만 실행한다', () => {
    expect(paletteKeyAction('Enter', state())).toEqual({ kind: 'run' });
    expect(paletteKeyAction('Enter', state({ active: 1 }))).toEqual({ kind: 'none' });
    expect(paletteKeyAction('Enter', state({ active: -1 }))).toEqual({ kind: 'none' });
  });

  it('Esc 는 닫고, 2단계에서는 1단계로 돌아간다', () => {
    expect(paletteKeyAction('Escape', state())).toEqual({ kind: 'close' });
    expect(paletteKeyAction('Escape', state({ step: true }))).toEqual({ kind: 'back' });
  });

  it('Backspace 는 2단계의 빈 칸에서만 뒤로 간다 — 글자를 지우는 키를 가로채지 않는다', () => {
    expect(paletteKeyAction('Backspace', state({ step: true }))).toEqual({ kind: 'back' });
    expect(paletteKeyAction('Backspace', state({ step: true, queryEmpty: false }))).toEqual({ kind: 'none' });
    expect(paletteKeyAction('Backspace', state())).toEqual({ kind: 'none' });
  });

  it('한글 조합 중에는 어떤 키도 가로채지 않는다 — 조합을 확정하는 Enter 가 명령을 실행하지 않는다', () => {
    for (const key of ['Enter', 'ArrowDown', 'ArrowUp', 'Escape', 'Backspace']) {
      expect(paletteKeyAction(key, state({ composing: true, step: true })), key).toEqual({ kind: 'none' });
    }
  });

  it('글자 키는 검색 칸에 맡긴다', () => {
    for (const key of ['a', ' ', 'k', 'Tab', 'Home']) expect(paletteKeyAction(key, state()), key).toEqual({ kind: 'none' });
  });
});
