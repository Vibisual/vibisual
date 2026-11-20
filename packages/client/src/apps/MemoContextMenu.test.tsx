import { createElement, type ComponentProps } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoShell } from '@vibisual/memo/client';
import type { MemoNote } from '@vibisual/memo';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

type Host = Parameters<typeof MemoShell>[0]['host'];
type MenuProps = ComponentProps<NonNullable<Host['ContextMenu']>>;
type Clipboard = Awaited<ReturnType<NonNullable<Host['readBodyClipboard']>>>;

const Reader = (_props: { text: string }): null => null;
const Menu = (_props: MenuProps): null => null;
const writeText = vi.fn(async (_text: string): Promise<void> => undefined);
const readBodyClipboard = vi.fn(async (_plainOnly: boolean): Promise<Clipboard> => ({ text: '' }));
let view: ReactTestRenderer | undefined;
let note: MemoNote;
let flush: () => Promise<boolean>;
let wrapper: TestElement;
let surface: TestElement;
let field: TestElement;

interface TestText {
  nodeType: 3;
  nodeName: '#text';
  parentNode: TestElement;
  parentElement: TestElement;
  data: string;
  textContent: string;
}
type TestNode = TestText | TestElement;
interface TestRange {
  startContainer: TestNode;
  endContainer: TestNode;
  startOffset: number;
  endOffset: number;
  toString: () => string;
  isPointInRange: (node: TestNode, at: number) => boolean;
}
let picking: { range: TestRange; text: string } | null;
let hit: { offsetNode: TestNode; offset: number } | null;

function visiblePrefix(start: TestNode, end: TestNode, offset: number): string {
  if (start.nodeType === 3) return start.textContent.slice(0, offset);
  if (start === end) return start.childNodes.slice(0, offset).map(node => node.textContent).join('');
  let text = '';
  for (const child of start.childNodes) {
    if (child === end || (child.nodeType === 1 && child.contains(end))) return text + visiblePrefix(child, end, offset);
    text += child.textContent;
  }
  return text;
}

const doc = {
  activeElement: null as TestElement | null,
  addEventListener: vi.fn(),
  removeEventListener: vi.fn(),
  caretPositionFromPoint: () => hit,
  getSelection: () => picking ? {
    isCollapsed: false, rangeCount: 1, anchorNode: picking.range.startContainer,
    getRangeAt: () => picking!.range, toString: () => picking!.text,
  } : null,
  createRange: () => {
    let starting: TestNode | undefined;
    let ending: TestNode | undefined;
    let offset = 0;
    return {
      setStart: (node: TestNode) => { starting = node; },
      setEnd: (node: TestNode, at: number) => { ending = node; offset = at; },
      toString: () => starting && ending ? visiblePrefix(starting, ending, offset) : '',
    };
  },
};

class TestElement {
  readonly nodeType = 1;
  readonly ownerDocument = doc;
  readonly dataset: Record<string, string> = {};
  readonly childNodes: TestNode[] = [];
  readonly isConnected = true;
  selectionStart = 0;
  selectionEnd = 0;

  constructor(readonly selectors: string[], readonly parentNode: TestElement | null = null,
    readonly textContent = '', readonly nodeName?: string) {}

  get parentElement(): TestElement | null { return this.parentNode; }
  get value(): string { return bodyField().props.value as string; }
  getAttribute(name: string): string | null { return this.dataset[name.replace(/^data-/, '')] ?? null; }
  matches(selector: string): boolean { return selector.split(',').some(part => this.selectors.includes(part.trim())); }
  closest(selector: string): TestElement | null { return this.matches(selector) ? this : this.parentElement?.closest(selector) ?? null; }
  contains(node: TestNode | null): boolean {
    for (let current = node; current; current = current.parentNode) if (current === this) return true;
    return false;
  }
  querySelector(selector: string): TestElement | null {
    for (const child of this.childNodes) {
      if (child.nodeType !== 1) continue;
      const match = child.matches(selector) ? child : child.querySelector(selector);
      if (match) return match;
    }
    return null;
  }
  focus(): void { doc.activeElement = this; }
  setSelectionRange(start: number, end: number): void { this.selectionStart = start; this.selectionEnd = end; }
  getBoundingClientRect() { return { left: 15, right: 250, top: 20, bottom: 50, width: 235, height: 30 }; }
}

const host: Host = {
  Scroll: ({ children }) => createElement('div', null, children),
  Markdown: Reader,
  richEdit: true,
  ContextMenu: Menu,
  readBodyClipboard,
  useLifecycle: (_params, _id, save) => { flush = save; },
  openContext: vi.fn(),
  contexts: () => [],
};

