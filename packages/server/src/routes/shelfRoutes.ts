/** 스크립트 선반(§5.20). */
import type { Express } from 'express';
import path from 'node:path';
import { spawn, type ChildProcess } from 'node:child_process';
import type { QueuedCommand, ShelfItemKind } from '@vibisual/shared';
import { processGuard } from '../services/processGuard.js';
import { graphManager } from '../services/projectGraphManager.js';
import {
  SHELF_BUBBLE_DEFAULT_WIDTH,
  SHELF_BUBBLE_DEFAULT_HEIGHT,
  SHELF_CARD_OFFSET_X,
  SHELF_LABEL_MAX,
  SHELF_RUN_OUTPUT_MAX_CHARS,
  SHELF_RUN_TIMEOUT_MS,
  normalizeShelfIcon,
  normalizeShelfColor,
  normalizeShelfImport,
} from '@vibisual/shared';
import { registerSpawnedPid, terminateChildTree, unregisterSpawnedPid } from '../services/processTree.js';
import { validatePathWithinRoot } from '../services/pathValidator.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type ShelfRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'respondNoProjectFolder' | 'enqueueAgentCommand'>;

export function registerShelfRoutes(app: Express, { broadcastSnapshot, saveCheckpoint, respondNoProjectFolder, enqueueAgentCommand }: ShelfRoutesDeps) {
  // ─── §5.20 스크립트 선반 (Shelf) ───

  /** §5.20 — 선반 항목의 작업 디렉터리. 항목의 `cwd` 가 프로젝트 밖이면 받지 않는다(가져온 선반 파일이 남의 기계 경로를 들고 올 수 있다). 기존 `validatePathWithinRoot` 를 쓴다. */
  function resolveShelfCwd(projectName: string, cwd?: string): { ok: true; cwd: string } | { ok: false; error: string } {
    const info = graphManager.getProjectByName(projectName);
    const root = info?.path;
    if (!root) return { ok: false, error: `project not found: ${projectName}` };
    const rootAbs = root.replace(/\//g, path.sep);
    if (!cwd || !cwd.trim()) return { ok: true, cwd: rootAbs };
    const safe = validatePathWithinRoot(cwd.trim(), rootAbs);
    if (!safe) return { ok: false, error: 'cwd is outside the project' };
    return { ok: true, cwd: safe };
  }

  /**
   * §5.20 — 셸 항목 한 번 실행. 끝나는 일이라 출력을 모아 결과로 돌려준다(서버를 띄우는 detached 기동은 §5.14 플레이 버블 몫).
   * `SHELF_RUN_TIMEOUT_MS` 를 넘기면 프로세스 트리를 정리하고 그때까지의 출력과 함께 실패로 적는다.
   */
  function runShelfCommand(command: string, cwd: string): Promise<{
    exitCode?: number;
    output: string;
    outputTruncated: boolean;
    error?: string;
  }> {
    return new Promise((resolve) => {
      let out = '';
      let truncated = false;
      let settled = false;

      const append = (chunk: string): void => {
        out += chunk;
        if (out.length > SHELF_RUN_OUTPUT_MAX_CHARS) {
          out = out.slice(-SHELF_RUN_OUTPUT_MAX_CHARS);
          truncated = true;
        }
      };

      let child: ChildProcess;
      try {
        // POSIX 는 `detached: true` 로 자식을 프로세스 그룹 리더로 만든다 — 그래야 타임아웃 때
        // `killTree` 의 `process.kill(-pid)` 가 셸이 낳은 손자까지 한 번에 정리한다(Windows 는
        // `taskkill /T` 라 불필요하고, detached 는 콘솔 창이 따로 뜨는 부작용이 있어 켜지 않는다).
        child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== 'win32' });
      } catch (err) {
        resolve({ output: '', outputTruncated: false, error: err instanceof Error ? err.message : String(err) });
        return;
      }
      registerSpawnedPid(child.pid);
      // §5.3 #9-2 — 선반 명령도 묶는다(사용자 스크립트라 주인 세션이 없어 알림은 진단 로그만). 시간 초과로
      //   끊을 때 `taskkill /T` 가 놓친 손자도 본체 종료 뒤 정리된다.
      processGuard.guardChild(child, null, 'shelf', { reapOnExit: true });

      child.stdout?.on('data', (d: Buffer) => append(d.toString()));
      child.stderr?.on('data', (d: Buffer) => append(d.toString()));

      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        terminateChildTree(child);
        resolve({
          output: out,
          outputTruncated: truncated,
          error: `timed out after ${Math.round(SHELF_RUN_TIMEOUT_MS / 1000)}s`,
        });
      }, SHELF_RUN_TIMEOUT_MS);

      child.on('error', (err) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unregisterSpawnedPid(child.pid);
        resolve({ output: out, outputTruncated: truncated, error: err.message });
      });

      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        unregisterSpawnedPid(child.pid);
        resolve({
          ...(typeof code === 'number' ? { exitCode: code } : {}),
          output: out,
          outputTruncated: truncated,
          ...(typeof code === 'number' && code !== 0 ? { error: `exit code ${code}` } : {}),
        });
      });
    });
  }

  /** §5.20 — 프롬프트 항목의 그 턴이 끝났다. 그 줄의 결과를 마감한다(§5.18 랩과 같은 자리 `setOnComplete`) — 발사 시점에 성공으로 적으면 화면이 먼저 "끝났다"고 말한다. */
  function maybeFinishShelfPromptRun(agentId: string, done: QueuedCommand[]): void {
    const hit = graphManager.findShelfItemByAgent(agentId);
    if (!hit) return;
    const last = [...done].reverse()[0];
    if (!last) return;
    const stopped = typeof last.result === 'string' && last.result.startsWith('[Stopped by user]');
    const summary = typeof last.result === 'string' && last.result.trim() ? last.result.trim() : undefined;
    graphManager.finishShelfItemRun(hit.bubble.id, hit.item.id, {
      status: last.status === 'error' || stopped ? 'failed' : 'success',
      finishedAt: Date.now(),
      ...(summary !== undefined ? { output: summary } : {}),
      ...(last.status === 'error' && summary ? { error: summary } : {}),
      ...(stopped ? { error: 'stopped by user' } : {}),
    });
    logger.info(`[shelf] prompt run finished shelf=${hit.bubble.id} item=${hit.item.label} agent=${agentId}`);
  }

  /** POST /api/shelf-bubbles — 선반 한 장을 캔버스에 놓는다. */
  app.post('/api/shelf-bubbles', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        projectName?: unknown; x?: unknown; y?: unknown; width?: unknown; height?: unknown; title?: unknown;
      };
      const projectName = typeof body.projectName === 'string' && body.projectName
        ? body.projectName
        : graphManager.getPrimaryProject()?.name;
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'no project' });
        return;
      }
      const bubble = graphManager.createShelfBubble({
        projectName,
        x: typeof body.x === 'number' ? body.x : 0,
        y: typeof body.y === 'number' ? body.y : 0,
        width: typeof body.width === 'number' ? body.width : SHELF_BUBBLE_DEFAULT_WIDTH,
        height: typeof body.height === 'number' ? body.height : SHELF_BUBBLE_DEFAULT_HEIGHT,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
      });
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: bubble });
    } catch (err) {
      logger.error('POST /api/shelf-bubbles failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PATCH /api/shelf-bubbles/:id — 좌표·크기·제목·고정. */
  app.patch('/api/shelf-bubbles/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      const updated = graphManager.updateShelfBubble(id, (req.body ?? {}) as Record<string, never>);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'shelf not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PATCH /api/shelf-bubbles failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** DELETE /api/shelf-bubbles/:id — 고정된 선반은 409. */
  app.delete('/api/shelf-bubbles/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      const existing = graphManager.getShelfBubble(id);
      if (!existing) {
        res.status(404).json({ ok: false, error: 'shelf not found' });
        return;
      }
      if (!graphManager.deleteShelfBubble(id)) {
        res.status(409).json({ ok: false, error: 'shelf preserved (pinned)' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/shelf-bubbles failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/shelf-bubbles/:id/items — 항목 한 줄 추가. 상한을 넘으면 409. */
  app.post('/api/shelf-bubbles/:id/items', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as {
        label?: unknown; kind?: unknown; command?: unknown; prompt?: unknown; icon?: unknown; color?: unknown;
      };
      const bubble = graphManager.getShelfBubble(id);
      if (!bubble) {
        res.status(404).json({ ok: false, error: 'shelf not found' });
        return;
      }
      const kind: ShelfItemKind = body.kind === 'prompt' ? 'prompt' : 'command';
      const updated = graphManager.addShelfItem(id, {
        label: typeof body.label === 'string' ? body.label : '',
        kind,
        ...(typeof body.command === 'string' ? { command: body.command } : {}),
        ...(typeof body.prompt === 'string' ? { prompt: body.prompt } : {}),
        icon: normalizeShelfIcon(body.icon, kind),
        color: normalizeShelfColor(body.color),
      });
      if (!updated) {
        res.status(409).json({ ok: false, error: 'item limit reached' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('POST /api/shelf-bubbles/:id/items failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PATCH /api/shelf-bubbles/:id/items/:itemId — 항목 한 줄 수정. */
  app.patch('/api/shelf-bubbles/:id/items/:itemId', (req, res) => {
    try {
      const id = req.params['id']!;
      const itemId = req.params['itemId']!;
      const updated = graphManager.updateShelfItem(id, itemId, (req.body ?? {}) as Record<string, never>);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'shelf item not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PATCH /api/shelf-bubbles/:id/items failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** DELETE /api/shelf-bubbles/:id/items/:itemId — 항목 한 줄 삭제. */
  app.delete('/api/shelf-bubbles/:id/items/:itemId', (req, res) => {
    try {
      const id = req.params['id']!;
      const itemId = req.params['itemId']!;
      const updated = graphManager.removeShelfItem(id, itemId);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'shelf item not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('DELETE /api/shelf-bubbles/:id/items failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PUT /api/shelf-bubbles/:id/items/order — 항목 순서 바꾸기. */
  app.put('/api/shelf-bubbles/:id/items/order', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as { order?: unknown };
      if (!Array.isArray(body.order)) {
        res.status(400).json({ ok: false, error: 'order must be an array' });
        return;
      }
      const updated = graphManager.reorderShelfItems(
        id,
        body.order.filter((v): v is string => typeof v === 'string'),
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'shelf not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PUT /api/shelf-bubbles/:id/items/order failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/shelf-bubbles/:id/import — 가져온 JSON 한 장을 이 선반에 얹는다. 파일 내용을 믿지 않는다 — shared `normalizeShelfImport` 가 스키마 버전·아이콘·색·길이·개수를 훑은 뒤에야 항목이 된다(클라도 같은 함수로 미리 보인다). */
  app.post('/api/shelf-bubbles/:id/import', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as { payload?: unknown; replace?: unknown };
      const parsed = normalizeShelfImport(body.payload);
      if (!parsed.ok) {
        res.status(400).json({ ok: false, error: parsed.error ?? 'invalid shelf file' });
        return;
      }
      const result = graphManager.importShelfItems(id, parsed.items, body.replace === true);
      if (!result) {
        res.status(404).json({ ok: false, error: 'shelf not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      logger.info(`[shelf] imported shelf=${id} added=${result.added} dropped=${result.dropped + parsed.dropped}`);
      res.json({ ok: true, data: result.bubble, added: result.added, dropped: result.dropped + parsed.dropped });
    } catch (err) {
      logger.error('POST /api/shelf-bubbles/:id/import failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/shelf-bubbles/:id/items/:itemId/run — 그 줄을 누른다. 갈래는 둘이고 둘 다 기존 경로다(§5.20) — 셸은 여기서 돌려 출력을 결과로, 프롬프트는 기존 명령 큐로 보내고 턴 끝에 `setOnComplete` 가 마감한다. */
  app.post('/api/shelf-bubbles/:id/items/:itemId/run', (req, res) => {
    void (async () => {
      try {
        const id = req.params['id']!;
        const itemId = req.params['itemId']!;
        const bubble = graphManager.getShelfBubble(id);
        if (!bubble) {
          res.status(404).json({ ok: false, error: 'shelf not found' });
          return;
        }
        const item = bubble.items.find((i) => i.id === itemId);
        if (!item) {
          res.status(404).json({ ok: false, error: 'shelf item not found' });
          return;
        }
        if (item.lastRun?.status === 'running') {
          res.status(409).json({ ok: false, error: 'already running' });
          return;
        }

        if (item.kind === 'prompt') {
          const prompt = (item.prompt ?? '').trim();
          if (!prompt) {
            res.status(400).json({ ok: false, error: 'prompt is empty' });
            return;
          }
          // 대상 카드 — 지정된 것이 아직 캔버스에 있으면 그 카드로, 없으면 한 장 만든다(§5.18 과 같은 방식).
          const agents = graphManager.getSnapshot().agents;
          let targetId = item.targetAgentId && agents.some((a) => a.id === item.targetAgentId)
            ? item.targetAgentId
            : undefined;
          let sessionId = targetId ? agents.find((a) => a.id === targetId)?.path : undefined;
          if (!targetId) {
            const label = `${bubble.title.trim() || 'Shelf'} · ${item.label}`.slice(0, SHELF_LABEL_MAX + 20);
            const agent = graphManager.createCustomAgent(
              label,
              { x: bubble.x + bubble.width + SHELF_CARD_OFFSET_X, y: bubble.y },
              bubble.projectName,
            );
            if (!agent) { respondNoProjectFolder(res, 'shelf-run'); return; }
            targetId = agent.id;
            sessionId = agent.path;
          }
          graphManager.startShelfItemRun(id, itemId, {
            agentId: targetId,
            ...(sessionId ? { sessionId } : {}),
          });
          const sent = enqueueAgentCommand(targetId, prompt, 'shelf');
          if (!sent) {
            graphManager.finishShelfItemRun(id, itemId, { status: 'failed', error: 'could not reach the agent' });
          }
          broadcastSnapshot();
          saveCheckpoint();
          res.json({ ok: true, data: graphManager.getShelfBubble(id), agentId: targetId });
          return;
        }

        const command = (item.command ?? '').trim();
        if (!command) {
          res.status(400).json({ ok: false, error: 'command is empty' });
          return;
        }
        const where = resolveShelfCwd(bubble.projectName, item.cwd);
        if (!where.ok) {
          graphManager.startShelfItemRun(id, itemId);
          graphManager.finishShelfItemRun(id, itemId, { status: 'failed', error: where.error });
          broadcastSnapshot();
          saveCheckpoint();
          res.json({ ok: true, data: graphManager.getShelfBubble(id) });
          return;
        }

        // 도는 동안 캔버스가 그렇게 보이도록 먼저 알린다(끝나고 한 번에 알리면 누른 티가 안 난다).
        graphManager.startShelfItemRun(id, itemId);
        broadcastSnapshot();

        const out = await runShelfCommand(command, where.cwd);
        graphManager.finishShelfItemRun(id, itemId, {
          status: out.error ? 'failed' : 'success',
          finishedAt: Date.now(),
          ...(out.exitCode !== undefined ? { exitCode: out.exitCode } : {}),
          output: out.output,
          outputTruncated: out.outputTruncated,
          ...(out.error !== undefined ? { error: out.error } : {}),
        });
        broadcastSnapshot();
        saveCheckpoint();
        logger.info(`[shelf] command finished shelf=${id} item=${item.label} exit=${out.exitCode ?? '-'}`);
        res.json({ ok: true, data: graphManager.getShelfBubble(id) });
      } catch (err) {
        logger.error('POST /api/shelf-bubbles/:id/items/:itemId/run failed', err);
        res.status(500).json({ ok: false, error: 'internal error' });
      }
    })();
  });

  return { maybeFinishShelfPromptRun };
}
