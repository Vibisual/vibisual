import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Terminal } from '@xterm/xterm';
import xtermSource from '@xterm/xterm/lib/xterm.js?raw';
import { attachTerminalComposition, settleTerminalComposition, type XtermCompositionHelper } from './terminalComposition.js';

// §4 (CMD 2차 ⑫(K)) — 조합 글자가 빠지지 않는지. 화면이 바쁜 상태 = 타이머를 안 돌린 채 이벤트만 이어 넣는 것이다.
// 이벤트 순서와 입력칸 값은 헤드리스 Chrome 에서 적은 것을 따른다.

const DEL = String.fromCharCode(127);

/** xterm 5.5.0 `CompositionHelper` 의 키 갈래만 옮긴 것 — 덮이는 두 함수는 불리면 안 된다. */
class StockHelper implements XtermCompositionHelper {
  _isComposing = false;
  _isSendingComposition = false;
  _compositionView = { classList: { remove: vi.fn() } as unknown as DOMTokenList };
  compositionstart(): void { this._isComposing = true; }
  keydown(ev: KeyboardEvent): boolean {
    if (this._isComposing || this._isSendingComposition) {
      if ([229, 16, 17, 18].includes(ev.keyCode)) return false;
      this._finalizeComposition(false);
    }
    if (ev.keyCode === 229) { this._handleAnyTextareaChanges(); return false; }
    return true;
  }
  _finalizeComposition(_wait: boolean): void { throw new Error('stock'); }
  _handleAnyTextareaChanges(): void { throw new Error('stock'); }
}

function setup(value = '', selection?: [number, number]) {
  const listeners = new Map<string, (e: unknown) => void>();
  const host = {
    addEventListener: (type: string, fn: (e: unknown) => void) => listeners.set(type, fn),
    removeEventListener: (type: string) => listeners.delete(type),
  };
  const area = { value, selectionStart: selection?.[0] ?? value.length, selectionEnd: selection?.[1] ?? value.length };
  const helper = new StockHelper();
  let sent = '';
  const term = { textarea: area, input: (d: string) => { sent += d; }, _core: { _compositionHelper: helper } };
  const detach = attachTerminalComposition(term as unknown as Terminal, host as unknown as HTMLElement);

  let composed: [number, number] | null = null;
  const put = (text: string, [a, b]: [number, number]): void => {
    area.value = area.value.slice(0, a) + text + area.value.slice(b);
    area.selectionStart = area.selectionEnd = a + text.length;
  };
  const fire = (type: string): void => listeners.get(type)?.({ target: area });
  const ime = {
    down: () => { helper.keydown({ keyCode: 229 } as KeyboardEvent); },
    up: () => fire('keyup'),
    /** 조합 중인 글자를 바꾼다(없으면 새 조합). */
    compose: (text: string) => {
      if (!composed) { helper.compositionstart(); composed = [area.selectionStart, area.selectionEnd]; }
      put(text, composed);
      composed = [composed[0], composed[0] + text.length];
      fire('input');
    },
    commit: () => { composed = null; helper._finalizeComposition(true); },
    /** 조합 없이 넣거나 지운다. */
    insert: (text: string) => { put(text, [area.selectionStart, area.selectionEnd]); fire('input'); },
    erase: () => { put('', [area.selectionStart - 1, area.selectionStart]); fire('input'); },
  };
  /** 진짜 키 — xterm 이 이어서 직접 보낸다. Enter 는 입력칸을 비운다. */
  const key = (text: string): void => {
    expect(helper.keydown({ keyCode: text === '\r' ? 13 : text.toUpperCase().charCodeAt(0) } as KeyboardEvent)).toBe(true);
    if (text === '\r') { area.value = ''; area.selectionStart = area.selectionEnd = 0; }
    sent += text;
    if (text !== '\r') { put(text, [area.selectionStart, area.selectionEnd]); fire('input'); }
    ime.up();
  };
  const blur = (): void => { fire('blur'); area.value = ''; area.selectionStart = area.selectionEnd = 0; };
  /** 음절 하나: 첫소리부터 쌓고, 다음 음절이 오면 그때 확정된다. */
  const type = (...steps: string[]): void => {
    steps.forEach((step, i) => { ime.down(); if (i === 0 && composed) ime.commit(); ime.compose(step); ime.up(); });
  };
  return { helper, term, listeners, detach, ime, key, blur, type, sent: () => { vi.runAllTimers(); return sent; } };
}

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

