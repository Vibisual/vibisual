import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** 이 시험이 쓰는 만큼의 DOM — 초점·담김·앞뒤·층만 흉내 낸다. Tab 은 브라우저처럼 문서 순서로 옮기고 나서 `focusin` 을 알린다. */
class FakeElement {
  parentElement: FakeElement | null = null;
  readonly children: FakeElement[] = [];
  readonly attrs = new Map<string, string>();
  readonly tagName: string;
  zIndex = 'auto';
  hidden = false;

  constructor(readonly doc: FakeDocument, tag: string, readonly name: string) { this.tagName = tag.toUpperCase(); }

  get ownerDocument(): FakeDocument { return this.doc; }
  get tabIndex(): number {
    const own = this.attrs.get('tabindex');
    if (own !== undefined) return Number(own);
    return ['BUTTON', 'INPUT', 'TEXTAREA'].includes(this.tagName) ? 0 : -1;
  }
  get isConnected(): boolean { return this.doc.documentElement.contains(this); }
  hasAttribute(name: string): boolean { return this.attrs.has(name); }
  getAttribute(name: string): string | null { return this.attrs.get(name) ?? null; }
  add(...nodes: FakeElement[]): this {
    for (const node of nodes) { node.parentElement = this; this.children.push(node); }
    return this;
  }
  remove(): void {
    const held = this.contains(this.doc.activeElement);
    const at = this.parentElement?.children.indexOf(this) ?? -1;
    if (at >= 0) this.parentElement!.children.splice(at, 1);
    this.parentElement = null;
    if (held) this.doc.activeElement = this.doc.body;
  }
  contains(other: FakeElement | null): boolean {
    for (let el = other; el; el = el.parentElement) if (el === this) return true;
    return false;
  }
  walk(): FakeElement[] { return this.children.flatMap((child) => [child, ...child.walk()]); }
  matches(selector: string): boolean {
    return selector.split(',').some((part) => {
      if (part === ':disabled') return this.attrs.has('disabled');
      const [, tag, attr] = /^([a-z]*)(?:\[([\w-]+)\])?$/.exec(part) ?? [];
      return (tag || attr) !== undefined && (!tag || this.tagName === tag.toUpperCase()) && (!attr || this.attrs.has(attr));
    });
  }
  closest(selector: string): FakeElement | null {
    if (this.matches(selector)) return this;
    return this.parentElement?.closest(selector) ?? null;
  }
  querySelectorAll(selector: string): FakeElement[] { return this.walk().filter((el) => el.matches(selector)); }
  querySelector(selector: string): FakeElement | null { return this.querySelectorAll(selector)[0] ?? null; }
  checkVisibility(): boolean { return this.isConnected && !this.hidden; }
  compareDocumentPosition(other: FakeElement): number {
    const order = this.doc.documentElement.walk();
    return order.indexOf(other) > order.indexOf(this) ? 4 : 2;
  }
  focus(): void {
    if (!this.isConnected || this.hidden || this.doc.activeElement === this) return;
    if (this.tabIndex < 0 && !this.attrs.has('tabindex')) return;
    const from = this.doc.activeElement;
    this.doc.activeElement = this;
    if (from !== this.doc.body) this.doc.fire('focusout', { target: from, relatedTarget: this });
    this.doc.fire('focusin', { target: this, relatedTarget: from });
  }
}

class FakeDocument {
  readonly documentElement = new FakeElement(this, 'html', 'html');
  readonly body = new FakeElement(this, 'body', 'body');
  activeElement: FakeElement = this.body;
  readonly listeners = new Map<string, Array<(event: unknown) => void>>();

  constructor() { this.documentElement.add(this.body); }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  fire(type: string, event: Record<string, unknown>): void { for (const listener of this.listeners.get(type) ?? []) listener(event); }
  querySelectorAll(selector: string): FakeElement[] { return this.documentElement.querySelectorAll(selector); }
}

const composition = vi.hoisted(() => ({ target: null as unknown, waiting: [] as Array<() => void> }));
vi.mock('./inputComposition.js', () => ({
  isComposingNow: (el: unknown) => composition.target !== null && composition.target === el,
  isComposingKeyEvent: (event: { isComposing?: boolean }) => event.isComposing === true,
  afterInputComposition: (_el: unknown, action: () => void) => { composition.waiting.push(action); },
}));

type ModalFocus = typeof import('./modalFocus.js');
let doc: FakeDocument;
let api: ModalFocus;

