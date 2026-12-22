/**
 * §4 [바뀐 점] — 업데이트 피드가 준 릴리스 노트를 화면에 그릴 마크다운으로 옮긴다.
 * GitHub 피드는 완성된 HTML 을 준다. 밖에서 온 글이라 태그를 그대로 넘기지 않고, 아는 서식만 옮긴 뒤 나머지는 글자만 남긴다(링크 주소·그림·스크립트는 버린다).
 */

/** 받아들이는 원문 크기. 실제 릴리스 노트는 10~20KB 다. */
const MAX_RAW_CHARS = 200_000;
/** 화면에 넘기는 크기 — 상태가 진행률마다 모든 창으로 나간다. */
export const MAX_NOTES_CHARS = 30_000;

/** `.github/scripts/release-notes.mjs` 가 적는 절 제목·끝줄. 바꾸면 양쪽을 같이 바꾼다(시험이 대조한다). */
const CHANGES_HEADING = /^#{1,6} what changed\b/i;
const HISTORY_LINE = /^\*\*full history:?\*\*/i;

const NAMED_ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };

function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (whole, body: string) => {
    if (!body.startsWith('#')) return NAMED_ENTITIES[body.toLowerCase()] ?? whole;
    const code = /^#x/i.test(body) ? Number.parseInt(body.slice(2), 16) : Number(body.slice(1));
    const readable = code >= 0x20 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff);
    return readable ? String.fromCodePoint(code) : '';
  });
}

/** 원문의 글자가 마크다운 서식으로 읽히지 않게 한다. 낱말 안의 `_` 는 서식이 아니라 그대로 둔다. */
function escapeText(text: string): string {
  return text
    .replace(/[\\`*[\]<>~|]/g, '\\$&')
    .replace(/(?<![\p{L}\p{N}])_|_(?![\p{L}\p{N}])/gu, '\\_')
    .replace(/&(?=#?\w+;)/g, '\\&');
}

/** 줄 맨 앞에서만 서식이 되는 글자(제목·목록·구분선). */
function escapeLineStart(text: string): string {
  return text.replace(/^([-+#=])/, '\\$1').replace(/^(\d{1,9})([.)])(?=\s|$)/, '$1\\$2');
}

/** 글자 속의 백틱 묶음보다 긴 울타리 — 짧으면 코드가 중간에서 끊긴다. */
function fenceFor(text: string, min: number): string {
  let longest = min - 1;
  for (const run of text.matchAll(/`+/g)) longest = Math.max(longest, run[0].length);
  return '`'.repeat(longest + 1);
}

