const BOTTOM_EPSILON = 1;
// Events continue during native inertia. A gesture that produced no scroll may never emit scrollend.
const SCROLL_IDLE_MS = 180;

type Direction = 'up' | 'down';

function keyDirection(event: KeyboardEvent): Direction | undefined {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return undefined;
  if (event.key === ' ') return event.shiftKey ? 'up' : 'down';
  if (event.shiftKey) return undefined;
  if (['ArrowUp', 'PageUp', 'Home'].includes(event.key)) return 'up';
  if (['ArrowDown', 'PageDown', 'End'].includes(event.key)) return 'down';
  return undefined;
}

/** Nested tool output consumes the gesture until it reaches the edge in that direction. */
function nestedScrollerConsumes(target: EventTarget | null, outer: HTMLElement, direction: Direction, view: Window): boolean {
  if (target === outer || !(target instanceof Element)) return false;
  for (let node: Element | null = target; node && node !== outer; node = node.parentElement) {
    if (node.scrollHeight <= node.clientHeight) continue;
    const style = view.getComputedStyle(node);
    if (!['auto', 'scroll', 'overlay'].includes(style.overflowY)) continue;
    if (style.overscrollBehaviorY === 'contain' || style.overscrollBehaviorY === 'none') return true;
    if (direction === 'up' ? node.scrollTop > 0 : node.scrollHeight - node.clientHeight - node.scrollTop > BOTTOM_EPSILON) return true;
  }
  return false;
}

/** clientLeft includes the native scrollbar on the left in RTL. Overlay scrollbars reserve no gutter. */
function inVerticalGutter(el: HTMLElement, event: PointerEvent): boolean {
  if (!(el.offsetWidth > el.clientWidth)) return false;
  const rect = el.getBoundingClientRect();
  const x = event.clientX - rect.left;
  const y = event.clientY - rect.top;
  return x >= 0 && x < rect.width && y >= el.clientTop && y < el.clientTop + el.clientHeight
    && (x < el.clientLeft || x >= el.clientLeft + el.clientWidth);
}

export interface StreamScrollObserver {
  (): void;
  /** Explicit navigation supersedes a previous downward gesture, even before scrollend. */
  cancelPending(): void;
}

/** Virtuoso measurement scrolls and its bottom notifications do not express user intent. */
export function observeStreamScrollIntent(
  el: HTMLElement,
  onFollow: (follow: boolean) => void,
  onGesture: () => void,
): StreamScrollObserver {
  const view = el.ownerDocument?.defaultView ?? window;
  const atBottom = (): boolean => el.scrollHeight - el.clientHeight - el.scrollTop <= BOTTOM_EPSILON;
  let previousTop = el.scrollTop;
  let downAt = -Infinity;
  let touch: Touch | undefined;
  let drag: { id: number; engaged: boolean; reachedBottom: boolean } | undefined;
  const cancelPending = (): void => {
    downAt = -Infinity;
    drag = undefined;
    previousTop = el.scrollTop;
  };
  const gesture = (direction: Direction, target: EventTarget | null): void => {
    if (el.scrollHeight <= el.clientHeight || nestedScrollerConsumes(target, el, direction, view)) return;
    onGesture();
    if (direction === 'up') {
      downAt = -Infinity;
      onFollow(false);
    } else if (atBottom()) {
      downAt = -Infinity;
      onFollow(true);
    } else {
      downAt = performance.now();
    }
  };
  const onWheel = (event: WheelEvent): void => {
    if (event.defaultPrevented || event.ctrlKey || event.shiftKey || !event.deltaY) return;
    gesture(event.deltaY < 0 ? 'up' : 'down', event.target);
  };
  const onKey = (event: KeyboardEvent): void => {
    const direction = keyDirection(event);
    if (!direction || event.defaultPrevented) return;
    if (event.target !== el && event.target instanceof Element) {
      if (event.target.closest('input, textarea, select, [contenteditable]:not([contenteditable="false"]), [role="textbox"], [role="slider"]')) return;
      if (event.key === ' ' && event.target.closest('button, summary, [role="button"]')) return;
    }
    gesture(direction, event.target);
  };
  const onTouchStart = (event: TouchEvent): void => {
    downAt = -Infinity;
    touch = event.touches.length === 1 ? event.touches[0] : undefined;
  };
  const onTouchMove = (event: TouchEvent): void => {
    const previous = touch;
    if (!previous || event.defaultPrevented || event.touches.length !== 1) return;
    touch = event.touches[0];
    if (!touch || touch.identifier !== previous.identifier) return;
    const dy = previous.clientY - touch.clientY;
    if (dy && Math.abs(dy) >= Math.abs(previous.clientX - touch.clientX)) gesture(dy < 0 ? 'up' : 'down', event.target);
  };
  const onTouchEnd = (): void => { touch = undefined; };
  const onTouchCancel = (): void => { touch = undefined; downAt = -Infinity; };
  const onPointerDown = (event: PointerEvent): void => {
    if (event.target !== el || event.button !== 0 || event.pointerType !== 'mouse' || el.scrollHeight <= el.clientHeight) return;
    cancelPending();
    const gutter = inVerticalGutter(el, event);
    if (el.offsetWidth > el.clientWidth && !gutter) return;
    drag = { id: event.pointerId, engaged: gutter, reachedBottom: false };
    if (!gutter) return;
    onGesture();
    onFollow(false);
  };
  const onPointerEnd = (event: PointerEvent): void => {
    if (!drag || drag.id !== event.pointerId) return;
    if (drag.engaged && !drag.reachedBottom && atBottom()) onFollow(true);
    cancelPending();
  };
  const onScroll = (): void => {
    const top = el.scrollTop;
    const delta = top - previousTop;
    previousTop = top;
    if (drag && delta) {
      drag.engaged = true;
      drag.reachedBottom = delta > 0 && atBottom();
      gesture(delta < 0 ? 'up' : 'down', el);
    } else if (delta < 0) {
      downAt = -Infinity;
    } else if (downAt !== -Infinity && delta > 0 && performance.now() - downAt <= SCROLL_IDLE_MS) {
      if (atBottom()) {
        downAt = -Infinity;
        onFollow(true);
      } else {
        downAt = performance.now();
      }
    }
  };
  const onScrollEnd = (): void => { downAt = -Infinity; };
  const listeners = new AbortController();
  const options = { passive: true, signal: listeners.signal };
  el.addEventListener('wheel', onWheel, options);
  el.addEventListener('keydown', onKey, options);
  el.addEventListener('touchstart', onTouchStart, options);
  el.addEventListener('touchmove', onTouchMove, options);
  el.addEventListener('touchend', onTouchEnd, options);
  el.addEventListener('touchcancel', onTouchCancel, options);
  el.addEventListener('pointerdown', onPointerDown, options);
  el.addEventListener('scroll', onScroll, options);
  el.addEventListener('scrollend', onScrollEnd, options);
  view.addEventListener('pointerup', onPointerEnd, options);
  view.addEventListener('pointercancel', onPointerEnd, options);
  const dispose = (): void => listeners.abort();
  return Object.assign(dispose, { cancelPending });
}
