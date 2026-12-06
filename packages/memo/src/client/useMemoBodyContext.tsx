import { useEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import type { MemoBodyClipboard, MemoClientHost } from '../host.js';
import type { MemoEditorSession } from './editorSession.js';
import { bodyPasteEdit, insertStamp, literalMarkdown, replaceSelection, runInsert, type InsertId } from './insertMenu.js';
import type { LiveBlockKind, LiveRange } from './liveBlocks.js';
import { MemoLinkDialog } from './MemoLinkDialog.js';
import { memoBodyMenuItems } from './memoBodyMenuItems.js';
import { linkSelection, type TextEdit } from './textEditing.js';
import type { MemoText } from './ui.js';
import type { TintPaint } from '../tints.js';

export interface MemoBodyMenuTarget {
  element: HTMLElement;
  field: boolean;
  value: string;
  start: number;
  end: number;
  plain: string;
  kind: LiveBlockKind | undefined;
  point?: LiveRange;
  attachmentAt: number;
  href: string | null;
  isFieldCurrent?: () => boolean;
  isSelectionCurrent: () => boolean;
  restoreSelection: () => void;
}

interface MenuOptions {
  tr: MemoText; host: MemoClientHost; editor: MemoEditorSession; locked: boolean; locale: string | undefined;
  rendered: boolean;
  capture: (target: Element, x?: number, y?: number) => MemoBodyMenuTarget | null;
  apply: (target: MemoBodyMenuTarget, change: TextEdit) => void;
  wrap: (target: MemoBodyMenuTarget, marker: string) => void;
  /** M12 (F) — 메뉴가 되세운 선택에 색을 칠한다. */
  tint: (target: MemoBodyMenuTarget, paint: TintPaint) => void;
  undo: (target: MemoBodyMenuTarget, redo: boolean) => void;
  undoAvailable: (target: MemoBodyMenuTarget, redo: boolean) => boolean;
  selectAll: (target: MemoBodyMenuTarget) => void;
  attachment: (at: number, files?: File[]) => void;
}
interface OpenMenu {
  x: number; y: number; keyboard: boolean; session: number; source: string; locked: boolean;
  origin: HTMLElement; target: MemoBodyMenuTarget;
}

const FIELD_MENU = '[data-text-field-menu]';
const CONTROL = 'button, input, select, [data-memo-insert-anchor], [data-memo-image-block]';

export function useMemoBodyContext(options: MenuOptions) {
  const { tr, host, editor, locked, locale, rendered } = options;
  const latest = useRef(options);
  latest.current = options;
  const [open, setOpen] = useState<OpenMenu | null>(null);
  const [link, setLink] = useState<OpenMenu | null>(null);
  const [linkResult, setLinkResult] = useState<{ menu: OpenMenu; url: string } | null>(null);
  const [error, setError] = useState(false);
  const request = useRef(0);
  const ContextMenu = host.ContextMenu;

  const current = (menu: OpenMenu, mutating: boolean): boolean => {
    const now = latest.current;
    return menu.target.element.isConnected && menu.session === now.editor.session && menu.source === now.editor.draft.body
      && menu.locked === now.locked && menu.target.isFieldCurrent?.() !== false && (!mutating || (!now.locked && !now.editor.composing));
  };
  const restoreFocus = (menu: OpenMenu): void => {
    if (!current(menu, false) || !menu.origin.ownerDocument.activeElement?.closest(FIELD_MENU)) return;
    menu.origin.focus({ preventScroll: true });
    if (menu.keyboard) menu.target.restoreSelection();
  };
  const close = (): void => { if (open) restoreFocus(open); setOpen(null); };
  const show = (event: MouseEvent<HTMLDivElement> | KeyboardEvent<HTMLDivElement>, keyboard: boolean): void => {
    const { target, currentTarget } = event;
    if (!ContextMenu || editor.composing || event.defaultPrevented || !(target instanceof Element)
      || !currentTarget.contains(target) || target.closest(CONTROL)) return;
    const mouse = keyboard ? undefined : event as MouseEvent<HTMLDivElement>;
    const hit = options.capture(target, mouse?.clientX, mouse?.clientY);
    if (!hit) return;
    const rect = keyboard ? hit.element.getBoundingClientRect() : null;
    event.preventDefault();
    event.stopPropagation();
    request.current++;
    setError(false);
    setOpen({ x: mouse?.clientX ?? rect?.left ?? 0, y: mouse?.clientY ?? rect?.bottom ?? 0,
      keyboard, session: editor.session, source: editor.draft.body, locked, origin: hit.element, target: hit });
  };
  const key = (event: KeyboardEvent<HTMLDivElement>): void => {
    if (event.nativeEvent?.isComposing || editor.composing || !(event.target instanceof Element)
      || !event.currentTarget.contains(event.target)) return;
    if (open && event.key === 'Escape') {
      event.preventDefault(); event.stopPropagation(); close();
    } else if (event.key === 'ContextMenu' || (event.key === 'F10' && event.shiftKey && !event.altKey && !event.ctrlKey && !event.metaKey)) show(event, true);
  };

  const performLink = (menu: OpenMenu, url: string): void => {
    const { target } = menu;
    if (!current(menu, true)) return;
    const change = target.start === target.end
      ? replaceSelection(target.value, target.start, target.end, `[${literalMarkdown(url)}](${url})`)
      : linkSelection(target.value, target.start, target.end, url);
    latest.current.apply(target, change);
  };
  useEffect(() => {
    if (linkResult) { setLinkResult(null); performLink(linkResult.menu, linkResult.url); }
  }, [linkResult]);
  useEffect(() => { setOpen(null); setLink(null); setError(false); }, [editor.session, locked]);

  const items = open && current(open, false) ? (() => {
    const menu = open; const { target } = menu;
    const clipboard = target.element.ownerDocument.defaultView?.navigator?.clipboard ?? globalThis.navigator?.clipboard;
    const selected = target.start < target.end;
    const atomic = target.kind === 'hr';
    const allowBlocks = !atomic && target.kind !== 'table' && target.kind !== 'code';
    const allowInline = !atomic && target.kind !== 'code';
    const withTarget = (run: () => void, mutating = true): void => {
      if (!current(menu, mutating)) return;
      restoreFocus(menu);
      if (target.isSelectionCurrent()) run();
    };
    const remove = (): void => latest.current.apply(target, replaceSelection(target.value, target.start, target.end, ''));
    const transfer = <T,>(read: () => Promise<T>, apply: (value: T) => void, mutating: boolean): void => {
      const at = ++request.current;
      const doc = target.element.ownerDocument;
      const focus = doc.activeElement;
      const valid = (): boolean => at === request.current && current(menu, mutating) && doc.activeElement === focus && target.isSelectionCurrent();
      const failed = (): void => { if (valid()) setError(true); };
      try { void read().then(value => { if (valid()) apply(value); }).catch(failed); } catch { failed(); }
    };
    const copy = (type: 'copy' | 'copy-plain' | 'cut' | 'copy-link'): void => withTarget(() => {
      const text = type === 'copy-link' ? target.href : type === 'copy-plain' ? target.plain : target.value.slice(target.start, target.end);
      if (!clipboard?.writeText || !text) return;
      transfer(() => clipboard.writeText(text), () => { if (type === 'cut') remove(); }, type === 'cut');
    }, type === 'cut');
    const paste = (plain: boolean): void => withTarget(() => {
      const reader = host.readBodyClipboard;
      if (!reader || atomic) return;
      transfer(() => reader(plain), (clip: MemoBodyClipboard) => {
        if (!plain && clip.files?.length && rendered) {
          latest.current.attachment(target.attachmentAt, clip.files);
          return;
        }
        const change = bodyPasteEdit(target.value, target.start, target.end, clip, target.kind, plain, rendered);
        if (change) latest.current.apply(target, change);
      }, true);
    });
    return memoBodyMenuItems(tr, host, {
      locked, selected, copy: !!clipboard?.writeText, paste: !!host.readBodyClipboard && !atomic,
      link: !!target.href, canLink: allowInline && !target.href && !target.value.slice(target.start, target.end).includes('\n'),
      allowInline, allowBlocks, atomic, undo: options.undoAvailable(target, false), redo: options.undoAvailable(target, true), canSelect: !!menu.source,
    }, {
      undo: redo => withTarget(() => options.undo(target, redo)),
      copy, paste, selectAll: () => withTarget(() => options.selectAll(target), false),
      remove: () => withTarget(remove),
      wrap: marker => withTarget(() => options.wrap(target, marker)),
      tint: paint => withTarget(() => options.tint(target, paint)),
      insert: (id: InsertId) => withTarget(() => options.apply(target, runInsert(id, target.value, target.start, target.end, insertStamp(new Date(), locale)))),
      link: () => withTarget(() => setLink(menu)),
      attach: () => withTarget(() => options.attachment(target.attachmentAt)),
    });
  })() : null;
  return {
    bind: { onContextMenu: (event: MouseEvent<HTMLDivElement>) => show(event, false), onKeyDownCapture: key },
    menu: ContextMenu && open && items ? <ContextMenu x={open.x} y={open.y} items={items} textFieldMenu focusOnOpen={open.keyboard} onClose={close} /> : null,
    dialog: link && current(link, true) ? <MemoLinkDialog tr={tr} close={() => setLink(null)}
      apply={url => { setLink(null); setLinkResult({ menu: link, url }); }} /> : null,
    error: error ? tr('contextMenu.clipboardError') : null,
  };
}
