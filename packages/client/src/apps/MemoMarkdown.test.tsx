import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { memoImageMarkdown } from '@vibisual/memo';
import { describe, expect, it } from 'vitest';
import { MemoMarkdown } from './MemoMarkdown.js';

describe('memo plain paragraph rendering', () => {
  it.each(['평범한 메모 한 줄입니다.', 'Hello world 42!', '1. numbered item', '1) item', '**bold**', 'a_b_c', 'https://example.com', 'a@example.com', 'www.example.com', '끝 공백  ', '# 제목', '---', 'a &amp; b', '여러\n줄'])('preserves Markdown output for %s', text => {
    const expected = renderToStaticMarkup(createElement(Markdown, { remarkPlugins: [remarkGfm], children: text }));
    const actual = renderToStaticMarkup(createElement(MemoMarkdown, { text }));
    // 링크는 기존 메모 정책대로 span 으로 그리므로 그 밖의 결과를 대조한다.
    if (text.includes('://') || text.includes('@') || text.includes('www.')) {
      expect(actual).toContain('<span'); expect(actual).not.toContain('<a ');
    } else expect(actual.slice(actual.indexOf('>') + 1, -6)).toBe(expected);
  });
});

it('keeps a memo-owned image token round-trippable in the context-free renderer', () => {
  const image = memoImageMarkdown({ id: 'asset-12345678', name: '[plan] & photo.png' }, 300);
  const actual = renderToStaticMarkup(createElement(MemoMarkdown, { text: `before\n${image}` }));
  expect(actual).toContain('\\[plan\\] \\&amp; photo.png');
  expect(actual).toContain('&quot;vibisual-width=300&quot;');
  expect(actual).toContain('>[plan] &amp; photo.png</span>');
  expect(actual).not.toContain('<img');
});

describe('memo link addresses', () => {
  it('keeps local file paths pasted from the IDE so re-reading the block does not blank them', () => {
    const html = renderToStaticMarkup(createElement(MemoMarkdown, { text: '[mover](C:/Game/Mover.cpp#L10) [f](file:///tmp/a) [x](javascript:alert(1))' }));
    expect(html).toContain('data-href="C:/Game/Mover.cpp#L10"');
    expect(html).toContain('data-href="file:///tmp/a"');
    expect(html).not.toContain('javascript:');
  });
});
