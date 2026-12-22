/** 세션 멈추기 · 지우기 · 되살리기 · 순서 · 출력 읽기(§5.5). */
import type { Express } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import type { QueuedCommand, SubAgentHistoryItem } from '@vibisual/shared';
import { createUsageLimitResumeHandler } from '../services/usageLimitResume.js';
import type { SessionLoop } from '@vibisual/shared';
import { silentPreCompactHeirs } from '@vibisual/shared';
import { mountAgentCardTaskRoutes } from '../services/agentCardTasks.js';
import { isReadOnlyHookAgent, READ_ONLY_HOOK_AGENT_ERROR } from '@vibisual/shared';
import { isLiveFollowUpLocked } from '../services/liveFollowUp.js';
import { graphManager } from '../services/projectGraphManager.js';
import { parseConversationSearchTerms, searchSessionConversations } from '../services/sessionConversationSearch.js';
import { specReadingService } from '../services/specReadingService.js';
import { isCodexImageFile } from '../services/codexStreamMap.js';
import { agentTracker } from '../services/agentTracker.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { type DispatchJobOutcome } from '../services/taskEdgeDispatchJobs.js';
import { logger } from '../logger.js';
import { hasForeignSubAgent, subAgentOwnerGuard } from '../services/subAgentOwnerGuard.js';
import { discardSessionQueuedCommands } from '../services/sessionCommandDiscard.js';
import type { RouteContext } from './routeContext.js';

interface AgentSessionRoutesDeps extends Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint' | 'scheduleCheckpoint' | 'commandQueues' | 'processNextCommand' | 'isReadOnlyHookAgentId'> {
  readonly cancelOrchestraForSession: (agentId: string, subAgentId?: string) => void;
  readonly stopSessionLoop: (subAgentId: string, status: SessionLoop['status'], lastError?: string) => boolean;
  readonly settleDispatchCommand: (cmd: QueuedCommand, options?: { outcome?: DispatchJobOutcome; updateEdge?: boolean; neverStarted?: boolean; }) => void;
  readonly sealStoppedHeir: (c: QueuedCommand, silentStartedAt: number | undefined) => QueuedCommand;
  readonly archiveCompletedCommands: (sessionId: string, cmds: QueuedCommand[]) => void;
  readonly flushOrchestraResults: () => void;
  readonly stopSessionLoopsForAgent: (agentId: string) => number;
  readonly clearSessionLoopTimer: (subAgentId: string) => void;
  readonly completedCommandArchive: Map<string, QueuedCommand[]>;
}

