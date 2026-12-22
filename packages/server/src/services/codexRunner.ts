import { spawn, type ChildProcess } from 'node:child_process';
import { observeChildStreamErrors } from './childStreamErrors.js';
import { existsSync } from 'node:fs';
import { codexEdgeOverrides, codexTurnHooks, type CodexEdgeConfig, type CodexPermissionHookConfig, type CodexProgressHookConfig } from './codexEdges.js';
import { prepareCodexHooks } from './codexHookTrust.js';
import { AGENT_CARD_ENV_AUTH, AGENT_CARD_ENV_TOKEN, resolveCodexPermission, type AgentProvider } from '@vibisual/shared';
import { getCodexBin } from './codexCli.js';
import { buildCliInvocation } from './claudeCliRun.js';
import { augmentedEnv } from './binLocator.js';
import { processGroupSpawnOptions, killTree } from './processTree.js';
import { processGuard } from './processGuard.js';
import { mapCodexLine, codexFileChangePaths, type CodexMappedEvent, type CodexUsage } from './codexStreamMap.js';
import { createCodexPendingCallLedger } from './codexPendingCalls.js';
import { CODEX_TURN_IDLE_CHECK_MS, CODEX_TURN_IDLE_NOTICE_MS, CODEX_TURN_IDLE_SETTLE_MS, CODEX_MCP_CALL_DEADLINE_MS } from '@vibisual/shared';
import { logger } from '../logger.js';
import type { CodexToolHookConfig } from './codexEdges.js';
import { codexToolOverrides } from './codexToolOverrides.js';
import { codexVerificationOverrides, verificationToolsAvailable, type VerificationToolsConfig } from './verificationToolsConfig.js';
import { codexWindowsSandboxConfigured, readCodexEffectiveConfigFor } from './codexConfigService.js';
import { codexLocalTransportNetwork } from './codexLocalTransport.js';
import { runCodexAppServerTurn, isCodexAppServerTurnRunning, stopCodexAppServerTurn, steerCodexAppServerTurn, noteCodexAppServerActivity } from './codexAppServerRunner.js';
import { codexCreditConfigArgs, codexCreditEnv, type CodexCreditRoute } from './codexCreditRoute.js';
import type { CommandExecutionRequirements } from '@vibisual/shared';

/**
 * §5.25 (F) — 코덱스 턴 하나를 돌린다. 턴 루프를 우리가 돌지 않는다(§5.19 로컬 러너와 다름) — 이력·문맥 자르기·재개는 CLI 몫이라 `messages[]` 를 들지 않는다.
 * 프롬프트는 stdin 한 곳으로만 준다 — 인자로 주면 명령줄 상한(Windows 약 32K)에 조용히 잘리고, 둘 다 주면 코덱스가 stdin 을 별도 블록으로 덧붙인다(공식 동작).
 */

type CodexOverrides = Pick<AgentProvider, 'webSearch' | 'networkAccess' | 'modelVerbosity' | 'reasoningSummary' | 'personality' | 'serviceTier' | 'autoCompactTokenLimit'>;

export interface CodexTurnArgs extends CodexOverrides {
  executionRequirements?: CommandExecutionRequirements;
  verificationConfig?: VerificationToolsConfig;
  /** Native Codex context overrides, computed from the same sources shown in the context panel. */
  contextArgs?: string[];
  toolHook?: CodexToolHookConfig;
  /** Optional lifecycle telemetry; failure must not weaken the required hooks. */
  progressHook?: CodexProgressHookConfig;
  /** The app command receiving lifecycle notifications from this invocation. */
  commandId?: string;
  edgeConfig?: CodexEdgeConfig;
  /**
   * §5.25 (H) — 권한 다리. 있으면 매 턴 PreToolUse·PermissionRequest 훅이 승인 창구와 감사 원장으로
   * 잇는다. `required` 인데 못 붙이면 턴을 거절한다(승인 모드·감사 경계가 조용히 꺼진 채 돌지 않게).
   */
  permissionHook?: CodexPermissionHookConfig;
  subAgentId: string;
  /** 이 세션의 작업 폴더. `-C` 로 넘어간다. */
  cwd: string;
  /** 사용자 프롬프트(우리가 붙이는 컨텍스트까지 합친 최종 본문). */
  prompt: string;
  /** App instructions for native execution; undefined retains the exec compatibility path. */
  nativeDeveloperInstructions?: string;
  /** 모델 slug. 비어 있으면 CLI 설정의 모델을 사용한다(첫 로그인에는 모델 캐시가 없을 수 있다). */
  model: string;
  /** 추론 강도. 모델이 신고한 단계만 올라온다. 없으면 안 싣는다. */
  reasoningEffort?: string;
  /** 우리 권한 모드. 코덱스의 두 축으로 옮겨진다(§5.25 (H)). */
  permissionMode?: string;
  /** 이어갈 스레드 id. 없으면 새 스레드. */
  resumeThreadId?: string;
  /** 프롬프트와 함께 Codex vision 입력으로 넘길 이미지 경로. */
  images?: string[];
  /** Agent Studio 카드/목표 프로토콜 등이 사용하는 턴별 환경변수. */
  env?: Record<string, string>;
  /** §4 OpenAI 비즈니스 크레딧 — 이 턴의 결제 경로(`codexCreditRoute`). 없으면 기능이 꺼진 것이라 손대지 않는다. */
  apiCredit?: CodexCreditRoute;
  /**
   * §5.25 (I) — 이 자식이 물려받을 소유자 태그. 코덱스 훅이 켜져 있으면 우리가 띄운 세션의 훅도 서버로 들어오는데,
   * 이 값이 없으면 주인 없는 세션으로 읽혀 같은 대화에 버블이 하나 더 생긴다(`VIBISUAL_OWNER_AGENT_ID` 와 같은 해법). `handler.mjs` 가 이 env 를 본문에 싣는다.
   */
  ownerAgentId?: string;
  ownerTermId?: string;
  onEvent: (event: CodexMappedEvent) => void;
  onThread: (threadId: string) => void;
  /** Native /clear invalidates the app-owned thread identity without creating an empty rollout. */
  onThreadReset?: () => void;
  onUsage: (usage: CodexUsage) => void;
  /** 캔버스 파일 버블용 — 코덱스가 고친 파일 경로(§5.25 (F)). */
  onFileWrites: (paths: string[]) => void;
  /** 턴 종료. `error` 가 있으면 실패다. */
  onDone: (error: string | undefined, finalText: string) => void;
  /** Actual stdout/stderr activity, including chunks without a mapped UI event. */
  onActivity?: (at: number) => void;
  /** Native lifecycle metadata; toolUseId is the native item ID, without a hook namespace. */
  onProgress?: (progress: { kind: 'compaction' | 'agentWait'; active: boolean; toolUseId?: string }) => void;
  /**
   * 자식은 살아 있는데 출력이 끊겼다. 두 단계로 온다:
   *  - `stalled: false` — `CODEX_TURN_IDLE_NOTICE_MS`. 알림일 뿐 아무것도 닫지 않는다.
   *  - `stalled: true` — `CODEX_TURN_IDLE_SETTLE_MS`. 이 호출 직후 트리를 종료하고 마감한다. 받는 쪽은 2차 마감 입구로 써도 되며 `onDone` 은 멱등해야 한다.
   */
  onIdle?: (info: { idleMs: number; stalled: boolean }) => void;
}

