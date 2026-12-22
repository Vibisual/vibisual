import { useCallback } from 'react';
import { type Node, type Edge } from '@xyflow/react';
import { bubbleDeleteAction, planSelectionDelete, runBubbleDelete, runSelectionDelete, selectionDeleteRunnerOf } from '../bubbleDeleteAction.js';
import { useCommand } from '../../../hooks/useCommand.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import type { MutableRefObject } from 'react';

interface CanvasDeleteDeps {
  readonly selectedCanvasItems: () => { nodes: Node[]; edges: Edge[]; };
  readonly hiddenBubbleIdsRef: MutableRefObject<ReadonlySet<string>>;
}

/** 고른 것을 지운다. */
export function useCanvasDelete({ selectedCanvasItems, hiddenBubbleIdsRef }: CanvasDeleteDeps): void {
  // §5.4 #34 — 고른 것 지우기. 키는 §5.24 #32 레지스트리(`canvas.deleteSelection`)가 정한다(스코프·입력칸·IME·모디파이어).
  // window 리스너로 되돌리지 마라 — IDE·팝업 안의 지우기가 캔버스 버블을 휴지통으로 보낸다(2026-09-11 실측).
  const handleDelete = useCallback((e: KeyboardEvent): boolean | void => {
    const target = e.target as HTMLElement | null;
    if (target?.closest?.('[data-canvas-memo-bubble]')) return false;
    // 아래 둘은 스코프로 갈리지 않는다 — 같은 `canvas` 스코프 안에 있으면서 자기 키를 쓰는
    //   자리라, "이번엔 내 것이 아니다"(`false`)로 넘겨 원래 가던 곳으로 흘려보낸다.
    if (target?.closest?.('[data-capture-control="on"]')) return false; // §5.9 제어 중 캡처 버블
    if (target?.closest?.('[data-app-window]')) return false; // §5.13 (S) 앱 안 창
    const state = useGraphStore.getState();

    // React Flow native 다중 선택 — flowNodes/flowEdges 의 selected:true 를 진실의 원천으로.
    //   §6 — store 노드(앱·캡처·플레이·스펙·랩·선반)의 묶음 칸도 함께 본다(묶음 우클릭 메뉴와 같은 목록).
    const { nodes: selectedFlowNodes, edges: selectedFlowEdges } = selectedCanvasItems();
    // 묶음 칸에 store 노드 하나만 있으면(Ctrl·Shift 클릭·박스로 고른 것) 패널의 한 칸이 비어 있을 수 있다 —
    //   아래 단일 경로는 그 한 칸만 보므로, 이 경우도 묶음 경로로 지운다(지우는 창구는 같다).
    const storeNodeOnly = selectedFlowNodes.length === 1 && selectedFlowEdges.length === 0
      && selectedFlowNodes[0]!.type !== 'bubble';

    // §5.10 — 휴지통 안의 Delete = 영구 삭제(확인 팝업). 일반 경로로 가면 버블만 사라지고 identity·기억 카드·스트림 파일이 디스크에 남는다.
    if (state.interiorView?.kind === 'trash') {
      // §5.4 #34 — 추림은 우클릭 메뉴와 **같은 한 벌**이다(둘이 각자 세면 한쪽이 빠진다).
      const ids = planSelectionDelete(selectedFlowNodes, [], state.nodeMap, { inTrashView: true }).purgeIds;
      // React Flow 선택이 비어 있어도 store 단일 선택(패널에서 고른 경우)은 살아 있을 수 있다.
      if (ids.length === 0 && state.selectedNodeId && state.nodeMap[state.selectedNodeId]?.trashed) {
        ids.push(state.selectedNodeId);
      }
      if (ids.length > 0) state.requestTrashPurge(ids);
      return;
    }

    // 다중(2개 이상) 선택이 있으면 일괄 삭제 경로
    if (selectedFlowNodes.length + selectedFlowEdges.length > 1 || storeNodeOnly) {
      // §5.4 #34 — 추림·전송은 묶음 우클릭 메뉴와 한 벌. 일괄엔 한 스냅샷으로 지울 것만(워크트리는 단건). 배치 창구 하나로 — DELETE 를 N 번 쏘면 버블이 나눠 사라진다.
      runSelectionDelete(
        planSelectionDelete(selectedFlowNodes, selectedFlowEdges, state.nodeMap, { inTrashView: false }),
        selectionDeleteRunnerOf(state),
      );
      // 단일 선택 store 도 정리 — 패널 잔존 방지
      state.selectNode(null);
      if (state.selectedCommentBoxId) state.selectCommentBox(null);
      if (state.selectedCaptureBubbleId) state.selectCaptureBubble(null);
      if (state.selectedAppBubbleId) state.selectAppBubble(null);
      if (state.selectedPlayBubbleId) state.selectPlayBubble(null);
      if (state.selectedSpecDocId) state.selectSpecDoc(null);
      if (state.selectedLabRunId) state.selectLabRun(null);
      if (state.selectedShelfBubbleId) state.selectShelfBubble(null);
      if (state.selectedTaskEdgeId) state.selectTaskEdge(null);
      return;
    }

    // 단일 선택 경로 (기존 동작 유지)
    if (state.selectedCaptureBubbleId) {
      void state.deleteCaptureBubble(state.selectedCaptureBubbleId);
      return;
    }
    // §5.14 플레이 버블 — 앱 버블과 같은 자리, 같은 규칙(핀이면 서버가 409 로 거절).
    if (state.selectedPlayBubbleId) {
      void state.deletePlayBubble(state.selectedPlayBubbleId);
      return;
    }
    // §5.15 스펙 보드 — 같은 자리, 같은 규칙. 스펙만 지우고 거기서 나온 작업 카드는 남는다.
    if (state.selectedSpecDocId) {
      void state.deleteSpecDoc(state.selectedSpecDocId);
      return;
    }
    // §5.18 에이전트 랩 — 같은 자리, 같은 규칙. 랩만 지우고 변형이 만든 카드·워크트리는 남는다.
    if (state.selectedLabRunId) {
      void state.deleteLabRun(state.selectedLabRunId);
      return;
    }
    // §5.20 스크립트 선반 — 같은 자리, 같은 규칙(고정돼 있으면 서버가 409 로 거절).
    if (state.selectedShelfBubbleId) {
      void state.deleteShelfBubble(state.selectedShelfBubbleId);
      return;
    }
    // §5.13 앱 버블 — 캡처 버블과 같은 자리, 같은 규칙. 핀이 걸려 있으면 서버가 거절한다(§2.4).
    if (state.selectedAppBubbleId) {
      void state.deleteAppBubble(state.selectedAppBubbleId);
      return;
    }
    if (state.selectedCommentBoxId) {
      void state.deleteCommentBox(state.selectedCommentBoxId);
      return;
    }
    if (state.selectedTaskEdgeId) {
      state.deleteTaskEdge(state.selectedTaskEdgeId);
      state.selectTaskEdge(null);
      return;
    }
    // store 가 비어 있어도 React Flow 단일 선택(selected:true) 은 살아있을 수 있어 보강
    const fallbackNodeId = state.selectedNodeId
      ?? selectedFlowNodes.find((n) => n.type === 'bubble')?.id
      ?? null;
    if (!fallbackNodeId || hiddenBubbleIdsRef.current.has(fallbackNodeId)
      || hiddenBubbleIdsRef.current.has(`sat-${fallbackNodeId}`)) return;
    const node = state.nodeMap[fallbackNodeId];
    if (!node) return;
    // §5.4 #34 — 판정·실행은 `bubbleDeleteAction` 한 곳(우클릭 메뉴와 같은 함수). 워크트리 흐름(§5.7 #26)·휴지통 영구 삭제(§5.10)도 그 안에서 갈린다.
    runBubbleDelete(fallbackNodeId, node.label, bubbleDeleteAction(node, { inTrashView: false }), {
      requestTrashPurge: state.requestTrashPurge,
      requestWorktreeDelete: state.requestWorktreeDelete,
      selectNode: state.selectNode,
      activeProject: state.activeProject,
    });
  }, [selectedCanvasItems, hiddenBubbleIdsRef]);
  useCommand('canvas.deleteSelection', handleDelete);
}
