/** 콘티 보드 — 장면 만들기 · 고치기 · 대본에서 짓기(§5.13). */
import type { Express } from 'express';
import type { Conti } from '@vibisual/shared';
import { normalizeStoryboardPresetId, CONTI_SCRIPT_EXCERPT_MAX } from '@vibisual/shared';
import type { ContiRenderLink, ContiRenderStatus } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { generateContiFrames, generateContiFramesFromScript, patchContiElement, contiId, type ContiContextInput } from '../services/contiManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type ContiRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerContiRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: ContiRoutesDeps): void {
  // §5.3 #28 — 콘티모드(Conti)

  /**
   * 콘티 생성 in-flight 락 (agentId → Promise). 같은 에이전트의 동시 generateConti 1건만 허용.
   */
  const contiInflight = new Map<string, Promise<void>>();

  /** POST /api/conti/generate?agentId=... — 새 콘티 1건 생성 (Haiku/Sonnet tool_use). */
  app.post('/api/conti/generate', async (req, res) => {
    const agentId = typeof req.query['agentId'] === 'string' ? req.query['agentId'] : '';
    if (!agentId) {
      res.status(400).json({ ok: false, error: 'agentId required' });
      return;
    }
    if (contiInflight.has(agentId)) {
      res.status(409).json({ ok: false, error: 'already generating for this agent' });
      return;
    }

    // 부모 에이전트 sessionId + cwd 조회 — `claude --resume <sessionId>` 로 부모 세션에 붙는다.
    const agent = graphManager.findSnapshotAgent(agentId);
    if (!agent) {
      res.status(404).json({ ok: false, error: 'agent not found' });
      return;
    }
    if (!agent.customCreated) {
      res.status(400).json({ ok: false, error: 'conti only works for custom-created agents' });
      return;
    }
    const sessionId = agent.path; // BubbleData.path === sessionId for agents
    const cwd = graphManager.getAgentCwd(sessionId);
    if (!sessionId || !cwd) {
      res.status(400).json({ ok: false, error: 'agent session/cwd unavailable' });
      return;
    }
    const input: ContiContextInput = { sessionId, cwd, agentLabel: agent.label };

    // §5.3 #28 (L) — 사용자가 명시한 "새 콘티". 늘 새 workId 를 발급한다(인플라이트 항목이 있어도 폐기 후 새로).
    const work_meta = graphManager.resetContiWork(agentId, 'user_new');
    const newWorkId = work_meta?.workId ?? '';

    const work = (async () => {
      try {
        const result = await generateContiFrames(input);
        if (!result) {
          return null;
        }
        const now = Date.now();
        const c: Conti = {
          id: contiId.conti(),
          agentId,
          createdAt: now,
          updatedAt: now,
          workId: newWorkId,
          ...(result.title ? { title: result.title } : {}),
          frames: result.frames,
        };
        graphManager.addConti(c);
        graphManager.attachContiIdToWork(agentId, c.id);
        broadcast({ type: 'conti_generated', timestamp: Date.now(), payload: { contiId: c.id, agentId, workId: newWorkId } });
        broadcastSnapshot();
        saveCheckpoint();
        return c;
      } catch (err) {
        logger.warn(`POST /api/conti/generate error: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    })();

    contiInflight.set(agentId, work.then(() => undefined));
    try {
      const c = await work;
      if (!c) {
        res.status(502).json({ ok: false, error: 'generation failed (claude CLI returned no usable JSON)' });
        return;
      }
      res.json({ ok: true, conti: c });
    } finally {
      contiInflight.delete(agentId);
    }
  });

  /** POST /api/conti/:contiId/patch-element — element 한 개 LLM 패치 */
  app.post('/api/conti/:contiId/patch-element', async (req, res) => {
    const cid = req.params['contiId']!;
    const body = req.body as { frameId?: string; elementId?: string; prompt?: string };
    if (!body || typeof body.frameId !== 'string' || typeof body.elementId !== 'string' || typeof body.prompt !== 'string') {
      res.status(400).json({ ok: false, error: 'frameId, elementId, prompt required' });
      return;
    }
    const found = graphManager.findContiElement(cid, body.frameId, body.elementId);
    if (!found) {
      res.status(404).json({ ok: false, error: 'conti/frame/element not found' });
      return;
    }
    // patchContiElement 는 부모 세션에 붙지 않는다 — harness 기반 일회용 sub-agent(tmpdir 격리 + Read/Edit only)가 element.json 을 직접 Edit 한다.
    try {
      const next = await patchContiElement(
        found.element,
        body.prompt,
        { title: found.frame.title, action: found.frame.action },
      );
      if (!next) {
        res.status(502).json({ ok: false, error: 'patch failed (claude CLI returned no usable JSON)' });
        return;
      }
      const applied = graphManager.replaceContiElement(cid, body.frameId, body.elementId, next);
      if (!applied) {
        res.status(404).json({ ok: false, error: 'apply failed' });
        return;
      }
      broadcast({
        type: 'conti_patched',
        timestamp: Date.now(),
        payload: { contiId: cid, agentId: found.conti.agentId, frameId: body.frameId, elementId: body.elementId },
      });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, element: applied });
    } catch (err) {
      logger.warn(`POST /api/conti/:cid/patch-element error: ${err instanceof Error ? err.message : String(err)}`);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/conti/:contiId/frames — 빈 frame append (LLM 미경유) */
  app.post('/api/conti/:contiId/frames', (req, res) => {
    const cid = req.params['contiId']!;
    const body = (req.body ?? {}) as { title?: string; action?: string };
    const frame = {
      id: contiId.frame(),
      title: typeof body.title === 'string' && body.title ? body.title.slice(0, 200) : 'New frame',
      action: typeof body.action === 'string' ? body.action.slice(0, 400) : '',
      elements: [],
    };
    const added = graphManager.addContiFrame(cid, frame);
    if (!added) {
      res.status(404).json({ ok: false, error: 'conti not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, frame: added });
  });

  /** DELETE /api/conti/:contiId/frames/:frameIndex — frame 삭제 (인덱스 기반) */
  app.delete('/api/conti/:contiId/frames/:frameIndex', (req, res) => {
    const cid = req.params['contiId']!;
    const idx = parseInt(req.params['frameIndex']!, 10);
    if (Number.isNaN(idx)) {
      res.status(400).json({ ok: false, error: 'frameIndex invalid' });
      return;
    }
    const ok = graphManager.deleteContiFrame(cid, idx);
    if (!ok) {
      res.status(404).json({ ok: false, error: 'not found or out of range' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /** §5.3 #28 — POST /api/conti/:contiId/frames/reorder — frame 드래그앤드롭 순서 변경 */
  app.post('/api/conti/:contiId/frames/reorder', (req, res) => {
    const cid = req.params['contiId']!;
    const body = (req.body ?? {}) as { fromIndex?: unknown; toIndex?: unknown };
    const from = typeof body.fromIndex === 'number' ? body.fromIndex : NaN;
    const to = typeof body.toIndex === 'number' ? body.toIndex : NaN;
    if (Number.isNaN(from) || Number.isNaN(to)) {
      res.status(400).json({ ok: false, error: 'fromIndex and toIndex (number) required' });
      return;
    }
    const ok = graphManager.moveContiFrame(cid, from, to);
    if (!ok) {
      res.status(400).json({ ok: false, error: 'reorder failed (not found, out of range, or same index)' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /** PATCH /api/conti/:contiId/frames/:frameIndex — frame title/action 부분 갱신 */
  app.patch('/api/conti/:contiId/frames/:frameIndex', (req, res) => {
    const cid = req.params['contiId']!;
    const idx = parseInt(req.params['frameIndex']!, 10);
    if (Number.isNaN(idx)) {
      res.status(400).json({ ok: false, error: 'frameIndex invalid' });
      return;
    }
    const body = (req.body ?? {}) as { title?: string; action?: string };
    const updates: { title?: string; action?: string } = {};
    if (typeof body.title === 'string') updates.title = body.title;
    if (typeof body.action === 'string') updates.action = body.action;
    const updated = graphManager.patchContiFrame(cid, idx, updates);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, frame: updated });
  });

  /** DELETE /api/conti/:contiId — 콘티 1건 삭제 */
  app.delete('/api/conti/:contiId', (req, res) => {
    const ok = graphManager.deleteConti(req.params['contiId']!);
    if (!ok) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /**
   * §5.13 (Q) POST /api/conti/from-script — 대본 텍스트에서 콘티 1건 생성. "새 콘티 생성"과 같은 저장소·히스토리에 쌓인다.
   * 입력만 다르므로(세션 회고 → 대본) 부모 세션 resume 없이 돌고, 세션이 없는 에이전트에서도 된다.
   */
  app.post('/api/conti/from-script', async (req, res) => {
    const body = req.body as { agentId?: unknown; script?: unknown; presetId?: unknown; frameCount?: unknown };
    const agentId = typeof body.agentId === 'string' ? body.agentId : '';
    const script = typeof body.script === 'string' ? body.script.trim() : '';
    if (!agentId || !script) {
      res.status(400).json({ ok: false, error: 'agentId and script required' });
      return;
    }
    if (contiInflight.has(agentId)) {
      res.status(409).json({ ok: false, error: 'already generating for this agent' });
      return;
    }
    const agent = graphManager.findSnapshotAgent(agentId);
    if (!agent) {
      res.status(404).json({ ok: false, error: 'agent not found' });
      return;
    }
    const presetId = normalizeStoryboardPresetId(body.presetId);
    // 대본 모드는 세션에 안 붙으므로 cwd 만 있으면 된다 — 에이전트 cwd → 프로젝트 경로 → 루트 순.
    const cwd =
      graphManager.getAgentCwdByAgentId(agentId) ??
      graphManager.getProjectPathForAgent(agentId) ??
      graphManager.getRoot() ??
      process.cwd();

    const work = (async () => {
      try {
        const result = await generateContiFramesFromScript({
          script,
          cwd,
          presetId,
          ...(typeof body.frameCount === 'number' ? { frameCount: body.frameCount } : {}),
        });
        if (!result) return null;
        const now = Date.now();
        const c: Conti = {
          id: contiId.conti(),
          agentId,
          createdAt: now,
          updatedAt: now,
          workId: '',
          ...(result.title ? { title: result.title } : {}),
          frames: result.frames,
          source: 'script',
          scriptExcerpt: script.slice(0, CONTI_SCRIPT_EXCERPT_MAX),
          presetId,
        };
        graphManager.addConti(c);
        broadcast({ type: 'conti_generated', timestamp: Date.now(), payload: { contiId: c.id, agentId, workId: '' } });
        broadcastSnapshot();
        saveCheckpoint();
        return c;
      } catch (err) {
        logger.warn(`POST /api/conti/from-script error: ${err instanceof Error ? err.message : String(err)}`);
        return null;
      }
    })();

    contiInflight.set(agentId, work.then(() => undefined));
    try {
      const c = await work;
      if (!c) {
        res.status(502).json({ ok: false, error: 'generation failed (claude CLI returned no usable JSON)' });
        return;
      }
      res.json({ ok: true, conti: c });
    } finally {
      contiInflight.delete(agentId);
    }
  });

  /** §5.13 (Q) PATCH /api/conti/:contiId — 출력 프리셋 지정(컷 좌표계는 안 바뀐다). */
  app.patch('/api/conti/:contiId', (req, res) => {
    const body = req.body as { presetId?: unknown };
    if (typeof body?.presetId !== 'string') {
      res.status(400).json({ ok: false, error: 'presetId required' });
      return;
    }
    const updated = graphManager.setContiPreset(req.params['contiId']!, normalizeStoryboardPresetId(body.presetId));
    if (!updated) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, conti: updated });
  });

  /** §5.13 (Q) POST /api/conti/:contiId/render-link — 콘티를 받아 간 앱의 산출물 기록. 어느 앱인지는 몸통이 알려 준다(§5.13 (P-4)) — 코어는 `appId` 를 해석하지 않고 적어 둘 뿐이라 앱이 늘어도 라우트는 그대로다. */
  app.post('/api/conti/:contiId/render-link', (req, res) => {
    const body = req.body as {
      appId?: unknown;
      docId?: unknown;
      jobId?: unknown;
      presetId?: unknown;
      status?: unknown;
      error?: unknown;
    };
    if (typeof body?.appId !== 'string' || !body.appId || typeof body.docId !== 'string' || !body.docId) {
      res.status(400).json({ ok: false, error: 'appId and docId required' });
      return;
    }
    const statuses: readonly ContiRenderStatus[] = ['queued', 'running', 'done', 'error', 'canceled'];
    const link: ContiRenderLink = {
      appId: body.appId.slice(0, 64),
      docId: body.docId.slice(0, 128),
      ...(typeof body.jobId === 'string' && body.jobId ? { jobId: body.jobId.slice(0, 128) } : {}),
      presetId: normalizeStoryboardPresetId(body.presetId),
      startedAt: Date.now(),
      ...(statuses.includes(body.status as ContiRenderStatus) ? { status: body.status as ContiRenderStatus } : {}),
      ...(typeof body.error === 'string' && body.error ? { error: body.error.slice(0, 400) } : {}),
    };
    const updated = graphManager.setContiRenderLink(req.params['contiId']!, link);
    if (!updated) {
      res.status(404).json({ ok: false, error: 'not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, conti: updated });
  });
}
