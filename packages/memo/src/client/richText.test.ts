import { describe, expect, it } from 'vitest';
import { blockLead, blockShape, escapesOnly, readBlock, remapOffset, sameBlock, shownSource, stableBlock, stripLead } from './richText.js';

interface Fake { nodeType: number; nodeName: string; childNodes: Fake[]; parentNode: Fake | null; data?: string; checked?: boolean; getAttribute?: (name: string) => string | null }
function t(data: string): Fake { return { nodeType: 3, nodeName: '#text', childNodes: [], parentNode: null, data }; }
function h(name: string, ...children: (Fake | string | Record<string, string>)[]): Fake {
  const attrs: Record<string, string> = {};
  const node: Fake = { nodeType: 1, nodeName: name.toUpperCase(), childNodes: [], parentNode: null, getAttribute: key => attrs[key] ?? null };
  for (const child of children) {
    if (typeof child === 'string') node.childNodes.push(t(child));
    else if ('nodeType' in child) node.childNodes.push(child as Fake);
    else Object.assign(attrs, child);
  }
  for (const child of node.childNodes) child.parentNode = node;
  if ('checked' in attrs) node.checked = true;
  return node;
}
const dom = (node: Fake): Node => node as unknown as Node;
const read = (node: Fake, source: string): string => readBlock(dom(node), source).value;
const NBSP = String.fromCharCode(0xa0); const ZWSP = String.fromCharCode(0x200b);

