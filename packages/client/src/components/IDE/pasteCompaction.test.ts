import { describe, expect, it } from 'vitest';
import {
  PASTE_COMPACT,
  compactPastedText,
  estimateTokens,
  planPasteCompaction,
  type PasteCompactionMarkers,
} from '@vibisual/shared';
import { locateCompacted } from '../../hooks/usePasteCompaction.js';

/** §5.5 #17 「붙여넣기 자동 압축」 — 무손실 규칙 (B) · 하지 않는 것 (C) · 문턱 (A). OS 마다 다른 클립보드 글(CRLF·NFD)도 여기서 고정한다. */

const markers: PasteCompactionMarkers = {
  repeat: (lines, count) => (lines === 1 ? `[line x${count}]` : `[${lines} lines x${count}]`),
};
const ch = (...codes: number[]): string => String.fromCharCode(...codes);
const ESC = '\x1b';
const compact = (raw: string): string => compactPastedText(raw, markers).text;

describe('compactPastedText — line breaks from each OS clipboard', () => {
  it('turns Windows CRLF into LF', () => {
    expect(compact('a\r\nb\r\nc')).toBe('a\nb\nc');
  });

  it('reads CR-only text (old spreadsheet exports) as line breaks', () => {
    expect(compact('a\rb\rc')).toBe('a\nb\nc');
  });

  it('joins macOS decomposed Hangul (NFD) into composed syllables', () => {
    const nfd = '한글 파일.txt'.normalize('NFD');
    const result = compactPastedText(nfd, markers);
    expect(result.text).toBe('한글 파일.txt'.normalize('NFC'));
    expect(result.stats.recomposed).toBe(nfd.length - result.text.length);
  });

  it('turns Unicode line and paragraph separators into LF', () => {
    expect(compact(`a${ch(0x2028)}b${ch(0x2029)}c`)).toBe('a\nb\nc');
  });
});

describe('compactPastedText — terminal output', () => {
  it('strips color codes and counts them', () => {
    const result = compactPastedText(`${ESC}[32mPASS${ESC}[0m one\n${ESC}[1;31mFAIL${ESC}[0m two`, markers);
    expect(result.text).toBe('PASS one\nFAIL two');
    expect(result.stats.escapes).toBe(4);
  });

  it('keeps only the last redraw of a progress line', () => {
    const result = compactPastedText('Downloading  10%\rDownloading  55%\rDownloading 100%\nDone', markers);
    expect(result.text).toBe('Downloading 100%\nDone');
    expect(result.stats.overwrites).toBe(2);
  });

  it('treats erase-in-line after CR as clearing the old text', () => {
    expect(compact(`Downloading 100%\r${ESC}[KDone\nnext`)).toBe('Done\nnext');
  });

  it('overlays a shorter redraw without erase the way a terminal shows it', () => {
    expect(compact('abcdef\rXY\nnext')).toBe('XYcdef\nnext');
  });

  it('resolves backspace overstrike (bold and underline) from man pages', () => {
    expect(compact('N\bNA\bAM\bME\bE _\bu_\bs_\be')).toBe('NAME use');
  });

  it('drops OSC hyperlinks and window titles but keeps their visible text', () => {
    expect(compact(`${ESC}]8;;https://example.com${ESC}\\link${ESC}]8;;${ESC}\\ ${ESC}]0;title\x07end`)).toBe('link end');
  });

  it('removes a stray ESC and other control characters but keeps tabs', () => {
    expect(compact(`a\x07b\x00c\td${ESC}\ne`)).toBe('abc\td\ne');
  });
});

