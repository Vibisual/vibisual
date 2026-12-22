import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type ComponentType, type DragEvent, type JSX, type MouseEvent, type ReactNode, type RefObject } from 'react';
import type { MemoBodyClipboard } from '../host.js';
import { memoImageInsertionPoint } from '../memoImages.js';
import { readMemoImage, type MemoImage } from '../memoImageSyntax.js';
import { blockAt, endRange, itemSource, rangeOf, sourceOffset, splitBlocks, type LiveBlock, type LiveRange } from './liveBlocks.js';
import type { BodyCaret } from './MemoBody.js';
import { useLiveDrag } from './liveDrag.js';
import { liveSelection, liveSourceOffset, selectionBackward } from './liveSelection.js';
import { nodePath, pointFromXY } from './richDom.js';
import { shownSource } from './richText.js';

type Markdown = ComponentType<{ text: string; onToggleTask?: (offset: number) => void }>;
interface MemoLiveBodyProps {
  body: string; range: LiveRange | null; locked: boolean; Markdown: Markdown;
  segment: string; activeBlock: LiveBlock | undefined;
  /** 편집 중인 블록 칸. range 가 있을 때만 그린다. */
  children: ReactNode;
  /** 칸이 서식 모양 그대로다(M13 (H)) — 자리를 따로 잡지 않고 블록 흐름에 그대로 둔다. */
  flow: boolean;
  undo: (redo: boolean) => void;
  /** M12 (F) — Ctrl/Cmd+Shift+H: 고른 글자에 마지막 색을 다시 건다. */
  tintLast?: () => void;
  /** 서식 화면에서 고른 범위의 원문(서식 기호 포함)을 돌려준다. cut 이면 그 범위를 지운다. */
  copySelection: (start: number, end: number, cut: boolean) => string;
  /** 서식 화면에서 고른 범위를 붙여넣은 글로 바꾼다. 바꿨으면 true — 브라우저 기본 붙여넣기를 막는다. */
  pasteSelection: (start: number, end: number, clip: MemoBodyClipboard) => boolean;
  activate: (range: LiveRange | null, caret?: BodyCaret, clickY?: number) => void;
  toggleTask: (offset: number) => void;
  /** 본문 바깥(제목·태그·창 밖)으로 손이 가면 칸을 닫는다. 도구 줄·대화상자·삽입 목록은 예외. */
  keepInside: (target: Element) => boolean;
  /** 빈 메모에서 칸 아래에 보이는 빠른 삽입 안내. */
  hint: string | null;
  selectAll: () => void;
  deleteSelection: (start: number, end: number) => void;
  /** 도구 줄이 서식 화면에서 고른 글자를 읽을 수 있게 뿌리를 밖에서 쥔다. */
  rootRef: RefObject<HTMLDivElement>;
  renderImage: (block: LiveBlock, image: MemoImage) => ReactNode;
  onFileDrop: (files: FileList, at: number) => void;
  onImageDrop: (at: number) => void;
  imageDragging: () => boolean;
  composing: () => boolean;
  /** 끌기 선택이 열린 칸 밖에 걸쳐 끝났다(M13 (J)·(J-5)) — 칸을 닫고 이 원문 범위를 서식 화면 선택으로 세운다. */
  selectSpan: (start: number, end: number, backward: boolean) => void;
  /** 끌기가 원문 칸을 벗어났거나(inside) 밖에서 시작해 닿았다 — 칸을 닫고 선택의 닻에서 잇는다. */
  leaveField: (inside: boolean, x: number, y: number) => void;
}

