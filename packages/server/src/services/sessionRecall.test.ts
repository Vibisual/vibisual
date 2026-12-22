/**
 * §5.26 (L) — 되찾기 창구: 계보 밖 기록은 못 읽고, 최신부터 커서·예산으로 끊어 훑고, 원본이 없으면 미러를 읽는다.
 * 스캔은 실제 워커(Rust/WASM · 네이티브 indexOf)를 띄워 확인한다.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { SessionLedgerEntry, SubAgent } from '@vibisual/shared';
import { SESSION_RECALL_MAX_HITS, SESSION_RECALL_REPLY_MAX_CHARS, SESSION_RECALL_TERMS_MAX } from '@vibisual/shared';
import {
  SessionRecallService,
  decodeRecallCursor,
  encodeDirectiveCursor,
  encodeRecallCursor,
  parseRecallQuery,
  recallLineageSessions,
  recallRawTerm,
  recallTextTerm,
  type RecallLocated,
  type SessionRecallDeps,
} from './sessionRecall.js';
import { requestRecallScan, type RecallScanJob } from './sessionRecallWorker.js';
import { ProjectGraph } from './projectGraph.js';

const NOW_SID = 'aaaaaaaa-0000-4000-8000-000000000001';
const OLD_SID = 'bbbbbbbb-0000-4000-8000-000000000002';
const FOREIGN_SID = 'cccccccc-0000-4000-8000-000000000003';

let root: string;
beforeEach(() => { root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-recall-'))); });
afterEach(() => { try { fs.rmSync(root, { recursive: true, force: true }); } catch { /* 임시 폴더 정리 실패는 결과가 아니다 */ } });

const user = (text: string, i = 0): string => JSON.stringify({ type: 'user', timestamp: `2026-12-0${1 + (i % 9)}T10:00:00.000Z`, message: { role: 'user', content: text } });
const assistant = (text: string, tool?: { name: string; input: unknown }): string => JSON.stringify({
  type: 'assistant', timestamp: '2026-12-01T10:01:00.000Z',
  message: { role: 'assistant', content: [{ type: 'text', text }, ...(tool ? [{ type: 'tool_use', name: tool.name, input: tool.input }] : [])] },
});
const toolResult = (text: string): string => JSON.stringify({ type: 'user', timestamp: '2026-12-01T10:02:00.000Z', message: { role: 'user', content: [{ type: 'tool_result', content: text }] } });

function write(name: string, lines: string[]): string {
  const p = path.join(root, name);
  fs.writeFileSync(p, lines.map((l) => `${l}\n`).join(''), 'utf8');
  return p;
}

function sub(over: Partial<SubAgent> = {}): SubAgent {
  return { id: 'sub-1', parentAgentId: 'agent-1', sessionId: NOW_SID, ...over } as SubAgent;
}

function service(files: Record<string, string>, over: Partial<SessionRecallDeps> & { subAgent?: SubAgent; entries?: SessionLedgerEntry[] } = {}): SessionRecallService {
  const s = over.subAgent ?? sub({ sessionLineage: [{ sessionId: OLD_SID, endedAt: 1, reason: 'rollover' }] });
  return new SessionRecallService({
    getSub: (id) => (id === s.id ? s : undefined),
    projectNameOf: (agentId) => (agentId === s.parentAgentId ? 'proj' : undefined),
    ledger: () => over.entries ?? [],
    locate: (_p, sid): RecallLocated => {
      const p = files[sid];
      return p && fs.existsSync(p) ? { sessionId: sid, path: p, bytes: fs.statSync(p).size } : { sessionId: sid };
    },
    ...over,
  });
}

const body = (query: string, extra: Record<string, unknown> = {}) => ({ agentId: 'agent-1', subAgentId: 'sub-1', query, ...extra });

describe('parseRecallQuery · cursor', () => {
  it('limits terms and length, and recognises directive ids', () => {
    expect(parseRecallQuery('  ')).toHaveProperty('error');
    expect(parseRecallQuery('a '.repeat(SESSION_RECALL_TERMS_MAX + 1))).toEqual({ kind: 'terms', terms: ['a'] });
    expect(parseRecallQuery(Array.from({ length: SESSION_RECALL_TERMS_MAX + 1 }, (_, i) => `w${i}`).join(' '))).toHaveProperty('error');
    expect(parseRecallQuery('x'.repeat(201))).toHaveProperty('error');
    expect(parseRecallQuery('directive:cmd:42')).toEqual({ kind: 'directive', id: 'cmd:42' });
  });

  it('round-trips the cursor and rejects junk', () => {
    expect(decodeRecallCursor(encodeRecallCursor({ s: NOW_SID, o: 123 }))).toEqual({ s: NOW_SID, o: 123 });
    expect(decodeRecallCursor('not-a-cursor')).toBeNull();
    expect(decodeRecallCursor(Buffer.from(JSON.stringify({ v: 1, s: 'x', o: -1 })).toString('base64url'))).toBeNull();
  });

  it('builds byte terms in the JSON-escaped, ASCII-folded form', () => {
    expect(Buffer.from(recallRawTerm('Say "Hi"')).toString()).toBe('say \\"hi\\"');
    expect(Buffer.from(recallRawTerm('세션ABC')).toString()).toBe('세션abc');
    expect(recallTextTerm('ÀBc')).toBe('Àbc');
  });
});

