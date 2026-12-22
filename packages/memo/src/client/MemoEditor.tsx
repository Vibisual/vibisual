import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ClipboardEvent, type DragEvent, type JSX, type ReactNode, type RefObject } from 'react';
import { MEMO } from '../config.js';
import type { MemoBodyClipboard, MemoClientHost } from '../host.js';
import { mediaKind } from '../media.js';
import type { MemoImage } from '../memoImageSyntax.js';
import { insertMemoImages, memoImageMarkdown, moveMemoImage, readMemoImage, removeMemoImage, resizeMemoImage } from '../memoImages.js';
import type { MemoAttachment, MemoContext } from '../types.js';
import type { MemoEditorSession } from './editorSession.js';
import { focusBodyCaret, type PendingBodyCaret } from './bodyCaretScroll.js';
import { relativeTime, textStats } from './listView.js';
import { MemoAttachments, type MemoMediaActions } from './MemoAttachments.js';
import { blockAt, endRange, headingTextClass, joinSegment, listPrefix, rangeFits, rangeOf, segmentOf, splitBlocks, type LiveBlock, type LiveRange } from './liveBlocks.js';
import { bodyPasteEdit } from './insertMenu.js';
import { MemoBody, type BodyCaret } from './MemoBody.js';
import { memoBodyTarget } from './memoBodyTarget.js';
import { liveEdges } from './liveEdges.js';
import { LIST_PAD, MemoLiveBody } from './MemoLiveBody.js';
import { MemoInlineImage } from './MemoInlineImage.js';
import { MemoRichBlock, type RichField } from './MemoRichBlock.js';
import { anchorLive, liveAnchor, liveSelection, paintLive, selectLive } from './liveSelection.js';
import type { TintPaint } from '../tints.js';
import { lastTint } from './tintMemory.js';
import { MemoContextLink } from './MemoContextLink.js';
import { MemoTableDialog } from './MemoTableDialog.js';
import { MemoTags } from './MemoTags.js';
import { MemoTasks } from './MemoTasks.js';
import { MemoToolbar } from './MemoToolbar.js';
import { findTable, tableEdit, writeTable, type TableModel } from './tableEditing.js';
import { diffRange, moveLines, taskMarks, toggleTaskAt, wrapSelection, type TextEdit } from './textEditing.js';
import { pastedFile } from './uploads.js';
import type { MemoText } from './ui.js';
import { useBodyEdit, type BodyChange, type BodyField } from './useBodyEdit.js';
import { useMemoBodyContext, type MemoBodyMenuTarget } from './useMemoBodyContext.js';

interface MemoEditorProps {
  tr: MemoText; editor: MemoEditorSession; disabled: boolean; host: MemoClientHost; now: number; locale: string | undefined; suggestions: string[];
  attach: (files: ArrayLike<File>, at?: number) => void; media: MemoMediaActions;
  action: (payload: Record<string, unknown>) => void; history: () => void; duplicate: () => void;
}
interface BodySnap { body: string; range: LiveRange | null; caret: BodyCaret }
const keepInside = (target: Element): boolean => target.closest('[data-memo-keep], dialog, [role="dialog"]') !== null;
/** 이어 친 글자는 이 시간 안이면 실행취소 한 단계로 묶는다. */
const UNDO_MERGE_MS = 700;
const UNDO_MAX = 200;
const IMAGE_DRAG = 'application/x-vibisual-memo-image';

