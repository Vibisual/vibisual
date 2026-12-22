import { beforeEach, describe, expect, it } from 'vitest';
import type { CommentBox } from '@vibisual/shared';

import { CANVAS_HISTORY_MAX, CanvasHistory, type HistoryDirection, type StepResult } from './canvasHistory.js';
import { FakeCanvasServer } from './canvasHistoryFixture.js';
import { edgePayload, invertOp, invertOps, performOp, type CanvasOp, type MoveItem, type Point } from './canvasHistoryOps.js';

/** §5.4 #44 — 기록 하나를 되돌리고 다시 실행하면 서버가 원래 상태로 돌아오는가. */

const VIEW = '["P",null,null]';
let server: FakeCanvasServer;
let history: CanvasHistory;

beforeEach(() => {
  server = new FakeCanvasServer();
  history = new CanvasHistory();
});

const step = (direction: HistoryDirection, project = 'P'): Promise<StepResult | null> =>
  history.step(project, direction, (op) => performOp(op, server.world()));
const undo = (): Promise<StepResult | null> => step('undo');
const redo = (): Promise<StepResult | null> => step('redo');

/** id·시각을 뺀 상자 — 다시 만든 것이 같은 모습인지 본다. */
const looks = (box: CommentBox | undefined): unknown => box && { ...box, id: '', createdAt: 0, updatedAt: 0 };
const only = <T>(map: ReadonlyMap<string, T>): T => { expect(map.size).toBe(1); return [...map.values()][0] as T; };

/** 사용자가 옮긴 것처럼 서버와 기록을 함께 바꾼다. */
function drag(moves: readonly { id: string; on?: MoveItem['on']; to: Point }[]): void {
  const items = moves.map(({ id, on = 'bubble', to }): MoveItem => {
    const box = server.boxes.get(id);
    const from = on === 'box' ? { x: box!.x, y: box!.y } : server.bubbles.get(id)!;
    if (on === 'box') server.boxes.set(id, { ...box!, ...to });
    else server.bubbles.set(id, to);
    return { id, on, from, to };
  });
  history.record('P', 'move', [{ kind: 'move', view: VIEW, moves: items }]);
}

describe('반대 조작 표', () => {
  const box = new FakeCanvasServer().addBox();
  const edge = new FakeCanvasServer().addEdge();
  const ops: CanvasOp[] = [
    { kind: 'move', view: VIEW, moves: [{ id: 'b', on: 'bubble', from: { x: 1, y: 2 }, to: { x: 3, y: 4 } }] },
    { kind: 'resizeBox', id: box.id, from: { x: 0, y: 0, width: 1, height: 1 }, to: { x: 0, y: 0, width: 2, height: 2 } },
    { kind: 'createBox', box }, { kind: 'deleteBox', box }, { kind: 'createEdge', edge }, { kind: 'deleteEdge', edge },
    { kind: 'trashAgents', agents: [{ id: 'a' }] }, { kind: 'restoreAgents', agents: [{ id: 'a' }] },
  ];

  it.each(ops.map((op) => [op.kind, op] as const))('%s — 두 번 뒤집으면 제자리고, 한 번 뒤집으면 다른 조작이다', (_kind, op) => {
    expect(invertOp(invertOp(op))).toEqual(op);
    expect(invertOp(op)).not.toEqual(op);
  });

  it('여러 조작은 나중에 한 것부터 되돌린다', () => {
    expect(invertOps(ops.slice(2, 5)).map((op) => op.kind)).toEqual(['deleteEdge', 'createBox', 'deleteBox']);
  });
});

