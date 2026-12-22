/**
 * §5.26 (L) ② — 되찾기 스캔 워커. 대화록은 수백 MB 일 수 있고 서버는 Electron 메인과 한 몸이라(§3.7) 읽기·찾기·발췌를 전부 여기서 한다.
 * 요청마다 워커 하나를 띄우고 답·시한 뒤 내린다 — 드문 호출이라 상주시킬 까닭이 없고, 시한을 넘긴 스캔을 확실히 끊을 수 있다.
 * 워커를 못 띄우면 `null` — 호출자는 메인에서 대신 훑지 않고 "되찾기 불가"로 답한다.
 */
import { Worker } from 'node:worker_threads';
import { getComputeModule } from '@vibisual/compute';
import { JSONL_SCAN_CHUNK_BYTES } from '@vibisual/shared';
import { logger } from '../logger.js';

export interface RecallScanFile { sessionId: string; path: string }

export interface RecallScanJob {
  kind: 'scan';
  /** 최신부터. 경로는 서버가 계보에서 지은 것만. */
  files: RecallScanFile[];
  /** 이어 찾기 — 이 파일의 [0, startOffset) 부터 거꾸로. 없으면 첫 파일 끝에서. */
  startIndex: number;
  startOffset?: number;
  /** 대화록 바이트에서 찾을 꼴(JSON 이스케이프 + ASCII 소문자). */
  rawTerms: Uint8Array[];
  /** 풀어 낸 평문에서 다시 확인할 꼴(ASCII 소문자). */
  textTerms: string[];
  maxHits: number;
  budgetBytes: number;
  timeoutMs: number;
  excerptChars: number;
  toolResultChars: number;
}

export interface RecallAroundJob {
  kind: 'around';
  path: string;
  offset: number;
  beforeBytes: number;
  afterBytes: number;
  maxRecords: number;
  excerptChars: number;
  toolResultChars: number;
}

export interface RecallRecord {
  fileIndex: number;
  /** 그 줄이 시작하는 바이트(파일 절대). */
  offset: number;
  who: 'user' | 'assistant' | 'tool' | 'summary';
  at: string;
  excerpt: string;
}

export interface RecallScanReply {
  hits: RecallRecord[];
  /** 아직 안 훑은 자리. `null` 이면 계보를 다 훑었다. */
  next: { index: number; offset: number } | null;
  scannedBytes: number;
  /** 열지 못한 파일 번호. */
  unreadable: number[];
  engine: 'wasm' | 'native';
}

export interface RecallAroundReply { records: RecallRecord[] }

/** §5.26 (L) ① `directive:` — 상한에 잘린 장부 줄의 원문 전문을 대화록 그 자리 사용자 줄에서 조각으로 읽는다. */
export interface RecallFullJob {
  kind: 'full';
  path: string;
  /** 장부 줄의 원문 위치(적는 순간 대화록 크기 — 그 지시는 이 뒤에 붙었다). */
  offset: number;
  /** 장부에 적힌 앞부분 — 원문 줄을 알아보고 그 안의 시작 자리를 찾는다(조립본이면 앞말 뒤에 있다). */
  prefix: string;
  /** 원문 전문 안에서 이 글자부터. */
  from: number;
  maxChars: number;
  /** 원문 위치 뒤에서 살펴볼 줄 수. */
  maxRecords: number;
  /** 한 줄을 읽는 상한(이보다 긴 줄이면 못 찾음). */
  budgetBytes: number;
}

export type RecallFullReply = { found: false } | { found: true; total: number; text: string; lineOffset: number; at: string };

