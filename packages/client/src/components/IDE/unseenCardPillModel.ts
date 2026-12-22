/** §5.5 놓친 카드 pill — 어떤 카드가 pill 로 뜨고 어떤 순서로 서는가(순수). */

export type UnseenCardKind = 'report' | 'question' | 'review' | 'list' | 'permission';
export interface UnseenCardMeta {
  id: string;
  kind: UnseenCardKind;
  createdAt: number;
}

/** 답을 기다리는 카드 — 시간이 지나면 정책대로 넘어가므로(§5.3 #12-1) 화면 밖인 동안은 늘 알린다. */
export function isWaitingCard(card: UnseenCardMeta): boolean {
  return card.kind === 'permission';
}

/**
 * 지금 화면 밖에 있어 pill 로 알릴 카드인가(등장 직후 억제는 부르는 쪽 몫).
 * 지나간 보고는 보는 도중 새로 생겨 못 본 것만, 기다리는 카드는 이미 봤거나 화면을 열기 전에 온 것도 알린다.
 */
export function isPillCandidate(
  card: UnseenCardMeta,
  view: { seen: ReadonlySet<string>; visible: ReadonlySet<string>; mountedAt: number },
): boolean {
  if (view.visible.has(card.id)) return false;
  return isWaitingCard(card) || (card.createdAt > view.mountedAt && !view.seen.has(card.id));
}

/** 위에서부터 그릴 순서 — 기다리는 카드가 먼저(개수 제한에 잘리지 않게), 그다음 최신순. */
export function orderPills(cards: readonly UnseenCardMeta[]): UnseenCardMeta[] {
  const newestFirst = [...cards].reverse();
  return [...newestFirst.filter(isWaitingCard), ...newestFirst.filter((c) => !isWaitingCard(c))];
}
