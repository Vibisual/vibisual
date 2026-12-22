import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useLongPress } from '../../hooks/useIsMobile.js';
import { useNodeLongPressMenu, type NodeLongPressCaptureHandlers } from './nodeLongPressMenu.js';

/** §5.4 #13 — d3-zoom 이 버블 단계 터치를 끊으므로, 빈 곳 길게 누르기도 캡처 단계 묶음이 받아야 한다. */
const openBlank = vi.fn();
let handlers: NodeLongPressCaptureHandlers;
let view: ReactTestRenderer | undefined;
const listeners = new Map<string, (e: unknown) => void>();

function Probe(): null {
  handlers = useNodeLongPressMenu(useLongPress(openBlank));
  return null;
}
const within = (...classes: string[]): { closest: (s: string) => unknown } => ({
  closest: (s) => (s.split(',').some((one) => classes.includes(one.trim())) ? {} : null),
});
const PANE = within('.react-flow');
const touch = (target: unknown, ...at: Array<[number, number]>): React.TouchEvent =>
  ({ target, touches: at.map(([clientX, clientY]) => ({ clientX, clientY })) }) as unknown as React.TouchEvent;

beforeEach(() => {
  vi.useFakeTimers();
  openBlank.mockClear();
  listeners.clear();
  vi.stubGlobal('window', {
    addEventListener: (type: string, fn: (e: unknown) => void) => { listeners.set(type, fn); },
    removeEventListener: (type: string) => { listeners.delete(type); },
  });
  act(() => { view = create(<Probe />); });
});
afterEach(() => {
  act(() => view?.unmount());
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('빈 캔버스를 길게 누르기', () => {
  it('캡처 단계 묶음만으로 메뉴를 부른다', () => {
    handlers.onTouchStartCapture(touch(PANE, [120, 80]));
    vi.advanceTimersByTime(500);
    expect(openBlank).toHaveBeenCalledWith(120, 80, PANE);
  });

  it('끌거나 두 손가락이면 부르지 않는다 — 이동·확대가 그대로다', () => {
    handlers.onTouchStartCapture(touch(PANE, [120, 80]));
    handlers.onTouchMoveCapture(touch(PANE, [160, 80]));
    vi.advanceTimersByTime(600);
    handlers.onTouchStartCapture(touch(PANE, [120, 80], [200, 80]));
    vi.advanceTimersByTime(600);
    expect(openBlank).not.toHaveBeenCalled();
  });

  it('메뉴를 연 손가락을 떼며 오는 흉내 누름은 삼킨다 — 메뉴가 도로 닫히지 않는다', () => {
    const ghost = { isTrusted: true, clientX: 120, clientY: 80, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
    handlers.onTouchStartCapture(touch(PANE, [120, 80]));
    vi.advanceTimersByTime(900);
    handlers.onTouchEndCapture(touch(PANE));
    listeners.get('mousedown')!(ghost);
    expect(ghost.stopImmediatePropagation).toHaveBeenCalledTimes(1);
  });

  it('짧게 누른 뒤의 누름은 그대로 지나간다', () => {
    const tap = { isTrusted: true, clientX: 120, clientY: 80, preventDefault: vi.fn(), stopImmediatePropagation: vi.fn() };
    handlers.onTouchStartCapture(touch(PANE, [120, 80]));
    vi.advanceTimersByTime(100);
    handlers.onTouchEndCapture(touch(PANE));
    listeners.get('mousedown')!(tap);
    expect(openBlank).not.toHaveBeenCalled();
    expect(tap.stopImmediatePropagation).not.toHaveBeenCalled();
  });
});
