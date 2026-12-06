import { useEffect, useLayoutEffect, useRef, useState, type ClipboardEvent, type ComponentType, type JSX, type KeyboardEvent, type MutableRefObject } from 'react';
import type { MemoEditorSession } from './editorSession.js';
import { bodyPasteEdit, filterInserts, insertStamp, runSlash, slashQuery, type InsertId } from './insertMenu.js';
import type { LiveBlock } from './liveBlocks.js';
import type { BodyCaret, BodyEdge } from './MemoBody.js';
import { MemoInsertMenu } from './MemoInsertMenu.js';
import { LiveBlockView } from './MemoLiveBody.js';
import { caretRect, caretText, inlineShortcut, lineRect, pointFromXY, prepareBlock, resolvePath, selectionPoints, selectOffsets, setSelection } from './richDom.js';
import { blockLead, readBlock, remapOffset, sameBlock, stableBlock, stripLead, type RichRead } from './richText.js';
import { tableEnter, tableMove } from './tableEditing.js';
import { continueList, indentLines, moveLines, toggleTask, wrapSelection, type TextEdit } from './textEditing.js';
import type { MemoText } from './ui.js';
import { isMemoTint, paintTint, tintClass, type MemoTint, type Tint, type TintPaint } from '../tints.js';
import { lastTint } from './tintMemory.js';

/** 도구 줄·단축키가 입력 칸처럼 다루는 창구. 값과 선택은 Markdown 원문 기준이다. */
export interface RichField {
  rich: true; value: string; selectionStart: number; selectionEnd: number;
  setSelectionRange: (start: number, end: number) => void; focus: (options?: { preventScroll?: boolean }) => void;
  apply: (edit: TextEdit) => void;
  /** 굵게·기울임·취소선을 브라우저 서식 명령으로 건다(커서만 있으면 이어 칠 글자에 걸린다). 못 걸면 false. */
  format: (marker: string) => boolean;
  /** 고른 글자에 색을 칠한다(M12 (F)). 커서만 있으면 이어 칠 글자에 건다. 못 걸면 false. */
  tint: (paint: TintPaint) => boolean;
  pointAt: (x: number, y: number) => number | null;
  place: (at: BodyCaret & { clickY?: number | undefined }) => void;
}
interface MemoRichBlockProps {
  tr: MemoText; editor: MemoEditorSession; locked: boolean; locale: string | undefined;
  Markdown: ComponentType<{ text: string; onToggleTask?: (offset: number) => void }>;
  /** 블록 원문. block 이 없으면 빈 줄이고, settling 이면 칸이 여러 블록에 걸친 순간이라 다음 렌더를 기다린다. */
  source: string; block: LiveBlock | undefined; settling: boolean;
  fieldRef: MutableRefObject<RichField | null>;
  caret: BodyCaret; setCaret: (caret: BodyCaret) => void;
  /** commit 은 이어 치는 글자, apply 는 도구·단축키가 한 번에 바꾼 원문이다(실행취소 한 단계). */
  commit: (value: string) => void; apply: (value: string) => void;
  edge: BodyEdge; move: (up: boolean, start: number, end: number) => boolean; selectAll: () => void;
  undo: (redo: boolean) => void;
  /** 이 블록은 서식 그대로 고치면 원문 일부를 잃는다 — 원문 칸으로 바꿔 달라. */
  unsafe: () => void;
  placeholder?: string;
}
const COMMAND: Record<string, string> = { '**': 'bold', '*': 'italic', '~~': 'strikeThrough' };
const noop = (): void => undefined;
/** 삽입 목록(w-56)의 폭 — 칸 오른쪽 밖으로 나가지 않게 당긴다. */
const MENU_WIDTH = 224;

