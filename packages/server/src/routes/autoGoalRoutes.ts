/** 정독 게이트와 자동 목표(§5.11 · §5.5 #17-44). */
import type { Express } from 'express';
import { graphManager } from '../services/projectGraphManager.js';
import { normalizeSpecSettings } from '@vibisual/plugins';
import { SPEC_SCOPE_ORDER, withSpecReadingScope } from '@vibisual/shared';
import { AUTO_GOAL_SCOPE_ORDER, normalizeAutoGoalSettings, withAutoGoalDismissed, withAutoGoalScope, type AutoGoalScope } from '@vibisual/shared';
import { deleteAutoGoalSkill, getAutoGoalState, listAutoGoalSkills, readAutoGoalSkillBody } from '../services/autoGoalService.js';
import { mountAutoGoalLifecycleRoutes } from '../services/autoGoalLifecycleRoutes.js';
import type { SpecReadingScope, SpecReadingSettings } from '@vibisual/shared';
import { patchSpecReadingPreferences } from '../services/specReadingSettingsPatch.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type AutoGoalRoutesDeps = Pick<RouteContext, 'scheduleCheckpoint' | 'broadcastSnapshot'>;

export function registerAutoGoalRoutes(app: Express, { scheduleCheckpoint, broadcastSnapshot }: AutoGoalRoutesDeps): void {
  /*
   * §5.11 정독 게이트 — 설정 창구. 이 값은 호스트 소유라(체크포인트에 저장, 게이트가 훅·권한 경로에서 읽는다) 플러그인 REST(`/api/plugins/<id>/…`)가 아니라 여기다 — `verificationRuns`·`sessionLoops` 와 같은 축.
   * 저장소의 `.vibisual/spec.json`(팀이 git 으로 공유하는 기획 뿌리·경로 매핑)은 여기서 쓰지 않는다 — 화면 토글로 작업 트리를 건드리면 안 된다.
   * 이 창구는 이 기기의 선택(강도·면제·상한)만 저장하고, 판정은 파일이 바닥·이 값이 덮개다.
   */
  app.get('/api/spec-reading/settings', (req, res) => {
    try {
      const projectPath = typeof req.query['projectPath'] === 'string' ? req.query['projectPath'] : '';
      if (!projectPath) {
        res.status(400).json({ ok: false, error: 'projectPath required' });
        return;
      }
      res.json({ ok: true, settings: graphManager.getSpecReadingSettings(projectPath) ?? null });
    } catch (err) {
      logger.error('GET /api/spec-reading/settings failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/spec-reading/settings — 전량 교체(부분 페이로드 ❌ — 한 칸만 보내면 나머지가 조용히 기본값으로 강등된다, `agent-config` 와 같다).
   * 값 검증은 플러그인의 `normalizeSpecSettings` 하나 — 서버가 따로 검증하면 화면이 저장한 값과 게이트가 읽는 값이 갈린다.
   */
  app.put('/api/spec-reading/settings', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; settings?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      if (!projectPath || !body.settings || typeof body.settings !== 'object') {
        res.status(400).json({ ok: false, error: 'projectPath and settings required' });
        return;
      }
      const normalized = normalizeSpecSettings(body.settings as Partial<SpecReadingSettings>);
      const saved = graphManager.setSpecReadingSettings(projectPath, normalized);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('PUT /api/spec-reading/settings failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  // Preference controls send only their changed field. Reading and merging here are synchronous,
  // so a scope/waiver or another window's roots cannot be overwritten by an older UI snapshot.
  app.patch('/api/spec-reading/settings', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; settings?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const next = projectPath
        ? patchSpecReadingPreferences(graphManager.getSpecReadingSettings(projectPath), body.settings)
        : null;
      if (!next) {
        res.status(400).json({ ok: false, error: 'projectPath and a strength/roots patch required' });
        return;
      }
      const saved = graphManager.setSpecReadingSettings(projectPath, next);
      if (!saved) { res.status(404).json({ ok: false, error: 'project not loaded' }); return; }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('PATCH /api/spec-reading/settings failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** POST /api/spec-reading/waive — 절 하나를 면제한다(또는 되돌린다). 면제는 사용자만 — 이 창구는 화면에서만 불리고 에이전트에게 알려 주지 않는다(스스로 면제하면 게이트가 무의미). */
  app.post('/api/spec-reading/waive', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; unitId?: unknown; waived?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const unitId = typeof body.unitId === 'string' ? body.unitId.trim() : '';
      if (!projectPath || !unitId) {
        res.status(400).json({ ok: false, error: 'projectPath and unitId required' });
        return;
      }
      const current = graphManager.getSpecReadingSettings(projectPath) ?? normalizeSpecSettings({});
      const list = new Set(current.waived ?? []);
      if (body.waived === false) list.delete(unitId);
      else list.add(unitId);
      const next = normalizeSpecSettings({ ...current, waived: [...list] });
      const saved = graphManager.setSpecReadingSettings(projectPath, next);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/spec-reading/waive failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * POST /api/spec-reading/scope — §5.5 #17-44 ⑧ 켬/끔 3층을 한 칸만 갈아 끼운다.
   * `PUT /settings` 는 전량 교체라 팝오버가 그것으로 켜면 모르는 강도·면제·뿌리가 기본값으로 강등된다 — 여기서는 서버가 지금 값을 읽어 한 칸만 바꾼다.
   * `enabled: null` 은 그 칸을 지운다(위 층 상속) — `false` 와 다르다(그래야 "프로젝트는 켜고 이 세션만 끄기"가 된다).
   */
  app.post('/api/spec-reading/scope', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; scope?: unknown; id?: unknown; enabled?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const scope = body.scope as SpecReadingScope;
      if (!projectPath || !SPEC_SCOPE_ORDER.includes(scope)) {
        res.status(400).json({ ok: false, error: 'projectPath and scope required' });
        return;
      }
      // 에이전트·세션 층은 그 id 가 있어야 칸을 만든다 — 없으면 어느 칸을 켰는지 아무도 모르는 값이 남는다.
      const id = typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : null;
      if (scope !== 'project' && id === null) {
        res.status(400).json({ ok: false, error: 'id required for agent/session scope' });
        return;
      }
      const enabled = body.enabled === null ? null : body.enabled === true ? true : body.enabled === false ? false : undefined;
      if (enabled === undefined) {
        res.status(400).json({ ok: false, error: 'enabled must be true, false or null' });
        return;
      }
      const current = graphManager.getSpecReadingSettings(projectPath) ?? normalizeSpecSettings({});
      const next = normalizeSpecSettings(withSpecReadingScope(current, scope, id, enabled));
      const saved = graphManager.setSpecReadingSettings(projectPath, next);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      // 판정 메모는 저장된 설정을 지문으로 쓰므로 이 방송 한 번에 배지·뷰가 곧바로 새 값을 그린다.
      broadcastSnapshot();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/spec-reading/scope failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  // ─── §5.10 자동 목표 — 되풀이한 일을 스킬로 굳힌다 (기본 off · 3층) ───
  mountAutoGoalLifecycleRoutes(app, {
    resolveRoot: (requested) => graphManager.resolveAutoGoalRoot(requested),
    rootForAgent: (agentId) => {
      const root = graphManager.getProjectPathForAgent(agentId);
      return root ? graphManager.resolveAutoGoalRoot(root) : null;
    },
    ownsSession: (agentId, sessionId) => {
      const sub = subAgentManager.getSub(sessionId);
      if (sub) return sub.parentAgentId === agentId;
      // Internal scope overrides are keyed by sub.id; aliases must not bypass a disabled session.
      if (subAgentManager.findSubBySessionId(sessionId)) return false;
      return graphManager.findAgentIdBySession(sessionId) === agentId;
    },
    settings: (root) => graphManager.getAutoGoalSettings(root),
    material: (root) => graphManager.getAutoGoalMaterial(root),
    changed: () => { broadcastSnapshot(); },
  });
  // 창구가 넷인 이유는 정독(#17-44 ⑧(e))과 같다: 켬/끔은 전용 창구가 한 칸만 갈아 끼운다 — 전량 교체로 켜면 화면이 모르는 값(물린 후보 목록)이 조용히 기본값으로 강등된다.

  /**
   * GET /api/auto-goal/state — 이 자리에서 자동 목표가 무엇을 보고 있는가.
   * 꺼져 있으면 훑지 않는다 — 후보 0건·`observed` 0, 이미 지은 스킬 목록만 준다(껐다고 만든 것이 사라지면 안 된다).
   * 켜져 있으면 이 호출이 분석을 돌리고 문턱을 넘은 후보를 스킬로 굳힌다(쿨다운이 있어 창을 다시 열어도 다시 세지 않는다).
   */
  app.get('/api/auto-goal/state', (req, res) => {
    try {
      const projectPath = typeof req.query['projectPath'] === 'string' ? req.query['projectPath'] : '';
      if (!projectPath) {
        res.status(400).json({ ok: false, error: 'projectPath required' });
        return;
      }
      // 열려 있는 프로젝트만 연다 — 아무 경로나 적어 남의 폴더 절차를 읽어 가는 길을 막는다.
      const root = graphManager.resolveAutoGoalRoot(projectPath);
      if (!root) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      const agentId = typeof req.query['agentId'] === 'string' ? req.query['agentId'] : null;
      const subAgentId = typeof req.query['subAgentId'] === 'string' ? req.query['subAgentId'] : null;
      const settings = graphManager.getAutoGoalSettings(root);
      const material = graphManager.getAutoGoalMaterial(root);
      const state = getAutoGoalState(root, settings, { agentId, subAgentId }, material);
      res.json({ ok: true, state, settings: settings ?? null });
    } catch (err) {
      logger.error('GET /api/auto-goal/state failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** POST /api/auto-goal/scope — 켬/끔 3층을 한 칸만 갈아 끼운다(정독과 같은 규약). `enabled: null` 은 그 칸을 지운다(상속) — `false` 와 다르다. */
  app.post('/api/auto-goal/scope', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; scope?: unknown; id?: unknown; enabled?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const scope = body.scope as AutoGoalScope;
      if (!projectPath || !AUTO_GOAL_SCOPE_ORDER.includes(scope)) {
        res.status(400).json({ ok: false, error: 'projectPath and scope required' });
        return;
      }
      // 에이전트·세션 층은 그 id 가 있어야 칸을 만든다 — 없으면 어느 칸을 켰는지 아무도 모르는 값이 남는다.
      const id = typeof body.id === 'string' && body.id.trim() !== '' ? body.id.trim() : null;
      if (scope !== 'project' && id === null) {
        res.status(400).json({ ok: false, error: 'id required for agent/session scope' });
        return;
      }
      const enabled = body.enabled === null ? null : body.enabled === true ? true : body.enabled === false ? false : undefined;
      if (enabled === undefined) {
        res.status(400).json({ ok: false, error: 'enabled must be true, false or null' });
        return;
      }
      const current = graphManager.getAutoGoalSettings(projectPath) ?? {};
      const next = normalizeAutoGoalSettings(withAutoGoalScope(current, scope, id, enabled));
      const saved = graphManager.setAutoGoalSettings(projectPath, next);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/auto-goal/scope failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** POST /api/auto-goal/dismiss — 후보 하나를 물린다(또는 푼다). 지우지 않고 덮는다 — 계속 관찰돼도 제안만 멈춘다. 화면에서만 불린다(에이전트가 자기 제안을 물릴 수 있으면 무의미). */
  app.post('/api/auto-goal/dismiss', (req, res) => {
    try {
      const body = req.body as { projectPath?: unknown; candidateId?: unknown; dismissed?: unknown };
      const projectPath = typeof body.projectPath === 'string' ? body.projectPath : '';
      const candidateId = typeof body.candidateId === 'string' ? body.candidateId.trim() : '';
      if (!projectPath || !candidateId) {
        res.status(400).json({ ok: false, error: 'projectPath and candidateId required' });
        return;
      }
      const current = graphManager.getAutoGoalSettings(projectPath) ?? {};
      const next = normalizeAutoGoalSettings(withAutoGoalDismissed(current, candidateId, body.dismissed !== false));
      const saved = graphManager.setAutoGoalSettings(projectPath, next);
      if (!saved) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      scheduleCheckpoint();
      res.json({ ok: true, settings: saved });
    } catch (err) {
      logger.error('POST /api/auto-goal/dismiss failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /** GET /api/auto-goal/skills/:id — 굳어진 절차의 **본문 원문**(화면이 펼쳐 보일 때). */
  app.get('/api/auto-goal/skills/:id', (req, res) => {
    try {
      const projectPath = typeof req.query['projectPath'] === 'string' ? req.query['projectPath'] : '';
      const id = typeof req.params['id'] === 'string' ? req.params['id'] : '';
      if (!projectPath || !id) {
        res.status(400).json({ ok: false, error: 'projectPath and id required' });
        return;
      }
      const root = graphManager.resolveAutoGoalRoot(projectPath);
      if (!root) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      const body = readAutoGoalSkillBody(root, id);
      if (body === null) {
        res.status(404).json({ ok: false, error: 'skill not found' });
        return;
      }
      res.json({ ok: true, body });
    } catch (err) {
      logger.error('GET /api/auto-goal/skills/:id failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });

  /**
   * DELETE /api/auto-goal/skills/:id — 굳어진 절차 한 장을 지운다. 사용자만 지운다 — 자동 삭제 경로는 없다(총량은 `AUTO_GOAL_SKILL_BUDGET` 으로 묶고 넘치면 더 짓지 않을 뿐, §5.10).
   * 지운 절차는 함께 물려 둔다 — 안 그러면 다음 분석이 곧바로 다시 짓는다.
   */
  app.delete('/api/auto-goal/skills/:id', (req, res) => {
    try {
      const projectPath = typeof req.query['projectPath'] === 'string' ? req.query['projectPath'] : '';
      const id = typeof req.params['id'] === 'string' ? req.params['id'] : '';
      const candidateId = typeof req.query['candidateId'] === 'string' ? req.query['candidateId'] : '';
      if (!projectPath || !id) {
        res.status(400).json({ ok: false, error: 'projectPath and id required' });
        return;
      }
      const root = graphManager.resolveAutoGoalRoot(projectPath);
      if (!root) {
        res.status(404).json({ ok: false, error: 'project not loaded' });
        return;
      }
      const storedCandidateId = listAutoGoalSkills(root).find((skill) => skill.id === id)?.candidateId ?? candidateId;
      const removed = deleteAutoGoalSkill(root, id);
      if (storedCandidateId) {
        const current = graphManager.getAutoGoalSettings(root) ?? {};
        const next = normalizeAutoGoalSettings(withAutoGoalDismissed(current, storedCandidateId, true));
        graphManager.setAutoGoalSettings(root, next);
        scheduleCheckpoint();
      }
      broadcastSnapshot();
      res.json({ ok: true, removed });
    } catch (err) {
      logger.error('DELETE /api/auto-goal/skills/:id failed', err);
      res.status(500).json({ ok: false, error: 'Internal server error' });
    }
  });
}
