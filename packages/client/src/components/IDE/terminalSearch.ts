/** §4 (CMD ⑫ C) — 터미널 검색의 토글·건수·강조색(순수). 화면은 `TerminalSearchBar`, 찾기는 xterm search 애드온이 한다. */
import type { ITheme } from '@xterm/xterm';
import type { ISearchOptions } from '@xterm/addon-search';
import { APP_THEME_TOKEN_SPECS } from '@vibisual/shared';

export interface TerminalSearchFlags {
  caseSensitive: boolean;
  wholeWord: boolean;
  regex: boolean;
}
export type TerminalSearchFlag = keyof TerminalSearchFlags;

export const TERMINAL_SEARCH_DEFAULTS: TerminalSearchFlags = { caseSensitive: false, wholeWord: false, regex: false };

/** 애드온이 알려 주는 결과. `resultIndex` 는 0부터, -1 = 지금 자리를 모른다(강조 상한을 넘겼다). */
export interface TerminalSearchResult {
  resultIndex: number;
  resultCount: number;
}

export function toggleSearchFlag(flags: TerminalSearchFlags, key: TerminalSearchFlag): TerminalSearchFlags {
  return { ...flags, [key]: !flags[key] };
}

/** 찾아도 되는 검색어인가. 깨진 정규식은 애드온이 던지고, 빈 글에 맞는 정규식(`a*`)은 모든 칸이 결과가 된다. */
export function isUsableSearchQuery(query: string, flags: TerminalSearchFlags): boolean {
  if (!query) return false;
  if (!flags.regex) return true;
  try { return !new RegExp(query).test(''); } catch { return false; }
}

/** `n/m` 문구. 아직 찾지 않았으면 `''`. */
export function searchCountText(result: TerminalSearchResult | null): string {
  if (!result) return '';
  if (result.resultCount <= 0) return '0/0';
  return `${result.resultIndex >= 0 ? result.resultIndex + 1 : '?'}/${result.resultCount}`;
}

/** 강조색은 `#RRGGBB` 만 읽힌다 — 투명도가 있는 테마 색(rgba)이면 기본 테마 값으로 물러선다. */
function opaqueHex(color: string | undefined, fallback: string): string {
  return color && /^#[0-9a-f]{6}$/i.test(color) ? color : fallback;
}

/** 토글 + 테마 → 애드온 옵션. `decorations` 가 없으면 애드온이 건수를 알려 주지 않는다. */
export function terminalSearchOptions(flags: TerminalSearchFlags, theme: ITheme, incremental = false): ISearchOptions {
  // 글자색은 그대로라 바탕은 어두운 회색 한 가지로 두고, 지금 자리는 테두리로 가른다(밝은 바탕이면 글자가 묻힌다).
  const background = opaqueHex(theme.brightBlack, APP_THEME_TOKEN_SPECS['terminal.brightBlack'].default);
  const accent = opaqueHex(theme.yellow, APP_THEME_TOKEN_SPECS['terminal.yellow'].default);
  return {
    ...flags,
    incremental,
    decorations: {
      matchBackground: background,
      matchOverviewRuler: background,
      activeMatchBackground: background,
      activeMatchBorder: accent,
      activeMatchColorOverviewRuler: accent,
    },
  };
}
