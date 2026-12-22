/**
 * §5.26 (L) — 되찾기 창구. 에이전트가 **자기 탭의 계보**(교대 칸·`/clear` 칸·장부가 가리키는 세션)의 옛 대화록에서 낱말로 원문을 찾는다.
 * 읽는 파일은 서버가 계보에서 짓는 경로뿐이다 — 요청은 경로를 줄 수 없고, `sessionId` 도 계보 안의 것만 받는다.
 * 무거운 일(읽기·찾기·발췌)은 전부 워커(`sessionRecallWorker`)에서 한다. 질의·답은 로그에 남기지 않는다.
 */
import type { SessionLedgerEntry, SubAgent } from '@vibisual/shared';
import {
  SESSION_RECALL_EXCERPT_CHARS,
  SESSION_RECALL_MAX_HITS,
  SESSION_RECALL_QUERY_MAX_CHARS,
  SESSION_RECALL_REPLY_MAX_CHARS,
  SESSION_RECALL_SCAN_BUDGET_BYTES,
  SESSION_RECALL_TERMS_MAX,
  SESSION_RECALL_TIMEOUT_MS,
  SESSION_RECALL_TOOL_RESULT_CHARS,
} from '@vibisual/shared';
import { recallFoldTerm } from '@vibisual/compute';
import { resolveLedgerLineage } from './sessionLedger.js';
import { stripTranscriptTags } from './transcriptPlainText.js';
import {
  requestRecallAround,
  requestRecallFull,
  requestRecallScan,
  type RecallAroundReply,
  type RecallFullReply,
  type RecallRecord,
  type RecallScanJob,
  type RecallScanReply,
} from './sessionRecallWorker.js';

export type RecallQuery = { kind: 'terms'; terms: string[] } | { kind: 'directive'; id: string };

const DIRECTIVE_PREFIX = 'directive:';
/** `directive:` 원문 앞뒤를 읽는 창 — 앞은 직전 한두 줄이면 되고, 뒤는 그 지시 줄(조립본이라 길 수 있다)을 담아야 한다. */
const DIRECTIVE_BEFORE_BYTES = 64 * 1024;
const DIRECTIVE_AFTER_BYTES = 1024 * 1024;
const DIRECTIVE_RECORDS = 3;
/** 잘린 줄의 원문 줄을 알아보는 앞부분 길이 — 조립본 안에서도 한 자리로 정해질 만큼. */
const DIRECTIVE_PREFIX_CHARS = 200;
/** 원문 전문 한 조각 — 머리·커서 줄을 더해도 답 상한(`SESSION_RECALL_REPLY_MAX_CHARS`) 안에 든다. */
const DIRECTIVE_FULL_CHUNK_CHARS = 10_000;
/** 원문 위치 뒤에서 원문 줄을 찾아볼 줄 수(앞에 첨부·시스템 줄이 낄 수 있다). */
const DIRECTIVE_FULL_RECORDS = 16;
const MB = 1024 * 1024;

export function parseRecallQuery(raw: unknown): RecallQuery | { error: string } {
  const q = typeof raw === 'string' ? raw.trim() : '';
  if (!q) return { error: 'query required — 찾을 낱말을 공백으로 갈라 준다' };
  if (q.length > SESSION_RECALL_QUERY_MAX_CHARS) return { error: `query too long — ${SESSION_RECALL_QUERY_MAX_CHARS}자까지` };
  if (q.startsWith(DIRECTIVE_PREFIX)) {
    const id = q.slice(DIRECTIVE_PREFIX.length).trim();
    return id ? { kind: 'directive', id } : { error: 'directive:<줄 id> 의 id 가 비었다' };
  }
  const terms = [...new Set(q.split(/\s+/).filter(Boolean))];
  if (terms.length > SESSION_RECALL_TERMS_MAX) return { error: `too many terms — 낱말은 ${SESSION_RECALL_TERMS_MAX}개까지` };
  return { kind: 'terms', terms };
}

/** 대화록 바이트에서 찾을 꼴 — JSON 문자열 안에 적힌 모양(따옴표·역슬래시 이스케이프)으로 바꾼 뒤 ASCII 를 접는다. */
export function recallRawTerm(term: string): Uint8Array {
  return recallFoldTerm(JSON.stringify(term).slice(1, -1));
}

