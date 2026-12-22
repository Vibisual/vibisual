// §5.26 (P) ③④ — 탭이 거쳐 온 CLI 세션(계보) 다루기. 순수 함수 — 시험이 직접 부른다.

import type { SessionLineageHop, SubAgent } from '@vibisual/shared';
import { SESSION_LINEAGE_MAX_HOPS } from '@vibisual/shared';

/** 계보 끝에 한 칸. 상한을 넘으면 오래된 칸부터 접어 `sessionLineageRetired` 로 센다. */
export function pushLineageHop(
  sub: Pick<SubAgent, 'sessionLineage' | 'sessionLineageRetired'>,
  hop: SessionLineageHop,
  max: number = SESSION_LINEAGE_MAX_HOPS,
): void {
  const list = [...(sub.sessionLineage ?? []), hop];
  const over = list.length - Math.max(1, max);
  if (over > 0) {
    list.splice(0, over);
    sub.sessionLineageRetired = (sub.sessionLineageRetired ?? 0) + over;
  }
  sub.sessionLineage = list;
}

/**
 * 교대로 넘긴 옛 세션들의 누적 토큰 합 — 탭 누적은 이 값 + 지금 세션 대화록 합이다.
 * `/clear` 칸은 세지 않는다(사람이 비운 대화는 종전처럼 0 부터 센다 — 스위치를 끈 세션의 숫자가 그대로다).
 */
export function lineageTokenBase(sub: Pick<SubAgent, 'sessionLineage'>): { input: number; output: number } {
  let input = 0;
  let output = 0;
  for (const h of sub.sessionLineage ?? []) {
    if (h.reason !== 'rollover') continue;
    input += h.inputTokens ?? 0;
    output += h.outputTokens ?? 0;
  }
  return { input, output };
}
