import { useEffect, useRef, type RefObject } from 'react';
import { beginSelectionScope } from './selectionScope.js';

export interface LiveDragHandlers {
  composing: () => boolean;
  /** 끝난 선택이 열린 칸(서식 칸·원문 칸) 밖에 걸쳐 있다. 서식 화면 선택으로 옮겼으면 true. */
  span: (field: HTMLElement) => boolean;
  /** 끌기가 원문 칸을 벗어났거나(inside) 밖에서 시작해 닿았다 — 칸을 닫고 닻에서 잇는다. */
  leave: (inside: boolean, x: number, y: number) => void;
}

const RICH = '[data-memo-rich][contenteditable="true"]';
const RAW = '[data-memo-active-block] textarea';
/** 단추·그림 손잡이·삽입 목록에서 시작한 끌기는 글자 선택이 아니다. */
const WIDGET = 'button, input, select, [role="listbox"], [data-memo-image-block]';
/** 원문 칸은 닫으면 그 끌기 안에서 되돌릴 수 없다 — 줄 안에서 흔들린 손이 칸을 닫지 않게 이만큼 벗어나야 잇는다. */
const RAW_EXIT_PX = 6;

interface Box { left: number; right: number; top: number; bottom: number }
const within = (box: Box, x: number, y: number): boolean => x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;

/**
 * §5.13 MEMO M13 (J) — 열린 칸 경계에서 멈추는 마우스 끌기 선택을 본문 전체로 잇는다.
 * 서식 칸은 손을 뗄 때까지만 편집 속성을 풀어 브라우저 선택이 스스로 넘어가게 하고, 원문 칸(textarea)은 풀 수 없어 칸을 닫고 잇는다.
 */
export function watchLiveDrag(root: HTMLElement, handlers: () => LiveDragHandlers): () => void {
  const doc = root.ownerDocument; const view = doc?.defaultView;
  if (!doc || !view) return () => undefined;
  let origin: 'rich' | 'raw' | 'view' | null = null;
  let released: HTMLElement | null = null;
  let left = false;
  let unscope: (() => void) | null = null;
  // 칸 안에서 시작한 끌기에는 선택 경계(M10)가 걸려 있지 않다 — 칸 밖으로 나가는 순간 본문 영역에 가둔다.
  const scope = (): void => { unscope ??= beginSelectionScope(root, doc.body); };
  // 'false' 가 아니라 속성을 걷는다('inherit') — 그 사이 잠겨서 React 가 'false' 로 적은 칸을 손 뗄 때 되살리지 않으려고 값으로 구분한다.
  const release = (rich: HTMLElement): void => { rich.contentEditable = 'inherit'; released = rich; scope(); };
  const finish = (): void => {
    const rich = released;
    // 서식 화면에서 시작해 칸을 지나지 않은 끌기도 넘긴다(M13 (J-5)) — 칸이 남으면 도구 줄이 고른 글자 대신 그 칸의 커서에 걸린다.
    const field = rich ?? (origin === 'view' && !left ? root.querySelector<HTMLElement>(RICH) ?? root.querySelector<HTMLElement>(RAW) : null);
    origin = null; released = null; left = false;
    unscope?.(); unscope = null;
    if (!field) return;
    const selection = doc.getSelection();
    const picked = selection && !selection.isCollapsed && selection.rangeCount ? selection.getRangeAt(0) : null;
    if (picked && root.contains(field) && !(field.contains(picked.startContainer) && field.contains(picked.endContainer))) handlers().span(field);
    // 닫히는 칸도 되돌려 둔다 — 같은 요소가 다음에 여는 블록에 다시 쓰이면 글자를 칠 수 없는 칸이 된다.
    if (rich?.contentEditable === 'inherit') rich.contentEditable = 'true';
  };
  const start = (event: PointerEvent): void => {
    finish();
    const target = event.target as Element | null;
    if (event.button !== 0 || event.pointerType !== 'mouse' || typeof target?.closest !== 'function') return;
    const rich = root.querySelector<HTMLElement>(RICH);
    if (rich?.contains(target)) origin = 'rich';
    else if (root.querySelector(RAW)?.contains(target)) origin = 'raw';
    else if (!target.closest(WIDGET)) origin = 'view';
    // Shift+누름은 누르는 순간 선택이 늘어난다 — 그 전에 풀어야 열린 칸의 닻에서 누른 블록까지 이어진다.
    const anchor = doc.getSelection()?.anchorNode;
    if (origin === 'view' && event.shiftKey && rich && anchor && rich.contains(anchor) && !handlers().composing()) release(rich);
  };
  const move = (event: PointerEvent): void => {
    if (origin === null) return;
    if (!(event.buttons & 1)) { finish(); return; }
    // 조합 중에 칸을 건드리면 조합 글자가 끊긴다. 누르는 순간 조합이 끝나므로 다음 움직임에서 잇는다.
    if (left || released || handlers().composing()) return;
    const x = event.clientX; const y = event.clientY;
    const raw = root.querySelector<HTMLElement>(RAW);
    if (raw) {
      const box = raw.getBoundingClientRect();
      const crossed = origin === 'raw' ? y < box.top - RAW_EXIT_PX || y > box.bottom + RAW_EXIT_PX : origin === 'view' && within(box, x, y);
      if (crossed) { left = true; scope(); handlers().leave(origin === 'raw', x, y); }
      return;
    }
    const rich = origin === 'raw' ? null : root.querySelector<HTMLElement>(RICH);
    if (rich && within(rich.getBoundingClientRect(), x, y) !== (origin === 'rich')) release(rich);
  };
  root.addEventListener('pointerdown', start, true);
  view.addEventListener('pointermove', move, true); view.addEventListener('pointerup', finish, true);
  view.addEventListener('pointercancel', finish, true); view.addEventListener('blur', finish);
  return () => {
    finish(); root.removeEventListener('pointerdown', start, true);
    view.removeEventListener('pointermove', move, true); view.removeEventListener('pointerup', finish, true);
    view.removeEventListener('pointercancel', finish, true); view.removeEventListener('blur', finish);
  };
}

export function useLiveDrag(rootRef: RefObject<HTMLElement>, handlers: LiveDragHandlers): void {
  const latest = useRef(handlers);
  latest.current = handlers;
  useEffect(() => {
    const root = rootRef.current;
    return root ? watchLiveDrag(root, () => latest.current) : undefined;
  }, [rootRef]);
}
