import { CanvasMemoLayer } from './CanvasMemoLayer.js';
import { useBundleFiles } from '../../hooks/useBundleFiles.js';
import { BundlePageControls } from './BundlePageControls.js';
import { satelliteSourceNodeId } from '@vibisual/shared';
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
import type { ActivityEdge, BubbleData, BubbleType, CommentBox, CaptureBubble, CaptureSourceInfo, TidySort } from '@vibisual/shared';
import { TIDY_LAYOUT, heatValueOf, tidyGeometryOf, LAYOUT_BOUNDS_DEFAULT, NODE_MIN_SIZE, EDGE_STYLE, POSITION_SAVE_INTERVAL, TASK_EDGE_STYLES, COMMENT_BOX_DEFAULTS, CAPTURE_BUBBLE_DEFAULTS, CAPTURE_SNAP, CANVAS_LOD, LAYOUT_CENTER_X, LAYOUT_CENTER_Y, SATELLITE_ORBIT_GAP, SATELLITE_TYPES, PLAY_BUBBLE_DEFAULT_HEIGHT, PLAY_BUBBLE_DEFAULT_WIDTH, PLAY_PREVIEW_DEFAULT_HEIGHT, PLAY_PREVIEW_DEFAULT_WIDTH, PLAY_PREVIEW_GAP, SPEC_BUBBLE_DEFAULT_HEIGHT, SPEC_BUBBLE_DEFAULT_WIDTH, LAB_BUBBLE_DEFAULT_HEIGHT, LAB_BUBBLE_DEFAULT_WIDTH, SHELF_BUBBLE_DEFAULT_HEIGHT, SHELF_BUBBLE_DEFAULT_WIDTH } from '@vibisual/shared';
// §5.4 #36 (A) — `bubble` 노드는 형태만 갈라 그린다(커스텀 에이전트의 말풍선 ↔ 원형 버블).
import { CanvasBubbleNode, noteAgentFormChange } from './AgentCardNode.js';
import { bundleInfoOf, bundleInteriorIds, bundleInteriorMembers, isBundleNodeId } from '../../utils/constellationView.js';
import { isProjectFolderNodeId, projectFolderBubbleOf, projectFolderInteriorEdges } from '../../utils/projectFolderView.js';
import { isDedicatedHubNodeId } from '../../utils/dedicatedBubbleInfo.js';
import { dedicatedHubPanels, dedicatedHubSourcesOf, planDedicatedHubs } from '../../utils/dedicatedBubbleView.js';
import { interiorViewKeyOf } from './canvasViewMemory.js';
import { archivedCardTaskNodes, loadCardTasks, useCardTaskStore } from './agentCardTaskState.js';
// §5.4 #36 (B) — 위성줄(에이전트 → 그 에이전트를 참조하는 앱 노드)과 궤도 위성 끌기 · 꽃잎 고르기.
import { RefLinkEdge } from './RefLinkEdge.js';
import { RefLinkDragPreview } from './RefLinkDragPreview.js';
import { RefLinkBloom, type RefBloomItem } from './RefLinkBloom.js';
import { useRefLinkDragStore, type RefLinkDrag, type RefLinkTarget } from '../../stores/refLinkDrag.js';
import { agentCardDiscCenter, isAgentCardForm, refLinkPairs, refLinkPairsKey, viewportShiftToShow, type OrbitOrigin } from './agentCard.js';
import { applyLinkViewToEdges, linkViewKey, linkViewSets } from './linkView.js';
import { applyBubbleVisibilityToEdges, applyBubbleVisibilityToNodes, canvasHiddenBubbleIds } from './bubbleVisibility.js';
import { appWorkFoldOf, decorateAppWorkNodes } from './appWorkFold.js';
import { useAppWorkPlan } from './useAppWorkPlan.js';
import { previewBudget } from '../../apps/previewBudget.js';
import { AGENT_CARD, APP_WORK, REF_BLOOM } from '@vibisual/shared';
// §5.4 #34 — 삭제 규칙 두 손(Delete 키 · 버블 우클릭 메뉴)이 나눠 쓰는 판정·메뉴.
import {
  bubbleDeleteAction,
  planSelectionDelete,
  runBubbleDelete,
  runSelectionDelete,
  selectionDeleteRunnerOf,
  type SelectedFlowEdge,
  type SelectedFlowNode,
} from './bubbleDeleteAction.js';
// §6 — 여러 개 고르기도 캔버스 전체가 한 규칙이다(박스·Shift·Ctrl/Cmd 가 노드 종류를 묻지 않는다).
import {
  applySelectChanges,
  commentBoxesInMarquee,
  isCanvasMultiSelectable,
  rectFromPoints,
  keepStoreSelectionOnly,
} from './canvasMultiSelect.js';
import { DRAG_MOVE_THRESHOLD_PX, flushDeferredBubbleSelect, isInteractiveTarget } from './bubbleSelectGesture.js';
import { BubbleContextMenu, BUBBLE_MENU_EVENT, type BubbleMenuRequest, type BubbleMenuTextField } from './BubbleContextMenu.js';
import { useCommand } from '../../hooks/useCommand.js';
import { isSingleKeyPress, isTypingKeyEvent } from './canvasBareKey.js';
import { CommentBoxNode } from './CommentBoxNode.js';
import { CaptureNode, CAPTURE_REPICK_EVENT } from './CaptureNode.js';
import { AppBubbleNode } from './AppBubbleNode.js';
import { PlayNode } from './PlayNode.js';
import { PlayPreviewNode } from './PlayPreviewNode.js';
import { SpecNode } from './SpecNode.js';
import { LabNode } from './LabNode.js';
import { ShelfNode } from './ShelfNode.js';
import { getInternalApp, INTERNAL_APPS } from '../../apps/registry.js';
import { appNodeForm, appNodeSize, formChangeMove, hasUserSize } from '../../apps/appNodeForm.js';
import { useCapturePrefsStore } from '../../stores/captureBubblePrefs.js';
import { useCaptureSnapGuideStore } from '../../stores/captureSnapGuides.js';
import { useCanvasCovered } from '../../stores/canvasVisibility.js';
import { computeCaptureDragSnap, type SnapRect } from './captureSnap.js';
import { resolveCanvasSelectionConflict, nativeSelectionKey, nativeSelectionCount } from './canvasSelectionChannel.js';
import { CaptureSnapGuides } from './CaptureSnapGuides.js';
import { CaptureSourcePicker } from './CaptureSourcePicker.js';
import { PlaytestClipWindows } from './PlaytestClipWindow.js';
import { CurvedEdge } from './CurvedEdge.js';
import { EdgeMask } from './EdgeMask.js';
import { CoronaWarmup } from './CoronaWarmup.js';
import { useGraphStore, selectActivePluginProjectPath } from '../../stores/graphStore.js';
import { placeSatellitePositions } from '../../utils/satellite.js';
import { toFlowNodes, shallowEqualData } from '../../utils/flowBuilder.js';
import type { SpawnField } from '../../utils/spawnZone.js';
import { calcBubbleSize } from '../../utils/sizeCalc.js';
import { usePhysicsLayout, type ExternalPhysicsNode, type PhysicsGroup, type PhysicsMove } from '../../hooks/usePhysicsLayout.js';
import { useBubbleLayout, useFolderLayout, usePipelineLayout, useInteriorLayout } from '../../hooks/useBubbleLayout.js';
// §5.1 #2-1 — 파일 얼굴(미디어 더블클릭 열기) · 작업물 별자리(앱 노드 중심 · 버블 밖 부모의 첫 자리).
import { useConstellationAppHubs } from '../../hooks/useConstellationAppHubs.js';
import { openFileBubble } from './fileBubbleOpen.js';
import { useTrashedAgents } from '../../hooks/useTrashedAgents.js';
import { CanvasContextMenu } from './CanvasContextMenu.js';
import { useCanvasCreateMenu, type CanvasMenuAnchor } from './canvasCreateMenu.js';
import { CanvasStartGuide } from './CanvasStartGuide.js';
import { canCreateMainViewBubble, isMainCanvasView } from './canvasScope.js';
import { shouldDismissOnOpen } from './agentDismiss.js';
import { DebugOverlay } from './DebugOverlay.js';
import { LayoutBoundsBox } from './LayoutBoundsBox.js';
import { CanvasControls } from './CanvasControls.js';
import { CANVAS_PROJECT_WATERMARK } from './constants.js';
import { canvasViewKey } from './canvasViewMemory.js';
import { useCanvasViewport } from './useCanvasViewport.js';
import { PositionSaveGate } from './positionSaveGate.js';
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
import { computeAngularOffsets, computeParallelOffsets } from './taskEdgeOffsets.js';
// §5.4 #33 — 버블 정리. 물리가 말하지 않는 "어디에 놓을까"를 정하는 순수 기하.
import { computeTidyLayout, computeTidySatellitesNested, tidyBandOf, type TidyItem, type TidyParentSeat, type TidySatellite } from './tidyLayout.js';
// §5.4 #33 (I) — "누구와 함께 앉나"는 여기가 쥔다(배치 기하와 갈라 둔다).
import { computeTidyGrouping, type TidySortItem } from './tidySort.js';
// §5.1 #2-2 — 새 버블의 첫 자리(주인 둘레 등장 영역 — 붐비면 바깥 고리로 넓힌다).
import { buildSpawnField, isSpawnZoneSeated, satelliteUpstreamOf, seatSpawnZoneBubbles } from './spawnZoneSeating.js';
import { useHeatScale } from '../../hooks/useHeatScale.js';
import { useCanvasClipboard } from '../../hooks/useCanvasClipboard.js';
import { useBookmarks } from '../../hooks/useBookmarks.js';
import { useCanvasHistory } from '../../hooks/useCanvasHistory.js';
import { useCoarsePointer, useIsNarrowViewport, useLongPress, isNarrowViewportNow } from '../../hooks/useIsMobile.js';
import { isCanvasSurfaceTarget } from './canvasSurface.js';
import { useNodeLongPressMenu } from './nodeLongPressMenu.js';
// §5.4 #31 — Ctrl/Cmd 를 쥔 채 에이전트를 잡으면 무리만 남고, 그대로 끌면 무리가 함께 간다.
import {
  clearLinkFocus,
  clearLinkHover,
  currentLinkPhase,
  focusLinkGroup,
  isLinkModifierHeld,
  releaseLinkGrab,
  setLinkModifierHeld,
} from '../../stores/linkFocus.js';
import { LinkFocusHint } from './LinkFocusHint.js';
import { SelectionFocusFlow } from './SelectionFocusFlow.js';
import type { LinkSatelliteRef } from './linkedBubbles.js';
import { openDomainBubble } from './openDomainBubble.js';
import { useWebOpenTargetStore } from '../../stores/webOpenTarget.js';
import { useTranslation } from 'react-i18next';

/** §5.1 #2-1 (B) — 묶음 안이 아닐 때의 빈 구성(참조 고정). */
const NO_BUNDLE_MEMBERS: BubbleData[] = [];
/** §5.1 #2-3 — 프로젝트 폴더 안이 아닐 때의 빈 입력(참조 고정 — 폴더 배치 memo 가 매 렌더 다시 돌지 않게). */
const NO_ACTIVITY_EDGES: ActivityEdge[] = [];
const NO_SATELLITE_MAP: Record<string, BubbleData[]> = {};
const nodeTypes: NodeTypes = { bubble: CanvasBubbleNode, commentBox: CommentBoxNode, captureNode: CaptureNode, appNode: AppBubbleNode, playNode: PlayNode, playPreviewNode: PlayPreviewNode, specNode: SpecNode, labNode: LabNode, shelfNode: ShelfNode };

/** §5.14 — 프리뷰 노드 id(`<recordId>__preview`) → 레코드 id. 드래그·락·PATCH 는 늘 레코드 id 로(레코드 하나가 노드 둘이다). */
function playRecordId(nodeId: string): string {
  return nodeId.endsWith('__preview') ? nodeId.slice(0, -'__preview'.length) : nodeId;
}
const edgeTypes: EdgeTypes = { curved: CurvedEdge, taskEdge: TaskEdgeComponent, refLink: RefLinkEdge };

/**
 * §5.4 #36 (B) — `+` 로 연 "이 에이전트를 참조해 만들기" 목록. 새 노드를 **어디에** 세울지를 함께 든다 —
 * 손잡이를 눌렀으면 카드 오른쪽(`beside`), 빈 곳에 놓았으면 놓은 자리(`drop`).
 */
/** §5.4 #36 (B) — 피어 있는 꽃잎 고르기 하나. 화면 좌표의 꽃과, 고르면 새 앱 노드가 설 캔버스 자리. */
interface RefBloomState {
  agentId: string;
  /** 꽃 가운데(화면 좌표). */
  x: number;
  y: number;
  /** 꽃잎이 향하는 쪽(라디안, 화면 좌표 — 0 = 오른쪽). 끌어온 방향 앞쪽이다. */
  facing: number;
  /** 보류 줄이 나오는 원(화면 좌표 — 원 중심·궤도 반지름). */
  origin: OrbitOrigin;
  /** 줄 색(에이전트 색). */
  color: string;
  /** 새 노드가 설 자리(캔버스 좌표) — 'beside' 는 말풍선 오른쪽에 차례로, 'drop' 은 놓은 자리. */
  place: { kind: 'beside' | 'drop'; x: number; cy: number; index: number };
}

/**
 * §5.4 #36 (B) — 손 아래의 앱 노드(화면 상자). 끄는 위성줄이 그 테두리에 붙고, 그 노드에 불이 켜진다.
 * 앱 노드가 아니면 null(다른 버블·창 위에서는 아무것도 잇지 않는다).
 */
function refLinkTargetAt(x: number, y: number): RefLinkTarget | null {
  const el = document.elementFromPoint(x, y)?.closest('.react-flow__node');
  const id = el?.getAttribute('data-id');
  if (!el || !id || !useGraphStore.getState().appBubbles.some((b) => b.id === id)) return null;
  const r = el.getBoundingClientRect();
  return { id, cx: r.left + r.width / 2, cy: r.top + r.height / 2, halfW: r.width / 2, halfH: r.height / 2 };
}

/** 물리로 움직인 store 기반 요소의 종류 — 이동 반영/영속화 경로가 종류마다 다르다. */
type PhysicsExternalKind = 'comment' | 'capture' | 'app' | 'play' | 'playPreview' | 'spec' | 'lab' | 'shelf';

/**
 * §5.4 #34 — 우클릭 메뉴가 **지금 무엇을 지울 참인가.** 여는 순간 확정해 담아 둔다 — 메뉴가 떠
 * 있는 동안 선택이 바뀌어도 눌렀을 때 지워지는 것은 그때 본 그것이어야 하기 때문이다.
 */
interface BubbleMenuTarget {
  nodes: SelectedFlowNode[];
  edges: SelectedFlowEdge[];
  screenX: number;
  screenY: number;
  /** §5.4 #36 (A) — 카드 입력칸에서 열었으면 그 칸(메뉴 맨 위에 글자 항목). */
  textField?: BubbleMenuTextField;
}

/** §4 — 덮였을 때 캔버스에 씌우는 스타일(참조 고정 — 매 렌더 새 객체 ❌). */
const HIDDEN_CANVAS_STYLE: React.CSSProperties = { visibility: 'hidden' };

