import type { TintStyle } from './sessionTint.js';

/**
 * §5.5 #17-54 — 대화 글자 칠을 CSS Custom Highlight 로 올린다(DOM 을 감싸지 않는다 — React 가 그린 노드를 쪼개면 다음 갱신이 깨진다).
 * 레지스트리는 문서에 하나라 창·칸(#17-34)마다 자기 범위만 맡기고 이름별 합집합으로 다시 세운다. 이름은 index.css `::highlight()` 와 짝이다.
 */

const PREFIX = 'vbs-tint';

/** 한 칸이 들어갈 하이라이트 이름들. 밑줄·취소선은 같은 `text-decoration` 이라 둘 다면 합친 이름 하나다(따로면 한쪽이 진다). */
export function tintHighlightNames(style: TintStyle): string[] {
  const out: string[] = [];
  if (style.color) out.push(`${PREFIX}-fg-${style.color}`);
  if (style.bg) out.push(`${PREFIX}-bg-${style.bg}`);
  if (style.underline && style.strike) out.push(`${PREFIX}-underline-strike`);
  else if (style.underline) out.push(`${PREFIX}-underline`);
  else if (style.strike) out.push(`${PREFIX}-strike`);
  return out;
}

function registry(): HighlightRegistry | null {
  if (typeof CSS === 'undefined' || typeof Highlight === 'undefined') return null;
  return CSS.highlights ?? null;
}

const owners = new Map<symbol, ReadonlyMap<string, readonly Range[]>>();
let applied = new Set<string>();

function rebuild(): void {
  const reg = registry();
  if (!reg) return;
  const union = new Map<string, Range[]>();
  for (const byName of owners.values()) {
    for (const [name, ranges] of byName) {
      const list = union.get(name);
      if (list) list.push(...ranges);
      else union.set(name, [...ranges]);
    }
  }
  for (const name of applied) if (!union.has(name)) reg.delete(name);
  for (const [name, ranges] of union) reg.set(name, new Highlight(...ranges));
  applied = new Set(union.keys());
}

/** 이 층의 범위를 통째로 바꾼다. */
export function setTintRanges(owner: symbol, byName: ReadonlyMap<string, readonly Range[]>): void {
  if (byName.size === 0 && !owners.has(owner)) return;
  if (byName.size === 0) owners.delete(owner);
  else owners.set(owner, byName);
  rebuild();
}

export function clearTintRanges(owner: symbol): void {
  if (!owners.delete(owner)) return;
  rebuild();
}

// ── DOM 위치 ─────────────────────────────────────────
// 위치는 항목 안 텍스트 노드를 이은 글 기준이다. 세 함수가 같은 순회(SHOW_TEXT)를 써야 서로의 위치가 맞는다.

function textNodes(root: Node): Text[] {
  const doc = root.ownerDocument ?? document;
  const walker = doc.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const out: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
  return out;
}

/** 항목의 글 — 칠 위치의 기준. */
export function itemText(root: Node): string {
  let s = '';
  for (const t of textNodes(root)) s += t.data;
  return s;
}

/** 경계점(container, offset)이 root 글에서 몇 번째 글자인가. root 밖이면 null. */
export function textOffsetOf(root: Node, container: Node, offset: number): number | null {
  if (container !== root && !root.contains(container)) return null;
  const doc = root.ownerDocument ?? document;
  const r = doc.createRange();
  r.setStart(root, 0);
  r.setEnd(container, offset);
  return r.toString().length;
}

/** root 글의 [start, end) 를 덮는 Range. 글이 모자라면 null. */
export function rangeForText(root: Node, start: number, end: number): Range | null {
  const doc = root.ownerDocument ?? document;
  let at = 0;
  let startNode: Text | null = null;
  let startOff = 0;
  for (const t of textNodes(root)) {
    const len = t.data.length;
    if (!startNode && start < at + len) {
      startNode = t;
      startOff = start - at;
    }
    if (startNode && end <= at + len) {
      const r = doc.createRange();
      r.setStart(startNode, startOff);
      r.setEnd(t, end - at);
      return r;
    }
    at += len;
  }
  return null;
}
