import { describe, expect, it, vi } from 'vitest';
import { liveSelection, selectionBackward, selectLive } from './liveSelection.js';

function fixture(body: string, first: string, last: string, shownStart: string, shownEnd: string, fullText?: string) {
  const makeNode = (id: string, shown: string) => ({ nodeType: 3, shown, parentElement: { closest: () => ({ dataset: { block: id }, textContent: fullText }) } });
  const start = makeNode(first, shownStart); const end = makeNode(last, shownEnd);
  const picked = { startContainer: start, endContainer: end, startOffset: 0, endOffset: 0 };
  const selection = { isCollapsed: false, rangeCount: 1, getRangeAt: () => picked };
  const root = {
    contains: (node: unknown): boolean => node === start || node === end,
    ownerDocument: {
      getSelection: () => selection,
      createRange: () => {
        let shown = '';
        return { setStart: () => undefined, setEnd: (node: { shown: string }) => { shown = node.shown; }, toString: () => shown };
      },
    },
  };
  return { root, selection, read: () => liveSelection(root as unknown as HTMLElement, body) };
}
describe('formatted memo selections', () => {
  it('maps a selection across paragraphs into the complete source', () => {
    const sample = fixture('앞 문단\n뒤 문단', 'b0', 'b5', '앞 ', '뒤 문');
    expect(sample.read()).toEqual({ start: 2, end: 8 });
  });
  it('resolves trailing block identities and Markdown markers', () => {
    expect(fixture('# 제목\n**굵게** 끝', 'b0', 'a8', '제', '굵게').read()).toEqual({ start: 3, end: 9 });
  });
  it('ignores collapsed and cross-surface selections', () => {
    const sample = fixture('앞\n뒤', 'b0', 'b2', '', '뒤');
    sample.selection.isCollapsed = true; expect(sample.read()).toBeNull();
    sample.selection.isCollapsed = false; sample.root.contains = () => false; expect(sample.read()).toBeNull();
  });
  it('includes closing Markdown markers when the whole visible block is selected', () => {
    expect(fixture('**굵게**', 'b0', 'b0', '', '굵게', '굵게').read()).toEqual({ start: 0, end: 6 });
  });
  it('maps an end point inside the open formatted block through that block', () => {
    const body = '앞 문단\n열린 **굵게** 칸\n뒤 문단';
    const inOpen = { nodeType: 3, shown: '열린 굵' };
    const after = { nodeType: 3, shown: '뒤 ', parentElement: { closest: () => ({ dataset: { block: 'a4' }, textContent: '뒤 문단' }) } };
    let picked = { startContainer: inOpen as unknown, endContainer: after as unknown, startOffset: 0, endOffset: 0 };
    const doc = {
      getSelection: () => ({ isCollapsed: false, rangeCount: 1, getRangeAt: () => picked }),
      createRange: () => { let shown = ''; return { setStart: () => undefined, setEnd: (node: { shown: string }) => { shown = node.shown; }, toString: () => shown }; },
    };
    const root = { contains: () => true, ownerDocument: doc } as unknown as HTMLElement;
    const open = { root: { contains: (node: unknown) => node === inOpen, textContent: '열린 굵게 칸' } as unknown as HTMLElement, start: 5, source: '열린 **굵게** 칸' };
    expect(liveSelection(root, body, open)).toEqual({ start: 11, end: body.length - 2 });
    expect(liveSelection(root, body)).toBeNull();
    // 칸 끝까지 고르면 닫는 서식 기호까지 든다.
    const before = { nodeType: 3, shown: '앞', parentElement: { closest: () => ({ dataset: { block: 'b0' }, textContent: '앞 문단' }) } };
    picked = { startContainer: before, endContainer: { nodeType: 3, shown: '열린 굵게 칸' }, startOffset: 0, endOffset: 0 };
    open.root.contains = (node: unknown) => node === picked.endContainer;
    expect(liveSelection(root, body, open)).toEqual({ start: 1, end: 5 + open.source.length });
  });
  it('reads the drag direction from the anchor and rebuilds a backward selection anchor-last', () => {
    const first = { nodeType: 3, textContent: '앞 문단' }; const last = { nodeType: 3, textContent: '뒤 문단' };
    const range = { startContainer: first, startOffset: 2, endContainer: last, endOffset: 1 };
    const selection = { isCollapsed: false, rangeCount: 1, anchorNode: last as unknown, anchorOffset: 1, getRangeAt: () => range, setBaseAndExtent: vi.fn() };
    const texts: Record<string, unknown> = { b0: first, b5: last };
    const root = {
      ownerDocument: {
        getSelection: () => selection,
        createTreeWalker: (holder: { id: string }) => { let done = false; return { nextNode: () => done ? null : (done = true, texts[holder.id]) }; },
      },
      querySelector: (selector: string) => { const id = /"(b\d+)"/.exec(selector)?.[1] ?? ''; return { id, textContent: (texts[id] as { textContent: string }).textContent }; },
    } as unknown as HTMLElement;
    expect(selectionBackward(root)).toBe(true);
    selection.anchorNode = first; selection.anchorOffset = 2;
    expect(selectionBackward(root)).toBe(false);
    selectLive(root, '앞 문단\n뒤 문단', 2, 6, true);
    expect(selection.setBaseAndExtent).toHaveBeenCalledWith(last, 1, first, 2);
  });
});
