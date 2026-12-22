import { useCallback, useEffect, useRef, useState } from 'react';
import { type Node, type Edge, type XYPosition } from '@xyflow/react';
import type { BubbleData, CommentBox, TidySort } from '@vibisual/shared';
import { TIDY_LAYOUT, heatValueOf, tidyGeometryOf, LAYOUT_BOUNDS_DEFAULT, NODE_MIN_SIZE, LAYOUT_CENTER_X, LAYOUT_CENTER_Y } from '@vibisual/shared';
import { isAgentCardForm } from '../agentCard.js';
import { AGENT_CARD } from '@vibisual/shared';
import { useGraphStore } from '../../../stores/graphStore.js';
import { calcBubbleSize } from '../../../utils/sizeCalc.js';
import { isMainCanvasView } from '../canvasScope.js';
import { computeTidyLayout, computeTidySatellitesNested, tidyBandOf, type TidyItem, type TidyParentSeat, type TidySatellite } from '../tidyLayout.js';
import { computeTidyGrouping, type TidySortItem } from '../tidySort.js';
import { useCanvasHistory } from '../../../hooks/useCanvasHistory.js';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { CanvasViewMemory } from '../canvasViewMemory.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';
import type { HeatScale } from '@vibisual/shared';
import type { TFunction } from 'i18next';

interface CanvasTidyDeps {
  readonly viewKey: string | null;
  readonly interiorView: InteriorView | null;
  readonly covered: boolean;
  readonly viewMemory: CanvasViewMemory;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly positionsRef: MutableRefObject<Map<string, XYPosition>>;
  readonly satInfosRef: MutableRefObject<{ parentId: string; bubble: BubbleData; }[]>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly onSatelliteDrag: (id: string, x: number, y: number) => void;
  readonly onSatelliteDragStop: (id: string, opts?: { keepDistance?: boolean; }) => void;
  readonly wake: () => void;
  readonly recomputeAllBoxesRef: MutableRefObject<() => void>;
  readonly flushPositionsFetch: () => void;
  readonly setCanvasToast: Dispatch<SetStateAction<{ msg: string; kind: "success" | "error"; } | null>>;
  readonly heatScale: HeatScale | undefined;
  readonly scopedCommentBoxes: CommentBox[];
  readonly flowEdgesRef: MutableRefObject<Edge[]>;
  readonly interiorViewRef: MutableRefObject<InteriorView | null>;
  readonly t: TFunction<"translation", undefined>;
  readonly pauseFor: (ms: number) => void;
}

/** 자동 정리와 자리 되돌리기. */
export function useCanvasTidy({
  viewKey, interiorView, covered, viewMemory, flowNodesRef, positionsRef, satInfosRef, setFlowNodes, onSatelliteDrag,
  onSatelliteDragStop, wake, recomputeAllBoxesRef, flushPositionsFetch, setCanvasToast, heatScale, scopedCommentBoxes,
  flowEdgesRef, interiorViewRef, t, pauseFor,
}: CanvasTidyDeps) {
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
  }, [scopedCommentBoxes, tidyDiameterOf, tidyHalfHeightOf, tidyHeatAxis, flowEdgesRef, flowNodesRef, satInfosRef]);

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
  }, [cancelTidy, collectTidyTargets, layoutBoundsForTidy, pauseFor, setFlowNodes,
    onSatelliteDrag, onSatelliteDragStop, wake, flushPositionsFetch, t, tidyHalfHeightOf, moveHistory, flowNodesRef, interiorViewRef, positionsRef, recomputeAllBoxesRef, setCanvasToast]);

  return { tidying, cancelTidy, moveHistory, handleTidy };
}
