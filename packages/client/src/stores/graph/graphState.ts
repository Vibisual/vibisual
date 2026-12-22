/** 그래프 스토어가 갖는 값과 동작의 전체 모양. */
import type { StoreApi } from 'zustand';
import type {
  BubbleData,
  ActivityEdge,
  BashEntry,
  ServerEntry,
  AgentEvent,
  FileEdit,
  WebEntry,
  AgentPhase,
  ProjectInfo,
  QueuedCommand,
  SubAgent,
  RunningSubagentTask,
  FinishedSubagentTask,
  ServerKind,
  PipelineState,
  AgentConfig,
  TaskEdge,
  TaskEdgeKind,
  TaskEdgeMessageFormat,
  TaskEdgeReturnFormat,
  TaskEdgePriority,
  TaskEdgeCritiqueTiming,
  TaskEdgeCritiqueAuthority,
  TaskEdgeCommandMode,
  ProjectMetaSnapshot,
  AppState,
  AppStatePatch,
  CommentBox,
  Conti,
  ActiveContiWork,
  ToolDurationEntry,
  CompactCount,
  RateLimitInfo,
  ClaudeUsageInfo,
  ApiCreditState,
  ClaudeAuthStatus,
  DiagnosticEntry,
  AutoAgentSummary,
  AutoAgentRun,
  ModelRegistry,
  LocalLlmState,
  LocalEngineProgress,
  LocalModelDownloadProgress,
  AgentReport,
  AgentQuestions,
  AgentReview,
  ReviewRequest,
  AgentList,
  AgentFeedback,
  AutoGoalSummary,
  PluginFactMap,
  VerificationRun,
  VerificationDemo,
  SpecReadingState,
  SessionLoop,
  SessionGoal,
  VisualKindCard,
  GoalActionCard,
  SessionMessageLink,
  VoiceAsrState,
  VoiceAsrInstallProgress,
} from '@vibisual/shared';
import type { SessionMemo, ToolAxis, HeatCurve, TidySort } from '@vibisual/shared';
import type { FileFaceKind } from '@vibisual/shared';
import type { PathLock, PathLockTarget } from '@vibisual/shared';
import { type LayoutBoundsState } from '../layoutBoundsState.js';
import type { SessionAckSlice } from './sessionAcks.js';
import type { CommandSlice } from './commands.js';
import type { CanvasObjectSlice } from './canvasObjects.js';
import type { BreakpointSlice } from './breakpoints.js';
import type { SnapshotScopeSlice } from './snapshotScope.js';
import type { AppBubbleSlice } from './appBubbles.js';
import type { AgentLinksSlice } from './agentLinks.js';
import type { CaptureBubbleSlice } from './captureBubbles.js';
import type { PlayBubbleSlice } from './playBubbles.js';
import type { SpecBoardSlice } from './specBoard.js';
import type { LabRunSlice } from './labRuns.js';
import type { ProjectLedgerSlice } from './projectLedgers.js';
import type { ShelfBubbleSlice } from './shelfBubbles.js';
import type { AgentInputSlice } from './agentInputs.js';
import type { ContiBoardSlice } from './contiBoard.js';
import type { ProjectSnapshotSlice } from './projectSnapshot.js';
import type { ProjectNavigationSlice } from './projectNavigation.js';
import type { TabSlice } from './tabs.js';
import type { WindowPrefSlice } from './windowPrefs.js';
import type { AgentCreationSlice } from './agentCreation.js';
import type { AgentStreamSlice } from './agentStreams.js';
import type { IDEWindowSlice } from './ideWindows.js';
import type { IDEWindowLayoutSlice } from './ideWindowLayout.js';
import type { IDEEditorFileSlice } from './ideEditorFiles.js';
import type { IDESplitSlice } from './ideSplits.js';
import type { IDEBookmarkSlice } from './ideBookmarkActions.js';
import type { IDESidebarSlice } from './ideSidebarState.js';
import type { GoalStageSlice } from './goalStage.js';
import type { ClaudeSetupSlice } from './claudeSetup.js';
import type { CodexSetupSlice } from './codexSetup.js';
import type { OnboardingSlice } from './onboarding.js';
import type { VerificationSlice } from './verification.js';
import type { SessionGoalSlice } from './sessionGoals.js';
import type { AppThemeSlice } from './appThemes.js';
import type { PromptSlice } from './prompts.js';

