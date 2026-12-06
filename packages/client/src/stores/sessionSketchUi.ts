import { create } from 'zustand';
import { SESSION_SKETCH_COLORS } from '@vibisual/shared';

/**
 * §5.5 #17-53 — 세션 그림판의 화면 상태. 그림 자체는 서버(`SubAgent.sketches`)에 있고, 여기는 모드·도구·숨김뿐이라
 * `graphStore` 밖이며 비영속이다(앱을 끄면 기본값).
 */
export type SketchTool = 'pen' | 'highlighter' | 'eraser';
export type SketchWidthStep = 0 | 1 | 2;

interface SessionSketchUiState {
  /** 그리기 모드가 켜진 창 — 키는 창 슬롯 키(주 창은 `''`). */
  drawing: Readonly<Record<string, true>>;
  /** 그림을 가린 세션 화면 — 키는 `followSessionKey`. */
  hidden: Readonly<Record<string, true>>;
  tool: SketchTool;
  color: string;
  widthStep: SketchWidthStep;
  setDrawing: (paneKey: string, on: boolean) => void;
  setHidden: (sessionKey: string, on: boolean) => void;
  setTool: (tool: SketchTool) => void;
  setColor: (color: string) => void;
  setWidthStep: (step: SketchWidthStep) => void;
}

function toggleKey(rec: Readonly<Record<string, true>>, key: string, on: boolean): Readonly<Record<string, true>> {
  if ((rec[key] === true) === on) return rec;
  const next = { ...rec };
  if (on) next[key] = true; else delete next[key];
  return next;
}

export const useSessionSketchUi = create<SessionSketchUiState>((set) => ({
  drawing: {},
  hidden: {},
  tool: 'pen',
  color: SESSION_SKETCH_COLORS[0],
  widthStep: 1,
  setDrawing: (paneKey, on) => set((s) => {
    const next = toggleKey(s.drawing, paneKey, on);
    return next === s.drawing ? s : { drawing: next };
  }),
  setHidden: (sessionKey, on) => set((s) => {
    const next = toggleKey(s.hidden, sessionKey, on);
    return next === s.hidden ? s : { hidden: next };
  }),
  // 지우개에서 색을 고르면 그 색으로 그리려는 뜻이다 — 펜으로 돌려 둔다.
  setTool: (tool) => set((s) => (s.tool === tool ? s : { tool })),
  setColor: (color) => set((s) => (s.color === color && s.tool !== 'eraser' ? s : { color, tool: s.tool === 'eraser' ? 'pen' : s.tool })),
  setWidthStep: (widthStep) => set((s) => (s.widthStep === widthStep ? s : { widthStep })),
}));

/** 창 슬롯 키 → 스토어 키(주 창 = `''`). */
export function sketchPaneKey(paneKey: string | null): string {
  return paneKey ?? '';
}
