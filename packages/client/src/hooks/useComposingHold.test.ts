import { describe, expect, it } from 'vitest';
import { holdRender, rebaseLocalEdit, type ComposingHold } from './useComposingHold.js';

type Hold = ComposingHold<string> | null;
const render = (hold: Hold, input: Partial<Parameters<typeof holdRender<string>>[1]>) => holdRender<string>(hold, {
  composing: true, dom: '', value: '', owner: 'a', lastOwner: 'a', holdOwner: true, ...input,
});

describe('a composing field never takes an outside value', () => {
  it('passes the value through when nothing outside changed', () => {
    expect(render(null, { dom: '안녕', value: '안녕' })).toEqual({ hold: null, value: '안녕', owner: 'a' });
  });

  it('shows the live field text while an outside write is pending, then lets it land once composition ends', () => {
    const held = render(null, { dom: '다음 말', value: '실패한 글\n\n다음 말' });
    expect(held.value).toBe('다음 말');
    expect(held.hold).toMatchObject({ owner: 'a', base: '다음 말', external: '실패한 글\n\n다음 말' });
    const released = render(held.hold, { composing: false, dom: '다음 말', value: '실패한 글\n\n다음 말' });
    expect(released).toEqual({ hold: null, value: '실패한 글\n\n다음 말', owner: 'a' });
  });

  it('keeps writing to the draft the composition started in when the field switches drafts', () => {
    const held = render(null, { dom: '쓰던 글', value: '다른 세션의 긴 초안', owner: 'b', lastOwner: 'a' });
    expect(held).toMatchObject({ value: '쓰던 글', owner: 'a', hold: { owner: 'a', base: null } });
    const next = render(held.hold, { dom: '쓰던 글자', value: '다른 세션의 긴 초안', owner: 'b', lastOwner: 'a' });
    expect(next.owner).toBe('a');
    expect(next.value).toBe('쓰던 글자');
    expect(render(next.hold, { composing: false, value: '다른 세션의 긴 초안', owner: 'b' }))
      .toEqual({ hold: null, value: '다른 세션의 긴 초안', owner: 'b' });
  });

  it('does not hold an old draft for a field that remounts per draft', () => {
    expect(render(null, { dom: '쓰던 글', value: '새 칸', owner: 'b', lastOwner: 'a', holdOwner: false }))
      .toEqual({ hold: null, value: '새 칸', owner: 'b' });
  });

  it('tells its own merged writes apart from a second outside write', () => {
    const first = render(null, { dom: 'abc', value: 'X abc' });
    const hold = { ...first.hold!, written: 'X abc가' };
    expect(render(hold, { dom: 'abc가', value: 'X abc가' }).hold).toBe(hold);
    const second = render(hold, { dom: 'abc가', value: '' });
    expect(second.hold).toMatchObject({ base: 'abc가', external: '' });
    expect(second.value).toBe('abc가');
  });
});

describe('typing during the hold is laid over the outside change', () => {
  it('a failed send restored in front survives the next syllable', () => {
    expect(rebaseLocalEdit('다음', '실패한 글\n\n다음', '다음 말')).toBe('실패한 글\n\n다음 말');
  });

  it('a path appended behind survives text typed earlier in the line', () => {
    expect(rebaseLocalEdit('ab', 'ab src/a.ts', '가ab')).toBe('가ab src/a.ts');
  });

  it('a cleared field after sending keeps only what was typed after the sent text', () => {
    expect(rebaseLocalEdit('보낸 글', '', '보낸 글 다음')).toBe(' 다음');
  });

  it('the outside value wins when both rewrote the same span', () => {
    expect(rebaseLocalEdit('abc', 'xyz', 'abd')).toBe('xyz');
  });

  it('never splits a surrogate pair', () => {
    const base = 'a\u{1F600}';
    const local = 'a\u{1F601}';
    const merged = rebaseLocalEdit(base, `전 ${base}`, local);
    expect(merged).toBe(`전 ${local}`);
    expect([...merged].every((ch) => ch.length === 1 || ch.codePointAt(0)! > 0xffff)).toBe(true);
  });

  it('unchanged sides are identity', () => {
    expect(rebaseLocalEdit('a', 'b', 'a')).toBe('b');
    expect(rebaseLocalEdit('a', 'a', 'c')).toBe('c');
  });
});
