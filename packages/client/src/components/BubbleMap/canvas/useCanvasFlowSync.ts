import { useEffect } from 'react';
import { type Node, type Edge, type XYPosition, type ReactFlowInstance } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { LAYOUT_BOUNDS_DEFAULT, LAYOUT_CENTER_X, LAYOUT_CENTER_Y } from '@vibisual/shared';
import { isDedicatedHubNodeId } from '../../../utils/dedicatedBubbleInfo.js';
import { getInternalApp } from '../../../apps/registry.js';
import { appNodeForm, appNodeSize } from '../../../apps/appNodeForm.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { placeSatellitePositions } from '../../../utils/satellite.js';
import { toFlowNodes, shallowEqualData } from '../../../utils/flowBuilder.js';
import type { SpawnField } from '../../../utils/spawnZone.js';
import { calcBubbleSize } from '../../../utils/sizeCalc.js';
import { type ExternalPhysicsNode } from '../../../hooks/usePhysicsLayout.js';
import { isMainCanvasView } from '../canvasScope.js';
import { buildSpawnField, isSpawnZoneSeated, satelliteUpstreamOf, seatSpawnZoneBubbles } from '../spawnZoneSeating.js';
import type { CanvasViewMemory, CanvasViewSnapshot } from '../canvasViewMemory.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { ViewData } from '../../../utils/flowBuilder.js';
import type { HeatScale, PlayBubble, SessionMessageLink, TaskEdge } from '@vibisual/shared';

interface CanvasFlowSyncDeps {
  readonly viewMemory: CanvasViewMemory;
  readonly viewKey: string | null;
  readonly prevProjectRef: MutableRefObject<string | null>;
  readonly canvasProjectId: string | null;
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly syncedViewKeyRef: MutableRefObject<string | null>;
  readonly cancelRestore: () => void;
  readonly pauseAndReset: () => void;
  readonly positionsRef: MutableRefObject<Map<string, XYPosition>>;
  readonly setTransition: Dispatch<SetStateAction<"none" | "zoom-in" | "zoom-out">>;
  readonly currentFolderId: string | null;
  readonly interiorView: InteriorView | null;
  readonly canvasDataReady: boolean;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly setEdges: Dispatch<SetStateAction<Edge[]>>;
  readonly restoreViewport: (key: string, saved: CanvasViewSnapshot | undefined, expectedIds: string[], fitOptions?: { duration: number; padding: number }) => void;
  readonly viewData: ViewData;
  readonly flowNodes: Node[];
  readonly physicsExternalsRef: MutableRefObject<ExternalPhysicsNode[]>;
  readonly heatScale: HeatScale | undefined;
  readonly satInfosRef: MutableRefObject<{ parentId: string; bubble: BubbleData; }[]>;
  readonly activeProject: string | null;
  readonly allPlayBubbles: PlayBubble[];
  readonly sessionMessages: SessionMessageLink[];
  readonly storeTaskEdges: Record<string, TaskEdge>;
  readonly taskEdgePreview: { edgeId: string; overrides: Partial<TaskEdge>; } | null;
  readonly parallelOffsetById: Map<string, number>;
  readonly angularOffsetById: Map<string, number>;
  readonly satellitePositions: Record<string, { x: number; y: number; }>;
}

/** 보는 화면이나 데이터가 바뀔 때 React Flow 노드·선을 맞춘다. 화면 전환과 데이터 반영의 순서를 지키려고 효과 하나에 모여 있다. */
export function useCanvasFlowSync({
  viewMemory, viewKey, prevProjectRef, canvasProjectId, rfRef, flowNodesRef, syncedViewKeyRef, cancelRestore,
  pauseAndReset, positionsRef, setTransition, currentFolderId, interiorView, canvasDataReady, setFlowNodes, setEdges,
  restoreViewport, viewData, flowNodes, physicsExternalsRef, heatScale, satInfosRef, activeProject, allPlayBubbles,
  sessionMessages, storeTaskEdges, taskEdgePreview, parallelOffsetById, angularOffsetById, satellitePositions,
}: CanvasFlowSyncDeps): void {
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
}