export function recallTextTerm(term: string): string {
  return term.replace(/[A-Z]/g, (c) => c.toLowerCase());
}

interface RecallCursor { s: string; o: number }

export function encodeRecallCursor(c: RecallCursor): string {
  return Buffer.from(JSON.stringify({ v: 1, s: c.s, o: c.o }), 'utf8').toString('base64url');
}

export function decodeRecallCursor(raw: unknown): RecallCursor | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const o = JSON.parse(Buffer.from(raw.trim(), 'base64url').toString('utf8')) as { v?: unknown; s?: unknown; o?: unknown };
    if (o.v !== 1 || typeof o.s !== 'string' || !o.s || typeof o.o !== 'number' || !Number.isSafeInteger(o.o) || o.o < 0) return null;
    return { s: o.s, o: o.o };
  } catch {
    return null;
  }
}

/** `directive:` 이어 읽기 커서 — 검색 커서(v1)와 꼴이 달라 서로 넘겨도 거절된다. */
export function encodeDirectiveCursor(c: { id: string; o: number }): string {
  return Buffer.from(JSON.stringify({ v: 2, d: c.id, o: c.o }), 'utf8').toString('base64url');
}

export function decodeDirectiveCursor(raw: unknown): { id: string; o: number } | null {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  try {
    const o = JSON.parse(Buffer.from(raw.trim(), 'base64url').toString('utf8')) as { v?: unknown; d?: unknown; o?: unknown };
    if (o.v !== 2 || typeof o.d !== 'string' || !o.d || typeof o.o !== 'number' || !Number.isSafeInteger(o.o) || o.o < 0) return null;
    return { id: o.d, o: o.o };
  } catch {
    return null;
  }
}

export interface RecallLineageSession { sessionId: string; transcriptPath?: string }

/**
 * 계보의 세션들(최신부터): 지금 세션 → 교대 중인 옛 세션 → 계보 칸(최신부터) → 장부 줄이 가리키는 세션(부활로 물려받은 계보).
 * 장부는 그 계보의 기록이라 남의 탭 세션이 섞이지 않는다.
 */
export function recallLineageSessions(
  sub: Pick<SubAgent, 'sessionId' | 'rolloverFrom' | 'sessionLineage'>,
  ledger: readonly SessionLedgerEntry[],
): RecallLineageSession[] {
  const out: RecallLineageSession[] = [];
  const seen = new Set<string>();
  const add = (sessionId: string | undefined, transcriptPath?: string): void => {
    if (!sessionId || seen.has(sessionId)) return;
    seen.add(sessionId);
    out.push({ sessionId, ...(transcriptPath ? { transcriptPath } : {}) });
  };
  add(sub.sessionId);
  add(sub.rolloverFrom?.sessionId, sub.rolloverFrom?.transcriptPath);
  for (const hop of [...(sub.sessionLineage ?? [])].reverse()) add(hop.sessionId, hop.transcriptPath);
  for (const e of [...ledger].sort((a, b) => b.at - a.at)) add(e.origin.sessionId);
  return out;
}

export interface RecallLocated { sessionId: string; path?: string; bytes?: number; mirrored?: boolean }

export interface SessionRecallDeps {
  getSub(id: string): SubAgent | undefined;
  projectNameOf(agentId: string): string | undefined;
  ledger(projectName: string, lineageId: string): SessionLedgerEntry[];
  locate(projectName: string, sessionId: string, given?: string): RecallLocated;
  scan?: (job: Omit<RecallScanJob, 'kind'>) => Promise<RecallScanReply | null>;
  around?: typeof requestRecallAround;
  full?: typeof requestRecallFull;
}

export interface RecallAnswer { status: number; text: string }

const WHO_LABEL: Record<RecallRecord['who'], string> = { user: '사용자', assistant: '모델', tool: '도구 결과', summary: '압축 요약' };

function when(at: string): string {
  if (!at) return '시각 모름';
  const m = /^(\d{4}-\d{2}-\d{2})T(\d{2}:\d{2})/.exec(at);
  return m ? `${m[1]} ${m[2]}${at.endsWith('Z') ? ' UTC' : ''}` : at;
}

function plain(excerpt: string): string {
  return stripTranscriptTags(excerpt).replace(/\n{3,}/g, '\n\n').trim();
}

