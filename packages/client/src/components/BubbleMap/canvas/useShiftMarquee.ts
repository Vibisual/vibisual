import { satelliteSourceNodeId } from '@vibisual/shared';
import { useCallback, useRef } from 'react';
import { type Node, type ReactFlowInstance } from '@xyflow/react';
import type { CommentBox } from '@vibisual/shared';
import { COMMENT_BOX_DEFAULTS } from '@vibisual/shared';
import { applySelectChanges, commentBoxesInMarquee, isCanvasMultiSelectable, rectFromPoints } from '../canvasMultiSelect.js';
import { DRAG_MOVE_THRESHOLD_PX, flushDeferredBubbleSelect, isInteractiveTarget } from '../bubbleSelectGesture.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { playRecordId } from './bubbleMapShared.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';

interface ShiftMarqueeDeps {
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly scopedCommentBoxesRef: MutableRefObject<CommentBox[]>;
  readonly hiddenBubbleIdsRef: MutableRefObject<ReadonlySet<string>>;
  readonly setStoreNodeSelection: Dispatch<SetStateAction<ReadonlySet<string>>>;
  readonly displayNodesRef: MutableRefObject<Node[]>;
  readonly storeNodeIdsRef: MutableRefObject<ReadonlySet<string>>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
}

/** Shift 끌기로 여러 버블을 고른다. */
export function useShiftMarquee({
  rfRef, scopedCommentBoxesRef, hiddenBubbleIdsRef, setStoreNodeSelection, displayNodesRef, storeNodeIdsRef, setFlowNodes,
}: ShiftMarqueeDeps) {
  /**
   * §6 — Shift 클릭 = 묶음에 넣고 빼기. Pane 이 캡처 단계에서 Shift 누름을 박스 선택으로 가져가므로, 더 바깥인 여기서 누름을 기억했다가 5px 안에서 떼면 뒤집는다.
   * 문턱 안 흔들림은 Pane 에 넘기지 않는다(Shift 쥔 Pane 은 0px 부터 박스 선택을 시작하며 고른 것을 비운다). 넘으면 박스 선택에 맡긴다.
   * 버튼·입력칸·묶음에 못 드는 노드는 건드리지 않는다.
   */
  const shiftPressRef = useRef<{ id: string; x: number; y: number; pointerId: number } | null>(null);
  /**
   * §6 — 박스 선택에 메모 상자를 넣는 것은 캔버스다(머리띠에 걸칠 때만 — React Flow 판정은 노드 사각 전체뿐).
   * 끌기 시작점을 기억했다가 박스가 도는 동안 움직일 때마다 다시 센다. 이 캡처 단계가 Pane 보다 먼저라 놓을 때 한 번 더 센다.
   */
  const marqueePressRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const marqueeActiveRef = useRef(false);
  const handleMarqueeStart = useCallback(() => { marqueeActiveRef.current = true; }, []);
  const handleMarqueeEnd = useCallback(() => { marqueeActiveRef.current = false; }, []);
  const syncMarqueeCommentBoxes = useCallback((clientX: number, clientY: number, pointerId: number) => {
    const press = marqueePressRef.current;
    const rf = rfRef.current;
    if (!marqueeActiveRef.current || !press || press.pointerId !== pointerId || !rf) return;
    const boxes = scopedCommentBoxesRef.current;
    if (boxes.length === 0) return;
    const rect = rectFromPoints(
      rf.screenToFlowPosition({ x: press.x, y: press.y }),
      rf.screenToFlowPosition({ x: clientX, y: clientY }),
    );
    const hidden = hiddenBubbleIdsRef.current;
    const inside = new Set(commentBoxesInMarquee(boxes.filter((b) => !hidden.has(b.id)), rect, COMMENT_BOX_DEFAULTS.HEADER_HEIGHT));
    setStoreNodeSelection((prev) => applySelectChanges(prev, boxes.map((b) => ({ id: b.id, selected: inside.has(b.id) }))));
  }, [hiddenBubbleIdsRef, rfRef, scopedCommentBoxesRef, setStoreNodeSelection]);
  const handleShiftPressCapture = useCallback((e: React.PointerEvent) => {
    shiftPressRef.current = null;
    marqueePressRef.current = null;
    if (e.button !== 0 || !e.shiftKey || !e.isPrimary) return;
    marqueePressRef.current = { x: e.clientX, y: e.clientY, pointerId: e.pointerId };
    const target = e.target as HTMLElement | null;
    if (!target?.closest || isInteractiveTarget(target)) return;
    const id = target.closest('.react-flow__node')?.getAttribute('data-id');
    if (!id) return;
    // 이 캔버스의 노드인가 — IDE 창 안의 다른 캔버스(목표 지도 등)도 DOM 으로는 이 컨테이너의 자식이다.
    const node = displayNodesRef.current.find((n) => n.id === id);
    if (!node) return;
    // 메모 상자는 머리띠에서만(크기 손잡이·몸통 ❌). 나머지는 묶음에 들 수 있는 노드만.
    if (node.type === 'commentBox' ? !target.closest('.comment-box-header') : !isCanvasMultiSelectable(node)) return;
    shiftPressRef.current = { id, x: e.clientX, y: e.clientY, pointerId: e.pointerId };
  }, [displayNodesRef]);
  const handleShiftMoveCapture = useCallback((e: React.PointerEvent) => {
    syncMarqueeCommentBoxes(e.clientX, e.clientY, e.pointerId);
    const p = shiftPressRef.current;
    if (!p || p.pointerId !== e.pointerId) return;
    if (Math.hypot(e.clientX - p.x, e.clientY - p.y) <= DRAG_MOVE_THRESHOLD_PX) {
      e.stopPropagation();
      return;
    }
    shiftPressRef.current = null;
  }, [syncMarqueeCommentBoxes]);
  const handleShiftReleaseCapture = useCallback((e: React.PointerEvent) => {
    if (e.type === 'pointerup') syncMarqueeCommentBoxes(e.clientX, e.clientY, e.pointerId);
    marqueePressRef.current = null;
    marqueeActiveRef.current = false;
    const p = shiftPressRef.current;
    shiftPressRef.current = null;
    if (!p || p.pointerId !== e.pointerId || e.type !== 'pointerup') return;
    // 앞서 누른 버블이 2타를 기다리고 있으면 그 선택을 먼저 끝낸다(누른 순서대로 쌓이게 — 제스처와 같은 규칙).
    flushDeferredBubbleSelect();
    const node = displayNodesRef.current.find((n) => n.id === p.id);
    if (!node) return;
    const turnOff = node.selected === true;
    if (storeNodeIdsRef.current.has(p.id)) {
      setStoreNodeSelection((prev) => applySelectChanges(prev, [{ id: p.id, selected: !turnOff }]));
    } else {
      setFlowNodes((cur) => cur.map((n) => (n.id === p.id ? { ...n, selected: !turnOff } : n)));
    }
    // 묶음에서 뺀 노드가 "지금 고른 하나"의 링을 들고 있었으면 링도 내린다(Ctrl/Cmd 클릭과 같은 규칙).
    if (turnOff) {
      const ringId = p.id === '__root_home__' ? null : p.id.startsWith('sat-') ? satelliteSourceNodeId(p.id)
        : p.id.endsWith('__preview') && node.type === 'playPreviewNode' ? playRecordId(p.id) : p.id;
      const g = useGraphStore.getState();
      if (ringId !== null && g.selectIntentId === ringId) g.setSelectIntent(null);
    }
  }, [setFlowNodes, syncMarqueeCommentBoxes, displayNodesRef, setStoreNodeSelection, storeNodeIdsRef]);

  return { handleMarqueeStart, handleMarqueeEnd, handleShiftPressCapture, handleShiftMoveCapture, handleShiftReleaseCapture };
}