beforeEach(() => {
  vi.useFakeTimers();
  picking = null;
  hit = null;
  wrapper = new TestElement(['[data-memo-body-context]']);
  surface = new TestElement(['[data-select-scope="body"]', '[data-memo-body-drop]'], wrapper);
  doc.activeElement = surface;
  writeText.mockReset().mockResolvedValue(undefined);
  readBodyClipboard.mockReset().mockResolvedValue({ text: '' });
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', TestElement);
  vi.stubGlobal('HTMLElement', TestElement);
  vi.stubGlobal('HTMLTextAreaElement', TestElement);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit): Promise<Response> => {
    if (init?.method === 'PATCH') {
      const patch = JSON.parse(String(init.body)) as Partial<MemoNote>;
      note = { ...note, ...patch, version: note.version + 1 };
    }
    return new Response(JSON.stringify(url.includes(`/notes/${note.id}?`) ? note : { notes: [note], settings: { aiEnabled: true } }));
  }));
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function mount(body: string, options: { deletedAt?: number; raw?: boolean; rawBlocks?: boolean } = {}): Promise<void> {
  note = {
    id: 'memo-test0001', owner: 'local', project: '/project', version: 1, createdAt: 1, updatedAt: 1,
    deletedAt: options.deletedAt ?? null, author: 'user', requestId: 'request-seed', title: 'Test memo', body,
    tags: [], tasks: [], context: null, pinned: false, aiExcluded: false, attachments: [],
  };
  field = new TestElement(['textarea'], options.raw ? wrapper : surface);
  const editorHost = options.raw ? { ...host, Markdown: undefined, richEdit: false } : options.rawBlocks ? { ...host, richEdit: false } : host;
  await act(async () => {
    view = create(createElement(MemoShell, { params: { projectId: note.project, memoId: note.id }, host: editorHost }), {
      createNodeMock: node => {
        if (node.props['data-memo-body-context'] !== undefined) return wrapper;
        if (node.props['data-select-scope'] === 'body') return surface;
        if (node.type === 'textarea' && node.props['aria-label'] === 'memo.body') return field;
        return null;
      },
    });
  });
}

function bodyField(): ReactTestInstance {
  return view!.root.find(node => node.type === 'textarea' && node.props['aria-label'] === 'memo.body');
}

function paragraph(start: number, text: string): { holder: TestElement; node: TestText } {
  const holder = new TestElement(['[data-block]'], surface, text);
  holder.dataset['block'] = `b${start}`;
  surface.childNodes.push(holder);
  return { holder, node: appendText(holder, text) };
}

function appendText(parent: TestElement, text: string): TestText {
  const node: TestText = { nodeType: 3, nodeName: '#text', parentNode: parent, parentElement: parent, data: text, textContent: text };
  parent.childNodes.push(node);
  return node;
}

function pickText(startContainer: TestText, endContainer: TestText, text: string, endOffset = endContainer.data.length): void {
  picking = {
    text,
    range: {
      startContainer, endContainer, startOffset: 0, endOffset,
      toString: () => text, isPointInRange: (node, offset) => node === endContainer ? offset <= endOffset : node === startContainer,
    },
  };
}

function bodyBoundary(): ReactTestInstance {
  return view!.root.find(node => node.type === 'div' && node.props['data-memo-body-context'] !== undefined);
}

function contextMenu(target: TestElement): void {
  const preventDefault = vi.fn();
  act(() => bodyBoundary().props.onContextMenu({ target, currentTarget: wrapper, clientX: 35, clientY: 45, button: 2, preventDefault, stopPropagation: vi.fn(), nativeEvent: {} }));
  expect(preventDefault).toHaveBeenCalledOnce();
}

function menuProps(): MenuProps { return view!.root.findByType(Menu).props as MenuProps; }

function menuItem(id: string) {
  const all = menuProps().items;
  const item = all.find(entry => entry.id === id) ?? all.flatMap(entry => entry.children ?? []).find(entry => entry.id === id);
  expect(item, `menu item ${id}`).toBeDefined();
  return item!;
}

async function run(id: string): Promise<void> {
  const menu = menuProps();
  const action = menuItem(id);
  expect(action.disabled).toBeFalsy();
  await act(async () => { action.onClick(); menu.onClose(); });
}

async function savedBody(): Promise<string> {
  await act(async () => { expect(await flush()).toBe(true); });
  return note.body;
}

