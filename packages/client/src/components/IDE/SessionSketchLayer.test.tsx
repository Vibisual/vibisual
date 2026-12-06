import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SESSION_SKETCH_COLORS, type SessionSketchStroke } from '@vibisual/shared';
import { useSessionSketchUi } from '../../stores/sessionSketchUi.js';
import { SessionSketchLayer } from './SessionSketchLayer.js';
import { SessionSketchToggle } from './SessionSketchToggle.js';

/**
 * §5.5 #17-53 — 그림 층: 그릴 것이 없으면 아무것도 서지 않는다 · 고치면 잠잠해진 뒤 전량 PUT · 되돌리기도 같은 길 ·
 * 떠날 때 미뤄 둔 저장을 보낸다 · Esc 는 그리기만 끈다. 손잡이: 그릴 수 없는 화면에서는 흐리고 이유를 단다.
 */

const state = vi.hoisted(() => ({
  subs: [] as Array<{ id: string; sketches?: SessionSketchStroke[] }>,
  bubble: {} as Record<string, true>,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: (selector: (value: unknown) => unknown) => selector({
    subAgents: { agent: state.subs },
    ideTextZoom: 1,
    ideBubbleView: state.bubble,
  }),
}));
vi.mock('./idePane.js', () => ({ useIDEPaneKey: () => null }));

const S1: SessionSketchStroke = { id: 'sk-1', anchorId: 'cmd-1', color: '#EF4444', width: 4, points: [0, 0, 10, 10] };

let view: ReactTestRenderer | undefined;
let put: ReturnType<typeof vi.fn>;
let win: EventTarget;

function sentStrokes(call: number): SessionSketchStroke[] {
  const init = put.mock.calls[call]![1] as { body: string };
  return (JSON.parse(init.body) as { strokes: SessionSketchStroke[] }).strokes;
}

function byLabel(label: string): ReactTestInstance {
  return view!.root.find((n) => n.type === 'button' && n.props['aria-label'] === label);
}

function renderLayer(): void {
  act(() => {
    view = create(<SessionSketchLayer agentId="agent" sessionId="sub-1" containerRef={{ current: null }} scroller={null} />);
  });
}

