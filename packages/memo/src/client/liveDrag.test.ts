import { describe, expect, it, vi } from 'vitest';
import { watchLiveDrag } from './liveDrag.js';

type Listener = (event: Record<string, unknown>) => void;
function holder() {
  const names = new Set<string>();
  return { names, classList: { add: (name: string) => { names.add(name); }, remove: (name: string) => { names.delete(name); } } };
}
/** 본문 뿌리와 열린 칸 하나를 흉내 낸다. 칸은 화면의 y 100~128 줄에 있다. */
function stage(field: 'rich' | 'raw') {
  const listeners = new Map<string, Listener>();
  const page = holder(); const scope = holder();
  const inside = { closest: () => null }; const outside = { closest: () => null };
  const box = { left: 0, right: 400, top: 100, bottom: 128 };
  const open = { contentEditable: 'true', contains: (node: unknown) => node === inside, getBoundingClientRect: () => box };
  const selection = { isCollapsed: false, rangeCount: 1, anchorNode: inside as unknown, range: { startContainer: inside as unknown, endContainer: outside as unknown }, getRangeAt() { return this.range; } };
  const root = {
    ...scope,
    ownerDocument: { body: page, getSelection: () => selection, defaultView: { addEventListener: (type: string, fn: Listener) => { listeners.set(type, fn); }, removeEventListener: (type: string) => { listeners.delete(type); } } },
    addEventListener: (type: string, fn: Listener) => { listeners.set(type, fn); }, removeEventListener: (type: string) => { listeners.delete(type); },
    contains: (node: unknown) => node === open || node === inside || node === outside,
    closest: (selector: string) => selector.startsWith('input') ? null : scope,
    querySelector: (selector: string) => selector.includes('data-memo-rich') ? (field === 'rich' && open.contentEditable === 'true' ? open : null) : field === 'raw' ? open : null,
  };
  const handlers = { composing: vi.fn(() => false), span: vi.fn(() => true), leave: vi.fn() };
  const stop = watchLiveDrag(root as unknown as HTMLElement, () => handlers);
  const fire = (type: string, event: Record<string, unknown> = {}): void => listeners.get(type)?.({ button: 0, buttons: 1, pointerType: 'mouse', shiftKey: false, clientX: 50, ...event });
  return { open, page, scope, selection, inside, outside, handlers, fire, stop, listeners };
}

