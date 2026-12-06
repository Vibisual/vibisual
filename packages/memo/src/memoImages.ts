import { blockAt, splitBlocks, type LiveBlock } from './client/liveBlocks.js';
import type { TextEdit } from './client/textEditing.js';
import { stripTintTags } from './tints.js';
import { changeMemoImageDestination, hasMemoImageDestination, memoImageDestination, readMemoImage, resizeMemoImageSource, type MemoImage } from './memoImageSyntax.js';

export { memoImageMarkdown, readMemoImage } from './memoImageSyntax.js';

const INLINE_MARKDOWN = /[\\`*_~\[\]<>&]/;
const FENCE = /^ {0,3}(`{3,}|~{3,})/;
const END_FENCE = /^ {0,3}(`{3,}|~{3,})[ \t]*$/;

function readBlockImage(body: string, block: LiveBlock): ReturnType<typeof readMemoImage> {
  if (block.kind === 'code') return null;
  return readMemoImage(body.slice(block.start, block.end));
}

function leavesOpenFence(source: string): boolean {
  const lastLine = source.lastIndexOf('\n');
  const open = FENCE.exec(source)?.[1];
  const close = lastLine < 0 ? null : END_FENCE.exec(source.slice(lastLine + 1));
  return !!open && (!close?.[1] || close[1][0] !== open[0] || close[1].length < open.length);
}

function isPlainParagraph(source: string): boolean {
  return !/^(?: {4}|\t)/.test(source) && splitBlocks(source)[0]?.kind === 'paragraph';
}

export function memoImageInsertionPoint(body: string, at: number): number {
  if (/[\uD800-\uDBFF]/.test(body[at - 1] ?? '') && /[\uDC00-\uDFFF]/.test(body[at] ?? '')) at++;
  const block = blockAt(splitBlocks(body), at);
  if (!block || at === block.start) return at;
  const source = body.slice(block.start, block.end);
  if (block.kind === 'code' && leavesOpenFence(source)) return block.start;
  if (at === block.end) return at;
  if (block.kind === 'paragraph' && !INLINE_MARKDOWN.test(source)) {
    if (isPlainParagraph(body.slice(block.start, at)) && isPlainParagraph(body.slice(at, block.end))) return at;
  }
  // 현재 줄을 가르면 서식이나 표 구조가 깨지는 경우에는 블록 경계를 쓴다.
  return at - block.start < block.end - at ? block.start : block.end;
}

export function insertMemoImages(body: string, at: number, images: readonly string[]): TextEdit {
  const offset = memoImageInsertionPoint(body, at);
  if (!images.length) return { value: body, start: offset, end: offset };
  const before = body.slice(0, offset);
  const after = body.slice(offset);
  const lead = !before || before.endsWith('\n') ? '' : '\n';
  const trail = after.startsWith('\n') ? '' : '\n';
  const head = before + lead + images.join('\n') + trail;
  const caret = head.length + (trail ? 0 : 1);
  return { value: head + after, start: caret, end: caret };
}

function deletionRange(body: string, start: number, end: number): [number, number] {
  if (body[end] === '\n') return [start, end + 1];
  return [start > 0 ? start - 1 : start, end];
}

export function removeMemoImage(body: string, start: number, end: number): TextEdit | null {
  if ((start > 0 && body[start - 1] !== '\n') || (end < body.length && body[end] !== '\n') || !readMemoImage(body.slice(start, end))) return null;
  const [from, to] = deletionRange(body, start, end);
  return { value: body.slice(0, from) + body.slice(to), start: from, end: from };
}

export function moveMemoImage(body: string, start: number, end: number, target: number): TextEdit | null {
  if (target >= start - 1 && target <= end + 1) return null;
  const removed = removeMemoImage(body, start, end);
  if (!removed) return null;
  const offset = target > end ? target - (body.length - removed.value.length) : target;
  return insertMemoImages(removed.value, offset, [body.slice(start, end)]);
}

export function resizeMemoImage(body: string, start: number, end: number, width: number): string | null {
  const resized = resizeMemoImageSource(body.slice(start, end), width);
  return resized === null ? null : body.slice(0, start) + resized + body.slice(end);
}

export function removeMemoImages(body: string, assetId: string): string {
  if (!hasMemoImageDestination(body)) return body;
  const offsets = new Set(splitBlocks(body).filter(block => readBlockImage(body, block)?.assetId === assetId).map(block => block.start));
  if (!offsets.size) return body;
  let at = 0;
  return body.split('\n').filter(line => {
    const keep = !offsets.has(at);
    at += line.length + 1;
    return keep;
  }).join('\n');
}

function mapMemoImages(body: string, change: (source: string, image: MemoImage, block: LiveBlock) => string): string {
  if (!hasMemoImageDestination(body)) return body;
  let result = '';
  let cursor = 0;
  for (const block of splitBlocks(body)) {
    const image = readBlockImage(body, block);
    if (!image) continue;
    result += body.slice(cursor, block.start) + change(body.slice(block.start, block.end), image, block);
    cursor = block.end;
  }
  return result + body.slice(cursor);
}

export function replaceMemoImageAsset(body: string, oldId: string, newId: string): string {
  return mapMemoImages(body, (source, { assetId }) => assetId === oldId
    ? changeMemoImageDestination(source, memoImageDestination(newId)) : source);
}

export function memoBodyDisplayText(body: string): string {
  // 글자 색 태그(M12 (F))는 목록 미리보기·제목·글자 수에 들지 않는다.
  return stripTintTags(mapMemoImages(body, (_source, { alt }) => alt));
}

export function exportMemoImages(body: string, destination: (id: string) => string | undefined): string {
  return mapMemoImages(body, (source, { assetId }, { start, end }) => {
    const link = destination(assetId);
    if (!link) return source;
    const lead = start > 1 && body[start - 2] !== '\n' ? '\n' : '';
    const trail = end < body.length - 1 && body[end + 1] !== '\n' ? '\n' : '';
    return lead + changeMemoImageDestination(source, `<${link}>`, false) + trail;
  });
}