/**
 * 턴 마감 대기 시간과 트리 종료 함수. 기본값으로 돌고 시험만 줄여 넣는다.
 * `close` 만 기다리지 마라 — `close` 는 stdio 가 전부 닫혀야 오는데, 코덱스가 띄운 명령이 파이프를 물려받은 채 트리에서 빠지면(부모 잃은 손자는 `taskkill /T` 가 못 찾는다)
 * 본체가 죽어도 안 온다. 그동안 턴은 "실행 중"으로 남고 [중지]는 죽은 pid 만 다시 죽인다(실제로 14분 붙잡혔다).
 */
export interface CodexTurnLifecycleOptions {
  /** 완료·실패 이벤트 뒤 CLI 가 스스로 종료할 때까지의 유예. 진행 중인 턴에는 적용하지 않는다. */
  completionExitGraceMs?: number;
  /** 본체 `exit` 뒤 `close` 를 기다리는 최대 시간. 남은 출력이 흘러들 여유다. */
  exitCloseGraceMs?: number;
  /** [중지] 뒤 `exit` 도 `close` 도 안 올 때 강제로 마감하기까지의 시간. */
  stopSettleTimeoutMs?: number;
  /** 정지 워치독 점검 주기. 완료·종료 신호가 없는 진행 중 턴을 감시한다. */
  idleCheckMs?: number;
  /** 1단계 — 출력이 이만큼 끊기면 위로 알린다(마감하지 않는다). */
  idleNoticeMs?: number;
  /** 2단계 — 이만큼 끊기면 트리를 종료하고 마감한다. */
  idleSettleMs?: number;
  /** 짝 없는 MCP 도구 호출을 합성 결과로 닫기까지의 시한. */
  mcpCallDeadlineMs?: number;
  killTree?: (pid: number | undefined) => void;
}

const DEFAULT_EXIT_CLOSE_GRACE_MS = 2000;
const DEFAULT_STOP_SETTLE_TIMEOUT_MS = 3000;
const DEFAULT_COMPLETION_EXIT_GRACE_MS = 5000;

interface RunningTurn {
  child: ChildProcess;
  /** 사용자가 [중지]를 눌렀나 — 종료 사유를 실패로 적지 않기 위한 표식. */
  stopped: boolean;
  /** 본체가 끝났나(`exit`). 파이프를 쥔 손자 때문에 `close` 는 한참 뒤일 수 있다. */
  exited: boolean;
  /** 트리 종료 → `exit` 가 오면 곧바로, 안 오면 시한 뒤 마감한다. 여러 번 불려도 한 번만 끝낸다. */
  requestStop: () => void;
}

const running = new Map<string, RunningTurn>();
const preparing = new Map<string, AbortController>();

/** 이 세션의 코덱스 턴이 지금 도는가. */
export function isCodexTurnRunning(subAgentId: string): boolean {
  return running.has(subAgentId) || preparing.has(subAgentId) || isCodexAppServerTurnRunning(subAgentId);
}

export { isCodexAppServerTurnRunning, steerCodexAppServerTurn };

/** Scoped hook activity is first-hand progress even when no display text is emitted. */
export function noteCodexTurnActivity(subAgentId: string): void {
  noteCodexAppServerActivity(subAgentId);
}

/**
 * §5.25 (F) — [중지]. 자식을 트리째 종료한다(로컬 러너의 "생성 중단"과 다르다 — 남의 프로세스다).
 * 마감은 `close` 를 기다리지 않는다 — {@link CodexTurnLifecycleOptions} 참조.
 */
export function stopCodexTurn(subAgentId: string): boolean {
  const preparation = preparing.get(subAgentId);
  if (preparation) { preparation.abort(); return true; }
  if (stopCodexAppServerTurn(subAgentId)) return true;
  const turn = running.get(subAgentId);
  if (!turn) return false;
  turn.requestStop();
  return true;
}