export function MemoEditor({ tr, editor, disabled, host, now, locale, suggestions, attach, media, action, history, duplicate }: MemoEditorProps): JSX.Element {
  const areaRef = useRef<HTMLTextAreaElement>(null); const richRef = useRef<RichField | null>(null); const fileRef = useRef<HTMLInputElement>(null);
  // 열린 칸은 서식 칸이거나 원문 칸이다 — 도구 줄은 어느 쪽이든 같은 창구로 값과 선택을 읽는다.
  const bodyRef = useMemo<RefObject<BodyField>>(() => ({ get current() { return richRef.current ?? areaRef.current; } }), []);
  const mirrorRef = useRef<HTMLDivElement>(null); const liveRef = useRef<HTMLDivElement>(null);
  const note = editor.note; const draft = editor.draft; const trash = note !== null && note.deletedAt !== null;
  const locked = disabled || trash;
  const stats = useMemo(() => textStats(draft.body), [draft.body]);
  const Markdown = host.Markdown;
  const body = draft.body;
  const [caret, setCaret] = useState<BodyCaret>({ start: 0, end: 0 });
  const [grid, setGrid] = useState<TableModel | null>(null);
  const [gridResult, setGridResult] = useState<TableModel | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const dragged = useRef<{ session: number; block: LiveBlock; source: string } | null>(null);
  const picker = useRef<{ session: number; at: number | undefined } | null>(null);
  // 서식 칸은 DOM 을 직접 다시 그려 브라우저 실행취소가 어긋난다 — 본문·열린 블록·커서를 함께 적은 자체 기록을 쓴다.
  const undoLog = useRef<{ past: BodySnap[]; future: BodySnap[]; at: number }>({ past: [], future: [], at: 0 });
  useEffect(() => { setCaret({ start: 0, end: 0 }); setGrid(null); setViewing(null); dragged.current = null; undoLog.current = { past: [], future: [], at: 0 }; }, [editor.session]);
  // §5.13 MEMO M13 — 편집 중인 블록. 문서를 바꾸면 버리고, 빈 메모는 처음부터 칸을 연다. raw 는 서식 그대로 고칠 수 없어 원문 칸으로 연 블록이다.
  const [opened, setOpened] = useState<{ session: number; range: LiveRange | null; raw?: boolean } | null>(null);
  const pendingCaret = useRef<PendingBodyCaret | null>(null);
  const documentSession = useRef<number | null>(null);
  const pendingEdit = useRef<TextEdit | null>(null);
  const pendingFormat = useRef<string | null>(null);
  const pendingPick = useRef<TextEdit | null>(null);
  const pendingAll = useRef(false);
  const pendingDrag = useRef<{ body: string; span?: { start: number; end: number; backward: boolean }; anchor?: { at: number; x: number; y: number } } | null>(null);
  const live = !!Markdown;
  const stored = opened?.session === editor.session ? opened.range : (body === '' && !trash ? { start: 0, tail: 0, lead: '' } : null);
  const validRange = live && !trash && stored && rangeFits(body, stored) ? stored : null;
  const range = validRange && !readMemoImage(segmentOf(body, validRange)) ? validRange : null;
  const menuRange = useRef(range);
  menuRange.current = range;
  const rich = live && host.richEdit === true && !(opened?.session === editor.session && opened.raw);
  const segment = live ? (range ? segmentOf(body, range) : '') : body;
  const blocks = useMemo(() => live ? splitBlocks(segment) : [], [live, segment]);
  const activeBlock = range && !range.lead && blocks.length === 1 ? blocks[0] : undefined;
  const settling = rich && !!range && !range.lead && blocks.length > 1;
  const activate = useCallback((next: LiveRange | null, at?: BodyCaret, clickY?: number): void => {
    documentSession.current = null;
    if (next) pendingDrag.current = null;
    setOpened({ session: editor.session, range: next });
    if (next && at) { pendingCaret.current = { ...at, clickY }; setCaret({ start: at.start, end: at.end }); }
  }, [editor.session]);
  const record = (force = false): void => {
    const log = undoLog.current; const at = Date.now();
    if (force || !log.past.length || at - log.at > UNDO_MERGE_MS) { log.past.push({ body, range, caret }); if (log.past.length > UNDO_MAX) log.past.shift(); }
    log.at = force ? 0 : at; log.future = [];
  };
  const setBody = (value: string, force = true): void => { if (rich) record(force); editor.edit({ body: value }); };
  const undo = (redo: boolean): void => {
    const log = undoLog.current; const snap = (redo ? log.future : log.past).pop();
    if (!snap) return;
    (redo ? log.past : log.future).push({ body, range, caret }); log.at = 0;
    editor.edit({ body: snap.body });
    activate(snap.range && rangeFits(snap.body, snap.range) ? snap.range : null, { start: snap.caret.start, end: snap.caret.end });
  };
  const selectAll = (): void => {
    // 서식 칸은 한 블록만 고치므로, 전체 선택은 칸을 닫고 서식 화면의 글자를 통째로 고른다(지우기·복사·잘라내기가 그 선택에 걸린다).
    if (live && host.richEdit) { pendingAll.current = true; activate(null); return; }
    activate({ start: 0, tail: 0, lead: '' }, { start: 0, end: body.length });
    documentSession.current = editor.session;
  };
  const deleteSelection = (start: number, end: number): void => {
    if (rich) {
      const next = body.slice(0, start) + body.slice(end);
      const block = blockAt(splitBlocks(next), start);
      setBody(next);
      if (block) activate(rangeOf(next, block), { start: start - block.start, end: start - block.start });
      return;
    }
    activate({ start: 0, tail: 0, lead: '' }, { start, end });
    documentSession.current = editor.session;
    pendingEdit.current = { value: body.slice(0, start) + body.slice(end), start, end: start };
  };
  const copySelection = (start: number, end: number, cut: boolean): string => {
    if (cut) deleteSelection(start, end);
    return body.slice(start, end);
  };
  const commit = (value: string, force = false): void => {
    if (!live) { editor.edit({ body: value }); return; }
    if (!range) return;
    const joined = joinSegment(body, range, value);
    // 빈 메모의 기본 칸은 상태에 없으므로 첫 글자에서 붙잡아 둔다.
    if (joined.range !== range || opened?.session !== editor.session) setOpened({ session: editor.session, range: joined.range, ...(opened?.session === editor.session && opened.raw ? { raw: true } : {}) });
    setBody(joined.body, force);
  };
  // 열린 칸이 없을 때 도구 줄 단추는 서식 화면에서 고른 범위에 걸고, 고른 것이 없으면 본문 끝에 넣고 그 블록을 연다(M13 (D)).
  const idle = (make: BodyChange): void => {
    const picked = liveRef.current ? liveSelection(liveRef.current, body) : null;
    if (picked) {
      const change = make(body, picked.start, picked.end);
      if (!change) return;
      // 서식 화면에 그대로 반영하고 선택만 되세운다 — 단추를 이어 누를 수 있다.
      pendingPick.current = change;
      setBody(change.value);
      return;
    }
    const next = make(body, body.length, body.length);
    if (!next) return;
    setBody(next.value);
    const block = blockAt(splitBlocks(next.value), next.start);
    if (block) activate(rangeOf(next.value, block), { start: next.start - block.start, end: Math.min(next.end, block.end) - block.start });
  };
  // M12 (F) — 열린 칸이 없을 때 색은 서식 화면에서 고른 글자에만 건다(고른 것이 없으면 색만 기억한다).
  const tintIdle = (paint: TintPaint): void => {
    const change = liveRef.current ? paintLive(liveRef.current, body, paint) : null;
    if (!change) return;
    pendingPick.current = change;
    setBody(change.value);
  };
  const edit = useBodyEdit(editor, bodyRef, editor.session, commit, live ? idle : undefined, live ? tintIdle : undefined);
  useLayoutEffect(() => {
    const pick = pendingPick.current;
    if (!pick || pick.value !== body) return;
    pendingPick.current = null;
    if (liveRef.current && !range) selectLive(liveRef.current, body, pick.start, pick.end);
  });
  useLayoutEffect(() => {
    if (!pendingAll.current || range) return;
    pendingAll.current = false;
    const root = liveRef.current; const selection = root?.ownerDocument?.getSelection?.();
    if (!root || !selection) return;
    root.focus({ preventScroll: true }); selection.selectAllChildren(root);
  });
  // 끌기 선택이 열린 칸 밖으로 이어졌다(M13 (J)) — 칸이 닫힌 서식 화면에 그 범위(끄는 중이면 닻)를 되세우고, 키 입력을 본문 뿌리가 받게 한다.
  const selectSpan = (start: number, end: number, backward: boolean): void => { pendingDrag.current = { body, span: { start, end, backward } }; activate(null); };
  const leaveField = (inside: boolean, x: number, y: number): void => {
    const area = areaRef.current; const root = liveRef.current;
    if (!range || !root) return;
    const at = !inside ? liveAnchor(root, body)
      : area ? Math.min(body.length, range.start + (area.selectionDirection === 'backward' ? area.selectionEnd : area.selectionStart)) : null;
    if (at === null) return;
    pendingDrag.current = { body, anchor: { at, x, y } }; activate(null);
  };
  useLayoutEffect(() => {
    const drag = pendingDrag.current; const root = liveRef.current;
    if (!drag || range) return;
    pendingDrag.current = null;
    if (!root || drag.body !== body) return;
    root.focus({ preventScroll: true });
    if (drag.span) selectLive(root, body, drag.span.start, drag.span.end, drag.span.backward);
    else if (drag.anchor) anchorLive(root, body, drag.anchor.at, drag.anchor.x, drag.anchor.y);
  });
  // 커서가 칸 안의 다른 블록으로 넘어가면 칸을 그 블록으로 줄여, 나머지는 바로 서식 모양이 된다(M13 (B)).
  useLayoutEffect(() => {
    if (!range || editor.composing || documentSession.current === editor.session) return;
    if (blocks.length < 2) return;
    const target = blockAt(blocks, caret.start);
    // 서식 칸은 한 블록만 담는다 — 선택이 블록을 넘으면 그 블록 끝에서 자른다.
    if (!target || (!rich && caret.end > target.end)) return;
    activate({ start: range.start + target.start, tail: range.tail + segment.length - target.end, lead: '' },
      { start: caret.start - target.start, end: Math.min(caret.end, target.end) - target.start });
  }, [segment, caret.start, caret.end]);
  useLayoutEffect(() => {
    const at = pendingCaret.current; const el = bodyRef.current;
    // 줄이는 중인 칸에는 커서를 세우지 않는다 — 그 블록으로 다시 그려진 다음 렌더에서 세운다.
    if (!at || !el || settling) return;
    pendingCaret.current = null;
    if ('rich' in el) el.place(at); else focusBodyCaret(el, activeBlock ? mirrorRef.current : null, at);
    const change = pendingEdit.current; pendingEdit.current = null;
    if (change) edit.apply(change);
    const format = pendingFormat.current; pendingFormat.current = null;
    if (format && !locked && !editor.composing) edit.wrap(format);
  });
  const edge = liveEdges(body, range, activate, value => setBody(value), rich);
  const hang = activeBlock?.kind === 'list' ? { prefix: listPrefix(segment), padClass: LIST_PAD[(activeBlock.depth ?? 0) + 1] ?? '' } : undefined;
  // 블록(이어 쓰는 줄까지)을 통째로 옮겨야 항목이 찢어지지 않는다.
  const move = (up: boolean, start: number, end: number): boolean => {
    if (!range || range.lead || documentSession.current === editor.session) return false;
    const next = moveLines(body, range.start, range.start + segment.length, up);
    if (!next) return false;
    setBody(next.value);
    const block = blockAt(splitBlocks(next.value), next.start);
    if (block) activate(rangeOf(next.value, block), { start, end: Math.min(end, block.end - block.start) });
    return true;
  };
  // 다시 적은 원문이 다른 모양으로 그려지는 블록(렌더러가 버리는 글 등)은 원문 칸으로 바꿔 연다 — 서식 칸에서 고치면 그 부분이 사라진다.
  const unsafe = (): void => {
    if (!range) return;
    pendingCaret.current = { start: caret.start, end: caret.end, clickY: undefined };
    setOpened({ session: editor.session, range, raw: true });
  };
  const writing = !locked && (!live || range !== null);
  const table = useMemo(() => writing ? findTable(segment, caret.start) : null, [writing, segment, caret.start]);
  const checks = useMemo(() => taskMarks(draft.body), [draft.body]);
  // 대화상자가 닫혀 포커스가 본문으로 돌아온 뒤에 써야 실행취소 기록에 남는다.
  useEffect(() => {
    if (!gridResult) return;
    setGridResult(null); edit.run((value, start) => writeTable(value, start, gridResult));
  }, [gridResult]);
  const openGrid = (): void => {
    if (table) setGrid({ head: table.head, align: table.align, rows: table.rows });
  };
  const checkRead = (offset: number): void => {
    const next = toggleTaskAt(draft.body, offset);
    if (next !== null) setBody(next);
  };
  const insertionAt = (): number => {
    const selection = !range && liveRef.current ? liveSelection(liveRef.current, body) : null;
    if (selection) return selection.end;
    return range ? Math.min(body.length, range.start + (bodyRef.current?.selectionEnd ?? caret.end)) : body.length;
  };
  const pickFiles = (at?: number): void => {
    picker.current = { session: editor.session, at: live ? at ?? insertionAt() : undefined };
    fileRef.current?.click();
  };
  /** 열린 칸 밖(서식 화면)에서 만든 고침을 적고, 고친 자리의 블록을 연다. 고른 범위를 고른 채로 남긴 고침은 서식 화면 선택으로 되세운다. */
  const applyLive = (next: TextEdit, picked: boolean): void => {
    if (next.value === body) return;
    if (!rich && host.richEdit) record();
    setBody(next.value);
    if (next.start < next.end && picked) {
      pendingPick.current = next; activate(null); return;
    }
    const block = blockAt(splitBlocks(next.value), next.start);
    if (block && block.kind !== 'image') activate(rangeOf(next.value, block), { start: next.start - block.start, end: Math.min(next.end, block.end) - block.start });
    else activate(endRange(next.value), { start: 0, end: 0 });
  };
  const applyFromMenu = (target: MemoBodyMenuTarget, next: TextEdit): void => {
    if (target.field) { edit.apply(next); return; }
    applyLive(next, target.start < target.end);
  };
  const pasteSelection = (start: number, end: number, clip: MemoBodyClipboard): boolean => {
    // 한 블록 안의 선택만 그 블록 종류를 따른다(표 칸은 줄바꿈을 접는다). 구분선은 메뉴처럼 붙여넣지 않는다.
    const block = blockAt(splitBlocks(body), start);
    const kind = block && end <= block.end ? block.kind : undefined;
    if (locked || editor.composing || kind === 'hr') return false;
    const next = bodyPasteEdit(body, start, end, clip, kind);
    if (!next) return false;
    applyLive(next, true);
    return true;
  };
  const wrapFromMenu = (target: MemoBodyMenuTarget, marker: string): void => {
    if (target.field) {
      const field = bodyRef.current;
      if (!field) return;
      field.focus({ preventScroll: true });
      if (field.selectionStart !== target.start || field.selectionEnd !== target.end) field.setSelectionRange(target.start, target.end);
      edit.wrap(marker);
    } else if (target.start === target.end && target.point) {
      const offset = target.start - target.point.start - target.point.lead.length;
      pendingFormat.current = marker; activate(target.point, { start: offset, end: offset });
    } else {
      applyFromMenu(target, wrapSelection(target.value, target.start, target.end, marker));
    }
  };
  const nativeUndo = (target: MemoBodyMenuTarget): boolean => target.field && target.element === areaRef.current;
  const contextMenu = useMemoBodyContext({
    tr, host, editor, locked, locale, rendered: live,
    capture: (target, x, y) => {
      const surface = target.getAttribute('data-select-scope') === 'document' ? liveRef.current ?? areaRef.current : target;
      return surface ? memoBodyTarget({ body, range, fieldRange: menuRange, kind: activeBlock?.kind, bodyRef, area: areaRef.current, live: liveRef.current }, surface, x, y) : null;
    },
    apply: applyFromMenu, wrap: wrapFromMenu, tint: (_target, paint) => edit.tint(paint),
    undo: (target, redo) => {
      if (nativeUndo(target)) {
        target.element.focus({ preventScroll: true });
        target.element.ownerDocument.execCommand?.(redo ? 'redo' : 'undo');
      } else undo(redo);
    },
    undoAvailable: (target, redo) => nativeUndo(target)
      ? !!target.element.ownerDocument.queryCommandEnabled?.(redo ? 'redo' : 'undo')
      : (redo ? undoLog.current.future : undoLog.current.past).length > 0,
    selectAll: target => {
      if (locked && liveRef.current) {
        const root = liveRef.current;
        root.ownerDocument.getSelection()?.selectAllChildren(root);
      } else if (live) selectAll();
      else if (target.field) areaRef.current?.select();
    },
    attachment: (at, files) => { if (files) attach(files.map(file => pastedFile(file)), at); else pickFiles(at); },
  });
  const pasteImage = (event: ClipboardEvent<HTMLElement>): void => {
    const clip = event.clipboardData;
    const target = event.target as Element;
    if (!live || locked || editor.composing || !clip?.files?.length || !target.closest?.('[data-memo-body-drop]')) return;
    // Office clipboard data can carry an image of a table along with its editable contents.
    if (clip.getData('text/plain') || clip.getData('text/markdown') || /<table\b/i.test(clip.getData('text/html'))) return;
    event.preventDefault(); event.stopPropagation();
    attach(Array.from(clip.files, file => pastedFile(file)), insertionAt());
  };
  const syncImageRange = (before: string, after: string): void => {
    if (!range || before !== body) return;
    const { from, to, insert } = diffRange(before, after);
    const delta = insert.length - (to - from);
    const oldEnd = before.length - range.tail;
    if (to <= range.start && from < range.start) {
      setOpened({ session: editor.session, range: { ...range, start: range.start + delta }, ...(opened?.raw ? { raw: true } : {}) });
      return;
    }
    if (from >= oldEnd && (from > oldEnd || range.tail > 0)) {
      setOpened({ session: editor.session, range: { ...range, tail: range.tail + delta }, ...(opened?.raw ? { raw: true } : {}) });
      return;
    }
    const root = liveRef.current;
    const field = root?.ownerDocument.activeElement?.closest('textarea, [data-memo-rich]');
    if (!field || !root?.contains(field)) { activate(null); return; }
    const oldAt = range.start + (bodyRef.current?.selectionEnd ?? caret.end);
    const at = oldAt < from ? oldAt : oldAt >= to ? oldAt + delta : from + insert.length;
    const target = blockAt(splitBlocks(after), at);
    if (target && target.kind !== 'image') activate(rangeOf(after, target), { start: at - target.start, end: at - target.start }, field.getBoundingClientRect().top);
    else if (at === after.length) activate(endRange(after), { start: 0, end: 0 }, field.getBoundingClientRect().top);
    else activate(null);
  };
  useLayoutEffect(() => {
    editor.bodyWritten = (before, after) => {
      if (before === body) record(true);
      syncImageRange(before, after);
    };
    return () => { editor.bodyWritten = () => undefined; };
  });
  const editImageBody = (next: string | null): void => {
    if (locked || editor.composing || next === null || next === body) return;
    setBody(next);
    syncImageRange(body, next);
  };
  const insertExisting = (asset: MemoAttachment): void => {
    editImageBody(insertMemoImages(body, insertionAt(), [memoImageMarkdown(asset)]).value);
  };
  const startDrag = (event: DragEvent<HTMLElement>, block: LiveBlock, source: string): void => {
    if (locked || editor.composing) { event.preventDefault(); return; }
    dragged.current = { session: editor.session, block, source };
    event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData(IMAGE_DRAG, source);
  };
  const imageDrop = (at: number): void => {
    const move = dragged.current;
    dragged.current = null;
    if (!move || move.session !== editor.session || body.slice(move.block.start, move.block.end) !== move.source) return;
    editImageBody(moveMemoImage(body, move.block.start, move.block.end, at)?.value ?? null);
    liveRef.current?.focus({ preventScroll: true });
  };
  const moveImage = (block: LiveBlock, direction: 'up' | 'down'): void => {
    const other = splitBlocks(body).find(candidate => direction === 'up' ? candidate.end === block.start - 1 : candidate.start === block.end + 1);
    if (other) editImageBody(moveMemoImage(body, block.start, block.end, direction === 'up' ? other.start : other.end)?.value ?? null);
  };
  const renderImage = (block: LiveBlock, image: MemoImage): ReactNode => {
    const source = body.slice(block.start, block.end);
    const asset = note?.attachments.find(item => item.id === image.assetId);
    if (!note || !asset || mediaKind(asset.name, asset.mime) !== 'image') return <div data-memo-image-missing="" className="flex items-center gap-2 text-sm text-gray-400">
      <span>{image.alt}</span>
      {!locked && <button type="button" className="text-xs text-gray-300 hover:text-white" onClick={() => editImageBody(removeMemoImage(body, block.start, block.end)?.value ?? null)}>{tr('imageRemove')}</button>}
    </div>;
    const editorAction = locked ? 'openMedia' : 'edit';
    return <MemoInlineImage src={editor.api.media(note.id, asset.id)} alt={image.alt || asset.name} width={image.width} naturalWidth={asset.width} naturalHeight={asset.height}
      locked={locked} tr={tr} action={host.ImageEditor ? editorAction : 'download'}
      onAction={() => host.ImageEditor ? setViewing(asset.id) : media.download(asset)}
      onResize={width => editImageBody(resizeMemoImage(body, block.start, block.end, width))}
      onDragStart={event => startDrag(event, block, source)} onDragEnd={() => { dragged.current = null; }}
      onMove={direction => moveImage(block, direction)} onRemove={() => editImageBody(removeMemoImage(body, block.start, block.end)?.value ?? null)} />;
  };
  return <main className="min-w-0 flex-1" onPasteCapture={pasteImage}>
    <MemoToolbar tr={tr} host={host} saved={note !== null} trash={trash} locked={locked} busy={disabled} pinned={draft.pinned} aiExcluded={draft.aiExcluded}
      body={draft.body} edit={edit} locale={locale} rich={rich} inTable={table !== null} tableOp={op => edit.run((value, start) => tableEdit(value, start, op))} openGrid={openGrid} toggle={patch => editor.edit(patch)} pickFiles={pickFiles}
      history={history} duplicate={duplicate} trashAction={() => action({ action: trash ? 'restore' : 'trash' })} />
    <input ref={fileRef} type="file" multiple className="hidden" tabIndex={-1} aria-hidden="true"
      onChange={event => {
        const picked = picker.current; picker.current = null;
        if (!locked && event.target.files?.length && (!picked || picked.session === editor.session)) attach(event.target.files, picked?.at ?? (live ? insertionAt() : undefined));
        event.target.value = '';
      }} />
    {trash && <p className="border-b border-gray-800 bg-amber-500/10 px-3 py-1.5 text-xs text-amber-200">{tr('trashHint')}</p>}
    <div data-select-scope="document" onContextMenu={event => { if (event.target === event.currentTarget) contextMenu.bind.onContextMenu(event); }}
      className="mx-auto w-full max-w-3xl space-y-6 px-8 py-6 box-narrow:px-4 box-narrow:py-4">
      <div className="space-y-2">
        <input className="w-full bg-transparent text-2xl font-semibold text-gray-100 placeholder:text-gray-600 outline-none disabled:opacity-60" placeholder={tr('title')} aria-label={tr('titleOptional')}
          value={draft.title} maxLength={MEMO.titleMax} disabled={locked} onChange={event => editor.edit({ title: event.target.value })}
          onKeyDown={event => { if (event.key === 'Enter' && !editor.composing && !event.nativeEvent?.isComposing) { event.preventDefault(); bodyRef.current?.focus(); } }} />
        {note && <p className="text-xs text-gray-500">
          {tr('edited', { time: relativeTime(note.updatedAt, now, locale) })} · {tr('version', { version: note.version })} · {tr('stats', { chars: stats.chars.toLocaleString(locale), words: stats.words.toLocaleString(locale) })}
          {checks.length > 0 && <> · {tr('taskProgress', { done: checks.filter(mark => mark.checked).length, total: checks.length })}</>}
        </p>}
      </div>
      <div data-memo-body-context="" data-text-menu={host.ContextMenu ? 'own' : undefined} {...contextMenu.bind}>
        {Markdown
          ? <MemoLiveBody rootRef={liveRef} body={body} range={range} segment={segment} activeBlock={activeBlock} locked={locked} Markdown={Markdown} activate={activate} toggleTask={checkRead} keepInside={keepInside} selectAll={selectAll} deleteSelection={deleteSelection}
            flow={rich} undo={undo} tintLast={() => edit.tint(lastTint())} copySelection={copySelection} pasteSelection={pasteSelection} hint={!body && !locked ? tr('slashHint') : null}
            renderImage={renderImage} onFileDrop={(files, at) => { if (!editor.composing) attach(files, at); }}
            onImageDrop={imageDrop} imageDragging={() => dragged.current?.session === editor.session}
            composing={() => editor.composing} selectSpan={selectSpan} leaveField={leaveField}>
            {range && (rich
              ? <MemoRichBlock key={editor.session} tr={tr} editor={editor} locked={locked} locale={locale} Markdown={Markdown} source={segment} block={activeBlock} settling={settling}
                fieldRef={richRef} caret={caret} setCaret={setCaret} commit={value => commit(value)} apply={value => commit(value, true)} edge={edge} move={move} selectAll={selectAll} undo={undo} unsafe={unsafe}
                {...(body === '' ? { placeholder: tr('capturePlaceholder') } : {})} />
              : <MemoBody key={editor.session} tr={tr} editor={editor} locked={locked} bodyRef={areaRef} mirrorRef={mirrorRef} edit={edit} caret={caret} setCaret={setCaret} locale={locale}
                value={segment} commit={commit} block={{ edge, selectAll, move, textClass: headingTextClass(activeBlock?.level), ...(hang ? { hang } : {}), ...(body === '' ? { placeholder: tr('capturePlaceholder') } : {}) }} />)}
          </MemoLiveBody>
          : <MemoBody key={editor.session} tr={tr} editor={editor} locked={locked} bodyRef={areaRef} edit={edit} caret={caret} setCaret={setCaret} locale={locale} value={body} commit={commit} />}
      </div>
      {contextMenu.error && <p role="status" className="text-xs text-rose-300">{contextMenu.error}</p>}
      {draft.body.length > MEMO.bodyMax && <p role="note" className="text-xs text-rose-300">{tr('errors.input-too-long')}</p>}
      <MemoTasks key={`tasks-${editor.session}`} tr={tr} tasks={draft.tasks} locked={locked} change={tasks => editor.edit({ tasks })} />
      <MemoTags key={`tags-${editor.session}`} tr={tr} tags={draft.tags} suggestions={suggestions} locked={locked} composing={() => editor.composing} change={tags => editor.edit({ tags })} />
      <MemoContextLink tr={tr} context={draft.context} contexts={host.contexts(editor.api.project)} locked={locked}
        change={(context: MemoContext | null) => editor.edit({ context })} open={context => host.openContext(editor.api.project, context)} />
      {note && <MemoAttachments key={note.id} tr={tr} api={editor.api} host={host} noteId={note.id} attachments={note.attachments} locale={locale} locked={locked} media={media}
        viewing={viewing} setViewing={setViewing} insertImage={live ? insertExisting : undefined} />}
    </div>
    {contextMenu.menu}
    {contextMenu.dialog}
    {grid && <MemoTableDialog tr={tr} table={grid} close={() => setGrid(null)} apply={table => { setGrid(null); setGridResult(table); }} />}
  </main>;
}
