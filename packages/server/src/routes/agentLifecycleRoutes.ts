/** 에이전트 만들기 · 휴지통 · 자동 에이전트 · 파이프라인(§5.3). */
import type { Express } from 'express';
import type { PipelineType, VerificationVerdict, VerificationKind, VerificationAttempt } from '@vibisual/shared';
import { CMD_CLI_KINDS } from '@vibisual/shared';
import type { CmdCliKind } from '@vibisual/shared';
import { normalizeAgentProvider } from '@vibisual/shared';
import { AutoAgentRuntime } from '../services/autoAgentRuntime.js';
import { CUSTOM_AGENT_MAX_PER_PROJECT } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { normalizeOrchestraSettings, orchestraMemberBirthConfig, withOrchestraScope } from '@vibisual/shared';
import { addOrchestraMember, checkOrchestraMemberCreate } from '../services/orchestraRuntime.js';
import type { AgentProvider } from '@vibisual/shared';
import { samePath } from '../services/pathKey.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface AgentLifecycleRoutesDeps extends Pick<RouteContext, 'respondNoProjectFolder' | 'currentOrchestraReadiness' | 'respondOrchestraCheck' | 'broadcastSnapshot' | 'saveCheckpoint'> {
  readonly autoAgentRuntime: AutoAgentRuntime;
  readonly parseCritiqueVerdict: (text: string) => {
    verdict: VerificationVerdict;
    reason?: string;
    attempts: Array<Omit<VerificationAttempt, 'id' | 'ok'>>;
  };
}