describe('rich block: DOM to Markdown', () => {
  it('writes bold, italic and both together without leaving markers in the text', () => {
    expect(read(h('div', h('p', '앞 ', h('strong', '굵게'), ' 뒤')), '앞 굵게 뒤')).toBe('앞 **굵게** 뒤');
    expect(read(h('div', h('p', h('b', h('i', '둘 다')))), 'x')).toBe('***둘 다***');
    expect(read(h('div', h('p', h('em', h('strong', '둘 다')))), 'x')).toBe('***둘 다***');
    expect(read(h('div', h('p', h('strong', '굵게 ', h('em', '기울임')), ' 끝')), 'x')).toBe('**굵게 *기울임*** 끝');
    expect(read(h('div', h('p', h('del', '지움'), h('code', 'a`b'))), 'x')).toBe('~~지움~~``a`b``');
  });
  it('moves spaces out of the markers so the format still parses', () => {
    expect(read(h('div', h('p', h('b', '굵게 '), '뒤')), 'x')).toBe('**굵게** 뒤');
    expect(read(h('div', h('p', '앞', h('i', ' 기울임'))), 'x')).toBe('앞 *기울임*');
    expect(read(h('div', h('p', h('b', '  '))), 'x')).toBe('');
  });
  it('reads formats the browser wrote as inline styles', () => {
    expect(read(h('div', h('p', h('b', '굵게'), h('i', { style: 'font-weight: bold;' }, '둘 다'))), 'x')).toBe('**굵게*둘 다***');
    expect(read(h('div', h('p', h('b', '굵게', h('span', { style: 'font-weight: normal;' }, ' 보통')))), 'x')).toBe('**굵게** 보통');
  });
  it('keeps a text indent (ideographic space) at the line start', () => {
    const I = String.fromCharCode(0x3000).repeat(2);
    expect(read(h('div', h('p', `${I}글`)), `${I}글`)).toBe(`${I}글`);
    expect(read(h('div', h('h2', `${I}제목`)), `## ${I}제목`)).toBe(`## ${I}제목`);
    expect(read(h('div', h('p', ' 글')), 'x')).toBe('글');
  });
  it('does not write the space after a line marker twice', () => {
    expect(read(h('div', h('ul', h('li', ' 항목'))), '-')).toBe('- 항목');
    expect(read(h('div', h('ul', h('li', `${NBSP}항목`))), '- ')).toBe('- 항목');
    expect(read(h('div', h('h1', '제목')), '#')).toBe('# 제목');
    expect(read(h('div', h('p', ' 글')), '')).toBe('글');
  });
  it('keeps the hidden line marker of headings, list items, tasks and quotes', () => {
    expect(read(h('div', h('h2', '제목 ', h('em', '강조'))), '## 제목')).toBe('## 제목 *강조*');
    expect(read(h('div', h('ul', '\n', h('li', '항목'), '\n')), '- 옛 글')).toBe('- 항목');
    expect(read(h('div', h('ol', { start: '3' }, h('li', '셋'))), '3. 옛')).toBe('3. 셋');
    expect(read(h('div', h('ul', h('li', h('input', { type: 'checkbox', checked: '' }), ' 한 일'))), '- [ ] 한 일')).toBe('- [x] 한 일');
    expect(read(h('div', h('ul', h('li', h('input', { type: 'checkbox' }), ' ', ZWSP))), '- [ ]')).toBe('- [ ] ');
    expect(read(h('div', h('ul', h('li', '체크 지움'))), '- [x] 체크 지움')).toBe('- 체크 지움');
    expect(read(h('div', h('blockquote', '\n', h('p', '첫 줄\n둘째 줄'), '\n')), '> 첫 줄\n> 둘째 줄')).toBe('> 첫 줄\n> 둘째 줄');
    expect(read(h('div', h('ul', h('li', '첫 줄\n이어 쓴 줄'))), '  - 첫 줄\n    이어 쓴 줄')).toBe('  - 첫 줄\n    이어 쓴 줄');
  });
  it('writes code blocks between their fences and tables row by row', () => {
    expect(read(h('div', h('pre', h('code', 'a\n  b'))), '```ts\nold\n```')).toBe('```ts\na\n  b\n```');
    expect(read(h('div', h('pre', h('code', h('br')))), '```\n\n```')).toBe('```\n\n```');
    const table = h('table', h('thead', h('tr', h('th', '이름'), h('th', '값'))), h('tbody', h('tr', h('td', h('strong', '가')), h('td', 'a|b')), h('tr', h('td', h('br')), h('td', '끝'))));
    expect(read(h('div', table), '| x | y |\n| :-- | --: |\n| 1 | 2 |')).toBe('| 이름 | 값 |\n| :-- | --: |\n| **가** | a\\|b |\n|  | 끝 |');
  });
  it('links keep their address, bare addresses stay bare, and hidden source survives', () => {
    expect(read(h('div', h('p', h('span', { 'data-href': 'https://a.dev' }, '문서'), ' 참고')), 'x')).toBe('[문서](https://a.dev) 참고');
    expect(read(h('div', h('p', h('span', { 'data-href': 'https://a.dev', 'data-auto': '' }, 'https://a.dev'))), 'x')).toBe('https://a.dev');
    expect(read(h('div', h('p', '앞 ', h('span', { 'data-md': '<kbd>' }, '<kbd>'), 'Ctrl')), 'x')).toBe('앞 <kbd>Ctrl');
  });
  it('writes what the block shows: marker characters seen as text stay text', () => {
    expect(read(h('div', h('p', '*별* 과 a_b 와 2 * 3')), 'x')).toBe('\\*별\\* 과 a_b 와 2 * 3');
    expect(read(h('div', h('p', '**글**')), '글')).toBe('\\*\\*글\\*\\*');
    expect(read(h('div', h('p', '- 목록 아님')), 'x')).toBe('\\- 목록 아님');
    expect(read(h('div', h('p', '1. 번호 아님')), 'x')).toBe('1\\. 번호 아님');
    expect(read(h('div', h('p', '-')), '')).toBe('\\-');
    expect(read(h('div', h('p', '-5')), '\\-')).toBe('-5');
    expect(read(h('div', h('p', '##')), '')).toBe('\\##');
    expect(read(h('div', h('ul', h('li', '[ ] 아직 글자'))), '- ')).toBe('- \\[ ] 아직 글자');
    expect(blockLead('\\- 목록 아님').kind).toBe('paragraph');
  });
});

