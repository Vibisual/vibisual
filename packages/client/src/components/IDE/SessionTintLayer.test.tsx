import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SessionTextTint } from '@vibisual/shared';
import { useSessionSketchUi } from '../../stores/sessionSketchUi.js';
import { DEFAULT_LAST_TINT, useSessionTintUi } from '../../stores/sessionTintUi.js';
import { SessionTintLayer } from './SessionTintLayer.js';

/**
 * §5.5 #17-54 — 고른 대화 글자 위 막대: 손을 뗀 뒤에만 서고 · 색을 고르면 그 글자에 칠해 전량 PUT · 하이라이트가 그 이름으로 서고 ·
 * 밑줄은 이미 전부 밑줄이면 걷는다 · 그리기 모드에서는 서지 않는다.
 */

const state = vi.hoisted(() => ({ tints: undefined as SessionTextTint[] | undefined }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: (selector: (value: unknown) => unknown) => selector({ subAgents: { agent: [{ id: 'sub-1', tints: state.tints }] } }),
}));
vi.mock('./idePane.js', () => ({ useIDEPaneKey: () => null }));

// ── 작은 가짜 DOM: 텍스트 노드 순서와 Range.toString 만 흉내 낸다 ──
class FNode extends EventTarget {
  parent: FEl | null = null;
  get ownerDocument(): typeof fakeDoc { return fakeDoc; }
  contains(n: FNode | null): boolean {
    for (let x: FNode | null = n; x; x = x.parent) if (x === this) return true;
    return false;
  }
}
class FText extends FNode { constructor(public data: string) { super(); } }
class FEl extends FNode {
  constructor(public kids: FNode[], public dataset: Record<string, string> = {}) {
    super();
    for (const k of kids) k.parent = this;
  }
  querySelectorAll(): FEl[] { return this.kids.filter((k): k is FEl => k instanceof FEl && !!k.dataset.streamItemId); }
  getBoundingClientRect(): object { return { left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600 }; }
}
function texts(root: FNode): FText[] {
  if (root instanceof FText) return [root];
  return root instanceof FEl ? root.kids.flatMap(texts) : [];
}
function top(n: FNode): FNode { let x = n; while (x.parent) x = x.parent; return x; }
function pos(n: FNode, o: number): number {
  const all = texts(top(n));
  let at = 0;
  if (n instanceof FText) { for (const t of all) { if (t === n) return at + o; at += t.data.length; } }
  const el = n as FEl;
  const target = el.kids[o] ? texts(el.kids[o]!)[0] : undefined;
  const lastOfEl = texts(el).at(-1);
  for (const t of all) {
    if (t === target) return at;
    at += t.data.length;
    if (!target && t === lastOfEl) return at;
  }
  return at;
}
class FRange {
  s: [FNode, number] = [new FNode(), 0];
  e: [FNode, number] = [new FNode(), 0];
  setStart(n: FNode, o: number): void { this.s = [n, o]; }
  setEnd(n: FNode, o: number): void { this.e = [n, o]; }
  toString(): string { return texts(top(this.s[0])).map((t) => t.data).join('').slice(pos(...this.s), pos(...this.e)); }
}
let fakeDoc: EventTarget;
function makeDoc(view: EventTarget): EventTarget {
  return Object.assign(new EventTarget(), {
    createTreeWalker: (root: FNode) => { const list = texts(root); let i = -1; return { nextNode: () => list[++i] ?? null }; },
    createRange: () => new FRange(),
    querySelector: () => null,
    defaultView: view,
    getSelection: () => (selection.range ? { rangeCount: 1, isCollapsed: false, getRangeAt: () => selection.range } : { rangeCount: 0, isCollapsed: true }),
  });
}

const TEXT = '이제 shared 타입부터 구현하겠습니다.';
let word: FText;
let item: FEl;
let scroller: FEl;
let selection: { range: object | null };
let put: ReturnType<typeof vi.fn>;
let highlights: Map<string, { ranges: unknown[] }>;
let win: EventTarget;
let view: ReactTestRenderer | undefined;

function selectWord(): void {
  // 「shared」(3~9) 를 고른다.
  selection.range = {
    startContainer: word, startOffset: 3, endContainer: word, endOffset: 9,
    commonAncestorContainer: item,
    intersectsNode: (n: unknown) => n === item,
    getBoundingClientRect: () => ({ left: 100, top: 200, width: 60, height: 20, right: 160, bottom: 220 }),
  };
}

async function releasePointer(): Promise<void> {
  await act(async () => {
    scroller.dispatchEvent(new Event('pointerdown'));
    win.dispatchEvent(new Event('pointerup'));
    await vi.advanceTimersByTimeAsync(20);
  });
}

function byLabel(label: string): ReactTestInstance {
  return view!.root.find((n) => n.type === 'button' && n.props['aria-label'] === label);
}

function sent(call: number): SessionTextTint[] {
  return (JSON.parse((put.mock.calls[call]![1] as { body: string }).body) as { tints: SessionTextTint[] }).tints;
}

