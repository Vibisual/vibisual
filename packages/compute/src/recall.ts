import { withComputeMemory } from './runtime.js';

/** §5.26 (L) ② — 한 덩어리에서 낱말이 모두 든 줄. `ranges` 는 [start,end) 쌍(오름차순, 많으면 마지막 `cap` 줄만). */
export interface RecallScanResult {
  total: number;
  ranges: Uint32Array;
}

const encoder = new TextEncoder();

/** 낱말을 UTF-8 로 바꾸고 ASCII 만 소문자로 접는다 — 한글 등 다바이트는 0x80 이상이라 그대로 남는다. */
export function recallFoldTerm(term: string): Uint8Array {
  const bytes = encoder.encode(term);
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]!;
    if (b >= 0x41 && b <= 0x5a) bytes[i] = b + 0x20;
  }
  return bytes;
}

function checkTerms(terms: readonly Uint8Array[]): void {
  if (terms.length === 0 || terms.some((t) => t.length === 0)) throw new RangeError('Invalid recall terms');
}

/** Rust 커널. 덩어리는 복사해 넘긴다(입력은 바꾸지 않는다). */
export function recallScan(hay: Uint8Array, terms: readonly Uint8Array[], cap: number): RecallScanResult {
  checkTerms(terms);
  if (!Number.isSafeInteger(cap) || cap < 0) throw new RangeError('Invalid recall capacity');
  const endsBytes = terms.length * 4;
  const termBytes = terms.reduce((n, t) => n + t.length, 0);
  const inputBytes = endsBytes + hay.length + termBytes;
  return withComputeMemory(inputBytes, Math.max(8, cap * 8), (ctx, inputPtr, outputPtr) => {
    const ends = new Uint32Array(ctx.memory.buffer, inputPtr, terms.length);
    let end = 0;
    terms.forEach((t, k) => { end += t.length; ends[k] = end; });
    const hayPtr = inputPtr + endsBytes;
    const termsPtr = hayPtr + hay.length;
    const heap = new Uint8Array(ctx.memory.buffer);
    heap.set(hay, hayPtr);
    let at = termsPtr;
    for (const t of terms) { heap.set(t, at); at += t.length; }
    const total = ctx.exports.recall_scan(hayPtr, hay.length, termsPtr, inputPtr, terms.length, outputPtr, cap) >>> 0;
    const kept = Math.min(total, cap);
    return { total, ranges: new Uint32Array(ctx.memory.buffer, outputPtr, kept * 2).slice() };
  });
}

const FOLD = new Uint8Array(256).map((_, b) => (b >= 0x41 && b <= 0x5a ? b + 0x20 : b));

/** 참조 구현 — 같은 뜻을 접은 사본 + `Buffer.indexOf` 류(네이티브 `indexOf`)로. 대조 시험과 측정의 기준. */
export function recallScanReference(hay: Uint8Array, terms: readonly Uint8Array[], cap: number, scratch?: Uint8Array): RecallScanResult {
  checkTerms(terms);
  const folded = scratch && scratch.length >= hay.length ? scratch.subarray(0, hay.length) : new Uint8Array(hay.length);
  for (let i = 0; i < hay.length; i++) folded[i] = FOLD[hay[i]!]!;
  return recallScanFolded(folded, terms, cap);
}

/** 이미 접힌 덩어리에서 찾는다. `indexOf` 는 Node `Buffer` 면 네이티브, 아니면 바이트 비교로 같은 답을 낸다. */
export function recallScanFolded(folded: Uint8Array, terms: readonly Uint8Array[], cap: number): RecallScanResult {
  let anchor = 0;
  for (let k = 1; k < terms.length; k++) if (terms[k]!.length > terms[anchor]!.length) anchor = k;
  const ring = new Uint32Array(Math.max(cap, 0) * 2);
  let total = 0;
  let pos = 0;
  const len = folded.length;
  while (pos < len) {
    const at = indexOfBytes(folded, terms[anchor]!, pos, len);
    if (at < 0) break;
    const nl = folded.lastIndexOf(0x0a, at - 1);
    const lineStart = at === 0 || nl < pos ? pos : nl + 1;
    const after = folded.indexOf(0x0a, at + terms[anchor]!.length);
    const lineEnd = after < 0 ? len : after;
    let all = true;
    for (let k = 0; k < terms.length && all; k++) {
      if (k === anchor) continue;
      const hit = indexOfBytes(folded, terms[k]!, lineStart, lineEnd);
      all = hit >= 0;
    }
    if (all) {
      if (cap > 0) {
        const slot = total % cap;
        ring[slot * 2] = lineStart;
        ring[slot * 2 + 1] = lineEnd;
      }
      total += 1;
    }
    pos = lineEnd + 1;
  }
  const kept = Math.min(total, cap);
  const ranges = new Uint32Array(kept * 2);
  const first = total > cap ? total % cap : 0;
  for (let i = 0; i < kept; i++) {
    const slot = (first + i) % Math.max(cap, 1);
    ranges[i * 2] = ring[slot * 2]!;
    ranges[i * 2 + 1] = ring[slot * 2 + 1]!;
  }
  return { total, ranges };
}

type IndexOfCapable = Uint8Array & { indexOf(value: Uint8Array, byteOffset?: number): number };

function isNodeBuffer(a: Uint8Array): a is IndexOfCapable {
  const ctor = (a as { constructor?: { name?: string } }).constructor;
  return ctor?.name === 'Buffer';
}

function indexOfBytes(hay: Uint8Array, needle: Uint8Array, from: number, to: number): number {
  if (to - from < needle.length) return -1;
  if (isNodeBuffer(hay)) {
    const at = hay.indexOf(needle, from);
    return at >= 0 && at + needle.length <= to ? at : -1;
  }
  const last = to - needle.length;
  outer: for (let i = from; i <= last; i++) {
    for (let j = 0; j < needle.length; j++) if (hay[i + j] !== needle[j]) continue outer;
    return i;
  }
  return -1;
}
