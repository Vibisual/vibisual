import { describe, expect, it } from 'vitest';
import { initialsRank, matchRank, searchKey, toInitials, toJamo } from './searchKey.js';

describe('이름 찾기 — 글자 맞추기', () => {
  it('분해형 한글·대소문자·앞뒤 공백을 맞춘다', () => {
    expect(searchKey('  Undo ')).toBe('undo');
    expect(searchKey('명령'.normalize('NFD'))).toBe('명령');
  });

  it('음절을 친 순서의 낱자로 푼다 — 겹모음·겹받침·홀로 친 겹자모까지', () => {
    expect(toJamo('관')).toBe('ㄱㅗㅏㄴ');
    expect(toJamo('값')).toBe('ㄱㅏㅂㅅ');
    expect(toJamo('ㄳㅢ')).toBe('ㄱㅅㅡㅣ');
    expect(toJamo('ab 1')).toBe('ab 1');
    expect(toInitials('명령 찾기')).toBe('ㅁㄹ ㅊㄱ');
  });

  it('받침으로 붙은 다음 글자의 첫소리도 이어진 것으로 본다', () => {
    // `가방` 을 치는 도중의 `갑`.
    expect(matchRank('가방 열기', '갑')).toBe(0);
    expect(matchRank('가방 열기', '방')).toBe(1);
    expect(matchRank('가방 열기', '강')).toBe(2);
  });

  it('첫소리 검색은 자음만 친 것에만 듣는다', () => {
    expect(initialsRank('명령 찾기', 'ㅁㄹ')).toBe(0);
    expect(initialsRank('명령 찾기', 'ㄹ')).toBe(1);
    expect(initialsRank('명령 찾기', 'ㅁㄹㅊㄱ')).toBe(1);
    expect(initialsRank('명령 찾기', '명')).toBe(2);
    expect(initialsRank('명령 찾기', 'm')).toBe(2);
  });
});
