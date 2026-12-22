/** 돌고 있는 턴에 이어 넣는 말과, 지금 바로 실행하려고 끊는 일(§5.5). */
import type { QueuedCommand } from '@vibisual/shared';
import { engineForProvider, isLockedLiveFollowUpRecord } from '@vibisual/shared';
import { heirCutByImmediate } from '@vibisual/shared';
import { prioritizeImmediateFollowUp } from '../services/immediateFollowUpQueue.js';
import { findLiveFollowUpBase, settleLockedLiveFollowUp, trySendLiveFollowUp } from '../services/liveFollowUp.js';
import { LiveFollowUpTranscriptWatch, liveFollowUpEvidenceTarget } from '../services/liveFollowUpEvidence.js';
import { resolveSessionTranscript } from '../services/sessionLivenessProbe.js';
import { isCodexAppServerTurnRunning, steerCodexAppServerTurn } from '../services/codexRunner.js';
import { graphManager } from '../services/projectGraphManager.js';
import { resolveLedgerLineage } from '../services/sessionLedger.js';
import { fileSize as ledgerFileSize } from '../services/insuranceVault.js';
import { recordLedgerDirective } from '../services/sessionLedgerIntake.js';
import { getSessionJsonlPath } from '../services/sessionDiscovery.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { type DispatchJobOutcome } from '../services/taskEdgeDispatchJobs.js';
import { logger } from '../logger.js';
import type { EngineContext } from './engineContext.js';

interface LiveFollowUpDeps extends Pick<EngineContext, 'commandQueues' | 'scheduleCheckpoint' | 'broadcastSnapshot' | 'processNextCommand'> {
  readonly completedCommandArchive: Map<string, QueuedCommand[]>;
  readonly settleDispatchCommand: (cmd: QueuedCommand, options?: { outcome?: DispatchJobOutcome; updateEdge?: boolean; neverStarted?: boolean; }) => void;
  readonly archiveCompletedCommands: (sessionId: string, cmds: QueuedCommand[]) => void;
  readonly sealStoppedHeir: (c: QueuedCommand, silentStartedAt: number | undefined) => QueuedCommand;
}

