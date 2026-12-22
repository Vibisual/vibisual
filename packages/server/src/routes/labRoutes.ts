/** 랩 — 같은 일을 여러 조건으로 돌려 견준다(§5.18). */
import type { Express } from 'express';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AgentConfig } from '@vibisual/shared';
import { NO_PROJECT_FOLDER_ERROR } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import {
  LAB_BUBBLE_DEFAULT_HEIGHT,
  LAB_BUBBLE_DEFAULT_WIDTH,
  LAB_CARD_GAP_Y,
  LAB_CARD_OFFSET_X,
  LAB_VARIANT_LABEL_MAX,
  LAB_WORKTREE_PREFIX,
  buildLabVariantRules,
  DEFAULT_AGENT_CONFIG,
} from '@vibisual/shared';
import type { LabVariantConfig } from '@vibisual/shared';
import { buildLabTaskPrompt, parseLabAcceptanceCriteria } from '@vibisual/shared';
import { labPromotionConfig, mergeLabVariantConfig } from '../services/labVariant.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface LabRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'enqueueAgentCommand'> {
  readonly createWorktreeUnder: (input: {
    project?: string | undefined;
    name?: string | undefined;
    base?: string | undefined;
    x?: number | undefined;
    y?: number | undefined;
  }) => Promise<
    | { ok: true; name: string; branch: string; base: string; path: string; nodeId: string; parentPath: string }
    | { ok: false; status: number; error: string }
  >;
}

