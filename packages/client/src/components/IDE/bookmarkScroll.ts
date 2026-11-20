/**
 * 북마크 "이동"(§5.5 #17-7) — ① 출처 항목 id 로 `scrollToIndex`(가상 리스트는 화면 밖이 DOM 에 없다) ② 컨테이너 한정 수동 스크롤
 * (`scrollIntoView` 는 바깥 조상까지 움직인다) ③ 공백 정규화 + 노드 경계를 넘는 매칭.
 */

interface TextIndex {
  /** 공백 정규화(연속 공백 1칸)된 컨테이너 전체 텍스트. */
  normalized: string;
  /** 정규화 인덱스 → 그 글자가 사는 원본 텍스트 노드. */
  charNode: Text[];
  /** 정규화 인덱스 → 그 노드 안에서의 offset. */
  charOffset: number[];
}

/** 정규화 문자열 ↔ (노드, offset) 대응표 — 마크다운이 쪼갠 노드 경계를 넘어 매칭하는 토대(두 찾기 함수 공용). */
function buildTextIndex(container: HTMLElement): TextIndex {
  const walker = document.createTreeWalker(container, NodeFilter.SHOW_TEXT);
  let normalized = '';
  const charNode: Text[] = [];
  const charOffset: number[] = [];
  let prevWasSpace = true; // 선행 공백 collapse
  let node: Node | null;
  while ((node = walker.nextNode())) {
    const text = node as Text;
    const orig = text.textContent ?? '';
    for (let k = 0; k < orig.length; k++) {
      const ch = orig[k]!;
      if (/\s/.test(ch)) {
        if (prevWasSpace) continue;
        normalized += ' ';
        charNode.push(text);
        charOffset.push(k);
        prevWasSpace = true;
      } else {
        normalized += ch;
        charNode.push(text);
        charOffset.push(k);
        prevWasSpace = false;
      }
    }
  }
  return { normalized, charNode, charOffset };
}

/** 정규화 인덱스 구간 [start, start+len) 을 DOM Range 로. 경계가 깨졌으면 null. */
function rangeFromIndex(index: TextIndex, start: number, len: number): Range | null {
  if (len <= 0) return null;
  const startNode = index.charNode[start];
  const startOff = index.charOffset[start];
  const endI = Math.min(start + len, index.normalized.length) - 1;
  const endNode = index.charNode[endI];
  const endOff = (index.charOffset[endI] ?? 0) + 1;
  if (!startNode || !endNode || startOff === undefined) return null;
  try {
    const range = document.createRange();
    range.setStart(startNode, startOff);
    range.setEnd(endNode, Math.min(endOff, (endNode.textContent ?? '').length));
    return range;
  } catch {
    return null;
  }
}

export function findTextRangeInContainer(container: HTMLElement, raw: string): Range | null {
  const target = raw.replace(/\s+/g, ' ').trim();
  if (!target) return null;
  const needle = target.slice(0, 60); // 앞 60자 정규화 문자열로 매칭(충분히 유일)

  const index = buildTextIndex(container);
  const idx = index.normalized.indexOf(needle);
  if (idx < 0) return null;
  return rangeFromIndex(index, idx, needle.length);
}

/** 검색어의 모든 출현(문서 순서). `findTextRangeInContainer`(대소문자 그대로·앞 60자·첫 하나)와 다르다 — 판정(`findTextMatches`)이 대소문자를 무시하므로 칠하기도 무시해야 표시가 맞는다. */
export function findAllTextRanges(container: HTMLElement, raw: string): Range[] {
  const target = raw.replace(/\s+/g, ' ').trim();
  if (!target) return [];
  const index = buildTextIndex(container);
  const hay = index.normalized.toLowerCase();
  const needle = target.toLowerCase();
  const ranges: Range[] = [];
  let from = 0;
  // 한 항목에 같은 낱말이 수백 번 나오는 로그성 본문에서 Range 를 무한정 만들지 않도록 상한을 둔다.
  while (ranges.length < 500) {
    const at = hay.indexOf(needle, from);
    if (at < 0) break;
    const range = rangeFromIndex(index, at, needle.length);
    if (range) ranges.push(range);
    from = at + needle.length;
  }
  return ranges;
}

/** 주어진 rect(뷰포트 좌표)을 컨테이너 뷰포트 중앙으로 — **그 컨테이너만** 스크롤(바깥 조상 무손상). */
function scrollRectIntoCenter(container: HTMLElement, rect: DOMRect): void {
  if (rect.height === 0 && rect.width === 0) return;
  const cRect = container.getBoundingClientRect();
  const delta = (rect.top - cRect.top) - container.clientHeight / 2 + rect.height / 2;
  container.scrollTo({ top: container.scrollTop + delta, behavior: 'smooth' });
}

