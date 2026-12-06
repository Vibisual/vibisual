/**
 * §5.5 #17 「붙여넣기 자동 압축」 — 붙여넣은 긴 글에서 뜻이 바뀌지 않는 군더더기만 걷는다.
 * 규칙 순서와 하지 않는 것(요약·생략·줄 가운데 공백)은 SSOT 그 절 (B)(C). 표지 문구는 화면 언어라 호출부가 준다.
 */
import { estimateTokens } from './constants.js';

export const PASTE_COMPACT = {
  /** UTF-16 길이. 이보다 짧은 붙여넣기(주소·한 줄)는 판정하지 않는다. */
  MIN_CHARS: 400,
  /** 넘으면 손대지 않는다 — 입력칸 자체가 버거운 크기다(측정은 SSOT 그 절 (G)). */
  MAX_CHARS: 2_000_000,
  /** 아낀 양이 둘 중 하나라도 못 미치면 원문 그대로 둔다 — 줄일 게 없는 붙여넣기에 알림이 서면 소음이다. */
  MIN_SAVED_TOKENS: 16,
  MIN_SAVED_RATIO: 0.02,
  /** 같은 줄·묶음이 이 횟수 이상 연달아 나와야 표지로 접는다. */
  MIN_REPEATS: 3,
  MAX_BLOCK_LINES: 8,
} as const;

export type PasteCompactLimits = { readonly [K in keyof typeof PASTE_COMPACT]: number };

/** 걷은 것의 개수 — 알림이 항목별로 적는다. 0 이면 그 규칙은 아무것도 바꾸지 않았다. */
export interface PasteCompactionStats {
  /** NFC 로 합치며 줄어든 UTF-16 길이. */
  recomposed: number;
  /** CR 다시 그리기로 덮여 사라진 조각 수. */
  overwrites: number;
  /** 지운 ANSI/VT 이스케이프 수. */
  escapes: number;
  /** 지운 제어·보이지 않는 글자 수(백스페이스 포함). */
  invisibles: number;
  /** 보통 공백·줄바꿈으로 바꾼 특수 공백·줄 구분자 수. */
  spaces: number;
  /** 지운 줄 끝 공백·탭 글자 수. */
  trailing: number;
  /** 공통 들여쓰기로 지운 글자 수. */
  indent: number;
  /** 지운 빈 줄 수. */
  blankLines: number;
  /** 표지로 접힌 줄 수(남긴 한 벌은 세지 않는다). */
  repeatedLines: number;
}

export interface PasteCompactionMarkers {
  /** `lines` 줄(1 = 한 줄)이 `count` 번 더 반복됐다는 표지. 줄바꿈 없는 한 줄. */
  repeat: (lines: number, count: number) => string;
}

export interface PasteCompactionResult {
  text: string;
  stats: PasteCompactionStats;
}

export interface PasteCompactionPlan extends PasteCompactionResult {
  /** `estimateTokens` 어림값. */
  beforeTokens: number;
  afterTokens: number;
}

// OSC·DCS 류는 끝맺음이 없으면 줄 끝까지 훑으므로 길이를 묶는다 — 없으면 끝맺지 않은 시작이 많은 글에서 제곱 시간이 된다.
const ESCAPE_SOURCE = String.raw`\x1b[\]PX^_][^\x07\x1b\n]{0,4096}(?:\x07|\x1b\\)|(?:\x1b\[|\x9b)[0-?]*[ -/]*[@-~]|\x1b[ -/]+[0-~]|\x1b[0-~]`;
// 탭·줄바꿈만 남긴다. CR 은 앞 단계가 이미 다 풀었다.
const CONTROL_SOURCE = String.raw`[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f]`;
// ZWJ·ZWNJ·방향 표시·이체자 선택자는 빼면 이모지와 문자 체계가 깨진다 — 여기 넣지 마라.
const INVISIBLE_SOURCE = `[${String.fromCharCode(0x200b, 0x2060, 0xfeff, 0xad)}]`;
// 전각 공백 U+3000 은 CJK 조판 공백이라 넣지 않는다.
const ODD_SPACE_SOURCE = `[${String.fromCharCode(0xa0, 0x2000)}-${String.fromCharCode(0x200a, 0x202f, 0x205f)}]`;

