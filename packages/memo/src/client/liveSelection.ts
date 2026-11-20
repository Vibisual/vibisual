import { blockAt, sourceOffset, splitBlocks } from './liveBlocks.js';
import { readBlock, remapOffset } from './richText.js';

/** Hidden link destinations and formatting markers have no visible character positions. */
export function liveSourceOffset(holder: HTMLElement, source: string, node: Node, offset: number, shown: string): number {
  if (holder.nodeName) {
    const read = readBlock(holder, source);
    const at = read.offsetOf({ node, offset });
    if (at !== null && (read.value === source || holder.querySelector('[data-href]'))) return remapOffset(read.value, source, at);
  }
  return sourceOffset(source, shown);
}

/** 서식 화면에서 고른 글자를 원문 범위로 옮긴다. 다른 입력 칸·창의 선택은 건드리지 않는다. */
export function liveSelection(root: HTMLElement, body: string): { start: number; end: number } | null {
  const selection = root.ownerDocument.getSelection();
  if (!selection || selection.isCollapsed || !selection.rangeCount) return null;
  const picked = selection.getRangeAt(0);
  if (!root.contains(picked.startContainer) || !root.contains(picked.endContainer)) return null;
  const blocks = splitBlocks(body);
  const offset = (node: Node, at: number, ending = false): number | null => {
    // 본문 전체 선택은 끝점이 뿌리 자체에 걸린다.
    if (node === root) return at <= 0 ? 0 : at >= root.childNodes.length ? body.length : null;
    const element = node.nodeType === 1 ? node as Element : node.parentElement;
    const holder = element?.closest<HTMLElement>('[data-block]');
    if (!holder) return null;
    const id = holder.dataset['block'] ?? '';
    const start = id.startsWith('a') ? body.length - Number(id.slice(1)) : Number(id.slice(1));
    const block = blockAt(blocks, start);
    if (!block) return null;
    const before = root.ownerDocument.createRange();
    before.setStart(holder, 0); before.setEnd(node, at);
    const shown = before.toString();
    // 블록 전체를 지울 때 닫는 서식 기호만 남아 구분선 등으로 바뀌지 않게 한다.
    if (ending && shown === holder.textContent) return block.end;
    return start + liveSourceOffset(holder, body.slice(start, block.end), node, at, shown);
  };
  const start = offset(picked.startContainer, picked.startOffset);
  const end = offset(picked.endContainer, picked.endOffset, true);
  return start !== null && end !== null && end > start ? { start, end } : null;
}

/** 원문 범위를 서식 화면의 선택으로 되세운다(도구 줄 단추를 이어 누르게). 열린 칸이 없어 블록 id 가 전부 시작 자리일 때만 쓴다. */
export function selectLive(root: HTMLElement, body: string, start: number, end: number): void {
  const doc = root.ownerDocument; const selection = doc.getSelection();
  if (!selection) return;
  const blocks = splitBlocks(body);
  const point = (at: number, ending: boolean): { node: Node; offset: number } | null => {
    const block = blockAt(blocks, at);
    const holder = block ? root.querySelector<HTMLElement>(`[data-block="b${block.start}"]`) : null;
    if (!block || !holder) return null;
    const source = body.slice(block.start, block.end); const shown = holder.textContent ?? ''; const rel = at - block.start;
    // sourceOffset 의 역: 보인 글자 몇 개까지가 그 원문 자리 앞(끝점은 이하)인지 센다.
    let count = ending ? shown.length : 0;
    if (ending) while (count > 0 && sourceOffset(source, shown.slice(0, count)) > rel) count--;
    else while (count < shown.length && sourceOffset(source, shown.slice(0, count + 1)) <= rel) count++;
    const walker = doc.createTreeWalker(holder, 4 /* NodeFilter.SHOW_TEXT */);
    let last: Node | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const size = node.textContent?.length ?? 0;
      if (count <= size) return { node, offset: count };
      count -= size; last = node;
    }
    return last ? { node: last, offset: last.textContent?.length ?? 0 } : { node: holder, offset: 0 };
  };
  const from = point(start, false); const to = point(end, true);
  if (!from || !to) return;
  const range = doc.createRange();
  range.setStart(from.node, from.offset); range.setEnd(to.node, to.offset);
  selection.removeAllRanges(); selection.addRange(range);
}
