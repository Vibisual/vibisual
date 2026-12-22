import { useLayoutEffect, useRef, type RefObject } from 'react';
import { captureOpener, openModal, type ModalOpener } from '../utils/modalFocus.js';

interface ModalFocusOptions {
  /** 켜져 있는 동안만 가둔다. */
  readonly enabled: boolean;
  /** 열 때 초점을 줄 칸. 없으면 창 자체(첫 Tab 이 첫 단추에 닿는다). */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** 열 때 초점을 빼앗지 않는다. */
  readonly quiet?: boolean;
}

/** 모달 한 장의 초점 배선 — 판정은 `utils/modalFocus.ts`. 창은 `LayerRoot` 의 `modal` 로 켠다. */
export function useModalFocus(rootRef: RefObject<HTMLElement | null>, { enabled, initialFocus, quiet = false }: ModalFocusOptions): void {
  const opener = useRef<ModalOpener | null>(null);
  // 그리는 중에 읽어야 한다 — 효과가 돌 때면 창 안의 `autoFocus` 가 이미 초점을 가져간 뒤다.
  if (!enabled) opener.current = null;
  else opener.current ??= captureOpener();

  const initial = useRef(initialFocus);
  initial.current = initialFocus;

  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!enabled || !root) return;
    return openModal({ root, opener: opener.current ?? [], initial: () => initial.current?.current ?? null, quiet });
  }, [enabled, quiet, rootRef]);
}
