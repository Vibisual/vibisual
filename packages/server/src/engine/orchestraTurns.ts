/** 오케스트라 지휘 턴과 설정 다듬기 턴의 준비 · 마무리. */
import express from 'express';
import type { QueuedCommand, AgentConfig, ClaudeAuthStatus } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { modelRegistryService } from '../services/modelRegistryService.js';
import {
  buildOrchestraConductorRules,
  buildOrchestraConductorRulesSplit,
  type OrchestraConductorRulesArgs,
  orchestraReadyEngines,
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
  collectOrchestraMemberIds,
  orchestraEngineOf,
  orchestraMemberProviderAllowed,
  orchestraRunIdForCommand,
  settleConductorTurn,
  settleSelfCommand,
  shouldEnqueueSelfCommand,
  buildOrchestraHop,
  addOrchestraRunHop,
  type OrchestraCheck,
} from '../services/orchestraRuntime.js';
import { claudeSetupService } from '../services/claudeSetupService.js';
import { codexSetupService } from '../services/codexSetupService.js';
import { HOST_PLATFORM, samePath } from '../services/pathKey.js';
import { logger } from '../logger.js';
import { hookListenerPort } from '../services/hookListenerState.js';
import type { EngineContext } from './engineContext.js';

interface OrchestraTurnsDeps extends Pick<EngineContext, 'configTrimTurnConfigs' | 'orchestraTurnConfigs' | 'port' | 'commandQueues' | 'scheduleCheckpoint' | 'dispatchJobs' | 'cancelOrchestraWork'> {
  readonly refreshCodexAuth: (forceModels?: boolean) => Promise<import('@vibisual/shared').CodexAuthStatus>;
  readonly refreshClaudeAuth: (options?: { fresh?: boolean }) => Promise<ClaudeAuthStatus>;
}

export function createOrchestraTurns({
  configTrimTurnConfigs, orchestraTurnConfigs, refreshCodexAuth, refreshClaudeAuth, port, commandQueues,
  scheduleCheckpoint, dispatchJobs, cancelOrchestraWork,
}: OrchestraTurnsDeps) {
  /** 권한 창구가 볼 설정 — 그 세션이 지휘 턴 중이면 덮어쓴 설정, 아니면 저장된 설정. */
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

  return {
    agentConfigForTurn, currentOrchestraReadiness, reprobeOrchestraEngine, respondOrchestraCheck, prepareConductorTurn,
    conductorRuleArgs, orchestraSelfReworks, prepareConfigTrimTurn, settleOrchestraCommands,
  };
}
