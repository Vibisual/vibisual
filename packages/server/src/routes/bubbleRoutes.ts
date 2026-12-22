/** 버블 자리 · 지우기 · 모양 · 연결 보기(§5.1). */
import type { Express } from 'express';
import { normalizeDedicatedHidden } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type BubbleRoutesDeps = Pick<RouteContext, 'saveCheckpoint' | 'broadcastSnapshot'>;

export function registerBubbleRoutes(app: Express, { saveCheckpoint, broadcastSnapshot }: BubbleRoutesDeps): void {
  /** DELETE /api/bubble/:nodeId — 버블 삭제 (에이전트가 다시 사용하면 재생성) */
  app.delete('/api/bubble/:nodeId', (req, res) => {
    try {
      const { nodeId } = req.params;
      logger.info(`DELETE /api/bubble/${nodeId}`);
      if (!nodeId) {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      // preserve-pin 가드(§2.4)
      if (graphManager.isPreservePinned(nodeId)) {
        logger.info(`DELETE /api/bubble/${nodeId} blocked: preserve-pinned`);
        res.status(409).json({ error: 'bubble preserved', reason: 'preserve-pinned' });
        return;
      }
      // §5.10 — 커스텀 에이전트 삭제는 즉시 소멸 대신 휴지통 이동(identity 보존, 묘비 ❌).
      //   휴지통 이동에 성공하면 removeBubble 로 내려가지 않는다(영구 삭제는 /api/trash/agent).
      if (graphManager.tryTrashCustomAgentByBubbleId(nodeId)) {
        broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
        saveCheckpoint();
        res.json({ ok: true, trashed: true });
        return;
      }
      // 사용자가 지운 버블이 에이전트면 그 Task Edge 까지 cascade 제거(고아 방지).
      graphManager.removeBubble(nodeId, { purgeTaskEdges: true });
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/bubble failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/bubbles/delete — 버블 일괄 삭제 (Shift 다중 선택 → 한 번의 스냅샷으로 동시 제거) */
  app.post('/api/bubbles/delete', (req, res) => {
    try {
      const { ids } = req.body as { ids?: string[] };
      if (!Array.isArray(ids) || ids.length === 0) {
        res.status(400).json({ error: 'ids array required' });
        return;
      }
      const deleted: string[] = [];
      const blocked: string[] = [];
      for (const nodeId of ids) {
        if (!nodeId) continue;
        // preserve-pin 가드(§2.4) — 막힌 건 건너뛰고 나머지는 계속 삭제
        if (graphManager.isPreservePinned(nodeId)) {
          blocked.push(nodeId);
          continue;
        }
        // §5.10 — 커스텀 에이전트는 즉시 소멸 대신 휴지통 이동.
        if (graphManager.tryTrashCustomAgentByBubbleId(nodeId)) {
          deleted.push(nodeId);
          continue;
        }
        // 일괄 삭제도 에이전트면 Task Edge 까지 cascade 제거.
        graphManager.removeBubble(nodeId, { purgeTaskEdges: true });
        deleted.push(nodeId);
      }
      logger.info(`POST /api/bubbles/delete — removed ${deleted.length}, blocked ${blocked.length}`);
      // 한 번만 스냅샷 브로드캐스트 → 클라이언트가 선택 버블을 동시에 제거
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true, deleted, blocked });
    } catch (err) {
      logger.error('POST /api/bubbles/delete failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PATCH /api/bubble/:nodeId/preserve-pin — preserve-pin 토글(§2.4) */
  app.patch('/api/bubble/:nodeId/preserve-pin', (req, res) => {
    try {
      const { nodeId } = req.params;
      if (!nodeId) {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      const next = graphManager.togglePreservePinned(nodeId);
      if (next === null) {
        res.status(404).json({ error: 'Bubble not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, preservePinned: next });
    } catch (err) {
      logger.error('PATCH /api/bubble/preserve-pin failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PATCH /api/bubble/:nodeId/form — §5.4 #36 (A) 커스텀 에이전트의 캔버스 형태(말풍선 ↔ 버블).
   * 대상이 아니면(훅·CMD·버려진 에이전트) 409, 없으면 404. 형태는 에이전트 노드째 체크포인트에 실린다.
   */
  app.patch('/api/bubble/:nodeId/form', (req, res) => {
    try {
      const { nodeId } = req.params;
      const form = (req.body as { form?: unknown } | undefined)?.form;
      if (!nodeId || (form !== 'card' && form !== 'bubble')) {
        res.status(400).json({ error: 'nodeId and form(card|bubble) required' });
        return;
      }
      const result = graphManager.setAgentForm(nodeId, form);
      if (!result.ok) {
        res.status(result.reason === 'not-found' ? 404 : 409).json({ error: result.reason });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, form: result.form });
    } catch (err) {
      logger.error('PATCH /api/bubble/form failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PATCH /api/bubble/:nodeId/link-view — §5.4 #36 (H) 에이전트의 연결 보기.
   * `{hidden?: boolean, bubblesHidden?: boolean, lens?: 'linked'|'files', dedicatedHidden?: string[]}` — 준 칸만 바꾼다. 유효한 칸이 없으면 400,
   * 에이전트가 아니면 409, 없으면 404. 표시 형태라 에이전트 노드째 체크포인트에 실린다(`/form` 과 같다).
   */
  app.patch('/api/bubble/:nodeId/link-view', (req, res) => {
    try {
      const { nodeId } = req.params;
      const body = (req.body ?? {}) as { hidden?: unknown; bubblesHidden?: unknown; lens?: unknown; dedicatedHidden?: unknown };
      const patch: { hidden?: boolean; bubblesHidden?: boolean; lens?: 'linked' | 'files'; dedicatedHidden?: string[] } = {};
      if (typeof body.hidden === 'boolean') patch.hidden = body.hidden;
      if (typeof body.bubblesHidden === 'boolean') patch.bubblesHidden = body.bubblesHidden;
      if (body.lens === 'linked' || body.lens === 'files') patch.lens = body.lens;
      if (Array.isArray(body.dedicatedHidden)) patch.dedicatedHidden = normalizeDedicatedHidden(body.dedicatedHidden);
      if (!nodeId || (patch.hidden === undefined && patch.bubblesHidden === undefined && patch.lens === undefined && patch.dedicatedHidden === undefined)) {
        res.status(400).json({ error: 'nodeId and hidden(boolean), bubblesHidden(boolean), lens(linked|files) or dedicatedHidden(string[]) required' });
        return;
      }
      const result = graphManager.setAgentLinkView(nodeId, patch);
      if (!result.ok) {
        res.status(result.reason === 'not-found' ? 404 : 409).json({ error: result.reason });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, linksHidden: result.linksHidden, linkLens: result.linkLens });
    } catch (err) {
      logger.error('PATCH /api/bubble/link-view failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PATCH /api/bubble/:nodeId/link-pin — §5.4 #36 (H) ①-2 에이전트의 연결된 버블 고정.
   * `{pinned: boolean}`. 고정한 동안 확인 dismiss·자동 유휴·5분 TTL 이 그 에이전트의 연결을 걷지 않는다. 풀 때 실행 중이
   * 아니면 **같은 호출 안에서** 걷는다(확인 dismiss 와 같은 걷기 · 에이전트 상태는 그대로). 에이전트가 아니면 409, 없으면 404.
   */
  app.patch('/api/bubble/:nodeId/link-pin', (req, res) => {
    try {
      const { nodeId } = req.params;
      const pinned = (req.body as { pinned?: unknown } | undefined)?.pinned;
      if (!nodeId || typeof pinned !== 'boolean') {
        res.status(400).json({ error: 'nodeId and pinned(boolean) required' });
        return;
      }
      const result = graphManager.setAgentLinksPinned(nodeId, pinned);
      if (!result.ok) {
        res.status(result.reason === 'not-found' ? 404 : 409).json({ error: result.reason });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, linksPinned: result.linksPinned, purged: result.purged.length });
    } catch (err) {
      logger.error('PATCH /api/bubble/link-pin failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/bubble/:nodeId/link-replay — §5.4 #36 (H) ①-2 [이전 연결 다시 보기].
   * 마지막으로 걷힌 연결을 훅 이벤트와 같은 라우팅으로 다시 세우고 다음 확인 클릭까지 붙든다.
   * 실행 중이면 409 `running`, 기억한 연결이 없으면 409 `empty`, 에이전트가 아니면 409, 없으면 404.
   */
  app.post('/api/bubble/:nodeId/link-replay', (req, res) => {
    try {
      const { nodeId } = req.params;
      if (!nodeId) {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      const result = graphManager.replayAgentLinks(nodeId);
      if (!result.ok) {
        res.status(result.reason === 'not-found' ? 404 : 409).json({ error: result.reason });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, restored: result.restored });
    } catch (err) {
      logger.error('POST /api/bubble/link-replay failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PATCH /api/bubble/:nodeId/disappear-pause — 소멸 중단/재개 토글 */
  app.patch('/api/bubble/:nodeId/disappear-pause', (req, res) => {
    try {
      const { nodeId } = req.params;
      if (!nodeId) {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      const paused = graphManager.toggleDisappearPause(nodeId, 60);
      if (paused === null) {
        res.status(404).json({ error: 'Bubble not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, paused });
    } catch (err) {
      logger.error('PATCH /api/bubble/disappear-pause failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PATCH /api/bubble/:nodeId/disappear — 버블을 disappearing 상태로 전환 */
  app.patch('/api/bubble/:nodeId/disappear', (req, res) => {
    try {
      const { nodeId } = req.params;
      const { duration } = req.body as { duration?: number };
      if (!nodeId) {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      graphManager.setDisappear(nodeId, duration ?? 60);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('PATCH /api/bubble/disappear failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
