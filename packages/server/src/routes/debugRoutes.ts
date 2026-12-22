/** 디버그 세션 붙기 · 멈춤점 · 변수(§5.5 #17-20). */
import type { Express } from 'express';
import path from 'node:path';
import { DEBUG_PORT_BASE } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { debugSessionManager, findFreePort, type DebugControlAction } from '../services/debug/debugSessionManager.js';
import { findPidByCommandLine, commandFingerprint } from '../services/debug/adapterProbe.js';
import { releaseWaitingNodeProcess } from '../services/debug/cdpClient.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type DebugRoutesDeps = Pick<RouteContext, 'isWithinOpenableRoots' | 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerDebugRoutes(app: Express, { isWithinOpenableRoots, broadcastSnapshot, saveCheckpoint }: DebugRoutesDeps): void {
  /** GET /api/debug/free-port?base= — 실제로 비어 있는 디버그 포트. 실제 리슨 여부는 서버만 볼 수 있다 — 클라가 자기 실행 세션 안에서만 보면 밖에서 그 포트를 쓰는 프로세스와 부딪혀 디버거가 엉뚱한 프로세스에 붙는다. */
  app.get('/api/debug/free-port', (req, res) => {
    const base = Number(req.query['base']);
    void findFreePort(Number.isFinite(base) && base > 0 ? base : DEBUG_PORT_BASE)
      .then((port) => res.json({ port }))
      .catch(() => res.status(409).json({ error: 'no-free-port' }));
  });

  /** POST /api/debug/attach — 이미 떠 있는 디버기에 붙는다. `attach:'pid'` 런타임인데 pid 를 모르면 실행 명령에서 뽑은 조각으로 찾아 본다(PTY 로 띄워 우리 손의 pid 는 셸의 것). 못 찾으면 그대로 답한다. */
  app.post('/api/debug/attach', (req, res) => {
    const body = req.body as {
      runId?: string; root?: string; runtime?: string; port?: number; pid?: number; command?: string;
      breakpoints?: unknown;
    };
    if (typeof body.runId !== 'string' || typeof body.root !== 'string' || typeof body.runtime !== 'string') {
      res.status(400).json({ error: 'runId, root, runtime required' });
      return;
    }
    const resolvedRoot = path.resolve(body.root);
    if (!isWithinOpenableRoots(resolvedRoot)) {
      res.status(403).json({ error: 'Path outside project root' });
      return;
    }
    let pid = typeof body.pid === 'number' ? body.pid : undefined;
    if (!pid && typeof body.command === 'string' && body.command.length > 0) {
      pid = findPidByCommandLine(commandFingerprint(body.command)) ?? undefined;
    }
    void debugSessionManager
      .start({
        runId: body.runId,
        projectPath: resolvedRoot,
        runtime: body.runtime as Parameters<typeof debugSessionManager.start>[0]['runtime'],
        ...(typeof body.port === 'number' ? { port: body.port } : {}),
        ...(pid ? { pid } : {}),
        // 붙자마자 걸어 둔다 — 뒤로 미루면 시작 코드의 중단점을 놓친다(붙기 절차 ②).
        ...(Array.isArray(body.breakpoints)
          ? { breakpoints: body.breakpoints as Parameters<typeof debugSessionManager.setBreakpoints>[1] }
          : {}),
      })
      .then((state) => res.json({ session: state }))
      .catch((err: unknown) => {
        const message = err instanceof Error ? err.message : String(err);
        logger.warn(`[debug] attach failed: ${message}`);
        res.status(409).json({ error: message });
      });
  });

  /** POST /api/debug/detach — 세션만 끊는다(디버기는 계속 달린다). */
  app.post('/api/debug/detach', (req, res) => {
    const { sessionId } = req.body as { sessionId?: string };
    if (typeof sessionId !== 'string') {
      res.status(400).json({ error: 'sessionId required' });
      return;
    }
    debugSessionManager.stop(sessionId).then(() => res.json({ ok: true })).catch((err: unknown) => {
      logger.error('POST /api/debug/detach failed', err);
      if (!res.headersSent) res.status(500).json({ error: err instanceof Error ? err.message : 'Internal server error' });
    });
  });

  /** PUT /api/debug/breakpoints — 프로젝트의 중단점을 저장한다(세션 유무와 무관). 다음에 붙을 때 걸리고 재기동 뒤에도 남아야 해서 여기만 broadcast + saveCheckpoint 를 탄다. */
  app.put('/api/debug/breakpoints', (req, res) => {
    const { projectName, breakpoints } = req.body as { projectName?: string; breakpoints?: unknown };
    if (typeof projectName !== 'string' || !Array.isArray(breakpoints)) {
      res.status(400).json({ error: 'projectName and breakpoints required' });
      return;
    }
    const saved = graphManager.setDebugBreakpoints(
      projectName,
      breakpoints as Parameters<typeof graphManager.setDebugBreakpoints>[1],
    );
    if (!saved) {
      res.status(404).json({ error: 'project not found' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, breakpoints: saved });
  });

  /** POST /api/debug/breakpoints/push — 살아 있는 세션에 중단점 전량 교체(부분 갱신 ❌ — DAP 축과 같게). */
  app.post('/api/debug/breakpoints/push', (req, res) => {
    const { sessionId, breakpoints } = req.body as { sessionId?: string; breakpoints?: unknown };
    if (typeof sessionId !== 'string' || !Array.isArray(breakpoints)) {
      res.status(400).json({ error: 'sessionId and breakpoints required' });
      return;
    }
    void debugSessionManager
      .setBreakpoints(sessionId, breakpoints as Parameters<typeof debugSessionManager.setBreakpoints>[1])
      .then((verified) => res.json({ breakpoints: verified }))
      .catch((err: unknown) => res.status(409).json({ error: err instanceof Error ? err.message : String(err) }));
  });

  /** POST /api/debug/control — 계속·일시정지·스텝(백엔드 차이는 매니저가 흡수한다). */
  app.post('/api/debug/control', (req, res) => {
    const { sessionId, action } = req.body as { sessionId?: string; action?: string };
    const allowed: DebugControlAction[] = ['continue', 'pause', 'stepOver', 'stepIn', 'stepOut'];
    if (typeof sessionId !== 'string' || !allowed.includes(action as DebugControlAction)) {
      res.status(400).json({ error: 'sessionId and valid action required' });
      return;
    }
    void debugSessionManager
      .control(sessionId, action as DebugControlAction)
      .then(() => res.json({ ok: true }))
      .catch((err: unknown) => res.status(409).json({ error: err instanceof Error ? err.message : String(err) }));
  });

  /** GET /api/debug/scopes?sessionId=&frameId= — 멈춘 프레임의 변수 묶음. */
  app.get('/api/debug/scopes', (req, res) => {
    const sessionId = String(req.query['sessionId'] ?? '');
    const frameId = Number(req.query['frameId']);
    if (!sessionId || !Number.isFinite(frameId)) {
      res.status(400).json({ error: 'sessionId and frameId required' });
      return;
    }
    void debugSessionManager
      .scopes(sessionId, frameId)
      .then((scopes) => res.json({ scopes }))
      .catch((err: unknown) => res.status(409).json({ error: err instanceof Error ? err.message : String(err) }));
  });

  /** GET /api/debug/variables?sessionId=&reference= — 묶음 하나를 펼친다. */
  app.get('/api/debug/variables', (req, res) => {
    const sessionId = String(req.query['sessionId'] ?? '');
    const reference = Number(req.query['reference']);
    if (!sessionId || !Number.isFinite(reference)) {
      res.status(400).json({ error: 'sessionId and reference required' });
      return;
    }
    void debugSessionManager
      .variables(sessionId, reference)
      .then((variables) => res.json({ variables }))
      .catch((err: unknown) => res.status(409).json({ error: err instanceof Error ? err.message : String(err) }));
  });

  /** POST /api/debug/evaluate — 멈춘 자리에서 식을 계산한다. */
  app.post('/api/debug/evaluate', (req, res) => {
    const { sessionId, expression, frameId } = req.body as {
      sessionId?: string; expression?: string; frameId?: number;
    };
    if (typeof sessionId !== 'string' || typeof expression !== 'string' || expression.length === 0) {
      res.status(400).json({ error: 'sessionId and expression required' });
      return;
    }
    void debugSessionManager
      .evaluate(sessionId, expression, typeof frameId === 'number' ? frameId : undefined)
      .then((result) => res.json({ result }))
      .catch((err: unknown) => res.status(409).json({ error: err instanceof Error ? err.message : String(err) }));
  });

  /**
   * POST /api/debug/release — §5.5 #17-20 ⑫ 붙지 않고 그냥 진행. `--inspect-brk` 로 멈춘 Node 프로세스를 재시작 없이 풀어 준다.
   * 다른 런타임(`suspend=y`·`--wait-for-client`)은 디버거가 붙어야만 풀리므로 [디버그 연결]이 답이다 — 거짓 성공을 답하지 않는다.
   */
  app.post('/api/debug/release', (req, res) => {
    const { port } = req.body as { port?: number };
    if (typeof port !== 'number' || !Number.isFinite(port)) {
      res.status(400).json({ error: 'port required' });
      return;
    }
    void releaseWaitingNodeProcess(port).then((result) => {
      if (!result.ok) {
        res.status(409).json({ error: result.error ?? 'release failed' });
        return;
      }
      res.json({ ok: true });
    });
  });
}
