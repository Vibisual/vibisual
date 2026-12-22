/** 세션 스트림을 얼마나 거슬러 읽었는지의 장부와, 안 보는 세션의 스트림 덜어내기. */
import type { SubAgentStreamEvent } from '@vibisual/shared';
import { STREAM_EVENTS_MAX_PER_SESSION, STREAM_EVENTS_MAX_PER_INACTIVE_SESSION, STREAM_INACTIVE_SESSIONS_MAX } from '@vibisual/shared';

/** §5.5 #17-12 — 과거 구간을 거슬러 불러온 세션별 장부(추가로 든 이벤트 수 · 더 없음 표식). */
interface StreamHistoryLedger {
  extra: Record<string, number>;
  done: Record<string, true>;
  /** 이번 호출에서 실제로 바뀌었나 — 안 바뀌었으면 상태 객체를 그대로 둬 구독자를 깨우지 않는다. */
  dirty: boolean;
}

/** 스트림 한 줄마다 도는 경로라 **바뀔 때만** 복사한다(대부분의 줄은 장부를 건드리지 않는다). */
export function openStreamHistoryLedger(extra: Record<string, number>, done: Record<string, true>): StreamHistoryLedger {
  return { extra, done, dirty: false };
}

export function touchStreamHistory(history: StreamHistoryLedger): void {
  if (history.dirty) return;
  history.extra = { ...history.extra };
  history.done = { ...history.done };
  history.dirty = true;
}

/** 이 세션의 활성 상한 — 기본 상한 + 사용자가 거슬러 불러온 만큼. */
export function activeStreamCap(extra: Record<string, number>, sid: string): number {
  return STREAM_EVENTS_MAX_PER_SESSION + (extra[sid] ?? 0);
}

/** 창이 교체·절단돼 과거 장부가 더는 맞지 않는 세션 — 장부를 비운다(다시 거슬러 올라갈 수 있게). */
export function forgetStreamHistory(history: StreamHistoryLedger, sid: string): void {
  if (!(sid in history.extra) && !(sid in history.done)) return;
  touchStreamHistory(history);
  delete history.extra[sid];
  delete history.done[sid];
}

/** 앞이 잘려 그 앞에 다시 과거가 생겼다 — "더 없음"만 내린다(넓힌 상한은 그대로 둔다). */
export function clearStreamHistoryDone(history: StreamHistoryLedger, sid: string): void {
  if (!(sid in history.done)) return;
  touchStreamHistory(history);
  delete history.done[sid];
}

/**
 * 비활성 세션 버퍼를 작은 상한으로 줄이고, 세션 수가 넘으면 마지막 수신이 오래된 것부터 지운다(인자를 제자리 수정 — 호출자가 복사본을 넘긴다).
 * ⚠ 깎인 세션은 깊은 복원 표식도 반드시 지운다 — 남기면 IDE 가 재요청을 안 걸어 300 컷이 굳는다.
 */
export function pruneInactiveStreams(
  streams: Record<string, SubAgentStreamEvent[]>,
  lastActivity: Record<string, number>,
  active: Set<string>,
  deepRestored: Record<string, true>,
  history: StreamHistoryLedger,
): void {
  const inactive = Object.keys(streams).filter((sid) => !active.has(sid));
  if (inactive.length === 0) return;
  for (const sid of inactive) {
    const arr = streams[sid]!;
    if (arr.length > STREAM_EVENTS_MAX_PER_INACTIVE_SESSION) {
      streams[sid] = arr.slice(arr.length - STREAM_EVENTS_MAX_PER_INACTIVE_SESSION);
      delete deepRestored[sid];
      // 거슬러 불러온 과거도 함께 깎였다 — 장부를 남기면 상한만 부풀고 "더 없음" 표식이 재요청을 막는다.
      forgetStreamHistory(history, sid);
    }
  }
  if (inactive.length > STREAM_INACTIVE_SESSIONS_MAX) {
    inactive.sort((a, b) => (lastActivity[a] ?? 0) - (lastActivity[b] ?? 0));
    const removeCount = inactive.length - STREAM_INACTIVE_SESSIONS_MAX;
    for (let i = 0; i < removeCount; i++) {
      const sid = inactive[i]!;
      delete streams[sid];
      delete lastActivity[sid];
      delete deepRestored[sid];
      forgetStreamHistory(history, sid);
    }
  }
}
