/** 턴 사이의 압축과 세션 교대(§5.26). */
import { CONTEXT_SOURCE_IDS } from '@vibisual/shared';
import type { QueuedCommand } from '@vibisual/shared';
import { isLockedLiveFollowUpRecord, planSessionRollover, resolveSessionRollover } from '@vibisual/shared';
import type { RolloverTail, SessionRolloverInput, SessionRolloverStatus } from '@vibisual/shared';
import { capMapSize, capSetSize, SESSION_KEYED_MAP_MAX, SESSION_LOOP_CLEAR_COMMAND, AGENT_COMPACT_COMMAND, planSilentPreCompact } from '@vibisual/shared';
import { isLiveFollowUpPending } from '../services/liveFollowUp.js';
import { graphManager } from '../services/projectGraphManager.js';
import { isSlashCommandText } from '../services/turnPrompt.js';
import { isContextSourceOn } from '../services/contextInventory.js';
import { type CompactTables } from '../services/compactRequest.js';
import { fileSize as ledgerFileSize } from '../services/insuranceVault.js';
import { describeSessionRollover } from '../services/sessionRolloverStatus.js';
import { appStateGetTokenSaver } from '../services/appState.js';
import { getSessionJsonlPath } from '../services/sessionDiscovery.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { EngineContext } from './engineContext.js';

type SessionCompactionDeps = Pick<EngineContext, 'scheduleCheckpoint' | 'commandQueues'>;

