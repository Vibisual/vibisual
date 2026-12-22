// §5.26 (K) 세션 장부 — 한 번 적고 다시 요약하지 않는 기억. 바이트는 `<save>/insurance/ledger/<lineageId>.jsonl`(연산 로그),
// 색인은 보험 원장의 셋째 배열(체크포인트). 줄 하나 = 연산 하나라 쓰기는 `appendFileSync` 한 번 — 훅을 붙잡지 않는다.
// 읽는 쪽이 연산을 접어 지금 모양을 만들고, 그 결과는 바이트 예산 캐시에 둔다(§3.2.4 F축).

import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import type {
  SessionLedgerEntry,
  SessionLedgerEntryKind,
  SessionLedgerIndex,
  SessionLedgerOrigin,
  SubAgent,
} from '@vibisual/shared';
import {
  ByteBudgetCache,
  SESSION_LEDGERS_MAX_PER_PROJECT,
  SESSION_LEDGER_CACHE_BYTE_BUDGET,
  SESSION_LEDGER_DECISIONS_MAX,
  SESSION_LEDGER_DECISION_MAX_CHARS,
  SESSION_LEDGER_DIRECTIVES_MAX,
  SESSION_LEDGER_ENTRY_MAX_CHARS,
  isExpiredByDays,
} from '@vibisual/shared';
import { atomicWriteFileSync } from './statePersistence.js';

/** 장부가 바깥에 대해 아는 전부 — 시험은 임시 폴더와 가짜 휴지통을 준다. */
export interface SessionLedgerDeps {
  /** `<save>/insurance/ledger` 절대경로. 모르면 `null`. */
  ledgerDir: (projectName: string) => string | null;
  /** 휴지통으로 옮긴다. 못 옮기면 `false` — 그때는 지우지 않는다(§5.26 (H)). */
  trash: (projectName: string, absPath: string) => boolean;
  /** 시험이 쓰기 실패를 흉내 낸다. 기본은 `fs.appendFileSync`. */
  append?: (file: string, data: string) => void;
  log?: (message: string, err: unknown) => void;
}

export type SessionLedgerEditOp = 'add' | 'edit' | 'delete' | 'restore' | 'pin' | 'unpin';

type LedgerOp =
  | {
    op: 'add'; id: string; kind: SessionLedgerEntryKind; text: string; at: number; origin: SessionLedgerOrigin;
    pinned?: true; truncated?: true; editedAt?: number;
  }
  | { op: 'edit'; id: string; text: string; at: number; by: 'user' | 'agent'; truncated?: true }
  | { op: 'delete' | 'restore' | 'pin' | 'unpin' | 'retire'; id: string; at: number };

interface Folded {
  entries: Map<string, SessionLedgerEntry>;
  /** 한 번이라도 적힌 id — 밀려나거나 걷힌 뒤 같은 명령이 다시 와도 새 줄이 되지 않게(멱등). */
  seen: Set<string>;
  /** 파일 줄 수 — 살아 있는 줄보다 많으면 보존 한 바퀴가 다시 쓸 거리가 있다. */
  ops: number;
}

export interface SessionLedgerRecordInput {
  projectName: string;
  lineageId: string;
  /** 멱등 키 — `cmd:<명령 id>` · `fu:<덧말 id>` · `hook:<세션>:<해시>` · `agent:<uuid>` · `user:<uuid>`. */
  id: string;
  kind: SessionLedgerEntryKind;
  text: string;
  origin: SessionLedgerOrigin;
  agentId?: string;
  subAgentId?: string;
  rootSessionId?: string;
}

export interface SessionLedgerRecordResult {
  ok: boolean;
  id: string;
  duplicate?: true;
  truncated?: true;
  error?: 'empty' | 'no-dir' | 'unwritable' | 'not-found' | 'forbidden';
}

