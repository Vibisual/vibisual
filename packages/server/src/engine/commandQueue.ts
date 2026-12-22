/** 명령 대기열 — 차례가 된 명령을 골라 세션에 실행시킨다. */
import path from 'node:path';
import { getAppNodeRuntime } from '../services/appNodeRuntime.js';
import { applyDelegationStrip, type DelegationStripDecision } from '../services/taskEdgeDelegation.js';
import { AGENT_CARD_ENV_BASE, AGENT_CARD_ENV_TOKEN, CONTEXT_SOURCE_IDS, CONTEXT_PLUGIN_ID_PREFIX } from '@vibisual/shared';
import type { QueuedCommand, AgentConfig, TaskEdge } from '@vibisual/shared';
import { isPendingQueuedCommand, shouldAbortRollover } from '@vibisual/shared';
import { TOKEN_SAVER_LIMITS, isInternalSlashCommand, withoutSlashCommandFlag } from '@vibisual/shared';
import { hasUnfinishedCommandDependencies, followsWaitingSessionCommand } from '../services/agentWorkDependencies.js';
import { absorbMergeFollowUps } from '../services/followUpMerge.js';
import { isLiveFollowUpPending } from '../services/liveFollowUp.js';
import { codexPermissionHooksRequired } from '../services/codexPermissionPolicy.js';
import { graphManager } from '../services/projectGraphManager.js';
import { SPEC_DRIVEN_ID } from '@vibisual/plugins';
import { AutoGoalSentLists, dropsConversationHistory, type AutoGoalTurnParts } from '../services/autoGoalTurnContext.js';
import { isSlashCommandText } from '../services/turnPrompt.js';
import { type BubbleData, type ConfigTrimRun } from '@vibisual/shared';
import { specReadingService } from '../services/specReadingService.js';
import { isContextSourceOn, buildSpawnContextSwitches, type MeasuredPart } from '../services/contextInventory.js';
import { resolveLedgerLineage } from '../services/sessionLedger.js';
import { fileSize as ledgerFileSize } from '../services/insuranceVault.js';
import { isLedgerDirectiveCommand, isSessionLoopRoundCommand, ledgerDirectivePieces, recordLedgerDirective } from '../services/sessionLedgerIntake.js';
import { DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import { appStateGetTokenSaver } from '../services/appState.js';
import { API_CREDIT_CONTINUE_PROMPT } from '@vibisual/shared';
import { buildCodexContextArgs } from '../services/codexContextSources.js';
import { carrySessionJsonl, getSessionJsonlPath } from '../services/sessionDiscovery.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { dispatchStatusGrantInstructions, undeliveredDispatchResultInstructions, type DispatchJob } from '../services/taskEdgeDispatchJobs.js';
import { logger } from '../logger.js';
import { hasCodexToolRestrictions } from '@vibisual/shared';
import { hookListenerPort, hookListenerToken, hookHandlerPath, codexHookContext } from '../services/hookListenerState.js';
import type { EngineContext } from './engineContext.js';

interface CommandQueueDeps extends Pick<EngineContext, 'commandQueues' | 'scheduleCheckpoint' | 'orchestraTurnConfigs' | 'configTrimTurnConfigs' | 'dispatchJobs' | 'port' | 'broadcastSnapshot'> {
  readonly maybeBeginSessionRollover: (queue: QueuedCommand[], sessionId: string) => void;
  readonly injectSilentPreCompact: (queue: QueuedCommand[], sessionId: string) => void;
  readonly computeDelegationStripDecision: (agentId: string) => DelegationStripDecision;
  readonly assembleContextParts: (input: {
    agent: { id: string; label: string; customCreated?: boolean };
    cwd: string;
    agentConfig?: AgentConfig;
    subAgentId?: string;
    commandText: string;

  }) => {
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
  };
  readonly prepareConductorTurn: (agent: BubbleData, cmd: QueuedCommand, base: AgentConfig, stripped: ReadonlySet<string>) => { config: AgentConfig; rules: string } | null;
  readonly prepareConfigTrimTurn: (agent: BubbleData, cmd: QueuedCommand, base: AgentConfig) => { config: AgentConfig; run: ConfigTrimRun } | null;
  readonly pendingDispatchResultsFor: (subAgentId: string) => DispatchJob[];
  readonly isTaskEdgeViable: (edge: TaskEdge) => boolean;
}

export function createCommandQueue({
  commandQueues, maybeBeginSessionRollover, injectSilentPreCompact, scheduleCheckpoint, computeDelegationStripDecision,
  assembleContextParts, prepareConductorTurn, prepareConfigTrimTurn, orchestraTurnConfigs, configTrimTurnConfigs,
  dispatchJobs, pendingDispatchResultsFor, port, isTaskEdgeViable, broadcastSnapshot,
}: CommandQueueDeps) {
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

  return { autoGoalSentLists, previewRuleSent, pumpTokenSaverQueues, processNextCommand };
}