// 블록 사이 간격은 원문의 빈 줄이 맡으므로 서식 모양 자체의 위아래 여백은 지운다.
// 인용의 원문 줄바꿈은 화면에서도 줄바꿈이다(M13 (A)) — 아니면 원문 칸이 서식보다 길어진다.
// 항목 사이 여백·옅은 번호 색도 지운다: 원문 칸은 줄 높이만으로 쌓이고 번호를 글자 색으로 쓴다(M13 (G)).
const FLAT = '[&_.prose>*]:!my-0 [&_.prose_li]:!my-0 [&_.prose]:text-[15px] [&_.prose]:leading-7 [&_.prose_p]:whitespace-pre-line [&_.prose]:[--tw-prose-counters:var(--color-gray-200)]';
/** 목록 한 단의 폭은 서식 모양의 표식 여백(2em)이다. 원문 칸(MemoBody)은 한 단 더 들여 표식을 그 여백에 세운다. */
export const LIST_PAD = ['', 'pl-[2em]', 'pl-[4em]', 'pl-[6em]', 'pl-[8em]', 'pl-[10em]', 'pl-[12em]', 'pl-[14em]'] as const;
function spacing(block: Pick<LiveBlock, 'kind' | 'level'>): string {
  if (block.kind === 'heading') return block.level === 1 ? 'pt-3' : 'pt-2';
  if (block.kind === 'table' || block.kind === 'code' || block.kind === 'hr') return 'py-1';
  return '';
}

/** 블록 id 는 앞 블록은 시작 자리, 뒤 블록은 끝에서 센 자리라 편집 중 칸에서 글자가 늘어도 그 블록들이 다시 그려지지 않는다. */
export const LiveBlockView = memo(function LiveBlockView({ id, text, kind, level, depth, Markdown, toggle }: {
  id?: string; text: string; kind: LiveBlock['kind']; level: number | undefined; depth?: number | undefined; Markdown: Markdown; toggle: ((id: string, offset: number) => void) | null;
}): JSX.Element {
  if (kind === 'blank') return <div data-block={id} className="h-7" />;
  const item = kind === 'list' ? itemSource(text) : { text, cut: 0 };
  return <div data-block={id} className={`${FLAT} ${spacing({ kind, ...(level ? { level } : {}) })} ${LIST_PAD[depth ?? 0] ?? ''}`}>
    <div className="min-h-7"><Markdown text={shownSource(item.text)} {...(id && toggle ? { onToggleTask: (offset: number) => toggle(id, offset + item.cut) } : {})} /></div>
  </div>;
});

/** 누른 자리까지 보인 글자. 브라우저마다 이름이 다른 두 API 를 차례로 쓴다. */
function shownBefore(element: HTMLElement, x: number, y: number): { text: string; node: Node; path: number[] | null; offset: number } | null {
  const doc = element.ownerDocument;
  const hit = pointFromXY(doc, x, y);
  if (!hit || !element.contains(hit.node)) return null;
  const range = doc.createRange();
  range.setStart(element, 0); range.setEnd(hit.node, hit.offset);
  return { text: range.toString(), node: hit.node, path: nodePath(element, hit.node), offset: hit.offset };
}

export function liveBodyPoint(body: string, target: Element, x?: number, y?: number): {
  range: LiveRange; caret: BodyCaret; kind?: LiveBlock['kind']; measured?: boolean;
} {
  const holder = target.closest<HTMLElement>('[data-block]');
  const id = holder?.dataset['block'];
  const offset = id?.startsWith('a') ? body.length - Number(id.slice(1)) : Number(id?.slice(1));
  const block = holder && id ? blockAt(splitBlocks(body), offset) : undefined;
  if (!holder || !block) return { range: endRange(body), caret: { start: 0, end: 0 } };
  const source = body.slice(block.start, block.end);
  const shown = x === undefined || y === undefined ? null : shownBefore(holder, x, y);
  const at = shown ? liveSourceOffset(holder, source, shown.node, shown.offset, shown.text) : source.length;
  return { range: rangeOf(body, block), kind: block.kind, measured: shown !== null,
    caret: { start: at, end: at, ...(shown?.path ? { path: shown.path, pathOffset: shown.offset } : {}) } };
}