describe('화면이 바빠 타이머가 밀려도 음절이 빠지지 않는다', () => {
  it('이어 친 음절이 전부, 한 번씩, 친 순서로 간다', () => {
    const h = setup();
    h.type('ㅇ', '아', '안'); h.type('ㄴ', '녀', '녕'); h.type('ㅎ', '하'); h.type('ㅅ', '세'); h.type('ㅇ', '요');
    h.ime.commit();
    expect(h.sent()).toBe('안녕하세요');
  });

  it('스페이스·Enter 는 앞 음절 뒤에 한 번만 간다 — 229 다음에 진짜 키가 이어 와도', () => {
    const h = setup();
    h.type('ㄱ', '가'); h.ime.down(); h.ime.commit(); h.key(' ');
    h.type('ㄴ', '나'); h.ime.down(); h.ime.commit(); h.key('\r');
    h.type('ㄷ', '다'); h.key('\r');
    expect(h.sent()).toBe('가 나\r다\r');
  });

  it('입력기를 거친 숫자·문장부호는 들어온 순간 간다', () => {
    const h = setup();
    h.ime.down(); vi.runAllTimers(); h.ime.insert('1'); h.ime.up();
    h.ime.down(); h.ime.insert('2'); h.ime.up();
    h.type('ㄱ', '가'); h.ime.down(); h.ime.commit(); vi.runAllTimers(); h.ime.insert('3'); h.ime.up();
    expect(h.sent()).toBe('12가3');
  });

  it('settle 은 확정된 음절을 뒤따르는 줄바꿈·붙여넣기보다 먼저 보내고 두 번 보내지 않는다', () => {
    const h = setup();
    h.type('ㄱ', '가'); h.ime.commit();
    settleTerminalComposition(h.term);
    h.term.input('\n');
    h.type('ㄴ', '나');
    settleTerminalComposition(h.term);
    h.ime.commit();
    expect(h.sent()).toBe('가\n나');
  });
});

describe('조합이 도중에 끊겨도', () => {
  it('초점을 잃으면 조합 중이던 음절을 보내고, 돌아와 친 글도 온전하다', () => {
    const h = setup();
    h.type('ㄱ', '가'); h.type('ㄴ', '나'); h.blur(); h.ime.commit();
    h.type('ㄷ', '다'); h.ime.commit();
    expect(h.sent()).toBe('가나다');
  });

  it('터미널을 닫으면 남은 음절을 보내고 듣던 것·덮은 것을 걷는다', () => {
    const h = setup();
    h.type('ㄱ', '가'); h.detach();
    expect(h.sent()).toBe('가');
    expect(h.listeners.size).toBe(0);
    expect(() => h.helper._finalizeComposition(true)).toThrow('stock');
  });

  it.each([20, 21, 25])('조합 중의 글쇠 전환 키(%i)는 조합을 끊지 않는다', (keyCode) => {
    const h = setup();
    h.type('ㄱ', '가');
    expect(h.helper.keydown({ keyCode } as KeyboardEvent)).toBe(false);
    expect(h.helper._isComposing).toBe(true);
    h.ime.commit();
    expect(h.sent()).toBe('가');
  });
});

describe('입력칸에 이미 있던 글', () => {
  it('우클릭이 남긴 선택 글은 보내지 않고, 그 위에 친 첫 음절은 온전하다', () => {
    const h = setup('selected', [0, 8]);
    h.type('ㅇ', '안'); h.type('ㄴ', '녕'); h.ime.commit();
    expect(h.sent()).toBe('안녕');
  });

  it('조합 없는 지우기(안드로이드 자판)는 DEL 이 된다', () => {
    const h = setup();
    h.type('ㄱ', '가'); h.ime.commit(); vi.runAllTimers();
    h.ime.down(); h.ime.erase(); h.ime.up();
    expect(h.sent()).toBe(`가${DEL}`);
  });
});

describe('xterm 안쪽과의 계약', () => {
  it('설치된 판이 우리가 덮는 이름을 그대로 쓴다 — 깨지면 terminalComposition 이 조용히 꺼진 것이다', () => {
    for (const name of ['_compositionHelper.keydown(', '_compositionHelper.compositionstart()', '_finalizeComposition(', '_handleAnyTextareaChanges()',
      '_isComposing', '_isSendingComposition', '_compositionView']) {
      expect(xtermSource).toContain(name);
    }
  });

  it('안쪽이 다르면 아무것도 덮지 않는다', () => {
    const term = { textarea: {}, _core: { _compositionHelper: { keydown: () => true } } };
    const host = { addEventListener: vi.fn() };
    expect(() => attachTerminalComposition(term as unknown as Terminal, host as unknown as HTMLElement)()).not.toThrow();
    expect(host.addEventListener).not.toHaveBeenCalled();
  });
});