describe('memo body context menu', () => {
  it('copies a rendered selection as Markdown or plain text while leaving the memo intact', async () => {
    await mount('**First**\nSecond');
    const first = paragraph(0, 'First');
    const second = paragraph(10, 'Second');
    pickText(first.node, second.node, 'First\nSecond');
    hit = { offsetNode: first.node, offset: 2 };

    contextMenu(first.holder);
    expect(menuProps()).toMatchObject({ x: 35, y: 45, textFieldMenu: true });
    await run('copy');
    contextMenu(first.holder);
    await run('copy-plain');

    expect(writeText.mock.calls).toEqual([['**First**\nSecond'], ['First\nSecond']]);
    expect(await savedBody()).toBe('**First**\nSecond');
  });

  it('keeps text when cut cannot write and tracks a successful cut in document undo', async () => {
    await mount('First\nSecond');
    const first = paragraph(0, 'First');
    pickText(first.node, first.node, 'First');
    hit = { offsetNode: first.node, offset: 2 };
    writeText.mockRejectedValueOnce(new Error('clipboard unavailable'));

    contextMenu(first.holder);
    await run('cut');
    expect(await savedBody()).toBe('First\nSecond');

    contextMenu(first.holder);
    await run('cut');
    expect(writeText).toHaveBeenLastCalledWith('First');
    expect(await savedBody()).toBe('\nSecond');

    picking = null;
    hit = null;
    contextMenu(surface);
    await run('undo');
    expect(await savedBody()).toBe('First\nSecond');
  });

  it('pastes at the right-clicked caret outside the previous selection', async () => {
    await mount('One two\nNext line');
    const first = paragraph(0, 'One two');
    pickText(first.node, first.node, 'One', 3);
    hit = { offsetNode: first.node, offset: 4 };
    readBodyClipboard.mockResolvedValue({ text: 'new ' });

    contextMenu(first.holder);
    expect(menuItem('copy').disabled).toBe(true);
    await run('paste');

    expect(readBodyClipboard).toHaveBeenCalledWith(false);
    expect(await savedBody()).toBe('One new two\nNext line');
  });

  it('opens from the document background and appends in a new line', async () => {
    await mount('First line');
    const background = new TestElement(['[data-select-scope="document"]']);
    background.dataset['select-scope'] = 'document';
    const container = view!.root.findByProps({ 'data-select-scope': 'document' });
    const preventDefault = vi.fn();
    readBodyClipboard.mockResolvedValue({ text: 'New line' });

    act(() => container.props.onContextMenu({ target: background, currentTarget: background,
      clientX: 35, clientY: 45, preventDefault, stopPropagation: vi.fn() }));
    expect(preventDefault).toHaveBeenCalledOnce();
    await run('paste');

    expect(await savedBody()).toBe('First line\nNew line');
  });

  it('maps the visible caret after a link without writing into its hidden destination', async () => {
    const body = '[x](https://y.example) y';
    await mount(body);
    const holder = new TestElement(['[data-block]'], surface, 'x y', 'DIV');
    holder.dataset['block'] = 'b0';
    const line = new TestElement(['p'], holder, 'x y', 'P');
    const link = new TestElement(['[data-href]'], line, 'x', 'SPAN');
    link.dataset['href'] = 'https://y.example';
    surface.childNodes.push(holder);
    holder.childNodes.push(line);
    line.childNodes.push(link);
    appendText(link, 'x');
    const trailing = appendText(line, ' y');
    hit = { offsetNode: trailing, offset: trailing.data.length };
    readBodyClipboard.mockResolvedValue({ text: ' added' });

    contextMenu(line);
    await run('paste');

    expect(await savedBody()).toBe(`${body} added`);
  });

  it('applies a formatting submenu command to the selected paragraphs', async () => {
    await mount('First\nSecond\nThird');
    const first = paragraph(0, 'First');
    const second = paragraph(6, 'Second');
    pickText(first.node, second.node, 'First\nSecond');
    hit = { offsetNode: first.node, offset: 2 };

    contextMenu(first.holder);
    await run('bold');

    expect(await savedBody()).toBe('**First**\n**Second**\nThird');
  });

  it('opens from the keyboard with menu focus and closes on Escape without editing', async () => {
    await mount('Keyboard memo');
    const key = (name: string, shiftKey = false) => {
      const preventDefault = vi.fn();
      act(() => bodyBoundary().props.onKeyDownCapture({ key: name, target: surface, currentTarget: wrapper, shiftKey,
        nativeEvent: {}, preventDefault, stopPropagation: vi.fn() }));
      expect(preventDefault).toHaveBeenCalledOnce();
    };

    key('F10', true);
    expect(menuProps()).toMatchObject({ x: 15, y: 50, focusOnOpen: true });
    key('Escape');
    expect(view!.root.findAllByType(Menu)).toHaveLength(0);
    expect(await savedBody()).toBe('Keyboard memo');
  });

  it('validates a link before applying it and copies the address from a rendered link', async () => {
    await mount('First\nSecond');
    const first = paragraph(0, 'First');
    pickText(first.node, first.node, 'First');
    hit = { offsetNode: first.node, offset: 2 };

    contextMenu(first.holder);
    await run('add-link');
    const dialog = view!.root.findByType('dialog');
    const address = dialog.findByType('input');
    const form = dialog.findByType('form');
    const submit = async (value: string): Promise<void> => {
      act(() => address.props.onChange({ target: { value } }));
      await act(async () => form.props.onSubmit({ preventDefault: vi.fn() }));
    };
    await submit('javascript:alert(1)');
    expect(dialog.findByProps({ role: 'alert' }).children).toContain('memo.contextMenu.linkInvalid');
    await submit('https://example.com/a(b)');
    const url = 'https://example.com/a%28b%29';
    expect(await savedBody()).toBe(`[First](${url})\nSecond`);

    picking = null;
    const renderedLink = new TestElement(['[data-href]'], first.holder);
    renderedLink.dataset['href'] = url;
    contextMenu(renderedLink);
    await run('copy-link');
    expect(writeText).toHaveBeenLastCalledWith(url);
  });

  it('retains the source input selection for plain paste and ignores clipboard replies after further typing', async () => {
    await mount('First sentence', { raw: true });
    field.setSelectionRange(0, 5);
    readBodyClipboard.mockResolvedValueOnce({ text: 'New' });

    contextMenu(field);
    await run('paste-plain');
    expect(readBodyClipboard).toHaveBeenCalledWith(true);
    expect(bodyField().props.value).toBe('New sentence');

    let resolveClipboard!: (value: Clipboard) => void;
    readBodyClipboard.mockReturnValueOnce(new Promise(resolve => { resolveClipboard = resolve; }));
    contextMenu(field);
    await run('paste');
    await act(async () => {
      bodyField().props.onChange({ target: { value: 'Typed while waiting', selectionStart: 19, selectionEnd: 19 } });
      resolveClipboard({ text: 'Late result' });
    });
    expect(bodyField().props.value).toBe('Typed while waiting');
  });

  it('discards commands from an open menu after the same input starts editing another block', async () => {
    await mount('Same\nSame', { rawBlocks: true });
    const first = paragraph(0, 'Same');
    const liveBody = () => view!.root.find(node => node.type === 'div' && node.props['data-select-scope'] === 'body');
    hit = { offsetNode: first.node, offset: 4 };
    act(() => liveBody().props.onClick({ target: first.holder, clientX: 35, clientY: 45 }));
    expect(bodyField().props.value).toBe('Same');
    expect(liveBody().findByProps({ 'data-block': 'a4' })).toBeDefined();

    field.setSelectionRange(0, 4);
    contextMenu(field);
    const remove = menuItem('delete');
    expect(remove.disabled).toBe(false);
    field.setSelectionRange(4, 4);
    act(() => bodyField().props.onKeyDown({ key: 'ArrowDown', currentTarget: field,
      nativeEvent: {}, preventDefault: vi.fn(), stopPropagation: vi.fn() }));
    expect(liveBody().findByProps({ 'data-block': 'b0' })).toBeDefined();
    field.setSelectionRange(0, 4);

    act(() => remove.onClick());
    expect(await savedBody()).toBe('Same\nSame');
  });

  it('keeps copy available in trashed notes without enabling editing actions', async () => {
    await mount('Kept text', { deletedAt: 5 });
    const first = paragraph(0, 'Kept text');
    pickText(first.node, first.node, 'Kept text');
    hit = { offsetNode: first.node, offset: 2 };

    contextMenu(first.holder);
    expect(menuProps().items.filter(item => !item.disabled).map(item => item.id)).toEqual(expect.arrayContaining(['copy']));
    for (const id of ['cut', 'paste', 'paste-plain', 'delete', 'undo', 'redo', 'format', 'insert']) {
      expect(menuProps().items.find(item => item.id === id && !item.disabled)).toBeUndefined();
    }
    await run('copy');
    expect(writeText).toHaveBeenLastCalledWith('Kept text');
    expect(await savedBody()).toBe('Kept text');
  });
});