/** 소스는 문자열로 띄운다 — `checkpointFingerprintWorker` 와 같은 이유(번들·asar 에서 별도 청크 경로를 풀지 않는다). Rust 모듈은 `workerData` 로 복제해 넘긴다. */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const CHUNK = workerData.chunkBytes;
let wasm = null;
function rust() {
  if (wasm) return wasm;
  const exp = new WebAssembly.Instance(workerData.module, {}).exports;
  if (exp.compute_api_version() !== 1) throw new Error('Unsupported Rust compute ABI');
  return (wasm = exp);
}
function scanRust(hay, terms, cap) {
  const w = rust();
  const endsBytes = terms.length * 4;
  let termBytes = 0; for (const t of terms) termBytes += t.length;
  const inBytes = endsBytes + hay.length + termBytes, outBytes = Math.max(8, cap * 8);
  const inPtr = w.compute_alloc(inBytes);
  if (!inPtr) throw new Error('Rust compute input allocation failed');
  let outPtr = 0;
  try {
    outPtr = w.compute_alloc(outBytes);
    if (!outPtr) throw new Error('Rust compute output allocation failed');
    const ends = new Uint32Array(w.memory.buffer, inPtr, terms.length);
    let e = 0; terms.forEach((t, k) => { e += t.length; ends[k] = e; });
    const heap = new Uint8Array(w.memory.buffer);
    const hayPtr = inPtr + endsBytes, termsPtr = hayPtr + hay.length;
    heap.set(hay, hayPtr);
    let at = termsPtr; for (const t of terms) { heap.set(t, at); at += t.length; }
    const total = w.recall_scan(hayPtr, hay.length, termsPtr, inPtr, terms.length, outPtr, cap) >>> 0;
    return { total, ranges: new Uint32Array(w.memory.buffer, outPtr, Math.min(total, cap) * 2).slice() };
  } finally {
    if (outPtr) w.compute_dealloc(outPtr, outBytes);
    w.compute_dealloc(inPtr, inBytes);
  }
}
// ASCII 글자가 없는 낱말은 접을 것이 없다 — 네이티브 indexOf 가 Rust 보다 빠르다(09-performance §5.26 (L)).
function scanNative(hay, terms, cap) {
  let anchor = 0;
  for (let k = 1; k < terms.length; k++) if (terms[k].length > terms[anchor].length) anchor = k;
  const ring = new Uint32Array(cap * 2);
  let total = 0, pos = 0;
  const len = hay.length;
  while (pos < len) {
    const at = hay.indexOf(terms[anchor], pos);
    if (at < 0) break;
    const nl = at === 0 ? -1 : hay.lastIndexOf(10, at - 1);
    const lineStart = nl < pos ? pos : nl + 1;
    const after = hay.indexOf(10, at + terms[anchor].length);
    const lineEnd = after < 0 ? len : after;
    let all = true;
    const line = terms.length > 1 ? hay.subarray(lineStart, lineEnd) : null;
    for (let k = 0; k < terms.length && all; k++) {
      if (k !== anchor) all = line.indexOf(terms[k]) >= 0;
    }
    if (all) { if (cap > 0) { const s = total % cap; ring[s * 2] = lineStart; ring[s * 2 + 1] = lineEnd; } total++; }
    pos = lineEnd + 1;
  }
  const kept = Math.min(total, cap), first = total > cap ? total % cap : 0;
  const ranges = new Uint32Array(kept * 2);
  for (let i = 0; i < kept; i++) { const s = (first + i) % Math.max(cap, 1); ranges[i * 2] = ring[s * 2]; ranges[i * 2 + 1] = ring[s * 2 + 1]; }
  return { total, ranges };
}
const foldText = (s) => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));
function blockText(c) {
  if (typeof c === 'string') return c;
  if (!Array.isArray(c)) return '';
  return c.map((x) => typeof x === 'string' ? x : (x && x.type === 'text' && typeof x.text === 'string' ? x.text : '')).filter(Boolean).join('\\n');
}
// 문자열 값은 풀어 적는다 — JSON 으로 다시 감싸면 따옴표·역슬래시가 이스케이프돼 질의 낱말과 어긋난다.
function toolInput(input) {
  if (!input || typeof input !== 'object') return typeof input === 'string' ? input : '';
  return Object.entries(input).map(([k, v]) => k + '=' + (typeof v === 'string' ? v : JSON.stringify(v))).join(' ');
}
function extract(line, toolMax) {
  let o;
  try { o = JSON.parse(line); } catch { return null; }
  if (!o || (o.type !== 'user' && o.type !== 'assistant') || !o.message) return null;
  let who = o.type;
  const parts = [];
  const content = o.message.content;
  if (typeof content === 'string') parts.push(content);
  else if (Array.isArray(content)) for (const b of content) {
    if (!b || typeof b !== 'object') continue;
    if (b.type === 'text' && typeof b.text === 'string') parts.push(b.text);
    else if (b.type === 'tool_use') parts.push('[도구 ' + (b.name || '') + '] ' + toolInput(b.input));
    else if (b.type === 'tool_result') {
      who = 'tool';
      const t = blockText(b.content);
      parts.push('[도구 결과] ' + (t.length > toolMax ? t.slice(0, toolMax) + '…' : t));
    }
  }
  if (o.isCompactSummary === true) who = 'summary';
  const text = parts.join('\\n').trim();
  if (!text) return null;
  return { who, at: typeof o.timestamp === 'string' ? o.timestamp : '', text };
}
function excerpt(text, at, max) {
  if (text.length <= max) return text;
  const start = Math.max(0, Math.min(text.length - max, at - Math.floor(max / 3)));
  return (start > 0 ? '…' : '') + text.slice(start, start + max) + (start + max < text.length ? '…' : '');
}
function readRange(fd, from, end) {
  const buf = Buffer.allocUnsafe(end - from);
  let got = 0;
  while (got < buf.length) { const n = fs.readSync(fd, buf, got, buf.length - got, from + got); if (n <= 0) break; got += n; }
  return got === buf.length ? buf : buf.subarray(0, got);
}
function scan(job) {
  const deadline = Date.now() + job.timeoutMs;
  const hasLetter = job.rawTerms.some((t) => t.some((b) => b >= 0x61 && b <= 0x7a));
  const engine = hasLetter ? 'wasm' : 'native';
  const terms = job.rawTerms.map((t) => Buffer.from(t));
  const finder = hasLetter ? scanRust : scanNative;
  const hits = [], unreadable = [];
  let scanned = 0;
  const CAP = 64;
  for (let i = job.startIndex; i < job.files.length; i++) {
    let fd = null;
    try {
      fd = fs.openSync(job.files[i].path, 'r');
      const size = fs.fstatSync(fd).size;
      let end = i === job.startIndex && typeof job.startOffset === 'number' ? Math.min(job.startOffset, size) : size;
      while (end > 0) {
        if (scanned >= job.budgetBytes || Date.now() >= deadline) return { hits, next: { index: i, offset: end }, scannedBytes: scanned, unreadable, engine };
        let from = Math.max(0, end - CHUNK);
        let buf = readRange(fd, from, end);
        // 창 안에서 줄머리를 연 개행 — 창 끝 바이트의 개행은 \`end\` 자신의 줄머리라 세지 않는다(세면 창이 비어 제자리를 돈다).
        const lineHead = (b) => { const i = b.indexOf(10); return i >= 0 && i < b.length - 1 ? i : -1; };
        let nl = from === 0 ? -1 : lineHead(buf);
        // 덩어리보다 긴 줄 — 줄머리가 나올 때까지 창을 넓힌다(예산까지).
        while (from > 0 && nl < 0 && end - from < job.budgetBytes) {
          from = Math.max(0, end - (end - from) * 2);
          buf = readRange(fd, from, end);
          nl = from === 0 ? -1 : lineHead(buf);
        }
        scanned += buf.length;
        if (from > 0 && nl < 0) { end = from; continue; } // 예산보다 긴 한 줄은 건너뛴다.
        const head = from === 0 ? 0 : nl + 1;
        const region = buf.subarray(head);
        const base = from + head;
        const found = region.length > 0 ? finder(region, terms, CAP) : { total: 0, ranges: new Uint32Array(0) };
        for (let r = found.ranges.length - 2; r >= 0; r -= 2) {
          const s = found.ranges[r], e = found.ranges[r + 1];
          const rec = extract(region.subarray(s, e).toString('utf8'), job.toolResultChars);
          if (!rec) continue;
          const folded = foldText(rec.text);
          if (!job.textTerms.every((t) => folded.includes(t))) continue;
          hits.push({ fileIndex: i, offset: base + s, who: rec.who, at: rec.at, excerpt: excerpt(rec.text, folded.indexOf(job.textTerms[0]), job.excerptChars) });
          if (hits.length >= job.maxHits) return { hits, next: { index: i, offset: base + s }, scannedBytes: scanned, unreadable, engine };
        }
        end = found.total > CAP && found.ranges.length > 0 ? base + found.ranges[0] : base;
      }
    } catch {
      unreadable.push(i);
    } finally {
      if (fd !== null) try { fs.closeSync(fd); } catch {}
    }
  }
  return { hits, next: null, scannedBytes: scanned, unreadable, engine };
}
function around(job) {
  const records = [];
  let fd = null;
  try {
    fd = fs.openSync(job.path, 'r');
    const size = fs.fstatSync(fd).size;
    const from = Math.max(0, job.offset - job.beforeBytes), end = Math.min(size, job.offset + job.afterBytes);
    const buf = readRange(fd, from, end);
    let s = from === 0 ? 0 : buf.indexOf(10) + 1;
    if (from > 0 && s === 0) return { records };
    let before = null;
    while (s < buf.length && records.length < job.maxRecords) {
      const nl = buf.indexOf(10, s);
      if (nl < 0) break;
      const rec = extract(buf.subarray(s, nl).toString('utf8'), job.toolResultChars);
      if (rec) {
        const r = { fileIndex: 0, offset: from + s, who: rec.who, at: rec.at, excerpt: excerpt(rec.text, 0, job.excerptChars) };
        if (from + s < job.offset) before = r; else records.push(r);
      }
      s = nl + 1;
    }
    if (before) records.unshift(before);
  } catch {
    // 열지 못하면 빈 답 — 부르는 쪽이 "원문 기록 없음"으로 적는다.
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
  return { records };
}
// 원문 위치(그 순간 대화록 크기 = 줄머리)부터 사용자 줄을 차례로 풀어 장부 앞부분(prefix)이 든 첫 줄의 그 자리부터 끝까지를 [from, from+maxChars) 만 돌려준다.
function full(job) {
  let fd = null;
  try {
    fd = fs.openSync(job.path, 'r');
    const size = fs.fstatSync(fd).size;
    let s = job.offset;
    for (let n = 0; n < job.maxRecords && s < size; n++) {
      let win = Math.min(CHUNK, size - s);
      let buf = readRange(fd, s, s + win);
      let nl = buf.indexOf(10);
      while (nl < 0 && s + win < size && win < job.budgetBytes) {
        win = Math.min(size - s, win * 2, job.budgetBytes);
        buf = readRange(fd, s, s + win);
        nl = buf.indexOf(10);
      }
      if (nl < 0 && s + win < size) return { found: false };
      const line = nl < 0 ? buf : buf.subarray(0, nl);
      const rec = extract(line.toString('utf8'), 0);
      if (rec && rec.who === 'user') {
        const at = rec.text.indexOf(job.prefix);
        if (at >= 0) {
          const body = rec.text.slice(at);
          return { found: true, total: body.length, text: body.slice(job.from, job.from + job.maxChars), lineOffset: s, at: rec.at };
        }
      }
      s += line.length + 1;
    }
  } catch {
    // 열지 못하면 못 찾음 — 부르는 쪽이 장부 앞부분과 위치만 준다.
  } finally {
    if (fd !== null) try { fs.closeSync(fd); } catch {}
  }
  return { found: false };
}
parentPort.once('message', (job) => {
  try {
    parentPort.postMessage({ ok: true, reply: job.kind === 'around' ? around(job) : job.kind === 'full' ? full(job) : scan(job) });
  } catch (err) {
    parentPort.postMessage({ ok: false, error: String((err && err.message) || err) });
  }
});
`;

interface WorkerAnswer { ok: boolean; reply?: unknown; error?: string }

/** 시한 뒤 이만큼 더 기다리고 끊는다 — 워커가 시한을 지키지 못한 경우(한 번의 큰 읽기가 붙잡은 경우)의 안전망. */
const HARD_STOP_GRACE_MS = 5_000;

let moduleOverride: WebAssembly.Module | null = null;
/** 시험용 — 실제 빌드 산출물 대신 같은 모듈을 넘긴다. */
export function setRecallWasmModuleForTest(m: WebAssembly.Module | null): void { moduleOverride = m; }

function runJob<T>(job: RecallScanJob | RecallAroundJob | RecallFullJob, timeoutMs: number): Promise<T | null> {
  let worker: Worker;
  try {
    worker = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: { module: moduleOverride ?? getComputeModule(), chunkBytes: JSONL_SCAN_CHUNK_BYTES },
    });
  } catch (err) {
    logger.warn(`sessionRecallWorker: failed to start (${err instanceof Error ? err.message : String(err)}) — recall unavailable`);
    return Promise.resolve(null);
  }
  return new Promise<T | null>((resolve) => {
    let settled = false;
    const finish = (value: T | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      void worker.terminate().catch(() => { /* 이미 내려감 */ });
      resolve(value);
    };
    const timer = setTimeout(() => {
      logger.warn('sessionRecallWorker: worker missed its deadline — stopped');
      finish(null);
    }, timeoutMs + HARD_STOP_GRACE_MS);
    worker.once('message', (msg: WorkerAnswer) => {
      if (msg.ok) finish(msg.reply as T);
      else {
        logger.warn(`sessionRecallWorker: scan failed (${msg.error ?? 'unknown'})`);
        finish(null);
      }
    });
    worker.once('error', (err: Error) => {
      logger.warn(`sessionRecallWorker: worker error (${err.message})`);
      finish(null);
    });
    worker.once('exit', () => finish(null));
    try {
      worker.postMessage(job);
    } catch (err) {
      logger.warn(`sessionRecallWorker: post failed (${err instanceof Error ? err.message : String(err)})`);
      finish(null);
    }
  });
}

/** `null` = 워커를 쓸 수 없었다(띄우기 실패·오류·시한 초과). */
export function requestRecallScan(job: Omit<RecallScanJob, 'kind'>): Promise<RecallScanReply | null> {
  return runJob<RecallScanReply>({ kind: 'scan', ...job }, job.timeoutMs);
}

export function requestRecallAround(job: Omit<RecallAroundJob, 'kind'>, timeoutMs: number): Promise<RecallAroundReply | null> {
  return runJob<RecallAroundReply>({ kind: 'around', ...job }, timeoutMs);
}

export function requestRecallFull(job: Omit<RecallFullJob, 'kind'>, timeoutMs: number): Promise<RecallFullReply | null> {
  return runJob<RecallFullReply>({ kind: 'full', ...job }, timeoutMs);
}
