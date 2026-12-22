/** 감시자의 판정을 읽어 승인 · 재작업 · 사람에게 넘기기를 정한다(§5.3 #10-3). */
import { randomUUID } from 'node:crypto';
import { TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT, TASK_EDGE_AUTO_REWORK_COMMAND_LABEL, VERIFICATION_VERDICT_SCHEMA_GUIDE } from '@vibisual/shared';
import type { QueuedCommand, TaskEdge, EscalationReason } from '@vibisual/shared';
import { AutoAgentRuntime } from '../services/autoAgentRuntime.js';
import { graphManager } from '../services/projectGraphManager.js';
import { recordOrchestraVerification } from '../services/orchestraRuntime.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import { parseCritiqueVerdict } from '../services/critiqueVerdict.js';
import type { EngineContext } from './engineContext.js';

interface CritiqueDeps extends Pick<EngineContext, 'orchestraResults' | 'commandQueues' | 'broadcastSnapshot' | 'saveCheckpoint' | 'processNextCommand' | 'scheduleCheckpoint'> {
  readonly autoAgentRuntime: AutoAgentRuntime;
  readonly orchestraSelfReworks: Map<string, number>;
}

export function createCritique({
  orchestraResults, commandQueues, broadcastSnapshot, saveCheckpoint, processNextCommand, autoAgentRuntime,
  scheduleCheckpoint, orchestraSelfReworks,
}: CritiqueDeps) {
  // critique 런타임(§5.3) — reject 판정이 실제 재작업을 일으킨다.
  // 작업자 완료 → `getIncomingCritiqueEdges` 의 primary 엣지마다 `dispatchCritiqueWatcher`(cmd.edgeId=critique.id) → watcher 응답 →
  // `handleCritiqueCompletion` 판정 파싱 → reject + 'force-rework' 면 상한 안에서 auto-rework 자매 엣지로 재작업, 넘으면 'comment-only' 강등
  // + 자매 엣지 제거 + 에스컬레이션 → 재작업이 끝나면 다시 critique(횟수 누적).
  // 한계: `critiqueTiming='intermediate'` 도 'final' 처럼 Stop 훅(1회 완료) 시점에 발사된다.

  /** Critique watcher 발사: source 에이전트의 세션 큐에 비평 지시 명령을 push.
   *  - isFreshCycle=true 면 reworkCount 0 으로 리셋, 아니면 유지(연속 사이클).
   *  - 이미 critique 엣지가 executing 이면 중복 발사 방지(no-op). */
  function dispatchCritiqueWatcher(
    edge: TaskEdge,
    contextResult: string | null,
    isFreshCycle: boolean,
    orchestraRunId?: string,

  ): void {
    if (orchestraRunId && graphManager.findOrchestraRun(orchestraRunId)?.phase !== 'dispatched') return;

    if (orchestraRunId) orchestraResults.expectCritique(orchestraRunId, edge.id);
    if (edge.status === 'executing' && !orchestraRunId) {
      logger.debug?.(`[critique] skip dispatch — edge ${edge.id} already executing`);
      return;
    }
    const watcher = graphManager.findSnapshotAgent(edge.sourceAgentId);
    const target = graphManager.findSnapshotAgent(edge.targetAgentId);
    if (!watcher) {
      logger.warn(`[critique] watcher agent not found: ${edge.sourceAgentId} (edge ${edge.id})`);
      return;
    }
    const watcherSessionId = watcher.path;
    const targetLabel = target?.label ?? edge.targetAgentId;

    if (isFreshCycle && !orchestraRunId) graphManager.bumpCritiqueReworkCount(edge.id, 'reset');
    const currentRework = orchestraRunId ? orchestraResults.reworkCount(orchestraRunId, edge.id) : edge.reworkCount ?? 0;
    const maxRework = Math.min(edge.maxReworkCount ?? 3, TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT);
    const cyclePhase = currentRework === 0
      ? '(initial review)'
      : `(rework cycle ${currentRework}/${maxRework})`;

    const contextBlock = contextResult && contextResult.trim().length > 0
      ? `\n\n=== Target [${targetLabel}] just completed work ===\n${contextResult.trim()}\n`
      : `\n\n=== Target [${targetLabel}] just completed work (no result snippet captured) ===\n`;

    // §5.3 #10-3 — 구조화 판정을 요구한다. "애매하면 APPROVE" 같은 문구를 넣지 마라 — fail-open 이 프롬프트에 박힌다.
    const responseGuide = `\n\n${VERIFICATION_VERDICT_SCHEMA_GUIDE}\n`;

    const instruction = `${edge.command}${cyclePhase}${contextBlock}${responseGuide}`;

    const newSub = subAgentManager.create(watcher.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-critq${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId: edge.id,
      ...(orchestraRunId ? { orchestraRunId } : {}),
    };
    const queue = commandQueues.get(watcherSessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(watcherSessionId, queue);

    graphManager.setTaskEdgeStatus(edge.id, 'executing');
    broadcastSnapshot();
    saveCheckpoint();
    processNextCommand(watcherSessionId);
    logger.info(`[critique] dispatched watcher edge=${edge.id} watcher=${watcher.label} target=${targetLabel} cycle=${currentRework}/${maxRework}`);
  }

  /**
   * §5.3 #10-3 — 이 세션을 품은 auto-agent 의 활성 검증 런(워커 sessionId 는 `AutoAgentSummary.spawnedAgentIds`).
   * 어느 런에도 안 속하는 수동 엣지면 null — 그때는 엣지별 카운트를 쓴다.
   */
  function findActiveRunForAgentSession(agentSessionId: string | undefined): { runId: string; autoAgentId: string } | null {
    if (!agentSessionId) return null;
    const summaries = graphManager.getAutoAgentSummaries();
    for (const [autoAgentId, summary] of Object.entries(summaries)) {
      if (!summary?.spawnedAgentIds?.includes(agentSessionId)) continue;
      const run = graphManager.getActiveAutoAgentRun(autoAgentId);
      if (run) return { runId: run.runId, autoAgentId };
    }
    return null;
  }

  /** §5.3 #10-3 — 런이 사람을 부른다. 재작업 상한을 넘으면 권한만 조용히 낮추고 로그로 끝내지 않는다(포기한 줄도 모른다) — 기존 질문 카드 경로로 띄운다(새 카드 계열 ❌). */
  function escalateAutoAgentRun(autoAgentId: string, runId: string, reason: EscalationReason, detail?: string): void {
    const run = graphManager.closeAutoAgentRun(runId, 'escalated', reason);
    if (!run) return;
    const bubble = graphManager.getSnapshot().agents.find((a) => a.path === autoAgentId);
    if (!bubble) return;
    const reasonText: Record<EscalationReason, string> = {
      'budget-exhausted': `재작업 예산 ${run.reworkBudget}회를 다 썼는데 통과하지 못했습니다.`,
      'verification-failed': '검증이 실패한 채로 남았습니다.',
      'irreversible-action': '되돌릴 수 없는 작업이라 승인이 필요합니다.',
      'no-evidence': '통과했다는 보고는 있었지만 실행 증거가 없습니다.',
    };
    graphManager.addAgentQuestions({
      id: randomUUID(),
      agentId: bubble.id,
      items: [{
        question: `${reasonText[reason]}${detail ? `\n${detail}` : ''}\n\n요청: ${run.userRequest.slice(0, 300)}\n\n어떻게 할까요?`,
        header: '자율 루프가 사람을 부릅니다',
        prompts: [
          '수용 기준을 다시 알려줄 테니 그 기준으로 다시 진행해 주세요.',
          '지금까지 한 것만 남기고 이 런은 닫아 주세요.',
          '재작업 예산을 늘려서 계속 시도해 주세요.',
        ],
      }],
      note: `run ${run.runId} · 증거 ${run.attempts.length}건(통과 ${run.attempts.filter((a) => a.ok).length}건)`,
      createdAt: Date.now(),
    });
    autoAgentRuntime.handleRunClosed(autoAgentId, 'escalated', reason);
    logger.warn(`[run] escalated run=${runId} reason=${reason} agent=${autoAgentId}`);
  }

  /** Watcher 의 critique 응답이 완료되었을 때 호출. verdict 파싱 + (필요 시) auto-rework 발사 또는 에스컬레이션. */
  function handleCritiqueCompletion(edge: TaskEdge, watcherResult: string | undefined, orchestraRunId?: string): void {
    if (edge.kind !== 'critique' || (edge.bundleRole ?? 'primary') !== 'primary') return;
    const { verdict, reason, attempts } = parseCritiqueVerdict(watcherResult ?? '');
    const authority = edge.critiqueAuthority ?? 'force-rework';
    logger.info(`[critique] verdict=${verdict} authority=${authority} edge=${edge.id} evidence=${attempts.length}`);
    // §5.3 #10-6 (B) — 런 검수의 마지막 판정을 그 런에 적는다("받음"과 "확인됨"을 가르는 근거). 판정 흐름은 아래 그대로다.
    if (orchestraRunId && graphManager.updateOrchestraRun(orchestraRunId, (r) => recordOrchestraVerification(r, verdict, attempts, Date.now()))) {
      scheduleCheckpoint();
    }
    // §5.3 #10-6 (F) — 직접 하기 런은 결과 수집기에 없다(엔트리 위임이 없다). 재작업 예산을 따로 센다.
    const selfRun = orchestraRunId ? graphManager.findOrchestraRun(orchestraRunId)?.plan?.topology === 'self' : false;

    // §5.3 #10-3 — 이 판정의 검증 런을 찾아 증거를 서버에 적재한다. 대상(작업자) 세션 기준 — 검수받는 쪽이 런의 주인이다.
    const targetAgent = graphManager.findSnapshotAgent(edge.targetAgentId);
    const runRef = orchestraRunId ? null : findActiveRunForAgentSession(targetAgent?.path);
    if (runRef) {
      for (const attempt of attempts) graphManager.appendVerificationAttempt(runRef.runId, attempt);
      graphManager.setAutoAgentRunVerdict(runRef.runId, verdict, reason);
      if (verdict === 'approve') {
        // 승인이라도 **통과 증거가 없으면** closeAutoAgentRun 이 verified 를 거부하고
        // no-evidence 로 떨어뜨린다(= 완료는 서버가 소유한다).
        const closed = graphManager.closeAutoAgentRun(runRef.runId, 'verified');
        if (closed?.status === 'escalated') {
          escalateAutoAgentRun(runRef.autoAgentId, runRef.runId, 'no-evidence');
        } else if (closed?.status === 'verified') {
          autoAgentRuntime.handleRunClosed(runRef.autoAgentId, 'verified');
        }
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
      if (verdict === 'held') {
        // 판정 불명 — 통과시키지 않는다. 런을 연 채 화면에 보류로 남긴다.
        logger.warn(`[critique] verdict held (no structured evidence) — run=${runRef.runId} edge=${edge.id}`);
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
    } else if (verdict !== 'reject') {
      return; // 런 밖의 수동 엣지 — 종전 동작 유지(approve/held 는 사이클 종료)
    }

    if (verdict !== 'reject') return;
    if (authority !== 'force-rework') return; // comment-only → 강제 없음

    const reworkEdge = graphManager.getBundleAutoRework(edge.id);
    if (!reworkEdge) {
      logger.warn(`[critique] reject but no auto-rework sister edge — edge=${edge.id}`);
      return;
    }
    const maxRework = Math.min(edge.maxReworkCount ?? 3, TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT);
    const selfReworkKey = orchestraRunId ? `${orchestraRunId}\u0000${edge.id}` : '';
    const nextCount = (orchestraRunId
      ? (selfRun ? orchestraSelfReworks.get(selfReworkKey) ?? 0 : orchestraResults.reworkCount(orchestraRunId, edge.id))
      : edge.reworkCount ?? 0) + 1;

    // §5.3 #10-3 — 예산은 런 단위로 센다(엣지마다 세면 reviewer·tester 각 3번 = 실제 6번이 된다).
    if (orchestraRunId && selfRun) {
      if (nextCount > maxRework) return;
      orchestraSelfReworks.set(selfReworkKey, nextCount);
    } else if (orchestraRunId) {
      if (!orchestraResults.consumeRework(orchestraRunId, edge.id, maxRework)) return;
    } else if (runRef) {
      const consumed = graphManager.consumeAutoAgentRework(runRef.runId);
      if (consumed && !consumed.withinBudget) {
        escalateAutoAgentRun(runRef.autoAgentId, runRef.runId, 'budget-exhausted', reason);
        broadcastSnapshot();
        saveCheckpoint();
        return;
      }
    } else if (nextCount > maxRework) {
      // 런 밖의 수동 엣지 — 종전 동작(강등) 유지.
      graphManager.downgradeCritiqueAuthority(edge.id);
      logger.warn(`[critique] maxReworkCount ${maxRework} exceeded — downgraded to comment-only. edge=${edge.id}`);
      broadcastSnapshot();
      saveCheckpoint();
      return;
    }
    if (!orchestraRunId) graphManager.bumpCritiqueReworkCount(edge.id, 'increment');

    // auto-rework 자매 엣지로 작업자에게 재작업 지시 dispatch
    const worker = graphManager.findSnapshotAgent(reworkEdge.targetAgentId);
    const watcher = graphManager.findSnapshotAgent(reworkEdge.sourceAgentId);
    if (!worker) {
      logger.warn(`[critique] rework target not found — edge=${reworkEdge.id}`);
      return;
    }
    const watcherLabel = watcher?.label ?? reworkEdge.sourceAgentId;
    const reasonBlock = watcherResult && watcherResult.trim().length > 0
      ? `\n\n=== Reviewer [${watcherLabel}] feedback ===\n${watcherResult.trim()}\n`
      : '\n';
    const instruction = `${TASK_EDGE_AUTO_REWORK_COMMAND_LABEL} (cycle ${nextCount}/${maxRework})${reasonBlock}\nAddress the feedback and continue.`;

    const newSub = subAgentManager.create(worker.id);
    const cmd: QueuedCommand = {
      id: `cmd-${Date.now().toString(36)}-rework${Math.random().toString(36).slice(2, 5)}`,
      text: instruction,
      timestamp: Date.now(),
      subAgentId: newSub.id,
      status: 'queued',
      edgeId: reworkEdge.id,
      ...(orchestraRunId ? { orchestraRunId } : {}),
    };
    const workerSessionId = worker.path;
    const queue = commandQueues.get(workerSessionId) ?? [];
    queue.push(cmd);
    commandQueues.set(workerSessionId, queue);

    graphManager.setTaskEdgeStatus(reworkEdge.id, 'executing');
    broadcastSnapshot();
    saveCheckpoint();
    processNextCommand(workerSessionId);
    logger.info(`[critique] dispatched rework edge=${reworkEdge.id} worker=${worker.label} cycle=${nextCount}/${maxRework}`);
  }

  return { dispatchCritiqueWatcher, handleCritiqueCompletion };
}
