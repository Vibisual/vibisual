import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isSingleKeyPress, isTypingKeyEvent } from './canvasBareKey.js';

class FakeElement {
  constructor(public tagName = 'DIV', public isContentEditable = false, private readonly captured = false) {}
  closest(selector: string): object | null {
    return this.captured && selector === '[data-capture-control="on"]' ? {} : null;
  }
}

function key(target: FakeElement, extra: Partial<Record<'isComposing' | 'repeat', boolean>> = {}) {
  return { target: target as unknown as EventTarget, isComposing: false, repeat: false, ...extra };
}

beforeEach(() => { vi.stubGlobal('HTMLElement', FakeElement); });
afterEach(() => { vi.unstubAllGlobals(); });

describe('canvas bare-key shortcuts', () => {
  it('accepts a single press on the canvas', () => {
    expect(isSingleKeyPress(key(new FakeElement()))).toBe(true);
  });

  it('stays out of every place text is typed, including formatted edit blocks', () => {
    expect(isSingleKeyPress(key(new FakeElement('INPUT')))).toBe(false);
    expect(isSingleKeyPress(key(new FakeElement('TEXTAREA')))).toBe(false);
    expect(isSingleKeyPress(key(new FakeElement('DIV', true)))).toBe(false);
    expect(isTypingKeyEvent(key(new FakeElement('DIV', true)))).toBe(true);
  });

  it('ignores keys pressed during IME composition', () => {
    expect(isSingleKeyPress(key(new FakeElement(), { isComposing: true }))).toBe(false);
  });

  it('ignores auto-repeat so a held key acts once', () => {
    expect(isSingleKeyPress(key(new FakeElement(), { repeat: true }))).toBe(false);
  });

  it('stays out of a capture bubble under control', () => {
    expect(isSingleKeyPress(key(new FakeElement('DIV', false, true)))).toBe(false);
  });
});
