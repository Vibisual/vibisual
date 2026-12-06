import { create } from 'zustand';
import type { SessionTintPaint as TintPaint } from '@vibisual/shared';

/**
 * §5.5 #17-54 — 대화 글자 칠의 마지막 색. 메모 앱(§5.13 M12 (F-2))처럼 저장하지 않는다 — 앱을 다시 켜면 빨강.
 */
interface SessionTintUiState {
  last: TintPaint;
  setLast: (paint: TintPaint) => void;
}

export const DEFAULT_LAST_TINT: TintPaint = { color: 'red' };

export const useSessionTintUi = create<SessionTintUiState>((set) => ({
  last: DEFAULT_LAST_TINT,
  setLast: (paint) => set({ last: paint }),
}));
