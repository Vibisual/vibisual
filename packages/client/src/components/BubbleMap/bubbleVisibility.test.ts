import { describe, expect, it } from 'vitest';
import type { Edge, Node } from '@xyflow/react';
import type { BubbleData, BubbleType } from '@vibisual/shared';
import { applyBubbleVisibilityToEdges, applyBubbleVisibilityToNodes, canvasHiddenBubbleIds, hiddenActivityBubbleIds } from './bubbleVisibility.js';

function node(id: string, bubbleType: BubbleType, extra: Partial<Node> = {}): Node {
  return { id, type: 'bubble', position: { x: 12, y: 34 }, data: { bubbleType }, ...extra };
}
function agent(id: string, bubblesHidden = false): Pick<BubbleData, 'id' | 'bubbleType' | 'bubblesHidden'> {
  return { id, bubbleType: 'agent', bubblesHidden };
}
function edge(source: string, target: string, extra: Partial<Edge> = {}): Edge {
  return { id: `${source}-${target}`, source, target, type: 'curved', ...extra };
}

describe('activity bubble visibility', () => {
  it('defaults to hiding all activity bubbles, including shared and disconnected bubbles', () => {
    const nodes = [node('a', 'agent'), node('folder', 'internal_folder'), node('external', 'external_folder'),
      node('sat-file', 'file'), node('bundle', 'bundle'), node('sat-dedicated', 'bundle'), node('domain', 'domain'),
      node('orphan', 'file'), node('root', 'root'), node('back', 'back'), node('worktree', 'worktree'),
      node('app', 'video', { type: 'appNode' }),
      node('manual', 'iframe', { data: { bubbleType: 'iframe', customCreated: true } })];
    const edges = [edge('a', 'folder'), edge('folder', 'b'), edge('folder', 'sat-file', { id: 'sat-edge-file' })];
    const agents = [agent('a'), agent('b')];
    expect([...canvasHiddenBubbleIds(nodes, edges, agents)].sort()).toEqual(
      ['bundle', 'domain', 'external', 'folder', 'orphan', 'sat-dedicated', 'sat-file', 'worktree'],
    );
    expect(agents.every((a) => a.bubblesHidden === false)).toBe(true);
  });

  it('applies per-agent hiding only when the canvas switch is on and preserves it across toggles', () => {
    const nodes = [node('private', 'file'), node('shared', 'internal_folder'), node('orphan', 'file')];
    const edges = [edge('a', 'private'), edge('a', 'shared'), edge('shared', 'b')];
    const agents = [agent('a', true), agent('b')];
    expect([...canvasHiddenBubbleIds(nodes, edges, agents, {}, true)]).toEqual(['private']);
    expect([...canvasHiddenBubbleIds(nodes, edges, agents, {}, false)].sort()).toEqual(['orphan', 'private', 'shared']);
    expect([...canvasHiddenBubbleIds(nodes, edges, agents, {}, true)]).toEqual(['private']);
    expect(agents).toEqual([agent('a', true), agent('b')]);
  });

  it('keeps global hiding in force after an agent shows its bubbles, then restores source flags and connections', () => {
    const nodes = [node('a', 'agent'), node('folder', 'internal_folder', { selected: true }),
      node('sat-file', 'file'), node('already-hidden', 'file', { hidden: true }), node('root', 'root')];
    const edges = [edge('a', 'folder', { selected: true }),
      edge('folder', 'sat-file', { id: 'sat-edge-file' }), edge('a', 'root', { type: 'taskEdge' })];
    const hidden = canvasHiddenBubbleIds(nodes, edges, [agent('a')]);
    const shownNodes = applyBubbleVisibilityToNodes(nodes, hidden);
    const shownEdges = applyBubbleVisibilityToEdges(edges, hidden);
    expect(shownNodes.find((n) => n.id === 'folder')).toMatchObject({ hidden: true, selected: false });
    expect(shownEdges.slice(0, 2).every((e) => e.hidden)).toBe(true);
    expect(shownEdges[2]).toBe(edges[2]);
    const visible = canvasHiddenBubbleIds(nodes, edges, [agent('a')], {}, true);
    expect(applyBubbleVisibilityToNodes(nodes, visible)).toBe(nodes);
    expect(applyBubbleVisibilityToEdges(edges, visible)).toBe(edges);
    expect(nodes[1]).toMatchObject({ selected: true });
    expect(nodes[1]?.hidden).toBeUndefined();
    expect(nodes[3]?.hidden).toBe(true);
    expect(edges[0]).toMatchObject({ source: 'a', target: 'folder', selected: true });
  });

  // §5.1 #2-1 (B) — 묶음 버블(화면 전용)과 그 구성은 한 무리로 숨는다. 원 둘레의 묶음에는 활동선이 닿지 않는다
  //   (에이전트 선은 중심 파일로 옮겨 간다) — 구성에서 거슬러 이어 빈 묶음이 홀로 남지 않게.
  it('hides a bundle bubble together with its members, whether it sits on a folder or on the ring', () => {
    const satNodes = [node('folder', 'internal_folder'), node('sat-bundle-hub', 'bundle'), node('sat-hub', 'file'), node('sat-moon', 'file')];
    const satEdges = [edge('a', 'folder'), edge('folder', 'sat-bundle-hub', { id: 'sat-edge-bundle-hub' }),
      edge('sat-hub', 'sat-bundle-hub', { id: 'sat-edge-hub' }), edge('sat-bundle-hub', 'sat-moon', { id: 'sat-edge-moon' })];
    expect([...hiddenActivityBubbleIds(satNodes, satEdges, [agent('a', true)])].sort())
      .toEqual(['folder', 'sat-bundle-hub', 'sat-hub', 'sat-moon']);
    const ringNodes = [node('bundle-hub', 'bundle'), node('sat-hub', 'file'), node('sat-moon', 'file')];
    const ringEdges = [edge('a', 'sat-hub'), edge('bundle-hub', 'sat-hub', { id: 'sat-edge-hub' }),
      edge('bundle-hub', 'sat-moon', { id: 'sat-edge-moon' })];
    expect([...hiddenActivityBubbleIds(ringNodes, ringEdges, [agent('a', true)])].sort())
      .toEqual(['bundle-hub', 'sat-hub', 'sat-moon']);
  });

  it('hides read/write activity and descendant satellites but retains navigation and user-created nodes', () => {
    const nodes = [node('a', 'agent'), node('folder', 'internal_folder'), node('domain', 'domain'),
      node('sat-file', 'file'), node('root', 'root'), node('back', 'back'), node('worktree', 'worktree'),
      node('other', 'agent'), node('pipeline', 'pipeline'), node('app', 'video', { type: 'appNode' }),
      node('manual', 'iframe', { data: { bubbleType: 'iframe', customCreated: true } })];
    const edges = nodes.slice(1).filter((n) => n.id !== 'sat-file').map((n) => edge(n.id, 'a'));
    edges.push(edge('folder', 'sat-file', { id: 'sat-edge-file' }));
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('other')])].sort())
      .toEqual(['domain', 'folder', 'sat-file', 'worktree']);
  });

  // §5.7 #26 — 워크트리 버블은 폴더와 같은 규칙으로 숨고 보인다.
  it('treats a worktree bubble exactly like a folder in the canvas switch and per-agent hiding', () => {
    const nodes = [node('folder', 'internal_folder'), node('tree', 'worktree'), node('idle-folder', 'internal_folder'), node('idle-tree', 'worktree')];
    const edges = [edge('a', 'folder'), edge('a', 'tree')];
    const hiddenIds = (on: boolean, links: Edge[], ...agents: ReturnType<typeof agent>[]): string[] =>
      [...canvasHiddenBubbleIds(nodes, links, agents, {}, on)].sort();
    expect(hiddenIds(false, edges, agent('a'))).toEqual(['folder', 'idle-folder', 'idle-tree', 'tree']);
    expect(hiddenIds(true, edges, agent('a'))).toEqual([]);
    expect(hiddenIds(true, edges, agent('a', true))).toEqual(['folder', 'tree']);
    const shared = [...edges, edge('folder', 'b'), edge('tree', 'b')];
    expect(hiddenIds(true, shared, agent('a', true), agent('b'))).toEqual([]);
  });

  it('keeps shared activity visible while any owner shows bubbles, then hides it when all owners hide', () => {
    const nodes = [node('folder', 'external_folder'), node('sat-file', 'file')];
    const edges = [edge('a', 'folder'), edge('folder', 'b'), edge('folder', 'sat-file', { id: 'sat-edge-file' })];
    expect(hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b')]).size).toBe(0);
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b', true)])])
      .toEqual(['folder', 'sat-file']);
  });

  // §5.4 #36 (H) ①-1 — 연결은 버블마다 판정한다. 공유 폴더를 다른 에이전트가 보여 줘도 숨긴 에이전트만 만진 위성은 숨는다.
  it('hides a satellite only the hidden agent touched even while another agent keeps the shared folder', () => {
    const nodes = [node('folder', 'internal_folder'), node('domain', 'domain'),
      node('sat-mine', 'file', { data: { bubbleType: 'file', activeAgentIds: ['a'] } }),
      node('sat-both', 'file', { data: { bubbleType: 'file', activeAgentIds: ['a', 'b'] } }),
      node('sat-plain', 'file')];
    const edges = [edge('a', 'folder'), edge('folder', 'b'), edge('a', 'domain'),
      edge('folder', 'sat-mine', { id: 'sat-edge-mine' }), edge('folder', 'sat-both', { id: 'sat-edge-both' }),
      edge('folder', 'sat-plain', { id: 'sat-edge-plain' })];
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b')])].sort())
      .toEqual(['domain', 'sat-mine']);
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b', true)])].sort())
      .toEqual(['domain', 'folder', 'sat-both', 'sat-mine', 'sat-plain']);
  });

  it('counts owner records of agents that are no longer active while their line reaches the parent', () => {
    const done = { id: 'done', bubbleType: 'file' as const, ownerAgentIds: ['a'] };
    const shared = { id: 'shared', bubbleType: 'file' as const, ownerAgentIds: ['a', 'b'] };
    const nodes = [node('folder', 'internal_folder'),
      node('sat-done', 'file', { data: { ...done } }), node('sat-shared', 'file', { data: { ...shared } })];
    const edges = [edge('a', 'folder'), edge('folder', 'b'),
      edge('folder', 'sat-done', { id: 'sat-edge-done' }), edge('folder', 'sat-shared', { id: 'sat-edge-shared' })];
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b')], { folder: [done, shared] })])
      .toEqual(['sat-done']);
  });

  it('ignores owner records of agents whose line no longer reaches the bubble', () => {
    const old = { id: 'old', bubbleType: 'file' as const, ownerAgentIds: ['a', 'x'] };
    const nodes = [node('folder', 'internal_folder', { data: { bubbleType: 'internal_folder', ownerAgentIds: ['a', 'x'] } }),
      node('sat-old', 'file', { data: { ...old } })];
    const edges = [edge('a', 'folder'), edge('folder', 'sat-old', { id: 'sat-edge-old' })];
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('x')], { folder: [old] })].sort())
      .toEqual(['folder', 'sat-old']);
  });

  it('uses all raw satellite owners even after the layout retained only one satellite edge', () => {
    const nodes = [node('sat-file', 'file')];
    const edges = [edge('a', 'sat-file', { id: 'sat-edge-file' })];
    const satellite = { id: 'file', bubbleType: 'file' as const };
    const satellites = { a: [satellite], b: [satellite] };
    expect(hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b')], satellites).size).toBe(0);
    expect([...hiddenActivityBubbleIds(nodes, edges, [agent('a', true), agent('b', true)], satellites)])
      .toEqual(['sat-file']);
  });

  it('inherits both parent fields, including cycles, without making a shared child reveal its parent', () => {
    const nodes = [node('folder', 'internal_folder'),
      node('child', 'file', { parentId: 'folder' }),
      node('grandchild', 'file', { data: { bubbleType: 'file', parentId: 'child' } }),
      node('shared', 'file', { parentId: 'folder', data: { bubbleType: 'file', activeAgentIds: ['b'] } }),
      node('cycle1', 'file', { parentId: 'cycle2', data: { bubbleType: 'file', parentId: 'grandchild' } }),
      node('cycle2', 'file', { parentId: 'cycle1' })];
    expect([...hiddenActivityBubbleIds(nodes, [edge('a', 'folder')], [agent('a', true), agent('b')])])
      .toEqual(['folder', 'child', 'grandchild', 'cycle1', 'cycle2']);
  });

  it('does not use task, reference, or play owner edges as activity ownership', () => {
    const nodes = [node('file', 'file'), node('unowned', 'file')];
    for (const extra of [{ type: 'taskEdge' }, { type: 'refLink' }, { id: 'play-owner-preview' }]) {
      expect(hiddenActivityBubbleIds(nodes, [edge('a', 'file', extra)], [agent('a', true)]).size).toBe(0);
    }
  });

  it('stops ownership at navigation and other agents even if they have satellite descendants', () => {
    const nodes = [node('root', 'root'), node('b', 'agent'), node('child', 'file', { parentId: 'root' }),
      node('other-child', 'file', { parentId: 'b' })];
    expect(hiddenActivityBubbleIds(nodes, [edge('a', 'root'), edge('a', 'b')], [agent('a', true), agent('b')]).size)
      .toBe(0);
  });
});

