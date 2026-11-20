import { beforeEach, describe, expect, it } from 'vitest';
import { pastedTextRange } from './memoLinks.js';
import { JUMP_READING_LINE_RATIO, readingLineDelta } from './bookmarkScroll.js';
import { forgetStreamCopy, rememberStreamCopy, streamCopyLinkTarget } from './streamCopyOrigin.js';

/** §5.5 #17-36 ⑫ ⓘⓙ — 대화에서 복사한 글만 링크가 되고, 붙은 범위만 링크가 되며, 도착 줄은 판 위 20% 다. */

describe('streamCopyLinkTarget — 붙여넣은 글의 출처', () => {
  beforeEach(() => forgetStreamCopy());

  const origin = { agentId: 'a1', sessionId: 'sub-1', anchorId: 'text-9', text: '회차 3 — 시야·청각', clipboardText: '회차 3 — 시야·청각' };

  it('복사한 그 글을 붙이면 복사한 세션·항목을 가리킨다', () => {
    rememberStreamCopy(origin);
    expect(streamCopyLinkTarget('a1', '회차 3 — 시야·청각')).toEqual({
      kind: 'stream', sessionId: 'sub-1', anchorId: 'text-9', text: '회차 3 — 시야·청각',
    });
  });

  it('줄바꿈 종류·들여쓰기만 다른 글은 같은 글이다', () => {
    rememberStreamCopy({ ...origin, text: '첫 줄\n  둘째 줄', clipboardText: '첫 줄\n  둘째 줄' });
    expect(streamCopyLinkTarget('a1', '첫 줄\r\n둘째 줄\r\n')?.kind).toBe('stream');
  });

  it('다른 곳에서 복사한 글·다른 에이전트의 메모에는 걸지 않는다', () => {
    rememberStreamCopy(origin);
    expect(streamCopyLinkTarget('a1', '회차 3')).toBeNull();
    expect(streamCopyLinkTarget('a2', '회차 3 — 시야·청각')).toBeNull();
  });

  it('표처럼 클립보드 글이 화면 글과 다르면 클립보드 글로 견주고 화면 글로 찾아간다', () => {
    rememberStreamCopy({ ...origin, sessionId: null, text: '이름 값', clipboardText: '| 이름 | 값 |' });
    expect(streamCopyLinkTarget('a1', '| 이름 | 값 |')).toMatchObject({ sessionId: null, text: '이름 값' });
    expect(streamCopyLinkTarget('a1', '이름 값')).toBeNull();
  });

  it('빈 글은 기억하지 않는다', () => {
    rememberStreamCopy(origin);
    rememberStreamCopy({ ...origin, text: '  ', clipboardText: '  ' });
    expect(streamCopyLinkTarget('a1', '회차 3 — 시야·청각')).toBeNull();
  });
});

describe('pastedTextRange — 붙은 범위', () => {
  it('캐럿 자리에 붙은 글만, 앞뒤 공백은 떼고', () => {
    expect(pastedTextRange('앞 뒤', '앞 붙인 글\n뒤', { start: 2, end: 2 })).toEqual({ start: 2, end: 6 });
  });

  it('고른 글을 갈아 붙이면 새 글의 범위다', () => {
    expect(pastedTextRange('가나다라', '가XY라', { start: 1, end: 3 })).toEqual({ start: 1, end: 3 });
  });

  it('선택 밖이 바뀌었거나 들어온 글이 없으면 null', () => {
    expect(pastedTextRange('가나', '다나X', { start: 2, end: 2 })).toBeNull();
    expect(pastedTextRange('가나다', '가다', { start: 1, end: 2 })).toBeNull();
    expect(pastedTextRange('가', '가   ', { start: 1, end: 1 })).toBeNull();
  });
});

describe('readingLineDelta — 도착 줄', () => {
  it('그 글의 윗변이 판 높이의 20% 에 오도록 움직일 거리', () => {
    expect(JUMP_READING_LINE_RATIO).toBe(0.2);
    // 판 윗변 100, 높이 500 → 도착 줄은 화면 200. 글이 650 에 있으면 450 내린다.
    expect(readingLineDelta(650, 100, 500)).toBe(450);
    expect(readingLineDelta(120, 100, 500)).toBe(-80);
    expect(readingLineDelta(200, 100, 500)).toBe(0);
  });
});
