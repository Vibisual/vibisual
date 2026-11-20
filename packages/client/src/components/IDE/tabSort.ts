/** §5.5 #17-41 — 세션 탭 한 번에 줄 세우기의 판정만 둔다. 결과는 드래그와 같은 `PATCH /api/subagents/:agentId/order` 로 커밋한다(서버에 새 축 ❌). */

import type { SessionRunState } from '@vibisual/shared';

/** 무엇으로 줄을 세우는가 — 팝업의 버튼 하나가 하나씩 대응한다. */
export type TabSortKey = 'running' | 'recent' | 'questions' | 'reviews' | 'userActions' | 'pinned';

/**
 * 우선순위가 **어느 쪽에 모이는가**.
 * - `right`(기본) — 중요한 탭이 오른쪽 끝(새 세션 버튼 쪽)에 모인다.
 * - `left` — 왼쪽 끝에 모인다.
 */
export type TabSortAnchor = 'right' | 'left';

/** 팝업이 그리는 순서 그대로 — 화면과 목록이 어긋나지 않게 여기 한 곳에서 정한다. */
export const TAB_SORT_KEYS: readonly TabSortKey[] = ['running', 'recent', 'questions', 'reviews', 'userActions', 'pinned'] as const;

/** 기준 선택지 — 위가 기본(`right`), 아래가 `left`. */
export const TAB_SORT_ANCHORS: readonly TabSortAnchor[] = ['right', 'left'] as const;

/** 기본 기준 = 오른쪽. */
export const DEFAULT_TAB_SORT_ANCHOR: TabSortAnchor = 'right';

/** localStorage 에서 읽은 값을 믿지 않는다 — 모르는 값이면 기본으로 되돌린다. */
export function normalizeTabSortAnchor(value: unknown): TabSortAnchor {
  return value === 'left' || value === 'right' ? value : DEFAULT_TAB_SORT_ANCHOR;
}

/**
 * 실행 상태 우선순위(작을수록 기준 쪽). `limited` 는 한도로 멈춘 탭(끝 아님, §2.4) · `error` 는 조용한 완료에 묻히지 않게 실행중 바로 다음 ·
 * `waiting` 은 보낸 말이 아직 안 나갔으니 완료 더미 위 · `background` 백단 셸만 도는 탭 · `doneUnseen` 초록 도트 · `done` 확인까지 끝난 회색 도트 ·
 * `fresh` 아직 아무것도 안 한 탭.
 */
const RUN_STATE_RANK: Record<SessionRunState, number> = {
  running: 0,
  // §2.4 (한도 정지) — 실행중 바로 다음. 손을 대야 다시 가는 탭이라 조용한 완료들 사이에 묻히면
  //   그 세션이 멈춰 있다는 사실 자체를 못 본다(실패보다 앞에 두는 이유는 사유가 더 구체적이어서다).
  limited: 1,
  error: 2,
  // §5.5 #17-18 (대기) — 사용자 손이 필요한 셋 아래, 끝난 둘 위. 완료 더미로 섞이면
  //   "아직 안 나간 말"이 조용한 탭들 사이에 묻힌다.
  waiting: 3,
  // §5.5 #17-9 ⑲ — 대화는 끝났지만 백단이 아직 돈다. 손댈 사유가 있는 넷 아래, 끝난 둘 위 — 끝난 더미에 섞이면 도는 셸이 묻힌다.
  background: 4,
  doneUnseen: 5,
  done: 6,
  // §5.5 #17-10 ⑦ — 한 번도 돌지 않은 탭은 끝난 탭 뒤("비활성화" 자리).
  fresh: 7,
};

/** 탭 하나를 줄 세우는 데 필요한 사실 전부 — DOM·store 를 모르는 값만 받는다. */
export interface TabSortFacts {
  id: string;
  /** 도트가 말하는 그 상태(`sessionRunStateOf` 결과 — 사본 ❌). */
  runState: SessionRunState;
  /**
   * 이 세션에 **마지막으로 무슨 일이 있었던** 시각(`SubAgent.lastActivityAt`).
   * 카드 세 종류와 달리 이 값은 **항상 있다** — 세션이 태어난 순간이 곧 첫 활동이다.
   */
  lastActivityAt: number;
  /** 이 탭에 **마지막으로** 뜬 질문 카드 시각. 한 번도 없으면 `null`. */
  lastQuestionAt: number | null;
  /** 마지막 검수 카드 시각. */
  lastReviewAt: number | null;
  /** 마지막으로 "내가 할 일"이 실린 작업 신고 시각. */
  lastUserActionAt: number | null;
  /** 탭 고정(`tabPins`) 여부. */
  pinned: boolean;
}

/** 시각 → 순위. 최신이 앞(부호 반전), 그 일이 없던 탭은 맨 뒤(무한대). */
function recencyRank(at: number | null): number {
  return at === null ? Number.POSITIVE_INFINITY : -at;
}

/** 탭 하나의 순위 — 작을수록 기준 쪽. */
export function tabSortRank(facts: TabSortFacts, key: TabSortKey): number {
  switch (key) {
    case 'running': return RUN_STATE_RANK[facts.runState];
    case 'recent': return recencyRank(facts.lastActivityAt);
    case 'questions': return recencyRank(facts.lastQuestionAt);
    case 'reviews': return recencyRank(facts.lastReviewAt);
    case 'userActions': return recencyRank(facts.lastUserActionAt);
    case 'pinned': return facts.pinned ? 0 : 1;
  }
}

/**
 * 탭 id 순서(왼쪽 → 오른쪽). `right` 는 순위만 뒤집고 **동률은 지금 순서를 지킨다**(통째로 뒤집으면 손으로 맞춘 배치가 흐트러진다).
 * 비교에 뺄셈을 쓰지 않는다 — `Infinity - Infinity = NaN`.
 */
export function sortTabOrder(
  facts: readonly TabSortFacts[],
  key: TabSortKey,
  anchor: TabSortAnchor,
): string[] {
  const ranked = facts.map((f, index) => ({ id: f.id, rank: tabSortRank(f, key), index }));
  ranked.sort((a, b) => {
    if (a.rank !== b.rank) {
      const ascending = a.rank < b.rank ? -1 : 1;
      return anchor === 'left' ? ascending : -ascending;
    }
    return a.index - b.index;
  });
  return ranked.map((r) => r.id);
}

/** 카드 한 종류에서 이 탭 것만 골라 **마지막 시각**을 찾는다. 없으면 `null`. */
export function latestCardAt<T extends { subAgentId?: string; createdAt: number }>(
  cards: readonly T[] | undefined,
  subId: string,
  accept?: (card: T) => boolean,
): number | null {
  if (!cards || cards.length === 0) return null;
  let latest: number | null = null;
  for (const card of cards) {
    // `subAgentId` 가 없는 카드는 메인 탭(에이전트 전체) 것이다 — 세션 탭 줄 세우기에 끼지 않는다.
    if (card.subAgentId !== subId) continue;
    if (accept && !accept(card)) continue;
    if (latest === null || card.createdAt > latest) latest = card.createdAt;
  }
  return latest;
}
