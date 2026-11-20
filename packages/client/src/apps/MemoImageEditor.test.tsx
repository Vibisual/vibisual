import { createElement, type ReactNode } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoShell } from '@vibisual/memo/client';
import { insertMemoImages, memoImageMarkdown, readMemoImage, type MemoNote } from '@vibisual/memo';
import { ImageLightboxView } from '../components/IDE/ImageAnnotator.js';
import { MemoImageEditor } from './MemoImageEditor.js';
import { MemoMarkdown } from './MemoMarkdown.js';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string, vars?: { name?: string }) => vars?.name ? `${key}:${vars.name}` : key }) }));
vi.mock('../components/IDE/ImageAnnotator.js', () => ({ ImageLightboxView: () => null }));
let view: ReactTestRenderer | undefined;
let note: MemoNote;
let flush: () => Promise<boolean>;
let uploadResponse: Promise<void> | undefined;
const host = {
  Scroll: ({ children }: { children: ReactNode }) => createElement('div', null, children),
  ImageEditor: MemoImageEditor,
  useLifecycle: (_params: Readonly<Record<string, string>>, _id: string | null, save: () => Promise<boolean>): void => { flush = save; },
  openContext: vi.fn(), contexts: () => [],
  mediaUrl: (path: string) => `vibproxy://proxy${path}`,
};
const fetcher = vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
  if (init?.method === 'PUT' && url.includes('/uploads/')) {
    const offset = Number(new URL(url, 'http://app').searchParams.get('offset'));
    return new Response(JSON.stringify({ received: offset + (init.body as Blob).size }));
  }
  if (init?.method === 'POST' && url.includes('/assets?')) {
    await uploadResponse;
    const payload = JSON.parse(String(init.body)) as {
      requestId: string; name: string; mime: string; size: number; baseVersion: number; inlineAt?: number;
    };
    if (payload.baseVersion !== note.version) return new Response(JSON.stringify({ error: 'version-conflict' }), { status: 409 });
    const asset = { id: `asset-${payload.requestId.slice(4)}`, name: payload.name, mime: payload.mime, size: payload.size, createdAt: 2 };
    const body = payload.inlineAt === undefined ? note.body : insertMemoImages(note.body, payload.inlineAt, [memoImageMarkdown(asset)]).value;
    note = { ...note, body, attachments: [...note.attachments, asset], version: note.version + 1, requestId: payload.requestId };
    return new Response(JSON.stringify(note));
  }
  if (init?.method === 'PATCH') {
    const payload = JSON.parse(String(init.body)) as { requestId: string; baseVersion: number; body?: string; detach?: string };
    if (payload.baseVersion !== note.version) return new Response(JSON.stringify({ error: 'version-conflict' }), { status: 409 });
    note = { ...note, body: payload.body ?? note.body, version: note.version + 1, requestId: payload.requestId,
      attachments: note.attachments.filter(item => item.id !== payload.detach) };
    return new Response(JSON.stringify(note));
  }
  return new Response(JSON.stringify(url.includes(`/notes/${note.id}?`) ? note : { notes: [note], settings: { aiEnabled: true } }));
});
beforeEach(() => {
  vi.useFakeTimers();
  fetcher.mockClear(); uploadResponse = undefined;
  vi.stubGlobal('fetch', fetcher); vi.stubGlobal('document', { activeElement: null });
  class TestElement {}
  vi.stubGlobal('Element', TestElement); vi.stubGlobal('HTMLElement', TestElement);
  note = {
    id: 'memo-test0001', owner: 'local', project: '/project', version: 1, createdAt: 1, updatedAt: 1, deletedAt: null,
    author: 'user', requestId: 'request-seed', title: '', body: '', tags: [], tasks: [], context: null, pinned: false, aiExcluded: false,
    attachments: [
      { id: 'asset-image001', name: 'picture.png', mime: 'image/png', size: 20, createdAt: 1 },
      { id: 'asset-video001', name: 'clip.mp4', mime: 'video/mp4', size: 30, createdAt: 1 },
      { id: 'asset-audio001', name: 'sound.mp3', mime: 'audio/mpeg', size: 40, createdAt: 1 },
    ],
  };
});
afterEach(() => { act(() => view?.unmount()); view = undefined; vi.useRealTimers(); vi.unstubAllGlobals(); });
async function mount(rich = false): Promise<void> {
  await act(async () => {
    view = create(createElement(MemoShell, { params: { projectId: '/project', memoId: note.id },
      host: rich ? { ...host, Markdown: MemoMarkdown, richEdit: true } : host }));
  });
}
async function click(label: string): Promise<void> {
  await act(async () => { view!.root.findAll(node => node.type === 'button' && node.props['aria-label'] === label)[0]!.props.onClick(); });
}

