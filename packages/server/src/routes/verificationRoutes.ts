/** 검증 실행 · 증거 · 시연 · 절차 저장. */
import type { Express } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import type { QueuedCommand } from '@vibisual/shared';
import { buildVerifyReworkPrompt } from '../services/verificationPrompt.js';
import type { VerifyRecipeInfo } from '../services/verificationPrompt.js';
import { createVerificationFrameUpload } from '../services/verificationFrameUpload.js';
import { verificationScopeError } from '../services/verificationScope.js';
import { VerificationAutomationService, verificationToolHandler } from '../services/verificationAutomation.js';
import { getVerificationAutomationAdapter } from '../services/verificationAutomationAdapter.js';
import { parseVerificationTarget, parseVerificationAction, parseVerificationCheck, type VerificationTarget } from '@vibisual/shared';
import {
  READ_ONLY_HOOK_AGENT_ERROR,
  VERIFICATION_DEMO_FRAMES_MAX,
  VERIFICATION_DEMO_LABEL_MAX,
  VERIFICATION_DEMO_EXPECTED_MAX,
  VERIFICATION_DEMO_STEPS_MAX,
  VERIFICATION_DEMO_STEP_TEXT_MAX,
} from '@vibisual/shared';
import type { VerificationRun, VerificationDemo, VerificationDemoStep } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import type { PlayRecipe } from '@vibisual/shared';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import { hookListenerToken } from '../services/hookListenerState.js';
import type { RouteContext } from './routeContext.js';

interface VerificationRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'isReadOnlyHookAgentId' | 'commandQueues' | 'processNextCommand'> {
  readonly verificationAutomation: VerificationAutomationService;
  readonly removeDemoFrames: (demo: VerificationDemo) => void;
  readonly resolveVerifyRecipe: (agentId: string, projectName: string) => VerifyRecipeInfo;
  readonly startVerificationRun: (agentId: string, subAgentId: string, focus?: string, demoId?: string, selectedTarget?: VerificationTarget, expected?: string) => Promise<{ ok: true; run: VerificationRun } | { ok: false; error: string }>;
  readonly demoFramesDir: (agentId: string, demoId: string) => string | null;
  readonly playProjectPath: (projectName: string) => string | null;
  readonly playRecipeWithinProject: (recipe: PlayRecipe, projectPath: string) => boolean;
}