describe('render-only projection', () => {
  it('preserves source graph and coordinates, restores original flags, and hides all incident edge kinds', () => {
    const nodes = [node('file', 'file', { hidden: false }), node('a', 'agent'), node('already-hidden', 'file', { hidden: true })];
    const edges = [edge('a', 'file'), edge('file', 'a', { type: 'taskEdge' }), edge('a', 'already-hidden', { hidden: true })];
    const snapshot = JSON.stringify({ nodes, edges });
    const hidden = new Set(['file']);
    const shownNodes = applyBubbleVisibilityToNodes(nodes, hidden);
    const shownEdges = applyBubbleVisibilityToEdges(edges, hidden);
    expect(shownNodes[0]?.hidden).toBe(true);
    expect(shownNodes[0]?.position).toBe(nodes[0]?.position);
    expect(shownNodes[1]).toBe(nodes[1]);
    expect(shownEdges.every((e) => e.hidden)).toBe(true);
    expect(JSON.stringify({ nodes, edges })).toBe(snapshot);
    expect(applyBubbleVisibilityToNodes(nodes, new Set())).toBe(nodes);
    expect(applyBubbleVisibilityToEdges(edges, new Set())).toBe(edges);
    expect(nodes[0]?.hidden).toBe(false);
    expect(nodes[2]?.hidden).toBe(true);
  });

  it('reuses arrays when the hidden IDs do not affect them or already-hidden elements need no change', () => {
    const nodes = [node('file', 'file', { hidden: true })];
    const edges = [edge('a', 'file', { hidden: true })];
    for (const hidden of [new Set(['missing']), new Set(['file'])]) {
      expect(applyBubbleVisibilityToNodes(nodes, hidden)).toBe(nodes);
      expect(applyBubbleVisibilityToEdges(edges, hidden)).toBe(edges);
    }
  });

  it('removes hidden nodes and edges from native selection immediately, without changing source selections', () => {
    const nodes = [node('file', 'file', { selected: true }), node('a', 'agent', { selected: true })];
    const edges = [edge('a', 'file', { hidden: true, selected: true })];
    const hidden = new Set(['file']);
    expect(applyBubbleVisibilityToNodes(nodes, hidden).map((n) => n.selected)).toEqual([false, true]);
    expect(applyBubbleVisibilityToEdges(edges, hidden)[0]?.selected).toBe(false);
    expect(nodes[0]?.selected).toBe(true);
    expect(edges[0]?.selected).toBe(true);
  });
});
