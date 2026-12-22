import { parseVerificationTarget, parseVerificationAction, parseVerificationCheck, VERIFICATION_AUTOMATION, bundleSatelliteKey, satelliteSourceNodeId } from '@vibisual/shared';
import { canPromoteLabResult } from '@vibisual/shared';
import { labAcceptance } from './labVariant.js';
import path from 'node:path';
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { validatePathWithinRoot } from './pathValidator.js';
// 경로 대소문자 정책 SSOT — win32/darwin 만 접고 linux 는 접지 않는다(`shared/pathCase.ts`).
import { CASE_INSENSITIVE_FS, HOST_PLATFORM, pathKey, samePath } from './pathKey.js';
import { relocateMissingCwd, worktreeRootOf } from './worktreeLocation.js';
// §5.1 #2-1 — 작업물 별자리(위성 상한의 "묶음은 자리 하나")와 내용 언급(비동기로 읽어 스냅샷 사본에만 싣는다).
import { BUNDLE_BUBBLE, CONSTELLATION, EXTERNAL_NODE_KEY_MARK, createMentionResolver, isPreviewBundleFile, previewBundleKindOf, isMentionScannablePath, keepSatelliteSeats, type KindBundleKind, type MentionCandidate } from '@vibisual/shared';
import { buildPreviewSessionState, type PreviewSessionState } from './previewSessionState.js';
import { buildPreviewInventory, type PreviewInventoryGroup } from './previewBundleInventory.js';
import type { BundleFilePage } from '@vibisual/shared';
// §5.1 #2-1 (F) — 앱 작업물: 어느 앱 노드의 작업인가(명령 → 꼬리표) · 작업 폴더 훑기의 기준 자리.
import { APP_WORK, commandAppNodeIds, extractBashScanAnchors, sameAppWork, withAppWorkMark, isPendingQueuedCommand } from '@vibisual/shared';
import { realModelName } from '@vibisual/shared';
import type { TurnTokenUsage } from '@vibisual/shared';
import { FileMentionScanner } from './fileMentionScanner.js';
import { followsActivityBubbleLifecycle } from './activityBubbleLifecycle.js';
// §5.1 #3-5 — 에이전트별 최근 사용 순서(링 크기). 표시 전용 관찰이라 저장하지 않는다.
import { RecentUseLedger } from './recentUseLedger.js';
import { isRecentUseBubble, normalizeRecentUseRingCount, type RecentUseMark } from '@vibisual/shared';
import { capAgentLinkEntries, planLinkReplay, sanitizeAgentLinkRecords, type LinkReplayOp } from './agentLinkRecord.js';
import type {
  AgentLinkEntry,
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
  WebToolExtraction,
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
  TaskEdgeStatus,
  TaskEdgeForwardMode,
  TaskEdgeKind,
  TaskEdgeMessageFormat,
  TaskEdgeReturnFormat,
  TaskEdgePriority,
  TaskEdgeCritiqueTiming,
  TaskEdgeCritiqueAuthority,
  TaskEdgeCommandMode,
  SubAgent,
  CommentBox,
  DebugBreakpoint,
  SpecReadingSettings,
  AutoGoalSettings,
  AutoGoalSummary,
  AppBubble,
  CaptureBubble,
  PlayBubble,
  PlayRecipe,
  SpecDoc,
  SpecItem,
  ReviewRequest,
  ReviewDecision,
  ReviewRequestStatus,
  ReviewFileChange,
  LabRun,
  ShelfBubble,
  ShelfItem,
  ShelfItemKind,
  ShelfItemRun,
  ShelfRunStatus,
  ShelfImportDraftItem,
  LabVariant,
  LabVariantConfig,
  LabResult,
  Conti,
  ContiFrame,
  ContiElement,
  ActiveContiWork,
  ContiRenderLink,
  StoryboardPresetId,
  ContiWorkSource,
  ToolDurationEntry,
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
  VerificationDemoStep,
  VerificationDemoFrame,
  VerifyVerdict,
  SessionLoopContextMode,
  SessionGoal,
  SessionGoalStatus,
  SessionGoalProgress,
  SessionGoalProgressSource,
  SessionGoalStep,
  VisualKindCard,
  GoalActionCard,
  VisualKindPreset,
  SessionGoalStepStatus,
  ContextOverrides,
  ContextOverrideMap,
  ContextScopeLevel,
  SessionMemo,
} from '@vibisual/shared';
import { LOCAL_AGENT_COLOR, ALL_MODEL_DEFAULT_LABEL_RE, MAX_BASH_HISTORY, MAX_FILE_EDITS, MAX_WRITE_DIFF_BYTES, DEFAULT_MAX_SATELLITES, SATELLITE_MAX_BOUNDS, FOLDER_FILES_PAGE_SIZE, FOLDER_FILES_PAGE_MAX, MAX_AGENTS, SATELLITE_TYPES, FOLDER_BUBBLE_TYPES, AGENT_FADE_DURATION, BUBBLE_TTL, GHOST_FADE_DURATION, FILE_EXISTENCE_MISS_THRESHOLD, FRONTEND_SERVER_PATTERNS, IFRAME_DEAD_GRACE_MS, parseModelFamily, DEFAULT_AGENT_CONFIG, AVAILABLE_AGENT_TOOLS, BACKFILL_AGENT_TOOLS, AGENT_TOOLS_BACKFILL_GEN, DEFAULT_UI_LOCALE, COMMENT_BOX_DEFAULTS, READ_TOOLS, TASK_EDGE_AUTO_REWORK_COMMAND_LABEL, AGENT_REPORT_MAX_PER_AGENT, AGENT_QUESTIONS_MAX_PER_AGENT, AGENT_REVIEWS_MAX_PER_AGENT, AGENT_LISTS_MAX_PER_AGENT, AGENT_FEEDBACK_MAX_PER_AGENT, DELETED_AGENT_TOMBSTONE_MAX, CMD_AGENT_COLOR, MAX_AGENT_EVENTS, SESSION_GOAL_NOTE_MAX, SESSION_GOAL_HISTORY_MAX, SESSION_GOAL_STEPS_MAX, SESSION_GOAL_STEP_TEXT_MAX, SESSION_GOAL_TEXT_MAX, SESSION_GOAL_PAST_TEXT_MAX, mergeGoalSteps, sanitizeGlyphPath, sanitizeScenePaths, normalizeKindSurface, sanitizeKindBlurb, applySceneTemplate, VISUAL_KIND_SEEDS, VISUAL_KIND_STARTERS, VISUAL_KIND_MAX, VISUAL_KIND_DORMANT_REF, VISUAL_KIND_TRASH_DAYS, AUTO_AGENT_RUN_MAX_PER_AGENT, AUTO_AGENT_RUN_DEFAULT_REWORK_BUDGET, isExpiredByDays, capMapSize, capSetSize, SESSION_KEYED_MAP_MAX, ROOT_NODE_KEY_PREFIX, LEGACY_ROOT_NODE_KEY, SPEC_TITLE_MAX, SPEC_BODY_MAX, SPEC_MAX_ITEMS, SPEC_ITEM_TEXT_MAX, REVIEW_FILES_MAX, REVIEW_DIFF_MAX_BYTES, REVIEW_REQUESTS_MAX_PER_PROJECT, REVIEW_DECISIONS_MAX, REVIEW_REASON_MAX, LAB_TITLE_MAX, LAB_TASK_MAX, LAB_VARIANT_LABEL_MAX, LAB_RULES_APPEND_MAX, LAB_SUMMARY_MAX, LAB_MAX_VARIANTS, LAB_RUNS_MAX_PER_PROJECT, SHELF_TITLE_MAX, SHELF_LABEL_MAX, SHELF_COMMAND_MAX, SHELF_PROMPT_MAX, SHELF_MAX_ITEMS, SHELF_BUBBLES_MAX_PER_PROJECT, SHELF_RUN_OUTPUT_MAX_CHARS, normalizeShelfIcon, normalizeShelfColor, isSessionRunning, isBackgroundShellTask, resolveSessionRunState, agentBadgeShare, VERIFICATION_RUNS_MAX_PER_SESSION, VERIFICATION_ATTEMPTS_MAX, VERIFICATION_REASON_MAX, VERIFICATION_DEMO_MAX_PER_SESSION, VERIFICATION_DEMO_STEPS_MAX, VERIFICATION_DEMO_STEP_TEXT_MAX, VERIFICATION_DEMO_LABEL_MAX, VERIFICATION_DEMO_EXPECTED_MAX, VERIFICATION_DEMO_FRAMES_MAX, DEFAULT_MAX_WEB_ENTRIES, WEB_ENTRY_MAX_BOUNDS, WEB_TOOLS, WEB_KEY_MARK, webNodeKey, extractWebEntry, toolAxis, buildGoalActions, isInteractiveEntrypoint, agentEngineOf, resolveCmdCliKind } from '@vibisual/shared';
import type { ServerKind, UiLocale, ExecutionMode, AgentProvider, ModelRegistry, CmdCliKind } from '@vibisual/shared';
import type { UsageLimitedSessionRef } from './usageLimitResume.js';
import { CODEX_AGENT_COLOR } from '@vibisual/shared';
// §5.22 — 권한·감사 경계.
import type { AuditBoundaryConfig, AuditDecisionSource, ProjectAuditLog } from '@vibisual/shared';
// §5.3 #12-3 — 자물쇠. 검증·합치기는 shared 한 벌(서버 복원과 identity 보충이 같은 규칙을 쓴다).
import { buildPathLock, mergePathLocks, normalizePathLocks, PATH_LOCK_MAX_PER_PROJECT } from '@vibisual/shared';
// §5.4 #36 — 위성줄 목록 다듬기(서버 검증과 클라 낙관 반영이 한 벌).
import { makeAppBubbleId, pushPastFile, sanitizeLinkedAgentIds, fileFaceKindOf, previewLaneOf, projectRelativePath, withWorkPreview, type PreviewLane } from '@vibisual/shared';
// §5.4 #36 (G) — 앱 노드 크기 상한(클라 손잡이와 같은 값으로 자른다).
import { APP_BUBBLE_REF_MAX, APP_CANVAS_FACE, APP_NODE_RESIZE } from '@vibisual/shared';
import type { PathLock, PathLockTarget } from '@vibisual/shared';
// §5.26 — 컨텍스트 보험 원장 타입.
import type {
  CompactMarker,
  CompactWatchState,
  CompactWorkingSet,
  FilePreimage,
  ProjectInsuranceLedger,
  SessionLedgerEntry,
  SessionLedgerIndex,
  SessionLineageHop,
  ResurrectableSession,
} from '@vibisual/shared';
import {
  INSURANCE_COMPACT_TIMEOUT_MS,
  INSURANCE_COMPACT_VERDICT_MS,
  INSURANCE_LIST_PAGE_SIZE,
  INSURANCE_SCAN_BUDGET_BYTES,
  INSURANCE_RESUME_RISK_BYTES,
  INSURANCE_RESUME_SHORTFALL_RATIO,
  INSURANCE_SUMMARY_SCAN_MAX_BYTES,
  INSURANCE_TAIL_MAX_CHARS,
  INSURANCE_WORKING_SET_MAX,
} from '@vibisual/shared';
import { COST_MAP_ACTIVE_WINDOW_MS } from '@vibisual/shared';
// §2.1 — 외부 폴더 표시 규약(요약 · 예산 · 접기 · 이름). 판정은 shared 순수 모듈 한 곳이
//   소유한다 — 서버가 트리를 세울 때와 클라이언트가 그릴 때가 같은 답을 내야 한다.
import {
  EXTERNAL_FOLDER_MAX,
  EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT,
  EXTERNAL_SUMMARY_CHIPS,
  EXTERNAL_TOP_BUDGET_DEFAULT,
  externalPlaceKeyFor,
  externalFolderMergeTarget,
  externalPromotionScore,
  normalizeExternalTopBudget,
  normalizeExternalFolderMergeDepth,
  pickPromotedExternalFolders,
  volatileFoldTarget,
  volatilePlaceOf,
  type ExternalPromotionCandidate,
} from '@vibisual/shared';
import os from 'node:os';
// §4 (설정 3층) — 에이전트 설정은 **이 버블이 정한 칸만** 저장하고 읽을 때 겹친다. 칸 비교(미설정 표기 접기)는
//   화면의 "기본값과 다름" 점과 **같은 함수**를 써야 어긋나지 않는다(shared 한 곳).
import { resolveAgentConfig, sparsifyAgentConfig, dropRetiredAgentConfigFields, hasAgentConfigOverrides, resolveAgentDefaults, resolveInheritedDefaults, backfillAgentTools, migrateCmdAgentColor } from '@vibisual/shared';
import { normalizeOrchestraSettings, normalizeOrchestraRuns, settleStaleOrchestraRuns, orchestraRunsForSnapshot, appendOrchestraRun, orchestraScorecard, orchestraSuggestions } from '@vibisual/shared';
import type { OrchestraSettings, OrchestraRun, OrchestraSummary } from '@vibisual/shared';
// §5.1 #3-4 — 세션 간 메시지·같은 파일 겹침(관찰 — 저장 ❌).
import { SESSION_MESSAGE_LINKS_MAX, SESSION_MESSAGE_LINK_LIVE_MS, SESSION_MESSAGE_PREVIEW_MAX, FILE_WRITE_OVERLAP_WINDOW_MS, FILE_WRITE_OVERLAP_PER_FILE, MAX_FILE_EDIT_PATHS } from '@vibisual/shared';
import type { SessionMessageLink, FileWriteOverlap } from '@vibisual/shared';
// §5.3 #10-5 설정 덜어내기 — 범위·기록 계약은 shared 한 곳(서버·클라가 같은 함수를 부른다).
import { normalizeConfigTrimSettings, normalizeConfigTrimRuns, configTrimRunsForSnapshot, appendConfigTrimRun } from '@vibisual/shared';
import type { ConfigTrimSettings, ConfigTrimRun, ConfigTrimSummary } from '@vibisual/shared';
// §5.5 #17-36 — 스티키 메모 상한/정화(디스크·REST 에서 온 값을 그대로 믿지 않는다).
import { reconcileCanvasMemoOwnership } from './canvasMemos.js';
import { sanitizeSessionMemos } from '@vibisual/shared';
// §7.11 — 루프백 주소 판정·추출(감지 폴백이 background 셸 밖의 서버도 회수하는 자리).
import {
  extractLoopbackUrls,
  parseLoopbackUrl,
  LOOPBACK_SNIFF_URLS_PER_BASH,
  LOOPBACK_SNIFF_PROBE_TTL_MS,
} from '@vibisual/shared';
import { EdgeManager } from './edgeManager.js';
import { repairAnswerlessTurnResults } from './turnResult.js';
import { resolveFolderShipSet } from './folderScope.js';
import { heatValueOf, isHeatBubbleType } from '@vibisual/shared';
// §5.23 접어 보기·웹 버블 묶기 — 묶는 규칙과 접힌 id 규약은 shared 한 곳이다(클라 화면과 서버 지우기가 같은 규약을 읽는다).
import {
  WEB_GROUP_OFF,
  groupWebBubbles,
  isWebGroupActive,
  normalizeWebGroupSettings,
  sameWebGroupSettings,
  webFoldAgentId,
  type WebGroupSettings,
} from '@vibisual/shared';
import { extractBashReadTargets, type BashReadTarget } from './bashReadPaths.js';
import { COMMAND_ACTIVITY_LIMITS, commandAppGroupKey, detectCommandApps, mergeCommandAppTarget } from '@vibisual/shared';
import { boundedBashEntry, restoredBashEntry, trimCommandActivity } from './commandActivityRetention.js';
import { restoreCommandDelivery } from './commandDeliveryRestore.js';
// §2.1 #3 쓰기 축 — 셸로 고친 파일도 같은 버블 경로를 탄다(추출기는 shared 순수 모듈).
import { extractBashWriteTargets, BASH_WRITE_PATH_LIMIT, BASH_WRITE_PENDING_MAX, shellDialectOfTool, type ShellWriteTarget } from '@vibisual/shared';
// §2.1 #3 — 편집 계열 도구 입력 모양은 shared 한 곳만 안다(클라 `IDE/diffTool.ts` 와 같은 파서).
import { EDIT_INPUT_TOOLS, parseEditToolObject, joinEditHunks, clampEditSide } from '@vibisual/shared';
import { extractPort, extractPortFromInlineEval, extractPortFromScriptFile, isPortAlive, resolvePreviewUrl, isProbeCommand, isVibisualLauncherCommand, isVibisualOwnPort, urlHostname } from './processChecker.js';
import { takeoverPortCommand } from './portTakeover.js';
// §7.11 — iframe 위성의 프로젝트 격리 문(생성 입구·생사 sweep·제어·열어 둔 탭이 같은 판정을 쓴다).
import type { IframeTabVerdict } from '@vibisual/shared';
import {
  judgeIframeSatellite,
  judgeIframeTab,
  originForHost,
  originOfListeners,
  readPortOwnership,
  singleProcessOwnership,
  type IframeVerdict,
  type PortOwnership,
  type PortOwnershipLookup,
  type ProcessStartInfo,
  type ServerEvidence,
} from './serverOrigin.js';
import { BackgroundShellWatcher, followActiveBackgroundShells, parseBackgroundShellResponse, scanActiveBackgroundShells, stripAnsi, type ActiveBackgroundShell } from './backgroundShellWatcher.js';
import { subAgentManager, getCmdSessionIds } from './subAgentManager.js';
import { CostMapService } from './costMap.js';
import type { CostSweepSession } from './costMap.js';
import { AuditLogService } from './auditLog.js';
import type { AuditRecordInput } from './auditLog.js';
// §5.26 — 컨텍스트 보험. 저장고(디스크 바이트)와 원장(체크포인트 색인)이 한 쌍이다.
import { InsuranceVault, fileMtime, fileSize, readSessionTitle, readTail } from './insuranceVault.js';
import { InsuranceLedgerService, capWorkingSet } from './insuranceLedger.js';
import type { CompactRecordInput, PreimageRecordInput } from './insuranceLedger.js';
import { resolveLedgerLineage } from './sessionLedger.js';
import type { SessionLedgerEditInput, SessionLedgerRecordInput, SessionLedgerRecordResult } from './sessionLedger.js';
import { buildLedgerBrief } from './sessionLedgerBrief.js';
import { diffAgainstSummary, emptyNotCarried, emptyWorkingSet, hasNotCarried, readSummaryLine, scanCompactChunk, scanRolloverTail, type FreshResurrectSource, type RolloverSource } from './compactDiff.js';
import { judgeAll as judgeCompactWatchAll } from './compactWatch.js';
import { claudeAutoCompactService } from './claudeAutoCompactService.js';
import type { CompactWatchInput } from './compactWatch.js';
import { canSendCompactTo } from './compactRequest.js';
import { projectDirForInfo } from './statePersistence.js';
import { sanitizeContiOnLoad } from './contiManager.js';
import { isShortAlive as isAgentViewShortAlive, isShortWorking as isAgentViewShortWorking, readRoster as readAgentViewRoster } from './claudeAgentViewService.js';
import { pipelineManager } from './pipelineManager.js';
import type { LocalSession } from './sessionDiscovery.js';
import { resolveSessionTitle, readLastAssistantMessage, readLastAssistantMessageByPath, readContextInfo, discoverSessions, findPidBySession, isSessionInUse, getSessionJsonlPath, listJsonlSessionIds, findEntrypointBySession, scanSessionLiveness, type SessionLiveness, isTranscriptInterrupted, hasSessionJsonlAt, carrySessionJsonlTo } from './sessionDiscovery.js';
import { readCodexContext, readCodexTokenUsage } from './codexContext.js';
import { FileFacts } from './fileFacts.js';
import { readGitLocation } from './gitLocation.js';
import { locateTranscript, locateTranscriptNow, peekContextInfo, peekSessionTurns, peekTranscriptBytes, peekUserMessages } from './transcriptWatch.js';
import { logger } from '../logger.js';
import { appStateGetRetention } from './appState.js';
import { isLiveWorktreeDir, isWorktreeUnderConstruction, noteWorktreeRoot } from './worktreeLiveness.js';
import { dbg } from './debugLog.js';
import { userDefaultsService } from './userDefaultsService.js';
// §5.10 — 폐기된 브레인 요약이 앉아 있던 스냅샷 자리를 잇는다(통폐합).
import { getAutoGoalSummary as computeAutoGoalSummary } from './autoGoalService.js';
import { autoGoalDiskRevision } from './autoGoalLifecycle.js';
import { bashProcedureOutcome, shellResultDetails } from './bashProcedureOutcome.js';
import { applyTaskEdgeStatus, type TaskEdgeStatusOptions } from './taskEdgeStatus.js';

// ─── 유틸 (순수 함수) ───

/** §9 폴더 스코프 — "하위 폴더 없음"의 공용 빈 배열(조회마다 `[]` 를 만들면 스냅샷마다 폴더 수만큼 쓰레기가 생긴다). */
const EMPTY_ID_LIST: readonly string[] = [];

/**
 * §5.14 — `sanitizePlayBubbleOnLoad`: 디스크의 플레이 버블에서 `running`/`starting` 을 내린다(버튼·레시피·좌표는 살린다).
 * 앱과 함께 죽은 프로세스의 잔상이라 살리면 아무 데도 안 붙는 "실행 중" 프리뷰가 뜬다(§3.2 왕복 함정).
 */
/**
 * 인스턴스 간 id 충돌을 막는 꼬리 — `ProjectGraph` 는 프로젝트·워크트리마다 있어 `Date.now()` + 카운터만으론 같은 밀리초에 같은 id 가 나
 * `mergeFromCheckpoint` 에서 한쪽이 조용히 사라진다. id 모양을 파싱하는 코드는 없어(세션 키 판별도 맵 조회) 꼬리를 붙여도 안전하다.
 */
function idTail(): string {
  return Math.random().toString(36).slice(2, 6);
}

/**
 * §5.4 #36 (G) — PATCH 로 온 앱 노드 한 변의 길이. 유한한 양수만 받아 `max` 로 자르고, 못 받으면 `null`(칸을 안 건드린다).
 * 하한은 형태마다 달라 그리는 쪽이 자른다.
 */
function appBubbleDimension(value: unknown, max: number): number | null {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Math.min(max, value);
}

function sanitizePlayBubbleOnLoad(bubble: PlayBubble): PlayBubble {
  const { url: _url, port: _port, attached: _attached, error: _error, ...rest } = bubble;
  return { ...rest, status: 'idle', previewOpen: false };
}

/** §5.15 — 디스크의 스펙 정규화. 구버전·손상 체크포인트에서 빠졌을 필드만 채운다(`items` → 빈 배열, `bodyRevision` → 0). 사람이 쓴 문장은 자르지 않는다. */
function sanitizeSpecDocOnLoad(doc: SpecDoc): SpecDoc {
  return {
    ...doc,
    title: typeof doc.title === 'string' ? doc.title : '',
    body: typeof doc.body === 'string' ? doc.body : '',
    items: Array.isArray(doc.items) ? doc.items.filter((it) => it && typeof it.id === 'string') : [],
    bodyRevision: typeof doc.bodyRevision === 'number' ? doc.bodyRevision : 0,
  };
}

/** §5.16 — 디스크의 리뷰 정규화. 빠졌을 필드만 채우고 사람이 쓴 반려 사유는 자르지 않는다(판단 근거가 조용히 사라진다). */
function sanitizeReviewRequestOnLoad(req: ReviewRequest): ReviewRequest {
  const status: ReviewRequestStatus =
    req.status === 'approved' || req.status === 'rejected' || req.status === 'held' ? req.status : 'pending';
  return {
    ...req,
    files: Array.isArray(req.files) ? req.files.filter((f) => f && typeof f.path === 'string') : [],
    diff: typeof req.diff === 'string' ? req.diff : '',
    status,
    decisions: Array.isArray(req.decisions) ? req.decisions.filter((d) => d && typeof d.id === 'string') : [],
  };
}

/** §5.18 — 변형이 흔드는 설정 축만 남긴다(없는 키는 기준 에이전트 설정에서). 빈 문자열은 필드째 뺀다 — 빈 값으로 덮으면 기준 설정의 모델이 사라진다. */
function sanitizeLabVariantConfig(cfg: LabVariantConfig | undefined): LabVariantConfig {
  const out: LabVariantConfig = {};
  if (!cfg) return out;
  if (typeof cfg.model === 'string' && cfg.model.trim() !== '') out.model = cfg.model.trim();
  if (typeof cfg.effort === 'string' && cfg.effort.trim() !== '') out.effort = cfg.effort.trim();
  if (typeof cfg.permissionMode === 'string' && cfg.permissionMode.trim() !== '') {
    out.permissionMode = cfg.permissionMode.trim();
  }
  if (typeof cfg.maxTurns === 'number' && Number.isFinite(cfg.maxTurns) && cfg.maxTurns > 0) {
    out.maxTurns = Math.floor(cfg.maxTurns);
  }
  if (typeof cfg.rulesAppend === 'string' && cfg.rulesAppend.trim() !== '') {
    out.rulesAppend = cfg.rulesAppend.slice(0, LAB_RULES_APPEND_MAX);
  }
  return out;
}

/** §5.18 — 디스크의 랩 정규화. `running` 잔상을 내린다(플레이 버블과 같은 규율). 사람이 쓴 과제·측정 결과는 손대지 않는다. */
function sanitizeLabRunOnLoad(run: LabRun): LabRun {
  const variants: LabVariant[] = Array.isArray(run.variants)
    ? run.variants
      .filter((v) => v && typeof v.id === 'string')
      .map((v) => {
        const result = v.result;
        if (!result) return { ...v, config: sanitizeLabVariantConfig(v.config) };
        // 재시작 직후에 도는 변형은 없다 — 끊긴 것으로 표시해 표가 거짓말하지 않게 한다.
        const status = result.status === 'running' || result.status === 'pending' ? 'stopped' : result.status;
        return { ...v, config: sanitizeLabVariantConfig(v.config), result: { ...result, status } };
      })
    : [];
  const hasResult = variants.some((v) => v.result !== undefined);
  return {
    ...run,
    title: typeof run.title === 'string' ? run.title : '',
    task: typeof run.task === 'string' ? run.task : '',
    variants,
    status: hasResult ? 'done' : 'draft',
  };
}

/** §5.20 — 디스크의 선반 정규화. `running` 잔상을 내리고, 아이콘·색은 고정 목록 안으로 되돌린다(옛 값·손으로 고친 체크포인트가 아무 글리프나 그리지 못하게). */
function sanitizeShelfBubbleOnLoad(bubble: ShelfBubble): ShelfBubble {
  const items: ShelfItem[] = Array.isArray(bubble.items)
    ? bubble.items
      .filter((i) => i && typeof i.id === 'string')
      .slice(0, SHELF_MAX_ITEMS)
      .map((i) => {
        const kind: ShelfItemKind = i.kind === 'prompt' ? 'prompt' : 'command';
        const run = i.lastRun;
        const next: ShelfItem = {
          ...i,
          kind,
          icon: normalizeShelfIcon(i.icon, kind),
          color: normalizeShelfColor(i.color),
        };
        // 재시작 직후에 도는 항목은 없다 — 끊긴 것으로 표시한다.
        if (run && run.status === 'running') {
          next.lastRun = { ...run, status: 'failed', error: run.error ?? 'interrupted by restart' };
        }
        return next;
      })
    : [];
  return {
    ...bubble,
    title: typeof bubble.title === 'string' ? bubble.title : '',
    items,
  };
}
/**
 * §2.4 — 디스크에서 올라온 `active`/`completed` 잔상을 내린다(앱과 함께 죽은 세션의 것). 파일·폴더도 빼지 마라 —
 * `isAlive` 5분 TTL 도 통과해(active 는 늘 alive) 펄스 링을 단 채 영영 남는다. 레거시 `awaiting_input` 도 여기서(유니온에서 빠져 raw 비교).
 */
function demoteStaleActivityOnLoad(bubble: BubbleData): void {
  if (
    bubble.status === 'active'
    || bubble.status === 'completed'
    || (bubble.status as string) === 'awaiting_input'
  ) {
    bubble.status = 'idle';
    bubble.fadeStartedAt = undefined;
  }
}

function hashString(str: string): number {
  let hash = 5381;
  for (let i = 0; i < str.length; i++) {
    hash = ((hash << 5) + hash + str.charCodeAt(i)) >>> 0;
  }
  return hash;
}

/**
 * 노드/프로젝트 Map 키 — 슬래시 통일 + 끝 슬래시 제거 + 그 플랫폼이 실제로 무시할 때만 소문자(정책은 `shared/pathCase.ts`).
 * 무조건 접으면 Linux 에서 `Feature-X`·`feature-x` 두 프로젝트가 한 키로 뭉개져 한쪽이 조용히 덮인다.
 */
function normalize(filePath: string): string {
  return foldCase(filePath.replace(/\\/g, '/').replace(/\/+$/, ''));
}

/**
 * §5.11 정독 게이트 — 설정 맵의 키는 경로다(표시명은 basename 충돌 때 바뀔 수 있어 손으로 정한 설정을 잃는다).
 * 케이스는 `pathKey` 가 그 플랫폼이 무시할 때만 접는다(linux 에서 접으면 케이스만 다른 두 프로젝트가 설정을 나눠 쓴다).
 */
function specSettingsKey(projectPath: string): string {
  return pathKey(path.resolve(projectPath));
}

/** 프로젝트 탭 이름 — `path.basename` 이 `''` 인 경로(`'/'`·`'C:/'`)는 경로 자체를 적는다(빈 이름이면 배지만 뜬 탭이 된다 — 실측: mac). */
function projectDisplayName(cwd: string): string {
  const slashed = cwd.replace(/\\/g, '/');
  return path.basename(slashed) || slashed || cwd;
}

/**
 * 이미 정규화된 상대 경로를 `normalize()` 결과와 맞물리게 접는다.
 * 노드 키를 만드는 자리에서만 쓴다(확장자·검색어 소문자화와 혼동 금지).
 */
function foldCase(s: string): string {
  return CASE_INSENSITIVE_FS ? s.toLowerCase() : s;
}

/** cwd + 상대경로를 합쳐 `..`/`.` 까지 접는다 — `normalize()` 만 쓰면 `..\\foo` 같은 입력(Grep `..\\TEST\\xxx`)이 가짜 `..` 폴더 버블로 박힌다. */
function resolveRelative(cwd: string, relPath: string): string {
  const joined = `${cwd}/${relPath}`.replace(/\\/g, '/');
  return foldCase(path.posix.normalize(joined).replace(/\/+$/, ''));
}

/**
 * diff 한 쪽을 디스크에서 읽는다(`Write` 사전 본문·§2.1 #3 공용). 거대 파일은 앞부분만(훅 경로가 막히지 않게 — `clampDiffSide` 가 어차피 자른다), 못 읽으면 `null`.
 * `rejectBinary` 면 NUL 이 보이면 `null` — 리다이렉트가 바이너리를 향해도 이력에 쓰레기가 안 남게(`Write` 는 안 켠다).
 */
function readDiffSideFromDisk(rawPath: string, opts?: { rejectBinary?: boolean }): string | null {
  try {
    const fsPath = rawPath.replace(/[\\/]/g, path.sep);
    const st = fs.existsSync(fsPath) ? fs.statSync(fsPath) : null;
    if (!st || !st.isFile()) return null;
    const cap = MAX_WRITE_DIFF_BYTES + 64;
    let text: string;
    if (st.size <= cap) {
      text = fs.readFileSync(fsPath, 'utf8');
    } else {
      const fd = fs.openSync(fsPath, 'r');
      try {
        const buf = Buffer.allocUnsafe(cap);
        const read = fs.readSync(fd, buf, 0, cap, 0);
        text = buf.toString('utf8', 0, read);
      } finally {
        fs.closeSync(fd);
      }
    }
    if (opts?.rejectBinary && text.includes('\0')) return null;
    return text;
  } catch {
    return null; // 바이너리/권한/인코딩 실패 → 판정 불가
  }
}

/**
 * §3.6 — 사후 이벤트인가. `PostToolUseFailure` 도 사후다(끝난 도구이고 파일은 중간까지 바뀌었을 수 있다).
 * 판정은 이 한 곳 — 흩어지면 새 종료류 이벤트가 늘 때 한쪽만 고쳐진다.
 */
function isPostToolPhase(payload: HookEventPayload): boolean {
  return payload.hook_event_name === 'PostToolUse' || payload.hook_event_name === 'PostToolUseFailure';
}

/**
 * §5.1 #2-1 (F) ① — 한 sub 의 **지금 앱 작업**. `nodeIds` 는 이 인스턴스에 실재하는 앱 노드, `since` 는 그 작업 명령이
 * 나간 시각(작업 폴더 훑기가 "그 뒤에 생긴 파일"을 가르는 기준 — 모르면 0 이고 훑지 않는다).
 */
interface AppWorkContext {
  readonly subId: string;
  readonly nodeIds: readonly string[];
  readonly commandId: string | null;
  readonly since: number;
}

/**
 * normalize() 결과가 절대 경로인지(Windows 드라이브 또는 POSIX root). 드라이브 문자는 대소문자를 가리지 않는다 —
 * `normalize()` 가 소문자로 접지 않으므로 소문자만 보면 대소문자 구분 FS 에서 `C:/…` 를 상대경로로 오판한다.
 */
function isAbsoluteNormalized(normalizedPath: string): boolean {
  return /^[a-zA-Z]:\//.test(normalizedPath) || normalizedPath.startsWith('/');
}

interface GitProjectLocation {
  repositoryRoot: string;
  worktreeParent: { parentPath: string; worktreeName: string } | null;
}

const gitProjectLocations = new Map<string, GitProjectLocation | null>();

/**
 * cwd 가 linked 워크트리인지 판정해 메인 워크트리 경로를 낸다(cwd 단위 캐시). `--isolation worktree` 는 repo 밖에도 만들어
 * 경로 패턴만으론 부모를 잘못 잡는다(작업이 `(ext)` 고아로 뜬다). `--show-toplevel` ≠ `--git-common-dir` 의 부모이면 linked.
 */
function gitProjectLocation(cwd: string): GitProjectLocation | null {
  const key = normalize(cwd);
  const cached = gitProjectLocations.get(key);
  if (cached !== undefined) return cached;
  let result: GitProjectLocation | null = null;
  try {
    // §9 (E) ① — 파일로 먼저 읽는다. git 은 파일만으로 못 정할 때만 띄운다(`undefined`).
    const read = readGitLocation(cwd);
    const [topRaw, commonRaw] = read === undefined
      ? execFileSync(
        'git',
        ['-C', cwd, 'rev-parse', '--path-format=absolute', '--show-toplevel', '--git-common-dir'],
        { windowsHide: true, timeout: 3000, stdio: ['ignore', 'pipe', 'ignore'] },
      ).toString().split('\n').map((s) => s.trim()).filter(Boolean)
      : read ? [read.toplevel, read.commonDir] : [];
    if (topRaw && commonRaw) {
      const wtRoot = normalize(topRaw);
      result = { repositoryRoot: topRaw.replace(/\\/g, '/'), worktreeParent: null };
      // linked 워크트리의 common-dir 은 `<메인repo>/.git` → 부모 = 그 디렉토리.
      // 메인 워크트리면 common-dir 이 `<repo>/.git` 이고 toplevel==repo 라 부모가 자기 자신 → 워크트리 아님.
      const commonDir = normalize(commonRaw);
      const mainRoot = normalize(path.dirname(commonRaw));
      if (/(^|\/)\.git$/.test(commonDir) && mainRoot && mainRoot !== wtRoot) {
        result.worktreeParent = { parentPath: mainRoot, worktreeName: path.basename(wtRoot) };
      }
    }
  } catch { /* git 없음 / repo 아님 — 워크트리 아님으로 처리 */ }
  gitProjectLocations.set(key, result);
  return result;
}

export function resolveGitWorktreeParent(cwd: string): GitProjectLocation['worktreeParent'] {
  return gitProjectLocation(cwd)?.worktreeParent ?? null;
}

/** Restoring checkpoints precedes worktree detection. Walk local markers without spawning Git during startup. */
function repositoryRootForFolder(cwd: string): string | undefined {
  const known = gitProjectLocations.get(normalize(cwd));
  if (known !== undefined) return known?.repositoryRoot;
  if (!path.isAbsolute(cwd)) return undefined;
  try {
    let dir = path.resolve(cwd);
    for (;;) {
      const marker = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false });
      if (marker?.isDirectory() || marker?.isFile()) return dir.replace(/\\/g, '/');
      const parent = path.dirname(dir);
      if (parent === dir) return undefined;
      dir = parent;
    }
  } catch { return undefined; }
}

function withRepositoryRoot(info: ProjectInfo): ProjectInfo {
  if (!info?.path) return info;
  const root = repositoryRootForFolder(info.path);
  // 등록·복원이 모두 여기를 지난다 — 패턴 밖 워크트리 뿌리를 죽음 판정기에 알린다. 복원 때는 지워진 뒤라
  //   새로 잰 뿌리가 부모로 떨어지므로 저장돼 있던 값도 함께 넘긴다(부모를 품는 후보는 `worktreeRootOf` 가 버린다).
  //   뿌리는 `.git` 이 있던 `repositoryRoot` 만 — 프로젝트 경로(하위 폴더)를 넣으면 살아 있는 워크트리가 죽음으로 읽힌다.
  if (info.parentProjectPath) {
    for (const candidate of [info.repositoryRoot, root]) {
      if (!candidate) continue;
      const wtRoot = worktreeRootOf({ ...info, repositoryRoot: candidate }, HOST_PLATFORM);
      if (wtRoot && samePath(wtRoot, candidate)) noteWorktreeRoot(wtRoot);
    }
  }
  if (root === info.repositoryRoot) return info;
  const updated = { ...info };
  if (root) updated.repositoryRoot = root;
  else delete updated.repositoryRoot;
  return updated;
}

interface DetectedWorktree {
  parentPath: string;
  worktreeName: string;
  parentAbsPath?: string;
  /** 워크트리 뿌리(`normalize()` 결과). cwd 가 그 안 하위 폴더여도 뿌리다 — 등록 단위는 언제나 뿌리(§5.7 #26). */
  worktreeRoot: string;
  /** git 이 돌려준 뿌리(실제 대소문자 표기). 경로 패턴으로 알아본 것엔 없다. */
  worktreeRootPath?: string;
}

/**
 * worktree cwd 감지 — ① `.claude/worktrees/<name>` 경로 패턴(git 없는 핫패스) ② 빗나가면 `git rev-parse`. 입력은 `normalize()` 결과.
 * `parentAbsPath` 가 있으면 prefix 로 자르지 말고 그 절대경로로 부모를 등록한다.
 */
function detectWorktree(normalizedCwd: string): DetectedWorktree | null {
  const m = normalizedCwd.match(/^(.+?)\/\.claude\/worktrees\/([^/]+)\/?$/);
  if (m) return { parentPath: m[1]!, worktreeName: m[2]!, worktreeRoot: normalizedCwd.replace(/\/+$/, '') };
  const loc = gitProjectLocation(normalizedCwd);
  const git = loc?.worktreeParent;
  if (loc && git) {
    return { ...git, parentAbsPath: git.parentPath, worktreeRoot: normalize(loc.repositoryRoot), worktreeRootPath: loc.repositoryRoot };
  }
  return null;
}

/**
 * 정규화된 조상 경로를 원본 경로의 표기(대소문자)로 되돌린다 — 등록된 경로가 탭·패널에 그대로 보인다.
 * 원본이 그 조상 아래가 아니면(링크·유니코드 접기로 길이가 어긋남) 정규화 값 그대로.
 */
function originalCaseAncestor(originalPath: string, normalizedAncestor: string): string {
  const head = originalPath.replace(/\\/g, '/').slice(0, normalizedAncestor.length);
  return normalize(head) === normalizedAncestor ? head : normalizedAncestor;
}

/** 도구별 파일 경로 추출 — 이 표에 없는 도구는 캔버스에 없다. §2.1 #3 — `AUDIT_WRITE_TOOLS`·`DIFF_INPUT_TOOLS` 와 도구를 맞춘다(빠지면 감사엔 남고 지도엔 안 그려진다). */
const FILE_PATH_KEYS: Record<string, readonly string[]> = {
  Read: ['file_path'],
  Write: ['file_path'],
  Edit: ['file_path'],
  MultiEdit: ['file_path'],
  // 후보가 둘인 유일한 도구 — 정규 칸은 `notebook_path` 지만 `file_path` 로 오는 호출도 있다.
  // 후보 목록을 두는 이유가 이것 하나다(shared `parseEditToolObject` 의 폴백과 같은 순서).
  NotebookEdit: ['notebook_path', 'file_path'],
  Grep: ['path'],
  Glob: ['path'],
};

/** Grep/Glob의 path는 보통 디렉토리 — 파일 취급하면 (ext) 레이블/타입이 꼬인다. */
const DIRECTORY_PATH_TOOLS = new Set(['Grep', 'Glob']);

function extractFilePath(
  toolInput: Record<string, unknown>,
  toolName: string,
): string | null {
  const keys = FILE_PATH_KEYS[toolName];
  if (!keys) return null;
  for (const key of keys) {
    const raw = toolInput[key];
    if (typeof raw === 'string') return normalize(raw);
  }
  return null;
}

/** tool_response에서 Bash 출력 텍스트 추출 */
function extractBashOutput(response: Record<string, unknown> | undefined): string {
  if (!response) return '';
  // content 배열 형태: [{ type: 'text', text: '...' }]
  const content = response['content'];
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const item of content) {
      if (typeof item === 'object' && item !== null && 'text' in item) {
        const text = (item as Record<string, unknown>)['text'];
        if (typeof text === 'string') texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  // stdout/stderr 형태
  const stdout = response['stdout'];
  const stderr = response['stderr'];
  const parts: string[] = [];
  if (typeof stdout === 'string' && stdout) parts.push(stdout);
  if (typeof stderr === 'string' && stderr) parts.push(`[stderr] ${stderr}`);
  if (parts.length > 0) return parts.join('\n');
  // 단순 문자열
  if (typeof response['output'] === 'string') return response['output'];
  return '';
}

/** tool_response 에서 텍스트 본문을 관대하게 추출 (Grep/Glob 등 — content 가 string 인 경우 포함). */
function extractToolText(response: Record<string, unknown> | undefined): string {
  if (!response) return '';
  const content = response['content'];
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const texts: string[] = [];
    for (const item of content) {
      if (typeof item === 'string') { texts.push(item); continue; }
      if (typeof item === 'object' && item !== null && 'text' in item) {
        const text = (item as Record<string, unknown>)['text'];
        if (typeof text === 'string') texts.push(text);
      }
    }
    if (texts.length > 0) return texts.join('\n');
  }
  for (const key of ['stdout', 'output', 'text', 'result']) {
    const v = response[key];
    if (typeof v === 'string' && v) return v;
  }
  return '';
}

/**
 * Grep/Glob 폴더 호출의 tool_response 에서 결과 파일 절대경로를 뽑는다(§2.1 — 줄당 경로 또는 줄 앞 path 토큰).
 * 경로는 cwd 또는 `folderAbs` 기준이라 두 base 로 풀되, 디스크에 실재하고 `folderAbs` 하위인 파일만 받는다(잘못된 base 의 가짜 경로 배제).
 */
function extractDirToolFiles(
  toolResponse: Record<string, unknown> | undefined,
  cwd: string | undefined,
  folderAbs: string,
  limit: number,
): string[] {
  if (limit <= 0) return [];
  const folderNorm = normalize(folderAbs);
  const bases = [folderAbs, cwd].filter((b): b is string => !!b);
  if (bases.length === 0) return [];
  const out: string[] = [];
  const seen = new Set<string>();
  let documentCount = 0;

  // Claude Code Grep `files_with_matches` / Glob 의 실제 tool_response 는
  // `{filenames: string[], numFiles, mode?, truncated?, durationMs?}` 구조 — 텍스트 파싱 전에 우선 사용.
  // 절대경로(또는 cwd 기준 상대경로)로 들어오므로 text 파싱과 동일한 검증(폴더 하위 + 실존)을 거친다.
  const structured = toolResponse?.['filenames'];
  if (Array.isArray(structured)) {
    for (const raw of structured) {
      if (typeof raw !== 'string' || !raw) continue;
      const candidate = raw.replace(/\\/g, '/');
      const preview = isPreviewBundleFile(candidate);
      if (!preview && documentCount >= limit) continue;
      for (const base of bases) {
        let resolved: string;
        try { resolved = path.resolve(base, candidate); } catch { continue; }
        const norm = normalize(resolved);
        if (norm === folderNorm || !norm.startsWith(`${folderNorm}/`)) continue;
        if (seen.has(norm)) break;
        let isFile = false;
        try { isFile = fs.statSync(resolved).isFile(); } catch { isFile = false; }
        if (!isFile) continue;
        seen.add(norm);
        out.push(norm);
        if (!preview) documentCount += 1;
        break;
      }
    }
    return out;
  }

  // 텍스트 fallback — Grep `content`/`count` 모드 또는 legacy `content: string` 응답.
  const text = extractToolText(toolResponse);
  if (!text) return [];
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line) continue;
    if (/^Found \d+ (files?|matches?)$/i.test(line)) continue;
    if (/^No files found$/i.test(line)) continue;
    // content(`path:line:text`) / count(`path:count`) 모드 → 선두 path 토큰만
    let candidate = line;
    const contentM = line.match(/^(.+?):\d+:/);
    const countM = line.match(/^(.+?):\d+$/);
    if (contentM) candidate = contentM[1]!;
    else if (countM) candidate = countM[1]!;
    candidate = candidate.trim().replace(/\\/g, '/');
    if (!candidate) continue;
    const preview = isPreviewBundleFile(candidate);
    if (!preview && documentCount >= limit) continue;
    // 두 base 로 해석 → folderAbs 하위 + 실존 파일인 첫 결과 채택
    for (const base of bases) {
      let resolved: string;
      try {
        resolved = path.resolve(base, candidate);
      } catch {
        continue;
      }
      const norm = normalize(resolved);
      if (norm === folderNorm || !norm.startsWith(`${folderNorm}/`)) continue;
      if (seen.has(norm)) break;
      let isFile = false;
      try {
        isFile = fs.statSync(resolved).isFile();
      } catch {
        isFile = false;
      }
      if (!isFile) continue;
      seen.add(norm);
      out.push(norm);
      if (!preview) documentCount += 1;
      break;
    }
  }
  return out;
}

/** §2.1 #3 — Bash 로 읽은 경로에 붙일 도구 이름. `READ_TOOLS` 에 속해야 엣지가 읽기 방향으로 선다. */
const BASH_READ_TOOL_NAME = 'Read';

/** §2.1 #3 쓰기 축 — Bash 로 고친 경로에 붙일 도구 이름. `READ_TOOLS` **밖**이라 엣지가 쓰기 방향으로 선다. */
const BASH_WRITE_TOOL_NAME = 'Write';

/** §5.1 #1-1 (E) — 폴더를 준 셸 검색(`grep -r`·`rg`·`Select-String`)에 붙일 도구 이름. Grep 도구와 같은 길(읽기 방향 · 폴더 읽기). */
const BASH_SEARCH_TOOL_NAME = 'Grep';

/** §5.25 (O) — 세션이 대화에 내건 파일에 붙일 도구 이름. 셸 읽기와 같이 읽기 방향이다. */
const PRESENTED_TOOL_NAME = 'Read';

/** §5.25 (O) — 내건 파일의 주인. 훅 라우트는 본문을, 스트림 경로는 세션·sub 만 넘긴다. */
export type PresentedFileOwner = Pick<HookEventPayload, 'session_id'>
  & Partial<Pick<HookEventPayload, 'cwd' | '_vibisualSubAgentId' | '_vibisualOwnerTermId'>>;

/**
 * 외부 노드 키의 표식 — `<wtPrefix>__ext__<절대경로>`. 키 조립·해체가 한 자리에서 나오게 한다. 값은 shared 가 정본이다 —
 * §5.1 #2-1 (D) 같은 종류 묶음(`planKindBundles`)이 이 키와 화면의 경로를 같은 자로 잰다.
 */
const EXT_KEY_MARK = EXTERNAL_NODE_KEY_MARK;

/** §5.23 — 도메인 버블에 붙일 도구 이름. `READ_TOOLS` 에 속해야 엣지가 읽기 방향(도메인 → 에이전트)으로 선다. */
const WEB_READ_TOOL_NAME = 'Read';

/** 접합(junction) 외부 폴더에 찍힐 도구 이름 — 에이전트가 직접 만진 자리가 아니다. */
const EXTERNAL_JUNCTION_TOOL = 'Folder';

/**
 * §2.1 (D) — 알려진 자리 사전의 바깥 사실(홈·임시·플랫폼). shared 순수 모듈엔 인자로 넘긴다(함수 안에서 플랫폼을 읽으면 그 분기는 검증되지 않는다).
 * 프로세스 수명 동안 불변이라 한 번만 읽는다(rebuild 는 훅 경로다).
 */
const EXTERNAL_PLACE_CTX = {
  home: os.homedir().replace(/\\/g, '/'),
  temp: os.tmpdir().replace(/\\/g, '/'),
  platform: HOST_PLATFORM,
} as const;

/**
 * §5.1 #1-1 (A) — 셸 도구는 `Bash`·`PowerShell` 둘(shared `SHELL_TOOL_NAMES` 와 같은 목록). Windows 는 PowerShell 이 주 셸이라(공식 문서)
 * 빠지면 그 명령의 이력·버블·서버 감지·보험 사본이 다 사라진다. 새 버블 종류 없이 같은 `bash` 위성(숨김)·이력에 남는다.
 */
const SPECIAL_TOOL_TYPES: Record<string, BubbleType> = {
  Bash: 'bash',
  PowerShell: 'bash',
};

/** Bash 명령어 + 선택적 로그 텍스트로 프론트엔드/백엔드 서버 판별 */
function detectServerKind(command: string, logText?: string): ServerKind {
  const haystack = (command + ' ' + (logText ?? '')).toLowerCase();
  for (const pattern of FRONTEND_SERVER_PATTERNS) {
    if (haystack.includes(pattern)) return 'frontend';
  }
  return 'backend';
}

/** §7.11 — iframe 위성 dedup 키 = 포트 문자열(host alias·경로·쿼리 무시 — 한 프로젝트 안에서 포트가 서버를 유일하게 가리킨다). 파싱 실패면 null. */
function iframePortKey(url: string | undefined): string | null {
  if (!url) return null;
  try {
    const u = new URL(url);
    return u.port || (u.protocol === 'https:' ? '443' : '80');
  } catch {
    return null;
  }
}

/** §7.11 / §3.5 — "우리가 방금 띄웠다" 기록의 부팅 유예. 포트가 끝내 안 열리면 이만큼 뒤에 버린다(셸 출력 감시 상한 `MAX_POLL_DURATION_MS` 3분과 같은 리듬). */
const IFRAME_LAUNCH_CLAIM_BOOT_MS = 180_000;

/** §7.11 / §3.5 — iframe 위성 입구(`createIframeSatellite`)의 판정 옵션. 판정이 비동기일 수 있어 짝 ServerEntry 등록은 `onPlaced` 로 넘긴다(거절된 위성에 entry 만 남지 않게). */
interface IframeSatelliteGate {
  /** 이 위성의 우리 쪽 증거. 생략 = `launch`(백그라운드 셸 경로들 — 우리 셸이 띄웠다). */
  evidence?: ServerEvidence;
  /** 위성이 서 있게 됐을 때(새로 만들었거나 이미 있었을 때) — 인자 = 위성 주소. */
  onPlaced?: (url: string) => void;
  /** 소속 판정이 서지 않아 만들지 않았을 때. */
  onRejected?: () => void;
}

// §4 (설정 3층) — 도구 목록 백필은 shared `backfillAgentTools` 한 곳이다 — 전역 프리셋이 빠지면 판올림 전 목록이 신규 에이전트 전부의 상한이 된다(실측 11/48).

/** §5.5 #17-17 — 디스크의 세션 목표 정규화(복원·병합 공용). 빠진 필드를 채우고 퍼센트·이력 길이를 조인다(손상 파일 하나가 UI 게이지를 망치지 않게). */
function normalizeSessionGoal(goal: SessionGoal): SessionGoal {
  const history: SessionGoalProgress[] = Array.isArray(goal.history)
    ? goal.history.filter((h): h is SessionGoalProgress => !!h && typeof h.at === 'number')
    : [];
  // 구판 체크포인트에는 steps 가 없다(빈 배열로).
  const steps: SessionGoalStep[] = Array.isArray(goal.steps)
    ? goal.steps
        .filter((s): s is SessionGoalStep => !!s && typeof s.text === 'string')
        .slice(0, SESSION_GOAL_STEPS_MAX)
        // §5.5 #17-17 ⑰(a) — 행 표식은 `true` 만 뜻이 있다. 손상된 파일의 `"yes"` 같은 값이 참으로 읽히면
        //   목록이 통째로 한 행이 된다.
        .map((s) => {
          if (s.parallel === true || s.parallel === undefined) return s;
          const { parallel: _bad, ...rest } = s;
          return rest;
        })
    : [];
  // §5.5 #17-17 ⑰(c) — 변천 기록. 구판 파일에는 없다(키를 만들지 않는다) · 상한으로 조인다.
  const pastTexts = Array.isArray(goal.pastTexts)
    ? goal.pastTexts
        .filter((t): t is string => typeof t === 'string' && t.trim().length > 0)
        .slice(-SESSION_GOAL_PAST_TEXT_MAX)
    : [];
  const { pastTexts: _rawPast, ...base } = goal;
  return {
    ...base,
    // 구판에는 authoredBy 가 없다 — 세션 소유(자동 관리)로 본다.
    authoredBy: goal.authoredBy === 'user' ? 'user' : 'session',
    steps,
    // 단계가 있으면 저장된 숫자를 믿지 않고 체크리스트에서 다시 센다(둘이 어긋난 파일 방어).
    percent: steps.length > 0
      ? deriveGoalPercent(steps)
      : Math.max(0, Math.min(100, Math.round(goal.percent ?? 0))),
    status: goal.status ?? 'active',
    history: history.slice(Math.max(0, history.length - SESSION_GOAL_HISTORY_MAX)),
    revision: typeof goal.revision === 'number' ? goal.revision : 0,
    ...(pastTexts.length > 0 ? { pastTexts } : {}),
  };
}

/** §5.5 #17-17 ⑰(c) — 목표 문장이 바뀔 때 옛 문장을 변천 기록에 붙인다(상한을 넘으면 앞부터). 모든 경로(세션·사용자·새 명령)가 이 한 곳을 지난다 — 따로 쌓으면 기록에 구멍이 난다. */
function pushPastText(prev: SessionGoal | undefined, oldText: string): string[] | undefined {
  const cur = prev?.pastTexts ?? [];
  const trimmed = oldText.trim();
  if (!trimmed) return cur.length > 0 ? cur : undefined;
  const next = [...cur, trimmed];
  return next.slice(Math.max(0, next.length - SESSION_GOAL_PAST_TEXT_MAX));
}

/** §5.5 #17-17 — 세션 명령에서 목표 머리글 한 줄을 뽑는다(자동 생성 전용 · 사이드바 폭 w-52 에 맞춘다). */
function summarizeGoalSeed(command: string): string {
  const flat = command.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  return flat.length > GOAL_SEED_MAX ? `${flat.slice(0, GOAL_SEED_MAX).trimEnd()}…` : flat;
}

/** 자동 생성 목표 머리글의 최대 길이 — 사용자가 적거나 에이전트가 다듬은 문장에는 적용되지 않는다. */
const GOAL_SEED_MAX = 200;

/** 활성 에이전트 id 집합 메모의 벽시계 상한(ms) — 스냅샷 한 벌을 짓는 동안만 재사용하고 그 밖에서는 다시 센다(스냅샷 캐시 TTL 보다 늘 짧게). */
const ACTIVE_AGENT_MEMO_MS = 50;

/** §5.5 #17-17 — 체크리스트에서 퍼센트 파생(`done/전체`). 단계가 없으면 0. */
function deriveGoalPercent(steps: SessionGoalStep[]): number {
  if (steps.length === 0) return 0;
  const done = steps.filter((s) => s.status === 'done').length;
  return Math.round((done / steps.length) * 100);
}

/** §5.5 #17-17 ⑧ — 본문이 같은 기존 단계의 id 를 재사용해 다시 세운다(통째로 다시 보내도 체크박스가 튀지 않게). 같은 본문이 여럿이면 앞에서부터 하나씩. */
function rebuildGoalSteps(
  prev: SessionGoalStep[],
  incoming: GoalStepInput[],
  now: number,
): SessionGoalStep[] {
  const pool = new Map<string, SessionGoalStep[]>();
  for (const p of prev) {
    const list = pool.get(p.text);
    if (list) list.push(p);
    else pool.set(p.text, [p]);
  }
  const out: SessionGoalStep[] = [];
  for (const raw of incoming.slice(0, SESSION_GOAL_STEPS_MAX)) {
    const text = (raw?.text ?? '').trim().slice(0, SESSION_GOAL_STEP_TEXT_MAX);
    if (!text) continue;
    const status: SessionGoalStepStatus =
      raw.status === 'done' || raw.status === 'in_progress' ? raw.status : 'pending';
    // §5.5 #17-17 ⑪(a)(e) — 에이전트가 실어 보낸 종류·확신은 그대로 받는다(없으면 재사용분 유지).
    const kind = typeof raw.kind === 'string' && raw.kind.trim() ? raw.kind.trim().slice(0, 40) : undefined;
    const confidence = raw.confidence === 'low' || raw.confidence === 'high' ? raw.confidence : undefined;
    const reuse = pool.get(text)?.shift();
    const step: SessionGoalStep = reuse
      ? {
          ...reuse,
          status,
          updatedAt: reuse.status === status ? reuse.updatedAt : now,
          ...(kind ? { kind } : {}),
          ...(confidence ? { confidence } : {}),
        }
      : {
          id: `gs-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
          text,
          status,
          updatedAt: now,
          ...(kind ? { kind } : {}),
          ...(confidence ? { confidence } : {}),
        };
    // §5.5 #17-17 ⑰(b) — 행 표식. **안 실어 보냈으면(undefined) 같은 본문의 이전 값을 물려받는다** —
    //   사용자가 나란히 놓은 것이 표식을 모르는 신고 한 번에 도로 세로 한 줄이 되면 안 된다.
    //   `false` 는 명시 해제(JSON 으로만 낼 수 있다 — 블록 문법에는 "떼기" 표식이 없다).
    if (raw.parallel === true) step.parallel = true;
    else if (raw.parallel === false) delete step.parallel;
    out.push(step);
  }
  // §5.5 #17-17 ⑪(d) — 사용자가 끼워 넣은 단계는 세션 목록에 없어도 지우지 않는다.
  return mergeGoalSteps(out, prev);
}

/**
 * §5.5 #17-17 — 바깥(REST 체·블록 파서·계획 훅)에서 들어오는 단계 한 줄의 모양.
 * `parallel` 은 3값이다 — `true` 붙임 · `false` 뗌 · 없음 = 이전 값 유지(⑰(b)).
 */
type GoalStepInput = {
  text: string;
  status?: SessionGoalStepStatus;
  kind?: string;
  confidence?: 'high' | 'low';
  parallel?: boolean;
};

/** 단계 목록이 실질적으로 같은가(본문·순서·상태·행 표식). §5.5 #17-17 ⑰(b) — 행 표식만 바뀌어도 "바뀜"이다(같다고 하면 `∥` 를 붙여도 화면이 그대로다). */
function sameGoalSteps(a: SessionGoalStep[], b: SessionGoalStep[]): boolean {
  if (a.length !== b.length) return false;
  return a.every((s, i) => s.text === b[i]?.text && s.status === b[i]?.status && !!s.parallel === !!b[i]?.parallel);
}

/** `<root>/.vibisual/dev-server.json` 를 cwd 기준으로 위로 탐색하여 읽는다. */
function readDevServerMarker(
  startCwd: string | undefined,
): { port: number; clientPort: number } | null {
  if (!startCwd) return null;
  let dir = startCwd;
  for (let i = 0; i < 10; i++) {
    try {
      const markerPath = path.join(dir, '.vibisual', 'dev-server.json');
      if (fs.existsSync(markerPath)) {
        const data = JSON.parse(fs.readFileSync(markerPath, 'utf8')) as Record<string, unknown>;
        const port = typeof data.port === 'number' ? data.port : null;
        const clientPort = typeof data.clientPort === 'number' ? data.clientPort : null;
        if (port != null && clientPort != null) return { port, clientPort };
        return null;
      }
    } catch { /* ignore & keep walking */ }
    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return null;
}

/**
 * §5.5 #17-11 ⑪·⑫ — `normalizeSessionLoop`: 디스크의 루프 설정을 지금 타입으로(사용자가 짠 설정이라 버릴 수 없다).
 * 새 필드는 "꺼짐 = 종전 동작", 옛 `autoCompact: boolean` 은 `contextMode` 로 승계한다(순수 함수 — 시험이 이 승계를 지킨다).
 */
/** §5.5 #17-35 — 디스크의 검증 한 건을 안전한 모양으로. 여기서 막지 않으면 화면이 아니라 복원 자체가 터진다(§3.2). */
export function normalizeVerificationRun(run: VerificationRun): VerificationRun {
  const attempts = Array.isArray(run.attempts)
    ? run.attempts
        .filter((a) => a && typeof a === 'object' && typeof a.command === 'string')
        .slice(0, VERIFICATION_ATTEMPTS_MAX)
    : [];
  const verdict: VerifyVerdict =
    run.verdict === 'pass' || run.verdict === 'fail' || run.verdict === 'held' ? run.verdict : 'unknown';
  return {
    ...run,
    attempts,
    target: parseVerificationTarget(run.target),
    evidence: Array.isArray(run.evidence) ? run.evidence.filter((e) => e && typeof e.id === 'string' && typeof e.rel === 'string' && typeof e.sha256 === 'string').slice(0, VERIFICATION_AUTOMATION.maxEvidence) : undefined,
    toolEvents: Array.isArray(run.toolEvents) ? run.toolEvents.filter((e) => e && typeof e.id === 'string' && ['observe', 'act', 'check'].includes(e.operation) && typeof e.ok === 'boolean').slice(0, VERIFICATION_AUTOMATION.maxEvents) : undefined,
    procedure: Array.isArray(run.procedure) ? normalizeVerificationSteps(run.procedure) : undefined,
    requiredSteps: typeof run.requiredSteps === 'number' && Number.isInteger(run.requiredSteps) ? Math.max(0, Math.min(VERIFICATION_DEMO_STEPS_MAX, run.requiredSteps)) : undefined,
    verdict,
    reason: typeof run.reason === 'string' ? run.reason.slice(0, VERIFICATION_REASON_MAX) : undefined,
  };
}

/**
 * §5.5 #17-35 ⑧ — 디스크의 시연 한 건을 안전한 모양으로. 프레임은 경로가 문자열인 것만 남기고 파일 존재는 안 본다 —
 * 로드 경로에서 디스크를 뒤지면 복원이 느려지고, 잠시 안 보이는 드라이브가 시연을 지운다(존재는 실릴 때 서버가 확인).
 */
function normalizeVerificationSteps(raw: VerificationDemoStep[]): VerificationDemoStep[] {
  return Array.isArray(raw)
    ? raw
        .filter((st) => st && typeof st === 'object' && typeof st.text === 'string')
        .map((st) => ({
          atMs: typeof st.atMs === 'number' && st.atMs >= 0 ? st.atMs : 0,
          text: st.text.slice(0, VERIFICATION_DEMO_STEP_TEXT_MAX),
          ...(parseVerificationAction(st.action) ? { action: parseVerificationAction(st.action) } : {}),
          ...(parseVerificationCheck(st.check) ? { check: parseVerificationCheck(st.check) } : {}),
        }))
        .slice(0, VERIFICATION_DEMO_STEPS_MAX)
    : [];
}

export function normalizeVerificationDemo(demo: VerificationDemo): VerificationDemo {
  const steps = normalizeVerificationSteps(demo.steps);
  const frames: VerificationDemoFrame[] = Array.isArray(demo.frames)
    ? demo.frames
        .filter((f) => f && typeof f === 'object' && typeof f.rel === 'string' && f.rel.length > 0)
        .map((f) => ({ rel: f.rel, atMs: typeof f.atMs === 'number' && f.atMs >= 0 ? f.atMs : 0 }))
        .slice(0, VERIFICATION_DEMO_FRAMES_MAX)
    : [];
  return {
    ...demo,
    target: parseVerificationTarget(demo.target),
    label: typeof demo.label === 'string' ? demo.label.slice(0, VERIFICATION_DEMO_LABEL_MAX) : '',
    sourceName: typeof demo.sourceName === 'string' ? demo.sourceName : '',
    steps,
    frames,
    expected: typeof demo.expected === 'string'
      ? demo.expected.slice(0, VERIFICATION_DEMO_EXPECTED_MAX)
      : undefined,
    durationMs: typeof demo.durationMs === 'number' && demo.durationMs > 0 ? demo.durationMs : 0,
    recordedAt: typeof demo.recordedAt === 'number' && demo.recordedAt > 0 ? demo.recordedAt : Date.now(),
  };
}

export function normalizeSessionLoop(loop: SessionLoop): SessionLoop {
  const legacyAutoCompact = (loop as SessionLoop & { autoCompact?: boolean }).autoCompact === true;
  const mode = loop.contextMode;
  const contextMode: SessionLoopContextMode =
    mode === 'compact' || mode === 'clear' || mode === 'none'
      ? mode
      : (legacyAutoCompact ? 'compact' : 'none');
  const normalized: SessionLoop = {
    ...loop,
    contextMode,
    spentCostUsd: typeof loop.spentCostUsd === 'number' && loop.spentCostUsd > 0 ? loop.spentCostUsd : 0,
    spentTokens: typeof loop.spentTokens === 'number' && loop.spentTokens > 0 ? loop.spentTokens : 0,
    oneTaskPerRound: loop.oneTaskPerRound === true,
    commitEachRound: loop.commitEachRound === true,
  };
  delete (normalized as SessionLoop & { autoCompact?: boolean }).autoCompact;
  return normalized;
}

// ─── §9 (2d) 슬라이스별 버전 ───

/**
 * §9 (2d) — 버전이 붙은 `Map`: `set`/`delete`/`clear` 를 가로채 스스로 센다(지점마다 손으로 bump 를 심으면 반드시 하나를 빠뜨린다).
 * ⚠ 제자리 변경(`map.get(k)!.push(x)`)은 못 잡는다 — `memoSlice` 의 TTL 안전망과 **한 쌍이다, 한쪽만 남기지 마라.**
 * ⚠ 생성자 초기 항목 금지 — `Map` 생성자가 `set` 을 부를 때 `mapVersion` 필드가 아직 없다(`super()` 뒤에 깔린다). 빈 맵 뒤 `set` 으로 채운다.
 */
export class VersionedMap<K, V> extends Map<K, V> {
  private mapVersion = 0;

  constructor() {
    super();
  }

  /** 변경 시각이 아니라 **횟수**다 — 같은 tick 안의 연속 변경도 구분된다. */
  get version(): number {
    return this.mapVersion;
  }

  override set(key: K, value: V): this {
    this.mapVersion += 1;
    return super.set(key, value);
  }

  override delete(key: K): boolean {
    const existed = super.delete(key);
    // 없는 키를 지우는 호출은 변경이 아니다 — 여기서 올리면 정리 스윕이 돌 때마다 memo 가 빗나간다.
    if (existed) this.mapVersion += 1;
    return existed;
  }

  override clear(): void {
    if (this.size > 0) this.mapVersion += 1;
    super.clear();
  }
}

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

/** `memoSlice` 가 "안 바뀌었나"를 묻는 대상. `VersionedMap` 이 구조적으로 이 모양이다. */
export interface SliceVersionSource {
  readonly version: number;
}

// ─── ProjectGraph 클래스 ───

export interface ProcessResult {
  agent: BubbleData;
  topFolder?: BubbleData;
  edge?: ActivityEdge;
}

/** §5.26 (D) — 마커 하나를 어디까지 읽었나. 판정을 30분까지 미뤄 같은 마커를 여러 스윕이 보므로, 매번 처음부터 읽으면 10초 스윕 전량 재파싱이 된다(§9). 영속 ❌. */
/** §5.26 (K) ① — 지금 세션이 아니라 지나온 계보(교대·`/clear`)에 그 UUID 를 든 탭. 닫아 둔 탭(archive)도 본다. */
/**
 * §5.26 (P) ④ — 살아 있는·닫아 둔 탭이 교대로 넘긴 옛 CLI 세션 UUID(지금 세션은 뺀다).
 * `/clear` 칸은 넣지 않는다 — 사람이 비운 대화라 종전대로 부활 후보·보존 판정을 따른다(스위치를 끈 세션이 종전과 같게).
 */
export function tabLineageSessionIds(): Set<string> {
  const out = new Set<string>();
  for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
    for (const list of Object.values(group)) {
      for (const s of list) {
        for (const h of s.sessionLineage ?? []) if (h.reason === 'rollover' && h.sessionId) out.add(h.sessionId);
      }
    }
  }
  return out;
}

function findSubInLineage(sessionId: string): SubAgent | undefined {
  if (!sessionId) return undefined;
  for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
    for (const list of Object.values(group)) {
      for (const s of list) {
        if (s.sessionId === sessionId || s.sessionLineage?.some((h) => h.sessionId === sessionId)) return s;
      }
    }
  }
  return undefined;
}

interface CompactScanState {
  /** 다음에 읽기 시작할 바이트. 마커의 `transcriptBytes` 에서 출발한다. */
  cursor: number;
  /** `compact_boundary` 를 봤다 = 압축이 실제로 일어났다는 파일 증거. */
  boundarySeen: boolean;
  /** 지금까지 지나친 경계의 **개수**. 둘째를 만나면 커서가 다음 압축으로 넘어간 것이다. */
  boundaryCount: number;
  /** 직전 줄이 경계였나. 표식 없는 판본의 요약은 그 다음 한 줄에만 앉는다. */
  justAfterBoundary: boolean;
  /** 그 증거를 **우리가 본** 시각. 요약을 더 기다릴 유예는 여기서부터 센다. */
  boundaryAt?: number;
  /** 요약 레코드 본문. 이것이 있어야 (D) 대조가 성립한다. */
  summaryText?: string;
  /** 요약 **레코드 한 줄**의 크기. 자란 구간 전체가 아니다(첨부가 섞여 있다). */
  summaryBytes: number;
  /** 요약 줄의 대화록 바이트 위치 — §5.26 (P) 교대가 그 한 줄만 다시 읽는다. */
  summaryOffset?: number;
  /** 이번 스윕에서 파일 끝까지 봤나. 결론은 **다 보고 나서만** 낸다. */
  atEof: boolean;
}

/**
 * 커스텀 버블의 세션 키 머리말(`createCustomAgent` 가 짓는다). CLI 세션 id(UUID)와 겹치지 않는다.
 * 이 키는 **합성**이라 디스크에 세션 파일이 없고, 버블을 만든 인스턴스 하나에만 산다.
 */
export const CUSTOM_SESSION_KEY_PREFIX = 'custom-';

/** 커스텀 버블의 합성 세션 키인가 — 훅 버블로 찍거나 생존 판정에 넣으면 안 되는 키다(§3.5). */
export function isCustomSessionKey(sessionId: string): boolean {
  return sessionId.startsWith(CUSTOM_SESSION_KEY_PREFIX);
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
  private root: string | null = null;
  /** 등록된 프로젝트 목록 (normalized path → ProjectInfo). cwd 기반 자동 증가 */
  private projects = new Map<string, ProjectInfo>();
  /** session_id → 에이전트 BubbleData (세션별 독립 에이전트) */
  private agents = new Map<string, BubbleData>();
  /** 에이전트 번호 카운터 (라벨: Agent 1, Agent 2, …) */
  private agentCounter = 0;
  /** 제목 미확정 에이전트 (sessionId → cwd). JSONL 생성 대기 후 재조회 대상 */
  private pendingTitles = new Map<string, string>();
  /** sessionId → cwd (JSONL 유저 메시지 읽기용) */
  private sessionCwds = new Map<string, string>();
  /** sessionId → PID (CLI/VSCode 실제 프로세스만). 점유 검사 대상 집합. */
  private sessionPids = new Map<string, number>();
  /**
   * 워크트리 이주 read 누적(sessionId → 워크트리 path → 횟수, 임계치에서 이주). 같은 repo 안에서 경계를 넘을 때마다 재평가한다(부모→WT, WT A→B).
   * 자기 워크트리 안은 재이주 ❌(thrash 방지), 부모/타 repo 파일은 external 이라 트리거가 아니다.
   */
  private agentWorktreeReadCounts = new Map<string, Map<string, number>>();
  /** read 임계치 — 워크트리 내부를 N회 읽으면 이주 확정. 단일 write/edit 은 즉시 이주. */
  private static readonly WORKTREE_READ_MIGRATION_THRESHOLD = 3;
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
  private commandQueuesRef: Map<string, QueuedCommand[]> = new Map();

  /** index.ts에서 poppedCommands Map 참조 주입 */
  setPoppedCommandsRef(ref: Map<string, { text: string; queuedAt: number; poppedAt: number }[]>): void {
    this.poppedCommandsRef = ref;
  }

  /** index.ts에서 commandQueues Map 참조 주입 */
  setCommandQueuesRef(ref: Map<string, QueuedCommand[]>): void {
    this.commandQueuesRef = ref;
  }

  /** 완료/에러 명령 아카이브 참조 (index.ts에서 주입) */
  private completedCommandArchiveRef: Map<string, QueuedCommand[]> = new Map();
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

  private nodes = new Map<string, BubbleData>();
  private childrenMap = new Map<string, Set<string>>();
  private topLevelPaths = new Set<string>();
  /** 폴더별 최근 작업 파일 (folder relative path → file relative paths) */
  private satelliteMap = new Map<string, Set<string>>();
  /**
   * §2.1 #5 — 외부 폴더 조상이 물려받은 위성(자손이 만진 파일). 없으면 최상위에 서는 접합(만져진 적 없는 조상)에 파일이 하나도 안 보인다.
   * `satelliteMap` 에 심지 마라 — 접합/만진 폴더 판정이 그 크기로 돌아(§2.1 invariant) 1자형 경유 체인이 되살아난다.
   * 표시 전용 파생값(`rebuildExternalFolderTree` 가 매번 다시 만든다, 저장 ❌).
   */
  private externalRollupSatellites = new Map<string, Set<string>>();
  /**
   * §2.1 (C) — 외부 폴더 키 → 그 아래로 접힌 휘발 자리(세션 UUID 등). 세션마다 생기는 폴더는 가장 가까운 비휘발 조상에 모이므로(`processExternalFile`)
   * 몇 곳이 접혔는지를 여기서 센다. 표시 전용 — 복원 뒤 `rebuildExternalFolderTree` 가 위성 실경로에서 다시 세운다.
   */
  private externalFoldedPlaces = new Map<string, Set<string>>();
  /** §2.1 (B) — 최상위에 동시에 세울 외부 폴더 예산(옵션창이 정하는 머신 단위 설정). 핀(`preservePinned`)은 이 수에 들지 않는다. */
  private externalTopBudget = EXTERNAL_TOP_BUDGET_DEFAULT;
  /** 같은 절대경로 앞 N단계를 외부 폴더 한 버블로 묶는다. 0이면 활동 기반 표시. 머신 기본값 — 아래 프로젝트 값이 이긴다. */
  private externalFolderMergeDepth = EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT;
  /** §2.1 #5 — 프로젝트 이름 → 그 프로젝트 외부 폴더 전체에 거는 통합 깊이(디테일 창에서 정함). 없으면 위 기본값. */
  private externalFolderMergeDepthByProject = new Map<string, number>();
  /** §5.23 웹 버블 묶기 설정(`getSnapshot` 이 이대로 묶는다). 머신 단위라 매니저가 모든 인스턴스에 민다(`externalTopBudget` 과 같은 길). 씨앗은 꺼짐 — 기본값(켬)은 앱이 부팅 때 민다. */
  private webGroup: WebGroupSettings = { ...WEB_GROUP_OFF };
  /** §5.23 — 접힌 버블의 자리(접힌 id → {x,y}). 노드 장부에 없는 보기라 저장하지 않는다 — 비면 가장 최근 호스트의 자리를 물려받는다. */
  private webFoldPositions = new Map<string, { x: number; y: number }>();
  /** 위성 버블 위치 — 클라이언트가 계산한 위치를 서버에 동기화 (sat-{nodeId} → {x,y}) */
  private satellitePositions = new Map<string, { x: number; y: number }>();
  /** 폴더별 위성 표시 상한 — 노드의 maxSatellites 우선, 없으면 기본값(§7.5). */
  private folderMaxSatellites(folderPath: string): number {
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
  private nodeAgentRefs = new Map<string, Set<string>>();
  /**
   * §5.1 #2-1 (B) — 에이전트별 이번 턴 장부(그 턴에 만진 node path). `addAgentRef` 에서 적고, 새 명령(`beginAgentTurn`·`beginAgentPromptTurn`)과
   * 확인(캔버스 dismiss·IDE 세션 확인) 때 비운다. 소유 기록으로 대신하지 마라 — 캔버스 확인에서만 걷혀 묶음에 며칠치가 남는다. 체크포인트에 실린다.
   */
  private agentTurnNodes = new Map<string, Set<string>>();
  /** §5.1 #3-5 — 에이전트별 최근 사용 순서. `addAgentRef` 가 적고, 링 순위는 `recentUseRanks` 가 판마다 한 번 낸다. 체크포인트 ❌. */
  private recentUse = new RecentUseLedger();
  private recentUseMemo: { version: number; at: number; ranks: Map<string, { limit: number; rankOf: Map<string, number> }> } | null = null;
  /** 사람이 친 문장(`UserPromptSubmit`)으로 연 턴이 아직 끝나지(`Stop`) 않은 에이전트 — 턴 도중 끼어든 문장이 장부를 비우지 않게. */
  private promptTurnAgents = new Set<string>();
  /** 노드별 소속 프로젝트 이름 (node key → projectName). ProjectInfo.path로 경로 해석 */
  private nodeProjectNames = new Map<string, string>();
  /** 노드별 연속 `fs.existsSync` 실패 횟수 — checkFileExistence 디바운스(런타임 전용). `FILE_EXISTENCE_MISS_THRESHOLD` 에 닿을 때만 ghost 로 바꾼다. */
  private existenceMissCount = new Map<string, number>();

  /** 외부 폴더 접합 트리 재구성 중인가 — 재구성이 불러오는 제거·업서트가 다시 재구성을 부르는 것을 막는다. */
  private rebuildingExternalTree = false;

  /** 에이전트(session)별 Bash 히스토리 (session_id → 최신순 엔트리) */
  private bashHistory = new Map<string, BashEntry[]>();
  /** [session_id, tool_use_id] → BashEntry (도구 id가 다른 세션에서 재사용되어도 결과를 섞지 않는다). */
  private bashEntryIndex = new Map<string, BashEntry>();
  /** Small derived index. Rebuilt once after restore, never scan the graph on each command. */
  private commandAppKeys: Set<string> | null = null;
  /** 에이전트(session)별 서버 목록 (session_id → 서버) */
  private runningServers = new Map<string, ServerEntry[]>();
  /** 사용자가 Delete 로 지운 iframe(sessionId → port). 서버가 살아 있어도 watcher·rehydrate 로 되살리지 않고, 새 Bash `run_in_background` 훅이 오면 풀린다. */
  private dismissedIframes = new Map<string, Set<number>>();
  /** §7.11 — `sniffLoopbackServers` probe 문(`"{세션}|{포트}"` → 마지막 시각). Bash 를 수백 번 돌려 문이 없으면 매번 TCP+HTTP 를 날린다. 영속 ❌(재기동하면 다시 확인한다). */
  private loopbackSniffProbedAt = new Map<string, number>();
  /** §7.11 — 이미 만든 위성의 표시 URL 을 한 번씩만 다시 판정하는 표식(영속 ❌). 체크포인트에 API 경로(`/api/…`)를 실은 옛 위성이 있어, 서버가 살아나면 한 번 물어 정문으로 고친다. */
  private iframePreviewCheckedAt = new Map<string, number>();
  /**
   * §7.11 / §3.5 — 우리가 방금 띄웠다는 기록(영속 ❌). shellId 없는 위성(PreToolUse 직후)·우리가 respawn 한 서버는 셸로 증거를 못 대 격리 sweep 에 걷힌다 — 그 자리를 메운다.
   * 한 번 살아난 뒤 죽으면 지운다(그 포트의 새 서버는 다시 증명해야 한다).
   */
  private iframeLaunchClaims = new Map<string, { at: number; seenAlive: boolean }>();
  /** §7.11 / §3.5 — `launch` 증거가 묶인 리스너 pid(영속 ❌). 묶인 pid 가 살아 있는데 위성 주소가 다른 pid 에 닿으면 남이 같은 포트를 겹쳐 묶은 것이다(`launchEvidenceHolds`). */
  private iframeBoundPids = new Map<string, number[]>();
  /** §7.11 — 소속 판정 중인 새 위성의 포트(→ 진행 수). 짝 ServerEntry 는 판정 뒤에 서므로, 그 사이 orphan 정리가 먼저 선 entry(`registerServerPort`)를 지우지 않게 한다. */
  private pendingIframePorts = new Map<number, number>();
  /**
   * §7.11 — 오너 키 → {실제 워커 claude 세션 → cwd}. bg shell JSONL 은 워커 세션 이름으로 있어, redirect 때 쌓아 두면
   * 오너 키 rehydrate 가 워커 JSONL 의 shell 을 잡고 위성은 오너에 붙인다.
   */
  private workerSessionsByOwner = new Map<string, Map<string, string>>();
  /** §7.7 — "Keeping agent X alive" 로그를 찍은 세션. removeAgentBySession 은 2초 poll 마다 불려 매번 찍으면 ServerLogPopup 이 도배된다(진입 때 1회만). */
  private keepAliveLogged = new Set<string>();
  /** background shell 파일 감시자 (port 탐지용) */
  private shellWatcher = new BackgroundShellWatcher();
  /** 스냅샷 변경 콜백 (비동기 이벤트 — 파일 감시자 포트 탐지 등) */
  private onSnapshotChange?: () => void;
  /** 파일별 수정 기록 (normalized file path → 최신순 FileEdit[]) */
  private fileEdits = new Map<string, FileEdit[]>();
  /**
   * §5.23 — 도메인 버블별 웹 이력 (노드 키 `__web__<host>` → 최신 우선 `WebEntry[]`).
   * 상한은 버블마다 `BubbleData.maxWebEntries` 가 정한다(없으면 `DEFAULT_MAX_WEB_ENTRIES`).
   */
  private domainEntries = new Map<string, WebEntry[]>();

  /** 메인 뷰 엣지 (agent ↔ top folder) */
  private mainEdges = new EdgeManager();
  /** 폴더 내부 엣지 (parent ↔ child at every level) */
  private innerEdges = new EdgeManager();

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

  /** 에이전트 간 작업 흐름 엣지 (TaskEdge ID → TaskEdge) */
  private taskEdges = new VersionedMap<string, TaskEdge>();

  /** §5.3 #10-2 — Auto Agent 가 생성한 서브 군의 메타. 영속(ProjectCheckpoint.autoAgentSummaries). */
  private autoAgentSummaries = new VersionedMap<string, AutoAgentSummary>();
  /** §5.3 #10-3 — 검증 런(최신이 뒤). 영속(ProjectCheckpoint.autoAgentRuns), 캡 = AUTO_AGENT_RUN_MAX_PER_AGENT. 요청마다 레코드가 늘어난다(덮어쓰지 않는다). */
  private autoAgentRuns = new VersionedMap<string, AutoAgentRun[]>();
  /** §4 — 에이전트 작업 신고(did/userActions 색 구분용). 영속(ProjectCheckpoint.agentReports), 캡 = AGENT_REPORT_MAX_PER_AGENT. */
  private agentReports = new VersionedMap<string, AgentReport[]>();
  /**
   * §5.4 #36 (H) ①-2 — 에이전트마다 마지막으로 걷힌 연결. 걷는 자리(`markAgentIdle`·고정 풀기)가 적고 `replayAgentLinks` 가 읽는다. 영속(한도 `capAgentLinkEntries`).
   * 바꿀 때 `bumpMutationVersion` — 스냅샷 `prevLinkCount` 가 여기서 나온다.
   */
  private agentLinkRecords = new Map<string, AgentLinkRecord>();
  /** §5.5 #17-36 — 메인 탭(세션 미선택) 스티키 메모. 세션 탭 메모는 `SubAgent.memos` 에 있다. 영속(ProjectCheckpoint.agentMemos), 열린 장수에만 상한. */
  private agentMemos = new VersionedMap<string, SessionMemo[]>();
  private canvasMemos = new VersionedMap<string, SessionMemo[]>();
  private deletedCanvasMemos = new Map<string, string[]>();
  /** §4 — 에이전트 질문 카드(질문 + 제안 프롬프트). 영속(ProjectCheckpoint.agentQuestions), 캡 = AGENT_QUESTIONS_MAX_PER_AGENT. */
  private agentQuestions = new VersionedMap<string, AgentQuestions[]>();
  /** §4 — 에이전트 검수 요청 카드(changes/checkpoints). 영속(ProjectCheckpoint.agentReviews), 캡 = AGENT_REVIEWS_MAX_PER_AGENT. */
  private agentReviews = new VersionedMap<string, AgentReview[]>();
  /** §4 — 에이전트 번호 목록 정렬 카드. 영속(ProjectCheckpoint.agentLists), 캡 = AGENT_LISTS_MAX_PER_AGENT. */
  private agentLists = new VersionedMap<string, AgentList[]>();
  /** §4 — 에이전트 피드백(좋아요/싫어요 → 규칙 되먹임). 영속(ProjectCheckpoint.agentFeedbacks), 캡 = AGENT_FEEDBACK_MAX_PER_AGENT. */
  private agentFeedbacks = new VersionedMap<string, AgentFeedback[]>();
  /** §5.5 #17-11 — 세션 반복 실행(루프) 설정. 키가 세션 탭 ID 라 탭마다 반복 명령이 다르다. 영속 — 재시작 뒤에도 이어진다(발사·정지 판단은 index.ts 런타임). */
  private sessionLoops = new VersionedMap<string, SessionLoop>();
  /**
   * §5.5 #17-35 — 검증 실행 이력(세션 탭 키, 최신이 앞). `VERIFICATION_RUNS_MAX_PER_SESSION` 건에서 자른다(안 막으면 체크포인트가 무한히 자란다 — §9).
   * 영속 — identity.json 은 아니다(실행 기록 ≠ 정체성).
   */
  private verificationRuns = new VersionedMap<string, VerificationRun[]>();
  /** §5.5 #17-17 ⑪(a) — 단계의 "종류" 카드. 키 축은 프로젝트 하나(종류는 탭이 바뀌어도 같다). 에이전트가 만들고 안 쓰이면 시들어 휴지통으로. 영속(체크포인트 + identity.json). */
  private visualKinds = new VersionedMap<string, VisualKindCard>();
  /** §5.5 #17-17 ⑫(b) — 사용자가 팔레트에서 고정한 행동 카드 id. 팔레트는 파생이지만 고정은 재계산으로 못 살려 체크포인트 + identity.json 까지 간다(§3.2.2). */
  private pinnedGoalActions = new Set<string>();
  /**
   * ⑫(a) — 팔레트 집계 결과의 짧은 캐시. 원천이 넷이라 버전 memo 를 쓸 수 없다(그 이유는
   * `getGoalActionsList` 주석). 고정을 누르면 즉시 무효화된다.
   */
  private goalActionsMemo: { at: number; value: GoalActionCard[] | undefined } | null = null;
  /**
   * §5.5 #17-35 ⑧ — 시연(재현 절차) 목록(세션 탭 키, 최신이 앞, 세션당 `VERIFICATION_DEMO_MAX_PER_SESSION`). 단계 문장·프레임 경로만 든다(⑧-2).
   * 그림 폴더(`.vibisual/verify-demos/`)는 삭제 경로가 지운다.
   */
  private verificationDemos = new VersionedMap<string, VerificationDemo[]>();
  /** §5.5 #17-17 — 세션 목표(세션 탭 키). 실행 주체가 아니라 방향 — 명령을 발사하지 않고 매 턴 dispatchContext 에 실려 세션을 조향한다. 영속(체크포인트 + identity.json). */
  private sessionGoals = new VersionedMap<string, SessionGoal>();
  /** §5.5 #17-28 — 컨텍스트 주입원 오버라이드(층: 프로젝트·에이전트 버블·세션 탭). 사용자의 뜻만 담는다(토큰 수는 조회 때 잰다). 영속 — 잃으면 껐던 것이 조용히 다시 실린다. */
  private contextOverridesProject = new Map<string, Map<string, boolean>>();
  /** 에이전트 버블 id → 그 버블의 모든 세션에 걸리는 층(프로젝트보다 우선, 세션보다 아래). */
  private contextOverridesAgent = new Map<string, Map<string, boolean>>();
  /** subAgentId → { 소속 에이전트(프로젝트 필터용), 값 }. 소속을 함께 들지 않으면 체크포인트를 못 가른다. */
  private contextOverridesSession = new Map<string, { agentId: string; values: Map<string, boolean> }>();
  private contextOverridesUpdatedAt = 0;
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
  /** 언리얼 블프 스타일 Comment Box. 메인 캔버스 배경 주석. */
  private commentBoxes = new Map<string, CommentBox>();
  /** §5.5 #17-20 ⑩ — 프로젝트별 중단점. 세션이 없어도 남는 사용자 표식이라 체크포인트로 영속한다(세션·콜스택·변수는 프로세스 수명). */
  private debugBreakpoints = new Map<string, DebugBreakpoint[]>();
  /** §5.11 정독 게이트 — 프로젝트별 정독 설정(경로 키 — 표시명은 바뀔 수 있어 손으로 정한 값을 잃는다). 원장(어느 절을 열었나)은 `specReadingService` 가 휘발로 든다. */
  private specReadingSettings = new Map<string, SpecReadingSettings>();
  /** §5.10 — 자동 목표 설정(경로 키 → 3층 켬/끔 + 물린 후보). 후보는 이력에서 매번 세는 파생, 스킬은 디스크 `SKILL.md` 가 원본이라 여기 없다. */
  private autoGoalSettings = new Map<string, AutoGoalSettings>();
  /** §5.3 #10-4 — 오케스트라(지휘 모드) 설정(경로 키 → 2단 켬/끔 + 엔진 세부). 안 정한 프로젝트는 칸이 없다(= 꺼짐). */
  private orchestraSettings = new Map<string, OrchestraSettings>();
  /**
   * §5.3 #10-4 — 오케스트라 런 기록(프로젝트 경로 키 → 최근 `ORCHESTRA_RUN_MAX_PER_PROJECT`건 ring).
   * 지휘 에이전트가 무엇을 골랐고 왜 골랐는지, 누구를 편성했는지가 여기 남는다.
   */
  private orchestraRuns = new Map<string, OrchestraRun[]>();
  /**
   * §9 — `getOrchestraSummary` 참조 유지 메모. 설정·런은 바뀔 때마다 새 객체로 갈아 끼우므로 참조가 같으면 요약도 같다 —
   * 없으면 `orchestra` 슬라이스가 증분(`DELTA_SLICE_KEYS`)을 못 타 런 원문이 매 브로드캐스트마다 간다.
   */
  private orchestraSummaryMemo: {
    settings: OrchestraSettings | undefined;
    runs: OrchestraRun[] | undefined;
    /** §5.3 #10-6 (D) — 정리 제안이 엣지·버블에서 오므로 둘이 바뀌어도 다시 짓는다. */
    edgesVersion: number;
    liveKey: string;
    value: OrchestraSummary;
  } | null = null;
  /** §5.1 #3-4 (A) — 최근 세션 간 메시지(시각순, `SESSION_MESSAGE_LINKS_MAX`). 관찰이라 저장하지 않는다. */
  private sessionMessageLinks: SessionMessageLink[] = [];
  /** 마지막 스냅샷이 `live` 로 실은 링크 id — 만료 스윕이 바뀐 것만 다시 민다. */
  private sessionMessageLiveKey = '';
  private sessionMessagesMemo: { links: SessionMessageLink[]; liveKey: string; value: SessionMessageLink[] } | null = null;
  /**
   * §5.1 #3-4 (B) — 파일 키 → 최근 쓴 세션(오래된 것부터). 관찰이라 저장하지 않는다.
   * 세션 id 로 남기고 스냅샷 때 버블로 푼다 — 세션의 첫 도구 이벤트는 버블이 서기 전에 수정 이력을 지난다.
   */
  private recentFileWriters = new Map<string, Array<{ sessionId: string; at: number }>>();
  /**
   * §5.3 #10-5 — 설정 덜어내기 범위·규칙 설정(프로젝트 경로 키 → 설정 한 벌).
   * 오케스트라와 같은 키 규칙(표시명 ❌ 경로 ⭕)이다. 안 정한 프로젝트는 칸이 없다(= 꺼짐).
   */
  private configTrimSettings = new Map<string, ConfigTrimSettings>();
  /**
   * §5.3 #10-5 — 덜어내기 기록(프로젝트 경로 키 → 최근 `CONFIG_TRIM_RUN_MAX_PER_PROJECT`건 ring).
   * 어느 턴에 무엇을 덜어냈고 무엇을 왜 남겼는지가 여기 남는다.
   */
  private configTrimRuns = new Map<string, ConfigTrimRun[]>();
  /**
   * §9 — `getConfigTrimSummary` 의 참조 유지 메모. 설정·기록 목록은 바뀔 때마다 **새 객체로 갈아
   * 끼워지므로** 두 참조가 같으면 요약도 같다. 이게 있어야 `configTrim` 슬라이스가 증분을 탄다.
   */
  private configTrimSummaryMemo: {
    settings: ConfigTrimSettings | undefined;
    runs: ConfigTrimRun[] | undefined;
    value: ConfigTrimSummary;
  } | null = null;
  /** §5.9 화면/프로그램 캡처 버블 (id → CaptureBubble). 사용자 생성 독립 캔버스 요소. */
  private captureBubbles = new Map<string, CaptureBubble>();
  /** §5.13 — 내부 앱 버블(범용). 앱이 늘어도 이 Map 하나로 끝난다. */
  private appBubbles = new Map<string, AppBubble>();
  /**
   * §5.1 #2-1 (F) ③ — 작업 폴더 훑기의 기준 자리(sub 마다 · 명령이 바뀌면 비운다) · 대기 중인 훑기. 둘 다 런타임 전용이다
   * (다시 만들 수 있는 파생물 — 체크포인트 ❌). 열쇠는 `세션 키 \0 sub id`.
   */
  private appWorkAnchors = new Map<string, { commandId: string | null; since: number; anchors: Set<string> }>();
  private appWorkScanTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** §5.4 #36 (L) — 결과 없는 화면의 작업 폴더 감시(앱 노드마다 · 런타임 전용 — 재시작 뒤엔 다음 앱 작업부터 다시 모은다). */
  private workPreviewWatch = new Map<string, { anchors: string[]; since: number; touchedAt: number }>();
  private workPreviewScanning = false;
  /** §5.14 — 플레이 버블(이 프로젝트를 켜는 버튼 + 확정된 실행 레시피). */
  private playBubbles = new Map<string, PlayBubble>();
  /** §5.15 — 스펙 보드(요구사항 본문 + 수용 기준 + 거기서 나온 작업 카드 연결). */
  private specDocs = new Map<string, SpecDoc>();
  /** 스펙·항목 id 발급 카운터. 한 밀리초에 여러 항목을 만들 때 id 가 겹치지 않게 한다. */
  private specIdCounter = 0;
  /** §5.16 — 리뷰·승인 레인(격리 변경분 + 사람이 내린 결정 이력). */
  private reviewRequests = new Map<string, ReviewRequest>();
  /** 리뷰·결정 id 발급 카운터. 같은 밀리초에 둘을 만들어도 id 가 겹치지 않게 한다. */
  private reviewIdCounter = 0;
  /** §5.18 — 에이전트 랩(과제 하나 + 설정 조합 N개 + 그 결과). */
  private labRuns = new Map<string, LabRun>();
  /** 랩·변형 id 발급 카운터. 같은 밀리초에 여러 변형을 만들 때 id 가 겹치지 않게 한다. */
  private labIdCounter = 0;
  /** §5.20 — 스크립트 선반(자주 쓰는 명령·프롬프트 한 장). */
  private shelfBubbles = new Map<string, ShelfBubble>();
  /** 선반·항목 id 발급 카운터. 같은 밀리초에 여러 줄을 만들어도 id 가 겹치지 않게 한다. */
  private shelfIdCounter = 0;
  /**
   * §5.21 — 비용·토큰 지도. 원장은 세션 하나이고 에이전트·프로젝트 합계는 거기서 접은 파생이라
   * 이 인스턴스 하나가 자기 프로젝트들의 원장을 전부 들고 있다.
   */
  private costMapService = new CostMapService();
  /**
   * §5.22 — 권한·감사 원장. 훅 이벤트가 지나가는 자리에서 한 줄씩 적고, 승인 창구의 결정도
   * **같은 줄**에 적힌다(요청 원장·결정 원장을 따로 두지 않는다).
   */
  /**
   * §3.2.3 B축 — 보관 줄 수는 **사용자 설정**에서 온다(`0`=무제한). 서비스가 앱 상태를 직접
   * 읽지 않고 여기서 물려 주는 이유는 그 서비스의 단위 테스트를 사용자 파일에서 떼기 위해서다.
   */
  private auditLogService = new AuditLogService(() => appStateGetRetention().auditEntryMaxPerProject);
  /**
   * §5.26 (A) — 컨텍스트 보험 저장고(`<projectPath>/.vibisual/save/insurance/` 에 바이트만, 색인은 원장이 든다).
   * `resolveSaveDir` 하나로만 바깥과 닿는다 — 시험이 임시 폴더만으로 저장고를 돌릴 수 있게.
   */
  private insuranceVault = new InsuranceVault({
    resolveSaveDir: (projectName) => {
      const info = this.getProjectByName(projectName);
      if (!info?.path) return null;
      try {
        return projectDirForInfo(info);
      } catch {
        return null; // ghost meta(path 없음) — 사본을 못 뜨는 것이지 사고가 아니다
      }
    },
    log: (m, e) => logger.debug(`${m} ${String(e)}`),
  });
  /**
   * §5.26 — 압축 마커 + 파일 사본 원장. 보존 축(§3.2.3)은 앱 상태에서 물려 준다
   * (감사 원장과 같은 이유 — 서비스가 사용자 설정 파일을 직접 읽으면 시험이 그 기계에 좌우된다).
   */
  private insuranceService = this.wireInsuranceLedger(new InsuranceLedgerService(
    this.insuranceVault,
    () => appStateGetRetention(),
    (m, e) => logger.debug(`${m} ${String(e)}`),
  ));
  /** §5.26 (D) — 마커별 스캔 커서. 새로 붙은 바이트만 훑는다. 영속화 ❌(파생). */
  private readonly compactScans = new Map<string, CompactScanState>();
  /**
   * §5.26 (D) — 되짚기를 끝낸 마커 — 요약을 찾음·둘째 경계를 지남(그 뒤 요약은 다음 마커 것)·트랜스크립트가 사라짐일 때만 넣는다.
   * "끝까지 읽었다"로 넣지 마라(증거가 늦게 오는 것이 이 절의 결함이다). 예산이 모자라 못 본 마커도 안 넣는다(다음 스윕이 잇는다).
   */
  private readonly compactRechecked = new Set<string>();
  /** §5.26 (B) — 세션별 팀원 이름. 압축이 팀 구성을 지워도 남도록 훅이 지날 때마다 합집합으로 모은다(§3.6-1). 영속 ❌ — 마커에 박혀 나가면 그게 정본이다. */
  private teammatesBySession = new Map<string, Set<string>>();
  /** §5.26 (F) — 5초 대조 루프가 갱신하는 감시 결과(파생, 영속 ❌). `getSnapshot()` 에서 계산하지 마라 — 가장 뜨거운 길인데 판정에 트랜스크립트 읽기가 든다. */
  private compactWatchCache: CompactWatchState[] = [];
  /** §5.26 (F) — 세션별 트랜스크립트 크기의 직전 관측(영속 ❌). 압축을 한 번도 안 한 세션엔 마커가 없어 자라는지 잴 기준이 없다 — 5초 루프마다 적어 차이를 낸다. */
  private transcriptSeenBySession = new Map<string, number>();
  /** §5.26 (F)(b) — 우리가 `/compact` 를 보낸 시각(CLI 세션 UUID 키). 파생이라 저장 ❌((I)(b)). `transcriptSeenBySession` 과 같은 상한(세션 키는 무한히 자란다). */
  private compactSentBySession = new Map<string, number>();
  /** §5.3 #28 — 콘티(contiId → Conti). 에이전트 cascade 삭제. */
  private contis = new VersionedMap<string, Conti>();

  /** §5.3 #28 (L) — 콘티 인플라이트 작업 추적. 트리거 측에서 workId 발급, 첫 응답에 contiId 머지. 영속화 ❌. */
  private activeContiWork = new VersionedMap<string, ActiveContiWork>();

  /** §4 — 에이전트(session)별 도구 실행 시간 ring buffer(최근 5건). 영속화 ❌. */
  private recentToolDurations = new VersionedMap<string, ToolDurationEntry[]>();
  /** §4 — 에이전트(session)별 컨텍스트 컴팩션 카운트 + 마지막 시각. ProjectCheckpoint 영속. */
  private compactCounts = new VersionedMap<string, CompactCount>();
  private uiLocale: UiLocale = DEFAULT_UI_LOCALE;
  /** 프로젝트별 루트 캔버스 바운딩 박스(half-width/height, projectName 키). 없으면 클라 기본값, 핸들로 조절하면 PATCH 로 그 프로젝트 체크포인트에 저장. */
  private layoutBoundsByProject = new Map<string, { hw: number; hh: number }>();
  /**
   * §5.3 #12-3 — 프로젝트별 자물쇠. 키 = projectName(감사 원장·바운딩 박스와 같은 키).
   * 사용자가 손으로 건 보호라 체크포인트 4지점 + identity 를 모두 지난다 — 조용히 사라지면 AI 가 그대로 연다.
   */
  private pathLocks = new Map<string, PathLock[]>();

  // ─── 성능 최적화: 내부 캐시 (public API / 타입 변경 없음) ───

  /** (2a) 파일 크기·수정 시각 — 방송마다 디스크에 다시 묻지 않는다(§9 (A)). 수정 시각은 미리보기 판본·언급 캐시 도장(§5.1 #2-1)도 쓴다. */
  private readonly fileFacts = new FileFacts(() => this.handleFileFactsChange());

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
  private asyncChangeCallback: (() => void) | null = null;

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
  private mutationVersion = 0;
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
  private bumpMutationVersion(): void {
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

  /** §5.5 #17-17 ⑫(a) — 팔레트 집계를 다시 짓는 간격(자주 쓰는 것은 몇 초 사이에 안 바뀐다 — 대신 명령 이력 전량 순회가 스냅샷마다 돌지 않는다). */
  private static readonly GOAL_ACTIONS_TTL = 5_000;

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
  private memoSlice<T>(key: string, source: SliceVersionSource, build: () => T): T {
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
  /** 루트 노드 키 접두사 (프로젝트별: __root__:프로젝트명).
   *  영속 계층의 빈 체크포인트 판정과 같은 기준을 써야 해서 공유 상수를 그대로 쓴다. */
  private static readonly ROOT_PREFIX = ROOT_NODE_KEY_PREFIX;

  /** 하위 호환용 레거시 키 */
  private static readonly LEGACY_ROOT_KEY = LEGACY_ROOT_NODE_KEY;

  /** 프로젝트명 → 루트 키 */
  private static rootKeyFor(projectName: string): string {
    return `${ProjectGraph.ROOT_PREFIX}${projectName}`;
  }

  /** 루트 키인지 판별 */
  private static isRootKey(key: string): boolean {
    return key.startsWith(ProjectGraph.ROOT_PREFIX) || key === ProjectGraph.LEGACY_ROOT_KEY;
  }

  /** 루트 키에서 프로젝트명 추출 */
  private static projectNameFromRootKey(key: string): string | null {
    if (key.startsWith(ProjectGraph.ROOT_PREFIX)) {
      return key.substring(ProjectGraph.ROOT_PREFIX.length);
    }
    return null;
  }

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
    const oldRootKey = ProjectGraph.rootKeyFor(oldName);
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
    const key = ProjectGraph.rootKeyFor(projectName);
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
      this.dropBashHistory(sessionId);
      this.runningServers.delete(sessionId);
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
    if (!isWebGroupActive(this.webGroup)) return false;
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
        const prior = this.webFoldPositions.get(id);
        if (prior?.x === x && prior.y === y) continue;
        this.webFoldPositions.set(id, { x, y });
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
    this.autoAgentSummaries.set(sessionId, {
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

  getAutoAgentSummary(autoAgentId: string): AutoAgentSummary | null {
    return this.autoAgentSummaries.get(autoAgentId) ?? null;
  }

  /** §5.3 #10-2 — 런타임이 phase 를 진행할 때 부른다. */
  setAutoAgentSummary(autoAgentId: string, summary: AutoAgentSummary): void {
    this.autoAgentSummaries.set(autoAgentId, summary);
  }

  /** §5.3 #10-2 — 부분 갱신(phase·finalSummary 등). */
  updateAutoAgentSummary(autoAgentId: string, patch: Partial<AutoAgentSummary>): AutoAgentSummary | null {
    const existing = this.autoAgentSummaries.get(autoAgentId);
    if (!existing) return null;
    const next: AutoAgentSummary = { ...existing, ...patch };
    this.autoAgentSummaries.set(autoAgentId, next);
    return next;
  }

  /** §5.3 #10-2 — broadcast 스냅샷용 전체 맵. */
  getAutoAgentSummaries(): Record<string, AutoAgentSummary> {
    // §9 (2d) — **얕은** 사본이라 값 객체를 제자리로 고쳐도 공유 참조를 통해 그대로 보인다.
    //   그래서 여기서 memo 가 놓칠 수 있는 것은 **키 변경뿐**이고, 그건 `VersionedMap` 이 전부 잡는다.
    return this.memoSlice('autoAgentSummaries', this.autoAgentSummaries, () =>
      Object.fromEntries(this.autoAgentSummaries));
  }

  // §5.3 #10-3 — 검증 런. 완료를 LLM 의 문장이 아니라 서버가 보관한 증거로 판정한다 — `ok`·`verified` 는 이 클래스가 계산하고 에이전트는 주장할 수 없다.

  /** 새 검증 런 시작. 같은 auto-agent 의 이전 런은 지우지 않고 뒤에 쌓는다. */
  createAutoAgentRun(params: {
    autoAgentId: string;
    userRequest: string;
    acceptanceCriteria?: string[];
    baselineRevision?: string;
    reworkBudget?: number;
    selfTest?: boolean;
  }): AutoAgentRun {
    const run: AutoAgentRun = {
      runId: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      autoAgentId: params.autoAgentId,
      userRequest: params.userRequest,
      acceptanceCriteria: params.acceptanceCriteria ?? [],
      baselineRevision: params.baselineRevision,
      attempts: [],
      reworkUsed: 0,
      reworkBudget: params.reworkBudget ?? AUTO_AGENT_RUN_DEFAULT_REWORK_BUDGET,
      status: 'running',
      selfTest: params.selfTest,
      startedAt: Date.now(),
    };
    const list = this.autoAgentRuns.get(params.autoAgentId) ?? [];
    list.push(run);
    // ring buffer — 오래된 런부터 밀어낸다.
    while (list.length > AUTO_AGENT_RUN_MAX_PER_AGENT) list.shift();
    this.autoAgentRuns.set(params.autoAgentId, list);
    this.bumpMutationVersion();
    return run;
  }

  /** runId 로 런 조회 (어느 auto-agent 소속이든) */
  getAutoAgentRun(runId: string): AutoAgentRun | null {
    for (const list of this.autoAgentRuns.values()) {
      const found = list.find((r) => r.runId === runId);
      if (found) return found;
    }
    return null;
  }

  /** 그 auto-agent 의 런 목록 (최신이 뒤) */
  listAutoAgentRuns(autoAgentId: string): AutoAgentRun[] {
    return this.autoAgentRuns.get(autoAgentId) ?? [];
  }

  /** 그 auto-agent 의 가장 최근 running 런 (없으면 null) */
  getActiveAutoAgentRun(autoAgentId: string): AutoAgentRun | null {
    const list = this.autoAgentRuns.get(autoAgentId) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const run = list[i]!;
      if (run.status === 'running') return run;
    }
    return null;
  }

  /**
   * 검증 증거 1건 적재.
   * **`ok` 는 인자로 받지 않고 `exitCode === 0` 으로 서버가 계산한다** — 에이전트가
   * "통과했다"고 주장하는 것과 실제로 통과한 것을 구분하기 위한 지점이다.
   */
  appendVerificationAttempt(
    runId: string,
    attempt: Omit<VerificationAttempt, 'id' | 'ok'>,
  ): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    run.attempts.push({
      ...attempt,
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ok: attempt.exitCode === 0,
    });
    this.bumpMutationVersion();
    return run;
  }

  /** 재작업 1회 소모. 예산을 넘겼으면 false (호출부가 에스컬레이션한다). */
  consumeAutoAgentRework(runId: string): { run: AutoAgentRun; withinBudget: boolean } | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    const next = run.reworkUsed + 1;
    if (next > run.reworkBudget) return { run, withinBudget: false };
    run.reworkUsed = next;
    this.bumpMutationVersion();
    return { run, withinBudget: true };
  }

  /**
   * 런을 닫는다.
   * **`verified` 는 통과 증거가 1개 이상일 때만 허용** — 증거 없이 verified 를 요청하면
   * `escalated`(`no-evidence`) 로 떨어진다. 이것이 "완료는 서버가 소유한다"의 집행 지점이다.
   */
  closeAutoAgentRun(
    runId: string,
    desired: AutoAgentRunStatus,
    escalation?: EscalationReason,
  ): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    if (desired === 'verified' && !run.attempts.some((a) => a.ok)) {
      run.status = 'escalated';
      run.escalation = 'no-evidence';
    } else {
      run.status = desired;
      run.escalation = desired === 'escalated' ? (escalation ?? 'verification-failed') : undefined;
    }
    run.endedAt = Date.now();
    this.bumpMutationVersion();
    return run;
  }

  /** 판정 기록 (표시용 — 판정 자체로 런이 닫히지는 않는다) */
  setAutoAgentRunVerdict(runId: string, verdict: AutoAgentRun['lastVerdict'], reason?: string): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    run.lastVerdict = verdict;
    run.lastVerdictReason = reason;
    this.bumpMutationVersion();
    return run;
  }

  /** 전체 런 맵 (broadcast 스냅샷·체크포인트용) */
  getAutoAgentRunsRecord(): Record<string, AutoAgentRun[]> | undefined {
    // §9 (2d) — 얕은 사본(위 `getAutoAgentSummaries` 와 같은 이유). `appendVerificationAttempt`
    //   가 `run.attempts` 를 제자리로 민다는 사실이 여기서 문제가 안 되는 까닭도 그것이다.
    return this.memoSlice('autoAgentRuns', this.autoAgentRuns, () => {
      if (this.autoAgentRuns.size === 0) return undefined;
      return Object.fromEntries(this.autoAgentRuns);
    });
  }

  /** §4 — 작업 신고 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-report` 로 보낸 did/userActions 신고. */
  addAgentReport(report: AgentReport): void {
    const list = this.agentReports.get(report.agentId) ?? [];
    list.push(report);
    if (list.length > AGENT_REPORT_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_REPORT_MAX_PER_AGENT);
    }
    this.agentReports.set(report.agentId, list);
    this.bumpMutationVersion();
  }

  /** §4 — 작업 신고 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentReportsRecord(): Record<string, AgentReport[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentReports.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentReports', this.agentReports, () => {
      if (this.agentReports.size === 0) return undefined;
      const out: Record<string, AgentReport[]> = {};
      for (const [k, v] of this.agentReports) out[k] = this.stableCopy(v);
      return out;
    });
  }

  /**
   * §5.5 #17-36 — 메인 탭 스티키 메모 **전체 교체**(부분 갱신 ❌ — `setSessionMemos` 와 같은 규약).
   * 빈 목록이면 항목 자체를 지운다(빈 배열만 남은 좀비 키를 만들지 않는다).
   */
  setAgentMemos(agentId: string, memos: SessionMemo[]): boolean {
    const before = JSON.stringify(this.agentMemos.get(agentId) ?? []);
    if (memos.length > 0) this.agentMemos.set(agentId, memos);
    else this.agentMemos.delete(agentId);
    const after = JSON.stringify(this.agentMemos.get(agentId) ?? []);
    if (after === before) return false;
    this.bumpMutationVersion();
    return true;
  }

  /** 영구 삭제는 복구용 저장본에서도 되살리지 않는다. */
  markCanvasMemoDeleted(project: string, id: string): void {
    this.deletedCanvasMemos.set(project, [...new Set([...this.getDeletedCanvasMemoIds(project), id])]);
    this.bumpMutationVersion();
  }

  getDeletedCanvasMemoIds(project: string): string[] {
    return this.deletedCanvasMemos.get(project) ?? [];
  }

  getCanvasMemos(project: string): SessionMemo[] {
    return this.canvasMemos.get(project) ?? [];
  }

  setCanvasMemos(project: string, memos: SessionMemo[]): void {
    // 빈 배열도 삭제 결과다. identity의 이전 판본이 지운 메모를 되살리지 않게 보존한다.
    this.canvasMemos.set(project, memos);
    this.bumpMutationVersion();
  }

  getCanvasMemosRecord(): Record<string, SessionMemo[]> {
    return this.memoSlice('canvasMemos', this.canvasMemos, () => Object.fromEntries(this.canvasMemos));
  }

  getAgentMemos(agentId: string): SessionMemo[] {
    return this.agentMemos.get(agentId) ?? [];
  }

  /** §5.5 #17-36 — 메모 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentMemosRecord(): Record<string, SessionMemo[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentMemos.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentMemos', this.agentMemos, () => {
      if (this.agentMemos.size === 0) return undefined;
      const out: Record<string, SessionMemo[]> = {};
      for (const [k, v] of this.agentMemos) out[k] = this.stableCopy(v);
      return out;
    });
  }

  /**
   * §5.3 #10-4 — 오케스트라 요약(스냅샷 탑재분). `projectName` 1차 키라 Manager 병합이 spread 로 끝난다. 없으면 `undefined`(기본 꺼짐),
   * 런은 최근 `ORCHESTRA_RUN_SNAPSHOT_MAX`건만(전량은 체크포인트).
   */
  getOrchestraSummary(): Record<string, OrchestraSummary> | undefined {
    if (!this.root) return undefined;
    const name = this.getPrimaryProjectName();
    if (!name) return undefined;
    const key = specSettingsKey(this.root);
    const settings = this.orchestraSettings.get(key);
    const runs = this.orchestraRuns.get(key);
    if (!settings && (!runs || runs.length === 0)) return undefined;
    const liveIds = new Set<string>();
    for (const a of this.agents.values()) if (a.customCreated) liveIds.add(a.id);
    const liveKey = [...liveIds].sort().join(',');
    const edgesVersion = this.taskEdges.version;
    const memo = this.orchestraSummaryMemo;
    if (memo && memo.settings === settings && memo.runs === runs && memo.edgesVersion === edgesVersion && memo.liveKey === liveKey) {
      return { [name]: memo.value };
    }
    const value: OrchestraSummary = {
      settings: settings ? { ...settings } : normalizeOrchestraSettings(undefined),
      runs: runs ? orchestraRunsForSnapshot(runs) : [],
    };
    // §5.3 #10-6 (C)(D) — 파생값은 런 전량에서(스냅샷 꼬리만이 아니라). 저장하지 않는다.
    if (runs && runs.length > 0) {
      value.scorecard = orchestraScorecard(runs);
      const suggestions = orchestraSuggestions(runs, [...this.taskEdges.values()], liveIds, Date.now());
      if (suggestions) value.suggestions = suggestions;
    }
    this.orchestraSummaryMemo = { settings, runs, edgesVersion, liveKey, value };
    return { [name]: value };
  }

  /**
   * §5.1 #3-4 (A) — 엔진 `SendMessage` 사후 훅 하나를 링크로 남긴다(보낸 사실만). `main`·하위 에이전트 id 는 한 세션 안의 일이라 남기지 않는다.
   * 받는 이는 글자가 같을 때만 버블로 잇는다 — 이름을 지어 맞추지 않는다.
   */
  private recordSessionMessage(payload: HookEventPayload, agent: BubbleData, subId: string | null): void {
    if (payload.tool_name !== 'SendMessage' || payload.hook_event_name !== 'PostToolUse') return;
    const input = payload.tool_input as Record<string, unknown> | undefined;
    const to = typeof input?.['to'] === 'string' ? (input['to'] as string).trim() : '';
    if (!to) return;
    const bare = to.replace(/\s*\[[^\]]*\]\s*$/, '').trim();
    if (bare === '' || bare === 'main' || /^a[0-9a-z]+-[0-9a-z-]+$/i.test(bare)) return;
    const message = typeof input?.['message'] === 'string' ? (input['message'] as string) : '';
    const firstLine = message.split(/\r?\n/).find((l) => l.trim() !== '')?.trim() ?? '';
    const link: SessionMessageLink = {
      id: payload.tool_use_id ?? `msg-${Date.now().toString(36)}-${this.sessionMessageLinks.length}`,
      fromAgentId: agent.id,
      to,
      preview: firstLine.length > SESSION_MESSAGE_PREVIEW_MAX ? `${firstLine.slice(0, SESSION_MESSAGE_PREVIEW_MAX)}…` : firstLine,
      at: Date.now(),
    };
    if (subId) link.fromSubAgentId = subId;
    const target = this.resolveSessionMessageTarget(bare, agent.id);
    if (target) link.toAgentId = target;
    if (input?.['notify_when_idle'] === true) link.notifyWhenIdle = true;
    if (this.sessionMessageLinks.some((l) => l.id === link.id)) return;
    const next = [...this.sessionMessageLinks, link];
    this.sessionMessageLinks = next.length > SESSION_MESSAGE_LINKS_MAX ? next.slice(next.length - SESSION_MESSAGE_LINKS_MAX) : next;
  }

  /** 받는 이 이름 → 이 프로젝트의 버블 id. 표시명·세션 탭 이름·세션 id 앞자리(8자 이상)와 글자가 같을 때만. */
  private resolveSessionMessageTarget(name: string, fromAgentId: string): string | undefined {
    for (const a of this.agents.values()) {
      if (a.id !== fromAgentId && a.label === name) return a.id;
    }
    const ownIds = new Set([...this.agents.values()].map((a) => a.id));
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (!ownIds.has(sub.parentAgentId) || sub.parentAgentId === fromAgentId) continue;
      if (sub.label === name) return sub.parentAgentId;
      if (name.length >= 8 && typeof sub.sessionId === 'string' && sub.sessionId.startsWith(name)) return sub.parentAgentId;
    }
    return undefined;
  }

  /** 스냅샷에 싣는 메시지 — `live` 는 서버가 지금 시각으로 찍는다(클라는 시계를 보지 않는다, §3.1). */
  getSessionMessagesSnapshot(now: number = Date.now()): SessionMessageLink[] | undefined {
    if (this.sessionMessageLinks.length === 0) return undefined;
    const liveKey = this.sessionMessageLinks.filter((l) => now - l.at < SESSION_MESSAGE_LINK_LIVE_MS).map((l) => l.id).join(',');
    this.sessionMessageLiveKey = liveKey;
    const memo = this.sessionMessagesMemo;
    if (memo && memo.links === this.sessionMessageLinks && memo.liveKey === liveKey) return memo.value;
    const live = new Set(liveKey === '' ? [] : liveKey.split(','));
    const value = this.sessionMessageLinks.map((l) => (live.has(l.id) ? { ...l, live: true } : { ...l }));
    this.sessionMessagesMemo = { links: this.sessionMessageLinks, liveKey, value };
    return value;
  }

  /** 유휴 스윕이 부른다 — 선을 그리던 링크가 만료됐으면 스냅샷을 다시 짓게 하고 참을 돌려준다(새 타이머 ❌). */
  sweepSessionMessages(now: number = Date.now()): boolean {
    if (this.sessionMessageLinks.length === 0) return false;
    const liveKey = this.sessionMessageLinks.filter((l) => now - l.at < SESSION_MESSAGE_LINK_LIVE_MS).map((l) => l.id).join(',');
    if (liveKey === this.sessionMessageLiveKey) return false;
    this.bumpMutationVersion();
    return true;
  }

  /** §5.1 #3-4 (B) — 그 파일을 쓴 에이전트를 남긴다. 파일당·파일 수 상한(관찰이라 저장 ❌). */
  private noteFileWriter(key: string, writerSessionId: string | undefined, at: number): void {
    if (!writerSessionId) return;
    const list = this.recentFileWriters.get(key) ?? [];
    list.push({ sessionId: writerSessionId, at });
    if (list.length > FILE_WRITE_OVERLAP_PER_FILE) list.splice(0, list.length - FILE_WRITE_OVERLAP_PER_FILE);
    this.recentFileWriters.delete(key);
    this.recentFileWriters.set(key, list);
    capMapSize(this.recentFileWriters, MAX_FILE_EDIT_PATHS);
  }

  /** 가장 최근 쓰기로부터 창 안에 서로 다른 에이전트가 둘 이상이면 겹침. 시각은 쓰기끼리만 견준다(지금 시각 ❌ — 스냅샷이 같은 답을 낸다). */
  private fileWriteOverlap(key: string): FileWriteOverlap | undefined {
    const list = this.recentFileWriters.get(key);
    if (!list || list.length < 2) return undefined;
    const lastAt = list[list.length - 1]!.at;
    const inWindow = list.filter((w) => lastAt - w.at <= FILE_WRITE_OVERLAP_WINDOW_MS);
    const agentIds: string[] = [];
    let firstAt: number | undefined;
    for (const w of inWindow) {
      const agentId = this.agents.get(w.sessionId)?.id;
      if (!agentId) continue; // 이 그래프의 버블로 풀리지 않는 세션은 세지 않는다(지어내지 않는다).
      firstAt ??= w.at;
      if (!agentIds.includes(agentId)) agentIds.push(agentId);
    }
    if (agentIds.length < 2 || firstAt === undefined) return undefined;
    return { agentIds, firstAt, lastAt };
  }
  /** §5.3 #10-5 — 설정 덜어내기 요약(오케스트라와 같은 모양). 없으면 `undefined`, 기록은 최근 `CONFIG_TRIM_RUN_SNAPSHOT_MAX`건만. */
  getConfigTrimSummary(): Record<string, ConfigTrimSummary> | undefined {
    if (!this.root) return undefined;
    const name = this.getPrimaryProjectName();
    if (!name) return undefined;
    const key = specSettingsKey(this.root);
    const settings = this.configTrimSettings.get(key);
    const runs = this.configTrimRuns.get(key);
    if (!settings && (!runs || runs.length === 0)) return undefined;
    const memo = this.configTrimSummaryMemo;
    if (memo && memo.settings === settings && memo.runs === runs) return { [name]: memo.value };
    const value: ConfigTrimSummary = {
      settings: settings ? { ...settings } : normalizeConfigTrimSettings(undefined),
      runs: runs ? configTrimRunsForSnapshot(runs) : [],
    };
    this.configTrimSummaryMemo = { settings, runs, value };
    return { [name]: value };
  }
  /** §5.10 — 자동 목표 요약(스냅샷 탑재분, `projectName` 1차 키). 단일 객체로 두면 프로젝트가 둘 이상일 때 Manager 병합이 통째로 떨군다. 꺼진 프로젝트는 `undefined`. */
  getAutoGoalSummary(): Record<string, AutoGoalSummary> | undefined {
    if (!this.root) return undefined;
    const name = this.getPrimaryProjectName();
    if (!name) return undefined;
    const settings = this.autoGoalSettings.get(specSettingsKey(this.root));
    const memo = this.autoGoalSummaryMemo;
    if (memo && memo.name === name && memo.settings === settings && memo.revision === autoGoalDiskRevision()) {
      if (Math.abs(Date.now() - memo.at) >= ProjectGraph.AUTO_GOAL_SUMMARY_TTL) this.refreshAutoGoalSummaryLater();
      return memo.value;
    }
    return this.readAutoGoalSummary(name, settings);
  }

  /** §9 (B) — 절차 문서를 전부 여는 값이라 방송마다 하지 않는다. 밖에서 고친 문서·근거 파일은 이 주기로 따라간다. */
  private static readonly AUTO_GOAL_SUMMARY_TTL = 10_000;
  private autoGoalSummaryMemo: {
    name: string;
    settings: AutoGoalSettings | undefined;
    revision: number;
    at: number;
    value: Record<string, AutoGoalSummary> | undefined;
  } | null = null;
  private autoGoalRefreshPending = false;

  private readAutoGoalSummary(name: string, settings: AutoGoalSettings | undefined): Record<string, AutoGoalSummary> | undefined {
    if (!this.root) return undefined;
    try {
      const summary = computeAutoGoalSummary(this.root, settings, {
        bashHistory: this.buildBashHistoryRecord(),
        sessionGoals: this.getSessionGoalsRecord(),
      });
      const value = summary ? { [name]: summary } : undefined;
      // 판본은 센 뒤에 잡는다 — 세는 동안 굳은 절차가 파일로 쓰인 것까지 이 값에 들어 있다.
      this.autoGoalSummaryMemo = { name, settings, revision: autoGoalDiskRevision(), at: Date.now(), value };
      return value;
    } catch {
      // 요약 하나 때문에 스냅샷 전체가 멎으면 안 된다 — 다음 브로드캐스트가 다시 시도한다.
      return undefined;
    }
  }

  /** 스냅샷을 짓는 중이 아닐 때 다시 센다. 달라졌을 때만 화면을 민다. */
  private refreshAutoGoalSummaryLater(): void {
    if (this.autoGoalRefreshPending) return;
    this.autoGoalRefreshPending = true;
    setImmediate(() => {
      this.autoGoalRefreshPending = false;
      const before = this.autoGoalSummaryMemo;
      if (!before) return;
      const value = this.readAutoGoalSummary(before.name, before.settings);
      const after = this.autoGoalSummaryMemo;
      if (!after || after === before) return;
      if (JSON.stringify(value) === JSON.stringify(before.value)) {
        after.value = before.value; // 같은 내용이면 같은 참조 — 전선 비교가 "그대로"로 끝난다.
        return;
      }
      this.dropSnapshotCache();
      this.asyncChangeCallback?.();
    });
  }
  /** §9 (2b) — 스냅샷 통째 캐시만 비우는 창구(슬라이스 소스는 안 건드린다). 슬라이스 memo 가 소스 버전으로만 다시 도는지 재는 시험이 이것에 기댄다. */
  invalidateSnapshotCache(): void {
    this.bumpMutationVersion();
  }

  /** §4 — 질문 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-questions` 로 보낸 질문 + 제안 프롬프트. */
  addAgentQuestions(q: AgentQuestions): void {
    const list = this.agentQuestions.get(q.agentId) ?? [];
    list.push(q);
    if (list.length > AGENT_QUESTIONS_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_QUESTIONS_MAX_PER_AGENT);
    }
    this.agentQuestions.set(q.agentId, list);
    this.bumpMutationVersion();
  }

  /** §4 — 질문 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentQuestionsRecord(): Record<string, AgentQuestions[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentQuestions.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentQuestions', this.agentQuestions, () => {
      if (this.agentQuestions.size === 0) return undefined;
      const out: Record<string, AgentQuestions[]> = {};
      for (const [k, v] of this.agentQuestions) out[k] = this.stableCopy(v);
      return out;
    });
  }

  /** §4 — 검수 요청 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-review` 로 보낸 검수 요청. */
  addAgentReview(review: AgentReview): void {
    const list = this.agentReviews.get(review.agentId) ?? [];
    list.push(review);
    if (list.length > AGENT_REVIEWS_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_REVIEWS_MAX_PER_AGENT);
    }
    this.agentReviews.set(review.agentId, list);
    this.bumpMutationVersion();
  }

  /** §4 — 검수 요청 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentReviewsRecord(): Record<string, AgentReview[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentReviews.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentReviews', this.agentReviews, () => {
      if (this.agentReviews.size === 0) return undefined;
      const out: Record<string, AgentReview[]> = {};
      for (const [k, v] of this.agentReviews) out[k] = this.stableCopy(v);
      return out;
    });
  }

  rememberTeamReview(agentId: string, cardId: string, location: NonNullable<AgentReview['teamReview']>): boolean {
    const cards = this.agentReviews.get(agentId);
    if (!cards?.some((card) => card.id === cardId)) return false;
    this.agentReviews.set(agentId, cards.map((card) => card.id === cardId ? { ...card, teamReview: location } : card));
    this.bumpMutationVersion();
    return true;
  }

  /** §4 — 번호 목록 정렬 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-list` 로 보낸 번호 목록. */
  addAgentList(list: AgentList): void {
    const arr = this.agentLists.get(list.agentId) ?? [];
    arr.push(list);
    if (arr.length > AGENT_LISTS_MAX_PER_AGENT) {
      arr.splice(0, arr.length - AGENT_LISTS_MAX_PER_AGENT);
    }
    this.agentLists.set(list.agentId, arr);
    this.bumpMutationVersion();
  }

  /** §4 — 번호 목록 정렬 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentListsRecord(): Record<string, AgentList[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentLists.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentLists', this.agentLists, () => {
      if (this.agentLists.size === 0) return undefined;
      const out: Record<string, AgentList[]> = {};
      for (const [k, v] of this.agentLists) out[k] = this.stableCopy(v);
      return out;
    });
  }

  /** §4 — 피드백 upsert(targetId 별 1건 — 재평가는 verdict 교체). `verdict:null` 은 평가 철회. 캡 = AGENT_FEEDBACK_MAX_PER_AGENT. */
  setAgentFeedback(feedback: AgentFeedback): void {
    const arr = (this.agentFeedbacks.get(feedback.agentId) ?? []).filter(
      (f) => !(f.targetType === feedback.targetType && f.targetId === feedback.targetId),
    );
    arr.push(feedback);
    if (arr.length > AGENT_FEEDBACK_MAX_PER_AGENT) {
      arr.splice(0, arr.length - AGENT_FEEDBACK_MAX_PER_AGENT);
    }
    this.agentFeedbacks.set(feedback.agentId, arr);
    this.bumpMutationVersion();
  }

  /** §4 — 피드백 철회(그 target 의 기존 평가 제거). 제거했으면 true. */
  removeAgentFeedback(agentId: string, targetType: string, targetId: string): boolean {
    const arr = this.agentFeedbacks.get(agentId);
    if (!arr) return false;
    const next = arr.filter((f) => !(f.targetType === targetType && f.targetId === targetId));
    if (next.length === arr.length) return false;
    if (next.length === 0) this.agentFeedbacks.delete(agentId);
    else this.agentFeedbacks.set(agentId, next);
    this.bumpMutationVersion();
    return true;
  }

  /** §4 — 피드백 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentFeedbacksRecord(): Record<string, AgentFeedback[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentFeedbacks.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.memoSlice('agentFeedbacks', this.agentFeedbacks, () => {
      if (this.agentFeedbacks.size === 0) return undefined;
      const out: Record<string, AgentFeedback[]> = {};
      for (const [k, v] of this.agentFeedbacks) out[k] = this.stableCopy(v);
      return out;
    });
  }

  /** §4 — 한 에이전트의 피드백 목록(스폰 다이제스트 주입/distill 용). */
  getAgentFeedbacksForAgent(agentId: string): AgentFeedback[] {
    return [...(this.agentFeedbacks.get(agentId) ?? [])];
  }

  // §5.5 #17-11 — 세션 반복 실행(루프)

  /** 한 세션 탭의 루프 설정 (없으면 undefined). */
  getSessionLoop(subAgentId: string): SessionLoop | undefined {
    return this.sessionLoops.get(subAgentId);
  }

  /** 루프 설정 저장(생성/전체 교체). 호출자가 이미 정규화한 값을 넣는다. */
  setSessionLoop(loop: SessionLoop): void {
    this.sessionLoops.set(loop.subAgentId, loop);
    this.bumpMutationVersion();
  }

  /** 루프 부분 갱신 (진행 카운트·상태·타이머 필드). 대상이 없으면 undefined. */
  updateSessionLoop(subAgentId: string, patch: Partial<SessionLoop>): SessionLoop | undefined {
    const cur = this.sessionLoops.get(subAgentId);
    if (!cur) return undefined;
    const next: SessionLoop = { ...cur, ...patch, updatedAt: Date.now() };
    this.sessionLoops.set(subAgentId, next);
    this.bumpMutationVersion();
    return next;
  }

  /** 루프 설정 삭제 (세션 탭 닫힘/사용자 삭제). 지웠으면 true. */
  deleteSessionLoop(subAgentId: string): boolean {
    if (!this.sessionLoops.delete(subAgentId)) return false;
    this.bumpMutationVersion();
    return true;
  }

  /** 한 에이전트에 속한 루프 전부 (전체 중지·에이전트 제거 시 순회용). */
  getSessionLoopsForAgent(agentId: string): SessionLoop[] {
    const out: SessionLoop[] = [];
    for (const loop of this.sessionLoops.values()) {
      if (loop.agentId === agentId) out.push(loop);
    }
    return out;
  }

  /** 한 에이전트의 루프 전부 삭제 (에이전트 영구 제거). 지운 subAgentId 목록. */
  deleteSessionLoopsForAgent(agentId: string): string[] {
    const removed: string[] = [];
    for (const [subId, loop] of this.sessionLoops) {
      if (loop.agentId === agentId) removed.push(subId);
    }
    for (const subId of removed) this.sessionLoops.delete(subId);
    if (removed.length > 0) this.bumpMutationVersion();
    return removed;
  }

  /** 루프 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getSessionLoopsRecord(): Record<string, SessionLoop> | undefined {
    // §9 (2d) — 루프는 항상 `set` 으로 통째 교체된다(`setSessionLoop`/`updateSessionLoop`).
    //   그래서 맵 버전이 곧 이 사본의 유효기간이다.
    return this.memoSlice('sessionLoops', this.sessionLoops, () => {
      if (this.sessionLoops.size === 0) return undefined;
      const out: Record<string, SessionLoop> = {};
      for (const [k, v] of this.sessionLoops) out[k] = { ...v };
      return out;
    });
  }

  // ─── §5.5 #17-35 — 검증(Verify) ───

  /** 한 세션 탭의 검증 이력(최신 우선). 없으면 빈 배열. */
  getVerificationRuns(subAgentId: string): VerificationRun[] {
    return this.verificationRuns.get(subAgentId) ?? [];
  }

  /**
   * 그 탭에서 아직 안 끝난 검증(있으면).
   * 겹쳐 쏘지 않기 위한 판정 — 루프의 "큐에 안 끝난 명령이 있으면 쏘지 않는다"와 같은 규율.
   */
  getActiveVerificationRun(subAgentId: string): VerificationRun | undefined {
    return this.getVerificationRuns(subAgentId).find((r) => r.status === 'queued' || r.status === 'running');
  }

  /** 검증 한 건 추가(최신이 앞). 세션당 상한을 넘으면 오래된 것부터 잘린다. */
  addVerificationRun(run: VerificationRun): VerificationRun {
    const list = this.verificationRuns.get(run.subAgentId) ?? [];
    const next = [run, ...list].slice(0, VERIFICATION_RUNS_MAX_PER_SESSION);
    this.verificationRuns.set(run.subAgentId, next);
    this.bumpMutationVersion();
    return run;
  }

  /** id 로 찾기 — REST 는 subAgentId 를 모르고 들어온다. */
  findVerificationRun(runId: string): VerificationRun | undefined {
    for (const list of this.verificationRuns.values()) {
      const hit = list.find((r) => r.id === runId);
      if (hit) return hit;
    }
    return undefined;
  }

  /** 검증 부분 갱신(상태·판정·증거). 대상이 없으면 undefined. */
  updateVerificationRun(runId: string, patch: Partial<VerificationRun>): VerificationRun | undefined {
    for (const [subId, list] of this.verificationRuns) {
      const idx = list.findIndex((r) => r.id === runId);
      if (idx < 0) continue;
      const next: VerificationRun = { ...list[idx]!, ...patch };
      const copy = [...list];
      copy[idx] = next;
      this.verificationRuns.set(subId, copy);
      this.bumpMutationVersion();
      return next;
    }
    return undefined;
  }

  /** 검증 한 줄 삭제(사용자가 목록에서 지움). 지웠으면 true. */
  deleteVerificationRun(runId: string): boolean {
    for (const [subId, list] of this.verificationRuns) {
      const next = list.filter((r) => r.id !== runId);
      if (next.length === list.length) continue;
      if (next.length === 0) this.verificationRuns.delete(subId);
      else this.verificationRuns.set(subId, next);
      this.bumpMutationVersion();
      return true;
    }
    return false;
  }

  /** 한 에이전트의 검증 전부 삭제(에이전트 영구 제거). 지운 건수. */
  deleteVerificationRunsForAgent(agentId: string): number {
    let removed = 0;
    for (const [subId, list] of [...this.verificationRuns]) {
      const next = list.filter((r) => r.agentId !== agentId);
      if (next.length === list.length) continue;
      removed += list.length - next.length;
      if (next.length === 0) this.verificationRuns.delete(subId);
      else this.verificationRuns.set(subId, next);
    }
    if (removed > 0) this.bumpMutationVersion();
    return removed;
  }

  /** 검증 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getVerificationRunsRecord(): Record<string, VerificationRun[]> | undefined {
    // §9 (2d) — 이 슬라이스는 **깊은 사본**이라 제자리 변경이 사본에 안 비친다.
    //   갱신 경로는 전부 `set` 을 타지만(`updateVerificationRun` 은 배열을 복사해 다시 넣는다)
    //   그것만 믿지 않는다 — `SLICE_MEMO_TTL` 이 둘째 층이다.
    return this.memoSlice('verificationRuns', this.verificationRuns, () => {
      if (this.verificationRuns.size === 0) return undefined;
      const out: Record<string, VerificationRun[]> = {};
      for (const [k, v] of this.verificationRuns) out[k] = v.map((r) => ({ ...r, attempts: [...r.attempts] }));
      return out;
    });
  }

  // §5.5 #17-35 ⑨ — 시연(재현 절차). 검증 이력과 같은 모양이지만 디스크 그림이 딸려 있어, 잘리거나 지워지는 경로는 "지워진 레코드"를 돌려주고
  // 프레임 폴더는 호출자(서버)가 지운다 — 이 클래스는 파일시스템을 안 만진다(§3.1).

  /** 한 세션 탭의 시연 목록(최신 우선). 없으면 빈 배열. */
  getVerificationDemos(subAgentId: string): VerificationDemo[] {
    return this.verificationDemos.get(subAgentId) ?? [];
  }

  /** 시연 한 건 추가(최신이 앞). 상한을 넘겨 **밀려난 것들**을 돌려준다(그림 정리는 호출자 몫). */
  addVerificationDemo(demo: VerificationDemo): VerificationDemo[] {
    const list = this.verificationDemos.get(demo.subAgentId) ?? [];
    const all = [demo, ...list];
    this.verificationDemos.set(demo.subAgentId, all.slice(0, VERIFICATION_DEMO_MAX_PER_SESSION));
    this.bumpMutationVersion();
    return all.slice(VERIFICATION_DEMO_MAX_PER_SESSION);
  }

  /** id 로 찾기 — REST 는 subAgentId 를 모르고 들어온다. */
  findVerificationDemo(demoId: string): VerificationDemo | undefined {
    for (const list of this.verificationDemos.values()) {
      const hit = list.find((d) => d.id === demoId);
      if (hit) return hit;
    }
    return undefined;
  }

  /** 시연 부분 갱신(이름·단계·기대 결과 고치기). 대상이 없으면 undefined. */
  updateVerificationDemo(demoId: string, patch: Partial<VerificationDemo>): VerificationDemo | undefined {
    for (const [subId, list] of this.verificationDemos) {
      const idx = list.findIndex((d) => d.id === demoId);
      if (idx < 0) continue;
      const next = normalizeVerificationDemo({ ...list[idx]!, ...patch });
      const copy = [...list];
      copy[idx] = next;
      this.verificationDemos.set(subId, copy);
      this.bumpMutationVersion();
      return next;
    }
    return undefined;
  }

  /** 시연 한 건 삭제. **지운 레코드**를 돌려준다(호출자가 그 프레임 폴더를 지운다). */
  deleteVerificationDemo(demoId: string): VerificationDemo | undefined {
    for (const [subId, list] of this.verificationDemos) {
      const hit = list.find((d) => d.id === demoId);
      if (!hit) continue;
      const next = list.filter((d) => d.id !== demoId);
      if (next.length === 0) this.verificationDemos.delete(subId);
      else this.verificationDemos.set(subId, next);
      this.bumpMutationVersion();
      return hit;
    }
    return undefined;
  }

  /** 한 에이전트의 시연 전부 삭제(에이전트 영구 제거). 지운 레코드들. */
  deleteVerificationDemosForAgent(agentId: string): VerificationDemo[] {
    const removed: VerificationDemo[] = [];
    for (const [subId, list] of [...this.verificationDemos]) {
      const next = list.filter((d) => d.agentId !== agentId);
      if (next.length === list.length) continue;
      for (const d of list) if (d.agentId === agentId) removed.push(d);
      if (next.length === 0) this.verificationDemos.delete(subId);
      else this.verificationDemos.set(subId, next);
    }
    if (removed.length > 0) this.bumpMutationVersion();
    return removed;
  }

  /** 시연 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getVerificationDemosRecord(): Record<string, VerificationDemo[]> | undefined {
    // §9 (2d) — `verificationRuns` 와 같은 규약(깊은 사본 + TTL 둘째 층).
    return this.memoSlice('verificationDemos', this.verificationDemos, () => {
      if (this.verificationDemos.size === 0) return undefined;
      const out: Record<string, VerificationDemo[]> = {};
      for (const [k, v] of this.verificationDemos) {
        out[k] = v.map((d) => ({ ...d, steps: [...d.steps], frames: [...d.frames] }));
      }
      return out;
    });
  }

  // ─── §5.5 #17-28 — 컨텍스트 주입원 오버라이드 ───

  /**
   * 오버라이드 한 건 — `enabled: null` 은 그 층의 명시값 해제. 켬(true)도 저장한다(위층이 꺼도 이 층에서 켠 것은 켜져야 한다).
   * 층은 `scope.level` 로만 — 늘 따라오는 `agentId` 로 추론하면 에이전트 층 설정이 프로젝트 층에 걸린다.
   */
  setContextOverride(
    scope: { level: ContextScopeLevel; projectKey?: string; subAgentId?: string; agentId?: string },
    sourceId: string,
    enabled: boolean | null,
  ): void {
    if (!sourceId) return;
    if (scope.level === 'session') {
      if (!scope.subAgentId) return;
      const cur = this.contextOverridesSession.get(scope.subAgentId)
        ?? { agentId: scope.agentId ?? '', values: new Map<string, boolean>() };
      if (scope.agentId) cur.agentId = scope.agentId;
      if (enabled === null) cur.values.delete(sourceId);
      else cur.values.set(sourceId, enabled);
      if (cur.values.size === 0) this.contextOverridesSession.delete(scope.subAgentId);
      else this.contextOverridesSession.set(scope.subAgentId, cur);
    } else if (scope.level === 'agent') {
      if (!scope.agentId) return;
      const cur = this.contextOverridesAgent.get(scope.agentId) ?? new Map<string, boolean>();
      if (enabled === null) cur.delete(sourceId);
      else cur.set(sourceId, enabled);
      if (cur.size === 0) this.contextOverridesAgent.delete(scope.agentId);
      else this.contextOverridesAgent.set(scope.agentId, cur);
    } else {
      if (!scope.projectKey) return; // 프로젝트 키를 못 구했으면 아무것도 하지 않는다(조용한 오적용 방지).
      const cur = this.contextOverridesProject.get(scope.projectKey) ?? new Map<string, boolean>();
      if (enabled === null) cur.delete(sourceId);
      else cur.set(sourceId, enabled);
      if (cur.size === 0) this.contextOverridesProject.delete(scope.projectKey);
      else this.contextOverridesProject.set(scope.projectKey, cur);
    }
    this.contextOverridesUpdatedAt = Date.now();
    this.bumpMutationVersion();
  }

  /** 한 층의 오버라이드를 통째로 비운다(= 그 층은 위에서 물려받음). 지운 게 있으면 true. */
  clearContextOverrides(scope: { level: ContextScopeLevel; projectKey?: string; subAgentId?: string; agentId?: string }): boolean {
    let changed = false;
    if (scope.level === 'session') changed = scope.subAgentId ? this.contextOverridesSession.delete(scope.subAgentId) : false;
    else if (scope.level === 'agent') changed = scope.agentId ? this.contextOverridesAgent.delete(scope.agentId) : false;
    else changed = scope.projectKey ? this.contextOverridesProject.delete(scope.projectKey) : false;
    if (!changed) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.bumpMutationVersion();
    return true;
  }

  /** 세션 탭이 닫힐 때 그 탭의 오버라이드도 함께 정리(좀비 설정 차단 — 루프·목표와 같은 규칙). */
  deleteContextOverridesForSession(subAgentId: string): boolean {
    if (!this.contextOverridesSession.delete(subAgentId)) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.bumpMutationVersion();
    return true;
  }

  /**
   * 에이전트 버블이 사라질 때 그 버블 층 + 그 버블이 소유한 세션 층을 함께 정리.
   * 버블이 없으면 그 설정에 닿을 화면도 없다 — 남겨 두면 체크포인트만 불리는 좀비가 된다.
   */
  deleteContextOverridesForAgent(agentId: string): boolean {
    let changed = this.contextOverridesAgent.delete(agentId);
    for (const [sub, entry] of [...this.contextOverridesSession]) {
      if (entry.agentId !== agentId) continue;
      this.contextOverridesSession.delete(sub);
      changed = true;
    }
    if (!changed) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.bumpMutationVersion();
    return true;
  }

  /**
   * 오버라이드 전체 (스냅샷/게이트 공용). 아무것도 없으면 undefined.
   * `agentIds` 를 주면 그 에이전트들에 속한 세션 층만 담는다(프로젝트별 체크포인트가 쓴다).
   */
  getContextOverrides(filter?: { projectKey?: string; agentIds?: Set<string> }): ContextOverrides | undefined {
    const projects: Record<string, ContextOverrideMap> = {};
    for (const [key, map] of this.contextOverridesProject) {
      if (filter?.projectKey && key !== filter.projectKey) continue;
      if (map.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of map) rec[k] = v;
      projects[key] = rec;
    }
    const agents: Record<string, ContextOverrideMap> = {};
    for (const [agentId, map] of this.contextOverridesAgent) {
      if (filter?.agentIds && !filter.agentIds.has(agentId)) continue;
      if (map.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of map) rec[k] = v;
      agents[agentId] = rec;
    }
    const sessions: Record<string, ContextOverrideMap> = {};
    for (const [sub, entry] of this.contextOverridesSession) {
      if (filter?.agentIds && !filter.agentIds.has(entry.agentId)) continue;
      if (entry.values.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of entry.values) rec[k] = v;
      sessions[sub] = rec;
    }
    if (Object.keys(projects).length === 0 && Object.keys(agents).length === 0 && Object.keys(sessions).length === 0) return undefined;
    return { projects, agents, sessions, updatedAt: this.contextOverridesUpdatedAt };
  }

  /**
   * 체크포인트 복원·병합용 — **없는 키만** 채운다(메모리에 있는 현재 뜻을 디스크가 이기지 않게).
   * 세션 층의 소속 에이전트는 저장 포맷에 없으므로 복원 시 세션→에이전트 역참조로 다시 채운다.
   */
  restoreContextOverrides(saved: ContextOverrides | undefined): void {
    if (!saved) return;
    for (const [projectKey, rec] of Object.entries(saved.projects ?? {})) {
      const cur = this.contextOverridesProject.get(projectKey) ?? new Map<string, boolean>();
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.has(k)) cur.set(k, v);
      }
      if (cur.size > 0) this.contextOverridesProject.set(projectKey, cur);
    }
    // `agents` 는 이 층이 생기기 전 디스크에는 없다 — `?? {}` 라 옛 체크포인트도 그대로 복원된다.
    for (const [agentId, rec] of Object.entries(saved.agents ?? {})) {
      const cur = this.contextOverridesAgent.get(agentId) ?? new Map<string, boolean>();
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.has(k)) cur.set(k, v);
      }
      if (cur.size > 0) this.contextOverridesAgent.set(agentId, cur);
    }
    for (const [sub, rec] of Object.entries(saved.sessions ?? {})) {
      const cur = this.contextOverridesSession.get(sub)
        ?? { agentId: this.getAgentIdForSubAgent(sub) ?? '', values: new Map<string, boolean>() };
      if (!cur.agentId) cur.agentId = this.getAgentIdForSubAgent(sub) ?? '';
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.values.has(k)) cur.values.set(k, v);
      }
      if (cur.values.size > 0) this.contextOverridesSession.set(sub, cur);
    }
    if (saved.updatedAt > this.contextOverridesUpdatedAt) this.contextOverridesUpdatedAt = saved.updatedAt;
  }

  /** subAgentId → 소속 에이전트 버블 id. 못 찾으면 undefined(오버라이드는 그대로 살아 있고 필터에서만 빠진다). */
  private getAgentIdForSubAgent(subAgentId: string): string | undefined {
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (sub.id === subAgentId) return sub.parentAgentId;
    }
    return undefined;
  }

  // §5.5 #17-17 — 세션 목표(Goal)

  /** 한 세션 탭의 목표 (없으면 undefined). */
  getSessionGoal(subAgentId: string): SessionGoal | undefined {
    return this.sessionGoals.get(subAgentId);
  }

  /**
   * 목표 저장(생성/문장 수정/상태 변경). 진행률·이력은 보존한다 —
   * 사용자가 목표를 다듬는 것과 진행을 되감는 것은 다른 일이기 때문.
   * 문장이 실제로 바뀌면 `revision++` → plan 자동 폴백이 다시 열린다(③).
   */
  setSessionGoal(input: {
    agentId: string;
    subAgentId: string;
    text: string;
    status?: SessionGoalStatus;
    /** §5.5 #17-17 — 최초 생성 때 함께 세우는 단계(이후 편집은 진행 갱신 경로로 간다). */
    steps?: GoalStepInput[];
    /** §5.5 #17-17 — 문장을 쓴 주체. 사용자가 손대면 'user' 로 굳어 자동 교체가 멈춘다(⑧). */
    authoredBy?: 'session' | 'user';
    /** §5.5 #17-17 — 이 목표가 딸려 나온 세션 명령(자동 교체 판단 기준). */
    sourceCommand?: string;
  }): SessionGoal {
    const now = Date.now();
    const prev = this.sessionGoals.get(input.subAgentId);
    const textChanged = !prev || prev.text !== input.text;
    const steps = input.steps ? rebuildGoalSteps(prev?.steps ?? [], input.steps, now) : (prev?.steps ?? []);
    // §5.5 #17-17 ⑰(c) — 문장이 실제로 바뀌면 옛 문장이 변천 기록으로 밀린다(같은 문장 재저장은 아니다).
    const pastTexts = prev && textChanged ? pushPastText(prev, prev.text) : prev?.pastTexts;
    const next: SessionGoal = {
      agentId: input.agentId,
      subAgentId: input.subAgentId,
      text: input.text,
      // 문장을 실제로 바꾼 주체만 주인을 갱신한다 — 상태만 바꾸는 저장이 주인을 뒤집지 않게.
      authoredBy: textChanged ? (input.authoredBy ?? 'user') : (prev?.authoredBy ?? input.authoredBy ?? 'session'),
      ...(input.sourceCommand !== undefined
        ? { sourceCommand: input.sourceCommand }
        : prev?.sourceCommand !== undefined ? { sourceCommand: prev.sourceCommand } : {}),
      steps,
      // 단계가 있으면 퍼센트는 언제나 체크리스트에서 나온다(①③).
      percent: steps.length > 0 ? deriveGoalPercent(steps) : (prev?.percent ?? 0),
      status: input.status ?? prev?.status ?? 'active',
      ...(prev?.note !== undefined ? { note: prev.note } : {}),
      history: prev ? [...prev.history] : [],
      revision: prev ? prev.revision + (textChanged ? 1 : 0) : 0,
      ...(prev?.lastExplicitRevision !== undefined ? { lastExplicitRevision: prev.lastExplicitRevision } : {}),
      ...(prev?.lastExplicitAt !== undefined ? { lastExplicitAt: prev.lastExplicitAt } : {}),
      ...(prev?.lastProgressAt !== undefined ? { lastProgressAt: prev.lastProgressAt } : {}),
      ...(pastTexts && pastTexts.length > 0 ? { pastTexts } : {}),
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    this.sessionGoals.set(input.subAgentId, next);
    this.bumpMutationVersion();
    return next;
  }

  /**
   * 진행 갱신 — §5.5 #17-17 ③: 단계가 있으면 퍼센트는 오직 `done/전체`. 단계가 없을 때만 숫자를 받되 지금 개정판에 명시 신고가 왔으면 `plan` 폴백은 덮지 않는다.
   * 사용자 편집도 이 문으로 온다(`source:'user'` — 이력을 한 곳에). 바뀐 게 없으면 undefined.
   */
  noteSessionGoalProgress(
    subAgentId: string,
    input: {
      percent?: number;
      note?: string;
      steps?: GoalStepInput[];
      /** §5.5 #17-17 — 에이전트가 자기 목표 문장을 다듬을 때(사용자가 쓴 문장은 못 덮는다). */
      goal?: string;
      source: SessionGoalProgressSource;
    },
  ): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const explicit = input.source !== 'plan';
    const now = Date.now();

    // 목표 문장 갱신 — 세션이 쓴 목표일 때만. 사용자가 고친 문장은 세션이 덮지 않는다(⑧).
    const goalText = input.goal?.trim() ? input.goal.trim().slice(0, SESSION_GOAL_TEXT_MAX) : undefined;
    const textChanged = !!goalText && goalText !== cur.text && cur.authoredBy !== 'user';

    // 단계 목록이 왔으면 본문 일치로 기존 id 를 재사용해 다시 세운다(체크박스가 튀지 않게 — ⑧).
    const nextSteps = input.steps ? rebuildGoalSteps(cur.steps, input.steps, now) : cur.steps;
    const stepsChanged = input.steps ? !sameGoalSteps(cur.steps, nextSteps) : false;

    let percent: number;
    if (nextSteps.length > 0) {
      percent = deriveGoalPercent(nextSteps);
    } else {
      if (!explicit && cur.lastExplicitRevision === cur.revision) return undefined;
      if (input.percent === undefined && !textChanged) return undefined;
      percent = input.percent === undefined
        ? cur.percent
        : Math.max(0, Math.min(100, Math.round(input.percent)));
    }

    const note = input.note?.trim() ? input.note.trim().slice(0, SESSION_GOAL_NOTE_MAX) : undefined;
    const changed = stepsChanged || textChanged || percent !== cur.percent || (note !== undefined && note !== cur.note);
    if (!changed) return undefined;

    const entry: SessionGoalProgress = { at: now, percent, source: input.source, ...(note ? { note } : {}) };
    const history = [...cur.history, entry];
    if (history.length > SESSION_GOAL_HISTORY_MAX) history.splice(0, history.length - SESSION_GOAL_HISTORY_MAX);

    // §5.5 #17-17 ⑰(c) — 세션이 문장을 다듬어도 옛 문장은 변천 기록에 남는다.
    const pastTexts = textChanged ? pushPastText(cur, cur.text) : undefined;
    const next: SessionGoal = {
      ...cur,
      ...(textChanged ? { text: goalText!, revision: cur.revision + 1 } : {}),
      ...(pastTexts && pastTexts.length > 0 ? { pastTexts } : {}),
      steps: nextSteps,
      percent,
      ...(note ? { note } : {}),
      history,
      lastProgressAt: now,
      ...(explicit ? { lastExplicitRevision: cur.revision, lastExplicitAt: now } : {}),
      updatedAt: now,
    };
    this.sessionGoals.set(subAgentId, next);
    this.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ① — 세션이 `TodoWrite` 로 세운 계획을 목표 창으로 옮긴다(문장 = 지금 명령, 단계 = 계획).
   * 활성 목표는 명령 문자열이 달라도 유지한다. 닫힌 세션 소유 목표만 새 명령으로 다시 연다.
   * 계획은 현재 목표의 체크리스트를 갱신하며, 바뀐 게 없으면 undefined.
   */
  syncSessionGoalFromPlan(
    subAgentId: string,
    input: { agentId: string; command?: string; steps: { text: string; status?: SessionGoalStepStatus }[] },
  ): SessionGoal | undefined {
    if (input.steps.length === 0) return undefined;
    const cur = this.sessionGoals.get(subAgentId);
    const command = input.command?.trim() ? input.command.trim() : undefined;

    // (a) 아직 목표가 없다 = 이 세션이 처음으로 일을 벌였다 → 목표 카드를 만든다.
    // (b) 명시적으로 닫힌 세션 소유 목표에 다른 명령이 왔다 → 새 목표를 시작한다.
    // 활성 목표의 범위는 후속 질문이 아니라 명시적인 goal 갱신으로 바꾼다.
    const isNewWork = !!cur && cur.status !== 'active' && cur.authoredBy === 'session'
      && !!command && cur.sourceCommand !== command;
    if (!cur || isNewWork) {
      // 명령 전문은 몇 백 줄일 수도 있다 — 사이드바 머리글로 읽히게 첫 문단만 짧게 세운다.
      //   에이전트가 나중에 `goal` 신고로 제대로 된 한 문장으로 다듬는다(⑧ b).
      const text = summarizeGoalSeed(command ?? cur?.text ?? '');
      if (!text) return undefined; // 목표라고 부를 문장조차 없으면 카드를 만들지 않는다
      return this.setSessionGoal({
        agentId: input.agentId,
        subAgentId,
        text,
        status: 'active',
        // 새 일이면 옛 단계를 물려받지 않게 이전 목록을 비우고 시작한다.
        steps: isNewWork ? this.replaceGoalSteps(subAgentId, input.steps) : input.steps,
        authoredBy: 'session',
        ...(command ? { sourceCommand: command } : {}),
      });
    }

    // (c) 같은 일의 계획 갱신 → 체크리스트만 따라 움직인다.
    return this.noteSessionGoalProgress(subAgentId, { steps: input.steps, source: 'plan' });
  }

  /**
   * §5.5 #17-17 ⑨ — 목표는 명령이 세션 탭으로 발사되는 순간 그 머리글로 태어난다(단계는 계획이 오면 붙는다).
   * `TodoWrite` 에만 묶지 마라 — 계획이 없어도 목표를 만든다. 이미 활성인 목표는 후속 입력으로 초기화하지 않는다.
   */
  seedSessionGoalFromCommand(
    subAgentId: string,
    input: { agentId: string; command: string },
  ): SessionGoal | undefined {
    const command = input.command.trim();
    const text = summarizeGoalSeed(command);
    if (!text) return undefined; // 목표라고 부를 문장조차 없으면 카드를 만들지 않는다
    const cur = this.sessionGoals.get(subAgentId);
    if (cur) {
      if (cur.authoredBy === 'user') return undefined; // 사용자가 준 방향은 명령이 지우지 않는다
      if (cur.status === 'active') return undefined; // 후속 입력만으로 작업 범위를 바꾸지 않는다
      if (cur.sourceCommand === command) return undefined; // 같은 일 — 이미 이 명령으로 서 있다
      this.resetGoalForNewWork(subAgentId); // 새 일 — 옛 단계·퍼센트·메모를 물려받지 않는다
    }
    return this.setSessionGoal({
      agentId: input.agentId,
      subAgentId,
      text,
      status: 'active',
      steps: [],
      authoredBy: 'session',
      sourceCommand: command,
    });
  }

  /** 새 일로 갈아탈 때 옛 단계를 먼저 비운다(id 재사용이 옛 목록을 끌고 오지 않게). */
  private replaceGoalSteps(
    subAgentId: string,
    steps: { text: string; status?: SessionGoalStepStatus }[],
  ): { text: string; status?: SessionGoalStepStatus }[] {
    this.resetGoalForNewWork(subAgentId);
    return steps;
  }

  /** 새 일로 갈아타기 전 청소(단계·퍼센트·진행 메모) — 없으면 명령만으로 태어나는 경로(`seedSessionGoalFromCommand`)에 지난 목표의 퍼센트가 얹힌다. */
  private resetGoalForNewWork(subAgentId: string): void {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return;
    const {
      note: _dropped, lastExplicitRevision: _explicitRevision,
      lastExplicitAt: _explicitAt, lastProgressAt: _progressAt, ...rest
    } = cur;
    this.sessionGoals.set(subAgentId, { ...rest, steps: [], percent: 0 });
  }

  /** 목표 삭제 (세션 탭 닫힘/사용자 해제). 지웠으면 true. */
  deleteSessionGoal(subAgentId: string): boolean {
    if (!this.sessionGoals.delete(subAgentId)) return false;
    this.bumpMutationVersion();
    return true;
  }

  /** 한 에이전트에 속한 목표 전부 (에이전트 제거 시 순회용). */
  getSessionGoalsForAgent(agentId: string): SessionGoal[] {
    const out: SessionGoal[] = [];
    for (const goal of this.sessionGoals.values()) {
      if (goal.agentId === agentId) out.push(goal);
    }
    return out;
  }

  /** 한 에이전트의 목표 전부 삭제 (에이전트 영구 제거). 지운 subAgentId 목록. */
  deleteSessionGoalsForAgent(agentId: string): string[] {
    const removed: string[] = [];
    for (const [subId, goal] of this.sessionGoals) {
      if (goal.agentId === agentId) removed.push(subId);
    }
    for (const subId of removed) this.sessionGoals.delete(subId);
    if (removed.length > 0) this.bumpMutationVersion();
    return removed;
  }

  /** 목표 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  /**
   * §9 — 세션 목표 전선용 사본 메모(객체 판). 목표는 통째로 교체되고 `steps`/`history` 를 제자리로 고치지 않는다 — 원본 참조가 곧 버전이다.
   * 없으면 매 스냅샷 목표 전부를 깊은 복사한다(실측 93개·171KB).
   */
  private sessionGoalViewCache = new WeakMap<SessionGoal, SessionGoal>();

  getSessionGoalsRecord(): Record<string, SessionGoal> | undefined {
    // §9 (2d) — 바깥층(순회) memo. 안쪽 `sessionGoalViewCache`(값 사본 memo)와 층이 다르다 — **한쪽이 있다고 다른 쪽을 지우지 마라**
    // (이쪽이 없으면 순회가 매번 돌고, 저쪽이 없으면 TTL 마다 참조가 전부 바뀌어 증분이 무너진다).
    return this.memoSlice('sessionGoals', this.sessionGoals, () => {
      if (this.sessionGoals.size === 0) return undefined;
      const out: Record<string, SessionGoal> = {};
      for (const [k, v] of this.sessionGoals) {
        let view = this.sessionGoalViewCache.get(v);
        if (view === undefined) {
          view = { ...v, steps: [...v.steps], history: [...v.history] };
          this.sessionGoalViewCache.set(v, view);
        }
        out[k] = view;
      }
      return out;
    });
  }

  /** §5.5 #17-17 ⑪(d) — 사용자가 단계 목록을 다시 세운다(끼워 넣기·삭제·순서). 본문이 같은 단계의 id·상태는 재사용(⑧). ⑲ — 새 본문만 `user`, 재사용분은 원래 주인. */
  setUserGoalSteps(
    subAgentId: string,
    raw: GoalStepInput[],
  ): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const now = Date.now();
    const pool = new Map<string, SessionGoalStep[]>();
    for (const p of cur.steps) {
      const list = pool.get(p.text);
      if (list) list.push(p);
      else pool.set(p.text, [p]);
    }
    const steps: SessionGoalStep[] = [];
    for (const item of raw.slice(0, SESSION_GOAL_STEPS_MAX)) {
      const text = (item?.text ?? '').trim().slice(0, SESSION_GOAL_STEP_TEXT_MAX);
      if (!text) continue;
      const status: SessionGoalStepStatus =
        item.status === 'done' || item.status === 'in_progress' ? item.status : 'pending';
      const kind = typeof item.kind === 'string' && item.kind.trim() ? item.kind.trim().slice(0, 40) : undefined;
      const confidence = item.confidence === 'low' || item.confidence === 'high' ? item.confidence : undefined;
      const reuse = pool.get(text)?.shift();
      /**
       * §5.5 #17-17 ⑲ — 이 문은 소유를 옮기지 않는다(새 본문만 `user`, 재사용분은 원래 주인 · 표식 없는 옛 단계는 `session`).
       * 통째로 `user` 로 박지 마라 — 순서 바꾸기(⑰(a))도 이 문이라 한 번 끌면 에이전트 단계 전부가 불멸이 되고(`mergeGoalSteps` 가 붙든다) 계획이 바뀔 때마다 쌓여 섞인다.
       */
      const owner: 'session' | 'user' = reuse ? (reuse.authoredBy ?? 'session') : 'user';
      steps.push({
        id: reuse?.id ?? `gs-${now.toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
        text,
        status,
        updatedAt: reuse && reuse.status === status ? reuse.updatedAt : now,
        authoredBy: owner,
        // 끼워 넣은 시각은 사용자 단계에만 뜻이 있다(⑪(d)) — 세션 단계에 붙이면 없는 사실이 된다.
        ...(owner === 'user' ? { injectedAt: reuse?.injectedAt ?? now } : {}),
        ...(kind ? { kind } : {}),
        ...(confidence ? { confidence } : {}),
        // §5.5 #17-17 ⑰(a) — 사용자 목록은 행 표식까지 **완전한 진실**이다(캔버스가 자리에서 매번 다시
        //   판정해 전부 실어 보낸다). 여기서는 물려받지 않는다 — 뗀 것이 되살아나면 안 된다.
        ...(item.parallel === true ? { parallel: true } : {}),
      });
    }
    const percent = deriveGoalPercent(steps);
    const entry: SessionGoalProgress = { at: now, percent, source: 'user' };
    const history = [...cur.history, entry];
    if (history.length > SESSION_GOAL_HISTORY_MAX) history.splice(0, history.length - SESSION_GOAL_HISTORY_MAX);
    const next: SessionGoal = {
      ...cur,
      steps,
      percent,
      history,
      lastProgressAt: now,
      lastExplicitRevision: cur.revision,
      lastExplicitAt: now,
      updatedAt: now,
    };
    this.sessionGoals.set(subAgentId, next);
    // ⑪(c) — 이 목록에 쓰인 종류의 노출을 세고 침전·휴지통 판정을 돌린다.
    this.sweepVisualKinds(steps.map((s) => s.kind).filter((k): k is string => !!k));
    this.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ⑪(i) — 한 단계의 종류만 바꾼다(종류 고르기는 소유 이동이 아니라 목록을 다시 세우는 `setUserGoalSteps` 를 안 쓴다).
   * `updatedAt` 은 안 건드린다 — 무대의 단계 구간 기준이라(`stepWindow`) 밀리면 남의 단계 일을 그린다.
   */
  setGoalStepKind(subAgentId: string, stepId: string, kind: string | null): SessionGoal | undefined {
    const cur = this.sessionGoals.get(subAgentId);
    if (!cur) return undefined;
    const idx = cur.steps.findIndex((s) => s.id === stepId);
    if (idx < 0) return undefined;
    const target = cur.steps[idx];
    if (!target) return undefined;
    const next = kind ? kind.trim().slice(0, 40) : '';
    if ((target.kind ?? '') === next) return cur;

    const steps = [...cur.steps];
    const patched: SessionGoalStep = { ...target };
    if (next) patched.kind = next;
    else delete patched.kind;
    steps[idx] = patched;

    // 퍼센트·이력은 손대지 않는다(종류는 진행이 아니다). `revision` 도 목표 문장의 것이라 그대로.
    const updated: SessionGoal = { ...cur, steps, updatedAt: Date.now() };
    this.sessionGoals.set(subAgentId, updated);
    if (next) this.sweepVisualKinds([next]);
    this.bumpMutationVersion();
    return updated;
  }

  // ─── §5.5 #17-17 ⑪ 살아 있는 단계 지도 — 시각 종류 카드 ───

  /**
   * ⑪(a)(i) — 없는 것만 심는다. 뿌리 씨앗(`seed:true`)은 시들지 않고, 시작 카드(`starter:true`)는 보통 카드처럼 시든다.
   * 휴지통 카드(`trashed`)는 맵에 남아 되심지 않는다 — 열 때마다 되심으면 못 버린다.
   */
  private ensureVisualKindSeeds(): void {
    const now = Date.now();
    const plant = (preset: VisualKindPreset, root: boolean): void => {
      if (this.visualKinds.has(preset.key)) return;
      this.visualKinds.set(preset.key, {
        key: preset.key,
        label: preset.label,
        glyph: preset.glyph,
        color: preset.color,
        ...(preset.scene ? { scene: [...preset.scene] } : {}),
        ...(preset.surface ? { surface: preset.surface } : {}),
        ...(root ? { seed: true } : { starter: true }),
        refCount: 0,
        status: 'active',
        createdAt: now,
        updatedAt: now,
      });
    };
    for (const seed of VISUAL_KIND_SEEDS) plant(seed, true);
    for (const starter of VISUAL_KIND_STARTERS) plant(starter, false);
  }

  /** ⑪(i) — 주입 블록에 실을 지금 종류 키 목록(휴지통 제외). 없으면 모델이 새 키를 지어내(`fix`·`fixing` …) 카드가 상한까지 불어나 서로를 휴지통으로 민다. */
  getVisualKindKeys(): string[] {
    const out: string[] = [];
    for (const [key, card] of this.visualKinds) {
      if (card.status === 'trashed') continue;
      out.push(key);
    }
    return out;
  }

  getVisualKindsRecord(): Record<string, VisualKindCard> | undefined {
    return this.memoSlice('visualKinds', this.visualKinds, () => {
      if (this.visualKinds.size === 0) return undefined;
      const out: Record<string, VisualKindCard> = {};
      for (const [k, v] of this.visualKinds) out[k] = v;
      return out;
    });
  }

  /** ⑪(a)(b) — 에이전트가 종류를 만들거나 손본다. 글리프는 `sanitizeGlyphPath` 를 통과한 것만 — 못 통과하면 글리프만 버리고 카드는 만든다. 휴지통의 같은 키가 다시 쓰이면 되살아난다. */
  upsertVisualKind(input: {
    key: string;
    label?: string;
    glyph?: string;
    color?: string;
    /** ⑪(i) — 무대 배경 그림(96 좌표계 path 들). 깨진 path 만 버리고 나머지는 살린다. */
    scene?: unknown;
    /** ⑪(i) — 이 종류가 펴는 화면 골격. 모르는 값은 없는 것으로 접는다. */
    surface?: unknown;
    /** ⑪(i) — 그 단계에 들어설 때 미리 뜨는 한 줄. */
    blurb?: unknown;
    /**
     * ⑪(m) — **밑그림 이름**(`window`·`wave`·`branch` …). 카드가 그림을 갖는 가장 싼 길이다.
     * 카드가 직접 낸 값이 언제나 이기고, 안 낸 칸만 템플릿이 채운다(`applySceneTemplate`).
     */
    from?: unknown;
  }): VisualKindCard | undefined {
    const key = input.key.trim().slice(0, 40);
    if (!key) return undefined;
    const now = Date.now();
    const cur = this.visualKinds.get(key);
    const label = input.label?.trim().slice(0, 40);
    const blurb = sanitizeKindBlurb(input.blurb);
    // ⑪(i) — 넷 다 글리프와 같은 규율(못 통과한 것만 버리고 카드는 만든다). ⑪(m) — 검증을 먼저, 밑그림은 그 뒤에 —
    // 거꾸로면 `color: "red"` 같은 못 쓸 값이 템플릿의 멀쩡한 색까지 밀어내 카드가 무채색이 된다.
    const merged = applySceneTemplate(
      {
        glyph: sanitizeGlyphPath(input.glyph),
        color: /^#[0-9a-fA-F]{6}$/.test(input.color ?? '') ? input.color : undefined,
        scene: sanitizeScenePaths(input.scene),
        surface: normalizeKindSurface(input.surface),
      },
      input.from,
    );
    const glyph = merged.glyph;
    const color = merged.color;
    const scene = merged.scene && merged.scene.length > 0 ? [...merged.scene] : undefined;
    const surface = merged.surface;

    if (cur) {
      const next: VisualKindCard = {
        ...cur,
        ...(label ? { label } : {}),
        ...(glyph ? { glyph } : {}),
        ...(color ? { color } : {}),
        ...(scene ? { scene } : {}),
        ...(surface ? { surface } : {}),
        ...(blurb ? { blurb } : {}),
        // 다시 쓰였으니 되살린다(씨앗은 애초에 내려가지 않는다).
        status: 'active',
        trashedAt: undefined,
        updatedAt: now,
      };
      this.visualKinds.set(key, next);
      this.bumpMutationVersion();
      return next;
    }

    // 새 카드 — 상한을 넘으면 가장 식은 것부터 휴지통으로 보내고 자리를 낸다.
    this.evictColdVisualKinds();
    const next: VisualKindCard = {
      key,
      label: label || key,
      ...(glyph ? { glyph } : {}),
      ...(color ? { color } : {}),
      ...(scene ? { scene } : {}),
      ...(surface ? { surface } : {}),
      ...(blurb ? { blurb } : {}),
      refCount: 0,
      status: 'active',
      createdAt: now,
      updatedAt: now,
    };
    this.visualKinds.set(key, next);
    this.bumpMutationVersion();
    return next;
  }

  /**
   * §5.5 #17-17 ⑫(a) — 무대 팔레트. 집계는 shared `buildGoalActions` 한 벌(두 벌이면 화면과 시험이 갈린다). TTL memo 를 쓴다(버전 memo ❌) —
   * 원천이 넷이라 bump 를 넷에 심으면 하나가 빠져 조용히 옛 답이 난다. 고정을 누를 때만 즉시 무효화한다.
   */
  getGoalActionsList(): GoalActionCard[] | undefined {
    const now = Date.now();
    if (this.goalActionsMemo && now - this.goalActionsMemo.at < ProjectGraph.GOAL_ACTIONS_TTL) {
      return this.goalActionsMemo.value;
    }
    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [k, v] of this.bashHistory) bashHistory[k] = v;
    const sessionGoals: Record<string, SessionGoal> = {};
    for (const [k, v] of this.sessionGoals) sessionGoals[k] = v;
    const visualKinds: Record<string, VisualKindCard> = {};
    for (const [k, v] of this.visualKinds) visualKinds[k] = v;
    const cards = buildGoalActions({
      skillUsage: this.getSkillUsageCountsFlat() ?? {},
      bashHistory,
      sessionGoals,
      visualKinds,
      pinned: [...this.pinnedGoalActions],
    });
    const value = cards.length > 0 ? cards : undefined;
    this.goalActionsMemo = { at: now, value };
    return value;
  }

  /**
   * ⑫(b) — 팔레트 한 칸을 고정/해제한다. **고정만 사용자 소유라 저장된다**(팔레트 자체는 파생).
   *
   * 고정된 카드는 되풀이 문턱 아래여도 남는다 — 우리 산식이 사용자가 고른 것을 지우면 안 된다.
   */
  setGoalActionPinned(id: string, pinned: boolean): boolean {
    const clean = id.trim();
    if (!clean) return false;
    const had = this.pinnedGoalActions.has(clean);
    if (pinned === had) return had;
    if (pinned) this.pinnedGoalActions.add(clean);
    else this.pinnedGoalActions.delete(clean);
    this.goalActionsMemo = null; // 사용자가 결과를 눈으로 기다리는 유일한 자리라 즉시 무효화한다.
    this.bumpMutationVersion();
    return pinned;
  }

  /** ⑫(b) — 고정 목록(체크포인트·identity 직렬화용). 빈 목록이면 `undefined`. */
  getPinnedGoalActions(): string[] | undefined {
    return this.pinnedGoalActions.size > 0 ? [...this.pinnedGoalActions] : undefined;
  }

  /** ⑪(c) — 사용자가 고정/해제한다. 고정한 카드는 시들지 않는다. */
  setVisualKindPinned(key: string, pinned: boolean): VisualKindCard | undefined {
    const cur = this.visualKinds.get(key);
    if (!cur) return undefined;
    const next: VisualKindCard = { ...cur, pinned, updatedAt: Date.now() };
    this.visualKinds.set(key, next);
    this.bumpMutationVersion();
    return next;
  }

  /** ⑪(c) — 휴지통으로 보내거나 꺼낸다. **씨앗은 버려지지 않는다**(지도가 백지가 되므로). */
  setVisualKindTrashed(key: string, trashed: boolean): VisualKindCard | undefined {
    const cur = this.visualKinds.get(key);
    if (!cur) return undefined;
    if (trashed && cur.seed) return cur;
    const now = Date.now();
    const next: VisualKindCard = {
      ...cur,
      status: trashed ? 'trashed' : 'active',
      ...(trashed ? { trashedAt: now } : { trashedAt: undefined }),
      updatedAt: now,
    };
    this.visualKinds.set(key, next);
    this.bumpMutationVersion();
    return next;
  }

  /**
   * ⑪(c) — 이 종류가 실제로 **도움이 됐다**고 신고한다(§5.10 랭킹의 시청시간에 대응).
   * 도움 신고가 오면 침전에서 되살아난다.
   */
  markVisualKindHelpful(key: string): void {
    const cur = this.visualKinds.get(key);
    if (!cur) return;
    const now = Date.now();
    this.visualKinds.set(key, {
      ...cur,
      helpfulCount: (cur.helpfulCount ?? 0) + 1,
      lastHelpfulAt: now,
      status: cur.status === 'trashed' ? cur.status : 'active',
      updatedAt: now,
    });
    this.bumpMutationVersion();
  }

  /**
   * ⑪(c) — 목표 단계에 쓰인 종류의 노출을 센 뒤 침전·휴지통 판정(§5.10 랭킹): `refCount` 는 오르는데 `helpfulCount` 가 0 이면 침전,
   * 침전한 채 `VISUAL_KIND_TRASH_DAYS` 를 넘기면 휴지통. 씨앗·고정은 제외.
   */
  private sweepVisualKinds(usedKeys: Iterable<string>): void {
    const now = Date.now();
    let changed = false;
    for (const key of usedKeys) {
      const cur = this.visualKinds.get(key);
      if (!cur) continue;
      this.visualKinds.set(key, { ...cur, refCount: cur.refCount + 1 });
      changed = true;
    }
    for (const [key, card] of this.visualKinds) {
      if (card.seed || card.pinned || card.status === 'trashed') continue;
      const helpful = card.helpfulCount ?? 0;
      if (card.status === 'active' && card.refCount >= VISUAL_KIND_DORMANT_REF && helpful === 0) {
        this.visualKinds.set(key, { ...card, status: 'dormant', updatedAt: now });
        changed = true;
        continue;
      }
      if (card.status === 'dormant' && isExpiredByDays(card.updatedAt, VISUAL_KIND_TRASH_DAYS, now)) {
        this.visualKinds.set(key, { ...card, status: 'trashed', trashedAt: now, updatedAt: now });
        changed = true;
      }
    }
    if (changed) this.bumpMutationVersion();
  }

  /** ⑪(a) — 상한을 넘으면 가장 식은 것(씨앗·고정 제외)부터 휴지통으로 보낸다. */
  private evictColdVisualKinds(): void {
    const live = [...this.visualKinds.values()].filter((c) => c.status !== 'trashed');
    if (live.length < VISUAL_KIND_MAX) return;
    const victims = live
      .filter((c) => !c.seed && !c.pinned)
      .sort((a, b) => (a.lastHelpfulAt ?? a.updatedAt) - (b.lastHelpfulAt ?? b.updatedAt));
    const now = Date.now();
    for (const v of victims.slice(0, live.length - VISUAL_KIND_MAX + 1)) {
      this.visualKinds.set(v.key, { ...v, status: 'trashed', trashedAt: now, updatedAt: now });
    }
  }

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
        let ports = this.dismissedIframes.get(sessionId);
        if (!ports) { ports = new Set(); this.dismissedIframes.set(sessionId, ports); }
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
          for (const [tid, te] of this.taskEdges) {
            if (te.sourceAgentId === agent.id || te.targetAgentId === agent.id) {
              this.taskEdges.delete(tid);
            }
          }
        }
        // 에이전트 영구 위성 노드 제거(preserve-pin 보존 — §2.4)
        this.dropAgentSatellites(agent, `removeBubble agent=${agent.id}`);
        // §5.3 #28 — 콘티 cascade
        const removedContis: string[] = [];
        for (const [cid, c] of this.contis) {
          if (c.agentId === agent.id) {
            this.contis.delete(cid);
            removedContis.push(cid);
          }
        }
        if (removedContis.length > 0) {
          logger.info(`Cascaded ${removedContis.length} conti(s) for removed agent "${agent.label}"`);
        }
        // §5.3 #28 (L) — 콘티 작업 트래커 cascade
        this.activeContiWork.delete(agent.id);
        // 메모리 누수 방지 — 사용자 명시 삭제 시 per-agent Map/Set 정리(좀비 카드 누적 차단)
        this.agentConfigOverrides.delete(agent.id);
        this.detectedAgentModels.delete(agent.id);
        this.agentReports.delete(agent.id);
        // §5.4 #36 (H) ①-2 — 다시 볼 주인이 없다.
        this.agentLinkRecords.delete(agent.id);
        this.agentMemos.delete(agent.id);
        // 명시적인 최종 삭제만 세션 기록을 걷는다. 자동 회수는 세션 복원 경로가 남아 있다.
        if (opts.purgeTaskEdges) {
          subAgentManager.clearAgentMemos(agent.id);
          subAgentManager.clearAgentSketches(agent.id);
        }
        this.agentQuestions.delete(agent.id);
        this.agentReviews.delete(agent.id);
        this.agentLists.delete(agent.id);
        this.agentFeedbacks.delete(agent.id);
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
          this.commandAppKeys?.delete(nodePath);
          this.nodeProjectNames.delete(nodePath);
        }
        this.topLevelPaths.delete(nodePath);
        this.nodeAgentRefs.delete(nodePath);
        this.existenceMissCount.delete(nodePath);
        // §5.23 — 버블이 사라지면 그 도메인의 이력도 같이 간다(주인 없는 이력은 화면에
        // 닿지 못한 채 체크포인트만 불린다 — `fileEdits` 가 597키까지 자란 그 자리).
        this.domainEntries.delete(nodePath);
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
        if (this.externalKeyParts(nodePath)) this.rebuildExternalFolderTree();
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
      const key = this.domainKeyById(host.id);
      if (key) this.nodeAgentRefs.get(key)?.delete(agentId);
      detached++;
    }
    this.webFoldPositions.delete(foldId);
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
      this.dedupeAllIframeSatellites();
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
  private async rehydrateBackgroundShells(sessionId: string, cwd: string): Promise<void> {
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

      let servers = this.runningServers.get(sessionId);
      if (!servers) { servers = []; this.runningServers.set(sessionId, servers); }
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
            this.createIframeSatellite(sessionId, s.command, inlinePort, s.shellId, undefined, false, undefined, {
              onPlaced: () => this.ensureServerEntryForShell(sessionId, s.toolUseId, s.command, s.shellId, s.outputPath, inlinePort),
            });
            continue;
          }

          // §7.11 strict 1:1 — ServerEntry 는 watcher 가 isPortAlive 로 확인한 때만 위성과 짝으로 등록한다(placeholder 로 미리 넣으면 포트를 못 잡았을 때 영구히 남는다).
          this.shellWatcher.start(s.shellId, s.outputPath, (port) => {
            let log = '';
            try { log = fs.readFileSync(s.outputPath, 'utf8'); } catch { /* ignore */ }
            this.createIframeSatellite(sessionId, s.command, port, s.shellId, log, false, undefined, {
              onPlaced: () => {
                this.ensureServerEntryForShell(sessionId, s.toolUseId, s.command, s.shellId, s.outputPath, port);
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
        this.handleKillShell(payload);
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
      this.recordFileEdit(payload);

      // §5.26 (C) ② — 덮기 **직전**의 파일 사본. 위 기록과 같은 자리를 타야 사본과 diff 가
      //   같은 파일·같은 시각을 가리킨다(경로를 따로 뽑으면 한쪽만 고쳐져 조용히 어긋난다).
      this.captureInsurancePreimages(payload);

      // Bash 기록은 에이전트 제한과 무관하게 기록
      const specialType = SPECIAL_TOOL_TYPES[payload.tool_name];
      let bashEntry: BashEntry | undefined;
      if (specialType === 'bash') {
        const subId = workerSubId ?? payload._vibisualSubAgentId;
        const owner = subId ? subAgentManager.getSub(subId) : undefined;
        bashEntry = this.recordBashEntry(payload, owner && owner.parentAgentId === this.agents.get(payload.session_id)?.id ? owner.id : undefined);
        // §2.1 #3 쓰기 축 — 셸로 고친 파일의 수정 이력(사전 스냅샷 → 사후 대조).
        this.recordBashFileEdits(payload);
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
      const appWork = workerSubId !== null ? this.appWorkFor(payload.session_id, workerSubId, agent.id) : null;

      // 관측 도구 기록 (AgentConfig 자동 동기화용)
      if (payload.tool_name) {
        this.recordObservedTool(payload.session_id, payload.tool_name);
      }

      // §5.22 — 감사 원장 한 줄. 이 자리가 "모든 도구 호출이 지나가는 유일한 길"이라
      // 새 감시 계층 없이 여기 얹는다. 디스크는 이 경로가 이미 쓰는 코얼레스 저장에 맡긴다.
      this.recordAuditFromHook(payload, agent);
      // §5.1 #3-4 (A) — 엔진의 세션 간 메시지(보낸 사실만). 같은 길로 오는 모든 도구 호출 중 `SendMessage` 사후만 센다.
      this.recordSessionMessage(payload, agent, workerSubId);

      // 파일 경로 없는 특수 도구 → 전용 버블
      if (specialType) {
        const result = this.processSpecialTool(agent, payload.tool_name, specialType);
        if (specialType === 'bash') {
          if (bashEntry) this.routeCommandApps(agent, payload, bashEntry);
          const cmd = typeof payload.tool_input['command'] === 'string' ? payload.tool_input['command'] : '';
          // `/runserver` 는 서버 재사용 때 foreground 로 바로 끝날 수 있어, 이 bash 가 귀속된 세션에 마커→iframe 위성을 만든다(cwd 순회·전역 탐색 없음). cold-start 마커 레이스는 아직 안 다룬다.
          if (/runserver\.mjs\b/i.test(cmd)) {
            const sessionCwd = this.sessionCwds.get(payload.session_id) ?? payload.cwd;
            const marker = readDevServerMarker(sessionCwd);
            if (marker) {
              const sid = payload.session_id;
              const toolUseId = payload.tool_use_id;
              // §7.11 — foreground runserver 도 ServerEntry 를 등록한다(ServerList). §3.5 — 등록은 위성이 선 뒤에(다른 탭이 열려 있으면 소속 판정 뒤에).
              this.createIframeSatellite(sid, cmd, marker.port, undefined, undefined, true, undefined, {
                onPlaced: () => { this.registerServerPort(sid, cmd, marker.port, undefined, undefined, toolUseId); },
              });
              this.createIframeSatellite(sid, cmd, marker.clientPort, undefined, 'vite', true, undefined, {
                onPlaced: () => { this.registerServerPort(sid, cmd, marker.clientPort, undefined, undefined, toolUseId); },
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
                this.createIframeSatellite(sid, cmd, port, undefined, undefined, true, undefined, {
                  onPlaced: () => { this.registerServerPort(sid, cmd, port, undefined, undefined, toolUseId); },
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
        if (specialType === 'bash' && appWork && isPostToolPhase(payload)) this.scheduleAppWorkScan(agent, payload, appWork);
        // §5.1 #1-1 (C) — 사후까지 다 썼으면 그 호출의 시작 폴더 장부를 비운다.
        if (specialType === 'bash' && isPostToolPhase(payload)) this.forgetShellStartCwd(payload);
        return result;
      }

      // §5.23 — 웹 도구는 파일 경로가 없다. 도메인 버블 축이 받는다(사후 한정).
      if (WEB_TOOLS.has(payload.tool_name)) {
        this.routeWebTool(agent, payload);
        return null;
      }

      const filePath = extractFilePath(payload.tool_input, payload.tool_name);
      if (!filePath) return null;
      const routed = this.routeToolFilePath(agent, payload, filePath, payload.tool_name);
      // §5.1 #2-1 (F) ① — 앱 작업 중에 쓴 파일에 꼬리표(확장자 무관). 읽기는 달지 않는다. 사전 이벤트는 꼬리표만 세운다.
      if (appWork && toolAxis(payload.tool_name) === 'write') {
        this.markAppWorkPath(filePath, payload, appWork, { write: isPostToolPhase(payload) });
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
  private routeToolFilePath(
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
      && this.maybeMigrateAgentToWorktree(payload.session_id, agent.id, filePath, toolName)) {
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
        const gitRoot = this.unregisteredGitWorktreeRootFor(filePath, opts?.isDirectory ?? DIRECTORY_PATH_TOOLS.has(toolName));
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
        topFolderPath = this.processExternalFile(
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
      topFolderPath = this.processExternalFile(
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
  private shellStartCwdFor(payload: HookEventPayload): string | undefined {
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
      if (!resolved) continue;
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
      if (!resolved || !isPreviewBundleFile(resolved)) continue;
      if (turn?.has(this.canonicalFileKey(resolved, sessionCwd))) continue;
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
      if (appWork) this.markAppWorkPath(normalize(absPath), payload, appWork, { write: true });
    }
  }

  /** §2.1 #3 — 이 Bash 호출이 고친 절대 경로(사전·사후가 같은 목록을 봐야 diff 두 쪽이 맞아 여기 하나다). 상대 경로는 세션 cwd 로 올린다 — 서버 cwd 로 읽으면 diff 가 빈다. */
  private bashWritePathsFor(payload: HookEventPayload): string[] {
    const cmd = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    if (!cmd) return [];
    let targets: ShellWriteTarget[];
    try {
      targets = extractBashWriteTargets(cmd, BASH_WRITE_PATH_LIMIT, {
        platform: HOST_PLATFORM,
        dialect: shellDialectOfTool(payload.tool_name),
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
      if (t.intoName) {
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

  // ─── §5.1 #2-1 (F) 앱 작업물 ───

  /**
   * §5.1 #2-1 (F) ① — 이 sub 의 지금 앱 작업(실재하는 앱 노드만): 도는 명령의 `appNodeIds`(옛 명령은 본문 노드 id) → 없으면 지금 이어진 앱 노드(§5.4 #36 (I) —
   * 마지막 앱 명령 노드가 이어져 있으면 그것으로 좁힘) → 그것도 없으면 마지막 앱 명령. `appNodesOff` 명령은 앱 작업이 아니다(폴백 ❌).
   * 서버는 앱 이름·확장자를 모른다 — 어느 노드가 돌지는 화면이 고른다(§5.13 (P-4)).
   */
  private appWorkFor(sessionKey: string, subId: string, agentId: string): AppWorkContext | null {
    const exists = (id: string): boolean => this.appBubbles.has(id);
    const queue = this.commandQueuesRef.get(sessionKey) ?? [];
    const executing = queue.find((c) => c.subAgentId === subId && c.status === 'executing') ?? null;
    let nodeIds = executing ? commandAppNodeIds(executing).filter(exists) : [];
    let source: QueuedCommand | null = executing;
    if (nodeIds.length === 0) {
      if (executing?.appNodesOff === true) return null; // 칩을 모두 끈 명령 — 사용자가 이 앱의 일이 아니라고 했다
      let archived: string[] = [];
      let archivedFrom: QueuedCommand | null = null;
      const archive = this.completedCommandArchiveRef.get(sessionKey) ?? [];
      for (let i = archive.length - 1; i >= 0 && archived.length === 0; i -= 1) {
        const c = archive[i]!;
        if (c.subAgentId !== subId) continue;
        archived = commandAppNodeIds(c).filter(exists);
        if (archived.length > 0) archivedFrom = c;
      }
      const linked = this.linkedAppNodeIds(agentId);
      if (linked.length > 0) {
        const narrowed = archived.filter((id) => linked.includes(id));
        nodeIds = narrowed.length > 0 ? narrowed : linked;
        if (source === null && narrowed.length > 0) source = archivedFrom;
      } else {
        nodeIds = archived;
        if (source === null) source = archivedFrom;
      }
    }
    if (nodeIds.length === 0) return null;
    // 시작 시각을 모르면(도는 명령도 앞 앱 명령도 없이 이어진 노드만) 0 — 작업 폴더 훑기는 그때 돌지 않는다.
    const since = source ? (source.startedAt ?? source.timestamp) : 0;
    return { subId, nodeIds, commandId: source?.id ?? null, since };
  }

  /** 그 에이전트에 지금 이어진 앱 노드(`linkedAgentIds`) — 만든 순서, 상한 `APP_WORK.commandNodeMax`(명령 한 건과 같은 몫). */
  private linkedAppNodeIds(agentId: string): string[] {
    const out: string[] = [];
    for (const bubble of this.appBubbles.values()) {
      if (!(bubble.linkedAgentIds ?? []).includes(agentId)) continue;
      out.push(bubble.id);
      if (out.length >= APP_WORK.commandNodeMax) break;
    }
    return out;
  }

  /**
   * §5.1 #2-1 (F) ① — 쓰기로 만진 파일 노드에 앱 꼬리표를 단다(확장자 무관). 노드 열쇠는 라우팅과 **같은 함수**
   * (`canonicalFileKey`)로 낸다 — 두 벌이면 꼬리표가 화면의 버블과 어긋난다. 그 파일의 폴더는 작업 폴더 훑기의 기준 자리다.
   */
  private markAppWorkPath(
    filePathIn: string,
    payload: Pick<HookEventPayload, 'session_id' | 'cwd'>,
    work: AppWorkContext,
    opts: { write: boolean; script?: boolean },
  ): BubbleData | null {
    const sessionCwd = this.sessionCwds.get(payload.session_id);
    let abs = filePathIn;
    if (!isAbsoluteNormalized(abs)) {
      const base = payload.cwd ?? sessionCwd;
      if (!base) return null;
      abs = resolveRelative(base, abs);
    }
    const node = this.nodes.get(this.canonicalFileKey(abs, sessionCwd));
    if (!node || node.bubbleType !== 'file') return null;
    const next = withAppWorkMark(node.appWork, work.nodeIds, {
      now: Date.now(),
      write: opts.write,
      ...(opts.script ? { script: true } : {}),
    });
    if (!sameAppWork(node.appWork, next)) node.appWork = next;
    // §5.4 #36 (L) — 스크립트 출력은 아직 쓰는 중일 수 있어 잠잠해진 뒤 감시(`scanWorkPreviews`)가 적는다.
    if (opts.write && !opts.script) for (const id of work.nodeIds) this.noteWorkPreview(id, abs, Date.now());
    const slash = abs.lastIndexOf('/');
    if (slash > 0) {
      this.noteAppWorkAnchor(payload.session_id, work, abs.slice(0, slash));
      this.noteWorkPreviewAnchor(work, abs.slice(0, slash));
    }
    return node;
  }

  /** §5.1 #2-1 (F) ③ — 훑을 자리를 기억한다. 명령이 바뀌면 앞 명령의 자리는 버린다(그 명령의 산출물은 이미 훑었다). */
  private noteAppWorkAnchor(sessionKey: string, work: AppWorkContext, absPath: string): void {
    const key = `${sessionKey}\u0000${work.subId}`;
    let entry = this.appWorkAnchors.get(key);
    if (!entry || entry.commandId !== work.commandId) {
      entry = { commandId: work.commandId, since: work.since, anchors: new Set() };
      this.appWorkAnchors.set(key, entry);
    }
    if (entry.anchors.size < APP_WORK.scanFolderMax * 4) entry.anchors.add(absPath);
  }

  /**
   * §5.1 #2-1 (F) ③ — 앱 작업 중의 Bash 가 끝났다. 명령 글에 적힌 경로 낱말도 기준 자리로 올리고, 잠깐 기다렸다가
   * (이어 도는 명령을 한 번에) **비동기로** 훑는다. 실패·중단은 아무 일도 없다(판단이 서지 않으면 묶지 않는다).
   */
  private scheduleAppWorkScan(agent: BubbleData, payload: HookEventPayload, work: AppWorkContext): void {
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // §5.1 #1-1 (C) — 명령 글의 상대 경로는 그 명령이 시작될 때의 폴더 기준이다(세션의 첫 폴더 ❌).
    const cwd = this.shellStartCwdFor(payload);
    let anchors: string[];
    try {
      anchors = extractBashScanAnchors(command, APP_WORK.scanCommandPathMax, {
        platform: HOST_PLATFORM,
        dialect: shellDialectOfTool(payload.tool_name),
      });
    } catch {
      anchors = [];
    }
    for (const raw of anchors) {
      const norm = normalize(raw);
      const abs = isAbsoluteNormalized(norm) ? norm : cwd ? resolveRelative(cwd, norm) : null;
      if (!abs) continue;
      this.noteWorkPreviewAnchor(work, abs);
      if (work.since > 0) this.noteAppWorkAnchor(payload.session_id, work, abs);
    }
    if (work.since <= 0) return; // 언제부터 생긴 파일인지 모르면 훑지 않는다.
    const key = `${payload.session_id}\u0000${work.subId}`;
    const prev = this.appWorkScanTimers.get(key);
    if (prev) clearTimeout(prev);
    const sessionKey = payload.session_id;
    const timer = setTimeout(() => {
      this.appWorkScanTimers.delete(key);
      void this.runAppWorkScan(agent.id, sessionKey, work, cwd).catch((err) => {
        logger.debug('[app-work] scan failed', err);
      });
    }, APP_WORK.scanDelayMs);
    (timer as { unref?: () => void }).unref?.();
    this.appWorkScanTimers.set(key, timer);
  }

  /**
   * §5.1 #2-1 (F) ③ — 작업 폴더 훑기: 그 명령 뒤에 생기거나 바뀐 파일을 쓰기로 올리고 `script` 표식을 단다(프로젝트 안·상한 안).
   * 남이 만진 파일은 안 건드리고 프로젝트 루트는 기준 자리가 아니다(`cd <루트>` 하나로 저장소 전체를 훑지 않게).
   */
  private async runAppWorkScan(agentId: string, sessionKey: string, work: AppWorkContext, cwd: string | undefined): Promise<void> {
    const entry = this.appWorkAnchors.get(`${sessionKey}\u0000${work.subId}`);
    if (!entry || entry.anchors.size === 0) return;
    const skip = new Set(APP_WORK.scanSkipDirs);
    const folders: string[] = [];
    const seen = new Set<string>();
    for (const anchor of entry.anchors) {
      // 프로젝트 밖은 디스크에 묻지도 않는다(글자 비교가 먼저) — Windows 에서 `//renders/…`(Blender 상대 경로)·UNC 모양
      // 낱말은 stat 하나가 네트워크 이름 조회로 입출력 스레드를 수 초 붙든다(§5.1 #2-1 (G) — 앱을 느리게 하는 일은 하지 않는다).
      if (!this.getProjectForCwd(anchor)) continue;
      let dir: string;
      try {
        const st = await fs.promises.stat(anchor);
        dir = st.isDirectory() ? anchor : path.dirname(anchor);
      } catch {
        continue;
      }
      const norm = normalize(dir);
      const project = this.getProjectForCwd(norm);
      if (!project || samePath(normalize(project.path), norm)) continue;
      const k = pathKey(norm);
      if (seen.has(k)) continue;
      seen.add(k);
      folders.push(norm);
      if (folders.length >= APP_WORK.scanFolderMax) break;
    }
    if (folders.length === 0) return;

    const found: string[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (found.length >= APP_WORK.scanFileMax) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (found.length >= APP_WORK.scanFileMax) return;
        const child = `${dir.replace(/\/+$/, '')}/${e.name}`;
        if (e.isDirectory()) {
          if (depth < APP_WORK.scanDepthMax && !skip.has(e.name) && !e.name.startsWith('.')) await walk(child, depth + 1);
          continue;
        }
        if (!e.isFile()) continue;
        try {
          const st = await fs.promises.stat(child);
          if (st.mtimeMs >= entry.since) found.push(child);
        } catch {
          /* 그 사이 사라졌다 */
        }
      }
    };
    for (const folder of folders) await walk(folder, 0);
    if (found.length === 0) return;

    const agentEntry = [...this.agents.entries()].find(([, a]) => a.id === agentId);
    if (!agentEntry) return;
    const [agentSession, agent] = agentEntry;
    const payload: HookEventPayload = {
      session_id: agentSession,
      hook_event_name: 'PostToolUse',
      tool_name: BASH_WRITE_TOOL_NAME,
      tool_input: {},
      ...(cwd ? { cwd } : {}),
    } as HookEventPayload;
    let changed = false;
    for (const abs of found) {
      const key = this.canonicalFileKey(abs, this.sessionCwds.get(agentSession));
      const refs = this.nodeAgentRefs.get(key);
      if (refs && refs.size > 0 && !refs.has(agentId)) continue; // 남의 파일은 건드리지 않는다
      const before = this.nodes.get(key)?.appWork;
      const fresh = !this.nodes.has(key);
      // 이미 이 작업의 꼬리표가 이 명령 뒤에 달렸으면(도구로 쓴 파일) 다시 올리지 않는다.
      if (!fresh && before && work.nodeIds.every((id) => (before[id]?.at ?? 0) >= entry.since)) continue;
      this.routeToolFilePath(agent, payload, abs, BASH_WRITE_TOOL_NAME, { isDirectory: false, allowWorktreeMigration: false });
      const node = this.markAppWorkPath(abs, payload, work, { write: true, script: true });
      if (node) changed = true;
    }
    if (changed) {
      this.bumpMutationVersion();
      this.asyncChangeCallback?.();
      logger.debug(`[app-work] script outputs: ${found.length} file(s) under ${folders.length} folder(s)`);
    }
  }

  // ─── §5.4 #36 (L) 작업 중 미리보기 ───

  /** 결과도 문서도 없는 노드만 대상이다 — 있으면 화면이 미리보기를 쓰지 않는다. */
  private workPreviewTarget(id: string): { bubble: AppBubble; root: string } | null {
    const bubble = this.appBubbles.get(id);
    if (!bubble || bubble.file || bubble.ref) return null;
    const root = this.getProjectByName(bubble.projectName)?.path;
    return root ? { bubble, root } : null;
  }

  /** 프로젝트 안 미디어 파일이면 그 노드의 미리보기로 적는다. 바뀌었으면 true. */
  private noteWorkPreview(nodeId: string, abs: string, at: number): boolean {
    const kind = previewLaneOf(fileFaceKindOf(abs));
    const target = this.workPreviewTarget(nodeId);
    if (!kind || !target) return false;
    const rel = projectRelativePath(target.root, abs, HOST_PLATFORM);
    if (!rel) return false;
    const next = withWorkPreview(target.bubble.workPreviews, kind, rel, at);
    if (!next || next === target.bubble.workPreviews) return false;
    target.bubble.workPreviews = next;
    this.bumpMutationVersion();
    return true;
  }

  /** 감시할 자리를 모은다. (F) ③ 의 기준 자리는 명령이 바뀌면 비워지지만, 턴 뒤의 렌더까지 따라가야 하므로 노드마다 따로 둔다. */
  private noteWorkPreviewAnchor(work: AppWorkContext, absPath: string): void {
    const now = Date.now();
    const key = pathKey(absPath);
    for (const id of work.nodeIds) {
      const target = this.workPreviewTarget(id);
      if (!target || !projectRelativePath(target.root, absPath, HOST_PLATFORM)) continue;
      const entry = this.workPreviewWatch.get(id) ?? { anchors: [], since: work.since > 0 ? work.since : now, touchedAt: now };
      entry.touchedAt = now;
      entry.anchors = [...entry.anchors.filter((a) => pathKey(a) !== key), absPath].slice(-APP_WORK.previewAnchorMax);
      this.workPreviewWatch.set(id, entry);
    }
  }

  private clearWorkPreview(bubble: AppBubble): void {
    delete bubble.workPreviews;
    this.workPreviewWatch.delete(bubble.id);
  }

  /** 세션 스윕이 부른다 — 결과 없는 노드의 작업 폴더에서 종류마다 가장 새 미디어를 적는다. 버블·꼬리표는 건드리지 않는다. */
  async scanWorkPreviews(now: number = Date.now()): Promise<boolean> {
    if (this.workPreviewScanning || this.workPreviewWatch.size === 0) return false;
    this.workPreviewScanning = true;
    let changed = false;
    try {
      for (const [id, watch] of this.workPreviewWatch) {
        const target = this.workPreviewTarget(id);
        if (!target || now - watch.touchedAt > APP_WORK.previewWatchMs) {
          this.workPreviewWatch.delete(id);
          continue;
        }
        const newest = await this.findNewestWorkMedia(target.root, watch, now);
        for (const { abs, mtime } of newest.values()) {
          if (this.noteWorkPreview(id, abs, mtime)) changed = true;
        }
      }
    } catch (err) {
      logger.debug('[work-preview] scan failed', err);
    } finally {
      this.workPreviewScanning = false;
    }
    if (changed) this.asyncChangeCallback?.();
    return changed;
  }

  /** 최근 기준 자리부터 훑어 종류마다 가장 새 파일을 찾는다. 작업 시작 전 파일과 아직 쓰는 중인 파일은 뺀다. 비동기 · 항목 수 상한. */
  private async findNewestWorkMedia(
    root: string,
    watch: { readonly anchors: readonly string[]; readonly since: number },
    now: number,
  ): Promise<Map<PreviewLane, { abs: string; mtime: number }>> {
    const best = new Map<PreviewLane, { abs: string; mtime: number }>();
    const skip = new Set(APP_WORK.scanSkipDirs);
    const seen = new Set<string>();
    let budget = APP_WORK.previewScanEntryMax;
    const walk = async (dir: string, depth: number): Promise<void> => {
      const dirKey = pathKey(dir);
      if (seen.has(dirKey)) return;
      seen.add(dirKey);
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (budget <= 0) return;
        budget -= 1;
        const child = `${dir.replace(/\/+$/, '')}/${e.name}`;
        if (e.isDirectory()) {
          if (depth < APP_WORK.scanDepthMax && !skip.has(e.name) && !e.name.startsWith('.')) await walk(child, depth + 1);
          continue;
        }
        const kind = e.isFile() ? previewLaneOf(fileFaceKindOf(e.name)) : null;
        if (!kind) continue;
        try {
          const { mtimeMs } = await fs.promises.stat(child);
          if (mtimeMs < watch.since || now - mtimeMs < APP_WORK.previewSettleMs) continue;
          if (mtimeMs > (best.get(kind)?.mtime ?? 0)) best.set(kind, { abs: child, mtime: Math.round(mtimeMs) });
        } catch {
          /* 그 사이 사라졌다 */
        }
      }
    };
    for (const anchor of [...watch.anchors].reverse()) {
      if (budget <= 0) break;
      let dir: string;
      try {
        const st = await fs.promises.stat(anchor);
        dir = normalize(st.isDirectory() ? anchor : path.dirname(anchor));
      } catch {
        continue;
      }
      // 프로젝트 루트는 기준 자리가 아니다(`cd <루트>` 하나로 저장소 전체를 훑지 않게 — (F) ③ 과 같다).
      if (projectRelativePath(root, dir, HOST_PLATFORM)) await walk(dir, 0);
    }
    return best;
  }

  /**
   * §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 꼬리표를 앱 명령 이력으로 채운다(체크포인트를 열 때, 판단이 설 때만). 전부 앱 명령이면 그 에이전트 혼자 쓴 파일에,
   * 섞였으면 sub 가 하나일 때만 `fileEdits` 시각의 명령 구간으로 단다(둘 이상이면 구간이 겹친다).
   */
  backfillAppWork(): number {
    if (this.appBubbles.size === 0) return 0;
    const exists = (id: string): boolean => this.appBubbles.has(id);
    let marked = 0;
    for (const [sessionKey, agent] of this.agents) {
      if (!agent.customCreated) continue;
      const cmds = [
        ...(this.completedCommandArchiveRef.get(sessionKey) ?? []),
        ...(this.commandQueuesRef.get(sessionKey) ?? []),
      ].filter((c) => typeof c.subAgentId === 'string' && c.subAgentId !== '');
      if (cmds.length === 0) continue;
      const sets = cmds.map((c) => commandAppNodeIds(c).filter(exists));
      const union = [...new Set(sets.flat())];
      if (union.length === 0) continue;

      const owned: Array<[string, BubbleData]> = [];
      for (const [key, refs] of this.nodeAgentRefs) {
        if (refs.size !== 1 || !refs.has(agent.id)) continue;
        const node = this.nodes.get(key);
        if (!node || node.bubbleType !== 'file' || (node.writeCount ?? 0) < 1 || node.appWork) continue;
        owned.push([key, node]);
      }
      if (owned.length === 0) continue;

      if (sets.every((s) => s.length > 0)) {
        for (const [, node] of owned) {
          node.appWork = withAppWorkMark(undefined, union, {
            now: node.lastActivity ?? 0, write: false, retro: true, writes: node.writeCount ?? 1,
          });
          marked += 1;
        }
        continue;
      }
      const subs = new Set(cmds.map((c) => c.subAgentId));
      if (subs.size !== 1) continue;
      const windows = cmds
        .map((c, i) => ({ start: c.startedAt ?? c.timestamp, set: sets[i] ?? [] }))
        .sort((a, b) => a.start - b.start);
      for (const [key, node] of owned) {
        const edits = this.fileEdits.get(key);
        if (!edits || edits.length === 0) continue;
        const last = edits.reduce((m, e) => Math.max(m, e.timestamp), 0);
        let win: { start: number; set: string[] } | null = null;
        for (const w of windows) {
          if (w.start <= last) win = w;
          else break;
        }
        if (!win || win.set.length === 0) continue;
        node.appWork = withAppWorkMark(undefined, win.set, {
          now: last, write: false, retro: true, writes: node.writeCount ?? 1,
        });
        marked += 1;
      }
    }
    if (marked > 0) {
      this.bumpMutationVersion();
      logger.info(`[app-work] 이미 떠 있던 캔버스 — 앱 작업 꼬리표 ${marked}건을 명령 이력으로 되짚음`);
    }
    return marked;
  }

  // ─── §5.23 도메인 버블 ───

  /** §5.23 — `WebFetch`/`WebSearch` 한 건을 도메인 버블 + 항목으로 흘린다(사후에만 — 사전엔 결과가 없다). 도구명을 `Read` 로 정규화해 도메인 → 에이전트 화살표를 세운다(`lastTool` 엔 실제 이름). */
  private routeWebTool(agent: BubbleData, payload: HookEventPayload): void {
    if (!isPostToolPhase(payload)) return;
    const toolName = payload.tool_name ?? '';
    if (!toolName) return;
    let found: WebToolExtraction | null;
    try {
      found = extractWebEntry(
        toolName,
        payload.tool_input,
        payload.tool_response,
        Date.now(),
        payload.tool_use_id ?? '',
      );
    } catch (err) {
      logger.debug('extractWebEntry failed', err);
      return;
    }
    // 모르는 것을 도메인으로 넘겨짚지 않는다 — 호스트를 못 세우면 버블도 항목도 만들지 않는다.
    if (!found) return;

    const key = webNodeKey(found.host);
    this.attachDomainNode(agent, key, found.host, toolName, this.sessionCwds.get(payload.session_id) ?? payload.cwd);

    found.entry.agentId = agent.id;
    this.appendWebEntry(key, found.entry);
  }

  /**
   * 도메인 버블 하나를 그 에이전트에 잇는다 — 노드 · 최상위 · 탭 귀속 · 소유 기록 · 읽기 화살표.
   * 훅 경로(`routeWebTool`)와 §5.4 #36 (H) ①-2 다시 보기가 **같은 함수**를 탄다(두 벌이면 다시 선 버블이 어긋난다).
   */
  private attachDomainNode(agent: BubbleData, key: string, host: string, toolName: string, sessionCwd: string | undefined): void {
    this.ensureDomainNode(key, host, toolName);
    this.topLevelPaths.add(key);
    // 외부 폴더와 같은 규율 — 그 작업을 한 세션이 속한 탭 프로젝트로 귀속시켜야
    // `toProjectCheckpoint` 의 노드 필터를 통과해 껐다 켜도 남는다(§2.1 #5).
    const projName = this.resolveOwnerTabProjectName(sessionCwd);
    if (projName) this.nodeProjectNames.set(key, projName);
    this.addAgentRef(key, agent.id);
    const node = this.nodes.get(key);
    if (node) this.mainEdges.upsert(agent.id, agent, node, WEB_READ_TOOL_NAME, agent.id);
  }

  /** 도메인 버블 1개 업서트. 외부 폴더(`ensureExternalFolder`)와 같은 모양이다. */
  private ensureDomainNode(key: string, host: string, toolName: string): void {
    const existing = this.nodes.get(key);
    if (!existing) {
      this.nodes.set(key, {
        id: `domain-${hashString(`${this.nodeScope()}::${key}`)}`,
        label: host,
        bubbleType: 'domain',
        path: host,
        status: 'active',
        activity: 1,
        lastActivity: Date.now(),
        lastTool: toolName,
        childCount: 0,
      });
      // §5.24 — 웹 도구는 읽기 축이다(§5.23 이 엣지를 `Read` 로 정규화하는 것과 같은 사실).
      this.bumpHeat(this.nodes.get(key)!, toolName);
      return;
    }
    existing.bubbleType = 'domain';
    existing.label = host;
    existing.path = host;
    existing.status = 'active';
    existing.activity += 1;
    this.bumpHeat(existing, toolName);
    existing.lastActivity = Date.now();
    existing.lastTool = toolName;
  }

  /** 이 도메인 버블의 항목 상한 — 노드의 `maxWebEntries` 우선, 없으면 기본값(§5.23). */
  private domainMaxEntries(key: string): number {
    const raw = this.nodes.get(key)?.maxWebEntries;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MAX_WEB_ENTRIES;
    return Math.min(WEB_ENTRY_MAX_BOUNDS.MAX, Math.max(WEB_ENTRY_MAX_BOUNDS.MIN, Math.floor(raw)));
  }

  /** 항목 1건 추가 — 최신이 위. 상한 초과분은 FIFO(오래된 것부터) 잘린다. */
  private appendWebEntry(key: string, entry: WebEntry): void {
    let list = this.domainEntries.get(key);
    if (!list) { list = []; this.domainEntries.set(key, list); }
    list.unshift(entry);
    this.trimWebEntries(key, list);
  }

  /** 목록을 그 버블의 상한까지 줄인다(오래된 것부터). */
  private trimWebEntries(key: string, list: WebEntry[]): void {
    const cap = this.domainMaxEntries(key);
    if (list.length > cap) list.splice(cap);
  }

  /** 도메인 노드 ID → 내부 키. 없으면 null. 노드 ID 는 프로젝트 스코프가 섞여 유일하다. */
  private domainKeyById(nodeId: string): string | null {
    for (const [key, node] of this.nodes) {
      if (node.bubbleType === 'domain' && node.id === nodeId) return key;
    }
    return null;
  }

  /**
   * 도메인 버블별 항목 상한을 저장 + 기존 목록을 새 상한까지 즉시 FIFO 트림
   * (§7.5 `setFolderMaxSatellites` 선례와 동일).
   */
  setDomainMaxEntries(nodeId: string, max: number): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    const node = this.nodes.get(key);
    if (!node) return false;
    const clamped = Math.min(
      WEB_ENTRY_MAX_BOUNDS.MAX,
      Math.max(WEB_ENTRY_MAX_BOUNDS.MIN, Math.floor(max)),
    );
    node.maxWebEntries = clamped;
    const list = this.domainEntries.get(key);
    if (list) this.trimWebEntries(key, list);
    this.bumpMutationVersion();
    return true;
  }

  /** 체크 = 제거 (§5.23). 그 항목 한 줄을 목록에서 뺀다. 없으면 false. */
  removeWebEntry(nodeId: string, entryId: string): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    const list = this.domainEntries.get(key);
    if (!list) return false;
    const idx = list.findIndex((e) => e.id === entryId);
    if (idx < 0) return false;
    list.splice(idx, 1);
    if (list.length === 0) this.domainEntries.delete(key);
    this.bumpMutationVersion();
    return true;
  }

  /** 그 도메인의 항목을 통째로 비운다. 버블 자체는 남는다(사용자가 따로 지운다). */
  clearWebEntries(nodeId: string): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    this.domainEntries.delete(key);
    this.bumpMutationVersion();
    return true;
  }

  /** 도메인별 웹 이력 → domain node ID 기준 Record (`buildFileEditsRecord` 와 같은 규약). */
  private buildDomainEntriesRecord(): Record<string, WebEntry[]> {
    const result: Record<string, WebEntry[]> = {};
    for (const [key, entries] of this.domainEntries) {
      const node = this.nodes.get(key);
      if (!node) continue;
      result[node.id] = entries;
    }
    return result;
  }

  /** 세션 cwd → 그 세션이 속한 **탭** 프로젝트 이름(워크트리면 부모 탭). 못 찾으면 null. */
  private resolveOwnerTabProjectName(sessionCwd: string | undefined): string | null {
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
    for (const set of this.externalRollupSatellites.values()) for (const k of set) candidateKeys.add(k);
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
  private enrichNode(nodePath: string, node: BubbleData): BubbleData {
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
      const previewSessions = this.previewSessionState().sessions.get(nodePath);
      if (previewSessions) {
        enriched.inSessionPreview = true;
        enriched.previewSessionIds = previewSessions;
      }
      // §5.1 #3-4 (B) — 같은 파일 겹침은 이 사본에만(체크포인트 ❌).
      const overlap = this.fileWriteOverlap(nodePath);
      if (overlap) enriched.writeOverlap = overlap;
    }

    // 폴더 satelliteFileCount 는 위성 목록에서 늘 다시 센다(§2.1 UI 카운트 SSOT) — 외부 조상이 물려받은 위성까지(화면 개수와 헤더 숫자가 맞게).
    if (node.bubbleType === 'external_folder' || node.bubbleType === 'internal_folder') {
      enriched.satelliteFileCount = this.effectiveSatelliteKeys(nodePath).length;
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
  private isAlive(node: BubbleData): boolean {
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
    if (ProjectGraph.isRootKey(nodePath)) {
      const projName = ProjectGraph.projectNameFromRootKey(nodePath);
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
    const rootKey = [...this.nodes.keys()].find((key) => ProjectGraph.isRootKey(key));
    const rootPreviews = rootKey ? this.previewRepresentativeKeys(rootKey) : null;
    const knownPreviewPaths = this.previewSessionState().sessions;
    const topFolders = [...this.topLevelPaths]
      .filter((key) => !knownPreviewPaths.has(key) || rootPreviews === null || rootPreviews.has(key))
      .map((p) => ({ key: p, node: this.nodes.get(p) }))
      .filter((e): e is { key: string; node: BubbleData } => e.node !== undefined && this.isAlive(e.node) && !this.isNodeHidden(e.key))
      .filter((e) => e.node.bubbleType !== 'file' || !isPreviewBundleFile(e.key) || rootPreviews === null || rootPreviews.has(e.key))
      .map((e) => rootKey && e.node.bubbleType === 'file' && isPreviewBundleFile(e.key)
        ? this.enrichPreviewMember(rootKey, e.key, e.node) : this.enrichNode(e.key, e.node));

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
      const representatives = this.previewRepresentativeKeys(parentPath);
      const knownPreviews = this.previewSessionState().sessions;
      children[parent.id] = [...new Set([...childPaths, ...representatives])]
        .filter((key) => !knownPreviews.has(key) || representatives.has(key))
        .map((cp) => ({ key: cp, node: this.nodes.get(cp) }))
        .filter((e): e is { key: string; node: BubbleData } => e.node !== undefined && this.isAlive(e.node))
        .filter((e) => e.node.bubbleType !== 'file' || !isPreviewBundleFile(e.key) || representatives.has(e.key))
        .map((e) => e.node.bubbleType === 'file' && isPreviewBundleFile(e.key)
          ? this.enrichPreviewMember(parentPath, e.key, e.node) : this.enrichNode(e.key, e.node));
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
    for (const k of this.externalRollupSatellites.keys()) satelliteFolderKeys.add(k);
    // Every owned preview is already included by effectiveSatelliteKeys.
    for (const folderPath of satelliteFolderKeys) {
      const folder = this.nodes.get(folderPath);
      if (!folder || !this.isAlive(folder)) continue;
      // 폴더 위성은 그 폴더 버블이 그려질 때만 보이므로 children 과 같은 범위를 쓴다. ⚠ 아래 에이전트 영구 위성(bash/iframe/conti)은 이 축과 무관 — 에이전트는 메인 캔버스에 그려지므로 늘 싣는다.
      if (!shipsFolder(folder.id)) continue;
      const files: BubbleData[] = [];
      const representatives = this.previewRepresentativeKeys(folderPath);
      for (const fp of this.effectiveSatelliteKeys(folderPath)) {
        if (knownPreviewPaths.has(fp) && !representatives.has(fp)) continue;
        const node = this.nodes.get(fp);
        if (node && SATELLITE_TYPES.has(node.bubbleType) && this.isSatelliteShown(fp, node)) {
          if (isPreviewBundleFile(fp) && !representatives.has(fp)) continue;
          files.push(this.enrichPreviewMember(folderPath, fp, node));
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
        const linkRecord = this.agentLinkRecords.get(stored.id);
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
    const domainEntries = this.buildDomainEntriesRecord();
    let shippedTopFolders = topFolders;
    let shippedEdges = this.mainEdges.getAll();
    const shippedAgentIds = new Set(enrichedAgents.map((a) => a.id));
    let producedFoldIds: ReadonlySet<string> = new Set();
    if (isWebGroupActive(this.webGroup)) {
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
        positionOf: (foldId) => this.webFoldPositions.get(foldId),
      }, this.webGroup);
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
    if (this.webFoldPositions.size > 0) {
      const liveAgentIds = new Set<string>();
      for (const a of this.agents.values()) liveAgentIds.add(a.id);
      for (const foldId of [...this.webFoldPositions.keys()]) {
        const agentId = webFoldAgentId(foldId);
        if (agentId === null || !liveAgentIds.has(agentId)
          || (shippedAgentIds.has(agentId) && !producedFoldIds.has(foldId))) {
          this.webFoldPositions.delete(foldId);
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
      fileEdits: this.buildFileEditsRecord(),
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
      costMaps: this.costMapService.getSnapshot(),
      // §5.22 — 감사 원장(집계는 서버가 접어서 실어 준다 — 클라가 다시 세지 않는다).
      auditLogs: this.auditLogService.getSnapshot(),
      // §5.3 #12-3 — 자물쇠(프로젝트 이름 키). 버블 글리프·우클릭 메뉴가 이것으로 그린다.
      pathLocks: this.getPathLocksByProject(),
      // §5.26 — 컨텍스트 보험 원장. 전선용은 상한이 걸린 최근분이고, 전문은 §7.23 팝업이 REST 로 받는다.
      contextInsurance: this.attachInsuranceDerived(this.insuranceService.getSnapshot()),
      debugBreakpoints: this.debugBreakpoints.size > 0
        ? Object.fromEntries([...this.debugBreakpoints].map(([k, v]) => [k, [...v]]))
        : undefined,
      layoutBoundsByProject: this.layoutBoundsByProject.size > 0
        ? Object.fromEntries(this.layoutBoundsByProject)
        : undefined,
      contis: this.contis.size > 0 ? this.getContisRecord() : undefined,
      activeContiWork: this.activeContiWork.size > 0 ? this.getActiveContiWorkRecord() : undefined,
      recentToolDurations: this.recentToolDurations.size > 0 ? this.getRecentToolDurations() : undefined,
      compactCounts: this.compactCounts.size > 0 ? this.getCompactCounts() : undefined,
      skillUsageCounts: this.getSkillUsageCountsRecord(),
      autoAgentSummaries: this.autoAgentSummaries.size > 0 ? this.getAutoAgentSummaries() : undefined,
      autoAgentRuns: this.getAutoAgentRunsRecord(),
      agentReports: this.getAgentReportsRecord(),
      agentMemos: this.getAgentMemosRecord(),
      canvasMemos: this.getCanvasMemosRecord(),
      agentQuestions: this.getAgentQuestionsRecord(),
      agentReviews: this.getAgentReviewsRecord(),
      agentLists: this.getAgentListsRecord(),
      agentFeedbacks: this.getAgentFeedbacksRecord(),
      sessionLoops: this.getSessionLoopsRecord(),
      // §5.5 #17-35 — 검증 이력(세션 탭 키). 루프와 같은 자리에 나란히 실린다.
      verificationRuns: this.getVerificationRunsRecord(),
      // §5.5 #17-35 ⑨ — 시연 목록. 실행 폼이 "무엇을 실어 보낼 수 있는지" 를 이걸로 그린다.
      verificationDemos: this.getVerificationDemosRecord(),
      sessionGoals: this.getSessionGoalsRecord(),
      // §5.5 #17-17 ⑪(a) — 단계 지도가 쓰는 종류 카드.
      visualKinds: this.getVisualKindsRecord(),
      // §5.5 #17-17 ⑫(a) — 무대 팔레트에 설 "배운 행동". 프로젝트 전역 집계라 스코프와 무관하게 전량이다.
      goalActions: this.getGoalActionsList(),
      // §5.1 #3-4 (A) — 세션 간 메시지(관찰). `live` 는 이 순간 서버가 찍는다.
      sessionMessages: this.getSessionMessagesSnapshot(nowMs),
      // §5.5 #17-28 — 주입원 오버라이드. 화면이 "무엇이 꺼져 있는지"를 스냅샷만으로도 알 수 있게.
      contextOverrides: this.getContextOverrides(),
      // §5.10 — 자동 목표 요약(꺼진 프로젝트에는 실리지 않는다).
      autoGoal: this.getAutoGoalSummary(),
      // §5.3 #10-4 — 오케스트라 요약(설정도 런도 없는 프로젝트에는 실리지 않는다).
      orchestra: this.getOrchestraSummary(),
      // §5.3 #10-5 — 설정 덜어내기 요약(설정도 기록도 없는 프로젝트에는 실리지 않는다).
      configTrim: this.getConfigTrimSummary(),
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
    for (const [k, v] of this.bashHistory) bashHistory[k] = v;
    const runningServers: Record<string, ServerEntry[]> = {};
    for (const [k, v] of this.runningServers) runningServers[k] = v;
    const fileEdits: Record<string, FileEdit[]> = {};
    for (const [k, v] of this.fileEdits) fileEdits[k] = v;
    const domainEntries: Record<string, WebEntry[]> = {};
    for (const [k, v] of this.domainEntries) domainEntries[k] = v;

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
      taskEdges: this.taskEdges.size > 0 ? Object.fromEntries(this.taskEdges) : undefined,
      dismissedIframes: this.dismissedIframes.size > 0
        ? Object.fromEntries([...this.dismissedIframes].map(([k, v]) => [k, [...v]]))
        : undefined,
      uiLocale: this.uiLocale,
      commentBoxes: this.commentBoxes.size > 0 ? [...this.commentBoxes.values()] : undefined,
      // §5.5 #17-20 ⑩ — 이 프로젝트의 중단점(메모리 포맷)
      debugBreakpoints: this.debugBreakpoints.get(project.name)?.length
        ? [...(this.debugBreakpoints.get(project.name) as DebugBreakpoint[])]
        : undefined,
      // §5.11 정독 게이트 — 이 프로젝트의 설정 한 벌(경로 키로 찾는다 — 표시명은 바뀔 수 있다).
      specReadingSettings: this.specReadingSettings.get(specSettingsKey(project.path)),
      autoGoalSettings: this.autoGoalSettings.get(specSettingsKey(project.path)),
      // §5.3 #10-4 오케스트라 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·지휘 기록이 사라진다.
      orchestraSettings: this.orchestraSettings.get(specSettingsKey(project.path)),
      orchestraRuns: (() => {
        const list = this.orchestraRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.3 #10-5 설정 덜어내기 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·덜어낸 기록이 사라진다.
      configTrimSettings: this.configTrimSettings.get(specSettingsKey(project.path)),
      configTrimRuns: (() => {
        const list = this.configTrimRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      captureBubbles: this.captureBubbles.size > 0 ? [...this.captureBubbles.values()] : undefined,
      appBubbles: this.appBubbles.size > 0 ? [...this.appBubbles.values()] : undefined,
      playBubbles: this.playBubbles.size > 0 ? [...this.playBubbles.values()] : undefined,
      specDocs: this.specDocs.size > 0 ? [...this.specDocs.values()] : undefined,
      reviewRequests: this.reviewRequests.size > 0 ? [...this.reviewRequests.values()] : undefined,
      labRuns: this.labRuns.size > 0 ? [...this.labRuns.values()] : undefined,
      shelfBubbles: this.shelfBubbles.size > 0 ? [...this.shelfBubbles.values()] : undefined,
      // §5.21 — 비용·토큰 지도(세션 날짜 분해 포함).
      costMap: this.costMapService.toCheckpoint(project.name),
      // §5.22 — 감사 원장. 결정 이력은 재계산이 불가능하므로 빠뜨리면 영영 없다.
      auditLog: this.auditLogService.toCheckpoint(project.name),
      // §5.3 #12-3 — 자물쇠. 사용자가 손으로 건 보호라 빠뜨리면 껐다 켠 순간 AI 가 그대로 연다.
      pathLocks: this.pathLocks.get(project.name)?.length ? this.getPathLocks(project.name) : undefined,
      // §5.26 — 컨텍스트 보험 색인. 바이트는 디스크에 있고 **이 줄이 그 바이트를 가리키는 유일한 손**이다.
      // 여기서 빠지면 blob 은 남고 원장만 사라져 되돌릴 수 없는 고아가 된다(다음 청소가 지운다).
      contextInsurance: this.insuranceService.toCheckpoint(project.name),
      layoutBoundsHalfWidth: this.layoutBoundsByProject.get(project.name)?.hw,
      layoutBoundsHalfHeight: this.layoutBoundsByProject.get(project.name)?.hh,
      // §2.1 #5 — 디테일 창에서 정한 이 프로젝트의 외부 폴더 통합 깊이. 없으면 기본값을 따른다.
      externalFolderMergeDepth: this.externalFolderMergeDepthByProject.get(project.name),
      contis: this.contis.size > 0 ? this.getContisRecord() : undefined,
      compactCounts: this.compactCounts.size > 0 ? this.getCompactCounts() : undefined,
      skillUsageCounts: this.getSkillUsageCountsFlat(),
      autoAgentSummaries: this.autoAgentSummaries.size > 0 ? this.getAutoAgentSummaries() : undefined,
      autoAgentRuns: this.getAutoAgentRunsRecord(),
      agentReports: this.getAgentReportsRecord(),
      // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결(메모리 포맷).
      agentLinkRecords: this.agentLinkRecords.size > 0 ? Object.fromEntries(this.agentLinkRecords) : undefined,
      agentMemos: this.getAgentMemosRecord(),
      canvasMemos: this.getCanvasMemosRecord(),
      agentQuestions: this.getAgentQuestionsRecord(),
      agentReviews: this.getAgentReviewsRecord(),
      agentLists: this.getAgentListsRecord(),
      agentFeedbacks: this.getAgentFeedbacksRecord(),
      sessionLoops: this.getSessionLoopsRecord(),
      // §5.5 #17-35 — 검증 이력(세션 탭 키). 루프와 같은 자리에 나란히 실린다.
      verificationRuns: this.getVerificationRunsRecord(),
      // §5.5 #17-35 ⑨ — 시연 목록. 실행 폼이 "무엇을 실어 보낼 수 있는지" 를 이걸로 그린다.
      verificationDemos: this.getVerificationDemosRecord(),
      sessionGoals: this.getSessionGoalsRecord(),
      // §5.5 #17-17 ⑪(a) — 단계 지도가 쓰는 종류 카드.
      visualKinds: this.getVisualKindsRecord(),
      // §5.5 #17-17 ⑫(b) — 팔레트 고정(메모리 포맷). 목록 자체는 파생이라 실리지 않는다.
      pinnedGoalActions: this.getPinnedGoalActions(),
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
    const rootKey = ProjectGraph.rootKeyFor(projectName);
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
    for (const [sessionId, entries] of this.bashHistory) {
      if (projectSessions.has(sessionId)) bashHistory[sessionId] = entries;
    }

    const runningServers: Record<string, ServerEntry[]> = {};
    for (const [sessionId, entries] of this.runningServers) {
      if (projectSessions.has(sessionId)) runningServers[sessionId] = entries;
    }

    // 노드가 실재하는 경로의 편집만 저장한다(노드 필터와 같은 기준) — 노드 없는 경로는 화면(`buildFileEditsRecord`)이 건너뛰는 죽은 데이터다(실측 94키 1.15MB).
    const fileEdits: Record<string, FileEdit[]> = {};
    for (const [filePath, edits] of this.fileEdits) {
      if (projectNodePaths.has(filePath) && this.nodes.has(filePath)) fileEdits[filePath] = edits;
    }
    // §5.23 — 도메인 이력도 같은 기준(노드가 이 프로젝트 것이고 살아 있는 키만).
    // 여기 빠뜨리면 껐다 켤 때 통째로 사라진다(§3.2 영속 함정).
    const domainEntries: Record<string, WebEntry[]> = {};
    for (const [key, entries] of this.domainEntries) {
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
    for (const [id, edge] of this.taskEdges) {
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
      compactCounts: this.compactCounts.size > 0
        ? Object.fromEntries([...this.compactCounts].filter(([sid]) => projectSessions.has(sid)))
        : undefined,
      skillUsageCounts: this.getSkillUsageCountsFlat(),
      autoAgentSummaries: this.autoAgentSummaries.size > 0
        ? Object.fromEntries([...this.autoAgentSummaries].filter(([sid]) => projectSessions.has(sid)))
        : undefined,
      dismissedIframes: this.dismissedIframes.size > 0
        ? Object.fromEntries(
            [...this.dismissedIframes]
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
        const boxes = [...this.commentBoxes.values()].filter((b) => b.projectName === project.name);
        return boxes.length > 0 ? boxes : undefined;
      })(),
      // §5.5 #17-20 ⑩ — 중단점(디스크 포맷). 여기 빠뜨리면 껐다 켜면 사라진다.
      debugBreakpoints: (() => {
        const list = this.debugBreakpoints.get(project.name);
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.11 정독 게이트 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 게이트 강도·면제가 사라진다.
      specReadingSettings: this.specReadingSettings.get(specSettingsKey(project.path)),
      autoGoalSettings: this.autoGoalSettings.get(specSettingsKey(project.path)),
      // §5.3 #10-4 오케스트라 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·지휘 기록이 사라진다.
      orchestraSettings: this.orchestraSettings.get(specSettingsKey(project.path)),
      orchestraRuns: (() => {
        const list = this.orchestraRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.3 #10-5 설정 덜어내기 — **디스크 포맷.** 여기 빠뜨리면 껐다 켜면 켬/끔·덜어낸 기록이 사라진다.
      configTrimSettings: this.configTrimSettings.get(specSettingsKey(project.path)),
      configTrimRuns: (() => {
        const list = this.configTrimRuns.get(specSettingsKey(project.path));
        return list && list.length > 0 ? [...list] : undefined;
      })(),
      // §5.9 — 캡처 버블 필터: 이 프로젝트 소속만
      captureBubbles: (() => {
        const bubbles = [...this.captureBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      appBubbles: (() => {
        const bubbles = [...this.appBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      // §5.14 — 플레이 버블도 이 프로젝트 소속만(디스크 포맷 — 빠뜨리면 껐다 켤 때 사라진다).
      playBubbles: (() => {
        const bubbles = [...this.playBubbles.values()].filter((b) => b.projectName === project.name);
        return bubbles.length > 0 ? bubbles : undefined;
      })(),
      // §5.15 — 스펙 보드도 같은 규칙. 사람이 쓴 문장이라 여기 빠지면 껐다 켤 때 그대로 사라진다.
      specDocs: (() => {
        const docs = [...this.specDocs.values()].filter((d) => d.projectName === project.name);
        return docs.length > 0 ? docs : undefined;
      })(),
      // §5.16 — 리뷰·승인 레인도 같은 규칙. 여기 빠지면 사람이 내린 승인·반려 판단이 껐다 켤 때 사라진다.
      reviewRequests: (() => {
        const reqs = [...this.reviewRequests.values()].filter((r) => r.projectName === project.name);
        return reqs.length > 0 ? reqs : undefined;
      })(),
      // §5.18 — 에이전트 랩도 같은 규칙. 여기 빠지면 사람이 쓴 과제와 측정된 표가 껐다 켤 때 사라진다.
      labRuns: (() => {
        const runs = [...this.labRuns.values()].filter((r) => r.projectName === project.name);
        return runs.length > 0 ? runs : undefined;
      })(),
      // §5.20 — 선반도 같은 규칙. 여기 빠지면 사람이 모아 둔 명령·프롬프트가 껐다 켤 때 사라진다.
      shelfBubbles: (() => {
        const list = [...this.shelfBubbles.values()].filter((b) => b.projectName === project.name);
        return list.length > 0 ? list : undefined;
      })(),
      // §5.21 — 비용·토큰 지도. 트랜스크립트가 지워지면 다시 접을 수 없으므로 디스크 포맷에도 싣는다.
      costMap: this.costMapService.toCheckpoint(project.name),
      // §5.22 — 감사 원장. **여기가 이 항목에서 가장 조용히 깨질 자리** — 결정 이력은
      // 어디서도 재계산할 수 없어서 디스크 포맷에서 빠지면 껐다 켠 순간 영영 없다.
      auditLog: this.auditLogService.toCheckpoint(project.name),
      // §5.3 #12-3 — 자물쇠. 디스크 포맷이 이 자리다 — 빠지면 껐다 켠 순간 잠긴 곳이 열린다
      // (identity 보충이 되살리긴 하지만 그쪽은 안전망이지 정본이 아니다).
      pathLocks: this.pathLocks.get(project.name)?.length ? this.getPathLocks(project.name) : undefined,
      // §5.26 — 컨텍스트 보험 색인. 감사 원장과 **같은 이유로 같은 자리**에 있어야 한다:
      // 저장고의 바이트는 살아 있는데 색인이 없으면 화면에 아무것도 못 띄우고 청소가 지운다.
      contextInsurance: this.insuranceService.toCheckpoint(project.name),
      layoutBoundsHalfWidth: this.layoutBoundsByProject.get(project.name)?.hw,
      layoutBoundsHalfHeight: this.layoutBoundsByProject.get(project.name)?.hh,
      // §2.1 #5 — 디테일 창에서 정한 이 프로젝트의 외부 폴더 통합 깊이. 없으면 기본값을 따른다.
      externalFolderMergeDepth: this.externalFolderMergeDepthByProject.get(project.name),
      // §5.3 #28 — 콘티: 이 프로젝트 에이전트 소유분만(빠뜨리면 껐다 켤 때 사라진다). 미설정 체크포인트는 빈 contis.
      contis: (() => {
        const out: Record<string, Conti> = {};
        for (const [cid, c] of this.contis) {
          if (projectBubbleIds.has(c.agentId)) out[cid] = c;
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.3 #10-3 — 검증 런: 이 프로젝트 auto-agent 분만. ⚠ 키가 sessionId 라 projectSessions 로 거른다(아래 카드류는 버블 id). 빠뜨리면 껐다 켤 때 증거가 사라진다.
      autoAgentRuns: (() => {
        const out: Record<string, AutoAgentRun[]> = {};
        for (const [autoAgentId, runs] of this.autoAgentRuns) {
          if (projectSessions.has(autoAgentId) && runs.length > 0) out[autoAgentId] = [...runs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 작업 신고: 이 프로젝트 에이전트(버블 id)분만. 디스크 포맷은 여기다 — getSnapshot/toCheckpoint 에만 넣으면 껐다 켤 때 사라진다.
      agentReports: (() => {
        const out: Record<string, AgentReport[]> = {};
        for (const [agentId, reports] of this.agentReports) {
          if (projectBubbleIds.has(agentId) && reports.length > 0) out[agentId] = [...reports];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결: 이 프로젝트 에이전트분만(디스크 포맷 — 빠뜨리면 [이전 연결 다시 보기]가 늘 흐려진다).
      agentLinkRecords: (() => {
        const out: Record<string, AgentLinkRecord> = {};
        for (const [agentId, rec] of this.agentLinkRecords) {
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
        for (const [agentId, memos] of this.agentMemos) {
          if (projectBubbleIds.has(agentId) && memos.length > 0) out[agentId] = [...memos];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 질문 카드: 이 프로젝트 에이전트(버블 id)분만(agentReports 와 동형).
      agentQuestions: (() => {
        const out: Record<string, AgentQuestions[]> = {};
        for (const [agentId, qs] of this.agentQuestions) {
          if (projectBubbleIds.has(agentId) && qs.length > 0) out[agentId] = [...qs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 검수 요청 카드: 이 프로젝트 에이전트(버블 id)분만(agentReports 와 동형).
      agentReviews: (() => {
        const out: Record<string, AgentReview[]> = {};
        for (const [agentId, reviews] of this.agentReviews) {
          if (projectBubbleIds.has(agentId) && reviews.length > 0) out[agentId] = [...reviews];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 번호 목록 정렬 카드: 이 프로젝트 에이전트(버블 id)분만(agentReviews 와 동형).
      agentLists: (() => {
        const out: Record<string, AgentList[]> = {};
        for (const [agentId, lists] of this.agentLists) {
          if (projectBubbleIds.has(agentId) && lists.length > 0) out[agentId] = [...lists];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §4 — 에이전트 피드백: 이 프로젝트 소속분만(agentReports 와 같다). 디스크 포맷이라 빠지면 껐다 켤 때 사라진다.
      agentFeedbacks: (() => {
        const out: Record<string, AgentFeedback[]> = {};
        for (const [agentId, fbs] of this.agentFeedbacks) {
          if (projectBubbleIds.has(agentId) && fbs.length > 0) out[agentId] = [...fbs];
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-11 — 세션 루프: 키는 세션 탭, 소속은 loop.agentId. 빠지면 껐다 켤 때 루프가 사라진다.
      sessionLoops: (() => {
        const out: Record<string, SessionLoop> = {};
        for (const [subId, loop] of this.sessionLoops) {
          if (projectBubbleIds.has(loop.agentId)) out[subId] = { ...loop };
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-35 — 검증 이력: 루프와 같다(소속은 run.agentId). 빠지면 껐다 켤 때 사라진다.
      verificationRuns: (() => {
        const out: Record<string, VerificationRun[]> = {};
        for (const [subId, list] of this.verificationRuns) {
          const mine = list.filter((r) => projectBubbleIds.has(r.agentId));
          if (mine.length > 0) out[subId] = mine.map((r) => ({ ...r, attempts: [...r.attempts] }));
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-35 ⑨ — 시연: 검증 이력과 동형. **디스크 포맷이라 여기 빠뜨리면 껐다 켜면 사람이
      //   직접 녹화한 절차가 통째로 사라진다**(그림 파일은 `.vibisual/verify-demos/` 에 남은 채 고아가 된다).
      verificationDemos: (() => {
        const out: Record<string, VerificationDemo[]> = {};
        for (const [subId, list] of this.verificationDemos) {
          const mine = list.filter((d) => projectBubbleIds.has(d.agentId));
          if (mine.length > 0) out[subId] = mine.map((d) => ({ ...d, steps: [...d.steps], frames: [...d.frames] }));
        }
        return Object.keys(out).length > 0 ? out : undefined;
      })(),
      // §5.5 #17-17 ⑪(h) — 시각 종류 카드. 프로젝트 한 벌이라 소속 필터 없이 통째로 실린다.
      //   에이전트가 만든 것이라 재계산으로 되살릴 수 없다 → identity 까지 간다(§3.2.2).
      visualKinds: this.visualKinds.size > 0 ? Object.fromEntries(this.visualKinds) : undefined,
      // §5.5 #17-17 ⑫(b) — 팔레트 고정. 목록 자체는 파생이라 저장하지 않고 **고른 것만** 저장한다.
      pinnedGoalActions: this.getPinnedGoalActions(),
      // §5.5 #17-17 — 세션 목표: 루프와 같다(소속은 goal.agentId). 빠지면 껐다 켤 때 사라진다.
      sessionGoals: (() => {
        const out: Record<string, SessionGoal> = {};
        for (const [subId, goal] of this.sessionGoals) {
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
    this.deletedCanvasMemos.set(cp.project.name, cp.deletedCanvasMemoIds);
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
      if (ProjectGraph.isRootKey(k)) continue;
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
      if (!this.bashHistory.has(k)) {
        const entries = v.slice(0, MAX_BASH_HISTORY).map(restoredBashEntry);
        this.bashHistory.set(k, entries);
        for (const entry of entries) {
          const key = this.bashEntryKey(k, entry.id, entry.subAgentId);
          if (!this.bashEntryIndex.has(key)) this.bashEntryIndex.set(key, entry);
        }
      }
    }
    this.boundCommandActivity();
    this.commandAppKeys = null;
    this.boundCommandAppNodes();
    for (const [k, v] of Object.entries(cp.activity.runningServers)) {
      if (!this.runningServers.has(k)) this.runningServers.set(k, v);
    }
    for (const [k, v] of Object.entries(cp.activity.fileEdits)) {
      if (!this.fileEdits.has(k)) {
        this.fileEdits.set(k, v);
        for (const e of v) this.fileEditSeen.add(e.id);
      }
    }
    // §5.23 — 구버전 체크포인트에는 없다(`?? {}`, §3.2.1-5 하위 호환).
    for (const [k, v] of Object.entries(cp.activity.domainEntries ?? {})) {
      if (!this.domainEntries.has(k)) this.domainEntries.set(k, v);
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
      if (!this.agentLinkRecords.has(agentId)) this.agentLinkRecords.set(agentId, rec);
    }

    // §4 — 작업 신고 병합: 기존 우선 + 새 id 만, createdAt 정렬 후 상한. merge(여러 프로젝트)는 restore 와 달리 누적이다.
    if (cp.agentReports) {
      for (const [agentId, reports] of Object.entries(cp.agentReports)) {
        if (!Array.isArray(reports) || reports.length === 0) continue;
        const existing = this.agentReports.get(agentId);
        if (!existing) {
          this.agentReports.set(agentId, [...reports]);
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
        if (!this.canvasMemos.has(project)) this.canvasMemos.set(project, sanitizeSessionMemos(memos).filter((m) => m.canvas));
      }
    }
    if (cp.agentMemos) {
      for (const [agentId, memos] of Object.entries(cp.agentMemos)) {
        const clean = sanitizeSessionMemos(memos);
        if (clean.length === 0) continue;
        const existing = this.agentMemos.get(agentId);
        if (!existing) {
          this.agentMemos.set(agentId, clean);
        } else {
          const seen = new Set(existing.map((m) => m.id));
          const merged = [...existing, ...clean.filter((m) => !seen.has(m.id))];
          this.agentMemos.set(agentId, sanitizeSessionMemos(merged));
        }
      }
    }

        // 질문 카드 병합 — agentReports 와 같은 규칙.
    if (cp.agentQuestions) {
      for (const [agentId, qs] of Object.entries(cp.agentQuestions)) {
        if (!Array.isArray(qs) || qs.length === 0) continue;
        const existing = this.agentQuestions.get(agentId);
        if (!existing) {
          this.agentQuestions.set(agentId, [...qs]);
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
        const existing = this.agentReviews.get(agentId);
        if (!existing) {
          this.agentReviews.set(agentId, [...reviews]);
        } else {
          const seen = new Set(existing.map((r) => r.id));
          const additions = reviews.filter((r) => !seen.has(r.id));
          const savedLinks = new Map(reviews.filter((r) => r.teamReview).map((r) => [r.id, r.teamReview]));
          if (!additions.length && !existing.some((r) => !r.teamReview && savedLinks.has(r.id))) continue;
          const withLinks = existing.map((r) => !r.teamReview && savedLinks.has(r.id) ? { ...r, teamReview: savedLinks.get(r.id) } : r);
          const merged = [...withLinks, ...additions].sort((a, b) => a.createdAt - b.createdAt);
          this.agentReviews.set(agentId, merged.slice(-AGENT_REVIEWS_MAX_PER_AGENT));
        }
      }
    }

    // 번호 목록 정렬 카드 병합 — agentReviews 와 같은 규칙.
    if (cp.agentLists) {
      for (const [agentId, lists] of Object.entries(cp.agentLists)) {
        if (!Array.isArray(lists) || lists.length === 0) continue;
        const existing = this.agentLists.get(agentId);
        if (!existing) {
          this.agentLists.set(agentId, [...lists]);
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
        const merged = [...(this.agentFeedbacks.get(agentId) ?? [])];
        const seen = new Set(merged.map((f) => f.id));
        for (const f of fbs) if (!seen.has(f.id)) merged.push(f);
        merged.sort((a, b) => a.createdAt - b.createdAt);
        const byTarget = new Map<string, AgentFeedback>();
        for (const f of merged) byTarget.set(`${f.targetType}:${f.targetId}`, f);
        const collapsed = [...byTarget.values()].sort((a, b) => a.createdAt - b.createdAt);
        if (collapsed.length > AGENT_FEEDBACK_MAX_PER_AGENT) {
          collapsed.splice(0, collapsed.length - AGENT_FEEDBACK_MAX_PER_AGENT);
        }
        this.agentFeedbacks.set(agentId, collapsed);
      }
    }

    // §5.5 #17-11 — 세션 루프 병합: 메모리에 있는 쪽(지금 도는 설정)을 덮지 않게 없는 것만 채운다.
    if (cp.sessionLoops) {
      for (const [subId, loop] of Object.entries(cp.sessionLoops)) {
        if (!loop || typeof loop !== 'object') continue;
        // §5.5 #17-11 ⑪·⑫ — 구버전 체크포인트 보정(없으면 새 옵션 전부 꺼짐 = 기존 동작).
        if (!this.sessionLoops.has(subId)) this.sessionLoops.set(subId, normalizeSessionLoop(loop));
      }
    }

    // §5.5 #17-35 — 검증 이력 병합. 루프와 같은 규칙 — 키(subAgentId)가 세션 단위로 유일하므로
    // 이미 메모리에 있는 쪽(지금 도는 검증)을 이기지 않게 **없는 탭만** 채운다.
    if (cp.verificationRuns) {
      for (const [subId, list] of Object.entries(cp.verificationRuns)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        if (this.verificationRuns.has(subId)) continue;
        this.verificationRuns.set(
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
        if (this.verificationDemos.has(subId)) continue;
        this.verificationDemos.set(
          subId,
          list.filter((d) => d && typeof d === 'object').map(normalizeVerificationDemo).slice(0, VERIFICATION_DEMO_MAX_PER_SESSION),
        );
      }
    }

    // §5.5 #17-17 ⑪(h) — 시각 종류 카드 병합. 같은 규칙 — 메모리에 이미 있는 쪽을 이기지 않는다.
    if (cp.visualKinds) {
      for (const [key, card] of Object.entries(cp.visualKinds)) {
        if (!card || typeof card !== 'object' || this.visualKinds.has(key)) continue;
        this.visualKinds.set(key, card);
      }
    }
    // §5.5 #17-17 ⑫(b) — 팔레트 고정 병합. 고정은 "켜 둔 것"이라 **합집합**이 맞다
    //   (한쪽에만 있는 고정을 지우면 사용자가 고른 칸이 보트마다 달라진다).
    if (Array.isArray(cp.pinnedGoalActions)) {
      for (const id of cp.pinnedGoalActions) {
        if (typeof id === 'string' && id.trim()) this.pinnedGoalActions.add(id.trim());
      }
      this.goalActionsMemo = null;
    }
    this.ensureVisualKindSeeds();
    // §5.5 #17-17 — 세션 목표 병합: 루프와 같이 없는 것만 채운다.
    if (cp.sessionGoals) {
      for (const [subId, goal] of Object.entries(cp.sessionGoals)) {
        if (!goal || typeof goal !== 'object') continue;
        if (!this.sessionGoals.has(subId)) this.sessionGoals.set(subId, normalizeSessionGoal(goal));
      }
    }

    // §5.5 #17-28 — 주입원 오버라이드 병합(없는 키만 채우는 같은 규칙).
    this.restoreContextOverrides(cp.contextOverrides);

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
        if (!this.compactCounts.has(sid)) this.compactCounts.set(sid, c);
      }
    }
    if (cp.autoAgentSummaries) {
      for (const [sid, summary] of Object.entries(cp.autoAgentSummaries)) {
        if (summary && typeof summary === 'object' && !this.autoAgentSummaries.has(sid)) {
          this.autoAgentSummaries.set(sid, summary);
        }
      }
    }
    if (cp.autoAgentRuns) {
      for (const [sid, runs] of Object.entries(cp.autoAgentRuns)) {
        if (Array.isArray(runs) && runs.length > 0 && !this.autoAgentRuns.has(sid)) {
          this.autoAgentRuns.set(sid, [...runs]);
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
        const existing = this.dismissedIframes.get(sid);
        if (existing) for (const i of indices) existing.add(i);
        else this.dismissedIframes.set(sid, new Set(indices));
      }
    }

    // taskEdges 병합 — restore 와 동일하게 executing → idle 리셋
    // (merge 는 보조 프로젝트 CP 경로라 없는 key 만 추가)
    if (cp.taskEdges) {
      for (const [id, edge] of Object.entries(cp.taskEdges)) {
        if (this.taskEdges.has(id)) continue;
        const normalized = edge.status === 'executing'
          ? { ...edge, status: 'idle' as const }
          : edge;
        this.taskEdges.set(id, normalized);
      }
    }

    // Comment Box 병합(중복 ID 는 기존 유지).
    if (cp.commentBoxes) {
      for (const box of cp.commentBoxes) {
        if (this.commentBoxes.has(box.id)) continue;
        this.commentBoxes.set(box.id, { ...box });
      }
    }

    // §5.5 #17-20 ⑩ — 중단점 병합: 이미 들고 있으면 덮지 않는다(켜져 있던 쪽이 최신).
    if (cp.debugBreakpoints && !this.debugBreakpoints.has(cp.project.name)) {
      this.debugBreakpoints.set(cp.project.name, cp.debugBreakpoints.map((bp) => ({ ...bp })));
    }

    // §5.11 정독 게이트 — 설정 병합(멀티프로젝트 보트에서 이 프로젝트 몫만 채운다).
    //   이미 들고 있으면 덮어쓰지 않는다 — 켜져 있던 쪽이 최신이다(중단점과 같은 규약).
    if (cp.specReadingSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.specReadingSettings.has(key)) {
        this.specReadingSettings.set(key, { ...cp.specReadingSettings });
      }
    }

    // §5.10 자동 목표 — 같은 규약으로 병합한다. 여기 빠지면 프로젝트를 2개 이상 열었을 때만
    //   조용히 사라진다(#17-17 ⑫(f) 가 `visualKinds` 에서 실제로 겪은 그 결함).
    if (cp.autoGoalSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.autoGoalSettings.has(key)) {
        this.autoGoalSettings.set(key, { ...cp.autoGoalSettings });
      }
    }

    // §5.3 #10-4 오케스트라 — 같은 규약으로 병합한다(이미 든 프로젝트 값이 이긴다). 런은 계약 밖 칸을
    //   버리고, 지난 실행에서 `conducting` 으로 남은 것은 그 턴이 프로세스와 함께 죽었으니 닫는다.
    if (cp.orchestraSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.orchestraSettings.has(key)) {
        this.orchestraSettings.set(key, normalizeOrchestraSettings(cp.orchestraSettings));
      }
    }
    if (cp.orchestraRuns) {
      const key = specSettingsKey(cp.project.path);
      if (!this.orchestraRuns.has(key)) {
        const runs = settleStaleOrchestraRuns(normalizeOrchestraRuns(cp.orchestraRuns), Date.now());
        if (runs.length > 0) this.orchestraRuns.set(key, runs);
      }
    }

    // §5.3 #10-5 설정 덜어내기 — 같은 규약으로 병합한다(이미 든 프로젝트 값이 이긴다).
    if (cp.configTrimSettings) {
      const key = specSettingsKey(cp.project.path);
      if (!this.configTrimSettings.has(key)) {
        this.configTrimSettings.set(key, normalizeConfigTrimSettings(cp.configTrimSettings));
      }
    }
    if (cp.configTrimRuns) {
      const key = specSettingsKey(cp.project.path);
      if (!this.configTrimRuns.has(key)) {
        const runs = normalizeConfigTrimRuns(cp.configTrimRuns);
        if (runs.length > 0) this.configTrimRuns.set(key, runs);
      }
    }

    // §5.9 — 캡처 버블 병합 (중복 ID 는 기존 유지)
    if (cp.captureBubbles) {
      for (const bubble of cp.captureBubbles) {
        if (this.captureBubbles.has(bubble.id)) continue;
        this.captureBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.13 — 내부 앱 버블도 같은 규칙(있던 것을 덮지 않는 합집합).
    if (cp.appBubbles) {
      for (const bubble of cp.appBubbles) {
        if (this.appBubbles.has(bubble.id)) continue;
        this.appBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.14 — 플레이 버블도 같은 규칙. 프로세스는 재기동으로 사라졌으니 상태만 내린다.
    if (cp.playBubbles) {
      for (const bubble of cp.playBubbles) {
        if (this.playBubbles.has(bubble.id)) continue;
        this.playBubbles.set(bubble.id, sanitizePlayBubbleOnLoad(bubble));
      }
    }

    // §5.15 — 스펙 보드 병합(id 기준 합집합). 실행 상태가 없으므로 내릴 것도 없다.
    if (cp.specDocs) {
      for (const doc of cp.specDocs) {
        if (this.specDocs.has(doc.id)) continue;
        this.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
      }
    }

    // §5.16 — 리뷰 병합(id 기준 합집합). 결정 이력은 사람이 내린 판단이라 덮어쓰지 않는다.
    if (cp.reviewRequests) {
      for (const r of cp.reviewRequests) {
        if (this.reviewRequests.has(r.id)) continue;
        this.reviewRequests.set(r.id, sanitizeReviewRequestOnLoad(r));
      }
    }

    // §5.18 — 랩 병합(id 기준 합집합). 측정된 결과는 사람이 판단할 근거라 덮어쓰지 않는다.
    if (cp.labRuns) {
      for (const r of cp.labRuns) {
        if (this.labRuns.has(r.id)) continue;
        this.labRuns.set(r.id, sanitizeLabRunOnLoad(r));
      }
    }

    // §5.21 — 비용 지도 병합(세션 id 기준 합집합, 겹치면 턴을 더 많이 읽은 쪽).
    this.costMapService.merge(cp.costMap);

    // §5.22 — 감사 원장 병합(id 기준 합집합). 지금 돌고 있는 원장이 디스크보다 새것이라 덮지 않는다.
    this.auditLogService.merge(cp.auditLog);

    // §5.3 #12-3 — 자물쇠 병합(id 기준 합집합). 어긋나도 **잠긴 쪽으로** 남는다.
    {
      const merged = mergePathLocks(
        this.pathLocks.get(cp.project.name),
        normalizePathLocks(cp.pathLocks, HOST_PLATFORM),
      ).slice(0, PATH_LOCK_MAX_PER_PROJECT);
      if (merged.length > 0) this.pathLocks.set(cp.project.name, merged);
    }

    // §5.26 — 보험 원장 병합(id 기준 합집합). 사본은 디스크에 그대로 있으므로 색인만 이어 붙인다.
    this.insuranceService.merge(cp.contextInsurance);

    // §5.20 — 선반 병합(id 기준 합집합). 사람이 모아 둔 줄은 덮어쓰지 않는다.
    if (cp.shelfBubbles) {
      for (const b of cp.shelfBubbles) {
        if (this.shelfBubbles.has(b.id)) continue;
        this.shelfBubbles.set(b.id, sanitizeShelfBubbleOnLoad(b));
      }
    }

    // §5.3 #28 — 콘티 병합(toProjectCheckpoint 저장과 짝). workId/updatedAt 이 없으면 restore 와 같은 폴백.
    if (cp.contis) {
      for (const [cid, c] of Object.entries(cp.contis)) {
        if (this.contis.has(cid)) continue;
        const restored: Conti = sanitizeContiOnLoad({
          ...c,
          workId: typeof (c as Partial<Conti>).workId === 'string' ? (c as Conti).workId : '',
          updatedAt: typeof (c as Partial<Conti>).updatedAt === 'number' ? (c as Conti).updatedAt : c.createdAt,
        });
        this.contis.set(cid, restored);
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
    if (typeof cp.externalFolderMergeDepth === 'number' && !this.externalFolderMergeDepthByProject.has(cp.project.name)) {
      this.externalFolderMergeDepthByProject.set(cp.project.name, normalizeExternalFolderMergeDepth(cp.externalFolderMergeDepth));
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
    this.rebuildExternalFolderTree();
    // §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 앱 작업 꼬리표를 명령 이력으로 되짚는다(판단이 서는 것만).
    this.backfillAppWork();
    this.backfillPreviewSessions();
    this.pruneDeadNodeRecords();

    logger.info(
      `Checkpoint merged: ${cp.project.name} (seq=${cp.seq}, ` +
      `${Object.keys(cp.graph.agents).length} agents, ` +
      `${Object.keys(cp.graph.nodes).length} nodes)`,
    );
  }

  /** v2 체크포인트에서 복원 */
  restoreFromCheckpoint(cp: ProjectCheckpoint): void {
    this.deletedCanvasMemos.clear();
    this.deletedCanvasMemos.set(cp.project.name, cp.deletedCanvasMemoIds ?? []);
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
        .filter(([k]) => !ProjectGraph.isRootKey(k))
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
    this.bashHistory = new Map(Object.entries(cp.activity.bashHistory).map(([sid, entries]) =>
      [sid, entries.slice(0, MAX_BASH_HISTORY).map(restoredBashEntry)]));
    this.commandAppKeys = null;
    this.bashHistoryViewCache = new WeakMap();
    this.runningServers = new Map(Object.entries(cp.activity.runningServers));
    this.fileEdits = new Map(Object.entries(cp.activity.fileEdits));
    // §5.23 — 없으면 빈 상태로 렌더(에러 ❌, §3.2.1-5).
    this.domainEntries = new Map(Object.entries(cp.activity.domainEntries ?? {}));

    // 파생 인덱스 재구축
    this.fileEditSeen.clear();
    for (const edits of this.fileEdits.values()) {
      for (const e of edits) this.fileEditSeen.add(e.id);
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
    this.bashEntryIndex.clear();
    for (const [sessionId, entries] of this.bashHistory) {
      for (const entry of entries) {
        const key = this.bashEntryKey(sessionId, entry.id, entry.subAgentId);
        if (!this.bashEntryIndex.has(key)) this.bashEntryIndex.set(key, entry);
      }
    }
    this.boundCommandActivity();
    this.boundCommandAppNodes();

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
      this.taskEdges = restoredTaskEdges;
      // 복원 시 executing → idle (프로세스 이미 종료)
      for (const edge of this.taskEdges.values()) {
        if (edge.status === 'executing') edge.status = 'idle';
      }
    }

    this.commentBoxes = new Map();
    if (cp.commentBoxes) {
      for (const box of cp.commentBoxes) {
        this.commentBoxes.set(box.id, { ...box });
      }
    }

    // §5.5 #17-20 ⑩ — 중단점 복원.
    this.debugBreakpoints = new Map();
    if (cp.debugBreakpoints && cp.debugBreakpoints.length > 0) {
      this.debugBreakpoints.set(cp.project.name, cp.debugBreakpoints.map((bp) => ({ ...bp })));
    }

    // §5.11 정독 게이트 — 설정 복원. 없으면 빈 상태(기본값)로 떨어진다 — 구버전 체크포인트 하위 호환.
    this.specReadingSettings = new Map();
    if (cp.specReadingSettings) {
      this.specReadingSettings.set(specSettingsKey(cp.project.path), { ...cp.specReadingSettings });
    }

    // §5.10 자동 목표 — 설정 복원. 없으면 빈 상태(= 꺼짐)로 떨어진다 — 구버전 하위 호환.
    this.autoGoalSettings = new Map();
    if (cp.autoGoalSettings) {
      this.autoGoalSettings.set(specSettingsKey(cp.project.path), { ...cp.autoGoalSettings });
    }

    // §5.3 #10-4 오케스트라 — 설정·런 복원. 없으면 빈 상태(= 꺼짐) — 구버전 하위 호환.
    //   `conducting` 으로 남은 런은 그 턴이 이미 죽었으므로 `unreported` 로 닫는다(활동바 숫자가 영영 안 줄지 않게).
    this.orchestraSettings = new Map();
    if (cp.orchestraSettings) {
      this.orchestraSettings.set(specSettingsKey(cp.project.path), normalizeOrchestraSettings(cp.orchestraSettings));
    }
    this.orchestraRuns = new Map();
    if (cp.orchestraRuns) {
      const runs = settleStaleOrchestraRuns(normalizeOrchestraRuns(cp.orchestraRuns), Date.now());
      if (runs.length > 0) this.orchestraRuns.set(specSettingsKey(cp.project.path), runs);
    }

    // §5.3 #10-5 설정 덜어내기 — 설정·기록 복원. 없으면 빈 상태(= 꺼짐) — 구버전 하위 호환.
    this.configTrimSettings = new Map();
    if (cp.configTrimSettings) {
      this.configTrimSettings.set(specSettingsKey(cp.project.path), normalizeConfigTrimSettings(cp.configTrimSettings));
    }
    this.configTrimRuns = new Map();
    if (cp.configTrimRuns) {
      const runs = normalizeConfigTrimRuns(cp.configTrimRuns);
      if (runs.length > 0) this.configTrimRuns.set(specSettingsKey(cp.project.path), runs);
    }

    // §5.9 — 캡처 버블 복원
    this.captureBubbles = new Map();
    if (cp.captureBubbles) {
      for (const bubble of cp.captureBubbles) {
        this.captureBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.13 — 내부 앱 버블 복원.
    this.appBubbles = new Map();
    if (cp.appBubbles) {
      for (const bubble of cp.appBubbles) {
        this.appBubbles.set(bubble.id, { ...bubble });
      }
    }

    // §5.14 — 플레이 버블 복원: 실행 상태는 초기화한다(프로세스는 앱과 함께 죽었다).
    this.playBubbles = new Map();
    if (cp.playBubbles) {
      for (const bubble of cp.playBubbles) {
        this.playBubbles.set(bubble.id, sanitizePlayBubbleOnLoad(bubble));
      }
    }

    // §5.15 — 스펙 보드 복원. 사람이 쓴 문장 그대로 살린다(정규화만).
    this.specDocs = new Map();
    if (cp.specDocs) {
      for (const doc of cp.specDocs) {
        this.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
      }
    }

    // §5.16 — 리뷰 복원. 사람이 쓴 반려 사유와 결정 시각을 그대로 살린다(정규화만).
    this.reviewRequests = new Map();
    if (cp.reviewRequests) {
      for (const r of cp.reviewRequests) {
        this.reviewRequests.set(r.id, sanitizeReviewRequestOnLoad(r));
      }
    }

    // §5.18 — 랩 복원. 사람이 쓴 과제와 측정된 표를 그대로 살린다(도는 잔상만 내린다).
    this.labRuns = new Map();
    if (cp.labRuns) {
      for (const r of cp.labRuns) {
        this.labRuns.set(r.id, sanitizeLabRunOnLoad(r));
      }
    }

    // §5.21 — 비용 지도 복원. 없으면 빈 원장으로 시작한다(옛 체크포인트 호환).
    this.costMapService.restore(cp.costMap);

    // §5.22 — 감사 원장 복원(경계 스위치도 함께). 없으면 빈 원장 + 기본 스위치(전부 묻는다).
    this.auditLogService.restore(cp.auditLog);

    // §5.3 #12-3 — 자물쇠 복원. 없으면 빈 목록(옛 체크포인트 호환). id 는 이 플랫폼 규칙으로 다시 짓는다.
    {
      const restored = normalizePathLocks(cp.pathLocks, HOST_PLATFORM);
      if (restored.length > 0) this.pathLocks.set(cp.project.name, restored);
      else this.pathLocks.delete(cp.project.name);
    }

    // §5.26 — 보험 원장 복원. 없으면 빈 원장으로 시작하고, 실린 미러 표시는 디스크와 다시 맞춰 본다
    // (파일이 그새 지워졌으면 `mirrored: false` 로 내린다 — 없는데 있다고 적지 않는 것이 이 기능의 약속).
    this.insuranceService.restore(cp.contextInsurance);

    // §5.20 — 선반 복원. 사람이 모아 둔 명령·프롬프트를 그대로 살린다(도는 잔상만 내린다).
    this.shelfBubbles = new Map();
    if (cp.shelfBubbles) {
      for (const b of cp.shelfBubbles) {
        this.shelfBubbles.set(b.id, sanitizeShelfBubbleOnLoad(b));
      }
    }

    // §5.3 #28 (L) — Conti 복원. 옛 체크포인트의 빠진 workId/updatedAt 은 폴백으로 채운다.
    this.contis = new VersionedMap<string, Conti>();
    if (cp.contis) {
      for (const [cid, c] of Object.entries(cp.contis)) {
        const restored: Conti = sanitizeContiOnLoad({
          ...c,
          workId: typeof (c as Partial<Conti>).workId === 'string' ? (c as Conti).workId : '',
          updatedAt: typeof (c as Partial<Conti>).updatedAt === 'number' ? (c as Conti).updatedAt : c.createdAt,
        });
        this.contis.set(cid, restored);
      }
    }
    // §5.3 #28 (L) — 진행 중 작업 트래커는 영속하지 않는다(재기동 때 비운다).
    this.activeContiWork.clear();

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
    this.compactCounts.clear();
    if (cp.compactCounts) {
      for (const [sid, c] of Object.entries(cp.compactCounts)) {
        this.compactCounts.set(sid, c);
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
    this.autoAgentSummaries.clear();
    if (cp.autoAgentSummaries) {
      for (const [id, summary] of Object.entries(cp.autoAgentSummaries)) {
        if (summary && typeof summary === 'object') {
          this.autoAgentSummaries.set(id, summary);
        }
      }
    }

    // §5.3 #10-3 — 검증 런은 "무엇을 근거로 완료라 했나"라 세션을 넘어 남긴다(§3.2.1 영속 5지점 ④).
    this.autoAgentRuns.clear();
    if (cp.autoAgentRuns) {
      for (const [id, runs] of Object.entries(cp.autoAgentRuns)) {
        if (Array.isArray(runs)) {
          this.autoAgentRuns.set(id, runs.filter((r) => r && typeof r === 'object'));
        }
      }
    }

    this.agentReports.clear();
    if (cp.agentReports) {
      for (const [agentId, reports] of Object.entries(cp.agentReports)) {
        if (Array.isArray(reports) && reports.length > 0) {
          this.agentReports.set(agentId, [...reports]);
        }
      }
    }

    // §5.4 #36 (H) ①-2 — 마지막으로 걷힌 연결 복원. 디스크에서 온 값이라 정화하고, 사라진 에이전트의 것은 버린다
    //   (다시 볼 주인이 없다). 없으면 빈 맵 — 구버전 체크포인트 하위 호환(§3.2.1-5).
    this.agentLinkRecords = sanitizeAgentLinkRecords(cp.agentLinkRecords);
    for (const agentId of [...this.agentLinkRecords.keys()]) {
      if (!liveAgentBubbleIds.has(agentId)) this.agentLinkRecords.delete(agentId);
    }

// §5.5 #17-36 — 메인 탭 스티키 메모 복원. 디스크에서 온 값이라 정화해서 넣는다
    //   (옛 포맷·손상 값이 그대로 화면 좌표로 나가지 않게).
    this.canvasMemos.clear();
    this.agentMemos.clear();
    if (cp.canvasMemos) {
      for (const [project, memos] of Object.entries(cp.canvasMemos)) {
        if (!this.canvasMemos.has(project)) this.canvasMemos.set(project, sanitizeSessionMemos(memos).filter((m) => m.canvas));
      }
    }
    if (cp.agentMemos) {
      for (const [agentId, memos] of Object.entries(cp.agentMemos)) {
        const clean = sanitizeSessionMemos(memos);
        if (clean.length > 0) this.agentMemos.set(agentId, clean);
      }
    }

    this.agentQuestions.clear();
    if (cp.agentQuestions) {
      for (const [agentId, qs] of Object.entries(cp.agentQuestions)) {
        if (Array.isArray(qs) && qs.length > 0) {
          this.agentQuestions.set(agentId, [...qs]);
        }
      }
    }

    this.agentReviews.clear();
    if (cp.agentReviews) {
      for (const [agentId, reviews] of Object.entries(cp.agentReviews)) {
        if (Array.isArray(reviews) && reviews.length > 0) {
          this.agentReviews.set(agentId, [...reviews]);
        }
      }
    }

    this.agentLists.clear();
    if (cp.agentLists) {
      for (const [agentId, lists] of Object.entries(cp.agentLists)) {
        if (Array.isArray(lists) && lists.length > 0) {
          this.agentLists.set(agentId, [...lists]);
        }
      }
    }

    this.agentFeedbacks.clear();
    if (cp.agentFeedbacks) {
      for (const [agentId, fbs] of Object.entries(cp.agentFeedbacks)) {
        if (Array.isArray(fbs) && fbs.length > 0) {
          this.agentFeedbacks.set(agentId, [...fbs]);
        }
      }
    }

    // §5.5 #17-11 — 죽는 동안의 회차는 못 이어받는다: 루프는 `running` → `waiting`, 검증(§5.5 #17-35)은 `queued`/`running` → `stopped`,
    // 둘 다 `pendingCommandId` 를 비운다 — 안 비우면 죽은 명령 id 를 영원히 기다려 멈춘다.
    this.verificationRuns.clear();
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
        if (restored.length > 0) this.verificationRuns.set(subId, restored);
      }
    }

    // §5.5 #17-35 ⑨ — 시연 복원. 실행 이력과 달리 **상태가 없다**(사람이 만들어 둔 절차라
    //   서버가 죽는 동안 무엇도 진행되지 않았다) — 그래서 강등 규칙 없이 그대로 되살린다.
    this.verificationDemos.clear();
    if (cp.verificationDemos) {
      for (const [subId, list] of Object.entries(cp.verificationDemos)) {
        if (!Array.isArray(list) || list.length === 0) continue;
        const restored = list
          .filter((d) => d && typeof d === 'object')
          .map(normalizeVerificationDemo)
          .slice(0, VERIFICATION_DEMO_MAX_PER_SESSION);
        if (restored.length > 0) this.verificationDemos.set(subId, restored);
      }
    }

    this.sessionLoops.clear();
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
        this.sessionLoops.set(subId, restored);
      }
    }

    // §5.5 #17-17 — 세션 목표는 되돌릴 회차가 없어 그대로 이어받는다(빠진 필드는 정규화). ⑪(h) 시각 종류 카드는 없으면 씨앗만 심는다.
    this.visualKinds.clear();
    if (cp.visualKinds) {
      for (const [key, card] of Object.entries(cp.visualKinds)) {
        if (!card || typeof card !== 'object') continue;
        this.visualKinds.set(key, card);
      }
    }
    // §5.5 #17-17 ⑫(b) — 팔레트 고정 복원. 없으면 빈 집합(구버전 체크포인트 하위호환).
    this.pinnedGoalActions.clear();
    if (Array.isArray(cp.pinnedGoalActions)) {
      for (const id of cp.pinnedGoalActions) {
        if (typeof id === 'string' && id.trim()) this.pinnedGoalActions.add(id.trim());
      }
    }
    this.goalActionsMemo = null;
    this.ensureVisualKindSeeds();
    this.sessionGoals.clear();
    if (cp.sessionGoals) {
      for (const [subId, goal] of Object.entries(cp.sessionGoals)) {
        if (!goal || typeof goal !== 'object') continue;
        this.sessionGoals.set(subId, normalizeSessionGoal(goal));
      }
    }

    // §5.5 #17-28 — 주입원 오버라이드 복원. 되돌릴 진행 상태가 없어 목표와 같이 그대로 이어받는다.
    //   이 프로젝트의 몫만 담긴 체크포인트라 다른 프로젝트의 키를 지우면 안 된다 → clear ❌, 병합 ○.
    this.restoreContextOverrides(cp.contextOverrides);

    // 루트 캔버스 바운딩 박스 복원 (이 프로젝트 한정)
    if (cp.layoutBoundsHalfWidth != null && cp.layoutBoundsHalfHeight != null) {
      this.layoutBoundsByProject.set(cp.project.name, {
        hw: cp.layoutBoundsHalfWidth,
        hh: cp.layoutBoundsHalfHeight,
      });
    }
    // §2.1 #5 — 외부 폴더 통합 깊이(이 프로젝트 한정). 아래 외부 트리 재구성보다 먼저 와야 한다.
    if (typeof cp.externalFolderMergeDepth === 'number') {
      this.externalFolderMergeDepthByProject.set(cp.project.name, normalizeExternalFolderMergeDepth(cp.externalFolderMergeDepth));
    } else {
      this.externalFolderMergeDepthByProject.delete(cp.project.name);
    }

    // dismissedIframes 복원
    if (cp.dismissedIframes) {
      this.dismissedIframes = new Map(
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
    if (this.nodes.has(ProjectGraph.LEGACY_ROOT_KEY)) {
      const legacyNode = this.nodes.get(ProjectGraph.LEGACY_ROOT_KEY)!;
      const newKey = ProjectGraph.rootKeyFor(cp.project.name);
      this.nodes.delete(ProjectGraph.LEGACY_ROOT_KEY);
      this.topLevelPaths.delete(ProjectGraph.LEGACY_ROOT_KEY);
      this.nodes.set(newKey, { ...legacyNode, path: newKey, id: `root-${hashString(newKey)}` });
      this.topLevelPaths.add(newKey);
      // 레거시 root 위성 제거 (root에는 위성 없음)
      this.satelliteMap.delete(ProjectGraph.LEGACY_ROOT_KEY);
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
    this.rebuildExternalFolderTree();
    // §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 앱 작업 꼬리표를 명령 이력으로 되짚는다(판단이 서는 것만).
    this.backfillAppWork();
    this.backfillPreviewSessions();
    this.pruneDeadNodeRecords();

    logger.info(`Checkpoint restored: ${cp.project.name} (seq=${cp.seq}, ${this.agents.size} agents, ${this.nodes.size} nodes)`);
  }

  /** 모든 idle 상태 에이전트의 파일/폴더 엣지를 삭제. 기동 시 1회 청소용.
   *  runtime 에서는 markAgentIdle 이 담당 — 이 메서드는 과거 체크포인트 보정 전용.
   *  반환값: 삭제된 엣지 수 (main+inner 합계). */
  sweepIdleAgentFileFolderEdges(): number {
    const mainBefore = this.mainEdges.getAll().length;
    const innerBefore = this.innerEdges.getAll().length;
    const ids = this.collectFileFolderBubbleIds();
    for (const agent of this.agents.values()) {
      if (agent.bubbleType !== 'agent') continue;
      // §5.4 #36 (H) ①-2 — 연결을 붙든 에이전트(고정·다시 보기)의 선은 청소 대상이 아니다. 복원은 모든 에이전트를
      //   idle 로 내리므로, 여기서 걷으면 고정한 연결이 껐다 켤 때마다 선을 잃고 5분 뒤 버블까지 빠진다.
      if (agent.linksPinned === true || agent.linksReplay === true) continue;
      if (agent.status === 'idle') this.removeAgentFileFolderEdges(agent.id, ids);
    }
    const mainAfter = this.mainEdges.getAll().length;
    const innerAfter = this.innerEdges.getAll().length;
    return (mainBefore - mainAfter) + (innerBefore - innerAfter);
  }

  /** 전체 서버 목록 (flat, refresh/stop/restart용) */
  getRunningServers(): ServerEntry[] {
    const all: ServerEntry[] = [];
    for (const entries of this.runningServers.values()) {
      all.push(...entries);
    }
    return all;
  }

  /** §7.11 — /api/restart-server 가 원래 명령의 cwd 로 다시 띄울 때 쓴다. */
  findServerOwnerSession(serverId: string): { sessionId: string; cwd: string | undefined } | null {
    for (const [sessionId, entries] of this.runningServers) {
      if (entries.some((e) => e.id === serverId)) {
        return { sessionId, cwd: this.sessionCwds.get(sessionId) };
      }
    }
    return null;
  }

  /**
   * §7.11 — /api/restart-server 가 다시 띄운 직후 부른다. 우리가 띄운 detached 자식은 JSONL 에 active 셸로 안 남아
   * owning-shell 검사가 영영 false 다 — shellId 를 비워 port-only 판정으로 넘긴다.
   * @returns 바뀐 위성이 있으면 true
   */
  noteIframeRespawnedByServerId(serverId: string): boolean {
    let port: number | undefined;
    let shellId: string | undefined;
    for (const entries of this.runningServers.values()) {
      const hit = entries.find((s) => s.id === serverId);
      if (hit) { port = hit.port; shellId = hit.shellId; break; }
    }
    if (port == null && !shellId) return false;

    let changed = false;
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      for (const sat of agent.persistSatellites) {
        if (sat.bubbleType !== 'iframe') continue;
        const match = (shellId && sat.shellId === shellId)
          || (port != null && sat.url?.includes(`:${port}`));
        if (!match) continue;
        // shellId 분리 — owning-shell 검사 우회
        if (sat.shellId !== undefined) {
          sat.shellId = undefined;
          changed = true;
        }
        // grace 시계 클리어 — 부활 직후 즉시 grace 제거되지 않게
        if (sat.iframeDeadAt !== undefined) {
          sat.iframeDeadAt = undefined;
          changed = true;
        }
        // §3.5 — shellId 를 비우면 owning shell 이라는 증거도 함께 사라진다. 우리가 방금 띄웠다는
        //   기록을 대신 세운다(상대경로 명령 `node serve.js` 는 명령줄만으로 `unknown` 이라, 이게 없으면
        //   다른 탭이 열려 있을 때 격리 sweep 이 우리 서버를 걷는다). 묶어 둔 pid 는 죽였으니 푼다.
        this.noteIframeLaunchClaim(sat.path);
        this.iframeBoundPids.delete(sat.path);
      }
    }
    return changed;
  }

  /**
   * §7.11 — /api/stop-server 가 killByPort 직후 부른다(5초 스윕을 기다리지 않고 바로 idle 로).
   * @returns 바뀐 위성이 있으면 true
   */
  markIframeStoppedByServerId(serverId: string): boolean {
    // ServerEntry 에서 shellId 또는 port 를 먼저 확인
    let shellId: string | undefined;
    let port: number | undefined;
    for (const entries of this.runningServers.values()) {
      const hit = entries.find((s) => s.id === serverId);
      if (hit) { shellId = hit.shellId; port = hit.port; break; }
    }
    if (!shellId && port == null) return false;

    let changed = false;
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      for (const sat of agent.persistSatellites) {
        if (sat.bubbleType !== 'iframe') continue;
        const match = (shellId && sat.shellId === shellId)
          || (port != null && sat.url?.includes(`:${port}`));
        if (match && sat.iframeAlive !== false) {
          sat.iframeAlive = false;
          changed = true;
        }
      }
    }
    return changed;
  }


  /**
   * 같은 서버의 ServerEntry 중복을 합친다(등록 경로마다 백필 시점이 어긋나 둘이 생긴다).
   * 매칭: shellId → outputFile → command(포트 충돌 없을 때). 더 풍부한 값을 남긴다.
   */
  dedupRunningServers(): boolean {
    let changed = false;
    for (const [sid, entries] of this.runningServers) {
      if (entries.length <= 1) continue;
      const out: ServerEntry[] = [];

      const tryMerge = (target: ServerEntry, src: ServerEntry): void => {
        if (!target.shellId && src.shellId) target.shellId = src.shellId;
        if (!target.outputFile && src.outputFile) target.outputFile = src.outputFile;
        if (target.port == null && src.port != null) target.port = src.port;
        if (src.alive) target.alive = true;
        if (src.startedAt < target.startedAt) target.startedAt = src.startedAt;
      };

      // §7.11 — 같은 포트끼리만 합친다(entry 는 포트 단위). 포트 미상(null)은 흡수한다.
      const portCompat = (a: ServerEntry, b: ServerEntry): boolean =>
        a.port == null || b.port == null || a.port === b.port;

      for (const e of entries) {
        // 1) shellId 동일 + 포트 호환
        let matched = e.shellId
          ? out.find((x) => x.shellId === e.shellId && portCompat(x, e))
          : undefined;
        // 2) outputFile 동일 + 포트 호환
        if (!matched && e.outputFile) {
          matched = out.find((x) => x.outputFile === e.outputFile && portCompat(x, e));
        }
        // 3) command 동일 + 포트 호환
        if (!matched) {
          matched = out.find((x) => x.command === e.command && portCompat(x, e));
        }

        if (matched) { tryMerge(matched, e); changed = true; }
        else out.push(e);
      }

      if (out.length !== entries.length) {
        logger.info(`dedupRunningServers: session=${sid.slice(0, 8)} ${entries.length} → ${out.length}`);
        this.runningServers.set(sid, out);
      }
    }
    return changed;
  }

  /** session_id → bash bubble ID 변환 */
  private bashBubbleId(sessionId: string): string {
    return `special-${hashString(`__special__bash__${sessionId}`)}`;
  }

  /** 에이전트별 bash history → bash bubble ID 기준 Record */
  /** §9 — bash 히스토리 사본 메모(파일 편집과 같다: 앞에 추가 + 뒤 자르기만). */
  private bashHistoryViewCache = new WeakMap<
    BashEntry[],
    { len: number; head: BashEntry | undefined; out: BashEntry[] }
  >();

  private buildBashHistoryRecord(): Record<string, BashEntry[]> {
    const result: Record<string, BashEntry[]> = {};
    for (const [sessionId, entries] of this.bashHistory) {
      const bubbleId = this.bashBubbleId(sessionId);
      const memo = this.bashHistoryViewCache.get(entries);
      if (memo !== undefined && memo.len === entries.length && memo.head === entries[0]) {
        result[bubbleId] = memo.out;
        continue;
      }
      const out = [...entries];
      this.bashHistoryViewCache.set(entries, { len: entries.length, head: entries[0], out });
      result[bubbleId] = out;
    }
    return result;
  }

  /** 에이전트별 running servers → bash bubble ID 기준 Record */
  private buildRunningServersRecord(): Record<string, ServerEntry[]> {
    const result: Record<string, ServerEntry[]> = {};
    for (const [sessionId, entries] of this.runningServers) {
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
          this.captureAgentLinks(agent.id);
          if (purgeNodes) purged = this.removeAgentRefsPurging(agent.id, activeIds);
          else this.removeAgentRefs(agent.id, activeIds, { wasActive });
        }
        this.mainEdges.removeAgentRefs(agent.id, activeIds);
        this.innerEdges.removeAgentRefs(agent.id, activeIds);
        if (!holds) this.removeAgentFileFolderEdges(agent.id);
      }
    }
    return purged;
  }

  /**
   * §5.4 #36 (H) ①-2 — 걷기 직전에 연결을 한 벌 적는다([이전 연결 다시 보기]). 다시 세우기가 훅 라우팅이라 그 입력(경로·호스트·앱)과 라우팅이 모르는 칸(횟수·자리·표식·상한)만 적는다.
   * 하나도 없으면 옛 기록을 둔다 — 걷힌 뒤의 헛클릭이 빈 것으로 덮으면 다시 볼 길이 사라진다.
   */
  private captureAgentLinks(agentId: string): void {
    let parentsOf: Map<string, string[]> | null = null;
    let touchedAt: Map<string, number> | null = null;
    const entries: AgentLinkEntry[] = [];
    for (const [key, refs] of this.nodeAgentRefs) {
      if (!refs.has(agentId)) continue;
      const node = this.nodes.get(key);
      if (!node || !followsActivityBubbleLifecycle(node)) continue;
      const entry: AgentLinkEntry = { key, bubbleType: node.bubbleType };
      if (node.commandApp) {
        const project = this.nodeProjectNames.get(key);
        if (!project) continue;
        entry.commandApp = node.commandApp;
        entry.project = project;
      } else if (node.bubbleType === 'domain') {
        entry.target = node.path; // 도메인 노드의 path 는 호스트다(`ensureDomainNode`).
        const web = this.domainEntries.get(key);
        if (web && web.length > 0) entry.webEntries = web.map((w) => ({ ...w }));
      } else {
        const ext = this.externalKeyParts(key);
        const abs = ext ? ext.abs : this.resolveAbsolutePath(key);
        if (!abs) continue;
        entry.target = normalize(abs);
        if (ext && node.bubbleType === 'file') {
          // Grep/Glob 결과는 훑은 폴더에 붙는다(§2.1) — 그 모양을 다시 세우려고 적는다.
          parentsOf ??= this.childParentIndex();
          const natural = this.naturalExternalFolder(entry.target);
          const parents = (parentsOf.get(key) ?? [])
            .map((p) => this.externalKeyParts(p)?.abs)
            .filter((p): p is string => typeof p === 'string');
          const others = parents.filter((p) => p !== natural);
          if (others.length > 0) {
            entry.folders = others;
            if (!parents.includes(natural)) entry.folderOnly = true;
          }
        }
      }
      if (node.lastTool) entry.lastTool = node.lastTool;
      // 순서의 근거는 노드의 `lastActivity` 가 아니라 **선의 시각**이다 — 완료 강등이 그 에이전트의 버블을 모두 같은
      // 시각으로 다시 찍어(§2.4 TTL 시계) 누가 마지막이었는지가 지워지지만, 선은 만질 때마다만 시각을 받는다.
      touchedAt ??= this.edgeTouchTimes();
      const at = touchedAt.get(node.id) ?? node.lastActivity;
      if (at !== undefined) entry.lastActivity = at;
      entry.activity = node.activity;
      if (node.readCount !== undefined) entry.readCount = node.readCount;
      if (node.writeCount !== undefined) entry.writeCount = node.writeCount;
      if (node.position) entry.position = { ...node.position };
      if (node.appWork) entry.appWork = { ...node.appWork };
      if (node.maxSatellites !== undefined) entry.maxSatellites = node.maxSatellites;
      if (node.bundleMaxSatellites) entry.bundleMaxSatellites = { ...node.bundleMaxSatellites };
      if (node.maxWebEntries !== undefined) entry.maxWebEntries = node.maxWebEntries;
      entries.push(entry);
    }
    if (entries.length === 0) return;
    this.agentLinkRecords.set(agentId, { at: Date.now(), entries: capAgentLinkEntries(entries) });
  }

  /** 버블 id → 닿은 활동 선(메인·내부) 중 가장 늦은 시각(파일이면 마지막으로 만진 때). */
  private edgeTouchTimes(): Map<string, number> {
    const out = new Map<string, number>();
    for (const edge of [...this.mainEdges.getAll(), ...this.innerEdges.getAll()]) {
      for (const id of [edge.source, edge.target]) {
        const prev = out.get(id);
        if (prev === undefined || edge.timestamp > prev) out.set(id, edge.timestamp);
      }
    }
    return out;
  }

  /** 자식 키 → 부모 키들(`childrenMap` 의 역). 연결을 적을 때 한 번 짓는다 — 외부 파일이 어느 폴더에 붙어 있었나. */
  private childParentIndex(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [parent, children] of this.childrenMap) {
      for (const child of children) {
        const list = out.get(child);
        if (list) list.push(parent);
        else out.set(child, [parent]);
      }
    }
    return out;
  }

  /** 외부 파일이 낱개로 흘렀을 때 붙는 폴더 — `processExternalFile` 과 같은 규칙(직속 부모 → 휘발 자리 접기). */
  private naturalExternalFolder(normAbs: string): string {
    const raw = this.externalParentFolder(normAbs);
    const folded = volatileFoldTarget(raw);
    return folded ? folded.abs : raw;
  }

  /**
   * §5.4 #36 (H) ①-2 — 연결 고정/풀기. 풀 때 실행 중이 아니면 확인 dismiss 처럼 바로 걷되 에이전트 상태는 건드리지 않는다.
   * 고정돼 있지 않던 것을 푸는 요청은 걷지 않는다(늦게 온 중복 요청이 버블을 지우지 않게).
   */
  setAgentLinksPinned(
    nodeId: string,
    pinned: boolean,
  ): { ok: true; linksPinned: boolean; purged: string[] } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.trashed === true) return { ok: false, reason: 'not-eligible' };
    this.bumpMutationVersion();
    if (pinned) {
      agent.linksPinned = true;
      return { ok: true, linksPinned: true, purged: [] };
    }
    const wasPinned = agent.linksPinned === true;
    delete agent.linksPinned;
    if (!wasPinned || agent.status === 'active') return { ok: true, linksPinned: false, purged: [] };
    delete agent.linksReplay;
    const activeIds = this.getActiveAgentIds(agent.id);
    this.captureAgentLinks(agent.id);
    const purged = this.removeAgentRefsPurging(agent.id, activeIds);
    this.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.innerEdges.removeAgentRefs(agent.id, activeIds);
    this.removeAgentFileFolderEdges(agent.id);
    return { ok: true, linksPinned: false, purged };
  }

  /**
   * §5.4 #36 (H) ①-2 — [이전 연결 다시 보기]: 걷힌 연결을 훅과 같은 라우팅으로 다시 세운다. 새로 선 버블만 기록의 횟수·자리·표식을 받는다(다시 흘리는 것은 활동이 아니다).
   * 끝은 idle · 선 비활성. 에이전트를 완료로 꾸미지 않는다 — 완료음·알림이 거짓으로 울린다. `linksReplay` 가 다음 확인 클릭까지 붙든다.
   */
  replayAgentLinks(
    nodeId: string,
  ): { ok: true; restored: number } | { ok: false; reason: 'not-found' | 'not-eligible' | 'running' | 'empty' } {
    let agent: BubbleData | undefined;
    let sessionId: string | undefined;
    for (const [sid, a] of this.agents) {
      if (a.id === nodeId) { agent = a; sessionId = sid; break; }
    }
    if (!agent || sessionId === undefined) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.trashed === true) return { ok: false, reason: 'not-eligible' };
    if (agent.status === 'active') return { ok: false, reason: 'running' };
    const record = this.agentLinkRecords.get(agent.id);
    if (!record || record.entries.length === 0) return { ok: false, reason: 'empty' };
    this.bumpMutationVersion();

    const kept = new Map<string, Pick<BubbleData, 'activity' | 'readCount' | 'writeCount' | 'lastTool'>>();
    for (const e of record.entries) {
      const n = this.nodes.get(e.key);
      if (n) kept.set(e.key, { activity: n.activity, readCount: n.readCount, writeCount: n.writeCount, lastTool: n.lastTool });
    }
    const sessionCwd = this.sessionCwds.get(sessionId);
    for (const op of planLinkReplay(record.entries)) this.replayLinkOp(agent, sessionId, sessionCwd, op);

    const activeIds = this.getActiveAgentIds(agent.id);
    this.removeAgentRefs(agent.id, activeIds);
    this.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.innerEdges.removeAgentRefs(agent.id, activeIds);

    let restored = 0;
    for (const e of record.entries) {
      const n = this.nodes.get(e.key);
      if (!n) continue;
      restored += 1;
      const prev = kept.get(e.key);
      if (prev) {
        n.activity = prev.activity;
        if (prev.readCount === undefined) delete n.readCount; else n.readCount = prev.readCount;
        if (prev.writeCount === undefined) delete n.writeCount; else n.writeCount = prev.writeCount;
        if (prev.lastTool === undefined) delete n.lastTool; else n.lastTool = prev.lastTool;
        continue;
      }
      if (e.activity !== undefined) n.activity = e.activity;
      if (e.readCount !== undefined) n.readCount = e.readCount;
      if (e.writeCount !== undefined) n.writeCount = e.writeCount;
      if (e.lastTool !== undefined) n.lastTool = e.lastTool;
      if (e.position && !n.position) n.position = { ...e.position };
      if (e.appWork && !n.appWork) n.appWork = { ...e.appWork };
      if (e.maxSatellites !== undefined && n.maxSatellites === undefined) n.maxSatellites = e.maxSatellites;
      if (e.bundleMaxSatellites && !n.bundleMaxSatellites) n.bundleMaxSatellites = { ...e.bundleMaxSatellites };
      if (e.maxWebEntries !== undefined && n.maxWebEntries === undefined) n.maxWebEntries = e.maxWebEntries;
    }
    if (restored > 0) agent.linksReplay = true;
    return { ok: true, restored };
  }

  /** 다시 세우기 한 걸음 — 걸음마다 그 종류의 기존 등록 함수를 탄다. 한 걸음이 실패해도 나머지는 선다. */
  private replayLinkOp(agent: BubbleData, sessionId: string, sessionCwd: string | undefined, op: LinkReplayOp): void {
    try {
      if (op.kind === 'file' || op.kind === 'dir') {
        const payload: HookEventPayload = {
          session_id: sessionId,
          hook_event_name: 'PostToolUse',
          tool_name: op.tool,
          tool_input: {},
          ...(sessionCwd ? { cwd: sessionCwd } : {}),
          ...(op.kind === 'dir' && op.files ? { tool_response: { filenames: [...op.files] } } : {}),
        };
        // 워크트리 이주는 태우지 않는다 — 지난 연결을 다시 보는 것은 "그 워크트리로 옮겨 앉았다"는 신호가 아니다.
        this.routeToolFilePath(agent, payload, op.target, op.tool, {
          isDirectory: op.kind === 'dir',
          allowWorktreeMigration: false,
        });
        return;
      }
      if (op.kind === 'domain') {
        this.attachDomainNode(agent, op.key, op.host, op.tool, sessionCwd);
        // 버블과 함께 사라진 웹 이력을 되돌린다 — 이미 있으면(버블이 남아 있었다) 그쪽이 권위다.
        if (op.webEntries && !this.domainEntries.has(op.key)) {
          const list = op.webEntries.map((w) => ({ ...w }));
          this.domainEntries.set(op.key, list);
          this.trimWebEntries(op.key, list);
        }
        return;
      }
      this.upsertCommandAppNode(agent, op.key, op.target, op.project, op.tool, () => false);
    } catch (err) {
      logger.debug(`replayLinkOp failed (${op.kind})`, err);
    }
  }

  /** 공통 활동 버블 ID 집합 — 파일·폴더·도메인·명령 앱은 같은 엣지 정리 규칙을 따른다. */
  private collectFileFolderBubbleIds(): Set<string> {
    const ids = new Set<string>();
    for (const n of this.nodes.values()) {
      if (followsActivityBubbleLifecycle(n)) {
        ids.add(n.id);
      }
    }
    return ids;
  }

  /** 에이전트와 공통 활동 버블 사이의 엣지를 메인/이너 양쪽에서 삭제. */
  private removeAgentFileFolderEdges(agentBubbleId: string, fileFolderIds?: Set<string>): void {
    const ids = fileFolderIds ?? this.collectFileFolderBubbleIds();
    const pred = (edge: ActivityEdge): boolean => {
      if (edge.source === agentBubbleId) return ids.has(edge.target);
      if (edge.target === agentBubbleId) return ids.has(edge.source);
      return false;
    };
    this.mainEdges.removeByPredicate(pred);
    this.innerEdges.removeByPredicate(pred);
  }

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
    for (const loop of this.sessionLoops.values()) {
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

  /** §4 — PostToolUse `duration_ms`, 에이전트별 최근 5건. */
  recordToolDuration(sessionId: string, tool: string, durationMs: number): void {
    this.bumpMutationVersion();
    if (!this.agents.has(sessionId)) return;
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const arr = this.recentToolDurations.get(sessionId) ?? [];
    arr.unshift({ ts: Date.now(), tool, durationMs });
    if (arr.length > 5) arr.length = 5;
    this.recentToolDurations.set(sessionId, arr);
    // §3.2.4 F축 — 세션당 5건 캡은 있었으나 세션 키가 무제한이었다. 소요시간 표시용이라 안전.
    capMapSize(this.recentToolDurations, SESSION_KEYED_MAP_MAX);
  }

  /** §4 — PreCompact 카운터(영속 대상). */
  recordCompact(sessionId: string): void {
    this.bumpMutationVersion();
    if (!this.agents.has(sessionId)) return;
    const prev = this.compactCounts.get(sessionId);
    this.compactCounts.set(sessionId, {
      count: (prev?.count ?? 0) + 1,
      lastAt: Date.now(),
    });
  }

  // ─── §5.26 — 컨텍스트 보험 ───

  /** §5.26 (B) — 이 세션의 팀원 이름(합집합, 지우지 않는다). 훅 판본마다 자리가 달라 호출부가 넓게 긁는다(§3.6-1) — 압축이 지우고 늦게 알아채는 축이라 넉넉히 담는다. */
  noteTeammates(sessionId: string, names: readonly string[]): void {
    if (!sessionId || names.length === 0) return;
    let set = this.teammatesBySession.get(sessionId);
    if (!set) { set = new Set(); this.teammatesBySession.set(sessionId, set); }
    for (const raw of names) {
      const name = String(raw ?? '').trim();
      if (!name || name.length > 120) continue;
      if (set.size >= INSURANCE_WORKING_SET_MAX) break;
      set.add(name);
    }
    // §3.2.4 G축 — 세션 키는 무제한으로 자라면 안 된다(다른 세션 키 맵과 같은 상한).
    capMapSize(this.teammatesBySession, SESSION_KEYED_MAP_MAX);
  }

  /** §5.26 (B) — 압축 직전 작업셋. 이미 그래프에 있는 것만 담는다 — 훅이 기다리는 자리라 디스크를 훑으면 압축이 늦어진다. 그래프가 모르는 축은 호출부가 `extra` 로 준다. */
  buildCompactWorkingSet(
    sessionId: string,
    extra?: Partial<CompactWorkingSet> & { subAgentId?: string },
  ): CompactWorkingSet {
    const ws = emptyWorkingSet();
    const agent = this.agents.get(sessionId);
    const agentId = agent?.id;

    if (agentId) {
      // 이 에이전트가 붙잡고 있는 파일 노드 — 최근에 움직인 것부터.
      const touched: { key: string; at: number }[] = [];
      for (const [key, refs] of this.nodeAgentRefs) {
        if (!refs.has(agentId)) continue;
        const node = this.nodes.get(key);
        if (!node || node.bubbleType !== 'file') continue;
        touched.push({ key, at: node.lastActivity ?? 0 });
      }
      touched.sort((a, b) => b.at - a.at);
      for (const t of touched) {
        if (ws.openFiles.length >= INSURANCE_WORKING_SET_MAX) break;
        ws.openFiles.push(this.resolveAbsolutePath(t.key) ?? t.key);
      }

      // ⚠ `FileEdit` 에는 agentId 가 없다. 그래서 "이 세션이 고친 파일"은 위 참조 집합과 편집
      //   이력의 **교집합**으로만 짚을 수 있다 — 그 이상은 그래프가 모르고, 모르는 것을 지어내지
      //   않는다(§5.26 (D) 의 `notCarried` 명명 규율과 같은 이유).
      const edited: { key: string; at: number }[] = [];
      for (const t of touched) {
        const list = this.fileEdits.get(t.key);
        if (!list || list.length === 0) continue;
        edited.push({ key: t.key, at: list[0]?.timestamp ?? t.at }); // 리스트는 최신순(unshift)
      }
      edited.sort((a, b) => b.at - a.at);
      for (const e of edited) {
        if (ws.recentEdits.length >= INSURANCE_WORKING_SET_MAX) break;
        ws.recentEdits.push(this.resolveAbsolutePath(e.key) ?? e.key);
      }
    }

    // 목표는 세션 탭(subAgentId) 축이다. 탭을 모르면 이 에이전트의 목표 중 가장 최근 것으로
    // 물러선다 — 압축은 목표 문장도 지우므로 "하나도 안 적는" 것보다 낫다.
    const goal = this.pickSessionGoal(agentId, extra?.subAgentId);
    if (goal?.text) ws.goal = goal.text;
    if (goal?.steps?.length) {
      ws.goalSteps = goal.steps
        .filter((s) => s.status !== 'done')
        .slice(0, INSURANCE_WORKING_SET_MAX)
        .map((s) => s.text);
    }

    ws.queuedCommands = this.commandQueuesRef.get(sessionId)?.length ?? 0;
    ws.teammates = [...(this.teammatesBySession.get(sessionId) ?? [])];
    if (agent?.lastTool) ws.lastTool = agent.lastTool;

    // 호출부가 아는 축을 얹는다(그래프가 모르는 것만 — 위에서 채운 값을 덮지 않는다).
    if (extra?.runningTasks?.length) ws.runningTasks = [...extra.runningTasks].slice(0, INSURANCE_WORKING_SET_MAX);
    if (extra?.teammates?.length) {
      const merged = new Set([...ws.teammates, ...extra.teammates]);
      ws.teammates = [...merged].slice(0, INSURANCE_WORKING_SET_MAX);
    }
    if (extra?.lastTool) ws.lastTool = extra.lastTool;
    if (extra?.lastAssistantTail) ws.lastAssistantTail = extra.lastAssistantTail.slice(-INSURANCE_TAIL_MAX_CHARS);
    if (extra?.goal && !ws.goal) ws.goal = extra.goal;
    if (extra?.goalSteps?.length && ws.goalSteps.length === 0) {
      ws.goalSteps = [...extra.goalSteps].slice(0, INSURANCE_WORKING_SET_MAX);
    }

    return capWorkingSet(ws);
  }

  /** 이 세션(탭)의 목표 — 탭을 알면 그것, 모르면 이 에이전트의 가장 최근 활성 목표. */
  private pickSessionGoal(agentId: string | undefined, subAgentId?: string): SessionGoal | undefined {
    if (subAgentId) {
      const direct = this.sessionGoals.get(subAgentId);
      if (direct) return direct;
    }
    if (!agentId) return undefined;
    let best: SessionGoal | undefined;
    let bestAt = -1;
    for (const g of this.sessionGoals.values()) {
      if (g.agentId !== agentId || g.status !== 'active') continue;
      const at = g.history[g.history.length - 1]?.at ?? 0;
      if (at >= bestAt) { bestAt = at; best = g; }
    }
    return best;
  }

  /** 세션 → 프로젝트 이름. 감사 원장과 **같은 순서**로 짚는다(두 벌이 되면 한쪽만 어긋난다). */
  private projectNameForSession(sessionId: string, cwdHint?: string): string | null {
    const agent = this.agents.get(sessionId);
    const byAgent = agent ? this.getAgentProjectName(agent.id) : null;
    if (byAgent) return byAgent;
    const cwd = cwdHint ?? this.sessionCwds.get(sessionId) ?? '';
    return this.projects.get(normalize(cwd))?.name ?? null;
  }

  /** §5.26 (F) — 감시 한 줄의 프로젝트 원장. `sessionCwds`·`agents` 는 훅 세션 키라 세션 탭의 CLI UUID 로는 안 풀린다 — 소유 버블(`agentId`)로 되짚지 않으면 세션 탭 판정이 버려진다. */
  private projectNameForWatch(w: CompactWatchState): string | null {
    const bySession = this.projectNameForSession(w.sessionId);
    if (bySession) return bySession;
    return w.agentId ? this.getAgentProjectName(w.agentId) : null;
  }

  /**
   * §5.26 (B) 1단계 — `PreCompact` 를 원장에 앉힌다. 훅을 붙잡지 않게 디스크는 `statSync`·앞부분 해시뿐, 미러 복사는 응답 뒤 `mirrorCompactMarker()` 로.
   * `sessionId` = 그래프 키(훅 세션 키), `claudeSessionId` = 마커 신원(CLI UUID) — 우리가 띄운 세션은 둘이 다르다(§5.26 (E)).
   */
  recordCompactMarker(input: {
    sessionId: string;
    /** 소유자 태그 재작성 전의 CLI 세션 id. 버블 키로 세우면 형제 탭이 한 마커를 나눠 갖는다. */
    claudeSessionId?: string;
    transcriptPath?: string;
    trigger?: string;
    /** §7.23 `[지금 사본 뜨기]` — 압축이 아닌 손 사본. */
    snapshot?: boolean;
    subAgentId?: string;
    cwd?: string;
    model?: string;
    runningTasks?: string[];
    teammates?: string[];
    lastAssistantTail?: string;
  }): CompactMarker | null {
    try {
      const projectName = this.projectNameForSession(input.sessionId, input.cwd);
      if (!projectName) return null; // 프로젝트를 모르면 저장고 자리도 없다
      const agent = this.agents.get(input.sessionId);
      const cwd = input.cwd ?? this.sessionCwds.get(input.sessionId) ?? '';
      const markerSessionId = input.claudeSessionId?.trim() || input.sessionId;
      // 훅이 준 경로가 정본이다. 없을 때만 세션 id 로 되짚는다(그쪽은 폴백이다).
      const transcriptPath = input.transcriptPath?.trim()
        || (cwd ? getSessionJsonlPath(cwd, markerSessionId) : '');
      if (!transcriptPath) return null;

      // 컨텍스트 눈금은 훅이 주지 않는다(claude-code#44790) — JSONL 에서 읽는 게 유일한 길이고,
      // 이 읽기는 증분 캐시가 받쳐 준다(`readContextInfo`).
      const ctx = cwd ? readContextInfo(cwd, markerSessionId) : null;

      const workingSet = this.buildCompactWorkingSet(input.sessionId, {
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
        ...(input.runningTasks ? { runningTasks: input.runningTasks } : {}),
        ...(input.teammates ? { teammates: input.teammates } : {}),
        ...(input.lastAssistantTail ? { lastAssistantTail: input.lastAssistantTail } : {}),
      });

      const rec: CompactRecordInput = {
        projectName,
        sessionId: markerSessionId,
        ...(agent?.id ? { agentId: agent.id } : {}),
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
        // 판본이 값을 안 주면 `auto` 로 본다 — 자동이 훨씬 흔하고, 틀려도 (F) 감시가 한 번 더 볼 뿐이다.
        trigger: input.trigger === 'manual' ? 'manual' : 'auto',
        ...(input.snapshot ? { snapshot: true } : {}),
        transcriptPath,
        ...(ctx?.contextUsed ? { contextUsed: ctx.contextUsed } : {}),
        ...(ctx?.contextMax ? { contextMax: ctx.contextMax } : {}),
        ...(input.model ?? ctx?.modelName ? { model: input.model ?? ctx?.modelName } : {}),
        workingSet,
      };
      const marker = this.insuranceService.recordCompact(rec);
      if (marker) this.bumpMutationVersion();
      return marker;
    } catch (err) {
      logger.debug('[insurance] recordCompactMarker skipped', err);
      return null;
    }
  }

  /** §5.26 (B) — 응답을 보낸 뒤에 부른다. JSONL 은 append-only 라 늦게 떠도 같은 바이트다. */
  mirrorCompactMarker(marker: CompactMarker): void {
    try {
      if (this.insuranceService.mirrorFor(marker.id, marker.projectName)) this.bumpMutationVersion();
    } catch (err) {
      logger.debug('[insurance] mirror skipped', err);
    }
  }

  /**
   * §5.26 (D) — `PostCompact` 는 표식만 남기고 대조는 스윕에 맡긴다(이때 요약이 아직 파일에 없을 수 있다).
   * 판정 주인으로 쓰지 마라 — 실측(2026-09-23) 마커 100건 중 14건에만 왔다. 스윕은 파일 증거(`compact_boundary` · `isCompactSummary`)가 먼저, 이건 보조 증거다.
   */
  notePostCompact(sessionId: string, now: number = Date.now()): boolean {
    const changed = this.insuranceService.notePostCompact(sessionId, now);
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /**
   * §5.26 (G) — 되살아난 세션에 문맥이 실렸는지 첫 턴에 잰다(#43696: `--resume` 이 성공 코드로 빈 문맥을 준다).
   * 첫 턴 입력이 죽기 전의 `INSURANCE_RESUME_SHORTFALL_RATIO` 에 못 미치면 (E) 브리핑 표식을 풀어 작업셋을 다시 싣는다(새 주입 통로 ❌).
   */
  sweepResumeChecks(now: number = Date.now()): boolean {
    let changed = false;
    for (const marker of this.insuranceService.armedResumeChecks()) {
      try {
        const baseline = marker.contextUsed;
        if (!baseline) { // 기준이 없으면 판정하지 않는다(걸릴 때 걸렀지만 복원본은 뚫고 올 수 있다)
          if (this.insuranceService.settleResumeCheck(marker.id, false, now)) changed = true;
          continue;
        }
        const cwd = this.getProjectByName(marker.projectName)?.path
          ?? this.sessionCwds.get(marker.sessionId);
        if (!cwd) continue;
        let ctx: ReturnType<typeof readContextInfo> = null;
        try { ctx = readContextInfo(cwd, marker.sessionId); } catch { ctx = null; }
        // 아직 한 턴도 안 돌았다 — 잴 것이 없으니 다음 회차에 다시 본다(표식은 그대로 둔다).
        if (!ctx?.contextUsed) continue;

        const shortfall = ctx.contextUsed < baseline * INSURANCE_RESUME_SHORTFALL_RATIO;
        /*
         * 되살렸는데 비었다 — 작업셋 전체를 "안 실린 것"으로 세워 (E) 브리핑이 나가게 한다. `failed` 는 적지 않는다(실패한 것은 되살리기다).
         * 결과가 이미 있어도 실을 것이 없으면 덮는다 — `summaryUnreadable` 은 `notCarried` 가 비어 그대로면 아무것도 못 싣는다(#43696).
         */
        if (shortfall && !hasNotCarried(marker.outcome?.notCarried ?? emptyNotCarried())) {
          this.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
            carriedCount: 0,
          });
        }
        if (this.insuranceService.settleResumeCheck(marker.id, shortfall, now)) changed = true;
      } catch (err) {
        logger.debug('[insurance] resume check skipped', err);
      }
    }
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /** §5.26 (G) — 되살리기 직후 확인을 건다(라우트가 부른다). */
  armResumeCheck(sessionId: string, now: number = Date.now()): boolean {
    const armed = this.insuranceService.armResumeCheck(sessionId, now);
    if (armed) this.bumpMutationVersion();
    return armed;
  }

  /**
   * §5.26 (D) 2단계 — 파일 증거로만 가른다: ① 요약 레코드 → 대조 ② 경계(또는 완료 훅)만 → 유예 뒤 `summaryUnreadable` ③ 없음 → `INSURANCE_COMPACT_VERDICT_MS` 까지 미룬다.
   * ⚠ 자란 바이트를 요약으로 읽지 마라(`attachment` 실측 86KB 등이 섞여 1초 만에 실패로 굳는다).
   * ⚠ 유예를 줄이지 마라 — 실측 요약 도착 +2분·+9분·+28분, 3분 시한에선 실패 10건 중 7건이 오탐이었다.
   */
  sweepCompactOutcomes(now: number = Date.now()): boolean {
    let changed = false;
    // 한 스윕이 읽는 총량에 천장을 둔다. 마커별 상한만으로는 **마커 수 × 상한**이 되어
    // 10초마다 수십 MB 를 읽는다 — 예산이 떨어진 마커는 다음 스윕이 커서 그대로 이어 본다.
    let budget = INSURANCE_SCAN_BUDGET_BYTES;
    for (const marker of this.insuranceService.pendingOutcomes()) {
      try {
        const size = fileSize(marker.transcriptPath);
        if (size === null) {
          // 파일이 사라졌다 — 요약을 볼 길이 없다. 시한이 지났으면 못 박는다.
          if (now - marker.at >= INSURANCE_COMPACT_VERDICT_MS) {
            changed = this.insuranceService.attachOutcome(marker.projectName, marker.id, {
              at: now,
              summaryBytes: 0,
              // 빈 요약과 대조하면 곧 "하나도 안 실렸다" — 상한·모양이 정상 경로와 같아진다.
              notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
              carriedCount: 0,
              failed: 'transcript-gone',
            }) || changed;
            this.compactScans.delete(marker.id);
          }
          continue;
        }
        const scanned = this.advanceCompactScan(marker, size, budget, now);
        budget -= scanned.read;
        const state = scanned.state;

        // ① 요약 레코드를 봤다 — 유일한 정상 결론.
        if (state.summaryText !== undefined) {
          const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
          changed = this.insuranceService.attachOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: state.summaryBytes,
            ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
            notCarried,
            carriedCount,
          }) || changed;
          this.compactScans.delete(marker.id);
          continue;
        }
        // 끝까지 못 봤으면 결론을 내지 않는다(예산이 떨어졌거나 꼬리가 반 줄이다).
        if (!state.atEof) continue;

        // ② 요약을 못 읽음 — `notCarried` 는 반드시 빈다(잃은 것을 모른다). 작업셋을 적으면 (E) 브리핑이 "다 잃었다"는 거짓을 보낸다.
        const evidenceAt = state.boundaryAt ?? marker.postCompactAt;
        if (evidenceAt !== undefined) {
          if (now - evidenceAt >= INSURANCE_COMPACT_TIMEOUT_MS) {
            changed = this.insuranceService.attachOutcome(marker.projectName, marker.id, {
              at: now,
              summaryBytes: 0,
              notCarried: emptyNotCarried(),
              carriedCount: 0,
              summaryUnreadable: true,
            }) || changed;
            // 커서는 남긴다 — 이 줄은 곧 되짚기 대상이고, 지우면 자란 구간을 한 번 더 읽는다.
          }
          continue;
        }
        // ③ 증거가 하나도 없다 — 시한까지 미룬다. 압축이 진짜로 막힌 세션은 사용자가 손 쓸
        //    때까지 그대로 막혀 있으므로 **늦게 알려도 늦지 않다.**
        if (now - marker.at >= INSURANCE_COMPACT_VERDICT_MS) {
          changed = this.insuranceService.attachOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
            carriedCount: 0,
            failed: 'no-summary',
          }) || changed;
          // 커서는 남긴다 — 이 줄은 곧 되짚기 대상이고, 지우면 자란 구간을 한 번 더 읽는다.
        }
      } catch (err) {
        logger.debug('[insurance] outcome sweep skipped', err);
      }
    }
    if (this.sweepCompactRechecks(now, budget)) changed = true;
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /**
   * §5.26 (D) — 새로 붙은 바이트만큼, 온전한 줄까지만 민다(반 줄은 다음 스윕).
   * @param budget 남은 읽기 몫 — 읽은 바이트를 돌려줘 호출자가 깎는다.
   */
  private advanceCompactScan(
    marker: CompactMarker,
    size: number,
    budget: number,
    now: number,
  ): { state: CompactScanState; read: number } {
    let state = this.compactScans.get(marker.id);
    if (!state || state.cursor < marker.transcriptBytes) {
      // 커서가 마커보다 앞에 있으면 파일이 갈아치워진 것이다 — 마커 오프셋에서 다시 시작한다.
      state = {
        cursor: marker.transcriptBytes,
        boundarySeen: false,
        boundaryCount: 0,
        justAfterBoundary: false,
        summaryBytes: 0,
        atEof: false,
      };
      this.compactScans.set(marker.id, state);
      capMapSize(this.compactScans, SESSION_KEYED_MAP_MAX);
    }
    let read = 0;
    while (state.summaryText === undefined && state.cursor < size && read < budget) {
      const want = Math.min(INSURANCE_SUMMARY_SCAN_MAX_BYTES, size - state.cursor, budget - read);
      if (want <= 0) break;
      const chunk = readTail(marker.transcriptPath, state.cursor, want);
      if (!chunk) break; // 못 읽었다(사라졌거나 잠겼다) — 다음 스윕이 같은 자리에서 다시 본다
      read += Buffer.byteLength(chunk, 'utf8');
      const scan = scanCompactChunk(chunk, {
        boundaries: state.boundaryCount,
        justAfterBoundary: state.justAfterBoundary,
      });
      state.boundaryCount += scan.boundaries;
      state.justAfterBoundary = scan.justAfterBoundary;
      if (scan.boundarySeen && !state.boundarySeen) {
        state.boundarySeen = true;
        state.boundaryAt = now; // 붙은 시각이 아니라 **우리가 본 시각** — 유예는 여기서부터
      }
      if (scan.summaryText !== undefined) {
        state.summaryText = scan.summaryText;
        state.summaryBytes = scan.summaryBytes;
        // 커서를 밀기 전 — 조각은 지금 커서에서 시작했다.
        if (scan.summaryLineOffset !== undefined) state.summaryOffset = state.cursor + scan.summaryLineOffset;
      }
      if (scan.consumedBytes > 0) {
        state.cursor += scan.consumedBytes;
      } else if (want >= INSURANCE_SUMMARY_SCAN_MAX_BYTES) {
        // 한 줄이 창보다 길다(거대 첨부). 건너뛰지 않으면 커서가 영영 안 움직인다.
        state.cursor += want;
      } else {
        break; // 꼬리에 반 줄만 남았다
      }
    }
    state.atEof = state.cursor >= size;
    return { state, read };
  }

  /**
   * §5.26 (D) — 실패로 적은 줄을 늦게 온 증거로 되돌린다(짧은 시한의 실패는 대부분 오탐): 요약이 오면 `failed` 를 지워 갈아 적고, 경계만이면 판독 불가로.
   * 안 자라는 파일은 `fileSize` 한 번이라 계속 본다. 요약을 찾거나 두 번째 경계를 만나면(더 읽으면 남의 요약을 적는다) `compactRechecked` 로 닫는다.
   */
  private sweepCompactRechecks(now: number, budget: number): boolean {
    if (budget <= 0) return false;
    let changed = false;
    let left = budget;
    for (const marker of this.insuranceService.recheckableOutcomes()) {
      if (left <= 0) break;
      if (this.compactRechecked.has(marker.id)) continue;
      try {
        const size = fileSize(marker.transcriptPath);
        if (size === null) {
          this.closeCompactRecheck(marker.id); // 파일이 없으면 되짚을 것도 없다
          continue;
        }
        const scanned = this.advanceCompactScan(marker, size, left, now);
        left -= scanned.read;
        const state = scanned.state;
        if (state.summaryText !== undefined) {
          const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
          // `failed` 를 **빼고** 적는다 — 남긴 채 성공으로 적으면 화면이 두 말을 한다.
          if (this.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: state.summaryBytes,
            ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
            notCarried,
            carriedCount,
          })) changed = true;
          this.closeCompactRecheck(marker.id);
          continue;
        }
        // 경계는 뒤늦게 보였다 — 교착이 아니라 우리가 요약을 못 읽은 것이다. 문구도 색도 달라진다.
        // 한 번만 적힌다: 바꾸고 나면 `failed` 가 사라져 다음 스윕에는 이 가지로 안 온다.
        if (state.boundarySeen && marker.outcome?.failed === 'no-summary') {
          if (this.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: emptyNotCarried(),
            carriedCount: 0,
            summaryUnreadable: true,
          })) changed = true;
        }
        // 둘째 경계를 지났으면 이 마커의 요약은 영영 안 온다 — 여기서 손을 뗀다.
        if (state.boundaryCount >= 2) this.closeCompactRecheck(marker.id);
      } catch (err) {
        logger.debug('[insurance] outcome recheck skipped', err);
      }
    }
    return changed;
  }

  /** §5.26 (D) — 이 마커는 더 되짚지 않는다. 커서도 함께 버린다(다시 읽을 일이 없다). */
  private closeCompactRecheck(markerId: string): void {
    this.compactRechecked.add(markerId);
    capSetSize(this.compactRechecked, SESSION_KEYED_MAP_MAX);
    this.compactScans.delete(markerId);
  }

  /** §5.26 (E) 3단계 — 꺼내는 순간 `briefedAt` 이 찍혀 한 번만 나간다(두 주입 지점이 동시에 물어도 한쪽만). */
  takeCompactBriefing(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const marker = this.insuranceService.takeBriefing(sessionId, now);
    if (marker) this.bumpMutationVersion();
    return marker;
  }

  /** §5.26 (E) — 고르기만 한다. 프롬프트 조립은 부작용 없음이 계약이라 보낸 뒤 `markCompactBriefed()` 로 못 박는다. */
  peekCompactBriefing(sessionId: string): CompactMarker | undefined {
    return this.insuranceService.peekBriefing(sessionId);
  }

  /** §5.26 (E) — 브리핑을 실제로 보낸 뒤 못 박는다. 이미 찍혀 있으면 `false`. */
  markCompactBriefed(projectName: string, markerId: string, now: number = Date.now()): boolean {
    const done = this.insuranceService.markBriefed(projectName, markerId, now);
    if (done) this.bumpMutationVersion();
    return done;
  }

  // ─── §5.26 (K) 세션 장부 ───

  /** (E) ① — 장부 조각을 실을 마커(못 박지 않는다). */
  peekLedgerBriefing(sessionId: string): CompactMarker | undefined {
    return this.insuranceService.peekLedgerBriefing(sessionId);
  }

  /** (E) ① 훅 경로 — 집으며 못 박는다. */
  takeLedgerBriefing(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const m = this.insuranceService.takeLedgerBriefing(sessionId, now);
    if (m) this.bumpMutationVersion();
    return m;
  }

  markLedgerBriefed(projectName: string, markerId: string, now: number = Date.now()): boolean {
    const done = this.insuranceService.markLedgerBriefed(projectName, markerId, now);
    if (done) this.bumpMutationVersion();
    return done;
  }

  // ─── §5.26 (P) 세션 교대 ───

  /** 그 CLI 세션의 최근 마커(손 사본 제외). 고르기만 한다. */
  latestCompactMarker(sessionId: string): CompactMarker | undefined {
    return this.insuranceService.findLatestMarker(sessionId);
  }

  /**
   * (P) 조건 4 — 최근 마커에 결과가 아직 없으면 그 마커 하나만 그 자리에서 한 번 대조한다(창 `INSURANCE_SUMMARY_SCAN_MAX_BYTES`).
   * 스윕 10초를 기다리면 한 턴이 옛 파일로 나간다. 요약을 봤을 때만 결과를 적는다 — 실패·판독 불가 판정은 유예가 필요해 스윕 몫이다.
   */
  settleCompactOutcomeNow(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const marker = this.insuranceService.findLatestMarker(sessionId);
    if (!marker || marker.outcome) return marker;
    try {
      const size = fileSize(marker.transcriptPath);
      if (size === null) return marker;
      const { state } = this.advanceCompactScan(marker, size, INSURANCE_SUMMARY_SCAN_MAX_BYTES, now);
      if (state.summaryText !== undefined) {
        const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
        if (this.insuranceService.attachOutcome(marker.projectName, marker.id, {
          at: now,
          summaryBytes: state.summaryBytes,
          ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
          notCarried,
          carriedCount,
        })) this.bumpMutationVersion();
        this.compactScans.delete(marker.id);
      }
    } catch (err) {
      logger.debug('[insurance] rollover settle skipped', err);
    }
    return marker;
  }

  /** (P) ③ — 교대 블록이 장부·안 실린 것을 함께 실었다. 새 세션 UUID 가 정해질 때 그 마커의 두 표식을 찍는다. */
  markRolloverBriefed(markerId: string, now: number = Date.now()): boolean {
    const m = this.insuranceService.markerById(markerId);
    if (!m) return false;
    const a = this.insuranceService.markLedgerBriefed(m.projectName, m.id, now);
    const b = this.insuranceService.markBriefed(m.projectName, m.id, now);
    if (a || b) this.bumpMutationVersion();
    return true;
  }

  /**
   * (P) 조건 4-b · ② — 그 마커의 요약 줄을 원본 대화록에서 그 자리 한 줄만 읽는다. 마커를 모르거나 위치가 없거나 그 자리가 요약 줄이 아니면 `undefined`.
   * 금고 미러는 보지 않는다 — 미러는 압축 직전(`transcriptBytes`)까지의 사본이라 그 압축의 요약 줄은 거기 없다.
   */
  readRolloverSummary(from: { markerId: string; transcriptPath?: string }): { text: string; endOffset: number } | undefined {
    const marker = this.insuranceService.markerById(from.markerId);
    const offset = marker?.outcome?.summaryOffset;
    if (!marker || typeof offset !== 'number') return undefined;
    const want = marker.outcome?.summaryBytes && marker.outcome.summaryBytes > 0
      ? marker.outcome.summaryBytes + 1
      : INSURANCE_SUMMARY_SCAN_MAX_BYTES;
    return readSummaryLine(from.transcriptPath || marker.transcriptPath, offset, want);
  }

  /** (P) 조건 4-c — 그 마커의 요약 줄 뒤에 요약에 없는 대화가 있나. 요약을 못 읽으면 `dirty`(판정할 수 없으면 넘기지 않는다). */
  rolloverTailAfterSummary(from: { markerId: string; transcriptPath?: string }): 'clean' | 'dirty' {
    const marker = this.insuranceService.markerById(from.markerId);
    const read = this.readRolloverSummary(from);
    if (!marker || !read) return 'dirty';
    return scanRolloverTail(from.transcriptPath || marker.transcriptPath, read.endOffset);
  }

  /**
   * (P) ② 교대 블록의 재료. 그 마커를 모르는 인스턴스면 `null`.
   * 요약은 원본 대화록에서 그 줄 하나만 다시 읽는다(`readRolloverSummary`). 기록 위치는 계보 전부(최신부터) — 원본, 없으면 미러.
   */
  rolloverSource(input: {
    from: { sessionId: string; markerId: string; transcriptPath: string };
    lineage: readonly SessionLineageHop[];
    lineageId: string;
    agentId?: string;
    subAgentId?: string;
    /** 지금 나가는 명령 — 요약 뒤 지시 목록에서 뺀다(그 턴 본문에 이미 있다). */
    commandText?: string;
    /** (L) ③ 되찾기 안내 한 줄 — 창구를 받는 세션에만. */
    recallLine?: string;
  }): RolloverSource | null {
    const marker = this.insuranceService.markerById(input.from.markerId);
    if (!marker) return null;
    const projectName = marker.projectName;
    const read = this.readRolloverSummary(input.from);
    const summaryText = read?.text;
    const offset = marker.outcome?.summaryOffset;
    const summaryPath = input.from.transcriptPath || marker.transcriptPath;
    const summaryAt = typeof offset === 'number' && summaryPath ? { path: summaryPath, offset } : undefined;
    const ledgerBlock = this.buildSessionLedgerBlock(projectName, input.lineageId, {
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      ...(input.recallLine ? { recallLine: input.recallLine } : {}),
      mode: 'carry',
    });
    const now = input.commandText?.trim();
    const directivesAfter = this.insuranceService.sessionLedger.list(projectName, input.lineageId)
      .filter((e) => e.kind === 'directive' && !e.deletedAt && e.at > marker.at && e.text.trim() !== now)
      .map((e) => e.text);
    const locate = (sid: string, given?: string): RolloverSource['transcripts'][number] => this.locateTranscript(projectName, sid, given);
    const transcripts = [
      locate(input.from.sessionId, input.from.transcriptPath || marker.transcriptPath),
      ...[...input.lineage].reverse().map((h) => locate(h.sessionId, h.transcriptPath)),
    ];
    return {
      ...(summaryText ? { summaryText } : {}),
      ...(summaryAt ? { summaryAt } : {}),
      ...(ledgerBlock ? { ledgerBlock } : {}),
      ...(directivesAfter.length > 0 ? { directivesAfter } : {}),
      transcripts,
      ...(input.recallLine ? { recallLine: input.recallLine } : {}),
    };
  }

  /**
   * §5.26 (L) ② · (P) ② — 계보 한 칸의 대화록: 원본 → 금고 미러. 둘 다 없으면 경로 없이 돌려준다("이 구간 기록 없음").
   * 경로는 서버가 아는 값(탭 계보 칸·프로젝트 폴더)으로만 짓는다 — 요청이 준 경로를 받지 않는다.
   */
  locateTranscript(projectName: string, sid: string, given?: string): { sessionId: string; path?: string; bytes?: number; mirrored?: boolean } {
    const projectPath = this.getProjectByName(projectName)?.path;
    const hint = given || (projectPath ? getSessionJsonlPath(projectPath, sid) : undefined);
    const own = hint ? fileSize(hint) : null;
    if (hint && own !== null) return { sessionId: sid, path: hint, bytes: own };
    const m = this.insuranceVault.mirrorFile(projectName, sid);
    const mb = m ? fileSize(m) : null;
    if (m && mb !== null) return { sessionId: sid, path: m, bytes: mb, mirrored: true };
    return { sessionId: sid };
  }

  /** 이 인스턴스가 그 프로젝트를 들고 있나(장부 위임이 프로젝트 이름으로 임자를 고른다). */
  ownsProjectName(projectName: string): boolean {
    return Boolean(this.getProjectByName(projectName));
  }

  /**
   * (K) ① 그 CLI 세션의 계보 키 — 살아 있는·닫아 둔 탭이 그 세션(또는 지나온 계보)을 들면 그 탭의 키, 탭이 사라졌으면 색인에서, 그래도 없으면 세션 UUID.
   * 탭 id 와 CLI UUID 는 namespace 가 달라 서로 견주지 않는다(§5.26 (I)(c)).
   */
  ledgerLineageForSession(projectName: string, claudeSessionId: string, subAgentIdHint?: string): string {
    const sub = (subAgentIdHint ? subAgentManager.getSub(subAgentIdHint) : undefined)
      ?? subAgentManager.findSubBySessionId(claudeSessionId)
      ?? findSubInLineage(claudeSessionId);
    if (sub) return resolveLedgerLineage(sub, claudeSessionId);
    return this.insuranceService.sessionLedger.findLineage(projectName, claudeSessionId, subAgentIdHint) ?? claudeSessionId;
  }

  recordLedgerEntry(input: SessionLedgerRecordInput, now?: number): SessionLedgerRecordResult {
    const out = this.insuranceService.recordSessionLedger(input, now);
    if (out.ok && !out.duplicate) this.bumpMutationVersion();
    return out;
  }

  editSessionLedger(input: SessionLedgerEditInput): SessionLedgerRecordResult {
    const out = this.insuranceService.editSessionLedger(input);
    if (out.ok) this.bumpMutationVersion();
    return out;
  }

  /** 화면용 — 그 계보의 색인과 접은 줄 전부. 모르는 계보면 `null`. */
  getSessionLedger(projectName: string, lineageId: string): { index: SessionLedgerIndex; entries: SessionLedgerEntry[] } | null {
    const index = this.insuranceService.sessionLedger.index(projectName, lineageId);
    if (!index) return null;
    return { index, entries: this.insuranceService.sessionLedger.list(projectName, lineageId) };
  }

  /**
   * (K-e) 장부 조각 — 목표 줄은 그 순간 읽는다(ⓒ 복사 ❌). 파일이 없는 계보·빈 장부는 빈 문자열.
   * `recallLine` 은 되찾기 창구를 받는 세션에만, `transcriptPath` 는 받지 못하는 세션(훅·CMD)에만 준다.
   */
  buildSessionLedgerBlock(projectName: string, lineageId: string, opts: {
    agentId?: string; subAgentId?: string; recallLine?: string; transcriptPath?: string; mode?: 'compact' | 'carry';
  } = {}): string {
    const index = this.insuranceService.sessionLedger.index(projectName, lineageId);
    if (!index || index.missing) return '';
    const goal = opts.subAgentId || opts.agentId ? this.pickSessionGoal(opts.agentId, opts.subAgentId) : undefined;
    const left = goal?.steps?.filter((s) => s.status !== 'done').length ?? 0;
    const goalLine = goal?.status === 'active' && goal.text?.trim()
      ? `${goal.text.trim()}${left > 0 ? ` (남은 단계 ${left})` : ''}`
      : undefined;
    return buildLedgerBrief({
      entries: this.insuranceService.sessionLedger.list(projectName, lineageId),
      retired: index.retired,
      ...(goalLine ? { goalLine } : {}),
      ...(opts.recallLine ? { recallLine: opts.recallLine } : {}),
      ...(opts.transcriptPath ? { transcriptPath: opts.transcriptPath } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
    });
  }

  /** §5.26 (C) ② — 덮기 직전 사본. `PreToolUse` 에서만 — 사후면 되돌릴 것이 없다. */
  recordFilePreimage(input: PreimageRecordInput): FilePreimage | null {
    try {
      const rec = this.insuranceService.recordPreimage(input);
      if (rec) this.bumpMutationVersion();
      return rec;
    } catch (err) {
      logger.debug('[insurance] preimage skipped', err);
      return null;
    }
  }

  /** §5.26 (C) — 사본으로 되돌린다. **사용자가 눌렀을 때만** 부른다(자동 복구 ❌ — §5.26 (J)). */
  restoreInsuranceFile(projectName: string, id: string): { ok: boolean; undoId?: string } {
    const out = this.insuranceService.restorePreimage(projectName, id);
    if (out.ok) this.bumpMutationVersion();
    return out;
  }

  /** §7.23 — 원장 전문(팝업용) + 파생 두 축. 부활 목록은 디스크를 훑어 여기서만 만든다(`getSnapshot` 에 실으면 매 프레임 그 비용을 낸다). */
  getInsuranceLedger(projectName: string): ProjectInsuranceLedger | undefined {
    const led = this.insuranceService.full(projectName);
    if (!led) return undefined;
    const watch = this.compactWatchCache.filter(
      (w) => this.projectNameForWatch(w) === projectName,
    );
    const resurrectable = this.listResurrectable(projectName);
    return {
      ...led,
      ...(watch.length > 0 ? { watch } : {}),
      ...(resurrectable.length > 0 ? { resurrectable } : {}),
    };
  }

  /** §5.26 (C) — 미리보기용 사본 한 건 + 그 바이트. */
  readInsuranceBlob(projectName: string, id: string): { preimage: FilePreimage; text: string | null } | null {
    const preimage = this.insuranceService.getPreimage(projectName, id);
    if (!preimage) return null;
    const buf = preimage.sha256 ? this.insuranceVault.readBlob(projectName, preimage.sha256) : null;
    // 저장고는 바이트를 들고, 미리보기(§7.23 `[미리보기]`)는 글자를 쓴다 — 푸는 자리는 여기 하나다.
    const text = buf ? buf.toString('utf8') : null;
    return { preimage, text };
  }

  /** §3.2.3 — 부팅 정리와 보존 설정 변경 두 자리에서 부른다(주기 스윕은 없다 — 부팅 호출이 빠지면 만료·고아 회수가 안 돈다). 도는 중 회수는 `trimMarkers`/`trimPreimages` 몫. */
  async applyInsuranceRetention(now: number = Date.now()): Promise<boolean> {
    const changed = await this.insuranceService.applyRetention(now);
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /**
   * §3.2.3 규칙 2 — 살아 있는 세션은 나이와 무관하게 남긴다(이 배선이 없으면 `liveSessions` 가 `undefined` 라 규칙이 죽는다).
   * CLI 세션 UUID 로 센다(`subAgentId` 와 섞지 마라 — §5.26 (I)(c)). 닫아 둔 탭도 산 것으로 — 아니면 "다시 열기"가 빈 화면이 된다.
   */
  private liveInsuranceSessions(): ReadonlySet<string> {
    const live = new Set<string>();
    const subsByAgent = subAgentManager.getSnapshot();
    const archived = subAgentManager.getArchiveSnapshot();
    for (const [sessionId, agent] of this.agents) {
      if (agent.trashed) continue;
      live.add(sessionId);
      for (const sub of subsByAgent[agent.id] ?? []) if (sub.sessionId) live.add(sub.sessionId);
      for (const sub of archived[agent.id] ?? []) if (sub.sessionId) live.add(sub.sessionId);
    }
    // §5.26 (P) ④ — 탭이 교대로 지나온 옛 세션도 산 것이다(그 미러·마커가 되찾기의 재료다).
    for (const sid of tabLineageSessionIds()) live.add(sid);
    return live;
  }

  /** 원장이 태어나는 자리에서 규칙 2 를 물려 준다 — 배선을 만드는 자리 옆에 둔다(잊히지 않게). */
  private wireInsuranceLedger(svc: InsuranceLedgerService): InsuranceLedgerService {
    svc.liveSessions = () => this.liveInsuranceSessions();
    svc.sessionLedger.liveLineages = () => this.liveLedgerLineages();
    return svc;
  }

  /** §5.26 (K-d) — 나이·계보 수 캡이 밀지 않는 계보: 살아 있는·닫아 둔 탭의 키 + 화면에 뜬 훅 세션 UUID. */
  private liveLedgerLineages(): ReadonlySet<string> {
    const live = new Set<string>(this.liveInsuranceSessions());
    for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
      for (const list of Object.values(group)) {
        for (const sub of list) live.add(resolveLedgerLineage(sub, sub.sessionId ?? ''));
      }
    }
    return live;
  }

  /** §5.26 (F) 4단계 — 자동압축이 안 돌고 있는가. 모델 없이 숫자 비교 셋이 다 맞아야 말하고, 자동 조치는 하지 않는다. */
  getCompactWatch(now: number = Date.now(), isPending: (subAgentId: string) => boolean = () => false): CompactWatchState[] {
    const inputs: CompactWatchInput[] = [];
    /*
     * §5.26 (F) 판정은 세션 단위다 — 버블만 돌면 커스텀 에이전트의 세션 탭이 감시 밖이고 버블 등급이 탭 전부에 같은 색으로 뜬다.
     * 세션 탭도 각자 판정한다(근거는 sub 게이지와 같은 `readContextInfo(부모 cwd, sub.sessionId)`).
     */
    const subsByAgent = subAgentManager.getSnapshot();
    const seen = new Set<string>(); // 같은 세션을 두 번 판정하지 않는다(버블 세션 = sub 세션인 경우)
    for (const [sessionId, agent] of this.agents) {
      if (agent.trashed) continue;
      const cwd = this.sessionCwds.get(sessionId);
      if (!cwd) continue;
      const subs = subsByAgent[agent.id] ?? [];
      const canSendCompact = canSendCompactTo(agent, this.getAgentConfig(agent.id));
      // ① 버블 자신의 세션(훅 버블은 이것 하나뿐이다). 같은 세션을 탭이 들고 있으면 ② 가 맡는다 — 탭 id 가 있어야 압축을 보낼 수 있다.
      if (!seen.has(sessionId) && !subs.some((sub) => sub.sessionId === sessionId)) {
        seen.add(sessionId);
        const input = this.buildCompactWatchInput(sessionId, cwd, {
          ...(agent.id ? { agentId: agent.id } : {}),
          canSendCompact: false,
          running: agent.status === 'active' || agent.status === 'idle',
        });
        if (input) inputs.push(input);
      }
      // ② 그 버블의 세션 탭들 — 상태바가 실제로 그리는 주어다.
      for (const sub of subs) {
        if (!sub.sessionId || seen.has(sub.sessionId)) continue;
        seen.add(sub.sessionId);
        const input = this.buildCompactWatchInput(sub.sessionId, cwd, {
          agentId: agent.id,
          subAgentId: sub.id,
          // 도는 중에도 받는다 — 요청은 예약이고 턴이 끝난 뒤에 접는다.
          canSendCompact,
          // "아직 일하는 중"은 **그 탭의** 상태로 본다 — 부모 버블 상태는 형제 중 하나만 돌아도 `active` 라, 그것으로 재면 멈춰 선 탭까지 벽으로 가는 중이 된다.
          running: sub.status === 'active' || sub.status === 'idle',
        });
        if (input) inputs.push(input);
      }
    }
    // §3.2.4 G축 — 세션 키는 무제한으로 자라면 안 된다.
    capMapSize(this.transcriptSeenBySession, SESSION_KEYED_MAP_MAX);
    capMapSize(this.compactSentBySession, SESSION_KEYED_MAP_MAX);
    return judgeCompactWatchAll(inputs, now).map((state) => (
      state.subAgentId && isPending(state.subAgentId) ? { ...state, compactPending: true } : state
    ));
  }

  /** §5.26 (F) — 증거만 모은다(판정은 `compactWatch.ts`). `contextMax` 를 모르면 `null` — 고장으로 넘겨짚지 않는다. */
  private buildCompactWatchInput(
    sessionId: string,
    cwd: string,
    owner: Pick<CompactWatchInput, 'canSendCompact' | 'running'>
      & { agentId?: string; subAgentId?: string },
  ): CompactWatchInput | null {
    // §9 (D) — 5초마다 세션 전부를 도는 자리라 지난 답을 본다(읽기는 워커).
    const ctx = peekContextInfo(cwd, sessionId);
    if (!ctx?.contextMax) return null; // 눈금을 모르면 넘겨짚지 않는다
    // §5.26 (F)(b) — 우리가 보낸 시각(있으면).
    const sentAt = this.compactSentBySession.get(sessionId);
    const marker = this.insuranceService.findLatestMarker(sessionId);
    // 성장 폭의 기준선: 마커가 있으면 그 마커, 없으면 **직전 회차에 본 크기**.
    const nowBytes = marker
      ? this.fileFacts.get(marker.transcriptPath)?.size ?? null
      : peekTranscriptBytes(cwd, sessionId);
    let grown: number | undefined;
    if (nowBytes !== null) {
      const baseline = marker ? marker.transcriptBytes : this.transcriptSeenBySession.get(sessionId);
      // 첫 관측에는 기준선이 없다 — 이번 회차에 적어 두고 **다음 회차부터** 판정한다
      //   (`0` 을 기준선으로 삼으면 처음 본 세션이 전부 "자라는 중"이 된다).
      if (baseline !== undefined) grown = Math.max(0, nowBytes - baseline);
      if (!marker) this.transcriptSeenBySession.set(sessionId, nowBytes);
    }
    // §5.26 (F)(a) — CLI 가 답한 창이 먼저, 없으면 CLI 설정 파일. `auto` 면 비워 두어 판정이 기본 창을 짐작한다.
    const measured = owner.subAgentId ? subAgentManager.getAutoCompact(owner.subAgentId) : undefined;
    const configured = !measured && ctx.modelName ? claudeAutoCompactService.resolve(ctx.modelName, cwd) : undefined;
    const compactWindow = measured?.window
      ?? (configured && configured.window !== 'auto' ? Math.min(configured.window, ctx.contextMax) : undefined);
    return {
      sessionId,
      ...(compactWindow !== undefined ? { autoCompactWindow: compactWindow } : {}),
      ...((measured ?? configured)?.enabled === false ? { autoCompactOff: true } : {}),
      ...(owner.agentId ? { agentId: owner.agentId } : {}),
      ...(owner.subAgentId ? { subAgentId: owner.subAgentId } : {}),
      contextUsed: ctx.contextUsed,
      contextMax: ctx.contextMax,
      ...(ctx.firstContextUsed > 0 ? { startupFloor: ctx.firstContextUsed } : {}),
      ...(marker ? { lastCompactAt: marker.at } : {}),
      ...(grown !== undefined ? { grownBytes: grown } : {}),
      ...(sentAt !== undefined ? { compactSentAt: sentAt } : {}),
      canSendCompact: owner.canSendCompact,
      running: owner.running,
    };
  }

  /**
   * §5.26 (F)(b) — `/compact` 를 보낸 시각. 도착(`PreCompact`)이 없으면 그것이 `rejected` 의 유일한 증거다(CLI 는 거절을 `is_error: false` 로 준다).
   * ⚠ 키는 CLI 세션 UUID(`subAgentId` 아님).
   */
  markCompactSent(sessionId: string, at: number = Date.now()): void {
    if (!sessionId) return;
    this.compactSentBySession.set(sessionId, at);
  }

  /** §5.26 (G) 5단계 — 되살릴 수 있는 세션(디스크 기록만 있고 버블이 없는 것). 손잡이지 알림이 아니다 — 자동으로 되살리지 않고(§5.26 (J)) 사실만 적는다. */
  listResurrectable(projectName?: string, limit: number = INSURANCE_LIST_PAGE_SIZE): ResurrectableSession[] {
    const out: ResurrectableSession[] = [];
    const targets = projectName
      ? [this.getProjectByName(projectName)].filter((i): i is ProjectInfo => !!i)
      : [...this.projects.values()];
    // §5.26 (P) ④ — 살아 있거나 닫아 둔 탭이 교대로 넘긴 세션은 죽은 것이 아니다(되살리면 한 대화를 두 탭이 민다).
    const handedOver = tabLineageSessionIds();

    for (const info of targets) {
      if (!info.path) continue;
      let entries: { sessionId: string; jsonlPath: string }[];
      try {
        entries = listJsonlSessionIds(info.path);
      } catch {
        continue; // 그 프로젝트의 기록 폴더를 못 읽는다 — 없는 목록을 지어내지 않는다
      }
      for (const e of entries) {
        if (this.agents.has(e.sessionId)) continue; // 살아 있는 버블 = 되살릴 것이 아니다
        if (handedOver.has(e.sessionId)) continue;
        const size = fileSize(e.jsonlPath);
        const mtime = fileMtime(e.jsonlPath);
        if (size === null || size === 0) continue; // 빈 기록은 되살려도 아무것도 없다
        // §7.23 — 그 대화가 **무엇에 대한 것이었나**. 못 읽으면 붙이지 않는다(화면이 id 앞자리로
        //   물러선다) — 없는 제목을 지어내지 않는다. 읽는 것은 파일 앞 32KB 뿐이다.
        const title = readSessionTitle(e.jsonlPath);
        out.push({
          sessionId: e.sessionId,
          projectName: info.name,
          cwd: info.path,
          ...(title ? { label: title } : {}),
          lastActivityAt: mtime ?? 0,
          transcriptBytes: size,
          // 원본이 살아 있으니 미러만 남은 경우가 아니다(미러만 남은 것은 아래에서 더한다).
          mirroredOnly: false,
          // 너무 크면 `--resume` 이 문맥을 다 못 싣고 시작한다 — 그럴 수 있다고 **미리 말한다**.
          resumeRisky: size >= INSURANCE_RESUME_RISK_BYTES,
        });
      }
    }

    // 원본은 지워지고 사본만 남은 것. ⚠ 스냅샷(최근 30건)이 아니라 전문(`full`)을 훑는다 — 사본만 남은 오래된 세션이 그 밖에 있다.
    for (const name of this.insuranceService.projects()) {
      if (projectName && name !== projectName) continue;
      const led = this.insuranceService.full(name);
      if (!led) continue;
      for (const m of led.markers) {
        if (!m.mirrored) continue;
        if (this.agents.has(m.sessionId)) continue;
        if (handedOver.has(m.sessionId)) continue;
        if (out.some((r) => r.sessionId === m.sessionId)) continue;
        if (fileSize(m.transcriptPath) !== null) continue; // 원본이 아직 있다 — 위에서 이미 잡혔다
        // 원본이 사라진 줄 — 제목은 **미러**에서 읽는다(원본 자리를 봐야 소용이 없다).
        //   미러도 못 읽으면 마커가 그때 적어 둔 세션 목표를 쓴다. 둘 다 없으면 안 붙인다.
        const mirrorPath = this.insuranceVault.mirrorFile(name, m.sessionId);
        const title = (mirrorPath ? readSessionTitle(mirrorPath) : undefined)
          ?? (m.workingSet.goal?.trim() || undefined);
        out.push({
          sessionId: m.sessionId,
          projectName: name,
          ...(m.agentId ? { agentId: m.agentId } : {}),
          ...(m.subAgentId ? { subAgentId: m.subAgentId } : {}),
          ...(title ? { label: title } : {}),
          cwd: this.getProjectByName(name)?.path ?? '',
          lastActivityAt: m.at,
          transcriptBytes: m.transcriptBytes,
          // ⚠ 사본만 남았다는 뜻이다. `--resume` 은 **원본 자리를 보므로** 그대로는 이어붙지 않는다 —
          //   화면이 이 칸을 근거로 "사본 보기"만 내주고 이어붙이기 손잡이는 감춘다.
          mirroredOnly: true,
          resumeRisky: true,
        });
      }
    }

    out.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return out.slice(0, Math.max(1, limit));
  }

  /**
   * §5.26 (G) `fresh` — 끊긴 세션에 대해 금고가 아는 것(마지막 압축 작업셋·기록 위치·제목). 하나도 모르면 `null`.
   * 기록 위치는 실제로 있는 파일만 — 원본(마커가 적은 자리 → 프로젝트 기록 폴더) 다음에 금고 미러. 없는 경로를 주면 에이전트가 헛걸음한다.
   */
  freshResurrectSource(sessionId: string): FreshResurrectSource | null {
    const marker = this.insuranceService.findLatestMarker(sessionId);
    let transcriptPath: string | undefined;
    if (marker && fileSize(marker.transcriptPath) !== null) transcriptPath = marker.transcriptPath;
    if (!transcriptPath) {
      for (const info of this.projects.values()) {
        if (!info.path) continue;
        const p = getSessionJsonlPath(info.path, sessionId);
        if (fileSize(p) !== null) { transcriptPath = p; break; }
      }
    }
    if (!transcriptPath && marker) transcriptPath = this.insuranceVault.mirrorFile(marker.projectName, sessionId) ?? undefined;
    // §5.26 (K-e) — 끊긴 세션의 장부도 새 세션 첫 턴에 그대로 넘긴다(압축 요약과 달리 원문).
    let ledgerBlock = '';
    const ledgerProject = marker?.projectName
      ?? [...this.projects.values()].map((p) => p.name)
        .find((n) => this.insuranceService.sessionLedger.findLineage(n, sessionId) !== undefined);
    if (ledgerProject) {
      const lineage = this.ledgerLineageForSession(ledgerProject, sessionId, marker?.subAgentId);
      ledgerBlock = this.buildSessionLedgerBlock(ledgerProject, lineage, {
        ...(marker?.subAgentId ? { subAgentId: marker.subAgentId } : {}),
        mode: 'carry',
      });
    }
    if (!marker && !transcriptPath && !ledgerBlock) return null;
    const title = (transcriptPath ? readSessionTitle(transcriptPath) : undefined)
      ?? (marker?.workingSet.goal?.trim() || undefined);
    return {
      ...(title ? { title } : {}),
      ...(transcriptPath ? { transcriptPath } : {}),
      ...(marker ? { workingSet: marker.workingSet } : {}),
      ...(ledgerBlock ? { ledgerBlock } : {}),
    };
  }

  /** §5.26 (F) — 5초 대조 루프가 부른다(새 타이머 ❌). 등급이나 손잡이 상태가 바뀌었을 때만 `true`. */
  refreshCompactWatch(now: number = Date.now(), isPending?: (subAgentId: string) => boolean): boolean {
    const next = this.getCompactWatch(now, isPending);
    const same = next.length === this.compactWatchCache.length
      && next.every((s, i) => {
        const prev = this.compactWatchCache[i];
        return prev?.sessionId === s.sessionId && prev.level === s.level
          && prev.canSendCompact === s.canSendCompact && !!prev.compactPending === !!s.compactPending;
      });
    if (same) return false;
    this.compactWatchCache = next;
    this.bumpMutationVersion();
    return true;
  }

  /** 원장에 감시 축을 얹는다. ⚠ 감시에 걸린 프로젝트엔 원장이 아직 없을 수 있다(압축이 한 번도 안 돈 게 바로 그 경고) — 빈 원장을 지어 싣는다. 거르면 경고가 화면에 못 닿는다. */
  private attachInsuranceDerived(ledgers: ProjectInsuranceLedger[]): ProjectInsuranceLedger[] {
    if (this.compactWatchCache.length === 0) return ledgers;
    const byProject = new Map<string, CompactWatchState[]>();
    for (const w of this.compactWatchCache) {
      const name = this.projectNameForWatch(w);
      if (!name) continue;
      const list = byProject.get(name);
      if (list) list.push(w);
      else byProject.set(name, [w]);
    }
    if (byProject.size === 0) return ledgers;

    const out = ledgers.map((led) => {
      const watch = byProject.get(led.projectName);
      if (!watch) return led;
      byProject.delete(led.projectName);
      return { ...led, watch };
    });
    for (const [projectName, watch] of byProject) {
      out.push({
        projectName,
        markers: [],
        preimages: [],
        counts: { markers: 0, preimages: 0, vaultBytes: 0, failedCompacts: 0, restorable: 0 },
        watch,
        updatedAt: Date.now(),
      });
    }
    return out;
  }

  getRecentToolDurations(): Record<string, ToolDurationEntry[]> {
    // §9 (2d) — 적재는 `arr.push` 뒤에 반드시 `set` 을 다시 부른다(바로 위 기록 경로).
    return this.memoSlice('recentToolDurations', this.recentToolDurations, () => {
      const out: Record<string, ToolDurationEntry[]> = {};
      for (const [sid, arr] of this.recentToolDurations) {
        if (arr.length > 0) out[sid] = arr;
      }
      return out;
    });
  }

  getCompactCounts(): Record<string, CompactCount> {
    return this.memoSlice('compactCounts', this.compactCounts, () => {
      const out: Record<string, CompactCount> = {};
      for (const [sid, c] of this.compactCounts) out[sid] = c;
      return out;
    });
  }

  setCompactCounts(map: Record<string, CompactCount>): void {
    this.compactCounts.clear();
    for (const [sid, c] of Object.entries(map)) {
      this.compactCounts.set(sid, c);
    }
  }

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
    this.dropBashHistory(sessionId);
    this.runningServers.delete(sessionId);
    this.dropSharedCommandState(sessionId);
    this.agentWorktreeReadCounts.delete(sessionId);
    // 메모리 누수 방지 — 에이전트 영구 제거 시 per-agent Map/Set 정리(좀비 카드 누적 차단)
    this.agentConfigOverrides.delete(agent.id);
    this.detectedAgentModels.delete(agent.id);
    this.agentReports.delete(agent.id);
    this.agentLinkRecords.delete(agent.id);
    // §5.5 #17-36 — 메인 탭 메모도 이 에이전트의 소지품이다(세션 메모는 sub 객체와 함께 사라진다).
    this.agentMemos.delete(agent.id);
    this.agentQuestions.delete(agent.id);
    this.agentReviews.delete(agent.id);
    this.agentLists.delete(agent.id);
    this.agentFeedbacks.delete(agent.id);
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
        this.rebuildExternalFolderTree();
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
    this.previewSessionMemo = null;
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
    const oldEdits = this.fileEdits.get(bestGhost.path);
    if (oldEdits && oldEdits.length > 0) {
      const newEdits = this.fileEdits.get(newNodePath) ?? [];
      this.fileEdits.set(newNodePath, [...newEdits, ...oldEdits]);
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
        this.previewSessionMemo = null;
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
    if (ProjectGraph.isRootKey(key)) {
      const projName = ProjectGraph.projectNameFromRootKey(key);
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
    const baseRel = ProjectGraph.isRootKey(nodePath) ? '' : nodePath;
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
    const normFolder = ProjectGraph.isRootKey(folderPath) ? folderPath : foldCase(folderPath);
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
      const folderDepth = ProjectGraph.isRootKey(folderPath)
        ? 0
        : folderPath.split('/').length;

      // 중간 폴더들 (folderPath 바로 아래 ~ 파일 직전)
      for (let i = folderDepth; i < fileSegments.length - 1; i++) {
        const intermediatePath = fileSegments.slice(0, i + 1).join('/');
        const parentPath: string = i === 0
          ? (ProjectGraph.isRootKey(folderPath) ? folderPath : fileSegments[0] ?? folderPath)
          : fileSegments.slice(0, i).join('/');
        manualNodes.push(this.upsertNode(intermediatePath, 'internal_folder', 'manual', false));
        if (folderProjectName) this.nodeProjectNames.set(intermediatePath, folderProjectName);
        // folderDepth === 0 이면 최상위이므로 topLevelPaths에 추가
        if (i === 0 && ProjectGraph.isRootKey(folderPath)) {
          this.topLevelPaths.add(intermediatePath);
        }
        if (i > folderDepth || (i === folderDepth && !ProjectGraph.isRootKey(folderPath))) {
          this.registerChild(parentPath, intermediatePath);
        } else if (i === 0 && ProjectGraph.isRootKey(folderPath)) {
          // root key의 직접 자식은 registerChild 불필요 (topLevelPaths로 관리)
        }
      }

      // 파일을 직접 부모에 등록
      const fileParent = fileSegments.length > 1
        ? fileSegments.slice(0, -1).join('/')
        : folderPath;
      if (fileSegments.length > 1) {
        this.registerChild(fileParent, filePath);
      } else if (ProjectGraph.isRootKey(folderPath)) {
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

  /**
   * 작업 폴더가 사라졌으면(워크트리를 합치고 지운 뒤 등) 그 폴더를 쓰던 세션 전부를 옮길 자리로 바꾼다.
   * 안 바꾸면 매 턴 spawn 이 ENOENT 로 죽는다. 옮겼으면 새 cwd, 폴더가 있거나 옮길 곳이 없으면 null.
   */
  relocateMissingAgentCwd(cwd: string, exists: (p: string) => boolean = fs.existsSync): string | null {
    if (exists(cwd)) return null;
    const next = relocateMissingCwd(cwd, this.getProjectForCwd(cwd), HOST_PLATFORM, exists);
    if (!next) return null;
    const from = normalize(cwd);
    let moved = 0;
    for (const [key, value] of this.sessionCwds) {
      if (normalize(value) !== from) continue;
      this.sessionCwds.set(key, next);
      moved += 1;
    }
    if (moved === 0) return null;
    logger.warn(`Working folder missing, moved ${moved} session(s): "${cwd}" -> "${next}"`);
    return next;
  }

  /**
   * 이주로 워크트리에 들어간 커스텀 에이전트를 원래 프로젝트로 돌린다(§7.10 — 커스텀은 메인 캔버스에 남는다). 돌려보낸 수.
   * 탭이 도는 동안은 미룬다 — 쓰는 중인 기록을 복사하면 마지막 턴이 빠진 사본으로 `--resume` 한다. 복사가 하나라도 실패하면 그 에이전트는 두고 다음에 다시 본다.
   */
  returnMigratedCustomAgentsHome(onlySessionId?: string): number {
    let moved = 0;
    const only = onlySessionId === undefined ? undefined : this.sessionCwds.get(onlySessionId);
    const entries: [string, string][] = onlySessionId === undefined ? [...this.sessionCwds] : only ? [[onlySessionId, only]] : [];
    for (const [sessionId, cwd] of entries) {
      const agent = this.agents.get(sessionId);
      if (!agent?.customCreated || !cwd) continue;
      const subs = subAgentManager.getAllSubs(agent.id);
      if (subs.some((s) => s.status === 'active' || subAgentManager.isSubRunning(s.id))) continue;
      const transcriptIds = [...new Set(subs.flatMap((s) => [s.sessionId, s.agentViewSessionId]).filter((id): id is string => Boolean(id)))];
      const home = this.customAgentHomeFor(cwd, transcriptIds);
      if (!home) continue;
      try {
        for (const id of transcriptIds) carrySessionJsonlTo(home, id);
      } catch (err) {
        logger.warn(`Custom agent return deferred (transcript copy failed): agentId=${agent.id} ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      this.sessionCwds.set(sessionId, home);
      this.agentWorktreeReadCounts.delete(sessionId);
      moved += 1;
      logger.info(`Custom agent returned from worktree: agentId=${agent.id} from="${cwd}" to="${home}"`);
    }
    if (moved > 0) this.bumpMutationVersion();
    return moved;
  }

  /**
   * 커스텀 에이전트가 돌아갈 프로젝트 뿌리. 그대로 둘 것이면 null.
   * 커스텀은 언제나 프로젝트 뿌리에서 만들어지므로 하위 폴더 cwd 는 이주의 흔적이다. 워크트리 뿌리는 그 안에서 만든 에이전트(Agent Lab 등)와 겉모습이 같아,
   * 탭 기록이 부모 프로젝트 자리에 있을 때만(= 거기서 돌다 옮겨 왔다) 돌아간다.
   */
  private customAgentHomeFor(cwd: string, transcriptIds: readonly string[]): string | null {
    const proj = this.getProjectForCwd(cwd);
    if (!proj) return null;
    const host = proj.parentProjectPath ? this.projects.get(normalize(proj.parentProjectPath)) : proj;
    if (!host) return null;
    const cwdKey = normalize(cwd);
    if (!proj.parentProjectPath) return cwdKey === normalize(proj.path) ? null : host.path;
    // 진짜 워크트리 뿌리가 아니면(하위 폴더·첫 스윕 전에 남은 옛 하위 폴더 프로젝트·죽은 워크트리) 이주의 흔적이다.
    if (detectWorktree(cwdKey)?.worktreeRoot !== cwdKey) return host.path;
    return transcriptIds.some((id) => hasSessionJsonlAt(host.path, id)) ? host.path : null;
  }

  /** 폴더 → `.git` 파일(linked 워크트리·서브모듈 표식)이 있는가. 훅마다 같은 폴더를 stat 하지 않게 잠깐 둔다(뒤늦게 만든 워크트리도 TTL 뒤 보인다). */
  private gitFileMarkers = new Map<string, { marked: boolean; at: number }>();
  private static readonly GIT_FILE_MARKER_TTL_MS = 10_000;
  private static readonly GIT_FILE_MARKERS_MAX = 4_096;

  /**
   * 파일 경로가 아직 등록 안 된 살아 있는 git 워크트리 안이면 그 뿌리(git 이 준 실제 표기). 경로 패턴 밖이라 문자열로는 못 알아봐,
   * 등록된 일반 프로젝트 안에서만 `.git` 파일을 찾아 올라간 뒤 git 으로 확인한다(서브모듈도 `.git` 파일이라 git 판정이 거른다).
   */
  private unregisteredGitWorktreeRootFor(filePath: string, isDirectory: boolean): string | null {
    const owner = this.getProjectForCwd(filePath);
    if (!owner || owner.parentProjectPath) return null;
    const ownerKey = normalize(owner.path);
    const now = Date.now();
    let dir = normalize(isDirectory ? filePath : path.posix.dirname(filePath.replace(/\\/g, '/')));
    while (dir.startsWith(`${ownerKey}/`)) {
      let hit = this.gitFileMarkers.get(dir);
      if (!hit || now - hit.at > ProjectGraph.GIT_FILE_MARKER_TTL_MS) {
        let marked = false;
        try { marked = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isFile() ?? false; } catch { /* 파일 경로·권한 — 표식 없음 */ }
        hit = { marked, at: now };
        this.gitFileMarkers.set(dir, hit);
        capMapSize(this.gitFileMarkers, ProjectGraph.GIT_FILE_MARKERS_MAX);
      }
      if (hit.marked) {
        const wt = detectWorktree(dir);
        if (wt && wt.worktreeRoot === dir) {
          const rootPath = wt.worktreeRootPath ?? dir;
          return isLiveWorktreeDir(rootPath) ? rootPath : null;
        }
      }
      dir = path.posix.dirname(dir);
    }
    return null;
  }

  /** cwd → 가장 깊이 매치하는 ProjectInfo (worktree와 부모가 모두 매치되면 worktree 우선). 없으면 null. */
  private getProjectForCwd(cwd: string): ProjectInfo | null {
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

  /**
   * 워크트리 이주: 워크트리 안 파일을 만지면 그리로 옮긴다(같은 root repo 면 WT A→B 도). 자기 워크트리 안 작업은 재이주 ❌(thrash).
   * 트리거: write/edit 1회, read 는 WORKTREE_READ_MIGRATION_THRESHOLD 회. 이주했으면 true.
   */
  private maybeMigrateAgentToWorktree(sessionId: string, agentId: string, filePath: string, toolName: string): boolean {
    const currentCwd = this.sessionCwds.get(sessionId);
    if (!currentCwd) return false;
    const currentProject = this.getProjectForCwd(currentCwd);
    if (!currentProject) return false;
    // 파일 경로의 소속 프로젝트 — 워크트리가 아니면 무시
    const targetProject = this.getProjectForCwd(filePath);
    if (!targetProject || !targetProject.parentProjectPath) return false;
    // 같은 root repo 안에서만(부모는 자기 path, 워크트리는 parentProjectPath 가 root).
    const currentRoot = normalize(currentProject.parentProjectPath ?? currentProject.path);
    if (currentRoot !== normalize(targetProject.parentProjectPath)) return false; // 다른 repo 워크트리 → 무관
    // 이미 그 워크트리 안(자기 워크트리 내부 작업)이면 재이주 안 함 — 단방향 락 대체, thrash 방지.
    if (normalize(targetProject.path) === normalize(currentProject.path)) return false;

    const targetKey = normalize(targetProject.path);
    const isReadOnly = READ_TOOLS.has(toolName);

    if (!isReadOnly) {
      this.executeWorktreeMigration(sessionId, agentId, targetProject);
      return true;
    }

    // read 계열 누적
    let counts = this.agentWorktreeReadCounts.get(sessionId);
    if (!counts) {
      counts = new Map();
      this.agentWorktreeReadCounts.set(sessionId, counts);
    }
    const next = (counts.get(targetKey) ?? 0) + 1;
    counts.set(targetKey, next);
    if (next >= ProjectGraph.WORKTREE_READ_MIGRATION_THRESHOLD) {
      this.executeWorktreeMigration(sessionId, agentId, targetProject);
      return true;
    }
    return false;
  }

  /**
   * 이주 — 이전 위치에서 만지던 노드·엣지를 지우지 않고 워크트리 namespace 로 옮긴다(작업 흔적이 보여야 한다). 이미 namespace 된 노드는 옮기지 않는다(이중 prefix).
   * 단독 ref 는 re-key·재부착·엣지 remap, 공유 ref 는 남의 화면을 지키려 제자리에 두고 이 에이전트 ref 만 끊는다.
   */
  private executeWorktreeMigration(sessionId: string, agentId: string, target: ProjectInfo): void {
    const prevCwd = this.sessionCwds.get(sessionId) ?? '';
    this.sessionCwds.set(sessionId, target.path);
    this.agentWorktreeReadCounts.delete(sessionId);

    const worktreeBubbleKey = normalize(target.path);
    const wtPrefix = `wt${hashString(worktreeBubbleKey).toString(36)}__`;

    this.carryAgentNodesToWorktree(agentId, worktreeBubbleKey, wtPrefix, target.name);

    logger.info(
      `Agent migrated to worktree: session=${sessionId.slice(0, 8)} ` +
      `agentId=${agentId} from="${prevCwd}" to="${target.path}"`,
    );
    dbg('agent.migrate.worktree', { sessionId, agentId, from: prevCwd, to: target.path });
  }

  /**
   * 단독 ref 는 re-key — nodes/topLevelPaths/childrenMap/satelliteMap/nodeAgentRefs/nodeProjectNames + 엣지 id 를 모두 고친다. 공유 ref 는 이 에이전트만 빠진다.
   * worktree/root 타입·이미 wt 접두가 붙은 키는 대상이 아니다.
   */
  private carryAgentNodesToWorktree(agentId: string, worktreeBubbleKey: string, wtPrefix: string, projectName: string): void {
    const ownedKeys: string[] = [];
    for (const [nodePath, refs] of this.nodeAgentRefs) {
      if (refs.has(agentId)) ownedKeys.push(nodePath);
    }
    if (ownedKeys.length === 0) return;

    const idMap = new Map<string, string>();
    const otherActive = this.getActiveAgentIds(agentId);

    // 깊은 키부터 처리해야 부모를 처리할 때 자식이 이미 새 키로 바뀐 상태가 보장된다 (childrenMap 일관성).
    ownedKeys.sort((a, b) => b.split('/').length - a.split('/').length);

    for (const oldKey of ownedKeys) {
      const refs = this.nodeAgentRefs.get(oldKey);
      if (!refs) continue;
      const node = this.nodes.get(oldKey);

      // 비rekey 대상: 노드가 이미 사라졌거나 worktree/root/이미 namespaced
      const isAlreadyNamespaced = /^wt[0-9a-z]+__/.test(oldKey);
      const isExtKey = oldKey.startsWith('__ext__') || /^wt[0-9a-z]+__ext__/.test(oldKey);
      const skipRekey =
        !node ||
        node.bubbleType === 'worktree' ||
        node.bubbleType === 'root' ||
        isAlreadyNamespaced ||
        isExtKey;

      if (skipRekey) {
        // 단순 ref/edge 정리만
        refs.delete(agentId);
        if (refs.size === 0) this.nodeAgentRefs.delete(oldKey);
        continue;
      }

      // 활성 에이전트 기준 unique 판정 — idle 한 과거 에이전트의 잔여 ref 는 carry 에 영향 안 줌.
      // 같은 파일을 다른 ACTIVE 에이전트도 만지는 경우만 "공유" 로 판정해 carry 스킵(다른 에이전트 캔버스 보존).
      let sharedWithActive = false;
      for (const otherId of refs) {
        if (otherId !== agentId && otherActive.has(otherId)) {
          sharedWithActive = true;
          break;
        }
      }
      if (sharedWithActive) {
        refs.delete(agentId);
        continue;
      }

      // 단독 ref → re-key
      const newKey = `${wtPrefix}${oldKey}`;
      const newId = node!.bubbleType === 'file'
        ? `file-${hashString(`${this.nodeScope()}::${newKey}`)}`
        : `folder-${hashString(`${this.nodeScope()}::${newKey}`)}`;
      const oldId = node!.id;

      // nodes Map 이전
      this.nodes.delete(oldKey);
      node!.path = newKey;
      node!.id = newId;
      this.nodes.set(newKey, node!);
      idMap.set(oldId, newId);

      // nodeAgentRefs 이전
      this.nodeAgentRefs.delete(oldKey);
      this.nodeAgentRefs.set(newKey, new Set([agentId]));
      // §5.1 #2-1 (B) — 이번 턴 장부도 새 키로(그 에이전트 단독 버블이라 그 에이전트의 장부만 본다).
      const turn = this.agentTurnNodes.get(agentId);
      if (turn?.delete(oldKey)) turn.add(newKey);

      // topLevelPaths: 마스터 top-level 이었으면 worktree children 으로 이전
      const wasTopLevel = this.topLevelPaths.has(oldKey);
      if (wasTopLevel) {
        this.topLevelPaths.delete(oldKey);
        this.registerChild(worktreeBubbleKey, newKey);
      }

      // childrenMap: 부모의 children set 안의 oldKey → newKey 치환
      for (const [, childSet] of this.childrenMap) {
        if (childSet.has(oldKey)) {
          childSet.delete(oldKey);
          childSet.add(newKey);
        }
      }
      // 자기 자신이 부모로서 가진 children 컬렉션도 키 이전
      const ownChildren = this.childrenMap.get(oldKey);
      if (ownChildren) {
        this.childrenMap.delete(oldKey);
        this.childrenMap.set(newKey, ownChildren);
      }

      // satelliteMap: 부모 키로 가진 sats 이전 + 다른 부모의 sats set 안의 oldKey → newKey
      const ownSats = this.satelliteMap.get(oldKey);
      if (ownSats) {
        this.satelliteMap.delete(oldKey);
        this.satelliteMap.set(newKey, ownSats);
      }
      for (const [, satSet] of this.satelliteMap) {
        if (satSet.has(oldKey)) {
          satSet.delete(oldKey);
          satSet.add(newKey);
        }
      }

      // nodeProjectNames 이전 → worktree project 로 갱신
      this.nodeProjectNames.delete(oldKey);
      this.nodeProjectNames.set(newKey, projectName);
    }

    // 엣지 id remap (mainEdges + innerEdges)
    if (idMap.size > 0) {
      this.mainEdges.remapIds(idMap);
      this.innerEdges.remapIds(idMap);
    }

    // 공유 노드들의 엣지 cleanup (이 에이전트만 ref 에서 제거 — 다른 에이전트가 살아있으면 idle 안 됨)
    this.mainEdges.removeAgentRefs(agentId, otherActive);
    this.innerEdges.removeAgentRefs(agentId, otherActive);

    logger.info(`Carried ${idMap.size} unique nodes + ${ownedKeys.length - idMap.size} shared cleared for agent=${agentId} → worktree=${projectName}`);
    dbg('agent.carry.worktree', {
      agentId,
      worktreeBubbleKey,
      projectName,
      ownedTotal: ownedKeys.length,
      uniqueRekeyed: idMap.size,
      sharedCleared: ownedKeys.length - idMap.size,
    });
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
    for (const bubble of this.playBubbles.values()) {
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
      const key = ProjectGraph.rootKeyFor(info.name);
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

  private bashEntryKey(sessionId: string, toolUseId: string, subAgentId?: string): string {
    return JSON.stringify([sessionId, subAgentId, toolUseId]);
  }

  private dropBashHistory(sessionId: string): void {
    for (const entry of this.bashHistory.get(sessionId) ?? []) {
      this.bashEntryIndex.delete(this.bashEntryKey(sessionId, entry.id, entry.subAgentId));
    }
    this.bashHistory.delete(sessionId);
    this.reconcileCommandAppActivity();
  }

  private boundCommandActivity(): void {
    const removed = trimCommandActivity(this.bashHistory);
    for (const { sessionId, entry } of removed) {
      const key = this.bashEntryKey(sessionId, entry.id, entry.subAgentId);
      if (this.bashEntryIndex.get(key) === entry) this.bashEntryIndex.delete(key);
      const list = this.bashHistory.get(sessionId);
      if (list) this.bashHistoryViewCache.delete(list);
    }
    if (removed.length) this.reconcileCommandAppActivity();
  }

  private reconcileCommandAppActivity(): void {
    if (!this.commandAppKeys?.size) return;
    const runningIds = new Set<string>();
    for (const list of this.bashHistory.values()) for (const entry of list) {
      if (entry.status === 'running') for (const id of entry.appNodeIds ?? []) runningIds.add(id);
    }
    for (const key of this.commandAppKeys) {
      const node = this.nodes.get(key);
      if (node?.status === 'active' && !runningIds.has(node.id)) node.status = 'idle';
    }
  }

  /** Load-time migration also applies the new cap; live inserts only inspect this small index. */
  private boundCommandAppNodes(): void {
    this.commandAppKeys = new Set<string>();
    const groups = new Map<string, Array<{ key: string; node: BubbleData }>>();
    for (const [key, node] of this.nodes) {
      if (!node.commandApp) continue;
      this.commandAppKeys.add(key);
      const project = this.nodeProjectNames.get(key) ?? '';
      const group = groups.get(project) ?? [];
      group.push({ key, node });
      groups.set(project, group);
    }
    for (const group of groups.values()) {
      let excess = group.length - COMMAND_ACTIVITY_LIMITS.appsPerProject;
      if (excess <= 0) continue;
      const candidates = group.filter(({ node }) => !node.preservePinned && !node.pinned && node.status !== 'active')
        .sort((a, b) => (a.node.lastActivity ?? 0) - (b.node.lastActivity ?? 0));
      for (const { key, node } of candidates) {
        if (excess-- <= 0) break;
        this.removeBubble(node.id);
        this.commandAppKeys.delete(key);
      }
    }
  }

  /** 명령 앱 버블의 노드 키 — 탭 프로젝트와 앱 id 로 짓는다(같은 앱이라도 탭마다 따로다). */
  private commandAppKey(projectName: string, targetId: string): string {
    return `__special__commandapp__${hashString(JSON.stringify([projectName, targetId]))}`;
  }

  /**
   * 명령 앱 버블 하나를 그 에이전트에 잇는다 — 자리가 꽉 찼으면 가장 식은 것을 비키고, 자리가 없으면(전부 고정·작업 중) null.
   * 훅 경로(`routeCommandApps`)와 §5.4 #36 (H) ①-2 다시 보기가 **같은 함수**를 탄다.
   * §5.1 — 같은 탭에 이름이 같은 앱 버블이 있으면 그 버블을 쓴다(옛 기록의 키·다른 실행 경로로 와도 둘째 버블을 세우지 않는다).
   */
  private upsertCommandAppNode(
    agent: BubbleData,
    requestedKey: string,
    target: CommandAppTarget,
    projectName: string,
    toolName: string,
    isRunning: (node: BubbleData) => boolean,
  ): BubbleData | null {
    if (this.commandAppKeys === null) {
      this.commandAppKeys = new Set([...this.nodes].filter(([, node]) => node.commandApp).map(([k]) => k));
    }
    let key = requestedKey;
    let node = this.nodes.get(key);
    const siblings: Array<{ key: string; node: BubbleData }> = [];
    if (!node) {
      for (const existingKey of this.commandAppKeys) {
        const existing = this.nodes.get(existingKey);
        if (!existing) { this.commandAppKeys.delete(existingKey); continue; }
        if (this.nodeProjectNames.get(existingKey) === projectName) siblings.push({ key: existingKey, node: existing });
      }
      const group = commandAppGroupKey(target);
      const same = siblings.find(({ node: item }) => item.commandApp && commandAppGroupKey(item.commandApp) === group);
      if (same) ({ key, node } = same);
    }
    if (!node) {
      if (siblings.length >= COMMAND_ACTIVITY_LIMITS.appsPerProject) {
        const oldest = siblings.filter(({ node: item }) => !item.preservePinned && !item.pinned && item.status !== 'active')
          .sort((a, b) => (a.node.lastActivity ?? 0) - (b.node.lastActivity ?? 0))[0];
        // Every visible seat may be pinned or working. The command still lives in Bash history.
        if (!oldest) return null;
        this.removeBubble(oldest.node.id);
        this.nodeProjectNames.delete(oldest.key);
        this.commandAppKeys.delete(oldest.key);
      }
      node = {
        id: `command-app-${hashString(`${this.nodeScope()}::${key}`)}`,
        path: key, label: target.name, bubbleType: 'bash', status: 'idle', activity: 0,
        commandApp: target,
      };
      this.nodes.set(key, node);
      this.commandAppKeys.add(key);
      this.nodeProjectNames.set(key, projectName);
      this.topLevelPaths.add(key);
    }
    node.commandApp = mergeCommandAppTarget(node.commandApp, target);
    node.label = target.name;
    node.lastTool = toolName;
    node.lastActivity = Date.now();
    node.activity += 1;
    node.status = isRunning(node) ? 'active' : 'idle';
    this.addAgentRef(key, agent.id);
    this.mainEdges.upsert(agent.id, agent, node, toolName, agent.id);
    return node;
  }

  /** Command targets reuse normal graph persistence and edges; no extra activity store. */
  private routeCommandApps(agent: BubbleData, payload: HookEventPayload, entry: BashEntry): void {
    if (!entry.apps?.length) return;
    // Tools may execute in an external engine/install directory. Keep those calls
    // attached to their owning session's project while preserving the actual cwd.
    const projectName = this.resolveOwnerTabProjectName(payload.cwd)
      ?? this.resolveOwnerTabProjectName(this.sessionCwds.get(payload.session_id));
    if (!projectName) return;
    // 한 명령이 같은 앱을 두 번 불러도(`Build.bat … && UnrealEditor.exe …`) 버블 하나에 한 번만 센다.
    const targets = new Map<string, CommandAppTarget>();
    for (const target of entry.apps) {
      const group = commandAppGroupKey(target);
      targets.set(group, mergeCommandAppTarget(targets.get(group), target));
    }
    const ids: string[] = [];
    for (const target of targets.values()) {
      const node = this.upsertCommandAppNode(
        agent,
        this.commandAppKey(projectName, target.id),
        target,
        projectName,
        payload.tool_name ?? 'Bash',
        // A second command may still be running against the same app.
        (app) => entry.status === 'running' || [...this.bashHistory.values()].some((list) => list.some((other) =>
          other !== entry && other.status === 'running' && other.appNodeIds?.includes(app.id))),
      );
      if (node && !ids.includes(node.id)) ids.push(node.id);
    }
    entry.appNodeIds = ids;
    const list = this.bashHistory.get(payload.session_id);
    if (list) this.bashHistoryViewCache.delete(list);
    this.boundCommandActivity();
  }

  /** Bash 명령을 히스토리에 기록 / output 매칭 */
  getSessionShellHistory(sessionId: string): readonly BashEntry[] {
    return this.bashHistory.get(sessionId) ?? [];
  }

  private recordBashEntry(payload: HookEventPayload, subAgentId?: string): BashEntry | undefined {
    // §3.6 — `PostToolUseFailure` 도 사후로 센다 — 아니면 같은 tool_use_id 로 사전 엔트리가 또 생겨 중복된다.
    const isPost = isPostToolPhase(payload);
    const toolUseId = payload.tool_use_id;
    const sid = payload.session_id;
    const key = toolUseId ? this.bashEntryKey(sid, toolUseId, subAgentId) : undefined;
    const existing = key ? this.bashEntryIndex.get(key) : undefined;
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // §5.1 #1-1 (C) — 이력의 cwd·앱 감지의 기준은 그 명령이 시작될 때의 폴더다(사후 이벤트의 cwd 는 그 명령의 cd 뒤다).
    const cwd = this.shellStartCwdFor(payload);

    if (isPost) {
      const output = extractBashOutput(payload.tool_response);
      let updated: BashEntry | undefined;
      // PostToolUse → 기존 엔트리에 output 매칭
      if (existing) {
        const matches = !command || command.slice(0, COMMAND_ACTIVITY_LIMITS.commandChars) === existing.command;
        const status = matches ? bashProcedureOutcome(payload) : 'running';
        const { exitCode: _exit, interrupted: _interrupted, declined: _declined, ...prior } = existing;
        updated = boundedBashEntry({ ...prior, output, status, ...(matches ? shellResultDetails(payload) : {}),
          ...(status !== 'running' ? { endedAt: existing.endedAt ?? Date.now() } : {}),
        });
        if (updated.output === existing.output && updated.status === existing.status && updated.endedAt === existing.endedAt &&
            updated.exitCode === existing.exitCode && updated.interrupted === existing.interrupted && updated.declined === existing.declined) {
          updated = undefined;
        } else {
          const list = this.bashHistory.get(sid);
          const index = list?.indexOf(existing) ?? -1;
          if (list && index >= 0) { list[index] = updated; this.bashHistoryViewCache.delete(list); }
          if (key) this.bashEntryIndex.set(key, updated);
        }
      } else if (command) {
        // Some adapters report only completion. Keep it without inventing a start time.
        const status = bashProcedureOutcome(payload);
        updated = boundedBashEntry({ id: toolUseId ?? `bash-${Date.now()}-${hashString(command)}`,
          command, output, timestamp: Date.now(), cwd, status, ...(subAgentId ? { subAgentId } : {}), ...shellResultDetails(payload),
          ...(status !== 'running' ? { endedAt: Date.now() } : {}),
          apps: detectCommandApps(command, { cwd, platform: HOST_PLATFORM }),
        });
        let list = this.bashHistory.get(sid);
        if (!list) { list = []; this.bashHistory.set(sid, list); }
        list.unshift(updated);
        if (key) this.bashEntryIndex.set(key, updated);
      }
      // run_in_background 응답에서 shell_id + output 경로 파싱 → 파일 감시 시작
      if (payload.tool_input?.['run_in_background'] === true) {
        this.attachBackgroundShell(payload);
      }
      // §7.11 — 끝난 Bash 의 명령어·출력에 찍힌 루프백 주소도 훑는다(background 밖의 서버 회수).
      this.sniffLoopbackServers(payload, output);
      this.boundCommandActivity();
      return updated;
    }

    // PreToolUse → 새 엔트리 생성
    if (!command || existing) return;

    const turnId = subAgentId ? subAgentManager.getCurrentTurnId(subAgentId) : undefined;
    const entry: BashEntry = boundedBashEntry({
      id: toolUseId ?? `bash-${Date.now()}-${hashString(command)}`,
      command,
      timestamp: Date.now(),
      startedAt: Date.now(),
      cwd,
      status: 'running',
      ...(subAgentId ? { subAgentId } : {}),
      ...(turnId ? { turnId } : {}),
      apps: detectCommandApps(command, { cwd, platform: HOST_PLATFORM }),
    });

    let list = this.bashHistory.get(sid);
    if (!list) { list = []; this.bashHistory.set(sid, list); }
    list.unshift(entry);
    if (key) {
      this.bashEntryIndex.set(key, entry);
    }
    this.boundCommandActivity();

    // §7.11 — ServerEntry 는 port 가 확정됐을 때만 등록(1:1). 포트 추출 3단계(extractPort → InlineEval → ScriptFile)는 PreToolUse Bash 특수도구 블록과 같아야 1:1 이 안 깨진다.
    // probe 명령은 단축 경로를 건너뛴다.
    if (payload.tool_input?.['run_in_background'] === true && !isProbeCommand(command)) {
      const sessionCwd = cwd;
      const port = extractPort(command)
        ?? extractPortFromInlineEval(command)
        ?? extractPortFromScriptFile(command, sessionCwd);
      if (port !== undefined) {
        this.registerServerPort(sid, command, port, undefined, undefined, entry.id);
      } else {
        logger.info(`Server registration deferred (no inline port; watcher will probe): "${command.slice(0, 80)}"`);
      }
    }
    return entry;
  }

  /**
   * §7.11 — 지금 열려 있는 프로젝트 루트 목록 공급자. manager 가 **지연 평가**로 물려준다
   * (인스턴스가 서는 시점엔 아직 자기 자신도 목록에 없어, 값으로 받으면 늘 비어 있다).
   */
  private knownProjectRootsProvider?: () => readonly string[];

  /** manager 전용 — 열린 프로젝트 루트 목록 공급자 등록. */
  setKnownProjectRootsProvider(fn: () => readonly string[]): void {
    this.knownProjectRootsProvider = fn;
  }

  /** 이 그래프가 그리는 프로젝트 경로들(루트 + 등록된 프로젝트). */
  private ownProjectRoots(): string[] {
    const out: string[] = [];
    if (this.root) out.push(this.root);
    for (const p of this.projects.keys()) {
      if (!out.some((o) => samePath(o, p))) out.push(p);
    }
    return out;
  }

  /** 지금 열려 있는 **다른** 프로젝트 경로들 — 전체 목록에서 우리 것을 뺀 나머지. */
  private foreignProjectRoots(): string[] {
    const known = this.knownProjectRootsProvider?.() ?? [];
    if (known.length === 0) return [];
    const own = this.ownProjectRoots();
    return known.filter((r) => !own.some((o) => samePath(o, r)));
  }

  /** 포트 소유 조회 주입점(기본은 실제 OS `readPortOwnership`). `platform` 인자와 같은 이유 — 세 OS 판정을 단위 테스트로 지나가야 한다. */
  private portOwnershipLookup?: PortOwnershipLookup;

  /** 위 주입점 설정(테스트 전용 — 프로덕션 경로는 기본 조회를 쓴다). */
  setPortOwnershipLookup(fn: PortOwnershipLookup): void {
    this.portOwnershipLookup = fn;
  }

  /** 주소 미상 옛 주입점 — 주소를 가르지 않는 시험용 다리(`singleProcessOwnership`). */
  setPortOriginLookup(fn: (p: number) => Promise<ProcessStartInfo | null>): void {
    this.portOwnershipLookup = async (p) => singleProcessOwnership(await fn(p));
  }

  /** 포트의 소유 사실. 조회가 던지면 판정 불가(`null`) — 막지도 걷지도 않는다. */
  private async portOwnershipOf(port: number): Promise<PortOwnership | null> {
    try {
      return await (this.portOwnershipLookup ?? readPortOwnership)(port);
    } catch {
      return null;
    }
  }

  /** §7.11 / §3.5 — 이 주소를 이 캔버스 위성으로 둬도 되는가(생성 입구 전부, sweep 은 `judgeIframeSatellite` 를 묶어 쓴다). 다른 탭이 없으면 조회 없이 `keep`. */
  private async judgeIframeUrl(
    url: string,
    port: number,
    evidence: ServerEvidence,
    satellitePath: string,
  ): Promise<IframeVerdict> {
    const foreignRoots = this.foreignProjectRoots();
    if (foreignRoots.length === 0) return { action: 'keep', origin: 'unresolved' };
    const ownRoots = this.ownProjectRoots();
    const verdict = judgeIframeSatellite({
      url,
      ownership: await this.portOwnershipOf(port),
      evidence,
      boundPids: this.iframeBoundPids.get(satellitePath),
      ownRoots,
      foreignRoots,
      platform: HOST_PLATFORM,
    });
    if (verdict.action !== 'reject' && verdict.bindPids) this.bindIframeListenerPids(satellitePath, verdict.bindPids);
    return verdict;
  }

  /** `launch` 증거를 그 리스너 pid 에 묶는다(처음 본 것 / 재기동으로 바뀐 것). */
  private bindIframeListenerPids(satellitePath: string, pids: number[]): void {
    this.iframeBoundPids.set(satellitePath, pids);
    capMapSize(this.iframeBoundPids, SESSION_KEYED_MAP_MAX);
  }

  /** "우리가 방금 띄웠다" 기록을 새로 세운다(PreToolUse·watcher·rehydrate·respawn). */
  private noteIframeLaunchClaim(satellitePath: string): void {
    this.iframeLaunchClaims.set(satellitePath, { at: Date.now(), seenAlive: false });
    capMapSize(this.iframeLaunchClaims, SESSION_KEYED_MAP_MAX);
  }

  /** 위성이 사라질 때 그 위성에 딸린 증거 기록도 함께 버린다. */
  private forgetIframeEvidence(satellitePath: string): void {
    this.iframeLaunchClaims.delete(satellitePath);
    this.iframeBoundPids.delete(satellitePath);
  }

  /**
   * 위성의 우리 쪽 증거 — 살아 있는 owning shell 이 있거나 "방금 띄웠다" 기록이 있으면 `launch`.
   * 둘 다 없으면 `observed`(감지·신고·클릭으로 들어왔거나, 셸이 이미 끝난 위성).
   */
  private iframeEvidenceOf(sat: BubbleData, activeShellIds: ReadonlySet<string>): ServerEvidence {
    if (sat.shellId && activeShellIds.has(sat.shellId)) return 'launch';
    return this.iframeLaunchClaims.has(sat.path) ? 'launch' : 'observed';
  }

  /** 판정 중인 새 위성의 포트 표식(+1/-1). */
  private markIframePortPending(port: number, delta: 1 | -1): void {
    const next = (this.pendingIframePorts.get(port) ?? 0) + delta;
    if (next > 0) this.pendingIframePorts.set(port, next);
    else this.pendingIframePorts.delete(port);
  }

  /** 이 포트를 여는 iframe 위성의 주소 호스트(없으면 null) — Stop/Restart·인계가 "그 주소의 리스너"를 고른다. */
  private previewHostForPort(port: number): string | null {
    for (const agent of this.agents.values()) {
      for (const s of agent.persistSatellites ?? []) {
        if (s.bubbleType !== 'iframe' || iframePortKey(s.url) !== String(port)) continue;
        const host = urlHostname(s.url);
        if (host) return host;
      }
    }
    return null;
  }

  /**
   * §7.11 / §3.5 — Stop/Restart 가 죽여도 되는 범위. 한 포트에 주인이 둘이면(옆 vite `[::1]`, 우리 `::`) 포트 킬이 남의 서버까지 내린다 —
   * 위성 주소로 닿는 리스너만(`host`), 그게 다른 열린 프로젝트 것이면 안 죽인다(`foreign`). 위성 없는 entry 는 포트 전체.
   */
  async serverControlScope(serverId: string): Promise<{ host?: string; foreign: boolean } | null> {
    let entry: ServerEntry | undefined;
    for (const entries of this.runningServers.values()) {
      entry = entries.find((e) => e.id === serverId);
      if (entry) break;
    }
    if (!entry) return null;
    if (entry.port === undefined) return { foreign: false };
    const port = entry.port;
    const host = this.previewHostForPort(port) ?? (entry.reportedOnly ? urlHostname(entry.command) : null);
    const foreignRoots = this.foreignProjectRoots();
    if (foreignRoots.length === 0) return { ...(host ? { host } : {}), foreign: false };
    const ownRoots = this.ownProjectRoots();
    const ownership = await this.portOwnershipOf(port);
    // 호스트를 모르면(위성 없는 entry) 포트의 리스너 전부를 본다 — 하나라도 남의 것이면 죽이지 않는다.
    const origin = !ownership || ownership.listeners.length === 0
      ? 'unresolved'
      : host
        ? originForHost(ownership, host, ownRoots, foreignRoots, HOST_PLATFORM)
        : originOfListeners(ownership, ownership.listeners, ownRoots, foreignRoots, HOST_PLATFORM);
    if (origin === 'foreign') {
      logger.warn(`Server control refused (port ${String(port)}): the listener belongs to another open project`);
    }
    return { ...(host ? { host } : {}), foreign: origin === 'foreign' };
  }

  /**
   * §7.11 / §3.5 — 프리뷰 탭이 불러오기 직전에 묻는다: 탭은 공유되고 스냅샷은 구독 프로젝트만 실어, 그새 B 가 같은 주소를 잡으면 A 의 탭에 B 화면이 뜬다.
   * 위성이 살아 있으면 위성 주소가 기준(옮겼으면 `follow`), `judgeIframeTab` 이 남의 것이라 하면 별칭 또는 `block`. 다른 탭이 없으면 통과.
   */
  async checkIframeTab(satelliteId: string | null, url: string): Promise<IframeTabVerdict> {
    const target = (satelliteId ? this.iframeSatelliteUrl(satelliteId) : null) ?? url;
    const pass = (): IframeTabVerdict => (target === url ? { action: 'show' } : { action: 'follow', url: target });
    const port = iframePortKey(target);
    const foreignRoots = this.foreignProjectRoots();
    if (port === null || foreignRoots.length === 0) return pass();
    const verdict = judgeIframeTab({
      url: target,
      ownership: await this.portOwnershipOf(Number(port)),
      ownRoots: this.ownProjectRoots(),
      foreignRoots,
      platform: HOST_PLATFORM,
    });
    if (verdict.action === 'show') return pass();
    if (verdict.action === 'block') logger.debug(`iframe tab held back (port ${port}): the address reaches another open project's server`);
    return verdict;
  }

  /** 이 그래프의 iframe 위성 주소(위성 id 로). 없으면 null. */
  private iframeSatelliteUrl(satelliteId: string): string | null {
    for (const agent of this.agents.values()) {
      for (const s of agent.persistSatellites ?? []) {
        if (s.id === satelliteId && s.bubbleType === 'iframe' && s.url) return s.url;
      }
    }
    return null;
  }

  /** Manager용: 이 경로가 이 그래프가 그리는 프로젝트(루트 + 등록된 프로젝트) 중 하나인가. */
  ownsProjectPath(projectPath: string): boolean {
    return this.ownProjectRoots().some((p) => samePath(p, projectPath));
  }

  /**
   * §7.11 감지 폴백 — 끝난 Bash 의 명령어·출력에 찍힌 루프백 주소로 프리뷰를 만든다(이미 떠 있던 서버엔 붙을 셸이 없지만 확인차 친 `curl` 주소가 곧 응답한 서버다).
   * `isProbeCommand` 제외를 적용하지 않는다(셸 등록 가드일 뿐). 위성만 만들고 entry 는 신고 전용(`ensureReportedServerEntry`).
   * 오탐 문: ① 우리 포트 제외 ② 실응답(`isPortAlive` + `resolvePreviewUrl`) ③ (세션,포트) TTL ④ 프로젝트 격리(`observed` 판정 — 없으면 grep 출력의 주소로 남의 프리뷰가 선다). 지운 프리뷰는 되살리지 않는다.
   */
  private sniffLoopbackServers(payload: HookEventPayload, output: string): void {
    const sessionId = payload.session_id;
    if (!this.agents.has(sessionId)) return;
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // 우리 자신을 띄우는 명령(runapp 등)이 연 포트는 사용자의 서버가 아니다.
    if (isVibisualLauncherCommand(command)) return;

    // 출력이 먼저다 — 명령어에 적힌 주소보다 "실제로 응답을 받아 찍힌 주소"가 더 믿을 만하다.
    const candidates = [
      ...extractLoopbackUrls(stripAnsi(output), LOOPBACK_SNIFF_URLS_PER_BASH),
      ...extractLoopbackUrls(command, LOOPBACK_SNIFF_URLS_PER_BASH),
    ];
    if (candidates.length === 0) return;

    const now = Date.now();
    let picked = 0;
    const seenPorts = new Set<number>();
    for (const rawUrl of candidates) {
      if (picked >= LOOPBACK_SNIFF_URLS_PER_BASH) break;
      const parsed = parseLoopbackUrl(rawUrl);
      if (!parsed) continue;
      const { port } = parsed;
      if (seenPorts.has(port)) continue;
      seenPorts.add(port);
      if (isVibisualOwnPort(port)) continue;

      // (세션,포트) TTL 문 — 에이전트는 Bash 를 수백 번 돌린다. 이 문이 없으면 같은 주소에
      // 매번 TCP+HTTP probe 를 날려 세션이 길수록 조용히 느려진다.
      const gateKey = `${sessionId}|${String(port)}`;
      const last = this.loopbackSniffProbedAt.get(gateKey);
      if (last !== undefined && now - last < LOOPBACK_SNIFF_PROBE_TTL_MS) continue;
      this.loopbackSniffProbedAt.set(gateKey, now);
      capMapSize(this.loopbackSniffProbedAt, SESSION_KEYED_MAP_MAX);
      picked += 1;

      void isPortAlive(port).then(async (alive) => {
        if (!alive || !this.agents.has(sessionId)) return;
        // 주운 주소를 그대로 열지 않는다 — 에이전트가 확인차 친 API 경로면 그 서버의 정문으로
        // 접는다(`resolvePreviewUrl`). `/game.html` 처럼 응답이 문서면 경로는 그대로 살아남는다.
        const servingUrl = await resolvePreviewUrl(rawUrl);
        if (!servingUrl || !this.agents.has(sessionId)) return;
        // fromNewBash=false — 새로 띄운 게 아니라 관찰이다(지운 프리뷰가 curl 에 되살아나지 않게). ④ 격리는 위성 입구의 `observed` 판정이 한다.
        this.createIframeSatellite(sessionId, command, port, undefined, output || undefined, false, servingUrl, {
          evidence: 'observed',
          onPlaced: (url) => {
            this.ensureReportedServerEntry(sessionId, url, port);
            this.onSnapshotChange?.();
          },
        });
      }).catch(() => { /* probe 실패 — 표시 전용이라 조용히 무시 */ });
    }
  }

  /** §7.11 — shellWatcher 가 잡은 포트의 ServerEntry 생성·백필(1:1, port 필수). */
  private ensureServerEntryForShell(
    sessionId: string,
    toolUseId: string | undefined,
    command: string,
    shellId: string,
    outputFile: string | undefined,
    port: number,
  ): void {
    this.registerServerPort(sessionId, command, port, shellId, outputFile, toolUseId);
  }

  /**
   * §7.11 — (sessionId, shellId?, port) 단위 등록·백필, port 필수. 한 셸이 여러 포트를 열면 포트마다 entry — iframe 위성과 1:1.
   * @returns 새 entry 면 true, 기존 entry 백필이면 false.
   */
  private registerServerPort(
    sessionId: string,
    command: string,
    port: number,
    shellId: string | undefined,
    outputFile: string | undefined,
    toolUseId: string | undefined,
  ): boolean {
    let servers = this.runningServers.get(sessionId);
    if (!servers) { servers = []; this.runningServers.set(sessionId, servers); }

    // §7.11 — 같은 포트의 신고 전용 entry 를 승격한다(신고 → watcher 순서에서 둘로 갈라지지 않게).
    const promoted = this.promoteReportedServerEntry(command, port, shellId, outputFile);
    if (promoted) return false;

    const baseId = toolUseId ?? (shellId ? `bg-${shellId}` : `cmd-${hashString(command)}`);
    const idFor = (p: number): string => `${baseId}__p${p}`;

    // 같은 셸/명령에 속하는 entry 판정 — 중복 판정 공통 술어
    const sameShell = (s: ServerEntry): boolean =>
      (shellId !== undefined && s.shellId === shellId)
      || (toolUseId !== undefined && (s.id === baseId || s.id.startsWith(`${baseId}__p`)))
      || (s.shellId === undefined && s.command === command);

    // 같은 port 의 기존 entry → 메타 백필 (신규 아님)
    const samePort = servers.find((s) => s.port === port && sameShell(s));
    if (samePort) {
      if (shellId && !samePort.shellId) samePort.shellId = shellId;
      if (outputFile && !samePort.outputFile) samePort.outputFile = outputFile;
      samePort.alive = true;
      return false;
    }

    // 새 포트 entry
    servers.push({
      id: idFor(port), command, port,
      startedAt: Date.now(), alive: true, shellId, outputFile,
    });
    logger.info(`Server registered (port ${port}): "${command.slice(0, 80)}"`);
    return true;
  }

  /** §7.11 — 신고 위성의 짝 entry 를 보장한다(포트당 1행 — 있으면 그대로). 기동 명령을 몰라 `reportedOnly`, `command` 엔 표시용 URL. */
  private ensureReportedServerEntry(sessionId: string, url: string, port: number): void {
    for (const entries of this.runningServers.values()) {
      if (entries.some((e) => e.port === port)) return;
    }
    let servers = this.runningServers.get(sessionId);
    if (!servers) { servers = []; this.runningServers.set(sessionId, servers); }
    const id = `report-${hashString(`${sessionId}#${port}`)}__p${port}`;
    servers.push({
      id,
      command: url,
      port,
      startedAt: Date.now(),
      alive: true,
      reportedOnly: true,
    });
    this.bumpMutationVersion();
    logger.info(`Server registered from agent report (port ${port}): ${url.slice(0, 80)}`);
    // §7.11 포트 인계 — 살아 있을 때 기동 명령을 못 읽으면 Stop 뒤엔 어디에도 없어 Start 가 영영 안 열린다. 실패는 조용히, 결과는 화면에 반영한다(버튼·툴팁).
    void this.takeoverServerEntry(id).then(() => this.onSnapshotChange?.()).catch(() => { /* 표시 전용 */ });
  }

  /**
   * §7.11 포트 인계 — `reportedOnly` entry 의 기동 명령을 OS 프로세스 테이블에서 읽어 승격한다. 살아 있을 때만 읽혀 신고 직후·Stop 직전·Restart 때 부른다.
   * 못 읽으면 `takeoverFailed` 만 세우고 아무것도 죽이지 않는다.
   * @returns 승격했으면 true.
   */
  async takeoverServerEntry(serverId: string): Promise<boolean> {
    let target: ServerEntry | undefined;
    for (const entries of this.runningServers.values()) {
      target = entries.find((e) => e.id === serverId);
      if (target) break;
    }
    if (!target || target.reportedOnly !== true || target.port === undefined) return false;

    // §7.11 / §3.5 — 위성이 여는 주소로 **닿는 리스너**에서 읽는다. 한 포트에 주인이 둘이면
    //   (옆 프로젝트 vite 가 `[::1]`, 우리 서버가 `::`) 먼저 읽힌 pid 가 남의 서버일 수 있다.
    const host = this.previewHostForPort(target.port) ?? urlHostname(target.command) ?? undefined;
    const taken = await takeoverPortCommand(target.port, process.platform, host);
    // await 사이에 Stop/제거로 entry 가 사라졌을 수 있어 다시 찾는다.
    let live: ServerEntry | undefined;
    for (const entries of this.runningServers.values()) {
      live = entries.find((e) => e.id === serverId);
      if (live) break;
    }
    if (!live) return false;
    if (!taken) {
      if (live.takeoverFailed !== true) { live.takeoverFailed = true; this.bumpMutationVersion(); }
      return false;
    }
    live.command = taken.command;
    if (taken.cwd) live.cwd = taken.cwd;
    live.pid = taken.pid;
    live.reportedOnly = undefined;
    live.takeoverFailed = undefined;
    this.bumpMutationVersion();
    logger.info(`Server entry taken over (port ${String(live.port)}) via ${taken.via}: "${taken.command.slice(0, 80)}"`);
    return true;
  }

  /**
   * §7.11 — 같은 포트의 `reportedOnly` entry 를 감지된 명령으로 승격.
   * @returns 승격했으면 true(호출자는 새 entry 를 만들지 않는다).
   */
  private promoteReportedServerEntry(
    command: string,
    port: number,
    shellId: string | undefined,
    outputFile: string | undefined,
  ): boolean {
    for (const entries of this.runningServers.values()) {
      const reported = entries.find((e) => e.port === port && e.reportedOnly === true);
      if (!reported) continue;
      reported.command = command;
      if (shellId) reported.shellId = shellId;
      if (outputFile) reported.outputFile = outputFile;
      reported.alive = true;
      reported.reportedOnly = undefined;
      // §7.11 포트 인계 — 인계 실패 표식도 함께 지운다. 명령을 알아낸 이상 "읽지 못했다" 툴팁이
      // 남아 있으면 열린 버튼 위에 틀린 설명이 붙는다.
      reported.takeoverFailed = undefined;
      this.bumpMutationVersion();
      logger.info(`Server entry promoted (port ${port}): "${command.slice(0, 80)}"`);
      return true;
    }
    return false;
  }

  /**
   * §7.11 — 에이전트 신고(`POST /api/agent-iframe`) URL 로 위성을 만든다(주 경로). listen 확인 뒤에만, boot race 는 재시도로 흡수, 같은 서버는 포트로 합친다.
   * @returns 세션 해석 + URL 파싱이 되면 true(위성은 비동기로 선다).
   */
  reportIframeFromAgent(agentId: string, rawUrl: string): boolean {
    const sessionId = this.findSessionByAgentId(agentId);
    if (!sessionId) return false;
    let parsed: URL;
    try { parsed = new URL(rawUrl); } catch { return false; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const port = parsed.port
      ? parseInt(parsed.port, 10)
      : (parsed.protocol === 'https:' ? 443 : 80);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;

    const tryCreate = (retriesLeft: number): void => {
      void isPortAlive(port).then(async (alive) => {
        // await 중 세션이 사라졌을 수 있어 재확인
        if (!this.agents.has(sessionId)) return;
        // listen 만으론 부족 — URL 이 2xx/3xx 를 줄 때만 만든다(포트는 살아도 404 인 경우). 접속되는 이름으로 바꿔 묻는다 — Windows Vite 는 `::1` 에만 묶여 `127.0.0.1` 만 물으면 죽었다고 본다.
        // 응답한 주소를 위성에 싣는다. 프리뷰는 API 응답이 아니라 서버 화면이다(shared `previewUrlForServer`).
        const servingUrl = alive ? await resolvePreviewUrl(rawUrl) : null;
        if (!this.agents.has(sessionId)) return; // HTTP probe await 사이 재확인
        if (servingUrl) {
          // §7.11 프로젝트 격리 — 신고·클릭이라도 **다른 열린 프로젝트 안에서 도는 서버**는
          // 이 캔버스의 것이 아니다. 그 서버를 보려면 그 프로젝트 탭에서 열면 된다. 판정은 위성
          // 입구 한 곳이 `observed` 증거로 한다(그 주소가 실제로 닿는 리스너로 가른다).
          this.createIframeSatellite(sessionId, servingUrl, port, undefined, undefined, true, servingUrl, {
            evidence: 'observed',
            // §7.11 — 짝 ServerEntry 가 없으면 IframeServerCard 의 Restart/Stop 이 꺼진다.
            onPlaced: (url) => {
              this.ensureReportedServerEntry(sessionId, url, port);
              this.onSnapshotChange?.();
            },
            onRejected: () => {
              logger.info(`agent-iframe: 이 프로젝트의 서버라는 판정이 서지 않음 — 위성 생성 보류 (${rawUrl.slice(0, 80)})`);
            },
          });
        } else if (retriesLeft > 0) {
          setTimeout(() => tryCreate(retriesLeft - 1), 1500);
        } else {
          const why = alive ? `url 404/에러 응답` : `port ${port} not alive`;
          logger.info(`agent-iframe: ${why} — 위성 생성 보류 (${rawUrl.slice(0, 80)})`);
        }
      }).catch(() => { /* probe 실패 — 조용히 무시 */ });
    };
    tryCreate(3);
    return true;
  }

  /**
   * agent.persistSatellites 에 iframe 위성을 만든다.
   * @param fromNewBash true 면 dismissed 를 풀고 다시 만든다(Bash 로 새로 띄움), false 면 dismissed 포트는 건너뛴다.
   * §7.11 / §3.5 — 입구는 여기 하나다. 다른 탭이 열려 있으면 새 위성은 `judgeIframeUrl` 뒤에 선다.
   * 짝 entry 는 `gate.onPlaced` 에서 — 판정이 비동기라 바로 등록하면 거절된 위성의 entry 가 남는다.
   */
  private createIframeSatellite(
    sessionId: string,
    command: string,
    port: number,
    shellId?: string,
    logText?: string,
    fromNewBash = false,
    /** §7.11 — 신고된 정확한 URL(경로·쿼리). 있으면 기본 `http://localhost:{port}` 대신 쓴다. */
    displayUrl?: string,
    /** §7.11 / §3.5 — 증거 종류(생략 = `launch`: 우리 셸 경로) + 짝 ServerEntry 등록 자리. */
    gate: IframeSatelliteGate = {},
  ): void {
    const iframeKey = `__special__iframe__${sessionId}__${port}`;
    const agent = this.agents.get(sessionId);
    if (!agent) return;
    // 사용자가 지웠고 새 Bash 도 아니면 재생성 금지 — 판정 전에 본다(조회 비용도 아낀다).
    if (!fromNewBash && this.dismissedIframes.get(sessionId)?.has(port)) return;

    const evidence = gate.evidence ?? 'launch';
    const exists = agent.persistSatellites?.some((s) => s.path === iframeKey) === true;
    // 이미 있는 위성은 생사 sweep 이 같은 판정으로 돌본다 — 셸 경로는 수 초마다 이 자리를 지나므로
    // 여기서 다시 묻지 않는다. 다른 탭이 없으면 가를 대상이 없다.
    if (exists || this.foreignProjectRoots().length === 0) {
      this.placeIframeSatellite(sessionId, command, port, shellId, logText, fromNewBash, displayUrl, evidence, gate);
      return;
    }

    const url = displayUrl ?? `http://localhost:${port}`;
    this.markIframePortPending(port, 1);
    void this.judgeIframeUrl(url, port, evidence, iframeKey)
      .then((verdict) => {
        if (verdict.action === 'reject') {
          const why = verdict.origin === 'foreign' ? '다른 프로젝트의 서버' : '이 프로젝트의 서버라는 판정이 서지 않음';
          logger.info(`iframe 위성 보류(§3.5, port ${String(port)}): ${why} — ${url}`);
          gate.onRejected?.();
          return;
        }
        if (!this.agents.has(sessionId)) return; // 판정 await 사이 재확인
        if (verdict.action === 'repoint') {
          logger.info(`iframe 위성 주소 교정(§3.5, port ${String(port)}): ${url} → ${verdict.url} — 원래 주소는 다른 프로젝트의 서버에 닿는다`);
        }
        const finalUrl = verdict.action === 'repoint' ? verdict.url : displayUrl;
        this.placeIframeSatellite(sessionId, command, port, shellId, logText, fromNewBash, finalUrl, evidence, gate);
        this.onSnapshotChange?.();
      })
      .catch(() => { /* 판정 실패 — 표시 전용이라 조용히 무시 */ })
      .finally(() => { this.markIframePortPending(port, -1); });
  }

  /** 판정 뒤(또는 필요 없을 때) 위성을 세운다. 서 있게 되면 `gate.onPlaced` 를 부른다. */
  private placeIframeSatellite(
    sessionId: string,
    command: string,
    port: number,
    shellId: string | undefined,
    logText: string | undefined,
    fromNewBash: boolean,
    displayUrl: string | undefined,
    evidence: ServerEvidence,
    gate: IframeSatelliteGate,
  ): void {
    const iframeKey = `__special__iframe__${sessionId}__${port}`;

    const agent = this.agents.get(sessionId);
    if (!agent) return;

    const dismissedPorts = this.dismissedIframes.get(sessionId);
    if (fromNewBash) {
      // 새 Bash 서버 시작 → 이전 Delete 기록 해제
      dismissedPorts?.delete(port);
    } else if (dismissedPorts?.has(port)) {
      // 사용자가 지웠고 새 Bash도 아니면 재생성 금지
      return;
    }
    // §3.5 — 우리 셸이 방금 띄웠다는 기록. owning shell 이 붙기 전(PreToolUse)에도 우리 서버로 읽힌다.
    if (evidence === 'launch' && fromNewBash) this.noteIframeLaunchClaim(iframeKey);

    if (!agent.persistSatellites) agent.persistSatellites = [];

    // 이미 있으면 serverKind 만 다시 본다. sweep 호출(fromNewBash=false)은 status/iframeAlive 를 켜지 마라 — dim 된 죽은 위성이 깨어 10초 주기로 깜빡인다.
    const existing = agent.persistSatellites.find((s) => s.path === iframeKey);
    if (existing) {
      if (fromNewBash) {
        existing.status = 'active';
        existing.lastActivity = Date.now();
        existing.iframeAlive = true;
      }
      if (shellId && !existing.shellId) existing.shellId = shellId;
      if (logText && existing.serverKind !== 'frontend') {
        existing.serverKind = detectServerKind(command, logText);
      }
      // §7.11 — 경로 있는 신고 URL 이 오면 표시 URL 을 그것으로 바꾼다. 같은 URL 의 다른 에이전트 iframe 은 이 에이전트로 옮긴다.
      if (displayUrl && displayUrl !== existing.url) {
        this.applyIframeDisplayUrl(sessionId, existing, displayUrl, port, evidence);
      } else if (existing.url) {
        this.dedupeIframeSatellitesByUrl(existing.url, sessionId);
      }
      gate.onPlaced?.(existing.url ?? displayUrl ?? `http://localhost:${port}`);
      return;
    }

    const kind = detectServerKind(command, logText);
    const url = displayUrl ?? `http://localhost:${port}`;

    agent.persistSatellites.push({
      id: `special-${hashString(iframeKey)}`,
      label: `localhost:${port}`,
      bubbleType: 'iframe',
      path: iframeKey,
      status: 'active',
      activity: 1,
      lastActivity: Date.now(),
      url,
      serverKind: kind,
      shellId,
      iframeAlive: true,
    });

    logger.info(`iframe satellite created: ${url} (${kind}) → Bash ${sessionId} shell=${shellId ?? '-'}`);
    // 같은 URL을 가진 다른 에이전트의 iframe은 제거 (가장 최근 실행한 이 에이전트만 유지)
    this.dedupeIframeSatellitesByUrl(url, sessionId);
    gate.onPlaced?.(url);
  }

  /** §7.11 / §3.5 — 다른 탭이 열려 있고 호스트 별칭이 바뀌면 판정 뒤에 바꾼다 — sweep 이 옮겨 둔 `127.0.0.1` 을 `localhost` 신고가 도로 남의 화면으로 돌리지 않게. 경로만 살린다. */
  private applyIframeDisplayUrl(
    sessionId: string,
    sat: BubbleData,
    displayUrl: string,
    port: number,
    evidence: ServerEvidence,
  ): void {
    if (this.foreignProjectRoots().length === 0 || urlHostname(sat.url) === urlHostname(displayUrl)) {
      sat.url = displayUrl;
      this.dedupeIframeSatellitesByUrl(displayUrl, sessionId);
      return;
    }
    const satEvidence: ServerEvidence = this.iframeLaunchClaims.has(sat.path) ? 'launch' : evidence;
    void this.judgeIframeUrl(displayUrl, port, satEvidence, sat.path)
      .then((verdict) => {
        if (verdict.action === 'reject') return;
        const next = verdict.action === 'repoint' ? verdict.url : displayUrl;
        // 판정 await 사이 위성이 지워졌으면 건드리지 않는다.
        if (this.agents.get(sessionId)?.persistSatellites?.includes(sat) !== true || sat.url === next) return;
        sat.url = next;
        this.dedupeIframeSatellitesByUrl(next, sessionId);
        this.onSnapshotChange?.();
      })
      .catch(() => { /* 표시 전용 */ });
  }

  /** 같은 URL 위성이 여러 에이전트에 있으면 keepSessionId 것(없으면 가장 최근 것)만 남긴다. */
  private dedupeIframeSatellitesByUrl(url: string, keepSessionId?: string): void {
    // §7.11 — 포트로 맞춘다(문자열 일치 ❌) — 신고(`127.0.0.1:8777/page.html`)와 감지(`localhost:8777`)가 같은 서버를 다르게 적어 중첩 버블이 생긴다. 한 프로젝트 안에서 포트는 서버 하나다.
    const wantedPort = iframePortKey(url);
    if (wantedPort === null) return;
    // 대상 수집 — (sessionId, index, lastActivity)
    const candidates: { sessionId: string; index: number; lastActivity: number }[] = [];
    for (const [sid, agent] of this.agents) {
      if (!agent.persistSatellites) continue;
      agent.persistSatellites.forEach((sat, idx) => {
        if (sat.bubbleType === 'iframe' && iframePortKey(sat.url) === wantedPort) {
          candidates.push({ sessionId: sid, index: idx, lastActivity: sat.lastActivity ?? 0 });
        }
      });
    }
    if (candidates.length <= 1) return;

    // keeper 결정
    let keeper: { sessionId: string; index: number } | null = null;
    if (keepSessionId && candidates.some((c) => c.sessionId === keepSessionId)) {
      keeper = candidates.find((c) => c.sessionId === keepSessionId) ?? null;
    } else {
      const latest = candidates.reduce((a, b) => (a.lastActivity >= b.lastActivity ? a : b));
      keeper = latest;
    }
    if (!keeper) return;

    // keeper 이외 제거 — 인덱스 영향 방지 위해 세션별로 역순 제거
    const toRemoveBySession = new Map<string, number[]>();
    for (const c of candidates) {
      if (c.sessionId === keeper.sessionId && c.index === keeper.index) continue;
      let arr = toRemoveBySession.get(c.sessionId);
      if (!arr) { arr = []; toRemoveBySession.set(c.sessionId, arr); }
      arr.push(c.index);
    }
    for (const [sid, indices] of toRemoveBySession) {
      const agent = this.agents.get(sid);
      if (!agent?.persistSatellites) continue;
      indices.sort((a, b) => b - a);
      for (const idx of indices) agent.persistSatellites.splice(idx, 1);
    }
    logger.info(`iframe dedup: url=${url} kept on session=${keeper.sessionId.slice(0, 8)}, removed ${candidates.length - 1} duplicate(s)`);
  }

  /** 모든 iframe 위성에 대해 URL 단위 dedup (rehydrate 후 일괄 정리용) */
  dedupeAllIframeSatellites(): void {
    const urls = new Set<string>();
    for (const agent of this.agents.values()) {
      for (const sat of agent.persistSatellites ?? []) {
        if (sat.bubbleType === 'iframe' && sat.url) urls.add(sat.url);
      }
    }
    for (const url of urls) this.dedupeIframeSatellitesByUrl(url);
  }

  /** 스냅샷 변경 콜백 설정 (비동기 감시 이벤트에서 broadcast 트리거용) */
  setOnSnapshotChange(cb: () => void): void {
    this.onSnapshotChange = cb;
  }

  /** PostToolUse Bash run_in_background 응답에서 shell_id + output 경로 추출 후 감시 시작 */
  private attachBackgroundShell(payload: HookEventPayload): void {
    const responseText = extractBashOutput(payload.tool_response);
    const parsed = responseText ? parseBackgroundShellResponse(responseText) : null;
    if (!parsed) {
      // §7.11 — CLI 의 run_in_background Bash 는 tool_response 에 출력 경로 텍스트 없이 `backgroundTaskId` + 빈 stdout 만 줘 파싱이 실패한다.
      // 경로는 세션 JSONL 의 tool_result 에 있어 rehydrateBackgroundShells 에 맡긴다(안 하면 `npm run dev` 류에 위성이 안 선다).
      // `backgroundTaskId` 를 게이트로 두지 마라 — 판·스폰 경로마다 달라 위성을 못 얻는다. JSONL flush 레이스로 2s 뒤 1회 더(멱등), 주기 rehydrateAllBackgroundShells 가 마저 메운다.
      const sessionId = payload.session_id;
      const cwd = this.sessionCwds.get(sessionId) ?? payload.cwd;
      if (cwd) {
        void this.rehydrateBackgroundShells(sessionId, cwd);
        setTimeout(() => {
          const cwdRetry = this.sessionCwds.get(sessionId) ?? cwd;
          void this.rehydrateBackgroundShells(sessionId, cwdRetry).then(() => { this.onSnapshotChange?.(); });
        }, 2000);
      }
      return;
    }

    const sessionId = payload.session_id;
    const toolUseId = payload.tool_use_id;
    const command = typeof payload.tool_input?.['command'] === 'string'
      ? payload.tool_input['command'] as string
      : '';

    // §7.11 — 자체 런처(scripts/runapp.mjs 등)는 감지 제외 — 출력이 앱 자신의 로그라 모든 포트를 서버로 등록한다.
    if (isVibisualLauncherCommand(command)) return;

    // §7.11 — probe 명령(curl/wget/nc)은 건너뛴다 — 등록하면 죽은 entry 가 좀비로 남는다.
    if (isProbeCommand(command)) return;

    // 이미 서버로 등록된 엔트리가 있으면 shellId/outputFile 백필
    const servers = this.runningServers.get(sessionId);
    if (servers) {
      const target = servers.find((s) =>
        (toolUseId && s.id === toolUseId) || (!s.shellId && s.command === command),
      );
      if (target) {
        target.shellId = parsed.shellId;
        target.outputFile = parsed.outputPath;
      }
    }

    // runserver — 서버가 이미 살아 있으면 spawn 없이 끝나 output 으로 포트를 못 잡는다. 마커 파일의 server/client 포트로 위성을 만든다.
    if (/runserver\.mjs\b/i.test(command)) {
      const sessionCwd = this.sessionCwds.get(sessionId) ?? payload.cwd;
      const marker = readDevServerMarker(sessionCwd);
      if (marker) {
        // §7.11 — 두 포트 각각 등록(1:1). §3.5 — 등록은 위성이 선 뒤에(소속 판정 뒤).
        this.createIframeSatellite(sessionId, command, marker.port, parsed.shellId, undefined, true, undefined, {
          onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, marker.port),
        });
        this.createIframeSatellite(sessionId, command, marker.clientPort, parsed.shellId, 'vite', true, undefined, {
          onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, marker.clientPort),
        });
        return;
      }
    }

    // 명령어에서 포트를 바로 뽑는다(--port= · env · `node -e` · node script.js). isProbeCommand 를 통과한 명령만 온다.
    const cwdForScript = this.sessionCwds.get(sessionId) ?? payload.cwd;
    const inlinePort = extractPort(command)
      ?? extractPortFromInlineEval(command)
      ?? extractPortFromScriptFile(command, cwdForScript);
    if (inlinePort) {
      // §3.5 — 짝 ServerEntry 는 위성이 선 뒤에(다른 탭이 열려 있으면 소속 판정 뒤에) 등록한다.
      this.createIframeSatellite(sessionId, command, inlinePort, parsed.shellId, undefined, true, undefined, {
        onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, inlinePort),
      });
      return;
    }

    // 없으면 output 파일 감시 → 포트 탐지 시 iframe 위성 생성 + ServerEntry 늦은 등록.
    // (포트가 끝내 안 뜨면 ServerEntry 생성 자체가 안 됨 → installer/빌드 걸러짐)
    this.shellWatcher.start(parsed.shellId, parsed.outputPath, (port) => {
      let log = '';
      try { log = fs.readFileSync(parsed.outputPath, 'utf8'); } catch { /* ignore */ }
      this.createIframeSatellite(sessionId, command, port, parsed.shellId, log, true, undefined, {
        // 포트 감지 = 서버 증명 → 엔트리 생성 or port/shellId 백필(§3.5 — 소속 판정을 통과한 뒤에)
        onPlaced: () => {
          this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, port);
          this.onSnapshotChange?.();
        },
      });
    });
  }

  /** KillShell PostToolUse → 매칭되는 iframe 위성 제거 */
  handleKillShell(payload: HookEventPayload): boolean {
    const shellId = typeof payload.tool_input?.['shell_id'] === 'string'
      ? payload.tool_input['shell_id'] as string
      : undefined;
    if (!shellId) return false;

    this.shellWatcher.stop(shellId);

    let removed = false;
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      const before = agent.persistSatellites.length;
      const kept = agent.persistSatellites.filter(
        (s) => !(s.bubbleType === 'iframe' && s.shellId === shellId),
      );
      for (const s of agent.persistSatellites) if (!kept.includes(s)) this.forgetIframeEvidence(s.path);
      agent.persistSatellites = kept;
      if (agent.persistSatellites.length < before) removed = true;
    }
    // ServerEntry 비활성 처리
    for (const entries of this.runningServers.values()) {
      for (const e of entries) {
        if (e.shellId === shellId) e.alive = false;
      }
    }
    if (removed) logger.info(`KillShell: removed iframe satellite for shell=${shellId}`);
    return removed;
  }

  /**
   * §7.11 / §3.5 — 살아 있어도 우리 프로젝트 것이 아니면 걷는다. 저장된 위성은 스스로 낫지 않는다 — shellId 없는 위성은 port-only 라 주인이 서버를 띄워 두는 한 grace 가 안 돈다
   * (실측 2026-09-11: 옆 프로젝트 3456·8080 이 재시작마다 되살아났다). 기준은 생성과 같은 `judgeIframeSatellite`(갈리면 재발). 고정핀은 걷지 않는다(주소 교정은 받는다).
   * 판정 단위는 위성 주소가 닿는 리스너 — 우리 서버에 닿는 별칭이 있으면 `repoint`, 없으면 걷는다.
   * @param activeShellIds 살아 있는 background shell — `launch` 증거의 출처.
   */
  private async evictDisownedIframeSatellites(
    results: readonly { t: { port: number }; portAlive: boolean }[],
    activeShellIds: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    // 다른 프로젝트가 하나도 안 열려 있으면 가를 대상이 없다 — 조회 자체를 건너뛴다.
    const foreignRoots = this.foreignProjectRoots();
    if (foreignRoots.length === 0) return false;

    const livePorts = new Set<number>();
    for (const { t, portAlive } of results) if (portAlive) livePorts.add(t.port);
    if (livePorts.size === 0) return false;

    // 포트당 조회 한 번 — 같은 포트의 위성 여럿이 각자 OS 를 묻지 않게.
    const ownershipByPort = new Map<number, PortOwnership | null>();
    await Promise.all([...livePorts].map(async (p) => { ownershipByPort.set(p, await this.portOwnershipOf(p)); }));
    const ownRoots = this.ownProjectRoots();

    // `iframePortKey` 는 **문자열**을 돌려준다(host alias·경로·쿼리를 접어 주는 대신) —
    // 숫자 집합과 바로 비교하면 영원히 안 맞는다.
    const portOf = (s: BubbleData): number | null => {
      const key = iframePortKey(s.url);
      return key === null ? null : Number(key);
    };

    let changed = false;
    const evictedPorts = new Set<number>();
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      const evicted: BubbleData[] = [];
      for (const s of agent.persistSatellites) {
        if (s.bubbleType !== 'iframe' || !s.url) continue;
        const port = portOf(s);
        if (port === null || !livePorts.has(port)) continue;
        const verdict = judgeIframeSatellite({
          url: s.url,
          ownership: ownershipByPort.get(port) ?? null,
          evidence: this.iframeEvidenceOf(s, activeShellIds),
          boundPids: this.iframeBoundPids.get(s.path),
          ownRoots,
          foreignRoots,
          platform: HOST_PLATFORM,
        });
        if (verdict.action !== 'reject' && verdict.bindPids) this.bindIframeListenerPids(s.path, verdict.bindPids);
        if (verdict.action === 'repoint') {
          logger.info(`iframe 위성 주소 교정(§3.5): ${s.url} → ${verdict.url} — 원래 주소는 다른 프로젝트의 서버에 닿는다`);
          s.url = verdict.url;
          changed = true;
          continue;
        }
        if (verdict.action === 'reject' && s.preservePinned !== true) evicted.push(s);
      }
      if (evicted.length === 0) continue;
      agent.persistSatellites = agent.persistSatellites.filter((s) => !evicted.includes(s));
      changed = true;
      for (const s of evicted) {
        const port = portOf(s);
        if (port !== null) evictedPorts.add(port);
        this.forgetIframeEvidence(s.path);
        logger.info(`iframe 위성 격리 제거(§3.5): 이 프로젝트의 서버가 아님 — ${s.url ?? s.path}`);
      }
    }

    // 짝 entry 도 걷는다 — 같은 포트 위성이 남아 있으면(다른 세션·주소 교정분) 둔다.
    if (evictedPorts.size > 0) {
      const stillOpen = new Set<number>();
      for (const agent of this.agents.values()) {
        for (const s of agent.persistSatellites ?? []) {
          if (s.bubbleType !== 'iframe') continue;
          const port = portOf(s);
          if (port !== null) stillOpen.add(port);
        }
      }
      for (const [sid, entries] of this.runningServers) {
        const kept = entries.filter((e) => e.port === undefined || !evictedPorts.has(e.port) || stillOpen.has(e.port));
        if (kept.length !== entries.length) this.runningServers.set(sid, kept);
      }
    }
    return changed;
  }

  /**
   * 주기 iframe 생사 확인 — 버블은 두고 iframeAlive 만 바꾼다. §3.5 — TCP probe 만이면 남이 같은 포트를 띄울 때 옛 위성이 살아난다:
   * owning shellId 가 이 그래프의 active 셸(sessionCwds + 워커 세션)에 있어야 alive.
   */
  async checkIframesAlive(): Promise<boolean> {
    const targets: { agentSessionId: string; port: number; index: number; shellId?: string; url: string }[] = [];
    for (const [sessionId, agent] of this.agents) {
      if (!agent.persistSatellites) continue;
      agent.persistSatellites.forEach((s, index) => {
        if (s.bubbleType === 'iframe' && s.url) {
          const m = s.url.match(/:(\d+)(?:\/|$)/);
          if (m?.[1]) {
            targets.push({
              agentSessionId: sessionId,
              port: parseInt(m[1], 10),
              index,
              shellId: s.shellId,
              url: s.url,
            });
          }
        }
      });
    }
    if (targets.length === 0) return false;

    // §3.5 — 자기 세션만 훑는다(sweep 당 1회). §7.11 — 대상에 워커 세션을 넣어라 — 커스텀 에이전트 셸 JSONL 은 워커 이름이라 `custom-…` 만 보면 집합이 늘 비어
    // 그 dev server 가 60초 grace 로 지워진다. 생성(rehydrateBackgroundShells)과 스캔 대상은 같이 움직인다.
    const scanTargets = new Map<string, string>(); // 세션id → 그 세션의 cwd
    for (const [sid, cwd] of this.sessionCwds) {
      scanTargets.set(sid, cwd);
      const mapped = this.workerSessionsByOwner.get(sid);
      if (mapped) for (const [ws, wcwd] of mapped) scanTargets.set(ws, wcwd || cwd);
    }

    const activeShellIds = new Set<string>();
    for (const [sid, cwd] of scanTargets) {
      try {
        const jsonlPath = locateTranscript(cwd, sid);
        if (!jsonlPath) continue;
        for (const sh of await followActiveBackgroundShells(jsonlPath)) {
          activeShellIds.add(sh.shellId);
        }
      } catch { /* ignore — 한 세션 스캔 실패가 전체 sweep 을 막지 않게 */ }
    }

    const results = await Promise.all(targets.map(async (t) => ({ t, portAlive: await isPortAlive(t.port) })));
    let changed = false;
    for (const { t, portAlive } of results) {
      const agent = this.agents.get(t.agentSessionId);
      if (!agent?.persistSatellites) continue;
      const target = agent.persistSatellites[t.index];
      if (!target || target.bubbleType !== 'iframe') continue;
      // shellId 가 있으면 owning shell 도 살아야 alive(없는 옛 위성은 port-only).
      const shellOk = t.shellId ? activeShellIds.has(t.shellId) : true;
      const alive = portAlive && shellOk;
      // §3.5 — "우리가 방금 띄웠다" 기록의 수명: 서버가 한 번 살아난 뒤 죽으면 버린다(그 포트에 새로
      //   선 서버는 다시 증명해야 한다). 끝내 안 살아나면 부팅 유예 뒤에 버린다.
      const claim = this.iframeLaunchClaims.get(target.path);
      if (claim) {
        if (portAlive) claim.seenAlive = true;
        else if (claim.seenAlive || Date.now() - claim.at > IFRAME_LAUNCH_CLAIM_BOOT_MS) {
          this.iframeLaunchClaims.delete(target.path);
        }
      }
      if (target.iframeAlive !== alive) {
        target.iframeAlive = alive;
        // SSOT: 생사에 따라 status도 동기화 — 클라는 이 값을 그대로 렌더
        target.status = alive ? 'active' : 'idle';
        if (alive) target.lastActivity = Date.now();
        changed = true;
        const reason = !portAlive ? 'port closed' : !shellOk ? 'owning shell dead' : 'port up + shell alive';
        logger.info(`iframe satellite ${alive ? 'revived' : 'dimmed'} (port ${t.port}, ${reason})`);
      }
      // §7.11 grace 시계 — 죽은 채 처음 본 시각, 살아나면 지운다(이미 false 인 위성도 찍는다).
      if (!alive) {
        if (target.iframeDeadAt === undefined) target.iframeDeadAt = Date.now();
      } else if (target.iframeDeadAt !== undefined) {
        target.iframeDeadAt = undefined;
      }
      // ServerEntry alive 동기화 — 한 port 는 한 process 만 점유 가능하므로
      // 가장 최근 startedAt 1개만 alive=true 로 유지하고 나머지는 dead 처리.
      // (서버 재기동마다 stale entry 가 7개씩 누적되어 "실행 중" 7번 표시되는 버그 방지)
      const sameByPort: ServerEntry[] = [];
      for (const entries of this.runningServers.values()) {
        for (const e of entries) {
          if (e.port === t.port) sameByPort.push(e);
        }
      }
      if (!alive) {
        for (const e of sameByPort) e.alive = false;
      } else {
        sameByPort.sort((a, b) => b.startedAt - a.startedAt);
        sameByPort.forEach((e, i) => { e.alive = i === 0; });
      }
    }

    // §7.11 / §3.5 — **이미 박힌 남의 서버는 여기서 걷힌다.** 생성 문만 고치면 체크포인트에
    //   굳은 위성은 그대로 남는다(바로 아래 URL 정규화가 같은 이유로 서 있는 자리다).
    //   살아 있는 owning shell 집합을 함께 넘긴다 — 우리 셸이 띄운 서버(`launch` 증거)를 가르는 출처다.
    if (await this.evictDisownedIframeSatellites(results, activeShellIds)) changed = true;
    // §7.11 — 옛 감지 폴백이 API 경로(`/api/backtest/state` 등)를 프리뷰 주소로 저장했고 그 문자열은 스스로 안 낫는다 — 살아난 순간 한 번 물어 정문으로 고친다(URL 당 실행당 1회).
    if (await this.normalizeIframePreviewUrls(results)) changed = true;
    // §7.11 1:1 self-healing — `port === undefined` placeholder 와 짝 위성 없는 entry(복원된 옛 것)를 sweep 마다 지운다.
    {
      const iframePorts = new Set<number>();
      for (const agent of this.agents.values()) {
        if (!agent.persistSatellites) continue;
        for (const s of agent.persistSatellites) {
          if (s.bubbleType === 'iframe' && s.url) {
            const m = s.url.match(/:(\d+)(?:\/|$)/);
            if (m?.[1]) iframePorts.add(parseInt(m[1], 10));
          }
        }
      }
      // §3.5 — 소속 판정이 진행 중인 새 위성의 포트는 아직 위성이 없어도 orphan 이 아니다
      //   (짝 entry 가 먼저 선 경로 — PreToolUse 의 `registerServerPort` — 를 판정 도중에 지우지 않게).
      for (const port of this.pendingIframePorts.keys()) iframePorts.add(port);
      for (const [sid, entries] of this.runningServers) {
        const before = entries.length;
        const kept = entries.filter((e) => e.port !== undefined && iframePorts.has(e.port));
        if (kept.length !== before) {
          this.runningServers.set(sid, kept);
          changed = true;
          for (const removed of entries) {
            if (!kept.includes(removed)) {
              logger.info(`ServerEntry orphan removed (no matching iframe): "${removed.command.slice(0, 80)}" (port=${removed.port ?? 'undefined'})`);
            }
          }
        }
      }
    }

    // §7.11 — grace 를 넘긴 죽은 위성과 그 포트의 dead entry 를 지운다. 고정핀은 둔다(IframeServerCard 로 계속 다룬다). 지울 때 forgetPort 해 다시 감지되게 한다.
    const nowMs = Date.now();
    for (const agent of this.agents.values()) {
      if (!agent.persistSatellites) continue;
      const expired = agent.persistSatellites.filter(
        (s) => s.bubbleType === 'iframe'
          && s.iframeAlive === false
          && s.preservePinned !== true
          && s.iframeDeadAt !== undefined
          && nowMs - s.iframeDeadAt > IFRAME_DEAD_GRACE_MS,
      );
      if (expired.length === 0) continue;
      const expiredPorts = new Set<number>();
      for (const s of expired) {
        const m = s.url?.match(/:(\d+)(?:\/|$)/);
        if (m?.[1]) {
          const port = parseInt(m[1], 10);
          expiredPorts.add(port);
          // 서버가 같은 포트로 재시작하면 watcher 가 재감지 → 위성 재등장.
          if (s.shellId) this.shellWatcher.forgetPort(s.shellId, port);
        }
      }
      agent.persistSatellites = agent.persistSatellites.filter((s) => !expired.includes(s));
      changed = true;
      for (const s of expired) {
        this.forgetIframeEvidence(s.path);
        logger.info(`iframe satellite auto-removed (dead > ${IFRAME_DEAD_GRACE_MS}ms): ${s.url ?? s.path}`);
      }
      if (expiredPorts.size > 0) {
        for (const [sid, entries] of this.runningServers) {
          const kept = entries.filter(
            (e) => !(e.port !== undefined && !e.alive && expiredPorts.has(e.port)),
          );
          if (kept.length !== entries.length) this.runningServers.set(sid, kept);
        }
      }
    }

    // 같은 서버 가리키는 중복 entries 머지 (dead entry 는 보존 — Start/Restart UX 위해)
    if (this.dedupRunningServers()) changed = true;
    return changed;
  }

  /** §7.11 — 표시 URL 이 프리뷰로 열 만한지 한 번씩 본다(`resolvePreviewUrl`). 경로 없는 주소·확인한 URL·죽은 위성은 건너뛰어 평소엔 HTTP 를 안 보낸다. */
  private async normalizeIframePreviewUrls(
    results: { t: { agentSessionId: string; index: number; url: string }; portAlive: boolean }[],
  ): Promise<boolean> {
    const now = Date.now();
    const pending: { agentSessionId: string; index: number; url: string }[] = [];
    for (const { t, portAlive } of results) {
      if (!portAlive) continue;
      let pathname = '/';
      try { pathname = new URL(t.url).pathname; } catch { continue; }
      if (pathname === '' || pathname === '/') continue;
      if (this.iframePreviewCheckedAt.has(t.url)) continue;
      // 먼저 표식을 세운다 — sweep 이 겹쳐도 같은 주소를 두 번 묻지 않게.
      this.iframePreviewCheckedAt.set(t.url, now);
      pending.push({ agentSessionId: t.agentSessionId, index: t.index, url: t.url });
    }
    capMapSize(this.iframePreviewCheckedAt, SESSION_KEYED_MAP_MAX);
    if (pending.length === 0) return false;

    const resolved = await Promise.all(
      pending.map(async (t) => ({ t, preview: await resolvePreviewUrl(t.url) })),
    );
    let changed = false;
    for (const { t, preview } of resolved) {
      if (preview === null || preview === t.url) continue;
      const sat = this.agents.get(t.agentSessionId)?.persistSatellites?.[t.index];
      // probe 를 기다리는 사이 위성이 지워졌거나 다른 URL 로 바뀌었으면 건드리지 않는다.
      if (!sat || sat.bubbleType !== 'iframe' || sat.url !== t.url) continue;
      sat.url = preview;
      changed = true;
      logger.info(`iframe preview url normalized: ${t.url} → ${preview}`);
    }
    return changed;
  }

  /** tool_use_id 중복 방지 (Pre + Post 양쪽 모두 기록 방지) */
  private fileEditSeen = new Set<string>();

  /**
   * §2.1 #3 쓰기 축 — Bash diff 합성용 **사전 스냅샷**(`tool_use_id` → 절대경로 → 그때의 디스크 본문).
   * `null` 은 "그때 그 자리에 파일이 없었다(또는 이진이라 못 읽었다)"는 뜻이다.
   */
  private bashWritePre = new Map<string, Map<string, string | null>>();

  /**
   * §2.1 #3 — 셸로 고친 파일의 이력: old/new 가 없어 디스크를 사전·사후로 떠 diff 한다. 내용이 같거나 사전 스냅샷이 없으면 적지 않는다(오탐 · 통째 새 파일로 보임 방지).
   * 중복 키는 `<uid>:<경로>` — uid 만이면 두 번째 파일부터 사라진다.
   */
  private recordBashFileEdits(payload: HookEventPayload): void {
    const uid = payload.tool_use_id;
    if (!uid) return; // 짝을 지을 수 없으면 사전·사후를 이을 방법이 없다.
    const paths = this.bashWritePathsFor(payload);
    if (paths.length === 0) return;

    if (!isPostToolPhase(payload)) {
      const snap = new Map<string, string | null>();
      for (const abs of paths) snap.set(abs, readDiffSideFromDisk(abs, { rejectBinary: true }));
      this.bashWritePre.set(uid, snap);
      // 사후가 영영 오지 않는 경우(중단·크래시·훅 유실)를 위한 안전망 — §3.2.4 F′축.
      capMapSize(this.bashWritePre, BASH_WRITE_PENDING_MAX);
      return;
    }

    const pre = this.bashWritePre.get(uid);
    this.bashWritePre.delete(uid);
    if (!pre) return;
    const sessionCwd = this.sessionCwds.get(payload.session_id);

    for (const absPath of paths) {
      const seenKey = `${uid}:${pathKey(absPath)}`;
      if (this.fileEditSeen.has(seenKey)) continue;
      const after = readDiffSideFromDisk(absPath, { rejectBinary: true });
      if (after === null) continue; // 지워졌거나 이진이라 diff 로 옮길 수 없다.
      const before = pre.get(absPath) ?? '';
      if (before === after) continue; // 안 바뀌었다 — 오탐이거나 no-op 이다.

      this.fileEditSeen.add(seenKey);
      this.appendFileEdit(
        this.canonicalFileKey(normalize(absPath), sessionCwd),
        {
          id: seenKey,
          filePath: absPath.replace(/\\/g, '/'),
          oldString: this.clampDiffSide(before),
          newString: this.clampDiffSide(after),
          timestamp: Date.now(),
        },
        'bash',
        payload.session_id,
      );
    }
  }

  /**
   * §5.26 (C) ② — 덮기 직전 사본(`PreToolUse` 에서만). 경로는 §2.1 #3 쓰기 축 것을 그대로 쓴다(두 벌 ❌).
   * ⚠ 바이트는 저장고가 읽는다 — `readDiffSideFromDisk` 는 이진을 `null` 로 떨구는데 이진이 가장 사본이 필요하다.
   */
  private captureInsurancePreimages(payload: HookEventPayload): void {
    if (payload.hook_event_name !== 'PreToolUse') return;
    const tool = payload.tool_name;
    if (!tool) return;
    const projectName = this.projectNameForSession(payload.session_id, payload.cwd);
    if (!projectName) return; // 프로젝트를 모르면 저장고 자리가 없다

    const targets: string[] = [];
    if (SPECIAL_TOOL_TYPES[tool] === 'bash') {
      targets.push(...this.bashWritePathsFor(payload));
    } else if (EDIT_INPUT_TOOLS.has(tool) && payload.tool_input) {
      const parsed = parseEditToolObject(tool, payload.tool_input);
      if (parsed?.filePath) {
        const norm = normalize(parsed.filePath);
        const cwd = this.sessionCwds.get(payload.session_id) ?? payload.cwd;
        if (isAbsoluteNormalized(norm)) targets.push(norm);
        else if (cwd) targets.push(resolveRelative(cwd, norm));
      }
    }
    if (targets.length === 0) return;

    const agent = this.agents.get(payload.session_id);
    for (const absPath of targets) {
      this.recordFilePreimage({
        projectName,
        sessionId: payload.session_id,
        ...(agent?.id ? { agentId: agent.id } : {}),
        absPath,
        toolName: tool,
        ...(payload.tool_use_id ? { toolUseId: payload.tool_use_id } : {}),
      });
    }
  }

  /**
   * fileEdits 키를 노드 키와 같게 — `routeToolFilePath` 세 갈래(internal 상대경로+wt 접두 · external `__ext__<부모>/<파일>` · 워크트리 세션의 남의 파일 = external+wt 접두)를 따른다.
   * 따로 내면 diff 가 노드에 안 붙는다.
   */
  private canonicalFileKey(absPath: string, sessionCwd?: string): string {
    const norm = normalize(absPath);
    const sessionProject = sessionCwd ? this.projects.get(normalize(sessionCwd)) ?? null : null;
    const isHomeWorktree = !!sessionProject?.parentProjectPath;
    const fileProject = this.getProjectForCwd(norm);

    // 라우팅의 external 갈림(어느 프로젝트에도 없음 · 워크트리 세션이 다른 프로젝트 파일)을 그대로 따른다 — 어긋나면 버블 내용이 비고 체크포인트에서도 버려진다.
    const routedExternal = !fileProject
      || (isHomeWorktree && fileProject.path !== sessionProject!.path);

    if (fileProject && !routedExternal) {
      const rel = this.toRelative(norm, fileProject.path);
      if (rel) {
        // worktree 파일은 부모와 격리하는 네임스페이스 prefix (processInternalFile 5197행과 동일 규칙)
        if (fileProject.parentProjectPath) {
          return `wt${hashString(normalize(fileProject.path)).toString(36)}__${rel}`;
        }
        return rel;
      }
    }

    const wtPrefix = isHomeWorktree
      ? `wt${hashString(normalize(sessionProject!.path)).toString(36)}__`
      : '';
    return this.externalFileNodeKey(norm, wtPrefix);
  }

  /** 외부 파일의 직속 부모 폴더(§2.1). `processExternalFile` 과 `canonicalFileKey` 가 공유한다 — 두 벌이면 키가 어긋난다. */
  private externalParentFolder(normAbs: string): string {
    const folderAbs = path.dirname(normAbs).replace(/\\/g, '/');
    // 의미있는 부모 없음 → 경로 자체를 폴더로 폴백
    if (!folderAbs || folderAbs === '.' || folderAbs === '/') return normAbs;
    return folderAbs;
  }

  /** 외부 파일 위성의 노드 키 — `registerExternalSatellite` 가 실제로 쓰는 키와 같아야 한다. */
  private externalFileNodeKey(normAbs: string, wtPrefix = ''): string {
    return this.externalFolderKey(wtPrefix, `${this.externalParentFolder(normAbs)}/${path.basename(normAbs)}`);
  }

  /**
   * Write diff 한 쪽 본문 대용량 가드 — 초과분은 잘라 표식 추가(스냅샷/메모리 폭증 방지).
   * 본체는 shared `clampEditSide` 한 벌이다 — §5.25 (F) 코덱스 패치 장부가 같은 표식으로 미리 자른다.
   */
  private clampDiffSide(text: string): string {
    return clampEditSide(text, MAX_WRITE_DIFF_BYTES);
  }

  /**
   * 편집 도구 → 수정 기록(Pre/Post, dedup). 입력 모양은 shared `parseEditToolObject` 한 곳(§2.1 #3, 클라 `IDE/diffTool.ts` 와 맞춘다).
   * `MultiEdit` 은 한 줄로 접는다(아니면 한 호출이 `MAX_FILE_EDITS` 를 먹는다). `Write` 의 old 는 PreToolUse 때 디스크에서(못 읽으면 ""). 확장자 필터 없음.
   */
  private recordFileEdit(payload: HookEventPayload): void {
    const tool = payload.tool_name;
    if (!tool || !EDIT_INPUT_TOOLS.has(tool) || !payload.tool_input) return;

    // tool_use_id 중복 방지 (Pre/Post 같은 uid). add 는 엔트리 확정 직전에 — 중도 bail 한
    // Pre 가 후속 Post 를 막지 않도록.
    const uid = payload.tool_use_id;
    if (uid && this.fileEditSeen.has(uid)) return;

    const parsed = parseEditToolObject(tool, payload.tool_input);
    if (!parsed) return;

    const rawPath = parsed.filePath;
    const absPath = normalize(rawPath);
    // 라우팅과 **같은** 세션 cwd 를 쓴다(routeToolFilePath 와 동일 — payload.cwd 폴백 ❌).
    const key = this.canonicalFileKey(absPath, this.sessionCwds.get(payload.session_id));

    const joined = joinEditHunks(parsed.hunks);
    let oldStr = joined.oldString;
    let newStr = joined.newString;

    // Write — 쓰기 직전 디스크 내용(= old). PreToolUse 만 정확(Post 는 이미 덮어쓴 상태라 복구 불가).
    if (parsed.mode === 'create' && payload.hook_event_name === 'PreToolUse') {
      oldStr = readDiffSideFromDisk(rawPath) ?? '';
    }

    oldStr = this.clampDiffSide(oldStr);
    newStr = this.clampDiffSide(newStr);

    // 원본 경로 (forward slash, 원래 대소문자 유지 → VS Code에서 열기용)
    const originalPath = rawPath.replace(/\\/g, '/');

    const entry: FileEdit = {
      id: uid ?? `edit-${Date.now()}`,
      filePath: originalPath,
      oldString: oldStr,
      newString: newStr,
      timestamp: Date.now(),
    };

    if (uid) this.fileEditSeen.add(uid);
    this.appendFileEdit(key, entry, tool.toLowerCase(), payload.session_id);
  }

  /**
   * §5.25 (F) — 프로바이더(코덱스 `apply_patch`) 수정 이력. 버블은 경로만 실린 사후 `Write` 가 세웠고 그건 `recordFileEdit` 이 버려 여기서 붙인다.
   * 키는 같은 `canonicalFileKey`(같은 cwd)로. 본문은 `codexPatchEdits.ts` 가 이미 잘랐다(또 자르면 표식이 둘).
   * @returns 새로 적었으면 true.
   */
  recordProviderFileEdit(
    sessionId: string,
    filePath: string,
    edit: { id: string; oldString: string; newString: string },
  ): boolean {
    if (!filePath || !edit.id || this.fileEditSeen.has(edit.id)) return false;
    if (edit.oldString === edit.newString) return false;
    const key = this.canonicalFileKey(normalize(filePath), this.sessionCwds.get(sessionId));
    this.fileEditSeen.add(edit.id);
    this.appendFileEdit(
      key,
      {
        id: edit.id,
        // 원본 경로(forward slash, 원래 대소문자) — 연필 단추가 에디터에서 그 파일을 연다.
        filePath: filePath.replace(/\\/g, '/'),
        oldString: edit.oldString,
        newString: edit.newString,
        timestamp: Date.now(),
      },
      'apply_patch',
      sessionId,
    );
    return true;
  }

  /** §3.2.3 — 병합창·항목 수·나이·경로 LRU 네 축이 여기 한 곳이다. 훅 편집과 Bash 쓰기가 같은 길을 쓴다(두 벌이면 상한이 어긋난다). */
  private appendFileEdit(key: string, entry: FileEdit, toolLabel: string, writerSessionId?: string): void {
    // §5.1 #3-4 (B) — 수정 이력이 세는 모든 쓰기(편집 도구·셸 쓰기·코덱스 패치)가 지나는 한 곳이라 여기서 쓴 이를 남긴다.
    this.noteFileWriter(key, writerSessionId, entry.timestamp);
    let list = this.fileEdits.get(key);
    if (!list) { list = []; this.fileEdits.set(key, list); }

    // unlimitedFileEdits 노드는 세 축 모두에서 뺀다 — 상한이 사용자 지정을 뒤집지 않게.
    const fileNode = this.nodes.get(key);
    const unlimited = fileNode?.unlimitedFileEdits === true;
    const retention = appStateGetRetention();

    // D축 병합창(§3.2.3) — 연속 수정은 마지막 항목에 합친다(없으면 MAX_FILE_EDITS 가 한 턴에 찬다). oldString 은 처음 것을 둔다.
    // ⚠ head 는 새 객체로 바꾼다 — `fileEditsViewCache` 가 head 참조로 판정해 제자리 수정이면 화면이 안 바뀐다.
    const head = list[0];
    const withinMergeWindow =
      !unlimited
      && retention.fileEditMergeWindowMs > 0
      && head !== undefined
      && head.filePath === entry.filePath
      && entry.timestamp - head.timestamp <= retention.fileEditMergeWindowMs;

    if (withinMergeWindow && head) {
      list[0] = { ...head, newString: entry.newString, timestamp: entry.timestamp };
    } else {
      list.unshift(entry);
    }

    // B축 — 파일당 항목 수 (기존 동작 그대로)
    if (!unlimited && list.length > MAX_FILE_EDITS) {
      list.length = MAX_FILE_EDITS;
    }
    // A축 — 이 파일의 오래된 편집 정리(리스트가 ≤20건이라 뜨거운 경로에서도 싸다)
    if (!unlimited) this.pruneFileEditListByAge(key, list, retention.fileEditRetentionDays);
    // E축 — 편집 이력을 든 **경로 키 개수** 상한(우리에게 없던 축 — 597개까지 늘었던 자리)
    this.enforceFileEditPathCap(retention.maxFileEditPaths);

    logger.debug(`Recorded file ${toolLabel}: ${key} (${list.length} total${withinMergeWindow ? ', merged' : ''})`);
  }

  /** A축(§3.2.3) — 기간 지난 편집을 뒤에서 자른다(최신순). 전부 만료면 키를 지운다(빈 배열은 E축 상한의 헛자리). */
  private pruneFileEditListByAge(key: string, list: FileEdit[], days: number): void {
    if (days <= 0 || list.length === 0) return; // 0 = 무제한
    let keep = list.length;
    while (keep > 0 && isExpiredByDays(list[keep - 1]?.timestamp ?? 0, days)) keep -= 1;
    if (keep === list.length) return;
    if (keep === 0) this.fileEdits.delete(key);
    else list.length = keep;
  }

  /** E축 — 이력을 든 경로 키 수 상한(LRU). `pruneExpired()` 가 비활성이라 산 노드 필터로는 안 준다(실측 597키). */
  private enforceFileEditPathCap(maxPaths: number): void {
    if (maxPaths <= 0 || this.fileEdits.size <= maxPaths) return; // 0 = 무제한
    const candidates: { key: string; lastAt: number }[] = [];
    for (const [k, edits] of this.fileEdits) {
      if (this.nodes.get(k)?.unlimitedFileEdits) continue; // 사용자 명시 보존은 건드리지 않는다
      candidates.push({ key: k, lastAt: edits[0]?.timestamp ?? 0 });
    }
    const overflow = this.fileEdits.size - maxPaths;
    if (overflow <= 0 || candidates.length === 0) return;
    candidates.sort((a, b) => a.lastAt - b.lastAt); // 오래된 것 먼저
    for (let i = 0; i < Math.min(overflow, candidates.length); i += 1) {
      this.fileEdits.delete(candidates[i]?.key ?? '');
    }
  }

  /** §3.2.3 — 이력 전체 정리(부팅 1회 + 보존 설정 변경). 오래 안 건드린 경로는 여기서만 정리된다. 반환값은 저장소 사용량 화면이 쓴다. */
  pruneFileEditRetention(): { removedEdits: number; removedPaths: number } {
    const retention = appStateGetRetention();
    let removedEdits = 0;
    let removedPaths = 0;

    if (retention.fileEditRetentionDays > 0) {
      for (const [k, list] of Array.from(this.fileEdits)) {
        if (this.nodes.get(k)?.unlimitedFileEdits) continue;
        const before = list.length;
        this.pruneFileEditListByAge(k, list, retention.fileEditRetentionDays);
        const after = this.fileEdits.has(k) ? list.length : 0;
        removedEdits += before - after;
        if (!this.fileEdits.has(k)) removedPaths += 1;
      }
    }

    const beforePaths = this.fileEdits.size;
    this.enforceFileEditPathCap(retention.maxFileEditPaths);
    removedPaths += beforePaths - this.fileEdits.size;

    // ⚠ 내부 Map 을 직접 건드렸으므로 스냅샷 캐시를 무효화해야 화면·테스트에 반영된다
    //   (mutationVersion 누락 = "고쳤는데 안 보인다"로 오진하는 자리).
    if (removedEdits > 0 || removedPaths > 0) {
      this.bumpMutationVersion();
      logger.info(`fileEdits retention: removed ${removedEdits} edit(s), ${removedPaths} path(s) — ${this.fileEdits.size} path(s) remain`);
    }
    return { removedEdits, removedPaths };
  }

  /**
   * §9 — 파일별 보정 결과 메모(WeakMap). 매번 새로 만들면 스냅샷마다 전 edit 을 복사한다(실측 1,194건·2.2MB).
   * 엔트리 불변 + 앞 추가·뒤 자르기만이라 (길이, 첫 원소)가 같으면 재사용 — 참조가 남아 클라 structuralShare 도 알아본다.
   */
  private fileEditsViewCache = new WeakMap<
    FileEdit[],
    { len: number; head: FileEdit | undefined; absPath: string; out: FileEdit[] }
  >();

  /**
   * §9 — 키맵 슬라이스 복사본 메모(WeakMap). 원본은 제자리로 바뀌어 그대로 실으면 델타(`encodeSnapshotMessage`)가 변경을 놓치고,
   * 매번 복사하면 델타·`structuralShare` 가 무력해진다(실측 2026-09-02: 941KB 유지율 0%).
   * 무효화는 길이 + 첫·마지막 원소(한쪽에 붙이고 다른 쪽을 자르는 꼴). 원소는 불변 — 고칠 때 새 객체로.
   */
  private sliceCopyCache = new WeakMap<
    readonly unknown[],
    { len: number; head: unknown; tail: unknown; out: readonly unknown[] }
  >();

  /** 안 바뀐 배열은 지난 복사본을 그대로 돌려준다(규약 본문은 `sliceCopyCache` 주석). */
  private stableCopy<T>(src: readonly T[]): T[] {
    const memo = this.sliceCopyCache.get(src);
    if (memo && memo.len === src.length && memo.head === src[0] && memo.tail === src[src.length - 1]) {
      return memo.out as T[];
    }
    const out = [...src];
    this.sliceCopyCache.set(src, { len: src.length, head: src[0], tail: src[src.length - 1], out });
    return out;
  }

  /** 파일별 edit history → file node ID 기준 Record */
  private buildFileEditsRecord(): Record<string, FileEdit[]> {
    const result: Record<string, FileEdit[]> = {};
    for (const [relPath, edits] of this.fileEdits) {
      const node = this.nodes.get(relPath);
      if (!node) continue;
      // filePath 누락된 기존 엔트리 보정 (root + 상대경로).
      // 외부 위성 키는 그 자체가 절대경로를 품고 있어(`[wt…]__ext__<abs>`) root 를 앞에 붙이면
      // 존재하지 않는 경로가 된다 — 접두사를 걷어 낸 뒤쪽이 곧 절대경로다.
      const extAt = relPath.indexOf('__ext__');
      const absPath = extAt >= 0
        ? relPath.slice(extAt + '__ext__'.length)
        : this.root ? `${this.root}/${relPath}` : relPath;
      const memo = this.fileEditsViewCache.get(edits);
      if (
        memo !== undefined &&
        memo.len === edits.length &&
        memo.head === edits[0] &&
        memo.absPath === absPath
      ) {
        result[node.id] = memo.out;
        continue;
      }
      const out = edits.map((e) => ({
        ...e,
        filePath: e.filePath || absPath,
      }));
      this.fileEditsViewCache.set(edits, { len: edits.length, head: edits[0], absPath, out });
      result[node.id] = out;
    }
    return result;
  }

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
  private addAgentRef(nodePath: string, agentId: string, inheritFrom?: string): void {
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

  private recordPreviewSession(nodePath: string, agentId?: string, sessionId?: string): void {
    if (!isPreviewBundleFile(nodePath)) return;
    this.previewInventoryRevision += 1;
    if (!agentId || !sessionId) return;
    const node = this.nodes.get(nodePath);
    if (!node || node.bubbleType !== 'file' || node.previewSessions?.[sessionId] === agentId) return;
    node.previewSessions = { ...node.previewSessions, [sessionId]: agentId };
    this.previewSessionMemo = null;
  }

  private previewSessionMemo: { version: number; at: number; nodeCount: number; owners: Set<string>; state: PreviewSessionState } | null = null;

  private previewSessionState(): PreviewSessionState {
    const now = Date.now();
    const memo = this.previewSessionMemo;
    if (memo && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) return memo.state;
    const owners = new Set<string>();
    for (const agent of this.agents.values()) if (!agent.trashed) owners.add(agent.id);
    if (memo && memo.nodeCount === this.nodes.size && owners.size === memo.owners.size
      && [...owners].every((owner) => memo.owners.has(owner))) {
      memo.version = this.mutationVersion;
      memo.at = now;
      return memo.state;
    }
    const state = buildPreviewSessionState(this.nodes, this.childrenMap, owners, this.nodeAgentRefs);
    this.previewSessionMemo = { version: this.mutationVersion, at: now, nodeCount: this.nodes.size, owners, state };
    return state;
  }

  private previewInventoryRevision = 0;
  private previewInventoryMemo: {
    state: PreviewSessionState; revision: number; version: number; at: number;
    folders: Map<string, Map<string, PreviewInventoryGroup>>;
  } | null = null;

  /**
   * §5.1 #2-1 (B) — 묶음·미리보기 자리에 서는 것: 살아 있고(확인·유휴 TTL 이 걷지 않았다) 아직 확인하지 않은 턴에 쓴 것.
   * 소유 기록만 보면 확인한 지난 턴의 그림까지 묶음에 계속 쌓인다.
   */
  private isLivePreview(key: string): boolean {
    if (!isPreviewBundleFile(key)) return false;
    const node = this.nodes.get(key);
    return node !== undefined && this.isAlive(node) && this.usedInOpenTurn(key);
  }

  private previewInventory(folderPath: string): Map<string, PreviewInventoryGroup> {
    const state = this.previewSessionState();
    const now = Date.now();
    const memo = this.previewInventoryMemo;
    // 살아 있음은 벽시계(TTL)와 턴 장부에 달려 있다 — 판과 시간 상한을 함께 건다(`activeAgentIdSet` 과 같은 규약).
    const folders = memo && memo.state === state && memo.revision === this.previewInventoryRevision
      && memo.version === this.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS
      ? memo.folders : new Map<string, Map<string, PreviewInventoryGroup>>();
    if (!memo || folders !== memo.folders) {
      this.previewInventoryMemo = { state, revision: this.previewInventoryRevision, version: this.mutationVersion, at: now, folders };
    }
    const cached = folders.get(folderPath);
    if (cached) return cached;
    const keys = (ProjectGraph.isRootKey(folderPath)
      ? [...this.topLevelPaths].filter((key) => this.nodes.get(key)?.bubbleType === 'file')
      : [...new Set([...(state.folderFiles.get(folderPath) ?? []), ...(this.satelliteMap.get(folderPath) ?? []), ...(this.externalRollupSatellites.get(folderPath) ?? [])])])
      .filter((key) => this.isLivePreview(key));
    const groups = buildPreviewInventory(keys, this.nodes, state.sessions);
    folders.set(folderPath, groups);
    return groups;
  }

  private previewRepresentativeKeys(folderPath: string): Set<string> {
    const settings = this.nodes.get(folderPath)?.bundleMaxSatellites;
    const keep = new Set<string>();
    for (const [token, group] of this.previewInventory(folderPath)) {
      const configured = settings?.[token] ?? settings?.[group.kind] ?? DEFAULT_MAX_SATELLITES;
      const count = Math.max(BUNDLE_BUBBLE.minMembers, Math.min(SATELLITE_MAX_BOUNDS.MAX, Math.floor(configured)));
      for (const key of group.keys.slice(0, count)) keep.add(key);
    }
    return keep;
  }

  private enrichPreviewMember(folderPath: string, key: string, node: BubbleData): BubbleData {
    const enriched = this.enrichNode(key, node);
    const kind = previewBundleKindOf(key);
    if (!kind) return enriched;
    const counts: Record<string, number> = {};
    const dirs: Record<string, string> = {};
    for (const group of this.previewInventory(folderPath).values()) {
      if (group.kind !== kind) continue;
      counts[group.sessionId] = group.keys.length;
      dirs[group.sessionId] = group.dir;
    }
    enriched.folderNodeId = this.nodes.get(folderPath)?.id;
    enriched.previewSessionCounts = counts;
    enriched.previewSessionDirs = dirs;
    // The '' group already holds every session's files; summing session groups would count shared files twice.
    enriched.folderKindCount = counts[''] ?? 0;
    enriched.folderKindDir = dirs[''] ?? '';
    return enriched;
  }

  getBundleFiles(folderId: string, kind: KindBundleKind, sessionId?: string, page = 0, folderAbsolutePath?: string): BundleFilePage | null {
    const folderPath = [...this.nodes].find(([key, node]) =>
      (FOLDER_BUBBLE_TYPES.has(node.bubbleType) || node.bubbleType === 'root')
      && (folderAbsolutePath
        ? samePath(this.resolveAbsolutePath(key) ?? '', folderAbsolutePath)
        : folderId ? node.id === folderId : ProjectGraph.isRootKey(key)))?.[0];
    if (!folderPath) return null;
    const keys = this.previewInventory(folderPath).get(bundleSatelliteKey(kind, sessionId))?.keys ?? [];
    const lastPage = Math.max(0, Math.ceil(keys.length / BUNDLE_BUBBLE.interiorMax) - 1);
    const actualPage = Math.min(lastPage, Math.max(0, Math.floor(Number.isFinite(page) ? page : 0)));
    const items = keys.slice(actualPage * BUNDLE_BUBBLE.interiorMax, (actualPage + 1) * BUNDLE_BUBBLE.interiorMax)
      .flatMap((key) => {
        const node = this.nodes.get(key);
        return node ? [this.enrichPreviewMember(folderPath, key, node)] : [];
      });
    return { items, total: keys.length, page: actualPage };
  }

  getBundleMembers(ids: readonly string[], kind: KindBundleKind, sessionId?: string): BubbleData[] {
    const requested = new Set(ids);
    const sessions = this.previewSessionState().sessions;
    const found = new Map<string, BubbleData>();
    for (const [key, node] of this.nodes) {
      if (!requested.has(node.id) || node.bubbleType !== 'file' || previewBundleKindOf(key) !== kind) continue;
      const owners = sessions.get(key);
      if (!owners || (sessionId && !owners.includes(sessionId))) continue;
      if (!this.isLivePreview(key)) continue;
      found.set(node.id, this.enrichNode(key, node));
    }
    return [...new Set(ids)].flatMap((id) => {
      const node = found.get(id);
      return node ? [node] : [];
    });
  }

  private backfillPreviewSessions(): void {
    // Only explicit audit ownership can recover a custom agent's past session.
    for (const log of this.auditLogService.getSnapshot()) for (const entry of log.entries) {
      if (!entry.target || !entry.agentId || !entry.subAgentId || entry.decision === 'deny') continue;
      if (!isPreviewBundleFile(entry.target)) continue;
      const key = this.canonicalFileKey(normalize(entry.target), this.sessionCwds.get(entry.sessionId));
      if (this.nodeAgentRefs.get(key)?.has(entry.agentId)) this.recordPreviewSession(key, entry.agentId, entry.subAgentId);
    }
    const knownSessions = new Map<string, string>();
    for (const [session, agent] of this.agents) if (!agent.customCreated) knownSessions.set(agent.id, session);
    for (const [key, refs] of this.nodeAgentRefs) for (const owner of refs) {
      const session = knownSessions.get(owner);
      if (session) this.recordPreviewSession(key, owner, session);
    }
    this.previewSessionMemo = null;
  }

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
  private usedInOpenTurn(nodePath: string): boolean {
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
  private getActiveAgentIds(excludeId: string): Set<string> {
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
  private removeAgentRefs(agentId: string, activeIds?: Set<string>, options: { forget?: boolean; wasActive?: boolean } = {}): void {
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
  private removeAgentRefsPurging(agentId: string, activeIds?: Set<string>): string[] {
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
  private registerSatellite(folderPath: string, filePath: string): void {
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
      ? [...this.nodes.keys()].find((key) => ProjectGraph.isRootKey(key))
      : ProjectGraph.isRootKey(folderPath) ? folderPath : foldCase(folderPath);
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
      const list = this.fileEdits.get(key);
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

  private toRelative(absolutePath: string, root?: string | null): string | null {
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
  private nodeScope(): string {
    return this.root ?? '';
  }

  /** 복원된 구 체크포인트의 미스코프 node id 를 새 스코프 규칙으로 일괄 재해싱.
   *  edges 의 source/target/edgeId 도 맞춰 재작성. root 노드는 이미 프로젝트명 스코프라 건너뜀. */
  private regenerateScopedNodeIds(): void {
    const scope = this.nodeScope();
    if (!scope) return;
    const idMap = new Map<string, string>();
    for (const [key, node] of this.nodes) {
      if (ProjectGraph.isRootKey(key)) continue;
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
    for (const entries of this.bashHistory.values()) for (const entry of entries) {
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
        this.commandAppKeys?.delete(key);
        this.nodeProjectNames.delete(key);
        this.topLevelPaths.delete(key);
        this.nodeAgentRefs.delete(key);
        this.existenceMissCount.delete(key);
      }
      // 남는 버블의 실행 경로·프로젝트를 다시 앞에 두되 그림 출처는 모은 것 가운데 가장 확실한 것.
      keep.node.commandApp = mergeCommandAppTarget(app, keep.node.commandApp!);
    }

    // 옛 기록은 같은 앱을 여러 키로 적었다 — 다시 세우기가 키로 칸을 되돌리므로 앱마다 한 줄(마지막 줄)·지금 키로 맞춘다.
    for (const record of this.agentLinkRecords.values()) {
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
    for (const entries of this.bashHistory.values()) for (const entry of entries) {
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

  private upsertNode(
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
      this.previewSessionMemo = null;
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
  private bumpHeat(node: BubbleData, toolName: string): void {
    const axis = toolAxis(toolName);
    if (!axis) return;
    if (axis === 'read') node.readCount = (node.readCount ?? 0) + 1;
    else node.writeCount = (node.writeCount ?? 0) + 1;
  }

  private registerChild(parentPath: string, childPath: string): void {
    let children = this.childrenMap.get(parentPath);
    if (!children) {
      children = new Set();
      this.childrenMap.set(parentPath, children);
    }
    if (!children.has(childPath)) this.previewSessionMemo = null;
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
      if (!isDirectory) this.recordPreviewSession(finalRelKey, agentId, previewSessionId);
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
    if (!isDirectory) this.recordPreviewSession(finalRelKey, agentId, previewSessionId);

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

  /**
   * §2.1 — 만진 외부 파일의 직속 부모 폴더 하나만 `external_folder` 로(드라이브 루트부터의 체인 ❌), 파일은 위성. 돌려주는 것은 다시 세운 트리(§2.1 #5)의 최상위 조상이다(엣지는 화면의 버블에).
   * wtPrefix 가 있으면 워크트리 버블 아래에 접두를 붙여 넣는다(부모 캔버스 최상위를 더럽히지 않게).
   */
  private processExternalFile(
    absolutePath: string,
    toolName: string,
    agentId?: string,
    isDirectory = false,
    worktreeBubbleKey?: string | null,
    wtPrefix = '',
    projectName?: string | null,
    toolResponse?: Record<string, unknown>,
    dirToolCwd?: string,
    previewSessionId?: string,
  ): string | null {
    const normAbs = absolutePath.replace(/\\/g, '/');
    // 파일이면 부모 폴더가 외부 폴더, 디렉토리면 그 디렉토리 자체가 외부 폴더
    const rawFolderAbs = isDirectory ? normAbs : this.externalParentFolder(normAbs);

    // §2.1 (C) — 세션마다 새로 생기는 자리(`…/<세션UUID>/tasks`)는 **자기 버블을 갖지 않고**
    //   가장 가까운 비휘발 조상에 모인다. 앱을 켜 둔 시간에 비례해 버블이 느는 축을 여기서 끊는다.
    //   위성(파일)은 아래에서 **실경로 그대로** 등록되므로 어느 세션의 것인지는 잃지 않는다.
    const folded = volatileFoldTarget(rawFolderAbs);
    const folderAbs = folded ? folded.abs : rawFolderAbs;

    const folderKey = this.externalFolderKey(wtPrefix, folderAbs);

    // §2.1 불변식 — external_folder 는 위성 ≥ 1. Grep/Glob 결과 0·파싱 실패면 폴더도 만들지 않는다.
    let resultFiles: string[] = [];
    if (isDirectory) {
      // 폴더 노드 미존재 상태에서도 maxSatellites 기본값을 알 수 있어야 함 (folderMaxSatellites 는 폴더 없으면 default 반환).
      const cap = this.folderMaxSatellites(folderKey);
      // 결과 파일 검증·상대경로 해석의 기준은 **실제로 훑은 그 폴더**다(접힌 조상 ❌ —
      // 조상을 주면 하위 판정이 느슨해지고 상대경로가 엉뚱한 자리로 풀린다).
      resultFiles = extractDirToolFiles(toolResponse, dirToolCwd, rawFolderAbs, cap);
      if (resultFiles.length === 0) return null;
    }

    // 접은 자리는 세어 둔다 — 화면이 "세션 N곳"이라고 말할 수 있는 유일한 근거다.
    if (folded) {
      let places = this.externalFoldedPlaces.get(folderKey);
      if (!places) {
        places = new Set<string>();
        this.externalFoldedPlaces.set(folderKey, places);
      }
      places.add(folded.volatile);
    }

    // 외부 폴더 1개 업서트 + 계층 등록
    this.ensureExternalFolder(folderKey, folderAbs, toolName);
    if (worktreeBubbleKey) {
      this.registerChild(worktreeBubbleKey, folderKey);
    } else {
      this.topLevelPaths.add(folderKey);
    }
    if (projectName) this.nodeProjectNames.set(folderKey, projectName);
    if (agentId) this.addAgentRef(folderKey, agentId);

    // 파일 노드 + satellite 등록
    if (!isDirectory) {
      // 키는 canonicalFileKey 와 같은 헬퍼 — 두 벌이면 diff 가 안 붙는다.
      const fileKey = this.externalFileNodeKey(normAbs, wtPrefix);
      this.registerExternalSatellite(folderKey, fileKey, toolName, agentId, projectName, previewSessionId);
    } else {
      // Grep/Glob — 하위 디렉토리 결과도 grep 한 폴더 하나의 위성으로 평탄화한다(§2.1).
      for (const absFile of resultFiles) {
        const fileKey = this.externalFolderKey(wtPrefix, absFile);
        this.registerExternalSatellite(folderKey, fileKey, toolName, agentId, projectName, previewSessionId);
      }
    }

    // 외부 폴더끼리의 계층을 다시 세우고, 이 폴더가 속한 최상위 조상을 돌려준다.
    const assigned = this.rebuildExternalFolderTree();
    return this.externalTopAncestor(folderKey, assigned);
  }

  /** 외부 폴더의 파일 위성 1개 등록 — 노드/계층/내부 엣지/satellite/카운트 갱신 (§2.1). */
  private registerExternalSatellite(
    folderKey: string,
    fileKey: string,
    toolName: string,
    agentId?: string,
    projectName?: string | null,
    previewSessionId?: string,
  ): void {
    this.upsertNode(fileKey, 'file', toolName, true);
    this.registerChild(folderKey, fileKey);
    this.registerSatellite(folderKey, fileKey);
    const folderNode = this.nodes.get(folderKey);
    const fileNode = this.nodes.get(fileKey);
    if (folderNode && fileNode) {
      this.innerEdges.upsert(folderNode.id, folderNode, fileNode, toolName, agentId);
      const sat = this.satelliteMap.get(folderKey);
      folderNode.satelliteFileCount = sat ? sat.size : 0;
    }
    if (projectName) this.nodeProjectNames.set(fileKey, projectName);
    if (agentId) this.addAgentRef(fileKey, agentId);
    this.recordPreviewSession(fileKey, agentId, previewSessionId);
  }

  /** external_folder 업서트(라벨은 절대경로). 옛 file 타입은 고친다. `quiet` 는 접합 전용 — 활동을 올리거나 식은 버블을 깨우지 않는다(가짜 활동 ❌). 라벨은 트리 재구성이 확정한다. */
  private ensureExternalFolder(
    key: string,
    absolutePath: string,
    toolName: string,
    opts?: { quiet?: boolean },
  ): void {
    const existing = this.nodes.get(key);
    if (!existing) {
      this.nodes.set(key, {
        id: `folder-${hashString(`${this.nodeScope()}::${key}`)}`,
        label: `(ext) ${absolutePath}`,
        bubbleType: 'external_folder',
        path: absolutePath,
        absolutePath,
        status: opts?.quiet ? 'idle' : 'active',
        activity: opts?.quiet ? 0 : 1,
        lastActivity: Date.now(),
        lastTool: toolName,
        childCount: 0,
        satelliteFileCount: 0,
      });
      // §5.24 — quiet 은 "실제로 만진 것이 아님"(접합 조상 세우기 등)이라 히트로 세지 않는다.
      if (!opts?.quiet) this.bumpHeat(this.nodes.get(key)!, toolName);
      return;
    }
    if (existing.bubbleType === 'file') {
      existing.bubbleType = 'external_folder';
      existing.id = `folder-${hashString(`${this.nodeScope()}::${key}`)}`;
      existing.satelliteFileCount = existing.satelliteFileCount ?? 0;
    }
    existing.path = absolutePath;
    existing.absolutePath = absolutePath;
    if (opts?.quiet) return;
    existing.label = `(ext) ${absolutePath}`;
    existing.status = 'active';
    existing.activity += 1;
    this.bumpHeat(existing, toolName);
    existing.lastActivity = Date.now();
    existing.lastTool = toolName;
  }

  // ─── 외부 폴더 접합 트리 (§2.1 #5) ───

  /** 외부 노드 키(`<wtPrefix>__ext__<절대경로>`)를 네임스페이스와 절대경로로 가른다. */
  private externalKeyParts(key: string): { prefix: string; abs: string } | null {
    const i = key.indexOf(EXT_KEY_MARK);
    if (i < 0) return null;
    return { prefix: key.slice(0, i), abs: key.slice(i + EXT_KEY_MARK.length) };
  }

  /** 외부 폴더 키 조립 — `externalKeyParts` 의 역함수. */
  private externalFolderKey(prefix: string, abs: string): string {
    return `${prefix}${EXT_KEY_MARK}${abs}`;
  }

  /** 드라이브 루트(`c:`) / POSIX 루트(`/`) 인가 — 접합 버블로 만들지 않을 자리. */
  private static isDriveRootPath(abs: string): boolean {
    return abs === '' || abs === '/' || /^[a-zA-Z]:$/.test(abs);
  }

  /** 외부 폴더 네임스페이스(wtPrefix) → 그 워크트리 버블 키. 최상위 스코프면 null.
   *  prefix 는 `wt<hash(워크트리경로)>__` 라 등록된 프로젝트를 되짚으면 복원된다(새 영속 상태 ❌). */
  private worktreeKeyForExtPrefix(prefix: string): string | null {
    if (!prefix) return null;
    for (const key of this.projects.keys()) {
      if (`wt${hashString(key).toString(36)}__` === prefix) return key;
    }
    return null;
  }

  /**
   * 외부 폴더 → 압축 트라이(재질화 경로 → 부모, null=최상위). 버블은 만진 폴더와 자식 둘 이상인 분기점(접합)뿐.
   * 드라이브 루트는 접합으로 만들지 않는다 — 만진 적 없는 `c:` 가 최상위에 서면 외부 폴더의 뜻이 무너진다.
   */
  private static compressExternalTrie(absPaths: string[]): Map<string, string | null> {
    interface TrieNode {
      abs: string;
      touched: boolean;
      children: Map<string, TrieNode>;
    }
    const roots = new Map<string, TrieNode>();

    for (const abs of absPaths) {
      const segs = abs.split('/');
      let level = roots;
      let node: TrieNode | undefined;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i]!;
        // POSIX 절대경로는 첫 세그먼트가 빈 문자열 — 그 자리의 경로는 `/` 다.
        const stepAbs = segs.slice(0, i + 1).join('/') || '/';
        let child = level.get(seg);
        if (!child) {
          child = { abs: stepAbs, touched: false, children: new Map() };
          level.set(seg, child);
        }
        node = child;
        level = child.children;
      }
      if (node) node.touched = true;
    }

    const result = new Map<string, string | null>();
    const walk = (node: TrieNode, materializedAncestor: string | null): void => {
      const isBranch = node.children.size >= 2 && !ProjectGraph.isDriveRootPath(node.abs);
      const materialized = node.touched || isBranch;
      let nextAncestor = materializedAncestor;
      if (materialized) {
        result.set(node.abs, materializedAncestor);
        nextAncestor = node.abs;
      }
      for (const child of node.children.values()) walk(child, nextAncestor);
    };
    for (const root of roots.values()) walk(root, null);
    return result;
  }

  /** 경로 앞 N단계가 다른 폴더끼리는 얕은 공통 조상 아래로 합치지 않는다. */
  private externalFolderTree(absPaths: string[], depth: number): Map<string, string | null> {
    if (depth === 0) return ProjectGraph.compressExternalTrie(absPaths);
    const groups = new Map<string, string[]>();
    for (const abs of absPaths) {
      const target = externalFolderMergeTarget(abs, depth);
      const members = groups.get(target) ?? [];
      members.push(abs);
      groups.set(target, members);
    }
    const tree = new Map<string, string | null>();
    for (const [target, members] of groups) {
      // 일치하는 폴더가 여럿일 때만 지정 깊이의 조상을 세운다. 원본 노드·위성은 보존한다.
      const paths = members.length > 1 ? [...members, target] : members;
      for (const [abs, parent] of ProjectGraph.compressExternalTrie(paths)) tree.set(abs, parent);
    }
    return tree;
  }

  /**
   * §2.1 #5 — 같은 부모면 같은 버블 밑으로(전부 최상위면 `…/<세션UUID>/tasks` 류가 캔버스를 쪼갠다). 만진 폴더 = 위성 ≥ 1 — 새 영속 필드 없이 왕복에도 같은 답.
   * @returns 외부 폴더 키 → 부모 키(null=최상위).
   */
  private rebuildExternalFolderTree(): Map<string, string | null> {
    const assigned = new Map<string, string | null>();
    if (this.rebuildingExternalTree) return assigned;
    this.rebuildingExternalTree = true;
    try {
      // ⓪ 총량 상한 — 넘치면 가장 식은 것부터 걷는다(§2.1 (C)). 트리를 세우기 **전에** 한다:
      //    여기서 사라진 노드가 아래 ①의 수집에 섞이면 이미 없는 자리에 부모를 배선하게 된다.
      //    `removeBubble` 이 다시 부르는 rebuild 는 위 재진입 가드가 삼킨다(무한 루프 ❌).
      this.enforceExternalFolderCap();

      // ① 살아 있는 외부 폴더를 네임스페이스별로 모아 "만진 것 / 접합" 으로 가른다.
      //    `all` 은 ③의 청소 범위 — 외부 폴더의 부모가 될 수 있는 자리는 같은 네임스페이스의
      //    외부 폴더와 워크트리 컨테이너뿐이라, `childrenMap` 전체를 훑을 필요가 없다(훅 경로다).
      const groups = new Map<string, { touched: string[]; junctions: Set<string>; all: Set<string> }>();
      for (const [key, node] of this.nodes) {
        if (node.bubbleType !== 'external_folder') continue;
        const parts = this.externalKeyParts(key);
        if (!parts) continue;
        let group = groups.get(parts.prefix);
        if (!group) {
          group = { touched: [], junctions: new Set(), all: new Set() };
          groups.set(parts.prefix, group);
        }
        group.all.add(key);
        if ((this.satelliteMap.get(key)?.size ?? 0) > 0) group.touched.push(parts.abs);
        else group.junctions.add(key);
      }

      for (const [prefix, group] of groups) {
        const container = this.worktreeKeyForExtPrefix(prefix);
        // §2.1 #5 — 깊이는 이 묶음이 속한 프로젝트의 것(디테일 창 값 → 없으면 머신 기본값).
        const groupProject = this.externalGroupProject(group.all);
        const mergeDepth = this.externalMergeDepthFor(groupProject);
        const mergeDepthCustom = groupProject !== null && this.externalFolderMergeDepthByProject.has(groupProject);
        const tree = this.externalFolderTree(group.touched, mergeDepth);
        // §2.1 (B) — 예산 안에서 무엇을 최상위로 꺼낼지. 트리를 세운 **뒤에** 정해야 한다
        //   (누가 이미 최상위인지 알아야 남은 자리를 셀 수 있다).
        const promoted = this.pickExternalPromotions(prefix, group.touched, tree, mergeDepth);
        const liveKeys = new Set<string>();
        // ③-b 가 "새로 최상위에 선 버블"을 가리려면 ②가 배선을 바꾸기 **전** 최상위가 필요하다.
        const rootsBefore = new Set<string>();
        for (const key of group.all) {
          if (this.topLevelPaths.has(key) || (container !== null && this.childrenMap.get(container)?.has(key) === true)) {
            rootsBefore.add(key);
          }
        }

        // ② 노드 업서트 + 부모 배선. 얕은 곳부터 — 부모가 먼저 서야 registerChild 가 카운트를 맞춘다.
        const ordered = [...tree.keys()].sort((a, b) => a.split('/').length - b.split('/').length);
        for (const abs of ordered) {
          const key = this.externalFolderKey(prefix, abs);
          // 승격된 폴더는 조상 접합 아래가 아니라 **최상위**에 선다. 서브트리는 따라 올라간다
          //   (그 자손의 부모는 여전히 이 폴더라 관계가 끊기지 않는다).
          const parentAbs = promoted.has(key) ? null : (tree.get(abs) ?? null);
          const parentKey = parentAbs === null ? null : this.externalFolderKey(prefix, parentAbs);
          liveKeys.add(key);
          assigned.set(key, parentKey);

          // 접합은 에이전트가 만진 적 없다 — 활동 카운트를 올리지 않는다(가짜 활동 금지).
          this.ensureExternalFolder(key, abs, EXTERNAL_JUNCTION_TOOL, { quiet: true });

          if (parentKey) {
            this.registerChild(parentKey, key);
            this.topLevelPaths.delete(key);
            if (container) this.detachChild(container, key);
            const parentNode = this.nodes.get(parentKey);
            const childNode = this.nodes.get(key);
            if (parentNode && childNode) {
              this.innerEdges.upsert(parentNode.id, parentNode, childNode, EXTERNAL_JUNCTION_TOOL);
            }
          } else if (container) {
            this.registerChild(container, key);
            this.topLevelPaths.delete(key);
          } else {
            this.topLevelPaths.add(key);
          }

          // 라벨: 최상위는 전체 절대경로(어디인지 알아야 한다), 중첩은 부모로부터의 상대경로
          // — 내부 폴더가 폴더명만 보여 주는 것과 같은 규율. 전체 경로는 `absolutePath` 에 남는다.
          const node = this.nodes.get(key);
          if (node) {
            node.label = parentAbs === null
              ? `(ext) ${abs}`
              : abs.slice(parentAbs.length + 1) || abs;
            // §2.1 (D) — 알려진 자리면 **i18n 키**를 실어 보낸다(문구는 클라이언트가 고른다 —
            //   서버에는 i18n 런타임이 없고 화면 글자는 12개 로케일이다). 라벨·`absolutePath`·
            //   노드 키는 그대로라 탐색기 열기·위성 매칭은 한 글자도 바뀌지 않는다.
            const placeKey = externalPlaceKeyFor(abs, EXTERNAL_PLACE_CTX);
            if (placeKey) node.externalPlaceKey = placeKey;
            else delete node.externalPlaceKey;
            // §2.1 (B) — 예산으로 꺼내 온 자리인가(핀으로 올라온 것은 `preservePinned` 가 말한다).
            if (promoted.has(key) && !(node.pinned || node.preservePinned) && parentAbs === null) {
              node.externalPromoted = true;
            } else {
              delete node.externalPromoted;
            }
            // §2.1 #5 — 디테일 창이 이 값을 그대로 보인다(클라가 기본값과 섞어 계산하지 않게).
            node.externalMergeDepth = mergeDepth;
            if (mergeDepthCustom) node.externalMergeDepthCustom = true;
            else delete node.externalMergeDepthCustom;
          }
        }

        // ③ 옮겨 간 외부 폴더의 옛 배선 청소(컨테이너 부착은 ② 몫). 훅 경로라 이 네임스페이스만 훑는다(`childrenMap` 전량 ❌).
        for (const parentKey of group.all) {
          const children = this.childrenMap.get(parentKey);
          if (!children) continue;
          for (const childKey of [...children]) {
            if (!liveKeys.has(childKey)) continue;
            if ((assigned.get(childKey) ?? null) !== parentKey) this.detachChild(parentKey, childKey);
          }
        }

        // 기존 활동선도 지금 보이는 조상으로 옮긴다. 접합을 지우기 전에 옮겨야 선이 함께
        // 삭제되지 않는다. 시간·활성·참조를 그대로 옮기며 새 활동(upsert)은 만들지 않는다.
        const rootKeys = [...assigned].filter(([key, parent]) => liveKeys.has(key) && parent === null).map(([key]) => key);
        const edgeHosts = new Map<string, string>();
        for (const key of group.all) {
          const node = this.nodes.get(key);
          if (!node) continue;
          const oldAbs = this.externalKeyParts(key)!.abs;
          const candidates = rootKeys.filter((root) => key.startsWith(`${root}/`)
            && (mergeDepth === 0
              || externalFolderMergeTarget(this.externalKeyParts(root)!.abs, mergeDepth)
                === externalFolderMergeTarget(oldAbs, mergeDepth)));
          const hostKey = assigned.has(key)
            ? this.externalTopAncestor(key, assigned)
            : candidates.length === 1 ? candidates[0] : undefined;
          // 삭제될 접합이 여러 새 묶음의 조상이면 여기서 한 곳에 몰지 않는다 — 조각마다 ③-b 가 나눠 준다.
          const host = hostKey ? this.nodes.get(hostKey) : undefined;
          if (host && host.id !== node.id) edgeHosts.set(node.id, host.id);
        }
        if (edgeHosts.size > 0) {
          this.mainEdges.remapIds(edgeHosts);
          this.mainEdges.pruneOppositePairs();
        }

        // ③-b 갈라져 새로 최상위에 선 버블은 자기를 담던 옛 최상위의 선·생존을 물려받는다(⑤가 접합을 지우기 전에).
        //   캔버스는 에이전트와 이어진 외부 버블만 그린다 — 안 넘기면 조각째 사라지고, 다시 묶어도 넘길 선이 없다.
        this.inheritSurfacedExternalRoots(rootKeys.filter((key) => !rootsBefore.has(key)), rootsBefore);

        // ④ 접합은 자손의 소속·참조·생사를 물려받는다 — 없으면 체크포인트·dismiss 정리에서 빠지고, TTL 로 부모만 먼저 사라져 자식이 스냅샷에서 빠진다. 아래에서 위로(깊은 곳부터).
        //    만진 폴더는 소속·참조가 이미 자기 것이라 생사만 받는다 — 건너뛰면 그 위 접합까지 자손의 생사가 끊긴다.
        const deepFirst = [...tree.keys()].sort((a, b) => b.split('/').length - a.split('/').length);
        for (const abs of deepFirst) {
          const key = this.externalFolderKey(prefix, abs);
          const touched = (this.satelliteMap.get(key)?.size ?? 0) > 0;
          const children = this.childrenMap.get(key);
          if (!children) continue;
          const node = this.nodes.get(key);
          for (const childKey of children) {
            if (!touched) {
              const childProject = this.nodeProjectNames.get(childKey);
              if (childProject && !this.nodeProjectNames.has(key)) this.nodeProjectNames.set(key, childProject);
              for (const agentId of this.nodeAgentRefs.get(childKey) ?? []) this.addAgentRef(key, agentId, childKey);
            }
            const childNode = this.nodes.get(childKey);
            if (node && childNode) {
              node.lastActivity = Math.max(node.lastActivity ?? 0, childNode.lastActivity ?? 0);
              if (childNode.status === 'active') node.status = 'active';
            }
          }
        }

        // ⑤ 더 이상 분기점이 아닌 접합은 껍데기만 지운다(자식은 ②에서 이미 새 부모로 옮겨 갔다 —
        //    `removeBubble` 의 자식 동반 제거를 태우면 멀쩡한 폴더까지 딸려 나간다).
        for (const key of group.junctions) {
          if (liveKeys.has(key)) continue;
          const node = this.nodes.get(key);
          if (!node || node.pinned || node.preservePinned) continue;
          this.dropExternalJunction(key, node.id);
        }
      }

      this.rebuildExternalRollupSatellites(assigned);
      this.rebuildExternalSummaries(assigned);
      this.bumpMutationVersion();
      return assigned;
    } finally {
      this.rebuildingExternalTree = false;
    }
  }

  /**
   * §2.1 #5 — 새로 최상위에 선 외부 버블에 그것을 담던 옛 최상위(경로상 가장 가까운 조상)의 생존 시계와 에이전트 선을 넘긴다.
   * 선은 그 아래를 실제로 만진 에이전트(`nodeAgentRefs`) 것만, 그런 기록이 없으면 전부 — 어느 쪽이든 조각은 캔버스에 남는다.
   */
  private inheritSurfacedExternalRoots(surfaced: readonly string[], rootsBefore: ReadonlySet<string>): void {
    if (surfaced.length === 0 || rootsBefore.size === 0) return;
    let neighbors: Map<string, Set<string>> | null = null;
    let copiedAny = false;
    for (const key of surfaced) {
      const node = this.nodes.get(key);
      if (!node) continue;
      let hostKey: string | null = null;
      for (const old of rootsBefore) {
        if (key.startsWith(`${old}/`) && (hostKey === null || old.length > hostKey.length)) hostKey = old;
      }
      const host = hostKey ? this.nodes.get(hostKey) : undefined;
      if (!host) continue;

      // 옛 버블이 보이던 중이면 조각도 지금 보여야 한다 — 오래 전에 만진 폴더가 갈라지자마자 TTL 에 걸려 빠지지 않게.
      const hostAlive = this.isAlive(host);
      node.lastActivity = Math.max(node.lastActivity ?? 0, host.lastActivity ?? 0);
      if (hostAlive && !this.isAlive(node)) node.lastActivity = Date.now();

      neighbors ??= this.mainEdgeNeighbors();
      if (neighbors.has(node.id)) continue; // 이미 자기 선이 있다
      const hostAgents = neighbors.get(host.id);
      if (!hostAgents || hostAgents.size === 0) continue;
      const touchedBy = new Set<string>();
      for (const [refKey, refs] of this.nodeAgentRefs) {
        if (refKey !== key && !refKey.startsWith(`${key}/`)) continue;
        for (const agentId of refs) if (hostAgents.has(agentId)) touchedBy.add(agentId);
      }
      const keep = (other: string): boolean => touchedBy.size === 0 || touchedBy.has(other);
      if (this.mainEdges.copyEndpoint(host.id, node.id, keep) === 0) continue;
      copiedAny = true;
      neighbors.set(node.id, new Set([...hostAgents].filter(keep)));
    }
    if (copiedAny) this.mainEdges.pruneOppositePairs();
  }

  /** 메인 엣지의 끝 id → 반대쪽 끝 id 들. */
  private mainEdgeNeighbors(): Map<string, Set<string>> {
    const neighbors = new Map<string, Set<string>>();
    const link = (end: string, other: string): void => {
      const set = neighbors.get(end);
      if (set) set.add(other);
      else neighbors.set(end, new Set([other]));
    };
    for (const edge of this.mainEdges.getAll()) {
      link(edge.source, edge.target);
      link(edge.target, edge.source);
    }
    return neighbors;
  }

  /**
   * §2.1 #5 — 조상에 자손의 파일을 물려준다. `externalRollupSatellites` 에 심어 위성 ≥ 1 판정을 흔들지 않는다. 매번 통째로 — 증분이면 옛 조상에 유령 위성이 남는다.
   * @param assigned 방금 세운 자식 키 → 부모 키(null=최상위).
   */
  private rebuildExternalRollupSatellites(assigned: ReadonlyMap<string, string | null>): void {
    this.externalRollupSatellites.clear();
    for (const [key] of assigned) {
      const own = this.satelliteMap.get(key);
      if (!own || own.size === 0) continue; // 접합은 스스로 만진 것이 없다 — 물려줄 것도 없다
      let ancestor = assigned.get(key) ?? null;
      // 최상위까지 올라가며 모든 조상에 얹는다(내부 폴더의 조상 루프와 같은 모양).
      while (ancestor) {
        let set = this.externalRollupSatellites.get(ancestor);
        if (!set) {
          set = new Set();
          this.externalRollupSatellites.set(ancestor, set);
        }
        for (const fileKey of own) set.add(fileKey);
        ancestor = assigned.get(ancestor) ?? null;
      }
    }
    // Rollups use the same document quota as direct satellites.
    for (const [key, set] of this.externalRollupSatellites) {
      const cap = this.folderMaxSatellites(key);
      if (set.size <= cap) continue;
      const kept = keepSatelliteSeats([...set].map((id) => ({ id, path: id, lastActivity: this.nodes.get(id)?.lastActivity ?? 0 })), cap, { platform: HOST_PLATFORM });
      this.externalRollupSatellites.set(key, kept);
    }
  }

  /** §2.1 (B) — 최상위 외부 폴더 예산. 바뀐 때만 다시 세운다(헛 rebuild 는 훅을 무겁게 하고 클라를 헛 리렌더시킨다). */
  setExternalTopBudget(budget: number): void {
    const next = normalizeExternalTopBudget(budget);
    if (next === this.externalTopBudget) return;
    this.externalTopBudget = next;
    this.rebuildExternalFolderTree();
  }

  /** 저장 직후 이미 떠 있는 외부 폴더도 같은 깊이로 다시 묶는다. 내부 폴더는 대상이 아니다. */
  setExternalFolderMergeDepth(depth: number): void {
    const next = normalizeExternalFolderMergeDepth(depth);
    if (next === this.externalFolderMergeDepth) return;
    this.externalFolderMergeDepth = next;
    this.rebuildExternalFolderTree();
  }

  /**
   * §2.1 #5 — 외부 폴더 버블 하나에서 그 프로젝트의 통합 깊이를 바꾼다(`null` = 전용 값 걷기 → 기본값).
   * 버블 하나가 아니라 그 프로젝트의 외부 폴더 전체가 다시 묶인다. `changed` 면 체크포인트 dirty.
   */
  setExternalFolderMergeDepthForNode(nodeId: string, depth: number | null): 'not-found' | 'unchanged' | 'changed' {
    let target: string | null = null;
    for (const [key, node] of this.nodes) {
      if (node.bubbleType === 'external_folder' && node.id === nodeId) { target = key; break; }
    }
    if (!target) return 'not-found';
    const prefix = this.externalKeyParts(target)?.prefix ?? '';
    const sameNamespace: string[] = [];
    for (const [key, node] of this.nodes) {
      if (node.bubbleType === 'external_folder' && this.externalKeyParts(key)?.prefix === prefix) sameNamespace.push(key);
    }
    const projectName = this.externalGroupProject(sameNamespace);
    if (!projectName) return 'not-found';
    const before = this.externalFolderMergeDepthByProject.get(projectName);
    if (depth === null) {
      if (before === undefined) return 'unchanged';
      this.externalFolderMergeDepthByProject.delete(projectName);
    } else {
      const next = normalizeExternalFolderMergeDepth(depth);
      if (before === next) return 'unchanged';
      this.externalFolderMergeDepthByProject.set(projectName, next);
    }
    this.rebuildExternalFolderTree();
    return 'changed';
  }

  /** 외부 폴더 묶음(같은 네임스페이스)의 소속 프로젝트 — 영속화 귀속(`nodeProjectNames`)이 정본, 없으면 주 프로젝트. */
  private externalGroupProject(keys: Iterable<string>): string | null {
    for (const key of keys) {
      const name = this.nodeProjectNames.get(key);
      if (name) return name;
    }
    return this.getPrimaryProjectName();
  }

  /** 그 프로젝트에 걸린 통합 깊이 — 전용 값이 없으면 머신 기본값. */
  private externalMergeDepthFor(projectName: string | null): number {
    if (projectName) {
      const own = this.externalFolderMergeDepthByProject.get(projectName);
      if (own !== undefined) return own;
    }
    return this.externalFolderMergeDepth;
  }

  /** §5.23 웹 버블 묶기 설정. 판만 올린다 — 안 올리면 200ms 캐시가 옛 스냅샷을 준다. 바뀌면 접힌 자리를 비운다(묶음 id 가 바뀔 수 있다). */
  setWebGroupSettings(settings: WebGroupSettings): void {
    const next = normalizeWebGroupSettings(settings);
    if (sameWebGroupSettings(next, this.webGroup)) return;
    this.webGroup = next;
    this.webFoldPositions.clear();
    this.bumpMutationVersion();
  }

  getWebGroupSettings(): WebGroupSettings {
    return { ...this.webGroup };
  }

  /** §2.1 (C) — `external_folder` 총량 상한(가장 식은 것부터, 화면 자리만 회수). 에이전트 참조는 보지 마라 — 강등에도 남아 거의 다 제외된다. 핀·도는 자리만 지킨다. 접합은 세지 않는다. */
  private enforceExternalFolderCap(): void {
    const now = Date.now();
    let total = 0;
    const removable: { id: string; score: number }[] = [];
    for (const [key, node] of this.nodes) {
      if (node.bubbleType !== 'external_folder') continue;
      if ((this.satelliteMap.get(key)?.size ?? 0) === 0) continue; // 접합 ❌
      total++;
      if (node.pinned || node.preservePinned) continue;
      if (node.status === 'active') continue;
      removable.push({ id: node.id, score: externalPromotionScore(node, now) });
    }
    const excess = total - EXTERNAL_FOLDER_MAX;
    if (excess <= 0 || removable.length === 0) return;
    removable.sort((a, b) => a.score - b.score); // 식은 것부터
    for (const entry of removable.slice(0, excess)) this.removeBubble(entry.id);
  }

  /** §2.1 (B) — 접합 밖으로 꺼낼 외부 폴더 고르기. 예산 = 최상위 외부 버블 수라 트라이 루트를 먼저 빼고 센다. 핀은 예산을 쓰지 않는다. */
  private pickExternalPromotions(
    prefix: string,
    touchedAbs: readonly string[],
    tree: ReadonlyMap<string, string | null>,
    mergeDepth: number,
  ): Set<string> {
    const now = Date.now();
    let rootCount = 0;
    for (const parent of tree.values()) if (parent === null) rootCount++;
    // 경로 통합을 켜면 활동 예산으로 묶음을 다시 쪼개지 않는다. 명시적 핀은 계속 존중한다.
    const room = mergeDepth > 0 ? 0 : Math.max(0, this.externalTopBudget - rootCount);

    const candidates: ExternalPromotionCandidate[] = [];
    for (const abs of touchedAbs) {
      const parentAbs = tree.get(abs) ?? null;
      if (parentAbs === null) continue; // 이미 최상위 — 꺼낼 자리가 아니다
      const key = this.externalFolderKey(prefix, abs);
      const node = this.nodes.get(key);
      if (!node) continue;
      candidates.push({
        key,
        // 부모를 함께 넘겨야 "한 부모에서 몰아 꺼내지 않기"가 성립한다 — 이것이 없으면 형제
        //   12개가 예산을 통째로 먹어 접합 트리가 무너진다.
        parentKey: this.externalFolderKey(prefix, parentAbs),
        pinned: node.pinned === true || node.preservePinned === true,
        activity: node.activity,
        readCount: node.readCount,
        writeCount: node.writeCount,
        lastActivity: node.lastActivity,
      });
    }
    return pickPromotedExternalFolders(candidates, room, now);
  }

  /**
   * §2.1 (A) — 접합·조상의 요약(만진 폴더·파일 수 · 이름 칩 · 읽기/쓰기 합). 없으면 접합이 §5.24 히트맵에서 늘 회색이다.
   * 표시 전용 파생값이라 저장하지 않는다. 깊은 곳 → 얕은 곳 한 번(O(n)) — 훅 경로다.
   */
  private rebuildExternalSummaries(assigned: ReadonlyMap<string, string | null>): void {
    // 사라진 자리의 접힘 기록을 걷는다(살아 있는 노드 것만 남긴다).
    for (const key of [...this.externalFoldedPlaces.keys()]) {
      if (!this.nodes.has(key)) this.externalFoldedPlaces.delete(key);
    }
    // 복원 직후에는 이 맵이 비어 있다 — 위성 파일의 **실경로**에서 다시 센다(위성은 접히지 않은
    // 실경로로 등록되므로 휘발 세그먼트가 그대로 남아 있다). 위성 상한에 걸린 만큼은 셀 수 없어
    // 실제보다 작을 수 있고, 그래서 **모르는 것을 채우지 않는다** — 0 이면 배지를 아예 안 단다.
    for (const [key] of assigned) {
      const own = this.satelliteMap.get(key);
      if (!own || own.size === 0) continue;
      let places = this.externalFoldedPlaces.get(key);
      for (const fileKey of own) {
        const abs = this.externalKeyParts(fileKey)?.abs;
        if (!abs) continue;
        const place = volatilePlaceOf(abs);
        if (!place) continue;
        if (!places) {
          places = new Set<string>();
          this.externalFoldedPlaces.set(key, places);
        }
        places.add(place);
      }
    }

    const depthOf = (key: string): number => this.externalKeyParts(key)?.abs.split('/').length ?? 0;
    const deepFirst = [...assigned.keys()].sort((a, b) => depthOf(b) - depthOf(a));

    const folders = new Map<string, number>();
    const files = new Map<string, Set<string>>();
    const reads = new Map<string, number>();
    const writes = new Map<string, number>();
    const chips = new Map<string, { name: string; score: number }[]>();
    const now = Date.now();
    // 굴리는 동안만 넉넉히 들고, 화면에는 `EXTERNAL_SUMMARY_CHIPS` 개만 간다 —
    // 중간에서 3개로 잘라 버리면 더 뜨거운 형제가 나중에 합류해도 자리가 없다.
    const chipCarry = EXTERNAL_SUMMARY_CHIPS * 4;

    for (const key of deepFirst) {
      const node = this.nodes.get(key);
      if (!node) continue;
      const own = this.satelliteMap.get(key);
      const touched = (own?.size ?? 0) > 0;

      // 화면에 적는 값은 **자손 것만**이다 — 만진 폴더는 자기 위성 수를 이미
      // `satelliteFileCount` 로 말하고 있어, 자기를 더하면 같은 파일을 두 번 세는 것처럼 읽힌다.
      const descFolders = folders.get(key) ?? 0;
      const descFiles = files.get(key);
      const descChips = chips.get(key);
      node.externalDescendantFolders = descFolders;
      node.externalDescendantFiles = descFiles?.size ?? 0;
      // 히트 합만 **자기 포함**이다 — 색이 답해야 하는 질문은 "이 서브트리가 얼마나 뜨거운가"이고,
      // 접합은 자기 히트가 늘 0 이라 포함해도 접합의 값은 달라지지 않는다.
      node.externalRollupReadCount = (reads.get(key) ?? 0) + (node.readCount ?? 0);
      node.externalRollupWriteCount = (writes.get(key) ?? 0) + (node.writeCount ?? 0);

      const places = this.externalFoldedPlaces.get(key);
      if (places && places.size > 0) node.externalFoldedPlaces = places.size;
      else delete node.externalFoldedPlaces;

      if (descChips && descChips.length > 0) {
        node.externalSummaryChips = descChips.slice(0, EXTERNAL_SUMMARY_CHIPS).map((c) => c.name);
      } else {
        delete node.externalSummaryChips;
      }

      // 부모에게 물려줄 값 = 자손 것 + 자기 것.
      const parent = assigned.get(key) ?? null;
      if (!parent) continue;
      folders.set(parent, (folders.get(parent) ?? 0) + descFolders + (touched ? 1 : 0));
      let parentFiles = files.get(parent);
      if (!parentFiles) {
        parentFiles = new Set<string>();
        files.set(parent, parentFiles);
      }
      if (descFiles) for (const f of descFiles) parentFiles.add(f);
      if (own) for (const f of own) parentFiles.add(f);
      reads.set(parent, (reads.get(parent) ?? 0) + (node.externalRollupReadCount ?? 0));
      writes.set(parent, (writes.get(parent) ?? 0) + (node.externalRollupWriteCount ?? 0));

      const merged = [...(chips.get(parent) ?? []), ...(descChips ?? [])];
      if (touched) merged.push({ name: node.label, score: externalPromotionScore(node, now) });
      merged.sort((a, b) => b.score - a.score);
      chips.set(parent, merged.slice(0, chipCarry));
    }
  }

  /** 표시할 위성 키의 단일 창구(자기 것 + 물려받은 것, 상한까지 최근순). 헤더 카운트(`satelliteFileCount`)도 이 함수를 봐야 한다 — 두 벌이면 숫자와 위성 수가 어긋난다. */
  private effectiveSatelliteMemo: { version: number; entries: Map<string, string[]> } | null = null;

  private effectiveSatelliteKeys(folderPath: string): string[] {
    if (!this.effectiveSatelliteMemo || this.effectiveSatelliteMemo.version !== this.mutationVersion) {
      this.effectiveSatelliteMemo = { version: this.mutationVersion, entries: new Map() };
    }
    const cached = this.effectiveSatelliteMemo.entries.get(folderPath);
    if (cached) return cached;
    const keys = this.computeEffectiveSatelliteKeys(folderPath);
    this.effectiveSatelliteMemo.entries.set(folderPath, keys);
    return keys;
  }

  private computeEffectiveSatelliteKeys(folderPath: string): string[] {
    const own = this.satelliteMap.get(folderPath);
    const inherited = this.externalRollupSatellites.get(folderPath);
    const merged = new Set<string>(own ?? []);
    for (const k of inherited ?? []) merged.add(k);
    for (const k of this.previewSessionState().folderFiles.get(folderPath) ?? []) merged.add(k);
    const cap = this.folderMaxSatellites(folderPath);
    if (merged.size <= cap) return [...merged];
    const previews = this.previewSessionState().sessions;
    const ordinary = [...merged].filter((id) => !previews.has(id));
    const keep = keepSatelliteSeats(ordinary.map((id) => ({ id, path: id, lastActivity: this.nodes.get(id)?.lastActivity ?? 0 })), cap, { platform: HOST_PLATFORM });
    return [...merged].filter((id) => previews.has(id) || keep.has(id));
  }

  /** 부모-자식 링크 1개 해제 (childCount 동기화 포함). 노드 자체는 건드리지 않는다. */
  private detachChild(parentKey: string, childKey: string): void {
    const children = this.childrenMap.get(parentKey);
    if (!children) return;
    if (!children.delete(childKey)) return;
    this.previewSessionMemo = null;
    if (children.size === 0) this.childrenMap.delete(parentKey);
    const parent = this.nodes.get(parentKey);
    if (parent) parent.childCount = children.size;
  }

  /** 쓸모를 다한 접합 버블 껍데기 제거 — 자식은 이미 다른 부모로 옮겨 간 뒤에만 호출한다. */
  private dropExternalJunction(key: string, nodeId: string): void {
    this.nodes.delete(key);
    this.childrenMap.delete(key);
    this.satelliteMap.delete(key);
    this.externalRollupSatellites.delete(key);
    this.externalFoldedPlaces.delete(key);
    this.topLevelPaths.delete(key);
    this.nodeAgentRefs.delete(key);
    this.nodeProjectNames.delete(key);
    this.existenceMissCount.delete(key);
    for (const [parentKey] of [...this.childrenMap]) this.detachChild(parentKey, key);
    this.mainEdges.removeByPredicate((e) => e.source === nodeId || e.target === nodeId);
    this.innerEdges.removeByPredicate((e) => e.source === nodeId || e.target === nodeId);
  }

  /** 외부 폴더 키의 **최상위 조상** — 에이전트 엣지가 걸릴 자리(내부 폴더가 첫 세그먼트를
   *  돌려주는 것과 대칭). 부모 사슬이 끊겨 있으면 자기 자신. */
  private externalTopAncestor(key: string, assigned: Map<string, string | null>): string {
    let cur = key;
    for (let hop = 0; hop < 64; hop++) {
      const parent = assigned.get(cur);
      if (!parent) return cur;
      cur = parent;
    }
    return cur;
  }

  // ─── Task Edge (에이전트 간 작업 흐름) ───

  /** getProjectSessionIds 와 같은 규칙(워크트리 세션은 부모 탭)이라 toProjectCheckpoint 필터와 맞는다. 못 찾으면 undefined. */
  private resolveAgentTabProject(agentId: string): string | undefined {
    for (const [sessionId, agent] of this.agents) {
      if (agent.id !== agentId) continue;
      const cwd = this.sessionCwds.get(sessionId);
      if (!cwd) break;
      const proj = this.getProjectForCwd(cwd);
      return this.resolveTabProjectName(proj, cwd);
    }
    return undefined;
  }

  createTaskEdge(
    sourceAgentId: string,
    targetAgentId: string,
    command: string,
    forwardMode: TaskEdgeForwardMode,
    templateId: string | null,
    options?: {
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
      messageSchema?: string;
      returnFormat?: TaskEdgeReturnFormat;
      timeoutMs?: number;
      retryCount?: number;
      cacheEnabled?: boolean;
      priority?: TaskEdgePriority;
      bundleId?: string;
      bundleRole?: 'primary' | 'auto-artifact' | 'auto-rework';
      delegationPolicy?: 'strict' | 'auto';
      critiqueTiming?: TaskEdgeCritiqueTiming;
      critiqueAuthority?: TaskEdgeCritiqueAuthority;
      maxReworkCount?: number;
      commandMode?: TaskEdgeCommandMode;
    },
  ): TaskEdge {
    const id = `tedge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    // 엣지를 탭 프로젝트에 귀속(소스 → 타겟 → primary) — 끝점 에이전트가 사라져도 이 값으로 영속한다.
    const projectId =
      this.resolveAgentTabProject(sourceAgentId) ??
      this.resolveAgentTabProject(targetAgentId) ??
      this.getPrimaryProjectName() ??
      undefined;
    const edge: TaskEdge = {
      id,
      sourceAgentId,
      targetAgentId,
      command,
      status: 'idle',
      forwardMode,
      templateId,
      createdAt: Date.now(),
      ...(projectId !== undefined && { projectId }),
      ...(options?.kind !== undefined && { kind: options.kind }),
      ...(options?.messageFormat !== undefined && { messageFormat: options.messageFormat }),
      ...(options?.messageSchema !== undefined && { messageSchema: options.messageSchema }),
      ...(options?.returnFormat !== undefined && { returnFormat: options.returnFormat }),
      ...(options?.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options?.retryCount !== undefined && { retryCount: options.retryCount }),
      ...(options?.cacheEnabled !== undefined && { cacheEnabled: options.cacheEnabled }),
      ...(options?.priority !== undefined && { priority: options.priority }),
      ...(options?.bundleId !== undefined && { bundleId: options.bundleId }),
      ...(options?.bundleRole !== undefined && { bundleRole: options.bundleRole }),
      ...(options?.delegationPolicy !== undefined && { delegationPolicy: options.delegationPolicy }),
      ...(options?.critiqueTiming !== undefined && { critiqueTiming: options.critiqueTiming }),
      ...(options?.critiqueAuthority !== undefined && { critiqueAuthority: options.critiqueAuthority }),
      ...(options?.maxReworkCount !== undefined && { maxReworkCount: options.maxReworkCount }),
      ...(options?.commandMode !== undefined && { commandMode: options.commandMode }),
    };
    this.taskEdges.set(id, edge);
    return edge;
  }

  /** returnFormat='both' 인 command 엣지의 auto-artifact 자매(반대 방향)를 만들고 지운다. primary 는 호출자가 만든 뒤다(bundleId 가 없으면 준다). */
  syncBundleForReturnFormat(primaryEdgeId: string): void {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary) return;
    const wantBundle = primary.returnFormat === 'both' && (primary.kind ?? 'command') === 'command';
    const existing = primary.bundleId
      ? Array.from(this.taskEdges.values()).find(
          (e) => e.bundleId === primary.bundleId && e.id !== primary.id && e.bundleRole === 'auto-artifact',
        )
      : undefined;

    if (wantBundle && !existing) {
      if (!primary.bundleId) {
        primary.bundleId = `bundle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        primary.bundleRole = 'primary';
      }
      // artifact 자매 엣지: 방향 반대, 같은 번들. command 엣지와 달리 사용자 편집 대상 아님.
      this.createTaskEdge(
        primary.targetAgentId,
        primary.sourceAgentId,
        '',
        primary.forwardMode,
        null,
        {
          kind: 'artifact',
          messageFormat: primary.messageFormat,
          returnFormat: 'artifact',
          bundleId: primary.bundleId,
          bundleRole: 'auto-artifact',
        },
      );
    } else if (!wantBundle && existing) {
      this.taskEdges.delete(existing.id);
      delete primary.bundleId;
      delete primary.bundleRole;
    } else if (wantBundle && existing) {
      // forwardMode 동기화만 — 방향/kind 는 고정.
      existing.forwardMode = primary.forwardMode;
    }
  }

  /** force-rework critique 엣지의 auto-rework command 자매(같은 방향)를 만들고 지운다. syncBundleForReturnFormat 과 같은 패턴, 다른 kind 라 안 겹친다. */
  syncReworkBundleForCritique(primaryEdgeId: string): void {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary) return;
    const wantBundle =
      primary.kind === 'critique' &&
      (primary.critiqueAuthority ?? 'force-rework') === 'force-rework';
    const existing = primary.bundleId
      ? Array.from(this.taskEdges.values()).find(
          (e) => e.bundleId === primary.bundleId && e.id !== primary.id && e.bundleRole === 'auto-rework',
        )
      : undefined;

    if (wantBundle && !existing) {
      if (!primary.bundleId) {
        primary.bundleId = `bundle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        primary.bundleRole = 'primary';
      }
      // auto-rework 자매 엣지: 방향 동일(감시자→작업자), kind='command'. 사용자 편집 불가.
      this.createTaskEdge(
        primary.sourceAgentId,
        primary.targetAgentId,
        TASK_EDGE_AUTO_REWORK_COMMAND_LABEL,
        primary.forwardMode,
        null,
        {
          kind: 'command',
          bundleId: primary.bundleId,
          bundleRole: 'auto-rework',
        },
      );
    } else if (!wantBundle && existing) {
      this.taskEdges.delete(existing.id);
      // primary 가 auto-artifact 짝도 안 가지고 있으면 bundleId 자체를 비운다.
      const stillBundled = Array.from(this.taskEdges.values()).some(
        (e) => e.bundleId === primary.bundleId && e.id !== primary.id,
      );
      if (!stillBundled) {
        delete primary.bundleId;
        delete primary.bundleRole;
      }
    } else if (wantBundle && existing) {
      // forwardMode 동기화만 — 방향/kind/command 본문은 고정.
      existing.forwardMode = primary.forwardMode;
    }
  }

  /** 같은 번들의 auto-rework 자매(DetailPanel Bundle 섹션용). */
  getBundleAutoRework(primaryEdgeId: string): TaskEdge | undefined {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary || !primary.bundleId) return undefined;
    for (const edge of this.taskEdges.values()) {
      if (edge.id !== primary.id && edge.bundleId === primary.bundleId && edge.bundleRole === 'auto-rework') {
        return edge;
      }
    }
    return undefined;
  }

  /** 어느 쪽을 지워도 짝을 함께 지운다(고아 방지). */
  deleteTaskEdgeCascade(id: string): boolean {
    const edge = this.taskEdges.get(id);
    if (!edge) return false;
    const bundleId = edge.bundleId;
    const removed = this.taskEdges.delete(id);
    if (bundleId) {
      for (const [sibId, sib] of this.taskEdges) {
        if (sib.bundleId === bundleId) this.taskEdges.delete(sibId);
      }
    }
    return removed;
  }

  getTaskEdge(id: string): TaskEdge | undefined {
    return this.taskEdges.get(id);
  }

  /** 이 에이전트가 타겟인 critique primary 엣지 — 작업 끝에 발사할 감시자. comment-only 도 든다(거부 때 rework 만 안 보낸다). */
  getIncomingCritiqueEdges(targetAgentId: string): TaskEdge[] {
    const result: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (
        edge.targetAgentId === targetAgentId &&
        edge.kind === 'critique' &&
        (edge.bundleRole ?? 'primary') === 'primary'
      ) {
        result.push(edge);
      }
    }
    return result;
  }

  /** 'reset' 이면 0, 'increment' 면 +1 한 reworkCount. */
  bumpCritiqueReworkCount(edgeId: string, mode: 'reset' | 'increment'): number {
    const edge = this.taskEdges.get(edgeId);
    if (!edge) return 0;
    if (mode === 'reset') edge.reworkCount = 0;
    else edge.reworkCount = (edge.reworkCount ?? 0) + 1;
    return edge.reworkCount;
  }

  /** maxReworkCount 초과 시 comment-only 로 내린다. 자매 동기화는 호출자 몫. */
  downgradeCritiqueAuthority(edgeId: string): TaskEdge | undefined {
    const edge = this.taskEdges.get(edgeId);
    if (!edge || edge.kind !== 'critique') return undefined;
    edge.critiqueAuthority = 'comment-only';
    return edge;
  }

  getBundleArtifact(primaryEdgeId: string): TaskEdge | undefined {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary || !primary.bundleId) return undefined;
    for (const edge of this.taskEdges.values()) {
      if (edge.id !== primary.id && edge.bundleId === primary.bundleId && edge.bundleRole === 'auto-artifact') {
        return edge;
      }
    }
    return undefined;
  }

  /** 이 에이전트가 source 인 엣지(시스템 프롬프트 주입용). */
  getOutboundTaskEdges(sourceAgentId: string): TaskEdge[] {
    const out: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (edge.sourceAgentId === sourceAgentId && (edge.bundleRole ?? 'primary') === 'primary') {
        out.push(edge);
      }
    }
    return out;
  }

  updateTaskEdge(
    id: string,
    updates: {
      command?: string;
      forwardMode?: TaskEdgeForwardMode;
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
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
      commandMode?: TaskEdgeCommandMode;
    },
  ): TaskEdge | null {
    const edge = this.taskEdges.get(id);
    if (!edge) return null;
    if (updates.command !== undefined) edge.command = updates.command;
    if (updates.forwardMode !== undefined) edge.forwardMode = updates.forwardMode;
    if (updates.kind !== undefined) edge.kind = updates.kind;
    if (updates.messageFormat !== undefined) edge.messageFormat = updates.messageFormat;
    if (updates.messageSchema !== undefined) edge.messageSchema = updates.messageSchema;
    if (updates.returnFormat !== undefined) edge.returnFormat = updates.returnFormat;
    if (updates.timeoutMs !== undefined) edge.timeoutMs = updates.timeoutMs;
    if (updates.retryCount !== undefined) edge.retryCount = updates.retryCount;
    if (updates.cacheEnabled !== undefined) edge.cacheEnabled = updates.cacheEnabled;
    if (updates.priority !== undefined) edge.priority = updates.priority;
    if (updates.delegationPolicy !== undefined) edge.delegationPolicy = updates.delegationPolicy;
    if (updates.critiqueTiming !== undefined) edge.critiqueTiming = updates.critiqueTiming;
    if (updates.critiqueAuthority !== undefined) edge.critiqueAuthority = updates.critiqueAuthority;
    if (updates.maxReworkCount !== undefined) edge.maxReworkCount = updates.maxReworkCount;
    if (updates.commandMode !== undefined) edge.commandMode = updates.commandMode;
    return edge;
  }

  /** Task Edge 삭제 */
  deleteTaskEdge(id: string): boolean {
    return this.taskEdges.delete(id);
  }

  /** Task Edge 를 기존 ID·필드 그대로 이 인스턴스로 수용. 오배치된 엣지를 올바른 인스턴스로
   *  옮길 때 사용(마이그레이션). 이미 같은 ID 가 있으면 덮어쓰지 않고 false. */
  acceptTaskEdge(edge: TaskEdge): boolean {
    if (this.taskEdges.has(edge.id)) return false;
    this.taskEdges.set(edge.id, edge);
    return true;
  }

  /** Task Edge 상태 변경 (서버 내부용). 전이 규칙은 `applyTaskEdgeStatus` 한 벌. */
  setTaskEdgeStatus(id: string, status: TaskEdgeStatus, result?: string, errorMessage?: string, options?: TaskEdgeStatusOptions): void {
    const edge = this.taskEdges.get(id);
    if (!edge) return;
    applyTaskEdgeStatus(edge, status, result, errorMessage, options);
  }

  /** 특정 에이전트가 소스인 auto Task Edge 조회 (완료 시 자동 전파용) */
  getAutoForwardEdges(sourceAgentId: string): TaskEdge[] {
    const result: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (edge.sourceAgentId === sourceAgentId && edge.forwardMode === 'auto' && edge.status === 'idle') {
        result.push(edge);
      }
    }
    return result;
  }

  /** Task Edge 스냅샷 (GraphSnapshot용) */
  getTaskEdgesSnapshot(): Record<string, TaskEdge> {
    // §9 (2d) — 얕은 사본. 엣지 객체 필드(status 등)를 제자리로 고치는 곳이 여럿 있지만
    //   공유 참조라 그 변경은 memo 를 통과해 그대로 보인다.
    return this.memoSlice('taskEdges', this.taskEdges, () => Object.fromEntries(this.taskEdges));
  }

  // Comment Box — 언리얼 블루프린트식 주석 상자

  /** Comment Box 생성. 서버에서 ID 발급. */
  createCommentBox(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    text?: string;
    color?: string;
    textColor?: string;
    fontSize?: number;
    opacity?: number;
    childNodeIds?: string[];
  }): CommentBox {
    const id = `comment-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const box: CommentBox = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      text: input.text ?? '',
      color: input.color ?? COMMENT_BOX_DEFAULTS.DEFAULT_COLOR,
      ...(input.textColor !== undefined && { textColor: input.textColor }),
      ...(input.fontSize !== undefined && { fontSize: input.fontSize }),
      ...(input.opacity !== undefined && { opacity: input.opacity }),
      childNodeIds: input.childNodeIds ?? [],
      createdAt: now,
      updatedAt: now,
    };
    this.commentBoxes.set(id, box);
    return box;
  }

  /** Comment Box 업데이트. 위치/크기/스타일/자식 목록 등 부분 갱신. */
  updateCommentBox(
    id: string,
    updates: Partial<Omit<CommentBox, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): CommentBox | null {
    const box = this.commentBoxes.get(id);
    if (!box) return null;
    if (updates.x !== undefined) box.x = updates.x;
    if (updates.y !== undefined) box.y = updates.y;
    if (updates.width !== undefined) box.width = updates.width;
    if (updates.height !== undefined) box.height = updates.height;
    if (updates.text !== undefined) box.text = updates.text;
    if (updates.color !== undefined) box.color = updates.color;
    if (updates.textColor !== undefined) box.textColor = updates.textColor;
    if (updates.fontSize !== undefined) box.fontSize = updates.fontSize;
    if (updates.opacity !== undefined) box.opacity = updates.opacity;
    if (updates.childNodeIds !== undefined) box.childNodeIds = [...updates.childNodeIds];
    box.updatedAt = Date.now();
    return box;
  }

  /** Comment Box 삭제. */
  deleteCommentBox(id: string): boolean {
    return this.commentBoxes.delete(id);
  }

  /** Comment Box 단일 조회. */
  getCommentBox(id: string): CommentBox | undefined {
    return this.commentBoxes.get(id);
  }

  /** 이 인스턴스가 소유한 모든 Comment Box (스냅샷/체크포인트 공통). */
  getCommentBoxes(): CommentBox[] {
    return [...this.commentBoxes.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptCommentBox(box: CommentBox): boolean {
    if (this.commentBoxes.has(box.id)) return false;
    this.commentBoxes.set(box.id, box);
    return true;
  }

  // §5.5 #17-20 ⑩ 공통 디버그 층 — 중단점

  /** 이 프로젝트에 찍힌 중단점(없으면 빈 배열). */
  getDebugBreakpoints(projectName: string): DebugBreakpoint[] {
    return [...(this.debugBreakpoints.get(projectName) ?? [])];
  }

  /**
   * 중단점 **전량 교체**. 화면이 한 줄을 토글할 때마다 그 프로젝트의 목록 전체를 보낸다 —
   * DAP `setBreakpoints` 가 파일 단위 전량 교체라 축을 맞춰 두면 어긋날 일이 없다.
   */
  setDebugBreakpoints(projectName: string, breakpoints: DebugBreakpoint[]): DebugBreakpoint[] {
    const normalized: DebugBreakpoint[] = breakpoints
      .filter((bp) => typeof bp?.file === 'string' && bp.file.length > 0 && Number.isFinite(bp.line) && bp.line > 0)
      .map((bp) => ({
        file: bp.file,
        line: Math.floor(bp.line),
        enabled: bp.enabled !== false,
        ...(bp.verified !== undefined ? { verified: bp.verified } : {}),
      }));
    if (normalized.length === 0) this.debugBreakpoints.delete(projectName);
    else this.debugBreakpoints.set(projectName, normalized);
    // Map 을 직접 건드렸으므로 스냅샷 캐시를 무효화한다(빠뜨리면 화면·테스트에 안 보인다).
    this.bumpMutationVersion();
    return normalized;
  }

  // ─── §5.11 정독 게이트 — 프로젝트별 설정 ─────────────────────────────────

  /** 이 프로젝트에 저장된 정독 설정. 사용자가 아직 아무것도 안 정했으면 undefined 다.
   *  (기본값을 여기서 채우지 않는다 — 안 정한 것과 `observe` 로 정한 것은 다르고,
   *   안 정했을 때는 팀 파일 `.vibisual/spec.json` 이 이겨야 하기 때문이다.) */
  getSpecReadingSettings(projectPath: string): SpecReadingSettings | undefined {
    const found = this.specReadingSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 정독 설정 **전량 교체**(부분 페이로드로 나머지가 강등되는 사고를 원천 차단한다). */
  setSpecReadingSettings(projectPath: string, settings: SpecReadingSettings): SpecReadingSettings {
    const stored: SpecReadingSettings = { ...settings, updatedAt: Date.now() };
    this.specReadingSettings.set(specSettingsKey(projectPath), stored);
    this.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.10 — 안 정했으면 undefined. 기본값을 채우지 않는다 — 안 정한 것이 곧 꺼짐이고, 빈 객체면 설정이 있다고 읽혀 저장이 한 번 더 돈다. */
  getAutoGoalSettings(projectPath: string): AutoGoalSettings | undefined {
    const found = this.autoGoalSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 자동 목표 설정 **전량 교체**(정독과 같은 규약 — 한 칸만 갈아 끼우는 일은 REST 가 맡는다). */
  setAutoGoalSettings(projectPath: string, settings: AutoGoalSettings): AutoGoalSettings {
    const stored: AutoGoalSettings = { ...settings, updatedAt: Date.now() };
    this.autoGoalSettings.set(specSettingsKey(projectPath), stored);
    this.bumpMutationVersion();
    return { ...stored };
  }

  /**
   * §5.3 #10-4 — 이 프로젝트에 저장된 오케스트라 설정. 아직 아무것도 안 정했으면 undefined(= 꺼짐).
   * 자동 목표와 같은 이유로 기본값을 여기서 채우지 않는다.
   */
  getOrchestraSettings(projectPath: string): OrchestraSettings | undefined {
    const found = this.orchestraSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 오케스트라 설정 **전량 교체**(한 칸만 갈아 끼우는 일은 REST 가 `applyOrchestraSettingsPatch`·`withOrchestraScope` 로 맡는다). */
  setOrchestraSettings(projectPath: string, settings: OrchestraSettings): OrchestraSettings {
    const stored: OrchestraSettings = { ...settings, updatedAt: Date.now() };
    this.orchestraSettings.set(specSettingsKey(projectPath), stored);
    this.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.3 #10-4 — 이 프로젝트의 오케스트라 런 전량(오래된 것부터). 사본이다. */
  getOrchestraRuns(projectPath: string): OrchestraRun[] {
    const list = this.orchestraRuns.get(specSettingsKey(projectPath));
    return list ? [...list] : [];
  }

  /** 런 하나를 더한다 — 키는 런이 적어 둔 `projectPath`, ring 상한은 `appendOrchestraRun` 이 지킨다. */
  addOrchestraRun(run: OrchestraRun): void {
    const key = specSettingsKey(run.projectPath);
    this.orchestraRuns.set(key, appendOrchestraRun(this.orchestraRuns.get(key) ?? [], run));
    this.bumpMutationVersion();
  }

  /** runId 로 찾는다 — 이 인스턴스의 모든 프로젝트 키를 훑는다. 사본이다. */
  findOrchestraRun(runId: string): OrchestraRun | undefined {
    for (const list of this.orchestraRuns.values()) {
      const found = list.find((r) => r.runId === runId);
      if (found) return { ...found, memberAgentIds: [...found.memberAgentIds] };
    }
    return undefined;
  }

  /**
   * runId 의 런을 갈아 끼운다(불변 교체). 못 찾으면 undefined.
   * `mutate` 가 같은 객체를 돌려주면 아무것도 안 바꾼 것으로 보고 저장 표식을 올리지 않는다.
   */
  updateOrchestraRun(runId: string, mutate: (run: OrchestraRun) => OrchestraRun): OrchestraRun | undefined {
    for (const [key, list] of this.orchestraRuns) {
      const idx = list.findIndex((r) => r.runId === runId);
      if (idx < 0) continue;
      const current = list[idx];
      if (!current) continue;
      const next = mutate(current);
      if (next === current) return { ...current };
      const copy = [...list];
      copy[idx] = next;
      this.orchestraRuns.set(key, copy);
      this.bumpMutationVersion();
      return { ...next };
    }
    return undefined;
  }

  /**
   * §5.3 #10-5 — 이 프로젝트에 저장된 설정 덜어내기 설정. 아직 아무것도 안 정했으면 undefined(= 꺼짐).
   * 오케스트라와 같은 이유로 기본값을 여기서 채우지 않는다.
   */
  getConfigTrimSettings(projectPath: string): ConfigTrimSettings | undefined {
    const found = this.configTrimSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 설정 덜어내기 설정 **전량 교체**(한 칸만 갈아 끼우는 일은 REST 가 patch·scope 함수로 맡는다). */
  setConfigTrimSettings(projectPath: string, settings: ConfigTrimSettings): ConfigTrimSettings {
    const stored: ConfigTrimSettings = { ...settings, updatedAt: Date.now() };
    this.configTrimSettings.set(specSettingsKey(projectPath), stored);
    this.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.3 #10-5 — 이 프로젝트의 덜어내기 기록 전량(오래된 것부터). 사본이다. */
  getConfigTrimRuns(projectPath: string): ConfigTrimRun[] {
    const list = this.configTrimRuns.get(specSettingsKey(projectPath));
    return list ? [...list] : [];
  }

  /** 기록 하나를 더한다 — ring 상한은 `appendConfigTrimRun` 이 지킨다. 같은 runId 는 뒤의 것이 이긴다. */
  addConfigTrimRun(projectPath: string, run: ConfigTrimRun): void {
    const key = specSettingsKey(projectPath);
    this.configTrimRuns.set(key, appendConfigTrimRun(this.configTrimRuns.get(key) ?? [], run));
    this.bumpMutationVersion();
  }

  /** §5.10 — 되풀이 분석 재료(셸 이력 + 세션 목표). 스코프드 스냅샷을 쓰지 않는다(§9) — 화면에 실린 것만 세면 답이 흔들린다. */
  getAutoGoalMaterial(): { bashHistory: Record<string, BashEntry[]>; sessionGoals: Record<string, SessionGoal> } {
    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [k, v] of this.bashHistory) bashHistory[k] = v;
    return { bashHistory, sessionGoals: this.getSessionGoalsRecord() ?? {} };
  }

  // ─── §5.9 화면/프로그램 캡처 버블 — 사용자 생성 독립 캔버스 요소 (CommentBox 패턴) ───

  /** 캡처 버블 생성. 서버에서 ID 발급. */
  // §5.13 내부 앱 버블 — 앱마다 타입을 만들지 않고 `appId` 만 다른 그릇이다(앱이 늘어도 코어 자국이 상수).

  createAppBubble(input: {
    /** §5.4 #36 (F) — 매니저가 형식·중복을 본 클라 id(낙관 생성). 없거나 이 인스턴스에 이미 있으면 새로 짓는다. */
    id?: string;
    projectName: string;
    appId: string;
    x: number;
    y: number;
    width?: number;
    height?: number;
    title?: string;
    ref?: string;
    /** §5.4 #36 (B) — 궤도 위성으로 만들며 바로 잇는 경우. 다듬은 뒤 비면 칸을 두지 않는다. */
    linkedAgentIds?: unknown;
  }): AppBubble {
    const id = input.id !== undefined && !this.appBubbles.has(input.id) ? input.id : makeAppBubbleId();
    const linked = sanitizeLinkedAgentIds(input.linkedAgentIds);
    const bubble: AppBubble = {
      id,
      projectName: input.projectName,
      appId: input.appId,
      x: input.x,
      y: input.y,
      width: input.width ?? 200,
      height: input.height ?? 200,
      ...(input.title === undefined ? {} : { title: input.title }),
      ...(input.ref === undefined ? {} : { ref: input.ref }),
      ...(linked && linked.length > 0 ? { linkedAgentIds: linked } : {}),
      createdAt: Date.now(),
    };
    this.appBubbles.set(id, bubble);
    // Map 을 직접 만졌으므로 스냅샷 캐시(mutationVersion + 200ms TTL)를 무효화한다.
    // 빠뜨리면 생성 직후의 broadcastSnapshot 이 **버블 없는 캐시본**을 그대로 내보내,
    // 다음 활동이 있을 때까지 캔버스에 아무것도 안 뜬다.
    this.bumpMutationVersion();
    return bubble;
  }

  updateAppBubble(
    id: string,
    updates: Partial<Omit<AppBubble, 'id' | 'projectName' | 'appId' | 'createdAt'>>,
  ): AppBubble | null {
    const bubble = this.appBubbles.get(id);
    if (!bubble) return null;
    if (updates.x !== undefined) bubble.x = updates.x;
    if (updates.y !== undefined) bubble.y = updates.y;
    // §5.4 #36 (G) — 크기는 손잡이로 바뀐다. 유한한 양수만 받고 상한으로 자른다 — 손으로 보낸 PATCH 가 문자열·음수를
    //   적거나 캔버스를 통째로 덮는 노드를 만들지 않게. 못 받는 값은 칸을 건드리지 않는다(부분 페이로드 규칙과 같다).
    const width = appBubbleDimension(updates.width, APP_NODE_RESIZE.maxWidth);
    if (width !== null) bubble.width = width;
    const height = appBubbleDimension(updates.height, APP_NODE_RESIZE.maxHeight);
    if (height !== null) bubble.height = height;
    // §5.4 #36 (G) — 사용자가 크기를 정한 형태. 두 값만 받고, `null`·빈 값은 지운다([기본 크기로]). 그 밖은 무시.
    const rawSized = (updates as Record<string, unknown>)['sizedForm'];
    if (rawSized === 'nameplate' || rawSized === 'screen') bubble.sizedForm = rawSized;
    else if (rawSized === null || rawSized === '') delete bubble.sizedForm;
    // §5.4 #36 (J) ① — 결과 칸 비율. 유한한 양수만 받아 상·하한으로 자르고 `null` 은 지운다. 그 밖은 칸을 건드리지 않는다.
    const rawAspect = (updates as Record<string, unknown>)['stageAspect'];
    if (typeof rawAspect === 'number' && Number.isFinite(rawAspect) && rawAspect > 0) {
      bubble.stageAspect = Math.min(APP_CANVAS_FACE.stageAspectMax, Math.max(APP_CANVAS_FACE.stageAspectMin, rawAspect));
    } else if (rawAspect === null) {
      delete bubble.stageAspect;
    }
    if (updates.title !== undefined) bubble.title = updates.title;
    // §5.13 (L) — 노드가 가리키는 앱 작업 문서. 앱이 해석하는 열쇠라 뜻은 모르지만, 글자열이 아니면 받지 않는다
    //   (손으로 보낸 PATCH 가 객체·숫자를 적어 앱 창을 깨지 않게). 빈 글자는 지운다.
    const rawRef = (updates as Record<string, unknown>)['ref'];
    if (typeof rawRef === 'string') {
      const ref = rawRef.trim().slice(0, APP_BUBBLE_REF_MAX);
      if (ref === '') delete bubble.ref;
      else {
        bubble.ref = ref;
        this.clearWorkPreview(bubble);
      }
    } else if (rawRef === null) {
      delete bubble.ref;
    }
    if (updates.preservePinned !== undefined) bubble.preservePinned = updates.preservePinned;
    // §5.4 #36 (H) ① — 연결선 켜고 끄기. 불리언만 받는다(손으로 보낸 PATCH 의 다른 값은 칸을 건드리지 않는다 —
    //   부분 페이로드 규칙). 끄면 칸을 지운다(없음 = 보인다 — 저장본에 쓸데없는 false 를 남기지 않는다).
    const rawHidden = (updates as Record<string, unknown>)['linksHidden'];
    if (rawHidden === true) bubble.linksHidden = true;
    else if (rawHidden === false || rawHidden === null) delete bubble.linksHidden;
    // §5.4 #36 (B) — 잇기·끊기. 본문이 배열이 아니면 칸을 건드리지 않는다(부분 페이로드가 연결을 지우지 않게).
    if (updates.linkedAgentIds !== undefined) {
      const linked = sanitizeLinkedAgentIds(updates.linkedAgentIds);
      if (linked) {
        if (linked.length > 0) bubble.linkedAgentIds = linked;
        else delete bubble.linkedAgentIds;
      }
    }
    // §5.4 #36 (C) — 담긴 파일은 여기서 **비우기만** 한다. 넣는 길은 검증하는 결과 전달 창구 하나다
    //   (`setAppBubbleFile` — 프로젝트 안의 존재하는 파일만). PATCH 로 아무 경로나 적히면 그 검증이 무의미해진다.
    const rawFile = (updates as Record<string, unknown>)['file'];
    if (rawFile === null || rawFile === '') {
      delete bubble.file;
      delete bubble.fileAt; // §5.4 #36 (F) — 버전은 파일과 한 몸이다.
    }
    this.bumpMutationVersion();
    return bubble;
  }

  /**
   * §5.4 #36 (C) — 결과 전달로 담긴 파일을 적는다. `relPath` 는 호출부(매니저)가 이미 **프로젝트 안의
   * 존재하는 파일**로 검증해 루트 기준 상대 경로로 바꾼 값이다.
   * §5.4 #36 (F) — `modifiedAt`(그 파일의 수정 시각)을 결과 버전으로 함께 적는다. 모르면 칸을 지운다.
   */
  setAppBubbleFile(id: string, relPath: string, modifiedAt?: number): AppBubble | null {
    const bubble = this.appBubbles.get(id);
    if (!bubble) return null;
    // §5.4 #36 (H) ③ — 바뀌기 전 결과를 **지난 결과**로 남긴다(노드 아래 구슬 줄). 같은 파일을 다시 보낸 것은 쌓지 않는다 —
    //   그 파일은 방금 덮였다. 판정은 shared `pushPastFile` 한 벌(비교는 이 기계의 경로 규칙 — 플랫폼은 인자로 넘긴다).
    const past = pushPastFile(bubble.pastFiles, { file: bubble.file, at: bubble.fileAt }, relPath, HOST_PLATFORM);
    if (past.length > 0) bubble.pastFiles = past;
    else delete bubble.pastFiles;
    bubble.file = relPath;
    this.clearWorkPreview(bubble);
    if (typeof modifiedAt === 'number' && Number.isFinite(modifiedAt)) bubble.fileAt = modifiedAt;
    else delete bubble.fileAt;
    this.bumpMutationVersion();
    return bubble;
  }

  /** §5.4 #36 (A) — 캔버스 형태(말풍선 ↔ 버블). 대상(클라 `canUseAgentCard` 와 같은 조건)이 아니면 `ok: false` → 404/409. */
  setAgentForm(nodeId: string, form: 'card' | 'bubble'): { ok: true; form: 'card' | 'bubble' } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.customCreated !== true || agent.trashed === true) {
      return { ok: false, reason: 'not-eligible' };
    }
    if (form === 'card' && this.getAgentConfig(agent.id)?.executionMode === 'interactive-terminal') {
      return { ok: false, reason: 'not-eligible' };
    }
    if (form === 'card') agent.agentForm = 'card';
    else delete agent.agentForm;
    this.bumpMutationVersion();
    return { ok: true, form };
  }

  /**
   * §5.4 #36 (H) — 연결 보기: `hidden` 연결선 · `lens` 보기(기본 "연결된 것 위주" ↔ "작업 파일") · `bubblesHidden` 주변 버블. 표시 계층만 바꾼다.
   * 대상은 에이전트 버블 전부(아니면 `not-eligible`). 준 칸만 바꾸고(부분 페이로드가 다른 칸을 지우지 않게) 기본값은 칸을 지운다.
   * `dedicatedHidden` — §5.4 #36 (K) 전용 버블에서 체크를 푼 종류(호출부가 `normalizeDedicatedHidden` 로 고른 값).
   */
  setAgentLinkView(
    nodeId: string,
    patch: { hidden?: boolean; bubblesHidden?: boolean; lens?: 'linked' | 'files'; dedicatedHidden?: string[] },
  ): { ok: true; linksHidden: boolean; linkLens: 'linked' | 'files' } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent') return { ok: false, reason: 'not-eligible' };
    if (patch.hidden === true) agent.linksHidden = true;
    else if (patch.hidden === false) delete agent.linksHidden;
    if (patch.bubblesHidden === true) agent.bubblesHidden = true;
    else if (patch.bubblesHidden === false) delete agent.bubblesHidden;
    if (patch.lens === 'files') agent.linkLens = 'files';
    else if (patch.lens === 'linked') delete agent.linkLens;
    if (patch.dedicatedHidden !== undefined) {
      if (patch.dedicatedHidden.length > 0) agent.dedicatedHidden = patch.dedicatedHidden;
      else delete agent.dedicatedHidden;
    }
    this.bumpMutationVersion();
    return { ok: true, linksHidden: agent.linksHidden === true, linkLens: agent.linkLens === 'files' ? 'files' : 'linked' };
  }

  /** 삭제. 핀이 걸려 있으면 거절한다(§2.4 preserve-pin). */
  deleteAppBubble(id: string): boolean {
    const bubble = this.appBubbles.get(id);
    if (bubble?.preservePinned === true) return false;
    const removed = this.appBubbles.delete(id);
    if (removed) {
      this.workPreviewWatch.delete(id);
      this.bumpMutationVersion();
    }
    return removed;
  }

  getAppBubble(id: string): AppBubble | undefined {
    return this.appBubbles.get(id);
  }

  getAppBubbles(): AppBubble[] {
    return [...this.appBubbles.values()];
  }

  /** §5.4 #36 (C) — 이 sub 가 지금 도는 명령이 고른 앱 노드(도는 명령이 없으면 null). 연결 강제가 칩을 끈 명령을 가른다. */
  getExecutingAppScope(subId: string): { appNodeIds: string[]; off: boolean } | null {
    for (const queue of this.commandQueuesRef.values()) {
      const executing = queue.find((c) => c.subAgentId === subId && c.status === 'executing');
      if (executing) return { appNodeIds: commandAppNodeIds(executing), off: executing.appNodesOff === true };
    }
    return null;
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptAppBubble(bubble: AppBubble): boolean {
    if (this.appBubbles.has(bubble.id)) return false;
    this.appBubbles.set(bubble.id, { ...bubble });
    this.bumpMutationVersion();
    return true;
  }

  createCaptureBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    sourceId: string;
    sourceName: string;
    sourceKind: CaptureBubble['sourceKind'];
  }): CaptureBubble {
    const id = `capture-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const bubble: CaptureBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      sourceId: input.sourceId,
      sourceName: input.sourceName,
      sourceKind: input.sourceKind,
      createdAt: now,
      updatedAt: now,
    };
    this.captureBubbles.set(id, bubble);
    return bubble;
  }

  /** 캡처 버블 업데이트. 위치/크기/소스 등 부분 갱신. */
  updateCaptureBubble(
    id: string,
    updates: Partial<Omit<CaptureBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): CaptureBubble | null {
    const bubble = this.captureBubbles.get(id);
    if (!bubble) return null;
    if (updates.x !== undefined) bubble.x = updates.x;
    if (updates.y !== undefined) bubble.y = updates.y;
    if (updates.width !== undefined) bubble.width = updates.width;
    if (updates.height !== undefined) bubble.height = updates.height;
    if (updates.sourceId !== undefined) bubble.sourceId = updates.sourceId;
    if (updates.sourceName !== undefined) bubble.sourceName = updates.sourceName;
    if (updates.sourceKind !== undefined) bubble.sourceKind = updates.sourceKind;
    bubble.updatedAt = Date.now();
    return bubble;
  }

  /** 캡처 버블 삭제. */
  deleteCaptureBubble(id: string): boolean {
    return this.captureBubbles.delete(id);
  }

  /** 캡처 버블 단일 조회. */
  getCaptureBubble(id: string): CaptureBubble | undefined {
    return this.captureBubbles.get(id);
  }

  /** 이 인스턴스가 소유한 모든 캡처 버블 (스냅샷/체크포인트 공통). */
  getCaptureBubbles(): CaptureBubble[] {
    return [...this.captureBubbles.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptCaptureBubble(bubble: CaptureBubble): boolean {
    if (this.captureBubbles.has(bubble.id)) return false;
    this.captureBubbles.set(bubble.id, bubble);
    return true;
  }

  // §5.14 — 플레이 버블

  createPlayBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    recipe?: PlayRecipe;
  }): PlayBubble {
    const id = `play-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = Date.now();
    const bubble: PlayBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      ...(input.title !== undefined ? { title: input.title } : {}),
      ...(input.recipe !== undefined ? { recipe: input.recipe } : {}),
      status: 'idle',
      createdAt: now,
      updatedAt: now,
    };
    this.playBubbles.set(id, bubble);
    this.bumpMutationVersion();
    return bubble;
  }

  /** 좌표·크기·제목·레시피·실행 상태 전부 이 문 하나로. `recipe` 는 통째로 교체한다(반쪽 레시피는 무엇이 실행될지 모른다). */
  updatePlayBubble(
    id: string,
    updates: Partial<Omit<PlayBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>,
  ): PlayBubble | null {
    const bubble = this.playBubbles.get(id);
    if (!bubble) return null;
    const writable = bubble as unknown as Record<string, unknown>;
    for (const key of [
      'x', 'y', 'width', 'height', 'previewX', 'previewY', 'previewWidth', 'previewHeight',
      'title', 'recipe', 'status', 'url', 'port', 'attached', 'error', 'lastStartedAt', 'previewOpen', 'preservePinned',
      // §5.17 (C) — 이 목록에 없으면 값이 조용히 버려진다. 영속 자체는 레코드가 통째로 저장되므로
      //   여기 한 줄이 곧 "누가 만든 화면인지" 를 재시작 뒤에도 남기는 전부다.
      'ownerAgentId',
    ] as const) {
      if (!(key in updates)) continue;
      const value = updates[key];
      // `undefined` 를 그대로 대입하면 JSON 직렬화에서는 사라지지만 in-memory 에는 키가 남아
      // `'port' in bubble` 류 판정이 어긋난다 — 명시적으로 지운다.
      if (value === undefined) delete writable[key];
      else writable[key] = value;
    }
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return bubble;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(앱 버블과 같은 규칙). */
  deletePlayBubble(id: string): boolean {
    const bubble = this.playBubbles.get(id);
    if (!bubble) return false;
    if (bubble.preservePinned === true) return false;
    const removed = this.playBubbles.delete(id);
    if (removed) this.bumpMutationVersion();
    return removed;
  }

  getPlayBubble(id: string): PlayBubble | undefined {
    return this.playBubbles.get(id);
  }

  getPlayBubbles(): PlayBubble[] {
    return [...this.playBubbles.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptPlayBubble(bubble: PlayBubble): boolean {
    if (this.playBubbles.has(bubble.id)) return false;
    this.playBubbles.set(bubble.id, { ...bubble });
    this.bumpMutationVersion();
    return true;
  }

  // ─── §5.15 — 스펙 보드 ───

  createSpecDoc(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    body?: string;
    items?: string[];
  }): SpecDoc {
    this.specIdCounter += 1;
    const id = `spec-${Date.now().toString(36)}-${this.specIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const doc: SpecDoc = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, SPEC_TITLE_MAX),
      body: (input.body ?? '').slice(0, SPEC_BODY_MAX),
      items: (input.items ?? [])
        .slice(0, SPEC_MAX_ITEMS)
        .map((text) => this.newSpecItem(text)),
      bodyRevision: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.specDocs.set(id, doc);
    this.bumpMutationVersion();
    return doc;
  }

  /** 수용 기준 한 줄을 새 항목으로. id 는 여기서만 발급한다. */
  private newSpecItem(text: string): SpecItem {
    this.specIdCounter += 1;
    return {
      id: `sitem-${Date.now().toString(36)}-${this.specIdCounter.toString(36)}-${idTail()}`,
      text: text.slice(0, SPEC_ITEM_TEXT_MAX),
    };
  }

  /**
   * 스펙 부분 갱신(좌표·크기·제목·본문·항목). **개정 번호는 여기서만** 오르고, `body`·항목 텍스트가 실제로 바뀔 때만 +1 한다
   * — 좌표·제목·`done` 으로 올리면 하위 카드가 전부 "스펙 변경됨"이 돼 배지가 뜻을 잃는다.
   */
  updateSpecDoc(
    id: string,
    updates: Partial<Omit<SpecDoc, 'id' | 'projectName' | 'createdAt' | 'updatedAt' | 'bodyRevision'>>,
  ): SpecDoc | null {
    const doc = this.specDocs.get(id);
    if (!doc) return null;
    let contentChanged = false;

    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const value = updates[key];
      if (typeof value === 'number') doc[key] = value;
    }
    if (typeof updates.title === 'string') doc.title = updates.title.slice(0, SPEC_TITLE_MAX);
    if (typeof updates.preservePinned === 'boolean') doc.preservePinned = updates.preservePinned;
    if (typeof updates.body === 'string') {
      const next = updates.body.slice(0, SPEC_BODY_MAX);
      if (next !== doc.body) contentChanged = true;
      doc.body = next;
    }
    if (Array.isArray(updates.items)) {
      const prevText = new Map(doc.items.map((it) => [it.id, it.text]));
      const next: SpecItem[] = [];
      for (const raw of updates.items.slice(0, SPEC_MAX_ITEMS)) {
        if (!raw || typeof raw.text !== 'string') continue;
        // id 가 없거나 모르는 항목이면 새로 발급 — 클라이언트가 id 를 지어내지 못하게 한다.
        const existing = typeof raw.id === 'string' ? doc.items.find((it) => it.id === raw.id) : undefined;
        const text = raw.text.slice(0, SPEC_ITEM_TEXT_MAX);
        if (!existing) {
          contentChanged = true;
          next.push({ ...this.newSpecItem(text), ...(raw.done === true ? { done: true } : {}) });
          continue;
        }
        if (prevText.get(existing.id) !== text) contentChanged = true;
        const merged: SpecItem = { ...existing, text };
        if (raw.done === true) merged.done = true;
        else delete merged.done;
        next.push(merged);
      }
      // 항목이 사라지는 것도 스펙 내용의 변경이다(남은 카드가 근거를 잃는다).
      if (next.length !== doc.items.length) contentChanged = true;
      doc.items = next;
    }

    if (contentChanged) doc.bodyRevision += 1;
    doc.updatedAt = Date.now();
    this.bumpMutationVersion();
    return doc;
  }

  /** 수용 기준 한 줄 추가. 내용 변경이므로 개정 번호가 오른다. */
  addSpecItem(id: string, text: string): SpecDoc | null {
    const doc = this.specDocs.get(id);
    if (!doc) return null;
    if (doc.items.length >= SPEC_MAX_ITEMS) return doc;
    doc.items.push(this.newSpecItem(text));
    doc.bodyRevision += 1;
    doc.updatedAt = Date.now();
    this.bumpMutationVersion();
    return doc;
  }

  /** 카드를 만든 시점의 개정 번호를 박아 둔다 — 이후 개정과의 차이가 "스펙 변경됨"의 근거다. */
  attachSpecTask(specId: string, itemId: string, taskAgentId: string, taskSessionId: string): SpecItem | null {
    const doc = this.specDocs.get(specId);
    if (!doc) return null;
    const item = doc.items.find((it) => it.id === itemId);
    if (!item) return null;
    item.taskAgentId = taskAgentId;
    // 재확인(regenerate) 경로는 세션 키를 모른 채 들어올 수 있다 — 빈 값으로 덮지 않는다.
    if (taskSessionId) item.taskSessionId = taskSessionId;
    item.generatedRevision = doc.bodyRevision;
    doc.updatedAt = Date.now();
    this.bumpMutationVersion();
    return item;
  }

  /** 항목에서 카드 연결만 끊는다(에이전트 버블 자체는 건드리지 않는다 — 사용자 작업물). */
  detachSpecTask(specId: string, itemId: string): boolean {
    const doc = this.specDocs.get(specId);
    if (!doc) return false;
    const item = doc.items.find((it) => it.id === itemId);
    if (!item) return false;
    delete item.taskAgentId;
    delete item.taskSessionId;
    delete item.generatedRevision;
    doc.updatedAt = Date.now();
    this.bumpMutationVersion();
    return true;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(플레이·앱 버블과 같은 규칙). */
  deleteSpecDoc(id: string): boolean {
    const doc = this.specDocs.get(id);
    if (!doc) return false;
    if (doc.preservePinned === true) return false;
    const removed = this.specDocs.delete(id);
    if (removed) this.bumpMutationVersion();
    return removed;
  }

  getSpecDoc(id: string): SpecDoc | undefined {
    return this.specDocs.get(id);
  }

  getSpecDocs(): SpecDoc[] {
    return [...this.specDocs.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptSpecDoc(doc: SpecDoc): boolean {
    if (this.specDocs.has(doc.id)) return false;
    this.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
    this.bumpMutationVersion();
    return true;
  }

  // ─── §5.16 — 리뷰·승인 레인 (머지 전에 사람이 붙잡는 자리) ───

  /**
   * §5.16 — **id 발급은 여기서만.** 캡(`REVIEW_REQUESTS_MAX_PER_PROJECT`)은 프로젝트별이고, 넘치면 결정이 끝난 것부터 오래된 순으로 버린다
   * (판단 전인 pending 을 치우면 그 변경분이 본선에 갈 길이 사라진다).
   */
  createReviewRequest(input: {
    projectName: string;
    parentProjectName?: string;
    agentId: string;
    subAgentId?: string;
    worktreeNodeId?: string;
    worktreePath: string;
    branch?: string;
    baseBranch?: string;
    sourceCommit?: string;
    captureComplete?: boolean;
    files: ReviewFileChange[];
    filesTruncated?: boolean;
    diff: string;
    diffTruncated?: boolean;
  }): ReviewRequest {
    this.reviewIdCounter += 1;
    const now = Date.now();
    const files = input.files.slice(0, REVIEW_FILES_MAX);
    const req: ReviewRequest = {
      id: `review-${now.toString(36)}-${this.reviewIdCounter.toString(36)}-${idTail()}`,
      projectName: input.projectName,
      ...(input.parentProjectName ? { parentProjectName: input.parentProjectName } : {}),
      agentId: input.agentId,
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      ...(input.worktreeNodeId ? { worktreeNodeId: input.worktreeNodeId } : {}),
      worktreePath: input.worktreePath,
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
      ...(input.sourceCommit ? { sourceCommit: input.sourceCommit } : {}),
      ...(input.captureComplete !== undefined ? { captureComplete: input.captureComplete } : {}),
      files,
      ...(input.filesTruncated === true || files.length < input.files.length ? { filesTruncated: true } : {}),
      diff: input.diff.slice(0, REVIEW_DIFF_MAX_BYTES),
      ...(input.diffTruncated === true || input.diff.length > REVIEW_DIFF_MAX_BYTES ? { diffTruncated: true } : {}),
      status: 'pending',
      decisions: [],
      createdAt: now,
      updatedAt: now,
    };
    this.reviewRequests.set(req.id, req);
    this.pruneReviewRequests(req.projectName);
    this.bumpMutationVersion();
    return req;
  }

  /** 프로젝트당 개수 캡 — 결정이 끝난 것부터 오래된 순으로 버린다(pending 은 남긴다). */
  private pruneReviewRequests(projectName: string): void {
    const mine = [...this.reviewRequests.values()].filter((r) => r.projectName === projectName);
    if (mine.length <= REVIEW_REQUESTS_MAX_PER_PROJECT) return;
    const decided = mine
      .filter((r) => r.status !== 'pending')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - REVIEW_REQUESTS_MAX_PER_PROJECT;
    for (const r of decided) {
      if (over <= 0) break;
      this.reviewRequests.delete(r.id);
      over -= 1;
    }
    // 전부 pending 이라 못 줄였으면 그대로 둔다 — 판단 대기분을 버리는 것보다 낫다.
  }

  getReviewRequest(id: string): ReviewRequest | undefined {
    return this.reviewRequests.get(id);
  }

  /** 모든 리뷰 (스냅샷/체크포인트 직렬화 공통). */
  getReviewRequests(): ReviewRequest[] {
    return [...this.reviewRequests.values()];
  }

  /** 아직 결정 안 난 리뷰가 있으면 새로 만들지 않는다(§5.16 (d)). 보류(`held`)도 판단 중이다. */
  findOpenReviewRequestByAgent(agentId: string): ReviewRequest | undefined {
    let best: ReviewRequest | undefined;
    for (const r of this.reviewRequests.values()) {
      if (r.agentId !== agentId) continue;
      if (r.status !== 'pending' && r.status !== 'held') continue;
      if (!best || r.createdAt > best.createdAt) best = r;
    }
    return best;
  }

  /**
   * §5.16 — id/시각은 서버가 stamp. `status` 는 마지막 결정의 파생값으로 여기서만 계산한다(§3.1).
   * 승인 후 병합이 실패하면(`mergeOk === false`) `pending` 으로 되돌려 다시 승인할 자리를 남긴다(실패는 결정 이력에 남는다).
   */
  recordReviewDecision(
    id: string,
    input: Omit<ReviewDecision, 'id' | 'decidedAt'> & { decidedAt?: number },
  ): ReviewRequest | null {
    const req = this.reviewRequests.get(id);
    if (!req || (req.status !== 'pending' && req.status !== 'held')) return null;
    this.reviewIdCounter += 1;
    const now = input.decidedAt ?? Date.now();
    const decision: ReviewDecision = {
      id: `rdec-${now.toString(36)}-${this.reviewIdCounter.toString(36)}-${idTail()}`,
      kind: input.kind,
      ...(input.reason ? { reason: input.reason.slice(0, REVIEW_REASON_MAX) } : {}),
      decidedAt: now,
      ...(input.mergeOk !== undefined ? { mergeOk: input.mergeOk } : {}),
      ...(input.mergeError ? { mergeError: input.mergeError } : {}),
      ...(input.conflicts && input.conflicts.length > 0 ? { conflicts: input.conflicts.slice(0, REVIEW_FILES_MAX) } : {}),
      ...(input.reworkDispatched !== undefined ? { reworkDispatched: input.reworkDispatched } : {}),
    };
    req.decisions.push(decision);
    if (req.decisions.length > REVIEW_DECISIONS_MAX) {
      req.decisions.splice(0, req.decisions.length - REVIEW_DECISIONS_MAX);
    }
    req.status = decision.kind === 'approve'
      ? (decision.mergeOk === false ? 'pending' : 'approved')
      : decision.kind === 'reject' ? 'rejected' : 'held';
    req.updatedAt = now;
    this.bumpMutationVersion();
    return req;
  }

  /** 사람이 치운다 — 서버가 결정 안 난 리뷰를 스스로 지우지는 않는다(§5.16 경계). */
  deleteReviewRequest(id: string): boolean {
    const removed = this.reviewRequests.delete(id);
    if (removed) this.bumpMutationVersion();
    return removed;
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptReviewRequest(req: ReviewRequest): boolean {
    if (this.reviewRequests.has(req.id)) return false;
    this.reviewRequests.set(req.id, sanitizeReviewRequestOnLoad(req));
    this.bumpMutationVersion();
    return true;
  }

  // ─── §5.18 — 에이전트 랩 (같은 과제를 설정만 바꿔 N벌) ───

  /** §5.18 — **id 발급은 여기서만.** 초기 변형은 있어도 없어도 된다. */
  createLabRun(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    task?: string;
    acceptanceCriteria?: string[];
    baseAgentId?: string;
    variants?: { label?: string; config?: LabVariantConfig }[];
  }): LabRun {
    this.labIdCounter += 1;
    const id = `lab-${Date.now().toString(36)}-${this.labIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const run: LabRun = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, LAB_TITLE_MAX),
      task: (input.task ?? '').slice(0, LAB_TASK_MAX),
      variants: (input.variants ?? [])
        .slice(0, LAB_MAX_VARIANTS)
        .map((v, i) => this.newLabVariant(v.label ?? `V${i + 1}`, v.config ?? {})),
      status: 'draft',
      ...(input.acceptanceCriteria ? { acceptanceCriteria: [...input.acceptanceCriteria] } : {}),
      ...(input.baseAgentId ? { baseAgentId: input.baseAgentId } : {}),
      createdAt: now,
      updatedAt: now,
    };
    this.labRuns.set(id, run);
    this.pruneLabRuns(run.projectName);
    this.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌을 만든다. id 는 여기서만 발급한다. */
  private newLabVariant(label: string, config: LabVariantConfig): LabVariant {
    this.labIdCounter += 1;
    return {
      id: `lvar-${Date.now().toString(36)}-${this.labIdCounter.toString(36)}-${idTail()}`,
      label: label.slice(0, LAB_VARIANT_LABEL_MAX) || 'V',
      config: sanitizeLabVariantConfig(config),
    };
  }

  /** 프로젝트당 개수 캡 — 도는 랩은 남기고 끝난 것부터 오래된 순으로 버린다(§9 키 개수 캡). */
  private pruneLabRuns(projectName: string): void {
    const mine = [...this.labRuns.values()].filter((r) => r.projectName === projectName);
    if (mine.length <= LAB_RUNS_MAX_PER_PROJECT) return;
    const idle = mine.filter((r) => r.status !== 'running').sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - LAB_RUNS_MAX_PER_PROJECT;
    for (const r of idle) {
      if (over <= 0) break;
      if (r.preservePinned === true) continue;
      this.labRuns.delete(r.id);
      over -= 1;
    }
  }

  /** 도는 중에는 과제를 못 바꾼다(표가 무엇을 비교했는지 모르게 된다). 변형 목록은 `setLabVariants` 로만 — 실행 결과를 실수로 지우지 않게 문을 나눈다. */
  updateLabRun(
    id: string,
    updates: Partial<Pick<LabRun, 'x' | 'y' | 'width' | 'height' | 'title' | 'task' | 'acceptanceCriteria' | 'baseAgentId' | 'preservePinned'>>,
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;

    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const v = updates[key];
      if (typeof v === 'number' && Number.isFinite(v)) run[key] = v;
    }
    if (typeof updates.title === 'string') run.title = updates.title.slice(0, LAB_TITLE_MAX);
    if (typeof updates.task === 'string' && run.status !== 'running') {
      run.task = updates.task.slice(0, LAB_TASK_MAX);
    }
    if (updates.acceptanceCriteria && run.status !== 'running') run.acceptanceCriteria = [...updates.acceptanceCriteria];
    if (typeof updates.baseAgentId === 'string') run.baseAgentId = updates.baseAgentId;
    if (typeof updates.preservePinned === 'boolean') run.preservePinned = updates.preservePinned;

    run.updatedAt = Date.now();
    this.bumpMutationVersion();
    return run;
  }

  /** 이미 실행된 변형의 결과는 지키고 설정만 덮는다 — 편집 한 번에 측정값이 사라지면 비교 근거가 없다. */
  setLabVariants(id: string, variants: { id?: string; label?: string; config?: LabVariantConfig }[]): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const byId = new Map(run.variants.map((v) => [v.id, v]));
    const next: LabVariant[] = [];
    for (const incoming of variants.slice(0, LAB_MAX_VARIANTS)) {
      const prev = incoming.id ? byId.get(incoming.id) : undefined;
      if (prev) {
        next.push({
          ...prev,
          label: (incoming.label ?? prev.label).slice(0, LAB_VARIANT_LABEL_MAX) || prev.label,
          config: sanitizeLabVariantConfig(incoming.config ?? prev.config),
        });
      } else {
        next.push(this.newLabVariant(incoming.label ?? `V${next.length + 1}`, incoming.config ?? {}));
      }
    }
    run.variants = next;
    if (run.promotedVariantId && !next.some((v) => v.id === run.promotedVariantId)) {
      delete run.promotedVariantId;
    }
    run.updatedAt = Date.now();
    this.recomputeLabStatus(run);
    this.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌 추가(패널의 [+ 변형 추가]). 상한을 넘으면 null. */
  addLabVariant(id: string, label: string, config?: LabVariantConfig): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    if (run.variants.length >= LAB_MAX_VARIANTS) return null;
    run.variants.push(this.newLabVariant(label, config ?? {}));
    run.updatedAt = Date.now();
    this.bumpMutationVersion();
    return run;
  }

  /** 변형 한 벌 제거. 만들어진 에이전트·워크트리는 남는다(사람이 만든 작업물을 데려가지 않는다). */
  removeLabVariant(id: string, variantId: string): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const before = run.variants.length;
    run.variants = run.variants.filter((v) => v.id !== variantId);
    if (run.variants.length === before) return run;
    if (run.promotedVariantId === variantId) delete run.promotedVariantId;
    run.updatedAt = Date.now();
    this.recomputeLabStatus(run);
    this.bumpMutationVersion();
    return run;
  }

  /** 워크트리 생성보다 먼저 회차를 예약해 중복 발사와 수용 기준 변경을 막는다. */
  prepareLabVariant(id: string, variantId: string, commandId: string): boolean {
    const run = this.labRuns.get(id);
    const variant = run?.variants.find((v) => v.id === variantId);
    if (!run || !variant || variant.result?.status === 'pending' || variant.result?.status === 'running') return false;
    const now = Date.now();
    if (run.status !== 'running') run.startedAt = now;
    delete run.finishedAt;
    delete variant.agentId;
    delete variant.sessionId;
    delete variant.worktreePath;
    delete variant.worktreeProjectName;
    delete variant.branch;
    variant.result = {
      status: 'pending', commandId, testedConfig: { ...variant.config },
      acceptance: labAcceptance('pending', run.acceptanceCriteria ?? [], []),
    };
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    this.bumpMutationVersion();
    return true;
  }

  /** 실행이 걸린 변형에 카드·워크트리를 붙이고 `pending → running`. */
  attachLabVariantRun(
    id: string,
    variantId: string,
    info: {
      commandId?: string;
      agentId: string;
      sessionId: string;
      worktreeProjectName?: string;
      worktreePath?: string;
      branch?: string;
      startedAt?: number;
    },
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const variant = run.variants.find((v) => v.id === variantId);
    if (!variant) return null;
    if (variant.result?.commandId !== info.commandId || (info.commandId && variant.result?.status !== 'pending')) return null;
    const now = info.startedAt ?? Date.now();
    variant.agentId = info.agentId;
    variant.sessionId = info.sessionId;
    if (info.worktreeProjectName) variant.worktreeProjectName = info.worktreeProjectName;
    if (info.worktreePath) variant.worktreePath = info.worktreePath;
    if (info.branch) variant.branch = info.branch;
    const prepared = variant.result?.status === 'pending' ? variant.result : undefined;
    variant.result = { ...prepared, status: 'running', startedAt: now };
    run.startedAt = run.startedAt ?? now;
    delete run.finishedAt;
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    this.bumpMutationVersion();
    return run;
  }

  /** 명령 완료 콜백(`setOnComplete`)에서만 부른다. 못 읽은 값은 넣지 않는다(§5.18) — `undefined` 필드는 비운 채 둔다. */
  finishLabVariant(
    id: string,
    variantId: string,
    result: Omit<LabResult, 'startedAt'> & { startedAt?: number },
  ): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    const variant = run.variants.find((v) => v.id === variantId);
    if (!variant) return null;
    // Git 변경량을 기다리는 동안 중복 완료나 다른 회차로 넘어갈 수 있다.
    if (variant.result?.commandId !== result.commandId || (result.commandId
      && variant.result?.status !== 'running' && variant.result?.status !== 'pending')) return null;
    const now = Date.now();
    const startedAt = result.startedAt ?? variant.result?.startedAt;
    const finishedAt = result.finishedAt ?? now;
    const acceptance = result.acceptance ?? variant.result?.acceptance;
    const merged: LabResult = {
      status: result.status,
      ...(result.commandId ? { commandId: result.commandId } : {}),
      ...(variant.result?.testedConfig ? { testedConfig: variant.result.testedConfig } : {}),
      ...(acceptance ? { acceptance } : {}),
      ...(startedAt !== undefined ? { startedAt } : {}),
      finishedAt,
      ...(startedAt !== undefined ? { durationMs: Math.max(0, finishedAt - startedAt) } : {}),
      ...(result.filesChanged !== undefined ? { filesChanged: result.filesChanged } : {}),
      ...(result.additions !== undefined ? { additions: result.additions } : {}),
      ...(result.deletions !== undefined ? { deletions: result.deletions } : {}),
      ...(result.inputTokens !== undefined ? { inputTokens: result.inputTokens } : {}),
      ...(result.outputTokens !== undefined ? { outputTokens: result.outputTokens } : {}),
      ...(result.costUsd !== undefined ? { costUsd: result.costUsd } : {}),
      ...(result.model ? { model: result.model } : {}),
      ...(result.summary ? { summary: result.summary.slice(0, LAB_SUMMARY_MAX) } : {}),
      ...(result.error ? { error: result.error.slice(0, LAB_SUMMARY_MAX) } : {}),
    };
    variant.result = merged;
    run.updatedAt = now;
    this.recomputeLabStatus(run);
    if (run.status === 'done') run.finishedAt = now;
    this.bumpMutationVersion();
    return run;
  }

  /** 승격한 변형을 표에 남긴다(`기본값` 배지). 실제 설정 저장은 호출부가 `setAgentConfig` 로 한다. */
  markLabPromoted(id: string, variantId: string): LabRun | null {
    const run = this.labRuns.get(id);
    if (!run) return null;
    if (!canPromoteLabResult(run.variants.find((v) => v.id === variantId)?.result)) return null;
    run.promotedVariantId = variantId;
    run.updatedAt = Date.now();
    this.bumpMutationVersion();
    return run;
  }

  /** 파생 상태 계산 — 서버만 한다(§3.1). 하나라도 도는 중이면 running, 하나라도 끝났으면 done. */
  private recomputeLabStatus(run: LabRun): void {
    const results = run.variants.map((v) => v.result).filter((r): r is LabResult => r !== undefined);
    if (results.some((r) => r.status === 'running' || r.status === 'pending')) {
      run.status = 'running';
      return;
    }
    run.status = results.length > 0 ? 'done' : 'draft';
  }

  /** 이 에이전트가 어느 랩의 어느 변형인지 역인덱스 — 완료 콜백이 한 번에 찾는다. */
  findLabVariantByAgent(agentId: string): { run: LabRun; variant: LabVariant } | undefined {
    for (const run of this.labRuns.values()) {
      const variant = run.variants.find((v) => v.agentId === agentId);
      if (variant) return { run, variant };
    }
    return undefined;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(스펙·플레이 버블과 같은 규칙). */
  deleteLabRun(id: string): boolean {
    const run = this.labRuns.get(id);
    if (!run) return false;
    if (run.preservePinned === true) return false;
    const removed = this.labRuns.delete(id);
    if (removed) this.bumpMutationVersion();
    return removed;
  }

  getLabRun(id: string): LabRun | undefined {
    return this.labRuns.get(id);
  }

  getLabRuns(): LabRun[] {
    return [...this.labRuns.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptLabRun(run: LabRun): boolean {
    if (this.labRuns.has(run.id)) return false;
    this.labRuns.set(run.id, sanitizeLabRunOnLoad(run));
    this.bumpMutationVersion();
    return true;
  }

  // ─── §5.20 스크립트 선반 (Shelf) ───

  /** §5.20 — 초기 항목은 있어도 없어도 된다(가져오기가 이 문으로 들어온다). */
  createShelfBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    items?: ShelfImportDraftItem[];
  }): ShelfBubble {
    this.shelfIdCounter += 1;
    const id = `shelf-${Date.now().toString(36)}-${this.shelfIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const bubble: ShelfBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, SHELF_TITLE_MAX),
      items: (input.items ?? []).slice(0, SHELF_MAX_ITEMS).map((it) => this.newShelfItem(it)),
      createdAt: now,
      updatedAt: now,
    };
    this.shelfBubbles.set(id, bubble);
    this.pruneShelfBubbles(bubble.projectName);
    this.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄을 만든다. id 는 여기서만 발급하고 아이콘·색은 고정 목록 안으로 강제한다. */
  private newShelfItem(draft: ShelfImportDraftItem): ShelfItem {
    this.shelfIdCounter += 1;
    const now = Date.now();
    const kind: ShelfItemKind = draft.kind === 'prompt' ? 'prompt' : 'command';
    const command = (draft.command ?? '').slice(0, SHELF_COMMAND_MAX);
    const prompt = (draft.prompt ?? '').slice(0, SHELF_PROMPT_MAX);
    return {
      id: `sitem-${Date.now().toString(36)}-${this.shelfIdCounter.toString(36)}-${idTail()}`,
      label: (draft.label || '').slice(0, SHELF_LABEL_MAX) || (kind === 'command' ? 'command' : 'prompt'),
      kind,
      ...(kind === 'command' ? { command } : { prompt }),
      icon: normalizeShelfIcon(draft.icon, kind),
      color: normalizeShelfColor(draft.color),
      createdAt: now,
      updatedAt: now,
    };
  }

  /** 프로젝트당 개수 캡 — 오래된 것부터 버리되 고정된 선반은 남긴다(§9 키 개수 캡). */
  private pruneShelfBubbles(projectName: string): void {
    const mine = [...this.shelfBubbles.values()].filter((b) => b.projectName === projectName);
    if (mine.length <= SHELF_BUBBLES_MAX_PER_PROJECT) return;
    const old = [...mine].sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - SHELF_BUBBLES_MAX_PER_PROJECT;
    for (const b of old) {
      if (over <= 0) break;
      if (b.preservePinned === true) continue;
      this.shelfBubbles.delete(b.id);
      over -= 1;
    }
  }

  /** 선반 부분 갱신 — 좌표·크기·제목·핀이 이 문 하나로 들어온다(항목은 별도 문). */
  updateShelfBubble(
    id: string,
    updates: Partial<Pick<ShelfBubble, 'x' | 'y' | 'width' | 'height' | 'title' | 'preservePinned'>>,
  ): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    if (typeof updates.x === 'number') bubble.x = updates.x;
    if (typeof updates.y === 'number') bubble.y = updates.y;
    if (typeof updates.width === 'number') bubble.width = updates.width;
    if (typeof updates.height === 'number') bubble.height = updates.height;
    if (typeof updates.title === 'string') bubble.title = updates.title.slice(0, SHELF_TITLE_MAX);
    if (typeof updates.preservePinned === 'boolean') bubble.preservePinned = updates.preservePinned;
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄 추가. 상한을 넘으면 `null`(호출부가 409 로 돌려준다). */
  addShelfItem(id: string, draft: ShelfImportDraftItem): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    if (bubble.items.length >= SHELF_MAX_ITEMS) return null;
    bubble.items.push(this.newShelfItem(draft));
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return bubble;
  }

  /** `lastRun` 은 이 문으로 지우지 않는다(이름만 고쳐도 "한 번도 안 눌렀다"가 된다). 종류를 바꿀 때만 비운다 — 셸·프롬프트 결과는 뜻이 다르다. */
  updateShelfItem(
    id: string,
    itemId: string,
    updates: Partial<Pick<ShelfItem, 'label' | 'kind' | 'command' | 'cwd' | 'prompt' | 'targetAgentId' | 'icon' | 'color'>>,
  ): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;

    if (typeof updates.label === 'string') item.label = updates.label.slice(0, SHELF_LABEL_MAX);
    if (updates.kind === 'command' || updates.kind === 'prompt') {
      if (updates.kind !== item.kind) {
        item.kind = updates.kind;
        delete item.lastRun;
      }
    }
    if (typeof updates.command === 'string') item.command = updates.command.slice(0, SHELF_COMMAND_MAX);
    if (typeof updates.prompt === 'string') item.prompt = updates.prompt.slice(0, SHELF_PROMPT_MAX);
    if (typeof updates.cwd === 'string') {
      const cwd = updates.cwd.trim();
      if (cwd) item.cwd = cwd;
      else delete item.cwd;
    }
    if (typeof updates.targetAgentId === 'string') {
      const target = updates.targetAgentId.trim();
      if (target) item.targetAgentId = target;
      else delete item.targetAgentId;
    }
    if (updates.icon !== undefined) item.icon = normalizeShelfIcon(updates.icon, item.kind);
    if (updates.color !== undefined) item.color = normalizeShelfColor(updates.color);
    item.updatedAt = Date.now();
    bubble.updatedAt = item.updatedAt;
    this.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄 삭제. */
  removeShelfItem(id: string, itemId: string): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const next = bubble.items.filter((i) => i.id !== itemId);
    if (next.length === bubble.items.length) return null;
    bubble.items = next;
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return bubble;
  }

  /** 항목 순서 바꾸기 — 목록에 있는 id 만, 빠진 것은 뒤에 그대로 남긴다. */
  reorderShelfItems(id: string, order: string[]): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const byId = new Map(bubble.items.map((i) => [i.id, i]));
    const out: ShelfItem[] = [];
    for (const itemId of order) {
      const hit = byId.get(itemId);
      if (!hit) continue;
      byId.delete(itemId);
      out.push(hit);
    }
    bubble.items = [...out, ...byId.values()];
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return bubble;
  }

  /**
   * §5.20 — 초안은 `normalizeShelfImport` 를 거친 것만. `replace=true` 면 교체, 아니면 덧붙이기.
   * 상한을 넘는 분은 버리고 들어간 수를 돌려준다(화면이 "20개 중 12개"를 말할 수 있게).
   */
  importShelfItems(id: string, drafts: ShelfImportDraftItem[], replace: boolean): { bubble: ShelfBubble; added: number; dropped: number } | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const base = replace ? [] : bubble.items;
    const room = Math.max(0, SHELF_MAX_ITEMS - base.length);
    const taken = drafts.slice(0, room);
    bubble.items = [...base, ...taken.map((d) => this.newShelfItem(d))];
    bubble.updatedAt = Date.now();
    this.bumpMutationVersion();
    return { bubble, added: taken.length, dropped: drafts.length - taken.length };
  }

  /** 실행 시작 — 그 줄의 마지막 결과를 `running` 으로 갈아 끼운다. */
  startShelfItemRun(id: string, itemId: string, seed?: { agentId?: string; sessionId?: string }): ShelfItem | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;
    item.lastRun = {
      status: 'running',
      startedAt: Date.now(),
      ...(seed?.agentId ? { agentId: seed.agentId } : {}),
      ...(seed?.sessionId ? { sessionId: seed.sessionId } : {}),
    };
    item.updatedAt = item.lastRun.startedAt;
    bubble.updatedAt = item.updatedAt;
    this.bumpMutationVersion();
    return item;
  }

  /** 못 읽은 값은 채우지 않는다(§5.20) — `undefined` 필드는 그대로 두어 화면이 `—` 로 그린다. */
  finishShelfItemRun(
    id: string,
    itemId: string,
    result: Partial<Omit<ShelfItemRun, 'status' | 'startedAt'>> & { status: ShelfRunStatus },
  ): ShelfItem | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;
    const prev = item.lastRun;
    const startedAt = prev?.startedAt ?? Date.now();
    const finishedAt = result.finishedAt ?? Date.now();
    const output = result.output !== undefined
      ? result.output.slice(-SHELF_RUN_OUTPUT_MAX_CHARS)
      : undefined;
    item.lastRun = {
      ...(prev ?? {}),
      status: result.status,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(result.outputTruncated !== undefined ? { outputTruncated: result.outputTruncated } : {}),
      ...(result.error !== undefined ? { error: result.error } : {}),
      ...(result.agentId !== undefined ? { agentId: result.agentId } : {}),
      ...(result.sessionId !== undefined ? { sessionId: result.sessionId } : {}),
    };
    item.updatedAt = finishedAt;
    bubble.updatedAt = finishedAt;
    this.bumpMutationVersion();
    return item;
  }

  /** 선반 삭제. 고정된 선반은 거절한다(§2.4 preserve-pin). */
  deleteShelfBubble(id: string): boolean {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return false;
    if (bubble.preservePinned === true) return false;
    const removed = this.shelfBubbles.delete(id);
    if (removed) this.bumpMutationVersion();
    return removed;
  }

  /** §5.20 — 도는 줄만 돌려준다. 마감된 줄까지 잡으면 사람이 그 카드에 직접 시킨 일이 선반 결과로 덮인다(랩 변형 마감과 같은 규율). */
  findShelfItemByAgent(agentId: string): { bubble: ShelfBubble; item: ShelfItem } | undefined {
    for (const bubble of this.shelfBubbles.values()) {
      for (const item of bubble.items) {
        if (item.lastRun?.status === 'running' && item.lastRun.agentId === agentId) {
          return { bubble, item };
        }
      }
    }
    return undefined;
  }

  getShelfBubble(id: string): ShelfBubble | undefined {
    return this.shelfBubbles.get(id);
  }

  getShelfBubbles(): ShelfBubble[] {
    return [...this.shelfBubbles.values()];
  }

  /** §3.2.2 identity 복구 — 이미 있는 id 는 건드리지 않는다(디스크가 메모리를 덮지 않게). */
  acceptShelfBubble(bubble: ShelfBubble): boolean {
    if (this.shelfBubbles.has(bubble.id)) return false;
    this.shelfBubbles.set(bubble.id, sanitizeShelfBubbleOnLoad(bubble));
    this.bumpMutationVersion();
    return true;
  }


  // ─── §5.22 — 권한·감사 경계 ───

  /** `processHookEvent` 안에서만 부른다. 실패해도 그래프 처리를 멈추지 않는다 — 감사는 기록이지 판정이 아니다. */
  private recordAuditFromHook(payload: HookEventPayload, agent: BubbleData): void {
    try {
      if (!payload.tool_name) return;
      const projectName = this.getAgentProjectName(agent.id)
        ?? this.projects.get(normalize(this.sessionCwds.get(payload.session_id) ?? ''))?.name
        ?? null;
      if (!projectName) return;
      // 타임라인 좌측 dot 색은 그 에이전트의 설정 색(버블과 같은 색). 없으면 클라 기본값이 쓴다.
      const agentColor = this.getAgentConfig(agent.id)?.color;
      this.auditLogService.record({
        projectName,
        sessionId: payload.session_id,
        agentId: agent.id,
        agentLabel: agent.label,
        ...(payload._vibisualSubAgentId ? { subAgentId: payload._vibisualSubAgentId } : {}),
        ...(agentColor ? { agentColor } : {}),
        toolName: payload.tool_name,
        toolInput: payload.tool_input ?? null,
        ...(payload.tool_use_id ? { toolUseId: payload.tool_use_id } : {}),
        roots: this.getAuditRoots(projectName, payload.cwd ?? this.sessionCwds.get(payload.session_id)),
      });
    } catch (err) {
      logger.debug('[audit] hook record skipped', err);
    }
  }

  /**
   * §5.22 `outside` 경계 — 프로젝트 루트와 세션 cwd 둘 다(어느 쪽이든 들면 안). 승인 창구와 훅 경로가 **이 함수 하나**를 써야 판정이 갈리지 않는다.
   * 루트를 못 찾으면 빈 배열 = `outside` 판정 안 함(등록 전 몇 초의 호출이 전부 밖으로 찍히지 않게).
   */
  getAuditRoots(projectName: string, cwd?: string | null): string[] {
    const roots: string[] = [];
    const projectPath = projectName ? this.getProjectByName(projectName)?.path : undefined;
    if (projectPath) roots.push(projectPath);
    if (cwd && cwd.trim() && !roots.some((r) => samePath(r, cwd))) roots.push(cwd.trim());
    return roots;
  }

  /** 승인 창구(`/api/permission-check`)가 먼저 적는 줄 — `tool_use_id` 가 없어 뒤따르는 훅 이벤트가 찾아올 표식을 건다. */
  recordAuditCall(input: AuditRecordInput): string | null {
    try {
      const id = this.auditLogService.record(input).id;
      // §9 — 스냅샷 캐시는 mutationVersion 으로 무효화된다. 여기를 빼면 방금 적은 줄이
      //   200ms 동안 화면과 체크포인트 양쪽에서 안 보인다(내부 mutate 의 고전적 함정).
      this.bumpMutationVersion();
      return id;
    } catch (err) {
      logger.debug('[audit] call record skipped', err);
      return null;
    }
  }

  /** 승인 카드가 뜬 줄에 "물었다"는 표식. */
  markAuditEscalated(projectName: string, entryId: string): void {
    this.auditLogService.markEscalated(projectName, entryId);
    this.bumpMutationVersion();
  }

  /** 사람(또는 정책)의 답을 그 줄에 적는다. */
  recordAuditDecision(
    projectName: string,
    entryId: string,
    decision: 'allow' | 'deny',
    source: AuditDecisionSource,
    reason?: string,
  ): boolean {
    const ok = this.auditLogService.recordDecision(projectName, entryId, decision, source, reason);
    if (ok) this.bumpMutationVersion();
    return ok;
  }

  /**
   * §3.2.3 — 보존 설정이 바뀐 직후 지금 들고 있는 원장 전부에 새 상한을 적용한다.
   * 잘린 줄이 있으면 true(호출부가 브로드캐스트·저장을 결정한다).
   */
  applyAuditRetention(): boolean {
    const changed = this.auditLogService.applyRetention();
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  /** 그 프로젝트의 경계 스위치(없으면 기본 = 전부 묻는다). */
  getAuditBoundary(projectName: string): AuditBoundaryConfig {
    return this.auditLogService.getBoundary(projectName);
  }

  /** 경계 스위치 갱신 — 부분 페이로드도 나머지 값을 잃지 않는다. */
  setAuditBoundary(projectName: string, patch: Partial<AuditBoundaryConfig>): AuditBoundaryConfig {
    const next = this.auditLogService.setBoundary(projectName, patch);
    this.bumpMutationVersion();
    return next;
  }

  /** 조회용 — 그 프로젝트의 원장 한 장(없으면 undefined). */
  getAuditLog(projectName: string): ProjectAuditLog | undefined {
    return this.auditLogService.getSnapshot().find((l) => l.projectName === projectName);
  }

  // ─── §5.3 #12-3 — 자물쇠 ───

  /** 이 인스턴스가 든 프로젝트별 자물쇠(스냅샷·집행 공용 — 원래 이름 키). 빈 프로젝트는 싣지 않는다. */
  getPathLocksByProject(): Record<string, PathLock[]> {
    const out: Record<string, PathLock[]> = {};
    for (const [name, list] of this.pathLocks) {
      if (list.length > 0) out[name] = list.map((l) => ({ ...l }));
    }
    return out;
  }

  /** 그 프로젝트의 자물쇠(없으면 빈 배열). */
  getPathLocks(projectName: string): PathLock[] {
    return (this.pathLocks.get(projectName) ?? []).map((l) => ({ ...l }));
  }

  /**
   * `changed` 면 방송·저장은 호출부가 정한다. 상한(`PATH_LOCK_MAX_PER_PROJECT`)을 넘는 새 자물쇠·못 쓰는 대상(상대경로 등)은 `rejected`
   * — 오래된 것을 풀어 자리를 내지 않는다(건 보호가 조용히 사라진다). 이미 잠긴 대상은 잠근 시각을 새로 찍지 않는다.
   */
  updatePathLocks(
    projectName: string,
    lock: readonly PathLockTarget[],
    unlock: readonly string[],
    now: number = Date.now(),
  ): { changed: boolean; rejected: number; locks: PathLock[] } {
    const current = this.pathLocks.get(projectName) ?? [];
    const unlockIds = new Set(unlock);
    const next = current.filter((l) => !unlockIds.has(l.id));
    const have = new Set(next.map((l) => l.id));
    let rejected = 0;
    for (const target of lock) {
      const built = buildPathLock(target, HOST_PLATFORM, now);
      if (!built) { rejected++; continue; }
      if (have.has(built.id)) continue;
      if (next.length >= PATH_LOCK_MAX_PER_PROJECT) { rejected++; continue; }
      have.add(built.id);
      next.push(built);
    }
    const changed = next.length !== current.length || next.some((l, i) => l.id !== current[i]?.id);
    if (changed) {
      if (next.length > 0) this.pathLocks.set(projectName, next);
      else this.pathLocks.delete(projectName);
      // §9 — 스냅샷 캐시는 mutationVersion 으로 무효화된다. 빠뜨리면 방금 건 자물쇠가 화면에 늦게 뜬다.
      this.bumpMutationVersion();
    }
    return { changed, rejected, locks: next.map((l) => ({ ...l })) };
  }

  // ─── §5.21 — 비용·토큰 지도 ───

  /** 바뀌면 true(방송·저장은 호출부). 활성 세션만 넘긴다 — 조용한 세션은 값이 안 변하고, 스캐너도 mtime·size 가 같으면 파일을 열지 않는다. */
  sweepCostMap(registry: ModelRegistry | null, now: number = Date.now()): boolean {
    const sessions: CostSweepSession[] = [];
    for (const sub of subAgentManager.getAllSubsFlat()) {
      const projectName = this.getAgentProjectName(sub.parentAgentId);
      const cwd = this.getAgentCwdByAgentId(sub.parentAgentId);
      if (!projectName || !cwd) continue;
      const config = this.getAgentConfig(sub.parentAgentId);
      // 어느 원장을 읽을지는 그 세션이 실제로 돈 엔진이다(`agentEngineOf`) — 헤드리스로 되돌린 버블에 남은
      //   옛 `cliKind` 를 읽으면 클로드 세션을 코덱스 기록에서 찾아 비용이 통째로 빠진다.
      const provider = agentEngineOf(config) === 'codex' ? 'codex' : 'claude';
      // §5.26 (P) ④ — 교대로 넘긴 옛 세션도 그 탭의 것이다. 넘기기 직전 턴(압축)이 아직 안 읽혔을 수 있어, 넘긴 시각을 활동 시각으로 한 번 더 본다.
      const owned: { sessionId: string; lastAt: number }[] = [];
      if (sub.sessionId) owned.push({ sessionId: sub.sessionId, lastAt: sub.lastActivityAt || 0 });
      for (const h of sub.sessionLineage ?? []) {
        if (h.reason === 'rollover' && h.sessionId) owned.push({ sessionId: h.sessionId, lastAt: h.endedAt });
      }
      for (const { sessionId, lastAt } of owned) {
        const quiet = now - lastAt > COST_MAP_ACTIVE_WINDOW_MS;
        const alreadyRead = provider === 'codex'
          ? this.costMapService.hasMeasuredSession(projectName, sessionId)
          : this.costMapService.hasSession(projectName, sessionId);
        if (quiet && alreadyRead) continue;
        sessions.push({
          sessionId,
          provider,
          agentId: sub.parentAgentId,
          subAgentId: sub.id,
          label: sub.label,
          cwd,
          projectName,
        });
      }
    }
    if (sessions.length === 0) return false;

    // §9 (D) — 턴은 워커가 읽는다. 아직 읽는 중인 세션은 이번에 넘기지 않는다(넘기면 "측정 없음"으로 굳어 다시 안 읽는다).
    const claudeTurns = new Map<string, TurnTokenUsage[] | null>();
    const ready = sessions.filter((s) => {
      if (s.provider === 'codex') return true;
      const turns = peekSessionTurns(s.cwd, s.sessionId);
      if (turns === undefined) return false;
      claudeTurns.set(s.sessionId, turns);
      return true;
    });
    const changed = this.costMapService.sweep(
      ready,
      (_cwd, sessionId, provider) => provider === 'codex'
        ? readCodexTokenUsage(sessionId)
        : claudeTurns.get(sessionId) ?? null,
      registry,
      now,
    );
    if (changed) this.bumpMutationVersion();
    return changed;
  }

  // §5.3 #28 — 콘티(Conti)

  /** 콘티 단건 조회 */
  getConti(id: string): Conti | undefined {
    return this.contis.get(id);
  }

  /** 모든 콘티 (snapshot/checkpoint 직렬화 공통) */
  getContis(): Conti[] {
    return [...this.contis.values()];
  }

  /** agentId 가 소유한 콘티 (createdAt asc) */
  getContisByAgent(agentId: string): Conti[] {
    return [...this.contis.values()]
      .filter((c) => c.agentId === agentId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** 콘티 신규 추가 (id 는 미리 발급됨, ContiManager.contiId.conti() 또는 호출자 발급) */
  addConti(c: Conti): void {
    this.contis.set(c.id, c);
  }

  /** 콘티 삭제 */
  deleteConti(id: string): boolean {
    return this.contis.delete(id);
  }

  /** 콘티에 frame append. 반환=신규 frame. id 는 호출자 발급. */
  addContiFrame(contiId: string, frame: ContiFrame): ContiFrame | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.frames.push(frame);
    return frame;
  }

  /** 콘티 frame 인덱스 기반 삭제 */
  deleteContiFrame(contiId: string, frameIndex: number): boolean {
    const c = this.contis.get(contiId);
    if (!c) return false;
    if (frameIndex < 0 || frameIndex >= c.frames.length) return false;
    c.frames.splice(frameIndex, 1);
    return true;
  }

  /** §5.3 #28 — 드래그앤드롭 순서 변경. 같은 인덱스·범위 밖이면 무동작. */
  moveContiFrame(contiId: string, fromIndex: number, toIndex: number): boolean {
    const c = this.contis.get(contiId);
    if (!c) return false;
    if (fromIndex < 0 || fromIndex >= c.frames.length) return false;
    if (toIndex < 0 || toIndex >= c.frames.length) return false;
    if (fromIndex === toIndex) return false;
    const [moved] = c.frames.splice(fromIndex, 1);
    if (!moved) return false;
    c.frames.splice(toIndex, 0, moved);
    c.updatedAt = Date.now();
    return true;
  }

  /** 콘티 frame title/action patch (LLM 미경유) */
  patchContiFrame(
    contiId: string,
    frameIndex: number,
    updates: { title?: string; action?: string },
  ): ContiFrame | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames[frameIndex];
    if (!f) return null;
    if (updates.title !== undefined) f.title = updates.title.slice(0, 200);
    if (updates.action !== undefined) f.action = updates.action.slice(0, 400);
    return f;
  }

  /** 콘티 element 단건 교체 (LLM patch 결과 적용) */
  replaceContiElement(
    contiId: string,
    frameId: string,
    elementId: string,
    next: ContiElement,
  ): ContiElement | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames.find((x) => x.id === frameId);
    if (!f) return null;
    const idx = f.elements.findIndex((e) => e.id === elementId);
    if (idx < 0) return null;
    f.elements[idx] = next;
    return next;
  }

  /** 콘티 element 단건 조회 — patch LLM 호출 전 현재값 확보용 */
  findContiElement(
    contiId: string,
    frameId: string,
    elementId: string,
  ): { conti: Conti; frame: ContiFrame; element: ContiElement } | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames.find((x) => x.id === frameId);
    if (!f) return null;
    const e = f.elements.find((x) => x.id === elementId);
    if (!e) return null;
    return { conti: c, frame: f, element: e };
  }

  /** snapshot/checkpoint 직렬화 (Object) */
  getContisRecord(): Record<string, Conti> {
    // §9 (2d) — 얕은 사본. 콘티는 `c.frames.push` 처럼 제자리로 많이 바뀌는데, 그 값들은
    //   공유 참조라 memo 가 걸려도 내용은 최신이다. memo 가 막는 것은 순회 비용뿐.
    return this.memoSlice('contis', this.contis, () => Object.fromEntries(this.contis));
  }

  /** §5.3 #28 (L) — 수정 시 frames 통째 교체. title 도 갱신, updatedAt 만 bump(id/agentId/workId/createdAt 보존). */
  updateContiFrames(contiId: string, frames: ContiFrame[], title?: string): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.frames = frames;
    if (title !== undefined) c.title = title.slice(0, 200);
    c.updatedAt = Date.now();
    return c;
  }

  /** §5.13 (Q) — `updatedAt` 은 건드리지 않는다: "edited" 마커는 컷 변경을 뜻해, 판형만 고른 콘티가 고쳐진 것처럼 보이면 안 된다. */
  setContiPreset(contiId: string, presetId: StoryboardPresetId): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.presetId = presetId;
    this.bumpMutationVersion();
    return c;
  }

  /** §5.13 (Q) — 마지막 한 건만 든다. 쌓으면 체크포인트가 이력으로 부푼다(§3.2.3) — 지난 문서는 앱 쪽 목록에 있다. */
  setContiRenderLink(contiId: string, link: ContiRenderLink): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.render = link;
    this.bumpMutationVersion();
    return c;
  }

  /** §5.3 #28 (L) — 콘티 작업 트래커. */
  getActiveContiWork(agentId: string): ActiveContiWork | undefined {
    return this.activeContiWork.get(agentId);
  }

  /** 모든 인플라이트 작업 (snapshot 직렬화용) */
  getActiveContiWorkRecord(): Record<string, ActiveContiWork> {
    return this.memoSlice('activeContiWork', this.activeContiWork, () =>
      Object.fromEntries(this.activeContiWork));
  }

  /** 작업 시작 — workId 발급 후 트래커에 저장. 이미 있으면 덮어쓰지 않고 기존 반환. */
  startContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork {
    const existing = this.activeContiWork.get(agentId);
    if (existing) return existing;
    const work: ActiveContiWork = {
      workId: `work-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      source,
      startedAt: Date.now(),
    };
    this.activeContiWork.set(agentId, work);
    return work;
  }

  /** 첫 응답으로 Conti 가 만들어진 뒤 호출 — contiId 머지. */
  attachContiIdToWork(agentId: string, contiId: string): boolean {
    const w = this.activeContiWork.get(agentId);
    if (!w) return false;
    w.contiId = contiId;
    return true;
  }

  /** 사용자가 명시적으로 새 콘티 작업을 시작하고 싶을 때 호출 — 기존 트래커 항목 폐기 후 새로 발급. */
  resetContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork {
    this.activeContiWork.delete(agentId);
    return this.startContiWork(agentId, source);
  }
}

/** 싱글턴 인스턴스 */
export const projectGraph = new ProjectGraph();