beforeEach(() => {
  vi.useFakeTimers();
  state.subs = [{ id: 'sub-1', sketches: [S1] }];
  state.bubble = {};
  useSessionSketchUi.setState({ drawing: {}, hidden: {}, tool: 'pen', color: SESSION_SKETCH_COLORS[0], widthStep: 1 });
  win = new EventTarget();
  vi.stubGlobal('window', win);
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  put = vi.fn(async (_url: string, init: { body: string }) => ({
    json: async () => ({ ok: true, strokes: (JSON.parse(init.body) as { strokes: unknown }).strokes }),
  }));
  vi.stubGlobal('fetch', put);
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SessionSketchLayer', () => {
  it('그리기 모드가 아니고 그림도 없으면 아무것도 세우지 않는다', () => {
    state.subs = [{ id: 'sub-1' }];
    renderLayer();
    expect(view!.toJSON()).toBeNull();
  });

  it('그림을 숨긴 세션은 그리기 모드가 아니면 캔버스도 없다', () => {
    useSessionSketchUi.getState().setHidden('agent::sub-1', true);
    renderLayer();
    expect(view!.toJSON()).toBeNull();
  });

  it('그림이 있으면 그리기 모드가 아니어도 캔버스가 서고, 손은 통과시킨다', () => {
    renderLayer();
    const canvas = view!.root.findByType('canvas');
    expect(String(canvas.props.className)).toContain('pointer-events-none');
    expect(view!.root.findAll((n) => n.props.role === 'toolbar')).toHaveLength(0);
  });

  it('모두 지우기 → 잠잠해진 뒤 전량 PUT, 되돌리기도 같은 길로 저장한다', async () => {
    useSessionSketchUi.getState().setDrawing('', true);
    renderLayer();
    act(() => byLabel('ide.sketch.clear').props.onClick());
    expect(put).not.toHaveBeenCalled();
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('/api/session-sketches');
    expect(JSON.parse((put.mock.calls[0]![1] as { body: string }).body)).toMatchObject({ agentId: 'agent', subAgentId: 'sub-1' });
    expect(sentStrokes(0)).toEqual([]);

    act(() => byLabel('ide.imageAnnotate.undo').props.onClick());
    await act(async () => { await vi.advanceTimersByTimeAsync(400); });
    expect(sentStrokes(1)).toEqual([S1]);
    expect(byLabel('ide.imageAnnotate.redo').props.disabled).toBe(false);
  });

  it('떠날 때 미뤄 둔 저장을 바로 보낸다 — 방금 지운 것을 잃지 않는다', () => {
    useSessionSketchUi.getState().setDrawing('', true);
    renderLayer();
    act(() => byLabel('ide.sketch.clear').props.onClick());
    act(() => view!.unmount());
    view = undefined;
    expect(put).toHaveBeenCalledTimes(1);
    expect(sentStrokes(0)).toEqual([]);
  });

  it('Esc 는 그리기 모드만 끄고 다른 Esc 처리로 흘려보내지 않는다', () => {
    useSessionSketchUi.getState().setDrawing('', true);
    renderLayer();
    const after = vi.fn();
    win.addEventListener('keydown', after, true);
    const ev = Object.assign(new Event('keydown', { cancelable: true }), { key: 'Escape', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false });
    act(() => { win.dispatchEvent(ev); });
    expect(useSessionSketchUi.getState().drawing).toEqual({});
    expect(ev.defaultPrevented).toBe(true);
    expect(after).not.toHaveBeenCalled();
  });

  it('그리는 중의 휠은 대화를 밀고, 바닥 추종이 읽도록 스크롤러에 먼저 알린다', () => {
    useSessionSketchUi.getState().setDrawing('', true);
    vi.stubGlobal('WheelEvent', class extends Event {
      deltaX: number; deltaY: number; deltaMode: number;
      constructor(type: string, init: EventInit & { deltaX: number; deltaY: number; deltaMode: number }) {
        super(type, init);
        this.deltaX = init.deltaX; this.deltaY = init.deltaY; this.deltaMode = init.deltaMode;
      }
    });
    const scroller = Object.assign(new EventTarget(), {
      clientHeight: 500,
      scrollBy: vi.fn(),
      querySelectorAll: () => [],
      querySelector: () => null,
      firstElementChild: null,
      isConnected: true,
    });
    const announced = vi.fn();
    scroller.addEventListener('wheel', announced);
    act(() => {
      view = create(<SessionSketchLayer agentId="agent" sessionId="sub-1" containerRef={{ current: null }} scroller={scroller as unknown as HTMLElement} />);
    });
    const canvas = view!.root.findByType('canvas');
    act(() => canvas.props.onWheel({ deltaX: 0, deltaY: -3, deltaMode: 1, ctrlKey: false, metaKey: false, shiftKey: false }));
    expect(announced).toHaveBeenCalledTimes(1);
    expect((announced.mock.calls[0]![0] as { deltaY: number; bubbles: boolean }).deltaY).toBe(-3);
    expect((announced.mock.calls[0]![0] as Event).bubbles).toBe(false);
    expect(scroller.scrollBy).toHaveBeenCalledWith({ top: -48, left: 0 });

    // Ctrl/Cmd+휠은 본문 줌의 몫 — 건드리지 않는다.
    act(() => canvas.props.onWheel({ deltaX: 0, deltaY: 5, deltaMode: 0, ctrlKey: true, metaKey: false, shiftKey: false }));
    expect(scroller.scrollBy).toHaveBeenCalledTimes(1);
  });

  it('지우개에서 색을 고르면 펜으로 돌아간다', () => {
    useSessionSketchUi.getState().setDrawing('', true);
    useSessionSketchUi.getState().setTool('eraser');
    renderLayer();
    const swatches = view!.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === 'ide.sketch.colorSwatch');
    expect(swatches).toHaveLength(SESSION_SKETCH_COLORS.length);
    act(() => swatches[3]!.props.onClick());
    expect(useSessionSketchUi.getState().tool).toBe('pen');
  });
});

describe('SessionSketchToggle', () => {
  function renderToggle(sessionId: string | null): ReactTestInstance {
    act(() => { view = create(<SessionSketchToggle agentId="agent" sessionId={sessionId} />); });
    return view!.root.findByType('button');
  }

  it('메인 탭에서는 흐리고 이유를 단다 — 눌러도 켜지지 않는다', () => {
    const btn = renderToggle(null);
    expect(btn.props['aria-disabled']).toBe(true);
    expect(btn.props.title).toBe('ide.sketch.needSession');
    act(() => btn.props.onClick());
    expect(useSessionSketchUi.getState().drawing).toEqual({});
  });

  it('버블 보기에서는 대화 보기로 돌아가라고 말한다', () => {
    state.bubble = { 'agent::sub-1': true };
    const btn = renderToggle('sub-1');
    expect(btn.props.title).toBe('ide.sketch.needConversation');
  });

  it('세션 탭에서는 누를 때마다 이 창의 그리기 모드를 켜고 끈다', () => {
    const btn = renderToggle('sub-1');
    act(() => btn.props.onClick());
    expect(useSessionSketchUi.getState().drawing).toEqual({ '': true });
    const on = view!.root.findByType('button');
    expect(on.props['aria-pressed']).toBe(true);
    expect(on.props['aria-label']).toBe('ide.sketch.buttonActive');
    act(() => on.props.onClick());
    expect(useSessionSketchUi.getState().drawing).toEqual({});
  });

  it('켜 둔 채 그릴 수 없는 화면으로 옮기면 모드를 내린다', () => {
    renderToggle('sub-1');
    act(() => useSessionSketchUi.getState().setDrawing('', true));
    act(() => view!.update(<SessionSketchToggle agentId="agent" sessionId={null} />));
    expect(useSessionSketchUi.getState().drawing).toEqual({});
  });
});
