import { useCallback, useEffect, useRef } from 'react';
import { type Node, type Edge, type XYPosition, type ReactFlowInstance } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { LAYOUT_BOUNDS_DEFAULT, COMMENT_BOX_DEFAULTS, CAPTURE_BUBBLE_DEFAULTS, CAPTURE_SNAP, LAYOUT_CENTER_X, LAYOUT_CENTER_Y, SATELLITE_TYPES } from '@vibisual/shared';
import { useCaptureSnapGuideStore } from '../../../stores/captureSnapGuides.js';
import { computeCaptureDragSnap, type SnapRect } from '../captureSnap.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { type CanvasMenuAnchor } from '../canvasCreateMenu.js';
import { clearLinkFocus, clearLinkHover, currentLinkPhase, focusLinkGroup, isLinkModifierHeld, releaseLinkGrab, setLinkModifierHeld } from '../../../stores/linkFocus.js';
import type { LinkSatelliteRef } from '../linkedBubbles.js';
import { requestNotify } from '../../../utils/apiRequest.js';
import { playRecordId } from './bubbleMapShared.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { CanvasMoveRecorder } from '../../../hooks/useCanvasHistory.js';

interface NodeDragDeps {
  readonly satInfosRef: MutableRefObject<{ parentId: string; bubble: BubbleData; }[]>;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly flowEdgesRef: MutableRefObject<Edge[]>;
  readonly currentFolderId: string | null;
  readonly activeProject: string | null;
  readonly interiorView: InteriorView | null;
  readonly setCtxMenu: Dispatch<SetStateAction<CanvasMenuAnchor | null>>;
  readonly cancelTidy: () => void;
  readonly moveHistory: CanvasMoveRecorder;
  readonly onSatelliteDrag: (id: string, x: number, y: number) => void;
  readonly captureSnapRef: MutableRefObject<{ id: string; x: number; y: number; } | null>;
  readonly commentDragStartRef: MutableRefObject<{ boxId: string; snapshot: Map<string, XYPosition>; } | null>;
  readonly positionsRef: MutableRefObject<Map<string, XYPosition>>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly captureSnapNeighbors: (id: string, projectName: string | undefined) => SnapRect[];
  readonly onSatelliteDragStop: (id: string, opts?: { keepDistance?: boolean; }) => void;
  readonly recomputeAllBoxesInActiveProject: () => void;
  readonly flushPositionsFetch: () => void;
  readonly recomputeBoxMembership: (boxId: string) => void;
}

/** 버블 끌기 — 함께 옮기는 묶음, 겹침 맞춤, 놓은 자리 저장. */
export function useNodeDrag({
  satInfosRef, flowNodesRef, flowEdgesRef, currentFolderId, activeProject, interiorView, setCtxMenu, cancelTidy,
  moveHistory, onSatelliteDrag, captureSnapRef, commentDragStartRef, positionsRef, setFlowNodes, rfRef,
  captureSnapNeighbors, onSatelliteDragStop, recomputeAllBoxesInActiveProject, flushPositionsFetch,
  recomputeBoxMembership,
}: NodeDragDeps) {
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
  }, [satInfosRef]);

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
  }, [isLinkGrabNode, linkSatelliteRefs, flowEdgesRef, flowNodesRef]);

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
          return requestNotify(`/api/app-bubbles/${n.id}`, 'PATCH', pos);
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
  }, [onSatelliteDrag, isLinkGrabNode, linkSatelliteRefs, cancelTidy, groupMateLock, moveHistory, captureSnapRef, commentDragStartRef, flowEdgesRef, flowNodesRef, satInfosRef, setCtxMenu]);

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
  }, [onSatelliteDrag, setFlowNodes, captureSnapNeighbors, groupMateMoveLocal, captureSnapRef, commentDragStartRef, positionsRef, rfRef]);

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
        await requestNotify(`/api/app-bubbles/${node.id}`, 'PATCH', pos);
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
  }, [onSatelliteDragStop, flushPositionsFetch, recomputeAllBoxesInActiveProject, setFlowNodes, recomputeBoxMembership, groupMateCommit, moveHistory, captureSnapRef, commentDragStartRef, positionsRef]);

  return { handleNodeMouseEnter, handleNodeMouseLeave, handleNodeDragStart, handleNodeDrag, handleNodeDragStop };
}
