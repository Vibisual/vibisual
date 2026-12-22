import { useCallback, useEffect, useRef, useMemo } from 'react';
import { type Node, type Edge } from '@xyflow/react';
import type { ActivityEdge, BubbleData } from '@vibisual/shared';
import { applyBubbleVisibilityToNodes, canvasHiddenBubbleIds } from '../bubbleVisibility.js';
import { appWorkFoldOf, decorateAppWorkNodes } from '../appWorkFold.js';
import { useAppWorkPlan } from '../useAppWorkPlan.js';
import { APP_WORK } from '@vibisual/shared';
import { keepStoreSelectionOnly } from '../canvasMultiSelect.js';
import { resolveCanvasSelectionConflict, nativeSelectionKey, nativeSelectionCount } from '../canvasSelectionChannel.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { EMPTY_SELECTION } from './bubbleMapShared.js';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { AppBubble } from '@vibisual/shared';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';
import type { OnNodesChange, OnEdgesChange } from '@xyflow/react';

interface CanvasDisplayNodesDeps {
  readonly currentFolderId: string | null;
  readonly interiorView: InteriorView | null;
  readonly agents: BubbleData[];
  readonly filteredFolders: BubbleData[];
  readonly storeSatellites: Record<string, BubbleData[]>;
  readonly allAppBubbles: AppBubble[];
  readonly flowNodes: Node[];
  readonly storeEdges: ActivityEdge[];
  readonly edges: Edge[];
  readonly allAgents: BubbleData[];
  readonly activityBubblesVisible: boolean;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly flowEdgesRef: MutableRefObject<Edge[]>;
  readonly onNodesChange: OnNodesChange<Node>;
  readonly onEdgesChange: OnEdgesChange<Edge>;
  readonly failedWorktreeNodes: Node[];
  readonly commentBoxNodes: Node[];
  readonly captureBubbleNodes: Node[];
  readonly appBubbleNodes: Node[];
  readonly playNodes: Node[];
  readonly specNodes: Node[];
  readonly labNodes: Node[];
  readonly shelfNodes: Node[];
  readonly storeNodeIdsRef: MutableRefObject<ReadonlySet<string>>;
  readonly setStoreNodeSelection: Dispatch<SetStateAction<ReadonlySet<string>>>;
  readonly storeNodeSelectionRef: MutableRefObject<ReadonlySet<string>>;
  readonly selectedCommentBoxId: string | null;
  readonly selectedCaptureBubbleId: string | null;
  readonly selectedAppBubbleId: string | null;
  readonly selectedPlayBubbleId: string | null;
  readonly selectedSpecDocId: string | null;
  readonly selectedLabRunId: string | null;
  readonly selectedShelfBubbleId: string | null;
  readonly storeNodeSelection: ReadonlySet<string>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly setEdges: Dispatch<SetStateAction<Edge[]>>;
}

