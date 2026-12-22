import { describe, expect, it } from 'vitest';
import { TERMINAL_SEARCH_DEFAULTS, isUsableSearchQuery, searchCountText, terminalSearchOptions, toggleSearchFlag } from './terminalSearch.js';

describe('터미널 검색 상태', () => {
  it('토글은 그 칸만 뒤집고 원본을 바꾸지 않는다', () => {
    const next = toggleSearchFlag(TERMINAL_SEARCH_DEFAULTS, 'regex');
    expect(next).toEqual({ caseSensitive: false, wholeWord: false, regex: true });
    expect(TERMINAL_SEARCH_DEFAULTS.regex).toBe(false);
  });

  it('깨진 정규식과 빈 글에 맞는 정규식은 찾지 않는다', () => {
    const regex = { ...TERMINAL_SEARCH_DEFAULTS, regex: true };
    expect(isUsableSearchQuery('(', TERMINAL_SEARCH_DEFAULTS)).toBe(true);
    expect(isUsableSearchQuery('(', regex)).toBe(false);
    expect(isUsableSearchQuery('a*', regex)).toBe(false);
    expect(isUsableSearchQuery('a+', regex)).toBe(true);
    expect(isUsableSearchQuery('', regex)).toBe(false);
  });

  it('건수는 1부터 세고 자리를 모르면 물음표로 적는다', () => {
    expect(searchCountText(null)).toBe('');
    expect(searchCountText({ resultIndex: -1, resultCount: 0 })).toBe('0/0');
    expect(searchCountText({ resultIndex: 1, resultCount: 7 })).toBe('2/7');
    expect(searchCountText({ resultIndex: -1, resultCount: 1000 })).toBe('?/1000');
  });

  it('건수가 오도록 강조색을 늘 싣고, rgba 테마 색은 #RRGGBB 로 물러선다', () => {
    const opts = terminalSearchOptions({ ...TERMINAL_SEARCH_DEFAULTS, wholeWord: true }, { yellow: '#abcdef', brightBlack: 'rgba(0, 0, 0, 0.5)' }, true);
    expect(opts).toMatchObject({ wholeWord: true, incremental: true, decorations: { activeMatchBorder: '#abcdef' } });
    expect(opts.decorations?.matchBackground).toMatch(/^#[0-9a-f]{6}$/i);
  });
});