describe('lineage scope', () => {
  it('orders the lineage newest first and adds sessions the ledger points to', () => {
    const s = sub({
      sessionId: '',
      rolloverFrom: { sessionId: OLD_SID, markerId: 'm', transcriptPath: '/t/old.jsonl', at: 1 },
      sessionLineage: [{ sessionId: 'h1', endedAt: 1, reason: 'clear' }, { sessionId: 'h2', endedAt: 2, reason: 'rollover', transcriptPath: '/t/h2.jsonl' }],
    });
    const ledger = [{ id: 'cmd:1', at: 5, origin: { sessionId: 'inherited', at: 5, via: 'queue' } }] as SessionLedgerEntry[];
    expect(recallLineageSessions(s, ledger)).toEqual([
      { sessionId: OLD_SID, transcriptPath: '/t/old.jsonl' },
      { sessionId: 'h2', transcriptPath: '/t/h2.jsonl' },
      { sessionId: 'h1' },
      { sessionId: 'inherited' },
    ]);
  });

  it('refuses a sessionId outside the tab lineage without scanning anything', async () => {
    const foreign = write('foreign.jsonl', [user('secret plan')]);
    let scanned = 0;
    const svc = service({ [NOW_SID]: write('now.jsonl', [user('hello')]), [FOREIGN_SID]: foreign }, {
      scan: async () => { scanned++; return null; },
    });
    const out = await svc.recall(body('secret', { sessionId: FOREIGN_SID }));
    expect(out.status).toBe(403);
    expect(out.text).not.toContain('secret plan');
    expect(scanned).toBe(0);
  });

  it('refuses a body whose agent does not own the tab', async () => {
    const svc = service({ [NOW_SID]: write('now.jsonl', [user('hello')]) });
    expect((await svc.recall({ ...body('hello'), agentId: 'agent-2' })).status).toBe(404);
  });

  it('answers "already searching" instead of queueing a second query from the same tab', async () => {
    let release: () => void = () => {};
    const svc = service({ [NOW_SID]: write('now.jsonl', [user('hello')]) }, {
      scan: () => new Promise((resolve) => { release = () => resolve({ hits: [], next: null, scannedBytes: 0, unreadable: [], engine: 'native' }); }),
    });
    const first = svc.recall(body('hello'));
    await new Promise((r) => setTimeout(r, 0));
    expect((await svc.recall(body('hello'))).status).toBe(409);
    release();
    expect((await first).status).toBe(200);
    expect(svc.isBusy('sub-1')).toBe(false);
  });

  it('says recall is unavailable when the worker cannot run (no main-thread fallback)', async () => {
    const svc = service({ [NOW_SID]: write('now.jsonl', [user('hello')]) }, { scan: async () => null });
    const out = await svc.recall(body('hello'));
    expect(out.status).toBe(503);
    expect(out.text).toContain('되찾기 불가');
  });
});

