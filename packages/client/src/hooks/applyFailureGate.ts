/**
 * §9 (G) — 실시간 메시지를 화면에 못 넣었을 때 전체 상태를 다시 받을지 정한다.
 * 같은 데이터가 같은 오류를 또 내면 다시 받아도 소용없고, 끝없이 다시 붙기만 한다.
 */

/** 재연결이 되돌려 주는 것 — 스냅샷과, `reconnectResync.ts` 가 다시 받는 스트림·대기 카드. 나머지(로그·진행률·터미널)는 다시 붙어도 오지 않는다. */
const RESTORED_BY_RECONNECT: ReadonlySet<string> = new Set([
  'graph_snapshot', 'project-hydrated', 'project-unloaded', 'sub_agent_stream', 'sub_agent_stream_batch',
  'permission_request', 'permission_resolved', 'ask_user_question', 'ask_user_question_resolved',
]);

/** 이 시간 안에 같은 오류가 또 나면 되풀이로 본다. */
export const APPLY_FAILURE_WINDOW_MS = 5 * 60_000;
/** 오류 문장이 매번 달라도 이 횟수를 넘겨 다시 받지 않는다. */
export const APPLY_RESYNC_MAX = 3;
/** 기억하는 오류 가짓수 — 문장에 id 가 섞이면 메시지마다 새 오류로 보인다. */
const SEEN_MAX = 100;

export type ApplyFailureAction =
  /** 기록하고 전체 상태를 다시 받는다. */
  | 'resync'
  /** 기록만 한다. */
  | 'record'
  /** 되풀이라 기록도 하지 않는다 — 메시지마다 나는 오류가 진단 기록을 다 밀어낸다. */
  | 'ignore';

export interface ApplyFailureGate {
  readonly next: (type: string, error: unknown, now: number) => ApplyFailureAction;
}

export function createApplyFailureGate(): ApplyFailureGate {
  const lastSeen = new Map<string, { at: number; count: number }>();
  let resyncs: number[] = [];
  return {
    next: (type, error, now) => {
      const key = `${type}:${error instanceof Error ? error.message : String(error)}`;
      const seen = lastSeen.get(key);
      const count = seen && now - seen.at < APPLY_FAILURE_WINDOW_MS ? seen.count + 1 : 1;
      for (const [k, v] of lastSeen) if (now - v.at >= APPLY_FAILURE_WINDOW_MS) lastSeen.delete(k);
      if (count === 1 && lastSeen.size >= SEEN_MAX) return 'ignore';
      lastSeen.set(key, { at: now, count });
      // 두 번째는 "다시 받아도 그대로였다"는 사실이라 남긴다.
      if (count > 2) return 'ignore';
      resyncs = resyncs.filter((at) => now - at < APPLY_FAILURE_WINDOW_MS);
      if (count > 1 || !RESTORED_BY_RECONNECT.has(type) || resyncs.length >= APPLY_RESYNC_MAX) return 'record';
      resyncs.push(now);
      return 'resync';
    },
  };
}