export interface SessionLedgerEditInput {
  projectName: string;
  lineageId: string;
  op: SessionLedgerEditOp;
  id?: string;
  kind?: SessionLedgerEntryKind;
  text?: string;
  /** 누가 고치나 — 에이전트는 자기가 신고한(사람 손 안 탄) 줄만 갈아 적는다(K-a ⓑ). */
  by?: 'user' | 'agent';
  agentId?: string;
  subAgentId?: string;
  at?: number;
}

/** §5.26 (K) ① 계보 키 — 우리 탭이면 탭 id(fresh 부활이 물려받은 키가 먼저), 탭이 없으면 그 CLI 세션 UUID. */
export function resolveLedgerLineage(sub: Pick<SubAgent, 'id' | 'ledgerLineageId'> | undefined, claudeSessionId: string): string {
  if (sub) return sub.ledgerLineageId || sub.id;
  return claudeSessionId;
}

/** 파일 이름이 되는 키 — 밖에서 온 값이라 경로 문자를 좁힌다(`insuranceVault.safeSessionKey` 와 같은 규칙). */
export function ledgerFileName(lineageId: string): string {
  return `${lineageId.replace(/[^A-Za-z0-9._-]/g, '_')}.jsonl`;
}

function isDecisionKind(kind: SessionLedgerEntryKind): boolean {
  return kind === 'decision' || kind === 'prohibition';
}

function clip(text: string, max: number): { text: string; truncated: boolean } {
  return text.length > max ? { text: text.slice(0, max), truncated: true } : { text, truncated: false };
}

function emptyFolded(): Folded {
  return { entries: new Map(), seen: new Set(), ops: 0 };
}

/** 연산 하나를 접은 모양에 얹는다(순수). 디스크 읽기와 방금 쓴 연산이 같은 규칙을 탄다. */
function applyOp(f: Folded, op: LedgerOp): void {
  f.ops += 1;
  if (op.op === 'add') {
    if (f.seen.has(op.id)) return;
    f.seen.add(op.id);
    const e: SessionLedgerEntry = { id: op.id, lineageId: '', kind: op.kind, text: op.text, at: op.at, origin: { ...op.origin } };
    if (op.pinned) e.pinned = true;
    if (op.truncated) e.truncated = true;
    if (Number.isFinite(op.editedAt)) e.editedAt = op.editedAt;
    f.entries.set(op.id, e);
    return;
  }
  const e = f.entries.get(op.id);
  if (!e) return;
  switch (op.op) {
    case 'edit':
      e.text = op.text;
      if (op.truncated) e.truncated = true;
      else delete e.truncated;
      // "고침" 표시는 사람 손만 — 에이전트가 자기 줄을 갈아 적은 것은 고친 기억이 아니다.
      if (op.by === 'user') e.editedAt = op.at;
      break;
    case 'delete': e.deletedAt = op.at; break;
    case 'restore': delete e.deletedAt; break;
    case 'pin': e.pinned = true; break;
    case 'unpin': delete e.pinned; break;
    case 'retire': f.entries.delete(op.id); break;
  }
}

function parseOp(line: string): LedgerOp | null {
  const t = line.trim();
  if (!t || t[0] !== '{') return null;
  try {
    const o = JSON.parse(t) as Partial<LedgerOp> & Record<string, unknown>;
    if (typeof o.op !== 'string' || typeof o.id !== 'string') return null;
    if (o.op === 'add') {
      if (typeof o['text'] !== 'string' || typeof o['kind'] !== 'string' || !o['origin']) return null;
    }
    return o as LedgerOp;
  } catch {
    return null; // 반 토막 줄(쓰다 끊김) — 그 줄만 버린다
  }
}

function emptyIndex(input: { projectName: string; lineageId: string; agentId?: string; subAgentId?: string; rootSessionId?: string }, now: number): SessionLedgerIndex {
  return {
    lineageId: input.lineageId,
    projectName: input.projectName,
    ...(input.agentId ? { agentId: input.agentId } : {}),
    ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
    ...(input.rootSessionId ? { rootSessionId: input.rootSessionId } : {}),
    file: ledgerFileName(input.lineageId),
    fileBytes: 0,
    counts: { directives: 0, decisions: 0, prohibitions: 0, pinned: 0, deleted: 0 },
    retired: { directives: 0, decisions: 0 },
    createdAt: now,
    updatedAt: now,
  };
}

