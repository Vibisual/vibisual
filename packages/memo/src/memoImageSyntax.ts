import { MEMO } from './config.js';
import type { MemoAttachment } from './types.js';

export interface MemoImage {
  assetId: string;
  alt: string;
  width?: number;
}

const DESTINATION = 'memo-asset/';
const ID = 'asset-[a-zA-Z0-9-]{8,80}';
const WIDTH_TITLE = 'vibisual-width=';
const ALT_MARKS = /[\\[\]*_`~&<>]/g;
const ALT_ESCAPES = /\\([\\[\]*_`~&<>])/g;
const IMAGE = new RegExp(`^!\\[((?:\\\\[^\\r\\n]|[^\\\\\\[\\]\\r\\n])*)\\]\\(${DESTINATION}(${ID})(?: "${WIDTH_TITLE}([1-9]\\d{0,3})")?\\)$`);

function imageParts(source: string): RegExpExecArray | null {
  const parts = IMAGE.exec(source);
  return parts?.[0] === source ? parts : null;
}

function imageWidth(value: number): number | undefined {
  return Number.isInteger(value) && value >= MEMO.imageMinWidth && value <= MEMO.imageMaxWidth ? value : undefined;
}

export function memoImageMarkdown(asset: Pick<MemoAttachment, 'id' | 'name'>, width?: number): string {
  const alt = asset.name.replace(/[\r\n\t]/g, ' ').replace(ALT_MARKS, '\\$&');
  const title = width !== undefined && imageWidth(width) ? ` "${WIDTH_TITLE}${width}"` : '';
  return `![${alt}](${DESTINATION}${asset.id}${title})`;
}

export function readMemoImage(source: string): MemoImage | null {
  const parts = imageParts(source);
  if (!parts) return null;
  const width = imageWidth(Number(parts[3]));
  return { assetId: parts[2]!, alt: parts[1]!.replace(ALT_ESCAPES, '$1'), ...(width !== undefined ? { width } : {}) };
}

export function changeMemoImageDestination(source: string, destination: string, keepWidth = true): string {
  const parts = imageParts(source);
  if (!parts) return source;
  const title = keepWidth && parts[3] ? ` "${WIDTH_TITLE}${parts[3]}"` : '';
  return `![${parts[1]}](${destination}${title})`;
}

export function memoImageDestination(assetId: string): string { return DESTINATION + assetId; }
export function hasMemoImageDestination(body: string): boolean { return body.includes(DESTINATION); }

export function resizeMemoImageSource(source: string, width: number): string | null {
  const parts = imageParts(source);
  if (!parts || !Number.isFinite(width)) return null;
  const clamped = Math.min(MEMO.imageMaxWidth, Math.max(MEMO.imageMinWidth, Math.round(width)));
  return Number(parts[3]) === clamped ? null : `![${parts[1]}](${memoImageDestination(parts[2]!)} "${WIDTH_TITLE}${clamped}")`;
}
