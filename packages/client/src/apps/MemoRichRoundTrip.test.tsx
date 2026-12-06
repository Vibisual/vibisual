import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { blockShape, readBlock, shownSource, stableBlock } from '@vibisual/memo/rich';
import { MemoMarkdown } from './MemoMarkdown.js';

// 서식 그대로 고치는 칸(§5.13 MEMO M13 (H))은 이 렌더러가 그린 DOM 을 복사해 쓰고 다시 원문으로 적는다.
// DOM 없이 돌리려고 렌더 결과(HTML)를 그 변환이 읽는 만큼만 흉내 낸 노드로 옮긴다.
interface Fake { nodeType: number; nodeName: string; childNodes: Fake[]; parentNode: Fake | null; data?: string; checked?: boolean; getAttribute?: (name: string) => string | null }
const VOID = new Set(['input', 'br', 'hr']);
const decode = (text: string): string => text.replace(/&(amp|lt|gt|quot|#x27|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#x27': "'", '#39': "'" })[name] ?? '');
function parse(html: string): Fake {
  const root: Fake = { nodeType: 1, nodeName: 'DIV', childNodes: [], parentNode: null, getAttribute: () => null };
  let at = root;
  for (const m of html.matchAll(/<(\/?)([a-z0-9]+)((?:\s+[a-z-]+(?:="[^"]*")?)*)\s*\/?>|([^<]+)/gi)) {
    if (m[4] !== undefined) { at.childNodes.push({ nodeType: 3, nodeName: '#text', childNodes: [], parentNode: at, data: decode(m[4]) }); continue; }
    if (m[1]) { at = at.parentNode ?? root; continue; }
    const attrs: Record<string, string> = {};
    for (const a of (m[3] ?? '').matchAll(/([a-z-]+)(?:="([^"]*)")?/gi)) attrs[a[1]!] = decode(a[2] ?? '');
    const node: Fake = { nodeType: 1, nodeName: m[2]!.toUpperCase(), childNodes: [], parentNode: at, getAttribute: name => attrs[name] ?? null, ...('checked' in attrs ? { checked: true } : {}) };
    at.childNodes.push(node);
    if (!VOID.has(m[2]!.toLowerCase())) at = node;
  }
  return root;
}
/** 편집 칸이 복사본에 하는 손질 가운데 원문에 영향을 주는 하나: 코드 끝에 렌더러가 붙인 줄바꿈을 뗀다. */
function prepared(root: Fake): Fake {
  const walk = (node: Fake): void => {
    if (node.nodeName === 'CODE' && node.parentNode?.nodeName === 'PRE') { const last = node.childNodes[node.childNodes.length - 1]; if (last?.data?.endsWith('\n')) last.data = last.data.slice(0, -1); }
    node.childNodes.forEach(walk);
  };
  walk(root);
  return root;
}
const draw = (source: string): Node => prepared(parse(renderToStaticMarkup(createElement(MemoMarkdown, { text: shownSource(source), onToggleTask: () => undefined })))) as unknown as Node;
const rewrite = (source: string): string => readBlock(draw(source), source).value;

describe('memo rich editing round trip through the real renderer', () => {
  it.each([
    '평범한 문단', '앞 **굵게** 뒤', '*기울임* 과 ~~취소~~', '***굵고 기울인*** 글', '**굵게 *안쪽 기울임*** 끝', '`코드` 와 글',
    '# 제목', '## **굵은** 제목', '- 항목', '- [ ] 할 일', '- [x] 한 일', '- [ ] ', '1. 첫째', '3) 셋째', '> 인용', '> 첫 줄\n> 둘째 줄',
    '[문서](https://a.dev) 참고', 'https://example.com 을 보라', '```ts\nconst a = 1;\n\nb\n```', '```\n\n```',
    '| 이름 | 값 |\n| --- | :-: |\n| **가** | 1 |\n|  | 2 |', '- 첫 줄\n  이어 쓴 줄', '\\*별\\* 은 글자다', '\\- 목록 아님', '1\\. 번호 아님',
    '#   넓은 제목', '*   별 목록', '글 <kbd>Ctrl</kbd> 누름', '![그림](https://a.dev/x.png)', '[이름]: https://a.dev', '2 * 3 은 6',
  ])('rewrites %j to the same source', source => {
    expect(rewrite(source)).toBe(source);
  });
  // M12 (C-1) — Tab 으로 넣은 글 들여쓰기(전각 공백)는 렌더러가 걷지 않고 코드 블록도 되지 않는다.
  it.each(['\u3000\u3000들여쓴 문단', '\u3000\u3000\u3000\u3000두 단', '## \u3000\u3000제목', '> \u3000\u3000인용'])('keeps the text indent in %j', source => {
    expect(renderToStaticMarkup(createElement(MemoMarkdown, { text: source }))).not.toContain('<pre');
    expect(rewrite(source)).toBe(source);
  });
  it.each([
    ['__굵게__ 와 _기울임_', '**굵게** 와 *기울임*'], ['a &amp; b', 'a & b'], ['5 *별 하나', '5 \\*별 하나'], ['-', '- '], ['#', '# '],
  ])('rewrites %j in its own spelling, and that spelling draws the same block', (source, expected) => {
    expect(rewrite(source)).toBe(expected);
    // 서식 칸이 원문 칸으로 물러나지 않는 조건: 다시 적은 원문을 그리면 뼈대가 같고 또 같은 원문으로 적힌다.
    expect(stableBlock(draw(expected), draw(source), expected)).toBe(true);
  });
  it('draws what a rewritten source says: bold and italic together', () => {
    expect(blockShape(draw('- [x] ***둘 다***'))).toBe('<UL><LI>[x]</LI></UL>');
    expect(rewrite('- [x] ***둘 다***')).toBe('- [x] ***둘 다***');
  });
});

describe('memo text and background colors through the real renderer', () => {
  it.each([
    '앞 <span data-color="red">빨강</span> 뒤',
    '<span data-bg="yellow">형광</span> 글',
    '<span data-color="blue" data-bg="pink">둘 다</span>',
    '<span data-color="green">**굵은 초록**</span> 끝',
    '- 항목 <span data-color="purple">보라</span>',
    '## <span data-color="orange">주황 제목</span>',
    '[<span data-color="red">링크</span>](https://example.com)',
  ])('draws and rewrites %s unchanged', source => {
    expect(rewrite(source)).toBe(source);
  });
  it('draws a colored span with its theme classes and keeps foreign spans as visible source', () => {
    const html = renderToStaticMarkup(createElement(MemoMarkdown, { text: '<span data-color="red">빨강</span> <span style="color:red">남의 것</span>' }));
    expect(html).toContain('data-color="red"');
    expect(html).toContain('text-red-400');
    expect(html).toContain('data-md="&lt;span style=&quot;color:red&quot;&gt;"');
  });
  it('keeps an unclosed color tag as visible source instead of coloring the rest', () => {
    const html = renderToStaticMarkup(createElement(MemoMarkdown, { text: '<span data-color="red">열기만 함' }));
    expect(html).not.toContain('text-red-400');
    expect(rewrite('<span data-color="red">열기만 함')).toBe('<span data-color="red">열기만 함');
  });
});