describe('취소 → 다시 실행이 원래 상태로 돌아온다', () => {
  it('버블 하나 옮기기', async () => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    drag([{ id: 'b1', to: { x: 50, y: 60 } }]);
    expect(await undo()).toMatchObject({ kind: 'move', gone: 0 });
    expect(server.bubbles.get('b1')).toEqual({ x: 0, y: 0 });
    await redo();
    expect(server.bubbles.get('b1')).toEqual({ x: 50, y: 60 });
  });

  it('여러 버블과 메모 상자를 함께 옮긴 것은 기록 하나다', async () => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    server.bubbles.set('b2', { x: 10, y: 0 });
    const box = server.addBox({ x: -20, y: -20 });
    drag([{ id: 'b1', to: { x: 5, y: 5 } }, { id: 'b2', to: { x: 15, y: 5 } }, { id: box.id, on: 'box', to: { x: -15, y: -15 } }]);
    expect(history.depth('P')).toEqual({ undo: 1, redo: 0 });
    await undo();
    expect([server.bubbles.get('b1'), server.bubbles.get('b2')]).toEqual([{ x: 0, y: 0 }, { x: 10, y: 0 }]);
    expect(server.boxes.get(box.id)).toMatchObject({ x: -20, y: -20 });
    // 버블은 몇 개든 요청 하나로 간다.
    expect(server.log).toEqual(['PATCH /api/bubbles/positions', `PATCH /api/comment-boxes/${box.id}`]);
    await redo();
    expect([server.bubbles.get('b1'), server.bubbles.get('b2')]).toEqual([{ x: 5, y: 5 }, { x: 15, y: 5 }]);
    expect(server.boxes.get(box.id)).toMatchObject({ x: -15, y: -15 });
  });

  it('메모 상자 크기 바꾸기', async () => {
    const from = { x: 0, y: 0, width: 200, height: 100 };
    const to = { x: -10, y: 0, width: 300, height: 180 };
    const box = server.addBox(to);
    history.record('P', 'resizeBox', [{ kind: 'resizeBox', id: box.id, from, to }]);
    await undo();
    expect(server.boxes.get(box.id)).toMatchObject(from);
    await redo();
    expect(server.boxes.get(box.id)).toMatchObject(to);
  });

  it('메모 상자 만들기 — 만든 뒤 고친 글과 색까지 다시 실행에서 돌아온다', async () => {
    const box = server.addBox({ childNodeIds: ['b1'] });
    history.record('P', 'createBox', [{ kind: 'createBox', box }]);
    const edited = { ...box, text: '로그인 묶음', color: '#22c55e', fontSize: 20, opacity: 0.4 };
    server.boxes.set(box.id, edited);
    await undo();
    expect(server.boxes.size).toBe(0);
    await redo();
    expect(looks(only(server.boxes))).toEqual(looks(edited));
  });

  it('메모 상자 지우기', async () => {
    const box = server.addBox({ text: '묶음', childNodeIds: ['b1', 'b2'], textColor: '#fff' });
    server.boxes.delete(box.id);
    history.record('P', 'deleteBox', [{ kind: 'deleteBox', box }]);
    await undo();
    expect(looks(only(server.boxes))).toEqual(looks(box));
    await redo();
    expect(server.boxes.size).toBe(0);
  });

  it('태스크 엣지 만들기와 지우기 — 설정은 돌아오고 실행 결과는 돌아오지 않는다', async () => {
    server.agents.set('a1', false);
    server.agents.set('a2', false);
    const edge = server.addEdge({ kind: 'critique', maxReworkCount: 2, commandMode: 'shared', status: 'done' as never, lastResult: '끝' });
    history.record('P', 'createEdge', [{ kind: 'createEdge', edge }]);
    server.edges.delete(edge.id);
    history.record('P', 'deleteEdge', [{ kind: 'deleteEdge', edge }]);
    await undo();
    const again = only(server.edges);
    expect(edgePayload(again)).toEqual(edgePayload(edge));
    expect(again).toMatchObject({ status: 'idle' });
    expect(again.lastResult).toBeUndefined();
    await undo();
    expect(server.edges.size).toBe(0);
    await redo();
    expect(edgePayload(only(server.edges))).toEqual(edgePayload(edge));
    await redo();
    expect(server.edges.size).toBe(0);
  });

  it('에이전트 버블 지우기 — 같은 id 로 휴지통에서 나온다', async () => {
    server.agents.set('a1', true);
    history.record('P', 'trashAgents', [{ kind: 'trashAgents', agents: [{ id: 'a1' }] }]);
    await undo();
    expect(server.agents.get('a1')).toBe(false);
    await redo();
    expect(server.agents.get('a1')).toBe(true);
    await undo();
    expect(server.agents.get('a1')).toBe(false);
  });

  it('여러 종류를 한 번에 지운 것은 한 번에 돌아온다 — 에이전트가 먼저 나와야 엣지가 붙는다', async () => {
    server.agents.set('a1', true);
    server.agents.set('a2', false);
    const box = server.addBox();
    const edge = server.addEdge();
    server.boxes.delete(box.id);
    server.edges.delete(edge.id);
    history.grouped('P', 'deleteSelection', () => {
      history.record('P', 'deleteEdge', Promise.resolve([{ kind: 'deleteEdge' as const, edge }]));
      history.record('P', 'deleteBox', Promise.resolve([{ kind: 'deleteBox' as const, box }]));
      history.record('P', 'trashAgents', Promise.resolve([{ kind: 'trashAgents' as const, agents: [{ id: 'a1' }] }]));
    });
    expect(history.depth('P').undo).toBe(1);
    expect(await undo()).toMatchObject({ kind: 'deleteSelection', gone: 0 });
    expect([server.boxes.size, server.edges.size, server.agents.get('a1')]).toEqual([1, 1, false]);
    await redo();
    expect([server.boxes.size, server.edges.size, server.agents.get('a1')]).toEqual([0, 0, true]);
  });
});

