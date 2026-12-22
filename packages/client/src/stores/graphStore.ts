import { create } from 'zustand';
import type { ModelRegistry, VoiceAsrState } from '@vibisual/shared';
// §5.24 — 히트 척도 곡선의 기본값과 분포 표본. 판정은 shared 한 곳이 소유한다(서버와 같은 함수).
import { DEFAULT_HEAT_CURVE, DEFAULT_TIDY_SORT } from '@vibisual/shared';
import { DIAGNOSTIC_LOG_MAX } from '@vibisual/shared';
import { clientPathPlatform } from '../utils/platform.js';
// §5.3 #12-3 — 자물쇠. 낙관 반영도 서버와 같은 규칙(shared `buildPathLock`)으로 짓는다.
import { buildPathLock } from '@vibisual/shared';
import { requestNotify, requestQuiet } from '../utils/apiRequest.js';
import { structuralShare } from './structuralShare.js';
import { createLayoutBoundsState } from './layoutBoundsState.js';
import { batchedNotify } from './batchedNotify.js';
export { type AgentSessionInputAttachment, type AgentSessionInputDraft, MISSING_ATTACHMENT_ERROR, agentSessionInputKey } from './graph/sessionInputs.js';
export { type ImageLightboxAttachment, type ImageLightboxWorkspaceFile, type ImageLightboxOrigin, type ImageLightboxState, workspaceImageFileKey } from './graph/imageLightbox.js';
import { IDE_TEXT_ZOOM_KEY, IDE_VOICE_DENOISE_KEY, IDE_VOICE_RESPACE_KEY, IDE_PASTE_COMPACT_KEY, clampIdeTextZoom } from './graph/storage.js';
export {
  type IDEViewType,
  migrateIDEViewType,
  type IDEEditorFile,
  type EditorFollowSignal,
  type EditorLineReveal,
  type EditorFollowMark,
  type EditorFollowPending,
  type IDEWindowLayoutKind,
  type IDEEditorRoomGrowth,
  type IDEEditorRoomMemo,
  settleDockGrowth,
  type IDEOverlayState,
  DEFAULT_IDE_OVERLAY,
  type IDESplitState,
  isIDESplitMenuSameTab,
} from './graph/ideOverlayState.js';
export {
  resolvePaneKey,
  selectIDEOverlay,
  selectIDEPane,
  selectPaneProjectName,
  selectPaneProjectPath,
  selectPaneOrchestraSummary,
  selectPaneConfigTrimSummary,
  selectProjectIDEPanes,
  selectProjectIDEPaneKeys,
  selectRenderedIDEPanes,
  selectRenderedIDEPaneKeys,
  selectIDEPaneRenderOrderKeys,
  selectOrphanIDEPanes,
  selectVisibleDockedPanes,
  selectIDEActiveSessionForAgent,
  selectDockSignature,
  selectDockSideOccupied,
  idePaneKeySeq,
  selectDockSlotPanes,
  selectDockSlotFrontKey,
  selectDockSlotSignature,
} from './graph/idePaneSelectors.js';
export { type IDEBookmark, type BookmarkStore, type BookmarkScope, countProjectBookmarks, selectProjectBookmarks, type BookmarkScrollTarget } from './graph/bookmarks.js';
export {
  selectEffectiveProject,
  selectCanvasAgentBubbles,
  CLOSING_TAB_GRACE_MS,
  pruneClosingProjects,
  isStoreChannelSelection,
  selectSpecStaleTitle,
  selectActivePluginProjectPath,
  selectActiveAutoGoalSummary,
  selectActivePluginFacts,
} from './graph/projectSelectors.js';
import { API_BASE } from './graph/storeRequests.js';
import type { GraphState } from './graph/graphState.js';
import { createSessionAckSlice } from './graph/sessionAcks.js';
import { createCommandSlice } from './graph/commands.js';
import { createCanvasObjectSlice } from './graph/canvasObjects.js';
import { createBreakpointSlice } from './graph/breakpoints.js';
import { createSnapshotScopeSlice } from './graph/snapshotScope.js';
import { createAppBubbleSlice } from './graph/appBubbles.js';
import { createAgentLinksSlice } from './graph/agentLinks.js';
import { createCaptureBubbleSlice } from './graph/captureBubbles.js';
import { createPlayBubbleSlice } from './graph/playBubbles.js';
import { createSpecBoardSlice } from './graph/specBoard.js';
import { createLabRunSlice } from './graph/labRuns.js';
import { createProjectLedgerSlice } from './graph/projectLedgers.js';
import { createShelfBubbleSlice } from './graph/shelfBubbles.js';
import { createAgentInputSlice } from './graph/agentInputs.js';
import { createContiBoardSlice } from './graph/contiBoard.js';
import { createProjectSnapshotSlice } from './graph/projectSnapshot.js';
import { createProjectNavigationSlice } from './graph/projectNavigation.js';
import { createTabSlice } from './graph/tabs.js';
import { createWindowPrefSlice } from './graph/windowPrefs.js';
import { createAgentCreationSlice } from './graph/agentCreation.js';
import { createAgentStreamSlice } from './graph/agentStreams.js';
import { createIDEWindowSlice } from './graph/ideWindows.js';
import { createIDEWindowLayoutSlice } from './graph/ideWindowLayout.js';
import { createIDEEditorFileSlice } from './graph/ideEditorFiles.js';
import { createIDESplitSlice } from './graph/ideSplits.js';
import { createIDEBookmarkSlice } from './graph/ideBookmarkActions.js';
import { createIDESidebarSlice } from './graph/ideSidebarState.js';
import { createGoalStageSlice } from './graph/goalStage.js';
import { createClaudeSetupSlice } from './graph/claudeSetup.js';
import { createCodexSetupSlice } from './graph/codexSetup.js';
import { createOnboardingSlice } from './graph/onboarding.js';
import { createVerificationSlice } from './graph/verification.js';
import { createSessionGoalSlice } from './graph/sessionGoals.js';
import { createAppThemeSlice } from './graph/appThemes.js';
import { createPromptSlice } from './graph/prompts.js';
export type { TaskEdgeOptions, IframeTab, InteriorView } from './graph/graphState.js';

