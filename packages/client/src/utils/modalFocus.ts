import { afterInputComposition, isComposingKeyEvent, isComposingNow } from './inputComposition.js';

/**
 * 모달의 초점 — 가두기와 되돌리기(SSOT §4 「겹침 층 표」 `modal`). React 를 모르는 DOM 쪽 한 벌이고 배선은 `hooks/useModalFocus.ts`.
 * Tab 을 가로채지 않는다 — 브라우저가 옮긴 뒤 창 밖에 닿았을 때만 되돌린다. 키를 먼저 잡으면 편집기의 들여쓰기 Tab 을 삼킨다.
 */

/** 창의 처음과 끝에 두는 빈 자리. Tab 이 여기 닿으면 반대쪽으로 돌린다. */
export const MODAL_EDGE_ATTR = 'data-modal-edge';

/** 모달 위로 띄워 둔 바깥 손잡이(게이트 위의 언어 전환기). 창 끝에서 Tab 이 여기를 거쳐 돈다 — 마우스로만 눌리는 자리가 되지 않게. */
const COMPANION_SELECTOR = '[data-modal-companion]';

const FOCUSABLE = 'a[href],area[href],button,input,select,textarea,summary,iframe,audio[controls],video[controls],[contenteditable],[tabindex]';

type Direction = 'forward' | 'backward';

/** 창을 연 순간까지 초점이 지나온 자리(최근이 앞). `null` 은 초점 없는 자리를 눌렀다는 표 — 그 앞은 연 자리가 아니다. */
export type ModalOpener = ReadonlyArray<HTMLElement | null>;

interface OpenModal {
  readonly root: HTMLElement;
  readonly opener: ModalOpener;
  /** 열 때 초점을 줄 칸. 없으면 창 자체. */
  readonly initial: () => HTMLElement | null;
  /** 열 때 초점을 두고 본다 — 사용자가 열지 않은 창(권한 요청)이 치던 글을 끊지 않게. 첫 Tab 이 창으로 들어간다. */
  readonly quiet?: boolean;
}

const modals: OpenModal[] = [];

const TRAIL_MAX = 12;
const trail: Array<WeakRef<HTMLElement> | null> = [];

/** 방금 Tab 을 눌렀는가 — 마우스나 코드가 옮긴 초점은 되돌리지 않는다(모달 위의 헤더 메뉴를 쓸 수 있어야 한다). */
let tabbing: Direction | null = null;

/** 화면 없이 그리는 곳(시험의 렌더러)과, 창이 닫힌 뒤 늦게 도는 되돌리기에는 `document` 가 없다. */
function hasDocument(): boolean {
  return typeof document !== 'undefined';
}

function isPlaced(el: Element | null | undefined): el is HTMLElement {
  return !!el && el !== document.body && el !== document.documentElement;
}

function isEdge(el: Element): boolean {
  return el.hasAttribute(MODAL_EDGE_ATTR);
}

/** body 바로 아래 조상 — 포털로 선 것끼리는 이것으로 앞뒤를 견준다. */
function hostOf(el: Element): Element {
  let host = el;
  while (host.parentElement && host.parentElement !== document.body) host = host.parentElement;
  return host;
}

function layerOf(el: Element): number | null {
  const z = Number.parseInt(getComputedStyle(el).zIndex, 10);
  return Number.isNaN(z) ? null : z;
}

/** `a` 가 `b` 보다 앞에 그려지는가 — 층이 다르면 층, 같거나 층이 없으면 나중에 선 것. */
function isOver(a: Element, b: Element): boolean {
  const za = layerOf(a);
  const zb = layerOf(b);
  if (za !== null && zb !== null && za !== zb) return za > zb;
  return (b.compareDocumentPosition(a) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
}

function topModal(): OpenModal | null {
  let top: OpenModal | null = null;
  for (const modal of modals) if (!top || isOver(modal.root, top.root)) top = modal;
  return top;
}

/** 모달이 하나라도 떠 있는가. */
export function hasOpenModal(): boolean {
  return modals.length > 0;
}

/** 그 창 위에 뜬 것인가 — 창이 연 메뉴·목록, 앱 공용 확인창. 뒤에 깔린 다른 모달은 아니다. */
function isAbove(el: Element, root: HTMLElement): boolean {
  const host = hostOf(el);
  if (host === hostOf(root)) return false;
  if (modals.some((modal) => modal.root !== root && modal.root.contains(el))) return false;
  return isOver(host, root);
}

function canFocus(el: HTMLElement): boolean {
  if (el.matches(':disabled') || el.closest('[inert]')) return false;
  return typeof el.checkVisibility === 'function' ? el.checkVisibility({ visibilityProperty: true }) : el.getClientRects().length > 0;
}

/** Tab 으로 돌 때 닿을 그쪽 끝 칸. */
function edgeStop(root: HTMLElement, direction: Direction): HTMLElement | null {
  const stops = Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE));
  if (direction === 'backward') stops.reverse();
  return stops.find((el) => el.tabIndex >= 0 && !isEdge(el) && canFocus(el)) ?? null;
}

function companionStop(root: HTMLElement, direction: Direction): HTMLElement | null {
  const companions = Array.from(document.querySelectorAll<HTMLElement>(COMPANION_SELECTOR)).filter((el) => isAbove(el, root));
  for (const el of companions) {
    const stop = edgeStop(el, direction);
    if (stop) return stop;
  }
  return null;
}

