/** 위임 엣지로 시킨 일 — 접수 · 상태 · 취소 · 결과 넘기기(§5.4). */
import type { Express } from 'express';
import express from 'express';
import { TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS } from '@vibisual/shared';
import type { QueuedCommand } from '@vibisual/shared';
import { isPendingQueuedCommand } from '@vibisual/shared';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE, COMMAND_QUEUE_MAX_PER_SESSION } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { orchestraRunForDispatch } from '../services/orchestraDispatch.js';
import { subAgentManager } from '../services/subAgentManager.js';
import {
  dispatchOutcomeFromCommand,
  dispatchRequestFingerprint,
  isDispatchJobSucceeded,
  isDispatchRequestKeyConflict,
  isTerminalDispatchJobStatus,
  parseDispatchRequestKey,
  parseDispatchStatusGrants,
  parseDispatchStatusWaitMs,
  parseDispatchWait,
  resolveDispatchRequester,
  toDispatchJobView,
  waitForDispatchStatus,
  type DispatchJob,
  type DispatchJobOutcome,
} from '../services/taskEdgeDispatchJobs.js';
import { logger } from '../logger.js';
import { parseCritiqueVerdict } from '../services/critiqueVerdict.js';
import type { DispatchWaiterHub } from '../services/taskEdgeDispatchJobs.js';
import type { EngineContext } from './engineContext.js';

interface TaskDispatchDeps extends Pick<EngineContext, 'dispatchJobs' | 'commandQueues' | 'orchestraResults' | 'broadcastSnapshot' | 'saveCheckpoint' | 'processNextCommand' | 'cancelOrchestraWork'> {
  readonly flushOrchestraResults: () => void;
  readonly dispatchWaiters: DispatchWaiterHub<DispatchJob>;
}

