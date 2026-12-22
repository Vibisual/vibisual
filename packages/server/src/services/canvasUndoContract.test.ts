import { describe, expect, it } from 'vitest';
import type { CommentBox, TaskEdge } from '@vibisual/shared';

import { ProjectGraph } from './projectGraph.js';

/**
 * §5.4 #44 — 캔버스 실행 취소는 이 그래프에 반대 요청을 보낸다. 클라이언트가 기대는 약속을 여기서 못 박는다:
 * 휴지통을 다녀온 에이전트는 그대로고, 다시 만든 상자·엣지는 새 id 에 같은 모습이며, 없는 것은 없다고 답한다.
 */
describe('실행 취소가 기대는 서버의 약속', () => {
  const looks = ({ id: _id, createdAt: _made, updatedAt: _edited, ...rest }: CommentBox): unknown => rest;

  it('휴지통에서 돌아온 에이전트는 id·이름·자리·엣지가 그대로다', () => {
    const graph = new ProjectGraph();
    const [a, b] = [graph.createCustomAgent('하나', { x: 10, y: 20 }), graph.createCustomAgent('둘', { x: 300, y: 20 })];
    const edge = graph.createTaskEdge(a.id, b.id, '검토', 'auto', null, { commandMode: 'shared' });
    expect(graph.trashCustomAgentByBubbleId(a.id)).toBe(true);
    expect(graph.restoreTrashedAgent(a.id)).toBe(true);
    expect(a).toMatchObject({ label: '하나', position: { x: 10, y: 20 } });
    expect(graph.getTaskEdge(edge.id)).toMatchObject({ sourceAgentId: a.id, targetAgentId: b.id, command: '검토' });
    // 이미 나와 있으면 되살릴 것이 없다(404 경로).
    expect(graph.restoreTrashedAgent(a.id)).toBe(false);
  });

  it('지운 메모 상자를 다시 만들면 id 만 새로 나고 모습은 같다', () => {
    const graph = new ProjectGraph();
    const box = graph.createCommentBox({
      projectName: 'P', x: 1, y: 2, width: 300, height: 200, text: '로그인', color: '#22c55e', textColor: '#ffffff', fontSize: 20, opacity: 0.3, childNodeIds: ['agent-1'],
    });
    expect(graph.deleteCommentBox(box.id)).toBe(true);
    expect(graph.deleteCommentBox(box.id)).toBe(false);
    expect(graph.updateCommentBox(box.id, { x: 5 })).toBeNull();
    const again = graph.createCommentBox(box);
    expect(again.id).not.toBe(box.id);
    expect(looks(again)).toEqual(looks(box));
  });

  it('지운 태스크 엣지를 다시 만들면 새 id 에 설정만 같고 실행 결과는 비어 있다', () => {
    const graph = new ProjectGraph();
    const options = { kind: 'critique', critiqueAuthority: 'comment-only', maxReworkCount: 2, retryCount: 1, priority: 'high', commandMode: 'shared' } as const;
    const edge: TaskEdge = graph.createTaskEdge('a', 'b', '검토', 'auto', null, options);
    edge.lastResult = '끝';
    expect(graph.deleteTaskEdge(edge.id)).toBe(true);
    expect(graph.deleteTaskEdge(edge.id)).toBe(false);
    const again = graph.createTaskEdge('a', 'b', '검토', 'auto', null, options);
    expect(again.id).not.toBe(edge.id);
    expect(again).toMatchObject({ ...options, status: 'idle' });
    expect(again.lastResult).toBeUndefined();
  });

  it('없는 버블의 자리는 조용히 흘리고 함께 온 나머지는 옮긴다', () => {
    const graph = new ProjectGraph();
    const agent = graph.createCustomAgent('하나', { x: 0, y: 0 });
    graph.updateBubblePositionsBatch([{ id: 'agent-ghost', x: 9, y: 9 }, { id: agent.id, x: 50, y: 60 }]);
    expect(agent.position).toEqual({ x: 50, y: 60 });
  });
});