describe('memo images use the IDE editor', () => {
  it('opens the original streaming URL in the shared editor and closes without a second viewer', async () => {
    await mount(); await click('memo.openMedia:picture.png');
    const editor = view!.root.findByType(ImageLightboxView);
    expect(editor.props.state.url).toBe('vibproxy://proxy/api/app/memo/media?project=%2Fproject&note=memo-test0001&asset=asset-image001');
    expect(editor.props.canAttach).toBe(false);
    expect(editor.props.state.workspace).toBeUndefined();
    expect(view!.root.findAllByType('dialog')).toHaveLength(0);
    act(() => editor.props.onClose());
    expect(view!.root.findAllByType(ImageLightboxView)).toHaveLength(0);
  });
  it('offers save on an editable memo and names the button', async () => {
    await mount(); await click('memo.openMedia:picture.png');
    const editor = view!.root.findByType(ImageLightboxView);
    expect(typeof editor.props.onApplyImage).toBe('function');
    expect(editor.props.applyLabel).toBe('memo.saveImage');
  });
  it('offers no save while the memo is in the trash', async () => {
    note = { ...note, deletedAt: 5 };
    await mount(); await click('memo.openMedia:picture.png');
    expect(view!.root.findByType(ImageLightboxView).props.onApplyImage).toBeUndefined();
  });
  it('keeps image attachments out of video and audio navigation', async () => {
    await mount(); await click('memo.openMedia:clip.mp4');
    expect(view!.root.findAllByType('video')).toHaveLength(1);
    expect(view!.root.findAllByType(ImageLightboxView)).toHaveLength(0);
    await click('memo.nextMedia');
    expect(view!.root.findAllByType('audio')).toHaveLength(1);
    await click('memo.nextMedia');
    expect(view!.root.findAllByType('video')).toHaveLength(1);
  });
  it('clears the image editor when moving to a new memo', async () => {
    await mount(); await click('memo.openMedia:picture.png');
    await act(async () => { view!.root.findAll(node => node.type === 'button' && node.children.includes('memo.new'))[0]!.props.onClick(); });
    expect(view!.root.findAllByType(ImageLightboxView)).toHaveLength(0);
  });
  it('clears the image editor when its attachment is removed', async () => {
    await mount(); await click('memo.openMedia:picture.png');
    await click('memo.detach:picture.png');
    expect(view!.root.findAllByType(ImageLightboxView)).toHaveLength(0);
  });
});

function liveBody(): ReactTestInstance {
  return view!.root.find(node => node.type === 'div' && node.props['data-select-scope'] === 'body');
}
function activeBodyField(): ReactTestInstance {
  return liveBody().find(node => node.type === 'div' && node.props.role === 'textbox');
}
function textPoint(start: number, text: string, offset: number): { target: HTMLElement; clientX: number; clientY: number } {
  const holder = {
    dataset: { block: `b${start}` },
    ownerDocument: {
      getSelection: () => null,
      caretPositionFromPoint: () => ({ offsetNode: holder, offset }),
      createRange: () => ({ setStart: vi.fn(), setEnd: vi.fn(), toString: () => text.slice(0, offset) }),
    },
    contains: (node: unknown) => node === holder,
    getBoundingClientRect: () => ({ top: 0, bottom: 28, height: 28 }),
  };
  const target = Object.create(HTMLElement.prototype) as HTMLElement;
  Object.assign(target, { ownerDocument: holder.ownerDocument, closest: (selector: string) => selector.startsWith('[data-block]') ? holder : null });
  return { target, clientX: 10, clientY: 5 };
}
function inlineImage(): ReactTestInstance {
  return liveBody().find(node => node.type === 'img');
}

