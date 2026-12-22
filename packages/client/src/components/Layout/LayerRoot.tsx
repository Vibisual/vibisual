import { forwardRef, useCallback, useRef, type ComponentPropsWithoutRef, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { useModalFocus } from '../../hooks/useModalFocus.js';
import { MODAL_EDGE_ATTR } from '../../utils/modalFocus.js';

type ModalName = { readonly label: string; readonly labelledBy?: undefined } | { readonly labelledBy: string; readonly label?: undefined };

/** 뒤 화면을 덮고 답을 기다리는 창. 이름은 꼭 있어야 한다 — 없으면 낭독기가 무슨 창인지 말하지 못한다. */
export type ModalOptions = ModalName & {
  readonly describedBy?: string;
  /** 확인만 묻는 창은 `alertdialog`. */
  readonly role?: 'dialog' | 'alertdialog';
  /** 열 때 초점을 줄 칸. `autoFocus` 를 쓴 칸이 있으면 필요 없다. */
  readonly initialFocus?: RefObject<HTMLElement | null>;
  /** 사용자가 열지 않은 창(권한 요청) — 열 때 초점을 빼앗지 않는다. 치던 글이 끊기지 않고, 첫 Tab 이 창으로 들어간다. */
  readonly quiet?: boolean;
};

export interface LayerRootProps extends ComponentPropsWithoutRef<'div'> {
  /** 모달이면 켠다 — 역할·이름·Tab 가두기·닫은 뒤 초점 되돌리기. 메뉴·툴팁·떠 있는 창·오류 복구 화면에는 켜지 않는다. */
  readonly modal?: ModalOptions;
}

/**
 * 모달·전면 덮개의 뿌리 `div` — body 로 포털해 겹침 층 표(§4)의 층이 실제로 먹게 한다.
 * 부모 쌓임 맥락(IDE 판·헤더·`backdrop-filter`) 안에 그리면 `z-dialog` 여도 그 부모 높이에 갇혀 앱 안 창 뒤에 깔린다.
 */
export const LayerRoot = forwardRef<HTMLDivElement, LayerRootProps>(function LayerRoot({ modal, children, className, ...props }, ref) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const setRoot = useCallback((el: HTMLDivElement | null): void => {
    rootRef.current = el;
    if (typeof ref === 'function') ref(el);
    else if (ref) ref.current = el;
  }, [ref]);
  useModalFocus(rootRef, { enabled: modal !== undefined, initialFocus: modal?.initialFocus, quiet: modal?.quiet });

  const dialog = modal && {
    role: modal.role ?? 'dialog',
    'aria-modal': true,
    'aria-label': modal.label,
    'aria-labelledby': modal.labelledBy,
    'aria-describedby': modal.describedBy,
    'data-shortcut-scope': 'dialog',
    tabIndex: -1,
  };
  const edge = modal ? <div tabIndex={0} {...{ [MODAL_EDGE_ATTR]: '' }} className="sr-only" /> : null;
  const node = (
    <div ref={setRoot} className={modal ? `${className ?? ''} outline-none` : className} {...dialog} {...props}>
      {edge}
      {children}
      {edge}
    </div>
  );
  // 실제 DOM 이 없는 곳(시험의 가짜 document)에서는 제자리에 그린다 — 포털은 진짜 Element 만 받는다.
  const body = typeof document !== 'undefined' && typeof Element !== 'undefined' && document.body instanceof Element ? document.body : null;
  return body ? createPortal(node, body) : node;
});
