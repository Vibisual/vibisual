import type { CommentBox, TaskEdge } from '@vibisual/shared';

import type { RequestFailReason, RequestResult } from '../utils/apiRequest.js';

/**
 * §5.4 #44 — 되돌릴 수 있는 캔버스 조작과 그 반대 조작·서버 요청(순수). 화면·스토어를 모른다.
 * 만들기·지우기는 대상을 통째로 들고 있다 — 서버가 지운 것을 되살리는 창구가 없어 다시 만들어야 한다.
 */

export interface Point { readonly x: number; readonly y: number }
export interface Rect extends Point { readonly width: number; readonly height: number }

export interface MoveItem {
  readonly id: string;
  readonly on: 'bubble' | 'box';
  readonly from: Point;
  readonly to: Point;
}

export interface AgentRef { readonly id: string }

export type CanvasOp =
  /** `view` = 옮긴 캔버스(메인·폴더 안)의 열쇠 — 다른 화면을 보는 중이면 그 화면의 배치를 고친다. */
  | { readonly kind: 'move'; readonly view: string; readonly moves: readonly MoveItem[] }
  | { readonly kind: 'resizeBox'; readonly id: string; readonly from: Rect; readonly to: Rect }
  | { readonly kind: 'createBox'; readonly box: CommentBox }
  | { readonly kind: 'deleteBox'; readonly box: CommentBox }
  | { readonly kind: 'createEdge'; readonly edge: TaskEdge }
  | { readonly kind: 'deleteEdge'; readonly edge: TaskEdge }
  | { readonly kind: 'trashAgents'; readonly agents: readonly AgentRef[] }
  | { readonly kind: 'restoreAgents'; readonly agents: readonly AgentRef[] };

/** 그 조작을 없던 일로 만드는 조작. */
export function invertOp(op: CanvasOp): CanvasOp {
  switch (op.kind) {
    case 'move': return { ...op, moves: op.moves.map((m) => ({ ...m, from: m.to, to: m.from })) };
    case 'resizeBox': return { ...op, from: op.to, to: op.from };
    case 'createBox': return { kind: 'deleteBox', box: op.box };
    case 'deleteBox': return { kind: 'createBox', box: op.box };
    case 'createEdge': return { kind: 'deleteEdge', edge: op.edge };
    case 'deleteEdge': return { kind: 'createEdge', edge: op.edge };
    case 'trashAgents': return { kind: 'restoreAgents', agents: op.agents };
    case 'restoreAgents': return { kind: 'trashAgents', agents: op.agents };
  }
}

/** 여러 조작의 반대 — 나중에 한 것부터 되돌린다. */
export function invertOps(ops: readonly CanvasOp[]): CanvasOp[] {
  return [...ops].reverse().map(invertOp);
}

/** 다시 만들어 id 가 바뀐 상자·엣지를 옛 기록에서도 새 id 로 부른다. 상자와 엣지의 id 는 서버가 다른 머리글로 지어 섞이지 않는다. */
export function renameInOp(op: CanvasOp, from: string, to: string): CanvasOp {
  switch (op.kind) {
    case 'move': return op.moves.some((m) => m.id === from) ? { ...op, moves: op.moves.map((m) => (m.id === from ? { ...m, id: to } : m)) } : op;
    case 'resizeBox': return op.id === from ? { ...op, id: to } : op;
    case 'createBox':
    case 'deleteBox': return op.box.id === from ? { ...op, box: { ...op.box, id: to } } : op;
    case 'createEdge':
    case 'deleteEdge': return op.edge.id === from ? { ...op, edge: { ...op.edge, id: to } } : op;
    default: return op;
  }
}

/** 이 조작이 건드리는 대상 수(알림 문구용). */
export function opSize(op: CanvasOp): number {
  if (op.kind === 'move') return op.moves.length;
  return op.kind === 'trashAgents' || op.kind === 'restoreAgents' ? op.agents.length : 1;
}

/**
 * 조작을 부를 때 필요한 지금 상태. 상자·엣지가 아직 있는지는 묻지 않는다 — 방금 만든 것은 화면 사본에 없을 수 있어 서버의 404 로 가른다.
 * 버블·에이전트는 서버가 모르는 id 도 성공으로 답하므로 여기서 먼저 거른다.
 */
