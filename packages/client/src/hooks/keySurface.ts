/**
 * 초점이 아무 데도 없을 때(문서 몸) 그 키가 어느 창의 것인가 — 마지막으로 누른 자리로 가른다(§5.4 #43 (I)).
 * 앱 안 창(스튜디오·3D)은 제 실행 취소·확대 키를 갖고 있어, 그 창을 쓰는 중이면 캔버스·IDE 명령이 가로채면 안 된다.
 */

export type KeySurface = 'app-window' | 'ide' | 'page';

const APP_WINDOW_SELECTOR = '[data-app-window]';
const IDE_SELECTOR = '[data-ide-overlay]';

let lastPressed: KeySurface = 'page';

interface SurfaceElement { closest(selector: string): unknown }

function isElement(target: unknown): target is SurfaceElement {
  return typeof (target as SurfaceElement | null)?.closest === 'function';
}

/** 그 요소가 선 자리. 파일 창은 앱 안 창이면서 IDE 표식도 가진다 — 바깥 틀이 먼저다. */
export function surfaceOf(target: unknown): KeySurface {
  if (!isElement(target)) return 'page';
  if (target.closest(APP_WINDOW_SELECTOR)) return 'app-window';
  if (target.closest(IDE_SELECTOR)) return 'ide';
  return 'page';
}

function isUnfocused(target: unknown): boolean {
  if (!isElement(target)) return true;
  return typeof document !== 'undefined' && (target === document.body || target === document.documentElement);
}

/** 이 키가 난 자리. 초점이 없으면 마지막으로 누른 자리. */
export function keySurface(target: unknown): KeySurface {
  return isUnfocused(target) ? lastPressed : surfaceOf(target);
}

/** 눌린 자리를 적는다(창 캡처 — 안쪽이 전파를 멈춰도 듣는다). */
export function notePressed(target: unknown): void {
  lastPressed = surfaceOf(target);
}

let installed = false;

export function installKeySurface(): void {
  if (installed || typeof window === 'undefined') return;
  window.addEventListener('pointerdown', (e) => notePressed(e.target), true);
  installed = true;
}
