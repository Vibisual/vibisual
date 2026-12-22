/**
 * scrollCompensationGuard — virtuoso 의 "위쪽 보정" scrollBy 를 실제 DOM 이동량으로 바로잡는다(§5.5 #17-55).
 * 라이브러리는 위로 스크롤하는 동안 목록 총 높이가 변하면 전부 보던 자리 위가 자란 것으로 보고 그만큼 scrollBy 한다.
 * 보던 자리 아래(스트리밍 중인 꼬리)가 자라도 화면이 그만큼 되밀리고, 그 scrollBy 가 휠 관성까지 끊는다.
 */
import { lastPassedIndex } from './streamViewedCommand.js';

/** 이 시간 넘게 보정되지 않은 밀림은 라이브러리가 보정하지 않기로 한 것이다(방향이 위가 아니었다) — 다음 보정에 얹지 않는다. */
export const PENDING_SHIFT_EXPIRE_MS = 120;
/** 이보다 작은 보정은 보내지 않는다 — 보이지 않는 양인데 scrollBy 자체가 휠 관성을 끊는다. */
export const MIN_COMPENSATION_PX = 0.5;

/**
 * 라이브러리가 청한 보정량(`requested`)을 기준 항목이 실제로 밀린 양(`anchorShift`)으로 줄인다.
 * 방향이 같은 몫만, 청한 양을 넘지 않게 — 그래서 어떤 경우에도 라이브러리 원래 동작보다 더 멀리 가지 않는다.
 * 기준 항목을 모르면(`null`) 청한 그대로.
 */
export function guardedCompensation(requested: number, anchorShift: number | null): number {
  if (anchorShift === null) return requested;
  const kept = requested > 0
    ? Math.min(Math.max(anchorShift, 0), requested)
    : Math.max(Math.min(anchorShift, 0), requested);
  return Math.abs(kept) < MIN_COMPENSATION_PX ? 0 : kept;
}

/** 보정되지 않은 채 남은 밀림을 계속 들고 갈지. 한동안 살피지 않았거나(`sinceLastCheck`) 오래 남았으면(`pendingFor`) 버린다. */
export function shouldDropPendingShift(pending: number, sinceLastCheck: number, pendingFor: number): boolean {
  if (Math.abs(pending) < MIN_COMPENSATION_PX) return false;
  return sinceLastCheck > PENDING_SHIFT_EXPIRE_MS || pendingFor > PENDING_SHIFT_EXPIRE_MS;
}

/** virtuoso 가 항목을 직접 자식으로 두는 목록 요소 — 못 찾으면 가드는 아무것도 바꾸지 않는다. */
const ITEM_LIST_SELECTOR = '[data-testid="virtuoso-item-list"]';

/** 한 스크롤러에 가드는 하나 — 겹쳐 감싸면 안쪽 가드가 이미 줄인 양을 제 기준으로 또 줄인다. */
const installed = new WeakMap<HTMLElement, { holders: number; remove: () => void }>();

/**
 * 스크롤러에 가드를 건다. 반환값은 해제 함수(같은 스크롤러에 여러 번 걸어도 가드는 하나, 마지막 해제에서 걷힌다).
 * 기준 = 화면 윗변에 걸린 항목의 문서 좌표(스크롤로는 변하지 않고, 그 위가 자라거나 줄 때만 변한다).
 */
export function installScrollCompensationGuard(scroller: HTMLElement): () => void {
  let entry = installed.get(scroller);
  if (entry) entry.holders += 1;
  else {
    entry = { holders: 1, remove: attachGuard(scroller) };
    installed.set(scroller, entry);
  }
  const held = entry;
  let released = false;
  return () => {
    if (released) return;
    released = true;
    held.holders -= 1;
    if (held.holders > 0) return;
    held.remove();
    if (installed.get(scroller) === held) installed.delete(scroller);
  };
}

function attachGuard(scroller: HTMLElement): () => void {
  const nativeScrollBy = scroller.scrollBy as (...args: unknown[]) => void;
  let listEl: Element | null = null;
  let anchor: Element | null = null;
  let anchorDoc = 0;
  let lastCheckAt = -Infinity;
  let pendingSince: number | null = null;

  const docTop = (el: Element): number => el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;

  /** 화면 윗변을 지난 마지막 항목(없으면 그려진 첫 항목). */
  const pickAnchor = (): Element | null => {
    if (!listEl || !listEl.isConnected) listEl = scroller.querySelector(ITEM_LIST_SELECTOR);
    const rows = listEl?.children;
    if (!rows || rows.length === 0) return null;
    const top = scroller.getBoundingClientRect().top;
    const idx = lastPassedIndex(rows.length, (i) => rows[i]!.getBoundingClientRect().top - top, 0);
    return rows[idx >= 0 ? idx : 0] ?? null;
  };

  /** 아직 보정되지 않은 밀림(기준 항목이 사라졌으면 `null`). */
  const pendingShift = (): number | null => (anchor && anchor.isConnected ? docTop(anchor) - anchorDoc : null);

  const onScroll = (): void => {
    const now = performance.now();
    let pending = pendingShift() ?? 0;
    if (Math.abs(pending) < MIN_COMPENSATION_PX) {
      pending = 0;
      pendingSince = null;
    } else {
      if (pendingSince === null) pendingSince = now;
      if (shouldDropPendingShift(pending, now - lastCheckAt, now - pendingSince)) {
        pending = 0;
        pendingSince = null;
      }
    }
    lastCheckAt = now;
    // 기준 항목을 지금 윗변의 것으로 바꾸되, 남은 밀림은 그대로 들고 간다(기준선은 마지막으로 보정된 순간에 묶여 있다).
    anchor = pickAnchor();
    anchorDoc = anchor ? docTop(anchor) - pending : 0;
  };

  // 라이브러리의 위쪽 보정은 `{ behavior: 'auto', top }` 꼴로만 온다(앞 절단·앞붙임 shift 와 앱의 호출에는 behavior 가 없다).
  const guardedScrollBy = (...args: unknown[]): void => {
    const opts = args[0];
    if (args.length !== 1 || typeof opts !== 'object' || opts === null) {
      nativeScrollBy.apply(scroller, args);
      return;
    }
    const { behavior, top, left } = opts as ScrollToOptions;
    if (behavior !== 'auto' || typeof top !== 'number' || left !== undefined) {
      nativeScrollBy.call(scroller, opts);
      return;
    }
    const shift = pendingShift();
    const amount = guardedCompensation(top, shift);
    if (shift !== null && anchor) anchorDoc = docTop(anchor);
    pendingSince = null;
    if (amount !== 0) nativeScrollBy.call(scroller, { behavior, top: amount });
  };

  scroller.scrollBy = guardedScrollBy as typeof scroller.scrollBy;
  // capture — virtuoso 가 제 scroll 핸들러에서 새 항목을 그리기 전에 기준을 잡는다(설치 순서와 무관, §5.5 #17-55 ⑥).
  // 뒤에서 잡으면 그 렌더의 밀림이 기준에 묻히고, 칸 간격이 120ms 를 넘는 휠(원격 데스크톱)에선 정당한 보정까지 막는다.
  scroller.addEventListener('scroll', onScroll, { passive: true, capture: true });
  return () => {
    scroller.removeEventListener('scroll', onScroll, { capture: true });
    if (scroller.scrollBy === guardedScrollBy) delete (scroller as { scrollBy?: unknown }).scrollBy;
    anchor = null;
    listEl = null;
  };
}
