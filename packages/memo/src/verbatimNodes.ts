interface MarkdownNode {
  type: string; value?: string; children?: MarkdownNode[];
  position?: { start: { offset?: number }; end: { offset?: number } };
  data?: Record<string, unknown>;
}
const INLINE_PARENTS = new Set(['paragraph', 'heading', 'emphasis', 'strong', 'delete', 'link', 'tableCell']);
const HIDDEN = new Set(['html', 'definition', 'footnoteDefinition']);

/**
 * 렌더러가 화면에 그리지 않는 원문(HTML·링크 정의·각주 정의)을 글자 그대로 보이는 `data-md` 요소로 바꾼다.
 * 서식 그대로 고치는 칸(§5.13 MEMO M13 (H))은 DOM 을 다시 원문으로 적으므로, DOM 에 없는 원문은 고치는 순간 사라진다.
 */
export function verbatimNodes(): (tree: MarkdownNode, file: { value?: unknown }) => void {
  return (tree, file): void => {
    const source = String(file.value ?? '');
    const raw = (node: MarkdownNode): string => {
      const start = node.position?.start.offset; const end = node.position?.end.offset;
      return start !== undefined && end !== undefined ? source.slice(start, end) : node.value ?? '';
    };
    const atom = (text: string): MarkdownNode => ({ type: 'memoVerbatim', data: { hName: 'span', hProperties: { dataMd: text }, hChildren: [{ type: 'text', value: text }] } });
    const visit = (node: MarkdownNode): void => {
      if (!node.children) return;
      node.children = node.children.map(child => {
        if (!HIDDEN.has(child.type)) { visit(child); return child; }
        const shown = atom(raw(child));
        return INLINE_PARENTS.has(node.type) ? shown : { type: 'paragraph', children: [shown] };
      });
    };
    visit(tree);
  };
}