/** 엘리먼트를 컨테이너 중앙으로 스크롤. */
export function scrollElementIntoCenter(container: HTMLElement, el: HTMLElement): void {
  scrollRectIntoCenter(container, el.getBoundingClientRect());
}

/** 이동 도착 줄 — 판 높이의 이 비율 지점에 그 글의 첫 줄을 세운다(§5.5 #17-36 ⑫ ⓙ). */
export const JUMP_READING_LINE_RATIO = 0.2;
/** 이 안쪽 오차는 맞은 것으로 본다(px) — 소수 좌표로 매번 한 픽셀씩 흔들지 않는다. */
const JUMP_SETTLE_TOLERANCE_PX = 2;
/** 다시 맞추는 시각(ms) — 가상 리스트가 추정 높이를 실측으로 바꾸며 자리가 밀린다. */
const JUMP_SETTLE_DELAYS_MS = [140, 420] as const;

/** 도착 줄에 세우려면 더 내려야 할 거리(px) — 음수면 올린다. */
export function readingLineDelta(rectTop: number, containerTop: number, containerHeight: number): number {
  return rectTop - containerTop - containerHeight * JUMP_READING_LINE_RATIO;
}

/**
 * `locate` 가 돌려준 자리의 윗변을 도착 줄에 세운다 — 그 컨테이너만, 즉시(부드러운 스크롤은 가상 리스트의 재측정과 다퉈 엉뚱한 데서 멈춘다).
 * 잠시 뒤 두 번 더 맞추되, 그사이 사용자가 직접 움직이면 그만둔다(손을 거슬러 되끌지 않는다).
 */
export function scrollToReadingLine(container: HTMLElement, locate: () => DOMRect | null): void {
  const place = (): void => {
    const rect = locate();
    if (!rect || (rect.height === 0 && rect.width === 0)) return;
    const delta = readingLineDelta(rect.top, container.getBoundingClientRect().top, container.clientHeight);
    if (Math.abs(delta) > JUMP_SETTLE_TOLERANCE_PX) container.scrollTo({ top: container.scrollTop + delta, behavior: 'auto' });
  };
  place();
  const timers = JUMP_SETTLE_DELAYS_MS.map((ms) => window.setTimeout(place, ms));
  const stop = (): void => {
    for (const timer of timers) window.clearTimeout(timer);
    for (const type of USER_SCROLL_EVENTS) container.removeEventListener(type, stop);
  };
  for (const type of USER_SCROLL_EVENTS) container.addEventListener(type, stop, { passive: true });
  window.setTimeout(stop, Math.max(...JUMP_SETTLE_DELAYS_MS) + 20);
}

const USER_SCROLL_EVENTS = ['wheel', 'pointerdown', 'touchstart', 'keydown'] as const;

/**
 * 북마크·메모 링크 도착 — 항목이 아니라 **그 글의 첫 줄**을 도착 줄에 세우고 고른다(긴 항목을 중앙에 맞추면 글이 화면 밖에 남는다).
 * 글을 못 찾으면 항목 머리를 세운다. `el` 이 없으면 컨테이너 전체에서 글을 찾고, 그것도 없으면 false.
 */
export function arriveAtStreamText(container: HTMLElement, el: HTMLElement | null, text: string): boolean {
  const range = findTextRangeInContainer(el ?? container, text);
  if (!el && !range) return false;
  scrollToReadingLine(container, () => {
    const rect = range && typeof range.getBoundingClientRect === 'function' ? range.getBoundingClientRect() : null;
    // 재측정으로 그 글의 노드가 갈렸으면 사각형이 비어 온다 — 항목 머리로 물러선다.
    if (rect && (rect.height > 0 || rect.width > 0)) return rect;
    return el?.isConnected ? el.getBoundingClientRect() : null;
  });
  if (el) flashElement(el);
  if (range) markRange(range);
  return true;
}

/** 하이라이트 이름 두 벌(index.css `::highlight()` 와 짝): `-find` 지금 자리(선택 색) · `-find-all` 나머지 출현(옅게) — 하나면 어디로 갔는지 안 보인다. */
const FIND_HIGHLIGHT_NAME = 'vibisual-find';
const FIND_ALL_HIGHLIGHT_NAME = 'vibisual-find-all';

/** CSS Custom Highlight 레지스트리 — 미지원 환경(jsdom 등)이면 null. */
function highlightRegistry(): HighlightRegistry | null {
  if (typeof CSS === 'undefined' || typeof Highlight === 'undefined') return null;
  return CSS.highlights ?? null;
}

