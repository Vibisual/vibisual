/** 스크립트 선반 버블과 그 안의 항목 · 실행 기록(§5.20). */
import type { ShelfBubble, ShelfItem, ShelfItemKind, ShelfItemRun, ShelfRunStatus, ShelfImportDraftItem } from '@vibisual/shared';
import {
  SHELF_TITLE_MAX,
  SHELF_LABEL_MAX,
  SHELF_COMMAND_MAX,
  SHELF_PROMPT_MAX,
  SHELF_MAX_ITEMS,
  SHELF_BUBBLES_MAX_PER_PROJECT,
  SHELF_RUN_OUTPUT_MAX_CHARS,
  normalizeShelfIcon,
  normalizeShelfColor,
} from '@vibisual/shared';
import { sanitizeShelfBubbleOnLoad } from '../graphLoadSanitize.js';
import { idTail } from './graphShared.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ShelfBubblesHost = Pick<ProjectGraph, 'bumpMutationVersion'>;

export class ShelfBubbles {
  constructor(private readonly graph: ShelfBubblesHost) {}

  /** §5.20 — 스크립트 선반(자주 쓰는 명령·프롬프트 한 장). */
  shelfBubbles = new Map<string, ShelfBubble>();
  /** 선반·항목 id 발급 카운터. 같은 밀리초에 여러 줄을 만들어도 id 가 겹치지 않게 한다. */
  private shelfIdCounter = 0;

  // ─── §5.20 스크립트 선반 (Shelf) ───