describe('compactPastedText — invisible and special characters', () => {
  it('removes zero-width space, BOM, word joiner and soft hyphen', () => {
    const result = compactPastedText(`${ch(0xfeff)}hy${ch(0xad)}phen${ch(0x200b)}ated${ch(0x2060)}!`, markers);
    expect(result.text).toBe('hyphenated!');
    expect(result.stats.invisibles).toBe(4);
  });

  it('keeps ZWJ emoji sequences, variation selectors and direction marks', () => {
    const family = `👨${ch(0x200d)}👩${ch(0x200d)}👧`;
    const heart = `❤${ch(0xfe0f)}`;
    const rtl = `${ch(0x200f)}שלום`;
    const raw = `${family} ${heart} ${rtl}`;
    expect(compact(raw)).toBe(raw);
  });

  it('turns NBSP and typographic spaces into plain spaces but keeps the ideographic space', () => {
    const result = compactPastedText(`a${ch(0xa0)}b${ch(0x2009)}c${ch(0x3000)}d`, markers);
    expect(result.text).toBe(`a b c${ch(0x3000)}d`);
    expect(result.stats.spaces).toBe(2);
  });
});

describe('compactPastedText — whitespace and layout', () => {
  it('strips trailing spaces and tabs on every line', () => {
    const result = compactPastedText('one  \ntwo\t\n   \nthree ', markers);
    expect(result.text).toBe('one\ntwo\n\nthree');
    expect(result.stats.trailing).toBe(7);
  });

  it('removes indentation shared by every line and keeps the relative indentation', () => {
    const result = compactPastedText('    def f():\n        return 1\n\n    x = f()', markers);
    expect(result.text).toBe('def f():\n    return 1\n\nx = f()');
    expect(result.stats.indent).toBe(12);
  });

  it('does not dedent when one line starts at column zero (a Python body must stay indented)', () => {
    const code = 'def f():\n    return 1\n    pass';
    expect(compact(code)).toBe(code);
  });

  it('collapses runs of blank lines to one', () => {
    const result = compactPastedText('a\n\n\n\nb\n\n\nc', markers);
    expect(result.text).toBe('a\n\nb\n\nc');
    expect(result.stats.blankLines).toBe(3);
  });

  it('keeps one trailing newline so text typed after the paste stays on its own line', () => {
    expect(compact('a\nb\n\n\n')).toBe('a\nb\n');
  });

  it('leaves interior runs of spaces alone (string values and fixed-width columns)', () => {
    const table = 'PID   USER     COMMAND\n1     root     node  server.js';
    expect(compact(table)).toBe(table);
  });

  it('leaves ordinary code untouched', () => {
    const code = 'if (a) {\n  if (b) {\n    x();\n  }\n}\n';
    expect(compact(code)).toBe(code);
  });
});

describe('compactPastedText — repeated lines', () => {
  it('folds a line repeated three or more times into one copy and a count marker', () => {
    const line = 'retrying connection to database...';
    const result = compactPastedText(`start\n${`${line}\n`.repeat(6)}ok`, markers);
    expect(result.text).toBe(`start\n${line}\n[line x5]\nok`);
    expect(result.stats.repeatedLines).toBe(5);
  });

  it('folds a repeated multi-line block and indents the marker like the block', () => {
    const block = '  at foo (a.js:1:1)\n  at bar (b.js:2:2)\n';
    expect(compact(`Error\n${block.repeat(4)}end`))
      .toBe('Error\n  at foo (a.js:1:1)\n  at bar (b.js:2:2)\n  [2 lines x3]\nend');
  });

  it('does not fold a line that appears only twice', () => {
    const twice = 'same line here\nsame line here\nother';
    expect(compact(twice)).toBe(twice);
  });

  it('does not fold when the marker would cost more than it saves', () => {
    const braces = 'x\n}\n}\n}\ny';
    expect(compact(braces)).toBe(braces);
  });

  it('writes the marker the caller gives (the screen language)', () => {
    const korean: PasteCompactionMarkers = { repeat: (_lines, count) => `[위 줄이 ${count}번 더 반복됨]` };
    expect(compactPastedText('같은 로그 줄입니다 계속 나옵니다\n'.repeat(4), korean).text)
      .toBe('같은 로그 줄입니다 계속 나옵니다\n[위 줄이 3번 더 반복됨]\n');
  });

  it('keeps the count, so the folded text expands back to the original lines', () => {
    const raw = ['job 0 queued', 'job 1 queued', ...Array<string>(10).fill('heartbeat ok'), 'done'].join('\n');
    const expanded = compact(raw).split('\n').flatMap((line, i, all): string[] => {
      const marker = /^\[line x(\d+)\]$/.exec(line);
      return marker ? Array<string>(Number(marker[1])).fill(all[i - 1]!) : [line];
    }).join('\n');
    expect(expanded).toBe(raw);
  });

  it('stays linear on a huge run of the same line', () => {
    const raw = 'a\n'.repeat(500_000);
    const started = performance.now();
    const result = compactPastedText(raw, markers);
    expect(performance.now() - started).toBeLessThan(2000);
    expect(result.text).toBe('a\n[line x499999]\n');
  });
});