function cloneIndex(i: SessionLedgerIndex): SessionLedgerIndex {
  return { ...i, counts: { ...i.counts }, retired: { ...i.retired } };
}

/** 디스크에서 온 색인을 믿지 않는다 — 판올림 사이에 모양이 바뀌었을 수 있다. */
function sanitizeIndex(raw: SessionLedgerIndex, projectName: string): SessionLedgerIndex | null {
  if (!raw || typeof raw.lineageId !== 'string' || !raw.lineageId) return null;
  const n = (v: unknown): number => (typeof v === 'number' && Number.isFinite(v) ? Math.max(0, v) : 0);
  const out: SessionLedgerIndex = {
    lineageId: raw.lineageId,
    projectName,
    file: ledgerFileName(raw.lineageId),
    fileBytes: n(raw.fileBytes),
    counts: {
      directives: n(raw.counts?.directives), decisions: n(raw.counts?.decisions), prohibitions: n(raw.counts?.prohibitions),
      pinned: n(raw.counts?.pinned), deleted: n(raw.counts?.deleted),
    },
    retired: { directives: n(raw.retired?.directives), decisions: n(raw.retired?.decisions) },
    createdAt: n(raw.createdAt),
    updatedAt: n(raw.updatedAt),
  };
  if (raw.agentId) out.agentId = raw.agentId;
  if (raw.subAgentId) out.subAgentId = raw.subAgentId;
  if (raw.rootSessionId) out.rootSessionId = raw.rootSessionId;
  if (n(raw.unrecorded) > 0) out.unrecorded = n(raw.unrecorded);
  return out;
}

export class SessionLedgerService {
  private indexes = new Map<string, Map<string, SessionLedgerIndex>>();
  private cache = new ByteBudgetCache<string, Folded>({
    name: 'sessionLedger.folded',
    maxBytes: SESSION_LEDGER_CACHE_BYTE_BUDGET,
    sizeOf: (f) => {
      let bytes = 256;
      for (const e of f.entries.values()) bytes += 200 + e.text.length * 2;
      return bytes + f.seen.size * 64;
    },
  });

  /** 살아 있는 탭·닫아 둔 탭의 계보 — 나이·개수 캡이 밀지 않는다(§5.26 (K-d)). 주입이라 시험이 그래프를 안 문다. */
  liveLineages?: () => ReadonlySet<string>;

  constructor(private deps: SessionLedgerDeps) {}

  private log(message: string, err: unknown): void {
    this.deps.log?.(message, err);
  }

  private project(projectName: string): Map<string, SessionLedgerIndex> {
    let m = this.indexes.get(projectName);
    if (!m) {
      m = new Map();
      this.indexes.set(projectName, m);
    }
    return m;
  }

  private filePath(projectName: string, lineageId: string): string | null {
    const dir = this.deps.ledgerDir(projectName);
    return dir ? path.join(dir, ledgerFileName(lineageId)) : null;
  }

  private cacheKey(projectName: string, lineageId: string): string {
    return `${projectName}\u0000${lineageId}`;
  }

  /** 접은 모양 — 캐시가 없으면 파일을 한 번 읽어 접는다. 파일이 없으면 빈 장부다. */
  private folded(projectName: string, lineageId: string): Folded {
    const key = this.cacheKey(projectName, lineageId);
    const hit = this.cache.get(key);
    if (hit) return hit;
    const f = emptyFolded();
    const file = this.filePath(projectName, lineageId);
    if (file) {
      let raw = '';
      try { raw = fs.readFileSync(file, 'utf8'); } catch { raw = ''; }
      for (const line of raw.split('\n')) {
        const op = parseOp(line);
        if (op) applyOp(f, op);
      }
    }
    this.cache.set(key, f);
    return f;
  }

