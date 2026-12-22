/** 세션 목표 · 단계 · 그림 종류 · 반복 행동 핀(§5.5 #17-17). */
import type { Express } from 'express';
import { SESSION_GOAL_TEXT_MAX } from '@vibisual/shared';
import type { SessionGoalStatus, SessionGoalProgressSource, SessionGoalStepStatus } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import { subAgentOwnerGuard } from '../services/subAgentOwnerGuard.js';
import type { RouteContext } from './routeContext.js';

interface SessionGoalRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'> {
  readonly parseGoalSteps: (raw: unknown[]) => { text: string; status?: SessionGoalStepStatus; kind?: string; confidence?: 'high' | 'low'; parallel?: boolean }[];
}

export function registerSessionGoalRoutes(app: Express, { parseGoalSteps, broadcastSnapshot, saveCheckpoint }: SessionGoalRoutesDeps): void {
  /**
   * §5.5 #17-17 — PUT /api/session-goal/:agentId/:subId — 세션 목표 저장(생성·수정·상태 변경).
   * body: `{ text, status? }`. 문장이 실제로 바뀌면 서버가 `revision++` 으로 plan 자동 폴백을 다시 연다(#17-17 ③).
   * 진행률·이력은 보존한다(문장 다듬기 ≠ 진행 되감기). loopback 허용 목록에는 올리지 않는다(목표는 사용자 것).
   */
  app.put('/api/session-goal/:agentId/:subId', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    const body = (req.body ?? {}) as { text?: string; status?: string; steps?: unknown };

    // 이미 목표가 있으면 text 는 선택(상태만 바꾸는 저장이 문장을 다시 실어 보낼 필요 없게).
    const existing = graphManager.getSessionGoal(subId);
    const text = typeof body.text === 'string' ? body.text.trim() : (existing?.text ?? '');
    if (!text) {
      res.status(400).json({ error: 'text required' });
      return;
    }
    if (!subAgentManager.getSub(subId)) {
      res.status(404).json({ error: 'session not found' });
      return;
    }

    const status: SessionGoalStatus =
      body.status === 'achieved' || body.status === 'abandoned' ? body.status : 'active';
    const goal = graphManager.setSessionGoal({
      agentId,
      subAgentId: subId,
      text: text.slice(0, SESSION_GOAL_TEXT_MAX),
      status,
      ...(Array.isArray(body.steps) ? { steps: parseGoalSteps(body.steps) } : {}),
      // 이 문은 사이드바(사용자)만 쓴다 — 문장을 고쳤다면 그 순간부터 세션 자동 교체를 멈춘다(⑧).
      authoredBy: 'user',
    });
    if (!goal) {
      res.status(404).json({ error: 'agent not found' });
      return;
    }

    logger.info(`[session-goal] saved agent=${agentId} sub=${subId} rev=${goal.revision} status=${status}`);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, goal });
  });

  /**
   * §5.5 #17-17 — 진행률 갱신. 호출자 둘: 에이전트(loopback, 토큰 필수 — 화이트리스트에 오르는 유일한 목표 경로) ·
   * 패널의 사용자(렌더러 in-process, `source:'user'`). 우선순위는 서버(ProjectGraph)가 정한다.
   */
  app.post('/api/session-goal/:agentId/:subId/progress', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    const body = (req.body ?? {}) as { percent?: number; note?: string; steps?: unknown; goal?: string; source?: string };

    const hasSteps = Array.isArray(body.steps);
    const hasPercent = typeof body.percent === 'number' && Number.isFinite(body.percent);
    const hasGoal = typeof body.goal === 'string' && body.goal.trim().length > 0;
    if (!hasSteps && !hasPercent && !hasGoal) {
      res.status(400).json({ error: 'steps (array), percent (number) or goal (string) required' });
      return;
    }
    const existing = graphManager.getSessionGoal(subId);
    if (!existing || existing.agentId !== agentId) {
      res.status(404).json({ error: 'goal not found' });
      return;
    }

    // 'plan' 은 훅 경로 전용(자동 폴백) — 외부에서 사칭하지 못하게 여기선 agent/user 만 받는다.
    const source: SessionGoalProgressSource = body.source === 'user' ? 'user' : 'agent';
    const goal = graphManager.noteSessionGoalProgress(subId, {
      ...(hasPercent ? { percent: body.percent } : {}),
      ...(hasSteps ? { steps: parseGoalSteps(body.steps as unknown[]) } : {}),
      ...(hasGoal ? { goal: body.goal } : {}),
      ...(typeof body.note === 'string' ? { note: body.note } : {}),
      source,
    });

    logger.info(`[session-goal] progress agent=${agentId} sub=${subId} ${goal?.percent ?? existing.percent}% src=${source}`);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, goal: goal ?? existing });
  });

  /** §5.5 #17-17 — 목표 해제. 없는 목표여도 200(멱등). */
  app.delete('/api/session-goal/:agentId/:subId', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { subId } = req.params;
    graphManager.deleteSessionGoal(subId);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  // §5.5 #17-17 ⑪ 단계 지도 REST — `/steps` 는 loopback 화이트리스트 밖이다(⑪(d)): 끼워 넣기는 사용자만, 에이전트는 `/progress` 로만 갱신한다(⑤).

  /**
   * ⑪(d) — 사용자가 단계 목록을 통째로 다시 세운다.
   * ⑲ — 새 본문만 `authoredBy='user'`(다음 턴 세션 계획이 못 지운다 — 주입 블록의 "지울 수 없다" 근거). 재사용분은 원래 주인을 지킨다 —
   * 순서 바꾸기도 이 문으로 오므로 전부 user 로 박으면 에이전트 단계가 모두 불멸이 된다.
   */
  app.put('/api/session-goal/:agentId/:subId/steps', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { subId } = req.params;
    const raw = Array.isArray(req.body?.steps) ? req.body.steps : null;
    if (!raw) return res.status(400).json({ error: 'steps array required' });
    const goal = graphManager.setUserGoalSteps(subId, raw);
    if (!goal) return res.status(404).json({ error: 'goal not found' });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, goal });
  });

  /**
   * ⑪(i) — 한 단계의 종류만 바꾼다. `/steps` 와 일부러 가른 문 — 그쪽은 소유를 사용자로 옮기고, 종류 고르기는 소유를 옮기지 않는다.
   * `kind` 를 비우면 중립 점으로. loopback 화이트리스트 밖(고르는 것은 사용자).
   */
  app.put('/api/session-goal/:agentId/:subId/steps/:stepId/kind', subAgentOwnerGuard<{ agentId: string; subId: string; stepId: string }>((id) => subAgentManager.getSub(id)), (req, res) => {
    const { subId, stepId } = req.params;
    const raw = req.body?.kind;
    const kind = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    const goal = graphManager.setGoalStepKind(subId, stepId, kind);
    if (!goal) return res.status(404).json({ error: 'step not found' });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, goal });
  });

  /** ⑪(a)(b) — 종류 카드 생성·수정. 에이전트가 새 종류를 만들 때도 이 문으로 온다(글리프는 `sanitizeGlyphPath` 통과분만). */
  app.put('/api/visual-kind/:key', (req, res) => {
    const card = graphManager.upsertVisualKind({
      key: req.params.key,
      label: typeof req.body?.label === 'string' ? req.body.label : undefined,
      glyph: typeof req.body?.glyph === 'string' ? req.body.glyph : undefined,
      color: typeof req.body?.color === 'string' ? req.body.color : undefined,
      // ⑪(i) — 무대 세 칸. 검증(경로 문법·골격 목록·길이)은 전부 ProjectGraph 가 한다 —
      //   여기서 한 번 더 거르면 규칙이 두 벌이 되어 한쪽만 고쳐지는 날이 온다.
      scene: req.body?.scene,
      surface: req.body?.surface,
      blurb: req.body?.blurb,
      // ⑪(m) — 밑그림 이름. 안 낸 칸만 채우므로 여기서도 검증 없이 그대로 넘긴다.
      from: req.body?.from,
    });
    if (!card) return res.status(400).json({ error: 'invalid key' });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, card });
  });

  /** ⑪(c) — POST /api/visual-kind/:key/pin — 고정·해제(고정한 카드는 시들지 않는다). */
  app.post('/api/visual-kind/:key/pin', (req, res) => {
    const card = graphManager.setVisualKindPinned(req.params.key, req.body?.pinned !== false);
    if (!card) return res.status(404).json({ error: 'kind not found' });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, card });
  });

  /** ⑪(c) — POST /api/visual-kind/:key/trash — 휴지통으로 보내거나 꺼낸다(씨앗은 버려지지 않는다). */
  app.post('/api/visual-kind/:key/trash', (req, res) => {
    const card = graphManager.setVisualKindTrashed(req.params.key, req.body?.trashed !== false);
    if (!card) return res.status(404).json({ error: 'kind not found' });
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, card });
  });

  /** §5.5 #17-17 ⑫(b) — 팔레트 한 칸 고정·해제. 목록을 고치는 문은 없다 — 목록은 배운 것에서 파생돼 자주 쓰면 오르고 안 쓰면 내려간다(⑫(a)). */
  app.post('/api/goal-action/pin', (req, res) => {
    const id = typeof req.body?.id === 'string' ? req.body.id.trim() : '';
    if (!id) return res.status(400).json({ error: 'id required' });
    const pinned = graphManager.setGoalActionPinned(id, req.body?.pinned !== false);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, id, pinned });
  });
}