const el = (tag: string, name: string, attrs: Record<string, string> = {}): FakeElement => {
  const node = new FakeElement(doc, tag, name);
  for (const [key, value] of Object.entries(attrs)) node.attrs.set(key, value);
  return node;
};
const button = (name: string, attrs?: Record<string, string>): FakeElement => el('button', name, attrs);
const focused = (): string => doc.activeElement.name;

/** `LayerRoot` 가 그리는 모양 그대로 — 뿌리, 양 끝의 빈 자리, 그 사이 내용. */
function dialog(name: string, z: string, ...content: FakeElement[]): FakeElement {
  const root = el('div', name, { tabindex: '-1' });
  root.zIndex = z;
  return root.add(el('div', `${name}:start`, { [api.MODAL_EDGE_ATTR]: '', tabindex: '0' }), ...content, el('div', `${name}:end`, { [api.MODAL_EDGE_ATTR]: '', tabindex: '0' }));
}

function open(root: FakeElement, extra: { initial?: FakeElement; quiet?: boolean } = {}): () => Promise<void> {
  const opener = api.captureOpener();
  doc.body.add(root);
  const close = api.openModal({ root: root as unknown as HTMLElement, opener, initial: () => (extra.initial ?? null) as unknown as HTMLElement | null, quiet: extra.quiet });
  return async () => { root.remove(); close(); await Promise.resolve(); };
}

