import type { TextFieldElement } from './textFieldActions.js';

const TEXT_FORMATS = ['text/plain', 'text/html', 'text/markdown'] as const;
type TextFormat = typeof TEXT_FORMATS[number];
type ClipboardFormats = Partial<Record<TextFormat, string>>;
export type TextFieldClipboard = string | ClipboardFormats;

function acceptsRichPaste(el: TextFieldElement): boolean {
  return el.dataset?.richPaste === 'true';
}

function textClipboardItem(items: ClipboardItem[]): ClipboardItem | undefined {
  return items.find(item => TEXT_FORMATS.some(format => item.types.includes(format)));
}

async function readClipboardFormats(item: ClipboardItem): Promise<ClipboardFormats> {
  const result: ClipboardFormats = {};
  await Promise.all(TEXT_FORMATS.filter(format => item.types.includes(format)).map(async format => {
    result[format] = await (await item.getType(format)).text();
  }));
  return result;
}

async function readRichClipboard(clipboard: Clipboard): Promise<TextFieldClipboard> {
  try {
    const item = textClipboardItem(await clipboard.read());
    if (!item) return await clipboard.readText();
    return await readClipboardFormats(item);
  } catch {
    // Rich clipboard permission can be denied while plain text is still available.
    return await clipboard.readText();
  }
}

async function readClipboardImage(item: ClipboardItem): Promise<File | null> {
  const type = item.types.find(format => format.startsWith('image/'));
  if (!type) return null;
  const blob = await item.getType(type);
  const extension = /^image\/([a-z0-9]+)/i.exec(type)?.[1];
  return new File([blob], extension ? `image.${extension}` : 'image', { type });
}

export async function readBodyClipboard(plainOnly: boolean): Promise<{
  text: string;
  html?: string;
  markdown?: string;
  files?: File[];
}> {
  const clipboard = navigator.clipboard;
  if (!plainOnly && typeof clipboard?.read === 'function') {
    try {
      const items = await clipboard.read();
      const item = textClipboardItem(items);
      const formats = item ? await readClipboardFormats(item) : {};
      const html = formats['text/html'];
      const markdown = formats['text/markdown'];
      const text = formats['text/plain'] || markdown || '';
      // Office can provide both an editable table and its bitmap preview.
      if (text || (html && /<table\b/i.test(html))) return { text, html, markdown };
      const files = (await Promise.all(items.map(image => readClipboardImage(image).catch(() => null))))
        .filter(file => file !== null);
      if (files.length) return { text, files };
      if (html) return { text, html };
    } catch { /* Rich clipboard permission can fail independently of plain text. */ }
  }
  return { text: await clipboard?.readText?.() ?? '' };
}

export function readTextFieldClipboard(el: TextFieldElement): Promise<TextFieldClipboard> | undefined {
  const clipboard = navigator.clipboard;
  if (acceptsRichPaste(el) && typeof clipboard?.read === 'function') return readRichClipboard(clipboard);
  return clipboard?.readText?.();
}

export function plainClipboardText(clipboard: TextFieldClipboard): string {
  return typeof clipboard === 'string' ? clipboard : clipboard['text/plain'] ?? clipboard['text/markdown'] ?? '';
}

/** Editors opt in so menu paste uses the same conversion and undo path as keyboard paste. */
export function dispatchTextFieldPaste(el: TextFieldElement, clipboard: TextFieldClipboard): boolean {
  if (!acceptsRichPaste(el)) return false;
  let event: ClipboardEvent;
  try {
    const data = new DataTransfer();
    const formats = typeof clipboard === 'string' ? { 'text/plain': clipboard } : clipboard;
    for (const format of TEXT_FORMATS) {
      const text = formats[format];
      if (text !== undefined) data.setData(format, text);
    }
    event = new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true });
  } catch { return false; }
  return !el.dispatchEvent(event);
}