export interface TaskEdgeOptions {
  kind?: TaskEdgeKind;
  messageFormat?: TaskEdgeMessageFormat;
  /** 자유 형식 스키마 본문. messageFormat='schema' 일 때 source 가 발신할 양식. */
  messageSchema?: string;
  returnFormat?: TaskEdgeReturnFormat;
  timeoutMs?: number;
  retryCount?: number;
  cacheEnabled?: boolean;
  priority?: TaskEdgePriority;
  delegationPolicy?: 'strict' | 'auto';
  critiqueTiming?: TaskEdgeCritiqueTiming;
  critiqueAuthority?: TaskEdgeCritiqueAuthority;
  maxReworkCount?: number;
  /** Command 위임 형태 (kind='command' 일 때만 의미). */
  commandMode?: TaskEdgeCommandMode;
}

/** iframe 탭 정보 */
export interface IframeTab {
  id: string;
  url: string;
  label: string;
  serverKind: ServerKind;
  /**
   * 이 탭을 연 프로젝트의 절대경로(§7.11 / §3.5). 탭 목록은 공유되고 스냅샷은 구독 프로젝트만 실어, 불러오기 전에 이 기준으로
   * 소속을 묻는다(`/api/iframe-tab-check`). 없으면 위성 id 로만 찾는다.
   */
  projectPath?: string;
}

// AgentPhase는 @vibisual/shared에서 import (서버가 계산)
// QueuedCommand는 @vibisual/shared에서 import (서버가 관리)

/**
 * §5.10 · §5.1 #2-1 (B) — 내부 뷰(폴더 계층과 독립 · 영속 ❌): 휴지통, 묶음 안. 묶음은 들어온 순간의 구성을 쥔다(판정이 바뀌어도 그대로).
 * 같은 폴더 묶음은 `folderId` 를 화면 범위로 선언해 위성 상한으로 빠졌던 같은 종류 파일까지 세운다.
 */
export type InteriorView =
  | { readonly kind: 'trash' }
  /** §5.1 #2-3 — 프로젝트 폴더 안(메인의 루트 파일 전부). 서버 폴더가 아니라 폴더 스코프를 선언하지 않는다. */
  | { readonly kind: 'projectFolder'; readonly label: string }
  | {
      readonly kind: 'bundle';
      /** 들어온 묶음 버블의 노드 id — 화면 위치 기억을 묶음마다 가르는 열쇠. */
      readonly bundleId: string;
      /** 묶음 이름(경로 표시). */
      readonly label: string;
      /** 구성 파일 노드 id(상한 `BUNDLE_BUBBLE.interiorMax` — 최근 것부터). 범위가 도착하기 전에도 이것으로 먼저 선다. */
      readonly memberIds: readonly string[];
      readonly sessionId?: string;
      readonly totalCount?: number;
      readonly source?: 'folder' | 'sequence' | 'dedicated';
      /** 구성 파일이 든 폴더의 노드 id — 같은 폴더 묶음만. 있으면 이 폴더를 범위로 선언하고 그 `children` 에서 같은 종류를 더 세운다. */
      readonly folderId?: string;
      /** 세션 지도에만 있는 폴더의 정확한 조회 경로. 프로젝트 범위는 별도로 유지한다. */
      readonly folderAbsolutePath?: string;
      /** 묶음의 종류 — 그 폴더의 `children` 에서 이 종류만 고른다. */
      readonly fileKind?: FileFaceKind;
      /** §5.1 #2-3 — 프로젝트 폴더 안에서 들어왔으면 그 화면. `← Back` 은 여기로 돌아간다. */
      readonly parent?: { readonly kind: 'projectFolder'; readonly label: string };
    };

