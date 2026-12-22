import { useCallback, useLayoutEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';
import type { SubmenuKey } from './contextMenuSubmenu.js';

/** 메뉴 안에서 지금 포커스가 선 자리. */
export interface MenuKeyPosition {
  /** 같은 칸(최상위 목록 또는 펼쳐진 옆 칸) 안의 차례. */
  index: number;
  count: number;
  /** 펼쳐진 옆 칸 안인가. */
  inSubmenu: boolean;
  /** 옆 칸을 여는 줄인가. */
  hasSubmenu: boolean;
}

/** `move` — 같은 칸의 그 항목으로 · `open` — 옆 칸을 펴고 첫 항목으로 · `back` — 옆 칸을 접고 그 줄로. */
export type MenuKeyAction = { kind: 'move'; index: number } | { kind: 'open' } | { kind: 'back' };

/** 메뉴의 키 → 할 일(§5.4 #13 「키보드로 끝까지」). 우리 몫이 아니면 `null` — 평범한 줄의 Enter 는 버튼이 스스로 눌린다. */
export function menuKeyAction(key: string, at: MenuKeyPosition): MenuKeyAction | null {
  if (at.count <= 0 || at.index < 0) return null;
  switch (key) {
    case 'ArrowDown': return { kind: 'move', index: (at.index + 1) % at.count };
    case 'ArrowUp': return { kind: 'move', index: (at.index - 1 + at.count) % at.count };
    case 'Home': return { kind: 'move', index: 0 };
    case 'End': return { kind: 'move', index: at.count - 1 };
    case 'ArrowRight':
    case 'Enter':
    case ' ': return at.hasSubmenu ? { kind: 'open' } : null;
    case 'ArrowLeft': return at.inSubmenu ? { kind: 'back' } : null;
    default: return null;
  }
}

const focusQuietly = (el: HTMLElement | null | undefined): void => { el?.focus({ preventScroll: true }); };
const buttonsIn = (root: HTMLElement | null): HTMLButtonElement[] =>
  root ? [...root.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')] : [];

/** 만들기 메뉴의 포커스와 방향키. 포커스가 메뉴 안에 있을 때만 일하므로 마우스로 연 메뉴는 종전과 같다. */
export function useCanvasMenuKeys({ menuRef, submenuRef, triggerRef, open, focusFirst, onOpenSubmenu, onCloseSubmenu }: {
  menuRef: RefObject<HTMLElement>;
  submenuRef: RefObject<HTMLElement>;
  /** 펼쳐진 칸의 머리 줄. */
  triggerRef: RefObject<HTMLElement>;
  open: SubmenuKey | null;
  focusFirst: boolean;
  onOpenSubmenu: (key: SubmenuKey) => void;
  onCloseSubmenu: () => void;
}): (e: ReactKeyboardEvent) => void {
  /** 키로 편 칸 — 그려지면 첫 항목으로 포커스를 옮긴다. */
  const enterOnOpen = useRef(false);

  useLayoutEffect(() => {
    const menu = menuRef.current;
    if (!focusFirst || !menu) return;
    const opener = document.activeElement as HTMLElement | null;
    focusQuietly(buttonsIn(menu)[0]);
    // 메뉴가 걷히기 직전 — 포커스가 아직 메뉴 안이면 누르기 전 자리로 돌려준다(다른 곳을 눌러 닫았으면 그 자리가 이긴다).
    return () => { if (menu.contains(document.activeElement)) focusQuietly(opener); };
  }, [focusFirst, menuRef]);

  useLayoutEffect(() => {
    if (!enterOnOpen.current) return;
    enterOnOpen.current = false;
    focusQuietly(buttonsIn(submenuRef.current)[0]);
  }, [open, submenuRef]);

  return useCallback((e: ReactKeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey || e.nativeEvent.isComposing) return;
    const button = (e.target as HTMLElement).closest('button');
    if (!button) return;
    const submenu = submenuRef.current;
    const inSubmenu = submenu?.contains(button) ?? false;
    const items = inSubmenu ? buttonsIn(submenu) : buttonsIn(menuRef.current).filter((b) => !submenu?.contains(b));
    const key = (button.dataset.submenu ?? null) as SubmenuKey | null;
    const action = menuKeyAction(e.key, { index: items.indexOf(button), count: items.length, inSubmenu, hasSubmenu: key !== null });
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    if (action.kind === 'open' && key !== null) {
      if (open === key) focusQuietly(buttonsIn(submenu)[0]);
      else enterOnOpen.current = true;
      onOpenSubmenu(key);
    } else if (action.kind === 'back') {
      focusQuietly(triggerRef.current);
      onCloseSubmenu();
    } else if (action.kind === 'move') {
      focusQuietly(items[action.index]);
      if (!inSubmenu) onCloseSubmenu();
    }
  }, [menuRef, submenuRef, triggerRef, open, onOpenSubmenu, onCloseSubmenu]);
}
