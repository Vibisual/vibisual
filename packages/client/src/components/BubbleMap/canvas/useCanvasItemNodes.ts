import { useEffect, useRef, useMemo } from 'react';
import { type Node } from '@xyflow/react';
import type { BubbleData, CommentBox, CaptureBubble } from '@vibisual/shared';
import { PLAY_PREVIEW_DEFAULT_HEIGHT, PLAY_PREVIEW_DEFAULT_WIDTH, PLAY_PREVIEW_GAP } from '@vibisual/shared';
import { archivedCardTaskNodes, loadCardTasks, useCardTaskStore } from '../agentCardTaskState.js';
import { isAgentCardForm } from '../agentCard.js';
import { getInternalApp } from '../../../apps/registry.js';
import { appNodeForm, appNodeSize, hasUserSize } from '../../../apps/appNodeForm.js';
import { useCapturePrefsStore } from '../../../stores/captureBubblePrefs.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import type { InteriorView } from '../../../stores/graphStore.js';

interface CanvasItemNodesDeps {
  readonly currentFolderId: string | null;
  readonly interiorView: InteriorView | null;
  readonly activeProject: string | null;
  readonly storeNodeSelection: ReadonlySet<string>;
  readonly agents: BubbleData[];
  readonly debugMode: boolean;
}

/** 에이전트·폴더가 아닌 버블(주석 상자·캡처·앱·플레이·스펙·랩·선반)을 React Flow 노드로 만든다. */
export function useCanvasItemNodes({ currentFolderId, interiorView, activeProject, storeNodeSelection, agents, debugMode }: CanvasItemNodesDeps) {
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

  return {
    selectedCommentBoxId, scopedCommentBoxes, commentBoxNodes, scopedCommentBoxesRef, selectedCaptureBubbleId,
    capturePrefsMap, storedAppBubbles, allAppBubbles, selectedAppBubbleId, appBubbleNodes, captureBubbleNodes,
    allPlayBubbles, selectedPlayBubbleId, playNodes, selectedSpecDocId, specNodes, selectedLabRunId, labNodes,
    selectedShelfBubbleId, shelfNodes,
  };
}
