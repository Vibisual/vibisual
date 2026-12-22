import { useCallback, useEffect, useRef, useState } from 'react';
import { type Node, type Edge, type XYPosition, type ReactFlowInstance } from '@xyflow/react';
import type { BubbleData, CaptureSourceInfo } from '@vibisual/shared';
import {
  CAPTURE_BUBBLE_DEFAULTS,
  PLAY_BUBBLE_DEFAULT_HEIGHT,
  PLAY_BUBBLE_DEFAULT_WIDTH,
  SPEC_BUBBLE_DEFAULT_HEIGHT,
  SPEC_BUBBLE_DEFAULT_WIDTH,
  LAB_BUBBLE_DEFAULT_HEIGHT,
  LAB_BUBBLE_DEFAULT_WIDTH,
  SHELF_BUBBLE_DEFAULT_HEIGHT,
  SHELF_BUBBLE_DEFAULT_WIDTH,
} from '@vibisual/shared';
import { noteAgentFormChange } from '../AgentCardNode.js';
import { agentCardDiscCenter } from '../agentCard.js';
import { BUBBLE_MENU_EVENT, type BubbleMenuRequest, type BubbleMenuTextField } from '../BubbleContextMenu.js';
import { CAPTURE_REPICK_EVENT } from '../CaptureNode.js';
import { getInternalApp } from '../../../apps/registry.js';
import { appNodeSize } from '../../../apps/appNodeForm.js';
import { type SnapRect } from '../captureSnap.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { calcBubbleSize } from '../../../utils/sizeCalc.js';
import { useCanvasCreateMenu, type CanvasMenuAnchor } from '../canvasCreateMenu.js';
import { canCreateMainViewBubble } from '../canvasScope.js';
import { useLongPress } from '../../../hooks/useIsMobile.js';
import { isCanvasSurfaceTarget } from '../canvasSurface.js';
import { useNodeLongPressMenu } from '../nodeLongPressMenu.js';
import { type BubbleMenuTarget } from './bubbleMapShared.js';
import type { MutableRefObject, Dispatch, SetStateAction, RefObject } from 'react';
import type { InteriorView } from '../../../stores/graphStore.js';

interface CanvasCreateMenusDeps {
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly positionsRef: MutableRefObject<Map<string, XYPosition>>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly selectedCanvasItems: () => { nodes: Node[]; edges: Edge[]; };
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly setCtxMenu: Dispatch<SetStateAction<CanvasMenuAnchor | null>>;
  readonly rfContainerRef: RefObject<HTMLDivElement>;
  readonly interiorView: InteriorView | null;
}

/** 빈 곳·버블 우클릭 메뉴와 거기서 만드는 버블. */
export function useCanvasCreateMenus({
  flowNodesRef, positionsRef, setFlowNodes, selectedCanvasItems, rfRef, setCtxMenu, rfContainerRef, interiorView,
}: CanvasCreateMenusDeps) {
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
  }, [setFlowNodes, flowNodesRef, positionsRef]);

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
  }, [selectedCanvasItems, flowNodesRef]);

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
  }, [rfRef, setCtxMenu]);

  // §5.4 #13 — 조작 줄 버튼 · 첫 사용 안내 · 단축키가 여는 같은 메뉴(캔버스 가운데).
  const openCreateMenuAtCenter = useCanvasCreateMenu({
    containerRef: rfContainerRef, flowRef: rfRef, interior: interiorView !== null,
    onOpen: useCallback((anchor: CanvasMenuAnchor) => {
      setCtxMenu(anchor);
      useGraphStore.getState().selectNode(null);
    }, [setCtxMenu]),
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
  }, [setCtxMenu]);

  const handleCanvasPaneClick = useCallback(() => {
    handleCtxClose();
    useGraphStore.getState().dismissCanvasControls();
  }, [handleCtxClose]);

  return {
    capturePicker, setCapturePicker, captureSnapRef, captureSnapNeighbors, handleCreateAppBubble, handleCreateCapture,
    handleCreatePlay, handleCreateSpec, handleCreateLab, handleCreateShelf, bubbleMenu, applyAgentForm, closeBubbleMenu,
    handleSelectionContextMenu, handleCapturePick, openCreateMenuAtCenter, handlePaneContextMenu, nodeLongPress,
    handleCtxClose, handleCanvasPaneClick,
  };
}