describe('memo drag selection across the open block', () => {
  it('frees the open block when a drag leaves it and hands the crossed selection over', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.inside });
    s.fire('pointermove', { clientY: 110 });
    expect(s.open.contentEditable).toBe('true');
    s.fire('pointermove', { clientY: 140 });
    expect(s.open.contentEditable).toBe('inherit');
    expect([...s.page.names]).toEqual(['select-none']); expect([...s.scope.names]).toEqual(['select-text']);
    s.fire('pointerup');
    expect(s.handlers.span).toHaveBeenCalledWith(s.open);
    expect(s.open.contentEditable).toBe('true');
    expect(s.page.names.size + s.scope.names.size).toBe(0);
  });
  it('keeps the block editing when the drag ends back inside it', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 90 });
    s.selection.range = { startContainer: s.inside, endContainer: s.inside };
    s.fire('pointerup');
    expect(s.handlers.span).not.toHaveBeenCalled(); expect(s.open.contentEditable).toBe('true');
  });
  it('frees the block when a drag from the formatted view enters it', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.outside }); s.fire('pointermove', { clientY: 60 });
    expect(s.open.contentEditable).toBe('true');
    s.fire('pointermove', { clientY: 110 });
    expect(s.open.contentEditable).toBe('inherit');
    s.fire('pointerup');
    expect(s.handlers.span).toHaveBeenCalledTimes(1);
  });
  it('extends from the caret in the block on a shift press elsewhere', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.outside, shiftKey: true });
    expect(s.open.contentEditable).toBe('inherit');
    s.fire('pointerup');
    expect(s.handlers.span).toHaveBeenCalledTimes(1); expect(s.open.contentEditable).toBe('true');
  });
  it('does not unlock a block that was locked while the drag held it', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 140 });
    s.open.contentEditable = 'false';
    s.fire('pointerup');
    expect(s.open.contentEditable).toBe('false');
  });
  it('waits for composition to end before touching the block', () => {
    const s = stage('rich');
    s.handlers.composing.mockReturnValue(true);
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 140 });
    expect(s.open.contentEditable).toBe('true');
    s.handlers.composing.mockReturnValue(false);
    s.fire('pointermove', { clientY: 150 });
    expect(s.open.contentEditable).toBe('inherit');
  });
  it('leaves a raw field only past the margin, once, and never unlocks it', () => {
    const s = stage('raw');
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 131 });
    expect(s.handlers.leave).not.toHaveBeenCalled();
    s.fire('pointermove', { clientX: 70, clientY: 140 }); s.fire('pointermove', { clientY: 160 });
    expect(s.handlers.leave.mock.calls).toEqual([[true, 70, 140]]);
    s.fire('pointerup');
    expect(s.handlers.span).not.toHaveBeenCalled(); expect(s.open.contentEditable).toBe('true');
    expect(s.page.names.size).toBe(0);
  });
  it('closes a raw field that a drag from the formatted view reaches', () => {
    const s = stage('raw');
    s.fire('pointerdown', { target: s.outside }); s.fire('pointermove', { clientY: 60 });
    expect(s.handlers.leave).not.toHaveBeenCalled();
    s.fire('pointermove', { clientY: 110 });
    expect(s.handlers.leave.mock.calls).toEqual([[false, 50, 110]]);
    s.fire('pointerup');
    expect(s.handlers.span).not.toHaveBeenCalled();
  });
  it('hands over a drag in the formatted view that never reaches the open block (J-5)', () => {
    const s = stage('rich');
    s.selection.range = { startContainer: s.outside, endContainer: s.outside };
    s.fire('pointerdown', { target: s.outside }); s.fire('pointermove', { clientY: 60 }); s.fire('pointermove', { clientY: 80 });
    expect(s.open.contentEditable).toBe('true');
    s.fire('pointerup');
    expect(s.handlers.span).toHaveBeenCalledWith(s.open); expect(s.open.contentEditable).toBe('true');
    // 원문 칸도 같고, 편집 속성이 없는 textarea 에 편집 속성을 붙이지 않는다.
    const r = stage('raw');
    r.open.contentEditable = 'inherit'; r.selection.range = { startContainer: r.outside, endContainer: r.outside };
    r.fire('pointerdown', { target: r.outside }); r.fire('pointermove', { clientY: 60 }); r.fire('pointerup');
    expect(r.handlers.span).toHaveBeenCalledWith(r.open); expect(r.handlers.leave).not.toHaveBeenCalled();
    expect(r.open.contentEditable).toBe('inherit');
  });
  it('keeps the open block after a plain press in the formatted view', () => {
    const s = stage('rich');
    s.selection.isCollapsed = true;
    s.fire('pointerdown', { target: s.outside }); s.fire('pointerup');
    expect(s.handlers.span).not.toHaveBeenCalled();
  });
  it('ignores touch, other buttons and presses on controls', () => {
    for (const event of [{ pointerType: 'touch' }, { button: 2 }]) {
      const s = stage('rich');
      s.fire('pointerdown', { target: s.inside, ...event }); s.fire('pointermove', { clientY: 140 });
      expect(s.open.contentEditable).toBe('true');
    }
    const s = stage('rich');
    s.fire('pointerdown', { target: { closest: () => ({}) } }); s.fire('pointermove', { clientY: 110 });
    expect(s.open.contentEditable).toBe('true');
  });
  it('restores the block when the button was released without a pointerup, and on teardown', () => {
    const s = stage('rich');
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 140 });
    s.selection.isCollapsed = true;
    s.fire('pointermove', { buttons: 0, clientY: 150 });
    expect(s.open.contentEditable).toBe('true'); expect(s.page.names.size).toBe(0);
    s.fire('pointerdown', { target: s.inside }); s.fire('pointermove', { clientY: 140 });
    s.stop();
    expect(s.open.contentEditable).toBe('true'); expect(s.listeners.size).toBe(0);
  });
});