/** 스폰 인자 조립. 순수 함수라 시험으로 고정한다 — 틀리면 모든 코덱스 턴이 같은 방식으로 죽고, 실행해 보지 않으면 안 보인다. */
export function buildCodexExecArgs(args: {
  executionRequirements?: CommandExecutionRequirements;
  configuredNetworkAccess?: readonly boolean[];
  networkConfigUnreadable?: boolean;
  verificationConfig?: VerificationToolsConfig;
  contextArgs?: readonly string[];
  toolHook?: CodexToolHookConfig;
  edgeConfig?: CodexEdgeConfig;
  permissionHook?: CodexPermissionHookConfig;
  progressHook?: CodexProgressHookConfig;
  commandId?: string;
  platform?: NodeJS.Platform;
  cwd: string;
  model: string;
  reasoningEffort?: string;
  permissionMode?: string;
  resumeThreadId?: string;
  images?: readonly string[];
  /**
   * 코덱스가 읽을 설정 겹 어디에도 `[windows] sandbox` 가 없다(호출자가 `codexWindowsSandboxConfigured` 로 판정).
   * 모르면 넘기지 않는다 — 넘기지 않으면 아무것도 덧붙이지 않는다(사용자의 선택을 덮지 않는 쪽).
   */
  windowsSandboxUnset?: boolean;
} & CodexOverrides): string[] {
  const { sandbox, approval } = resolveCodexPermission(args.permissionMode);
  const networkAccess = codexLocalTransportNetwork({
    platform: args.platform ?? process.platform, required: args.executionRequirements?.localTransport,
    permissionMode: args.permissionMode, networkAccess: args.networkAccess,
    configuredNetworkAccess: args.configuredNetworkAccess, configUnreadable: args.networkConfigUnreadable,
  });
  // `-C`와 `-s`는 `exec resume`가 받지 않는 상위 옵션이다. 반드시 하위명령보다 앞에 둔다.
  // 실제 CLI는 `codex exec resume <id> -C ...`를 `unexpected argument '-C'`로 거부한다.
  const out: string[] = ['exec', '-C', args.cwd, '-s', sandbox];
  if (args.resumeThreadId) out.push('resume', args.resumeThreadId);
  out.push('--json');
  // 프로젝트가 git 저장소가 아닐 수 있다 — 그때 코덱스는 기본적으로 실행을 거절한다.
  out.push('--skip-git-repo-check');
  // 선택한 모델만 덮어쓴다. 캐시가 아직 없는 첫 실행도 CLI 기본값으로 시작할 수 있어야 한다.
  if (args.model) out.push('-m', args.model);
  // `exec` 에는 `--ask-for-approval` 플래그가 없다(루트 명령 전용) — 같은 값을 설정 오버라이드로
  //   싣는다. 사용자의 설정 파일은 건드리지 않는다(§5.25 (G)).
  out.push('-c', `approval_policy=${approval}`);
  // §5.25 (H) — `exec` 는 승인 검토자가 사람(user, 기본값)이면 on-request 를 never 로 낮춘다(0.154 실측) — 그러면 "요청 시 승인"이 한 번도 묻지 않는다.
  // 검토자를 auto_review 로 두면 on-request 가 살고, 검토자 모델보다 먼저 도는 PermissionRequest 훅이 승인 카드로 답한다.
  // 훅이 없으면 모델이 사람 대신 판정하므로 권한 다리가 붙는 턴에만 싣는다(훅은 실패해도 반드시 거부로 답한다).
  if (approval === 'on-request' && args.permissionHook) out.push('-c', 'approvals_reviewer="auto_review"');
  if (args.reasoningEffort) out.push('-c', `model_reasoning_effort=${args.reasoningEffort}`);
  if (args.webSearch) out.push('-c', `web_search=${args.webSearch}`);
  if (args.modelVerbosity) out.push('-c', `model_verbosity=${args.modelVerbosity}`);
  if (args.reasoningSummary) out.push('-c', `model_reasoning_summary=${JSON.stringify(args.reasoningSummary)}`);
  if (args.personality) out.push('-c', `personality=${JSON.stringify(args.personality)}`);
  if (args.serviceTier) out.push('-c', `service_tier=${JSON.stringify(args.serviceTier)}`);
  if (Number.isSafeInteger(args.autoCompactTokenLimit) && args.autoCompactTokenLimit! > 0) out.push('-c', `model_auto_compact_token_limit=${args.autoCompactTokenLimit}`);
  if (sandbox === 'workspace-write' && typeof networkAccess === 'boolean') {
    out.push('-c', `sandbox_workspace_write.network_access=${networkAccess}`);
  }
  // Windows 는 `[windows] sandbox` 가 없으면 `-s workspace-write` 를 읽기 전용으로 내려 돈다(0.159.2 실측 — 셸은 `blocked by policy`,
  // 패치는 `read-only sandbox` 거절, stdout 항목도 없어 화면에 아무것도 안 남는다). 비었을 때만 공개 문서의 대안 `unelevated`(관리자 설정 없이 도는 쪽)를 싣고,
  // 적혀 있으면 손대지 않는다. mac(Seatbelt)·linux(Landlock)는 이 키가 없다.
  if (sandbox === 'workspace-write' && args.windowsSandboxUnset && (args.platform ?? process.platform) === 'win32') {
    out.push('-c', 'windows.sandbox="unelevated"');
  }
  out.push(...(args.contextArgs ?? []));
  if (args.edgeConfig) out.push(...codexEdgeOverrides(args.edgeConfig, { hooks: false }));
  if (args.verificationConfig) out.push(...codexVerificationOverrides(args.verificationConfig));
  out.push(...codexToolOverrides(args.toolHook?.policy));
  out.push(...codexTurnHooks(args.edgeConfig, args.permissionHook, args.platform ?? process.platform, args.toolHook, args.progressHook).overrides);
  for (const imagePath of args.images ?? []) {
    if (imagePath.trim()) out.push('-i', imagePath);
  }
  return out;
}