/** §5.13 MEMO M13 — 본문은 늘 서식 모양이고, 열린 블록도 같은 모양으로 고친다(flow). 서식 그대로 고칠 수 없는 블록만 원문 칸이다. */
export function MemoLiveBody({ body, range, segment, activeBlock, locked, Markdown, children, flow, undo, tintLast, copySelection, pasteSelection, activate, toggleTask, keepInside, hint, selectAll, deleteSelection, rootRef, renderImage, onFileDrop, onImageDrop, imageDragging, composing, selectSpan, leaveField }: MemoLiveBodyProps): JSX.Element {
  const latest = useRef({ body, range, segment, activate, toggleTask });
  latest.current = { body, range, segment, activate, toggleTask };
  useLiveDrag(rootRef, {
    composing, leave: leaveField,
    span: field => {
      const { body: text, range: open, segment: source } = latest.current; const root = rootRef.current;
      const picked = root && open ? liveSelection(root, text, { root: field, start: open.start, source }) : null;
      if (!root || !picked) return false;
      selectSpan(picked.start, picked.end, selectionBackward(root));
      return true;
    },
  });
  const open = range !== null;
  // 끝 빈 곳에서 연 새 줄은 아래 여백 자리를 쓴다. 첫 글자로 실제 줄이 돼도 그 줄을 쓰는 동안은 여백을 되살리지 않아 아래 칸이 밀리지 않는다.
  const endLine = useRef(false);
  if (!range || range.tail > 0) endLine.current = false; else if (range.lead) endLine.current = true;
  // 원문이 서식보다 길면 칸이 뒤 블록 위로 펼쳐진다. 그때만 그림자로 겹침을 알린다.
  const placeRef = useRef<HTMLDivElement>(null); const editRef = useRef<HTMLDivElement>(null);
  const [spill, setSpill] = useState(false);
  const [dropCue, setDropCue] = useState<{ start: number; before: boolean } | null>(null);
  useLayoutEffect(() => {
    const place = placeRef.current; const box = editRef.current;
    if (!place || !box) { setSpill(false); return; }
    const measure = (): void => setSpill(box.offsetHeight > place.offsetHeight + 1);
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure); observer.observe(box); observer.observe(place);
    return () => observer.disconnect();
  }, [open, activeBlock, flow]);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event): void => {
      const target = event.target as Element | null;
      if (!target || !(target instanceof Element) || rootRef.current?.contains(target) || keepInside(target)
        || target.closest('[data-text-field-menu]')) return;
      latest.current.activate(null);
    };
    const doc = rootRef.current?.ownerDocument;
    doc?.addEventListener('pointerdown', close, true); doc?.addEventListener('focusin', close, true);
    return () => { doc?.removeEventListener('pointerdown', close, true); doc?.removeEventListener('focusin', close, true); };
  }, [open, keepInside]);

  const resolve = (id: string): number => {
    const { body: text } = latest.current;
    return id.startsWith('a') ? text.length - Number(id.slice(1)) : Number(id.slice(1));
  };
  const toggle = useRef((id: string, offset: number): void => { latest.current.toggleTask(resolve(id) + offset); }).current;

  const end = range ? body.length - range.tail : 0;
  const beforeText = range ? (range.lead ? body : range.start > 0 ? body.slice(0, range.start - 1) : '') : body;
  const afterText = range && !range.lead && range.tail > 0 ? body.slice(end + 1) : '';
  const hasBefore = range ? (range.lead ? body !== '' : range.start > 0) : body !== '';
  const hasAfter = !!range && !range.lead && range.tail > 0;
  const before = useMemo(() => hasBefore ? splitBlocks(beforeText) : [], [beforeText, hasBefore]);
  const after = useMemo(() => hasAfter ? splitBlocks(afterText) : [], [afterText, hasAfter]);
  const cue = (start: number, before: boolean): ReactNode => dropCue?.start === start && dropCue.before === before
    ? <div aria-hidden="true" className="pointer-events-none relative h-0 before:absolute before:inset-x-0 before:h-0.5 before:rounded-full before:bg-blue-400" />
    : null;
  const imageOccurrences = new Map<string, number>();
  const view = (block: LiveBlock, id: string): JSX.Element => {
    const source = body.slice(block.start, block.end);
    const image = block.kind === 'image' ? readMemoImage(source) : null;
    let key = id;
    if (image) {
      const occurrence = (imageOccurrences.get(image.assetId) ?? 0) + 1;
      imageOccurrences.set(image.assetId, occurrence);
      key = `${image.assetId}-${occurrence}`;
    }
    return <div key={key}>
      {cue(block.start, true)}
      {image ? <div data-block={id} data-memo-image-block="">{renderImage(block, image)}</div>
        : <LiveBlockView id={id} text={source} kind={block.kind} level={block.level} depth={block.depth} Markdown={Markdown} toggle={locked ? null : toggle} />}
      {cue(block.start, false)}
    </div>;
  };

  const dropPoint = (event: DragEvent<HTMLDivElement>): { at: number; start: number; before: boolean } => {
    const target = event.target as HTMLElement;
    const holder = target.closest<HTMLElement>('[data-block], [data-memo-active-block]');
    const block = holder?.dataset['block'] ? blockAt(splitBlocks(body), resolve(holder.dataset['block']))
      : holder?.hasAttribute('data-memo-active-block') ? activeBlock && range
        ? { ...activeBlock, start: range.start, end }
        : undefined : undefined;
    if (!holder || !block) return { at: body.length, start: body.length, before: false };
    const rect = holder.getBoundingClientRect?.();
    const before = rect ? event.clientY < rect.top + rect.height / 2 : true;
    const surface = target.closest<HTMLElement>('[data-memo-rich]') ?? holder;
    const shown = block.kind === 'paragraph' ? shownBefore(surface, event.clientX, event.clientY) : null;
    const at = shown ? block.start + sourceOffset(body.slice(block.start, block.end), shown.text) : before ? block.start : block.end;
    const safe = memoImageInsertionPoint(body, at);
    return { at: safe, start: block.start, before: safe === block.start || (safe < block.end && before) };
  };
  const hasFiles = (event: DragEvent<HTMLDivElement>): boolean => Array.from(event.dataTransfer?.types ?? []).includes('Files');
  const dragOver = (event: DragEvent<HTMLDivElement>): void => {
    const moving = imageDragging();
    if (locked || (!moving && !hasFiles(event))) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = moving ? 'move' : 'copy';
    const { start, before } = dropPoint(event);
    setDropCue(previous => previous?.start === start && previous.before === before ? previous : { start, before });
  };
  const drop = (event: DragEvent<HTMLDivElement>): void => {
    setDropCue(null);
    const moving = imageDragging();
    const files = event.dataTransfer?.files;
    if (locked || (!moving && !files?.length)) return;
    event.preventDefault(); event.stopPropagation();
    const { at } = dropPoint(event);
    if (moving) onImageDrop(at);
    else if (files?.length) onFileDrop(files, at);
  };

  const click = (event: MouseEvent<HTMLDivElement>): void => {
    if (locked) return;
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, button, [role="listbox"], [data-memo-rich], [data-memo-image-block]')) return;
    // 서식 모양의 글자를 끌어 고른 중이면 복사할 수 있게 칸을 열지 않는다.
    const picked = target.ownerDocument?.getSelection?.();
    if (picked && !picked.isCollapsed && rootRef.current?.contains(picked.anchorNode)) return;
    const holder = target.closest<HTMLElement>('[data-block]');
    const text = latest.current.body;
    if (!holder) {
      if (target === rootRef.current) activate(endRange(text), { start: 0, end: 0 }, event.clientY);
      return;
    }
    const point = liveBodyPoint(text, target, event.clientX, event.clientY);
    activate(point.range, point.caret, event.clientY);
  };

  // 서식 화면에서 고른 글자는 원문으로 복사한다 — 메모에 다시 붙이면 서식이 살아난다. 열린 칸 안의 복사는 그 칸이 맡는다.
  const clip = (event: ClipboardEvent<HTMLDivElement>, cut: boolean): void => {
    if (!flow || (event.target instanceof Element && event.target.closest('[data-memo-rich], textarea, input'))) return;
    const selected = rootRef.current ? liveSelection(rootRef.current, body) : null;
    if (!selected || !event.clipboardData) return;
    event.clipboardData.setData('text/plain', copySelection(selected.start, selected.end, cut && !locked));
    event.preventDefault();
  };
  // 블록을 넘겨 끌어 고르면 칸이 닫혀 선택이 편집할 수 없는 서식 화면에 남는다 — 브라우저가 붙여넣지 않으므로 원문 범위를 직접 바꾼다.
  const paste = (event: ClipboardEvent<HTMLDivElement>): void => {
    if (locked || event.defaultPrevented || composing() || (event.target instanceof Element && event.target.closest('[data-memo-rich], textarea, input'))) return;
    const data = event.clipboardData;
    const selected = data && rootRef.current ? liveSelection(rootRef.current, body) : null;
    if (!data || !selected) return;
    const clip = { text: data.getData('text/plain'), html: data.getData('text/html'), markdown: data.getData('text/markdown') };
    if (pasteSelection(selected.start, selected.end, clip)) { event.preventDefault(); event.stopPropagation(); }
  };
  const views = before.map(block => view(block, `b${block.start}`));
  if (range) views.push(<div key="active" data-memo-active-block="" className="relative">
    {cue(range.start, true)}
    {/* 서식 높이로 자리를 잡고 원문 칸은 그 위에 겹쳐 아래로만 자란다(M13 (F)). */}
    {activeBlock && !flow && <div ref={placeRef} aria-hidden="true" className="pointer-events-none invisible">
      <LiveBlockView text={segment} kind={activeBlock.kind} level={activeBlock.level} depth={activeBlock.depth} Markdown={Markdown} toggle={null} />
    </div>}
    {flow ? children : <div ref={editRef} className={activeBlock ? `absolute inset-x-0 top-0 z-[5] min-h-full bg-gray-900 ${spacing(activeBlock)} ${spill ? 'rounded-b-md shadow-[0_10px_14px_-10px_rgb(0_0_0/0.6)]' : ''}` : undefined}>{children}</div>}
    {cue(range.start, false)}
  </div>);
  for (const block of after) views.push(view({ ...block, start: block.start + end + 1, end: block.end + end + 1 }, `a${afterText.length - block.start}`));
  return <div ref={rootRef} data-select-scope="body" data-memo-body-drop="" onClick={click}
    onDragOver={dragOver} onDrop={drop} onDragEnd={() => setDropCue(null)}
    onDragLeave={event => { if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget as Node)) setDropCue(null); }}
    onCopy={event => clip(event, false)} onCut={event => clip(event, true)} onPaste={paste} tabIndex={0} onKeyDown={event => {
    if (locked || event.defaultPrevented || event.nativeEvent?.isComposing) return;
    if (event.target instanceof Element && event.target.closest('textarea, input, [data-memo-rich]')) return;
    if (flow && (event.ctrlKey || event.metaKey) && !event.altKey && (event.code === 'KeyZ' || (event.code === 'KeyY' && !event.shiftKey))) {
      event.preventDefault(); event.stopPropagation(); undo(event.code === 'KeyY' || event.shiftKey); return;
    }
    if (event.target instanceof Element && event.target.closest('button, [data-memo-image-block]')) return;
    if (!locked && !event.defaultPrevented && !event.nativeEvent?.isComposing && (event.ctrlKey || event.metaKey)
      && !event.altKey && !event.shiftKey && (event.code === 'KeyA' || event.key.toLowerCase() === 'a')) {
      event.preventDefault(); event.stopPropagation(); selectAll();
    }
    if (tintLast && (event.ctrlKey || event.metaKey) && !event.altKey && event.shiftKey && event.code === 'KeyH') {
      event.preventDefault(); event.stopPropagation(); tintLast(); return;
    }
    if (!event.ctrlKey && !event.metaKey && !event.altKey && (event.key === 'Delete' || event.key === 'Backspace')) {
      const selected = rootRef.current ? liveSelection(rootRef.current, body) : null;
      if (selected) { event.preventDefault(); event.stopPropagation(); deleteSelection(selected.start, selected.end); }
    }
  }} className={`min-h-[40vh] text-[15px] leading-7 text-gray-200 outline-none ${endLine.current ? '' : 'pb-7'} ${locked ? '' : 'cursor-text'}`}>
    {views}
    {dropCue?.start === body.length && !range && cue(body.length, false)}
    {hint && <p className="pointer-events-none pt-2 text-xs text-gray-600">{hint}</p>}
  </div>;
}