/** §6 — 빈 묶음(참조 고정 — 비어 있을 때 매 렌더 새 집합을 만들어 헛 렌더를 부르지 않게). */
const EMPTY_SELECTION: ReadonlySet<string> = new Set();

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
  // Comment Box — 메인 뷰에서만, 현재 프로젝트만.
  const allCommentBoxes = useGraphStore((s) => s.commentBoxes);
  const selectedCommentBoxId = useGraphStore((s) => s.selectedCommentBoxId);
  const scopedCommentBoxes = useMemo<CommentBox[]>(() => {
    if (currentFolderId !== null || interiorView !== null) return [];
    if (!activeProject) return allCommentBoxes;
    return allCommentBoxes.filter((b) => b.projectName === activeProject);
  }, [allCommentBoxes, activeProject, currentFolderId, interiorView]);

  const commentBoxNodes = useMemo<Node[]>(() => {
    return scopedCommentBoxes.map((b) => ({
      id: b.id,
      type: 'commentBox' as const,
      // 드래그/리사이즈 중에는 patchCommentBoxLocal 이 b.x/b.y/b.width/b.height 를 직접 갱신하므로
      // 별도 오버라이드 없이 서버 + 로컬 낙관 업데이트가 한 채널로 통합. 서버 snapshot 이 도착하면
      // 자연스럽게 권위적 값으로 덮인다.
      position: { x: b.x, y: b.y },
      width: b.width,
      height: b.height,
      data: {
        commentBoxId: b.id,
        text: b.text,
        color: b.color,
        textColor: b.textColor,
        fontSize: b.fontSize,
        opacity: b.opacity,
        width: b.width,
        height: b.height,
      },
      // §6 — 고른 묶음의 한 칸(다른 store 노드와 같다). 우측 패널 칸(`selectedCommentBoxId`)의 표시는 노드가 따로 본다.
      selected: storeNodeSelection.has(b.id),
      draggable: true,
      // React Flow 의 박스 판정(노드 사각 전체)에서 뺀다 — 묶음에는 머리띠로만 든다(`commentBoxesInMarquee` · Shift 클릭).
      selectable: false,
      deletable: false,
      // 드래그는 헤더 strip(.comment-box-header) 에서만 시작 — UE 블프 코멘트 패턴.
      // 선택/편집 둘 다 헤더에서만 일어남.
      dragHandle: '.comment-box-header',
      // 노드 wrapper(`.react-flow__node-commentBox`)를 pointerEvents:none 으로 — 본문 빈 영역의 mousedown 이 pane 으로 떨어지게.
      // 헤더·NodeResizer 는 `CommentBoxNode` 안에서 'auto' 로 되살린다.
      style: { pointerEvents: 'none' },
      // "뒤에 깔리는" 효과는 DOM 렌더 순서로만 — displayNodes 에서 commentBox 를 먼저 push
      // → 같은 zIndex(=0) 일 때 후순위(버블) 가 위로 그려지고, hit-test 도 자연스럽게 버블 우선.
      // zIndex 를 음수로 주면 hit-test 가 뒤로 빠져서 빈 영역 클릭이 캔버스에 새므로 사용 금지.
    } as Node));
  }, [scopedCommentBoxes, storeNodeSelection]);
  const scopedCommentBoxesRef = useRef(scopedCommentBoxes);
  scopedCommentBoxesRef.current = scopedCommentBoxes;

  // ── §5.9 캡처 버블 — 메인 뷰에서만 렌더, 현재 프로젝트만 필터 ──
  const allCaptureBubbles = useGraphStore((s) => s.captureBubbles);
  const selectedCaptureBubbleId = useGraphStore((s) => s.selectedCaptureBubbleId);
  const scopedCaptureBubbles = useMemo<CaptureBubble[]>(() => {
    if (currentFolderId !== null || interiorView !== null) return [];
    if (!activeProject) return allCaptureBubbles;
    return allCaptureBubbles.filter((b) => b.projectName === activeProject);
  }, [allCaptureBubbles, activeProject, currentFolderId, interiorView]);

  // §5.9 핀 고정("항상 위") — prefs.pinned 인 캡처 버블만 높은 zIndex 로 다른 버블 위에 올린다.
  const capturePrefsMap = useCapturePrefsStore((s) => s.prefs);
  // §5.13 내부 앱 버블 — 메인 뷰에서만, 현재 프로젝트만.
  const storedAppBubbles = useGraphStore((s) => s.appBubbles);
  const cardTaskEntries = useCardTaskStore((s) => s.entries);
  const cardHistoryAgentIds = agents.filter((agent) => isAgentCardForm(agent)).map((agent) => agent.id).sort().join('|');
  const allAppBubbles = useMemo(() => {
    const archived = archivedCardTaskNodes(cardTaskEntries, storedAppBubbles, new Set(cardHistoryAgentIds.split('|')));
    return storedAppBubbles.filter((bubble) => !archived.has(bubble.id));
  }, [storedAppBubbles, cardTaskEntries, cardHistoryAgentIds]);
  useEffect(() => {
    const state = useGraphStore.getState();
    for (const agentId of cardHistoryAgentIds.split('|').filter(Boolean)) {
      const name = state.agentProjects[agentId] ?? activeProject;
      const project = Object.values(state.projects).find((item) => item.name === name);
      if (project) void loadCardTasks(project.path, agentId).catch(() => undefined);
    }
  }, [cardHistoryAgentIds, activeProject]);
  const selectedAppBubbleId = useGraphStore((s) => s.selectedAppBubbleId);
  const appBubbleNodes = useMemo<Node[]>(() => {
    if (currentFolderId !== null || interiorView !== null) return [];
    const scoped = activeProject
      ? allAppBubbles.filter((b) => b.projectName === activeProject)
      : allAppBubbles;
    return scoped.map((b) => {
      // §5.13 (M) — 크기는 앱 선언(defaultSize), 정한 적 없는 버블의 저장값은 생성 때 선언값일 뿐(옛 것은 200×200). §5.4 #36 (F) — 이어졌거나 결과를 담으면 화면(screenSize).
      // 형태는 파생(`appNodeForm`), 크기는 `appNodeSize` 한 벌 — 지금 형태에서 정했으면(`sizedForm`) 저장값이 이긴다.
      const form = appNodeForm(b);
      const size = appNodeSize(getInternalApp(b.appId), form, b);
      return {
        id: b.id,
        type: 'appNode' as const,
        position: { x: b.x, y: b.y },
        width: size.width,
        height: size.height,
        data: {
          appBubbleId: b.id,
          appId: b.appId,
          title: b.title,
          refKey: b.ref,
          projectName: b.projectName,
          preservePinned: b.preservePinned,
          // §5.4 #36 (C) — 결과 전달로 담긴 파일. 노드 이름·열기·미리보기가 이 값을 본다.
          file: b.file,
          // §5.4 #36 (F) — 형태 · 결과 버전(같은 이름으로 다시 와도 미리보기를 다시 굽는 열쇠) · 이어진 에이전트("만드는 중" 판정).
          form,
          fileAt: b.fileAt,
          linkedAgentIds: b.linkedAgentIds,
          // §5.4 #36 (G) — 지금 형태에서 사용자가 정한 크기인가(우클릭 [기본 크기로] 를 띄울지).
          userSized: hasUserSize(b),
          // §5.4 #36 (J) ① — 결과 칸 비율(크기 조절이 지킨다).
          stageAspect: b.stageAspect,
          // §5.4 #36 (H) — 이 노드에서 연결선·구슬 줄을 감췄나(①) · 지난 결과(③ 구슬 줄의 마지막 묶음).
          linksHidden: b.linksHidden,
          pastFiles: b.pastFiles,
          // §5.4 #36 (L) — 아직 결과가 없는 화면이 비출 작업물.
          workPreviews: b.workPreviews,
          width: size.width,
          height: size.height,
        },
        // §6 — `selected` 는 고른 묶음(`selectedAppBubbleId` 와 따로), 변경은 `handleNodesChange` 가 받는다. React Flow 가 고르는 건 박스 선택 중뿐(`flowSelectable`).
        // `measured` 를 빼지 마라 — 다시 지을 때마다 실측을 잊고, 실측 없는 노드는 어느 박스에도 "안"으로 셈한다(@xyflow `getNodesInside`).
        selected: storeNodeSelection.has(b.id),
        measured: { width: size.width, height: size.height },
        draggable: true,
        deletable: false,
      };
    });
  }, [allAppBubbles, storeNodeSelection, activeProject, currentFolderId, interiorView]);

  const captureBubbleNodes = useMemo<Node[]>(() => {
    return scopedCaptureBubbles.map((b) => ({
      id: b.id,
      type: 'captureNode' as const,
      position: { x: b.x, y: b.y },
      width: b.width,
      height: b.height,
      zIndex: capturePrefsMap[b.id]?.pinned ? 1000 : undefined,
      data: {
        captureBubbleId: b.id,
        sourceId: b.sourceId,
        sourceName: b.sourceName,
        sourceKind: b.sourceKind,
        width: b.width,
        height: b.height,
      },
      // §6 — 고른 묶음 칸(앱 노드와 같은 규칙 — 위 `appBubbleNodes` 주석).
      selected: storeNodeSelection.has(b.id),
      measured: { width: b.width, height: b.height },
      draggable: true,
      deletable: false,
      // 드래그는 헤더 strip 에서만 — 본체(영상) mousedown 은 캔버스 pane 으로 흘려보낸다.
      dragHandle: '.capture-bubble-header',
      style: { pointerEvents: 'none' },
    } as Node));
  }, [scopedCaptureBubbles, storeNodeSelection, capturePrefsMap]);

  // §5.14 플레이 버블 — 버튼 + (켜져 있으면) 옆 프리뷰. 메인 뷰·현재 프로젝트만.
  const allPlayBubbles = useGraphStore((s) => s.playBubbles);
  const selectedPlayBubbleId = useGraphStore((s) => s.selectedPlayBubbleId);
  const playNodes = useMemo<Node[]>(() => {
    // 노출 게이트 — 디버그 모드에서만 그린다(§7.7). 레코드·서버는 그대로 살아 있고 화면 노출만 닫는다.
    if (!debugMode) return [];
    if (currentFolderId !== null || interiorView !== null) return [];
    const scoped = activeProject ? allPlayBubbles.filter((b) => b.projectName === activeProject) : allPlayBubbles;
    const out: Node[] = [];
    for (const b of scoped) {
      out.push({
        id: b.id,
        type: 'playNode' as const,
        position: { x: b.x, y: b.y },
        width: b.width,
        height: b.height,
        data: {
          playBubbleId: b.id,
          projectName: b.projectName,
          width: b.width,
          height: b.height,
          title: b.title,
          recipe: b.recipe,
          status: b.status,
          attached: b.attached,
          url: b.url,
          error: b.error,
          previewOpen: b.previewOpen,
          preservePinned: b.preservePinned,
        },
        // §6 — 고른 묶음 칸(앱 노드와 같은 규칙). 표지와 프리뷰는 따로 사는 노드라 묶음에도 따로 든다.
        selected: storeNodeSelection.has(b.id),
        measured: { width: b.width, height: b.height },
        draggable: true,
        deletable: false,
      } as Node);
      // 프리뷰는 켜져 있고 URL 이 있을 때만. 버튼과 **독립 노드**라 따로 끌고 따로 지운다.
      if (b.previewOpen !== true || !b.url) continue;
      out.push({
        id: `${b.id}__preview`,
        type: 'playPreviewNode' as const,
        position: {
          x: b.previewX ?? b.x + b.width + PLAY_PREVIEW_GAP,
          y: b.previewY ?? b.y,
        },
        width: b.previewWidth ?? PLAY_PREVIEW_DEFAULT_WIDTH,
        height: b.previewHeight ?? PLAY_PREVIEW_DEFAULT_HEIGHT,
        data: {
          playBubbleId: b.id,
          url: b.url,
          title: b.title,
          width: b.previewWidth ?? PLAY_PREVIEW_DEFAULT_WIDTH,
          height: b.previewHeight ?? PLAY_PREVIEW_DEFAULT_HEIGHT,
          ownerAgentId: b.ownerAgentId,
        },
        selected: storeNodeSelection.has(`${b.id}__preview`),
        measured: {
          width: b.previewWidth ?? PLAY_PREVIEW_DEFAULT_WIDTH,
          height: b.previewHeight ?? PLAY_PREVIEW_DEFAULT_HEIGHT,
        },
        draggable: true,
        deletable: false,
        // 드래그는 헤더에서만 — 본체는 iframe 이라 마우스가 그 안의 페이지로 가야 한다.
        dragHandle: '.drag-handle',
      } as Node);
    }
    return out;
  }, [allPlayBubbles, storeNodeSelection, activeProject, currentFolderId, interiorView, debugMode]);

  // ── §5.15 스펙 보드 — 표지 한 장. 메인 뷰·현재 프로젝트만(플레이 버블과 같은 규칙) ──
  const allSpecDocs = useGraphStore((s) => s.specDocs);
  const selectedSpecDocId = useGraphStore((s) => s.selectedSpecDocId);
  const specNodes = useMemo<Node[]>(() => {
    // 노출 게이트 — 메뉴와 같은 §7.7 디버그 모드 전용(레코드·서버는 그대로). 사용자의 허락 없이 이 숨김을 풀지 말 것.
    if (!debugMode) return [];
    if (currentFolderId !== null || interiorView !== null) return [];
    const scoped = activeProject ? allSpecDocs.filter((d) => d.projectName === activeProject) : allSpecDocs;
    return scoped.map((d) => ({
      id: d.id,
      type: 'specNode' as const,
      position: { x: d.x, y: d.y },
      width: d.width,
      height: d.height,
      data: {
        specDocId: d.id,
        projectName: d.projectName,
        width: d.width,
        height: d.height,
        title: d.title,
        items: d.items,
        bodyRevision: d.bodyRevision,
        preservePinned: d.preservePinned,
      },
      // §6 — 고른 묶음 칸(앱 노드와 같은 규칙).
      selected: storeNodeSelection.has(d.id),
      measured: { width: d.width, height: d.height },
      draggable: true,
      deletable: false,
    } as Node));
  }, [allSpecDocs, storeNodeSelection, activeProject, currentFolderId, interiorView, debugMode]);

  // ── §5.18 에이전트 랩 — 표지 한 장. 메인 뷰·현재 프로젝트만(스펙 보드와 같은 규칙) ──
  const allLabRuns = useGraphStore((s) => s.labRuns);
  const selectedLabRunId = useGraphStore((s) => s.selectedLabRunId);
  const labNodes = useMemo<Node[]>(() => {
    // 노출 게이트 — 메뉴와 같은 §7.7 디버그 모드 전용(레코드·서버는 그대로). 사용자의 허락 없이 이 숨김을 풀지 말 것.
    if (!debugMode) return [];
    if (currentFolderId !== null || interiorView !== null) return [];
    const scoped = activeProject ? allLabRuns.filter((r) => r.projectName === activeProject) : allLabRuns;
    return scoped.map((r) => ({
      id: r.id,
      type: 'labNode' as const,
      position: { x: r.x, y: r.y },
      width: r.width,
      height: r.height,
      data: {
        labRunId: r.id,
        projectName: r.projectName,
        width: r.width,
        height: r.height,
        title: r.title,
        variants: r.variants,
        status: r.status,
        promotedVariantId: r.promotedVariantId,
        preservePinned: r.preservePinned,
      },
      // §6 — 고른 묶음 칸(앱 노드와 같은 규칙).
      selected: storeNodeSelection.has(r.id),
      measured: { width: r.width, height: r.height },
      draggable: true,
      deletable: false,
    } as Node));
  }, [allLabRuns, storeNodeSelection, activeProject, currentFolderId, interiorView, debugMode]);

  // ── §5.20 스크립트 선반 — 선반 그 자체. 메인 뷰·현재 프로젝트만(랩과 같은 규칙) ──
  const allShelfBubbles = useGraphStore((s) => s.shelfBubbles);
  const selectedShelfBubbleId = useGraphStore((s) => s.selectedShelfBubbleId);
  const shelfNodes = useMemo<Node[]>(() => {
    // 노출 게이트 — 메뉴와 같은 §7.7 디버그 모드 전용(레코드·서버는 그대로). 사용자의 허락 없이 이 숨김을 풀지 말 것.
    if (!debugMode) return [];
    if (currentFolderId !== null || interiorView !== null) return [];
    const scoped = activeProject ? allShelfBubbles.filter((b) => b.projectName === activeProject) : allShelfBubbles;
    return scoped.map((b) => ({
      id: b.id,
      type: 'shelfNode' as const,
      position: { x: b.x, y: b.y },
      width: b.width,
      height: b.height,
      data: {
        shelfBubbleId: b.id,
        projectName: b.projectName,
        width: b.width,
        height: b.height,
        title: b.title,
        items: b.items,
        preservePinned: b.preservePinned,
      },
      // §6 — 고른 묶음 칸(앱 노드와 같은 규칙).
      selected: storeNodeSelection.has(b.id),
      measured: { width: b.width, height: b.height },
      draggable: true,
      deletable: false,
    } as Node));
  }, [allShelfBubbles, storeNodeSelection, activeProject, currentFolderId, interiorView, debugMode]);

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
  }, [hiddenBubbleIds, onNodesChange, onEdgesChange]);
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
  }, [storeNodeIdKey]);

  /** §6 — 고른 묶음 전부(일반 버블 + store 노드 + 선). `Delete`·묶음 메뉴가 같은 목록을 본다(각자 모으면 한쪽이 store 노드를 빠뜨린다). */
  const selectedCanvasItems = useCallback((): { nodes: Node[]; edges: Edge[] } => {
    const storeSel = storeNodeSelectionRef.current;
    const hidden = hiddenBubbleIdsRef.current;
    const nodes = flowNodesRef.current.filter((n) => n.selected && !hidden.has(n.id));
    if (storeSel.size > 0) {
      for (const n of displayNodesRef.current) if (storeSel.has(n.id)) nodes.push(n);
    }
    return { nodes, edges: flowEdgesRef.current.filter((ed) => ed.selected && !hidden.has(ed.source) && !hidden.has(ed.target)) };
  }, []);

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
  }, [storeSelectedElementId, nativeSelKey, setFlowNodes, setEdges]);

  // §5.9 캡처 소스 picker — 생성(canvas 좌표) 또는 다시 선택(repickId) 두 모드.
  const [capturePicker, setCapturePicker] = useState<{ canvasX: number; canvasY: number; repickId?: string } | null>(null);

  /**
   * §5.9 이어 붙이기 — 드래그 중 자석으로 **보정된** 최종 좌표. React Flow 가 주는 node.position 은
   * 손이 있던 생좌표라, dragStop 에서 그걸 그대로 저장하면 붙여 놓은 위치가 다시 어긋난다.
   */
  const captureSnapRef = useRef<{ id: string; x: number; y: number } | null>(null);

  /** 드래그 중인 캡처 버블의 이웃 후보(같은 프로젝트) — 자기 자신은 제외. */
  const captureSnapNeighbors = useCallback((id: string, projectName: string | undefined): SnapRect[] => {
    return useGraphStore.getState().captureBubbles
      .filter((b) => b.id !== id && (!projectName || b.projectName === projectName))
      .map((b) => ({ id: b.id, x: b.x, y: b.y, width: b.width, height: b.height }));
  }, []);

  // §5.13 — 내부 앱 버블 생성. 어떤 앱인지는 레지스트리 id 로만 알고,

  //   기본 크기도 그 선언에서 가져온다 — 앱이 늘어도 이 함수는 그대로다.

  const handleCreateAppBubble = useCallback((appId: string, cx: number, cy: number) => {

    const store = useGraphStore.getState();

    // §5.7 #26 — 앱 버블도 메인 뷰 전용이다(폴더·워크트리 안에서는 그려지지 않는다).
    if (!canCreateMainViewBubble(store)) return;

    const project = store.activeProject!;

    const app = getInternalApp(appId);

    // 놓아 둔 앱은 명패로 선다(이은 것도 결과도 없다 — §5.4 #36 (F) 형태 판정).
    const size = appNodeSize(app, 'nameplate', { width: 200, height: 200 });

    // §5.4 #36 (F) — 화면 먼저(낙관 생성). 꽃잎 고르기와 같은 store 경로다.
    store.createAppBubble({
      projectName: project,
      appId,
      x: cx - size.width / 2,
      y: cy - size.height / 2,
      width: size.width,
      height: size.height,
    });

  }, []);


  const handleCreateCapture = useCallback((canvasX: number, canvasY: number) => {
    setCapturePicker({ canvasX, canvasY });
  }, []);

  /** §5.14 — 플레이 버블 생성. 실행법은 서버가 탐지해 붙인다(묻지 않는다 — 놓자마자 누를 수 있게). 못 찾으면 "실행법 모름" → 누르면 탐지 → 에이전트 위임. */
  const handleCreatePlay = useCallback((canvasX: number, canvasY: number) => {
    const store = useGraphStore.getState();
    // §5.7 #26 — 메인 뷰 전용 버블이다. 폴더·워크트리 안에서 만들면 지금 화면에는 그려지지 않고
    //   부모 캔버스에 유령이 앉는다(누른 사람에게는 "아무 일도 안 일어남"으로 읽힌다).
    if (!canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    void store.createPlayBubble({
      projectName: project,
      x: canvasX - PLAY_BUBBLE_DEFAULT_WIDTH / 2,
      y: canvasY - PLAY_BUBBLE_DEFAULT_HEIGHT / 2,
    });
  }, []);

  /** §5.15 — 스펙 보드 생성. 놓자마자 보드를 열어 본문부터 쓰게 한다(빈 표지만 놓으면 영영 비어 있는다). */
  const handleCreateSpec = useCallback((canvasX: number, canvasY: number) => {
    const store = useGraphStore.getState();
    // §5.7 #26 — 메인 뷰 전용 버블이다. 폴더·워크트리 안에서 만들면 지금 화면에는 그려지지 않고
    //   부모 캔버스에 유령이 앉는다(누른 사람에게는 "아무 일도 안 일어남"으로 읽힌다).
    if (!canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    void (async () => {
      const doc = await store.createSpecDoc({
        projectName: project,
        x: canvasX - SPEC_BUBBLE_DEFAULT_WIDTH / 2,
        y: canvasY - SPEC_BUBBLE_DEFAULT_HEIGHT / 2,
      });
      if (doc) useGraphStore.getState().openSpecBoard(doc.id);
    })();
  }, []);

  /** §5.18 — 에이전트 랩 생성. 놓자마자 패널을 열어 과제부터 쓰게 한다(스펙 보드와 같다). */
  const handleCreateLab = useCallback((canvasX: number, canvasY: number) => {
    const store = useGraphStore.getState();
    // §5.7 #26 — 메인 뷰 전용 버블이다. 폴더·워크트리 안에서 만들면 지금 화면에는 그려지지 않고
    //   부모 캔버스에 유령이 앉는다(누른 사람에게는 "아무 일도 안 일어남"으로 읽힌다).
    if (!canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    void (async () => {
      const run = await store.createLabRun({
        projectName: project,
        x: canvasX - LAB_BUBBLE_DEFAULT_WIDTH / 2,
        y: canvasY - LAB_BUBBLE_DEFAULT_HEIGHT / 2,
      });
      if (run) useGraphStore.getState().openLabPanel(run.id);
    })();
  }, []);

  /** §5.20 — 스크립트 선반 생성. 놓자마자 패널을 열어 첫 항목을 올리게 한다(스펙·랩과 같다). */
  const handleCreateShelf = useCallback((canvasX: number, canvasY: number) => {
    const store = useGraphStore.getState();
    // §5.7 #26 — 메인 뷰 전용 버블이다. 폴더·워크트리 안에서 만들면 지금 화면에는 그려지지 않고
    //   부모 캔버스에 유령이 앉는다(누른 사람에게는 "아무 일도 안 일어남"으로 읽힌다).
    if (!canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    void (async () => {
      const bubble = await store.createShelfBubble({
        projectName: project,
        x: canvasX - SHELF_BUBBLE_DEFAULT_WIDTH / 2,
        y: canvasY - SHELF_BUBBLE_DEFAULT_HEIGHT / 2,
      });
      if (bubble) useGraphStore.getState().openShelfPanel(bubble.id);
    })();
  }, []);

  // CaptureNode 의 "다시 선택" 요청 → 같은 picker 를 repick 모드로 연다.
  useEffect(() => {
    function onRepick(e: Event): void {
      const id = (e as CustomEvent<{ id?: string }>).detail?.id;
      if (id) setCapturePicker({ canvasX: 0, canvasY: 0, repickId: id });
    }
    window.addEventListener(CAPTURE_REPICK_EVENT, onRepick);
    return () => window.removeEventListener(CAPTURE_REPICK_EVENT, onRepick);
  }, []);

  // §5.4 #34 — 버블 위 우클릭 메뉴. **여는 곳은 노드, 그리는 곳은 여기다** — 노드 안에서 그리면
  //   원형 버블의 `overflow-hidden` 에 잘리고 형제 버블에 가린다(CaptureNode 의 repick 위임과 같은
  //   패턴 · 캡처 클립 창도 같은 이유로 여기서 그린다).
  const [bubbleMenu, setBubbleMenu] = useState<BubbleMenuTarget | null>(null);

  /** §5.4 #36 (A) — 말풍선 ↔ 버블 전환은 원 중심을 지킨다(좌표가 좌상단이라 그대로면 원이 튄다). 영속은 기존 위치 경로(`positionsRef` → 주기 flush). */
  const applyAgentForm = useCallback((nodeId: string, form: 'card' | 'bubble') => {
    const node = flowNodesRef.current.find((n) => n.id === nodeId);
    if (node) {
      const data = node.data as unknown as BubbleData;
      const disc = agentCardDiscCenter();
      let pos: { x: number; y: number };
      if (form === 'card') {
        // 지금은 버블 — 그 중심이 원 중심이 된다.
        const curW = node.measured?.width ?? calcBubbleSize(data);
        const curH = node.measured?.height ?? curW;
        pos = { x: node.position.x + curW / 2 - disc.x, y: node.position.y + curH / 2 - disc.y };
      } else {
        // 지금은 말풍선 — 원 중심에 버블이 선다.
        const size = calcBubbleSize(data);
        pos = { x: node.position.x + disc.x - size / 2, y: node.position.y + disc.y - size / 2 };
      }
      positionsRef.current.set(nodeId, pos);
      setFlowNodes((cur) => cur.map((n) => (n.id === nodeId ? { ...n, position: pos } : n)));
    }
    // 말풍선이 펴지는 전이는 바꾼 그 순간에만 돈다(화면 밖에서 돌아올 때마다 다시 펴지지 않게).
    if (form === 'card') noteAgentFormChange(nodeId);
    useGraphStore.getState().setAgentForm(nodeId, form);
  }, [setFlowNodes]);

  /** 메뉴 대상은 여는 순간 확정(탐색기 규칙): 묶음 상자 위·고른 것 안의 버블 위면 고른 것 전부, 고르지 않은 버블 위면 그 하나만. */
  const openBubbleMenuAt = useCallback((
    nodeId: string | null,
    screenX: number,
    screenY: number,
    textField?: BubbleMenuTextField,
    groupOnly = false,
  ): boolean => {
    // §5.4 #36 (A) — 카드 입력칸에서 부른 것이면 묶음과 무관하게 **그 카드 하나**다(글을 치던 칸의 메뉴다).
    if (textField && nodeId != null) {
      const card = flowNodesRef.current.find((nd) => nd.id === nodeId);
      if (!card) return false;
      setBubbleMenu({ nodes: [card], edges: [], screenX, screenY, textField });
      return true;
    }
    // §6 — 묶음은 일반 버블·store 노드(앱·캡처…)·선 전부다(`Delete` 와 같은 목록 — `selectedCanvasItems`).
    const { nodes: selNodes, edges: selEdges } = selectedCanvasItems();
    const many = selNodes.length + selEdges.length > 1;
    const inSelection = nodeId != null && selNodes.some((nd) => nd.id === nodeId);
    if (nodeId == null || (inSelection && many)) {
      if (selNodes.length + selEdges.length === 0) return false;
      setBubbleMenu({ nodes: selNodes, edges: selEdges, screenX, screenY });
      return true;
    }
    // 자기 메뉴가 따로 있는 노드의 물음(`groupOnly`)이면 묶음이 아닐 때 여기서 멈춘다 — 그 노드가 제 메뉴를 연다.
    if (groupOnly) return false;
    const one = flowNodesRef.current.find((nd) => nd.id === nodeId);
    if (!one) return false;
    // §5.4 #36 (A) — 우클릭은 아무것도 곧바로 바꾸지 않는다. 형태 전환은 이 메뉴 맨 아래 한 줄이다(`BubbleContextMenu`).
    setBubbleMenu({ nodes: [one], edges: [], screenX, screenY });
    return true;
  }, [selectedCanvasItems]);

  useEffect(() => {
    function onBubbleMenu(e: Event): void {
      const d = (e as CustomEvent<BubbleMenuRequest>).detail;
      if (!d) return;
      // 요청한 쪽이 답을 동기로 읽는다(`openGroupMenuIfGrouped`) — 열었으면 그 노드는 제 메뉴를 열지 않는다.
      if (openBubbleMenuAt(d.nodeId, d.screenX, d.screenY, d.textField, d.groupOnly === true)) d.handled = true;
    }
    window.addEventListener(BUBBLE_MENU_EVENT, onBubbleMenu);
    return () => window.removeEventListener(BUBBLE_MENU_EVENT, onBubbleMenu);
  }, [openBubbleMenuAt]);
  const closeBubbleMenu = useCallback(() => setBubbleMenu(null), []);

  /** 묶음 상자 위 우클릭 — 상자가 `pointer-events: all` 로 버블을 가려, 이게 없으면 빈 곳 메뉴로 샌다. 상자는 지금 안 그리지만(`index.css`) 다시 설 날을 위한 그물이다. */
  const handleSelectionContextMenu = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    openBubbleMenuAt(null, e.clientX, e.clientY);
  }, [openBubbleMenuAt]);

  const handleCapturePick = useCallback((source: CaptureSourceInfo) => {
    const picker = capturePicker;
    setCapturePicker(null);
    if (!picker) return;
    const store = useGraphStore.getState();
    if (picker.repickId) {
      void store.updateCaptureBubble(picker.repickId, {
        sourceId: source.id,
        sourceName: source.name,
        sourceKind: source.kind,
      });
      return;
    }
    // §5.7 #26 — 메인 뷰 전용 버블이다. 폴더·워크트리 안에서 만들면 지금 화면에는 그려지지 않고
    //   부모 캔버스에 유령이 앉는다(누른 사람에게는 "아무 일도 안 일어남"으로 읽힌다).
    if (!canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    void store.createCaptureBubble({
      projectName: project,
      // picker 는 버블 중심을 클릭 지점에 맞추도록 half-size 만큼 당겨 배치.
      x: picker.canvasX - CAPTURE_BUBBLE_DEFAULTS.DEFAULT_WIDTH / 2,
      y: picker.canvasY - CAPTURE_BUBBLE_DEFAULTS.DEFAULT_HEIGHT / 2,
      width: CAPTURE_BUBBLE_DEFAULTS.DEFAULT_WIDTH,
      height: CAPTURE_BUBBLE_DEFAULTS.DEFAULT_HEIGHT,
      sourceId: source.id,
      sourceName: source.name,
      sourceKind: source.kind,
    });
  }, [capturePicker]);

  // 화면 좌표에서 캔버스 생성 메뉴를 연다 — 우클릭(handlePaneContextMenu)과 터치 롱프레스가 공유.
  //   "여기가 캔버스인가"는 `canvasSurface` 한 곳이 답한다 — IDE 창·보드 패널은 화면에서는 캔버스를
  //   덮지만 DOM 으로는 이 컨테이너의 자식이라, 그 안의 손짓이 여기까지 거슬러 올라온다.
  const openCanvasMenuAt = useCallback((clientX: number, clientY: number, target: EventTarget | null) => {
    if (!isCanvasSurfaceTarget(target)) return;
    if (!rfRef.current) return;
    const canvasPos = rfRef.current.screenToFlowPosition({ x: clientX, y: clientY });
    setCtxMenu({ screenX: clientX, screenY: clientY, canvasX: canvasPos.x, canvasY: canvasPos.y });
    useGraphStore.getState().selectNode(null);
  }, []);

  // §5.4 #13 — 조작 줄 버튼 · 첫 사용 안내 · 단축키가 여는 같은 메뉴(캔버스 가운데).
  const openCreateMenuAtCenter = useCanvasCreateMenu({
    containerRef: rfContainerRef, flowRef: rfRef, interior: interiorView !== null,
    onOpen: useCallback((anchor: CanvasMenuAnchor) => {
      setCtxMenu(anchor);
      useGraphStore.getState().selectNode(null);
    }, []),
  });

  const handlePaneContextMenu = useCallback((e: MouseEvent | React.MouseEvent) => {
    // 버블 위·캔버스 조작 패널 위, 그리고 캔버스를 덮고 선 창 안이면 여기서 손을 뗀다.
    //   막지 못하면 그 창의 자기 메뉴 대신 캔버스 생성 메뉴가 뜬다(preventDefault 도 하지 않는다).
    if (!isCanvasSurfaceTarget(e.target)) return;
    e.preventDefault();
    openCanvasMenuAt(e.clientX, e.clientY, e.target);
  }, [openCanvasMenuAt]);

  // §4 — 터치엔 우클릭이 없어 생성 메뉴는 롱프레스. 컨테이너 전체에서 받으므로 캔버스인지는 `openCanvasMenuAt` 이 가린다(IDE 글자를 꾹 눌러도 안 열리게).
  const canvasLongPress = useLongPress(openCanvasMenuAt);
  // §5.4 #34 — 버블·노드 위 길게 누르기 = 그 버블의 우클릭 메뉴(iOS 처럼 길게 눌러도 contextmenu 가 없는 브라우저).
  //   노드 래퍼의 d3-drag 가 버블 단계 터치를 삼키므로 **캡처 단계**로 받는다. 빈 곳 길(`canvasLongPress`)도 d3-zoom 이 같은 식으로 삼켜 함께 넘긴다.
  const nodeLongPress = useNodeLongPressMenu(canvasLongPress);

  const handleCtxClose = useCallback(() => {
    setCtxMenu(null);
    useGraphStore.getState().selectNode(null);
  }, []);

  const handleCanvasPaneClick = useCallback(() => {
    handleCtxClose();
    useGraphStore.getState().dismissCanvasControls();
  }, [handleCtxClose]);

  // ─── 전체 위치 저장 (드래그 종료 / 물리 슬립 / 주기적 / 탭 전환) ───
  // §5.10 — 내부 뷰(휴지통) 진입 여부를 flush 시점에 최신값으로 보려면 ref 가 필요하다.
  //   interiorView 를 콜백 deps 로 넣으면 물리 엔진 onSleep 콜백 신원까지 흔들려서 ref 로 읽는다.
  const interiorViewRef = useRef(interiorView);
  useEffect(() => { interiorViewRef.current = interiorView; }, [interiorView]);
  const positionSaveGate = useMemo(() => new PositionSaveGate(), []);

  const buildPositionPayload = useCallback((): string | null => {
    // 휴지통 내부 뷰의 좌표는 임시 나열 배치다. 이걸 저장하면 버려진 에이전트의 원래 캔버스
    // 좌표가 덮여 복구해도 제자리로 못 돌아온다(내부 뷰에서는 위치를 서버에 쓰지 않는다).
    if (interiorViewRef.current !== null) return null;
    const nodes = flowNodesRef.current;
    if (nodes.length === 0) return null;
    const positions = nodes
      // §5.1 #2-1 (B) · #2-3 — 묶음·프로젝트 폴더 버블은 화면이 짓는 자리(서버 노드가 아니다) — 저장하지 않는다.
      .filter((n) => (n.position.x !== 0 || n.position.y !== 0) && !isBundleNodeId(n.id) && !isProjectFolderNodeId(n.id))
      .map((n) => ({ id: n.id, x: n.position.x, y: n.position.y }));
    if (positions.length === 0) return null;
    return JSON.stringify({ positions });
  }, []);

  const flushPositionsFetch = useCallback(() => {
    const body = buildPositionPayload();
    if (!body) return;
    const ticket = positionSaveGate.begin(body);
    if (ticket === null) return;
    try {
      void fetch(`/api/bubbles/positions`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).then(
        (response) => positionSaveGate.settle(ticket, response.ok),
        () => positionSaveGate.settle(ticket, false),
      );
    } catch { positionSaveGate.settle(ticket, false); }
  }, [buildPositionPayload, positionSaveGate]);

  // 물리 대상 확장 — 사각 요소(메모·캡처·앱·플레이)도 물리 바디. store 노드라 이동은 `applyPhysicsMoves` 로 낙관 반영하고, 정착(슬립) 때 요소당 한 번 PATCH.
  const physicsKindById = useMemo(() => {
    const map = new Map<string, PhysicsExternalKind>();
    for (const n of commentBoxNodes) map.set(n.id, 'comment');
    for (const n of captureBubbleNodes) map.set(n.id, 'capture');
    for (const n of appBubbleNodes) map.set(n.id, 'app');
    for (const n of playNodes) map.set(n.id, n.type === 'playPreviewNode' ? 'playPreview' : 'play');
    for (const n of specNodes) map.set(n.id, 'spec');
    for (const n of labNodes) map.set(n.id, 'lab');
    for (const n of shelfNodes) map.set(n.id, 'shelf');
    return map;
  }, [commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes]);

  const physicsExternals = useMemo<ExternalPhysicsNode[]>(() => {
    const out: ExternalPhysicsNode[] = [];
    // 코멘트 박스는 밀릴 때 담고 있던 버블을 데리고 가야 그룹이 안 깨진다.
    const carryByBoxId = new Map<string, string[]>();
    for (const b of scopedCommentBoxes) carryByBoxId.set(b.id, b.childNodeIds);

    const pushRects = (list: Node[], group: PhysicsGroup): void => {
      for (const n of list) {
        const w = typeof n.width === 'number' ? n.width : 0;
        const h = typeof n.height === 'number' ? n.height : 0;
        if (w <= 0 || h <= 0) continue;
        out.push({
          id: n.id,
          x: n.position.x,
          y: n.position.y,
          width: w,
          height: h,
          shape: 'rect',
          group,
          movable: true,
          carryIds: group === 'commentBox' ? carryByBoxId.get(n.id) : undefined,
        });
      }
    };
    pushRects(commentBoxNodes, 'commentBox');
    // 핀 고정("항상 위")한 캡처 버블은 물리에서 뺀다 — 다른 것 위에 겹쳐 두려고 켜는 기능이라
    // 물리가 밀어내면 그 의도를 정면으로 거스른다.
    pushRects(captureBubbleNodes.filter((n) => !capturePrefsMap[n.id]?.pinned), 'panel');
    pushRects(appBubbleNodes, 'panel');
    pushRects(playNodes, 'panel');
    pushRects(specNodes, 'panel');
    pushRects(labNodes, 'panel');
    pushRects(shelfNodes, 'panel');

    // 워크트리 생성 실패 표식은 물리에 태우지 않는다 — 2.2초 떴다 사라지는 알림이 정리해 둔 배치를 밀면 안 된다.
    return out;
  }, [commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes, shelfNodes, scopedCommentBoxes, capturePrefsMap]);
  /**
   * §5.1 #2-2 — 새 버블의 등장 영역이 세는 사각 창(물리와 같은 목록). 동기화 effect 가 읽는다 — 의존성에 넣으면
   * 앱 노드를 끌 때마다 effect 가 다시 돈다.
   */
  const physicsExternalsRef = useRef<ExternalPhysicsNode[]>(physicsExternals);
  physicsExternalsRef.current = physicsExternals;

  /** 물리로 움직인 store 요소 — 정착 시점에 한 번씩 PATCH 하고 락을 푼다. */
  const physicsMovedRef = useRef<Map<string, PhysicsExternalKind>>(new Map());
  /** 멤버십 재계산 함수는 아래에서 선언되므로 ref 로 건너 받는다(선언 순서 회피). */
  const recomputeAllBoxesRef = useRef<() => void>(() => {});

  const applyPhysicsMoves = useCallback((moves: PhysicsMove[]) => {
    const store = useGraphStore.getState();
    for (const mv of moves) {
      const kind = physicsKindById.get(mv.id);
      if (!kind) continue;
      if (!physicsMovedRef.current.has(mv.id)) {
        physicsMovedRef.current.set(mv.id, kind);
        // 이동 중 도착한 서버 스냅샷이 옛 좌표로 되돌리지 못하게 락 — 정착 후 PATCH 하고 푼다.
        if (kind === 'comment') store.setCommentBoxDragLock(mv.id, true);
        else if (kind === 'capture') store.setCaptureBubbleDragLock(mv.id, true);
        else if (kind === 'app') store.setAppBubbleDragLock(mv.id, true);
        else if (kind === 'spec') store.setSpecDocDragLock(mv.id, true);
        else if (kind === 'lab') store.setLabRunDragLock(mv.id, true);
        else if (kind === 'shelf') store.setShelfBubbleDragLock(mv.id, true);
        else store.setPlayBubbleDragLock(playRecordId(mv.id), true);
      }
      if (kind === 'comment') store.patchCommentBoxLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'capture') store.patchCaptureBubbleLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'app') store.patchAppBubbleLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'spec') store.patchSpecDocLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'lab') store.patchLabRunLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'shelf') store.patchShelfBubbleLocal(mv.id, { x: mv.x, y: mv.y });
      else if (kind === 'play') store.patchPlayBubbleLocal(mv.id, { x: mv.x, y: mv.y });
      else store.patchPlayBubbleLocal(playRecordId(mv.id), { previewX: mv.x, previewY: mv.y });
    }
  }, [physicsKindById]);

  /**
   * 물리로 옮긴 사각 요소를 저장하고 락을 푼다. 슬립 때가 기본이지만 덮여 rAF 가 멈추면 슬립이 안 오므로 주기 flush·덮임 때도 부른다
   * (안 그러면 락이 남아 스냅샷이 영영 안 든다).
   */
  const flushPhysicsExternals = useCallback(() => {
    const moved = Array.from(physicsMovedRef.current.entries());
    physicsMovedRef.current.clear();
    if (moved.length === 0) return;

    void (async () => {
      for (const [id, kind] of moved) {
        const store = useGraphStore.getState();
        try {
          if (kind === 'comment') {
            const rec = store.commentBoxes.find((b) => b.id === id);
            if (rec) await store.updateCommentBox(id, { x: rec.x, y: rec.y });
            setTimeout(() => useGraphStore.getState().setCommentBoxDragLock(id, false), 300);
          } else if (kind === 'capture') {
            const rec = store.captureBubbles.find((b) => b.id === id);
            if (rec) await store.updateCaptureBubble(id, { x: rec.x, y: rec.y });
            setTimeout(() => useGraphStore.getState().setCaptureBubbleDragLock(id, false), 300);
          } else if (kind === 'app') {
            const rec = store.appBubbles.find((b) => b.id === id);
            if (rec) {
              await fetch(`/api/app-bubbles/${id}`, {
                method: 'PATCH',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ x: rec.x, y: rec.y }),
              });
            }
            setTimeout(() => useGraphStore.getState().setAppBubbleDragLock(id, false), 300);
          } else if (kind === 'spec') {
            const rec = store.specDocs.find((d) => d.id === id);
            if (rec) await store.updateSpecDoc(id, { x: rec.x, y: rec.y });
            setTimeout(() => useGraphStore.getState().setSpecDocDragLock(id, false), 300);
          } else if (kind === 'lab') {
            const rec = store.labRuns.find((r) => r.id === id);
            if (rec) await store.updateLabRun(id, { x: rec.x, y: rec.y });
            setTimeout(() => useGraphStore.getState().setLabRunDragLock(id, false), 300);
          } else if (kind === 'shelf') {
            const rec = store.shelfBubbles.find((b) => b.id === id);
            if (rec) await store.updateShelfBubble(id, { x: rec.x, y: rec.y });
            setTimeout(() => useGraphStore.getState().setShelfBubbleDragLock(id, false), 300);
          } else {
            const recordId = playRecordId(id);
            const rec = store.playBubbles.find((b) => b.id === recordId);
            if (rec) {
              await store.updatePlayBubble(
                recordId,
                kind === 'play'
                  ? { x: rec.x, y: rec.y }
                  : { previewX: rec.previewX, previewY: rec.previewY },
              );
            }
            setTimeout(() => useGraphStore.getState().setPlayBubbleDragLock(recordId, false), 300);
          }
        } catch { /* 다음 스냅샷이 서버 권위 값으로 정리 */ }
      }
      // 물리로 박스·버블이 옮겨졌으니 어떤 버블이 어느 박스에 속하는지 다시 판정.
      recomputeAllBoxesRef.current();
    })();
  }, []);

  /** 물리가 정착(슬립)했을 때 — 버블 위치 flush + 사각 요소 PATCH + 코멘트 멤버십 재계산. */
  const handlePhysicsSettle = useCallback(() => {
    flushPositionsFetch();
    flushPhysicsExternals();
  }, [flushPositionsFetch, flushPhysicsExternals]);

  // 위성 부모-자식 매핑 — usePhysicsLayout보다 앞에 선언 (deps 순서)
  const satInfosRef = useRef<{ parentId: string; bubble: BubbleData }[]>([]);

  // 물리 엔진 — pauseAndReset를 effect보다 먼저 확보하기 위해 여기서 선언
  const satelliteLinks = useMemo(() =>
    satInfosRef.current.map((s) => ({ source: s.parentId, target: s.bubble.id })),
  [flowNodes]); // flowNodes 변경 시 갱신 (satInfosRef.current는 viewData effect에서 업데이트)

  // forceRun=true — 캔버스 버블은 **항상** 물리 대상이다. 종전엔 false 라, 파일 위성이 하나도 없으면
  // (= 에이전트가 조용한 평소 상태) 물리 틱이 통째로 건너뛰어 버블끼리 겹쳐도 밀려나지 않고 사각
  // 바운딩 박스 클램프도 멈췄다. 슬립 수렴은 그대로라 유휴 시 rAF 비용은 종전과 같다.
  const { onSatelliteDrag, onSatelliteDragStop, pauseAndReset, pauseFor, wake } = usePhysicsLayout(
    flowNodes, setFlowNodes, satelliteLinks, handlePhysicsSettle, true, physicsExternals, applyPhysicsMoves,
  );

  // §5.4 #29 — 캔버스 클립보드(Ctrl/Cmd+C·V).
  const { t } = useTranslation();

  // ─── §5.4 #36 (B) 연결 — 위성줄 그리기 · 궤도 위성 놓기 판정 · 꽃잎 고르기 ───

  /** §5.4 #36 (H) — 연결 보기 판정 재료(① 감춘 에이전트 · ② 흐릴 에이전트, `linkView.ts`). 지문이 바뀔 때만 새로 — 앱 노드를 끄는 매 프레임 선 목록을 다시 짓지 않게. */
  const linkSetsNow = useMemo(
    () => linkViewSets(agents, APP_WORK.nodeHoldsFiles ? allAppBubbles : [], activeProject),
    [agents, allAppBubbles, activeProject],
  );
  const linkSetsKey = linkViewKey(linkSetsNow);
  const linkSets = useMemo(() => linkSetsNow, [linkSetsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  /** 위성줄은 연결 지문이 바뀔 때만 다시 짓는다(배열째면 끄는 매 프레임). 메인 뷰·현재 프로젝트만, 감춘 줄(§5.4 #36 (H) ①)은 안 만든다. */
  const refPairsKey = useMemo(() => {
    if (currentFolderId !== null || interiorView !== null) return '';
    return refLinkPairsKey(refLinkPairs(allAppBubbles, agentIds, activeProject, linkSets.hidden));
  }, [allAppBubbles, agentIds, activeProject, currentFolderId, interiorView, linkSets]);
  const refFlowEdges = useMemo<Edge[]>(() => {
    if (!refPairsKey) return [];
    return refLinkPairs(allAppBubbles, agentIds, activeProject, linkSets.hidden).map((p) => ({
      id: p.id,
      source: p.agentId,
      target: p.appBubbleId,
      sourceHandle: 'src',
      targetHandle: 'tgt',
      type: 'refLink',
      data: { agentId: p.agentId, appBubbleId: p.appBubbleId },
      selectable: false,
      focusable: false,
      deletable: false,
    }));
  }, [refPairsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  /**
   * React Flow 에 넘기는 선 = `edges` 상태 + 위성줄(선택·삭제 채널엔 안 섞는다). §5.4 #36 (H) 연결 보기는 여기서만 입힌다(`hidden`·불투명도) —
   * `edges` 는 그대로라 생존·선택·#31 무리 판정은 감춘 선도 본다.
   */
  const displayEdges = useMemo(() => {
    const shown = applyLinkViewToEdges(edges, linkSets);
    return applyBubbleVisibilityToEdges(refFlowEdges.length === 0 ? shown : [...shown, ...refFlowEdges], hiddenBubbleIds);
  }, [edges, refFlowEdges, linkSets, hiddenBubbleIds]);

  const [refBloom, setRefBloom] = useState<RefBloomState | null>(null);
  const refBloomRef = useRef<RefBloomState | null>(null);
  refBloomRef.current = refBloom;
  const closeRefBloom = useCallback(() => setRefBloom(null), []);

  /**
   * 위성을 놓았다(판정은 화면을 아는 여기서 — 말풍선은 다른 노드를 모른다): 문턱 미만 누름 → 원 오른쪽에 꽃 · 앱 노드 위 → 잇는다 ·
   * 빈 캔버스 → 놓은 자리에 꽃 · 그 밖 → 취소.
   */
  const finishRefLinkDrag = useCallback((drag: RefLinkDrag, clientX: number, clientY: number) => {
    const rf = rfRef.current;
    const store = useGraphStore.getState();
    if (!rf || !isMainCanvasView(store)) return;
    const origin: OrbitOrigin = { x: drag.originX, y: drag.originY, r: drag.originR };
    if (!drag.moved) {
      const node = flowNodesRef.current.find((n) => n.id === drag.agentId);
      if (!node) return;
      const w = node.measured?.width ?? AGENT_CARD.width;
      const h = node.measured?.height ?? AGENT_CARD.height;
      const linkedCount = store.appBubbles.filter((b) => (b.linkedAgentIds ?? []).includes(drag.agentId)).length;
      setRefBloom({
        agentId: drag.agentId,
        x: origin.x + origin.r + REF_BLOOM.besideGap,
        y: origin.y,
        facing: 0,
        origin,
        color: drag.color,
        place: { kind: 'beside', x: node.position.x + w + AGENT_CARD.spawnGap, cy: node.position.y + h / 2, index: linkedCount },
      });
      return;
    }
    const el = document.elementFromPoint(clientX, clientY);
    const targetId = el?.closest('.react-flow__node')?.getAttribute('data-id') ?? null;
    const target = targetId ? store.appBubbles.find((b) => b.id === targetId) : undefined;
    if (target) {
      // §5.4 #36 (F) — 빈 명패에 이으면 화면으로 커진다. 좌상단에 붙어 오른쪽 아래로만 자라지 않게 가운데를 지킨다.
      const after = { linkedAgentIds: [...(target.linkedAgentIds ?? []), drag.agentId], file: target.file, ref: target.ref };
      store.linkAppBubbleAgent(target.id, drag.agentId, formChangeMove(getInternalApp(target.appId), target, after));
      return;
    }
    if (el && isCanvasSurfaceTarget(el)) {
      const p = rf.screenToFlowPosition({ x: clientX, y: clientY });
      setRefBloom({
        agentId: drag.agentId,
        x: clientX,
        y: clientY,
        facing: Math.atan2(clientY - origin.y, clientX - origin.x),
        origin,
        color: drag.color,
        place: { kind: 'drop', x: p.x, cy: p.y, index: 0 },
      });
    }
  }, []);

  // 끌기 손 — 마운트 시 한 번만 건다(스토어를 그때그때 읽는다 — Task Edge 끌기와 같은 이유).
  //   움직일 때마다 손 아래 앱 노드를 찾는다 — 줄 끝이 그 테두리에 붙고 그 노드에 불이 켜진다(놓기 전에 보인다).
  useEffect(() => {
    const st = (): ReturnType<typeof useRefLinkDragStore.getState> => useRefLinkDragStore.getState();
    const onMove = (e: PointerEvent): void => {
      const drag = st().drag;
      if (!drag) return;
      st().move(e.clientX, e.clientY, drag.moved ? refLinkTargetAt(e.clientX, e.clientY) : null);
    };
    const onUp = (e: PointerEvent): void => {
      const drag = st().drag;
      if (!drag) return;
      st().end();
      if (e.button !== 0) return;
      finishRefLinkDrag(drag, e.clientX, e.clientY);
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape' && st().drag) { e.preventDefault(); st().end(); }
    };
    const onContextMenu = (e: MouseEvent): void => {
      if (!st().drag) return;
      e.preventDefault();
      e.stopPropagation();
      st().end();
    };
    const onBlur = (): void => { if (st().drag) st().end(); };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onBlur);
    window.addEventListener('keydown', onKey);
    window.addEventListener('contextmenu', onContextMenu, true);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onBlur);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('contextmenu', onContextMenu, true);
      window.removeEventListener('blur', onBlur);
    };
  }, [finishRefLinkDrag]);

  /** §5.4 #36 (F) — 방금 세운 노드가 화면 밖으로 삐졌으면 카메라를 모자란 만큼만 민다(줌 그대로). 다 보이면 움직이지 않는다. */
  const revealFlowRect = useCallback((rect: { x: number; y: number; width: number; height: number }) => {
    const rf = rfRef.current;
    const box = rfContainerRef.current?.getBoundingClientRect();
    if (!rf || !box || box.width <= 0 || box.height <= 0) return;
    const vp = rf.getViewport();
    const shift = viewportShiftToShow(rect, vp, { width: box.width, height: box.height }, REF_BLOOM.revealMargin);
    if (!shift) return;
    void rf.setViewport({ x: vp.x + shift.dx, y: vp.y + shift.dy, zoom: vp.zoom }, { duration: REF_BLOOM.revealMs });
  }, []);

  /** 꽃잎을 골랐다 — 그 에이전트를 참조한 앱 노드를 만든다(`POST /api/app-bubbles` + `linkedAgentIds`). 처음부터 화면이고 store 낙관 생성으로 바로 선다(§5.4 #36 (F)). */
  const handleCreateLinkedApp = useCallback((appId: string) => {
    const bloom = refBloomRef.current;
    const store = useGraphStore.getState();
    if (!bloom || !canCreateMainViewBubble(store)) return;
    const project = store.activeProject!;
    const size = appNodeSize(getInternalApp(appId), 'screen', { width: 200, height: 200 });
    let x: number;
    let y: number;
    if (bloom.place.kind === 'beside') {
      x = bloom.place.x;
      y = bloom.place.cy - size.height / 2 + bloom.place.index * (size.height + AGENT_CARD.spawnStackGap);
    } else {
      // 꽃이 오른쪽을 보고 폈으면(원에서 오른쪽으로 끌어왔으면) 노드의 왼쪽 옆구리가, 왼쪽이면 오른쪽 옆구리가 그 자리에 온다.
      x = Math.cos(bloom.facing) >= 0 ? bloom.place.x : bloom.place.x - size.width;
      y = bloom.place.cy - size.height / 2;
    }
    store.createAppBubble({
      projectName: project,
      appId,
      x,
      y,
      width: size.width,
      height: size.height,
      linkedAgentIds: [bloom.agentId],
    });
    revealFlowRect({ x, y, width: size.width, height: size.height });
  }, [revealFlowRect]);

  /** 꽃잎 — 등록된 앱 전부(레지스트리 순서). 앱이 늘면 꽃잎이 저절로 는다. */
  const bloomItems = useMemo<RefBloomItem[]>(() => INTERNAL_APPS.map((app) => {
    const Icon = app.icon;
    return {
      id: app.id,
      label: t(app.nameKey, { defaultValue: app.name }),
      note: t(app.descKey),
      icon: <Icon />,
      glow: app.glow,
    };
  }), [t]);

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

  // 폴더 내부 뷰 데이터 (currentFolderId가 null이면 빈 결과)
  const folderChildren = useMemo<BubbleData[]>(() => {
    return currentFolderId ? storeChildren[currentFolderId] ?? [] : [];
  }, [storeChildren, currentFolderId]);
  const folderInnerEdges = useMemo(() => (currentFolderId ? storeInnerEdges[currentFolderId] ?? [] : []), [storeInnerEdges, currentFolderId]);

  const nodeMap = useGraphStore((s) => s.nodeMap);
  const currentFolderData = useMemo<BubbleData | undefined>(() => {
    return currentFolderId ? nodeMap[currentFolderId] : undefined;
  }, [currentFolderId, nodeMap]);

  const folderViewData = useFolderLayout({
    folderId: currentFolderId ?? '',
    folderData: currentFolderData,
    agents,
    children: folderChildren,
    innerEdges: folderInnerEdges,
    // worktree 드릴다운에서 이주 에이전트의 read/edit 엣지를 메인처럼 렌더 (§5.7 #26).
    agentEdges: filteredEdges,
    satellites: storeSatellites,
    satellitePositions,
    // 폴더 위성은 서버가 확인한 세션 소유 범위를 따른다.
  });

  // §5.3 #28 — customMode='conti' 에이전트마다 conti 위성 합성(클릭 = `ContiHistoryDetail`, id prefix `conti-bubble-` · 더블클릭 = 최근 `ContiBoardPanel`).
  const storeContis = useGraphStore((s) => s.contis);
  const storeAgentConfigs = useGraphStore((s) => s.agentConfigs);
  const contiSatellites = useMemo<Record<string, BubbleData[]>>(() => {
    const out: Record<string, BubbleData[]> = {};
    for (const agent of agents) {
      // §5.3 #28 — 콘티 위성은 커스텀 에이전트(`customCreated`)만. Hook 에이전트엔 customMode ❌(서버도 막는다).
      if (!agent.customCreated) continue;
      const cfg = storeAgentConfigs[agent.id];
      if (cfg?.customMode !== 'conti') continue;
      const owned = Object.values(storeContis).filter((c) => c.agentId === agent.id);
      const latest = owned.sort((a, b) => b.createdAt - a.createdAt)[0];
      const contiBubble: BubbleData = {
        id: `conti-bubble-${agent.id}`,
        label: latest ? `${t('common.bubble.conti')} · ${owned.length}` : t('common.bubble.conti'),
        bubbleType: 'conti',
        path: `__conti__:${agent.id}`,
        status: 'idle',
        activity: owned.length,
      };
      out[agent.id] = [contiBubble];
    }
    return out;
  }, [agents, storeAgentConfigs, storeContis, t]);

  // storeSatellites + contiSatellites 합치기 (parent agent.id 가 키, 에이전트당 1개 conti 추가)
  const mergedSatellites = useMemo<Record<string, BubbleData[]>>(() => {
    if (Object.keys(contiSatellites).length === 0) return storeSatellites;
    const out: Record<string, BubbleData[]> = { ...storeSatellites };
    for (const [agentId, list] of Object.entries(contiSatellites)) {
      out[agentId] = [...(out[agentId] ?? []), ...list];
    }
    return out;
  }, [storeSatellites, contiSatellites]);

  /* §5.10 — 메모리(Brain) 버블은 캔버스에 두지 않는다(자동 목표는 IDE `목표` 뷰 몫). 휴지통(`trash`)은 무관해 남는다(§5.10 (J)). */
  const residentBubbles = useMemo<BubbleData[]>(() => {
    if (!activeProject) return [];
    const trash: BubbleData = {
      id: '__trash__',
      label: t('trash.trashBubbleLabel', { defaultValue: '휴지통' }),
      bubbleType: 'trash',
      path: '',
      status: 'idle',
      // §5.10 — 배지 개수는 "현재 프로젝트의" 버려진 에이전트 수. 내부 뷰 콘텐츠(trashedAgents)와
      //   같은 배열에서 뽑아, 뚜껑(개수)과 속(목록)이 절대 어긋나지 않게 한다.
      activity: trashedAgents.length,
    };
    return [trash];
  }, [activeProject, trashedAgents.length, t]);

  // §5.1 #2-1 (B) — 메인 캔버스의 앱 노드 중심(그 노드가 선언한 파일이 그 노드를 돈다). 앱 노드는 메인에만 그려진다.
  const constellationAppHubs = useConstellationAppHubs(APP_WORK.nodeHoldsFiles && currentFolderId === null && interiorView === null, appWorkPlan);
  const previewRootFolder = useMemo<BubbleData | undefined>(() => {
    if (!canvasProjectId) return undefined;
    const root = filteredFolders.find((b) => b.bubbleType === 'root');
    return { ...(root ?? { id: '__preview_root__', label: activeProject ?? '', bubbleType: 'root', status: 'idle', activity: 1 }), path: '', absolutePath: canvasProjectId };
  }, [canvasProjectId, filteredFolders, activeProject]);

  // §5.1 #2-3 — 프로젝트 폴더 버블. 메인의 최상위 파일(프로젝트 루트) 전부로 수·활동을 재고, 접을지는 배치가 정한다(남은 루트 구성 둘 이상).
  const projectRootFiles = useMemo(() => filteredFolders.filter((b) => b.bubbleType === 'file'), [filteredFolders]);
  const projectFolderBubble = useMemo(() => projectFolderBubbleOf({
    label: activeProject ?? '',
    absolutePath: canvasProjectId,
    root: filteredFolders.find((b) => b.bubbleType === 'root'),
    files: projectRootFiles,
  }), [activeProject, canvasProjectId, filteredFolders, projectRootFiles]);
  const projectFolderInnerEdges = useMemo(() => projectFolderInteriorEdges(projectRootFiles), [projectRootFiles]);
  const inProjectFolder = interiorView?.kind === 'projectFolder';
  const projectFolderViewData = useFolderLayout({
    folderId: projectFolderBubble?.id ?? '',
    folderData: projectFolderBubble ?? undefined,
    agents,
    children: inProjectFolder ? projectRootFiles : NO_BUNDLE_MEMBERS,
    innerEdges: inProjectFolder ? projectFolderInnerEdges : NO_ACTIVITY_EDGES,
    satellites: NO_SATELLITE_MAP,
    satellitePositions,
    // 안의 루트 묶음은 메인의 루트 묶음과 같은 자리다 — 설정·묶음 안 범위가 가상 폴더 id 로 서버에 가지 않는다.
    bundleFolder: previewRootFolder,
    rootLabel: activeProject,
  });

  // §5.4 #36 (K) — 말풍선 에이전트의 활동 버블을 전용 버블 아래로 접는다(화면 전용 — 기본 버블로 돌아가면 이 판정이 빠진다).
  const dedicatedPlan = useMemo(() => planDedicatedHubs({
    agents,
    folders: filteredFolders,
    edges: filteredEdges,
    satellites: mergedSatellites,
    hubSourcesOf: (agentId) => dedicatedHubSourcesOf(agentId, storedAppBubbles, activeProject, getInternalApp),
    label: (key) => t(key),
  }), [agents, filteredFolders, filteredEdges, mergedSatellites, storedAppBubbles, activeProject, t]);
  const dedicatedPanelsJson = useMemo(() => JSON.stringify(dedicatedHubPanels(dedicatedPlan)), [dedicatedPlan]);
  useEffect(() => {
    useGraphStore.getState().setDedicatedHubs(JSON.parse(dedicatedPanelsJson) as ReturnType<typeof dedicatedHubPanels>);
  }, [dedicatedPanelsJson]);

  // 메인 뷰 데이터
  const mainViewData = useBubbleLayout({
    agents,
    folders: dedicatedPlan.folders as BubbleData[],
    edges: dedicatedPlan.edges as ActivityEdge[],
    dedicatedPlan,
    satellites: mergedSatellites,
    satellitePositions,
    residentBubbles,
    appHubs: constellationAppHubs,
    // §5.1 #2-1 (B) — 최상위 파일 묶음(프로젝트 루트)의 이름. `activeProject` 는 표시명이다.
    rootLabel: activeProject,
    bundleFolder: previewRootFolder,
    fileNodes: nodeMap,
    projectFolder: projectFolderBubble,
    // 폴더 위성은 서버가 확인한 세션 소유 범위를 따른다.
  });

  // §5.1 #2-1 (B) — 묶음 안의 구성 파일. 들어온 순간의 id 로 찾고(사라진 것은 빠진다), 같은 폴더 묶음은 그 폴더 아래 모든 깊이의 같은 종류까지(`storeSatellites`).
  // 구성 밖은 서버가 세션에서 사용한 것으로 표시한 파일만(`sessionPreviewOnly`).
  const bundleMembers = useMemo(() => {
    if (interiorView?.kind !== 'bundle') return NO_BUNDLE_MEMBERS;
    return bundleInteriorMembers(interiorView, nodeMap, storeChildren, storeSatellites, { sessionPreviewOnly: true });
  }, [interiorView, nodeMap, storeChildren, storeSatellites]);

  const [bundlePageState, setBundlePageState] = useState<{ id: string; page: number }>({ id: '', page: 0 });
  const bundleViewId = interiorView?.kind === 'bundle' ? interiorView.bundleId : '';
  const bundlePage = bundlePageState.id === bundleViewId ? bundlePageState.page : 0;
  const bundleFiles = useBundleFiles(interiorView, bundlePage, canvasProjectId, bundleMembers);

  // §5.10 — 내부 뷰 데이터(휴지통: 버려진 에이전트 나열 · 묶음 안: 구성 파일).
  const interiorViewData = useInteriorLayout({
    view: interiorView,
    trashedAgents,
    bundleMembers: bundleFiles.members,
    bundlePage: bundleFiles.layoutPage,
  });

  // 파이프라인 내부 뷰 데이터
  const storePipelines = useGraphStore((s) => s.pipelines);
  const storePipelineChildren = useGraphStore((s) => s.pipelineChildren);
  const isPipelineView = currentFolderId !== null && !!storePipelines[currentFolderId];
  const pipelineViewData = usePipelineLayout({
    parentId: currentFolderId ?? '',
    parentData: currentFolderId ? nodeMap[currentFolderId] : undefined,
    pipelineChildren: isPipelineView ? (storePipelineChildren[currentFolderId!] ?? []) : [],
  });

  /** 뷰 데이터 선택 — §5.10 기억/휴지통 내부(최우선) vs 파이프라인 내부 vs 폴더 내부 vs 메인 */
  const viewData = interiorView !== null
    ? (inProjectFolder ? projectFolderViewData : interiorViewData)
    : currentFolderId !== null
      ? (isPipelineView ? pipelineViewData : folderViewData)
      : mainViewData;

  /**
   * 같은 두 에이전트 사이 평행 엣지(양방향·다중)가 겹치지 않도록 parallelOffset 할당.
   * 메인 sync 와 angular offset 계산이 공유하도록 memo 로 올린다.
   */
  const parallelOffsetById = useMemo<Map<string, number>>(() => {
    if (currentFolderId !== null) return new Map();
    return computeParallelOffsets(Object.values(storeTaskEdges));
  }, [storeTaskEdges, currentFolderId]);

  /**
   * 타겟 원둘레 각도 분산 (edgeId → radians). 메인 뷰에서만 계산.
   * within-pair parallel 기반 부호 + cross-pair cluster 기반 합산. 소스 endpoint 는 자연 각도 고정.
   */
  const angularOffsetById = useMemo<Map<string, number>>(() => {
    if (currentFolderId !== null) return new Map();
    return computeAngularOffsets(Object.values(storeTaskEdges), flowNodes, parallelOffsetById);
  }, [flowNodes, storeTaskEdges, currentFolderId, parallelOffsetById]);

  /** 미리보기 엣지 offset — 이 엣지가 있다고 치고 실엣지와 함께 다시 계산해 그 몫만 뽑는다(실엣지는 그대로, Connect 때 재계산으로 자리 잡는다). */
  const PREVIEW_EDGE_ID = '__preview__';
  const previewOffsets = useMemo(() => {
    if (!taskEdgePopup) return null;
    const synthetic = {
      id: PREVIEW_EDGE_ID,
      sourceAgentId: taskEdgePopup.sourceAgentId,
      targetAgentId: taskEdgePopup.targetAgentId,
    };
    const combined = [...Object.values(storeTaskEdges), synthetic];
    const parallel = computeParallelOffsets(combined);
    const angular = computeAngularOffsets(combined, flowNodes, parallel);
    return {
      parallelOffset: parallel.get(PREVIEW_EDGE_ID) ?? 0,
      targetAngularOffset: angular.get(PREVIEW_EDGE_ID) ?? 0,
    };
  }, [taskEdgePopup, storeTaskEdges, flowNodes]);

  /**
   * §5.24 지름의 자 — 렌더(`BubbleNode`)와 같은 척도. 아래 동기화 effect(§5.23 웹 궤도의 첫 자리)와
   * §5.4 #33 정리가 함께 쓴다 — 둘이 따로 들면 한쪽만 다른 크기로 자리를 잡는다.
   */
  const heatScale = useHeatScale();

  // 노드/엣지 동기화 + 뷰 전환 캐시 (하나의 이펙트로 순서 보장)
  useEffect(() => {
    // Save before clearing even when the destination is empty or still waiting for its snapshot.
    if (viewMemory.key !== viewKey) {
      const projectChanged = prevProjectRef.current !== canvasProjectId;
      const saved = viewMemory.enter(viewKey, rfRef.current?.getViewport(), flowNodesRef.current);
      if (projectChanged) viewMemory.clearPositions();
      prevProjectRef.current = canvasProjectId;
      syncedViewKeyRef.current = null;
      cancelRestore();
      pauseAndReset();
      // Across projects, the newest server positions remain authoritative. Within a project,
      // folder/trash navigation keeps the existing local layout memory.
      positionsRef.current = new Map(!projectChanged ? saved?.positions : undefined);
      if (!projectChanged) {
        setTransition(currentFolderId !== null || interiorView !== null ? 'zoom-in' : 'zoom-out');
        setTimeout(() => setTransition('none'), 250);
      }
    }

    // Resident __trash__ exists before the target project arrives. It is not readiness evidence.
    if (!canvasDataReady || viewKey === null) {
      setFlowNodes([]);
      setEdges([]);
      return;
    }

    const viewChanged = syncedViewKeyRef.current !== viewKey;
    syncedViewKeyRef.current = viewKey;
    if (viewChanged || !viewMemory.settled) {
      restoreViewport(viewKey, viewMemory.read(viewKey), viewData.bubbles.map((bubble) => bubble.id));
    }

    // 5) 위치 결정 — 새 노드만 초기 위치 배정 (기존 노드는 현재 위치 유지)
    //    우선순위: 로컬 캐시(positionsRef) > 서버 저장 위치(BubbleData.position) > 등장 영역(§5.1 #2-2) > 방사형 레이아웃(에이전트·내비게이션)
    const layout = viewData.layout;
    const ids = new Set(viewData.bubbles.map((b) => b.id));
    for (const id of positionsRef.current.keys()) {
      if (!ids.has(id)) positionsRef.current.delete(id);
    }

    // 실시간 업데이트 시, 현재 렌더된 노드 위치를 positionsRef에 반영 (물리 엔진/드래그 위치 보존)
    if (!viewChanged) {
      for (const node of flowNodes) {
        positionsRef.current.set(node.id, node.position);
      }
    }

    const pendingSpawn: BubbleData[] = [];
    for (const b of viewData.bubbles) {
      if (b.id.startsWith('sat-')) continue;
      // positionsRef에 이미 있으면 유지 (위에서 현재 렌더 위치가 들어감)
      if (positionsRef.current.has(b.id)) continue;

      // 새 노드: 서버 저장 위치 → 등장 영역(§5.1 #2-2) → 방사형 레이아웃(에이전트·내비게이션)
      const saved = (b as BubbleData).position;
      const validSaved = saved && (saved.x !== 0 || saved.y !== 0) ? saved : undefined;
      let pos: XYPosition | undefined;
      if (interiorView !== null) {
        // §5.10 — 휴지통 내부는 임시 나열 화면. 서버 위치(= 원래 캔버스 좌표)를 쓰지 않고 항상
        //   방사형 레이아웃에 놓는다. 원래 좌표는 복구 시 제자리로 돌아가는 데 필요하므로 보존.
        pos = layout.get(b.id);
      } else if (validSaved) {
        pos = validSaved;
      } else if (isSpawnZoneSeated(b)) {
        // §5.1 #2-2 등장 영역 — 원(`layout`)이 아니라 주인(이어진 에이전트) 둘레 고리의 빈칸에 앉는다. 고정(pinned)
        //   노드도 같다(종전 루트 둘레 무작위). 에이전트·내비게이션이 먼저 다 선 뒤(아래 6) 한꺼번에 앉혀야
        //   그것들도 장애물이자 셀 거리가 된다.
        pendingSpawn.push(b);
        continue;
      } else {
        pos = layout.get(b.id);
      }
      if (pos) positionsRef.current.set(b.id, pos);
    }

    // 6) §5.1 #2-2 등장 영역 — 새 버블의 첫 자리. 주인 둘레 원판 안의 것을 주인 불문 전부 세어 칸 수 이상이면
    //    고리를 넓히고, 그 바깥 고리의 12시부터 시계 방향 첫 빈칸에 앉는다. 이미 자리가 있는 버블은 하나도
    //    옮기지 않는다(처음 설 때 한 번뿐). 상자는 물리 클램프와 같은 상자, 장부는 위성(7)까지 이어 쓴다.
    const needsSatelliteSeat = viewData.satInfos.some((s) => {
      const p = positionsRef.current.get(s.bubble.id);
      return !p || (p.x === 0 && p.y === 0);
    });
    let spawnField: SpawnField | undefined;
    if (pendingSpawn.length > 0 || needsSatelliteSeat) {
      const store = useGraphStore.getState();
      const box = (store.activeProject ? store.layoutBoundsByProject[store.activeProject] : undefined) ?? LAYOUT_BOUNDS_DEFAULT;
      spawnField = buildSpawnField({
        bubbles: viewData.bubbles,
        nodes: flowNodesRef.current,
        positions: positionsRef.current,
        // 코멘트 박스는 버블을 담는 상자라 세지 않는다 — 화면을 차지하는 사각 창만.
        panels: physicsExternalsRef.current.filter((p) => p.group === 'panel'),
        heat: heatScale,
        fileSizeRange: store.fileSizeRange,
        bounds: { cx: LAYOUT_CENTER_X, cy: LAYOUT_CENTER_Y, hw: box.hw, hh: box.hh },
        cardForm: isMainCanvasView(store),
      });
      if (pendingSpawn.length > 0) {
        const seats = seatSpawnZoneBubbles({
          pending: pendingSpawn,
          field: spawnField,
          bubbles: viewData.bubbles,
          edges: viewData.flowEdges,
          heat: heatScale,
          fallbackCenter: { x: LAYOUT_CENTER_X, y: LAYOUT_CENTER_Y },
        });
        for (const [id, pos] of seats) positionsRef.current.set(id, pos);
      }
    }

    // 7) 위성 위치 — positionsRef의 실제 부모 위치 기준, 같은 등장 영역 규칙으로 (캐시에 있으면 스킵).
    //    가지는 윗선(이어진 에이전트 · 없으면 캔버스 중심)의 반대편으로 친다(§5.1 #2-2 (C)).
    if (viewData.satInfos) {
      satInfosRef.current = viewData.satInfos;
      const upstreamOf = spawnField
        ? satelliteUpstreamOf(spawnField, viewData.bubbles, viewData.flowEdges, { x: LAYOUT_CENTER_X, y: LAYOUT_CENTER_Y })
        : undefined;
      // §5.1 #2-1 (B) — 별자리 중심이 앱 노드면 그 노드는 `positionsRef` 밖(store 좌표)이다. 새 위성의 첫 자리는
      //   그 순간의 노드 가운데에서 잡는다(물리는 그 둘레 궤도로 다시 건다 — `usePhysicsLayout`).
      placeSatellitePositions(viewData.satInfos, positionsRef.current, (parentId) => {
        const app = useGraphStore.getState().appBubbles.find((b) => b.id === parentId);
        if (!app) return null;
        const size = appNodeSize(getInternalApp(app.appId), appNodeForm(app), app);
        return { cx: app.x + size.width / 2, cy: app.y + size.height / 2, size: Math.max(size.width, size.height) };
      }, spawnField, upstreamOf);
    }

    // 8) 노드 업데이트 — positionsRef 기반으로 위치 결정 (서버 위치 우선)
    if (viewChanged) {
      setFlowNodes(toFlowNodes(viewData.bubbles, positionsRef.current, layout));
    } else {
      setFlowNodes((prevNodes) => {
        const prevMap = new Map(prevNodes.map((n) => [n.id, n]));
        const nextIds = new Set(viewData.bubbles.map((b) => b.id));

        // 사라지는 노드 → data에 _despawning 플래그 (BubbleNode 내부에서 애니메이션)
        const despawning: Node[] = [];
        for (const prev of prevNodes) {
          if (!nextIds.has(prev.id)) {
            const alreadyDespawning = (prev.data as Record<string, unknown>)._despawning;
            if (alreadyDespawning) {
              despawning.push(prev);
            } else {
              despawning.push({ ...prev, data: { ...prev.data, _despawning: true } });
            }
          }
        }

        const nextNodes = viewData.bubbles.map((b) => {
          const existing = prevMap.get(b.id);
          if (existing) {
            const pos = positionsRef.current.get(b.id) ?? existing.position;
            const candidate = b.id.startsWith('sat-')
              ? { ...b, position: pos }
              : { ...b };
            // 내용이 그대로면 data 참조를 유지 → BubbleNode(memo) 가 매 프레임 리렌더되지 않는다.
            const data = shallowEqualData(existing.data as Record<string, unknown>, candidate)
              ? existing.data
              : candidate;
            const posSame = existing.position.x === pos.x && existing.position.y === pos.y;
            // data·위치 모두 동일하면 노드 객체까지 재사용 → 상위 배열이 no-op(참조 유지) 판정 가능.
            if (data === existing.data && posSame) return existing;
            return { ...existing, position: pos, data };
          }
          const pos = positionsRef.current.get(b.id) ?? layout.get(b.id) ?? (b as BubbleData).position ?? { x: 0, y: 0 };
          return {
            id: b.id,
            type: 'bubble' as const,
            position: pos,
            dragHandle: '.bubble-body',
            // §5.1 #2-1 (B) — 묶음 버블은 고르지 않는다(지울·잠글 데이터가 없는 자리 — 고른 묶음·묶음 메뉴에 들지 않게). §5.4 #36 (K) 전용 버블만 체크 목록이 있어 고른다.
            ...(b.bubbleType === 'bundle' && !isDedicatedHubNodeId(b.id) ? { selectable: false } : {}),
            data: b.id.startsWith('sat-') ? { ...b, position: pos } : { ...b },
          };
        });

        // despawn 노드가 있으면 250ms 후 제거
        if (despawning.length > 0) {
          setTimeout(() => {
            setFlowNodes((cur) => cur.filter((n) => !(n.data as Record<string, unknown>)._despawning));
          }, 250);
        }

        const combined = despawning.length > 0 ? [...nextNodes, ...despawning] : nextNodes;
        // 아무 노드도 안 바뀌었으면(참조·순서·길이 동일) 이전 배열을 그대로 반환 → flowNodes 참조가
        // 유지돼 flowNodes 파생 memo/effect 의 불필요한 재실행(드래그 중 재구축 루프)을 끊는다.
        if (combined.length === prevNodes.length && combined.every((n, i) => n === prevNodes[i])) {
          return prevNodes;
        }
        return combined;
      });
    }

    // §5.17 (C) — 프리뷰 버블 ↔ 그 화면을 만든 에이전트. 점선 한 줄로 "누가 만들었나"만 말한다
    //   (화살촉·명령 ❌ — Task Edge 가 아니다). 끝점이 지금 화면에 없으면 아예 그리지 않는다.
    const playOwnerEdges: Edge[] = (currentFolderId === null && interiorView === null)
      ? (activeProject ? allPlayBubbles.filter((b) => b.projectName === activeProject) : allPlayBubbles)
        .filter((b) => b.previewOpen === true && !!b.url && !!b.ownerAgentId
          && viewData.bubbles.some((n) => n.id === b.ownerAgentId))
        .map((b) => ({
          id: `play-owner-${b.id}`,
          source: `${b.id}__preview`,
          target: b.ownerAgentId as string,
          sourceHandle: 'src',
          targetHandle: 'tgt',
          selectable: false,
          focusable: false,
          deletable: false,
          style: { stroke: 'rgba(52, 211, 153, 0.45)', strokeWidth: 1.5, strokeDasharray: '4 4' },
        }))
      : [];

    // §5.1 #3-4 (A) — 세션끼리 건넨 말. 두 끝이 이 화면에 있는 살아 있는 링크만, 짝마다 한 줄(화살촉·명령 ❌ — Task Edge 와 다른 모양).
    //   받는 이를 모르면 선을 긋지 않는다(보낸 버블의 편지 배지가 말한다).
    const sessionMessageEdges: Edge[] = (currentFolderId === null && interiorView === null)
      ? (() => {
        const seen = new Set<string>();
        const out: Edge[] = [];
        for (const link of sessionMessages) {
          if (link.live !== true || !link.toAgentId || link.toAgentId === link.fromAgentId) continue;
          const key = `${link.fromAgentId}>${link.toAgentId}`;
          if (seen.has(key)) continue;
          if (!viewData.bubbles.some((n) => n.id === link.fromAgentId) || !viewData.bubbles.some((n) => n.id === link.toAgentId)) continue;
          seen.add(key);
          out.push({
            id: `session-msg-${key}`,
            source: link.fromAgentId,
            target: link.toAgentId,
            sourceHandle: 'src',
            targetHandle: 'tgt',
            selectable: false,
            focusable: false,
            deletable: false,
            ariaLabel: link.preview,
            style: { stroke: 'rgba(34, 211, 238, 0.6)', strokeWidth: 1.5, strokeDasharray: '2 5' },
          });
        }
        return out;
      })()
      : [];

    // Task Edge → React Flow Edge 변환 (메인 뷰에서만 표시)
    // sourceRadius/targetRadius를 넣어야 TaskEdgeComponent가 원 둘레 교차점을 정확히 계산
    const agentRadiusById = new Map<string, number>();
    for (const b of viewData.bubbles) {
      if (b.bubbleType === 'agent') agentRadiusById.set(b.id, calcBubbleSize(b) / 2);
    }
    const taskFlowEdges: Edge[] = (currentFolderId === null && interiorView === null)
      ? Object.values(storeTaskEdges).map((te) => {
        // 편집 프리뷰 합성 — 팝업에서 바꾸는 중인 필드가 있으면 캔버스 엣지에도 즉시 반영.
        const preview = taskEdgePreview && taskEdgePreview.edgeId === te.id ? taskEdgePreview.overrides : null;
        const merged = preview ? { ...te, ...preview } : te;
        return {
          id: `task-${te.id}`,
          source: te.sourceAgentId,
          target: te.targetAgentId,
          type: 'taskEdge',
          data: {
            taskEdgeId: te.id,
            status: merged.status,
            // 실행 회차 — 배치가 중간 전이를 접어 status 가 같아도 새 실행을 펄스로 알아보게 한다.
            lastExecutedAt: te.lastExecutedAt,
            command: merged.command,
            kind: merged.kind,
            bundleId: te.bundleId,
            bundleRole: te.bundleRole,
            sourceRadius: agentRadiusById.get(te.sourceAgentId),
            targetRadius: agentRadiusById.get(te.targetAgentId),
            parallelOffset: parallelOffsetById.get(te.id) ?? 0,
            targetAngularOffset: angularOffsetById.get(te.id) ?? 0,
          },
          animated: false, // status 기반 엣지 애니메이션은 쓰지 않는다.
          focusable: true,
          interactionWidth: 15,
        };
      })
      : [];

    setEdges([...viewData.flowEdges, ...playOwnerEdges, ...sessionMessageEdges, ...taskFlowEdges]);
    // `angularOffsetById` 는 일부러 deps 에서 뺀다 — 드래그·물리 중 매 프레임 새 Map 이라, 넣으면 매 프레임 전체 노드가 재구축돼 BubbleNode memo 가 깨진다.
    // 각도 변화는 아래 별도 effect 가 맡는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [viewData, currentFolderId, interiorView, satellitePositions, setFlowNodes, setEdges, activeProject, canvasProjectId, canvasDataReady, viewKey, viewMemory, restoreViewport, cancelRestore, pauseAndReset, storeTaskEdges, parallelOffsetById, taskEdgePreview, allPlayBubbles, sessionMessages]);

  // 위치 이동(드래그/물리 엔진)으로 angular offset 이 바뀌었을 때, 메인 sync 가 재실행되지 않아도
  // 기존 Task Edge 의 data.targetAngularOffset 만 패치 — 화살촉 분산이 실시간으로 따라간다.
  useEffect(() => {
    if (currentFolderId !== null) return;
    setEdges((cur) => {
      let changed = false;
      const next = cur.map((e) => {
        if (e.type !== 'taskEdge') return e;
        const rec = e.data as Record<string, unknown> | undefined;
        const teId = typeof rec?.['taskEdgeId'] === 'string' ? (rec['taskEdgeId'] as string) : undefined;
        if (!teId) return e;
        const newOff = angularOffsetById.get(teId) ?? 0;
        const oldOff = typeof rec?.['targetAngularOffset'] === 'number' ? (rec['targetAngularOffset'] as number) : 0;
        if (newOff === oldOff) return e;
        changed = true;
        return { ...e, data: { ...(e.data as object), targetAngularOffset: newOff } };
      });
      return changed ? next : cur;
    });
  }, [angularOffsetById, currentFolderId, setEdges]);

  // 프로젝트 전환 로직은 메인 sync effect 내부로 통합됨 (위치 결정 전 초기화 보장)

  // §5.23 「더블클릭」 — 웹 버블이 여는 곳(기계 단위 설정)을 이 창에서 한 번 읽어 둔다. 이후 바뀌면 WS 가 알려 준다.
  //   더블클릭은 이 값을 동기로 읽으므로, 읽기 전에 누르면 기본값(바깥 브라우저)이다.
  useEffect(() => {
    if (!useWebOpenTargetStore.getState().loaded) void useWebOpenTargetStore.getState().fetchTarget();
  }, []);

  const handleNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
    const data = node.data as unknown as BubbleData;
    const store = useGraphStore.getState();
    // §5.1 #2-1 (B) · §5.4 #14-5 (B) — 들어가는 더블클릭은 그 순간의 화면(위치·줌)을 기억해, 나오면 그 화면으로 돌아온다(`rememberViewport` 가 열쇠를 대조).
    const rememberHere = (): void => {
      const flow = rfRef.current;
      if (flow) rememberViewport(event.nativeEvent, flow.getViewport());
    };
    // §5.10 — 휴지통 내부 back → 내부 종료(캔버스 복귀).
    if (data.id === '__interior_back__') { store.exitInterior(); return; }
    // 휴지통은 기존 버블 진입 방식 유지(소수라 피드 불요).
    if (data.id === '__trash__') { rememberHere(); store.enterInterior({ kind: 'trash' }); return; }
    // §5.1 #2-1 (B) — 묶음 버블 더블클릭 = 묶음 안(그 종류의 구성 파일만 · `← Back` 으로 나온다). 지울·열 파일이 아니라 자리다.
    //   같은 폴더 묶음은 그 폴더를 싣고 들어간다 — 범위 선언이 그 폴더의 같은 종류(위성 상한으로 빠진 것까지)를 받아 온다.
    if (data.bubbleType === 'bundle') {
      const info = bundleInfoOf(data);
      const memberIds = info ? bundleInteriorIds(info, store.nodeMap) : [];
      if (info && memberIds.length > 0) {
        rememberHere();
        store.enterInterior({
          kind: 'bundle',
          bundleId: node.id,
          label: data.label,
          memberIds,
          totalCount: info.count,
          source: info.source,
          fileKind: info.kind,
          ...(info.sessionId ? { sessionId: info.sessionId } : {}),
          ...(info.source === 'folder' && info.folderId !== undefined ? { folderId: info.folderId, fileKind: info.kind } : {}),
          // §5.1 #2-3 — 프로젝트 폴더 안에서 들어가면 나올 때 그 폴더 안으로 돌아간다.
          ...(store.interiorView?.kind === 'projectFolder' ? { parent: store.interiorView } : {}),
        });
      }
      return;
    }
    // §5.10 — trashed 커스텀 에이전트는 IDE 사용 불가(휴지통 내부). 좌더블클릭 무시.
    if (data.bubbleType === 'agent' && data.trashed) { return; }
    // §5.1 #2-3 — 프로젝트 폴더 안의 `← Back` 은 폴더 계층이 아니라 내부 뷰에서 나온다.
    if (data.id === '__root_back__') {
      if (store.interiorView?.kind === 'projectFolder') store.exitInterior();
      else store.goBack();
      return;
    }
    // §5.1 #2-3 — 프로젝트 폴더 더블클릭 = 루트 파일 전부가 서는 폴더 안(폴더 버블과 같은 화면 · 영속 ❌).
    if (isProjectFolderNodeId(data.id)) {
      rememberHere();
      store.enterInterior({ kind: 'projectFolder', label: data.label });
      return;
    }
    if (data.id === '__root_home__') {
      store.goToMain();
      return;
    }
    if (data.id === '__pipeline_parent__') { store.goBack(); return; }
    // §5.12 (A) — root(home) 버블 더블클릭 → 지휘통제실 창(프로젝트별 1창, 다시 누르면 main 이 기존 창을 focus).
    if (data.bubbleType === 'root') {
      const projectId = store.nodeProjects[data.id] ?? store.activeProject;
      if (!projectId) return;
      void window.api?.command?.open({ projectId });
      return;
    }
    // §2.1 #5 — 외부 폴더 더블클릭은 OS 탐색기에서 그 절대경로를 연다(위성은 이미 캔버스에 있다).
    // 하위 외부 폴더(접합 트리)가 있으면 드릴다운한다 — 안 그러면 묶인 폴더가 영영 안 열린다.
    if (data.bubbleType === 'external_folder') {
      const hasSubFolders = (store.children[data.id] ?? [])
        .some((c) => c.bubbleType === 'external_folder' || c.bubbleType === 'internal_folder');
      if (hasSubFolders) {
        rememberHere();
        store.enterFolder(data.id);
        return;
      }
      fetch(`/api/open-node-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodePath: data.path, absolutePath: data.absolutePath ?? null }),
      }).catch(() => {});
      return;
    }
    if (data.bubbleType === 'internal_folder' || data.bubbleType === 'worktree') {
      rememberHere();
      store.enterFolder(data.id);
      return;
    }
    // 파이프라인 버블 더블클릭 → 내부 진입
    if (data.bubbleType === 'pipeline') {
      rememberHere();
      store.enterFolder(data.id);
      return;
    }
    // Hook 부모 에이전트 더블클릭은 안으로 들어가지 않는다(플랫 캔버스).
    // §5.1 #2-1 (A) — 파일 버블 더블클릭은 그 파일을 앱 안에서 연다(폴더·묶음 안으로 ❌). 어디서 열지는 `openFileBubble` 한 벌
    // (§5.5 #17-50 과 같은 길, 파일 창은 §5.5 #17-27 ⑳).
    if (data.bubbleType === 'file') {
      openFileBubble(data);
      return;
    }
    // §5.3 #28 v1.47 — 콘티 버블 더블클릭 → 가장 최근 콘티의 보드를 연다. (이 줄 머리는 mediaDoubleClickOpensFile.test 의 자르는 표지다)
    if (data.bubbleType === 'conti') {
      const agentId = data.path.startsWith('__conti__:') ? data.path.slice('__conti__:'.length) : null;
      if (!agentId) return;
      const owned = Object.values(useGraphStore.getState().contis)
        .filter((c) => c.agentId === agentId)
        .sort((a, b) => b.createdAt - a.createdAt);
      const latest = owned[0];
      if (latest) {
        useGraphStore.getState().openContiBoard(agentId, latest.id);
      }
      return;
    }
    // 에이전트 더블클릭 → IDE 오버레이 (Hook=read-only, Custom=interactive)
    if (data.bubbleType === 'agent') {
      // §6 — completed 에이전트를 IDE 로 여는 것도 확인이라 싱글 클릭처럼 dismiss 한다(fire-and-forget). 조건이 더 좁은 이유는 `agentDismiss` 주석.
      if (shouldDismissOnOpen(data.status)) {
        fetch(`/api/dismiss-agent`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ agentId: data.id }),
        }).catch(() => {});
      }
      // §5.5 #17-1 — 캔버스에서 여는 IDE 는 새 창(나란히 보게; 그 에이전트 창이 있으면 앞으로). 폰·좁은 화면은 자리를 재사용한다(가득 채워 서로 덮기만 한다).
      useGraphStore.getState().openIDEOverlay(data.id, { pane: isNarrowViewportNow() ? 'reuse' : 'new' });
      return;
    }
    // §5.23 「더블클릭」 — 도메인(웹) 버블은 그 버블에서 마지막으로 읽은 주소를 연다. 기본은 바깥 브라우저이고,
    //   옵션창 고급 탭 "웹 버블"에서 고르면 탭 줄의 iframe 탭으로 연다(판정·여는 길은 `openDomainBubble` 한 곳).
    if (data.bubbleType === 'domain') {
      openDomainBubble(data);
      return;
    }
    // iframe 더블클릭 → 탭 열기
    if (data.bubbleType === 'iframe' && data.url) {
      // §7.11 / §3.5 — 탭은 프로젝트 탭과 상관없이 공유되므로, 연 프로젝트를 함께 담아 화면을 불러오기
      //   전에 그 프로젝트 기준으로 소속을 묻게 한다(루트 경로 = 서버 인스턴스 키 — 플러그인 키와 같은 값).
      const projectPath = selectActivePluginProjectPath(store);
      store.openIframeTab({
        id: data.id,
        url: data.url,
        label: data.label,
        serverKind: data.serverKind ?? 'backend',
        ...(projectPath ? { projectPath } : {}),
      });
      return;
    }
    // §5.1 #2-1 (A) — 위성 더블클릭은 그 폴더로 들어가지 않는다(파일은 위 갈래가 열고, Ghost 는 아무 일 없다). 폴더로 가는 길은 폴더 버블 더블클릭과 경로 표시뿐.
  }, [rememberViewport]);

  // 선택 + dismiss는 BubbleNode의 pointerDown에서 처리 (click보다 확실)

  /**
   * Comment Box 멤버십의 단일 진실 — 박스 자식이 바뀔 수 있는 모든 시점에 이것만 부른다(바뀐 때만 PATCH). 후보 = 영역 안 노드, 위성은 부모도 후보일 때만 자식.
   * PATCH 에 x/y/width/height 도 실어 멱등하게 — 다른 PATCH 와 순서가 바뀌어도 서버 최종 상태가 같다(박스 튐 방지).
   */
  const recomputeBoxMembership = useCallback((boxId: string) => {
    const store = useGraphStore.getState();
    const box = store.commentBoxes.find((b) => b.id === boxId);
    if (!box) return;
    const m = COMMENT_BOX_DEFAULTS.MEMBERSHIP_MARGIN;
    const isInside = (nx: number, ny: number, w: number, h: number): boolean => {
      const cx = nx + w / 2;
      const cy = ny + h / 2;
      return (
        cx >= box.x + m &&
        cy >= box.y + m &&
        cx <= box.x + box.width - m &&
        cy <= box.y + box.height - m
      );
    };

    // 위성 → 부모 역색인 — store.satellites + 현재 뷰의 satInfosRef 합쳐 빌드.
    const parentByChildId = new Map<string, string>();
    for (const [parentId, sats] of Object.entries(store.satellites)) {
      for (const sat of sats) parentByChildId.set(sat.id, parentId);
    }
    for (const info of satInfosRef.current) parentByChildId.set(info.bubble.id, info.parentId);

    // (a) 영역 안에 들어와 있는 비-코멘트박스 노드 전부 후보 수집.
    const spatialInside = new Set<string>();
    const bubbleTypeById = new Map<string, BubbleType>();
    for (const n of flowNodesRef.current) {
      if (n.type === 'commentBox') continue;
      const w = n.measured?.width ?? (n.width ?? 80);
      const h = n.measured?.height ?? (n.height ?? 80);
      const bt = (n.data as unknown as BubbleData | undefined)?.bubbleType;
      if (bt) bubbleTypeById.set(n.id, bt);
      if (isInside(n.position.x, n.position.y, w, h)) spatialInside.add(n.id);
    }

    // (b) 부모 규칙 — 위성은 부모가 같은 후보 집합에 있을 때만 통과.
    //     parentByChildId 에 없어도 bubbleType 이 SATELLITE_TYPES 면 보수적 orphan 처리.
    const finalChildNodeIds: string[] = [];
    for (const id of spatialInside) {
      // §5.1 #2-1 (B) — 묶음 버블은 화면이 짓는 자리라 멤버로 싣지 않는다(구성 파일의 부모 판정에는 남는다).
      if (isBundleNodeId(id) || isProjectFolderNodeId(id)) continue;
      const pid = parentByChildId.get(id);
      if (pid) {
        if (!spatialInside.has(pid)) continue; // 위성: 부모가 박스 안에 없음 → 제외
      } else {
        const bt = bubbleTypeById.get(id);
        if (bt && SATELLITE_TYPES.has(bt)) continue; // 위성 타입인데 부모 매핑 없음 → 제외
      }
      finalChildNodeIds.push(id);
    }

    // 변경 없으면 PATCH 스킵 (순서 무관 비교)
    const prev = box.childNodeIds;
    const finalSet = new Set(finalChildNodeIds);
    const prevSet = new Set(prev);
    const removed: string[] = prev.filter((id) => !finalSet.has(id));
    const noChange = prev.length === finalChildNodeIds.length
      && finalChildNodeIds.every((id) => prevSet.has(id));

    // 박스에서 빠지는 위성은 부모도 함께 빠졌을 때만 부모 옆 궤도로 옮긴다(위성만 끌어냈으면 놓은 자리 그대로). 이후 궤도는 물리가 잡는다.
    const teleports: { id: string; x: number; y: number }[] = [];
    if (removed.length > 0) {
      for (const id of removed) {
        const pid = parentByChildId.get(id);
        if (!pid) continue; // 위성 매핑 없음 → 스킵
        // 부모가 여전히 박스 멤버면 사용자가 위성만 빼낸 케이스 → 텔레포트 ❌
        if (finalSet.has(pid)) continue;
        const parentNode = flowNodesRef.current.find((n) => n.id === pid);
        const satNode = flowNodesRef.current.find((n) => n.id === id);
        if (!parentNode || !satNode) continue;
        const pw = parentNode.measured?.width ?? (parentNode.width ?? 80);
        const ph = parentNode.measured?.height ?? (parentNode.height ?? 80);
        const sw = satNode.measured?.width ?? (satNode.width ?? 30);
        const sh = satNode.measured?.height ?? (satNode.height ?? 30);
        const angle = Math.random() * Math.PI * 2;
        // 물리 평형점과 같은 틈(§5.1 #2-2 (J)) — 따로 들면 옮긴 직후 스프링이 다시 끌어 한 번 더 움직인다.
        const orbit = (pw / 2) + (sw / 2) + SATELLITE_ORBIT_GAP;
        const cxParent = parentNode.position.x + pw / 2;
        const cyParent = parentNode.position.y + ph / 2;
        const newX = cxParent + Math.cos(angle) * orbit - sw / 2;
        const newY = cyParent + Math.sin(angle) * orbit - sh / 2;
        teleports.push({ id, x: newX, y: newY });
      }
    }

    if (teleports.length > 0) {
      setFlowNodes((cur) => cur.map((n) => {
        const t = teleports.find((x) => x.id === n.id);
        if (!t) return n;
        positionsRef.current.set(n.id, { x: t.x, y: t.y });
        // 물리 엔진이 새 위치를 인식하도록 위성 body 도 깨움 — onSatelliteDrag 후 즉시 dragStop
        // 으로 dragging 플래그를 풀고, 부모 스프링이 다음 tick 부터 자연 궤도로 잡아당기게.
        onSatelliteDrag(n.id, t.x, t.y);
        onSatelliteDragStop(n.id);
        return { ...n, position: { x: t.x, y: t.y } };
      }));
    }

    if (noChange) return;

    void store.updateCommentBox(boxId, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      childNodeIds: finalChildNodeIds,
    });
  }, [setFlowNodes, onSatelliteDrag, onSatelliteDragStop]);

  /** 활성 프로젝트의 모든 Comment Box 멤버십을 일괄 재계산. */
  const recomputeAllBoxesInActiveProject = useCallback(() => {
    const store = useGraphStore.getState();
    for (const box of store.commentBoxes) {
      if (activeProject && box.projectName !== activeProject) continue;
      recomputeBoxMembership(box.id);
    }
  }, [activeProject, recomputeBoxMembership]);

  // 물리 정착 콜백(위에서 선언)이 최신 재계산 함수를 부를 수 있게 ref 로 건네준다.
  useEffect(() => {
    recomputeAllBoxesRef.current = recomputeAllBoxesInActiveProject;
  }, [recomputeAllBoxesInActiveProject]);

  // §5.4 #33 버블 정리 — 물리는 겹침만 밀고 자리는 정하지 않는다. 자리 순서는 `TIDY_BAND_ORDER`. 순간이동 ❌ — 좌표를 몰아가야 눈이 따라간다.
  // 가는 동안 물리는 재우고(`pauseFor`) 도착하면 깨워(`wake`) 남은 겹침만 넘긴다. `heatScale` 은 동기화 effect 와 함께 쓴다.
  /**
   * §5.4 #33 (I-2) `heat` 기준의 축은 §5.24 히트맵의 그 축이다(`useHeatScale` 은 히트맵이 꺼지면 `undefined` 라 못 쓴다).
   * 여기서 따로 고르게 하지 마라 — 같은 사실을 말하는 곳이 둘이 된다.
   */
  const tidyHeatAxis = useGraphStore((s) => s.heatAxis);
  const globalFileSizeRange = useGraphStore((s) => s.fileSizeRange);
  const layoutBoundsForTidy = useGraphStore((s) => (s.activeProject ? s.layoutBoundsByProject[s.activeProject] : undefined));
  const tidyRafRef = useRef<number | null>(null);
  const [tidying, setTidying] = useState(false);

  /** 진행 중인 정리 이동을 그 자리에서 멈춘다(드래그가 끼어들거나 화면을 떠날 때). */
  const cancelTidy = useCallback(() => {
    if (tidyRafRef.current == null) return;
    cancelAnimationFrame(tidyRafRef.current);
    tidyRafRef.current = null;
    setTidying(false);
  }, []);
  useEffect(() => cancelTidy, [cancelTidy]);

  // §5.4 #44 — 실행 취소·다시 실행. 끌기·정리의 출발과 도착은 여기로 알린다.
  const moveHistory = useCanvasHistory({
    viewKey, recordable: interiorView === null, enabled: !covered, viewMemory,
    flowNodesRef, positionsRef, satInfosRef, setFlowNodes, cancelTidy, onSatelliteDrag, onSatelliteDragStop, wake,
    onMoved: () => { recomputeAllBoxesRef.current(); flushPositionsFetch(); },
    onToast: (msg, kind) => setCanvasToast({ msg, kind }),
  });

  /** 렌더되는 지름 — `BubbleNode` 와 **같은 자**를 쓴다(어긋나면 그 버블만 이웃을 밟는다). */
  const tidyDiameterOf = useCallback((node: Node): number => {
    const data = node.data as unknown as BubbleData | undefined;
    if (!data) return node.measured?.width ?? (typeof node.width === 'number' ? node.width : NODE_MIN_SIZE);
    // §5.4 #36 (A) — 말풍선 노드는 가로가 긴 상자다. 정리는 원으로 자리를 잡으므로 **가로 폭**을 지름으로 넘겨
    //   이웃을 밟지 않게 하고, 세로 중심은 `tidyHalfHeightOf` 가 상자의 실제 높이로 맞춘다.
    //   말풍선은 메인 뷰에서만 그려진다(`CanvasBubbleNode`) — 다른 뷰에서는 같은 에이전트가 원이다.
    if (isAgentCardForm(data) && isMainCanvasView(useGraphStore.getState())) return AGENT_CARD.width;
    const localRange = (node.data as Record<string, unknown>)['_localRange'] as { min: number; max: number } | undefined;
    return calcBubbleSize(data, localRange ?? globalFileSizeRange, heatScale);
  }, [globalFileSizeRange, heatScale]);
  /** 좌상단 ↔ 중심 환산의 세로 반 — 원은 지름의 반, 말풍선 노드는 상자 높이의 반(§5.4 #36 (A)). */
  const tidyHalfHeightOf = useCallback((node: Node | undefined, diameter: number): number => (
    node && isAgentCardForm(node.data as unknown as BubbleData) && isMainCanvasView(useGraphStore.getState())
      ? AGENT_CARD.height / 2
      : diameter / 2
  ), []);

  /** 정리할 버블. 빼는 것 — ① `type!=='bubble'`(store 좌표 창, §5.4 #31 (F)) ② `tidyBandOf` 가 `null` ③ 메모 상자에 담긴 버블(끌어내면 묶음이 풀린다). */
  const collectTidyTargets = useCallback((sort: TidySort): {
    items: TidyItem[];
    sats: TidySatellite[];
    order: readonly string[];
    anchors: ReadonlyMap<string, string>;
  } => {
    const boxed = new Set<string>();
    for (const box of scopedCommentBoxes) {
      for (const id of box.childNodeIds) boxed.add(id);
    }
    const satParentById = new Map<string, string>();
    for (const info of satInfosRef.current) satParentById.set(info.bubble.id, info.parentId);

    // 무리 나눔에 넘길 값은 여기서 한 번만 모은다 — `heatValueOf` 는 **색·지름이 쓰는 그 함수**라
    // 히트맵을 켠 채 `heat` 로 정리하면 색과 자리가 같은 말을 한다(§5.4 #33 I-2).
    const picked: { item: TidyItem; sortItem: TidySortItem }[] = [];
    const sats: TidySatellite[] = [];
    for (const node of flowNodesRef.current) {
      if (node.type !== 'bubble') continue;
      if (boxed.has(node.id)) continue;
      const data = node.data as unknown as BubbleData | undefined;
      if (!data) continue;
      const band = tidyBandOf(data.bubbleType, data.status);
      if (band === null) continue;
      const diameter = tidyDiameterOf(node);
      const cx = node.position.x + diameter / 2;
      const cy = node.position.y + tidyHalfHeightOf(node, diameter);
      const parentId = satParentById.get(node.id);
      if (parentId) {
        sats.push({ id: node.id, parentId, diameter, cx, cy });
        continue;
      }
      picked.push({
        // `group` 은 바로 아래 나눔이 채운다 — 기준마다 뜻이 달라 여기서 미리 정할 수 없다.
        item: { id: node.id, diameter, group: band, cx, cy },
        sortItem: {
          id: node.id,
          bubbleType: data.bubbleType,
          status: data.status,
          heat: heatValueOf(data, tidyHeatAxis),
          lastActivity: data.lastActivity,
        },
      });
    }

    // 무리 나눔은 `tidySort.ts` 한 곳이 쥔다 — 여기(배치 호출부)는 그 답을 받아 옮길 뿐이다.
    // 칸 안 순서(`rank`)와 무리의 주인(`anchorByGroup`)도 그쪽이 낸다(§5.4 #33 I-2·I-3).
    const grouping = computeTidyGrouping(picked.map((p) => p.sortItem), sort, {
      edges: flowEdgesRef.current,
    });
    const items = picked.map((p) => ({
      ...p.item,
      group: grouping.groupById.get(p.item.id) ?? p.item.group,
      rank: grouping.rankById.get(p.item.id),
    }));
    return { items, sats, order: grouping.order, anchors: grouping.anchorByGroup };
  }, [scopedCommentBoxes, tidyDiameterOf, tidyHalfHeightOf, tidyHeatAxis]);

  const handleTidy = useCallback((sort: TidySort) => {
    // 내부 뷰(휴지통)의 좌표는 임시 나열이라 저장하지 않는다 — 여기서 정리하면 원래 자리를 잃는다.
    if (interiorViewRef.current !== null) return;
    cancelTidy();
    const { items, sats, order, anchors } = collectTidyTargets(sort);
    if (items.length === 0) return;

    // 세로 눌림·줄 예산은 캔버스 바운딩 박스에서 그대로 딴다 — 물리가 클램프하는 상자와 같은
    // 모양이라야 정리한 자리가 상자 밖으로 나가 도로 눌리지 않는다(§3.3 layoutBounds).
    const hw = layoutBoundsForTidy?.hw ?? LAYOUT_BOUNDS_DEFAULT.hw;
    const hh = layoutBoundsForTidy?.hh ?? LAYOUT_BOUNDS_DEFAULT.hh;
    const center = { x: LAYOUT_CENTER_X, y: LAYOUT_CENTER_Y };
    // 기하는 기준이 정한다 — 순위 없는 분류를 줄로 세우지 않기 위한 축이다(§5.4 #33 I-1).
    const seats = computeTidyLayout(items, {
      center,
      aspect: hh / hw,
      groupOrder: order,
      geometry: tidyGeometryOf(sort),
      width: hw * 2,
      anchorByGroup: anchors,
    });

    const diameterById = new Map<string, number>();
    for (const it of items) diameterById.set(it.id, it.diameter);
    for (const s of sats) diameterById.set(s.id, s.diameter);

    const parentSeats = new Map<string, TidyParentSeat>();
    for (const seat of seats) {
      parentSeats.set(seat.id, {
        cx: seat.cx,
        cy: seat.cy,
        diameter: diameterById.get(seat.id) ?? NODE_MIN_SIZE,
        bandIndex: seat.bandIndex,
      });
    }
    // §5.1 #2-1 (B) — 별자리 위성(위성의 위성)은 중심이 앉은 뒤 그 둘레에 다시 건다(두 바퀴).
    const satSeats = computeTidySatellitesNested(sats, parentSeats);

    // 좌상단 기준으로 환산해 둔다 — 노드 좌표계가 좌상단이라 매 프레임 다시 계산하지 않게.
    const from = new Map<string, XYPosition>();
    const to = new Map<string, XYPosition>();
    const delayById = new Map<string, number>();
    const satIds = new Set<string>();
    const nodeById = new Map<string, Node>();
    for (const n of flowNodesRef.current) nodeById.set(n.id, n);
    const register = (seatId: string, cx: number, cy: number, bandIndex: number, isSat: boolean): void => {
      const node = nodeById.get(seatId);
      if (!node) return;
      const r = (diameterById.get(seatId) ?? NODE_MIN_SIZE) / 2;
      const target = { x: cx - r, y: cy - tidyHalfHeightOf(node, r * 2) };
      if (Math.abs(target.x - node.position.x) < TIDY_LAYOUT.SETTLED_EPSILON
        && Math.abs(target.y - node.position.y) < TIDY_LAYOUT.SETTLED_EPSILON) return;
      from.set(seatId, { x: node.position.x, y: node.position.y });
      to.set(seatId, target);
      delayById.set(seatId, bandIndex * TIDY_LAYOUT.BAND_STAGGER_MS);
      if (isSat) satIds.add(seatId);
    };
    for (const seat of seats) register(seat.id, seat.cx, seat.cy, seat.bandIndex, false);
    for (const seat of satSeats) register(seat.id, seat.cx, seat.cy, seat.bandIndex, true);
    const moved = to.size;
    if (moved === 0) {
      setCanvasToast({ msg: t('canvas.tidy.already', { defaultValue: 'Bubbles are already tidy' }), kind: 'success' });
      return;
    }

    let maxDelay = 0;
    for (const d of delayById.values()) if (d > maxDelay) maxDelay = d;
    const span = TIDY_LAYOUT.DURATION_MS + maxDelay;
    // 도착한 뒤에도 한 박자 더 재운다 — 마지막 프레임이 화면에 반영되기 전에 물리가 깨면
    // 그 한 틱이 방금 앉힌 자리를 밀어 "다 왔다가 튀는" 것처럼 보인다.
    pauseFor(span + TIDY_LAYOUT.DURATION_MS);
    setTidying(true);
    moveHistory.tidied(from, to);

    const startedAt = performance.now();
    const step = (now: number): void => {
      const elapsed = now - startedAt;
      const frame = new Map<string, XYPosition>();
      for (const [id, target] of to) {
        const origin = from.get(id);
        if (!origin) continue;
        const p = Math.min(1, Math.max(0, (elapsed - (delayById.get(id) ?? 0)) / TIDY_LAYOUT.DURATION_MS));
        // easeInOutCubic — 천천히 떠서 천천히 앉는다. 되튐(overshoot)은 쓰지 않는다,
        // 수십 개가 한꺼번에 되튀면 정돈이 아니라 소란으로 읽힌다.
        const e = p < 0.5 ? 4 * p * p * p : 1 - Math.pow(-2 * p + 2, 3) / 2;
        frame.set(id, { x: origin.x + (target.x - origin.x) * e, y: origin.y + (target.y - origin.y) * e });
      }
      // 스냅샷이 도중에 도착해도 이 자리를 지키도록 캐시에 먼저 적어 둔다(동기화 effect 가 여기서 읽는다).
      for (const [id, pos] of frame) positionsRef.current.set(id, pos);
      setFlowNodes((cur) => cur.map((n) => {
        const pos = frame.get(n.id);
        if (!pos) return n;
        if (n.position.x === pos.x && n.position.y === pos.y) return n;
        return { ...n, position: pos };
      }));

      if (elapsed < span) {
        tidyRafRef.current = requestAnimationFrame(step);
        return;
      }
      tidyRafRef.current = null;
      setTidying(false);
      // 위성은 부모 기준 궤도 오프셋을 다시 잡아 줘야 스프링이 옛 자리로 되끌지 않는다
      // (메모 상자 텔레포트가 세운 규약 그대로 — drag 로 알린 뒤 즉시 dragStop). 앉힌 거리는 지킨다 — 두 겹 고리·달이 많아
      // 넓힌 묶음 궤도(§5.1 #2-2 (J))를 첫 고리로 되돌리면 서로 포갠다.
      for (const id of satIds) {
        const pos = to.get(id);
        if (!pos) continue;
        onSatelliteDrag(id, pos.x, pos.y);
        onSatelliteDragStop(id, { keepDistance: true });
      }
      wake();
      // 버블이 옮겨졌으니 어느 메모 상자에 속하는지 다시 판정하고, 앉은 자리를 저장한다.
      // **다음 프레임에** 한다 — 방금 부른 `setFlowNodes` 가 아직 커밋되지 않아 `flowNodesRef` 에는
      // 직전 프레임 좌표가 들어 있고, 그대로 저장하면 마지막 한 걸음이 빠진 자리가 디스크에 남는다.
      requestAnimationFrame(() => {
        recomputeAllBoxesRef.current();
        flushPositionsFetch();
      });
      setCanvasToast({ msg: t('canvas.tidy.done', { count: moved, defaultValue: 'Tidied {{count}} bubble(s)' }), kind: 'success' });
    };
    tidyRafRef.current = requestAnimationFrame(step);
  }, [
    cancelTidy, collectTidyTargets, layoutBoundsForTidy, pauseFor, setFlowNodes,
    onSatelliteDrag, onSatelliteDragStop, wake, flushPositionsFetch, t, tidyHalfHeightOf, moveHistory,
  ]);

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
  }, [currentFolderId, activeProject, recomputeBoxMembership]);

  // ─── §5.4 #31 연결 무리: 수식 키 감지 · 미리보기 · 동반 이동 ───

  /** 지금 마우스가 올라가 있는 노드 — Ctrl 을 **나중에** 눌러도 그 자리에서 미리보기가 뜨게. */
  const hoveredNodeRef = useRef<Node | null>(null);
  /** 무리 드래그 중 스냅샷 — CommentBox 동반 이동과 같은 offset-only 방식. */
  const linkDragRef = useRef<{ focusId: string; snapshot: Map<string, XYPosition> } | null>(null);

  /** 위성 관계를 무리 계산이 먹는 모양으로 — `store.satellites` + 지금 뷰의 것을 합친다. */
  const linkSatelliteRefs = useCallback((): LinkSatelliteRef[] => {
    const out: LinkSatelliteRef[] = [];
    const seen = new Set<string>();
    for (const [pid, sats] of Object.entries(useGraphStore.getState().satellites)) {
      for (const s of sats) { if (!seen.has(s.id)) { seen.add(s.id); out.push({ parentId: pid, id: s.id }); } }
    }
    for (const info of satInfosRef.current) {
      if (!seen.has(info.bubble.id)) { seen.add(info.bubble.id); out.push({ parentId: info.parentId, id: info.bubble.id }); }
    }
    return out;
  }, []);

  /** 이 노드를 무리의 중심으로 잡을 수 있는가 — 에이전트 버블(커스텀·훅 공통)만. */
  const isLinkGrabNode = useCallback((node: Node | null): boolean => {
    if (node === null || node.type !== 'bubble') return false;
    return (node.data as unknown as BubbleData | undefined)?.bubbleType === 'agent';
  }, []);

  /** 무리를 잡는다(미리보기 또는 확정). 잡을 수 없는 자리면 false. */
  const grabLinkGroup = useCallback((node: Node, phase: 'hover' | 'grab'): boolean => {
    if (!isLinkGrabNode(node)) return false;
    // 화면에서 사라진 버블은 잡지 않는다 — 노드가 언마운트되면 `mouseleave` 가 오지 않아
    // `hoveredNodeRef` 에 죽은 노드가 남는데, 그걸로 무리를 계산하면 엣지가 하나도 안 걸려
    // "연결된 버블이 없습니다" 라는 거짓 안내가 뜬다.
    if (!flowNodesRef.current.some((n) => n.id === node.id)) return false;
    focusLinkGroup(node.id, flowEdgesRef.current, linkSatelliteRefs(), phase);
    return true;
  }, [isLinkGrabNode, linkSatelliteRefs]);

  const handleNodeMouseEnter = useCallback((_: React.MouseEvent, node: Node) => {
    hoveredNodeRef.current = node;
    if (currentLinkPhase() === 'grab') return; // 끌고 있는 중엔 다른 버블로 옮겨 가지 않는다
    if (!isLinkModifierHeld()) return;
    grabLinkGroup(node, 'hover');
  }, [grabLinkGroup]);

  const handleNodeMouseLeave = useCallback((_: React.MouseEvent, node: Node) => {
    if (hoveredNodeRef.current?.id === node.id) hoveredNodeRef.current = null;
    clearLinkHover(node.id);
  }, []);

  /** 수식 키 홀드 감시 — `ctrlKey || metaKey`. 누를 때 이미 버블 위면 `mouseenter` 가 다시 안 오므로 `hoveredNodeRef` 로 바로 미리보기를 켠다. */
  useEffect(() => {
    const sync = (e: KeyboardEvent): void => {
      const held = e.ctrlKey || e.metaKey;
      const before = isLinkModifierHeld();
      setLinkModifierHeld(held);
      if (!held || before) return; // 반복 발화(auto-repeat)에 매번 다시 계산하지 않는다
      const hovered = hoveredNodeRef.current;
      if (hovered !== null && currentLinkPhase() !== 'grab') grabLinkGroup(hovered, 'hover');
    };
    const onEscape = (e: KeyboardEvent): void => { if (e.key === 'Escape') clearLinkFocus(); };
    const release = (): void => { setLinkModifierHeld(false); clearLinkFocus(); };
    window.addEventListener('keydown', sync);
    window.addEventListener('keyup', sync);
    window.addEventListener('keydown', onEscape);
    // 창이 포커스를 잃으면 keyup 이 오지 않는다 — 그대로 두면 강조가 눌린 채 굳는다.
    window.addEventListener('blur', release);
    return () => {
      window.removeEventListener('keydown', sync);
      window.removeEventListener('keyup', sync);
      window.removeEventListener('keydown', onEscape);
      window.removeEventListener('blur', release);
      release();
    };
  }, [grabLinkGroup]);

  /** 보던 화면(폴더·내부 뷰·탭)이 바뀌면 무리를 놓는다 — 안 그러면 빈 캔버스가 흐려진 채 남는다(중심 버블이 없어 `mouseleave` 로도 안 걷힌다). */
  useEffect(() => {
    clearLinkFocus();
    hoveredNodeRef.current = null;
    linkDragRef.current = null;
  }, [currentFolderId, activeProject, interiorView]);

  /**
   * §6 — 묶음으로 함께 끌리는 동료의 락 한 쌍: 버블 동료는 물리에 잡혀 있음을 알리고(안 그러면 묶음이 흔들린다),
   * store 노드 동료는 매 프레임 store 에 넣고 락 + 놓을 때 PATCH(`flowNodes` 밖 변경은 버려진다). 동료는 평행 이동만 — 자석·메모 동반 이동은 잡힌 노드만.
   */
  const groupMateLock = useCallback((n: Node, locked: boolean): void => {
    const st = useGraphStore.getState();
    switch (n.type) {
      case 'commentBox': st.setCommentBoxDragLock(n.id, locked); break;
      case 'appNode': st.setAppBubbleDragLock(n.id, locked); break;
      case 'captureNode': st.setCaptureBubbleDragLock(n.id, locked); break;
      case 'playNode': case 'playPreviewNode': st.setPlayBubbleDragLock(playRecordId(n.id), locked); break;
      case 'specNode': st.setSpecDocDragLock(n.id, locked); break;
      case 'labNode': st.setLabRunDragLock(n.id, locked); break;
      case 'shelfNode': st.setShelfBubbleDragLock(n.id, locked); break;
      default: break;
    }
  }, []);
  const groupMateMoveLocal = useCallback((n: Node): void => {
    const st = useGraphStore.getState();
    const pos = { x: n.position.x, y: n.position.y };
    switch (n.type) {
      case 'commentBox': st.patchCommentBoxLocal(n.id, pos); break;
      case 'appNode': st.patchAppBubbleLocal(n.id, pos); break;
      case 'captureNode': st.patchCaptureBubbleLocal(n.id, pos); break;
      case 'playNode': st.patchPlayBubbleLocal(n.id, pos); break;
      case 'playPreviewNode': st.patchPlayBubbleLocal(playRecordId(n.id), { previewX: pos.x, previewY: pos.y }); break;
      case 'specNode': st.patchSpecDocLocal(n.id, pos); break;
      case 'labNode': st.patchLabRunLocal(n.id, pos); break;
      case 'shelfNode': st.patchShelfBubbleLocal(n.id, pos); break;
      default: break;
    }
  }, []);
  const groupMateCommit = useCallback((n: Node): void => {
    const st = useGraphStore.getState();
    const pos = { x: n.position.x, y: n.position.y };
    groupMateMoveLocal(n);
    const save = (): Promise<unknown> | undefined => {
      switch (n.type) {
        case 'appNode':
          return fetch(`/api/app-bubbles/${n.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pos),
          });
        case 'commentBox': return st.updateCommentBox(n.id, pos);
        case 'captureNode': return st.updateCaptureBubble(n.id, pos);
        case 'playNode': return st.updatePlayBubble(n.id, pos);
        case 'playPreviewNode': return st.updatePlayBubble(playRecordId(n.id), { previewX: pos.x, previewY: pos.y });
        case 'specNode': return st.updateSpecDoc(n.id, pos);
        case 'labNode': return st.updateLabRun(n.id, pos);
        case 'shelfNode': return st.updateShelfBubble(n.id, pos);
        default: return undefined;
      }
    };
    void (async () => {
      try { await save(); } catch { /* 다음 스냅샷이 서버 권위 값으로 정리 */ }
      // 손에 잡힌 노드와 같은 버퍼(300ms) — 먼저 출발한 스냅샷이 놓은 자리를 옛 좌표로 되돌리지 않게.
      setTimeout(() => groupMateLock(n, false), 300);
    })();
  }, [groupMateMoveLocal, groupMateLock]);

  const handleNodeDragStart = useCallback((event: React.MouseEvent, node: Node, dragged?: Node[]) => {
    setCtxMenu(null);
    // §5.4 #33 — 손이 끼어들면 정리 이동은 그 자리에서 멈춘다(사용자 손이 언제나 이긴다).
    cancelTidy();
    moveHistory.dragStarted();

    // §6 — 묶음 동료(위 `groupMateLock` 주석). 버블은 물리 바디를, store 노드는 드래그 락과 바디를 함께 잡는다.
    if (dragged && dragged.length > 1) {
      for (const n of dragged) {
        if (n.id === node.id) continue;
        onSatelliteDrag(n.id, n.position.x, n.position.y);
        if (n.type !== 'bubble') groupMateLock(n, true);
      }
    }

    // §5.4 #31 — Ctrl/Cmd 를 쥔 채 에이전트를 끌면 그 무리가 함께 간다.
    //   시작 좌표를 통째로 찍어 두고(offset-only) 매 프레임 같은 변위를 먹인다 — 누적 dx 로
    //   따라가면 스냅샷이 없는 프레임에서 변위가 두 번 먹는 사고가 난다(CommentBox 선례).
    linkDragRef.current = null;
    if ((event.ctrlKey || event.metaKey || isLinkModifierHeld()) && isLinkGrabNode(node)) {
      const group = focusLinkGroup(node.id, flowEdgesRef.current, linkSatelliteRefs(), 'grab');
      const snapshot = new Map<string, XYPosition>();
      snapshot.set(node.id, { x: node.position.x, y: node.position.y });
      for (const id of group.nodeIds) {
        const n = flowNodesRef.current.find((x) => x.id === id);
        // `type!=='bubble'` = store 가 좌표를 쥔 창 버블(앱·플레이·스펙·랩·선반·캡처·메모).
        // 저쪽은 저마다 드래그 락 + PATCH 한 쌍이 필요해 여기서 같이 옮기면 좌표가 어긋난다.
        // 강조는 그대로 받고 **이동만** 빠진다.
        if (!n || n.type !== 'bubble') continue;
        snapshot.set(id, { x: n.position.x, y: n.position.y });
        // 물리 body 를 dragging 으로 마킹 — 안 하면 매 tick 자석·바운드가 끌어당겨 무리가 어긋난다.
        onSatelliteDrag(id, n.position.x, n.position.y);
      }
      linkDragRef.current = { focusId: node.id, snapshot };
    }

    // §5.13 앱 버블 드래그 시작 — geometry 락(WS snapshot 회귀 방지). 동반 이동 없음.
    if (node.type === 'appNode') {
      useGraphStore.getState().setAppBubbleDragLock(node.id, true);
      return;
    }
    // §5.14 플레이 버블(버튼·프리뷰) 드래그 시작 — 락 키는 **레코드 id**(프리뷰 노드 id 가 아니다).
    if (node.type === 'playNode' || node.type === 'playPreviewNode') {
      useGraphStore.getState().setPlayBubbleDragLock(playRecordId(node.id), true);
      return;
    }
    // §5.15 스펙 버블 드래그 시작 — geometry 락(WS snapshot 회귀 방지).
    if (node.type === 'specNode') {
      useGraphStore.getState().setSpecDocDragLock(node.id, true);
      return;
    }
    // §5.18 랩 버블 드래그 시작 — 같은 규칙(geometry 락).
    if (node.type === 'labNode') {
      useGraphStore.getState().setLabRunDragLock(node.id, true);
      return;
    }
    // §5.20 선반 버블 드래그 시작 — 같은 규칙(geometry 락).
    if (node.type === 'shelfNode') {
      useGraphStore.getState().setShelfBubbleDragLock(node.id, true);
      return;
    }
    // §5.9 캡처 버블 드래그 시작 — geometry 락(WS snapshot 회귀 방지). 동반 이동 없음.
    if (node.type === 'captureNode') {
      useGraphStore.getState().setCaptureBubbleDragLock(node.id, true);
      captureSnapRef.current = null;
      useCaptureSnapGuideStore.getState().setGuides([]);
      return;
    }
    // Comment Box 드래그 시작 — 자식 노드 초기 위치 스냅샷 (동반 이동 계산용)
    if (node.type === 'commentBox') {
      const store = useGraphStore.getState();
      const box = store.commentBoxes.find((b) => b.id === node.id);
      if (!box) return;

      // 드래그 락 ON — WS snapshot 이 도중에 와도 박스 geometry 가 옛 값으로 덮어써지는 것 방지.
      store.setCommentBoxDragLock(node.id, true);

      // 드래그 직전 — orphan 위성(부모가 박스 멤버가 아님)은 이번 동반 이동에서 뺀다. 매핑은 `store.satellites` + `satInfosRef` 를 합치고, 부모를 못 찾은 위성은 orphan 으로 본다.
      const parentByChildId = new Map<string, string>();
      for (const [pid, sats] of Object.entries(store.satellites)) {
        for (const s of sats) parentByChildId.set(s.id, pid);
      }
      for (const info of satInfosRef.current) parentByChildId.set(info.bubble.id, info.parentId);
      const childIdsSet = new Set(box.childNodeIds);
      const movableChildIds = box.childNodeIds.filter((cid) => {
        const pid = parentByChildId.get(cid);
        if (pid) return childIdsSet.has(pid); // 위성: 부모가 박스 멤버일 때만
        const node = flowNodesRef.current.find((n) => n.id === cid);
        const bt = (node?.data as unknown as BubbleData | undefined)?.bubbleType;
        if (bt && SATELLITE_TYPES.has(bt)) return false; // 위성 타입인데 부모 매핑 없음 → 제외
        return true; // 비위성 → 항상 movable
      });

      const snap = new Map<string, XYPosition>();
      // 시작 시 Comment 자체 위치
      snap.set(node.id, { x: node.position.x, y: node.position.y });
      for (const childId of movableChildIds) {
        const childNode = flowNodesRef.current.find((n) => n.id === childId);
        if (childNode) {
          snap.set(childId, { x: childNode.position.x, y: childNode.position.y });
          // 자식 물리 body 를 dragging 으로 마킹 → 자석 반발/바운드 클램프 등 물리 작용 OFF.
          // 안 그러면 코멘트는 자유 이동인데 자식만 매 tick 끌려가 그룹이 어긋남.
          onSatelliteDrag(childId, childNode.position.x, childNode.position.y);
        }
      }
      commentDragStartRef.current = { boxId: node.id, snapshot: snap };
    }
  }, [onSatelliteDrag, isLinkGrabNode, linkSatelliteRefs, cancelTidy, groupMateLock, moveHistory]);

  const handleNodeDrag = useCallback((event: React.MouseEvent, node: Node, dragged?: Node[]) => {
    positionsRef.current.set(node.id, node.position);
    onSatelliteDrag(node.id, node.position.x, node.position.y);

    // §6 — 묶음 동료는 손 위치를 따라 평행 이동한다(`groupMateLock` 주석). React Flow 가 준 좌표가 이미
    //   "시작 좌표 + 총 변위"라 누적 오차가 없다.
    if (dragged && dragged.length > 1) {
      for (const n of dragged) {
        if (n.id === node.id) continue;
        onSatelliteDrag(n.id, n.position.x, n.position.y);
        if (n.type === 'bubble') positionsRef.current.set(n.id, n.position);
        else groupMateMoveLocal(n);
      }
    }

    // §5.4 #31 — 무리 동반 이동. 시작 스냅샷 + 지금까지의 총 변위로 **절대 좌표**를 다시 계산한다.
    //   (CommentBox 와 같은 방식 — 누적 dx 를 더해 가면 프레임이 빠지거나 겹칠 때 변위가 어긋난다.)
    const linkDrag = linkDragRef.current;
    if (linkDrag !== null && linkDrag.focusId === node.id) {
      const start = linkDrag.snapshot.get(node.id);
      if (start) {
        const dx = node.position.x - start.x;
        const dy = node.position.y - start.y;
        setFlowNodes((cur) => cur.map((n) => {
          if (n.id === node.id) return n;
          const s = linkDrag.snapshot.get(n.id);
          if (!s) return n;
          const nextPos = { x: s.x + dx, y: s.y + dy };
          positionsRef.current.set(n.id, nextPos);
          onSatelliteDrag(n.id, nextPos.x, nextPos.y);
          return { ...n, position: nextPos };
        }));
      }
    }

    // §5.13 앱 버블 드래그 중 — 매 프레임 store 에 낙관 반영한다. store 노드라 React Flow 의 position change 는 버려져, 안 넣으면 dragStop 에 순간이동한다.
    if (node.type === 'appNode') {
      useGraphStore.getState().patchAppBubbleLocal(node.id, { x: node.position.x, y: node.position.y });
      return;
    }

    // §5.14 플레이 버블 드래그 중 — store 기반 노드라 매 프레임 낙관 반영해야 손을 따라온다(앱 버블과 같은 원인).
    if (node.type === 'playNode') {
      useGraphStore.getState().patchPlayBubbleLocal(node.id, { x: node.position.x, y: node.position.y });
      return;
    }
    // §5.15 스펙 버블 — store 기반 노드라 매 프레임 낙관 반영이 있어야 손을 따라온다.
    if (node.type === 'specNode') {
      useGraphStore.getState().patchSpecDocLocal(node.id, { x: node.position.x, y: node.position.y });
      return;
    }
    // §5.18 랩 버블 — store 기반 노드는 낙관 patch 와 드래그 락이 한 쌍.
    if (node.type === 'labNode') {
      useGraphStore.getState().patchLabRunLocal(node.id, { x: node.position.x, y: node.position.y });
      return;
    }
    // §5.20 선반 버블 — 같은 한 쌍(낙관 patch + 드래그 락).
    if (node.type === 'shelfNode') {
      useGraphStore.getState().patchShelfBubbleLocal(node.id, { x: node.position.x, y: node.position.y });
      return;
    }
    if (node.type === 'playPreviewNode') {
      useGraphStore.getState().patchPlayBubbleLocal(playRecordId(node.id), {
        previewX: node.position.x,
        previewY: node.position.y,
      });
      return;
    }

    // §5.9 캡처 버블 드래그 중 — 이어 붙이기 자석으로 보정한 좌표를 낙관 반영(대충 놓아도 변이 붙게). Alt 를 쥐면 자석을 끈다.
    if (node.type === 'captureNode') {
      const store = useGraphStore.getState();
      const self = store.captureBubbles.find((b) => b.id === node.id);
      const rect: SnapRect = {
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        width: node.width ?? self?.width ?? CAPTURE_BUBBLE_DEFAULTS.DEFAULT_WIDTH,
        height: node.height ?? self?.height ?? CAPTURE_BUBBLE_DEFAULTS.DEFAULT_HEIGHT,
      };
      const zoom = rfRef.current?.getZoom() ?? 1;
      const neighbors = event.altKey ? [] : captureSnapNeighbors(node.id, self?.projectName);
      const snap = computeCaptureDragSnap(rect, neighbors, CAPTURE_SNAP.THRESHOLD_PX / Math.max(zoom, 0.05));
      captureSnapRef.current = { id: node.id, x: snap.x, y: snap.y };
      useCaptureSnapGuideStore.getState().setGuides(snap.guides);
      store.patchCaptureBubbleLocal(node.id, { x: snap.x, y: snap.y });
      return;
    }

    // Comment Box 드래그 중 — 자식 버블 동반 이동 (offset-only, parent/child 아님)
    if (node.type === 'commentBox' && commentDragStartRef.current?.boxId === node.id) {
      // (1) Comment Box 자체 위치를 store(commentBoxes) 에 직접 반영 → useMemo 가 새 position 을 prop 으로 흘려보내 React Flow 가 즉시 시각 갱신.
      useGraphStore.getState().patchCommentBoxLocal(node.id, { x: node.position.x, y: node.position.y });

      const start = commentDragStartRef.current.snapshot.get(node.id);
      if (!start) return;
      const dx = node.position.x - start.x;
      const dy = node.position.y - start.y;
      const startSnap = commentDragStartRef.current.snapshot;
      // (2) 자식 버블 동반 이동 — 이미 flowNodes 안에 있으므로 setFlowNodes 로 직접 갱신.
      //     동시에 onSatelliteDrag 로 물리 body 위치도 매 프레임 동기화 (dragging 마킹 유지).
      setFlowNodes((cur) => cur.map((n) => {
        if (n.id === node.id) return n;
        const s = startSnap.get(n.id);
        if (!s) return n;
        const nextPos = { x: s.x + dx, y: s.y + dy };
        positionsRef.current.set(n.id, nextPos);
        onSatelliteDrag(n.id, nextPos.x, nextPos.y);
        return { ...n, position: nextPos };
      }));
    }
  }, [onSatelliteDrag, setFlowNodes, captureSnapNeighbors, groupMateMoveLocal]);

  const handleNodeDragStop = useCallback((_: React.MouseEvent, node: Node, dragged?: Node[]) => {
    onSatelliteDragStop(node.id);
    // 아래 갈래가 저마다 일찍 돌아가므로 맨 앞에서 적는다(§5.4 #44).
    moveHistory.dragStopped(node, dragged, linkDragRef.current?.snapshot, commentDragStartRef.current?.snapshot);

    // §6 — 묶음 동료 마무리. 버블은 물리 관할로 돌려보내고, store 노드는 놓은 자리를 저장한 뒤 락을 푼다.
    //   손에 잡힌 노드가 store 노드면 아래에서 일찍 돌아가 버블 좌표 저장(`flushPositionsFetch`)·메모 상자 멤버십
    //   재계산을 건너뛴다 — 함께 끌린 버블이 있으면 여기서 대신 건다(안 그러면 그 버블들이 옛 자리로 저장된다).
    if (dragged && dragged.length > 1) {
      let bubbleMoved = false;
      for (const n of dragged) {
        if (n.id === node.id) continue;
        onSatelliteDragStop(n.id);
        if (n.type === 'bubble') bubbleMoved = true;
        else groupMateCommit(n);
      }
      if (bubbleMoved && node.type !== 'bubble' && node.type !== 'commentBox') {
        requestAnimationFrame(() => recomputeAllBoxesInActiveProject());
        flushPositionsFetch();
      }
    }

    // §5.4 #31 — 무리 동반 이동 종료: 물리 마킹을 풀고, 수식 키를 쥐었으면 강조는 미리보기로. 저장은 맨 끝 `flushPositionsFetch()` 하나(동반분도 `flowNodes` 에 있다).
    if (linkDragRef.current !== null) {
      for (const id of linkDragRef.current.snapshot.keys()) {
        if (id !== node.id) onSatelliteDragStop(id);
      }
      linkDragRef.current = null;
      releaseLinkGrab();
    }

    // §5.13 — 앱 버블 드래그 종료. 화면을 먼저 옮기고 서버에 알린다(왕복을 기다리지 않게).
    if (node.type === 'appNode') {
      const store = useGraphStore.getState();
      const pos = { x: node.position.x, y: node.position.y };
      store.patchAppBubbleLocal(node.id, pos);
      void (async () => {
        try {
          await fetch(`/api/app-bubbles/${node.id}`, {
            method: 'PATCH',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(pos),
          });
        } catch { /* 다음 스냅샷이 서버 권위 값으로 정리 */ }
        // PATCH 가 끝난 뒤에도 버퍼를 두고 락을 푼다 — 먼저 출발한 스냅샷이 늦게 도착해
        // 방금 놓은 자리를 옛 좌표로 되돌리는 것을 막는다(캡처 버블과 동일한 300ms).
        setTimeout(() => store.setAppBubbleDragLock(node.id, false), 300);
      })();
      return;
    }

    // §5.14 플레이 버블 드래그 종료 — 버튼은 x/y 로, 프리뷰는 previewX/Y 로 저장한다.
    // §5.15 스펙 버블 드래그 종료 — 좌표 PATCH + 락 해제(버퍼 300ms, 다른 store 요소와 동일).
    if (node.type === 'specNode') {
      const store = useGraphStore.getState();
      const pos = { x: node.position.x, y: node.position.y };
      store.patchSpecDocLocal(node.id, pos);
      void (async () => {
        await store.updateSpecDoc(node.id, pos);
        setTimeout(() => store.setSpecDocDragLock(node.id, false), 300);
      })();
      return;
    }

    // §5.18 랩 버블 드래그 종료 — 좌표 PATCH + 락 해제(버퍼 300ms, 다른 store 요소와 동일).
    if (node.type === 'labNode') {
      const store = useGraphStore.getState();
      const pos = { x: node.position.x, y: node.position.y };
      store.patchLabRunLocal(node.id, pos);
      void (async () => {
        await store.updateLabRun(node.id, pos);
        setTimeout(() => store.setLabRunDragLock(node.id, false), 300);
      })();
      return;
    }

    // §5.20 선반 버블 드래그 종료 — 같은 규칙.
    if (node.type === 'shelfNode') {
      const store = useGraphStore.getState();
      const pos = { x: node.position.x, y: node.position.y };
      store.patchShelfBubbleLocal(node.id, pos);
      void (async () => {
        await store.updateShelfBubble(node.id, pos);
        setTimeout(() => store.setShelfBubbleDragLock(node.id, false), 300);
      })();
      return;
    }

    if (node.type === 'playNode' || node.type === 'playPreviewNode') {
      const store = useGraphStore.getState();
      const recordId = playRecordId(node.id);
      const geometry = node.type === 'playNode'
        ? { x: node.position.x, y: node.position.y }
        : { previewX: node.position.x, previewY: node.position.y };
      store.patchPlayBubbleLocal(recordId, geometry);
      void (async () => {
        await store.updatePlayBubble(recordId, geometry);
        setTimeout(() => store.setPlayBubbleDragLock(recordId, false), 300);
      })();
      return;
    }

    // §5.9 캡처 버블 드래그 종료 — **자석으로 보정된** 최종 위치 PATCH + 락 해제(버퍼 300ms).
    // node.position(생좌표)을 저장하면 붙여 놓은 이음선이 손 뗀 순간 다시 벌어진다.
    if (node.type === 'captureNode') {
      const store = useGraphStore.getState();
      const snapped = captureSnapRef.current?.id === node.id
        ? { x: captureSnapRef.current.x, y: captureSnapRef.current.y }
        : { x: node.position.x, y: node.position.y };
      captureSnapRef.current = null;
      useCaptureSnapGuideStore.getState().setGuides([]);
      store.patchCaptureBubbleLocal(node.id, snapped);
      void (async () => {
        await store.updateCaptureBubble(node.id, snapped);
        setTimeout(() => store.setCaptureBubbleDragLock(node.id, false), 300);
      })();
      return;
    }

    if (node.type === 'commentBox') {
      const store = useGraphStore.getState();
      const box = store.commentBoxes.find((b) => b.id === node.id);
      const dragStart = commentDragStartRef.current;
      const startCommentPos = dragStart?.snapshot.get(node.id);

      // (1) 자식 물리 body dragging 해제 — 다시 물리 엔진 관할
      if (box) {
        for (const childId of box.childNodeIds) onSatelliteDragStop(childId);
      }

      // (2) 코멘트 박스 바운드 클램프 — 사용자가 손 뗀 위치를 기준으로 안쪽으로 끌어 당김.
      //     자식 위치는 "드래그 시작 스냅샷 + (clamped - startComment)" 절대 계산으로
      //     산출 — 드래그 중간 상태나 누적 dx 의존성을 끊어 변위 2배 적용 같은 race 제거.
      const proj = store.activeProject;
      const bounds = proj ? store.layoutBoundsByProject[proj] : undefined;
      const hw = bounds?.hw ?? LAYOUT_BOUNDS_DEFAULT.hw;
      const hh = bounds?.hh ?? LAYOUT_BOUNDS_DEFAULT.hh;
      const minX = LAYOUT_CENTER_X - hw;
      const maxX = LAYOUT_CENTER_X + hw;
      const minY = LAYOUT_CENTER_Y - hh;
      const maxY = LAYOUT_CENTER_Y + hh;
      const w = node.measured?.width ?? (typeof node.width === 'number' ? node.width : COMMENT_BOX_DEFAULTS.EMPTY_WIDTH);
      const h = node.measured?.height ?? (typeof node.height === 'number' ? node.height : COMMENT_BOX_DEFAULTS.EMPTY_HEIGHT);
      let clampedX = node.position.x;
      let clampedY = node.position.y;
      if (clampedX < minX) clampedX = minX;
      else if (clampedX + w > maxX) clampedX = maxX - w;
      if (clampedY < minY) clampedY = minY;
      else if (clampedY + h > maxY) clampedY = maxY - h;

      // (3) 코멘트 + 자식 최종 위치를 한 번에 결정 — 절대 좌표 기반.
      store.patchCommentBoxLocal(node.id, { x: clampedX, y: clampedY });
      if (startCommentPos && box && box.childNodeIds.length > 0) {
        const totalDx = clampedX - startCommentPos.x;
        const totalDy = clampedY - startCommentPos.y;
        const childIds = new Set(box.childNodeIds);
        setFlowNodes((cur) => cur.map((n) => {
          if (!childIds.has(n.id)) return n;
          const sChild = dragStart!.snapshot.get(n.id);
          if (!sChild) return n;
          const nextPos = { x: sChild.x + totalDx, y: sChild.y + totalDy };
          positionsRef.current.set(n.id, nextPos);
          return { ...n, position: nextPos };
        }));
      }

      // (4) PATCH 서버 — 클램프된 최종 위치 저장. PATCH await 후 추가 버퍼(300ms)를 두고
      //     드래그 락 해제 → flushPositionsFetch / recomputeBoxMembership 가 발화한 별도
      //     PATCH 의 broadcast 가 늦게 도착해도 옛 코멘트 위치로 회귀하지 않음.
      void (async () => {
        await store.updateCommentBox(node.id, { x: clampedX, y: clampedY });
        setTimeout(() => store.setCommentBoxDragLock(node.id, false), 300);
      })();
      commentDragStartRef.current = null;
      // (5) 자식 멤버십 단일 진실 함수로 재계산 — 박스가 새 위치에서 덮은 버블을 자동 편입,
      //     영역 밖으로 빠진 자식은 자동 제외. 위성은 부모 동시 멤버 규칙 자동 적용.
      //     setFlowNodes commit 후 flowNodesRef 가 최신이도록 다음 프레임에 호출.
      requestAnimationFrame(() => recomputeBoxMembership(node.id));
    } else {
      // 일반 버블 드롭 → 모든 Comment Box 멤버십 재계산은 다음 프레임에 — 즉시 부르면 옛 위치로 끌어낸 부모를 안에 있다고 봐 위성이 박스에 남는다.
      requestAnimationFrame(() => recomputeAllBoxesInActiveProject());
    }

    // 드래그 놓는 순간 전체 노드 위치를 서버에 저장 (자식 위치 포함)
    flushPositionsFetch();
  }, [onSatelliteDragStop, flushPositionsFetch, recomputeAllBoxesInActiveProject, setFlowNodes, recomputeBoxMembership, groupMateCommit, moveHistory]);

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
  }, [selectedCanvasItems]);
  useCommand('canvas.deleteSelection', handleDelete);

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
  }, []);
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
  }, []);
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
  }, [setFlowNodes, syncMarqueeCommentBoxes]);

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