function codeSpan(raw: string): string {
  const text = raw.replace(/\s+/g, ' ').trim();
  if (!text) return '';
  const fence = fenceFor(text, 1);
  return fence.length > 1 ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

/** 서식 표시는 글자에 바로 붙어야 먹는다 — 태그 안쪽 끝의 빈칸을 밖으로 뺀다. */
function wrapInline(raw: string, mark: string): string {
  const text = raw.trim();
  if (!text) return raw;
  const start = raw.indexOf(text);
  return `${raw.slice(0, start)}${mark}${text}${mark}${raw.slice(start + text.length)}`;
}

const INLINE_MARKS: Record<string, string> = { strong: '**', b: '**', em: '*', i: '*' };
/** 줄을 끊는 태그. 그 밖의 모르는 태그는 없는 셈 치고 글자만 잇는다. */
const BLOCK_TAGS = new Set(['p', 'div', 'section', 'blockquote', 'table', 'thead', 'tbody', 'tr', 'details', 'summary', 'dl', 'dt', 'dd']);
/** 속의 글자까지 버리는 태그. */
const DROPPED_TAGS = new Set(['script', 'style', 'template', 'svg', 'iframe', 'object', 'noscript']);

/** 겹친 서식·목록을 따라가는 깊이. 닫지 않은 태그만 잔뜩 온 글에서 일이 제곱으로 불지 않게 묶는다. */
const MAX_NESTING = 8;

interface ListLevel { ordered: boolean; count: number; outer: string; indent: string }

/** 아는 서식(제목·문단·목록·굵게·기울임·코드)만 마크다운으로 옮긴다. 원문 길이에 비례하는 한 번 훑기다. */
export function htmlToMarkdown(html: string): string {
  const out: string[] = [];
  const lists: ListLevel[] = [];
  const marks: Array<{ tag: string; before: string }> = [];
  let line = '';
  let prefix = '';
  let lastWasItem = false;
  let dropping: string | null = null;
  let pre: string | null = null;

  const indent = (): string => lists.at(-1)?.indent ?? '';
  const push = (text: string, item: boolean): void => {
    if (out.length > 0 && !(item && lastWasItem)) out.push('');
    out.push(text);
    lastWasItem = item;
  };
  const flush = (): void => {
    // 문단을 넘어 닫히지 않은 서식은 여기서 닫는다 — 남기면 다음 문단의 글자가 표시로 읽힌다.
    while (marks.length > 0) closeMark(marks.at(-1)!.tag);
    const text = line.replace(/\s+/g, ' ').trim();
    line = '';
    if (!text) return;
    const isItem = prefix !== '' && !prefix.startsWith('#');
    push(prefix ? `${prefix}${text}` : `${indent()}${escapeLineStart(text)}`, isItem);
    prefix = '';
  };
  const closeMark = (tag: string): void => {
    let at = marks.length - 1;
    while (at >= 0 && marks[at]!.tag !== tag) at -= 1;
    if (at < 0) return;
    // 짝이 어긋나면 안쪽에서 열린 것부터 닫는다.
    while (marks.length > at) {
      const mark = marks.pop()!;
      const body = line;
      line = mark.before + (mark.tag === 'code' ? codeSpan(body) : wrapInline(body, INLINE_MARKS[mark.tag]!));
    }
  };

  let i = 0;
  while (i < html.length) {
    const open = html.indexOf('<', i);
    const textEnd = open < 0 ? html.length : open;
    if (textEnd > i && dropping === null) {
      const text = decodeEntities(html.slice(i, textEnd));
      if (pre !== null) pre += text;
      else line += marks.some((mark) => mark.tag === 'code') ? text : escapeText(text.replace(/\s+/g, ' '));
    }
    if (open < 0) break;
    if (html.startsWith('<!--', open)) {
      const end = html.indexOf('-->', open + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    const close = html.indexOf('>', open);
    if (close < 0) break;
    i = close + 1;
    const head = /^<(\/?)([a-z][a-z0-9]*)/i.exec(html.slice(open, Math.min(close, open + 24)));
    if (!head) continue;
    const closing = head[1] === '/';
    const tag = head[2]!.toLowerCase();

    if (dropping !== null) { if (closing && tag === dropping) dropping = null; continue; }
    if (DROPPED_TAGS.has(tag)) { if (!closing && html[close - 1] !== '/') dropping = tag; continue; }
    if (tag === 'pre') {
      if (!closing) { flush(); pre = ''; continue; }
      if (pre === null) continue;
      const body = pre.replace(/^\n+|\s+$/g, '');
      pre = null;
      if (!body) continue;
      const fence = fenceFor(body, 3);
      const text = [fence, ...body.split('\n'), fence].map((row) => `${indent()}${row}`).join('\n');
      push(text, false);
      prefix = '';
      continue;
    }
    if (pre !== null) continue;

    if (tag === 'code' || INLINE_MARKS[tag] !== undefined) {
      if (closing) closeMark(tag);
      else if (marks.length < MAX_NESTING) { marks.push({ tag, before: line }); line = ''; }
    } else if (/^h[1-6]$/.test(tag)) {
      flush();
      prefix = closing ? '' : `${'#'.repeat(Number(tag[1]))} `;
    } else if (tag === 'ul' || tag === 'ol') {
      flush();
      prefix = '';
      if (closing) lists.pop();
      else {
        const outer = indent();
        const step = lists.length < MAX_NESTING ? (tag === 'ol' ? '   ' : '  ') : '';
        lists.push({ ordered: tag === 'ol', count: 0, outer, indent: `${outer}${step}` });
      }
    } else if (tag === 'li') {
      flush();
      prefix = '';
      const level = lists.at(-1);
      if (!closing) {
        if (level) level.count += 1;
        prefix = level?.ordered ? `${level.outer}${level.count}. ` : `${level?.outer ?? ''}- `;
      }
    } else if (tag === 'hr') {
      flush();
      push('---', false);
    } else if (tag === 'br' || tag === 'td' || tag === 'th') {
      line += ' ';
    } else if (BLOCK_TAGS.has(tag)) {
      flush();
    }
  }
  flush();
  return out.join('\n');
}

/** "What changed" 절만 남긴다 — 앞의 다운로드 안내와 끝의 이력 링크는 앱 안에서 쓸모가 없다. 그 절이 없으면 전부. */
function pickChanges(markdown: string): string {
  const lines = markdown.split('\n');
  const start = lines.findIndex((line) => CHANGES_HEADING.test(line));
  if (start < 0) return markdown;
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => HISTORY_LINE.test(line));
  return (end < 0 ? rest : rest.slice(0, end)).join('\n');
}

function capAtLine(text: string): string {
  if (text.length <= MAX_NOTES_CHARS) return text;
  const cut = text.lastIndexOf('\n', MAX_NOTES_CHARS);
  return `${text.slice(0, cut > 0 ? cut : MAX_NOTES_CHARS).trimEnd()}\n\n…`;
}

/** 피드가 준 값 → [바뀐 점] 마크다운. 글이 없거나 글자가 아니면 undefined(단추를 띄우지 않는다). */
export function toReleaseNotesMarkdown(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const source = raw.slice(0, MAX_RAW_CHARS).replace(/\r\n?/g, '\n').trim();
  if (!source) return undefined;
  const markdown = /^<[a-z!/]/i.test(source) ? htmlToMarkdown(source) : source;
  return capAtLine(pickChanges(markdown).trim()) || undefined;
}