export function createTaskDispatch(app: Express, {
  dispatchJobs, commandQueues, orchestraResults, flushOrchestraResults, dispatchWaiters, broadcastSnapshot,
  saveCheckpoint, processNextCommand, cancelOrchestraWork,
}: TaskDispatchDeps) {
  const DISPATCH_LOOKUP_HTTP_STATUS = { 'requester-required': 400, forbidden: 403, 'not-found': 404 } as const;

  /**
   * §5.3 #10-2 — 이 세션이 띄우고 아직 끝난 결과를 받지 못한 위임. 턴 끝 가드와 다음 턴 안내가 같은 목록을 쓴다.
   * 엣지를 지운 작업은 뺀다 — 사용자가 걷어 낸 위임 때문에 그 세션의 턴이 계속 실패로 끝나지 않게.
   */
  const pendingDispatchResultsFor = (subAgentId: string): DispatchJob[] =>
    dispatchJobs.listUndelivered({ requesterSubAgentId: subAgentId }).filter((job) => !!graphManager.getTaskEdge(job.edgeId));

  /** `agentId` — 이 주소를 받을 조회자. 위임 조회자에게 소스 id 를 실어 주면 남의 이름으로 부르게 된다. */
  const dispatchStatusUrl = (job: DispatchJob, agentId: string = job.sourceAgentId): string =>
    `/api/task-edges/dispatch/${encodeURIComponent(job.cmdId)}?agentId=${encodeURIComponent(agentId)}`;

  /** 결과를 받아야 하는 작업인데 아직 끝나지 않았다 — 이 응답은 "접수됨"이지 결과가 아니다. */
  const isDispatchResultPending = (job: DispatchJob): boolean =>
    job.expectsResult === true && !isTerminalDispatchJobStatus(job.status);

  /** 진행 중 응답에 싣는 다음 할 일 — 다시 dispatch 하면 같은 일이 두 번 돈다. */
  const dispatchPendingNext = (job: DispatchJob): string =>
    `The task is still ${job.status} and its result has not reached you. Do not dispatch it again. `
    + `Retrieve it with this cmdId (GET statusUrl with &waitMs=60000, or the status tool) until status is completed, error or cancelled; `
    + 'ending the turn without the result is recorded as a failure.';

  /**
   * dispatch 응답 몸체 — 기다린 쪽·선반환·재시도가 같은 모양을 받는다. `ok` 는 끝난 작업이면 "끝까지 해냈다",
   * 결과를 받아야 하는 작업이 아직 도는 중이면 `false`(+`pending`) — 결과 없는 접수를 성공으로 읽지 않게. 그 외 접수는 `true`.
   */
  const dispatchResponseBody = (job: DispatchJob, extra: Record<string, unknown>): Record<string, unknown> => {
    const pending = isDispatchResultPending(job);
    return {
      ok: isTerminalDispatchJobStatus(job.status) ? isDispatchJobSucceeded(job) : !pending,
      dispatched: true,
      cmdId: job.cmdId,
      status: job.status,
      ...(job.result !== undefined ? { result: job.result } : {}),
      ...(job.errorMessage !== undefined ? { errorMessage: job.errorMessage } : {}),
      ...(job.usageLimit ? { usageLimit: job.usageLimit } : {}),
      ...(job.requestKey !== undefined ? { requestKey: job.requestKey } : {}),
      ...(job.statusGrants?.length ? { statusGrants: job.statusGrants } : {}),
      statusUrl: dispatchStatusUrl(job),
      ...(pending ? { pending: true, next: dispatchPendingNext(job) } : {}),
      ...extra,
    };
  };

  /**
   * 끝난 결과를 실은 응답이 **다 나간 뒤에** 요청자가 받은 것으로 적는다(`finish`). 쓰기 전에 연결이 끊기면 적지 않는다 —
   * 그 결과는 cmdId 로 다시 받는다. 진행 중 응답·결과를 받지 않아도 되는 작업은 적지 않는다.
   */
  const markDispatchDeliveredOnFinish = (res: express.Response, job: DispatchJob): void => {
    if (job.expectsResult !== true || !isTerminalDispatchJobStatus(job.status)) return;
    // 이미 끊긴 응답(loopback 주입 응답은 끊긴 뒤에도 `end` 에서 finish 를 낸다)은 받은 것이 아니다.
    if (res.destroyed) return;
    res.once('finish', () => { if (!res.destroyed) dispatchJobs.markDelivered(job.cmdId); });
  };

  /**
   * §5.3 #10-2 — 이 dispatch 를 부른 세션(서브에이전트). 결과를 **그 턴**에 묶는 키다.
   * 이름(`x-vibisual-source-subagent`)을 밝혔으면 소스 에이전트의 세션이어야 한다(자기 신고라 위조 방지가 아니라 오조회 방지).
   * 이름이 없으면 소스 에이전트에서 **지금 도는 세션이 딱 하나일 때만** 그 세션으로 본다 — 둘 이상이면 누구인지 모르므로 묶지 않는다.
   */
  const resolveDispatchRequesterSub = (
    raw: unknown,
    sourceAgentId: string,
  ): { ok: true; subAgentId?: string } | { ok: false; httpStatus: number; error: string } => {
    const named = resolveDispatchRequester(raw);
    if (!named.ok) return { ok: false, httpStatus: 400, error: 'conflicting-requester-subagent' };
    if (named.agentId !== undefined) {
      return subAgentManager.getSub(named.agentId)?.parentAgentId === sourceAgentId
        ? { ok: true, subAgentId: named.agentId }
        : { ok: false, httpStatus: 403, error: 'subagent does not belong to the source agent' };
    }
    const running = new Set<string>();
    for (const queue of commandQueues.values()) {
      for (const c of queue) {
        if (c.status === 'executing' && c.subAgentId && subAgentManager.getSub(c.subAgentId)?.parentAgentId === sourceAgentId) running.add(c.subAgentId);
      }
    }
    const [only] = running;
    return running.size === 1 && only !== undefined ? { ok: true, subAgentId: only } : { ok: true };
  };

  /** 명령이 아직 큐에 있으면 그 자리. 끝난 명령은 완료 경로가 큐에서 빼 아카이브로 옮긴다. */
  const findQueuedDispatchCommand = (cmdId: string): { sessionId: string; cmd: QueuedCommand } | undefined => {
    for (const [sessionId, queue] of commandQueues) {
      const cmd = queue.find((c) => c.id === cmdId);
      if (cmd) return { sessionId, cmd };
    }
    return undefined;
  };

  /** 장부를 실제 큐와 맞춘 최신 모습 — `executing` 은 여기서 적는다. 끝 상태는 명령이 큐를 떠나는 자리만 적는다. */
  const currentDispatchJob = (cmdId: string): DispatchJob | undefined => {
    if (findQueuedDispatchCommand(cmdId)?.cmd.status === 'executing') dispatchJobs.markExecuting(cmdId);
    const lookup = dispatchJobs.get(cmdId);
    return lookup.ok ? lookup.job : undefined;
  };

  /**
   * 큐를 떠난 위임 명령 하나의 끝을 장부에 적고 기다리던 대기에 건넨다. 큐를 떠나는 모든 자리(완료 콜백 · 중지 · 좀비 봉합 · 큐에서 지우기 · 취소)가 여기를 지난다 — 하나라도 빠지면 장부에서 영영 진행 중이고 동기 대기가 안 풀린다.
   * `updateEdge` — 완료 콜백은 엣지를 스스로 내리므로 끄고, 그 밖의 자리만 켠다(`completed`→completed · 그 외→error). 한 번도 안 나간 명령(`neverStarted`)은 `idle`.
   */
  const settleDispatchCommand = (
    cmd: QueuedCommand,
    options: { outcome?: DispatchJobOutcome; updateEdge?: boolean; neverStarted?: boolean } = {},
  ): void => {
    if (!cmd.edgeId) return;
    if (options.updateEdge) {
      const artifact = graphManager.getBundleArtifact(cmd.edgeId);
      if (options.neverStarted) {
        graphManager.setTaskEdgeStatus(cmd.edgeId, 'idle');
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'idle');
      } else {
        const edgeStatus: 'completed' | 'error' = cmd.status === 'completed' ? 'completed' : 'error';
        const errMsg = cmd.status === 'error' ? (cmd.result ?? 'subagent error') : undefined;
        graphManager.setTaskEdgeStatus(cmd.edgeId, edgeStatus, cmd.result, errMsg);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, edgeStatus, cmd.result, errMsg);
      }
    }
    const usageLimit = cmd.subAgentId ? subAgentManager.getSub(cmd.subAgentId)?.usageLimit : undefined;
    const outcome = options.outcome ?? dispatchOutcomeFromCommand(cmd, usageLimit);
    if (!outcome) return;
    if (cmd.orchestraRunId) {
      const edge = graphManager.getTaskEdge(cmd.edgeId);
      orchestraResults.record(cmd.orchestraRunId, { id: cmd.id, ...outcome },
        edge?.kind === 'critique' && (edge.bundleRole ?? 'primary') === 'primary'
          ? { critiqueEdgeId: edge.id, critiqueVerdict: parseCritiqueVerdict(outcome.result ?? '').verdict }
          : edge?.bundleRole === 'auto-rework' ? { reworkAgentId: edge.targetAgentId } : undefined);
      if (orchestraResults.isEntry(cmd.orchestraRunId, cmd.id)) {
        // The ordinary entry turn has ended, but automatic verification may still be running.
        // Same run continues, so the run marker must not advance (it would replay the sending pulse).
        graphManager.setTaskEdgeStatus(cmd.edgeId, 'executing', undefined, undefined, { sameRun: true });
        const artifact = graphManager.getBundleArtifact(cmd.edgeId);
        if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'executing', undefined, undefined, { sameRun: true });
        flushOrchestraResults();
        return;
      }
    }
    const job = dispatchJobs.finish(cmd.id, outcome);
    if (job) dispatchWaiters.settle(cmd.id, job);
    flushOrchestraResults();
  };

  /**
   * 끝날 때까지 이 응답을 붙든다. 제한시간·연결 close 는 대기만 푼다 — 엣지·장부는 건드리지 않는다(기다림의 끝은 일의 실패가 아니다).
   * loopback 리스너는 요청을 in-process 로 다시 주입한다 — dispatch 경로는 바깥 연결 끊김이 안쪽 응답의 `close` 로 넘어온다(끊긴 호출자에게 건넸다고 적지 않게). 넘겨받지 못한 대기는 제한시간이나 작업 끝에 걷힌다.
   */
  const holdForDispatchResult = (
    res: express.Response,
    cmdId: string,
    timeoutMs: number,
    extra: Record<string, unknown>,
  ): void => {
    const latest = currentDispatchJob(cmdId);
    if (!latest) {
      res.status(404).json({ ok: false, error: 'not-found', cmdId });
      return;
    }
    if (isTerminalDispatchJobStatus(latest.status)) {
      markDispatchDeliveredOnFinish(res, latest);
      res.json(dispatchResponseBody(latest, { waited: true, ...extra }));
      return;
    }
    let timer: NodeJS.Timeout | undefined;
    const release = dispatchWaiters.add(cmdId, (finished) => {
      if (timer) clearTimeout(timer);
      if (res.headersSent) return;
      markDispatchDeliveredOnFinish(res, finished);
      res.json(dispatchResponseBody(finished, { waited: true, ...extra }));
    });
    if (timeoutMs > 0) {
      timer = setTimeout(() => {
        release();
        if (res.headersSent) return;
        const snapshot = currentDispatchJob(cmdId) ?? latest;
        markDispatchDeliveredOnFinish(res, snapshot);
        res.status(202).json(dispatchResponseBody(snapshot, { waited: true, timedOut: true, timeout: true, timeoutMs, ...extra }));
      }, timeoutMs);
    }
    res.on('close', () => {
      if (res.writableEnded) return;
      if (timer) clearTimeout(timer);
      release();
    });
  };

  /**
   * POST /api/task-edges/dispatch — 소스 세션이 직접 불러 엣지 위임 실행. body `{ edgeId, instruction }`.
   *  - 타겟 에이전트 세션 큐에 edgeId 포함 명령 푸시 → subagent 가 실제 Claude 프로세스로 실행
   *  - `returnFormat='both'` 번들에 artifact 자매 엣지가 있고 그 target 이 실에이전트면 완료까지 응답 홀드, 아니면 즉시 `{ dispatched: true }`
   *  §5.3 #10-2 — 어느 쪽이든 결과는 장부에 남고 `statusUrl` 로 다시 받는다. `?wait=false`(JSON `wait:false`)면 홀드 대상이어도 즉시 반환.
   *  - `requestKey`(`?requestKey=`·`x-vibisual-request-key`·JSON) → 같은 (소스·엣지·키)면 새로 띄우지 않고 기존 작업. 요청자 id(`x-vibisual-source-agent`·`?agentId=`·JSON `agentId`)는 소스와 같아야 한다.
   */
  app.post('/api/task-edges/dispatch', (req, res) => {
    // 두 경로 수용:
    //  (1) 신규(권장) — raw text 본문 + `?edgeId=` 쿼리. instruction 손escape 불필요(heredoc 그대로).
    //  (2) 후방호환 — JSON 본문 `{ edgeId, instruction }`.
    let edgeId: string | undefined;
    let instruction: string | undefined;
    const q = req.query as { edgeId?: unknown; wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown };
    let jsonBody: { wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown } = {};
    if (typeof req.body === 'string') {
      // express.text() 가 파싱한 raw 본문. edgeId 는 쿼리(우선) 또는 헤더.
      const qid = typeof q.edgeId === 'string' ? q.edgeId : undefined;
      const hid = typeof req.headers['x-edge-id'] === 'string' ? (req.headers['x-edge-id'] as string) : undefined;
      edgeId = qid ?? hid;
      // 끝의 쉘/heredoc 잔여 개행·CR 만 정리(중간 본문은 보존).
      instruction = req.body.replace(/\r\n/g, '\n').replace(/\n+$/, '');
    } else {
      const body = (req.body ?? {}) as { edgeId?: unknown; instruction?: unknown; wait?: unknown; requestKey?: unknown; agentId?: unknown; statusCmdIds?: unknown };
      jsonBody = body;
      if (typeof body.edgeId === 'string') edgeId = body.edgeId;
      if (typeof body.instruction === 'string') instruction = body.instruction;
      // JSON 경로에서도 쿼리 edgeId 허용(혼용 안전).
      if (!edgeId && typeof q.edgeId === 'string') edgeId = q.edgeId;
    }
    if (typeof edgeId !== 'string' || edgeId.length === 0 || typeof instruction !== 'string' || instruction.trim().length === 0) {
      res.status(400).json({ ok: false, error: 'edgeId (query ?edgeId= or JSON body) and non-empty instruction (raw text body or JSON body.instruction) required' });
      return;
    }
    const edge = graphManager.getTaskEdge(edgeId);
    if (!edge) { res.status(404).json({ ok: false, error: 'edge not found' }); return; }
    // §5.3 #10-2 — 요청자 id 는 헤더(코덱스 다리)·쿼리·JSON 어디로 와도 같은 규칙이다. 서로 다르면 누구인지 모른다.
    const requester = resolveDispatchRequester(req.headers['x-vibisual-source-agent'], q.agentId, jsonBody.agentId);
    if (!requester.ok) { res.status(400).json({ ok: false, error: requester.reason }); return; }
    if (requester.agentId !== undefined && requester.agentId !== edge.sourceAgentId) {
      res.status(403).json({ ok: false, error: 'edge does not belong to the source agent' });
      return;
    }
    const requesterSub = resolveDispatchRequesterSub(req.headers['x-vibisual-source-subagent'], edge.sourceAgentId);
    if (!requesterSub.ok) { res.status(requesterSub.httpStatus).json({ ok: false, error: requesterSub.error }); return; }
    const requesterSubAgentId = requesterSub.subAgentId;
    const dispatchOrchestraRunId = orchestraRunForDispatch(commandQueues.values(), requesterSubAgentId);
    const dispatchOrchestraRun = dispatchOrchestraRunId ? graphManager.findOrchestraRun(dispatchOrchestraRunId) : undefined;
    if (dispatchOrchestraRun) {
      const participants = new Set([dispatchOrchestraRun.agentId, ...dispatchOrchestraRun.memberAgentIds]);
      if (dispatchOrchestraRun.phase !== 'dispatched' || dispatchOrchestraRun.endedAt !== undefined
        || !participants.has(edge.sourceAgentId) || !participants.has(edge.targetAgentId)) {
        res.status(409).json({ ok: false, error: 'orchestra-dispatch-outside-plan' });
        return;
      }
    }
    if ((edge.bundleRole ?? 'primary') !== 'primary') {
      res.status(400).json({ ok: false, error: 'dispatch only allowed on primary/command edge, not auto-artifact' });
      return;
    }
    const requestKeyParse = parseDispatchRequestKey(req.headers['x-vibisual-request-key'], q.requestKey, jsonBody.requestKey);
    if (!requestKeyParse.ok) { res.status(400).json({ ok: false, error: requestKeyParse.reason }); return; }
    const { requestKey } = requestKeyParse;
    // 재시도 키는 이미 끝난 결과를 돌려주는 자리다 — 바깥 프로세스는 자기가 누구인지 밝혀야 쓸 수 있다(생략으로 우회 ❌).
    //   키 없는 dispatch 는 종전 그대로(토큰만으로) 받는다.
    if (requestKey !== undefined && req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE && requester.agentId === undefined) {
      res.status(400).json({ ok: false, error: 'requester-required', detail: 'requestKey needs x-vibisual-source-agent header or ?agentId=' });
      return;
    }
    // §5.3 #10-2 위임 조회 — 부모가 이 위임의 대상에게 조회를 넘길 작업 목록. 목록이 곧 권한 범위라 이름을 밝힌 쪽만 넘긴다.
    const statusGrantsParse = parseDispatchStatusGrants(req.headers['x-vibisual-status-cmd-ids'], q.statusCmdIds, jsonBody.statusCmdIds);
    if (!statusGrantsParse.ok) { res.status(400).json({ ok: false, error: statusGrantsParse.reason }); return; }
    const statusGrants = statusGrantsParse.cmdIds;
    if (statusGrants.length && req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE && requester.agentId === undefined) {
      res.status(400).json({ ok: false, error: 'requester-required', detail: 'statusCmdIds needs x-vibisual-source-agent header or ?agentId=' });
      return;
    }
    const wait = parseDispatchWait(q.wait, jsonBody.wait);
    const fingerprint = dispatchRequestFingerprint(instruction, statusGrants);

    // 대기 여부: artifact 엣지의 target 이 실제 살아있는 에이전트면 결과 돌려줄 채널이 있음 → 홀드.
    // 없거나(returnFormat != 'both') artifact.targetAgentId 가 미등록이면 즉시 반환.
    const artifact = graphManager.getBundleArtifact(edgeId);
    const artifactTargetLive = artifact
      ? graphManager.findSnapshotAgent(artifact.targetAgentId) !== null
      : false;
    // 엣지 timeoutMs 가 양수면 그 ms, 미설정/0 이면 TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS(기본 0=무제한). 유효 timeout ≤0 이면 타이머 없이 타겟 완료까지 홀드(§5.3 미설정=무제한, i18n placeholder "unlimited").
    // §5.3 #10-2 — 제한시간이 지나면 대기만 푼다(엣지를 error 로 내리지 않는다).
    const timeoutMs = edge.timeoutMs && edge.timeoutMs > 0
      ? edge.timeoutMs
      : TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS;

    // §5.3 #10-2 — 같은 요청의 재시도면 **아무것도 새로 만들지 않는다**(서브에이전트·큐·엣지 상태 전부).
    //   큐 상한보다 먼저 본다 — 재시도는 큐를 늘리지 않으므로 꽉 찬 큐가 막을 일이 아니다.
    if (requestKey !== undefined) {
      const existing = dispatchJobs.findByRequestKey(edge.sourceAgentId, edgeId, requestKey);
      if (existing) {
        if (isDispatchRequestKeyConflict(existing, fingerprint)) {
          res.status(409).json({
            ok: false,
            error: 'request-key-reused-with-different-instruction',
            cmdId: existing.cmdId,
            statusUrl: dispatchStatusUrl(existing),
          });
          return;
        }
        const job = currentDispatchJob(existing.cmdId) ?? existing;
        logger.info(`dispatch(${edgeId}): request key reused → ${job.cmdId} (${job.status}) — not re-queued`);
        if (wait && artifactTargetLive && !isTerminalDispatchJobStatus(job.status)) {
          holdForDispatchResult(res, job.cmdId, timeoutMs, { reused: true });
          return;
        }
        markDispatchDeliveredOnFinish(res, job);
        res.json(dispatchResponseBody(job, { waited: false, reused: true, waitForResult: artifactTargetLive, timeoutMs }));
        return;
      }
    }

    // §5.3 #10-2 — 요청 키가 달라도, 같은 세션이 같은 지시로 띄우고 **아직 결과를 받지 못한** 작업이 있으면 새로 띄우지 않는다.
    //   조회가 거절·실패한 뒤 모델이 다시 dispatch 해도 같은 일이 두 번 돌지 않고 기존 cmdId 의 결과를 이어 받는다.
    //   세션을 모르면 묶지 않는다 — 누구의 기다림인지 모르는 채 남의 작업을 넘겨주지 않는다.
    if (artifactTargetLive && requesterSubAgentId !== undefined) {
      const pendingSame = dispatchJobs.findUndeliveredDuplicate({ sourceAgentId: edge.sourceAgentId, edgeId, fingerprint, requesterSubAgentId });
      if (pendingSame) {
        const job = currentDispatchJob(pendingSame.cmdId) ?? pendingSame;
        logger.info(`dispatch(${edgeId}): same instruction still awaiting its result → ${job.cmdId} (${job.status}) — not re-queued`);
        if (wait && !isTerminalDispatchJobStatus(job.status)) {
          holdForDispatchResult(res, job.cmdId, timeoutMs, { reused: true });
          return;
        }
        markDispatchDeliveredOnFinish(res, job);
        res.json(dispatchResponseBody(job, { waited: false, reused: true, waitForResult: true, timeoutMs }));
        return;
      }
    }

    // §5.3 #10-2 위임 조회 — 엣지 소스가 **지금** 읽을 수 있는 작업만 넘긴다(소유자이거나 살아 있는 위임을 쥔 쪽).
    //   서브에이전트를 만들기 전이다 — 거절하면서 빈 세션 탭을 남기지 않는다.
    const grantCheck = dispatchJobs.authorizeStatusGrants(edge.sourceAgentId, statusGrants);
    if (!grantCheck.ok) {
      res.status(grantCheck.reason === 'not-found' ? 404 : 403).json({
        ok: false,
        error: grantCheck.reason === 'not-found' ? 'status-grant-not-found' : 'status-grant-forbidden',
        cmdId: grantCheck.cmdId,
      });
      return;
    }

    const targetAgent = graphManager.findSnapshotAgent(edge.targetAgentId);
    if (!targetAgent) { res.status(404).json({ ok: false, error: 'target agent not found' }); return; }

    const sessionId = targetAgent.path;
    // §5.3 #9 (판올림 번호 발급 대기) — `/api/commands` 와 **같은 상한**. 이쪽은 남의 세션을 부르는
    //   경로라 A→B→A 로 서로를 채우는 고리가 성립한다. 상한 검사는 subAgent 를 만들기 **전**이다
    //   (뒤에 두면 거절하면서도 빈 세션 탭이 하나 남는다).
    const pendingForTarget = (commandQueues.get(sessionId) ?? []).filter(isPendingQueuedCommand).length;
    if (pendingForTarget >= COMMAND_QUEUE_MAX_PER_SESSION) {
      logger.warn(`dispatch(${edgeId}): refused — target queue already at ${COMMAND_QUEUE_MAX_PER_SESSION} (§5.3 #9)`);
      res.status(429).json({ ok: false, error: 'command-queue-full', limit: COMMAND_QUEUE_MAX_PER_SESSION });
      return;
    }
    // /api/commands 핸들러처럼 subAgent 를 새로 만들어 cmd.subAgentId 에 싣는다 — 그래야 `processNextCommand → subAgentManager.execute` 가 새 Claude 서브프로세스를 띄우고 IDE 에 탭이 뜬다(null 이면 execute 가 조용히 return).
    const newSub = subAgentManager.create(targetAgent.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-edge${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId,
      ...(dispatchOrchestraRunId ? { orchestraRunId: dispatchOrchestraRunId } : {}),
    };
    // §5.3 #10-2 — 큐에 넣기 **전에** 장부에 적는다. 넣은 직후 동기로 끝나도(스폰 실패 등) 끝을 적을 자리가 이미 있어야 한다.
    dispatchJobs.register({
      cmdId: cmd.id,
      edgeId,
      sourceAgentId: edge.sourceAgentId,
      targetAgentId: targetAgent.id,
      ...(requestKey !== undefined ? { requestKey } : {}),
      fingerprint,
      ...(statusGrants.length ? { statusGrants } : {}),
      // 반환 엣지가 있으면 부른 쪽이 결과를 받아야 한다 — 받기 전에는 그 세션의 턴이 완료로 끝나지 않는다.
      ...(artifactTargetLive ? { expectsResult: true } : {}),
      ...(requesterSubAgentId !== undefined ? { requesterSubAgentId } : {}),
    });
    if (dispatchOrchestraRun?.agentId === edge.sourceAgentId && dispatchOrchestraRun.plan?.entryAgentId === targetAgent.id) {
      orchestraResults.start(dispatchOrchestraRun.runId, cmd.id);
    }
    const queue = commandQueues.get(sessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(sessionId, queue);

    graphManager.setTaskEdgeStatus(edgeId, 'executing');
    if (artifact) graphManager.setTaskEdgeStatus(artifact.id, 'executing');

    // §5.3 #28 (L) — 타겟이 conti-mode 면 task_edge 출처로 workId 발급. 인플라이트가 있으면 그대로(같은 work 연속) — reset 은 사용자 명시 '새 콘티'뿐.
    const targetCfg = graphManager.getAgentConfig(targetAgent.id);
    if (targetCfg?.customMode === 'conti') {
      graphManager.startContiWork(targetAgent.id, 'task_edge');
    }

    broadcastSnapshot();
    saveCheckpoint();

    processNextCommand(sessionId);

    // §5.3 #10-2 — 홀드 대상이 아니거나 `wait=false` 면 곧바로 돌려준다. 결과는 `statusUrl` 로 다시 받는다.
    if (!artifactTargetLive || !wait) {
      const job = currentDispatchJob(cmd.id);
      if (job) markDispatchDeliveredOnFinish(res, job);
      res.json(job
        ? dispatchResponseBody(job, { waited: false, reused: false, waitForResult: artifactTargetLive, timeoutMs })
        : { ok: true, dispatched: true, cmdId: cmd.id, waited: false });
      return;
    }

    holdForDispatchResult(res, cmd.id, timeoutMs, { reused: false });
  });

  /** §5.3 #10-2 (위임 결과 복구) — 조회·취소가 함께 쓰는 요청자 판정. loopback 유입은 이름이 필수다(생략으로 우회 ❌). */
  //   `purpose` — 조회(`'read'`)만 위임 조회를 받는다. 취소(`'cancel'`)는 소유자만.
  const lookupDispatchJobForRequest = (
    req: express.Request,
    cmdId: string,
    purpose: 'read' | 'cancel',
  ): { ok: true; job: DispatchJob; requesterAgentId?: string } | { ok: false; httpStatus: number; error: string } => {
    const q = req.query as { agentId?: unknown };
    const requester = resolveDispatchRequester(req.headers['x-vibisual-source-agent'], q.agentId);
    if (!requester.ok) return { ok: false, httpStatus: 400, error: requester.reason };
    const lookup = dispatchJobs.get(cmdId, {
      ...(requester.agentId !== undefined ? { requesterAgentId: requester.agentId } : {}),
      fromLoopback: req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE,
      purpose,
    });
    if (!lookup.ok) return { ok: false, httpStatus: DISPATCH_LOOKUP_HTTP_STATUS[lookup.reason], error: lookup.reason };
    return { ok: true, job: currentDispatchJob(cmdId) ?? lookup.job, ...(requester.agentId !== undefined ? { requesterAgentId: requester.agentId } : {}) };
  };

  /** §5.3 #10-2 (위임 결과 복구) — GET /api/task-edges/dispatch/:cmdId — 위임 작업의 상태·결과.
   *  대기 소켓이 끊겼거나 `wait=false` 로 먼저 돌려받았으면 여기서 받는다. 장부는 메모리라 앱 재시작 뒤에는 404 다.
   *  ⑨ `?waitMs=N` 이면 끝나거나 N ms(상한 120초)가 지날 때까지 붙든다 — 제한시간·close 는 대기만 걷는다. */
  app.get('/api/task-edges/dispatch/:cmdId', (req, res) => {
    const cmdId = req.params.cmdId;
    const found = lookupDispatchJobForRequest(req, cmdId, 'read');
    if (!found.ok) { res.status(found.httpStatus).json({ ok: false, error: found.error }); return; }
    const stop = waitForDispatchStatus({
      cmdId,
      initial: found.job,
      waitMs: parseDispatchStatusWaitMs((req.query as { waitMs?: unknown }).waitMs),
      waiters: dispatchWaiters,
      current: () => currentDispatchJob(cmdId),
      respond: (job, { waited, timedOut }) => {
        if (res.headersSent) return;
        // 붙든 사이 조회 자격이 달라졌을 수 있다(위임 조회는 그 위임이 도는 동안만) — 풀 때 한 번 더 판정한다.
        const again = waited ? lookupDispatchJobForRequest(req, cmdId, 'read') : { ok: true as const, job };
        if (!again.ok) { res.status(again.httpStatus).json({ ok: false, error: again.error }); return; }
        // §5.3 #10-2 — 결과를 받은 것으로 적는 쪽은 **띄운 에이전트 자신**의 조회뿐이다. 위임 조회자·앱 화면이 읽은 것은 그 턴이 받은 것이 아니다.
        if (found.requesterAgentId !== undefined && found.requesterAgentId === again.job.sourceAgentId) markDispatchDeliveredOnFinish(res, again.job);
        // 조회자 자신의 id 를 싣는다 — 위임 조회자에게 소스 id 를 돌려주지 않는다. `ok` 는 조회의 성공이고, 결과 여부는 `pending` 이 말한다.
        res.json({ ok: true, job: toDispatchJobView(again.job), statusUrl: dispatchStatusUrl(again.job, found.requesterAgentId),
          ...(waited ? { waited: true } : {}), ...(timedOut ? { timedOut: true } : {}),
          ...(isDispatchResultPending(again.job) ? { pending: true, next: dispatchPendingNext(again.job) } : {}) });
      },
    });
    res.on('close', () => { if (!res.writableEnded) stop(); });
  });

  /** §5.3 #10-2 (위임 결과 복구) — POST /api/task-edges/dispatch/:cmdId/cancel — 위임 작업 취소.
   *  장부만 바꾸지 않는다. 안 나간 명령은 큐에서 걷고, 도는 명령은 기존 중지(`subAgentManager.stop`)로 끊는다 —
   *  close 핸들러가 `[Stopped by user]` 로 봉합한 결과가 완료 콜백을 지나 `cancelled` 로 적힌다. */
  app.post('/api/task-edges/dispatch/:cmdId/cancel', (req, res) => {
    const found = lookupDispatchJobForRequest(req, req.params.cmdId, 'cancel');
    if (!found.ok) { res.status(found.httpStatus).json({ ok: false, error: found.error }); return; }
    if (isTerminalDispatchJobStatus(found.job.status)) {
      res.status(409).json({ ok: false, error: 'already-finished', job: toDispatchJobView(found.job) });
      return;
    }
    const orchestraRunId = orchestraResults.activeRunIds().find((id) => orchestraResults.isEntry(id, found.job.cmdId));
    if (orchestraRunId) {
      dispatchJobs.markCancelRequested(found.job.cmdId);
      cancelOrchestraWork(orchestraRunId, 'orchestra dispatch cancelled by requester');
      broadcastSnapshot();
      saveCheckpoint();
      const job = currentDispatchJob(found.job.cmdId);
      res.json({ ok: true, cancelled: true, ...(job ? { job: toDispatchJobView(job) } : {}) });
      return;
    }
    const queued = findQueuedDispatchCommand(found.job.cmdId);
    if (!queued) {
      // 큐에도 없고 끝 기록도 없다 — 무엇을 끊을지 모른다. 끝 상태를 지어내지 않는다.
      res.status(409).json({ ok: false, error: 'command-not-found', job: toDispatchJobView(found.job) });
      return;
    }
    const { sessionId, cmd } = queued;
    dispatchJobs.markCancelRequested(cmd.id);
    if (cmd.status === 'queued') {
      commandQueues.set(sessionId, (commandQueues.get(sessionId) ?? []).filter((c) => c !== cmd));
      settleDispatchCommand(cmd, {
        outcome: { status: 'cancelled', errorMessage: 'cancelled before start' },
        updateEdge: true,
        neverStarted: true,
      });
      logger.info(`dispatch cancel: ${cmd.id} removed from queue before start`);
      broadcastSnapshot();
      saveCheckpoint();
      const job = currentDispatchJob(cmd.id);
      res.json({ ok: true, cancelled: true, ...(job ? { job: toDispatchJobView(job) } : {}) });
      return;
    }
    const stopped = cmd.subAgentId ? subAgentManager.stop(cmd.subAgentId) : false;
    const job = currentDispatchJob(cmd.id) ?? found.job;
    if (!stopped) {
      // 자식 없이 executing 으로 굳은 명령 — 좀비 봉합(`sealZombieExecutingCommands`)이 곧 걷고 그 끝이 장부에 적힌다.
      res.status(409).json({ ok: false, error: 'not-running', job: toDispatchJobView(job) });
      return;
    }
    logger.info(`dispatch cancel: ${cmd.id} stop requested (sub=${cmd.subAgentId ?? '-'})`);
    res.status(202).json({ ok: true, cancelling: true, job: toDispatchJobView(job), statusUrl: dispatchStatusUrl(job) });
  });

  return { pendingDispatchResultsFor, settleDispatchCommand };
}
