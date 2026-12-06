import { describe, it, expect, afterEach } from 'vitest';
import { SESSION_TINT, SESSION_TINT_NAMES, sanitizeSessionTints, type SessionTextTint, type SubAgent } from '@vibisual/shared';
import { subAgentManager } from './subAgentManager.js';

/**
 * §5.5 #17-54 — 대화 글자 칠: 세션의 소지품(`SubAgent.tints`). 정화는 저장과 복원 양쪽에서 같은 함수다.
 */

function tint(over: Partial<SessionTextTint> = {}): SessionTextTint {
  return { anchorId: 'evt-1', start: 4, end: 10, head: 'shared', tail: 'shared', color: 'red', ...over };
}

describe('sanitizeSessionTints — 밖에서 온 칠을 그대로 믿지 않는다', () => {
  it('정상 칸은 그대로, 두 번 걸러도 같고 키 순서도 같다', () => {
    const list = [tint(), tint({ anchorId: 'evt-2', bg: 'yellow', underline: true, strike: true, color: undefined })];
    const once = sanitizeSessionTints(list);
    expect(once).toEqual([tint(), { anchorId: 'evt-2', start: 4, end: 10, head: 'shared', tail: 'shared', bg: 'yellow', underline: true, strike: true }]);
    expect(JSON.stringify(sanitizeSessionTints(JSON.parse(JSON.stringify(once))))).toBe(JSON.stringify(once));
  });

  it('형식·위치가 틀리면 버린다', () => {
    expect(sanitizeSessionTints(null)).toEqual([]);
    expect(sanitizeSessionTints([
      null,
      tint({ anchorId: '' }),
      tint({ anchorId: 'x'.repeat(SESSION_TINT.ANCHOR_MAX + 1) }),
      tint({ start: -1 }),
      tint({ start: 5, end: 5 }),
      tint({ start: 1.5 }),
      tint({ end: SESSION_TINT.MAX_OFFSET + 1 }),
      tint({ head: '' }),
      tint({ head: 'longer-than-span' }),
      tint({ tail: 'y'.repeat(SESSION_TINT.EDGE_MAX + 1), end: 4 + SESSION_TINT.EDGE_MAX + 10 }),
    ])).toEqual([]);
  });

  it('색은 이름표 안의 것만 — 임의 CSS 가 하이라이트 이름으로 새지 않는다', () => {
    const [out] = sanitizeSessionTints([tint({ color: 'url(x)' as never, bg: 'green' })]);
    expect(out).toEqual({ anchorId: 'evt-1', start: 4, end: 10, head: 'shared', tail: 'shared', bg: 'green' });
  });

  it('서식이 하나도 없으면 버리고, 밑줄·취소선은 true 일 때만 남는다', () => {
    expect(sanitizeSessionTints([tint({ color: undefined })])).toEqual([]);
    expect(sanitizeSessionTints([{ ...tint(), underline: 'yes' }])[0]).not.toHaveProperty('underline');
  });

  it('한 항목 안에서 겹치면 앞의 칸만 — 다른 항목끼리는 겹쳐도 된다', () => {
    const out = sanitizeSessionTints([
      tint({ start: 0, end: 6, head: 'a', tail: 'b' }),
      tint({ start: 5, end: 9, head: 'c', tail: 'd', color: 'blue' }),
      tint({ start: 6, end: 9, head: 'e', tail: 'f', color: 'green' }),
      tint({ anchorId: 'evt-2', start: 5, end: 9, head: 'g', tail: 'h' }),
    ]);
    expect(out.map((x) => `${x.anchorId}:${x.start}-${x.end}`)).toEqual(['evt-1:0-6', 'evt-1:6-9', 'evt-2:5-9']);
  });

  it('칸 수 상한이 있다(앞에서부터 남긴다)', () => {
    const many = Array.from({ length: SESSION_TINT.MAX_SEGMENTS + 3 }, (_, i) => tint({ start: i * 2, end: i * 2 + 1, head: 'a', tail: 'a' }));
    const out = sanitizeSessionTints(many);
    expect(out).toHaveLength(SESSION_TINT.MAX_SEGMENTS);
    expect(out[0]!.start).toBe(0);
  });

  it('색 이름은 메모 앱과 같은 아홉 가지다', () => {
    expect(SESSION_TINT_NAMES).toEqual(['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red']);
  });
});

describe('세션 탭 글자 칠 — 세션의 소지품', () => {
  const created: string[] = [];
  afterEach(() => {
    while (created.length > 0) {
      const id = created.pop();
      if (id) subAgentManager.remove(id);
    }
  });
  const newSub = (agentId: string, id: string): string => {
    const sub = subAgentManager.create(agentId, id);
    created.push(sub.id);
    return sub.id;
  };

  it('목록 전량 교체 — 같은 값은 "안 바뀜", 비우면 필드가 사라진다', () => {
    const subId = newSub('agent-tint-1', 'sub-tint-t1');
    expect(subAgentManager.setSessionTints(subId, [tint()])).toBe(true);
    expect(subAgentManager.getSnapshot()['agent-tint-1']?.[0]?.tints).toEqual([tint()]);
    expect(subAgentManager.setSessionTints(subId, [tint()])).toBe(false);
    expect(subAgentManager.setSessionTints(subId, [])).toBe(true);
    expect(subAgentManager.getSub(subId)!.tints).toBeUndefined();
    expect(subAgentManager.setSessionTints('sub-tint-missing', [tint()])).toBe(false);
  });

  it('닫았다 되살리면 함께 돌아오고, 에이전트 최종 삭제 땐 함께 걷힌다', () => {
    const agentId = 'agent-tint-2';
    const subId = newSub(agentId, 'sub-tint-t2');
    subAgentManager.setSessionTints(subId, [tint()]);
    subAgentManager.remove(subId);
    created.pop();
    expect(subAgentManager.restoreFromArchive(subId)?.tints).toEqual([tint()]);
    created.push(subId);
    subAgentManager.clearAgentSketches(agentId);
    expect(subAgentManager.getSub(subId)!.tints).toBeUndefined();
  });

  it('체크포인트 병합 복원은 손상된 칠을 걸러 들인다', () => {
    const shape = { ...subAgentManager.create('agent-tint-shape', 'sub-tint-shape') };
    subAgentManager.remove('sub-tint-shape');
    const sub: SubAgent = { ...shape, id: 'sub-tint-m1', parentAgentId: 'agent-tint-merge', tints: [tint(), tint({ start: 6, end: 12, color: 'nope' as never })] };
    subAgentManager.mergeSnapshot({ 'agent-tint-merge': [sub] }, 0);
    created.push('sub-tint-m1');
    expect(subAgentManager.getSub('sub-tint-m1')!.tints).toEqual([tint()]);
  });
});
