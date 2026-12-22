/** 세션 대화 스트림을 잇고, 끊긴 뒤 빠진 구간을 채운다. */
import type { SubAgentStreamEvent } from '@vibisual/shared';
import { STREAM_EVENTS_MAX_PER_SESSION, STREAM_EVENTS_TRIM_SLACK } from '@vibisual/shared';
import { insertEventInTurnOrder } from '../../components/IDE/turnOrder.js';
import { hasRecentEventId, mergeDeepWindow, spliceMissingInServerOrder } from '../../components/IDE/streamGapFill.js';
import { computeActiveSessionIds } from './idePaneSelectors.js';
import { openStreamHistoryLedger, touchStreamHistory, activeStreamCap, forgetStreamHistory, clearStreamHistoryDone, pruneInactiveStreams } from './streamHistoryLedger.js';
import type { SetGraph } from './graphState.js';

export interface AgentStreamSlice {
  /** SubAgent 스트림 이벤트 (subAgentId → events[]) — IDE 터미널 표시용 */
  subAgentStreams: Record<string, SubAgentStreamEvent[]>;
  /** 세션별 마지막 스트림 수신 시각 (ms) — 비활성 세션 pruning(가장 오래된 것부터 제거)에 사용. */
  streamLastActivity: Record<string, number>;
  /**
   * 깊은 복원분(단건 `GET /api/subagent-streams/:agentId/:subId`)을 든 세션 표식. 300 컷·세션 제거로 깎이면 지워져 IDE 가 다시 받는다
   * — 없으면 한 번 깎인 세션은 영영 얕다(말풍선·카드만 남는다).
   */
  deepRestoredSessions: Record<string, true>;
  /** Reconnect generation and the last received event before it; live append cannot move this seam. */
  streamRestoreEpoch: number;
  streamReconnectAnchors: Record<string, SubAgentStreamEvent>;
  /**
   * 재연결 직후 깊은 복원 표식을 **전부** 내린다 — 끊긴 동안의 줄은 WS 로 다시 오지 않아 버퍼 가운데가 비는데,
   * 표식이 서 있으면 창이 다시 받지 않는다(`hooks/reconnectResync.ts`).
   */
  markStreamsStale: () => void;
  /** §9 — sub_agent_stream 16ms 배치 수신. 도착 순서대로 합쳐 set 1회 (구독자 재평가 1회). */
  appendStreamEvents: (events: SubAgentStreamEvent[]) => void;
  /** 서버 버퍼 적재. `'deep'`(보는 세션의 상한 전체)은 표식을 세우고, 기본 `'shallow'` 는 **이미 깊게 받은 세션을 줄이지 않는다**. */
  loadStreamBuffers: (buffers: Record<string, SubAgentStreamEvent[]>, depth?: 'deep' | 'shallow', restore?: { epoch: number; preserveHistory: boolean }) => void;
  /**
   * §5.5 #17-12 — 세션별로 복원 창 위쪽에서 더 불러와 든 이벤트 수. 활성 상한에 더한다 — 안 더하면 다음 라이브 줄에 방금 불러온 과거가 잘린다.
   * 비활성 컷·세션 제거·깊은 적재가 지운다.
   */
  streamHistoryExtra: Record<string, number>;
  /** §5.5 #17-12 — 이 세션은 더 거슬러 올라갈 과거가 없다(서버가 끝을 알렸다). 창이 깎이거나 교체되면 지워진다. */
  streamHistoryDone: Record<string, true>;
  /**
   * §5.5 #17-12 — 복원 창 위쪽 과거 한 쪽을 세션 버퍼 **앞에 붙인다**(든 id 는 거른다). `hasMore=false` 면 끝 표식.
   * 버퍼가 비면 아무것도 안 한다(깊은 복원이 먼저다).
   */
  prependStreamHistory: (sessionId: string, events: SubAgentStreamEvent[], hasMore: boolean) => void;
}

