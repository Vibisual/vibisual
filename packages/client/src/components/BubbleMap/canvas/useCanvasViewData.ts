import { useBundleFiles } from '../../../hooks/useBundleFiles.js';
import { useEffect, useMemo, useState } from 'react';
import { type Node } from '@xyflow/react';
import type { ActivityEdge, BubbleData } from '@vibisual/shared';
import { bundleInteriorMembers } from '../../../utils/constellationView.js';
import { projectFolderBubbleOf, projectFolderInteriorEdges } from '../../../utils/projectFolderView.js';
import { dedicatedHubPanels, dedicatedHubSourcesOf, planDedicatedHubs } from '../../../utils/dedicatedBubbleView.js';
import { APP_WORK } from '@vibisual/shared';
import { getInternalApp } from '../../../apps/registry.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { useBubbleLayout, useFolderLayout, usePipelineLayout, useInteriorLayout } from '../../../hooks/useBubbleLayout.js';
import { useConstellationAppHubs } from '../../../hooks/useConstellationAppHubs.js';
import { computeAngularOffsets, computeParallelOffsets } from '../taskEdgeOffsets.js';
import { useHeatScale } from '../../../hooks/useHeatScale.js';
import { NO_BUNDLE_MEMBERS, NO_ACTIVITY_EDGES, NO_SATELLITE_MAP } from './bubbleMapShared.js';
import type { TFunction } from 'i18next';
import type { InteriorView } from '../../../stores/graphStore.js';
import type { AppWorkPlan } from '../../../utils/appWorkView.js';
import type { AppBubble, TaskEdge } from '@vibisual/shared';

interface CanvasViewDataDeps {
  readonly currentFolderId: string | null;
  readonly storeChildren: Record<string, BubbleData[]>;
  readonly storeInnerEdges: Record<string, ActivityEdge[]>;
  readonly agents: BubbleData[];
  readonly filteredEdges: ActivityEdge[];
  readonly storeSatellites: Record<string, BubbleData[]>;
  readonly satellitePositions: Record<string, { x: number; y: number; }>;
  readonly t: TFunction<"translation", undefined>;
  readonly activeProject: string | null;
  readonly trashedAgents: BubbleData[];
  readonly interiorView: InteriorView | null;
  readonly appWorkPlan: AppWorkPlan;
  readonly canvasProjectId: string | null;
  readonly filteredFolders: BubbleData[];
  readonly storedAppBubbles: AppBubble[];
  readonly storeTaskEdges: Record<string, TaskEdge>;
  readonly flowNodes: Node[];
  readonly taskEdgePopup: { sourceAgentId: string; targetAgentId: string; screenX: number; screenY: number; projectName: string | null; } | null;
}

/** 지금 보는 화면(본 화면·폴더 안·파이프라인·프로젝트 폴더)에 그릴 버블과 선. */
export function useCanvasViewData({
  currentFolderId, storeChildren, storeInnerEdges, agents, filteredEdges, storeSatellites, satellitePositions, t,
  activeProject, trashedAgents, interiorView, appWorkPlan, canvasProjectId, filteredFolders, storedAppBubbles,
  storeTaskEdges, flowNodes, taskEdgePopup,
}: CanvasViewDataDeps) {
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

  return {
    setBundlePageState, bundleViewId, bundlePage, bundleFiles, viewData, parallelOffsetById, angularOffsetById,
    previewOffsets, heatScale,
  };
}
