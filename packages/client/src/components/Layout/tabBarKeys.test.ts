import { describe, expect, it } from 'vitest';
import { neighborProjectTab, resolveTabBarKey, rovingTabKey, type TabBarKeyPress, type TabBarStop } from './tabBarKeys.js';

const press = (key: string, mods: Partial<TabBarKeyPress> = {}): TabBarKeyPress =>
  ({ key, altKey: false, ctrlKey: false, metaKey: false, shiftKey: false, ...mods });

const ROW = ['p:a', 'i:web', 'p:b'];

describe('§5.4 #14-2 (G) 탭 줄의 키', () => {
  it('화살표는 초점만 옮기고 끝에서 반대쪽으로 돈다', () => {
    expect(resolveTabBarKey(press('ArrowRight'), ROW, 'p:a')).toEqual({ kind: 'focus', key: 'i:web' });
    expect(resolveTabBarKey(press('ArrowRight'), ROW, 'p:b')).toEqual({ kind: 'focus', key: 'p:a' });
    expect(resolveTabBarKey(press('ArrowLeft'), ROW, 'p:a')).toEqual({ kind: 'focus', key: 'p:b' });
    expect(resolveTabBarKey(press('Home'), ROW, 'p:b')).toEqual({ kind: 'focus', key: 'p:a' });
    expect(resolveTabBarKey(press('End'), ROW, 'p:a')).toEqual({ kind: 'focus', key: 'p:b' });
  });

  it('여는 것은 Enter·Space 다', () => {
    expect(resolveTabBarKey(press('Enter'), ROW, 'p:b')).toEqual({ kind: 'open', key: 'p:b' });
    expect(resolveTabBarKey(press(' '), ROW, 'i:web')).toEqual({ kind: 'open', key: 'i:web' });
  });

  it('Alt+화살표는 한 칸 옮기고, 끝에서는 멈춘다', () => {
    expect(resolveTabBarKey(press('ArrowRight', { altKey: true }), ROW, 'p:a')).toEqual({ kind: 'move', order: ['i:web', 'p:a', 'p:b'] });
    expect(resolveTabBarKey(press('ArrowLeft', { altKey: true }), ROW, 'p:b')).toEqual({ kind: 'move', order: ['p:a', 'p:b', 'i:web'] });
    expect(resolveTabBarKey(press('ArrowLeft', { altKey: true }), ROW, 'p:a')).toEqual({ kind: 'hold' });
    expect(resolveTabBarKey(press('ArrowRight', { altKey: true }), ROW, 'p:b')).toEqual({ kind: 'hold' });
    expect(ROW).toEqual(['p:a', 'i:web', 'p:b']);
  });

  it('다른 조합과 모르는 키는 넘긴다 — 앱 단축키와 글자 키를 삼키지 않는다', () => {
    for (const mods of [{ ctrlKey: true }, { metaKey: true }, { shiftKey: true }, { ctrlKey: true, altKey: true }]) {
      expect(resolveTabBarKey(press('ArrowRight', mods), ROW, 'p:a')).toBeNull();
    }
    expect(resolveTabBarKey(press('Enter', { altKey: true }), ROW, 'p:a')).toBeNull();
    expect(resolveTabBarKey(press('Tab'), ROW, 'p:a')).toBeNull();
    expect(resolveTabBarKey(press('ArrowRight'), ROW, 'p:gone')).toBeNull();
  });

  it('탭이 하나면 화살표가 갈 곳은 자신뿐이다', () => {
    expect(resolveTabBarKey(press('ArrowRight'), ['p:a'], 'p:a')).toEqual({ kind: 'focus', key: 'p:a' });
    expect(resolveTabBarKey(press('ArrowRight', { altKey: true }), ['p:a'], 'p:a')).toEqual({ kind: 'hold' });
  });

  it('Tab 은 초점이 있던 탭 → 고른 탭 → 첫 탭 순으로 한 칸에만 선다', () => {
    expect(rovingTabKey(ROW, 'i:web', 'p:b')).toBe('i:web');
    expect(rovingTabKey(ROW, 'p:gone', 'p:b')).toBe('p:b');
    expect(rovingTabKey(ROW, null, 'p:gone')).toBe('p:a');
    expect(rovingTabKey([], null, null)).toBeNull();
  });
});

describe('§5.4 #14-2 (G) 이전·다음 프로젝트', () => {
  const row = (...keys: string[]): TabBarStop[] => keys.map((key) => ({ key, isProject: key.startsWith('p:') }));

  it('줄에 선 순서대로 돌고 끝에서 반대쪽으로 간다', () => {
    const stops = row('p:a', 'p:b', 'p:c');
    expect(neighborProjectTab(stops, 'p:a', 1)).toBe('p:b');
    expect(neighborProjectTab(stops, 'p:c', 1)).toBe('p:a');
    expect(neighborProjectTab(stops, 'p:a', -1)).toBe('p:c');
  });

  it('iframe 탭은 건너뛰되, 그 탭을 보고 있으면 그 자리에서 센다', () => {
    const stops = row('p:a', 'i:1', 'i:2', 'p:b');
    expect(neighborProjectTab(stops, 'p:a', 1)).toBe('p:b');
    expect(neighborProjectTab(stops, 'i:2', -1)).toBe('p:a');
    expect(neighborProjectTab(row('p:a', 'i:1'), 'i:1', 1)).toBe('p:a');
  });

  it('갈 곳이 없으면 없다 — 단축키도 살지 않는다', () => {
    expect(neighborProjectTab(row('p:a', 'i:1'), 'p:a', 1)).toBeNull();
    expect(neighborProjectTab(row('i:1'), 'i:1', -1)).toBeNull();
    expect(neighborProjectTab([], null, 1)).toBeNull();
  });

  it('고른 탭이 줄에 없으면(별창으로 빠졌다) 양 끝에서 시작한다', () => {
    const stops = row('p:a', 'p:b');
    expect(neighborProjectTab(stops, 'p:gone', 1)).toBe('p:a');
    expect(neighborProjectTab(stops, null, -1)).toBe('p:b');
  });
});
