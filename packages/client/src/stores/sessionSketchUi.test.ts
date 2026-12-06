import { beforeEach, describe, expect, it } from 'vitest';
import { SESSION_SKETCH_COLORS } from '@vibisual/shared';
import { sketchPaneKey, useSessionSketchUi } from './sessionSketchUi.js';

/** §5.5 #17-53 — 그리기 모드는 창마다, 숨김은 세션 화면마다, 도구는 함께 쓴다. */

beforeEach(() => {
  useSessionSketchUi.setState({ drawing: {}, hidden: {}, tool: 'pen', color: SESSION_SKETCH_COLORS[0], widthStep: 1 });
});

describe('sessionSketchUi', () => {
  it('그리기 모드는 창 슬롯마다 따로 켜고 끈다(주 창 = 빈 키)', () => {
    const s = useSessionSketchUi.getState();
    s.setDrawing(sketchPaneKey(null), true);
    expect(useSessionSketchUi.getState().drawing).toEqual({ '': true });
    s.setDrawing('pane-2', true);
    s.setDrawing('', false);
    expect(useSessionSketchUi.getState().drawing).toEqual({ 'pane-2': true });
  });

  it('같은 값이면 상태 객체를 갈지 않는다(구독자가 헛돌지 않게)', () => {
    const before = useSessionSketchUi.getState();
    before.setDrawing('x', false);
    before.setHidden('k', false);
    before.setTool('pen');
    before.setWidthStep(1);
    expect(useSessionSketchUi.getState()).toBe(before);
  });

  it('지우개에서 색을 고르면 펜으로 돌아간다 — 그 색으로 그리려는 뜻이다', () => {
    const s = useSessionSketchUi.getState();
    s.setTool('eraser');
    s.setColor(SESSION_SKETCH_COLORS[3]);
    expect(useSessionSketchUi.getState().tool).toBe('pen');
    expect(useSessionSketchUi.getState().color).toBe(SESSION_SKETCH_COLORS[3]);
    s.setTool('highlighter');
    useSessionSketchUi.getState().setColor(SESSION_SKETCH_COLORS[1]);
    expect(useSessionSketchUi.getState().tool).toBe('highlighter');
  });

  it('숨김은 세션 화면 키마다', () => {
    useSessionSketchUi.getState().setHidden('agent::sub-1', true);
    expect(useSessionSketchUi.getState().hidden).toEqual({ 'agent::sub-1': true });
  });
});