function recordBlock(n: number, sessionId: string, r: RecallRecord, mirrored: boolean): string {
  return `[${n}] 세션 ${sessionId.slice(0, 8)} · ${when(r.at)} · ${WHO_LABEL[r.who]}${mirrored ? ' · 금고 사본' : ''} · ${r.offset}바이트 줄\n${plain(r.excerpt)}`;
}

const UNAVAILABLE = '되찾기 불가 — 지금은 기록을 훑을 수 없다(스캔 워커를 띄우지 못했거나 시한 안에 답하지 못했다). 잠시 뒤 다시 부르거나, 필요하면 사용자에게 알려라.';

export class SessionRecallService {
  /** 세션(탭)당 동시 질의 하나 — 뒤엣것은 기다리지 않고 "이미 찾는 중"으로 답한다. */
  private readonly busy = new Set<string>();

  constructor(private readonly deps: SessionRecallDeps) {}

  isBusy(subAgentId: string): boolean {
    return this.busy.has(subAgentId);
  }

  async recall(body: unknown): Promise<RecallAnswer> {
    const b = (body ?? {}) as { agentId?: unknown; subAgentId?: unknown; query?: unknown; cursor?: unknown; sessionId?: unknown };
    const agentId = typeof b.agentId === 'string' ? b.agentId : '';
    const subAgentId = typeof b.subAgentId === 'string' ? b.subAgentId : '';
    const sub = subAgentId ? this.deps.getSub(subAgentId) : undefined;
    if (!agentId || !sub || sub.parentAgentId !== agentId) return { status: 404, text: 'unknown session — 규칙에 적힌 agentId/subAgentId 를 그대로 써라' };
    const projectName = this.deps.projectNameOf(agentId);
    if (!projectName) return { status: 404, text: 'this agent has no project' };
    const query = parseRecallQuery(b.query);
    if ('error' in query) return { status: 400, text: query.error };
    if (this.busy.has(sub.id)) return { status: 409, text: '이미 찾는 중 — 앞 질의의 답을 받은 뒤 다시 불러라' };
    this.busy.add(sub.id);
    try {
      const lineageId = resolveLedgerLineage(sub, sub.sessionId ?? '');
      const ledger = this.deps.ledger(projectName, lineageId);
      let sessions = recallLineageSessions(sub, ledger);
      if (b.sessionId !== undefined) {
        const only = typeof b.sessionId === 'string' ? sessions.find((s) => s.sessionId === b.sessionId) : undefined;
        if (!only) return { status: 403, text: '그 sessionId 는 이 탭의 계보가 아니다 — 자기 계보의 기록만 읽을 수 있다' };
        sessions = [only];
      }
      if (query.kind === 'directive') return await this.directive(projectName, query.id, ledger, sessions, b.cursor);
      return await this.search(projectName, query.terms, sessions, b.cursor);
    } finally {
      this.busy.delete(sub.id);
    }
  }

  private async search(projectName: string, terms: string[], sessions: RecallLineageSession[], rawCursor: unknown): Promise<RecallAnswer> {
    const located = sessions.map((s) => this.deps.locate(projectName, s.sessionId, s.transcriptPath));
    const files = located.filter((f): f is RecallLocated & { path: string } => Boolean(f.path));
    const missing = located.filter((f) => !f.path).map((f) => f.sessionId);
    let startIndex = 0;
    let startOffset: number | undefined;
    if (rawCursor !== undefined && rawCursor !== null && rawCursor !== '') {
      const c = decodeRecallCursor(rawCursor);
      const at = c ? files.findIndex((f) => f.sessionId === c.s) : -1;
      if (!c || at < 0) return { status: 400, text: 'cursor 가 이 계보의 것이 아니거나 망가졌다 — cursor 없이 처음부터 다시 불러라' };
      startIndex = at;
      startOffset = c.o;
    }
    const reply = files.length === 0
      ? { hits: [], next: null, scannedBytes: 0, unreadable: [], engine: 'native' as const }
      : await (this.deps.scan ?? requestRecallScan)({
        files: files.map((f) => ({ sessionId: f.sessionId, path: f.path })),
        startIndex,
        ...(startOffset !== undefined ? { startOffset } : {}),
        rawTerms: terms.map(recallRawTerm),
        textTerms: terms.map(recallTextTerm),
        maxHits: SESSION_RECALL_MAX_HITS,
        budgetBytes: SESSION_RECALL_SCAN_BUDGET_BYTES,
        timeoutMs: SESSION_RECALL_TIMEOUT_MS,
        excerptChars: SESSION_RECALL_EXCERPT_CHARS,
        toolResultChars: SESSION_RECALL_TOOL_RESULT_CHARS,
      });
    if (!reply) return { status: 503, text: UNAVAILABLE };
    return { status: 200, text: formatSearchReply(terms, files, missing, reply) };
  }

