import { useCallback, useEffect, useRef, useMemo, useState } from 'react';
import { type Node, type Edge, type ReactFlowInstance } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { type RefBloomItem } from '../RefLinkBloom.js';
import { useRefLinkDragStore, type RefLinkDrag } from '../../../stores/refLinkDrag.js';
import { refLinkPairs, refLinkPairsKey, viewportShiftToShow, type OrbitOrigin } from '../agentCard.js';
import { applyLinkViewToEdges, linkViewKey, linkViewSets } from '../linkView.js';
import { applyBubbleVisibilityToEdges } from '../bubbleVisibility.js';
import { AGENT_CARD, APP_WORK, REF_BLOOM } from '@vibisual/shared';
import { getInternalApp, INTERNAL_APPS } from '../../../apps/registry.js';
import { appNodeSize, formChangeMove } from '../../../apps/appNodeForm.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { canCreateMainViewBubble, isMainCanvasView } from '../canvasScope.js';
import { isCanvasSurfaceTarget } from '../canvasSurface.js';
import { useTranslation } from 'react-i18next';
import { type RefBloomState, refLinkTargetAt } from './bubbleMapShared.js';
import type { AppBubble } from '@vibisual/shared';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { MutableRefObject, RefObject } from 'react';

interface CanvasRefLinksDeps {
  readonly agents: BubbleData[];
  readonly allAppBubbles: AppBubble[];
  readonly activeProject: string | null;
  readonly currentFolderId: string | null;
  readonly interiorView: InteriorView | null;
  readonly agentIds: Set<string>;
  readonly edges: Edge[];
  readonly hiddenBubbleIds: ReadonlySet<string>;
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly rfContainerRef: RefObject<HTMLDivElement>;
}

/** 앱 버블 참조 선과, 선을 빈 곳에 놓았을 때 펼치는 앱 고르기. */
export function useCanvasRefLinks({
  agents, allAppBubbles, activeProject, currentFolderId, interiorView, agentIds, edges, hiddenBubbleIds, rfRef,
  flowNodesRef, rfContainerRef,
}: CanvasRefLinksDeps) {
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
  }, [flowNodesRef, rfRef]);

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
  }, [rfContainerRef, rfRef]);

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

  return { t, displayEdges, refBloom, closeRefBloom, handleCreateLinkedApp, bloomItems };
}
