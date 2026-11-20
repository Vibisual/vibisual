import { useLayoutEffect, useRef } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import { useReactFlow } from '@xyflow/react';
import { useGraphStore } from '../../stores/graphStore.js';
import { BOUNDS_HANDLES, handleCursor, handleRect, resizeBounds, type BoundsHandle } from './layoutBoundsHandles.js';

interface LayoutBoundsResizeHandlesProps {
  projectName: string | null;
  hw: number;
  hh: number;
  resizable: boolean;
}

export function LayoutBoundsResizeHandles({ projectName, hw, hh, resizable }: LayoutBoundsResizeHandlesProps): React.JSX.Element | null {
  const setSize = useGraphStore((s) => s.setLayoutBoundsSize);
  const flushSize = useGraphStore((s) => s.flushLayoutBoundsSize);
  const { screenToFlowPosition } = useReactFlow();
  const finishRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => () => finishRef.current?.(), [projectName, resizable]);

  function handlePointerDown(handle: BoundsHandle, e: ReactPointerEvent<HTMLDivElement>): void {
    // 마우스가 주 포인터인 터치 화면에서도 손가락으로는 캔버스를 움직인다.
    if (!resizable || !projectName || e.button !== 0 || e.pointerType === 'touch' || finishRef.current) return;
    e.stopPropagation();
    e.preventDefault();
    const owner = projectName;
    const { pointerId, currentTarget } = e;
    const start = { hw, hh };
    const origin = screenToFlowPosition({ x: e.clientX, y: e.clientY });
    const controller = new AbortController();
    const { signal } = controller;

    const finish = (): void => {
      controller.abort();
      finishRef.current = null;
      if (currentTarget.hasPointerCapture?.(pointerId)) currentTarget.releasePointerCapture(pointerId);
      void flushSize(owner);
    };

    function resizeAt(event: PointerEvent): void {
      const flow = screenToFlowPosition({ x: event.clientX, y: event.clientY });
      const next = resizeBounds(handle, start, flow.x - origin.x, flow.y - origin.y);
      setSize(owner, next.hw, next.hh);
    }

    function handlePointerMove(event: PointerEvent): void {
      if (event.pointerId !== pointerId) return;
      if ((event.buttons & 1) === 0 || useGraphStore.getState().activeProject !== owner) {
        finish();
        return;
      }
      resizeAt(event);
    }

    function handlePointerEnd(event: PointerEvent): void {
      if (event.pointerId !== pointerId) return;
      if (event.type === 'pointerup' && event.button === 0 && useGraphStore.getState().activeProject === owner) {
        resizeAt(event);
      }
      finish();
    }

    finishRef.current = finish;
    window.addEventListener('pointermove', handlePointerMove, { signal });
    window.addEventListener('pointerup', handlePointerEnd, { signal });
    window.addEventListener('pointercancel', handlePointerEnd, { signal });
    window.addEventListener('lostpointercapture', handlePointerEnd, { signal });
    window.addEventListener('blur', finish, { signal });
    currentTarget.setPointerCapture?.(pointerId);
  }

  if (!resizable || !projectName) return null;
  return (
    <>
      {BOUNDS_HANDLES.map((handle) => (
        <div
          key={handle}
          className="pointer-events-auto absolute"
          onPointerDown={(e) => handlePointerDown(handle, e)}
          style={{ ...handleRect(handle, hw * 2, hh * 2), cursor: handleCursor(handle) }}
        />
      ))}
    </>
  );
}
