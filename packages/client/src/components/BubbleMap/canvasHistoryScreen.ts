import type { Dispatch, SetStateAction } from 'react';
import type { Node, XYPosition } from '@xyflow/react';

import type { CanvasOp } from '../../stores/canvasHistoryOps.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { withFollowers } from './canvasMoveHistory.js';
import type { CanvasViewMemory } from './canvasViewMemory.js';

/** §5.4 #44 (I) — 서버가 받아 준 반대 조작을 화면에 놓는다. */

/** 휴지통을 오간 에이전트가 스냅샷으로 돌아오기를 기다리는 상한 — 안 기다리면 이어지는 엣지 복원이 끝점을 못 찾는다. */
const AGENT_ARRIVAL_MS = 2000;

interface Ref<T> { readonly current: T }

export interface CanvasScreen {
  /** 지금 보는 캔버스의 열쇠. */
  readonly viewKey: string | null;
  readonly viewMemory: Pick<CanvasViewMemory, 'patchPositions'>;
  readonly flowNodesRef: Ref<Node[]>;
  readonly positionsRef: Ref<Map<string, XYPosition>>;
  readonly satInfosRef: Ref<readonly { parentId: string; bubble: { id: string } }[]>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly cancelTidy: () => void;
  readonly onSatelliteDrag: (id: string, x: number, y: number) => void;
  readonly onSatelliteDragStop: (id: string, opts?: { keepDistance?: boolean }) => void;
  readonly wake: () => void;
  /** 자리가 바뀐 뒤 — 메모 상자 멤버십과 자리 저장. */
  readonly onMoved: () => void;
}

export function isAgentAlive(id: string): boolean {
  const node = useGraphStore.getState().nodeMap[id];
  return node !== undefined && node.trashed !== true;
}

function agentsArrived(ids: readonly string[], alive: boolean): Promise<void> {
  const settled = (): boolean => ids.every((id) => isAgentAlive(id) === alive);
  if (settled()) return Promise.resolve();
  return new Promise((resolve) => {
    const finish = (): void => { clearTimeout(timer); unsubscribe(); resolve(); };
    const unsubscribe = useGraphStore.subscribe(() => { if (settled()) finish(); });
    const timer = setTimeout(finish, AGENT_ARRIVAL_MS);
  });
}

function satelliteParents(screen: CanvasScreen): Map<string, string> {
  const parentOf = new Map<string, string>();
  for (const [parentId, satellites] of Object.entries(useGraphStore.getState().satellites)) for (const s of satellites) parentOf.set(s.id, parentId);
  for (const info of screen.satInfosRef.current) parentOf.set(info.bubble.id, info.parentId);
  return parentOf;
}

function moveBubbles(view: string, targets: ReadonlyMap<string, XYPosition>, screen: CanvasScreen): void {
  const parentOf = satelliteParents(screen);
  if (view !== screen.viewKey) {
    screen.viewMemory.patchPositions(view, (positions) => withFollowers(targets, parentOf, positions));
    return;
  }
  screen.cancelTidy();
  const next = withFollowers(targets, parentOf, new Map(screen.flowNodesRef.current.map((n) => [n.id, n.position])));
  for (const [id, at] of next) screen.positionsRef.current.set(id, at);
  screen.setFlowNodes((cur) => cur.map((n) => {
    const at = next.get(n.id);
    return at ? { ...n, position: at } : n;
  }));
  // 부모를 먼저 다 놓아야 위성의 궤도가 새 자리에서 잰 값이 된다(정리 도착과 같은 규약).
  for (const [id, at] of next) screen.onSatelliteDrag(id, at.x, at.y);
  for (const id of next.keys()) screen.onSatelliteDragStop(id, { keepDistance: true });
  screen.wake();
}

/** `screen` 은 살아 있는 참조다 — 요청이 다녀오는 사이 폴더·탭이 바뀔 수 있어, 답이 왔을 때의 화면에 놓는다. */
export async function showCanvasOp(op: CanvasOp, screen: Ref<CanvasScreen>): Promise<void> {
  const store = useGraphStore.getState();
  // 새 자리가 화면에 커밋된 다음 프레임이라야 멤버십·저장이 옛 좌표를 읽지 않는다.
  const settleNextFrame = (): void => { requestAnimationFrame(() => screen.current.onMoved()); };
  switch (op.kind) {
    case 'move': {
      const bubbles = op.moves.filter((m) => m.on === 'bubble');
      if (bubbles.length > 0) moveBubbles(op.view, new Map(bubbles.map((m) => [m.id, m.to])), screen.current);
      for (const m of op.moves) if (m.on === 'box') store.patchCommentBoxLocal(m.id, m.to);
      settleNextFrame();
      return;
    }
    case 'resizeBox': store.patchCommentBoxLocal(op.id, op.to); return;
    case 'createBox':
      useGraphStore.setState((s) => (s.commentBoxes.some((b) => b.id === op.box.id) ? s : { commentBoxes: [...s.commentBoxes, op.box] }));
      return;
    case 'deleteBox':
      useGraphStore.setState((s) => ({
        commentBoxes: s.commentBoxes.filter((b) => b.id !== op.box.id),
        selectedCommentBoxId: s.selectedCommentBoxId === op.box.id ? null : s.selectedCommentBoxId,
      }));
      return;
    case 'createEdge': return;
    case 'deleteEdge': if (store.selectedTaskEdgeId === op.edge.id) store.selectTaskEdge(null); return;
    case 'trashAgents':
    case 'restoreAgents': {
      const ids = op.agents.map((a) => a.id);
      if (op.kind === 'trashAgents' && store.selectedNodeId && ids.includes(store.selectedNodeId)) store.selectNode(null);
      await agentsArrived(ids, op.kind === 'restoreAgents');
      // 돌아온 버블이 그려진 뒤에야 어느 상자 안인지 셀 수 있다(스토어 → 노드 → 화면, 두 번 그린다).
      if (op.kind === 'restoreAgents') requestAnimationFrame(settleNextFrame);
    }
  }
}