  private async directive(
    projectName: string, id: string, ledger: readonly SessionLedgerEntry[], sessions: RecallLineageSession[], rawCursor: unknown,
  ): Promise<RecallAnswer> {
    const entry = ledger.find((e) => e.id === id && !e.deletedAt);
    if (!entry) return { status: 404, text: `장부에 ${id} 줄이 없다(지워졌거나 다른 계보의 줄이다)` };
    let from = 0;
    if (rawCursor !== undefined && rawCursor !== null && rawCursor !== '') {
      const c = decodeDirectiveCursor(rawCursor);
      if (!c || c.id !== entry.id) return { status: 400, text: 'cursor 가 이 장부 줄의 것이 아니거나 망가졌다 — cursor 없이 처음부터 다시 불러라' };
      from = c.o;
    }
    const origin = entry.origin;
    const own = origin.sessionId ? sessions.find((s) => s.sessionId === origin.sessionId) : undefined;
    const file = own && typeof origin.offset === 'number' ? this.deps.locate(projectName, own.sessionId, own.transcriptPath) : undefined;
    // 상한에 잘린 줄 — 장부에는 앞부분뿐이라 대화록 그 자리의 원문 줄에서 전문을 조각으로 읽는다(cursor 로 이어 읽기).
    if (entry.truncated && own && file?.path && typeof origin.offset === 'number') {
      const prefix = entry.text.trimStart().slice(0, DIRECTIVE_PREFIX_CHARS);
      const got: RecallFullReply | null = prefix ? await (this.deps.full ?? requestRecallFull)({
        path: file.path,
        offset: origin.offset,
        prefix,
        from,
        maxChars: DIRECTIVE_FULL_CHUNK_CHARS,
        maxRecords: DIRECTIVE_FULL_RECORDS,
        budgetBytes: SESSION_RECALL_SCAN_BUDGET_BYTES,
      }, SESSION_RECALL_TIMEOUT_MS) : { found: false };
      if (!got) return { status: 503, text: UNAVAILABLE };
      if (got.found) {
        const end = Math.min(got.total, from + got.text.length);
        const head = `# 장부 줄 ${entry.id} — 원문 전문 ${from + 1}~${end}자 / 전체 ${got.total}자 · 세션 ${own.sessionId.slice(0, 8)} ${got.lineOffset}바이트 줄${file.mirrored ? ' · 금고 사본' : ''}`;
        const foot = end < got.total
          ? `---\ncursor: ${encodeDirectiveCursor({ id: entry.id, o: end })} · 남은 ${got.total - end}자 — 이어 읽으려면 같은 query 에 이 cursor 를 넘겨라.`
          : '---\ncursor: 없음 — 원문 끝까지 읽었다(조립된 턴이면 끝에 첨부 경로 같은 꼬리가 붙어 있을 수 있다).';
        return { status: 200, text: clip([head, got.text, foot].join('\n')) };
      }
      if (from > 0) return { status: 404, text: '원문 줄을 다시 찾지 못했다 — cursor 없이 처음부터 다시 불러라' };
    }
    const lines = [`# 장부 줄 ${entry.id} — 원문 전문${entry.truncated ? ' (장부에는 앞부분만 적혀 있고, 대화록에서 원문 줄을 찾지 못했다 — 아래 원문 위치를 직접 읽어라)' : ''}`, entry.text];
    if (!own || typeof origin.offset !== 'number' || !file) {
      lines.push('- 원문 위치: 기록되지 않았다(세션이 정해지기 전에 적힌 줄).');
      return { status: 200, text: clip(lines.join('\n')) };
    }
    if (!file.path) {
      lines.push(`- 원문 위치: 세션 ${own.sessionId.slice(0, 8)} ${origin.offset}바이트 — 이 구간 기록 없음(원본·금고 사본 모두 없다).`);
      return { status: 200, text: clip(lines.join('\n')) };
    }
    const near: RecallAroundReply | null = await (this.deps.around ?? requestRecallAround)({
      path: file.path,
      offset: origin.offset,
      beforeBytes: DIRECTIVE_BEFORE_BYTES,
      afterBytes: DIRECTIVE_AFTER_BYTES,
      maxRecords: DIRECTIVE_RECORDS,
      excerptChars: Math.floor(SESSION_RECALL_REPLY_MAX_CHARS / 4),
      toolResultChars: SESSION_RECALL_TOOL_RESULT_CHARS,
    }, SESSION_RECALL_TIMEOUT_MS);
    lines.push('', `## 원문 위치 앞뒤 — 세션 ${own.sessionId.slice(0, 8)} ${origin.offset}바이트`);
    if (!near) lines.push(UNAVAILABLE);
    else if (near.records.length === 0) lines.push('- 그 자리에서 읽을 줄이 없다.');
    else near.records.forEach((r, i) => lines.push(recordBlock(i + 1, own.sessionId, r, Boolean(file.mirrored))));
    return { status: 200, text: clip(lines.join('\n')) };
  }
}

