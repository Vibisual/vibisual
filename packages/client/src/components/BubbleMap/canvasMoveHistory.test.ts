import { describe, expect, it } from 'vitest';

import { draggedIds, moveOrigin, movesBetween, movesSince, withFollowers } from './canvasMoveHistory.js';

/** §5.4 #44 (C)(I) — 끌기 한 번을 무엇으로 적고, 되돌릴 때 무엇이 따라가는가. */

const node = (id: string, x: number, y: number): { id: string; position: { x: number; y: number } } => ({ id, position: { x, y } });

describe('끌기 한 번', () => {
  const before = [node('a', 0, 0), node('b', 10, 0), node('pushed', 20, 0), node('still', 30, 0)];
  const boxes = [{ id: 'box', x: -5, y: -5 }];
  const origin = moveOrigin('P', 'V', before, boxes);

  it('잡은 것 · 함께 고른 것 · 무리 · 상자의 자식만 적고, 물리가 밀어낸 이웃은 적지 않는다', () => {
    const ids = draggedIds({ id: 'box' }, [{ id: 'box' }, { id: 'a' }], undefined, new Map([['box', {}], ['b', {}], ['still', {}]]));
    const after = [node('a', 5, 5), node('b', 15, 5), node('pushed', 40, 0), node('still', 30.2, 0)];
    expect(movesSince(origin, ids, after, [{ id: 'box', x: 0, y: 0 }])).toEqual([
      { id: 'box', on: 'box', from: { x: -5, y: -5 }, to: { x: 0, y: 0 } },
      { id: 'a', on: 'bubble', from: { x: 0, y: 0 }, to: { x: 5, y: 5 } },
      { id: 'b', on: 'bubble', from: { x: 10, y: 0 }, to: { x: 15, y: 5 } },
    ]);
  });

  it('제자리에 놓았거나 놓는 사이 사라졌거나 적지 않는 버블(앱·캡처)이면 빈 목록이다', () => {
    expect(movesSince(origin, ['a', 'b', 'app-1'], [node('a', 0, 0), node('app-1', 9, 9)], boxes)).toEqual([]);
  });

  it('시작 자리는 그 뒤 노드가 움직여도 그대로다', () => {
    const live = [node('a', 0, 0)];
    const start = moveOrigin('P', 'V', live, []);
    live[0]!.position.x = 99;
    expect(movesSince(start, ['a'], live, [])).toEqual([{ id: 'a', on: 'bubble', from: { x: 0, y: 0 }, to: { x: 99, y: 0 } }]);
  });
});

it('정리는 출발·도착 자리표가 그대로 기록이 된다', () => {
  expect(movesBetween(new Map([['a', { x: 0, y: 0 }]]), new Map([['a', { x: 4, y: 5 }], ['new', { x: 1, y: 1 }]])))
    .toEqual([{ id: 'a', on: 'bubble', from: { x: 0, y: 0 }, to: { x: 4, y: 5 } }]);
});

describe('되돌릴 때 따라가는 위성', () => {
  const positions = new Map([
    ['agent', { x: 100, y: 100 }], ['file', { x: 130, y: 100 }], ['moon', { x: 140, y: 100 }], ['other', { x: 0, y: 0 }], ['otherFile', { x: 9, y: 0 }],
  ]);
  const parentOf = new Map([['file', 'agent'], ['moon', 'file'], ['otherFile', 'other']]);

  it('위성과 위성의 위성이 부모가 옮겨진 만큼 함께 간다', () => {
    const next = withFollowers(new Map([['agent', { x: 90, y: 120 }]]), parentOf, positions);
    expect(Object.fromEntries(next)).toEqual({ agent: { x: 90, y: 120 }, file: { x: 120, y: 120 }, moon: { x: 130, y: 120 } });
  });

  it('스스로 옮겨지는 위성은 제 자리로 가고, 그 달은 위성을 따른다', () => {
    const next = withFollowers(new Map([['agent', { x: 90, y: 120 }], ['file', { x: 0, y: 0 }]]), parentOf, positions);
    expect(next.get('file')).toEqual({ x: 0, y: 0 });
    expect(next.get('moon')).toEqual({ x: 10, y: 0 });
  });

  it('부모 관계가 돌아도, 화면에 없는 부모여도 멈춘다', () => {
    const loop = new Map([['file', 'moon'], ['moon', 'file']]);
    expect([...withFollowers(new Map([['agent', { x: 0, y: 0 }]]), loop, positions).keys()]).toEqual(['agent']);
    expect([...withFollowers(new Map([['ghost', { x: 0, y: 0 }]]), new Map([['file', 'ghost']]), positions).keys()]).toEqual(['ghost']);
  });
});