describe('rich block: caret mapping', () => {
  it('maps DOM positions to source offsets and back', () => {
    const plain = t('앞 '); const bold = t('굵게'); const tail = t(' 뒤');
    const root = h('div', h('p', plain, h('strong', bold), tail));
    const block = readBlock(dom(root), 'x');
    expect(block.value).toBe('앞 **굵게** 뒤');
    expect(block.offsetOf({ node: dom(plain), offset: 1 })).toBe(1);
    expect(block.offsetOf({ node: dom(bold), offset: 1 })).toBe(5);
    expect(block.offsetOf({ node: dom(tail), offset: 2 })).toBe(10);
    expect(block.locate(5)).toEqual({ node: bold, offset: 1 });
    expect(block.locate(block.value.length)).toEqual({ node: tail, offset: 2 });
    expect([block.first, block.last]).toEqual([0, 10]);
  });
  it('closes the format at a cut so a line break there does not tear it', () => {
    const bold = t('굵은글');
    const root = h('div', h('p', h('strong', bold)));
    const point = { node: dom(bold), offset: 2 };
    const block = readBlock(dom(root), 'x', [point]);
    expect(block.value).toBe('**굵은****글**');
    expect(block.offsetOf(point)).toBe(6);
  });
  it('starts after the hidden marker and lands in an empty item', () => {
    const item = h('li', h('br'));
    const block = readBlock(dom(h('div', h('ul', item))), '- ');
    expect(block.value).toBe('- '); expect(block.first).toBe(2);
    expect(block.locate(2)).toEqual({ node: item, offset: 0 });
    const cell = h('td', h('br')); const head = t('가');
    const table = readBlock(dom(h('div', h('table', h('tr', h('th', head)), h('tr', cell)))), '| 가 |\n| --- |\n|  |');
    expect(table.value).toBe('| 가 |\n| --- |\n|  |');
    expect(table.offsetOf({ node: dom(cell), offset: 0 })).toBe(table.value.length - 2);
    expect(table.locate(table.value.length - 2)).toEqual({ node: cell, offset: 0 });
  });
});

describe('rich block: helpers', () => {
  it('treats blocks as the same when only wrappers, tag spelling or spacing differ', () => {
    const drawn = h('div', h('div', h('p', '글 ', h('strong', '굵게'), NBSP)));
    const edited = h('div', h('p', '글 ', h('b', '굵게'), h('br')));
    const styled = h('div', h('p', '글 ', h('span', { style: 'font-weight: 700' }, '굵게 ')));
    expect(sameBlock(dom(drawn), dom(edited), '글')).toBe(true);
    expect(sameBlock(dom(drawn), dom(styled), '글')).toBe(true);
    expect(sameBlock(dom(drawn), dom(h('div', h('p', '글 굵게'))), '글')).toBe(false);
    expect(sameBlock(dom(h('ul', h('li', h('input', { checked: '' }), ' 일'))), dom(h('ul', h('li', h('input'), ' 일'))), '- [ ] 일')).toBe(false);
    expect(sameBlock(dom(h('div', h('p', '항목'))), dom(h('div', h('ul', h('li', '항목')))), '- 항목')).toBe(false);
    expect(blockShape(dom(h('div', h('ol', { start: '2' }, h('li', h('strong', '글'))))))).toBe('<OL 2><LI></LI></OL>');
  });
  it('accepts a rewritten source only when drawing it writes the same source again', () => {
    const drawn = h('div', h('p', '글 ', h('strong', '굵게')));
    expect(stableBlock(dom(h('div', h('p', '글 ', h('strong', '굵게')))), dom(drawn), '글 **굵게**')).toBe(true);
    expect(stableBlock(dom(h('div', h('p', '글 **굵게'))), dom(drawn), '글 **굵게**')).toBe(false);
  });
  it('strips a line marker, draws an empty task as a checkbox and remaps offsets across a rewrite', () => {
    expect(stripLead('## 제목')).toBe('제목'); expect(stripLead('- [x] 일')).toBe('일'); expect(stripLead('> 인용\n> 둘째')).toBe('인용\n> 둘째');
    expect(stripLead('문단')).toBe('문단');
    expect(shownSource('- [ ] ')).toBe(`- [ ] ${ZWSP}`); expect(shownSource('- [ ] 일')).toBe('- [ ] 일');
    expect(remapOffset('**가****나**', '**가나**', 5)).toBe(3);
    expect(remapOffset('가나', '가나', 1)).toBe(1);
    expect(remapOffset('a**b**', 'a**b** c', 6)).toBe(6);
  });
});

