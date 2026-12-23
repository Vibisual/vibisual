import { bundleSatelliteKey, satelliteSourceNodeId } from '@vibisual/shared';
import path from 'node:path';
import fs from 'node:fs';
import { validatePathWithinRoot } from './pathValidator.js';
// 경로 대소문자 정책 SSOT — win32/darwin 만 접고 linux 는 접지 않는다(`shared/pathCase.ts`).
import { HOST_PLATFORM, pathKey, samePath } from './pathKey.js';
import { networkPathGate } from './networkPaths.js';
// §5.1 #2-1 — 작업물 별자리(위성 상한의 "묶음은 자리 하나")와 내용 언급(비동기로 읽어 스냅샷 사본에만 싣는다).
import { CONSTELLATION, createMentionResolver, isPreviewBundleFile, isMentionScannablePath, keepSatelliteSeats, type KindBundleKind, type MentionCandidate } from '@vibisual/shared';
// §5.1 #2-1 (F) — 앱 작업물: 어느 앱 노드의 작업인가(명령 → 꼬리표) · 작업 폴더 훑기의 기준 자리.
import { isPendingQueuedCommand } from '@vibisual/shared';
import { realModelName } from '@vibisual/shared';
import { FileMentionScanner } from './fileMentionScanner.js';
import { followsActivityBubbleLifecycle } from './activityBubbleLifecycle.js';
// §5.1 #3-5 — 에이전트별 최근 사용 순서(링 크기). 표시 전용 관찰이라 저장하지 않는다.
import { RecentUseLedger } from './recentUseLedger.js';
import { isRecentUseBubble, normalizeRecentUseRingCount, type RecentUseMark } from '@vibisual/shared';
import { sanitizeAgentLinkRecords } from './agentLinkRecord.js';
import type {
  AgentLinkRecord,
  AppWorkMark,
  CommandAppTarget,
  BubbleData,
  BubbleType,
  BashEntry,
  ServerEntry,
  AgentEvent,
  ActivityEdge,
  EdgeSnapshot,
  FileEdit,
  WebEntry,
  HookEventPayload,
  GraphSnapshot,
  AgentPhase,
  ProjectInfo,
  ProjectCheckpoint,
  ProjectAgentCounts,
  QueuedCommand,
  FolderFileEntry,
  FolderFilePage,
  GhostChangeType,
  GhostInfo,
  PipelineType,
  AgentConfig,
  TaskEdge,
  SubAgent,
  CommentBox,
  DebugBreakpoint,
  SpecReadingSettings,
  AutoGoalSettings,
  AutoGoalSummary,
  AppBubble,
  CaptureBubble,
  PlayBubble,
  SpecDoc,
  ReviewRequest,
  ReviewDecision,
  LabRun,
  ShelfBubble,
  ShelfItem,
  ShelfImportDraftItem,
  LabVariant,
  LabVariantConfig,
  LabResult,
  Conti,
  ContiFrame,
  ActiveContiWork,
  ContiRenderLink,
  StoryboardPresetId,
  ContiWorkSource,
  CompactCount,
  AutoAgentSummary,
  AutoAgentRun,
  AutoAgentRunStatus,
  VerificationAttempt,
  EscalationReason,
  AgentReport,
  AgentQuestions,
  AgentReview,
  AgentList,
  AgentFeedback,
  SessionLoop,
  VerificationRun,
  VerificationDemo,
  SessionGoal,
  VisualKindCard,
  ContextOverrides,
  ContextScopeLevel,
  SessionMemo,
} from '@vibisual/shared';
import {
  LOCAL_AGENT_COLOR,
  ALL_MODEL_DEFAULT_LABEL_RE,
  MAX_BASH_HISTORY,
  MAX_FILE_EDITS,
  DEFAULT_MAX_SATELLITES,
  SATELLITE_MAX_BOUNDS,
  FOLDER_FILES_PAGE_SIZE,
  FOLDER_FILES_PAGE_MAX,
  MAX_AGENTS,
  SATELLITE_TYPES,
  FOLDER_BUBBLE_TYPES,
  AGENT_FADE_DURATION,
  BUBBLE_TTL,
  GHOST_FADE_DURATION,
  FILE_EXISTENCE_MISS_THRESHOLD,
  parseModelFamily,
  DEFAULT_AGENT_CONFIG,
  AVAILABLE_AGENT_TOOLS,
  BACKFILL_AGENT_TOOLS,
  AGENT_TOOLS_BACKFILL_GEN,
  DEFAULT_UI_LOCALE,
  AGENT_REPORT_MAX_PER_AGENT,
  AGENT_QUESTIONS_MAX_PER_AGENT,
  AGENT_REVIEWS_MAX_PER_AGENT,
  AGENT_LISTS_MAX_PER_AGENT,
  AGENT_FEEDBACK_MAX_PER_AGENT,
  DELETED_AGENT_TOMBSTONE_MAX,
  CMD_AGENT_COLOR,
  MAX_AGENT_EVENTS,
  capMapSize,
  SESSION_KEYED_MAP_MAX,
  ROOT_NODE_KEY_PREFIX,
  LEGACY_ROOT_NODE_KEY,
  isSessionRunning,
  isBackgroundShellTask,
  resolveSessionRunState,
  agentBadgeShare,
  VERIFICATION_RUNS_MAX_PER_SESSION,
  VERIFICATION_DEMO_MAX_PER_SESSION,
  WEB_TOOLS,
  WEB_KEY_MARK,
  toolAxis,
  isInteractiveEntrypoint,
  agentEngineOf,
  resolveCmdCliKind,
} from '@vibisual/shared';
import { isRootKey, projectNameFromRootKey, rootKeyFor } from './projectGraph/rootKeys.js';
import type { UiLocale, ExecutionMode, AgentProvider, ModelRegistry, CmdCliKind } from '@vibisual/shared';
import type { UsageLimitedSessionRef } from './usageLimitResume.js';
import { CODEX_AGENT_COLOR } from '@vibisual/shared';
// §5.22 — 권한·감사 경계.
import type { AuditBoundaryConfig, ProjectAuditLog } from '@vibisual/shared';
// §5.3 #12-3 — 자물쇠. 검증·합치기는 shared 한 벌(서버 복원과 identity 보충이 같은 규칙을 쓴다).
import { mergePathLocks, normalizePathLocks, PATH_LOCK_MAX_PER_PROJECT } from '@vibisual/shared';
import type { PathLock } from '@vibisual/shared';
// §5.26 — 컨텍스트 보험 원장 타입.
import type { CompactMarker, CompactWatchState, FilePreimage, ProjectInsuranceLedger } from '@vibisual/shared';
// §2.1 — 외부 폴더 표시 규약(요약 · 예산 · 접기 · 이름). 판정은 shared 순수 모듈 한 곳이
//   소유한다 — 서버가 트리를 세울 때와 클라이언트가 그릴 때가 같은 답을 내야 한다.
import { normalizeExternalFolderMergeDepth } from '@vibisual/shared';
// §4 (설정 3층) — 에이전트 설정은 **이 버블이 정한 칸만** 저장하고 읽을 때 겹친다. 칸 비교(미설정 표기 접기)는
//   화면의 "기본값과 다름" 점과 **같은 함수**를 써야 어긋나지 않는다(shared 한 곳).
import { resolveAgentConfig, sparsifyAgentConfig, dropRetiredAgentConfigFields, hasAgentConfigOverrides, resolveAgentDefaults, resolveInheritedDefaults, backfillAgentTools, migrateCmdAgentColor } from '@vibisual/shared';
import { normalizeOrchestraSettings, normalizeOrchestraRuns, settleStaleOrchestraRuns } from '@vibisual/shared';
import type { OrchestraSettings, OrchestraRun, OrchestraSummary } from '@vibisual/shared';
// §5.3 #10-5 설정 덜어내기 — 범위·기록 계약은 shared 한 곳(서버·클라가 같은 함수를 부른다).
import { normalizeConfigTrimSettings, normalizeConfigTrimRuns } from '@vibisual/shared';
import type { ConfigTrimSettings, ConfigTrimRun } from '@vibisual/shared';
// §5.5 #17-36 — 스티키 메모 상한/정화(디스크·REST 에서 온 값을 그대로 믿지 않는다).
import { reconcileCanvasMemoOwnership } from './canvasMemos.js';
import { sanitizeSessionMemos } from '@vibisual/shared';
import { EdgeManager } from './edgeManager.js';
import { repairAnswerlessTurnResults } from './turnResult.js';
import { resolveFolderShipSet } from './folderScope.js';
import { heatValueOf, isHeatBubbleType } from '@vibisual/shared';
// §5.23 접어 보기·웹 버블 묶기 — 묶는 규칙과 접힌 id 규약은 shared 한 곳이다(클라 화면과 서버 지우기가 같은 규약을 읽는다).
import { groupWebBubbles, isWebGroupActive, webFoldAgentId, type WebGroupSettings } from '@vibisual/shared';
import { extractBashReadTargets, type BashReadTarget } from './bashReadPaths.js';
import { commandAppGroupKey, mergeCommandAppTarget } from '@vibisual/shared';
import { restoredBashEntry } from './commandActivityRetention.js';
import { restoreCommandDelivery } from './commandDeliveryRestore.js';
// §2.1 #3 쓰기 축 — 셸로 고친 파일도 같은 버블 경로를 탄다(추출기는 shared 순수 모듈).
import { extractBashWriteTargets, BASH_WRITE_PATH_LIMIT, BASH_WRITE_PENDING_MAX, shellDialectOfTool, type ShellWriteTarget } from '@vibisual/shared';
import { extractPort, extractPortFromInlineEval, extractPortFromScriptFile, isProbeCommand } from './processChecker.js';
// §7.11 — iframe 위성의 프로젝트 격리 문(생성 입구·생사 sweep·제어·열어 둔 탭이 같은 판정을 쓴다).
import type { IframeTabVerdict } from '@vibisual/shared';
import { type PortOwnershipLookup, type ProcessStartInfo } from './serverOrigin.js';
import { BackgroundShellWatcher, followActiveBackgroundShells, scanActiveBackgroundShells, type ActiveBackgroundShell } from './backgroundShellWatcher.js';
import { subAgentManager, getCmdSessionIds } from './subAgentManager.js';
import type { AuditRecordInput } from './auditLog.js';
import type { SessionLedgerEditInput, SessionLedgerRecordInput, SessionLedgerRecordResult } from './sessionLedger.js';
import { type FreshResurrectSource } from './compactDiff.js';
import { sanitizeContiOnLoad } from './contiManager.js';
import { isShortAlive as isAgentViewShortAlive, isShortWorking as isAgentViewShortWorking, readRoster as readAgentViewRoster } from './claudeAgentViewService.js';
import { pipelineManager } from './pipelineManager.js';
import type { LocalSession } from './sessionDiscovery.js';
import {
  resolveSessionTitle,
  readLastAssistantMessage,
  readLastAssistantMessageByPath,
  discoverSessions,
  findPidBySession,
  isSessionInUse,
  getSessionJsonlPath,
  findEntrypointBySession,
  scanSessionLiveness,
  type SessionLiveness,
  isTranscriptInterrupted,
} from './sessionDiscovery.js';
import { readCodexContext } from './codexContext.js';
import { FileFacts } from './fileFacts.js';
import { locateTranscript, locateTranscriptNow, peekContextInfo, peekUserMessages } from './transcriptWatch.js';
import { logger } from '../logger.js';
import { isLiveWorktreeDir, isWorktreeUnderConstruction } from './worktreeLiveness.js';
import { dbg } from './debugLog.js';
import { userDefaultsService } from './userDefaultsService.js';
import {
  sanitizePlayBubbleOnLoad,
  sanitizeSpecDocOnLoad,
  sanitizeReviewRequestOnLoad,
  sanitizeLabRunOnLoad,
  sanitizeShelfBubbleOnLoad,
  demoteStaleActivityOnLoad,
} from './graphLoadSanitize.js';
import {
  normalize,
  specSettingsKey,
  projectDisplayName,
  foldCase,
  resolveRelative,
  isAbsoluteNormalized,
  withRepositoryRoot,
  detectWorktree,
  originalCaseAncestor,
} from './projectLocation.js';
export { resolveGitWorktreeParent } from './projectLocation.js';
import {
  hashString,
  isPostToolPhase,
  DIRECTORY_PATH_TOOLS,
  extractFilePath,
  EXTERNAL_PLACE_CTX,
  BASH_READ_TOOL_NAME,
  BASH_WRITE_TOOL_NAME,
  BASH_SEARCH_TOOL_NAME,
  PRESENTED_TOOL_NAME,
  type PresentedFileOwner,
  SPECIAL_TOOL_TYPES,
} from './toolPayload.js';
export type { PresentedFileOwner } from './toolPayload.js';
import { readDevServerMarker } from './iframeServerHints.js';
import { normalizeVerificationRun, normalizeVerificationDemo, normalizeSessionLoop, normalizeSessionGoal, type GoalStepInput } from './sessionRecordNormalize.js';
export { normalizeVerificationRun, normalizeVerificationDemo, normalizeSessionLoop } from './sessionRecordNormalize.js';
import { VersionedMap, type SliceVersionSource } from './versionedMap.js';
export { VersionedMap, type SliceVersionSource } from './versionedMap.js';
import { CUSTOM_SESSION_KEY_PREFIX, isCustomSessionKey } from './tabLineage.js';
import { idTail, EMPTY_ID_LIST, ACTIVE_AGENT_MEMO_MS } from './projectGraph/graphShared.js';
import { ShelfBubbles } from './projectGraph/shelfBubbles.js';
import { SpecDocs } from './projectGraph/specDocs.js';
import { ReviewRequests } from './projectGraph/reviewRequests.js';
import { LabRuns } from './projectGraph/labRuns.js';
import { TaskEdges } from './projectGraph/taskEdges.js';
import { ContiBoards } from './projectGraph/contiBoards.js';
import { AuditAndCost } from './projectGraph/auditAndCost.js';
import { AutoAgentRuns } from './projectGraph/autoAgentRuns.js';
import { AgentCards } from './projectGraph/agentCards.js';
import { SessionLoops } from './projectGraph/sessionLoops.js';
import { VerificationRecords } from './projectGraph/verificationRecords.js';
import { ContextOverrideStore } from './projectGraph/contextOverrides.js';
import { SessionGoals } from './projectGraph/sessionGoals.js';
import { VisualKinds } from './projectGraph/visualKinds.js';
import { AutomationSettings } from './projectGraph/automationSettings.js';
import { SessionMessages } from './projectGraph/sessionMessages.js';
import { CanvasItems } from './projectGraph/canvasItems.js';
import { CompactionRecords } from './projectGraph/compactionRecords.js';
import { ContextInsurance } from './projectGraph/contextInsurance.js';
import { RunningServers } from './projectGraph/runningServers.js';
import { IframePreviews } from './projectGraph/iframePreviews.js';
import { FileEditHistory } from './projectGraph/fileEditHistory.js';
import { ExternalTree } from './projectGraph/externalTree.js';
import { ExternalSummaries } from './projectGraph/externalSummaries.js';
import { AgentLinks } from './projectGraph/agentLinks.js';
import { AppWork, type AppWorkContext } from './projectGraph/appWork.js';
import { WebDomains } from './projectGraph/webDomains.js';
import { CommandHistory } from './projectGraph/commandHistory.js';
import { WorktreeMigration } from './projectGraph/worktreeMigration.js';
import { PreviewSessions } from './projectGraph/previewSessions.js';
export { tabLineageSessionIds, CUSTOM_SESSION_KEY_PREFIX, isCustomSessionKey } from './tabLineage.js';

/**
 * §5.24 — 히트 척도 한 축의 최대값 묶음. 소유 프로젝트를 모르는 노드는 모든 프로젝트에 세므로 따로 들다 합칠 때 각 칸에 얹는다.
 * `values*` 는 `quantile` 이 읽는 분포 — 여기서 정렬하지 않는다(인스턴스를 합친 뒤라야 순위가 뜻을 갖는다).
 */
export interface HeatAxisMaxes {
  byProject: Record<string, number>;
  unowned: number;
  /** 프로젝트별 히트 값 목록(정렬 전·양수만). 매니저가 합쳐 `heatQuantileSamples` 로 요약한다. */
  valuesByProject: Record<string, number[]>;
  /** 소유 프로젝트를 모르는 노드의 값들 — 최대값과 같은 규칙으로 **모든 프로젝트에** 얹는다. */
  unownedValues: number[];
}

// ─── ProjectGraph 클래스 ───

export interface ProcessResult {
  agent: BubbleData;
  topFolder?: BubbleData;
  edge?: ActivityEdge;
}

/** 경로마다 "없는가"를 libuv 스레드에서 확인한다(§9 「일하는 동안의 메인 스레드」). 확인 자체가 실패하면 `undefined` — 판정하지 않는다. */
async function probeMissingPaths(
  items: ReadonlyArray<{ absPath: string; worktree: boolean }>,
  concurrency = 32,
): Promise<Array<boolean | undefined>> {
  const out = new Array<boolean | undefined>(items.length);
  let next = 0;
  const worker = async (): Promise<void> => {
    while (next < items.length) {
      const i = next++;
      const { absPath, worktree } = items[i]!;
      try {
        out[i] = worktree
          ? !isLiveWorktreeDir(absPath)
          : await fs.promises.access(absPath).then(() => false, () => true);
      } catch {
        out[i] = undefined;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, items.length) }, worker));
  return out;
}

export class ProjectGraph {
  // 주제별 협력 객체. 본문은 `projectGraph/` 아래에 있고, 밖에서 부르던 이름은 이 클래스가 한 줄로 넘긴다.
  // 여기 남은 상태 가운데 `private` 이 아닌 것은 협력 객체가 `Pick` 으로 빌려 쓰는 것이다 — 그 밖에서는 메서드로만 다룬다.
  readonly shelf: ShelfBubbles = new ShelfBubbles(this);
  readonly specs: SpecDocs = new SpecDocs(this);
  readonly reviews: ReviewRequests = new ReviewRequests(this);
  readonly labs: LabRuns = new LabRuns(this);
  readonly edges: TaskEdges = new TaskEdges(this);
  readonly contiBoards: ContiBoards = new ContiBoards(this);
  readonly audit: AuditAndCost = new AuditAndCost(this);
  readonly autoRuns: AutoAgentRuns = new AutoAgentRuns(this);
  readonly cards: AgentCards = new AgentCards(this);
  readonly loops: SessionLoops = new SessionLoops(this);
  readonly verifications: VerificationRecords = new VerificationRecords(this);
  readonly overrides: ContextOverrideStore = new ContextOverrideStore(this);
  readonly goals: SessionGoals = new SessionGoals(this);
  readonly kinds: VisualKinds = new VisualKinds(this);
  readonly automation: AutomationSettings = new AutomationSettings(this);
  readonly messages: SessionMessages = new SessionMessages(this);
  readonly items: CanvasItems = new CanvasItems(this);
  readonly compaction: CompactionRecords = new CompactionRecords(this);
  readonly insurance: ContextInsurance = new ContextInsurance(this);
  readonly servers: RunningServers = new RunningServers(this);
  readonly iframes: IframePreviews = new IframePreviews(this);
  readonly fileHistory: FileEditHistory = new FileEditHistory(this);
  readonly external: ExternalTree = new ExternalTree(this);
  readonly externalView: ExternalSummaries = new ExternalSummaries(this);
  readonly links: AgentLinks = new AgentLinks(this);
  readonly appWork: AppWork = new AppWork(this);
  readonly web: WebDomains = new WebDomains(this);
  readonly history: CommandHistory = new CommandHistory(this);
  readonly migration: WorktreeMigration = new WorktreeMigration(this);
  readonly previews: PreviewSessions = new PreviewSessions(this);

  root: string | null = null;
  /** 등록된 프로젝트 목록 (normalized path → ProjectInfo). cwd 기반 자동 증가 */
  projects = new Map<string, ProjectInfo>();
  /** session_id → 에이전트 BubbleData (세션별 독립 에이전트) */
  agents = new Map<string, BubbleData>();
  /** 에이전트 번호 카운터 (라벨: Agent 1, Agent 2, …) */
  private agentCounter = 0;
  /** 제목 미확정 에이전트 (sessionId → cwd). JSONL 생성 대기 후 재조회 대상 */
  private pendingTitles = new Map<string, string>();
  /** sessionId → cwd (JSONL 유저 메시지 읽기용) */
  sessionCwds = new Map<string, string>();
  /** sessionId → PID (CLI/VSCode 실제 프로세스만). 점유 검사 대상 집합. */
  private sessionPids = new Map<string, number>();

  /** §5.7 #24 — lifecycle 이 제거 신호를 보낸 에이전트(VSCode 창 닫힘 등)의 스냅샷. 같은 cwd 로 새 SessionStart 가 오면 `restoreDormantForCwd` 로 되살아난다. */
  private dormantAgents = new Map<
    string,
    { agent: BubbleData; cwd: string; pid: number; removedAt: number }
  >();
  /** 사용자 지정 라벨 (agentId → label). 자동 이름보다 우선 */
  private customLabels = new Map<string, string>();
  /**
   * §3.2.1-3 — 사용자가 명시 삭제한 커스텀 에이전트 sessionId 묘비(removeBubble 커스텀 분기에서 기록).
   * identity.json shrink guard 가 정상 삭제와 복원 실패를 가르는 신호이자 부활 차단 목록이다.
   */
  private deletedCustomAgents = new Set<string>();
  /** 에이전트 이벤트 캐시 (agent ID → events) + 갱신 시각 */
  private agentEventsCache: { data: Record<string, AgentEvent[]>; updatedAt: number } = { data: {}, updatedAt: 0 };
  private static readonly EVENT_CACHE_TTL = 5_000;
  /** pop된 명령 메타 참조 (index.ts에서 주입, source 매칭용) */
  private poppedCommandsRef: Map<string, { text: string; queuedAt: number; poppedAt: number }[]> = new Map();
  /** 명령 대기열 참조 (index.ts에서 주입, snapshot에 포함) */
  commandQueuesRef: Map<string, QueuedCommand[]> = new Map();

  /** index.ts에서 poppedCommands Map 참조 주입 */
  setPoppedCommandsRef(ref: Map<string, { text: string; queuedAt: number; poppedAt: number }[]>): void {
    this.poppedCommandsRef = ref;
  }

  /** index.ts에서 commandQueues Map 참조 주입 */
  setCommandQueuesRef(ref: Map<string, QueuedCommand[]>): void {
    this.commandQueuesRef = ref;
  }

  /** 완료/에러 명령 아카이브 참조 (index.ts에서 주입) */
  completedCommandArchiveRef: Map<string, QueuedCommand[]> = new Map();
  setCompletedCommandArchiveRef(ref: Map<string, QueuedCommand[]>): void {
    this.completedCommandArchiveRef = ref;
  }

  /**
   * §3.5 — 이 세션 키를 다른 인스턴스도 쥐고 있는가(매니저가 주입). 위 세 참조 맵은 인스턴스끼리 공유라, 참이면 제 버블을 치울 때 그 줄을 안 지운다.
   * 매니저 없는 인스턴스(시험 등)는 false.
   */
  private sessionHeldElsewhere: (sessionId: string) => boolean = () => false;
  setSessionHeldElsewhere(fn: (sessionId: string) => boolean): void {
    this.sessionHeldElsewhere = fn;
  }

  /**
   * 공유 명령 맵(큐·완료 이력·pop 메타)에서 이 세션 줄을 지우되 다른 인스턴스가 같은 키를 쥐면 남긴다 — 실측(2026-09-30): 하위 폴더 유령 인스턴스가
   * 커스텀 키로 훅 버블을 찍고 생존 판정이 그것을 치울 때마다 주인 프로젝트의 큐·이력이 통째로 지워졌다.
   */
  private dropSharedCommandState(sessionId: string): void {
    if (this.sessionHeldElsewhere(sessionId)) {
      dbg('dropSharedCommandState.kept', { sessionId, instanceRoot: this.root });
      return;
    }
    this.commandQueuesRef.delete(sessionId);
    this.completedCommandArchiveRef.delete(sessionId);
    this.poppedCommandsRef.delete(sessionId);
  }

  /** §5.5 #17-4 — 프로젝트별 스킬 사용 카운트. `POST /api/commands/:sessionId` 가 줄머리 `/skill-name` 마다 올리고 SkillsView 가 정렬·배지에 쓴다. 영속. */
  private skillUsageCounts = new Map<string, number>();

  /** 명령 텍스트 줄머리 `/<word>` 토큰들에 대해 카운트 증분 + broadcast 트리거. */
  recordSkillUsageFromCommandText(text: string): void {
    if (!text) return;
    const matches = text.match(/^\/([A-Za-z0-9_-]+)/gm);
    if (!matches || matches.length === 0) return;
    for (const m of matches) {
      const name = m.slice(1);
      if (!name) continue;
      this.skillUsageCounts.set(name, (this.skillUsageCounts.get(name) ?? 0) + 1);
    }
    this.bumpMutationVersion();
  }

  /** snapshot 직렬화용 `{ [projectName]: { [skillName]: count } }` — projectName 1차 키라 여러 인스턴스 카운트가 mergeSnapshots 에서 보존된다. 비었거나 primary 미확정이면 undefined. */
  getSkillUsageCountsRecord(): Record<string, Record<string, number>> | undefined {
    if (this.skillUsageCounts.size === 0) return undefined;
    const primary = this.getPrimaryProject();
    if (!primary) return undefined;
    const inner: Record<string, number> = {};
    for (const [k, v] of this.skillUsageCounts) inner[k] = v;
    return { [primary.name]: inner };
  }

  /** checkpoint 직렬화용 — flat skillName → count (체크포인트는 이미 프로젝트별 파일이라 1차 키 불필요). */
  getSkillUsageCountsFlat(): Record<string, number> | undefined {
    if (this.skillUsageCounts.size === 0) return undefined;
    const out: Record<string, number> = {};
    for (const [k, v] of this.skillUsageCounts) out[k] = v;
    return out;
  }

  /** 프로젝트 루트 경로 (외부에서 경로 검증용) */
  getRoot(): string | null {
    return this.root;
  }

  nodes = new Map<string, BubbleData>();
  childrenMap = new Map<string, Set<string>>();
  topLevelPaths = new Set<string>();
  /** 폴더별 최근 작업 파일 (folder relative path → file relative paths) */
  satelliteMap = new Map<string, Set<string>>();

  /** 위성 버블 위치 — 클라이언트가 계산한 위치를 서버에 동기화 (sat-{nodeId} → {x,y}) */
  private satellitePositions = new Map<string, { x: number; y: number }>();
  /** 폴더별 위성 표시 상한 — 노드의 maxSatellites 우선, 없으면 기본값(§7.5). */
  folderMaxSatellites(folderPath: string): number {
    const node = this.nodes.get(folderPath);
    const m = node?.maxSatellites;
    if (typeof m === 'number' && Number.isFinite(m)) {
      return Math.min(SATELLITE_MAX_BOUNDS.MAX, Math.max(SATELLITE_MAX_BOUNDS.MIN, Math.floor(m)));
    }
    return DEFAULT_MAX_SATELLITES;
  }

  /** 에이���트 위성 (agent ID → 특수 도구 node path Set) */
  // agentSpecialPaths 제거 — bash/iframe 위성은 agent.persistSatellites[]로 이동

  /** 노드별 연결된 에이전트 참조 (node path → agent ID Set). 에이전트가 idle 될 때 제거 */
  nodeAgentRefs = new Map<string, Set<string>>();
  /**
   * §5.1 #2-1 (B) — 에이전트별 이번 턴 장부(그 턴에 만진 node path). `addAgentRef` 에서 적고, 새 명령(`beginAgentTurn`·`beginAgentPromptTurn`)과
   * 확인(캔버스 dismiss·IDE 세션 확인) 때 비운다. 소유 기록으로 대신하지 마라 — 캔버스 확인에서만 걷혀 묶음에 며칠치가 남는다. 체크포인트에 실린다.
   */
  agentTurnNodes = new Map<string, Set<string>>();
  /** §5.1 #3-5 — 에이전트별 최근 사용 순서. `addAgentRef` 가 적고, 링 순위는 `recentUseRanks` 가 판마다 한 번 낸다. 체크포인트 ❌. */
  private recentUse = new RecentUseLedger();
  private recentUseMemo: { version: number; at: number; ranks: Map<string, { limit: number; rankOf: Map<string, number> }> } | null = null;
  /** 사람이 친 문장(`UserPromptSubmit`)으로 연 턴이 아직 끝나지(`Stop`) 않은 에이전트 — 턴 도중 끼어든 문장이 장부를 비우지 않게. */
  private promptTurnAgents = new Set<string>();
  /** 노드별 소속 프로젝트 이름 (node key → projectName). ProjectInfo.path로 경로 해석 */
  nodeProjectNames = new Map<string, string>();
  /** 노드별 연속 `fs.existsSync` 실패 횟수 — checkFileExistence 디바운스(런타임 전용). `FILE_EXISTENCE_MISS_THRESHOLD` 에 닿을 때만 ghost 로 바꾼다. */
  existenceMissCount = new Map<string, number>();

  /**
   * §7.11 — 오너 키 → {실제 워커 claude 세션 → cwd}. bg shell JSONL 은 워커 세션 이름으로 있어, redirect 때 쌓아 두면
   * 오너 키 rehydrate 가 워커 JSONL 의 shell 을 잡고 위성은 오너에 붙인다.
   */
  workerSessionsByOwner = new Map<string, Map<string, string>>();
  /** §7.7 — "Keeping agent X alive" 로그를 찍은 세션. removeAgentBySession 은 2초 poll 마다 불려 매번 찍으면 ServerLogPopup 이 도배된다(진입 때 1회만). */
  private keepAliveLogged = new Set<string>();
  /** background shell 파일 감시자 (port 탐지용) */
  shellWatcher = new BackgroundShellWatcher();
  /** 스냅샷 변경 콜백 (비동기 이벤트 — 파일 감시자 포트 탐지 등) */
  onSnapshotChange?: () => void;

  /** 메인 뷰 엣지 (agent ↔ top folder) */
  mainEdges = new EdgeManager();
  /** 폴더 내부 엣지 (parent ↔ child at every level) */
  innerEdges = new EdgeManager();

  /** 단조 증가 시퀀스 (체크포인트 seq) */
  private seq = 0;

  /** 초기 세션 로딩 활성화 여부 (나중에 옵션창에서 토글) */
  private autoLoadSessions = true;

  /** 탭 닫기로 숨긴 프로젝트 (데이터 보존, 스냅샷에서만 제외) */
  private hiddenProjects = new Set<string>();
  /** 배지 집계에서 빠진 도는 에이전트 → 마지막으로 남긴 이유(`noteAgentCountSkip` 의 중복 억제용, 런타임 전용). */
  private agentCountSkipLogged = new Map<string, string>();

  /**
   * §4 (설정 3층) — 에이전트가 못 박은 칸만(`getAgentConfig` 가 읽을 때 세 층을 겹친다). 완성본을 저장하지 마라 — 설정 창 변경이 기존 버블에 안 닿는다.
   * 빈 객체 = 전부 위층을 따르는 에이전트, 키 없음 = 모르는 에이전트(`undefined`).
   */
  private agentConfigOverrides = new Map<string, Partial<AgentConfig>>();
  /**
   * §4 (설정 3층) — 라이브 세션에서 관측된 모델(영속 ❌). 훅으로 잡은 외부 세션은 관측이 유일한 진실이다.
   * 설정에 써 넣지 마라 — 고른 적 없는 값이 굳고 도구 목록까지 덮인다. 읽을 때만 얹고, `model` 을 못 박은 에이전트는 안 건드린다.
   */
  private detectedAgentModels = new Map<string, string>();
  /** 에이전트(session)별 관측된 도구 (session_id → Set<tool_name>). 훅 이벤트에서 자동 수집 */
  private observedTools = new Map<string, Set<string>>();
  /** 사용자가 직접 수동 편집한 에이전트 설정 (agent ID Set). 수동 편집 시 자동 동기화 비활성화 */
  private manuallyConfigured = new Set<string>();

  /** §5.3 #12-1 — 권한 승인 팝업 대기 중인 에이전트. PreToolUse 훅이 동기 hold(최대 60s) 하는 동안 "블록된 활성"이라 recompute/sweep/expire 가 completed·idle 로 내리지 못한다. */
  private permissionWaitingAgents = new Set<string>();

  /** §5.3 #12-1 — 권한 대기 진입/해제. index.ts /api/permission-check 가 broker.request 전후로 부른다. */
  setPermissionWaiting(agentId: string, waiting: boolean): void {
    if (waiting) this.permissionWaitingAgents.add(agentId);
    else this.permissionWaitingAgents.delete(agentId);
    // 대기 진입 즉시 버블을 active 로 (팝업 뜨자마자 UI 가 "대기=활성" 반영).
    if (waiting) {
      for (const agent of this.agents.values()) {
        if (agent.id === agentId) {
          agent.status = 'active';
          agent.fadeStartedAt = undefined;
          agent.lastActivity = Date.now();
          break;
        }
      }
    }
  }

  private uiLocale: UiLocale = DEFAULT_UI_LOCALE;
  /** 프로젝트별 루트 캔버스 바운딩 박스(half-width/height, projectName 키). 없으면 클라 기본값, 핸들로 조절하면 PATCH 로 그 프로젝트 체크포인트에 저장. */
  private layoutBoundsByProject = new Map<string, { hw: number; hh: number }>();

  // ─── 성능 최적화: 내부 캐시 (public API / 타입 변경 없음) ───

  /** (2a) 파일 크기·수정 시각 — 방송마다 디스크에 다시 묻지 않는다(§9 (A)). 수정 시각은 미리보기 판본·언급 캐시 도장(§5.1 #2-1)도 쓴다. */
  readonly fileFacts = new FileFacts(() => this.handleFileFactsChange());

  /**
   * §5.1 #2-1 (C) — 글 파일 내용 언급. 앞부분을 비동기로 읽어 이름 낱말을 기억하고(`FileMentionScanner`), 스냅샷을 지을
   * 때 같은 인스턴스의 파일 노드로 푼다. 인스턴스(프로젝트)마다 하나다(§3.5).
   */
  private readonly mentionScanner = new FileMentionScanner(() => this.handleMentionScanChange());
  /** 읽기 결과가 바뀔 때마다 오른다 — 언급 색인을 다시 지을 때를 안다. */
  private mentionVersion = 0;
  /**
   * §9 — 언급 색인 재구축 주기(ms). 스냅샷 TTL(200ms)을 같이 쓰면 세션이 일하는 동안 스냅샷마다 후보 파일 최대 2,000개를 다시
   * 해석·stat 했다(실측 분당 6.3초). 표시 전용 파생값이라 늦어도 이 창이고, 읽기 결과가 바뀌면(`mentionVersion`) 곧바로 다시 짓는다.
   */
  private static readonly MENTION_INDEX_TTL = 2_000;
  /** 그래프가 그대로인 프로젝트는 이만큼 둔다 — 남는 것은 밖에서 고친 파일의 재확인뿐이다. */
  private static readonly MENTION_INDEX_IDLE_TTL = 10_000;
  /** 언급 색인(노드 키 → 적고 있는 노드 id). 판본 + `MENTION_INDEX_TTL` 로 묶는다. */
  private mentionIndexCache: {
    version: number;
    graphVersion: number;
    builtAt: number;
    ids: Map<string, string[]>;
  } | null = null;
  /** 비동기 결과(언급 읽기)가 화면을 바꿀 때 매니저에 알리는 길 — 16ms 디바운스 브로드캐스트로 이어진다. */
  asyncChangeCallback: (() => void) | null = null;

  /**
   * §9 (2c) `resolveAbsolutePath` 결과 캐시(스냅샷마다 노드 수만큼 `path.resolve` — 실측 2,467 노드 · 3.5ms). 키·루트·프로젝트명을 함께 담아 쓸 때 대조한다(무효화 장부 불필요).
   * 지워진 노드 키가 쌓이므로 상한을 넘으면 통째로 비운다(정확성 영향 없음).
   */
  private static readonly ABS_PATH_CACHE_MAX = 20_000;
  private absPathCache = new Map<string, { root: string; projectName: string | undefined; value: string | null }>();
  /** 워크트리 경로 → 키 앞머리의 해시. 경로의 순수 함수라 낡지 않는다. */
  private readonly worktreeHashes = new Map<string, string>();

  /** (2b) getSnapshot 결과 캐시 TTL — mutationVersion 이 못 잡은 경로의 자가치유 안전망. */
  private static readonly SNAPSHOT_CACHE_TTL = 200; // ms — 클라 coalescence(16ms) 한참 위
  /** 캐시 슬롯 상한 — 공존하는 키는 보통 둘(내부용 전량 `''` · 창들이 선언한 폴더 범위 합집합)이지만, 폴더를 옮겨 다니면 키가 바뀌어 상한이 없으면 누수다. */
  private static readonly SNAPSHOT_CACHE_SLOTS = 4;
  /** 상태 변경을 추적하는 단조증가 버전 카운터 */
  mutationVersion = 0;
  /**
   * (2b) getSnapshot 결과 캐시 — 폴더 범위별로 슬롯이 갈린다. ⚠ 슬롯을 하나로 두지 마라 — 내부용 전량 호출(REST·명령 dispatch)과 전선용 스코프 호출이
   * 번갈아 서로를 밀어내 매 호출 재계산이 된다.
   */
  private snapshotCache = new Map<string, { snapshot: GraphSnapshot; version: number; cachedAt: number }>();

  /**
   * §9 "저장은 바뀐 프로젝트만" — 지난 저장 뒤 바뀌었는지 보는 단조 카운터. ⚠ 이것만으로 "저장 불필요"를 단정하지 마라 —
   * 인스턴스 밖 싱글턴(`subAgentManager`·`pipelineManager`·카드류) 변경은 여기를 안 올린다. 반드시 `CHECKPOINT_QUIET_SWEEP_MS` 강제 재구축과 짝지어 쓴다.
   */
  getMutationVersion(): number {
    return this.mutationVersion;
  }

  /** 상태 변경 진입점에서 호출 — mutationVersion 증가 + 스냅샷 캐시 무효화 */
  bumpMutationVersion(): void {
    this.mutationVersion += 1;
    // 슬롯을 통째로 비워 같은 tick 의 getSnapshot 이 어느 범위로 오든 즉시 재계산하도록 보장
    this.snapshotCache.clear();
    this.mentionIndexCache = null;
  }

  // ─── §9 (2d) 슬라이스별 버전 메모이제이션 ───

  /**
   * (2d) 슬라이스 memo 안전망 TTL — `SNAPSHOT_CACHE_TTL` 과 같은 창을 일부러 쓴다(`VersionedMap` 이 못 잡는 제자리 변경의 지연을 창 하나로 묶는다).
   * 길면 memo 만 묵고, 짧으면 스냅샷 캐시가 빗나갈 때마다 같이 빗나가 최적화가 0 이 된다.
   * ⚠ **걷어내지 마라** — 감지 + TTL 두 층은 `mutationVersion` + `CHECKPOINT_QUIET_SWEEP_MS`(§9)와 같은 규약이고, 한 층만 남기면 조용한 유실이 된다.
   */
  private static readonly SLICE_MEMO_TTL = ProjectGraph.SNAPSHOT_CACHE_TTL;

  /**
   * (2d) 슬라이스 이름 → 지난 결과. 키 수가 슬라이스 개수(수십)로 **고정**이라
   * `snapshotCache` 와 달리 슬롯 상한이 필요 없다(키가 늘지 않으므로 캐시 누수가 안 된다).
   */
  private sliceMemo = new Map<
    string,
    { source: SliceVersionSource; version: number; builtAt: number; value: unknown }
  >();

  /**
   * (2d) — 안 바뀐 슬라이스는 순회 없이 지난 결과를 같은 참조로 준다(`broadcastBus` 증분이 참조 비교다). `source` 객체도 대조한다 —
   * 복원이 맵을 통째로 갈아 끼울 때(`taskEdges`·`contis`) 버전이 우연히 같아도 옛 결과가 새지 않게.
   * ⚠ build 결과를 나중에 제자리로 고치지 마라 — 이미 내준 참조라 전선에 오른 스냅샷까지 바뀐다.
   */
  memoSlice<T>(key: string, source: SliceVersionSource, build: () => T): T {
    const now = Date.now();
    const hit = this.sliceMemo.get(key);
    if (
      hit !== undefined &&
      hit.source === source &&
      hit.version === source.version &&
      now - hit.builtAt < ProjectGraph.SLICE_MEMO_TTL
    ) {
      return hit.value as T;
    }
    const value = build();
    this.sliceMemo.set(key, { source, version: source.version, builtAt: now, value });
    return value;
  }

  // ─── 히스토리 API ───

  /** seq 증가 (체크포인트 저장용) */
  incrementSeq(): void {
    this.seq += 1;
  }

  /** 현재 seq 번호 */
  getSeq(): number {
    return this.seq;
  }

  /** 주 프로젝트 이름 (save 폴더명). 없으면 null.
   *  this.root는 normalize()로 소문자화되므로, 원본 케이스는 projects 맵에서 가져온다.
   */
  getPrimaryProjectName(): string | null {
    if (this.root) {
      const normalized = normalize(this.root);
      const info = this.projects.get(normalized);
      if (info) return info.name;
      return path.basename(this.root);
    }
    for (const info of this.projects.values()) {
      return info.name;
    }
    return null;
  }

  /** 주 프로젝트 정보 */
  getPrimaryProject(): ProjectInfo | null {
    if (this.root) {
      const normalized = normalize(this.root);
      const info = this.projects.get(normalized);
      if (info) return info;
      // projects에 없으면 root에서 생성
      return { name: path.basename(this.root), path: this.root.replace(/\\/g, '/') };
    }
    for (const info of this.projects.values()) return info;
    return null;
  }

  // ─── 공개 API ───

  /** `registerProject`: cwd 에서 프로젝트 등록(이미 있으면 무시). 원본 케이스 보존(forward slash 변환만). */
  registerProject(cwd: string, foldedToWorktreeRoot = false): ProjectInfo {
    const normalized = normalize(cwd);

    // worktree cwd 감지 — 부모 프로젝트 auto-register + worktree 노드 생성 후 worktree ProjectInfo 반환
    const wt = detectWorktree(normalized);
    // 워크트리 안 하위 폴더는 뿌리로 접는다 — 하위 폴더마다 같은 이름 버블이 섰다가 `.git` 이 없어 곧 ghost 로 지워졌다(§5.7 #26).
    if (wt && !foldedToWorktreeRoot && wt.worktreeRoot !== normalized) {
      return this.registerProject(originalCaseAncestor(cwd, wt.worktreeRoot), true);
    }
    if (wt) {
      // git 해석 워크트리는 부모가 cwd 의 문자열 prefix 가 아니므로 절대경로 직접 사용.
      // `.claude/worktrees/` 패턴은 prefix slice 로 원본 케이스 보존(기존 동작).
      const parentOrigCwd = wt.parentAbsPath ?? cwd.replace(/\\/g, '/').slice(0, wt.parentPath.length);
      const parentInfo = this.registerProject(parentOrigCwd);

      const existingWt = this.projects.get(normalized);
      if (!existingWt) {
        const wtInfo = withRepositoryRoot({
          name: projectDisplayName(cwd),
          path: cwd.replace(/\\/g, '/'),
          parentProjectPath: parentInfo.path,
          worktreeName: wt.worktreeName,
        });
        this.projects.set(normalized, wtInfo);
        logger.info(`Worktree registered: "${wtInfo.name}" under "${parentInfo.name}" (${wtInfo.path})`);
      }
      // 부모 top-level에 worktree 노드 보장
      this.ensureWorktreeNode(parentInfo.name, wt.worktreeName, normalized);
      // worktree cwd 내부 세션 탐색도 수행 (부모 소속으로 라우팅됨)
      this.discoverAndSeed(cwd);
      return this.projects.get(normalized)!;
    }

    const existing = this.projects.get(normalized);
    if (existing) {
      if (!this.root) {
        this.root = normalized;
        logger.info(`Project root set via register: ${this.root}`);
      }
      // §5.4 #14 — 사용자의 close 의도가 훅보다 강하다 — hidden 프로젝트는 훅의 registerProject 재호출로 unhide 하지 않는다(복구는 POST /api/projects/open-folder → showProject 만).
      this.ensureRootNode(existing.name, existing);
      return existing;
    }

    const info = withRepositoryRoot({
      name: projectDisplayName(cwd),
      path: cwd.replace(/\\/g, '/'),
    });
    this.projects.set(normalized, info);
    if (!this.root) {
      this.root = normalized;
      logger.info(`Project root set via register: ${this.root}`);
    }
    logger.info(`Project registered: "${info.name}" (${info.path})`);

    // 루트 노드 자동 생성
    this.ensureRootNode(info.name, info);

    // 새 프로젝트 → 기존 세션 탐색 + 에이전트 시딩 (기존 프로젝트와 동일 초기화)
    this.discoverAndSeed(cwd);

    // `<project>/.claude/worktrees/<name>` 하위 폴더를 스캔해 worktree 버블을 미리 만든다.
    this.discoverWorktrees(info);

    return info;
  }

  /** `<parent>/.claude/worktrees` 를 스캔해 하위 디렉토리를 worktree 프로젝트·버블로 등록한다(훅이 오기 전에도 부모 캔버스에 뜨게). 이미 있으면 멱등·가드로 건너뛴다. */
  private discoverWorktrees(parentInfo: ProjectInfo): void {
    // worktree 프로젝트 자체에서는 재귀 스캔 금지
    if (parentInfo.parentProjectPath) return;
    const wtRoot = path.join(parentInfo.path.replace(/\//g, path.sep), '.claude', 'worktrees');
    let entries: fs.Dirent[];
    try {
      if (!fs.existsSync(wtRoot)) return;
      entries = fs.readdirSync(wtRoot, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (!entry.isDirectory()) continue;
      if (entry.name.startsWith('.')) continue;
      const wtCwd = path.join(wtRoot, entry.name);
      // 폴더만 남은 좀비(`git worktree remove` 뒤 잠금 파일·untracked 잔여물만 남은 디렉토리)는 등록하지 않는다 — 오토세이브가 지운 폴더를 다시 만든다.
      if (!isLiveWorktreeDir(wtCwd)) continue;
      // `git worktree add` 가 도는 폴더는 아직 줍지 않는다(`.git` 이 체크아웃 전에 붙어 살아있음 판정으로는 못 거른다) —
      // 주우면 좌표 없는 버블이 방사형 자리에 굳는다(뒤늦은 진짜 좌표는 클라 캐시에 막힌다).
      if (isWorktreeUnderConstruction(wtCwd)) continue;
      const normalizedWt = normalize(wtCwd);
      // 사용자가 명시적으로 삭제한 worktree 버블이 `ghost` 로 남아있다면 부활시키지 않는다.
      const existingNode = this.nodes.get(normalizedWt);
      if (existingNode?.bubbleType === 'ghost') continue;
      // registerProject 는 worktree cwd 를 받으면 내부에서 ensureWorktreeNode 를 호출 → 멱등.
      this.registerProject(wtCwd);
    }
  }

  /** 부모 캔버스 top-level 에 worktree 버블 보장. 새로 만들 때 `.claude/worktrees` 에 최근 ghost 된 worktree 가 있으면 `tryMigrateFromGhost` 로 rename 연결. */
  private ensureWorktreeNode(parentName: string, worktreeName: string, normalizedWtCwd: string): void {
    const key = normalizedWtCwd;
    if (this.nodes.has(key)) return;
    this.nodes.set(key, {
      id: `worktree-${hashString(key)}`,
      label: worktreeName,
      bubbleType: 'worktree',
      path: key,
      status: 'idle',
      activity: 0,
      lastActivity: Date.now(),
      childCount: 0,
    });
    this.topLevelPaths.add(key);
    this.nodeProjectNames.set(key, parentName);
    // 같은 `.claude/worktrees` 부모 아래의 최근 deleted ghost → rename 으로 전환
    this.tryMigrateFromGhost(key);
  }

  /** cwd가 worktree면 부모 프로젝트, 아니면 자기 자신의 ProjectInfo. 미등록이면 null. */
  private resolveHostProject(cwd: string): ProjectInfo | null {
    const info = this.projects.get(normalize(cwd));
    if (!info) return null;
    if (info.parentProjectPath) {
      const parent = this.projects.get(normalize(info.parentProjectPath));
      if (parent) return parent;
    }
    return info;
  }

  /** 주기 스캔이 도는 동안만 — 그 회차에 읽은 세션 파일 한 벌(§9). 등록된 워크트리마다 `discoverAndSeed` 가 다시 불린다. */
  private scanLiveness: readonly SessionLiveness[] | undefined;

  /** 프로젝트 cwd에 해당하는 로컬 세션을 탐색하여 에이전트로 시딩 */
  discoverAndSeed(cwd: string): void {
    const sessions = discoverSessions(cwd, this.scanLiveness);
    if (sessions.length > 0) {
      this.seedAgents(sessions);
    }
  }

  /** 등록된 모든 프로젝트에 대해 새 세션 탐색 + 시딩 (주기적 스캔용). `liveness` 는 호출부가 방금 읽은 세션 파일 한 벌. */
  scanAllProjects(liveness: readonly SessionLiveness[] = scanSessionLiveness()): boolean {
    this.scanLiveness = liveness;
    try {
      return this.scanProjects(liveness);
    } finally {
      this.scanLiveness = undefined;
    }
  }

  private scanProjects(liveness: readonly SessionLiveness[]): boolean {
    // 기존(체크포인트 복원 포함) 프로젝트 중 worktree 패턴을 뒤늦게 감지하여 부모 종속으로 마이그레이션.
    // projectGraph에 `registerProject` 변경 이전에 저장된 데이터를 최신 규칙으로 승격한다.
    // 하위 폴더 접기·커스텀 귀환은 세션 자동 로드와 무관하게 그래프를 바꾼다 — true 로 알려 방송·저장시킨다.
    let changed = this.migrateWorktreeProjects();
    if (this.returnMigratedCustomAgentsHome() > 0) changed = true;

    // 부모 프로젝트별 `.claude/worktrees` 를 다시 스캔 — 런타임 중 새로 만든 worktree 도 감지한다.
    for (const info of [...this.projects.values()]) {
      if (info.parentProjectPath) continue;
      this.discoverWorktrees(info);
    }

    if (!this.autoLoadSessions) return changed;
    let seeded = false;
    for (const info of this.projects.values()) {
      const sessions = discoverSessions(info.path, liveness);
      const newSessions = sessions.filter((s) => !this.agents.has(s.sessionId));
      if (newSessions.length > 0) {
        this.seedAgents(newSessions);
        seeded = true;
      }
    }
    return seeded || changed;
  }

  /** 과거 체크포인트에서 복원된 프로젝트 중 `<parent>/.claude/worktrees/<name>` 패턴을
   *  뒤늦게 감지해 `parentProjectPath`를 부여하고 부모 캔버스에 worktree 노드를 생성한다.
   *  멱등 — 이미 변환된 프로젝트도 top-level 이관 누락 보정 목적으로 재실행. */
  private migrateWorktreeProjects(): boolean {
    let folded = false;
    for (const [normalizedKey, info] of [...this.projects.entries()]) {
      const wt = detectWorktree(normalizedKey);
      if (!wt) continue;
      if (wt.worktreeRoot !== normalizedKey) {
        this.foldWorktreeSubfolderProject(normalizedKey, info.path, wt.worktreeRoot);
        folded = true;
        continue;
      }
      const parentOrigCwd = wt.parentAbsPath ?? info.path.slice(0, wt.parentPath.length);
      const parentInfo = this.registerProject(parentOrigCwd);
      const wasFresh = !info.parentProjectPath;
      if (wasFresh) {
        info.parentProjectPath = parentInfo.path;
        info.worktreeName = wt.worktreeName;
      }
      // 죽은 워크트리(`.git` 없음)는 버블을 (재)생성하지 않는다 — ghost 가 fade 로 사라진 뒤 인메모리 엔트리만 보고 되살아난다.
      if (!isLiveWorktreeDir(info.path)) continue;
      this.ensureWorktreeNode(parentInfo.name, wt.worktreeName, normalizedKey);
      // top-level 노드를 worktree 버블 자식으로 이관 (이미 이관된 경우 no-op)
      this.reparentWorktreeArtifacts(info.name, parentInfo.name, normalizedKey);
      if (wasFresh) logger.info(`Worktree migrated: "${info.name}" → parent "${parentInfo.name}"`);
    }
    // 네임스페이스 prefix 가 라벨에 섞여있는 레거시 노드 라벨 정리
    for (const node of this.nodes.values()) {
      const m = node.label.match(/^wt[0-9a-z]+__(.+)$/);
      if (m) node.label = m[1]!;
    }
    return folded;
  }

  /**
   * 워크트리 하위 폴더로 세워진 프로젝트(§5.7 #26 (B) — 뿌리로 접기 전에 생긴 것)를 걷는다: 그 버블(정상·ghost)과 엔트리를 지우고
   * 살아 있는 뿌리를 등록한다. 그래프만 고친다 — 디스크는 건드리지 않는다.
   */
  private foldWorktreeSubfolderProject(key: string, originalPath: string, worktreeRoot: string): void {
    const node = this.nodes.get(key);
    if (node && (node.bubbleType === 'worktree'
      || (node.bubbleType === 'ghost' && node.ghostInfo?.originalBubbleType === 'worktree'))) {
      this.removeBubble(node.id, { force: true }); // 내부 정리 — 고정 표시가 막으면 엔트리 없는 버블이 남는다
    }
    this.projects.delete(key);
    this.nodeProjectNames.delete(key);
    this.bumpMutationVersion(); // 버블 없이 엔트리만 있던 것도 다음 스냅샷에서 빠지게
    logger.info(`Worktree subfolder project folded into its root: "${key}" -> "${worktreeRoot}"`);
    const rootPath = originalCaseAncestor(originalPath, worktreeRoot);
    if (!this.projects.has(worktreeRoot) && isLiveWorktreeDir(rootPath)) this.registerProject(rootPath);
  }

  /** 마이그레이션 시 구 root 노드만 정리. 과거에 worktree 버블 자식으로 잘못 이관된
   *  top-level 노드는 복구하여 부모/해당 프로젝트 캔버스로 되돌린다. */
  private reparentWorktreeArtifacts(oldName: string, _parentName: string, worktreeBubbleKey: string): void {
    // 구 root 노드 제거
    const oldRootKey = rootKeyFor(oldName);
    if (this.nodes.has(oldRootKey)) {
      this.nodes.delete(oldRootKey);
      this.topLevelPaths.delete(oldRootKey);
      this.nodeProjectNames.delete(oldRootKey);
    }
    // 과거 버그로 worktree 버블의 children 에 잘못 이관된 노드를 top-level 로 복구.
    // 새 훅은 네임스페이스 키로 저장되므로 이 집합에는 비-네임스페이스 키만 남아있다.
    const misplaced = this.childrenMap.get(worktreeBubbleKey);
    if (misplaced) {
      for (const childPath of [...misplaced]) {
        // 네임스페이스 키(`wt<hash>__`)로 시작하는 새 worktree 전용 노드는 유지
        if (childPath.startsWith('wt') && childPath.includes('__')) continue;
        this.topLevelPaths.add(childPath);
        misplaced.delete(childPath);
      }
      if (misplaced.size === 0) this.childrenMap.delete(worktreeBubbleKey);
    }
  }

  /**
   * 루트 폴더 노드 보장. ⚠ 워크트리 프로젝트엔 만들지 않는다(화면 표현은 부모의 워크트리 버블) — 만들었다 스윕(`reparentWorktreeArtifacts()`)이 지우면
   * 부팅 직후 저장본에만 루트가 실려 정상 저장본이 §3.2.1-3 통째-0 가드에 매번 걸린다. 복원 경로는 `graph.projects` 가 비어 있을 수 있어 `info` 를 받는다.
   */
  private ensureRootNode(projectName: string, info?: ProjectInfo): void {
    const key = rootKeyFor(projectName);
    if (this.nodes.has(key)) return;
    const owner = info ?? this.getProjectByName(projectName);
    if (owner?.parentProjectPath) return; // 워크트리 — 부모 캔버스의 워크트리 버블이 대신한다
    this.nodes.set(key, {
      id: `root-${hashString(key)}`,
      label: projectName,
      bubbleType: 'root',
      path: key,
      status: 'idle',
      activity: 0,
      lastActivity: Date.now(),
      childCount: 0,
    });
    this.topLevelPaths.add(key);
  }

  /** projectName으로 ProjectInfo 조회 */
  getProjectByName(name: string): ProjectInfo | undefined {
    for (const info of this.projects.values()) {
      if (info.name === name) return info;
    }
    return undefined;
  }

  /** 등록된 프로젝트 이름 목록 */
  getProjectNames(): string[] {
    return [...this.projects.values()].map((info) => info.name);
  }

  /** 전체 프로젝트 목록 (name → ProjectInfo) */
  getProjects(): Record<string, ProjectInfo> {
    const result: Record<string, ProjectInfo> = {};
    for (const info of this.projects.values()) {
      result[info.name] = info;
    }
    return result;
  }

  /** 정규화된 경로(this.projects 키)로 등록된 ProjectInfo 조회.
   *  Manager 가 인스턴스 루트가 worktree(parentProjectPath 보유)인지 판정하는 데 사용한다. */
  getProjectInfoByPath(normalizedPath: string): ProjectInfo | null {
    return this.projects.get(normalizedPath) ?? null;
  }

  /** 프로젝트 숨기기 — 데이터 보존, 스냅샷에서만 제외 */
  hideProject(name: string): boolean {
    let found = false;
    for (const v of this.projects.values()) {
      if (v.name === name) { found = true; break; }
    }
    if (!found) return false;
    this.hiddenProjects.add(name);
    logger.info(`Project hidden: "${name}"`);
    return true;
  }

  /** 프로젝트 숨기기 해제 — 스냅샷에 다시 포함 */
  showProject(name: string): boolean {
    if (!this.hiddenProjects.has(name)) return false;
    this.hiddenProjects.delete(name);
    logger.info(`Project shown: "${name}"`);
    return true;
  }

  /** 프로젝트가 숨겨져 있는지 확인 */
  isProjectHidden(name: string): boolean {
    return this.hiddenProjects.has(name);
  }

  // ─── 에이전트 설정 ───

  /**
   * §4 (설정 3층) — 그 시점의 **기본값 한 벌**(내장 + 설정 창). 한 스냅샷 안에서 여러 번 겹치므로
   * 전역 옵션의 `updatedAt` 을 열쇠로 캐시한다(설정 창을 고치면 다음 조회에서 저절로 새로 만들어진다).
   */
  private agentDefaultsCache: { key: number; value: AgentConfig } | null = null;
  private currentAgentDefaults(): AgentConfig {
    const defaults = userDefaultsService.get();
    const key = defaults.updatedAt ?? 0;
    if (!this.agentDefaultsCache || this.agentDefaultsCache.key !== key) {
      this.agentDefaultsCache = { key, value: resolveAgentDefaults(defaults, undefined, this.root, HOST_PLATFORM) };
    }
    return this.agentDefaultsCache.value;
  }

  /** 에이전트 설정 조회 — 세 층을 겹친 완성본(없으면 undefined). 안 건드린 칸은 저장분이 아니라 지금의 설정 창에서 온다. */
  getAgentConfig(agentId: string): AgentConfig | undefined {
    const overrides = this.agentConfigOverrides.get(agentId);
    if (!overrides) return undefined;
    const resolved = resolveAgentConfig(overrides, userDefaultsService.get(), this.root, HOST_PLATFORM);
    // 훅으로 잡은 외부 세션의 모델은 관측이 유일한 진실이다(우리가 띄운 것이 아니라 고른 값이 없다).
    //   자기 `model` 을 못 박은 에이전트는 그 뜻이 우선이라 얹지 않는다.
    if (overrides.model === undefined) {
      const detected = this.detectedAgentModels.get(agentId);
      if (detected) resolved.model = detected;
    }
    return resolved;
  }

  /** §4 (설정 3층) — 이 에이전트가 자기 것으로 못 박은 칸만(영속·마이그레이션용). */
  getAgentConfigOverrides(agentId: string): Partial<AgentConfig> | undefined {
    return this.agentConfigOverrides.get(agentId);
  }

  /**
   * §4 (설정 3층) — 저장분에서 오버라이드를 되만든다(복원·병합 공용 — 저장분 모양이 둘이라 한 곳에 둔다). 판올림 전 완성본은 그 시점 기본값과 달랐던 칸만 남긴다.
   * 도구 백필이 먼저다 — 옛 짧은 목록이 "고른 목록"으로 못 박히면 새 도구를 영영 못 받는다. §2.2 — CMD 색도 여기서 옮긴다(생성 때 구워 넣어 상수만 바꾸면 기존 버블이 옛 색에 남는다 — `migrateCmdAgentColor`).
   */
  private readAgentConfigOverrides(
    cp: Pick<ProjectCheckpoint, 'agentConfigs' | 'agentConfigOverrides'>,
  ): Map<string, Partial<AgentConfig>> {
    const out = new Map<string, Partial<AgentConfig>>();
    if (cp.agentConfigOverrides) {
      for (const [id, overrides] of Object.entries(cp.agentConfigOverrides)) {
        out.set(id, migrateCmdAgentColor(backfillAgentTools(dropRetiredAgentConfigFields(overrides))));
      }
      return out;
    }
    const defaults = this.currentAgentDefaults();
    for (const [id, config] of Object.entries(cp.agentConfigs ?? {})) {
      out.set(id, sparsifyAgentConfig(migrateCmdAgentColor(backfillAgentTools(dropRetiredAgentConfigFields(config))), defaults));
    }
    return out;
  }

  /** 에이전트 설정 저장 (사용자 수동 편집) */
  setAgentConfig(agentId: string, config: AgentConfig): void {
    // §5.19 (B) — 준비 중이던 All Model 버블은 모델을 무는 순간 라벨이 모델명으로 바뀐다(`createCustomAgent` 명명의 뒷짝).
    // 사용자가 바꾼 이름은 기본 라벨 모양이 아니라 안 걸린다 — 따로 플래그를 두지 않는다.
    const boundName = config.provider?.modelName?.trim();
    const hadModel = !!this.agentConfigOverrides.get(agentId)?.provider?.modelId;
    if (boundName && config.provider?.modelId && !hadModel) {
      for (const agent of this.agents.values()) {
        if (agent.id !== agentId) continue;
        if (ALL_MODEL_DEFAULT_LABEL_RE.test(agent.label)) this.updateBubbleLabel(agentId, this.uniqueLabel(boundName));
        break;
      }
    }
    // §4 (설정 3층) — 이 버블이 정한 칸만 남긴다(통째 저장하면 그 시점 전역값이 굳어 동기화에서 영구히 빠진다). 저장 직전 값이 기준선이라
    //   이미 못 박은 칸과 이번에 바꾼 칸은 위층과 같아도 남는다 — 위층과만 대조하면 전역·판올림이 바뀔 때 개별 설정이 따라 바뀐다.
    //   엔진이 바뀐 저장은 전 값과 견줄 수 없어 위층 대조만 한다.
    const prevOverrides = this.agentConfigOverrides.get(agentId);
    const baseline = prevOverrides && agentEngineOf(prevOverrides) === agentEngineOf(config)
      ? { overrides: prevOverrides, resolved: this.getAgentConfig(agentId) }
      : undefined;
    const overrides = sparsifyAgentConfig(config, resolveInheritedDefaults(config, userDefaultsService.get(), this.root, HOST_PLATFORM), baseline);
    this.agentConfigOverrides.set(agentId, overrides);
    // §5.1 #3-5 — 링 개수도 이 설정이 정한다. 같은 판의 스냅샷 캐시가 옛 순위를 내지 않게 판을 올린다.
    this.recentUseMemo = null;
    this.bumpMutationVersion();
    // "손댔다"의 판정도 저장분에서 나온다.
    if (hasAgentConfigOverrides(overrides)) this.manuallyConfigured.add(agentId);
    else this.manuallyConfigured.delete(agentId);
    logger.info(`Agent config updated (manual): ${agentId} (pinned=${Object.keys(overrides).length})`);
  }

  /** 전체 에이전트 설정 — 세 층을 겹친 완성본(전선·구버전 저장분용). 권위 있는 저장분은 `getAgentConfigOverridesSnapshot()`. */
  getAgentConfigsSnapshot(): Record<string, AgentConfig> {
    const out: Record<string, AgentConfig> = {};
    for (const agentId of this.agentConfigOverrides.keys()) {
      const resolved = this.getAgentConfig(agentId);
      if (resolved) out[agentId] = resolved;
    }
    return out;
  }

  /** §4 (설정 3층) — 갈라진 칸만 모은 스냅샷(영속 권위). */
  getAgentConfigOverridesSnapshot(): Record<string, Partial<AgentConfig>> {
    return Object.fromEntries(this.agentConfigOverrides);
  }

  /** 훅 이벤트에서 관측한 도구를 기록 */
  recordObservedTool(sessionId: string, toolName: string): void {
    let tools = this.observedTools.get(sessionId);
    if (!tools) { tools = new Set(); this.observedTools.set(sessionId, tools); }
    tools.add(toolName);
  }

  /**
   * §4 (설정 3층) — 훅 버블의 관측 모델을 휘발성 맵에 적고 처음 보는 에이전트 버블에 빈 오버라이드를 연다. ⚠ 여기서 설정을 고치지 마라 —
   * 관측을 저장분에 쓰며 도구를 기본값으로 되돌리면 설정 창 도구 선택이 다음 스냅샷에 덮인다(실측: 전역 11종 · 에이전트 22종).
   */
  private syncDetectedAgentConfigs(enrichedAgents: BubbleData[]): void {
    for (const agent of enrichedAgents) {
      if (agent.bubbleType !== 'agent') continue;
      if (!this.agentConfigOverrides.has(agent.id)) this.agentConfigOverrides.set(agent.id, {});
      // 우리가 띄우는 버블(커스텀·CMD)의 모델은 3층이 정하고 관측은 결과일 뿐이다 — 여기 얹으면 못 박히지 않은 칸(안 건드린 칸 — `sparsifyAgentConfig`)을
      // 지난 턴 관측이 채워 스폰이 그 모델로 나가고 설정 창 기본을 바꿔도 안 따라온다. 관측이 진실인 것은 훅 버블뿐이다.
      if (agent.customCreated) {
        this.detectedAgentModels.delete(agent.id);
        continue;
      }
      // 자기 `model` 을 못 박은 에이전트는 관측으로 덮지 않는다(사용자가 고른 값이 우선).
      if (this.agentConfigOverrides.get(agent.id)?.model !== undefined) continue;
      const detectedModel = parseModelFamily(agent.modelName);
      if (detectedModel) this.detectedAgentModels.set(agent.id, detectedModel);
    }
  }

  /** 프로젝트 제거 — 연관 에이전트/노드/엣지/히스토리 전부 정리 (실제 삭제 필요 시만 사용) */
  removeProject(name: string): boolean {
    // 프로젝트 찾기
    let projectKey: string | null = null;
    for (const [k, v] of this.projects) {
      if (v.name === name) { projectKey = k; break; }
    }
    if (!projectKey) return false;

    // 해당 프로젝트에 속한 세션 ID + 에이전트 ID 수집
    const sessionIds = new Set<string>();
    const agentIds = new Set<string>();
    for (const [sessionId, cwd] of this.sessionCwds) {
      if (normalize(cwd) === projectKey) {
        sessionIds.add(sessionId);
        const agent = this.agents.get(sessionId);
        if (agent) agentIds.add(agent.id);
      }
    }

    // 해당 프로젝트 소속 노드 ID 수집 (엣지 정리용)
    const removedNodeIds = new Set<string>();
    for (const [nodePath, projName] of this.nodeProjectNames) {
      if (projName === name) {
        const node = this.nodes.get(nodePath);
        if (node) removedNodeIds.add(node.id);
      }
    }

    // 엣지 정리 — 제거될 노드/에이전트 참조 엣지 삭제
    const allRemovedIds = new Set([...removedNodeIds, ...agentIds]);
    this.mainEdges.removeByPredicate((e) =>
      allRemovedIds.has(e.source) || allRemovedIds.has(e.target)
    );
    this.innerEdges.removeByPredicate((e) =>
      allRemovedIds.has(e.source) || allRemovedIds.has(e.target)
    );

    // 에이전트 + 관련 데이터 제거
    for (const sessionId of sessionIds) {
      const agent = this.agents.get(sessionId);
      if (agent) {
        for (const [, refs] of this.nodeAgentRefs) refs.delete(agent.id);
        this.agentTurnNodes.delete(agent.id);
        this.recentUse.forgetAgent(agent.id);
        this.promptTurnAgents.delete(agent.id);
        // persistSatellites 노드도 nodes에서 제거 (프로젝트 teardown — §3.5,
        // 핀 보존 안 함: 프로젝트가 사라지면 고아 노드를 남기지 않는다)
        for (const sat of agent.persistSatellites ?? []) {
          this.nodes.delete(sat.path);
          this.existenceMissCount.delete(sat.path);
        }
      }
      this.agents.delete(sessionId);
      this.sessionCwds.delete(sessionId);
      this.pendingTitles.delete(sessionId);
      this.history.dropBashHistory(sessionId);
      this.servers.runningServers.delete(sessionId);
      this.dropSharedCommandState(sessionId);
    }

    // 노드 제거
    for (const [nodePath, projName] of this.nodeProjectNames) {
      if (projName === name) {
        this.nodes.delete(nodePath);
        this.nodeProjectNames.delete(nodePath);
        this.childrenMap.delete(nodePath);
        this.topLevelPaths.delete(nodePath);
        this.satelliteMap.delete(nodePath);
        this.nodeAgentRefs.delete(nodePath);
      }
    }

    // 프로젝트 삭제
    this.hiddenProjects.delete(name);
    this.projects.delete(projectKey);
    if (this.root === projectKey) {
      this.root = this.projects.size > 0 ? this.projects.keys().next().value ?? null : null;
    }

    logger.info(`Project removed: "${name}"`);
    return true;
  }

  agentCount(): number {
    return this.agents.size;
  }

  /** Manager용: agentId가 이 인스턴스에 존재하는지 */
  hasAgentId(agentId: string): boolean {
    for (const a of this.agents.values()) {
      if (a.id === agentId) return true;
    }
    return false;
  }

  /** 캔버스에 실제로 있는 에이전트인가 — 휴지통(§5.10)에 간 것은 사용자가 지운 것이다. */
  hasLiveAgentId(agentId: string): boolean {
    for (const a of this.agents.values()) {
      if (a.id === agentId && !a.trashed) return true;
    }
    return false;
  }

  /** Manager용: nodeId가 이 인스턴스에 존재하는지 */
  hasNodeId(nodeId: string): boolean {
    for (const n of this.nodes.values()) {
      if (n.id === nodeId) return true;
    }
    return false;
  }

  /** 경로 대조 키 — 대소문자를 실제로 무시하는 FS(win32/darwin)에서만 접는다(`shared/pathCase.ts`). win32 만 보지 마라 — mac 기본 APFS 도 대소문자를 안 가린다. */
  private static pathCompareKey(p: string): string {
    return pathKey(path.resolve(p));
  }

  /** Manager용: 이 절대경로가 지금 떠 있는 노드의 경로인지 — §2.1 #5 외부 폴더/파일을 OS 로 열기 판정(루트 경계 가드는 `external_folder` 를 늘 거절한다). 화면에 없으면 false. */
  hasNodeAbsolutePath(absPath: string): boolean {
    const target = ProjectGraph.pathCompareKey(absPath);
    for (const [key, node] of this.nodes) {
      const abs = node.absolutePath ?? this.resolveAbsolutePath(key);
      if (abs && ProjectGraph.pathCompareKey(abs) === target) return true;
    }
    return false;
  }

  /** Manager용: 위성(persistSatellites)에 nodeId가 존재하는지.
   *  위성은 nodes/agents 맵에 없고 agent.persistSatellites 배열에만 있어서 별도 탐색 필요.
   *  이게 없으면 ProjectGraphManager.removeBubble 가드가 위성 ID 를 못 찾아 silent skip 한다. */
  hasSatelliteId(nodeId: string): boolean {
    for (const a of this.agents.values()) {
      if (!a.persistSatellites) continue;
      for (const s of a.persistSatellites) {
        if (s.id === nodeId) return true;
      }
    }
    return false;
  }

  /**
   * Manager용: §5.23 접힌 웹 버블 id 인가(묶기가 켜졌고 주인 에이전트가 이 인스턴스에 있을 때만). 접힌 버블은 노드 장부에 없어 `hasNodeId` 가 늘 false —
   * 이게 없으면 지우기·자리 저장이 버려진다.
   */
  hasWebFoldId(id: string): boolean {
    if (!isWebGroupActive(this.externalView.webGroup)) return false;
    const agentId = webFoldAgentId(id);
    return agentId !== null && this.hasAgentId(agentId);
  }

  /** preserve-pin 여부(§2.4). 대상 없으면 false. */
  isPreservePinnedById(nodeId: string): boolean {
    for (const n of this.nodes.values()) {
      if (n.id === nodeId) return n.preservePinned === true;
    }
    for (const a of this.agents.values()) {
      if (a.id === nodeId) return a.preservePinned === true;
    }
    return false;
  }

  /** 버블 위치 업데이트 (클라이언트 드래그 후 저장) */
  updateBubblePosition(nodeId: string, x: number, y: number): boolean {
    // 위성 버블 위치
    if (nodeId.startsWith('sat-')) {
      this.updateBubblePositionsBatch([{ id: nodeId, x, y }]);
      return true;
    }
    // §5.23 접힌 웹 버블 — 노드 장부에 없으므로 자리를 따로 들고 있다가 다음 스냅샷에 입힌다.
    if (this.hasWebFoldId(nodeId)) {
      this.updateBubblePositionsBatch([{ id: nodeId, x, y }]);
      return true;
    }
    // 에이전트에서 찾기
    for (const agent of this.agents.values()) {
      if (agent.id === nodeId) {
        // §5.10 — 휴지통 에이전트는 원래 캔버스 좌표 보존(복구 시 제자리 복귀). 갱신 무시.
        if (agent.trashed) return true;
        this.updateBubblePositionsBatch([{ id: nodeId, x, y }]);
        return true;
      }
    }
    // 노드에서 찾기
    for (const node of this.nodes.values()) {
      if (node.id === nodeId) {
        this.updateBubblePositionsBatch([{ id: nodeId, x, y }]);
        return true;
      }
    }
    logger.warn(`updateBubblePosition: node not found — id="${nodeId}"`);
    return false;
  }

  /** 버블 위치 일괄 업데이트 (물리 엔진 위치 저장 — 히스토리 미기록) */
  updateBubblePositionsBatch(positions: Array<{ id: string; x: number; y: number }>): boolean {
    // id → BubbleData 역인덱스 (agents는 sessionId 키라 순회 필요)
    const idMap = new Map<string, BubbleData>();
    for (const a of this.agents.values()) idMap.set(a.id, a);
    for (const n of this.nodes.values()) idMap.set(n.id, n);

    let changed = false;
    // A repeated id has last-write-wins semantics, without falsely treating a
    // round trip back to the saved coordinates as a mutation.
    const finalPositions = new Map(positions.map((position) => [position.id, position]));
    for (const { id, x, y } of finalPositions.values()) {
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (id.startsWith('sat-')) {
        const prior = this.satellitePositions.get(id);
        if (prior?.x === x && prior.y === y) continue;
        this.satellitePositions.set(id, { x, y });
      } else if (this.hasWebFoldId(id)) {
        // §5.23 접힌 웹 버블 — 노드 장부 밖의 보기라 자리만 따로 둔다(`updateBubblePosition` 과 같은 규칙).
        const prior = this.externalView.webFoldPositions.get(id);
        if (prior?.x === x && prior.y === y) continue;
        this.externalView.webFoldPositions.set(id, { x, y });
      } else {
        const bubble = idMap.get(id);
        if (!bubble) continue;
        // §5.10 — 휴지통 에이전트의 위치는 "버려지기 전 캔버스 좌표"다. 휴지통 내부 뷰의 임시 배치가
        //   여기로 흘러들면 복구해도 제자리로 못 돌아가므로 trashed 동안엔 위치 갱신을 받지 않는다.
        if (bubble.trashed) continue;
        if (bubble.position?.x === x && bubble.position.y === y) continue;
        bubble.position = { x, y };
      }
      changed = true;
    }
    // Positions are present in cached snapshots and in dirty checkpoints. Only
    // a real change invalidates them; a periodic unchanged upload does no work.
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /** 버블 라벨 변경 (사용자 수동 지정) */
  updateBubbleLabel(nodeId: string, label: string): void {
    for (const agent of this.agents.values()) {
      if (agent.id === nodeId) {
        this.customLabels.set(nodeId, label);
        agent.label = label;
        // §3.2 스냅샷 캐시 — 이름을 바꿔 놓고 판을 올리지 않으면 곧바로 이어지는 broadcast 가
        //   **옛 이름을 실은 캐시**를 그대로 내보낸다(TTL 이 지나야 제 이름이 뜬다). 바뀐 이름은
        //   저장돼야 하는 상태이기도 해서, 판 올림이 체크포인트 저장 판정까지 함께 맞춘다.
        this.bumpMutationVersion();
        return;
      }
    }
  }

  /** agent ID → session ID 조회 */
  findSessionByAgentId(agentId: string): string | null {
    for (const [sessionId, agent] of this.agents) {
      if (agent.id === agentId) return sessionId;
    }
    return null;
  }

  /** sessionId → BubbleData 조회 */
  getAgentBySession(sessionId: string): BubbleData | null {
    return this.agents.get(sessionId) ?? null;
  }

  /** sessionId → agentId 역방향 조회 */
  findAgentIdBySession(sessionId: string): string | null {
    return this.agents.get(sessionId)?.id ?? null;
  }

  /** 현재 등록된 세션 ID 목록 (customCreated·pipeline 합성 세션 제외 — 실제 Claude CLI 세션만) */
  getSessionIds(): string[] {
    const ids: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.customCreated) continue;
      if (agent.pipelineParentId) continue;
      // 커스텀 합성 키는 CLI 세션 파일이 없어 생존 판정에 넣으면 **항상 죽은 것**으로 나온다 — 버블 주인이
      //   누구든 판정 대상이 아니다(§3.5 — 다른 인스턴스에 잘못 찍힌 사본이 2초마다 지워지며 공유 큐를 쓸던 고리).
      if (isCustomSessionKey(sessionId)) continue;
      ids.push(sessionId);
    }
    return ids;
  }

  /** 현재 이 인스턴스에 살아있는 커스텀 에이전트의 sessionId 집합.
   *  복구 목록 계산(이미 캔버스에 있는 것은 "복구 대상" 제외) + B 진단(worktree/hidden 인스턴스에
   *  커스텀이 섞여 라이브에서 빠지는 케이스 탐지)에 공용. */
  getCustomAgentSessionIds(): string[] {
    const ids: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.customCreated) ids.push(sessionId);
    }
    return ids;
  }

  // §5.10 — 구 restoreCustomAgentBubble(C 복구)은 휴지통(restoreTrashedAgent)이 후신이 되어 제거됨.

  /** sessionId → cwd 조회 (서브에이전트 세션 ID도 부모 cwd로 해석) */
  getAgentCwd(sessionId: string): string | null {
    const direct = this.sessionCwds.get(sessionId);
    if (direct) return direct;
    // 서브에이전트 세션 ID → 부모 에이전트 cwd fallback
    for (const subs of subAgentManager.getAllSubsFlat()) {
      if (subs.sessionId === sessionId) {
        const parentCwd = this.sessionCwds.get(subs.parentAgentId);
        if (parentCwd) return parentCwd;
        // parentAgentId가 agentId일 수 있음 — agents Map에서 path로 조회
        for (const [path, agent] of this.agents) {
          if (agent.id === subs.parentAgentId) {
            return this.sessionCwds.get(path) ?? null;
          }
        }
      }
    }
    return null;
  }

  /** 캔버스에서 사용자가 직접 커스텀 에이전트 생성 */
  createCustomAgent(
    label: string,
    position?: { x: number; y: number },
    projectName?: string | null,
    options?: { executionMode?: ExecutionMode; provider?: AgentProvider; cliKind?: CmdCliKind },
  ): BubbleData {
    this.agentCounter += 1;
    const sessionId = `${CUSTOM_SESSION_KEY_PREFIX}${Date.now().toString(36)}-${this.agentCounter}-${idTail()}`;
    // §4 — CMD(인터랙티브 터미널) 에이전트는 생성 시점에 executionMode + 구분 색 + 이름을 굽는다.
    const cmdMode = options?.executionMode === 'interactive-terminal';
    // §5.25 (B-1) — 우클릭 Codex 칸의 "Codex CMD". 같은 CMD 버블이 셸에 `codex` 를 채우도록
    //   `cliKind` 를 태어날 때 남긴다. CMD 가 아니면 버린다 — 헤드리스 스폰은 그 칸을 읽지 않는다.
    //   `claude` 는 표의 기본 행이라 남기지 않는다(설정 창도 같은 규약으로 저장한다).
    const cmdCliKind = cmdMode && options?.cliKind && options.cliKind !== 'claude' ? options.cliKind : undefined;
    // §5.19 (C) — All Model(로컬 LLM) 버블 — 라벨 주인공은 모델명이다. §5.25 (B) — 코덱스도 같은 `provider` 축이라 엔진별로 가른다
    // (있기만 하면 로컬로 보면 코덱스 버블이 `All Model N` 으로 태어난다).
    const providerKind = options?.provider?.kind;
    const localMode = providerKind === 'local-llama';
    const codexMode = providerKind === 'codex-cli';
    const providerName = options?.provider?.modelName?.trim();
    const baseName = label
      || (localMode ? (providerName || `All Model ${this.agentCounter}`)
        : codexMode ? (providerName || `Codex Agent ${this.agentCounter}`)
        // 엔진 축이 없으면 클로드다. "Custom" 은 엔진이 하나뿐이던 시절의 이름이라
        // 지금은 무엇으로 도는지를 말해 주지 않는다(§5.25 (B) 세 형제 규약).
        : cmdCliKind === 'codex' ? `Codex CMD ${this.agentCounter}`
        : `${cmdMode ? 'CMD' : 'Claude'} Agent ${this.agentCounter}`);
    const uniqueName = this.uniqueLabel(baseName);
    const agent: BubbleData = {
      id: `agent-${hashString(sessionId)}`,
      label: uniqueName,
      bubbleType: 'agent',
      path: sessionId,
      status: 'idle',
      activity: 0,
      lastActivity: Date.now(),
      customCreated: true,
      position,
    };
    this.agents.set(sessionId, agent);
    // §4 (설정 3층) — 신규 에이전트는 아무것도 복사하지 않고 빈 오버라이드로 태어난다(전역값을 베끼면 설정 창 변경이 영영 안 닿는다).
    // 태어날 때 갖는 것은 위층이 못 정하는 정체성뿐 — executionMode 는 userDefaults 에서 상속 ❌(CMD 는 우클릭 명시 options 로만), §5.19 provider 도 명시된 것만.
    this.agentConfigOverrides.set(agent.id, {
      ...(cmdMode ? { executionMode: 'interactive-terminal' as const, color: CMD_AGENT_COLOR } : {}),
      ...(cmdCliKind ? { cliKind: cmdCliKind } : {}),
      ...(localMode && options?.provider ? { provider: options.provider, color: LOCAL_AGENT_COLOR } : {}),
      // Codex도 provider 축 자체가 정체성이다. 이 값을 남기지 않으면 전역 Claude 기본 설정을
      // 상속해 버려, Codex Agent가 화면에서 `CLAUDE / opus`로 보이고 Claude runner로 실행된다.
      ...(codexMode && options?.provider ? { provider: options.provider, color: CODEX_AGENT_COLOR } : {}),
    });
    // activeProject name → 해당 프로젝트의 원본 cwd 조회
    const cwd = this.resolveProjectCwd(projectName ?? null);
    if (cwd) {
      this.sessionCwds.set(sessionId, cwd);
      this.registerProject(cwd);
    }
    return agent;
  }

  /** §5.3 #10-2 — Auto Agent 메타 버블(`bubbleType='auto'`). 자연어 요청으로 서브 커스텀 에이전트 군을 spawn 하는 일만 한다. customCreated=true — 영속·삭제 cascade 경로를 재사용한다. */
  createAutoAgent(label: string, position?: { x: number; y: number }, projectName?: string | null): BubbleData {
    this.agentCounter += 1;
    const sessionId = `auto-${Date.now().toString(36)}-${this.agentCounter}-${idTail()}`;
    const baseName = label || `Auto Agent ${this.agentCounter}`;
    const uniqueName = this.uniqueLabel(baseName);
    const agent: BubbleData = {
      id: `agent-${hashString(sessionId)}`,
      label: uniqueName,
      bubbleType: 'auto',
      path: sessionId,
      status: 'idle',
      activity: 0,
      lastActivity: Date.now(),
      customCreated: true,
      position,
    };
    this.agents.set(sessionId, agent);
    const cwd = this.resolveProjectCwd(projectName ?? null);
    if (cwd) {
      this.sessionCwds.set(sessionId, cwd);
      this.registerProject(cwd);
    }
    // 초기 빈 요약 슬롯 — 사용자가 메시지 보내기 전까지 phase='idle'
    this.autoRuns.autoAgentSummaries.set(sessionId, {
      autoAgentId: sessionId,
      complexity: 'low',
      topology: 'autopilot',
      spawnedAgentIds: [],
      entryAgentId: '',
      userRequest: '',
      phase: 'idle',
      startedAt: Date.now(),
      askQuestionsEnabled: true,
    });
    return agent;
  }

  // 자동 에이전트 실행(§5.3 #10-3) — projectGraph/autoAgentRuns.ts
  getAutoAgentSummary(autoAgentId: string): AutoAgentSummary | null { return this.autoRuns.getAutoAgentSummary(autoAgentId); }
  setAutoAgentSummary(autoAgentId: string, summary: AutoAgentSummary): void { this.autoRuns.setAutoAgentSummary(autoAgentId, summary); }
  updateAutoAgentSummary(autoAgentId: string, patch: Partial<AutoAgentSummary>): AutoAgentSummary | null { return this.autoRuns.updateAutoAgentSummary(autoAgentId, patch); }
  getAutoAgentSummaries(): Record<string, AutoAgentSummary> { return this.autoRuns.getAutoAgentSummaries(); }
  createAutoAgentRun(...args: Parameters<AutoAgentRuns['createAutoAgentRun']>): ReturnType<AutoAgentRuns['createAutoAgentRun']> { return this.autoRuns.createAutoAgentRun(...args); }
  getAutoAgentRun(runId: string): AutoAgentRun | null { return this.autoRuns.getAutoAgentRun(runId); }
  getActiveAutoAgentRun(autoAgentId: string): AutoAgentRun | null { return this.autoRuns.getActiveAutoAgentRun(autoAgentId); }
  appendVerificationAttempt(runId: string, attempt: Omit<VerificationAttempt, 'id' | 'ok'>): AutoAgentRun | null { return this.autoRuns.appendVerificationAttempt(runId, attempt); }
  consumeAutoAgentRework(runId: string): { run: AutoAgentRun; withinBudget: boolean } | null { return this.autoRuns.consumeAutoAgentRework(runId); }
  closeAutoAgentRun(runId: string, desired: AutoAgentRunStatus, escalation?: EscalationReason): AutoAgentRun | null { return this.autoRuns.closeAutoAgentRun(runId, desired, escalation); }
  setAutoAgentRunVerdict(runId: string, verdict: AutoAgentRun['lastVerdict'], reason?: string): AutoAgentRun | null { return this.autoRuns.setAutoAgentRunVerdict(runId, verdict, reason); }

  // 에이전트 카드(§4) — projectGraph/agentCards.ts
  addAgentReport(report: AgentReport): void { this.cards.addAgentReport(report); }
  getAgentReportsRecord(): Record<string, AgentReport[]> | undefined { return this.cards.getAgentReportsRecord(); }
  setAgentMemos(agentId: string, memos: SessionMemo[]): boolean { return this.cards.setAgentMemos(agentId, memos); }
  markCanvasMemoDeleted(project: string, id: string): void { this.cards.markCanvasMemoDeleted(project, id); }
  getDeletedCanvasMemoIds(project: string): string[] { return this.cards.getDeletedCanvasMemoIds(project); }
  getCanvasMemos(project: string): SessionMemo[] { return this.cards.getCanvasMemos(project); }
  setCanvasMemos(project: string, memos: SessionMemo[]): void { this.cards.setCanvasMemos(project, memos); }
  getAgentMemos(agentId: string): SessionMemo[] { return this.cards.getAgentMemos(agentId); }
  getAgentMemosRecord(): Record<string, SessionMemo[]> | undefined { return this.cards.getAgentMemosRecord(); }

  // 자동화 설정 — 정독 · 자동 목표 · 오케스트라 · 설정 다듬기 — projectGraph/automationSettings.ts
  getOrchestraSummary(): Record<string, OrchestraSummary> | undefined { return this.automation.getOrchestraSummary(); }

  // 세션 사이의 메시지와 겹쳐 쓰기 — projectGraph/sessionMessages.ts
  sweepSessionMessages(now?: number): boolean { return this.messages.sweepSessionMessages(now); }

  // 자동화 설정 — 정독 · 자동 목표 · 오케스트라 · 설정 다듬기 — projectGraph/automationSettings.ts
  getAutoGoalSummary(): Record<string, AutoGoalSummary> | undefined { return this.automation.getAutoGoalSummary(); }

  /** §9 (2b) — 스냅샷 통째 캐시만 비우는 창구(슬라이스 소스는 안 건드린다). 슬라이스 memo 가 소스 버전으로만 다시 도는지 재는 시험이 이것에 기댄다. */
  invalidateSnapshotCache(): void {
    this.bumpMutationVersion();
  }

  // 에이전트 카드(§4) — projectGraph/agentCards.ts
  addAgentQuestions(q: AgentQuestions): void { this.cards.addAgentQuestions(q); }
  addAgentReview(review: AgentReview): void { this.cards.addAgentReview(review); }
  getAgentReviewsRecord(): Record<string, AgentReview[]> | undefined { return this.cards.getAgentReviewsRecord(); }
  rememberTeamReview(agentId: string, cardId: string, location: NonNullable<AgentReview['teamReview']>): boolean { return this.cards.rememberTeamReview(agentId, cardId, location); }
  addAgentList(list: AgentList): void { this.cards.addAgentList(list); }
  setAgentFeedback(feedback: AgentFeedback): void { this.cards.setAgentFeedback(feedback); }
  removeAgentFeedback(agentId: string, targetType: string, targetId: string): boolean { return this.cards.removeAgentFeedback(agentId, targetType, targetId); }
  getAgentFeedbacksForAgent(agentId: string): AgentFeedback[] { return this.cards.getAgentFeedbacksForAgent(agentId); }

  // 세션 반복 실행(§5.5 #17-11) — projectGraph/sessionLoops.ts
  getSessionLoop(subAgentId: string): SessionLoop | undefined { return this.loops.getSessionLoop(subAgentId); }
  setSessionLoop(loop: SessionLoop): void { this.loops.setSessionLoop(loop); }
  updateSessionLoop(subAgentId: string, patch: Partial<SessionLoop>): SessionLoop | undefined { return this.loops.updateSessionLoop(subAgentId, patch); }
  deleteSessionLoop(subAgentId: string): boolean { return this.loops.deleteSessionLoop(subAgentId); }
  getSessionLoopsForAgent(agentId: string): SessionLoop[] { return this.loops.getSessionLoopsForAgent(agentId); }
  deleteSessionLoopsForAgent(agentId: string): string[] { return this.loops.deleteSessionLoopsForAgent(agentId); }
  getSessionLoopsRecord(): Record<string, SessionLoop> | undefined { return this.loops.getSessionLoopsRecord(); }

  // 검증 실행과 시연 — projectGraph/verificationRecords.ts
  getVerificationRuns(subAgentId: string): VerificationRun[] { return this.verifications.getVerificationRuns(subAgentId); }
  getActiveVerificationRun(subAgentId: string): VerificationRun | undefined { return this.verifications.getActiveVerificationRun(subAgentId); }
  addVerificationRun(run: VerificationRun): VerificationRun { return this.verifications.addVerificationRun(run); }
  findVerificationRun(runId: string): VerificationRun | undefined { return this.verifications.findVerificationRun(runId); }
  updateVerificationRun(runId: string, patch: Partial<VerificationRun>): VerificationRun | undefined { return this.verifications.updateVerificationRun(runId, patch); }
  deleteVerificationRun(runId: string): boolean { return this.verifications.deleteVerificationRun(runId); }
  deleteVerificationRunsForAgent(agentId: string): number { return this.verifications.deleteVerificationRunsForAgent(agentId); }
  getVerificationRunsRecord(): Record<string, VerificationRun[]> | undefined { return this.verifications.getVerificationRunsRecord(); }
  getVerificationDemos(subAgentId: string): VerificationDemo[] { return this.verifications.getVerificationDemos(subAgentId); }
  addVerificationDemo(demo: VerificationDemo): VerificationDemo[] { return this.verifications.addVerificationDemo(demo); }
  findVerificationDemo(demoId: string): VerificationDemo | undefined { return this.verifications.findVerificationDemo(demoId); }
  updateVerificationDemo(demoId: string, patch: Partial<VerificationDemo>): VerificationDemo | undefined { return this.verifications.updateVerificationDemo(demoId, patch); }
  deleteVerificationDemo(demoId: string): VerificationDemo | undefined { return this.verifications.deleteVerificationDemo(demoId); }
  deleteVerificationDemosForAgent(agentId: string): VerificationDemo[] { return this.verifications.deleteVerificationDemosForAgent(agentId); }

  // 컨텍스트 출처 끄기(§5.5 #17-28) — projectGraph/contextOverrides.ts
  setContextOverride(...args: Parameters<ContextOverrideStore['setContextOverride']>): ReturnType<ContextOverrideStore['setContextOverride']> { this.overrides.setContextOverride(...args); }
  clearContextOverrides(scope: { level: ContextScopeLevel; projectKey?: string; subAgentId?: string; agentId?: string }): boolean { return this.overrides.clearContextOverrides(scope); }
  deleteContextOverridesForSession(subAgentId: string): boolean { return this.overrides.deleteContextOverridesForSession(subAgentId); }
  deleteContextOverridesForAgent(agentId: string): boolean { return this.overrides.deleteContextOverridesForAgent(agentId); }
  getContextOverrides(filter?: { projectKey?: string; agentIds?: Set<string> }): ContextOverrides | undefined { return this.overrides.getContextOverrides(filter); }

  // 세션 목표(§5.5 #17-17) — projectGraph/sessionGoals.ts
  getSessionGoal(subAgentId: string): SessionGoal | undefined { return this.goals.getSessionGoal(subAgentId); }
  setSessionGoal(...args: Parameters<SessionGoals['setSessionGoal']>): ReturnType<SessionGoals['setSessionGoal']> { return this.goals.setSessionGoal(...args); }
  noteSessionGoalProgress(...args: Parameters<SessionGoals['noteSessionGoalProgress']>): ReturnType<SessionGoals['noteSessionGoalProgress']> { return this.goals.noteSessionGoalProgress(...args); }
  syncSessionGoalFromPlan(...args: Parameters<SessionGoals['syncSessionGoalFromPlan']>): ReturnType<SessionGoals['syncSessionGoalFromPlan']> { return this.goals.syncSessionGoalFromPlan(...args); }
  seedSessionGoalFromCommand(subAgentId: string, input: { agentId: string; command: string }): SessionGoal | undefined { return this.goals.seedSessionGoalFromCommand(subAgentId, input); }
  deleteSessionGoal(subAgentId: string): boolean { return this.goals.deleteSessionGoal(subAgentId); }
  getSessionGoalsForAgent(agentId: string): SessionGoal[] { return this.goals.getSessionGoalsForAgent(agentId); }
  deleteSessionGoalsForAgent(agentId: string): string[] { return this.goals.deleteSessionGoalsForAgent(agentId); }
  getSessionGoalsRecord(): Record<string, SessionGoal> | undefined { return this.goals.getSessionGoalsRecord(); }
  setUserGoalSteps(subAgentId: string, raw: GoalStepInput[]): SessionGoal | undefined { return this.goals.setUserGoalSteps(subAgentId, raw); }
  setGoalStepKind(subAgentId: string, stepId: string, kind: string | null): SessionGoal | undefined { return this.goals.setGoalStepKind(subAgentId, stepId, kind); }

  // 목표 단계의 그림 종류(§5.5 #17-17) — projectGraph/visualKinds.ts
  getVisualKindKeys(): string[] { return this.kinds.getVisualKindKeys(); }
  getVisualKindsRecord(): Record<string, VisualKindCard> | undefined { return this.kinds.getVisualKindsRecord(); }
  upsertVisualKind(...args: Parameters<VisualKinds['upsertVisualKind']>): ReturnType<VisualKinds['upsertVisualKind']> { return this.kinds.upsertVisualKind(...args); }
  setGoalActionPinned(id: string, pinned: boolean): boolean { return this.kinds.setGoalActionPinned(id, pinned); }
  setVisualKindPinned(key: string, pinned: boolean): VisualKindCard | undefined { return this.kinds.setVisualKindPinned(key, pinned); }
  setVisualKindTrashed(key: string, trashed: boolean): VisualKindCard | undefined { return this.kinds.setVisualKindTrashed(key, trashed); }

  /** 캔버스에서 파이프라인 에이전트 생성 (부모 1 + 자식 4 원자적 생성) */
  createPipeline(
    type: PipelineType,
    label: string,
    position?: { x: number; y: number },
    projectName?: string | null,
  ): BubbleData {
    const result = pipelineManager.create(type, label, position);
    // 부모를 agents Map에 등록 (스냅샷에 포함되도록)
    this.agents.set(result.parent.path, result.parent);
    // 자식들도 agents Map에 등록
    for (const child of result.children) {
      this.agents.set(child.path, child);
    }
    // 프로젝트 연결
    const cwd = this.resolveProjectCwd(projectName ?? null);
    if (cwd) {
      this.sessionCwds.set(result.parent.path, cwd);
      this.registerProject(cwd);
    }
    return result.parent;
  }

  /** projectName → 원본 cwd 조회 (projects Map에서 이름으로 검색) */
  private resolveProjectCwd(projectName: string | null): string | null {
    if (projectName) {
      for (const info of this.projects.values()) {
        if (info.name === projectName) return info.path;
      }
    }
    // fallback: 첫 번째 프로젝트 or root
    const first = [...this.projects.values()][0];
    if (first?.path) return first.path;
    // projects 가 비어도(부팅 초기) primary/root 로 폴백해 늘 cwd 를 낸다 — null 이면 createCustomAgent 가 sessionCwds 등록을 건너뛰어 다음 저장 때 그 에이전트가 사라진다(§3.2.1).
    return this.getPrimaryProject()?.path ?? this.root ?? null;
  }

  /** §3.2.1-3 — 묘비 기록 + 상한(`DELETED_AGENT_TOMBSTONE_MAX`, 넘치면 가장 오래된 것부터). sessionId 는 전역 유니크라 안전하게 prune 할 길이 없어 상한만 둔다. */
  private addTombstone(sessionId: string): void {
    this.deletedCustomAgents.add(sessionId);
    while (this.deletedCustomAgents.size > DELETED_AGENT_TOMBSTONE_MAX) {
      const oldest = this.deletedCustomAgents.values().next().value;
      if (oldest === undefined) break;
      this.deletedCustomAgents.delete(oldest);
    }
  }

  // ─── §5.10 (J) — 커스텀 에이전트 휴지통 ───

  /** 커스텀 에이전트를 휴지통으로 — identity 보존을 위해 Map·묘비는 두고 `trashed`/`trashedAt` 만 세운다(묘비는 영구 삭제 때만 — §3.2.1 급감 가드). 활성은 idle 로. 반환=성공 여부. */
  trashCustomAgent(sessionId: string): boolean {
    const agent = this.agents.get(sessionId);
    if (!agent || !agent.customCreated) return false;
    if (agent.trashed) return true;
    const wasActive = agent.status === 'active';
    agent.trashed = true;
    agent.trashedAt = Date.now();
    agent.status = 'idle';
    agent.fadeStartedAt = undefined;
    // 활성 참조·엣지 정리(휴지통 버블은 그래프 활동에서 빠진다).
    const activeIds = this.getActiveAgentIds(agent.id);
    this.removeAgentRefs(agent.id, activeIds, { wasActive });
    this.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.innerEdges.removeAgentRefs(agent.id, activeIds);
    this.bumpMutationVersion();
    logger.info(`Custom agent trashed: "${agent.label}" (${sessionId.slice(0, 8)})`);
    return true;
  }

  /** 버블 id(에이전트 id) 로 휴지통 이동 — 매칭되는 커스텀 에이전트 세션을 찾아 trashCustomAgent 위임. */
  trashCustomAgentByBubbleId(bubbleId: string): boolean {
    for (const [sid, agent] of this.agents) {
      if (agent.id === bubbleId && agent.customCreated) return this.trashCustomAgent(sid);
    }
    return false;
  }

  /**
   * 세션 키(`custom-…`) 또는 버블 id(`agent-…`) 로 커스텀 에이전트의 세션 키를 해소.
   * 클라(DetailPanel)는 선택된 **버블 id** 만 들고 있어서 세션 키를 모른다 — 두 형태를 모두 받는다.
   */
  resolveCustomAgentSessionId(idOrSessionId: string): string | null {
    const direct = this.agents.get(idOrSessionId);
    if (direct?.customCreated) return idOrSessionId;
    const normalized = satelliteSourceNodeId(idOrSessionId);
    for (const [sid, agent] of this.agents) {
      if (agent.customCreated && agent.id === normalized) return sid;
    }
    return null;
  }

  /** 휴지통에서 복구 — trashed 플래그 해제(identity·설정·개별 기억 그대로). 반환=성공 여부. */
  restoreTrashedAgent(sessionIdOrBubbleId: string): boolean {
    const sessionId = this.resolveCustomAgentSessionId(sessionIdOrBubbleId);
    if (!sessionId) return false;
    const agent = this.agents.get(sessionId);
    if (!agent || !agent.customCreated) return false;
    if (!agent.trashed) return false;
    agent.trashed = undefined;
    agent.trashedAt = undefined;
    this.bumpMutationVersion();
    logger.info(`Custom agent restored from trash: "${agent.label}" (${sessionId.slice(0, 8)})`);
    return true;
  }

  /** 휴지통 에이전트 영구 삭제 — removeBubble 커스텀 분기(묘비 기록)에 위임한다. 확인 팝업 승인 뒤 REST 에서만 부른다. 반환=성공 여부. */
  permanentlyDeleteTrashedAgent(sessionIdOrBubbleId: string): boolean {
    const sessionId = this.resolveCustomAgentSessionId(sessionIdOrBubbleId);
    if (!sessionId) return false;
    const agent = this.agents.get(sessionId);
    if (!agent || !agent.customCreated) return false;
    // 휴지통에 있는 것만 지운다(복구 경로와 대칭) — 아니면 일괄 삭제(`POST /api/trash/purge`)로 흘러든 살아 있는 에이전트가 휴지통 없이 묘비까지 남기며 사라진다.
    if (!agent.trashed) return false;
    const agentId = agent.id;
    // 영구 삭제한 에이전트의 sub-streams jsonl 을 지운다 — 묘비로 되살아날 수 없는 이 경로에서만(복구 경로엔 배선 ❌).
    try { subAgentManager.purgeAgentStreams(agentId); } catch { /* best effort */ }
    // removeBubble 커스텀 분기 = agents.delete + addTombstone + 엣지/콘티 cascade.
    this.removeBubble(agentId, { force: true, purgeTaskEdges: true });
    return true;
  }

  /** 이 그래프가 소유한 휴지통(trashed) 커스텀 에이전트 목록(내부 뷰용). */
  getTrashedCustomAgents(): BubbleData[] {
    const out: BubbleData[] = [];
    for (const agent of this.agents.values()) {
      if (agent.customCreated && agent.trashed) out.push(agent);
    }
    return out;
  }

  /** 버블 삭제(노드 ID). 에이전트는 다시 쓰면 재생성, 루트는 삭제 불가. `purgeTaskEdges` 는 사용자 명시 삭제만 true — 자동 disappear/만료는 Task Edge 를 dormant 로 보존한다. */
  removeBubble(nodeId: string, opts: { force?: boolean; purgeTaskEdges?: boolean } = {}): void {
    // 클라이언트가 위성을 렌더할 때 ID 에 'sat-' prefix 를 붙임([satellite.ts]).
    // 서버 측 위성 원본 ID 와 매칭되도록 strip — 안 그러면 iframe/file 위성 Delete 가
    // silent skip 된다.
    nodeId = satelliteSourceNodeId(nodeId);

    // 루트 버블은 삭제 금지
    for (const node of this.nodes.values()) {
      if (node.id === nodeId && node.bubbleType === 'root') {
        logger.info(`Bubble removal blocked: root node "${node.label}" cannot be deleted`);
        return;
      }
    }

    // preserve-pin 가드(§2.4) — force=true(내부 이관/리네임) 외엔 삭제 거부
    if (!opts.force) {
      for (const node of this.nodes.values()) {
        if (node.id === nodeId && node.preservePinned) {
          logger.info(`Bubble removal blocked: "${node.label}" is preserve-pinned`);
          return;
        }
      }
      for (const agent of this.agents.values()) {
        if (agent.id === nodeId && agent.preservePinned) {
          logger.info(`Bubble removal blocked: agent "${agent.label}" is preserve-pinned`);
          return;
        }
      }
    }

    // iframe 위성 삭제 — 에이전트의 persistSatellites에서 제거 + dismissed 기록
    for (const [sessionId, agent] of this.agents) {
      if (!agent.persistSatellites) continue;
      const idx = agent.persistSatellites.findIndex(
        (s) => s.id === nodeId && s.bubbleType === 'iframe',
      );
      if (idx < 0) continue;
      const sat = agent.persistSatellites[idx]!;
      agent.persistSatellites.splice(idx, 1);
      // 포트 추출 → dismissed 기록 (새 Bash 훅이 들어오기 전까진 재생성 금지)
      const port = sat.url?.match(/:(\d+)(?:\/|$)/)?.[1];
      if (port) {
        let ports = this.iframes.dismissedIframes.get(sessionId);
        if (!ports) { ports = new Set(); this.iframes.dismissedIframes.set(sessionId, ports); }
        ports.add(parseInt(port, 10));
      }
      if (sat.shellId) this.shellWatcher.stop(sat.shellId);
      logger.info(`Bubble removed: iframe "${sat.label}" (port ${port ?? '?'} dismissed)`);
      return;
    }

    // 에이전트 삭제
    for (const [sessionId, agent] of this.agents) {
      if (agent.id === nodeId) {
        // §3.2.1-3 — 커스텀 에이전트의 명시 삭제는 묘비에 기록한다 — 없으면 identity.json shrink guard 가 복원 실패로 오인해 막아 재시작 때 유령으로 부활한다.
        if (agent.customCreated) this.addTombstone(sessionId);
        this.agents.delete(sessionId);
        this.sessionCwds.delete(sessionId);
        this.pendingTitles.delete(sessionId);
        const activeIds = this.getActiveAgentIds(agent.id);
        this.mainEdges.removeAgentRefs(agent.id, activeIds);
        this.innerEdges.removeAgentRefs(agent.id, activeIds);
        // 버블 자체가 사라지는 유일한 경로 → 소유 기록에서도 이 id 를 지운다(`forget`).
        // 다른 경로(강등·휴지통)는 기록을 남겨야 확인 dismiss 가 걷을 대상을 안다.
        this.removeAgentRefs(agent.id, activeIds, { forget: true, wasActive: agent.status === 'active' });
        // 사용자 삭제 → 버블이 사라지므로 해당 엣지도 완전 제거(고아 엣지 방지)
        this.mainEdges.removeByPredicate((e) => e.source === agent.id || e.target === agent.id);
        this.innerEdges.removeByPredicate((e) => e.source === agent.id || e.target === agent.id);
        // Task Edge 는 사용자 산출물 — 명시 삭제(purgeTaskEdges)에서만 지우고, 자동 disappear/만료에는 보존해 에이전트가 돌아오면 다시 잇는다.
        if (opts.purgeTaskEdges) {
          for (const [tid, te] of this.edges.taskEdges) {
            if (te.sourceAgentId === agent.id || te.targetAgentId === agent.id) {
              this.edges.taskEdges.delete(tid);
            }
          }
        }
        // 에이전트 영구 위성 노드 제거(preserve-pin 보존 — §2.4)
        this.dropAgentSatellites(agent, `removeBubble agent=${agent.id}`);
        // §5.3 #28 — 콘티 cascade
        const removedContis: string[] = [];
        for (const [cid, c] of this.contiBoards.contis) {
          if (c.agentId === agent.id) {
            this.contiBoards.contis.delete(cid);
            removedContis.push(cid);
          }
        }
        if (removedContis.length > 0) {
          logger.info(`Cascaded ${removedContis.length} conti(s) for removed agent "${agent.label}"`);
        }
        // §5.3 #28 (L) — 콘티 작업 트래커 cascade
        this.contiBoards.activeContiWork.delete(agent.id);
        // 메모리 누수 방지 — 사용자 명시 삭제 시 per-agent Map/Set 정리(좀비 카드 누적 차단)
        this.agentConfigOverrides.delete(agent.id);
        this.detectedAgentModels.delete(agent.id);
        this.cards.agentReports.delete(agent.id);
        // §5.4 #36 (H) ①-2 — 다시 볼 주인이 없다.
        this.links.agentLinkRecords.delete(agent.id);
        this.cards.agentMemos.delete(agent.id);
        // 명시적인 최종 삭제만 세션 기록을 걷는다. 자동 회수는 세션 복원 경로가 남아 있다.
        if (opts.purgeTaskEdges) {
          subAgentManager.clearAgentMemos(agent.id);
          subAgentManager.clearAgentSketches(agent.id);
        }
        this.cards.agentQuestions.delete(agent.id);
        this.cards.agentReviews.delete(agent.id);
        this.cards.agentLists.delete(agent.id);
        this.cards.agentFeedbacks.delete(agent.id);
        this.deleteSessionLoopsForAgent(agent.id);
        this.deleteSessionGoalsForAgent(agent.id);
        // §5.5 #17-28 — 버블 층 + 그 버블이 소유한 세션 층의 주입원 오버라이드도 함께.
        this.deleteContextOverridesForAgent(agent.id);
        this.manuallyConfigured.delete(agent.id);
        this.observedTools.delete(sessionId);
        logger.info(`Bubble removed: agent "${agent.label}"`);
        return;
      }
    }

    // 일반 노드 삭제 (폴더/파일)
    for (const [nodePath, node] of this.nodes) {
      if (node.id === nodeId) {
        // worktree 버블(ghost 포함)을 지우면 this.projects 엔트리도 지운다 — 아니면 다음 스캔의 migrateWorktreeProjects 가 되살린다.
        const isWorktreeNode = node.bubbleType === 'worktree'
          || (node.bubbleType === 'ghost' && node.ghostInfo?.originalBubbleType === 'worktree');
        if (isWorktreeNode) {
          if (this.projects.delete(nodePath)) {
            logger.info(`Worktree project entry cleared on bubble remove: "${nodePath}"`);
          }
          this.nodeProjectNames.delete(nodePath);
        }
        // 사라질 노드 id 수집(삭제 전) — 엣지 퍼지용
        const removedIds = new Set<string>([node.id]);
        const children = this.childrenMap.get(nodePath);
        if (children) {
          for (const cp of children) {
            const cn = this.nodes.get(cp);
            if (cn) removedIds.add(cn.id);
          }
        }
        this.nodes.delete(nodePath);
        if (node.commandApp) {
          this.history.commandAppKeys?.delete(nodePath);
          this.nodeProjectNames.delete(nodePath);
        }
        this.topLevelPaths.delete(nodePath);
        this.nodeAgentRefs.delete(nodePath);
        this.existenceMissCount.delete(nodePath);
        // §5.23 — 버블이 사라지면 그 도메인의 이력도 같이 간다(주인 없는 이력은 화면에
        // 닿지 못한 채 체크포인트만 불린다 — `fileEdits` 가 597키까지 자란 그 자리).
        this.web.domainEntries.delete(nodePath);
        // 자식/위성도 함께 제거
        if (children) {
          for (const cp of children) {
            this.nodes.delete(cp);
            this.nodeAgentRefs.delete(cp);
            this.existenceMissCount.delete(cp);
          }
          this.childrenMap.delete(nodePath);
        }
        this.satelliteMap.delete(nodePath);
        this.forgetNodeOwnership(nodePath);
        for (const cp of children ?? []) this.forgetNodeOwnership(cp);
        // 위성 맵에서도 제거 (FolderFileTree 체크 해제 연동)
        for (const [, set] of this.satelliteMap) {
          set.delete(nodePath);
          if (children) {
            for (const cp of children) set.delete(cp);
          }
        }
        // 사용자 삭제 → 연결 엣지 완전 제거(고아 방지). ghost 변환 경로는 이 분기 오지 않음.
        this.mainEdges.removeByPredicate((e) => removedIds.has(e.source) || removedIds.has(e.target));
        this.innerEdges.removeByPredicate((e) => removedIds.has(e.source) || removedIds.has(e.target));
        // 외부 폴더가 빠지면 남은 형제들의 부모가 달라진다 — 계층을 다시 세워
        // 부모를 잃은 폴더가 최상위도 자식도 아닌 채로 화면에서 사라지지 않게 한다(§2.1 #5).
        if (this.external.externalKeyParts(nodePath)) this.external.rebuildExternalFolderTree();
        this.bumpMutationVersion();
        logger.info(`Bubble removed: node "${node.label}"`);
        return;
      }
    }
  }

  /**
   * §5.23 — 접힌 웹 버블 지우기를 지금 접힌 호스트들로 푼다. 다른 에이전트(숨긴 탭 포함)도 읽은 호스트는 이 에이전트의 화살표·소유 기록만 걷는다(옆 에이전트의 접힌 버블이 줄면 안 된다).
   * @returns 풀었으면 true, 접힌 버블이 지금 없으면(옵션 꺼짐·호스트 만료) false.
   */
  removeWebFold(foldId: string, opts: { force?: boolean; purgeTaskEdges?: boolean } = {}): boolean {
    if (!this.hasWebFoldId(foldId)) return false;
    // 사용자가 누른 것은 화면에 접혀 있던 모양이다 — 그 모양을 만든 스냅샷(캐시)에서 구성원을 읽는다.
    const fold = this.getSnapshot().topFolders.find((n) => n.id === foldId)?.webFold;
    if (!fold) return false;
    const { agentId } = fold;
    const agentIds = new Set<string>();
    for (const a of this.agents.values()) agentIds.add(a.id);
    const edges = this.mainEdges.getAll();
    let removed = 0;
    let detached = 0;
    for (const host of fold.hosts) {
      const readByOthers = edges.some((e) => {
        const other = e.source === host.id ? e.target : e.target === host.id ? e.source : null;
        return other !== null && other !== agentId && agentIds.has(other);
      });
      if (!readByOthers) {
        this.removeBubble(host.id, opts);
        removed++;
        continue;
      }
      this.mainEdges.removeByPredicate(
        (e) => (e.source === host.id && e.target === agentId) || (e.source === agentId && e.target === host.id),
      );
      const key = this.web.domainKeyById(host.id);
      if (key) this.nodeAgentRefs.get(key)?.delete(agentId);
      detached++;
    }
    this.externalView.webFoldPositions.delete(foldId);
    // 노드 분기는 판을 올리지 않는다 — 여기서 올리지 않으면 캐시가 지운 버블을 한 번 더 그린다.
    this.bumpMutationVersion();
    logger.info(`Bubble removed: web fold of agent "${agentId}" (removed ${removed}, detached ${detached})`);
    return true;
  }

  setAutoLoadSessions(enabled: boolean): void {
    this.autoLoadSessions = enabled;
  }

  isAutoLoadSessions(): boolean {
    return this.autoLoadSessions;
  }


  /** 같은 프로젝트명이 이미 있으면 번호 붙여서 고유 라벨 생성 */
  private uniqueLabel(baseName: string): string {
    const existing = [...this.agents.values()]
      .map((a) => a.label)
      .filter((l) => l === baseName || l.startsWith(`${baseName} #`));
    if (existing.length === 0) return baseName;
    return `${baseName} #${existing.length + 1}`;
  }

  /** 가장 오래 사용 안 한 idle 에이전트를 제거. 제거 성공 시 true */
  private evictLru(): boolean {
    let oldest: { key: string; time: number } | null = null;
    for (const [key, a] of this.agents) {
      if (a.status === 'active') continue;
      const t = a.lastActivity ?? 0;
      if (!oldest || t < oldest.time) {
        oldest = { key, time: t };
      }
    }
    if (!oldest) return false;
    const evicted = this.agents.get(oldest.key);
    this.agents.delete(oldest.key);
    this.pendingTitles.delete(oldest.key);
    if (evicted) logger.info(`Evicted LRU agent "${evicted.label}"`);
    return true;
  }

  /** 로컬 세션 목록에서 에이전트 버블을 사전 생성 (idle 상태) */
  seedAgents(sessions: LocalSession[]): void {
    if (!this.autoLoadSessions) return;
    // 서브에이전트 세션 ID 집합 — 앱 내부에서 생성한 세션은 별도 버블로 만들지 않음
    const subSessionIds = new Set(
      subAgentManager.getAllSubsFlat()
        .map((s) => s.sessionId)
        .filter((id) => id !== ''),
    );
    for (const session of sessions) {
      // 비활성화: LRU 에빅션 없음
      // if (this.agents.size >= MAX_AGENTS && !this.evictLru()) break;
      if (this.agents.has(session.sessionId)) {
        // 체크포인트 복원된 에이전트는 sessionPids가 비어있으므로 보강
        if (!this.sessionPids.has(session.sessionId)) {
          this.sessionPids.set(session.sessionId, session.pid);
        }
        continue;
      }
      // 앱 내부 서브에이전트 세션은 건너뜀 — 이미 부모 에이전트 하위에서 관리됨
      if (subSessionIds.has(session.sessionId)) {
        logger.debug(`Skipping sub-agent session: ${session.sessionId}`);
        continue;
      }
      // 아직 유저 메시지가 없는 세션은 건너뜀 — 제목 확정 후 다음 폴링에서 추가
      if (!session.hasTitle) continue;

      this.agentCounter += 1;
      const label = session.title;
      const agent: BubbleData = {
        id: `agent-${hashString(session.sessionId)}`,
        label,
        bubbleType: 'agent',
        path: session.sessionId,
        status: 'idle',
        activity: 0,
        lastActivity: Date.now(),
      };
      this.agents.set(session.sessionId, agent);

      this.sessionCwds.set(session.sessionId, session.cwd);
      this.sessionPids.set(session.sessionId, session.pid);
      // 서브폴더 세션이라도 이 인스턴스의 프로젝트 루트에 등록 (서브폴더를 별개 프로젝트로 만들지 않음)
      const projectCwd = this.root ? this.root : session.cwd;
      this.registerProject(projectCwd);

      logger.info(`Seeded agent "${label}" (PID ${session.pid})`);

      // JSONL 기반 background shell 복원 (이미 실행 중이던 dev 서버 등)
      void this.rehydrateBackgroundShells(session.sessionId, session.cwd);
    }
  }

  private shellRehydrate: Promise<void> | null = null;

  /** background shell 복원 — 등록된 세션(sessionCwds)마다 스캔한다(JSONL 전역 스캔 ❌ — 아래 주석). 앞 회차가 아직 돌면 그것을 함께 기다린다. */
  rehydrateAllBackgroundShells(): Promise<void> {
    this.shellRehydrate ??= (async () => {
      // §5.7 #24 — 기동 때 버블 소스는 체크포인트 하나다 — JSONL 전역 스캔으로 부활시키면 체크포인트에 없는 세션이 우르르 생겨 남의 프로젝트와 섞인다.
      for (const [sessionId, cwd] of [...this.sessionCwds]) await this.rehydrateBackgroundShells(sessionId, cwd);

      // URL 단위 dedup — 같은 서버를 여러 에이전트가 열었으면 최신 것만 남김
      this.iframes.dedupeAllIframeSatellites();
    })().finally(() => { this.shellRehydrate = null; });
    return this.shellRehydrate;
  }

  /** dead/expire된 세션을 JSONL 기반으로 최소 정보만 가지고 agent Map에 다시 등록 */
  private resurrectAgentFromJsonl(sessionId: string, cwd: string): void {
    if (this.agents.has(sessionId)) return;
    const title = resolveSessionTitle(cwd, sessionId) ?? `session ${sessionId.slice(0, 8)}`;
    this.agentCounter += 1;
    const agent: BubbleData = {
      id: `agent-${hashString(sessionId)}`,
      label: title,
      bubbleType: 'agent',
      path: sessionId,
      status: 'idle',
      activity: 0,
      lastActivity: Date.now(),
    };
    this.agents.set(sessionId, agent);
    this.sessionCwds.set(sessionId, cwd);
    logger.info(`Resurrected agent for active bg shell: session=${sessionId.slice(0, 8)} title="${title}"`);
  }

  /** DEBUG: 각 세션별 background shell 스캔 결과 */
  getBackgroundShellDiagnosis(): unknown {
    const out: unknown[] = [];
    for (const [sessionId, cwd] of this.sessionCwds) {
      const jsonlPath = getSessionJsonlPath(cwd, sessionId);
      const jsonlExists = fs.existsSync(jsonlPath);
      const shells = jsonlExists ? scanActiveBackgroundShells(jsonlPath) : [];
      const hasAgent = this.agents.has(sessionId);
      out.push({
        sessionId,
        cwd,
        jsonlPath,
        jsonlExists,
        hasAgent,
        shellsFound: shells.length,
        shells: shells.map((s) => ({
          shellId: s.shellId,
          outputPath: s.outputPath,
          outputExists: fs.existsSync(s.outputPath),
          command: s.command,
        })),
      });
    }
    return out;
  }

  /** 세션 JSONL을 스캔하여 살아있는 background shell을 iframe 위성으로 복원. 읽기는 비동기(§9)라, 위성이 새로 서면 스스로 알린다. */
  async rehydrateBackgroundShells(sessionId: string, cwd: string): Promise<void> {
    const wasTracked = this.sessionCwds.has(sessionId);
    try {
      // §7.11 — 스캔 대상 = 오너 세션 + 매핑된 실제 워커 세션(bg shell JSONL 은 워커 이름이라 오너 키로만 훑으면 watcher 가 영영 안 붙는다).
      // 위성·ServerEntry 는 오너(sessionId)에 붙인다(`createIframeSatellite` 의 `this.agents.get(sessionId)` 가 성공하게).
      const scanTargets = new Map<string, string>(); // realSessionId → 그 세션의 cwd
      scanTargets.set(sessionId, cwd);
      const mapped = this.workerSessionsByOwner.get(sessionId);
      if (mapped) for (const [ws, wcwd] of mapped) scanTargets.set(ws, wcwd || cwd);

      const running: { shells: ActiveBackgroundShell[]; scanCwd: string }[] = [];
      let totalActives = 0;
      for (const [scanId, scanCwd] of scanTargets) {
        const jsonlPath = await locateTranscriptNow(scanCwd, scanId);
        if (!jsonlPath) continue;
        const actives = await followActiveBackgroundShells(jsonlPath);
        totalActives += actives.length;
        const shells: ActiveBackgroundShell[] = [];
        for (const s of actives) {
          // output 파일 자체가 없어졌으면 스킵
          if (await fs.promises.access(s.outputPath).then(() => true, () => false)) shells.push(s);
        }
        if (shells.length > 0) running.push({ shells, scanCwd });
      }
      if (wasTracked && !this.sessionCwds.has(sessionId)) return; // 읽는 사이 버블이 걷혔다

      let servers = this.servers.runningServers.get(sessionId);
      if (!servers) { servers = []; this.servers.runningServers.set(sessionId, servers); }
      const satellitesBefore = this.agents.get(sessionId)?.persistSatellites?.length ?? 0;

      for (const { shells, scanCwd } of running) {
        for (const s of shells) {
          // §7.11 — probe 명령(curl/wget/nc 등)은 rehydrate 도 건너뛴다(명령 속 localhost:N 은 launch 가 아니라 probe 대상).
          if (isProbeCommand(s.command)) continue;

          // 기존 엔트리 백필 (PreToolUse에서 서버 판정되어 이미 등록된 경우)
          const existing = servers.find(
            (e) => e.shellId === s.shellId || e.id === s.toolUseId,
          );
          if (existing) {
            if (!existing.shellId) existing.shellId = s.shellId;
            if (!existing.outputFile) existing.outputFile = s.outputPath;
          }

          // §7.11 — 명령에서 바로 포트 추출: extractPort → inline eval(`node -e`) → script file(`node server.js`) 순 폴백. 잡히면 서버 확정, 누락됐으면 지금 등록.
          const inlinePort = extractPort(s.command)
            ?? extractPortFromInlineEval(s.command)
            ?? extractPortFromScriptFile(s.command, scanCwd);
          if (inlinePort) {
            // §3.5 — 짝 ServerEntry 는 위성이 선 뒤에(다른 탭이 열려 있으면 소속 판정 뒤에) 등록한다.
            this.iframes.createIframeSatellite(sessionId, s.command, inlinePort, s.shellId, undefined, false, undefined, {
              onPlaced: () => this.servers.ensureServerEntryForShell(sessionId, s.toolUseId, s.command, s.shellId, s.outputPath, inlinePort),
            });
            continue;
          }

          // §7.11 strict 1:1 — ServerEntry 는 watcher 가 isPortAlive 로 확인한 때만 위성과 짝으로 등록한다(placeholder 로 미리 넣으면 포트를 못 잡았을 때 영구히 남는다).
          this.shellWatcher.start(s.shellId, s.outputPath, (port) => {
            let log = '';
            try { log = fs.readFileSync(s.outputPath, 'utf8'); } catch { /* ignore */ }
            this.iframes.createIframeSatellite(sessionId, s.command, port, s.shellId, log, false, undefined, {
              onPlaced: () => {
                this.servers.ensureServerEntryForShell(sessionId, s.toolUseId, s.command, s.shellId, s.outputPath, port);
                this.onSnapshotChange?.();
              },
            });
          });
        }
      }

      if (totalActives > 0) logger.info(`Rehydrated ${totalActives} background shell(s) for owner=${sessionId} (scanned ${scanTargets.size} session(s))`);
      if ((this.agents.get(sessionId)?.persistSatellites?.length ?? 0) > satellitesBefore) this.onSnapshotChange?.();
    } catch (err) {
      logger.warn(`rehydrateBackgroundShells failed for ${sessionId}: ${String(err)}`);
    }
  }

  /** 제목 미확정 에이전트가 있는지 */
  hasPendingTitles(): boolean {
    return this.pendingTitles.size > 0;
  }

  /** 미확정 제목 재조회. 변경된 건수 반환 */
  resolvePendingTitles(): number {
    let changed = 0;
    for (const [sessionId, cwd] of this.pendingTitles) {
      const title = resolveSessionTitle(cwd, sessionId);
      if (!title) continue;

      const agent = this.agents.get(sessionId);
      if (agent && !this.customLabels.has(agent.id)) {
        agent.label = title;
        changed += 1;
        logger.info(`Resolved title for agent: "${title}"`);
      }
      this.pendingTitles.delete(sessionId);
    }
    return changed;
  }

  processHookEvent(payload: HookEventPayload): ProcessResult | null {
    this.bumpMutationVersion();
    try {
      if (!payload.tool_name || !payload.tool_input) return null;

      // §5.1 #2-1 (F) ① — 이 이벤트를 낸 우리 sub(있으면). 그 sub 가 하는 앱 작업이 이 이벤트가 쓴 파일의 귀속이다.
      let workerSubId: string | null = null;

      // 서브에이전트 세션이면 부모 세션으로 리라이트한다 — 서브 훅 session_id 는 this.agents 에 없어 그대로면 touchAgent 가 떠돌이 ghost 버블을 매번 만든다.
      if (!this.agents.has(payload.session_id)) {
        const workerSessionId = payload.session_id;
        // §4 — CMD 소유자 태그(`_vibisualOwnerAgentId`)는 라우트가 이미 바꿔 이 블록을 안 탄다. §3.5 — 커스텀 합성 키의 버블이 다른 인스턴스에 있으면 받지 않는다 —
        // 받으면 훅 버블 사본이 생기고 생존 판정이 그것을 치우며 공유 명령 큐를 쓸어 간다(실측 2026-09-30). 주인이 어디에도 없으면 받는다.
        if (isCustomSessionKey(workerSessionId) && this.sessionHeldElsewhere(workerSessionId)) {
          dbg('processHookEvent.foreignCustomKey', { sessionId: workerSessionId, cwd: payload.cwd, instanceRoot: this.root });
          return null;
        }

        // agent-view 복구 뒤 서브 훅 session_id 는 agentViewSessionId 라 sub.sessionId 만으론 놓친다(orphan 버블) — 두 키로 부모를 찾아 커스텀 에이전트에 흡수시킨다.
        const sub = subAgentManager.getAllSubsFlat().find(
          (s) => s.sessionId === workerSessionId || s.agentViewSessionId === workerSessionId,
        );
        if (sub) {
          for (const [sid, agent] of this.agents) {
            if (agent.id === sub.parentAgentId) {
              payload.session_id = sid;
              workerSubId = sub.id;
              break;
            }
          }
        }

        // cwd 폴백 — 위 매칭이 빗나가면(sub.sessionId 미해석·워크트리 격리) 워커 ghost 가 생겨 커스텀 부모가 고립된다 — git 워크트리 cwd 면 그 부모 프로젝트의 customCreated 에이전트(최근 활동 sub)에 귀속.
        // §17 — 외부 Claude Code 인터랙티브 세션은 절대 흡수하지 않는다(대상은 우리가 띄운 `claude -p` 워커뿐 — Hook≠Custom).
        if (!this.agents.has(payload.session_id) && payload.cwd
          && !isInteractiveEntrypoint(findEntrypointBySession(workerSessionId))) {
          const parentSid = this.resolveWorktreeOwnerSession(payload.cwd);
          if (parentSid) payload.session_id = parentSid;
        }

        // §5.7 #23-2 — 데몬(Agent View) 워커 세션은 절대 새 버블을 만들지 않는다 — redirect 가 다 빗나가도 매칭된 sub 의 워커·데몬 roster 의 살아 있는 worker 면 흘려보낸다
        // (부모 버블은 체크포인트에서 복원돼 있고 reattachAgentViewOnBoot 가 스트림을 그리로 잇는다). isManagedSession — legacy 커스텀 워커도 sub.sessionId 캡처 뒤엔 같다.
        if (!this.agents.has(payload.session_id)
          && (sub
            || this.isDaemonWorkerSession(workerSessionId)
            || subAgentManager.isManagedSession(workerSessionId))) {
          return null;
        }

        // §7.11 — 워커→오너 rewrite 가 성사됐으면 매핑 기록(오너 → {워커세션: 워커cwd}).
        // background shell 의 JSONL 은 워커 세션 이름으로 디스크에 있으므로, 오너 키로만 가진
        // attachBackgroundShell / 주기 sweep 의 rehydrate 가 이 매핑으로 워커 JSONL 을 찾는다.
        if (payload.session_id !== workerSessionId && this.agents.has(payload.session_id) && payload.cwd) {
          let m = this.workerSessionsByOwner.get(payload.session_id);
          if (!m) { m = new Map(); this.workerSessionsByOwner.set(payload.session_id, m); }
          m.set(workerSessionId, payload.cwd);
        }
      }

      // KillShell PostToolUse → 매칭 iframe 위성 제거
      if (payload.tool_name === 'KillShell' && payload.hook_event_name === 'PostToolUse') {
        this.servers.handleKillShell(payload);
      }

      // 세션별 cwd 저장 + 프로젝트 자동 등록 (서브폴더 세션은 루트에 등록)
      if (payload.cwd && !this.sessionCwds.has(payload.session_id)) {
        this.sessionCwds.set(payload.session_id, payload.cwd);
        const projectCwd = this.root ? this.root : payload.cwd;
        this.registerProject(projectCwd);
      }
      if (!this.root && payload.cwd) {
        this.root = normalize(payload.cwd);
        logger.info(`Project root set: ${this.root}`);
      }

      // 워크트리 isolation 세션 명시 등록 — 위 블록은 root 만 등록해 `--isolation worktree` cwd 가 빠지면 작업이 `(ext)` 고아로 뜬다.
      // git linked 워크트리면 경로 패턴 밖이라도 등록한다(registerProject 멱등).
      if (payload.cwd && this.root) {
        const cwdNorm = normalize(payload.cwd);
        if (cwdNorm !== normalize(this.root) && !this.projects.has(cwdNorm)) {
          const wt = detectWorktree(cwdNorm);
          // 하위 폴더 cwd 는 뿌리가 이미 있으면 끝(매 훅 세션 탐색 ❌). 죽은 워크트리는 세우지 않는다 — 세우면 존재 검사가 곧 지워 깜빡인다.
          if (wt && !this.projects.has(wt.worktreeRoot) && isLiveWorktreeDir(originalCaseAncestor(payload.cwd, wt.worktreeRoot))) {
            this.registerProject(payload.cwd);
          }
        }
      }

      // Edit 수정 기록
      this.fileHistory.recordFileEdit(payload);

      // §5.26 (C) ② — 덮기 **직전**의 파일 사본. 위 기록과 같은 자리를 타야 사본과 diff 가
      //   같은 파일·같은 시각을 가리킨다(경로를 따로 뽑으면 한쪽만 고쳐져 조용히 어긋난다).
      this.fileHistory.captureInsurancePreimages(payload);

      // Bash 기록은 에이전트 제한과 무관하게 기록
      const specialType = SPECIAL_TOOL_TYPES[payload.tool_name];
      let bashEntry: BashEntry | undefined;
      if (specialType === 'bash') {
        const subId = workerSubId ?? payload._vibisualSubAgentId;
        const owner = subId ? subAgentManager.getSub(subId) : undefined;
        bashEntry = this.history.recordBashEntry(payload, owner && owner.parentAgentId === this.agents.get(payload.session_id)?.id ? owner.id : undefined);
        // §2.1 #3 쓰기 축 — 셸로 고친 파일의 수정 이력(사전 스냅샷 → 사후 대조).
        this.fileHistory.recordBashFileEdits(payload);
      }

      const agent = this.touchAgent(payload.session_id, payload.cwd);
      if (!agent) return null;
      agent.lastTool = payload.tool_name;
      // §5.1 #1-1 (D) — 그 일을 한 sub 를 명시로 받는다(우리가 띄운 세션은 라우트가 주인 키로 바꿔 위 워커 매칭이 안 돈다 — 2026-10-22 실측: 꼬리표가 전부 `retro`).
      // 이 에이전트의 sub 일 때만 받는다.
      if (workerSubId === null && typeof payload._vibisualSubAgentId === 'string' && payload._vibisualSubAgentId) {
        const declared = subAgentManager.getSub(payload._vibisualSubAgentId);
        if (declared && declared.parentAgentId === agent.id) workerSubId = declared.id;
      }
      // Keep the resolved sub id when session_id was rewritten to its parent.
      if (workerSubId !== null) payload._vibisualSubAgentId = workerSubId;
      else delete payload._vibisualSubAgentId;
      // §5.1 #2-1 (F) ① — 지금 이 sub 가 하는 앱 작업(도는 명령의 앱 노드 → 이어진 앱 노드 · 앞 앱 명령으로 좁힘). 없으면 null.
      const appWork = workerSubId !== null ? this.appWork.appWorkFor(payload.session_id, workerSubId, agent.id) : null;

      // 관측 도구 기록 (AgentConfig 자동 동기화용)
      if (payload.tool_name) {
        this.recordObservedTool(payload.session_id, payload.tool_name);
      }

      // §5.22 — 감사 원장 한 줄. 이 자리가 "모든 도구 호출이 지나가는 유일한 길"이라
      // 새 감시 계층 없이 여기 얹는다. 디스크는 이 경로가 이미 쓰는 코얼레스 저장에 맡긴다.
      this.audit.recordAuditFromHook(payload, agent);
      // §5.1 #3-4 (A) — 엔진의 세션 간 메시지(보낸 사실만). 같은 길로 오는 모든 도구 호출 중 `SendMessage` 사후만 센다.
      this.messages.recordSessionMessage(payload, agent, workerSubId);

      // 파일 경로 없는 특수 도구 → 전용 버블
      if (specialType) {
        const result = this.processSpecialTool(agent, payload.tool_name, specialType);
        if (specialType === 'bash') {
          if (bashEntry) this.history.routeCommandApps(agent, payload, bashEntry);
          const cmd = typeof payload.tool_input['command'] === 'string' ? payload.tool_input['command'] : '';
          // `/runserver` 는 서버 재사용 때 foreground 로 바로 끝날 수 있어, 이 bash 가 귀속된 세션에 마커→iframe 위성을 만든다(cwd 순회·전역 탐색 없음). cold-start 마커 레이스는 아직 안 다룬다.
          if (/runserver\.mjs\b/i.test(cmd)) {
            const sessionCwd = this.sessionCwds.get(payload.session_id) ?? payload.cwd;
            const marker = readDevServerMarker(sessionCwd);
            if (marker) {
              const sid = payload.session_id;
              const toolUseId = payload.tool_use_id;
              // §7.11 — foreground runserver 도 ServerEntry 를 등록한다(ServerList). §3.5 — 등록은 위성이 선 뒤에(다른 탭이 열려 있으면 소속 판정 뒤에).
              this.iframes.createIframeSatellite(sid, cmd, marker.port, undefined, undefined, true, undefined, {
                onPlaced: () => { this.servers.registerServerPort(sid, cmd, marker.port, undefined, undefined, toolUseId); },
              });
              this.iframes.createIframeSatellite(sid, cmd, marker.clientPort, undefined, 'vite', true, undefined, {
                onPlaced: () => { this.servers.registerServerPort(sid, cmd, marker.clientPort, undefined, undefined, toolUseId); },
              });
            }
          } else if (payload.tool_input?.['run_in_background'] === true) {
            // §7.11 — probe 명령(curl/wget/nc 등)은 inline-cmd 단축 경로를 건너뛴다(명령 속 localhost:N 은 probe 대상 — 서버로 등록하면 오탐).
            if (!isProbeCommand(cmd)) {
              // §5.1 #1-1 (C) — 스크립트 파일은 그 명령이 시작될 때의 폴더 기준이다.
              const sessionCwd = this.shellStartCwdFor(payload);
              const port = extractPort(cmd)
                ?? extractPortFromInlineEval(cmd)
                ?? extractPortFromScriptFile(cmd, sessionCwd);
              if (port) {
                const sid = payload.session_id;
                const toolUseId = payload.tool_use_id;
                // §7.11 — iframe ↔ ServerEntry 1:1 보강: recordBashEntry 가 놓쳐도 등록한다(registerServerPort 는 같은 toolUseId 면 no-op). §3.5 — 위성이 선 뒤에 등록.
                this.iframes.createIframeSatellite(sid, cmd, port, undefined, undefined, true, undefined, {
                  onPlaced: () => { this.servers.registerServerPort(sid, cmd, port, undefined, undefined, toolUseId); },
                });
              }
            }
          }
        }

        // §2.1 #3 — Bash 로 읽은 파일도 같은 파일/폴더 버블 경로를 탄다(도구명은 `Read` 로 정규화).
        // 이게 없으면 `sed`/`cat` 으로 읽는 동안 캔버스는 직전 Edit/Write 상태로 얼어붙는다.
        if (specialType === 'bash') this.routeBashReadPaths(agent, payload);
        // §2.1 #3 쓰기 축 — 셸로 고친 파일도 같은 경로로. **사후에만** 흘린다(사전에는 새 파일이
        // 아직 없고, 실행되지 않은 명령에 쓰기 화살표를 세우면 그건 거짓이다).
        if (specialType === 'bash') this.routeBashWritePaths(agent, payload, appWork);
        // §5.1 #2-1 (F) ③ — 앱 작업 중의 Bash 가 끝났다 — 그 스크립트가 만든 파일을 작업 폴더에서 훑는다(비동기).
        if (specialType === 'bash' && appWork && isPostToolPhase(payload)) this.appWork.scheduleAppWorkScan(agent, payload, appWork);
        // §5.1 #1-1 (C) — 사후까지 다 썼으면 그 호출의 시작 폴더 장부를 비운다.
        if (specialType === 'bash' && isPostToolPhase(payload)) this.forgetShellStartCwd(payload);
        return result;
      }

      // §5.23 — 웹 도구는 파일 경로가 없다. 도메인 버블 축이 받는다(사후 한정).
      if (WEB_TOOLS.has(payload.tool_name)) {
        this.web.routeWebTool(agent, payload);
        return null;
      }

      const filePath = extractFilePath(payload.tool_input, payload.tool_name);
      if (!filePath) return null;
      const routed = this.routeToolFilePath(agent, payload, filePath, payload.tool_name);
      // §5.1 #2-1 (F) ① — 앱 작업 중에 쓴 파일에 꼬리표(확장자 무관). 읽기는 달지 않는다. 사전 이벤트는 꼬리표만 세운다.
      if (appWork && toolAxis(payload.tool_name) === 'write') {
        this.appWork.markAppWorkPath(filePath, payload, appWork, { write: isPostToolPhase(payload) });
      }
      return routed;
    } catch (err) {
      logger.error('processHookEvent failed', err);
      return null;
    }
  }

  /** 도구가 만진 파일 경로 **1건**을 폴더/파일 버블 + 엣지로 라우팅한다.
   *  `Read`/`Write`/`Edit`/`Grep`/`Glob` 훅 경로와 §2.1 #3 Bash 읽기 경로가 **같은 길**을 쓴다
   *  (라우팅 규칙이 두 벌이 되면 한쪽만 고쳐져 어긋난다). `filePathIn` 은 이미 `normalize()` 된 경로. */
  routeToolFilePath(
    agent: BubbleData,
    payload: HookEventPayload,
    filePathIn: string,
    toolName: string,
    opts?: { isDirectory?: boolean; allowWorktreeMigration?: boolean },
  ): ProcessResult | null {
    let filePath = filePathIn;

    let sessionCwd = this.sessionCwds.get(payload.session_id);
    // Grep/Glob 등이 상대 경로(`packages`)로 호출되면 cwd 기준 절대 경로로 승격.
    // 안 하면 isInternal이 false로 떨어져 `(ext) packages` 로 잘못 표시됨.
    if (!isAbsoluteNormalized(filePath)) {
      const cwdForResolve = payload.cwd ?? sessionCwd;
      if (cwdForResolve) {
        filePath = resolveRelative(cwdForResolve, filePath);
      }
    }
    // 워크트리 이주 검사 — 워크트리 안 파일을 건드리면 이주한다(write/edit 1회 즉시, read 누적 N회 · 같은 repo 면 WT A→B 도). 이주 뒤 부모 파일은 external. Bash 읽기는 이주 판정을 안 태운다.
    // 커스텀 에이전트는 이주하지 않는다 — cwd 가 spawn 자리·`--resume` 기록 자리·IDE 실행 프로젝트를 함께 정해 옮기면 대화가 갈라진다(§7.10).
    if (!agent.customCreated
      && (opts?.allowWorktreeMigration ?? true)
      && this.migration.maybeMigrateAgentToWorktree(payload.session_id, agent.id, filePath, toolName)) {
      sessionCwd = this.sessionCwds.get(payload.session_id);
    }
    const sessionProjectInfo = sessionCwd ? this.projects.get(normalize(sessionCwd)) ?? null : null;
    const isHomeWorktree = !!sessionProjectInfo?.parentProjectPath;

    // §5.7 #26 — 파일 경로가 미등록 워크트리 내부면 등록.
    // 부모-cwd 에이전트가 워크트리 파일 작업 시 payload.cwd 기반 등록(위 블록)만으로는
    // 워크트리 namespace/엣지가 성립하지 않으므로, 파일 경로에서 워크트리 루트를 추출해 보완 등록한다.
    try {
      const wtRootMatch = filePath.match(/^(.+?\/\.claude\/worktrees\/[^/]+)(?:\/|$)/);
      if (wtRootMatch) {
        const worktreeRoot = wtRootMatch[1]!;
        const worktreeRootNorm = normalize(worktreeRoot);
        if (
          this.root &&
          worktreeRootNorm !== normalize(this.root) &&
          !this.projects.has(worktreeRootNorm) &&
          detectWorktree(worktreeRootNorm)
        ) {
          this.registerProject(worktreeRoot);
        }
      } else if (this.root) {
        // 패턴 밖 git 워크트리(`<repo>/.worktrees/x`) — 커스텀은 부모 cwd 에 남아 절대 경로로 만지므로 cwd 로는 등록되지 않는다(§7.10).
        const gitRoot = this.migration.unregisteredGitWorktreeRootFor(filePath, opts?.isDirectory ?? DIRECTORY_PATH_TOOLS.has(toolName));
        if (gitRoot) this.registerProject(gitRoot);
      }
    } catch (err) {
      logger.debug('worktree file-path registration skipped', err);
    }

    // 파일 라우팅의 핵심: "파일이 속한 프로젝트" 를 파일 경로 자체로 판정한다(세션 cwd 기준 ❌).
    // 그래야 마스터 cwd 에이전트가 워크트리 파일을 만져도 처음부터 워크트리 namespace 로 정확히 들어가
    // 마스터 캔버스에 `.claude/worktrees/...` 같은 잘못된 경로가 안 박힌다.
    const fileProject = this.getProjectForCwd(filePath);
    const isDirectoryPath = opts?.isDirectory ?? DIRECTORY_PATH_TOOLS.has(toolName);
    const previewSessionId = payload._vibisualSubAgentId ?? payload._vibisualOwnerTermId
      ?? (agent.customCreated ? undefined : payload.session_id);

    let topFolderPath: string | null;
    if (fileProject) {
      // 파일이 알려진 프로젝트(마스터 또는 워크트리) 내부.
      // 워크트리 home + 다른 프로젝트의 파일(부모 마스터 또는 다른 워크트리) → "내 워크트리에서 외부" 로 처리.
      if (isHomeWorktree && fileProject.path !== sessionProjectInfo!.path) {
        const wtKey = normalize(sessionProjectInfo!.path);
        const wtPrefix = `wt${hashString(wtKey).toString(36)}__`;
        topFolderPath = this.external.processExternalFile(
          filePath, toolName, agent.id, isDirectoryPath,
          wtKey, wtPrefix, sessionProjectInfo!.name,
          payload.tool_response, payload.cwd ?? sessionCwd,
          previewSessionId,
        );
      } else {
        // 정상 internal 라우팅 — 파일의 owning project 기준
        // (마스터 home + 워크트리 파일이면 자동으로 워크트리 namespace 로 들어감 — processInternalFile 의 isWorktree 분기)
        topFolderPath = this.processInternalFile(
          filePath, toolName, agent.id, fileProject.path, isDirectoryPath,
          previewSessionId,
        );
      }
    } else {
      // 파일이 어떤 프로젝트에도 속하지 않음 → external. 워크트리 home 이면 워크트리 children scope.
      const wtKey = isHomeWorktree ? normalize(sessionProjectInfo!.path) : null;
      const wtPrefix = wtKey ? `wt${hashString(wtKey).toString(36)}__` : '';
      // §2.1 #5 — 외부 폴더·위성도 세션의 탭 프로젝트로 귀속시킨다 — null 이면 nodeProjectNames 에 안 실려 external_folder 가 체크포인트에 0건 저장되고 재시작 때 사라진다.
      const extProjName = isHomeWorktree
        ? sessionProjectInfo!.name
        : this.resolveOwnerTabProjectName(sessionCwd ?? payload.cwd);
      topFolderPath = this.external.processExternalFile(
        filePath, toolName, agent.id, isDirectoryPath,
        wtKey, wtPrefix, extProjName,
        payload.tool_response, payload.cwd ?? sessionCwd,
        previewSessionId,
      );
    }

    if (!topFolderPath) return null;

    const topFolder = this.nodes.get(topFolderPath);
    if (!topFolder) return null;

    const edge = this.mainEdges.upsert(agent.id, agent, topFolder, toolName, agent.id);

    // 부모 캔버스 가시 엣지 — 워크트리로 라우팅된 topFolder 는 부모 캔버스에서 숨으므로 부모에 떠 있는 워크트리 버블로도 엣지를 건다.
    // 이주 여부와 무관하게 늘 만든다(빼면 이주한 커스텀 버블이 워크트리와 끊겨 보인다).
    if (fileProject?.parentProjectPath) {
      const wtBubble = this.nodes.get(normalize(fileProject.path));
      if (wtBubble && wtBubble.bubbleType === 'worktree' && wtBubble.id !== agent.id) {
        this.mainEdges.upsert(agent.id, agent, wtBubble, toolName, agent.id);
      }
    }

    logger.debug(`${toolName} → ${filePath} (top: ${topFolderPath})`);
    return { agent, topFolder, edge };
  }

  /**
   * §5.1 #1-1 (C) — 셸 명령이 시작될 때의 폴더(`<세션>\0<tool_use_id>` → cwd). 훅 `cwd` 는 `cd` 뒤를 따라가(`CwdChanged`) 사후 cwd 로 풀면 `cd sub && …` 경로가 두 번 붙고,
   * 세션 첫 폴더로 풀면 하위 폴더의 상대 경로가 루트를 가리킨다(2026-10-22 재현). 사후의 화살표·diff·보험 사본·훑기가 이 한 기준을 쓴다. 휘발 · 상한 `BASH_WRITE_PENDING_MAX`(사후가 안 오는 호출 대비).
   */
  private shellStartCwd = new Map<string, string | null>();

  private shellCallKey(payload: HookEventPayload): string | null {
    return payload.tool_use_id ? `${payload.session_id}\u0000${payload.tool_use_id}` : null;
  }

  /** 이 셸 호출의 상대 경로 기준. 사전이면 지금 cwd 를 붙들고, 사후면 붙든 값(사전이 없었으면 지금 cwd).
   *  세션의 첫 폴더는 이벤트에 cwd 가 없을 때만 쓴다. */
  shellStartCwdFor(payload: HookEventPayload): string | undefined {
    const live = payload.cwd ?? this.sessionCwds.get(payload.session_id);
    const key = this.shellCallKey(payload);
    if (!key) return live;
    if (!isPostToolPhase(payload)) {
      if (!this.shellStartCwd.has(key)) {
        this.shellStartCwd.set(key, live ?? null);
        capMapSize(this.shellStartCwd, BASH_WRITE_PENDING_MAX);
      }
      return this.shellStartCwd.get(key) ?? undefined;
    }
    return this.shellStartCwd.has(key) ? (this.shellStartCwd.get(key) ?? undefined) : live;
  }

  /** 그 호출의 사후 처리가 끝났다 — 장부에서 지운다. */
  private forgetShellStartCwd(payload: HookEventPayload): void {
    const key = this.shellCallKey(payload);
    if (key) this.shellStartCwd.delete(key);
  }

  /**
   * §2.1 #3 · §5.1 #1-1 — 셸 명령에서 읽기로 확실한 경로만 `Read` 로 흘린다(실재하는 파일만 — 없는 경로는 오탐). 껍데기(`pwsh -Command '…'`)는 추출기가 벗긴다.
   * 폴더 검색(`grep -r`·`rg`·`Select-String`)은 Grep 과 같은 길 — 외부 폴더는 셸 출력에서 결과를 못 뽑으면 세우지 않는다.
   */
  private routeBashReadPaths(agent: BubbleData, payload: HookEventPayload): void {
    const cmd = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    if (!cmd) return;
    let candidates: BashReadTarget[];
    try {
      candidates = extractBashReadTargets(cmd, undefined, {
        windowsDrivePaths: HOST_PLATFORM === 'win32',
        dialect: shellDialectOfTool(payload.tool_name),
        home: EXTERNAL_PLACE_CTX.home,
      });
    } catch (err) {
      logger.debug('extractBashReadTargets failed', err);
      return;
    }
    const cwd = this.shellStartCwdFor(payload);
    for (const target of candidates) {
      // The tool's cwd may differ from the in-process server's working directory.
      const norm = normalize(target.path);
      const resolved = isAbsoluteNormalized(norm) ? norm : cwd ? resolveRelative(cwd, norm) : null;
      // §9 「끝나지 않는 멈춤」 (G) — 명령 속 `// 주석` 이 다른 컴퓨터의 경로로 읽힌다.
      if (!resolved || !networkPathGate.canAskNow(resolved, cwd)) continue;
      let stat: fs.Stats | null = null;
      try {
        stat = fs.statSync(resolved);
      } catch {
        stat = null;
      }
      if (!stat) continue;
      if (stat.isFile()) {
        this.routeToolFilePath(agent, payload, resolved, BASH_READ_TOOL_NAME, {
          isDirectory: false,
          allowWorktreeMigration: false,
        });
      } else if (target.search && stat.isDirectory()) {
        this.routeToolFilePath(agent, payload, resolved, BASH_SEARCH_TOOL_NAME, {
          isDirectory: true,
          allowWorktreeMigration: false,
        });
      }
    }
  }

  /**
   * §5.25 (O) — 세션이 대화에 내건 파일(그림 보기·본문 링크)을 그 세션의 읽기로 세운다. 셸 읽기와 같은 길이다(이주 판정 ❌ · 디스크에 있는 파일만).
   * 도구 호출이 아니라 감사 원장·관측 도구·에이전트의 마지막 도구는 적지 않는다. 이번 턴에 이미 만진 파일은 건너뛴다 — 방금 쓴 결과물의 쓰기 화살표를 지킨다.
   * 상대 경로는 그 세션 폴더 기준이다. 세운 파일 수를 돌려준다.
   */
  routePresentedFiles(owner: PresentedFileOwner, paths: readonly string[]): number {
    const agent = this.agents.get(owner.session_id);
    if (!agent || paths.length === 0) return 0;
    const declared = owner._vibisualSubAgentId ? subAgentManager.getSub(owner._vibisualSubAgentId) : undefined;
    const payload: HookEventPayload = {
      session_id: owner.session_id,
      hook_event_name: 'PostToolUse',
      tool_name: PRESENTED_TOOL_NAME,
      tool_input: {},
      ...(owner.cwd ? { cwd: owner.cwd } : {}),
      ...(declared && declared.parentAgentId === agent.id ? { _vibisualSubAgentId: declared.id } : {}),
      ...(owner._vibisualOwnerTermId ? { _vibisualOwnerTermId: owner._vibisualOwnerTermId } : {}),
    };
    const sessionCwd = this.sessionCwds.get(owner.session_id);
    const cwd = owner.cwd ?? sessionCwd;
    const turn = this.agentTurnNodes.get(agent.id);
    let routed = 0;
    let bumped = false;
    for (const raw of paths) {
      const norm = normalize(raw);
      const resolved = isAbsoluteNormalized(norm) ? norm : cwd ? resolveRelative(cwd, norm) : null;
      if (!resolved || !isPreviewBundleFile(resolved) || !networkPathGate.canAskNow(resolved, cwd)) continue;
      if (turn?.has(this.fileHistory.canonicalFileKey(resolved, sessionCwd))) continue;
      let isFile = false;
      try {
        isFile = fs.statSync(resolved).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) continue;
      if (!bumped) {
        this.bumpMutationVersion();
        bumped = true;
      }
      // 표시용 길이다 — 한 파일이 실패해도 턴 마감(훅 `Stop`)과 스트림은 그대로 흘러야 한다.
      try {
        if (this.routeToolFilePath(agent, payload, resolved, PRESENTED_TOOL_NAME, { isDirectory: false, allowWorktreeMigration: false })) {
          routed += 1;
        }
      } catch (err) {
        logger.error('routePresentedFiles failed', err);
      }
    }
    return routed;
  }

  /**
   * §2.1 #3 쓰기 축 — Bash 에서 쓰기로 확실한 경로만 `Write` 로 흘린다. 읽기와 달리 ① 사후에만(`PostToolUseFailure` 포함 — 실행 안 된 명령에 화살표는 거짓)
   * ② 워크트리 이주 판정을 탄다 ③ 사전 본문과 diff 를 합성한다(`recordBashFileEdits`). 실재하는 파일만(지워진 파일·`cp` 폴더 목적지 제외).
   */
  private routeBashWritePaths(agent: BubbleData, payload: HookEventPayload, appWork?: AppWorkContext | null): void {
    if (!isPostToolPhase(payload)) return;
    for (const absPath of this.bashWritePathsFor(payload)) {
      if (!networkPathGate.canAskNow(absPath, this.shellStartCwdFor(payload))) continue;
      let isFile = false;
      try {
        isFile = fs.statSync(absPath).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) continue;
      this.routeToolFilePath(agent, payload, normalize(absPath), BASH_WRITE_TOOL_NAME, {
        isDirectory: false,
      });
      // §5.1 #2-1 (F) ① — 셸로 고친 파일도 앱 작업물이다(쓰기 축과 같은 목록).
      if (appWork) this.appWork.markAppWorkPath(normalize(absPath), payload, appWork, { write: true });
    }
  }

  /** §2.1 #3 — 이 Bash 호출이 고친 절대 경로(사전·사후가 같은 목록을 봐야 diff 두 쪽이 맞아 여기 하나다). 상대 경로는 세션 cwd 로 올린다 — 서버 cwd 로 읽으면 diff 가 빈다. */
  bashWritePathsFor(payload: HookEventPayload): string[] {
    const cmd = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    if (!cmd) return [];
    let targets: ShellWriteTarget[];
    try {
      targets = extractBashWriteTargets(cmd, BASH_WRITE_PATH_LIMIT, {
        platform: HOST_PLATFORM,
        dialect: shellDialectOfTool(payload.tool_name),
        home: EXTERNAL_PLACE_CTX.home,
      });
    } catch (err) {
      logger.debug('extractBashWriteTargets failed', err);
      return [];
    }
    // §5.1 #1-1 (C) — 그 명령이 **시작될 때**의 폴더로 푼다(종전엔 세션의 첫 폴더가 먼저였다).
    const cwd = this.shellStartCwdFor(payload);
    const out: string[] = [];
    for (const t of targets) {
      const norm = normalize(t.path);
      let abs: string;
      if (isAbsoluteNormalized(norm)) abs = norm;
      else if (cwd) abs = resolveRelative(cwd, norm);
      else continue;
      // `cp a.ts out` — 목적지가 그 시점에 **있는 폴더**면 실제로 쓰인 것은 그 안의 같은 이름 파일이다(GNU coreutils).
      if (t.intoName && networkPathGate.canAskNow(abs, cwd)) {
        try {
          if (fs.statSync(abs).isDirectory()) abs = normalize(`${abs.replace(/\/+$/, '')}/${t.intoName}`);
        } catch {
          /* 아직 없다 — 파일 목적지 그대로 */
        }
      }
      out.push(abs);
    }
    return out;
  }

  // 앱 버블의 작업(§5.1 #2-1) — projectGraph/appWork.ts
  scanWorkPreviews(now?: number): Promise<boolean> { return this.appWork.scanWorkPreviews(now); }
  backfillAppWork(): number { return this.appWork.backfillAppWork(); }

  // 웹 버블 — projectGraph/webDomains.ts
  setDomainMaxEntries(nodeId: string, max: number): boolean { return this.web.setDomainMaxEntries(nodeId, max); }
  removeWebEntry(nodeId: string, entryId: string): boolean { return this.web.removeWebEntry(nodeId, entryId); }
  clearWebEntries(nodeId: string): boolean { return this.web.clearWebEntries(nodeId); }

  /** 세션 cwd → 그 세션이 속한 **탭** 프로젝트 이름(워크트리면 부모 탭). 못 찾으면 null. */
  resolveOwnerTabProjectName(sessionCwd: string | undefined): string | null {
    if (!sessionCwd) return null;
    const proj = this.projects.get(normalize(sessionCwd)) ?? this.getProjectForCwd(sessionCwd);
    if (!proj) return null;
    return this.resolveTabProjectName(proj, sessionCwd);
  }

  /** 에이전트 id → 그 세션이 속한 탭 프로젝트 이름. 세션 cwd 를 모르면 undefined. */
  private agentTabProjectName(agentId: string): string | undefined {
    for (const [sessionId, agent] of this.agents) {
      if (agent.id !== agentId) continue;
      return this.resolveOwnerTabProjectName(this.sessionCwds.get(sessionId)) ?? undefined;
    }
    return undefined;
  }

  /** 파일 하나의 디스크 크기 — `enrichNode`·`getFileSizeExtent` 가 같은 답을 봐야 해 사실판 한 벌을 본다. 없거나 파일이 아니면 `undefined`. */
  private lookupFileSize(absPath: string, touchedAt: number | undefined): number | undefined {
    return this.fileFacts.get(absPath, ProjectGraph.FILE_SIZE_EXTENT_TTL, touchedAt)?.size;
  }

  /** 파일 사실이 뒤늦게 바뀌었다 — 언급과 같은 표시 전용 파생값이라 저장 판정은 올리지 않는다. */
  private handleFileFactsChange(): void {
    this.fileSizeExtentMemo = null;
    this.mentionIndexCache = null;
    this.dropSnapshotCache();
    this.asyncChangeCallback?.();
  }

  /** §9 (D) — 스냅샷이 읽는 바깥 사실(대화 기록 게이지)이 바뀌었다. 저장할 것은 없으니 `mutationVersion` 은 그대로다. */
  dropSnapshotCache(): void {
    this.snapshotCache.clear();
  }

  /** 걸어 둔 파일 확인이 끝날 때까지(시험용). */
  fileFactsSettled(): Promise<void> {
    return this.fileFacts.settled();
  }

  /**
   * §5.1 #2-1 (C) — 비동기 결과(언급 읽기)가 화면을 바꿀 때 부를 길. 매니저가 주입한다(`mutatedCallback` → 디바운스
   * 브로드캐스트). 인스턴스가 직접 broadcast 하지 않는다 — 전선 규약(16ms 창)은 매니저의 것이다.
   */
  setOnAsyncChange(fn: (() => void) | null): void {
    this.asyncChangeCallback = fn;
  }

  /**
   * 언급 읽기 결과가 바뀌었다 — 색인과 스냅샷 캐시만 비운다. **저장 판정(`mutationVersion`)은 올리지 않는다** —
   * 언급은 체크포인트에 실리지 않는 표시 전용 파생값이라, 올리면 바뀐 것 없는 체크포인트를 다시 직렬화하게 된다.
   */
  private handleMentionScanChange(): void {
    this.mentionVersion += 1;
    this.mentionIndexCache = null;
    this.snapshotCache.clear();
    this.asyncChangeCallback?.();
  }

  /** §5.1 #2-1 (C) — 언급 색인(같이 화면에 설 수 있는 파일끼리만). 읽기는 비동기로 줄 세운다(동기 ❌ — §3.7). 위성 상한은 이걸 안 본다(§5.1 #2-1 (D)). */
  private mentionIndex(): { ids: ReadonlyMap<string, string[]> } {
    const now = Date.now();
    const hit = this.mentionIndexCache;
    const ttl = hit?.graphVersion === this.mutationVersion ? ProjectGraph.MENTION_INDEX_IDLE_TTL : ProjectGraph.MENTION_INDEX_TTL;
    if (hit && hit.version === this.mentionVersion && now - hit.builtAt < ttl) return hit;

    const candidateKeys = new Set<string>();
    for (const set of this.satelliteMap.values()) for (const k of set) candidateKeys.add(k);
    for (const set of this.external.externalRollupSatellites.values()) for (const k of set) candidateKeys.add(k);
    for (const set of this.childrenMap.values()) for (const k of set) candidateKeys.add(k);

    const candidates: MentionCandidate[] = [];
    const absByKey = new Map<string, string>();
    for (const key of candidateKeys) {
      const node = this.nodes.get(key);
      if (!node || node.bubbleType !== 'file' || !this.isAlive(node)) continue;
      const abs = node.absolutePath ?? this.resolveAbsolutePath(key) ?? null;
      if (abs !== null) absByKey.set(key, abs);
      candidates.push({ id: key, path: abs ?? key });
    }

    const resolve = createMentionResolver(candidates, HOST_PLATFORM);
    const ids = new Map<string, string[]>();
    // 캐시보다 많은 파일을 매 스냅샷 다시 줄 세우면 서로 밀어내며 영영 완료되지 않는다.
    // 이름 해소는 모든 후보를 보고, 디스크 읽기만 최근 파일의 고정된 창으로 제한한다.
    const scanCandidates = candidates.length > CONSTELLATION.scanCacheMax
      ? [...candidates].sort((a, b) => (this.nodes.get(b.id)?.lastActivity ?? 0) - (this.nodes.get(a.id)?.lastActivity ?? 0)
        || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0)).slice(0, CONSTELLATION.scanCacheMax)
      : candidates;
    for (const c of scanCandidates) {
      const abs = absByKey.get(c.id);
      if (abs === undefined || !isMentionScannablePath(abs)) continue;
      const stat = this.fileFacts.get(abs);
      if (stat === undefined) continue;
      const tokens = this.mentionScanner.tokensFor(abs, stat.size, stat.mtimeMs);
      if (tokens === undefined || tokens.length === 0) continue;
      const mentioned = resolve(tokens, c.id);
      if (mentioned.length === 0) continue;
      const mentionedIds: string[] = [];
      for (const k of mentioned) {
        const id = this.nodes.get(k)?.id;
        if (id !== undefined) mentionedIds.push(id);
      }
      if (mentionedIds.length > 0) ids.set(c.id, mentionedIds);
    }
    const built = { version: this.mentionVersion, graphVersion: this.mutationVersion, builtAt: now, ids };
    this.mentionIndexCache = built;
    return built;
  }

  /** 노드에 activeAgentIds + absolutePath + fileSize + satelliteFileCount 부착한 복사본 반환 */
  enrichNode(nodePath: string, node: BubbleData): BubbleData {
    // 노드가 absolutePath 를 들고 있으면(외부 폴더) 그걸 쓰고 풀지 않는다(resolve 폴백 null 로 덮지 않게 · §9 헛일 방지).
    const absPath = node.absolutePath ?? this.resolveAbsolutePath(nodePath) ?? undefined;
    const enriched: BubbleData = { ...node, absolutePath: absPath };

    // file 타입: 디스크 크기 부착 (2a: statSync TTL 캐시로 핫패스 디스크 I/O 절감)
    // §5.1 #2-1 — 같은 stat 의 수정 시각(미리보기 판본)과 내용 언급(별자리 근거)도 **이 사본에만** 싣는다(체크포인트 ❌).
    if (node.bubbleType === 'file' && absPath) {
      const stat = this.fileFacts.get(absPath, undefined, node.lastActivity);
      if (stat !== undefined) {
        enriched.fileSize = stat.size;
        enriched.fileMtime = stat.mtimeMs;
      }
    }
    if (node.bubbleType === 'file') {
      const mentions = isMentionScannablePath(absPath ?? nodePath) ? this.mentionIndex().ids.get(nodePath) : undefined;
      if (mentions !== undefined && mentions.length > 0) enriched.mentions = mentions;
      // §5.1 #2-1 (B) — 아직 확인하지 않은 턴의 파일 표시(묶음 안이 하위 폴더를 훑을 때 이것만 줍는다). 아니면 싣지 않는다.
      if (this.usedInOpenTurn(nodePath)) enriched.inOpenTurn = true;
      const previewSessions = this.previews.previewSessionState().sessions.get(nodePath);
      if (previewSessions) {
        enriched.inSessionPreview = true;
        enriched.previewSessionIds = previewSessions;
      }
      // §5.1 #3-4 (B) — 같은 파일 겹침은 이 사본에만(체크포인트 ❌).
      const overlap = this.messages.fileWriteOverlap(nodePath);
      if (overlap) enriched.writeOverlap = overlap;
    }

    // 폴더 satelliteFileCount 는 위성 목록에서 늘 다시 센다(§2.1 UI 카운트 SSOT) — 외부 조상이 물려받은 위성까지(화면 개수와 헤더 숫자가 맞게).
    if (node.bubbleType === 'external_folder' || node.bubbleType === 'internal_folder') {
      enriched.satelliteFileCount = this.externalView.effectiveSatelliteKeys(nodePath).length;
    }

    // worktree: 안에서 도는 active 에이전트로 status='active' + activeAgentIds 를 단다(§5.4 #26). 스냅샷 파생값만 덮어 저장 노드(idle)는 그대로다.
    if (node.bubbleType === 'worktree') {
      const wtPrefix = `wt${hashString(nodePath).toString(36)}__`;
      const wtActive = new Set<string>();
      // (a) worktree namespace 로 carry 된 파일/폴더를 ref 하는 active 에이전트
      for (const [k, kRefs] of this.nodeAgentRefs) {
        if (!k.startsWith(wtPrefix)) continue;
        for (const agentId of kRefs) {
          for (const agent of this.agents.values()) {
            if (agent.id === agentId && agent.status === 'active') { wtActive.add(agentId); break; }
          }
        }
      }
      // (b) 세션 cwd 가 이 worktree 프로젝트로 해석되는 active 에이전트(파일 ref 전이라도 포함)
      const wtInfo = this.projects.get(normalize(nodePath));
      if (wtInfo) {
        const wtPathNorm = normalize(wtInfo.path);
        for (const [sessionId, cwd] of this.sessionCwds) {
          const agent = this.agents.get(sessionId);
          if (!agent || agent.status !== 'active') continue;
          const proj = this.getProjectForCwd(cwd);
          if (proj && normalize(proj.path) === wtPathNorm) wtActive.add(agent.id);
        }
      }
      if (wtActive.size > 0) {
        enriched.status = 'active';
        enriched.activeAgentIds = [...wtActive];
      }
      return enriched;
    }

    const refs = this.nodeAgentRefs.get(nodePath);
    // active 에이전트만(§5.10 휴지통 제외 — getActiveAgentIds 와 같은 규칙). `refs` 가 대부분 차 있어(§2.4) ref 마다 에이전트를 돌지 말고 판 단위 캐시 Set 을 조회한다.
    const activeIds: string[] = [];
    if (refs && refs.size > 0) {
      const live = this.activeAgentIdSet();
      const known = this.ownerAgentIdSet();
      const ownerIds: string[] = [];
      for (const agentId of refs) {
        if (live.has(agentId)) activeIds.push(agentId);
        if (known.has(agentId)) ownerIds.push(agentId);
      }
      // 버블 숨기기는 활동 중이 아닌(완료·유휴) 소유자도 센다 — `activeAgentIds` 만으로는 완료된 에이전트의 위성을 가르지 못한다.
      if (ownerIds.length > 0) enriched.ownerAgentIds = ownerIds;
    }
    if (activeIds.length > 0) {
      enriched.activeAgentIds = activeIds;
      const recentUse = this.recentUseMarks(nodePath, activeIds);
      if (recentUse) enriched.recentUse = recentUse;
      return enriched;
    }

    // §2.4 — file/folder 의 "활동중"은 저장값이 아니라 지금 만지는 에이전트에서 파생한다 — 저장 status 를 믿으면 노드까지 못 내린 idle 경로
    // (복원·keep-alive·dormant 부활)에서 펄스 링이 남는다. 스냅샷 파생값만 덮는다(worktree·bash/iframe 위성과 같은 규칙).
    if (
      (enriched.status === 'active' || enriched.status === 'completed')
      && followsActivityBubbleLifecycle(node)
    ) {
      enriched.status = 'idle';
    }
    return enriched;
  }

  /**
   * 스냅샷 생존 필터 — §2.4 활동 버블(file·folder·domain·명령 앱) 공통: 완료 때 `removeAgentRefs` 가 idle 로 내리고 BUBBLE_TTL(5분) 뒤 빠진다.
   * 늘 alive: 다른 타입(각자 라이프사이클) · 고정(`preservePinned`/`pinned`) · `active`/`completed`.
   */
  isAlive(node: BubbleData): boolean {
    if (!followsActivityBubbleLifecycle(node)) return true;
    if (node.preservePinned || node.pinned) return true;
    if (node.status === 'active' || node.status === 'completed') return true;
    // A command can finish while its agent continues working. Its idle command
    // decoration must not expire a bubble still owned by an active agent.
    const refs = this.nodeAgentRefs.get(node.path);
    if (refs?.size) {
      const activeIds = this.activeAgentIdSet();
      for (const id of refs) if (activeIds.has(id)) return true;
    }
    // §5.4 #36 (H) ①-2 — 연결을 고정했거나 다시 보는 중인 에이전트의 **선에 매달린** 버블은 TTL 이 빼지 않는다.
    if (this.heldLinkNodeIds().has(node.id)) return true;
    if (!node.lastActivity) return true;
    return Date.now() - node.lastActivity < BUBBLE_TTL;
  }

  /**
   * §5.1 #2-1 (D) — 떠 있는 폴더의 위성. 일반 문서는 폴더와 함께 남는다(상한은 `effectiveSatelliteKeys` 가 이미 셌다) —
   * 제 TTL 로 따로 빼면 미리보기로 남은 폴더에 사진만 돈다. 미리보기·고스트·사라지는 중은 종전 `isAlive` 그대로.
   */
  private isSatelliteShown(key: string, node: BubbleData): boolean {
    if (this.isAlive(node)) return true;
    return node.bubbleType === 'file' && node.status !== 'disappearing' && !isPreviewBundleFile(key);
  }

  /** 노드가 숨긴 프로젝트 소속인지 확인 */
  private isNodeHidden(nodePath: string): boolean {
    if (this.hiddenProjects.size === 0) return false;
    // root 키 → 프로젝트 이름 추출
    if (isRootKey(nodePath)) {
      const projName = projectNameFromRootKey(nodePath);
      return projName !== null && this.hiddenProjects.has(projName);
    }
    const projName = this.nodeProjectNames.get(nodePath);
    return projName !== undefined && this.hiddenProjects.has(projName);
  }

  /** 에이전트가 숨긴 프로젝트 소속인지 확인 */
  private isAgentHidden(sessionId: string): boolean {
    if (this.hiddenProjects.size === 0) return false;
    const cwd = this.sessionCwds.get(sessionId);
    if (!cwd) return false;
    const normalized = normalize(cwd);
    const proj = this.projects.get(normalized);
    return proj !== undefined && this.hiddenProjects.has(proj.name);
  }

  /**
   * §9 — `getSnapshot().agents` 에 실릴 그 에이전트(같은 생존·숨김·파이프라인 필터, 같은 순서의 첫 일치)를 스냅샷 없이 찾는다.
   * 저장된 원본이라 `modelName`·`contextUsed` 같은 스냅샷 부착값은 없다 — `customCreated`·`label`·`path` 만 읽는 자리에서 쓴다.
   */
  findSnapshotAgent(agentId: string): BubbleData | null {
    for (const [sessionId, agent] of this.agents) {
      if (agent.id !== agentId) continue;
      if (!this.isAlive(agent) || this.isAgentHidden(sessionId) || agent.pipelineParentId) continue;
      return agent;
    }
    return null;
  }

  /**
   * @param folderScope §9 폴더 스코프 — 창들이 선언한 내비 경로 id 의 합집합.
   *   `null`/생략이면 **전량**이다(서버 내부용 호출·구버전 클라·선언한 창 없음).
   *   자세한 규칙은 `folderScope.ts`.
   */
  getSnapshot(folderScope: ReadonlySet<string> | null = null): GraphSnapshot {
    // (2b) 스냅샷 캐시 — mutationVersion 불변 + TTL 이내 + **같은 폴더 범위**이면 재계산 생략
    const nowMs = Date.now();
    // 빈 범위(new Set() = 지금 폴더 밖이다)와 미적용(null = 전량)은 **완전히 다른 요청**이라
    //   키가 겹치면 안 된다. 접두어 없이 이으면 둘 다 빈 문자열이 돼, 메인 뷰의 좁은 스냅샷이
    //   직전 전량 스냅샷을 그대로 돌려받는다(좁힌 적이 없는 것처럼 보인다).
    const cacheKey = folderScope === null ? 'all' : 's:' + [...folderScope].sort().join('|');
    {
      const hit = this.snapshotCache.get(cacheKey);
      if (
        hit !== undefined &&
        hit.version === this.mutationVersion &&
        nowMs - hit.cachedAt < ProjectGraph.SNAPSHOT_CACHE_TTL
      ) {
        return hit.snapshot;
      }
    }

    // 서버에서 TTL 필터링 — 클라이언트는 그대로 렌더링
    // 숨긴 프로젝트의 노드/에이전트는 스냅샷에서 제외
    const rootKey = [...this.nodes.keys()].find((key) => isRootKey(key));
    const rootPreviews = rootKey ? this.previews.previewRepresentativeKeys(rootKey) : null;
    const knownPreviewPaths = this.previews.previewSessionState().sessions;
    const topFolders = [...this.topLevelPaths]
      .filter((key) => !knownPreviewPaths.has(key) || rootPreviews === null || rootPreviews.has(key))
      .map((p) => ({ key: p, node: this.nodes.get(p) }))
      .filter((e): e is { key: string; node: BubbleData } => e.node !== undefined && this.isAlive(e.node) && !this.isNodeHidden(e.key))
      .filter((e) => e.node.bubbleType !== 'file' || !isPreviewBundleFile(e.key) || rootPreviews === null || rootPreviews.has(e.key))
      .map((e) => rootKey && e.node.bubbleType === 'file' && isPreviewBundleFile(e.key)
        ? this.previews.enrichPreviewMember(rootKey, e.key, e.node) : this.enrichNode(e.key, e.node));

    // §9 폴더 스코프 — "그리는 폴더 + 한 칸 앞"만 싣는다(`folderScope.ts` 단일 소유, `null` 이면 전량).
    // 한 칸 앞 하위 폴더 목록은 선언된 폴더 것만 만든다 — 전부 만들면 없애려던 전수 순회를 도로 한다(실측 459개·자식 2,866개).
    const scopedChildFolders = new Map<string, string[]>();
    if (folderScope !== null && folderScope.size > 0) {
      for (const [parentPath, childPaths] of this.childrenMap) {
        const parent = this.nodes.get(parentPath);
        if (!parent || !folderScope.has(parent.id)) continue;
        const kids: string[] = [];
        for (const cp of childPaths) {
          const child = this.nodes.get(cp);
          if (child && FOLDER_BUBBLE_TYPES.has(child.bubbleType)) kids.push(child.id);
        }
        scopedChildFolders.set(parent.id, kids);
      }
    }
    const shipFolders = resolveFolderShipSet(
      topFolders.map((f) => f.id),
      folderScope,
      (folderId) => scopedChildFolders.get(folderId) ?? EMPTY_ID_LIST,
    );
    const shipsFolder = (folderId: string): boolean => shipFolders === null || shipFolders.has(folderId);

    const children: Record<string, BubbleData[]> = {};
    for (const [parentPath, childPaths] of this.childrenMap) {
      const parent = this.nodes.get(parentPath);
      if (!parent || !this.isAlive(parent)) continue;
      // 범위 밖이면 `enrichNode` 자체를 부르지 않는다 — 전선 부피뿐 아니라 CPU 도 함께 준다.
      if (!shipsFolder(parent.id)) continue;
      const representatives = this.previews.previewRepresentativeKeys(parentPath);
      const knownPreviews = this.previews.previewSessionState().sessions;
      children[parent.id] = [...new Set([...childPaths, ...representatives])]
        .filter((key) => !knownPreviews.has(key) || representatives.has(key))
        .map((cp) => ({ key: cp, node: this.nodes.get(cp) }))
        .filter((e): e is { key: string; node: BubbleData } => e.node !== undefined && this.isAlive(e.node))
        .filter((e) => e.node.bubbleType !== 'file' || !isPreviewBundleFile(e.key) || representatives.has(e.key))
        .map((e) => e.node.bubbleType === 'file' && isPreviewBundleFile(e.key)
          ? this.previews.enrichPreviewMember(parentPath, e.key, e.node) : this.enrichNode(e.key, e.node));
    }

    // 폴더 내부 엣지: 부모 ID별로 그룹핑
    const innerEdges: Record<string, ActivityEdge[]> = {};
    for (const [parentPath] of this.childrenMap) {
      const parent = this.nodes.get(parentPath);
      if (!parent) continue;
      if (!shipsFolder(parent.id)) continue;
      const edges = this.innerEdges.getByGroup(parent.id);
      if (edges.length > 0) innerEdges[parent.id] = edges;
    }

    // 위성 파일(folder ID → 최근 작업 파일). ⚠ `satelliteMap` 만 돌지 마라 — 외부 폴더 조상은 그 맵에 없어도 자손이 만진 파일을 물려받아 띄운다(§2.1 #5). 두 맵 키의 합집합을 돈다.
    const satellites: Record<string, BubbleData[]> = {};
    const satelliteFolderKeys = new Set<string>(this.satelliteMap.keys());
    for (const k of this.external.externalRollupSatellites.keys()) satelliteFolderKeys.add(k);
    // Every owned preview is already included by effectiveSatelliteKeys.
    for (const folderPath of satelliteFolderKeys) {
      const folder = this.nodes.get(folderPath);
      if (!folder || !this.isAlive(folder)) continue;
      // 폴더 위성은 그 폴더 버블이 그려질 때만 보이므로 children 과 같은 범위를 쓴다. ⚠ 아래 에이전트 영구 위성(bash/iframe/conti)은 이 축과 무관 — 에이전트는 메인 캔버스에 그려지므로 늘 싣는다.
      if (!shipsFolder(folder.id)) continue;
      const files: BubbleData[] = [];
      const representatives = this.previews.previewRepresentativeKeys(folderPath);
      for (const fp of this.externalView.effectiveSatelliteKeys(folderPath)) {
        if (knownPreviewPaths.has(fp) && !representatives.has(fp)) continue;
        const node = this.nodes.get(fp);
        if (node && SATELLITE_TYPES.has(node.bubbleType) && this.isSatelliteShown(fp, node)) {
          if (isPreviewBundleFile(fp) && !representatives.has(fp)) continue;
          files.push(this.previews.enrichPreviewMember(folderPath, fp, node));
        }
      }
      if (files.length > 0) satellites[folder.id] = files;
    }

    // 에이전트 영구 위성. bash: 부모가 idle 일 때만 idle. iframe: dev server 생사로만(`iframeAlive`) — 부모 status 를 따르게 하지 마라, 작업 단계마다 위성이 깜빡인다.
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites || agent.persistSatellites.length === 0) continue;
      const bubbles = agent.persistSatellites
        .filter((s) => this.isAlive(s))
        .map((s) => {
          const enriched = this.enrichNode(s.path, s);
          if (s.bubbleType === 'bash') {
            enriched.status = agent.status === 'idle' ? 'idle' : 'active';
          } else if (s.bubbleType === 'iframe') {
            enriched.status = s.iframeAlive === true ? 'active' : 'idle';
          } else {
            enriched.status = agent.status;
          }
          return enriched;
        });
      if (bubbles.length > 0) {
        const existing = satellites[agent.id];
        satellites[agent.id] = existing ? [...existing, ...bubbles] : bubbles;
      }
    }

    // completed 에이전트 중 summary 미확보 → JSONL 재시도
    this.resolveMissingSummaries();

    // 에이전트 페이즈 + 활성 수 (서버에서 계산)
    const aliveAgents = [...this.agents.entries()]
      .filter(([sessionId, a]) => this.isAlive(a) && !this.isAgentHidden(sessionId) && !a.pipelineParentId)
      .map(([, stored]) => {
        // §5.4 #36 (H) ①-2 — 다시 세울 수 있는 이전 연결의 버블 수. 사본에만 싣는 표시 전용 파생값(체크포인트 ❌).
        const linkRecord = this.links.agentLinkRecords.get(stored.id);
        const a = linkRecord ? { ...stored, prevLinkCount: linkRecord.entries.length } : stored;
        // Hook 에이전트: 서브에이전트가 있으면 isParentAgent 설정
        if (a.bubbleType === 'agent' && !a.customCreated) {
          const subs = subAgentManager.getAllSubs(a.id);
          if (subs.length > 0) return { ...a, isParentAgent: true };
        }
        return a;
      });
    // §5.10 — 휴지통 에이전트는 여전히 스냅샷에 실리지만(플래그 노출) 활성 수 집계에선 제외.
    const activeCount = aliveAgents.filter((a) => a.status === 'active' && !a.trashed).length;
    // const agentPhase: AgentPhase = activeCount > 0 ? 'working'
    //   : aliveAgents.length > 0 ? 'completed'
    //   : 'waiting';
    const agentPhase: AgentPhase = 'working';

    // 에이전트 버블에 model/context + 토큰 사용량 주입
    const enrichedAgents = aliveAgents.map((a) => {
      // cwd 없어도 readContextInfo 는 sessionId 전역 탐색 폴백이 있어 시도한다
      // (워크트리 isolation 세션은 sessionCwds 가 부모/미등록이라 cwd 가 비거나 어긋남).
      const cwd = this.sessionCwds.get(a.path) ?? '';
      const ctx = peekContextInfo(cwd, a.path);

      const ownIn = ctx?.cumulativeInputTokens ?? 0;
      const ownOut = ctx?.cumulativeOutputTokens ?? 0;

      // 서브에이전트 토큰 합산 + 최근 활동 sub 탐색.
      // 커스텀 에이전트는 자체 Claude 세션이 없으므로 "마지막으로 사용한 sub" 기준으로 context/model 표시.
      // (일반 에이전트도 ctx 가 비면 동일 경로로 sub fallback — 기존 동작과 호환)
      const subs = subAgentManager.getAllSubs(a.id);
      let subIn = 0;
      let subOut = 0;
      let latestSub: SubAgent | null = null;
      for (const s of subs) {
        subIn += s.totalInputTokens ?? 0;
        subOut += s.totalOutputTokens ?? 0;
        if (!s.sessionId) continue;
        if (!latestSub || s.lastActivityAt > latestSub.lastActivityAt) {
          latestSub = s;
        }
      }
      const isCodex = this.getAgentConfig(a.id)?.provider?.kind === 'codex-cli';
      const subCtx = latestSub
        ? (isCodex ? readCodexContext(latestSub.sessionId) : peekContextInfo(cwd, latestSub.sessionId))
        : null;

      // 커스텀 에이전트는 subCtx 우선(= 마지막 sub 기준). 그 외는 자체 세션 정보 우선.
      const preferSub = Boolean(a.customCreated);
      const latestSubModel = realModelName(latestSub?.modelName);
      const modelName = preferSub
        ? (subCtx?.modelName ?? latestSubModel ?? ctx?.modelName)
        : (ctx?.modelName ?? subCtx?.modelName ?? latestSubModel);
      const contextUsed = preferSub
        ? (subCtx?.contextUsed ?? ctx?.contextUsed)
        : (ctx?.contextUsed ?? subCtx?.contextUsed);
      const contextMax = preferSub
        ? (subCtx?.contextMax ?? ctx?.contextMax)
        : (ctx?.contextMax ?? subCtx?.contextMax);
      // 커스텀일 때만, 그리고 sub 쪽 데이터가 실제로 쓰였을 때만 sub 라벨 첨부.
      const contextSourceSubLabel = preferSub && latestSub && (subCtx?.modelName || latestSubModel)
        ? latestSub.label
        : undefined;

      const totalIn = ownIn + subIn;
      const totalOut = ownOut + subOut;

      // 어떤 토큰 정보도 없으면 기본값만 반환
      if (!modelName && totalIn === 0 && contextUsed === undefined) return { ...a };

      return {
        ...a,
        modelName,
        contextUsed,
        contextMax,
        ownInputTokens: ownIn,
        ownOutputTokens: ownOut,
        totalInputTokens: totalIn,
        totalOutputTokens: totalOut,
        ...(contextSourceSubLabel ? { contextSourceSubLabel } : {}),
      };
    });

    // 실제 에이전트 정보 → AgentConfig 자동 동기화
    this.syncDetectedAgentConfigs(enrichedAgents);

    // 숨긴 프로젝트는 탭바에서 제외. worktree 프로젝트는 부모 안으로 흡수되므로 탭 노출 금지.
    const visibleProjects: Record<string, ProjectInfo> = {};
    for (const info of this.projects.values()) {
      if (this.hiddenProjects.has(info.name)) continue;
      if (info.parentProjectPath) continue; // worktree — 부모 탭 안에서만 보임
      visibleProjects[info.name] = info;
    }

    // §5.23 웹 버블 묶기 — 실어 보내기 직전에 **모양만** 바꿔 끼운다. 노드·엣지 장부, 기록(`domainEntries`),
    //   체크포인트는 그대로라 묶기를 끄면 다음 스냅샷에서 호스트마다 버블 하나로 돌아온다.
    const nodeProjects = this.buildNodeProjects();
    const domainEntries = this.web.buildDomainEntriesRecord();
    let shippedTopFolders = topFolders;
    let shippedEdges = this.mainEdges.getAll();
    const shippedAgentIds = new Set(enrichedAgents.map((a) => a.id));
    let producedFoldIds: ReadonlySet<string> = new Set();
    if (isWebGroupActive(this.externalView.webGroup)) {
      const folded = groupWebBubbles({
        topFolders,
        edges: shippedEdges,
        agentIds: shippedAgentIds,
        entryCount: (nodeId) => domainEntries[nodeId]?.length ?? 0,
        // (B) 종류를 경로로 가르는 근거 — 그 호스트에서 읽은 주소, 최신이 앞(묶기가 종류를 잴 때만 부른다).
        urlsOf: (nodeId) => (domainEntries[nodeId] ?? [])
          .filter((e) => typeof e.url === 'string' && e.url.length > 0)
          .sort((a, b) => b.at - a.at)
          .map((e) => e.url!),
        positionOf: (foldId) => this.externalView.webFoldPositions.get(foldId),
      }, this.externalView.webGroup);
      shippedTopFolders = folded.topFolders;
      shippedEdges = folded.edges;
      producedFoldIds = new Set(folded.folds.keys());
      for (const [foldId, group] of folded.folds) {
        // 귀속은 주인 에이전트의 탭 프로젝트다 — 호스트 버블 귀속(`routeWebTool`)과 같은 규칙. 모르면
        //   구성원 호스트의 귀속을 빌린다(§5.24 척도가 프로젝트별로 잰다).
        const owner = this.agentTabProjectName(group.agentId)
          ?? group.hostIds.map((id) => nodeProjects[id]).find((p) => p !== undefined);
        if (owner !== undefined) nodeProjects[foldId] = owner;
      }
    }
    // 접힌 자리를 버린다 — ① 주인 에이전트가 장부에서 사라졌거나 ② 주인이 이번 스냅샷에 실렸는데 그 묶음이 서지
    //   않았을 때(묶음이 풀렸다). 묶음이 생기고 풀릴수록 쌓이기만 하는 맵이 되지 않게. 스냅샷에 안 실린 에이전트(숨긴
    //   탭)의 자리는 남긴다 — 다시 보일 때 옮겨 둔 자리에서 서야 한다.
    if (this.externalView.webFoldPositions.size > 0) {
      const liveAgentIds = new Set<string>();
      for (const a of this.agents.values()) liveAgentIds.add(a.id);
      for (const foldId of [...this.externalView.webFoldPositions.keys()]) {
        const agentId = webFoldAgentId(foldId);
        if (agentId === null || !liveAgentIds.has(agentId)
          || (shippedAgentIds.has(agentId) && !producedFoldIds.has(foldId))) {
          this.externalView.webFoldPositions.delete(foldId);
        }
      }
    }

    const snapshot: GraphSnapshot = {
      projects: visibleProjects,
      agents: enrichedAgents,
      topFolders: shippedTopFolders,
      children,
      edges: shippedEdges,
      innerEdges,
      satellites,
      bashHistory: this.buildBashHistoryRecord(),
      runningServers: this.buildRunningServersRecord(),
      agentEvents: this.buildAgentEvents(),
      agentProjects: this.buildAgentProjects(),
      nodeProjects,
      fileEdits: this.fileHistory.buildFileEditsRecord(),
      // §5.23 도메인 버블별 웹 이력 — 접어 보기에서도 키는 호스트 노드 id 그대로다(패널이 호스트별로 읽는다).
      domainEntries,
      commandQueues: this.buildCommandQueuesRecord(),
      completedCommands: this.buildCompletedCommandsRecord(),
      // §5.5 #17-9 — 지금 백단에서 도는 Task 서브에이전트. 런타임 전용 — 체크포인트 직렬화에 절대 넣지 않는다. 없으면 undefined(클라 활동바 항목이 사라진다).
      runningSubagentTasks: subAgentManager.getRunningSubagentTasks(),
      // §5.5 #17-9 ⑦(b) — 방금 끝난 자식(부모별 최근 5건 + 결과 발췌). 같은 이유로 런타임 전용이다.
      finishedSubagentTasks: subAgentManager.getFinishedSubagentTasks(),
      // subAgents 스냅샷에 contextUsed/contextMax 주입 — 클라이언트가 IDE에서 선택한 sub로
      // 커스텀 에이전트 버블 게이지를 전환할 때 필요. (서버는 부모 cwd + sub.sessionId 만 알면 JSONL 읽기 가능.)
      subAgents: (() => {
        const raw = subAgentManager.getSnapshot();
        const out: Record<string, SubAgent[]> = {};
        // 이 인스턴스가 소유한 agent 와 cwd 만 낸다 — 남의 sub 를 그대로 내보내면 mergeSnapshots 에서 소유 인스턴스의 enriched sub 를 덮는다.
        const ownedAgentCwd = new Map<string, string>();
        for (const [sid, ag] of this.agents) {
          const cwd = this.sessionCwds.get(sid);
          if (cwd) ownedAgentCwd.set(ag.id, cwd);
        }
        for (const [agentId, subs] of Object.entries(raw)) {
          const cwd = ownedAgentCwd.get(agentId);
          if (!cwd) continue; // 다른 인스턴스 소유 — 여기선 출력하지 않음
          const agentConfig = this.getAgentConfig(agentId);
          const isCodex = agentConfig?.provider?.kind === 'codex-cli';
          out[agentId] = subs.map((s) => {
            if (!s.sessionId) return s;
            const codexInfo = isCodex ? readCodexContext(s.sessionId) : null;
            const info = isCodex ? codexInfo : peekContextInfo(cwd, s.sessionId);
            if (!info) return s;
            return {
              ...s,
              contextUsed: info.contextUsed,
              contextMax: info.contextMax,
              // 대화록의 마지막 응답이 먼저다 — 매니저 값은 명령이 끝날 때만 갱신돼, 앞세우면 모델을 바꾼 첫 턴 내내 옛 이름이 뜬다.
              modelName: info.modelName ?? realModelName(s.modelName),
              ...(isCodex ? { reasoningEffort: codexInfo?.reasoningEffort } : {}),
              // §5.5 — 누적 토큰도 여기서 싣는다(`subAgentManager` 는 명령이 끝날 때만 갱신해 도는 세션은 숫자가 언다). 합산식은 `readSessionTokenData` 와 같다(input + cacheRead + cacheCreate).
              // 스냅샷 사본이라 매니저 누적 상태는 안 건드린다.
              totalInputTokens: info.cumulativeInputTokens,
              totalOutputTokens: info.cumulativeOutputTokens,
            };
          }).map((s) => {
            // §4 (상태바 모델 칸 ⑥) — 실측 모델을 채운 뒤에 대조한다. 사본에만 실어 체크포인트로 새지 않는다.
            const pendingModel = subAgentManager.getPendingModel(s, agentConfig, realModelName(s.modelName));
            const autoCompact = subAgentManager.getAutoCompact(s.id);
            return pendingModel || autoCompact
              ? { ...s, ...(pendingModel ? { pendingModel } : {}), ...(autoCompact ? { autoCompact } : {}) }
              : s;
          });
        }
        return out;
      })(),
      agentPhase,
      activeAgentCount: activeCount,
      satellitePositions: Object.fromEntries(this.satellitePositions),
      pipelineChildren: pipelineManager.getChildrenSnapshot(),
      pipelines: pipelineManager.getPipelinesSnapshot(),
      agentConfigs: this.getAgentConfigsSnapshot(),
      taskEdges: this.getTaskEdgesSnapshot(),
      // sessionSources/Statuses는 Manager 레벨에서 sessionLifecycle이 주입
      sessionSources: {},
      sessionStatuses: {},
      worktreeProjects: this.buildWorktreeProjectsRecord(),
      uiLocale: this.uiLocale,
      commentBoxes: this.getCommentBoxes(),
      captureBubbles: this.getCaptureBubbles(),
      appBubbles: this.getAppBubbles(),
      playBubbles: this.getPlayBubbles(),
      specDocs: this.getSpecDocs(),
      reviewRequests: this.getReviewRequests(),
      labRuns: this.getLabRuns(),
      shelfBubbles: this.getShelfBubbles(),
      // §5.21 — 전선용 지도(세션 날짜 분해는 빼고 실는다 — 그건 체크포인트 몫).
      costMaps: this.audit.costMapService.getSnapshot(),
      // §5.22 — 감사 원장(집계는 서버가 접어서 실어 준다 — 클라가 다시 세지 않는다).
      auditLogs: this.audit.auditLogService.getSnapshot(),
      // §5.3 #12-3 — 자물쇠(프로젝트 이름 키). 버블 글리프·우클릭 메뉴가 이것으로 그린다.
      pathLocks: this.getPathLocksByProject(),
      // §5.26 — 컨텍스트 보험 원장. 전선용은 상한이 걸린 최근분이고, 전문은 §7.23 팝업이 REST 로 받는다.
      contextInsurance: this.insurance.attachInsuranceDerived(this.insurance.insuranceService.getSnapshot()),
      debugBreakpoints: this.automation.debugBreakpoints.size > 0
        ? Object.fromEntries([...this.automation.debugBreakpoints].map(([k, v]) => [k, [...v]]))
        : undefined,
      layoutBoundsByProject: this.layoutBoundsByProject.size > 0
        ? Object.fromEntries(this.layoutBoundsByProject)
        : undefined,
      contis: this.contiBoards.contis.size > 0 ? this.getContisRecord() : undefined,
      activeContiWork: this.contiBoards.activeContiWork.size > 0 ? this.contiBoards.getActiveContiWorkRecord() : undefined,
      recentToolDurations: this.compaction.recentToolDurations.size > 0 ? this.compaction.getRecentToolDurations() : undefined,
      compactCounts: this.compaction.compactCounts.size > 0 ? this.getCompactCounts() : undefined,
      skillUsageCounts: this.getSkillUsageCountsRecord(),
      autoAgentSummaries: this.autoRuns.autoAgentSummaries.size > 0 ? this.getAutoAgentSummaries() : undefined,
      autoAgentRuns: this.autoRuns.getAutoAgentRunsRecord(),
      agentReports: this.getAgentReportsRecord(),
      agentMemos: this.getAgentMemosRecord(),
      canvasMemos: this.cards.getCanvasMemosRecord(),
      agentQuestions: this.cards.getAgentQuestionsRecord(),
      agentReviews: this.getAgentReviewsRecord(),
      agentLists: this.cards.getAgentListsRecord(),
      agentFeedbacks: this.cards.getAgentFeedbacksRecord(),
      sessionLoops: this.getSessionLoopsRecord(),
      // §5.5 #17-35 — 검증 이력(세션 탭 키). 루프와 같은 자리에 나란히 실린다.
      verificationRuns: this.getVerificationRunsRecord(),
      // §5.5 #17-35 ⑨ — 시연 목록. 실행 폼이 "무엇을 실어 보낼 수 있는지" 를 이걸로 그린다.
      verificationDemos: this.verifications.getVerificationDemosRecord(),
      sessionGoals: this.getSessionGoalsRecord(),
      // §5.5 #17-17 ⑪(a) — 단계 지도가 쓰는 종류 카드.
      visualKinds: this.getVisualKindsRecord(),
      // §5.5 #17-17 ⑫(a) — 무대 팔레트에 설 "배운 행동". 프로젝트 전역 집계라 스코프와 무관하게 전량이다.
      goalActions: this.kinds.getGoalActionsList(),
      // §5.1 #3-4 (A) — 세션 간 메시지(관찰). `live` 는 이 순간 서버가 찍는다.
      sessionMessages: this.messages.getSessionMessagesSnapshot(nowMs),
      // §5.5 #17-28 — 주입원 오버라이드. 화면이 "무엇이 꺼져 있는지"를 스냅샷만으로도 알 수 있게.
      contextOverrides: this.getContextOverrides(),
      // §5.10 — 자동 목표 요약(꺼진 프로젝트에는 실리지 않는다).
      autoGoal: this.getAutoGoalSummary(),
      // §5.3 #10-4 — 오케스트라 요약(설정도 런도 없는 프로젝트에는 실리지 않는다).
      orchestra: this.getOrchestraSummary(),
      // §5.3 #10-5 — 설정 덜어내기 요약(설정도 기록도 없는 프로젝트에는 실리지 않는다).
      configTrim: this.automation.getConfigTrimSummary(),
    };

    // (2b) 계산 결과를 캐시에 저장 — 슬롯 상한을 넘으면 가장 오래 전에 넣은 것부터 버린다
    //      (Map 은 삽입 순서를 지키므로 첫 키가 곧 가장 오래된 슬롯이다).
    if (this.snapshotCache.size >= ProjectGraph.SNAPSHOT_CACHE_SLOTS) {
      const oldest = this.snapshotCache.keys().next();
      if (!oldest.done) this.snapshotCache.delete(oldest.value);
    }
    this.snapshotCache.set(cacheKey, { snapshot, version: this.mutationVersion, cachedAt: nowMs });
    return snapshot;
  }

  /**
   * §9 — 범위와 무관하게 늘 전량으로 재는 값 ①: 파일 버블 크기 척도(좁힌 스냅샷으로 재면 폴더를 드나들 때마다 크기가 바뀐다).
   * 대상은 좁히기 전과 같다(살아 있는 폴더의 위성 파일 + 최상위 파일 노드, 숨긴 프로젝트 제외).
   */
  getFileSizeExtent(): { min: number; max: number } {
    // §9 — 방송마다 전 프로젝트에서 재는 척도라, 안 바뀐 프로젝트도 stat TTL(3초)마다 파일 전부를 `statSync` 했다.
    //   판본이 그대로면 `FILE_SIZE_EXTENT_TTL` 동안 앞 값을 쓴다(밖에서 고친 파일 크기는 그만큼 늦게 척도에 든다).
    const nowMs = Date.now();
    const memo = this.fileSizeExtentMemo;
    if (memo !== null && memo.version === this.mutationVersion && nowMs - memo.at < ProjectGraph.FILE_SIZE_EXTENT_TTL) {
      return memo.value;
    }
    const value = this.computeFileSizeExtent();
    this.fileSizeExtentMemo = { version: this.mutationVersion, at: nowMs, value };
    return value;
  }

  private static readonly FILE_SIZE_EXTENT_TTL = 10_000;
  private fileSizeExtentMemo: { version: number; at: number; value: { min: number; max: number } } | null = null;

  private computeFileSizeExtent(): { min: number; max: number } {
    let min = Infinity;
    let max = 0;
    // ⚠ `node.fileSize` 를 읽으면 안 된다 — 그 값은 `enrichNode` 가 붙이는 것이고, 메모리의
    //   원본 노드에는 없다(체크포인트에도 저장되지 않는다). 같은 캐시를 같은 규칙으로 본다.
    const take = (nodePath: string, node: BubbleData | undefined): void => {
      if (!node || node.bubbleType !== 'file') return;
      const absPath = node.absolutePath ?? this.resolveAbsolutePath(nodePath) ?? undefined;
      if (!absPath) return;
      const size = this.lookupFileSize(absPath, node.lastActivity);
      if (size === undefined) return;
      if (size < min) min = size;
      if (size > max) max = size;
    };
    for (const [folderPath, filePaths] of this.satelliteMap) {
      const folder = this.nodes.get(folderPath);
      if (!folder || !this.isAlive(folder)) continue;
      for (const fp of filePaths) {
        const node = this.nodes.get(fp);
        if (node && SATELLITE_TYPES.has(node.bubbleType) && this.isAlive(node)) take(fp, node);
      }
    }
    for (const p of this.topLevelPaths) {
      const node = this.nodes.get(p);
      if (node && this.isAlive(node) && !this.isNodeHidden(p)) take(p, node);
    }
    return { min: min === Infinity ? 0 : min, max };
  }

  /**
   * §9 — 늘 전량으로 재는 값 ②: §5.24 히트맵 척도(좁혀 재면 색이 바뀐다). 읽기·쓰기 척도는 따로(나눠 쓰면 쓰기 지도가 차갑게 눌린다).
   * 소유 프로젝트 모르는 노드는 따로 돌려 합칠 때 얹는다. 바닥은 0 이라 최대값만.
   */
  getHeatCountMaxes(): { read: HeatAxisMaxes; write: HeatAxisMaxes } {
    const read: HeatAxisMaxes = { byProject: {}, unowned: 0, valuesByProject: {}, unownedValues: [] };
    const write: HeatAxisMaxes = { byProject: {}, unowned: 0, valuesByProject: {}, unownedValues: [] };
    for (const [nodePath, node] of this.nodes) {
      if (!isHeatBubbleType(node.bubbleType)) continue;
      if (!this.isAlive(node) || this.isNodeHidden(nodePath)) continue;
      const owner = this.nodeProjectNames.get(nodePath);
      for (const [axis, out] of [['read', read], ['write', write]] as const) {
        // §2.1 (A) — 접합은 자기 히트가 늘 0 이라 자손 합을 본다 — 클라이언트와 **같은 함수**로.
        const c = heatValueOf(node, axis);
        if (!Number.isFinite(c) || c <= 0) continue;
        if (owner === undefined) {
          if (c > out.unowned) out.unowned = c;
          out.unownedValues.push(c);
          continue;
        }
        if (c > (out.byProject[owner] ?? 0)) out.byProject[owner] = c;
        (out.valuesByProject[owner] ??= []).push(c);
      }
    }
    return { read, write };
  }

  getUiLocale(): UiLocale {
    return this.uiLocale;
  }

  setUiLocale(locale: UiLocale): boolean {
    if (this.uiLocale === locale) return false;
    this.uiLocale = locale;
    return true;
  }

  /** 루트 캔버스 바운딩 박스 — projectName 키로 저장. 변경되면 true 반환(체크포인트 dirty). */
  setLayoutBounds(projectName: string, hw: number, hh: number): boolean {
    const cur = this.layoutBoundsByProject.get(projectName);
    if (cur && cur.hw === hw && cur.hh === hh) return false;
    this.layoutBoundsByProject.set(projectName, { hw, hh });
    return true;
  }


  /** worktree 버블 ID → worktree 프로젝트명 매핑. 드릴다운 시 클라이언트 에이전트 필터 전환용. */
  private buildWorktreeProjectsRecord(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const info of this.projects.values()) {
      if (!info.parentProjectPath) continue;
      const wtKey = normalize(info.path);
      const node = this.nodes.get(wtKey);
      if (node) result[node.id] = info.name;
    }
    return result;
  }

  /** v2 체크포인트 직렬화 (Record 기반 깔끔한 포맷) */
  toCheckpoint(): ProjectCheckpoint {
    const project = this.getPrimaryProject() ?? { name: 'unknown', path: '' };

    const agents: Record<string, BubbleData> = {};
    for (const [k, v] of this.agents) agents[k] = v;
    const nodes: Record<string, BubbleData> = {};
    for (const [k, v] of this.nodes) nodes[k] = v;
    const projects: Record<string, ProjectInfo> = {};
    for (const [k, v] of this.projects) projects[k] = v;

    const childrenMap: Record<string, string[]> = {};
    for (const [k, v] of this.childrenMap) childrenMap[k] = [...v];
    const satelliteMap: Record<string, string[]> = {};
    for (const [k, v] of this.satelliteMap) satelliteMap[k] = [...v];
    // agentSpecialPaths 제거 — bash/iframe은 agent.persistSatellites에 직접 포함
    const nodeAgentRefs: Record<string, string[]> = {};
    for (const [k, v] of this.nodeAgentRefs) nodeAgentRefs[k] = [...v];
    const agentTurnNodes: Record<string, string[]> = {};
    for (const [k, v] of this.agentTurnNodes) if (v.size > 0) agentTurnNodes[k] = [...v];
    const sessionCwds: Record<string, string> = {};
    for (const [k, v] of this.sessionCwds) sessionCwds[k] = v;
    const nodeProjectRoots: Record<string, string> = {};
    for (const [k, v] of this.nodeProjectNames) nodeProjectRoots[k] = v;

    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [k, v] of this.history.bashHistory) bashHistory[k] = v;
    const runningServers: Record<string, ServerEntry[]> = {};
    for (const [k, v] of this.servers.runningServers) runningServers[k] = v;
    const fileEdits: Record<string, FileEdit[]> = {};
    for (const [k, v] of this.fileHistory.fileEdits) fileEdits[k] = v;
    const domainEntries: Record<string, WebEntry[]> = {};
    for (const [k, v] of this.web.domainEntries) domainEntries[k] = v;

    return {
      version: 1,
      project,
      seq: this.seq,
      savedAt: Date.now(),

      graph: {
        agentCounter: this.agentCounter,
        agents,
        nodes,
        projects,
        hierarchy: {
          topLevelPaths: [...this.topLevelPaths],
          childrenMap,
          satelliteMap,
        },
        refs: {
          nodeAgentRefs,
          sessionCwds,
          nodeProjectRoots,
          agentTurnNodes,
        },
      },

      activity: {
        bashHistory,
        runningServers,
        fileEdits,
        domainEntries,
      },

      edges: {
        main: this.mainEdges.toSnapshot(),
        inner: this.innerEdges.toSnapshot(),
      },

      subAgents: subAgentManager.getSnapshot(),
      archivedSubAgents: (() => {
        const snap = subAgentManager.getArchiveSnapshot();
        return Object.keys(snap).length > 0 ? snap : undefined;
      })(),
      subAgentCounter: subAgentManager.getCounter(),
      customLabels: Object.fromEntries(this.customLabels),
      commandQueues: this.serializeCommandQueues(),
      completedCommands: this.serializeCompletedCommands(),
      hiddenProjects: this.hiddenProjects.size > 0 ? [...this.hiddenProjects] : undefined,
      pipelines: pipelineManager.getPipelinesSnapshot(),
      // §4 (설정 3층) — 권위는 `agentConfigOverrides`(갈라진 칸만). `agentConfigs` 는 완성본 사본으로
      //   계속 적는다 — 되돌아간 구버전 앱은 그 필드만 읽으므로, 빼면 다운그레이드한 사용자의
      //   에이전트가 전부 내장 기본으로 돌아간다(§3.2.1-5).
      agentConfigs: this.agentConfigOverrides.size > 0 ? this.getAgentConfigsSnapshot() : undefined,
      agentConfigOverrides: this.agentConfigOverrides.size > 0 ? this.getAgentConfigOverridesSnapshot() : undefined,
      observedTools: this.observedTools.size > 0
        ? Object.fromEntries([...this.observedTools].map(([k, v]) => [k, [...v]]))
        : undefined,
      manuallyConfigured: this.manuallyConfigured.size > 0 ? [...this.manuallyConfigured] : undefined,
      taskEdges: this.edges.taskEdges.size > 0 ? Object.fromEntries(this.edges.taskEdges) : undefined,
      dismissedIframes: this.iframes.dismissedIframes.size > 0
        ? Object.fromEntries([...this.iframes.dismissedIframes].map(([k, v]) => [k, [...v]]))
        : undefined,
      uiLocale: this.uiLocale,
      commentBoxes: this.items.commentBoxes.size > 0 ? [...this.items.commentBoxes.values()] : undefined,
      // §5.5 #17-20 ⑩ — 이 프로젝트의 중단점(메모리 포맷)
      debugBreakpoints: this.automation.debugBreakpoints.get(project.name)?.length
        ? [...(this.automation.debugBreakpoints.get(project.name) as DebugBreakpoint[])]
        : undefined,
      // §5.11 정독 게이트 — 이 프로젝트의 설정 한 벌(경로 키로 찾는다 — 표시명은 바뀔 수 있다).
      specReadingSettings: this.automation.specReadingSettings.get(specSettingsKey(project.path)),
      autoGoalSettings: this.automation.autoGoalSettings.get(specSettingsKey(project.path)),
      // §5.3 #10-4 오케스트라 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·지휘 기록이 사라진다.
      orchestraSettings: this.automation.orchestraSettings.get(specSettingsKey(project.path)),
      orchestraRuns: (() => {
        const list = this.automation.orchestraRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.3 #10-5 설정 덜어내기 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·덜어낸 기록이 사라진다.
      configTrimSettings: this.automation.configTrimSettings.get(specSettingsKey(project.path)),
      configTrimRuns: (() => {
        const list = this.automation.configTrimRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      captureBubbles: this.items.captureBubbles.size > 0 ? [...this.items.captureBubbles.values()] : undefined,
      appBubbles: this.items.appBubbles.size > 0 ? [...this.items.appBubbles.values()] : undefined,
      playBubbles: this.items.playBubbles.size > 0 ? [...this.items.playBubbles.values()] : undefined,
      specDocs: this.specs.specDocs.size > 0 ? [...this.specs.specDocs.values()] : undefined,
      reviewRequests: this.reviews.reviewRequests.size > 0 ? [...this.reviews.reviewRequests.values()] : undefined,
      labRuns: this.labs.labRuns.size > 0 ? [...this.labs.labRuns.values()] : undefined,
      shelfBubbles: this.shelf.shelfBubbles.size > 0 ? [...this.shelf.shelfBubbles.values()] : undefined,
      // §5.21 — 비용·토큰 지도(세션 날짜 분해 포함).
      costMap: this.audit.costMapService.toCheckpoint(project.name),
      // §5.22 — 감사 원장. 결정 이력은 재계산이 불가능하므로 빠뜨리면 영영 없다.
      auditLog: this.audit.auditLogService.toCheckpoint(project.name),
      // §5.3 #12-3 — 자물쇠. 사용자가 손으로 건 보호라 빠뜨리면 껐다 켠 순간 AI 가 그대로 연다.
      pathLocks: this.audit.pathLocks.get(project.name)?.length ? this.getPathLocks(project.name) : undefined,
      // §5.26 — 컨텍스트 보험 색인. 바이트는 디스크에 있고 **이 줄이 그 바이트를 가리키는 유일한 손**이다.
      // 여기서 빠지면 blob 은 남고 원장만 사라져 되돌릴 수 없는 고아가 된다(다음 청소가 지운다).
      contextInsurance: this.insurance.insuranceService.toCheckpoint(project.name),
      layoutBoundsHalfWidth: this.layoutBoundsByProject.get(project.name)?.hw,
      layoutBoundsHalfHeight: this.layoutBoundsByProject.get(project.name)?.hh,
      // §2.1 #5 — 디테일 창에서 정한 이 프로젝트의 외부 폴더 통합 깊이. 없으면 기본값을 따른다.
      externalFolderMergeDepth: this.externalView.externalFolderMergeDepthByProject.get(project.name),
      contis: this.contiBoards.contis.size > 0 ? this.getContisRecord() : undefined,
      compactCounts: this.compaction.compactCounts.size > 0 ? this.getCompactCounts() : undefined,
      skillUsageCounts: this.getSkillUsageCountsFlat(),
      autoAgentSummaries: this.autoRuns.autoAgentSummaries.size > 0 ? this.getAutoAgentSummaries() : undefined,
      autoAgentRuns: this.autoRuns.getAutoAgentRunsRecord(),
      agentReports: this.getAgentReportsRecord(),
      // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결(메모리 포맷).
      agentLinkRecords: this.links.agentLinkRecords.size > 0 ? Object.fromEntries(this.links.agentLinkRecords) : undefined,
      agentMemos: this.getAgentMemosRecord(),
      canvasMemos: this.cards.getCanvasMemosRecord(),
      agentQuestions: this.cards.getAgentQuestionsRecord(),
      agentReviews: this.getAgentReviewsRecord(),
      agentLists: this.cards.getAgentListsRecord(),
      agentFeedbacks: this.cards.getAgentFeedbacksRecord(),
      sessionLoops: this.getSessionLoopsRecord(),
      // §5.5 #17-35 — 검증 이력(세션 탭 키). 루프와 같은 자리에 나란히 실린다.
      verificationRuns: this.getVerificationRunsRecord(),
      // §5.5 #17-35 ⑨ — 시연 목록. 실행 폼이 "무엇을 실어 보낼 수 있는지" 를 이걸로 그린다.
      verificationDemos: this.verifications.getVerificationDemosRecord(),
      sessionGoals: this.getSessionGoalsRecord(),
      // §5.5 #17-17 ⑪(a) — 단계 지도가 쓰는 종류 카드.
      visualKinds: this.getVisualKindsRecord(),
      // §5.5 #17-17 ⑫(b) — 팔레트 고정(메모리 포맷). 목록 자체는 파생이라 실리지 않는다.
      pinnedGoalActions: this.kinds.getPinnedGoalActions(),
      contextOverrides: this.getContextOverrides(),
    };
  }

  /**
   * 명령 큐/아카이브 키(sessionId) → 소유 agentId. 서브에이전트(워크트리·agent-view)의 sessionId·agentViewSessionId 로 부모 커스텀 에이전트에 귀속한다
   * (processHookEvent 와 같은 매핑) — 없으면 그 키로 쌓인 result 가 통째 빠진다(DetailPanel "Prompts (0)").
   */
  private resolveCommandOwnerAgentId(sessionId: string): string | null {
    const direct = this.agents.get(sessionId);
    if (direct) return direct.id;
    const sub = subAgentManager.getAllSubsFlat().find(
      (s) => s.sessionId === sessionId || s.agentViewSessionId === sessionId,
    );
    return sub?.parentAgentId ?? null;
  }

  /** completedCommandArchive → agentId 기반 Record (GraphSnapshot용) */
  private buildCompletedCommandsRecord(): Record<string, QueuedCommand[]> {
    const result: Record<string, QueuedCommand[]> = {};
    for (const [sessionId, cmds] of this.completedCommandArchiveRef) {
      if (cmds.length === 0) continue;
      const agentId = this.resolveCommandOwnerAgentId(sessionId);
      if (!agentId) continue;
      // 같은 부모로 매핑되는 키가 여럿일 수 있어 누적(덮어쓰기 ❌).
      result[agentId] = result[agentId] ? [...result[agentId], ...cmds] : [...cmds];
    }
    return result;
  }

  /** commandQueues 직렬화 (sessionId → QueuedCommand[], 비어있는 건 제외) */
  private serializeCommandQueues(): Record<string, QueuedCommand[]> {
    const result: Record<string, QueuedCommand[]> = {};
    for (const [sessionId, cmds] of this.commandQueuesRef) {
      if (cmds.length > 0) result[sessionId] = [...cmds];
    }
    return result;
  }

  /** completedCommandArchive 직렬화 (sessionId → QueuedCommand[], 비어있는 건 제외) */
  private serializeCompletedCommands(): Record<string, QueuedCommand[]> | undefined {
    const result: Record<string, QueuedCommand[]> = {};
    let hasAny = false;
    for (const [sessionId, cmds] of this.completedCommandArchiveRef) {
      if (cmds.length > 0) { result[sessionId] = [...cmds]; hasAny = true; }
    }
    return hasAny ? result : undefined;
  }

  // ─── 프로젝트별 필터링 헬퍼 ───

  /** 프로젝트에 속하는 세션 ID 집합 */
  /** ProjectInfo → "탭 프로젝트명". 워크트리는 부모 탭에 흡수되므로(§3.5, line 1960)
   *  parentProjectPath 체인을 따라 최상위 non-worktree 조상의 name 으로 접는다. */
  private resolveTabProjectName(proj: ProjectInfo | null, fallbackCwd: string): string {
    let cur = proj;
    const seen = new Set<string>();
    while (cur?.parentProjectPath && !seen.has(cur.path)) {
      seen.add(cur.path);
      const parent = this.projects.get(normalize(cur.parentProjectPath));
      if (!parent) break;
      cur = parent;
    }
    return cur?.name ?? path.basename(fallbackCwd);
  }

  private getProjectSessionIds(projectName: string): Set<string> {
    const result = new Set<string>();
    for (const [sessionId, cwd] of this.sessionCwds) {
      // 세션 cwd 가 워크트리여도 대화/명령/결과는 부모 탭에 귀속 — 아니면 completedCommands 가 워크트리 체크포인트에만 남아 워크트리 정리 때 사라진다(node/file 스코프는 별개 축).
      const proj = this.getProjectForCwd(cwd);
      const name = this.resolveTabProjectName(proj, cwd);
      if (name === projectName) result.add(sessionId);
    }
    // 안전망 — customCreated 인데 sessionCwds 에 cwd 가 없으면(등록 누락·구버전) primary 탭에 귀속시켜 저장 필터에서 안 빠지게. 다른 프로젝트 소속은 안 건드린다.
    if (projectName === this.getPrimaryProjectName()) {
      for (const [sessionId, agent] of this.agents) {
        if (agent.customCreated && !this.sessionCwds.has(sessionId)) {
          result.add(sessionId);
        }
      }
    }
    return result;
  }

  /** 프로젝트에 속하는 노드 경로 집합 */
  /** 이 탭에 흡수되는 프로젝트명 = 자신 + 자식 워크트리(§3.5). 체크포인트가 부모 탭에 self-contained 여야 한다 — isolation 워크트리는 repo 밖이라 부모 체크포인트가 유일 소스다. */
  private projectNamesForTab(tabName: string): Set<string> {
    const names = new Set<string>([tabName]);
    for (const info of this.projects.values()) {
      if (this.resolveTabProjectName(info, info.path) === tabName) names.add(info.name);
    }
    return names;
  }

  /** 사라진 버블의 소속 기록을 지운다. 아래에 자식을 거느린 자리는 남긴다 — 자식의 소속·계층이 그 사슬로 저장된다. */
  private forgetNodeOwnership(key: string): void {
    if (this.nodes.has(key) || this.childrenMap.has(key) || this.satelliteMap.has(key)) return;
    this.nodeProjectNames.delete(key);
  }

  /**
   * §9 (F) — 버블이 없는 키의 소속·계층 기록을 걷는다(불러올 때 한 번). 옛 판이 버블만 지우고 기록을 남겨 저장분이 계속 자랐다
   * (실측 2026-12-22: 버블 410개에 소속 23,267줄). 살아 있는 버블의 조상 자리는 남기고, 살아 있는 폴더의 자식 목록도
   * 그대로 둔다 — `childCount` 는 지워진 파일까지 센 누적 수다.
   */
  private pruneDeadNodeRecords(): void {
    const kept = new Set<string>(this.nodes.keys());
    // 조상의 조상까지 — 새로 남기기로 한 자리가 없을 때까지 돈다(깊이만큼만 돈다).
    for (let grew = true; grew;) {
      grew = false;
      for (const map of [this.childrenMap, this.satelliteMap]) {
        for (const [parent, members] of map) {
          if (kept.has(parent)) continue;
          for (const member of members) {
            if (!kept.has(member)) continue;
            kept.add(parent);
            grew = true;
            break;
          }
        }
      }
    }
    const before = this.nodeProjectNames.size;
    for (const map of [this.childrenMap, this.satelliteMap]) {
      for (const parent of [...map.keys()]) if (!kept.has(parent)) map.delete(parent);
    }
    for (const key of [...this.nodeProjectNames.keys()]) if (!kept.has(key)) this.nodeProjectNames.delete(key);
    const removed = before - this.nodeProjectNames.size;
    if (removed > 0) logger.info(`Dropped ${removed} ownership record(s) of bubbles that no longer exist`);
  }

  private getProjectNodePaths(projectName: string): Set<string> {
    const result = new Set<string>();
    const tabNames = this.projectNamesForTab(projectName);
    for (const [nodePath, name] of this.nodeProjectNames) {
      if (tabNames.has(name)) result.add(nodePath);
    }
    // 프로젝트 루트 키도 포함
    const rootKey = rootKeyFor(projectName);
    if (this.nodes.has(rootKey)) result.add(rootKey);
    return result;
  }

  /** 프로젝트에 속하는 버블 ID 집합 (에이전트 + 노드) */
  private getProjectBubbleIds(
    projectSessions: Set<string>,
    projectNodePaths: Set<string>,
  ): Set<string> {
    const result = new Set<string>();
    for (const [sessionId, agent] of this.agents) {
      if (projectSessions.has(sessionId)) {
        result.add(agent.id);
        // 에이전트 영구 위성(bash/iframe)도 포함 — 위성 위치 필터링에 필요
        for (const sat of agent.persistSatellites ?? []) {
          result.add(sat.id);
        }
      }
    }
    for (const nodePath of projectNodePaths) {
      const node = this.nodes.get(nodePath);
      if (node) result.add(node.id);
    }
    return result;
  }

  /** EdgeSnapshot에서 허용된 버블 ID만 포함하는 필터링된 스냅샷 생성 */
  private filterEdgeSnapshot(snapshot: EdgeSnapshot, allowedIds: Set<string>): EdgeSnapshot {
    const edges: Record<string, ActivityEdge> = {};
    const groups: Record<string, string> = {};
    const refs: Record<string, string[]> = {};

    for (const [edgeId, edge] of Object.entries(snapshot.edges)) {
      if (allowedIds.has(edge.source) && allowedIds.has(edge.target)) {
        edges[edgeId] = edge;
        const group = snapshot.groups[edgeId];
        if (group !== undefined) groups[edgeId] = group;
        const refList = snapshot.refs[edgeId];
        if (refList) refs[edgeId] = refList.filter((id) => allowedIds.has(id));
      }
    }

    return { edges, groups, refs };
  }

  /** 프로젝트별 필터링된 체크포인트 생성 — 해당 프로젝트 데이터만 포함 */
  toProjectCheckpoint(projectName: string): ProjectCheckpoint {
    const project = this.getProjectByName(projectName) ?? { name: projectName, path: '' };
    const projectSessions = this.getProjectSessionIds(projectName);
    const projectNodePaths = this.getProjectNodePaths(projectName);
    const projectBubbleIds = this.getProjectBubbleIds(projectSessions, projectNodePaths);

    // 에이전트 필터
    const agents: Record<string, BubbleData> = {};
    for (const [sessionId, agent] of this.agents) {
      if (projectSessions.has(sessionId)) agents[sessionId] = agent;
    }

    // 노드 필터
    const nodes: Record<string, BubbleData> = {};
    for (const nodePath of projectNodePaths) {
      const node = this.nodes.get(nodePath);
      if (node) nodes[nodePath] = node;
    }

    // 프로젝트 정보 — 이 탭 + 흡수되는 자식 워크트리 ProjectInfo 까지 함께 저장.
    // 워크트리 ProjectInfo(parentProjectPath 포함)가 부모 체크포인트에 있어야
    // 재시작 후 getProjectForCwd(워크트리경로)가 해석돼 에이전트가 워크트리 안에 남는다.
    const projects: Record<string, ProjectInfo> = {};
    for (const [k, v] of this.projects) {
      if (this.resolveTabProjectName(v, v.path) === projectName) projects[k] = v;
    }

    // 계층 구조 필터
    const topLevelPaths = [...this.topLevelPaths].filter((p) => projectNodePaths.has(p));

    const childrenMap: Record<string, string[]> = {};
    for (const [parent, children] of this.childrenMap) {
      if (projectNodePaths.has(parent)) {
        // 소속 기록이 없는 자식 = 이미 사라진 파일. 폴더의 누적 파일 수(`childCount`)가 이 목록의 길이라 남긴다.
        const filtered = [...children].filter((c) => projectNodePaths.has(c) || !this.nodeProjectNames.has(c));
        if (filtered.length > 0) childrenMap[parent] = filtered;
      }
    }

    const satelliteMap: Record<string, string[]> = {};
    for (const [folder, files] of this.satelliteMap) {
      if (projectNodePaths.has(folder)) {
        const filtered = [...files].filter((f) => projectNodePaths.has(f));
        if (filtered.length > 0) satelliteMap[folder] = filtered;
      }
    }

    // 참조 필터
    const nodeAgentRefs: Record<string, string[]> = {};
    for (const [nodePath, agentIds] of this.nodeAgentRefs) {
      if (projectNodePaths.has(nodePath)) {
        nodeAgentRefs[nodePath] = [...agentIds];
      }
    }
    // §5.1 #2-1 (B) — 이번 턴 장부도 이 프로젝트의 노드만(에이전트 id 는 그대로 — 프로젝트를 넘나드는 에이전트의 다른 쪽 장부는 그쪽 파일에).
    const agentTurnNodes: Record<string, string[]> = {};
    for (const [agentId, turn] of this.agentTurnNodes) {
      const mine = [...turn].filter((p) => projectNodePaths.has(p));
      if (mine.length > 0) agentTurnNodes[agentId] = mine;
    }

    const sessionCwds: Record<string, string> = {};
    for (const [sessionId, cwd] of this.sessionCwds) {
      if (projectSessions.has(sessionId)) sessionCwds[sessionId] = cwd;
    }

    const nodeProjectRoots: Record<string, string> = {};
    for (const nodePath of projectNodePaths) {
      const name = this.nodeProjectNames.get(nodePath);
      if (name) nodeProjectRoots[nodePath] = name;
    }

    // 활동 데이터 필터
    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [sessionId, entries] of this.history.bashHistory) {
      if (projectSessions.has(sessionId)) bashHistory[sessionId] = entries;
    }

    const runningServers: Record<string, ServerEntry[]> = {};
    for (const [sessionId, entries] of this.servers.runningServers) {
      if (projectSessions.has(sessionId)) runningServers[sessionId] = entries;
    }

    // 노드가 실재하는 경로의 편집만 저장한다(노드 필터와 같은 기준) — 노드 없는 경로는 화면(`buildFileEditsRecord`)이 건너뛰는 죽은 데이터다(실측 94키 1.15MB).
    const fileEdits: Record<string, FileEdit[]> = {};
    for (const [filePath, edits] of this.fileHistory.fileEdits) {
      if (projectNodePaths.has(filePath) && this.nodes.has(filePath)) fileEdits[filePath] = edits;
    }
    // §5.23 — 도메인 이력도 같은 기준(노드가 이 프로젝트 것이고 살아 있는 키만).
    // 여기 빠뜨리면 껐다 켤 때 통째로 사라진다(§3.2 영속 함정).
    const domainEntries: Record<string, WebEntry[]> = {};
    for (const [key, entries] of this.web.domainEntries) {
      if (projectNodePaths.has(key) && this.nodes.has(key)) domainEntries[key] = entries;
    }

    // 엣지 필터
    const mainSnapshot = this.filterEdgeSnapshot(this.mainEdges.toSnapshot(), projectBubbleIds);
    const innerSnapshot = this.filterEdgeSnapshot(this.innerEdges.toSnapshot(), projectBubbleIds);

    // SubAgent 필터
    const allSubAgents = subAgentManager.getSnapshot();
    const filteredSubAgents: Record<string, import('@vibisual/shared').SubAgent[]> = {};
    for (const [agentId, subs] of Object.entries(allSubAgents)) {
      if (projectBubbleIds.has(agentId)) filteredSubAgents[agentId] = subs;
    }
    const allArchivedSubs = subAgentManager.getArchiveSnapshot();
    const filteredArchivedSubs: Record<string, import('@vibisual/shared').SubAgent[]> = {};
    for (const [agentId, subs] of Object.entries(allArchivedSubs)) {
      if (projectBubbleIds.has(agentId)) filteredArchivedSubs[agentId] = subs;
    }

    // customLabels 필터
    const customLabels: Record<string, string> = {};
    for (const [agentId, label] of this.customLabels) {
      if (projectBubbleIds.has(agentId)) customLabels[agentId] = label;
    }

    // commandQueues 필터
    const commandQueues: Record<string, QueuedCommand[]> = {};
    for (const [sessionId, cmds] of this.commandQueuesRef) {
      if (projectSessions.has(sessionId) && cmds.length > 0) {
        commandQueues[sessionId] = [...cmds];
      }
    }

    // completedCommands archive 필터 — 이 프로젝트에 속한 세션의 완료 이력만
    const completedCommands: Record<string, QueuedCommand[]> = {};
    for (const [sessionId, cmds] of this.completedCommandArchiveRef) {
      if (projectSessions.has(sessionId) && cmds.length > 0) {
        completedCommands[sessionId] = [...cmds];
      }
    }

    // agentConfigs 필터 — §4 (설정 3층) 완성본과 갈라진 칸을 **같은 기준으로** 함께 거른다
    //   (한쪽만 걸러 두면 다른 프로젝트의 설정이 이 체크포인트에 섞여 저장된다).
    const filteredAgentConfigs: Record<string, AgentConfig> = {};
    const filteredAgentConfigOverrides: Record<string, Partial<AgentConfig>> = {};
    for (const [agentId, overrides] of this.agentConfigOverrides) {
      if (!projectBubbleIds.has(agentId)) continue;
      filteredAgentConfigOverrides[agentId] = overrides;
      const resolved = this.getAgentConfig(agentId);
      if (resolved) filteredAgentConfigs[agentId] = resolved;
    }

    // taskEdges — projectId 가 있는 엣지는 그것으로 스코프(끝점 에이전트가 사라져도 보존), legacy 엣지만 양끝-생존 기준.
    const filteredTaskEdges: Record<string, TaskEdge> = {};
    for (const [id, edge] of this.edges.taskEdges) {
      const belongs = edge.projectId !== undefined
        ? edge.projectId === projectName
        : projectBubbleIds.has(edge.sourceAgentId) && projectBubbleIds.has(edge.targetAgentId);
      if (belongs) filteredTaskEdges[id] = edge;
    }

    return {
      version: 1,
      project,
      seq: this.seq,
      savedAt: Date.now(),

      graph: {
        agentCounter: this.agentCounter,
        agents,
        nodes,
        projects,
        hierarchy: { topLevelPaths, childrenMap, satelliteMap },
        refs: { nodeAgentRefs, sessionCwds, nodeProjectRoots, agentTurnNodes },
      },

      activity: { bashHistory, runningServers, fileEdits, domainEntries },

      edges: { main: mainSnapshot, inner: innerSnapshot },

      subAgents: Object.keys(filteredSubAgents).length > 0 ? filteredSubAgents : undefined,
      archivedSubAgents: Object.keys(filteredArchivedSubs).length > 0 ? filteredArchivedSubs : undefined,
      subAgentCounter: subAgentManager.getCounter(),
      customLabels: Object.keys(customLabels).length > 0 ? customLabels : undefined,
      commandQueues: Object.keys(commandQueues).length > 0 ? commandQueues : undefined,
      completedCommands: Object.keys(completedCommands).length > 0 ? completedCommands : undefined,
      agentConfigs: Object.keys(filteredAgentConfigs).length > 0 ? filteredAgentConfigs : undefined,
      agentConfigOverrides: Object.keys(filteredAgentConfigOverrides).length > 0 ? filteredAgentConfigOverrides : undefined,
      taskEdges: Object.keys(filteredTaskEdges).length > 0 ? filteredTaskEdges : undefined,
      observedTools: this.observedTools.size > 0
        ? Object.fromEntries(
            [...this.observedTools]
              .filter(([sid]) => projectSessions.has(sid))
              .map(([k, v]) => [k, [...v]])
          )
        : undefined,
      manuallyConfigured: this.manuallyConfigured.size > 0
        ? [...this.manuallyConfigured].filter((id) => projectBubbleIds.has(id))
        : undefined,
      // 위성 버블을 끌어다 놓은 자리(§2.1). **여기 빠뜨리면 껐다 켜면 제자리로 돌아간다** —
      //   `getProjectBubbleIds` 가 에이전트 영구 위성까지 모으는 이유가 바로 이 필터다.
      //   키는 `sat-<버블 id>` 라 접두 4글자를 떼고 이 프로젝트 소속인지 본다.
      satellitePositions: this.satellitePositions.size > 0
        ? (() => {
            const out: Record<string, { x: number; y: number }> = {};
            for (const [satId, pos] of this.satellitePositions) {
              if (projectBubbleIds.has(satelliteSourceNodeId(satId))) out[satId] = pos;
            }
            return Object.keys(out).length > 0 ? out : undefined;
          })()
        : undefined,
      // §4 / §5.5 #17-4 / §5.3 #10-2 — 디스크 포맷은 여기 하나다 — `toCheckpoint()`(시험 전용)에만 두면 껐다 켜면 빈 맵이다.
      compactCounts: this.compaction.compactCounts.size > 0
        ? Object.fromEntries([...this.compaction.compactCounts].filter(([sid]) => projectSessions.has(sid)))
        : undefined,
      skillUsageCounts: this.getSkillUsageCountsFlat(),
      autoAgentSummaries: this.autoRuns.autoAgentSummaries.size > 0
        ? Object.fromEntries([...this.autoRuns.autoAgentSummaries].filter(([sid]) => projectSessions.has(sid)))
        : undefined,
      dismissedIframes: this.iframes.dismissedIframes.size > 0
        ? Object.fromEntries(
            [...this.iframes.dismissedIframes]
              .filter(([sid]) => projectSessions.has(sid))
              .map(([k, v]) => [k, [...v]])
          )
        : undefined,
      // dormant 에이전트 스냅샷 — cwd 가 이 프로젝트 루트 하위면 포함
      dormantAgents: this.dormantAgents.size > 0
        ? Object.fromEntries(
            [...this.dormantAgents].filter(([, d]) => {
              if (!this.root) return true;
              return normalize(d.cwd).startsWith(normalize(this.root));
            }),
          )
        : undefined,
      // 인스턴스 전역 상태 — 프로젝트 필터와 무관하게 그대로 저장.
      // 누락 시 DELETE /api/projects 로 숨긴 탭이 재시작 후 부활하는 등 영속성 버그 발생.
      hiddenProjects: this.hiddenProjects.size > 0 ? [...this.hiddenProjects] : undefined,
      pipelines: pipelineManager.getPipelinesSnapshot(),
      uiLocale: this.uiLocale,
      commentBoxes: (() => {
        const boxes = [...this.items.commentBoxes.values()].filter((b) => b.projectName === project.name);
        return boxes.length > 0 ? boxes : undefined;
      })(),
      // §5.5 #17-20 ⑩ — 중단점(디스크 포맷). 여기 빠뜨리면 껐다 켜면 사라진다.
      debugBreakpoints: (() => {
        const list = this.automation.debugBreakpoints.get(project.name);
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.11 정독 게이트 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 게이트 강도·면제가 사라진다.
      specReadingSettings: this.automation.specReadingSettings.get(specSettingsKey(project.path)),
      autoGoalSettings: this.automation.autoGoalSettings.get(specSettingsKey(project.path)),
      // §5.3 #10-4 오케스트라 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·지휘 기록이 사라진다.
      orchestraSettings: this.automation.orchestraSettings.get(specSettingsKey(project.path)),
      orchestraRuns: (() => {
        const list = this.automation.orchestraRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.3 #10-5 설정 덜어내기 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·덜어낸 기록이 사라진다.
      configTrimSettings: this.automation.configTrimSettings.get(specSettingsKey(project.path)),
      configTrimRuns: (() => {
        const list = this.automation.configTrimRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.9 — 캡처 버블 필터: 이 프로젝트 소속만
      captureBubbles: (() => {
        const bubbles = [...this.items.captureBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      appBubbles: (() => {
        const bubbles = [...this.items.appBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      // §5.14 — 플레이 버블도 이 프로젝트 소속만(디스크 포맷 — 빠뜨리면 껐다 켤 때 사라진다).
      playBubbles: (() => {
        const bubbles = [...this.items.playBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      // §5.15 — 스펙 보드도 같은 규칙. 사람이 쓴 문장이라 여기 빠지면 껐다 켤 때 그대로 사라진다.
      specDocs: (() => {
        const docs = [...this.specs.specDocs.values()].filter((d) => d.projectName === project.name);
        return docs.length > 0 ? docs : undefined;
      })(),
      // §5.16 — 리뷰·승인 레인도 같은 규칙. 여기 빠지면 사람이 내린 승인·반려 판단이 껐다 켤 때 사라진다.
      reviewRequests: (() => {
        const reqs = [...this.reviews.reviewRequests.values()].filter((r) => r.projectName === project.name);
        return reqs.length > 0 ? reqs : undefined;
      })(),
      // §5.18 — 에이전트 랩도 같은 규칙. 여기 빠지면 사람이 쓴 과제와 측정된 표가 껐다 켤 때 사라진다.
      labRuns: (() => {
        const runs = [...this.labs.labRuns.values()].filter((r) => r.projectName === project.name);
        return runs.length > 0 ? runs : undefined;
      })(),
      // §5.20 — 선반도 같은 규칙. 여기 빠지면 사람이 모아 둔 명령·프롬프트가 껐다 켤 때 사라진다.
      shelfBubbles: (() => {
        const list = [...this.shelf.shelfBubbles.values()].filter((b) => b.projectName === project.name);
        return list.length > 0 ? list : undefined;
      })(),
      // §5.21 — 비용·토큰 지도. 트랜스크립트가 지워지면 다시 접을 수 없으므로 디스크 포맷에도 싣는다.
      costMap: this.audit.costMapService.toCheckpoint(project.name),
      // §5.22 — 감사 원장. **여기가 이 항목에서 가장 조용히 깨질 자리** — 결정 이력은
      // 어디서도 재계산할 수 없어서 디스크 포맷에서 빠지면 껐다 켠 순간 영영 없다.
      auditLog: this.audit.auditLogService.toCheckpoint(project.name),
      // §5.3 #12-3 — 자물쇠. 디스크 포맷이 이 자리다 — 빠지면 껐다 켠 순간 잠긴 곳이 열린다
      // (identity 보충이 되살리긴 하지만 그쪽은 안전망이지 정본이 아니다).
      pathLocks: this.audit.pathLocks.get(project.name)?.length ? this.getPathLocks(project.name) : undefined,
      // §5.26 — 컨텍스트 보험 색인. 감사 원장과 **같은 이유로 같은 자리**에 있어야 한다:
      // 저장고의 바이트는 살아 있는데 색인이 없으면 화면에 아무것도 못 띄우고 청소가 지운다.
      contextInsurance: this.insurance.insuranceService.toCheckpoint(project.name),
      layoutBoundsHalfWidth: this.layoutBoundsByProject.get(project.name)?.hw,
      layoutBoundsHalfHeight: this.layoutBoundsByProject.get(project.name)?.hh,
      // §2.1 #5 — 디테일 창에서 정한 이 프로젝트의 외부 폴더 통합 깊이. 없으면 기본값을 따른다.
      externalFolderMergeDepth: this.externalView.externalFolderMergeDepthByProject.get(project.name),
      // §5.3 #28 — 콘티: 이 프로젝트 에이전트 소유분만(빠뜨리면 껐다 켤 때 사라진다). 미설정 체크포인트는 빈 contis.
      contis: (() => {
        const out: Record<string, Conti> = {};
        for (const [cid, c] of this.contiBoards.contis) {
          if (projectBubbleIds.has(c.agentId)) out[cid] = c;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.3 #10-3 — 검증 런: 이 프로젝트 auto-agent 분만. ⚠ 키가 sessionId 라 projectSessions 로 거른다(아래 카드류는 버블 id). 빠뜨리면 껐다 켤 때 증거가 사라진다.
      autoAgentRuns: (() => {
        const out: Record<string, AutoAgentRun[]> = {};
        for (const [autoAgentId, runs] of this.autoRuns.autoAgentRuns) {
          if (projectSessions.has(autoAgentId) && runs.length > 0) out[autoAgentId] = [...runs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 작업 신고: 이 프로젝트 에이전트(버블 id)분만. 디스크 포맷은 여기다 — getSnapshot/toCheckpoint 에만 넣으면 껐다 켤 때 사라진다.
      agentReports: (() => {
        const out: Record<string, AgentReport[]> = {};
        for (const [agentId, reports] of this.cards.agentReports) {
          if (projectBubbleIds.has(agentId) && reports.length > 0) out[agentId] = [...reports];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결: 이 프로젝트 에이전트분만(디스크 포맷 — 빠뜨리면 [이전 연결 다시 보기]가 늘 흐려진다).
      agentLinkRecords: (() => {
        const out: Record<string, AgentLinkRecord> = {};
        for (const [agentId, rec] of this.links.agentLinkRecords) {
          if (projectBubbleIds.has(agentId) && rec.entries.length > 0) out[agentId] = rec;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-36 — 메인 탭 스티키 메모: 이 프로젝트 소속 에이전트분만 필터해 영속(agentReports 와 동형).
      //   사용자가 손으로 쓴 글이라 복구 불가 자산이다 — 여기 빠뜨리면 껐다 켜면 사라진다.
      canvasMemos: { [projectName]: [...this.getCanvasMemos(projectName)] },
      deletedCanvasMemoIds: this.getDeletedCanvasMemoIds(projectName),
      agentMemos: (() => {
        const out: Record<string, SessionMemo[]> = {};
        for (const [agentId, memos] of this.cards.agentMemos) {
          if (projectBubbleIds.has(agentId) && memos.length > 0) out[agentId] = [...memos];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 질문 카드: 이 프로젝트 에이전트(버블 id)분만(agentReports 와 동형).
      agentQuestions: (() => {
        const out: Record<string, AgentQuestions[]> = {};
        for (const [agentId, qs] of this.cards.agentQuestions) {
          if (projectBubbleIds.has(agentId) && qs.length > 0) out[agentId] = [...qs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 검수 요청 카드: 이 프로젝트 에이전트(버블 id)분만(agentReports 와 동형).
      agentReviews: (() => {
        const out: Record<string, AgentReview[]> = {};
        for (const [agentId, reviews] of this.cards.agentReviews) {
          if (projectBubbleIds.has(agentId) && reviews.length > 0) out[agentId] = [...reviews];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 번호 목록 정렬 카드: 이 프로젝트 에이전트(버블 id)분만(agentReviews 와 동형).
      agentLists: (() => {
        const out: Record<string, AgentList[]> = {};
        for (const [agentId, lists] of this.cards.agentLists) {
          if (projectBubbleIds.has(agentId) && lists.length > 0) out[agentId] = [...lists];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 에이전트 피드백: 이 프로젝트 소속분만(agentReports 와 같다). 디스크 포맷이라 빠지면 껐다 켤 때 사라진다.
      agentFeedbacks: (() => {
        const out: Record<string, AgentFeedback[]> = {};
        for (const [agentId, fbs] of this.cards.agentFeedbacks) {
          if (projectBubbleIds.has(agentId) && fbs.length > 0) out[agentId] = [...fbs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-11 — 세션 루프: 키는 세션 탭, 소속은 loop.agentId. 빠지면 껐다 켤 때 루프가 사라진다.
      sessionLoops: (() => {
        const out: Record<string, SessionLoop> = {};
        for (const [subId, loop] of this.loops.sessionLoops) {
          if (projectBubbleIds.has(loop.agentId)) out[subId] = { ...loop };
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-35 — 검증 이력: 루프와 같다(소속은 run.agentId). 빠지면 껐다 켤 때 사라진다.
      verificationRuns: (() => {
        const out: Record<string, VerificationRun[]> = {};
        for (const [subId, list] of this.verifications.verificationRuns) {
          const mine = list.filter((r) => projectBubbleIds.has(r.agentId));
          if (mine.length > 0) out[subId] = mine.map((r) => ({ ...r, attempts: [...r.attempts] }));
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-35 ⑨ — 시연: 검증 이력과 동형. **디스크 포맷이라 여기 빠뜨리면 껐다 켜면 사람이
      //   직접 녹화한 절차가 통째로 사라진다**(그림 파일은 `.vibisual/verify-demos/` 에 남은 채 고아가 된다).
      verificationDemos: (() => {
        const out: Record<string, VerificationDemo[]> = {};
        for (const [subId, list] of this.verifications.verificationDemos) {
          const mine = list.filter((d) => projectBubbleIds.has(d.agentId));
          if (mine.length > 0) out[subId] = mine.map((d) => ({ ...d, steps: [...d.steps], frames: [...d.frames] }));
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-17 ⑪(h) — 시각 종류 카드. 프로젝트 한 벌이라 소속 필터 없이 통째로 실린다.
      //   에이전트가 만든 것이라 재계산으로 되살릴 수 없다 → identity 까지 간다(§3.2.2).
      visualKinds: this.kinds.visualKinds.size > 0 ? Object.fromEntries(this.kinds.visualKinds) : undefined,
      // §5.5 #17-17 ⑫(b) — 팔레트 고정. 목록 자체는 파생이라 저장하지 않고 **고른 것만** 저장한다.
      pinnedGoalActions: this.kinds.getPinnedGoalActions(),
      // §5.5 #17-17 — 세션 목표: 루프와 같다(소속은 goal.agentId). 빠지면 껐다 켤 때 사라진다.
      sessionGoals: (() => {
        const out: Record<string, SessionGoal> = {};
        for (const [subId, goal] of this.goals.sessionGoals) {
          if (projectBubbleIds.has(goal.agentId)) out[subId] = { ...goal, steps: [...goal.steps], history: [...goal.history] };
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-28 — 주입원 오버라이드: 프로젝트 층은 이 프로젝트 키 하나, 세션 층은 이 프로젝트의
      //   에이전트에 속한 것만. 디스크 포맷이라 여기 빠뜨리면 껐다 켜면 껐던 것이 다시 실린다.
      contextOverrides: this.getContextOverrides({ projectKey: projectName, agentIds: projectBubbleIds }),
      // §3.2.1-3 — 삭제한 커스텀 에이전트 묘비는 거를 키가 없어 전부 싣는다(부활 차단에만 쓰여 남의 것이 섞여도 무해).
      deletedCustomAgentIds: this.deletedCustomAgents.size > 0
        ? [...this.deletedCustomAgents]
        : undefined,
    };
  }

  /** 프로젝트별 체크포인트를 기존 상태에 병합 (복원 시 여러 프로젝트 합치기) */
  mergeFromCheckpoint(cp: ProjectCheckpoint): void {
    cp.deletedCanvasMemoIds = [...new Set([...this.getDeletedCanvasMemoIds(cp.project.name), ...(cp.deletedCanvasMemoIds ?? [])])];
    this.cards.deletedCanvasMemos.set(cp.project.name, cp.deletedCanvasMemoIds);
    reconcileCanvasMemoOwnership(cp);
    this.bumpMutationVersion();
    // 카운터: 최대값 유지
    this.agentCounter = Math.max(this.agentCounter, cp.graph.agentCounter);
    this.seq = Math.max(this.seq, cp.seq);

    // root가 없으면 설정
    if (!this.root) this.root = normalize(cp.project.path);

    // 에이전트 병합 — 디스크에서 올라온 것이므로 복원 경로와 같은 규칙으로 "활동중"을 내린다.
    //   이미 있는 키는 **살아 있는 인스턴스의 것**이라 절대 건드리지 않는다(돌고 있는 세션을 꺼뜨리게 된다).
    for (const [k, v] of Object.entries(cp.graph.agents)) {
      if (this.agents.has(k)) continue;
      demoteStaleActivityOnLoad(v);
      this.agents.set(k, v);
    }

    // 노드 병합 — 위와 같은 규칙. 프로젝트를 둘 이상 연 사람에게만 드러나는 자리라 함께 막는다.
    for (const [k, v] of Object.entries(cp.graph.nodes)) {
      const existing = this.nodes.get(k);
      if (existing) {
        if (v.previewSessions) existing.previewSessions = { ...v.previewSessions, ...existing.previewSessions };
        if (v.bundleMaxSatellites) existing.bundleMaxSatellites = { ...v.bundleMaxSatellites, ...existing.bundleMaxSatellites };
        continue;
      }
      demoteStaleActivityOnLoad(v);
      this.nodes.set(k, v);
    }

    // 키는 `normalize(v.path)` 로 다시 만든다 — 옛 체크포인트는 소문자 키라 linux 에서 프로젝트를 못 찾는다.
    for (const [k, v] of Object.entries(cp.graph.projects)) {
      const key = v?.path ? normalize(v.path) : k;
      if (!this.projects.has(key)) this.projects.set(key, withRepositoryRoot(v));
    }

    // 계층 병합
    for (const p of cp.graph.hierarchy.topLevelPaths) {
      this.topLevelPaths.add(p);
    }
    for (const [k, v] of Object.entries(cp.graph.hierarchy.childrenMap)) {
      const existing = this.childrenMap.get(k);
      if (existing) { for (const c of v) existing.add(c); }
      else this.childrenMap.set(k, new Set(v));
    }
    for (const [k, v] of Object.entries(cp.graph.hierarchy.satelliteMap)) {
      if (isRootKey(k)) continue;
      const existing = this.satelliteMap.get(k);
      const set = existing ?? new Set<string>();
      for (const f of v) set.add(f);
      if (!existing) this.satelliteMap.set(k, set);
      // 복원과 같다 — 합친 목록·옛 판정으로 저장된 목록을 지금 위성 상한(§5.1 #2-1 (D))으로 맞춘다.
      this.trimSatellites(k, set);
    }

    // 참조 병합 (agentSpecialPaths는 agent.persistSatellites로 이동 — 스킵)
    for (const [k, v] of Object.entries(cp.graph.refs.nodeAgentRefs)) {
      const existing = this.nodeAgentRefs.get(k);
      if (existing) { for (const id of v) existing.add(id); }
      else this.nodeAgentRefs.set(k, new Set(v));
    }
    // §5.1 #2-1 (B) — 이번 턴 장부 병합(소유 기록과 같은 합집합 규칙). 칸이 없는 옛 저장분은 더할 것이 없다.
    for (const [agentId, paths] of Object.entries(cp.graph.refs.agentTurnNodes ?? {})) {
      const existing = this.agentTurnNodes.get(agentId);
      if (existing) { for (const p of paths) existing.add(p); }
      else this.agentTurnNodes.set(agentId, new Set(paths));
    }
    for (const [k, v] of Object.entries(cp.graph.refs.sessionCwds)) {
      if (!this.sessionCwds.has(k)) this.sessionCwds.set(k, v);
    }
    for (const [k, v] of Object.entries(cp.graph.refs.nodeProjectRoots ?? {})) {
      if (!this.nodeProjectNames.has(k)) this.nodeProjectNames.set(k, v);
    }

    // 활동 데이터 병합
    for (const [k, v] of Object.entries(cp.activity.bashHistory)) {
      if (!this.history.bashHistory.has(k)) {
        const entries = v.slice(0, MAX_BASH_HISTORY).map(restoredBashEntry);
        this.history.bashHistory.set(k, entries);
        for (const entry of entries) {
          const key = this.history.bashEntryKey(k, entry.id, entry.subAgentId);
          if (!this.history.bashEntryIndex.has(key)) this.history.bashEntryIndex.set(key, entry);
        }
      }
    }
    this.history.boundCommandActivity();
    this.history.commandAppKeys = null;
    this.history.boundCommandAppNodes();
    for (const [k, v] of Object.entries(cp.activity.runningServers)) {
      if (!this.servers.runningServers.has(k)) this.servers.runningServers.set(k, v);
    }
    for (const [k, v] of Object.entries(cp.activity.fileEdits)) {
      if (!this.fileHistory.fileEdits.has(k)) {
        this.fileHistory.fileEdits.set(k, v);
        for (const e of v) this.fileHistory.fileEditSeen.add(e.id);
      }
    }
    // §5.23 — 구버전 체크포인트에는 없다(`?? {}`, §3.2.1-5 하위 호환).
    for (const [k, v] of Object.entries(cp.activity.domainEntries ?? {})) {
      if (!this.web.domainEntries.has(k)) this.web.domainEntries.set(k, v);
    }

    if (cp.dormantAgents) {
      for (const [k, v] of Object.entries(cp.dormantAgents)) {
        if (!this.dormantAgents.has(k) && !this.agents.has(k)) {
          this.dormantAgents.set(k, v);
        }
      }
    }

    // 엣지 병합
    this.mainEdges.mergeFromSnapshot(cp.edges.main);
    this.innerEdges.mergeFromSnapshot(cp.edges.inner);

    // subAgent 병합 — cp.project로 해당 프로젝트의 sub-streams 디렉토리에서 스트림 복원
    // archivedSubAgents도 함께 병합
    if (cp.subAgents) {
      subAgentManager.mergeSnapshot(cp.subAgents, cp.subAgentCounter ?? 0, cp.project, cp.archivedSubAgents);
    }

    // hiddenProjects 병합
    if (cp.hiddenProjects) {
      for (const name of cp.hiddenProjects) this.hiddenProjects.add(name);
    }

    // customLabels 병합
    if (cp.customLabels) {
      for (const [agentId, label] of Object.entries(cp.customLabels)) {
        if (!this.customLabels.has(agentId)) {
          this.customLabels.set(agentId, label);
          for (const agent of this.agents.values()) {
            if (agent.id === agentId) { agent.label = label; break; }
          }
        }
      }
    }

    // commandQueues 병합
    if (cp.commandQueues) {
      for (const [sessionId, cmds] of Object.entries(cp.commandQueues)) {
        if (!this.commandQueuesRef.has(sessionId)) {
          this.commandQueuesRef.set(sessionId, cmds.map(restoreCommandDelivery));
        }
      }
    }

    // completedCommands archive 병합 (§5.5 #17-12 ③-4 청소는 복원 경로와 같은 규칙)
    if (cp.completedCommands) {
      let repairedAnswerless = 0;
      for (const [sessionId, cmds] of Object.entries(cp.completedCommands)) {
        if (!this.completedCommandArchiveRef.has(sessionId)) {
          const list = [...cmds];
          repairedAnswerless += repairAnswerlessTurnResults(list);
          this.completedCommandArchiveRef.set(sessionId, list);
        }
      }
      if (repairedAnswerless > 0) {
        logger.info(`[turn-result] 물려받은 답 ${repairedAnswerless}건을 완료 이력에서 걷음 (병합 · 답 없는 턴)`);
      }
    }

    // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결 병합. 이미 있는 에이전트의 기록은 살아 있는 인스턴스의 것이라 두고,
    //   없는 것만 정화해서 얹는다(restore 와 짝 — 다중 프로젝트 합치기에서 빠뜨리면 그 탭만 다시 보기가 흐려진다).
    for (const [agentId, rec] of sanitizeAgentLinkRecords(cp.agentLinkRecords)) {
      if (!this.links.agentLinkRecords.has(agentId)) this.links.agentLinkRecords.set(agentId, rec);
    }

    // §4 — 작업 신고 병합: 기존 우선 + 새 id 만, createdAt 정렬 후 상한. merge(여러 프로젝트)는 restore 와 달리 누적이다.
    if (cp.agentReports) {
      for (const [agentId, reports] of Object.entries(cp.agentReports)) {
        if (!Array.isArray(reports) || reports.length === 0) continue;
        const existing = this.cards.agentReports.get(agentId);
        if (!existing) {
          this.cards.agentReports.set(agentId, [...reports]);
        } else {
          const seen = new Set(existing.map((r) => r.id));
          for (const r of reports) if (!seen.has(r.id)) existing.push(r);
          existing.sort((a, b) => a.createdAt - b.createdAt);
          if (existing.length > AGENT_REPORT_MAX_PER_AGENT) {
            existing.splice(0, existing.length - AGENT_REPORT_MAX_PER_AGENT);
          }
        }
      }
    }

// §5.5 #17-36 — 메인 탭 메모 병합 (agentId 키). 같은 에이전트가 이미 있으면 **기존 것을 살리고**
    //   저쪽에만 있는 id 만 얹는다(사용자가 쓴 글이라 덮어쓰지 않는다). 장수 상한은 그대로 지킨다.
    if (cp.canvasMemos) {
      for (const [project, memos] of Object.entries(cp.canvasMemos)) {
        if (!this.cards.canvasMemos.has(project)) this.cards.canvasMemos.set(project, sanitizeSessionMemos(memos).filter((m) => m.canvas));
      }
    }
    if (cp.agentMemos) {
      for (const [agentId, memos] of Object.entries(cp.agentMemos)) {
        const clean = sanitizeSessionMemos(memos);
        if (clean.length === 0) continue;
        const existing = this.cards.agentMemos.get(agentId);
        if (!existing) {
          this.cards.agentMemos.set(agentId, clean);
        } else {
          const seen = new Set(existing.map((m) => m.id));
          const merged = [...existing, ...clean.filter((m) => !seen.has(m.id))];
          this.cards.agentMemos.set(agentId, sanitizeSessionMemos(merged));
        }
      }
    }

        // 질문 카드 병합 — agentReports 와 같은 규칙.
    if (cp.agentQuestions) {
      for (const [agentId, qs] of Object.entries(cp.agentQuestions)) {
        if (!Array.isArray(qs) || qs.length === 0) continue;
        const existing = this.cards.agentQuestions.get(agentId);
        if (!existing) {
          this.cards.agentQuestions.set(agentId, [...qs]);
        } else {
          const seen = new Set(existing.map((q) => q.id));
          for (const q of qs) if (!seen.has(q.id)) existing.push(q);
          existing.sort((a, b) => a.createdAt - b.createdAt);
          if (existing.length > AGENT_QUESTIONS_MAX_PER_AGENT) {
            existing.splice(0, existing.length - AGENT_QUESTIONS_MAX_PER_AGENT);
          }
        }
      }
    }

    // 검수 요청 카드 병합 — agentReports 와 같은 규칙.
    if (cp.agentReviews) {
      for (const [agentId, reviews] of Object.entries(cp.agentReviews)) {
        if (!Array.isArray(reviews) || reviews.length === 0) continue;
        const existing = this.cards.agentReviews.get(agentId);
        if (!existing) {
          this.cards.agentReviews.set(agentId, [...reviews]);
        } else {
          const seen = new Set(existing.map((r) => r.id));
          const additions = reviews.filter((r) => !seen.has(r.id));
          const savedLinks = new Map(reviews.filter((r) => r.teamReview).map((r) => [r.id, r.teamReview]));
          if (!additions.length && !existing.some((r) => !r.teamReview && savedLinks.has(r.id))) continue;
          const withLinks = existing.map((r) => !r.teamReview && savedLinks.has(r.id) ? { ...r, teamReview: savedLinks.get(r.id) } : r);
          const merged = [...withLinks, ...additions].sort((a, b) => a.createdAt - b.createdAt);
          this.cards.agentReviews.set(agentId, merged.slice(-AGENT_REVIEWS_MAX_PER_AGENT));
        }
      }
    }

    // 번호 목록 정렬 카드 병합 — agentReviews 와 같은 규칙.
    if (cp.agentLists) {
      for (const [agentId, lists] of Object.entries(cp.agentLists)) {
        if (!Array.isArray(lists) || lists.length === 0) continue;
        const existing = this.cards.agentLists.get(agentId);
        if (!existing) {
          this.cards.agentLists.set(agentId, [...lists]);
        } else {
          const seen = new Set(existing.map((l) => l.id));
          for (const l of lists) if (!seen.has(l.id)) existing.push(l);
          existing.sort((a, b) => a.createdAt - b.createdAt);
          if (existing.length > AGENT_LISTS_MAX_PER_AGENT) {
            existing.splice(0, existing.length - AGENT_LISTS_MAX_PER_AGENT);
          }
        }
      }
    }

    // §4 — 피드백 병합: id 중복 제거 후 같은 대상(targetType+targetId)은 최신 1건만(upsert 와 같다).
    if (cp.agentFeedbacks) {
      for (const [agentId, fbs] of Object.entries(cp.agentFeedbacks)) {
        if (!Array.isArray(fbs) || fbs.length === 0) continue;
        const merged = [...(this.cards.agentFeedbacks.get(agentId) ?? [])];
        const seen = new Set(merged.map((f) => f.id));
        for (const f of fbs) if (!seen.has(f.id)) merged.push(f);
        merged.sort((a, b) => a.createdAt - b.createdAt);
        const byTarget = new Map<string, AgentFeedback>();
        for (const f of merged) byTarget.set(`${f.targetType}:${f.targetId}`, f);
        const collapsed = [...byTarget.values()].sort((a, b) => a.createdAt - b.createdAt);
        if (collapsed.length > AGENT_FEEDBACK_MAX_PER_AGENT) {
          collapsed.splice(0, collapsed.length - AGENT_FEEDBACK_MAX_PER_AGENT);
        }
        this.cards.agentFeedbacks.set(agentId, collapsed);
      }
    }

    // §5.5 #17-11 — 세션 루프 병합: 메모리에 있는 쪽(지금 도는 설정)을 덮지 않게 없는 것만 채운다.
    if (cp.sessionLoops) {
      for (const [subId, loop] of Object.entries(cp.sessionLoops)) {
        if (!loop || typeof loop !== 'object') continue;
        // §5.5 #17-11 ⑪·⑫ — 구버전 체크포인트 보정(없으면 새 옵션 전부 꺼짐 = 기존 동작).
        if (!this.loops.sessionLoops.has(subId)) this.loops.sessionLoops.set(subId, normalizeSessionLoop(loop));
      }
    }

    // §5.5 #17-35 — 검증 이력 병합. 루프와 같은 규칙 — 키(subAgentId)가 세션 단위로 유일하므로
    // 이미 메모리에 있는 쪽(지금 도는 검증)을 이기지 않게 **없는 탭만** 채운다.
    if (cp.verificationRuns) {
      for (const [subId, list] of Object.entries(cp.verificationRuns)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        if (this.verifications.verificationRuns.has(subId)) continue;
        this.verifications.verificationRuns.set(
          subId,
          list.filter((r) => r && typeof r === 'object').map((r) => {
            const run = normalizeVerificationRun(r);
            // A newly loaded project's tool runtime and command no longer exist. Keep live
            // in-memory tabs above, but release stale disk reservations just as restore does.
            return run.status === 'queued' || run.status === 'running'
              ? { ...run, status: 'stopped' as const, verdict: 'unknown' as const, pendingCommandId: undefined }
              : run;
          }).slice(0, VERIFICATION_RUNS_MAX_PER_SESSION),
        );
      }
    }

    // §5.5 #17-35 ⑨ — 시연 병합. 검증 이력과 같은 규칙 — 이미 메모리에 있는 탭은 건드리지 않는다.
    if (cp.verificationDemos) {
      for (const [subId, list] of Object.entries(cp.verificationDemos)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        if (this.verifications.verificationDemos.has(subId)) continue;
        this.verifications.verificationDemos.set(
          subId,
          list.filter((d) => d && typeof d === 'object').map(normalizeVerificationDemo).slice(0, VERIFICATION_DEMO_MAX_PER_SESSION),
        );
      }
    }

    // §5.5 #17-17 ⑪(h) — 시각 종류 카드 병합. 같은 규칙 — 메모리에 이미 있는 쪽을 이기지 않는다.
    if (cp.visualKinds) {
      for (const [key, card] of Object.entries(cp.visualKinds)) {
        if (!card || typeof card !== 'object' || this.kinds.visualKinds.has(key)) continue;
        this.kinds.visualKinds.set(key, card);
      }
    }
    // §5.5 #17-17 ⑫(b) — 팔레트 고정 병합. 고정은 "켜 둔 것"이라 **합집합**이 맞다
    //   (한쪽에만 있는 고정을 지우면 사용자가 고른 칸이 보트마다 달라진다).
    if (Array.isArray(cp.pinnedGoalActions)) {
      for (const id of cp.pinnedGoalActions) {
        if (typeof id === 'string' && id.trim()) this.kinds.pinnedGoalActions.add(id.trim());
      }
      this.kinds.goalActionsMemo = null;
    }
    this.kinds.ensureVisualKindSeeds();
    // §5.5 #17-17 — 세션 목표 병합: 루프와 같이 없는 것만 채운다.
    if (cp.sessionGoals) {
      for (const [subId, goal] of Object.entries(cp.sessionGoals)) {
        if (!goal || typeof goal !== 'object') continue;
        if (!this.goals.sessionGoals.has(subId)) this.goals.sessionGoals.set(subId, normalizeSessionGoal(goal));
      }
    }

    // §5.5 #17-28 — 주입원 오버라이드 병합(없는 키만 채우는 같은 규칙).
    this.overrides.restoreContextOverrides(cp.contextOverrides);

    // §5.7 #23-2 — 실제 턴 진행 중(isShortWorking = roster + state.json)인 worker 만 'active' 로 되돌려 아래 orphan 정리를 피한다.
    // isShortAlive 로 보면 끝난 worker 가 부활해 부모가 idle→active→completed 를 돈다. watcher 재부착은 postListenBoot 에서 한다.
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (sub.agentViewShort && isAgentViewShortWorking(sub.agentViewShort)) {
        sub.status = 'active';
      }
    }

    // 고아 executing 정리: 참조 subAgent 가 없거나 active 가 아니면(재기동으로 자식이 죽음) 'error' 로 닫고 사유를 적는다.
    for (const queue of this.commandQueuesRef.values()) {
      for (const cmd of queue) {
        if (cmd.status !== 'executing') continue;
        const sub = cmd.subAgentId ? subAgentManager.getSub(cmd.subAgentId) : undefined;
        if (!sub || sub.status !== 'active') {
          // 커스텀 에이전트의 끊긴 명령은 보존된 세션으로 매 재시작마다 재개한다. 1회 가드(`!restartResumed`)를 두지 마라 — 두 번째 재시작부터 `[orphaned]` 가 된다.
          // 실제 재시작에서만 돌아 무한루프가 없고, 죽은 sessionId 는 execute() 가 새로 연다. `restartResumed` 는 진단용 표식이다.
          const parentIsCustom =
            !!sub
            && [...this.agents.values()].some((a) => a.id === sub.parentAgentId && a.customCreated);
          if (sub && parentIsCustom && sub.sessionId) {
            cmd.status = 'queued';
            cmd.restartResumed = true;
            cmd.result = undefined;
            if (sub.status !== 'idle') sub.status = 'idle';
            logger.info(`[restart-resume] custom cmd re-queued on session ${sub.sessionId.slice(0, 12)} (sub=${sub.id})`);
          } else {
            cmd.status = 'error';
            cmd.result = `[orphaned] 서버 재기동으로 이 명령의 실행 컨텍스트가 끊겨 종료 처리됨.${sub ? '' : ' 참조 서브에이전트 소실.'}`;
            // §5.5 #17-12 ③ — 하단 상태바가 "오류" 한 단어 대신 "앱 재기동으로 끊김" 이라고 말하게 하고,
            //   세션이 남아 있으면 그 대화 끝에도 같은 사유를 한 줄 남긴다.
            subAgentManager.markCommandError(cmd.subAgentId, cmd, {
              code: 'orphaned',
              ...(sub ? {} : { detail: 'subagent missing' }),
            });
          }
        }
      }
    }

    // 마이그레이션: 병합된 commandQueues에 남아있는 completed/error → archive로 이동
    for (const [sessionId, queue] of this.commandQueuesRef) {
      const done = queue.filter((c) => c.status === 'completed' || c.status === 'error');
      if (done.length === 0) continue;
      let archive = this.completedCommandArchiveRef.get(sessionId);
      if (!archive) { archive = []; this.completedCommandArchiveRef.set(sessionId, archive); }
      archive.push(...done);
      const remaining = queue.filter((c) => c.status === 'queued' || c.status === 'executing');
      this.commandQueuesRef.set(sessionId, remaining);
    }

    // agentConfigs 병합 — §4 (설정 3층) 저장분 모양이 둘이라 되만드는 자리는 한 곳이다.
    for (const [agentId, overrides] of this.readAgentConfigOverrides(cp)) {
      if (!this.agentConfigOverrides.has(agentId)) this.agentConfigOverrides.set(agentId, overrides);
    }

    // observedTools 병합
    if (cp.observedTools) {
      for (const [sessionId, tools] of Object.entries(cp.observedTools)) {
        const existing = this.observedTools.get(sessionId);
        if (existing) {
          for (const t of tools) existing.add(t);
        } else {
          this.observedTools.set(sessionId, new Set(tools));
        }
      }
    }

    // manuallyConfigured 병합
    if (cp.manuallyConfigured) {
      for (const id of cp.manuallyConfigured) this.manuallyConfigured.add(id);
    }

    // 아래 다섯은 **두 번째 이후 프로젝트에서만 드러나는 자리**다(restore 는 첫 프로젝트뿐).
    //   규칙은 위와 같다 — 이미 있는 키는 살아 있는 인스턴스의 것이라 건드리지 않고, 없는 키만 얹는다.
    if (cp.satellitePositions) {
      for (const [satId, pos] of Object.entries(cp.satellitePositions)) {
        if (this.satellitePositions.has(satId)) continue;
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          this.satellitePositions.set(satId, { x: pos.x, y: pos.y });
        }
      }
    }
    if (cp.compactCounts) {
      for (const [sid, c] of Object.entries(cp.compactCounts)) {
        if (!this.compaction.compactCounts.has(sid)) this.compaction.compactCounts.set(sid, c);
      }
    }
    if (cp.autoAgentSummaries) {
      for (const [sid, summary] of Object.entries(cp.autoAgentSummaries)) {
        if (summary && typeof summary === 'object' && !this.autoRuns.autoAgentSummaries.has(sid)) {
          this.autoRuns.autoAgentSummaries.set(sid, summary);
        }
      }
    }
    if (cp.autoAgentRuns) {
      for (const [sid, runs] of Object.entries(cp.autoAgentRuns)) {
        if (Array.isArray(runs) && runs.length > 0 && !this.autoRuns.autoAgentRuns.has(sid)) {
          this.autoRuns.autoAgentRuns.set(sid, [...runs]);
        }
      }
    }
    // 스킬 카운트는 키가 **스킬명**이라 프로젝트끼리 겹친다. 합산하면 같은 체크포인트를 두 번
    //   병합했을 때 값이 부풀므로, 다른 축과 같은 "없는 키만" 규칙을 그대로 쓴다.
    if (cp.skillUsageCounts) {
      for (const [name, n] of Object.entries(cp.skillUsageCounts)) {
        if (typeof n === 'number' && Number.isFinite(n) && n > 0 && !this.skillUsageCounts.has(name)) {
          this.skillUsageCounts.set(name, n);
        }
      }
    }
    // dismissedIframes 는 세션별 **집합**이라 observedTools 와 같은 합집합 규칙.
    if (cp.dismissedIframes) {
      for (const [sid, indices] of Object.entries(cp.dismissedIframes)) {
        if (!Array.isArray(indices)) continue;
        const existing = this.iframes.dismissedIframes.get(sid);
        if (existing) for (const i of indices) existing.add(i);
        else this.iframes.dismissedIframes.set(sid, new Set(indices));
      }
    }

    // taskEdges 병합 — restore 와 동일하게 executing → idle 리셋
    // (merge 는 보조 프로젝트 CP 경로라 없는 key 만 추가)
    if (cp.taskEdges) {
      for (const [id, edge] of Object.entries(cp.taskEdges)) {
        if (this.edges.taskEdges.has(id)) continue;
        const normalized = edge.status === 'executing'
          ? { ...edge, status: 'idle' as const }
          : edge;
        this.edges.taskEdges.set(id, normalized);
      }
    }

    // Comment Box 병합(중복 ID 는 기존 유지).
    if (cp.commentBoxes) {
      for (const box of cp.commentBoxes) {
        if (this.items.commentBoxes.has(box.id)) continue;
        this.items.commentBoxes.set(box.id, { ...box });
      }
    }

    // §5.5 #17-20 ⑩ — 중단점 병합: 이미 들고 있으면 덮지 않는다(켜져 있던 쪽이 최신).
    if (cp.debugBreakpoints && !this.automation.debugBreakpoints.has(cp.project.name)) {
      this.automation.debugBreakpoints.set(cp.project.name, cp.debugBreakpoints.map((bp) => ({ ...bp })));
    }

    // §5.11 정독 게이트 — 설정 병합(멀티프로젝트 보트에서 이 프로젝트 몫만 채운다).
    //   이미 들고 있으면 덮어쓰지 않는다 — 켜져 있던 쪽이 최신이다(중단점과 같은 규약).
    if (cp.specReadingSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.specReadingSettings.has(key)) {
        this.automation.specReadingSettings.set(key, { ...cp.specReadingSettings });
      }
    }

    // §5.10 자동 목표 — 같은 규약으로 병합한다. 여기 빠지면 프로젝트를 2개 이상 열었을 때만
    //   조용히 사라진다(#17-17 ⑫(f) 가 `visualKinds` 에서 실제로 겪은 그 결함).
    if (cp.autoGoalSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.autoGoalSettings.has(key)) {
        this.automation.autoGoalSettings.set(key, { ...cp.autoGoalSettings });
      }
    }

    // §5.3 #10-4 오케스트라 — 같은 규약으로 병합한다(이미 든 프로젝트 값이 이긴다). 런은 계약 밖 칸을
    //   버리고, 지난 실행에서 `conducting` 으로 남은 것은 그 턴이 프로세스와 함께 죽었으니 닫는다.
    if (cp.orchestraSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.orchestraSettings.has(key)) {
        this.automation.orchestraSettings.set(key, normalizeOrchestraSettings(cp.orchestraSettings));
      }
    }
    if (cp.orchestraRuns) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.orchestraRuns.has(key)) {
        const runs = settleStaleOrchestraRuns(normalizeOrchestraRuns(cp.orchestraRuns), Date.now());
        if (runs.length > 0) this.automation.orchestraRuns.set(key, runs);
      }
    }

    // §5.3 #10-5 설정 덜어내기 — 같은 규약으로 병합한다(이미 든 프로젝트 값이 이긴다).
    if (cp.configTrimSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.configTrimSettings.has(key)) {
        this.automation.configTrimSettings.set(key, normalizeConfigTrimSettings(cp.configTrimSettings));
      }
    }
    if (cp.configTrimRuns) {
      const key = specSettingsKey(cp.project.path);
      if (!this.automation.configTrimRuns.has(key)) {
        const runs = normalizeConfigTrimRuns(cp.configTrimRuns);
        if (runs.length > 0) this.automation.configTrimRuns.set(key, runs);
      }
    }

    // §5.9 — 캡처 버블 병합 (중복 ID 는 기존 유지)
    if (cp.captureBubbles) {
      for (const bubble of cp.captureBubbles) {
        if (this.items.captureBubbles.has(bubble.id)) continue;
        this.items.captureBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.13 — 내부 앱 버블도 같은 규칙(있던 것을 덮지 않는 합집합).
    if (cp.appBubbles) {
      for (const bubble of cp.appBubbles) {
        if (this.items.appBubbles.has(bubble.id)) continue;
        this.items.appBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.14 — 플레이 버블도 같은 규칙. 프로세스는 재기동으로 사라졌으니 상태만 내린다.
    if (cp.playBubbles) {
      for (const bubble of cp.playBubbles) {
        if (this.items.playBubbles.has(bubble.id)) continue;
        this.items.playBubbles.set(bubble.id, sanitizePlayBubbleOnLoad(bubble));
      }
    }

    // §5.15 — 스펙 보드 병합(id 기준 합집합). 실행 상태가 없으므로 내릴 것도 없다.
    if (cp.specDocs) {
      for (const doc of cp.specDocs) {
        if (this.specs.specDocs.has(doc.id)) continue;
        this.specs.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
      }
    }

    // §5.16 — 리뷰 병합(id 기준 합집합). 결정 이력은 사람이 내린 판단이라 덮어쓰지 않는다.
    if (cp.reviewRequests) {
      for (const r of cp.reviewRequests) {
        if (this.reviews.reviewRequests.has(r.id)) continue;
        this.reviews.reviewRequests.set(r.id, sanitizeReviewRequestOnLoad(r));
      }
    }

    // §5.18 — 랩 병합(id 기준 합집합). 측정된 결과는 사람이 판단할 근거라 덮어쓰지 않는다.
    if (cp.labRuns) {
      for (const r of cp.labRuns) {
        if (this.labs.labRuns.has(r.id)) continue;
        this.labs.labRuns.set(r.id, sanitizeLabRunOnLoad(r));
      }
    }

    // §5.21 — 비용 지도 병합(세션 id 기준 합집합, 겹치면 턴을 더 많이 읽은 쪽).
    this.audit.costMapService.merge(cp.costMap);

    // §5.22 — 감사 원장 병합(id 기준 합집합). 지금 돌고 있는 원장이 디스크보다 새것이라 덮지 않는다.
    this.audit.auditLogService.merge(cp.auditLog);

    // §5.3 #12-3 — 자물쇠 병합(id 기준 합집합). 어긋나도 **잠긴 쪽으로** 남는다.
    {
      const merged = mergePathLocks(
        this.audit.pathLocks.get(cp.project.name),
        normalizePathLocks(cp.pathLocks, HOST_PLATFORM),
      ).slice(0, PATH_LOCK_MAX_PER_PROJECT);
      if (merged.length > 0) this.audit.pathLocks.set(cp.project.name, merged);
    }

    // §5.26 — 보험 원장 병합(id 기준 합집합). 사본은 디스크에 그대로 있으므로 색인만 이어 붙인다.
    this.insurance.insuranceService.merge(cp.contextInsurance);

    // §5.20 — 선반 병합(id 기준 합집합). 사람이 모아 둔 줄은 덮어쓰지 않는다.
    if (cp.shelfBubbles) {
      for (const b of cp.shelfBubbles) {
        if (this.shelf.shelfBubbles.has(b.id)) continue;
        this.shelf.shelfBubbles.set(b.id, sanitizeShelfBubbleOnLoad(b));
      }
    }

    // §5.3 #28 — 콘티 병합(toProjectCheckpoint 저장과 짝). workId/updatedAt 이 없으면 restore 와 같은 폴백.
    if (cp.contis) {
      for (const [cid, c] of Object.entries(cp.contis)) {
        if (this.contiBoards.contis.has(cid)) continue;
        const restored: Conti = sanitizeContiOnLoad({
          ...c,
          workId: typeof (c as Partial<Conti>).workId === 'string' ? (c as Conti).workId : '',
          updatedAt: typeof (c as Partial<Conti>).updatedAt === 'number' ? (c as Conti).updatedAt : c.createdAt,
        });
        this.contiBoards.contis.set(cid, restored);
      }
    }

    // §3.2.1-3 — 묘비는 누적 병합(상한 적용) — 합칠 때 삭제 이력을 잃지 않게.
    if (cp.deletedCustomAgentIds) {
      for (const sid of cp.deletedCustomAgentIds) this.addTombstone(sid);
    }

    // 루트 캔버스 바운딩 박스: 해당 프로젝트 키에 저장(이미 있으면 보존)
    if (cp.layoutBoundsHalfWidth != null && cp.layoutBoundsHalfHeight != null) {
      if (!this.layoutBoundsByProject.has(cp.project.name)) {
        this.layoutBoundsByProject.set(cp.project.name, {
          hw: cp.layoutBoundsHalfWidth,
          hh: cp.layoutBoundsHalfHeight,
        });
      }
    }
    // §2.1 #5 — 외부 폴더 통합 깊이도 같은 규칙(이미 있으면 보존). 아래 외부 트리 재구성보다 먼저 와야 한다.
    if (typeof cp.externalFolderMergeDepth === 'number' && !this.externalView.externalFolderMergeDepthByProject.has(cp.project.name)) {
      this.externalView.externalFolderMergeDepthByProject.set(cp.project.name, normalizeExternalFolderMergeDepth(cp.externalFolderMergeDepth));
    }

    // lastActivity 갱신
    const now = Date.now();
    for (const [k] of Object.entries(cp.graph.agents)) {
      const agent = this.agents.get(k);
      if (agent) agent.lastActivity = now;
    }
    for (const [k] of Object.entries(cp.graph.nodes)) {
      const node = this.nodes.get(k);
      if (node) node.lastActivity = now;
    }

    // 루트 노드 보장
    for (const info of Object.values(cp.graph.projects)) {
      this.ensureRootNode(info.name, info);
    }
    this.ensureRootNode(cp.project.name, cp.project);

    // 구 체크포인트 호환: 미스코프 node id 재해싱
    this.regenerateScopedNodeIds();
    this.mergeSameNameCommandApps();
    // 옵 체크포인트는 외부 폴더가 전부 최상위로 평탄하게 적혀 있다 — 지금 규칙으로 다시 세운다(§2.1 #5).
    this.external.rebuildExternalFolderTree();
    // §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 앱 작업 꼬리표를 명령 이력으로 되짚는다(판단이 서는 것만).
    this.backfillAppWork();
    this.previews.backfillPreviewSessions();
    this.pruneDeadNodeRecords();

    logger.info(
      `Checkpoint merged: ${cp.project.name} (seq=${cp.seq}, ` +
      `${Object.keys(cp.graph.agents).length} agents, ` +
      `${Object.keys(cp.graph.nodes).length} nodes)`,
    );
  }

  /** v2 체크포인트에서 복원 */
  restoreFromCheckpoint(cp: ProjectCheckpoint): void {
    this.cards.deletedCanvasMemos.clear();
    this.cards.deletedCanvasMemos.set(cp.project.name, cp.deletedCanvasMemoIds ?? []);
    reconcileCanvasMemoOwnership(cp);
    this.bumpMutationVersion();
    this.root = normalize(cp.project.path);
    this.seq = cp.seq;
    // §4 — 저장값이 없으면 지금 언어를 유지한다. `?? DEFAULT_UI_LOCALE` 로 바꾸지 마라 — 옛 체크포인트 하나에 온보딩에서 고른 언어가 영어로 되돌아간다.
    this.uiLocale = cp.uiLocale ?? this.uiLocale;
    this.agentCounter = cp.graph.agentCounter;
    this.agents = new Map(Object.entries(cp.graph.agents));
    this.nodes = new Map(Object.entries(cp.graph.nodes));
    // 키는 `normalize(info.path)` 로 다시 만든다 — 옛 저장분은 소문자 키라 linux 에서 조회가 빗나간다.
    this.projects = new Map(
      Object.entries(cp.graph.projects).map(([k, v]) => [v?.path ? normalize(v.path) : k, withRepositoryRoot(v)] as const),
    );
    this.topLevelPaths = new Set(cp.graph.hierarchy.topLevelPaths);
    this.childrenMap = new Map(
      Object.entries(cp.graph.hierarchy.childrenMap).map(([k, v]) => [k, new Set(v)]),
    );
    this.satelliteMap = new Map(
      Object.entries(cp.graph.hierarchy.satelliteMap)
        .filter(([k]) => !isRootKey(k))
        .map(([k, v]) => [k, new Set(v)]),
    );
    // §5.1 #2-1 (D) — 옛 판정으로 저장된 위성 목록을 지금 상한으로 한 번 줄인다(파일 노드는 그대로). 상한이 노드의 `maxSatellites` 라 노드를 먼저 실은 뒤다.
    for (const [folderPath, set] of this.satelliteMap) this.trimSatellites(folderPath, set);
    // agentSpecialPaths는 agent.persistSatellites로 이동 — 복원 불필요
    this.nodeAgentRefs = new Map(
      Object.entries(cp.graph.refs.nodeAgentRefs).map(([k, v]) => [k, new Set(v)]),
    );
    // 소유 기록은 강등에서 살아남아 사라진 에이전트 id 가 남을 수 있다(지우는 곳은 `removeBubble` 뿐). 복원 때 살아 있는 버블 id 만 남긴다(§3.2.3 E축).
    const liveAgentBubbleIds = new Set<string>();
    for (const a of this.agents.values()) liveAgentBubbleIds.add(a.id);
    for (const refs of this.nodeAgentRefs.values()) {
      for (const ref of refs) {
        if (!liveAgentBubbleIds.has(ref)) refs.delete(ref);
      }
    }
    // §5.1 #2-1 (B) — 이번 턴 장부(살아 있는 에이전트 것만). 칸이 없는 옛 저장분은 빈 장부 — 그 시절 쌓인 며칠치가 묶음에
    //   되살아나지 않고, 다음 명령에 쓴 것부터 모인다. 턴 도중 표식(`promptTurnAgents`)은 런타임 사실이라 싣지 않는다.
    this.agentTurnNodes = new Map(
      Object.entries(cp.graph.refs.agentTurnNodes ?? {})
        .filter(([agentId]) => liveAgentBubbleIds.has(agentId))
        .map(([agentId, paths]) => [agentId, new Set(paths)]),
    );
    this.promptTurnAgents = new Set();
    this.sessionCwds = new Map(Object.entries(cp.graph.refs.sessionCwds));
    this.nodeProjectNames = new Map(Object.entries(cp.graph.refs.nodeProjectRoots ?? {}));
    this.history.bashHistory = new Map(Object.entries(cp.activity.bashHistory).map(([sid, entries]) =>
      [sid, entries.slice(0, MAX_BASH_HISTORY).map(restoredBashEntry)]));
    this.history.commandAppKeys = null;
    this.history.bashHistoryViewCache = new WeakMap();
    this.servers.runningServers = new Map(Object.entries(cp.activity.runningServers));
    this.fileHistory.fileEdits = new Map(Object.entries(cp.activity.fileEdits));
    // §5.23 — 없으면 빈 상태로 렌더(에러 ❌, §3.2.1-5).
    this.web.domainEntries = new Map(Object.entries(cp.activity.domainEntries ?? {}));

    // 파생 인덱스 재구축
    this.fileHistory.fileEditSeen.clear();
    for (const edits of this.fileHistory.fileEdits.values()) {
      for (const e of edits) this.fileHistory.fileEditSeen.add(e.id);
    }

    // 복원 시 lastActivity 를 갱신하고 status 는 idle 로 — completed 도(60초 휘발성 표시지 영속 상태가 아니다).
    // 진짜 살아 있는 sub 은 아래 roster 점검에서, 부모는 reattach 뒤 첫 sweep 에서 active 가 된다.
    const now = Date.now();
    for (const agent of this.agents.values()) {
      agent.lastActivity = now;
      // 옛 'awaiting_input'(모래시계)도 idle 로 — 없으면 재시작 때 죽은 모래시계가 되살아난다.
      demoteStaleActivityOnLoad(agent);
    }
    for (const node of this.nodes.values()) {
      node.lastActivity = now;
      // 파일/폴더도 에이전트와 같은 규칙 — status 를 두면 껐다 켤 때 만졌던 노드만 활동중으로 빛나고 isAlive TTL 도 통과해 영영 안 정리된다(실측 260개).
      demoteStaleActivityOnLoad(node);
      // 안전장치: ghost + idle(비pinned) 노드는 disappearing 재설정
      if (node.bubbleType === 'ghost' && node.status !== 'disappearing' && !node.ghostInfo?.pinned && !node.preservePinned) {
        node.status = 'disappearing';
        node.disappearStartedAt = now;
        node.disappearAt = now + GHOST_FADE_DURATION;
      }
    }

    // bashEntryIndex 재구축
    this.history.bashEntryIndex.clear();
    for (const [sessionId, entries] of this.history.bashHistory) {
      for (const entry of entries) {
        const key = this.history.bashEntryKey(sessionId, entry.id, entry.subAgentId);
        if (!this.history.bashEntryIndex.has(key)) this.history.bashEntryIndex.set(key, entry);
      }
    }
    this.history.boundCommandActivity();
    this.history.boundCommandAppNodes();

    this.dormantAgents = new Map(Object.entries(cp.dormantAgents ?? {}));
    if (this.dormantAgents.size > 0) {
      logger.info(`Restored ${this.dormantAgents.size} dormant agent snapshot(s) from checkpoint`);
    }

    // 엣지 복원 (v2 Record 기반)
    this.mainEdges.restoreFromSnapshot(cp.edges.main);
    this.innerEdges.restoreFromSnapshot(cp.edges.inner);

    // subagent 복원(스트림 + archivedSubAgents 의 "다시 열기" 목록). subAgentManager 는 전역 싱글톤이라 mergeSnapshot 으로 누적한다 — 덮어쓰면 마지막 프로젝트의 sub 만 남는다.
    if (cp.subAgents) {
      subAgentManager.mergeSnapshot(cp.subAgents, cp.subAgentCounter ?? 0, cp.project, cp.archivedSubAgents);
    }

    // hiddenProjects 복원
    if (cp.hiddenProjects) {
      for (const name of cp.hiddenProjects) this.hiddenProjects.add(name);
    }

    // pipelines 복원
    if (cp.pipelines) {
      pipelineManager.restore(cp.pipelines, this.agents);
    }

    // agentConfigs 복원 — 값이 없는 저장분도 전체 복원의 일부다. 같은 인스턴스를 다시 복원할 때
    // 이전 오버라이드를 남기면, 기본값을 상속해야 하는 에이전트가 옛 권한·실행 설정으로 돌아간다.
    this.agentConfigOverrides = this.readAgentConfigOverrides(cp);
    // §4 — executionMode 는 저장값을 믿는다. 색으로 추정하는 마이그레이션을 되살리지 마라 — CMD 에이전트 색을 바꾸면 모드가 지워진다.

    // observedTools 복원
    if (cp.observedTools) {
      for (const [sessionId, tools] of Object.entries(cp.observedTools)) {
        this.observedTools.set(sessionId, new Set(tools));
      }
    }

    // manuallyConfigured 복원
    if (cp.manuallyConfigured) {
      for (const id of cp.manuallyConfigured) this.manuallyConfigured.add(id);
    }

    // taskEdges 복원
    if (cp.taskEdges) {
      // ⚠ `VersionedMap` 은 생성자로 초기 항목을 못 받는다(그쪽 주석) — 빈 맵에 부어 넣는다.
      const restoredTaskEdges = new VersionedMap<string, TaskEdge>();
      for (const [edgeId, edge] of Object.entries(cp.taskEdges)) restoredTaskEdges.set(edgeId, edge);
      this.edges.taskEdges = restoredTaskEdges;
      // 복원 시 executing → idle (프로세스 이미 종료)
      for (const edge of this.edges.taskEdges.values()) {
        if (edge.status === 'executing') edge.status = 'idle';
      }
    }

    this.items.commentBoxes = new Map();
    if (cp.commentBoxes) {
      for (const box of cp.commentBoxes) {
        this.items.commentBoxes.set(box.id, { ...box });
      }
    }

    // §5.5 #17-20 ⑩ — 중단점 복원.
    this.automation.debugBreakpoints = new Map();
    if (cp.debugBreakpoints && cp.debugBreakpoints.length > 0) {
      this.automation.debugBreakpoints.set(cp.project.name, cp.debugBreakpoints.map((bp) => ({ ...bp })));
    }

    // §5.11 정독 게이트 — 설정 복원. 없으면 빈 상태(기본값)로 떨어진다 — 구버전 체크포인트 하위 호환.
    this.automation.specReadingSettings = new Map();
    if (cp.specReadingSettings) {
      this.automation.specReadingSettings.set(specSettingsKey(cp.project.path), { ...cp.specReadingSettings });
    }

    // §5.10 자동 목표 — 설정 복원. 없으면 빈 상태(= 꺼짐)로 떨어진다 — 구버전 하위 호환.
    this.automation.autoGoalSettings = new Map();
    if (cp.autoGoalSettings) {
      this.automation.autoGoalSettings.set(specSettingsKey(cp.project.path), { ...cp.autoGoalSettings });
    }

    // §5.3 #10-4 오케스트라 — 설정·런 복원. 없으면 빈 상태(= 꺼짐) — 구버전 하위 호환.
    //   `conducting` 으로 남은 런은 그 턴이 이미 죽었으므로 `unreported` 로 닫는다(활동바 숫자가 영영 안 줄지 않게).
    this.automation.orchestraSettings = new Map();
    if (cp.orchestraSettings) {
      this.automation.orchestraSettings.set(specSettingsKey(cp.project.path), normalizeOrchestraSettings(cp.orchestraSettings));
    }
    this.automation.orchestraRuns = new Map();
    if (cp.orchestraRuns) {
      const runs = settleStaleOrchestraRuns(normalizeOrchestraRuns(cp.orchestraRuns), Date.now());
      if (runs.length > 0) this.automation.orchestraRuns.set(specSettingsKey(cp.project.path), runs);
    }

    // §5.3 #10-5 설정 덜어내기 — 설정·기록 복원. 없으면 빈 상태(= 꺼짐) — 구버전 하위 호환.
    this.automation.configTrimSettings = new Map();
    if (cp.configTrimSettings) {
      this.automation.configTrimSettings.set(specSettingsKey(cp.project.path), normalizeConfigTrimSettings(cp.configTrimSettings));
    }
    this.automation.configTrimRuns = new Map();
    if (cp.configTrimRuns) {
      const runs = normalizeConfigTrimRuns(cp.configTrimRuns);
      if (runs.length > 0) this.automation.configTrimRuns.set(specSettingsKey(cp.project.path), runs);
    }

    // §5.9 — 캡처 버블 복원
    this.items.captureBubbles = new Map();
    if (cp.captureBubbles) {
      for (const bubble of cp.captureBubbles) {
        this.items.captureBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.13 — 내부 앱 버블 복원.
    this.items.appBubbles = new Map();
    if (cp.appBubbles) {
      for (const bubble of cp.appBubbles) {
        this.items.appBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.14 — 플레이 버블 복원: 실행 상태는 초기화한다(프로세스는 앱과 함께 죽었다).
    this.items.playBubbles = new Map();
    if (cp.playBubbles) {
      for (const bubble of cp.playBubbles) {
        this.items.playBubbles.set(bubble.id, sanitizePlayBubbleOnLoad(bubble));
      }
    }

    // §5.15 — 스펙 보드 복원. 사람이 쓴 문장 그대로 살린다(정규화만).
    this.specs.specDocs = new Map();
    if (cp.specDocs) {
      for (const doc of cp.specDocs) {
        this.specs.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
      }
    }

    // §5.16 — 리뷰 복원. 사람이 쓴 반려 사유와 결정 시각을 그대로 살린다(정규화만).
    this.reviews.reviewRequests = new Map();
    if (cp.reviewRequests) {
      for (const r of cp.reviewRequests) {
        this.reviews.reviewRequests.set(r.id, sanitizeReviewRequestOnLoad(r));
      }
    }

    // §5.18 — 랩 복원. 사람이 쓴 과제와 측정된 표를 그대로 살린다(도는 잔상만 내린다).
    this.labs.labRuns = new Map();
    if (cp.labRuns) {
      for (const r of cp.labRuns) {
        this.labs.labRuns.set(r.id, sanitizeLabRunOnLoad(r));
      }
    }

    // §5.21 — 비용 지도 복원. 없으면 빈 원장으로 시작한다(옛 체크포인트 호환).
    this.audit.costMapService.restore(cp.costMap);

    // §5.22 — 감사 원장 복원(경계 스위치도 함께). 없으면 빈 원장 + 기본 스위치(전부 묻는다).
    this.audit.auditLogService.restore(cp.auditLog);

    // §5.3 #12-3 — 자물쇠 복원. 없으면 빈 목록(옛 체크포인트 호환). id 는 이 플랫폼 규칙으로 다시 짓는다.
    {
      const restored = normalizePathLocks(cp.pathLocks, HOST_PLATFORM);
      if (restored.length > 0) this.audit.pathLocks.set(cp.project.name, restored);
      else this.audit.pathLocks.delete(cp.project.name);
    }

    // §5.26 — 보험 원장 복원. 없으면 빈 원장으로 시작하고, 실린 미러 표시는 디스크와 다시 맞춰 본다
    // (파일이 그새 지워졌으면 `mirrored: false` 로 내린다 — 없는데 있다고 적지 않는 것이 이 기능의 약속).
    this.insurance.insuranceService.restore(cp.contextInsurance);

    // §5.20 — 선반 복원. 사람이 모아 둔 명령·프롬프트를 그대로 살린다(도는 잔상만 내린다).
    this.shelf.shelfBubbles = new Map();
    if (cp.shelfBubbles) {
      for (const b of cp.shelfBubbles) {
        this.shelf.shelfBubbles.set(b.id, sanitizeShelfBubbleOnLoad(b));
      }
    }

    // §5.3 #28 (L) — Conti 복원. 옛 체크포인트의 빠진 workId/updatedAt 은 폴백으로 채운다.
    this.contiBoards.contis = new VersionedMap<string, Conti>();
    if (cp.contis) {
      for (const [cid, c] of Object.entries(cp.contis)) {
        const restored: Conti = sanitizeContiOnLoad({
          ...c,
          workId: typeof (c as Partial<Conti>).workId === 'string' ? (c as Conti).workId : '',
          updatedAt: typeof (c as Partial<Conti>).updatedAt === 'number' ? (c as Conti).updatedAt : c.createdAt,
        });
        this.contiBoards.contis.set(cid, restored);
      }
    }
    // §5.3 #28 (L) — 진행 중 작업 트래커는 영속하지 않는다(재기동 때 비운다).
    this.contiBoards.activeContiWork.clear();

    // §3.2.1-3 — 묘비 복원(전체 교체). 부활 차단·shrink guard 신호다.
    this.deletedCustomAgents = new Set(cp.deletedCustomAgentIds ?? []);

    // §2.1 — 위성 버블을 끌어다 놓은 자리 복원. 저장(`toProjectCheckpoint`)과 한 쌍이다.
    //   좌표가 숫자가 아닌 칸은 버린다 — 손댄 파일 하나가 캔버스 전체를 NaN 으로 만들지 않게.
    this.satellitePositions.clear();
    if (cp.satellitePositions) {
      for (const [satId, pos] of Object.entries(cp.satellitePositions)) {
        if (pos && Number.isFinite(pos.x) && Number.isFinite(pos.y)) {
          this.satellitePositions.set(satId, { x: pos.x, y: pos.y });
        }
      }
    }

    // §4 — 도구 시간·한도는 런타임 값이라 복원하지 않는다.
    this.compaction.compactCounts.clear();
    if (cp.compactCounts) {
      for (const [sid, c] of Object.entries(cp.compactCounts)) {
        this.compaction.compactCounts.set(sid, c);
      }
    }

    // §5.5 #17-4 — 스킬 사용 카운트 복원.
    this.skillUsageCounts.clear();
    if (cp.skillUsageCounts) {
      for (const [name, n] of Object.entries(cp.skillUsageCounts)) {
        if (typeof n === 'number' && Number.isFinite(n) && n > 0) {
          this.skillUsageCounts.set(name, n);
        }
      }
    }

    // §5.3 #10-2 — Auto Agent 요약 메타 복원.
    this.autoRuns.autoAgentSummaries.clear();
    if (cp.autoAgentSummaries) {
      for (const [id, summary] of Object.entries(cp.autoAgentSummaries)) {
        if (summary && typeof summary === 'object') {
          this.autoRuns.autoAgentSummaries.set(id, summary);
        }
      }
    }

    // §5.3 #10-3 — 검증 런은 "무엇을 근거로 완료라 했나"라 세션을 넘어 남긴다(§3.2.1 영속 5지점 ④).
    this.autoRuns.autoAgentRuns.clear();
    if (cp.autoAgentRuns) {
      for (const [id, runs] of Object.entries(cp.autoAgentRuns)) {
        if (Array.isArray(runs)) {
          this.autoRuns.autoAgentRuns.set(id, runs.filter((r) => r && typeof r === 'object'));
        }
      }
    }

    this.cards.agentReports.clear();
    if (cp.agentReports) {
      for (const [agentId, reports] of Object.entries(cp.agentReports)) {
        if (Array.isArray(reports) && reports.length > 0) {
          this.cards.agentReports.set(agentId, [...reports]);
        }
      }
    }

    // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결 복원. 디스크에서 온 값이라 정화하고, 사라진 에이전트의 것은 버린다
    //   (다시 볼 주인이 없다). 없으면 빈 맵 — 구버전 체크포인트 하위 호환(§3.2.1-5).
    this.links.agentLinkRecords = sanitizeAgentLinkRecords(cp.agentLinkRecords);
    for (const agentId of [...this.links.agentLinkRecords.keys()]) {
      if (!liveAgentBubbleIds.has(agentId)) this.links.agentLinkRecords.delete(agentId);
    }

// §5.5 #17-36 — 메인 탭 스티키 메모 복원. 디스크에서 온 값이라 정화해서 넣는다
    //   (옛 포맷·손상 값이 그대로 화면 좌표로 나가지 않게).
    this.cards.canvasMemos.clear();
    this.cards.agentMemos.clear();
    if (cp.canvasMemos) {
      for (const [project, memos] of Object.entries(cp.canvasMemos)) {
        if (!this.cards.canvasMemos.has(project)) this.cards.canvasMemos.set(project, sanitizeSessionMemos(memos).filter((m) => m.canvas));
      }
    }
    if (cp.agentMemos) {
      for (const [agentId, memos] of Object.entries(cp.agentMemos)) {
        const clean = sanitizeSessionMemos(memos);
        if (clean.length > 0) this.cards.agentMemos.set(agentId, clean);
      }
    }

    this.cards.agentQuestions.clear();
    if (cp.agentQuestions) {
      for (const [agentId, qs] of Object.entries(cp.agentQuestions)) {
        if (Array.isArray(qs) && qs.length > 0) {
          this.cards.agentQuestions.set(agentId, [...qs]);
        }
      }
    }

    this.cards.agentReviews.clear();
    if (cp.agentReviews) {
      for (const [agentId, reviews] of Object.entries(cp.agentReviews)) {
        if (Array.isArray(reviews) && reviews.length > 0) {
          this.cards.agentReviews.set(agentId, [...reviews]);
        }
      }
    }

    this.cards.agentLists.clear();
    if (cp.agentLists) {
      for (const [agentId, lists] of Object.entries(cp.agentLists)) {
        if (Array.isArray(lists) && lists.length > 0) {
          this.cards.agentLists.set(agentId, [...lists]);
        }
      }
    }

    this.cards.agentFeedbacks.clear();
    if (cp.agentFeedbacks) {
      for (const [agentId, fbs] of Object.entries(cp.agentFeedbacks)) {
        if (Array.isArray(fbs) && fbs.length > 0) {
          this.cards.agentFeedbacks.set(agentId, [...fbs]);
        }
      }
    }

    // §5.5 #17-11 — 죽는 동안의 회차는 못 이어받는다: 루프는 `running` → `waiting`, 검증(§5.5 #17-35)은 `queued`/`running` → `stopped`,
    // 둘 다 `pendingCommandId` 를 비운다 — 안 비우면 죽은 명령 id 를 영원히 기다려 멈춘다.
    this.verifications.verificationRuns.clear();
    if (cp.verificationRuns) {
      for (const [subId, list] of Object.entries(cp.verificationRuns)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const restored = list
          .filter((r) => r && typeof r === 'object')
          .map((r) => {
            const run = normalizeVerificationRun(r);
            if (run.status === 'queued' || run.status === 'running') {
              return { ...run, status: 'stopped' as const, pendingCommandId: undefined };
            }
            return run;
          })
          .slice(0, VERIFICATION_RUNS_MAX_PER_SESSION);
        if (restored.length > 0) this.verifications.verificationRuns.set(subId, restored);
      }
    }

    // §5.5 #17-35 ⑨ — 시연 복원. 실행 이력과 달리 **상태가 없다**(사람이 만들어 둔 절차라
    //   서버가 죽는 동안 무엇도 진행되지 않았다) — 그래서 강등 규칙 없이 그대로 되살린다.
    this.verifications.verificationDemos.clear();
    if (cp.verificationDemos) {
      for (const [subId, list] of Object.entries(cp.verificationDemos)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const restored = list
          .filter((d) => d && typeof d === 'object')
          .map(normalizeVerificationDemo)
          .slice(0, VERIFICATION_DEMO_MAX_PER_SESSION);
        if (restored.length > 0) this.verifications.verificationDemos.set(subId, restored);
      }
    }

    this.loops.sessionLoops.clear();
    if (cp.sessionLoops) {
      for (const [subId, loop] of Object.entries(cp.sessionLoops)) {
        if (!loop || typeof loop !== 'object') continue;
        // §5.5 #17-11 ⑪·⑫ — 구버전 체크포인트엔 새 필드가 없다(없으면 전부 꺼짐 = 기존 동작).
        const restored: SessionLoop = normalizeSessionLoop(loop);
        if (restored.status === 'running') {
          restored.status = restored.enabled ? 'waiting' : 'stopped';
          restored.pendingCommandId = undefined;
          // 회차 사이 압축도 서버가 죽는 동안 사라졌다 — 대조 id 를 비워야 다음 회차가 나간다.
          restored.pendingCompactCommandId = undefined;
          restored.nextRunAt = Date.now();
        }
        this.loops.sessionLoops.set(subId, restored);
      }
    }

    // §5.5 #17-17 — 세션 목표는 되돌릴 회차가 없어 그대로 이어받는다(빠진 필드는 정규화). ⑪(h) 시각 종류 카드는 없으면 씨앗만 심는다.
    this.kinds.visualKinds.clear();
    if (cp.visualKinds) {
      for (const [key, card] of Object.entries(cp.visualKinds)) {
        if (!card || typeof card !== 'object') continue;
        this.kinds.visualKinds.set(key, card);
      }
    }
    // §5.5 #17-17 ⑫(b) — 팔레트 고정 복원. 없으면 빈 집합(구버전 체크포인트 하위호환).
    this.kinds.pinnedGoalActions.clear();
    if (Array.isArray(cp.pinnedGoalActions)) {
      for (const id of cp.pinnedGoalActions) {
        if (typeof id === 'string' && id.trim()) this.kinds.pinnedGoalActions.add(id.trim());
      }
    }
    this.kinds.goalActionsMemo = null;
    this.kinds.ensureVisualKindSeeds();
    this.goals.sessionGoals.clear();
    if (cp.sessionGoals) {
      for (const [subId, goal] of Object.entries(cp.sessionGoals)) {
        if (!goal || typeof goal !== 'object') continue;
        this.goals.sessionGoals.set(subId, normalizeSessionGoal(goal));
      }
    }

    // §5.5 #17-28 — 주입원 오버라이드 복원. 되돌릴 진행 상태가 없어 목표와 같이 그대로 이어받는다.
    //   이 프로젝트의 몫만 담긴 체크포인트라 다른 프로젝트의 키를 지우면 안 된다 → clear ❌, 병합 ○.
    this.overrides.restoreContextOverrides(cp.contextOverrides);

    // 루트 캔버스 바운딩 박스 복원 (이 프로젝트 한정)
    if (cp.layoutBoundsHalfWidth != null && cp.layoutBoundsHalfHeight != null) {
      this.layoutBoundsByProject.set(cp.project.name, {
        hw: cp.layoutBoundsHalfWidth,
        hh: cp.layoutBoundsHalfHeight,
      });
    }
    // §2.1 #5 — 외부 폴더 통합 깊이(이 프로젝트 한정). 아래 외부 트리 재구성보다 먼저 와야 한다.
    if (typeof cp.externalFolderMergeDepth === 'number') {
      this.externalView.externalFolderMergeDepthByProject.set(cp.project.name, normalizeExternalFolderMergeDepth(cp.externalFolderMergeDepth));
    } else {
      this.externalView.externalFolderMergeDepthByProject.delete(cp.project.name);
    }

    // dismissedIframes 복원
    if (cp.dismissedIframes) {
      this.iframes.dismissedIframes = new Map(
        Object.entries(cp.dismissedIframes).map(([k, v]) => [k, new Set(v)]),
      );
    }

    // customLabels 복원 → 에이전트 라벨에 반영
    if (cp.customLabels) {
      this.customLabels = new Map(Object.entries(cp.customLabels));
      for (const [agentId, label] of this.customLabels) {
        for (const agent of this.agents.values()) {
          if (agent.id === agentId) { agent.label = label; break; }
        }
      }
    }

    // 레거시 __root__ 노드 → 프로젝트별 키로 마이그레이션
    if (this.nodes.has(LEGACY_ROOT_NODE_KEY)) {
      const legacyNode = this.nodes.get(LEGACY_ROOT_NODE_KEY)!;
      const newKey = rootKeyFor(cp.project.name);
      this.nodes.delete(LEGACY_ROOT_NODE_KEY);
      this.topLevelPaths.delete(LEGACY_ROOT_NODE_KEY);
      this.nodes.set(newKey, { ...legacyNode, path: newKey, id: `root-${hashString(newKey)}` });
      this.topLevelPaths.add(newKey);
      // 레거시 root 위성 제거 (root에는 위성 없음)
      this.satelliteMap.delete(LEGACY_ROOT_NODE_KEY);
    }

    // 모든 등록 프로젝트에 루트 노드 보장
    for (const info of this.projects.values()) {
      this.ensureRootNode(info.name, info);
    }
    // primary project 루트도 보장
    this.ensureRootNode(cp.project.name, cp.project);

    // commandQueues 복원 (외부에서 주입된 ref Map에 데이터 주입)
    if (cp.commandQueues) {
      for (const [sessionId, cmds] of Object.entries(cp.commandQueues)) {
        this.commandQueuesRef.set(sessionId, cmds.map(restoreCommandDelivery));
      }
    }

    // completedCommands archive 복원
    if (cp.completedCommands) {
      // §5.5 #17-12 ③-4 — 옛 저장분 청소. 산 경로를 고쳐도 디스크에 남은 기록은 그대로라
      //   압축 말풍선이 계속 앞 턴의 답을 제 답인 양 그린다. 답 없는 턴에만 손댄다.
      let repairedAnswerless = 0;
      for (const [sessionId, cmds] of Object.entries(cp.completedCommands)) {
        const list = [...cmds];
        repairedAnswerless += repairAnswerlessTurnResults(list);
        this.completedCommandArchiveRef.set(sessionId, list);
      }
      if (repairedAnswerless > 0) {
        logger.info(`[turn-result] 물려받은 답 ${repairedAnswerless}건을 완료 이력에서 걷음 (답 없는 턴)`);
      }
    }

    // §5.7 #23-2 — merge 경로와 같다: roster + state.json='working'/'needs-input' 둘 다 맞아야 active.
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (sub.agentViewShort && isAgentViewShortWorking(sub.agentViewShort)) {
        sub.status = 'active';
      }
    }

    // 고아 executing 정리(merge 경로와 같은 규칙).
    for (const queue of this.commandQueuesRef.values()) {
      for (const cmd of queue) {
        if (cmd.status !== 'executing') continue;
        const sub = cmd.subAgentId ? subAgentManager.getSub(cmd.subAgentId) : undefined;
        if (!sub || sub.status !== 'active') {
          // merge 경로와 같다 — 끊긴 커스텀 명령은 매 재시작마다 재개한다(1회 가드 ❌ — 두 번째부터 `[orphaned]` 가 된다).
          const parentIsCustom =
            !!sub
            && [...this.agents.values()].some((a) => a.id === sub.parentAgentId && a.customCreated);
          if (sub && parentIsCustom && sub.sessionId) {
            cmd.status = 'queued';
            cmd.restartResumed = true;
            cmd.result = undefined;
            if (sub.status !== 'idle') sub.status = 'idle';
            logger.info(`[restart-resume] custom cmd re-queued on session ${sub.sessionId.slice(0, 12)} (sub=${sub.id})`);
          } else {
            cmd.status = 'error';
            cmd.result = `[orphaned] 서버 재기동으로 이 명령의 실행 컨텍스트가 끊겨 종료 처리됨.${sub ? '' : ' 참조 서브에이전트 소실.'}`;
            // §5.5 #17-12 ③ — 하단 상태바가 "오류" 한 단어 대신 "앱 재기동으로 끊김" 이라고 말하게 하고,
            //   세션이 남아 있으면 그 대화 끝에도 같은 사유를 한 줄 남긴다.
            subAgentManager.markCommandError(cmd.subAgentId, cmd, {
              code: 'orphaned',
              ...(sub ? {} : { detail: 'subagent missing' }),
            });
          }
        }
      }
    }

    // 마이그레이션: 기존 commandQueues에 남아있는 completed/error 항목을 archive로 이동
    for (const [sessionId, queue] of this.commandQueuesRef) {
      const done = queue.filter((c) => c.status === 'completed' || c.status === 'error');
      if (done.length === 0) continue;
      let archive = this.completedCommandArchiveRef.get(sessionId);
      if (!archive) { archive = []; this.completedCommandArchiveRef.set(sessionId, archive); }
      archive.push(...done);
      const remaining = queue.filter((c) => c.status === 'queued' || c.status === 'executing');
      this.commandQueuesRef.set(sessionId, remaining);
    }

    // NOTE: agentEvents는 체크포인트에 저장하지 않음.
    // buildAgentEvents()가 JSONL 파일에서 실시간 파싱하여 생성하는 런타임 파생 데이터이므로
    // 서버 재시작 시 JSONL이 남아있으면 자동 복원됨.

    // 구 체크포인트 호환: 미스코프 node id 를 현재 스코프 규칙으로 재해싱 (프로젝트 간 merge 충돌 방지)
    this.regenerateScopedNodeIds();
    this.mergeSameNameCommandApps();
    // 옵 체크포인트는 외부 폴더가 전부 최상위로 평탄하게 적혀 있다 — 지금 규칙으로 다시 세운다(§2.1 #5).
    this.external.rebuildExternalFolderTree();
    // §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 앱 작업 꼬리표를 명령 이력으로 되짚는다(판단이 서는 것만).
    this.backfillAppWork();
    this.previews.backfillPreviewSessions();
    this.pruneDeadNodeRecords();

    logger.info(`Checkpoint restored: ${cp.project.name} (seq=${cp.seq}, ${this.agents.size} agents, ${this.nodes.size} nodes)`);
  }

  /** 모든 idle 상태 에이전트의 파일/폴더 엣지를 삭제. 기동 시 1회 청소용.
   *  runtime 에서는 markAgentIdle 이 담당 — 이 메서드는 과거 체크포인트 보정 전용.
   *  반환값: 삭제된 엣지 수 (main+inner 합계). */
  sweepIdleAgentFileFolderEdges(): number {
    const mainBefore = this.mainEdges.getAll().length;
    const innerBefore = this.innerEdges.getAll().length;
    const ids = this.links.collectFileFolderBubbleIds();
    for (const agent of this.agents.values()) {
      if (agent.bubbleType !== 'agent') continue;
      // §5.4 #36 (H) ①-2 — 연결을 붙든 에이전트(고정·다시 보기)의 선은 청소 대상이 아니다. 복원은 모든 에이전트를
      //   idle 로 내리므로, 여기서 걷으면 고정한 연결이 껐다 켤 때마다 선을 잃고 5분 뒤 버블까지 빠진다.
      if (agent.linksPinned === true || agent.linksReplay === true) continue;
      if (agent.status === 'idle') this.links.removeAgentFileFolderEdges(agent.id, ids);
    }
    const mainAfter = this.mainEdges.getAll().length;
    const innerAfter = this.innerEdges.getAll().length;
    return (mainBefore - mainAfter) + (innerBefore - innerAfter);
  }

  // 에이전트가 띄운 서버(§7.11) — projectGraph/runningServers.ts
  getRunningServers(): ServerEntry[] { return this.servers.getRunningServers(); }
  findServerOwnerSession(serverId: string): { sessionId: string; cwd: string | undefined } | null { return this.servers.findServerOwnerSession(serverId); }
  noteIframeRespawnedByServerId(serverId: string): boolean { return this.servers.noteIframeRespawnedByServerId(serverId); }
  markIframeStoppedByServerId(serverId: string): boolean { return this.servers.markIframeStoppedByServerId(serverId); }

  /** session_id → bash bubble ID 변환 */
  private bashBubbleId(sessionId: string): string {
    return `special-${hashString(`__special__bash__${sessionId}`)}`;
  }

  buildBashHistoryRecord(): Record<string, BashEntry[]> {
    const result: Record<string, BashEntry[]> = {};
    for (const [sessionId, entries] of this.history.bashHistory) {
      const bubbleId = this.bashBubbleId(sessionId);
      const memo = this.history.bashHistoryViewCache.get(entries);
      if (memo !== undefined && memo.len === entries.length && memo.head === entries[0]) {
        result[bubbleId] = memo.out;
        continue;
      }
      const out = [...entries];
      this.history.bashHistoryViewCache.set(entries, { len: entries.length, head: entries[0], out });
      result[bubbleId] = out;
    }
    return result;
  }

  /** 에이전트별 running servers → bash bubble ID 기준 Record */
  private buildRunningServersRecord(): Record<string, ServerEntry[]> {
    const result: Record<string, ServerEntry[]> = {};
    for (const [sessionId, entries] of this.servers.runningServers) {
      const bubbleId = this.bashBubbleId(sessionId);
      // §7.11 — 죽은 entry 도 싣는다(IframeServerCard 의 Start/Restart 에 필요). ServerList 는 클라에서 alive 만 거른다.
      if (entries.length > 0) result[bubbleId] = entries.map((s) => ({ ...s }));
    }
    return result;
  }

  /** 에이전트 idle 전환 + 연결 노드/엣지 ref 해제 → 참조 0이면 idle.
   *  이 에이전트 버블과 파일/폴더 버블을 잇던 엣지는 **삭제**(다시 참조 시 자동 재생성). */
  /**
   * @param purgeNodes 확인 dismiss 에서만 `true` — 전유 file/folder 를 즉시 제거(§2.4). 자동 idle 은 `false`(5분 TTL 유지).
   * @returns 즉시 제거된 버블 id — 호출자가 헛 broadcast·저장을 피하는 데 쓴다.
   */
  markAgentIdle(sessionId?: string, purgeNodes = false): string[] {
    this.bumpMutationVersion();
    let purged: string[] = [];
    if (sessionId) {
      const agent = this.agents.get(sessionId);
      if (agent) {
        const wasActive = agent.status === 'active';
        agent.status = 'idle';
        agent.fadeStartedAt = undefined;
        agent.summary = undefined;
        // §5.1 #2-1 (B) — 유휴로 내려간 에이전트에 "문장이 연 턴이 도는 중"이 남아 있으면 안 된다(`Stop` 을 못 받은 세션).
        //   안 지우면 다음 문장이 턴 도중으로 읽혀 지난 턴이 영영 닫히지 않는다.
        this.promptTurnAgents.delete(agent.id);
        if (agent.persistSatellites) {
          for (const sat of agent.persistSatellites) sat.status = 'idle';
        }
        const activeIds = this.getActiveAgentIds(agent.id);
        // §5.4 #36 (H) ①-2 — 고정한 연결은 확인 클릭도 자동 유휴도 걷지 않는다(상태만 내린다 — 클릭은 그대로 확인이다).
        //   다시 본 연결(`linksReplay`)은 자동 유휴만 견디고, 확인 클릭이 오면 종전대로 걷힌다.
        const pinned = agent.linksPinned === true;
        if (purgeNodes && !pinned) delete agent.linksReplay;
        const holds = pinned || agent.linksReplay === true;
        if (holds) {
          this.removeAgentRefs(agent.id, activeIds, { wasActive });
        } else {
          // 걷기 직전에 한 벌 적는다 — [이전 연결 다시 보기]가 이것으로 다시 세운다.
          this.links.captureAgentLinks(agent.id);
          if (purgeNodes) purged = this.removeAgentRefsPurging(agent.id, activeIds);
          else this.removeAgentRefs(agent.id, activeIds, { wasActive });
        }
        this.mainEdges.removeAgentRefs(agent.id, activeIds);
        this.innerEdges.removeAgentRefs(agent.id, activeIds);
        if (!holds) this.links.removeAgentFileFolderEdges(agent.id);
      }
    }
    return purged;
  }

  // 에이전트가 만진 곳의 연결(§2.4) — projectGraph/agentLinks.ts
  setAgentLinksPinned(...args: Parameters<AgentLinks['setAgentLinksPinned']>): ReturnType<AgentLinks['setAgentLinksPinned']> { return this.links.setAgentLinksPinned(...args); }
  replayAgentLinks(nodeId: string): { ok: true; restored: number } | { ok: false; reason: 'not-found' | 'not-eligible' | 'running' | 'empty' } { return this.links.replayAgentLinks(nodeId); }

  /** 커스텀 에이전트 상태를 소속 sub 집계로 다시 낸다(하나라도 active → active, active 가 사라지면 → completed). 바뀌면 true(broadcast 판단용). */
  recomputeCustomAgentStatus(parentAgentId: string): boolean {
    // §4 — CMD 는 자기 훅 스트림이 정한다 — 여기서 아래 집계로 매기면 10초 sweep 마다 completed 로 튀어 엣지가 뜯긴다.
    //   훅이 실제로 몰고 있지 않은 버블만 세션 상태를 올린다(§4 CMD 2차 ⑪(B)) — 안 올리면 일하는 내내 버블이 유휴로 선다.
    //   CLI 이름만 보고 가르지 마라 — 코덱스는 훅을 켠 사용자에게만 훅이 온다.
    const config = this.agentConfigOverrides.get(parentAgentId);
    if (config?.executionMode === 'interactive-terminal') {
      const hookDriven = resolveCmdCliKind(config.cliKind).managed || subAgentManager.isCmdHookDriven(parentAgentId);
      return hookDriven ? this.settleHookDrivenCmdAgent(parentAgentId) : this.rollUpCmdAgentStatus(parentAgentId);
    }
    let found: BubbleData | null = null;
    let foundSessionId: string | null = null;
    for (const [sid, agent] of this.agents) {
      if (agent.id === parentAgentId && agent.customCreated) {
        found = agent;
        foundSessionId = sid;
        break;
      }
    }
    if (!found || !foundSessionId) return false;

    // §5.10 — 휴지통에 들어간 커스텀 에이전트는 활성 집계 대상에서 제외(active/completed 로 튀지 않음).
    if (found.trashed) return false;

    // §5.3 #12-1 — 권한 승인 대기는 훅이 붙잡은 활성이다 — 결정·타임아웃까지 completed 로 내리지 않는다.
    if (this.permissionWaitingAgents.has(parentAgentId)) {
      if (found.status !== 'active') {
        this.bumpMutationVersion();
        found.status = 'active';
        found.fadeStartedAt = undefined;
        found.lastActivity = Date.now();
        return true;
      }
      return false;
    }

    // §5.3 #12-1 — 띄운 Task/Agent 자식의 SubagentStop 이 안 왔거나 스트림으로만 보이는 백그라운드 작업(`Bash run_in_background` · `Monitor`)이 살아 있으면
    // sub 가 idle 이어도 활성이다 — 안 보면 그것을 기다리는 감독관 버블이 끝난 것으로 내려간다.
    if (subAgentManager.hasPendingSubagentTasks(parentAgentId)
      || subAgentManager.hasLiveBackgroundTasks(parentAgentId)) {
      if (found.status !== 'active') {
        this.bumpMutationVersion();
        found.status = 'active';
        found.fadeStartedAt = undefined;
        found.lastActivity = Date.now();
        return true;
      }
      found.lastActivity = Date.now();
      return false;
    }

    const subs = subAgentManager.getAllSubs(parentAgentId);
    // 자식이 한 턴을 처리 중이면 sub.status 가 순간 비활성이어도 active 로 본다(result 직후 finalize→idle 과 다음 dispatch 사이 등) — 없으면 부모가 조기 completed 로 튄다.
    // sweepIdle 의 isSubRunning 과 같은 규칙.
    const anyActive = subs.some(
      (s) => s.status === 'active' || subAgentManager.isSubProcessingCommand(s.id),
    );
    const prevStatus = found.status;

    if (anyActive) {
      if (prevStatus !== 'active') {
        this.bumpMutationVersion();
        found.status = 'active';
        found.fadeStartedAt = undefined;
        found.lastActivity = Date.now();
        found.activity += 1;
        return true;
      }
      // 이미 active 여도 활동 신호는 갱신
      found.lastActivity = Date.now();
      return false;
    }

    // §5.5 #17-11 — 지금 도는 게 없다 ≠ 일이 끝났다. 턴 사이 찰나에 큐·루프에 다음 일이 있는데 completed 로 튀면 엣지가 뜯기고 완료음이 울린다 — 낼 일이 남았으면 완료가 아니다.
    if (this.hasPendingAgentWork(parentAgentId)) {
      found.lastActivity = Date.now();
      return false;
    }

    // 실패한 세션이 있으면 completed 가 아니라 error 다 — completed 로 내리면 실패가 완료로 보이고 완료음(`completionChime`)까지 울린다.
    if (subs.some((s) => s.status === 'error')) {
      if (found.status !== 'error') {
        this.bumpMutationVersion();
        found.status = 'error';
        found.fadeStartedAt = undefined;
        found.lastActivity = Date.now();
        return true;
      }
      return false;
    }

    // active 아님 — 직전이 active 였으면 completed 로 (기존 에이전트 completed 경로와 동일 처리)
    if (prevStatus === 'active') {
      // 상태가 실제로 바뀌었으니 스냅샷 캐시(mutationVersion + 200ms TTL)를 무효화한다 —
      // 안 하면 직후 broadcast 가 낡은 캐시를 그대로 실어 보내 전이가 한 박자 늦게(또는 안) 보인다.
      this.bumpMutationVersion();
      found.status = 'completed';
      found.fadeStartedAt = Date.now();
      found.lastActivity = Date.now();
      const activeIds = this.getActiveAgentIds(found.id);
      this.removeAgentRefs(found.id, activeIds, { wasActive: true });
      this.mainEdges.removeAgentRefs(found.id, activeIds);
      this.innerEdges.removeAgentRefs(found.id, activeIds);
      return true;
    }

    // 이력 기반 idle→completed 승격을 넣지 마라 — dismiss·재기동 뒤의 idle 이 sweep 마다 completed 로 올라 시안 글로우가 끝없이 되살아난다. completed 는 active → completed 전이로만.
    return false;
  }

  /**
   * §4 (CMD 2차 ⑪(B)) — 훅이 모는 CMD 버블에서 훅이 말해 주지 않는 끝. Esc 로 끊은 턴과 답한 물음에는 훅이 오지 않아,
   * 훅만 따르면 멈춘 버블이 계속 돌거나 답한 뒤에도 승인 대기에 굳는다. `completed` 로는 내리지 않는다 — 턴이 끝난 것이 아니라 완료음이 거짓이 된다.
   */
  private settleHookDrivenCmdAgent(parentAgentId: string): boolean {
    const found = [...this.agents.values()].find((a) => a.id === parentAgentId && a.customCreated);
    if (!found || found.trashed || this.permissionWaitingAgents.has(parentAgentId)) return false;
    if (found.status !== 'active' && found.status !== 'awaiting_permission') return false;
    const activity = subAgentManager.cmdBubbleActivity(parentAgentId);
    if (activity === 'held') return false;
    const busy = activity === 'working'
      || subAgentManager.hasPendingSubagentTasks(parentAgentId) || subAgentManager.hasLiveBackgroundTasks(parentAgentId);
    const next = busy ? 'active' : 'idle';
    if (found.status === next) return false;
    this.bumpMutationVersion();
    found.status = next;
    found.fadeStartedAt = undefined;
    return true;
  }

  /**
   * §4 (CMD 2차 ⑪(B)) — 훅 없는 CMD 버블: 세션이 하나라도 돌면 활성, 전부 조용하거나 막혔으면 유휴(막힘은 링이 말한다).
   * `completed` 로 내리지 않는다 — 훅이 없어 턴이 끝났는지 쉬는지 모르고, 완료음이 울린다.
   */
  private rollUpCmdAgentStatus(parentAgentId: string): boolean {
    const found = [...this.agents.values()].find((a) => a.id === parentAgentId && a.customCreated);
    if (!found || found.trashed || this.permissionWaitingAgents.has(parentAgentId)) return false;
    const working = subAgentManager.getAllSubs(parentAgentId).some((s) => s.status === 'active' && !s.blocked);
    if (working) found.lastActivity = Date.now();
    if (working === (found.status === 'active')) return false;
    this.bumpMutationVersion();
    found.status = working ? 'active' : 'idle';
    found.fadeStartedAt = undefined;
    if (working) found.activity += 1;
    return true;
  }

  /**
   * §5.5 #17-11 — 아직 낼 일이 남았는가: ① `queued` 명령 ② 진행 중 세션 루프(회차 사이 대기 포함).
   * `executing` 은 세지 않는다 — sub liveness 몫이고, 자식이 죽어 굳은 `executing` 까지 치면 버블이 영영 안 끝난다.
   */
  private hasPendingAgentWork(parentAgentId: string): boolean {
    for (const loop of this.loops.sessionLoops.values()) {
      if (loop.agentId !== parentAgentId) continue;
      if (loop.enabled && (loop.status === 'running' || loop.status === 'waiting')) return true;
    }
    for (const [sessionId, cmds] of this.commandQueuesRef) {
      // §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영]은 다시 나가지 않는 기록이다. 세면 버블이 영영 active 다.
      if (!cmds.some(isPendingQueuedCommand)) continue;
      if (this.resolveCommandOwnerAgentId(sessionId) === parentAgentId) return true;
    }
    return false;
  }

  /** 모든 customCreated 에이전트에 대해 recomputeCustomAgentStatus 일괄 실행.
   *  재기동 직후 정합성 보정 + 주기적 sweep 용. 변화 발생 시 true. */
  recomputeAllCustomAgentStatuses(): boolean {
    let changed = false;
    for (const agent of this.agents.values()) {
      if (!agent.customCreated) continue;
      if (this.recomputeCustomAgentStatus(agent.id)) changed = true;
    }
    return changed;
  }

  /**
   * §4 — Notification 은 시각 신호만 준다. `awaiting_permission` 은 일시 상태라 completed 정리 경로를 타지 않고 다음 도구 훅에서 `touchAgent` 가 덮는다.
   * 입력 대기는 시각 상태로 두지 않는다.
   */
  setAgentNotificationStatus(
    sessionId: string,
    status: 'awaiting_permission',
  ): void {
    this.bumpMutationVersion();
    const agent = this.agents.get(sessionId);
    if (!agent) return;
    if (agent.status === 'completed' || agent.status === 'disappearing') return;
    agent.status = status;
    agent.lastActivity = Date.now();
  }

  // 압축 기록과 교대(§5.26) — projectGraph/compactionRecords.ts
  recordToolDuration(sessionId: string, tool: string, durationMs: number): void { this.compaction.recordToolDuration(sessionId, tool, durationMs); }
  recordCompact(sessionId: string): void { this.compaction.recordCompact(sessionId); }
  noteTeammates(sessionId: string, names: readonly string[]): void { this.compaction.noteTeammates(sessionId, names); }

  /** 세션 → 프로젝트 이름. 감사 원장과 **같은 순서**로 짚는다(두 벌이 되면 한쪽만 어긋난다). */
  projectNameForSession(sessionId: string, cwdHint?: string): string | null {
    const agent = this.agents.get(sessionId);
    const byAgent = agent ? this.getAgentProjectName(agent.id) : null;
    if (byAgent) return byAgent;
    const cwd = cwdHint ?? this.sessionCwds.get(sessionId) ?? '';
    return this.projects.get(normalize(cwd))?.name ?? null;
  }

  /** §5.26 (F) — 감시 한 줄의 프로젝트 원장. `sessionCwds`·`agents` 는 훅 세션 키라 세션 탭의 CLI UUID 로는 안 풀린다 — 소유 버블(`agentId`)로 되짚지 않으면 세션 탭 판정이 버려진다. */
  projectNameForWatch(w: CompactWatchState): string | null {
    const bySession = this.projectNameForSession(w.sessionId);
    if (bySession) return bySession;
    return w.agentId ? this.getAgentProjectName(w.agentId) : null;
  }

  // 압축 기록과 교대(§5.26) — projectGraph/compactionRecords.ts
  recordCompactMarker(...args: Parameters<CompactionRecords['recordCompactMarker']>): ReturnType<CompactionRecords['recordCompactMarker']> { return this.compaction.recordCompactMarker(...args); }
  mirrorCompactMarker(marker: CompactMarker): void { this.compaction.mirrorCompactMarker(marker); }
  notePostCompact(sessionId: string, now?: number): boolean { return this.compaction.notePostCompact(sessionId, now); }
  sweepResumeChecks(now?: number): boolean { return this.compaction.sweepResumeChecks(now); }
  armResumeCheck(sessionId: string, now?: number): boolean { return this.compaction.armResumeCheck(sessionId, now); }
  sweepCompactOutcomes(now?: number): boolean { return this.compaction.sweepCompactOutcomes(now); }
  takeCompactBriefing(sessionId: string, now?: number): CompactMarker | undefined { return this.compaction.takeCompactBriefing(sessionId, now); }
  peekCompactBriefing(sessionId: string): CompactMarker | undefined { return this.compaction.peekCompactBriefing(sessionId); }
  markCompactBriefed(projectName: string, markerId: string, now?: number): boolean { return this.compaction.markCompactBriefed(projectName, markerId, now); }
  peekLedgerBriefing(sessionId: string): CompactMarker | undefined { return this.compaction.peekLedgerBriefing(sessionId); }
  takeLedgerBriefing(sessionId: string, now?: number): CompactMarker | undefined { return this.compaction.takeLedgerBriefing(sessionId, now); }
  markLedgerBriefed(projectName: string, markerId: string, now?: number): boolean { return this.compaction.markLedgerBriefed(projectName, markerId, now); }
  latestCompactMarker(sessionId: string): CompactMarker | undefined { return this.compaction.latestCompactMarker(sessionId); }
  settleCompactOutcomeNow(sessionId: string, now?: number): CompactMarker | undefined { return this.compaction.settleCompactOutcomeNow(sessionId, now); }
  markRolloverBriefed(markerId: string, now?: number): boolean { return this.compaction.markRolloverBriefed(markerId, now); }
  readRolloverSummary(from: { markerId: string; transcriptPath?: string }): { text: string; endOffset: number } | undefined { return this.compaction.readRolloverSummary(from); }
  rolloverTailAfterSummary(from: { markerId: string; transcriptPath?: string }): 'clean' | 'dirty' { return this.compaction.rolloverTailAfterSummary(from); }
  rolloverSource(...args: Parameters<CompactionRecords['rolloverSource']>): ReturnType<CompactionRecords['rolloverSource']> { return this.compaction.rolloverSource(...args); }

  // 컨텍스트 보험(§5.26) — projectGraph/contextInsurance.ts
  locateTranscript(...args: Parameters<ContextInsurance['locateTranscript']>): ReturnType<ContextInsurance['locateTranscript']> { return this.insurance.locateTranscript(...args); }
  ledgerLineageForSession(...args: Parameters<ContextInsurance['ledgerLineageForSession']>): ReturnType<ContextInsurance['ledgerLineageForSession']> { return this.insurance.ledgerLineageForSession(...args); }
  recordLedgerEntry(input: SessionLedgerRecordInput, now?: number): SessionLedgerRecordResult { return this.insurance.recordLedgerEntry(input, now); }
  editSessionLedger(input: SessionLedgerEditInput): SessionLedgerRecordResult { return this.insurance.editSessionLedger(input); }
  getSessionLedger(...args: Parameters<ContextInsurance['getSessionLedger']>): ReturnType<ContextInsurance['getSessionLedger']> { return this.insurance.getSessionLedger(...args); }
  buildSessionLedgerBlock(...args: Parameters<ContextInsurance['buildSessionLedgerBlock']>): ReturnType<ContextInsurance['buildSessionLedgerBlock']> { return this.insurance.buildSessionLedgerBlock(...args); }
  restoreInsuranceFile(projectName: string, id: string): { ok: boolean; undoId?: string } { return this.insurance.restoreInsuranceFile(projectName, id); }
  getInsuranceLedger(projectName: string): ProjectInsuranceLedger | undefined { return this.insurance.getInsuranceLedger(projectName); }
  readInsuranceBlob(projectName: string, id: string): { preimage: FilePreimage; text: string | null } | null { return this.insurance.readInsuranceBlob(projectName, id); }
  applyInsuranceRetention(now?: number): Promise<boolean> { return this.insurance.applyInsuranceRetention(now); }
  getCompactWatch(now?: number, isPending?: (subAgentId: string) => boolean): CompactWatchState[] { return this.insurance.getCompactWatch(now, isPending); }
  markCompactSent(sessionId: string, at?: number): void { this.insurance.markCompactSent(sessionId, at); }
  freshResurrectSource(sessionId: string): FreshResurrectSource | null { return this.insurance.freshResurrectSource(sessionId); }
  refreshCompactWatch(now?: number, isPending?: (subAgentId: string) => boolean): boolean { return this.insurance.refreshCompactWatch(now, isPending); }

  // 압축 기록과 교대(§5.26) — projectGraph/compactionRecords.ts
  getCompactCounts(): Record<string, CompactCount> { return this.compaction.getCompactCounts(); }

  /** 에이전트 턴 종료 상태 직접 설정 — 정상은 `completed`, 실패(`StopFailure`)는 `error`(§2.4). 엣지도 idle 전환. */
  setAgentStatus(sessionId: string, status: 'completed' | 'error'): void {
    this.bumpMutationVersion();
    const agent = this.agents.get(sessionId);
    if (!agent) return;

    /*
     * §5.5 #17-11 — 커스텀 버블의 완료 판정은 `recomputeCustomAgentStatus` 하나가 한다. 훅 `Stop` 은 세션 탭 하나의 턴 종료인데 소유자 태그로 부모 버블로 와 닿는다 —
     * 여기서 completed 로 찍으면 형제 탭이 도는 중에 완료음이 울리고 집계 조건(큐·루프·백그라운드·권한 대기·실패)이 우회된다.
     * CMD 는 예외 — 서브가 0개라 자기 훅 스트림이 유일한 상태 주인이다(가로채면 영영 안 끝난다).
     */
    if (this.isAggregatedCustomAgent(agent)) {
      this.recomputeCustomAgentStatus(agent.id);
      return;
    }
    // 실패 뒤 활동 없이 온 정상 종료(`SessionEnd` 등)는 실패를 완료로 세탁하지 않는다 — 탭 도트(`markCmdSubActivity`)와 같은 규칙.
    if (status === 'completed' && agent.status === 'error') return;

    const wasActive = agent.status === 'active';
    agent.status = status;
    // error 는 저절로 흐려지지 않는다 — 확인 dismiss 나 다음 활동까지 남는다(§2.4, recompute 의 error 와 같다).
    agent.fadeStartedAt = status === 'completed' ? Date.now() : undefined;

    const activeIds = this.getActiveAgentIds(agent.id);
    this.removeAgentRefs(agent.id, activeIds, { wasActive });
    this.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.innerEdges.removeAgentRefs(agent.id, activeIds);

    if (status === 'completed') {
      const cwd = this.sessionCwds.get(sessionId);
      if (cwd) {
        agent.summary = readLastAssistantMessage(cwd, sessionId) ?? undefined;
      }
    }
  }

  /**
   * §3.6 — 도구 없이 일이 다시 돈다(새 프롬프트·대기 해제). 도구 이벤트의 `touchAgent` 자리를 채운다 — 없으면 텍스트만 답하는 턴은 완료 색, 답한 대기는 승인 대기 색에 머문다.
   * 커스텀(헤드리스) 버블은 집계가 주인이라 재계산만 한다. 버블을 새로 만들지 않는다.
   * @returns 상태가 바뀌었으면 true.
   */
  resumeAgentStatus(sessionId: string, from: 'any' | 'awaiting_permission'): boolean {
    const agent = this.agents.get(sessionId);
    if (!agent) return false;
    if (this.isAggregatedCustomAgent(agent)) return this.recomputeCustomAgentStatus(agent.id);
    if (agent.status === 'active') return false;
    if (from === 'awaiting_permission' && agent.status !== 'awaiting_permission') return false;
    this.bumpMutationVersion();
    agent.status = 'active';
    agent.fadeStartedAt = undefined;
    agent.lastActivity = Date.now();
    return true;
  }

  /** 상태를 sub 집계(`recomputeCustomAgentStatus`)가 정하는 커스텀 버블인가 — CMD 는 자기 훅이 주인이라 아니다. */
  private isAggregatedCustomAgent(agent: BubbleData): boolean {
    return agent.customCreated === true
      && this.agentConfigOverrides.get(agent.id)?.executionMode !== 'interactive-terminal';
  }

  /**
   * §5.3 — 인터럽트엔 Stop 훅이 안 온다(CLI 한계): active Hook 에이전트 중 JSONL 마지막 대화가 인터럽트·도구 거부 sentinel 인 세션을 찾는다.
   * 찾는 즉시 `onFound` 로 넘긴다(호출부 index.ts 가 markStop) — 모아서 돌려주면 다른 기록을 읽는 사이 다시 일을 시작한 세션까지 끝낸다. 커스텀/서브는 별도 축이라 뺀다.
   */
  async sweepInterruptedSessions(onFound: (sessionId: string) => void): Promise<void> {
    for (const [sessionId, agent] of [...this.agents]) {
      if (agent.status !== 'active' || agent.customCreated) continue;
      const cwd = this.sessionCwds.get(sessionId);
      const jsonlPath = cwd ? locateTranscript(cwd, sessionId) : null;
      if (!jsonlPath) continue;
      const seenAt = agent.lastActivity;
      if (!await isTranscriptInterrupted(jsonlPath)) continue;
      // 읽는 사이 새 활동이 왔으면 그 판정은 옛것이다 — 다음 회차가 다시 본다.
      if (this.agents.get(sessionId) !== agent || agent.status !== 'active' || agent.lastActivity !== seenAt) continue;
      onFound(sessionId);
    }
  }

  /** 요약을 못 찾은 기록의 그때 크기·시각(sessionId →) — 그대로면 답도 그대로다. */
  private readonly summaryTriedAt = new Map<string, string>();

  /**
   * completed 상태인데 summary가 없는 에이전트 → JSONL 재시도. 방송마다 불리므로 디스크는 사실판에게만 묻고(§9),
   * 기록이 달라졌을 때만 읽는다 — 달라지면 사실판이 다음 방송을 부른다.
   */
  private resolveMissingSummaries(): void {
    for (const [sessionId, agent] of this.agents) {
      if (agent.status !== 'completed' || agent.summary) continue;
      const cwd = this.sessionCwds.get(sessionId);
      const jsonlPath = cwd ? locateTranscript(cwd, sessionId) : null;
      const fact = jsonlPath ? this.fileFacts.get(jsonlPath, 0) : undefined;
      if (!jsonlPath || !fact) continue;
      const stamp = `${fact.size}:${fact.mtimeMs}`;
      if (this.summaryTriedAt.get(sessionId) === stamp) continue;
      agent.summary = readLastAssistantMessageByPath(jsonlPath) ?? undefined;
      if (agent.summary) {
        this.summaryTriedAt.delete(sessionId);
      } else {
        this.summaryTriedAt.set(sessionId, stamp);
        capMapSize(this.summaryTriedAt, SESSION_KEYED_MAP_MAX);
      }
    }
  }

  /** §7.11 — 살아 있는 dev server(`iframeAlive===true`)를 호스팅하는가. 서버는 명시 stop 전까지 살아 있으므로 세션이 끝나도 prune 에서 뺀다. */
  private agentHasLiveIframe(agent: BubbleData): boolean {
    return (agent.persistSatellites ?? []).some(
      (s) => s.bubbleType === 'iframe' && s.iframeAlive === true,
    );
  }

  /**
   * 비활성 에이전트 버블 제거(시작 시 1회 + 주기). `claude -p --session-id <id> "x"` 가 "already in use" 로 거부되면 활성, 1.5s 넘으면 API 호출 전에 kill → 비활성.
   * 이미 복원된 에이전트만 본다(session.json 전수 ❌).
   */
  async pruneStaleRestoredAgents(): Promise<string[]> {
    type Cand = { sessionId: string; cwd: string };
    const candidates: Cand[] = [];
    const cwdMissing: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.bubbleType !== 'agent') continue;
      if (agent.customCreated) continue;
      // dev server(iframe) 호스트는 prune 제외(§7.11).
      if (this.agentHasLiveIframe(agent)) continue;
      const cwd = this.sessionCwds.get(sessionId);
      if (!cwd) {
        cwdMissing.push(sessionId);
        this.removeAgent(sessionId);
        continue;
      }
      candidates.push({ sessionId, cwd });
    }
    logger.info(
      `[prune] begin: candidates=${candidates.length} cwdMissing=${cwdMissing.length} ` +
      `totalAgents=${this.agents.size} sessionCwdEntries=${this.sessionCwds.size}`,
    );
    if (cwdMissing.length > 0) {
      logger.info(`[prune] removed (no cwd): ${cwdMissing.map(s => s.slice(0,8)).join(',')}`);
    }
    if (candidates.length === 0) return [];

    // cwd별로 실행해야만 "already in use" 판정이 정확. 병렬 체크.
    const results = await Promise.all(
      candidates.map(async ({ sessionId, cwd }) => {
        const t0 = Date.now();
        const inUse = await isSessionInUse(sessionId, cwd);
        return { sessionId, inUse, durationMs: Date.now() - t0, timestamp: t0 };
      }),
    );
    // 디버그 필드 업데이트 (제거 여부 무관, 클라이언트가 debug mode로 확인)
    for (const r of results) {
      const agent = this.agents.get(r.sessionId);
      if (agent) {
        agent.lastLivenessCheck = {
          timestamp: r.timestamp,
          inUse: r.inUse,
          durationMs: r.durationMs,
        };
      }
    }
    const removed = results.filter((r) => !r.inUse).map((r) => r.sessionId);
    for (const id of removed) this.removeAgent(id);
    if (removed.length > 0) {
      logger.info(`Pruned ${removed.length} inactive agents (not in use by Claude Code)`);
    }
    return removed;
  }

  /**
   * sessionPids에 등록된 에이전트 중 Claude Code가 더 이상 점유하지 않는 세션 제거.
   * pruneStaleRestoredAgents와 동일 판정(isSessionInUse) 사용.
   */
  async checkAgentLiveness(): Promise<string[]> {
    if (this.sessionPids.size === 0) return [];
    type Cand = { sessionId: string; cwd: string };
    const cands: Cand[] = [];
    for (const sessionId of this.sessionPids.keys()) {
      // dev server(iframe) 호스트는 prune 제외(§7.11).
      const ag = this.agents.get(sessionId);
      if (ag && this.agentHasLiveIframe(ag)) continue;
      const cwd = this.sessionCwds.get(sessionId);
      if (!cwd) { this.removeAgent(sessionId); continue; }
      cands.push({ sessionId, cwd });
    }
    const results = await Promise.all(
      cands.map(async ({ sessionId, cwd }) => ({
        sessionId,
        inUse: await isSessionInUse(sessionId, cwd),
      })),
    );
    const dead = results.filter((r) => !r.inUse).map((r) => r.sessionId);
    for (const sessionId of dead) {
      this.removeAgent(sessionId);
      logger.info(`Agent not in use → removed (session: ${sessionId})`);
    }
    return dead;
  }

  /** 외부 호출용 래퍼 — sessionLifecycle이 dead 판정 시 호출 */
  removeAgentBySession(sessionId: string): boolean {
    this.bumpMutationVersion();
    const agent = this.agents.get(sessionId);
    if (!agent) { dbg('removeAgentBySession.miss', { sessionId }); return false; }
    // §3.2.1 (A 가드) — 커스텀 에이전트는 lifecycle onDead 로 절대 제거하지 않는다.
    //   getSessionIds() 가 이미 custom 을 제외하므로 정상 흐름에선 여기 도달하지 않지만,
    //   워커 세션이 우회 등록되는 등의 경로를 이중 안전망으로 명시 차단(작업 중 소실 사고 방지 + B 진단).
    if (agent.customCreated) {
      logger.warn(
        `removeAgentBySession BLOCKED (custom-agent guard): "${agent.label}" (session ${sessionId.slice(0, 8)}) — ` +
        `custom bubbles are never auto-removed by lifecycle.`,
      );
      return false;
    }
    // 포트가 살아 있는 iframe 위성만 보존 근거다(죽은 위성이 제거를 막지 않게).
    const hasLiveIframe = agent.persistSatellites?.some(
      (s) => s.bubbleType === 'iframe' && s.iframeAlive === true,
    );
    const cwd = this.sessionCwds.get(sessionId);
    const projectName = cwd ? this.projects.get(normalize(cwd))?.name : undefined;
    if (hasLiveIframe) {
      // §7.7 — poll 마다 불려 진입 때 1회만 로깅한다.
      if (!this.keepAliveLogged.has(sessionId)) {
        this.keepAliveLogged.add(sessionId);
        logger.info(`Keeping agent ${sessionId.slice(0, 8)} alive — has active iframe (dev server running)`);
        // dbg 도 같은 게이트 안 — 밖이면 보존 동안 2초마다 같은 줄이 쌓인다.
        dbg('removeAgentBySession.keep-iframe', { sessionId, label: agent.label, projectName, cwd });
      }
      agent.status = 'idle';
      return false;
    }
    // 보존 상태를 벗어나 실제 제거 경로 → 다음 보존 진입 시 다시 1회 로깅되도록 플래그 클리어.
    this.keepAliveLogged.delete(sessionId);
    dbg('removeAgentBySession.remove', { sessionId, label: agent.label, projectName, cwd, instanceRoot: this.root });
    // VSCode 를 다시 열면 복원하도록 스냅샷을 남기고 지운다.
    const pid = this.sessionPids.get(sessionId);
    if (cwd && pid !== undefined) {
      this.dormantAgents.set(sessionId, {
        agent,
        cwd,
        pid,
        removedAt: Date.now(),
      });
      logger.info(
        `Dormant snapshot: agent "${agent.label}" (session ${sessionId.slice(0, 8)}) ` +
        `parked for cwd ${cwd}`,
      );
    }
    this.removeAgent(sessionId);
    return true;
  }

  /** §5.7 #24 — SessionStart 의 cwd 에 잠든 dormant 에이전트를 되살린다. */
  restoreDormantForCwd(cwd: string): string[] {
    this.bumpMutationVersion();
    const target = normalize(cwd);
    const restored: string[] = [];
    for (const [sessionId, data] of [...this.dormantAgents]) {
      if (normalize(data.cwd) !== target) continue;
      // 핵심 맵 재삽입
      data.agent.lastActivity = Date.now();
      if (data.agent.status === 'active') data.agent.status = 'idle';
      this.agents.set(sessionId, data.agent);
      this.sessionCwds.set(sessionId, data.cwd);
      this.sessionPids.set(sessionId, data.pid);
      // persistSatellites 노드도 같이 살림 (있던 dev 서버 등 위성 시각화 보존)
      for (const sat of data.agent.persistSatellites ?? []) {
        if (!this.nodes.has(sat.path)) this.nodes.set(sat.path, sat);
      }
      // 프로젝트 등록 (root 일치 시 재등록 안전)
      const projectCwd = this.root ? this.root : data.cwd;
      this.registerProject(projectCwd);
      this.dormantAgents.delete(sessionId);
      restored.push(sessionId);
      logger.info(
        `Restored dormant agent "${data.agent.label}" (session ${sessionId.slice(0, 8)}) ` +
        `for cwd ${cwd}`,
      );
    }
    return restored;
  }

  /** 현재 추적 중인 실제 CLI/VSCode 세션 (sessionPids 기반) */
  listTrackedSessions(): Array<{ sessionId: string; pid: number; cwd: string }> {
    const result: Array<{ sessionId: string; pid: number; cwd: string }> = [];
    for (const [sessionId, pid] of this.sessionPids) {
      const cwd = this.sessionCwds.get(sessionId);
      if (cwd) result.push({ sessionId, pid, cwd });
    }
    return result;
  }

  /** §2.4 — preserve-pin 노드는 모든 삭제 경로에서 남긴다. 소멸 추적용으로 drop/kept 건수를 로깅한다. */
  private dropAgentSatellites(agent: BubbleData, reason: string): void {
    const sats = agent.persistSatellites ?? [];
    if (sats.length === 0) return;
    let dropped = 0;
    let kept = 0;
    for (const sat of sats) {
      if (sat.preservePinned === true) { kept++; continue; }
      this.nodes.delete(sat.path);
      this.existenceMissCount.delete(sat.path);
      dropped++;
    }
    if (dropped > 0 || kept > 0) {
      logger.debug(
        `Satellites dropped: ${dropped} kept(pinned): ${kept} ` +
        `(agent "${agent.label}", reason: ${reason})`,
      );
    }
  }

  /** 에이전트 버블 + 관련 상태/엣지 완전 제거 */
  private removeAgent(sessionId: string): void {
    const agent = this.agents.get(sessionId);
    if (!agent) return;
    const caller = new Error().stack?.split('\n').slice(2, 6).join(' | ');
    // §3.2.1 (A 가드) — 커스텀 에이전트는 명시 삭제(removeBubble) 외 자동 경로로 지우지 않는다. 여기 닿은 것 자체가 소실 사고의 진원이라 지우지 않고 호출 스택과 함께 경고만 남긴다.
    if (agent.customCreated) {
      logger.warn(
        `removeAgent BLOCKED (custom-agent guard): "${agent.label}" (session ${sessionId.slice(0, 8)}) — ` +
        `auto-removal of custom bubbles is forbidden (only explicit user delete). caller: ${caller}`,
      );
      return;
    }
    dbg('removeAgent', { sessionId, label: agent.label, instanceRoot: this.root, caller });

    // 엣지에서 이 에이전트 참조 제거
    this.mainEdges.removeByPredicate((e) => e.source === agent.id || e.target === agent.id);
    this.innerEdges.removeByPredicate((e) => e.source === agent.id || e.target === agent.id);

    // node→agent 역참조 제거
    for (const [, refs] of this.nodeAgentRefs) refs.delete(agent.id);
    this.agentTurnNodes.delete(agent.id);
    this.recentUse.forgetAgent(agent.id);
    this.promptTurnAgents.delete(agent.id);

    this.dropAgentSatellites(agent, `removeAgent session=${sessionId.slice(0, 8)}`);

    this.agents.delete(sessionId);
    this.sessionCwds.delete(sessionId);
    this.sessionPids.delete(sessionId);
    this.pendingTitles.delete(sessionId);
    this.history.dropBashHistory(sessionId);
    this.servers.runningServers.delete(sessionId);
    this.dropSharedCommandState(sessionId);
    this.migration.agentWorktreeReadCounts.delete(sessionId);
    // 메모리 누수 방지 — 에이전트 영구 제거 시 per-agent Map/Set 정리(좀비 카드 누적 차단)
    this.agentConfigOverrides.delete(agent.id);
    this.detectedAgentModels.delete(agent.id);
    this.cards.agentReports.delete(agent.id);
    this.links.agentLinkRecords.delete(agent.id);
    // §5.5 #17-36 — 메인 탭 메모도 이 에이전트의 소지품이다(세션 메모는 sub 객체와 함께 사라진다).
    this.cards.agentMemos.delete(agent.id);
    this.cards.agentQuestions.delete(agent.id);
    this.cards.agentReviews.delete(agent.id);
    this.cards.agentLists.delete(agent.id);
    this.cards.agentFeedbacks.delete(agent.id);
    this.deleteSessionLoopsForAgent(agent.id);
    this.deleteSessionGoalsForAgent(agent.id);
    this.manuallyConfigured.delete(agent.id);
    this.observedTools.delete(sessionId);
  }

  /** thresholdMs 동안 활동이 없는 active/completed 에이전트를 idle 로. 활동 = max(agent.lastActivity, sub.lastActivityAt, 명령·큐 시각). 수동 dismiss·좀비 제거와 별개 축. */
  sweepIdleAgents(thresholdMs: number): string[] {
    const now = Date.now();
    const expired: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.status !== 'active' && agent.status !== 'completed') continue;
      // §5.3 #12-1 — 권한 대기 중이면 제외(붙잡힌 활성).
      if (this.permissionWaitingAgents.has(agent.id)) continue;
      // §5.3 #12-1 — 백그라운드 서브에이전트가 도는 중이면 제외.
      if (subAgentManager.hasPendingSubagentTasks(agent.id)) continue;
      let last = agent.lastActivity ?? 0;
      const subs = subAgentManager.getAllSubs(agent.id);
      let hasRunningSub = false;
      for (const s of subs) {
        if (subAgentManager.isSubRunning(s.id)) hasRunningSub = true;
        if (s.lastActivityAt > last) last = s.lastActivityAt;
      }
      // 거짓-완료 방지 — 실행 중인 sub 가 하나라도 있으면 부모는 idle sweep 후보에서 제외.
      // lastActivityAt staleness(긴 단일 도구 호출 등) 로 살아있는 부모를 만료시키지 않는다.
      if (hasRunningSub) continue;
      const completed = this.completedCommandArchiveRef.get(sessionId);
      if (completed) {
        for (const c of completed) {
          if (c.timestamp > last) last = c.timestamp;
        }
      }
      const queue = this.commandQueuesRef.get(sessionId);
      if (queue) {
        for (const c of queue) {
          if (c.timestamp > last) last = c.timestamp;
        }
      }
      if (last === 0) continue; // 활동 기록 없음 — 판정 보류
      if (now - last > thresholdMs) {
        expired.push(sessionId);
      }
    }
    for (const sessionId of expired) {
      this.markAgentIdle(sessionId);
    }
    return expired;
  }

  /**
   * completed 상태인 에이전트 중 fadeStartedAt + AGENT_FADE_DURATION 경과 시 자동 idle 전환.
   * 변환된 세션 ID 목록 반환.
   */
  expireCompletedAgents(): string[] {
    const now = Date.now();
    const expired: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.status !== 'completed') continue;
      // §5.3 #12-1 — 권한 대기 중이면 보류.
      if (this.permissionWaitingAgents.has(agent.id)) continue;
      // §5.3 #12-1 — 백그라운드 서브에이전트가 도는 중이면 보류.
      if (subAgentManager.hasPendingSubagentTasks(agent.id)) continue;
      if (!agent.fadeStartedAt) continue;
      if (now - agent.fadeStartedAt >= AGENT_FADE_DURATION) {
        expired.push(sessionId);
      }
    }
    for (const sessionId of expired) {
      this.markAgentIdle(sessionId);
    }
    return expired;
  }

  // ─── Ghost 버블 시스템 ───

  // ─── 범용 소멸 (disappearing) ───

  /** durationSec 초 뒤 서버가 실제로 지운다(모든 버블 타입). */
  setDisappear(nodeId: string, durationSec: number): void {
    for (const node of this.nodes.values()) {
      if (node.id === nodeId) {
        if (node.preservePinned) {
          logger.info(`Disappear skipped: "${node.label}" is preserve-pinned`);
          return;
        }
        const now = Date.now();
        node.status = 'disappearing';
        node.disappearStartedAt = now;
        node.disappearAt = now + durationSec * 1000;
        logger.info(`Disappearing: "${node.label}" in ${durationSec}s`);
        return;
      }
    }
    // 에이전트도 대상
    for (const agent of this.agents.values()) {
      if (agent.id === nodeId) {
        if (agent.preservePinned) {
          logger.info(`Disappear skipped: agent "${agent.label}" is preserve-pinned`);
          return;
        }
        const now = Date.now();
        agent.status = 'disappearing';
        agent.disappearStartedAt = now;
        agent.disappearAt = now + durationSec * 1000;
        logger.info(`Disappearing: agent "${agent.label}" in ${durationSec}s`);
        return;
      }
    }
  }

  /** §2.4 preserve-pin 토글. 켤 때 disappearing 이면 idle 로 되돌리고 ghost 는 `ghostInfo.pinned` 도 맞춘다. 반환: 토글 후 값, 대상 없음=null. */
  togglePreservePinned(nodeId: string): boolean | null {
    const apply = (target: BubbleData): boolean => {
      const next = !target.preservePinned;
      target.preservePinned = next;
      if (next) {
        if (target.status === 'disappearing') {
          target.status = 'idle';
          target.disappearStartedAt = undefined;
          target.disappearAt = undefined;
        }
        if (target.ghostInfo) target.ghostInfo.pinned = true;
        logger.info(`Preserve-pin ON: "${target.label}"`);
      } else {
        logger.info(`Preserve-pin OFF: "${target.label}"`);
      }
      // §2.1 (B) — 외부 폴더 핀은 예산 밖 상시 최상위라 지금 트리를 다시 세운다 — 다음 외부 파일까지 미루면 핀이 안 먹은 것으로 보인다(풀 때도 같다).
      if (target.bubbleType === 'external_folder') {
        this.bumpMutationVersion();
        this.external.rebuildExternalFolderTree();
      }
      return next;
    };
    for (const node of this.nodes.values()) {
      if (node.id === nodeId) return apply(node);
    }
    for (const agent of this.agents.values()) {
      if (agent.id === nodeId) return apply(agent);
    }
    // §7.11 — 위성도 대상. 고정한 iframe 위성은 grace 자동 제거에서 빠진다(죽은 dev server 보존).
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      for (const sat of agent.persistSatellites) {
        if (sat.id === nodeId) return apply(sat);
      }
    }
    return null;
  }

  /**
   * disappearing 상태 + disappearAt 경과한 버블을 실제 삭제.
   * 반환: 제거된 건수.
   */
  pruneDisappearing(): number {
    this.bumpMutationVersion();
    const now = Date.now();
    const toRemove: string[] = [];

    for (const [nodePath, node] of this.nodes) {
      if (node.status !== 'disappearing' || !node.disappearAt) continue;
      if (node.preservePinned) continue;
      if (now >= node.disappearAt) {
        toRemove.push(nodePath);
      }
    }

    for (const nodePath of toRemove) {
      const node = this.nodes.get(nodePath);
      if (node) {
        this.removeBubble(node.id);
        logger.debug(`Disappeared: "${node.label}"`);
      }
    }

    // 에이전트도 확인
    const agentIds: string[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (agent.status !== 'disappearing' || !agent.disappearAt) continue;
      if (agent.preservePinned) continue;
      if (now >= agent.disappearAt) {
        agentIds.push(sessionId);
      }
    }
    for (const sessionId of agentIds) {
      const agent = this.agents.get(sessionId);
      if (agent) {
        this.removeBubble(agent.id);
        logger.debug(`Disappeared: agent "${agent.label}"`);
      }
    }

    return toRemove.length + agentIds.length;
  }

  /** 소멸 중단/재개 토글(중단 = idle, 재개 = disappearing + 타이머 리셋). 반환: true=중단, false=재개, null=대상 없음. */
  toggleDisappearPause(nodeId: string, durationSec: number): boolean | null {
    for (const node of this.nodes.values()) {
      if (node.id !== nodeId) continue;

      if (node.status === 'disappearing') {
        // 소멸 중단
        node.status = 'idle';
        node.disappearStartedAt = undefined;
        node.disappearAt = undefined;
        // ghost pinned 동기화
        if (node.ghostInfo) node.ghostInfo.pinned = true;
        logger.info(`Disappear paused: "${node.label}"`);
        return true;
      } else {
        // 소멸 재개
        const now = Date.now();
        node.status = 'disappearing';
        node.disappearStartedAt = now;
        node.disappearAt = now + durationSec * 1000;
        if (node.ghostInfo) node.ghostInfo.pinned = false;
        logger.info(`Disappear resumed: "${node.label}" in ${durationSec}s`);
        return false;
      }
    }
    return null;
  }

  // ─── Ghost 버블 ───

  /**
   * 파일/폴더/worktree 노드를 ghost로 전환 + disappearing 설정.
   * 위성/독립 위치 유지. 에이전트/루트/bash/이미 ghost인 노드는 건너뜀.
   */
  private convertToGhost(nodePath: string, changeType: GhostChangeType, toPath?: string): void {
    const node = this.nodes.get(nodePath);
    if (!node) return;
    if (node.bubbleType === 'agent' || node.bubbleType === 'root' ||
        node.bubbleType === 'bash' || node.bubbleType === 'ghost') return;

    // ghost로 넘어가면 이후 checkFileExistence 가 스킵하므로 누적 miss 정리
    this.existenceMissCount.delete(nodePath);

    const now = Date.now();
    // §2.4 preserve-pin: ghost 로는 바꾸되 자동 fade 는 막는다.
    const preserved = node.preservePinned === true;
    const ghostInfo: GhostInfo = {
      changeType,
      originalBubbleType: node.bubbleType,
      fromPath: nodePath,
      toPath,
      ghostedAt: now,
      pinned: preserved,
    };

    node.bubbleType = 'ghost';
    this.previews.previewSessionMemo = null;
    node.ghostInfo = ghostInfo;
    node.pinned = false;
    if (preserved) {
      node.status = 'idle';
      node.disappearStartedAt = undefined;
      node.disappearAt = undefined;
    } else {
      node.status = 'disappearing';
      node.disappearStartedAt = now;
      node.disappearAt = now + GHOST_FADE_DURATION;
    }

    logger.info(`Ghost: "${node.label}" (${changeType}${toPath ? ` → ${toPath}` : ''})${preserved ? ' [preserved]' : ''}`);
  }

  /**
   * 모든 파일/폴더 노드의 디스크 경로를 검증.
   * 사라진 경로 → ghost + disappearing 전환. 반환: ghost로 전환된 건수.
   * §9 「일하는 동안의 메인 스레드」 — 확인은 libuv 스레드에서 한다. 동기 `existsSync` 로 되돌리지 마라 — 노드 1,500개면
   *   Bash 가 돌 때마다 ~280ms 메인 스레드를 잡아 창 끌기가 끊긴다(2026-10-29 실측). 기다리는 사이 바뀐 노드는 건너뛴다.
   */
  async checkFileExistence(): Promise<number> {
    const targets: Array<{ nodePath: string; node: BubbleData; absPath: string }> = [];
    for (const [nodePath, node] of this.nodes) {
      // §5.23 — `domain` 은 디스크에 없다. 넣으면 매 스윕마다 miss 가 누적돼
      // 살아 있는 버블이 Ghost 로 돌아간다.
      if (node.bubbleType === 'ghost' || node.bubbleType === 'agent' ||
          node.bubbleType === 'root' || node.bubbleType === 'bash' ||
          node.bubbleType === 'domain') continue;
      // `__special__` 가상 버블만 스킵. `__ext__` 외부 노드는 resolveAbsolutePath 가 실경로로 변환하므로 통과시킨다.
      if (nodePath.startsWith('__special__')) continue;

      const absPath = this.resolveAbsolutePath(nodePath);
      if (!absPath) continue;
      targets.push({ nodePath, node, absPath });
    }
    const missingByTarget = await probeMissingPaths(targets.map(({ node, absPath }) => ({
      absPath,
      // worktree 는 폴더 존재가 아니라 살아 있는 git 워크트리인지로 본다 — `git worktree remove` 뒤 잔여 폴더만 남으면 버블이 영영 남는다.
      worktree: node.bubbleType === 'worktree',
    })));

    this.bumpMutationVersion();
    let converted = 0;
    for (let i = 0; i < targets.length; i++) {
      const { nodePath, node } = targets[i]!;
      const missing = missingByTarget[i];
      // 접근 불가 시 무시 (miss 카운트도 건드리지 않음 — 권한 일시 오류로 소멸 금지)
      if (missing === undefined) continue;
      if (this.nodes.get(nodePath) !== node || node.bubbleType === 'ghost') continue;
      if (missing) {
        // 디바운스: 연속 miss가 임계에 도달해야 진짜 삭제로 판정.
        // 에디터 atomic-save(temp+rename)·git·빌드툴이 파일을 찰나 치우는 동안의
        // 단발 miss로 실재 파일이 ghost→소멸되던 버그 방지.
        const misses = (this.existenceMissCount.get(nodePath) ?? 0) + 1;
        if (misses >= FILE_EXISTENCE_MISS_THRESHOLD) {
          this.existenceMissCount.delete(nodePath);
          this.convertToGhost(nodePath, 'deleted');
          converted++;
        } else {
          this.existenceMissCount.set(nodePath, misses);
        }
      } else {
        // 다시 존재하면 누적 miss 리셋 (transient 복구)
        this.existenceMissCount.delete(nodePath);
      }
    }
    return converted;
  }

  /**
   * 새 노드 생성 시 같은 디렉토리의 최근 ghost에서 데이터 이관 시도.
   * rename 감지: 같은 부모 디렉토리 + ghost 생성 30초 이내 → rename으로 추정.
   * 이관 대상: fileEdits, nodeAgentRefs, activity 수.
   */
  private tryMigrateFromGhost(newNodePath: string): void {
    const newParent = newNodePath.includes('/')
      ? newNodePath.substring(0, newNodePath.lastIndexOf('/'))
      : '';
    const now = Date.now();
    /** rename 감지 허용 시간 (ms) */
    const RENAME_WINDOW = 30_000;

    let bestGhost: { path: string; node: BubbleData } | null = null;
    let bestAge = Infinity;

    for (const [nodePath, node] of this.nodes) {
      if (node.bubbleType !== 'ghost' || !node.ghostInfo) continue;
      if (node.ghostInfo.changeType !== 'deleted') continue; // 이미 renamed인 건 스킵

      const ghostParent = nodePath.includes('/')
        ? nodePath.substring(0, nodePath.lastIndexOf('/'))
        : '';
      if (ghostParent !== newParent) continue;

      const age = now - node.ghostInfo.ghostedAt;
      if (age > RENAME_WINDOW) continue;

      // 같은 디렉토리에서 가장 최근 ghost 선택
      if (age < bestAge) {
        bestAge = age;
        bestGhost = { path: nodePath, node };
      }
    }

    if (!bestGhost || !bestGhost.node.ghostInfo) return;

    // rename으로 전환
    bestGhost.node.ghostInfo.changeType = 'renamed';
    bestGhost.node.ghostInfo.toPath = newNodePath;

    // fileEdits 이관 (ghost 경로 → 새 경로)
    const oldEdits = this.fileHistory.fileEdits.get(bestGhost.path);
    if (oldEdits && oldEdits.length > 0) {
      const newEdits = this.fileHistory.fileEdits.get(newNodePath) ?? [];
      this.fileHistory.fileEdits.set(newNodePath, [...newEdits, ...oldEdits]);
    }

    // nodeAgentRefs 이관
    const oldRefs = this.nodeAgentRefs.get(bestGhost.path);
    if (oldRefs && oldRefs.size > 0) {
      let newRefs = this.nodeAgentRefs.get(newNodePath);
      if (!newRefs) {
        newRefs = new Set();
        this.nodeAgentRefs.set(newNodePath, newRefs);
      }
      for (const ref of oldRefs) newRefs.add(ref);
    }
    // §5.1 #2-1 (B) — 이번 턴 장부도 같은 이관(옛 이름으로 턴에 쓴 파일은 새 이름으로도 그 턴의 것이다).
    for (const turn of this.agentTurnNodes.values()) {
      if (turn.has(bestGhost.path)) turn.add(newNodePath);
    }

    // activity 이관
    const newNode = this.nodes.get(newNodePath);
    if (newNode) {
      newNode.activity += bestGhost.node.activity;
      if (isPreviewBundleFile(newNodePath) && bestGhost.node.previewSessions) {
        newNode.previewSessions = { ...bestGhost.node.previewSessions, ...newNode.previewSessions };
        this.previews.previewSessionMemo = null;
      }
    }

    logger.info(`Ghost rename detected: "${bestGhost.node.label}" → "${newNodePath}"`);
  }

  /** 비활성화: idle 버블 자동 삭제 없음 */
  pruneExpired(): number {
    return 0;
  }

  /** 노드 키 → 절대 경로 변환 (가상 버블은 null, 경로 탈출 시 null) */
  resolveAbsolutePath(key: string): string | null {
    if (key.startsWith('__special__')) return null;
    // §5.23 — 도메인 버블은 디스크에 없다. 여기서 막지 않으면 `<root>/__web__github.com` 이라는
    // 없는 경로가 나와 "탐색기에서 열기"가 엉뚱한 자리를 가리킨다.
    if (key.startsWith(WEB_KEY_MARK)) return null;
    if (key.startsWith('__ext__')) return key.substring(7);
    // 워크트리 네임스페이스 키 `wt<hash36>__...` 처리
    //  - `wt<hash>____ext__<absPath>` (외부 폴더/파일) → absPath 그대로 반환
    //  - `wt<hash>__<relativePath>` (워크트리 내부 파일/폴더) → worktree cwd 하위 경로로 해석
    if (/^wt[0-9a-z]+__/.test(key)) {
      const sep = key.indexOf('__');
      const rest = key.substring(sep + 2);
      // 외부 폴더/파일: rest 가 `__ext__` 로 시작한다(§2.1 키 `wt<hash>____ext__<absPath>[/<name>]`).
      if (rest.startsWith('__ext__')) {
        return rest.substring(7);
      }
      const hashPart = key.substring(2, sep);
      // hash 매칭하는 worktree 찾기
      for (const info of this.projects.values()) {
        if (!info.parentProjectPath) continue;
        let wtHash = this.worktreeHashes.get(info.path);
        if (wtHash === undefined) {
          wtHash = hashString(normalize(info.path)).toString(36);
          this.worktreeHashes.set(info.path, wtHash);
        }
        if (wtHash === hashPart) return this.resolveWithin(key, rest, info.path, undefined);
      }
      return null;
    }
    if (isRootKey(key)) {
      const projName = projectNameFromRootKey(key);
      if (projName) {
        // 이름이 박힌 루트 키(`__root__:<프로젝트>`)는 그 프로젝트의 인스턴스만 답한다 — 자기 root 로 물러서면 Manager 의 "첫 non-null" 루프가 남의 파일 트리를 돌려준다(체크하면 404).
        return this.getProjectByName(projName)?.path ?? null;
      }
      // 이름 없는 레거시 루트 키(`__root__`)만 자기 루트로 해석한다.
      return this.root ?? null;
    }
    if (path.isAbsolute(key)) return key;
    // 노드별 프로젝트 이름 → ProjectInfo.path로 루트 해석
    const projectName = this.nodeProjectNames.get(key);
    const root = projectName ? (this.getProjectByName(projectName)?.path ?? this.root) : this.root;
    if (!root) return null;
    return this.resolveWithin(key, key, root, projectName);
  }

  /**
   * §9 — `getSnapshot()` 의 가장 뜨거운 자리(실측 2,467 노드에 스냅샷당 3.5ms)라 기억한다.
   * ⚠ 무효화 장부를 두지 마라(갱신 지점이 20곳 넘어 하나만 빠져도 옛 경로가 남는다) — 그때의 `root`·프로젝트 이름을 함께 넣고 쓸 때마다 대조한다.
   */
  private resolveWithin(key: string, relative: string, root: string, projectName: string | undefined): string | null {
    const cached = this.absPathCache.get(key);
    if (cached !== undefined && cached.root === root && cached.projectName === projectName) {
      return cached.value;
    }
    // path traversal 방지: root 내부 경로만 허용
    const value = validatePathWithinRoot(relative, root);
    if (this.absPathCache.size >= ProjectGraph.ABS_PATH_CACHE_MAX) this.absPathCache.clear();
    this.absPathCache.set(key, { root, projectName, value });
    return value;
  }

  /** 비활성화: 디스크 삭제된 파일 버블 자동 제거 안 함 (수동 삭제만 허용) */
  pruneDeletedFiles(): string[] {
    return [];
  }

  // ─── 폴더 파일 트리 ───

  /** 무시할 디렉토리 이름 */
  private static readonly IGNORED_DIRS: ReadonlySet<string> = new Set([
    'node_modules', '.git', '.next', 'dist', 'build', '.cache', '.turbo',
    'coverage', '.svelte-kit', '__pycache__', '.venv', 'save',
  ]);

  /**
   * §7.5 — 한 겹·한 페이지만 읽는다. 통째 재귀 ❌ — 외부 폴더(사용자 홈)면 61만 항목을 동기로 훑어 창이 선다.
   * @param nodePath 폴더 노드 키(`__root__:<프로젝트>` · 프로젝트 상대경로 · `__ext__<절대경로>`).
   * @param opts.subPath 폴더 아래로 펼친 상대경로. 비면 폴더 자신의 겹.
   * @param opts.cursor 이전 응답의 `nextCursor`. 없으면 첫 장.
   * @param opts.limit 최대 개수(`FOLDER_FILES_PAGE_MAX` 로 클램프).
   */
  listFolderFilePage(
    nodePath: string,
    opts: { subPath?: string | null; cursor?: string | null; limit?: number } = {},
  ): FolderFilePage | null {
    const absPath = this.resolveAbsolutePath(nodePath);
    if (!absPath) return null;

    // 하위 겹은 노드 폴더 안으로만. 이 창구는 루트 가드를 안 쓰므로(외부 폴더가 전제) `validatePathWithinRoot` 로 이탈을 막는다(pathKey 의 OS별 대소문자 규칙이 거기 있다).
    const sub = (opts.subPath ?? '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
    const targetAbs = sub ? validatePathWithinRoot(sub, absPath) : absPath;
    if (!targetAbs) return null;

    try {
      if (!fs.existsSync(targetAbs) || !fs.statSync(targetAbs).isDirectory()) return null;
    } catch { return null; }

    // 이 폴더에 등록된 위성 파일 경로 Set — 위성은 **폴더 노드**에 달리므로 하위 겹도 같은 집합을 본다.
    const satSet = this.satelliteMap.get(nodePath) ?? new Set<string>();

    // root 키는 relDir을 빈 문자열로 시작 (파일 경로가 'packages/...' 형태가 되도록)
    const baseRel = isRootKey(nodePath) ? '' : nodePath;
    const relDir = sub ? foldCase(baseRel ? `${baseRel}/${sub}` : sub) : baseRel;

    const level = this.readDirLevel(targetAbs, relDir, satSet);
    const limit = Math.max(1, Math.min(opts.limit ?? FOLDER_FILES_PAGE_SIZE, FOLDER_FILES_PAGE_MAX));
    const parsed = Number.parseInt(opts.cursor ?? '0', 10);
    const start = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
    const entries = level.slice(start, start + limit);
    const end = start + entries.length;
    return { entries, nextCursor: end < level.length ? String(end) : null, total: level.length };
  }

  /** 한 겹만 읽는다. ⚠ 재귀를 넣지 마라 — 사용자 홈 외부 폴더면 30초로도 못 읽는 61만 항목이다(§7.5). 하위는 `subPath` 로 다시 부른다. */
  private readDirLevel(absDir: string, relDir: string, satSet: Set<string>): FolderFileEntry[] {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true });
    } catch { return []; }

    const result: FolderFileEntry[] = [];
    for (const entry of entries) {
      const isDirectory = entry.isDirectory();
      if (entry.name.startsWith('.') && isDirectory) continue;
      if (isDirectory && ProjectGraph.IGNORED_DIRS.has(entry.name)) continue;

      // `normalize()` 가 만든 노드 키와 맞물리도록 같은 규칙으로 접는다(linux 는 접지 않는다).
      const relPath = foldCase(relDir ? `${relDir}/${entry.name}` : entry.name);
      result.push({
        name: entry.name,
        relativePath: relPath,
        isDirectory,
        isSatellite: satSet.has(relPath),
      });
    }

    // 디렉토리 먼저, 파일 나중 (각각 알파벳 순)
    result.sort((a, b) => {
      if (a.isDirectory !== b.isDirectory) return a.isDirectory ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
    return result;
  }

  /** 위성 토글 — show: true면 위성 등록, false면 제거. 파일/폴더 모두 지원 */
  toggleSatellite(folderPath: string, filePath: string, show: boolean): boolean {
    // 내부 경로는 toRelative/normalize 와 같은 규칙으로 접는다(linux 는 접지 않는다).
    const normFolder = isRootKey(folderPath) ? folderPath : foldCase(folderPath);
    const normFile = foldCase(filePath);
    // 폴더의 프로젝트 정보로 파일 경로 해석 (다중 프로젝트 대응)
    const folderProjectName = this.nodeProjectNames.get(normFolder);
    const projectRoot = folderProjectName
      ? (this.getProjectByName(folderProjectName)?.path ?? this.root)
      : this.root;
    const absFile = projectRoot ? validatePathWithinRoot(normFile, projectRoot) : this.resolveAbsolutePath(normFile);
    if (!absFile || !fs.existsSync(absFile)) {
      logger.warn(`toggleSatellite failed: folder=${normFolder} file=${normFile} root=${projectRoot ?? 'null'} abs=${absFile ?? 'null'}`);
      return false;
    }
    folderPath = normFolder;
    filePath = normFile;
    // 파일에도 프로젝트 이름 기록 (향후 resolveAbsolutePath에서 활용)
    if (folderProjectName) this.nodeProjectNames.set(normFile, folderProjectName);

    const isDir = fs.statSync(absFile).isDirectory();

    if (show) {
      // 노드가 없으면 생성 (위성 전용 — children/topLevel에는 등록하지 않음)
      const bubbleType: BubbleType = isDir ? 'internal_folder' : 'file';
      // 수동 토글로 꺼낸 노드는 에이전트 툴 활동이 아니므로 idle pre-state로 교정
      // (upsertNode는 툴 이벤트 전용이라 무조건 status='active'를 박음 — toggleRootChild와 동일 교정)
      const manualNodes: BubbleData[] = [];
      manualNodes.push(this.upsertNode(filePath, bubbleType, 'manual', !isDir));

      // 계층 생성: folderPath ~ filePath 사이의 중간 폴더 노드 + parent-child 등록
      const fileSegments = filePath.split('/');
      const folderDepth = isRootKey(folderPath)
        ? 0
        : folderPath.split('/').length;

      // 중간 폴더들 (folderPath 바로 아래 ~ 파일 직전)
      for (let i = folderDepth; i < fileSegments.length - 1; i++) {
        const intermediatePath = fileSegments.slice(0, i + 1).join('/');
        const parentPath: string = i === 0
          ? (isRootKey(folderPath) ? folderPath : fileSegments[0] ?? folderPath)
          : fileSegments.slice(0, i).join('/');
        manualNodes.push(this.upsertNode(intermediatePath, 'internal_folder', 'manual', false));
        if (folderProjectName) this.nodeProjectNames.set(intermediatePath, folderProjectName);
        // folderDepth === 0 이면 최상위이므로 topLevelPaths에 추가
        if (i === 0 && isRootKey(folderPath)) {
          this.topLevelPaths.add(intermediatePath);
        }
        if (i > folderDepth || (i === folderDepth && !isRootKey(folderPath))) {
          this.registerChild(parentPath, intermediatePath);
        } else if (i === 0 && isRootKey(folderPath)) {
          // root key의 직접 자식은 registerChild 불필요 (topLevelPaths로 관리)
        }
      }

      // 파일을 직접 부모에 등록
      const fileParent = fileSegments.length > 1
        ? fileSegments.slice(0, -1).join('/')
        : folderPath;
      if (fileSegments.length > 1) {
        this.registerChild(fileParent, filePath);
      } else if (isRootKey(folderPath)) {
        // 단일 세그먼트 파일은 topLevelPaths에 추가
        this.topLevelPaths.add(filePath);
      }

      // 위성 등록 — folderPath + 모든 중간 폴더에 등록 (각 계층에서 자식 폴더에 위성이 붙도록)
      const satFolders: string[] = [folderPath];
      for (let i = folderDepth; i < fileSegments.length - 1; i++) {
        satFolders.push(fileSegments.slice(0, i + 1).join('/'));
      }
      for (const sf of satFolders) {
        let set = this.satelliteMap.get(sf);
        if (!set) { set = new Set(); this.satelliteMap.set(sf, set); }
        set.add(filePath);
      }
      // 이전 코드 호환: childrenMap에 잘못 등록된 항목 정리
      const kids = this.childrenMap.get(folderPath);
      if (kids) kids.delete(filePath);

      // 수동 토글 노드 idle 교정 — 라이브 툴 이벤트가 도착하면 upsertNode가 다시 active로 올림
      for (const n of manualNodes) {
        n.status = 'idle';
        n.activity = 0;
      }
    } else {
      // 위성에서만 제거 (노드는 유지)
      for (const [, set] of this.satelliteMap) {
        set.delete(filePath);
      }
      // 사용자가 체크 해제 → 해당 파일에 연결된 엣지 제거(고아 라인 방지)
      const target = this.nodes.get(filePath);
      if (target) {
        this.mainEdges.removeByPredicate((e) => e.source === target.id || e.target === target.id);
        this.innerEdges.removeByPredicate((e) => e.source === target.id || e.target === target.id);
      }
    }

    return true;
  }

  /** 루트 패널에서 파일/폴더를 독립 버블로 캔버스에 추가/제거 */
  toggleRootChild(projectName: string, filePath: string, show: boolean): boolean {
    const proj = this.getProjectByName(projectName);
    if (!proj) return false;
    const normFile = foldCase(filePath);
    // 경로 탈출(`..`) 차단 — 루트 밖을 가리키면 여기서 끝낸다(toggleSatellite 와 같은 규칙).
    const absPath = validatePathWithinRoot(normFile, proj.path);
    if (!absPath) return false;

    if (show) {
      // 켤 때만 디스크에 있어야 한다. **끄기는 디스크와 무관하다** — 파일이 지워진 뒤에도
      // 버블은 캔버스에 남으므로, 존재를 요구하면 그 버블을 영영 체크 해제할 수 없다.
      if (!fs.existsSync(absPath)) return false;
      const isDir = fs.statSync(absPath).isDirectory();
      const bubbleType: BubbleType = isDir ? 'internal_folder' : 'file';
      const node = this.upsertNode(normFile, bubbleType, 'manual', !isDir);
      node.status = 'idle';
      node.pinned = true;
      this.topLevelPaths.add(normFile);
      this.nodeProjectNames.set(normFile, projectName);
    } else {
      const node = this.nodes.get(normFile);
      if (node) {
        node.pinned = false;
        // 사용자가 체크 해제 → 해당 노드에 연결된 엣지 제거(고아 라인 방지)
        this.mainEdges.removeByPredicate((e) => e.source === node.id || e.target === node.id);
        this.innerEdges.removeByPredicate((e) => e.source === node.id || e.target === node.id);
      }
      this.topLevelPaths.delete(normFile);
    }

    return true;
  }

  /** 폴더 내부 Root에서 자식 버블 추가/제거 */
  toggleFolderChild(parentPath: string, filePath: string, show: boolean): boolean {
    const parentNode = this.nodes.get(parentPath);
    if (!parentNode) return false;
    // filePath is already a full relative path from listFolderFiles (e.g., "packages/client/src/utils")
    const childKey = foldCase(filePath);
    const absChild = this.resolveAbsolutePath(childKey);
    if (!absChild) return false;

    if (show) {
      // 켤 때만 디스크에 있어야 한다(끄기는 디스크와 무관 — toggleRootChild 와 같은 규칙).
      if (!fs.existsSync(absChild)) return false;
      const isDir = fs.statSync(absChild).isDirectory();
      const bubbleType: BubbleType = isDir ? 'internal_folder' : 'file';
      const node = this.upsertNode(childKey, bubbleType, 'manual', !isDir);
      node.status = 'idle';
      node.pinned = true;
      // 부모의 프로젝트 소속을 물려준다 — 캔버스 필터가 "소속 모르면 숨긴다" 라서
      // 이걸 빠뜨리면 체크는 됐는데 버블이 안 뜬다(toggleRootChild 와 같은 교정).
      const parentProjectName = this.nodeProjectNames.get(parentPath) ?? this.getPrimaryProject()?.name;
      if (parentProjectName) this.nodeProjectNames.set(childKey, parentProjectName);
      this.registerChild(parentPath, childKey);
    } else {
      const node = this.nodes.get(childKey);
      if (node) {
        node.pinned = false;
        // 사용자가 체크 해제 → 해당 노드에 연결된 엣지 제거(고아 라인 방지)
        this.mainEdges.removeByPredicate((e) => e.source === node.id || e.target === node.id);
        this.innerEdges.removeByPredicate((e) => e.source === node.id || e.target === node.id);
      }
      const children = this.childrenMap.get(parentPath);
      if (children) {
        children.delete(childKey);
        if (parentNode) parentNode.childCount = children.size;
      }
    }

    return true;
  }

  // ─── 내부 메서드 ───

  /** §9 (D) — 뒤에서 읽던 대화 줄이 도착했다. 다음 스냅샷이 새로 짓는다. */
  dropAgentEventsCache(): void {
    this.agentEventsCache.updatedAt = 0;
    this.dropSnapshotCache();
  }

  /** JSONL에서 에이전트별 유저 메시지 읽기 (캐시 TTL 5초). 디스크를 기다리지 않는다 — 지난 답을 쓰고 달라지면 다시 온다. */
  private buildAgentEvents(): Record<string, AgentEvent[]> {
    const now = Date.now();
    if (now - this.agentEventsCache.updatedAt < ProjectGraph.EVENT_CACHE_TTL) {
      return this.agentEventsCache.data;
    }
    const result: Record<string, AgentEvent[]> = {};
    for (const [sessionId, cwd] of this.sessionCwds) {
      const agent = this.agents.get(sessionId);
      if (!agent) continue;
      // §4 — CMD 대화는 합성 세션(custom-…)이 아니라 CLI 대화 UUID(.jsonl)에 쌓인다. recordCmdTermSession 의 termId→UUID 마다 읽어 합치고, id 에 UUID 접두로 React 키 충돌을 막는다.
      const isCmd = this.agentConfigOverrides.get(agent.id)?.executionMode === 'interactive-terminal';
      let events: AgentEvent[];
      if (isCmd) {
        const merged: AgentEvent[] = [];
        for (const uuid of getCmdSessionIds(agent.id)) {
          for (const e of peekUserMessages(cwd, uuid)) {
            merged.push({ ...e, id: `${uuid}:${e.id}` });
          }
        }
        merged.sort((a, b) => b.timestamp - a.timestamp);
        events = merged.slice(0, MAX_AGENT_EVENTS);
      } else {
        events = peekUserMessages(cwd, sessionId);
      }
      if (events.length === 0) continue;

      // poppedCommands 매칭 — JSONL user 메시지 텍스트 ↔ pop된 명령 텍스트
      const popped = this.poppedCommandsRef.get(sessionId);
      for (const evt of events) {
        const match = popped?.find((p) => p.text === evt.message);
        if (match) {
          evt.source = 'queue';
          evt.queuedAt = match.queuedAt;
        } else {
          evt.source = 'user';
        }
      }

      // completed 에이전트: 마지막 프롬프트의 response에 summary 합산
      if (agent.summary && events.length > 0) {
        const last = events[0]!; // 최신순이므로 [0]이 마지막 프롬프트
        const existing = last.response ?? '';
        last.response = existing
          ? `${existing}\n\n${agent.summary}`
          : agent.summary;
      }

      result[agent.id] = events;
    }
    this.agentEventsCache = { data: result, updatedAt: now };
    return result;
  }

  // 워크트리 이주(§7.6) — projectGraph/worktreeMigration.ts
  relocateMissingAgentCwd(cwd: string, exists?: (p: string) => boolean): string | null { return this.migration.relocateMissingAgentCwd(cwd, exists); }
  returnMigratedCustomAgentsHome(onlySessionId?: string): number { return this.migration.returnMigratedCustomAgentsHome(onlySessionId); }

  /** cwd → 가장 깊이 매치하는 ProjectInfo (worktree와 부모가 모두 매치되면 worktree 우선). 없으면 null. */
  getProjectForCwd(cwd: string): ProjectInfo | null {
    const norm = normalize(cwd);
    let best: ProjectInfo | null = null;
    let bestLen = -1;
    for (const info of this.projects.values()) {
      const rootNorm = normalize(info.path);
      const match = norm === rootNorm || norm.startsWith(rootNorm + '/');
      if (!match) continue;
      if (rootNorm.length > bestLen) {
        best = info;
        bestLen = rootNorm.length;
      }
    }
    return best;
  }

  /** agent ID → project name 매핑. worktree 세션은 PID.json cwd가 부모이든 worktree이든 worktree 소속으로 stamp (todo0417 A-2). */
  /** §9 — 탭 배지 집계는 항상 전 프로젝트를 싣는다(안 보는 프로젝트의 `agents` 는 스냅샷에서 빠진다). ⚠ 필터는 `getSnapshot()` 의 `aliveAgents` 와 같은 기준 — 어긋나면 배지가 캔버스와 다르다. */
  /** §9 배경 탭 유휴 해제 — 일하는 것이 하나라도 있으면 안 보여도 내려놓지 않는다: active 에이전트 · 대기 명령 · 살아 있는 dev server(§7.11) · running 플레이 버블(§5.14). */
  hasRunningWork(): boolean {
    if (this.getActiveAgentCount() > 0) return true;
    for (const [sessionId, cmds] of this.commandQueuesRef) {
      if (cmds.length > 0 && this.agents.has(sessionId)) return true;
    }
    for (const agent of this.agents.values()) {
      if (agent.persistSatellites?.some((sat) => sat.bubbleType === 'iframe' && sat.iframeAlive === true)) return true;
    }
    for (const bubble of this.items.playBubbles.values()) {
      if (bubble.status === 'running') return true;
    }
    return false;
  }

  /**
   * §9 배경 탭 유휴 해제 — 이 인스턴스에서 **가장 최근에 무언가 일어난 시각**(epoch ms).
   * 기록이 하나도 없으면 0(= 아주 오래됨)을 돌려준다. 판정은 호출자 몫.
   */
  getLastActivityAt(): number {
    let last = 0;
    for (const agent of this.agents.values()) {
      const at = agent.lastActivity ?? 0;
      if (at > last) last = at;
    }
    for (const node of this.nodes.values()) {
      const at = node.lastActivity ?? 0;
      if (at > last) last = at;
    }
    return last;
  }

  /** §9 — 구독 범위 밖 프로젝트도 센다(헤더 숫자가 줄지 않게). `getSnapshot()` 의 `activeCount` 와 같은 기준. */
  getActiveAgentCount(): number {
    let count = 0;
    for (const [sessionId, agent] of this.agents) {
      if (!this.isAlive(agent) || this.isAgentHidden(sessionId) || agent.pipelineParentId) continue;
      if (agent.status === 'active' && !agent.trashed) count += 1;
    }
    return count;
  }

  /** §9 탭·헤더 배지 집계. 휴지통은 세지 않는다(화면에 없는 숫자가 된다). `sessions`/`running` 은 세션 축 — 한 에이전트가 세션 여럿을 돌린다. 판정은 공용 `isSessionRunning`. */
  getAgentCountsByProject(
    /** §5.5 #17-47 (J) — `limited` 로 센 세션을 칸 이름과 함께 하나씩 넘긴다(숫자와 이어 갈 대상이 한 순회에서 나온다). */
    onLimited?: (bucketName: string, ref: UsageLimitedSessionRef) => void,
  ): Record<string, ProjectAgentCounts> {
    const runningTasksAll = subAgentManager.getRunningSubagentTasks();
    const result: Record<string, ProjectAgentCounts> = {};
    const seenSkips = new Set<string>();
    for (const [sessionId, agent] of this.agents) {
      if (agent.trashed || !this.isAlive(agent)) continue;
      const subs = subAgentManager.getAllSubs(agent.id);
      const skip = this.isAgentHidden(sessionId) ? 'hidden-project'
        : agent.pipelineParentId ? 'pipeline-child'
          : null;
      const cwd = this.sessionCwds.get(sessionId);
      // 소속은 대화 귀속(`getProjectSessionIds`)과 같은 규칙 — 칸 이름이 탭과 갈리면 도는 세션이 아무 탭에도 안 보인다.
      const keys = skip ? [] : this.agentCountBucketNames(agent, cwd);
      if (keys.length === 0) {
        this.noteAgentCountSkip(agent.id, skip ?? 'no-cwd', subs, seenSkips);
        continue;
      }
      // 세션 축 — 버블이 도는 것으로 보이는 창(권한 대기·자식 Task 대기)에는 세션이 조용해도
      //   사용자에게는 "하나가 도는 중"이므로 최소 1 을 보장한다.
      const bubbleRunning = agent.status === 'active' || agent.status === 'awaiting_permission';
      const cmds = this.commandQueuesRef.get(sessionId) ?? [];
      const tasks = runningTasksAll?.[agent.id] ?? [];
      const runInputs = subs.map((sub) => ({
        subStatus: sub.status,
        hasExecutingCommand: cmds.some((c) => c.status === 'executing' && c.subAgentId === sub.id),
        // 배지의 분자도 **에이전트 자식만** 센다 — 백단 셸은 실행 축이 아니다.
        //   (셸까지 세면 `grep | sort` 하나가 프로젝트 배지를 영영 파랗게 붙든다.)
        runningAgentTaskCount: tasks.filter((t) => t.subAgentId === sub.id && !isBackgroundShellTask(t)).length,
        backgroundShellCount: tasks.filter((t) => t.subAgentId === sub.id && isBackgroundShellTask(t)).length,
        hasQueuedCommand: cmds.some((c) => isPendingQueuedCommand(c) && c.subAgentId === sub.id),
        acknowledged: false,
        // 빈 세션 여부는 숫자에 관여하지 않는다(색 축 — §5.5 #17-10 ⑦).
        pristine: false,
        usageLimited: sub.usageLimit !== undefined,
      }));
      // 줄 섬·한도 표식은 `isSessionRunning` 이 읽지 않는다 — 분자(running)와 주황(limited)은 직교 축이다.
      const sessionRunning = runInputs.map(isSessionRunning);
      const share = agentBadgeShare({ bubbleRunning, sessionRunning });
      // §2.4 — 한도로 끊긴 채 다시 돌지 않은 세션만 센다. running 은 빼서 한 스냅샷이 주황·파랑을 함께 말하지 않게 한다.
      const limitedSubs = subs.filter((sub, i) => sub.usageLimit !== undefined && !sessionRunning[i]);
      const limited = limitedSubs.length;
      // §5.5 #17-9 ⑲ — 세션 점과 같은 판정으로 센다(실패·한도·대기가 이긴다) — 따로 세면 배지와 탭 점이 갈린다.
      const background = runInputs.filter((x) => resolveSessionRunState(x) === 'background').length;
      for (const name of keys) {
        const bucket = result[name] ?? (result[name] = { total: 0, active: 0, completed: 0, sessions: 0, running: 0, limited: 0, background: 0 });
        bucket.total += 1;
        if (agent.status === 'active') bucket.active += 1;
        else if (agent.status === 'completed') bucket.completed += 1;
        bucket.sessions += share.sessions;
        bucket.running += share.running;
        bucket.limited += limited;
        bucket.background += background;
        if (onLimited) for (const sub of limitedSubs) onLimited(name, { agentId: agent.id, sessionId, subAgentId: sub.id });
      }
    }
    // 다시 세어진 에이전트의 표식은 걷는다 — 다음에 또 빠지면 다시 한 줄 남긴다.
    for (const id of this.agentCountSkipLogged.keys()) if (!seenSkips.has(id)) this.agentCountSkipLogged.delete(id);
    return result;
  }

  /**
   * 배지 칸 이름. worktree 세션은 **자기 칸 + 부모 탭 칸** 둘 다 — 탭은 부모 칸을, worktree 드릴다운 헤더는 자기 칸을 읽는다(§3.5·§5.7 #26).
   * cwd 를 모르는 커스텀 에이전트는 기본 탭(`getProjectSessionIds` 안전망과 같은 규칙). 둘 다 아니면 빈 배열 = 셀 곳 없음.
   */
  private agentCountBucketNames(agent: BubbleData, cwd: string | undefined): string[] {
    if (cwd === undefined) {
      const primary = agent.customCreated ? this.getPrimaryProjectName() : null;
      return primary ? [primary] : [];
    }
    const proj = this.getProjectForCwd(cwd);
    const own = proj?.name ?? (path.basename(cwd) || 'unknown');
    const tab = this.resolveTabProjectName(proj, cwd);
    return tab === own ? [own] : [own, tab];
  }

  /** 도는 세션이 배지에서 빠졌으면 이유를 에이전트당 한 번만 남긴다(스냅샷마다 불리므로 반복 로그 ❌). 숨긴 프로젝트는 의도된 제외라 남기지 않는다. */
  private noteAgentCountSkip(agentId: string, reason: string, subs: readonly SubAgent[], seen: Set<string>): void {
    if (reason === 'hidden-project') return;
    const running = subs.filter((s) => s.status === 'active').map((s) => s.id);
    if (running.length === 0) return;
    seen.add(agentId);
    if (this.agentCountSkipLogged.get(agentId) === reason) return;
    this.agentCountSkipLogged.set(agentId, reason);
    logger.warn(`[badge-count] running sessions excluded from project badge: agent=${agentId} reason=${reason} sessions=${running.join(',')}`);
  }

  /** §5.4 #14-3 — 탭 닫기 [닫기] 가 멈출 에이전트 id 전량. 거르지 마라 — 휴지통·숨김·파이프라인 자식도 프로세스를 들 수 있다(`stopAll` 은 멱등이라 넓게 잡아도 된다). */
  listAgentIds(): string[] {
    const out: string[] = [];
    for (const agent of this.agents.values()) out.push(agent.id);
    return out;
  }

  private buildAgentProjects(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [sessionId, cwd] of this.sessionCwds) {
      const agent = this.agents.get(sessionId);
      if (!agent) continue;
      const proj = this.getProjectForCwd(cwd);
      result[agent.id] = proj?.name ?? (path.basename(cwd) || 'unknown');
    }
    return result;
  }

  /** agentId → project name (소속 확인용, 못 찾으면 null). SSOT §3.5 프로젝트 독립성 검증용. */
  getAgentProjectName(agentId: string): string | null {
    for (const [sessionId, cwd] of this.sessionCwds) {
      const agent = this.agents.get(sessionId);
      if (agent?.id !== agentId) continue;
      const proj = this.getProjectForCwd(cwd);
      return proj?.name ?? (path.basename(cwd) || 'unknown');
    }
    return null;
  }

  /** 그 에이전트가 워크트리 프로젝트에서 도는가. */
  isAgentInWorktree(agentId: string): boolean {
    for (const [sessionId, cwd] of this.sessionCwds) {
      if (this.agents.get(sessionId)?.id === agentId) return Boolean(this.getProjectForCwd(cwd)?.parentProjectPath);
    }
    return false;
  }

  /** §5.5 #17-28 — agentId → 그 에이전트 세션이 실제로 도는 폴더. 못 찾으면 null. */
  getAgentCwdByAgentId(agentId: string): string | null {
    for (const [sessionId, cwd] of this.sessionCwds) {
      const agent = this.agents.get(sessionId);
      if (agent?.id === agentId) return cwd || null;
    }
    return null;
  }

  /** agentId → 소속 프로젝트의 디스크 path (스킬 스캔 등 경로 작업용). 못 찾으면 null. */
  getAgentProjectPath(agentId: string): string | null {
    for (const [sessionId, cwd] of this.sessionCwds) {
      const agent = this.agents.get(sessionId);
      if (agent?.id !== agentId) continue;
      return this.getProjectForCwd(cwd)?.path ?? (cwd || null);
    }
    return null;
  }

  /** §5.10 — 참조한 파일처럼 보이는 노드 경로(피드 related 랭킹용, best-effort). worktree 접두를 벗기고 확장자 있는 것만. */
  getFileRefsForAgent(agentId: string, limit = 12): string[] {
    const out: string[] = [];
    for (const [nodePath, refs] of this.nodeAgentRefs) {
      if (!refs.has(agentId)) continue;
      const stripped = nodePath.replace(/^wt[0-9a-z]+__/, '');
      // 확장자가 있는 것만 파일로 간주(폴더/root 합성 키 배제).
      if (!/\.[a-z0-9]+$/i.test(stripped)) continue;
      out.push(stripped);
      if (out.length >= limit) break;
    }
    return out;
  }

  /** node ID → project basename 매핑 (topFolders 프로젝트 필터용) */
  private buildNodeProjects(): Record<string, string> {
    const result: Record<string, string> = {};
    for (const [nodePath, projectName] of this.nodeProjectNames) {
      const node = this.nodes.get(nodePath);
      if (node) result[node.id] = projectName;
    }
    // root 노드도 포함
    for (const info of this.projects.values()) {
      const key = rootKeyFor(info.name);
      const node = this.nodes.get(key);
      if (node) result[node.id] = info.name;
    }
    return result;
  }

  /** commandQueues sessionId → agentId 변환 (스냅샷용) */
  private buildCommandQueuesRecord(): Record<string, QueuedCommand[]> {
    const result: Record<string, QueuedCommand[]> = {};
    for (const [sessionId, cmds] of this.commandQueuesRef) {
      if (cmds.length === 0) continue;
      const agentId = this.resolveCommandOwnerAgentId(sessionId);
      if (!agentId) continue;
      result[agentId] = result[agentId] ? [...result[agentId], ...cmds] : [...cmds];
    }
    return result;
  }

  // 명령 기록 — projectGraph/commandHistory.ts
  getSessionShellHistory(sessionId: string): readonly BashEntry[] { return this.history.getSessionShellHistory(sessionId); }

  // 에이전트가 띄운 서버(§7.11) — projectGraph/runningServers.ts
  setKnownProjectRootsProvider(fn: () => readonly string[]): void { this.servers.setKnownProjectRootsProvider(fn); }
  setPortOwnershipLookup(fn: PortOwnershipLookup): void { this.servers.setPortOwnershipLookup(fn); }
  setPortOriginLookup(fn: (p: number) => Promise<ProcessStartInfo | null>): void { this.servers.setPortOriginLookup(fn); }

  // 서버 미리보기 버블(§7.11) — projectGraph/iframePreviews.ts
  serverControlScope(serverId: string): Promise<{ host?: string; foreign: boolean } | null> { return this.iframes.serverControlScope(serverId); }
  checkIframeTab(satelliteId: string | null, url: string): Promise<IframeTabVerdict> { return this.iframes.checkIframeTab(satelliteId, url); }

  /** Manager용: 이 경로가 이 그래프가 그리는 프로젝트(루트 + 등록된 프로젝트) 중 하나인가. */
  ownsProjectPath(projectPath: string): boolean {
    return this.servers.ownProjectRoots().some((p) => samePath(p, projectPath));
  }

  // 에이전트가 띄운 서버(§7.11) — projectGraph/runningServers.ts
  takeoverServerEntry(serverId: string): Promise<boolean> { return this.servers.takeoverServerEntry(serverId); }

  // 서버 미리보기 버블(§7.11) — projectGraph/iframePreviews.ts
  reportIframeFromAgent(agentId: string, rawUrl: string): boolean { return this.iframes.reportIframeFromAgent(agentId, rawUrl); }

  /** 스냅샷 변경 콜백 설정 (비동기 감시 이벤트에서 broadcast 트리거용) */
  setOnSnapshotChange(cb: () => void): void {
    this.onSnapshotChange = cb;
  }

  // 서버 미리보기 버블(§7.11) — projectGraph/iframePreviews.ts
  checkIframesAlive(): Promise<boolean> { return this.iframes.checkIframesAlive(); }

  // 파일 편집 기록(§5.5 #17-3) — projectGraph/fileEditHistory.ts
  recordProviderFileEdit(...args: Parameters<FileEditHistory['recordProviderFileEdit']>): ReturnType<FileEditHistory['recordProviderFileEdit']> { return this.fileHistory.recordProviderFileEdit(...args); }
  pruneFileEditRetention(): { removedEdits: number; removedPaths: number } { return this.fileHistory.pruneFileEditRetention(); }

  /** Bash 등 특수 도구 — 에이전트 persistSatellites에 직접 저장 */
  private processSpecialTool(
    agent: BubbleData,
    toolName: string,
    bubbleType: BubbleType,
  ): ProcessResult {
    const key = `__special__${bubbleType}__${agent.path}`;

    if (!agent.persistSatellites) agent.persistSatellites = [];
    let sat = agent.persistSatellites.find((s) => s.path === key);
    if (!sat) {
      sat = {
        id: `special-${hashString(key)}`,
        label: toolName,
        bubbleType,
        path: key,
        status: 'active',
        activity: 0,
        lastActivity: Date.now(),
        lastTool: toolName,
      };
      agent.persistSatellites.push(sat);
    }
    sat.status = 'active';
    sat.activity += 1;
    sat.lastActivity = Date.now();
    sat.lastTool = toolName;

    logger.debug(`${toolName} → [${bubbleType}] satellite of ${agent.label}`);
    return { agent };
  }

  /**
   * 노드에 에이전트 참조 추가 (활성 에이전트 추적). `inheritFrom` 은 합치기·접합처럼 자손의 참조를 옮겨 다는 자리 —
   * 새 쓰임이 아니라 그 자손의 최근 사용 순서를 물려받는다(§5.1 #3-5).
   */
  addAgentRef(nodePath: string, agentId: string, inheritFrom?: string): void {
    let refs = this.nodeAgentRefs.get(nodePath);
    if (!refs) { refs = new Set(); this.nodeAgentRefs.set(nodePath, refs); }
    refs.add(agentId);
    if (inheritFrom === undefined) this.recentUse.touch(agentId, nodePath, Date.now());
    else this.recentUse.inherit(agentId, inheritFrom, nodePath);
    // §5.1 #2-1 (B) — 같은 자리에서 이번 턴 장부에도 적는다(소유 기록이 붙는 길은 이 한 곳이다).
    let turn = this.agentTurnNodes.get(agentId);
    if (!turn) { turn = new Set(); this.agentTurnNodes.set(agentId, turn); }
    turn.add(nodePath);
  }

  // 함께 만진 파일 미리보기 — projectGraph/previewSessions.ts
  getBundleFiles(...args: Parameters<PreviewSessions['getBundleFiles']>): ReturnType<PreviewSessions['getBundleFiles']> { return this.previews.getBundleFiles(...args); }
  getBundleMembers(ids: readonly string[], kind: KindBundleKind, sessionId?: string): BubbleData[] { return this.previews.getBundleMembers(ids, kind, sessionId); }

  /** §5.1 #2-1 (B) — 이 에이전트의 이번 턴을 닫는다. 비울 것이 있었으면 true(스냅샷 캐시도 함께 무른다). */
  private closeAgentTurn(agentId: string): boolean {
    const turn = this.agentTurnNodes.get(agentId);
    if (!turn) return false;
    this.agentTurnNodes.delete(agentId);
    if (turn.size === 0) return false;
    this.bumpMutationVersion();
    return true;
  }

  /** 이 에이전트의 세션 가운데 지금 한 턴을 실제로 처리 중인 것이 있나(`exceptSubId` 는 빼고 센다). */
  private agentProcessingTurn(agentId: string, exceptSubId?: string): boolean {
    return subAgentManager.getAllSubs(agentId).some(
      (s) => s.id !== exceptSubId && subAgentManager.isSubProcessingCommand(s.id),
    );
  }

  /**
   * §5.1 #2-1 (B) — 명령이 처음 나갈 때. 처리 중인 턴(`busy`)이 있으면 이어 붙이고 아니면 지난 턴을 닫는다(지난 턴 것을 묶음에 끌어오지 않는다).
   * 판정은 실행 표식을 세우기 전에 낸다.
   * @returns 장부를 비웠으면 true(스냅샷을 다시 보낸다).
   */
  beginAgentTurn(agentId: string, busy: boolean): boolean {
    if (busy) return false;
    return this.closeAgentTurn(agentId);
  }

  /** §5.1 #2-1 (B) — `UserPromptSubmit` 이 연 턴(CMD·바깥 세션). `endAgentPromptTurn` 전의 문장은 같은 턴. 헤드리스는 `beginAgentTurn` 이 이미 열었다. */
  beginAgentPromptTurn(agentId: string, ownerSubId?: string): boolean {
    // 매니저가 모든 인스턴스에 돌린다 — 이 에이전트를 모르는 인스턴스에 "턴 도중" 표식을 남기지 않는다.
    if (!this.agentTurnNodes.has(agentId) && ![...this.agents.values()].some((a) => a.id === agentId)) return false;
    if (this.promptTurnAgents.has(agentId)) return false;
    this.promptTurnAgents.add(agentId);
    if (this.agentProcessingTurn(agentId, ownerSubId)) return false;
    return this.closeAgentTurn(agentId);
  }

  /** §5.1 #2-1 (B) — 사람이 친 문장의 턴이 끝났다(그 세션의 `Stop`·`SessionEnd`). */
  endAgentPromptTurn(agentId: string): void {
    this.promptTurnAgents.delete(agentId);
  }

  /** §5.1 #2-1 (B) — IDE 에서 세션을 확인했다(탭 점 초록→회색) — 서버 턴도 닫아야 묶음에서 빠진다. 도는 턴이 없을 때만, 버블은 걷지 않는다. */
  acknowledgeAgentTurn(agentId: string): boolean {
    if (this.promptTurnAgents.has(agentId) || this.agentProcessingTurn(agentId)) return false;
    return this.closeAgentTurn(agentId);
  }

  /**
   * `active` 에이전트 id(휴지통 제외) — 스냅샷 한 벌 동안만 재사용(노드마다 세면 곱으로 는다).
   * ⚠ `mutationVersion` 만 믿지 마라 — 훅 경로 일부는 판을 안 올려 전이를 놓친다. `ACTIVE_AGENT_MEMO_MS` 벽시계 상한을 같이 건다.
   */
  private activeAgentIdMemo: { version: number; at: number; ids: Set<string>; known: Set<string> } | null = null;

  private agentIdMemo(): { ids: Set<string>; known: Set<string> } {
    const now = Date.now();
    const memo = this.activeAgentIdMemo;
    if (memo && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) return memo;
    const ids = new Set<string>();
    const known = new Set<string>();
    for (const agent of this.agents.values()) {
      if (agent.trashed) continue;
      known.add(agent.id);
      if (agent.status === 'active') ids.add(agent.id);
    }
    this.activeAgentIdMemo = { version: this.mutationVersion, at: now, ids, known };
    return this.activeAgentIdMemo;
  }

  private activeAgentIdSet(): Set<string> {
    return this.agentIdMemo().ids;
  }

  /** §5.1 #3-5 — 일하는 에이전트마다 최근 사용 링 순위(경로 → 순위). 설정 개수가 0 이면 그 에이전트는 빠진다. */
  private recentUseRanks(): Map<string, { limit: number; rankOf: Map<string, number> }> {
    const now = Date.now();
    const memo = this.recentUseMemo;
    if (memo && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) return memo.ranks;
    const ranks = new Map<string, { limit: number; rankOf: Map<string, number> }>();
    const isLive = (path: string): boolean => {
      const node = this.nodes.get(path);
      return !!node && isRecentUseBubble(node);
    };
    for (const agentId of this.activeAgentIdSet()) {
      const config = this.getAgentConfig(agentId) ?? this.currentAgentDefaults();
      const limit = normalizeRecentUseRingCount(config.recentUseRings);
      if (limit <= 0) continue;
      const rankOf = this.recentUse.ranks(agentId, limit, isLive);
      if (rankOf.size > 0) ranks.set(agentId, { limit, rankOf });
    }
    this.recentUseMemo = { version: this.mutationVersion, at: now, ranks };
    return ranks;
  }

  /** 이 버블이 든 최근 사용 목록(가까운 순위부터). 없으면 undefined — 일하는 에이전트가 있어도 개수 밖이면 링이 없다. */
  private recentUseMarks(nodePath: string, activeIds: readonly string[]): RecentUseMark[] | undefined {
    const node = this.nodes.get(nodePath);
    if (!node || !isRecentUseBubble(node)) return undefined;
    const ranks = this.recentUseRanks();
    let marks: RecentUseMark[] | undefined;
    for (const agentId of activeIds) {
      const entry = ranks.get(agentId);
      const rank = entry?.rankOf.get(nodePath);
      if (entry && rank !== undefined) (marks ??= []).push({ agentId, rank, limit: entry.limit });
    }
    return marks?.sort((a, b) => a.rank / a.limit - b.rank / b.limit);
  }

  /** 휴지통 밖에 지금 있는 에이전트 id(상태 무관) — 소유 기록의 옛 id 를 걸러 `ownerAgentIds` 로 싣는다(§5.4 #36 (H) ①-1). */
  private ownerAgentIdSet(): Set<string> {
    return this.agentIdMemo().known;
  }

  /** §5.1 #2-1 (B) — 턴이 열려 있을 수 있는 에이전트 id. 상태는 보지 않는다 — 턴은 확인 때 닫히므로(§2.4) `completed`·유휴여도 열려 있다. */
  private openTurnAgentIdMemo: { version: number; at: number; ids: Set<string> } | null = null;

  private openTurnAgentIdSet(): Set<string> {
    const now = Date.now();
    const memo = this.openTurnAgentIdMemo;
    if (memo && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) {
      return memo.ids;
    }
    const ids = new Set<string>();
    for (const agent of this.agents.values()) {
      if (!agent.trashed) ids.add(agent.id);
    }
    this.openTurnAgentIdMemo = { version: this.mutationVersion, at: now, ids };
    return ids;
  }

  /**
   * §5.1 #2-1 (B) — 아직 확인 안 한 턴에 쓰였나(묶음엔 그 턴 것만). 소유 기록(`nodeAgentRefs`)과 그 에이전트의 이번 턴 장부(`agentTurnNodes`) 둘 다에 있어야 한다 —
   * 기록만이면 IDE 확인·새 명령을 몰라 며칠치가 한 턴이 되고, 장부만이면(경로만) 같은 경로에 다시 선 버블까지 든다. 묶음 수·묶음 안·`inOpenTurn` 이 이 한 곳을 본다.
   */
  usedInOpenTurn(nodePath: string): boolean {
    const refs = this.nodeAgentRefs.get(nodePath);
    if (!refs || refs.size === 0) return false;
    const open = this.openTurnAgentIdSet();
    for (const id of refs) if (open.has(id) && this.agentTurnNodes.get(id)?.has(nodePath) === true) return true;
    return false;
  }

  /**
   * §5.4 #36 (H) ①-2 — 연결을 붙든 에이전트의 선에 매달린 활동 버블 id(`isAlive` 5분 TTL 예외). 활동 엣지 끝에서 내려가며 그 에이전트 소유인 것만 —
   * 소유 기록만으로 고르면 선이 끊긴 옛 버블 수백 장이 되살아난다. 메모 규약은 `activeAgentIdSet` 과 같다.
   */
  private heldLinkMemo: { version: number; at: number; ids: Set<string> } | null = null;

  private heldLinkNodeIds(): ReadonlySet<string> {
    const now = Date.now();
    const memo = this.heldLinkMemo;
    if (memo && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) return memo.ids;
    const ids = new Set<string>();
    const held = new Set<string>();
    for (const agent of this.agents.values()) {
      if (!agent.trashed && (agent.linksPinned === true || agent.linksReplay === true)) held.add(agent.id);
    }
    if (held.size > 0) {
      const keyById = new Map<string, string>();
      for (const [key, node] of this.nodes) keyById.set(node.id, key);
      const stack: Array<{ key: string; agentId: string }> = [];
      for (const edge of this.mainEdges.getAll()) {
        const agentId = held.has(edge.source) ? edge.source : held.has(edge.target) ? edge.target : null;
        if (agentId === null) continue;
        const key = keyById.get(agentId === edge.source ? edge.target : edge.source);
        if (key !== undefined) stack.push({ key, agentId });
      }
      const seen = new Set<string>();
      while (stack.length > 0) {
        const { key, agentId } = stack.pop()!;
        const visit = `${agentId}\u0000${key}`;
        if (seen.has(visit)) continue;
        seen.add(visit);
        const node = this.nodes.get(key);
        if (!node) continue;
        if (followsActivityBubbleLifecycle(node)) {
          if (!this.nodeAgentRefs.get(key)?.has(agentId)) continue;
          ids.add(node.id);
        }
        for (const child of this.childrenMap.get(key) ?? []) stack.push({ key: child, agentId });
        for (const sat of this.satelliteMap.get(key) ?? []) stack.push({ key: sat, agentId });
      }
    }
    this.heldLinkMemo = { version: this.mutationVersion, at: now, ids };
    return ids;
  }

  /** excludeId 제외한 현재 active 에이전트 ID Set */
  getActiveAgentIds(excludeId: string): Set<string> {
    const ids = new Set<string>();
    for (const [, agent] of this.agents) {
      // §5.10 — 휴지통 에이전트는 활성 참조로 치지 않는다.
      if (agent.trashed) continue;
      if (agent.id !== excludeId && agent.status === 'active') {
        ids.add(agent.id);
      }
    }
    return ids;
  }

  /**
   * 활성 표시를 내린다. ⚠ 소유 기록(`nodeAgentRefs`)은 지우지 마라 — 지우면 확인 dismiss 가 한 장도 못 걷어 고아 버블이 남는다(§2.4, 실측 2,425칸 중 2,409칸이 빈 배열).
   * `options.forget`: 영구 삭제(`removeBubble`)일 때만 기록에서 지운다. `options.wasActive`: 실제 active 종료일 때만 명령 앱 유휴 유예를 시작한다.
   */
  removeAgentRefs(agentId: string, activeIds?: Set<string>, options: { forget?: boolean; wasActive?: boolean } = {}): void {
    const now = Date.now();
    const otherActiveIds = activeIds ?? this.getActiveAgentIds(agentId);
    if (options.forget) {
      // 영구히 사라지는 에이전트 — 그 턴 장부도 함께 버린다(§5.1 #2-1 (B)).
      this.agentTurnNodes.delete(agentId);
      this.recentUse.forgetAgent(agentId);
      this.promptTurnAgents.delete(agentId);
    }
    for (const [nodePath, refs] of this.nodeAgentRefs) {
      const ownedByFinishingAgent = refs.has(agentId);
      if (options.forget) refs.delete(agentId);
      let hasActiveRef = false;
      for (const ref of refs) {
        if (otherActiveIds.has(ref)) { hasActiveRef = true; break; }
      }
      if (!hasActiveRef) {
        const node = this.nodes.get(nodePath);
        const next = node?.bubbleType === 'ghost' ? 'disappearing' : 'idle';
        // 시계는 이번에 내려가는 노드만 감는다 — 유휴 노드까지 `now` 로 찍으면 턴마다 전체 유휴 버블이 5분 TTL 을 다시 받는다(실측 1,876장 중 1,592장이 같은 ms).
        // Command apps start their grace period only when the last active owner finishes, not on idle sweeps or unrelated turns.
        const commandOwnerFinished = !!node?.commandApp && ownedByFinishingAgent && options.wasActive;
        if (node && (node.status !== next || commandOwnerFinished)) {
          node.status = next;
          node.lastActivity = now;
        }
        if (options.forget) refs.clear();
      }
    }
  }

  /**
   * §2.4 — `completed` 에이전트를 확인했을 때: 전유하던 파일·폴더·도메인·명령 앱 버블은 즉시 `removeBubble`, 핀과 나머지는 idle. 자동 idle 에선 부르지 않는다.
   * @returns 즉시 제거된 버블 id
   */
  removeAgentRefsPurging(agentId: string, activeIds?: Set<string>): string[] {
    const now = Date.now();
    const otherActiveIds = activeIds ?? this.getActiveAgentIds(agentId);
    const toRemove: string[] = [];
    // §5.1 #2-1 (B) — 확인은 그 턴을 닫는다(묶음에서도 빠진다). 고정을 풀어 걷는 길도 같은 걷기라 함께 닫힌다.
    this.closeAgentTurn(agentId);
    // 미리보기(사진·영상 등)와 그 조상 폴더도 예외 없이 걷는다(§2.4) — 남기면 묶음이 지난 턴 그림으로 계속 쌓인다.
    for (const [nodePath, refs] of this.nodeAgentRefs) {
      // 이 에이전트가 쓰던 노드만 대상 — 무관한 고아는 건드리지 않음
      if (!refs.has(agentId)) continue;
      refs.delete(agentId);
      let hasActiveRef = false;
      for (const ref of refs) {
        if (otherActiveIds.has(ref)) { hasActiveRef = true; break; }
      }
      if (hasActiveRef) continue; // 다른 active 에이전트가 사용 중 → 유지
      const node = this.nodes.get(nodePath);
      if (node) {
        if (followsActivityBubbleLifecycle(node) && !node.preservePinned && !node.pinned) {
          toRemove.push(node.id); // 즉시 제거 대상 (refs 순회 후 일괄 처리)
        } else {
          // 핀 고정 또는 다른 수명의 버블 → 기존 동작(idle)
          node.status = node.bubbleType === 'ghost' ? 'disappearing' : 'idle';
          node.lastActivity = now;
        }
      }
      refs.clear();
    }
    // nodeAgentRefs 순회가 끝난 뒤 제거 — removeBubble 이 nodeAgentRefs 를 변이하므로
    for (const id of toRemove) this.removeBubble(id);
    return toRemove;
  }

  /** 폴더에 위성 파일 등록 (폴더별 maxSatellites 상한, 최신 우선) */
  registerSatellite(folderPath: string, filePath: string): void {
    let set = this.satelliteMap.get(folderPath);
    if (!set) {
      set = new Set();
      this.satelliteMap.set(folderPath, set);
    }
    // 이미 있으면 삭제 후 재추가 (최신으로 이동)
    set.delete(filePath);
    set.add(filePath);
    this.mentionIndexCache = null; // 같은 훅 안에서 들어온 새 파일도 첫 스캔 대상이다.
    // 상한 초과 시 가장 오래된 것부터 FIFO 제거 (상한이 1보다 크게 줄어든 경우 대비 while)
    this.trimSatellites(folderPath, set);
  }

  /** Preview files are outside the ordinary document quota. */
  private trimSatellites(folderPath: string, set: Set<string>): void {
    const cap = this.folderMaxSatellites(folderPath);
    if (set.size <= cap) return;
    const keep = keepSatelliteSeats(
      [...set].map((key, i) => ({ id: key, path: key, lastActivity: i })),
      cap,
      { platform: HOST_PLATFORM },
    );
    for (const key of [...set]) if (!keep.has(key)) set.delete(key);
  }

  /**
   * 폴더 버블의 위성 표시 상한 설정 (§7.5 — 사용자 패널 편집).
   * 노드에 maxSatellites 저장 + 기존 위성 set 을 새 상한까지 즉시 FIFO 트림.
   * 폴더 노드를 못 찾으면 false.
   */
  setFolderMaxSatellites(folderPath: string, max: number, kind?: KindBundleKind, sessionId?: string): boolean {
    if (!Number.isFinite(max)) return false;
    const normFolder = folderPath === '' && kind
      ? [...this.nodes.keys()].find((key) => isRootKey(key))
      : isRootKey(folderPath) ? folderPath : foldCase(folderPath);
    if (normFolder === undefined) return false;
    const node = this.nodes.get(normFolder);
    if (!node || (node.bubbleType !== 'internal_folder' && node.bubbleType !== 'external_folder'
      && !(kind && node.bubbleType === 'root'))) {
      return false;
    }
    const clamped = Math.min(
      SATELLITE_MAX_BOUNDS.MAX,
      Math.max(SATELLITE_MAX_BOUNDS.MIN, Math.floor(max)),
    );
    if (kind) {
      node.bundleMaxSatellites = { ...node.bundleMaxSatellites, [bundleSatelliteKey(kind, sessionId)]: clamped };
    } else {
      node.maxSatellites = clamped;
      const set = this.satelliteMap.get(normFolder);
      if (set) this.trimSatellites(normFolder, set);
    }
    this.bumpMutationVersion();
    return true;
  }

  /** §7.4 — diff 무한 저장 토글. 끌 때 기존 fileEdits 를 바로 MAX_FILE_EDITS 까지 자른다. 노드가 없으면 false. */
  setFileEditsUnlimited(nodePath: string, unlimited: boolean): boolean {
    const key = foldCase(nodePath);
    const node = this.nodes.get(key);
    if (!node || node.bubbleType !== 'file') return false;
    node.unlimitedFileEdits = unlimited;
    if (!unlimited) {
      const list = this.fileHistory.fileEdits.get(key);
      if (list && list.length > MAX_FILE_EDITS) list.length = MAX_FILE_EDITS;
    }
    return true;
  }

  /**
   * §5.1 · §7.3 — 명령 목록 `마지막 20개만 유지` 체크박스. 기록은 자르지 않는다 — 앱별 이력은 `bashHistory` 의 참조라 자르면 남의 앱 기록까지 지운다.
   * 보이는 수만 정한다(클라 `commandHistoryRows`). Bash 노드가 없으면 false.
   */
  setCommandHistoryUnlimited(nodeId: string, unlimited: boolean): boolean {
    for (const node of this.nodes.values()) {
      if (node.bubbleType !== 'bash' || node.id !== nodeId) continue;
      if (unlimited) node.unlimitedCommandHistory = true;
      else delete node.unlimitedCommandHistory;
      this.bumpMutationVersion();
      return true;
    }
    return false;
  }

  private isInternal(absolutePath: string, root?: string | null): boolean {
    const r = root ?? this.root;
    if (!r) return true;
    return normalize(absolutePath).startsWith(normalize(r));
  }

  toRelative(absolutePath: string, root?: string | null): string | null {
    const r = root ?? this.root;
    if (!r) return null;
    const normAbs = normalize(absolutePath);
    const normRoot = normalize(r);
    if (!normAbs.startsWith(normRoot)) return null;
    const rel = normAbs.substring(normRoot.length).replace(/^\//, '');
    return rel || null;
  }

  /** 워크트리 cwd 의 부모 프로젝트 customCreated 에이전트 세션키(없으면 null) — sub.sessionId 매칭이 빗나갈 때 고아 워커 버블 대신 커스텀 부모에 귀속시킨다. */
  private resolveWorktreeOwnerSession(cwd: string): string | null {
    const norm = normalize(cwd);
    // 워크트리 부모 프로젝트명 해석.
    let parentName: string | null = null;
    const wtProj = this.getProjectForCwd(norm);
    if (wtProj?.parentProjectPath) {
      const parent = this.projects.get(normalize(wtProj.parentProjectPath));
      parentName = parent?.name ?? path.basename(wtProj.parentProjectPath);
    } else {
      const wt = detectWorktree(norm);
      if (wt) {
        const pPath = wt.parentAbsPath ?? wt.parentPath;
        const parent = this.projects.get(normalize(pPath));
        parentName = parent?.name ?? path.basename(pPath);
      }
    }
    if (!parentName) return null;

    let bestSid: string | null = null;
    let bestActivity = -1;
    for (const [sid, agent] of this.agents) {
      if (!agent.customCreated) continue;
      const acwd = this.sessionCwds.get(sid) ?? '';
      const aTab = this.resolveTabProjectName(this.getProjectForCwd(acwd), acwd);
      if (aTab !== parentName) continue;
      const subs = subAgentManager.getAllSubs(agent.id);
      if (subs.length === 0) continue; // 서브를 띄운 적 없는 커스텀은 후보 아님
      const recent = subs.reduce((m, s) => Math.max(m, s.lastActivityAt ?? 0), 0);
      if (recent > bestActivity) { bestActivity = recent; bestSid = sid; }
    }
    return bestSid;
  }

  /** §5.7 #23-2 — sessionId 가 데몬(Agent View) roster 의 살아있는 worker 세션이면 true.
   *  부팅 직후 sub 매핑이 아직 안 풀린 데몬 워커 hook 이 touchAgent 로 orphan(모래시계)
   *  버블을 찍는 것을 막는 sync 가드. roster 파일이 없으면(=데몬 비활성) false → 일반 경로 유지. */
  private isDaemonWorkerSession(sessionId: string): boolean {
    const r = readAgentViewRoster();
    if (!r) return false;
    for (const w of Object.values(r.workers)) {
      if (w?.sessionId === sessionId) return true;
    }
    return false;
  }

  private touchAgent(sessionId: string, cwd?: string): BubbleData | null {
    let agent = this.agents.get(sessionId);
    const isNew = !agent;
    if (!agent) {
      this.agentCounter += 1;
      // JSONL 제목 → cwd basename → 제네릭 fallback
      const jsonlTitle = cwd ? resolveSessionTitle(cwd, sessionId) : null;
      const baseName = jsonlTitle ?? (cwd ? path.basename(cwd) : `Agent ${this.agentCounter}`);
      const label = this.uniqueLabel(baseName);
      agent = {
        id: `agent-${hashString(sessionId)}`,
        label,
        bubbleType: 'agent',
        path: sessionId,
        status: 'active',
        activity: 0,
        lastActivity: Date.now(),
      };
      this.agents.set(sessionId, agent);
      if (!jsonlTitle && cwd) {
        this.pendingTitles.set(sessionId, cwd);
      }
      // 훅 이벤트는 실제 CLI/VSCode 세션에서만 오므로 PID 해석 → 점유 추적 대상에 등록
      const resolvedPid = findPidBySession(sessionId);
      if (resolvedPid !== null) this.sessionPids.set(sessionId, resolvedPid);
    }
    const prevStatus = agent.status;
    agent.status = 'active';
    agent.fadeStartedAt = undefined;
    agent.activity += 1;
    agent.lastActivity = Date.now();
    if (prevStatus !== 'active') {
    }
    if (isNew) dbg('touchAgent.create', { sessionId, label: agent.label, cwd, instanceRoot: this.root });
    return agent;
  }

  /** 인스턴스 스코프 키 — 프로젝트 간 node.id 충돌 방지용(해시 입력에 prefix).
   *  merge 시 "docs" 같은 공통 경로가 서로 덮어쓰지 않도록 인스턴스마다 고유해야 한다. */
  nodeScope(): string {
    return this.root ?? '';
  }

  /** 복원된 구 체크포인트의 미스코프 node id 를 새 스코프 규칙으로 일괄 재해싱.
   *  edges 의 source/target/edgeId 도 맞춰 재작성. root 노드는 이미 프로젝트명 스코프라 건너뜀. */
  private regenerateScopedNodeIds(): void {
    const scope = this.nodeScope();
    if (!scope) return;
    const idMap = new Map<string, string>();
    for (const [key, node] of this.nodes) {
      if (isRootKey(key)) continue;
      const scopedKey = `${scope}::${key}`;
      let newId: string;
      if (node.commandApp) {
        newId = `command-app-${hashString(scopedKey)}`;
      } else if (node.bubbleType === 'file') {
        newId = `file-${hashString(scopedKey)}`;
      } else if (node.bubbleType === 'root') {
        continue;
      } else {
        // internal_folder / external_folder / ghost / iframe / pipeline 등
        newId = `folder-${hashString(scopedKey)}`;
      }
      if (node.id !== newId) {
        idMap.set(node.id, newId);
        node.id = newId;
      }
    }
    if (idMap.size === 0) return;
    this.mainEdges.remapIds(idMap);
    this.innerEdges.remapIds(idMap);
    for (const entries of this.history.bashHistory.values()) for (const entry of entries) {
      if (entry.appNodeIds) entry.appNodeIds = entry.appNodeIds.map((id) => idMap.get(id) ?? id);
    }
    logger.info(`Regenerated ${idMap.size} node ids under scope "${scope}"`);
  }

  /**
   * §5.1 — 탭마다 이름이 같은 명령 앱 버블을 하나로 모은다(불러올 때). 앱 id 가 엔진 폴더·.uproject·실행 경로를 담아 같은 Unreal Engine 이 둘·셋으로 저장돼 있다.
   * 고정·작업 중·많이 쓴 버블이 남고 선·소유·명령 이력·앱 작업 표식·이 턴 묶음·다시 보기 기록이 그리로 옮는다.
   */
  private mergeSameNameCommandApps(): void {
    const groupOf = (project: string | undefined, app: CommandAppTarget): string => JSON.stringify([project ?? '', commandAppGroupKey(app)]);
    const groups = new Map<string, Array<{ key: string; node: BubbleData }>>();
    for (const [key, node] of this.nodes) {
      if (!node.commandApp) continue;
      const group = groupOf(this.nodeProjectNames.get(key), node.commandApp);
      const list = groups.get(group);
      if (list) list.push({ key, node });
      else groups.set(group, [{ key, node }]);
    }
    const idMap = new Map<string, string>();
    const keyMap = new Map<string, string>();
    const liveKeys = new Map<string, string>();
    const rank = (node: BubbleData): number => (node.preservePinned || node.pinned ? 2 : 0) + (node.status === 'active' ? 1 : 0);
    for (const [group, list] of groups) {
      list.sort((a, b) => rank(b.node) - rank(a.node) || b.node.activity - a.node.activity);
      const keep = list[0]!;
      liveKeys.set(group, keep.key);
      if (list.length < 2) continue;
      let app = keep.node.commandApp!;
      for (const { key, node } of list.slice(1)) {
        app = mergeCommandAppTarget(app, node.commandApp!);
        keep.node.activity += node.activity;
        keep.node.lastActivity = Math.max(keep.node.lastActivity ?? 0, node.lastActivity ?? 0);
        if (node.preservePinned) keep.node.preservePinned = true;
        if (node.pinned) keep.node.pinned = true;
        if (node.unlimitedCommandHistory) keep.node.unlimitedCommandHistory = true;
        if (node.status === 'active') keep.node.status = 'active';
        for (const agentId of this.nodeAgentRefs.get(key) ?? []) this.addAgentRef(keep.key, agentId, key);
        idMap.set(node.id, keep.node.id);
        keyMap.set(key, keep.key);
        this.nodes.delete(key);
        this.history.commandAppKeys?.delete(key);
        this.nodeProjectNames.delete(key);
        this.topLevelPaths.delete(key);
        this.nodeAgentRefs.delete(key);
        this.existenceMissCount.delete(key);
      }
      // 남는 버블의 실행 경로·프로젝트를 다시 앞에 두되 그림 출처는 모은 것 가운데 가장 확실한 것.
      keep.node.commandApp = mergeCommandAppTarget(app, keep.node.commandApp!);
    }

    // 옛 기록은 같은 앱을 여러 키로 적었다 — 다시 세우기가 키로 칸을 되돌리므로 앱마다 한 줄(마지막 줄)·지금 키로 맞춘다.
    for (const record of this.links.agentLinkRecords.values()) {
      const lastLine = new Map<string, number>();
      record.entries.forEach((entry, index) => {
        if (entry.commandApp) lastLine.set(groupOf(entry.project, entry.commandApp), index);
      });
      if (lastLine.size === 0) continue;
      record.entries = record.entries.filter((entry, index) => {
        if (!entry.commandApp) return true;
        const group = groupOf(entry.project, entry.commandApp);
        if (lastLine.get(group) !== index) return false;
        entry.key = liveKeys.get(group) ?? keyMap.get(entry.key) ?? entry.key;
        return true;
      });
    }
    if (idMap.size === 0) return;

    this.mainEdges.remapIds(idMap);
    this.innerEdges.remapIds(idMap);
    const remapIds = (ids: readonly string[]): string[] => [...new Set(ids.map((id) => idMap.get(id) ?? id))];
    for (const entries of this.history.bashHistory.values()) for (const entry of entries) {
      if (entry.appNodeIds) entry.appNodeIds = remapIds(entry.appNodeIds);
    }
    for (const commands of [...this.commandQueuesRef.values(), ...this.completedCommandArchiveRef.values()]) {
      for (const command of commands) if (command.appNodeIds) command.appNodeIds = remapIds(command.appNodeIds);
    }
    for (const node of this.nodes.values()) {
      if (!node.appWork) continue;
      let marks: Record<string, AppWorkMark> | undefined;
      for (const [id, mark] of Object.entries(node.appWork)) {
        const to = idMap.get(id);
        if (!to) continue;
        marks ??= { ...node.appWork };
        delete marks[id];
        const prev = marks[to];
        marks[to] = prev
          ? { w: prev.w + mark.w, at: Math.max(prev.at, mark.at),
            ...(prev.script || mark.script ? { script: true } : {}), ...(prev.retro && mark.retro ? { retro: true } : {}) }
          : mark;
      }
      if (marks) node.appWork = marks;
    }
    for (const paths of this.agentTurnNodes.values()) {
      for (const [from, to] of keyMap) if (paths.delete(from)) paths.add(to);
    }
    logger.info(`Merged ${idMap.size} same-name command app bubble(s)`);
  }

  upsertNode(
    relativePath: string,
    bubbleType: BubbleType,
    toolName: string,
    isFile: boolean,
  ): BubbleData {
    let node = this.nodes.get(relativePath);
    if (!node) {
      let label = relativePath.includes('/')
        ? relativePath.substring(relativePath.lastIndexOf('/') + 1)
        : relativePath;
      // worktree 네임스페이스 prefix 는 라벨에서 제거 (표시는 원래 폴더명)
      const nsMatch = label.match(/^wt[0-9a-z]+__(.+)$/);
      if (nsMatch) label = nsMatch[1]!;
      const scopedKey = `${this.nodeScope()}::${relativePath}`;
      node = {
        id: isFile ? `file-${hashString(scopedKey)}` : `folder-${hashString(scopedKey)}`,
        label,
        bubbleType,
        path: relativePath,
        status: 'active',
        activity: 0,
        lastActivity: Date.now(),
        lastTool: toolName,
        childCount: 0,
      };
      this.nodes.set(relativePath, node);
      // 새 노드 생성 시 같은 디렉토리 ghost에서 rename 감지 + 데이터 이관
      this.tryMigrateFromGhost(relativePath);
    } else if (node.bubbleType === 'ghost' && node.ghostInfo) {
      this.previews.previewSessionMemo = null;
      // 같은 경로가 다시 나타남 → ghost 해제 + disappearing 클리어
      logger.info(`Ghost revived: "${node.label}" (was ${node.ghostInfo.changeType})`);
      node.bubbleType = node.ghostInfo.originalBubbleType;
      node.ghostInfo = undefined;
      node.disappearStartedAt = undefined;
      node.disappearAt = undefined;
    } else if (node.status === 'disappearing') {
      // disappearing 상태인 노드가 다시 활성화 → 소멸 취소
      node.disappearStartedAt = undefined;
      node.disappearAt = undefined;
    }
    node.status = 'active';
    node.activity += 1;
    // §5.24 — 읽기 히트맵의 축. `activity` 는 합산이라 "읽었나 고쳤나"를 구별하지 못한다.
    this.bumpHeat(node, toolName);
    node.lastActivity = Date.now();
    node.lastTool = toolName;
    return node;
  }

  /**
   * §5.24 — 도구 이름으로 읽기/쓰기 카운터를 가른다. 판정은 shared `toolAxis()` 한 곳이고,
   * **표 밖의 이름은 어느 쪽도 올리지 않는다**(`manual` 처럼 도구가 아닌 경로로 생긴 버블).
   * 그래서 `readCount + writeCount ≤ activity` 이며 그 차이 자체가 정보다.
   */
  bumpHeat(node: BubbleData, toolName: string): void {
    const axis = toolAxis(toolName);
    if (!axis) return;
    if (axis === 'read') node.readCount = (node.readCount ?? 0) + 1;
    else node.writeCount = (node.writeCount ?? 0) + 1;
  }

  registerChild(parentPath: string, childPath: string): void {
    let children = this.childrenMap.get(parentPath);
    if (!children) {
      children = new Set();
      this.childrenMap.set(parentPath, children);
    }
    if (!children.has(childPath)) this.previews.previewSessionMemo = null;
    children.add(childPath);
    const parent = this.nodes.get(parentPath);
    if (parent) parent.childCount = children.size;
  }

  /** 내부 파일 처리 → 계층 생성 + 내부 엣지 + 에이전트 참조 등록 */
  private processInternalFile(filePath: string, toolName: string, agentId?: string, projectPath?: string | null, isDirectory = false, previewSessionId?: string): string | null {
    const root = projectPath ?? this.root;
    const normalizedRoot = root ? normalize(root) : null;
    const projectInfo = normalizedRoot ? this.projects.get(normalizedRoot) : null;
    const projectName = root ? path.basename(root) : null;
    const relativePath = this.toRelative(filePath, projectPath);
    if (!relativePath) return null;

    const segments = relativePath.split('/');
    if (segments.length === 0 || !segments[0]) return null;

    // worktree cwd 의 파일은 네임스페이스 키로 저장해 부모와 완전 격리.
    // 최상위 경로는 worktree 버블의 children 으로 등록되어 드릴다운 시 노출.
    const isWorktree = !!projectInfo?.parentProjectPath;
    const worktreeBubbleKey = isWorktree ? normalizedRoot : null;
    const keyPrefix = isWorktree ? `wt${hashString(normalizedRoot!).toString(36)}__` : '';

    const topFolder = `${keyPrefix}${segments[0]}`;
    const finalRelKey = `${keyPrefix}${relativePath}`;

    if (segments.length === 1) {
      const leafType: BubbleType = isDirectory ? 'internal_folder' : 'file';
      this.upsertNode(finalRelKey, leafType, toolName, !isDirectory);
      if (worktreeBubbleKey) {
        this.registerChild(worktreeBubbleKey, finalRelKey);
      } else {
        this.topLevelPaths.add(finalRelKey);
      }
      if (projectName) this.nodeProjectNames.set(finalRelKey, projectName);
      if (agentId) this.addAgentRef(finalRelKey, agentId);
      if (!isDirectory) this.previews.recordPreviewSession(finalRelKey, agentId, previewSessionId);
      return finalRelKey;
    }

    // 최상위 폴더 — worktree면 worktree 버블 자식, 아니면 top-level
    if (worktreeBubbleKey) {
      this.registerChild(worktreeBubbleKey, topFolder);
    } else {
      this.topLevelPaths.add(topFolder);
    }
    this.upsertNode(topFolder, 'internal_folder', toolName, false);
    if (projectName) this.nodeProjectNames.set(topFolder, projectName);
    if (agentId) this.addAgentRef(topFolder, agentId);

    // 중간 폴더들 (worktree면 동일 prefix 적용)
    for (let i = 1; i < segments.length - 1; i++) {
      const folderPath = `${keyPrefix}${segments.slice(0, i + 1).join('/')}`;
      const parentPath = `${keyPrefix}${segments.slice(0, i).join('/')}`;
      this.upsertNode(folderPath, 'internal_folder', toolName, false);
      if (projectName) this.nodeProjectNames.set(folderPath, projectName);
      this.registerChild(parentPath, folderPath);
      if (agentId) this.addAgentRef(folderPath, agentId);
    }

    // 말단 노드 (디렉토리 or 파일)
    const leafParent = `${keyPrefix}${segments.slice(0, -1).join('/')}`;
    const leafType: BubbleType = isDirectory ? 'internal_folder' : 'file';
    this.upsertNode(finalRelKey, leafType, toolName, !isDirectory);
    if (projectName) this.nodeProjectNames.set(finalRelKey, projectName);
    this.registerChild(leafParent, finalRelKey);
    if (agentId) this.addAgentRef(finalRelKey, agentId);
    if (!isDirectory) this.previews.recordPreviewSession(finalRelKey, agentId, previewSessionId);

    // 각 계층에 내부 엣지 생성
    for (let i = 1; i < segments.length; i++) {
      const parentPath = `${keyPrefix}${segments.slice(0, i).join('/')}`;
      const childPath = `${keyPrefix}${segments.slice(0, i + 1).join('/')}`;
      const parentNode = this.nodes.get(parentPath);
      const childNode = this.nodes.get(childPath);
      if (parentNode && childNode) {
        const innerEdge = this.innerEdges.upsert(parentNode.id, parentNode, childNode, toolName, agentId);
      }
    }

    // 모든 상위 폴더에 이 노드를 위성으로 등록 (파일일 때만 — 디렉토리는 자체가 자식 폴더)
    if (!isDirectory) {
      for (let i = 0; i < segments.length - 1; i++) {
        const folderPath = `${keyPrefix}${segments.slice(0, i + 1).join('/')}`;
        this.registerSatellite(folderPath, finalRelKey);
      }
    }

    return topFolder;
  }

  // 프로젝트 밖 폴더의 묶음 설정(§2.1 · §5.23) — projectGraph/externalSummaries.ts
  setExternalTopBudget(budget: number): void { this.externalView.setExternalTopBudget(budget); }
  setExternalFolderMergeDepth(depth: number): void { this.externalView.setExternalFolderMergeDepth(depth); }
  setExternalFolderMergeDepthForNode(...args: Parameters<ExternalSummaries['setExternalFolderMergeDepthForNode']>): ReturnType<ExternalSummaries['setExternalFolderMergeDepthForNode']> { return this.externalView.setExternalFolderMergeDepthForNode(...args); }
  setWebGroupSettings(settings: WebGroupSettings): void { this.externalView.setWebGroupSettings(settings); }
  getWebGroupSettings(): WebGroupSettings { return this.externalView.getWebGroupSettings(); }

  // ─── Task Edge (에이전트 간 작업 흐름) ───

  /** getProjectSessionIds 와 같은 규칙(워크트리 세션은 부모 탭)이라 toProjectCheckpoint 필터와 맞는다. 못 찾으면 undefined. */
  resolveAgentTabProject(agentId: string): string | undefined {
    for (const [sessionId, agent] of this.agents) {
      if (agent.id !== agentId) continue;
      const cwd = this.sessionCwds.get(sessionId);
      if (!cwd) break;
      const proj = this.getProjectForCwd(cwd);
      return this.resolveTabProjectName(proj, cwd);
    }
    return undefined;
  }

  // 작업 엣지(§5.4) — projectGraph/taskEdges.ts
  createTaskEdge(...args: Parameters<TaskEdges['createTaskEdge']>): ReturnType<TaskEdges['createTaskEdge']> { return this.edges.createTaskEdge(...args); }
  syncBundleForReturnFormat(primaryEdgeId: string): void { this.edges.syncBundleForReturnFormat(primaryEdgeId); }
  syncReworkBundleForCritique(primaryEdgeId: string): void { this.edges.syncReworkBundleForCritique(primaryEdgeId); }
  getBundleAutoRework(primaryEdgeId: string): TaskEdge | undefined { return this.edges.getBundleAutoRework(primaryEdgeId); }
  deleteTaskEdgeCascade(id: string): boolean { return this.edges.deleteTaskEdgeCascade(id); }
  getTaskEdge(id: string): TaskEdge | undefined { return this.edges.getTaskEdge(id); }
  getIncomingCritiqueEdges(targetAgentId: string): TaskEdge[] { return this.edges.getIncomingCritiqueEdges(targetAgentId); }
  bumpCritiqueReworkCount(edgeId: string, mode: 'reset' | 'increment'): number { return this.edges.bumpCritiqueReworkCount(edgeId, mode); }
  downgradeCritiqueAuthority(edgeId: string): TaskEdge | undefined { return this.edges.downgradeCritiqueAuthority(edgeId); }
  getBundleArtifact(primaryEdgeId: string): TaskEdge | undefined { return this.edges.getBundleArtifact(primaryEdgeId); }
  getOutboundTaskEdges(sourceAgentId: string): TaskEdge[] { return this.edges.getOutboundTaskEdges(sourceAgentId); }
  updateTaskEdge(...args: Parameters<TaskEdges['updateTaskEdge']>): ReturnType<TaskEdges['updateTaskEdge']> { return this.edges.updateTaskEdge(...args); }
  deleteTaskEdge(id: string): boolean { return this.edges.deleteTaskEdge(id); }
  acceptTaskEdge(edge: TaskEdge): boolean { return this.edges.acceptTaskEdge(edge); }
  setTaskEdgeStatus(...args: Parameters<TaskEdges['setTaskEdgeStatus']>): ReturnType<TaskEdges['setTaskEdgeStatus']> { this.edges.setTaskEdgeStatus(...args); }
  getAutoForwardEdges(sourceAgentId: string): TaskEdge[] { return this.edges.getAutoForwardEdges(sourceAgentId); }
  getTaskEdgesSnapshot(): Record<string, TaskEdge> { return this.edges.getTaskEdgesSnapshot(); }

  // 캔버스 항목 — 메모 상자 · 앱 · 캡처 · 플레이 — projectGraph/canvasItems.ts
  createCommentBox(...args: Parameters<CanvasItems['createCommentBox']>): ReturnType<CanvasItems['createCommentBox']> { return this.items.createCommentBox(...args); }
  updateCommentBox(id: string, updates: Partial<Omit<CommentBox, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>): CommentBox | null { return this.items.updateCommentBox(id, updates); }
  deleteCommentBox(id: string): boolean { return this.items.deleteCommentBox(id); }
  getCommentBox(id: string): CommentBox | undefined { return this.items.getCommentBox(id); }
  getCommentBoxes(): CommentBox[] { return this.items.getCommentBoxes(); }

  // 자동화 설정 — 정독 · 자동 목표 · 오케스트라 · 설정 다듬기 — projectGraph/automationSettings.ts
  getDebugBreakpoints(projectName: string): DebugBreakpoint[] { return this.automation.getDebugBreakpoints(projectName); }
  setDebugBreakpoints(projectName: string, breakpoints: DebugBreakpoint[]): DebugBreakpoint[] { return this.automation.setDebugBreakpoints(projectName, breakpoints); }
  getSpecReadingSettings(projectPath: string): SpecReadingSettings | undefined { return this.automation.getSpecReadingSettings(projectPath); }
  setSpecReadingSettings(projectPath: string, settings: SpecReadingSettings): SpecReadingSettings { return this.automation.setSpecReadingSettings(projectPath, settings); }
  getAutoGoalSettings(projectPath: string): AutoGoalSettings | undefined { return this.automation.getAutoGoalSettings(projectPath); }
  setAutoGoalSettings(projectPath: string, settings: AutoGoalSettings): AutoGoalSettings { return this.automation.setAutoGoalSettings(projectPath, settings); }
  getOrchestraSettings(projectPath: string): OrchestraSettings | undefined { return this.automation.getOrchestraSettings(projectPath); }
  setOrchestraSettings(projectPath: string, settings: OrchestraSettings): OrchestraSettings { return this.automation.setOrchestraSettings(projectPath, settings); }
  getOrchestraRuns(projectPath: string): OrchestraRun[] { return this.automation.getOrchestraRuns(projectPath); }
  addOrchestraRun(run: OrchestraRun): void { this.automation.addOrchestraRun(run); }
  findOrchestraRun(runId: string): OrchestraRun | undefined { return this.automation.findOrchestraRun(runId); }
  updateOrchestraRun(runId: string, mutate: (run: OrchestraRun) => OrchestraRun): OrchestraRun | undefined { return this.automation.updateOrchestraRun(runId, mutate); }
  getConfigTrimSettings(projectPath: string): ConfigTrimSettings | undefined { return this.automation.getConfigTrimSettings(projectPath); }
  setConfigTrimSettings(projectPath: string, settings: ConfigTrimSettings): ConfigTrimSettings { return this.automation.setConfigTrimSettings(projectPath, settings); }
  getConfigTrimRuns(projectPath: string): ConfigTrimRun[] { return this.automation.getConfigTrimRuns(projectPath); }
  addConfigTrimRun(projectPath: string, run: ConfigTrimRun): void { this.automation.addConfigTrimRun(projectPath, run); }
  getAutoGoalMaterial(): { bashHistory: Record<string, BashEntry[]>; sessionGoals: Record<string, SessionGoal> } { return this.automation.getAutoGoalMaterial(); }

  // 캔버스 항목 — 메모 상자 · 앱 · 캡처 · 플레이 — projectGraph/canvasItems.ts
  createAppBubble(...args: Parameters<CanvasItems['createAppBubble']>): ReturnType<CanvasItems['createAppBubble']> { return this.items.createAppBubble(...args); }
  updateAppBubble(id: string, updates: Partial<Omit<AppBubble, 'id' | 'projectName' | 'appId' | 'createdAt'>>): AppBubble | null { return this.items.updateAppBubble(id, updates); }
  setAppBubbleFile(id: string, relPath: string, modifiedAt?: number): AppBubble | null { return this.items.setAppBubbleFile(id, relPath, modifiedAt); }
  setAgentForm(...args: Parameters<CanvasItems['setAgentForm']>): ReturnType<CanvasItems['setAgentForm']> { return this.items.setAgentForm(...args); }
  setAgentLinkView(...args: Parameters<CanvasItems['setAgentLinkView']>): ReturnType<CanvasItems['setAgentLinkView']> { return this.items.setAgentLinkView(...args); }
  deleteAppBubble(id: string): boolean { return this.items.deleteAppBubble(id); }
  getAppBubble(id: string): AppBubble | undefined { return this.items.getAppBubble(id); }
  getAppBubbles(): AppBubble[] { return this.items.getAppBubbles(); }
  getExecutingAppScope(subId: string): { appNodeIds: string[]; off: boolean } | null { return this.items.getExecutingAppScope(subId); }
  acceptAppBubble(bubble: AppBubble): boolean { return this.items.acceptAppBubble(bubble); }
  createCaptureBubble(...args: Parameters<CanvasItems['createCaptureBubble']>): ReturnType<CanvasItems['createCaptureBubble']> { return this.items.createCaptureBubble(...args); }
  updateCaptureBubble(...args: Parameters<CanvasItems['updateCaptureBubble']>): ReturnType<CanvasItems['updateCaptureBubble']> { return this.items.updateCaptureBubble(...args); }
  deleteCaptureBubble(id: string): boolean { return this.items.deleteCaptureBubble(id); }
  getCaptureBubble(id: string): CaptureBubble | undefined { return this.items.getCaptureBubble(id); }
  getCaptureBubbles(): CaptureBubble[] { return this.items.getCaptureBubbles(); }
  createPlayBubble(...args: Parameters<CanvasItems['createPlayBubble']>): ReturnType<CanvasItems['createPlayBubble']> { return this.items.createPlayBubble(...args); }
  updatePlayBubble(id: string, updates: Partial<Omit<PlayBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>): PlayBubble | null { return this.items.updatePlayBubble(id, updates); }
  deletePlayBubble(id: string): boolean { return this.items.deletePlayBubble(id); }
  getPlayBubble(id: string): PlayBubble | undefined { return this.items.getPlayBubble(id); }
  getPlayBubbles(): PlayBubble[] { return this.items.getPlayBubbles(); }

  // 스펙 문서(§5.15) — projectGraph/specDocs.ts
  createSpecDoc(...args: Parameters<SpecDocs['createSpecDoc']>): ReturnType<SpecDocs['createSpecDoc']> { return this.specs.createSpecDoc(...args); }
  updateSpecDoc(...args: Parameters<SpecDocs['updateSpecDoc']>): ReturnType<SpecDocs['updateSpecDoc']> { return this.specs.updateSpecDoc(...args); }
  addSpecItem(id: string, text: string): SpecDoc | null { return this.specs.addSpecItem(id, text); }
  attachSpecTask(...args: Parameters<SpecDocs['attachSpecTask']>): ReturnType<SpecDocs['attachSpecTask']> { return this.specs.attachSpecTask(...args); }
  detachSpecTask(specId: string, itemId: string): boolean { return this.specs.detachSpecTask(specId, itemId); }
  deleteSpecDoc(id: string): boolean { return this.specs.deleteSpecDoc(id); }
  getSpecDoc(id: string): SpecDoc | undefined { return this.specs.getSpecDoc(id); }
  getSpecDocs(): SpecDoc[] { return this.specs.getSpecDocs(); }

  // 검수 요청(§5.16) — projectGraph/reviewRequests.ts
  createReviewRequest(...args: Parameters<ReviewRequests['createReviewRequest']>): ReturnType<ReviewRequests['createReviewRequest']> { return this.reviews.createReviewRequest(...args); }
  getReviewRequest(id: string): ReviewRequest | undefined { return this.reviews.getReviewRequest(id); }
  getReviewRequests(): ReviewRequest[] { return this.reviews.getReviewRequests(); }
  findOpenReviewRequestByAgent(agentId: string): ReviewRequest | undefined { return this.reviews.findOpenReviewRequestByAgent(agentId); }
  recordReviewDecision(id: string, input: Omit<ReviewDecision, 'id' | 'decidedAt'> & { decidedAt?: number }): ReviewRequest | null { return this.reviews.recordReviewDecision(id, input); }
  deleteReviewRequest(id: string): boolean { return this.reviews.deleteReviewRequest(id); }
  acceptReviewRequest(req: ReviewRequest): boolean { return this.reviews.acceptReviewRequest(req); }

  // 랩(§5.18) — projectGraph/labRuns.ts
  createLabRun(...args: Parameters<LabRuns['createLabRun']>): ReturnType<LabRuns['createLabRun']> { return this.labs.createLabRun(...args); }
  updateLabRun(...args: Parameters<LabRuns['updateLabRun']>): ReturnType<LabRuns['updateLabRun']> { return this.labs.updateLabRun(...args); }
  setLabVariants(id: string, variants: { id?: string; label?: string; config?: LabVariantConfig }[]): LabRun | null { return this.labs.setLabVariants(id, variants); }
  addLabVariant(id: string, label: string, config?: LabVariantConfig): LabRun | null { return this.labs.addLabVariant(id, label, config); }
  removeLabVariant(id: string, variantId: string): LabRun | null { return this.labs.removeLabVariant(id, variantId); }
  prepareLabVariant(id: string, variantId: string, commandId: string): boolean { return this.labs.prepareLabVariant(id, variantId, commandId); }
  attachLabVariantRun(...args: Parameters<LabRuns['attachLabVariantRun']>): ReturnType<LabRuns['attachLabVariantRun']> { return this.labs.attachLabVariantRun(...args); }
  finishLabVariant(id: string, variantId: string, result: Omit<LabResult, 'startedAt'> & { startedAt?: number }): LabRun | null { return this.labs.finishLabVariant(id, variantId, result); }
  markLabPromoted(id: string, variantId: string): LabRun | null { return this.labs.markLabPromoted(id, variantId); }
  findLabVariantByAgent(agentId: string): { run: LabRun; variant: LabVariant } | undefined { return this.labs.findLabVariantByAgent(agentId); }
  deleteLabRun(id: string): boolean { return this.labs.deleteLabRun(id); }
  getLabRun(id: string): LabRun | undefined { return this.labs.getLabRun(id); }
  getLabRuns(): LabRun[] { return this.labs.getLabRuns(); }

  // 스크립트 선반(§5.20) — projectGraph/shelfBubbles.ts
  createShelfBubble(...args: Parameters<ShelfBubbles['createShelfBubble']>): ReturnType<ShelfBubbles['createShelfBubble']> { return this.shelf.createShelfBubble(...args); }
  updateShelfBubble(...args: Parameters<ShelfBubbles['updateShelfBubble']>): ReturnType<ShelfBubbles['updateShelfBubble']> { return this.shelf.updateShelfBubble(...args); }
  addShelfItem(id: string, draft: ShelfImportDraftItem): ShelfBubble | null { return this.shelf.addShelfItem(id, draft); }
  updateShelfItem(...args: Parameters<ShelfBubbles['updateShelfItem']>): ReturnType<ShelfBubbles['updateShelfItem']> { return this.shelf.updateShelfItem(...args); }
  removeShelfItem(id: string, itemId: string): ShelfBubble | null { return this.shelf.removeShelfItem(id, itemId); }
  reorderShelfItems(id: string, order: string[]): ShelfBubble | null { return this.shelf.reorderShelfItems(id, order); }
  importShelfItems(...args: Parameters<ShelfBubbles['importShelfItems']>): ReturnType<ShelfBubbles['importShelfItems']> { return this.shelf.importShelfItems(...args); }
  startShelfItemRun(id: string, itemId: string, seed?: { agentId?: string; sessionId?: string }): ShelfItem | null { return this.shelf.startShelfItemRun(id, itemId, seed); }
  finishShelfItemRun(...args: Parameters<ShelfBubbles['finishShelfItemRun']>): ReturnType<ShelfBubbles['finishShelfItemRun']> { return this.shelf.finishShelfItemRun(...args); }
  deleteShelfBubble(id: string): boolean { return this.shelf.deleteShelfBubble(id); }
  findShelfItemByAgent(agentId: string): { bubble: ShelfBubble; item: ShelfItem } | undefined { return this.shelf.findShelfItemByAgent(agentId); }
  getShelfBubble(id: string): ShelfBubble | undefined { return this.shelf.getShelfBubble(id); }
  getShelfBubbles(): ShelfBubble[] { return this.shelf.getShelfBubbles(); }

  // 감사 기록 · 경로 잠금 · 비용 지도(§5.21 · §5.22) — projectGraph/auditAndCost.ts
  getAuditRoots(projectName: string, cwd?: string | null): string[] { return this.audit.getAuditRoots(projectName, cwd); }
  recordAuditCall(input: AuditRecordInput): string | null { return this.audit.recordAuditCall(input); }
  markAuditEscalated(projectName: string, entryId: string): void { this.audit.markAuditEscalated(projectName, entryId); }
  recordAuditDecision(...args: Parameters<AuditAndCost['recordAuditDecision']>): ReturnType<AuditAndCost['recordAuditDecision']> { return this.audit.recordAuditDecision(...args); }
  applyAuditRetention(): boolean { return this.audit.applyAuditRetention(); }
  getAuditBoundary(projectName: string): AuditBoundaryConfig { return this.audit.getAuditBoundary(projectName); }
  setAuditBoundary(projectName: string, patch: Partial<AuditBoundaryConfig>): AuditBoundaryConfig { return this.audit.setAuditBoundary(projectName, patch); }
  getAuditLog(projectName: string): ProjectAuditLog | undefined { return this.audit.getAuditLog(projectName); }
  getPathLocksByProject(): Record<string, PathLock[]> { return this.audit.getPathLocksByProject(); }
  getPathLocks(projectName: string): PathLock[] { return this.audit.getPathLocks(projectName); }
  updatePathLocks(...args: Parameters<AuditAndCost['updatePathLocks']>): ReturnType<AuditAndCost['updatePathLocks']> { return this.audit.updatePathLocks(...args); }
  sweepCostMap(registry: ModelRegistry | null, now?: number): boolean { return this.audit.sweepCostMap(registry, now); }

  // 콘티(§5.13) — projectGraph/contiBoards.ts
  getConti(id: string): Conti | undefined { return this.contiBoards.getConti(id); }
  getContis(): Conti[] { return this.contiBoards.getContis(); }
  getContisByAgent(agentId: string): Conti[] { return this.contiBoards.getContisByAgent(agentId); }
  addConti(c: Conti): void { this.contiBoards.addConti(c); }
  deleteConti(id: string): boolean { return this.contiBoards.deleteConti(id); }
  addContiFrame(contiId: string, frame: ContiFrame): ContiFrame | null { return this.contiBoards.addContiFrame(contiId, frame); }
  deleteContiFrame(contiId: string, frameIndex: number): boolean { return this.contiBoards.deleteContiFrame(contiId, frameIndex); }
  moveContiFrame(contiId: string, fromIndex: number, toIndex: number): boolean { return this.contiBoards.moveContiFrame(contiId, fromIndex, toIndex); }
  patchContiFrame(...args: Parameters<ContiBoards['patchContiFrame']>): ReturnType<ContiBoards['patchContiFrame']> { return this.contiBoards.patchContiFrame(...args); }
  replaceContiElement(...args: Parameters<ContiBoards['replaceContiElement']>): ReturnType<ContiBoards['replaceContiElement']> { return this.contiBoards.replaceContiElement(...args); }
  findContiElement(...args: Parameters<ContiBoards['findContiElement']>): ReturnType<ContiBoards['findContiElement']> { return this.contiBoards.findContiElement(...args); }
  getContisRecord(): Record<string, Conti> { return this.contiBoards.getContisRecord(); }
  updateContiFrames(contiId: string, frames: ContiFrame[], title?: string): Conti | null { return this.contiBoards.updateContiFrames(contiId, frames, title); }
  setContiPreset(contiId: string, presetId: StoryboardPresetId): Conti | null { return this.contiBoards.setContiPreset(contiId, presetId); }
  setContiRenderLink(contiId: string, link: ContiRenderLink): Conti | null { return this.contiBoards.setContiRenderLink(contiId, link); }
  getActiveContiWork(agentId: string): ActiveContiWork | undefined { return this.contiBoards.getActiveContiWork(agentId); }
  startContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork { return this.contiBoards.startContiWork(agentId, source); }
  attachContiIdToWork(agentId: string, contiId: string): boolean { return this.contiBoards.attachContiIdToWork(agentId, contiId); }
  resetContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork { return this.contiBoards.resetContiWork(agentId, source); }
}

/** 싱글턴 인스턴스 */
export const projectGraph = new ProjectGraph();