/** Tab 한 번. 칸이 막으면(편집기의 들여쓰기) 브라우저는 초점을 옮기지 않는다. */
async function tab({ shift = false, prevented = false, isComposing = false } = {}): Promise<void> {
  doc.fire('keydown', { key: 'Tab', shiftKey: shift, ctrlKey: false, metaKey: false, altKey: false, isComposing });
  if (prevented) return;
  const order = doc.body.walk();
  const from = order.indexOf(doc.activeElement);
  const reachable = (node: FakeElement): boolean => node.tabIndex >= 0 && !node.hidden && !node.matches(':disabled');
  const next = shift ? order.slice(0, from < 0 ? undefined : from).reverse().find(reachable) : order.slice(from + 1).find(reachable);
  if (next) next.focus();
  else {
    const left = doc.activeElement;
    doc.activeElement = doc.body;
    doc.fire('focusout', { target: left, relatedTarget: null });
    await vi.runAllTimersAsync();
  }
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.resetModules();
  composition.target = null;
  composition.waiting = [];
  doc = new FakeDocument();
  vi.stubGlobal('document', doc);
  vi.stubGlobal('Element', FakeElement);
  vi.stubGlobal('HTMLElement', FakeElement);
  vi.stubGlobal('Node', { DOCUMENT_POSITION_FOLLOWING: 4 });
  vi.stubGlobal('getComputedStyle', (node: FakeElement) => ({ zIndex: node.zIndex }));
  api = await import('./modalFocus.js');
  api.installModalFocus(doc as unknown as Window);
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('모달 초점 — 가두기', () => {
  it('열면 창으로 들어가고, 양 끝에서 Tab 이 창 안을 돈다', async () => {
    const opener = button('opener');
    doc.body.add(opener, button('behind'));
    opener.focus();
    open(dialog('dlg', '100', button('first'), button('middle'), button('last')));
    expect(focused()).toBe('dlg');
    await tab();
    expect(focused()).toBe('first');
    await tab({ shift: true });
    expect(focused()).toBe('last');
    await tab();
    expect(focused()).toBe('first');
  });

  it('끝 칸을 고를 때 꺼진 칸·안 보이는 칸·Tab 순서에서 뺀 칸은 건너뛴다', async () => {
    const hidden = button('hidden');
    hidden.hidden = true;
    open(dialog('dlg', '100', hidden, button('first'), button('last'), button('skipped', { tabindex: '-1' }), button('off', { disabled: '' })));
    await tab({ shift: true });
    expect(focused()).toBe('last');
    await tab();
    expect(focused()).toBe('first');
  });

  it('누를 것이 없는 창이면 창 자체가 초점을 쥔다', async () => {
    doc.body.add(button('behind'));
    open(dialog('dlg', '100'));
    await tab();
    expect(focused()).toBe('dlg');
  });

  it('Tab 키 자체는 건드리지 않는다 — 편집기가 들여쓰기로 쓰면 초점이 그대로다', async () => {
    const editor = el('textarea', 'editor');
    open(dialog('dlg', '100', editor, button('last')));
    editor.focus();
    await tab({ prevented: true });
    expect(focused()).toBe('editor');
  });

  it('창 밖으로 옮긴 것이 Tab 이 아니면(마우스·코드) 두고, 다음 Tab 에 돌아온다', async () => {
    const behind = button('behind');
    doc.body.add(behind);
    open(dialog('dlg', '100', button('first')));
    behind.focus();
    expect(focused()).toBe('behind');
    await tab();
    expect(focused()).toBe('first');
  });

  it('창이 띄운 목록 안은 다닐 수 있고, 목록 끝(문서 끝)에서 나가면 창으로 돌아온다', async () => {
    open(dialog('dlg', '100', button('first'), button('last')));
    const list = el('div', 'list');
    list.zIndex = '900';
    const items = [button('item1'), button('item2')] as const;
    doc.body.add(list.add(...items));
    items[0].focus();
    await tab();
    expect(focused()).toBe('item2');
    await tab();
    expect(focused()).toBe('first');
    items[0].focus();
    await tab({ shift: true });
    expect(focused()).toBe('last');
  });

  it('창 위로 올려 둔 손잡이(언어 전환기)는 창 끝에서 Tab 이 거쳐 간다', async () => {
    open(dialog('dlg', '100', button('first'), button('last')));
    const lifted = el('div', 'lifted', { 'data-modal-companion': '' });
    lifted.zIndex = '200';
    doc.body.add(lifted.add(button('language')));
    await tab();
    await tab();
    expect(focused()).toBe('last');
    await tab();
    expect(focused()).toBe('language');
    await tab();
    expect(focused()).toBe('first');
  });
});

describe('모달 초점 — 겹친 창', () => {
  it('맨 위 창만 가두고, 닫으면 아래 창의 그 단추로 돌아간다', async () => {
    const opener = button('opener');
    doc.body.add(opener);
    opener.focus();
    const ask = button('ask');
    const closeLower = open(dialog('lower', '100', button('lower-first'), ask));
    ask.focus();
    const closeUpper = open(dialog('upper', '100', button('yes'), button('no')));
    expect(focused()).toBe('upper');
    await tab({ shift: true });
    expect(focused()).toBe('no');
    await tab();
    expect(focused()).toBe('yes');
    await closeUpper();
    expect(focused()).toBe('ask');
    await closeLower();
    expect(focused()).toBe('opener');
  });

  it('나중에 열려도 층이 낮으면 위 창의 초점을 빼앗지 않고, 위 창이 닫히면 넘겨받는다', async () => {
    const closeGate = open(dialog('gate', '300', button('sign-in')));
    open(dialog('lower', '100', button('ok')));
    expect(focused()).toBe('gate');
    await tab();
    expect(focused()).toBe('sign-in');
    await tab();
    expect(focused()).toBe('sign-in');
    await closeGate();
    expect(focused()).toBe('lower');
  });

  it('아래 창이 먼저 사라져도 위 창의 초점은 그대로다', async () => {
    const closeLower = open(dialog('lower', '100', button('ok')));
    const yes = button('yes');
    open(dialog('upper', '100', yes), { initial: yes });
    expect(focused()).toBe('yes');
    await closeLower();
    expect(focused()).toBe('yes');
  });
});

describe('모달 초점 — 열 때와 닫을 때', () => {
  it('처음 줄 칸이 정해져 있으면 그 칸에 준다', () => {
    const keep = button('keep');
    open(dialog('dlg', '100', button('discard'), keep), { initial: keep });
    expect(focused()).toBe('keep');
  });

  it('누른 메뉴 항목이 메뉴와 함께 사라졌으면 그 메뉴를 연 단추로 돌아간다', async () => {
    const menuButton = button('menu-button');
    doc.body.add(menuButton);
    menuButton.focus();
    const menu = el('div', 'menu');
    const item = button('item');
    doc.body.add(menu.add(item));
    item.focus();
    menu.remove();
    const close = open(dialog('dlg', '100', button('ok')));
    await close();
    expect(focused()).toBe('menu-button');
  });

  it('초점 없는 자리(캔버스)에서 열었으면 옛 단추로 끌고 가지 않는다', async () => {
    const old = button('old');
    const canvas = el('div', 'canvas');
    doc.body.add(old, canvas);
    old.focus();
    doc.fire('pointerdown', { target: canvas });
    doc.activeElement = doc.body;
    const close = open(dialog('dlg', '100', button('ok')));
    await close();
    expect(focused()).toBe('body');
  });

  it('연 단추까지 사라졌어도, 그 사이 초점 없는 자리를 눌렀으면 그보다 앞의 단추로는 가지 않는다', async () => {
    const old = button('old');
    const canvas = el('div', 'canvas');
    const canvasMenu = button('canvas-menu');
    doc.body.add(old, canvas, canvasMenu);
    old.focus();
    doc.fire('pointerdown', { target: canvas });
    canvasMenu.focus();
    const close = open(dialog('dlg', '100', button('ok')));
    canvasMenu.remove();
    await close();
    expect(focused()).toBe('body');
  });

  it('닫으면서 다른 곳으로 초점을 옮겼으면 되돌리지 않는다', async () => {
    const opener = button('opener');
    const target = el('input', 'target');
    doc.body.add(opener, target);
    opener.focus();
    const close = open(dialog('dlg', '100', button('ok')));
    const closing = close();
    target.focus();
    await closing;
    expect(focused()).toBe('target');
  });

  it('같은 창이 곧바로 다시 붙으면(개발 모드의 재마운트) 초점은 받은 칸에 그대로 있다', async () => {
    const opener = button('opener');
    doc.body.add(opener);
    opener.focus();
    const field = el('input', 'field');
    const root = dialog('dlg', '100', button('ok'), field);
    doc.body.add(root);
    const modal = { root: root as unknown as HTMLElement, opener: [opener as unknown as HTMLElement], initial: () => field as unknown as HTMLElement };
    api.openModal(modal)();
    api.openModal(modal);
    await Promise.resolve();
    expect(focused()).toBe('field');
    expect(api.hasOpenModal()).toBe(true);
  });

  it('조용한 창은 열려도 치던 칸을 두고, 첫 Tab 에 들어가고, 닫으면 그 칸으로 돌아간다', async () => {
    const draft = el('textarea', 'draft');
    doc.body.add(draft, button('send'));
    draft.focus();
    const close = open(dialog('ask', '100', button('allow'), button('deny')), { quiet: true });
    expect(focused()).toBe('draft');
    await tab();
    expect(focused()).toBe('allow');
    await close();
    expect(focused()).toBe('draft');
  });
});

describe('모달 초점 — 화면이 없는 곳', () => {
  it('`document` 없이 그려도 던지지 않고, 열린 모달로 세지도 않는다', async () => {
    const root = dialog('dlg', '100', button('ok'));
    vi.stubGlobal('document', undefined);
    const close = api.openModal({ root: root as unknown as HTMLElement, opener: api.captureOpener(), initial: () => null });
    expect(api.hasOpenModal()).toBe(false);
    close();
    await Promise.resolve();
  });

  it('닫은 뒤 화면이 먼저 사라졌으면 늦게 도는 되돌리기는 조용히 끝난다', async () => {
    const failures: unknown[] = [];
    vi.stubGlobal('queueMicrotask', (job: () => void) => { void Promise.resolve().then(job).catch((error: unknown) => { failures.push(error); }); });
    const root = dialog('dlg', '100', button('ok'));
    doc.body.add(root);
    const close = api.openModal({ root: root as unknown as HTMLElement, opener: [], initial: () => null });
    doc.fire('keydown', { key: 'Tab', shiftKey: false, ctrlKey: false, metaKey: false, altKey: false });
    doc.fire('focusout', { target: root, relatedTarget: null });
    close();
    vi.stubGlobal('document', undefined);
    await vi.runAllTimersAsync();
    await Promise.resolve();
    expect(failures).toEqual([]);
  });
});

describe('모달 초점 — 글자 조합', () => {
  it('조합 중인 칸에서는 옮기지 않고, 조합이 끝난 뒤 창으로 들어간다', () => {
    const draft = el('textarea', 'draft');
    doc.body.add(draft);
    draft.focus();
    composition.target = draft;
    open(dialog('dlg', '100', button('ok')));
    expect(focused()).toBe('draft');
    composition.target = null;
    for (const action of composition.waiting) action();
    expect(focused()).toBe('dlg');
  });

  it('조합이 끝나기 전에 창이 닫혔으면 뒤늦게 옮기지 않는다', async () => {
    const draft = el('textarea', 'draft');
    doc.body.add(draft);
    draft.focus();
    composition.target = draft;
    const close = open(dialog('dlg', '100', button('ok')));
    await close();
    composition.target = null;
    for (const action of composition.waiting) action();
    expect(focused()).toBe('draft');
  });

  it('조합 글자를 고르는 Tab 은 초점 이동으로 치지 않는다', async () => {
    const behind = el('input', 'behind');
    doc.body.add(behind);
    open(dialog('dlg', '100', button('ok')));
    await tab({ prevented: true, isComposing: true });
    behind.focus();
    expect(focused()).toBe('behind');
  });
});
