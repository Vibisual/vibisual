import type { CommentBox, TaskEdge } from '@vibisual/shared';

import { requestFailReason, type RequestResult } from '../utils/apiRequest.js';
import type { CanvasWorld, Point } from './canvasHistoryOps.js';

/**
 * 시험용 서버 — 실행 취소가 부르는 창구만 실제 서버와 같은 답으로 흉내 낸다.
 * 만들 때마다 새 id 를 주고, 없는 상자·엣지는 404, 모르는 버블 자리는 조용히 성공이다.
 */
export class FakeCanvasServer {
  readonly bubbles = new Map<string, Point>();
  readonly boxes = new Map<string, CommentBox>();
  readonly edges = new Map<string, TaskEdge>();
  /** 에이전트 id → 휴지통 안인가. */
  readonly agents = new Map<string, boolean>();
  readonly pinned = new Set<string>();
  readonly log: string[] = [];
  /** 켜면 모든 요청이 이 코드로 거절된다(0 = 닿지 못함). */
  down: number | null = null;
  private serial = 0;

  addBox(fields: Partial<CommentBox> = {}): CommentBox {
    const box: CommentBox = {
      id: `comment-${(this.serial += 1)}`, projectName: 'P', x: 0, y: 0, width: 200, height: 100,
      text: '', color: '#f59e0b', childNodeIds: [], createdAt: this.serial, updatedAt: this.serial, ...fields,
    };
    this.boxes.set(box.id, box);
    return box;
  }

  addEdge(fields: Partial<TaskEdge> = {}): TaskEdge {
    const edge: TaskEdge = {
      id: `tedge-${(this.serial += 1)}`, sourceAgentId: 'a1', targetAgentId: 'a2', command: '검토', status: 'idle',
      forwardMode: 'manual', templateId: null, createdAt: this.serial, ...fields,
    };
    this.edges.set(edge.id, edge);
    return edge;
  }

  /** 화면이 읽는 상태를 서버와 늘 같은 것으로 둔 세계. */
  world(): CanvasWorld {
    return {
      box: (id) => this.boxes.get(id),
      edge: (id) => this.edges.get(id),
      agentAlive: (id) => this.agents.get(id) === false,
      bubbleAlive: (id) => this.bubbles.has(id),
      request: <T>(url: string, method: string, body?: unknown) => Promise.resolve(this.answer(url, method, body) as RequestResult<T>),
    };
  }

  /** `requestJson` 이 부르는 `fetch` 자리. */
  readonly fetch = (url: string, init?: { method?: string; body?: string }): Promise<Response> => {
    const result = this.answer(url, init?.method ?? 'GET', init?.body === undefined ? undefined : JSON.parse(init.body));
    if (!result.ok && result.status === 0) return Promise.reject(new TypeError('fetch failed'));
    return Promise.resolve(result.ok
      ? new Response(JSON.stringify(result.data), { status: 200 })
      : new Response(JSON.stringify({ error: 'refused' }), { status: result.status }));
  };

  private answer(url: string, method: string, body: unknown): RequestResult {
    this.log.push(`${method} ${url}`);
    const refuse = (status: number): RequestResult => ({ ok: false, status, reason: requestFailReason(status) });
    const ok = (data: unknown = {}): RequestResult => ({ ok: true, data: { ok: true, ...(data as object) } });
    if (this.down !== null) return refuse(this.down);
    const [, , place, id = ''] = url.split('/');
    if (url === '/api/bubbles/positions') {
      for (const p of (body as { positions: (Point & { id: string })[] }).positions) if (this.bubbles.has(p.id)) this.bubbles.set(p.id, { x: p.x, y: p.y });
      return ok();
    }
    if (url === '/api/trash/restore') {
      const { sessionId } = body as { sessionId: string };
      if (this.agents.get(sessionId) !== true) return refuse(404);
      this.agents.set(sessionId, false);
      return ok();
    }
    if (url === '/api/bubbles/delete') {
      const ids = (body as { ids: string[] }).ids;
      const deleted = ids.filter((x) => !this.pinned.has(x));
      for (const x of deleted) if (this.agents.has(x)) this.agents.set(x, true);
      return ok({ deleted, blocked: ids.filter((x) => this.pinned.has(x)) });
    }
    if (place === 'bubble' && method === 'DELETE') {
      if (this.pinned.has(id)) return refuse(409);
      const custom = this.agents.has(id);
      if (custom) this.agents.set(id, true);
      return ok(custom ? { trashed: true } : {});
    }
    if (place === 'comment-boxes') {
      if (method === 'POST') return ok({ data: this.addBox(body as Partial<CommentBox>) });
      const box = this.boxes.get(id);
      if (!box) return refuse(404);
      if (method === 'DELETE') { this.boxes.delete(id); return ok(); }
      this.boxes.set(id, { ...box, ...(body as Partial<CommentBox>) });
      return ok({ data: this.boxes.get(id) });
    }
    if (place === 'task-edges') {
      if (method === 'POST') return ok({ data: this.addEdge(body as Partial<TaskEdge>) });
      if (!this.edges.has(id)) return refuse(404);
      if (method === 'DELETE') this.edges.delete(id);
      return ok();
    }
    return refuse(404);
  }
}