  /** 한 줄 붙인다. 실패하면 `false` — 호출부가 `unrecorded` 로 센다(거짓말하지 않는다, K-c). */
  private appendOp(projectName: string, lineageId: string, op: LedgerOp): boolean {
    const file = this.filePath(projectName, lineageId);
    if (!file) return false;
    const line = `${JSON.stringify(op)}\n`;
    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      (this.deps.append ?? ((p: string, d: string) => fs.appendFileSync(p, d, 'utf8')))(file, line);
    } catch (err) {
      this.log(`[ledger] append failed: ${file}`, err);
      return false;
    }
    const idx = this.indexes.get(projectName)?.get(lineageId);
    if (idx) idx.fileBytes += Buffer.byteLength(line, 'utf8');
    return true;
  }

  private ensureIndex(input: SessionLedgerRecordInput | SessionLedgerEditInput, now: number): SessionLedgerIndex {
    const m = this.project(input.projectName);
    let idx = m.get(input.lineageId);
    if (!idx) {
      const root = 'rootSessionId' in input ? input.rootSessionId : undefined;
      idx = emptyIndex({
        projectName: input.projectName,
        lineageId: input.lineageId,
        ...(input.agentId ? { agentId: input.agentId } : {}),
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
        ...(root ? { rootSessionId: root } : {}),
      }, now);
      m.set(input.lineageId, idx);
      this.trimLineages(input.projectName, now);
    }
    return idx;
  }

  private refreshCounts(idx: SessionLedgerIndex, f: Folded, now: number): void {
    const c = { directives: 0, decisions: 0, prohibitions: 0, pinned: 0, deleted: 0 };
    for (const e of f.entries.values()) {
      if (e.deletedAt) { c.deleted += 1; continue; }
      if (e.kind === 'directive') c.directives += 1;
      else if (e.kind === 'decision') c.decisions += 1;
      else c.prohibitions += 1;
      if (e.pinned) c.pinned += 1;
    }
    idx.counts = c;
    idx.updatedAt = now;
    delete idx.missing;
    this.cache.refresh(this.cacheKey(idx.projectName, idx.lineageId));
  }

  /** (K-d) 상한 — 밀린 것은 `retired` 수로 남는다. 고정 안 된 오래된 줄부터, 그것도 없으면 오래된 고정 줄. */
  private enforceCap(projectName: string, lineageId: string, idx: SessionLedgerIndex, f: Folded, decisions: boolean, now: number): void {
    const max = decisions ? SESSION_LEDGER_DECISIONS_MAX : SESSION_LEDGER_DIRECTIVES_MAX;
    const live = [...f.entries.values()].filter((e) => !e.deletedAt && isDecisionKind(e.kind) === decisions);
    let over = live.length - max;
    if (over <= 0) return;
    const order = [...live.filter((e) => !e.pinned), ...live.filter((e) => e.pinned)];
    for (const victim of order) {
      if (over <= 0) break;
      const op: LedgerOp = { op: 'retire', id: victim.id, at: now };
      if (!this.appendOp(projectName, lineageId, op)) break;
      applyOp(f, op);
      if (decisions) idx.retired.decisions += 1;
      else idx.retired.directives += 1;
      over -= 1;
    }
  }

  /** 한 줄 적기 — id 기준 멱등. 결정·금지는 적히는 순간 고정이다(K-b). */
  record(input: SessionLedgerRecordInput, now: number = Date.now()): SessionLedgerRecordResult {
    const raw = typeof input.text === 'string' ? input.text : '';
    if (!input.projectName || !input.lineageId || !input.id || !raw.trim()) return { ok: false, id: input.id, error: 'empty' };
    if (!this.deps.ledgerDir(input.projectName)) return { ok: false, id: input.id, error: 'no-dir' };
    const f = this.folded(input.projectName, input.lineageId);
    if (f.seen.has(input.id)) return { ok: true, id: input.id, duplicate: true };
    const idx = this.ensureIndex(input, now);
    const max = input.origin.via === 'agent' ? SESSION_LEDGER_DECISION_MAX_CHARS : SESSION_LEDGER_ENTRY_MAX_CHARS;
    const clipped = clip(raw, max);
    const op: LedgerOp = {
      op: 'add', id: input.id, kind: input.kind, text: clipped.text, at: input.origin.at, origin: { ...input.origin },
      ...(isDecisionKind(input.kind) ? { pinned: true as const } : {}),
      ...(clipped.truncated ? { truncated: true as const } : {}),
    };
    if (!this.appendOp(input.projectName, input.lineageId, op)) {
      idx.unrecorded = (idx.unrecorded ?? 0) + 1;
      idx.updatedAt = now;
      return { ok: false, id: input.id, error: 'unwritable' };
    }
    applyOp(f, op);
    this.enforceCap(input.projectName, input.lineageId, idx, f, isDecisionKind(input.kind), now);
    this.refreshCounts(idx, f, now);
    return { ok: true, id: input.id, ...(clipped.truncated ? { truncated: true as const } : {}) };
  }

  /** 화면·에이전트 손질(K-b). 사람은 무엇이든, 에이전트는 자기가 신고한 줄의 글만. */
  edit(input: SessionLedgerEditInput): SessionLedgerRecordResult {
    const now = input.at ?? Date.now();
    const by = input.by ?? 'user';
    if (input.op === 'add') {
      if (by !== 'user') return { ok: false, id: '', error: 'forbidden' };
      return this.record({
        projectName: input.projectName,
        lineageId: input.lineageId,
        id: `user:${randomUUID()}`,
        kind: input.kind ?? 'directive',
        text: input.text ?? '',
        origin: { at: now, via: 'user' },
        ...(input.agentId ? { agentId: input.agentId } : {}),
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      }, now);
    }
    const id = input.id ?? '';
    const f = this.folded(input.projectName, input.lineageId);
    const entry = f.entries.get(id);
    const idx = this.indexes.get(input.projectName)?.get(input.lineageId);
    if (!entry || !idx) return { ok: false, id, error: 'not-found' };
    if (by === 'agent' && (input.op !== 'edit' || entry.origin.via !== 'agent' || entry.editedAt || entry.deletedAt)) {
      return { ok: false, id, error: 'forbidden' };
    }
    let op: LedgerOp;
    let truncated = false;
    if (input.op === 'edit') {
      const text = input.text ?? '';
      if (!text.trim()) return { ok: false, id, error: 'empty' };
      const clipped = clip(text, by === 'agent' ? SESSION_LEDGER_DECISION_MAX_CHARS : SESSION_LEDGER_ENTRY_MAX_CHARS);
      truncated = clipped.truncated;
      op = { op: 'edit', id, text: clipped.text, at: now, by, ...(truncated ? { truncated: true as const } : {}) };
    } else {
      op = { op: input.op, id, at: now };
    }
    if (!this.appendOp(input.projectName, input.lineageId, op)) {
      idx.unrecorded = (idx.unrecorded ?? 0) + 1;
      return { ok: false, id, error: 'unwritable' };
    }
    applyOp(f, op);
    if (input.op === 'restore') this.enforceCap(input.projectName, input.lineageId, idx, f, isDecisionKind(entry.kind), now);
    this.refreshCounts(idx, f, now);
    return { ok: true, id, ...(truncated ? { truncated: true as const } : {}) };
  }

  /** 접은 줄 전부(지운 줄 포함 — 화면의 "지운 줄 N건"이 되살린다). 적힌 순서. 색인만 있고 파일이 없으면 빈 배열. */
  list(projectName: string, lineageId: string): SessionLedgerEntry[] {
    if (!this.indexes.get(projectName)?.has(lineageId)) return [];
    const f = this.folded(projectName, lineageId);
    return [...f.entries.values()].map((e) => ({ ...e, lineageId, origin: { ...e.origin } }));
  }

  index(projectName: string, lineageId: string): SessionLedgerIndex | undefined {
    const idx = this.indexes.get(projectName)?.get(lineageId);
    return idx ? cloneIndex(idx) : undefined;
  }

  /** 최근 움직인 것부터. `limit` 이 있으면 그만큼(방송용). */
  listIndexes(projectName: string, limit?: number): SessionLedgerIndex[] {
    const m = this.indexes.get(projectName);
    if (!m) return [];
    const all = [...m.values()].sort((a, b) => b.updatedAt - a.updatedAt);
    return (limit === undefined ? all : all.slice(0, limit)).map(cloneIndex);
  }

  hasAny(projectName: string): boolean {
    return (this.indexes.get(projectName)?.size ?? 0) > 0;
  }

  /** 그 세션의 장부 계보를 색인에서 찾는다 — 탭이 사라진 세션(부활 후보)용. 탭 id → 세션 UUID → 첫 세션 순. */
  findLineage(projectName: string, sessionId: string, subAgentId?: string): string | undefined {
    const m = this.indexes.get(projectName);
    if (!m) return undefined;
    if (subAgentId && m.has(subAgentId)) return subAgentId;
    if (m.has(sessionId)) return sessionId;
    for (const idx of m.values()) if (idx.rootSessionId === sessionId) return idx.lineageId;
    return undefined;
  }

  // ─── 영속 (§3.2 — 보험 원장이 네 지점에서 함께 나른다) ───

  toCheckpoint(projectName: string): SessionLedgerIndex[] | undefined {
    const list = this.listIndexes(projectName);
    return list.length > 0 ? list : undefined;
  }

  /** 체크포인트 복원 — 파일이 없는 계보는 "장부 파일 없음"으로 선다(K-c). 싣지 않는다. */
  restore(projectName: string, list: readonly SessionLedgerIndex[] | undefined): void {
    const m = new Map<string, SessionLedgerIndex>();
    for (const raw of list ?? []) {
      const idx = sanitizeIndex(raw, projectName);
      if (!idx) continue;
      this.markMissing(projectName, idx);
      m.set(idx.lineageId, idx);
    }
    this.dropCache(projectName);
    if (m.size > 0) this.indexes.set(projectName, m);
    else this.indexes.delete(projectName);
  }

  /** 멀티프로젝트 부트 병합 — 계보 키 합집합, 이미 있는 것은 덮지 않는다(도는 쪽이 새것이다). */
  merge(projectName: string, list: readonly SessionLedgerIndex[] | undefined): boolean {
    let added = false;
    for (const raw of list ?? []) {
      const idx = sanitizeIndex(raw, projectName);
      if (!idx || this.indexes.get(projectName)?.has(idx.lineageId)) continue;
      this.markMissing(projectName, idx);
      this.project(projectName).set(idx.lineageId, idx);
      added = true;
    }
    return added;
  }

  relabel(from: string, to: string): void {
    if (from === to) return;
    const src = this.indexes.get(from);
    this.dropCache(from);
    if (!src) return;
    this.indexes.delete(from);
    const dest = this.project(to);
    for (const [k, idx] of src) {
      if (dest.has(k)) continue;
      idx.projectName = to;
      dest.set(k, idx);
    }
  }

  private markMissing(projectName: string, idx: SessionLedgerIndex): void {
    const file = this.filePath(projectName, idx.lineageId);
    if (!file || !fs.existsSync(file)) idx.missing = true;
    else delete idx.missing;
  }

  private dropCache(projectName: string): void {
    for (const lineageId of this.indexes.get(projectName)?.keys() ?? []) {
      this.cache.delete(this.cacheKey(projectName, lineageId));
    }
  }

  /** (K-d) 프로젝트당 계보 상한 — 오래 안 움직인 것부터, 살아 있는·닫아 둔 탭의 계보는 밀지 않는다. 파일은 휴지통으로. */
  private trimLineages(projectName: string, _now: number): boolean {
    const m = this.indexes.get(projectName);
    if (!m || m.size <= SESSION_LEDGERS_MAX_PER_PROJECT) return false;
    const live = this.liveLineages?.() ?? new Set<string>();
    const victims = [...m.values()].filter((i) => !live.has(i.lineageId)).sort((a, b) => a.updatedAt - b.updatedAt);
    let over = m.size - SESSION_LEDGERS_MAX_PER_PROJECT;
    let changed = false;
    for (const v of victims) {
      if (over <= 0) break;
      if (!this.retireLineage(projectName, v.lineageId)) continue;
      over -= 1;
      changed = true;
    }
    return changed;
  }

  /** 계보 하나를 걷는다 — 파일은 휴지통으로, 못 옮기면 색인도 남긴다(못 옮긴 것을 잊으면 그게 손실이다). */
  private retireLineage(projectName: string, lineageId: string): boolean {
    const file = this.filePath(projectName, lineageId);
    if (file && fs.existsSync(file) && !this.deps.trash(projectName, file)) return false;
    this.indexes.get(projectName)?.delete(lineageId);
    this.cache.delete(this.cacheKey(projectName, lineageId));
    return true;
  }

  /**
   * 보존 한 바퀴(부팅 정리 · 보존 설정 변경) — 나이 · 계보 수 · 묘비 걷기. 묘비·밀린 줄을 디스크에서 실제로 걷는 것은 **여기서만**
   * (`atomicWriteFileSync` 로 다시 쓴다). 도는 중에 다시 쓰면 그 사이 붙은 줄과 경쟁한다.
   */
  applyRetention(days: number, now: number = Date.now()): boolean {
    const live = this.liveLineages?.() ?? new Set<string>();
    let changed = false;
    for (const [projectName, m] of [...this.indexes]) {
      for (const idx of [...m.values()]) {
        this.markMissing(projectName, idx);
        if (!live.has(idx.lineageId) && isExpiredByDays(idx.updatedAt, days, now)) {
          if (this.retireLineage(projectName, idx.lineageId)) changed = true;
          continue;
        }
        if (!idx.missing && this.compact(projectName, idx)) changed = true;
      }
      if (this.trimLineages(projectName, now)) changed = true;
      if (m.size === 0) this.indexes.delete(projectName);
    }
    return changed;
  }

  /** 지운 줄·밀린 줄·고침 연산을 걷어 살아 있는 줄만 남긴다. 걷을 것이 없으면 쓰지 않는다. */
  private compact(projectName: string, idx: SessionLedgerIndex): boolean {
    const file = this.filePath(projectName, idx.lineageId);
    if (!file) return false;
    this.cache.delete(this.cacheKey(projectName, idx.lineageId)); // 바깥에서 바뀌었을 수 있다 — 디스크로 다시 접는다
    const f = this.folded(projectName, idx.lineageId);
    const keep = [...f.entries.values()].filter((e) => !e.deletedAt);
    if (f.ops <= keep.length) return false;
    const lines = keep.map((e) => JSON.stringify({
      op: 'add', id: e.id, kind: e.kind, text: e.text, at: e.at, origin: e.origin,
      ...(e.pinned ? { pinned: true } : {}),
      ...(e.truncated ? { truncated: true } : {}),
      ...(e.editedAt ? { editedAt: e.editedAt } : {}),
    } satisfies LedgerOp));
    const body = lines.length > 0 ? `${lines.join('\n')}\n` : '';
    try {
      atomicWriteFileSync(file, body);
    } catch (err) {
      this.log(`[ledger] compact failed: ${file}`, err);
      return false;
    }
    const next = emptyFolded();
    for (const e of keep) next.entries.set(e.id, e);
    // 걷힌 id 도 "본 적 있다"로 남긴다 — 되돌아온 같은 명령이 새 줄로 서지 않게.
    for (const id of f.seen) next.seen.add(id);
    next.ops = keep.length;
    this.cache.set(this.cacheKey(projectName, idx.lineageId), next);
    idx.fileBytes = Buffer.byteLength(body, 'utf8');
    this.refreshCounts(idx, next, idx.updatedAt);
    return true;
  }
}
