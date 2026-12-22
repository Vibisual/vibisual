/** 세션 반복 실행의 회차 돌리기 · 예산 · 멈춤(§5.5 #17-11). */
import path from 'node:path';
import fs from 'node:fs';
import type { QueuedCommand } from '@vibisual/shared';
import { isUnfinishedQueuedCommand } from '@vibisual/shared';
import type { SessionLoop } from '@vibisual/shared';
import { checklistFileDone, onRelayEnded, type LocalPlanHooks, type RelayLoopRequest } from '../services/localPlanService.js';
import { SESSION_LOOP_MAX_ITERATIONS, SESSION_LOOP_MAX_INTERVAL_MS, SESSION_LOOP_COMMAND_MAX, SESSION_LOOP_COMPACT_COMMAND, SESSION_LOOP_CLEAR_COMMAND } from '@vibisual/shared';
import { composeLoopRoundText } from '../services/sessionLoopPrompt.js';
import { calculateTokenCost, resolveAliasToLatest } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { modelRegistryService } from '../services/modelRegistryService.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { EngineContext } from './engineContext.js';

type SessionLoopEngineDeps = Pick<EngineContext, 'commandQueues' | 'processNextCommand' | 'broadcastSnapshot' | 'saveCheckpoint'>;

export function createSessionLoopEngine({ commandQueues, processNextCommand, broadcastSnapshot, saveCheckpoint }: SessionLoopEngineDeps) {
  // §5.5 #17-11 — 세션 반복 실행(루프) 런타임. 한 회차 = `POST /api/commands/:sessionId` 와 같은 모양의 QueuedCommand 를 그 세션 큐에 넣는 것뿐이다
  // (dispatch·스트림·중지·아카이브·과금이 직접 보낸 명령과 같은 길).
  // 자기 증식 방지: ① 회차는 직렬 — queued/executing 명령이 하나라도 있으면 쏘지 않는다 ② 다음 회차는 직전 `pendingCommandId` 완료 확인 뒤에만 예약
  // ③ [중지] 계열은 루프 자체를 끈다(아래 stop 라우트).
  const sessionLoopTimers = new Map<string, ReturnType<typeof setTimeout>>();

  /**
   * §5.5 #17-11 ⑫(c)(f) — 루프가 가리키는 파일 경로를 그 에이전트의 작업 폴더 기준으로 푼다.
   * 프로젝트 밖(`..` 이탈·절대경로)은 거부한다 — 루프 설정 한 줄로 아무 파일이나 읽게 두지 않는다.
   */
  function resolveSessionLoopPath(agentId: string, relPath: string): string | null {
    const cwd = graphManager.getAgentCwdByAgentId(agentId);
    if (!cwd) return null;
    const root = path.resolve(cwd);
    const target = path.resolve(root, relPath);
    const rel = path.relative(root, target);
    if (rel.startsWith('..') || path.isAbsolute(rel)) return null;
    return target;
  }

  /**
   * §5.5 #17-11 ⑫(f) — 이 회차에 쓸 본문. `commandFile` 이 있으면 매번 새로 읽고,
   * 읽지 못하면 **저장된 본문으로 계속한다**(파일이 잠깐 없다고 밤새 도는 루프가 끊기면 안 된다).
   */
  function readSessionLoopCommand(loop: SessionLoop): { text: string; error?: string } {
    if (!loop.commandFile) return { text: loop.command };
    const full = resolveSessionLoopPath(loop.agentId, loop.commandFile);
    if (!full) {
      return { text: loop.command, error: `command file outside project: ${loop.commandFile}` };
    }
    try {
      const raw = fs.readFileSync(full, 'utf8').trim();
      if (!raw) return { text: loop.command, error: `command file is empty: ${loop.commandFile}` };
      return { text: raw.slice(0, SESSION_LOOP_COMMAND_MAX) };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      return { text: loop.command, error: `command file unreadable: ${msg.slice(0, 200)}` };
    }
  }

  /**
   * §5.5 #17-11 ⑫(a) — 끝난 명령 1건의 토큰·비용을 루프 누적에 더한다.
   *
   * 토큰은 `subAgentManager` 가 명령마다 채워 둔 증분(`inputTokens`/`outputTokens`)을 그대로 쓴다.
   * 비용은 **추정치** — 그 증분에 캐시 읽기/쓰기 구분이 남지 않아 전부 입력가로 환산하므로 실제보다
   * 크게 잡힌다(상한을 일찍 치는 쪽 = 보수적). 회차 명령과 컨텍스트 정리 명령 **둘 다** 센다.
   */
  function accrueSessionLoopUsage(loop: SessionLoop, cmd: QueuedCommand): { spentTokens: number; spentCostUsd: number } {
    const inTok = Math.max(0, cmd.inputTokens ?? 0);
    const outTok = Math.max(0, cmd.outputTokens ?? 0);
    if (inTok === 0 && outTok === 0) {
      return { spentTokens: loop.spentTokens, spentCostUsd: loop.spentCostUsd };
    }
    const registry = modelRegistryService.getRegistry();
    const configured = graphManager.getAgentConfig(loop.agentId)?.model;
    const model = resolveAliasToLatest(configured, registry) ?? configured;
    const cost = calculateTokenCost(inTok, outTok, 0, 0, model, registry).total;
    return {
      spentTokens: loop.spentTokens + inTok + outTok,
      spentCostUsd: loop.spentCostUsd + cost,
    };
  }

  /**
   * §5.5 #17-11 ⑫(a) — 예산 상한에 닿았는지. 닿았으면 사람이 읽을 사유 한 줄을 돌려준다.
   * **회차 경계에서만** 부른다 — 돌고 있는 회차를 중간에 끊지 않는다.
   */
  function sessionLoopBudgetExceeded(loop: SessionLoop, spentTokens: number, spentCostUsd: number): string | null {
    if (loop.maxCostUsd && spentCostUsd >= loop.maxCostUsd) {
      return `cost budget reached: ~$${spentCostUsd.toFixed(2)} / $${loop.maxCostUsd}`;
    }
    if (loop.maxTokens && spentTokens >= loop.maxTokens) {
      return `token budget reached: ${spentTokens} / ${loop.maxTokens}`;
    }
    if (loop.maxDurationMs && loop.cycleStartedAt) {
      const elapsed = Date.now() - loop.cycleStartedAt;
      if (elapsed >= loop.maxDurationMs) {
        return `time budget reached: ${Math.round(elapsed / 1000)}s / ${Math.round(loop.maxDurationMs / 1000)}s`;
      }
    }
    return null;
  }

  function clearSessionLoopTimer(subAgentId: string): void {
    const timer = sessionLoopTimers.get(subAgentId);
    if (timer) {
      clearTimeout(timer);
      sessionLoopTimers.delete(subAgentId);
    }
  }

  /** 루프 한 회차 발사. 실제로 큐에 넣었으면 true. */
  function fireSessionLoopIteration(subAgentId: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop || !loop.enabled) return false;

    // 탭이 이미 닫혔으면 루프도 함께 사라진다(좀비 루프 차단).
    if (!subAgentManager.getSub(subAgentId)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.deleteSessionLoop(subAgentId);
      return false;
    }

    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    if (!sessionId) return false;

    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    // 이 탭에 아직 안 끝난 명령이 있으면 겹쳐 쏘지 않는다(사용자가 직접 보낸 명령 포함 — 직렬 보장).
    //   §5.5 #17-18 ⑬ — 확인 불가로 잠긴 [작업에 반영] 기록은 안 끝난 일이 아니다(세면 루프가 영영 멈춘다).
    if (queue.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c))) {
      return false;
    }

    // §5.5 #17-11 ⑫(f) — 본문을 파일에서 읽는 루프면 **매 회차 새로 읽는다**(도는 중에 사람이
    //   파일만 고쳐도 다음 회차부터 반영). 읽기에 실패해도 루프를 죽이지 않고 저장된 본문으로 간다.
    const round = loop.completed + 1;
    const source = readSessionLoopCommand(loop);
    // 보낼 본문이 아예 없으면(파일도 못 읽고 저장된 본문도 비었다면) 빈 명령을 쏘지 않고 멈춘다 —
    // 빈 프롬프트는 세션에서 아무 의미 없는 턴만 태운다.
    if (!source.text.trim()) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        enabled: false, status: 'error', pendingCommandId: undefined, pendingCompactCommandId: undefined,
        nextRunAt: undefined, lastError: source.error ?? 'loop command is empty',
      });
      logger.warn(`[session-loop] empty command, loop stopped sub=${subAgentId}`);
      return false;
    }
    // §5.5 #17-11 ⑫(g) — 켠 규약만 순수 모듈이 붙인다(아무것도 안 켰으면 원문 그대로).
    const text = composeLoopRoundText({
      command: source.text,
      round,
      ...(loop.mode === 'count' && loop.total ? { total: loop.total } : {}),
      ...(loop.progressFile ? { progressFile: loop.progressFile } : {}),
      oneTaskPerRound: loop.oneTaskPerRound,
      commitEachRound: loop.commitEachRound,
    });

    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-loop${round}`,
      text,
      timestamp: Date.now(),
      subAgentId,
      status: 'queued',
      sessionLoopRound: round,
    };
    queue.push(cmd);
    graphManager.recordSkillUsageFromCommandText(sessionId, cmd.text);
    clearSessionLoopTimer(subAgentId);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'running',
      pendingCommandId: cmd.id,
      pendingCompactCommandId: undefined,
      lastRunAt: cmd.timestamp,
      nextRunAt: undefined,
      // §5.5 #17-11 ⑫(a) — 벽시계 상한의 기준점. 사이클 첫 회차에서만 찍힌다.
      ...(loop.cycleStartedAt === undefined ? { cycleStartedAt: cmd.timestamp } : {}),
      ...(source.error !== undefined ? { lastError: source.error } : {}),
    });
    logger.info(
      `[session-loop] iteration agent=${loop.agentId} sub=${subAgentId} n=${loop.completed + 1}` +
      `${loop.mode === 'count' ? `/${loop.total ?? '?'}` : '/∞'}`,
    );
    processNextCommand(sessionId);
    return true;
  }

  /** 루프가 붙은 에이전트의 프로젝트 루트(계획 파일을 읽는 자리). 모르면 `null`. */
  function sessionLoopRoot(loop: SessionLoop): string | null {
    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    return sessionId ? graphManager.getAgentCwd(sessionId) ?? null : null;
  }

  /**
   * §5.19 (J) ④ 릴레이 — 승인한 계획을 세션 루프로 돌린다(회차마다 `/clear` · 오류에도 계속 · 계획에 남은 항목이 0 이면 끝).
   * 회차 본문이 "한 항목만"을 이미 말하므로 루프의 한-회차-한-일 규칙은 겹쳐 싣지 않는다.
   */
  function startLocalRelayLoop(agentId: string, subAgentId: string, req: RelayLoopRequest): boolean {
    if (!subAgentManager.getSub(subAgentId)) return false;
    const prev = graphManager.getSessionLoop(subAgentId);
    const now = Date.now();
    const loop: SessionLoop = {
      agentId,
      subAgentId,
      command: req.command.slice(0, SESSION_LOOP_COMMAND_MAX),
      mode: 'count',
      total: Math.min(Math.max(1, Math.floor(req.total)), SESSION_LOOP_MAX_ITERATIONS),
      completed: 0,
      enabled: true,
      intervalMs: 0,
      stopOnError: false,
      contextMode: 'clear',
      spentCostUsd: 0,
      spentTokens: 0,
      progressFile: req.progressFile,
      oneTaskPerRound: false,
      commitEachRound: false,
      stopWhenChecklistDone: true,
      status: 'waiting',
      createdAt: prev?.createdAt ?? now,
      updatedAt: now,
    };
    clearSessionLoopTimer(subAgentId);
    if (!graphManager.setSessionLoop(loop)) return false;
    fireSessionLoopIteration(subAgentId);
    broadcastSnapshot();
    saveCheckpoint();
    logger.info(`[local-relay] started agent=${agentId} sub=${subAgentId} total=${String(loop.total)}`);
    return true;
  }

  /** §5.19 (J) ④ — 릴레이 없이 승인한 계획의 실행 명령 한 줄을 그 세션 큐에(사용자가 친 것과 같은 길). */
  function enqueueLocalCommand(agentId: string, subAgentId: string, text: string): boolean {
    const sessionId = graphManager.findSessionByAgentId(agentId);
    if (!sessionId || !subAgentManager.getSub(subAgentId)) return false;
    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    queue.push({ id: `cmd-${Date.now()}-plan`, text, timestamp: Date.now(), subAgentId, status: 'queued' });
    processNextCommand(sessionId);
    broadcastSnapshot();
    return true;
  }

  const localPlanHooks: LocalPlanHooks = {
    startRelayLoop: (agentId, subAgentId, req) => startLocalRelayLoop(agentId, subAgentId, req),
    enqueueCommand: (agentId, subAgentId, text) => enqueueLocalCommand(agentId, subAgentId, text),
  };

  /**
   * §5.5 #17-11 ⑪·⑫(b) — 회차 사이 컨텍스트 정리 1건 발사(`contextMode ≠ 'none'` 인 루프만). 회차와 같은 큐에 얹는 `QueuedCommand` 한 건이다
   * — 입력창에 `/compact`(요약 유지)·`/clear`(완전 초기화)를 치는 것과 같은 길.
   * 이 명령이 끝나야 다음 회차를 예약하므로 대조용 id 를 남긴다. 큐에 넣었으면 true(못 넣으면 호출자가 곧바로 다음 회차를 예약한다).
   */
  function fireSessionLoopContextReset(subAgentId: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop || !loop.enabled || loop.contextMode === 'none') return false;
    if (!subAgentManager.getSub(subAgentId)) return false;

    const sessionId = graphManager.findSessionByAgentId(loop.agentId);
    if (!sessionId) return false;

    let queue = commandQueues.get(sessionId);
    if (!queue) { queue = []; commandQueues.set(sessionId, queue); }
    // 그 탭에 아직 안 끝난 명령이 있으면 압축을 겹쳐 쏘지 않는다(직렬 보장 — 회차 발사와 동일 규약).
    if (queue.some((c) => c.subAgentId === subAgentId && isUnfinishedQueuedCommand(c))) {
      return false;
    }

    const cmd: QueuedCommand = {
      id: `cmd-${Date.now()}-${loop.contextMode}${loop.completed}`,
      text: loop.contextMode === 'clear' ? SESSION_LOOP_CLEAR_COMMAND : SESSION_LOOP_COMPACT_COMMAND,
      timestamp: Date.now(),
      subAgentId,
      status: 'queued',
    };
    queue.push(cmd);
    // §5.26 (F)(b) — **압축일 때만** 보낸 시각을 적는다. `/clear` 는 `PreCompact` 를 내지 않으므로
    //   여기까지 적으면 영영 오지 않을 것을 기다려 `rejected` 가 상주한다(늑대소년의 정확한 모양).
    if (loop.contextMode !== 'clear') {
      const loopSessionId = subAgentManager.getSub(subAgentId)?.sessionId;
      if (loopSessionId) graphManager.markCompactSent(loopSessionId, Date.now());
    }
    clearSessionLoopTimer(subAgentId);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'running',
      pendingCommandId: undefined,
      pendingCompactCommandId: cmd.id,
      nextRunAt: undefined,
    });
    logger.info(`[session-loop] context ${loop.contextMode} between rounds agent=${loop.agentId} sub=${subAgentId} after=${loop.completed}`);
    processNextCommand(sessionId);
    return true;
  }

  /** 다음 회차 예약. delay 0 이면 즉시 발사, 아니면 타이머 + `nextRunAt` 표기(스윕이 안전망). */
  function scheduleSessionLoop(subAgentId: string, delayMs: number): void {
    clearSessionLoopTimer(subAgentId);
    const wait = Math.min(Math.max(0, delayMs), SESSION_LOOP_MAX_INTERVAL_MS);
    graphManager.updateSessionLoop(subAgentId, {
      status: 'waiting',
      pendingCommandId: undefined,
      pendingCompactCommandId: undefined,
      nextRunAt: Date.now() + wait,
    });
    if (wait <= 0) {
      fireSessionLoopIteration(subAgentId);
      return;
    }
    const timer = setTimeout(() => {
      sessionLoopTimers.delete(subAgentId);
      if (fireSessionLoopIteration(subAgentId)) {
        broadcastSnapshot();
        saveCheckpoint();
      }
    }, wait);
    sessionLoopTimers.set(subAgentId, timer);
  }

  /** 루프 정지(설정은 남기고 끄기만). 사용자 중지·세션 중지·전체 중지 공용. */
  function stopSessionLoop(subAgentId: string, status: SessionLoop['status'], lastError?: string): boolean {
    const loop = graphManager.getSessionLoop(subAgentId);
    if (!loop) return false;
    clearSessionLoopTimer(subAgentId);
    if (!loop.enabled && loop.status === status) return false;
    graphManager.updateSessionLoop(subAgentId, {
      enabled: false,
      status,
      pendingCommandId: undefined,
      pendingCompactCommandId: undefined,
      nextRunAt: undefined,
      ...(lastError !== undefined ? { lastError } : {}),
    });
    // §5.5 #17-11 ⑦·⑧ — 정지도 종료다. 버블 완료 판정을 같은 틱에 당겨 한 스냅샷에 싣는다.
    graphManager.recomputeCustomAgentStatus(loop.agentId);
    return true;
  }

  /** 한 에이전트의 모든 루프 정지 (전체 중지). 멈춘 개수. */
  function stopSessionLoopsForAgent(agentId: string): number {
    let n = 0;
    for (const loop of graphManager.getSessionLoopsForAgent(agentId)) {
      if (stopSessionLoop(loop.subAgentId, 'stopped')) n++;
    }
    return n;
  }

  function advanceSessionLoop(cmd: QueuedCommand): void {
    if (!cmd.subAgentId) return;
    const subAgentId = cmd.subAgentId;
    const loop = graphManager.getSessionLoop(subAgentId);
    // §5.19 (J) ④ — 릴레이 루프면 끝날 때 계획 상태를 맞추고(남은 것이 없으면 done), 도는 동안은 진행 숫자를 갱신한다.
    const relayRoot = loop?.stopWhenChecklistDone ? sessionLoopRoot(loop) : null;
    const relayEnded = (): void => {
      if (!relayRoot) return;
      onRelayEnded(relayRoot, subAgentId);
      subAgentManager.refreshLocalPlanFor(subAgentId, relayRoot);
    };

    // §5.5 #17-11 ⑪ — 회차 사이에 끼워 넣은 압축이 끝났다. 압축은 회차가 아니므로 `completed` 를
    //   올리지 않고, 실패해도 루프를 죽이지 않는다(`stopOnError` 는 사용자 명령의 실패에만 적용).
    //   단 사용자가 그 압축을 [중지]로 끊었으면 ③ 규칙대로 루프도 함께 멈춘다.
    if (loop && loop.pendingCompactCommandId === cmd.id) {
      // §5.5 #17-11 ⑫(a) — 정리 명령도 토큰을 쓴다. 예산은 실제로 나간 것을 전부 센다.
      const usage = accrueSessionLoopUsage(loop, cmd);
      const stoppedCompact = typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]');
      if (stoppedCompact) {
        clearSessionLoopTimer(subAgentId);
        graphManager.updateSessionLoop(subAgentId, {
          enabled: false, status: 'stopped', pendingCommandId: undefined,
          pendingCompactCommandId: undefined, nextRunAt: undefined, ...usage,
        });
        logger.info(`[session-loop] stopped by user during context reset sub=${subAgentId}`);
        relayEnded();
      // §5.5 #17-11 ⑦·⑧ — 루프가 꺼진 자리에서 버블 완료 판정을 **같은 틱에** 당긴다. 늦게 실리면
      //   클라가 「루프 종료」와 「버블 완료」를 서로 다른 스냅샷에서 보고 같은 종료를 두 번 알린다.
      graphManager.recomputeCustomAgentStatus(loop.agentId);
        return;
      }
      if (cmd.status === 'error') {
        logger.warn(`[session-loop] context reset failed (loop continues) sub=${subAgentId}`);
      }
      graphManager.updateSessionLoop(subAgentId, { pendingCompactCommandId: undefined, ...usage });
      scheduleSessionLoop(subAgentId, loop.intervalMs);
      return;
    }

    if (!loop || loop.pendingCommandId !== cmd.id) return;

    const completed = loop.completed + 1;
    // §5.5 #17-11 ⑫(a) — 이 회차가 쓴 토큰·추정 비용을 누적에 더한다(정지 갈래에도 함께 실어야
    //   "멈춘 시점까지 얼마 썼는지"가 화면에 남는다).
    const usage = accrueSessionLoopUsage(loop, cmd);
    const stoppedByUser = typeof cmd.result === 'string' && cmd.result.startsWith('[Stopped by user]');
    const failed = cmd.status === 'error';
    const errText = failed && typeof cmd.result === 'string' ? cmd.result.slice(0, 300) : undefined;

    // 사용자가 그 회차를 끊었으면 루프도 끝 — "중지를 눌렀는데 다음 명령이 또 나간다"를 만들지 않는다.
    if (stoppedByUser) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'stopped', pendingCommandId: undefined, nextRunAt: undefined, ...usage,
      });
      logger.info(`[session-loop] stopped by user sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    if (failed && loop.stopOnError) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'error', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText ?? 'error', ...usage,
      });
      logger.warn(`[session-loop] stopped on error sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    // §5.19 (J) ② — 계획에 남은 항목이 0 이면 모델이 뭐라 하든 끝이다(완료 판정을 모델 밖에서).
    if (relayRoot && loop.progressFile && checklistFileDone(relayRoot, loop.progressFile)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'done', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText, ...usage,
      });
      logger.info(`[session-loop] checklist done sub=${subAgentId} completed=${completed}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    if (loop.mode === 'count' && completed >= (loop.total ?? 0)) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'done', pendingCommandId: undefined, nextRunAt: undefined,
        lastError: errText, ...usage,
      });
      logger.info(`[session-loop] done sub=${subAgentId} completed=${completed}/${loop.total}`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    // §5.5 #17-11 ⑫(a) — 예산 판정은 **회차 경계에서만**. 돌던 회차는 끝까지 돌려 보내고,
    //   다음 회차를 내지 않는 방식으로 멈춘다(작업 중간에 잘리는 것이 더 나쁘다).
    const overBudget = sessionLoopBudgetExceeded(loop, usage.spentTokens, usage.spentCostUsd);
    if (overBudget) {
      clearSessionLoopTimer(subAgentId);
      graphManager.updateSessionLoop(subAgentId, {
        completed, enabled: false, status: 'budget', pendingCommandId: undefined,
        pendingCompactCommandId: undefined, nextRunAt: undefined, lastError: errText, ...usage,
      });
      logger.info(`[session-loop] budget reached sub=${subAgentId} completed=${completed} (${overBudget})`);
      relayEnded();
      graphManager.recomputeCustomAgentStatus(loop.agentId); // ⑦·⑧ 완료 판정을 같은 틱에
      return;
    }

    graphManager.updateSessionLoop(subAgentId, { completed, lastError: errText, ...usage });
    if (relayRoot) subAgentManager.refreshLocalPlanFor(subAgentId, relayRoot);
    // §5.5 #17-11 ⑪·⑫(b) — 루프가 계속될 때만 컨텍스트 정리를 끼운다(끝나는 회차 뒤엔 쏘지 않는다 —
    //   위 네 갈래에서 이미 return 했다). 큐에 넣었으면 그 명령이 끝난 뒤 다음 회차를 예약한다.
    if (loop.contextMode !== 'none' && fireSessionLoopContextReset(subAgentId)) return;
    scheduleSessionLoop(subAgentId, loop.intervalMs);
  }

  /**
   * 안전망 스윕 — 타이머가 없어도(서버 재시작 직후, 예약 유실) 예정 시각이 지난 루프를 다시 굴린다.
   * 기존 세션 스캔 주기에 얹으므로 새 폴링 레일 ❌. 발사한 개수를 돌려준다.
   */
  function sweepSessionLoops(): number {
    const now = Date.now();
    let fired = 0;
    for (const loop of graphManager.listSessionLoops()) {
      if (!loop.enabled) continue;
      if (loop.pendingCommandId) {
        // 회차가 아직 도는 중이면 그대로 둔다. 단 그 명령이 큐에서 사라졌다면(사용자가 대기 명령을
        // 지웠거나 pop 했다면) 영원히 기다리게 되므로, 계수 없이 다음 회차로 넘어간다.
        const sessionId = graphManager.findSessionByAgentId(loop.agentId);
        const queue = sessionId ? commandQueues.get(sessionId) : undefined;
        if (queue?.some((c) => c.id === loop.pendingCommandId)) continue;
        graphManager.updateSessionLoop(loop.subAgentId, { pendingCommandId: undefined, status: 'waiting' });
      } else if (loop.pendingCompactCommandId) {
        // §5.5 #17-11 ⑪ — 회차 사이 압축이 도는 중이면 기다린다. 그 명령이 큐에서 사라졌다면
        //   (사용자가 지웠거나 서버가 재시작했다면) 압축을 영원히 기다리지 않고 다음 회차로 넘어간다.
        const sessionId = graphManager.findSessionByAgentId(loop.agentId);
        const queue = sessionId ? commandQueues.get(sessionId) : undefined;
        if (queue?.some((c) => c.id === loop.pendingCompactCommandId)) continue;
        graphManager.updateSessionLoop(loop.subAgentId, { pendingCompactCommandId: undefined, status: 'waiting' });
      } else {
        if (sessionLoopTimers.has(loop.subAgentId)) continue; // 정확 예약이 이미 걸림
        if ((loop.nextRunAt ?? 0) > now) continue;
      }
      if (fireSessionLoopIteration(loop.subAgentId)) fired++;
    }
    return fired;
  }

  return {
    clearSessionLoopTimer, fireSessionLoopIteration, localPlanHooks, stopSessionLoop, stopSessionLoopsForAgent,
    advanceSessionLoop, sweepSessionLoops,
  };
}