function remember(el: HTMLElement | null): void {
  const last = trail[trail.length - 1];
  if (trail.length > 0 && (el ? last?.deref() === el : last === null)) return;
  trail.push(el ? new WeakRef(el) : null);
  if (trail.length > TRAIL_MAX) trail.shift();
}

/** 지금 창을 열면 어디로 돌아가야 하는가. 창이 그려지기 **전에** 부른다 — 그 뒤에는 창 안의 칸이 이미 초점을 가져갔다. */
export function captureOpener(): ModalOpener {
  if (!hasDocument()) return [];
  const active = document.activeElement;
  const past: Array<HTMLElement | null> = [];
  for (let i = trail.length - 1; i >= 0; i -= 1) {
    const ref = trail[i];
    if (ref === null) { past.push(null); continue; }
    const el = ref?.deref();
    if (el) past.push(el);
  }
  if (isPlaced(active)) return [active, ...past];
  // 초점을 갖던 것이 사라졌을 때만(눌린 메뉴 항목) 그 앞을 잇는다. 살아 있는데 초점이 없으면 사용자가 떠난 것이다.
  const last = trail[trail.length - 1];
  return !last || last.deref()?.isConnected ? [] : past;
}

function enter(modal: OpenModal): void {
  const active = document.activeElement;
  // 창 안의 칸이 스스로 받았거나(`autoFocus`), 더 위에 뜬 것이 쓰는 중이면 두고 본다.
  if (modal.quiet || topModal() !== modal || modal.root.contains(active)) return;
  if (isPlaced(active)) {
    if (isAbove(active, modal.root)) return;
    // 조합 중에 초점을 옮기면 치던 글자가 끊긴다 — 끝난 뒤에 다시 본다.
    if (isComposingNow(active)) {
      afterInputComposition(active, () => { if (modals.includes(modal)) enter(modal); });
      return;
    }
  }
  (modal.initial() ?? modal.root).focus({ preventScroll: true });
}

function restore(closed: OpenModal): void {
  if (!hasDocument()) return;
  const active = document.activeElement;
  // 닫으면서 다른 곳이 초점을 가져갔으면 그것이 맞다.
  if (isPlaced(active) && !closed.root.contains(active)) return;
  const below = topModal();
  for (const el of closed.opener) {
    if (el === null) break;
    if (!el.isConnected || closed.root.contains(el) || !canFocus(el)) continue;
    if (below && !below.root.contains(el) && !isAbove(el, below.root)) continue;
    el.focus({ preventScroll: true });
    if (document.activeElement === el) return;
  }
  below?.root.focus({ preventScroll: true });
}

/** 모달 하나를 연다. 돌려준 함수가 닫는다. */
export function openModal(modal: OpenModal): () => void {
  if (!hasDocument()) return () => undefined;
  modals.push(modal);
  enter(modal);
  return () => {
    const at = modals.indexOf(modal);
    if (at >= 0) modals.splice(at, 1);
    // 한 박자 뒤 — 창이 화면에서 빠진 뒤라야 "닫으면서 옮긴 초점"과 가를 수 있고, StrictMode 의 재마운트에 헛걸음하지 않는다.
    queueMicrotask(() => { if (!modals.some((other) => other.root === modal.root)) restore(modal); });
  };
}

function onKeyDown(event: KeyboardEvent): void {
  const plainTab = event.key === 'Tab' && !event.ctrlKey && !event.metaKey && !event.altKey && !isComposingKeyEvent(event);
  tabbing = plainTab ? (event.shiftKey ? 'backward' : 'forward') : null;
}

function onPointerDown(event: Event): void {
  tabbing = null;
  if (event.target instanceof Element && !event.target.closest(FOCUSABLE)) remember(null);
}

function onFocusIn(event: FocusEvent): void {
  const target = event.target;
  if (!(target instanceof HTMLElement)) return;
  const direction = tabbing;
  tabbing = null;
  const edge = isEdge(target);
  if (!edge) remember(target);
  const top = topModal();
  if (!top) return;
  const inside = top.root.contains(target);
  if (edge && inside) {
    const start = target === top.root.querySelector(`[${MODAL_EDGE_ATTR}]`);
    const toward = direction ?? (start ? 'backward' : 'forward');
    const leaving = start === (toward === 'backward');
    ((leaving ? companionStop(top.root, toward) : null) ?? edgeStop(top.root, toward) ?? top.root).focus();
    return;
  }
  if (direction === null || inside || isAbove(target, top.root)) return;
  (edgeStop(top.root, direction) ?? top.root).focus();
}

/** 문서 끝에서 Tab 을 누르면 초점이 페이지를 빠져나가고 `focusin` 이 오지 않는다(창이 띄운 메뉴는 문서 맨 끝에 선다). */
function onFocusOut(event: FocusEvent): void {
  const direction = tabbing;
  if (direction === null || event.relatedTarget !== null || modals.length === 0) return;
  setTimeout(() => {
    if (!hasDocument()) return;
    const top = topModal();
    if (top && !isPlaced(document.activeElement)) (edgeStop(top.root, direction) ?? top.root).focus();
  }, 0);
}

const installed = new WeakSet<Window>();

/** 부팅 때 한 번 — 창을 열기 전에 초점이 어디를 지나왔는지도 알아야 한다. */
export function installModalFocus(view: Window): void {
  if (installed.has(view)) return;
  installed.add(view);
  view.addEventListener('keydown', onKeyDown, true);
  view.addEventListener('pointerdown', onPointerDown, true);
  view.addEventListener('focusin', onFocusIn, true);
  view.addEventListener('focusout', onFocusOut, true);
}
