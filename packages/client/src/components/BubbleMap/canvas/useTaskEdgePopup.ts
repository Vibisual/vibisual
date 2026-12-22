import { useEffect, useState } from 'react';
import { useGraphStore } from '../../../stores/graphStore.js';

/** 작업 엣지를 끌어 잇는 동안의 미리보기와, 놓았을 때 뜨는 입력 창. */
export function useTaskEdgePopup() {
  // Task Edge (에이전트 간 작업 흐름)
  const storeTaskEdges = useGraphStore((s) => s.taskEdges);
  // §5.1 #3-4 (A) — 세션 간 메시지(서버가 `live` 를 찍는다). 같은 내용이면 스토어가 참조를 지켜 아래 sync 를 다시 돌리지 않는다.
  const sessionMessages = useGraphStore((s) => s.sessionMessages);
  const taskEdgePreview = useGraphStore((s) => s.taskEdgePreview);
  const [taskEdgePopup, setTaskEdgePopup] = useState<{
    sourceAgentId: string;
    targetAgentId: string;
    screenX: number;
    screenY: number;
    /** 연 순간의 활성 프로젝트 — 생성창도 그 프로젝트에 귀속된다(`taskEdgePopupOwner.ts`). */
    projectName: string | null;
  } | null>(null);

  // ── 커스텀 Task Edge 드래그 (테두리 아무 곳에서 시작) ──
  const taskEdgeDrag = useGraphStore((s) => s.taskEdgeDrag);
  // Task Edge 편집 팝업 (원형 아이콘 더블클릭 시 열림)
  const taskEdgeEditPopup = useGraphStore((s) => s.taskEdgeEditPopup);
  const closeTaskEdgeEdit = useGraphStore((s) => s.closeTaskEdgeEdit);
  // updateTaskEdgeDrag/endTaskEdgeDrag 는 mount-시 고정 listener 내부에서
  // useGraphStore.getState() 로 매번 최신 참조를 가져와 사용 (useEffect deps 타이밍 누락 회피)

  // 드래그 취소/드롭 처리 — listener는 마운트 시 한 번만 부착하고 내부에서 store 상태를 조회한다.
  // (useEffect deps로 부착하면 state 변경 → 다음 렌더 사이에 이벤트가 새는 타이밍 이슈 발생)
  useEffect(() => {
    const isDragging = (): boolean => useGraphStore.getState().taskEdgeDrag !== null;

    // pointermove 사용 — BubbleNode pointerdown 에서 preventDefault() 호출 시
    // 해당 포인터의 mousemove 호환 이벤트가 생성되지 않아 추적이 끊기기 때문.
    const onMove = (e: PointerEvent): void => {
      if (!isDragging()) return;
      useGraphStore.getState().updateTaskEdgeDrag(e.clientX, e.clientY);
    };

    /**
     * 포인터 위치에서 유효한 연결 타겟을 찾는다.
     * 유효 = bubbleType='agent' + customCreated=true + 소스와 다른 노드.
     */
    const findValidTargetAt = (clientX: number, clientY: number, sourceId: string): string | null => {
      const el = document.elementFromPoint(clientX, clientY);
      const nodeEl = el?.closest('.react-flow__node');
      const targetId = nodeEl?.getAttribute('data-id') ?? null;
      if (!targetId || targetId === sourceId) return null;
      const targetNode = useGraphStore.getState().nodeMap[targetId];
      if (!targetNode) return null;
      if (targetNode.bubbleType !== 'agent') return null;
      if (!targetNode.customCreated) return null;
      return targetId;
    };

    const confirmDrop = (e: { clientX: number; clientY: number }, validTargetId: string, sourceId: string): void => {
      setTaskEdgePopup({
        sourceAgentId: sourceId,
        targetAgentId: validTargetId,
        screenX: e.clientX,
        screenY: e.clientY,
        projectName: useGraphStore.getState().activeProject,
      });
      useGraphStore.getState().endTaskEdgeDrag();
    };

    /** drag phase 의 pointerup — 유효 타겟이면 확정, 아니면 follow 모드로(무효 드롭은 즉시 취소하지 않는다). */
    const finishDragRelease = (e: { clientX: number; clientY: number }): void => {
      const drag = useGraphStore.getState().taskEdgeDrag;
      if (!drag) return;
      const targetId = findValidTargetAt(e.clientX, e.clientY, drag.sourceId);
      if (targetId) {
        confirmDrop(e, targetId, drag.sourceId);
      } else {
        useGraphStore.getState().setTaskEdgeDragFollow();
      }
    };

    /**
     * follow phase의 좌클릭 처리 — 유효 타겟이면 확정, 아니면 취소.
     * (빈 캔버스·비-커스텀 버블·자기 자신 클릭 모두 취소.)
     */
    const finishFollowClick = (e: { clientX: number; clientY: number }): void => {
      const drag = useGraphStore.getState().taskEdgeDrag;
      if (!drag) return;
      const targetId = findValidTargetAt(e.clientX, e.clientY, drag.sourceId);
      if (targetId) {
        confirmDrop(e, targetId, drag.sourceId);
      } else {
        useGraphStore.getState().endTaskEdgeDrag();
      }
    };

    // mouseup: drag phase에서만 처리. follow phase에서는 mousedown(onDown)에서 확정/취소.
    const onUp = (e: MouseEvent): void => {
      const drag = useGraphStore.getState().taskEdgeDrag;
      if (!drag || drag.phase !== 'drag') return;
      if (e.button === 0) finishDragRelease(e);
      else useGraphStore.getState().endTaskEdgeDrag();
    };
    // pointerup 백업 — 일부 브라우저/펜입력에서 mouseup 누락 대비
    const onPointerUp = (e: PointerEvent): void => {
      const drag = useGraphStore.getState().taskEdgeDrag;
      if (!drag || drag.phase !== 'drag') return;
      if (e.button === 0) finishDragRelease(e);
      else useGraphStore.getState().endTaskEdgeDrag();
    };

    // mousedown 캡처 — 중/우 버튼은 어느 phase에서든 즉시 취소.
    // follow phase의 좌클릭은 확정/취소 판정(ReactFlow 선택·우클릭 메뉴보다 먼저).
    const onDown = (e: MouseEvent): void => {
      const drag = useGraphStore.getState().taskEdgeDrag;
      if (!drag) return;
      if (e.button === 1 || e.button === 2) {
        e.preventDefault();
        e.stopPropagation();
        useGraphStore.getState().endTaskEdgeDrag();
        return;
      }
      if (e.button === 0 && drag.phase === 'follow') {
        e.preventDefault();
        e.stopPropagation();
        finishFollowClick(e);
      }
    };

    // 우클릭 컨텍스트 메뉴 억제 + 취소
    const onContextMenu = (e: MouseEvent): void => {
      if (!isDragging()) return;
      e.preventDefault();
      e.stopPropagation();
      useGraphStore.getState().endTaskEdgeDrag();
    };

    // ESC → 취소
    const onKey = (e: KeyboardEvent): void => {
      if (!isDragging()) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        useGraphStore.getState().endTaskEdgeDrag();
      }
    };

    // 포커스 이탈/탭 숨김 → 취소
    const onBlur = (): void => {
      if (isDragging()) useGraphStore.getState().endTaskEdgeDrag();
    };
    const onVisibility = (): void => {
      if (document.hidden && isDragging()) useGraphStore.getState().endTaskEdgeDrag();
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('mouseup', onUp);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('mousedown', onDown, true);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('mouseup', onUp);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('mousedown', onDown, true);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, []);

  return {
    storeTaskEdges, sessionMessages, taskEdgePreview, taskEdgePopup, setTaskEdgePopup, taskEdgeEditPopup, closeTaskEdgeEdit,
  };
}