describe('다시 만들어 id 가 바뀌어도 앞뒤 기록이 이어진다', () => {
  it('상자 만들기 → 옮기기 → 크기를 모두 취소했다가 모두 다시 실행한다', async () => {
    const box = server.addBox();
    history.record('P', 'createBox', [{ kind: 'createBox', box }]);
    drag([{ id: box.id, on: 'box', to: { x: 70, y: 80 } }]);
    const from = { x: 70, y: 80, width: 200, height: 100 };
    const to = { ...from, width: 400 };
    server.boxes.set(box.id, { ...server.boxes.get(box.id)!, ...to });
    history.record('P', 'resizeBox', [{ kind: 'resizeBox', id: box.id, from, to }]);
    for (let round = 0; round < 2; round += 1) {
      await undo(); await undo(); await undo();
      expect(server.boxes.size).toBe(0);
      const results = [await redo(), await redo(), await redo()];
      expect(results.map((r) => r?.gone)).toEqual([0, 0, 0]);
      expect(only(server.boxes)).toMatchObject(to);
      expect(only(server.boxes).id).not.toBe(box.id);
    }
  });

  it('지운 상자를 되살린 뒤 그 앞의 옮기기도 되돌린다', async () => {
    const box = server.addBox();
    drag([{ id: box.id, on: 'box', to: { x: 30, y: 30 } }]);
    const moved = server.boxes.get(box.id)!;
    server.boxes.delete(box.id);
    history.record('P', 'deleteBox', [{ kind: 'deleteBox', box: moved }]);
    await undo();
    expect(await undo()).toMatchObject({ kind: 'move', gone: 0 });
    expect(only(server.boxes)).toMatchObject({ x: 0, y: 0 });
  });

  it('엣지 만들기 → 지우기를 두 바퀴 돌아도 하나만 남거나 하나도 남지 않는다', async () => {
    server.agents.set('a1', false);
    server.agents.set('a2', false);
    const edge = server.addEdge();
    history.record('P', 'createEdge', [{ kind: 'createEdge', edge }]);
    for (let round = 0; round < 2; round += 1) {
      expect(await undo()).toMatchObject({ gone: 0 });
      expect(server.edges.size).toBe(0);
      expect(await redo()).toMatchObject({ gone: 0 });
      expect(server.edges.size).toBe(1);
    }
  });

  it('옛 엣지는 읽던 위임 방식 그대로 돌아온다', () => {
    expect(edgePayload(server.addEdge({ delegationPolicy: 'strict' })).commandMode).toBe('tool-delegation');
    expect(edgePayload(server.addEdge()).commandMode).toBe('tool-delegation');
    expect(edgePayload(server.addEdge({ delegationPolicy: 'auto' })).commandMode).toBe('shared');
    expect(edgePayload(server.addEdge({ commandMode: 'mode-delegation' })).commandMode).toBe('mode-delegation');
  });
});