  /** §5.20 — 초기 항목은 있어도 없어도 된다(가져오기가 이 문으로 들어온다). */
  createShelfBubble(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    items?: ShelfImportDraftItem[];
  }): ShelfBubble {
    this.shelfIdCounter += 1;
    const id = `shelf-${Date.now().toString(36)}-${this.shelfIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const bubble: ShelfBubble = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, SHELF_TITLE_MAX),
      items: (input.items ?? []).slice(0, SHELF_MAX_ITEMS).map((it) => this.newShelfItem(it)),
      createdAt: now,
      updatedAt: now,
    };
    this.shelfBubbles.set(id, bubble);
    this.pruneShelfBubbles(bubble.projectName);
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄을 만든다. id 는 여기서만 발급하고 아이콘·색은 고정 목록 안으로 강제한다. */
  private newShelfItem(draft: ShelfImportDraftItem): ShelfItem {
    this.shelfIdCounter += 1;
    const now = Date.now();
    const kind: ShelfItemKind = draft.kind === 'prompt' ? 'prompt' : 'command';
    const command = (draft.command ?? '').slice(0, SHELF_COMMAND_MAX);
    const prompt = (draft.prompt ?? '').slice(0, SHELF_PROMPT_MAX);
    return {
      id: `sitem-${Date.now().toString(36)}-${this.shelfIdCounter.toString(36)}-${idTail()}`,
      label: (draft.label || '').slice(0, SHELF_LABEL_MAX) || (kind === 'command' ? 'command' : 'prompt'),
      kind,
      ...(kind === 'command' ? { command } : { prompt }),
      icon: normalizeShelfIcon(draft.icon, kind),
      color: normalizeShelfColor(draft.color),
      createdAt: now,
      updatedAt: now,
    };
  }

  /** 프로젝트당 개수 캡 — 오래된 것부터 버리되 고정된 선반은 남긴다(§9 키 개수 캡). */
  private pruneShelfBubbles(projectName: string): void {
    const mine = [...this.shelfBubbles.values()].filter((b) => b.projectName === projectName);
    if (mine.length <= SHELF_BUBBLES_MAX_PER_PROJECT) return;
    const old = [...mine].sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - SHELF_BUBBLES_MAX_PER_PROJECT;
    for (const b of old) {
      if (over <= 0) break;
      if (b.preservePinned === true) continue;
      this.shelfBubbles.delete(b.id);
      over -= 1;
    }
  }

  /** 선반 부분 갱신 — 좌표·크기·제목·핀이 이 문 하나로 들어온다(항목은 별도 문). */
  updateShelfBubble(
    id: string,
    updates: Partial<Pick<ShelfBubble, 'x' | 'y' | 'width' | 'height' | 'title' | 'preservePinned'>>,
  ): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    if (typeof updates.x === 'number') bubble.x = updates.x;
    if (typeof updates.y === 'number') bubble.y = updates.y;
    if (typeof updates.width === 'number') bubble.width = updates.width;
    if (typeof updates.height === 'number') bubble.height = updates.height;
    if (typeof updates.title === 'string') bubble.title = updates.title.slice(0, SHELF_TITLE_MAX);
    if (typeof updates.preservePinned === 'boolean') bubble.preservePinned = updates.preservePinned;
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄 추가. 상한을 넘으면 `null`(호출부가 409 로 돌려준다). */
  addShelfItem(id: string, draft: ShelfImportDraftItem): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    if (bubble.items.length >= SHELF_MAX_ITEMS) return null;
    bubble.items.push(this.newShelfItem(draft));
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** `lastRun` 은 이 문으로 지우지 않는다(이름만 고쳐도 "한 번도 안 눌렀다"가 된다). 종류를 바꿀 때만 비운다 — 셸·프롬프트 결과는 뜻이 다르다. */
  updateShelfItem(
    id: string,
    itemId: string,
    updates: Partial<Pick<ShelfItem, 'label' | 'kind' | 'command' | 'cwd' | 'prompt' | 'targetAgentId' | 'icon' | 'color'>>,
  ): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;

    if (typeof updates.label === 'string') item.label = updates.label.slice(0, SHELF_LABEL_MAX);
    if (updates.kind === 'command' || updates.kind === 'prompt') {
      if (updates.kind !== item.kind) {
        item.kind = updates.kind;
        delete item.lastRun;
      }
    }
    if (typeof updates.command === 'string') item.command = updates.command.slice(0, SHELF_COMMAND_MAX);
    if (typeof updates.prompt === 'string') item.prompt = updates.prompt.slice(0, SHELF_PROMPT_MAX);
    if (typeof updates.cwd === 'string') {
      const cwd = updates.cwd.trim();
      if (cwd) item.cwd = cwd;
      else delete item.cwd;
    }
    if (typeof updates.targetAgentId === 'string') {
      const target = updates.targetAgentId.trim();
      if (target) item.targetAgentId = target;
      else delete item.targetAgentId;
    }
    if (updates.icon !== undefined) item.icon = normalizeShelfIcon(updates.icon, item.kind);
    if (updates.color !== undefined) item.color = normalizeShelfColor(updates.color);
    item.updatedAt = Date.now();
    bubble.updatedAt = item.updatedAt;
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 항목 한 줄 삭제. */
  removeShelfItem(id: string, itemId: string): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const next = bubble.items.filter((i) => i.id !== itemId);
    if (next.length === bubble.items.length) return null;
    bubble.items = next;
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /** 항목 순서 바꾸기 — 목록에 있는 id 만, 빠진 것은 뒤에 그대로 남긴다. */
  reorderShelfItems(id: string, order: string[]): ShelfBubble | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const byId = new Map(bubble.items.map((i) => [i.id, i]));
    const out: ShelfItem[] = [];
    for (const itemId of order) {
      const hit = byId.get(itemId);
      if (!hit) continue;
      byId.delete(itemId);
      out.push(hit);
    }
    bubble.items = [...out, ...byId.values()];
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return bubble;
  }

  /**
   * §5.20 — 초안은 `normalizeShelfImport` 를 거친 것만. `replace=true` 면 교체, 아니면 덧붙이기.
   * 상한을 넘는 분은 버리고 들어간 수를 돌려준다(화면이 "20개 중 12개"를 말할 수 있게).
   */
  importShelfItems(id: string, drafts: ShelfImportDraftItem[], replace: boolean): { bubble: ShelfBubble; added: number; dropped: number } | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const base = replace ? [] : bubble.items;
    const room = Math.max(0, SHELF_MAX_ITEMS - base.length);
    const taken = drafts.slice(0, room);
    bubble.items = [...base, ...taken.map((d) => this.newShelfItem(d))];
    bubble.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return { bubble, added: taken.length, dropped: drafts.length - taken.length };
  }

  /** 실행 시작 — 그 줄의 마지막 결과를 `running` 으로 갈아 끼운다. */
  startShelfItemRun(id: string, itemId: string, seed?: { agentId?: string; sessionId?: string }): ShelfItem | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;
    item.lastRun = {
      status: 'running',
      startedAt: Date.now(),
      ...(seed?.agentId ? { agentId: seed.agentId } : {}),
      ...(seed?.sessionId ? { sessionId: seed.sessionId } : {}),
    };
    item.updatedAt = item.lastRun.startedAt;
    bubble.updatedAt = item.updatedAt;
    this.graph.bumpMutationVersion();
    return item;
  }

  /** 못 읽은 값은 채우지 않는다(§5.20) — `undefined` 필드는 그대로 두어 화면이 `—` 로 그린다. */
  finishShelfItemRun(
    id: string,
    itemId: string,
    result: Partial<Omit<ShelfItemRun, 'status' | 'startedAt'>> & { status: ShelfRunStatus },
  ): ShelfItem | null {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return null;
    const item = bubble.items.find((i) => i.id === itemId);
    if (!item) return null;
    const prev = item.lastRun;
    const startedAt = prev?.startedAt ?? Date.now();
    const finishedAt = result.finishedAt ?? Date.now();
    const output = result.output !== undefined
      ? result.output.slice(-SHELF_RUN_OUTPUT_MAX_CHARS)
      : undefined;
    item.lastRun = {
      ...(prev ?? {}),
      status: result.status,
      startedAt,
      finishedAt,
      durationMs: finishedAt - startedAt,
      ...(result.exitCode !== undefined ? { exitCode: result.exitCode } : {}),
      ...(output !== undefined ? { output } : {}),
      ...(result.outputTruncated !== undefined ? { outputTruncated: result.outputTruncated } : {}),
      ...(result.error !== undefined ? { error: result.error } : {}),
      ...(result.agentId !== undefined ? { agentId: result.agentId } : {}),
      ...(result.sessionId !== undefined ? { sessionId: result.sessionId } : {}),
    };
    item.updatedAt = finishedAt;
    bubble.updatedAt = finishedAt;
    this.graph.bumpMutationVersion();
    return item;
  }

  /** 선반 삭제. 고정된 선반은 거절한다(§2.4 preserve-pin). */
  deleteShelfBubble(id: string): boolean {
    const bubble = this.shelfBubbles.get(id);
    if (!bubble) return false;
    if (bubble.preservePinned === true) return false;
    const removed = this.shelfBubbles.delete(id);
    if (removed) this.graph.bumpMutationVersion();
    return removed;
  }

  /** §5.20 — 도는 줄만 돌려준다. 마감된 줄까지 잡으면 사람이 그 카드에 직접 시킨 일이 선반 결과로 덮인다(랩 변형 마감과 같은 규율). */
  findShelfItemByAgent(agentId: string): { bubble: ShelfBubble; item: ShelfItem } | undefined {
    for (const bubble of this.shelfBubbles.values()) {
      for (const item of bubble.items) {
        if (item.lastRun?.status === 'running' && item.lastRun.agentId === agentId) {
          return { bubble, item };
        }
      }
    }
    return undefined;
  }

  getShelfBubble(id: string): ShelfBubble | undefined {
    return this.shelfBubbles.get(id);
  }

  getShelfBubbles(): ShelfBubble[] {
    return [...this.shelfBubbles.values()];
  }

  /** §3.2.2 identity 복구 — 이미 있는 id 는 건드리지 않는다(디스크가 메모리를 덮지 않게). */
  acceptShelfBubble(bubble: ShelfBubble): boolean {
    if (this.shelfBubbles.has(bubble.id)) return false;
    this.shelfBubbles.set(bubble.id, sanitizeShelfBubbleOnLoad(bubble));
    this.graph.bumpMutationVersion();
    return true;
  }
}