export const createAgentStreamSlice = (set: SetGraph): AgentStreamSlice => ({
  subAgentStreams: {},
  streamLastActivity: {},
  deepRestoredSessions: {},
  streamRestoreEpoch: 0,
  streamReconnectAnchors: {},
  streamHistoryExtra: {},
  streamHistoryDone: {},
  markStreamsStale: () => set((s) => {
    const anchors: Record<string, SubAgentStreamEvent> = {};
    for (const [sid, events] of Object.entries(s.subAgentStreams)) {
      const last = events[events.length - 1];
      if (last) anchors[sid] = s.streamReconnectAnchors[sid] ?? last;
    }
    return { deepRestoredSessions: {}, streamRestoreEpoch: s.streamRestoreEpoch + 1, streamReconnectAnchors: anchors };
  }),
  appendStreamEvents: (events) => set((s) => {
    if (events.length === 0) return {};
    // 도착 순서대로 누적 — 페어링(tool_use↔tool_result)이 의존하는 순서 보존. 객체 spread 1회 + set 1회로 묶는다.
    const nextStreams: Record<string, SubAgentStreamEvent[]> = { ...s.subAgentStreams };
    const nextLast: Record<string, number> = { ...s.streamLastActivity };
    const touched = new Set<string>();
    const now = Date.now();
    for (const event of events) {
      const sid = event.subAgentId;
      let buf = nextStreams[sid];
      // §9 — 버퍼 복사는 **세션마다 배치당 한 번**(이벤트마다 `[...prev]` 면 4,000줄 버퍼에 30줄에 12만 칸 복사 — GC 압력이 프레임을 끊는다).
      // 복사본은 아직 밖에 안 나갔으니 이어 써도 된다.
      if (!touched.has(sid)) {
        buf = buf ? buf.slice() : [];
        nextStreams[sid] = buf;
        touched.add(sid);
      }
      // 서버 창에 이미 실려 온 줄은 거르고(재연결 뒤 겹침), §5.3 #12-1 턴 도장이 가리키는 제 턴 자리에 꽂는다 — 앞 턴이 띄운 백단 작업이 뒤늦게 뱉는 줄이 새 명령 블록 아래로 들어가지 않게.
      if (hasRecentEventId(buf!, event.id)) continue;
      insertEventInTurnOrder(buf!, event);
      nextLast[sid] = now;
    }
    // 성능: 이번 배치로 늘어난 **활성** 세션만 큰 상한으로 절단. 비활성 컷(300)은 `pruneInactiveStreams` 가 소유한다(표식을 지우는 자리는 하나여야 한다).
    const active = computeActiveSessionIds(s.ideOverlays, s.subAgents, nextStreams);
    const history = openStreamHistoryLedger(s.streamHistoryExtra, s.streamHistoryDone);
    for (const sid of touched) {
      if (!active.has(sid)) continue;
      const arr = nextStreams[sid]!;
      // §5.5 #17-12 — 상한은 사용자가 거슬러 불러온 만큼 넓다(불러온 과거가 다음 줄에 잘리지 않게).
      const cap = activeStreamCap(history.extra, sid);
      if (arr.length > cap + STREAM_EVENTS_TRIM_SLACK) {
        nextStreams[sid] = arr.slice(arr.length - cap);
        clearStreamHistoryDone(history, sid);
      }
    }
    const nextDeep = { ...s.deepRestoredSessions };
    pruneInactiveStreams(nextStreams, nextLast, active, nextDeep, history);
    return {
      subAgentStreams: nextStreams,
      streamLastActivity: nextLast,
      deepRestoredSessions: nextDeep,
      ...(history.dirty ? { streamHistoryExtra: history.extra, streamHistoryDone: history.done } : {}),
    };
  }),
  loadStreamBuffers: (buffers, depth = 'shallow', restore) => set((s) => {
    if (restore && restore.epoch !== s.streamRestoreEpoch) return s;
    // 서버 스냅샷 버퍼도 무한 누적일 수 있으니 합류 시 동일 차등 상한 적용.
    // 이제 막 불러온 세션은 lastActivity=now 라 pruning 의 "가장 오래된" 후보가 되지 않는다.
    const streams = { ...s.subAgentStreams };
    const lastActivity = { ...s.streamLastActivity };
    const deepRestored = { ...s.deepRestoredSessions };
    const reconnectAnchors = { ...s.streamReconnectAnchors };
    const active = computeActiveSessionIds(s.ideOverlays, s.subAgents, { ...s.subAgentStreams, ...buffers });
    const history = openStreamHistoryLedger(s.streamHistoryExtra, s.streamHistoryDone);
    const now = Date.now();
    for (const sid of Object.keys(buffers)) {
      let arr = buffers[sid]!;
      // 얕은 조회는 **이미 들고 있는 것을 줄이지 않는다** — 깊은 조회와 순서 없이 와서 늦으면 깊은 복원분을 덮어 500 창으로 굳는다.
      // 버퍼에 없는 줄만 **서버 순서의 제자리**에 끼운다(재연결 뒤 빠진 줄은 가운데 것이다).
      const prev = streams[sid];
      if (!restore && depth === 'shallow' && prev && prev.length >= arr.length) {
        const filled = spliceMissingInServerOrder(prev, arr);
        if (filled) streams[sid] = filled;
        lastActivity[sid] = now;
        continue;
      }
      // 얕은 창으로 **교체**할 때도 요청이 오가는 사이 WS 로 들어온 줄(서버 창 끝 이후)은 남긴다 —
      //   말하는 중에 받으면 그 몇 줄이 빠져 글이 중간에서 끊긴다. 깊은 적재는 부르는 쪽이 이미 합쳐 온다.
      if (!restore && depth === 'shallow' && prev && prev.length > 0) arr = mergeDeepWindow(arr, prev);
      // 깊은 복원분은 **사용자가 지금 열어 놓은 그 세션**이라 활성 상한으로 받는다. 스냅샷이
      // 아직 안 닿아 `active` 에 안 잡힌 찰나에 비활성 상한(300)으로 깎이면, 표식만 서고 창은
      // 깎인 채 굳어 "다시 받아 오는 길"이 도로 막힌다 — 그래서 이번 호출 한정으로 활성 취급한다.
      if (depth === 'deep' || restore?.preserveHistory) active.add(sid);
      // 비활성 컷은 여기서 하지 않는다 — append 경로와 같은 이유로 `pruneInactiveStreams` 소유다.
      // §5.5 #17-12 — 상한은 append 경로와 같다(거슬러 불러온 만큼 넓다).
      const cap = Math.max(activeStreamCap(history.extra, sid), restore?.preserveHistory ? arr.length : 0);
      const next = active.has(sid) && arr.length > cap ? arr.slice(arr.length - cap) : arr;
      streams[sid] = next;
      lastActivity[sid] = now;
      // §5.5 #17-12 — 창을 **교체**했다. 새 창이 전과 같은 첫 줄에서 시작하면(깊은 창을 기존 버퍼 위에 얹은 경우)
      //   거슬러 불러온 과거가 그대로 이어지니 장부를 두고, 아니면 그 과거는 새 창에 없으므로 비운다.
      if (next[0]?.id !== prev?.[0]?.id) forgetStreamHistory(history, sid);
      if (restore?.preserveHistory && next.length > activeStreamCap(history.extra, sid)) {
        touchStreamHistory(history);
        history.extra[sid] = next.length - STREAM_EVENTS_MAX_PER_SESSION;
      }
      if (restore) delete reconnectAnchors[sid];
      // 상한 전체를 받아 온 세션만 표식을 세운다 — 그래야 다음에 깎였을 때 다시 받아 온다.
      if (depth === 'deep') deepRestored[sid] = true;
    }
    pruneInactiveStreams(streams, lastActivity, active, deepRestored, history);
    return {
      subAgentStreams: streams,
      streamLastActivity: lastActivity,
      deepRestoredSessions: deepRestored,
      streamReconnectAnchors: reconnectAnchors,
      ...(history.dirty ? { streamHistoryExtra: history.extra, streamHistoryDone: history.done } : {}),
    };
  }),
  prependStreamHistory: (sessionId, events, hasMore) => set((s) => {
    const prev = s.subAgentStreams[sessionId];
    if (!prev || prev.length === 0) return {};
    const have = new Set(prev.map((e) => e.id));
    const older = events.filter((e) => !have.has(e.id));
    // 서버가 "더 있다"면서 새 줄을 하나도 못 주면 같은 기준점으로 같은 쪽을 끝없이 받게 된다 — 끝으로 친다.
    const exhausted = !hasMore || older.length === 0;
    const done: Record<string, true> = exhausted && !s.streamHistoryDone[sessionId]
      ? { ...s.streamHistoryDone, [sessionId]: true }
      : s.streamHistoryDone;
    if (older.length === 0) return done === s.streamHistoryDone ? {} : { streamHistoryDone: done };
    return {
      subAgentStreams: { ...s.subAgentStreams, [sessionId]: [...older, ...prev] },
      streamHistoryExtra: { ...s.streamHistoryExtra, [sessionId]: (s.streamHistoryExtra[sessionId] ?? 0) + older.length },
      streamHistoryDone: done,
      streamLastActivity: { ...s.streamLastActivity, [sessionId]: Date.now() },
    };
  }),
});
