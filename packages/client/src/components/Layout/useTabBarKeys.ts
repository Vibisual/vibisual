import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { isComposingKeyEvent } from '../../utils/inputComposition.js';
import { resolveTabBarKey, rovingTabKey } from './tabBarKeys.js';

interface TabBarKeysOptions {
  /** 지금 줄에 선 순서. */
  readonly keys: readonly string[];
  readonly activeKey: string | null;
  readonly container: HTMLElement | null | React.RefObject<HTMLElement | null>;
  /** 손으로 끌고 있는 동안에는 키가 순서를 건드리지 않는다. */
  readonly dragging: boolean;
  readonly onOpen: (key: string) => void;
  readonly onMove: (order: string[]) => void;
}

interface TabBarKeysApi {
  /** Tab 순서에 드는 단 하나의 탭. */
  readonly rovingKey: string | null;
  readonly listProps: {
    readonly role: 'tablist';
    readonly onFocus: (e: React.FocusEvent<HTMLElement>) => void;
    readonly onBlur: (e: React.FocusEvent<HTMLElement>) => void;
    readonly onKeyDown: (e: React.KeyboardEvent<HTMLElement>) => void;
  };
}

/** 마우스로 누른 탭은 초점을 쥐지 않는다 — 초점이 비어 있어야 받아쓰기·캔버스 키가 지금 보는 판으로 간다. 탭 안의 버튼·입력 칸은 제 초점을 그대로 갖는다. */
export function keepPressUnfocused(e: React.MouseEvent<HTMLElement>): void {
  if (e.target instanceof Element && e.target.closest('button, input')) return;
  e.preventDefault();
  if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
}

function tabKeyOf(el: Element): string | null {
  return el.closest('[data-tab-key]')?.getAttribute('data-tab-key') ?? null;
}

/** §5.4 #14-2 (G) — 탭 줄(프로젝트·세션)의 키보드 배선. 판정은 `tabBarKeys.ts`. */
export function useTabBarKeys({ keys, activeKey, container, dragging, onOpen, onMove }: TabBarKeysOptions): TabBarKeysApi {
  const [focusedKey, setFocusedKey] = useState<string | null>(null);

  const focusTab = useCallback((key: string): void => {
    const row = container && 'current' in container ? container.current : container;
    const slot = Array.from(row?.children ?? []).find((child) => child.getAttribute('data-tab-key') === key);
    slot?.querySelector<HTMLElement>('[data-tab-surface]')?.focus();
  }, [container]);

  const rovingKey = rovingTabKey(keys, focusedKey, activeKey);

  // 순서가 바뀌면 React 가 그 탭의 DOM 을 뽑아 다시 꽂아 초점이 풀리고, × 를 키로 눌러 닫으면 초점이 탭과 함께 사라진다 — 둘 다 줄 안에 붙든다.
  const movedRef = useRef<string | null>(null);
  const closingRef = useRef<string | null>(null);
  useLayoutEffect(() => {
    const moved = movedRef.current;
    movedRef.current = null;
    if (moved !== null) focusTab(moved);
    if (closingRef.current === null || keys.includes(closingRef.current)) return;
    closingRef.current = null;
    // 닫는 일은 서버를 거쳐 늦게 끝날 수 있다 — 그 사이 다른 곳으로 옮겨 간 초점은 두고 본다.
    if (rovingKey !== null && (document.activeElement === null || document.activeElement === document.body)) focusTab(rovingKey);
  }, [keys, rovingKey, focusTab]);

  const onKeyDown = (e: React.KeyboardEvent<HTMLElement>): void => {
    if (dragging || !(e.target instanceof Element) || isComposingKeyEvent(e.nativeEvent)) return;
    const at = tabKeyOf(e.target);
    // 탭 안의 × 에서 누른 키는 그 버튼의 것이다.
    if (!e.target.hasAttribute('data-tab-surface')) {
      if (e.key === 'Enter' || e.key === ' ') closingRef.current = at;
      return;
    }
    const action = at === null ? null : resolveTabBarKey(e, keys, at);
    if (!action) return;
    e.preventDefault();
    if (action.kind === 'focus') focusTab(action.key);
    else if (action.kind === 'open') onOpen(action.key);
    else if (action.kind === 'move') {
      movedRef.current = at;
      onMove(action.order);
    }
  };

  return {
    rovingKey,
    listProps: {
      role: 'tablist',
      onFocus: (e) => {
        closingRef.current = null;
        setFocusedKey(tabKeyOf(e.target));
      },
      onBlur: (e) => { if (!e.currentTarget.contains(e.relatedTarget)) setFocusedKey(null); },
      onKeyDown,
    },
  };
}
