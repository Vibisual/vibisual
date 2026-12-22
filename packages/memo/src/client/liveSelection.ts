import { blockAt, sourceOffset, splitBlocks, type LiveBlock } from './liveBlocks.js';
import { pointFromXY } from './richDom.js';
import { escapesOnly, readBlock, remapOffset, type RichPoint } from './richText.js';
import type { TintPaint } from '../tints.js';

/** 열린 서식 칸의 뿌리와 그 원문이 본문에서 시작하는 자리. 칸 안에 걸친 선택 끝점을 원문 자리로 옮길 때 준다. */
export interface OpenBlock { root: HTMLElement; start: number; source: string }

/** Hidden link destinations and formatting markers have no visible character positions. */
export function liveSourceOffset(holder: HTMLElement, source: string, node: Node, offset: number, shown: string): number {
  if (holder.nodeName) {
    const read = readBlock(holder, source);
    const at = read.offsetOf({ node, offset });
    if (at !== null && (read.value === source || holder.querySelector('[data-href]'))) return remapOffset(read.value, source, at);
  }
  return sourceOffset(source, shown);
}

const ZWSP = '​';
function liveOffset(root: HTMLElement, body: string, blocks: readonly LiveBlock[], open: OpenBlock | null, node: Node, at: number, ending: boolean): number | null {
  // 본문 전체 선택은 끝점이 뿌리 자체에 걸린다.
  if (node === root) return at <= 0 ? 0 : at >= root.childNodes.length ? body.length : null;
  const doc = root.ownerDocument;
  const shownIn = (holder: HTMLElement): string => { const before = doc.createRange(); before.setStart(holder, 0); before.setEnd(node, at); return before.toString(); };
  if (open?.root.contains(node)) {
    const shown = shownIn(open.root);
    if (ending && shown.replaceAll(ZWSP, '') === (open.root.textContent ?? '').replaceAll(ZWSP, '')) return open.start + open.source.length;
    return open.start + Math.min(liveSourceOffset(open.root, open.source, node, at, shown), open.source.length);
  }
  const element = node.nodeType === 1 ? node as Element : node.parentElement;
  const holder = element?.closest<HTMLElement>('[data-block]');
  if (!holder) {
    // 열린 칸을 감싼 틀에 걸린 끝점은 그 칸의 앞·뒤 경계다.
    if (!open || !element || !open.root.closest('[data-memo-active-block]')?.contains(element)) return null;
    const around = doc.createRange(); around.selectNode(open.root);
    return around.comparePoint(node, at) < 0 ? open.start : open.start + open.source.length;
  }
  const id = holder.dataset['block'] ?? '';
  const start = id.startsWith('a') ? body.length - Number(id.slice(1)) : Number(id.slice(1));
  const block = blockAt(blocks, start);
  if (!block) return null;
  const shown = shownIn(holder);
  // 블록 전체를 지울 때 닫는 서식 기호만 남아 구분선 등으로 바뀌지 않게 한다.
  if (ending && shown === holder.textContent) return block.end;
  return start + liveSourceOffset(holder, body.slice(start, block.end), node, at, shown);
}

/** 서식 화면에서 고른 글자를 원문 범위로 옮긴다. 다른 입력 칸·창의 선택은 건드리지 않는다. open 을 주면 열린 서식 칸에 걸친 끝점도 옮긴다. */
export function liveSelection(root: HTMLElement, body: string, open: OpenBlock | null = null): { start: number; end: number } | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const picked = selection.getRangeAt(0);
  if (!root.contains(picked.startContainer) || !root.contains(picked.endContainer)) return null;
  const blocks = splitBlocks(body);
  const start = liveOffset(root, body, blocks, open, picked.startContainer, picked.startOffset, false);
  const end = liveOffset(root, body, blocks, open, picked.endContainer, picked.endOffset, true);
  return start !== null && end !== null && end > start ? { start, end } : null;
}

/**
 * 서식 화면에서 고른 글자에 색을 칠한다(M12 (F)) — 닿은 블록마다 그 블록 DOM 을 칠해 다시 적는다.
 * 같은 원문으로 되적히지 않는 블록(렌더러가 바꾸는 글이 든 블록)은 건드리지 않는다 — 칠하다 원문 일부를 잃는다.
 * 이스케이프만 더해 되적히는 블록은 같은 글자라 칠한다(F-4). 링크가 든 블록은 주소 안 이스케이프가 자동 링크를 끊어 엄격히 본다.
 */