export function registerLabRoutes(app: Express, { broadcastSnapshot, saveCheckpoint, createWorktreeUnder, enqueueAgentCommand }: LabRoutesDeps): void {
  /** POST /api/lab-runs — 랩 한 장을 캔버스에 놓는다. */
  app.post('/api/lab-runs', (req, res) => {
    try {
      const body = (req.body ?? {}) as {
        projectName?: unknown; x?: unknown; y?: unknown; width?: unknown; height?: unknown;
        title?: unknown; task?: unknown; acceptanceCriteria?: unknown; baseAgentId?: unknown;
      };
      const acceptanceCriteria = body.acceptanceCriteria === undefined ? undefined : parseLabAcceptanceCriteria(body.acceptanceCriteria);
      if (acceptanceCriteria === null) {
        res.status(400).json({ ok: false, error: 'invalid acceptanceCriteria' });
        return;
      }
      const projectName = typeof body.projectName === 'string' && body.projectName
        ? body.projectName
        : graphManager.getPrimaryProject()?.name;
      if (!projectName) {
        res.status(400).json({ ok: false, error: 'no project' });
        return;
      }
      const run = graphManager.createLabRun({
        projectName,
        x: typeof body.x === 'number' ? body.x : 0,
        y: typeof body.y === 'number' ? body.y : 0,
        width: typeof body.width === 'number' ? body.width : LAB_BUBBLE_DEFAULT_WIDTH,
        height: typeof body.height === 'number' ? body.height : LAB_BUBBLE_DEFAULT_HEIGHT,
        ...(typeof body.title === 'string' ? { title: body.title } : {}),
        ...(typeof body.task === 'string' ? { task: body.task } : {}),
        ...(acceptanceCriteria ? { acceptanceCriteria } : {}),
        ...(typeof body.baseAgentId === 'string' ? { baseAgentId: body.baseAgentId } : {}),
      });
      if (!run) {
        res.status(404).json({ ok: false, error: 'project instance not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: run });
    } catch (err) {
      logger.error('POST /api/lab-runs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PATCH /api/lab-runs/:id — 좌표·크기·제목·과제·기준 에이전트. 도는 중에는 과제가 잠긴다. */
  app.patch('/api/lab-runs/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as Record<string, never>;
      const acceptanceCriteria = body.acceptanceCriteria === undefined ? undefined : parseLabAcceptanceCriteria(body.acceptanceCriteria);
      if (acceptanceCriteria === null) {
        res.status(400).json({ ok: false, error: 'invalid acceptanceCriteria' });
        return;
      }
      const updated = graphManager.updateLabRun(id, { ...body, ...(acceptanceCriteria ? { acceptanceCriteria } : {}) });
      if (!updated) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PATCH /api/lab-runs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** PUT /api/lab-runs/:id/variants — 변형 목록 통째 교체(이미 측정된 결과는 지킨다). */
  app.put('/api/lab-runs/:id/variants', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as { variants?: unknown };
      if (!Array.isArray(body.variants)) {
        res.status(400).json({ ok: false, error: 'variants must be an array' });
        return;
      }
      const updated = graphManager.setLabVariants(
        id,
        body.variants as { id?: string; label?: string; config?: LabVariantConfig }[],
      );
      if (!updated) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('PUT /api/lab-runs/:id/variants failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** POST /api/lab-runs/:id/variants — 변형 한 벌 추가. 상한(LAB_MAX_VARIANTS)을 넘으면 409. */
  app.post('/api/lab-runs/:id/variants', (req, res) => {
    try {
      const id = req.params['id']!;
      const body = (req.body ?? {}) as { label?: unknown; config?: unknown };
      const run = graphManager.getLabRun(id);
      if (!run) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      const label = typeof body.label === 'string' && body.label.trim()
        ? body.label.trim()
        : `V${run.variants.length + 1}`;
      const updated = graphManager.addLabVariant(id, label, (body.config ?? {}) as LabVariantConfig);
      if (!updated) {
        res.status(409).json({ ok: false, error: 'variant limit reached' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('POST /api/lab-runs/:id/variants failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** DELETE /api/lab-runs/:id/variants/:vid — 표에서 한 줄을 뺀다(만들어진 카드·워크트리는 남는다). */
  app.delete('/api/lab-runs/:id/variants/:vid', (req, res) => {
    try {
      const updated = graphManager.removeLabVariant(req.params['id']!, req.params['vid']!);
      if (!updated) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, data: updated });
    } catch (err) {
      logger.error('DELETE /api/lab-runs/:id/variants failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * POST /api/lab-runs/:id/start — 변형마다 워크트리 + 카드 + 과제 발사.
   * 새 스폰 경로 ❌ — 격리는 `createWorktreeUnder`(라우트와 같은 함수), 카드는 `createCustomAgent` + `setAgentConfig`, 발사는 기존 명령 큐(`enqueueAgentCommand`).
   * 변형 하나가 실패해도 나머지는 계속 돈다(그 줄만 `failed`).
   */
  app.post('/api/lab-runs/:id/start', (req, res) => {
    void (async () => {
      try {
        const id = req.params['id']!;
        const run = graphManager.getLabRun(id);
        if (!run) {
          res.status(404).json({ ok: false, error: 'lab run not found' });
          return;
        }
        const task = run.task.trim();
        if (!task) {
          res.status(400).json({ ok: false, error: 'task is empty' });
          return;
        }
        const body = (req.body ?? {}) as { variantIds?: unknown };
        const wanted = Array.isArray(body.variantIds)
          ? new Set(body.variantIds.filter((v): v is string => typeof v === 'string'))
          : null;
        // 이미 도는 변형은 다시 쏘지 않는다 — 같은 워크트리에 두 벌이 겹치면 표가 무의미해진다.
        const targets = run.variants.flatMap((variant) => {
          if (wanted && !wanted.has(variant.id)) return [];
          const commandId = `cmd-lab-${randomUUID()}`;
          return graphManager.prepareLabVariant(id, variant.id, commandId) ? [{ variant, commandId }] : [];
        });
        if (targets.length === 0) {
          res.status(400).json({ ok: false, error: 'no runnable variants' });
          return;
        }

        // 기준 설정 — 지정된 에이전트가 있으면 그 설정 전량, 없으면 새 카드의 기본 설정을 그대로 쓴다.
        const baseCfg = run.baseAgentId ? graphManager.getAgentConfig(run.baseAgentId) : undefined;
        const started: { variantId: string; agentId: string; worktree: string }[] = [];
        const failed: { variantId: string; error: string }[] = [];

        broadcastSnapshot();
        saveCheckpoint();
        const prompt = buildLabTaskPrompt(task, run.acceptanceCriteria ?? []);
        for (const [index, { variant, commandId }] of targets.entries()) {
          try {
            const testedConfig = variant.result?.testedConfig;
            if (!testedConfig) throw new Error('Lab variant preparation is missing');
            const suffix = `${run.id.slice(-6)}-${index + 1}`;
            const wt = await createWorktreeUnder({
              project: run.projectName,
              name: `${LAB_WORKTREE_PREFIX}-${suffix}`,
            });
            if (!wt.ok) {
              throw new Error(wt.error);
            }
            const wtProjectName = path.basename(wt.path);
            const label = `${run.title.trim() || 'Lab'} · ${variant.label}`.slice(0, LAB_VARIANT_LABEL_MAX + 20);
            const agent = graphManager.createCustomAgent(
              label,
              { x: run.x + run.width + LAB_CARD_OFFSET_X, y: run.y + index * LAB_CARD_GAP_Y },
              wtProjectName,
            );
            // 방금 만든 워크트리가 인스턴스로 안 잡히면 카드를 만들 자리가 없다 — 바로 위 워크트리
            // 실패와 **같은 모양으로** 신고한다(조용히 건너뛰면 변형 하나가 이유 없이 빠진다).
            if (!agent) {
              throw new Error(NO_PROJECT_FOLDER_ERROR);
            }

            // 설정 — 기준 config 전량 스프레드 위에 변형 축만. 부분 페이로드 저장 ❌(실측된 함정).
            const current = graphManager.getAgentConfig(agent.id);
            const base: AgentConfig = { ...(current ?? DEFAULT_AGENT_CONFIG), ...(baseCfg ?? {}) };
            const rules = buildLabVariantRules({
              labTitle: run.title.trim() || run.id,
              variantLabel: variant.label,
              variantIndex: index,
              variantTotal: targets.length,
              ...(testedConfig.rulesAppend ? { rulesAppend: testedConfig.rulesAppend } : {}),
            });
            graphManager.setAgentConfig(agent.id, mergeLabVariantConfig(base, { config: testedConfig }, rules));

            const attached = graphManager.attachLabVariantRun(run.id, variant.id, {
              commandId,
              agentId: agent.id,
              sessionId: agent.path,
              worktreeProjectName: wtProjectName,
              worktreePath: wt.path,
              branch: wt.branch,
              startedAt: Date.now(),
            });
            if (!attached) throw new Error('Lab variant is no longer pending');
            if (!enqueueAgentCommand(agent.id, prompt, 'lab', undefined, commandId)) throw new Error('Could not queue the lab task');
            started.push({ variantId: variant.id, agentId: agent.id, worktree: wtProjectName });
          } catch (err) {
            const error = err instanceof Error ? err.message : String(err);
            graphManager.finishLabVariant(run.id, variant.id, { status: 'failed', commandId, error });
            failed.push({ variantId: variant.id, error });
          }
        }

        broadcastSnapshot();
        saveCheckpoint();
        logger.info(`[agent-lab] started run=${run.id} variants=${started.length} failed=${failed.length}`);
        res.json({ ok: true, data: graphManager.getLabRun(run.id) ?? run, started, failed });
      } catch (err) {
        logger.error('POST /api/lab-runs/:id/start failed', err);
        res.status(500).json({ ok: false, error: 'internal error' });
      }
    })();
  });

  /**
   * POST /api/lab-runs/:id/variants/:vid/promote — 이긴 설정을 그 에이전트의 기본값으로(대상은 `targetAgentId`, 없으면 랩의 기준 에이전트).
   * 현재 config 전량을 스프레드한 뒤 바꾼 축만 덮는다. 자동 규칙 블록은 얹지 않는다 — 승격은 설정을 옮기는 것이지 그 카드를 랩 변형으로 만드는 것이 아니다.
   */
  app.post('/api/lab-runs/:id/variants/:vid/promote', (req, res) => {
    try {
      const id = req.params['id']!;
      const vid = req.params['vid']!;
      const run = graphManager.getLabRun(id);
      if (!run) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      const variant = run.variants.find((v) => v.id === vid);
      if (!variant) {
        res.status(404).json({ ok: false, error: 'variant not found' });
        return;
      }
      const body = (req.body ?? {}) as { targetAgentId?: unknown };
      const targetAgentId = typeof body.targetAgentId === 'string' && body.targetAgentId
        ? body.targetAgentId
        : run.baseAgentId;
      if (!targetAgentId) {
        res.status(400).json({ ok: false, error: 'no target agent (set baseAgentId or pass targetAgentId)' });
        return;
      }
      const current = graphManager.getAgentConfig(targetAgentId);
      if (!current) {
        res.status(404).json({ ok: false, error: 'target agent config not found' });
        return;
      }
      const config = labPromotionConfig(current, variant.result);
      if (!config) {
        res.status(409).json({ ok: false, error: 'variant has not passed its acceptance checks' });
        return;
      }
      graphManager.setAgentConfig(targetAgentId, config);
      const updated = graphManager.markLabPromoted(id, vid);
      broadcastSnapshot();
      saveCheckpoint();
      logger.info(`[agent-lab] promoted run=${id} variant=${variant.label} -> agent=${targetAgentId}`);
      res.json({ ok: true, data: updated ?? run, targetAgentId });
    } catch (err) {
      logger.error('POST /api/lab-runs/:id/variants/:vid/promote failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** DELETE /api/lab-runs/:id — 랩만 지운다. 변형이 만든 카드·워크트리는 남는다. */
  app.delete('/api/lab-runs/:id', (req, res) => {
    try {
      const id = req.params['id']!;
      const run = graphManager.getLabRun(id);
      if (!run) {
        res.status(404).json({ ok: false, error: 'lab run not found' });
        return;
      }
      if (!graphManager.deleteLabRun(id)) {
        res.status(409).json({ ok: false, error: 'lab run is preserve-pinned' });
        return;
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('DELETE /api/lab-runs failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
