import type { RefObject } from 'react';
import type { LiveBlockKind, LiveRange } from './liveBlocks.js';
import { liveSelection } from './liveSelection.js';
import { liveBodyPoint } from './MemoLiveBody.js';
import type { BodyField } from './useBodyEdit.js';
import type { MemoBodyMenuTarget } from './useMemoBodyContext.js';

interface TargetOptions {
  body: string;
  range: LiveRange | null;
  fieldRange: RefObject<LiveRange | null>;
  kind: LiveBlockKind | undefined;
  bodyRef: RefObject<BodyField>;
  area: HTMLTextAreaElement | null;
  live: HTMLDivElement | null;
}

function selectionIn(element: HTMLElement): Range | null {
  const selection = element.ownerDocument.getSelection();
  if (!selection?.rangeCount) return null;
  const range = selection.getRangeAt(0);
  return element.contains(range.startContainer) && element.contains(range.endContainer) ? range : null;
}

function restoreRange(element: HTMLElement, range: Range | null): () => void {
  return () => {
    const selection = element.ownerDocument.getSelection();
    if (!selection || !range || !element.contains(range.startContainer) || !element.contains(range.endContainer)) return;
    selection.removeAllRanges(); selection.addRange(range);
  };
}

export function memoBodyTarget({ body, range, fieldRange, kind, bodyRef, area, live }: TargetOptions, target: Element, x?: number, y?: number): MemoBodyMenuTarget | null {
  const richElement = target.closest<HTMLElement>('[data-memo-rich]');
  const fieldElement = richElement ?? (target === area ? area : null);
  const field = fieldElement ? bodyRef.current : null;
  const mouse = x !== undefined && y !== undefined;
  const href = target.closest('[data-href]')?.getAttribute('data-href') ?? null;
  if (fieldElement && field) {
    const { value, selectionStart, selectionEnd } = field;
    const isRich = 'rich' in field;
    const hit = isRich && mouse ? field.pointAt(x, y) : null;
    const keep = hit === null || (selectionStart <= hit && hit <= selectionEnd);
    const start = keep ? selectionStart : hit; const end = keep ? selectionEnd : hit;
    const plain = isRich ? fieldElement.ownerDocument.getSelection()?.toString().replaceAll('\u200b', '') ?? '' : value.slice(start, end);
    const domRange = isRich && !mouse ? selectionIn(fieldElement) : null;
    return { element: fieldElement, field: true, value, start, end, plain, kind, href, attachmentAt: (range?.start ?? 0) + end,
      isFieldCurrent: () => {
        const now = fieldRange.current;
        return !!bodyRef.current && now?.start === range?.start && now?.tail === range?.tail && now?.lead === range?.lead;
      },
      restoreSelection: isRich ? restoreRange(fieldElement, domRange?.cloneRange?.() ?? domRange)
        : () => area?.setSelectionRange(selectionStart, selectionEnd, area.selectionDirection ?? undefined),
      isSelectionCurrent: () => {
        const now = bodyRef.current;
        return !!now && now.value === value && now.selectionStart === selectionStart && now.selectionEnd === selectionEnd;
      } };
  }
  if (!live || !live.contains(target)) return null;
  const observed = liveSelection(live, body);
  const hit = liveBodyPoint(body, target, x, y);
  const at = hit.range.start + hit.range.lead.length + hit.caret.start;
  const keep = !mouse || (observed && (hit.measured
    ? observed.start <= at && at <= observed.end
    : hit.range.start <= observed.end && body.length - hit.range.tail >= observed.start && target !== live));
  const selected = keep ? observed : null;
  const value = body + (selected ? '' : hit.range.lead);
  const singleBlock = !selected || (selected.start >= hit.range.start && selected.end <= body.length - hit.range.tail);
  const domRange = mouse ? null : selectionIn(live);
  return { element: live, field: false, value,
    start: selected?.start ?? at, end: selected?.end ?? at,
    plain: selected ? live.ownerDocument.getSelection()?.toString().replaceAll('\u200b', '') ?? '' : '',
    kind: singleBlock ? hit.kind : undefined, point: hit.range, href, attachmentAt: selected?.end ?? Math.min(at, body.length),
    restoreSelection: restoreRange(live, domRange?.cloneRange?.() ?? domRange),
    isSelectionCurrent: () => {
      const now = liveSelection(live, body);
      return now?.start === observed?.start && now?.end === observed?.end;
    } };
}
