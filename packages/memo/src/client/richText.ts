import { splitBlocks, type LiveBlockKind } from './liveBlocks.js';
import { isMemoTint, NO_TINT, paintTint, tintKey, tintOpen, TINT_CLOSE, type Tint, type TintPaint } from '../tints.js';

/**
 * §5.13 MEMO M13 (H) — 서식 그대로 고치는 칸의 DOM ↔ Markdown 원문 변환(순수 함수).
 * DOM 은 호스트 Markdown 렌더러가 그린 모양의 복사본이라 읽는 화면과 같고, 여기서는 그 DOM 을 다시 원문으로 적는다.
 * 노드는 nodeType·nodeName·childNodes·parentNode·data·getAttribute·checked 만 읽는다(DOM 없는 시험에서 흉내 낸 노드로 돌린다).
 */
export interface RichPoint { node: Node; offset: number }
/** first 는 다시 적을 줄 앞 표식, cut 은 그 표식이 원문에서 차지하던 길이다(빈칸 없이 적힌 '-'·'#' 는 빈칸을 붙여 적는다). */
export interface BlockLead { kind: LiveBlockKind; first: string; cut: number; rest: string; tail: string; closed: boolean }
export interface RichRead {
  value: string;
  /** DOM 자리 → 원문 자리. 칸 밖의 자리는 null. */
  offsetOf: (point: RichPoint) => number | null;
  /** 원문 자리 → DOM 자리. */
  locate: (offset: number) => RichPoint | null;
  /** 글자가 시작하고 끝나는 원문 자리(숨은 줄 앞 표식·코드 울타리를 뺀 범위). */
  first: number; last: number;
}