export const useGraphStore = create<GraphState>(batchedNotify<GraphState>((set, get, api) => ({
  projects: {},
  stubProjects: {},
  closingProjectPaths: {},
  hydratingProjects: {},
  _wsSend: null,
  _registerWsSend: (fn) => set({ _wsSend: fn }),
  agents: [],
  topFolders: [],
  children: {},
  canvasVisibleNodeIds: {},
  edges: [],
  innerEdges: {},
  satellites: {},
  satellitePositions: {},
  nodeMap: {},
  bundlePageNodes: {},
  bashHistory: {},
  runningServers: {},
  agentEvents: {},
  agentProjects: {},
  nodeProjects: {},
  fileEdits: {},
  domainEntries: {},
  queuedCommands: {},
  completedCommands: {},
  subAgents: {},
  ...createSessionAckSlice(set, get),
  pipelineChildren: {},
  pipelines: {},
  agentConfigs: {},
  taskEdges: {},
  worktreeProjects: {},
  gitDirty: {},
  gitRefreshing: {},
  setGitRefreshing: (projectName, refreshing) =>
    set((state) => {
      const next = { ...state.gitRefreshing };
      if (refreshing) next[projectName] = true;
      else delete next[projectName];
      return { gitRefreshing: next };
    }),
  attachmentPreviews: {},
  registerAttachmentPreview: (basename, blobUrl) =>
    set((state) => {
      // 동일 basename 에 이전 URL 이 있으면 revoke (재등록 케이스 — 일반적으론 없음).
      const prior = state.attachmentPreviews[basename];
      if (prior && prior !== blobUrl) URL.revokeObjectURL(prior);
      return { attachmentPreviews: { ...state.attachmentPreviews, [basename]: blobUrl } };
    }),
  fileSizeRange: { min: 0, max: 0 },
  heatmapMode: false,
  toggleHeatmapMode: () => set((state) => ({ heatmapMode: !state.heatmapMode })),
  heatAxis: 'read',
  setHeatAxis: (axis) => set((state) => (state.heatAxis === axis ? {} : { heatAxis: axis })),
  heatCurve: DEFAULT_HEAT_CURVE,
  setHeatCurve: (curve) => set((state) => (state.heatCurve === curve ? {} : { heatCurve: curve })),
  // §5.4 #33 (I) 정리 기준 — 히트맵 표시 상태와 같은 칸(클라 전용 · 서버 전송 ❌ · 영속 ❌).
  tidyPanelOpen: false,
  toggleTidyPanel: () => set((state) => ({ tidyPanelOpen: !state.tidyPanelOpen })),
  dismissCanvasControls: () => set((state) => (
    state.heatmapMode || state.tidyPanelOpen ? { heatmapMode: false, tidyPanelOpen: false } : {}
  )),
  tidySort: DEFAULT_TIDY_SORT,
  setTidySort: (sort) => set((state) => (state.tidySort === sort ? {} : { tidySort: sort })),
  readCountRange: { max: 0 },
  writeCountRange: { max: 0 },
  readCountQuantiles: [],
  writeCountQuantiles: [],
  ...createCommandSlice(set, get),
  ...createCanvasObjectSlice(set, get),
  ...createBreakpointSlice(set, get),
  ...createSnapshotScopeSlice(set),

  connectionStatus: 'connecting',
  setConnectionStatus: (status) => set((s) => (s.connectionStatus === status ? {} : { connectionStatus: status })),
  ...createAppBubbleSlice(set, get),
  // §5.11 — 서버 권위 런타임 값이라 매 스냅샷 통째 교체(영속 X). 빈 맵도 정상값이다(마지막 집행 플러그인을 끈 뒤 옛 실측이 남으면 안 된다).
  // 신원이 같으면 그대로 둔다(모든 버블의 플러그인 컨텍스트 재계산 방지).
  applyPluginFacts: (facts) => set((s) => {
    const prev = s.pluginFacts;
    const sameKeys = Object.keys(prev).length === Object.keys(facts).length
      && Object.keys(facts).every((k) => prev[k] === facts[k]);
    return sameKeys ? {} : { pluginFacts: facts };
  }),
  ...createAgentLinksSlice(set, get),
  ...createCaptureBubbleSlice(set),
  ...createPlayBubbleSlice(set),
  ...createSpecBoardSlice(set),
  ...createLabRunSlice(set),
  ...createProjectLedgerSlice(set),
  ...createShelfBubbleSlice(set),

  activeProject: null,
  currentProject: null,
  currentFolderId: null,
  navStack: [],
  selectedNodeId: null,
  selectIntentId: null,
  selectedTaskEdgeId: null,
  selectedCommentBoxId: null,
  commentBoxes: [],
  selectedCaptureBubbleId: null,
  selectedAppBubbleId: null,
  contis: {},
  activeContiWork: {},
  pluginFacts: {},
  autoGoal: {},
  interiorView: null,
  guideCategory: null,
  optionsCategory: null,
  recentToolDurations: {},
  compactCounts: {},
  skillUsageCounts: {},
  autoAgentSummaries: {},
  autoAgentRuns: {},
  runningSubagentTasks: {},
  finishedSubagentTasks: {},
  agentReports: {},
  agentMemos: {},
  canvasMemos: {},
  agentQuestions: {},
  agentReviews: {},
  reviewRequests: [],
  agentLists: {},
  agentFeedbacks: {},
  sessionLoops: {},
  verificationRuns: {},
  verificationDemos: {},
  specReading: {},
  sessionGoals: {},
  visualKinds: {},
  goalActions: [],
  sessionMessages: [],
  modelRegistry: null,
  localLlm: null,
  voiceAsr: null,
  ...createAppThemeSlice(set, get),
  rateLimits: null,
  claudeUsage: null,
  claudeAuth: null,
  apiCredits: null,
  openaiCredits: null,
  diagnosticLog: [],
  ...createContiBoardSlice(set),
  ...createAgentInputSlice(set, get),
  agentPhase: 'waiting',
  activeAgentCount: 0,
  pendingFocus: false,
  focusNodeId: null,
  ...createProjectSnapshotSlice(set, get),
  ...createProjectNavigationSlice(set, get),
  ...createTabSlice(set, get),
  ...createWindowPrefSlice(set),
  appState: null,
  applyAppState: (appState) => set((s) => ({ appState: structuralShare(s.appState, appState ?? null) })),
  patchAppState: async (patch) => {
    // 서버가 broadcast snapshot 하므로 별도 로컬 set 불필요 — WS로 돌아옴
    await requestNotify(`${API_BASE}/api/app-state`, 'PATCH', patch);
  },
  reorderProjectTabs: async (order) => {
    // 실패하면 서버는 옛 순서 그대로다 — 탭 줄이 붙들기를 놓아 서버 순서로 돌아가고, 까닭은 알림이 말한다.
    return (await requestNotify(`${API_BASE}/api/projects/order`, 'PATCH', { order })).ok;
  },
  debugMode: false,
  toggleDebug: () => set((s) => ({ debugMode: !s.debugMode })),
  ...createLayoutBoundsState(set, get),
  pathLocks: {},
  // 자물쇠는 사람이 누를 때만 바뀐다 — 내용이 같으면 참조를 그대로 둬 버블이 브로드캐스트마다 깨지 않게.
  applyPathLocks: (map) => set((s) => ({ pathLocks: structuralShare(s.pathLocks, map ?? {}) })),
  updatePathLocks: (projectName, lock, unlock) => {
    if (!projectName || (lock.length === 0 && unlock.length === 0)) return;
    const platform = clientPathPlatform();
    const now = Date.now();
    set((s) => {
      const unlockIds = new Set(unlock);
      const next = (s.pathLocks[projectName] ?? []).filter((l) => !unlockIds.has(l.id));
      const have = new Set(next.map((l) => l.id));
      for (const target of lock) {
        const built = buildPathLock(target, platform, now);
        if (!built || have.has(built.id)) continue;
        have.add(built.id);
        next.push(built);
      }
      return { pathLocks: { ...s.pathLocks, [projectName]: next } };
    });
    // 서버가 정본 — 실패하면 다음 스냅샷이 자물쇠를 실제 상태로 되돌린다.
    void requestNotify(`${API_BASE}/api/path-locks`, 'POST', { projectName, lock, unlock });
  },

  requestFocus: () => set({ pendingFocus: true }),
  clearFocus: () => set({ pendingFocus: false }),
  focusOnNode: (id) => set({ focusNodeId: id }),
  clearFocusNode: () => set({ focusNodeId: null }),
  ...createAgentCreationSlice(set, get),
  // ─── §5.10 (J) — 휴지통 내부 뷰 ───
  enterInterior: (view) => {
    set({ interiorView: view, selectedNodeId: null, selectIntentId: null });
  },
  // §5.1 #2-3 — 프로젝트 폴더 안에서 들어간 묶음은 나오면 그 폴더 안으로 돌아간다.
  exitInterior: () => set((state) => ({
    interiorView: state.interiorView?.kind === 'bundle' ? state.interiorView.parent ?? null : null,
    selectedNodeId: null,
    selectIntentId: null,
  })),
  openGuide: (category) => set({ guideCategory: category ?? 'start' }),
  closeGuide: () => set({ guideCategory: null }),
  openOptions: (category) => set({ optionsCategory: category ?? 'agent' }),
  closeOptions: () => set({ optionsCategory: null }),
  ...createAgentStreamSlice(set),
  ...createIDEWindowSlice(set, get),
  ...createIDEWindowLayoutSlice(set),
  ...createIDEEditorFileSlice(set, get),
  ...createIDESplitSlice(set, get),
  ...createIDEBookmarkSlice(set, get),
  ...createIDESidebarSlice(set),
  ...createGoalStageSlice(set),
  ...createClaudeSetupSlice(set, get),
  ...createCodexSetupSlice(set, get, api),
  ...createOnboardingSlice(set, get),
  applySkillUsageCounts: (counts) => set((s) => ({ skillUsageCounts: structuralShare(s.skillUsageCounts, counts ?? {}) })),
  applyAutoAgentSummaries: (summaries) => set((s) => ({ autoAgentSummaries: structuralShare(s.autoAgentSummaries, summaries ?? {}) })),
  applyAutoAgentRuns: (runs) => set((s) => ({ autoAgentRuns: structuralShare(s.autoAgentRuns, runs ?? {}) })),
  // §5.5 #17-9 — 서버가 매 스냅샷에 전량을 싣는다. 비면(다 끝남) 빈 맵 — 활동바 아이콘/배지가 사라지고 열린 패널은 컴포넌트 가드가 닫는다.
  applyRunningSubagentTasks: (tasks) => set((s) => ({
    runningSubagentTasks: structuralShare(s.runningSubagentTasks, tasks ?? {}),
  })),
  // §5.5 #17-9 ⑦(b) — 도는 것과 같은 규약(서버가 매 스냅샷에 전량). 빈 스냅샷이 반복될 때만 no-op.
  applyFinishedSubagentTasks: (tasks) => set((s) => ({
    finishedSubagentTasks: structuralShare(s.finishedSubagentTasks, tasks ?? {}),
  })),
  applyAgentReports: (reports) => set((s) => ({ agentReports: structuralShare(s.agentReports, reports ?? {}) })),
  // §5.5 #17-36 — **구조적 공유를 태운다**(갈아끼우면 스냅샷마다 `agentMemos[agentId]` 가 새 배열이라 메모 화면이 초당 수십 번 리렌더).
  applyCanvasMemos: (memos) => set((s) => ({ canvasMemos: structuralShare(s.canvasMemos, memos ?? {}) })),
  applyAgentMemos: (memos) => set((s) => ({ agentMemos: structuralShare(s.agentMemos, memos ?? {}) })),
  // §5.23 — `applyAgentMemos` 와 같은 이유로 **구조적 공유를 태운다.** 그냥 갈아끼우면
  //   내용이 한 글자도 안 바뀐 스냅샷마다 `domainEntries[nodeId]` 가 새 배열이 되어
  //   도메인 패널을 열어 둔 화면이 초당 수십 번 리렌더된다.
  applyDomainEntries: (entries) => set((s) => ({ domainEntries: structuralShare(s.domainEntries, entries ?? {}) })),
  applyAgentQuestions: (questions) => set((s) => ({ agentQuestions: structuralShare(s.agentQuestions, questions ?? {}) })),
  applyAgentReviews: (reviews) => set((s) => ({ agentReviews: structuralShare(s.agentReviews, reviews ?? {}) })),
  applyReviewRequests: (list) => set((s) => ({ reviewRequests: structuralShare(s.reviewRequests, list ?? []) })),
  applyAgentLists: (lists) => set((s) => ({ agentLists: structuralShare(s.agentLists, lists ?? {}) })),
  applyAgentFeedbacks: (feedbacks) => set((s) => ({ agentFeedbacks: structuralShare(s.agentFeedbacks, feedbacks ?? {}) })),
  // §5.5 #17-11 — 서버가 매 스냅샷에 전량을 싣는다(삭제도 곧 사라짐으로 반영).
  applySessionLoops: (loops) => set((s) => ({ sessionLoops: structuralShare(s.sessionLoops, loops ?? {}) })),
  // §5.5 #17-35 — 검증 이력도 서버가 매 스냅샷에 전량을 싣는다(삭제도 곧 사라짐으로 반영).
  applyVerificationRuns: (runs) => set((s) => ({ verificationRuns: structuralShare(s.verificationRuns, runs ?? {}) })),
  applyVerificationDemos: (demos) => set((s) => ({ verificationDemos: structuralShare(s.verificationDemos, demos ?? {}) })),
  // §5.11 정독 게이트 — 원장은 서버에만 있고 스냅샷이 전량(또는 증분)을 싣는다. 세션이 끝나 원장이
  //   사라지면 여기서도 곧 사라진다 — 죽은 세션의 숫자를 화면에 남기지 않는 것이 규약이다.
  applySpecReading: (reading) => set((s) => ({ specReading: structuralShare(s.specReading, reading ?? {}) })),
  ...createVerificationSlice(set, get),
  ...createSessionGoalSlice(set, get),
  applyDiagnosticLog: (log) => {
    const arr = log ?? [];
    // 서버가 이미 ring buffer 로 trim 하지만, 클라에서도 동일 상한을 방어적으로 적용.
    const trimmed = arr.length > DIAGNOSTIC_LOG_MAX ? arr.slice(arr.length - DIAGNOSTIC_LOG_MAX) : arr;
    set((st) => ({ diagnosticLog: structuralShare(st.diagnosticLog, trimmed) }));
  },
  applyModelRegistry: (reg) => set((s) => ({ modelRegistry: structuralShare(s.modelRegistry, reg ?? null) })),
  refreshModelRegistry: async (pressed = false) => {
    // 모델 칸이 열릴 때 저절로 묻는 것은 조용히 — 못 물어도 마지막 목록과 그 확인 시각이 그대로 보인다.
    const got = await (pressed ? requestNotify : requestQuiet)<{ registry?: ModelRegistry } | undefined>(`${API_BASE}/api/models/refresh`, 'POST');
    if (got.ok && got.data?.registry && Array.isArray(got.data.registry.entries)) get().applyModelRegistry(got.data.registry);
  },
  applyLocalLlm: (state) => set((s) => ({ localLlm: structuralShare(s.localLlm, state ?? null) })),
  applyLocalEngineProgress: (p) => {
    const cur = get().localLlm;
    if (!cur) return;
    set({ localLlm: { ...cur, engine: { ...cur.engine, progress: p } } });
  },
  applyLocalModelProgress: (p) => {
    const cur = get().localLlm;
    if (!cur) return;
    const rest = cur.downloads.filter((d) => d.downloadId !== p.downloadId);
    set({ localLlm: { ...cur, downloads: [...rest, p] } });
  },
  applyVoiceAsrState: (state) => set((s) => ({ voiceAsr: structuralShare(s.voiceAsr, state) })),
  applyVoiceAsrProgress: (p) => {
    const cur = get().voiceAsr;
    // 아직 상태를 안 받아 온 창에도 막대는 서야 한다 — 없으면 최소 골격을 세워 얹는다.
    const base: VoiceAsrState = cur ?? {
      engineInstalled: false,
      modelInstalled: false,
      ready: false,
      diskBytes: 0,
    };
    // 설치가 끝나면 그 자리에서 `ready` 로 올린다 — 창이 REST 왕복을 한 번 더 기다리지 않고
    // 곧바로 물러나 받아쓰기를 시작할 수 있다(#17-38 ⑬ "끝나는 순간 듣기 시작한다").
    const ready = p.stage === 'ready' ? true : base.ready;
    set({
      voiceAsr: {
        ...base,
        ready,
        engineInstalled: ready ? true : base.engineInstalled,
        modelInstalled: ready ? true : base.modelInstalled,
        install: p,
      },
    });
  },
  ...createPromptSlice(set, get),

  // §5.7 #23-1 — Claude Code 업데이트
  claudeInstallProgress: null,

  setClaudeInstallProgress: (p) => set({ claudeInstallProgress: p }),

  installClaudeVersion: async () => {
    const sent = await requestNotify<{ progress?: import('@vibisual/shared').ClaudeInstallProgress } | undefined>(`${API_BASE}/api/claude-version/install`, 'POST');
    if (sent.ok && sent.data?.progress) set({ claudeInstallProgress: sent.data.progress });
  },

})));

