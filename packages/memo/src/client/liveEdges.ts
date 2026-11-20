import { removeMemoImage } from '../memoImages.js';
import { blockAt, endRange, rangeOf, splitBlocks, type LiveBlock, type LiveRange } from './liveBlocks.js';
import { stripLead } from './richText.js';
import type { BodyCaret, BodyEdge } from './MemoBody.js';

/** 글자로 이을 수 없는 블록 — 서식 칸에서는 잇는 대신 그 블록으로 들어가거나(표·코드) 통째로 지운다(구분선). */
const solid = (block: LiveBlock | undefined): boolean => block?.kind === 'table' || block?.kind === 'code';

/** 블록 가장자리의 이동·줄바꿈 삭제. rich 는 서식 그대로 고치는 칸(M13 (H))이다. */
export function liveEdges(body: string, range: LiveRange | null, activate: (range: LiveRange | null, at?: BodyCaret) => void, change: (body: string) => void, rich = false): BodyEdge {
  return (key, column, x) => {
    const aim = (line: 'first' | 'last'): { x: number; line: 'first' | 'last' } | Record<string, never> => rich && x !== undefined ? { x, line } : {};
    if (!range) return false;
    if (key === 'escape') { activate(null); return true; }
    const end = body.length - range.tail;
    const blocks = splitBlocks(body);
    let prev = range.start > 0 ? blockAt(blocks, range.start - 1) : undefined;
    let next = range.tail > 0 && !range.lead ? blockAt(blocks, end + 1) : undefined;
    if (key === 'up' || key === 'left') while (prev?.kind === 'image') prev = blockAt(blocks, prev.start - 1);
    if (key === 'down' || key === 'right') while (next?.kind === 'image') next = blockAt(blocks, next.end + 1);
    if ((key === 'up' || key === 'left') && prev) {
      const lineStart = Math.max(body.lastIndexOf('\n', prev.end - 1) + 1, prev.start);
      const at = key === 'left' ? prev.end : Math.min(lineStart + column, prev.end);
      activate(rangeOf(body, prev), { start: at - prev.start, end: at - prev.start, ...(key === 'up' ? aim('last') : {}) }); return true;
    }
    if ((key === 'down' || key === 'right') && next) {
      const lineEnd = body.indexOf('\n', next.start);
      const at = key === 'right' ? next.start : Math.min(next.start + column, lineEnd < 0 || lineEnd > next.end ? next.end : lineEnd);
      activate(rangeOf(body, next), { start: at - next.start, end: at - next.start, ...(key === 'down' ? aim('first') : {}) }); return true;
    }
    // 마지막 블록(코드·표처럼 Enter 로 빠져나올 수 없는 것 포함)에서 ↓ 는 끝에 새 줄을 연다.
    if (rich && key === 'down' && !next && !range.lead && end > range.start) { activate(endRange(body), { start: 0, end: 0 }); return true; }
    const image = key === 'back' ? prev : key === 'del' ? next : undefined;
    if (image?.kind === 'image') {
      const edited = removeMemoImage(body, image.start, image.end);
      if (!edited) return false;
      const at = key === 'back' ? edited.start : end;
      const target = blockAt(splitBlocks(edited.value), at);
      change(edited.value);
      if (target && target.kind !== 'image') activate(rangeOf(edited.value, target), { start: at - target.start, end: at - target.start });
      return true;
    }
    // 이웃 블록과 잇기: 사이의 줄바꿈 하나를 지운다(원문 칸에서 Backspace·Delete 가 하던 그대로).
    if (key === 'back' && prev) {
      if (range.lead || (rich && solid(prev))) { activate(rangeOf(body, prev), { start: prev.end - prev.start, end: prev.end - prev.start }); return true; }
      if (rich && prev.kind === 'hr') {
        change(body.slice(0, prev.start) + body.slice(range.start));
        activate({ start: prev.start, tail: range.tail, lead: '' }, { start: 0, end: 0 }); return true;
      }
      change(body.slice(0, range.start - 1) + body.slice(range.start));
      const at = range.start - 1 - prev.start;
      activate({ start: prev.start, tail: range.tail, lead: '' }, { start: at, end: at }); return true;
    }
    if (key === 'del' && next) {
      if (rich && solid(next)) { activate(rangeOf(body, next), { start: 0, end: 0 }); return true; }
      // 뒤 블록의 줄 앞 표식은 서식 칸에서 보이지 않는 글자다 — 이을 때 함께 걷는다(구분선은 통째로).
      const joined = !rich ? null : next.kind === 'hr' ? '' : stripLead(body.slice(next.start, next.end));
      if (joined !== null) {
        change(body.slice(0, end) + joined + body.slice(next.end));
        const at = end - range.start;
        activate({ start: range.start, tail: body.length - next.end, lead: '' }, { start: at, end: at }); return true;
      }
      change(body.slice(0, end) + body.slice(end + 1));
      const at = end - range.start;
      activate({ start: range.start, tail: body.length - next.end, lead: '' }, { start: at, end: at }); return true;
    }
    return false;
  };
}
