import { useCallback, type RefObject } from 'react';
import type { ReactFlowInstance } from '@xyflow/react';
import { isEditableTarget, useCommand } from '../../hooks/useCommand.js';
import { isCanvasCovered } from '../../stores/canvasVisibility.js';
import { useOnboardingGateStore } from '../../stores/onboardingGates.js';

/** 만들기 메뉴가 서는 자리(화면 좌표)와 만든 버블이 놓일 자리(캔버스 좌표). */
export interface CanvasMenuAnchor {
  screenX: number;
  screenY: number;
  canvasX: number;
  canvasY: number;
  /** 버튼·단축키로 연 메뉴 — 첫 항목에 포커스를 둔다. 우클릭·길게 누르기로 연 메뉴는 포커스를 옮기지 않는다. */
  focusFirst?: boolean;
}

/** 캔버스 상자의 가운데. */
export function centerMenuAnchor(
  box: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>,
  toCanvas: (point: { x: number; y: number }) => { x: number; y: number },
): CanvasMenuAnchor {
  const screen = { x: box.left + box.width / 2, y: box.top + box.height / 2 };
  const canvas = toCanvas(screen);
  return { screenX: screen.x, screenY: screen.y, canvasX: canvas.x, canvasY: canvas.y, focusFirst: true };
}

/** 앱 창·캡처 창은 스코프 표식 없이 body 에 서서 키가 `canvas` 스코프로 온다 — 그 안의 키는 그 창 것이다. */
const OTHER_WINDOW_SELECTOR = '[data-app-window], [data-capture-window], [data-capture-control="on"]';

/** 이 자리에서 난 단축키로 만들기 메뉴를 열어도 되는가(§5.4 #13 「서지 않는 자리」). */
export function canOpenCreateMenuByKey(
  target: { closest?: (selector: string) => unknown } | null,
  state: { interior: boolean; covered: boolean; onboardingOpen: boolean; typing: boolean },
): boolean {
  if (state.interior || state.covered || state.onboardingOpen || state.typing) return false;
  return !target?.closest?.(OTHER_WINDOW_SELECTOR);
}

/**
 * §5.4 #13 — 우클릭을 몰라도 여는 길(조작 줄 버튼 · 첫 사용 안내 · 단축키). 셋 다 우클릭과 같은 메뉴를 캔버스 가운데에 연다.
 * 돌려주는 함수가 버튼 둘의 누름이고, 단축키는 여기서 건다.
 */
export function useCanvasCreateMenu({ containerRef, flowRef, interior, onOpen }: {
  containerRef: RefObject<HTMLElement>;
  flowRef: RefObject<Pick<ReactFlowInstance, 'screenToFlowPosition'> | null>;
  /** 휴지통·묶음 안 — 만든 에이전트가 보이지 않는 자리다. */
  interior: boolean;
  onOpen: (anchor: CanvasMenuAnchor) => void;
}): () => void {
  const open = useCallback((): void => {
    const box = containerRef.current?.getBoundingClientRect();
    const flow = flowRef.current;
    if (interior || !box || !flow) return;
    onOpen(centerMenuAnchor(box, (point) => flow.screenToFlowPosition(point)));
  }, [containerRef, flowRef, interior, onOpen]);

  const handleKey = useCallback((e: KeyboardEvent): boolean | void => {
    const allowed = canOpenCreateMenuByKey(e.target as HTMLElement | null, {
      interior,
      covered: isCanvasCovered(),
      onboardingOpen: useOnboardingGateStore.getState().openGates.length > 0,
      typing: isEditableTarget(e.target),
    });
    if (!allowed) return false;
    if (!e.repeat) open();
  }, [interior, open]);
  useCommand('canvas.createAgent', handleKey);

  return open;
}