export interface CanvasWorld {
  readonly box: (id: string) => CommentBox | undefined;
  readonly edge: (id: string) => TaskEdge | undefined;
  /** 휴지통 밖에 있는 에이전트인가. */
  readonly agentAlive: (id: string) => boolean;
  /** 그 캔버스에 아직 있는 버블인가. */
  readonly bubbleAlive: (id: string, view: string) => boolean;
  readonly request: <T>(url: string, method: string, body?: unknown) => Promise<RequestResult<T>>;
}

export interface OpOutcome {
  /** 실제로 해낸 일 — 이것의 반대가 반대편 목록에 선다. */
  readonly done: CanvasOp | null;
  /** 대상이 없거나 잠겨 건너뛴 수. */
  readonly gone: number;
  /** 서버에 닿지 못해 남긴 일 — 기록에 그대로 둔다. */
  readonly rest: CanvasOp | null;
  readonly reason?: RequestFailReason;
  readonly renamed?: { readonly from: string; readonly to: string };
}

/** 다시 눌러도 달라지지 않는 거절 — 대상이 사라졌거나(404) 잠겼거나(409) 받을 수 없는 요청(400)이다. */
const FINAL_REASONS: ReadonlySet<RequestFailReason> = new Set<RequestFailReason>(['missing', 'conflict', 'invalid']);

const skipped = (op: CanvasOp): OpOutcome => ({ done: null, gone: opSize(op), rest: null });

function refused(op: CanvasOp, reason: RequestFailReason): OpOutcome {
  return FINAL_REASONS.has(reason) ? skipped(op) : { done: null, gone: 0, rest: op, reason };
}

/** 다시 만들 때 보내는 상자(id·시각은 서버가 새로 짓는다). */
export function boxPayload({ id: _id, createdAt: _created, updatedAt: _updated, ...fields }: CommentBox): Omit<CommentBox, 'id' | 'createdAt' | 'updatedAt'> {
  return fields;
}

/**
 * 다시 만들 때 보내는 엣지 — 사용자가 정한 것만. 결과·상태·묶음 자매는 서버가 새로 세운다.
 * `commandMode` 없는 옛 엣지는 읽던 대로(§5.3 #12) 풀어 보낸다 — 비워 보내면 서버가 새 엣지 기본값을 박아 동작이 달라진다.
 */
export function edgePayload(edge: TaskEdge): Record<string, unknown> {
  const {
    sourceAgentId, targetAgentId, command, forwardMode, templateId, kind, messageFormat, messageSchema, returnFormat,
    timeoutMs, retryCount, cacheEnabled, priority, delegationPolicy, critiqueTiming, critiqueAuthority, maxReworkCount, commandMode,
  } = edge;
  return {
    sourceAgentId, targetAgentId, command, forwardMode, templateId, kind, messageFormat, messageSchema, returnFormat,
    timeoutMs, retryCount, cacheEnabled, priority, delegationPolicy, critiqueTiming, critiqueAuthority, maxReworkCount,
    commandMode: commandMode ?? ((delegationPolicy ?? 'strict') === 'strict' ? 'tool-delegation' : 'shared'),
  };
}

async function performMove(op: Extract<CanvasOp, { kind: 'move' }>, world: CanvasWorld): Promise<OpOutcome> {
  const alive = op.moves.filter((m) => m.on === 'box' || world.bubbleAlive(m.id, op.view));
  let gone = op.moves.length - alive.length;
  const done: MoveItem[] = [];
  const rest: MoveItem[] = [];
  let reason: RequestFailReason | undefined;
  const settle = (items: readonly MoveItem[], result: RequestResult): void => {
    if (result.ok) { done.push(...items); return; }
    if (FINAL_REASONS.has(result.reason)) { gone += items.length; return; }
    rest.push(...items);
    reason = result.reason;
  };
  const bubbles = alive.filter((m) => m.on === 'bubble');
  if (bubbles.length > 0) {
    settle(bubbles, await world.request('/api/bubbles/positions', 'PATCH', { positions: bubbles.map((m) => ({ id: m.id, x: m.to.x, y: m.to.y })) }));
  }
  for (const m of alive.filter((x) => x.on === 'box')) {
    settle([m], await world.request(`/api/comment-boxes/${m.id}`, 'PATCH', { x: m.to.x, y: m.to.y }));
  }
  return {
    done: done.length > 0 ? { ...op, moves: done } : null,
    gone,
    rest: rest.length > 0 ? { ...op, moves: rest } : null,
    ...(reason ? { reason } : {}),
  };
}

