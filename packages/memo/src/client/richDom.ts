import { isFormatting, type RichPoint, type RichRead } from './richText.js';

const LEAF = 'p, li, h1, h2, h3, h4, h5, h6, td, th';

/**
 * 읽는 화면의 블록(holder)을 고칠 수 있는 복사본으로 만든다. 빈 줄은 문단 하나로 세운다.
 * 태그 사이 줄바꿈 글자를 걷고, 글자가 없는 칸에는 커서가 설 <br> 을 넣는다.
 */
export function prepareBlock(doc: Document, holder: Element | null): HTMLElement {
  if (!holder || !holder.firstChild) {
    const box = doc.createElement('div'); const line = doc.createElement('p');
    box.className = 'min-h-7'; line.appendChild(doc.createElement('br')); box.appendChild(line);
    return box;
  }
  const clone = holder.cloneNode(true) as HTMLElement;
  clone.removeAttribute('data-block');
  const walker = doc.createTreeWalker(clone, 4 /* NodeFilter.SHOW_TEXT */);
  const drop: Node[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (isFormatting(node)) drop.push(node);
  for (const node of drop) node.parentNode?.removeChild(node);
  for (const code of Array.from(clone.querySelectorAll('pre code'))) {
    // 렌더러가 코드 끝에 붙이는 줄바꿈 하나는 내용이 아니다. 끝 빈 줄은 <br> 이 세운다.
    const text = code.lastChild;
    if (text && text.nodeType === 3 && (text as Text).data.endsWith('\n')) (text as Text).data = (text as Text).data.slice(0, -1);
    if (!code.textContent || code.textContent.endsWith('\n')) code.appendChild(doc.createElement('br'));
  }
  for (const leaf of Array.from(clone.querySelectorAll(LEAF))) {
    if (!leaf.textContent && !leaf.querySelector('br, input, [data-md], p, ul, ol, pre')) leaf.appendChild(doc.createElement('br'));
  }
  // 빈 인용은 문단 없이 그려져 커서가 설 줄이 없다.
  for (const quote of Array.from(clone.querySelectorAll('blockquote'))) {
    if (quote.textContent || quote.firstElementChild) continue;
    const line = doc.createElement('p'); line.appendChild(doc.createElement('br')); quote.appendChild(line);
  }
  for (const fixed of Array.from(clone.querySelectorAll('input, [data-md]'))) fixed.setAttribute('contenteditable', 'false');
  return clone;
}

const plain = (text: string): string => text.replaceAll('\u200b', '').replaceAll('\u00a0', ' ');
/** 커서가 글자 노드 안에 접혀 있을 때 그 노드와 자리, 그리고 블록 처음부터 커서까지 보인 글자. */
export function caretText(root: HTMLElement): { node: Text; offset: number; head: string; own: string } | null {
  const selection = root.ownerDocument?.getSelection?.();
  const node = selection?.isCollapsed ? selection.anchorNode : null;
  if (!selection || !node || node.nodeType !== 3 || !root.contains(node)) return null;
  const range = root.ownerDocument.createRange();
  range.setStart(root, 0); range.setEnd(node, selection.anchorOffset);
  return { node: node as Text, offset: selection.anchorOffset, head: plain(range.toString()), own: plain((node as Text).data.slice(0, selection.anchorOffset)) };
}

const INLINE: readonly { mark: string; tags: readonly string[] }[] = [
  { mark: '***', tags: ['em', 'strong'] }, { mark: '**', tags: ['strong'] }, { mark: '__', tags: ['strong'] }, { mark: '~~', tags: ['del'] },
  { mark: '*', tags: ['em'] }, { mark: '_', tags: ['em'] }, { mark: '`', tags: ['code'] },
];
/**
 * 방금 친 글자로 '**굵게**' 꼴이 닫혔으면 기호를 지우고 그 글자를 서식 요소로 바꾼다(입력 순간에만 — 칸의 글자를 다시 해석하지는 않는다).
 * 여는 기호 앞에 같은 기호가 더 있으면 더 긴 기호('***')를 치는 중이므로 기다린다.
 */
export function inlineShortcut(root: HTMLElement): boolean {
  const caret = caretText(root);
  if (!caret || caret.node.parentElement?.closest('pre, code')) return false;
  const { node, offset } = caret; const before = node.data.slice(0, offset);
  for (const { mark, tags } of INLINE) {
    if (!before.endsWith(mark)) continue;
    // 기호 사이에 글자가 한 자는 있어야 한다.
    const limit = before.length - 2 * mark.length - 1;
    const open = limit < 0 ? -1 : before.lastIndexOf(mark, limit);
    if (open < 0) continue;
    const inner = before.slice(open + mark.length, before.length - mark.length);
    const edge = mark[0]!;
    if (/^\s|\s$/.test(inner) || inner.includes(mark) || before[open - 1] === edge || inner.startsWith(edge) || (mark !== '`' && inner.endsWith(edge))) continue;
    // 낱말 안의 밑줄(snake_case)은 서식이 아니다.
    if (edge === '_' && open > 0 && /[\p{L}\p{N}]/u.test(before[open - 1]!)) continue;
    const doc = root.ownerDocument; const rest = node.data.slice(offset);
    let holder: HTMLElement | null = null; let leaf: HTMLElement | null = null;
    for (const tag of tags) { const el = doc.createElement(tag); if (leaf) leaf.appendChild(el); else holder = el; leaf = el; }
    if (!holder || !leaf) return false;
    leaf.textContent = inner;
    // 요소 바로 뒤에 글자 노드가 없으면 이어 친 글자가 서식 안으로 들어간다 — 폭 없는 글자로 자리를 세운다(원문에는 적지 않는다).
    const tail = doc.createTextNode(rest || '\u200b');
    node.data = before.slice(0, open);
    node.after(holder, tail);
    setSelection(root, { node: tail, offset: rest ? 0 : 1 }, null);
    return true;
  }
  return false;
}

/** 칸 안의 선택(문서 순서). 선택이 칸 밖에 걸쳐 있으면 null. */
export function selectionPoints(root: HTMLElement): [RichPoint, RichPoint] | null {
  const selection = root.ownerDocument?.getSelection?.();
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0);
  if (!root.contains(range.startContainer) || !root.contains(range.endContainer)) return null;
  return [{ node: range.startContainer, offset: range.startOffset }, { node: range.endContainer, offset: range.endOffset }];
}

