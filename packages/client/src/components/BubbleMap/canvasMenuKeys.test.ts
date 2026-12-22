import { describe, expect, it } from 'vitest';
import { menuKeyAction, type MenuKeyPosition } from './canvasMenuKeys.js';
import { SUBMENU_CLOSED, hoverSubmenu, leaveSubmenu, openSubmenuByKey, toggleSubmenuPin } from './contextMenuSubmenu.js';

const row = (patch: Partial<MenuKeyPosition> = {}): MenuKeyPosition =>
  ({ index: 0, count: 5, inSubmenu: false, hasSubmenu: false, ...patch });

describe('만들기 메뉴를 키보드로', () => {
  it('위아래로 옮기고 끝에서 돈다', () => {
    expect(menuKeyAction('ArrowDown', row())).toEqual({ kind: 'move', index: 1 });
    expect(menuKeyAction('ArrowDown', row({ index: 4 }))).toEqual({ kind: 'move', index: 0 });
    expect(menuKeyAction('ArrowUp', row())).toEqual({ kind: 'move', index: 4 });
    expect(menuKeyAction('Home', row({ index: 3 }))).toEqual({ kind: 'move', index: 0 });
    expect(menuKeyAction('End', row())).toEqual({ kind: 'move', index: 4 });
  });

  it('옆 칸이 있는 줄은 오른쪽·Enter·Space 로 펴고, 옆 칸 안에서는 왼쪽으로 접는다', () => {
    for (const key of ['ArrowRight', 'Enter', ' ']) {
      expect(menuKeyAction(key, row({ hasSubmenu: true })), key).toEqual({ kind: 'open' });
    }
    expect(menuKeyAction('ArrowLeft', row({ inSubmenu: true }))).toEqual({ kind: 'back' });
  });

  it('평범한 줄의 Enter·Space 와 모르는 키는 건드리지 않는다 — 버튼이 스스로 눌린다', () => {
    for (const key of ['Enter', ' ', 'ArrowRight', 'ArrowLeft', 'Tab', 'Escape', 'a']) {
      expect(menuKeyAction(key, row()), key).toBeNull();
    }
    expect(menuKeyAction('ArrowDown', row({ index: -1 }))).toBeNull();
  });

  it('키로 편 칸은 마우스가 지나가도 닫히지 않는다', () => {
    const opened = openSubmenuByKey(SUBMENU_CLOSED, 'claude');
    expect(leaveSubmenu(opened, 'claude')).toEqual(opened);
    expect(openSubmenuByKey(opened, 'claude')).toBe(opened);
    expect(openSubmenuByKey(hoverSubmenu(SUBMENU_CLOSED, 'claude'), 'claude')).toEqual({ open: 'claude', pinned: true });
    expect(toggleSubmenuPin(opened, 'claude')).toEqual(SUBMENU_CLOSED);
  });
});
