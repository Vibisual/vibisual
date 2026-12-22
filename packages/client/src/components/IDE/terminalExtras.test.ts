import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import { attachTerminalExtras, type TerminalExtrasOptions } from './terminalExtras.js';

vi.mock('@xterm/addon-unicode11', () => ({ Unicode11Addon: class {} }));

const END = `${String.fromCharCode(27)}[201~`;

function setup(cliKind = 'claude') {
  const listeners = new Map<string, (e: unknown) => void>();
  const host = {
    isConnected: true, title: '', removeAttribute: vi.fn(),
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  let key: (e: unknown) => boolean = () => true;
  const term = {
    loadAddon: vi.fn(), unicode: { activeVersion: '6' }, options: {} as Terminal['options'],
    attachCustomKeyEventHandler: (fn: typeof key) => { key = fn; },
    parser: { registerOscHandler: vi.fn(() => ({ dispose: vi.fn() })) },
    paste: vi.fn(), input: vi.fn(),
  };
  const opts = {
    cliKind: () => cliKind, openLink: vi.fn(), copyText: vi.fn(), onPathCopied: vi.fn(), onImages: vi.fn(), onPaths: vi.fn(),
  } satisfies TerminalExtrasOptions;
  const detach = attachTerminalExtras(term as unknown as Terminal, host as unknown as HTMLElement, opts);
  return { term, opts, listeners, detach, press: (e: unknown) => key(e) };
}
const enter = (over: object = {}) => ({ type: 'keydown', key: 'Enter', shiftKey: true, preventDefault: vi.fn(), ...over });
const clipboard = (text: string, files: Array<{ type: string }> = []) => ({
  clipboardData: { getData: () => text, files }, preventDefault: vi.fn(), stopPropagation: vi.fn(),
});

afterEach(() => vi.useRealTimers());

describe('붙여넣기', () => {
  it('글은 xterm 의 붙여넣기로 한 번만 가고 브라우저·xterm 처리기는 멈춘다', () => {
    const h = setup();
    const e = clipboard(`a\r\n${END}b`, [{ type: 'image/png' }]);
    h.listeners.get('paste')!(e);
    expect(h.term.paste).toHaveBeenCalledExactlyOnceWith('a\r\nb');
    expect(e.preventDefault).toHaveBeenCalled();
    expect(e.stopPropagation).toHaveBeenCalled();
    expect(h.opts.onImages).not.toHaveBeenCalled();
  });

  it('글이 없으면 그림을 올린다', () => {
    const h = setup();
    const image = { type: 'image/png' };
    h.listeners.get('paste')!(clipboard('', [image, { type: 'text/html' }]));
    expect(h.opts.onImages).toHaveBeenCalledExactlyOnceWith([image]);
  });
});

describe('Shift+Enter', () => {
  it('한 박자 뒤 줄바꿈 하나만 보내고 뒤따르는 keypress 도 막는다', () => {
    vi.useFakeTimers();
    const h = setup();
    expect(h.press(enter())).toBe(false);
    expect(h.press(enter({ type: 'keypress' }))).toBe(false);
    expect(h.term.input).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(h.term.input).toHaveBeenCalledExactlyOnceWith('\n');
  });

  it('조합 중이거나, 맨 Enter 이거나, 표에 없는 CLI 면 xterm 에 맡긴다', () => {
    const h = setup();
    expect(h.press(enter({ isComposing: true }))).toBe(true);
    expect(h.press(enter({ keyCode: 229 }))).toBe(true);
    expect(h.press(enter({ shiftKey: false }))).toBe(true);
    expect(setup('gemini').press(enter())).toBe(true);
  });
});

it('걷으면 듣던 것이 남지 않는다', () => {
  const h = setup();
  h.detach();
  expect(h.listeners.size).toBe(0);
});
