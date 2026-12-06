import { readMemoImage } from '../memoImageSyntax.js';
import { NO_TINT, paintTint, parseTintOpen, tintOpen, TINT_CLOSE, type TintPaint } from '../tints.js';

export interface TextEdit { value: string; start: number; end: number }

const LIST = /^(\s*)([-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;
const LINE_PREFIX = /^(#{1,6} |[-*+] \[[ xX]\] |[-*+] |\d+[.)] |> )/;
const TASK_LINE = /^(\s*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])\]/;
const TASK_MARK = /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[([ xX])\]/gm;
const ITEM_TASK = /^(?:[-*+]|\d{1,9}[.)])[ \t]+\[[ xX]\]/;
const URL_TEXT = /^(?:https?:\/\/|mailto:)\S+$/i;
const imageLine = (line: string): boolean => line.startsWith('![') && readMemoImage(line) !== null;

export function lineStart(value: string, at: number): number { return value.lastIndexOf('\n', at - 1) + 1; }
export function lineEnd(value: string, at: number): number { const i = value.indexOf('\n', at); return i < 0 ? value.length : i; }

function nextMarker(marker: string): string {
  const num = /^(\d+)([.)] )$/.exec(marker);
  if (num) return `${Number(num[1]) + 1}${num[2]}`;
  if (/^[-*+] \[[ xX]\] $/.test(marker)) return `${marker[0]} [ ] `;
  return marker;
}

export function continueList(value: string, start: number, end: number): TextEdit | null {
  if (start !== end) return null;
  const ls = lineStart(value, start);
  const le = lineEnd(value, start);
  const m = LIST.exec(value.slice(ls, le));
  if (!m || start - ls < m[0].length) return null;
  const rest = value.slice(ls + m[0].length, le);
  if (!rest.trim()) return { value: value.slice(0, ls) + value.slice(le), start: ls, end: ls };
  const insert = `\n${m[1]}${nextMarker(m[2] ?? '')}`;
  const caret = start + insert.length;
  return { value: value.slice(0, start) + insert + value.slice(start), start: caret, end: caret };
}

/** 선택이 닿는 줄들의 [시작, 끝) — 선택이 줄바꿈 직후에서 끝나면 그 줄은 제외한다. */
function lineSpan(value: string, start: number, end: number): [number, number] {
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end;
  return [lineStart(value, start), lineEnd(value, last)];
}

/**
 * §5.13 MEMO M12 (C-1) — 일반 글의 들여쓰기 한 단(목록 한 단과 같은 2em).
 * 일반 공백은 Markdown 이 문단 앞에서 걷고 네 칸이면 코드 블록이 되므로 전각 공백을 쓴다.
 */