beforeEach(() => {
  vi.useFakeTimers();
  state.tints = undefined;
  useSessionSketchUi.setState({ drawing: {} });
  useSessionTintUi.setState({ last: DEFAULT_LAST_TINT });
  word = new FText(TEXT);
  item = new FEl([word], { streamItemId: 'evt-1' });
  scroller = new FEl([item]);
  selection = { range: null };
  highlights = new Map();
  win = new EventTarget();
  fakeDoc = makeDoc(win);
  vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 });
  vi.stubGlobal('CSS', { highlights });
  vi.stubGlobal('Highlight', class { ranges: unknown[]; constructor(...ranges: unknown[]) { this.ranges = ranges; } });
  vi.stubGlobal('MutationObserver', class { observe(): void {} disconnect(): void {} });
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => setTimeout(cb, 0) as unknown as number);
  vi.stubGlobal('cancelAnimationFrame', (id: number) => clearTimeout(id));
  put = vi.fn(async (_url: string, init: { body: string }) => ({
    json: async () => ({ ok: true, tints: (JSON.parse(init.body) as { tints: unknown }).tints }),
  }));
  vi.stubGlobal('fetch', put);
  act(() => {
    view = create(<SessionTintLayer agentId="agent" sessionId="sub-1" containerRef={{ current: scroller as unknown as HTMLElement }} scroller={scroller as unknown as HTMLElement} />);
  });
});

afterEach(() => {
  act(() => view?.unmount());
  view = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('SessionTintLayer', () => {
  it('고른 글자가 없으면 막대가 없다', async () => {
    await releasePointer();
    expect(view!.toJSON()).toBeNull();
  });

  it('손을 떼면 고른 글자 위에 막대가 서고, 마지막 색(빨강)을 그 글자에 칠해 저장한다', async () => {
    selectWord();
    await releasePointer();
    const bar = view!.root.find((n) => n.props.role === 'toolbar');
    expect(bar.props.style).toEqual({ left: 130, top: 194 });

    act(() => byLabel('memo.tint.apply').props.onClick());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(put).toHaveBeenCalledTimes(1);
    expect(put.mock.calls[0]![0]).toBe('/api/session-tints');
    expect(sent(0)).toEqual([{ anchorId: 'evt-1', start: 3, end: 9, head: 'shared', tail: 'shared', color: 'red' }]);
    expect([...highlights.keys()]).toEqual(['vbs-tint-fg-red']);
  });

  it('팔레트에서 배경 색을 고르면 그 색이 마지막 색이 된다', async () => {
    selectWord();
    await releasePointer();
    act(() => byLabel('memo.tint.open').props.onClick());
    const yellowBg = view!.root.findAll((n) => n.type === 'button' && n.props['aria-label'] === 'memo.tint.bgLabel')[4]!;
    act(() => yellowBg.props.onClick());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(sent(0)[0]).toMatchObject({ bg: 'yellow' });
    expect(useSessionTintUi.getState().last).toEqual({ bg: 'yellow' });
  });

  it('밑줄은 고른 글자가 이미 전부 밑줄이면 걷는다', async () => {
    selectWord();
    await releasePointer();
    act(() => byLabel('ide.tint.underline').props.onClick());
    act(() => byLabel('ide.tint.underline').props.onClick());
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(put).toHaveBeenCalledTimes(1);
    expect(sent(0)).toEqual([]);
  });

  it('Ctrl/Cmd+Shift+H 는 고른 대화 글자에 마지막 색을 다시 건다', async () => {
    selectWord();
    const ev = Object.assign(new Event('keydown', { cancelable: true }), { key: 'H', ctrlKey: true, metaKey: false, shiftKey: true, altKey: false });
    act(() => { win.dispatchEvent(ev); });
    expect(ev.defaultPrevented).toBe(true);
    await act(async () => { await vi.advanceTimersByTimeAsync(300); });
    expect(sent(0)[0]).toMatchObject({ color: 'red', start: 3, end: 9 });
  });

  it('그리기 모드에서는 막대를 세우지 않는다', async () => {
    act(() => useSessionSketchUi.getState().setDrawing('', true));
    selectWord();
    await releasePointer();
    expect(view!.toJSON()).toBeNull();
  });

  it('저장된 칠은 열자마자 하이라이트로 선다', async () => {
    act(() => view!.unmount());
    state.tints = [{ anchorId: 'evt-1', start: 3, end: 9, head: 'shared', tail: 'shared', bg: 'green', underline: true }];
    act(() => {
      view = create(<SessionTintLayer agentId="agent" sessionId="sub-1" containerRef={{ current: scroller as unknown as HTMLElement }} scroller={scroller as unknown as HTMLElement} />);
    });
    await act(async () => { await vi.advanceTimersByTimeAsync(20); });
    expect([...highlights.keys()].sort()).toEqual(['vbs-tint-bg-green', 'vbs-tint-underline']);
    act(() => view!.unmount());
    view = undefined;
    expect(highlights.size).toBe(0);
  });
});
