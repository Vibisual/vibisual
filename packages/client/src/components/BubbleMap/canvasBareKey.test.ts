import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSingleBareKeyPress, isTypingKeyEvent } from './canvasBareKey.js';

class FakeElement {
  constructor(public tagName = 'DIV', public isContentEditable = false, private readonly captured = false) {}
  closest(selector: string): object | null {
    return this.captured && selector === '[data-capture-control="on"]' ? {} : null;
  }
}

function key(target: FakeElement, extra: Partial<Record<'isComposing' | 'repeat' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey', boolean>> = {}) {
  return {
    target: target as unknown as EventTarget,
    isComposing: false, repeat: false, ctrlKey: false, metaKey: false, altKey: false, shiftKey: false,
    ...extra,
  };
}

beforeEach(() => { vi.stubGlobal('HTMLElement', FakeElement); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('canvas bare-key shortcuts', () => {
  it('accepts a single press on the canvas', () => {
    expect(isSingleBareKeyPress(key(new FakeElement()))).toBe(true);
  });

  it('stays out of every place text is typed, including formatted edit blocks', () => {
    expect(isSingleBareKeyPress(key(new FakeElement('INPUT')))).toBe(false);
    expect(isSingleBareKeyPress(key(new FakeElement('TEXTAREA')))).toBe(false);
    expect(isSingleBareKeyPress(key(new FakeElement('DIV', true)))).toBe(false);
    expect(isTypingKeyEvent(key(new FakeElement('DIV', true)))).toBe(true);
  });

  it('ignores keys pressed during IME composition', () => {
    expect(isSingleBareKeyPress(key(new FakeElement(), { isComposing: true }))).toBe(false);
  });

  it('ignores auto-repeat so a held key acts once', () => {
    expect(isSingleBareKeyPress(key(new FakeElement(), { repeat: true }))).toBe(false);
  });

  it('ignores modifier combinations', () => {
    for (const mod of ['ctrlKey', 'metaKey', 'altKey', 'shiftKey'] as const) {
      expect(isSingleBareKeyPress(key(new FakeElement(), { [mod]: true }))).toBe(false);
    }
  });

  it('stays out of a capture bubble under control', () => {
    expect(isSingleBareKeyPress(key(new FakeElement('DIV', false, true)))).toBe(false);
  });
});
