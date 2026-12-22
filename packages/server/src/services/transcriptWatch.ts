/**
 * §9 (D) — 방송·압축 감시·비용 스윕이 읽는 대화 기록의 게이지와 턴. 부르는 쪽은 지난 답을 바로 받고, 읽기는 워커가 한다.
 * 달라졌을 때만 `onTranscriptChange` 로 알린다. 지금 이 순간의 답이 필요하면 `readContextInfo`·`readSessionTokenData` 를 쓴다.
 */
import fs from 'node:fs';
import { JSONL_SCAN_CHUNK_BYTES, isPlaceholderModelId, type AgentEvent, type TurnTokenUsage } from '@vibisual/shared';
import { logger } from '../logger.js';
import { BackgroundWorker, workerSource } from './backgroundWorker.js';
import {
  contextInfoOf, followUserMessages, readContextInfo, readSessionTokenData, readUserMessagesByPath, transcriptPathAt, type AgentContextInfo,
} from './sessionDiscovery.js';
import { TranscriptIndex } from './transcriptIndex.js';
import { createFileLineScanner, createTranscriptFeeders, type ContextCounts } from './transcriptScanCore.js';

const TRANSCRIPT_WATCH = {
  /** 같은 기록을 이 간격보다 자주 다시 확인하지 않는다(ms). */
  askMs: 1_000,
  /** 대화 줄은 이 간격으로만 다시 확인한다(ms) — 버블 옆 목록이라 게이지만큼 급하지 않다. */
  messagesAskMs: 5_000,
  /** 처음 보는 작은 기록은 그 자리에서 읽어 준다 — 창마다 이만큼만. 나머지는 워커가 채운다. */
  coldWindowMs: 200,
  coldMaxCount: 16,
  coldMaxBytes: 64 * 1024,
  maxFiles: 4_096,
  /** 워커가 턴을 들고 있는 총량. 넘으면 오래 안 물은 기록부터 버린다(다시 물으면 처음부터 읽는다). */
  workerMaxTurns: 200_000,
} as const;

/** 받는 쪽이 이미 가진 답의 판본 — 파일이 그대로면 다시 싣지 않는다. */
interface Stamp { size: number; mtimeMs: number }
interface ScanAsk {
  path: string;
  context?: Stamp;
  turns?: Stamp & { gen: number; count: number };
}
interface ScanAnswer extends Stamp {
  path: string;
  /** 파일이 없다. */
  gone?: true;
  context?: ContextCounts;
  /** `from` 앞은 받는 쪽이 이미 가진 것이고, `tail` 은 아직 안 끝난 마지막 줄의 턴이다. */
  turns?: { gen: number; from: number; added: TurnTokenUsage[]; tail: TurnTokenUsage | null };
}

