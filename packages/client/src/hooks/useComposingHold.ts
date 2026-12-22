import { useEffect, useReducer, useRef } from 'react';
import { isInputComposing } from '../utils/inputComposition.js';

/**
 * §6 조합 입력 보호 — 통제 입력칸의 값이 조합 중에 바깥에서 바뀌어도 그 프레임에는 DOM 에 쓰지 않는다.
 * Chromium TSF 는 조합 중 바뀐 글을 캐시에 들이지 않아, 다음 글자 삽입이 범위를 넘겨 메인 프로세스가
 * 통째로 죽는다(tsf_text_store.cc InsertTextAtSelection — JS 로 잡을 수 없다).
 */
export interface ComposingHold<K> {
  /** 조합이 끝날 때까지 쓰는 칸(초안 키). */
  owner: K;
  /** 같은 칸에 바깥 변경이 들어온 순간의 입력칸 값. null = 칸만 붙들었다(초안 키 전환). */
  base: string | null;
  external: string;
  /** 붙든 동안 이 훅이 스토어에 쓴 값 — 바깥 변경과 가른다. */
  written: string | null;
}

interface RenderInput<K> {
  composing: boolean;
  dom: string;
  value: string;
  owner: K;
  lastOwner: K;
  /** false = 칸이 바뀌면 입력칸이 다시 마운트된다(key) — 옛 칸을 붙들 이유가 없다. */
  holdOwner: boolean;
}

export function holdRender<K>(hold: ComposingHold<K> | null, input: RenderInput<K>): {
  hold: ComposingHold<K> | null; value: string; owner: K;
} {
  const { composing, dom, value, owner, lastOwner, holdOwner } = input;
  if (!composing) return { hold: null, value, owner };
  const heldOwner = hold ? hold.owner : lastOwner;
  if (owner !== heldOwner && !holdOwner) return { hold: null, value, owner };
  let next = hold;
  if (!next) {
    if (owner !== heldOwner) next = { owner: heldOwner, base: null, external: '', written: null };
    else if (value !== dom) next = { owner, base: dom, external: value, written: null };
    else return { hold: null, value, owner };
  } else if (owner === next.owner && value !== dom && value !== next.written && value !== next.external) {
    next = { owner: next.owner, base: dom, external: value, written: null };
  }
  return { hold: next, value: dom, owner: next.owner };
}

const isHigh = (code: number): boolean => code >= 0xd800 && code <= 0xdbff;
const isLow = (code: number): boolean => code >= 0xdc00 && code <= 0xdfff;

/**
 * 입력칸에서 친 글(base → local)을 바깥 변경(base → external) 위에 다시 얹는다.
 * 앞에 붙이기(실패 복원·스킬 삽입)·뒤에 붙이기(경로 삽입)·비우기(보낸 뒤)는 둘 다 산다. 같은 자리를 둘이 고쳤으면 바깥 값.
 */
export function rebaseLocalEdit(base: string, external: string, local: string): string {
  if (local === base) return external;
  if (external === base) return local;
  let start = 0;
  while (start < base.length && start < local.length && base[start] === local[start]) start += 1;
  if (start > 0 && isHigh(base.charCodeAt(start - 1))) start -= 1;
  let tail = 0;
  while (tail < base.length - start && tail < local.length - start
    && base[base.length - 1 - tail] === local[local.length - 1 - tail]) tail += 1;
  if (tail > 0 && isLow(base.charCodeAt(base.length - tail))) tail -= 1;
  const inserted = local.slice(start, local.length - tail);
  const touched = base.slice(start);
  if (external.endsWith(touched)) {
    return external.slice(0, external.length - touched.length) + inserted + base.slice(base.length - tail);
  }
  const kept = base.slice(0, base.length - tail);
  if (external.startsWith(kept)) return base.slice(0, start) + inserted + external.slice(kept.length);
  return external;
}

type TextField = HTMLTextAreaElement | HTMLInputElement;

/**
 * 통제 입력칸에 그릴 값과 쓸 칸. `adopt` 로 onChange 값을 스토어에 쓸 값으로 바꾼다.
 * 조합이 끝나면(정착 프레임 뒤) 한 번 다시 그려 붙든 값을 놓는다.
 */
export function useComposingHold<K>(
  ref: { readonly current: TextField | null },
  owner: K,
  value: string,
  holdOwner = true,
): { value: string; owner: K; adopt: (next: string) => string } {
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  const holdRef = useRef<ComposingHold<K> | null>(null);
  const lastOwnerRef = useRef(owner);
  const el = ref.current;
  const composing = !!el && el.isConnected && isInputComposing(el);
  const out = holdRender(holdRef.current, {
    composing, dom: el?.value ?? value, value, owner, lastOwner: lastOwnerRef.current, holdOwner,
  });
  holdRef.current = out.hold;
  lastOwnerRef.current = out.owner;

  useEffect(() => {
    const node = ref.current;
    const view = node?.ownerDocument?.defaultView;
    if (!node || !view || typeof node.addEventListener !== 'function') return;
    let frame = 0;
    // 가드의 정착 프레임(window 캡처에서 먼저 예약)보다 뒤에 돈다 — 그때는 조합이 아니다.
    const release = (): void => {
      if (!holdRef.current) return;
      view.cancelAnimationFrame(frame);
      frame = view.requestAnimationFrame(() => { if (holdRef.current) rerender(); });
    };
    node.addEventListener('compositionend', release);
    node.addEventListener('blur', release);
    return () => {
      node.removeEventListener('compositionend', release);
      node.removeEventListener('blur', release);
      view.cancelAnimationFrame(frame);
    };
  });

  const adopt = (next: string): string => {
    const hold = holdRef.current;
    if (!hold || hold.base === null) return next;
    const merged = rebaseLocalEdit(hold.base, hold.external, next);
    hold.written = merged;
    return merged;
  };
  return { value: out.value, owner: out.owner, adopt };
}
