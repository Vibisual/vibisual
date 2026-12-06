import type { DragEvent, JSX } from 'react';
import { useTranslation } from 'react-i18next';
import { IconChevronDown, IconDownload, IconPencil, IconSearch, IconX } from './icons.js';
import { MemoIconButton, type MemoText } from './ui.js';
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

const REVEAL = 'pointer-events-none opacity-0 motion-safe:transition-opacity group-[:is(:hover,:active,:has(:focus-visible))]/memo-image:pointer-events-auto group-[:is(:hover,:active,:has(:focus-visible))]/memo-image:opacity-100 [@media(hover:none)]:group-focus-within/memo-image:pointer-events-auto [@media(hover:none)]:group-focus-within/memo-image:opacity-100';
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400';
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
    className="relative my-2 w-full min-w-0 cursor-default select-none"
    onClick={event => event.stopPropagation()} onDragStart={locked ? undefined : dragStart} onDragEnd={onDragEnd}>
    <div className="group/memo-image w-fit max-w-full">
      <div ref={resize.frame} className="relative">
        <img src={src} alt={alt} width={displayWidth} height={displayHeight} loading="lazy" decoding="async"
          tabIndex={-1} draggable={!locked} className="block h-auto max-w-full rounded-lg" />
        {!locked && <span role="slider" tabIndex={0} data-memo-image-resize="" aria-label={tr('imageResize')} title={tr('imageResize')}
          aria-valuemin={resize.bounds.min} aria-valuemax={resize.bounds.max}
          aria-valuenow={Math.max(resize.bounds.min, Math.min(resize.width ?? resize.bounds.width, resize.bounds.max))}
          className={`absolute right-0 bottom-0 flex size-6 touch-none cursor-nwse-resize items-center justify-center rounded-tl-md rounded-br-lg bg-gray-950/90 text-gray-200 hover:text-blue-300 pointer-coarse:size-10 ${REVEAL} ${FOCUS}`}
          onPointerDown={resize.pointerDown} onPointerMove={resize.pointerMove} onPointerUp={resize.pointerUp}
          onPointerCancel={resize.cancel} onLostPointerCapture={resize.cancel} onKeyDown={resize.keyDown}>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" className="h-3.5 w-3.5" aria-hidden="true">
            <path d="M5 19 19 5m-7 14 7-7m-2 7 2-2" />
          </svg>
        </span>}
      </div>
      <div className={`absolute top-full left-0 z-10 flex w-max max-w-full flex-wrap items-center rounded-md border border-gray-700 bg-gray-950/95 p-0.5 shadow-md [&_button]:size-6 pointer-coarse:[&_button]:size-10 ${REVEAL}`}>
        <MemoIconButton label={actionLabel} onClick={onAction}><ActionIcon className="size-3.5" /></MemoIconButton>
        {!locked && <>
          <span data-memo-image-grip="" draggable aria-hidden="true" title={tr('imageMove')}
            className="flex size-6 shrink-0 cursor-grab items-center justify-center rounded-md text-gray-400 hover:bg-gray-800 hover:text-gray-100 active:cursor-grabbing pointer-coarse:hidden">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-3.5">
              <circle cx="9" cy="5" r="1" /><circle cx="9" cy="12" r="1" /><circle cx="9" cy="19" r="1" />
              <circle cx="15" cy="5" r="1" /><circle cx="15" cy="12" r="1" /><circle cx="15" cy="19" r="1" />
            </svg>
          </span>
          {onMove && <>
            <MemoIconButton label={tr('imageMoveUp')} onClick={() => onMove('up')}><IconChevronDown className="size-3.5 rotate-180" /></MemoIconButton>
            <MemoIconButton label={tr('imageMoveDown')} onClick={() => onMove('down')}><IconChevronDown className="size-3.5" /></MemoIconButton>
          </>}
          {onRemove && <MemoIconButton label={tr('imageRemove')} tone="danger" onClick={onRemove}><IconX className="size-3.5" /></MemoIconButton>}
        </>}
      </div>
    </div>
  </div>;
}