export function setSelection(root: HTMLElement, start: RichPoint | null, end: RichPoint | null): void {
  const doc = root.ownerDocument; const selection = doc?.getSelection?.();
  if (!selection || !start) return;
  const range = doc.createRange();
  try {
    range.setStart(start.node, start.offset);
    if (end) range.setEnd(end.node, end.offset); else range.collapse(true);
  } catch { return; }
  selection.removeAllRanges(); selection.addRange(range);
}

export function selectOffsets(root: HTMLElement, read: RichRead, start: number, end: number): void {
  setSelection(root, read.locate(start), end === start ? null : read.locate(end));
}

/** 커서가 선 자리의 사각형. 빈 줄처럼 브라우저가 사각형을 주지 않는 자리는 null. */
export function caretRect(root: HTMLElement): { top: number; bottom: number; left: number } | null {
  const selection = root.ownerDocument?.getSelection?.();
  if (!selection || !selection.rangeCount) return null;
  const range = selection.getRangeAt(0).cloneRange(); range.collapse(false);
  const rect = range.getClientRects?.()[0];
  return rect && rect.height > 0 ? rect : null;
}

/** 칸의 첫 줄·끝 줄 글자 사각형. 글자만 잰다 — 목록·코드 상자의 사각형은 줄보다 커서 커서가 가장자리 줄에 있는지 가릴 수 없다. */
export function lineRect(root: HTMLElement, line: 'first' | 'last'): { top: number; bottom: number; left: number } | null {
  const doc = root.ownerDocument; const range = doc.createRange();
  const walker = doc.createTreeWalker(root, 4 /* NodeFilter.SHOW_TEXT */);
  const rects: DOMRect[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    range.selectNodeContents(node);
    for (const rect of Array.from(range.getClientRects?.() ?? [])) if (rect.height > 0 && rect.width > 0) rects.push(rect);
  }
  if (!rects.length) return null;
  return line === 'first' ? rects.reduce((a, b) => b.top < a.top ? b : a) : rects.reduce((a, b) => b.bottom > a.bottom ? b : a);
}

/** 화면 좌표 아래의 글자 자리. 브라우저마다 이름이 다른 두 API 를 차례로 쓴다. */
export function pointFromXY(doc: Document, x: number, y: number): RichPoint | null {
  const view = doc as Document & {
    caretPositionFromPoint?: (x: number, y: number) => { offsetNode: Node; offset: number } | null;
    caretRangeFromPoint?: (x: number, y: number) => Range | null;
  };
  const at = view.caretPositionFromPoint?.(x, y);
  if (at) return { node: at.offsetNode, offset: at.offset };
  const range = view.caretRangeFromPoint?.(x, y);
  return range ? { node: range.startContainer, offset: range.startOffset } : null;
}

const shown = (node: Node): Node[] => Array.from(node.childNodes).filter(child => !isFormatting(child));
/** 블록 안의 노드 자리를 자식 순번으로 적는다 — 읽는 화면에서 누른 글자를 같은 모양의 편집 칸에서 다시 찾는다. */
export function nodePath(holder: Node, node: Node): number[] | null {
  const path: number[] = [];
  for (let at = node; at !== holder; at = at.parentNode!) {
    const parent = at.parentNode;
    if (!parent) return null;
    const index = shown(parent).indexOf(at);
    if (index < 0) return null;
    path.unshift(index);
  }
  return path;
}
export function resolvePath(holder: Node, path: readonly number[]): Node | null {
  let at: Node | undefined = holder;
  for (const index of path) { at = shown(at)[index]; if (!at) return null; }
  return at;
}