const NOISE = new RegExp(`${ESCAPE_SOURCE}|${CONTROL_SOURCE}|${INVISIBLE_SOURCE}|${ODD_SPACE_SOURCE}`, 'g');
const ESCAPE_AT = new RegExp(ESCAPE_SOURCE, 'y');
const ERASE_IN_LINE = /^(?:\x1b\[|\x9b)([0-2]?)K$/;
const C0_C1 = /[\x00-\x08\x0b-\x1f\x7f-\x9f]/;
const LINE_SEPARATORS = new RegExp(`[${String.fromCharCode(0x2028, 0x2029)}]`, 'g');

function emptyStats(): PasteCompactionStats {
  return {
    recomposed: 0, overwrites: 0, escapes: 0, invisibles: 0, spaces: 0,
    trailing: 0, indent: 0, blankLines: 0, repeatedLines: 0,
  };
}

function isOddSpace(code: number): boolean {
  return code === 0xa0 || (code >= 0x2000 && code <= 0x200a) || code === 0x202f || code === 0x205f;
}

function eraseInLine(cells: string[], col: number, mode: string): void {
  if (mode === '' || mode === '0') cells.length = Math.min(cells.length, col);
  else if (mode === '1') for (let c = 0; c <= col && c < cells.length; c++) cells[c] = ' ';
  else cells.fill(' ');
}

/**
 * CR·백스페이스가 든 한 줄을 터미널이 마지막으로 보여 준 모습으로 — 진행 막대·스피너·겹쳐 찍은 굵은 글씨.
 * 칸은 코드 포인트 하나씩이다(넓은 글자·탭 정지는 따지지 않는다 — 진행 막대는 다시 그릴 때 줄 전체를 덮는다).
 */
function emulateLine(line: string, stats: PasteCompactionStats): string {
  const cells: string[] = [];
  let col = 0;
  let redraw = false;
  let i = 0;
  while (i < line.length) {
    const ch = line[i]!;
    if (ch === '\x1b' || ch === '\x9b') {
      ESCAPE_AT.lastIndex = i;
      const escape = ESCAPE_AT.exec(line);
      if (escape) {
        stats.escapes += 1;
        const erase = ERASE_IN_LINE.exec(escape[0]);
        if (erase) eraseInLine(cells, col, erase[1] ?? '');
        i += escape[0].length;
        continue;
      }
    }
    if (ch === '\r') { col = 0; redraw = cells.length > 0; i += 1; continue; }
    if (ch === '\b') { stats.invisibles += 1; col = Math.max(0, col - 1); i += 1; continue; }
    const glyph = String.fromCodePoint(line.codePointAt(i)!);
    i += glyph.length;
    if (C0_C1.test(glyph)) { stats.invisibles += 1; continue; }
    if (redraw) { stats.overwrites += 1; redraw = false; }
    cells[col] = glyph;
    col += 1;
  }
  let out = '';
  for (let c = 0; c < cells.length; c++) out += cells[c] ?? ' ';
  return out;
}

function stripNoise(text: string, stats: PasteCompactionStats): string {
  return text.replace(NOISE, (match: string): string => {
    if (match.length > 1) { stats.escapes += 1; return ''; }
    if (isOddSpace(match.charCodeAt(0))) { stats.spaces += 1; return ' '; }
    stats.invisibles += 1;
    return '';
  });
}

function leadingWhitespace(line: string): string {
  let end = 0;
  while (end < line.length && (line[end] === ' ' || line[end] === '\t')) end += 1;
  return line.slice(0, end);
}

/** 모든 줄에 공통인 앞 공백만 — 첫 줄만 덜 들여 쓴 코드를 "맞춰" 주면 파이썬의 몸체가 무너진다. */
function dedent(lines: string[], stats: PasteCompactionStats): string[] {
  let prefix: string | null = null;
  for (const line of lines) {
    if (line.length === 0) continue;
    const lead = leadingWhitespace(line);
    if (prefix === null) { prefix = lead; continue; }
    let same = 0;
    while (same < prefix.length && same < lead.length && prefix[same] === lead[same]) same += 1;
    prefix = prefix.slice(0, same);
    if (prefix.length === 0) return lines;
  }
  if (!prefix) return lines;
  const cut = prefix.length;
  return lines.map((line) => {
    if (line.length === 0) return line;
    stats.indent += cut;
    return line.slice(cut);
  });
}

function collapseBlankRuns(lines: string[], stats: PasteCompactionStats): string[] {
  const out: string[] = [];
  for (const line of lines) {
    if (line.length === 0 && out.length > 0 && out[out.length - 1]!.length === 0) {
      stats.blankLines += 1;
      continue;
    }
    out.push(line);
  }
  return out;
}

function sameBlock(lines: string[], a: number, b: number, size: number): boolean {
  for (let j = 0; j < size; j++) if (lines[a + j] !== lines[b + j]) return false;
  return true;
}

interface RepeatRun { size: number; copies: number; saved: number; marker: string }

/** 이 자리에서 시작하는 반복 중 가장 많이 아끼는 것. 표지가 아끼는 양보다 길면 접지 않는다. */
function bestRepeatAt(lines: string[], at: number, markers: PasteCompactionMarkers, limits: PasteCompactLimits): RepeatRun | null {
  let best: RepeatRun | null = null;
  for (let size = 1; size <= limits.MAX_BLOCK_LINES && at + size * limits.MIN_REPEATS <= lines.length; size++) {
    if (lines[at + size] !== lines[at]) continue;
    let copies = 1;
    while (at + (copies + 1) * size <= lines.length && sameBlock(lines, at, at + copies * size, size)) copies += 1;
    if (copies < limits.MIN_REPEATS) continue;
    let chars = 0;
    for (let j = 0; j < size; j++) chars += lines[at + j]!.length + 1;
    if (chars === size) continue;
    const marker = leadingWhitespace(lines[at]!) + markers.repeat(size, copies - 1);
    const saved = (copies - 1) * chars - (marker.length + 1);
    if (saved > 0 && (best === null || saved > best.saved)) best = { size, copies, saved, marker };
  }
  return best;
}

function foldRepeats(lines: string[], markers: PasteCompactionMarkers, limits: PasteCompactLimits, stats: PasteCompactionStats): string[] {
  const out: string[] = [];
  let at = 0;
  while (at < lines.length) {
    const run = bestRepeatAt(lines, at, markers, limits);
    if (run === null) { out.push(lines[at]!); at += 1; continue; }
    for (let j = 0; j < run.size; j++) out.push(lines[at + j]!);
    out.push(run.marker);
    stats.repeatedLines += (run.copies - 1) * run.size;
    at += run.copies * run.size;
  }
  return out;
}

/** 규칙 전부를 SSOT (B) 순서로 돌린다. 길이·아낀 양 문턱은 보지 않는다 — 그건 `planPasteCompaction`. */
export function compactPastedText(
  raw: string, markers: PasteCompactionMarkers, limits: PasteCompactLimits = PASTE_COMPACT,
): PasteCompactionResult {
  const stats = emptyStats();
  let text = raw.normalize('NFC');
  stats.recomposed = Math.max(0, raw.length - text.length);
  text = text.replace(/\r\n/g, '\n').replace(LINE_SEPARATORS, (): string => { stats.spaces += 1; return '\n'; });
  if (!text.includes('\n')) text = text.replace(/\r/g, '\n');
  if (text.includes('\r') || text.includes('\b')) {
    text = text.split('\n')
      .map((line) => (line.includes('\r') || line.includes('\b') ? emulateLine(line, stats) : line))
      .join('\n');
  }
  text = stripNoise(text, stats).replace(/[ \t]+$/gm, (tail: string): string => { stats.trailing += tail.length; return ''; });
  let lines = dedent(text.split('\n'), stats);
  lines = collapseBlankRuns(lines, stats);
  lines = foldRepeats(lines, markers, limits, stats);
  return { text: lines.join('\n'), stats };
}

/** 붙여넣기 하나를 바꿔 넣을지. `null` = 원문 그대로(짧다·너무 크다·아낄 게 문턱 아래). */
export function planPasteCompaction(
  raw: string, markers: PasteCompactionMarkers, limits: PasteCompactLimits = PASTE_COMPACT,
): PasteCompactionPlan | null {
  if (raw.length < limits.MIN_CHARS || raw.length > limits.MAX_CHARS) return null;
  const result = compactPastedText(raw, markers, limits);
  if (result.text === raw) return null;
  const beforeTokens = estimateTokens(raw);
  const afterTokens = estimateTokens(result.text);
  const saved = beforeTokens - afterTokens;
  if (saved < limits.MIN_SAVED_TOKENS || saved < beforeTokens * limits.MIN_SAVED_RATIO) return null;
  return { ...result, beforeTokens, afterTokens };
}
