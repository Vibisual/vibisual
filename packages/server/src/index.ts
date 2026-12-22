import { agentRuleShell, isShellToolName, PresentedFileTracker, presentedFilesIn } from '@vibisual/shared';
import { peekCodexUsage, readCodexUsage } from './services/codexUsageService.js';
import express from 'express';
import cors from 'cors';
import os from 'node:os';
import path from 'node:path';
import fs from 'node:fs';
import { getAppNodeRuntime } from './services/appNodeRuntime.js';
import { computeDelegationStrip, applyDelegationStrip, resolveEdgeCommandMode, resolveEffectiveDelegationPolicy, hasUsableTools, type DelegationStripDecision } from './services/taskEdgeDelegation.js';
import { randomUUID } from 'node:crypto';
import { exec } from 'node:child_process';
import multer from 'multer';
import {
  DEFAULT_PORT,
  SESSION_SCAN_INTERVAL,
  FILE_EXISTENCE_CHECK_INTERVAL,
  SATELLITE_TYPES,
  IFRAME_PROXY_PATH,
  AGENT_IDLE_THRESHOLD_MS,
  AGENT_IDLE_SWEEP_INTERVAL_MS,
  INTERRUPT_RECONCILE_INTERVAL_MS,
  ZOMBIE_EXECUTING_GRACE_MS,
  SUBAGENT_DORMANT_IDLE_MS,
  SESSION_PROBE_INTERVAL_MS,
  TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS,
  TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT,
  TASK_EDGE_AUTO_REWORK_COMMAND_LABEL,
  SUPPORTED_UI_LOCALES,
  resolveOsUiLocale,
  AGENT_CARD_ENV_BASE,
  AGENT_CARD_ENV_TOKEN,
  buildAgentFeedbackBlock,
  CLAUDE_USAGE_POLL_INTERVAL_MS,
  CLAUDE_AUTH_POLL_INTERVAL_MS,
  CLAUDE_ACCOUNT_DEFAULT_ID,
  isClaudeAccountId,
  isClaudeAccountSlotDirName,
  CLAUDE_AUTO_UPDATE_BOOT_DELAY_MS,
  HOOK_TRANSPORT_REFRESH_DELAY_MS,
  SESSION_GOAL_TEXT_MAX,
  SESSION_GOAL_STEP_SKILLS_MAX,
  buildSessionGoalRules,
  buildSessionGoalState,
  buildSessionGoalProtocol,
  CONTEXT_SOURCE_IDS,
  CONTEXT_PLUGIN_ID_PREFIX,
  VERIFICATION_VERDICT_SCHEMA_GUIDE,
  COST_MAP_SWEEP_INTERVAL_MS,
  normalizeTodoStatus,
} from '@vibisual/shared';
import type {
  HookEventPayload,
  WSMessage,
  SubAgentStreamEvent,
  QueuedCommand,
  AgentConfig,
  TaskEdge,
  UiLocale,
  Conti,
  AgentQuestions,
  AgentQuestionItem,
  ClaudeUsageInfo,
  ClaudeAuthStatus,
  ClaudeAccountsState,
  VerificationVerdict,
  VerificationKind,
  VerificationAttempt,
  EscalationReason,
  AutoAgentRun,
  ChatCommandTarget,
  ChatCommandSession,
} from '@vibisual/shared';
// §4 (설정 3층) — 빠진 칸을 상수로 메우지 않기 위한 기준선(내장 + 설정 창).
import { resolveAgentDefaults } from '@vibisual/shared';
import { engineForProvider, isLockedLiveFollowUpRecord, isPendingQueuedCommand, isUnfinishedQueuedCommand, planSessionRollover, resolveSessionRollover, shouldAbortRollover } from '@vibisual/shared';
// §4 (첫 실행 온보딩) ③ — 폴더를 고르기 전 생성 요청을 서버도 같은 코드로 거절한다.
import { NO_PROJECT_FOLDER_ERROR } from '@vibisual/shared';
import type { CmdAttentionKind, RolloverTail, SessionRolloverInput, SessionRolloverStatus } from '@vibisual/shared';
import { formatProcessGuardNotice } from '@vibisual/shared';
import { processGuard } from './services/processGuard.js';
import type { StorageCleanupResult } from '@vibisual/shared';
import { runStorageCleanup } from './services/storageRetention.js';
// §5.5 #17-11 — 세션 반복 실행(루프).
import type { SessionLoop, SessionLoopMode, SessionLoopContextMode, SessionGoalStepStatus } from '@vibisual/shared';
import { approvePlan, checklistFileDone, onRelayEnded, resetPlan, type LocalPlanHooks, type RelayLoopRequest } from './services/localPlanService.js';
import {
  TOKEN_SAVER_LIMITS,
  normalizeTokenSaverSettings,
  capMapSize,
  capSetSize,
  SESSION_KEYED_MAP_MAX,
  SESSION_LOOP_MAX_ITERATIONS,
  SESSION_LOOP_DEFAULT_TOTAL,
  SESSION_LOOP_DEFAULT_INTERVAL_MS,
  SESSION_LOOP_MAX_INTERVAL_MS,
  SESSION_LOOP_COMMAND_MAX,
  SESSION_LOOP_COMPACT_COMMAND,
  SESSION_LOOP_CLEAR_COMMAND,
  SESSION_LOOP_PATH_MAX,
  SESSION_LOOP_MAX_COST_USD_LIMIT,
  SESSION_LOOP_MAX_DURATION_LIMIT_MS,
  AGENT_COMPACT_COMMAND,
  buildAgentSelfCompactRule,
  planSilentPreCompact,
  heirCutByImmediate,
  isInternalSlashCommand,
  withoutSlashCommandFlag,
} from '@vibisual/shared';
// §5.5 #17-11 ⑫(a)(g) — 루프 회차 프롬프트 합성(순수 모듈) + 누적 비용 추정(모델 레지스트리 가격).
import { composeLoopRoundText } from './services/sessionLoopPrompt.js';
import { sessionsNeedingKick } from './services/queueWatchdog.js';
import { captureAgentWorkCommandIds, hasUnfinishedCommandDependencies, followsWaitingSessionCommand } from './services/agentWorkDependencies.js';
// §5.5 #17-35 — 검증(Verify): 프롬프트 조립·판정 해석은 화면 없이 시험되는 순수 모듈에 있다.
import { parseVerificationVerdict, recordedSkillRecipe, summarizePlayRecipe, NO_RECIPE } from './services/verificationPrompt.js';
import type { VerifyRecipeInfo } from './services/verificationPrompt.js';
import { verificationScopeError } from './services/verificationScope.js';
import { VerificationAutomationService, buildVerificationAutomationPrompt } from './services/verificationAutomation.js';
import { getVerificationAutomationAdapter } from './services/verificationAutomationAdapter.js';
export { setVerificationAutomationAdapter } from './services/verificationAutomationAdapter.js';
export type { VerificationAutomationAdapter, VerificationObservation } from './services/verificationAutomationAdapter.js';
import { parseVerificationTarget, type VerificationTarget } from '@vibisual/shared';
import { resolveVerificationDemoFrames } from './services/verificationFrames.js';
import { calculateTokenCost, resolveAliasToLatest } from '@vibisual/shared';
// §5.5 #17-18 — 덧말 처리 방식(대기/합치기/즉시).
import type { CommandDispatchMode } from '@vibisual/shared';
// §5.13 (R-10) — 명령 한 건의 턴·시간 상한(제작 앱의 '빠른 초안 / 정교하게').
import { normalizeRunLimits } from './services/commandRunLimits.js';
import { normalizeExecutionRequirements } from './services/commandExecutionRequirements.js';
import { normalizeAppNodeIds } from '@vibisual/shared';
import {
  DEFAULT_COMMAND_DISPATCH_MODE,
  normalizeCommandDispatchMode,
  isReadOnlyHookAgent,
  READ_ONLY_HOOK_AGENT_ERROR,
  VERIFICATION_FOCUS_MAX,
  VERIFICATION_REASON_MAX,
  VERIFY_RECORDED_SKILL_PATH,
  VERIFICATION_DEMO_DIR,
  VERIFICATION_DEMO_EXPECTED_MAX,
} from '@vibisual/shared';
import type { VerificationRun, VerificationDemo } from '@vibisual/shared';
import { absorbMergeFollowUps } from './services/followUpMerge.js';
import { prioritizeImmediateFollowUp } from './services/immediateFollowUpQueue.js';
import { findLiveFollowUpBase, isLiveFollowUpLocked, isLiveFollowUpPending, settleLockedLiveFollowUp, trySendLiveFollowUp } from './services/liveFollowUp.js';
import { LiveFollowUpTranscriptWatch, liveFollowUpEvidenceTarget } from './services/liveFollowUpEvidence.js';
import { resolveSessionTranscript } from './services/sessionLivenessProbe.js';
import { isCodexAppServerTurnRunning, steerCodexAppServerTurn } from './services/codexRunner.js';
import { permissionBroker } from './services/permissionBroker.js';
import { codexPermissionHooksRequired } from './services/codexPermissionPolicy.js';
// §5.3 #12-3 — 자물쇠. 판정은 shared 한 벌, 호스트 값·엔진에 돌려줄 사유는 이 모듈 한 곳.
import { findToolLockHitsOnHost } from './services/pathLockGate.js';
import { bumpHookPolicyEpoch, setHookPolicyLocksPresent } from './services/hookPolicy.js';
import { bootStageMarker, mainTaskMiddleware, runMainTask } from './services/mainTaskLog.js';
import { startSweep, SWEEP_PHASE_MS } from './services/sweepSchedule.js';
import { buildPreviewControlRule, buildPreviewPresenceTurnLine } from '@vibisual/shared';
import { AutoAgentRuntime } from './services/autoAgentRuntime.js';
import {
  LOOPBACK_INGRESS_HEADER,
  LOOPBACK_INGRESS_VALUE,
  redactSecrets,
  COMMAND_QUEUE_MAX_PER_SESSION,
  WS_BATCH_INTERVAL,
  WS_BATCH_INTERVAL_MAX,
  WS_BATCH_BACKOFF_FACTOR,
  CHECKPOINT_BATCH_INTERVAL,
  CHECKPOINT_BATCH_INTERVAL_MAX,
  CHECKPOINT_BATCH_BACKOFF_FACTOR,
  CHECKPOINT_QUIET_SWEEP_MS,
  PROJECT_IDLE_UNLOAD_MS,
  PROJECT_IDLE_UNLOAD_SWEEP_MS,
  PROJECT_IDLE_UNLOAD_PRESSURE_MS,
  QUIET_PURGE_TICK_MS,
} from '@vibisual/shared';
import { broadcast } from './broadcastBus.js';
import { graphManager } from './services/projectGraphManager.js';
import { modelRegistryService } from './services/modelRegistryService.js';
import { userDefaultsService } from './services/userDefaultsService.js';
import { type FolderContextMenuWish } from './services/folderContextMenuService.js';
// §4 앱 테마 — 사용자 테마 폴더(`~/.vibisual/themes`) 목록과 창 색. 고른 id 는 위 user-defaults 가 든다.
import { appThemeService } from './services/appThemeService.js';
import {
  mountPluginRoutes,
  buildPluginPromptSection,
  buildPluginPromptSectionParts,
  getPluginFactsForProjects,
  getSpecReadingStates,
  specStopGate,
  verifySpecCitationsFrom,
} from './services/pluginHost.js';
import { buildSpecSystemRules, SPEC_DRIVEN_ID } from '@vibisual/plugins';
import {
  AutoGoalSentLists, EMPTY_AUTO_GOAL_TURN_PARTS, buildAutoGoalTurnParts, dropsConversationHistory, type AutoGoalTurnParts,
} from './services/autoGoalTurnContext.js';
import { isSlashCommandText } from './services/turnPrompt.js';
import { buildAutoGoalHookContext } from './services/autoGoalHookContext.js';
// §5.3 #10-4 오케스트라(지휘 모드) — 켬/끔 2층 · 세부 설정 · 지휘 규칙은 shared, 판정은 orchestraRuntime.
import {
  buildOrchestraConductorRules,
  buildOrchestraConductorRulesSplit,
  type OrchestraConductorRulesArgs,
  clipOrchestraRequest,
  orchestraPreparationForRequest,
  orchestraReadyEngines,
  resolveOrchestraEnabled,
  type BubbleData,
  type OrchestraEdgeRef,
  type OrchestraMemberRef,
  type OrchestraCliEngine,
  type OrchestraRun,
  computeConfigTrim,
  configTrimContextOf,
  resolveConfigTrimEnabled,
  type ConfigTrimRun,
} from '@vibisual/shared';
import {
  addOrchestraRunTokens,
  buildConductorTurnConfig,
  checkOrchestraKickoff,
  collectOrchestraMemberIds,
  orchestraEngineOf,
  orchestraMemberProviderAllowed,
  orchestraRunIdForCommand,
  settleConductorTurn,
  settleSelfCommand,
  shouldEnqueueSelfCommand,
  buildOrchestraHop,
  addOrchestraRunHop,
  recordOrchestraVerification,
  shouldInterceptOrchestra,
  type OrchestraCheck,
} from './services/orchestraRuntime.js';
import { orchestraCritiqueFirings, orchestraRunForDispatch } from './services/orchestraDispatch.js';
import { OrchestraResultCollector } from './services/orchestraResultCollector.js';
import { specReadingService } from './services/specReadingService.js';

/** §5.11 정독 게이트 — "이 파일을 건드렸다"로 세는 도구들(경로 축 라우팅의 재료). */
const SPEC_TOUCH_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);
import { isContextSourceOn, buildSpawnContextSwitches, type MeasuredPart } from './services/contextInventory.js';
import { ensureAgentCardGuides, ensureCardRulesDoc } from './services/cardRulesDoc.js';
// §5.11 훅 세션 집행 판정 — 라우트 클로저 밖에 둬야 테스트가 그 행동을 잡는다.
import { buildHookEnforcementBlock as buildHookBlock } from './services/hookEnforcement.js';
import {
  recordInstructionsLoaded,
  getInstructionsLoaded,
  summarizeInstructionsLoaded,
} from './services/instructionsLoadedService.js';
// §5.26 (B) — 팀원 이름 추출(판본마다 자리가 달라 넓게 받는다).
import { extractTeammateNames } from './services/insuranceLedger.js';
// §5.26 (E) — 복원 브리핑 문구 조립(요약이 안 실은 것만 · 한 턴 한정).
import { buildFreshResurrectBlock, buildRecoveryBlock, buildRolloverBlock, hasNotCarried } from './services/compactDiff.js';
import { takeHookRecoveryBriefing } from './services/compactRecoveryHook.js';
import { isCompactPending, type CompactTables } from './services/compactRequest.js';
import { buildSessionLedgerRule, buildSessionRecallLine } from '@vibisual/shared';
import { resolveLedgerLineage } from './services/sessionLedger.js';
import { fileSize as ledgerFileSize } from './services/insuranceVault.js';
import {
  hookDirectiveId, isHookTurnAssembledByUs, isLedgerDirectiveCommand, isSessionLoopRoundCommand, ledgerDirectivePieces, recordLedgerDirective,
} from './services/sessionLedgerIntake.js';
import { describeSessionRollover } from './services/sessionRolloverStatus.js';
import {
  recordSubagentStatusLine,
  getSubagentStatusLine,
  listSubagentStatusLines,
} from './services/subagentStatusLineService.js';
import { mountAppBodyParsers, mountAppRoutes } from './services/appHost.js';
import { mountHookIngressBodyParser } from './services/hookIngressBody.js';
import { sessionMemoBodyParser } from './services/sessionMemoBodyParser.js';
import { mountLargeBodyParsers } from './services/largeBodyParsers.js';
import { isPortAlive, killByPort, respawn } from './services/processChecker.js';
import { estimateLabCostUsd, getModelPricing, DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import { captureLabCompletion } from './services/labVariant.js';
import { PLAY_ALIVE_SWEEP_MS } from '@vibisual/shared';
import { checkPlay, stopAllPlays } from './services/playRunner.js';
import { discoverProjectMetas, hasProjectSaveData, migrateLegacy, migrateLegacySaveRootToProjectDirs, pruneOrphanWorktreeDirs, SaveScheduler } from './services/statePersistence.js';
import { noteHookFired } from './services/hookFireBroadcaster.js';
// §5.5 #17-33 ⑦ — 손으로 하던 갱신을 앱이 대신하는 자리(마켓 클론 + 뒤처진 설치본).
import { startClaudePluginAutoRefresh } from './services/claudePluginRefresh.js';
import {
  loadAppState,
  saveAppState,
  appStateAddOpenProject,
  appStateRemoveOpenProject,
  appStatePruneStaleProjectNames,
  appStateGetRetention,
  appStateGetTokenSaver,
  appStateGetBgTaskProbe,
  appStateGetSessionProbe,
  appStateGetProcessGuard,
  appStateGetExternalTopBudget,
  appStateGetExternalFolderMergeDepth,
  appStateGetWebGroup,
  appStatePruneMissingClosedTabs,
} from './services/appState.js';
import { ensureHooksInstalledEverywhere, installHooksIntoNewCoworkHomes } from './services/hookInstaller.js';
// §3.6 (판올림 번호 발급 대기) — 훅 이벤트 생명주기 분류(순수 모듈 + 단위 테스트).
//   라우트 안에 부등호로 흩어져 있으면 새 이벤트를 등록할 때마다 조용히 틀린다.
import {
  isTurnEndEventName,
  isFailedTurnEnd,
  bubbleResumeFrom,
  isSessionEndEvent,
  marksActivity,
  raisesAwaitingInput,
  clearsAwaitingInput,
  endsCompaction,
  needsSnapshotRefresh,
  isTaskLedgerEvent,
  modelIdsFromHookBody,
} from './services/hookEventClass.js';
import { readUsageCollectorStatus } from './services/statusLineInstaller.js';
import { keepVibisualHooksInPlace, setCodexHooksEnabled, setUsageCollectorEnabled } from './services/hookLifetime.js';
import { buildClaudeUsage } from './services/claudeUsageService.js';
import { probeClaudeUsage, readCachedUsageSnapshot } from './services/claudeUsageProbe.js';
import { apiCreditService, openaiCreditService, type ApiCreditService } from './services/apiCreditService.js';
import { API_CREDIT_CONTINUE_PROMPT, API_CREDIT_CONSOLE_MIN_INTERVAL_MS, API_CREDIT_CONSOLE_REFRESH_MS, codexCustomModelProvider, codexWindowsAsLimits } from '@vibisual/shared';
import type { UsageProbeFailure, UsageProbeSnapshot } from './services/claudeUsageProbe.js';
import { getMemoryDiagnostics, startMemoryMonitor, pressureLevelOf, sampleMemory, setQuietPurgeStatSource } from './services/memoryMonitor.js';
import { getQuietPurgeStat, tickQuietPurge } from './services/quietPurge.js';
import { claudeAuthService } from './services/claudeAuthService.js';
import {
  buildClaudeAccountsState,
  createClaudeAccountSlot,
  deleteClaudeAccountSlot,
  getActiveClaudeAccountId,
  isUsageReportFromActiveClaudeAccount,
  listClaudeAccountSlotIds,
  selectClaudeAccount,
  syncAllClaudeAccountSlots,
} from './services/claudeAccounts.js';
import { AUTO_COMPACT_RECHECK_MS, claudeAutoCompactService } from './services/claudeAutoCompactService.js';
import { isAutoCompactModelName, readAutoCompactWindowValue } from '@vibisual/shared';
import { AccountReconnectWatch, authIdentity } from './services/accountReconnect.js';
import { claudeSetupService } from './services/claudeSetupService.js';
import { codexAuthService } from './services/codexAuthService.js';
import { codexSetupService } from './services/codexSetupService.js';
import { invalidateCodexBinCache } from './services/codexCli.js';
import { managedEngineService } from './services/managedEngineService.js';
import { codexModelService } from './services/codexModelService.js';
import { codexInventoryService } from './services/codexInventoryService.js';
import { buildCodexContextArgs } from './services/codexContextSources.js';
import { readCodexEffectiveConfigFor } from './services/codexConfigService.js';
import { codexReviewService } from './services/codexReviewService.js';
import type { CodexReviewMode } from '@vibisual/shared';
import { getCodexHookState } from './services/codexHookInstaller.js';
import { invalidateClaudeBinCache, setClaudeBinOverrideWriter } from './services/claudeBin.js';
import { isAgentViewEnabled, reconcileOnBoot as agentViewReconcileOnBoot } from './services/claudeAgentViewService.js';
import { toLocalHookPayload } from './services/localHookPayload.js';
import { getClaudeVersionInfo, autoUpdateClaudeIfEnabled, onClaudeInstallSettled } from './services/claudeVersionService.js';
import { agentTracker, setSnapshotScheduler as setAgentTrackerSnapshotScheduler } from './services/agentTracker.js';
import {
  carrySessionJsonl,
  discoverSessions,
  findPidBySession,
  getSessionJsonlPath,
  isProcessAlive,
  readContextInfo,
  scanSessionLivenessAsync,
  setLivenessProbeListener,
  type SessionLiveness,
} from './services/sessionDiscovery.js';
import { SessionLifecycleManager } from './services/sessionLifecycle.js';
import { subAgentManager, recordCmdTermSession } from './services/subAgentManager.js';
import { resolveCmdHookKind } from './services/cmdLaunchEnv.js';
import { type CmdSignalOutcome } from './services/cmdTerminalArbitration.js';
import { cmdHookSignalOf, type CmdHookSignal } from './services/cmdHookSignal.js';
// §4 엔진 다리 — 우리가 띄운 세션에 실린 Claude Code 모드의 신고(턴·생존·사용량).
import { engineBridge } from './services/engineBridge.js';
import { parseEngineBridgeReport, rateLimitsFromEngine, ENGINE_BRIDGE_HEARTBEAT_MS } from '@vibisual/shared';
// §5.3 #10-2 (위임 결과 복구) — dispatch 결과를 대기 소켓과 따로 쥐는 장부 · 대기 허브 · 소유권 판정.
import {
  createDispatchJobRegistry,
  createDispatchWaiterHub,
  dispatchOutcomeFromCommand,
  dispatchRequestFingerprint,
  isDispatchJobSucceeded,
  isDispatchRequestKeyConflict,
  isTerminalDispatchJobStatus,
  parseDispatchRequestKey,
  dispatchStatusGrantInstructions,
  parseDispatchStatusGrants,
  parseDispatchStatusWaitMs,
  parseDispatchWait,
  resolveDispatchRequester,
  toDispatchJobView,
  undeliveredDispatchResultInstructions,
  waitForDispatchStatus,
  type DispatchJob,
  type DispatchJobOutcome,
} from './services/taskEdgeDispatchJobs.js';
// §5.5 #17-17 ⑪(l) — 에이전트가 답 안에 끼워 넣은 무대 블록을 스트림에서 수확한다(새 창구 ❌).
import { StageBlockIngest } from './services/stageBlockIngest.js';
import { buildAgentCardPromptParts, buildAgentIntentFirstRules } from '@vibisual/shared';
// §5.5 #17-9 ⑦ — 자식 도구 한 줄 요약 · Task 결과 본문 추출(판본 흔들림을 흡수하는 순수 함수).
import { describeToolTarget, extractTaskResultText } from './services/subagentActivity.js';
import { reapOrphanedPidsFromPreviousRun } from './services/processTree.js';
// 경로 대소문자 정책 SSOT — win32/darwin 만 접고 linux 는 접지 않는다(`shared/pathCase.ts`).
import { HOST_PLATFORM, pathKey, samePath } from './services/pathKey.js';
import { findReferencedCommandAttachment, resolveCommandAttachments } from './services/commandAttachmentOwnership.js';
import { openFile, openFileAtSearch, openFolder } from './services/editorLauncher.js';
import { iframeProxyHandler } from './services/iframeProxy.js';
import { gitStatusService } from './services/gitStatusService.js';
import { contiId, parseContiResponse } from './services/contiManager.js';
import { logger } from './logger.js';
import { hasForeignSubAgent, subAgentOwnerGuard } from './services/subAgentOwnerGuard.js';
import { onTranscriptChange } from './services/transcriptWatch.js';
import { enableAsyncDiskWrites, flushPendingDiskWritesSync } from './services/diskWriteQueue.js';
import { CheckpointCoalescer, setActiveCheckpointCoalescer } from './services/checkpointCoalescer.js';
import { diagnosticService, recordDiagnostic } from './services/diagnosticService.js';
import { createSnapshotBroadcastScheduler } from './services/snapshotBroadcastScheduler.js';
import { deferStartupJob } from './services/startupJobs.js';
import { reportBootProgress } from './services/bootProgress.js';

// §3.7 — desktop in-process 진입점이 server 코어를 라이브러리로 쓰기 위한 re-export.
// `@vibisual/server` 단일 import 지점에서 코어 API를 모두 가져갈 수 있게 한다.
export { setBroadcastSink, broadcast, type BroadcastSink } from './broadcastBus.js';
// §3.7 · §9 「창이 뜬 직후의 메인 스레드」 ② — 본체 창이 처음 보이면 desktop main 이 부른다. 그때부터
// 부팅 한 번짜리 확인(설치·로그인·사용량·코덱스·훅 전송)이 원래 순서대로 한 칸씩 돈다.
export { releaseStartupJobs } from './services/startupJobs.js';
// §3.7 · §9 「시작 화면(스플래시)」 — 스플래시가 떠 있으면 desktop main 이 줄을 먼저 풀고(`'splash'`), 남은 수가
// 0 이 된 뒤에 본체 창을 보인다. 부팅 진척은 스플래시 문구용이다(표시 전용).
export { pendingStartupJobCount, type StartupJobRelease } from './services/startupJobs.js';
export { setBootProgressSink } from './services/bootProgress.js';
// §9 — 체크포인트 디스크 쓰기 워커. desktop main 의 before-quit 가 남은 쓰기를 마무리하고 워커를 내린다.
export { shutdownDiskWriteQueue, flushPendingDiskWritesSync, getDiskWriteQueueStats } from './services/diskWriteQueue.js';
// §9 — 코얼레스된 체크포인트 창. desktop main 의 before-quit 가 디스크 큐를 내리기 **직전에**
// 이걸 불러 미저장분을 동기로 마무리한다(§3.2.1 내구성 — `app.exit(0)` 은 'exit' 를 안 돌린다).
export { flushPendingCheckpointSave, hasPendingCheckpointSave } from './services/checkpointCoalescer.js';
export { flushAll as flushPendingStreamWrites } from './services/streamBufferStore.js';
export {
  handleClientMessage,
  handleClientDisconnect,
  buildConnectionMessages,
  shutdownIframeLogStreamer,
  shutdownServerLogService,
  type ClientConnection,
} from './websocket.js';
// desktop in-process 모드는 hook 전용 loopback 리스너 포트로 직접 훅을 설치한다.
export { ensureClaudeHooksInstalled, ensureHooksInstalledEverywhere } from './services/hookInstaller.js';
// §3.7 — 훅 입구 워커의 빠른 길이 보는 정책 판본·자물쇠 유무.
export { getHookPolicyState, subscribeHookPolicy, type HookPolicyState } from './services/hookPolicy.js';
// §9 멈춤 원인 기록 — 데스크톱 멈춤 감시가 멈춘 구간에 돈 일을 묻는다. 기록 버퍼가 한 벌이도록 패키지 뿌리로만 내보낸다.
export { mainTaskMiddleware, recordMainTask, runMainTask, summarizeMainTasks } from './services/mainTaskLog.js';
export type { HookInstallAllResult } from './services/hookInstaller.js';
// §4 — 사용량 수집기(statusLine). desktop main 이 부팅 시 이미 설치된 경우에만 포트·토큰을 갱신한다.
export { refreshStatusLineIfInstalled } from './services/statusLineInstaller.js';
// §3.6 「수명」 · §5.7 #24-3 — 훅은 앱이 켜져 있는 동안만 둔다. desktop main 이 켤 때(상태 줄 켬 동기화)·
//   끌 때(정상 종료·OS 종료)·제거기 정리 모드에서 부른다.
export { retireVibisualHooks, removeVibisualHooksForUninstall, syncUsageCollectorAtBoot, syncCodexHooksAtBoot } from './services/hookLifetime.js';
export type { HookRetireSummary } from './services/hookLifetime.js';
// §4 — 진단 에러 로그: desktop main 이 자기 프로세스 에러를 recordDiagnostic 으로 적재.
export { recordDiagnostic, diagnosticService } from './services/diagnosticService.js';
// Persistent SubAgent child — desktop main 의 before-quit 핸들러가
// `subAgentManager.shutdownAllPersistentChildren()` 으로 long-lived claude 자식들을 깨끗이 종료.
// §4 API 크레딧 — 데스크톱 main 이 키를 OS 보안 저장소(safeStorage)로 감싸는 손을 꽂는다.
export { setApiCreditCipher, type ApiCreditCipher } from './services/apiCreditService.js';
export { subAgentManager, buildInteractiveClaudeArgs, buildInteractiveCliPrefill, parseCmdTermId, buildBashTimeoutEnv, buildAgentTokenSaverEnv, prepareInteractiveRulesDir, recordCmdTermSession, getCmdResumeSession } from './services/subAgentManager.js';
// §4 (CMD ⑭) — PTY 를 여는 desktop 이 쓰는 CLI 별 신원·코덱스 준비물.
export { buildCmdIdentityEnv, noteCmdTermKind, prepareCodexCmdLaunch } from './services/cmdLaunchEnv.js';
// §5.11 — CMD 세션에도 집행 플러그인의 지시를 싣는다(desktop 터미널 매니저가 rules 파일에 함께 기록).
export { buildInteractivePluginBlockForAgent } from './services/pluginHost.js';
// § 프로세스 트리 누수 — desktop 의 PTY(cmd.exe→claude) 종료 시 Windows 트리 전체를 회수하는 데 재사용.
export { killTree } from './services/processTree.js';
// §5.3 #9-2 — desktop 이 koffi 로 지은 Windows 묶음 바인딩을 넣고(`runServer()` 앞), CMD 터미널 PTY 를 같은 감시에 등록한다.
export {
  processGuard,
  setProcessContainmentBackend,
  type ContainmentBackend,
  type ContainmentHandle,
  type ContainmentLimits,
  type ContainmentEvent,
  type ProcessGuardOwner,
} from './services/processGuard.js';
// §3.2.4 J축 — desktop 이 입력 유휴·창 캐시 비우기·memory.log 기록을 주입한다(`runServer()` 앞).
export { setQuietPurgeHooks, type QuietPurgeHooks } from './services/quietPurge.js';
/** desktop main 이 직접 띄우는 네이티브 대화상자·OS 알림의 언어. main 에서는 i18next 를 못 쓰므로 언어만 읽어 `main/strings.ts` 표에서 문구를 고른다. */
export function getUiLocale(): UiLocale {
  return graphManager.getUiLocale();
}
/** §4 언어 기본값 — desktop main 이 `runServer()` 앞에서 넣는 OS 언어. 저장된 언어가 없을 때만 쓴다(넣지 않으면 영어 씨앗). */
let osUiLocale: UiLocale | null = null;
export function setOsUiLocale(osLocale: string): void {
  osUiLocale = resolveOsUiLocale(osLocale);
}
export type { FolderContextMenuWish };
export function getFolderContextMenuWish(): FolderContextMenuWish {
  return folderContextMenu.wish();
}
export function subscribeFolderContextMenuWish(cb: (wish: FolderContextMenuWish) => void): () => void {
  return folderContextMenu.subscribe(cb);
}
export function setFolderContextMenuStatus(status: import('@vibisual/shared').FolderContextMenuStatus): void {
  folderContextMenu.setStatus(status);
}
/**
 * §4 앱 테마 — desktop main 이 칠하는 창 바탕·제목줄 버튼 색. `getUiLocale()` 과 같은 얇은 주입이다
 * (desktop main 은 설정 저장소도 테마 폴더도 직접 알지 못한다). 화면과 같은 해석을 거친 값이다.
 */
export { currentAppThemeChrome as getAppThemeChrome, subscribeAppThemeChrome } from './services/appThemeService.js';
/**
 * §4 메신저 브리지 — 폰에서 고를 수 있는 명령 대상 전량(프로젝트 → 에이전트 → 세션).
 * 팬아웃 스냅샷을 쓰지 마라 — §9 스코프드라 창이 선언하지 않은 프로젝트의 `agents`·`subAgents` 가 빠져, 열린 탭에 따라 폰 목록에서 에이전트가 사라진다(§9 ④ 전역 집계는 항상 전량).
 * 그래서 이 조회만 `getSnapshot()`(범위 미적용·서버 내부용)에서 만든다. desktop main 은 `graphManager` 를 직접 알지 못한다.
 */
/** §9 멈춤 원인 기록 — 멈춤 줄에 붙이는 부하 문맥(열린 프로젝트 수 · 일하는 버블 수). 스냅샷을 짓지 않는 싼 셈만. */
export function getMainLoadContext(): { projects: number; activeAgents: number } {
  return { projects: graphManager.getProjectNames().length, activeAgents: graphManager.getActiveAgentCountAll() };
}

/** 부팅 줄에서 저장소 정리의 차례(ms) — 줄은 이 값의 순서로만 돈다. 디스크를 오래 쓰는 일이라 다른 확인보다 뒤에 둔다. */
const STORAGE_CLEANUP_ORDER_MS = 60_000;

/** §9 멈춤 원인 기록 — 주기 작업을 이름 붙여 잰다(멈춤 줄의 `tasks=[…]`). */
function timedMainTask(label: string, fn: () => void): () => void {
  return () => { runMainTask(label, fn); };
}

export function listChatCommandTargets(): ChatCommandTarget[] {
  const snap = graphManager.getSnapshot();
  const out: ChatCommandTarget[] = [];
  for (const agent of snap.agents) {
    // §5.5 #17-29 — 훅 버블은 읽기 전용이라 목록에도 올리지 않는다(골라도 서버가 403 이다).
    if (agent.customCreated !== true || typeof agent.path !== 'string' || !agent.path) continue;
    const sessions: ChatCommandSession[] = subAgentManager.getAllSubs(agent.id).map((sub) => ({
      id: sub.id,
      label: sub.label,
      status: sub.status,
      ...(sub.lastCommand ? { lastCommand: sub.lastCommand } : {}),
      ...(sub.dormant ? { dormant: true } : {}),
      ...(sub.blocked ? { blocked: true } : {}),
    }));
    out.push({
      agentId: agent.id,
      label: agent.label,
      sessionId: agent.path,
      project: snap.agentProjects[agent.id] ?? '',
      queued: (snap.commandQueues[agent.id] ?? []).length,
      sessions,
    });
  }
  return out;
}
/**
 * §5.5 #17-20 ⑩ — 앱이 접힐 때 붙어 있던 디버그 세션을 정리한다.
 * 남겨 두면 어댑터 자식 프로세스와 소켓이 그대로 살아 다음 실행에서 포트를 물고 있다.
 */
export { debugSessionManager } from './services/debug/debugSessionManager.js';
// Desktop's pre-start consent record needs the same durable write before the server is running.
export { atomicWriteFileSync } from './services/statePersistence.js';
// §3.5 — 버블 생명주기 진단 로그 위치. 프로젝트 데이터가 아니라 앱 진단이므로 desktop main 이
// 부팅 시 userData/logs 로 고정한다(미주입 시 cwd 상대 폴백 — 서버 단독 실행 호환).
export { setDebugLogDir } from './services/debugLog.js';

// §5.5 #17-19 ⑦ — 탐색기 삭제가 쓸 **OS 휴지통** 통로. 세 OS 의 휴지통 규약이 전부 다르므로
// 이미 옳게 다루는 Electron `shell.trashItem` 을 desktop main 이 부팅 때 꽂는다(주입 없으면 영구 삭제).
export { setWorkspaceTrash, isWorkspaceTrashAvailable, type WorkspaceTrashItem } from './services/workspaceMutate.js';

// §5.5 #17-38 ⑮ — OS 마이크 설정 창을 여는 통로. 여는 대상이 파일이 아니라 `ms-settings:` 같은
// 설정 URI 라 경로 가드를 쓰는 `/api/open-external` 로는 갈 수 없다(임의 URI 문을 열게 된다).
// 휴지통과 같은 규율으로 desktop main 이 `shell.openExternal` 을 부팅 때 꽂는다.
export { setMicSettingsOpener } from './services/micSettingsOpener.js';
// Remote browsers relay voice through the paired HTTPS listener using the actual engine port.
export { getVoiceEnginePort } from './services/voiceRecognizerService.js';

// §5.13 (T-11) ① — 내부 앱의 서버 몫이 같은 앱의 main 몫을 부르는 통로. desktop main 이 부팅 때 한 번 꽂는다
//   (앱 이름을 모르는 함수 하나 — 어느 앱인지는 앱 호스트가 묶는다).
export { setAppMainInvoker, resolveAppMediaFile, type AppMainInvoker } from './services/appHost.js';
// §5.13 40-1 — 코어 미디어 창구의 읽기를 데스크톱 main 의 vibproxy 미디어 갈래가 흘려 보낼 때 낼 파일(라우트와 같은 판정).
export { resolveWorkspaceMediaStreamFile } from './services/workspaceMediaRead.js';

// §5.14 — 앱 종료 시 플레이 버블이 띄운 서버·정적 호스트 정리(main 이 before-quit 에서 호출).
export { stopAllPlays } from './services/playRunner.js';
// §5.19 — 앱 종료 시 로컬 엔진 자식(llama-server) 정리. 안 내리면 모델이 메모리를 물고 남는다.
export { unloadAllLocalModels } from './services/localRunner.js';
export { closeStaticHost } from './services/playStaticHost.js';
// §4 — desktop 임베디드 터미널이 인터랙티브 claude 를 띄울 때 버전 체크·헤드리스 스폰과 같은 바이너리를 쓰도록 resolver 를 노출.
export { resolveClaudeBin, getClaudeBin, invalidateClaudeBinCache, claudeManagedEnvFor, claudeSpawnEnv } from './services/claudeBin.js';
export { claudeAccountEnv } from './services/claudeAccounts.js';
// §4 (앱 전용 엔진) — CMD 터미널이 앱 전용 코덱스 경로를 셸에 넣고, 앱 전용 claude 에 갱신 끄기를 얹을 때 쓴다.
export { findManagedBin, isManagedEngineBin } from './services/managedEngineLayout.js';
// §4 (앱 전용 엔진) ④ — CMD 코덱스가 사용자가 Version 탭에서 보조로 고른 실행본을 먼저 띄울 때 쓴다.
export { codexBinOverride } from './services/codexCli.js';
export { knownBinDirs } from './services/binLocator.js';
export { publishTeamReview } from './services/teamReviewPublisher.js';

// §4 (CMD 터미널 업그레이드 ⑥) — 임베디드 PTY 제어 주입 지점. desktop main 이 terminalManager 를
// 이 인터페이스로 감싸 넣으면 loopback REST(`/api/cmd/*`)가 터미널을 읽고 prefill 할 수 있다.
export { setCmdTerminalController, getCmdTerminalController, readCmdTerminal, sendCmdTerminal, waitCmdTerminal, stripTerminalAnsi } from './services/cmdTerminalController.js';
export type { CmdTerminalController } from './services/cmdTerminalController.js';

/**
 * §4 — CMD 세션이 `blocked` 로 전이할 때 부를 알림 콜백. Electron `Notification` 은 desktop main 만 띄운다(§3.4 — server 는 desktop 을 import 하지 않는다).
 * 주입이 없으면(웹·테스트) 아무 일도 없다. 스팸 방지(백그라운드·opt-out)는 창 포커스와 설정을 아는 main 쪽에서 한다.
 */
export interface CmdBlockedNotice {
  termId: string;
  agentId: string;
  subAgentId: string;
  /** 세션 탭 라벨(예: `Sub #3`). */
  label: string;
  /** 막혔다고 본 근거(마지막 화면 꼬리 발췌) 또는 엔진이 알림에 실은 한 줄. */
  reason?: string;
  /** §4 (CMD 2차 ⑪(D)) — 있으면 막힘이 아니라 턴 끝·주의 알림이다. */
  attention?: CmdAttentionKind;
}

let cmdBlockedNotifier: ((notice: CmdBlockedNotice) => void) | null = null;

export function setCmdBlockedNotifier(fn: ((notice: CmdBlockedNotice) => void) | null): void {
  cmdBlockedNotifier = fn;
}

/**
 * §4 엔진 다리 — 동봉 모드 폴더(앱 리소스의 `mods/vibisual-bridge`). desktop main 이 주입한다.
 * 훅 설치를 건너뛰는 실행(격리 인스턴스 등)에서도 주입한다 — 모드는 그 인스턴스의 루프백으로만 신고한다.
 */
export function setEngineBridgeSourceDir(dir: string): void {
  engineBridge.setSourceDir(dir);
}

/**
 * §5.25 (I) — 코덱스 훅 설치에 필요한 값(포트·핸들러 경로·토큰). desktop main 이 클로드 훅을
 * 설치하는 그 자리에서 함께 주입한다. **설치는 여기서 자동으로 돌지 않는다** — 코덱스 훅은
 * 기본 꺼짐이고 사용자가 켤 때만 REST 로 깔린다(남의 전역 설정을 말없이 건드리지 않는다).
 */
let codexHookContext: { port: number; handlerPath: string; token: string } | null = null;
export function setCodexHookContext(ctx: { port: number; handlerPath: string; token: string }): void {
  codexHookContext = ctx;
}

export interface RunServerHandle { app: import('express').Express; }

export async function runServer(): Promise<RunServerHandle> {
  const bootStage = bootStageMarker(); // §9 (E) — 부팅이 멈추면 어느 단계인지 멈춤 줄에 남는다
  bootStage('routes');
  const port = Number(process.env['PORT']) || DEFAULT_PORT;
  // 크래시(before-quit 미발동)로 지난 런의 claude 트리가 고아로 남았으면 부팅 시 회수(§ 프로세스 트리 누수).
  void reapOrphanedPidsFromPreviousRun();

  // §9 "디스크 쓰기는 워커 스레드로" — 실제 구동 경로에서만 켠다(테스트·도구는 동기 그대로).
  enableAsyncDiskWrites();

  // §4 (실행본 자가 복구) — 확장 자동 갱신으로 override 가 낡았을 때 `claudeBin` 이 이어받은 새 경로를
  //   사용자 설정에 되쓰는 창구. `claudeBin` 은 초기화 순서 때문에 서비스를 import 하지 않으므로
  //   여기서 배선한다(미배선이어도 승계 자체는 동작 — 되쓰기만 생략된다).
  setClaudeBinOverrideWriter((nextPath) => {
    void userDefaultsService.update({ claudeBinPath: nextPath }).catch(() => {});
  });

  /** cwd에서 위로 올라가며 pnpm-workspace.yaml 있는 디렉토리 = 프로젝트 루트 */
  function findProjectRoot(start: string): string {
    let dir = path.resolve(start);
    while (true) {
      if (fs.existsSync(path.join(dir, 'pnpm-workspace.yaml'))) return dir;
      const parent = path.dirname(dir);
      if (parent === dir) return start; // fallback
      dir = parent;
    }
  }

  /** Type guard — validates that an unknown value matches HookEventPayload shape */
  function isHookEventPayload(data: unknown): data is HookEventPayload {
    if (typeof data !== 'object' || data === null) return false;
    const obj = data as Record<string, unknown>;
    return (
      typeof obj['session_id'] === 'string' &&
      typeof obj['hook_event_name'] === 'string'
    );
  }

  /** 도구 사용 이벤트인지 (PreToolUse / PostToolUse) */
  function isToolEvent(payload: HookEventPayload): boolean {
    return typeof payload.tool_name === 'string' &&
      typeof payload.tool_input === 'object' &&
      payload.tool_input !== null;
  }

  /**
   * §4 — Notification 서브타입 분류. `notification_type`(permission_prompt | idle_prompt | auth_success | elicitation_dialog, 공개 훅 문서·실측)을 우선하고, 없는 페이로드는 `message` heuristic 으로 폴백한다.
   * awaiting_permission = 도구 권한 요청 · other = 그 밖(시각 상태 변경 없음).
   * idle_prompt·입력 대기는 별도 상태로 올리지 않는다 — `--resume` 으로 늘 이어지는 세션에 모래시계가 끊김으로 보인다.
   */
  function classifyNotification(
    type: string | undefined,
    message: string | undefined,
  ): 'awaiting_permission' | 'other' {
    if (type === 'permission_prompt') return 'awaiting_permission';
    if (type === 'idle_prompt' || type === 'auth_success' || type === 'elicitation_dialog') return 'other';

    if (typeof message === 'string') {
      if (/permission|approve|allow/i.test(message)) return 'awaiting_permission';
    }
    return 'other';
  }

  /**
   * 3-Layer 세션 생명주기 — entrypoint(cli/vscode) 무관. 활성 = claude.exe 가 매칭 PID 로 실행 중 OR 세션 JSONL 이 잠겨 있음.
   * 둘 다 아니면 onDead 로 즉시 제거한다 — VSCode 를 다시 열면 SessionStart 훅으로 재등록되므로 손실 없다.
   */
  // §9 「창이 뜬 직후의 메인 스레드」 ③ — 걷은 세션마다가 아니라 주기 끝에 한 번 저장한다(부팅 직후 죽은 세션 여럿을
  //   걷을 때 그 수만큼 전 프로젝트 재구축·직렬화가 메인 스레드를 막는다).
  let deadRemovedSinceSave = false;
  const lifecycle = new SessionLifecycleManager({
    onDead: (sessionId) => {
      if (graphManager.removeAgentBySession(sessionId)) {
        deadRemovedSinceSave = true;
        broadcastSnapshot();
      }
    },
    onDeadSettled: () => {
      if (!deadRemovedSinceSave) return;
      deadRemovedSinceSave = false;
      saveCheckpoint();
    },
    onVSCodeClosed: (sessionId) => {
      // 현재 정책에서는 호출되지 않지만 콜백 시그니처 호환 유지.
      agentTracker.markForceStop(sessionId);
    },
    onMetaChange: () => {
      broadcastSnapshot();
    },
    listAgentSessionIds: () => graphManager.getSessionIds(),
  });
  graphManager.setLifecycleSnapshotProvider(() => ({
    sessionSources: lifecycle.getSourcesSnapshot(),
    sessionStatuses: lifecycle.getStatusesSnapshot(),
  }));
  graphManager.setGitDirtyProvider(() => gitStatusService.getDirtyMap());
  // §5.11 — 집행 플러그인이 무엇을 보고 판단했는지를 카드가 그릴 수 있게 스냅샷에 실어 보낸다.
  //   열려 있는 프로젝트만 묻고, 켠 집행 모듈이 없으면 undefined 라 필드 자체가 생기지 않는다.
  graphManager.setPluginFactsProvider(() => getPluginFactsForProjects(graphManager.getProjectRoots()));
  // §5.11 정독 게이트 — 세션별 정독 상태도 같은 provider 방식으로 한 곳에서 얹는다(방송 지점 누락 방지).
  graphManager.setSpecReadingProvider(() => getSpecReadingStates());
  graphManager.setOnMutated(() => broadcastSnapshot());
  // §9 (D) — 대화 기록은 워커가 읽는다. 게이지가 바뀌면 화면만, 턴이 바뀌면 비용 지도를 그 자리에서 한 번 더 센다.
  onTranscriptChange(({ context, turns, messages }) => {
    if (context || messages) graphManager.noteTranscriptsChanged(messages);
    if (turns) sweepCostMap();
  });
  gitStatusService.setChangeListener(() => broadcastSnapshot());
  // §9 — agentTracker 의 Stop/dismiss 스냅샷 송신도 디바운스 경로로 보낸다.
  setAgentTrackerSnapshotScheduler(() => broadcastSnapshot());

  // §4 — 모델 레지스트리 부팅 시 비동기 refresh(시드는 이미 적재됨). 결과와 무관하게 WS 푸시는 listener 가 한다.
  modelRegistryService.refreshIfStale().catch((err) => {
    logger.warn(`[modelRegistry] refresh error: ${err instanceof Error ? err.message : String(err)}`);
  });
  modelRegistryService.subscribe((reg) => {
    broadcast({ type: 'model_registry_updated', timestamp: Date.now(), payload: reg });
    // 시드 → api-merged 전환 시 snapshot 의 modelRegistry 도 갱신해야 하므로 그래프 한 번 푸시.
    broadcastSnapshot();
  });

  // §4 — 사용자 옵션 갱신 broadcast(다른 창·탭 즉시 반영)
  userDefaultsService.subscribe((d) => {
    broadcast({ type: 'user_defaults_updated', timestamp: Date.now(), payload: d });
  });

  // §4 앱 테마 — 사용자 테마 폴더를 다시 읽어 **내용이 바뀌었을 때만** 다른 창에도 같은 목록을 민다
  //   (한 창에서 [다시 읽기]·[새로 만들기]를 누르면 별창·지휘통제실 창의 테마도 함께 따라간다).
  appThemeService.subscribe((catalog) => {
    broadcast({ type: 'app_themes_updated', timestamp: Date.now(), payload: catalog });
  });

  /** 프로세스 부팅 시각 — Debug 패널 "Restart Server"가 startedAt 증가로 재시작 여부 확인 */
  const SERVER_STARTED_AT = Date.now();

  const app = express();
  // iframe 프록시에서 본문을 재작성하므로 Express 자동 ETag 비활성화
  // (ETag가 남으면 브라우저가 304로 재작성 전 버전을 캐시 재사용할 수 있음)
  app.set('etag', false);
  // In-process IPC-only era: no external origin needs CORS — DNS-rebinding surface removed.
  app.use(cors({ origin: false }));

  // Iframe 프록시 — express.json() 보다 앞에 마운트 (raw body 전달 필요)
  app.use(IFRAME_PROXY_PATH, (req, res) => { void iframeProxyHandler(req, res); });

  // Scene metadata and a viewport capture can exceed the default JSON limit; keep this scoped to Vibi3D.
  app.use('/api/app/vibi3d', express.json({ limit: '8mb' }));
  mountAppBodyParsers(app);
  app.use('/api/session-memos', sessionMemoBodyParser);
  app.use('/api/canvas-memos', sessionMemoBodyParser);
  // §5.5 #17-53 — 그림 전량(점 상한 20,000개 ≈ 300KB)이 전역 기본 100KB 를 넘는다.
  app.use('/api/session-sketches', express.json({ limit: '2mb' }));
  // §5.5 #17-54 — 글자 칠 전량(칸 상한 1,000 × 머리·꼬리 글)도 전역 기본 100KB 를 넘을 수 있다.
  app.use('/api/session-tints', express.json({ limit: '2mb' }));
  // §3.7 「훅 입구의 본문 상한」 — 훅 본문은 CLI 가 도구 내용을 통째로 싣는다. 전역 파서의 기본 100KB 가 큰 파일을
  //   고친 신고를 413 으로 버렸다(3주 2,100건). 문이 받은 크기를 그대로 받도록 전역 파서보다 **앞에** 건다.
  mountHookIngressBodyParser(app);
  mountLargeBodyParsers(app);
  app.use(express.json());
  // Task Edge dispatch raw-text 경로용 — instruction 원문을 손escape 없이 stdin 으로 받기 위함.
  // express.json() 은 application/json 만, express.text() 는 text/* 만 처리 → 상호 간섭 없음.
  // (JSON 본문은 후방호환 유지, 신규 호출은 raw text + ?edgeId= 사용 — heredoc escape 실패 원천 차단)
  app.use(express.text({ type: ['text/*'], limit: '8mb' }));
  // §9 멈춤 원인 기록 — 처리기의 동기 시간을 경로 틀 이름으로 적는다. 본문 파서 뒤에 건다(앞이면 본문 읽기 시작만 잰다).
  app.use(mainTaskMiddleware());

  app.get('/health', (_req, res) => {
    res.json({ status: 'ok', timestamp: Date.now() });
  });

  // §4 — 사용자 글로벌 옵션(Options 창 SSOT)
  app.get('/api/codex-usage', async (_req, res) => {
    try { res.json(await readCodexUsage()); } catch { res.status(500).json({ windows: [], fetchedAt: Date.now(), error: 'unavailable' }); }
  });
  app.get('/api/user-defaults', (_req, res) => {
    res.json(userDefaultsService.get());
  });
  app.put('/api/user-defaults', async (req, res) => {
    try {
      // §4 (설정 3층) — 카테고리 안의 `null` 은 "그 칸을 비운다"는 뜻이다(설정 창이 그렇게 보낸다).
      const patch = req.body as import('@vibisual/shared').UserDefaultsPatch;
      if (!patch || typeof patch !== 'object') {
        res.status(400).json({ ok: false, error: 'invalid body' });
        return;
      }
      const next = await userDefaultsService.update(patch);
      // §4 — 실행본 override 가 바뀌면 캐시된 해석 결과를 버린다(해석이 지연 캐시라 즉시 반영된다).
      if ('claudeBinPath' in patch) {
        invalidateClaudeBinCache();
        void claudeSetupService.refresh().catch(() => {});
      }
      // §4 (앱 전용 엔진) ④ — 코덱스 보조 선택도 같은 규칙: 저장 즉시 다음 스폰부터 그 실행본(재시작 불필요).
      if ('codexBinPath' in patch) {
        invalidateCodexBinCache();
        void codexSetupService.refresh().catch(() => {});
      }
      res.json({ ok: true, userDefaults: next });
    } catch (err) {
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  /**
   * §4 앱 테마 — 사용자 테마 폴더. 세 라우트 모두 렌더러 전용이다 — hook 리스너 허용 목록에 넣지 마라(바깥 claude 가 디스크에 쓰거나 탐색기를 띄울 이유가 없다).
   * 고른 테마는 `PUT /api/user-defaults {appearance:{themeId}}` 로 저장한다.
   * GET — 마지막으로 읽은 목록. `?rescan=1` 이면 폴더를 다시 읽는다(바뀌었으면 WS 로도 민다).
   */
  app.get('/api/app-themes', (req, res) => {
    try {
      res.json(req.query['rescan'] === '1' ? appThemeService.rescan() : appThemeService.list());
    } catch (err) {
      logger.error('GET /api/app-themes failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST — [지금 테마로 새로 만들기]. body `{ baseId?, name }` → 견본 파일을 쓰고 새 id 를 돌려준다. */
  app.post('/api/app-themes', (req, res) => {
    try {
      const body = (req.body ?? {}) as { baseId?: unknown; name?: unknown };
      const name = typeof body.name === 'string' ? body.name.trim() : '';
      if (!name) {
        res.status(400).json({ ok: false, error: 'name required' });
        return;
      }
      const baseId = typeof body.baseId === 'string' && body.baseId ? body.baseId : undefined;
      const created = appThemeService.createFromTheme(baseId, name);
      res.json({ ok: true, ...created, catalog: appThemeService.list() });
    } catch (err) {
      logger.error('POST /api/app-themes failed', err);
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  /** POST — [폴더 열기]. 없으면 만들고 연다. 여는 실행부는 `openFolder` 하나다(Windows `explorer` · macOS `open` · 그 밖 `xdg-open`). */
  app.post('/api/app-themes/open-folder', (_req, res) => {
    try {
      const dir = appThemeService.ensureDir();
      openFolder(dir);
      res.json({ ok: true, dir });
    } catch (err) {
      logger.error('POST /api/app-themes/open-folder failed', err);
      res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
    }
  });

  // §5.11 — 플러그인 기여 라우트(`/api/plugins/*`). 코어가 아는 것은 이 한 줄뿐.
  mountPluginRoutes(app);

  // §5.13 (O) — 내부 앱 라우트. 앱이 늘어도 코어가 아는 것은 이 한 줄뿐이다.
  mountAppRoutes(app);

  app.put('/api/ui-locale', async (req, res) => {
    const locale = (req.body as { locale?: string } | undefined)?.locale;
    if (!locale || !SUPPORTED_UI_LOCALES.includes(locale as UiLocale)) {
      res.status(400).json({ error: 'invalid locale', supported: SUPPORTED_UI_LOCALES });
      return;
    }
    // §4 — 언어의 영속 자리는 머신 단위 `user-defaults.json` 이다. 체크포인트에만 두면 프로젝트마다
    //   옛 값이 남아 재시작·업데이트·새 폴더에서 화면 언어가 뒤집힌다(체크포인트 쪽은 하위 호환 사본).
    if (userDefaultsService.get().appearance?.uiLocale !== locale) {
      try {
        await userDefaultsService.update({ appearance: { uiLocale: locale as UiLocale } });
      } catch (err) {
        logger.warn(`PUT /api/ui-locale: could not persist to user-defaults: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const changed = graphManager.setUiLocale(locale as UiLocale);
    if (changed) {
      broadcastSnapshot();
      // §4 — 고른 언어를 그 자리에서 디스크에 앉힌다(다음 저장까지 메모리에만 두면 온보딩 중 앱이 죽을 때 사라진다).
      saveCheckpoint();
    }
    res.json({ ok: true, uiLocale: locale });
  });


  app.post('/api/session-start', (req, res) => {
    try {
      const body = req.body as {
        sessionId?: unknown;
        pid?: unknown;
        cwd?: unknown;
      };
      const sessionId = typeof body.sessionId === 'string' ? body.sessionId : null;
      const cwd = typeof body.cwd === 'string' ? body.cwd : null;
      const pid = typeof body.pid === 'number' ? body.pid : null;
      if (!sessionId || !cwd) {
        res.status(400).json({ error: 'Invalid payload' });
        return;
      }
      // 우리가 스폰한 sub(커스텀 에이전트 워커 등)의 SessionStart 는 독립 훅 버블로 등록하지 않는다 — 활동은 명령 흐름으로 부모 커스텀 버블에 귀속된다.
      // 이 가드가 없으면 워커 세션이 "Continue from where you left.." 훅 버블로 증식한다. 사용자 인터랙티브 세션은 managed 가 아니라 영향 없다.
      if (subAgentManager.isManagedSession(sessionId)) {
        res.json({ ok: true, managed: true, restored: 0 });
        return;
      }
      lifecycle.registerFromHook({ sessionId, pid, cwd });
      // hook 으로 처음 감지된 프로젝트도 SessionStart 에서 AppState openProjects 에 넣는다(tool 이벤트까지 미루면 그 전에 재시작될 때 사라진다). 등록은 idempotent.
      // §3.5 — 훅 cwd 는 열린 프로젝트의 하위 폴더일 수 있다. 새 프로젝트로 세우지 않게 훅 전용 문으로 연다.
      try { graphManager.registerProjectForHookCwd(cwd); } catch (err) {
        logger.warn(`session-start: registerProject("${cwd}") failed: ${err instanceof Error ? err.message : String(err)}`);
      }
      // §5.7 #24 — VSCode 재오픈 시 같은 cwd 로 잠들어 있던 에이전트를 복원한다.
      const restored = graphManager.restoreDormantForCwd(cwd);
      if (restored.length > 0) {
        logger.info(
          `SessionStart: restored ${restored.length} dormant agent(s) for cwd ${cwd} ` +
          `(sessions: ${restored.map((s) => s.slice(0, 8)).join(',')})`,
        );
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, restored: restored.length });
    } catch (err) {
      logger.error('POST /api/session-start failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §4 (④ · 2차 ⑪(D)) — CMD 탭의 막힘·주의를 OS 로 알린다. **가장자리에서만**(스팸 방지), 막힘과 주의는 끄는 칸이 따로다.
   * 실제 알림은 Electron 을 아는 desktop main 이 주입한 notifier 가 띄운다(§3.4 의존성 방향).
   */
  function notifyCmdSignal(termId: string, { becameBlocked, announce }: CmdSignalOutcome): void {
    const sub = becameBlocked || announce ? subAgentManager.findSubByTermId(termId) : undefined;
    if (!sub) return;
    const prefs = userDefaultsService.get().notifications;
    const notice = { termId, agentId: sub.parentAgentId, subAgentId: sub.id, label: sub.label };
    if (becameBlocked && prefs?.cmdBlocked !== false) {
      cmdBlockedNotifier?.({ ...notice, ...(sub.blockedReason ? { reason: sub.blockedReason } : {}) });
    } else if (announce && sub.attention && prefs?.cmdAttention !== false) {
      const { kind, text } = sub.attention;
      cmdBlockedNotifier?.({ ...notice, attention: kind, ...(text ? { reason: text } : {}) });
    }
  }

  /** §5.11 — 훅 세션에 실을 집행 블록. 판정은 `services/hookEnforcement.ts` 에 둔다(테스트가 닿게) — 여기서는 그래프·호스트를 연결만 한다. */
  function buildHookEnforcementBlock(body: HookEventPayload): string {
    return buildHookBlock(body, {
      agentBySession: (sessionId) => {
        const agent = graphManager.getAgentBySession(sessionId);
        return agent ? { id: agent.id, label: agent.label, customCreated: Boolean(agent.customCreated) } : null;
      },
      projectPathForAgent: (agentId) => graphManager.getProjectPathForAgent(agentId) ?? null,
      agentCwd: (sessionId) => graphManager.getAgentCwd(sessionId) ?? null,
      buildSection: (req) => buildPluginPromptSection(req),
      log: (message, err) => logger.warn(message, err as Error),
    });
  }

  app.post('/api/hook-event', (req, res) => {
    try {
      const body: unknown = req.body;

      if (!isHookEventPayload(body)) {
        logger.warn('Invalid hook event payload received');
        res.status(400).json({ error: 'Invalid HookEventPayload', continue: true });
        return;
      }

      /*
       * §3.6 — HTTP 훅 이벤트의 env 보강. HTTP 훅은 CLI 가 원문 JSON 을 POST 해 본문을 손댈 수 없지만 헤더에 `$VAR` 를 쓸 수 있다 — 헤더 값을 본문 필드로 되돌려 아래 로직이 `handler.mjs` 경로와 똑같이 돌게 한다.
       * 풀리지 않은 env 는 빈 문자열이 되므로 빈 값은 "없음"으로 읽는다 — 그대로 실으면 소유자 조회가 빈 id 로 빗나가 CMD 버블 귀속이 깨진다.
       */
      const headerValue = (name: string): string | undefined => {
        const v = req.headers[name];
        const s = Array.isArray(v) ? v[0] : v;
        return typeof s === 'string' && s.trim() !== '' ? s.trim() : undefined;
      };
      // §4 — 사용량 probe(`claude -p "/usage"`)가 띄운 세션은 캔버스에 유령 버블을 남기면 안 된다.
      //   command 경로에서는 handler.mjs 가 먼저 빠져나가지만, HTTP 경로에는 그 관문이 없다.
      if (headerValue('x-vibisual-usage-probe') === '1') {
        res.json({ continue: true });
        return;
      }
      if (!body._vibisualOwnerAgentId) {
        const ownerAgentId = headerValue('x-vibisual-owner-agent-id');
        if (ownerAgentId) body._vibisualOwnerAgentId = ownerAgentId;
      }
      if (!body._vibisualOwnerTermId) {
        const ownerTermId = headerValue('x-vibisual-owner-term-id');
        if (ownerTermId) body._vibisualOwnerTermId = ownerTermId;
      }
      // §5.1 #1-1 (D) — 이 이벤트를 낸 우리 sub(env `VIBISUAL_SUBAGENT_ID`). 아래 소유자 태그 재작성이 세션 키를 주인 버블
      //   것으로 바꿔도 앱 작업 귀속이 그 sub 를 잃지 않게 명시로 싣는다. 빈 값은 "없음"(안 잡힌 env 는 빈 문자열이 된다).
      if (!body._vibisualSubAgentId) {
        const subAgentId = headerValue('x-vibisual-subagent-id');
        if (subAgentId) body._vibisualSubAgentId = subAgentId;
      }
      // §4 — CMD(인터랙티브 터미널) 소유자 태그면 상태·그래프 귀속을 그 CMD 버블 세션으로 모은다 — markActive/markStop·Notification·processHookEvent 가 모두 CMD 버블을 가리켜 Hook 에이전트와 같은 라이프사이클을 탄다.
      // lifecycle(OS 세션 liveness)·§5.26 보험 마커는 claude 원본 session(`claudeSessionId`)을 그대로 쓴다 — 버블 키는 형제 탭이 공유한다.
      const claudeSessionId = body.session_id;
      if (body._vibisualOwnerAgentId) {
        const ownerSession = graphManager.findSessionByAgentId(body._vibisualOwnerAgentId);
        if (ownerSession) body.session_id = ownerSession;
      }

      // 서브에이전트(Task/Agent)가 끝날 때 오는 Stop(`SubagentStop`, 구버전은 `agent_id`/`parent_tool_use_id` 를 단 Stop)은 부모 세션의 턴 종료가 아니다.
      // 부모 CMD 버블로 귀속된 채 종료로 읽으면 markStop·서브-도트가 부모를 서브 종료 시점에 완료로 튕긴다(감독관 버블 조기 완료).
      const isSubagentStop =
        body.hook_event_name === 'SubagentStop' ||
        typeof body.agent_id === 'string' ||
        typeof body.parent_tool_use_id === 'string';
      // §3.6 — `StopFailure` 는 API 오류로 턴이 끝난 것이라 **종료의 일종**이다.
      //   분기에 안 넣으면 아래 `markActive` 로 떨어져 그 세션이 영영 active 로 남는다.
      const isTurnEndEvent = isTurnEndEventName(body.hook_event_name);
      /*
       * §3.6 — `SessionEnd` 는 턴이 아니라 세션 자체의 끝이다. 분기가 없으면 `markActive` 로 떨어져 끝난 세션이 영영 도는 것처럼 보인다. `/clear`·`/resume` 도 같게 취급(`reason` 은 표시용).
       * `isTurnEndEvent` 에는 넣지 않는다 — 그 변수는 서브에이전트 종료를 가르는 데 쓰이고, 세션 종료는 언제나 부모의 끝이다.
       */
      const isSessionEnd = isSessionEndEvent(body.hook_event_name);
      // 부모(감독관) 세션의 자기 턴이 실제로 끝났는가 — 서브에이전트 종료는 제외.
      const isOwnStop = (isTurnEndEvent && !isSubagentStop) || isSessionEnd;
      // §2.4 — 자기 턴이 실패로 끝났다(`StopFailure`). 버블·CMD 세션 도트를 completed/idle 이 아니라 error 로 남긴다.
      const isOwnStopFailure = isOwnStop && isFailedTurnEnd(body.hook_event_name);
      // §5.3 #12-1 — 배경 서브에이전트 대차대조. 부모 턴이 끝나도 자식 Task/Agent 가 백단에서 도는 동안 부모 버블이 completed 로 강등되지 않게 pending 을 센다: PreToolUse(Task|Agent) ↑ / SubagentStop ↓ / 그 외는 quiet-window 신호.
      // managed·CMD 소유 세션만 해석된다. 세션 탭(sub) 도트도 이 대차대조를 따르도록 그 세션의 sub 를 함께 넘긴다.
      // §5.5 #17-9 ③(c) — CMD 세션은 JSONL 파이프가 없어 `sub.sessionId` 가 비어 있다 — 훅의 termId(끝 토큰 = sub.id)로 폴백한다(없으면 그 탭의 서브에이전트가 소유 미상으로 걸러진다).
      const bgOwnerSub = subAgentManager.findSubBySessionId(claudeSessionId)
        ?? (body._vibisualOwnerTermId ? subAgentManager.findSubByTermId(body._vibisualOwnerTermId) : undefined);
      const bgOwnerAgentId = body._vibisualOwnerAgentId ?? bgOwnerSub?.parentAgentId;
      // §5.1 #1-1 (D) — 훅이 sub 를 못 실어 왔으면(옛 훅 블록 · 헤더 env 를 막는 정책) 여기서 찾은 sub 로 채운다.
      if (!body._vibisualSubAgentId && bgOwnerSub) body._vibisualSubAgentId = bgOwnerSub.id;

      // §5.5 #17-32 ⑤ — 이 이벤트가 왔다면 같은 이벤트에 걸린 다른 훅들도 그 순간 돌았다. 불 켤 줄은 화면이 `hookMatcherMatches` 로 고르므로 이벤트·도구 이름만 흘린다.
      // 짧은 창으로 모아 자체 메시지로만 보낸다 — graph_snapshot·체크포인트는 건드리지 마라(§9 폭주 경로 위다).
      noteHookFired(
        bgOwnerAgentId ?? graphManager.getAgentBySession(body.session_id)?.id,
        bgOwnerSub?.id,
        body.hook_event_name,
        typeof body.tool_name === 'string' ? body.tool_name : undefined,
      );

      if (bgOwnerAgentId) {
        const isSubagentSpawn = body.hook_event_name === 'PreToolUse'
          && (body.tool_name === 'Task' || body.tool_name === 'Agent');
        const isSubagentEnd = body.hook_event_name === 'SubagentStop'
          || (isTurnEndEvent && isSubagentStop);
        if (isSubagentSpawn) {
          // §5.5 #17-9 — IDE 에 무슨 내용인지 띄우도록 대차대조 항목에 tool_input 메타를 싣는다(표시 전용, 판정에 관여하지 않는다).
          const ti = body.tool_input;
          const pickStr = (k: string): string | undefined => {
            const v = ti?.[k];
            return typeof v === 'string' && v.trim() ? v.trim() : undefined;
          };
          const meta = {
            description: pickStr('description'),
            subagentType: pickStr('subagent_type'),
            prompt: pickStr('prompt')?.slice(0, 200),
            // §5.5 #17-9 ⑧ — 배경 스폰이면 뒤따르는 PostToolUse 는 접수증이라 완료로 읽으면 안 된다.
            //   (현 CLI 의 `Agent` 도구는 이 값이 **기본 참**이다.)
            background: ti?.['run_in_background'] === true,
          };
          // 대차대조 크기는 그대로여도(이미 active) 표시용 목록은 늘었으므로 항상 broadcast.
          subAgentManager.noteSubagentTaskStart(bgOwnerAgentId, body.tool_use_id, bgOwnerSub?.id, meta);
          broadcastSnapshot();
        } else if (isSubagentEnd) {
          // §5.5 #17-9 ⑦(b) — `SubagentStop` 은 자식의 마지막 말(`last_assistant_message`)을 달고 온다.
          //   부모가 실제로 받아 든 보고는 뒤따르는 PostToolUse(Task) 의 `tool_response` 라 그쪽이 더 정확하지만,
          //   그 이벤트가 유실되는 판본을 대비한 폴백으로 여기서 먼저 담아 둔다.
          const lastMessage = extractTaskResultText(body.last_assistant_message);
          const { drained } = subAgentManager.noteSubagentTaskStop(
            bgOwnerAgentId, body.parent_tool_use_id, lastMessage,
          );
          // 마지막 자식 종료 — 부모가 재호출되지 않으면 이 시점이 진짜 완료. 즉시 재계산해 반영.
          if (drained) graphManager.recomputeCustomAgentStatus(bgOwnerAgentId);
          // §5.5 #17-9 — 상태 변화가 없어도 실행 중 목록이 한 건 줄었으므로 항상 broadcast
          //   (마지막 항목이 끝나면 클라 활동바 아이콘·배지·패널이 이 스냅샷으로 사라진다).
          broadcastSnapshot();
        } else if (
          body.hook_event_name === 'PostToolUse'
          && (body.tool_name === 'Task' || body.tool_name === 'Agent')
        ) {
          // §5.5 #17-9 ⑦(b) — 자식의 최종 보고가 **부모에게 도착한** 순간. 이미 내려간 항목에 결과를 붙인다.
          //   ⑧ — 단, 배경 스폰이면 이건 최종 보고가 아니라 "띄웠다" 접수증이다(항목을 내리지 않는다).
          const result = extractTaskResultText(body.tool_response);
          const spawnedInBackground = body.tool_input?.['run_in_background'] === true;
          if (subAgentManager.noteSubagentTaskResult(bgOwnerAgentId, body.tool_use_id, result, spawnedInBackground)) {
            broadcastSnapshot();
          }
        } else if (typeof body.agent_id === 'string' && body.hook_event_name === 'PreToolUse') {
          // §5.5 #17-9 ⑦(a) — **자식 안에서** 난 도구 호출(공통 필드 `agent_id` 는 서브에이전트 안에서만 존재).
          //   그 자식의 카드에 "지금 무슨 도구를 무엇에 대고 쓰는지"를 얹는다. 대차대조 증감은 건드리지 않는다.
          const changed = subAgentManager.noteSubagentChildActivity(bgOwnerAgentId, {
            ...(body.agent_id ? { agentId: body.agent_id } : {}),
            ...(typeof body.agent_type === 'string' && body.agent_type ? { agentType: body.agent_type } : {}),
            ...(body.tool_name ? { toolName: body.tool_name } : {}),
            ...(body.tool_name
              ? (() => {
                  const target = describeToolTarget(body.tool_name, body.tool_input);
                  return target ? { toolTarget: target } : {};
                })()
              : {}),
          });
          // 도구 이벤트는 아래 공통 경로가 어차피 코얼레스 broadcast 를 태우므로(§9) 여기서
          // 따로 즉시 발사하지 않는다 — 자식 도구는 폭주 경로다.
          if (!changed) subAgentManager.noteSubagentSignal(bgOwnerAgentId);
        } else {
          subAgentManager.noteSubagentSignal(bgOwnerAgentId);
        }
      }

      // §5.5 #17-17 ① — 세션이 `TodoWrite` 로 세운 계획이 곧 목표 카드다(문장 = 지금 명령, 단계 = 그 계획). 계획이 갱신될 때마다 체크리스트가 따라간다.
      // §9 — 훅 경로라 인라인 broadcast·동기 saveCheckpoint 를 하지 않는다. 공통 경로의 코얼레스 broadcast + scheduleCheckpoint 에 얹힌다(폭주 시 프리즈 방지).
      if (body.hook_event_name === 'PreToolUse' && body.tool_name === 'TodoWrite' && bgOwnerSub) {
        const steps = parsePlanStepsFromTodos((body.tool_input as { todos?: unknown } | undefined)?.todos);
        if (steps.length > 0) {
          graphManager.syncSessionGoalFromPlan(bgOwnerSub.id, {
            agentId: bgOwnerSub.parentAgentId,
            ...(bgOwnerSub.lastCommand ? { command: bgOwnerSub.lastCommand } : {}),
            steps,
          });
        }
      }

      // §4 — CMD 터미널 연속성: 인터랙티브 대화의 원본 sessionId(rewrite 전)를 termId·CLI 별로 기록한다.
      // 재시작 후 같은 termId 로 터미널을 열면 terminalManager 가 이 값으로 그 대화를 이어 여는 명령을 prefill 한다.
      const cmdHookKind = resolveCmdHookKind(body._vibisualOwnerTermId, body.transcript_path);
      // 코덱스의 SessionStart 는 빈 대화창이 열렸다는 뜻일 뿐이다 — 짝이 되는 Stop 이 없어 활동으로 읽으면 탭이 계속 돌고, 말이 없는 대화는 이어 열 수도 없다.
      const isCodexCmdOpen = Boolean(body._vibisualOwnerTermId) && cmdHookKind === 'codex' && body.hook_event_name === 'SessionStart';
      const cmdTermId = body._vibisualOwnerTermId;
      if (cmdTermId && claudeSessionId && !isCodexCmdOpen) recordCmdTermSession(cmdTermId, claudeSessionId, cmdHookKind);
      // §4 (CMD 2차 ⑩(D)·⑪) — 세션 탭의 상태·막힘. 부모 버블은 아래 markActive/markStop 담당이다.
      //   주의(턴 끝 알림)는 여기서 올리지 않는다 — 아래 정독 게이트가 되돌린 턴은 끝난 것이 아니다.
      const { attention: cmdAttention, ...cmdSignal }: CmdHookSignal = cmdTermId ? cmdHookSignalOf(body, isSubagentStop) : {};
      if (cmdTermId) {
        const outcome = subAgentManager.applyCmdHookSignal(cmdTermId, cmdSignal);
        if (outcome.changed) broadcastSnapshot();
        notifyCmdSignal(cmdTermId, outcome);
      }

      // Stop → 즉시 completed(StopFailure 는 error), 그 외 → active. 단 서브에이전트 종료는 부모 라이프사이클을 건드리지 않는다 —
      // 부모의 실제 턴 종료 Stop(서브 마커 없음)만 markStop 한다. 서브 재개 후 부모가 내는 tool 이벤트/
      // 자기 Stop 이 이어서 상태를 올바로 매긴다. 도구 없는 재개(새 프롬프트·대기 해제)는 markActive 가 버블도 올린다.
      if (isOwnStop) {
        agentTracker.markStop(body.session_id, isOwnStopFailure);
      } else if (marksActivity(body.hook_event_name) && !isCodexCmdOpen) {
        agentTracker.markActive(body.session_id, bubbleResumeFrom(body.hook_event_name));
      }
      // sessionLifecycle에 활동 신호 전파 (PID는 여기서 알 수 없으므로 null)
      if (claudeSessionId && body.cwd) {
        lifecycle.registerFromToolUse(claudeSessionId, body.cwd, null);
      }

      // §4 — Notification 서브타입 → 버블 시각 신호(`type` 필드 우선, 없으면 message heuristic). 시각화 전용 — permission 차단은 PreToolUse 경로가 한다.
      if (body.hook_event_name === 'Notification') {
        const subtype = classifyNotification(body.notification_type ?? body.type, body.message);
        if (subtype === 'awaiting_permission') {
          graphManager.setAgentNotificationStatus(body.session_id, subtype);
          broadcastSnapshot();
        }
      }

      // §4 — PostToolUse `duration_ms` 캡처(2026-04 부터 실리는 필드).
      if (
        body.hook_event_name === 'PostToolUse'
        && typeof body.tool_name === 'string'
        && typeof body.duration_ms === 'number'
      ) {
        graphManager.recordToolDuration(body.session_id, body.tool_name, body.duration_ms);
        // broadcast 는 도구 이벤트 처리부에서 이미 일어나므로 별도 호출 불필요.
      }

      // §5.26 (B) — 팀 구성은 압축이 통째로 지우는 축인데 그래프에는 남는 자리가 없다.
      //   훅이 지나갈 때 이름을 합집합으로 모아 두면 압축 마커에 그대로 실려 나간다.
      if (body.hook_event_name === 'TeammateIdle' || body.hook_event_name === 'SubagentStart') {
        const names = extractTeammateNames(body as unknown as Record<string, unknown>);
        if (names.length > 0) graphManager.noteTeammates(body.session_id, names);
      }

      // §4 — PreCompact 카운터 증가.
      // §5.26 (B) 1단계 — 같은 자리에서 압축 직전 사본을 뜬다. 놓치면 되찾을 길이 없다: 컨텍스트 눈금은 훅에 안 실리고(claude-code#44790) 압축 뒤엔 원문 자리에 요약이 앉는다.
      if (body.hook_event_name === 'PreCompact') {
        graphManager.recordCompact(body.session_id);
        const ownerAgentId = bgOwnerAgentId ?? graphManager.getAgentBySession(body.session_id)?.id;
        const runningTasks = ownerAgentId
          ? (subAgentManager.getRunningSubagentTasks()?.[ownerAgentId] ?? [])
            .map((t) => t.description ?? t.subagentType ?? t.agentType ?? '')
            .filter((t): t is string => t.length > 0)
          : [];
        const marker = graphManager.recordCompactMarker({
          sessionId: body.session_id,
          // 마커 신원은 재작성 전 CLI id — 버블 키로 세우면 형제 탭이 남의 브리핑을 가져간다(§5.26 (E)).
          claudeSessionId,
          ...(body.transcript_path ? { transcriptPath: body.transcript_path } : {}),
          ...(body.trigger ? { trigger: body.trigger } : {}),
          ...(bgOwnerSub?.id ? { subAgentId: bgOwnerSub.id } : {}),
          ...(body.cwd ? { cwd: body.cwd } : {}),
          ...(runningTasks.length > 0 ? { runningTasks } : {}),
          ...(body.last_assistant_message ? { lastAssistantTail: body.last_assistant_message } : {}),
        });
        // 미러 복사는 응답을 보낸 뒤에 돈다 — `PreCompact` 는 막을 수 있는 훅이라 여기서 파일을 긁으면 압축이 우리 I/O 만큼 늦고, 비정상 종료면 압축이 통째로 취소된다.
        // JSONL 은 append-only 라 늦게 떠도 같은 바이트다(§5.26 (B)).
        if (marker) setImmediate(() => graphManager.mirrorCompactMarker(marker));
        // §5.5 #17-24 ⑥ — 라이브 1줄의 "압축 중". 스트림 `status:"compacting"` 과 겹치면 먼저 온 쪽이 세운다
        //   (agent-view 처럼 status 줄이 없는 경로는 이 훅이 유일한 시작 신호다).
        if (bgOwnerSub) subAgentManager.noteCompactionHook(bgOwnerSub.id, 'start');
        broadcastSnapshot();
        saveCheckpoint(); // compactCounts + §5.26 보험 색인은 영속화 대상
      }

      if (body.hook_event_name === 'PostCompact') {
        /*
         * §5.26 (D) — 압축이 끝났다는 CLI 자신의 신고. 이것이 있어야 스윕이 "요약을 못 읽었다"(계속 일하면 됨)와 "압축이 안 됐다"(`/clear` 밖에 없는 교착)를 가른다.
         * 표식만 남기고 대조는 스윕에 맡긴다 — 지금 읽으면 요약이 아직 파일에 안 내려가 빈 꼬리를 요약으로 읽는다.
         */
        if (graphManager.notePostCompact(claudeSessionId)) saveCheckpoint(); // 마커와 같은 키(CLI id)
      }

      // §5.5 #17-24 ⑥ — "압축 중" 표식을 걷는 훅. PostCompact 하나만 믿지 않는다 — 오지 않은 압축이 실제로
      //   있다(§5.26 (D)). 압축 뒤에 반드시 오는 사건(SessionStart — 압축 뒤 source "compact" 로 다시 온다 ·
      //   턴 끝 · 새 프롬프트 · 세션 끝)도 끝 신호다. 스트림을 읽는 경로는 줄 단위로 따로 걷는다.
      if (bgOwnerSub && endsCompaction(body.hook_event_name)) {
        subAgentManager.noteCompactionHook(bgOwnerSub.id, 'end');
      }

      /*
       * §3.6 — 훅 표시 처리. 판정은 `hookEventClass.ts` 한 곳 — 라우트 안에 흩으면 새 이벤트를 등록할 때마다 조용히 틀린다.
       * - `PermissionRequest`·`Elicitation`(MCP 가 도구 도중 되묻는다) — 승인 대기 표시. 표시 전용, 실제 판정은 §5.3 #12-1 동기 `PreToolUse` 게이트.
       * - `PermissionDenied`(상태는 markActive 가 되돌렸다 — 대기 표시에 멈추지 않게)·`PostCompact`·`ElicitationResult` — 재방송만.
       * - `PreModelSwitch`·`PostModelSwitch`·`WorktreeCreate`·`WorktreeRemove`·`ConfigChange`·`CwdChanged`·`DirectoryAdded`·`SessionEnd` — 버블 내용이 바뀌어 재방송(없으면 다음 도구 호출까지 옛 값).
       * - `MessageDisplay`·`PostToolBatch`·`UserPromptExpansion`·`Setup`·`FileChanged` — 표시 없음(빈도는 `hookEventClass` 주석).
       */
      // §4 (상태바 모델 칸 ③⑤) — 세션 시작·모델 전환 훅이 실어 온 모델 ID 를 레지스트리가 배운다(이 PC 의 모든 세션 · 대화록 관측과 같은 창구라 정규화도 같다).
      for (const modelId of modelIdsFromHookBody(body as unknown as Record<string, unknown>)) {
        modelRegistryService.noteObservedModel(modelId);
      }
      if (raisesAwaitingInput(body.hook_event_name)) {
        graphManager.setAgentNotificationStatus(body.session_id, 'awaiting_permission');
        broadcastSnapshot();
      } else if (clearsAwaitingInput(body.hook_event_name) || needsSnapshotRefresh(body.hook_event_name)) {
        broadcastSnapshot();
      }

      // §5.5 #17-17 — 작업 장부(`TaskCreate`/`TaskUpdate`)가 낸 훅을 세션 목표 단계로 흘린다.
      //   목표 창이 지금까지 REST 로 흉내 내던 것의 **원본**이다.
      if (isTaskLedgerEvent(body.hook_event_name)) {
        ingestTaskLedgerHook(body, bgOwnerAgentId ?? null, bgOwnerSub?.id ?? null);
      }
      // §3.6-1 — 어떤 CLAUDE.md·rules 가 실제로 로드됐는지 계측(표시 전용, 영속화하지 않는다).
      if (body.hook_event_name === 'InstructionsLoaded') {
        recordInstructionsLoaded(body.session_id, body as unknown as Record<string, unknown>);
      }

      // 도구 사용 이벤트만 그래프 처리 (Notification/Stop은 상태 전환만)
      if (isToolEvent(body)) {
        const result = graphManager.processHookEvent(body);

        // PostToolUse Bash 후 파일 존재 확인(삭제/rename 감지).
        // §9 — Bash 폭주 시 전 노드 존재 스윕이 이벤트마다 돌지 않게 최소 간격으로 스로틀한다(miss 임계 `FILE_EXISTENCE_MISS_THRESHOLD` 의미는 그대로).
        let pruned = 0;
        if (
          body.hook_event_name === 'PostToolUse' && isShellToolName(body.tool_name)
          && Date.now() - lastExistenceSweepAt >= EXISTENCE_SWEEP_MIN_INTERVAL_MS
        ) {
          lastExistenceSweepAt = Date.now();
          sweepFileExistence(scheduleCheckpoint);
          pruned = graphManager.pruneDisappearing();
        }

        // §9 — 모델 도구 사용 빈도로 도착하는 폭주 경로다. 인라인 broadcast(getSnapshot())로 디바운스를 우회하지 마라 — 방송은 디바운스, 체크포인트는 코얼레스 저장(그 외 지점은 즉시 저장).
        if (pruned > 0 || result) {
          broadcastSnapshot();
        }
        scheduleCheckpoint();
      }

      /*
       * §5.25 (O) — 우리 스트림을 안 타는 세션(바깥 훅·CMD 터미널)은 턴을 끝낸 글에서 내건 파일을 받는다.
       *   턴 장부를 닫기 전에 세워야 그 턴의 사용 기록에 든다. 헤드리스 세션은 라이브 글줄이 이미 세웠다.
       */
      const streamedByUs = !body._vibisualOwnerTermId && (Boolean(body._vibisualOwnerAgentId) || Boolean(bgOwnerSub));
      if (isTurnEndEvent && !isSubagentStop && !streamedByUs && typeof body.last_assistant_message === 'string') {
        const shown = presentedFilesIn(body.last_assistant_message, process.platform);
        if (shown.length > 0 && graphManager.routePresentedFiles(body, shown.map((t) => t.path)) > 0) {
          broadcastSnapshot();
          scheduleCheckpoint();
        }
      }

      /*
       * §5.1 #2-1 (B) — 묶음의 이번 턴 장부. 사람이 친 문장이 그 에이전트의 새 턴을 열고(CMD 터미널·바깥 세션 — 헤드리스는 발송
       *   자리가 이미 열었다), 그 세션의 자기 턴 끝(`Stop`·`SessionEnd` — 서브에이전트 종료 제외)이 "턴 도중"을 내린다.
       *   그래프 처리 뒤라 첫 문장에 막 생긴 바깥 세션의 버블도 찾는다.
       */
      const turnAgentId = bgOwnerAgentId ?? graphManager.getAgentBySession(body.session_id)?.id;
      if (turnAgentId) {
        if (body.hook_event_name === 'UserPromptSubmit') {
          if (graphManager.beginAgentPromptTurn(turnAgentId, bgOwnerSub?.id)) {
            broadcastSnapshot();
            scheduleCheckpoint();
          }
        } else if (isOwnStop) {
          graphManager.endAgentPromptTurn(turnAgentId);
        }
      }


      /*
       * §5.11 정독 게이트 — 읽기 영수증은 여기서만 쌓인다. 도구 호출 이력이 서버에 닿는 자리가 이 훅 하나라, 우리 세션과 바깥 에디터 세션이 같은 원장을 쓴다.
       * 판정은 하지 않는다(절 자르기·커버율은 플러그인 순수 함수 몫) — 무엇을 열었는지만 남긴다.
       */
      const specSubId = bgOwnerSub?.id;
      const specAgentId = bgOwnerAgentId ?? graphManager.getAgentBySession(body.session_id)?.id;
      const specProject = specAgentId ? graphManager.getProjectPathForAgent(specAgentId) : null;
      if (specSubId && specProject) {
        const at = Date.now();
        if (body.hook_event_name === 'UserPromptSubmit' && typeof body.prompt === 'string') {
          // 턴이 새로 시작했으므로 지난 턴의 되돌림 횟수도 함께 되돌린다 — 안 그러면 한 세션에서 한 번만 막을 수 있다.
          // 우리가 띄운 세션의 본문은 조립 시점(`processNextCommand`)에 이미 적혔다 — 훅이 주는 것은 앞말이 붙은
          //   조립본이라 그대로 담으면 지난 정독 블록이 이번 라우팅 재료가 된다. 조립본이 아닐 때만 여기서 적는다.
          specReadingService.notePromptFromHook(specSubId, specProject, body.prompt, at);
          specReadingService.resetStopRetries(specSubId);
        }
        if (body.hook_event_name === 'PostToolUse' && typeof body.tool_name === 'string') {
          specReadingService.noteToolUse(specSubId, specProject, body.tool_name, body.tool_input, body.tool_response, at);
          if (SPEC_TOUCH_TOOLS.has(body.tool_name)) {
            const target = body.tool_input?.['file_path'] ?? body.tool_input?.['notebook_path'];
            if (typeof target === 'string') specReadingService.noteTouched(specSubId, specProject, target, at);
          }
        }
        // 턴을 끝내며 낸 글에서 인용을 뽑아 **원문과 대조**한다. 이 축이 없으면 인용도 지어낼 수 있다.
        if (isTurnEndEvent && typeof body.last_assistant_message === 'string') {
          verifySpecCitationsFrom(specSubId, body.last_assistant_message, specProject);
        }
      }

      /*
       * §5.11 정독 게이트 — 강도 `경고`의 집행 자리: 안 연 필수 절을 남긴 채 턴을 끝내려 하면 `Stop` 을 되돌린다.
       * 되돌림은 상한에 닿으면 더 막지 않는다 — 끝내지 못하는 세션이 최악의 결과다. 서브에이전트·세션 종료는 대상이 아니다.
       */
      if (isTurnEndEvent && !isSubagentStop && !isSessionEnd && specSubId && specProject) {
        const gate = specStopGate(specSubId, specProject);
        if (gate.block && gate.reason) {
          if (cmdTermId) subAgentManager.applyCmdHookSignal(cmdTermId, { phase: 'turn' });
          broadcastSnapshot();
          res.json({ decision: 'block', reason: gate.reason });
          return;
        }
      }
      if (cmdTermId && cmdAttention) {
        const outcome = subAgentManager.applyCmdHookSignal(cmdTermId, { attention: cmdAttention });
        if (outcome.changed) broadcastSnapshot();
        notifyCmdSignal(cmdTermId, outcome);
      }

      /*
       * §5.11 — 집행의 네 번째 주입 지점: 훅으로 붙은 외부 세션(나머지 셋은 첫 스폰 `contextSummary` · 이어지는 턴 `livePreamble` · CMD `CLAUDE.md`).
       * `UserPromptSubmit` 응답의 `additionalContext` 가 그 턴 맥락에 들어간다(§5.10 파일 경고의 `PostToolUse` 와 같은 방식).
       * 우리가 띄운 세션에는 붙이지 마라 — 프롬프트에 이미 실려 같은 블록이 매 턴 두 번 실린다.
       */
      if (body.hook_event_name === 'UserPromptSubmit') {
        // §5.5 #17-28 — 이 줄도 주입원 창의 한 항목이다. 그 세션이 속한 프로젝트에서 껐으면
        //   여기서도 안 나간다("여기가 최종"이 우리가 띄운 세션에만 해당하면 반쪽짜리다).
        const hookAgent = graphManager.getAgentBySession(body.session_id);
        const hookProjectKey = hookAgent ? graphManager.getAgentProjectName(hookAgent.id) : null;
        const ctxScope = { projectKey: hookProjectKey, agentId: hookAgent?.id ?? null, subAgentId: null };
        const overrides = graphManager.getContextOverrides();
        const enforcement = isContextSourceOn(overrides, ctxScope, CONTEXT_SOURCE_IDS.hookEnforcement)
          ? buildHookEnforcementBlock(body)
          : '';
        /*
         * §5.26 (E) 3단계 — 훅으로 붙은 외부 세션에도 복원 브리핑을 보낸다(그쪽은 프롬프트를 조립해 주지 않아 이 응답이 유일한 통로).
         * 집행 블록과 스위치를 나눈다 — 묶으면 플러그인 집행을 끌 때 복원까지 꺼진다.
         * 우리가 조립하는 세션은 건너뛰고, 꺼내는 키는 재작성 전 CLI id 다(`compactRecoveryHook.ts` 헤더).
         */
        // §5.26 (K-a) — 우리가 띄운 탭의 첫 훅(새 탭·fresh 부활·교대)은 UUID 가 탭에 붙기 전에 올 수 있다: 보낸 탭(env)이 UUID 를 기다리면 우리 조립 턴이다.
        const declaredSub = body._vibisualSubAgentId ? subAgentManager.getSub(body._vibisualSubAgentId) : undefined;
        const declaredConfig = declaredSub ? graphManager.getAgentConfig(declaredSub.parentAgentId) : undefined;
        const assembledByUs = (sid: string) => isHookTurnAssembledByUs({
          ...(body._vibisualOwnerTermId ? { ownerTermId: body._vibisualOwnerTermId } : {}),
          boundToTab: Boolean(subAgentManager.findSubBySessionId(sid)),
          ...(declaredSub && sid === claudeSessionId ? {
            declaredSub: {
              ...(declaredSub.sessionId ? { sessionId: declaredSub.sessionId } : {}),
              headless: declaredConfig?.executionMode !== 'interactive-terminal',
            },
          } : {}),
        });
        // §5.26 (K-a) ⓐ — 프롬프트를 우리가 조립하지 않는 세션(CMD·바깥)의 지시는 이 훅이 유일한 입구다. 계보는 CMD 탭이면 그 탭, 아니면 CLI UUID.
        const hookTermSub = body._vibisualOwnerTermId ? subAgentManager.findSubByTermId(body._vibisualOwnerTermId) : undefined;
        const hookLedgerLineage = resolveLedgerLineage(hookTermSub, claudeSessionId ?? '');
        const recovery = takeHookRecoveryBriefing(claudeSessionId, {
          isAssembledByUs: assembledByUs,
          enabled: () => isContextSourceOn(overrides, ctxScope, CONTEXT_SOURCE_IDS.compactRecovery),
          take: (sid) => graphManager.takeCompactBriefing(sid),
          takeLedger: (sid) => graphManager.takeLedgerBriefing(sid),
          // 되찾기 창구가 없는 세션이라 원문 위치(대화록 경로)를 함께 준다(§5.26 (K-e)).
          buildLedger: (marker) => graphManager.buildSessionLedgerBlock(marker.projectName, hookLedgerLineage, {
            ...(hookAgent ? { agentId: hookAgent.id } : {}),
            ...(hookTermSub ? { subAgentId: hookTermSub.id } : {}),
            ...(body.transcript_path ? { transcriptPath: body.transcript_path } : {}),
          }),
        });
        // 조각을 만든 **뒤** 적는다 — 지금 친 말은 이 턴 본문에 이미 있어 조각에 또 실을 까닭이 없다.
        if (claudeSessionId && !assembledByUs(claudeSessionId) && typeof body.prompt === 'string') {
          const transcriptBytes = body.transcript_path ? ledgerFileSize(body.transcript_path) : null;
          recordLedgerDirective((input) => graphManager.recordLedgerEntry(input), {
            projectName: hookProjectKey,
            lineageId: hookLedgerLineage,
            id: hookDirectiveId(claudeSessionId, body.prompt, transcriptBytes),
            text: body.prompt,
            origin: { sessionId: claudeSessionId, ...(transcriptBytes !== null ? { offset: transcriptBytes } : {}), at: Date.now(), via: 'hook' },
            ...(hookAgent ? { agentId: hookAgent.id } : {}),
            ...(hookTermSub ? { subAgentId: hookTermSub.id } : {}),
            rootSessionId: claudeSessionId,
          }, (m, e) => logger.warn(m, e as Error));
        }
        const procedures = buildAutoGoalHookContext(body, {
          agentBySession: (sessionId) => graphManager.getAgentBySession(sessionId),
          isManagedSession: (sessionId) => Boolean(subAgentManager.findSubBySessionId(sessionId)),
          rootForAgent: (agentId) => {
            const root = graphManager.getProjectPathForAgent(agentId);
            return root ? graphManager.resolveAutoGoalRoot(root) : null;
          },
          settings: (root) => graphManager.getAutoGoalSettings(root),
          contextEnabled: (agentId, sessionId) => isContextSourceOn(overrides, {
            projectKey: graphManager.getAgentProjectName(agentId), agentId, subAgentId: sessionId,
          }, CONTEXT_SOURCE_IDS.autoGoalSkills),
          ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
          log: (error) => logger.warn('[auto-goal] external hook context failed', error as Error),
        });
        const additionalContext = [enforcement, recovery, procedures].filter(Boolean).join('\n\n');
        if (additionalContext) {
          res.json({
            continue: true,
            hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext },
          });
          return;
        }
      }
      res.json({ continue: true });
    } catch (err) {
      logger.error('POST /api/hook-event failed', err);
      res.status(500).json({ error: 'Internal server error', continue: true });
    }
  });

  /**
   * §4 — `subagentStatusLine` 수집기 ingress. 핸들러가 `--subagent-statusline` 모드로 틱마다 보이는 서브에이전트 행 전체를 넘긴다.
   * 계측 전용 — 판정 로직은 이 값을 읽지 않고, 응답도 화면에 영향을 주지 않는다.
   */
  app.post('/api/subagent-statusline', (req, res) => {
    try {
      const body = req.body as { sessionId?: unknown; cwd?: unknown; tasks?: unknown };
      const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
      const cwd = typeof body?.cwd === 'string' ? body.cwd : undefined;
      const stored = recordSubagentStatusLine(sessionId, body?.tasks, cwd);
      res.json({ ok: true, stored });
    } catch (err) {
      logger.error('POST /api/subagent-statusline failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §4 — 수집된 서브에이전트 행 조회(세션 지정 시 그 세션, 없으면 전체). */
  app.get('/api/subagent-statusline/:sessionId?', (req, res) => {
    try {
      const sessionId = (req.params as Record<string, string | undefined>)['sessionId'];
      if (sessionId) {
        res.json(getSubagentStatusLine(sessionId) ?? { sessionId, tasks: [] });
        return;
      }
      res.json({ sessions: listSubagentStatusLines() });
    } catch (err) {
      logger.error('GET /api/subagent-statusline failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §3.6-1 — `InstructionsLoaded` 계측 조회. 세션 지정 시 그 세션의 로드 기록(오래된 것부터), 없으면 전체 요약.
   * 표시 전용 — 어떤 판정 로직도 이 값을 읽지 않는다.
   */
  app.get('/api/instructions-loaded/:sessionId?', (req, res) => {
    try {
      const sessionId = (req.params as Record<string, string | undefined>)['sessionId'];
      if (sessionId) {
        res.json({ sessionId, entries: getInstructionsLoaded(sessionId) });
        return;
      }
      res.json(summarizeInstructionsLoaded());
    } catch (err) {
      logger.error('GET /api/instructions-loaded failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §4 — Claude.ai 한도 사용률 푸시. 외부 statusline 스크립트가 5h/7d 윈도우 사용률을 보고한다. 한도는 사용자 단위라 글로벌 1건만 둔다.
   * Body: { used5h?, resetAt5h?, used7d?, resetAt7d?, configDir? } — used*: 퍼센트(0~100), resetAt*: 리셋 epoch ms.
   * 0~1 을 비율로 추측하지 마라 — 값 1 은 1% 와 100% 둘 다 되어 부풀려 보인다.
   * `configDir` = 보고한 세션의 설정 홈. 고른 계정의 것이 아니면 받지 않는다(§4 Claude 계정 여러 개 (M)) — 다른 계정으로 도는 세션이 헤더 값을 덮는다.
   */
  app.post('/api/rate-limits', (req, res) => {
    try {
      const body = req.body as Record<string, unknown> | null;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'Body required' });
        return;
      }
      const payload: Record<string, number> = {};
      for (const key of ['used5h', 'resetAt5h', 'used7d', 'resetAt7d'] as const) {
        const v = body[key];
        if (typeof v === 'number' && Number.isFinite(v)) payload[key] = v;
      }
      if (Object.keys(payload).length === 0) {
        res.status(400).json({ error: 'No valid fields' });
        return;
      }
      const configDir = typeof body['configDir'] === 'string' ? body['configDir'] : undefined;
      if (!isUsageReportFromActiveClaudeAccount({ configDir })) {
        // 2xx 로 답한다 — 실패로 읽히면 핸들러가 스로틀을 못 적어 렌더마다 다시 보낸다.
        res.json({ ok: true, changed: false, ignored: true });
        return;
      }
      const changed = applyRateLimitPayload(payload);
      res.json({ ok: true, changed });
    } catch (err) {
      logger.error('POST /api/rate-limits failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * 한도 사용률을 한 자리에 쓴다 — statusLine 수집기(`/api/rate-limits`)와 §4 엔진 다리가 같은 길을 탄다.
   * statusLine 은 최대 300ms 주기로 돌 수 있어, 값이 실제로 바뀐 때만 사용량을 다시 만들고 방송한다(updatedAt 만 바뀌면 흡수 — 핸들러 쪽 스로틀과 2중 방어).
   * @returns 값이 실제로 바뀌었는가.
   */
  function applyRateLimitPayload(payload: Partial<Record<'used5h' | 'resetAt5h' | 'used7d' | 'resetAt7d', number>>): boolean {
    const before = graphManager.getRateLimits();
    // 저장은 통째 교체라(setRateLimits) 빠진 창도 바뀐 것이다 — 5시간 창이 사라지면 화면도 그 줄을 걷어야 한다.
    const changed = (['used5h', 'resetAt5h', 'used7d', 'resetAt7d'] as const).some(
      (k) => payload[k] !== before?.[k],
    );
    graphManager.setRateLimits(payload);
    if (changed) refreshClaudeUsage();
    return changed;
  }

  /**
   * §4 엔진 다리 — POST /api/engine-bridge
   *
   * 우리가 띄운 클로드 세션에 실린 모드(`hooks/mods/vibisual-bridge`)의 신고. 루프백 허용 목록(§3.7)·토큰
   * 필수. 모드는 사실만 올리고 판정은 서버가 한다(§3.1). 생존 판정·유휴 강등·잠듦 회수는
   * `subAgentManager` 가 `engineBridge` 상태를 직접 읽고, 여기서는 CMD 탭 상태와 한도 칸만 반영한다.
   */
  app.post('/api/engine-bridge', (req, res) => {
    try {
      const report = parseEngineBridgeReport(req.body);
      if (!report) {
        res.status(400).json({ ok: false, error: 'invalid report' });
        return;
      }
      const reply = { ok: true, heartbeatMs: ENGINE_BRIDGE_HEARTBEAT_MS };
      // 우리가 띄운 세션만 받는다 — 살아 있는 세션 탭과 대조한다. CMD 는 터미널 칸의 주인까지 맞아야 한다.
      const sub = subAgentManager.getSub(report.identity.subAgentId);
      const termId = report.identity.termId;
      if (!sub || (termId && subAgentManager.findSubByTermId(termId)?.id !== sub.id)) {
        res.json({ ...reply, ignored: true });
        return;
      }
      const now = Date.now();
      const result = engineBridge.ingest(report, now);
      if (!result.accepted) {
        res.json({ ...reply, ignored: true });
        return;
      }
      // CMD 탭 — 턴 가장자리마다, 그리고 턴이 도는 동안의 생존 신호마다 훅과 **같은 함수**로 세운다.
      //   분할 pane 은 하나라도 돌면 active 다. Esc 로 끊은 턴(Stop 훅이 오지 않는다)도 여기서 내린다.
      if (termId) {
        const running = engineBridge.isTurnRunning(sub.id, now);
        if (result.edges.length > 0 || running) {
          if (subAgentManager.markCmdSubActivity(termId, !running)) broadcastSnapshot();
        }
      }
      // 한도 — `/api/rate-limits` 와 같은 저장 자리(statusLine 수집기를 안 켠 사용자의 한도 칸도 채운다).
      //   고르기 전에 띄운 세션은 옛 계정으로 돈다 — 그 한도는 받지 않는다(§4 Claude 계정 여러 개 (M)).
      const limits = rateLimitsFromEngine(report.usage?.rateLimits);
      if (limits && isUsageReportFromActiveClaudeAccount({ accountId: report.identity.accountId })) applyRateLimitPayload(limits);
      res.json(reply);
    } catch (err) {
      logger.error('POST /api/engine-bridge failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §4 엔진 다리 — 옵션창 상태 줄(스위치·판올림·지금 붙은 세션 수). 렌더러 전용(루프백 허용 목록 밖). */
  app.get('/api/engine-bridge', (_req, res) => {
    try {
      res.json(engineBridge.status(Date.now()));
    } catch (err) {
      logger.error('GET /api/engine-bridge failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §4 — 한도가 리셋되는 순간 한 번 더 받아온다: 가장 이른 리셋 시각 + 10초에 일회성 타이머(리셋 뒤엔 서버가 새 창 값을 줘 0% 로 떨어진다).
   * 5분 폴링만 두면 리셋 뒤에도 화면이 최대 5분 100% 로 남고, 폴링이 멎으면 영구히 남는다.
   */
  let claudeUsageResetTimer: NodeJS.Timeout | null = null;
  function scheduleResetRefresh(info: ClaudeUsageInfo): void {
    if (claudeUsageResetTimer) clearTimeout(claudeUsageResetTimer);
    claudeUsageResetTimer = null;
    const now = Date.now();
    const next = info.limits
      .map((l) => l.resetsAt)
      .filter((v): v is number => typeof v === 'number' && v > now)
      .sort((a, b) => a - b)[0];
    if (next === undefined) return;
    // 상한 6시간 — setTimeout 은 24.8일을 넘기면 즉시 발사되고, 주간 창(7일)이 그 범위다.
    const delay = Math.min(next - now + 10_000, 6 * 60 * 60 * 1000);
    claudeUsageResetTimer = setTimeout(() => { void probeAndRefreshClaudeUsage(); }, delay);
  }

  /**
   * statusLine 이 보고한 창(`rateLimits`)에서 표시용 사용량을 다시 만든다. 네트워크 호출 없는 순수 파생 — `rateLimits` 갱신·리셋 시각 경과 때 다시 부른다.
   * Promise 가 아니어도 호출부가 여럿이라 반환값만 돌려주고 호출부의 `void`·`await` 는 그대로 둔다.
   */
  /**
   * §4 — `/usage` probe 로 받아 둔 마지막 스냅샷과 그 실패 사유.
   * 부팅 때는 디스크 캐시(직전 실행분)를 먼저 넣어 헤더 필이 곧바로 값을 들고 뜬다(probe 결과가 몇 초 뒤 덮어쓴다).
   */
  let usageProbeSnapshot: UsageProbeSnapshot | null = readCachedUsageSnapshot();
  let usageProbeFailure: UsageProbeFailure | undefined;
  /** 동시 호출 합류 — 주기·리셋 타이머·팝업 새로고침이 겹쳐도 CLI 는 한 번만 돈다. */
  let usageProbeInflight: Promise<ClaudeUsageInfo> | null = null;
  /** 고른 계정이 바뀔 때마다 오른다 — 돌던 probe 가 옛 계정의 결과를 남기지 못하게 가른다. */
  let usageAccountEpoch = 0;

  /**
   * `claude -p "/usage"` 를 돌려 값을 새로 받고 표시값을 다시 조립한다.
   *
   * 모델 호출이 0턴이라 과금이 없다(§ claudeUsageProbe 주석의 실측). 실패해도 throw 하지 않고
   * 마지막 성공값을 유지한 채 사유만 실어 보낸다.
   */
  function probeAndRefreshClaudeUsage(): Promise<ClaudeUsageInfo> {
    if (usageProbeInflight) return usageProbeInflight;
    const run = (async (): Promise<ClaudeUsageInfo> => {
      for (;;) {
        // 재는 사이 계정이 바뀌면 그 결과는 옛 계정 것이다 — 버리고 새 계정으로 다시 잰다(§4 Claude 계정 여러 개 (M)).
        const epoch = usageAccountEpoch;
        try {
          const result = await probeClaudeUsage();
          if (epoch !== usageAccountEpoch) continue;
          if (result.snapshot) usageProbeSnapshot = result.snapshot;
          usageProbeFailure = result.failure;
        } catch (err: unknown) {
          if (epoch !== usageAccountEpoch) continue;
          logger.warn(`[claudeUsage] probe 실패: ${err instanceof Error ? err.message : String(err)}`);
        }
        return refreshClaudeUsage();
      }
    })().finally(() => {
      usageProbeInflight = null;
    });
    usageProbeInflight = run;
    return run;
  }

  function refreshClaudeUsage(): ClaudeUsageInfo {
    // 값이 비었을 때 "수집기를 켜라" 와 "켜져 있으니 첫 값을 기다리는 중" 을 화면이 구분해
    // 말하려면 설치 여부가 필요하다(settings.json 1회 읽기 — 이 함수는 갱신 때만 돈다).
    const info = buildClaudeUsage(
      graphManager.getRateLimits(),
      Date.now(),
      readUsageCollectorStatus().installed,
      usageProbeSnapshot,
      usageProbeFailure,
    );
    const before = graphManager.getClaudeUsage();
    graphManager.setClaudeUsage(info);
    scheduleResetRefresh(info);

    // 값이 그대로면 브로드캐스트하지 않는다(주기 재조립이 스냅샷을 흔들지 않게).
    const changed =
      before === undefined ||
      before.error !== info.error ||
      before.plan !== info.plan ||
      JSON.stringify(before.limits) !== JSON.stringify(info.limits) ||
      JSON.stringify(before.extraCredits) !== JSON.stringify(info.extraCredits);
    if (changed) broadcastSnapshot();
    return info;
  }

  /**
   * §4 — Claude 사용량 직접 조회(Claude 앱 `/usage` 와 같은 원천). GET → 캐시 즉시(없으면 1회 조회) · POST → 강제 재조회.
   * 값은 `GraphSnapshot.claudeUsage` 로도 흐른다. 세션·주간 창은 `rateLimits` 에도 미러링해 DetailPanel 게이지가 statusLine 없이도 찬다.
   */
  app.get('/api/claude-usage', (_req, res) => {
    const cached = graphManager.getClaudeUsage();
    res.json(cached ?? refreshClaudeUsage());
  });

  app.post('/api/claude-usage/refresh', (_req, res) => {
    void probeAndRefreshClaudeUsage()
      .then((info) => res.json(info))
      .catch(() => res.json(refreshClaudeUsage()));
  });

  // 부팅 직후 1회 + 주기 probe + 리셋 시각 일회성(scheduleResetRefresh). probe 는 모델 호출 0턴이라 과금이 없다(실측).
  // statusLine 이 켜져 있으면 `POST /api/rate-limits` 가 그 사이를 더 촘촘히 메운다.
  // §9 「창이 뜬 직후의 메인 스레드」 ② — 부팅 1회분은 창이 보인 뒤 한 칸씩 도는 줄에 세운다(`startupJobs.ts`).
  deferStartupJob('claude-usage', 2_000, () => { void probeAndRefreshClaudeUsage(); });
  setInterval(() => { void probeAndRefreshClaudeUsage(); }, CLAUDE_USAGE_POLL_INTERVAL_MS);

  /**
   * §4 API 크레딧 — 구독 한도가 막히면 Console 크레딧으로 잇는다(금액·한도·잔액은 Console 이 정한다). 값은 `GraphSnapshot.apiCredits` 로도 흐른다.
   * **렌더러 IPC 전용** — loopback 리스너 허용 목록에 올리지 마라. 토큰을 쥔 에이전트가 키를 바꾸거나 거절 기억을 걷으면 사용자 몰래 크레딧이 쓰인다.
   * 구독 소진 판정 재료(`/usage` 표)는 여기서 주입한다 — 서비스가 다른 서비스를 끌어오지 않게.
   */
  apiCreditService.setSubscriptionSource(() => {
    const usage = graphManager.getClaudeUsage();
    return usage ? { limits: usage.limits, fetchedAt: usage.fetchedAt } : {};
  });
  // 클라우드 제공자로 도는 PC 면 크레딧 경로를 닫는다 — 그 판정의 한 근거가 CLI 가 말한 `apiProvider` 다.
  apiCreditService.setProviderSource(() => graphManager.getClaudeAuth()?.apiProvider);
  apiCreditService.setChangeListener(() => broadcastSnapshot());
  // Console 이번 달 지출 — 관리자 키가 있을 때만 읽는다(없으면 바로 돌아온다). 부팅 1회분은 창이 보인 뒤 한 칸씩
  //   도는 줄에 세우고(§9 「창이 뜬 직후의 메인 스레드」), 그 뒤로는 5분마다 — 자료는 보통 5분 안에 반영된다(공식 FAQ).
  deferStartupJob('api-credit-console', 4_000, () => { void apiCreditService.refreshConsole({ force: true }); });
  setInterval(() => {
    void apiCreditService.refreshConsole({ maxAgeMs: API_CREDIT_CONSOLE_REFRESH_MS - API_CREDIT_CONSOLE_MIN_INTERVAL_MS });
  }, API_CREDIT_CONSOLE_REFRESH_MS).unref?.();

  /**
   * §4 OpenAI 비즈니스 크레딧 — 코덱스 판. 구독 소진 재료는 코덱스 사용량(`account/rateLimits/read`)의 `codex` 묶음이고,
   * 닫힘 재료는 코덱스 설정이 고른 `model_provider`(기본 `openai` 가 아니면 닫는다). 둘 다 여기서 주입한다.
   */
  openaiCreditService.setSubscriptionSource(() => {
    const usage = peekCodexUsage();
    return usage ? { limits: codexWindowsAsLimits(usage.windows), fetchedAt: usage.fetchedAt } : {};
  });
  // 설정 파일 몇 개를 읽는 일이라 스냅샷마다 하지 않는다 — 30초 안의 값은 다시 쓴다.
  let codexProviderMemo: { at: number; value: string | undefined } = { at: 0, value: undefined };
  openaiCreditService.setProviderSource(() => {
    const now = Date.now();
    if (now - codexProviderMemo.at > 30_000) {
      let value: string | undefined;
      try { value = codexCustomModelProvider(readCodexEffectiveConfigFor(os.homedir())) ?? undefined; } catch { value = undefined; }
      codexProviderMemo = { at: now, value };
    }
    return codexProviderMemo.value;
  });
  openaiCreditService.setChangeListener(() => broadcastSnapshot());
  deferStartupJob('openai-credit-spend', 5_000, () => { void openaiCreditService.refreshConsole({ force: true }); });
  setInterval(() => {
    void openaiCreditService.refreshConsole({ maxAgeMs: API_CREDIT_CONSOLE_REFRESH_MS - API_CREDIT_CONSOLE_MIN_INTERVAL_MS });
    // 기능이 켜져 있을 때만 코덱스 구독 한도를 읽는다 — 구독이 막혔는지를 다음 턴 전에 알아야 크레딧으로 넘긴다.
    if (openaiCreditService.isEnabled() && codexAuthService.get()?.loggedIn) {
      void readCodexUsage().then(() => broadcastSnapshot()).catch(() => { /* 다음 주기에 다시 */ });
    }
  }, API_CREDIT_CONSOLE_REFRESH_MS).unref?.();

  /**
   * OpenAI 판의 손잡이 — Claude 판(아래 `/api/api-credits/*`)과 같은 모양으로 답해야 화면 한 벌이 둘을 그린다.
   * **렌더러 IPC 전용** — loopback 허용 목록에 올리지 마라(위 주석과 같은 이유).
   */
  const registerCreditRoutes = (base: string, svc: ApiCreditService): void => {
    app.get(base, (_req, res) => {
      void svc.refreshConsole({ maxAgeMs: API_CREDIT_CONSOLE_MIN_INTERVAL_MS });
      res.json(svc.getState());
    });
    app.put(`${base}/settings`, (req, res) => {
      const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
      const patch: Record<string, unknown> = {};
      for (const k of ['enabled', 'mode', 'autoContinue'] as const) {
        if (k in body) patch[k] = body[k];
      }
      res.json(svc.updateSettings(patch));
    });
    app.post(`${base}/key`, (req, res) => {
      const raw = typeof (req.body as { key?: unknown } | undefined)?.key === 'string' ? (req.body as { key: string }).key : '';
      const out = svc.setKey(raw);
      if (out.problem) { res.status(400).json({ ok: false, problem: out.problem, state: out.state }); return; }
      res.json({ ok: true, state: out.state });
    });
    app.delete(`${base}/key`, (_req, res) => { res.json(svc.clearKey()); });
    app.post(`${base}/verify`, (_req, res) => {
      void svc.verifyKey().then(() => res.json(svc.getState())).catch(() => res.json(svc.getState()));
    });
    app.post(`${base}/admin-key`, (req, res) => {
      const raw = typeof (req.body as { key?: unknown } | undefined)?.key === 'string' ? (req.body as { key: string }).key : '';
      const out = svc.setAdminKey(raw);
      if (out.problem) { res.status(400).json({ ok: false, problem: out.problem, state: out.state }); return; }
      res.json({ ok: true, state: out.state });
    });
    app.delete(`${base}/admin-key`, (_req, res) => { res.json(svc.clearAdminKey()); });
    app.post(`${base}/console/refresh`, (_req, res) => {
      void svc.refreshConsole({ force: true }).then(() => res.json(svc.getState())).catch(() => res.json(svc.getState()));
    });
    app.post(`${base}/retry`, (_req, res) => { res.json(svc.clearBlock()); });
  };
  registerCreditRoutes('/api/openai-credits', openaiCreditService);

  /** 지금 상태. 페이지를 열 때 부르므로 지출이 1분보다 오래됐으면 다시 읽기를 건다(응답은 기다리지 않는다). */
  app.get('/api/api-credits', (_req, res) => {
    void apiCreditService.refreshConsole({ maxAgeMs: API_CREDIT_CONSOLE_MIN_INTERVAL_MS });
    res.json(apiCreditService.getState());
  });

  /** 설정 부분 갱신 — 보낸 칸만 바뀐다(정규화는 shared `normalizeApiCreditSettings`). 금액 칸은 없다 — Console 이 정한다. */
  app.put('/api/api-credits/settings', (req, res) => {
    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const patch: Record<string, unknown> = {};
    for (const k of ['enabled', 'mode', 'autoContinue'] as const) {
      if (k in body) patch[k] = body[k];
    }
    res.json(apiCreditService.updateSettings(patch));
  });

  /** 키 저장 — 모양이 틀리면 400 + 사유. 저장 뒤 공개 `GET /v1/models` 로 확인이 비동기로 돈다. 키는 응답에 없다. */
  app.post('/api/api-credits/key', (req, res) => {
    const raw = typeof (req.body as { key?: unknown } | undefined)?.key === 'string' ? (req.body as { key: string }).key : '';
    const out = apiCreditService.setKey(raw);
    if (out.problem) {
      res.status(400).json({ ok: false, problem: out.problem, state: out.state });
      return;
    }
    res.json({ ok: true, state: out.state });
  });

  app.delete('/api/api-credits/key', (_req, res) => {
    res.json(apiCreditService.clearKey());
  });

  app.post('/api/api-credits/verify', (_req, res) => {
    void apiCreditService.verifyKey()
      .then(() => res.json(apiCreditService.getState()))
      .catch(() => res.json(apiCreditService.getState()));
  });

  /**
   * 지출 읽기용 관리자 키 저장 — 모양이 틀리면 400 + 사유. 저장하면 이번 달 지출 읽기가 비동기로 돈다(그 결과는
   * 스냅샷으로 온다 — 응답은 기다리지 않는다). 키는 응답에 없다.
   */
  app.post('/api/api-credits/admin-key', (req, res) => {
    const raw = typeof (req.body as { key?: unknown } | undefined)?.key === 'string' ? (req.body as { key: string }).key : '';
    const out = apiCreditService.setAdminKey(raw);
    if (out.problem) {
      res.status(400).json({ ok: false, problem: out.problem, state: out.state });
      return;
    }
    res.json({ ok: true, state: out.state });
  });

  app.delete('/api/api-credits/admin-key', (_req, res) => {
    res.json(apiCreditService.clearAdminKey());
  });

  /** [새로고침] — Console 이번 달 지출을 지금 다시 읽는다(연달아 눌러도 5초에 한 번까지). */
  app.post('/api/api-credits/console/refresh', (_req, res) => {
    void apiCreditService.refreshConsole({ force: true })
      .then(() => res.json(apiCreditService.getState()))
      .catch(() => res.json(apiCreditService.getState()));
  });

  /** [다시 시도] — Anthropic 거절 기억을 지금 걷는다(Console 에서 충전·한도를 바꾼 뒤). 다음 실행이 크레딧을 다시 묻는다. */
  app.post('/api/api-credits/retry', (_req, res) => {
    res.json(apiCreditService.clearBlock());
  });

  /**
   * §4 — 앱 안 Claude 로그인. 상태 판정·로그아웃은 CLI(`claude auth …`)에 위임하고, 로그인은 브라우저 왕복이 필요해 임베디드 PTY(desktop terminalManager)에서 돈다 — 이 REST 는 성패 확인 창구다.
   * 값은 `GraphSnapshot.claudeAuth` 로도 흐른다.
   */
  // §4 API 크레딧 ⑧ — 계정을 다시 연결하면 옛 계정의 저장 키를 비운다.
  const claudeReconnect = new AccountReconnectWatch(() => { apiCreditService.clearKeysForAccountChange(); });
  const observeClaudeAuth = (status: ClaudeAuthStatus): void => {
    claudeReconnect.observe(status, authIdentity([status.authMethod, status.email, status.orgId]));
  };

  /** §4 Claude 계정 여러 개 — 스냅샷 `claudeAccounts` 를 다시 짓는다(슬롯 판정은 `claudeAuthService` 가 가진 값). */
  function rebuildClaudeAccounts(): ClaudeAccountsState {
    const state = buildClaudeAccountsState((id) => claudeAuthService.getAccountStatus(id));
    graphManager.setClaudeAccounts(state);
    return state;
  }

  /** `fresh` — 계정을 막 바꾼 뒤처럼, 바꾸기 전에 시작한 탐침의 답을 재사용하면 안 될 때. */
  async function refreshClaudeAuth(options: { fresh?: boolean } = {}): Promise<ClaudeAuthStatus> {
    const before = graphManager.getClaudeAuth();
    const accountsBefore = JSON.stringify(graphManager.getClaudeAccounts() ?? null);
    const activeId = getActiveClaudeAccountId();
    if (options.fresh) await claudeAuthService.refresh().catch(() => undefined);
    const status = await claudeAuthService.refresh();
    observeClaudeAuth(status);
    graphManager.setClaudeAuth(status);
    // 재는 사이에 계정이 바뀌었으면 이 답은 옛 계정 것이다 — 슬롯 칸에 적지 않는다.
    if (getActiveClaudeAccountId() === activeId) claudeAuthService.noteAccountStatus(activeId, status);
    const accountsChanged = JSON.stringify(rebuildClaudeAccounts()) !== accountsBefore;
    // 값이 그대로면 브로드캐스트하지 않는다(폴링이 스냅샷을 흔들지 않게 — 사용량과 같은 규약).
    const changed =
      before === undefined ||
      before.loggedIn !== status.loggedIn ||
      before.error !== status.error ||
      before.email !== status.email ||
      before.authMethod !== status.authMethod ||
      before.subscriptionType !== status.subscriptionType ||
      before.orgName !== status.orgName;
    if (changed || accountsChanged) broadcastSnapshot();
    return status;
  }

  app.get('/api/auth/status', (_req, res) => {
    const cached = graphManager.getClaudeAuth();
    if (cached) { res.json(cached); return; }
    void refreshClaudeAuth()
      .then((status) => res.json(status))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/auth/status/refresh', (_req, res) => {
    void refreshClaudeAuth()
      .then((status) => res.json(status))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  /** 옵션창 Account 의 [로그아웃]. 실행 후 재조회한 현재 상태를 함께 준다. */
  app.post('/api/auth/logout', (_req, res) => {
    const accountId = getActiveClaudeAccountId();
    void claudeAuthService.logout()
      .then((result) => {
        observeClaudeAuth(result.status);
        if (getActiveClaudeAccountId() === accountId) claudeAuthService.noteAccountStatus(accountId, result.status);
        graphManager.setClaudeAuth(result.status);
        broadcastSnapshot();
        res.json(result);
      })
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  /**
   * §4 Claude 계정 여러 개 — 슬롯 목록·추가·고르기·제거. 로그인 자체는 로그인 창(PTY)이 하고 여기는 성패 확인·고르기 창구다.
   * 렌더러 전용 — 에이전트가 쥔 loopback 토큰으로 계정을 바꾸면 사용자 몰래 다른 계정으로 돈다(허용 목록에 올리지 마라).
   */
  async function refreshAllClaudeAccounts(): Promise<ClaudeAccountsState> {
    const activeId = getActiveClaudeAccountId();
    const ids = [CLAUDE_ACCOUNT_DEFAULT_ID, ...listClaudeAccountSlotIds()].filter((id) => id !== activeId);
    await Promise.all([
      refreshClaudeAuth().catch(() => undefined),
      ...ids.map((id) => claudeAuthService.refreshAccount(id).catch(() => undefined)),
    ]);
    const state = rebuildClaudeAccounts();
    broadcastSnapshot();
    return state;
  }

  /** 계정이 바뀐 뒤 — 로그인 상태·사용량을 새 계정 것으로 다시 잰다. */
  async function afterClaudeAccountChange(): Promise<ClaudeAuthStatus> {
    usageAccountEpoch += 1;
    graphManager.clearRateLimits();
    usageProbeSnapshot = readCachedUsageSnapshot();
    usageProbeFailure = undefined;
    // 옛 계정의 표를 곧바로 걷는다 — 로그인 판정(CLI 왕복)을 기다리는 동안 헤더가 옛 값에 머물지 않게.
    refreshClaudeUsage();
    const status = await refreshClaudeAuth({ fresh: true });
    rebuildClaudeAccounts();
    broadcastSnapshot();
    void probeAndRefreshClaudeUsage();
    return status;
  }

  app.get('/api/claude-accounts', (_req, res) => {
    res.json(graphManager.getClaudeAccounts() ?? rebuildClaudeAccounts());
  });

  app.post('/api/claude-accounts/refresh', (_req, res) => {
    void refreshAllClaudeAccounts()
      .then((state) => res.json(state))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/claude-accounts', (_req, res) => {
    const created = createClaudeAccountSlot();
    if (!created.ok) {
      logger.warn(`[claudeAccounts] create failed: ${created.error}`);
      res.status(500).json({ ok: false, error: created.error });
      return;
    }
    const state = rebuildClaudeAccounts();
    broadcastSnapshot();
    res.json({ ok: true, id: created.id, state });
  });

  app.post('/api/claude-accounts/:id/refresh', (req, res) => {
    const id = req.params['id'];
    if (!isClaudeAccountId(id)) { res.status(400).json({ error: 'invalid id' }); return; }
    const run = id === getActiveClaudeAccountId() ? refreshClaudeAuth() : claudeAuthService.refreshAccount(id);
    void run
      .then((status) => {
        rebuildClaudeAccounts();
        broadcastSnapshot();
        res.json(status);
      })
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/claude-accounts/:id/select', (req, res) => {
    const id = req.params['id'];
    if (!isClaudeAccountId(id) || !selectClaudeAccount(id)) { res.status(404).json({ ok: false, error: 'not-found' }); return; }
    void afterClaudeAccountChange()
      .then((status) => res.json({ ok: true, status, state: graphManager.getClaudeAccounts() }))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.delete('/api/claude-accounts/:id', (req, res) => {
    const id = req.params['id'];
    if (!isClaudeAccountSlotDirName(id)) { res.status(400).json({ ok: false, error: 'invalid id' }); return; }
    const wasActive = getActiveClaudeAccountId() === id;
    void (async () => {
      // 먼저 그 슬롯에서 CLI 로그아웃 — mac 은 자격증명이 키체인에 있어 폴더만 지우면 항목이 남는다.
      await claudeAuthService.logoutAccount(id).catch(() => undefined);
      const removed = deleteClaudeAccountSlot(id);
      claudeAuthService.forgetAccount(id);
      if (wasActive) await afterClaudeAccountChange();
      const state = rebuildClaudeAccounts();
      broadcastSnapshot();
      res.status(removed.ok ? 200 : 500).json({ ...removed, state });
    })().catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  // 부팅 직후 1회 + 느슨한 폴링(밖에서 로그아웃한 것을 앱만 모르는 구간 제거). 실패해도 기동엔 무관.
  // §9 「창이 뜬 직후의 메인 스레드」 ② — 부팅 1회분은 창이 보인 뒤 한 칸씩 도는 줄에 세운다.
  deferStartupJob('claude-auth', 1_500, () => { void refreshClaudeAuth().catch(() => {}); });
  // §4 Claude 계정 여러 개 — 슬롯 링크를 맞추고 저장된 계정마다 한 번 잰다(슬롯이 없으면 CLI 를 더 띄우지 않는다).
  deferStartupJob('claude-accounts', 3_000, () => {
    syncAllClaudeAccountSlots();
    if (listClaudeAccountSlotIds().length > 0) void refreshAllClaudeAccounts().catch(() => {});
    else { rebuildClaudeAccounts(); broadcastSnapshot(); }
  });
  setInterval(
    () => { void refreshClaudeAuth().catch(() => {}); },
    CLAUDE_AUTH_POLL_INTERVAL_MS,
  );

  /**
   * §4 — `claude` CLI 자체가 없는 사람을 위한 설치 창구(로그인보다 한 단계 앞).
   * CLI 가 없으면 `claude auth status` 가 spawn 실패라 로그인 팝업이 안 뜬다(판정 불가는 모달로 막지 않는다) — 그래서 "없다"를 1급 상태로 세워 게이트가 뜨게 한다.
   * 값은 `GraphSnapshot.claudeSetup` 으로도 흐른다.
   */
  claudeSetupService.onChange((state) => {
    graphManager.setClaudeSetup(state);
    broadcastSnapshot();
    // 없다 → 쓸 수 있다로 바뀐 순간 CLI 파생 캐시를 다시 태운다 — 안 하면 방금 설치한 사용자가 다음 실행 전까지 로그인 창도 못 본다.
    // 첫 판정(`lastSetupPhase === null`)은 전이가 아니라 기준점이다 — 전이로 세면 CLI 가 깔린 사용자도 매 실행 부팅 직후 캐시를 헛되이 다시 태운다.
    const isFirstJudgement = lastSetupPhase === null;
    const becameReady = !isFirstJudgement && lastSetupPhase !== 'ready' && state.phase === 'ready';
    lastSetupPhase = state.phase;
    if (becameReady) void reprimeClaudeDerivedCaches('setup-ready');
  });

  /**
   * §4 — CLI 에서 파생된 캐시를 다시 태운다(앱을 켠 뒤 CLI 가 새로 깔리거나 갱신되면 "부팅 시 1회" 전제가 깨진다).
   * · `claudeAuth` — spawn 실패는 `error: 'cli-missing'` 로 캐시되고 재조회는 10분 주기다. `LoginWindow` 는 `error` 가 있으면 안 뜨므로, 안 태우면 설치 뒤 로그인 창이 최대 10분 안 뜬다.
   * · `modelRegistry` — 모델 목록·effort 등급을 `claude --help` 에서 긁으므로 CLI 없던 부팅에선 시드만 남는다.
   * 슬래시 내장 명령(`BUILTIN_SLASH_COMMANDS`)은 공개 문서 기반 정적 목록이라 대상이 아니다.
   */
  let lastSetupPhase: string | null = null;
  async function reprimeClaudeDerivedCaches(reason: string): Promise<void> {
    logger.info(`[claude-setup] re-priming CLI-derived caches (${reason})`);
    await Promise.allSettled([
      refreshClaudeAuth(),
      modelRegistryService.refreshIfStale(),
    ]);
    broadcastSnapshot();
  }

  /**
   * §3.6 — 마지막으로 **성공한** 설치 조건(전송 경로·CLI 판올림). 새로 생긴 Cowork 홈에도 같은 조건으로 깐다 —
   * 없으면 HTTP 승격 뒤 열린 Cowork 세션만 옛 command 블록을 받아 세션마다 전송 경로가 갈린다.
   */
  let lastHookInstallOptions: { transport: 'http' | 'command'; cliVersion: string | null } = {
    transport: 'command',
    cliVersion: null,
  };

  /** 지금 훅을 설치해도 되는가 — 되면 그 대상(포트·핸들러·토큰), 아니면 null(불리언이면 호출부의 타입 좁히기가 풀려 `as number` 를 쓰게 된다). */
  function hookInstallTarget(): { port: number; handlerPath: string; token: string } | null {
    const skip = process.env['VIBISUAL_SKIP_HOOK_INSTALL'];
    if (skip === '1' || skip === 'true') return null;
    if (process.env['VIBISUAL_HOME']?.trim()) return null;
    if (hookListenerPort === null || hookListenerToken === null || hookHandlerPath === null) return null;
    return { port: hookListenerPort, handlerPath: hookHandlerPath, token: hookListenerToken };
  }

  /**
   * 새로 나타난 Cowork 세션 홈에 훅을 심고, 이미 심은 홈(호스트 포함)은 **설정 파일이 바뀐 것만** 다시 맞춘다 —
   * 세션 스캔 스윕(10초)이 부른다. 뒤쪽은 §3.6 「수명」 ③ "켜져 있는 동안 지킨다"이다: Claude Code 가 settings.json
   * 을 다시 쓰며 표식을 떨어뜨리거나 우리 블록이 지워져도 10초 안에 돌아온다(그대로면 stat 한 번).
   */
  function installHooksIntoNewCoworkHomesIfReady(): void {
    const t = hookInstallTarget();
    if (!t) return;
    try {
      const n = installHooksIntoNewCoworkHomes(t.port, t.handlerPath, t.token, lastHookInstallOptions);
      if (n > 0) logger.info(`[hooks] cowork: ${n} new session home(s) hooked`);
    } catch (err) {
      logger.warn(`[hooks] cowork install sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    try {
      const kept = keepVibisualHooksInPlace(t.port, t.handlerPath, t.token, lastHookInstallOptions);
      if (kept.rewritten.length > 0) logger.info(`[hooks] restored hooks in ${kept.rewritten.length} settings home(s) changed by someone else`);
    } catch (err) {
      logger.warn(`[hooks] keep-in-place sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * §3.6 — 훅 전송 경로를 HTTP 로 승격한다. 부팅 최초 설치(desktop main)는 CLI 판올림을 모르므로 command 로 깔고, 판올림을 확인한 뒤 여기서 다시 부른다(인스톨러는 idempotent).
   * 모르는 채 HTTP 훅을 깔지 마라 — 그 `type` 을 모르는 옛 CLI 가 훅을 통째로 버려 이벤트가 0건이 된다(앱이 죽은 것과 구별되지 않는다).
   * 승격되면 순수 전달 이벤트(33종)에서 `handler.mjs` 자식 프로세스가 사라진다.
   */
  async function refreshHookTransport(reason: string): Promise<void> {
    const t = hookInstallTarget();
    if (!t) return;
    try {
      const info = await getClaudeVersionInfo();
      // §4 엔진 다리 — 모드를 실을 수 있는 판인지는 같은 판올림으로 정한다(`--version` 을 두 번 띄우지 않는다).
      engineBridge.noteCliVersion(info.binPath, info.current);
      // §3.6 — 호스트 홈 + Cowork 세션 홈들에 같은 블록을 심는다. Cowork 는 설정 홈이 세션마다
      //   따로라 우리 `~/.claude/settings.json` 을 보지 않는다(#63360) — 그 홈에 심어야 발화한다.
      const all = ensureHooksInstalledEverywhere(t.port, t.handlerPath, t.token, {
        transport: 'http',
        cliVersion: info.current,
      });
      const r = all.host;
      // 요청값을 기억한다(결과값이 아니라) — 홈마다 `allowedHttpHookUrls` 가 다를 수 있어
      //   최종 판정은 각 홈에서 `resolveTransport` 가 다시 내려야 한다.
      if (!r.error) lastHookInstallOptions = { transport: 'http', cliVersion: info.current ?? null };
      if (all.coworkInstalled > 0) {
        logger.info(`[hooks] cowork: ${all.coworkInstalled}/${all.cowork.length} session home(s) updated (${reason})`);
      }
      if (r.error) {
        logger.warn(`[hooks] transport refresh failed (${reason}): ${r.error.message}`);
        return;
      }
      if (r.installed) {
        logger.info(`[hooks] transport=${r.transport} installed (${reason})`);
      } else if (r.transportFallbackReason) {
        logger.info(`[hooks] transport stays 'command' (${reason}) — ${r.transportFallbackReason}`);
      }
    } catch (err) {
      logger.warn(`[hooks] transport refresh error (${reason}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 부팅 직후 1회. 설치 판정(1.2s)보다 뒤에 두어 갓 설치한 실행본의 판올림도 잡히게 한다.
  // §9 「창이 뜬 직후의 메인 스레드」 ② — 창이 보인 뒤 한 칸씩 도는 줄에서도 이 순서는 그대로다.
  deferStartupJob('hook-transport', HOOK_TRANSPORT_REFRESH_DELAY_MS, () => { void refreshHookTransport('boot'); });

  // 자동/수동 업데이트로 실행본이 바뀐 뒤에도 같은 이유로 다시 태운다 — 새 버전이 추가한 모델·
  // effort 등급·슬래시 명령이 "다음 실행부터"가 아니라 그 자리에서 반영되게.
  onClaudeInstallSettled((progress) => {
    if (progress.status === 'done') {
      void reprimeClaudeDerivedCaches('cli-updated');
      // 판올림이 올라가면 HTTP 훅을 쓸 수 있게 됐을 수 있다.
      void refreshHookTransport('cli-updated');
    }
  });
  app.get('/api/claude-setup', (_req, res) => {
    const cached = graphManager.getClaudeSetup();
    if (cached) { res.json(cached); return; }
    void claudeSetupService.refresh()
      .then((state) => res.json(state))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/claude-setup/refresh', (_req, res) => {
    void claudeSetupService.refresh()
      .then((state) => res.json(state))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  /**
   * 게이트의 [설치하기]. 공식 네이티브 인스톨러를 서버가 spawn 하고, 진행은 WS
   * `claude_setup_progress` 로 밀어 준다(REST 는 즉시 현재 진행 상태만 돌려준다).
   * 여러 창에서 눌러도 in-flight 세션 하나를 공유한다.
   */
  app.post('/api/claude-setup/install', (_req, res) => {
    try {
      const progress = claudeSetupService.startInstall();
      res.json({ ok: progress.status !== 'error', progress });
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 부팅 직후 1회 판정. 로그인 판정보다 먼저 떠야 게이트 순서(설치 → 로그인)가 뒤집히지 않는다.
  // §9 「창이 뜬 직후의 메인 스레드」 ② — 창이 보인 뒤 한 칸씩 도는 줄에서도 이 순서는 그대로다.
  deferStartupJob('claude-setup', 1_200, () => { void claudeSetupService.refresh().catch(() => {}); });

  /** §5.25 — 코덱스 창구(설치·로그인·모델 목록·훅). 클로드 쪽과 같은 모양 — 상태는 스냅샷으로도 흐르고, REST 는 버튼을 눌렀을 때의 즉시 확인 창구다. */
  function refreshCodexCatalogAfterAuth(invalidate = true): void {
    // login status may omit account ids. Explicit login refresh/logout must still invalidate discovery.
    if (invalidate) codexModelService.invalidate();
    graphManager.setCodexModels({ models: [], checkedAt: Date.now(), stale: true });
    void codexModelService.publish((catalog) => {
      graphManager.setCodexModels(catalog);
      broadcastSnapshot();
    }).catch(() => {});
  }

  const codexReconnect = new AccountReconnectWatch(() => { openaiCreditService.clearKeysForAccountChange(); });
  const observeCodexAuth = (status: import('@vibisual/shared').CodexAuthStatus): void => {
    codexReconnect.observe(status, authIdentity([status.authMethod, status.account]));
  };

  async function refreshCodexAuth(forceModels = false): Promise<import('@vibisual/shared').CodexAuthStatus> {
    const before = graphManager.getCodexAuth();
    const status = await codexAuthService.refresh();
    observeCodexAuth(status);
    graphManager.setCodexAuth(status);
    // 값이 그대로면 브로드캐스트하지 않는다(폴링이 스냅샷을 흔들지 않게 — 클로드와 같은 규약).
    const changed =
      before === undefined ||
      before.loggedIn !== status.loggedIn ||
      before.error !== status.error ||
      before.authMethod !== status.authMethod ||
      before.account !== status.account;
    // A failed auth probe is unknown, not a new account: keep the last usable catalog.
    // get() detects a changed known identity but retains it across transient unknown probes.
    const explicitLoginRefresh = forceModels && status.loggedIn;
    const refreshModels = !status.error && (explicitLoginRefresh || !codexModelService.get());
    if (refreshModels) refreshCodexCatalogAfterAuth(explicitLoginRefresh);
    if (changed || refreshModels) broadcastSnapshot();
    return status;
  }

  codexSetupService.onChange((state) => {
    graphManager.setCodexSetup(state);
    broadcastSnapshot();
  });

  app.get('/api/codex-setup', (_req, res) => {
    const cached = graphManager.getCodexSetup();
    if (cached) { res.json(cached); return; }
    void codexSetupService.refresh()
      .then((state) => res.json(state))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/codex-setup/refresh', (_req, res) => {
    void codexSetupService.refresh()
      .then((state) => res.json(state))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/codex-setup/install', (_req, res) => {
    try {
      const progress = codexSetupService.startInstall();
      res.json({ ok: progress.status !== 'error', progress });
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/codex-auth', (_req, res) => {
    const cached = graphManager.getCodexAuth();
    if (cached) { res.json(cached); return; }
    void refreshCodexAuth()
      .then((status) => res.json(status))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/codex-auth/refresh', (_req, res) => {
    void refreshCodexAuth(true)
      .then((status) => res.json(status))
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  app.post('/api/codex-auth/logout', (_req, res) => {
    void codexAuthService.logout()
      .then((result) => {
        observeCodexAuth(result.status);
        graphManager.setCodexAuth(result.status);
        if (result.ok) refreshCodexCatalogAfterAuth();
        broadcastSnapshot();
        res.json(result);
      })
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  /**
   * §5.25 (M) — 인벤토리를 읽을 프로젝트 폴더. 버블을 주면 그 버블의 프로젝트, 아니면 지금 루트.
   * 폴더를 못 찾으면 `null` — 그때는 홈의 `AGENTS.md` 만 보고 프로젝트 자리는 아예 그리지 않는다.
   */
  const codexInventoryCwd = (agentIdParam: unknown): string | null => {
    const agentId = typeof agentIdParam === 'string' && agentIdParam.trim() ? agentIdParam.trim() : '';
    if (agentId) return graphManager.getProjectPathForAgent(agentId) ?? graphManager.getRoot() ?? null;
    return graphManager.getRoot() ?? null;
  };

  /** §5.25 (G) — 공식 model/list 조회. 일반 읽기는 TTL, 수동 새로고침은 즉시 재조회한다. */
  app.get('/api/codex-models', async (_req, res) => {
    try {
      await codexModelService.publish((catalog) => {
        if (graphManager.getCodexModels() !== catalog) {
          graphManager.setCodexModels(catalog);
          broadcastSnapshot();
        }
        res.json(catalog);
      });
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/codex-models/refresh', async (_req, res) => {
    try {
      await codexModelService.publish((catalog) => {
        graphManager.setCodexModels(catalog);
        broadcastSnapshot();
        res.json(catalog);
      }, { force: true });
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §4 (상태바 모델 칸 ③) — 클로드 모델 레지스트리 조회. 스냅샷·WS(`model_registry_updated`)가 이미 나르므로 WS 도착 전 빈 화면 방지용이다. */
  app.get('/api/models', (_req, res) => {
    res.json({ ok: true, registry: modelRegistryService.getRegistry() });
  });

  /**
   * §4 (상태바 모델 칸 ③) — 모델 창을 열 때의 "한 번 더 확인". 실행본이 바뀌었으면 강도 등급을 다시
   * 긁고, 키가 있으면 `/v1/models` 를 다시 받는다(하한 안이면 건너뜀). 끝난 레지스트리를 돌려준다 —
   * 내용이 바뀌었으면 서비스 구독이 이미 방송했으므로 여기서 한 번 더 쏘지 않는다.
   */
  app.post('/api/models/refresh', async (_req, res) => {
    try {
      const registry = await modelRegistryService.refreshNow();
      res.json({ ok: true, registry });
    } catch {
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** §4 상태바 자동 압축 칸 — 그 모델에 걸리는 CLI 자동 압축 설정. `agentId` 가 있으면 그 버블의 프로젝트 설정까지 겹쳐 본다. */
  const autoCompactCwd = (agentId: unknown): string | null =>
    typeof agentId === 'string' && agentId ? graphManager.getProjectPathForAgent(agentId) ?? null : null;

  app.get('/api/claude-auto-compact', async (req, res) => {
    try {
      const model = req.query['model'];
      if (!isAutoCompactModelName(model)) { res.status(400).json({ error: 'model required' }); return; }
      res.json(await claudeAutoCompactService.state(model, autoCompactCwd(req.query['agentId'])));
    } catch (err) {
      logger.error('GET /api/claude-auto-compact failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §4 상태바 자동 압축 칸 (C) — 사용자의 CLI 설정 파일을 고친다. 창은 모델별, 켬/끔은 전체다.
   * 창은 도는 세션에 다음 턴부터 실리고(갈아 끼움), 켬/끔은 CLI 가 파일을 보고 바로 따르므로 잠시 뒤 다시 묻는다.
   */
  app.put('/api/claude-auto-compact', async (req, res) => {
    try {
      const body = (req.body ?? {}) as { model?: unknown; agentId?: unknown; window?: unknown; enabled?: unknown };
      const window = body.window === undefined ? undefined : readAutoCompactWindowValue(body.window);
      const enabled = typeof body.enabled === 'boolean' ? body.enabled : undefined;
      if (!isAutoCompactModelName(body.model)
        || (body.window !== undefined && window === undefined)
        || (window === undefined && enabled === undefined)) {
        res.status(400).json({ error: 'invalid-request' });
        return;
      }
      const written = claudeAutoCompactService.write(body.model, {
        ...(window !== undefined ? { window } : {}),
        ...(enabled !== undefined ? { enabled } : {}),
      });
      if (!written.ok) { res.status(409).json({ error: written.error }); return; }
      if (enabled !== undefined) setTimeout(() => subAgentManager.refreshAutoCompact(), AUTO_COMPACT_RECHECK_MS).unref();
      broadcast({ type: 'claude_auto_compact_updated', timestamp: Date.now(), payload: null });
      broadcastSnapshot();
      res.json(await claudeAutoCompactService.state(body.model, autoCompactCwd(body.agentId)));
    } catch (err) {
      logger.error('PUT /api/claude-auto-compact failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.25 (M) — 코덱스가 들고 있는 것들(MCP·스킬·플러그인·훅·`AGENTS.md`). **읽기만** 한다.
   *
   * 스킬과 `AGENTS.md`는 선택한 에이전트의 프로젝트를 기준으로 읽는다.
   */
  app.get('/api/codex-inventory', async (req, res) => {
    try {
      const cwd = codexInventoryCwd(req.query['agentId']);
      if (req.query['section'] === 'skills') {
        res.json(await codexInventoryService.getSkills(cwd));
        return;
      }
      const inventory = codexInventoryService.getFor(cwd)
        ?? await codexInventoryService.refresh(cwd, codexHookContext?.handlerPath ?? null, false);
      graphManager.setCodexInventory(inventory);
      res.json(inventory);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/codex-inventory/refresh', async (req, res) => {
    try {
      const cwd = codexInventoryCwd(req.query['agentId']);
      if (req.query['section'] === 'skills') {
        res.json(await codexInventoryService.getSkills(cwd, true));
        return;
      }
      const inventory = await codexInventoryService.refresh(cwd, codexHookContext?.handlerPath ?? null);
      // 모델 목록과 같은 이유로 스냅샷에도 실어 준다 — 이 목록을 보는 자리가 IDE 말고도 있다.
      graphManager.setCodexInventory(inventory);
      broadcastSnapshot();
      res.json(inventory);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.25 (G-2) — 코덱스가 그 버블의 작업 폴더에서 겹칠 설정 파일들. **읽기만** 한다.
   * 설정 창이 빈 선택지에 "지금 적용되는 값"을 적는 데 쓴다. 폴더를 못 찾으면 홈 기준(프로젝트 겹 없음).
   */
  app.get('/api/codex-config', (req, res) => {
    try {
      const projectPath = req.query['projectPath'];
      const selected = typeof projectPath === 'string' ? Object.values(graphManager.getProjects()).find(project => project.path === projectPath)?.path : undefined;
      if (projectPath !== undefined && !selected) { res.status(400).json({ error: 'Unknown project' }); return; }
      const cwd = req.query['scope'] === 'global' ? os.homedir() : selected ?? codexInventoryCwd(req.query['agentId']) ?? os.homedir();
      res.json(readCodexEffectiveConfigFor(cwd));
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.25 (N) — `codex review`. 검증 칸의 코덱스 대응물이며 **사용자가 누를 때만** 돈다
   * (모델을 부르는 일이라 비용이 사용자 것이다 — §5.5 #17-35 가 검증 자동 실행을 뺀 것과 같은 판단).
   *
   * 기다리지 않고 즉시 답한다 — 몇 분이 걸릴 수 있어, 끝나면 스냅샷으로 알린다.
   */
  app.post('/api/codex-review', (req, res) => {
    const body = req.body as { agentId?: unknown; mode?: unknown; target?: unknown };
    const agentId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
    if (!agentId) {
      res.status(400).json({ error: 'agentId required' });
      return;
    }
    const cwd = graphManager.getAgentCwdByAgentId(agentId)
      ?? graphManager.getProjectPathForAgent(agentId)
      ?? graphManager.getRoot();
    if (!cwd) {
      res.status(400).json({ error: 'no project folder for this agent' });
      return;
    }
    const rawMode = body.mode;
    const mode: CodexReviewMode = rawMode === 'base' || rawMode === 'commit' ? rawMode : 'uncommitted';
    const target = typeof body.target === 'string' ? body.target : undefined;
    try {
      const run = codexReviewService.start({
        agentId,
        cwd,
        mode,
        ...(target ? { target } : {}),
        ...(((): { permissionMode?: string } => {
          const pm = graphManager.getAgentConfig(agentId)?.permissionMode;
          return pm ? { permissionMode: pm } : {};
        })()),
        onChange: () => {
          graphManager.setCodexReviews(codexReviewService.list());
          broadcastSnapshot();
        },
      });
      graphManager.setCodexReviews(codexReviewService.list());
      broadcastSnapshot();
      res.json(run);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/codex-review', (_req, res) => {
    try {
      res.json({ runs: codexReviewService.list() });
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.25 (I) — 코덱스 훅. **기본 꺼짐**이라 사용자가 켤 때만 깔린다.
   * 설치 뒤에도 코덱스 자신의 훅 신뢰 절차가 한 번 더 남아 있으며, 우리는 그것을 우회하지 않는다.
   * §3.6 「수명」 — 끌 때 걷으므로 켜기·끄기는 켬 값(AppState)을 함께 적는다(`setCodexHooksEnabled`).
   */
  app.get('/api/codex-hooks', (_req, res) => {
    try {
      const state = getCodexHookState(codexHookContext?.handlerPath ?? null);
      graphManager.setCodexHooks(state);
      res.json(state);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/codex-hooks/install', (_req, res) => {
    const ctx = codexHookContext;
    if (!ctx) {
      res.status(503).json({ error: 'hook context not ready' });
      return;
    }
    try {
      const state = setCodexHooksEnabled(true, ctx);
      graphManager.setCodexHooks(state);
      broadcastSnapshot();
      res.json(state);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/codex-hooks/uninstall', (_req, res) => {
    const ctx = codexHookContext;
    if (!ctx) {
      res.status(503).json({ error: 'hook context not ready' });
      return;
    }
    try {
      const state = setCodexHooksEnabled(false, ctx);
      graphManager.setCodexHooks(state);
      broadcastSnapshot();
      res.json(state);
    } catch {
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // 부팅 직후 1회 판정. 코덱스를 안 쓰는 사용자에게도 돈다 — 우클릭 메뉴가 "준비 안 됨"을
  //   말하려면 판정이 있어야 하고, 판정 자체는 `codex --version` 한 번이라 값이 싸다.
  // §9 「창이 뜬 직후의 메인 스레드」 ② — 창이 보인 뒤 한 칸씩 도는 줄에 세운다.
  deferStartupJob('codex-setup', 2_000, () => {
    void codexSetupService.refresh()
      .then((state) => {
        // 설치돼 있을 때만 로그인·모델·훅까지 본다(없는 CLI 에 세 번 더 묻지 않는다).
        if (state.phase !== 'ready') return;
        void refreshCodexAuth().catch(() => {});
        void codexModelService.publish((catalog) => {
          graphManager.setCodexModels(catalog);
          broadcastSnapshot();
        }).catch(() => { /* 조회 실패는 서비스가 오래된 목록/빈 목록으로 표시한다. */ });
        try {
          graphManager.setCodexHooks(getCodexHookState(codexHookContext?.handlerPath ?? null));
        } catch { /* 훅 파일 없음은 정상 */ }
      })
      .catch(() => {});
  });

  /**
   * §4 — 앱을 켤 때 1회 CLI 를 최신으로 맞춘다(기본 켬). 설치·로그인 판정보다 뒤에 둔다(안 깔린 사람은 설치 온보딩이 먼저, 갓 설치한 실행본은 이미 최신). 실패해도 기동엔 무관.
   * 앱 자동 업데이트(electron-updater, 항상 자동)와는 별개 축이다.
   */
  // §4 (앱 전용 엔진) — 같은 자리에서 코덱스 앱 전용 사본도 맞추고, 켜 둔 동안 6시간마다 두 엔진을 다시 본다.
  //   판을 바꾸는 권한이 앱에 있어(점검 통과 후 전환) 새 모델이 최신 CLI 를 요구해도 다음 실행까지 기다리지 않는다.
  //   각 엔진의 판단(스위치 · 그 엔진을 쓰는 PC 인가 · 이미 최신인가)은 그 서비스가 한다.
  const runEngineAutoUpdate = (engine: 'claude' | 'codex', when: 'boot' | 'periodic' | 'retry'): void => {
    const run = engine === 'claude' ? autoUpdateClaudeIfEnabled() : codexSetupService.autoUpdateIfEnabled();
    void run
      .then((r) => {
        if (!r.started && r.reason && r.reason !== 'up-to-date') {
          logger.info(`[${engine === 'claude' ? 'claudeVersionService' : 'codexSetup'}] auto-update skipped (${r.reason}, ${when})`);
        }
      })
      .catch(() => {});
  };
  const runEngineAutoUpdates = (when: 'boot' | 'periodic'): void => {
    runEngineAutoUpdate('claude', when);
    runEngineAutoUpdate('codex', when);
  };
  setTimeout(() => runEngineAutoUpdates('boot'), CLAUDE_AUTO_UPDATE_BOOT_DELAY_MS);
  managedEngineService.startPeriodic(() => runEngineAutoUpdates('periodic'));
  // 받기가 오류로 끝나면 6시간을 기다리지 않고 짧게 다시 해 본다(5분 → 15분 → 60분). 다시 할 때도 같은 판단을 탄다 —
  //   스위치를 껐거나 그 사이 최신이 깔렸으면 아무것도 하지 않는다.
  managedEngineService.setRetryHandler((engine) => runEngineAutoUpdate(engine, 'retry'));

  // 앱 전용 판이 바뀌거나(받기 끝 · 되돌리기) 받기가 시작 · 끝나면, 그 엔진의 판정을 다시 돌려 화면 상태
  //   (`codexSetup.managed` · `claudeSetup` 의 판)를 맞춘다. 받는 도중에는 다시 묻지 않는다(판은 아직 그대로다).
  managedEngineService.onChange((engine) => {
    if (managedEngineService.status(engine).updating) return;
    if (engine === 'codex') void codexSetupService.refresh().catch(() => {});
    else void claudeSetupService.refresh().catch(() => {});
  });

  /**
   * §4 (앱 전용 엔진) ⑦ — Version 탭 [이전 판으로]. 지금 판에 되돌림 표식을 달고 바로 앞 판을 쓴다(다음 스폰부터).
   * 렌더러 IPC 전용이다 — 루프백 리스너 화이트리스트에 없으므로 바깥 프로세스(에이전트)는 엔진 판을 바꿀 수 없다.
   */
  app.post('/api/managed-engines/:engine/rollback', (req, res) => {
    const engine = req.params.engine;
    if (engine !== 'claude' && engine !== 'codex') {
      res.status(400).json({ error: 'unknown engine' });
      return;
    }
    void managedEngineService.rollback(engine)
      .then((result) => {
        if (result.ok && engine === 'claude') {
          // 판이 바뀌면 그 판에서 나온 캐시(모델 · effort · 로그인 판정)와 훅 전송 방식도 다시 맞춘다.
          void reprimeClaudeDerivedCaches('cli-rollback');
          void refreshHookTransport('cli-updated');
        }
        res.status(result.ok ? 200 : 409).json(result);
      })
      .catch(() => res.status(500).json({ error: 'Internal server error' }));
  });

  /** §3.2.4 H축 — 힙 표본 + 캐시 점유 진단. 읽기 전용이라 언제 불러도 안전하다. */
  app.get('/api/diagnostics/memory', (_req, res) => {
    try {
      res.json(getMemoryDiagnostics());
    } catch (err) {
      res.status(500).json({ error: err instanceof Error ? err.message : String(err) });
    }
  });

  // §3.2.4 H·I축 — 주기 표본 + 압력 대응 시작. 실패해도 기동엔 영향이 없다(계측일 뿐).
  try {
    startMemoryMonitor();
  } catch (err) {
    logger.warn(`memoryMonitor start failed: ${err instanceof Error ? err.message : String(err)}`);
  }

  /**
   * §4 — 사용량 수집기(statusLine) 상태 / opt-in 토글. 한도 사용률은 statusLine stdin JSON 으로만 나와, `~/.claude/settings.json` `statusLine` 에
   * 우리 핸들러가 걸려야 `/api/rate-limits` 가 찬다. 훅(§3.6)과 달리 자동 설치하지 않는다 — 사용량 팝업 스위치로만.
   * GET → UsageCollectorStatus · POST { enable: boolean } → 설치/해제 후 UsageCollectorStatus
   */
  app.get('/api/usage-collector', (_req, res) => {
    try {
      res.json(readUsageCollectorStatus());
    } catch (err) {
      logger.error('GET /api/usage-collector failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/usage-collector', (req, res) => {
    try {
      const body = req.body as { enable?: unknown } | null;
      const enable = body?.enable === true;
      if (!enable) {
        // §3.6 「수명」 — 켬 여부를 함께 적는다(끌 때 상태 줄을 걷으므로 파일만으로는 다음 부팅이 알 수 없다).
        res.json(setUsageCollectorEnabled(false, null));
        return;
      }
      if (hookListenerPort === null || hookListenerToken === null || hookHandlerPath === null) {
        res.status(503).json({
          error: 'Hook listener is not ready yet — statusLine cannot be installed',
        });
        return;
      }
      res.json(setUsageCollectorEnabled(true, { port: hookListenerPort, handlerPath: hookHandlerPath, token: hookListenerToken }));
    } catch (err) {
      logger.error('POST /api/usage-collector failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/refresh-servers', async (_req, res) => {
    try {
      const servers = graphManager.getRunningServers();
      await Promise.all(
        servers.map(async (s) => {
          s.alive = s.port ? await isPortAlive(s.port) : false;
        }),
      );
      // §7.11 — 죽은 ServerEntry 를 즉시 제거하지 않는다. iframe 위성이 살아 있는 동안(고정핀 / grace 이내) 매칭 entry 가 남아야
      // IframeServerCard 의 Start/Restart 가 동작한다. 정리는 위성 grace 제거(checkIframesAlive)가 위성과 함께 한다.
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ servers: graphManager.getRunningServers() });
    } catch (err) {
      logger.error('POST /api/refresh-servers failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/iframe-tab-check?project=&satellite=&url= — §7.11 / §3.5 열어 둔 프리뷰 탭이 그 주소를 지금
   * 보여 줘도 되는가(`IframeTabVerdict`). 탭은 프로젝트 탭과 상관없이 공유되고 스냅샷은 구독한 프로젝트만
   * 실어서, 탭이 화면을 불러오기 직전(그리고 떠 있는 동안)에 서버에 직접 묻는다. 판정 불가는 `show`.
   */
  app.get('/api/iframe-tab-check', async (req, res) => {
    const q = req.query as Record<string, unknown>;
    const url = typeof q['url'] === 'string' ? q['url'] : '';
    if (!url) {
      res.status(400).json({ error: 'url required' });
      return;
    }
    const project = typeof q['project'] === 'string' && q['project'] ? q['project'] : null;
    const satellite = typeof q['satellite'] === 'string' && q['satellite'] ? q['satellite'] : null;
    try {
      res.json(await graphManager.checkIframeTab(project, satellite, url));
    } catch (err) {
      logger.error('GET /api/iframe-tab-check failed', err);
      res.json({ action: 'show' });
    }
  });

  app.post('/api/stop-server', async (req, res) => {
    try {
      const { id } = req.body as { id?: string };
      if (typeof id !== 'string') {
        res.status(400).json({ error: 'id required' });
        return;
      }
      const servers = graphManager.getRunningServers();
      const target = servers.find((s) => s.id === id);
      if (!target || !target.port) {
        target && (target.alive = false);
        if (target) graphManager.markIframeStoppedByServerId(id);
        broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
        res.json({ killed: false, servers: graphManager.getRunningServers() });
        return;
      }
      // §7.11 / §3.5 — 그 서버의 주소가 **닿는 리스너만** 죽인다. 한 포트에 주인이 둘이면(옆 프로젝트
      // vite 가 `[::1]`, 우리 서버가 `::`) 포트 전체를 죽이면 남의 프로젝트 서버까지 내려간다.
      // 닿는 리스너가 다른 열린 프로젝트의 것이면 아예 죽이지 않는다.
      const scope = await graphManager.serverControlScope(id);
      if (scope?.foreign) {
        logger.warn(`Stop refused (port ${target.port}): the listener belongs to another open project`);
        res.json({ killed: false, refused: 'foreign', servers: graphManager.getRunningServers() });
        return;
      }
      // §7.11 포트 인계 — 죽이기 **전에** 기동 명령을 넘겨받는다. 프로세스가 사라지면 OS 어디에도
      // 그 명령이 남지 않아 Start 가 영영 못 열린다. 신고 시점 인계가 이미 성공했으면 no-op.
      if (target.reportedOnly) await graphManager.takeoverServerEntry(id);
      const killed = await killByPort(target.port, scope?.host ? { host: scope.host } : {});
      target.alive = false;
      // §7.11 — 매칭 iframe 위성 iframeAlive=false 즉시 반영(5초 스윕 대기 없이 active→idle)
      graphManager.markIframeStoppedByServerId(id);
      // §7.11 — 여기서 죽은 entry 를 지우지 않는다: iframe 위성(고정핀/grace)이 살아 있는 한 남아야 Start/Restart 의 serverId 매칭이 동작한다.
      logger.info(`Stop server port=${target.port} killed=${killed}`);
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ killed, servers: graphManager.getRunningServers() });
    } catch (err) {
      logger.error('POST /api/stop-server failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/restart-server', async (req, res) => {
    try {
      const { id } = req.body as { id?: string };
      if (typeof id !== 'string') {
        res.status(400).json({ error: 'id required' });
        return;
      }
      const servers = graphManager.getRunningServers();
      const target = servers.find((s) => s.id === id);
      if (!target) {
        res.status(404).json({ error: 'server not found' });
        return;
      }
      // §7.11 / §3.5 — 그 서버의 주소가 닿는 리스너가 다른 열린 프로젝트의 것이면 죽이지도 넘겨받지도
      // 않는다(남의 서버를 내리고 우리 명령을 그 포트에 띄우는 사고). 죽일 때도 그 주소의 리스너만.
      const scope = await graphManager.serverControlScope(id);
      if (scope?.foreign) {
        logger.warn(`Restart refused (port ${String(target.port ?? '?')}): the listener belongs to another open project`);
        res.status(409).json({ error: 'port held by another project', refused: 'foreign' });
        return;
      }
      // §7.11 포트 인계 — 에이전트가 켠 서버를 여기서 넘겨받는다. 신고 전용 entry 는 기동 명령을 모르지만, 그 프로세스가 살아 있다면
      // OS 프로세스 테이블에 명령이 그대로 있다. 읽어 내면 그때부터 우리 서버처럼 껐다 켤 수 있다.
      if (target.reportedOnly) await graphManager.takeoverServerEntry(id);
      // 인계에 실패했을 때만 거절한다. 여기서 kill 부터 하면 respawn 이 불가능해
      // 사용자의 서버만 죽는다 — kill 없이 거절한다(클라도 버튼 disabled).
      if (target.reportedOnly) {
        logger.warn(`Restart refused (port ${String(target.port ?? '?')}): takeover failed — start command unreadable`);
        // 인계 실패 표식(`takeoverFailed`)을 화면까지 흘려보낸다 — 안 보내면 버튼은 열려 있는데
        // 눌러도 아무 일이 없는 채로 남아 사용자가 이유를 알 길이 없다.
        broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
        res.status(409).json({ error: 'command unknown (takeover failed)', takeoverFailed: true });
        return;
      }
      // kill — 그 주소가 닿는 리스너만(§7.11 / §3.5 — 같은 포트의 다른 주인은 건드리지 않는다)
      if (target.port) await killByPort(target.port, scope?.host ? { host: scope.host } : {});
      // §7.11 — respawn cwd 는 포트 인계로 알아낸 그 프로세스의 실제 cwd → owning session 의 cwd 순이다.
      // 없으면 `node my-server.js` 같은 명령이 파일을 못 찾고 즉시 죽는다(하위 폴더에서 띄운 서버는 세션 cwd 로도 못 찾는다). windowsHide 는 respawn 내부에서 처리.
      const owner = graphManager.findServerOwnerSession(id);
      respawn(target.command, target.cwd ?? owner?.cwd);
      target.startedAt = Date.now();
      target.alive = true;
      // §7.11 — respawn 직후 매칭 iframe 위성의 owning-shell 을 끊는다. 우리 detached child 는 Claude JSONL 에 active 로 기록되지 않아,
      // 남겨 두면 owning-shell 검사가 늘 false → 포트가 살아도 idle 로 굳는다.
      graphManager.noteIframeRespawnedByServerId(id);
      logger.info(`Restart server port=${target.port ?? '?'} cwd="${owner?.cwd ?? '(default)'}" cmd="${target.command}"`);
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();

      // §7.11 — 5초 정기 sweep 외에 0.5s / 1.5s / 3s 추가 probe 로 빨리 수렴한다(listen 시점: Vite ~1s, python http.server 즉시, 무거운 node 2-3s).
      // fire-and-forget — 응답을 늦추지 않는다.
      for (const delayMs of [500, 1500, 3000]) {
        setTimeout(() => {
          void graphManager.checkIframesAlive().then((changed) => {
            if (changed) broadcastSnapshot();
          });
        }, delayMs);
      }

      res.json({ servers: graphManager.getRunningServers() });
    } catch (err) {
      logger.error('POST /api/restart-server failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * 열기 계열 엔드포인트 공용 경계 검사 — resolved 절대경로가 등록된 프로젝트 루트(또는 extraRoots 로 명시 허용한 디렉토리) 안인지 본다.
   * renderer IPC 는 신뢰되지만 opt-in 모바일 리스너로 페어링된 기기도 이 라우트에 닿는다 — 임의 절대경로가 에디터·탐색기로 열리지 않게 막는다.
   */
  function isWithinOpenableRoots(resolved: string, extraRoots: string[] = []): boolean {
    const roots: string[] = [];
    for (const r of extraRoots) roots.push(path.resolve(r));
    const primaryRoot = graphManager.getRoot();
    if (primaryRoot) roots.push(path.resolve(primaryRoot));
    for (const proj of Object.values(graphManager.getProjects())) {
      roots.push(path.resolve(proj.path));
    }
    // 대소문자는 그 플랫폼이 실제로 무시할 때만 접는다 — win32 만 보면 mac(APFS)에서 같은 폴더의 열기가 거절되고, linux 에서 접으면 남의 폴더가 통과한다.
    const rKey = pathKey(resolved);
    return roots.some((r) => {
      const rootKey = pathKey(r);
      return rKey === rootKey || rKey.startsWith(rootKey + '/');
    });
  }

  /** POST /api/open-in-editor — 절대 경로 + searchText로 에디터에서 열기 */
  app.post('/api/open-in-editor', (req, res) => {
    try {
      const { filePath, searchText } = req.body as { filePath?: string; searchText?: string };
      if (typeof filePath !== 'string') {
        res.status(400).json({ error: 'filePath required' });
        return;
      }

      // 절대경로 정규화 후 프로젝트 루트 내부인지 확인 (Windows 대소문자 무시)
      const resolved = path.resolve(filePath);
      if (!isWithinOpenableRoots(resolved)) {
        logger.warn(`Path traversal blocked: filePath="${filePath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      openFileAtSearch(resolved, searchText);
      res.json({ ok: true });
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      logger.error(`POST /api/open-in-editor failed: ${msg}`, err);
      res.status(500).json({ error: msg });
    }
  });

  /** POST /api/open-node-file — 노드 키로 파일 열기 (에디터).
   *  client가 absolutePath를 함께 보내면 그걸 우선 사용 — 프로젝트 컨텍스트 소실로 타 프로젝트 파일이 열리는 것 방지.
   *  `line`(1부터, 선택)을 주면 그 줄에서 연다 — `openFile` 이 에디터별 인자로 바꾼다(기본 앱 폴백은 파일만). */
  app.post('/api/open-node-file', (req, res) => {
    try {
      const { nodePath, absolutePath, line } = req.body as { nodePath?: string; absolutePath?: string | null; line?: unknown };
      if (typeof nodePath !== 'string') {
        res.status(400).json({ error: 'nodePath required' });
        return;
      }
      const absPath = (typeof absolutePath === 'string' && absolutePath.length > 0)
        ? absolutePath
        : graphManager.resolveAbsolutePath(nodePath);
      if (!absPath) {
        res.status(404).json({ error: 'Cannot resolve absolute path' });
        return;
      }

      // 프로젝트 루트 안이거나, 루트 밖이라도 지금 버블로 그리고 있는 노드의 경로면 허용한다(§2.1 #5 — external_folder 와 그 위성은 정의상 루트 밖이다).
      // 화면에 없는 임의 절대경로는 막는다 — 페어링된 모바일 기기도 이 라우트에 닿는다.
      const resolved = path.resolve(absPath);
      if (!isWithinOpenableRoots(resolved) && !graphManager.hasNodeAbsolutePath(resolved)) {
        logger.warn(`open-node-file blocked (not a project root / known bubble path): "${absPath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      // 줄은 양의 정수만 받는다(그 밖은 종전처럼 첫 줄) — 인자는 문자열 조립이 아니라 `openFile` 의 숫자 자리로 간다.
      openFile(resolved, typeof line === 'number' && Number.isSafeInteger(line) && line > 0 ? line : 1);
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/open-node-file failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/open-node-folder — 노드 키로 폴더 열기 / 파일 위치에서 선택 (탐색기).
   *  client가 absolutePath를 함께 보내면 그걸 우선 사용 (프로젝트 컨텍스트 보존). */
  app.post('/api/open-node-folder', (req, res) => {
    try {
      const { nodePath, absolutePath } = req.body as { nodePath?: string; absolutePath?: string | null };
      if (typeof nodePath !== 'string') {
        res.status(400).json({ error: 'nodePath required' });
        return;
      }
      const absPath = (typeof absolutePath === 'string' && absolutePath.length > 0)
        ? absolutePath
        : graphManager.resolveAbsolutePath(nodePath);
      if (!absPath) {
        res.status(404).json({ error: 'Cannot resolve absolute path' });
        return;
      }

      // 프로젝트 루트 안이거나, 루트 밖이라도 지금 버블로 그리고 있는 노드의 경로면 허용한다(§2.1 #5 — 외부 폴더를 OS 탐색기로 연다).
      // 화면에 없는 임의 절대경로는 막는다 — 페어링된 모바일 기기도 이 라우트에 닿는다.
      const resolved = path.resolve(absPath);
      if (!isWithinOpenableRoots(resolved) && !graphManager.hasNodeAbsolutePath(resolved)) {
        logger.warn(`open-node-folder blocked (not a project root / known bubble path): "${absPath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      openFolder(resolved);
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/open-node-folder failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ─── 명령 대기열 API ───

  /** sessionId → 대기 명령 배열 (queued/executing만) */
  const commandQueues = new Map<string, QueuedCommand[]>();

  /** sessionId → 완료/에러 명령 아카이브 (Results 표시용) */
  const completedCommandArchive = new Map<string, QueuedCommand[]>();

  /**
   * §3.2.3 — 완료 명령(사용자 말풍선)을 아카이브에 넣는 유일한 창구 — 직접 `archive.push` 하지 마라(상한 검사가 여기만 있다).
   * 넘치면 오래된 것부터(배열 앞) 버린다. 설정값 `0` 이면 무제한.
   */
  function archiveCompletedCommands(sessionId: string, cmds: QueuedCommand[]): void {
    if (cmds.length === 0) return;
    // §5.3 #9-1 (P) — 이 아카이브는 **사용자 말풍선**이다. 우리가 끼운 조용한 압축은 사용자가
    //   넣은 적이 없으므로 여기 들어오지 않는다 — 화면에서 거르는 것보다 아예 안 쌓는 쪽이
    //   맞다(안 그러면 보이지도 않는 줄이 말풍선 상한을 먹어 진짜 대화가 앞에서 잘린다).
    const visible = cmds.filter((c) => !c.silent);
    if (visible.length === 0) return;
    let archive = completedCommandArchive.get(sessionId);
    if (!archive) { archive = []; completedCommandArchive.set(sessionId, archive); }
    archive.push(...visible);
    const cap = appStateGetRetention().completedCommandMaxPerSession;
    if (cap > 0 && archive.length > cap) archive.splice(0, archive.length - cap);
    // 직접 봉합된 중단 명령도 이곳으로 온다.
    const ownerAgentId = graphManager.findAgentIdBySession(sessionId);
    if (ownerAgentId) {
      void maybeFinishLabVariant(ownerAgentId, visible).catch((err) => {
        logger.error(`[agent-lab] maybeFinishLabVariant failed agent=${ownerAgentId}`, err);
      });
    }
  }

  /** sessionId → 최근 pop된 명령 메타 (buildAgentEvents에서 source 매칭용) */
  interface PoppedCommand { text: string; queuedAt: number; poppedAt: number }
  const poppedCommands = new Map<string, PoppedCommand[]>();


  // ─── SubAgent 명령 실행 ───

  /**
   * 엣지의 타겟이 실제로 위임을 수행할 수 있는가.
   *  저장된 `AgentConfig.tools === []` 는 "모든 도구 제거"라 skip, cfg 가 undefined(저장된 적 없음)면 CLI 기본 툴셋 상속이라 skip 아님.
   */
  function isEdgeTargetViable(edgeTargetAgentId: string): boolean {
    return hasUsableTools(graphManager.getAgentConfig(edgeTargetAgentId));
  }

  /** §5.3 #12 — **대칭 viability.** 타겟만 보던 판정에 소스를 더한다. 소스 `tools` 가 명시적
   *  빈 배열이면 dispatch curl 조차 못 돌리므로 그 엣지는 박탈에도 안내에도 실리면 안 된다
   *  (타겟이 빈 배열이면 무효로 보던 것과 같은 이유 — 한쪽만 보면 비대칭이다). */
  function isTaskEdgeViable(edge: TaskEdge): boolean {
    if (!isEdgeTargetViable(edge.targetAgentId)) return false;
    return hasUsableTools(graphManager.getAgentConfig(edge.sourceAgentId));
  }

  /**
   * outbound Task Edge 자동 rules 섹션 — 스폰 직전 런타임 조회로 그 에이전트의 outbound 엣지 목록을 markdown 블록으로 조립한다.
   *  엣지 0개면 빈 문자열. 엣지 변경은 다음 호출에 반영된다. 타겟 도구가 빈 배열인 엣지는 viability 필터로 뺀다(삭제와 같다).
   */
  function buildOutboundEdgesRulesSection(agentId: string): string {
    const allOutbound = graphManager.getOutboundTaskEdges(agentId);
    const outbound = allOutbound.filter((e) => isTaskEdgeViable(e));
    // §5.3 #12 — 나가는 엣지가 있는데 전부 무효면 **빈 문자열로 삼키지 않는다.** 안내가 통째로
    //   사라지면 모델은 위임 경로가 있다는 사실조차 모른 채 혼자 하겠다고 턴을 끝낸다.
    if (outbound.length === 0) {
      if (allOutbound.length === 0) return '';
      return [
        '', '', '# 연결된 위임 엣지 (자동)', '',
        `연결된 엣지 ${allOutbound.length}개가 전부 **사용 불가** 상태입니다 — 양끝 중 한쪽의 도구 목록이 비어 있습니다. 이 턴에는 위임할 수 없으니 직접 처리하고, 사용자에게 두 에이전트의 Tools 설정을 확인해 달라고 알리세요.`,
      ].join('\n');
    }
    // §5.3 #12 — 배지는 실제 집행 결과를 따라간다(박탈이 안전선에 걸려 취소됐을 수 있다).
    const stripDecision = computeDelegationStripDecision(agentId);
    // §3.7 — dispatch curl 은 외부 `claude` 프로세스가 실행하므로 hook loopback 리스너 포트(setHookListenerPort 주입)를 쓴다.
    // DEFAULT_PORT(4800)를 쓰지 마라 — listen 소켓이 없어 connection refused. 미주입 시 port 폴백(통합 모델에선 부팅 때 늘 주입된다).
    const serverBase = `http://127.0.0.1:${hookListenerPort ?? port}`;

    // 엣지별 policy — 같은 소스라도 엣지마다 다를 수 있어 엣지 목록에 각각 Policy 태그를 단다.
    const lines: string[] = [
      '',
      '',
      '# 연결된 위임 엣지 (자동)',
      '',
      '각 엣지마다 **Policy** 가 독립 설정됩니다:',
      '- **STRICT**: 이 엣지의 "용도" 와 매칭되는 작업은 **반드시 이 엣지로 위임**. 소스가 자체 Read/Grep/Glob 등으로 처리 **금지**. 예외는 타겟에 없는 도구(예: Write)가 꼭 필요한 경우만.',
      '- **AUTO**: 이 엣지는 **소스 판단 시 위임**. 탐색 3회+ 예상 / 용도 명확 매칭 / 더 적합한 타겟 모델일 때만. 간단 1~2회 Read 는 자체 처리 허용.',
      '',
      '## 호출 프로토콜 (전 언어 공통 — Bash heredoc, 파일 금지)',
      'instruction **원문을 그대로** heredoc 본문에 넣어 stdin 으로 보낸다. **JSON 손조립·escape 일절 없음** — `edgeId` 는 URL 쿼리로, instruction 은 raw 본문 전체로 서버가 받는다. 한글·일본어·중국어·아랍어·이모지·싱글쿼트·백슬래시·따옴표·여러 줄 전부 escape 없이 안전. **절대 파일로 쓰지 말 것** — `.tmp-*` 등 임시 파일 생성·`Write` 후 `--data @file` 우회 금지. heredoc stdin 만 사용(동시 dispatch 시 디스크 레이스 없음).',
      '',
      '```bash',
      `curl -s -X POST "\${${AGENT_CARD_ENV_BASE}:-${serverBase}}/api/task-edges/dispatch?edgeId=<id>" \\`,
      `  -H "x-vibisual-hook-token: \$${AGENT_CARD_ENV_TOKEN}" \\`,
      // §5.3 #10-2 — 이 턴(세션)에 결과를 묶는 표식. 결과를 받기 전에 턴이 완료로 끝나지 않게 서버가 이 id 로 묶는다.
      '  -H "x-vibisual-source-subagent: $VIBISUAL_SUBAGENT_ID" \\',
      '  -H \'Content-Type: text/plain; charset=utf-8\' \\',
      '  --data-binary @- <<\'VIBISUAL_EDGE_PAYLOAD_EOF\'',
      '<instruction 전문 — 그대로 붙여넣기, JSON·쉘 escape 불필요, 여러 줄 OK>',
      'VIBISUAL_EDGE_PAYLOAD_EOF',
      '```',
      '',
      `**인증 필수**: 위 \`x-vibisual-hook-token\` 헤더가 없으면 401 이다. 값은 환경변수 \`${AGENT_CARD_ENV_TOKEN}\` 에 이미 들어 있으니 위 예시를 그대로 쓰면 된다(카드 5경로와 같은 규약).`,
      '',
      // §5.3 #10-2 — 결과를 돌려받는 엣지에서 진행 중 응답은 "접수됨"이지 결과가 아니다. 다시 부르면 같은 일이 두 번 돈다.
      `**결과를 기다리던 응답이 \`"pending":true\`(202 \`timedOut\` 포함)이면**: 작업은 계속 돈다. 같은 일을 다시 dispatch 하지 말고 \`curl -s -H "x-vibisual-hook-token: \$${AGENT_CARD_ENV_TOKEN}" "\${${AGENT_CARD_ENV_BASE}:-${serverBase}}<statusUrl>&waitMs=60000"\` 를 status 가 completed·error·cancelled 가 될 때까지 되풀이한다. 결과를 받지 않고 끝낸 턴은 실패로 기록된다.`,
      '',
      // §5.3 #10-2 위임 조회 — 권한은 명시한 목록으로만 건너간다. 헤더 없이 "확인해 달라"고만 맡기면 대상은 403 이다.
      '**이미 띄운 작업의 결과 확인을 맡길 때**: 위 curl 에 `-H "x-vibisual-source-agent: $VIBISUAL_PARENT_AGENT_ID" -H "x-vibisual-status-cmd-ids: <cmdId>[,<cmdId>]"` 를 더한다. 대상은 이 위임이 도는 동안 그 cmdId 만 조회할 수 있다(취소 ❌). 이 헤더 없이 맡기면 대상의 조회는 403 이다.',
      '',
      '주의: `<id>` 자리에 아래 목록의 edgeId 를 그대로 넣는다(URL-safe, 인코딩 불필요). delimiter 는 싱글쿼트로 감싼 `<<\'VIBISUAL_EDGE_PAYLOAD_EOF\'` 형태 유지(쉘 변수·백틱 치환 차단). instruction 본문에 `VIBISUAL_EDGE_PAYLOAD_EOF` 가 한 줄로 등장할 가능성이 있으면 delimiter 만 다른 이름으로 변경. (기존 `{"edgeId":..,"instruction":..}` JSON 본문 방식도 서버가 후방호환 수용하지만, 신규 호출은 escape 불가능한 위 raw 방식만 쓴다.)',
      '',
      '## 엣지 목록',
    ];
    for (const edge of outbound) {
      const target = graphManager.findSnapshotAgent(edge.targetAgentId);
      const cfg = graphManager.getAgentConfig(edge.targetAgentId);
      const targetLabel = target?.label ?? edge.targetAgentId;
      const modelStr = cfg?.provider?.kind === 'codex-cli' ? cfg.provider.modelId : cfg?.model ?? 'unknown';
      const toolsStr = cfg?.tools && cfg.tools.length > 0 ? cfg.tools.join(', ') : 'default';
      const returnFmt = edge.returnFormat ?? 'summary';
      // §5.3 #12 — **표시 = 집행.** 배지를 저장된 `delegationPolicy` 에서 뽑던 것을 strip 이 읽는
      //   것과 같은 해석 함수로 옮긴다. policy=auto + commandMode=tool-delegation 엣지가
      //   "판단 위임"으로 표시되면서 실제로는 도구가 걷히던 어긋남이 여기서 없어진다.
      const policy = resolveEffectiveDelegationPolicy(edge);
      const policyBadge = policy === 'strict' ? '**[Policy=STRICT — 의무 위임]**' : '**[Policy=AUTO — 판단 위임]**';
      // commandMode(kind='command' 한정) 안내 — mode-delegation 이면 도구를 갖고 있어도 이 작업은 반드시 위임해야 함을 명시한다.
      const cmdMode = resolveEdgeCommandMode(edge);
      // 박탈이 안전선에 걸려 취소됐으면 "박탈됨"이라고 말하지 않는다 — 있지도 않은 제약을 믿고
      //   모델이 제 도구를 안 쓰게 된다(그 상태가 곧 "계획만 말하고 끝나는 턴"이다).
      const stripApplied = stripDecision.applied && stripDecision.strippingEdgeIds.includes(edge.id);
      const cmdModeBadge = cmdMode === 'tool-delegation'
        ? (stripApplied
          ? '**[Mode=TOOL-DELEGATION — 부모에서 도구 박탈됨, dispatch 만 가능]**'
          : '**[Mode=TOOL-DELEGATION — 위임 의무는 유지, 단 이번 턴 도구 박탈은 미적용(박탈하면 부모에게 남는 도구가 없어짐)]**')
        : cmdMode === 'mode-delegation'
          ? '**[Mode=MODE-DELEGATION — 도구는 공유되지만 이 작업은 반드시 위임할 것]**'
          : cmdMode === 'shared'
            ? '**[Mode=SHARED — 자체 처리 또는 위임 자유]**'
            : '';
      const artifact = graphManager.getBundleArtifact(edge.id);
      const waitNote = artifact
        ? '결과를 기다려 반환받습니다 (동기).'
        : '즉시 dispatched 로만 반환되고 결과는 따로 전달되지 않습니다 (비동기).';
      lines.push(`- **→ ${targetLabel}** ${policyBadge}${cmdModeBadge ? ' ' + cmdModeBadge : ''} (model: ${modelStr}, tools: ${toolsStr})`);
      lines.push(`  - 용도: ${edge.command || '(미기재)'}`);
      lines.push(`  - returnFormat: ${returnFmt} — ${waitNote}`);
      // messageSchema 가 있으면 발신 본문(instruction) 양식을 강제한다. messageFormat='free' 거나 빈 값이면 생략.
      if (edge.messageFormat === 'schema' && edge.messageSchema && edge.messageSchema.trim().length > 0) {
        lines.push(`  - **메시지 스키마 (필수)**: 이 엣지로 보낼 때 \`instruction\` 본문은 아래 양식을 따르세요:`);
        lines.push('    ```');
        for (const sline of edge.messageSchema.split('\n')) lines.push(`    ${sline}`);
        lines.push('    ```');
      }
      lines.push(`  - edgeId: \`${edge.id}\``);
    }
    return lines.join('\n');
  }

  /**
   * 박탈 모드 outbound 엣지 기반 tools strip 결정. 후보 = 박탈 모드 엣지 타겟들의 agentConfig.tools 합집합(매 턴 재계산 — 엣지 삭제·모드 전환은 다음 턴에 반영).
   *  박탈 모드가 아닌 엣지는 도구를 바꾸지 않는다(프롬프트 권고만). 양끝 도구가 빈 엣지는 `isTaskEdgeViable` 로 skip.
   *  박탈 여부는 `commandMode` 이고 해석은 `resolveEdgeCommandMode` 한 곳에만 있다(프롬프트 배지도 같은 함수).
   *  §5.3 #12 — 안전선 둘은 `computeDelegationStrip` 안에 있다: ① 위임 수단(Bash) 불가침 ② 소스 도구가 전멸하면 박탈 통째 취소.
   *  없으면 타겟이 기본값(48종)일 때 소스가 `--tools ""`(도구 0개)로 스폰된다(Codex 소스는 `restrictedTools` 로 shell·web 까지 꺼진다).
   */
  function computeDelegationStripDecision(agentId: string): DelegationStripDecision {
    const sourceCfg = graphManager.getAgentConfig(agentId);
    const sourceViable = hasUsableTools(sourceCfg);
    return computeDelegationStrip({
      edges: graphManager.getOutboundTaskEdges(agentId),
      // 설정 미저장이면 스폰도 DEFAULT_AGENT_CONFIG 로 간다 — 전멸 판정도 같은 목록을 봐야 한다.
      sourceTools: sourceCfg?.tools ?? DEFAULT_AGENT_CONFIG.tools,
      targetToolsOf: (id) => graphManager.getAgentConfig(id)?.tools,
      isEdgeViable: (e) => sourceViable && isEdgeTargetViable(e.targetAgentId),
    });
  }

  /*
   * §5.10 — 기억 카드 브리핑·세션 리플렉션은 없다(기억·브레인 축 폐기).
   * 세션 끝마다 `claude -p` 자식을 띄우는 리플렉션을 되살리지 마라 — 끈 사람에게도 토큰이 샌다.
   * 되풀이한 절차를 굳히는 일은 `autoGoalService` 가 한다(LLM 을 부르지 않는다).
   */

  /** §5.26 (K-a) ⓐ — 엔진이 받은 덧말을 지시 원문으로 적는다. 위치는 받은 순간 대화록 크기. */
  function recordFollowUpToLedger(sessionId: string, subAgentId: string | null, message: { id: string; text: string; deliveredAt: number }): void {
    if (!subAgentId) return;
    const agent = graphManager.getAgentBySession(sessionId);
    const sub = subAgentManager.getSub(subAgentId);
    if (!agent || !sub) return;
    const cwd = graphManager.getAgentCwd(sessionId);
    const offset = cwd && sub.sessionId ? ledgerFileSize(getSessionJsonlPath(cwd, sub.sessionId)) : null;
    recordLedgerDirective((input) => graphManager.recordLedgerEntry(input), {
      projectName: graphManager.getAgentProjectName(agent.id),
      lineageId: resolveLedgerLineage(sub, sub.sessionId ?? ''),
      id: `fu:${message.id}`,
      text: message.text,
      origin: {
        ...(sub.sessionId ? { sessionId: sub.sessionId } : {}),
        ...(offset !== null ? { offset } : {}),
        at: message.deliveredAt,
        via: 'queue',
      },
      agentId: agent.id,
      subAgentId,
    }, (m, e) => logger.warn(m, e as Error));
  }

  /** Explicit live input uses the active engine's acknowledgement protocol. */
  function deliverLiveFollowUp(cmd: QueuedCommand, sessionId: string): boolean {
    // Drain only untouched live inputs. Rejected or uncertain deliveries require a user choice.
    const drainNext = (): void => {
      for (const next of [...(commandQueues.get(sessionId) ?? [])]) {
        if (next.subAgentId !== cmd.subAgentId || next.status !== 'queued'
          || next.dispatchMode !== 'steer' || next.liveDelivery) continue;
        // A synchronous rejection settles this input immediately; continue to the next.
        if (deliverLiveFollowUp(next, sessionId)) break;
      }
    };
    return trySendLiveFollowUp(cmd, {
      getQueue: () => commandQueues.get(sessionId),
      canSend: (id) => isCodexAppServerTurnRunning(id) || subAgentManager.canSendLiveFollowUp(id),
      send: (id, input, onReceived) => isCodexAppServerTurnRunning(id)
        ? steerCodexAppServerTurn(id, { text: input.text, images: input.attachments })
        : subAgentManager.sendLiveFollowUp(id, input, onReceived),
      onChange: () => {
        graphManager.invalidateCommandSnapshot(sessionId);
        scheduleCheckpoint();
        broadcastSnapshot();
      },
      // §5.5 #17-18 ⑫ (d) — Claude queued it; later inputs need not wait for its step boundary.
      onReceived: drainNext,
      onSettled: () => {
        drainNext();
        processNextCommand(sessionId);
      },
      onDelivered: (message) => { if (!cmd.agentIngress) recordFollowUpToLedger(sessionId, cmd.subAgentId, message); },
    });
  }

  /**
   * §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영]을 클로드 대화록과 대조해, 엔진이 받아 간 기록이 나오면 바탕 턴의 전달됨 덧말로 옮긴다.
   * 증거가 없으면 그대로 둔다(다시 보내지 않는다). 5초 리컨사일 루프가 부른다(새 타이머 ❌). 코덱스는 대화록 모양이 달라 타지 않는다.
   */
  const lockedFollowUpWatch = new LiveFollowUpTranscriptWatch();
  function reconcileLockedLiveFollowUps(): void {
    const locked = new Set<string>();
    for (const [sessionId, queue] of commandQueues) {
      for (const cmd of queue) {
        if (!isLockedLiveFollowUpRecord(cmd) || !cmd.subAgentId) continue;
        locked.add(cmd.id);
        const sub = subAgentManager.getSub(cmd.subAgentId);
        if (!sub?.sessionId || engineForProvider(graphManager.getAgentConfig(sub.parentAgentId)?.provider) !== 'claude') continue;
        const transcript = resolveSessionTranscript(sub.sessionId);
        if (!transcript) continue;
        void lockedFollowUpWatch.check(cmd.id, transcript.file, transcript.bytes, liveFollowUpEvidenceTarget(cmd))
          .then((deliveredAt) => { if (deliveredAt !== null) settleLockedFollowUpFromEvidence(sessionId, cmd, deliveredAt); })
          .catch((err: unknown) => {
            logger.warn(`[follow-up] transcript check failed for ${cmd.id}: ${err instanceof Error ? err.message : String(err)}`);
          });
      }
    }
    lockedFollowUpWatch.retain(locked);
  }

  function settleLockedFollowUpFromEvidence(sessionId: string, cmd: QueuedCommand, deliveredAt: number): void {
    const queue = commandQueues.get(sessionId);
    if (!queue?.includes(cmd)) return;
    const base = findLiveFollowUpBase(cmd, [...queue, ...(completedCommandArchive.get(sessionId) ?? [])]);
    if (!base || !settleLockedLiveFollowUp(queue, cmd, base, deliveredAt)) return;
    lockedFollowUpWatch.forget(cmd.id);
    if (!cmd.agentIngress) recordFollowUpToLedger(sessionId, cmd.subAgentId, { id: cmd.id, text: cmd.text, deliveredAt });
    logger.info(`[follow-up] ${cmd.id} confirmed delivered by the engine transcript (turn ${base.id})`);
    graphManager.invalidateCommandSnapshot(sessionId);
    scheduleCheckpoint();
    broadcastSnapshot();
  }

  /**
   * Immediate interrupts the current turn and runs the selected input as a separate command.
   * Preserve the queue, prefer sealing/soft interruption, then fall back to stopping the child.
   * A true result means completion will pump the queue; the caller must not dispatch twice.
   */
  function interruptForImmediateCommand(cmd: QueuedCommand, sessionId: string): boolean {
    const subId = cmd.subAgentId;
    if (!subId) return false;
    // 한 턴을 실제로 처리 중일 때만 — 명령 사이에 idle 로 살아 있는 persistent 자식은 끊을 이유가 없다.
    const processing = subAgentManager.isSubProcessingCommand(subId);
    // §5.3 #9-1 (P)(b) — 도는 것이 조용한 압축이면 사용자에게 "도는 턴"은 그 진행을 물려받은 명령이다. 아래 세 갈래는 CLI 의 압축만 끊으므로,
    //   그 명령을 먼저 중지됨으로 봉합한다 — 안 하면 압축이 끝나자마자 그 명령이 맨 앞에서 나가 덧말이 뒤로 밀린다.
    if (processing) sealHeirCutByImmediate(cmd, sessionId);
    // stop may complete synchronously. Choose the requested input before completion
    // pumps the queue, retaining every other queued message for its later turn.
    const queue = commandQueues.get(sessionId);
    if (queue) prioritizeImmediateFollowUp(queue, cmd);
    if (!processing) return false;
    // 그 턴이 이미 답을 내고 백단 여운 때문에 봉인만 붙들려 있으면 끊을 턴이 없다 — 붙든 봉인을 지금 확정해 이 덧말을 다음 턴으로 보낸다.
    //   여기에 인터럽트를 쏘지 마라 — 3초 뒤 하드 킬로 떨어져 감시까지 죽고, 닫힌 창구에 덧말을 쓰다 `write after end` 로 세션이 멈춘다.
    if (subAgentManager.sealHeldTurnNow(subId)) {
      logger.info(`[follow-up] held turn sealed sub=${subId} cmd=${cmd.id} — dispatched without killing the child`);
      return true;
    }
    // 먼저 **소프트 인터럽트**를 시도한다 — 프로세스를 죽이지 않으므로 그 세션이 띄워 둔 백그라운드
    //   감시(`Monitor` · `Bash run_in_background`)가 살아남는다(§5.5 #17-9 ⑩ 의 동반 사망 방지).
    //   보내지 못했을 때만 종전 하드 킬로 내려간다.
    if (subAgentManager.softInterrupt(subId)) {
      logger.info(`[follow-up] soft interrupt sub=${subId} cmd=${cmd.id} (watches kept alive)`);
      return true;
    }
    const stopped = subAgentManager.stop(subId);
    logger.info(`[follow-up] immediate interrupt sub=${subId} cmd=${cmd.id} stopped=${stopped}`);
    return stopped;
  }

  /**
   * §5.3 #9-1 (P)(b) — [즉시] 덧말이 끊을 턴이 조용한 압축을 물려받은 명령이면, 큐에서 빼 `[Stopped by user]` 로 봉합해 대화에 남긴다. 봉합했으면 true.
   * 고르는 규칙은 화면·두 [중지]와 같은 `silentPreCompactHeirs` 를 타는 `heirCutByImmediate` 한 곳. 위임 장부는 "나가기 전 취소"로 내린다(CLI 에 닿은 적이 없다).
   * 지휘(오케스트라) 명령은 런 정산이 따로 있어(`DELETE /api/commands`) 봉합하지 않는다.
   */
  function sealHeirCutByImmediate(cmd: QueuedCommand, sessionId: string): boolean {
    const queue = commandQueues.get(sessionId);
    if (!queue) return false;
    const cut = heirCutByImmediate(queue, cmd);
    if (!cut || cut.heir.orchestraRunId) return false;
    const idx = queue.indexOf(cut.heir);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    settleDispatchCommand(cut.heir, { outcome: { status: 'cancelled', errorMessage: 'stopped by user before start' }, updateEdge: true, neverStarted: true });
    archiveCompletedCommands(sessionId, [sealStoppedHeir(cut.heir, cut.startedAt)]);
    logger.info(`[follow-up] immediate ${cmd.id} cut ${cut.heir.id} riding a silent compact — sealed as stopped (§5.3 #9-1 (P)(b))`);
    return true;
  }

  /**
   * §5.5 #17-28 — 이 세션 프롬프트에 실릴 조각 전부를 이름표와 함께 조립한다(부작용 없음).
   * `processNextCommand` 와 `GET /api/context-inventory` 가 같은 함수를 쓴다 — 두 벌로 가르면 화면 표와 실제 프롬프트가 어긋난다.
   * 켬/끔은 여기서 보지 않는다 — 목록은 존재하는 것 전부이고, 뺄 것은 호출부 게이트가 정한다.
   */
  function assembleContextParts(input: {
    agent: { id: string; label: string; customCreated?: boolean };
    cwd: string;
    agentConfig?: AgentConfig;
    subAgentId?: string;
    commandText: string;

  }): {
    parts: MeasuredPart[];
    projectRoot: string;
    /**
     * §5.5 #17-28 ⑧(c) — 목표 블록의 두 절반. 표(인벤토리)는 둘을 합쳐 한 줄로 재지만, 실제 발송은
     * 갈라진다 — 상태는 매 턴 프롬프트로, 규약은 스폰의 `--append-system-prompt` 로.
     */
    goalParts: { state: string; protocol: string };
    /**
     * §5.11 정독 게이트 — 안 변하는 규칙 한 벌. 목표 규약과 같은 자리(`--append-system-prompt`)로 나간다.
     * 정독 블록이 이 턴에 실릴 때만 비어 있지 않고, 주입원 창의 `plugin:spec-driven` 스위치를 따른다.
     */
    specSystemRules: string;
    /**
     * §5.5 #17-28 ⑧(c) — 안 변하는 규칙을 시스템 프롬프트로 가를 수 있는 세션인가(우리가 띄운 Claude 세션뿐).
     * 훅으로 붙은 세션은 그 통로가 없고, 코덱스·로컬 러너는 매 턴 컨텍스트를 새로 조립해 이력에 쌓이지 않는다.
     */
    rulesInSystem: boolean;
    /** §5.10 — 절차 주입의 두 절반(턴 메시지 · 시스템 프롬프트). 표는 합쳐 한 줄로 잰다. */
    autoGoalParts: AutoGoalTurnParts;

    /**
     * §5.26 (E) — 이번 턴 복원 브리핑이 실렸다면 그 마커. **여기서 못 박지 않는다** —
     * 이 함수는 주입원 표를 재는 데도 쓰이므로(부작용 없음이 계약) 창 한 번 여는 것으로
     * 브리핑이 소모되면 안 된다. 실제로 보낸 호출부가 `markCompactBriefed()` 로 못 박는다.
     */
    recoveryMarker?: { projectName: string; id: string };
    /** §5.26 (E) ① — 장부 조각을 실을 압축. 같은 이유로 보낸 뒤 `markLedgerBriefed()`(슬래시 턴은 머리말이 없어 제외). */
    ledgerMarker?: { projectName: string; id: string };
    /** §5.26 (G) `fresh` — 이 탭에 부활 브리핑 표식이 있다. 같은 이유로 여기서 지우지 않고 보낸 뒤 `clearFreshBrief()`. */
    freshBriefSubAgentId?: string;
    /** §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작의 두 절반(규칙 = 대화에 한 번 · 켠 판 한 줄 = 매 턴). 둘 다 턴 메시지, 표는 합쳐 한 줄로 잰다. */
    previewControlParts: { rule: string; presence: string };
  } {
    const { agent, cwd, agentConfig, subAgentId } = input;
    const parts: MeasuredPart[] = [];
    const projectRoot = graphManager.getProjectPathForAgent(agent.id) ?? cwd;
    const rulesInSystem = Boolean(agent.customCreated) && !agentConfig?.provider;
    // §5.26 (L) ③ — 되찾기 창구는 토큰 env 를 받는 우리 헤드리스 Claude 세션만(CMD·훅·코덱스·로컬 ❌). 안내 한 줄은 장부 주입원을 끄면 함께 빠진다.
    const recallAvailable = rulesInSystem && Boolean(subAgentId) && agentConfig?.executionMode !== 'interactive-terminal';
    const recallLine = recallAvailable && isContextSourceOn(
      graphManager.getContextOverrides(),
      { projectKey: graphManager.getAgentProjectName(agent.id), agentId: agent.id, subAgentId: subAgentId ?? null },
      CONTEXT_SOURCE_IDS.sessionLedger,
    ) ? buildSessionRecallLine() : undefined;

    parts.push({
      id: CONTEXT_SOURCE_IDS.skillsPrefix,
      text: (agentConfig?.skills && agentConfig.skills.length > 0)
        ? agentConfig.skills.map((s) => `/${s}`).join('\n') + '\n\n'
        : '',
      detail: (agentConfig?.skills ?? []).join(', '),
    });
    parts.push({
      id: CONTEXT_SOURCE_IDS.agentRules,
      text: agentConfig?.rules?.trim() ? `\n\n# Agent Rules\n${agentConfig.rules.trim()}` : '',
    });
    // §4 (CLI 사양 추종) — 에이전트 자율 압축 창구. 켠 에이전트에게만 실리므로 끄면 바이트 0.
    //   `subAgentId` 가 없는 경로(첫 스폰 전 등)에서는 신고할 대상이 없으니 안내도 넣지 않는다
    //   — 부를 수 없는 창구를 알려 주는 것은 없는 손잡이를 그리는 것과 같다.
    //   세션 내내 같은 글이라 `rulesInSystem` 세션에서는 호출부가 시스템 프롬프트로 보낸다.
    if (agentConfig?.provider?.kind !== 'codex-cli') parts.push({
      id: CONTEXT_SOURCE_IDS.compactSelf,
      text: (agentConfig?.agentCanCompact === true && subAgentId)
        ? buildAgentSelfCompactRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM))
        : '',
    });
    // §5.5 #17-27 ⑮ (i) ⑥ — 웹 페이지 판 조작. 토큰 env 를 받는 우리 Claude 세션에만(훅·Codex ❌), 그리고 사용자가 [AI 조작] 을 켠 판이
    //   있을 때만 — 없으면 0바이트. 규칙은 시스템 프롬프트가 아니라 턴 메시지로 간다(켜고 끌 때마다 시스템 프롬프트가 바뀌면 캐시 접두가 깨진다).
    //   대화에 이미 실었는지는 호출부가 `previewRuleSent` 로 정한다(여기는 부작용 없음).
    const previewTargets = rulesInSystem && subAgentId
      ? previewControlBroker.targets(projectRoot, HOST_PLATFORM).filter((t) => t.allowed)
      : [];
    const previewControlParts = {
      rule: previewTargets.length > 0 && subAgentId ? buildPreviewControlRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM)) : '',
      presence: buildPreviewPresenceTurnLine(previewTargets),
    };
    parts.push({ id: CONTEXT_SOURCE_IDS.previewControl, text: previewControlParts.rule + previewControlParts.presence });
    // §5.26 (E) 3단계 — 압축 뒤 **딱 한 턴만** 실리는 복원 브리핑. 평소에는 빈 줄(0자)이다.
    //   마커는 Claude 세션 id 로 서 있으므로 우리 탭 id 가 아니라 그 세션 id 로 되짚는다.
    let recoveryBlock = '';
    let recoveryMarker: { projectName: string; id: string } | undefined;
    let ledgerMarker: { projectName: string; id: string } | undefined;
    let freshBriefSubAgentId: string | undefined;
    {
      const sub = subAgentId ? subAgentManager.getSub(subAgentId) : undefined;
      const claudeSid = sub?.sessionId;
      const marker = claudeSid ? graphManager.peekCompactBriefing(claudeSid) : undefined;
      if (marker?.outcome && hasNotCarried(marker.outcome.notCarried)) {
        recoveryBlock = buildRecoveryBlock(marker.outcome.notCarried);
        if (recoveryBlock) recoveryMarker = { projectName: marker.projectName, id: marker.id };
      }
      // §5.26 (E) ① 장부 조각 — 결과(요약 대조)를 기다리지 않는다. 같은 줄로 나가 끄면 함께 빠진다.
      //   빈 장부여도 마커는 돌려준다 — 첫 턴 뒤 못 박지 않으면 나중에 기록된 줄이 낡은 압축에 실린다.
      const ledgerAt = claudeSid && sub ? graphManager.peekLedgerBriefing(claudeSid) : undefined;
      if (ledgerAt && sub && claudeSid) {
        ledgerMarker = { projectName: ledgerAt.projectName, id: ledgerAt.id };
        const ledger = graphManager.buildSessionLedgerBlock(ledgerAt.projectName, resolveLedgerLineage(sub, claudeSid), {
          agentId: agent.id, subAgentId: sub.id, ...(recallLine ? { recallLine } : {}),
        });
        recoveryBlock = ledger + recoveryBlock;
      }
      // §5.26 (G) `fresh` 부활 — 새 대화의 첫 턴에 끊긴 세션의 금고 브리핑 전량. 같은 주입원 줄(`compact-recovery`)로 나가 끄면 함께 빠진다.
      if (sub?.freshBriefFrom) {
        freshBriefSubAgentId = sub.id;
        if (!claudeSid && !recoveryBlock) {
          const src = graphManager.freshResurrectSource(sub.freshBriefFrom);
          if (src) recoveryBlock = buildFreshResurrectBlock(src);
        }
      }
      // §5.26 (P) ② 교대한 새 세션의 첫 턴 — 마지막 압축 요약 원문·장부·요약 뒤 지시·옛 대화록 위치. 같은 주입원 줄이라 끄면 함께 빠진다.
      //   UUID 가 정해지면(`noteSessionAssigned`) `rolloverFrom` 이 걷혀 다음 턴부터 실리지 않는다.
      if (sub?.rolloverFrom && !claudeSid) {
        const src = graphManager.rolloverSource({
          from: sub.rolloverFrom,
          lineage: sub.sessionLineage ?? [],
          lineageId: resolveLedgerLineage(sub, sub.rolloverFrom.sessionId),
          agentId: agent.id,
          subAgentId: sub.id,
          commandText: input.commandText,
          ...(recallLine ? { recallLine } : {}),
        });
        if (src) recoveryBlock = buildRolloverBlock(src);
      }
    }
    parts.push({ id: CONTEXT_SOURCE_IDS.compactRecovery, text: recoveryBlock });
    // §5.26 (K-b) — 결정·금지를 장부에 남기는 규칙. 세션 내내 같은 글이라 시스템 프롬프트로만 간다(호출부가 `rulesInSystem` 일 때 싣는다).
    if (agentConfig?.provider?.kind !== 'codex-cli') parts.push({
      id: CONTEXT_SOURCE_IDS.sessionLedger,
      text: rulesInSystem && subAgentId
        ? buildSessionLedgerRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM), { recall: recallAvailable })
        : '',
    });
    parts.push({ id: CONTEXT_SOURCE_IDS.edges, text: buildOutboundEdgesRulesSection(agent.id) });
    parts.push({
      id: CONTEXT_SOURCE_IDS.feedback,
      text: buildAgentFeedbackBlock(graphManager.getAgentFeedbacksForAgent(agent.id)),
    });

    // §5.11 — 켠 집행 플러그인은 **한 장씩** 선다(개별로 끌 수 있어야 하므로) + 그 위에 전체 스위치 하나.
    const pluginBlocks = buildPluginPromptSectionParts({
      projectPath: projectRoot,
      cwd,
      agentId: agent.id,
      agentLabel: agent.label,
      customCreated: Boolean(agent.customCreated),
      // §5.11 정독 게이트 — 원장 키. 있으면 호스트가 이 세션의 읽기 영수증을 컨텍스트에 채운다.
      ...(subAgentId ? { subAgentId } : {}),
      // §5.11 — 우리가 띄운 세션은 규칙 줄을 시스템 프롬프트에 따로 싣는다(아래 `specSystemRules`). 매 턴 블록은
      //   목록·강도만. 훅 세션은 시스템 프롬프트가 없어 종전대로 규칙까지 함께 실린다.
      ...(agent.customCreated ? { promptRulesInSystem: true } : {}),
    });
    // 정독 블록이 실릴 때만 규칙도 나간다 — 블록이 비면(꺼짐·기획 없음) 규칙만 홀로 서는 일이 없다.
    const specSystemRules = agent.customCreated && pluginBlocks.some((p) => p.id === SPEC_DRIVEN_ID && p.block.trim() !== '')
      ? buildSpecSystemRules()
      : '';
    parts.push({
      id: CONTEXT_SOURCE_IDS.plugins,
      text: '',
      defaultEnabled: pluginBlocks.length > 0,
      detail: String(pluginBlocks.length),
    });
    for (const p of pluginBlocks) {
      parts.push({ id: `${CONTEXT_PLUGIN_ID_PREFIX}${p.id}`, text: p.block, title: p.id });
    }

    // 아래는 커스텀/스폰 에이전트에만 실리는 것들(§4 하이브리드 경계) — 훅 에이전트는 빈 줄로 선다.
    const ruleArgs = {
      shell: agentRuleShell(agentConfig?.provider?.kind === 'codex-cli' ? 'codex' : 'claude', HOST_PLATFORM),
      serverBase: `http://127.0.0.1:${hookListenerPort ?? port}`,
      serverToken: hookListenerToken ?? '',
      agentId: agent.id,
      ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
      ...(subAgentId ? { subAgentId } : {}),
    };
    const custom = Boolean(agent.customCreated);
    parts.push({ id: CONTEXT_SOURCE_IDS.intentFirst, text: custom ? buildAgentIntentFirstRules(graphManager.isSessionGoalEnabled(agent.id, subAgentId)) : '' });
    // Failed guide creation retains the complete inline protocol.
    const guideDir = custom ? ensureAgentCardGuides(ruleArgs.shell) : undefined;
    const cardDocPath = custom && !guideDir ? ensureCardRulesDoc() : undefined;
    const cardParts = custom ? buildAgentCardPromptParts({ ...ruleArgs, guideDir, docPath: cardDocPath }) : null;
    parts.push({ id: CONTEXT_SOURCE_IDS.cardCommon, text: cardParts?.common ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardReport, text: cardParts?.report ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardQuestion, text: cardParts?.question ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardReview, text: cardParts?.review ?? '' });

    // 세션 목표 — 그 탭에 active 목표가 있을 때만 실린다(없으면 빈 줄 = "해당 없음").
    let goalText = '';
    const goalParts = { state: '', protocol: '' };
    if (custom && subAgentId) {
      const goal = graphManager.getSessionGoal(subAgentId);
      if (goal && goal.status === 'active' && goal.text.trim()) {
        const goalArgs = {
          ...ruleArgs,
          subAgentId,
          goalText: goal.text.trim(),
          percent: goal.percent,
          ...(goal.steps.length > 0
            ? {
              // §5.5 #17-17 ⑪(d)(i) — `authoredBy`·`kind` 를 떨어뜨리지 않는다 — 빠지면 ⑪(d) 의 `[사용자 추가]`(지울 수 없는 단계) 표시가 주입 블록에 안 뜬다.
              //   `kind` 는 무대가 읽는 축이라 자기가 붙였던 종류를 봐야 같은 키를 이어 쓴다.
              steps: goal.steps.map((s, i) => ({
                text: s.text,
                status: s.status,
                ...(s.authoredBy ? { authoredBy: s.authoredBy } : {}),
                ...(s.kind ? { kind: s.kind } : {}),
                // ⑰(b) — 행 표식도 떨어뜨리지 않는다(첫 단계의 표식은 뜻이 없다).
                ...(i > 0 && s.parallel ? { parallel: true } : {}),
              })),
            }
            : {}),
          authoredBy: goal.authoredBy,
          ...(goal.note ? { note: goal.note } : {}),
          revision: goal.revision,
          // ⑪(i) — 있는 종류를 먼저 쓰게 한다(없으면 매번 새 키를 지어내 카드가 흩어진다).
          kinds: graphManager.getVisualKindKeysForSession(subAgentId),
        };
        goalParts.state = buildSessionGoalState(goalArgs);
        goalParts.protocol = buildSessionGoalProtocol(goalArgs);
        goalText = goalParts.state + goalParts.protocol;
      }
    }
    parts.push({ id: CONTEXT_SOURCE_IDS.goal, text: goalText });

    /*
     * §5.10 — 자동 목표: 이 프로젝트에서 되풀이해 온 절차 목록(이름과 한 줄 설명뿐). 꺼져 있으면 두 절반 다 비어 한 글자도 안 실린다.
     * 켬 판정은 shared 순수 함수 `resolveAutoGoalEnabled` 하나가 갖는다 — 화면과 집행이 같은 답을 봐야 한다.
     * 같은 목록을 이번 턴에 또 실을지는 여기서 정하지 않는다(부작용 없음) — 호출부가 `autoGoalSentLists` 로 정한다.
     */
    // 같은 프로젝트 뿌리를 본다 — 절차는 프로젝트의 것이고, 뿌리가 갈리면 옆 프로젝트의 절차가 실린다.
    const autoGoalRoot = projectRoot;
    let autoGoalParts = EMPTY_AUTO_GOAL_TURN_PARTS;
    if (autoGoalRoot) {
      try {
        autoGoalParts = buildAutoGoalTurnParts({
          root: autoGoalRoot,
          settings: graphManager.getAutoGoalSettings(autoGoalRoot),
          agentId: agent.id,
          sessionId: subAgentId ?? graphManager.findSessionByAgentId(agent.id),
          task: input.commandText,
          ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
          rulesInSystem,
        });
        // 목록이 빈 턴에도 규약은 시스템 프롬프트에 서 있다 — 줄을 세워 둬야 표에서 끌 수 있다.
        if (autoGoalParts.turn || autoGoalParts.system) parts.push({
          id: CONTEXT_SOURCE_IDS.autoGoalSkills,
          text: autoGoalParts.turn + autoGoalParts.system,
          defaultEnabled: true,
        });
      } catch (e) {
        // 절차 목록을 못 실었다고 명령이 멈추면 안 된다 — 다음 턴이 다시 시도한다.
        logger.warn('[auto-goal] prompt block failed', e as Error);
      }
    }

    // §5.11 — 훅으로 붙은 외부 세션의 주입 통로. 글자 수로 재는 블록이 아니라 경로 스위치라 0자여도 켜져 있는 것이 맞다(내용은 위 플러그인 줄들).
    //   우리가 띄운 세션(custom)에는 해당이 없으므로 줄 자체를 세우지 않는다.
    if (!custom) {
      parts.push({ id: CONTEXT_SOURCE_IDS.hookEnforcement, text: '', defaultEnabled: true });
    }

    return {
      parts, projectRoot, goalParts, specSystemRules, rulesInSystem, autoGoalParts, previewControlParts,
      ...(recoveryMarker ? { recoveryMarker } : {}),
      ...(ledgerMarker ? { ledgerMarker } : {}),
      ...(freshBriefSubAgentId ? { freshBriefSubAgentId } : {}),
    };
  }

  /** 큐에서 dispatch 가능한 명령을 전부 실행.
   *  동일 subAgentId는 직렬(한 세션당 한 명령), 서로 다른 subAgentId끼리는 병렬로 시작.
   *  null subAgentId는 하나의 슬롯으로 묶어 기존 직렬 동작 유지. */
  // §5.3 #9-1 토큰 절약 런타임(N 동시 가동 상한 · O 스폰 시차).
  // 둘 다 명령을 버리지 않고 미루기만 한다 — 거절된 명령은 `queued` 로 남아 슬롯이 비거나(N) 시차가 지나면(O) 같은 큐에서 나간다.

  /**
   * (O) 마지막 **첫 스폰** 시각. 세션이 아니라 **앱 단위**다 — 접두 캐시는 세션이 아니라 계정이
   * 공유하므로, 시차를 둬야 하는 상대는 "다른 세션의 첫 스폰"이다.
   */
  let lastFreshSpawnAt = 0;
  /** (O) 시차로 미뤄 둔 세션의 재시도 타이머. **세션당 하나** — 여러 개가 걸리면 같은 명령이 여러 번 나간다. */
  const staggerTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** §5.10 — sub 별 "마지막으로 실어 보낸 절차 목록"의 지문. 같은 목록은 대화에 한 번만 둔다(압축·비우기 뒤에는 다시 싣는다). */
  const autoGoalSentLists = new AutoGoalSentLists();
  /** §5.5 #17-27 ⑮ (i) ⑥ — 판 조작 규칙을 그 대화에 이미 실었는가(같은 지문 장치 · 압축·비우기에서 함께 잊는다). */
  const previewRuleSent = new AutoGoalSentLists();

  /** (N) 지금 턴을 처리 중인 세션 수. 사람이 치는 CMD(PTY) 세션은 세지 않는다 — 세면 터미널 하나 열어 둔 것만으로 에이전트가 굶는다(§2.4 `cmdDrivenSubs` 제외와 같은 판단). */
  function countRunningTurns(): number {
    const running = new Set<string>();
    for (const [sid, queue] of commandQueues) {
      for (const c of queue) {
        if (c.status !== 'executing') continue;
        if (c.subAgentId) {
          const sub = subAgentManager.getSub(c.subAgentId);
          const cfg = sub ? graphManager.getAgentConfig(sub.parentAgentId) : undefined;
          if (cfg?.executionMode === 'interactive-terminal') continue;
          running.add(c.subAgentId);
        } else {
          running.add(`session:${sid}`);
        }
      }
    }
    return running.size;
  }

  /** (O) 이 명령이 **새 세션을 띄우는가** — `--resume` 턴은 이미 자기 캐시가 있어 시차 대상이 아니다. */
  function isFreshSpawn(cmd: QueuedCommand): boolean {
    if (!cmd.subAgentId) return true;
    const sub = subAgentManager.getSub(cmd.subAgentId);
    return !sub?.sessionId;
  }

  /** (O) 시차가 지난 뒤 그 세션을 다시 두드린다. 이미 예약돼 있으면 겹쳐 걸지 않는다. */
  function scheduleStaggerRetry(sessionId: string, waitMs: number): void {
    if (staggerTimers.has(sessionId)) return;
    const timer = setTimeout(() => {
      staggerTimers.delete(sessionId);
      processNextCommand(sessionId);
    }, Math.max(1, Math.min(waitMs, TOKEN_SAVER_LIMITS.spawnStaggerMs.max)));
    timer.unref?.();
    staggerTimers.set(sessionId, timer);
  }

  /**
   * (N·O) 이 명령을 지금 내보내도 되는가.
   *
   * **켠 축이 없으면 판정 자체를 건너뛴다** — 이 기능을 안 쓰는 사용자에게는 함수 호출 하나
   * 외에 아무 일도 일어나지 않는다(§5.3 #9-1 무변경 근거).
   */
  function tokenSaverAdmits(cmd: QueuedCommand, sessionId: string): boolean {
    const saver = appStateGetTokenSaver();
    if (saver.maxConcurrentAgents > 0 && countRunningTurns() >= saver.maxConcurrentAgents) {
      // §5.3 #10-6 (A) — 표시 전용 표식(오케스트라 사슬의 "동시 가동 상한 대기"). 판정에는 쓰지 않는다.
      cmd.waitedOnConcurrency = true;
      return false; // 슬롯 없음 — 턴이 끝날 때 `pumpTokenSaverQueues` 가 깨운다.
    }
    if (saver.spawnStaggerMs > 0 && isFreshSpawn(cmd)) {
      const wait = lastFreshSpawnAt + saver.spawnStaggerMs - Date.now();
      if (wait > 0) { scheduleStaggerRetry(sessionId, wait); return false; }
    }
    return true;
  }

  /**
   * (N) 슬롯이 비었다 — 상한에 걸려 기다리던 세션을 깨운다. 턴이 끝나는 자리에서만 부른다(새 주기 타이머 ❌, §2.4).
   * 슬롯이 다시 차면 즉시 멈춘다 — 한 바퀴에 상한을 넘겨 내보내면 상한이 무의미해진다.
   */
  function pumpTokenSaverQueues(): void {
    const saver = appStateGetTokenSaver();
    if (saver.maxConcurrentAgents <= 0) return;
    for (const [sid, queue] of [...commandQueues]) {
      if (countRunningTurns() >= saver.maxConcurrentAgents) break;
      if (!queue.some(isPendingQueuedCommand)) continue;
      processNextCommand(sid);
    }
  }

  /*
   * §5.3 #10-4 — 오케스트라 **지휘 턴의 덮어쓴 설정**. 키는 그 턴의 subAgentId(권한 훅이 보내는 값).
   *   권한 창구 두 곳(`/api/permission-check`·`/api/codex-tool-check`)은 원래 저장된 설정을 읽는데, 지휘 턴은
   *   도구·권한·모델을 **그 턴에만** 바꾼다. 이 표가 없으면 창구가 저장된 권한으로 다시 판정해 지휘자의
   *   curl 이 승인 카드에 걸려 멈추거나, Codex 지휘자의 편집 막기가 풀린다. 턴이 끝나면(`setOnComplete`)
   *   또는 명령을 지우면(DELETE) 그 명령의 항목을 내린다.
   */
  const orchestraTurnConfigs = new Map<string, { agentId: string; commandId: string; config: AgentConfig }>();

  /** 권한 창구가 볼 설정 — 그 세션이 지휘 턴 중이면 덮어쓴 설정, 아니면 저장된 설정. */
  /*
   * §5.3 #10-5 — 설정 덜어내기가 **이 턴에만** 깎은 사본. 키는 그 턴의 subAgentId.
   *   지휘 사본(위) 위에 얹히므로 권한 창구는 실제로 스폰된 설정과 같은 것을 본다.
   *   턴이 끝나거나 명령을 지우면 오케스트라 사본과 **같은 자리**에서 함께 내린다.
   */
  const configTrimTurnConfigs = new Map<string, { agentId: string; commandId: string; config: AgentConfig }>();

  function agentConfigForTurn(agentId: string, subAgentId: unknown): AgentConfig | undefined {
    const trimmed = typeof subAgentId === 'string' ? configTrimTurnConfigs.get(subAgentId) : undefined;
    if (trimmed && trimmed.agentId === agentId) return trimmed.config;
    const overlay = typeof subAgentId === 'string' ? orchestraTurnConfigs.get(subAgentId) : undefined;
    if (overlay && overlay.agentId === agentId) return overlay.config;
    return graphManager.getAgentConfig(agentId);
  }

  /** 설치·로그인 probe 캐시를 UI와 같은 준비 판정에 넘긴다. */
  function currentOrchestraReadiness() {
    return {
      claudeSetup: graphManager.getClaudeSetup(),
      claudeAuth: graphManager.getClaudeAuth(),
      codexSetup: graphManager.getCodexSetup(),
      codexAuth: graphManager.getCodexAuth(),
    };
  }

  /**
   * 준비 판정이 "모름"이면 그 엔진만 그 자리에서 한 번 다시 묻는다 — 탐침 한 번 실패(CLI 잠깐 못 찾음·타임아웃)로 캐시가 모름이 되면
   * 다음 폴링(10분)까지 편성·계획 신고가 막혀 런이 보고 없이 닫힌다.
   */
  async function reprobeOrchestraEngine(engine: OrchestraCliEngine): Promise<void> {
    const before = currentOrchestraReadiness();
    const setup = engine === 'codex' ? before.codexSetup : before.claudeSetup;
    // 설치 판정이 비어 있을 때만 CLI 재스캔까지 간다(평소엔 로그인 재조회 한 번이면 충분).
    if (!setup || setup.phase === 'unknown') {
      await (engine === 'codex' ? codexSetupService : claudeSetupService).refresh().catch(() => {});
    }
    await (engine === 'codex' ? refreshCodexAuth() : refreshClaudeAuth()).catch(() => {});
  }

  /** 오케스트라 판정 실패와 필요한 준비 단계를 REST로 돌려준다. */
  function respondOrchestraCheck(res: express.Response, check: Extract<OrchestraCheck, { ok: false }>): void {
    res.status(check.status).json({
      ok: false,
      error: check.error,
      ...(check.ids ? { ids: check.ids } : {}),
      ...(check.preparation ? { preparation: check.preparation } : {}),
      ...(check.limit !== undefined ? { limit: check.limit, current: check.current } : {}),
    });
  }

  /**
   * §5.3 #10-4 — 이 명령이 **지휘 턴**이면 그 턴의 설정·규칙을 만든다. 아니면 null(= 이 기능이 없던 때와 똑같다).
   * 런이 `conducting` 이고 그 런의 지휘 명령일 때만이다 — 킥오프(멤버 쪽)·엣지 명령은 지휘 턴이 아니다.
   * 규칙에는 이 지휘자가 이전 런들에서 쓴 멤버 중 **아직 캔버스에 있는 것**과 그들 사이의 엣지를 싣는다.
   */
  function prepareConductorTurn(
    agent: BubbleData,
    cmd: QueuedCommand,
    base: AgentConfig,
    stripped: ReadonlySet<string>,
  ): { config: AgentConfig; rules: string } | null {
    if (!cmd.orchestraRunId) return null;
    const run = graphManager.findOrchestraRun(cmd.orchestraRunId);
    if (!run || run.commandId !== cmd.id || run.agentId !== agent.id || run.phase !== 'conducting') return null;
    const ruleArgs = conductorRuleArgs(agent, run, cmd.subAgentId ?? '', base);
    if (!ruleArgs) return null;
    // §5.3 #10-6 (F) — 나눠 싣기를 켰으면 판단 조각만. 절차·분석은 편성 뒤 GET `/rules` 가 같은 함수로 지은 글자를 돌려준다.
    const rules = ruleArgs.settings?.splitRules === true
      ? buildOrchestraConductorRulesSplit(ruleArgs)
      : buildOrchestraConductorRules(ruleArgs);
    return { config: buildConductorTurnConfig(base, ruleArgs.settings, ruleArgs.conductorEngine, stripped), rules };
  }

  /**
   * 지휘 규칙 인자 — 지휘 턴과 조각 읽기(GET `/rules`)가 **같은 함수**로 짓는다(둘이 다르면 나눠 실은 글자가 전문과 어긋난다).
   * 규칙에는 이 지휘자가 이전 런들에서 쓴 멤버 중 아직 캔버스에 있는 것과 그들 사이의 엣지를 싣는다. 지휘할 수 없는 엔진이면 null.
   */
  function conductorRuleArgs(agent: BubbleData, run: OrchestraRun, conductorSubAgentId: string, base: AgentConfig): OrchestraConductorRulesArgs | null {
    // 엔진은 **지금 설정**을 따른다(가로챈 뒤 사용자가 엔진을 바꿨을 수 있다). 로컬로 바뀌었으면 지휘하지 않는다.
    const engine = orchestraEngineOf(base);
    if (!engine) return null;
    const settings = graphManager.getOrchestraSettings(run.projectPath);
    const readyEngines = orchestraReadyEngines(currentOrchestraReadiness());
    const agents = graphManager.getSnapshot().agents;
    /*
     * 재사용 후보는 프로젝트 전체다 — ④ 계획 신고의 재사용 검사(`reused-agent-not-in-project`, 아래 plan 엔드포인트와 같은 술어)가 프로젝트 소속만 보므로,
     *   내 이전 런 멤버만 실으면 서버가 받아 줄 후보를 감춰 같은 검수자를 또 만들고 멤버 상한만 축낸다.
     *   순서는 내 것이 앞이고 표에는 `own` 으로 갈라 적는다.
     */
    const ownMemberIds = collectOrchestraMemberIds(graphManager.getOrchestraRuns(run.projectPath), agent.id);
    const ownMemberSet = new Set(ownMemberIds);
    const reuseCandidateIds = [
      ...ownMemberIds,
      ...agents
        .filter((a) => a.customCreated && a.id !== agent.id && !ownMemberSet.has(a.id)
          && samePath(graphManager.getOrchestraRootForAgent(a.id) ?? '', run.projectPath))
        .map((a) => a.id),
    ];
    const existingMembers: OrchestraMemberRef[] = [];
    for (const id of reuseCandidateIds) {
      const node = agents.find((a) => a.id === id);
      if (!node?.customCreated) continue; // 지워진 멤버는 싣지 않는다 — 없는 path 로 킥오프하게 된다.
      const cfg = graphManager.getAgentConfig(id);
      const memberEngine = orchestraEngineOf(cfg);
      if (!memberEngine || !readyEngines.includes(memberEngine)
        || !orchestraMemberProviderAllowed(settings, cfg?.provider?.kind, engine)) continue;
      const model = memberEngine === 'codex' ? cfg?.provider?.modelId : memberEngine === 'claude' ? cfg?.model : undefined;
      existingMembers.push({
        id,
        label: node.label,
        path: node.path,
        engine: memberEngine ?? 'local',
        ...(model ? { model } : {}),
        ...(ownMemberSet.has(id) ? { own: true } : {}),
      });
    }
    const memberSet = new Set([agent.id, ...existingMembers.map((m) => m.id)]);
    const existingEdges: OrchestraEdgeRef[] = Object.values(graphManager.getTaskEdgesSnapshot())
      .filter((e) => memberSet.has(e.sourceAgentId) && memberSet.has(e.targetAgentId))
      .map((e) => ({
        id: e.id,
        sourceAgentId: e.sourceAgentId,
        targetAgentId: e.targetAgentId,
        ...(e.kind ? { kind: e.kind } : {}),
        command: e.command,
      }));
    return {
      serverBase: `http://127.0.0.1:${hookListenerPort ?? port}`,
      projectName: graphManager.getAgentProjectName(agent.id),
      runId: run.runId,
      conductorAgentId: agent.id,
      conductorSubAgentId,
      centerX: agent.position?.x ?? 0,
      centerY: agent.position?.y ?? 0,
      settings,
      existingMembers,
      existingEdges,
      conductorEngine: engine,
      readyEngines,
      // 절차의 셸 문법 — Windows 의 Codex 지휘자는 PowerShell 로 명령을 돌린다(`orchestraConductorShell`).
      platform: HOST_PLATFORM,
    };
  }

  /**
   * §5.3 #10-6 (F) — 직접 하기: 지휘 턴이 끝난 그 세션(sub) 큐의 대기 명령 맨 앞에 원래 요청을 다시 넣는다.
   * 지휘 덮어쓰기 없이 평소 설정으로 돈다(`prepareConductorTurn` 은 지휘 명령 id 에만 걸린다). 같은 sub 라 `--resume` 맥락이 이어진다.
   * 사용자 입력 라우트를 지나지 않으므로 다시 가로채이지 않는다.
   */
  function enqueueOrchestraSelfCommand(run: OrchestraRun, conductorCmd: QueuedCommand): void {
    const agent = graphManager.findSnapshotAgent(run.agentId);
    if (!agent) return;
    const sessionId = agent.path;
    const queue = commandQueues.get(sessionId) ?? [];
    const selfCmd: QueuedCommand = {
      id: `cmd-${Date.now()}-self${Math.random().toString(36).slice(2, 5)}`,
      text: conductorCmd.text,
      timestamp: Date.now(),
      subAgentId: conductorCmd.subAgentId,
      status: 'queued',
      dispatchMode: 'wait',
      orchestraRunId: run.runId,
      orchestraSelf: true,
      ...(conductorCmd.attachments ? { attachments: conductorCmd.attachments } : {}),
    };
    // 지휘 턴 동안 들어온 덧말보다 앞이다 — 원래 요청이 먼저였다.
    const at = queue.findIndex((c) => c.status === 'queued');
    if (at < 0) queue.push(selfCmd);
    else queue.splice(at, 0, selfCmd);
    commandQueues.set(sessionId, queue);
    graphManager.updateOrchestraRun(run.runId, (r) => ({ ...r, selfCommandId: selfCmd.id }));
    graphManager.invalidateCommandSnapshot(sessionId);
    logger.info(`[orchestra] run ${run.runId} self: re-queued ${selfCmd.id} on ${sessionId} (sub=${selfCmd.subAgentId ?? '-'})`);
  }

  /** §5.3 #10-6 (F) — 직접 하기 검수의 재작업 횟수(런·엣지마다). 결과 수집기는 엔트리 위임 런만 들고 있어 따로 센다. */
  const orchestraSelfReworks = new Map<string, number>();

  /**
   * §5.3 #10-5 — 설정 덜어내기가 켜져 있으면 이 턴 사본을 깎고 기록을 남긴다. 꺼져 있으면(기본) 아무것도 하지 않고 `null`.
   * 기록은 덜어낸 게 없어도 남긴다(배제 목록만 보여 주는 턴이 있다). 사본은 실제로 덜어낸 게 있을 때만 돌려준다.
   * 저장된 `AgentConfig` 는 이 함수 어디에서도 쓰이지 않는다(`computeConfigTrim` 이 얕은 사본을 판다).
   */
  function prepareConfigTrimTurn(
    agent: BubbleData,
    cmd: QueuedCommand,
    base: AgentConfig,
  ): { config: AgentConfig; run: ConfigTrimRun } | null {
    const root = graphManager.getConfigTrimRootForAgent(agent.id);
    if (!root) return null;
    const settings = graphManager.getConfigTrimSettings(root);
    const ids = { agentId: agent.id, subAgentId: cmd.subAgentId ?? undefined };
    if (!resolveConfigTrimEnabled(settings, ids)) return null;
    // 로컬 엔진은 CLI 인자 축이 없다 — 규칙 표의 전제(플래그 조립)가 성립하지 않으니 손대지 않는다.
    const engine = orchestraEngineOf(base);
    if (!engine) return null;
    const registry = modelRegistryService.getRegistry();
    const result = computeConfigTrim(base, configTrimContextOf({
      engine,
      config: base,
      // **확인된 목록일 때만** 넘긴다 — 공개 문서 시드로 모델 핀을 지우면 안 된다(모르면 두는 쪽).
      knownModelIds: registry.sourceMix === 'api-merged' ? registry.entries.map((e) => e.id) : undefined,
      // 설치된 CLI 도움말에서 읽어낸 등급만. 못 읽었으면 undefined → 그 규칙은 배제 목록으로 간다.
      knownEfforts: registry.effortLevels,
      disabledRules: settings?.disabledRules,
    }));
    const run: ConfigTrimRun = {
      runId: `ct_${cmd.id}`,
      agentId: agent.id,
      subAgentId: cmd.subAgentId ?? '',
      commandId: cmd.id,
      engine,
      startedAt: Date.now(),
      trimmed: result.trimmed,
      excluded: result.excluded,
    };
    if (graphManager.addConfigTrimRun(root, run)) scheduleCheckpoint();
    return result.trimmed.length > 0 ? { config: result.config, run } : null;
  }

  /**
   * §5.3 #10-4 — 끝난 명령의 오케스트라 정산. 지휘·킥오프·멤버 엣지 명령의 토큰을 그 런에 적고, 지휘 턴이면
   * 단계를 닫는다(신고 없이 끝났으면 `unreported`). 그 턴의 덮어쓴 설정도 여기서 내린다.
   */
  function settleOrchestraCommands(done: readonly QueuedCommand[], ownerAgentId: string | null): void {
    const orchestraRoot = ownerAgentId ? graphManager.getOrchestraRootForAgent(ownerAgentId) : null;
    const runs = orchestraRoot ? graphManager.getOrchestraRuns(orchestraRoot) : [];
    const now = Date.now();
    let changed = false;
    for (const cmd of done) {
      if (cmd.subAgentId && orchestraTurnConfigs.get(cmd.subAgentId)?.commandId === cmd.id) {
        orchestraTurnConfigs.delete(cmd.subAgentId);
      }
      // §5.3 #10-5 — 덜어낸 사본도 같은 자리에서 내린다(남겨 두면 다음 턴의 권한 판정이 옛 사본을 본다).
      if (cmd.subAgentId && configTrimTurnConfigs.get(cmd.subAgentId)?.commandId === cmd.id) {
        configTrimTurnConfigs.delete(cmd.subAgentId);
      }
      if (runs.length === 0) continue;
      const runId = orchestraRunIdForCommand(runs, cmd, ownerAgentId);
      if (!runId) continue;
      graphManager.updateOrchestraRun(runId, (r) => {
        let next = addOrchestraRunTokens(r, cmd.inputTokens ?? 0, cmd.outputTokens ?? 0);
        // §5.3 #10-6 (A) — 인계 사슬 한 줄(표시 전용 — 정산 판정은 아래 두 함수가 그대로 한다).
        if (ownerAgentId) {
          next = addOrchestraRunHop(next, buildOrchestraHop(next, cmd, ownerAgentId, cmd.edgeId ? graphManager.getTaskEdge(cmd.edgeId) : null, now));
        }
        next = settleConductorTurn(next, cmd, now, cmd.subAgentId ? dispatchJobs.listForRequester(cmd.subAgentId) : []);
        next = settleSelfCommand(next, cmd, now);
        if (next !== r) changed = true;
        return next;
      });
      const settled = graphManager.findOrchestraRun(runId);
      if (settled && shouldEnqueueSelfCommand(settled, cmd)) {
        enqueueOrchestraSelfCommand(settled, cmd);
        changed = true;
      }
      if (settled?.commandId === cmd.id && settled.phase === 'error') cancelOrchestraWork(runId, 'conductor ended before successful collection');
    }
    if (changed) scheduleCheckpoint();
  }

  function processNextCommand(sessionId: string): void {
    const queue = commandQueues.get(sessionId);
    if (!queue) return;

    // §5.3 #9-1 (P) — 아래에서 큐 스냅샷을 뜨기 **전에** 조용한 선행 압축을 끼운다. 뒤에 넣으면
    //   그 스냅샷에 없어 이번 라운드에 안 나가고, 사용자 명령이 먼저 실려 압축이 뒤로 밀린다.
    // §5.26 (P) — 세션 교대 판정이 그보다 먼저다(교대가 서면 끼우려던 압축 표식을 걷는다).
    maybeBeginSessionRollover(queue, sessionId);
    injectSilentPreCompact(queue, sessionId);

    const agent = graphManager.getAgentBySession(sessionId);
    if (!agent) return;

    // §7.10 — 예전 규칙으로 워크트리에 이주했던 커스텀 에이전트는 이번 턴부터 원래 프로젝트에서 돈다(탭 기록은 그 자리로 복사된다).
    if (graphManager.returnMigratedCustomAgentHome(sessionId)) scheduleCheckpoint();
    const recordedCwd = graphManager.getAgentCwd(sessionId);
    if (!recordedCwd) return;
    // 워크트리를 합치고 지우면 그 안의 세션 cwd 가 사라진다 — 부모 저장소로 옮기고 대화 기록도 따라 복사한다(--resume 은 cwd 기준).
    //   옮길 곳이 없으면 그대로 두고 `execute` 가 이유를 적어 실패시킨다.
    const relocatedCwd = graphManager.relocateMissingAgentCwd(recordedCwd);
    if (relocatedCwd) {
      for (const sub of subAgentManager.getAllSubs(agent.id)) {
        if (!sub.sessionId) continue;
        try { carrySessionJsonl(recordedCwd, relocatedCwd, sub.sessionId); } catch (err) {
          logger.warn(`carrySessionJsonl failed for ${sub.sessionId}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
      scheduleCheckpoint();
    }
    const cwd = relocatedCwd ?? recordedCwd;

    const agentConfig = graphManager.getAgentConfig(agent.id);

    // §5.5 #17-28 — 주입원 통제: 이 창에서 끈 줄은 여기서 빠진다. 마지막 관문이라 다른 화면(플러그인 창·에이전트 설정)에서 켜져 있어도 여기서 정해진다.
    //   오버라이드가 없으면 전부 기본값(켜짐)이라 조립 결과가 바이트 단위로 같다.
    const contextOverrides = graphManager.getContextOverrides();
    const contextProjectKey = graphManager.getAgentProjectName(agent.id);

    // 박탈 모드 outbound 엣지가 있으면 타겟이 가진 도구를 소스 allowedTools 에서 뺀다(매 턴 재계산 — 엣지 삭제·모드 전환은 다음 턴에 복귀).
    // §5.3 #12 — 위임 수단(Bash)은 절대 걷지 않고, 박탈이 소스를 도구 0개로 만들면 통째로 취소한다.
    const stripDecision = computeDelegationStripDecision(agent.id);
    const stripSet = stripDecision.strip;
    const effectiveConfig = (agentConfig && stripDecision.applied)
      ? { ...agentConfig, tools: applyDelegationStrip(agentConfig.tools, stripDecision) }
      : agentConfig;

    // 이미 executing 중인 subAgentId들 — 이 슬롯은 점유 중
    const busy = new Set<string | null>();
    for (const c of queue) {
      if (c.status === 'executing' || isLiveFollowUpPending(c.id)) busy.add(c.subAgentId);
    }

    let dispatched = false;
    const waitsForEarlierWork = (command: QueuedCommand): boolean => hasUnfinishedCommandDependencies(
      command, commandQueues, sessionId, (id) => graphManager.findAgentIdBySession(id) ?? subAgentManager.findSubBySessionId(id)?.parentAgentId,
    );
    // §5.5 #17-18 — 합치기가 뒤엣것을 큐에서 지우므로 **스냅샷**을 순회한다(라이브 배열을
    //   splice 하며 돌면 항목을 건너뛴다). 지워진 항목은 아래 `queue.includes` 가 걸러낸다.
    for (const next of [...queue]) {
      if (next.status !== 'queued') continue;
      // Live input must never silently become a fresh turn, including after restore/failure.
      if (next.dispatchMode === 'steer') continue;
      if (!queue.includes(next)) continue; // 앞선 명령에 흡수됨 — 이 턴에 이미 실려 나갔다.
      if (busy.has(next.subAgentId)) continue;
      if (waitsForEarlierWork(next) || followsWaitingSessionCommand(next, queue, waitsForEarlierWork)) continue;
      // §5.3 #9-1 (N·O) — 동시 가동 상한·스폰 시차. **부수효과보다 먼저** 본다(합치기·목표 시딩이
      //   돌고 난 뒤 미루면 그 일들이 다음 라운드에 또 돈다). 거절은 미룸이지 버림이 아니다.
      if (!tokenSaverAdmits(next, sessionId)) continue;
      const freshSpawn = isFreshSpawn(next);
      busy.add(next.subAgentId); // 같은 sub에 두 개 동시 dispatch 금지
      // §5.5 #17-18 — 뒤따르는 합치기 덧말을 이 명령에 흡수(= 한 턴에 함께 보낸다).
      //   프롬프트 조립(목표 시딩·브리핑)보다 **먼저** 해야 합쳐진 본문이 그 입력으로 쓰인다.
      const textBeforeMerge = next.text ?? '';
      const merged = absorbMergeFollowUps(queue, next);
      if (merged.length > 0) {
        logger.info(`[follow-up] merged ${merged.length} into ${next.id} (sub=${next.subAgentId ?? '-'})`);
      }
      // §5.5 #17-17 ⑨ — 목표 카드는 계획(TodoWrite)을 기다리지 않고 이 명령이 뜨는 순간 세운다(짧은 작업에서도 사이드바가 비지 않게).
      //   활성 목표는 후속 입력에도 보존한다. 없는 목표·명시적으로 닫힌 세션 목표만 그래프가 시딩한다.
      //   조각 조립보다 먼저 세워야 이번 턴 프롬프트에 실린다. 목표 켜짐 규칙은 자동 생성에도 적용된다.
      //   한도 이어가기 지시는 새 일이 아니라 목표로 삼지 않는다(§5.5 #17-47 (J) ⑤).
      if (agent.customCreated && next.subAgentId && next.text?.trim() && next.text !== API_CREDIT_CONTINUE_PROMPT) {
        graphManager.seedSessionGoalFromCommand(next.subAgentId, {
          agentId: agent.id,
          command: next.text,
        });
      }

      // §5.5 #17-28 — 이 턴에 실릴 수 있는 조각 전부를 이름표와 함께 받아, **게이트를 통과한 것만**
      //   순서대로 붙인다. 화면(`/api/context-inventory`)이 같은 함수를 쓰므로 표와 프롬프트가 어긋날 수 없다.
      // §5.11 정독 게이트 — 라우팅 재료는 **이번 턴 본문**이고, 조립보다 먼저 적혀야 이번 턴 블록이 그것으로
      //   절을 고른다. 훅(`UserPromptSubmit`)은 앞말이 붙은 조립본을 한 턴 늦게 주므로 재료로 쓰지 않는다.
      if (next.subAgentId && typeof next.text === 'string') {
        specReadingService.notePrompt(
          next.subAgentId,
          graphManager.getProjectPathForAgent(agent.id) ?? cwd,
          next.text,
          Date.now(),
          'assembly',
        );
      }
      // §5.26 (P) ② — 교대를 건 뒤 실을 재료(요약 원문·주입원)가 사라졌으면 빈손 새 세션 대신 옛 세션으로 되돌린다. 명령은 그대로 나간다.
      //   조립 함수 안에서 하지 마라 — 주입원 표(`/api/context-inventory`)가 같은 함수를 불러 여는 것만으로 교대가 풀린다.
      if (next.subAgentId) {
        const rollSub = subAgentManager.getSub(next.subAgentId);
        if (rollSub?.rolloverFrom && !rollSub.sessionId && shouldAbortRollover({
          summaryReadable: () => graphManager.rolloverSummaryReadable(rollSub.rolloverFrom!),
          recoverySourceOn: isContextSourceOn(contextOverrides, { projectKey: contextProjectKey, agentId: agent.id, subAgentId: rollSub.id }, CONTEXT_SOURCE_IDS.compactRecovery),
        }) && subAgentManager.abortRollover(rollSub.id)) {
          logger.warn(`[session-rollover] sub=${rollSub.id} material gone before the first turn — back to the previous session`);
          scheduleCheckpoint();
        }
      }
      const assembled = assembleContextParts({
        agent,
        cwd,
        ...(agentConfig ? { agentConfig } : {}),
        ...(next.subAgentId ? { subAgentId: next.subAgentId } : {}),
        commandText: next.text ?? '',
      });
      const partText = new Map(assembled.parts.map((p) => [p.id, p.text]));
      // 층 셋을 다 넘긴다 — 하나라도 빠뜨리면 그 층에 걸어 둔 사용자의 뜻이 프롬프트에서 무시된다.
      const ctxScope = { projectKey: contextProjectKey, agentId: agent.id, subAgentId: next.subAgentId };
      /** 이 조각을 실을까 — 세션 층 > 에이전트 층 > 프로젝트 층 > 기본(켜짐). 끈 것은 빈 문자열이 된다. */
      const take = (id: string): string =>
        isContextSourceOn(contextOverrides, ctxScope, id) ? (partText.get(id) ?? '') : '';

      const edgesBlock = take(CONTEXT_SOURCE_IDS.edges);
      // 플러그인은 전체 스위치 하나 + 개별 스위치 여럿 — 둘 중 하나라도 끄면 그 조각이 빠진다.
      const pluginsOn = isContextSourceOn(contextOverrides, ctxScope, CONTEXT_SOURCE_IDS.plugins);
      const pluginBlock = pluginsOn
        ? assembled.parts
          .filter((p) => p.id.startsWith(CONTEXT_PLUGIN_ID_PREFIX))
          .map((p) => take(p.id))
          .join('')
        : '';
      // ⚠ 한 줄로 유지할 것 — `mounted.test.ts` 가 "집행 블록이 rulesBlock 에 들어가는가"를 이 줄의
      //   문자열로 확인한다(배선이 조용히 사라지는 사고를 막는 검사라 줄바꿈이 곧 오탐이 된다).
      const rulesBlock = take(CONTEXT_SOURCE_IDS.agentRules) + edgesBlock + take(CONTEXT_SOURCE_IDS.feedback) + pluginBlock;
      const contextSummary = `${take(CONTEXT_SOURCE_IDS.skillsPrefix)}You are a sub-agent working in project at: ${cwd}\nParent agent: ${agent.label}${rulesBlock}\n\nExecute the following task.`;

      // §4 — 커스텀/스폰 에이전트에만 "작업 신고" 지시문을 싣는다(Hook 에이전트 제외 = 하이브리드 경계). 토큰 인증 loopback 으로 POST /api/agent-report → IDE 색 구분 카드.
      //   agentId=부모 버블, subAgentId=이 세션(탭). §5.5 #17-12 — "의도 먼저" 규칙이 카드 지시문보다 앞에 온다(턴의 첫 출력이 의도 선언이 되게).
      // §5.5 #17-17 ② — 목표 상태는 live preamble 에도 싣는다 — `dispatchContext` 는 첫 스폰에만 쓰여, 거기만 넣으면 세션 첫 턴 1회로 끝나 단계가 비어 있다.
      // §5.5 #17-28 ⑧(c) — 안 변하는 의도 선언·목표 규약은 `--append-system-prompt` 로 프로세스당 한 벌 — 매 턴 사용자 메시지에 쌓지 마라(이력에 N벌, 실측 249 세션 4.6M 토큰).
      //   압축에도 쓸려 나가지 않는다. 매 턴 남는 것은 목표 상태(문장·진행률·단계)뿐 — 실측 154 토큰.
      const intentBlock = take(CONTEXT_SOURCE_IDS.intentFirst);
      const goalOn = !!take(CONTEXT_SOURCE_IDS.goal);
      const goalBlock = goalOn ? assembled.goalParts.state : '';
      const goalProtocolBlock = goalOn ? assembled.goalParts.protocol : '';
      // §5.11 — 정독 규칙 줄은 목표 규약과 같은 자리로 간다. 주입원 창에서 그 카드를 껐으면 규칙도 함께 빠진다
      //   (블록은 목록만 싣도록 이미 조립됐으므로, 여기서 빠뜨리면 규칙이 어디에도 없다 — 둘은 한 벌이다).
      const specRulesBlock = pluginsOn && take(`${CONTEXT_PLUGIN_ID_PREFIX}${SPEC_DRIVEN_ID}`) ? assembled.specSystemRules : '';
      // §4 자율 압축 안내 · §5.10 절차 규약도 같은 자리로 간다(`rulesInSystem` 세션만). 표에서 끈 줄은 두 절반이 함께 빠진다.
      //   턴마다 달라지는 값을 여기 얹지 마라 — 자식이 다시 뜰 때마다(`--resume`) 이 글이 다시 실려, 한 글자만 달라도 대화 전체의 캐시 접두가 깨진다.
      const compactSelfRule = take(CONTEXT_SOURCE_IDS.compactSelf);
      const compactSelfTurn = assembled.rulesInSystem ? '' : compactSelfRule;
      const autoGoalOn = !!take(CONTEXT_SOURCE_IDS.autoGoalSkills);
      const autoGoalTurn = autoGoalOn && assembled.autoGoalParts.turn ? `\n\n${assembled.autoGoalParts.turn}` : '';
      // §5.5 #17-27 ⑮ (i) ⑥ — 주입원 창에서 그 줄을 끄면 규칙과 판 줄이 함께 빠진다. 규칙은 대화에 한 번 — 이어지는 턴은 판 한 줄만.
      //   첫 스폰 컨텍스트(새 대화)에는 늘 싣는다.
      const previewControlOn = !!take(CONTEXT_SOURCE_IDS.previewControl);
      const previewRule = previewControlOn ? assembled.previewControlParts.rule : '';
      if (next.subAgentId && dropsConversationHistory(next.text ?? '')) previewRuleSent.forget(next.subAgentId);
      const previewRuleRepeat = !!next.subAgentId && !!previewRule && previewRuleSent.isRepeat(next.subAgentId, previewRule, next.id);
      const previewPresence = previewControlOn ? assembled.previewControlParts.presence : '';
      const previewPresenceTurn = previewRule + previewPresence;
      const previewPresenceLive = (previewRuleRepeat ? '' : previewRule) + previewPresence;
      // §5.26 (K-b) 장부 규칙 — 조립이 `rulesInSystem` 세션에만 글을 채운다(그 밖은 빈 줄).
      const ledgerRule = assembled.rulesInSystem ? take(CONTEXT_SOURCE_IDS.sessionLedger) : '';
      const systemRulesBlock = (assembled.rulesInSystem ? compactSelfRule : '') + ledgerRule + (autoGoalOn ? assembled.autoGoalParts.system : '');
      const appendSystemPrompt = intentBlock + goalProtocolBlock + specRulesBlock + systemRulesBlock;
      // §5.3 #10-4 — 오케스트라 지휘 턴이면 **이 턴만** 설정을 덮어쓰고 편성 규칙을 시스템 프롬프트 뒤에 붙인다.
      //   저장된 설정은 그대로다(다음 턴은 평소대로). 권한 창구가 같은 설정으로 판정하도록 턴 동안 표에 올린다.
      const conductor = prepareConductorTurn(agent, next, effectiveConfig ?? DEFAULT_AGENT_CONFIG, stripSet);
      const baseTurnConfig = conductor?.config ?? effectiveConfig;
      // §5.3 #10-5 — 설정 덜어내기. **켜 둔 자리의 턴에만** 돈다. 저장된 설정은 손대지 않고 이 턴 사본만 깎는다.
      //   꺼져 있으면 null 이라 아래 대입이 그대로 이전 값이 된다 — 안 쓰는 사용자는 바이트 단위로 같다.
      const configTrim = baseTurnConfig ? prepareConfigTrimTurn(agent, next, baseTurnConfig) : null;
      const turnConfig = configTrim ? configTrim.config : baseTurnConfig;
      const turnAppendSystemPrompt = !conductor
        ? appendSystemPrompt
        : appendSystemPrompt.trim() ? `${appendSystemPrompt}\n\n${conductor.rules}` : conductor.rules;
      if (conductor && next.subAgentId) {
        orchestraTurnConfigs.set(next.subAgentId, { agentId: agent.id, commandId: next.id, config: conductor.config });
        logger.info(`[orchestra] conductor turn ${next.id} (run ${next.orchestraRunId ?? '-'}, sub=${next.subAgentId})`);
      }
      if (configTrim && next.subAgentId) {
        configTrimTurnConfigs.set(next.subAgentId, { agentId: agent.id, commandId: next.id, config: configTrim.config });
        logger.info('[configTrim] turn ' + next.id + ' trimmed ' + configTrim.run.trimmed.length + ' field(s) (sub=' + next.subAgentId + ')');
      }
      // §5.5 #17-28 ⑧(a) — 공통 규약은 카드가 하나라도 켜져 있을 때만 앞세운다(전부 끄면 함께 빠진다).
      // §5.5 #17-28 ⑧(d) — 번호 목록·서버 iframe 규약은 싣지 않는다 — 마크다운 렌더와 백그라운드 셸 포트 감지(§7.11)가 에이전트 없이 해낸다.
      //   엔드포인트(`/api/agent-list`·`/api/agent-iframe`)와 카드 렌더는 살아 있다.
      const cardBodies = take(CONTEXT_SOURCE_IDS.cardReport) + take(CONTEXT_SOURCE_IDS.cardQuestion)
        + take(CONTEXT_SOURCE_IDS.cardReview);
      const cardsRules = cardBodies ? take(CONTEXT_SOURCE_IDS.cardCommon) + cardBodies : '';
      // §5.26 (E) 3단계 — 압축 뒤 복원 브리핑. 평소에는 빈 문자열이고, 실릴 때도 **한 턴뿐**이다.
      //   `dispatchContext`(첫 스폰)와 `livePreamble`(이어지는 턴) 둘 다에 붙이지만 `execute` 가
      //   sessionId 유무로 갈라 쓰므로 한 턴에 두 번 실리지 않는다(집행 블록과 같은 자리·같은 이유).
      const recoveryBlock = take(CONTEXT_SOURCE_IDS.compactRecovery);
      // §5.3 #10-2 위임 조회 — 부모가 이 위임과 함께 넘긴 조회 목록. 위임이 끝났으면 비어 창구를 싣지 않는다.
      //   코덱스는 MCP `status` 도구로(아래 codexEdgeConfig), 클로드는 자기 id 로 부르는 GET 안내로 받는다.
      const statusGrantsForTurn = next.edgeId ? dispatchJobs.activeStatusGrantsFor(next.id) : [];
      const statusGrantBlock = agentConfig?.provider?.kind === 'codex-cli' ? '' : dispatchStatusGrantInstructions(statusGrantsForTurn);
      // §5.3 #10-2 — 이 세션이 띄우고 아직 받지 못한 결과. 턴 끝 가드(`failIfDispatchResultMissing`)와 같은 목록이라
      //   실패 사유에 적힌 cmdId 로 다음 턴이 다시 dispatch 하지 않고 이어 받는다. 코덱스는 codexEdgeConfig 로 간다.
      const undeliveredForTurn = next.subAgentId ? pendingDispatchResultsFor(next.subAgentId) : [];
      const undeliveredBlock = agentConfig?.provider?.kind === 'codex-cli' ? '' : undeliveredDispatchResultInstructions(undeliveredForTurn);
      // §5.10 — 같은 절차 목록은 대화에 한 번만 둔다(이어지는 턴의 앞말에서만 뺀다). 턴 메시지가 이력에 쌓이는 `rulesInSystem` 세션에만 해당한다.
      //   첫 스폰 컨텍스트에는 늘 전부 싣는다 — 새로 여는 대화(새 탭·부활·세션 초기화)에는 앞선 사본이 없다.
      const listSubId = assembled.rulesInSystem ? next.subAgentId : null;
      if (next.subAgentId && dropsConversationHistory(next.text ?? '')) autoGoalSentLists.forget(next.subAgentId);
      const autoGoalRepeat = !!listSubId && !!autoGoalTurn && autoGoalSentLists.isRepeat(listSubId, assembled.autoGoalParts.listKey, next.id);
      const dispatchContext = contextSummary + cardsRules + goalBlock + recoveryBlock + statusGrantBlock + undeliveredBlock + previewPresenceTurn + compactSelfTurn + autoGoalTurn;

      // live preamble 은 resume 경로에서도 매 턴 앞에 붙는다 — 엣지가 생기거나 바뀌면 세션 재시작 없이 바로 알도록 edgesBlock 을 여기 싣는다.
      // 커스텀 에이전트면 customParent=true → execute 가 --bg 를 우회한다.
      // §5.11 — 집행 블록도 여기 싣는다: `contextSummary` 는 첫 스폰에만 쓰여 안 넣으면 이어지는 턴엔 한 글자도 안 실린다.
      //   첫 스폰 경로는 preamble 을 쓰지 않아 중복되지 않는다(`execute` 가 sessionId 유무로 갈라 쓴다).
      const livePreamble = edgesBlock + pluginBlock + goalBlock + recoveryBlock + statusGrantBlock + undeliveredBlock + previewPresenceLive + compactSelfTurn + (autoGoalRepeat ? '' : autoGoalTurn);
      // §5.5 #17-28 — `control: 'spawn'` 으로 끈 줄(CLAUDE.md·자동 기억·스킬 등)은 CLI 인자·환경변수로
      //   나간다. 헤드리스는 매 턴 새 프로세스라 다음 프롬프트부터 그대로 먹는다.
      const codexTurn = turnConfig?.provider?.kind === 'codex-cli';
      const spawnSwitches = codexTurn
        ? { args: [], env: {} }
        : buildSpawnContextSwitches(contextOverrides, ctxScope);
      // §5.5 #17-28 ⑩ (c) — 우리가 쏘는 `/compact`·`/clear` 턴에는 슬래시 차단 플래그 하나만 뺀다 — 그 플래그는 CLI 내장 명령 등록까지 막아
      //   자동 압축이 꺼진다(실측: 322k 세션 24시간 `compact_boundary` 0건, 발사 2회 모두 거절).
      //   폭은 이 한 턴이다(헤드리스는 `--resume` 도 매 턴 새 프로세스). 그 턴은 명령 한 줄뿐이라 사용자 스킬이 낄 자리가 없다.
      const spawnArgs = isInternalSlashCommand(next.text)
        ? withoutSlashCommandFlag(spawnSwitches.args)
        : spawnSwitches.args;
      // §5.5 #17-28 ⑧(b) — 카드 curl 이 쓸 주소·토큰을 환경변수로 자식에게 넘긴다(프롬프트에 안 실린다).
      //   환경은 자식이 뜰 때 정해지므로 `--resume` 재스폰마다 최신값이다.
      const cardEnv: Record<string, string> = {
        [AGENT_CARD_ENV_BASE]: `http://127.0.0.1:${hookListenerPort ?? port}`,
        [AGENT_CARD_ENV_TOKEN]: hookListenerToken ?? '',
      };
      // Codex receives the freshly assembled full context every turn. Its full
      // context already includes the live blocks; appending them again doubles them.
      // §5.19 (J) ①1 — 로컬 턴은 안정부와 가변부를 매 턴 함께 싣는다: 안정부에서 가변 블록을 빼야 두 번 실리지 않고
      //   앞부분이 턴마다 그대로라 엔진이 지난 계산을 이어 쓴다(가변 블록은 livePreamble 이 맨 뒤에 한 번 싣는다).
      const localTurn = turnConfig?.provider?.kind === 'local-llama';
      const turnContext = localTurn ? contextSummary + cardsRules : dispatchContext;
      subAgentManager.execute(next, cwd, turnContext, turnConfig, codexTurn ? undefined : livePreamble, {
        ...(graphManager.getVerificationRuns(next.subAgentId ?? '').some((run) => run.target && run.pendingCommandId === next.id) ? {
          verificationConfig: {
            helperPath: path.join(path.dirname(hookHandlerPath ?? codexHookContext?.handlerPath ?? ''), 'verification-tools.mjs'),
            ...getAppNodeRuntime(),
          },
        } : {}),
        ...(codexTurn ? {
          codexContextArgs: buildCodexContextArgs(contextOverrides, ctxScope, cwd),
          codexEdgeInstructionsEnabled: isContextSourceOn(contextOverrides, ctxScope, CONTEXT_SOURCE_IDS.edges),
        } : {}),
        // §5.3 #10-4 — 지휘 턴은 `codexTools.edit = 'deny'` 를 얹은 **그 턴의 설정**으로 훅을 싣는다(평소엔 같은 값이다).
        ...(turnConfig?.provider?.kind === 'codex-cli' && hasCodexToolRestrictions(turnConfig.provider.codexTools) ? {
          codexToolHook: {
            helperPath: codexHookContext ? path.join(path.dirname(codexHookContext.handlerPath), 'codex-edges.mjs') : '',
            ...getAppNodeRuntime(),
            policy: turnConfig.provider.codexTools!,
          },
        } : {}),
        // §5.25 (H) — 권한 모드·감사 경계를 코덱스 턴에서 집행하는 훅. 승인 카드·원장은 클로드와 같은 창구다.
        //   커스텀 버블에만 싣는다 — 권한 창구는 훅으로 붙은 버블(view-only)의 호출을 막지 않는다.
        ...(turnConfig?.provider?.kind === 'codex-cli' && agent.customCreated ? {
          codexPermissionHook: {
            helperPath: codexHookContext ? path.join(path.dirname(codexHookContext.handlerPath), 'codex-edges.mjs') : '',
            ...getAppNodeRuntime(),
            required: codexPermissionHooksRequired(
              turnConfig.permissionMode,
              graphManager.getAuditBoundary(graphManager.getAgentProjectName(agent.id) ?? ''),
              // §5.3 #12-3 — 자물쇠가 하나라도 있으면 훅 없이 돌 수 없다(읽기 전용 샌드박스도 읽기는 연다).
              Object.keys(graphManager.getAllPathLocks()).length > 0,
            ),
          },
        } : {}),
        // §5.3 #10-2 위임 조회 — 나가는 엣지가 없어도 조회를 넘겨받은 턴이면 다리를 싣는다(`status` 만, dispatch 는 숨는다).
        //   받지 못한 결과가 남은 턴도 같다 — 그 결과를 이어 받을 `status` 가 있어야 한다.
        ...(agentConfig?.provider?.kind === 'codex-cli' && (graphManager.getOutboundTaskEdges(agent.id).some((e) => isTaskEdgeViable(e)) || statusGrantsForTurn.length > 0 || undeliveredForTurn.length > 0) ? {
          codexEdgeConfig: {
            helperPath: codexHookContext ? path.join(path.dirname(codexHookContext.handlerPath), 'codex-edges.mjs') : '',
            ...getAppNodeRuntime(),
            edgeIds: graphManager.getOutboundTaskEdges(agent.id).filter((e) => isTaskEdgeViable(e)).map((e) => e.id),
            restrictedTools: [...stripSet],
            ...(statusGrantsForTurn.length ? { statusCmdIds: statusGrantsForTurn } : {}),
            ...(undeliveredForTurn.length ? { pendingResults: undeliveredForTurn.map(({ cmdId, status }) => ({ cmdId, status })) } : {}),
          },
        } : {}),
        customParent: !!agent.customCreated,
        ...(spawnArgs.length > 0 ? { extraArgs: spawnArgs } : {}),
        extraEnv: { ...cardEnv, ...spawnSwitches.env, VIBISUAL_OWNER_AGENT_ID: agent.id, VIBISUAL_SUBAGENT_ID: next.subAgentId ?? '' },
        ...(turnAppendSystemPrompt.trim() ? { appendSystemPrompt: turnAppendSystemPrompt } : {}),
      });
      // §5.26 (E) — **실어 보낸 뒤에** 못 박는다. 조립 단계에서 찍으면 주입원 표를 여는 것만으로
      //   그 세션의 브리핑이 사라진다(같은 함수로 재기 때문에). 여기까지 왔다는 것은 자식에게
      //   실제로 넘어갔다는 뜻이다.
      if (recoveryBlock && assembled.recoveryMarker) {
        graphManager.markCompactBriefed(assembled.recoveryMarker.projectName, assembled.recoveryMarker.id);
      }
      // §5.26 (E) ① 장부 조각 — 압축 뒤 첫 턴이 나갔으면 조각이 비었어도 못 박는다(뒤에 적힌 줄이 낡은 압축에 실리지 않게).
      //   껐으면 박지 않는다 — 다시 켰을 때 한 번은 실려야 한다. 슬래시 턴은 앞말이 없어 다음 턴으로 미룬다.
      if (assembled.ledgerMarker && isContextSourceOn(contextOverrides, ctxScope, CONTEXT_SOURCE_IDS.compactRecovery)
        && !isSlashCommandText(next.text ?? '')) {
        graphManager.markLedgerBriefed(assembled.ledgerMarker.projectName, assembled.ledgerMarker.id);
      }
      // §5.26 (K-a) ⓐ — 사람의 지시 원문을 장부에 적는다(우리가 조립하는 세션의 유일한 입구). 위치는 보내기 직전 대화록 크기.
      if (next.subAgentId && isLedgerDirectiveCommand({
        silent: next.silent,
        internalSlash: isInternalSlashCommand(next.text),
        ...(next.edgeId ? { edgeId: next.edgeId } : {}),
        orchestraSelf: next.orchestraSelf === true,
        ...(next.autoContinueOf ? { autoContinueOf: next.autoContinueOf } : {}),
        loopFollowUp: graphManager.getVerificationRuns(next.subAgentId).some((run) => run.pendingCommandId === next.id),
        sessionLoopRound: isSessionLoopRoundCommand(next, graphManager.getSessionLoop(next.subAgentId)),
      })) {
        const ledgerSub = subAgentManager.getSub(next.subAgentId);
        const ledgerSid = ledgerSub?.sessionId;
        const offset = ledgerSid ? ledgerFileSize(getSessionJsonlPath(cwd, ledgerSid)) : null;
        for (const piece of ledgerDirectivePieces({ id: next.id, text: next.text ?? '', ...(next.agentIngress ? { agentIngress: true as const } : {}) }, textBeforeMerge, merged)) recordLedgerDirective((input) => graphManager.recordLedgerEntry(input), {
          projectName: contextProjectKey,
          lineageId: resolveLedgerLineage(ledgerSub, ledgerSid ?? ''),
          id: `cmd:${piece.id}`,
          text: piece.text,
          origin: {
            ...(ledgerSid ? { sessionId: ledgerSid } : {}),
            ...(offset !== null ? { offset } : {}),
            at: Date.now(),
            via: 'queue',
          },
          agentId: agent.id,
          subAgentId: next.subAgentId,
          ...((ledgerSub?.sessionLineage?.[0]?.sessionId ?? ledgerSid) ? { rootSessionId: ledgerSub?.sessionLineage?.[0]?.sessionId ?? ledgerSid } : {}),
        }, (m, e) => logger.warn(m, e as Error));
      }
      // §5.26 (G) `fresh` — 첫 턴이 나갔으면 실렸든(주입원을 껐든) 표식을 걷는다. 다음 턴엔 이미 이 대화의 문맥이 있다.
      if (assembled.freshBriefSubAgentId) subAgentManager.clearFreshBrief(assembled.freshBriefSubAgentId);
      // §5.10 — 목록 지문도 **실어 보낸 뒤에** 적는다(조립에서 적으면 주입원 표를 여는 것만으로 다음 턴 목록이 빠진다).
      //   슬래시 턴은 원문만 나가 앞말이 실리지 않았으므로 적지 않는다.
      if (listSubId && autoGoalTurn && !autoGoalRepeat && !isSlashCommandText(next.text ?? '')) {
        autoGoalSentLists.commit(listSubId, assembled.autoGoalParts.listKey, next.id);
      }
      // §5.5 #17-27 ⑮ (i) ⑥ — 판 조작 규칙도 실어 보낸 뒤에 적는다(같은 이유).
      if (next.subAgentId && previewRule && !isSlashCommandText(next.text ?? '')) {
        previewRuleSent.commit(next.subAgentId, previewRule, next.id);
      }
      // §5.3 #9-1 (O) — **실어 보낸 뒤에** 시계를 돌린다. 조립 중에 찍으면 게이트에 막혀 못 나간
      //   명령까지 시차를 소비해, 다음 차례가 이유 없이 한 칸 더 기다린다.
      if (freshSpawn) lastFreshSpawnAt = Date.now();
      dispatched = true;
    }

    if (dispatched) broadcastSnapshot();
  }

  // §5.5 #17-11 — 세션 반복 실행(루프) 런타임. 한 회차 = `POST /api/commands/:sessionId` 와 같은 모양의 QueuedCommand 를 그 세션 큐에 넣는 것뿐이다
  // (dispatch·스트림·중지·아카이브·과금이 직접 보낸 명령과 같은 길).
  // 자기 증식 방지: ① 회차는 직렬 — queued/executing 명령이 하나라도 있으면 쏘지 않는다 ② 다음 회차는 직전 `pendingCommandId` 완료 확인 뒤에만 예약
  // ③ [중지] 계열은 루프 자체를 끈다(아래 stop 라우트).
  const sessionLoopTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * §5.5 #17-11 ⑫(c)(f) — 루프가 가리키는 파일 경로를 그 에이전트의 작업 폴더 기준으로 푼다.
   * 프로젝트 밖(`..` 이탈·절대경로)은 거부한다 — 루프 설정 한 줄로 아무 파일이나 읽게 두지 않는다.
   */
  function resolveSessionLoopPath(agentId: string, relPath: string): string | null {
    const cwd = graphManager.getAgentCwdByAgentId(agentId);
    if (!cwd) return null;
    const root = path.resolve(cwd);
    const target = path.resolve(root, relPath);
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return target;
  }

  /**
   * §5.5 #17-11 ⑫(f) — 이 회차에 쓸 본문. `commandFile` 이 있으면 매번 새로 읽고,
   * 읽지 못하면 **저장된 본문으로 계속한다**(파일이 잠깐 없다고 밤새 도는 루프가 끊기면 안 된다).
   */
  function readSessionLoopCommand(loop: SessionLoop): { text: string; error?: string } {
    if (!loop.commandFile) return { text: loop.command };
    const full = resolveSessionLoopPath(loop.agentId, loop.commandFile);
    if (!full) {
      return { text: loop.command, error: `command file outside project: ${loop.commandFile}` };
    }
    try {
      const raw = fs.readFileSync(full, 'utf8').trim();
      if (!raw) return { text: loop.command, error: `command file is empty: ${loop.commandFile}` };
      return { text: raw.slice(0, SESSION_LOOP_COMMAND_MAX) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { text: loop.command, error: `command file unreadable: ${msg.slice(0, 200)}` };
    }
  }

  /**
   * §5.5 #17-11 ⑫(a) — 끝난 명령 1건의 토큰·비용을 루프 누적에 더한다.
   *
   * 토큰은 `subAgentManager` 가 명령마다 채워 둔 증분(`inputTokens`/`outputTokens`)을 그대로 쓴다.
   * 비용은 **추정치** — 그 증분에 캐시 읽기/쓰기 구분이 남지 않아 전부 입력가로 환산하므로 실제보다
   * 크게 잡힌다(상한을 일찍 치는 쪽 = 보수적). 회차 명령과 컨텍스트 정리 명령 **둘 다** 센다.
   */
  function accrueSessionLoopUsage(loop: SessionLoop, cmd: QueuedCommand): { spentTokens: number; spentCostUsd: number } {
    const inTok = Math.max(0, cmd.inputTokens ?? 0);
    const outTok = Math.max(0, cmd.outputTokens ?? 0);
    if (inTok === 0 && outTok === 0) {
      return { spentTokens: loop.spentTokens, spentCostUsd: loop.spentCostUsd };
    }
    const registry = modelRegistryService.getRegistry();
    const configured = graphManager.getAgentConfig(loop.agentId)?.model;
    const model = resolveAliasToLatest(configured, registry) ?? configured;
    const cost = calculateTokenCost(inTok, outTok, 0, 0, model, registry).total;
    return {
      spentTokens: loop.spentTokens + inTok + outTok,
      spentCostUsd: loop.spentCostUsd + cost,
    };
  }

  /**
   * §5.5 #17-11 ⑫(a) — 예산 상한에 닿았는지. 닿았으면 사람이 읽을 사유 한 줄을 돌려준다.
   * **회차 경계에서만** 부른다 — 돌고 있는 회차를 중간에 끊지 않는다.
   */
  function sessionLoopBudgetExceeded(loop: SessionLoop, spentTokens: number, spentCostUsd: number): string | null {
    if (loop.maxCostUsd && spentCostUsd >= loop.maxCostUsd) {
      return `cost budget reached: ~$${spentCostUsd.toFixed(2)} / $${loop.maxCostUsd}`;
    }
    if (loop.maxTokens && spentTokens >= loop.maxTokens) {
      return `token budget reached: ${spentTokens} / ${loop.maxTokens}`;
    }
    if (loop.maxDurationMs && loop.cycleStartedAt) {
      const elapsed = Date.now() - loop.cycleStartedAt;
      if (elapsed >= loop.maxDurationMs) {
        return `time budget reached: ${Math.round(elapsed / 1000)}s / ${Math.round(loop.maxDurationMs / 1000)}s`;
      }
    }
    return null;
  }

  function clearSessionLoopTimer(subAgentId: string): void {
    const timer = sessionLoopTimers.get(subAgentId);
    if (timer) {
      clearTimeout(timer);
      sessionLoopTimers.delete(subAgentId);
    }
  }

  /** 루프 한 회차 발사. 실제로 큐에 넣었으면 true. */
  function fireSessionLoopIteration(subAgentId: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop || !loop.enabled) return false;

    // 탭이 이미 닫혔으면 루프도 함께 사라진다(좀비 루프 차단).
    if (!subAgentManager.getSub(subAgentId)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.deleteSessionLoop(subAgentId);
      return false;
    }

    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    if (!sessionId) return false;

    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    // 이 탭에 아직 안 끝난 명령이 있으면 겹쳐 쏘지 않는다(사용자가 직접 보낸 명령 포함 — 직렬 보장).
    //   §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영] 기록은 안 끝난 일이 아니다(세면 루프가 영영 멈춘다).
    if (queue.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c))) {
      return false;
    }

    // §5.5 #17-11 ⑫(f) — 본문을 파일에서 읽는 루프면 **매 회차 새로 읽는다**(도는 중에 사람이
    //   파일만 고쳐도 다음 회차부터 반영). 읽기에 실패해도 루프를 죽이지 않고 저장된 본문으로 간다.
    const round = loop.completed + 1;
    const source = readSessionLoopCommand(loop);
    // 보낼 본문이 아예 없으면(파일도 못 읽고 저장된 본문도 비었다면) 빈 명령을 쏘지 않고 멈춘다 —
    // 빈 프롬프트는 세션에서 아무 의미 없는 턴만 태운다.
    if (!source.text.trim()) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        enabled: false, status: 'error', pendingCommandId: undefined, pendingCompactCommandId: undefined,
        nextRunAt: undefined, lastError: source.error ?? 'loop command is empty',
      });
      logger.warn(`[session-loop] empty command, loop stopped sub=${subAgentId}`);
      return false;
    }
    // §5.5 #17-11 ⑫(g) — 켠 규약만 순수 모듈이 붙인다(아무것도 안 켰으면 원문 그대로).
    const text = composeLoopRoundText({
      command: source.text,
      round,
      ...(loop.mode === 'count' && loop.total ? { total: loop.total } : {}),
      ...(loop.progressFile ? { progressFile: loop.progressFile } : {}),
      oneTaskPerRound: loop.oneTaskPerRound,
      commitEachRound: loop.commitEachRound,
    });

    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-loop${round}`,
      text,
      timestamp: Date.now(),
      subAgentId,
      status: 'queued',
      sessionLoopRound: round,
    };
    queue.push(cmd);
    graphManager.recordSkillUsageFromCommandText(sessionId, cmd.text);
    clearSessionLoopTimer(subAgentId);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'running',
      pendingCommandId: cmd.id,
      pendingCompactCommandId: undefined,
      lastRunAt: cmd.timestamp,
      nextRunAt: undefined,
      // §5.5 #17-11 ⑫(a) — 벽시계 상한의 기준점. 사이클 첫 회차에서만 찍힌다.
      ...(loop.cycleStartedAt === undefined ? { cycleStartedAt: cmd.timestamp } : {}),
      ...(source.error !== undefined ? { lastError: source.error } : {}),
    });
    logger.info(
      `[session-loop] iteration agent=${loop.agentId} sub=${subAgentId} n=${loop.completed + 1}` +
      `${loop.mode === 'count' ? `/${loop.total ?? '?'}` : '/∞'}`,
    );
    processNextCommand(sessionId);
    return true;
  }

  /** 루프가 붙은 에이전트의 프로젝트 루트(계획 파일을 읽는 자리). 모르면 `null`. */
  function sessionLoopRoot(loop: SessionLoop): string | null {
    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    return sessionId ? graphManager.getAgentCwd(sessionId) ?? null : null;
  }

  /**
   * §5.19 (J) ④ 릴레이 — 승인한 계획을 세션 루프로 돌린다(회차마다 `/clear` · 오류에도 계속 · 계획에 남은 항목이 0 이면 끝).
   * 회차 본문이 "한 항목만"을 이미 말하므로 루프의 한-회차-한-일 규칙은 겹쳐 싣지 않는다.
   */
  function startLocalRelayLoop(agentId: string, subAgentId: string, req: RelayLoopRequest): boolean {
    if (!subAgentManager.getSub(subAgentId)) return false;
    const prev = graphManager.getSessionLoop(subAgentId);
    const now = Date.now();
    const loop: SessionLoop = {
      agentId,
      subAgentId,
      command: req.command.slice(0, SESSION_LOOP_COMMAND_MAX),
      mode: 'count',
      total: Math.min(Math.max(1, Math.floor(req.total)), SESSION_LOOP_MAX_ITERATIONS),
      completed: 0,
      enabled: true,
      intervalMs: 0,
      stopOnError: false,
      contextMode: 'clear',
      spentCostUsd: 0,
      spentTokens: 0,
      progressFile: req.progressFile,
      oneTaskPerRound: false,
      commitEachRound: false,
      stopWhenChecklistDone: true,
      status: 'waiting',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    clearSessionLoopTimer(subAgentId);
    if (!graphManager.setSessionLoop(loop)) return false;
    fireSessionLoopIteration(subAgentId);
    broadcastSnapshot();
    saveCheckpoint();
    logger.info(`[local-relay] started agent=${agentId} sub=${subAgentId} total=${String(loop.total)}`);
    return true;
  }

  /** §5.19 (J) ④ — 릴레이 없이 승인한 계획의 실행 명령 한 줄을 그 세션 큐에(사용자가 친 것과 같은 길). */
  function enqueueLocalCommand(agentId: string, subAgentId: string, text: string): boolean {
    const sessionId = graphManager.findSessionByAgentId(agentId);
    if (!sessionId || !subAgentManager.getSub(subAgentId)) return false;
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    queue.push({ id: `cmd-${Date.now()}-plan`, text, timestamp: Date.now(), subAgentId, status: 'queued' });
    processNextCommand(sessionId);
    broadcastSnapshot();
    return true;
  }

  const localPlanHooks: LocalPlanHooks = {
    startRelayLoop: (agentId, subAgentId, req) => startLocalRelayLoop(agentId, subAgentId, req),
    enqueueCommand: (agentId, subAgentId, text) => enqueueLocalCommand(agentId, subAgentId, text),
  };

  /**
   * §5.5 #17-11 ⑪·⑫(b) — 회차 사이 컨텍스트 정리 1건 발사(`contextMode ≠ 'none'` 인 루프만). 회차와 같은 큐에 얹는 `QueuedCommand` 한 건이다
   * — 입력창에 `/compact`(요약 유지)·`/clear`(완전 초기화)를 치는 것과 같은 길.
   * 이 명령이 끝나야 다음 회차를 예약하므로 대조용 id 를 남긴다. 큐에 넣었으면 true(못 넣으면 호출자가 곧바로 다음 회차를 예약한다).
   */
  function fireSessionLoopContextReset(subAgentId: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop || !loop.enabled || loop.contextMode === 'none') return false;
    if (!subAgentManager.getSub(subAgentId)) return false;

    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    if (!sessionId) return false;

    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    // 그 탭에 아직 안 끝난 명령이 있으면 압축을 겹쳐 쏘지 않는다(직렬 보장 — 회차 발사와 동일 규약).
    if (queue.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c))) {
      return false;
    }

    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-${loop.contextMode}${loop.completed}`,
      text: loop.contextMode === 'clear' ? SESSION_LOOP_CLEAR_COMMAND : SESSION_LOOP_COMPACT_COMMAND,
      timestamp: Date.now(),
      subAgentId,
      status: 'queued',
    };
    queue.push(cmd);
    // §5.26 (F)(b) — **압축일 때만** 보낸 시각을 적는다. `/clear` 는 `PreCompact` 를 내지 않으므로
    //   여기까지 적으면 영영 오지 않을 것을 기다려 `rejected` 가 상주한다(늑대소년의 정확한 모양).
    if (loop.contextMode !== 'clear') {
      const loopSessionId = subAgentManager.getSub(subAgentId)?.sessionId;
      if (loopSessionId) graphManager.markCompactSent(loopSessionId, Date.now());
    }
    clearSessionLoopTimer(subAgentId);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'running',
      pendingCommandId: undefined,
      pendingCompactCommandId: cmd.id,
      nextRunAt: undefined,
    });
    logger.info(`[session-loop] context ${loop.contextMode} between rounds agent=${loop.agentId} sub=${subAgentId} after=${loop.completed}`);
    processNextCommand(sessionId);
    return true;
  }

  /**
   * §4 — 에이전트가 스스로 요청한 압축의 대기표. `POST /api/agent-compact` 는 턴 도중에 들어와 겹쳐 쏠 수 없으므로,
   * 적어 두었다가 그 턴이 끝나는 자리에서 `maybeCompactAfterTurn` 이 소비한다(Set 이라 여러 번 불러도 한 번만).
   * 런타임 전용 — 재시작으로 잃으면 에이전트가 다음 턴에 다시 부르면 된다.
   */
  const compactRequestedSubs = new Set<string>();

  /**
   * §5.3 #9-1 — 접기로 정해졌으나 아직 안 접은 세션(subAgentId). 적는 자리는 둘(에이전트 요청 · 세션 교대의 선행 압축)이고 여기 적어 두기만 한다 —
   * 실제 압축은 그 세션의 다음 명령이 나가기 직전 `injectSilentPreCompact` 가 조용히 끼운다(사용자가 기다리는 턴 안으로 숨는다).
   * 턴 끝에서 바로 `/compact` 를 큐에 얹지 마라 — 결과를 받은 뒤 아무도 기다리지 않는 시간에 화면이 혼자 2~3분 돈다(실측 압축 1회 평균 150초).
   * 런타임 전용(영속 ❌) — 잃어도 CLI 자동 압축이 창을 지킨다.
   */
  const pendingPreCompact = new Set<string>();
  const compactTables: CompactTables = { afterTurn: compactRequestedSubs, beforeNext: pendingPreCompact };

  /**
   * §4 — 턴이 끝났다. 에이전트가 이번 턴에 압축을 요청(`agentCanCompact`)했으면 `pendingPreCompact` 에 적는다 — 다음 명령 직전 `injectSilentPreCompact` 가 조용한 `/compact` 를 끼운다.
   * ⚠ 문맥 크기·턴 수로 우리가 접지 마라 — 압축 시점은 CLI 가 정한다(§4 CLI 사양 추종 (5)). 여기서 또 재면 같은 대화를 두 번 접는다.
   * 안 적는 자리: 방금 끝난 것이 압축 자신(무한 고리) · 루프가 `contextMode` 로 압축을 맡음(회차 경계에서 두 번 돈다).
   */
  function maybeCompactAfterTurn(cmd: QueuedCommand, sessionId: string): boolean {
    const subAgentId = cmd.subAgentId;
    if (!subAgentId) return false;

    if (!compactRequestedSubs.delete(subAgentId)) return false;
    if (!subAgentManager.getSub(subAgentId)) return false;

    // 압축이 압축을 부르지 않게. 사용자가 직접 친 `/compact` 뒤에도 또 쏘지 않는다.
    const text = cmd.text.trim();
    if (text === AGENT_COMPACT_COMMAND || text === SESSION_LOOP_CLEAR_COMMAND) return false;

    // 루프가 이미 회차 경계 정리를 맡고 있으면 그쪽에 양보한다(두 벌 압축 방지).
    const loop = graphManager.getSessionLoop(subAgentId);
    if (loop?.enabled && loop.contextMode !== 'none') return false;

    if (pendingPreCompact.has(subAgentId)) return false;
    pendingPreCompact.add(subAgentId);
    capSetSize(pendingPreCompact, SESSION_KEYED_MAP_MAX);
    logger.info(`[turn-compact] pending ${AGENT_COMPACT_COMMAND} before next command sub=${subAgentId} by=agent`);
    // `markCompactSent`(§5.26 (F)(b))는 여기서 찍지 않는다 — 아직 안 보냈다. 찍으면 다음 명령 전까지의 조용한 시간을 전부
    //   "보냈는데 `PreCompact` 가 안 온다"(거절)로 읽는다. 찍는 자리는 실제로 끼우는 순간이다.
    // 큐도 두드리지 않는다 — 기다리던 명령은 이 턴이 끝나는 기존 경로가 두드리고, 그 길이 `injectSilentPreCompact` 를 지난다.
    return true;
  }

  /**
   * §5.3 #9-1 (P) — 다음 명령이 나가기 직전 그 앞에 조용한 `/compact` 를 끼운다.
   * `processNextCommand` 가 큐 스냅샷을 뜨기 전에 돌아야 한다 — 뒤에 넣으면 이번 라운드에 안 나가고 사용자 명령이 먼저 실린다.
   * 끼우지 않는 자리: sub 가 이미 도는 중(그 턴이 끝나면 다시 지난다) · 앞에 설 명령이 내부 슬래시 명령(압축 앞 압축은 낭비) ·
   * 기다리는 명령이 없음(표식은 남아 다음 명령을 기다린다 — 더 안 쓰면 압축도 안 돈다).
   */
  function injectSilentPreCompact(queue: QueuedCommand[], sessionId: string): void {
    if (pendingPreCompact.size === 0) return;
    // 자리 판정은 shared 순수 함수가 소유한다(시험이 같은 함수를 부른다 — §5.3 #9-1 (P)).
    const { slots, drop } = planSilentPreCompact(queue, pendingPreCompact);
    for (const subAgentId of drop) pendingPreCompact.delete(subAgentId);
    // `slots` 는 index 내림차순 — 뒤에서부터 넣어야 앞 자리가 안 밀린다.
    for (const slot of slots) {
      pendingPreCompact.delete(slot.subAgentId);
      queue.splice(slot.index, 0, {
        id: `cmd-${Date.now()}-precompact`,
        text: AGENT_COMPACT_COMMAND,
        timestamp: Date.now(),
        subAgentId: slot.subAgentId,
        status: 'queued',
        // §5.5 #17-18 — 자기 턴(`wait`)으로 나간다. 합치기면 `absorbMergeFollowUps` 가 이 압축을 base 로 뒤에 선 사용자 명령을 흡수하고 큐에서 지워,
        //   CLI 가 맨 앞 `/compact` 만 읽고 그 턴의 사용자 명령이 통째로 사라진다. `followUpMerge` 쪽에도 같은 가드가 있다 — 둘 다 둔다.
        dispatchMode: 'wait',
        // §5.3 #9-1 (P) — 화면에는 그리지 않는다. 실행 경로는 다른 명령과 완전히 같다.
        silent: true,
      });
      // §5.26 (F)(b) — **이제** 보낸다. 이 줄이 없으면 CLI 가 명령을 거절해도(2.1.263 은
      //   `is_error: false` 로 돌려준다) 로그만 남아 성공처럼 지나간다.
      //   키는 CLI 세션 UUID 다(`subAgentId` 아님 — §5.26 (I)(c) "두 id 를 맞대지 않는다").
      const compactSessionId = subAgentManager.getSub(slot.subAgentId)?.sessionId;
      if (compactSessionId) graphManager.markCompactSent(compactSessionId, Date.now());
      // §5.3 #9-1 (P)(b) — 이 순간부터 사용자에게는 뒤에 선 명령이 도는 턴이다. 탭·세션 목록·명령 센터가
      //   읽는 "마지막 명령"도 그 명령의 글이어야 한다(압축의 `execute` 는 이 칸을 건드리지 않는다).
      const heir = queue[slot.index + 1];
      if (heir && heir.id === slot.beforeCommandId) subAgentManager.noteLastCommand(slot.subAgentId, heir.text);
      logger.info(`[turn-compact] injected silent ${AGENT_COMPACT_COMMAND} ahead of ${slot.beforeCommandId} sub=${slot.subAgentId} session=${sessionId}`);
    }
  }

  /** §5.26 (P) 조건 8 — 교대가 실패한 마커. 같은 압축으로 다시 시도하지 않는다(다음 압축의 새 마커는 다시 본다). 런타임 전용. */
  const rolloverFailedMarkers = new Set<string>();
  /** §5.26 (P) 조건 4-c — 교대를 위해 선행 압축을 건 마커(탭 → 마커 id). 같은 꼬리로 두 번 걸지 않는다. 런타임 전용. */
  const rolloverPreCompactMarkers = new Map<string, string>();

  /** (P) 조건 4-b·4-c 재료 — 파일을 읽는 두 판정은 `planSessionRollover` 가 앞 조건을 다 본 뒤에만 부른다(한 번 읽고 기억). */
  function rolloverProbes(subAgentId: string, marker: { id: string } | undefined, transcriptPath: string): Pick<SessionRolloverInput, 'summaryReadable' | 'tailAfterSummary' | 'preCompactForMarker'> {
    const from = { markerId: marker?.id ?? '', transcriptPath };
    let readable: boolean | undefined;
    let tail: RolloverTail | undefined;
    const asked = marker && rolloverPreCompactMarkers.get(subAgentId) === marker.id;
    return {
      summaryReadable: () => (readable ??= marker ? graphManager.rolloverSummaryReadable(from) : false),
      tailAfterSummary: () => (tail ??= graphManager.rolloverTailAfterSummary(from)),
      preCompactForMarker: !asked ? 'none' : pendingPreCompact.has(subAgentId) ? 'pending' : 'tried',
    };
  }

  /**
   * §5.26 (P) ① — 압축이 건강하게 끝난 직후 큰 대화록이면 다음 명령을 새 CLI 세션으로 보낸다(탭·대화는 그대로).
   * 조건 판정은 shared `planSessionRollover` 한 곳. 스위치를 끈 세션은 첫 줄에서 돌아가 종전 경로와 같다.
   * `injectSilentPreCompact` 보다 먼저 돈다 — 교대가 서면 끼우려던 압축은 필요 없다(새 세션은 비어 있다).
   */
  function maybeBeginSessionRollover(queue: QueuedCommand[], sessionId: string): void {
    const agent = graphManager.getAgentBySession(sessionId);
    if (!agent?.customCreated) return;
    const agentConfig = graphManager.getAgentConfig(agent.id);
    const sw = resolveSessionRollover(agentConfig, appStateGetTokenSaver());
    if (!sw.enabled) return;
    const headlessClaude = !agentConfig?.provider && agentConfig?.executionMode !== 'interactive-terminal';
    const cwd = graphManager.getAgentCwd(sessionId);
    if (!cwd) return;

    const queueBusy = new Set<string>();
    for (const c of queue) {
      if (!c.subAgentId) continue;
      if (c.status === 'executing' || isLiveFollowUpPending(c.id) || isLockedLiveFollowUpRecord(c)) queueBusy.add(c.subAgentId);
    }
    const seen = new Set<string>();
    for (const head of queue) {
      if (head.status !== 'queued' || head.dispatchMode === 'steer' || !head.subAgentId) continue;
      if (seen.has(head.subAgentId)) continue;
      seen.add(head.subAgentId);
      const sub = subAgentManager.getSub(head.subAgentId);
      if (!sub?.sessionId || sub.rolloverFrom || sub.agentViewShort) continue;
      const transcriptPath = getSessionJsonlPath(cwd, sub.sessionId);
      const transcriptBytes = ledgerFileSize(transcriptPath);
      // 큰 대화록일 때만 마커를 읽고 그 자리 대조까지 한다 — 작은 세션은 매 턴 여기서 끝난다.
      if (transcriptBytes === null || transcriptBytes < sw.thresholdBytes) continue;
      let marker = graphManager.latestCompactMarker(sub.sessionId);
      if (marker && !marker.outcome && !marker.ledgerBriefedAt && !marker.snapshot) {
        marker = graphManager.settleCompactOutcomeNow(sub.sessionId) ?? marker;
      }
      const blockers = subAgentManager.rolloverBlockers(sub.id);
      const plan = planSessionRollover({
        switch: sw,
        headlessClaude,
        transcriptBytes,
        marker: marker ?? null,
        busy: blockers.busy || queueBusy.has(sub.id),
        nextIsSlash: isSlashCommandText(head.text ?? ''),
        liveBackgroundWork: blockers.liveBackgroundWork,
        recoverySourceOn: isContextSourceOn(
          graphManager.getContextOverrides(),
          { projectKey: graphManager.getAgentProjectName(agent.id), agentId: agent.id, subAgentId: sub.id },
          CONTEXT_SOURCE_IDS.compactRecovery,
        ),
        failedBefore: marker ? rolloverFailedMarkers.has(marker.id) : false,
        ...rolloverProbes(sub.id, marker, marker?.transcriptPath || transcriptPath),
      });
      if (!plan.roll && plan.reason === 'mid-turn-compact' && marker) {
        // 조건 4-c — 턴 경계 압축을 이 명령 앞에 한 번 끼운다(§5.3 #9-1 (P) 조용한 선행 압축 그대로). 그 압축이 정상 확인되면 다음 명령에서 교대한다.
        pendingPreCompact.add(sub.id);
        capSetSize(pendingPreCompact, SESSION_KEYED_MAP_MAX);
        rolloverPreCompactMarkers.set(sub.id, marker.id);
        capMapSize(rolloverPreCompactMarkers, SESSION_KEYED_MAP_MAX);
        logger.info(`[session-rollover] sub=${sub.id} marker=${marker.id} compacted mid-turn — turn-boundary compact first`);
        continue;
      }
      if (!plan.roll || !marker) continue;
      const fromSid = sub.sessionId;
      const begun = subAgentManager.beginRollover(sub.id, {
        sessionId: fromSid,
        markerId: marker.id,
        transcriptPath: marker.transcriptPath || transcriptPath,
        at: Date.now(),
      });
      if (!begun) continue;
      pendingPreCompact.delete(sub.id);
      rolloverPreCompactMarkers.delete(sub.id);
      logger.info(`[session-rollover] sub=${sub.id} from=${fromSid} bytes=${transcriptBytes} marker=${marker.id}`);
      scheduleCheckpoint();
    }
  }

  /** §7.23 ⑤ 교대 상태 한 줄 — `maybeBeginSessionRollover` 와 같은 재료로 판정만 한다(교대를 걸지 않는다). 모르는 탭이면 `null`. */
  function sessionRolloverStatusFor(subAgentId: string): SessionRolloverStatus | null {
    const sub = subAgentManager.getSub(subAgentId);
    if (!sub) return null;
    const agentSessionId = graphManager.findSessionByAgentId(sub.parentAgentId);
    const agent = agentSessionId ? graphManager.getAgentBySession(agentSessionId) : undefined;
    const agentConfig = graphManager.getAgentConfig(sub.parentAgentId);
    const cwd = agentSessionId ? graphManager.getAgentCwd(agentSessionId) : undefined;
    const queue = agentSessionId ? commandQueues.get(agentSessionId) ?? [] : [];
    const mine = queue.filter((c) => c.subAgentId === sub.id);
    const head = mine.find((c) => c.status === 'queued' && c.dispatchMode !== 'steer');
    const blockers = subAgentManager.rolloverBlockers(sub.id);
    return describeSessionRollover({
      sessionId: sub.sessionId ?? '',
      rolling: Boolean(sub.rolloverFrom),
      agentConfig,
      tokenSaver: appStateGetTokenSaver(),
      ownTab: Boolean(agent?.customCreated) && !sub.agentViewShort,
      transcriptBytes: (sid) => (cwd ? ledgerFileSize(getSessionJsonlPath(cwd, sid)) : null),
      latestMarker: (sid) => graphManager.latestCompactMarker(sid) ?? null,
      busy: blockers.busy || mine.some((c) => c.status === 'executing' || isLiveFollowUpPending(c.id) || isLockedLiveFollowUpRecord(c)),
      nextIsSlash: head ? isSlashCommandText(head.text ?? '') : false,
      liveBackgroundWork: blockers.liveBackgroundWork,
      recoverySourceOn: isContextSourceOn(
        graphManager.getContextOverrides(),
        { projectKey: graphManager.getAgentProjectName(sub.parentAgentId), agentId: sub.parentAgentId, subAgentId: sub.id },
        CONTEXT_SOURCE_IDS.compactRecovery,
      ),
      failedBefore: (markerId) => rolloverFailedMarkers.has(markerId),
      probes: (marker) => rolloverProbes(
        sub.id,
        marker ?? undefined,
        marker?.transcriptPath || (cwd && sub.sessionId ? getSessionJsonlPath(cwd, sub.sessionId) : ''),
      ),
    });
  }

  /** 다음 회차 예약. delay 0 이면 즉시 발사, 아니면 타이머 + `nextRunAt` 표기(스윕이 안전망). */
  function scheduleSessionLoop(subAgentId: string, delayMs: number): void {
    clearSessionLoopTimer(subAgentId);
    const wait = Math.min(Math.max(0, delayMs), SESSION_LOOP_MAX_INTERVAL_MS);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'waiting',
      pendingCommandId: undefined,
      pendingCompactCommandId: undefined,
      nextRunAt: Date.now() + wait,
    });
    if (wait <= 0) {
      fireSessionLoopIteration(subAgentId);
      return;
    }
    const timer = setTimeout(() => {
      sessionLoopTimers.delete(subAgentId);
      if (fireSessionLoopIteration(subAgentId)) {
        broadcastSnapshot();
        saveCheckpoint();
      }
    }, wait);
    sessionLoopTimers.set(subAgentId, timer);
  }

  /** 루프 정지(설정은 남기고 끄기만). 사용자 중지·세션 중지·전체 중지 공용. */
  function stopSessionLoop(subAgentId: string, status: SessionLoop['status'], lastError?: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop) return false;
    clearSessionLoopTimer(subAgentId);
    if (!loop.enabled && loop.status === status) return false;
    graphManager.updateSessionLoop(subAgentId, {
      enabled: false,
      status,
      pendingCommandId: undefined,
      pendingCompactCommandId: undefined,
      nextRunAt: undefined,
      ...(lastError !== undefined ? { lastError } : {}),
    });
    // §5.5 #17-11 ⑦·⑧ — 정지도 종료다. 버블 완료 판정을 같은 틱에 당겨 한 스냅샷에 싣는다.
    graphManager.recomputeCustomAgentStatus(loop.agentId);
    return true;
  }

  /** 한 에이전트의 모든 루프 정지 (전체 중지). 멈춘 개수. */
  function stopSessionLoopsForAgent(agentId: string): number {
    let n = 0;
    for (const loop of graphManager.getSessionLoopsForAgent(agentId)) {
      if (stopSessionLoop(loop.subAgentId, 'stopped')) n++;
    }
    return n;
  }

  /**
   * 완료된 명령 1건을 루프 진행에 반영. `setOnComplete` 가 아카이브로 옮기기 전에 호출한다.
   * `pendingCommandId` 가 일치하는 회차만 인정 — 사용자가 중간에 직접 보낸 명령이 회차로
   * 오인 계수되지 않는다.
   */
  // §5.5 #17-35 — 검증(Verify). 기존 세션 큐가 양 엔진을 실행하고, 검수는 앱 소유 도구의 실제 조작·검사·PNG 기록으로 판정한다.
  // 대상 없는 구형 이력은 아래 완료 경로에서 기존 판정 파서로 읽는다.

  /**
   * 이 에이전트에 실어 보낼 실행법을 고른다: 우리 레시피 → 기록된 스킬 → 없음.
   *
   * 순서에 뜻이 있다 — 우리가 **구조화해 들고 있는** `PlayRecipe` 가 가장 정확하고(포트·URL까지 안다),
   * 그다음이 `/verify` 자신이 적어 둔 파일이며, 둘 다 없을 때만 스킬에게 맡긴다.
   */
  function resolveVerifyRecipe(agentId: string, projectName: string): VerifyRecipeInfo {
    try {
      const bubbles = (graphManager.getSnapshot().playBubbles ?? []).filter((b) => b.projectName === projectName);
      // 지금 실제로 떠 있는 것(주소를 아는 것)을 먼저 본다 — 가장 확실한 사실이다.
      const ranked = [...bubbles].sort((a, b) => {
        const score = (x: typeof a): number => (x.status === 'running' && x.url ? 2 : x.recipe ? 1 : 0);
        return score(b) - score(a);
      });
      for (const b of ranked) {
        const r = b.recipe;
        if (!r && !b.url) continue;
        const info = summarizePlayRecipe({
          kind: r?.kind === 'static' ? 'static' : 'command',
          ...(r?.command ? { command: r.command } : {}),
          ...(r?.cwd ? { cwd: r.cwd } : {}),
          ...(r?.root ? { root: r.root } : {}),
          ...(b.port ?? r?.port ? { port: (b.port ?? r?.port) as number } : {}),
          ...(b.url ? { url: b.url } : {}),
          ...(r?.openPath ? { openPath: r.openPath } : {}),
          ...(r?.label ? { label: r.label } : {}),
        });
        if (info.source === 'play-recipe') return info;
      }
    } catch (err) {
      logger.warn(`[verify] play recipe lookup failed agent=${agentId}`, err);
    }

    // `/verify` 가 스스로 적어 둔 레시피가 이미 있으면 **존재만 알린다** — 읽지도 고치지도 않는다.
    const root = graphManager.getProjectPathForAgent(agentId);
    if (root) {
      try {
        if (fs.existsSync(path.join(root, ...VERIFY_RECORDED_SKILL_PATH.split('/')))) return recordedSkillRecipe();
      } catch { /* 접근 불가면 없는 것으로 본다 — 검증을 막을 이유가 아니다 */ }
    }
    return NO_RECIPE;
  }

  // ─── §5.5 #17-35 ⑨ — 시연 프레임 파일 (디스크는 여기서만 만진다) ───

  /**
   * 그 시연의 프레임 폴더 절대 경로. 프로젝트를 못 찾으면 null(=그림 없이 절차만 실린다).
   *
   * 레코드에는 상대 경로만 담는다(⑨-3) — 절대 경로를 박아 두면 프로젝트를 다른 경로로 옮긴
   * 순간 전부 깨지고, 그 사실이 검증을 실제로 보낼 때까지 드러나지 않는다.
   */
  function demoFramesDir(agentId: string, demoId: string): string | null {
    const root = graphManager.getProjectPathForAgent(agentId);
    if (!root) return null;
    return path.join(root, '.vibisual', VERIFICATION_DEMO_DIR, demoId);
  }

  /**
   * 시연의 프레임을 있는 자리 그대로 가리킨다(⑨-4) — 경로 + 클립 안 시각.
   * 사본을 뜨지 않는다 — 첨부는 지워지지 않고 프레임 경로는 프롬프트 본문으로 나가므로, 사본은 검증마다 못 쓰는 그림만 쌓는다(§9).
   * 원본은 시연 레코드와 수명이 같다(`removeDemoFrames` 가 유일한 회수 지점).
   * 실제로 없는 파일이 하나라도 있으면 시작을 거절한다 — 원래 시연을 줄인 채 판정하면 안 된다.
   */
  function demoFrameRefsForCommand(demo: VerificationDemo): ReturnType<typeof resolveVerificationDemoFrames> {
    return resolveVerificationDemoFrames(demo, demoFramesDir(demo.agentId, demo.id), fs.existsSync);
  }

  /** 시연 하나의 프레임 폴더를 통째로 지운다(레코드가 사라지면 그림도 함께 사라진다). */
  function removeDemoFrames(demo: VerificationDemo): void {
    const dir = demoFramesDir(demo.agentId, demo.id);
    if (!dir) return;
    try {
      fs.rmSync(dir, { recursive: true, force: true });
    } catch (err) {
      // 실패해도 레코드는 이미 지워졌다 — 남은 폴더는 고아 파일일 뿐 화면에 영향이 없다.
      logger.warn(`[verify] demo frames rm failed (${demo.id}): ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * 검증 한 건을 그 탭 큐에 넣는다. 실패 사유는 호출자(REST)가 사용자에게 그대로 돌려준다.
   *
   * 겹쳐 쏘지 않는다 — 그 탭에 안 끝난 명령(사용자가 직접 보낸 것 포함)이 있으면 거절한다.
   * 검증은 앱을 띄우는 일이라 같은 탭에서 둘이 동시에 돌면 서로의 포트를 밟는다.
   */
  const verificationAutomation = new VerificationAutomationService({
    findRun: (id) => graphManager.findVerificationRun(id),
    updateRun: (id, patch) => graphManager.updateVerificationRun(id, patch),
    projectRoot: (agentId) => graphManager.getProjectPathForAgent(agentId),
    isCommandActive: (run) => {
      const sessionId = graphManager.findSessionByAgentId(run.agentId);
      const cmd = sessionId ? commandQueues.get(sessionId)?.find((c) => c.id === run.pendingCommandId && c.subAgentId === run.subAgentId) : undefined;
      return cmd?.status === 'executing';
    },
    changed: () => { broadcastSnapshot(); saveCheckpoint(); },
  });

  async function startVerificationRun(
    agentId: string, subAgentId: string, focus?: string, demoId?: string,
    selectedTarget?: VerificationTarget, expected?: string,
  ): Promise<{ ok: true; run: VerificationRun } | { ok: false; error: string }> {
    const demo = demoId ? graphManager.findVerificationDemo(demoId) : undefined;
    const scopeError = verificationScopeError({ agentId, subAgentId, sub: subAgentManager.getSub(subAgentId), demoId, demo });
    if (scopeError) return { ok: false, error: scopeError };
    if (graphManager.getActiveVerificationRun(subAgentId)) return { ok: false, error: 'already-running' };
    const sessionId = graphManager.findSessionByAgentId(agentId);
    if (!sessionId) return { ok: false, error: 'session-not-found' };
    if (!graphManager.getProjectPathForAgent(agentId)) return { ok: false, error: 'project-not-found' };
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    const busy = (): boolean => queue!.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c));
    if (busy()) return { ok: false, error: 'session-busy' };
    const target = selectedTarget ?? parseVerificationTarget(demo?.target);
    if (!target) return { ok: false, error: 'verification-target-required' };
    const adapter = getVerificationAutomationAdapter();
    if (!adapter) return { ok: false, error: 'verification-tools-unavailable' };
    const helper = hookHandlerPath ?? codexHookContext?.handlerPath;
    if (!helper || !fs.existsSync(path.join(path.dirname(helper), 'verification-tools.mjs')) || !getAppNodeRuntime().nodeBin) return { ok: false, error: 'verification-bridge-unavailable' };
    const demoFrames = demo ? demoFrameRefsForCommand(demo) : { ok: true as const, frames: [] };
    if (!demoFrames.ok) return { ok: false, error: demoFrames.error };
    const timestamp = Date.now();
    const runId = 'ver-' + timestamp + '-' + randomUUID().slice(0, 8);
    const cmdId = 'cmd-' + timestamp + '-verify-' + randomUUID().slice(0, 8);
    const run: VerificationRun = {
      id: runId, agentId, subAgentId, projectName: graphManager.getAgentProjectName(agentId) ?? '',
      target, focus: focus?.trim().slice(0, VERIFICATION_FOCUS_MAX),
      expected: (expected?.trim() || demo?.expected)?.slice(0, VERIFICATION_DEMO_EXPECTED_MAX),
      recipeSource: target.kind === 'browser' ? 'play-recipe' : 'none',
      recipeLabel: target.kind === 'browser' ? target.url : target.sourceName,
      ...(demo ? { demoId: demo.id, demoLabel: demo.label, procedure: structuredClone(demo.steps), requiredSteps: demo.steps.length } : {}),
      status: 'running', verdict: 'unknown', attempts: [], toolEvents: [], evidence: [],
      commandId: cmdId, pendingCommandId: cmdId, startedAt: timestamp,
    };
    // Reserve the session before awaiting the OS; simultaneous starts cannot open two targets.
    const previous = graphManager.getVerificationRuns(subAgentId);
    graphManager.addVerificationRun(run);
    for (const evicted of previous) if (!graphManager.findVerificationRun(evicted.id)) verificationAutomation.remove(evicted);
    try {
      const available = await adapter.probe(target);
      if (!available.available) throw new Error(available.reason || 'verification-target-unavailable');
      if (busy()) throw new Error('session-busy');
      if (graphManager.findVerificationRun(runId)?.status !== 'running') throw new Error('verification-stopped');
      await verificationAutomation.open(run, demoFrames.frames.map((f) => f.path));
      if (busy()) throw new Error('session-busy');
      if (graphManager.findVerificationRun(runId)?.status !== 'running') throw new Error('verification-stopped');
      const command: QueuedCommand = {
        id: cmdId, text: buildVerificationAutomationPrompt(run, demo, demoFrames.frames.map((f) => f.path)),
        timestamp, subAgentId, status: 'queued',
        ...(demoFrames.frames.length ? { attachments: demoFrames.frames.map((f) => f.path) } : {}),
      };
      queue.push(command);
      processNextCommand(sessionId);
      return { ok: true, run: graphManager.findVerificationRun(runId) ?? run };
    } catch (error) {
      verificationAutomation.close(runId);
      const reason = error instanceof Error ? error.message : String(error);
      const finishedAt = Date.now();
      const current = graphManager.findVerificationRun(runId);
      if (current?.status === 'running') graphManager.updateVerificationRun(runId, { status: 'error', verdict: 'unknown', reason, finishedAt, durationMs: finishedAt - timestamp, pendingCommandId: undefined });
      broadcastSnapshot(); saveCheckpoint();
      return { ok: false, error: reason };
    }
  }

  /**
   * 완료된 명령 1건을 검증에 반영. `setOnComplete` 가 아카이브로 옮기기 전에 호출한다.
   *
   * `pendingCommandId` 대조로 **그 검증이 낸 명령만** 인정한다 — 사용자가 중간에 직접 보낸 명령이
   * 검증 결과로 오인되지 않는다(루프의 같은 규약).
   */
  function advanceVerificationRun(cmd: QueuedCommand): void {
    if (!cmd.subAgentId) return;
    const run = graphManager.getVerificationRuns(cmd.subAgentId).find((r) => r.pendingCommandId === cmd.id);
    if (!run) return;
    if (run.target) {
      if (typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]')) {
        verificationAutomation.close(run.id);
        const finishedAt = Date.now();
        graphManager.updateVerificationRun(run.id, { status: 'stopped', verdict: 'unknown', pendingCommandId: undefined, finishedAt, durationMs: finishedAt - run.startedAt });
      } else {
        verificationAutomation.finish(run.id, 'held', cmd.status === 'error' ? String(cmd.result ?? 'Agent execution failed.') : 'The agent ended without finalizing its evidence-based verdict.');
      }
      return;
    }

    const finishedAt = Date.now();
    const base = {
      pendingCommandId: undefined,
      finishedAt,
      durationMs: Math.max(0, finishedAt - run.startedAt),
    };

    // 사람이 [중지]로 끊은 턴은 통과도 실패도 아니다 — 판정을 지어내지 않는다.
    if (typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]')) {
      graphManager.updateVerificationRun(run.id, { ...base, status: 'stopped', verdict: 'unknown' });
      return;
    }
    if (cmd.status === 'error') {
      graphManager.updateVerificationRun(run.id, {
        ...base,
        status: 'error',
        verdict: 'unknown',
        ...(typeof cmd.result === 'string' ? { reason: cmd.result.slice(0, VERIFICATION_REASON_MAX) } : {}),
      });
      return;
    }

    const parsed = parseVerificationVerdict(typeof cmd.result === 'string' ? cmd.result : '');
    graphManager.updateVerificationRun(run.id, {
      ...base,
      status: 'done',
      verdict: parsed.verdict,
      ...(parsed.reason ? { reason: parsed.reason } : {}),
      attempts: parsed.attempts,
    });
    logger.info(
      `[verify] ${parsed.verdict} agent=${run.agentId} sub=${cmd.subAgentId} attempts=${parsed.attempts.length}`,
    );
  }

  /**
   * §4 API 크레딧 — 한도로 멈춘 헤드리스 명령을 다른 결제 경로로 한 번 잇는다(설정 `autoContinue`, 기본 켬).
   * - 구독 한도로 멈췄고(§5.5 #17-47 표식이 이 명령 시작 뒤) 지금 판정이 크레딧 → 크레딧으로. 크레딧 실행이 거절됐고(`creditCap` — 잔액 부족·월 지출 한도) 구독이 살아 있음 → 구독으로.
   * 원래 명령은 다시 보내지 않고 이어가기 지시(`API_CREDIT_CONTINUE_PROMPT`)만 같은 세션에 넣는다. 이어가기가 다시 멈추면 또 잇지 않는다(`autoContinueOf`).
   * 사용자가 끊은 턴·다른 엔진은 잇지 않고, 그 탭에 기다리거나 도는 명령이 있으면 넣지 않는다(직렬 보장).
   */
  function maybeAutoContinueOnQuota(cmd: QueuedCommand, queue: QueuedCommand[]): boolean {
    if (!cmd.subAgentId || cmd.autoContinueOf || cmd.silent) return false;
    if (typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]')) return false;
    const sub = subAgentManager.getSub(cmd.subAgentId);
    if (!sub) return false;
    // 코덱스는 OpenAI 판(§4 OpenAI 비즈니스 크레딧), 로컬은 이 축 밖.
    const provider = graphManager.getAgentConfig(sub.parentAgentId)?.provider;
    if (provider && provider.kind !== 'codex-cli') return false;
    const credits = provider ? openaiCreditService : apiCreditService;
    const settings = credits.settings();
    if (!settings.enabled || !settings.autoContinue) return false;
    const startedAt = cmd.startedAt ?? cmd.timestamp;
    const bySubscription = cmd.billingRoute !== 'credits' && !!sub.usageLimit && sub.usageLimit.at >= startedAt;
    const byCredits = cmd.billingRoute === 'credits' && cmd.error?.code === 'creditCap';
    if (!bySubscription && !byCredits) return false;
    const next = credits.decide();
    if (bySubscription && next.route !== 'credits') return false;
    if (byCredits && (next.route !== 'subscription' || credits.subscriptionState().exhausted)) return false;
    if (queue.some((c) => c.subAgentId === cmd.subAgentId && isUnfinishedQueuedCommand(c))) return false;
    queue.push({
      id: `cmd-${Date.now()}-autocontinue`,
      text: API_CREDIT_CONTINUE_PROMPT,
      timestamp: Date.now(),
      subAgentId: cmd.subAgentId,
      status: 'queued',
      autoContinueOf: cmd.id,
    });
    logger.info(`${provider ? '[openai-credit]' : '[api-credit]'} auto-continue sub=${cmd.subAgentId} after cmd=${cmd.id} (${bySubscription ? 'subscription limit → credits' : 'credit cap → subscription'})`);
    return true;
  }

  function advanceSessionLoop(cmd: QueuedCommand): void {
    if (!cmd.subAgentId) return;
    const subAgentId = cmd.subAgentId;
    const loop = graphManager.getSessionLoop(subAgentId);
    // §5.19 (J) ④ — 릴레이 루프면 끝날 때 계획 상태를 맞추고(남은 것이 없으면 done), 도는 동안은 진행 숫자를 갱신한다.
    const relayRoot = loop?.stopWhenChecklistDone ? sessionLoopRoot(loop) : null;
    const relayEnded = (): void => {
      if (!relayRoot) return;
      onRelayEnded(relayRoot, subAgentId);
      subAgentManager.refreshLocalPlanFor(subAgentId, relayRoot);
    };

    // §5.5 #17-11 ⑪ — 회차 사이에 끼워 넣은 압축이 끝났다. 압축은 회차가 아니므로 `completed` 를
    //   올리지 않고, 실패해도 루프를 죽이지 않는다(`stopOnError` 는 사용자 명령의 실패에만 적용).
    //   단 사용자가 그 압축을 [중지]로 끊었으면 ③ 규칙대로 루프도 함께 멈춘다.
    if (loop && loop.pendingCompactCommandId === cmd.id) {
      // §5.5 #17-11 ⑫(a) — 정리 명령도 토큰을 쓴다. 예산은 실제로 나간 것을 전부 센다.
      const usage = accrueSessionLoopUsage(loop, cmd);
      const stoppedCompact = typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]');
      if (stoppedCompact) {
        clearSessionLoopTimer(subAgentId);
        graphManager.updateSessionLoop(subAgentId, {
          enabled: false, status: 'stopped', pendingCommandId: undefined,
          pendingCompactCommandId: undefined, nextRunAt: undefined, ...usage,
        });
        logger.info(`[session-loop] stopped by user during context reset sub=${subAgentId}`);
        relayEnded();
      // §5.5 #17-11 ⑦·⑧ — 루프가 꺼진 자리에서 버블 완료 판정을 **같은 틱에** 당긴다. 늦게 실리면
      //   클라가 「루프 종료」와 「버블 완료」를 서로 다른 스냅샷에서 보고 같은 종료를 두 번 알린다.
      graphManager.recomputeCustomAgentStatus(loop.agentId);
        return;
      }
      if (cmd.status === 'error') {
        logger.warn(`[session-loop] context reset failed (loop continues) sub=${subAgentId}`);
      }
      graphManager.updateSessionLoop(subAgentId, { pendingCompactCommandId: undefined, ...usage });
      scheduleSessionLoop(subAgentId, loop.intervalMs);
      return;
    }

    if (!loop || loop.pendingCommandId !== cmd.id) return;

    const completed = loop.completed + 1;
    // §5.5 #17-11 ⑫(a) — 이 회차가 쓴 토큰·추정 비용을 누적에 더한다(정지 갈래에도 함께 실어야
    //   "멈춘 시점까지 얼마 썼는지"가 화면에 남는다).
    const usage = accrueSessionLoopUsage(loop, cmd);
    const stoppedByUser = typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]');
    const failed = cmd.status === 'error';
    const errText = failed && typeof cmd.result === 'string' ? cmd.result.slice(0, 300) : undefined;

    // 사용자가 그 회차를 끊었으면 루프도 끝 — "중지를 눌렀는데 다음 명령이 또 나간다"를 만들지 않는다.
    if (stoppedByUser) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'stopped', pendingCommandId: undefined, nextRunAt: undefined, ...usage,
      });
      logger.info(`[session-loop] stopped by user sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    if (failed && loop.stopOnError) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'error', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText ?? 'error', ...usage,
      });
      logger.warn(`[session-loop] stopped on error sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    // §5.19 (J) ② — 계획에 남은 항목이 0 이면 모델이 뭐라 하든 끝이다(완료 판정을 모델 밖에서).
    if (relayRoot && loop.progressFile && checklistFileDone(relayRoot, loop.progressFile)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'done', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText, ...usage,
      });
      logger.info(`[session-loop] checklist done sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    if (loop.mode === 'count' && completed >= (loop.total ?? 0)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'done', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText, ...usage,
      });
      logger.info(`[session-loop] done sub=${subAgentId} completed=${completed}/${loop.total}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    // §5.5 #17-11 ⑫(a) — 예산 판정은 **회차 경계에서만**. 돌던 회차는 끝까지 돌려 보내고,
    //   다음 회차를 내지 않는 방식으로 멈춘다(작업 중간에 잘리는 것이 더 나쁘다).
    const overBudget = sessionLoopBudgetExceeded(loop, usage.spentTokens, usage.spentCostUsd);
    if (overBudget) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'budget', pendingCommandId: undefined,
        pendingCompactCommandId: undefined, nextRunAt: undefined, lastError: errText, ...usage,
      });
      logger.info(`[session-loop] budget reached sub=${subAgentId} completed=${completed} (${overBudget})`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    graphManager.updateSessionLoop(subAgentId, { completed, lastError: errText, ...usage });
    if (relayRoot) subAgentManager.refreshLocalPlanFor(subAgentId, relayRoot);
    // §5.5 #17-11 ⑪·⑫(b) — 루프가 계속될 때만 컨텍스트 정리를 끼운다(끝나는 회차 뒤엔 쏘지 않는다 —
    //   위 네 갈래에서 이미 return 했다). 큐에 넣었으면 그 명령이 끝난 뒤 다음 회차를 예약한다.
    if (loop.contextMode !== 'none' && fireSessionLoopContextReset(subAgentId)) return;
    scheduleSessionLoop(subAgentId, loop.intervalMs);
  }

  /**
   * 안전망 스윕 — 타이머가 없어도(서버 재시작 직후, 예약 유실) 예정 시각이 지난 루프를 다시 굴린다.
   * 기존 세션 스캔 주기에 얹으므로 새 폴링 레일 ❌. 발사한 개수를 돌려준다.
   */
  function sweepSessionLoops(): number {
    const now = Date.now();
    let fired = 0;
    for (const loop of graphManager.listSessionLoops()) {
      if (!loop.enabled) continue;
      if (loop.pendingCommandId) {
        // 회차가 아직 도는 중이면 그대로 둔다. 단 그 명령이 큐에서 사라졌다면(사용자가 대기 명령을
        // 지웠거나 pop 했다면) 영원히 기다리게 되므로, 계수 없이 다음 회차로 넘어간다.
        const sessionId = graphManager.findSessionByAgentId(loop.agentId);
        const queue = sessionId ? commandQueues.get(sessionId) : undefined;
        if (queue?.some((c) => c.id === loop.pendingCommandId)) continue;
        graphManager.updateSessionLoop(loop.subAgentId, { pendingCommandId: undefined, status: 'waiting' });
      } else if (loop.pendingCompactCommandId) {
        // §5.5 #17-11 ⑪ — 회차 사이 압축이 도는 중이면 기다린다. 그 명령이 큐에서 사라졌다면
        //   (사용자가 지웠거나 서버가 재시작했다면) 압축을 영원히 기다리지 않고 다음 회차로 넘어간다.
        const sessionId = graphManager.findSessionByAgentId(loop.agentId);
        const queue = sessionId ? commandQueues.get(sessionId) : undefined;
        if (queue?.some((c) => c.id === loop.pendingCompactCommandId)) continue;
        graphManager.updateSessionLoop(loop.subAgentId, { pendingCompactCommandId: undefined, status: 'waiting' });
      } else {
        if (sessionLoopTimers.has(loop.subAgentId)) continue; // 정확 예약이 이미 걸림
        if ((loop.nextRunAt ?? 0) > now) continue;
      }
      if (fireSessionLoopIteration(loop.subAgentId)) fired++;
    }
    return fired;
  }

  // §9 — graph_snapshot 16ms trailing 디바운스: mutation(setOnMutated)마다의 getSnapshot()+broadcast 를 창 1회로 합친다.
  // flush 시점에 getSnapshot() 을 읽어야 한다 — 스케줄 시점에 캡처하면 창 안의 변경이 빠진다.
  // 인라인 직송 broadcast 는 즉시 나가지만 trailing 이 뒤에 최신 상태를 다시 보내므로 stale 덮어쓰기가 없다.
  // 부하 적응형 창 — getSnapshot()+IPC 직렬화는 Electron 메인 스레드에서 돌아, flush 비용이 16ms 를 넘으면 다음 창을 비용 비례로 늘린다(상한 250ms, 경부하면 16ms 로 복귀).
  // [perf-snapshot] 계측은 VIBISUAL_PERF=1 일 때만.
  const PERF_SNAPSHOT = process.env.VIBISUAL_PERF === '1';
  /** §3.7 빠른 길 — 열린 프로젝트 집합이 바뀌면 판본을 올린다(세션이 그 프로젝트의 커스텀 버블에 묶일 수 있다). flush 보다 먼저 선언. */
  let hookPolicyProjectsKey = '';
  const snapshotBroadcast = createSnapshotBroadcastScheduler({
    minDelayMs: WS_BATCH_INTERVAL,
    maxDelayMs: WS_BATCH_INTERVAL_MAX,
    backoffFactor: WS_BATCH_BACKOFF_FACTOR,
    flush: (delayMs: number) => runMainTask('snapshot', () => flushSnapshot(delayMs)),
    onError: (error: unknown): void => { logger.error('[snapshot] broadcast failed', error); },
  });

  /**
   * §4 (첫 실행 온보딩) ③ — "고른 프로젝트 폴더가 없다"로 생성 요청을 돌려보낸다.
   * 서버에서도 막아야 한다 — 이 REST 는 모바일 웹·원격조작·바깥 도구로도 들어와, 화면만 막으면 임시 작업 폴더에 매인 유령 버블이 생긴다.
   * 코드는 shared `NO_PROJECT_FOLDER_ERROR` 한 곳이고, 클라 생성 손잡이는 그 코드를 보고 폴더 선택 게이트를 연다.
   */
  function respondNoProjectFolder(res: express.Response, where: string): void {
    logger.info(`${where}: 열린 프로젝트 폴더가 없어 생성을 거절 — 폴더 선택으로 유도`);
    res.status(409).json({ ok: false, error: NO_PROJECT_FOLDER_ERROR });
  }

  /** §5.21 — 비용·토큰 지도를 한 번 센다(20초 주기 + 턴이 도착한 순간). */
  function sweepCostMap(): void {
    let changed = false;
    try {
      changed = graphManager.sweepCostMaps(modelRegistryService.getRegistry());
    } catch (err) {
      logger.debug(`cost map sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    if (changed) {
      broadcastSnapshot();
      saveCheckpoint();
    }
  }

  function broadcastSnapshot(): void {
    snapshotBroadcast.request();
  }

  /** §3.7 빠른 길 — 자물쇠 유무·프로젝트 집합을 입구 워커에 알린다. 같으면 아무것도 하지 않아 방송마다 불러도 싸다. */
  function refreshHookPolicy(): void {
    setHookPolicyLocksPresent(Object.values(graphManager.getAllPathLocks()).some((locks) => locks.length > 0));
    const projectsKey = graphManager.getProjectNames().join('\n');
    if (projectsKey !== hookPolicyProjectsKey) {
      hookPolicyProjectsKey = projectsKey;
      bumpHookPolicyEpoch();
    }
  }

  function flushSnapshot(snapshotBroadcastDelay: number): void {
    refreshHookPolicy();
    if (PERF_SNAPSHOT) {
      const t0 = performance.now();
      const snap = graphManager.getBroadcastSnapshot();
      const t1 = performance.now();
      const bytes = JSON.stringify(snap).length; // 직렬화 비용 계측용(broadcast 가 다시 직렬화하지만 PERF 시에만)
      const t2 = performance.now();
      const agents = Array.isArray(snap.agents) ? snap.agents.length : Object.keys(snap.agents ?? {}).length;
      const subs = Object.keys(snap.subAgents ?? {}).length;
      logger.warn(
        `[perf-snapshot] getSnapshot=${(t1 - t0).toFixed(1)}ms stringify=${(t2 - t1).toFixed(1)}ms ` +
        `bytes=${bytes} agents=${agents} subAgents=${subs} nextDelay=${snapshotBroadcastDelay.toFixed(0)}ms`,
      );
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: snap });
    } else {
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
    }
  }

  // §5.3 #10-2 — Auto Agent 런타임. 사용자 메시지 → 서브 군 자동 생성·dispatch.
  // enqueueCommand 는 기존 `commandQueues` Map 에 push + processNextCommand 즉시 발사.
  const autoAgentRuntime = new AutoAgentRuntime({
    graphManager,
    setAgentConfig: (agentId, config) => {
      // §4 (설정 3층) — 부분 입력이 와도 **빠진 칸이 지워지지 않게** 지금 값 위에 얹어 넘긴다.
      //   종전 주석은 "호출자가 머지 후 전달 가정" 이었는데, 가정을 지키는 쪽이 여기여야
      //   빌더가 한 칸만 바꿔도 나머지가 온전하다(PUT 핸들러가 `base` 를 두는 것과 같은 규율).
      const base = graphManager.getAgentConfig(agentId) ?? resolveAgentDefaults(userDefaultsService.get());
      const merged: AgentConfig = { ...base };
      for (const [key, value] of Object.entries(config)) {
        if (value !== undefined) (merged as unknown as Record<string, unknown>)[key] = value;
      }
      graphManager.setAgentConfig(agentId, merged);
    },
    enqueueCommand: (sessionId, text) => {
      // 빌더는 auto-agent 버블(customCreated) 자기 세션의 sub 로 돈다. `POST /api/commands/:sessionId`
      // 의 customCreated 분기와 동일하게, dispatch 전에 정규 sub 를 해석/생성해 cmd.subAgentId 로 박는다.
      // 이 해석을 빠뜨리면 execute() 가 subAgentId=null 로 sub 를 못 찾아 "SubAgent not found" 후 즉시
      // return → 빌더가 아예 스폰되지 않고 진행 표시만 영원히 'building' 으로 돈다.
      const agentId = graphManager.findAgentIdBySession(sessionId);
      const subAgentId = agentId
        ? (subAgentManager.getPrimarySub(agentId) ?? subAgentManager.create(agentId)).id
        : null;
      let queue = commandQueues.get(sessionId);
      if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
      const cmd: QueuedCommand = {
        id: `cmd-${Date.now()}-${queue.length}`,
        text,
        timestamp: Date.now(),
        subAgentId,
        status: 'queued' as const,
      };
      queue.push(cmd);
      processNextCommand(sessionId);
    },
    broadcastSnapshot,
    saveCheckpoint: () => saveCheckpoint(),
    // §5.3 #10-2 — 빌더가 curl 로 닿을 loopback 베이스. buildOutboundEdgesRulesSection 과 같은 근거
    // (외부 claude 프로세스는 hook 리스너 동적 포트로만 in-process 서버에 닿는다).
    getServerBase: () => `http://127.0.0.1:${hookListenerPort ?? port}`,
    getServerToken: () => hookListenerToken ?? '',
    broadcastAutoAgentProgress: (autoAgentId, summary) => {
      broadcast({
        type: 'auto_agent_progress',
        timestamp: Date.now(),
        payload: { autoAgentId, summary },
      });
    },
  });

  /** POST /api/layout-bounds/:projectName — 루트 캔버스 바운딩 박스 크기 저장 */
  app.post('/api/layout-bounds/:projectName', (req, res) => {
    const { projectName } = req.params;
    const body = req.body as { hw?: unknown; hh?: unknown };
    if (typeof body.hw !== 'number' || !Number.isFinite(body.hw)) {
      return res.status(400).json({ error: 'hw must be number' });
    }
    if (typeof body.hh !== 'number' || !Number.isFinite(body.hh)) {
      return res.status(400).json({ error: 'hh must be number' });
    }
    const hw = Math.min(8000, Math.max(300, Math.round(body.hw)));
    const hh = Math.min(8000, Math.max(300, Math.round(body.hh)));
    const changed = graphManager.setLayoutBounds(projectName, hw, hh);
    if (changed) broadcastSnapshot();
    res.json({ ok: true, hw, hh });
  });

  /** §5.5 #17-29 — agentId 로 버블을 찾아 훅(읽기 전용)인지 판정한다. 쓰기 REST 가드 공용.
   *  버블을 못 찾아도 훅으로 본다(`isReadOnlyHookAgent` 규약 — 모르면 쓰지 않는다). */
  const isReadOnlyHookAgentId = (agentId: string): boolean =>
    isReadOnlyHookAgent(graphManager.findSnapshotAgent(agentId));

  /** GET /api/commands/:sessionId — 훅/스크립트에서 대기열 조회 */
  app.get('/api/commands/:sessionId', (req, res) => {
    const { sessionId } = req.params;
    const queue = commandQueues.get(sessionId) ?? [];
    res.json({ commands: queue });
  });

  /**
   * 에이전트 프롬프트 이미지 paste 업로드. sessionId 는 URL param 이다 — multer 가 body 를 이미지 다음에 파싱해 body 에 두면 destination 콜백에서 못 읽는다.
   * 저장: `<agentCwd>/.vibisual/attachments/<sessionId>/<uuid>.<ext>` 절대경로. 응답의 `path` 를 `QueuedCommand.attachments[]` 로 보내면 dispatch 때 프롬프트에 주입된다.
   */
  const attachmentsUpload = multer({
    storage: multer.diskStorage({
      destination: (req, _file, cb) => {
        const raw = req.params['sessionId'];
        const sessionId = typeof raw === 'string' ? raw : '';
        if (!sessionId || sessionId.includes('..') || sessionId.includes('/') || sessionId.includes('\\')) {
          return cb(new Error('invalid sessionId'), '');
        }
        const cwd = graphManager.getAgentCwd(sessionId);
        if (!cwd) return cb(new Error('agent not found for session'), '');
        const dir = path.join(cwd, '.vibisual', 'attachments', sessionId);
        try {
          fs.mkdirSync(dir, { recursive: true });
        } catch (err) {
          return cb(err instanceof Error ? err : new Error('mkdir failed'), '');
        }
        cb(null, dir);
      },
      filename: (_req, file, cb) => {
        const rawExt = path.extname(file.originalname).toLowerCase();
        const safeExt = /^\.[a-z0-9]{1,8}$/.test(rawExt) ? rawExt : '.bin';
        cb(null, `${randomUUID()}${safeExt}`);
      },
    }),
    limits: { fileSize: 10 * 1024 * 1024, files: 1 }, // 10MB per file
    fileFilter: (_req, file, cb) => {
      if (!file.mimetype.startsWith('image/')) {
        cb(new Error('only image/* mime types allowed'));
        return;
      }
      cb(null, true);
    },
  });

  app.post('/api/agent-attachments/:sessionId/upload', (req, res) => {
    attachmentsUpload.single('image')(req, res, (err?: unknown) => {
      if (err) {
        const msg = err instanceof Error ? err.message : String(err);
        res.status(400).json({ error: msg });
        return;
      }
      if (!req.file) {
        res.status(400).json({ error: 'no file uploaded (field name must be "image")' });
        return;
      }
      res.json({ ok: true, path: req.file.path, filename: req.file.filename, size: req.file.size });
    });
  });

  /**
   * 업로드 취소/대기 중 삭제.
   * 제출 전 사용자가 썸네일을 제거하거나 팝업을 닫을 때 호출.
   * 제출 응답을 잃으면 복원된 초안에서도 호출될 수 있다. 큐/완료 기록의 첨부는 보존한다.
   */
  app.delete('/api/agent-attachments/:sessionId', (req, res) => {
    const { sessionId } = req.params;
    const { filePath } = req.body as { filePath?: string };
    if (!sessionId || sessionId.includes('..') || sessionId.includes('/') || sessionId.includes('\\')) {
      res.status(400).json({ error: 'invalid sessionId' });
      return;
    }
    if (typeof filePath !== 'string' || !filePath) {
      res.status(400).json({ error: 'filePath required' });
      return;
    }
    const cwd = graphManager.getAgentCwd(sessionId);
    if (!cwd) {
      res.status(404).json({ error: 'agent not found for session' });
      return;
    }
    const expectedDir = path.resolve(path.join(cwd, '.vibisual', 'attachments', sessionId));
    const resolvedPath = path.resolve(filePath);
    if (!resolvedPath.startsWith(expectedDir + path.sep)) {
      res.status(403).json({ error: 'path outside attachments dir' });
      return;
    }
    const references = [...(commandQueues.get(sessionId) ?? []), ...(completedCommandArchive.get(sessionId) ?? [])];
    if (findReferencedCommandAttachment(resolvedPath, expectedDir, references)) {
      res.json({ ok: true, retained: true });
      return;
    }
    // Keep the reference check and deletion in one event-loop turn: a new command
    // must not acquire this file while an asynchronous unlink is still pending.
    try {
      fs.unlinkSync(resolvedPath);
    } catch (unlinkErr) {
      if ((unlinkErr as NodeJS.ErrnoException).code !== 'ENOENT') {
        logger.warn(`attachment unlink failed: ${resolvedPath} — ${unlinkErr instanceof Error ? unlinkErr.message : String(unlinkErr)}`);
        res.status(500).json({ error: 'unlink failed' });
        return;
      }
    }
    res.json({ ok: true });
  });

  /**
   * GET /api/agent-attachments/:sessionId/file?rel=<subId/uuid.ext | uuid.ext> — 디스크에 보존된 첨부 이미지를 서빙한다.
   *  메모리 blob URL 은 별창·새로고침·재시작에서 사라지므로 클라가 이 파일로 현재 document 에서 blob 을 다시 만든다.
   *  그 세션 attachments 디렉토리 안 파일만 허용(트래버설 차단). IPC 트랜스포트는 비텍스트 응답을 base64 로 무손실 전달한다.
   */
  app.get('/api/agent-attachments/:sessionId/file', (req, res) => {
    const { sessionId } = req.params;
    const rel = typeof req.query.rel === 'string' ? req.query.rel : '';
    if (!sessionId || sessionId.includes('..') || sessionId.includes('/') || sessionId.includes('\\')) {
      res.status(400).json({ error: 'invalid sessionId' });
      return;
    }
    if (!rel) {
      res.status(400).json({ error: 'rel required' });
      return;
    }
    const cwd = graphManager.getAgentCwd(sessionId);
    if (!cwd) {
      res.status(404).json({ error: 'agent not found for session' });
      return;
    }
    const expectedDir = path.resolve(path.join(cwd, '.vibisual', 'attachments', sessionId));
    const resolvedPath = path.resolve(expectedDir, rel);
    if (!resolvedPath.startsWith(expectedDir + path.sep)) {
      res.status(403).json({ error: 'path outside attachments dir' });
      return;
    }
    let stat: fs.Stats;
    try {
      stat = fs.statSync(resolvedPath);
    } catch {
      res.status(404).json({ error: 'not found' });
      return;
    }
    if (!stat.isFile()) {
      res.status(404).json({ error: 'not a file' });
      return;
    }
    const ext = path.extname(resolvedPath).toLowerCase();
    const mime =
      ext === '.png' ? 'image/png'
      : ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg'
      : ext === '.gif' ? 'image/gif'
      : ext === '.webp' ? 'image/webp'
      : ext === '.svg' ? 'image/svg+xml'
      : 'application/octet-stream';
    try {
      const buf = fs.readFileSync(resolvedPath);
      res.setHeader('Content-Type', mime);
      res.setHeader('Cache-Control', 'private, max-age=3600');
      res.end(buf);
    } catch (err) {
      logger.warn(`attachment read failed: ${resolvedPath} — ${err instanceof Error ? err.message : String(err)}`);
      res.status(500).json({ error: 'read failed' });
    }
  });

  /**
   * POST /api/commands/:sessionId — 명령 추가.
   *  두 경로 수용: (1) JSON `{ text, subAgentId?, attachments?, dispatchMode? }`,
   *  (2) raw text/plain 본문 — 하네스 빌더(§5.3 #10-2)가 엔트리 노드를 escape-free 로 kickoff.
   *  §5.5 #17-18 — `dispatchMode` 미지정/알 수 없는 값이면 기본(합치기)으로 떨어진다.
   */
  app.post('/api/commands/:sessionId', (req, res) => {
    const { sessionId } = req.params;
    let text: string | undefined;
    let subAgentId: string | null | undefined;
    let attachments: string[] | undefined;
    let dispatchMode: CommandDispatchMode = DEFAULT_COMMAND_DISPATCH_MODE;
    let runLimits: QueuedCommand['runLimits'];
    let executionRequirements: QueuedCommand['executionRequirements'];
    // §5.1 #2-1 (F) ① — 말풍선이 넣은 앱 노드. 이 명령 중 쓴 파일에 앱 꼬리표를 다는 열쇠다(모양이 맞는 id 만).
    let appNodeIds: string[] | undefined;
    // 말풍선에서 이어진 앱을 모두 뺀 명령 — 이 명령 중 쓴 파일은 앱 작업물이 아니다(폴백도 없다).
    let appNodesOff = false;
    let afterAgentWork = false;
    if (typeof req.body === 'string') {
      // express.text() 가 파싱한 raw 본문. 끝의 heredoc 잔여 개행만 정리.
      text = req.body.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    } else {
      const body = (req.body ?? {}) as { text?: string; subAgentId?: string | null; attachments?: string[]; dispatchMode?: unknown; runLimits?: unknown; executionRequirements?: unknown; afterAgentWork?: unknown; appNodeIds?: unknown; appNodesOff?: unknown };
      text = body.text;
      subAgentId = body.subAgentId;
      attachments = body.attachments;
      dispatchMode = normalizeCommandDispatchMode(body.dispatchMode);
      runLimits = normalizeRunLimits(body.runLimits);
      executionRequirements = normalizeExecutionRequirements(body.executionRequirements);
      appNodeIds = normalizeAppNodeIds(body.appNodeIds);
      appNodesOff = body.appNodesOff === true;
      afterAgentWork = body.afterAgentWork === true;
    }
    if (typeof text !== 'string' || !text.trim()) {
      res.status(400).json({ error: 'text required' });
      return;
    }

    const agentId = graphManager.findAgentIdBySession(sessionId);
    const agentBubble = graphManager.getAgentBySession(sessionId);

    if (subAgentId && hasForeignSubAgent((id) => subAgentManager.getSub(id), agentId ?? undefined, [subAgentId])) {
      res.status(404).json({ ok: false, error: 'session not found for agent' });
      return;
    }

    // §5.5 #17-29 — 훅 버블은 읽기 전용. 우리가 spawn 하지 않은 외부 세션이라 여기에 명령을 넣으면
    //   스폰 주입(컨텍스트 요약·카드 지시문·목표·집행 플러그인) 없이 매달리는 자식이 생긴다.
    //   클라 UI 를 우회한 curl 도 여기서 막힌다 — 화면이 아니라 서버가 경계의 권위다.
    if (isReadOnlyHookAgent(agentBubble)) {
      res.status(403).json({ error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }

    // All Model은 이미지 입력을 지원하지 않는다. 첨부 이동·세션 생성 전에 거절한다.
    if (agentId && graphManager.getAgentConfig(agentId)?.provider?.kind === 'local-llama'
      && Array.isArray(attachments) && attachments.length > 0) {
      res.status(415).json({ error: 'local-images-unsupported' });
      return;
    }

    // 첨부는 sub 고르기·이동 전에 확정한다. 하나라도 사라졌거나 이 세션 폴더 밖이면 명령 전체를 거절한다 —
    //   조용히 빼고 글만 실행하면 사용자는 이미지를 보냈다고 믿는다. 클라는 초안을 되살리고 사라진 썸네일을 표시한다.
    let attachmentCheck: { valid: string[]; owned: Set<string>; expectedDir: string } | null = null;
    if (Array.isArray(attachments) && attachments.length > 0) {
      const cwd = graphManager.getAgentCwd(sessionId);
      const expectedDir = cwd ? path.resolve(path.join(cwd, '.vibisual', 'attachments', sessionId)) : null;
      const references = [...(commandQueues.get(sessionId) ?? []), ...(completedCommandArchive.get(sessionId) ?? [])];
      const checked = resolveCommandAttachments(attachments, expectedDir, references, (file) => fs.existsSync(file));
      if (!checked.ok || !expectedDir) {
        const missing = checked.ok ? attachments.map(String) : checked.missing;
        res.status(400).json({ error: 'attachments-missing', missing: missing.map((file) => path.basename(file)) });
        return;
      }
      attachmentCheck = { valid: checked.valid, owned: checked.owned, expectedDir };
    }

    // §5.3 #10-4 — 킥오프 표식(`?orchestraRunId=`)은 **loopback 에서 온 것만** 읽는다. 지휘자는 앱이 띄운
    //   자식이라 loopback 으로만 닿는다 — 바깥에서 붙인 표식은 없던 것으로 보고 아래 가로채기 판정으로 흘린다.
    //   검사는 sub 를 고르기(= 새 sub 를 만들 수 있다) **전에** 한다 — 거절할 명령이 흔적을 남기지 않게.
    const fromLoopback = req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE;
    const kickoffRunId = fromLoopback && typeof req.query['orchestraRunId'] === 'string'
      ? req.query['orchestraRunId'].trim()
      : '';
    // 준비되지 않은 다른 엔진은 명령/첨부를 옮기기 전에 거절한다. 클라는 원 입력을 복원하고 준비 창을 연다.
    const orchestraRoot = agentId ? graphManager.getOrchestraRootForAgent(agentId) : null;
    const orchestraCfg = agentId ? graphManager.getAgentConfig(agentId) : undefined;
    const orchestraEngine = orchestraEngineOf(orchestraCfg);
    const intercept = dispatchMode !== 'steer' && !kickoffRunId && !!agentId && !!orchestraRoot && shouldInterceptOrchestra({
      fromLoopback,
      customCreated: !!agentBubble?.customCreated,
      isAutoBubble: !!graphManager.getAutoAgentSummary(sessionId),
      executionMode: orchestraCfg?.executionMode,
      engine: orchestraEngine,
      text,
      silent: false,
      enabled: resolveOrchestraEnabled(graphManager.getOrchestraSettings(orchestraRoot), agentId),
      edgeCommand: false,
    });
    if (intercept && orchestraRoot && orchestraEngine) {
      const preparation = orchestraPreparationForRequest(graphManager.getOrchestraSettings(orchestraRoot), orchestraEngine, currentOrchestraReadiness());
      if (preparation) {
        respondOrchestraCheck(res, { ok: false, status: 409, error: 'orchestra-engine-not-ready', preparation });
        return;
      }
    }
    if (kickoffRunId) {
      const kickoffRun = graphManager.findOrchestraRun(kickoffRunId);
      const kickoffRoot = agentId ? graphManager.getOrchestraRootForAgent(agentId) : null;
      const check = checkOrchestraKickoff(kickoffRun, {
        fromLoopback,
        targetAgentId: agentId,
        targetCustomCreated: !!agentBubble?.customCreated,
        sameProject: !!kickoffRun && !!kickoffRoot && samePath(kickoffRoot, kickoffRun.projectPath),
      });
      if (!check.ok) {
        respondOrchestraCheck(res, check);
        return;
      }
    }

    // subagent 결정: 지정된 ID 사용 → (커스텀: 정규 sub 1개 고정 재사용) → idle 재사용 → 새로 생성
    let resolvedSubId = subAgentId ?? null;
    if (!resolvedSubId && agentId && dispatchMode === 'steer') {
      const active = (commandQueues.get(sessionId) ?? []).filter((entry) => entry.status === 'executing' && entry.subAgentId);
      resolvedSubId = active.length === 1 ? active[0]!.subAgentId
        : agentBubble?.customCreated ? subAgentManager.getPrimarySub(agentId)?.id ?? null : null;
    } else if (!resolvedSubId && agentId) {
      if (agentBubble?.customCreated) {
        // 커스텀 에이전트 = 하나의 안정 대화: 정규 sub(대화 성립된 것 우선) 하나만 재사용한다.
        // 명령마다 새 sub 를 만들면 새 Claude 세션이 생겨 연속성을 잃고 새 훅 버블로 증식한다.
        // 진행 중이면 processNextCommand 의 busy 가드가 큐잉한다(동시 dispatch 방지).
        const primary = subAgentManager.getPrimarySub(agentId);
        resolvedSubId = (primary ?? subAgentManager.create(agentId)).id;
      } else {
        const idleSubs = subAgentManager.getIdleSubs(agentId);
        const lastIdle = idleSubs[idleSubs.length - 1];
        if (lastIdle) {
          resolvedSubId = lastIdle.id;
        } else {
          const newSub = subAgentManager.create(agentId);
          resolvedSubId = newSub.id;
        }
      }
    }

    // 확정된 첨부(위 attachmentCheck)를 <agentPath>/<subId>/<uuid>.<ext> 로 옮겨 서브세션별로 격리한다. 이동 실패(권한/크로스 디바이스)면 원본 경로 유지.
    let resolvedAttachments: string[] | undefined;
    if (attachmentCheck) {
      const { valid, owned, expectedDir } = attachmentCheck;
      // resolvedSubId 가 있고 /, \\, .. 가 없으면 서브폴더로 이동.
      const safeSubId =
        resolvedSubId && !resolvedSubId.includes('/') && !resolvedSubId.includes('\\') && !resolvedSubId.includes('..')
          ? resolvedSubId
          : null;
      if (safeSubId) {
        const subDir = path.join(expectedDir, safeSubId);
        try { fs.mkdirSync(subDir, { recursive: true }); } catch { /* 실패해도 원본 경로로 fallback */ }
        const moved: string[] = [];
        for (const src of valid) {
          // Moving a shared file would invalidate the earlier command's path.
          if (owned.has(src)) { moved.push(src); continue; }
          const dest = path.join(subDir, path.basename(src));
          try {
            fs.renameSync(src, dest);
            moved.push(dest);
          } catch (err) {
            logger.warn(`attachment move failed: ${src} → ${dest} (${err instanceof Error ? err.message : String(err)})`);
            moved.push(src);
          }
        }
        resolvedAttachments = moved;
      } else {
        resolvedAttachments = valid;
      }
    }

    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    /*
     * §5.3 #9 — 대기열 상한은 loopback 유입에만 건다. 에이전트가 자기 세션에 명령을 넣으면 Stop 훅이 꺼내 다시 띄우므로,
     *   상한이 없으면 "끝나면 나를 다시 불러라"가 끊기지 않는 고리가 된다.
     *   손으로 쌓는 명령(렌더러 IPC)은 막지 않는다 — 실측 한 자릿수이고 사람이 스스로 멈출 수 있다.
     */
    if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE
      && queue.filter(isPendingQueuedCommand).length >= COMMAND_QUEUE_MAX_PER_SESSION) {
      logger.warn(`commands(${sessionId}): loopback ingress refused — queue already at ${COMMAND_QUEUE_MAX_PER_SESSION} (§5.3 #9)`);
      res.status(429).json({ ok: false, error: 'command-queue-full', limit: COMMAND_QUEUE_MAX_PER_SESSION });
      return;
    }
    const waitForCommandIds = afterAgentWork
      ? captureAgentWorkCommandIds(commandQueues, sessionId, (id) => graphManager.findAgentIdBySession(id) ?? subAgentManager.findSubBySessionId(id)?.parentAgentId)
      : [];
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-${queue.length}`,
      text: text.trim(),
      timestamp: Date.now(),
      subAgentId: resolvedSubId,
      status: 'queued' as const,
      ...(resolvedAttachments ? { attachments: resolvedAttachments } : {}),
      // §5.5 #17-18 — 항상 명시 저장. 화면의 [대기|합치기|즉시] 칩이 이 값을 그대로 그린다.
      dispatchMode,
      // §5.13 (R-10) — 제작 앱의 '빠른 초안 / 정교하게'가 실은 명령 한 건의 상한(실행할 때 엔진이 지원하면 건다).
      ...(runLimits ? { runLimits } : {}),
      ...(executionRequirements ? { executionRequirements } : {}),
      ...(appNodeIds ? { appNodeIds } : appNodesOff ? { appNodesOff: true as const } : {}),
      ...(waitForCommandIds.length ? { waitForCommandIds } : {}),
      // §5.26 (K-a) — loopback 입구 표식은 리스너가 덮어쓴다(§3.7). 에이전트·하네스가 넣은 명령은 사람 지시가 아니다.
      ...(fromLoopback ? { agentIngress: true as const } : {}),
    };

    // §5.3 #10-4 — 오케스트라. 킥오프면 그 런에 묶고(토큰 귀속 · 덧말 합치기 경계), 아니면 가로채기 조건을
    //   **전부** 볼 때만 지휘 런을 연다. 하나라도 어긋나면 이 기능이 없던 때와 똑같이 흐른다.
    if (kickoffRunId) {
      cmd.orchestraRunId = kickoffRunId;
    } else if (agentId) {
      if (intercept && orchestraRoot && orchestraEngine) {
        const now = Date.now();
        const run: OrchestraRun = {
          runId: `orc-${now}-${Math.random().toString(36).slice(2, 8)}`,
          projectPath: orchestraRoot,
          agentId,
          commandId: cmd.id,
          userRequest: clipOrchestraRequest(cmd.text),
          engine: orchestraEngine,
          phase: 'conducting',
          startedAt: now,
          memberAgentIds: [],
          inputTokens: 0,
          outputTokens: 0,
        };
        if (graphManager.addOrchestraRun(run)) {
          cmd.orchestraRunId = run.runId;
          scheduleCheckpoint();
          logger.info(`[orchestra] run ${run.runId} opened on ${agentId} (${orchestraEngine})`);
        }
      }
    }
    queue.push(cmd);
    // Immediate stops the current turn; the queued input keeps its own command and history.
    if (dispatchMode === 'steer') deliverLiveFollowUp(cmd, sessionId);
    const interrupted = dispatchMode === 'immediate' && interruptForImmediateCommand(cmd, sessionId);
    // §5.5 #17-4 — 명령 텍스트의 `/skill-name` 토큰을 프로젝트 사용 카운트에 반영(SkillsView 정렬 키·배지).
    graphManager.recordSkillUsageFromCommandText(sessionId, cmd.text);
    // Queue writes bypass graph setters. A busy turn may produce no later mutation,
    // so the first broadcast must include this input even while the snapshot cache is warm.
    graphManager.invalidateCommandSnapshot(sessionId);
    res.json({ ok: true, command: cmd });
    broadcastSnapshot();

    // 즉시 실행 시도 (끊은 경우는 그 턴이 마감되는 시점에 자동으로 이어진다)
    if (!interrupted) processNextCommand(sessionId);
  });

  /**
   * §5.5 #17-18 — PATCH /api/commands/:sessionId/:commandId/mode — 대기 중인 명령의 처리 방식 변경.
   * body `{ dispatchMode: 'wait' | 'merge' | 'steer' | 'immediate' }`. `queued` 명령만 대상 — 이미 나간 턴은 되돌릴 수 없다(409).
   * `immediate` 로 바꾸면 그 자리에서 도는 턴을 끊고 이 명령이 다음 턴이 된다.
   */
  app.patch('/api/commands/:sessionId/:commandId/mode', (req, res) => {
    const { sessionId, commandId } = req.params;
    const { dispatchMode } = (req.body ?? {}) as { dispatchMode?: unknown };
    const mode = normalizeCommandDispatchMode(dispatchMode);
    const queue = commandQueues.get(sessionId);
    const cmd = queue?.find((c) => c.id === commandId);
    if (!cmd) {
      res.status(404).json({ error: 'command not found' });
      return;
    }
    if (cmd.status !== 'queued' || isLiveFollowUpLocked(cmd)) {
      res.status(409).json({ error: 'command already dispatched' });
      return;
    }
    const previousMode = cmd.dispatchMode;
    cmd.dispatchMode = mode;
    delete cmd.liveDelivery;
    if (mode === 'steer') deliverLiveFollowUp(cmd, sessionId);
    const interrupted = mode === 'immediate' && interruptForImmediateCommand(cmd, sessionId);
    graphManager.invalidateCommandSnapshot(sessionId);
    res.json({ ok: true, command: cmd, interrupted });
    broadcastSnapshot();
    // 실행 중인 게 없었다면(끊을 것이 없었다면) 지금 바로 나갈 수 있는지 확인.
    if ((mode === 'immediate' || mode === 'steer' || previousMode === 'steer') && !interrupted) processNextCommand(sessionId);
  });

  /** DELETE /api/commands/:sessionId/:commandId — 명령 제거 */
  app.delete('/api/commands/:sessionId/:commandId', (req, res) => {
    const { sessionId, commandId } = req.params;
    const queue = commandQueues.get(sessionId);
    if (!queue) { res.json({ ok: true }); return; }
    const idx = queue.findIndex((c) => c.id === commandId);
    if (idx >= 0 && isLiveFollowUpLocked(queue[idx]!)) {
      res.status(409).json({ error: 'live delivery cannot be changed before acknowledgement is known' });
      return;
    }
    const owner = idx >= 0 ? graphManager.findAgentIdBySession(sessionId) : undefined;
    const labCommand = !!owner && graphManager.findLabVariantByAgent(owner)?.variant.result?.commandId === commandId;
    if (labCommand && queue[idx]?.status === 'executing') {
      res.status(409).json({ error: 'stop the executing lab task before removing it' });
      return;
    }
    const [removed] = idx >= 0 ? queue.splice(idx, 1) : [];
    // §5.3 #10-4 — 지운 명령이 지휘 명령이면 그 런을 닫는다(신고 없이 끝났다 = `unreported`, 이미 신고했으면
    //   끝난 시각만). 도는 중에 지웠으면 그 턴의 덮어쓴 설정도 함께 내린다 — 완료 정산이 이 명령을 못 본다.
    if (removed?.orchestraRunId) {
      const removedId = removed.id;
      const settledAt = Date.now();
      graphManager.updateOrchestraRun(removed.orchestraRunId, (r) => settleConductorTurn(r, { id: removedId, status: 'error' }, settledAt));
      if (graphManager.findOrchestraRun(removed.orchestraRunId)?.commandId === removedId) {
        cancelOrchestraWork(removed.orchestraRunId, 'conductor command removed');
      } else if (orchestraResults.isEntry(removed.orchestraRunId, removedId)) {
        cancelOrchestraWork(removed.orchestraRunId, 'entry command removed');
      } else {
        settleDispatchCommand(removed, { outcome: { status: 'cancelled', errorMessage: 'orchestra command removed' }, updateEdge: true });
      }
      if (removed.status === 'executing' && removed.subAgentId) subAgentManager.stop(removed.subAgentId);
      if (removed.subAgentId && orchestraTurnConfigs.get(removed.subAgentId)?.commandId === removedId) {
        orchestraTurnConfigs.delete(removed.subAgentId);
      }
      if (removed.subAgentId && configTrimTurnConfigs.get(removed.subAgentId)?.commandId === removedId) {
        configTrimTurnConfigs.delete(removed.subAgentId);
      }
      scheduleCheckpoint();
    }
    // §5.3 #10-2 — 안 나간 위임 명령을 지우면 그 작업은 취소로 끝난다(장부·동기 대기·엣지가 함께 내려간다).
    if (removed?.status === 'queued') {
      settleDispatchCommand(removed, { outcome: { status: 'cancelled', errorMessage: 'removed from queue before start' }, updateEdge: true, neverStarted: true });
      if (labCommand) {
        archiveCompletedCommands(sessionId, [sealStoppedHeir({ ...removed }, undefined)]);
      }
    }
    if (removed) graphManager.invalidateCommandSnapshot(sessionId);
    res.json({ ok: true });
    broadcastSnapshot();
    // Removing an unstarted predecessor may release a new task without any completion callback.
    if (removed?.status === 'queued') processNextCommand(sessionId);
  });

  /** POST /api/commands/:sessionId/pop — 1번 명령 꺼내기 (실행용) */
  app.post('/api/commands/:sessionId/pop', (req, res) => {
    const { sessionId } = req.params;
    const queue = commandQueues.get(sessionId);
    if (!queue || queue.length === 0) {
      res.json({ command: null });
      return;
    }
    const index = queue.findIndex((entry) => entry.dispatchMode !== 'steer');
    if (index < 0) { res.json({ command: null }); return; }
    const [cmd] = queue.splice(index, 1);
    if (!cmd) { res.json({ command: null }); return; }

    // pop 메타 기록 — buildAgentEvents에서 source 매칭용
    let popped = poppedCommands.get(sessionId);
    if (!popped) { popped = []; poppedCommands.set(sessionId, popped); }
    popped.push({ text: cmd.text, queuedAt: cmd.timestamp, poppedAt: Date.now() });
    // 오래된 기록 정리 (최대 30개)
    if (popped.length > 30) popped.splice(0, popped.length - 30);

    graphManager.invalidateCommandSnapshot(sessionId);
    res.json({ command: cmd });
    broadcastSnapshot();
  });

  /**
   * PUT /api/commands/:sessionId/reorder — 순서 변경.
   * §5.3 #9-1 (P) — 자리(index)가 아니라 명령(id)으로 받는다 — 우리가 끼운 조용한 압축은 화면에서 빠져 화면의 N번째와 큐의 N번째가 다르다.
   * 옛 클라이언트의 `fromIndex`/`toIndex` 도 받는다(id 가 없을 때만).
   */
  app.put('/api/commands/:sessionId/reorder', (req, res) => {
    const { sessionId } = req.params;
    const { fromIndex, toIndex, fromId, toId } = req.body as {
      fromIndex?: number; toIndex?: number; fromId?: string; toId?: string;
    };
    const queue = commandQueues.get(sessionId);
    if (!queue) { res.json({ ok: true }); return; }
    const from = typeof fromId === 'string' ? queue.findIndex((c) => c.id === fromId) : fromIndex;
    const to = typeof toId === 'string' ? queue.findIndex((c) => c.id === toId) : toIndex;
    if (typeof from !== 'number' || typeof to !== 'number') {
      res.status(400).json({ error: 'fromId/toId (or fromIndex/toIndex) required' });
      return;
    }
    // 못 찾은 id(-1)·범위 밖 자리는 **조용히 무시한다** — 그 사이 명령이 끝나 큐에서 빠진 것이라
    //   사용자 잘못이 아니고, 억지로 splice 하면 엉뚱한 명령이 움직인다.
    if (from < 0 || from >= queue.length || to < 0 || to >= queue.length || from === to) {
      res.json({ ok: true });
      return;
    }
    const [moved] = queue.splice(from, 1);
    if (moved) queue.splice(to, 0, moved);
    graphManager.invalidateCommandSnapshot(sessionId);
    res.json({ ok: true });
    broadcastSnapshot();
  });

  /**
   * §5.5 #17-11 — PUT /api/session-loop/:agentId/:subId — 세션 반복 실행(루프) 설정 저장.
   * body: `{ command, mode:'count'|'infinite', total?, intervalMs?, stopOnError?, contextMode?,
   *   maxCostUsd?, maxTokens?, maxDurationMs?, progressFile?, oneTaskPerRound?, commitEachRound?,
   *   commandFile?, enabled? }` (전체 저장 — 한 필드만 보내면 나머지는 기본값으로 되돌아간다).
   * `enabled:true` 면 저장 즉시 1회차를 발사한다([시작]). 렌더러 in-process fetch 라 loopback 허용 목록이 필요 없다.
   */
  app.put('/api/session-loop/:agentId/:subId', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    // §5.5 #17-29 — 루프는 회차마다 큐에 명령을 직접 넣는다(= `POST /api/commands` 를 우회하는
    //   또 하나의 입력구). 훅 버블은 읽기 전용이라 여기서도 막는다.
    if (isReadOnlyHookAgentId(agentId)) {
      res.status(403).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const body = (req.body ?? {}) as {
      command?: string; mode?: string; total?: number;
      intervalMs?: number; stopOnError?: boolean; enabled?: boolean;
      contextMode?: string;
      maxCostUsd?: number; maxTokens?: number; maxDurationMs?: number;
      progressFile?: string; oneTaskPerRound?: boolean; commitEachRound?: boolean; commandFile?: string;
    };

    // §5.5 #17-11 ⑫(c)(f) — 경로 입력 정리. 백슬래시는 슬래시로 통일하고 앞의 `./` 는 떼어
    //   프롬프트에 실릴 때·경로를 풀 때 같은 모양이 되게 한다. 빈 문자열이면 미설정.
    const cleanPath = (v: unknown): string | undefined => {
      if (typeof v !== 'string') return undefined;
      const s = v.trim().replace(/\\/g, '/').replace(/^\.\//, '').slice(0, SESSION_LOOP_PATH_MAX);
      return s ? s : undefined;
    };
    const commandFile = cleanPath(body.commandFile);
    const progressFile = cleanPath(body.progressFile);

    const command = typeof body.command === 'string' ? body.command.trim() : '';
    // §5.5 #17-11 ⑫(f) — 본문을 파일에서 읽는 루프는 저장 시점에 본문이 비어 있어도 된다
    //   (파일이 원본이다). 다만 파일을 못 읽는 회차의 대비책이므로 있으면 그대로 보관한다.
    if (!command && !commandFile) {
      res.status(400).json({ error: 'command required' });
      return;
    }
    if (!subAgentManager.getSub(subId)) {
      res.status(404).json({ error: 'session not found' });
      return;
    }

    const mode: SessionLoopMode = body.mode === 'infinite' ? 'infinite' : 'count';
    const total = mode === 'count'
      ? Math.min(Math.max(1, Math.floor(body.total ?? SESSION_LOOP_DEFAULT_TOTAL)), SESSION_LOOP_MAX_ITERATIONS)
      : undefined;
    const intervalMs = Math.min(
      Math.max(0, Math.floor(body.intervalMs ?? SESSION_LOOP_DEFAULT_INTERVAL_MS)),
      SESSION_LOOP_MAX_INTERVAL_MS,
    );
    const enabled = body.enabled !== false;

    // §5.5 #17-11 ⑫(b) — 컨텍스트 처리 3택. 모르는 값은 'none'(기존 동작)으로 떨어뜨린다.
    const contextMode: SessionLoopContextMode =
      body.contextMode === 'compact' || body.contextMode === 'clear' ? body.contextMode : 'none';

    // §5.5 #17-11 ⑫(a) — 예산 상한. 0·음수·NaN 은 "무제한"(필드 자체를 넣지 않는다).
    const posNum = (v: unknown, limit: number): number | undefined => {
      const n = typeof v === 'number' && Number.isFinite(v) ? Math.floor(v * 1000) / 1000 : 0;
      if (n <= 0) return undefined;
      return Math.min(n, limit);
    };
    const maxCostUsd = posNum(body.maxCostUsd, SESSION_LOOP_MAX_COST_USD_LIMIT);
    const maxTokens = posNum(body.maxTokens, Number.MAX_SAFE_INTEGER);
    const maxDurationMs = posNum(body.maxDurationMs, SESSION_LOOP_MAX_DURATION_LIMIT_MS);

    const prev = graphManager.getSessionLoop(subId);
    const now = Date.now();
    // 설정을 바꾸면 진행 카운트는 0 부터 다시 — "5회로 바꿨는데 이미 3회 찼다"는 혼란 방지.
    //   같은 설정 그대로 [시작]만 다시 누른 경우(끝난 루프 재시작)도 새 사이클로 본다.
    //   §5.5 #17-11 ⑫(a) — 예산 누적·사이클 시작 시각도 같은 판정을 따른다(새 사이클이면 0 부터).
    const sameShape = !!prev && prev.command === command && prev.mode === mode && prev.total === total
      && prev.commandFile === commandFile;
    const keepProgress = sameShape && prev.enabled && enabled;

    const loop: SessionLoop = {
      agentId,
      subAgentId: subId,
      command: command.slice(0, SESSION_LOOP_COMMAND_MAX),
      mode,
      ...(total !== undefined ? { total } : {}),
      completed: keepProgress ? prev.completed : 0,
      enabled,
      intervalMs,
      stopOnError: body.stopOnError !== false,
      // §5.5 #17-11 ⑪·⑫(b) — 회차 사이 컨텍스트 처리. 기본은 'none'(보내지 않으면 기존 동작 그대로).
      contextMode,
      // §5.5 #17-11 ⑫(a) — 예산 상한과 누적. 누적은 사이클을 새로 시작하면 0 부터.
      ...(maxCostUsd !== undefined ? { maxCostUsd } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(maxDurationMs !== undefined ? { maxDurationMs } : {}),
      spentCostUsd: keepProgress ? prev.spentCostUsd : 0,
      spentTokens: keepProgress ? prev.spentTokens : 0,
      ...(keepProgress && prev.cycleStartedAt !== undefined ? { cycleStartedAt: prev.cycleStartedAt } : {}),
      // §5.5 #17-11 ⑫(c)(d)(e)(f) — 회차 프롬프트 규약. 전부 기본 꺼짐.
      ...(progressFile ? { progressFile } : {}),
      oneTaskPerRound: body.oneTaskPerRound === true,
      commitEachRound: body.commitEachRound === true,
      ...(commandFile ? { commandFile } : {}),
      status: enabled ? 'waiting' : 'idle',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
      ...(keepProgress && prev.lastRunAt !== undefined ? { lastRunAt: prev.lastRunAt } : {}),
    };

    clearSessionLoopTimer(subId);
    if (!graphManager.setSessionLoop(loop)) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }

    if (enabled) fireSessionLoopIteration(subId);
    else graphManager.updateSessionLoop(subId, { status: 'idle', pendingCommandId: undefined, nextRunAt: undefined });

    logger.info(
      `[session-loop] saved agent=${agentId} sub=${subId} mode=${mode}` +
      `${total !== undefined ? ` total=${total}` : ''} interval=${intervalMs}ms enabled=${enabled}` +
      ` context=${contextMode}${maxCostUsd ? ` maxCost=$${maxCostUsd}` : ''}${maxTokens ? ` maxTokens=${maxTokens}` : ''}` +
      `${maxDurationMs ? ` maxDuration=${Math.round(maxDurationMs / 1000)}s` : ''}${commandFile ? ` commandFile=${commandFile}` : ''}`,
    );
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, loop: graphManager.getSessionLoop(subId) ?? loop });
  });

  // §5.19 (J) ④ — 계획 승인·이어하기·새 계획. 렌더러 in-process fetch 라 loopback 화이트리스트 불요(세션 루프 REST 와 같다).
  app.post('/api/local-assist/:agentId/:subId/plan', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    const action = (req.body as { action?: unknown } | undefined)?.action;
    // refresh — 패널이 열릴 때 파일·상태로 다시 맞춘다(앱을 다시 켜면 다음 턴 전까지 요약이 비어 있다).
    if (action !== 'approve' && action !== 'resume' && action !== 'reset' && action !== 'refresh') {
      res.status(400).json({ ok: false, error: 'unknown action' });
      return;
    }
    const provider = graphManager.getAgentConfig(agentId)?.provider;
    const sessionId = graphManager.findSessionByAgentId(agentId);
    const root = sessionId ? graphManager.getAgentCwd(sessionId) : null;
    if (provider?.kind !== 'local-llama' || !root || !subAgentManager.getSub(subId)) {
      res.status(404).json({ ok: false, error: 'local session not found' });
      return;
    }
    if (action === 'reset') {
      if (graphManager.getSessionLoop(subId)?.stopWhenChecklistDone) stopSessionLoop(subId, 'stopped');
      resetPlan(root, subId);
    } else if (action !== 'refresh') {
      // 이미 도는 릴레이에 겹쳐 시작하지 않는다(같은 계획을 두 루프가 고치게 된다).
      const relay = graphManager.getSessionLoop(subId);
      if (!(relay?.enabled && relay.stopWhenChecklistDone)) {
        const result = approvePlan(agentId, subId, root, provider.assist, localPlanHooks);
        if (!result.ok) {
          subAgentManager.refreshLocalPlanFor(subId, root);
          res.status(409).json({ ok: false, error: result.error ?? 'could not start' });
          return;
        }
      }
    }
    // 다시 맞추기는 바뀐 것이 있을 때만 방송한다(`refreshLocalPlanFor` 가 판정) — 패널을 열 때마다 저장하지 않는다.
    subAgentManager.refreshLocalPlanFor(subId, root);
    if (action !== 'refresh') {
      broadcastSnapshot();
      saveCheckpoint();
    }
    res.json({ ok: true, plan: subAgentManager.getSub(subId)?.localPlan ?? null });
  });

  /**
   * §5.5 #17-11 — DELETE /api/session-loop/:agentId/:subId — 루프 설정 삭제.
   * body `{ stopOnly: true }` 면 설정은 남기고 정지만(사용자 [정지] 버튼). 없는 루프여도 200(멱등).
   */
  app.delete('/api/session-loop/:agentId/:subId', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    const stopOnly = !!(req.body as { stopOnly?: boolean } | undefined)?.stopOnly;
    if (stopOnly) {
      stopSessionLoop(subId, 'stopped');
    } else {
      clearSessionLoopTimer(subId);
      graphManager.deleteSessionLoop(subId);
    }
    // §5.5 #17-11 — 루프가 꺼졌으니 그동안 보류돼 있던 완료 판정을 같은 스냅샷에서 낸다.
    //   (늦게 실리면 클라가 "루프 종료(침묵)" 와 "버블 완료(발화)" 를 별개 사건으로 보고 소리를 낸다.)
    graphManager.recomputeCustomAgentStatus(agentId);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, ...(stopOnly ? { loop: graphManager.getSessionLoop(subId) } : {}) });
  });

  /**
   * §5.5 #17-17 — 세션의 `TodoWrite` 계획을 목표 단계로 옮긴다.
   * claude 의 todo 상태(`pending`/`in_progress`/`completed`) → 목표 단계 상태 매핑.
   * 형식이 다르면 조용히 빈 배열(목표 창은 표시용이라 훅 경로를 막을 이유가 없다).
   */
  function parsePlanStepsFromTodos(raw: unknown): { text: string; status: SessionGoalStepStatus }[] {
    if (!Array.isArray(raw)) return [];
    const out: { text: string; status: SessionGoalStepStatus }[] = [];
    for (const entry of raw) {
      if (!entry || typeof entry !== 'object') continue;
      const rec = entry as { content?: unknown; status?: unknown };
      const text = typeof rec.content === 'string' ? rec.content.trim() : '';
      if (!text) continue;
      const status: SessionGoalStepStatus =
        rec.status === 'completed' ? 'done' : rec.status === 'in_progress' ? 'in_progress' : 'pending';
      out.push({ text, status });
    }
    return out;
  }

  /**
   * §5.5 #17-17 — 외부(에이전트 curl·렌더러)에서 온 단계 배열을 신뢰 가능한 형태로 정리.
   * 잡스러운 항목은 조용히 버린다 — 신고 하나가 형식이 틀렸다고 진행 갱신 전체를 막을 이유는 없다.
   */
  function parseGoalSteps(
    raw: unknown[],
  ): { text: string; status?: SessionGoalStepStatus; kind?: string; confidence?: 'high' | 'low'; parallel?: boolean }[] {
    const out: { text: string; status?: SessionGoalStepStatus; kind?: string; confidence?: 'high' | 'low'; parallel?: boolean }[] = [];
    for (const item of raw) {
      if (typeof item === 'string') {
        if (item.trim()) out.push({ text: item.trim() });
        continue;
      }
      if (!item || typeof item !== 'object') continue;
      const rec = item as { text?: unknown; status?: unknown; kind?: unknown; confidence?: unknown; parallel?: unknown };
      const text = typeof rec.text === 'string' ? rec.text.trim() : '';
      if (!text) continue;
      const status = rec.status === 'done' || rec.status === 'in_progress' || rec.status === 'pending'
        ? (rec.status as SessionGoalStepStatus)
        : undefined;
      // §5.5 #17-17 ⑪(a)(e) — 종류·확신은 `rebuildGoalSteps` 가 이미 받을 줄 아는데 이 체가 버리고
      //   있었다. 그래서 에이전트가 `kind` 를 실어 보내도 무대는 영원히 중립 점이었다 — 블록(⑪(l))과
      //   REST 가 같은 답을 내야 하므로 여기서도 통과시킨다.
      const kind = typeof rec.kind === 'string' && rec.kind.trim() ? rec.kind.trim().slice(0, 40) : undefined;
      const confidence = rec.confidence === 'low' || rec.confidence === 'high' ? rec.confidence : undefined;
      // §5.5 #17-17 ⑰(b) — 행 표식은 3값이다: `true` 붙임 · `false` 뗌 · 없음 = 이전 값 유지. 불리언만 받는다.
      const parallel = rec.parallel === true ? true : rec.parallel === false ? false : undefined;
      out.push({
        text,
        ...(status ? { status } : {}),
        ...(kind ? { kind } : {}),
        ...(confidence ? { confidence } : {}),
        ...(parallel !== undefined ? { parallel } : {}),
      });
    }
    return out;
  }

  /**
   * §5.5 #17-17 / §3.6 — 작업 장부(Task) 훅을 목표 단계로 흘린다(`TaskCreate`/`TaskUpdate` 도구가 `TaskCreated`/`TaskCompleted` 훅을 낸다).
   * 단계 목록은 본문(제목)으로 이어 붙인다 — "같은 본문이 같은 항목"이고 `rebuildGoalSteps` 가 그 규칙으로 id 를 물려준다.
   * 별도 장부(새 저장소)를 들지 마라 — 그것만 따로 비워지거나 새는 자리가 하나 더 생긴다.
   * 우리 관할이 아닌 세션(agentId·subAgentId 미상)은 지나간다 — 남의 세션 훅으로 카드를 만들지 않는다.
   */
  function ingestTaskLedgerHook(
    body: HookEventPayload,
    agentId: string | null,
    subAgentId: string | null,
  ): void {
    if (!agentId || !subAgentId || !graphManager.isSessionGoalEnabled(agentId, subAgentId)) return;
    const rec = body as unknown as Record<string, unknown>;
    const subject = typeof rec['task_subject'] === 'string' ? rec['task_subject'].trim() : '';
    if (!subject) return; // 제목이 없으면 화면에 적을 것이 없다

    const done = body.hook_event_name === 'TaskCompleted';
    const prev = graphManager.getSessionGoal(subAgentId)?.steps ?? [];
    const carried = prev.map((s) => ({ text: s.text, status: s.status }));
    const idx = carried.findIndex((s) => s.text === subject);
    if (idx >= 0) {
      const hit = carried[idx];
      // 완료 신고만 상태를 올린다. 생성 신고가 이미 진행 중인 항목을 pending 으로 되돌리면
      //   화면의 퍼센트가 뒤로 간다(사용자에게는 그게 곧 "되감김"으로 읽힌다).
      if (hit && done) carried[idx] = { text: hit.text, status: 'done' };
    } else {
      carried.push({ text: subject, status: done ? 'done' : 'pending' });
    }

    const existing = graphManager.getSessionGoal(subAgentId);
    if (existing) {
      graphManager.noteSessionGoalProgress(subAgentId, { steps: carried, source: 'plan' });
    } else {
      // 목표가 아직 없으면 **이 장부가 곧 목표**다 — `TodoWrite` 경로와 같은 규칙(§5.5 #17-17 ⑨).
      graphManager.setSessionGoal({
        agentId,
        subAgentId,
        text: subject.slice(0, SESSION_GOAL_TEXT_MAX),
        status: 'active',
        steps: carried,
        authoredBy: 'session',
      });
    }
    broadcastSnapshot();
  }

  registerSessionGoalRoutes(app, { parseGoalSteps, broadcastSnapshot, saveCheckpoint });

  registerContextInventoryRoutes(app, { assembleContextParts, broadcastSnapshot, saveCheckpoint });

  registerAgentLifecycleRoutes(app, {
    respondNoProjectFolder, currentOrchestraReadiness, respondOrchestraCheck, broadcastSnapshot, saveCheckpoint,
    autoAgentRuntime, parseCritiqueVerdict,
  });

  const { createWorktreeUnder, runGit, getWorktreeBranch, performWorktreeMerge } = registerWorktreeRoutes(app, { respondNoProjectFolder, broadcastSnapshot, saveCheckpoint });

  const { collectWorktreeChanges, captureReviewEvidence, maybeCreateReviewRequest, enqueueAgentCommand } = registerReviewRoutes(app, { runGit, getWorktreeBranch, broadcastSnapshot, saveCheckpoint, commandQueues, processNextCommand, performWorktreeMerge });

  registerGitRoutes(app, { runGit, broadcastSnapshot });

  registerAgentSessionRoutes(app, {
    broadcastSnapshot, saveCheckpoint, scheduleCheckpoint, commandQueues, processNextCommand, isReadOnlyHookAgentId,
    cancelOrchestraForSession, stopSessionLoop, settleDispatchCommand: (...a) => settleDispatchCommand(...a),
    sealStoppedHeir, archiveCompletedCommands, flushOrchestraResults, stopSessionLoopsForAgent, clearSessionLoopTimer,
    completedCommandArchive,
  });

  /**
   * §5.3 #9-1 (P)(b) — 조용한 압축이 도는 동안 실행 중으로 보이던 명령을 [중지]가 봉합한다.
   * 큐의 사실은 `queued` 지만 화면은 실행 중으로 그렸다(`displayCommands`, 가려내는 규칙은 같은 `silentPreCompactHeirs`) — 다른 대기 명령처럼 버리면 말풍선이 통째로 사라지므로 `[Stopped by user]` 로 대화에 남긴다. 자리는 압축이 나간 시각.
   * 위임 장부는 호출자가 "나가기 전 취소"로 내린다 — CLI 에 닿은 적이 없다.
   */
  function sealStoppedHeir(c: QueuedCommand, silentStartedAt: number | undefined): QueuedCommand {
    c.status = 'completed';
    c.result = '[Stopped by user]';
    c.stopReason = 'cancelled'; // §5.5 #17-12 ③-6 — 사용자 [중지]가 봉합한 턴
    if (c.startedAt === undefined && silentStartedAt !== undefined) c.startedAt = silentStartedAt;
    return c;
  }

  const { invalidatePluginStateCache } = registerSkillRoutes(app);

  registerAgentConfigRoutes(app, { broadcastSnapshot, saveCheckpoint });

  const { appLinkGate } = registerPermissionRoutes(app, { agentConfigForTurn, broadcastSnapshot, saveCheckpoint });

  registerSafetyRoutes(app, {
    refreshHookPolicy, broadcastSnapshot, saveCheckpoint, isReadOnlyHookAgentId, sessionRolloverStatusFor, compactTables,
    pendingPreCompact,
  });

  registerEngineRoutes(app, { broadcastSnapshot });

  registerAgentCardRoutes(app, { broadcastSnapshot, compactRequestedSubs, saveCheckpoint, scheduleCheckpoint, captureReviewEvidence });

  registerCmdTerminalRoutes(app, { broadcastSnapshot, notifyCmdSignal, saveCheckpoint });

  registerAgentFeedbackRoutes(app, { broadcastSnapshot, saveCheckpoint, findProjectRoot, isWithinOpenableRoots });

  /** 물리 엔진 위치 일괄 저장 (PATCH + POST — sendBeacon은 POST만 지원) */
  function handleBatchPositions(req: import('express').Request, res: import('express').Response): void {
    try {
      const { positions } = req.body as { positions?: Array<{ id: string; x: number; y: number }> };
      if (!Array.isArray(positions) || !positions.every((position) => position
        && typeof position.id === 'string' && Number.isFinite(position.x) && Number.isFinite(position.y))) {
        res.status(400).json({ error: 'positions array required' });
        return;
      }
      const changedProjects = graphManager.updateBubblePositionsBatch(positions);
      const saveProjects = [...new Set([...changedProjects, ...saveScheduler.retryFailedWrites()])];
      if (saveProjects.length > 0) saveCheckpoint({ projectNames: saveProjects });
      if (changedProjects.length > 0) {
        logger.info(`Batch positions saved: ${positions.length} nodes`);
        broadcastSnapshot();
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('batch positions save failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  }
  app.patch('/api/bubbles/positions', handleBatchPositions);
  app.post('/api/bubbles/positions', handleBatchPositions);

  registerBubbleRoutes(app, { saveCheckpoint, broadcastSnapshot });

  registerWorkspaceFileRoutes(app, { isWithinOpenableRoots });

  registerToolingRoutes(app, { isWithinOpenableRoots, invalidatePluginStateCache });

  registerAutoGoalRoutes(app, { scheduleCheckpoint, broadcastSnapshot });

  registerOrchestraRoutes(app, {
    scheduleCheckpoint, broadcastSnapshot, currentOrchestraReadiness, respondOrchestraCheck, reprobeOrchestraEngine,
    commandQueues, conductorRuleArgs,
  });

  registerDebugRoutes(app, { isWithinOpenableRoots, broadcastSnapshot, saveCheckpoint });

  registerDisplayLimitRoutes(app, { saveCheckpoint });

  registerSettingsRoutes(app, { saveCheckpoint, broadcastSnapshot, pumpTokenSaverQueues, runProjectStorageCleanup });

  const { allProjectInfosForStorage } = registerProjectRoutes(app, { broadcastSnapshot, saveCheckpoint });

  registerTaskEdgeRoutes(app, { broadcastSnapshot, saveCheckpoint });

  registerContiRoutes(app, { broadcastSnapshot, saveCheckpoint });

  registerCanvasItemRoutes(app, { broadcastSnapshot, saveCheckpoint });

  const { playProjectPath, playRecipeWithinProject } = registerPlayRoutes(app, { broadcastSnapshot, saveCheckpoint, port, commandQueues, processNextCommand });

  registerVerificationRoutes(app, {
    verificationAutomation, removeDemoFrames, broadcastSnapshot, saveCheckpoint, resolveVerifyRecipe, isReadOnlyHookAgentId,
    startVerificationRun, commandQueues, processNextCommand, demoFramesDir, playProjectPath, playRecipeWithinProject,
  });

  registerSpecDocRoutes(app, { broadcastSnapshot, saveCheckpoint });


  // ─── §5.18 — 에이전트 랩 (같은 과제를 설정만 바꿔 N벌) ───

  /**
   * §5.18 — 그 턴이 끝났다. 랩 변형이면 결과를 적는다. 리뷰 레인과 같은 자리(`setOnComplete`)·같은 함수(`collectWorktreeChanges`) — 새 수집기 ❌.
   * 못 읽은 값은 비워 둔다(§5.18 "측정 없음과 0 을 구분한다").
   */
  async function maybeFinishLabVariant(agentId: string, done: QueuedCommand[]): Promise<void> {
    const hit = graphManager.findLabVariantByAgent(agentId);
    if (!hit) return;
    const { run, variant } = hit;
    const completion = captureLabCompletion(variant.result, done, (cmd, criteria) => {
      const cards = graphManager.getSnapshot().agentReviews?.[agentId] ?? [];
      const priorChecks = cards.filter((card) => card.turnId === cmd.id && card.subAgentId === cmd.subAgentId)
        .flatMap((card) => card.evidence?.checks ?? []);
      return captureReviewEvidence(agentId, cmd.subAgentId ?? undefined, cmd.id, criteria, { checks: priorChecks }).checks;
    });
    if (!completion) return;
    const { command, status, acceptance } = completion;
    const finishedAt = Date.now();
    const { inputTokens, outputTokens } = command;
    const sub = command.subAgentId ? subAgentManager.getSub(command.subAgentId) : undefined;
    const model = sub?.modelName ?? variant.result?.testedConfig?.model ?? graphManager.getAgentConfig(agentId)?.model;

    // 변경분 — 그 변형의 워크트리에서 부모 대비 실제로 달라진 것(§5.16 과 같은 셈법).
    let filesChanged: number | undefined;
    let additions: number | undefined;
    let deletions: number | undefined;
    try {
      const projectName = variant.worktreeProjectName;
      const info = projectName ? graphManager.getProjectByName(projectName) : undefined;
      if (info?.parentProjectPath) {
        const wtAbs = info.path.replace(/\//g, path.sep);
        const parentAbs = info.parentProjectPath.replace(/\//g, path.sep);
        const branch = await getWorktreeBranch(parentAbs, wtAbs);
        const changes = await collectWorktreeChanges(parentAbs, wtAbs, branch);
        filesChanged = changes.files.length;
        additions = changes.files.reduce((sum, f) => sum + f.additions, 0);
        deletions = changes.files.reduce((sum, f) => sum + f.deletions, 0);
      }
    } catch (err) {
      logger.warn(`[agent-lab] change collection failed agent=${agentId}`, err);
    }

    const pricing = model ? getModelPricing(model) : undefined;
    const costUsd = estimateLabCostUsd({
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(pricing ? { pricing: { input: pricing.input, output: pricing.output } } : {}),
    });

    const summary = command.result?.trim();

    const updated = graphManager.finishLabVariant(run.id, variant.id, {
      status,
      acceptance, commandId: command.id, finishedAt,
      ...(filesChanged !== undefined ? { filesChanged } : {}),
      ...(additions !== undefined ? { additions } : {}),
      ...(deletions !== undefined ? { deletions } : {}),
      ...(inputTokens !== undefined ? { inputTokens } : {}),
      ...(outputTokens !== undefined ? { outputTokens } : {}),
      ...(costUsd !== undefined ? { costUsd } : {}),
      ...(model ? { model } : {}),
      ...(summary ? { summary } : {}),
      ...(status !== 'success' && summary ? { error: summary } : {}),
    });
    if (!updated) return;
    broadcastSnapshot();
    saveCheckpoint();
    logger.info(`[agent-lab] variant finished run=${run.id} variant=${variant.label} status=${status} files=${filesChanged ?? '-'} cost=${costUsd ?? '-'}`);
  }

  registerLabRoutes(app, { broadcastSnapshot, saveCheckpoint, createWorktreeUnder, enqueueAgentCommand });

  const { maybeFinishShelfPromptRun } = registerShelfRoutes(app, { broadcastSnapshot, saveCheckpoint, respondNoProjectFolder, enqueueAgentCommand });

  /** DELETE /api/spec-docs/:id/items/:itemId/task — 항목에서 카드 연결만 끊는다(에이전트는 남는다). */
  app.delete('/api/spec-docs/:id/items/:itemId/task', (req, res) => {
    try {
      const ok = graphManager.detachSpecTask(req.params['id']!, req.params['itemId']!);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'spec item not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE spec task link failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  registerCanvasPasteRoutes(app, { broadcastSnapshot, saveCheckpoint });

  // §5.3 #10-2 (위임 결과 복구) — 결과는 대기 소켓이 아니라 장부가 쥔다. 대기는 여럿이 걸 수 있고 하나가 풀려도(제한시간·연결 끊김) 작업은 돈다 — 끝나면 장부에 적고 남은 대기에만 건넨다.
  //   메모리 장부라 앱 재시작을 넘지 않는다.
  const dispatchJobs = createDispatchJobRegistry();
  const dispatchWaiters = createDispatchWaiterHub<DispatchJob>();
  const orchestraResults = new OrchestraResultCollector();
  let orchestraCompletionDepth = 0;
  let completingCommands = false;
  let completeCommandsAgain = false;
  const DISPATCH_LOOKUP_HTTP_STATUS = { 'requester-required': 400, forbidden: 403, 'not-found': 404 } as const;

  /**
   * §5.3 #10-2 — 이 세션이 띄우고 아직 끝난 결과를 받지 못한 위임. 턴 끝 가드와 다음 턴 안내가 같은 목록을 쓴다.
   * 엣지를 지운 작업은 뺀다 — 사용자가 걷어 낸 위임 때문에 그 세션의 턴이 계속 실패로 끝나지 않게.
   */
  const pendingDispatchResultsFor = (subAgentId: string): DispatchJob[] =>
    dispatchJobs.listUndelivered({ requesterSubAgentId: subAgentId }).filter((job) => !!graphManager.getTaskEdge(job.edgeId));

  /** `agentId` — 이 주소를 받을 조회자. 위임 조회자에게 소스 id 를 실어 주면 남의 이름으로 부르게 된다. */
  const dispatchStatusUrl = (job: DispatchJob, agentId: string = job.sourceAgentId): string =>
    `/api/task-edges/dispatch/${encodeURIComponent(job.cmdId)}?agentId=${encodeURIComponent(agentId)}`;

  /** 결과를 받아야 하는 작업인데 아직 끝나지 않았다 — 이 응답은 "접수됨"이지 결과가 아니다. */
  const isDispatchResultPending = (job: DispatchJob): boolean =>
    job.expectsResult === true && !isTerminalDispatchJobStatus(job.status);

  /** 진행 중 응답에 싣는 다음 할 일 — 다시 dispatch 하면 같은 일이 두 번 돈다. */
  const dispatchPendingNext = (job: DispatchJob): string =>
    `The task is still ${job.status} and its result has not reached you. Do not dispatch it again. `
    + `Retrieve it with this cmdId (GET statusUrl with &waitMs=60000, or the status tool) until status is completed, error or cancelled; `
    + 'ending the turn without the result is recorded as a failure.';

  /**
   * dispatch 응답 몸체 — 기다린 쪽·선반환·재시도가 같은 모양을 받는다. `ok` 는 끝난 작업이면 "끝까지 해냈다",
   * 결과를 받아야 하는 작업이 아직 도는 중이면 `false`(+`pending`) — 결과 없는 접수를 성공으로 읽지 않게. 그 외 접수는 `true`.
   */
  const dispatchResponseBody = (job: DispatchJob, extra: Record<string, unknown>): Record<string, unknown> => {
    const pending = isDispatchResultPending(job);
    return {
      ok: isTerminalDispatchJobStatus(job.status) ? isDispatchJobSucceeded(job) : !pending,
      dispatched: true,
      cmdId: job.cmdId,
      status: job.status,
      ...(job.result !== undefined ? { result: job.result } : {}),
      ...(job.errorMessage !== undefined ? { errorMessage: job.errorMessage } : {}),
      ...(job.usageLimit ? { usageLimit: job.usageLimit } : {}),
      ...(job.requestKey !== undefined ? { requestKey: job.requestKey } : {}),
      ...(job.statusGrants?.length ? { statusGrants: job.statusGrants } : {}),
      statusUrl: dispatchStatusUrl(job),
      ...(pending ? { pending: true, next: dispatchPendingNext(job) } : {}),
      ...extra,
    };
  };

  /**
   * 끝난 결과를 실은 응답이 **다 나간 뒤에** 요청자가 받은 것으로 적는다(`finish`). 쓰기 전에 연결이 끊기면 적지 않는다 —
   * 그 결과는 cmdId 로 다시 받는다. 진행 중 응답·결과를 받지 않아도 되는 작업은 적지 않는다.
   */
  const markDispatchDeliveredOnFinish = (res: express.Response, job: DispatchJob): void => {
    if (job.expectsResult !== true || !isTerminalDispatchJobStatus(job.status)) return;
    // 이미 끊긴 응답(loopback 주입 응답은 끊긴 뒤에도 `end` 에서 finish 를 낸다)은 받은 것이 아니다.
    if (res.destroyed) return;
    res.once('finish', () => { if (!res.destroyed) dispatchJobs.markDelivered(job.cmdId); });
  };

  /**
   * §5.3 #10-2 — 이 dispatch 를 부른 세션(서브에이전트). 결과를 **그 턴**에 묶는 키다.
   * 이름(`x-vibisual-source-subagent`)을 밝혔으면 소스 에이전트의 세션이어야 한다(자기 신고라 위조 방지가 아니라 오조회 방지).
   * 이름이 없으면 소스 에이전트에서 **지금 도는 세션이 딱 하나일 때만** 그 세션으로 본다 — 둘 이상이면 누구인지 모르므로 묶지 않는다.
   */
  const resolveDispatchRequesterSub = (
    raw: unknown,
    sourceAgentId: string,
  ): { ok: true; subAgentId?: string } | { ok: false; httpStatus: number; error: string } => {
    const named = resolveDispatchRequester(raw);
    if (!named.ok) return { ok: false, httpStatus: 400, error: 'conflicting-requester-subagent' };
    if (named.agentId !== undefined) {
      return subAgentManager.getSub(named.agentId)?.parentAgentId === sourceAgentId
        ? { ok: true, subAgentId: named.agentId }
        : { ok: false, httpStatus: 403, error: 'subagent does not belong to the source agent' };
    }
    const running = new Set<string>();
    for (const queue of commandQueues.values()) {
      for (const c of queue) {
        if (c.status === 'executing' && c.subAgentId && subAgentManager.getSub(c.subAgentId)?.parentAgentId === sourceAgentId) running.add(c.subAgentId);
      }
    }
    const [only] = running;
    return running.size === 1 && only !== undefined ? { ok: true, subAgentId: only } : { ok: true };
  };

  /** 명령이 아직 큐에 있으면 그 자리. 끝난 명령은 완료 경로가 큐에서 빼 아카이브로 옮긴다. */
  const findQueuedDispatchCommand = (cmdId: string): { sessionId: string; cmd: QueuedCommand } | undefined => {
    for (const [sessionId, queue] of commandQueues) {
      const cmd = queue.find((c) => c.id === cmdId);
      if (cmd) return { sessionId, cmd };
    }
    return undefined;
  };

  /** 장부를 실제 큐와 맞춘 최신 모습 — `executing` 은 여기서 적는다. 끝 상태는 명령이 큐를 떠나는 자리만 적는다. */
  const currentDispatchJob = (cmdId: string): DispatchJob | undefined => {
    if (findQueuedDispatchCommand(cmdId)?.cmd.status === 'executing') dispatchJobs.markExecuting(cmdId);
    const lookup = dispatchJobs.get(cmdId);
    return lookup.ok ? lookup.job : undefined;
  };

  /** Called only after completion has queued every critique/rework successor. */
  function flushOrchestraResults(): void {
    if (orchestraCompletionDepth > 0) return;
    for (const runId of orchestraResults.activeRunIds()) {
      const run = graphManager.findOrchestraRun(runId);
      const pending = [...commandQueues.values()].some((queue) => queue.some((cmd) =>
        cmd.orchestraRunId === runId && cmd.id !== run?.commandId
        && (cmd.status === 'queued' || cmd.status === 'executing')));
      const outcome = orchestraResults.finish(runId, pending);
      if (!outcome) continue;
      const job = dispatchJobs.finish(outcome.commandId, outcome);
      if (!job) continue;
      graphManager.setTaskEdgeStatus(job.edgeId, outcome.status, outcome.result, outcome.status === 'error' ? outcome.result : undefined);
      const artifact = graphManager.getBundleArtifact(job.edgeId);
      if (artifact) graphManager.setTaskEdgeStatus(artifact.id, outcome.status, outcome.result);
      dispatchWaiters.settle(job.cmdId, job);
    }
  }

  /** Stop only this run's delegated work, including an entry already awaiting review. */
  function cancelOrchestraWork(runId: string, reason: string): void {
    const entryId = orchestraResults.cancel(runId);
    if (!entryId) return;
    const run = graphManager.findOrchestraRun(runId);
    graphManager.updateOrchestraRun(runId, (r) => ({ ...r, phase: 'error', endedAt: r.endedAt ?? Date.now() }));
    const executing: QueuedCommand[] = [];
    orchestraCompletionDepth++;
    try {
      for (const [sessionId, queue] of commandQueues) {
        const removed = queue.filter((cmd) => cmd.orchestraRunId === runId && cmd.id !== run?.commandId && cmd.status === 'queued');
        commandQueues.set(sessionId, queue.filter((cmd) => !removed.includes(cmd)));
        for (const cmd of removed) {
          cmd.status = 'error';
          cmd.stopReason = 'cancelled';
          cmd.result = `[Stopped by user] ${reason}`;
          settleDispatchCommand(cmd, { outcome: { status: 'cancelled', errorMessage: reason }, updateEdge: true });
        }
        if (removed.length) archiveCompletedCommands(sessionId, removed);
        executing.push(...queue.filter((cmd) => cmd.orchestraRunId === runId && cmd.id !== run?.commandId && cmd.status === 'executing'));
      }
      for (const cmd of executing) {
        if (cmd.subAgentId && subAgentManager.stop(cmd.subAgentId)) continue;
        cmd.status = 'error';
        cmd.stopReason = 'cancelled';
        cmd.result = `[Stopped by user] ${reason}`;
        settleDispatchCommand(cmd, { outcome: { status: 'cancelled', errorMessage: reason }, updateEdge: true });
        for (const [sessionId, queue] of commandQueues) {
          if (!queue.includes(cmd)) continue;
          commandQueues.set(sessionId, queue.filter((item) => item !== cmd));
          archiveCompletedCommands(sessionId, [cmd]);
          break;
        }
      }
      const job = dispatchJobs.finish(entryId, { status: 'cancelled', errorMessage: reason });
      if (job) {
        graphManager.setTaskEdgeStatus(job.edgeId, 'error', undefined, reason);
        const artifact = graphManager.getBundleArtifact(job.edgeId);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'error', undefined, reason);
        dispatchWaiters.settle(entryId, job);
      }
    } finally {
      orchestraCompletionDepth--;
      flushOrchestraResults();
    }
  }

  function cancelOrchestraForSession(agentId: string, subAgentId?: string): void {
    for (const queue of commandQueues.values()) {
      for (const cmd of [...queue]) {
        if (!cmd.orchestraRunId || (subAgentId && cmd.subAgentId !== subAgentId)) continue;
        const run = graphManager.findOrchestraRun(cmd.orchestraRunId);
        if (run?.agentId !== agentId || run.commandId !== cmd.id) continue;
        graphManager.updateOrchestraRun(run.runId, (r) => ({ ...r, phase: 'error', endedAt: r.endedAt ?? Date.now() }));
        if (cmd.subAgentId) orchestraTurnConfigs.delete(cmd.subAgentId);
        if (cmd.subAgentId) configTrimTurnConfigs.delete(cmd.subAgentId);
        cancelOrchestraWork(run.runId, 'conductor stopped by user');
      }
    }
  }

  /**
   * 큐를 떠난 위임 명령 하나의 끝을 장부에 적고 기다리던 대기에 건넨다. 큐를 떠나는 모든 자리(완료 콜백 · 중지 · 좀비 봉합 · 큐에서 지우기 · 취소)가 여기를 지난다 — 하나라도 빠지면 장부에서 영영 진행 중이고 동기 대기가 안 풀린다.
   * `updateEdge` — 완료 콜백은 엣지를 스스로 내리므로 끄고, 그 밖의 자리만 켠다(`completed`→completed · 그 외→error). 한 번도 안 나간 명령(`neverStarted`)은 `idle`.
   */
  const settleDispatchCommand = (
    cmd: QueuedCommand,
    options: { outcome?: DispatchJobOutcome; updateEdge?: boolean; neverStarted?: boolean } = {},
  ): void => {
    if (!cmd.edgeId) return;
    if (options.updateEdge) {
      const artifact = graphManager.getBundleArtifact(cmd.edgeId);
      if (options.neverStarted) {
        graphManager.setTaskEdgeStatus(cmd.edgeId, 'idle');
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'idle');
      } else {
        const edgeStatus: 'completed' | 'error' = cmd.status === 'completed' ? 'completed' : 'error';
        const errMsg = cmd.status === 'error' ? (cmd.result ?? 'subagent error') : undefined;
        graphManager.setTaskEdgeStatus(cmd.edgeId, edgeStatus, cmd.result, errMsg);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, edgeStatus, cmd.result, errMsg);
      }
    }
    const usageLimit = cmd.subAgentId ? subAgentManager.getSub(cmd.subAgentId)?.usageLimit : undefined;
    const outcome = options.outcome ?? dispatchOutcomeFromCommand(cmd, usageLimit);
    if (!outcome) return;
    if (cmd.orchestraRunId) {
      const edge = graphManager.getTaskEdge(cmd.edgeId);
      orchestraResults.record(cmd.orchestraRunId, { id: cmd.id, ...outcome },
        edge?.kind === 'critique' && (edge.bundleRole ?? 'primary') === 'primary'
          ? { critiqueEdgeId: edge.id, critiqueVerdict: parseCritiqueVerdict(outcome.result ?? '').verdict }
          : edge?.bundleRole === 'auto-rework' ? { reworkAgentId: edge.targetAgentId } : undefined);
      if (orchestraResults.isEntry(cmd.orchestraRunId, cmd.id)) {
        // The ordinary entry turn has ended, but automatic verification may still be running.
        // Same run continues, so the run marker must not advance (it would replay the sending pulse).
        graphManager.setTaskEdgeStatus(cmd.edgeId, 'executing', undefined, undefined, { sameRun: true });
        const artifact = graphManager.getBundleArtifact(cmd.edgeId);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'executing', undefined, undefined, { sameRun: true });
        flushOrchestraResults();
        return;
      }
    }
    const job = dispatchJobs.finish(cmd.id, outcome);
    if (job) dispatchWaiters.settle(cmd.id, job);
    flushOrchestraResults();
  };

  /**
   * 끝날 때까지 이 응답을 붙든다. 제한시간·연결 close 는 대기만 푼다 — 엣지·장부는 건드리지 않는다(기다림의 끝은 일의 실패가 아니다).
   * loopback 리스너는 요청을 in-process 로 다시 주입한다 — dispatch 경로는 바깥 연결 끊김이 안쪽 응답의 `close` 로 넘어온다(끊긴 호출자에게 건넸다고 적지 않게). 넘겨받지 못한 대기는 제한시간이나 작업 끝에 걷힌다.
   */
  const holdForDispatchResult = (
    res: express.Response,
    cmdId: string,
    timeoutMs: number,
    extra: Record<string, unknown>,
  ): void => {
    const latest = currentDispatchJob(cmdId);
    if (!latest) {
      res.status(404).json({ ok: false, error: 'not-found', cmdId });
      return;
    }
    if (isTerminalDispatchJobStatus(latest.status)) {
      markDispatchDeliveredOnFinish(res, latest);
      res.json(dispatchResponseBody(latest, { waited: true, ...extra }));
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const release = dispatchWaiters.add(cmdId, (finished) => {
      if (timer) clearTimeout(timer);
      if (res.headersSent) return;
      markDispatchDeliveredOnFinish(res, finished);
      res.json(dispatchResponseBody(finished, { waited: true, ...extra }));
    });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        release();
        if (res.headersSent) return;
        const snapshot = currentDispatchJob(cmdId) ?? latest;
        markDispatchDeliveredOnFinish(res, snapshot);
        res.status(202).json(dispatchResponseBody(snapshot, { waited: true, timedOut: true, timeout: true, timeoutMs, ...extra }));
      }, timeoutMs);
    }
    res.on('close', () => {
      if (res.writableEnded) return;
      if (timer) clearTimeout(timer);
      release();
    });
  };

  /**
   * POST /api/task-edges/dispatch — 소스 세션이 직접 불러 엣지 위임 실행. body `{ edgeId, instruction }`.
   *  - 타겟 에이전트 세션 큐에 edgeId 포함 명령 푸시 → subagent 가 실제 Claude 프로세스로 실행
   *  - `returnFormat='both'` 번들에 artifact 자매 엣지가 있고 그 target 이 실에이전트면 완료까지 응답 홀드, 아니면 즉시 `{ dispatched: true }`
   *  §5.3 #10-2 — 어느 쪽이든 결과는 장부에 남고 `statusUrl` 로 다시 받는다. `?wait=false`(JSON `wait:false`)면 홀드 대상이어도 즉시 반환.
   *  - `requestKey`(`?requestKey=`·`x-vibisual-request-key`·JSON) → 같은 (소스·엣지·키)면 새로 띄우지 않고 기존 작업. 요청자 id(`x-vibisual-source-agent`·`?agentId=`·JSON `agentId`)는 소스와 같아야 한다.
   */
  app.post('/api/task-edges/dispatch', (req, res) => {
    // 두 경로 수용:
    //  (1) 신규(권장) — raw text 본문 + `?edgeId=` 쿼리. instruction 손escape 불필요(heredoc 그대로).
    //  (2) 후방호환 — JSON 본문 `{ edgeId, instruction }`.
    let edgeId: string | undefined;
    let instruction: string | undefined;
    const q = req.query as { edgeId?: unknown; wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown };
    let jsonBody: { wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown } = {};
    if (typeof req.body === 'string') {
      // express.text() 가 파싱한 raw 본문. edgeId 는 쿼리(우선) 또는 헤더.
      const qid = typeof q.edgeId === 'string' ? q.edgeId : undefined;
      const hid = typeof req.headers['x-edge-id'] === 'string' ? (req.headers['x-edge-id'] as string) : undefined;
      edgeId = qid ?? hid;
      // 끝의 쉘/heredoc 잔여 개행·CR 만 정리(중간 본문은 보존).
      instruction = req.body.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    } else {
      const body = (req.body ?? {}) as { edgeId?: unknown; instruction?: unknown; wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown };
      jsonBody = body;
      if (typeof body.edgeId === 'string') edgeId = body.edgeId;
      if (typeof body.instruction === 'string') instruction = body.instruction;
      // JSON 경로에서도 쿼리 edgeId 허용(혼용 안전).
      if (!edgeId && typeof q.edgeId === 'string') edgeId = q.edgeId;
    }
    if (typeof edgeId !== 'string' || edgeId.length === 0 || typeof instruction !== 'string' || instruction.trim().length === 0) {
      res.status(400).json({ ok: false, error: 'edgeId (query ?edgeId= or JSON body) and non-empty instruction (raw text body or JSON body.instruction) required' });
      return;
    }
    const edge = graphManager.getTaskEdge(edgeId);
    if (!edge) { res.status(404).json({ ok: false, error: 'edge not found' }); return; }
    // §5.3 #10-2 — 요청자 id 는 헤더(코덱스 다리)·쿼리·JSON 어디로 와도 같은 규칙이다. 서로 다르면 누구인지 모른다.
    const requester = resolveDispatchRequester(req.headers['x-vibisual-source-agent'], q.agentId, jsonBody.agentId);
    if (!requester.ok) { res.status(400).json({ ok: false, error: requester.reason }); return; }
    if (requester.agentId !== undefined && requester.agentId !== edge.sourceAgentId) {
      res.status(403).json({ ok: false, error: 'edge does not belong to the source agent' });
      return;
    }
    const requesterSub = resolveDispatchRequesterSub(req.headers['x-vibisual-source-subagent'], edge.sourceAgentId);
    if (!requesterSub.ok) { res.status(requesterSub.httpStatus).json({ ok: false, error: requesterSub.error }); return; }
    const requesterSubAgentId = requesterSub.subAgentId;
    const dispatchOrchestraRunId = orchestraRunForDispatch(commandQueues.values(), requesterSubAgentId);
    const dispatchOrchestraRun = dispatchOrchestraRunId ? graphManager.findOrchestraRun(dispatchOrchestraRunId) : undefined;
    if (dispatchOrchestraRun) {
      const participants = new Set([dispatchOrchestraRun.agentId, ...dispatchOrchestraRun.memberAgentIds]);
      if (dispatchOrchestraRun.phase !== 'dispatched' || dispatchOrchestraRun.endedAt !== undefined
        || !participants.has(edge.sourceAgentId) || !participants.has(edge.targetAgentId)) {
        res.status(409).json({ ok: false, error: 'orchestra-dispatch-outside-plan' });
        return;
      }
    }
    if ((edge.bundleRole ?? 'primary') !== 'primary') {
      res.status(400).json({ ok: false, error: 'dispatch only allowed on primary/command edge, not auto-artifact' });
      return;
    }
    const requestKeyParse = parseDispatchRequestKey(req.headers['x-vibisual-request-key'], q.requestKey, jsonBody.requestKey);
    if (!requestKeyParse.ok) { res.status(400).json({ ok: false, error: requestKeyParse.reason }); return; }
    const { requestKey } = requestKeyParse;
    // 재시도 키는 이미 끝난 결과를 돌려주는 자리다 — 바깥 프로세스는 자기가 누구인지 밝혀야 쓸 수 있다(생략으로 우회 ❌).
    //   키 없는 dispatch 는 종전 그대로(토큰만으로) 받는다.
    if (requestKey !== undefined && req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE && requester.agentId === undefined) {
      res.status(400).json({ ok: false, error: 'requester-required', detail: 'requestKey needs x-vibisual-source-agent header or ?agentId=' });
      return;
    }
    // §5.3 #10-2 위임 조회 — 부모가 이 위임의 대상에게 조회를 넘길 작업 목록. 목록이 곧 권한 범위라 이름을 밝힌 쪽만 넘긴다.
    const statusGrantsParse = parseDispatchStatusGrants(req.headers['x-vibisual-status-cmd-ids'], q.statusCmdIds, jsonBody.statusCmdIds);
    if (!statusGrantsParse.ok) { res.status(400).json({ ok: false, error: statusGrantsParse.reason }); return; }
    const statusGrants = statusGrantsParse.cmdIds;
    if (statusGrants.length && req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE && requester.agentId === undefined) {
      res.status(400).json({ ok: false, error: 'requester-required', detail: 'statusCmdIds needs x-vibisual-source-agent header or ?agentId=' });
      return;
    }
    const wait = parseDispatchWait(q.wait, jsonBody.wait);
    const fingerprint = dispatchRequestFingerprint(instruction, statusGrants);

    // 대기 여부: artifact 엣지의 target 이 실제 살아있는 에이전트면 결과 돌려줄 채널이 있음 → 홀드.
    // 없거나(returnFormat != 'both') artifact.targetAgentId 가 미등록이면 즉시 반환.
    const artifact = graphManager.getBundleArtifact(edgeId);
    const artifactTargetLive = artifact
      ? graphManager.findSnapshotAgent(artifact.targetAgentId) !== null
      : false;
    // 엣지 timeoutMs 가 양수면 그 ms, 미설정/0 이면 TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS(기본 0=무제한). 유효 timeout ≤0 이면 타이머 없이 타겟 완료까지 홀드(§5.3 미설정=무제한, i18n placeholder "unlimited").
    // §5.3 #10-2 — 제한시간이 지나면 대기만 푼다(엣지를 error 로 내리지 않는다).
    const timeoutMs = edge.timeoutMs && edge.timeoutMs > 0
      ? edge.timeoutMs
      : TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS;

    // §5.3 #10-2 — 같은 요청의 재시도면 **아무것도 새로 만들지 않는다**(서브에이전트·큐·엣지 상태 전부).
    //   큐 상한보다 먼저 본다 — 재시도는 큐를 늘리지 않으므로 꽉 찬 큐가 막을 일이 아니다.
    if (requestKey !== undefined) {
      const existing = dispatchJobs.findByRequestKey(edge.sourceAgentId, edgeId, requestKey);
      if (existing) {
        if (isDispatchRequestKeyConflict(existing, fingerprint)) {
          res.status(409).json({
            ok: false,
            error: 'request-key-reused-with-different-instruction',
            cmdId: existing.cmdId,
            statusUrl: dispatchStatusUrl(existing),
          });
          return;
        }
        const job = currentDispatchJob(existing.cmdId) ?? existing;
        logger.info(`dispatch(${edgeId}): request key reused → ${job.cmdId} (${job.status}) — not re-queued`);
        if (wait && artifactTargetLive && !isTerminalDispatchJobStatus(job.status)) {
          holdForDispatchResult(res, job.cmdId, timeoutMs, { reused: true });
          return;
        }
        markDispatchDeliveredOnFinish(res, job);
        res.json(dispatchResponseBody(job, { waited: false, reused: true, waitForResult: artifactTargetLive, timeoutMs }));
        return;
      }
    }

    // §5.3 #10-2 — 요청 키가 달라도, 같은 세션이 같은 지시로 띄우고 **아직 결과를 받지 못한** 작업이 있으면 새로 띄우지 않는다.
    //   조회가 거절·실패한 뒤 모델이 다시 dispatch 해도 같은 일이 두 번 돌지 않고 기존 cmdId 의 결과를 이어 받는다.
    //   세션을 모르면 묶지 않는다 — 누구의 기다림인지 모르는 채 남의 작업을 넘겨주지 않는다.
    if (artifactTargetLive && requesterSubAgentId !== undefined) {
      const pendingSame = dispatchJobs.findUndeliveredDuplicate({ sourceAgentId: edge.sourceAgentId, edgeId, fingerprint, requesterSubAgentId });
      if (pendingSame) {
        const job = currentDispatchJob(pendingSame.cmdId) ?? pendingSame;
        logger.info(`dispatch(${edgeId}): same instruction still awaiting its result → ${job.cmdId} (${job.status}) — not re-queued`);
        if (wait && !isTerminalDispatchJobStatus(job.status)) {
          holdForDispatchResult(res, job.cmdId, timeoutMs, { reused: true });
          return;
        }
        markDispatchDeliveredOnFinish(res, job);
        res.json(dispatchResponseBody(job, { waited: false, reused: true, waitForResult: true, timeoutMs }));
        return;
      }
    }

    // §5.3 #10-2 위임 조회 — 엣지 소스가 **지금** 읽을 수 있는 작업만 넘긴다(소유자이거나 살아 있는 위임을 쥔 쪽).
    //   서브에이전트를 만들기 전이다 — 거절하면서 빈 세션 탭을 남기지 않는다.
    const grantCheck = dispatchJobs.authorizeStatusGrants(edge.sourceAgentId, statusGrants);
    if (!grantCheck.ok) {
      res.status(grantCheck.reason === 'not-found' ? 404 : 403).json({
        ok: false,
        error: grantCheck.reason === 'not-found' ? 'status-grant-not-found' : 'status-grant-forbidden',
        cmdId: grantCheck.cmdId,
      });
      return;
    }

    const targetAgent = graphManager.findSnapshotAgent(edge.targetAgentId);
    if (!targetAgent) { res.status(404).json({ ok: false, error: 'target agent not found' }); return; }

    const sessionId = targetAgent.path;
    // §5.3 #9 (판올림 번호 발급 대기) — `/api/commands` 와 **같은 상한**. 이쪽은 남의 세션을 부르는
    //   경로라 A→B→A 로 서로를 채우는 고리가 성립한다. 상한 검사는 subAgent 를 만들기 **전**이다
    //   (뒤에 두면 거절하면서도 빈 세션 탭이 하나 남는다).
    const pendingForTarget = (commandQueues.get(sessionId) ?? []).filter(isPendingQueuedCommand).length;
    if (pendingForTarget >= COMMAND_QUEUE_MAX_PER_SESSION) {
      logger.warn(`dispatch(${edgeId}): refused — target queue already at ${COMMAND_QUEUE_MAX_PER_SESSION} (§5.3 #9)`);
      res.status(429).json({ ok: false, error: 'command-queue-full', limit: COMMAND_QUEUE_MAX_PER_SESSION });
      return;
    }
    // /api/commands 핸들러처럼 subAgent 를 새로 만들어 cmd.subAgentId 에 싣는다 — 그래야 `processNextCommand → subAgentManager.execute` 가 새 Claude 서브프로세스를 띄우고 IDE 에 탭이 뜬다(null 이면 execute 가 조용히 return).
    const newSub = subAgentManager.create(targetAgent.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-edge${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId,
      ...(dispatchOrchestraRunId ? { orchestraRunId: dispatchOrchestraRunId } : {}),
    };
    // §5.3 #10-2 — 큐에 넣기 **전에** 장부에 적는다. 넣은 직후 동기로 끝나도(스폰 실패 등) 끝을 적을 자리가 이미 있어야 한다.
    dispatchJobs.register({
      cmdId: cmd.id,
      edgeId,
      sourceAgentId: edge.sourceAgentId,
      targetAgentId: targetAgent.id,
      ...(requestKey !== undefined ? { requestKey } : {}),
      fingerprint,
      ...(statusGrants.length ? { statusGrants } : {}),
      // 반환 엣지가 있으면 부른 쪽이 결과를 받아야 한다 — 받기 전에는 그 세션의 턴이 완료로 끝나지 않는다.
      ...(artifactTargetLive ? { expectsResult: true } : {}),
      ...(requesterSubAgentId !== undefined ? { requesterSubAgentId } : {}),
    });
    if (dispatchOrchestraRun?.agentId === edge.sourceAgentId && dispatchOrchestraRun.plan?.entryAgentId === targetAgent.id) {
      orchestraResults.start(dispatchOrchestraRun.runId, cmd.id);
    }
    const queue = commandQueues.get(sessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(sessionId, queue);

    graphManager.setTaskEdgeStatus(edgeId, 'executing');
    if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'executing');

    // §5.3 #28 (L) — 타겟이 conti-mode 면 task_edge 출처로 workId 발급. 인플라이트가 있으면 그대로(같은 work 연속) — reset 은 사용자 명시 '새 콘티'뿐.
    const targetCfg = graphManager.getAgentConfig(targetAgent.id);
    if (targetCfg?.customMode === 'conti') {
      graphManager.startContiWork(targetAgent.id, 'task_edge');
    }

    broadcastSnapshot();
    saveCheckpoint();

    processNextCommand(sessionId);

    // §5.3 #10-2 — 홀드 대상이 아니거나 `wait=false` 면 곧바로 돌려준다. 결과는 `statusUrl` 로 다시 받는다.
    if (!artifactTargetLive || !wait) {
      const job = currentDispatchJob(cmd.id);
      if (job) markDispatchDeliveredOnFinish(res, job);
      res.json(job
        ? dispatchResponseBody(job, { waited: false, reused: false, waitForResult: artifactTargetLive, timeoutMs })
        : { ok: true, dispatched: true, cmdId: cmd.id, waited: false });
      return;
    }

    holdForDispatchResult(res, cmd.id, timeoutMs, { reused: false });
  });

  /** §5.3 #10-2 (위임 결과 복구) — 조회·취소가 함께 쓰는 요청자 판정. loopback 유입은 이름이 필수다(생략으로 우회 ❌). */
  //   `purpose` — 조회(`'read'`)만 위임 조회를 받는다. 취소(`'cancel'`)는 소유자만.
  const lookupDispatchJobForRequest = (
    req: express.Request,
    cmdId: string,
    purpose: 'read' | 'cancel',
  ): { ok: true; job: DispatchJob; requesterAgentId?: string } | { ok: false; httpStatus: number; error: string } => {
    const q = req.query as { agentId?: unknown };
    const requester = resolveDispatchRequester(req.headers['x-vibisual-source-agent'], q.agentId);
    if (!requester.ok) return { ok: false, httpStatus: 400, error: requester.reason };
    const lookup = dispatchJobs.get(cmdId, {
      ...(requester.agentId !== undefined ? { requesterAgentId: requester.agentId } : {}),
      fromLoopback: req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE,
      purpose,
    });
    if (!lookup.ok) return { ok: false, httpStatus: DISPATCH_LOOKUP_HTTP_STATUS[lookup.reason], error: lookup.reason };
    return { ok: true, job: currentDispatchJob(cmdId) ?? lookup.job, ...(requester.agentId !== undefined ? { requesterAgentId: requester.agentId } : {}) };
  };

  /** §5.3 #10-2 (위임 결과 복구) — GET /api/task-edges/dispatch/:cmdId — 위임 작업의 상태·결과.
   *  대기 소켓이 끊겼거나 `wait=false` 로 먼저 돌려받았으면 여기서 받는다. 장부는 메모리라 앱 재시작 뒤에는 404 다.
   *  ⑨ `?waitMs=N` 이면 끝나거나 N ms(상한 120초)가 지날 때까지 붙든다 — 제한시간·close 는 대기만 걷는다. */
  app.get('/api/task-edges/dispatch/:cmdId', (req, res) => {
    const cmdId = req.params.cmdId;
    const found = lookupDispatchJobForRequest(req, cmdId, 'read');
    if (!found.ok) { res.status(found.httpStatus).json({ ok: false, error: found.error }); return; }
    const stop = waitForDispatchStatus({
      cmdId,
      initial: found.job,
      waitMs: parseDispatchStatusWaitMs((req.query as { waitMs?: unknown }).waitMs),
      waiters: dispatchWaiters,
      current: () => currentDispatchJob(cmdId),
      respond: (job, { waited, timedOut }) => {
        if (res.headersSent) return;
        // 붙든 사이 조회 자격이 달라졌을 수 있다(위임 조회는 그 위임이 도는 동안만) — 풀 때 한 번 더 판정한다.
        const again = waited ? lookupDispatchJobForRequest(req, cmdId, 'read') : { ok: true as const, job };
        if (!again.ok) { res.status(again.httpStatus).json({ ok: false, error: again.error }); return; }
        // §5.3 #10-2 — 결과를 받은 것으로 적는 쪽은 **띄운 에이전트 자신**의 조회뿐이다. 위임 조회자·앱 화면이 읽은 것은 그 턴이 받은 것이 아니다.
        if (found.requesterAgentId !== undefined && found.requesterAgentId === again.job.sourceAgentId) markDispatchDeliveredOnFinish(res, again.job);
        // 조회자 자신의 id 를 싣는다 — 위임 조회자에게 소스 id 를 돌려주지 않는다. `ok` 는 조회의 성공이고, 결과 여부는 `pending` 이 말한다.
        res.json({ ok: true, job: toDispatchJobView(again.job), statusUrl: dispatchStatusUrl(again.job, found.requesterAgentId),
          ...(waited ? { waited: true } : {}), ...(timedOut ? { timedOut: true } : {}),
          ...(isDispatchResultPending(again.job) ? { pending: true, next: dispatchPendingNext(again.job) } : {}) });
      },
    });
    res.on('close', () => { if (!res.writableEnded) stop(); });
  });

  /** §5.3 #10-2 (위임 결과 복구) — POST /api/task-edges/dispatch/:cmdId/cancel — 위임 작업 취소.
   *  장부만 바꾸지 않는다. 안 나간 명령은 큐에서 걷고, 도는 명령은 기존 중지(`subAgentManager.stop`)로 끊는다 —
   *  close 핸들러가 `[Stopped by user]` 로 봉합한 결과가 완료 콜백을 지나 `cancelled` 로 적힌다. */
  app.post('/api/task-edges/dispatch/:cmdId/cancel', (req, res) => {
    const found = lookupDispatchJobForRequest(req, req.params.cmdId, 'cancel');
    if (!found.ok) { res.status(found.httpStatus).json({ ok: false, error: found.error }); return; }
    if (isTerminalDispatchJobStatus(found.job.status)) {
      res.status(409).json({ ok: false, error: 'already-finished', job: toDispatchJobView(found.job) });
      return;
    }
    const orchestraRunId = orchestraResults.activeRunIds().find((id) => orchestraResults.isEntry(id, found.job.cmdId));
    if (orchestraRunId) {
      dispatchJobs.markCancelRequested(found.job.cmdId);
      cancelOrchestraWork(orchestraRunId, 'orchestra dispatch cancelled by requester');
      broadcastSnapshot();
      saveCheckpoint();
      const job = currentDispatchJob(found.job.cmdId);
      res.json({ ok: true, cancelled: true, ...(job ? { job: toDispatchJobView(job) } : {}) });
      return;
    }
    const queued = findQueuedDispatchCommand(found.job.cmdId);
    if (!queued) {
      // 큐에도 없고 끝 기록도 없다 — 무엇을 끊을지 모른다. 끝 상태를 지어내지 않는다.
      res.status(409).json({ ok: false, error: 'command-not-found', job: toDispatchJobView(found.job) });
      return;
    }
    const { sessionId, cmd } = queued;
    dispatchJobs.markCancelRequested(cmd.id);
    if (cmd.status === 'queued') {
      commandQueues.set(sessionId, (commandQueues.get(sessionId) ?? []).filter((c) => c !== cmd));
      settleDispatchCommand(cmd, {
        outcome: { status: 'cancelled', errorMessage: 'cancelled before start' },
        updateEdge: true,
        neverStarted: true,
      });
      logger.info(`dispatch cancel: ${cmd.id} removed from queue before start`);
      broadcastSnapshot();
      saveCheckpoint();
      const job = currentDispatchJob(cmd.id);
      res.json({ ok: true, cancelled: true, ...(job ? { job: toDispatchJobView(job) } : {}) });
      return;
    }
    const stopped = cmd.subAgentId ? subAgentManager.stop(cmd.subAgentId) : false;
    const job = currentDispatchJob(cmd.id) ?? found.job;
    if (!stopped) {
      // 자식 없이 executing 으로 굳은 명령 — 좀비 봉합(`sealZombieExecutingCommands`)이 곧 걷고 그 끝이 장부에 적힌다.
      res.status(409).json({ ok: false, error: 'not-running', job: toDispatchJobView(job) });
      return;
    }
    logger.info(`dispatch cancel: ${cmd.id} stop requested (sub=${cmd.subAgentId ?? '-'})`);
    res.status(202).json({ ok: true, cancelling: true, job: toDispatchJobView(job), statusUrl: dispatchStatusUrl(job) });
  });

  // §5.7 #23-2 — Agent View 게이트 판정(두 모드 공통, probe + 로그). 부팅 직후 1회 reattach 는 `postListenBoot()` 안에서.
  void isAgentViewEnabled(true).then((res) => {
    logger.info(`[agent-view] enabled=${res.enabled} reason="${res.reason}"`);
  }).catch((err) => {
    logger.warn(`[agent-view] gate probe failed: ${err instanceof Error ? err.message : String(err)}`);
  });

  // §5.8 — 폐기된 keyword 데이터 1회성 디스크 cleanup. 다음 차수에서 호출과 모듈 모두 제거.
  (await import('./services/keywordCleanup.js')).runKeywordCleanupOnce();

  // ─── 상태 저장 ───
  bootStage('state');

  const saveScheduler = new SaveScheduler();

  // #4: 디바운스 도입했다가 비정상 종료 시 설정 유실 결함이 확인되어 **완전 원복**.
  // 체크포인트는 이벤트마다 동기 즉시 저장 — 설정 내구성 우선. 쓰기 증폭은 기능 결함이
  // 아닌 성능 리스크였을 뿐이라 정상 동작에 영향 없음(별도 분기·코얼레스 ❌, 단순=안전).
  /** 체크포인트 저장 (이벤트 발생 시 호출, 동기 즉시 저장). */
  let storageCleanupTail: Promise<void> = Promise.resolve();
  /**
   * §3.2.3 — 디스크 파일 쪽 정리(부팅 1회 + [정리] 누를 때).
   * 살아있는 서브에이전트의 스트림 파일은 나이와 무관하게 보존한다 — 화면의 대화를 지우면 IDE 를 다시 열 때 빈 화면이다(`deleteAgentStreams` 와 같은 이유).
   * ⚠ `getSnapshot()`(registry) 만으로는 부족하다 — 탭을 닫은 서브에이전트는 `archive` 로 옮겨져 "다시 열기" 목록 소스가 되는데 registry 에 없어 보호에서 샌다(목록엔 있는데 누르면 빈 화면, 실측 2026-08-19). 두 벌을 합쳐 넘긴다.
   */
  function runProjectStorageCleanup(): Promise<StorageCleanupResult> {
    const protectedSubAgentIds = (): ReadonlySet<string> => {
      const ids = new Set<string>();
      for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
        for (const subs of Object.values(group)) for (const s of subs) ids.add(s.id);
      }
      return ids;
    };
    // 두 회차가 같은 폴더를 동시에 훑지 않게 줄을 세운다(부팅 회차가 도는 중에 [정리] 를 누른 경우).
    const run = storageCleanupTail.then(() => runStorageCleanup({ projects: allProjectInfosForStorage(), protectedSubAgentIds }));
    storageCleanupTail = run.then(() => undefined, () => undefined);
    return run;
  }

  /**
   * §9 "저장은 바뀐 프로젝트만" — 프로젝트별 마지막 저장 시점의 (변경 카운터, 시각).
   * 세션 휘발 — 부팅 직후에는 비어 있어 첫 저장이 전 프로젝트를 한 번 훑는다(의도된 초기화).
   */
  const lastSavedProjectState = new Map<string, { version: number; at: number }>();

  /**
   * @param opts.dirtyOnly 훅 이벤트 폭주 경로 전용 — 이번 창에서 실제로 바뀐 프로젝트만 저장한다.
   * 전부 재구축 + 직렬화는 비싸다(실측 2026-08-19 · 열린 탭 7개: 직렬화만 21.8ms, 1개면 3.8ms) — 서버가 Electron 메인과 한 몸이라 그 시간이 곧 UI 정지다.
   * ⚠ 기본값은 전부 저장이고 좁히는 것은 `scheduleCheckpoint()`(훅 도구 이벤트 코얼레스) 한 경로뿐 — `mutationVersion` 은 모든 변경 지점이 올리지 않는다(예: `createCustomAgent`). 훅 경로는 `processHookEvent` 가 반드시 올리므로 거기서만 믿는다.
   *   사용자 조작·설정·정체성 변경(§3.2.1 #4 즉시 저장)은 기본적으로 전부 저장한다. 위치 경로는 실제 바뀐 인스턴스의 `projectNames`를 명시해 그 프로젝트를 즉시 저장한다.
   *   훅의 dirtyOnly 경로에서도 조용한 프로젝트는 `CHECKPOINT_QUIET_SWEEP_MS` 마다 한 번 무조건 재구축한다(싱글턴발 변경의 안전망).
   */
  function saveCheckpoint(opts?: { dirtyOnly?: boolean; projectNames?: readonly string[] }): void {
    const fallbackProject = graphManager.getPrimaryProjectName();
    if (!fallbackProject) return;

    // §3.2.1-4 — read-only 격리 프로젝트는 자동 저장 동결(빈/손상 인스턴스가 디스크를 덮어쓰지 않게). readOnly 는 stub 이라 보통 getProjectNames 에 안 잡히지만 방어적으로 거른다.
    const projectNames = graphManager.getProjectNames().filter((n) => !graphManager.isProjectReadOnly(n));
    if (projectNames.length === 0) return;

    const dirtyOnly = opts?.dirtyOnly === true;
    const now = Date.now();
    const requested = opts?.projectNames ? new Set(opts.projectNames) : null;
    // §9 (C) — 조용한 프로젝트의 주기 재구축은 한 저장에 하나만(가장 오래 기다린 것). 같이 연 탭은 기한이 같은 순간에 와
    //   한 저장이 전부 재구축·직렬화하며 멈췄다. 나머지는 다음 저장으로 넘어가고, 바뀐 프로젝트는 지금처럼 전부 저장한다.
    const quietDue = { name: '', at: Number.POSITIVE_INFINITY };
    const targets = requested
      ? projectNames.filter((name) => requested.has(name))
      : !dirtyOnly
      ? projectNames
      : projectNames.filter((name) => {
          const version = graphManager.getProjectMutationVersion(name);
          if (version === null) return true;           // 인스턴스 해석 실패 → 보수적으로 저장
          const prev = lastSavedProjectState.get(name);
          if (prev === undefined) return true;         // 이 세션에서 아직 한 번도 저장 안 함
          if (prev.version !== version) return true;   // 그래프가 실제로 바뀜
          if (now - prev.at >= CHECKPOINT_QUIET_SWEEP_MS && prev.at < quietDue.at) { // 조용해도 주기적으로 한 번은
            quietDue.name = name;
            quietDue.at = prev.at;
          }
          return false;
        });
    if (quietDue.name !== '') targets.push(quietDue.name);

    if (targets.length > 0) {
      // seq 는 저장 대상만 올린다 — 안 올린 프로젝트는 직렬화 결과가 그대로라 지문 비교가 산다.
      graphManager.incrementSeqForProjects(targets);

      if (targets.length <= 1) {
        const cp = graphManager.toProjectCheckpoint(targets[0] ?? fallbackProject);
        saveScheduler.forceCheckpoint(cp);
      } else {
        // 첫 프로젝트만 이 틱에서 글자가 된다(`forceCheckpointAll`) — 바뀐 프로젝트를 앞에 세운다.
        const changed = new Set(targets.filter((name) => lastSavedProjectState.get(name)?.version !== graphManager.getProjectMutationVersion(name)));
        targets.sort((a, b) => Number(changed.has(b)) - Number(changed.has(a)));
        const checkpoints = targets.map((name) => graphManager.toProjectCheckpoint(name));
        saveScheduler.forceCheckpointAll(checkpoints);
      }

      for (const name of targets) {
        lastSavedProjectState.set(name, { version: graphManager.getProjectMutationVersion(name) ?? 0, at: now });
      }
      // 닫힌 프로젝트의 흔적은 남기지 않는다(세션 내내 자라지 않게).
      if (lastSavedProjectState.size > projectNames.length) {
        const alive = new Set(projectNames);
        for (const key of [...lastSavedProjectState.keys()]) {
          if (!alive.has(key)) lastSavedProjectState.delete(key);
        }
      }
    }

    // hydrated + stub 프로젝트를 합산해 orphan prune — stub 프로젝트 worktree를 잘못 제거하지 않도록.
    const stubInfos = Object.values(graphManager.getStubProjects()).map((m) => m.project);
    pruneOrphanWorktreeDirs([...Object.values(graphManager.getProjects()), ...stubInfos]);

    // 탭으로 떠 있는 top-level 프로젝트는 openProjects 에 반드시 들어가게 보정한다 — registerProject 펀넬을 놓친 경로(이미 세션 라우팅돼 재호출되지 않는 경우 등)면 재시작 때 탭이 사라진다.
    // × 로 닫은 hidden 프로젝트는 getVisibleTopLevelProjects 가 이미 빼므로 되살리지 않는다. appStateAddOpenProject 는 이미 있으면 no-op(디스크 미기록).
    for (const info of graphManager.getVisibleTopLevelProjects()) {
      if (appStateAddOpenProject(info.path, info.name)) {
        logger.info(`AppState: openProjects += ${info.path} ("${info.name}") [reconcile]`);
      }
    }
  }

  /** Existing periodic sweep also runs this when the canvas has stopped sending
   * unchanged positions. Failed queued payloads and synchronous saves survive. */
  function retryCheckpointWrites(): void {
    try {
      const projectNames = saveScheduler.retryFailedWrites();
      if (projectNames.length > 0) saveCheckpoint({ projectNames });
    } catch (err) {
      // The failed-project registry remains intact. A transient serialization
      // failure must not interrupt this sweep or discard its next retry.
      logger.warn(`checkpoint retry failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // §9 — hook-event 도구 이벤트 경로 전용 체크포인트 코얼레스(부하 적응형, broadcastSnapshot 과 같은 꼴).
  // 체크포인트 구성·네이티브 JSON 직렬화·지문은 내구성 가드와 함께 메인에서 동기 실행한다. 원자적 디스크 쓰기는 워커가 맡고,
  // 워커 불가·큐 포화·종료 flush만 동기 폴백한다. 따라서 도구 이벤트마다 전량 구성/직렬화를 반복하지 않는다.
  // #4 원칙(동기 즉시 저장)은 나머지 모든 호출 지점에서 그대로 — 묶는 것은 hook-event 도구 이벤트뿐이다. 비정상 종료 때 잃는 것은 최대 창 하나(≤5s) 분량의 휘발성 그래프 상태.
  // ⚠ 정상 종료는 desktop main 의 `before-quit` 가 `flushPendingCheckpointSave()` 를 명시적으로 불러 보장한다 — Electron 종료는 `app.exit(0)` 이라 Node `exit` 이벤트가 안 돌 수 있다. 아래 'exit' 는 최후 그물이다.
  // 창 관리는 `checkpointCoalescer.ts` 단독 소유(테스트로 고정) — 같은 `flushSync()` 를 지나므로 두 번 불려도 두 번 저장되지 않는다.
  const checkpointCoalescer = new CheckpointCoalescer({
    save: (opts) => runMainTask('checkpoint', () => saveCheckpoint(opts)),
    takeDeferredCostMs: () => saveScheduler.takeDeferredCostMs(),
    baseIntervalMs: CHECKPOINT_BATCH_INTERVAL,
    maxIntervalMs: CHECKPOINT_BATCH_INTERVAL_MAX,
    backoffFactor: CHECKPOINT_BATCH_BACKOFF_FACTOR,
    onError: (err, phase) => {
      // 종료 중 저장 실패는 다음 부팅의 §3.2.1-4 백업 복구에 위임한다(정리를 끊지 않는다).
      logger.warn(`checkpoint ${phase} save failed: ${err instanceof Error ? err.message : String(err)}`);
    },
  });
  setActiveCheckpointCoalescer(checkpointCoalescer);
  function scheduleCheckpoint(): void {
    checkpointCoalescer.schedule();
  }
  process.on('exit', () => {
    // 최후 그물 — `before-quit` 가 이미 마무리했으면 여기서는 no-op 이다.
    // 'exit' 핸들러는 동기 작업만 허용 — flushSync/saveCheckpoint 는 전 구간 동기라 안전.
    checkpointCoalescer.flushSync();
    // §9 — 워커에 넘긴 뒤 아직 디스크에 앉지 않은 쓰기를 동기로 마무리한다(§3.2.1 내구성).
    //   'exit' 는 동기 작업만 허용되므로 이 flush 도 전 구간 동기다.
    try { flushPendingDiskWritesSync(); } catch { /* 마지막 방어선 — 실패해도 다음 부팅이 백업으로 복구 */ }
  });

  // §9 — PostToolUse Bash 전 노드 존재 스윕 최소 간격(ms).
  const EXISTENCE_SWEEP_MIN_INTERVAL_MS = 2000;
  let lastExistenceSweepAt = 0;
  /** §9 「일하는 동안의 메인 스레드」 — 존재 스윕은 메인 스레드 밖에서 돌고, 끝나 ghost 가 생겼을 때만 방송·저장한다. */
  const sweepFileExistence = (persist: () => void): void => {
    void graphManager.checkFileExistence().then((ghosted) => {
      if (ghosted === 0) return;
      broadcastSnapshot();
      persist();
    }, (err: unknown) => {
      logger.debug(`file existence sweep failed: ${err instanceof Error ? err.message : String(err)}`);
    });
  };

  // 참조 주입 — restoreFromCheckpoint보다 먼저 실행해야 복원된 데이터가 올바른 Map에 들어감
  graphManager.setPoppedCommandsRef(poppedCommands);
  graphManager.setCommandQueuesRef(commandQueues);
  graphManager.setCompletedCommandArchiveRef(completedCommandArchive);

  // 1회 마이그레이션 — 구 `<Vibisual>/save/` 단일 루트 → 각 프로젝트의 `.vibisual/save/` 분산 저장. 순서 주의:
  //   (1) `loadAppState()` 먼저 — 구 `<Vibisual>/save/_app-state.json` 이 살아있는 동안 `~/.vibisual/app-state.json` 으로 옮긴다.
  //   (2) 그다음 `migrateLegacySaveRootToProjectDirs()` — 체크포인트 디렉토리를 각 프로젝트로 분산 후 SAVE_ROOT 를 `save.bak-v1.52` 로 백업.
  {
    loadAppState(); // (1) AppState 먼저 끌어올림 (구 _app-state.json 이 save/ 백업으로 묻히기 전에).
    const result = migrateLegacySaveRootToProjectDirs(); // (2) 체크포인트 분산 + SAVE_ROOT 백업.
    if (result.moved > 0 || result.skipped > 0 || result.bakPath) {
      logger.info(`v1.52 migration: moved=${result.moved}, skipped=${result.skipped}, bak=${result.bakPath ?? '<none>'}`);
    }
  }

  // §9 「창이 뜬 직후의 메인 스레드」 ① — 아무 창도 범위를 선언하기 전의 스냅샷(부팅 직후 방송·첫 연결)은 마지막으로 보던 프로젝트 하나만 짓는다 — 전부 지으면 대화 기록 재파싱으로 창이 뜬 순간 메인 스레드를 붙잡는다.
  //   첫 선언 뒤는 `ProjectGraphManager` 규칙대로.
  graphManager.setBootViewProject(loadAppState().lastActiveProject);

  // §4 — 저장된 UI 언어를 복원 **전에** 앱 언어로 정한다. 늦으면 처음 복원한 체크포인트의 옛 값이 앱 언어가 된다.
  {
    const savedUiLocale = userDefaultsService.get().appearance?.uiLocale;
    if (savedUiLocale && SUPPORTED_UI_LOCALES.includes(savedUiLocale)) graphManager.setUiLocale(savedUiLocale);
    else if (osUiLocale) graphManager.seedUiLocale(osUiLocale); // 저장된 언어가 없다 — OS 언어가 씨앗이다
  }

  // Lazy boot: project.json 메타만 읽어 stub 등록, 체크포인트 본문은 hydrate 때까지 안 읽는다.
  // openProjects(`~/.vibisual/app-state.json` 의 "사용자가 열어둔" 경로)만 stub 으로 등록 — × 로 닫은 프로젝트는 체크포인트는 보존되되 탭으로 뜨지 않는다(파일 열기·hook 이벤트로 복귀).
  // 식별 = projectId(절대경로) — 구 이름 배열은 `loadAppState()` normalize 가 경로로 옮기므로 openProjects 를 그대로 스캔 목록으로 쓴다. discoverProjectMetas 는 각 path 의 `.vibisual/save/` 만 읽는다.
  {
    const np = (p: string): string => pathKey(p);
    const appStateInitial = loadAppState();
    const scanPaths = appStateInitial.openProjects.filter((p): p is string => typeof p === 'string' && p.length > 0);

    let metas = discoverProjectMetas(scanPaths);
    if (metas.length === 0 && migrateLegacy() !== null) {
      // 레거시 state.json이 존재했을 경우 — 마이그레이션 후 재스캔하여 stub 등록.
      metas = discoverProjectMetas(scanPaths);
    }

    const appState = loadAppState();
    // 식별 매칭은 정규화 경로(projectId) 기준 (Windows FS 대소문자 무시).
    let openKeySet = new Set(appState.openProjects.map(np));
    // 초기 마이그레이션: 첫 가동(updatedAt=0)이면 기존 모든 top-level 메타를 열림으로 간주, 1회 기록.
    if (appState.updatedAt === 0 && metas.length > 0) {
      const topPaths = metas
        .filter((m) => !m.project.parentProjectPath && m.project.path)
        .map((m) => m.project.path.replace(/\\/g, '/'));
      const names: Record<string, string> = { ...(appState.projectNames ?? {}) };
      for (const m of metas) {
        if (!m.project.parentProjectPath && m.project.path) {
          names[m.project.path.replace(/\\/g, '/')] = m.project.name;
        }
      }
      saveAppState({ ...appState, openProjects: topPaths, projectNames: names, updatedAt: 0 });
      openKeySet = new Set(topPaths.map(np));
      logger.info(`AppState: bootstrapped openProjects with ${topPaths.length} existing project(s).`);
    }
    const stalePaths: string[] = [];
    // 1단계: path 가 비어 있거나 실제 경로가 사라진 메타는 ghost 로 간주하고 전체 스킵.
    const validMetas = metas.filter((m) => {
      const p = m.project.path;
      if (!p || !fs.existsSync(p)) {
        logger.warn(`Boot: skipping ghost meta "${m.project.name}" (path=${JSON.stringify(p)} not found on disk)`);
        if (openKeySet.has(np(p ?? ''))) stalePaths.push(p ?? '');
        return false;
      }
      return true;
    });

    // openProjects(경로) 에 있는 프로젝트만 부팅 시 즉시 hydrate (worktree 는 부모 재귀로).
    const filtered = validMetas.filter((m) => openKeySet.has(np(m.project.path)));
    let hydratedCount = 0;
    // §9 「시작 화면(스플래시)」 — 복원 진척(표시 전용). 이 반복은 동기라 그동안 메인 스레드가 붙잡히지만,
    //   desktop main 은 메시지 포트로 스플래시에 흘려보내 "몇 번째를 복원하는 중"이 그대로 뜬다.
    bootStage('projects');
    for (const [bootIndex, meta] of filtered.entries()) {
      reportBootProgress({ phase: 'projects', done: bootIndex, total: filtered.length, label: meta.project.name });
      graphManager.registerStub(meta);
      const result = graphManager.hydrateProject(meta.project.path);
      if (result.ok) {
        hydratedCount += 1;
      } else if (result.reason === 'load-error') {
        // §3.2.1-4 — 로드 실패(디스크 손상/일시 실패)여도 데이터는 살아있을 수 있다. stub 을 지우지 않고 read-only 격리해 빈 인스턴스가 디스크를 덮어쓰지 못하게 하고, openProjects 도 유지해 다음 부팅에 백업 복구를 재시도한다(지우면 빈 인스턴스가 덮어써 잃는다).
        logger.warn(`Boot hydrate failed for "${meta.project.name}" @ ${meta.project.path} (load-error) — isolating read-only (data-loss guard), keeping stub + openProjects`);
        graphManager.markStubReadOnly(meta.project.path, 'load-error');
      } else {
        logger.warn(`Boot hydrate failed for "${meta.project.name}" @ ${meta.project.path} (${result.reason}) — removing from openProjects`);
        graphManager.removeStubFromMap(meta.project.path);
        stalePaths.push(meta.project.path);
      }
    }
    reportBootProgress({ phase: 'projects', done: filtered.length, total: filtered.length });
    bootStage('open-list');
    // §4 — 설정 파일에 언어가 없는 옛 저장분은 복원으로 정해진 언어를 한 번 옮겨 적는다(프로젝트를 다 닫고 재설치해도 남게).
    if (hydratedCount > 0 && !userDefaultsService.get().appearance?.uiLocale) {
      void userDefaultsService.update({ appearance: { uiLocale: graphManager.getUiLocale() } }).catch(() => {});
    }
    if (osUiLocale) graphManager.settleUiLocale();
    // meta 가 없는데 openProjects 에만 남은 경로 청소(정규화 경로 매칭).
    // §3.2.1-4 손실방지 — 메타를 못 읽어도 경로가 실재하면 크래시로 project.json 이 반파됐을 수 있어 지우지 않고 다음 부팅에 재시도한다. 경로 자체가 사라진 것만 영구 청소한다(무조건 지우면 멀쩡한 프로젝트가 목록에서 영영 빠진다).
    const metaKeys = new Set(metas.map((m) => np(m.project.path)));
    const unknownInOpen = appState.openProjects.filter((p) => !metaKeys.has(np(p)));
    if (unknownInOpen.length > 0) {
      const goneUnknown: string[] = [];
      const keptUnknown: string[] = [];
      const neverProject: string[] = [];
      for (const p of unknownInOpen) {
        let onDisk = false;
        try { onDisk = !!p && fs.existsSync(p); } catch { onDisk = false; }
        if (!onDisk) { goneUnknown.push(p); continue; }
        // 경로는 있는데 메타를 못 읽는 두 경우를 가른다.
        //  - save 디렉토리에 파일이 있다 → project.json 만 반파됐을 수 있다 → 재시도 보존.
        //  - save 디렉토리가 없다 → 저장된 적 없는 경로(훅 세션 cwd 로 한 번 등록된 흔적 등) — 잃을 데이터가 없어 제거해도 §3.2.1 에 저촉되지 않는다(hydrate 는 영원히 실패).
        if (hasProjectSaveData(p)) keptUnknown.push(p); else neverProject.push(p);
      }
      if (goneUnknown.length > 0) {
        logger.warn(`AppState: ${goneUnknown.length} stale openProjects entry(ies) removed (path gone from disk): ${goneUnknown.join(', ')}`);
        stalePaths.push(...goneUnknown);
      }
      if (neverProject.length > 0) {
        logger.warn(`AppState: ${neverProject.length} openProjects entry(ies) removed (path present but no Vibisual save data — never a project): ${neverProject.join(', ')}`);
        stalePaths.push(...neverProject);
      }
      if (keptUnknown.length > 0) {
        logger.warn(`AppState: ${keptUnknown.length} openProjects entry(ies) kept for retry (path present but metadata unreadable — possible transient crash corruption): ${keptUnknown.join(', ')}`);
      }
    }
    for (const p of stalePaths) if (p) appStateRemoveOpenProject(p);
    // #3: projectNames 캐시도 디스크-부재 경로 prune (무한 누적 차단, 재오픈 라벨은 보존).
    const prunedNames = appStatePruneStaleProjectNames((p) => {
      try { return fs.existsSync(p); } catch { return false; }
    });
    // §5.4 #14-4 — "다시 열기" 목록도 같은 회차에 훑는다. 폴더를 지운 뒤에도 이름이 남아 있으면
    //   눌렀을 때 없는 경로가 유령 프로젝트로 등록된다(#62959 반면교사).
    const prunedClosed = appStatePruneMissingClosedTabs((p) => {
      try { return fs.existsSync(p); } catch { return false; }
    });
    if (prunedClosed > 0) logger.info(`Boot: recentlyClosedTabs ${prunedClosed} entry(ies) dropped (folder gone).`);
    logger.info(`Boot: hydrated ${hydratedCount}/${validMetas.length} project(s) from openProjects (${stalePaths.length} stale entry(ies) cleaned, ${prunedNames} name-cache pruned, ${metas.length - validMetas.length} ghost(s) skipped).`);

    // §3.2.3 — 부팅 시 1회 보존 정리. Claude Code 의 "시작할 때 정리" 타이밍과 같되,
    // 무엇을 얼마나 지웠는지 로그로 남기고(조용히 지우지 않는다) 살아있는 것은 건드리지 않는다.
    // hydrate 직후에 도는 이유: 이 시점이라야 `getProjects()` 가 실제 프로젝트 목록을 준다.
    // 파일 쪽(대화 기록·첨부·휴지통·보험 저장고)은 수천 개를 훑는 일이라 창이 뜬 뒤 부팅 줄의 맨 끝에서 돈다(§9 (E)).
    for (const inst of graphManager.getInstancesForRetention()) inst.pruneFileEditRetention();
    deferStartupJob('storage-cleanup', STORAGE_CLEANUP_ORDER_MS, () => { void runBootStorageCleanup(); });
  }
  async function runBootStorageCleanup(): Promise<void> {
    try {
      await runProjectStorageCleanup();
      // §5.26 (H) 보험 저장고 보존도 부팅 때 같은 자리에서 돌린다 — 안 돌리면 `applyInsuranceRetention()` 이 `PUT /api/retention-settings` 때만 돌아 나이 만료(14일)·고아 회수가 영영 안 돈다(실측 2026-09-09: 금고 76MB 중 고아 blob 177개 22.5MB).
      // 보험은 우리가 프로젝트 폴더에 쓰는 것 중 가장 커질 수 있는 물건이다.
      if (await graphManager.applyInsuranceRetention()) {
        saveCheckpoint();
        broadcastSnapshot();
      }
    } catch (err) {
      // 정리 실패는 기동을 막지 않는다 — 용량이 조금 더 남을 뿐이다.
      logger.warn(`Boot storage cleanup failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  // §9 「시작 화면(스플래시)」 — 복원과 보존 정리를 마쳤다. 남은 기동(세션 복원·감시·타이머)으로 넘어간다(표시 전용).
  reportBootProgress({ phase: 'services' });
  bootStage('services');

  // §5.7 #24 — 기동 때 버블 소스는 체크포인트뿐이다. `scanAllProjects` 로 ~/.claude/sessions/ 를 긁어 시딩하지 않는다 — stale·타 프로젝트 세션이 섞인다. 새 세션은 SessionStart 훅이 맡는다.

  // [DISABLED] 시작 시 활성 체크(`pruneStaleRestoredAgents` + 10초 주기)는 꺼 둔다 — 동시 다발 spawn 이 문제를 일으키는 것으로 보인다(조사 중). 다시 켜려면 동시성 제한(직렬 실행·p-limit)부터.
  const startupPrune = Promise.resolve();

  // 이미 실행 중인 background shell(dev 서버 등) JSONL 스캔으로 복원. 첫 회는 기록 전량이라 뒤에서 읽고(§9), 다 되면 한 번 알린다.
  const shellsRestored = graphManager.rehydrateAllBackgroundShells();
  void shellsRestored.then(() => { broadcastSnapshot(); });

  // isSessionInUse 결과 → WS broadcast (클라 debug 콘솔용)
  setLivenessProbeListener((result) => {
    const msg: WSMessage = { type: 'liveness_probe', timestamp: Date.now(), payload: result };
    broadcast(msg);
  });

  // subAgentManager 스트림 이벤트 → WS 실시간 중계, 40ms 창으로 묶는다 — 이벤트마다 보내면 멀티에이전트 폭주 때 초당 수백~수천 IPC/WS 메시지로 클라 큐가 밀린다.
  // sub_agent_stream_batch 1건으로 보내고(도착 순서 보존) 200건을 넘으면 창을 기다리지 않고 즉시 flush(지연 상한).
  const STREAM_BROADCAST_INTERVAL = 40;
  const STREAM_BATCH_MAX = 200;
  let streamBatch: SubAgentStreamEvent[] = [];
  let streamBatchTimer: ReturnType<typeof setTimeout> | null = null;
  const flushStreamBatch = (): void => {
    streamBatchTimer = null;
    if (streamBatch.length === 0) return;
    const batch = streamBatch;
    streamBatch = [];
    broadcast({ type: 'sub_agent_stream_batch', timestamp: Date.now(), payload: batch });
  };
  /**
   * §5.5 #17-17 ⑪(l) — 무대 블록. 에이전트가 말하다가 코드블록처럼 끼워 넣은 신고를 수확한다.
   * 여는·닫는 펜스가 다른 이벤트(토큰 델타)에 실려 와 세션별 꼬리 버퍼가 필요하고, 같은 블록을 두 번 적용하지 않게 원문 지문을 기억한다 — 둘 다 `StageBlockIngest` 몫.
   */
  const stageBlockIngest = new StageBlockIngest();

  /** §5.25 (O) — 세션이 대화에 내건 파일(그림 보기·본문 링크). 링크가 글자 조각에 걸쳐 와도 세션별로 줄을 이어 읽는다. */
  const presentedFiles = new PresentedFileTracker(process.platform);

  /** ⑪(l) — 수확한 지시를 기존 문으로 적용한다(새 저장 경로 ❌). REST(`/progress`·`/api/visual-kind`) 신고와 같은 검증·병합을 지나야 "블록으로 냈을 때만 다르게 동작하는" 두 번째 진실이 안 생긴다. */
  const applyStageDirective = (
    agentId: string,
    subAgentId: string,
    directive: import('@vibisual/shared').StageBlockDirective,
  ): boolean => {
    if (!graphManager.isSessionGoalEnabled(agentId, subAgentId)) return false;
    let changed = false;

    // 종류 카드가 먼저다 — 같은 블록에서 만든 종류를 그 아래 단계가 `@key` 로 가리키기 때문이다.
    for (const kind of directive.kinds ?? []) {
      const card = graphManager.upsertVisualKind({
        key: kind.key,
        ...(kind.label ? { label: kind.label } : {}),
        ...(kind.glyph ? { glyph: kind.glyph } : {}),
        ...(kind.color ? { color: kind.color } : {}),
        ...(kind.scene ? { scene: kind.scene } : {}),
        ...(kind.surface ? { surface: kind.surface } : {}),
        ...(kind.blurb ? { blurb: kind.blurb } : {}),
        ...(kind.from ? { from: kind.from } : {}),
      });
      if (card) changed = true;
    }

    const hasGoalPart =
      !!directive.goal || !!directive.note || directive.percent !== undefined || !!directive.steps;
    if (!hasGoalPart) return changed;

    // 아직 목표 카드가 없다 = 이 세션이 명령 없이 스스로 목록을 세웠다. 계획 경로와 같은 문으로 태운다.
    if (!graphManager.getSessionGoal(subAgentId) && directive.steps && directive.steps.length > 0) {
      const sub = subAgentManager.getSub(subAgentId);
      const seedCommand = directive.goal ?? sub?.lastCommand;
      const born = graphManager.syncSessionGoalFromPlan(subAgentId, {
        agentId,
        ...(seedCommand ? { command: seedCommand } : {}),
        steps: directive.steps,
      });
      if (born) changed = true;
    }

    const goal = graphManager.noteSessionGoalProgress(subAgentId, {
      ...(directive.goal ? { goal: directive.goal } : {}),
      ...(directive.note ? { note: directive.note } : {}),
      ...(directive.percent !== undefined ? { percent: directive.percent } : {}),
      ...(directive.steps ? { steps: directive.steps } : {}),
      source: 'agent',
    });
    return changed || !!goal;
  };

  subAgentManager.setOnStreamEvent((event) => {
    // §5.5 #17-17 ⑪(l) — 답 본문에 끼워 넣은 무대 블록. 닫힌 블록만, 한 번만 적용된다.
    if (event.eventType === 'text' && event.content) {
      try {
        let touched = false;
        for (const directive of stageBlockIngest.push(event.subAgentId, event.content, event.turnId)) {
          if (applyStageDirective(event.parentAgentId, event.subAgentId, directive)) touched = true;
        }
        // 저장은 부르지 않는다 — 답변 텍스트가 전부 지나가는 자리라 계획 경로와 같은 규율(§9)로 브로드캐스트만 하고 디스크는 기존 스윕에 맡긴다.
        if (touched) broadcastSnapshot();
      } catch (err) {
        // 표시용이라 스트림을 막지 않는다 — 블록 하나가 이상해도 대화는 그대로 흘러야 한다.
        logger.warn(`[stage-block] ingest failed sub=${event.subAgentId}: ${String(err)}`);
      }
    }
    // §5.5 #17-17 ⑨ — 목표 단계 동기화의 두 번째 입구. 훅(PreToolUse/TodoWrite)이 늦거나 안 닿아도(훅 미설치·스테일 포트·외부 세션) 세션의 계획이 목표창에 반영된다.
    //   두 입구가 같은 syncSessionGoalFromPlan 으로 모여 순서와 무관하게 결과가 같고, 바뀐 게 없으면 undefined 라 broadcast 도 없다.
    if (event.eventType === 'tool_use' && event.toolName === 'TodoWrite') {
      try {
        const input = JSON.parse(event.content) as { todos?: unknown };
        const steps = parsePlanStepsFromTodos(input.todos);
        if (steps.length > 0) {
          const sub = subAgentManager.getSub(event.subAgentId);
          const updated = graphManager.syncSessionGoalFromPlan(event.subAgentId, {
            agentId: event.parentAgentId,
            ...(sub?.lastCommand ? { command: sub.lastCommand } : {}),
            steps,
          });
          if (updated) broadcastSnapshot();
        }
      } catch {
        // 계획 JSON 이 아니거나 잘려 있으면 조용히 통과 — 목표창은 표시용이라 스트림을 막지 않는다.
      }
    }
    // §5.25 (O) — 대화에 내건 파일도 그 세션의 읽기로 캔버스에 선다. 표시용이라 실패해도 스트림은 흐른다.
    try {
      const shown = presentedFiles.take(event);
      if (shown.length > 0) {
        const session = graphManager.findSessionByAgentId(event.parentAgentId);
        if (session && graphManager.routePresentedFiles(
          { session_id: session, _vibisualSubAgentId: event.subAgentId },
          shown.map((t) => t.path),
        ) > 0) {
          broadcastSnapshot();
          scheduleCheckpoint();
        }
      }
    } catch (err) {
      logger.warn(`[presented-files] route failed sub=${event.subAgentId}: ${String(err)}`);
    }
    streamBatch.push(event);
    if (streamBatch.length >= STREAM_BATCH_MAX) {
      if (streamBatchTimer !== null) { clearTimeout(streamBatchTimer); streamBatchTimer = null; }
      flushStreamBatch();
      return;
    }
    if (streamBatchTimer === null) {
      streamBatchTimer = setTimeout(flushStreamBatch, STREAM_BROADCAST_INTERVAL);
      if (typeof streamBatchTimer.unref === 'function') streamBatchTimer.unref();
    }
  });

  /**
   * §5.19 (H) — All Model(로컬) 세션의 도구 호출을 훅 경로에 이어 준다 — 없으면 로컬 세션은 파일 노드·감사 원장·Bash 이력·프리뷰 버블 어느 자국도 캔버스에 안 남긴다.
   * HTTP 라우트를 거치지 않는다(같은 프로세스라 그래프를 직접 부른다) — 대신 라우트가 하던 귀속(`_vibisualOwnerAgentId` → 소유 버블 세션)을 여기서 한다(CMD 터미널과 같은 길).
   * 도구 이벤트만 보낸다 — 생명주기(`markActive`/`markStop`)와 `Stop` 은 보내지 않는다. 로컬 턴은 자기 상태를 스스로 관리해 주인이 둘이면 서로 덮어쓰고, `Stop` 은 두뇌 리플렉션(`claude -p` 자식)을 깨워 로컬 세션이 클로드 토큰을 쓰게 만든다.
   */
  subAgentManager.setLocalHookEmitter((ctx, event) => {
    // 버블이 캔버스에서 사라졌으면 붙일 곳이 없다(조용히 흘려보낸다 — 표시용 경로다).
    const session = graphManager.findSessionByAgentId(ctx.agentId);
    if (!session) return;
    // 변환은 `localHookPayload` 한 곳뿐이다 — 그래프가 기대하는 모양과 한 칸만 어긋나도 오류 없이 아무 일도 안 일어나므로
    // (원장엔 남고 파일 노드는 0개) 시험도 같은 함수를 써서 사본이 어긋날 자리를 없앤다.
    // §5.1 #1-1 (D) — 그 일을 한 sub 를 함께 싣는다(앱 작업 귀속). 세션 키는 주인 버블 것이라 그래프가 sub 를 못 찾는다.
    const payload: HookEventPayload = toLocalHookPayload(session, event, { subAgentId: ctx.subAgentId });

    const result = graphManager.processHookEvent(payload);
    if (event.phase === 'post' && typeof payload.duration_ms === 'number') {
      graphManager.recordToolDuration(session, event.toolName, payload.duration_ms);
    }

    // Bash 뒤에는 파일이 사라졌을 수 있다(삭제·이름 변경). 라우트와 **같은 스로틀**을 나눠 써서
    //   두 경로가 함께 폭주해도 스윕이 겹치지 않게 한다.
    let changed = result !== null;
    // §5.25 (F) "쓴 내용도 남는다" — 코덱스 패치의 바뀐 덩어리. 버블을 세운 **뒤에** 붙인다(같은 세션 → 같은
    //   인스턴스). 경로는 그래프가 노드를 세울 때 쓴 `file_path`(절대경로로 올린 값) 그대로다.
    const fileEditPath = payload.tool_input?.['file_path'];
    if (event.phase === 'post' && event.fileEdit && typeof fileEditPath === 'string'
      && graphManager.recordProviderFileEdit(session, fileEditPath, event.fileEdit)) {
      changed = true;
    }
    if (
      event.phase === 'post' && isShellToolName(event.toolName)
      && Date.now() - lastExistenceSweepAt >= EXISTENCE_SWEEP_MIN_INTERVAL_MS
    ) {
      lastExistenceSweepAt = Date.now();
      sweepFileExistence(scheduleCheckpoint);
      if (graphManager.pruneDisappearing() > 0) changed = true;
    }
    if (changed) broadcastSnapshot();
    // 훅 경로와 같은 규율 — 도구 빈도로 도착하는 길이라 즉시 저장이 아니라 코얼레스 저장이다.
    scheduleCheckpoint();
  });

  /**
   * §5.19 (H) — All Model 세션의 호스트 도구 처리기. 클로드는 이 셋을 CLI 내장 도구로 하고 결과가 훅으로 오지만, 로컬엔 CLI 도 훅도 없어 우리가 도구를 주고 받는다.
   * 새 엔드포인트 ❌ — 이미 REST 로 선 것(목표 · 질문 카드 · 권한 브로커)을 그대로 부른다. 실패는 던지지 않고 말로 돌려준다(모델이 다른 수를 고른다).
   */
  // §5.19 (J) ④ — 계획 승인 뒤의 실행 길: 릴레이는 세션 루프(§5.5 #17-11), 아니면 명령 한 줄(새 실행 레일 ❌).
  subAgentManager.setLocalPlanHooks(localPlanHooks);
  subAgentManager.setLocalHostToolHandler(async (ctx, toolName, input) => {
    if (toolName === 'TodoWrite') {
      if (!graphManager.isSessionGoalEnabled(ctx.agentId, ctx.subAgentId)) return 'Goal tracking is turned off in this session. Continue the requested work without publishing a goal card.';
      const raw = Array.isArray(input['todos']) ? (input['todos'] as unknown[]) : [];
      const steps = parseGoalSteps(raw.map((t) => {
        const o = (t ?? {}) as { content?: unknown; text?: unknown; status?: unknown };
        // 도구 스키마는 `content`, 목표창은 `text` — 이름만 맞춰 주고 값은 그대로 넘긴다.
        return { text: typeof o.content === 'string' ? o.content : o.text, status: normalizeTodoStatus(o.status) };
      }));
      if (steps.length === 0) return 'TodoWrite needs a non-empty "todos" array';
      const wanted = typeof input['goal'] === 'string' ? input['goal'].trim() : '';
      const existing = graphManager.getSessionGoal(ctx.subAgentId);
      if (!existing) {
        // 목표가 아직 없으면 **이 목록이 곧 목표**다 — 사용자가 따로 세워 줄 때까지 기다리면
        //   화면은 계속 비어 있고, 그건 이 세션이 무엇을 하는지 말하지 않는 것과 같다.
        const created = graphManager.setSessionGoal({
          agentId: ctx.agentId,
          subAgentId: ctx.subAgentId,
          text: (wanted || steps[0]?.text || ctx.agentLabel).slice(0, SESSION_GOAL_TEXT_MAX),
          status: 'active',
          steps,
          authoredBy: 'session',
        });
        if (!created) return 'could not create the plan (this bubble is no longer on the canvas)';
      } else {
        graphManager.noteSessionGoalProgress(ctx.subAgentId, {
          steps,
          ...(wanted ? { goal: wanted } : {}),
          source: 'agent',
        });
      }
      broadcastSnapshot();
      saveCheckpoint();
      const done = steps.filter((s) => s.status === 'done').length;
      return `plan updated: ${String(done)}/${String(steps.length)} steps done. The user can see it and stop you if it is wrong.`;
    }

    if (toolName === 'AskUserQuestion') {
      const raw = Array.isArray(input['questions']) ? (input['questions'] as unknown[]) : [];
      const items: AgentQuestionItem[] = [];
      for (const q of raw) {
        const o = (q ?? {}) as { question?: unknown; header?: unknown; options?: unknown };
        const question = typeof o.question === 'string' ? o.question.trim() : '';
        if (!question) continue;
        const prompts = Array.isArray(o.options)
          ? o.options.filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim())
          : [];
        items.push({
          question,
          ...(typeof o.header === 'string' && o.header.trim() ? { header: o.header.trim() } : {}),
          prompts,
        });
      }
      if (items.length === 0) return 'AskUserQuestion needs at least one question';
      const questions: AgentQuestions = {
        id: randomUUID(),
        agentId: ctx.agentId,
        subAgentId: ctx.subAgentId,
        items,
        createdAt: Date.now(),
      };
      if (!graphManager.addAgentQuestions(questions)) {
        return 'could not post the question (this bubble is no longer on the canvas)';
      }
      broadcast({ type: 'agent_questions', payload: { agentId: ctx.agentId, subAgentId: ctx.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      // **기다리지 않는다.** 사용자는 다음 메시지로 답하므로, 여기서 붙들면 그 턴이 통째로 멈춘다.
      return `asked the user ${String(items.length)} question(s). They answer in their next message — finish what you can now and stop; do not guess the answer.`;
    }

    if (toolName === 'ExitPlanMode') {
      const plan = typeof input['plan'] === 'string' ? input['plan'].trim() : '';
      if (!plan) return 'ExitPlanMode needs the "plan" you want approved';
      const mode = ctx.config.permissionMode || 'default';
      if (mode !== 'plan') {
        return `you are not in plan mode (current mode: ${mode}) — just do the work, no approval needed`;
      }
      const project = graphManager.getProjectPathForAgent(ctx.agentId) ?? '';
      const decision = await permissionBroker.request(
        {
          agentId: ctx.agentId,
          subAgentId: ctx.subAgentId,
          agentLabel: ctx.agentLabel,
          agentColor: ctx.config.color ?? '#6b7280',
          projectName: project,
          toolName: 'ExitPlanMode',
          toolInput: { plan },
        },
        // 사람이 안 보고 있으면 **계획대로 진행하지 않는다** — 승인은 사람이 하는 일이다.
        'deny',
      );
      if (decision.decision !== 'allow') {
        return `the user did not approve the plan${decision.reason ? `: ${decision.reason}` : ''}. Revise it and ask again.`;
      }
      // 승인 = 편집 잠금 해제. 살아 있는 설정 객체라 스냅샷·체크포인트를 그대로 탄다.
      ctx.config.permissionMode = 'acceptEdits';
      broadcastSnapshot();
      saveCheckpoint();
      return 'the user approved the plan. Editing is unlocked (acceptEdits) — start carrying it out now.';
    }

    return `${toolName} is not a host tool`;
  });

  subAgentManager.setProjectResolver((parentAgentId) => {
    const name = graphManager.getAgentProjectName(parentAgentId);
    if (!name) return null;
    return graphManager.getProjectByName(name) ?? null;
  });
  // §5.3 #12-1-B — 로컬 도구 판정이 턴 도중에 저장된 "항상" 답(못 쓰는 목록·확인 목록)을 읽는 자리.
  subAgentManager.setAgentConfigResolver((parentAgentId) => graphManager.getAgentConfig(parentAgentId));
  // §5.3 #12-3 — 로컬 도구 판정도 훅 경로와 같은 판정기·같은 자물쇠(열려 있는 모든 프로젝트)를 본다.
  subAgentManager.setAppLinkChecker((q) => appLinkGate.check(q));
  // §5.26 (P) ③ — 교대가 섰다: 그 마커의 두 표식(장부·못 넘긴 것)을 찍는다(새 세션 id 로는 마커를 못 찾는다).
  subAgentManager.setOnRolloverCommitted((_sub, from) => {
    graphManager.markRolloverBriefed(from.markerId);
    scheduleCheckpoint();
    broadcastSnapshot();
  });
  // §5.26 (P) ⑤ — 새 세션을 못 세웠다: 같은 압축으로는 다시 교대하지 않는다.
  subAgentManager.setOnRolloverFailed((_sub, from) => {
    rolloverFailedMarkers.add(from.markerId);
    capSetSize(rolloverFailedMarkers, SESSION_KEYED_MAP_MAX);
    scheduleCheckpoint();
    broadcastSnapshot();
  });
  subAgentManager.setPathLockResolver((toolName, toolInput, cwd) => (
    findToolLockHitsOnHost(toolName, toolInput, cwd, graphManager.getAllPathLocks())
  ));
  // 위 해석이 `null` 일 때의 되찾기 후보(§5.5 `findStreamDirFor` ③). 탭을 닫았다 오가면 에이전트가 `sessionCwds`·`agents` 에서 빠져
  // 폴더를 못 짚고, 디스크에 대화가 있는데도 빈 배열이 나가 화면이 굳는다. 워크트리도 독립 프로젝트로 함께 들어온다.
  // §5.5 #17-12 — stub 으로 내려간 프로젝트도 넣는다(백그라운드는 15분, 메모리 압박 시 3분 뒤 내려간다 — 로드분만 훑으면 그 세션 과거를 못 찾는다).
  subAgentManager.setAllProjectsProvider(() => [
    ...Object.values(graphManager.getProjects()),
    ...Object.values(graphManager.getStubProjects()).map((meta) => meta.project),
  ]);

  // (아래 `setOnSubStatusChange`) 커스텀 에이전트 상태 = 소속 sub 집계 — sub 활동이 바뀔 때마다 부모 버블의 active/completed 를 다시 낸다.
  // 부모 버블이 안 바뀌어도 세션 도트가 바뀌었으면 내보낸다 — `recomputeCustomAgentStatus()` 는 이미 active 면 false 라, 거기에만 걸면
  // sub 의 active↔idle 이 클라로 안 나가 탭 점이 굳는다(클라는 스냅샷으로만 status 를 받는다, §3.1).
  // `broadcastSnapshot` 은 코얼레스라 호출이 늘어도 되지만 `saveCheckpoint` 는 동기라 조건을 넓히지 않는다(§5.5 훅 경로 프리즈 — 도트는 dispatch·finalize 가 저장).
  // §5.3 #10-2 — 턴 끝에서 "띄운 위임의 결과를 받았는가"를 묻는 창구. 못 받았으면 그 턴은 실패(`dispatchResult`, 사유에 cmdId)다 — 다음 턴 안내와 같은 목록.
  subAgentManager.setPendingDispatchResultsProvider(pendingDispatchResultsFor);
  // §5.1 #2-1 (B) — 사용자 명령이 처음 나가는 순간 묶음의 이번 턴을 연다(지난 턴의 그림은 묶음에서 빠진다). 바로 뒤의 상태 통지가
  //   스냅샷을 다시 보내지만, 상태가 그대로면(이미 active) 건너뛰므로 비웠을 때는 여기서 보낸다. 저장은 코얼레스.
  subAgentManager.setOnCommandStart((parentAgentId, busy) => {
    if (!graphManager.beginAgentTurn(parentAgentId, busy)) return;
    broadcastSnapshot();
    scheduleCheckpoint();
  });
  const lastSubStatusFingerprint = new Map<string, string>();
  subAgentManager.setOnSubStatusChange((parentAgentId) => {
    const bubbleChanged = graphManager.recomputeCustomAgentStatus(parentAgentId);
    const subs = subAgentManager.getAllSubs(parentAgentId);
    // §5.10 — 접히는 세션은 앞서 실은 절차 목록을 요약에 잃는다. 턴 도중 CLI 가 스스로 접는 압축은 이 표식(스트림·`PreCompact`)으로만 안다.
    for (const s of subs) if (s.compactingSince !== undefined) autoGoalSentLists.forget(s.id);
    for (const s of subs) if (s.compactingSince !== undefined) previewRuleSent.forget(s.id);
    const fingerprint = subs
      // §5.5 #17-24 ⑥ — 압축 중 표식도 화면을 민다(상태는 그대로 active 라 빠지면 라이브 1줄이 모른다). 자동 압축 값도 같다.
      .map((s) => `${s.id}:${s.status}:${s.compactingSince ?? ''}:${JSON.stringify(subAgentManager.getAutoCompact(s.id) ?? '')}`)
      .join('|');
    const subChanged = lastSubStatusFingerprint.get(parentAgentId) !== fingerprint;
    if (subChanged) lastSubStatusFingerprint.set(parentAgentId, fingerprint);
    if (bubbleChanged || subChanged) broadcastSnapshot();
    if (bubbleChanged) saveCheckpoint();
  });

  // agent-view 매핑(agentViewShort/SessionId)을 spawn 직후 조건 없이 저장한다 — onSubStatusChange 는 status 변화가 없으면 저장을 건너뛰어,
  // spawn 직후 크래시하면 재시작 때 `reattachAgentViewOnBoot` 가 supervisor 의 살아 있는 워커를 못 되찾는다.
  subAgentManager.setOnPersistNeeded(() => {
    saveCheckpoint();
  });

  // §5.3 #12-1 — 권한 결정 직후 sub stream 에 합성 system 줄 하나(팝업 선택 또는 자동 결정 사유가 패널·체크포인트에 남는다).
  // subAgentId 를 모르면(레거시 hook env 결손) 건너뛴다 — broadcast `permission_resolved` 만 남는다.
  permissionBroker.onResolved = (request, decision) => {
    if (!request.subAgentId) return;
    const toolLabel = request.toolName || 'tool';
    // §5.3 #12-1-B — "항상"은 어느 칸에 적혔는지까지 남긴다(나중에 "왜 더는 안 묻지?"를 되짚는 자리).
    const alwaysNote = decision.choice === 'allow_always' ? ` (always: ${request.alwaysAllow ?? 'once'})`
      : decision.choice === 'reject_always' ? ` (always: ${request.alwaysReject ?? 'once'})`
      : '';
    let line: string;
    if (decision.cancelled) {
      // §5.3 #12-1-B — 아무도 누르지 않았다는 사실을 그대로 적는다(사람이 Deny 를 누른 척 ❌).
      line = decision.cancelled === 'agent-stopped'
        ? `[permission] CANCELLED — agent stopped before you answered (${toolLabel})`
        : `[permission] CANCELLED — the waiting call went away before you answered (${toolLabel})`;
    } else if (decision.decision === 'allow') {
      if (decision.reason === 'timeout') {
        line = `[permission] ALLOW (auto, timed out — no response in 60s) on ${toolLabel}`;
      } else if (decision.reason) {
        line = `[permission] ALLOW (auto: ${decision.reason}) on ${toolLabel}`;
      } else {
        line = `[permission] ALLOW — you pressed Allow on ${toolLabel}${alwaysNote}`;
      }
    } else {
      // deny
      if (decision.reason === 'timeout') {
        line = `[permission] DENY (auto, timed out — no response in 60s) on ${toolLabel}`;
      } else if (decision.reason) {
        line = `[permission] DENY — you pressed Deny on ${toolLabel}${alwaysNote} (note: ${decision.reason})`;
      } else {
        line = `[permission] DENY — you pressed Deny on ${toolLabel}${alwaysNote}`;
      }
    }
    subAgentManager.emitSystemMessage(request.agentId, request.subAgentId, line);
  };

  // critique 런타임(§5.3) — reject 판정이 실제 재작업을 일으킨다.
  // 작업자 완료 → `getIncomingCritiqueEdges` 의 primary 엣지마다 `dispatchCritiqueWatcher`(cmd.edgeId=critique.id) → watcher 응답 →
  // `handleCritiqueCompletion` 판정 파싱 → reject + 'force-rework' 면 상한 안에서 auto-rework 자매 엣지로 재작업, 넘으면 'comment-only' 강등
  // + 자매 엣지 제거 + 에스컬레이션 → 재작업이 끝나면 다시 critique(횟수 누적).
  // 한계: `critiqueTiming='intermediate'` 도 'final' 처럼 Stop 훅(1회 완료) 시점에 발사된다.

  type CritiqueVerdict = VerificationVerdict;

  /**
   * §5.3 #10-3 — Watcher 응답에서 구조화 판정 + 검증 증거를 뽑는다. 판정 불명을 승인처럼 흘려보내지 않는다(fail-open ❌).
   * - `attempts`(실행 명령 + exit code)만이 증거다. 증거 없는 `approve` 는 **`held`(보류)** 다.
   * - 키워드 폴백은 하위호환으로 두되 폴백 approve 도 증거가 없어 `held`. `reject` 는 폴백도 인정한다(막는 쪽으로 틀리는 것은 안전).
   */
  function parseCritiqueVerdict(text: string): {
    verdict: CritiqueVerdict;
    reason?: string;
    attempts: Array<Omit<VerificationAttempt, 'id' | 'ok'>>;
  } {
    const empty: Array<Omit<VerificationAttempt, 'id' | 'ok'>> = [];
    if (!text || typeof text !== 'string') return { verdict: 'held', attempts: empty };

    // 1) 구조화 블록 우선 — 펜스 여부와 무관하게 가장 바깥 { … } 후보를 훑는다.
    for (const raw of extractJsonObjectCandidates(text)) {
      let parsed: unknown;
      try { parsed = JSON.parse(raw); } catch { continue; }
      if (!parsed || typeof parsed !== 'object') continue;
      const obj = parsed as Record<string, unknown>;
      const v = typeof obj.verdict === 'string' ? obj.verdict.toLowerCase() : '';
      if (v !== 'approve' && v !== 'reject') continue;
      const reason = typeof obj.reason === 'string' ? obj.reason.slice(0, 500) : undefined;
      const attempts = parseVerificationAttempts(obj.attempts);
      if (v === 'reject') return { verdict: 'reject', reason, attempts };
      // approve 는 증거가 있어야 승인이다.
      if (attempts.length === 0) {
        return { verdict: 'held', reason: reason ?? 'approve without evidence', attempts };
      }
      return { verdict: 'approve', reason, attempts };
    }

    // 2) 하위호환 키워드 폴백 — reject 만 인정한다.
    const upper = text.toUpperCase();
    const hasReject = /\b(REJECT|REWORK|NEEDS?[- ]?REWORK|FAIL(ED)?|NG\b)/.test(upper);
    const hasApprove = /\b(APPROVE[D]?|LGTM|PASS(ED)?|OK\b|ACCEPT(ED)?)/.test(upper);
    if (hasReject && !hasApprove) return { verdict: 'reject', attempts: empty };
    // approve 로 보이든 판정 불명이든, 증거가 없으므로 보류다.
    return { verdict: 'held', attempts: empty };
  }

  /** 텍스트에서 균형 잡힌 최상위 `{ … }` 후보들을 뽑는다(펜스·주변 산문 허용). */
  function extractJsonObjectCandidates(text: string): string[] {
    const out: string[] = [];
    let depth = 0;
    let start = -1;
    let inString = false;
    let escaped = false;
    for (let i = 0; i < text.length; i++) {
      const ch = text[i]!;
      if (inString) {
        if (escaped) { escaped = false; continue; }
        if (ch === '\\') { escaped = true; continue; }
        if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') { inString = true; continue; }
      if (ch === '{') { if (depth === 0) start = i; depth++; continue; }
      if (ch === '}') {
        depth--;
        if (depth === 0 && start >= 0) { out.push(text.slice(start, i + 1)); start = -1; }
        if (depth < 0) depth = 0;
      }
    }
    // 뒤에 나온 것(= 보통 결론부)을 먼저 본다.
    return out.reverse();
  }

  /** 판정 응답의 `attempts` 배열을 검증 증거로 정규화. exitCode 가 숫자가 아니면 버린다. */
  function parseVerificationAttempts(input: unknown): Array<Omit<VerificationAttempt, 'id' | 'ok'>> {
    if (!Array.isArray(input)) return [];
    const kinds: VerificationKind[] = ['build', 'typecheck', 'test', 'run', 'custom'];
    const out: Array<Omit<VerificationAttempt, 'id' | 'ok'>> = [];
    for (const item of input.slice(0, 20)) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const command = typeof o.command === 'string' ? o.command.trim().slice(0, 400) : '';
      if (!command) continue;
      // exitCode 가 없거나 숫자가 아니면 증거로 인정하지 않는다 — "돌렸는데 결과는 모르겠다"는 증거가 아니다.
      if (typeof o.exitCode !== 'number' || !Number.isFinite(o.exitCode)) continue;
      const kindRaw = typeof o.kind === 'string' ? (o.kind.toLowerCase() as VerificationKind) : 'custom';
      out.push({
        kind: kinds.includes(kindRaw) ? kindRaw : 'custom',
        command,
        exitCode: Math.trunc(o.exitCode),
        revision: typeof o.revision === 'string' ? o.revision.slice(0, 80) : undefined,
        startedAt: typeof o.startedAt === 'number' ? o.startedAt : Date.now(),
        durationMs: typeof o.durationMs === 'number' ? o.durationMs : undefined,
        detail: typeof o.detail === 'string' ? o.detail.slice(0, 2000) : undefined,
      });
    }
    return out;
  }

  /** Critique watcher 발사: source 에이전트의 세션 큐에 비평 지시 명령을 push.
   *  - isFreshCycle=true 면 reworkCount 0 으로 리셋, 아니면 유지(연속 사이클).
   *  - 이미 critique 엣지가 executing 이면 중복 발사 방지(no-op). */
  function dispatchCritiqueWatcher(
    edge: TaskEdge,
    contextResult: string | null,
    isFreshCycle: boolean,
    orchestraRunId?: string,

  ): void {
    if (orchestraRunId && graphManager.findOrchestraRun(orchestraRunId)?.phase !== 'dispatched') return;

    if (orchestraRunId) orchestraResults.expectCritique(orchestraRunId, edge.id);
    if (edge.status === 'executing' && !orchestraRunId) {
      logger.debug?.(`[critique] skip dispatch — edge ${edge.id} already executing`);
      return;
    }
    const watcher = graphManager.findSnapshotAgent(edge.sourceAgentId);
    const target = graphManager.findSnapshotAgent(edge.targetAgentId);
    if (!watcher) {
      logger.warn(`[critique] watcher agent not found: ${edge.sourceAgentId} (edge ${edge.id})`);
      return;
    }
    const watcherSessionId = watcher.path;
    const targetLabel = target?.label ?? edge.targetAgentId;

    if (isFreshCycle && !orchestraRunId) graphManager.bumpCritiqueReworkCount(edge.id, 'reset');
    const currentRework = orchestraRunId ? orchestraResults.reworkCount(orchestraRunId, edge.id) : edge.reworkCount ?? 0;
    const maxRework = Math.min(edge.maxReworkCount ?? 3, TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT);
    const cyclePhase = currentRework === 0
      ? '(initial review)'
      : `(rework cycle ${currentRework}/${maxRework})`;

    const contextBlock = contextResult && contextResult.trim().length > 0
      ? `\n\n=== Target [${targetLabel}] just completed work ===\n${contextResult.trim()}\n`
      : `\n\n=== Target [${targetLabel}] just completed work (no result snippet captured) ===\n`;

    // §5.3 #10-3 — 구조화 판정을 요구한다. "애매하면 APPROVE" 같은 문구를 넣지 마라 — fail-open 이 프롬프트에 박힌다.
    const responseGuide = `\n\n${VERIFICATION_VERDICT_SCHEMA_GUIDE}\n`;

    const instruction = `${edge.command}${cyclePhase}${contextBlock}${responseGuide}`;

    const newSub = subAgentManager.create(watcher.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-critq${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId: edge.id,
      ...(orchestraRunId ? { orchestraRunId } : {}),
    };
    const queue = commandQueues.get(watcherSessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(watcherSessionId, queue);

    graphManager.setTaskEdgeStatus(edge.id, 'executing');
    broadcastSnapshot();
    saveCheckpoint();
    processNextCommand(watcherSessionId);
    logger.info(`[critique] dispatched watcher edge=${edge.id} watcher=${watcher.label} target=${targetLabel} cycle=${currentRework}/${maxRework}`);
  }

  /**
   * §5.3 #10-3 — 이 세션을 품은 auto-agent 의 활성 검증 런(워커 sessionId 는 `AutoAgentSummary.spawnedAgentIds`).
   * 어느 런에도 안 속하는 수동 엣지면 null — 그때는 엣지별 카운트를 쓴다.
   */
  function findActiveRunForAgentSession(agentSessionId: string | undefined): { runId: string; autoAgentId: string } | null {
    if (!agentSessionId) return null;
    const summaries = graphManager.getAutoAgentSummaries();
    for (const [autoAgentId, summary] of Object.entries(summaries)) {
      if (!summary?.spawnedAgentIds?.includes(agentSessionId)) continue;
      const run = graphManager.getActiveAutoAgentRun(autoAgentId);
      if (run) return { runId: run.runId, autoAgentId };
    }
    return null;
  }

  /** §5.3 #10-3 — 런이 사람을 부른다. 재작업 상한을 넘으면 권한만 조용히 낮추고 로그로 끝내지 않는다(포기한 줄도 모른다) — 기존 질문 카드 경로로 띄운다(새 카드 계열 ❌). */
  function escalateAutoAgentRun(autoAgentId: string, runId: string, reason: EscalationReason, detail?: string): void {
    const run = graphManager.closeAutoAgentRun(runId, 'escalated', reason);
    if (!run) return;
    const bubble = graphManager.getSnapshot().agents.find((a) => a.path === autoAgentId);
    if (!bubble) return;
    const reasonText: Record<EscalationReason, string> = {
      'budget-exhausted': `재작업 예산 ${run.reworkBudget}회를 다 썼는데 통과하지 못했습니다.`,
      'verification-failed': '검증이 실패한 채로 남았습니다.',
      'irreversible-action': '되돌릴 수 없는 작업이라 승인이 필요합니다.',
      'no-evidence': '통과했다는 보고는 있었지만 실행 증거가 없습니다.',
    };
    graphManager.addAgentQuestions({
      id: randomUUID(),
      agentId: bubble.id,
      items: [{
        question: `${reasonText[reason]}${detail ? `\n${detail}` : ''}\n\n요청: ${run.userRequest.slice(0, 300)}\n\n어떻게 할까요?`,
        header: '자율 루프가 사람을 부릅니다',
        prompts: [
          '수용 기준을 다시 알려줄 테니 그 기준으로 다시 진행해 주세요.',
          '지금까지 한 것만 남기고 이 런은 닫아 주세요.',
          '재작업 예산을 늘려서 계속 시도해 주세요.',
        ],
      }],
      note: `run ${run.runId} · 증거 ${run.attempts.length}건(통과 ${run.attempts.filter((a) => a.ok).length}건)`,
      createdAt: Date.now(),
    });
    autoAgentRuntime.handleRunClosed(autoAgentId, 'escalated', reason);
    logger.warn(`[run] escalated run=${runId} reason=${reason} agent=${autoAgentId}`);
  }

  /** Watcher 의 critique 응답이 완료되었을 때 호출. verdict 파싱 + (필요 시) auto-rework 발사 또는 에스컬레이션. */
  function handleCritiqueCompletion(edge: TaskEdge, watcherResult: string | undefined, orchestraRunId?: string): void {
    if (edge.kind !== 'critique' || (edge.bundleRole ?? 'primary') !== 'primary') return;
    const { verdict, reason, attempts } = parseCritiqueVerdict(watcherResult ?? '');
    const authority = edge.critiqueAuthority ?? 'force-rework';
    logger.info(`[critique] verdict=${verdict} authority=${authority} edge=${edge.id} evidence=${attempts.length}`);
    // §5.3 #10-6 (B) — 런 검수의 마지막 판정을 그 런에 적는다("받음"과 "확인됨"을 가르는 근거). 판정 흐름은 아래 그대로다.
    if (orchestraRunId && graphManager.updateOrchestraRun(orchestraRunId, (r) => recordOrchestraVerification(r, verdict, attempts, Date.now()))) {
      scheduleCheckpoint();
    }
    // §5.3 #10-6 (F) — 직접 하기 런은 결과 수집기에 없다(엔트리 위임이 없다). 재작업 예산을 따로 센다.
    const selfRun = orchestraRunId ? graphManager.findOrchestraRun(orchestraRunId)?.plan?.topology === 'self' : false;

    // §5.3 #10-3 — 이 판정의 검증 런을 찾아 증거를 서버에 적재한다. 대상(작업자) 세션 기준 — 검수받는 쪽이 런의 주인이다.
    const targetAgent = graphManager.findSnapshotAgent(edge.targetAgentId);
    const runRef = orchestraRunId ? null : findActiveRunForAgentSession(targetAgent?.path);
    if (runRef) {
      for (const attempt of attempts) graphManager.appendVerificationAttempt(runRef.runId, attempt);
      graphManager.setAutoAgentRunVerdict(runRef.runId, verdict, reason);
      if (verdict === 'approve') {
        // 승인이라도 **통과 증거가 없으면** closeAutoAgentRun 이 verified 를 거부하고
        // no-evidence 로 떨어뜨린다(= 완료는 서버가 소유한다).
        const closed = graphManager.closeAutoAgentRun(runRef.runId, 'verified');
        if (closed?.status === 'escalated') {
          escalateAutoAgentRun(runRef.autoAgentId, runRef.runId, 'no-evidence');
        } else if (closed?.status === 'verified') {
          autoAgentRuntime.handleRunClosed(runRef.autoAgentId, 'verified');
        }
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
      if (verdict === 'held') {
        // 판정 불명 — 통과시키지 않는다. 런을 연 채 화면에 보류로 남긴다.
        logger.warn(`[critique] verdict held (no structured evidence) — run=${runRef.runId} edge=${edge.id}`);
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
    } else if (verdict !== 'reject') {
      return; // 런 밖의 수동 엣지 — 종전 동작 유지(approve/held 는 사이클 종료)
    }

    if (verdict !== 'reject') return;
    if (authority !== 'force-rework') return; // comment-only → 강제 없음

    const reworkEdge = graphManager.getBundleAutoRework(edge.id);
    if (!reworkEdge) {
      logger.warn(`[critique] reject but no auto-rework sister edge — edge=${edge.id}`);
      return;
    }
    const maxRework = Math.min(edge.maxReworkCount ?? 3, TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT);
    const selfReworkKey = orchestraRunId ? `${orchestraRunId}\u0000${edge.id}` : '';
    const nextCount = (orchestraRunId
      ? (selfRun ? orchestraSelfReworks.get(selfReworkKey) ?? 0 : orchestraResults.reworkCount(orchestraRunId, edge.id))
      : edge.reworkCount ?? 0) + 1;

    // §5.3 #10-3 — 예산은 런 단위로 센다(엣지마다 세면 reviewer·tester 각 3번 = 실제 6번이 된다).
    if (orchestraRunId && selfRun) {
      if (nextCount > maxRework) return;
      orchestraSelfReworks.set(selfReworkKey, nextCount);
    } else if (orchestraRunId) {
      if (!orchestraResults.consumeRework(orchestraRunId, edge.id, maxRework)) return;
    } else if (runRef) {
      const consumed = graphManager.consumeAutoAgentRework(runRef.runId);
      if (consumed && !consumed.withinBudget) {
        escalateAutoAgentRun(runRef.autoAgentId, runRef.runId, 'budget-exhausted', reason);
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
    } else if (nextCount > maxRework) {
      // 런 밖의 수동 엣지 — 종전 동작(강등) 유지.
      graphManager.downgradeCritiqueAuthority(edge.id);
      logger.warn(`[critique] maxReworkCount ${maxRework} exceeded — downgraded to comment-only. edge=${edge.id}`);
      broadcastSnapshot();
      saveCheckpoint();
      return;
    }
    if (!orchestraRunId) graphManager.bumpCritiqueReworkCount(edge.id, 'increment');

    // auto-rework 자매 엣지로 작업자에게 재작업 지시 dispatch
    const worker = graphManager.findSnapshotAgent(reworkEdge.targetAgentId);
    const watcher = graphManager.findSnapshotAgent(reworkEdge.sourceAgentId);
    if (!worker) {
      logger.warn(`[critique] rework target not found — edge=${reworkEdge.id}`);
      return;
    }
    const watcherLabel = watcher?.label ?? reworkEdge.sourceAgentId;
    const reasonBlock = watcherResult && watcherResult.trim().length > 0
      ? `\n\n=== Reviewer [${watcherLabel}] feedback ===\n${watcherResult.trim()}\n`
      : '\n';
    const instruction = `${TASK_EDGE_AUTO_REWORK_COMMAND_LABEL} (cycle ${nextCount}/${maxRework})${reasonBlock}\nAddress the feedback and continue.`;

    const newSub = subAgentManager.create(worker.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-rework${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId: reworkEdge.id,
      ...(orchestraRunId ? { orchestraRunId } : {}),
    };
    const workerSessionId = worker.path;
    const queue = commandQueues.get(workerSessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(workerSessionId, queue);

    graphManager.setTaskEdgeStatus(reworkEdge.id, 'executing');
    broadcastSnapshot();
    saveCheckpoint();
    processNextCommand(workerSessionId);
    logger.info(`[critique] dispatched rework edge=${reworkEdge.id} worker=${worker.label} cycle=${nextCount}/${maxRework}`);
  }

  // subAgentManager 완료 콜백 → 완료 명령 archive 이동 + snapshot broadcast + 다음 명령 처리
  subAgentManager.setOnComplete(() => {
    // stop() and failed spawns may finish synchronously while this callback is archiving.
    if (completingCommands) { completeCommandsAgain = true; return; }
    completingCommands = true;
    orchestraCompletionDepth++;
    try {
    do {
    completeCommandsAgain = false;
    // 완료/에러 명령을 큐에서 archive로 이동
    for (const [sessionId, queue] of commandQueues) {
      const done = queue.filter((c) => c.status === 'completed' || c.status === 'error');
      if (done.length === 0) continue;

      // Task Edge dispatch 매칭: edgeId 가 실린 명령이면 엣지 상태를 갱신하고 대기 중 dispatch promise 를 푼다.
      // critique 엣지(watcher 응답)·auto-rework 엣지(작업자 재작업)는 따로 모은다. 강제 중단(`[Stopped by user]`)은 critique 대상이 아니다.
      const completedCritiqueEdges: { edge: TaskEdge; result: string | undefined; orchestraRunId?: string }[] = [];
      let reviewCommand: QueuedCommand | undefined;
      let sawReworkCompletion = false;
      const isUserStopped = (cmd: QueuedCommand): boolean =>
        typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]');
      for (const cmd of done) {
        const userStopped = isUserStopped(cmd);
        if (!cmd.edgeId) {
          // 직접 사용자 명령 완료 — 비-critique-응답으로 분류 → watcher 발사 후보
          // 단, 사용자가 강제 중단한 케이스는 watcher 발사 대상에서 제외.
          if (!userStopped) reviewCommand = cmd;
          continue;
        }
        const edgeStatus: 'completed' | 'error' = cmd.status === 'completed' ? 'completed' : 'error';
        const errMsg = cmd.status === 'error' ? (cmd.result ?? 'subagent error') : undefined;
        graphManager.setTaskEdgeStatus(cmd.edgeId, edgeStatus, cmd.result, errMsg);
        const artifact = graphManager.getBundleArtifact(cmd.edgeId);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, edgeStatus, cmd.result, errMsg);
        // §5.3 #10-2 (위임 결과 복구) — 장부에 끝을 적고 기다리던 대기에 건넨다(엣지는 바로 위에서 이미 내렸다).
        settleDispatchCommand(cmd);
        // critique 분류 — 강제 중단은 critique 사이클에서 뺀다.
        const cmdEdge = graphManager.getTaskEdge(cmd.edgeId);
        if (cmdEdge?.kind === 'critique' && (cmdEdge.bundleRole ?? 'primary') === 'primary') {
          // watcher 의 critique 응답 — verdict 처리 대상. 작업자 watcher 발사 후보 ❌.
          // 사용자가 watcher 를 중단한 경우 verdict 파싱도 skip (rework 발사 안 함, 사이클 종료).
          if (edgeStatus === 'completed' && !userStopped) {
            completedCritiqueEdges.push({ edge: cmdEdge, result: cmd.result, orchestraRunId: cmd.orchestraRunId });
          }
        } else if (cmdEdge?.bundleRole === 'auto-rework') {
          // 작업자가 auto-rework 명령 완료 — 다음 사이클 watcher 재발사 대상. count 리셋 ❌(연속).
          // 사용자가 rework 중간에 중단했으면 watcher 재발사 안 함.
          if (!userStopped) {
            reviewCommand = cmd;
            if (edgeStatus === 'completed') sawReworkCompletion = true;
          }
        } else {
          // 그 외 일반 엣지(command/artifact/request) 완료 — 새 cycle watcher 발사 대상.
          if (!userStopped) reviewCommand = cmd;
        }
      }

      // §5.3 #28 (K)(L) — 콘티모드(customMode==='conti') 에이전트의 응답 `cmd.result` 에서 JSON 을 뽑아 conti 레코드로.
      // workId 트래커로 가른다: contiId 있음 → frames 통째 교체 + conti_updated · contiId 없음 → 새 Conti + 트래커에 contiId + conti_generated ·
      // 트래커 없음(외부 트리거 없는 첫 응답) → workId 를 발급해 새 Conti. 부트스트랩(title='(empty)') 1건은 첫 진짜 응답 때 버린다.
      const ownerAgentId = graphManager.findAgentIdBySession(sessionId);
      if (ownerAgentId) {
        const ownerCfg = graphManager.getAgentConfig(ownerAgentId);
        if (ownerCfg?.customMode === 'conti') {
          for (const cmd of done) {
            if (cmd.status !== 'completed') continue;
            if (typeof cmd.result !== 'string' || !cmd.result.trim()) continue;
            const parsed = parseContiResponse(cmd.result);
            if (!parsed) continue;

            // 트래커가 없으면 agent_session 출처로 자체 발급 — fallback.
            let work = graphManager.getActiveContiWork(ownerAgentId);
            if (!work) {
              work = graphManager.startContiWork(ownerAgentId, 'agent_session') ?? undefined;
            }
            const workId = work?.workId ?? '';
            const targetContiId = work?.contiId;

            if (targetContiId && graphManager.getConti(targetContiId)) {
              // 수정 케이스 — frames 통째 교체
              const updated = graphManager.updateContiFrames(targetContiId, parsed.frames, parsed.title);
              if (updated) {
                broadcast({ type: 'conti_updated', timestamp: Date.now(), payload: { contiId: targetContiId, agentId: ownerAgentId, workId } });
                logger.info(`Conti auto-updated: agent=${ownerAgentId}, contiId=${targetContiId}, frames=${parsed.frames.length}, workId=${workId}`);
              }
            } else {
              // 신규 케이스 — 새 Conti 생성 + 트래커에 contiId 머지.
              const existing = graphManager.getContisByAgent(ownerAgentId);
              if (existing.length === 1 && existing[0]?.title === '(empty)') {
                graphManager.deleteConti(existing[0]!.id);
              }
              const now = Date.now();
              const c: Conti = {
                id: contiId.conti(),
                agentId: ownerAgentId,
                createdAt: now,
                updatedAt: now,
                workId,
                ...(parsed.title ? { title: parsed.title } : {}),
                frames: parsed.frames,
              };
              graphManager.addConti(c);
              graphManager.attachContiIdToWork(ownerAgentId, c.id);
              broadcast({ type: 'conti_generated', timestamp: Date.now(), payload: { contiId: c.id, agentId: ownerAgentId, workId } });
              logger.info(`Conti auto-extracted: agent=${ownerAgentId}, contiId=${c.id}, frames=${c.frames.length}, workId=${workId}, source=${work?.source ?? 'unknown'}`);
            }
          }
        }
      }

      // attachments 는 완료 뒤에도 지우지 않는다 — 파일·필드가 archive 에 남아야 클라(StreamRenderer CommandBlock)가 보낸 그림을 썸네일로 보인다
      // (지우면 무엇을 보냈는지 확인할 수 없다). 쌓인 파일은 §3.2.3 보존 정책(`pruneAttachments`)이 가리키는 곳 없는 것만 걷는다.

      // §5.3 #10-2 — auto-agent 빌더 완료 감지. 빌더는 버블 자기 세션의 sub 라, 그 명령이 done 에 오면 phase 를 building → completed 로
      // 옮기고 마지막 응답을 요약으로 합성한다. 빠뜨리면 진행 표시가 'building' 에 남아 패널 스피너가 영영 돈다.
      const autoSummary = graphManager.getAutoAgentSummary(sessionId);
      if (autoSummary && autoSummary.phase === 'building') {
        let finalText: string | undefined;
        for (let i = done.length - 1; i >= 0; i--) {
          const r = done[i]!.result;
          if (typeof r === 'string' && r.trim()) { finalText = r; break; }
        }
        autoAgentRuntime.handleCompletion(sessionId, finalText);
      }

      // §5.5 #17-11 — 루프 회차 전진. 아카이브로 옮기기 **전에** `pendingCommandId` 대조로 회차 끝을 확정하고 다음 회차를 예약한다(중지·오류·목표 도달이면 정지).
      for (const cmd of done) advanceSessionLoop(cmd);
      // §5.5 #17-35 — 검증 닫기. 루프와 같은 자리에서 `pendingCommandId` 대조로 판정을 읽는다.
      for (const cmd of done) advanceVerificationRun(cmd);
      // §4 (CLI 사양 추종) (6) — 에이전트가 요청한 압축. 루프 전진 **뒤**에 본다 — 루프가 이 회차로 `contextMode`
      //   정리를 걸었으면 그쪽이 이미 큐에 있어 직렬 가드에 막히므로 두 벌로 쏘지 않는다.
      for (const cmd of done) maybeCompactAfterTurn(cmd, sessionId);
      // §4 API 크레딧 — 한도로 멈춘 명령을 다른 결제 경로로 한 번 잇는다. 같은 큐에 넣으면 아래에서 남는
      //   명령(`remaining`)에 실리고, 이 처리기 끝의 `processNextCommand` 가 내보낸다.
      for (const cmd of done) maybeAutoContinueOnQuota(cmd, queue);
      // §5.3 #9-1 (N) — 이 턴이 슬롯 하나를 비웠다. 상한에 걸려 기다리던 **다른 세션**을 깨운다.
      //   자기 세션은 아래 기존 경로가 이미 두드리므로 여기서 하는 일은 "남의 큐" 뿐이다.
      // §5.3 #10-4 — 오케스트라 정산(토큰 귀속 · 지휘 턴 단계 닫기 · 덮어쓴 설정 내리기). 아카이브로 옮기기
      //   **전에** 해야 한다 — 옮긴 뒤에는 이 목록이 큐에 없다.
      settleOrchestraCommands(done, ownerAgentId);
      pumpTokenSaverQueues();

      archiveCompletedCommands(sessionId, done);
      const remaining = queue.filter((c) => c.status === 'queued' || c.status === 'executing');
      commandQueues.set(sessionId, remaining);

      // §5.5 #17-11 — 부모 버블의 완료 판정을 여기서 한 번 더 낸다. sub 가 idle 이 된 시점엔 루프가 살아 있어 `hasPendingAgentWork` 가 강등을 보류했으므로,
      // 루프가 꺼진 지금 불러야 "마지막 회차 끝 = 완료"가 아래 broadcastSnapshot 과 같은 스냅샷에 실린다(늦으면 루프 종료음과 완료음이 두 번 울린다).
      if (ownerAgentId) graphManager.recomputeCustomAgentStatus(ownerAgentId);
      // §5.16 — 격리(워크트리)에서 일한 커스텀 에이전트가 턴을 끝내면 변경분으로 리뷰 카드를 만든다(판정 넷은 `maybeCreateReviewRequest`).
      // 여기서는 사용자 명령 완료(비-critique) 회차만 넘긴다 — watcher 응답·중단된 턴으로는 만들지 않는다.
      if (ownerAgentId && reviewCommand) {
        void maybeCreateReviewRequest(ownerAgentId, reviewCommand).catch((err) => {
          logger.error(`[review-lane] maybeCreateReviewRequest failed agent=${ownerAgentId}`, err);
        });
      }

      // §5.20 — 스크립트 선반: 그 턴을 끝낸 에이전트가 선반의 프롬프트 항목이 보낸 것이면 그 줄을
      //   마감한다. 랩과 **같은 자리**다 — 발사 시점에 성공으로 적으면 화면이 먼저 끝났다고 말한다.
      if (ownerAgentId && done.length > 0) {
        try {
          maybeFinishShelfPromptRun(ownerAgentId, done);
        } catch (err) {
          logger.error(`[shelf] maybeFinishShelfPromptRun failed agent=${ownerAgentId}`, err);
        }
      }

      // critique 런타임: (1) watcher 응답 완료 처리(reject 면 자매 auto-rework 발사 또는 강등) (2) 작업자 본 완료가 있으면 incoming critique watcher 발사.
      for (const { edge, result, orchestraRunId } of completedCritiqueEdges) {
        try {
          handleCritiqueCompletion(edge, result, orchestraRunId);
        } catch (err) {
          logger.error(`[critique] handleCritiqueCompletion failed edge=${edge.id}`, err);
        }
      }
      if (reviewCommand) {
        const workerAgentId = graphManager.findAgentIdBySession(sessionId);
        if (workerAgentId) {
          const incoming = graphManager.getIncomingCritiqueEdges(workerAgentId);
          // 컨텍스트: 가장 최근 완료된 일반/rework 명령의 result 한 건만 발췌(과도한 컨텍스트 폭주 방지).
          const lastNonCritiqueResult = (() => {
            for (let i = done.length - 1; i >= 0; i--) {
              const c = done[i]!;
              const e = c.edgeId ? graphManager.getTaskEdge(c.edgeId) : null;
              if (e?.kind === 'critique' && (e.bundleRole ?? 'primary') === 'primary') continue;
              if (typeof c.result === 'string' && c.result.trim()) return c.result;
            }
            return null;
          })();
          // Preserve each run when concurrent sessions finish on the same worker.
          const { firings, plainFallback } = orchestraCritiqueFirings(done, workerAgentId, {
            findRun: (runId) => graphManager.findOrchestraRun(runId),
            findEdge: (edgeId) => graphManager.getTaskEdge(edgeId ?? '') ?? undefined,
            isUserStopped,
          });
          for (const edge of incoming) {
            try {
              for (const firing of firings) {
                dispatchCritiqueWatcher(edge, firing.result, firing.freshCycle, firing.runId);
              }
              if (plainFallback) {
                dispatchCritiqueWatcher(edge, lastNonCritiqueResult, !sawReworkCompletion);
              }
            } catch (err) {
              logger.error(`[critique] dispatchCritiqueWatcher failed edge=${edge.id}`, err);
            }
          }
        }
      }
    }
    } while (completeCommandsAgain);
    } finally {
      completingCommands = false;
      orchestraCompletionDepth--;
      flushOrchestraResults();
    }
    broadcastSnapshot();
    saveCheckpoint();
    // 완료된 명령의 세션에서 다음 queued 명령 실행 — 큐에 등록된 모든 세션(커스텀 포함) 대상
    for (const sessionId of commandQueues.keys()) {
      processNextCommand(sessionId);
    }
  });

  // Listen 은 이미 위(createServer 직후)에서 완료됨. 여기서는 하이드레이션 완료 후 필요한
  // 주기 작업 / 세션 생명주기 / scenario 시드만 기동.
  void startupPrune.then(() => postListenBoot());

  function postListenBoot(): void {
    // 3-Layer 세션 생명주기 매니저 시작 + 기존 추적 세션 초기 동기화
    for (const s of graphManager.listTrackedSessions()) {
      lifecycle.registerFromSeed(s.sessionId, s.pid, s.cwd);
    }
    lifecycle.start();

    // §5.5 #17-33 ⑦ — 공식 마켓·설치본 자동 갱신(부르는 자리가 없으면 마켓 클론이 멈춰 새 스킬이 앱에 안 나타난다).
    // CLI 는 `cwd` 로 범위를 해석하므로 띄울 프로젝트를 여기서 넘긴다 — 마켓 클론(`~/.claude/plugins`)은 하나라 어느 프로젝트든 같다.
    startClaudePluginAutoRefresh(() => {
      const snap = graphManager.getSnapshot();
      const last = loadAppState().lastActiveProject;
      // 마지막으로 보던 프로젝트가 아직 열려 있으면 그것으로, 아니면 열린 것 아무거나.
      const byLast = last ? Object.values(snap.projects).find((p) => samePath(p.path, last)) : undefined;
      return (byLast ?? Object.values(snap.projects)[0])?.path ?? null;
    });

    // 재기동 정합성 보정: 체크포인트 복원으로 subs 는 idle 이지만 커스텀 부모 버블이
    // 이전 세션 상태(active) 로 남아있을 수 있으니 여기서 한 번 sweep.
    if (graphManager.recomputeAllCustomAgentStatuses()) {
      broadcastSnapshot();
      saveCheckpoint();
    }

    // §5.7 #23-2 — Agent View reattach: 저장된 agentViewShort 중 supervisor 에 살아 있는 워커의 JSONL watcher 를 다시 붙여
    // 서버가 죽어 있던 동안의 턴도 따라잡는다. 죽은 워커는 state.json 최종 상태로 마무리. projectResolver 가 set 된 뒤에 불러야 한다.
    void subAgentManager.reattachAgentViewOnBoot((subId) => {
      // §5.7 #23-2 — agent-view 가 끝날 때 cmd 도 함께 봉합하려는 조회. 같은 sub 의 executing 명령이 commandQueues 어딘가(보통 그 sub 의 sessionId 큐)에 있다고 본다.
      for (const queue of commandQueues.values()) {
        for (const cmd of queue) {
          if (cmd.status === 'executing' && cmd.subAgentId === subId) return cmd;
        }
      }
      return null;
    }).then((r) => {
      if (r.alive + r.gone + r.failed > 0) {
        logger.info(`[agent-view] postListen reattach: alive=${r.alive} gone=${r.gone} failed=${r.failed}`);
        if (r.alive > 0 || r.gone > 0) {
          broadcastSnapshot();
          saveCheckpoint();
        }
      }
    }).catch((err) => {
      logger.warn(`[agent-view] postListen reattach failed: ${err instanceof Error ? err.message : String(err)}`);
    });

    // 주기 작업은 전부 `startSweep` 으로 — 자리(`SWEEP_PHASE_MS`)를 나눠 같은 순간에 몰리지 않게 한다(§9). 여기서 `setInterval` 을 새로 걸지 않는다.
    // 주기적 세션 스캔 + 제목 해결 + SubAgent 대기열 처리 (통합 루프)
    const sessionScan = (liveness: readonly SessionLiveness[]): void => {
      let needsBroadcast = false;

      // A quiet canvas no longer resends unchanged positions. Retry failed
      // writes independently of user interaction, using this existing sweep.
      retryCheckpointWrites();

      // SCENARIO §5.7 #24: 모든 설정 홈(`~/.claude` + Cowork 세션 홈)의 `sessions/<PID>.json` 을
      // 10초마다 스캔하여 인터랙티브 진입점 + cwd 일치 + JSONL 활성 조건을 만족하는 신규 세션을 시딩.
      // SessionStart 훅이 놓친 케이스(창 재오픈, 훅 미설치 등)의 폴백.
      const seeded = graphManager.scanAllProjects(liveness);
      if (seeded) needsBroadcast = true;

      // §3.6 — 사용자가 Cowork 에서 새 대화를 열면 설정 홈이 하나 생긴다. 그 홈에 우리 블록이
      //   깔리기 전에 CLI 가 설정을 읽으면 그 세션은 훅이 0건이라 캔버스에 한 획도 안 남는다.
      //   부팅 1회로는 그 뒤에 생긴 세션이 전부 새어 나가므로 이 스윕에 얹는다(새 타이머 ❌).
      installHooksIntoNewCoworkHomesIfReady();

      // §5.4 #36 (L) — 턴이 끝난 뒤의 렌더·음성 생성은 훅이 없으므로 이 스윕이 결과 없는 앱 화면을 채운다(새 타이머 ❌).
      graphManager.scanWorkPreviews();

      // 제목 미확정 에이전트 재조회 (JSONL 생성 대기)
      if (graphManager.hasPendingTitles()) {
        const changed = graphManager.resolvePendingTitles();
        if (changed > 0) needsBroadcast = true;
      }

      // 활성 판정은 SessionLifecycleManager가 담당 (아래 server.listen 콜백에서 start)

      if (needsBroadcast) {
        broadcastSnapshot();
        saveCheckpoint();
      }

      // §4 (CMD 2차 ⑩(D)) — 들은 말의 유효 시간이 지난 CMD 세션의 상태를 다시 낸다. 아래 부모 집계보다 **먼저** — 그 결과를 부모가 읽는다.
      if (subAgentManager.settleCmdTerminalStates()) broadcastSnapshot();

      // 주기적 sweep: 놓친 서브에이전트 종료 콜백 등으로 커스텀 부모 상태가 튀는 케이스 보정
      if (graphManager.recomputeAllCustomAgentStatuses()) {
        broadcastSnapshot();
        saveCheckpoint();
      }

      // §7.11 — background shell(dev 서버) 발견 안전망. PostToolUse 트리거가 어긋났거나(이벤트 미도달·tool_response 형식 변화) 세션 등록 뒤에 떠서
      // 놓친 dev 서버를 모든 세션 JSONL 에서 다시 잡는다. rehydrate·watcher.start·createIframeSatellite 가 멱등이라 매 주기 불러도 중복이 없다.
      // broadcast 는 watcher 콜백(onSnapshotChange) 몫이라 여기선 needsBroadcast 를 세우지 않는다.
      void graphManager.rehydrateAllBackgroundShells();

      // SubAgent: 대기열에 queued 명령 있으면 실행 — 큐 등록된 모든 세션(커스텀 포함) 대상
      for (const sessionId of commandQueues.keys()) {
        processNextCommand(sessionId);
      }

      // §5.5 #17-11 — 세션 루프 안전망. 예약은 setTimeout 이 하고, 여기서는 재시작 등으로 예약을 잃은 루프만 주워 다음 회차를 굴린다.
      if (sweepSessionLoops() > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      }
    };
    // §9 — 세션 파일을 먼저 비동기로 읽고 그 한 벌로 훑는다. 앞 회차의 읽기가 안 끝났으면(디스크가 멎음) 이번은 건너뛴다.
    let sessionScanReading = false;
    startSweep(() => {
      if (sessionScanReading) return;
      sessionScanReading = true;
      void scanSessionLivenessAsync()
        .then((liveness) => { runMainTask('sweep:session-scan', () => { sessionScan(liveness); }); })
        .catch((err: unknown) => { logger.warn(`session scan failed: ${err instanceof Error ? err.message : String(err)}`); })
        .finally(() => { sessionScanReading = false; });
    }, SESSION_SCAN_INTERVAL, SWEEP_PHASE_MS.sessionScan);

    // §5.21 — 비용·토큰 지도 스윕. 훅마다 재파싱하지 않고 이 주기에만 훑으며,
    //   활성 세션만 넘긴 뒤 JSONL 스캐너가 mtime·size 로 한 번 더 걸러 변화 없으면 파일을 열지 않는다.
    startSweep(timedMainTask('sweep:cost-map', () => {
      // §4 (상태바 모델 칸 ③(나)) — 모델 목록 주기 확인도 이 스윕에 얹는다(새 타이머 ❌). 기다리지 않는다 —
      //   할 일이 없으면 `stat` 한 번이고, 바뀐 것이 있으면 서비스 구독이 방송한다.
      void modelRegistryService.refreshIfDue();
      sweepCostMap();
    }), COST_MAP_SWEEP_INTERVAL_MS, SWEEP_PHASE_MS.costMap);

    // 파일 존재 확인 + ghost 만료 제거 (별도 주기)
    startSweep(timedMainTask('sweep:file-existence', () => {
      // 파일/폴더 경로 검증 → 사라진 노드 ghost 전환
      sweepFileExistence(saveCheckpoint);

      // disappearing 만료 버블 제거
      if (graphManager.pruneDisappearing() > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      }
    }), FILE_EXISTENCE_CHECK_INTERVAL, SWEEP_PHASE_MS.fileExistence);

    // 자동 idle 전환 스윕 (부모 에이전트 + 서브에이전트) — 30초 간격
    startSweep(timedMainTask('sweep:idle', () => {
      const expiredParents = graphManager.sweepIdleAgents(AGENT_IDLE_THRESHOLD_MS);
      const expiredSubs = subAgentManager.sweepIdle(AGENT_IDLE_THRESHOLD_MS);
      // completed → idle 자동 페이드(AGENT_FADE_DURATION 60초 경과분) — 클릭 dismiss 가 없어도 글로우가 꺼진다.
      const expiredCompleted = graphManager.expireCompletedAgents();
      if (expiredParents.length > 0 || expiredSubs.length > 0 || expiredCompleted.length > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      } else if (graphManager.sweepSessionMessages()) {
        // §5.1 #3-4 (A) — 세션 간 메시지 선이 만료됐다(저장할 것은 없다 — 관찰이라 디스크에 없다).
        broadcastSnapshot();
      }
    }), AGENT_IDLE_SWEEP_INTERVAL_MS, SWEEP_PHASE_MS.idle);

    // §9 배경 탭 유휴 해제 — 아무 창도 안 보고 · 일하는 것 없고 · 오래 지난 프로젝트를 stub 으로 내린다.
    //   탭은 그대로 보이고(스냅샷의 stubProjects), 그 탭을 다시 고르면 구독 선언이 자동 hydrate 한다.
    //   힙 압력(§3.2.4 I축)이 걸려 있으면 임계값을 낮춰 먼저 내려놓는다 — 끈 경우(0)는 그대로 끈다.
    startSweep(timedMainTask('sweep:project-unload', () => {
      if (PROJECT_IDLE_UNLOAD_MS <= 0) return;
      const level = pressureLevelOf(sampleMemory());
      const idleMs = level === 'normal'
        ? PROJECT_IDLE_UNLOAD_MS
        : Math.min(PROJECT_IDLE_UNLOAD_MS, PROJECT_IDLE_UNLOAD_PRESSURE_MS);
      const unloaded = graphManager.sweepIdleBackgroundProjects(idleMs);
      if (unloaded.length > 0) {
        logger.info(
          `Idle background project(s) unloaded → stub (${level === 'normal' ? 'idle' : `memory-pressure:${level}`}): ${unloaded.join(', ')}`,
        );
        broadcastSnapshot();
      }
    }), PROJECT_IDLE_UNLOAD_SWEEP_MS, SWEEP_PHASE_MS.projectUnload);

    // §3.2.4 J축 — 조용할 때 회수. 일 = 활성 에이전트 · 명령 처리 중 세션 · 끝나지 않은 대기 명령.
    //   백그라운드 셸은 세지 않는다 — 몇 시간 도는 개발 서버가 회수를 영영 막으면 안 되고, 회수는 그 셸을 건드리지 않는다.
    setQuietPurgeStatSource(getQuietPurgeStat);
    startSweep(timedMainTask('sweep:quiet-purge', () => {
      let liveWork = graphManager.getActiveAgentCountAll() > 0
        || subAgentManager.getRunningWorkSummary().sessions > 0;
      if (!liveWork) {
        for (const queue of commandQueues.values()) {
          if (queue.some(isUnfinishedQueuedCommand)) { liveWork = true; break; }
        }
      }
      tickQuietPurge(liveWork);
    }), QUIET_PURGE_TICK_MS, SWEEP_PHASE_MS.quietPurge);

    // §5.5 #17-9 ⑭(g) — 저장된 판정 설정을 부팅 때 한 번 먹인다. 이후 갱신은 PUT 라우트가 한다.
    //   이 주입이 빠지면 사용자가 꺼 둔 기능이 재기동마다 되살아난다(설정이 저장돼도 안 읽히므로).
    subAgentManager.setBackgroundTaskProbeSettings(appStateGetBgTaskProbe());

    // §2.4 — **"실행중…"이 진짜인가**를 에이전트가 확인한다. 위와 같은 이유로 부팅 때 한 번 먹인다.
    subAgentManager.setSessionProbeSettings(appStateGetSessionProbe());

    // §5.3 #9-2 — 에이전트가 띄운 프로세스의 보호. 위와 같은 이유로 부팅 때 한 번 먹인다(끈 사용자의
    //   설정이 재기동마다 되살아나지 않게). 알림은 그 프로세스를 낳은 세션의 스트림 한 줄 + 진단 로그 —
    //   문장은 클라가 로케일로 만들고 여기서는 사실만 싣는다. 주인을 모르는 자식은 진단 로그만.
    processGuard.setSettings(appStateGetProcessGuard());
    processGuard.setNoticeSink((owner, notice) => {
      recordDiagnostic('server', 'warn', `[process-guard] ${notice.reason} by ${notice.enforcedBy}`
        + `${notice.image ? ` ${notice.image}` : ''}${notice.pid !== undefined ? ` pid=${notice.pid}` : ''}`
        + `${notice.memBytes !== undefined ? ` mem=${notice.memBytes}` : ''}${notice.capBytes !== undefined ? ` cap=${notice.capBytes}` : ''}`
        + `${notice.availBytes !== undefined ? ` avail=${notice.availBytes}` : ''}${notice.count !== undefined ? ` count=${notice.count}` : ''}`);
      // 그 세션이 실제로 있을 때만 — CMD 의 `main` 토큰처럼 세션이 아닌 자리에 줄을 만들지 않는다.
      if (owner && subAgentManager.getSub(owner.subAgentId)) {
        subAgentManager.emitSystemMessage(owner.parentAgentId, owner.subAgentId, formatProcessGuardNotice(notice));
      }
    });

    // §2.1 (B) — 최상위 외부 폴더 예산도 같은 규약이다. 이 주입이 빠지면 사용자가 정한 밀도가
    //   재기동마다 기본값(12)으로 되돌아간다(설정은 저장돼 있는데 아무도 안 읽는 상태).
    graphManager.setExternalTopBudget(appStateGetExternalTopBudget());
    graphManager.setExternalFolderMergeDepth(appStateGetExternalFolderMergeDepth());
    // §5.23 — 웹 버블 묶기도 같은 규약이다. 빠지면 엔진 씨앗(묶지 않음)이 그대로 남아, 저장값도 기본값(켬)도
    //   먹지 않고 재기동마다 호스트마다 버블 하나로 돌아간다.
    graphManager.setWebGroupSettings(appStateGetWebGroup());
    // §2.4 — 실행 중 세션 생존 확인(`sessionLivenessProbe.ts`): 10분마다 한 건만 묻는다. `hasLivingWork` 이 참이라 다른 정리 장치가 못 걷는데
    // 실제로는 끝났거나 멈춘 세션을 잡는다 — 마지막 기록의 뜻을 읽어야 해서 코드가 아니라 모델이 답한다. 비동기라 착수만 하고 넘어간다.
    startSweep(timedMainTask('sweep:session-probe', () => {
      subAgentManager.maybeProbeRunningSessions(commandQueues);
    }), SESSION_PROBE_INTERVAL_MS, SWEEP_PHASE_MS.sessionProbe);

    // §5.3 — 인터럽트(Esc/Ctrl+C)·도구 거부 때 Claude Code 는 Stop 훅을 안 쏴 Hook 버블이 active 로 굳는다.
    // 세션 JSONL 마지막 줄이 인터럽트 sentinel 이면 Stop 을 대신 흉내 낸다(markStop → completed → 60초 fade). markStop 이 broadcast 한다.
    let interruptReading = false;
    startSweep(timedMainTask('sweep:interrupt', () => {
      // 헤드리스 세션의 실행 표시를 실제 프로세스 생존과 대조해 5초 안에 바로잡는다(자식을 잃고 `active` 가 남으면 [중지]가 헛버튼이 된다).
      // 프로세스가 사라진 세션의 백그라운드 작업 표시를 **먼저** 걷는다 — 남아 있으면 생존 대조가 "아직 도는 중"으로 보고 건너뛰어 유령이 버블을 붙든다.
      const orphanParents = subAgentManager.sweepOrphanedBackgroundTasks();
      const deadActive = subAgentManager.reconcileDeadActiveSubs();
      // §5.5 #17-9 ⑭ — 위 둘이 못 걷은 것(표식도 없고 세션은 살아 있는 것) 중 **가장 오래 조용한
      //   하나**를 골라 물어본다. 비동기라 여기서 기다리지 않는다 — 착수만 하고 즉시 넘어간다.
      subAgentManager.maybeProbeQuietBackgroundTasks();
      // 턴은 끝났는데 `executing` 으로 굳은 명령을 걷는다 — 굳으면 그 탭이 `busy` 로 잠겨 새 명령을 영영 못 받는다.
      // 아래 잠듦 판정이 `executing` 을 "곧 쓸 자식"으로 읽으므로 **그보다 먼저** 걷어야 재우기도 막히지 않는다.
      const zombieCmds = subAgentManager.sealZombieExecutingCommands(
        commandQueues,
        ZOMBIE_EXECUTING_GRACE_MS,
      );
      const zombieBySession = new Map<string, QueuedCommand[]>();
      for (const { sessionId, cmd } of zombieCmds) {
        const list = zombieBySession.get(sessionId);
        if (list) list.push(cmd);
        else zombieBySession.set(sessionId, [cmd]);
      }
      for (const [sessionId, sealed] of zombieBySession) {
        // 봉합분은 큐에서 빼 결과 아카이브로 옮긴다 — 정지 라우트가 하는 처리와 같은 자리라야
        //   사용자가 "왜 사라졌지"를 겪지 않고 실패 사유를 평소 자리에서 본다.
        const queue = commandQueues.get(sessionId);
        if (queue) commandQueues.set(sessionId, queue.filter((c) => !sealed.includes(c)));
        // §5.3 #10-2 — 좀비 봉합도 완료 콜백을 거치지 않는다. 위임 명령이면 장부·대기·엣지를 여기서 내린다.
        for (const cmd of sealed) settleDispatchCommand(cmd, { updateEdge: true });
        archiveCompletedCommands(sessionId, sealed);
      }
      // §5.5 #17-18 ⑪ — 대기 워치독: 5초마다 나갈 수 있는데 안 나간 명령이 있는 세션을 한 번 더 민다.
      // `processNextCommand` 로 들어가는 길은 턴 종료 콜백·토큰 절약 펌프·정지 라우트뿐이고, 그것도 에이전트/cwd 를 못 찾거나 토큰 절약이
      // 거절하면 예약 없이 돌아간다 — 그러면 뒤에 선 덧말이 영영 대기로 남아 "작업 중"만 뜬다.
      // `processNextCommand` 는 게이트를 전부 다시 보므로 반복 호출이 안전하다. 새 타이머·상태·REST ❌. 판정은 `services/queueWatchdog.ts`(따로 시험).
      for (const sid of sessionsNeedingKick(commandQueues)) processNextCommand(sid);
      // §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영]을 엔진 대화록과 대조한다(비동기 착수만 — 증거가 나오면 전달됨으로 옮긴다).
      reconcileLockedLiveFollowUps();
      // §2.4 (잠듦) — 대화가 끝난 지 오래된 세션의 자식 프로세스를 회수해 메모리를 돌려준다.
      //   다음 명령이 오면 `--resume` fresh spawn 으로 그대로 이어지므로 사용자가 잃는 것은 없다.
      //   큐에 아직 나가지 않은 명령이 남은 세션은 곧 그 자식을 쓸 자리라 건너뛴다.
      const slept = subAgentManager.sweepDormantIdleSubs(SUBAGENT_DORMANT_IDLE_MS, (subId) => {
        // 반복 명령(§5.5 #17-11)이 켜진 탭은 다음 회차를 기다리는 중이다. 회차는 큐를 타므로 재워도
        //   `--resume` 으로 이어지지만, 사용자에게는 "루프가 도는 탭"이라 건드리지 않는다.
        if (graphManager.getSessionLoop(subId)?.enabled) return true;
        for (const queue of commandQueues.values()) {
          for (const cmd of queue) {
            if (cmd.subAgentId !== subId) continue;
            // §5.5 #17-18 ⑬ — 확인 불가로 잠긴 기록은 곧 자식을 쓸 일이 아니다(세면 그 세션은 영영 회수되지 않는다).
            if (isUnfinishedQueuedCommand(cmd)) return true;
          }
        }
        return false;
      });
      if (deadActive.length > 0 || orphanParents.length > 0 || slept.length > 0 || zombieCmds.length > 0) {
        const parents = new Set(orphanParents);
        const zombieSubIds = zombieCmds
          .map(({ cmd }) => cmd.subAgentId)
          .filter((id): id is string => id !== null);
        for (const id of [...deadActive, ...slept, ...zombieSubIds]) {
          const parentId = subAgentManager.getSub(id)?.parentAgentId;
          if (parentId) parents.add(parentId);
        }
        for (const parentId of parents) {
          graphManager.recomputeCustomAgentStatus(parentId);
        }
        broadcastSnapshot();
        saveCheckpoint();
      }

      /*
       * §5.26 (D)(F) — 컨텍스트 보험의 주기 몫. 새 타이머 ❌ — 이미 5초마다 화면과 사실을 대조하는 이 루프에 얹는다.
       * - 2단계 대조: `PreCompact` 마커 중 결과가 없는 것만, 마커 바이트 오프셋 뒤 요약 구간에 항목이 나타나는지만 훑는다(모델 호출 ❌).
       * - 4단계 감시: 문맥이 찼는데 압축이 안 도는 세션에 등급을 매긴다. 자동 조치 ❌ — 사용자가 누를 손잡이만 켠다(§5.26 (F)).
       */
      const outcomeChanged = graphManager.sweepCompactOutcomes();
      // §5.26 (G) — 되살아난 세션이 정말 문맥을 받았는지. 첫 턴이 돌면 그때 판정된다.
      const resumeChanged = graphManager.sweepResumeChecks();
      const watchChanged = graphManager.refreshCompactWatch(Date.now(), (id) => isCompactPending(id, compactTables));
      if (outcomeChanged || resumeChanged || watchChanged) {
        broadcastSnapshot();
        // 대조 결과·되살리기 확인은 원장에 남는다(감시는 파생이라 ❌)
        if (outcomeChanged || resumeChanged) saveCheckpoint();
      }

      if (interruptReading) return;
      interruptReading = true;
      let interrupted = 0;
      void graphManager.sweepInterruptedSessions((sessionId) => {
        interrupted += 1;
        runMainTask('sweep:interrupt', () => { agentTracker.markStop(sessionId); });
        logger.info(`Interrupt reconcile: missing Stop hook → completed (session: ${sessionId.slice(0, 8)})`);
      }).catch((err: unknown) => {
        logger.warn(`Interrupt reconcile failed: ${err instanceof Error ? err.message : String(err)}`);
      }).finally(() => {
        interruptReading = false;
        if (interrupted > 0) saveCheckpoint();
      });
    }), INTERRUPT_RECONCILE_INTERVAL_MS, SWEEP_PHASE_MS.interrupt);

    // iframe 생사 확인 (포트 TCP 핑) — 5초 간격
    startSweep(timedMainTask('sweep:iframe-ping', () => {
      void graphManager.checkIframesAlive().then((changed) => {
        if (changed) {
          broadcastSnapshot();
          saveCheckpoint();
        }
      });
    }), 5000, SWEEP_PHASE_MS.iframePing);

    // §5.14 — 플레이 버블 생사 확인: running 인데 포트가 죽었으면 idle 로. 버블은 지우지 않는다 — 사용자가 지울 때까지 남는 것이 이 기능의 약속이다
    // (§7.11 iframe 위성의 60초 grace 자동 제거와 다르다).
    startSweep(timedMainTask('sweep:play-ping', () => {
      const running = graphManager.getAllPlayBubbles().filter((b) => b.status === 'running');
      if (running.length === 0) return;
      void Promise.all(
        running.map(async (bubble) => {
          if (bubble.recipe?.kind === 'static') return false;
          const { lastStartedAt } = bubble;
          const liveness = await checkPlay(bubble);
          // 확인하는 사이 끄거나 다시 눌렀으면 그쪽이 이미 상태를 정했다.
          if (bubble.status !== 'running' || bubble.lastStartedAt !== lastStartedAt) return false;
          if (liveness === 'gone') {
            graphManager.updatePlayBubble(bubble.id, { status: 'idle', url: undefined, port: undefined, attached: undefined, previewOpen: false });
            return true;
          }
          // 우리 서버가 끝난 자리에 남이 같은 포트로 떴다 — 이제 연결만 한 것이다.
          if (liveness === 'owned' || bubble.attached === true) return false;
          graphManager.updatePlayBubble(bubble.id, { attached: true });
          return true;
        }),
      ).then((changes) => {
        if (changes.some(Boolean)) {
          broadcastSnapshot();
          saveCheckpoint();
        }
      });
    }), PLAY_ALIVE_SWEEP_MS, SWEEP_PHASE_MS.playPing);

    // 비동기 감시 이벤트 (background shell 포트 탐지 등) → broadcast 연결
    graphManager.setOnSnapshotChange(() => {
      broadcastSnapshot();
      saveCheckpoint();
    });

    // §4 — 진단 에러 로그가 바뀌면 스냅샷만 보낸다(saveCheckpoint ❌).
    diagnosticService.setOnChange(() => {
      snapshotBroadcast.requestDiagnostic();
    });

  }

  bootStage(null);
  return { app };
}
import { hasCodexToolRestrictions } from '@vibisual/shared';
import { hookListenerPort, hookListenerToken, hookListenerIdentityFile, hookHandlerPath } from './services/hookListenerState.js';
export { setHookListenerPort, setHookListenerToken, setHookListenerIdentityFile, setHookHandlerPath } from './services/hookListenerState.js';
import { previewControlBroker, folderContextMenu } from './services/serverSingletons.js';
import { registerSessionGoalRoutes } from './routes/sessionGoalRoutes.js';
import { registerContextInventoryRoutes } from './routes/contextInventoryRoutes.js';
import { registerAgentLifecycleRoutes } from './routes/agentLifecycleRoutes.js';
import { registerWorktreeRoutes } from './routes/worktreeRoutes.js';
import { registerReviewRoutes } from './routes/reviewRoutes.js';
import { registerGitRoutes } from './routes/gitRoutes.js';
import { registerAgentSessionRoutes } from './routes/agentSessionRoutes.js';
import { registerSkillRoutes } from './routes/skillRoutes.js';
import { registerAgentConfigRoutes } from './routes/agentConfigRoutes.js';
import { registerPermissionRoutes } from './routes/permissionRoutes.js';
import { registerSafetyRoutes } from './routes/safetyRoutes.js';
import { registerEngineRoutes } from './routes/engineRoutes.js';
import { registerAgentCardRoutes } from './routes/agentCardRoutes.js';
import { registerCmdTerminalRoutes } from './routes/cmdTerminalRoutes.js';
import { registerAgentFeedbackRoutes } from './routes/agentFeedbackRoutes.js';
import { registerBubbleRoutes } from './routes/bubbleRoutes.js';
import { registerWorkspaceFileRoutes } from './routes/workspaceFileRoutes.js';
import { registerToolingRoutes } from './routes/toolingRoutes.js';
import { registerAutoGoalRoutes } from './routes/autoGoalRoutes.js';
import { registerOrchestraRoutes } from './routes/orchestraRoutes.js';
import { registerDebugRoutes } from './routes/debugRoutes.js';
import { registerDisplayLimitRoutes } from './routes/displayLimitRoutes.js';
import { registerSettingsRoutes } from './routes/settingsRoutes.js';
import { registerProjectRoutes } from './routes/projectRoutes.js';
import { registerTaskEdgeRoutes } from './routes/taskEdgeRoutes.js';
import { registerContiRoutes } from './routes/contiRoutes.js';
import { registerCanvasItemRoutes } from './routes/canvasItemRoutes.js';
import { registerPlayRoutes } from './routes/playRoutes.js';
import { registerVerificationRoutes } from './routes/verificationRoutes.js';
import { registerSpecDocRoutes } from './routes/specDocRoutes.js';
import { registerLabRoutes } from './routes/labRoutes.js';
import { registerShelfRoutes } from './routes/shelfRoutes.js';
import { registerCanvasPasteRoutes } from './routes/canvasPasteRoutes.js';
