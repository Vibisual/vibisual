import { describe, expect, it } from 'vitest';
import { memoTints, parseTintOpen, tintClass, tintOpen } from './tints.js';

describe('memo tints', () => {
  it('reads only the exact tag form it writes, with known color names', () => {
    expect(parseTintOpen('<span data-color="red">')).toEqual({ color: 'red', bg: null });
    expect(parseTintOpen('<span data-color="blue" data-bg="yellow">')).toEqual({ color: 'blue', bg: 'yellow' });
    expect(parseTintOpen('<span data-bg="green">')).toEqual({ color: null, bg: 'green' });
    for (const html of ['<span>', '<span data-color="teal">', '<span style="color:red">', '<span data-color="red" onclick="x">', '<div data-color="red">']) expect(parseTintOpen(html)).toBeNull();
    expect(tintOpen({ color: 'red', bg: 'yellow' })).toBe('<span data-color="red" data-bg="yellow">');
    expect(tintClass({ color: null, bg: null })).toBe('');
  });
  it('pairs open and close tags inside the same parent and leaves the rest as html', () => {
    const html = (value: string) => ({ type: 'html', value });
    const text = (value: string) => ({ type: 'text', value });
    const tree = { type: 'root', children: [{ type: 'paragraph', children: [
      html('<span data-color="red">'), text('a'), html('<span data-bg="yellow">'), text('b'), html('</span>'), html('</span>'),
      html('<span data-color="blue">'), text('open only'),
    ] }] };
    memoTints()(tree);
    const para = tree.children[0]!.children as { type: string; children?: { type: string }[]; data?: { hProperties?: Record<string, unknown> } }[];
    expect(para.map(node => node.type)).toEqual(['memoTint', 'html', 'text']);
    expect(para[0]!.data!.hProperties!['dataColor']).toBe('red');
    expect(para[0]!.children!.map(node => node.type)).toEqual(['text', 'memoTint']);
  });
});

describe('memo tint tags in display text', () => {
  it('strips only color tags so previews and counts read like the drawn text', async () => {
    const { stripTintTags } = await import('./tints.js');
    expect(stripTintTags('앞 <span data-color="red" data-bg="yellow">빨강</span> 뒤')).toBe('앞 빨강 뒤');
    expect(stripTintTags('<span style="x">그대로</span>')).toBe('<span style="x">그대로</span>');
  });
});
