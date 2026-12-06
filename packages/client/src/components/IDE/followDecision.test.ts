import { afterEach, describe, expect, it, vi } from 'vitest';
import { observeStreamScrollIntent } from './followDecision.js';

class TestElement extends EventTarget {
  clientWidth = 90;
  offsetWidth = 90;
  clientLeft = 0;
  clientTop = 0;
  clientHeight = 200;
  scrollHeight = 1200;
  scrollTop = 1000;
  parentElement?: TestElement;
  overflowY = 'visible';
  overscrollBehaviorY = 'auto';
  editable = false;
  button = false;
  closest(selector: string): TestElement | null {
    return (this.editable && selector.includes('textarea')) || (this.button && selector.includes('button')) ? this : null;
  }
  getBoundingClientRect() { return { left: 0, top: 0, width: this.offsetWidth }; }
}

function fire(element: EventTarget, name: string, fields: Record<string, unknown> = {}): void {
  const event = new Event(name, { cancelable: true });
  for (const [key, value] of Object.entries(fields)) Object.defineProperty(event, key, { value });
  element.dispatchEvent(event);
}

function fixture() {
  const el = new TestElement();
  const view = Object.assign(new EventTarget(), { getComputedStyle: (node: TestElement) => node });
  vi.stubGlobal('window', view);
  vi.stubGlobal('Element', TestElement);
  const follow = vi.fn<(value: boolean) => void>();
  const gesture = vi.fn<() => void>();
  // Node EventTarget dispatches real listeners. Each test supplies the relevant browser layout and input.
  const stop = observeStreamScrollIntent(el as unknown as HTMLElement, follow, gesture);
  function scroll(top: number): void { el.scrollTop = top; fire(el, 'scroll'); }
  function wheel(deltaY: number, fields: Record<string, unknown> = {}): void { fire(el, 'wheel', { deltaY, ...fields }); }
  function touch(type: string, ...ys: number[]): void {
    fire(el, type, { touches: ys.map((clientY, identifier) => ({ identifier, clientX: 0, clientY })) });
  }
  return { el, view, follow, gesture, stop, scroll, wheel, touch };
}

afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('stream scroll intent', () => {
  it('releases on upward input before scroll, even one pixel from the bottom', () => {
    const { wheel, scroll, follow } = fixture();
    wheel(-1);
    expect(follow.mock.calls).toEqual([[false]]);
    scroll(999);
    scroll(1000);
    expect(follow.mock.calls).toEqual([[false]]);
  });

  it('resumes only after a downward gesture reaches the actual bottom', () => {
    const { wheel, scroll, follow } = fixture();
    scroll(600);
    wheel(12);
    scroll(950);
    expect(follow).not.toHaveBeenCalled();
    scroll(999.5);
    expect(follow.mock.calls).toEqual([[true]]);
    scroll(800);
    scroll(1000);
    expect(follow).toHaveBeenCalledTimes(1);
  });

  it('invalidates downward intent on reversal, scrollend, explicit navigation or inactivity', () => {
    const { wheel, scroll, follow, el, stop } = fixture();
    scroll(700);
    wheel(10);
    wheel(-10);
    scroll(1000);
    expect(follow.mock.calls).toEqual([[false]]);
    follow.mockClear();
    for (const end of [() => fire(el, 'scrollend'), stop.cancelPending, () => scroll(600)]) {
      scroll(700);
      wheel(10);
      end();
      scroll(1000);
      expect(follow).not.toHaveBeenCalled();
    }
    scroll(700);
    const clock = vi.spyOn(performance, 'now').mockReturnValue(123);
    wheel(10);
    clock.mockReturnValue(10123);
    scroll(1000);
    expect(follow).not.toHaveBeenCalled();
  });

  it('uses one-finger pan direction and keeps its native momentum until scrollend', () => {
    const { touch, scroll, follow } = fixture();
    touch('touchstart', 100);
    touch('touchmove', 115);
    expect(follow.mock.calls).toEqual([[false]]);
    scroll(600);
    touch('touchmove', 80);
    touch('touchend');
    scroll(850);
    scroll(1000);
    expect(follow.mock.calls).toEqual([[false], [true]]);
    touch('touchstart', 100, 200);
    touch('touchmove', 130, 150);
    touch('touchend', 130);
    touch('touchmove', 140);
    expect(follow).toHaveBeenCalledTimes(2);
  });

  it('ignores zoom, editable key targets and nested output that consumes the gesture', () => {
    const { el, wheel, follow, gesture } = fixture();
    const nested = new TestElement();
    nested.parentElement = el;
    nested.scrollTop = 100;
    nested.overflowY = 'auto';
    wheel(-20, { ctrlKey: true });
    wheel(-20, { target: nested });
    nested.editable = true;
    fire(el, 'keydown', { key: 'Home', target: nested });
    expect(gesture).not.toHaveBeenCalled();
    nested.scrollTop = 0;
    nested.overscrollBehaviorY = 'contain';
    wheel(-20, { target: nested });
    expect(gesture).not.toHaveBeenCalled();
    nested.overscrollBehaviorY = 'auto';
    wheel(-20, { target: nested });
    expect(follow.mock.calls).toEqual([[false]]);
    el.clientHeight = el.scrollHeight;
    wheel(-20);
    expect(gesture).toHaveBeenCalledTimes(1);
  });

  it('accepts keyboard scrolling including Shift+Space and unregisters every listener', () => {
    const { el, wheel, scroll, follow, gesture, stop } = fixture();
    fire(el, 'keydown', { key: ' ', shiftKey: true });
    scroll(300);
    fire(el, 'keydown', { key: 'End' });
    scroll(1000);
    expect(follow.mock.calls).toEqual([[false], [true]]);
    stop();
    wheel(-20);
    fire(el, 'keydown', { key: 'PageUp' });
    expect(gesture).toHaveBeenCalledTimes(2);
  });

  it('PageUp over a button scrolls the stream, while Space activates the button', () => {
    const { el, follow } = fixture();
    const button = new TestElement();
    button.parentElement = el;
    button.button = true;
    fire(el, 'keydown', { key: ' ', target: button });
    expect(follow).not.toHaveBeenCalled();
    fire(el, 'keydown', { key: 'PageUp', target: button });
    expect(follow.mock.calls).toEqual([[false]]);
  });

  it.each([[0, 95], [10, 5]])('detects a native gutter at either edge before the drag moves', (clientLeft, x) => {
    const { el, view, follow, gesture } = fixture();
    el.offsetWidth = 100;
    el.clientLeft = clientLeft;
    const pointer = { pointerId: 1, pointerType: 'mouse', button: 0, clientY: 50 };
    fire(el, 'pointerdown', { ...pointer, clientX: 50 });
    fire(view, 'pointerup', pointer);
    expect(gesture).not.toHaveBeenCalled();
    fire(el, 'pointerdown', { ...pointer, clientX: x });
    expect(follow.mock.calls).toEqual([[false]]);
    fire(view, 'pointerup', pointer);
    expect(follow.mock.calls).toEqual([[false], [true]]);
  });

  it('follows scrollbar drag direction only while the pointer is pressed', () => {
    const { el, view, scroll, follow } = fixture();
    const pointer = { pointerId: 7, pointerType: 'mouse', button: 0 };
    fire(el, 'pointerdown', pointer);
    scroll(870);
    scroll(980);
    scroll(1000);
    fire(view, 'pointerup', pointer);
    scroll(800);
    expect(follow.mock.calls).toEqual([[false], [true]]);
    fire(el, 'pointerdown', pointer);
    fire(view, 'pointercancel', pointer);
    scroll(700);
    expect(follow).toHaveBeenCalledTimes(2);
  });
});
