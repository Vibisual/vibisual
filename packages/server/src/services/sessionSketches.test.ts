import { describe, it, expect, afterEach } from 'vitest';
import { SESSION_SKETCH, sanitizeSessionSketches, sessionSketchPointCount, type SessionSketchStroke, type SubAgent } from '@vibisual/shared';
import { subAgentManager } from './subAgentManager.js';

/**
 * §5.5 #17-53 — 세션 그림판: 획은 세션의 소지품(`SubAgent.sketches`)이라 세션과 함께 저장·아카이브·되살리기를 탄다.
 * 정화는 저장(REST)과 복원 양쪽에서 같은 함수다 — 손상된 옛 파일이 그대로 화면 좌표가 되지 않게.
 */

function stroke(over: Partial<SessionSketchStroke> = {}): SessionSketchStroke {
  return { id: 'sk-a1', anchorId: 'cmd-1', color: '#EF4444', width: 4, points: [0, 0, 10, 12, 20, 30], ...over };
}

describe('sanitizeSessionSketches — 밖에서 온 획을 그대로 믿지 않는다', () => {
  it('정상 획은 그대로 통과하고, 두 번 걸러도 같다', () => {
    const once = sanitizeSessionSketches([stroke(), stroke({ id: 'sk-a2', tool: 'highlighter', width: 16 })]);
    expect(once).toEqual([stroke(), stroke({ id: 'sk-a2', tool: 'highlighter', width: 16 })]);
    expect(sanitizeSessionSketches(once)).toEqual(once);
    // 왕복 비교는 직렬화본이라 키 순서까지 같아야 한다.
    expect(JSON.stringify(sanitizeSessionSketches(JSON.parse(JSON.stringify(once))))).toBe(JSON.stringify(once));
  });

  it('배열이 아니면 빈 목록, 형식이 틀린 획은 버린다', () => {
    expect(sanitizeSessionSketches(null)).toEqual([]);
    expect(sanitizeSessionSketches({})).toEqual([]);
    expect(sanitizeSessionSketches([
      null,
      'x',
      stroke({ id: '' }),
      stroke({ id: 'x'.repeat(SESSION_SKETCH.ID_MAX + 1) }),
      { ...stroke(), anchorId: 42 },
      stroke({ anchorId: 'a'.repeat(SESSION_SKETCH.ANCHOR_MAX + 1) }),
      stroke({ points: [] }),
      { ...stroke(), points: 'nope' },
      { ...stroke(), width: Number.NaN },
    ])).toEqual([]);
  });

  it('색은 #RRGGBB 만 — 임의 문자열이 캔버스 스타일로 새지 않는다', () => {
    expect(sanitizeSessionSketches([stroke({ color: 'red' })])).toEqual([]);
    expect(sanitizeSessionSketches([stroke({ color: '#12ab3c' })])[0]!.color).toBe('#12AB3C');
  });

  it('좌표는 정수로, 범위 안으로 접고 숫자가 아닌 점은 건너뛴다', () => {
    const out = sanitizeSessionSketches([{ ...stroke(), points: [1.4, 2.6, 'a', 3, 9e9, -9e9, Infinity, 1, 5] }])[0]!;
    expect(out.points).toEqual([1, 3, SESSION_SKETCH.MAX_COORD, -SESSION_SKETCH.MAX_COORD]);
  });

  it('굵기는 범위 안, 펜은 tool 을 저장하지 않는다', () => {
    const [thin, fat, pen] = sanitizeSessionSketches([
      stroke({ id: 'a', width: 0 }),
      stroke({ id: 'b', width: 999 }),
      { ...stroke({ id: 'c' }), tool: 'pen' },
    ]);
    expect(thin!.width).toBe(SESSION_SKETCH.MIN_WIDTH);
    expect(fat!.width).toBe(SESSION_SKETCH.MAX_WIDTH);
    expect('tool' in pen!).toBe(false);
  });

  it('id 가 겹치면 앞의 것만 남긴다(React key 충돌 방지)', () => {
    const out = sanitizeSessionSketches([stroke({ color: '#111111' }), stroke({ color: '#222222' })]);
    expect(out).toHaveLength(1);
    expect(out[0]!.color).toBe('#111111');
  });

  it('점 하나짜리 획(톡 찍은 점)도 남는다', () => {
    expect(sanitizeSessionSketches([stroke({ points: [5, 6] })])[0]!.points).toEqual([5, 6]);
  });

  it('획 수·획당 점·전체 점에 상한이 있고, 앞에서부터 남긴다', () => {
    const many = Array.from({ length: SESSION_SKETCH.MAX_STROKES + 5 }, (_, i) => stroke({ id: `s${i}`, points: [i, i] }));
    const capped = sanitizeSessionSketches(many);
    expect(capped).toHaveLength(SESSION_SKETCH.MAX_STROKES);
    expect(capped[0]!.id).toBe('s0');

    const long = Array.from({ length: (SESSION_SKETCH.MAX_POINTS_PER_STROKE + 10) * 2 }, (_, i) => i);
    expect(sanitizeSessionSketches([stroke({ points: long })])[0]!.points).toHaveLength(SESSION_SKETCH.MAX_POINTS_PER_STROKE * 2);

    const perStroke = SESSION_SKETCH.MAX_POINTS_PER_STROKE;
    const count = Math.ceil(SESSION_SKETCH.MAX_TOTAL_POINTS / perStroke) + 2;
    const full = Array.from({ length: count }, (_, i) => stroke({ id: `f${i}`, points: Array.from({ length: perStroke * 2 }, () => 1) }));
    const total = sanitizeSessionSketches(full);
    expect(sessionSketchPointCount(total)).toBe(SESSION_SKETCH.MAX_TOTAL_POINTS);
    expect(total[0]!.id).toBe('f0');
  });
});