export interface GraphState extends LayoutBoundsState,
  SessionAckSlice, CommandSlice, CanvasObjectSlice, BreakpointSlice, SnapshotScopeSlice, AppBubbleSlice, AgentLinksSlice, CaptureBubbleSlice, PlayBubbleSlice, SpecBoardSlice, LabRunSlice, ProjectLedgerSlice, ShelfBubbleSlice, AgentInputSlice, ContiBoardSlice, ProjectSnapshotSlice, ProjectNavigationSlice, TabSlice, WindowPrefSlice, AgentCreationSlice, AgentStreamSlice, IDEWindowSlice, IDEWindowLayoutSlice, IDEEditorFileSlice, IDESplitSlice, IDEBookmarkSlice, IDESidebarSlice, GoalStageSlice, ClaudeSetupSlice, CodexSetupSlice, OnboardingSlice, VerificationSlice, SessionGoalSlice, AppThemeSlice, PromptSlice {
  /** 등록된 프로젝트 (projectName → ProjectInfo). 전역 접근용 */
  projects: Record<string, ProjectInfo>;
  /** stub 상태 프로젝트 메타 (projectName → ProjectMetaSnapshot). hydrate 완료 시 projects로 이동 */
  stubProjects: Record<string, ProjectMetaSnapshot>;
  /** hydrate 요청 중인 프로젝트 이름 집합 — 응답 전 pending 표시용 */
  hydratingProjects: Record<string, true>;
  agents: BubbleData[];
  topFolders: BubbleData[];
  children: Record<string, BubbleData[]>;
  /** 캔버스가 실제로 최상위로 그리는 노드 id(BubbleMap.filteredFolders 결과, 영속 X). RootFileList "Visible" 판정은 topFolders 가 아니라 이것으로. */
  canvasVisibleNodeIds: Record<string, true>;
  edges: ActivityEdge[];
  innerEdges: Record<string, ActivityEdge[]>;
  /** 폴더별 위성 파일 (folder ID → 최근 작업 파일들) */
  satellites: Record<string, BubbleData[]>;
  /** 위성 버블 저장 위치 (sat-{nodeId} → {x, y}) — 서버 동기화 */
  satellitePositions: Record<string, { x: number; y: number }>;
  /** 전체 버블 O(1) 조회 (bubble ID → BubbleData) */
  nodeMap: Record<string, BubbleData>;
  /** 서버에서 받은 현재 묶음 페이지. 화면을 벗어나면 비운다. */
  bundlePageNodes: Record<string, BubbleData>;
  /** Bash 버블별 명령 히스토리 (bash bubble ID → 최신순 엔트리) */
  bashHistory: Record<string, BashEntry[]>;
  /** Bash 버블별 서버 목록 (bash bubble ID → 서버) */
  runningServers: Record<string, ServerEntry[]>;
  /** 에이전트별 활동 기록 (agent ID → 이벤트[]) */
  agentEvents: Record<string, AgentEvent[]>;
  /** 에이전트 → 프로젝트 이름 (agent ID → project basename) */
  agentProjects: Record<string, string>;
  /** 노드 → 프로젝트 이름 (node ID → project basename) */
  nodeProjects: Record<string, string>;
  /** 파일별 수정 기록 (file node ID → 최신순 FileEdit[]) */
  fileEdits: Record<string, FileEdit[]>;
  /** §5.23 — 도메인 버블별 웹 이력 (domain node ID → 최신순 WebEntry[]) */
  domainEntries: Record<string, WebEntry[]>;
  /** 에이전트별 명령 대기열 (agent ID → queued/executing만) */
  queuedCommands: Record<string, QueuedCommand[]>;
  /** 에이전트별 완료/에러 명령 아카이브 (agent ID → completed/error, Results 표시용) */
  completedCommands: Record<string, QueuedCommand[]>;
  /** 에이전트별 subagent 목록 (agent ID → SubAgent[]) */
  subAgents: Record<string, SubAgent[]>;
  /** 파이프라인 부모 ID → 자식 에이전트 버블 목록 */
  pipelineChildren: Record<string, BubbleData[]>;
  /** 파이프라인 부모 ID → 파이프라인 상태 */
  pipelines: Record<string, PipelineState>;
  /** 에이전트별 설정 (agent ID → AgentConfig) */
  agentConfigs: Record<string, AgentConfig>;
  /** 에이전트 간 작업 흐름 엣지 (TaskEdge ID → TaskEdge) */
  taskEdges: Record<string, TaskEdge>;
  /** worktree 버블 ID → worktree 프로젝트명. 드릴다운 시 에이전트 필터 전환. */
  worktreeProjects: Record<string, string>;
  /** 프로젝트 이름 → git dirty 여부 (§7.6). 서버 스냅샷 수신. root 버블 dirty dot 렌더용. */
  gitDirty: Record<string, boolean>;
  /** 프로젝트 이름 → git 상태 조회 진행 중 여부 (클라 로컬). root 버블 sweep 이펙트용. */
  gitRefreshing: Record<string, boolean>;
  setGitRefreshing: (projectName: string, refreshing: boolean) => void;
  /** paste 첨부 미리보기 blob URL(key = basename). TerminalInput 이 제출 때 등록, StreamStatusBar 가 조회, loadSnapshot 이 active 큐에 없는 것을 revoke. */
  attachmentPreviews: Record<string, string>;
  registerAttachmentPreview: (basename: string, blobUrl: string) => void;
  /** 현재 보이는 파일 버블들의 크기 범위 (상대 크기 계산용) */
  fileSizeRange: { min: number; max: number };
  /** §5.24 — 읽기 히트맵 on/off(클라 전용 · 영속 ❌). 같은 데이터를 어떻게 그릴지의 선택이라 §3.1 금지에 해당하지 않는다. */
  heatmapMode: boolean;
  toggleHeatmapMode: () => void;
  /** §5.24 — 칠하는 축(`'read'`·`'write'` 횟수). `heatmapMode` 와 같은 칸(다시 켜면 읽기). 범례 토글이 바꾼다. */
  heatAxis: ToolAxis;
  setHeatAxis: (axis: ToolAxis) => void;
  /** §5.24 — 횟수 → 램프 자리 곡선(`heatAxis` 와 같은 칸, 시작은 `DEFAULT_HEAT_CURVE`). 롱테일에서 선형은 극단값이 나머지를 첫 칸에 눌러 앉힌다(실측 97.8%). */
  heatCurve: HeatCurve;
  setHeatCurve: (curve: HeatCurve) => void;
  /** §5.4 #33 (I) — 정리 패널이 열려 있나(정리 버튼은 기준을 고르는 패널을 연다). `heatmapMode` 와 같은 칸(클라 전용 · 다시 켜면 닫힘). */
  tidyPanelOpen: boolean;
  toggleTidyPanel: () => void;
  /** 빈 캔버스 클릭 — 열린 패널을 닫고 히트맵도 꺼 평소 화면으로 돌린다. 축·곡선·정리 기준은 남는다(§5.24). */
  dismissCanvasControls: () => void;
  /** §5.4 #33 (I) — 마지막 정리 기준(기본 `status`, 클라 전용). 누르면 바로 정리가 돈다 — 적용 버튼 ❌(바로 다른 기준을 눌러 보게). */
  tidySort: TidySort;
  setTidySort: (sort: TidySort) => void;
  /** §5.24 — 히트 척도(바닥은 언제나 0 이라 최대만). 활성 프로젝트 히트 대상(`isHeatBubbleType`)의 최대 `readCount`. */
  readCountRange: { max: number };
  /** §5.24 — 쓰기 축 척도(최대 `writeCount`). 축마다 따로 잰다 — 한 자로 재면 흔한 세션에서 쓰기 지도가 통째로 차갑게 눌린다. */
  writeCountRange: { max: number };
  /** §5.24 — `quantile` 곡선의 읽기 축 분포 표본(오름차순). 서버가 실어 주면 그쪽이 권위, 없으면 클라가 잰다. */
  readCountQuantiles: number[];
  /** §5.24 — 위와 한 쌍인 **쓰기 축** 분포 표본. */
  writeCountQuantiles: number[];
  /** 현재 활성 프로젝트 탭 (null이면 첫 번째) */
  activeProject: string | null;
  /** 현재 활성 프로젝트의 ProjectInfo (activeProject 기반 파생) */
  currentProject: ProjectInfo | null;
  currentFolderId: string | null;
  navStack: string[];
  selectedNodeId: string | null;
  /** 선택 하이라이트(태양 링) 전용 — DetailPanel(selectedNodeId, 더블클릭 지연) 과 분리.
   *  클릭 확정 즉시 set → 이전 선택 링이 지연 없이 바로 페이드아웃. */
  selectIntentId: string | null;
  /** 선택된 Task Edge ID — 엣지 중앙 아이콘 싱글 클릭 시 set. 노드 선택과 배타. */
  selectedTaskEdgeId: string | null;
  /** 선택된 Comment Box ID — DetailPanel 에서 색/텍스트 옵션 편집. 노드/Task Edge 선택과 배타. */
  selectedCommentBoxId: string | null;
  /** Comment Box 목록 (서버 스냅샷으로 채워짐). 메인 뷰에서 현재 프로젝트 필터로 렌더. */
  commentBoxes: CommentBox[];
  /** §5.3 #28 — 콘티 데이터 (contiId → Conti). 에이전트별 패널/보드 렌더. */
  contis: Record<string, Conti>;
  /** §5.3 #28 (L) — 콘티 인플라이트 작업 (agentId → ActiveContiWork). "Working…" 인디케이터용. */
  activeContiWork: Record<string, ActiveContiWork>;
  /** §4 — 에이전트(session)별 최근 도구 실행 시간 (최대 5건, 최신순). */
  recentToolDurations: Record<string, ToolDurationEntry[]>;
  /** §4 — 에이전트(session)별 컨텍스트 컴팩션 누적 카운트 + 마지막 시각. */
  compactCounts: Record<string, CompactCount>;
  /** §5.5 #17-4 — 프로젝트별 스킬 사용 카운트 (projectName → skillName → count). SkillsView 정렬·배지. */
  skillUsageCounts: Record<string, Record<string, number>>;
  /** §5.3 #10-2 — Auto Agent 가 spawn 한 군의 요약 메타 (autoAgentSessionId → summary). */
  autoAgentSummaries: Record<string, AutoAgentSummary>;
  /** §5.3 #10-3 — 검증 런 (autoAgentSessionId → AutoAgentRun[], 최신이 뒤). 서버 소유 완료 근거 — 클라는 표시만(판정 ❌). */
  autoAgentRuns: Record<string, AutoAgentRun[]>;
  /** §5.5 #17-9 — 지금 백단에서 도는 서브에이전트 (agentId → RunningSubagentTask[]). 서버 런타임 값 — 영속 ❌, 스냅샷마다 통째 교체. */
  runningSubagentTasks: Record<string, RunningSubagentTask[]>;
  /** §5.5 #17-9 ⑦(b) — 방금 끝난 서브에이전트 (agentId → FinishedSubagentTask[], 새 것이 앞).
   *  결과가 늦게 붙으므로 항목이 같아도 내용이 갱신된다. 같은 이유로 영속화 ❌. */
  finishedSubagentTasks: Record<string, FinishedSubagentTask[]>;
  /** §4 — 에이전트 작업 신고 (agentId → AgentReport[]). IDE 색 구분 카드. */
  agentReports: Record<string, AgentReport[]>;
  /** §5.5 #17-36 — 메인 탭 스티키 메모(agentId → SessionMemo[]). 세션 탭 메모는 `subAgents[].memos` 로 온다. 서버 SSOT — 가공 없이 그린다. */
  agentMemos: Record<string, SessionMemo[]>;
  canvasMemos: Record<string, SessionMemo[]>;
  /** §4 — 에이전트 질문 카드 (agentId → AgentQuestions[]). IDE 질문 카드. */
  agentQuestions: Record<string, AgentQuestions[]>;
  /** §4 — 에이전트 검수 요청 카드 (agentId → AgentReview[]). IDE 검수 카드. */
  agentReviews: Record<string, AgentReview[]>;
  /** §5.16 — 리뷰·승인 레인 목록(서버 스냅샷 전량). 검수 카드가 `reviewRequestId` 로 찾아 그린다. 판정·상태 전이는 서버(§3.1). */
  reviewRequests: ReviewRequest[];
  /** §4 — 에이전트 번호 목록 정렬 카드 (agentId → AgentList[]). IDE 정렬 카드. */
  agentLists: Record<string, AgentList[]>;
  /** §4 — 에이전트 피드백 (agentId → AgentFeedback[]). 좋아요/싫어요 → 규칙 되먹임. */
  agentFeedbacks: Record<string, AgentFeedback[]>;
  /** §5.5 #17-11 — 세션 반복 실행(루프) 설정 (subAgentId → SessionLoop). 서버 SSOT, 클라는 표시·전송만. */
  sessionLoops: Record<string, SessionLoop>;
  /** §5.5 #17-35 — 검증 실행 이력(subAgentId → VerificationRun[], 최신 우선). 서버가 매번 전량을 싣는다 — 클라는 판정·정리 ❌(§3.1). */
  verificationRuns: Record<string, VerificationRun[]>;
  /** §5.5 #17-35 ⑨ — 시연 목록(최신 우선, 검증 이력과 같은 규약). 영상은 없다(⑨-2) — 단계 문장·프레임 경로뿐, 클립 Blob 은 `capturePlaytest`. */
  verificationDemos: Record<string, VerificationDemo[]>;
  /** §5.11 정독 게이트 — 세션별 정독 상태. 판정은 전부 서버가 낸다 — 여기서 다시 재면 화면이 프롬프트·게이트와 다른 답을 말한다. */
  specReading: Record<string, SpecReadingState>;
  /** §5.5 #17-17 — 세션 목표 (subAgentId → SessionGoal). 서버 SSOT, 클라는 표시·전송만. */
  sessionGoals: Record<string, SessionGoal>;
  /** §5.5 #17-17 ⑪(a) — 단계 지도가 쓰는 종류 카드(key → 카드). 프로젝트 한 벌. */
  visualKinds: Record<string, VisualKindCard>;
  /** §5.5 #17-17 ⑫(a) — 무대 팔레트의 배운 행동(`useCount` 내림차순, 고정이 맨 앞). 서버가 센 것에서 파생 — 클라는 그리고 끌기만. */
  goalActions: GoalActionCard[];
  /** §5.1 #3-4 (A) — 최근 세션 간 메시지(서버가 `live` 를 찍는다 — 클라는 시계를 보지 않는다). */
  sessionMessages: SessionMessageLink[];
  /** §4 — 동적 모델 레지스트리 (서버 modelRegistryService 가 시드+/v1/models 머지 후 push). */
  modelRegistry: ModelRegistry | null;
  /** §5.19 — 로컬 LLM(엔진 설치 상태·받아 둔 모델·내려받기). 서버가 디스크를 읽어 싣는다. */
  localLlm: LocalLlmState | null;
  /** §5.5 #17-38 ⑫ — 오프라인 받아쓰기 설치 상태(서버가 디스크로 판정, §3.1). 화면에서 "있는 것 같다"를 계산하지 않는다. */
  voiceAsr: VoiceAsrState | null;
  applyVoiceAsrState: (state: VoiceAsrState | null) => void;
  /** 설치 진행 push — 스냅샷을 기다리면 650MB 짜리 막대가 뚝뚝 끊긴다(§5.19 와 같은 이유). */
  applyVoiceAsrProgress: (p: VoiceAsrInstallProgress) => void;
  /** §4 — Claude.ai 한도 사용률 (글로벌, 외부 statusline 푸시). */
  rateLimits: RateLimitInfo | null;
  /** §4 — Claude 앱 /usage 와 같은 원천(OAuth)의 사용량. 글로벌, 비영속. */
  claudeUsage: ClaudeUsageInfo | null;
  /** §4 — Claude 계정 로그인 상태(`claude auth status`, 글로벌·비영속). `loggedIn === false && !error` 일 때만 로그인 팝업(error = 판정 불가). */
  claudeAuth: ClaudeAuthStatus | null;
  /** §4 API 크레딧 — 설정·사용액·지금 경로(서버 판정). 키 본문은 안 온다(끝 4자리만). 바꾸는 손은 REST(`/api/api-credits/*`)뿐(§3.1). */
  apiCredits: ApiCreditState | null;
  /** §4 OpenAI 비즈니스 크레딧 — 코덱스 판의 같은 값. 바꾸는 손은 REST(`/api/openai-credits/*`)뿐. */
  openaiCredits: ApiCreditState | null;
  /** §4 — 진단 에러 로그 (글로벌 ring buffer, append 순). DebugPanel 에러 뷰어용. */
  diagnosticLog: DiagnosticEntry[];
  /** §5.9 선택된 캡처 버블 ID — 삭제/이동 대상. 노드/Task Edge/Comment Box 선택과 배타. */
  selectedCaptureBubbleId: string | null;
  /**
   * WebSocket 연결 상태. `useWebSocket` 이 소유하지만 **캔버스도 읽어야** "연결이 끊겨 비어
   * 있는 것"을 "불러오는 중"으로 잘못 말하지 않는다(헤더 인디케이터와 같은 값).
   */
  connectionStatus: 'connecting' | 'connected' | 'disconnected';
  setConnectionStatus: (status: 'connecting' | 'connected' | 'disconnected') => void;
  /** §5.13 선택된 앱 버블 ID — Delete 키의 대상. 노드/Task Edge/Comment Box/캡처 선택과 배타. */
  selectedAppBubbleId: string | null;

  agentPhase: AgentPhase;
  activeAgentCount: number;
  pendingFocus: boolean;
  /** 특정 버블로 공간 점프 요청 — BubbleMap이 setCenter 후 초기화 */
  focusNodeId: string | null;
  /** 서버 권위 탭 라이프사이클(openProjects / lastActive / default / pinned) — 프로젝트 Pin/Default 는 이것을 읽는다. iframe/subagent 것은 로컬 `tabPins`/`defaultSubAgents`. */
  appState: AppState | null;
  /** snapshot의 appState를 로컬 상태에 반영 */
  applyAppState: (state: AppState | undefined) => void;
  /** 서버에 PATCH /api/app-state 요청 (fire-and-forget — 성공 시 snapshot으로 갱신됨) */
  patchAppState: (patch: AppStatePatch) => Promise<void>;
  /** §5.4 #14-2 (C-1) — 프로젝트 탭 순서 저장(`PATCH /api/projects/order`, `order` = 보이는 순서의 경로). 답은 성공 여부 — 화면은 기다리지 않고 붙들기를 놓는 근거로만. */
  reorderProjectTabs: (order: readonly string[]) => Promise<boolean>;
  debugMode: boolean;
  toggleDebug: () => void;
  /** §5.3 #12-3 — 프로젝트별 자물쇠(표시명 키). 어느 버블이 잠겼나는 shared `findPathLockCover` 한 벌(집행과 같은 경로 규칙)로 판정한다. */
  pathLocks: Record<string, PathLock[]>;
  applyPathLocks: (map: Record<string, PathLock[]> | undefined) => void;
  /** `lock` = 대상, `unlock` = 자물쇠 id. 낙관 반영 후 fire-and-forget — 정본은 서버, 다음 스냅샷이 덮는다(통합 앱은 IPC 직결이라 응답을 안 기다린다). */
  updatePathLocks: (projectName: string, lock: PathLockTarget[], unlock: string[]) => void;

  // ─── §5.10 (J) — 커스텀 에이전트 휴지통 ───
  /** §5.11 — projectPath → pluginId → 집행 실측(런타임, 영속 X). 카드는 파일을 못 보므로 판단 근거를 실어 와 프롬프트와 같은 숫자를 말한다. */
  pluginFacts: Record<string, Record<string, PluginFactMap>>;
  /** §5.10 — projectName → 자동 목표 요약(서버 권위, 영속 X). 꺼진 프로젝트에는 키가 없다. */
  autoGoal: Record<string, AutoGoalSummary>;
  /** §5.10 · §5.1 #2-1 (B) — 내부 뷰(휴지통·묶음 안), currentFolderId/navStack 과 독립. null = 일반 캔버스. */
  interiorView: InteriorView | null;
  /** §5.10 — 가이드를 어느 화면에서든 여는 자리(값 = GuideWindow 카테고리 키, null = 닫힘). */
  guideCategory: string | null;
  /** §5.10 (O) — 옵션 창을 어느 화면에서든 여는 자리(값 = `OptionsWindow` 키, null = 닫힘). */
  optionsCategory: string | null;
  /** §5.10 — 가이드를 그 항목으로 연다(인자 없으면 첫 항목). */
  openGuide: (category?: string) => void;
  /** 가이드 닫기. */
  closeGuide: () => void;
  /** §5.10 (O) — 옵션 창을 그 카테고리로 연다(인자 없으면 첫 항목). */
  openOptions: (category?: string) => void;
  /** 옵션 창 닫기. */
  closeOptions: () => void;
  /** 내부 진입(휴지통 · 묶음 안) — 선택 초기화(카드 fetch 없음). */
  enterInterior: (view: InteriorView) => void;
  /** 내부 뷰 종료(캔버스 복귀). */
  exitInterior: () => void;
  /** §5.11 — 집행 실측 반영. `loadSnapshot` 위치 인자를 늘리지 마라 — 서른 개가 넘어 한 자리만 어긋나도 조용히 다른 값이 들어간다. */
  applyPluginFacts: (facts: Record<string, Record<string, PluginFactMap>>) => void;
  /**
   * §5.4 #14 — 닫는 중인 프로젝트 경로(정규화 키 → 세운 시각 ms). 탭바가 빼서 × 그 프레임에 사라진다. 서버에서 빠지거나 거절되면 해제하고,
   * 계속 실려 오면 유예 뒤 걷어 서버 truth 를 보인다(영영 안 보이는 탭 방지). 영속 ❌.
   */
  closingProjectPaths: Record<string, number>;
  /** WS send 함수 등록 — useWebSocket 훅에서 연결 후 호출 */
  _registerWsSend: (fn: (msg: import('@vibisual/shared').WSMessage) => void) => void;
  /** 내부 WS send 핸들러 */
  _wsSend: ((msg: import('@vibisual/shared').WSMessage) => void) | null;
  requestFocus: () => void;
  clearFocus: () => void;
  focusOnNode: (id: string) => void;
  clearFocusNode: () => void;
  /** §5.5 #17-4 — graph_snapshot 의 스킬 사용 카운트 반영. */
  applySkillUsageCounts: (counts: Record<string, Record<string, number>> | undefined) => void;
  /** §5.3 #10-2 — graph_snapshot 의 Auto Agent 요약 메타 반영. */
  applyAutoAgentSummaries: (summaries: Record<string, AutoAgentSummary> | undefined) => void;
  /** §5.3 #10-3 — graph_snapshot 의 검증 런 반영. */
  applyAutoAgentRuns: (runs: Record<string, AutoAgentRun[]> | undefined) => void;
  /** §5.5 #17-9 — graph_snapshot 의 "실행 중 서브에이전트" 반영. */
  applyRunningSubagentTasks: (tasks: Record<string, RunningSubagentTask[]> | undefined) => void;
  /** §5.5 #17-9 ⑦(b) — graph_snapshot 의 "방금 끝난 서브에이전트" 반영. */
  applyFinishedSubagentTasks: (tasks: Record<string, FinishedSubagentTask[]> | undefined) => void;
  /** §4 — graph_snapshot 의 에이전트 작업 신고 반영. */
  applyAgentReports: (reports: Record<string, AgentReport[]> | undefined) => void;
  /** §5.5 #17-36 — graph_snapshot 의 메인 탭 스티키 메모 반영. */
  applyAgentMemos: (memos: Record<string, SessionMemo[]> | undefined) => void;
  applyCanvasMemos: (memos: Record<string, SessionMemo[]> | undefined) => void;
  /** §5.23 — graph_snapshot 의 도메인 버블 웹 이력 반영. */
  applyDomainEntries: (entries: Record<string, WebEntry[]> | undefined) => void;
  /** §4 — graph_snapshot 의 에이전트 질문 카드 반영. */
  applyAgentQuestions: (questions: Record<string, AgentQuestions[]> | undefined) => void;
  /** §4 — graph_snapshot 의 에이전트 검수 요청 카드 반영. */
  applyAgentReviews: (reviews: Record<string, AgentReview[]> | undefined) => void;
  /** §5.16 — graph_snapshot 의 리뷰·승인 레인 반영(서버가 매 스냅샷에 전량을 싣는다). */
  applyReviewRequests: (list: ReviewRequest[] | undefined) => void;
  /** §4 — graph_snapshot 의 에이전트 번호 목록 정렬 카드 반영. */
  applyAgentLists: (lists: Record<string, AgentList[]> | undefined) => void;
  /** §4 — graph_snapshot 의 에이전트 피드백 반영. */
  applyAgentFeedbacks: (feedbacks: Record<string, AgentFeedback[]> | undefined) => void;
  /** §5.5 #17-11 — graph_snapshot 의 세션 루프 설정 반영. */
  applySessionLoops: (loops: Record<string, SessionLoop> | undefined) => void;
  /** §5.5 #17-35 — 스냅샷의 검증 이력을 통째로 받는다. */
  applyVerificationRuns: (runs: Record<string, VerificationRun[]> | undefined) => void;
  /** §5.5 #17-35 ⑨ — 스냅샷의 시연 목록을 그대로 받는다(전량 교체 — 삭제도 곧 사라짐으로 반영). */
  applyVerificationDemos: (demos: Record<string, VerificationDemo[]> | undefined) => void;
  /** §5.11 정독 게이트 — 스냅샷의 세션별 정독 상태를 그대로 받는다(검증 이력과 같은 규약). */
  applySpecReading: (reading: Record<string, SpecReadingState> | undefined) => void;
  /** §4 — graph_snapshot 의 진단 에러 로그 반영. */
  applyDiagnosticLog: (log: DiagnosticEntry[] | undefined) => void;
  /** §4 — graph_snapshot 또는 model_registry_updated 수신 시 레지스트리 반영. */
  applyModelRegistry: (reg: ModelRegistry | undefined) => void;
  /**
   * §4 (상태바 모델 칸 ③) — 모델 창을 열 때 **한 번 더 확인**한다(`POST /api/models/refresh`).
   * 서버가 실행본이 바뀌었으면 강도 등급을 다시 긁고, 키가 있으면 `/v1/models` 를 다시 받는다
   * (하한 안이면 건너뜀). 돌려받은 레지스트리를 곧장 반영한다 — 내용이 그대로여도 확인 시각은 옮는다.
   */
  refreshModelRegistry: (pressed?: boolean) => Promise<void>;
  /** §5.19 — 스냅샷의 로컬 LLM 상태 반영. */
  applyLocalLlm: (state: LocalLlmState | undefined) => void;
  /** §5.19 — WS 진행 push 를 같은 슬라이스에 얹는다(스냅샷을 기다리지 않고 막대가 움직이게). */
  applyLocalEngineProgress: (p: LocalEngineProgress) => void;
  applyLocalModelProgress: (p: LocalModelDownloadProgress) => void;

  // §5.7 #23-1 — Claude Code 업데이트(옵션창 Version 탭)
  /** 진행 중 설치 작업 — null 이면 idle */
  claudeInstallProgress: import('@vibisual/shared').ClaudeInstallProgress | null;
  /** WS `claude_install_progress` 수신 시 — Version 탭의 진행 줄이 즉시 갱신된다 */
  setClaudeInstallProgress: (p: import('@vibisual/shared').ClaudeInstallProgress | null) => void;
  /** [지금 업데이트] — 서버에 install 요청, 진행 상황은 WS 로 받는다 */
  installClaudeVersion: () => Promise<void>;
}

/** 조각 파일이 받는 스토어의 손잡이. */
export type GraphApi = StoreApi<GraphState>;
export type SetGraph = GraphApi['setState'];
export type GetGraph = GraphApi['getState'];
