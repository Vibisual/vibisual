/** 스펙 문서와 그 항목 · 작업 연결(§5.15). */
import type { SpecDoc, SpecItem } from '@vibisual/shared';
import { SPEC_TITLE_MAX, SPEC_BODY_MAX, SPEC_MAX_ITEMS, SPEC_ITEM_TEXT_MAX } from '@vibisual/shared';
import { sanitizeSpecDocOnLoad } from '../graphLoadSanitize.js';
import { idTail } from './graphShared.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type SpecDocsHost = Pick<ProjectGraph, 'bumpMutationVersion'>;

export class SpecDocs {
  constructor(private readonly graph: SpecDocsHost) {}

  /** §5.15 — 스펙 보드(요구사항 본문 + 수용 기준 + 거기서 나온 작업 카드 연결). */
  specDocs = new Map<string, SpecDoc>();
  /** 스펙·항목 id 발급 카운터. 한 밀리초에 여러 항목을 만들 때 id 가 겹치지 않게 한다. */
  private specIdCounter = 0;

  // ─── §5.15 — 스펙 보드 ───

  createSpecDoc(input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    title?: string;
    body?: string;
    items?: string[];
  }): SpecDoc {
    this.specIdCounter += 1;
    const id = `spec-${Date.now().toString(36)}-${this.specIdCounter.toString(36)}-${idTail()}`;
    const now = Date.now();
    const doc: SpecDoc = {
      id,
      projectName: input.projectName,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      title: (input.title ?? '').slice(0, SPEC_TITLE_MAX),
      body: (input.body ?? '').slice(0, SPEC_BODY_MAX),
      items: (input.items ?? [])
        .slice(0, SPEC_MAX_ITEMS)
        .map((text) => this.newSpecItem(text)),
      bodyRevision: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.specDocs.set(id, doc);
    this.graph.bumpMutationVersion();
    return doc;
  }

  /** 수용 기준 한 줄을 새 항목으로. id 는 여기서만 발급한다. */
  private newSpecItem(text: string): SpecItem {
    this.specIdCounter += 1;
    return {
      id: `sitem-${Date.now().toString(36)}-${this.specIdCounter.toString(36)}-${idTail()}`,
      text: text.slice(0, SPEC_ITEM_TEXT_MAX),
    };
  }

  /**
   * 스펙 부분 갱신(좌표·크기·제목·본문·항목). **개정 번호는 여기서만** 오르고, `body`·항목 텍스트가 실제로 바뀔 때만 +1 한다
   * — 좌표·제목·`done` 으로 올리면 하위 카드가 전부 "스펙 변경됨"이 돼 배지가 뜻을 잃는다.
   */
  updateSpecDoc(
    id: string,
    updates: Partial<Omit<SpecDoc, 'id' | 'projectName' | 'createdAt' | 'updatedAt' | 'bodyRevision'>>,
  ): SpecDoc | null {
    const doc = this.specDocs.get(id);
    if (!doc) return null;
    let contentChanged = false;

    for (const key of ['x', 'y', 'width', 'height'] as const) {
      const value = updates[key];
      if (typeof value === 'number') doc[key] = value;
    }
    if (typeof updates.title === 'string') doc.title = updates.title.slice(0, SPEC_TITLE_MAX);
    if (typeof updates.preservePinned === 'boolean') doc.preservePinned = updates.preservePinned;
    if (typeof updates.body === 'string') {
      const next = updates.body.slice(0, SPEC_BODY_MAX);
      if (next !== doc.body) contentChanged = true;
      doc.body = next;
    }
    if (Array.isArray(updates.items)) {
      const prevText = new Map(doc.items.map((it) => [it.id, it.text]));
      const next: SpecItem[] = [];
      for (const raw of updates.items.slice(0, SPEC_MAX_ITEMS)) {
        if (!raw || typeof raw.text !== 'string') continue;
        // id 가 없거나 모르는 항목이면 새로 발급 — 클라이언트가 id 를 지어내지 못하게 한다.
        const existing = typeof raw.id === 'string' ? doc.items.find((it) => it.id === raw.id) : undefined;
        const text = raw.text.slice(0, SPEC_ITEM_TEXT_MAX);
        if (!existing) {
          contentChanged = true;
          next.push({ ...this.newSpecItem(text), ...(raw.done === true ? { done: true } : {}) });
          continue;
        }
        if (prevText.get(existing.id) !== text) contentChanged = true;
        const merged: SpecItem = { ...existing, text };
        if (raw.done === true) merged.done = true;
        else delete merged.done;
        next.push(merged);
      }
      // 항목이 사라지는 것도 스펙 내용의 변경이다(남은 카드가 근거를 잃는다).
      if (next.length !== doc.items.length) contentChanged = true;
      doc.items = next;
    }

    if (contentChanged) doc.bodyRevision += 1;
    doc.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return doc;
  }

  /** 수용 기준 한 줄 추가. 내용 변경이므로 개정 번호가 오른다. */
  addSpecItem(id: string, text: string): SpecDoc | null {
    const doc = this.specDocs.get(id);
    if (!doc) return null;
    if (doc.items.length >= SPEC_MAX_ITEMS) return doc;
    doc.items.push(this.newSpecItem(text));
    doc.bodyRevision += 1;
    doc.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return doc;
  }

  /** 카드를 만든 시점의 개정 번호를 박아 둔다 — 이후 개정과의 차이가 "스펙 변경됨"의 근거다. */
  attachSpecTask(specId: string, itemId: string, taskAgentId: string, taskSessionId: string): SpecItem | null {
    const doc = this.specDocs.get(specId);
    if (!doc) return null;
    const item = doc.items.find((it) => it.id === itemId);
    if (!item) return null;
    item.taskAgentId = taskAgentId;
    // 재확인(regenerate) 경로는 세션 키를 모른 채 들어올 수 있다 — 빈 값으로 덮지 않는다.
    if (taskSessionId) item.taskSessionId = taskSessionId;
    item.generatedRevision = doc.bodyRevision;
    doc.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return item;
  }

  /** 항목에서 카드 연결만 끊는다(에이전트 버블 자체는 건드리지 않는다 — 사용자 작업물). */
  detachSpecTask(specId: string, itemId: string): boolean {
    const doc = this.specDocs.get(specId);
    if (!doc) return false;
    const item = doc.items.find((it) => it.id === itemId);
    if (!item) return false;
    delete item.taskAgentId;
    delete item.taskSessionId;
    delete item.generatedRevision;
    doc.updatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 삭제. §2.4 preserve-pin 이 걸려 있으면 거절한다(플레이·앱 버블과 같은 규칙). */
  deleteSpecDoc(id: string): boolean {
    const doc = this.specDocs.get(id);
    if (!doc) return false;
    if (doc.preservePinned === true) return false;
    const removed = this.specDocs.delete(id);
    if (removed) this.graph.bumpMutationVersion();
    return removed;
  }

  getSpecDoc(id: string): SpecDoc | undefined {
    return this.specDocs.get(id);
  }

  getSpecDocs(): SpecDoc[] {
    return [...this.specDocs.values()];
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptSpecDoc(doc: SpecDoc): boolean {
    if (this.specDocs.has(doc.id)) return false;
    this.specDocs.set(doc.id, sanitizeSpecDocOnLoad(doc));
    this.graph.bumpMutationVersion();
    return true;
  }
}