export function registerAgentLifecycleRoutes(app: Express, {
  respondNoProjectFolder, currentOrchestraReadiness, respondOrchestraCheck, broadcastSnapshot, saveCheckpoint,
  autoAgentRuntime, parseCritiqueVerdict,
}: AgentLifecycleRoutesDeps): void {
  /** §4 — 캔버스에서 커스텀 에이전트 생성. `executionMode:'interactive-terminal'` 이면 CMD(인터랙티브 터미널) 에이전트로 굽는다. */
  app.post('/api/create-custom-agent', (req, res) => {
    try {
      const { label, x, y, project, executionMode, provider: providerRaw, cliKind: cliKindRaw, orchestraRunId: orchestraRunIdRaw } = req.body as {
        label?: string; x?: number; y?: number; project?: string;
        // §5.3 #10-4 — 오케스트라 지휘자가 만드는 멤버면 그 런 id. 화면은 보내지 않는다.
        orchestraRunId?: unknown;
        executionMode?: 'headless' | 'interactive-terminal';
        // §5.19 (B) — All Model 버블. **모델 없이도 온다** — 우클릭으로 고른 순간 버블이 먼저 생기고
        //   모델은 그 버블을 눌렀을 때 매인다(진입 순서 역전). 그래서 modelId 가 비었다고 버리면 안 된다.
        provider?: unknown;
        // §5.25 (B-1) — CMD 터미널이 채울 CLI(Codex 칸의 "Codex CMD" = `codex`). 표에 있는 값만 받는다.
        cliKind?: unknown;
      };
      const position = typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
      const provider: AgentProvider | undefined = normalizeAgentProvider(providerRaw);
      const cliKind = CMD_CLI_KINDS.some((k) => k.value === cliKindRaw) ? (cliKindRaw as CmdCliKind) : undefined;
      const options =
        executionMode === 'interactive-terminal'
          ? { executionMode, ...(provider ? { provider } : {}), ...(cliKind ? { cliKind } : {}) }
          : provider
            ? { provider }
            : undefined;
      if (!graphManager.hasOpenProject()) return respondNoProjectFolder(res, 'create-custom-agent');
      /*
       * §5.3 #10 — 정원. loopback 토큰만으로 닿는 경로라 제한이 없으면 "새 에이전트 둘을 만들어라" 한 줄로 자기증식한다.
       * 프로젝트별로 커스텀만 센다 — 훅으로 붙은 외부 세션은 사용자 에디터가 띄운 것이라 막을 자리가 아니다.
       */
      const liveCustom = graphManager.getSnapshot().agents
        .filter((a) => a.customCreated && graphManager.getAgentProjectName(a.id) === (project ?? graphManager.getPrimaryProjectName()))
        .length;
      if (liveCustom >= CUSTOM_AGENT_MAX_PER_PROJECT) {
        logger.warn(`create-custom-agent refused — project already has ${liveCustom} custom agents (max ${CUSTOM_AGENT_MAX_PER_PROJECT})`);
        res.status(429).json({
          ok: false,
          error: 'custom-agent-limit',
          limit: CUSTOM_AGENT_MAX_PER_PROJECT,
          current: liveCustom,
          hint: 'Delete unused agent bubbles first, or raise the limit in the source constant.',
        });
        return;
      }
      // §5.3 #10-4 — 지휘자가 만드는 멤버. 런이 아직 지휘 중이고, 같은 프로젝트이고, 멤버 엔진 설정에 맞고,
      //   이 런이 새로 만든 수가 상한 안일 때만 만든다(재사용은 자리를 깎지 않는다). **만들기 전에** 잰다.
      const orchestraRunId = typeof orchestraRunIdRaw === 'string' ? orchestraRunIdRaw.trim() : '';
      const orchestraRun = orchestraRunId ? graphManager.findOrchestraRun(orchestraRunId) : undefined;
      if (orchestraRunId) {
        const targetRoot = graphManager.getCustomAgentTargetRoot(project ?? null);
        const check = checkOrchestraMemberCreate(
          orchestraRun,
          orchestraRun ? graphManager.getOrchestraSettings(orchestraRun.projectPath) : undefined,
          {
            sameProject: !!orchestraRun && !!targetRoot && samePath(targetRoot, orchestraRun.projectPath),
            providerKind: provider?.kind,
            readiness: currentOrchestraReadiness(),
          },
        );
        if (!check.ok) {
          respondOrchestraCheck(res, check);
          return;
        }
      }
      const agent = graphManager.createCustomAgent(label ?? '', position, project ?? null, options);
      if (!agent) return respondNoProjectFolder(res, 'create-custom-agent');
      if (orchestraRun) {
        const memberId = agent.id;
        graphManager.updateOrchestraRun(orchestraRun.runId, (r) => addOrchestraMember(r, memberId, true));
        // 재귀 방지 — 멤버는 에이전트 칸에 **명시적 끔**을 적는다. 프로젝트 스위치를 켜 둬도 멤버는 지휘하지 않는다.
        const currentOrchestra = graphManager.getOrchestraSettings(orchestraRun.projectPath) ?? {};
        graphManager.setOrchestraSettings(
          orchestraRun.projectPath,
          normalizeOrchestraSettings(withOrchestraScope(currentOrchestra, 'agent', memberId, false)),
        );
        logger.info(`[orchestra] member ${memberId} created for run ${orchestraRun.runId}`);
        /*
         * §5.3 #10-4 — 멤버가 태어날 때 사용자 스위치의 `isolation`·`tools` 를 서버가 심는다 — `tools` 는 loopback 유입에서 얼려 있고(§5.3 #12-1)
         * 멤버는 빈 오버라이드로 태어나 "첫 구성 통과"도 안 열린다. 권한 상승이 아니다(출처가 사용자 스위치, `tools` 는 좁히기만). `'all'` 은 기본값이라 박지 않는다.
         */
        const birth = orchestraMemberBirthConfig(currentOrchestra);
        if (birth) {
          // 3층을 지킨다 — 완성본을 읽어 두 칸만 얹어 되보내면 `setAgentConfig` 가 갈라진 칸만 남긴다.
          const resolved = graphManager.getAgentConfig(memberId);
          if (resolved) graphManager.setAgentConfig(memberId, { ...resolved, ...birth });
          logger.info(`[orchestra] member ${memberId} born with isolation=${birth.isolation ?? 'none'} tools=${birth.tools ? birth.tools.length : 'inherit'}`);
        }
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, agent });
    } catch (err) {
      logger.error('POST /api/create-custom-agent failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.10 — 구 "지난 커스텀 에이전트 복구"(/api/custom-agents/recoverable·restore)는 휴지통이 후신이 되어 제거됨.

  // ─── §5.10 Project Brain — 커스텀 에이전트 휴지통 REST ───

  /** POST /api/trash/restore — 휴지통에서 커스텀 에이전트 복구(identity·설정·개별 기억 보존).
   *  `sessionId` 는 세션 키(`custom-…`)·버블 id(`agent-…`) 둘 다 받는다(클라는 버블 id 만 안다). */
  app.post('/api/trash/restore', (req, res) => {
    try {
      const { sessionId } = req.body as { sessionId?: string };
      if (typeof sessionId !== 'string' || !sessionId) {
        return res.status(400).json({ error: 'sessionId required' });
      }
      const ok = graphManager.restoreTrashedAgent(sessionId);
      if (!ok) return res.status(404).json({ error: 'trashed agent not found' });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/trash/restore failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** DELETE /api/trash/agent/:sessionId — 휴지통 에이전트 영구 삭제(identity 제거 + 묘비 + 개별 기억 파일 삭제).
   *  `:sessionId` 는 세션 키·버블 id 둘 다 허용(복구와 동일). */
  app.delete('/api/trash/agent/:sessionId', (req, res) => {
    try {
      const { sessionId } = req.params;
      if (!sessionId) return res.status(400).json({ error: 'sessionId required' });
      const ok = graphManager.permanentlyDeleteTrashedAgent(sessionId);
      if (!ok) return res.status(404).json({ error: 'trashed agent not found' });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/trash/agent failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.10 — 휴지통 일괄 영구 삭제([모두 삭제] · 다중 선택). `sessionIds` 는 세션 키·버블 id 혼재 허용.
   * 모아 지우고 한 번만 알린다 — 개별 DELETE N 번이면 버블이 나눠 사라진다(§5.7 `/api/bubbles/delete` 와 같다). 확인 팝업은 클라 몫.
   */
  app.post('/api/trash/purge', (req, res) => {
    try {
      const { sessionIds } = req.body as { sessionIds?: string[] };
      if (!Array.isArray(sessionIds) || sessionIds.length === 0) {
        return res.status(400).json({ error: 'sessionIds array required' });
      }
      const purged: string[] = [];
      const missing: string[] = [];
      for (const sessionId of sessionIds) {
        if (typeof sessionId !== 'string' || !sessionId) continue;
        // 하나가 이미 사라졌어도(경합) 나머지는 계속 지운다 — 부분 성공이 전부 실패보다 낫다.
        if (graphManager.permanentlyDeleteTrashedAgent(sessionId)) purged.push(sessionId);
        else missing.push(sessionId);
      }
      logger.info(`POST /api/trash/purge — purged ${purged.length}, missing ${missing.length}`);
      if (purged.length > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, purged, missing });
    } catch (err) {
      logger.error('POST /api/trash/purge failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /* §5.10 — 기억 카드 REST 는 두지 않는다(부르는 화면이 없으면 열린 문일 뿐). 절차 굳히기는 `/api/auto-goal/*` 가 맡는다. */

  /** §5.3 #10-2 — Auto Agent 메타 버블 생성(캔버스 우클릭 메뉴) */
  app.post('/api/create-auto-agent', (req, res) => {
    try {
      const { label, x, y, project } = req.body as { label?: string; x?: number; y?: number; project?: string };
      const position = typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
      if (!graphManager.hasOpenProject()) return respondNoProjectFolder(res, 'create-auto-agent');
      const agent = graphManager.createAutoAgent(label ?? '', position, project ?? null);
      if (!agent) return respondNoProjectFolder(res, 'create-auto-agent');
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, agent });
    } catch (err) {
      logger.error('POST /api/create-auto-agent failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §5.3 #10-2 — Auto Agent 에게 사용자 메시지 전달 → 자동 spawn + dispatch */
  app.post('/api/auto-agent/:sessionId/message', (req, res) => {
    try {
      const { sessionId } = req.params;
      const { text } = req.body as { text?: string };
      if (typeof text !== 'string' || !text.trim()) {
        return res.status(400).json({ error: 'text required' });
      }
      const summary = autoAgentRuntime.processRequest(sessionId, text.trim());
      res.json({ ok: true, summary });
    } catch (err) {
      logger.error('POST /api/auto-agent/:sessionId/message failed', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  /** §5.3 #10-2 — Auto Agent "질문하기" 토글 */
  app.post('/api/auto-agent/:sessionId/toggle-questions', (req, res) => {
    try {
      const { sessionId } = req.params;
      const { enabled } = req.body as { enabled?: boolean };
      if (typeof enabled !== 'boolean') {
        return res.status(400).json({ error: 'enabled must be boolean' });
      }
      const summary = autoAgentRuntime.toggleQuestions(sessionId, enabled);
      if (!summary) return res.status(404).json({ error: 'auto-agent not found' });
      res.json({ ok: true, summary });
    } catch (err) {
      logger.error('POST /api/auto-agent/:sessionId/toggle-questions failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §5.3 #10-2 — Auto Agent 명확화 질문에 사용자 답을 보내고 spawn 재개 */
  app.post('/api/auto-agent/:sessionId/answer-questions', (req, res) => {
    try {
      const { sessionId } = req.params;
      const { answers } = req.body as { answers?: { questionIndex: number; selectedLabels: string[]; note?: string }[] };
      if (!Array.isArray(answers)) {
        return res.status(400).json({ error: 'answers must be array' });
      }
      const summary = autoAgentRuntime.resumeWithAnswers(sessionId, answers);
      res.json({ ok: true, summary });
    } catch (err) {
      logger.error('POST /api/auto-agent/:sessionId/answer-questions failed', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  // §5.3 #10-3 — 검증 런

  /** 검증 증거 1건(실제로 돌린 명령 + 종료 코드). `ok` 는 본문에서 받지 않고 서버가 `exitCode === 0` 으로 계산한다 — 주장과 실제 통과를 가르는 자리. */
  app.post('/api/auto-agent/:sessionId/verification', (req, res) => {
    try {
      const { sessionId } = req.params;
      const body = (req.body ?? {}) as {
        runId?: string; kind?: VerificationKind; command?: string;
        exitCode?: number; revision?: string; durationMs?: number; detail?: string;
      };
      const command = typeof body.command === 'string' ? body.command.trim() : '';
      if (!command) return res.status(400).json({ error: 'command required' });
      if (typeof body.exitCode !== 'number' || !Number.isFinite(body.exitCode)) {
        return res.status(400).json({ error: 'exitCode (number) required — evidence without a result is not evidence' });
      }
      const run = body.runId
        ? graphManager.getAutoAgentRun(body.runId)
        : graphManager.getActiveAutoAgentRun(sessionId);
      if (!run) return res.status(404).json({ error: 'no active run' });
      const kinds: VerificationKind[] = ['build', 'typecheck', 'test', 'run', 'custom'];
      const kind = body.kind && kinds.includes(body.kind) ? body.kind : 'custom';
      const updated = graphManager.appendVerificationAttempt(run.runId, {
        kind,
        command: command.slice(0, 400),
        exitCode: Math.trunc(body.exitCode),
        ...(typeof body.revision === 'string' ? { revision: body.revision.slice(0, 80) } : {}),
        startedAt: Date.now(),
        ...(typeof body.durationMs === 'number' ? { durationMs: body.durationMs } : {}),
        ...(typeof body.detail === 'string' ? { detail: body.detail.slice(0, 2000) } : {}),
      });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, run: updated });
    } catch (err) {
      logger.error('POST /api/auto-agent/:sessionId/verification failed', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  /**
   * 게이트 자가진단 — 막는지는 차단으로만 증명되므로 일부러 실패하는 가짜 런 2건을 돌린다(`selfTest` 배지):
   * ① `exitCode=1` 증거만 있는 런에 `verified` 요청 → `escalated(no-evidence)` ② `REJECT`·`PASS` 섞인 판정 → `held`(승인이면 실패).
   */
  app.post('/api/auto-agent/:sessionId/self-test', (req, res) => {
    try {
      const { sessionId } = req.params;
      const checks: { id: string; expected: string; actual: string; pass: boolean }[] = [];

      // ① 실패 증거로는 verified 가 될 수 없다.
      const failing = graphManager.createAutoAgentRun({
        autoAgentId: sessionId,
        userRequest: '[self-test] exitCode=1 evidence must not verify',
        selfTest: true,
      });
      if (failing) {
        graphManager.appendVerificationAttempt(failing.runId, {
          kind: 'test', command: 'self-test: exit 1', exitCode: 1, startedAt: Date.now(),
          detail: 'deliberate failure injected by gate self-test',
        });
        const closed = graphManager.closeAutoAgentRun(failing.runId, 'verified');
        checks.push({
          id: 'failing-evidence-blocks-verified',
          expected: 'escalated',
          actual: closed?.status ?? 'missing',
          pass: closed?.status === 'escalated',
        });
      }

      // ② 판정이 애매하면 승인으로 흐르지 않는다.
      const ambiguous = parseCritiqueVerdict('The build looks fine and tests PASS, but I must REJECT the naming.');
      checks.push({
        id: 'ambiguous-verdict-is-held',
        expected: 'held-or-reject',
        actual: ambiguous.verdict,
        pass: ambiguous.verdict !== 'approve',
      });

      // ③ 증거 없는 approve 도 승인이 아니다.
      const bareApprove = parseCritiqueVerdict('```json\n{"verdict":"approve","reason":"looks good"}\n```');
      checks.push({
        id: 'approve-without-evidence-is-held',
        expected: 'held',
        actual: bareApprove.verdict,
        pass: bareApprove.verdict === 'held',
      });

      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, allPassed: checks.every((c) => c.pass), checks });
    } catch (err) {
      logger.error('POST /api/auto-agent/:sessionId/self-test failed', err);
      res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    }
  });

  /** POST /api/create-pipeline — 캔버스에서 파이프라인 에이전트 생성 (부모 + 자식 4개) */
  app.post('/api/create-pipeline', (req, res) => {
    try {
      const { type, label, x, y, project } = req.body as {
        type?: string; label?: string; x?: number; y?: number; project?: string;
      };
      const validTypes = ['pipeline-subagent', 'pipeline-teams', 'pipeline-hybrid', 'pipeline-single-writer'];
      if (!type || !validTypes.includes(type)) {
        res.status(400).json({ error: `Invalid pipeline type: ${type}` });
        return;
      }
      const position = typeof x === 'number' && typeof y === 'number' ? { x, y } : undefined;
      if (!graphManager.hasOpenProject()) return respondNoProjectFolder(res, 'create-pipeline');
      const pipeline = graphManager.createPipeline(type as PipelineType, label ?? '', position, project ?? null);
      if (!pipeline) return respondNoProjectFolder(res, 'create-pipeline');
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, pipeline });
    } catch (err) {
      logger.error('POST /api/create-pipeline failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