// IDE 텍스트 줌 다중 창 동기화 — 별창/메인이 각자 렌더러(독립 store)라, 한 창에서 Ctrl+휠로 바꾼 배율을
//   다른 창도 즉시 따라오도록 localStorage `storage` 이벤트로 반영(다른 탭/창에서의 변경만 발화).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== IDE_TEXT_ZOOM_KEY) return;
    let z = 1;
    try { z = e.newValue ? (JSON.parse(e.newValue) as number) : 1; } catch { z = 1; }
    useGraphStore.setState({ ideTextZoom: clampIdeTextZoom(z) });
  });
}

// §5.5 #17-38 ⑰⑱ · #17 붙여넣기 자동 압축 — 입력 스위치도 창 사이를 따라간다(별창·메인은 독립 store 라 없으면 한 창에서 끈 것이 다른 창에선 켜져 있다).
if (typeof window !== 'undefined') {
  window.addEventListener('storage', (e) => {
    if (e.key !== IDE_VOICE_DENOISE_KEY && e.key !== IDE_VOICE_RESPACE_KEY && e.key !== IDE_PASTE_COMPACT_KEY) return;
    // 지운 경우(`newValue === null`)는 기본값으로 돌아간다 — 셋 다 **기본 켜짐**이다.
    let on = true;
    try { on = e.newValue === null ? true : (JSON.parse(e.newValue) as boolean) !== false; } catch { on = true; }
    useGraphStore.setState(
      e.key === IDE_VOICE_DENOISE_KEY ? { ideVoiceDenoise: on }
        : e.key === IDE_VOICE_RESPACE_KEY ? { ideVoiceRespace: on } : { idePasteCompact: on },
    );
  });
}