describe('images in the memo document', () => {
  it('places a pasted image at the caret and preserves edits made while it uploads', async () => {
    note = { ...note, body: 'First line\nbeforeafter\nnext paragraph' };
    let finish: () => void = () => undefined;
    uploadResponse = new Promise<void>(resolve => { finish = resolve; });
    await mount(true);
    act(() => liveBody().props.onClick(textPoint('First line\n'.length, 'beforeafter', 6)));

    const target = Object.create(HTMLElement.prototype) as HTMLElement;
    Object.assign(target, { closest: (selector: string) => selector === '[data-memo-body-drop]' ? target : null });
    const paste = {
      target, preventDefault: vi.fn(), stopPropagation: vi.fn(),
      clipboardData: { files: [new File(['picture'], 'image.png', { type: 'image/png' })], getData: () => '' },
    };
    await act(async () => {
      view!.root.findByType('main').props.onPasteCapture(paste);
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(paste.preventDefault).toHaveBeenCalledOnce();
    expect(fetcher.mock.calls.some(([url, init]) => url.includes('/assets?') && init?.method === 'POST')).toBe(true);
    act(() => liveBody().props.onClick(textPoint(0, 'First line', 0)));
    await click('memo.format.heading');
    act(() => activeBodyField().props.onCompositionStart());
    await act(async () => { finish(); await vi.advanceTimersByTimeAsync(0); });
    expect(liveBody().findAllByType('img')).toHaveLength(0);
    act(() => activeBodyField().props.onCompositionEnd());
    await act(async () => { expect(await flush()).toBe(true); });
    const newImage = note.attachments.at(-1)!;
    expect(newImage.name).toMatch(/^capture-\d{8}-\d{6}\.png$/);
    expect(note.body).toBe(`## First line\nbefore\n${memoImageMarkdown(newImage)}\nafter\nnext paragraph`);
    expect(inlineImage().props.src).toContain(`asset=${newImage.id}`);
  });

  it('uses the body caret saved when opening the attachment picker', async () => {
    note = { ...note, body: 'First line\nSecond line' };
    await mount(true);
    act(() => liveBody().props.onClick(textPoint(0, 'First line', 'First line'.length)));
    await click('memo.attach');
    const picker = view!.root.find(node => node.type === 'input' && node.props.type === 'file');
    const choice = { files: [new File(['picture'], 'picked.png', { type: 'image/png' })], value: 'picked.png' };
    await act(async () => { picker.props.onChange({ target: choice }); await vi.advanceTimersByTimeAsync(0); });
    const newImage = note.attachments.at(-1)!;
    expect(newImage.name).toBe('picked.png');
    expect(note.body).toBe(`First line\n${memoImageMarkdown(newImage)}\nSecond line`);
    expect(inlineImage().props.src).toContain(`asset=${newImage.id}`);
  });

  it('places a legacy attachment back into the body without uploading its original again', async () => {
    const asset = note.attachments[0]!;
    note = { ...note, body: 'Here\nNext' };
    await mount(true);
    act(() => liveBody().props.onClick(textPoint(0, 'Here', 4)));
    await click('memo.imageInsert:picture.png');
    await act(async () => { expect(await flush()).toBe(true); });
    expect(note.body).toBe(`Here\n${memoImageMarkdown(asset)}\nNext`);
    expect(fetcher.mock.calls.some(([url]) => url.includes('/uploads/'))).toBe(false);
    const image = inlineImage();
    expect(image.props.draggable).toBe(true);
    expect(image.props.onClick).toBeUndefined();
    expect(image.parent!.props.onClick).toBeUndefined();
    const stopPropagation = vi.fn();
    act(() => liveBody().find(node => node.props['data-memo-image'] !== undefined).props.onClick({ stopPropagation }));
    expect(stopPropagation).toHaveBeenCalledOnce();
    expect(view!.root.findAllByType(ImageLightboxView)).toHaveLength(0);

    await click('ide.editor.imageEdit');
    expect(view!.root.findByType(ImageLightboxView).props.state.url).toContain(`asset=${asset.id}`);
  });

  it('offers a separate read-only open button for an inline image in the trash', async () => {
    note = { ...note, body: memoImageMarkdown(note.attachments[0]!), deletedAt: 5 };
    await mount(true);
    expect(inlineImage().props.draggable).toBe(false);
    const open = liveBody().find(node => node.type === 'button' && node.props['aria-label'] === 'memo.openMedia:picture.png');
    await act(async () => { open.props.onClick(); });
    expect(view!.root.findByType(ImageLightboxView).props.onApplyImage).toBeUndefined();
  });

  it('places dropped images at the pointer in file order and leaves other files in attachments', async () => {
    note = { ...note, body: 'One\nTwo' };
    await mount(true);
    const drop = {
      ...textPoint(0, 'One', 3), preventDefault: vi.fn(), stopPropagation: vi.fn(),
      dataTransfer: { types: ['Files'], files: [
        new File(['picture one'], 'first.png', { type: 'image/png' }),
        new File(['picture two'], 'second.png', { type: 'image/png' }),
        new File(['text'], 'details.txt', { type: 'text/plain' }),
      ] },
    };
    await act(async () => { liveBody().props.onDrop(drop); await vi.advanceTimersByTimeAsync(0); });
    const first = note.attachments.find(asset => asset.name === 'first.png')!;
    const second = note.attachments.find(asset => asset.name === 'second.png')!;
    expect(drop.preventDefault).toHaveBeenCalledOnce();
    expect(note.body).toBe(`One\n${memoImageMarkdown(first)}\n${memoImageMarkdown(second)}\nTwo`);
    const images = liveBody().findAllByType('img');
    expect(images).toHaveLength(2);
    expect(images[0]?.props.src).toContain(`asset=${first.id}`);
    expect(images[1]?.props.src).toContain(`asset=${second.id}`);
    expect(note.attachments.at(-1)?.name).toBe('details.txt');
  });

  it('persists a drag to a new paragraph and the resized width across reopening', async () => {
    const asset = { ...note.attachments[0]!, width: 440, height: 220 };
    note = { ...note, body: `First\n${memoImageMarkdown(asset, 220)}\nLast`, attachments: [asset, ...note.attachments.slice(1)] };
    await mount(true);
    const grip = liveBody().find(node => node.props['data-memo-image-grip'] !== undefined);
    const data = new Map<string, string>();
    const transfer = {
      get types() { return [...data.keys()]; },
      files: [], setData: (type: string, content: string) => data.set(type, content),
      getData: (type: string) => data.get(type) ?? '', setDragImage: vi.fn(),
    };
    const drag = { dataTransfer: transfer, preventDefault: vi.fn(), stopPropagation: vi.fn() };
    const gripElement = Object.create(HTMLElement.prototype) as HTMLElement;
    Object.assign(gripElement, { closest: (selector: string) => selector.includes('[data-memo-image-grip]') ? gripElement : null });
    const image = liveBody().find(node => node.props['data-memo-image'] !== undefined);
    act(() => (grip.props.onDragStart ?? image.props.onDragStart)({ ...drag, target: gripElement, currentTarget: gripElement }));
    const drop = { ...drag, ...textPoint(0, 'First', 0), preventDefault: vi.fn() };
    act(() => liveBody().props.onDrop(drop));
    expect(drop.preventDefault).toHaveBeenCalled();

    const resize = liveBody().find(node => node.props['data-memo-image-resize'] !== undefined);
    const pointer = {
      button: 0, pointerId: 1, clientX: 220, clientY: 110, preventDefault: vi.fn(),
      currentTarget: { focus: vi.fn(), setPointerCapture: vi.fn() },
    };
    act(() => resize.props.onPointerDown(pointer));
    expect(pointer.currentTarget.setPointerCapture).toHaveBeenCalledWith(1);
    const end = { ...pointer, clientX: 260, clientY: 130 };
    act(() => resize.props.onPointerMove(end));
    expect(inlineImage().props.width).toBeGreaterThan(220);
    expect(inlineImage().props.height * 2).toBe(inlineImage().props.width);
    act(() => resize.props.onPointerUp(end));
    await act(async () => { expect(await flush()).toBe(true); });

    const [source, ...paragraphs] = note.body.split('\n');
    const stored = readMemoImage(source!);
    expect(stored?.assetId).toBe(asset.id);
    expect(stored?.width).toBeGreaterThan(220);
    expect(paragraphs).toEqual(['First', 'Last']);
    act(() => view!.unmount());
    await mount(true);
    expect(inlineImage().props.src).toContain(`asset=${asset.id}`);
    const reopened = liveBody().find(node => node.props['data-memo-image-resize'] !== undefined);
    expect(reopened.props['aria-valuenow']).toBe(stored?.width);
  });
});