export function createLiveFollowUp({
  commandQueues, scheduleCheckpoint, broadcastSnapshot, processNextCommand, completedCommandArchive,
  settleDispatchCommand, archiveCompletedCommands, sealStoppedHeir,
}: LiveFollowUpDeps) {
  /*
   * §5.10 — 기억 카드 브리핑·세션 리플렉션은 없다(기억·브레인 축 폐기).
   * 세션 끝마다 `claude -p` 자식을 띄우는 리플렉션을 되살리지 마라 — 끈 사람에게도 토큰이 샌다.
   * 되풀이한 절차를 굳히는 일은 `autoGoalService` 가 한다(LLM 을 부르지 않는다).
   */

  /** §5.26 (K-a) ⓐ — 엔진이 받은 덧말을 지시 원문으로 적는다. 위치는 받은 순간 대화록 크기. */
  function recordFollowUpToLedger(sessionId: string, subAgentId: string | null, message: { id: string; text: string; deliveredAt: number }): void {
    if (!subAgentId) return;
    const agent = graphManager.getAgentBySession(sessionId);
    const sub = subAgentManager.getSub(subAgentId);
    if (!agent || !sub) return;
    const cwd = graphManager.getAgentCwd(sessionId);
    const offset = cwd && sub.sessionId ? ledgerFileSize(getSessionJsonlPath(cwd, sub.sessionId)) : null;
    recordLedgerDirective((input) => graphManager.recordLedgerEntry(input), {
      projectName: graphManager.getAgentProjectName(agent.id),
      lineageId: resolveLedgerLineage(sub, sub.sessionId ?? ''),
      id: `fu:${message.id}`,
      text: message.text,
      origin: {
        ...(sub.sessionId ? { sessionId: sub.sessionId } : {}),
        ...(offset !== null ? { offset } : {}),
        at: message.deliveredAt,
        via: 'queue',
      },
      agentId: agent.id,
      subAgentId,
    }, (m, e) => logger.warn(m, e as Error));
  }

  /** Explicit live input uses the active engine's acknowledgement protocol. */
  function deliverLiveFollowUp(cmd: QueuedCommand, sessionId: string): boolean {
    // Drain only untouched live inputs. Rejected or uncertain deliveries require a user choice.
    const drainNext = (): void => {
      for (const next of [...(commandQueues.get(sessionId) ?? [])]) {
        if (next.subAgentId !== cmd.subAgentId || next.status !== 'queued'
          || next.dispatchMode !== 'steer' || next.liveDelivery) continue;
        // A synchronous rejection settles this input immediately; continue to the next.
        if (deliverLiveFollowUp(next, sessionId)) break;
      }
    };
    return trySendLiveFollowUp(cmd, {
      getQueue: () => commandQueues.get(sessionId),
      canSend: (id) => isCodexAppServerTurnRunning(id) || subAgentManager.canSendLiveFollowUp(id),
      send: (id, input, onReceived) => isCodexAppServerTurnRunning(id)
        ? steerCodexAppServerTurn(id, { text: input.text, images: input.attachments })
        : subAgentManager.sendLiveFollowUp(id, input, onReceived),
      onChange: () => {
        graphManager.invalidateCommandSnapshot(sessionId);
        scheduleCheckpoint();
        broadcastSnapshot();
      },
      // §5.5 #17-18 ⑫ (d) — Claude queued it; later inputs need not wait for its step boundary.
      onReceived: drainNext,
      onSettled: () => {
        drainNext();
        processNextCommand(sessionId);
      },
      onDelivered: (message) => { if (!cmd.agentIngress) recordFollowUpToLedger(sessionId, cmd.subAgentId, message); },
    });
  }

  /**
   * §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영]을 클로드 대화록과 대조해, 엔진이 받아 간 기록이 나오면 바탕 턴의 전달됨 덧말로 옮긴다.
   * 증거가 없으면 그대로 둔다(다시 보내지 않는다). 5초 리컨사일 루프가 부른다(새 타이머 ❌). 코덱스는 대화록 모양이 달라 타지 않는다.
   */
  const lockedFollowUpWatch = new LiveFollowUpTranscriptWatch();
  function reconcileLockedLiveFollowUps(): void {
    const locked = new Set<string>();
    for (const [sessionId, queue] of commandQueues) {
      for (const cmd of queue) {
        if (!isLockedLiveFollowUpRecord(cmd) || !cmd.subAgentId) continue;
        locked.add(cmd.id);
        const sub = subAgentManager.getSub(cmd.subAgentId);
        if (!sub?.sessionId || engineForProvider(graphManager.getAgentConfig(sub.parentAgentId)?.provider) !== 'claude') continue;
        const transcript = resolveSessionTranscript(sub.sessionId);
        if (!transcript) continue;
        void lockedFollowUpWatch.check(cmd.id, transcript.file, transcript.bytes, liveFollowUpEvidenceTarget(cmd))
          .then((deliveredAt) => { if (deliveredAt !== null) settleLockedFollowUpFromEvidence(sessionId, cmd, deliveredAt); })
          .catch((err: unknown) => {
            logger.warn(`[follow-up] transcript check failed for ${cmd.id}: ${err instanceof Error ? err.message : String(err)}`);
          });
      }
    }
    lockedFollowUpWatch.retain(locked);
  }

  function settleLockedFollowUpFromEvidence(sessionId: string, cmd: QueuedCommand, deliveredAt: number): void {
    const queue = commandQueues.get(sessionId);
    if (!queue?.includes(cmd)) return;
    const base = findLiveFollowUpBase(cmd, [...queue, ...(completedCommandArchive.get(sessionId) ?? [])]);
    if (!base || !settleLockedLiveFollowUp(queue, cmd, base, deliveredAt)) return;
    lockedFollowUpWatch.forget(cmd.id);
    if (!cmd.agentIngress) recordFollowUpToLedger(sessionId, cmd.subAgentId, { id: cmd.id, text: cmd.text, deliveredAt });
    logger.info(`[follow-up] ${cmd.id} confirmed delivered by the engine transcript (turn ${base.id})`);
    graphManager.invalidateCommandSnapshot(sessionId);
    scheduleCheckpoint();
    broadcastSnapshot();
  }

  /**
   * Immediate interrupts the current turn and runs the selected input as a separate command.
   * Preserve the queue, prefer sealing/soft interruption, then fall back to stopping the child.
   * A true result means completion will pump the queue; the caller must not dispatch twice.
   */
  function interruptForImmediateCommand(cmd: QueuedCommand, sessionId: string): boolean {
    const subId = cmd.subAgentId;
    if (!subId) return false;
    // 한 턴을 실제로 처리 중일 때만 — 명령 사이에 idle 로 살아 있는 persistent 자식은 끊을 이유가 없다.
    const processing = subAgentManager.isSubProcessingCommand(subId);
    // §5.3 #9-1 (P)(b) — 도는 것이 조용한 압축이면 사용자에게 "도는 턴"은 그 진행을 물려받은 명령이다. 아래 세 갈래는 CLI 의 압축만 끊으므로,
    //   그 명령을 먼저 중지됨으로 봉합한다 — 안 하면 압축이 끝나자마자 그 명령이 맨 앞에서 나가 덧말이 뒤로 밀린다.
    if (processing) sealHeirCutByImmediate(cmd, sessionId);
    // stop may complete synchronously. Choose the requested input before completion
    // pumps the queue, retaining every other queued message for its later turn.
    const queue = commandQueues.get(sessionId);
    if (queue) prioritizeImmediateFollowUp(queue, cmd);
    if (!processing) return false;
    // 그 턴이 이미 답을 내고 백단 여운 때문에 봉인만 붙들려 있으면 끊을 턴이 없다 — 붙든 봉인을 지금 확정해 이 덧말을 다음 턴으로 보낸다.
    //   여기에 인터럽트를 쏘지 마라 — 3초 뒤 하드 킬로 떨어져 감시까지 죽고, 닫힌 창구에 덧말을 쓰다 `write after end` 로 세션이 멈춘다.
    if (subAgentManager.sealHeldTurnNow(subId)) {
      logger.info(`[follow-up] held turn sealed sub=${subId} cmd=${cmd.id} — dispatched without killing the child`);
      return true;
    }
    // 먼저 **소프트 인터럽트**를 시도한다 — 프로세스를 죽이지 않으므로 그 세션이 띄워 둔 백그라운드
    //   감시(`Monitor` · `Bash run_in_background`)가 살아남는다(§5.5 #17-9 ⑩ 의 동반 사망 방지).
    //   보내지 못했을 때만 종전 하드 킬로 내려간다.
    if (subAgentManager.softInterrupt(subId)) {
      logger.info(`[follow-up] soft interrupt sub=${subId} cmd=${cmd.id} (watches kept alive)`);
      return true;
    }
    const stopped = subAgentManager.stop(subId);
    logger.info(`[follow-up] immediate interrupt sub=${subId} cmd=${cmd.id} stopped=${stopped}`);
    return stopped;
  }

  /**
   * §5.3 #9-1 (P)(b) — [즉시] 덧말이 끊을 턴이 조용한 압축을 물려받은 명령이면, 큐에서 빼 `[Stopped by user]` 로 봉합해 대화에 남긴다. 봉합했으면 true.
   * 고르는 규칙은 화면·두 [중지]와 같은 `silentPreCompactHeirs` 를 타는 `heirCutByImmediate` 한 곳. 위임 장부는 "나가기 전 취소"로 내린다(CLI 에 닿은 적이 없다).
   * 지휘(오케스트라) 명령은 런 정산이 따로 있어(`DELETE /api/commands`) 봉합하지 않는다.
   */
  function sealHeirCutByImmediate(cmd: QueuedCommand, sessionId: string): boolean {
    const queue = commandQueues.get(sessionId);
    if (!queue) return false;
    const cut = heirCutByImmediate(queue, cmd);
    if (!cut || cut.heir.orchestraRunId) return false;
    const idx = queue.indexOf(cut.heir);
    if (idx < 0) return false;
    queue.splice(idx, 1);
    settleDispatchCommand(cut.heir, { outcome: { status: 'cancelled', errorMessage: 'stopped by user before start' }, updateEdge: true, neverStarted: true });
    archiveCompletedCommands(sessionId, [sealStoppedHeir(cut.heir, cut.startedAt)]);
    logger.info(`[follow-up] immediate ${cmd.id} cut ${cut.heir.id} riding a silent compact — sealed as stopped (§5.3 #9-1 (P)(b))`);
    return true;
  }

  return { deliverLiveFollowUp, reconcileLockedLiveFollowUps, interruptForImmediateCommand };
}