describe('세션 탭 그림 — 세션의 소지품', () => {
  const created: string[] = [];
  afterEach(() => {
    while (created.length > 0) {
      const id = created.pop();
      if (id) subAgentManager.remove(id);
    }
  });

  function newSub(agentId: string, id: string): string {
    const sub = subAgentManager.create(agentId, id);
    created.push(sub.id);
    return sub.id;
  }

  it('목록 전량 교체 — 같은 값은 "안 바뀜", 비우면 필드가 사라진다', () => {
    const subId = newSub('agent-sketch-1', 'sub-sketch-t1');
    expect(subAgentManager.setSessionSketches(subId, [stroke()])).toBe(true);
    expect(subAgentManager.getSnapshot()['agent-sketch-1']?.[0]?.sketches).toEqual([stroke()]);
    expect(subAgentManager.setSessionSketches(subId, [stroke()])).toBe(false);
    expect(subAgentManager.setSessionSketches(subId, [])).toBe(true);
    expect(subAgentManager.getSub(subId)!.sketches).toBeUndefined();
  });

  it('없는 세션에는 만들어 내지 않는다', () => {
    expect(subAgentManager.setSessionSketches('sub-sketch-missing', [stroke()])).toBe(false);
  });

  it('닫은 세션을 되살리면 그림도 함께 돌아온다', () => {
    const subId = newSub('agent-sketch-2', 'sub-sketch-t2');
    subAgentManager.setSessionSketches(subId, [stroke({ id: 'keep' })]);
    subAgentManager.remove(subId);
    created.pop();
    const revived = subAgentManager.restoreFromArchive(subId);
    created.push(subId);
    expect(revived?.sketches?.[0]?.id).toBe('keep');
  });

  it('에이전트 최종 삭제 때 살아 있는 세션·아카이브 양쪽의 그림을 걷는다', () => {
    const agentId = 'agent-sketch-3';
    const live = newSub(agentId, 'sub-sketch-t3a');
    const closed = newSub(agentId, 'sub-sketch-t3b');
    subAgentManager.setSessionSketches(live, [stroke()]);
    subAgentManager.setSessionSketches(closed, [stroke()]);
    subAgentManager.remove(closed);
    created.splice(created.indexOf(closed), 1);
    subAgentManager.clearAgentSketches(agentId);
    expect(subAgentManager.getSub(live)!.sketches).toBeUndefined();
    expect(subAgentManager.getArchived(agentId).find((s) => s.id === closed)?.sketches).toBeUndefined();
  });

  it('체크포인트 병합 복원은 손상된 획을 걸러 들인다(살아 있는 세션·아카이브 둘 다)', () => {
    // 모양만 빌릴 세션은 **다른 부모** 밑에 만든다 — 같은 부모가 레지스트리에 있으면 병합이 그 부모를 통째로 건너뛴다.
    const shape = { ...subAgentManager.create('agent-sketch-shape', 'sub-sketch-shape') };
    subAgentManager.remove('sub-sketch-shape');
    const base = (id: string, parent: string): SubAgent => ({ ...shape, id, parentAgentId: parent });
    const bad = [stroke({ id: 'ok' }), { ...stroke({ id: 'bad' }), color: 'url(x)' }] as SessionSketchStroke[];
    const liveSub = { ...base('sub-sketch-m1', 'agent-sketch-merge-live'), sketches: bad };
    const emptySub = { ...base('sub-sketch-m2', 'agent-sketch-merge-live'), sketches: [{ ...stroke(), color: 'nope' }] as SessionSketchStroke[] };
    const archivedSub = { ...base('sub-sketch-m3', 'agent-sketch-merge-arch'), sketches: bad };
    subAgentManager.mergeSnapshot(
      { 'agent-sketch-merge-live': [liveSub, emptySub] },
      0,
      undefined,
      { 'agent-sketch-merge-arch': [archivedSub] },
    );
    created.push('sub-sketch-m1', 'sub-sketch-m2');
    expect(subAgentManager.getSub('sub-sketch-m1')!.sketches!.map((s) => s.id)).toEqual(['ok']);
    expect(subAgentManager.getSub('sub-sketch-m2')!.sketches).toBeUndefined();
    expect(subAgentManager.getArchived('agent-sketch-merge-arch')[0]!.sketches!.map((s) => s.id)).toEqual(['ok']);
  });
});
