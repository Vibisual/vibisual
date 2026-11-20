import type { MemoContext, MemoNote, MemoTask } from '../types.js';
import { errorCode, MemoAPI, MemoAPIError, requestId } from './api.js';
import { diffRange } from './textEditing.js';

export interface MemoBodyAnchor {
  at: (body: string) => number;
  advance: (before: string, at: number, after: string, next: number) => void;
  release: () => void;
}
interface TrackedAnchor { body: string; offset: number }
type BodyTransform = (body: string, note: MemoNote) => string;

function shifted(anchor: TrackedAnchor, body: string, afterInsertion = false): number {
  if (body === anchor.body) return anchor.offset;
  const { from, to, insert } = diffRange(anchor.body, body);
  if (anchor.offset < from || (anchor.offset === from && !afterInsertion)) return anchor.offset;
  if (anchor.offset >= to) return anchor.offset + insert.length - (to - from);
  return from + insert.length;
}

export interface MemoDraft { title: string; body: string; tags: string[]; tasks: MemoTask[]; context: MemoContext | null; pinned: boolean; aiExcluded: boolean }
function fields(note: MemoNote | null): MemoDraft {
  return { title: note?.title ?? '', body: note?.body ?? '', tags: note?.tags ?? [], tasks: note?.tasks ?? [], context: note?.context ?? null,
    pinned: note?.pinned ?? false, aiExcluded: note?.aiExcluded ?? false };
}
/** 서버가 커밋 전에 payload 자체를 거절한 오류: 같은 payload 를 다시 보내도 영원히 실패하므로 재시도 대상에서 뺀다. */
const REJECTED = new Set(['input-too-long', 'invalid-tags', 'invalid-tasks', 'invalid-request', 'context-unavailable']);
/** One ordered writer per editor. Failed writes keep their payload and all newer typing. */
export class MemoEditorSession {
  note: MemoNote | null = null;
  draft = fields(null);
  dirty = false;
  saving = false;
  private inComposition = false;
  private compositionWait: { done: () => void; promise: Promise<void> } | null = null;
  error = '';
  /** 다른 문서가 열릴 때만 오른다. 새 메모의 첫 저장(null -> id)은 같은 문서로 본다. */
  session = 0;
  private generation = 0;
  private inflight: Promise<boolean> | null = null;
  private pending: { generation: number; payload: MemoDraft & { requestId: string; baseVersion?: number } } | null = null;
  private side: Promise<void> | null = null;
  private readonly anchors = new Set<TrackedAnchor>();
  bodyWritten: (before: string, after: string) => void = () => undefined;
  changed: () => void = () => undefined;
  constructor(readonly api: MemoAPI) {}
  get composing(): boolean { return this.inComposition; }
  set composing(value: boolean) {
    this.inComposition = value;
    if (!value) { this.compositionWait?.done(); this.compositionWait = null; }
  }
  afterComposition(): Promise<void> {
    if (!this.composing) return Promise.resolve();
    if (this.compositionWait) return this.compositionWait.promise;
    let done = (): void => undefined;
    const promise = new Promise<void>(resolve => { done = resolve; });
    this.compositionWait = { done, promise };
    return promise;
  }
  reset(note: MemoNote | null): void {
    if (!note || note.id !== this.note?.id) { this.session++; this.anchors.clear(); }
    else this.shiftAnchors(note.body);
    this.note = note; this.draft = fields(note); this.dirty = false; this.pending = null; this.error = ''; this.generation++; this.changed();
  }
  trackBody(offset: number): MemoBodyAnchor {
    const anchor = { body: this.draft.body, offset };
    this.anchors.add(anchor);
    return {
      at: body => shifted(anchor, body, !this.anchors.has(anchor)),
      advance: (before, at, after, next) => {
        // A shared newline can hide the insertion boundary in a text diff.
        for (const peer of this.anchors) {
          if (peer.body === before && peer.offset === at) { peer.body = after; peer.offset = next; }
        }
        anchor.body = after; anchor.offset = next;
      },
      release: () => { this.anchors.delete(anchor); },
    };
  }
  private shiftAnchors(body: string, afterInsertion = false): void {
    for (const anchor of this.anchors) {
      anchor.offset = shifted(anchor, body, afterInsertion); anchor.body = body;
    }
  }
  edit(patch: Partial<MemoDraft>): void {
    if (patch.body !== undefined) this.shiftAnchors(patch.body);
    this.draft = { ...this.draft, ...patch }; this.generation++; this.dirty = true;
    if (REJECTED.has(this.error)) this.error = '';
    this.changed();
  }
  flush(): Promise<boolean> {
    if (this.composing) return Promise.resolve(false);
    if (this.inflight) return this.inflight;
    this.inflight = this.write().finally(() => { this.inflight = null; });
    return this.inflight;
  }
  private async write(): Promise<boolean> {
    this.saving = true; this.changed();
    try {
      while (this.dirty) {
        while (this.side) await this.side;
        this.pending ??= { generation: this.generation, payload: { ...this.draft, requestId: requestId(), ...(this.note ? { baseVersion: this.note.version } : {}) } };
        const pending = this.pending;
        const note = await this.api.request<MemoNote>(this.note ? `/notes/${this.note.id}` : '/notes', this.note ? 'PATCH' : 'POST', pending.payload);
        this.note = note; this.pending = null; this.error = '';
        if (pending.generation === this.generation) { this.shiftAnchors(note.body); this.dirty = false; this.draft = fields(note); }
        this.changed();
      }
      return true;
    } catch (error) {
      this.error = errorCode(error); if (REJECTED.has(this.error)) this.pending = null;
      return false;
    } finally { this.saving = false; this.changed(); }
  }
  /** 첨부 확정은 저장과 직렬화하며, 본문이 바뀌면 진행 중인 초안에도 같은 변환을 적용한다. */
  async sideWrite(run: (note: MemoNote) => Promise<MemoNote>, transform?: BodyTransform): Promise<MemoNote> {
    while (this.inflight || this.side) await (this.inflight ?? this.side);
    const base = this.note;
    if (!base) throw new MemoAPIError('note-unavailable');
    let release = (): void => undefined;
    this.side = new Promise<void>(resolve => { release = resolve; });
    try {
      const note = await run(base);
      while (transform && this.note?.id === note.id && this.composing) await this.afterComposition();
      // 기다리던 저장이 새 판본을 기준으로 다시 만들어지게 한다.
      if (this.note?.id === note.id) {
        const before = this.draft.body;
        const merged = transform?.(before, note);
        const after = transform ? before === base.body ? note.body : merged ?? before : before;
        if (before !== after) {
          this.shiftAnchors(after, true);
          this.draft = { ...this.draft, body: after };
          this.generation++;
          if (after !== note.body) this.dirty = true;
        }
        this.note = note; this.pending = null;
        if (before !== after) this.bodyWritten(before, after);
      }
      return note;
    } finally { this.side = null; release(); this.changed(); }
  }
  async keepCopy(): Promise<boolean> {
    try {
      const generation = this.generation;
      const source = this.note;
      const copy = await this.api.request<MemoNote>('/notes', 'POST', { ...this.draft, requestId: requestId(),
        ...(source ? { copyFrom: source.id, copyFromVersion: source.version } : {}) });
      if (generation === this.generation) this.reset(copy);
      else { this.note = copy; this.pending = null; this.error = ''; this.dirty = true; return this.flush(); }
      return true;
    } catch (error) { this.error = errorCode(error); this.changed(); return false; }
  }
}