/** §5.13 MEMO M13 (H) — 열린 블록을 읽는 화면과 같은 모양으로 고친다. 서식 기호는 보이지 않고 원문은 입력마다 다시 적힌다. */
export function MemoRichBlock({ tr, editor, locked, locale, Markdown, source, block, settling, fieldRef, caret, setCaret, commit, apply: commitEdit, edge, move, selectAll, undo, unsafe, placeholder }: MemoRichBlockProps): JSX.Element {
  const rootRef = useRef<HTMLDivElement>(null); const srcRef = useRef<HTMLDivElement>(null); const probeRef = useRef<HTMLDivElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  const built = useRef(false);
  /** 마지막으로 적은 원문과 그 선택 — 다시 그린 뒤 커서를 되세운다. */
  const last = useRef<{ value: string; start: number; end: number; focus: boolean } | null>(null);
  const verifying = useRef<{ source: string; probe: string } | null>(null);
  const [probe, setProbe] = useState<string | null>(null);
  const kind = block?.kind ?? 'blank';
  const atomic = kind === 'hr';

  const snapshot = (cut: boolean): { value: string; start: number; end: number; read: RichRead | null } => {
    const root = rootRef.current;
    const clamp = (at: number): number => Math.min(Math.max(at, 0), source.length);
    if (!root || !built.current || atomic) return { value: source, start: atomic ? source.length : clamp(caret.start), end: atomic ? source.length : clamp(caret.end), read: null };
    const points = selectionPoints(root);
    const read = readBlock(root, source, cut && points ? points : []);
    const start = points ? read.offsetOf(points[0]) : null; const end = points ? read.offsetOf(points[1]) : null;
    if (start === null || end === null) return { value: read.value, start: Math.min(caret.start, read.value.length), end: Math.min(caret.end, read.value.length), read };
    return { value: read.value, start: Math.min(start, end), end: Math.max(start, end), read };
  };
  /**
   * 방금 친 글자가 줄 앞 표식을 닫았으면 그 블록으로 바꾼다: 문단 처음의 '- '·'1. '·'# '·'> ', 항목 처음의 '[ ] ', 빈 줄의 '```'·'---'.
   * 표식 글자는 지우고 원문의 줄 앞에 적는다 — 칸에는 글머리·체크박스·제목 모양만 남는다.
   */
  const blockShortcut = (root: HTMLElement): boolean => {
    if (kind !== 'paragraph' && kind !== 'blank' && kind !== 'list') return false;
    const at = caretText(root);
    if (!at || at.head !== at.own) return false;
    const take = (): RichRead => { at.node.data = at.node.data.slice(at.offset); return readBlock(root, source); };
    if (kind === 'list') {
      const box = /^\[([ xX]?)\] $/.exec(at.head);
      if (!box || root.querySelector('input')) return false;
      const now = take();
      apply({ value: `${now.value.slice(0, now.first)}[${box[1] && box[1] !== ' ' ? 'x' : ' '}] ${now.value.slice(now.first)}`, start: now.first + 4, end: now.first + 4 });
      return true;
    }
    const marker = /^([-*+]|\d{1,9}[.)]|#{1,6}|>) $/.exec(at.head)?.[1];
    if (marker) {
      const now = take();
      apply({ value: `${marker} ${now.value.slice(now.first)}`, start: marker.length + 1, end: marker.length + 1 });
      return true;
    }
    const alone = (at.head === '```' || at.head === '---') && (root.textContent ?? '').replaceAll('\u200b', '').trim() === at.head;
    if (!alone) return false;
    apply(at.head === '---' ? { value: '---\n', start: 4, end: 4 } : { value: '```\n\n```', start: 4, end: 4 });
    return true;
  };
  /** 브라우저가 바꾼 DOM 을 원문으로 적어 올린다. typed 는 글자를 친 입력이다(단축 변환은 그때만 본다). */
  const sync = (typed = false): void => {
    if (editor.composing || settling) return;
    const root = rootRef.current;
    if (typed && root && built.current && !atomic && kind !== 'code' && !locked) { if (blockShortcut(root)) return; inlineShortcut(root); }
    const now = snapshot(false);
    last.current = { value: now.value, start: now.start, end: now.end, focus: false };
    if (now.start !== caret.start || now.end !== caret.end) setCaret({ start: now.start, end: now.end });
    if (now.value !== source) commit(now.value);
  };
  const apply = (next: TextEdit): void => {
    last.current = { value: next.value, start: next.start, end: next.end, focus: true };
    setCaret({ start: next.start, end: next.end });
    if (next.value !== source) { commitEdit(next.value); return; }
    const root = rootRef.current;
    if (root && built.current && !atomic) { root.focus({ preventScroll: true }); selectOffsets(root, readBlock(root, source), next.start, next.end); }
  };
  const field: RichField = {
    rich: true,
    get value() { return snapshot(true).value; },
    get selectionStart() { return snapshot(true).start; },
    get selectionEnd() { return snapshot(true).end; },
    setSelectionRange: (start, end) => { const root = rootRef.current; if (root && built.current && !atomic) selectOffsets(root, readBlock(root, source), start, end); },
    focus: options => rootRef.current?.focus(options),
    apply,
    pointAt: (x, y) => {
      const root = rootRef.current;
      const point = root && built.current ? pointFromXY(root.ownerDocument, x, y) : null;
      return root && point && root.contains(point.node) ? snapshot(true).read?.offsetOf(point) ?? null : null;
    },
    format: marker => {
      const root = rootRef.current; const command = COMMAND[marker];
      if (!root || !command || locked || atomic || kind === 'code' || !built.current) return false;
      const doc = root.ownerDocument;
      if (!selectionPoints(root)) { root.focus({ preventScroll: true }); selectOffsets(root, readBlock(root, source), caret.start, caret.end); }
      let done = false;
      try { done = typeof doc.execCommand === 'function' && doc.execCommand(command); } catch { done = false; }
      if (done) sync();
      return done;
    },
    tint: paint => {
      const root = rootRef.current;
      if (!root || locked || atomic || kind === 'code' || !built.current) return false;
      let points = selectionPoints(root);
      if (!points) {
        const now = readBlock(root, source); const from = now.locate(caret.start); const to = now.locate(caret.end);
        points = from && to ? [from, to] : null;
      }
      if (!points) return false;
      const [from, to] = points;
      if (from.node === to.node && from.offset === to.offset) {
        // 이어 칠 글자: 폭 없는 글자 하나를 든 색 칸을 커서 자리에 세운다. 원문에는 글자를 치는 순간에 적힌다(굵게와 같다 — (H-1)).
        const holder = (from.node.nodeType === 1 ? from.node as Element : from.node.parentElement)?.closest('[data-color], [data-bg]');
        const current: Tint = { color: isMemoTint(holder?.getAttribute('data-color')) ? holder!.getAttribute('data-color') as MemoTint : null, bg: isMemoTint(holder?.getAttribute('data-bg')) ? holder!.getAttribute('data-bg') as MemoTint : null };
        const next = paintTint(current, paint);
        if (!next.color && !next.bg) return true;
        const doc = root.ownerDocument; const span = doc.createElement('span'); const text = doc.createTextNode('​');
        if (next.color) span.setAttribute('data-color', next.color);
        if (next.bg) span.setAttribute('data-bg', next.bg);
        span.className = tintClass(next); span.appendChild(text);
        const range = doc.createRange();
        try { range.setStart(from.node, from.offset); range.insertNode(span); } catch { return false; }
        root.focus({ preventScroll: true }); setSelection(root, { node: text, offset: 1 }, null);
        return true;
      }
      const out = readBlock(root, source, [], { from, to, tint: paint });
      if (out.value === source) return true;
      const start = out.offsetOf(from) ?? caret.start; const end = out.offsetOf(to) ?? caret.end;
      apply({ value: out.value, start: Math.min(start, end), end: Math.max(start, end) });
      return true;
    },
    place: at => {
      const root = rootRef.current;
      if (!root) return;
      root.focus({ preventScroll: at.clickY !== undefined });
      last.current = null;
      if (atomic || !built.current) return;
      const holder = root.firstChild;
      const node = at.path && holder ? resolvePath(holder, at.path) : null;
      let point = node ? { node, offset: Math.min(at.pathOffset ?? 0, node.nodeType === 3 ? (node as Text).data.length : node.childNodes.length) } : null;
      if (!point && at.x !== undefined && at.line) {
        const rect = lineRect(root, at.line);
        const hit = rect ? pointFromXY(root.ownerDocument, at.x, (rect.top + rect.bottom) / 2) : null;
        if (hit && root.contains(hit.node)) point = hit;
      }
      if (point) setSelection(root, point, null); else selectOffsets(root, readBlock(root, source), at.start, at.end);
      if (at.clickY === undefined) root.scrollIntoView?.({ block: 'nearest' });
    },
  };
  fieldRef.current = field;
  useEffect(() => () => { fieldRef.current = null; }, [fieldRef]);

  // 읽는 화면과 같은 렌더러로 그린 숨은 블록을 복사해 칸을 세운다. 같은 글·같은 서식이면 건드리지 않아 커서와 조합이 끊기지 않는다.
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root || settling || editor.composing) return;
    const doc = root.ownerDocument;
    const next = prepareBlock(doc, block ? srcRef.current?.firstElementChild ?? null : null);
    if (!built.current || !root.firstChild || !sameBlock(root, next, source)) {
      const had = doc.activeElement === root;
      root.replaceChildren(next);
      built.current = true;
      const fresh = readBlock(root, source);
      const keep = last.current;
      if (keep && keep.value === source && (had || keep.focus) && !atomic) {
        root.focus({ preventScroll: true });
        selectOffsets(root, fresh, remapOffset(source, fresh.value, keep.start), remapOffset(source, fresh.value, keep.end));
      }
      // 다시 적은 원문이 같은 모양으로 그려지는지 확인한다 — 아니면 이 칸에서 고칠 때 원문 일부가 사라진다.
      verifying.current = fresh.value === source || atomic ? null : { source, probe: fresh.value };
      if (verifying.current) setProbe(fresh.value);
    } else {
      const keep = last.current;
      if (keep?.focus && keep.value === source && !atomic) {
        root.focus({ preventScroll: true });
        const now = readBlock(root, source);
        selectOffsets(root, now, remapOffset(source, now.value, keep.start), remapOffset(source, now.value, keep.end));
      }
      const check = verifying.current;
      if (check && check.source === source && check.probe === probe && probeRef.current?.firstElementChild) {
        verifying.current = null;
        if (!stableBlock(prepareBlock(doc, probeRef.current.firstElementChild), root, check.probe)) unsafe();
      }
    }
    if (last.current) last.current.focus = false;
    if (source === '' && placeholder) root.setAttribute('data-placeholder', placeholder); else root.removeAttribute('data-placeholder');
  });

  const [active, setActive] = useState(0);
  const [dismissed, setDismissed] = useState<number | null>(null);
  const slash = locked || atomic ? null : slashQuery(source, caret.start, caret.end);
  // 링크 틀('[]()')은 서식 칸에서 글자로 보이지 않아 채울 수 없다 — 링크는 고른 글자 위에 주소를 붙여넣어 만든다.
  const items = slash ? filterInserts(slash.query, id => tr(`insert.${id}`)).filter(id => id !== 'link') : [];
  const from = slash && slash.from !== dismissed && items.length > 0 ? slash.from : null;
  const query = slash?.query;
  useEffect(() => { setActive(0); }, [from, query]);
  useEffect(() => { if (!slash) setDismissed(null); }, [slash === null]);
  // 삽입 목록은 커서 아래에 선다. 좌표는 CSS 변수로 넘겨 인라인 스타일을 쓰지 않는다.
  useLayoutEffect(() => {
    const frame = frameRef.current; const root = rootRef.current;
    if (from === null || !frame?.style || !root) return;
    const rect = caretRect(root) ?? lineRect(root, 'last'); const box = frame.getBoundingClientRect?.();
    if (!rect || !box) return;
    frame.style.setProperty('--memo-menu-x', `${Math.max(0, Math.min(rect.left - box.left, box.width - MENU_WIDTH))}px`);
    frame.style.setProperty('--memo-menu-y', `${rect.bottom - box.top + 4}px`);
  }, [from]);
  const pick = (id: InsertId): void => {
    if (from !== null) apply(runSlash(id, source, from, caret.start, insertStamp(new Date(), locale)));
  };

  const onLine = (line: 'first' | 'last'): boolean => {
    const root = rootRef.current;
    const at = root ? caretRect(root) : null; const edgeRect = root ? lineRect(root, line) : null;
    if (!at || !edgeRect) return true;
    // 같은 줄의 글자는 높이가 조금씩 달라도 반 줄 안에 든다.
    const half = (at.bottom - at.top) / 2;
    return line === 'first' ? at.top - edgeRect.top < half : edgeRect.bottom - at.bottom < half;
  };
  const enter = (soft: boolean): void => {
    const now = snapshot(true); const lead = blockLead(source);
    const insert = (text: string): TextEdit => ({ value: now.value.slice(0, now.start) + text + now.value.slice(now.end), start: now.start + text.length, end: now.start + text.length });
    if (atomic) { apply({ value: `${source}\n`, start: source.length + 1, end: source.length + 1 }); return; }
    if (kind === 'code') {
      // 울타리만 친 줄에서 Enter 는 코드 블록을 닫아 세운다 — 열린 채 두면 아래 줄이 전부 코드로 읽힌다.
      const fence = /^ {0,3}(`{3,}|~{3,})/.exec(now.value)?.[1] ?? '```';
      apply(!lead.closed && !now.value.includes('\n') ? { value: `${now.value}\n\n${fence}`, start: now.value.length + 1, end: now.value.length + 1 } : insert('\n'));
      return;
    }
    // 항목·인용 안의 줄바꿈(Shift+Enter)은 뒤에 글자가 있을 때만 적을 수 있다 — 빈 이어 쓰는 줄은 Markdown 에서 블록을 끝낸다.
    const inner = soft && (kind === 'list' || kind === 'quote') && now.end < (now.read?.last ?? now.value.length);
    if (inner) { apply(insert(`\n${lead.rest}`)); return; }
    if (soft && kind === 'table') return;
    apply((now.start === now.end ? tableEnter(now.value, now.start) : null) ?? continueList(now.value, now.start, now.end) ?? insert('\n'));
  };
  const keyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (locked || editor.composing || event.nativeEvent?.isComposing || settling) return;
    const mod = event.ctrlKey || event.metaKey;
    const bare = !mod && !event.altKey;
    const only = mod && !event.altKey && !event.shiftKey;
    const stop = (): void => { event.preventDefault(); event.stopPropagation(); };
    if (mod && !event.altKey && event.code === 'KeyZ') { stop(); undo(event.shiftKey); return; }
    if (only && event.code === 'KeyY') { stop(); undo(true); return; }
    if (only && (event.code === 'KeyA' || event.key.toLowerCase() === 'a')) { stop(); selectAll(); return; }
    if (from !== null && bare) {
      const id = items[active] ?? items[0];
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') { event.preventDefault(); setActive(index => (index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length); return; }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey && id) { event.preventDefault(); pick(id); return; }
      if (event.key === 'Escape') { stop(); setDismissed(from); return; }
    }
    const now = snapshot(true);
    const first = now.read?.first ?? 0; const end = now.read?.last ?? now.value.length;
    if ((from === null || event.key === 'Delete' || event.key === 'Backspace') && (atomic || now.start === now.end) && !event.shiftKey && bare) {
      const key = event.key === 'ArrowUp' && (atomic || onLine('first')) ? 'up'
        : event.key === 'ArrowDown' && (atomic || onLine('last')) ? 'down'
        : event.key === 'ArrowLeft' && (atomic || now.start <= first) ? 'left'
        : event.key === 'ArrowRight' && (atomic || now.start >= end) ? 'right'
        : event.key === 'Backspace' && (atomic || now.start <= first) ? 'back'
        : event.key === 'Delete' && (atomic || now.start >= end) ? 'del'
        : event.key === 'Escape' ? 'escape' : null;
      if ((key === 'back' || key === 'del') && atomic) { stop(); apply({ value: '', start: 0, end: 0 }); return; }
      if (key === 'back' && (kind === 'table' || kind === 'code')) { stop(); if (kind === 'code' && first === end) apply({ value: '', start: 0, end: 0 }); return; }
      if (key === 'del' && (kind === 'table' || kind === 'code')) { stop(); return; }
      if (key === 'back' && (kind === 'list' || kind === 'heading' || kind === 'quote')) {
        // 맨 앞 Backspace 는 먼저 줄 앞 표식(들여쓴 항목은 한 단)을 걷는다.
        stop();
        const out = kind === 'list' && (block?.depth ?? 0) > 0 ? indentLines(now.value, now.start, now.end, true) : null;
        apply(out ?? { value: stripLead(now.value), start: 0, end: 0 });
        return;
      }
      const rect = rootRef.current ? caretRect(rootRef.current) : null;
      if (key && edge(key, now.start - first, rect?.left)) { stop(); return; }
    }
    if (atomic) { if (event.key === 'Enter' && bare) { stop(); enter(false); } return; }
    if (event.key === 'Enter' && bare) { stop(); enter(event.shiftKey); return; }
    let next: TextEdit | null = null;
    if (event.key === 'Tab' && bare) next = (now.start === now.end ? tableMove(now.value, now.start, event.shiftKey) : null) ?? indentLines(now.value, now.start, now.end, event.shiftKey);
    else if (event.key === 'Enter' && only) next = toggleTask(now.value, now.start, now.end);
    else if ((event.key === 'ArrowUp' || event.key === 'ArrowDown') && event.altKey && !mod && !event.shiftKey) {
      next = moveLines(now.value, now.start, now.end, event.key === 'ArrowUp');
      if (!next && move(event.key === 'ArrowUp', now.start, now.end)) { event.preventDefault(); return; }
    }
    else if (only && event.code === 'KeyB') { stop(); if (!field.format('**')) apply(wrapSelection(now.value, now.start, now.end, '**')); return; }
    else if (only && event.code === 'KeyI') { stop(); if (!field.format('*')) apply(wrapSelection(now.value, now.start, now.end, '*')); return; }
    else if (mod && !event.altKey && event.shiftKey && event.code === 'KeyX') { stop(); if (!field.format('~~')) apply(wrapSelection(now.value, now.start, now.end, '~~')); return; }
    else if (mod && !event.altKey && event.shiftKey && event.code === 'KeyH') { stop(); field.tint(lastTint()); return; }
    if (!next) return;
    event.preventDefault(); apply(next);
  };
  const paste = (event: ClipboardEvent<HTMLDivElement>): void => {
    event.preventDefault();
    if (locked || editor.composing || atomic) return;
    const text = event.clipboardData?.getData('text/plain') ?? '';
    const html = event.clipboardData?.getData('text/html') ?? '';
    const markdown = event.clipboardData?.getData('text/markdown') ?? '';
    if (!text && !html && !markdown) return;
    const now = snapshot(true);
    const next = bodyPasteEdit(now.value, now.start, now.end, { text, html, markdown }, kind);
    if (next) apply(next);
  };
  // 복사는 서식 기호가 든 원문을 준다 — 메모에 다시 붙이면 서식이 그대로 살아난다.
  const copy = (event: ClipboardEvent<HTMLDivElement>, cut: boolean): void => {
    const now = snapshot(true);
    if (now.start === now.end || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', now.value.slice(now.start, now.end));
    event.preventDefault();
    if (cut && !locked) apply({ value: now.value.slice(0, now.start) + now.value.slice(now.end), start: now.start, end: now.start });
  };

  const latest = useRef({ sync, enter, undo, snapshot, setCaret, caret });
  latest.current = { sync, enter, undo, snapshot, setCaret, caret };
  useEffect(() => {
    const root = rootRef.current; const doc = root?.ownerDocument;
    if (!root?.addEventListener || !doc?.addEventListener) return;
    const before = (event: Event): void => {
      const type = (event as InputEvent).inputType;
      if (type === 'insertParagraph' || type === 'insertLineBreak') { if (!(event as InputEvent).isComposing) { event.preventDefault(); latest.current.enter(type === 'insertLineBreak'); } }
      else if (type === 'historyUndo' || type === 'historyRedo') { event.preventDefault(); latest.current.undo(type === 'historyRedo'); }
      else if (type === 'insertFromDrop' || type === 'deleteByDrag') event.preventDefault();
    };
    // 복사해 넣은 체크박스에는 React 처리기가 없다 — 눌린 뒤의 상태를 원문에 적는다.
    const click = (event: Event): void => { if ((event.target as Element | null)?.matches?.('input[type="checkbox"]')) latest.current.sync(); };
    const track = (): void => {
      if (editor.composing || !built.current || !selectionPoints(root)) return;
      const now = latest.current.snapshot(false); const at = latest.current.caret;
      if (now.start !== at.start || now.end !== at.end) latest.current.setCaret({ start: now.start, end: now.end });
    };
    root.addEventListener('beforeinput', before); root.addEventListener('click', click); doc.addEventListener('selectionchange', track);
    return () => { root.removeEventListener('beforeinput', before); root.removeEventListener('click', click); doc.removeEventListener('selectionchange', track); };
  }, [editor]);

  return <div ref={frameRef} className="relative">
    <div ref={srcRef} hidden aria-hidden="true">
      {block && !settling && <LiveBlockView id="rich" text={source} kind={block.kind} level={block.level} depth={block.depth} Markdown={Markdown} toggle={noop} />}
    </div>
    <div ref={probeRef} hidden aria-hidden="true">
      {block && probe !== null && <LiveBlockView id="rich" text={probe} kind={block.kind} level={block.level} depth={block.depth} Markdown={Markdown} toggle={noop} />}
    </div>
    <div ref={rootRef} role="textbox" aria-multiline="true" aria-label={tr('body')} data-memo-rich data-rich-paste="true" tabIndex={0}
      contentEditable={!locked && !atomic} suppressContentEditableWarning spellCheck={false}
      className={`relative outline-none [&_input]:cursor-pointer data-[placeholder]:before:pointer-events-none data-[placeholder]:before:absolute data-[placeholder]:before:text-gray-600 data-[placeholder]:before:content-[attr(data-placeholder)] ${atomic ? 'rounded focus:bg-blue-500/10' : 'cursor-text'}`}
      onKeyDown={keyDown} onInput={event => sync(((event.nativeEvent as InputEvent).inputType ?? '').startsWith('insert'))} onPaste={paste} onCopy={event => copy(event, false)} onCut={event => copy(event, true)}
      onDrop={event => event.preventDefault()}
      onCompositionStart={() => { editor.composing = true; }}
      onCompositionEnd={() => { editor.composing = false; sync(true); }} />
    {from !== null && <div data-memo-insert-anchor className="absolute left-[var(--memo-menu-x,0px)] top-[var(--memo-menu-y,1.75rem)] z-[6]">
      <MemoInsertMenu tr={tr} items={items} active={active} hover={setActive} pick={pick} />
    </div>}
    <span role="status" className="sr-only">{from !== null ? tr(`insert.${items[active] ?? items[0] ?? 'todo'}`) : ''}</span>
  </div>;
}
