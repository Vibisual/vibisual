import { describe, expect, it } from 'vitest';
import { isPillCandidate, orderPills, type UnseenCardKind, type UnseenCardMeta } from './unseenCardPillModel.js';

const card = (id: string, kind: UnseenCardKind, createdAt: number): UnseenCardMeta => ({ id, kind, createdAt });
const view = (over: { seen?: string[]; visible?: string[]; mountedAt?: number } = {}) => ({
  seen: new Set(over.seen ?? []), visible: new Set(over.visible ?? []), mountedAt: over.mountedAt ?? 0,
});

describe('isPillCandidate', () => {
  it('hides a card that is on screen', () => {
    expect(isPillCandidate(card('a', 'report', 10), view({ visible: ['a'] }))).toBe(false);
    expect(isPillCandidate(card('p', 'permission', 10), view({ visible: ['p'] }))).toBe(false);
  });

  it('drops a past report once seen or when it predates the view', () => {
    expect(isPillCandidate(card('a', 'report', 10), view())).toBe(true);
    expect(isPillCandidate(card('a', 'report', 10), view({ seen: ['a'] }))).toBe(false);
    expect(isPillCandidate(card('a', 'report', 10), view({ mountedAt: 20 }))).toBe(false);
  });

  it('keeps announcing a waiting permission even if seen before or older than the view', () => {
    expect(isPillCandidate(card('p', 'permission', 10), view({ seen: ['p'], mountedAt: 20 }))).toBe(true);
  });
});

describe('orderPills', () => {
  it('puts the waiting permission first, then the newest', () => {
    const cards = [card('a', 'report', 1), card('p', 'permission', 2), card('b', 'list', 3), card('c', 'review', 4)];
    expect(orderPills(cards).map((c) => c.id)).toEqual(['p', 'c', 'b', 'a']);
  });
});