export function registerAgentSessionRoutes(app: Express, {
  broadcastSnapshot, saveCheckpoint, scheduleCheckpoint, commandQueues, processNextCommand, isReadOnlyHookAgentId,
  cancelOrchestraForSession, stopSessionLoop, settleDispatchCommand, sealStoppedHeir, archiveCompletedCommands,
  flushOrchestraResults, stopSessionLoopsForAgent, clearSessionLoopTimer, completedCommandArchive,
}: AgentSessionRoutesDeps): void {
  app.post('/api/dismiss-agent', (req, res) => {
    try {
      const { agentId } = req.body as { agentId?: string };
      if (typeof agentId !== 'string') {
        res.status(400).json({ error: 'agentId required' });
        return;
      }
      const sessionId = graphManager.findSessionByAgentId(agentId);
      // 실패 표식은 sub 에 걸려 있다 — 버블의 `error` 는 `recomputeCustomAgentStatus` 가 매 스윕(10초) subs 에서 다시 만드는 파생값이라,
      // 버블만 idle 로 내리면 빨강이 되살아난다. 세션 유무와 무관해 `if (sessionId)` 밖에서 부른다.
      const clearedErrors = subAgentManager.acknowledgeErrorSubs(agentId);
      let purged = 0;
      let wasSessionEnd = false;
      if (sessionId) {
        // 확인 dismiss 는 이제 `idle` 잔상 버블에서도 온다(§2.4 — 종료·크래시로 남은 것을
        // 눌러서 걷는 길). 그 클릭은 "세션이 방금 끝났다"가 아니므로 아래 두 가지를 가른다.
        const statusBefore = graphManager.getAgentBySession(sessionId)?.status;
        wasSessionEnd = statusBefore === 'completed' || statusBefore === 'error';
        purged = agentTracker.dismiss(sessionId).length;
      }
      // markAgentIdle 이 파일/폴더 엣지를 지우므로 바로 알려야 dismiss 때 폴더 버블이 사라진다(고정 제외).
      // 변한 게 없으면 저장하지 않는다. `clearedErrors` 를 조건에서 빼면 sub `error` 가 디스크에 남아 재기동 때 되살아난다.
      if (wasSessionEnd || purged > 0 || clearedErrors > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, purged, clearedErrors });
    } catch (err) {
      logger.error('POST /api/dismiss-agent failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.1 #2-1 (B) — IDE 에서 세션을 확인했다(탭 점 초록→회색). body `{ subAgentId }`.
   * 도는 턴이 없으면 묶음의 이번 턴을 닫는다(버블은 걷지 않는다) — 안 닫으면 확인한 지난 그림이 새 명령의 묶음에 들어온다. 판정은 서버(§3.1).
   */
  app.post('/api/agent-turn-ack', (req, res) => {
    try {
      const { subAgentId } = (req.body ?? {}) as { subAgentId?: unknown };
      if (typeof subAgentId !== 'string' || subAgentId.length === 0) {
        res.status(400).json({ error: 'subAgentId required' });
        return;
      }
      const sub = subAgentManager.getSub(subAgentId);
      const closed = sub ? graphManager.acknowledgeAgentTurn(sub.parentAgentId) : false;
      if (closed) {
        broadcastSnapshot();
        scheduleCheckpoint();
      }
      res.json({ ok: true, closed });
    } catch (err) {
      logger.error('POST /api/agent-turn-ack failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/usage-limit-ack — §2.4 한도 정지 표식(주황불)을 사용자가 확인했다.
   * body `{ subAgentIds?, agentIds?, projects? }` — 합집합으로 걷는다. `subAgentIds` = 세션 하나, `agentIds` = 그 버블의 멈춘 세션 전부,
   * `projects` = 그 탭의 멈춘 세션 전부(§5.5 #17-47 (J) 알약의 `×`).
   * 어느 세션을 걷을지는 서버가 정한다 — "지금 멈춰 있는가"는 `listUsageLimitedSubIds` 가 판정(§3.1).
   * 표식은 체크포인트에 실리므로(§5.5 #17-47 (C)) 걷었으면 **반드시 저장까지 간다** — 빼면 재기동 때 확인이 없던 일이 된다(`/api/dismiss-agent` 의 `clearedErrors` 와 같은 이유).
   */
  app.post('/api/usage-limit-ack', (req, res) => {
    try {
      const body = req.body as { subAgentIds?: unknown; agentIds?: unknown; projects?: unknown } | undefined;
      const asIds = (v: unknown): string[] =>
        Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length > 0) : [];
      const subIds = asIds(body?.subAgentIds);
      const agentIds = asIds(body?.agentIds);
      const projects = asIds(body?.projects);
      if (subIds.length === 0 && agentIds.length === 0 && projects.length === 0) {
        res.status(400).json({ error: 'subAgentIds, agentIds or projects required' });
        return;
      }
      const targets = new Set<string>(subIds);
      for (const agentId of agentIds) {
        for (const id of subAgentManager.listUsageLimitedSubIds(agentId)) targets.add(id);
      }
      for (const project of projects) {
        for (const ref of graphManager.listUsageLimitedSessions(project)) targets.add(ref.subAgentId);
      }
      const cleared = subAgentManager.acknowledgeUsageLimits(targets);
      if (cleared.length > 0) {
        broadcastSnapshot();
        saveCheckpoint();
      }
      res.json({ ok: true, cleared });
    } catch (err) {
      logger.error('POST /api/usage-limit-ack failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/usage-limit-resume — §5.5 #17-47 (J). body `{ project }`(탭 표시명) — 그 프로젝트의 한도로 멈춘 세션을 한 번에 잇는다. */
  app.post('/api/usage-limit-resume', createUsageLimitResumeHandler({
    listLimited: (project) => graphManager.listUsageLimitedSessions(project),
    canResume: (ref) => !isReadOnlyHookAgent(graphManager.getAgentBySession(ref.sessionId))
      && graphManager.getAgentConfig(ref.agentId)?.executionMode !== 'interactive-terminal',
    queueOf: (sessionId) => commandQueues.get(sessionId) ?? [],
    acknowledge: (subAgentIds) => { subAgentManager.acknowledgeUsageLimits(subAgentIds); },
    enqueue: (sessionId, command) => {
      const queue = commandQueues.get(sessionId) ?? [];
      queue.push(command);
      commandQueues.set(sessionId, queue);
      graphManager.invalidateCommandSnapshot(sessionId);
    },
    dispatch: processNextCommand,
    publish: () => { broadcastSnapshot(); saveCheckpoint(); },
    logInfo: (message) => logger.info(message),
    logError: (message, error) => logger.error(message, error),
  }));

  mountAgentCardTaskRoutes(app, {
    rootForAgent: (agentId) => graphManager.getProjectPathForAgent(agentId),
    sessionOwner: (sessionId) => subAgentManager.getSub(sessionId)?.parentAgentId,
    warn: (message) => logger.warn(message),
  });

  /** GET /api/subagents/:agentId — 해당 에이전트의 idle subagent 목록 (세션 선택용) */
  app.get('/api/subagents/:agentId', (req, res) => {
    const { agentId } = req.params;
    const idle = subAgentManager.getIdleSubs(agentId);
    res.json({ subAgents: idle });
  });

  /** POST /api/subagents/:agentId — 빈 SubAgent 생성 (IDE + 탭용).
   *  body.subAgentId 가 있으면 그 id 로 생성(클라이언트 optimistic create — 응답 대기 없이 즉시 포커스).
   *  §5.5 #17-29 — 훅 버블에는 세션을 새로 붙이지 않는다(읽기 전용). */
  app.post('/api/subagents/:agentId', (req, res) => {
    const { agentId } = req.params;
    if (isReadOnlyHookAgentId(agentId)) {
      res.status(403).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const body = req.body as { subAgentId?: unknown } | undefined;
    const preferredId = typeof body?.subAgentId === 'string' && body.subAgentId.startsWith('sub-')
      ? body.subAgentId
      : undefined;
    const sub = subAgentManager.create(agentId, preferredId);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, subAgent: sub });
  });

  /** POST /api/subagents/:agentId/:subId/stop — 실행 중인 서브에이전트 중지 (탭/세션은 유지).
   *  실행 중이 아니면 409. 성공 시 cmd.result 가 `[Stopped by user]` 로 채워진다(persistent 는 그 자리에서,
   *  legacy 는 close 핸들러가). */
  app.post('/api/subagents/:agentId/:subId/stop', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { subId } = req.params;
    cancelOrchestraForSession(req.params.agentId, subId);
    const ok = subAgentManager.stop(subId);
    if (!ok) {
      res.status(409).json({ ok: false, error: 'not running' });
      return;
    }
    res.json({ ok: true });
  });

  /**
   * §5.5 #17-10 — POST /api/subagents/:agentId/:subId/stop-session — 열려 있는 그 세션 하나만 중지한다(`stop-all` 은 다른 세션 탭까지 끊는다).
   *   1) 이 세션의 반복 루프를 끄고 이 세션의 `queued` 명령만 폐기. 2) `subAgentManager.stop(subId)` — 그 탭의 자식 프로세스 트리 / agent-view worker 종료 + 백그라운드 서브에이전트 대차대조 해제.
   *   3) 살아있는 자식 없이 `executing` 에 굳은 이 세션의 명령만 `[Stopped by user]` 봉합.
   * 1) 이 2) 보다 먼저다(§5.5 #17-18): `stop()` 마감이 부르는 `onComplete` 가 곧바로 다음 차례를 집으므로, 큐·루프가 남아 있으면 멈춘 뒤 다음 명령이나 루프 회차가 저절로 돈다.
   * 실행 중인 게 없어도 200(멱등) — 두 번 눌러도 에러 카드가 뜨지 않게.
   */
  app.post('/api/subagents/:agentId/:subId/stop-session', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { agentId, subId } = req.params;
    cancelOrchestraForSession(agentId, subId);
    // §5.5 #17-11 — 이 세션의 반복 루프도 함께 끈다. 안 끄면 중지 직후 루프가 다음 회차를 밀어 넣어 "눌러도 안 멈춘다"가 재발한다.
    const loopStopped = stopSessionLoop(subId, 'stopped');

    let cancelledQueued = 0;
    let sealedExecuting = 0;
    let sealedHeirs = 0;
    const sessionId = graphManager.findSessionByAgentId(agentId);
    const queueBeforeStop = sessionId ? commandQueues.get(sessionId) : undefined;
    if (queueBeforeStop && sessionId) {
      // §5.3 #9-1 (P)(b) — 조용한 압축이 도는 동안 실행 중으로 보이던 명령은 버리지 않고 봉합한다.
      const heirs = silentPreCompactHeirs(queueBeforeStop);
      const labCommandId = graphManager.findLabVariantByAgent(agentId)?.variant.result?.commandId;
      const remaining: QueuedCommand[] = [];
      const sealed: QueuedCommand[] = [];
      for (const c of queueBeforeStop) {
        // 다른 세션 소유 명령은 손대지 않는다 — 이 라우트의 존재 이유.
        if (c.subAgentId === subId && c.status === 'queued' && !isLiveFollowUpLocked(c)) {
          cancelledQueued++;
          // §5.3 #10-2 — 안 나간 위임 명령도 끝이 있어야 한다(없으면 장부는 영영 queued, 동기 대기는 안 풀린다).
          settleDispatchCommand(c, { outcome: { status: 'cancelled', errorMessage: 'stopped by user before start' }, updateEdge: true, neverStarted: true });
          if (heirs.has(c)) sealed.push(sealStoppedHeir(c, heirs.get(c)));
          else if (c.id === labCommandId) sealed.push(sealStoppedHeir(c, undefined));
          continue;
        }
        remaining.push(c);
      }
      commandQueues.set(sessionId, remaining);
      sealedHeirs = sealed.length;
      archiveCompletedCommands(sessionId, sealed);
    }

    const stopped = subAgentManager.stop(subId);

    // `stop()` 의 마감이 큐를 아카이브로 옮겼을 수 있다 — 지금 큐를 다시 읽는다.
    const queue = sessionId ? commandQueues.get(sessionId) : undefined;
    if (queue && sessionId) {
      const remaining: QueuedCommand[] = [];
      // 봉합한 명령은 stop-all 과 동일하게 Results 아카이브로 넘긴다 — 평소 완료 경로와 같은 자리에
      // `[Stopped by user]` 로 남아야 사용자가 "왜 사라졌지"를 겪지 않는다.
      const sealed: QueuedCommand[] = [];
      for (const c of queue) {
        if (c.subAgentId !== subId) { remaining.push(c); continue; }
        if (c.status === 'executing' && !subAgentManager.isSubRunning(subId)) {
          c.status = 'completed';
          c.result = '[Stopped by user]';
          c.stopReason = 'cancelled'; // §5.5 #17-12 ③-6 — 사용자 [중지]가 봉합한 턴
          sealedExecuting++;
          sealed.push(c);
          // §5.3 #10-2 — 이 봉합은 완료 콜백을 거치지 않는다. 장부·대기·엣지를 여기서 함께 내린다.
          settleDispatchCommand(c, { updateEdge: true });
          const sealedSub = subAgentManager.getSub(subId);
          if (sealedSub && sealedSub.status === 'active') {
            sealedSub.status = 'idle';
            sealedSub.lastActivityAt = Date.now();
          }
          continue;
        }
        remaining.push(c);
      }
      commandQueues.set(sessionId, remaining);
      if (sealed.length > 0) {
        archiveCompletedCommands(sessionId, sealed);
      }
    }

    logger.info(
      `[stop-session] agent=${agentId} sub=${subId} stopped=${stopped} cancelledQueued=${cancelledQueued} sealedHeirs=${sealedHeirs} sealedExecuting=${sealedExecuting} loopStopped=${loopStopped}`,
    );
    flushOrchestraResults();
    graphManager.recomputeCustomAgentStatus(agentId);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, stopped, cancelledQueued, sealedExecuting, loopStopped });
  });

  /**
   * 에이전트 하나의 3단 중지 — 순서도 이대로(큐가 프로세스보다 먼저, §5.5 #17-18): ① 세션 큐의 `queued` 전량 폐기(루프도 끔 — 다음 명령이 튀어나오지 않게)
   * ② `subAgentManager.stopAll` — 모든 탭의 자식 트리·agent-view worker 종료 + 백그라운드 서브에이전트 대차대조(§5.3 #12-1) 해제
   * ③ 자식 없이 `executing` 에 걸린 명령은 `[Stopped by user]` 봉합 + sub idle(자식이 있으면 close 핸들러가 마무리).
   * `stop-all` 과 §5.4 #14-3 프로젝트 탭 [닫기]가 함께 쓴다 — 두 벌이면 한쪽만 고쳐진다. broadcast·저장은 호출자가 한 번만(수십 개를 돌 때의 부하).
   */
  function stopAllSessionsForAgent(agentId: string): {
    stopped: number;
    cancelledQueued: number;
    sealedExecuting: number;
    loopsStopped: number;
  } {
    cancelOrchestraForSession(agentId);
    // §5.5 #17-11 — 이 에이전트의 모든 세션 루프도 함께 끈다.
    // §5.5 #17-18 — 루프와 큐를 프로세스보다 먼저 비운다. `stopAll` 마감의 `onComplete` 가 곧바로 다음 차례를 집으므로, 큐가 남아 있으면 아직 안 멈춘 탭으로 명령이 나가거나 멈춘 탭의 명령이 큐로 돌아왔다가 저절로 실행된다.
    const loopsStopped = stopSessionLoopsForAgent(agentId);

    let cancelledQueued = 0;
    let sealedExecuting = 0;
    const sessionId = graphManager.findSessionByAgentId(agentId);
    const queueBeforeStop = sessionId ? commandQueues.get(sessionId) : undefined;
    if (queueBeforeStop && sessionId) {
      // §5.3 #9-1 (P)(b) — 조용한 압축이 도는 동안 실행 중으로 보이던 명령은 버리지 않고 봉합한다
      //   (stop-session 과 같은 규칙 — 두 [중지]가 다르게 끝나면 탭에 따라 명령이 남고 사라진다).
      const heirs = silentPreCompactHeirs(queueBeforeStop);
      const labCommandId = graphManager.findLabVariantByAgent(agentId)?.variant.result?.commandId;
      const remaining: QueuedCommand[] = [];
      const sealed: QueuedCommand[] = [];
      for (const c of queueBeforeStop) {
        if (c.status === 'queued' && !isLiveFollowUpLocked(c)) {
          cancelledQueued++;
          // §5.3 #10-2 — 안 나간 위임 명령도 끝이 있어야 한다(없으면 장부는 영영 queued, 동기 대기는 안 풀린다).
          settleDispatchCommand(c, { outcome: { status: 'cancelled', errorMessage: 'stopped by user before start' }, updateEdge: true, neverStarted: true });
          if (heirs.has(c)) sealed.push(sealStoppedHeir(c, heirs.get(c)));
          else if (c.id === labCommandId) sealed.push(sealStoppedHeir(c, undefined));
          continue;
        }
        remaining.push(c);
      }
      commandQueues.set(sessionId, remaining);
      archiveCompletedCommands(sessionId, sealed);
    }

    const stopped = subAgentManager.stopAll(agentId);

    // `stopAll` 의 마감이 큐를 아카이브로 옮겼을 수 있다 — 지금 큐를 다시 읽는다.
    const queue = sessionId ? commandQueues.get(sessionId) : undefined;
    if (queue && sessionId) {
      const remaining: QueuedCommand[] = [];
      // 봉합한 명령은 그냥 버리지 않고 Results 아카이브로 넘긴다 — 평소 완료 경로와 같은 자리에
      // `[Stopped by user]` 로 남아야 사용자가 "왜 사라졌지"를 겪지 않는다.
      const sealed: QueuedCommand[] = [];
      for (const c of queue) {
        if (c.status === 'executing' && !(c.subAgentId && subAgentManager.isSubRunning(c.subAgentId))) {
          // 자식은 이미 없는데 executing 으로 굳어 있던 건 — 여기서 봉합해야 UI 가 Run 으로 돌아온다.
          c.status = 'completed';
          c.result = '[Stopped by user]';
          c.stopReason = 'cancelled'; // §5.5 #17-12 ③-6 — 사용자 [중지]가 봉합한 턴
          sealedExecuting++;
          sealed.push(c);
          // §5.3 #10-2 — 이 봉합은 완료 콜백을 거치지 않는다. 장부·대기·엣지를 여기서 함께 내린다.
          settleDispatchCommand(c, { updateEdge: true });
          const sealedSub = c.subAgentId ? subAgentManager.getSub(c.subAgentId) : undefined;
          if (sealedSub && sealedSub.status === 'active') {
            sealedSub.status = 'idle';
            sealedSub.lastActivityAt = Date.now();
          }
          continue;
        }
        remaining.push(c);
      }
      commandQueues.set(sessionId, remaining);
      if (sealed.length > 0) {
        archiveCompletedCommands(sessionId, sealed);
      }
    }

    flushOrchestraResults();
    graphManager.recomputeCustomAgentStatus(agentId);
    return { stopped: stopped.length, cancelledQueued, sealedExecuting, loopsStopped };
  }

  /**
   * §5.5 #17-9 — 에이전트 전체 중지. 메인 탭 전용 — 세션 탭이 열려 있으면 `/:subId/stop-session` 으로 간다(§5.5 #17-10, 다른 탭 보호).
   * 실행 중인 게 없어도 200(멱등).
   */
  app.post('/api/subagents/:agentId/stop-all', (req, res) => {
    const { agentId } = req.params;
    const r = stopAllSessionsForAgent(agentId);

    logger.info(
      `[stop-all] agent=${agentId} stoppedSubs=${r.stopped} cancelledQueued=${r.cancelledQueued} sealedExecuting=${r.sealedExecuting} loopsStopped=${r.loopsStopped}`,
    );
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, ...r });
  });

  /**
   * §5.4 #14-3 — POST /api/projects/:name/stop-agents — 탭 하나(또는 전체)의 에이전트를 멈춘다(프로젝트 탭 × 확인 팝업의 [닫기]).
   * 목록은 서버가 만든다(§3.1) — 배경 탭의 버블은 클라 스냅샷에 안 실려 올 수 있어(§9 스코프드 구독) 클라가 세면 프로세스가 살아남는다.
   * body `{ scope: 'project' | 'all' }` — `'all'` 은 열린 모든 인스턴스를 훑는다. 도는 게 없어도 200(멱등).
   */
  app.post('/api/projects/:name/stop-agents', (req, res) => {
    try {
      const ref = decodeURIComponent(req.params.name);
      const scope = (req.body as { scope?: string } | undefined)?.scope === 'all' ? 'all' : 'project';
      const agentIds = graphManager.listAgentIdsForProject(scope === 'all' ? null : ref);

      let stopped = 0;
      let cancelledQueued = 0;
      let sealedExecuting = 0;
      let loopsStopped = 0;
      for (const agentId of agentIds) {
        const r = stopAllSessionsForAgent(agentId);
        stopped += r.stopped;
        cancelledQueued += r.cancelledQueued;
        sealedExecuting += r.sealedExecuting;
        loopsStopped += r.loopsStopped;
      }

      logger.info(
        `[stop-agents] scope=${scope} ref=${ref} agents=${agentIds.length} stoppedSubs=${stopped} cancelledQueued=${cancelledQueued} sealedExecuting=${sealedExecuting} loopsStopped=${loopsStopped}`,
      );
      // broadcast·저장은 여기서 **한 번만** — 에이전트마다 뿌리면 그 자체가 부하다.
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, scope, agents: agentIds.length, stopped, cancelledQueued, sealedExecuting, loopsStopped });
    } catch (err) {
      logger.error('POST /api/projects/:name/stop-agents failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * DELETE /api/subagents/:agentId/running-task/:taskId — 실행 중 목록에서 그 항목 하나만 내린다(매달린 자식 하나 때문에 형제 작업까지 죽이지 않게).
   * 셸은 그 프로세스까지 끊고 내린다(§5.5 #17-9 ⑲(e)), 서브에이전트는 장부에서만(밖에서 하나만 끊을 공개 수단이 없다).
   */
  app.delete('/api/subagents/:agentId/running-task/:taskId', async (req, res) => {
    const { agentId, taskId } = req.params;
    try {
      const { dismissed, killedProcesses } = await subAgentManager.dismissRunningTask(agentId, taskId);
      if (dismissed) {
        graphManager.recomputeCustomAgentStatus(agentId);
        broadcastSnapshot();
      }
      // 이미 끝나서 사라진 뒤 눌러도 200 (멱등) — 사용자가 두 번 눌러 에러 카드를 보지 않게.
      res.json({ ok: true, dismissed, killedProcesses });
    } catch (err) {
      logger.error('DELETE /api/subagents/:agentId/running-task/:taskId failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // Queue and loop cleanup must precede provider stop, whose completion callback may dispatch again.
  const prepareSessionsForRemoval = (agentId: string, ids: string[]): void => {
    const selected = ids.filter((id) => !!subAgentManager.getSub(id));
    for (const id of selected) {
      clearSessionLoopTimer(id);
      graphManager.deleteSessionLoop(id);
    }
    discardSessionQueuedCommands(commandQueues, graphManager.findSessionByAgentId(agentId), new Set(selected), (command) => {
      settleDispatchCommand(command, {
        outcome: { status: 'cancelled', errorMessage: 'session closed before start' }, updateEdge: true, neverStarted: true,
      });
    });
    for (const id of selected) cancelOrchestraForSession(agentId, id);
  };

  /** DELETE /api/subagents/:agentId/:subId — 서브에이전트 탭 닫기(세션 종료+삭제) */
  app.delete('/api/subagents/:agentId/:subId', subAgentOwnerGuard((id) => subAgentManager.getSub(id)), (req, res) => {
    const { subId } = req.params;
    prepareSessionsForRemoval(req.params.agentId, [subId]);
    const ok = subAgentManager.remove(subId);
    if (!ok) {
      res.status(404).json({ ok: false, error: 'sub not found' });
      return;
    }
    // §5.5 #17-11 — 탭이 사라지면 그 탭의 루프도 사라진다(좀비 루프 차단).
    clearSessionLoopTimer(subId);
    graphManager.deleteSessionLoop(subId);
    // §5.5 #17-17 — 목표도 같은 수명(탭이 없으면 향할 세션도 없다).
    graphManager.deleteSessionGoal(subId);
    // §5.5 #17-28 — 그 탭에만 걸어 둔 주입원 오버라이드도 함께(좀비 설정 차단).
    graphManager.deleteContextOverridesForSession(subId);
    // §5.11 정독 게이트 — 읽기 영수증 원장도 같은 수명이다. 남겨 두면 없는 탭의 정독 숫자가
    //   활동바·정독 뷰에 계속 뜬다(닫은 탭의 좀비 상태 — 루프·목표와 같은 규칙).
    specReadingService.forget(subId);
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /**
   * POST /api/subagents/:agentId/remove-bulk — 여러 탭을 한 번에 닫기(다른 탭 / 오른쪽 / 모두 닫기).
   * 개별 DELETE N번이면 요청마다 broadcastSnapshot + saveCheckpoint(전체 직렬화 + worktree prune)가 돌아 한 개씩 느리게 닫힌다 — 모두 제거한 뒤 1회만 한다.
   */
  app.post('/api/subagents/:agentId/remove-bulk', (req, res) => {
    const body = req.body as { ids?: unknown } | undefined;
    const ids = Array.isArray(body?.ids)
      ? body!.ids.filter((x): x is string => typeof x === 'string')
      : null;
    if (!ids || ids.length === 0) {
      res.status(400).json({ ok: false, error: 'ids must be non-empty string[]' });
      return;
    }
    // Validate the whole batch before removing anything; a stale selection must not cross parents.
    if (hasForeignSubAgent((id) => subAgentManager.getSub(id), req.params.agentId, ids)) {
      res.status(404).json({ ok: false, error: 'session not found for agent' });
      return;
    }
    prepareSessionsForRemoval(req.params.agentId, ids);
    let removed = 0;
    for (const id of ids) {
      if (!subAgentManager.remove(id)) continue;
      removed++;
      // §5.5 #17-11 — 닫은 탭의 루프 동반 삭제(개별 DELETE 경로와 같다).
      clearSessionLoopTimer(id);
      graphManager.deleteSessionLoop(id);
      // §5.5 #17-17 — 목표도 동반 삭제.
      graphManager.deleteSessionGoal(id);
      // §5.5 #17-28 — 세션 층 오버라이드도 동반 삭제.
      graphManager.deleteContextOverridesForSession(id);
      // §5.11 정독 게이트 — 원장도 동반 삭제(개별 DELETE 경로와 같은 규칙).
      specReadingService.forget(id);
    }
    if (removed > 0) {
      broadcastSnapshot();
      saveCheckpoint();
    }
    res.json({ ok: true, removed });
  });

  /** GET /api/subagents/:agentId/history — 이 부모 에이전트가 과거에 소유했던(탭 닫은) SubAgent 목록.
   *  소프트 아카이브에서 읽음 → 다른 에이전트·VSCode 메인 세션은 섞이지 않음. */
  app.get('/api/subagents/:agentId/history', (req, res) => {
    const { agentId } = req.params;
    const archived = subAgentManager.getArchived(agentId);
    const items: SubAgentHistoryItem[] = archived.map((s) => ({
      subAgentId: s.id,
      sessionId: s.sessionId,
      label: s.label,
      lastCommand: s.lastCommand,
      lastActivityAt: s.lastActivityAt,
      totalInputTokens: s.totalInputTokens,
      totalOutputTokens: s.totalOutputTokens,
    }));
    res.json({ ok: true, items });
  });

  /** POST /api/subagents/:agentId/restore — archive에서 registry로 되돌림.
   *  body: { subAgentId }. 이미 registry에 있으면(중복) 그 인스턴스 반환.
   *  §5.5 #17-29 — 과거 세션 되살리기도 "세션 추가"라 훅 버블에는 허용하지 않는다. */
  app.post('/api/subagents/:agentId/restore', (req, res) => {
    const { agentId } = req.params;
    if (isReadOnlyHookAgentId(agentId)) {
      res.status(403).json({ ok: false, error: READ_ONLY_HOOK_AGENT_ERROR });
      return;
    }
    const body = req.body as { subAgentId?: unknown } | undefined;
    const sid = typeof body?.subAgentId === 'string' ? body.subAgentId : '';
    if (!sid) {
      res.status(400).json({ ok: false, error: 'subAgentId required' });
      return;
    }

    const revived = subAgentManager.restoreFromArchive(sid, agentId);
    if (!revived) {
      res.status(404).json({ ok: false, error: 'archived sub not found' });
      return;
    }

    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true, subAgent: revived });
  });

  /** PATCH /api/subagents/:agentId/order — 서브에이전트 탭 순서 저장 */
  app.patch('/api/subagents/:agentId/order', (req, res) => {
    const { agentId } = req.params;
    const body = req.body as { order?: unknown } | undefined;
    const order = Array.isArray(body?.order) ? body!.order.filter((x): x is string => typeof x === 'string') : null;
    if (!order) {
      res.status(400).json({ ok: false, error: 'order must be string[]' });
      return;
    }
    const ok = subAgentManager.reorder(agentId, order);
    if (!ok) {
      res.status(409).json({ ok: false, error: 'order mismatch' });
      return;
    }
    broadcastSnapshot();
    saveCheckpoint();
    res.json({ ok: true });
  });

  /** GET /api/subagent-streams/:agentId — 에이전트 전체 서브에이전트 스트림 버퍼 (IDE 열 때 초기 데이터).
   *  버퍼는 emit 시점에 디스크 append-only로 기록되므로(streamBufferStore), 서버 재시작 후에도 live와 동일한 타임라인이 복원된 상태다. */
  app.get('/api/subagent-streams/:agentId', async (req, res) => {
    const { agentId } = req.params;
    if (req.query.searchTerms !== undefined) {
      const terms = parseConversationSearchTerms(req.query.searchTerms);
      if (terms === null) {
        res.status(400).json({ error: 'searchTerms must be a JSON array of at most 32 strings, each at most 512 characters' });
        return;
      }
      const subs = [...subAgentManager.getAllSubs(agentId), ...subAgentManager.getArchived(agentId)];
      const queueKeys = new Set([agentId, graphManager.findSessionByAgentId(agentId), ...subs.map((sub) => sub.sessionId)].filter((id): id is string => !!id));
      const commands = [...queueKeys].flatMap((id) => [
        ...(completedCommandArchive.get(id) ?? []), ...(commandQueues.get(id) ?? []),
      ]);
      const controller = new AbortController();
      const abortSearch = () => controller.abort();
      res.once('close', abortSearch);
      try {
        const matches = await searchSessionConversations({
          agentId,
          projects: [...Object.values(graphManager.getProjects()), ...Object.values(graphManager.getStubProjects()).map((meta) => meta.project)],
          subIds: subs.map((sub) => sub.id),
          commands,
          terms,
          signal: controller.signal,
        });
        res.json({ matches });
      } catch (error) {
        if (controller.signal.aborted) return;
        logger.warn(`conversation search failed (${agentId}): ${error instanceof Error ? error.message : String(error)}`);
        res.status(500).json({ error: 'Could not search saved conversations' });
      } finally {
        res.off('close', abortSearch);
      }
      return;
    }
    const buffers = subAgentManager.getStreamBuffersForAgent(agentId);
    res.json({ streams: buffers });
  });

  /**
   * GET /api/subagent-streams/:agentId/:subId — 한 세션의 깊은 복원분(§5.5).
   * 전체 조회는 세션마다 얕게 준다 — 실제로 여는 세션만 여기서 `MAX_STREAM_BUFFER` 전체를 받아, 오래된 대화가 말풍선과 카드만 남지 않게 한다.
   */
  app.get('/api/subagent-streams/:agentId/:subId', (req, res) => {
    const { agentId, subId } = req.params;
    // 부모 id 를 함께 넘긴다 — 복원 직후처럼 그 sub 가 아직 index 에 없어도 디스크에서 읽어 준다
    // (빈 배열이 나가면 클라가 얕은 창에 갇혀 대화 중간이 빈 채로 굳는다).
    res.json({ events: subAgentManager.getStreamBuffer(subId, agentId) });
  });

  /**
   * GET /api/subagent-streams/:agentId/:subId/older?beforeId=&beforeTs=&limit= — §5.5 #17-12 복원 창 위쪽 한 쪽.
   * 깊은 복원분(마지막 `MAX_STREAM_BUFFER` 건)보다 오래된 대화. 사용자가 그 경계 가까이 올라왔을 때만 클라가 부른다(IDE 여는 비용은 그대로).
   * 컴팩션으로 보관 파일에 옮겨진 앞부분까지 거슬러 읽는다.
   */
  app.get('/api/subagent-streams/:agentId/:subId/older', (req, res) => {
    const { agentId, subId } = req.params;
    const beforeId = typeof req.query.beforeId === 'string' && req.query.beforeId !== '' ? req.query.beforeId : undefined;
    const beforeTs = typeof req.query.beforeTs === 'string' ? Number(req.query.beforeTs) : Number.NaN;
    const limit = typeof req.query.limit === 'string' ? Number(req.query.limit) : Number.NaN;
    res.json(subAgentManager.getOlderStreamEvents(
      subId,
      agentId,
      { ...(beforeId ? { beforeId } : {}), ...(Number.isFinite(beforeTs) ? { beforeTs } : {}) },
      Number.isFinite(limit) ? limit : undefined,
    ));
  });

  /**
   * GET /api/codex-image/:agentId/:subId/:eventId — §5.25 (O) 엔진이 대화에 내건 그림 한 장.
   * **클라가 준 경로를 열지 않는다** — 이벤트 id 로 그 세션 스트림을 되짚어 거기 적힌 `imagePath` 만 연다(경로를 인자로 받으면 아무 파일이나 읽어 주는 문이 된다 — 시연 프레임 라우트의 `rel` 대조와 같은 규율).
   * 스트림은 디스크에 남아 `getStreamBuffer` 가 되읽으므로 재기동 뒤에도 옛 그림이 뜬다(따로 등록부를 두지 않는다).
   */
  app.get('/api/codex-image/:agentId/:subId/:eventId', (req, res) => {
    const { agentId, subId, eventId } = req.params;
    const events = subAgentManager.getStreamBuffer(subId, agentId);
    const hit = events.find((e) => e.id === eventId);
    const filePath = hit?.imagePath ?? '';
    if (!filePath) { res.status(404).json({ error: 'not found' }); return; }
    // 스트림에 적혔더라도 다시 한 번 본다 — 적히는 쪽이 느슨해지는 날 이 문이 함께 느슨해지지 않게.
    if (!isCodexImageFile(filePath)) { res.status(403).json({ error: 'not an image' }); return; }
    const resolved = path.resolve(filePath);
    // 그림은 사용자의 기계 곳곳에 있다(프로젝트 폴더·코덱스 홈·임시 폴더) — 폴더로 가둘 수 없어
    //   **기록과의 일치**가 유일한 관문이다. 그 대신 심볼릭 링크로 새어 나가지 않게 실경로로 편다.
    let real: string;
    try {
      real = fs.realpathSync(resolved);
    } catch {
      res.status(404).json({ error: 'file missing' }); return;
    }
    if (!isCodexImageFile(real)) { res.status(403).json({ error: 'not an image' }); return; }
    const ext = real.slice(real.lastIndexOf('.') + 1).toLowerCase();
    res.type(ext === 'jpg' ? 'image/jpeg' : `image/${ext}`);
    fs.createReadStream(real).pipe(res);
  });

  /** PATCH /api/bubble/:nodeId/label — 버블 이름 변경 */
  app.patch('/api/bubble/:nodeId/label', (req, res) => {
    try {
      const { nodeId } = req.params;
      const { label } = req.body as { label?: string };
      if (typeof label !== 'string' || !label.trim()) {
        res.status(400).json({ error: 'label required' });
        return;
      }
      graphManager.updateBubbleLabel(nodeId, label.trim());
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true });
    } catch (err) {
      logger.error('PATCH /api/bubble/label failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
