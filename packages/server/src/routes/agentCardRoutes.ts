/** 에이전트가 묻고 신고하는 창구 — 질문 · 완료 · 검토 · 목록 · 압축 · 되찾기(§4). */
import type { Express } from 'express';
import { randomUUID } from 'node:crypto';
import type {
  WSMessage,
  AskUserQuestionDecision,
  AskUserQuestionAnswer,
  AskUserQuestionOption,
  AskUserQuestionItem,
  AskUserQuestionToolInput,
  AgentReport,
  AgentQuestions,
  AgentQuestionItem,
  AgentReview,
  AgentList,
} from '@vibisual/shared';
import { isTeamReviewLocation } from '@vibisual/shared';
import { reportedReviewFields } from '../services/reviewEvidence.js';
import { permissionBroker } from '../services/permissionBroker.js';
import { askUserQuestionBroker } from '../services/askUserQuestionBroker.js';
import {
  PREVIEW_CONTROL_PATH,
  PREVIEW_CONTROL_PRESENCE_PATH,
  PREVIEW_CONTROL_REPLY_PATH,
  normalizePreviewControlInput,
  normalizePreviewPresence,
  describePreviewTargets,
  type PreviewControlReply,
} from '@vibisual/shared';
import { BUBBLE_COLORS, LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { SESSION_LEDGER_ENDPOINT, SESSION_RECALL_ENDPOINT } from '@vibisual/shared';
import { SessionRecallService } from '../services/sessionRecall.js';
import { resolveLedgerLineage } from '../services/sessionLedger.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { HOST_PLATFORM } from '../services/pathKey.js';
import { logger } from '../logger.js';
import { subAgentBodyOwnerGuard } from '../services/subAgentOwnerGuard.js';
import { previewControlBroker } from '../services/serverSingletons.js';
import type { RouteContext } from './routeContext.js';

interface AgentCardRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'scheduleCheckpoint'> {
  readonly compactRequestedSubs: Set<string>;
  readonly captureReviewEvidence: (agentId: string, subAgentId?: string, turnId?: string, reported?: string[], previous?: AgentReview['evidence']) => NonNullable<AgentReview['evidence']>;
}

export function registerAgentCardRoutes(app: Express, { broadcastSnapshot, compactRequestedSubs, saveCheckpoint, scheduleCheckpoint, captureReviewEvidence }: AgentCardRoutesDeps): void {
  /** §5.3 #12-1 — GET /api/permission-pending — 클라 재연결 때 대기 중인 권한 요청 복구용. */
  app.get('/api/permission-pending', (_req, res) => {
    try {
      res.json({ ok: true, pending: permissionBroker.listPending() });
    } catch (err) {
      logger.error('GET /api/permission-pending failed', err);
      res.status(500).json({ ok: false, pending: [] });
    }
  });

  /**
   * §5.3 #12-2 — POST /api/ask-user-question — PreToolUse 훅이 `tool_name === 'AskUserQuestion'` 에서 동기 호출.
   * 커스텀 에이전트면 broker 큐잉 → 사용자 응답 또는 60s 타임아웃까지 대기. 응답 `{ decision: 'answer' | 'timeout' | 'reject', selectedLabels: string[], note?: string }`.
   * 훅은 이 결과를 `permissionDecisionReason` 으로 합성해 모델 transcript 에 닿게 한다.
   */
  app.post('/api/ask-user-question', async (req, res) => {
    try {
      interface Body {
        sessionId?: string;
        subAgentId?: string;
        parentAgentId?: string;
        toolInput?: Record<string, unknown>;
      }
      const body = (req.body ?? {}) as Body;
      const rawInput = (body.toolInput ?? {}) as Partial<AskUserQuestionToolInput>;

      // 1) 관할 에이전트 resolve.
      let agentId: string | null = body.parentAgentId ?? null;
      if (!agentId && typeof body.sessionId === 'string') {
        agentId = graphManager.findAgentIdBySession(body.sessionId);
      }
      if (!agentId) {
        res.json({ ok: true, decision: 'reject', reason: 'not-managed', selectedLabels: [] });
        return;
      }

      // 2) 커스텀 에이전트 가드(view-only 제외) — §5.3 #12-1 과 같은 패턴.
      const agentNode = graphManager.findSnapshotAgent(agentId);
      if (!agentNode || !agentNode.customCreated) {
        res.json({ ok: true, decision: 'reject', reason: 'view-only-agent', selectedLabels: [] });
        return;
      }

      // 3) toolInput 유효성 — claude-code v2.1.145+ 스키마는 `questions: AskUserQuestionItem[]`. CLI 처럼 모든 질문을 차례로 — 한 카드에 step 으로 묶어 답한다.
      const questionsRaw = Array.isArray(rawInput.questions) ? rawInput.questions : [];
      const items: AskUserQuestionItem[] = questionsRaw
        .map((q): AskUserQuestionItem | null => {
          if (!q || typeof q !== 'object') return null;
          const qq = q as Partial<AskUserQuestionItem>;
          const question = typeof qq.question === 'string' ? qq.question : '';
          const optionsRaw = Array.isArray(qq.options) ? qq.options : [];
          const options: AskUserQuestionOption[] = optionsRaw
            .filter((o): o is AskUserQuestionOption => !!o && typeof (o as AskUserQuestionOption).label === 'string')
            .map((o) => ({
              label: o.label,
              description: typeof o.description === 'string' && o.description ? o.description : undefined,
            }))
            .slice(0, 4);
          if (!question || options.length === 0) return null;
          const item: AskUserQuestionItem = {
            question,
            multiSelect: qq.multiSelect === true,
            options,
          };
          if (typeof qq.header === 'string' && qq.header) item.header = qq.header;
          return item;
        })
        .filter((q): q is AskUserQuestionItem => q !== null);
      if (items.length === 0) {
        res.json({ ok: true, decision: 'reject', reason: 'invalid-input', answers: [] });
        return;
      }

      // 4) UI 메타 stamp.
      const config = graphManager.getAgentConfig(agentId);
      const agentLabel = agentNode.label ?? agentId;
      const agentColor = config?.color ?? BUBBLE_COLORS.agent;
      const projectName = graphManager.getAgentProjectName(agentId) ?? '';

      // §5.3 #12-1 — 훅 hold 중 "블록된 활성"으로 고정.
      graphManager.setPermissionWaiting(agentId, true);
      broadcastSnapshot();
      let decision: AskUserQuestionDecision;
      try {
        decision = await askUserQuestionBroker.request({
          agentId,
          subAgentId: typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined,
          agentLabel,
          agentColor,
          projectName,
          items,
        });
      } finally {
        graphManager.setPermissionWaiting(agentId, false);
        broadcastSnapshot();
      }

      // 훅이 reason 합성에 사용할 수 있게 items 의 question 본문과 answers 를 함께 회신.
      // 모델 transcript 도달은 hook handler 에서 단일 reason 문자열로 포매팅.
      const answersOut = items.map((item, i) => {
        const ans = decision.answers[i];
        return {
          question: item.question,
          selectedLabels: ans?.selectedLabels ?? [],
          note: ans?.note,
        };
      });
      res.json({
        ok: true,
        decision: decision.reason === 'timeout' ? 'timeout' : 'answer',
        answers: answersOut,
      });
    } catch (err) {
      logger.error('POST /api/ask-user-question failed', err);
      res.status(500).json({ ok: false, decision: 'reject', reason: 'internal-error', selectedLabels: [] });
    }
  });

  /** §5.3 #12-2 — POST /api/ask-user-question/decide — 클라 IDE 카드의 Send. broker pending 해제. */
  app.post('/api/ask-user-question/decide', (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AskUserQuestionDecision>;
      if (typeof body.requestId !== 'string' || !Array.isArray(body.answers)) {
        res.status(400).json({ ok: false, error: 'invalid payload' });
        return;
      }
      const answers: AskUserQuestionAnswer[] = body.answers
        .map((a) => {
          if (!a || typeof a !== 'object') return null;
          const aa = a as Partial<AskUserQuestionAnswer>;
          const labels = Array.isArray(aa.selectedLabels)
            ? aa.selectedLabels.filter((s): s is string => typeof s === 'string')
            : [];
          const ans: AskUserQuestionAnswer = { selectedLabels: labels };
          if (typeof aa.note === 'string' && aa.note) ans.note = aa.note;
          return ans;
        })
        .filter((a): a is AskUserQuestionAnswer => a !== null);
      const resolved = askUserQuestionBroker.resolve({
        requestId: body.requestId,
        answers,
        reason: 'user',
      });
      if (!resolved) {
        res.status(404).json({ ok: false, error: 'request not found (possibly timed out)' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/ask-user-question/decide failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §5.3 #12-2 — GET /api/ask-user-question/pending — 클라 재연결 때 대기 중 질문 복구용. */
  app.get('/api/ask-user-question/pending', (_req, res) => {
    try {
      res.json({ ok: true, pending: askUserQuestionBroker.listPending() });
    } catch (err) {
      logger.error('GET /api/ask-user-question/pending failed', err);
      res.status(500).json({ ok: false, pending: [] });
    }
  });

  /**
   * §4 (CLI 사양 추종) — POST /api/agent-compact — `agentCanCompact` 를 켠 에이전트가 일하는 도중 "이제 접자"고 신고하는 창구.
   * 그 세션엔 자기 턴이 돌고 있어 바로 못 쏘므로 대기표에만 적고, 턴이 끝나는 자리에서 `maybeCompactAfterTurn` 이 큐에 `/compact` 를 얹는다(작업이 잘리지 않는다). Set 이라 여러 번 불러도 한 번.
   * 카드 5경로와 같은 loopback ingress(127.0.0.1 바인드 + 토큰)라 §10 의 'HTTP/REST API 외부 노출'이 아니다. 실패해도 에이전트 일에는 영향이 없다.
   */
  app.post('/api/agent-compact', (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; reason?: unknown };
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId.trim() : '';
      if (!subAgentId) {
        res.status(400).json({ ok: false, error: 'subAgentId required' });
        return;
      }
      const sub = subAgentManager.getSub(subAgentId);
      if (!sub) {
        res.status(404).json({ ok: false, error: 'unknown subAgentId' });
        return;
      }
      // 켜지 않은 에이전트의 요청은 받지 않는다 — 안내를 안 실은 에이전트가 부를 리 없고,
      //   설정을 끈 뒤에도 듣고 있으면 "껐는데 압축된다"가 된다.
      const agentId = sub.parentAgentId;
      if (graphManager.getAgentConfig(agentId)?.agentCanCompact !== true) {
        res.status(409).json({ ok: false, error: 'agentCanCompact is off' });
        return;
      }
      compactRequestedSubs.add(subAgentId);
      const reason = typeof body.reason === 'string' ? body.reason.slice(0, 200) : '';
      logger.info(`[turn-compact] requested by agent sub=${subAgentId}${reason ? ` reason="${reason}"` : ''}`);
      res.json({ ok: true, scheduled: 'end-of-turn' });
    } catch (err) {
      logger.error('POST /api/agent-compact failed', err);
      res.status(500).json({ ok: false });
    }
  });

  /**
   * §5.5 #17-27 ⑮ (i) — POST /api/preview-control — 우리가 띄운 에이전트가 IDE 웹 페이지 판을 읽고 누르는 창구(loopback + 토큰, §10 의 외부 노출 아님).
   * 판은 화면에만 있으므로 신고로 고른 창 하나에 밀고 답을 기다린다. 답은 평문(에이전트가 다시 풀지 않게).
   */
  app.post(PREVIEW_CONTROL_PATH, subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), async (req, res) => {
    const reply = (status: number, text: string): void => {
      res.status(status).type('text/plain; charset=utf-8').send(text);
    };
    try {
      const body = (req.body ?? {}) as { subAgentId?: unknown };
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId.trim() : '';
      const sub = subAgentId ? subAgentManager.getSub(subAgentId) : undefined;
      if (!sub) { reply(404, 'unknown subAgentId — use the agentId/subAgentId from your rules'); return; }
      const input = normalizePreviewControlInput(req.body);
      if (!input.ok) { reply(400, input.message); return; }
      const root = graphManager.getProjectPathForAgent(sub.parentAgentId);
      if (!root) { reply(404, 'this agent has no project folder'); return; }
      const targets = previewControlBroker.targets(root, HOST_PLATFORM);
      if (input.action === 'status') {
        reply(200, targets.length ? `open web page panes:\n${describePreviewTargets(targets)}` : 'no web page pane is open for this project');
        return;
      }
      // 켠 판 중 가장 최근 것 — 꺼진 판은 고르지 않는다(사용자가 켜기 전에는 AI 몫이 아니다).
      const target = targets.find((t) => t.allowed);
      if (targets.length === 0) { reply(409, 'no web page pane is open for this project — ask the user to open the HTML file in the IDE "Web page" pane'); return; }
      if (!target) { reply(403, 'AI control is OFF on every open pane (user switch) — do not retry; tell the user'); return; }
      const out = await previewControlBroker.request({
        clientId: target.clientId,
        previewId: target.previewId,
        action: input.action,
        args: input.args,
        agentId: sub.parentAgentId,
      });
      logger.info(`[preview-control] ${input.action} sub=${subAgentId} page=${target.page} ok=${String(out.ok)}${out.error ? ` error=${out.error}` : ''}`);
      if (out.ok) { reply(200, out.text); return; }
      const status = out.error === 'timeout' ? 504 : out.error === 'disabled' ? 403 : out.error === 'no-preview' ? 409 : 400;
      reply(status, `${out.error ?? 'error'}: ${out.text}`);
    } catch (err) {
      logger.error(`POST ${PREVIEW_CONTROL_PATH} failed`, err);
      reply(500, 'internal error');
    }
  });

  /** §5.5 #17-27 ⑮ (i) — 화면의 판 신고. loopback 유입(에이전트)은 거절한다 — 에이전트가 판을 지어내지 못하게. */
  app.post(PREVIEW_CONTROL_PRESENCE_PATH, (req, res) => {
    if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) { res.status(403).json({ ok: false }); return; }
    const body = (req.body ?? {}) as { clientId?: unknown; previews?: unknown };
    if (typeof body.clientId !== 'string' || !body.clientId || body.clientId.length > 80) { res.status(400).json({ ok: false }); return; }
    previewControlBroker.setPresence(body.clientId, normalizePreviewPresence(body.previews));
    res.json({ ok: true });
  });

  /** §5.5 #17-27 ⑮ (i) — 화면의 조작 결과. 신고와 같은 이유로 loopback 유입은 거절한다. */
  app.post(PREVIEW_CONTROL_REPLY_PATH, (req, res) => {
    if (req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE) { res.status(403).json({ ok: false }); return; }
    const b = (req.body ?? {}) as Partial<PreviewControlReply>;
    if (typeof b.requestId !== 'string' || typeof b.ok !== 'boolean') { res.status(400).json({ ok: false }); return; }
    const accepted = previewControlBroker.resolve({
      requestId: b.requestId,
      ok: b.ok,
      text: typeof b.text === 'string' ? b.text.slice(0, 200_000) : '',
      ...(typeof b.error === 'string' ? { error: b.error } : {}),
    });
    res.json({ ok: accepted });
  });

  /**
   * §4 — POST /api/agent-report — 커스텀/스폰 에이전트가 작업 완료 때 did/userActions 를 구조화 신고(loopback curl, 토큰 인증).
   * 서버가 id/createdAt 을 찍어 ProjectGraph 에 적재·broadcast → IDE 가 색 구분 카드로 그린다. 표시 전용. Hook 에이전트는 신고 지시문이 없어 부르지 않는다.
   */
  app.post('/api/agent-report', subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AgentReport>;
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      const toStrArray = (v: unknown): string[] =>
        Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim().length > 0) : [];
      const did = toStrArray(body.did);
      const userActions = toStrArray(body.userActions);
      const nextSteps = toStrArray(body.nextSteps);
      // 교훈은 신고 카드에 표시·저장한다. 별도 Brain 기억으로 만들지는 않는다.
      const learned = toStrArray(body.learned).slice(0, 3).map((s) => s.trim());
      // 과거 브리핑에서 도움된 기억 id. 호환용 신고 기록으로만 보존한다(랭킹·유효성 변경 없음).
      const helpfulMemoryIds = toStrArray(body.helpfulMemoryIds).map((s) => s.trim());
      // 과거 브리핑 중 지금 코드와 어긋난 기억 id. 호환용 신고 기록으로만 보존한다(상태 변경 없음).
      const staleMemoryIds = toStrArray(body.staleMemoryIds).map((s) => s.trim());
      // 내용이 전혀 없으면 무시 (빈 신고로 카드만 늘리지 않음)
      if (did.length === 0 && userActions.length === 0 && nextSteps.length === 0 && learned.length === 0) {
        res.status(400).json({ ok: false, error: 'empty report' });
        return;
      }
      const report: AgentReport = {
        id: randomUUID(),
        agentId: body.agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        did,
        userActions,
        ...(nextSteps.length > 0 ? { nextSteps } : {}),
        ...(typeof body.note === 'string' && body.note.trim() ? { note: body.note.trim() } : {}),
        ...(learned.length > 0 ? { learned } : {}),
        ...(helpfulMemoryIds.length > 0 ? { helpfulMemoryIds } : {}),
        ...(staleMemoryIds.length > 0 ? { staleMemoryIds } : {}),
        createdAt: Date.now(),
      };
      const ok = graphManager.addAgentReport(report);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found' });
        return;
      }
      // §5.10 — 교훈(`learned`)·도움/낡음 신고는 신고 카드 안에 그대로 남는다 — 기억 카드 저장고는 폐기돼 그리로 옮겨 심지 않는다.
      broadcast({ type: 'agent_report', payload: { agentId: report.agentId, subAgentId: report.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: report.id });
    } catch (err) {
      logger.error('POST /api/agent-report failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.26 (K-a) ⓑ — POST /api/agent-ledger — 에이전트가 결정·금지 한 줄을 자기 세션 장부에 신고(loopback curl, 토큰 인증).
   * 지시(`directive`)는 사람의 말만 — 여기로는 받지 않는다. `replaces` 는 자기가 적은(사람 손 안 탄) 줄만 갈아 적는다.
   */
  app.post(SESSION_LEDGER_ENDPOINT, subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    try {
      const body = (req.body ?? {}) as { agentId?: unknown; subAgentId?: unknown; kind?: unknown; text?: unknown; replaces?: unknown };
      const agentId = typeof body.agentId === 'string' ? body.agentId : '';
      const subAgentId = typeof body.subAgentId === 'string' ? body.subAgentId : '';
      const kind = body.kind === 'prohibition' ? 'prohibition' : body.kind === 'decision' ? 'decision' : null;
      const text = typeof body.text === 'string' ? body.text.trim() : '';
      if (!agentId || !subAgentId || !kind || !text) {
        res.status(400).json({ ok: false, error: 'agentId, subAgentId, kind(decision|prohibition), text required' });
        return;
      }
      const sub = subAgentManager.getSub(subAgentId);
      const projectName = graphManager.getAgentProjectName(agentId);
      if (!sub || !projectName) {
        res.status(404).json({ ok: false, error: 'session not found for agent' });
        return;
      }
      const lineageId = resolveLedgerLineage(sub, sub.sessionId ?? '');
      const replaces = typeof body.replaces === 'string' ? body.replaces.trim() : '';
      const out = replaces
        ? graphManager.editSessionLedger({ projectName, lineageId, op: 'edit', id: replaces, text, by: 'agent', agentId, subAgentId })
        : graphManager.recordLedgerEntry({
          projectName,
          lineageId,
          id: `agent:${randomUUID()}`,
          kind,
          text,
          origin: { ...(sub.sessionId ? { sessionId: sub.sessionId } : {}), at: Date.now(), via: 'agent' },
          agentId,
          subAgentId,
        });
      if (!out.ok) {
        const status = out.error === 'forbidden' ? 403 : out.error === 'not-found' ? 404 : out.error === 'empty' ? 400 : 503;
        res.status(status).json({ ok: false, error: out.error ?? 'unrecorded' });
        return;
      }
      broadcastSnapshot();
      scheduleCheckpoint();
      res.json({ ok: true, id: out.id, ...(out.truncated ? { truncated: true } : {}) });
    } catch (err) {
      logger.error('POST /api/agent-ledger failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /**
   * §5.26 (L) ① — POST /api/agent-recall — 에이전트가 자기 탭 계보의 옛 대화록에서 원문을 찾는다(loopback curl, 토큰 인증). 답은 평문.
   * 읽는 파일은 서버가 계보에서 짓는다(요청은 경로를 못 준다). 질의·답은 로그에 남기지 않는다.
   */
  const sessionRecall = new SessionRecallService({
    getSub: (id) => subAgentManager.getSub(id),
    projectNameOf: (agentId) => graphManager.getAgentProjectName(agentId) ?? undefined,
    ledger: (projectName, lineageId) => graphManager.getSessionLedger(projectName, lineageId)?.entries ?? [],
    locate: (projectName, sessionId, given) => graphManager.locateTranscript(projectName, sessionId, given),
  });
  app.post(SESSION_RECALL_ENDPOINT, subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), async (req, res) => {
    const reply = (status: number, text: string): void => {
      res.status(status).type('text/plain; charset=utf-8').send(text);
    };
    try {
      const out = await sessionRecall.recall(req.body);
      reply(out.status, out.text);
    } catch (err) {
      logger.error('POST /api/agent-recall failed', err);
      reply(500, 'internal error');
    }
  });

  /**
   * §4 — POST /api/agent-questions — 커스텀/스폰 에이전트가 사용자에게 던지는 질문(1~N) + 제안 프롬프트 신고(loopback curl, 토큰 인증).
   * agent-report 와 같은 골격(id/createdAt 을 찍어 적재·broadcast → IDE 질문 카드). 표시 전용. Hook 에이전트는 지시문이 없어 부르지 않는다.
   */
  app.post('/api/agent-questions', subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AgentQuestions>;
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      // items 정규화 — question 비어있는 항목 버림, prompts 는 비문자열/공백 제거.
      const rawItems = Array.isArray(body.items) ? body.items : [];
      const items: AgentQuestionItem[] = [];
      for (const it of rawItems) {
        if (!it || typeof it !== 'object') continue;
        const question = typeof it.question === 'string' ? it.question.trim() : '';
        if (!question) continue;
        const prompts = Array.isArray(it.prompts)
          ? it.prompts.filter((p): p is string => typeof p === 'string' && p.trim().length > 0).map((p) => p.trim())
          : [];
        items.push({
          question,
          ...(typeof it.header === 'string' && it.header.trim() ? { header: it.header.trim() } : {}),
          prompts,
        });
      }
      if (items.length === 0) {
        res.status(400).json({ ok: false, error: 'empty questions' });
        return;
      }
      const questions: AgentQuestions = {
        id: randomUUID(),
        agentId: body.agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        items,
        ...(typeof body.note === 'string' && body.note.trim() ? { note: body.note.trim() } : {}),
        createdAt: Date.now(),
      };
      const ok = graphManager.addAgentQuestions(questions);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found' });
        return;
      }
      broadcast({ type: 'agent_questions', payload: { agentId: questions.agentId, subAgentId: questions.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: questions.id });
    } catch (err) {
      logger.error('POST /api/agent-questions failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  app.put('/api/team-review-link/:agentId/:cardId', (req, res) => {
    const location: unknown = req.body;
    if (!isTeamReviewLocation(location)) { res.sendStatus(400); return; }
    const { repository, pullNumber, commit, roomOrigin } = location;
    if (!graphManager.rememberTeamReview(String(req.params.agentId), String(req.params.cardId), { repository, pullNumber, commit, roomOrigin })) {
      res.sendStatus(404); return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.sendStatus(204);
  });

  /**
   * §4 — POST /api/agent-review — 커스텀/스폰 에이전트가 맡은 작업을 끝낸 뒤 changes/checkpoints 검수 요청 신고(loopback curl, 토큰 인증). IDE 가 보라색 검수 카드로 그린다.
   * userActions("직접 해")와 성격이 다르다 — 이쪽은 AI 가 끝낸 결과의 검수다. agent-report/agent-questions 와 같은 골격.
   */
  app.post('/api/agent-review', subAgentBodyOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AgentReview>;
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      const toStrArray = (v: unknown): string[] =>
        Array.isArray(v) ? v.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim()) : [];
      const changes = toStrArray(body.changes);
      const checkpoints = toStrArray(body.checkpoints);
      // changes 가 비면 검수 요청으로서 의미가 없으므로 무시 (빈 카드만 늘리지 않음).
      if (changes.length === 0) {
        res.status(400).json({ ok: false, error: 'empty review (changes required)' });
        return;
      }
      const fields = reportedReviewFields(body);
      const subId = typeof body.subAgentId === 'string' && body.subAgentId ? body.subAgentId : undefined;
      const turnId = subId && subAgentManager.getSub(subId)?.parentAgentId === body.agentId ? subAgentManager.getCurrentTurnId(subId) : undefined;
      const review: AgentReview = {
        id: randomUUID(),
        agentId: body.agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        ...(typeof body.instruction === 'string' && body.instruction.trim() ? { instruction: body.instruction.trim() } : {}),
        changes,
        checkpoints,
        ...fields,
        ...(turnId ? { turnId } : {}),
        evidence: captureReviewEvidence(body.agentId, subId, turnId, fields.reportedChecks),
        ...(typeof body.note === 'string' && body.note.trim() ? { note: body.note.trim() } : {}),
        createdAt: Date.now(),
      };
      const ok = graphManager.addAgentReview(review);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found' });
        return;
      }
      broadcast({ type: 'agent_review', payload: { agentId: review.agentId, subAgentId: review.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: review.id });
    } catch (err) {
      logger.error('POST /api/agent-review failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });

  /** §4 — POST /api/agent-list — 커스텀/스폰 에이전트가 답변의 번호/순서 목록을 items 로 신고(loopback curl, 토큰 인증). 번호는 IDE 가 매기므로 항목 텍스트만 받는다. agent-report 와 같은 골격. */
  app.post('/api/agent-list', (req, res) => {
    try {
      const body = (req.body ?? {}) as Partial<AgentList>;
      if (typeof body.agentId !== 'string' || !body.agentId) {
        res.status(400).json({ ok: false, error: 'agentId required' });
        return;
      }
      const items = Array.isArray(body.items)
        ? body.items.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).map((s) => s.trim())
        : [];
      // items 가 비면 목록 카드로서 의미가 없으므로 무시 (빈 카드만 늘리지 않음).
      if (items.length === 0) {
        res.status(400).json({ ok: false, error: 'empty list (items required)' });
        return;
      }
      const list: AgentList = {
        id: randomUUID(),
        agentId: body.agentId,
        ...(typeof body.subAgentId === 'string' && body.subAgentId ? { subAgentId: body.subAgentId } : {}),
        ...(typeof body.title === 'string' && body.title.trim() ? { title: body.title.trim() } : {}),
        items,
        ...(typeof body.note === 'string' && body.note.trim() ? { note: body.note.trim() } : {}),
        createdAt: Date.now(),
      };
      const ok = graphManager.addAgentList(list);
      if (!ok) {
        res.status(404).json({ ok: false, error: 'agent not found' });
        return;
      }
      broadcast({ type: 'agent_list', payload: { agentId: list.agentId, subAgentId: list.subAgentId } } as WSMessage);
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, id: list.id });
    } catch (err) {
      logger.error('POST /api/agent-list failed', err);
      res.status(500).json({ ok: false, error: 'internal error' });
    }
  });
}