describe('다른 창에서 바뀐 경우', () => {
  it('함께 옮긴 것 중 하나가 없어졌으면 나머지만 되돌리고 수를 센다', async () => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    server.bubbles.set('b2', { x: 10, y: 0 });
    const box = server.addBox();
    drag([{ id: 'b1', to: { x: 5, y: 5 } }, { id: 'b2', to: { x: 15, y: 5 } }, { id: box.id, on: 'box', to: { x: 9, y: 9 } }]);
    server.bubbles.delete('b2');
    server.boxes.delete(box.id);
    const result = await undo();
    expect(result).toMatchObject({ gone: 2 });
    expect(result?.reason).toBeUndefined();
    expect(server.bubbles.get('b1')).toEqual({ x: 0, y: 0 });
    // 다시 실행에는 실제로 되돌린 것만 남는다.
    expect(await redo()).toMatchObject({ gone: 0 });
    expect(server.bubbles.get('b1')).toEqual({ x: 5, y: 5 });
  });

  it('대상이 모두 없으면 한 일이 없다고 답하고 기록에서 빠진다', async () => {
    const box = server.addBox();
    history.record('P', 'createBox', [{ kind: 'createBox', box }]);
    server.boxes.delete(box.id);
    expect(await undo()).toMatchObject({ kind: 'createBox', done: [], gone: 1 });
    expect(history.depth('P')).toEqual({ undo: 0, redo: 0 });
  });

  it('영구 삭제된 에이전트는 건너뛰고, 끝점이 없는 엣지는 다시 만들지 않는다', async () => {
    server.agents.set('a1', false);
    const edge = server.addEdge();
    server.edges.delete(edge.id);
    history.record('P', 'deleteEdge', [{ kind: 'deleteEdge', edge }]);
    history.record('P', 'trashAgents', [{ kind: 'trashAgents', agents: [{ id: 'a2' }] }]);
    expect(await undo()).toMatchObject({ kind: 'trashAgents', done: [], gone: 1 });
    expect(await undo()).toMatchObject({ kind: 'deleteEdge', done: [], gone: 1 });
    expect(server.edges.size).toBe(0);
    expect(server.log).not.toContain('POST /api/task-edges');
  });

  it('다시 지우려는 에이전트가 이미 없으면 지우기 창구를 부르지 않는다', async () => {
    server.agents.set('a1', true);
    history.record('P', 'trashAgents', [{ kind: 'trashAgents', agents: [{ id: 'a1' }] }]);
    await undo();
    server.agents.delete('a1');
    expect(await redo()).toMatchObject({ done: [], gone: 1 });
    expect(server.log).not.toContain('POST /api/bubbles/delete');
  });

  it('그사이 고정된 에이전트는 다시 지우지 않고 건너뛴 것으로 센다', async () => {
    server.agents.set('a1', true);
    server.agents.set('a2', true);
    history.record('P', 'trashAgents', [{ kind: 'trashAgents', agents: [{ id: 'a1' }, { id: 'a2' }] }]);
    await undo();
    server.pinned.add('a1');
    expect(await redo()).toMatchObject({ gone: 1 });
    expect([server.agents.get('a1'), server.agents.get('a2')]).toEqual([false, true]);
  });
});

describe('서버가 받지 못한 경우', () => {
  it.each([[0, 'offline'], [403, 'forbidden'], [500, 'failed']] as const)('%s 이면 기록을 그대로 두고 이유를 준다', async (status, reason) => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    drag([{ id: 'b1', to: { x: 5, y: 5 } }]);
    server.down = status;
    expect(await undo()).toMatchObject({ done: [], gone: 0, reason });
    expect(history.depth('P')).toEqual({ undo: 1, redo: 0 });
    server.down = null;
    await undo();
    expect(server.bubbles.get('b1')).toEqual({ x: 0, y: 0 });
    expect(history.depth('P')).toEqual({ undo: 0, redo: 1 });
  });

  it('도중에 끊기면 한 것만 넘어가고 남은 일은 다시 누를 때 이어진다', async () => {
    const [one, two] = [server.addBox({ text: '1' }), server.addBox({ text: '2' })];
    server.boxes.clear();
    history.record('P', 'deleteSelection', [{ kind: 'deleteBox', box: one }, { kind: 'deleteBox', box: two }]);
    let calls = 0;
    const cut = await history.step('P', 'undo', (op) => {
      calls += 1;
      if (calls === 2) server.down = 0;
      return performOp(op, server.world());
    });
    expect(cut).toMatchObject({ reason: 'offline' });
    expect(history.depth('P')).toEqual({ undo: 1, redo: 1 });
    server.down = null;
    await undo();
    expect([...server.boxes.values()].map((b) => b.text).sort()).toEqual(['1', '2']);
  });
});

