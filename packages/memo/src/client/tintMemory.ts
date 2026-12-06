import { useSyncExternalStore } from 'react';
import type { TintPaint } from '../tints.js';

/**
 * M12 (F) — 마지막으로 고른 색. 도구 줄 단추와 `Ctrl/Cmd+Shift+H` 가 이 색을 다시 건다.
 * 저장하지 않는다(§3.2 — 새 저장 창구 ❌): 앱을 다시 켜면 빨간 글자로 돌아간다.
 */
let last: TintPaint = { color: 'red' };
const listeners = new Set<() => void>();

export function lastTint(): TintPaint { return last; }
export function rememberTint(paint: TintPaint): void {
  // 되돌리기(기본값)는 기억하지 않는다 — 단추가 「색 지우기」가 되면 다른 앱과 다르게 읽힌다.
  if (paint.color === null || paint.bg === null || (paint.color === undefined && paint.bg === undefined)) return;
  last = paint;
  listeners.forEach(listener => listener());
}
export function useLastTint(): TintPaint {
  return useSyncExternalStore(listener => { listeners.add(listener); return () => { listeners.delete(listener); }; }, lastTint, lastTint);
}