/** 숨길 버블을 걷어 화면에 올릴 노드를 정하고, 저장소 선택과 React Flow 선택을 맞춘다. */
export function useCanvasDisplayNodes({
  currentFolderId, interiorView, agents, filteredFolders, storeSatellites, allAppBubbles, flowNodes, storeEdges, edges,
  allAgents, activityBubblesVisible, flowNodesRef, flowEdgesRef, onNodesChange, onEdgesChange, failedWorktreeNodes,
  commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes, storeNodeIdsRef,
  setStoreNodeSelection, storeNodeSelectionRef, selectedCommentBoxId, selectedCaptureBubbleId, selectedAppBubbleId,
  selectedPlayBubbleId, selectedSpecDocId, selectedLabRunId, selectedShelfBubbleId, storeNodeSelection, setFlowNodes,
  setEdges,
}: CanvasDisplayNodesDeps) {
  // §5.4 #36 (I) — 앱 작업 보기: 앱을 이은 에이전트는(잇는 순간부터) 그 앱의 작업물·결과만 앱 노드 둘레에 두고 나머지 활동 버블을 접는다.
  //   판정은 순수 모듈(`appWorkView.ts` · `appWorkFold.ts`) — 메인 뷰에서만(앱 노드는 메인에만 그려진다). `APP_WORK.nodeHoldsFiles` 가 꺼져 있으면 빈 판정이다.
  const appWorkPlan = useAppWorkPlan({
    enabled: APP_WORK.nodeHoldsFiles && currentFolderId === null && interiorView === null,
    agents,
    folders: filteredFolders,
    satellites: storeSatellites,
    appBubbles: allAppBubbles,
  });
  const appWorkFold = useMemo(
    () => appWorkFoldOf(flowNodes, [...storeEdges, ...edges], allAgents, storeSatellites, appWorkPlan),
    [flowNodes, storeEdges, edges, allAgents, storeSatellites, appWorkPlan],
  );

  // Hide only at the rendering boundary; layout, physics, and source connections retain every node.
  const hiddenBubbleIdsNow = useMemo(() => {
    const explicit = canvasHiddenBubbleIds(flowNodes, [...storeEdges, ...edges], allAgents, storeSatellites, activityBubblesVisible);
    if (appWorkFold.hidden.size === 0) return explicit;
    return new Set([...explicit, ...appWorkFold.hidden]);
  }, [flowNodes, storeEdges, edges, allAgents, storeSatellites, appWorkFold, activityBubblesVisible]);
  const hiddenBubbleKey = JSON.stringify([...hiddenBubbleIdsNow].sort());
  const hiddenBubbleIds = useMemo(() => hiddenBubbleIdsNow, [hiddenBubbleKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const hiddenBubbleIdsRef = useRef(hiddenBubbleIds);
  hiddenBubbleIdsRef.current = hiddenBubbleIds;
  useEffect(() => {
    if (hiddenBubbleIds.size === 0) return;
    // Hidden nodes must not remain in a native drag/delete group. Only selection changes;
    // source nodes, edges, positions, and layout inputs all remain present.
    const nodeChanges = flowNodesRef.current.filter((n) => n.selected && hiddenBubbleIds.has(n.id))
      .map((n) => ({ type: 'select' as const, id: n.id, selected: false }));
    const edgeChanges = flowEdgesRef.current.filter((e) => e.selected
      && (hiddenBubbleIds.has(e.source) || hiddenBubbleIds.has(e.target)))
      .map((e) => ({ type: 'select' as const, id: e.id, selected: false }));
    if (nodeChanges.length > 0) onNodesChange(nodeChanges);
    if (edgeChanges.length > 0) onEdgesChange(edgeChanges);
    const store = useGraphStore.getState();
    if (store.selectedNodeId && (hiddenBubbleIds.has(store.selectedNodeId)
      || hiddenBubbleIds.has(`sat-${store.selectedNodeId}`))) store.selectNode(null);
    if (store.selectIntentId && (hiddenBubbleIds.has(store.selectIntentId)
      || hiddenBubbleIds.has(`sat-${store.selectIntentId}`))) store.setSelectIntent(null);
  }, [hiddenBubbleIds, onNodesChange, onEdgesChange, flowEdgesRef, flowNodesRef]);
  const displayNodes = useMemo<Node[]>(() => {
    const base = failedWorktreeNodes.length === 0 ? flowNodes : [...flowNodes, ...failedWorktreeNodes];
    // §5.4 #36 (I) — 접힌 개수(에이전트) · 작업 궤도와 넘침(앱 노드)은 그리는 사본에만 얹는다(표시 전용).
    if (commentBoxNodes.length === 0 && captureBubbleNodes.length === 0 && appBubbleNodes.length === 0 && playNodes.length === 0 && specNodes.length === 0 && labNodes.length === 0 && shelfNodes.length === 0) {
      return decorateAppWorkNodes(applyBubbleVisibilityToNodes(base, hiddenBubbleIds), appWorkPlan, appWorkFold, edges);
    }
    // CommentBox·Capture 먼저(뒤로), 그 다음 일반 버블/실패 표식 (앞으로)
    return decorateAppWorkNodes(
      applyBubbleVisibilityToNodes([...commentBoxNodes, ...captureBubbleNodes, ...appBubbleNodes, ...playNodes, ...specNodes, ...labNodes, ...shelfNodes, ...base], hiddenBubbleIds),
      appWorkPlan,
      appWorkFold,
      edges,
    );
  }, [flowNodes, failedWorktreeNodes, commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes, hiddenBubbleIds, appWorkPlan, appWorkFold, edges]);
  /** 묶음 메뉴·Shift 클릭·`Delete` 가 **지금 화면의** 노드를 읽는 자리(키 핸들러는 마운트 때 한 번 건다). */
  const displayNodesRef = useRef<Node[]>(displayNodes);
  displayNodesRef.current = displayNodes;

  /** §6 — 지금 그려진 store 노드 id(고를 수 있는 건 이들뿐). 사라진 노드는 묶음에서도 걷는다 — 남기면 같은 id 가 돌아올 때 골라진 채 나타난다. */
  const storeNodeIdKey = useMemo(
    () => [...commentBoxNodes, ...captureBubbleNodes, ...appBubbleNodes, ...playNodes, ...specNodes, ...labNodes, ...shelfNodes]
      .map((n) => n.id).join('\n'),
    [commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes],
  );
  useEffect(() => {
    const ids: ReadonlySet<string> = storeNodeIdKey === '' ? EMPTY_SELECTION : new Set(storeNodeIdKey.split('\n'));
    storeNodeIdsRef.current = ids;
    setStoreNodeSelection((prev) => {
      if (prev.size === 0) return prev;
      const next = new Set<string>();
      for (const id of prev) if (ids.has(id)) next.add(id);
      return next.size === prev.size ? prev : next;
    });
  }, [storeNodeIdKey, setStoreNodeSelection, storeNodeIdsRef]);

  /** §6 — 고른 묶음 전부(일반 버블 + store 노드 + 선). `Delete`·묶음 메뉴가 같은 목록을 본다(각자 모으면 한쪽이 store 노드를 빠뜨린다). */
  const selectedCanvasItems = useCallback((): { nodes: Node[]; edges: Edge[] } => {
    const storeSel = storeNodeSelectionRef.current;
    const hidden = hiddenBubbleIdsRef.current;
    const nodes = flowNodesRef.current.filter((n) => n.selected && !hidden.has(n.id));
    if (storeSel.size > 0) {
      for (const n of displayNodesRef.current) if (storeSel.has(n.id)) nodes.push(n);
    }
    return { nodes, edges: flowEdgesRef.current.filter((ed) => ed.selected && !hidden.has(ed.source) && !hidden.has(ed.target)) };
  }, [flowEdgesRef, flowNodesRef, storeNodeSelectionRef]);

  /**
   * 선택 채널 조정(규칙은 `canvasSelectionChannel.ts`) — React Flow 는 드래그 때 `selectable` 을 안 보고 `selected` 인 draggable 을 전부 끈다.
   * 두 채널이 함께 들면 하나만 끌어도 둘이 움직인다. 네이티브 쪽 = 일반 버블·선 + store 노드 묶음.
   * 내릴 때 방금 store 칸이 고른 노드만 묶음에 남긴다("묶음을 그 하나로"와 "패널"이 다른 렌더에 올 수 있다).
   */
  const selectedTaskEdgeId = useGraphStore((s) => s.selectedTaskEdgeId);
  const storeSelectedElementId = selectedCommentBoxId ?? selectedCaptureBubbleId ?? selectedAppBubbleId
    ?? selectedPlayBubbleId ?? selectedSpecDocId ?? selectedLabRunId ?? selectedShelfBubbleId ?? selectedTaskEdgeId ?? null;
  // 좌표가 아니라 **선택 집합**만 보는 지문 — 물리 엔진이 매 프레임 노드를 갱신해도 값이 안 변한다.
  const nativeSelKey = useMemo(() => {
    let key = nativeSelectionKey(flowNodes, edges);
    for (const id of storeNodeSelection) key += `${key ? ',' : ''}s:${id}`;
    return key;
  }, [flowNodes, edges, storeNodeSelection]);
  const prevStoreSelRef = useRef<string | null>(storeSelectedElementId);
  const prevNativeSelRef = useRef<string>(nativeSelKey);
  useEffect(() => {
    const storeChanged = prevStoreSelRef.current !== storeSelectedElementId;
    const nativeChanged = prevNativeSelRef.current !== nativeSelKey;
    prevStoreSelRef.current = storeSelectedElementId;
    prevNativeSelRef.current = nativeSelKey;
    const action = resolveCanvasSelectionConflict({
      storeSelectedId: storeSelectedElementId,
      nativeSelectedCount: nativeSelectionCount(nativeSelKey),
      storeChanged,
      nativeChanged,
    });
    if (action === 'clear-native') {
      // 같은 배열을 그대로 돌려주면 React 가 렌더를 건너뛴다(선택이 없을 때 헛돌지 않게).
      setFlowNodes((cur) => (cur.some((n) => n.selected) ? cur.map((n) => (n.selected ? { ...n, selected: false } : n)) : cur));
      setEdges((cur) => (cur.some((e) => e.selected) ? cur.map((e) => (e.selected ? { ...e, selected: false } : e)) : cur));
      setStoreNodeSelection((prev) => keepStoreSelectionOnly(prev, storeSelectedElementId));
    } else if (action === 'clear-store') {
      // 방금 켜진 네이티브 선택은 남긴다 — `selectedNodeId` 를 건드리지 않는 전용 액션을 쓰는 이유.
      useGraphStore.getState().clearElementSelection();
    }
  }, [storeSelectedElementId, nativeSelKey, setFlowNodes, setEdges, setStoreNodeSelection]);

  return { appWorkPlan, hiddenBubbleIds, hiddenBubbleIdsRef, displayNodes, displayNodesRef, storeNodeIdKey, selectedCanvasItems };
}