function clip(text: string): string {
  return text.length > SESSION_RECALL_REPLY_MAX_CHARS ? `${text.slice(0, SESSION_RECALL_REPLY_MAX_CHARS - 1)}…` : text;
}

/** 끝 줄은 늘 커서와 아직 안 훑은 양 — 다 못 훑었는데 "없다"고 말하지 않는다. */
export function formatSearchReply(
  terms: readonly string[],
  files: readonly (RecallLocated & { path: string })[],
  missing: readonly string[],
  reply: RecallScanReply,
): string {
  const remaining = reply.next
    ? reply.next.offset + files.slice(reply.next.index + 1).reduce((n, f) => n + (f.bytes ?? 0), 0)
    : 0;
  const head = `# 되찾기 「${terms.join(' ')}」 — ${reply.hits.length}건 (최신부터)`;
  const footer = (next: { index: number; offset: number } | null, left: number): string => {
    if (!next) return '---\ncursor: 없음 — 이 계보의 기록을 끝까지 훑었다.';
    const f = files[next.index];
    const cursor = f ? encodeRecallCursor({ s: f.sessionId, o: next.offset }) : '';
    return `---\ncursor: ${cursor} · 아직 안 훑은 ${(left / MB).toFixed(1)}MB — 더 이전을 찾으려면 같은 query 에 이 cursor 를 넘겨라.`;
  };
  const notes: string[] = [];
  for (const sid of missing) notes.push(`- 세션 ${sid.slice(0, 8)}: 이 구간 기록 없음(원본·금고 사본 모두 없다).`);
  for (const i of reply.unreadable) if (files[i]) notes.push(`- 세션 ${files[i]!.sessionId.slice(0, 8)}: 기록을 열지 못했다.`);
  if (reply.hits.length === 0) notes.push(reply.next ? '- 여기까지는 맞는 줄이 없다 — 아직 다 훑지 못했다.' : '- 맞는 줄이 없다.');

  const blocks: string[] = [];
  let used = head.length + notes.join('\n').length + footer(reply.next, remaining).length + 8;
  let next = reply.next;
  let left = remaining;
  for (let i = 0; i < reply.hits.length; i++) {
    const h = reply.hits[i]!;
    const f = files[h.fileIndex];
    const block = recordBlock(i + 1, f?.sessionId ?? '', h, Boolean(f?.mirrored));
    if (used + block.length + 2 > SESSION_RECALL_REPLY_MAX_CHARS && blocks.length > 0) {
      // 답 상한 — 싣지 못한 줄부터 다시 찾게 커서를 마지막으로 실은 줄로 당긴다.
      const last = reply.hits[i - 1]!;
      next = { index: last.fileIndex, offset: last.offset };
      left = last.offset + files.slice(last.fileIndex + 1).reduce((n, x) => n + (x.bytes ?? 0), 0);
      break;
    }
    blocks.push(block);
    used += block.length + 2;
  }
  return clip([head, ...notes, ...(blocks.length > 0 ? ['', blocks.join('\n\n')] : []), '', footer(next, left)].join('\n'));
}
