import { useCallback, useEffect, useRef, useMemo } from 'react';
import { type Node } from '@xyflow/react';
import type { BubbleData, CommentBox } from '@vibisual/shared';
import { isBundleNodeId } from '../../../utils/constellationView.js';
import { isProjectFolderNodeId } from '../../../utils/projectFolderView.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { usePhysicsLayout, type ExternalPhysicsNode, type PhysicsGroup, type PhysicsMove } from '../../../hooks/usePhysicsLayout.js';
import { PositionSaveGate } from '../positionSaveGate.js';
import { requestNotify } from '../../../utils/apiRequest.js';
import { playRecordId, type PhysicsExternalKind } from './bubbleMapShared.js';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';
import type { CapturePrefs } from '../../../stores/captureBubblePrefs.js';

interface CanvasPhysicsDeps {
  readonly interiorView: InteriorView | null;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly commentBoxNodes: Node[];
  readonly captureBubbleNodes: Node[];
  readonly appBubbleNodes: Node[];
  readonly playNodes: Node[];
  readonly specNodes: Node[];
  readonly labNodes: Node[];
  readonly shelfNodes: Node[];
  readonly scopedCommentBoxes: CommentBox[];
  readonly capturePrefsMap: Record<string, CapturePrefs>;
  readonly flowNodes: Node[];
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
}

/** 버블 물리와 자리 저장. */
export function useCanvasPhysics({
  interiorView, flowNodesRef, commentBoxNodes, captureBubbleNodes, appBubbleNodes, playNodes, specNodes, labNodes,
  shelfNodes, scopedCommentBoxes, capturePrefsMap, flowNodes, setFlowNodes,
}: CanvasPhysicsDeps) {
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
  }, [flowNodesRef]);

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
              await requestNotify(`/api/app-bubbles/${id}`, 'PATCH', { x: rec.x, y: rec.y });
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

  return {
    interiorViewRef, positionSaveGate, buildPositionPayload, flushPositionsFetch, physicsExternalsRef, recomputeAllBoxesRef,
    flushPhysicsExternals, satInfosRef, pauseAndReset, onSatelliteDrag, onSatelliteDragStop, wake, pauseFor,
  };
}