describe('scan through the worker', () => {
  it('finds lines newest first across the lineage, case-folded, Hangul and non-BMP intact', async () => {
    const old = write('old.jsonl', [user('Rollover 계획 😀 처음'), assistant('nothing here')]);
    const now = write('now.jsonl', [user('rollover 계획 😀 두번째', 1), assistant('ROLLOVER 계획 😀 답', { name: 'Bash', input: { command: 'echo "quoted"' } })]);
    const out = await service({ [NOW_SID]: now, [OLD_SID]: old }).recall(body('rollover 계획 😀'));
    expect(out.status).toBe(200);
    const order = ['답', '두번째', '처음'].map((w) => out.text.indexOf(w));
    expect(order.every((n) => n > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(out.text).toContain('세션 bbbbbbbb');
    expect(out.text).toMatch(/cursor: 없음/);
    const quoted = await service({ [NOW_SID]: now, [OLD_SID]: old }).recall(body('"quoted"'));
    expect(quoted.text).toContain('[1] 세션 aaaaaaaa');
  });

  it('only searches the first part of a tool result body', async () => {
    const now = write('now.jsonl', [toolResult(`${'x'.repeat(400)} needleword`), toolResult('needleword early')]);
    const out = await service({ [NOW_SID]: now }).recall(body('needleword'));
    expect(out.text).toContain('— 1건');
    expect(out.text).toContain('도구 결과');
  });

  it('stops at the hit cap with a cursor that resumes exactly where it stopped', async () => {
    const lines = Array.from({ length: 20 }, (_, i) => user(`marker item-${String(i).padStart(2, '0')}`));
    const now = write('now.jsonl', lines);
    const svc = service({ [NOW_SID]: now });
    const first = await svc.recall(body('marker'));
    const cursor = /cursor: (\S+) ·/.exec(first.text)?.[1];
    expect(cursor).toBeTruthy();
    expect(first.text).toContain(`— ${SESSION_RECALL_MAX_HITS}건`);
    expect(first.text).toContain('item-19');
    const seen = new Set<string>();
    let text = first.text;
    let cur: string | undefined = cursor;
    for (let round = 0; round < 5; round++) {
      for (const m of text.matchAll(/item-(\d\d)/g)) {
        expect(seen.has(m[1]!)).toBe(false);
        seen.add(m[1]!);
      }
      if (!cur) break;
      text = (await svc.recall(body('marker', { cursor: cur }))).text;
      cur = /cursor: (\S+) ·/.exec(text)?.[1];
    }
    expect(seen.size).toBe(20);
  });

  it('rejects a cursor from another lineage', async () => {
    const svc = service({ [NOW_SID]: write('now.jsonl', [user('a')]) });
    const out = await svc.recall(body('a', { cursor: encodeRecallCursor({ s: FOREIGN_SID, o: 10 }) }));
    expect(out.status).toBe(400);
  });

  it('returns a cursor and the unscanned amount when the byte budget runs out', async () => {
    const filler = Array.from({ length: 3000 }, (_, i) => user(`filler line ${i} ${'z'.repeat(900)}`));
    const now = write('now.jsonl', [user('target alpha'), ...filler]);
    const small = (job: Omit<RecallScanJob, 'kind'>) => requestRecallScan({ ...job, budgetBytes: 1 });
    const out = await service({ [NOW_SID]: now }, { scan: small }).recall(body('target'));
    expect(out.text).toContain('아직 다 훑지 못했다');
    expect(out.text).toMatch(/아직 안 훑은 \d+\.\dMB/);
  });

  it('handles lines straddling chunk boundaries and a line longer than one chunk', async () => {
    const big = 'q'.repeat(1_300_000);
    const filler = Array.from({ length: 1500 }, (_, i) => user(`pad ${i} ${'p'.repeat(1000)}`));
    const now = write('now.jsonl', [user(`edge 한글 앞 ${big} 끝`), ...filler.slice(0, 700), user('edge 한글 가운데'), ...filler.slice(700)]);
    const out = await service({ [NOW_SID]: now }).recall(body('edge 한글'));
    expect(out.text).toContain('— 2건');
    expect(out.text).toContain('가운데');
  });

  it('agrees with a plain line-by-line reference on both engines', async () => {
    const words = ['Alpha', 'beta', '세션', '장부', '😀', 'GAMMA'];
    let seed = 3;
    const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
    const texts = Array.from({ length: 300 }, () => Array.from({ length: 1 + rnd(4) }, () => words[rnd(words.length)]).join(' '));
    const file = write('ref.jsonl', texts.map((t) => user(t)));
    for (const terms of [['alpha', '세션'], ['세션', '장부'], ['😀'], ['GAMMA', 'beta', '장부']]) {
      const reply = await requestRecallScan({
        files: [{ sessionId: NOW_SID, path: file }], startIndex: 0,
        rawTerms: terms.map(recallRawTerm), textTerms: terms.map(recallTextTerm),
        maxHits: 1000, budgetBytes: 1 << 30, timeoutMs: 20_000, excerptChars: 1200, toolResultChars: 300,
      });
      expect(reply).not.toBeNull();
      expect(reply!.engine).toBe(terms.some((t) => /[A-Za-z]/.test(t)) ? 'wasm' : 'native');
      const expected = texts.map((t, i) => ({ t, i })).filter(({ t }) => terms.every((w) => recallTextTerm(t).includes(recallTextTerm(w)))).map(({ t }) => t).reverse();
      expect(reply!.hits.map((h) => h.excerpt)).toEqual(expected);
    }
  });
});

describe('directive:<id>', () => {
  it('returns the ledger text in full and the transcript lines around its origin', async () => {
    const before = [user('earlier talk'), assistant('reply before')].map((l) => `${l}\n`).join('');
    const offset = Buffer.byteLength(before);
    const now = write('now.jsonl', [user('earlier talk'), assistant('reply before'), user('FULL directive original text'), assistant('reply after')]);
    const ledger = [{ id: 'cmd:9', lineageId: 'sub-1', kind: 'directive', text: 'FULL directive', at: 1, origin: { sessionId: NOW_SID, offset, at: 1, via: 'queue' } }] as SessionLedgerEntry[];
    const out = await service({ [NOW_SID]: now }, { entries: ledger }).recall(body('directive:cmd:9'));
    expect(out.status).toBe(200);
    expect(out.text).toContain('FULL directive');
    expect(out.text).toContain('reply before');
    expect(out.text).toContain('FULL directive original text');
    expect(out.text.indexOf('reply before')).toBeLessThan(out.text.indexOf('original text'));
    expect((await service({ [NOW_SID]: now }, { entries: ledger }).recall(body('directive:cmd:404'))).status).toBe(404);
  });

  it('상한에 잘린 줄은 대화록 원문 줄에서 전문을 조각으로 읽고 cursor 로 끝까지 잇는다', async () => {
    // 지시 원문은 조립본 안(앞말 뒤)에 있고 장부 상한보다 길다. 끝 표지가 장부 사본에는 없다.
    const original = `${'가나다라마바사 '.repeat(2500)}END-OF-ORIGINAL`;
    const before = `${user('earlier talk')}\n`;
    const offset = Buffer.byteLength(before);
    const now = write('now.jsonl', [user('earlier talk'), toolResult('noise'), user(`# 앞말\n규칙들\n\n${original}`), assistant('reply after')]);
    const kept = original.slice(0, 8000);
    const ledger = [{ id: 'cmd:42', lineageId: 'sub-1', kind: 'directive', text: kept, at: 1, truncated: true, origin: { sessionId: NOW_SID, offset, at: 1, via: 'queue' } }] as SessionLedgerEntry[];
    const svc = service({ [NOW_SID]: now }, { entries: ledger });

    let got = '';
    let cursor: string | undefined;
    for (let page = 0; page < 10; page++) {
      const out = await svc.recall(body('directive:cmd:42', cursor ? { cursor } : {}));
      expect(out.status).toBe(200);
      expect(out.text.length).toBeLessThanOrEqual(SESSION_RECALL_REPLY_MAX_CHARS);
      const lines = out.text.split('\n');
      const foot = lines.findIndex((l) => l === '---');
      got += lines.slice(1, foot).join('\n');
      const m = /^cursor: (\S+) ·/.exec(lines[foot + 1] ?? '');
      if (!m) break;
      cursor = m[1];
    }
    expect(got).toBe(original);
    expect(got.endsWith('END-OF-ORIGINAL')).toBe(true);
  });

  it('잘린 줄의 원문 줄을 찾지 못하면 장부 앞부분과 원문 위치를 그대로 준다 · 남의 줄 cursor 는 거절', async () => {
    const now = write('now.jsonl', [user('전혀 다른 글'), assistant('reply')]);
    const ledger = [
      { id: 'cmd:1', lineageId: 'sub-1', kind: 'directive', text: '찾을 수 없는 앞부분', at: 1, truncated: true, origin: { sessionId: NOW_SID, offset: 0, at: 1, via: 'queue' } },
      { id: 'cmd:2', lineageId: 'sub-1', kind: 'directive', text: '다른 줄', at: 2, origin: { sessionId: NOW_SID, offset: 0, at: 2, via: 'queue' } },
    ] as SessionLedgerEntry[];
    const svc = service({ [NOW_SID]: now }, { entries: ledger });
    const out = await svc.recall(body('directive:cmd:1'));
    expect(out.status).toBe(200);
    expect(out.text).toContain('찾을 수 없는 앞부분');
    expect(out.text).toContain('원문 줄을 찾지 못했다');
    const foreign = encodeDirectiveCursor({ id: 'cmd:2', o: 10 });
    expect((await svc.recall(body('directive:cmd:1', { cursor: foreign }))).status).toBe(400);
    expect((await svc.recall(body('directive:cmd:1', { cursor: encodeRecallCursor({ s: NOW_SID, o: 1 }) }))).status).toBe(400);
  });
});

describe('mirror fallback (ProjectGraph.locateTranscript)', () => {
  it('reads the vault mirror when the original transcript is gone, and nothing outside the lineage', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(root).name;
    const original = write(`${OLD_SID}.jsonl`, [user('mirrored words')]);
    const vault = (graph.insurance as unknown as { insuranceVault: { mirrorTranscript(p: string, s: string, t: string): number | null } }).insuranceVault;
    expect(vault.mirrorTranscript(projectName, OLD_SID, original)).not.toBeNull();
    fs.rmSync(original);
    const at = graph.locateTranscript(projectName, OLD_SID, original);
    expect(at.mirrored).toBe(true);
    expect(fs.readFileSync(at.path!, 'utf8')).toContain('mirrored words');
    expect(graph.locateTranscript(projectName, FOREIGN_SID, path.join(root, 'nope.jsonl'))).toEqual({ sessionId: FOREIGN_SID });
  });
});
