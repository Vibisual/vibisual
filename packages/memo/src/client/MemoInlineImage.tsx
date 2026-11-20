import type { DragEvent, JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconDownload, IconPencil, IconSearch, IconX } from './icons.js';
import { MemoButton, MemoIconButton, type MemoText } from './ui.js';
import { useInlineImageResize } from './useInlineImageResize.js';

interface MemoInlineImageProps {
  src: string;
  alt: string;
  width?: number | undefined;
  naturalWidth?: number | undefined;
  naturalHeight?: number | undefined;
  locked: boolean;
  tr: MemoText;
  onResize: (width: number) => void;
  onDragStart: (event: DragEvent<HTMLElement>) => void;
  onDragEnd: () => void;
  action: 'edit' | 'openMedia' | 'download';
  onAction: () => void;
  onMove?: ((direction: 'up' | 'down') => void) | undefined;
  onRemove?: (() => void) | undefined;
}

const REVEAL = 'pointer-events-none opacity-0 transition-opacity group-hover/memo-image:pointer-events-auto group-hover/memo-image:opacity-100 group-focus-within/memo-image:pointer-events-auto group-focus-within/memo-image:opacity-100 any-pointer-coarse:pointer-events-auto any-pointer-coarse:opacity-100';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400';
const TOUCH_SIZE = 'any-pointer-coarse:h-10 any-pointer-coarse:w-10';
const ACTION_ICONS = { edit: IconPencil, openMedia: IconSearch, download: IconDownload };

export function MemoInlineImage({ src, alt, width, naturalWidth, naturalHeight, locked, tr, onResize, onDragStart, onDragEnd, action, onAction, onMove, onRemove }: MemoInlineImageProps): JSX.Element {
  const { t } = useTranslation();
  const resize = useInlineImageResize(width, locked, onResize);
  const displayWidth = resize.width ?? naturalWidth;
  const displayHeight = displayWidth && naturalWidth && naturalHeight ? Math.round(displayWidth * naturalHeight / naturalWidth) : undefined;
  const actionLabel = action === 'edit' ? t('ide.editor.imageEdit') : tr(action, { name: alt });
  const ActionIcon = ACTION_ICONS[action];

  function dragStart(event: DragEvent<HTMLDivElement>): void {
    const frame = resize.frame.current;
    if (frame) event.dataTransfer.setDragImage?.(frame, frame.offsetWidth / 2, frame.offsetHeight / 2);
    onDragStart(event);
  }

  return <div ref={resize.row} data-memo-image="" contentEditable={false}
    className="group/memo-image relative my-2 w-full min-w-0 cursor-default select-none"
    onClick={event => event.stopPropagation()} onDragStart={locked ? undefined : dragStart} onDragEnd={onDragEnd}>
    {!locked && <div className={`absolute top-0 left-0 z-10 flex w-fit max-w-full -translate-y-full flex-wrap items-center rounded-lg border border-gray-700 bg-gray-950/95 p-0.5 shadow-lg any-pointer-coarse:relative any-pointer-coarse:mb-1 any-pointer-coarse:translate-y-0 ${REVEAL}`}>
      <span data-memo-image-grip="" draggable aria-hidden="true" title={tr('imageMove')}
        className="flex h-8 w-8 shrink-0 cursor-grab items-center justify-center rounded-lg text-gray-400 hover:bg-gray-800 hover:text-gray-100 active:cursor-grabbing pointer-coarse:hidden">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="h-4 w-4">
          <circle cx="9" cy="5" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="9" cy="19" r="1" />
          <circle cx="15" cy="5" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="19" r="1" />
        </svg>
      </span>
      {onMove && <>
        <MemoIconButton label={tr('imageMoveUp')} className={TOUCH_SIZE} onClick={() => onMove('up')}><IconChevronDown className="h-4 w-4 rotate-180" /></MemoIconButton>
        <MemoIconButton label={tr('imageMoveDown')} className={TOUCH_SIZE} onClick={() => onMove('down')}><IconChevronDown /></MemoIconButton>
      </>}
      {onRemove && <MemoIconButton label={tr('imageRemove')} tone="danger" className={TOUCH_SIZE} onClick={onRemove}><IconX /></MemoIconButton>}
    </div>}
    <div ref={resize.frame} className="relative inline-block max-w-full rounded-lg align-top group-focus-within/memo-image:ring-1 group-focus-within/memo-image:ring-blue-400/70">
      <img src={src} alt={alt} width={displayWidth} height={displayHeight} loading="lazy" decoding="async"
        draggable={!locked} className="block h-auto max-w-full rounded-lg" />
      {!locked && <span role="slider" tabIndex={0} data-memo-image-resize="" aria-label={tr('imageResize')} title={tr('imageResize')}
        aria-valuemin={resize.bounds.min} aria-valuemax={resize.bounds.max}
        aria-valuenow={Math.max(resize.bounds.min, Math.min(resize.width ?? resize.bounds.width, resize.bounds.max))}
        className={`absolute right-0 bottom-0 flex h-7 w-7 touch-none cursor-nwse-resize items-center justify-center rounded-tl-md rounded-br-lg border border-gray-700 bg-gray-950/95 text-gray-200 hover:text-blue-300 ${TOUCH_SIZE} ${REVEAL} ${FOCUS}`}
        onPointerDown={resize.pointerDown} onPointerMove={resize.pointerMove} onPointerUp={resize.pointerUp}
        onPointerCancel={resize.cancel} onLostPointerCapture={resize.cancel} onKeyDown={resize.keyDown}>
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" className="h-4 w-4" aria-hidden="true">
          <path d="M5 19 19 5m-7 14 7-7m-2 7 2-2" />
        </svg>
      </span>}
    </div>
    <MemoButton variant="ghost" aria-label={actionLabel} title={actionLabel} onClick={onAction}
      className="mt-1 flex min-h-8 max-w-full items-center gap-1.5 any-pointer-coarse:min-h-10">
      <ActionIcon className="h-3.5 w-3.5 shrink-0" />
      <span className="truncate">{actionLabel}</span>
    </MemoButton>
  </div>;
}
