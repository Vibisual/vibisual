import { CanvasMemoLayer } from './CanvasMemoLayer.js';
import { BundlePageControls } from './BundlePageControls.js';
import { useCallback, useEffect, useRef, useMemo, useState, memo } from 'react';
import { createPortal } from 'react-dom';
import {
  Background,
  type Node,
  type Edge,
  type NodeChange,
  type NodeTypes,
  type XYPosition,
  type ReactFlowInstance,
  useNodesState,
  useEdgesState,
  BackgroundVariant,
  SelectionMode,
  useUpdateNodeInternals,
} from '@xyflow/react';
import '@xyflow/react/dist/style.css';
import type { EdgeTypes } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { EDGE_STYLE, POSITION_SAVE_INTERVAL, TASK_EDGE_STYLES, COMMENT_BOX_DEFAULTS, CANVAS_LOD } from '@vibisual/shared';
// §5.4 #36 (A) — `bubble` 노드는 형태만 갈라 그린다(커스텀 에이전트의 말풍선 ↔ 원형 버블).
import { CanvasBubbleNode } from './AgentCardNode.js';
import { interiorViewKeyOf } from './canvasViewMemory.js';
// §5.4 #36 (B) — 위성줄(에이전트 → 그 에이전트를 참조하는 앱 노드)과 궤도 위성 끌기 · 꽃잎 고르기.
import { RefLinkEdge } from './RefLinkEdge.js';
import { RefLinkDragPreview } from './RefLinkDragPreview.js';
import { RefLinkBloom } from './RefLinkBloom.js';
import { previewBudget } from '../../apps/previewBudget.js';
// §6 — 여러 개 고르기도 캔버스 전체가 한 규칙이다(박스·Shift·Ctrl/Cmd 가 노드 종류를 묻지 않는다).
import { applySelectChanges } from './canvasMultiSelect.js';
import { BubbleContextMenu } from './BubbleContextMenu.js';
import { useCommand } from '../../hooks/useCommand.js';
import { isSingleKeyPress, isTypingKeyEvent } from './canvasBareKey.js';
import { CommentBoxNode } from './CommentBoxNode.js';
import { CaptureNode } from './CaptureNode.js';
import { AppBubbleNode } from './AppBubbleNode.js';
import { PlayNode } from './PlayNode.js';
import { PlayPreviewNode } from './PlayPreviewNode.js';
import { SpecNode } from './SpecNode.js';
import { LabNode } from './LabNode.js';
import { ShelfNode } from './ShelfNode.js';
import { useCanvasCovered } from '../../stores/canvasVisibility.js';
import { CaptureSnapGuides } from './CaptureSnapGuides.js';
import { CaptureSourcePicker } from './CaptureSourcePicker.js';
import { PlaytestClipWindows } from './PlaytestClipWindow.js';
import { CurvedEdge } from './CurvedEdge.js';
import { EdgeMask } from './EdgeMask.js';
import { CoronaWarmup } from './CoronaWarmup.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useTrashedAgents } from '../../hooks/useTrashedAgents.js';
import { CanvasContextMenu } from './CanvasContextMenu.js';
import { type CanvasMenuAnchor } from './canvasCreateMenu.js';
import { CanvasStartGuide } from './CanvasStartGuide.js';
import { DebugOverlay } from './DebugOverlay.js';
import { LayoutBoundsBox } from './LayoutBoundsBox.js';
import { CanvasControls } from './CanvasControls.js';
import { CANVAS_PROJECT_WATERMARK } from './constants.js';
import { canvasViewKey } from './canvasViewMemory.js';
import { useCanvasViewport } from './useCanvasViewport.js';
import { resolveCanvasLoadingState } from './canvasLoading.js';
import { GuardedOverlay } from '../Layout/GuardedOverlay.js';
import { ContiBoardPanel } from '../Panel/ContiBoardPanel.js';
import { SpecBoardPanel } from '../Panel/SpecBoardPanel.js';
import { LabPanel } from '../Panel/LabPanel.js';
import { ShelfPanel } from '../Panel/ShelfPanel.js';
import { TaskEdgeComponent } from './TaskEdgeComponent.js';
import { TaskEdgePopup } from './TaskEdgePopup.js';
import { TaskEdgeDragPreview } from './TaskEdgeDragPreview.js';
import { TaskEdgePopupPreview } from './TaskEdgePopupPreview.js';
import { isTaskEdgePopupOwnedByActiveProject } from './taskEdgePopupOwner.js';
import { useCanvasClipboard } from '../../hooks/useCanvasClipboard.js';
import { useBookmarks } from '../../hooks/useBookmarks.js';
import { useCoarsePointer, useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { LinkFocusHint } from './LinkFocusHint.js';
import { SelectionFocusFlow } from './SelectionFocusFlow.js';
import { useWebOpenTargetStore } from '../../stores/webOpenTarget.js';
import { EMPTY_SELECTION } from './canvas/bubbleMapShared.js';
import { useTaskEdgePopup } from './canvas/useTaskEdgePopup.js';
import { useCanvasItemNodes } from './canvas/useCanvasItemNodes.js';
import { useCanvasDisplayNodes } from './canvas/useCanvasDisplayNodes.js';
import { useCanvasCreateMenus } from './canvas/useCanvasCreateMenus.js';
import { useCanvasPhysics } from './canvas/useCanvasPhysics.js';
import { useCanvasRefLinks } from './canvas/useCanvasRefLinks.js';
import { useCanvasViewData } from './canvas/useCanvasViewData.js';
import { useCanvasFlowSync } from './canvas/useCanvasFlowSync.js';
import { useNodeDoubleClick } from './canvas/useNodeDoubleClick.js';
import { useCommentBoxMembership } from './canvas/useCommentBoxMembership.js';
import { useCanvasTidy } from './canvas/useCanvasTidy.js';
import { useNodeDrag } from './canvas/useNodeDrag.js';
import { useCanvasDelete } from './canvas/useCanvasDelete.js';
import { useShiftMarquee } from './canvas/useShiftMarquee.js';
const nodeTypes: NodeTypes = { bubble: CanvasBubbleNode, commentBox: CommentBoxNode, captureNode: CaptureNode, appNode: AppBubbleNode, playNode: PlayNode, playPreviewNode: PlayPreviewNode, specNode: SpecNode, labNode: LabNode, shelfNode: ShelfNode };
const edgeTypes: EdgeTypes = { curved: CurvedEdge, taskEdge: TaskEdgeComponent, refLink: RefLinkEdge };

/** §4 — 덮였을 때 캔버스에 씌우는 스타일(참조 고정 — 매 렌더 새 객체 ❌). */
const HIDDEN_CANVAS_STYLE: React.CSSProperties = { visibility: 'hidden' };

/**
 * React Flow 누적 선택 키 — Shift 하나(모듈 상수: 새 배열이면 키 리스너가 다시 걸린다). 사용자의 다중 선택 키가 아니다 — 클릭 고르기는 우리 손잡이가 한다(§6).
 * Ctrl/Cmd 를 넣지 마라 — 무리 끌기(§5.4 #31)를 시작할 때 고른 묶음까지 끌려간다.
 */
const MULTI_SELECT_KEYS = ['Shift'];

/** 박스 선택은 걸친 노드를 모두 든다(`Partial`) — `Full` 이면 큰 화면 노드·말풍선·궤도 원을 상자에 다 넣기 어렵다. */
const SELECTION_MODE = SelectionMode.Partial;

// ─── 컴포넌트 ───

export const BubbleMap = memo(function BubbleMap(): React.JSX.Element {
  // §4 가시성 LOD — 전면 오버레이(IDE 최대화·모달·옵션창 등)에 덮였으면 페인트·애니메이션·물리·주기 flush 를 통째로 멈춘다.
  const covered = useCanvasCovered();
  const allAgents = useGraphStore((s) => s.agents);
  const agentProjects = useGraphStore((s) => s.agentProjects);
  const activeProject = useGraphStore((s) => s.activeProject);
  const worktreeProjects = useGraphStore((s) => s.worktreeProjects);
  const topFolders = useGraphStore((s) => s.topFolders);
  const nodeProjects = useGraphStore((s) => s.nodeProjects);
  const storeEdges = useGraphStore((s) => s.edges);
  const storeChildren = useGraphStore((s) => s.children);
  const storeInnerEdges = useGraphStore((s) => s.innerEdges);
  const storeSatellites = useGraphStore((s) => s.satellites);
  const satellitePositions = useGraphStore((s) => s.satellitePositions);
  const currentFolderId = useGraphStore((s) => s.currentFolderId);
  // §5.10 — 휴지통 내부 뷰 상태(`currentFolderId` 와 독립 축).
  const interiorView = useGraphStore((s) => s.interiorView);
  const pendingFocus = useGraphStore((s) => s.pendingFocus);
  const focusNodeId = useGraphStore((s) => s.focusNodeId);
  const debugMode = useGraphStore((s) => s.debugMode);
  const canvasProjectId = useGraphStore((s) => s.activeProject === null ? null
    : s.projects[s.activeProject]?.path ?? s.stubProjects[s.activeProject]?.project.path ?? s.activeProject);
  const canvasDataReady = useGraphStore((s) => s.activeProject !== null
    && !s.stubProjects[s.activeProject]
    && resolveCanvasLoadingState({
      activeProject: s.activeProject, activeIsStub: false,
      snapshotReceived: s.snapshotReceived, snapshotScope: s.snapshotScope,
      currentFolderId: s.currentFolderId, snapshotFolderScope: s.snapshotFolderScope,
      connectionStatus: s.connectionStatus,
    }) === 'ready');

  // 서버가 TTL 필터링 완료 → 클라이언트는 프로젝트 필터만.
  // worktree 버블 내부로 드릴다운 중이면 해당 worktree 프로젝트 에이전트로 필터 전환.
  const effectiveAgentProject = useMemo(() => {
    if (currentFolderId && worktreeProjects[currentFolderId]) {
      return worktreeProjects[currentFolderId];
    }
    return activeProject;
  }, [currentFolderId, worktreeProjects, activeProject]);
  const agents = useMemo(() => {
    const inProject = !effectiveAgentProject ? allAgents : allAgents.filter((a) => agentProjects[a.id] === effectiveAgentProject);
    // §5.10 — trashed 커스텀 에이전트는 캔버스에서 숨긴다(휴지통 내부에서만 렌더).
    return inProject.filter((a) => !a.trashed);
  }, [allAgents, agentProjects, effectiveAgentProject]);

  // §5.10 — 현재 프로젝트의 trashed 커스텀 에이전트. 툴바 [모두 삭제]와 같은 훅이어야 뚜껑·속·삭제 대상이 어긋나지 않는다.
  const trashedAgents = useTrashedAgents();

  // 필터된 에이전트 ID Set (엣지 필터용)
  const agentIds = useMemo(
    () => new Set(agents.map((a) => a.id)),
    [agents],
  );

  // 현재 프로젝트 에이전트와 연결된 엣지만
  const filteredEdges = useMemo(
    () => storeEdges.filter((e) => agentIds.has(e.source) || agentIds.has(e.target)),
    [storeEdges, agentIds],
  );

  // 현재 프로젝트 에이전트와 엣지로 연결된 폴더만
  const filteredFolderIds = useMemo(() => {
    const ids = new Set<string>();
    for (const e of filteredEdges) {
      if (agentIds.has(e.source)) ids.add(e.target);
      if (agentIds.has(e.target)) ids.add(e.source);
    }
    return ids;
  }, [filteredEdges, agentIds]);

  const filteredFolders = useMemo(
    () => topFolders.filter((f) => {
      // root/worktree 노드: activeProject가 일치하는 프로젝트만 (엣지 없이도 앵커로 항상 표시)
      if (f.bubbleType === 'root' || f.bubbleType === 'worktree') {
        return !activeProject || nodeProjects[f.id] === activeProject;
      }
      // ghost/disappearing 노드: 프로젝트 일치하면 항상 표시 (페이드아웃 보여줌)
      if (f.bubbleType === 'ghost' || f.status === 'disappearing') {
        return !activeProject || nodeProjects[f.id] === activeProject;
      }
      // pinned/preservePinned 노드: 해당 프로젝트 소속이면 항상 표시
      // (preservePinned 는 자동 소멸 방지 축 — 엣지가 끊겨도 사용자가 핀 해제하거나
      //  Delete 로 명시 삭제 전까지는 화면에 유지)
      if (f.pinned || f.preservePinned) {
        return !activeProject || nodeProjects[f.id] === activeProject;
      }
      // 내부 폴더(internal_folder)는 반드시 현재 프로젝트 소속이어야 함 — 타 프로젝트 누출 차단.
      // nodeProjects 매핑이 없으면(소속 불명) 표시하지 않음: "모르면 숨긴다" 원칙.
      if (activeProject && f.bubbleType === 'internal_folder') {
        if (nodeProjects[f.id] !== activeProject) return false;
      }
      return filteredFolderIds.has(f.id);
    }),
    [topFolders, filteredFolderIds, activeProject, nodeProjects],
  );

  // 캔버스가 실제로 렌더하는 최상위 버블 집합을 store 에 publish (RootFileList "Visible" SSOT).
  // filteredFolders 는 currentFolderId 와 무관하게 항상 계산되므로 드릴다운 중에도 유효.
  const setCanvasVisibleNodeIds = useGraphStore((s) => s.setCanvasVisibleNodeIds);
  useEffect(() => {
    setCanvasVisibleNodeIds(filteredFolders.map((f) => f.id));
  }, [filteredFolders, setCanvasVisibleNodeIds]);

  const positionsRef = useRef(new Map<string, XYPosition>());
  const rfRef = useRef<ReactFlowInstance | null>(null);
  // Comment Box 드래그 시작 때 자신 + 자식 위치 스냅샷(동반 이동 계산용).
  const commentDragStartRef = useRef<{ boxId: string; snapshot: Map<string, XYPosition> } | null>(null);
  // 메인 ReactFlow 컨테이너 scope — debug 모드에서 DebugPanel 이 자체 `.react-flow` 를 렌더하므로
  // document.querySelector('.react-flow') 가 DebugPanel 쪽을 잡는 문제를 피하려고 이 ref 내부에서만 탐색.
  const rfContainerRef = useRef<HTMLDivElement>(null);
  const [flowNodes, setFlowNodes, onNodesChange] = useNodesState<Node>([]);
  const [edges, setEdges, onEdgesChange] = useEdgesState<Edge>([]);
  const [activityBubblesVisible, setActivityBubblesVisible] = useState(false);
  const toggleActivityBubbles = useCallback(() => setActivityBubblesVisible((visible) => !visible), []);

  // 배치 저장용 — 물리 엔진이 setFlowNodes로 업데이트한 최신 위치를 항상 참조
  const flowNodesRef = useRef<Node[]>([]);
  flowNodesRef.current = flowNodes;

  // §5.4 #29 — 캔버스 클립보드 훅이 selected 엣지/노드를 즉시 읽도록 ref 미러.
  const flowEdgesRef = useRef<Edge[]>([]);
  flowEdgesRef.current = edges;

  /** §6 — store 노드(앱·캡처·플레이·스펙·랩·선반·메모 상자)의 고른 묶음. 매번 새로 지어져 `selected` 를 객체에 못 두므로 id 집합으로 들고 지을 때 칠한다. 영속 ❌(§3.2). */
  const [storeNodeSelection, setStoreNodeSelection] = useState<ReadonlySet<string>>(EMPTY_SELECTION);
  const storeNodeSelectionRef = useRef(storeNodeSelection);
  storeNodeSelectionRef.current = storeNodeSelection;
  /** 지금 화면에 그려진 store 노드 id — `select` 변경을 어느 칸에 먹일지 가른다(아래 `handleNodesChange`). */
  const storeNodeIdsRef = useRef<ReadonlySet<string>>(EMPTY_SELECTION);

  /**
   * §6 — React Flow 노드 변경의 단일 창구: store 노드의 `select` 는 묶음 칸으로, 나머지는 노드 배열로(배열에 없는 id 의 변경은 조용히 버려진다).
   * 박스·클릭 고르기·빈 곳 클릭·끌기 시작이 모두 이 길이다.
   */
  const handleNodesChange = useCallback((changes: NodeChange<Node>[]) => {
    const storeIds = storeNodeIdsRef.current;
    const picks: { id: string; selected: boolean }[] = [];
    for (const c of changes) {
      if (c.type === 'select' && storeIds.has(c.id)) picks.push({ id: c.id, selected: c.selected });
    }
    if (picks.length > 0) setStoreNodeSelection((prev) => applySelectChanges(prev, picks));
    onNodesChange(changes);
  }, [onNodesChange]);

  // §4 — 모바일(굵은 포인터 또는 좁은 뷰포트)은 최소 배율만 0.1 로(최대 2 는 그대로 — 올리면 초기 화면이 커진다).
  // 두 훅은 늘 둘 다 부른다(`a() || b()` 면 훅 순서가 바뀐다).
  const coarsePointer = useCoarsePointer();
  const narrowViewport = useIsNarrowViewport();
  const isMobileCanvas = coarsePointer || narrowViewport;

  // Ctrl 키를 누른 채 줌할 때만 줌 한계를 확장 (기본은 ReactFlow 기본 0.5~2)
  const [zoomCtrlHeld, setZoomCtrlHeld] = useState(false);
  useEffect(() => {
    const setHeld = (held: boolean) => setZoomCtrlHeld((prev) => (prev === held ? prev : held));
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta' || e.ctrlKey || e.metaKey) setHeld(true);
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.key === 'Control' || e.key === 'Meta') setHeld(false);
    };
    const reset = () => setHeld(false);
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    window.addEventListener('blur', reset);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      window.removeEventListener('blur', reset);
    };
  }, []);

  // 장면 전환
  const [transition, setTransition] = useState<'none' | 'zoom-in' | 'zoom-out'>('none');
  // §5.1 #2-1 (B) — 묶음 안은 묶음마다 화면 위치를 따로 기억한다(휴지통은 종류 하나).
  const viewKey = canvasViewKey(canvasProjectId, currentFolderId, interiorViewKeyOf(interiorView));
  const syncedViewKeyRef = useRef<string | null>(null);
  const prevProjectRef = useRef<string | null>(null);
  const { memory: viewMemory, restore: restoreViewport, cancelRestore, rememberViewport } = useCanvasViewport({
    viewKey, ready: canvasDataReady, mobileZoom: isMobileCanvas, flow: rfRef, nodes: flowNodesRef, container: rfContainerRef,
  });

  const {
    storeTaskEdges, sessionMessages, taskEdgePreview, taskEdgePopup, setTaskEdgePopup, taskEdgeEditPopup, closeTaskEdgeEdit,
  } = useTaskEdgePopup();

  // 캔버스 우클릭 컨텍스트 메뉴
  const [ctxMenu, setCtxMenu] = useState<CanvasMenuAnchor | null>(null);
  const createCustomAgent = useGraphStore((s) => s.createCustomAgent);
  const createCmdAgent = useGraphStore((s) => s.createCmdAgent);
  const createAutoAgent = useGraphStore((s) => s.createAutoAgent);
  const createPipeline = useGraphStore((s) => s.createPipeline);
  const createWorktree = useGraphStore((s) => s.createWorktree);
  // §5.7 #26 — 워크트리 **생성 실패** 표식만 여기서 그린다(2.2초 뒤 스스로 사라짐).
  //   성공 경로엔 아무것도 안 뜬다 — 다 만들어진 실물 버블이 그냥 나타난다(생성 연출 폐기).
  const failedWorktrees = useGraphStore((s) => s.failedWorktrees);
  const failedWorktreeNodes = useMemo<Node[]>(() => failedWorktrees.map((p) => ({
    id: p.id,
    type: 'bubble' as const,
    position: p.position ?? { x: 0, y: 0 },
    data: { ...p } as BubbleData & Record<string, unknown>,
    draggable: false,
    selectable: false,
    deletable: false,
  })), [failedWorktrees]);

  const {
    selectedCommentBoxId, scopedCommentBoxes, commentBoxNodes, scopedCommentBoxesRef, selectedCaptureBubbleId,
    capturePrefsMap, storedAppBubbles, allAppBubbles, selectedAppBubbleId, appBubbleNodes, captureBubbleNodes,
    allPlayBubbles, selectedPlayBubbleId, playNodes, selectedSpecDocId, specNodes, selectedLabRunId, labNodes,
    selectedShelfBubbleId, shelfNodes,
  } = useCanvasItemNodes({ currentFolderId, interiorView, activeProject, storeNodeSelection, agents, debugMode });

  const {
    appWorkPlan, hiddenBubbleIds, hiddenBubbleIdsRef, displayNodes, displayNodesRef, storeNodeIdKey, selectedCanvasItems,
  } = useCanvasDisplayNodes({
    currentFolderId, interiorView, agents, filteredFolders, storeSatellites, allAppBubbles, flowNodes, storeEdges, edges,
    allAgents, activityBubblesVisible, flowNodesRef, flowEdgesRef, onNodesChange, onEdgesChange, failedWorktreeNodes,
    commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes, storeNodeIdsRef,
    setStoreNodeSelection, storeNodeSelectionRef, selectedCommentBoxId, selectedCaptureBubbleId, selectedAppBubbleId,
    selectedPlayBubbleId, selectedSpecDocId, selectedLabRunId, selectedShelfBubbleId, storeNodeSelection, setFlowNodes,
    setEdges,
  });

  const {
    capturePicker, setCapturePicker, captureSnapRef, captureSnapNeighbors, handleCreateAppBubble, handleCreateCapture,
    handleCreatePlay, handleCreateSpec, handleCreateLab, handleCreateShelf, bubbleMenu, applyAgentForm, closeBubbleMenu,
    handleSelectionContextMenu, handleCapturePick, openCreateMenuAtCenter, handlePaneContextMenu, nodeLongPress,
    handleCtxClose, handleCanvasPaneClick,
  } = useCanvasCreateMenus({ flowNodesRef, positionsRef, setFlowNodes, selectedCanvasItems, rfRef, setCtxMenu, rfContainerRef, interiorView });

  const {
    interiorViewRef, positionSaveGate, buildPositionPayload, flushPositionsFetch, physicsExternalsRef, recomputeAllBoxesRef,
    flushPhysicsExternals, satInfosRef, pauseAndReset, onSatelliteDrag, onSatelliteDragStop, wake, pauseFor,
  } = useCanvasPhysics({
    interiorView, flowNodesRef, commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes,
    shelfNodes, scopedCommentBoxes, capturePrefsMap, flowNodes, setFlowNodes,
  });

  const { t, displayEdges, refBloom, closeRefBloom, handleCreateLinkedApp, bloomItems } = useCanvasRefLinks({
    agents, allAppBubbles, activeProject, currentFolderId, interiorView, agentIds, edges, hiddenBubbleIds, rfRef,
    flowNodesRef, rfContainerRef,
  });

  const [canvasToast, setCanvasToast] = useState<{ msg: string; kind: 'success' | 'error' } | null>(null);
  useEffect(() => {
    if (!canvasToast) return;
    const tid = setTimeout(() => setCanvasToast(null), 2200);
    return () => clearTimeout(tid);
  }, [canvasToast]);
  const clipboardMessages = useMemo(() => ({
    copySuccess: (count: number) => t('canvas.copy.success', { count, defaultValue: 'Copied {{count}} item(s)' }),
    copyEmpty: t('canvas.copy.empty', { defaultValue: 'Nothing selected to copy' }),
    pasteSuccess: (count: number) => t('canvas.paste.success', { count, defaultValue: 'Pasted {{count}} item(s)' }),
    pasteEmpty: t('canvas.paste.empty', { defaultValue: 'Clipboard is empty' }),
    pasteFailed: t('canvas.paste.failed', { defaultValue: 'Paste failed' }),
    pasteInvalidVersion: t('canvas.paste.invalidVersion', { defaultValue: 'Clipboard format incompatible' }),
  }), [t]);
  useCanvasClipboard({
    rfRef,
    rfContainerRef,
    flowNodesRef,
    flowEdgesRef,
    selectedStoreNodeIdsRef: storeNodeSelectionRef,
    activeProject,
    currentFolderId,
    onToast: useCallback((msg: string, kind: 'success' | 'error') => {
      setCanvasToast({ msg, kind });
    }, []),
    messages: clipboardMessages,
  });

  // §5.4 #30 — 버블 북마크(Alt+숫자 지정, 숫자로 점프).
  const bookmarkMessages = useMemo(() => ({
    assigned: (slot: string, label: string) =>
      t('canvas.bookmark.assigned', { slot, label, defaultValue: 'Bookmark {{slot}} → {{label}}' }),
    assignEmpty: t('canvas.bookmark.assignEmpty', {
      defaultValue: 'Nothing to bookmark — select a bubble or open an agent IDE first',
    }),
    jumped: (label: string) => t('canvas.bookmark.jumped', { label, defaultValue: 'Jumped to {{label}}' }),
    jumpEmpty: (slot: string) =>
      t('canvas.bookmark.jumpEmpty', { slot, defaultValue: 'Bookmark {{slot}} is empty' }),
    jumpMissing: t('canvas.bookmark.jumpMissing', { defaultValue: 'Bookmark target is no longer available' }),
  }), [t]);
  useBookmarks({
    onToast: useCallback((msg: string, kind: 'success' | 'error') => {
      setCanvasToast({ msg, kind });
    }, []),
    messages: bookmarkMessages,
  });

  const {
    setBundlePageState, bundleViewId, bundlePage, bundleFiles, viewData, parallelOffsetById, angularOffsetById,
    previewOffsets, heatScale,
  } = useCanvasViewData({
    currentFolderId, storeChildren, storeInnerEdges, agents, filteredEdges, storeSatellites, satellitePositions, t,
    activeProject, trashedAgents, interiorView, appWorkPlan, canvasProjectId, filteredFolders, storedAppBubbles,
    storeTaskEdges, flowNodes, taskEdgePopup,
  });

  useCanvasFlowSync({
    viewMemory, viewKey, prevProjectRef, canvasProjectId, rfRef, flowNodesRef, syncedViewKeyRef, cancelRestore,
    pauseAndReset, positionsRef, setTransition, currentFolderId, interiorView, canvasDataReady, setFlowNodes, setEdges,
    restoreViewport, viewData, flowNodes, physicsExternalsRef, heatScale, satInfosRef, activeProject, allPlayBubbles,
    sessionMessages, storeTaskEdges, taskEdgePreview, parallelOffsetById, angularOffsetById, satellitePositions,
  });

  // 프로젝트 전환 로직은 메인 sync effect 내부로 통합됨 (위치 결정 전 초기화 보장)

  // §5.23 「더블클릭」 — 웹 버블이 여는 곳(기계 단위 설정)을 이 창에서 한 번 읽어 둔다. 이후 바뀌면 WS 가 알려 준다.
  //   더블클릭은 이 값을 동기로 읽으므로, 읽기 전에 누르면 기본값(바깥 브라우저)이다.
  useEffect(() => {
    if (!useWebOpenTargetStore.getState().loaded) void useWebOpenTargetStore.getState().fetchTarget();
  }, []);

  const { handleNodeDoubleClick } = useNodeDoubleClick({ rfRef, rememberViewport });

  const { recomputeBoxMembership, recomputeAllBoxesInActiveProject } = useCommentBoxMembership({
    satInfosRef, flowNodesRef, setFlowNodes, positionsRef, onSatelliteDrag, onSatelliteDragStop, activeProject,
    recomputeAllBoxesRef,
  });

  const { tidying, cancelTidy, moveHistory, handleTidy } = useCanvasTidy({
    viewKey, interiorView, covered, viewMemory, flowNodesRef, positionsRef, satInfosRef, setFlowNodes, onSatelliteDrag,
    onSatelliteDragStop, wake, recomputeAllBoxesRef, flushPositionsFetch, setCanvasToast, heatScale, scopedCommentBoxes,
    flowEdgesRef, interiorViewRef, t, pauseFor,
  });

  /**
   * 현재 다중 선택(React Flow native)된 버블들의 bounding box 로 Comment Box 생성.
   * 선택이 없거나 메인 뷰가 아니면 무시.
   */
  const createCommentBoxFromSelection = useCallback(() => {
    if (currentFolderId !== null) return; // 메인 뷰 전용
    if (!activeProject) return;
    const padding = COMMENT_BOX_DEFAULTS.PADDING;
    const selected = flowNodesRef.current.filter((n) => n.selected && n.type === 'bubble' && !hiddenBubbleIdsRef.current.has(n.id));
    let x: number, y: number, width: number, height: number;
    const childNodeIds: string[] = [];

    if (selected.length === 0) {
      // 선택 없음 → 화면 중앙에 기본 크기 박스
      if (!rfRef.current) return;
      const { width: vw, height: vh } = rfContainerRef.current?.getBoundingClientRect() ?? { width: 600, height: 400 };
      const center = rfRef.current.screenToFlowPosition({ x: vw / 2, y: vh / 2 });
      width = COMMENT_BOX_DEFAULTS.EMPTY_WIDTH;
      height = COMMENT_BOX_DEFAULTS.EMPTY_HEIGHT;
      x = center.x - width / 2;
      y = center.y - height / 2;
    } else {
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const n of selected) {
        const w = n.measured?.width ?? (n.width ?? 80);
        const h = n.measured?.height ?? (n.height ?? 80);
        minX = Math.min(minX, n.position.x);
        minY = Math.min(minY, n.position.y);
        maxX = Math.max(maxX, n.position.x + w);
        maxY = Math.max(maxY, n.position.y + h);
        childNodeIds.push(n.id);
      }
      x = minX - padding;
      y = minY - padding - COMMENT_BOX_DEFAULTS.HEADER_HEIGHT;
      width = Math.max(COMMENT_BOX_DEFAULTS.MIN_WIDTH, maxX - minX + padding * 2);
      height = Math.max(
        COMMENT_BOX_DEFAULTS.MIN_HEIGHT,
        maxY - minY + padding * 2 + COMMENT_BOX_DEFAULTS.HEADER_HEIGHT,
      );
    }

    // 박스는 우선 빈 자식 목록으로 생성. 생성 직후 단일 진실 함수(recomputeBoxMembership)
    // 가 공간 포함 + 부모 규칙으로 자식 목록을 채운다 — 다른 호출 지점과 동일한 규칙 1개.
    void (async () => {
      const created = await useGraphStore.getState().createCommentBox({
        projectName: activeProject,
        x, y, width, height,
        text: COMMENT_BOX_DEFAULTS.DEFAULT_TEXT,
        childNodeIds: [],
      });
      if (created) recomputeBoxMembership(created.id);
    })();
  }, [currentFolderId, activeProject, recomputeBoxMembership, hiddenBubbleIdsRef]);

  const { handleNodeMouseEnter, handleNodeMouseLeave, handleNodeDragStart, handleNodeDrag, handleNodeDragStop } = useNodeDrag({
    satInfosRef, flowNodesRef, flowEdgesRef, currentFolderId, activeProject, interiorView, setCtxMenu, cancelTidy,
    moveHistory, onSatelliteDrag, captureSnapRef, commentDragStartRef, positionsRef, setFlowNodes, rfRef,
    captureSnapNeighbors, onSatelliteDragStop, recomputeAllBoxesInActiveProject, flushPositionsFetch,
    recomputeBoxMembership,
  });

  // Comment Box 크기가 바뀌면 멤버십을 다시 센다(width/height 만, 디바운스).
  const commentDimsSig = useMemo(
    () => scopedCommentBoxes.map((b) => `${b.id}:${Math.round(b.width)}:${Math.round(b.height)}`).join('|'),
    [scopedCommentBoxes],
  );
  useEffect(() => {
    if (!commentDimsSig) return;
    const tid = setTimeout(() => {
      recomputeAllBoxesInActiveProject();
    }, 80);
    return () => clearTimeout(tid);
  }, [commentDimsSig, recomputeAllBoxesInActiveProject]);

  useEffect(() => {
    if (!pendingFocus || !canvasDataReady || !viewKey) return;
    restoreViewport(viewKey, undefined, viewData.bubbles.map((bubble) => bubble.id), { duration: 500, padding: 0.3 });
    useGraphStore.getState().clearFocus();
  }, [pendingFocus, canvasDataReady, viewKey, restoreViewport, viewData]);

  // 버블로 점프 — 렌더된 flowNodes 에 있을 때만(뷰 전환이 앞서도 되게 flowNodes 변화도 본다). §5.5 #17-1 — 두 프레임 뒤에 가운데 잡는다:
  // 같은 순간 IDE 창을 접어 도크 여백이 걷히는데 setCenter 는 재 둔 크기로 계산한다(한 프레임이면 rAF 가 ResizeObserver 보다 먼저 돈다).
  // 요청은 즉시 소비한다(`clearFocusNode`) — 물고 있으면 물리가 매 프레임 바꿔 예약이 계속 밀린다.
  const focusRafRef = useRef<{ outer: number; inner: number }>({ outer: 0, inner: 0 });
  useEffect(() => () => {
    cancelAnimationFrame(focusRafRef.current.outer);
    cancelAnimationFrame(focusRafRef.current.inner);
  }, [viewKey]);
  useEffect(() => {
    if (!focusNodeId || !rfRef.current || !canvasDataReady || !viewKey) return;
    const target = flowNodes.find((n) => n.id === focusNodeId);
    if (!target) return;
    const w = target.measured?.width ?? (target.width ?? 0);
    const h = target.measured?.height ?? (target.height ?? 0);
    const cx = target.position.x + w / 2;
    const cy = target.position.y + h / 2;
    cancelRestore();
    viewMemory.settle(viewKey);
    useGraphStore.getState().clearFocusNode();
    cancelAnimationFrame(focusRafRef.current.outer);
    cancelAnimationFrame(focusRafRef.current.inner);
    focusRafRef.current.outer = requestAnimationFrame(() => {
      focusRafRef.current.inner = requestAnimationFrame(() => {
        const state = useGraphStore.getState();
        if (state.activeProject !== activeProject || state.currentFolderId !== currentFolderId
          || state.interiorView?.kind !== interiorView?.kind) return;
        rfRef.current?.setCenter(cx, cy, { duration: 500, zoom: 1 });
      });
    });
  }, [focusNodeId, flowNodes, canvasDataReady, viewKey, cancelRestore, viewMemory, activeProject, currentFolderId, interiorView]);

  useCanvasDelete({ selectedCanvasItems, hiddenBubbleIdsRef });

  // 다중 선택된 버블을 감싸는 Comment Box 생성(언리얼 블루프린트식). 글 쓰는 자리·자동 반복은 비켜선다(§6).
  useCommand('canvas.createCommentBox', (e) => {
    if (!isSingleKeyPress(e)) return false;
    createCommentBoxFromSelection();
    return true;
  });

  // 디버그 모드 토글 — `` ` `` 와 `~` 는 같은 물리 키의 두 모양이다.
  const handleToggleDebug = useCallback((e: KeyboardEvent): boolean => {
    if (isTypingKeyEvent(e)) return false;
    useGraphStore.getState().toggleDebug();
    return true;
  }, []);
  useCommand('global.toggleDebug', handleToggleDebug);
  useCommand('global.toggleDebugAlt', handleToggleDebug);


  // 언로드 때도 보낸다. sendBeacon 은 http(s) 전용이라 패키지 앱(file://)에선 throw — 그땐 keepalive fetch(패키지 transport 가 loopback 으로 보낸다).
  // 예외가 visibilitychange 핸들러를 깨지 않게 try.
  const flushPositionsBeacon = useCallback(() => {
    const body = buildPositionPayload();
    if (!body || !positionSaveGate.needsUnloadFlush(body)) return;
    const url = `/api/bubbles/positions`;
    try {
      if (location.protocol === 'http:' || location.protocol === 'https:') {
        if (navigator.sendBeacon(url, new Blob([body], { type: 'application/json' }))) return;
      }
    } catch { /* fall through to fetch */ }
    try {
      void fetch(url, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      }).catch(() => {});
    } catch { /* noop */ }
  }, [buildPositionPayload, positionSaveGate]);

  useEffect(() => {
    const handleVisChange = (): void => { if (document.hidden) flushPositionsBeacon(); };
    const handleUnload = (): void => { flushPositionsBeacon(); };
    document.addEventListener('visibilitychange', handleVisChange);
    window.addEventListener('beforeunload', handleUnload);
    // §4 — 덮인 동안엔 주기 flush 를 걸지 않는다(조작·물리가 없어 보낼 것이 없다). 덮이는 순간 한 번 flush 해 직전 좌표를 남긴다.
    if (covered) {
      flushPositionsFetch();
      flushPhysicsExternals();
      return () => {
        document.removeEventListener('visibilitychange', handleVisChange);
        window.removeEventListener('beforeunload', handleUnload);
      };
    }
    const timer = setInterval(() => {
      flushPositionsFetch();
      flushPhysicsExternals();
    }, POSITION_SAVE_INTERVAL);
    return () => {
      document.removeEventListener('visibilitychange', handleVisChange);
      window.removeEventListener('beforeunload', handleUnload);
      clearInterval(timer);
    };
  }, [flushPositionsFetch, flushPositionsBeacon, flushPhysicsExternals, covered]);

  const { handleMarqueeStart, handleMarqueeEnd, handleShiftPressCapture, handleShiftMoveCapture, handleShiftReleaseCapture } = useShiftMarquee({ rfRef, scopedCommentBoxesRef, hiddenBubbleIdsRef, setStoreNodeSelection, displayNodesRef, storeNodeIdsRef, setFlowNodes });

  return (
    <div
      ref={rfContainerRef}
      className={`h-full w-full bg-vb-canvas ${transition !== 'none' ? `scene-${transition}` : ''}`}
      onContextMenu={handlePaneContextMenu}
      onPointerDownCapture={handleShiftPressCapture}
      onPointerMoveCapture={handleShiftMoveCapture}
      onPointerUpCapture={handleShiftReleaseCapture}
      onPointerCancelCapture={handleShiftReleaseCapture}
      {...nodeLongPress}
    >
      {/* §5.4 #31 (K) — 선택 초점은 이 래퍼가 구독한다. 본체가 구독하면 클릭마다 캔버스 전체가 다시 돈다. */}
      <SelectionFocusFlow
        nodes={displayNodes} edges={displayEdges}
        nodeTypes={nodeTypes} edgeTypes={edgeTypes}
        onNodesChange={handleNodesChange} onEdgesChange={onEdgesChange}
        onNodeDoubleClick={handleNodeDoubleClick}
        nodeDragThreshold={5}
        onNodeDragStart={handleNodeDragStart}
        onNodeDrag={handleNodeDrag}
        onNodeDragStop={handleNodeDragStop}
        onPaneClick={handleCanvasPaneClick}
        onSelectionStart={handleMarqueeStart}
        onSelectionEnd={handleMarqueeEnd}
        onSelectionContextMenu={handleSelectionContextMenu}
        onInit={(i) => { rfRef.current = i; previewBudget.setZoom(i.getViewport().zoom); }}
        // §5.1 #2-1 (G) ③④ — 움직이는 동안은 새로 굽지 않고 고른 미리보기를 바꾸지 않는다. 멈추면 그 줌으로 다시 고른다.
        onMoveStart={(event, viewport) => { previewBudget.setMoving(true, viewport.zoom); rememberViewport(event, viewport); }}
        onMoveEnd={(event, viewport) => { previewBudget.setMoving(false, viewport.zoom); rememberViewport(event, viewport); }}
        defaultEdgeOptions={{ style: { stroke: EDGE_STYLE.inactiveColor, strokeWidth: EDGE_STYLE.inactiveWidth }, type: 'curved', focusable: false, interactionWidth: 0 }}
        minZoom={zoomCtrlHeld || isMobileCanvas ? 0.1 : 0.5}
        maxZoom={zoomCtrlHeld ? 4 : 2}
        fitViewOptions={isMobileCanvas ? { maxZoom: 1.2 } : undefined}
        elevateNodesOnSelect={false}
        // React Flow 내부의 누적 판정 키 = Shift(위 상수 주석 — 사용자의 Ctrl/Cmd·Shift 클릭은 우리 손잡이가 받는다).
        multiSelectionKeyCode={MULTI_SELECT_KEYS}
        // §6 — 박스 선택은 걸치기만 해도 든다(위 상수 주석).
        selectionMode={SELECTION_MODE}
        // §5.4 #34 — 지우기 키는 `canvas.deleteSelection` 명령 하나다(레지스트리 · 스코프 · 입력칸 회피).
        //   React Flow 내장 지우기는 끈다 — 켜 두면 고른 버블을 노드 배열에서 몰래 빼 버린다(서버엔 남은 채).
        deleteKeyCode={null}
        onNodeMouseEnter={handleNodeMouseEnter}
        onNodeMouseLeave={handleNodeMouseLeave}
        proOptions={{ hideAttribution: true }}
        // §4 — 뷰포트 밖 노드·엣지는 렌더하지 않는다(React Flow 컬링).
        onlyRenderVisibleElements={CANVAS_LOD.CULL_OFFSCREEN}
        // 덮여 있으면 페인트만 끈다. display:none·언마운트 ❌ — 레이아웃이 살아 있어야
        // 노드 실측(measured)·handleBounds 가 유지되어 다시 보일 때 엣지가 엉뚱한 데서 출발하지 않는다.
        style={covered ? HIDDEN_CANVAS_STYLE : undefined}
        // `vibisual-canvas` — 이 캔버스만의 고르기 표시(끄는 상자의 결·묶음 상자 숨김, `index.css`).
        className={`vibisual-canvas bg-vb-canvas ${covered ? 'vibisual-canvas-idle' : ''}`}
      >
        <CanvasMemoLayer />
        <EdgeMask />
        {/* §5.4 #31 (K) — 첫 선택이 코로나 필터를 처음 그리느라 멈칫하지 않게, 보일 때 한 번 미리 그린다. */}
        <CoronaWarmup hidden={covered} />
        {/* §4 앱 테마 — 점 색은 의미 토큰 `canvas.dots`. React Flow 가 이 값을 CSS 변수로 실어 `var()` 가 그대로 먹는다. */}
        <Background variant={BackgroundVariant.Dots} gap={20} size={1} color="var(--color-vb-canvas-dots)" />
        {/* Screen-space decoration: stays put during pan/zoom and lets canvas gestures pass through. */}
        {activeProject && (
          <div aria-hidden="true" dir="auto" className={CANVAS_PROJECT_WATERMARK.className}>
            {activeProject}
          </div>
        )}
        {currentFolderId === null && interiorView === null && <LayoutBoundsBox resizable={!isMobileCanvas} />}
        {/* §5.9 캡처 버블 이어 붙이기 — 드래그·리사이즈 중 자석이 걸린 축을 보여 주는 가이드선. */}
        <CaptureSnapGuides />
        {/* §5.4 #31 — 무리를 잡고 있는 동안만 뜨는 한 줄("몇 개가 함께 가는가"). */}
        <LinkFocusHint />
        {interiorView?.kind === 'bundle' && (bundleFiles.loading || bundleFiles.failed) && <div role={bundleFiles.failed ? 'alert' : 'status'} className="absolute left-1/2 top-4 z-30 max-w-[calc(100%-2rem)] -translate-x-1/2 rounded bg-gray-900/95 px-3 py-2 text-[12px] text-gray-300">{bundleFiles.failed ? <button type="button" onClick={bundleFiles.retry}>{t('panel.folderList.retry')}</button> : t('panel.folderList.loadingMore', { loaded: bundleFiles.members.length, total: bundleFiles.total })}</div>}
        {interiorView?.kind === 'bundle' && <BundlePageControls page={bundlePage} count={bundleFiles.total} onChange={(page) => setBundlePageState({ id: bundleViewId, page })} />}
        {/* §2.1 (A) — 캔버스 안에 둔다: 덮이면 함께 숨고, 안내 위의 우클릭도 캔버스의 것이다. */}
        <CanvasStartGuide
          dataReady={canvasDataReady}
          agentCount={agents.length}
          hasPlacedNodes={storeNodeIdKey !== ''}
          menuOpen={ctxMenu !== null}
          onCreate={openCreateMenuAtCenter}
        />
        <CanvasControls
          activityBubblesVisible={activityBubblesVisible}
          onToggleActivityBubbles={toggleActivityBubbles}
          onCreateAgent={openCreateMenuAtCenter}
          createDisabled={interiorView !== null}
          onTidy={handleTidy}
          tidyBusy={tidying}
          tidyDisabled={interiorView !== null}
        />
        {debugMode && <DebugOverlay flowNodes={flowNodes} />}
        <DebugResizeRefresher flowNodes={flowNodes} debugMode={debugMode} />
      </SelectionFocusFlow>
      {ctxMenu && (
        <CanvasContextMenu
          x={ctxMenu.screenX}
          y={ctxMenu.screenY}
          canvasX={ctxMenu.canvasX}
          canvasY={ctxMenu.canvasY}
          focusFirst={ctxMenu.focusFirst}
          onCreateCustomAgent={createCustomAgent}
          onCreateCmdAgent={createCmdAgent}
          onCreateAutoAgent={createAutoAgent}
          onCreatePipeline={createPipeline}
          onCreateWorktree={createWorktree}
          onCreateCapture={handleCreateCapture}
          onCreateAppBubble={handleCreateAppBubble}
          onCreatePlay={handleCreatePlay}
          onCreateSpec={handleCreateSpec}
          onCreateLab={handleCreateLab}
          onCreateShelf={handleCreateShelf}
          onClose={handleCtxClose}
        />
      )}
      {/* §5.4 #34 — 버블·묶음 위 우클릭 메뉴(휴지통으로 이동·삭제). 빈 곳 메뉴와 자리가 갈린다. */}
      {bubbleMenu && (
        <BubbleContextMenu
          nodes={bubbleMenu.nodes}
          edges={bubbleMenu.edges}
          x={bubbleMenu.screenX}
          y={bubbleMenu.screenY}
          onAgentForm={applyAgentForm}
          textField={bubbleMenu.textField}
          onClose={closeBubbleMenu}
        />
      )}
      {/* §5.4 #36 (B) — 위성을 놓은 자리(또는 원 오른쪽)에 피는 꽃잎 고르기(앱은 레지스트리에서). */}
      {refBloom && (
        <RefLinkBloom
          x={refBloom.x}
          y={refBloom.y}
          facing={refBloom.facing}
          origin={refBloom.origin}
          color={refBloom.color}
          label={t('canvas.refLink.bloomLabel')}
          items={bloomItems}
          onPick={handleCreateLinkedApp}
          onClose={closeRefBloom}
        />
      )}
      {/* §5.9 화면/프로그램 캡처 소스 선택 팝업 (생성/다시 선택 공용). */}
      <CaptureSourcePicker
        open={capturePicker !== null}
        onClose={() => setCapturePicker(null)}
        onPick={handleCapturePick}
      />
      {/* §5.9 플레이테스트 클립 창(§7.21) — 노드 안이 아니라 여기서 그린다(버블이 컬링되면 보던 창도 사라진다). */}
      <GuardedOverlay kind="playtestClips"><PlaytestClipWindows /></GuardedOverlay>
      {/* 드래그 프리뷰 — 스크린 좌표계 SVG 오버레이 (화살표 포함, 마우스 커서 추적) */}
      <TaskEdgeDragPreview rfRef={rfRef} rfContainerRef={rfContainerRef} flowNodes={flowNodes} />
      {/* §5.4 #36 (B) — 궤도 위성에서 끄는 위성줄 미리보기(같은 그리기 조각·곡선 함수 — 놓는 순간 모양이 튀지 않게). */}
      <RefLinkDragPreview />
      {/* §5.4 #29 — 캔버스 클립보드/북마크 토스트. 어느 층 위에서도 보이게 body 포털 + `z-toast`(§5.4 #30). */}
      {canvasToast && createPortal(
        <div
          className={`pointer-events-none fixed left-1/2 top-14 z-toast -translate-x-1/2 rounded-md border px-3 py-1.5 text-xs font-medium shadow-lg ${
            canvasToast.kind === 'success'
              ? 'border-emerald-700 bg-emerald-900/90 text-emerald-200'
              : 'border-rose-700 bg-rose-900/90 text-rose-200'
          }`}
          role="status"
        >
          {canvasToast.msg}
        </div>,
        document.body,
      )}
      {/* 태스크 엣지 설정창(생성·편집)은 연 프로젝트에만 선다 — 다른 탭에 있는 동안은 그리지 않고,
          돌아오면 그 자리에 다시 선다. "엣지가 스토어에 있나"로는 못 가른다: 독립 창이 앞 프로젝트를
          구독 범위에 붙들면 그 엣지가 이 창 스토어에도 남는다(`taskEdgePopupOwner.ts`). */}
      {taskEdgePopup && isTaskEdgePopupOwnedByActiveProject(taskEdgePopup.projectName, activeProject) && (
        <>
          {/* popup 뒤에 source↔target 을 잇는 엣지 예시 — Connect 시 실제 엣지로 대체됨 */}
          <TaskEdgePopupPreview
            rfRef={rfRef}
            rfContainerRef={rfContainerRef}
            flowNodes={flowNodes}
            sourceId={taskEdgePopup.sourceAgentId}
            targetId={taskEdgePopup.targetAgentId}
            parallelOffset={previewOffsets?.parallelOffset ?? 0}
            targetAngularOffset={previewOffsets?.targetAngularOffset ?? 0}
          />
          <TaskEdgePopup
            sourceAgentId={taskEdgePopup.sourceAgentId}
            targetAgentId={taskEdgePopup.targetAgentId}
            screenX={taskEdgePopup.screenX}
            screenY={taskEdgePopup.screenY}
            onClose={() => setTaskEdgePopup(null)}
          />
        </>
      )}
      {taskEdgeEditPopup
        && isTaskEdgePopupOwnedByActiveProject(taskEdgeEditPopup.projectName, activeProject)
        && storeTaskEdges[taskEdgeEditPopup.edgeId] && (
        <GuardedOverlay kind="taskEdgeEdit">
          <TaskEdgePopup
            editingEdgeId={taskEdgeEditPopup.edgeId}
            sourceAgentId={storeTaskEdges[taskEdgeEditPopup.edgeId]!.sourceAgentId}
            targetAgentId={storeTaskEdges[taskEdgeEditPopup.edgeId]!.targetAgentId}
            screenX={taskEdgeEditPopup.screenX}
            screenY={taskEdgeEditPopup.screenY}
            onClose={closeTaskEdgeEdit}
          />
        </GuardedOverlay>
      )}
      <GuardedOverlay kind="contiBoard"><ContiBoardPanel /></GuardedOverlay>
      <GuardedOverlay kind="specBoard"><SpecBoardPanel /></GuardedOverlay>
      <GuardedOverlay kind="labPanel"><LabPanel /></GuardedOverlay>
      <GuardedOverlay kind="shelfPanel"><ShelfPanel /></GuardedOverlay>
    </div>
  );
});

/**
 * 디버그 토글·컨테이너 리사이즈 뒤 한 프레임 기다려 agent 노드를 다시 재게 한다(handleBounds 가 낡으면 Task Edge 가 엉뚱한 데서 나간다).
 * `useUpdateNodeInternals` 때문에 ReactFlow 자식으로 둔다.
 */
function DebugResizeRefresher({ flowNodes, debugMode }: { flowNodes: Node[]; debugMode: boolean }): null {
  const updateNodeInternals = useUpdateNodeInternals();
  useEffect(() => {
    const ids = flowNodes
      .filter((n) => (n.data as { bubbleType?: string }).bubbleType === 'agent')
      .map((n) => n.id);
    if (ids.length === 0) return;
    const raf1 = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        updateNodeInternals(ids);
      });
    });
    return () => cancelAnimationFrame(raf1);
    // flowNodes 식별자는 의존성에서 제외 — debugMode 변화 에만 반응 (deps 의도적 축소)
  }, [debugMode, updateNodeInternals]);
  return null;
}