describe('기록의 자리', () => {
  const touch = (project: string, n: number): void => history.record(project, 'move', [{ kind: 'move', view: VIEW, moves: [{ id: `b${n}`, on: 'bubble', from: { x: n, y: 0 }, to: { x: n + 1, y: 0 } }] }]);

  it('최근 것만 남긴다', async () => {
    for (let n = 0; n < CANVAS_HISTORY_MAX + 5; n += 1) touch('P', n);
    expect(history.depth('P').undo).toBe(CANVAS_HISTORY_MAX);
    const last = await history.step('P', 'undo', (op) => Promise.resolve({ done: op, gone: 0, rest: null }));
    expect(last?.done[0]).toMatchObject({ moves: [{ id: `b${CANVAS_HISTORY_MAX + 4}` }] });
  });

  it('프로젝트마다 따로다', async () => {
    touch('P', 1);
    touch('Q', 2);
    await step('undo', 'P');
    expect([history.depth('P').undo, history.depth('Q').undo]).toEqual([0, 1]);
    expect(await step('undo', 'P')).toBeNull();
  });

  it('새 조작을 하면 다시 실행할 것이 비워진다 — 다른 프로젝트의 것은 남는다', async () => {
    server.bubbles.set('b1', { x: 1, y: 0 });
    touch('P', 1);
    touch('Q', 1);
    await step('undo', 'P');
    await step('undo', 'Q');
    touch('P', 3);
    expect([history.depth('P').redo, history.depth('Q').redo]).toEqual([0, 1]);
  });

  it('옮긴 것이 없거나 프로젝트가 없으면 적지 않는다', () => {
    history.record('P', 'move', [{ kind: 'move', view: VIEW, moves: [] }]);
    touch('', 1);
    history.record(null, 'move', []);
    history.grouped('P', 'deleteSelection', () => {});
    expect(history.depth('P')).toEqual({ undo: 0, redo: 0 });
  });
});

describe('순서', () => {
  it('요청이 가는 중인 만들기를 기다렸다가 되돌린다', async () => {
    const box = server.addBox();
    let arrive = (_ops: readonly CanvasOp[]): void => {};
    history.record('P', 'createBox', new Promise<readonly CanvasOp[]>((resolve) => { arrive = resolve; }));
    const undone = undo();
    expect(server.boxes.size).toBe(1);
    arrive([{ kind: 'createBox', box }]);
    expect(await undone).toMatchObject({ kind: 'createBox', gone: 0 });
    expect(server.boxes.size).toBe(0);
  });

  it('서버가 거절하거나 실패한 일은 적히지 않는다', async () => {
    history.record('P', 'createBox', Promise.resolve([]));
    history.record('P', 'createBox', Promise.reject(new Error('refused')));
    expect(await undo()).toBeNull();
    expect(history.depth('P')).toEqual({ undo: 0, redo: 0 });
  });

  it('겹쳐 눌러도 하나씩 차례로 되돌린다', async () => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    drag([{ id: 'b1', to: { x: 1, y: 0 } }]);
    drag([{ id: 'b1', to: { x: 2, y: 0 } }]);
    drag([{ id: 'b1', to: { x: 3, y: 0 } }]);
    const results = await Promise.all([undo(), undo(), redo(), undo(), undo(), undo()]);
    expect(results.map((r) => r?.direction ?? null)).toEqual(['undo', 'undo', 'redo', 'undo', 'undo', null]);
    expect(server.bubbles.get('b1')).toEqual({ x: 0, y: 0 });
  });

  it('취소가 서버를 다녀오는 사이 새 조작을 하면 다시 실행할 것을 남기지 않는다', async () => {
    server.bubbles.set('b1', { x: 0, y: 0 });
    drag([{ id: 'b1', to: { x: 1, y: 0 } }]);
    await history.step('P', 'undo', async (op) => {
      const outcome = await performOp(op, server.world());
      drag([{ id: 'b1', to: { x: 9, y: 9 } }]);
      return outcome;
    });
    expect(history.depth('P')).toEqual({ undo: 1, redo: 0 });
  });
});
