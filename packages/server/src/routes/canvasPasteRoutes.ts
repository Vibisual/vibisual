/** 캔버스에 붙여 넣기 — 새 id 로 다시 만든다. */
import type { Express } from 'express';
import { CANVAS_CLIPBOARD_SCHEMA_VERSION } from '@vibisual/shared';
import type { AgentConfig, RulesHistoryEntry, CanvasClipboardPayload, CanvasPasteResponse } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { writeCheckpoint } from '../services/statePersistence.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type CanvasPasteRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerCanvasPasteRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: CanvasPasteRoutesDeps): void {
  /**
   * §5.4 #29 — Canvas 복사·붙여넣기. 클라 localStorage 의 CanvasClipboardPayload + 대상 projectName + anchor(캔버스 좌표)를 받아 커스텀 에이전트/Task Edge/Comment Box 묶음을 새 ID 로 한 번에 복원한다.
   * 순서: 1) agents → createCustomAgent + setAgentConfig(oldId→newId 매핑) 2) taskEdges → createTaskEdge(returnFormat='both' 자매 엣지는 자동) 3) commentBoxes → childOldIds 매핑 후 createCommentBox 4) broadcastSnapshot + saveCheckpoint
   */
  app.post('/api/canvas/paste', (req, res) => {
    try {
      const body = req.body as {
        projectName?: string;
        anchor?: { x?: number; y?: number };
        payload?: CanvasClipboardPayload;
      };
      const projectName = body.projectName;
      const anchor = body.anchor;
      const payload = body.payload;
      if (typeof projectName !== 'string' || !projectName) {
        res.status(400).json({ ok: false, error: 'projectName required' });
        return;
      }
      if (!anchor || typeof anchor.x !== 'number' || typeof anchor.y !== 'number') {
        res.status(400).json({ ok: false, error: 'anchor {x,y} required' });
        return;
      }
      if (!payload || typeof payload !== 'object') {
        res.status(400).json({ ok: false, error: 'payload required' });
        return;
      }
      if (payload.schemaVersion !== CANVAS_CLIPBOARD_SCHEMA_VERSION) {
        res.status(400).json({ ok: false, error: `unsupported schemaVersion: ${String(payload.schemaVersion)}` });
        return;
      }
      if (!Array.isArray(payload.agents) || !Array.isArray(payload.taskEdges) || !Array.isArray(payload.commentBoxes)) {
        res.status(400).json({ ok: false, error: 'payload.agents/taskEdges/commentBoxes must be arrays' });
        return;
      }

      // (0) 대상 프로젝트가 stub 이면 먼저 hydrate — 미hydrate 인스턴스에 createCustomAgent 가
      //     primaryInstance 로 폴백되어 다른 프로젝트에 새 agent 가 생성되는 사고 방지.
      if (graphManager.isStubbed(projectName)) {
        const hydrateResult = graphManager.hydrateProject(projectName);
        if (!hydrateResult.ok && hydrateResult.reason !== 'already-hydrated') {
          logger.warn(`canvas/paste: hydrate failed for "${projectName}" — reason=${String(hydrateResult.reason)}`);
          res.status(400).json({ ok: false, error: `target project "${projectName}" not hydratable: ${String(hydrateResult.reason)}` });
          return;
        }
      }

      // 대상 프로젝트의 ProjectInfo 가 정말 등록되어 있는지 검증 — 없으면 createCustomAgent 가
      //     resolveProjectCwd 의 fallback(첫 번째 project) 로 빠져 sessionCwds 가 틀린 cwd 로 매핑됨 → 체크포인트에서 누락.
      const knownProjects = graphManager.getProjects();
      const isKnownProject = Object.values(knownProjects).some((p) => p.name === projectName);
      if (!isKnownProject) {
        logger.warn(`canvas/paste: target project "${projectName}" not registered in any hydrated instance`);
        res.status(400).json({ ok: false, error: `target project "${projectName}" is not registered (open the project tab first)` });
        return;
      }

      const anchorX = anchor.x;
      const anchorY = anchor.y;
      const idMap: CanvasPasteResponse['idMap'] = { agents: {}, edges: {}, commentBoxes: {} };

      // (1) 에이전트 복제
      for (const entry of payload.agents) {
        if (!entry || typeof entry.oldId !== 'string') continue;
        const rel = entry.relPosition ?? { x: 0, y: 0 };
        const position = {
          x: anchorX + (typeof rel.x === 'number' ? rel.x : 0),
          y: anchorY + (typeof rel.y === 'number' ? rel.y : 0),
        };
        const created = graphManager.createCustomAgent(entry.label ?? '', position, projectName);
        // 붙여넣기는 프로젝트를 고른 캔버스에서만 일어나지만, 임시 폴더를 지어내는 대신
        // 그 항목만 건너뛴다(§4 온보딩 ③) — idMap 에 안 들어가면 뒤 단계도 알아서 빠진다.
        if (!created) continue;
        idMap.agents[entry.oldId] = created.id;

        // AgentConfig 적용 — 클라이언트가 strip 했지만 서버에서도 rulesHistory 방어 제거.
        const cfg = entry.config;
        if (cfg && typeof cfg === 'object') {
          const safeConfig = { ...(cfg as AgentConfig) };
          if ('rulesHistory' in safeConfig) {
            delete (safeConfig as { rulesHistory?: RulesHistoryEntry[] }).rulesHistory;
          }
          graphManager.setAgentConfig(created.id, safeConfig);
        }
      }
      logger.info(`canvas/paste: project="${projectName}" anchor=(${anchorX},${anchorY}) agents=${payload.agents.length}->${Object.keys(idMap.agents).length} edges=${payload.taskEdges.length} boxes=${payload.commentBoxes.length}`);

      // (2) Task Edge 복제 — 양 끝이 idMap 에 모두 있을 때만 생성
      payload.taskEdges.forEach((edgeEntry, idx) => {
        if (!edgeEntry) return;
        const newSrc = idMap.agents[edgeEntry.sourceOldId];
        const newDst = idMap.agents[edgeEntry.targetOldId];
        if (!newSrc || !newDst) return;
        try {
          const created = graphManager.createTaskEdge(
            newSrc,
            newDst,
            typeof edgeEntry.command === 'string' ? edgeEntry.command : '',
            edgeEntry.forwardMode ?? 'manual',
            edgeEntry.templateId ?? null,
            {
              ...(edgeEntry.kind !== undefined && { kind: edgeEntry.kind }),
              ...(edgeEntry.messageFormat !== undefined && { messageFormat: edgeEntry.messageFormat }),
              ...(edgeEntry.messageSchema !== undefined && { messageSchema: edgeEntry.messageSchema }),
              ...(edgeEntry.returnFormat !== undefined && { returnFormat: edgeEntry.returnFormat }),
              ...(edgeEntry.timeoutMs !== undefined && { timeoutMs: edgeEntry.timeoutMs }),
              ...(edgeEntry.retryCount !== undefined && { retryCount: edgeEntry.retryCount }),
              ...(edgeEntry.cacheEnabled !== undefined && { cacheEnabled: edgeEntry.cacheEnabled }),
              ...(edgeEntry.priority !== undefined && { priority: edgeEntry.priority }),
              ...(edgeEntry.delegationPolicy !== undefined && { delegationPolicy: edgeEntry.delegationPolicy }),
              ...(edgeEntry.critiqueTiming !== undefined && { critiqueTiming: edgeEntry.critiqueTiming }),
              ...(edgeEntry.critiqueAuthority !== undefined && { critiqueAuthority: edgeEntry.critiqueAuthority }),
              ...(edgeEntry.maxReworkCount !== undefined && { maxReworkCount: edgeEntry.maxReworkCount }),
              ...(edgeEntry.commandMode !== undefined && { commandMode: edgeEntry.commandMode }),
            },
          );
          idMap.edges[String(idx)] = created.id;
        } catch (err) {
          logger.warn(`canvas/paste: skip edge ${edgeEntry.sourceOldId}->${edgeEntry.targetOldId}: ${String(err)}`);
        }
      });

      // (3) Comment Box 복제 — childOldIds 를 idMap.agents 로 매핑(매칭 없는 oldId 는 drop)
      payload.commentBoxes.forEach((boxEntry, idx) => {
        if (!boxEntry) return;
        const childNodeIds: string[] = [];
        if (Array.isArray(boxEntry.childOldIds)) {
          for (const oid of boxEntry.childOldIds) {
            const mapped = idMap.agents[oid];
            if (mapped) childNodeIds.push(mapped);
          }
        }
        const created = graphManager.createCommentBox({
          projectName,
          x: anchorX + (typeof boxEntry.relX === 'number' ? boxEntry.relX : 0),
          y: anchorY + (typeof boxEntry.relY === 'number' ? boxEntry.relY : 0),
          width: typeof boxEntry.width === 'number' ? boxEntry.width : 200,
          height: typeof boxEntry.height === 'number' ? boxEntry.height : 120,
          text: typeof boxEntry.text === 'string' ? boxEntry.text : '',
          ...(typeof boxEntry.color === 'string' && { color: boxEntry.color }),
          ...(typeof boxEntry.textColor === 'string' && { textColor: boxEntry.textColor }),
          ...(typeof boxEntry.fontSize === 'number' && { fontSize: boxEntry.fontSize }),
          ...(typeof boxEntry.opacity === 'number' && { opacity: boxEntry.opacity }),
          childNodeIds,
        });
        if (created) idMap.commentBoxes[String(idx)] = created.id;
      });

      broadcastSnapshot();
      saveCheckpoint();
      // 타깃 프로젝트 강제 영속화 — saveCheckpoint() 의 getProjectNames() 가 worktree-key 인스턴스를
      // 제외하거나 다른 필터로 타깃을 빼먹는 경우, paste 직후에는 새 에이전트가 디스크에 안 박힌 채
      // 다음 unload/restart 에서 사라진다. paste 결과는 무조건 타깃 체크포인트로 직접 flush.
      try {
        const cp = graphManager.toProjectCheckpoint(projectName);
        writeCheckpoint(cp);
      } catch (err) {
        logger.warn(`canvas/paste: direct flush failed for "${projectName}": ${err instanceof Error ? err.message : String(err)}`);
      }

      const response: CanvasPasteResponse = { ok: true, idMap };
      res.json(response);
    } catch (err) {
      logger.error('POST /api/canvas/paste failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });
}