async function performRestore(op: Extract<CanvasOp, { kind: 'restoreAgents' }>, world: CanvasWorld): Promise<OpOutcome> {
  const done: AgentRef[] = [];
  const rest: AgentRef[] = [];
  let gone = 0;
  let reason: RequestFailReason | undefined;
  for (const agent of op.agents) {
    const result = await world.request('/api/trash/restore', 'POST', { sessionId: agent.id });
    if (result.ok) done.push(agent);
    else if (FINAL_REASONS.has(result.reason)) gone += 1;
    else { rest.push(agent); reason = result.reason; }
  }
  return {
    done: done.length > 0 ? { ...op, agents: done } : null,
    gone,
    rest: rest.length > 0 ? { ...op, agents: rest } : null,
    ...(reason ? { reason } : {}),
  };
}

/** 조작 하나를 서버에 보낸다. 대상이 없으면 보내지 않고 건너뛴다. */
export async function performOp(op: CanvasOp, world: CanvasWorld): Promise<OpOutcome> {
  switch (op.kind) {
    case 'move': return performMove(op, world);
    case 'restoreAgents': return performRestore(op, world);
    case 'resizeBox': {
      const result = await world.request(`/api/comment-boxes/${op.id}`, 'PATCH', op.to);
      return result.ok ? { done: op, gone: 0, rest: null } : refused(op, result.reason);
    }
    case 'createBox': {
      const result = await world.request<{ data: CommentBox }>('/api/comment-boxes', 'POST', boxPayload(op.box));
      if (!result.ok) return refused(op, result.reason);
      const box = result.data.data;
      return { done: { kind: 'createBox', box }, gone: 0, rest: null, renamed: { from: op.box.id, to: box.id } };
    }
    case 'deleteBox': {
      // 만든 뒤 고친 글·색까지 돌아오게 지우기 직전의 원본을 적는다.
      const box = world.box(op.box.id) ?? op.box;
      const result = await world.request(`/api/comment-boxes/${box.id}`, 'DELETE');
      return result.ok ? { done: { kind: 'deleteBox', box }, gone: 0, rest: null } : refused(op, result.reason);
    }
    case 'createEdge': {
      // 서버는 끝점이 살아 있는지 보지 않는다 — 한쪽이 없으면 허공에 뜬 엣지가 된다.
      if (!world.agentAlive(op.edge.sourceAgentId) || !world.agentAlive(op.edge.targetAgentId)) return skipped(op);
      const result = await world.request<{ data: TaskEdge }>('/api/task-edges', 'POST', edgePayload(op.edge));
      if (!result.ok) return refused(op, result.reason);
      const edge = result.data.data;
      return { done: { kind: 'createEdge', edge }, gone: 0, rest: null, renamed: { from: op.edge.id, to: edge.id } };
    }
    case 'deleteEdge': {
      const edge = world.edge(op.edge.id) ?? op.edge;
      const result = await world.request(`/api/task-edges/${edge.id}`, 'DELETE');
      return result.ok ? { done: { kind: 'deleteEdge', edge }, gone: 0, rest: null } : refused(op, result.reason);
    }
    case 'trashAgents': {
      // 이 창구는 커스텀 에이전트가 아닌 버블이면 되살릴 수 없게 지운다 — 살아 있는 에이전트만 보낸다.
      const alive = op.agents.filter((a) => world.agentAlive(a.id));
      if (alive.length === 0) return skipped(op);
      const result = await world.request<{ deleted?: string[] }>('/api/bubbles/delete', 'POST', { ids: alive.map((a) => a.id) });
      if (!result.ok) {
        const failed = refused({ ...op, agents: alive }, result.reason);
        return { ...failed, gone: failed.gone + op.agents.length - alive.length };
      }
      const deleted = new Set(result.data.deleted ?? alive.map((a) => a.id));
      const done = alive.filter((a) => deleted.has(a.id));
      return { done: done.length > 0 ? { ...op, agents: done } : null, gone: op.agents.length - done.length, rest: null };
    }
  }
}
