/** 스펙 문서와 거기서 작업 만들기(§5.15). */
import type { Express } from 'express';
import { graphManager } from '../services/projectGraphManager.js';
import type { SpecDoc } from '@vibisual/shared';
import {
  SPEC_BUBBLE_DEFAULT_HEIGHT,
  SPEC_BUBBLE_DEFAULT_WIDTH,
  SPEC_ITEM_TEXT_MAX,
  SPEC_TASK_GAP_Y,
  SPEC_TASK_LABEL_MAX,
  SPEC_TASK_OFFSET_X,
  buildSpecTaskRules,
} from '@vibisual/shared';
import { planSpecTasks, specChainLinks, withSpecRules } from '../services/specTaskPlan.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type SpecDocRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerSpecDocRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: SpecDocRoutesDeps): void {
  // ─── §5.15 — 스펙 보드 (요구사항 → 수용 기준 → 작업 카드 → 실행) ───

  /** POST /api/spec-docs — 스펙 한 장을 캔버스에 놓는다. */
  app.post('/api/spec-docs', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        projectName?: unknown;
        x?: unknown;
        y?: unknown;
        width?: unknown;
        height?: unknown;
        title?: unknown;
        body?: unknown;
        items?: unknown;
      };
      if (typeof body.projectName !== 'string' || typeof body.x !== 'number' || typeof body.y !== 'number') {
        res.status(400).json({ ok: false, error: 'projectName, x, y required' });
        return;
      }
      const doc = graphManager.createSpecDoc({
        projectName: body.projectName,
        x: body.x,
        y: body.y,
        width: typeof body.width === 'number' ? body.width : SPEC_BUBBLE_DEFAULT_WIDTH,
        height: typeof body.height === 'number' ? body.height : SPEC_BUBBLE_DEFAULT_HEIGHT,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.body === 'string' ? { body: body.body } : {}),
        ...(Array.isArray(body.items)
          ? { items: body.items.filter((t): t is string => typeof t === 'string') }
          : {}),
      });
      if (!doc) {
        res.status(500).json({ ok: false, error: 'no project instance registered' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: doc });
    } catch (err) {
      logger.error('POST /api/spec-docs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PATCH /api/spec-docs/:id — 좌표·크기·제목·본문·수용 기준. 개정 번호는 서버가 판단해 올린다. */
  app.patch('/api/spec-docs/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      if (!graphManager.getSpecDoc(id)) {
        res.status(404).json({ ok: false, error: 'spec doc not found' });
        return;
      }
      const updated = graphManager.updateSpecDoc(id, (req.body ?? {}) as Partial<SpecDoc>);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'spec doc not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PATCH /api/spec-docs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/spec-docs/:id/items — 수용 기준 한 줄 추가. */
  app.post('/api/spec-docs/:id/items', (req, res) => {
    try {
      const id = req.params['id']!;
      const text = (req.body as { text?: unknown } | undefined)?.text;
      if (typeof text !== 'string' || !text.trim()) {
        res.status(400).json({ ok: false, error: 'text required' });
        return;
      }
      const updated = graphManager.addSpecItem(id, text.trim().slice(0, SPEC_ITEM_TEXT_MAX));
      if (!updated) {
        res.status(404).json({ ok: false, error: 'spec doc not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('POST /api/spec-docs/:id/items failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** DELETE /api/spec-docs/:id — 스펙만 지운다. 거기서 나온 작업 에이전트·Task Edge 는 남는다. */
  app.delete('/api/spec-docs/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      const doc = graphManager.getSpecDoc(id);
      if (!doc) {
        res.status(404).json({ ok: false, error: 'spec doc not found' });
        return;
      }
      if (doc.preservePinned === true) {
        res.status(409).json({ ok: false, error: 'spec doc preserved' });
        return;
      }
      graphManager.deleteSpecDoc(id);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/spec-docs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/spec-docs/:id/generate-tasks — 수용 기준 → 작업 카드.
   * 항목 하나당 기존 `createCustomAgent` 로 버블 한 장, 항목 순서대로 기존 Task Edge 로 사슬처럼 잇는다(새 스폰 경로·엣지 타입 ❌).
   * 살아 있는 카드가 붙은 항목은 건너뛰고(`itemIds` 를 주면 그 항목만), 카드 버블이 지워진 항목은 연결을 끊고 다시 만든다.
   * `regenerate` 면 그 카드의 규칙 속 스펙 섹션만 지금 스펙으로 바꾸고 개정 번호를 올린다 — 에이전트·대화·다른 규칙은 그대로(§5.15).
   */
  app.post('/api/spec-docs/:id/generate-tasks', (req, res) => {
    try {
      const id = req.params['id']!;
      const doc = graphManager.getSpecDoc(id);
      if (!doc) {
        res.status(404).json({ ok: false, error: 'spec doc not found' });
        return;
      }
      const body = (req.body ?? {}) as { itemIds?: unknown; regenerate?: unknown };
      const wanted = Array.isArray(body.itemIds)
        ? new Set(body.itemIds.filter((v): v is string => typeof v === 'string'))
        : null;
      const plan = planSpecTasks(doc.items, {
        wanted,
        regenerate: body.regenerate === true,
        agentExists: (agentId) => graphManager.hasLiveAgentId(agentId),
      });
      for (const itemId of plan.detach) graphManager.detachSpecTask(doc.id, itemId);

      const rulesFor = (itemId: string): string => {
        const index = doc.items.findIndex((it) => it.id === itemId);
        return buildSpecTaskRules({
          specTitle: doc.title || doc.id,
          specBody: doc.body,
          itemText: doc.items[index]?.text ?? '',
          itemIndex: index,
          itemTotal: doc.items.length,
        });
      };
      // 카드가 만족시킬 것은 rules 자동 섹션으로 얹는다(§7.9 와 같은 문법). 사람이 쓴 나머지 규칙은 보존.
      const putRules = (agentId: string, itemId: string): void => {
        const cfg = graphManager.getAgentConfig(agentId);
        if (cfg) graphManager.setAgentConfig(agentId, { ...cfg, rules: withSpecRules(cfg.rules, rulesFor(itemId)) });
      };

      const created: { itemId: string; agentId: string }[] = [];
      const refreshed: string[] = [];
      const agentByItem = new Map<string, string>();
      for (const step of plan.steps) {
        if (step.kind === 'keep') {
          agentByItem.set(step.itemId, step.agentId);
          continue;
        }
        if (step.kind === 'refresh') {
          putRules(step.agentId, step.itemId);
          const item = doc.items.find((it) => it.id === step.itemId);
          graphManager.attachSpecTask(doc.id, step.itemId, step.agentId, item?.taskSessionId ?? '');
          agentByItem.set(step.itemId, step.agentId);
          refreshed.push(step.itemId);
          continue;
        }
        const item = doc.items[step.index]!;
        const label = item.text.trim().slice(0, SPEC_TASK_LABEL_MAX) || `Spec ${step.index + 1}`;
        const agent = graphManager.createCustomAgent(
          label,
          { x: doc.x + doc.width + SPEC_TASK_OFFSET_X, y: doc.y + step.index * SPEC_TASK_GAP_Y },
          doc.projectName,
        );
        // 스펙 보드는 프로젝트 안에서만 사니 여기서 폴더가 없을 일은 없다 — 그래도 임시 폴더를
        // 지어내지 않는 규약(§4 온보딩 ③)이라 없으면 이 항목만 건너뛴다(사슬에서도 빠진다).
        if (!agent) continue;
        putRules(agent.id, item.id);
        graphManager.attachSpecTask(doc.id, item.id, agent.id, agent.path);
        agentByItem.set(item.id, agent.id);
        created.push({ itemId: item.id, agentId: agent.id });
      }

      // 새 카드의 앞뒤를 모두 잇는다 — 가운데를 다시 만들면 앞→새 와 새→뒤 둘 다. 이미 있는 쌍은 건너뛴다.
      // `delegationPolicy='auto'` 고정 — 기본값 strict 는 소스의 도구를 런타임에 박탈해(§7.9) 형제 카드끼리 서로를 무력화한다.
      const existingPairs = new Set(Object.values(graphManager.getTaskEdgesSnapshot()).map((e) => `${e.sourceAgentId}\u0000${e.targetAgentId}`));
      const edges: string[] = [];
      const labelOf = (agentId: string): string =>
        doc.items.find((it) => agentByItem.get(it.id) === agentId)?.text.trim().slice(0, SPEC_TASK_LABEL_MAX) ?? '';
      for (const link of specChainLinks(plan.steps, (step) => agentByItem.get(step.itemId) ?? null)) {
        if (existingPairs.has(`${link.source}\u0000${link.target}`)) continue;
        try {
          const edge = graphManager.createTaskEdge(link.source, link.target, labelOf(link.target), 'manual', null, { kind: 'command', delegationPolicy: 'auto' });
          edges.push(edge.id);
        } catch (err) {
          logger.warn('spec task edge skipped', err);
        }
      }

      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: graphManager.getSpecDoc(doc.id) ?? doc, created, refreshed, edges });
    } catch (err) {
      logger.error('POST /api/spec-docs/:id/generate-tasks failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