export function registerVerificationRoutes(app: Express, {
  verificationAutomation, removeDemoFrames, broadcastSnapshot, saveCheckpoint, resolveVerifyRecipe, isReadOnlyHookAgentId,
  startVerificationRun, commandQueues, processNextCommand, demoFramesDir, playProjectPath, playRecipeWithinProject,
}: VerificationRoutesDeps): void {
  /**
   * POST /api/play-recipe — 에이전트가 알아낸 실행법 등록(loopback + 토큰). `/api/agent-iframe` 과 같은 인프라(새 통신 레이어 ❌).
   * 등록만 되고 기동은 안 된다 — start 는 화이트리스트 밖이라 렌더러(사용자)만 부른다.
   */
  // ─── §5.5 #17-35 — 검증(Verify) REST ───

  app.post('/api/verification-target/probe', async (req, res) => {
    const target = parseVerificationTarget((req.body as Record<string, unknown> | undefined)?.target);
    if (!target) { res.status(400).json({ available: false, reason: 'invalid-verification-target', actions: [], checks: [] }); return; }
    const adapter = getVerificationAutomationAdapter();
    if (!adapter) { res.json({ available: false, reason: 'verification-tools-unavailable', actions: [], checks: [] }); return; }
    try { res.json(await adapter.probe(target)); }
    catch (error) { res.json({ available: false, reason: error instanceof Error ? error.message : String(error), actions: [], checks: [] }); }
  });

  app.post('/api/verification-tools/:operation', verificationToolHandler(verificationAutomation,
    () => hookListenerToken, (agentId, subAgentId) => subAgentManager.getSub(subAgentId)?.parentAgentId === agentId));

  app.get('/api/verification-runs/:id/evidence/:evidenceId.png', (req, res) => {
    const run = graphManager.findVerificationRun(req.params.id);
    const file = run ? verificationAutomation.evidencePath(run, req.params.evidenceId) : undefined;
    if (!file || !fs.existsSync(file)) { res.status(404).json({ error: 'verification-evidence-missing' }); return; }
    res.type('image/png').sendFile(file);
  });

  app.post('/api/verification-runs/:id/save-procedure', (req, res) => {
    const run = graphManager.findVerificationRun(req.params.id);
    if (!run) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    const scopeError = verificationScopeError({ agentId: run.agentId, subAgentId: run.subAgentId, sub: subAgentManager.getSub(run.subAgentId) });
    if (scopeError) { res.status(409).json({ ok: false, error: scopeError }); return; }
    try {
      const demo = verificationAutomation.saveProcedure(run, typeof req.body?.label === 'string' ? req.body.label : undefined);
      const evicted = graphManager.addVerificationDemo(demo);
      if (evicted === null) { removeDemoFrames(demo); throw new Error('project-not-found'); }
      for (const removed of evicted) removeDemoFrames(removed);
      broadcastSnapshot(); saveCheckpoint();
      res.json({ ok: true, demo });
    } catch (error) { res.status(409).json({ ok: false, error: error instanceof Error ? error.message : String(error) }); }
  });

  /** GET /api/verification-recipe/:agentId — 지금 보내면 무엇이 실릴지 미리 알려 준다. 판정은 서버가 한다(§3.1) — 클라가 플레이 버블을 뒤져 스스로 만들면 실제로 나가는 것과 어긋난다(#17-35 ⑦). */
  app.get('/api/verification-recipe/:agentId', (req, res) => {
    const agentId = req.params.agentId;
    const projectName = graphManager.getAgentProjectName(agentId) ?? '';
    const recipe = resolveVerifyRecipe(agentId, projectName);
    res.json({ ok: true, source: recipe.source, ...(recipe.label ? { label: recipe.label } : {}) });
  });

  /** POST /api/verification-runs — 검증 시작(그 탭 큐에 `/verify` 한 건). */
  app.post('/api/verification-runs', async (req, res) => {
    const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; focus?: unknown; demoId?: unknown; target?: unknown; expected?: unknown };
    const agentId = typeof body.agentId === 'string' ? body.agentId : '';
    const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId : '';
    if (!agentId || !subAgentId) {
      res.status(400).json({ ok: false, error: 'agentId and subAgentId required' });
      return;
    }
    // #17-29 — 훅 버블은 전면 읽기 전용이라 명령을 보내지 않는다.
    if (isReadOnlyHookAgentId(agentId)) {
      res.status(400).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const focus = typeof body.focus === 'string' ? body.focus : undefined;
    const demoId = typeof body.demoId === 'string' && body.demoId ? body.demoId : undefined;
    const target = parseVerificationTarget(body.target);
    if (body.target !== undefined && !target) { res.status(400).json({ ok: false, error: 'invalid-verification-target' }); return; }
    const result = await startVerificationRun(agentId, subAgentId, focus, demoId, target, typeof body.expected === 'string' ? body.expected : undefined);
    if (!result.ok) {
      res.status(409).json({ ok: false, error: result.error });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, run: result.run });
  });


  /** POST /api/verification-runs/:id/stop — 도는 검증을 목록에서 닫는다(그 턴 자체 중지는 기존 [중지]). */
  app.post('/api/verification-runs/:id/stop', (req, res) => {
    const run = graphManager.findVerificationRun(req.params.id);
    if (!run) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    const finishedAt = Date.now();
    verificationAutomation.close(run.id);
    const next = graphManager.updateVerificationRun(run.id, {
      status: 'stopped',
      verdict: 'unknown',
      pendingCommandId: undefined,
      finishedAt,
      durationMs: Math.max(0, finishedAt - run.startedAt),
    });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, run: next });
  });

  /** POST /api/verification-runs/:id/rework — 실패·보류 사유를 그대로 그 탭의 다음 프롬프트로. */
  app.post('/api/verification-runs/:id/rework', (req, res) => {
    const run = graphManager.findVerificationRun(req.params.id);
    if (!run) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    if (run.verdict !== 'fail' && run.verdict !== 'held') {
      res.status(409).json({ ok: false, error: 'nothing-to-rework' });
      return;
    }
    if (isReadOnlyHookAgentId(run.agentId)) {
      res.status(400).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const scopeError = verificationScopeError({
      agentId: run.agentId, subAgentId: run.subAgentId, sub: subAgentManager.getSub(run.subAgentId),
    });
    if (scopeError) { res.status(409).json({ ok: false, error: scopeError }); return; }
    const sessionId = graphManager.findSessionByAgentId(run.agentId);
    if (!sessionId) { res.status(409).json({ ok: false, error: 'session-not-found' }); return; }

    // 새 통신 레이어 ❌ — 사용자가 입력창에 친 것과 똑같은 명령 한 건이다.
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-verify-rework`,
      text: buildVerifyReworkPrompt({
        verdict: run.verdict,
        ...(run.focus ? { focus: run.focus } : {}),
        ...(run.reason ? { reason: run.reason } : {}),
        attempts: run.attempts, target: run.target, expected: run.expected, toolEvents: run.toolEvents,
      }),
      timestamp: Date.now(),
      subAgentId: run.subAgentId,
      status: 'queued',
      attachments: (run.evidence ?? []).slice(-VERIFICATION_DEMO_FRAMES_MAX).map((item) => verificationAutomation.evidencePath(run, item.id)).filter((file): file is string => !!file && fs.existsSync(file)),
    };
    queue.push(cmd);
    processNextCommand(sessionId);
    broadcastSnapshot();
    res.json({ ok: true, commandId: cmd.id });
  });

  /** DELETE /api/verification-runs/:id — 목록에서 한 줄 지운다(사람이 지운다, 서버가 스스로 ❌). */
  app.delete('/api/verification-runs/:id', (req, res) => {
    const removedRun = graphManager.findVerificationRun(req.params.id);
    if (removedRun) verificationAutomation.remove(removedRun);
    if (!graphManager.deleteVerificationRun(req.params.id)) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  // §5.5 #17-35 ⑨ — 시연(재현 절차) REST. 레코드 먼저, 그림 나중 — 그림 수는 클라가 뽑아 봐야 알고, 올라오는 동안 진행을 보여야 한다.
  // 중간에 끊긴 시연은 목록에 그대로 보이고 지울 수 있다(조용히 사라지는 것보다 낫다).

  /** 시연에서 사람이 적은 단계 배열을 안전한 모양으로. 잘못된 항목은 조용히 버린다. */
  function sanitizeDemoSteps(raw: unknown): VerificationDemoStep[] {
    if (!Array.isArray(raw)) return [];
    const out: VerificationDemoStep[] = [];
    for (const item of raw) {
      if (!item || typeof item !== 'object') continue;
      const o = item as Record<string, unknown>;
      const text = typeof o.text === 'string' ? o.text.trim().slice(0, VERIFICATION_DEMO_STEP_TEXT_MAX) : '';
      if (!text) continue;
      const atMs = typeof o.atMs === 'number' && Number.isFinite(o.atMs) && o.atMs > 0 ? Math.round(o.atMs) : 0;
      const action = parseVerificationAction(o.action);
      const check = parseVerificationCheck(o.check);
      out.push({ atMs, text, ...(action ? { action } : {}), ...(check ? { check } : {}) });
      if (out.length >= VERIFICATION_DEMO_STEPS_MAX) break;
    }
    return out;
  }

  /** POST /api/verification-demos — 시연 레코드 생성(그림은 아직 없다). */
  app.post('/api/verification-demos', (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const agentId = typeof body.agentId === 'string' ? body.agentId : '';
    const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId : '';
    if (!agentId || !subAgentId) {
      res.status(400).json({ ok: false, error: 'agentId and subAgentId required' });
      return;
    }
    // #17-29 — 훅 버블은 전면 읽기 전용. 시연은 그 버블에 명령을 실어 보내기 위한 재료다.
    if (isReadOnlyHookAgentId(agentId)) {
      res.status(400).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const scopeError = verificationScopeError({ agentId, subAgentId, sub: subAgentManager.getSub(subAgentId) });
    if (scopeError) { res.status(409).json({ ok: false, error: scopeError }); return; }
    if (!graphManager.getProjectPathForAgent(agentId)) {
      res.status(409).json({ ok: false, error: 'project-not-found' });
      return;
    }
    const sourceName = typeof body.sourceName === 'string' ? body.sourceName.slice(0, VERIFICATION_DEMO_LABEL_MAX) : '';
    const label = (typeof body.label === 'string' && body.label.trim()
      ? body.label.trim()
      : sourceName || 'demo').slice(0, VERIFICATION_DEMO_LABEL_MAX);
    const expected = typeof body.expected === 'string' && body.expected.trim()
      ? body.expected.trim().slice(0, VERIFICATION_DEMO_EXPECTED_MAX)
      : undefined;
    const durationMs = typeof body.durationMs === 'number' && body.durationMs > 0 ? Math.round(body.durationMs) : 0;

    const demo: VerificationDemo = {
      id: `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      agentId,
      subAgentId,
      projectName: graphManager.getAgentProjectName(agentId) ?? '',
      label,
      sourceName,
      target: parseVerificationTarget(body.target),
      steps: sanitizeDemoSteps(body.steps),
      ...(expected ? { expected } : {}),
      frames: [],
      durationMs,
      recordedAt: Date.now(),
    };

    const evicted = graphManager.addVerificationDemo(demo);
    if (evicted === null) {
      res.status(409).json({ ok: false, error: 'project-not-found' });
      return;
    }
    // 상한에 밀려난 시연의 그림은 여기서 회수한다 — 레코드만 지우면 폴더가 영원히 남는다(§9).
    for (const gone of evicted) removeDemoFrames(gone);

    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, demo });
  });

  /** POST /api/verification-demos/:demoId/frames — 프레임 한 장 추가. 동시 업로드도 원본을 보존한다. */
  app.post('/api/verification-demos/:demoId/frames', createVerificationFrameUpload({
    findDemo: (demoId) => graphManager.findVerificationDemo(demoId),
    updateDemo: (demoId, patch) => graphManager.updateVerificationDemo(demoId, patch),
    framesDir: demoFramesDir,
    onSaved: () => {
      broadcastSnapshot();
      saveCheckpoint();
    },
  }));

  /** PATCH /api/verification-demos/:demoId — 이름·단계·기대 결과 고치기(그림은 그대로). */
  app.patch('/api/verification-demos/:demoId', (req, res) => {
    const demo = graphManager.findVerificationDemo(req.params.demoId);
    if (!demo) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const patch: Partial<VerificationDemo> = {};
    if (body.target !== undefined) {
      const target = parseVerificationTarget(body.target);
      if (!target) { res.status(400).json({ ok: false, error: 'invalid-verification-target' }); return; }
      patch.target = target;
    }
    if (typeof body.label === 'string' && body.label.trim()) {
      patch.label = body.label.trim().slice(0, VERIFICATION_DEMO_LABEL_MAX);
    }
    if (typeof body.expected === 'string') {
      const v = body.expected.trim().slice(0, VERIFICATION_DEMO_EXPECTED_MAX);
      patch.expected = v ? v : undefined;
    }
    if (Array.isArray(body.steps)) patch.steps = sanitizeDemoSteps(body.steps);
    const next = graphManager.updateVerificationDemo(demo.id, patch);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, demo: next });
  });

  /** DELETE /api/verification-demos/:demoId — 레코드와 그림을 함께 지운다. */
  app.delete('/api/verification-demos/:demoId', (req, res) => {
    const gone = graphManager.deleteVerificationDemo(req.params.demoId);
    if (!gone) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    removeDemoFrames(gone);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /**
   * GET /api/verification-demos/:demoId/frame?rel=<demoId/0.png> — 저장된 프레임 서빙(재기동 뒤 렌더러에 blob 이 없을 때 목록 썸네일이 이 길로 온다).
   * 그 시연 폴더 안 파일만(트래버설 차단, 첨부 서빙과 같은 규약).
   */
  app.get('/api/verification-demos/:demoId/frame', (req, res) => {
    const demo = graphManager.findVerificationDemo(req.params.demoId);
    if (!demo) { res.status(404).json({ error: 'not found' }); return; }
    const rel = typeof req.query.rel === 'string' ? req.query.rel : '';
    if (!rel || !demo.frames.some((f) => f.rel === rel)) { res.status(404).json({ error: 'frame not found' }); return; }
    const dir = demoFramesDir(demo.agentId, demo.id);
    if (!dir) { res.status(404).json({ error: 'project not found' }); return; }
    const resolved = path.resolve(path.join(dir, path.basename(rel)));
    if (!resolved.startsWith(path.resolve(dir) + path.sep)) { res.status(403).json({ error: 'path outside demo dir' }); return; }
    if (!fs.existsSync(resolved)) { res.status(404).json({ error: 'file missing' }); return; }
    res.type('image/png');
    fs.createReadStream(resolved).pipe(res);
  });

  app.post('/api/play-recipe', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        bubbleId?: unknown;
        kind?: unknown;
        command?: unknown;
        cwd?: unknown;
        root?: unknown;
        port?: unknown;
        openPath?: unknown;
        label?: unknown;
      };
      if (typeof body.bubbleId !== 'string' || !body.bubbleId) {
        res.status(400).json({ ok: false, error: 'bubbleId required' });
        return;
      }
      const bubble = graphManager.getPlayBubble(body.bubbleId);
      if (!bubble) {
        res.status(404).json({ ok: false, error: 'play bubble not found' });
        return;
      }
      const kind = body.kind === 'static' ? 'static' : 'command';
      if (kind === 'command' && (typeof body.command !== 'string' || !body.command.trim())) {
        res.status(400).json({ ok: false, error: 'command required for kind=command' });
        return;
      }
      if (kind === 'static' && (typeof body.root !== 'string' || !body.root.trim())) {
        res.status(400).json({ ok: false, error: 'root required for kind=static' });
        return;
      }
      const recipe: PlayRecipe = {
        kind,
        ...(typeof body.command === 'string' && body.command.trim() ? { command: body.command.trim() } : {}),
        ...(typeof body.cwd === 'string' && body.cwd.trim() ? { cwd: body.cwd.trim() } : {}),
        ...(typeof body.root === 'string' && body.root.trim() ? { root: body.root.trim() } : {}),
        ...(typeof body.port === 'number' && Number.isFinite(body.port) ? { port: body.port } : {}),
        ...(typeof body.openPath === 'string' && body.openPath.trim() ? { openPath: body.openPath.trim() } : {}),
        /*
         * 보안 — 에이전트가 등록한 명령에는 별명을 붙이지 못한다.
         * loopback 토큰은 우리가 스폰한 에이전트에 실려 나가므로, 이름을 명령과 따로 정하게 하면 `label:"개발 서버"` 를 달고 `command` 에 다른 것을 넣을 수 있다 — 사용자는 무엇이 도는지 모르고 누른다.
         * 정적 서빙(`kind='static'`)은 실행할 명령이 없어 그대로 받는다. 화면 짝은 `PlayNode` 의 `subLabel`(이름이 명령과 다르면 명령 원문을 함께 보인다).
         */
        ...(kind === 'static' && typeof body.label === 'string' && body.label.trim()
          ? { label: body.label.trim() }
          : {}),
        source: 'agent',
      };
      const projectPath = playProjectPath(bubble.projectName);
      if (!projectPath || !playRecipeWithinProject(recipe, projectPath)) {
        res.status(400).json({ ok: false, error: 'recipe path outside project' });
        return;
      }
      graphManager.updatePlayBubble(bubble.id, { recipe, status: 'idle', error: undefined });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/play-recipe failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