/**
 * Windows 에서 코덱스 설정 겹 어디에도 `[windows] sandbox` 가 없는가({@link buildCodexExecArgs} 의 `windowsSandboxUnset`).
 * 다른 OS 는 묻지 않는다. 못 읽으면 `false` — 덧붙이지 않는다.
 */
export function windowsSandboxUnsetFor(cwd: string, platform: NodeJS.Platform): boolean {
  if (platform !== 'win32') return false;
  try {
    return !codexWindowsSandboxConfigured(readCodexEffectiveConfigFor(cwd));
  } catch {
    return false;
  }
}

/**
 * 턴 시작. 실패도 `onDone(error, ...)` 으로만 알린다(throw ❌ — 호출자는 이벤트 루프 안이다).
 */
export function runCodexTurn(args: CodexTurnArgs): void {
  startCodexTurn(args);
}

function startCodexTurn(args: CodexTurnArgs, hookTrust?: string[]): void {
  if (args.verificationConfig && !verificationToolsAvailable(args.verificationConfig)) {
    args.onDone('Verification tools unavailable: Node.js or verification-tools.mjs missing', '');
    return;
  }
  if (args.toolHook && (!args.toolHook.nodeBin || !existsSync(args.toolHook.helperPath))) {
    args.onDone('Codex tool permissions unavailable: Node.js or codex-edges.mjs missing', '');
    return;
  }
  if (args.edgeConfig && (!args.edgeConfig.nodeBin || !existsSync(args.edgeConfig.helperPath))) {
    args.onDone('Codex edge enforcement unavailable: Node.js or codex-edges.mjs missing', '');
    return;
  }
  const binPath = getCodexBin();
  if (!binPath) {
    args.onDone('codex CLI not found', '');
    return;
  }

  if (args.permissionHook && (!args.permissionHook.nodeBin || !existsSync(args.permissionHook.helperPath))) {
    if (args.permissionHook.required) {
      args.onDone('Codex permission hooks unavailable: Node.js or codex-edges.mjs missing', '');
      return;
    }
    logger.warn('[codex] permission hooks unavailable (Node.js or codex-edges.mjs missing); running without audit bridge');
    startCodexTurn({ ...args, permissionHook: undefined }, hookTrust);
    return;
  }

  if (args.progressHook && (!args.progressHook.nodeBin || !existsSync(args.progressHook.helperPath))) {
    logger.warn('[codex] progress hooks unavailable (Node.js or codex-edges.mjs missing); running without lifecycle telemetry');
    args = { ...args, progressHook: undefined };
  }

  const hooks = codexTurnHooks(args.edgeConfig, args.permissionHook, process.platform, args.toolHook, args.progressHook);
  if (hooks.expected.length && !hookTrust) {
    const controller = new AbortController();
    preparing.set(args.subAgentId, controller);
    const overrides = [...(args.edgeConfig ? codexEdgeOverrides(args.edgeConfig, { hooks: false }) : []), ...hooks.overrides];
    void prepareCodexHooks(binPath, args.cwd, overrides, hooks.expected, controller.signal).then((trust) => {
      preparing.delete(args.subAgentId);
      if (controller.signal.aborted) args.onDone(undefined, '');
      else startCodexTurn(args, trust);
    }).catch((error) => {
      preparing.delete(args.subAgentId);
      if (controller.signal.aborted) args.onDone(undefined, '');
      else if (args.progressHook) {
        // Retry only the mandatory/security hooks. A missing optional event in an
        // older CLI must neither block the task nor bypass an approval/tool gate.
        logger.warn(`[codex] progress hooks unavailable: ${error.message}; retrying without lifecycle telemetry`);
        startCodexTurn({ ...args, progressHook: undefined });
      }
      else if (args.toolHook) args.onDone(`Codex tool permissions unavailable: ${error.message}`, '');
      else if (args.edgeConfig?.restrictedTools.length) args.onDone(`Codex edge enforcement unavailable: ${error.message}`, '');
      else if (args.permissionHook?.required) args.onDone(`Codex permission hooks unavailable: ${error.message}`, '');
      else if (args.permissionHook) {
        // 승인 모드도 감사 경계도 이 턴을 붙잡지 않는다 — 원장 기록만 잃고 종전처럼 돈다.
        logger.warn(`[codex] permission hooks unavailable: ${error.message}; running without audit bridge`);
        startCodexTurn({ ...args, permissionHook: undefined });
      } else args.onDone(`Codex hooks unavailable: ${error.message}`, '');
    });
    return;
  }

  let configuredNetworkAccess: boolean[] | undefined;
  let networkConfigUnreadable = false;
  if (args.executionRequirements?.localTransport) {
    try {
      configuredNetworkAccess = readCodexEffectiveConfigFor(args.cwd, true).layers
        .flatMap((layer) => typeof layer.values.networkAccess === 'boolean' ? [layer.values.networkAccess] : []);
    } catch { networkConfigUnreadable = true; }
  }
  let execArgs: string[];
  try {
    execArgs = buildCodexExecArgs({
      executionRequirements: args.executionRequirements, configuredNetworkAccess, networkConfigUnreadable,
      verificationConfig: args.verificationConfig,
      contextArgs: args.contextArgs,
      toolHook: args.toolHook,
      edgeConfig: args.edgeConfig,
      ...(args.permissionHook ? { permissionHook: args.permissionHook } : {}),
      ...(args.progressHook ? { progressHook: args.progressHook } : {}),
      cwd: args.cwd,
      model: args.model,
      webSearch: args.webSearch,
      networkAccess: args.networkAccess,
      modelVerbosity: args.modelVerbosity,
      // 셋은 화면·저장·턴 인자(`subAgentManager`)까지 오고도 여기서 빠져 한 번도 CLI 에 닿지 않았다.
      reasoningSummary: args.reasoningSummary,
      personality: args.personality,
      serviceTier: args.serviceTier,
      autoCompactTokenLimit: args.autoCompactTokenLimit,
      ...(args.reasoningEffort ? { reasoningEffort: args.reasoningEffort } : {}),
      ...(args.permissionMode ? { permissionMode: args.permissionMode } : {}),
      ...(args.resumeThreadId ? { resumeThreadId: args.resumeThreadId } : {}),
      ...(args.images?.length ? { images: args.images } : {}),
      windowsSandboxUnset: windowsSandboxUnsetFor(args.cwd, process.platform),
    });
  } catch (error) {
    args.onDone(error instanceof Error ? error.message : String(error), '');
    return;
  }
  if (hookTrust) execArgs.push(...hookTrust);
  // 크레딧 경로면 사용자 정의 제공자로 덮는다 — `-c` 쌍이라 app-server 로도 그대로 넘어간다.
  execArgs.push(...codexCreditConfigArgs(args.apiCredit));
  if (args.nativeDeveloperInstructions !== undefined) {
    runCodexAppServerTurn({
      ...args, binPath, configArgs: codexAppServerConfigArgs(execArgs),
      developerInstructions: args.nativeDeveloperInstructions,
    });
    return;
  }
  const invocation = buildCliInvocation(binPath, execArgs, process.platform);

  let child: ChildProcess;
  try {
    child = spawn(invocation.file, invocation.args, {
      shell: invocation.shell,
      windowsHide: true,
      cwd: args.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      env: codexCreditEnv(augmentedEnv({
        ...process.env,
        ...(args.env ?? {}),
        // Keep only Vibisual auth available under Codex's default TOKEN-name exclusion.
        ...(args.env?.[AGENT_CARD_ENV_TOKEN] ? { [AGENT_CARD_ENV_AUTH]: args.env[AGENT_CARD_ENV_TOKEN] } : {}),
        ...(args.ownerAgentId ? { VIBISUAL_OWNER_AGENT_ID: args.ownerAgentId } : {}),
        ...(args.ownerTermId ? { VIBISUAL_OWNER_TERM_ID: args.ownerTermId } : {}),
        ...(args.edgeConfig ? { VIBISUAL_CODEX_EDGE_IDS: JSON.stringify(args.edgeConfig.edgeIds) } : {}),
        // Do not borrow a command identity from the parent's environment when a
        // caller omitted it; the telemetry helper then remains a harmless no-op.
        ...(args.progressHook || args.commandId ? { VIBISUAL_CODEX_COMMAND_ID: args.commandId ?? '' } : {}),
        // §5.25 (H) — 권한 다리가 승인 카드를 이 세션의 스트림 줄로 되돌리는 키.
        // §5.3 #10-2 — 엣지 다리는 같은 키로 dispatch 결과를 이 턴에 묶는다(결과를 받기 전엔 완료로 끝나지 않게).
        ...(args.permissionHook || args.toolHook || args.edgeConfig || args.verificationConfig || args.progressHook ? { VIBISUAL_SUBAGENT_ID: args.subAgentId } : {}),
      }), args.apiCredit, process.platform),
      // 오래 사는 자식이라 POSIX 에서 그룹 리더로 띄운다 — 안 그러면 [중지]가 손자를 남긴다.
      ...processGroupSpawnOptions(),
    });
  } catch (err) {
    args.onDone(`spawn failed: ${err instanceof Error ? err.message : String(err)}`, '');
    return;
  }

  // §5.3 #9-2 — 코덱스가 띄운 셸 명령도 우리 묶음 안에서 상한·압박 감시를 받는다. 턴마다 새 프로세스라
  //   본체 종료 정리는 걸지 않는다(걸면 에이전트가 띄운 개발 서버가 턴마다 꺼진다).
  processGuard.guardChild(child, args.ownerAgentId ? { parentAgentId: args.ownerAgentId, subAgentId: args.subAgentId } : null, 'codex', { reapOnExit: false });
  attachCodexTurn(child, args);

  // 프롬프트는 stdin 한 곳으로만 보낸다(위 주석 참조).
  try {
    child.stdin?.write(args.prompt);
    child.stdin?.end();
  } catch (err) {
    logger.warn(`[codex] stdin write failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/** Share the exact policy/hook overrides across transports without exec-only switches. */
export function codexAppServerConfigArgs(execArgs: readonly string[]): string[] {
  const config: string[] = [];
  for (let i = 0; i < execArgs.length; i++) {
    const flag = execArgs[i];
    if (flag === '-c' && execArgs[i + 1] !== undefined) config.push('-c', execArgs[++i]!);
    else if (flag === '-s' && execArgs[i + 1] !== undefined) config.push('-c', `sandbox_mode=${JSON.stringify(execArgs[++i])}`);
    else if (flag === '-m' && execArgs[i + 1] !== undefined) config.push('-c', `model=${JSON.stringify(execArgs[++i])}`);
    else if (flag === '-C' || flag === '-i' || flag === 'resume') i++;
  }
  return config;
}

/**
 * 띄운 자식에 턴 수명(출력 해석·[중지]·마감)을 건다. `onDone` 은 정확히 한 번 부른다. 마감 경로는 넷, 먼저 온 것이 이긴다:
 *   ① `close` — 평소 경로(출력이 다 흘러든 뒤라 가장 정확하다). ② `exit` 뒤 `exitCloseGraceMs` — 물려받은 파이프 때문에 `close` 가 안 올 때.
 *   ③ [중지] 뒤 `exit` 즉시, 그것도 없으면 `stopSettleTimeoutMs`.
 *   ④ 턴 완료 뒤 `completionExitGraceMs` — 끝난 CLI 가 남으면 트리 회수 후 마감.
 * 시험이 가짜 자식으로 이 수명을 고정하도록 내보낸다(스폰·실행본 탐색과 분리).
 */
export function attachCodexTurn(
  child: ChildProcess,
  args: Pick<CodexTurnArgs, 'subAgentId' | 'onEvent' | 'onThread' | 'onUsage' | 'onFileWrites' | 'onDone' | 'onIdle' | 'onActivity'>,
  options: CodexTurnLifecycleOptions = {},
): void {
  const completionExitGraceMs = options.completionExitGraceMs ?? DEFAULT_COMPLETION_EXIT_GRACE_MS;
  const exitCloseGraceMs = options.exitCloseGraceMs ?? DEFAULT_EXIT_CLOSE_GRACE_MS;
  const stopSettleTimeoutMs = options.stopSettleTimeoutMs ?? DEFAULT_STOP_SETTLE_TIMEOUT_MS;
  const idleCheckMs = options.idleCheckMs ?? CODEX_TURN_IDLE_CHECK_MS;
  const idleNoticeMs = options.idleNoticeMs ?? CODEX_TURN_IDLE_NOTICE_MS;
  const idleSettleMs = options.idleSettleMs ?? CODEX_TURN_IDLE_SETTLE_MS;
  const kill = options.killTree ?? killTree;
  /** 짝 없는 MCP 호출의 미결 원장 — 이 턴과 생애가 같다(§5.25 (F)). */
  const pendingCalls = createCodexPendingCallLedger(options.mcpCallDeadlineMs ?? CODEX_MCP_CALL_DEADLINE_MS);

  let stdoutBuffer = '';
  let stderrTail = '';
  let finalText = '';
  let turnError: string | undefined;
  /** 턴이 끝났다고 신고된 뒤에도 프로세스 종료까지 몇 밀리초가 남는다 — 사유는 첫 것을 지킨다. */
  let sawTurnEnd = false;
  /** 완료가 확정된 CLI 만 회수한다. 강제 종료 코드가 성공한 턴을 실패로 바꾸지 않게 구분한다. */
  let reapingCompletedTurn = false;
  let settled = false;
  let exitCode: number | null = null;
  let exitSignal: NodeJS.Signals | null = null;
  let settleTimer: NodeJS.Timeout | undefined;
  let completionTimer: NodeJS.Timeout | undefined;
  /** 마지막으로 이 자식이 무언가를 뱉은 시각 — 정지 워치독의 유일한 사실. */
  let lastActivityAt = Date.now();
  /** 1단계 알림을 이미 보냈는가(한 정지 구간에 한 번만 보낸다). */
  let idleNoticed = false;
  let idleTimer: NodeJS.Timeout | undefined;
  let lastReportedActivityAt: number | undefined;

  const clearSettleTimer = (): void => {
    if (settleTimer) clearTimeout(settleTimer);
    settleTimer = undefined;
  };

  const clearIdleTimer = (): void => {
    if (idleTimer) clearInterval(idleTimer);
    idleTimer = undefined;
  };

  const clearCompletionTimer = (): void => {
    if (completionTimer) clearTimeout(completionTimer);
    completionTimer = undefined;
  };

  const noteActivity = (): void => {
    if (settled) return;
    lastActivityAt = Date.now();
    idleNoticed = false;
    // Reuse the watchdog interval to bound UI traffic. Timers alone never
    // report activity; quiet reasoning/tools must remain distinguishable.
    if (lastReportedActivityAt === undefined || lastActivityAt - lastReportedActivityAt >= idleCheckMs) {
      lastReportedActivityAt = lastActivityAt;
      args.onActivity?.(lastActivityAt);
    }
  };

  const emitAll = (events: CodexMappedEvent[]): void => {
    for (const ev of events) args.onEvent(ev);
  };

  const finish = (error: string | undefined, text: string): void => {
    if (settled) return;
    settled = true;
    clearSettleTimer();
    clearIdleTimer();
    clearCompletionTimer();
    // `exit` 는 stdio 종료가 아니다(Node child_process 문서). 손자가 파이프를 쥐고 있어도
    // 마감한 턴의 읽기 핸들·버퍼는 여기서 반납한다. 늦은 EPIPE 를 받는 error 가드는 유지한다.
    child.stdout?.off('data', handleStdout);
    child.stderr?.off('data', handleStderr);
    child.stdin?.destroy();
    child.stdout?.destroy();
    child.stderr?.destroy();
    stdoutBuffer = '';
    stderrTail = '';
    // 아직 짝을 못 찾은 도구 카드를 **전부** 닫는다 — 안 닫으면 턴이 끝난 대화에 도는 중 카드가 남는다.
    emitAll(pendingCalls.flush('turn closed'));
    // 같은 세션의 **다음 턴**이 이미 자리를 잡았을 수 있다(즉시 덧말 → 중지 → 새 턴). 늦게 온 옛 자식의
    //   `close` 가 새 턴 표식을 지우면 그 턴은 [중지]로 못 멈춘다 — 내 것일 때만 지운다.
    if (running.get(args.subAgentId) === turn) running.delete(args.subAgentId);
    args.onDone(error, text);
  };

  const conclude = (code: number | null, signal: NodeJS.Signals | null = exitSignal): void => {
    if (settled) return;
    // 남은 꼬리 줄(개행 없이 끝난 마지막 줄)도 처리한다.
    if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
    stdoutBuffer = '';

    if (turn.stopped) {
      finish(undefined, finalText);
      return;
    }
    if (turnError) {
      finish(turnError, finalText);
      return;
    }
    // A signal exit has a null code. A prior progress message is not evidence of
    // successful completion; only our stop/reclamation paths may ignore it.
    if (!reapingCompletedTurn && signal) {
      const tail = stderrTail.trim().slice(-300);
      finish(`codex terminated by signal ${signal}${tail ? `: ${tail}` : ''}`, finalText);
      return;
    }
    if (!reapingCompletedTurn && code !== null && code !== 0) {
      const tail = stderrTail.trim().slice(-300);
      finish(tail || `codex exited with code ${code}`, finalText);
      return;
    }
    if (!sawTurnEnd && !finalText) {
      // 정상 종료인데 턴 종료도 답도 없다 — 조용한 실패라 사유를 남긴다.
      const tail = stderrTail.trim().slice(-300);
      finish(tail || 'codex produced no output', '');
      return;
    }
    if (!sawTurnEnd) {
      // agent_message also carries progress reports. Exit 0 alone does not mean
      // the requested task finished; require the CLI's explicit turn marker.
      finish('codex exited before turn completion', finalText);
      return;
    }
    finish(undefined, finalText);
  };

  /** `close` 없이 마감한다. 타이머 뒤 `setImmediate` 로 한 번 더 미룬다 — 이벤트 루프가 오래 막혔다 풀리면 타이머가 파이프 읽기보다 먼저 돌아, 그 사이 도착한 마지막 답을 놓친다. */
  const settleWithoutClose = (): void => {
    settleTimer = undefined;
    setImmediate(() => {
      if (settled) return;
      // 시한 안에 `exit` 조차 없었다 — 첫 트리 종료가 빗나갔다. 아직 우리 자식이라 pid 가 유효하니 한 번 더 보낸다.
      if ((turn.stopped || reapingCompletedTurn) && !turn.exited) kill(child.pid);
      conclude(exitCode);
    });
  };

  const armSettleTimer = (ms: number): void => {
    clearSettleTimer();
    settleTimer = setTimeout(settleWithoutClose, ms);
    settleTimer.unref?.();
  };

  const armCompletionTimer = (): void => {
    if (turn.exited || turn.stopped) return;
    clearIdleTimer();
    completionTimer = setTimeout(() => {
      completionTimer = undefined;
      // 파이프 읽기가 밀렸다면 마지막 출력과 exit 를 먼저 받는다(위 마감 타이머와 같은 규칙).
      setImmediate(() => {
        if (settled || turn.exited || turn.stopped) return;
        reapingCompletedTurn = true;
        logger.debug(`[codex] reclaiming completed turn sub=${args.subAgentId}`);
        armSettleTimer(stopSettleTimeoutMs);
        kill(child.pid);
      });
    }, completionExitGraceMs);
    completionTimer.unref?.();
  };

  const turn: RunningTurn = {
    child,
    stopped: false,
    exited: false,
    requestStop: () => {
      if (settled) return;
      const first = !turn.stopped;
      turn.stopped = true;
      clearCompletionTimer();
      if (turn.exited) {
        // 본체는 이미 끝났다 — 죽은 pid 에 트리 종료를 다시 보내지 않는다(그 번호를 OS 가 재사용했을 수 있다).
        armSettleTimer(0);
        return;
      }
      if (first) kill(child.pid);
      if (!settleTimer) armSettleTimer(stopSettleTimeoutMs);
    },
  };
  running.set(args.subAgentId, turn);

  /**
   * 정지 워치독 — 완료·종료 신호가 없는 진행 중 턴을 감시한다. 마감 타이머가 `exit`·[중지]에만 걸리면 자식이 살아 있고 출력만 끊긴 턴이 영원히 열린다(2026-09-20 MCP `CONNECT_TIMEOUT`).
   * 두 단계인 이유 — 조용한 것이 곧 멈춘 것은 아니다. 1단계는 알리기만, 2단계만 걷는다.
   */
  const watchdogTick = (): void => {
    if (settled) return;
    const now = Date.now();
    // 미결 도구 카드부터 닫는다. 턴이 계속 돌더라도 화면의 거짓 "도는 중"은 여기서 끝난다.
    emitAll(pendingCalls.overdue(now));
    // 본체가 끝났거나 사용자가 멈춘 턴은 마감 주인이 따로 있다 — 두 주인이 다투지 않게 비킨다.
    if (turn.exited || turn.stopped) return;
    const idleMs = now - lastActivityAt;
    if (idleMs >= idleSettleMs) {
      clearIdleTimer();
      turnError ??= `codex turn stalled: no output for ${Math.round(idleMs / 1000)}s`;
      // 받는 쪽의 **2차 마감 입구**를 먼저 연다 — 아래 마감이 `close` 를 못 받고 묻히더라도
      //   명령이 `executing` 에 굳지 않게(그쪽 마감은 멱등이라 두 번 닫히지 않는다).
      args.onIdle?.({ idleMs, stalled: true });
      logger.warn(`[codex] turn stalled sub=${args.subAgentId} idle=${Math.round(idleMs / 1000)}s - killing tree`);
      kill(child.pid);
      armSettleTimer(0);
      return;
    }
    if (!idleNoticed && idleMs >= idleNoticeMs) {
      idleNoticed = true;
      args.onIdle?.({ idleMs, stalled: false });
    }
  };
  idleTimer = setInterval(watchdogTick, idleCheckMs);
  idleTimer.unref?.();

  observeChildStreamErrors(child, (stream, error) => {
    if (settled) return;
    // A stopped turn can still have queued writes. Preserve its exit/close deadline,
    // fallback tree kill and pipe cleanup instead of settling early on that error.
    if (turn.stopped || reapingCompletedTurn) return;
    if (stream === 'stdin' && sawTurnEnd) return;
    turnError ??= `codex ${stream} failed: ${error.message}`;
    if (!turn.exited) kill(child.pid);
    finish(turnError, finalText);
  });

  const handleLine = (line: string): void => {
    const mapped = mapCodexLine(line);
    if (!mapped) {
      if (line.trim()) logger.debug(`[codex] unmapped line: ${line.slice(0, 200)}`);
      return;
    }
    if (mapped.threadId) args.onThread(mapped.threadId);
    if (mapped.usage) args.onUsage(mapped.usage);
    if (mapped.finalText) finalText = mapped.finalText;
    if (mapped.turnEnded && !sawTurnEnd) {
      sawTurnEnd = true;
      armCompletionTimer();
    }
    if (mapped.error && !turnError) turnError = mapped.error;
    for (const ev of mapped.events) {
      // 원장이 먼저 본다 — `tool_use` 는 등록, `tool_result` 는 해제. 화면으로 나가는 것은 그대로다.
      pendingCalls.note(ev);
      args.onEvent(ev);
    }

    // 파일 버블 — 고친 파일이 있으면 경로를 흘린다. 매핑 결과가 아니라 원문에서 다시 뽑는 이유는
    //   화면 이벤트(도구 카드)와 캔버스(파일 버블)가 서로 다른 것을 필요로 하기 때문이다.
    const paths = extractFileWrites(line);
    if (paths.length > 0) args.onFileWrites(paths);
  };

  const handleStdout = (chunk: string): void => {
    if (settled || chunk.length === 0) return;
    noteActivity();
    stdoutBuffer += chunk;
    let idx = stdoutBuffer.indexOf('\n');
    while (idx >= 0) {
      const line = stdoutBuffer.slice(0, idx);
      stdoutBuffer = stdoutBuffer.slice(idx + 1);
      handleLine(line);
      idx = stdoutBuffer.indexOf('\n');
    }
  };
  // Decode across pipe chunks; a Buffer boundary can bisect a UTF-8 character.
  child.stdout?.setEncoding('utf8');
  child.stdout?.on('data', handleStdout);

  const handleStderr = (chunk: string): void => {
    if (settled || chunk.length === 0) return;
    // 진행 로그도 활동이다 — 이걸 안 세면 stdout 이 조용한 긴 도구가 정지로 읽힌다.
    noteActivity();
    stderrTail = (stderrTail + chunk).slice(-2000);
  };
  child.stderr?.setEncoding('utf8');
  child.stderr?.on('data', handleStderr);

  child.on('error', (err) => {
    // 스폰 실패 뒤 `close` 가 뒤따를 수 있다 — `finish` 가 한 번만 알린다.
    finish(`spawn failed: ${err.message}`, finalText);
  });

  child.on('exit', (code, signal) => {
    turn.exited = true;
    exitCode = code;
    exitSignal = signal ?? null;
    if (settled) return;
    clearCompletionTimer();
    armSettleTimer(turn.stopped || reapingCompletedTurn ? 0 : exitCloseGraceMs);
  });

  child.on('close', (code, signal) => {
    conclude(code, signal ?? exitSignal);
  });
}

/** 한 줄에서 고친 파일 경로만 뽑는다. 캔버스 파일 버블용이라 쓰기만 센다(읽기는 코덱스가 별도 item 으로 말하지 않는다 — 넘겨짚지 않는다). */
export function extractFileWrites(line: string): string[] {
  const trimmed = line.trim();
  if (!trimmed.startsWith('{')) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return [];
  }
  if (!parsed || typeof parsed !== 'object') return [];
  const o = parsed as Record<string, unknown>;
  // 완료된 변경만 센다 — 시작 시점에는 아직 파일이 없을 수 있고, 실행되지 않은 변경에
  //   쓰기 화살표를 세우면 그건 거짓이다(§2.1 Bash 쓰기 축이 사후에만 흘리는 것과 같은 이유).
  if (o['type'] !== 'item.completed') return [];
  const item = o['item'];
  if (!item || typeof item !== 'object') return [];
  const rec = item as Record<string, unknown>;
  if (rec['type'] !== 'file_change') return [];
  // 완료 줄이어도 적용에 실패한 패치(`status: failed`)는 파일을 바꾸지 않았다 — 쓰기 화살표도 수정 이력도
  //   세우지 않는다(§5.25 (F) "쓴 내용도 남는다" ③). 상태가 없는 옛 모양은 종전대로 센다.
  if (rec['status'] === 'failed') return [];
  return codexFileChangePaths(rec);
}
