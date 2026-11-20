/**
 * §5.5 #17-9 ⑲ (d) — 입력창 위 상태 줄이 「✓ 완료」 대신 「백그라운드 실행 중」을 적을지.
 * ⑰(c-1) 이 걷은 띠는 판정하지 않은 것("답은 이미 나왔다")을 단정했다 — 여기서는 끝난 최신 턴에만, 셸이 실제로 있을 때만 말한다.
 */

/** 판정 재료 — 전부 그 줄이 이미 아는 값이다. */
export interface StatusRowBackgroundFacts {
  /** 줄이 실행 중 모습인가(스피너). 그때는 이 판정이 끼지 않는다. */
  executing: boolean;
  /** 보고 있는 턴이 실패로 끝났는가 — 실패가 이긴다. */
  error: boolean;
  /** 중지·상한·거절·한도 사유 낱말이 서는가 — 그 사유가 이긴다. */
  stopped: boolean;
  /** 보고 있는 턴이 최신(`defaultTarget`)인가. 지난 턴을 보는 동안은 그 턴의 결과를 그대로 적는다. */
  latest: boolean;
  /** 이 세션(메인 탭이면 에이전트 전체)의 백단 셸 수. */
  shellCount: number;
}

/** 「백그라운드 실행 중」으로 적을 셸 수. 아니면 `0`(종전 「✓ 완료」 그대로). */
export function statusRowBackgroundShells(facts: StatusRowBackgroundFacts): number {
  if (facts.executing || facts.error || facts.stopped || !facts.latest) return 0;
  return facts.shellCount > 0 ? facts.shellCount : 0;
}