describe('planPasteCompaction — whether to replace the paste', () => {
  const noisyLog = Array.from({ length: 60 }, (_, i) => `${ESC}[32m[INFO]${ESC}[0m request ${i} handled   `).join('\n');

  it('returns the compacted text with token estimates for a long noisy paste', () => {
    const plan = planPasteCompaction(noisyLog, markers);
    expect(plan).not.toBeNull();
    expect(plan!.text).toBe(Array.from({ length: 60 }, (_, i) => `[INFO] request ${i} handled`).join('\n'));
    expect(plan!.beforeTokens).toBe(estimateTokens(noisyLog));
    expect(plan!.afterTokens).toBe(estimateTokens(plan!.text));
    expect(plan!.afterTokens).toBeLessThan(plan!.beforeTokens);
  });

  it('leaves short pastes alone even when they are noisy', () => {
    const short = `${ESC}[31mERR${ESC}[0m  `;
    expect(short.length).toBeLessThan(PASTE_COMPACT.MIN_CHARS);
    expect(planPasteCompaction(short, markers)).toBeNull();
  });

  it('leaves a long clean paste alone (nothing worth a notice)', () => {
    const prose = Array.from({ length: 20 }, (_, i) => `Sentence ${i} of a clean article without any noise.`).join('\n');
    expect(prose.length).toBeGreaterThanOrEqual(PASTE_COMPACT.MIN_CHARS);
    expect(planPasteCompaction(prose, markers)).toBeNull();
  });

  it('needs the ratio threshold as well as the token threshold', () => {
    const raw = Array.from({ length: 200 }, (_, i) => `Sentence ${i} of a clean article without any noise.${i % 10 === 0 ? '   ' : ''}`).join('\n');
    const saved = estimateTokens(raw) - estimateTokens(compact(raw));
    expect(saved).toBeGreaterThanOrEqual(PASTE_COMPACT.MIN_SAVED_TOKENS);
    expect(saved).toBeLessThan(estimateTokens(raw) * PASTE_COMPACT.MIN_SAVED_RATIO);
    expect(planPasteCompaction(raw, markers)).toBeNull();
  });

  it('leaves oversized pastes alone', () => {
    const huge = 'x  \n'.repeat(Math.ceil((PASTE_COMPACT.MAX_CHARS + 1) / 4));
    expect(huge.length).toBeGreaterThan(PASTE_COMPACT.MAX_CHARS);
    expect(planPasteCompaction(huge, markers)).toBeNull();
  });

  it('finds nothing more to do in its own output', () => {
    const plan = planPasteCompaction(noisyLog, markers)!;
    expect(plan.text.length).toBeGreaterThanOrEqual(PASTE_COMPACT.MIN_CHARS);
    expect(planPasteCompaction(plan.text, markers)).toBeNull();
  });
});

describe('locateCompacted — where the compacted paste sits now', () => {
  it('uses the recorded position while the text is still there', () => {
    expect(locateCompacted('ab-compact-cd', '-compact-', 2)).toBe(2);
  });

  it('finds the text after typing before it moved it', () => {
    expect(locateCompacted('xxab-compact-cd', '-compact-', 2)).toBe(4);
  });

  it('reports -1 once the text was edited away', () => {
    expect(locateCompacted('ab-compXct-cd', '-compact-', 2)).toBe(-1);
    expect(locateCompacted('anything', '', 0)).toBe(-1);
  });
});