describe('rich block: text and background colors', () => {
  it('reads color spans back to the tag form and keeps bold markers inside the span', () => {
    expect(read(h('div', h('p', '앞 ', h('span', { 'data-color': 'red' }, '빨강'), ' 뒤')), 'x')).toBe('앞 <span data-color="red">빨강</span> 뒤');
    expect(read(h('div', h('p', h('span', { 'data-color': 'blue', 'data-bg': 'yellow' }, h('strong', '둘')))), 'x')).toBe('<span data-color="blue" data-bg="yellow">**둘**</span>');
    expect(read(h('div', h('p', h('strong', '굵', h('span', { 'data-bg': 'green' }, '게')))), 'x')).toBe('**굵**<span data-bg="green">**게**</span>');
    expect(read(h('div', h('p', h('span', { 'data-color': 'nope' }, '그대로'))), 'x')).toBe('그대로');
  });
  it('paints only the chosen range, replaces and clears colors and never paints code', () => {
    const text = t('가나다라');
    const root = h('div', h('p', text));
    const paint = (from: number, to: number, tint: { color?: 'red' | 'blue' | null; bg?: 'yellow' | null }): string =>
      readBlock(dom(root), 'x', [], { from: { node: dom(text), offset: from }, to: { node: dom(text), offset: to }, tint }).value;
    expect(paint(1, 3, { color: 'red' })).toBe('가<span data-color="red">나다</span>라');
    expect(paint(0, 4, { bg: 'yellow' })).toBe('<span data-bg="yellow">가나다라</span>');
    const colored = t('빨강글');
    const tinted = h('div', h('p', h('span', { 'data-color': 'red' }, colored)));
    const repaint = (tint: { color?: 'blue' | null }): string => readBlock(dom(tinted), 'x', [], { from: { node: dom(colored), offset: 0 }, to: { node: dom(colored), offset: 2 }, tint }).value;
    expect(repaint({ color: 'blue' })).toBe('<span data-color="blue">빨강</span><span data-color="red">글</span>');
    expect(repaint({ color: null })).toBe('빨강<span data-color="red">글</span>');
    const code = t('a`b');
    const withCode = h('div', h('p', '앞', h('code', code)));
    expect(readBlock(dom(withCode), 'x', [], { from: { node: dom(withCode.childNodes[0]!.childNodes[0]!), offset: 0 }, to: { node: dom(code), offset: 3 }, tint: { color: 'red' } }).value)
      .toBe('<span data-color="red">앞</span>``a`b``');
  });
  it('paints the whole chosen range on a later line of the block', () => {
    const second = t('나다라');
    const list = h('div', h('ul', h('li', '가'), h('li', second)));
    const out = readBlock(dom(list), '- 가\n- 나다라', [], { from: { node: dom(second), offset: 0 }, to: { node: dom(second), offset: 3 }, tint: { color: 'red' } });
    expect(out.value.endsWith('\n<span data-color="red">나다라</span>')).toBe(true);
    expect(out.value.slice(out.offsetOf({ node: dom(second), offset: 0 })!, out.offsetOf({ node: dom(second), offset: 3 })!)).toBe('<span data-color="red">나다라</span>');
  });
  it('treats a rewrite that only adds escapes as the same text (F-4)', () => {
    const line = '그렇게 하루를 견뎌 왔는데~';
    const written = read(h('div', h('p', line)), line);
    expect(written).toBe('그렇게 하루를 견뎌 왔는데\\~');
    expect(escapesOnly(written, line)).toBe(true);
    expect(escapesOnly('2\\*3 \\`a', '2*3 `a')).toBe(true);
    expect(escapesOnly(line, line)).toBe(true);
    // 글자가 빠지거나(끝 빈칸) 바뀐 것(취소선 기호), 문장 부호가 아닌 글자 앞의 역슬래시는 이스케이프가 아니다.
    expect(escapesOnly('끝', '끝 ')).toBe(false);
    expect(escapesOnly('a~~b~~c', 'a~b~c')).toBe(false);
    expect(escapesOnly('\\가', '가')).toBe(false);
    expect(escapesOnly('가\\', '가')).toBe(false);
  });
  it('maps the painted range to new source offsets', () => {
    const text = t('가나다');
    const root = h('div', h('p', text));
    const out = readBlock(dom(root), 'x', [], { from: { node: dom(text), offset: 1 }, to: { node: dom(text), offset: 2 }, tint: { color: 'red' } });
    expect(out.value.slice(out.offsetOf({ node: dom(text), offset: 1 })!, out.offsetOf({ node: dom(text), offset: 2 })!)).toBe('<span data-color="red">나</span>');
  });
});
