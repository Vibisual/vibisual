/** 작업 엣지 만들기 · 고치기 · 지우기(§5.4). */
import type { Express } from 'express';
import { TASK_EDGE_DEFAULTS } from '@vibisual/shared';
import type {
  TaskEdgeForwardMode,
  TaskEdgeKind,
  TaskEdgeMessageFormat,
  TaskEdgeReturnFormat,
  TaskEdgePriority,
  TaskEdgeCritiqueTiming,
  TaskEdgeCritiqueAuthority,
  TaskEdgeCommandMode,
} from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import type { RouteContext } from './routeContext.js';

type TaskEdgeRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerTaskEdgeRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: TaskEdgeRoutesDeps): void {
  // ─── Task Edge API (에이전트 간 작업 흐름) ───

  /** GET /api/task-edges — 전체 Task Edge 목록 */
  app.get('/api/task-edges', (_req, res) => {
    res.json({ ok: true, data: graphManager.getTaskEdgesSnapshot() });
  });

  /** POST /api/task-edges — Task Edge 생성. 고급 옵션(kind/messageFormat/returnFormat/timeoutMs/retryCount/cacheEnabled/priority)은 선택. */
  app.post('/api/task-edges', (req, res) => {
    const {
      sourceAgentId, targetAgentId, command, forwardMode, templateId,
      kind, messageFormat, messageSchema, returnFormat, timeoutMs, retryCount, cacheEnabled, priority,
      delegationPolicy, critiqueTiming, critiqueAuthority, maxReworkCount, commandMode,
    } = req.body as {
      sourceAgentId: string;
      targetAgentId: string;
      command: string;
      forwardMode: TaskEdgeForwardMode;
      templateId: string | null;
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
      messageSchema?: string;
      returnFormat?: TaskEdgeReturnFormat;
      timeoutMs?: number;
      retryCount?: number;
      cacheEnabled?: boolean;
      priority?: TaskEdgePriority;
      delegationPolicy?: 'strict' | 'auto';
      critiqueTiming?: TaskEdgeCritiqueTiming;
      critiqueAuthority?: TaskEdgeCritiqueAuthority;
      maxReworkCount?: number;
      commandMode?: TaskEdgeCommandMode;
    };
    if (!sourceAgentId || !targetAgentId || typeof command !== 'string') {
      res.status(400).json({ ok: false, error: 'sourceAgentId, targetAgentId, command required' });
      return;
    }
    // §5.3 #12 — `commandMode` 기본값을 생성 시점에 박는다. `undefined` 로 두면 옛 엣지용 legacy fallback 을 타 `delegationPolicy` 기본 `'strict'` → `'tool-delegation'` 으로 읽혀, REST 로 만든 새 엣지(빌더·auto-agent·오케스트라)가 전부 박탈 대상이 된다.
    //   fallback 자체는 그대로 둔다 — 디스크에 `undefined` 로 저장된 옛 엣지의 거동을 바꾸면 사용자 설정을 뒤엎는다. 새 엣지에만 SSOT 기본값(`'shared'`)을 박는다.
    const resolvedCommandMode = commandMode ?? TASK_EDGE_DEFAULTS.commandMode;
    let edge;
    try {
      edge = graphManager.createTaskEdge(
        sourceAgentId, targetAgentId, command,
        forwardMode ?? 'manual', templateId ?? null,
        { kind, messageFormat, messageSchema, returnFormat, timeoutMs, retryCount, cacheEnabled, priority, delegationPolicy, critiqueTiming, critiqueAuthority, maxReworkCount, commandMode: resolvedCommandMode },
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Task Edge creation failed';
      res.status(400).json({ ok: false, error: msg });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: edge });
  });

  /** PUT /api/task-edges/:id — Task Edge 업데이트. 고급 옵션 전부 갱신 가능. */
  app.put('/api/task-edges/:id', (req, res) => {
    const {
      command, forwardMode,
      kind, messageFormat, messageSchema, returnFormat, timeoutMs, retryCount, cacheEnabled, priority, delegationPolicy,
      critiqueTiming, critiqueAuthority, maxReworkCount, commandMode,
    } = req.body as {
      command?: string;
      forwardMode?: TaskEdgeForwardMode;
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
      messageSchema?: string;
      returnFormat?: TaskEdgeReturnFormat;
      timeoutMs?: number;
      retryCount?: number;
      cacheEnabled?: boolean;
      priority?: TaskEdgePriority;
      delegationPolicy?: 'strict' | 'auto';
      critiqueTiming?: TaskEdgeCritiqueTiming;
      critiqueAuthority?: TaskEdgeCritiqueAuthority;
      maxReworkCount?: number;
      commandMode?: TaskEdgeCommandMode;
    };
    // auto-artifact / auto-rework 자매 엣지는 사용자 편집 금지(primary 에서만 수정).
    const existing = graphManager.getTaskEdge(req.params['id']!);
    if (existing && (existing.bundleRole === 'auto-artifact' || existing.bundleRole === 'auto-rework')) {
      res.status(400).json({ ok: false, error: 'cannot edit auto-generated bundle edge — modify the primary edge instead' });
      return;
    }
    const edge = graphManager.updateTaskEdge(req.params['id']!, {
      command, forwardMode,
      kind, messageFormat, messageSchema, returnFormat, timeoutMs, retryCount, cacheEnabled, priority, delegationPolicy,
      critiqueTiming, critiqueAuthority, maxReworkCount, commandMode,
    });
    if (!edge) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, data: edge });
  });

  /** DELETE /api/task-edges/:id — Task Edge 삭제. 자매(auto-artifact/auto-rework)는 단독 삭제 금지 — primary 쪽에서만. */
  app.delete('/api/task-edges/:id', (req, res) => {
    const existing = graphManager.getTaskEdge(req.params['id']!);
    if (existing && (existing.bundleRole === 'auto-artifact' || existing.bundleRole === 'auto-rework')) {
      res.status(400).json({ ok: false, error: 'cannot delete auto-generated bundle edge — delete the primary edge instead' });
      return;
    }
    const deleted = graphManager.deleteTaskEdge(req.params['id']!);
    if (!deleted) { res.status(404).json({ ok: false, error: 'not found' }); return; }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });
}
