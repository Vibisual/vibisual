import { useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type RefObject } from 'react';
import { MEMO } from '../config.js';

const KEYBOARD_STEP = 16;

interface ResizeBounds { min: number; max: number; width: number }
interface ResizeGesture extends ResizeBounds {
  pointerId: number;
  x: number;
  y: number;
  scale: number;
  slope: number;
}

function fit(value: number, { min, max }: ResizeBounds): number {
  return Math.max(min, Math.min(max, Math.round(value)));
}

function draggedWidth(gesture: ResizeGesture, event: PointerEvent): number {
  const { width, x, y, scale, slope } = gesture;
  // Project onto the image diagonal so the corner follows either axis without distorting the image.
  const delta = ((event.clientX - x) + (event.clientY - y) * slope) / (1 + slope ** 2);
  return fit(width + delta * scale, gesture);
}

interface InlineImageResize {
  row: RefObject<HTMLDivElement>;
  frame: RefObject<HTMLDivElement>;
  width: number | undefined;
  bounds: ResizeBounds;
  pointerDown: (event: PointerEvent<HTMLElement>) => void;
  pointerMove: (event: PointerEvent<HTMLElement>) => void;
  pointerUp: (event: PointerEvent<HTMLElement>) => void;
  cancel: (event: PointerEvent<HTMLElement>) => void;
  keyDown: (event: KeyboardEvent<HTMLElement>) => void;
}

export function useInlineImageResize(width: number | undefined, locked: boolean, onResize: (width: number) => void): InlineImageResize {
  const row = useRef<HTMLDivElement>(null);
  const frame = useRef<HTMLDivElement>(null);
  const drag = useRef<ResizeGesture | null>(null);
  const [preview, setPreview] = useState<number | undefined>();
  const [measured, setMeasured] = useState<ResizeBounds>();

  function readBounds(): ResizeBounds {
    const max = Math.min(row.current?.clientWidth || MEMO.imageMaxWidth, MEMO.imageMaxWidth);
    return { min: Math.min(max, MEMO.imageMinWidth), max, width: frame.current?.offsetWidth || width || MEMO.imageMinWidth };
  }

  useLayoutEffect(() => {
    if (locked) {
      if (drag.current) { drag.current = null; setPreview(undefined); }
      return;
    }
    const measure = (): void => {
      const next = readBounds();
      setMeasured(before => before?.width === next.width && before?.max === next.max ? before : next);
    };
    measure();
    if (!row.current || !frame.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(row.current);
    observer.observe(frame.current);
    return () => observer.disconnect();
  }, [locked, width]);

  function pointerDown(event: PointerEvent<HTMLElement>): void {
    if (event.button !== 0 || drag.current) return;
    const bounds = readBounds();
    const clientWidth = row.current?.getBoundingClientRect().width || bounds.max;
    event.preventDefault();
    event.currentTarget.focus({ preventScroll: true });
    event.currentTarget.setPointerCapture?.(event.pointerId);
    drag.current = {
      ...bounds, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      scale: (row.current?.clientWidth || bounds.max) / clientWidth,
      slope: (frame.current?.offsetHeight || 0) / bounds.width,
    };
  }

  function pointerMove(event: PointerEvent<HTMLElement>): void {
    if (drag.current?.pointerId === event.pointerId) setPreview(draggedWidth(drag.current, event));
  }

  function cancel(event: PointerEvent<HTMLElement>): void {
    if (drag.current?.pointerId !== event.pointerId) return;
    drag.current = null;
    setPreview(undefined);
  }

  function pointerUp(event: PointerEvent<HTMLElement>): void {
    const gesture = drag.current;
    if (gesture?.pointerId !== event.pointerId) return;
    const next = draggedWidth(gesture, event);
    cancel(event);
    if ((event.clientX !== gesture.x || event.clientY !== gesture.y) && next !== gesture.width) onResize(next);
  }

  function keyDown(event: KeyboardEvent<HTMLElement>): void {
    if (drag.current || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.nativeEvent.isComposing) return;
    const bounds = readBounds();
    let next: number;
    switch (event.key) {
      case 'ArrowLeft': case 'ArrowDown': next = bounds.width - KEYBOARD_STEP; break;
      case 'ArrowRight': case 'ArrowUp': next = bounds.width + KEYBOARD_STEP; break;
      case 'Home': next = bounds.min; break;
      case 'End': next = bounds.max; break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    next = fit(next, bounds);
    if (next !== bounds.width) onResize(next);
  }

  return { row, frame, width: preview ?? width, bounds: measured ?? readBounds(), pointerDown, pointerMove, pointerUp, cancel, keyDown };
}