/** 크기·시각이 그대로면 답에 싣지 않는다. 줄었으면 처음부터, 늘었으면 이어서 읽는다 — `readContextInfo`·`scanTokenState` 와 같은 규칙. */
const scanWorker = new BackgroundWorker<ScanAsk[], ScanAnswer[]>('transcriptWatch', () => workerSource(`
const scanLines = (${createFileLineScanner.toString()})(fs, ${JSONL_SCAN_CHUNK_BYTES});
const feeders = (${createTranscriptFeeders.toString()})(${isPlaceholderModelId.toString()});
const contexts = new Map();
const tokens = new Map();
let heldTurns = 0;
let nextGen = 1;
function follow(state, path, st, feed) {
  const r = scanLines(path, state.parsed, st.size, (line) => { feed(state, line); });
  state.parsed = r.nextOffset; state.tail = r.pendingTail; state.size = st.size; state.mtimeMs = st.mtimeMs;
}
function current(map, path, st, create, feed) {
  let state = map.get(path);
  if (state && st.size < state.parsed) state = undefined;
  if (!state) state = create();
  map.delete(path); map.set(path, state);
  if (state.size !== st.size || state.mtimeMs !== st.mtimeMs) follow(state, path, st, feed);
  return state;
}
const newContext = () => ({ size: -1, mtimeMs: -1, parsed: 0, tail: '', cumIn: 0, cumOut: 0, lastModel: null, lastContextUsed: 0, firstContextUsed: 0 });
const newTokens = () => ({ size: -1, mtimeMs: -1, parsed: 0, tail: '', turns: [], meta: feeders.createSessionMeta(), gen: nextGen++ });
function contextOf(path, st) {
  const s = current(contexts, path, st, newContext, feeders.feedContextLine);
  if (contexts.size > ${TRANSCRIPT_WATCH.maxFiles}) contexts.delete(contexts.keys().next().value);
  const view = { cumIn: s.cumIn, cumOut: s.cumOut, lastModel: s.lastModel, lastContextUsed: s.lastContextUsed, firstContextUsed: s.firstContextUsed };
  if (s.tail) feeders.feedContextLine(view, s.tail);
  return view;
}
function turnsOf(path, have, st) {
  heldTurns -= tokens.get(path) ? tokens.get(path).turns.length : 0;
  const s = current(tokens, path, st, newTokens, feeders.feedTokenLine);
  heldTurns += s.turns.length;
  while (heldTurns > ${TRANSCRIPT_WATCH.workerMaxTurns} && tokens.size > 1) {
    const [oldest, old] = tokens.entries().next().value;
    tokens.delete(oldest); heldTurns -= old.turns.length;
  }
  const from = have.gen === s.gen ? Math.min(have.count, s.turns.length) : 0;
  let tail = null;
  if (s.tail) {
    const view = { turns: new Array(s.turns.length), meta: feeders.createSessionMeta() };
    feeders.feedTokenLine(view, s.tail);
    if (view.turns.length > s.turns.length) tail = view.turns[s.turns.length];
  }
  return { gen: s.gen, from, added: s.turns.slice(from), tail };
}
function handle(asks) {
  const out = [];
  for (const { path, context, turns } of asks) {
    let st;
    try { st = fs.statSync(path, { throwIfNoEntry: false }); } catch { st = undefined; }
    if (!st) { contexts.delete(path); out.push({ path, gone: true, size: -1, mtimeMs: -1 }); continue; }
    const stale = (have) => have !== undefined && (have.size !== st.size || have.mtimeMs !== st.mtimeMs);
    const answer = { path, size: st.size, mtimeMs: st.mtimeMs };
    if (stale(context)) answer.context = contextOf(path, st);
    if (stale(turns)) answer.turns = turnsOf(path, turns, st);
    if (answer.context || answer.turns) out.push(answer);
  }
  return out;
}
`));

const NEVER: Stamp = { size: -1, mtimeMs: -1 };

interface Watched {
  /** 게이지. `null` 이면 아직 모르거나 파일이 없다. */
  context: ContextCounts | null;
  contextAt: Stamp;
  contextAskedAt: number;
  /** 턴 — 비용 스윕이 물은 기록만 든다. `null` 이면 아직 못 받았다. */
  turns: TurnTokenUsage[] | null;
  tail: TurnTokenUsage | null;
  gen: number;
  turnsAt: Stamp;
  turnsAskedAt: number;
  /** 색인엔 있는데 열어 보니 없었다. */
  gone: boolean;
}

export interface TranscriptChange { context: boolean; turns: boolean; messages: boolean }

const watched = new Map<string, Watched>();
const queue = new Map<string, { context: boolean; turns: boolean }>();
const listeners = new Set<(change: TranscriptChange) => void>();
let inFlight: Promise<void> | null = null;

/** 대화 줄 — 마지막으로 읽은 판본과 그 답. */
interface WatchedMessages { at: Stamp; askedAt: number; events: AgentEvent[] }
const messages = new Map<string, WatchedMessages>();
const messageQueue = new Set<string>();
let messagesInFlight: Promise<void> | null = null;

interface ColdBudget { since: number; count: number }
const coldContext: ColdBudget = { since: 0, count: 0 };
const coldMessages: ColdBudget = { since: 0, count: 0 };

function notify(change: TranscriptChange): void {
  for (const fn of listeners) {
    try { fn(change); } catch (err) { logger.debug('[transcript-watch] listener failed', err); }
  }
}

const index = new TranscriptIndex(() => notify({ context: true, turns: false, messages: true }));

/** 게이지·턴·대화 줄이 바뀌었을 때 부를 길을 건다. 돌려준 함수가 걷는다. */
export function onTranscriptChange(fn: (change: TranscriptChange) => void): () => void {
  listeners.add(fn);
  return () => { listeners.delete(fn); };
}

function watchedOf(jsonlPath: string): Watched {
  let w = watched.get(jsonlPath);
  if (!w) {
    if (watched.size >= TRANSCRIPT_WATCH.maxFiles) watched.clear();
    w = {
      context: null, contextAt: NEVER, contextAskedAt: 0,
      turns: null, tail: null, gen: 0, turnsAt: NEVER, turnsAskedAt: 0, gone: false,
    };
    watched.set(jsonlPath, w);
  }
  return w;
}

