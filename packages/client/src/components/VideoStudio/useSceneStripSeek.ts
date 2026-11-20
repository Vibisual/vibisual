import { useRef, type DOMAttributes, type PointerEvent, type RefObject } from 'react';

type SeekHandlers = Pick<DOMAttributes<HTMLDivElement>, 'onPointerDown' | 'onPointerMove' | 'onPointerUp' | 'onPointerCancel' | 'onLostPointerCapture'>;

/** 장면 편집 단추를 제외한 배경은 누르는 순간 탐색하고, 끄는 동안에는 시계만 옮긴다. */
export function useSceneStripSeek(track: RefObject<HTMLDivElement>, duration: number, onSeek: (at: number) => void, onScrub = onSeek): SeekHandlers {
  const pointer = useRef<{ id: number; at: number } | null>(null);
  const timeAt = (clientX: number): number | null => {
    const rect = track.current?.getBoundingClientRect();
    return rect && rect.width > 0 ? Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)) * duration : null;
  };
  const finish = (event: PointerEvent<HTMLDivElement>, takePosition: boolean): void => {
    const active = pointer.current;
    if (!active || active.id !== event.pointerId) return;
    pointer.current = null;
    onSeek(takePosition ? timeAt(event.clientX) ?? active.at : active.at);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) event.currentTarget.releasePointerCapture(event.pointerId);
  };
  return {
    onPointerDown: (event) => {
      if (pointer.current || event.button !== 0 || event.isPrimary === false || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target as Element;
      if (target.closest('button, a, input, textarea, select, [role="button"]')) return;
      const at = timeAt(event.clientX);
      if (at === null) return;
      event.preventDefault();
      event.currentTarget.setPointerCapture(event.pointerId);
      pointer.current = { id: event.pointerId, at };
      onSeek(at);
    },
    onPointerMove: (event) => {
      const active = pointer.current;
      if (!active || active.id !== event.pointerId) return;
      if ((event.buttons & 1) === 0) { finish(event, false); return; }
      const at = timeAt(event.clientX);
      if (at === null || at === active.at) return;
      active.at = at;
      onScrub(at);
    },
    onPointerUp: (event) => finish(event, true),
    onPointerCancel: (event) => finish(event, false),
    onLostPointerCapture: (event) => finish(event, false),
  };
}
