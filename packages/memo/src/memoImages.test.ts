import { describe, expect, it } from 'vitest';
import { MEMO } from './config.js';
import { exportMemoImages, insertMemoImages, memoImageInsertionPoint, memoImageMarkdown, moveMemoImage, readMemoImage,
  removeMemoImage, removeMemoImages, replaceMemoImageAsset, resizeMemoImage } from './memoImages.js';

const picture = { id: 'asset-12345678', name: '[사진] & 검토_본.png' };
const second = { id: 'asset-87654321', name: 'second.png' };
const image = memoImageMarkdown(picture, 320);

describe('memo body images', () => {
  it('preserves the filename and stores a bounded optional width', () => {
    expect(readMemoImage(image)).toEqual({ assetId: picture.id, alt: picture.name, width: 320 });
    expect(readMemoImage(memoImageMarkdown({ ...picture, name: 'line\nbreak.png' }))?.alt).toBe('line break.png');
    expect(readMemoImage(memoImageMarkdown(picture, MEMO.imageMaxWidth + 1))?.width).toBeUndefined();
    expect(readMemoImage(image + '\n')).toBeNull();
    expect(readMemoImage('![photo](https://example.com/photo.png)')).toBeNull();
  });

  it('places pictures at the cursor and prepares the line after them for typing', () => {
    const next = memoImageMarkdown(second);
    const edit = insertMemoImages('beforeafter', 6, [image, next]);
    expect(edit.value).toBe(`before\n${image}\n${next}\nafter`);
    expect(edit.value.slice(edit.start)).toBe('after');
    expect(insertMemoImages('first\nsecond', 5, [image]).value).toBe(`first\n${image}\nsecond`);
    expect(insertMemoImages('', 0, [image])).toEqual({ value: `${image}\n`, start: image.length + 1, end: image.length + 1 });
  });

  it('positions pictures beside rich and structural blocks without splitting them', () => {
    const rich = '**styled text**\nafter';
    expect(memoImageInsertionPoint(rich, 3)).toBe(0);
    expect(insertMemoImages(rich, 3, [image]).value).toBe(`${image}\n${rich}`);
    const code = '```js\nreturn 1;\n```';
    expect(insertMemoImages(code, code.length, [image]).value).toBe(`${code}\n${image}\n`);
    const unclosed = '```js\nreturn 1;';
    expect(insertMemoImages(unclosed, unclosed.length, [image]).value).toBe(`${image}\n${unclosed}`);
  });

  it('moves one exact placement even when the same photo appears twice', () => {
    const body = `first\n${image}\nsecond\n${image}\nlast`;
    const start = body.indexOf(image);
    const end = start + image.length;
    expect(moveMemoImage(body, start, end, 0)?.value).toBe(`${image}\nfirst\nsecond\n${image}\nlast`);
    expect(moveMemoImage(body, start, end, body.length)?.value).toBe(`first\nsecond\n${image}\nlast\n${image}\n`);
    expect(moveMemoImage(body, start, end, end + 1)).toBeNull();
    expect(removeMemoImage(body, start, end)?.value).toBe(`first\nsecond\n${image}\nlast`);
  });

  it('resizes only the target image and keeps its escaped alt text', () => {
    const body = `${image}\n${image}`;
    const value = resizeMemoImage(body, 0, image.length, 212.5)!;
    expect(value).toBe(`${memoImageMarkdown(picture, 213)}\n${image}`);
    expect(resizeMemoImage(image, 0, image.length, 320)).toBeNull();
    expect(resizeMemoImage(image, 0, image.length, 10)).toBe(memoImageMarkdown(picture, MEMO.imageMinWidth));
    expect(resizeMemoImage(image, 0, image.length, 9000)).toBe(memoImageMarkdown(picture, MEMO.imageMaxWidth));
  });

  it('updates or detaches every body placement while preserving examples inside code', () => {
    const code = `\`\`\`md\n${image}\n\`\`\``;
    const other = memoImageMarkdown(second);
    const body = `${image}\n${code}\n${other}\n${image}`;
    const changed = memoImageMarkdown({ ...picture, id: 'asset-abcdefgh' }, 320);
    expect(removeMemoImages(body, picture.id)).toBe(`${code}\n${other}`);
    expect(replaceMemoImageAsset(body, picture.id, 'asset-abcdefgh')).toBe(`${changed}\n${code}\n${other}\n${changed}`);
  });

  it('exports only mapped images and leaves existing plain Markdown intact', () => {
    const untouched = '  first\n\nlast  \n';
    expect(exportMemoImages(untouched, () => undefined)).toBe(untouched);
    const body = `before\n${image}\nafter\n${memoImageMarkdown(second)}`;
    const exported = exportMemoImages(body, id => id === picture.id ? '../attachments/image.png' : undefined);
    expect(exported).toBe(`before\n\n${image.replace(/\(.*\)$/, '(<../attachments/image.png>)')}\n\nafter\n${memoImageMarkdown(second)}`);
  });
});
