/** 오케스트라 편성과 설정 다듬기. */
import type { Express } from 'express';
import os from 'node:os';
import type { AgentConfig } from '@vibisual/shared';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import {
  ORCHESTRA_SCOPE_ORDER,
  applyOrchestraSettingsPatch,
  buildOrchestraConductorRuleParts,
  orchestraRulePartText,
  AUTO_AGENT_LAYOUT_RADIUS,
  type OrchestraConductorRulesArgs,
  normalizeOrchestraSettings,
  orchestraEnginePreparation,
  orchestraReadyEngines,
  validateOrchestraPlan,
  withOrchestraScope,
  type BubbleData,
  type OrchestraCliEngine,
  type OrchestraRun,
  type OrchestraScope,
  CONFIG_TRIM_SCOPE_ORDER,
  applyConfigTrimSettingsPatch,
  normalizeConfigTrimSettings,
  withConfigTrimScope,
  type ConfigTrimScope,
} from '@vibisual/shared';
import { applyOrchestraPlan, checkOrchestraPlanGraph, orchestraMemberProviderAllowed } from '../services/orchestraRuntime.js';
import { ensureOrchestraEntryEdge, ensureOrchestraMemberReturns, ensureOrchestraReviewEdge } from '../services/orchestraDispatch.js';
import { runOrchestraFormation, validateFormationBody } from '../services/orchestraFormation.js';
import { exportMemberSkill } from '../services/orchestraSkillExport.js';
import { DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import { HOST_PLATFORM, samePath } from '../services/pathKey.js';
import { logger } from '../logger.js';
import { hookListenerPort, hookListenerToken } from '../services/hookListenerState.js';
import type { RouteContext } from './routeContext.js';

interface OrchestraRoutesDeps extends Pick<RouteContext, 'scheduleCheckpoint' | 'broadcastSnapshot' | 'currentOrchestraReadiness' | 'respondOrchestraCheck' | 'commandQueues'> {
  readonly reprobeOrchestraEngine: (engine: OrchestraCliEngine) => Promise<void>;
  readonly conductorRuleArgs: (agent: BubbleData, run: OrchestraRun, conductorSubAgentId: string, base: AgentConfig) => OrchestraConductorRulesArgs | null;
}

export function registerOrchestraRoutes(app: Express, {
  scheduleCheckpoint, broadcastSnapshot, currentOrchestraReadiness, respondOrchestraCheck, reprobeOrchestraEngine,
  commandQueues, conductorRuleArgs,
}: OrchestraRoutesDeps): void {
  // ─── §5.3 #10-4 오케스트라(지휘 모드) — 켬/끔 2층 · 세부 설정 · 계획 신고 ───

  /**
   * POST /api/orchestra/scope — 켬/끔 한 칸. body `{ projectPath, scope: 'project'|'agent', id?, enabled: true|false|null }`.
   * `null` 은 그 칸을 지운다(= 상속으로 되돌린다). **사용자만 바꾼다** — 에이전트가 loopback 으로 스스로
   * 켜고 끌 수 있으면 스위치가 아무 뜻이 없어진다(403).
   */
  app.post('/api/orchestra/scope', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'orchestra-settings-user-only' });
        return;
      }
      const body = (req.body ?? {}) as { projectPath?: unknown; scope?: unknown; id?: unknown; enabled?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const scope = (ORCHESTRA_SCOPE_ORDER as readonly unknown[]).includes(body.scope) ? (body.scope as OrchestraScope) : null;
      if (!projectPath || !scope) {
        res.status(400).json({ ok: false, error: 'projectPath and scope required' });
        return;
      }
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;
      if (scope === 'agent' && !id) {
        res.status(400).json({ ok: false, error: 'id required for agent scope' });
        return;
      }
      const enabled = body.enabled === null ? null : body.enabled === true ? true : body.enabled === false ? false : undefined;
      if (enabled === undefined) {
        res.status(400).json({ ok: false, error: 'enabled must be true, false or null' });
        return;
      }
      const orchestraRoot = graphManager.resolveAutoGoalRoot(projectPath);
      if (!orchestraRoot) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      // 에이전트 칸은 **그 프로젝트의 에이전트**에만 적는다 — 아무 id 나 받으면 맵이 쓰레기로 찬다.
      if (scope === 'agent' && id && !samePath(graphManager.getOrchestraRootForAgent(id) ?? '', orchestraRoot)) {
        res.status(404).json({ ok: false, error: 'agent not in project' });
        return;
      }
      const current = graphManager.getOrchestraSettings(orchestraRoot) ?? {};
      const saved = graphManager.setOrchestraSettings(
        orchestraRoot,
        normalizeOrchestraSettings(withOrchestraScope(current, scope, id, enabled)),
      );
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/orchestra/scope failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/orchestra/settings — 세부 설정 칸 몇 개를 갈아 끼운다. body `{ projectPath, patch }`.
   * 켬/끔 칸은 여기서 받지 않는다(`/scope` 한 길 — 두 창구가 같은 칸을 쓰면 한쪽이 다른 쪽을 덮는다).
   * 모양이 어긋난 칸은 조용히 버리지 않고 그 칸 이름으로 400. **사용자만 바꾼다**(403).
   */
  app.put('/api/orchestra/settings', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'orchestra-settings-user-only' });
        return;
      }
      const body = (req.body ?? {}) as { projectPath?: unknown; patch?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      if (!projectPath) {
        res.status(400).json({ ok: false, error: 'projectPath required' });
        return;
      }
      const orchestraRoot = graphManager.resolveAutoGoalRoot(projectPath);
      if (!orchestraRoot) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      const patched = applyOrchestraSettingsPatch(graphManager.getOrchestraSettings(orchestraRoot) ?? {}, body.patch, Date.now());
      if (!patched.ok) {
        res.status(400).json({ ok: false, error: 'invalid-field', field: patched.field });
        return;
      }
      const saved = graphManager.setOrchestraSettings(orchestraRoot, patched.settings);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('PUT /api/orchestra/settings failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  // ─── §5.3 #10-5 설정 덜어내기 — 켬/끔 3층 · 규칙 끄기 ───

  /**
   * POST /api/config-trim/scope — 켬/끔 한 칸.
   * body `{ projectPath, scope: 'project'|'agent'|'session', id?, enabled: true|false|null }`.
   * `null` 은 그 칸을 지운다(= 윗단 물려받기로 되돌린다). **사용자만 바꾼다** — 에이전트가 loopback 으로
   * 스스로 켜고 끌 수 있으면 스위치가 아무 뜻이 없어진다(403).
   */
  app.post('/api/config-trim/scope', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'config-trim-settings-user-only' });
        return;
      }
      const body = (req.body ?? {}) as { projectPath?: unknown; scope?: unknown; id?: unknown; agentId?: unknown; enabled?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const scope = (CONFIG_TRIM_SCOPE_ORDER as readonly unknown[]).includes(body.scope)
        ? (body.scope as ConfigTrimScope) : null;
      if (!projectPath || !scope) {
        res.status(400).json({ ok: false, error: 'projectPath and scope required' });
        return;
      }
      // 에이전트·세션 단은 그 id 가 있어야 칸을 만든다 — 없으면 어느 칸을 켰는지 아무도 모르는 값이 남는다.
      const id = typeof body.id === 'string' && body.id.trim() ? body.id.trim() : null;
      if (scope !== 'project' && !id) {
        res.status(400).json({ ok: false, error: 'id required for agent/session scope' });
        return;
      }
      const enabled = body.enabled === null ? null : body.enabled === true ? true : body.enabled === false ? false : undefined;
      if (enabled === undefined) {
        res.status(400).json({ ok: false, error: 'enabled must be true, false or null' });
        return;
      }
      const trimRoot = graphManager.resolveAutoGoalRoot(projectPath);
      if (!trimRoot) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      // 에이전트 칸은 **그 프로젝트의 에이전트**에만 적는다 — 아무 id 나 받으면 맵이 쓰레기로 찬다.
      if (scope === 'agent' && id && !samePath(graphManager.getConfigTrimRootForAgent(id) ?? '', trimRoot)) {
        res.status(404).json({ ok: false, error: 'agent not in project' });
        return;
      }
      // 세션 칸도 같은 규칙 — 다만 세션 id 만으로는 주인을 되짚을 창구가 없어 agentId 를 함께 받는다.
      //   (화면은 언제나 그 창의 에이전트를 알고 있다. 이걸 안 막으면 남의 프로젝트 세션 칸이 여기 쌓인다.)
      if (scope === 'session') {
        const ownerId = typeof body.agentId === 'string' ? body.agentId.trim() : '';
        if (!ownerId) {
          res.status(400).json({ ok: false, error: 'agentId required for session scope' });
          return;
        }
        if (!samePath(graphManager.getConfigTrimRootForAgent(ownerId) ?? '', trimRoot)) {
          res.status(404).json({ ok: false, error: 'session not in project' });
          return;
        }
      }
      const current = graphManager.getConfigTrimSettings(trimRoot) ?? {};
      const saved = graphManager.setConfigTrimSettings(
        trimRoot,
        normalizeConfigTrimSettings(withConfigTrimScope(current, scope, id ?? undefined, enabled)),
      );
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/config-trim/scope failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/config-trim/settings — 규칙 끄기 목록을 갈아 끼운다. body `{ projectPath, patch: { disabledRules } }`.
   * 켬/끔 칸은 여기서 받지 않는다(`/scope` 한 길 — 두 창구가 같은 칸을 쓰면 한쪽이 다른 쪽을 덮는다).
   * 모르는 규칙 id 는 조용히 버리지 않고 그 칸 이름으로 400. **사용자만 바꾼다**(403).
   */
  app.put('/api/config-trim/settings', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'config-trim-settings-user-only' });
        return;
      }
      const body = (req.body ?? {}) as { projectPath?: unknown; patch?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      if (!projectPath) {
        res.status(400).json({ ok: false, error: 'projectPath required' });
        return;
      }
      const trimRoot = graphManager.resolveAutoGoalRoot(projectPath);
      if (!trimRoot) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      const patched = applyConfigTrimSettingsPatch(graphManager.getConfigTrimSettings(trimRoot) ?? {}, body.patch, Date.now());
      if (!patched.ok) {
        res.status(400).json({ ok: false, error: 'invalid-field', field: patched.field });
        return;
      }
      const saved = graphManager.setConfigTrimSettings(trimRoot, patched.settings);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('PUT /api/config-trim/settings failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * POST /api/orchestra/runs/:runId/plan — 지휘자의 **계획 신고**(의도·편성·고른 방안과 이유·건너뛴 방안과 이유).
   * 지휘 중인 런에만 한 번 받는다(이미 신고했거나 끝났으면 409). 틀린 id 는 조용히 고치지 않고 그 목록을 돌려줘
   * 지휘자가 스스로 고치게 한다(400 `{error, ids}`). 받아들이면 단계가 `dispatched`(편성 없음이면 `answered`).
   */
  app.post('/api/orchestra/runs/:runId/plan', async (req, res) => {
    try {
      const runId = typeof req.params['runId'] === 'string' ? req.params['runId'] : '';
      const run = runId ? graphManager.findOrchestraRun(runId) : undefined;
      if (!run) {
        res.status(404).json({ ok: false, error: 'orchestra-run-not-found' });
        return;
      }
      if (run.endedAt !== undefined || (run.phase !== 'conducting' && run.phase !== 'dispatched' && run.phase !== 'answered')) {
        res.status(409).json({ ok: false, error: 'orchestra-run-settled', phase: run.phase });
        return;
      }
      const projectAgentIds = new Set(
        graphManager.getSnapshot().agents
          .filter((a) => a.customCreated && a.id !== run.agentId
            && samePath(graphManager.getOrchestraRootForAgent(a.id) ?? '', run.projectPath))
          .map((a) => a.id),
      );
      const result = validateOrchestraPlan(req.body, {
        settings: graphManager.getOrchestraSettings(run.projectPath) ?? {},
        projectAgentIds,
      });
      if (!result.ok) {
        res.status(400).json({ ok: false, error: result.error, ...(result.ids ? { ids: result.ids } : {}) });
        return;
      }
      const { plan, reusedAgentIds } = result;
      /** 이미 등록된 계획이면 같은 계획인지만 보고 배차 엣지 id 를 다시 돌려준다. */
      const respondReusedPlan = (current: OrchestraRun): void => {
        // A lost HTTP response must not strand a valid plan before its entry dispatch.
        if (JSON.stringify(current.plan) !== JSON.stringify(plan)) {
          res.status(409).json({ ok: false, error: 'orchestra-plan-already-reported', phase: current.phase });
          return;
        }
        const existingEntry = plan.topology !== 'none' && plan.topology !== 'self' && plan.entryAgentId
          ? ensureOrchestraEntryEdge(graphManager, current, plan.entryAgentId) : undefined;
        scheduleCheckpoint();
        broadcastSnapshot();
        res.json({ ok: true, run: current, reused: true, ...(existingEntry ? { dispatchEdgeId: existingEntry.id } : {}) });
      };
      // 재수령은 준비 검사보다 **앞**이다 — 이미 등록한 계획의 배차 엣지를 다시 받는 길까지
      // 엔진 판정으로 막으면, 잠깐의 "모름"에 지휘자가 이어 갈 길을 잃고 런이 보고 없이 닫힌다.
      if (run.phase !== 'conducting') {
        respondReusedPlan(run);
        return;
      }
      // 재사용 멤버도 새 멤버와 같은 엔진·준비 계약을 지킨다(생성 검사만 두면 오래된 버블로 우회된다).
      if (plan.topology !== 'none') {
        const settings = graphManager.getOrchestraSettings(run.projectPath);
        let readiness = currentOrchestraReadiness();
        const reprobed = new Set<OrchestraCliEngine>();
        // §5.3 #10-6 (F) — [검수는 다른 엔진]: 직접 하기 검수자가 지휘자와 같은 엔진인데 다른 엔진이 준비돼 있으면 고치게 한다.
        if (plan.reviewAgentId && settings?.crossEngineReview === true) {
          const reviewEngine: OrchestraCliEngine = graphManager.getAgentConfig(plan.reviewAgentId)?.provider?.kind === 'codex-cli' ? 'codex' : 'claude';
          const other: OrchestraCliEngine = run.engine === 'claude' ? 'codex' : 'claude';
          if (reviewEngine === run.engine && orchestraReadyEngines(readiness).includes(other)) {
            respondOrchestraCheck(res, { ok: false, status: 400, error: 'review-engine-same', ids: [plan.reviewAgentId] });
            return;
          }
        }
        for (const id of new Set([...run.memberAgentIds, ...reusedAgentIds, ...(plan.entryAgentId ? [plan.entryAgentId] : []), ...(plan.reviewAgentId ? [plan.reviewAgentId] : [])])) {
          const cfg = graphManager.getAgentConfig(id);
          if (!orchestraMemberProviderAllowed(settings, cfg?.provider?.kind, run.engine)) {
            respondOrchestraCheck(res, { ok: false, status: 400, error: 'orchestra-member-engine', ids: [id] });
            return;
          }
          const memberEngine: OrchestraCliEngine = cfg?.provider?.kind === 'codex-cli' ? 'codex' : 'claude';
          let preparation = orchestraEnginePreparation(memberEngine, readiness);
          // 판정이 "모름"이면 막기 전에 엔진당 한 번만 다시 묻는다(부팅 직후 빈 캐시도 여기서 풀린다).
          if (preparation?.action === 'refresh' && !reprobed.has(memberEngine)) {
            reprobed.add(memberEngine);
            await reprobeOrchestraEngine(memberEngine);
            readiness = currentOrchestraReadiness();
            preparation = orchestraEnginePreparation(memberEngine, readiness);
          }
          if (preparation) {
            respondOrchestraCheck(res, { ok: false, status: 409, error: 'orchestra-engine-not-ready', ids: [id], preparation });
            return;
          }
        }
      }
      // 재탐침을 기다리는 사이 런이 움직였을 수 있다 — 지나간 런에 계획을 덧쓰지 않는다.
      const fresh = graphManager.findOrchestraRun(run.runId);
      if (!fresh || fresh.endedAt !== undefined) {
        res.status(409).json({ ok: false, error: 'orchestra-run-settled', phase: fresh?.phase ?? run.phase });
        return;
      }
      if (fresh.phase !== 'conducting') {
        respondReusedPlan(fresh);
        return;
      }
      const graphCheck = checkOrchestraPlanGraph(fresh, plan, reusedAgentIds, Object.values(graphManager.getTaskEdgesSnapshot()));
      if (!graphCheck.ok) {
        respondOrchestraCheck(res, graphCheck);
        return;
      }
      const dispatchEdge = plan.topology !== 'none' && plan.topology !== 'self' && plan.entryAgentId
        ? ensureOrchestraEntryEdge(graphManager, fresh, plan.entryAgentId) : undefined;
      // §5.3 #10-6 (F) — 직접 하기 검수: 검수자 → 지휘 에이전트 critique 엣지(있으면 재사용).
      if (plan.topology === 'self' && plan.reviewAgentId) ensureOrchestraReviewEdge(graphManager, plan.reviewAgentId, fresh.agentId);
      const plannedAt = Date.now();
      const saved = graphManager.updateOrchestraRun(fresh.runId, (r) => applyOrchestraPlan(r, plan, reusedAgentIds, plannedAt));
      if (saved && plan.topology !== 'none' && plan.topology !== 'self') ensureOrchestraMemberReturns(graphManager, saved.memberAgentIds);
      scheduleCheckpoint();
      broadcastSnapshot();
      logger.info(`[orchestra] run ${fresh.runId} plan: ${plan.intent}/${plan.topology}`);
      res.json({ ok: true, run: saved, ...(dispatchEdge ? { dispatchEdgeId: dispatchEdge.id } : {}) });
    } catch (err) {
      logger.error('POST /api/orchestra/runs/:runId/plan failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * §5.3 #10-6 (F) GET /api/orchestra/runs/:runId/rules?part=procedure|analysis — 나눠 싣기를 켠 지휘자가 편성을 고른 뒤 읽는 조각.
   * 지휘 턴과 **같은 함수**(`conductorRuleArgs` + `buildOrchestraConductorRuleParts`)로 지어 글자가 전문과 같다. loopback 허용(토큰 필수).
   */
  app.get('/api/orchestra/runs/:runId/rules', (req, res) => {
    try {
      const runId = typeof req.params['runId'] === 'string' ? req.params['runId'] : '';
      const run = runId ? graphManager.findOrchestraRun(runId) : undefined;
      if (!run) {
        res.status(404).json({ ok: false, error: 'orchestra-run-not-found' });
        return;
      }
      const part = req.query['part'];
      if (part !== 'procedure' && part !== 'analysis') {
        res.status(400).json({ ok: false, error: 'invalid-part' });
        return;
      }
      const source = req.get('x-vibisual-source-agent');
      if (source !== undefined && source !== run.agentId) {
        res.status(403).json({ ok: false, error: 'not-run-conductor' });
        return;
      }
      const agent = graphManager.getSnapshot().agents.find((a) => a.id === run.agentId);
      if (!agent) {
        res.status(404).json({ ok: false, error: 'conductor-not-found' });
        return;
      }
      // 실행 sub 는 지휘 명령이 든 것 — 절차 글의 헤더 기본값이 지휘 턴의 글과 같아진다.
      let subId = req.get('x-vibisual-source-subagent') ?? '';
      for (const queue of commandQueues.values()) {
        const conductorCmd = queue.find((c) => c.id === run.commandId);
        if (conductorCmd?.subAgentId) { subId = conductorCmd.subAgentId; break; }
      }
      const args = conductorRuleArgs(agent, run, subId, graphManager.getAgentConfig(agent.id) ?? DEFAULT_AGENT_CONFIG);
      if (!args) {
        res.status(409).json({ ok: false, error: 'conductor-engine-unsupported' });
        return;
      }
      res.json({ ok: true, part, text: orchestraRulePartText(buildOrchestraConductorRuleParts(args), part) });
    } catch (err) {
      logger.error('GET /api/orchestra/runs/:runId/rules failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * §5.3 #10-6 (G) POST /api/orchestra/runs/:runId/formation — 한 번에 등록. 서버가 자기 loopback 리스너로 ①~④ 를 차례로 부른다
   * (같은 검사·같은 권한 얼림). 부르는 쪽은 그 런의 지휘자뿐이다. 중간 실패는 이미 만든 것을 지우지 않고 단계 기록과 함께 돌려준다.
   */
  app.post('/api/orchestra/runs/:runId/formation', async (req, res) => {
    try {
      const runId = typeof req.params['runId'] === 'string' ? req.params['runId'] : '';
      const run = runId ? graphManager.findOrchestraRun(runId) : undefined;
      if (!run) {
        res.status(404).json({ ok: false, error: 'orchestra-run-not-found' });
        return;
      }
      if (run.phase !== 'conducting' || run.endedAt !== undefined) {
        res.status(409).json({ ok: false, error: 'orchestra-run-settled', phase: run.phase });
        return;
      }
      if (req.get('x-vibisual-source-agent') !== run.agentId) {
        res.status(403).json({ ok: false, error: 'not-run-conductor' });
        return;
      }
      if (hookListenerPort === null || hookListenerToken === null) {
        res.status(503).json({ ok: false, error: 'loopback-unavailable' });
        return;
      }
      const parsed = validateFormationBody(req.body);
      if (!parsed.ok) {
        res.status(400).json({ ok: false, error: parsed.error });
        return;
      }
      const agent = graphManager.getSnapshot().agents.find((a) => a.id === run.agentId);
      const base = `http://127.0.0.1:${hookListenerPort}`;
      const token = hookListenerToken;
      const subId = req.get('x-vibisual-source-subagent');
      const result = await runOrchestraFormation(parsed.value, {
        runId: run.runId,
        projectName: graphManager.getAgentProjectName(run.agentId),
        centerX: agent?.position?.x ?? 0,
        centerY: agent?.position?.y ?? 0,
        radius: AUTO_AGENT_LAYOUT_RADIUS,
        call: async (method, p, body) => {
          const r = await fetch(`${base}${p}`, {
            method,
            headers: {
              'x-vibisual-hook-token': token,
              'x-vibisual-source-agent': run.agentId,
              ...(subId ? { 'x-vibisual-source-subagent': subId } : {}),
              ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
            },
            ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
          });
          const text = await r.text();
          let json: unknown;
          try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
          return { status: r.status, json };
        },
      });
      logger.info(`[orchestra] run ${run.runId} formation: ${result.ok ? 'ok' : `failed (${result.error})`} steps=${result.steps.length}`);
      res.status(result.ok ? 200 : result.status).json(result);
    } catch (err) {
      logger.error('POST /api/orchestra/runs/:runId/formation failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * §5.3 #10-6 (H) POST /api/orchestra/export-skill — 멤버 지시문을 프로젝트 스킬로. 사용자 화면에서만(loopback 403).
   * body `{ projectPath, agentId }`. 같은 이름이 있으면 409(덮지 않는다).
   */
  app.post('/api/orchestra/export-skill', (req, res) => {
    try {
      if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) {
        res.status(403).json({ ok: false, error: 'orchestra-settings-user-only' });
        return;
      }
      const body = (req.body ?? {}) as { projectPath?: unknown; agentId?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const agentId = typeof body.agentId === 'string' ? body.agentId : '';
      const root = projectPath ? graphManager.resolveAutoGoalRoot(projectPath) : null;
      if (!root || !agentId) {
        res.status(400).json({ ok: false, error: 'projectPath-and-agentId-required' });
        return;
      }
      if (!samePath(graphManager.getOrchestraRootForAgent(agentId) ?? '', root)) {
        res.status(404).json({ ok: false, error: 'agent-not-in-project' });
        return;
      }
      const agent = graphManager.findSnapshotAgent(agentId);
      const cfg = graphManager.getAgentConfig(agentId);
      const result = exportMemberSkill({
        projectCwd: root,
        provider: cfg?.provider?.kind === 'codex-cli' ? 'codex' : 'claude',
        label: agent?.label ?? agentId,
        rules: cfg?.rules,
        platform: HOST_PLATFORM,
        home: os.homedir(),
      });
      if (!result.ok) {
        res.status(result.status).json({ ok: false, error: result.error });
        return;
      }
      logger.info(`[orchestra] member ${agentId} exported as skill ${result.name}`);
      res.json({ ok: true, name: result.name, path: result.path });
    } catch (err) {
      logger.error('POST /api/orchestra/export-skill failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });
}