export function paintLive(root: HTMLElement, body: string, tint: TintPaint): { value: string; start: number; end: number } | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const picked = selection.getRangeAt(0);
  if (!root.contains(picked.startContainer) || !root.contains(picked.endContainer)) return null;
  const blocks = splitBlocks(body);
  const holders = Array.from(root.querySelectorAll<HTMLElement>('[data-block]')).filter(holder => picked.intersectsNode(holder));
  let out = ''; let last = 0; let start: number | null = null; let end: number | null = null;
  for (const holder of holders) {
    const id = holder.dataset['block'] ?? '';
    const at = id.startsWith('a') ? body.length - Number(id.slice(1)) : Number(id.slice(1));
    const block = blockAt(blocks, at);
    if (!block || block.start !== at || block.start < last) continue;
    const source = body.slice(block.start, block.end);
    const written = readBlock(holder, source).value;
    if (written !== source && (holder.querySelector('[data-href]') || !escapesOnly(written, source))) continue;
    const from = holder.contains(picked.startContainer) ? { node: picked.startContainer, offset: picked.startOffset } : { node: holder, offset: 0 };
    const to = holder.contains(picked.endContainer) ? { node: picked.endContainer, offset: picked.endOffset } : { node: holder, offset: holder.childNodes.length };
    const painted = readBlock(holder, source, [], { from, to, tint });
    out += body.slice(last, block.start);
    const base = out.length;
    out += painted.value; last = block.end;
    start ??= base + (painted.offsetOf(from) ?? 0);
    end = base + (painted.offsetOf(to) ?? painted.value.length);
  }
  if (start === null || end === null) return null;
  out += body.slice(last);
  return out === body ? null : { value: out, start, end: Math.max(start, end) };
}

/** 선택을 뒤에서 앞으로 끌었는지 — 닻이 범위의 끝에 있다. */
export function selectionBackward(root: HTMLElement): boolean {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return false;
  const picked = selection.getRangeAt(0);
  return selection.anchorNode === picked.endContainer && selection.anchorOffset === picked.endOffset
    && !(selection.anchorNode === picked.startContainer && selection.anchorOffset === picked.startOffset);
}

/** 선택이 시작된 자리(닻)의 원문 자리. 닻이 서식 화면 밖이면 null. */
export function liveAnchor(root: HTMLElement, body: string): number | null {
  const selection = root.ownerDocument.getSelection();
  const node = selection?.anchorNode;
  if (!selection || !node || !root.contains(node)) return null;
  return liveOffset(root, body, splitBlocks(body), null, node, selection.anchorOffset, false);
}

/** 원문 자리를 서식 화면의 글자 자리로 옮긴다. 열린 칸이 없어 블록 id 가 전부 시작 자리일 때만 쓴다. */
function livePoint(root: HTMLElement, body: string, blocks: readonly LiveBlock[], at: number, ending: boolean): RichPoint | null {
  const block = blockAt(blocks, at);
  const holder = block ? root.querySelector<HTMLElement>(`[data-block="b${block.start}"]`) : null;
  if (!block || !holder) return null;
  const source = body.slice(block.start, block.end); const rel = at - block.start;
  if (holder.nodeName) {
    // 같은 원문으로 되적히는 블록은 글자마다 원문 자리를 안다 — 서식 기호가 섞여도 한 글자도 밀리지 않는다.
    const read = readBlock(holder, source);
    const exact = read.value === source ? read.locate(rel) : null;
    if (exact) return exact;
  }
  const shown = holder.textContent ?? '';
  // sourceOffset 의 역: 보인 글자 몇 개까지가 그 원문 자리 앞(끝점은 이하)인지 센다.
  let count = ending ? shown.length : 0;
  if (ending) while (count > 0 && sourceOffset(source, shown.slice(0, count)) > rel) count--;
  else while (count < shown.length && sourceOffset(source, shown.slice(0, count + 1)) <= rel) count++;
  const walker = root.ownerDocument.createTreeWalker(holder, 4 /* NodeFilter.SHOW_TEXT */);
  let last: Node | null = null;
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    const size = node.textContent?.length ?? 0;
    if (count <= size) return { node, offset: count };
    count -= size; last = node;
  }
  return last ? { node: last, offset: last.textContent?.length ?? 0 } : { node: holder, offset: 0 };
}

/** 원문 범위를 서식 화면의 선택으로 되세운다(도구 줄 단추를 이어 누르게). backward 면 닻을 끝에 둔다. */
export function selectLive(root: HTMLElement, body: string, start: number, end: number, backward = false): void {
  const doc = root.ownerDocument; const selection = doc.getSelection();
  if (!selection) return;
  const blocks = splitBlocks(body);
  const from = livePoint(root, body, blocks, start, false); const to = livePoint(root, body, blocks, end, true);
  if (!from || !to) return;
  if (backward && typeof selection.setBaseAndExtent === 'function') { selection.setBaseAndExtent(to.node, to.offset, from.node, from.offset); return; }
  const range = doc.createRange();
  range.setStart(from.node, from.offset); range.setEnd(to.node, to.offset);
  selection.removeAllRanges(); selection.addRange(range);
}

/** 원문 자리에 닻을 세우고 화면 좌표까지 선택을 잇는다 — 끄는 도중 칸이 닫혀도 브라우저가 이 닻에서 이어 고른다. */
export function anchorLive(root: HTMLElement, body: string, at: number, x: number, y: number): void {
  const doc = root.ownerDocument; const selection = doc.getSelection();
  const from = livePoint(root, body, splitBlocks(body), at, false);
  if (!selection || !from) return;
  selection.collapse(from.node, from.offset);
  const to = pointFromXY(doc, x, y);
  if (to && root.contains(to.node) && typeof selection.extend === 'function') selection.extend(to.node, to.offset);
}