function ask(jsonlPath: string, w: Watched, what: 'context' | 'turns'): void {
  const now = Date.now();
  const askedAt = what === 'context' ? w.contextAskedAt : w.turnsAskedAt;
  if (askedAt !== 0 && Math.abs(now - askedAt) < TRANSCRIPT_WATCH.askMs) return;
  if (what === 'context') w.contextAskedAt = now;
  else w.turnsAskedAt = now;
  const waiting = queue.get(jsonlPath) ?? { context: false, turns: false };
  waiting[what] = true;
  queue.set(jsonlPath, waiting);
  inFlight ??= Promise.resolve().then(drain).finally(() => { inFlight = null; });
}

async function drain(): Promise<void> {
  while (queue.size > 0) {
    const asks: ScanAsk[] = [];
    for (const [jsonlPath, want] of queue) {
      const w = watchedOf(jsonlPath);
      asks.push({
        path: jsonlPath,
        ...(want.context ? { context: w.contextAt } : {}),
        ...(want.turns ? { turns: { ...w.turnsAt, gen: w.gen, count: w.turns?.length ?? 0 } } : {}),
      });
    }
    queue.clear();
    const answers = await scanWorker.request(asks);
    if (!answers) return; // 워커 고장 — 다음 물음부터 메인 길로 간다(`usable`).
    const change: TranscriptChange = { context: false, turns: false, messages: false };
    for (const a of answers) apply(a, change);
    if (change.context || change.turns) notify(change);
  }
}

/** 답 하나를 앉히고, 보일 것이 달라진 축을 `change` 에 적는다. */
function apply(a: ScanAnswer, change: TranscriptChange): void {
  const w = watchedOf(a.path);
  if (a.gone) {
    if (w.context) change.context = true;
    Object.assign(w, { context: null, contextAt: NEVER, turns: null, tail: null, gen: 0, turnsAt: NEVER, gone: true });
    return;
  }
  w.gone = false;
  const at: Stamp = { size: a.size, mtimeMs: a.mtimeMs };
  if (a.context) {
    const before = w.context;
    const c = a.context;
    if (!before || before.cumIn !== c.cumIn || before.cumOut !== c.cumOut
      || before.lastModel !== c.lastModel || before.lastContextUsed !== c.lastContextUsed) change.context = true;
    w.context = c;
    w.contextAt = at;
  }
  if (a.turns) {
    const { gen, from, added, tail } = a.turns;
    if (w.turns === null || gen !== w.gen || added.length > 0 || (tail === null) !== (w.tail === null)) change.turns = true;
    w.turns = from === 0 ? added : added.length > 0 ? [...(w.turns ?? []).slice(0, from), ...added] : w.turns;
    w.tail = tail;
    w.gen = gen;
    w.turnsAt = at;
  }
}

/** 처음 보는 작은 기록을 지금 읽어도 되면 그 판본 — 창마다 개수로 묶는다. */
function coldStamp(jsonlPath: string, cold: ColdBudget): Stamp | null {
  const now = Date.now();
  if (Math.abs(now - cold.since) >= TRANSCRIPT_WATCH.coldWindowMs) Object.assign(cold, { since: now, count: 0 });
  if (cold.count >= TRANSCRIPT_WATCH.coldMaxCount) return null;
  cold.count += 1;
  try {
    const st = fs.statSync(jsonlPath, { throwIfNoEntry: false });
    return st && st.size <= TRANSCRIPT_WATCH.coldMaxBytes ? { size: st.size, mtimeMs: st.mtimeMs } : null;
  } catch {
    return null;
  }
}

/** 세션 기록의 자리. 어디에도 없으면 `null`. 주기 스윕용 — 갓 생긴 기록은 다음 물음에 잡힌다. */
export function locateTranscript(cwd: string, sessionId: string): string | null {
  return index.locate(cwd, sessionId);
}

/** 되찾기 스윕용 — cwd 자리는 지금 확인하고(새 기록은 거기 생긴다), 딴 폴더에 있는 것은 색인이 답한다. 메인 스레드를 세우지 않는다. */
export async function locateTranscriptNow(cwd: string, sessionId: string): Promise<string | null> {
  const direct = transcriptPathAt(cwd, sessionId);
  const there = await fs.promises.access(direct).then(() => true, () => false);
  return there ? direct : index.locate(cwd, sessionId);
}

