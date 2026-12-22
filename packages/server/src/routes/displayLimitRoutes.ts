/** 화면에 몇 개까지 보일지 — 위성 · 외부 폴더 · 도메인 · 기록 수. */
import type { Express } from 'express';
import { isKindBundleKind, BUNDLE_BUBBLE } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type DisplayLimitRoutesDeps = Pick<RouteContext, 'saveCheckpoint'>;

export function registerDisplayLimitRoutes(app: Express, { saveCheckpoint }: DisplayLimitRoutesDeps): void {
  /** POST /api/satellite/toggle — 위성 표시 토글 */
  app.post('/api/satellite/toggle', (req, res) => {
    try {
      const { folderPath, filePath, show, absolutePath } = req.body as {
        folderPath?: string;
        filePath?: string;
        show?: boolean;
        /** 그 폴더의 절대경로 — 인스턴스 라우팅 힌트(같은 이름의 폴더가 여러 프로젝트에 있을 때). */
        absolutePath?: string | null;
      };
      if (typeof folderPath !== 'string' || typeof filePath !== 'string' || typeof show !== 'boolean') {
        res.status(400).json({ error: 'folderPath, filePath, show required' });
        return;
      }
      const ok = graphManager.toggleSatellite(
        folderPath, filePath, show,
        typeof absolutePath === 'string' && absolutePath.length > 0 ? absolutePath : null,
      );
      if (!ok) {
        res.status(404).json({ error: 'File not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/satellite/toggle failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.get('/api/bundle-files', (req, res) => {
    try {
      const folderId = req.query['folderId'];
      const kind = req.query['kind'];
      const sessionId = req.query['sessionId'];
      const absolutePath = req.query['absolutePath'];
      const folderAbsolutePath = req.query['folderAbsolutePath'];
      const rawPage = req.query['page'];
      const page = rawPage === undefined ? 0 : typeof rawPage === 'string' ? Number(rawPage) : NaN;
      if (typeof folderId !== 'string' || !isKindBundleKind(kind)
        || (sessionId !== undefined && (typeof sessionId !== 'string' || sessionId.length === 0))
        || (absolutePath !== undefined && typeof absolutePath !== 'string')
        || (folderAbsolutePath !== undefined && (typeof folderAbsolutePath !== 'string' || !folderAbsolutePath || !absolutePath))
        || !Number.isSafeInteger(page) || page < 0) {
        res.status(400).json({ error: 'Invalid bundle page target' });
        return;
      }
      const result = graphManager.getBundleFiles(folderId, kind, sessionId, page, absolutePath, folderAbsolutePath);
      if (!result) {
        res.status(404).json({ error: 'Bundle folder not found' });
        return;
      }
      res.json(result);
    } catch (err) {
      logger.error('GET /api/bundle-files failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  app.post('/api/bundle-files', (req, res) => {
    try {
      const { ids, kind, sessionId, absolutePath } = (req.body ?? {}) as Record<string, unknown>;
      if (!Array.isArray(ids) || ids.length > BUNDLE_BUBBLE.interiorMax
        || ids.some((id) => typeof id !== 'string' || id.length === 0)
        || !isKindBundleKind(kind)
        || (sessionId !== undefined && (typeof sessionId !== 'string' || sessionId.length === 0))
        || (absolutePath !== undefined && typeof absolutePath !== 'string')) {
        res.status(400).json({ error: 'Invalid bundle members' });
        return;
      }
      res.json({ items: graphManager.getBundleMembers(ids, kind, sessionId, absolutePath) });
    } catch (err) {
      logger.error('POST /api/bundle-files failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/satellite/max — 폴더별 위성 표시 상한 편집 (§7.5) */
  app.post('/api/satellite/max', (req, res) => {
    try {
      const { folderPath, max, kind, sessionId, absolutePath } = req.body as Record<string, unknown>;
      if (typeof folderPath !== 'string' || typeof max !== 'number' || !Number.isFinite(max)) {
        res.status(400).json({ error: 'folderPath, max required' });
        return;
      }
      if ((kind !== undefined && !isKindBundleKind(kind))
        || (sessionId !== undefined && (typeof sessionId !== 'string' || sessionId.length === 0 || !kind))
        || (absolutePath !== undefined && typeof absolutePath !== 'string')) {
        res.status(400).json({ error: 'Invalid bundle or folder target' });
        return;
      }
      const ok = graphManager.setFolderMaxSatellites(folderPath, max, kind, sessionId, absolutePath);
      if (!ok) {
        res.status(404).json({ error: 'Folder not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/satellite/max failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §7.5 · §2.1 #5 — POST /api/external-folder/merge-depth { nodeId, mergeDepth }
   * 그 외부 폴더 버블이 속한 프로젝트의 통합 깊이. `mergeDepth: null` 이면 전용 값을 걷어 기본값을 따른다.
   * 바뀐 것이 없으면 200 `{ ok: true, changed: false }` — 같은 값을 다시 저장한 것은 실패가 아니다.
   */
  app.post('/api/external-folder/merge-depth', (req, res) => {
    try {
      const { nodeId, mergeDepth } = req.body as { nodeId?: unknown; mergeDepth?: unknown };
      const validDepth = mergeDepth === null || (typeof mergeDepth === 'number' && Number.isFinite(mergeDepth));
      if (typeof nodeId !== 'string' || !nodeId || !validDepth) {
        res.status(400).json({ error: 'nodeId and mergeDepth (number or null) required' });
        return;
      }
      const result = graphManager.setExternalFolderMergeDepthForNode(nodeId, mergeDepth as number | null);
      if (result === 'not-found') {
        res.status(404).json({ error: 'External folder not found' });
        return;
      }
      if (result === 'changed') {
        broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
        saveCheckpoint();
      }
      res.json({ ok: true, changed: result === 'changed' });
    } catch (err) {
      logger.error('POST /api/external-folder/merge-depth failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ─── §5.23 도메인 버블 ───

  /** POST /api/domain-entries/max — 도메인 버블별 항목 상한 편집 (§7.22) */
  app.post('/api/domain-entries/max', (req, res) => {
    try {
      const { nodeId, max } = req.body as { nodeId?: string; max?: number };
      if (typeof nodeId !== 'string' || typeof max !== 'number' || !Number.isFinite(max)) {
        res.status(400).json({ error: 'nodeId, max required' });
        return;
      }
      const ok = graphManager.setDomainMaxEntries(nodeId, max);
      if (!ok) {
        res.status(404).json({ error: 'Domain bubble not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/domain-entries/max failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/domain-entries/check — 체크 = 그 항목 제거 (§5.23) */
  app.post('/api/domain-entries/check', (req, res) => {
    try {
      const { nodeId, entryId } = req.body as { nodeId?: string; entryId?: string };
      if (typeof nodeId !== 'string' || typeof entryId !== 'string') {
        res.status(400).json({ error: 'nodeId, entryId required' });
        return;
      }
      const ok = graphManager.removeWebEntry(nodeId, entryId);
      if (!ok) {
        res.status(404).json({ error: 'Entry not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/domain-entries/check failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/domain-entries/clear — 그 도메인의 항목을 통째로 비운다 (§7.22) */
  app.post('/api/domain-entries/clear', (req, res) => {
    try {
      const { nodeId } = req.body as { nodeId?: string };
      if (typeof nodeId !== 'string') {
        res.status(400).json({ error: 'nodeId required' });
        return;
      }
      const ok = graphManager.clearWebEntries(nodeId);
      if (!ok) {
        res.status(404).json({ error: 'Domain bubble not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/domain-entries/clear failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/file-edits/unlimited — 파일 버블별 diff 무한 저장 토글 (§7.4) */
  app.post('/api/file-edits/unlimited', (req, res) => {
    try {
      const { nodePath, unlimited } = req.body as { nodePath?: string; unlimited?: boolean };
      if (typeof nodePath !== 'string' || typeof unlimited !== 'boolean') {
        res.status(400).json({ error: 'nodePath, unlimited required' });
        return;
      }
      const ok = graphManager.setFileEditsUnlimited(nodePath, unlimited);
      if (!ok) {
        res.status(404).json({ error: 'File node not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/file-edits/unlimited failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/command-history/unlimited — 명령 앱 버블별 명령 목록 체크박스(§5.1 명령 앱 · §7.3 — file-edits/unlimited 미러) */
  app.post('/api/command-history/unlimited', (req, res) => {
    try {
      const { nodeId, unlimited } = req.body as { nodeId?: unknown; unlimited?: unknown };
      if (typeof nodeId !== 'string' || typeof unlimited !== 'boolean') {
        res.status(400).json({ error: 'nodeId, unlimited required' });
        return;
      }
      const ok = graphManager.setCommandHistoryUnlimited(nodeId, unlimited);
      if (!ok) {
        res.status(404).json({ error: 'Command bubble not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/command-history/unlimited failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/root/toggle — 루트 패널에서 독립 버블 추가/제거 (폴더 내부 Root도 지원) */
  app.post('/api/root/toggle', (req, res) => {
    try {
      const { projectName, filePath, show, parentPath, absolutePath } = req.body as {
        projectName?: string;
        filePath?: string;
        show?: boolean;
        parentPath?: string;
        /** 목록을 뽑아 온 그 폴더/루트의 절대경로 — 인스턴스 라우팅 힌트(프로젝트 컨텍스트 보존). */
        absolutePath?: string | null;
      };
      if (typeof projectName !== 'string' || typeof filePath !== 'string' || typeof show !== 'boolean') {
        res.status(400).json({ error: 'projectName, filePath, show required' });
        return;
      }
      const absHint = typeof absolutePath === 'string' && absolutePath.length > 0 ? absolutePath : null;
      const ok = typeof parentPath === 'string'
        ? graphManager.toggleFolderChild(parentPath, filePath, show, absHint)
        : graphManager.toggleRootChild(projectName, filePath, show, absHint);
      if (!ok) {
        logger.warn(`root/toggle miss: project="${projectName}" file="${filePath}" parent="${parentPath ?? '-'}" abs="${absHint ?? '-'}"`);
        res.status(404).json({ error: 'File not found' });
        return;
      }
      broadcast({ type: 'graph_snapshot', timestamp: Date.now(), payload: graphManager.getBroadcastSnapshot() });
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/root/toggle failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