const BOLD = 1; const ITALIC = 2; const STRIKE = 4; const CODE = 8;
/** 쓰기 스택에서 색 칸을 가리키는 표지(글자 서식 비트와 겹치지 않는다). */
const TINT = -1;
const TRIMMED = [BOLD, ITALIC, STRIKE] as const;
const MARK_TAG: Record<string, number> = { STRONG: BOLD, B: BOLD, EM: ITALIC, I: ITALIC, DEL: STRIKE, S: STRIKE, STRIKE, CODE };
const BLOCK_TAGS = new Set(['P', 'DIV', 'UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'HR']);
const SHELL_TAGS = new Set(['DIV', 'UL', 'OL', 'BLOCKQUOTE', 'TABLE', 'THEAD', 'TBODY', 'TR']);
const ZWSP = '\u200b';
const SPACE = /[\s\u00a0]/;
const PUNCT = /[!-/:-@[-`{-~]/;
const WORD = /[\p{L}\p{N}]/u;
const TASK = /^\[[ xX]\](?:[ \t]|$)/;
const ITEM = /^([ \t]*)((?:[-*+]|\d{1,9}[.)])[ \t]*)/;
const FENCE_CLOSE = /^ {0,3}(`{3,}|~{3,})\s*$/;
/** 빈 체크박스 항목('- [ ]' 뒤에 글자 없음)은 Markdown 이 체크박스로 읽지 않는다 — 폭 없는 글자를 붙여 그린다. */
export const EMPTY_TASK = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\][ \t]*$/;
export function shownSource(source: string): string { return EMPTY_TASK.test(source) ? `${source.trimEnd()} ${ZWSP}` : source; }

/** 블록 원문에서 화면에 글자로 나오지 않는 부분: 첫 줄 앞 표식(first)·이어지는 줄 앞(rest)·끝(tail, 코드 닫는 울타리). */
export function blockLead(source: string): BlockLead {
  const blocks = splitBlocks(source);
  const kind = blocks.length === 1 ? blocks[0]!.kind : 'paragraph';
  const none = { kind, first: '', cut: 0, rest: '', tail: '', closed: false };
  // 표식 뒤 빈칸이 없으면(줄 끝의 '-'·'#'·'>') 붙여 적는다 — 아니면 이어 친 글자가 표식에 붙어 그 블록이 아니게 된다.
  const spaced = (marker: string): { first: string; cut: number } => ({ first: /[ \t]$/.test(marker) ? marker : `${marker} `, cut: marker.length });
  if (kind === 'heading') return { ...none, ...spaced(/^ {0,3}#{1,6}[ \t]*/.exec(source)?.[0] ?? '') };
  if (kind === 'list') {
    const m = ITEM.exec(source);
    const marker = m ? m[1]! + m[2]! : '';
    return { ...none, ...spaced(marker), rest: ' '.repeat(Math.max(marker.length, (m?.[1]?.length ?? 0) + 2)) };
  }
  if (kind === 'quote') return { ...none, ...spaced(/^ {0,3}> ?/.exec(source)?.[0] ?? ''), rest: '> ' };
  if (kind === 'code') {
    const lines = source.split('\n');
    const open = /^ {0,3}(`{3,}|~{3,})/.exec(lines[0]!)?.[1] ?? '```';
    const end = lines.length > 1 ? FENCE_CLOSE.exec(lines[lines.length - 1]!)?.[1] : undefined;
    const closed = !!end && end[0] === open[0] && end.length >= open.length;
    return { kind, first: `${lines[0]}\n`, cut: lines[0]!.length + 1, rest: '', tail: closed ? lines[lines.length - 1]! : '', closed };
  }
  if (kind === 'hr') return { ...none, first: source, cut: source.length };
  if (kind === 'paragraph') { const first = /^(?: {4}|\t| {0,3})/.exec(source)?.[0] ?? ''; return { ...none, first, cut: first.length }; }
  return none;
}
/** 목록 항목 원문의 체크박스 표식('[ ] ') 길이. 없으면 0. */
function taskLength(source: string, lead: BlockLead): number {
  const m = lead.kind === 'list' ? TASK.exec(source.slice(lead.cut)) : null;
  return m ? m[0].length : 0;
}
/** 줄 앞 표식을 걷어 낸 원문(맨 앞 Backspace·뒤 블록과 잇기). 이어 쓰는 줄의 들여쓰기도 함께 걷는다. */
export function stripLead(source: string): string {
  const lead = blockLead(source);
  if (lead.kind !== 'heading' && lead.kind !== 'list' && lead.kind !== 'quote') return source;
  const cut = lead.cut + taskLength(source, lead);
  const lines = source.slice(cut).split('\n');
  if (lead.kind === 'list') return lines.map((line, i) => i > 0 && line.startsWith(lead.rest) ? line.slice(lead.rest.length) : line.trimStart()).join('\n');
  return lines.join('\n');
}

type Tok =
  | { type: 'char'; ch: string; marks: number; link: Node | null; tint: Tint; node: Node; off: number; skip: boolean; lit: boolean; cell: boolean; esc?: boolean }
  | { type: 'atom'; raw: string; marks: number; link: Node | null; tint: Tint; node: Node }
  | { type: 'sep'; text: string }
  | { type: 'end'; node: Node };

const tag = (node: Node): string => node.nodeName.toUpperCase();
const attr = (node: Node, name: string): string | null => (node as Element).getAttribute?.(name) ?? null;
const kids = (node: Node): Node[] => Array.from(node.childNodes as ArrayLike<Node>);
const isText = (node: Node): boolean => node.nodeType === 3;
const data = (node: Node): string => (node as Text).data ?? '';

/** 요소 사이의 줄바꿈·들여쓰기 글자(렌더러가 태그 사이에 넣는다)는 글이 아니다. */
export function isFormatting(node: Node): boolean {
  if (!isText(node) || /[^\s]/.test(data(node))) return false;
  const parent = node.parentNode;
  if (!parent) return false;
  if (SHELL_TAGS.has(tag(parent))) return true;
  return kids(parent).some(sibling => sibling.nodeType === 1 && BLOCK_TAGS.has(tag(sibling)));
}
/** 줄 끝을 세우는 <br>(빈 줄·칸 채움)은 글자가 아니다. */
function isFiller(br: Node): boolean {
  const siblings = kids(br.parentNode!);
  return siblings.slice(siblings.indexOf(br) + 1).every(next => isText(next) && data(next) === '');
}

/** head: 블록(표는 칸) 맨 앞 — 여기 빈칸은 줄 앞 표식 뒤 빈칸과 겹치므로 적지 않는다. */
interface Walk { toks: Tok[]; starts: Map<Node, number>; ends: Map<Node, number>; box: { checked: boolean } | null; pending: number; head: boolean }
/** 브라우저 서식 명령은 태그 대신 인라인 스타일로 서식을 걸거나 풀기도 한다. */
function styleMarks(node: Node, marks: number): number {
  const style = attr(node, 'style');
  if (!style) return marks;
  const weight = /font-weight:\s*([a-z0-9]+)/i.exec(style)?.[1]?.toLowerCase();
  if (weight) marks = weight === 'bold' || weight === 'bolder' || Number(weight) >= 600 ? marks | BOLD : marks & ~BOLD;
  const slant = /font-style:\s*([a-z]+)/i.exec(style)?.[1]?.toLowerCase();
  if (slant) marks = slant === 'italic' || slant === 'oblique' ? marks | ITALIC : marks & ~ITALIC;
  if (/text-decoration[a-z-]*:[^;]*line-through/i.test(style)) marks |= STRIKE;
  return marks;
}
function breakBefore(walk: Walk): void {
  for (; walk.pending > 0; walk.pending--) walk.toks.push({ type: 'sep', text: '\n' });
}
/** 색 칸(`data-color`·`data-bg`)은 바깥 색을 물려받고 자기가 적은 것만 덮는다. */
function tintOf(node: Node, tint: Tint): Tint {
  const color = attr(node, 'data-color'); const bg = attr(node, 'data-bg');
  if (color === null && bg === null) return tint;
  return { color: isMemoTint(color) ? color : tint.color, bg: isMemoTint(bg) ? bg : tint.bg };
}
function visit(node: Node, marks: number, link: Node | null, tint: Tint, lit: boolean, cell: boolean, walk: Walk): void {
  walk.starts.set(node, walk.toks.length);
  if (isText(node)) {
    if (!isFormatting(node)) {
      const text = data(node);
      if (text) breakBefore(walk);
      // 글자 자리는 앞 블록과의 줄바꿈 뒤부터 — 앞에 두면 둘째 줄의 고른 범위가 한 칸 당겨져 마지막 글자가 칠해지지 않는다.
      walk.starts.set(node, walk.toks.length);
      for (let i = 0; i < text.length; i++) {
        const ch = text[i]!;
        // 전각 공백은 일반 글 들여쓰기(M12 (C-1))라 줄 앞에서도 글자로 남긴다.
        const skip = ch === ZWSP || (walk.head && !lit && ch !== '\u3000' && SPACE.test(ch));
        if (!skip) walk.head = false;
        walk.toks.push({ type: 'char', ch: ch === '\u00a0' ? ' ' : ch, marks: lit ? 0 : marks, link: lit ? null : link, tint: lit ? NO_TINT : tint, node, off: i, skip, lit, cell });
      }
    }
  } else if (node.nodeType === 1) {
    const name = tag(node);
    const raw = attr(node, 'data-md');
    if (raw !== null) { breakBefore(walk); walk.head = false; walk.toks.push({ type: 'atom', raw, marks, link, tint, node }); }
    else if (name === 'INPUT') { walk.box = { checked: (node as HTMLInputElement).checked === true }; walk.head = true; }
    else if (name === 'BR') {
      if (!isFiller(node)) { breakBefore(walk); walk.toks.push({ type: 'char', ch: '\n', marks: 0, link: null, tint: NO_TINT, node, off: 0, skip: false, lit, cell }); }
    } else if (name === 'TABLE') table(node, walk);
    else if (name !== 'HR') {
      const href = attr(node, 'data-href') ?? (name === 'A' ? attr(node, 'href') : null);
      const block = BLOCK_TAGS.has(name);
      const from = walk.toks.length;
      if (block && walk.toks.length > 0 && walk.pending === 0 && walk.toks[walk.toks.length - 1]!.type !== 'sep') walk.pending = 1;
      const inner = styleMarks(node, marks | (MARK_TAG[name] ?? 0));
      const tinted = lit ? NO_TINT : tintOf(node, tint);
      for (const child of kids(node)) visit(child, inner, href !== null ? node : link, tinted, lit || name === 'PRE', cell, walk);
      if (block && walk.toks.length > from) walk.pending = name === 'P' && node.parentNode && tag(node.parentNode) === 'BLOCKQUOTE' ? 2 : 1;
    }
  }
  walk.ends.set(node, walk.toks.length);
}
function table(node: Node, walk: Walk): void {
  const rows: Node[] = [];
  const collect = (at: Node): void => { for (const child of kids(at)) { if (child.nodeType !== 1) continue; if (tag(child) === 'TR') rows.push(child); else { walk.starts.set(child, walk.toks.length); collect(child); } } };
  collect(node);
  rows.forEach((row, r) => {
    walk.starts.set(row, walk.toks.length);
    if (r > 0) walk.toks.push({ type: 'sep', text: '\n' });
    const cells = kids(row).filter(child => child.nodeType === 1 && (tag(child) === 'TD' || tag(child) === 'TH'));
    walk.toks.push({ type: 'sep', text: '| ' });
    cells.forEach((cell, c) => {
      if (c > 0) walk.toks.push({ type: 'sep', text: ' | ' });
      walk.starts.set(cell, walk.toks.length); walk.head = true;
      for (const child of kids(cell)) visit(child, 0, null, NO_TINT, false, true, walk);
      walk.pending = 0;
      walk.ends.set(cell, walk.toks.length);
      walk.toks.push({ type: 'end', node: cell });
    });
    walk.toks.push({ type: 'sep', text: ' |' });
    if (r === 0) walk.toks.push({ type: 'sep', text: '\n\u0000' });
    // 다음 행의 줄바꿈은 그 행이 붙인다 — 여기서는 머리 행 아래 구분 줄까지만 적는다.
    walk.ends.set(row, walk.toks.length);
  });
}

function trimMarks(toks: Tok[], cuts: Set<number>): void {
  for (const bit of TRIMMED) {
    let i = 0;
    while (i < toks.length) {
      const tok = toks[i]!;
      if (tok.type !== 'char' && tok.type !== 'atom' || !(tok.marks & bit)) { i++; continue; }
      let j = i;
      while (j + 1 < toks.length && !cuts.has(j + 1)) {
        const next = toks[j + 1]!;
        if (next.type !== 'char' && next.type !== 'atom' || !(next.marks & bit)) break;
        j++;
      }
      const blank = (tok: Tok): boolean => tok.type === 'char' && (tok.skip || SPACE.test(tok.ch));
      let from = i; let to = j;
      while (from <= to && blank(toks[from]!)) { (toks[from] as { marks: number }).marks &= ~bit; from++; }
      while (to >= from && blank(toks[to]!)) { (toks[to] as { marks: number }).marks &= ~bit; to--; }
      i = j + 1;
    }
  }
}

/** 그대로 적으면 서식으로 읽힐 글자. 칸에 글자로 보이는 것은 글자로 적는다 — 서식은 요소로만 선다. */
function needsEscape(ch: string, prev: string | undefined, next: string | undefined, rest: string): boolean {
  const open = (side: string | undefined): boolean => side === undefined || SPACE.test(side);
  if (ch === '\\') return next !== undefined && PUNCT.test(next);
  if (ch === '`') return true;
  if (ch === '*') return !(open(prev) && open(next));
  if (ch === '_') return !(open(prev) && open(next)) && !(prev !== undefined && next !== undefined && WORD.test(prev) && WORD.test(next));
  if (ch === '~') return !(open(prev) && open(next));
  if (ch === '[') return /^[^\n]*\]\(/.test(rest);
  if (ch === '<') return next !== undefined && /[A-Za-z/!?]/.test(next);
  if (ch === '&') return /^#?\w+;/.test(rest);
  return false;
}

/** 문단이 줄 앞 표식처럼 시작하면('-'·'1.'·'#'·'>'·'---') 그 줄이 목록·제목으로 읽히지 않게 막는다. 블록 바꾸기는 입력 순간의 단축 변환이 맡는다. */
function guardLineStart(toks: Tok[], lead: BlockLead, boxed: boolean): void {
  if (lead.kind !== 'paragraph' && lead.kind !== 'blank' && lead.kind !== 'list') return;
  const chars = toks.filter((tok): tok is Extract<Tok, { type: 'char' }> => tok.type === 'char' && !tok.skip);
  const first = chars[0];
  if (!first || first.lit) return;
  let line = '';
  for (const tok of chars) { if (tok.ch === '\n') break; line += tok.ch; }
  // 항목 글이 '[ ]' 로 시작하면 체크박스로 읽힌다 — 체크박스는 요소가 있을 때만 적는다.
  if (lead.kind === 'list') { if (!boxed && TASK.test(line)) first.esc = true; return; }
  if (splitBlocks(line)[0]?.kind === 'paragraph') return;
  const digits = /^\d+/.exec(line)?.[0].length ?? 0;
  const target = chars[digits];
  if (target) target.esc = true;
}

function linkParts(node: Node): { open: string; close: string } {
  if (attr(node, 'data-auto') !== null) return { open: '', close: '' };
  const href = attr(node, 'data-href') ?? attr(node, 'href') ?? '';
  const title = attr(node, 'data-title') ?? attr(node, 'title');
  const target = /[\s()]/.test(href) ? `<${href}>` : href;
  return { open: '[', close: `](${target}${title ? ` "${title.replace(/"/g, '\\"')}"` : ''})` };
}

/** 칸 안 [from, to) 의 글자에 색을 칠해 적는다(M12 (F)). 코드 글자는 칠하지 않는다 — 코드 안의 태그는 글자가 된다. */
export interface RichPaint { from: RichPoint; to: RichPoint; tint: TintPaint }

/** DOM 을 블록 원문으로 적는다. cuts 의 자리에서는 서식을 모두 닫았다 다시 열어, 그 자리에 줄바꿈·글자를 끼워도 서식이 찢어지지 않는다. */
export function readBlock(root: Node, source: string, cuts: readonly RichPoint[] = [], paint?: RichPaint): RichRead {
  const lead = blockLead(source);
  const walk: Walk = { toks: [], starts: new Map(), ends: new Map(), box: null, pending: 0, head: true };
  visit(root, 0, null, NO_TINT, false, false, walk);
  walk.toks.push({ type: 'end', node: root });
  const toks = walk.toks;
  const indexOf = (point: RichPoint): number | null => {
    const { node, offset } = point;
    if (isText(node)) { const start = walk.starts.get(node); return start === undefined ? null : walk.ends.get(node) === start ? start : start + Math.min(Math.max(offset, 0), data(node).length); }
    const children = kids(node);
    const child = children[offset];
    const at = child ? walk.starts.get(child) : walk.ends.get(node);
    return at ?? null;
  };
  const cutSet = new Set<number>();
  for (const point of cuts) { const at = indexOf(point); if (at !== null) cutSet.add(at); }
  if (paint) {
    const from = indexOf(paint.from); const to = indexOf(paint.to);
    if (from !== null && to !== null) for (let i = Math.min(from, to); i < Math.max(from, to); i++) {
      const tok = toks[i]!;
      if ((tok.type === 'char' && !tok.lit && !(tok.marks & CODE) && tok.ch !== '\n') || tok.type === 'atom') tok.tint = paintTint(tok.tint, paint.tint);
    }
  }
  trimMarks(toks, cutSet);
  guardLineStart(toks, lead, walk.box !== null);

  const delimiter = lead.kind === 'table' ? (source.split('\n')[1] ?? '').trim() : '';
  let out = lead.kind === 'table' || lead.kind === 'hr' ? '' : lead.first;
  if (lead.kind === 'list' && walk.box) out += `[${walk.box.checked ? 'x' : ' '}] `;
  const first = out.length;
  const gap: number[] = [];
  type Open = { bit: number; link: Node | null; key?: string; close: string };
  const stack: Open[] = [];
  const pop = (): void => { out += stack.pop()!.close; };
  const visible = (index: number): string | undefined => {
    const tok = toks[index];
    return tok?.type === 'char' && !tok.skip ? tok.ch : tok?.type === 'atom' ? 'x' : undefined;
  };
  const codeFence = (from: number): { fence: string; pad: string } => {
    let text = '';
    for (let i = from; i < toks.length; i++) { const tok = toks[i]!; if (tok.type !== 'char' || !(tok.marks & CODE) || cutSet.has(i) && i > from) break; if (!tok.skip) text += tok.ch; }
    let longest = 0;
    for (const run of text.match(/`+/g) ?? []) longest = Math.max(longest, run.length);
    return { fence: '`'.repeat(longest + 1), pad: /^`|`$/.test(text) ? ' ' : '' };
  };
  for (let i = 0; i < toks.length; i++) {
    const tok = toks[i]!;
    if (tok.type === 'char' && tok.skip) { gap[i] = out.length; continue; }
    const marks = tok.type === 'char' || tok.type === 'atom' ? tok.marks : 0;
    const link = tok.type === 'char' || tok.type === 'atom' ? tok.link : null;
    const tint = tok.type === 'char' || tok.type === 'atom' ? tok.tint : NO_TINT;
    const key = tint.color || tint.bg ? tintKey(tint) : '';
    const wanted = (open: Open): boolean => open.bit === 0 ? open.link === link : open.bit === TINT ? open.key === key : (marks & open.bit) !== 0;
    let keep = 0;
    if (!cutSet.has(i)) while (keep < stack.length && wanted(stack[keep]!)) keep++;
    // 색 칸은 링크 안쪽·글자 서식 바깥에 선다 — 코드 안에서 열면 태그가 글자가 되고, 굵게 기호가 태그 안쪽에 붙어야 서식으로 읽힌다.
    if (key && !stack.some(open => open.bit === TINT && open.key === key)) keep = Math.min(keep, stack[0]?.bit === 0 && wanted(stack[0]) ? 1 : 0);
    while (stack.length > keep) pop();
    gap[i] = out.length;
    if (link && !stack.some(open => open.bit === 0)) { const parts = linkParts(link); out += parts.open; stack.push({ bit: 0, link, close: parts.close }); }
    if (key && !stack.some(open => open.bit === TINT)) { out += tintOpen(tint); stack.push({ bit: TINT, link: null, key, close: TINT_CLOSE }); }
    for (const [bit, mark] of [[BOLD, '**'], [ITALIC, '*'], [STRIKE, '~~']] as const) {
      if ((marks & bit) && !stack.some(open => open.bit === bit)) { out += mark; stack.push({ bit, link: null, close: mark }); }
    }
    if ((marks & CODE) && !stack.some(open => open.bit === CODE)) { const { fence, pad } = codeFence(i); out += fence + pad; stack.push({ bit: CODE, link: null, close: pad + fence }); }
    if (tok.type === 'sep') out += tok.text.replace('\u0000', delimiter || '| --- |').replaceAll('\n', `\n${lead.rest}`);
    else if (tok.type === 'atom') out += tok.raw;
    else if (tok.type === 'char') {
      if (tok.ch === '\n') out += tok.cell ? '<br>' : `\n${lead.rest}`;
      else if (tok.cell && tok.ch === '|') out += '\\|';
      else {
        if (tok.esc) out += '\\';
        else if (!tok.lit && !(tok.marks & CODE)) {
          let rest = '';
          for (let j = i + 1; j < toks.length && rest.length < 400; j++) { const ch = visible(j); if (ch === undefined) break; rest += ch; }
          if (needsEscape(tok.ch, visible(i - 1), visible(i + 1), rest)) out += '\\';
        }
        out += tok.ch;
      }
    }
  }
  while (stack.length) pop();
  const last = out.length;
  if (lead.kind === 'code') out += lead.closed ? `\n${lead.tail}` : '';
  else if (lead.kind === 'hr') out = source;

  const pointOf = (index: number): RichPoint | null => {
    for (let i = index; i < toks.length; i++) {
      const tok = toks[i]!;
      if (tok.type === 'char') return tag(tok.node) === 'BR' ? { node: tok.node.parentNode!, offset: kids(tok.node.parentNode!).indexOf(tok.node) } : { node: tok.node, offset: tok.off };
      if (tok.type === 'atom') return { node: tok.node.parentNode!, offset: kids(tok.node.parentNode!).indexOf(tok.node) };
      if (tok.type === 'end') return endPoint(tok.node);
    }
    return null;
  };
  return {
    value: out, first, last,
    offsetOf: point => { const at = indexOf(point); return at === null ? null : gap[Math.min(at, toks.length - 1)] ?? last; },
    locate: offset => {
      let best = -1;
      for (let i = 0; i < toks.length; i++) {
        if (toks[i]!.type === 'sep') continue;
        const at = gap[i]!;
        if (at === offset) best = i;
        else if (at < offset && (best < 0 || gap[best]! !== offset && at >= gap[best]!)) best = i;
      }
      if (best < 0) best = toks.findIndex(tok => tok.type !== 'sep');
      return pointOf(Math.max(best, 0));
    },
  };
}

/** 칸 끝 자리: 줄을 세우는 <br> 앞, 글자가 있으면 그 글자 끝(안쪽 요소로 내려가 찾는다). */
function endPoint(node: Node): RichPoint {
  const children = kids(node).filter(child => !isFormatting(child));
  const lastChild = children[children.length - 1];
  if (!lastChild) return { node, offset: 0 };
  if (isText(lastChild)) return { node: lastChild, offset: data(lastChild).length };
  if (tag(lastChild) === 'BR' || tag(lastChild) === 'INPUT' || attr(lastChild, 'data-md') !== null || tag(lastChild) === 'HR') {
    const index = kids(node).indexOf(lastChild);
    return { node, offset: tag(lastChild) === 'BR' ? index : index + 1 };
  }
  return endPoint(lastChild);
}

const SHAPE_TAGS = new Set(['UL', 'OL', 'LI', 'BLOCKQUOTE', 'PRE', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'TABLE', 'TR', 'TD', 'TH', 'HR']);
/** 블록의 뼈대(목록·제목·인용·표·코드와 체크박스 상태). 글자와 글자 서식은 보지 않는다. */
export function blockShape(root: Node): string {
  const walk = (node: Node): string => {
    if (node.nodeType !== 1) return '';
    const name = tag(node);
    if (name === 'INPUT') return (node as HTMLInputElement).checked === true ? '[x]' : '[ ]';
    const inner = kids(node).map(walk).join('');
    return SHAPE_TAGS.has(name) ? `<${name}${name === 'OL' ? ` ${attr(node, 'start') ?? '1'}` : ''}>${inner}</${name}>` : inner;
  };
  return walk(root);
}
const loose = (value: string): string => value.replace(/[ \t\u00a0]+/g, '');
/**
 * 두 DOM 이 같은 블록인지: 뼈대가 같고 원문으로 적으면 같다. 빈칸만 다른 것(치는 중의 끝 빈칸)과 표기만 다른 것(<b>·<strong>·인라인 스타일)은 같다고 본다.
 * 같으면 칸을 다시 그리지 않는다 — 다시 그리면 커서와 조합 중인 글자가 끊긴다.
 */
export function sameBlock(a: Node, b: Node, source: string): boolean {
  return blockShape(a) === blockShape(b) && loose(readBlock(a, source).value) === loose(readBlock(b, source).value);
}
/** 다시 적은 원문(value)을 그린 DOM(shown)이 또 같은 원문으로 적히는지 — 아니면 그 원문은 서식 칸에서 고칠 때 모양이나 내용이 달라진다. */
export function stableBlock(shown: Node, drawn: Node, value: string): boolean {
  return blockShape(shown) === blockShape(drawn) && loose(readBlock(shown, value).value) === loose(value);
}

/** 다시 적은 원문이 원래 원문에 이스케이프(`\` + 문장 부호)만 더한 꼴인지 — 그러면 같은 글자로 그려진다(`왔는데~` → `왔는데\~`, M12 (F-4)). */
export function escapesOnly(written: string, source: string): boolean {
  let j = 0;
  for (let i = 0; i < written.length; i++) {
    if (written[i] === source[j]) { j++; continue; }
    if (written[i] !== '\\' || written[i + 1] !== source[j] || !PUNCT.test(source[j] ?? '')) return false;
  }
  return j === source.length;
}

/** 다시 그린 뒤 커서 자리 옮기기: 두 원문의 같은 앞·뒤를 기준으로, 달라진 가운데에 있던 자리는 그 앞으로 붙인다. */
export function remapOffset(from: string, to: string, offset: number): number {
  if (from === to) return offset;
  const limit = Math.min(from.length, to.length);
  let head = 0;
  while (head < limit && from[head] === to[head]) head++;
  let tail = 0;
  while (tail < limit - head && from[from.length - 1 - tail] === to[to.length - 1 - tail]) tail++;
  if (offset <= head) return offset;
  if (offset >= from.length - tail) return offset + to.length - from.length;
  return head;
}
