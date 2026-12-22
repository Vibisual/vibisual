import { describe, expect, it } from 'vitest';
import { CMD_OSC_CARRY_MAX } from '@vibisual/shared';
import { OscScanner } from './terminalOscScanner.js';

// §4 (CMD 2차 ⑪(C)) — 뷰 없는 터미널의 제어열 골라내기. PTY 조각은 아무 데서나 잘린다.

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const ST = `${ESC}\\`;

describe('OscScanner', () => {
  it('두 끝 글자(BEL·ST)를 모두 읽고, OSC 를 닫는 BEL 을 벨로 세지 않는다', () => {
    const s = new OscScanner();
    expect(s.push(`a${ESC}]9;hello${BEL}b${ESC}]7501;state=done${ST}c${BEL}`)).toEqual([
      { type: 'osc', ident: 9, data: 'hello' },
      { type: 'osc', ident: 7501, data: 'state=done' },
      { type: 'bell' },
    ]);
  });

  it('어디서 잘려도 같은 결과다', () => {
    const whole = `x${ESC}[31mred${ESC}]777;notify;T;B${ST}${ESC}]0;title${BEL}y${BEL}`;
    const expected = new OscScanner().push(whole);
    expect(expected).toHaveLength(3);
    for (let cut = 1; cut < whole.length; cut += 1) {
      const s = new OscScanner();
      expect([...s.push(whole.slice(0, cut)), ...s.push(whole.slice(cut))]).toEqual(expected);
    }
  });

  it('색·커서 제어열은 건너뛰고, 도중에 끊긴 OSC 는 버린 뒤 다음 것을 읽는다', () => {
    const s = new OscScanner();
    expect(s.push(`${ESC}[2J${ESC}]9;cut${ESC}[0m${ESC}]9;ok${BEL}`)).toEqual([{ type: 'osc', ident: 9, data: 'ok' }]);
  });

  it('닫히지 않는 제어열을 끝없이 쥐지 않는다', () => {
    const s = new OscScanner();
    expect(s.push(`${ESC}]9;${'z'.repeat(CMD_OSC_CARRY_MAX + 1)}`)).toEqual([]);
    expect(s.push(`tail${BEL}`)).toEqual([{ type: 'bell' }]);
  });
});