export function createSessionCompaction({ scheduleCheckpoint, commandQueues }: SessionCompactionDeps) {
  /**
   * §4 — 에이전트가 스스로 요청한 압축의 대기표. `POST /api/agent-compact` 는 턴 도중에 들어와 겹쳐 쏠 수 없으므로,
   * 적어 두었다가 그 턴이 끝나는 자리에서 `maybeCompactAfterTurn` 이 소비한다(Set 이라 여러 번 불러도 한 번만).
   * 런타임 전용 — 재시작으로 잃으면 에이전트가 다음 턴에 다시 부르면 된다.
   */
  const compactRequestedSubs = new Set<string>();

  /**
   * §5.3 #9-1 — 접기로 정해졌으나 아직 안 접은 세션(subAgentId). 적는 자리는 둘(에이전트 요청 · 세션 교대의 선행 압축)이고 여기 적어 두기만 한다 —
   * 실제 압축은 그 세션의 다음 명령이 나가기 직전 `injectSilentPreCompact` 가 조용히 끼운다(사용자가 기다리는 턴 안으로 숨는다).
   * 턴 끝에서 바로 `/compact` 를 큐에 얹지 마라 — 결과를 받은 뒤 아무도 기다리지 않는 시간에 화면이 혼자 2~3분 돈다(실측 압축 1회 평균 150초).
   * 런타임 전용(영속 ❌) — 잃어도 CLI 자동 압축이 창을 지킨다.
   */
  const pendingPreCompact = new Set<string>();
  const compactTables: CompactTables = { afterTurn: compactRequestedSubs, beforeNext: pendingPreCompact };

  /**
   * §4 — 턴이 끝났다. 에이전트가 이번 턴에 압축을 요청(`agentCanCompact`)했으면 `pendingPreCompact` 에 적는다 — 다음 명령 직전 `injectSilentPreCompact` 가 조용한 `/compact` 를 끼운다.
   * ⚠ 문맥 크기·턴 수로 우리가 접지 마라 — 압축 시점은 CLI 가 정한다(§4 CLI 사양 추종 (5)). 여기서 또 재면 같은 대화를 두 번 접는다.
   * 안 적는 자리: 방금 끝난 것이 압축 자신(무한 고리) · 루프가 `contextMode` 로 압축을 맡음(회차 경계에서 두 번 돈다).
   */
  function maybeCompactAfterTurn(cmd: QueuedCommand, sessionId: string): boolean {
    const subAgentId = cmd.subAgentId;
    if (!subAgentId) return false;

    if (!compactRequestedSubs.delete(subAgentId)) return false;
    if (!subAgentManager.getSub(subAgentId)) return false;

    // 압축이 압축을 부르지 않게. 사용자가 직접 친 `/compact` 뒤에도 또 쏘지 않는다.
    const text = cmd.text.trim();
    if (text === AGENT_COMPACT_COMMAND || text === SESSION_LOOP_CLEAR_COMMAND) return false;

    // 루프가 이미 회차 경계 정리를 맡고 있으면 그쪽에 양보한다(두 벌 압축 방지).
    const loop = graphManager.getSessionLoop(subAgentId);
    if (loop?.enabled && loop.contextMode !== 'none') return false;

    if (pendingPreCompact.has(subAgentId)) return false;
    pendingPreCompact.add(subAgentId);
    capSetSize(pendingPreCompact, SESSION_KEYED_MAP_MAX);
    logger.info(`[turn-compact] pending ${AGENT_COMPACT_COMMAND} before next command sub=${subAgentId} by=agent`);
    // `markCompactSent`(§5.26 (F)(b))는 여기서 찍지 않는다 — 아직 안 보냈다. 찍으면 다음 명령 전까지의 조용한 시간을 전부
    //   "보냈는데 `PreCompact` 가 안 온다"(거절)로 읽는다. 찍는 자리는 실제로 끼우는 순간이다.
    // 큐도 두드리지 않는다 — 기다리던 명령은 이 턴이 끝나는 기존 경로가 두드리고, 그 길이 `injectSilentPreCompact` 를 지난다.
    return true;
  }

  /**
   * §5.3 #9-1 (P) — 다음 명령이 나가기 직전 그 앞에 조용한 `/compact` 를 끼운다.
   * `processNextCommand` 가 큐 스냅샷을 뜨기 전에 돌아야 한다 — 뒤에 넣으면 이번 라운드에 안 나가고 사용자 명령이 먼저 실린다.
   * 끼우지 않는 자리: sub 가 이미 도는 중(그 턴이 끝나면 다시 지난다) · 앞에 설 명령이 내부 슬래시 명령(압축 앞 압축은 낭비) ·
   * 기다리는 명령이 없음(표식은 남아 다음 명령을 기다린다 — 더 안 쓰면 압축도 안 돈다).
   */
  function injectSilentPreCompact(queue: QueuedCommand[], sessionId: string): void {
    if (pendingPreCompact.size === 0) return;
    // 자리 판정은 shared 순수 함수가 소유한다(시험이 같은 함수를 부른다 — §5.3 #9-1 (P)).
    const { slots, drop } = planSilentPreCompact(queue, pendingPreCompact);
    for (const subAgentId of drop) pendingPreCompact.delete(subAgentId);
    // `slots` 는 index 내림차순 — 뒤에서부터 넣어야 앞 자리가 안 밀린다.
    for (const slot of slots) {
      pendingPreCompact.delete(slot.subAgentId);
      queue.splice(slot.index, 0, {
        id: `cmd-${Date.now()}-precompact`,
        text: AGENT_COMPACT_COMMAND,
        timestamp: Date.now(),
        subAgentId: slot.subAgentId,
        status: 'queued',
        // §5.5 #17-18 — 자기 턴(`wait`)으로 나간다. 합치기면 `absorbMergeFollowUps` 가 이 압축을 base 로 뒤에 선 사용자 명령을 흡수하고 큐에서 지워,
        //   CLI 가 맨 앞 `/compact` 만 읽고 그 턴의 사용자 명령이 통째로 사라진다. `followUpMerge` 쪽에도 같은 가드가 있다 — 둘 다 둔다.
        dispatchMode: 'wait',
        // §5.3 #9-1 (P) — 화면에는 그리지 않는다. 실행 경로는 다른 명령과 완전히 같다.
        silent: true,
      });
      // §5.26 (F)(b) — **이제** 보낸다. 이 줄이 없으면 CLI 가 명령을 거절해도(2.1.263 은
      //   `is_error: false` 로 돌려준다) 로그만 남아 성공처럼 지나간다.
      //   키는 CLI 세션 UUID 다(`subAgentId` 아님 — §5.26 (I)(c) "두 id 를 맞대지 않는다").
      const compactSessionId = subAgentManager.getSub(slot.subAgentId)?.sessionId;
      if (compactSessionId) graphManager.markCompactSent(compactSessionId, Date.now());
      // §5.3 #9-1 (P)(b) — 이 순간부터 사용자에게는 뒤에 선 명령이 도는 턴이다. 탭·세션 목록·명령 센터가
      //   읽는 "마지막 명령"도 그 명령의 글이어야 한다(압축의 `execute` 는 이 칸을 건드리지 않는다).
      const heir = queue[slot.index + 1];
      if (heir && heir.id === slot.beforeCommandId) subAgentManager.noteLastCommand(slot.subAgentId, heir.text);
      logger.info(`[turn-compact] injected silent ${AGENT_COMPACT_COMMAND} ahead of ${slot.beforeCommandId} sub=${slot.subAgentId} session=${sessionId}`);
    }
  }

  /** §5.26 (P) 조건 8 — 교대가 실패한 마커. 같은 압축으로 다시 시도하지 않는다(다음 압축의 새 마커는 다시 본다). 런타임 전용. */
  const rolloverFailedMarkers = new Set<string>();
  /** §5.26 (P) 조건 4-c — 교대를 위해 선행 압축을 건 마커(탭 → 마커 id). 같은 꼬리로 두 번 걸지 않는다. 런타임 전용. */
  const rolloverPreCompactMarkers = new Map<string, string>();

  /** (P) 조건 4-b·4-c 재료 — 파일을 읽는 두 판정은 `planSessionRollover` 가 앞 조건을 다 본 뒤에만 부른다(한 번 읽고 기억). */
  function rolloverProbes(subAgentId: string, marker: { id: string } | undefined, transcriptPath: string): Pick<SessionRolloverInput, 'summaryReadable' | 'tailAfterSummary' | 'preCompactForMarker'> {
    const from = { markerId: marker?.id ?? '', transcriptPath };
    let readable: boolean | undefined;
    let tail: RolloverTail | undefined;
    const asked = marker && rolloverPreCompactMarkers.get(subAgentId) === marker.id;
    return {
      summaryReadable: () => (readable ??= marker ? graphManager.rolloverSummaryReadable(from) : false),
      tailAfterSummary: () => (tail ??= graphManager.rolloverTailAfterSummary(from)),
      preCompactForMarker: !asked ? 'none' : pendingPreCompact.has(subAgentId) ? 'pending' : 'tried',
    };
  }

  /**
   * §5.26 (P) ① — 압축이 건강하게 끝난 직후 큰 대화록이면 다음 명령을 새 CLI 세션으로 보낸다(탭·대화는 그대로).
   * 조건 판정은 shared `planSessionRollover` 한 곳. 스위치를 끈 세션은 첫 줄에서 돌아가 종전 경로와 같다.
   * `injectSilentPreCompact` 보다 먼저 돈다 — 교대가 서면 끼우려던 압축은 필요 없다(새 세션은 비어 있다).
   */
  function maybeBeginSessionRollover(queue: QueuedCommand[], sessionId: string): void {
    const agent = graphManager.getAgentBySession(sessionId);
    if (!agent?.customCreated) return;
    const agentConfig = graphManager.getAgentConfig(agent.id);
    const sw = resolveSessionRollover(agentConfig, appStateGetTokenSaver());
    if (!sw.enabled) return;
    const headlessClaude = !agentConfig?.provider && agentConfig?.executionMode !== 'interactive-terminal';
    const cwd = graphManager.getAgentCwd(sessionId);
    if (!cwd) return;

    const queueBusy = new Set<string>();
    for (const c of queue) {
      if (!c.subAgentId) continue;
      if (c.status === 'executing' || isLiveFollowUpPending(c.id) || isLockedLiveFollowUpRecord(c)) queueBusy.add(c.subAgentId);
    }
    const seen = new Set<string>();
    for (const head of queue) {
      if (head.status !== 'queued' || head.dispatchMode === 'steer' || !head.subAgentId) continue;
      if (seen.has(head.subAgentId)) continue;
      seen.add(head.subAgentId);
      const sub = subAgentManager.getSub(head.subAgentId);
      if (!sub?.sessionId || sub.rolloverFrom || sub.agentViewShort) continue;
      const transcriptPath = getSessionJsonlPath(cwd, sub.sessionId);
      const transcriptBytes = ledgerFileSize(transcriptPath);
      // 큰 대화록일 때만 마커를 읽고 그 자리 대조까지 한다 — 작은 세션은 매 턴 여기서 끝난다.
      if (transcriptBytes === null || transcriptBytes < sw.thresholdBytes) continue;
      let marker = graphManager.latestCompactMarker(sub.sessionId);
      if (marker && !marker.outcome && !marker.ledgerBriefedAt && !marker.snapshot) {
        marker = graphManager.settleCompactOutcomeNow(sub.sessionId) ?? marker;
      }
      const blockers = subAgentManager.rolloverBlockers(sub.id);
      const plan = planSessionRollover({
        switch: sw,
        headlessClaude,
        transcriptBytes,
        marker: marker ?? null,
        busy: blockers.busy || queueBusy.has(sub.id),
        nextIsSlash: isSlashCommandText(head.text ?? ''),
        liveBackgroundWork: blockers.liveBackgroundWork,
        recoverySourceOn: isContextSourceOn(
          graphManager.getContextOverrides(),
          { projectKey: graphManager.getAgentProjectName(agent.id), agentId: agent.id, subAgentId: sub.id },
          CONTEXT_SOURCE_IDS.compactRecovery,
        ),
        failedBefore: marker ? rolloverFailedMarkers.has(marker.id) : false,
        ...rolloverProbes(sub.id, marker, marker?.transcriptPath || transcriptPath),
      });
      if (!plan.roll && plan.reason === 'mid-turn-compact' && marker) {
        // 조건 4-c — 턴 경계 압축을 이 명령 앞에 한 번 끼운다(§5.3 #9-1 (P) 조용한 선행 압축 그대로). 그 압축이 정상 확인되면 다음 명령에서 교대한다.
        pendingPreCompact.add(sub.id);
        capSetSize(pendingPreCompact, SESSION_KEYED_MAP_MAX);
        rolloverPreCompactMarkers.set(sub.id, marker.id);
        capMapSize(rolloverPreCompactMarkers, SESSION_KEYED_MAP_MAX);
        logger.info(`[session-rollover] sub=${sub.id} marker=${marker.id} compacted mid-turn — turn-boundary compact first`);
        continue;
      }
      if (!plan.roll || !marker) continue;
      const fromSid = sub.sessionId;
      const begun = subAgentManager.beginRollover(sub.id, {
        sessionId: fromSid,
        markerId: marker.id,
        transcriptPath: marker.transcriptPath || transcriptPath,
        at: Date.now(),
      });
      if (!begun) continue;
      pendingPreCompact.delete(sub.id);
      rolloverPreCompactMarkers.delete(sub.id);
      logger.info(`[session-rollover] sub=${sub.id} from=${fromSid} bytes=${transcriptBytes} marker=${marker.id}`);
      scheduleCheckpoint();
    }
  }

  /** §7.23 ⑤ 교대 상태 한 줄 — `maybeBeginSessionRollover` 와 같은 재료로 판정만 한다(교대를 걸지 않는다). 모르는 탭이면 `null`. */
  function sessionRolloverStatusFor(subAgentId: string): SessionRolloverStatus | null {
    const sub = subAgentManager.getSub(subAgentId);
    if (!sub) return null;
    const agentSessionId = graphManager.findSessionByAgentId(sub.parentAgentId);
    const agent = agentSessionId ? graphManager.getAgentBySession(agentSessionId) : undefined;
    const agentConfig = graphManager.getAgentConfig(sub.parentAgentId);
    const cwd = agentSessionId ? graphManager.getAgentCwd(agentSessionId) : undefined;
    const queue = agentSessionId ? commandQueues.get(agentSessionId) ?? [] : [];
    const mine = queue.filter((c) => c.subAgentId === sub.id);
    const head = mine.find((c) => c.status === 'queued' && c.dispatchMode !== 'steer');
    const blockers = subAgentManager.rolloverBlockers(sub.id);
    return describeSessionRollover({
      sessionId: sub.sessionId ?? '',
      rolling: Boolean(sub.rolloverFrom),
      agentConfig,
      tokenSaver: appStateGetTokenSaver(),
      ownTab: Boolean(agent?.customCreated) && !sub.agentViewShort,
      transcriptBytes: (sid) => (cwd ? ledgerFileSize(getSessionJsonlPath(cwd, sid)) : null),
      latestMarker: (sid) => graphManager.latestCompactMarker(sid) ?? null,
      busy: blockers.busy || mine.some((c) => c.status === 'executing' || isLiveFollowUpPending(c.id) || isLockedLiveFollowUpRecord(c)),
      nextIsSlash: head ? isSlashCommandText(head.text ?? '') : false,
      liveBackgroundWork: blockers.liveBackgroundWork,
      recoverySourceOn: isContextSourceOn(
        graphManager.getContextOverrides(),
        { projectKey: graphManager.getAgentProjectName(sub.parentAgentId), agentId: sub.parentAgentId, subAgentId: sub.id },
        CONTEXT_SOURCE_IDS.compactRecovery,
      ),
      failedBefore: (markerId) => rolloverFailedMarkers.has(markerId),
      probes: (marker) => rolloverProbes(
        sub.id,
        marker ?? undefined,
        marker?.transcriptPath || (cwd && sub.sessionId ? getSessionJsonlPath(cwd, sub.sessionId) : ''),
      ),
    });
  }

  return {
    compactRequestedSubs, pendingPreCompact, compactTables, maybeCompactAfterTurn, injectSilentPreCompact,
    rolloverFailedMarkers, maybeBeginSessionRollover, sessionRolloverStatusFor,
  };
}