/** 세션의 문맥 게이지 — 지난 답. 기록이 없거나 아직 못 읽었으면 `null`(읽히면 알린다). */
export function peekContextInfo(cwd: string, sessionId: string): AgentContextInfo | null {
  const jsonlPath = index.locate(cwd, sessionId);
  if (!jsonlPath) return null;
  if (!scanWorker.usable) return readContextInfo(cwd, sessionId);
  const w = watchedOf(jsonlPath);
  if (w.contextAskedAt === 0) {
    const at = coldStamp(jsonlPath, coldContext);
    const info = at ? readContextInfo(cwd, sessionId) : null;
    if (at && info) {
      w.contextAt = at;
      w.context = {
        cumIn: info.cumulativeInputTokens, cumOut: info.cumulativeOutputTokens,
        lastModel: info.modelName, lastContextUsed: info.contextUsed, firstContextUsed: info.firstContextUsed,
      };
    }
  }
  ask(jsonlPath, w, 'context');
  return w.context ? contextInfoOf(w.context) : null;
}

/** 세션 기록의 마지막으로 본 크기(바이트). 없거나 아직 모르면 `null`. */
export function peekTranscriptBytes(cwd: string, sessionId: string): number | null {
  const jsonlPath = index.locate(cwd, sessionId);
  const size = jsonlPath ? watched.get(jsonlPath)?.contextAt.size : undefined;
  return size !== undefined && size >= 0 ? size : null;
}

/** 세션의 턴 전부 — 지난 답. 기록이 없으면 `null`, 아직 읽는 중이면 `undefined`("측정 없음"으로 적지 마라). */
export function peekSessionTurns(cwd: string, sessionId: string): TurnTokenUsage[] | null | undefined {
  const jsonlPath = index.locate(cwd, sessionId);
  if (!jsonlPath) return null;
  if (!scanWorker.usable) return readSessionTokenData(cwd, sessionId)?.turns ?? null;
  const w = watchedOf(jsonlPath);
  ask(jsonlPath, w, 'turns');
  if (w.gone) return null;
  if (w.turns === null) return undefined;
  return w.tail ? [...w.turns, w.tail] : w.turns;
}

/** 세션의 대화 줄(최신순) — 지난 답의 사본. 기록이 없거나 아직 못 읽었으면 빈 배열(읽히면 알린다). */
export function peekUserMessages(cwd: string, sessionId: string): AgentEvent[] {
  const jsonlPath = index.locate(cwd, sessionId);
  if (!jsonlPath) return [];
  const now = Date.now();
  let w = messages.get(jsonlPath);
  if (!w) {
    const at = coldStamp(jsonlPath, coldMessages);
    w = at ? { at, askedAt: now, events: readUserMessagesByPath(jsonlPath) } : { at: NEVER, askedAt: 0, events: [] };
    if (messages.size >= TRANSCRIPT_WATCH.maxFiles) messages.clear();
    messages.set(jsonlPath, w);
  }
  if (w.askedAt === 0 || Math.abs(now - w.askedAt) >= TRANSCRIPT_WATCH.messagesAskMs) {
    w.askedAt = now;
    messageQueue.add(jsonlPath);
    messagesInFlight ??= Promise.resolve().then(drainMessages).finally(() => { messagesInFlight = null; });
  }
  return w.events.map((e) => ({ ...e }));
}

/** 한 번에 하나씩 — 큰 기록 여럿이 같은 틱에 몰리지 않는다. */
async function drainMessages(): Promise<void> {
  let changed = false;
  for (const jsonlPath of messageQueue) {
    messageQueue.delete(jsonlPath);
    const w = messages.get(jsonlPath);
    if (!w) continue;
    try {
      const next = await followUserMessages(jsonlPath, w.at);
      if (!next) continue;
      Object.assign(w, { at: { size: next.size, mtimeMs: next.mtimeMs }, events: next.events });
      changed = true;
    } catch (err) {
      logger.debug('[transcript-watch] message read failed', err);
    }
  }
  if (changed) notify({ context: false, turns: false, messages: true });
}

/** 걸어 둔 읽기가 다 끝날 때까지(시험용). */
export async function transcriptWatchSettled(): Promise<void> {
  await index.settled();
  while (inFlight ?? messagesInFlight) await Promise.all([inFlight, messagesInFlight]);
}

/** 시험용 — 기억을 전부 비운다. */
export function resetTranscriptWatchForTest(): void {
  watched.clear();
  queue.clear();
  messages.clear();
  messageQueue.clear();
  index.reset();
  for (const cold of [coldContext, coldMessages]) Object.assign(cold, { since: 0, count: 0 });
}

export function stopTranscriptWatch(): void {
  scanWorker.stop();
}