/** 검색 하이라이트 지우기 — 검색을 닫거나 매칭이 하나도 없을 때(두 벌 다). */
export function clearFindHighlight(): void {
  const reg = highlightRegistry();
  reg?.delete(FIND_HIGHLIGHT_NAME);
  reg?.delete(FIND_ALL_HIGHLIGHT_NAME);
}

/**
 * 검색 도착 — 검색어 Range 를 중앙에 두고 칠한다(항목 중앙 정렬은 긴 카드에서 검색어가 화면 밖에 남는다).
 * @param container 스크롤 컨테이너(가상 리스트의 scroller)
 * @param scope 검색어를 찾을 범위 — 보통 매칭된 항목. 없으면 컨테이너 전체.
 * @returns 칠할 자리를 찾았으면 true. false 면 호출부가 항목 중앙 정렬로 폴백한다.
 */
export function highlightSearchMatches(container: HTMLElement, scope: HTMLElement, query: string): boolean {
  const reg = highlightRegistry();
  const ranges = findAllTextRanges(scope, query);
  const active = ranges[0];
  if (!active) return false;
  // 스크롤이 먼저다 — 칠하기가 실패해도(미지원 환경) 자리 이동은 되게.
  scrollRectIntoCenter(container, active.getBoundingClientRect());
  if (!reg) return true;
  reg.set(FIND_HIGHLIGHT_NAME, new Highlight(active));
  const rest = ranges.slice(1);
  if (rest.length > 0) reg.set(FIND_ALL_HIGHLIGHT_NAME, new Highlight(...rest));
  else reg.delete(FIND_ALL_HIGHLIGHT_NAME);
  return true;
}

/**
 * `preserveFocus`(검색): selection 대신 CSS Custom Highlight 로 칠한다 — selection 을 옮기면 검색 입력창 caret 이 지워져 이어 타이핑을 못 한다.
 * 미지원이면 안 칠한다(selection 폴백 ❌). 북마크 "이동"은 selection(바로 복사하게).
 */
export function markRange(range: Range, preserveFocus = false): void {
  if (preserveFocus) {
    const reg = highlightRegistry();
    if (!reg) return;
    reg.set(FIND_HIGHLIGHT_NAME, new Highlight(range));
    reg.delete(FIND_ALL_HIGHLIGHT_NAME); // 앞 매칭의 옅은 칠이 남아 떠다니지 않게.
    return;
  }
  const sel = window.getSelection();
  if (sel) {
    sel.removeAllRanges();
    sel.addRange(range);
  }
}

/** Range 를 컨테이너 중앙으로 스크롤 + 텍스트 표시(선택 또는 검색 하이라이트 — `markRange` 참고). */
export function scrollRangeIntoCenter(container: HTMLElement, range: Range, preserveFocus = false): void {
  scrollRectIntoCenter(container, range.getBoundingClientRect());
  markRange(range, preserveFocus);
}

/** 엘리먼트에 잠깐 파란 외곽선(outline — layout 영향 ❌)을 줘 "여기로 왔다" 표식. */
export function flashElement(el: HTMLElement): void {
  const prevOutline = el.style.outline;
  const prevOffset = el.style.outlineOffset;
  const prevTransition = el.style.transition;
  const prevRadius = el.style.borderRadius;
  el.style.transition = 'outline-color 0.4s ease';
  el.style.outline = '2px solid rgba(96,165,250,0.9)';
  el.style.outlineOffset = '2px';
  el.style.borderRadius = el.style.borderRadius || '6px';
  window.setTimeout(() => {
    el.style.outline = 'rgba(96,165,250,0) solid 2px';
    window.setTimeout(() => {
      el.style.outline = prevOutline;
      el.style.outlineOffset = prevOffset;
      el.style.transition = prevTransition;
      el.style.borderRadius = prevRadius;
    }, 420);
  }, 1400);
}

/** anchorId 로 컨테이너에서 출처 항목 엘리먼트 찾기. */
export function findItemElement(container: HTMLElement, anchorId: string): HTMLElement | null {
  try {
    return container.querySelector<HTMLElement>(`[data-stream-item-id="${CSS.escape(anchorId)}"]`);
  } catch {
    return null;
  }
}

/** 선택 시작 노드에서 가장 가까운 `[data-stream-item-id]`(북마크 출처 항목). */
export function resolveAnchorIdFromSelection(): string | undefined {
  const sel = typeof window !== 'undefined' ? window.getSelection() : null;
  const anchor = sel?.anchorNode ?? null;
  let el: HTMLElement | null = anchor
    ? (anchor.nodeType === Node.ELEMENT_NODE ? (anchor as HTMLElement) : anchor.parentElement)
    : null;
  while (el) {
    const id = el.getAttribute('data-stream-item-id');
    if (id) return id;
    el = el.parentElement;
  }
  return undefined;
}
