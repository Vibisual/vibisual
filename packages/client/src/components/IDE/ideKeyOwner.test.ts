import { afterEach, describe, expect, it } from 'vitest';
import { notePressed } from '../../hooks/keySurface.js';
import { ideCommandIsMine } from './ideKeyOwner.js';

const mine = { id: 'mine' } as unknown as Element;
const other = { id: 'other' } as unknown as Element;

/** 키가 난 요소 — 어느 IDE 창(`overlay` 가 품은 본문) 안인지, 어떤 표식 안인지만 흉내 낸다. */
function from(p: { holds?: Element; marks?: string[] }): KeyboardEvent {
  const target = {
    closest: (selector: string) => {
      if (selector === '[data-ide-overlay]') return p.holds ? { contains: (node: Element) => node === p.holds } : null;
      return p.marks?.includes(selector) ? {} : null;
    },
  };
  return { target } as unknown as KeyboardEvent;
}

afterEach(() => { notePressed(from({}).target); });

describe('IDE 창 밖에서도 받는 명령의 주인', () => {
  it('제 창 안에서 난 키만 받는다 — 옆 IDE 창의 키는 넘긴다', () => {
    expect(ideCommandIsMine(from({ holds: mine }), mine)).toBe(true);
    expect(ideCommandIsMine(from({ holds: other }), mine)).toBe(false);
  });

  it('캔버스에서 난 키는 받고, 스튜디오 같은 앱 안 창의 키는 넘긴다', () => {
    expect(ideCommandIsMine(from({}), mine)).toBe(true);
    expect(ideCommandIsMine(from({ marks: ['[data-app-window]'] }), mine)).toBe(false);
  });

  it('위에 뜬 모달에서 난 키와 본문이 없는 창은 받지 않는다', () => {
    expect(ideCommandIsMine(from({ marks: ['[data-shortcut-scope="dialog"]'] }), mine)).toBe(false);
    expect(ideCommandIsMine(from({}), null)).toBe(false);
  });
});