export const TEXT_INDENT = '\u3000\u3000';
const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
/** 들여쓰면 구조가 깨지는 줄: 표 행·구분선. */
const FIXED_LINE = /^\s*(?:\||([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;
/** 들여쓰기를 넣을 자리 앞에 서는 표식(제목·인용) — 표식 앞에 넣으면 그 줄이 제목·인용이 아니게 된다. */
const TEXT_LEAD = /^ {0,3}(?:#{1,6}[ \t]+|>[ \t]?)/;
type IndentKind = 'list' | 'code' | 'text' | 'blank' | 'fixed';

/** ls 줄이 열린 코드 울타리 안인지 — 그 앞 줄들의 울타리를 차례로 연다/닫는다. */
function fenceBefore(value: string, ls: number): string | null {
  let open: string | null = null;
  for (const line of value.slice(0, ls).split('\n').slice(0, -1)) open = fenceStep(open, line).open;
  return open;
}
function fenceStep(open: string | null, line: string): { open: string | null; fence: boolean } {
  if (open) {
    const close = new RegExp(`^ {0,3}${open[0] === '`' ? '`' : '~'}{${open.length},}\\s*$`).test(line);
    return { open: close ? null : open, fence: close };
  }
  const m = FENCE_OPEN.exec(line);
  return m ? { open: m[1]!, fence: true } : { open: null, fence: false };
}
function lineKinds(value: string, ls: number, lines: readonly string[]): IndentKind[] {
  let open = fenceBefore(value, ls);
  return lines.map(line => {
    const inside = open !== null;
    const step = fenceStep(open, line);
    open = step.open;
    if (step.fence) return 'fixed';
    if (inside) return 'code';
    if (!line.trim()) return 'blank';
    if (imageLine(line) || FIXED_LINE.test(line)) return 'fixed';
    // 인용은 LIST 에 들지만 단이 없다 — 표식 뒤에 글 들여쓰기를 넣는다.
    return LIST.test(line) && !TEXT_LEAD.test(line) ? 'list' : 'text';
  });
}
/** 한 줄의 들여쓰기 고침: 줄 안 at 자리에서 cut 글자를 걷고 add 를 넣는다. */
interface LineCut { at: number; cut: number; add: string }
function lineCut(line: string, kind: IndentKind, outdent: boolean): LineCut | null {
  if (kind === 'blank' || kind === 'fixed') return null;
  const at = kind === 'text' ? TEXT_LEAD.exec(line)?.[0].length ?? 0 : 0;
  if (!outdent) return { at, cut: 0, add: kind === 'text' ? TEXT_INDENT : '  ' };
  const rest = line.slice(at);
  const cut = (kind === 'text' ? /^\u3000{1,2}/.exec(rest)?.[0].length : 0)
    || (rest.startsWith('\t') ? 1 : /^ {1,2}/.exec(rest)?.[0].length ?? 0);
  return cut ? { at, cut, add: '' } : null;
}

/**
 * Tab / Shift+Tab. 커서만 있는 일반 글·코드 줄은 그 자리에 한 단을 넣고(메모장처럼),
 * 고른 글자가 있거나 목록 줄이면 닿은 줄 앞에 넣는다 — 고른 글자는 지우지 않는다.
 */
export function indentLines(value: string, start: number, end: number, outdent: boolean): TextEdit | null {
  const [ls, le] = lineSpan(value, start, end);
  const lines = value.slice(ls, le).split('\n');
  const kinds = lineKinds(value, ls, lines);
  const only = kinds.length === 1 ? kinds[0]! : null;
  if (!outdent && start === end && only && only !== 'list') {
    if (only === 'fixed') return { value, start, end };
    const lead = only === 'text' ? TEXT_LEAD.exec(lines[0]!)?.[0].length ?? 0 : 0;
    const at = Math.max(start, ls + lead);
    const add = only === 'code' ? '  ' : TEXT_INDENT;
    return { value: value.slice(0, at) + add + value.slice(at), start: at + add.length, end: at + add.length };
  }
  const edits: (LineCut & { from: number })[] = [];
  let from = ls;
  const next = lines.map((line, i) => {
    const edit = lineCut(line, kinds[i]!, outdent);
    const base = from;
    from += line.length + 1;
    if (!edit) return line;
    edits.push({ ...edit, from: base + edit.at });
    return line.slice(0, edit.at) + edit.add + line.slice(edit.at + edit.cut);
  });
  // 원문 자리 → 새 자리. 줄 앞에서 시작한 선택은 넣은 들여쓰기까지 품도록 앞에 붙인다.
  const map = (pos: number, before: boolean): number => {
    let shift = 0;
    for (const e of edits) {
      if (pos < e.from || (before && pos === e.from && e.cut === 0)) break;
      if (pos < e.from + e.cut) return e.from + shift;
      shift += e.add.length - e.cut;
    }
    return pos + shift;
  };
  const ns = map(start, start !== end);
  return { value: value.slice(0, ls) + next.join('\n') + value.slice(le), start: ns, end: Math.max(ns, map(end, false)) };
}

/** 줄 앞 표식(제목·인용·목록·체크박스) — 감싸는 기호가 이 앞에 서면 그 줄이 목록·제목이 아니게 된다. */
const WRAP_LEAD = /^\s*(?:#{1,6} |> ?|(?:[-*+]|\d{1,9}[.)]) (?:\[[ xX]\] )?)*/;
/** 표 행·코드 울타리·구분선은 감싸면 구조가 깨진다. */
const WRAP_SKIP = /^\s*(?:\||`{3,}|~{3,}|([-*_])(?:[ \t]*\1){2,}[ \t]*$)/;

/** 감쌀 조각들: 닿은 줄마다 표식 뒤부터, 앞뒤 빈칸을 뺀 범위(빈칸에 붙은 기호는 서식으로 읽히지 않는다). */
function wrapSpans(value: string, start: number, end: number): [number, number][] {
  const [ls, le] = lineSpan(value, start, end);
  const spans: [number, number][] = [];
  let at = ls;
  for (const line of value.slice(ls, le).split('\n')) {
    let from = Math.max(start, at + (WRAP_LEAD.exec(line)?.[0].length ?? 0));
    let to = Math.min(end, at + line.length);
    while (from < to && /\s/.test(value[from] ?? '')) from++;
    while (to > from && /\s/.test(value[to - 1] ?? '')) to--;
    if (to > from && !WRAP_SKIP.test(line) && !imageLine(line)) spans.push([from, to]);
    at += line.length + 1;
  }
  return spans;
}

/**
 * 원문 칸(서식 칸이 없는 호스트·예외 블록)에서 고른 글자에 색을 건다(M12 (F)). 줄마다 색 칸으로 감싸고,
 * 이미 고른 글이 색 칸 하나면 그 칸의 색만 바꾼다(기본값이면 칸을 벗긴다).
 */
export function tintSelection(value: string, start: number, end: number, paint: TintPaint): TextEdit | null {
  if (start === end) return null;
  const spans = wrapSpans(value, start, end);
  if (spans.length === 0) return null;
  let out = ''; let last = 0;
  for (const [from, to] of spans) {
    const text = value.slice(from, to);
    const whole = /^(<span[^>]*>)([\s\S]*)<\/span>$/.exec(text);
    const current = whole ? parseTintOpen(whole[1]!) : null;
    const inner = current ? whole![2]! : text;
    const next = paintTint(current ?? NO_TINT, paint);
    out += value.slice(last, from) + (next.color || next.bg ? tintOpen(next) + inner + TINT_CLOSE : inner);
    last = to;
  }
  return { value: out + value.slice(last), start: spans[0]![0], end: out.length };
}

/** 선택을 서식 기호로 감싸거나 벗긴다. Markdown 서식은 줄을 넘지 못하므로 여러 줄은 줄마다 감싼다. */
export function wrapSelection(value: string, start: number, end: number, marker: string): TextEdit {
  if (start === end) return wrapRange(value, start, end, marker);
  const spans = wrapSpans(value, start, end);
  if (spans.length === 0) return { value, start, end };
  if (spans.length === 1) return wrapRange(value, spans[0]![0], spans[0]![1], marker);
  const m = marker.length;
  // '*' 는 '**' 굵게의 일부일 수 있다 — 별 셋이어야 기울임이 함께 걸린 것이다.
  const has = (text: string): boolean => text.length >= 2 * m && text.startsWith(marker) && text.endsWith(marker)
    && (m !== 1 || !text.startsWith(marker + marker) || text.startsWith(marker.repeat(3)));
  const remove = spans.every(([from, to]) => has(value.slice(from, to)));
  let out = ''; let last = 0;
  for (const [from, to] of spans) {
    const text = value.slice(from, to);
    out += value.slice(last, from) + (remove ? text.slice(m, text.length - m) : has(text) ? text : marker + text + marker);
    last = to;
  }
  return { value: out + value.slice(last), start: spans[0]![0], end: out.length };
}

function wrapRange(value: string, start: number, end: number, marker: string): TextEdit {
  const m = marker.length;
  const selected = value.slice(start, end);
  if (selected.length >= 2 * m && selected.startsWith(marker) && selected.endsWith(marker)) {
    return { value: value.slice(0, start) + selected.slice(m, selected.length - m) + value.slice(end), start, end: end - 2 * m };
  }
  // 한 글자 표식('*')은 '**' 굵게의 일부일 수 있어 바깥 글자가 같은 표식이면 벗기지 않는다.
  const nested = m === 1 && (value[start - 2] === marker || value[end + 1] === marker);
  if (!nested && start >= m && value.slice(start - m, start) === marker && value.slice(end, end + m) === marker) {
    return { value: value.slice(0, start - m) + selected + value.slice(end + m), start: start - m, end: end - m };
  }
  return { value: value.slice(0, start) + marker + selected + marker + value.slice(end), start: start + m, end: end + m };
}

/** keep 이면 이미 붙어 있어도 벗기지 않는다(삽입 목록은 뒤집기가 아니라 지정이다). */
export function toggleLinePrefix(value: string, start: number, end: number, prefix: string, keep = false): TextEdit {
  const [ls, le] = lineSpan(value, start, end);
  const lines = value.slice(ls, le).split('\n');
  const split = (line: string): [string, string, string] => {
    const indent = /^\s*/.exec(line)?.[0] ?? '';
    const rest = line.slice(indent.length);
    const marker = LINE_PREFIX.exec(rest)?.[0] ?? '';
    return [indent, marker, rest.slice(marker.length)];
  };
  const targets = lines.filter(line => !imageLine(line) && (lines.length === 1 || line.trim()));
  const remove = !keep && targets.length > 0 && targets.every(line => split(line)[1] === prefix);
  let firstDelta = 0;
  let total = 0;
  const next = lines.map((line, i) => {
    let out = line;
    if (!imageLine(line) && (lines.length === 1 || line.trim())) {
      const [indent, , text] = split(line);
      out = indent + (remove ? '' : prefix) + text;
    }
    if (i === 0) firstDelta = out.length - line.length;
    total += out.length - line.length;
    return out;
  });
  const ns = Math.max(ls, start + firstDelta);
  return { value: value.slice(0, ls) + next.join('\n') + value.slice(le), start: ns, end: Math.max(ns, end + total) };
}

/** 선택한 줄을 체크박스로 만들고, 이미 전부 체크박스면 체크를 뒤집는다(하나라도 비었으면 전부 채운다). */
export function toggleTask(value: string, start: number, end: number): TextEdit {
  const [ls, le] = lineSpan(value, start, end);
  const lines = value.slice(ls, le).split('\n');
  const targets = lines.filter(line => !imageLine(line) && (lines.length === 1 || line.trim()));
  if (targets.every(line => TASK_LINE.test(line))) {
    const mark = targets.every(line => TASK_LINE.exec(line)?.[2] !== ' ') ? ' ' : 'x';
    const next = lines.map(line => line.replace(TASK_LINE, `$1${mark}]`));
    return { value: value.slice(0, ls) + next.join('\n') + value.slice(le), start, end };
  }
  let firstDelta = 0;
  let total = 0;
  const next = lines.map((line, i) => {
    let out = line;
    if (!imageLine(line) && !TASK_LINE.test(line) && (lines.length === 1 || line.trim())) {
      const indent = /^\s*/.exec(line)?.[0] ?? '';
      const rest = line.slice(indent.length);
      out = `${indent}- [ ] ${rest.slice(LINE_PREFIX.exec(rest)?.[0].length ?? 0)}`;
    }
    if (i === 0) firstDelta = out.length - line.length;
    total += out.length - line.length;
    return out;
  });
  const ns = Math.max(ls, start + firstDelta);
  return { value: value.slice(0, ls) + next.join('\n') + value.slice(le), start: ns, end: Math.max(ns, end + total) };
}

/** at 은 대괄호 안 글자의 자리다. 체크박스 표식이 아니면 null. */
export function flipTask(value: string, at: number): string | null {
  const mark = value[at];
  if (value[at - 1] !== '[' || value[at + 1] !== ']' || (mark !== ' ' && mark !== 'x' && mark !== 'X')) return null;
  return value.slice(0, at) + (mark === ' ' ? 'x' : ' ') + value.slice(at + 1);
}

/** offset 은 목록 항목 표식('-'·'1.')이 시작하는 자리다(Markdown 해석기가 주는 항목 위치). */
export function toggleTaskAt(value: string, offset: number): string | null {
  const m = ITEM_TASK.exec(value.slice(offset, offset + 32));
  return m ? flipTask(value, offset + m[0].length - 2) : null;
}

export function taskMarks(value: string): { at: number; checked: boolean }[] {
  const marks: { at: number; checked: boolean }[] = [];
  for (const m of value.matchAll(TASK_MARK)) marks.push({ at: m.index + m[0].length - 2, checked: m[1] !== ' ' });
  return marks;
}

export function moveLines(value: string, start: number, end: number, up: boolean): TextEdit | null {
  const [ls, le] = lineSpan(value, start, end);
  const block = value.slice(ls, le);
  if (up) {
    if (ls === 0) return null;
    const ps = lineStart(value, ls - 1);
    const shift = ps - ls;
    return { value: `${value.slice(0, ps)}${block}\n${value.slice(ps, ls - 1)}${value.slice(le)}`, start: start + shift, end: end + shift };
  }
  if (le >= value.length) return null;
  const ne = lineEnd(value, le + 1);
  const shift = ne - le;
  return { value: `${value.slice(0, ls)}${value.slice(le + 1, ne)}\n${block}${value.slice(ne)}`, start: start + shift, end: end + shift };
}

/**
 * 블록(표·코드·구분선)을 앞뒤 빈 줄과 함께 넣는다 — 앞 문단에 붙으면 '---' 는 제목 밑줄로, 표는 문단으로 읽힌다.
 * select 는 블록 시작 기준 선택 범위이고, 없으면 블록 다음 줄에 커서를 둔다.
 */
export function insertBlock(value: string, start: number, end: number, block: string, select?: readonly [number, number]): TextEdit {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const lead = !before || before.endsWith('\n\n') ? '' : before.endsWith('\n') ? '\n' : '\n\n';
  const trail = !after ? '\n' : after.startsWith('\n\n') ? '' : after.startsWith('\n') ? '\n' : '\n\n';
  const at = start + lead.length;
  const [from, to] = select ?? [block.length + 1, block.length + 1];
  return { value: before + lead + block + trail + after, start: at + from, end: at + to };
}

export function isUrl(text: string): boolean { return URL_TEXT.test(text); }

/** 선택을 링크로 감싼다. 주소를 모르면 채울 자리에 커서를 둔다. */
export function linkSelection(value: string, start: number, end: number, url = ''): TextEdit {
  const selected = value.slice(start, end);
  const bare = !url && isUrl(selected);
  const label = bare ? '' : selected;
  const href = bare ? selected : url;
  const text = `[${label}](${href})`;
  const caret = !label ? start + 1 : !href ? start + label.length + 3 : start + text.length;
  return { value: value.slice(0, start) + text + value.slice(end), start: caret, end: caret };
}

export function diffRange(before: string, after: string): { from: number; to: number; insert: string } {
  const limit = Math.min(before.length, after.length);
  let from = 0;
  while (from < limit && before[from] === after[from]) from++;
  // 서로게이트 쌍을 가르지 않도록 물러선다.
  if (from > 0 && /[\uD800-\uDBFF]/.test(before[from - 1] ?? '')) from--;
  let tail = 0;
  while (tail < limit - from && before[before.length - 1 - tail] === after[after.length - 1 - tail]) tail++;
  if (tail > 0 && /[\uDC00-\uDFFF]/.test(before[before.length - tail] ?? '')) tail--;
  return { from, to: before.length - tail, insert: after.slice(from, after.length - tail) };
}
