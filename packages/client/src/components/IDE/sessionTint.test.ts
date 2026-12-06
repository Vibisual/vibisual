import { afterEach, describe, expect, it, vi } from 'vitest';
import { MEMO_TINTS } from '@vibisual/memo';
import { SESSION_TINT, SESSION_TINT_NAMES, sanitizeSessionTints, type SessionTextTint } from '@vibisual/shared';
import { CLEAR_PAINT, applyPaint, coversAll, locateTint, makeTint, paintTints, resolveAnchorTints } from './sessionTint.js';
import { clearTintRanges, itemText, rangeForText, setTintRanges, tintHighlightNames } from './textTintHighlights.js';

/** §5.5 #17-54 — 고른 글자 칠: 자리 찾기·쪼개기·합치기·덮임 판정과 하이라이트 이름·합집합. */

const TEXT = '이제 shared 타입부터 구현하겠습니다. 그다음 서버로 갑니다.';

describe('색 이름 — 메모 앱과 짝', () => {
  it('shared 의 이름표가 메모 앱 MEMO_TINTS 와 글자까지 같다', () => {
    expect([...SESSION_TINT_NAMES]).toEqual([...MEMO_TINTS]);
  });
});

describe('locateTint — 앞 글자가 바뀌어도 같은 글을 다시 찾는다', () => {
  const at = TEXT.indexOf('shared');
  const t = makeTint('evt', TEXT, at, at + 6, { color: 'red' });

  it('제자리면 그대로', () => {
    expect(locateTint(TEXT, t)).toEqual({ start: at, end: at + 6 });
  });

  it('앞에 글이 붙어 밀리면 같은 머리·꼬리를 찾아간다', () => {
    expect(locateTint(`[3분 전] ${TEXT}`, t)).toEqual({ start: at + 7, end: at + 13 });
  });

  it('같은 글이 여럿이면 첫 출현이 아니라 저장 위치에 가장 가까운 곳', () => {
    const saved = makeTint('evt', `${'.'.repeat(30)}shared`, 30, 36, { color: 'red' });
    const twice = `shared${'.'.repeat(20)}shared....`;
    expect(locateTint(twice, saved)?.start).toBe(26);
  });

  it('글이 사라졌으면 null', () => {
    expect(locateTint('완전히 다른 글', t)).toBeNull();
  });

  it('머리·꼬리는 상한까지만 적는다(스냅샷 무게)', () => {
    const long = 'x'.repeat(500);
    const big = makeTint('evt', long, 0, 500, { bg: 'yellow' });
    expect(big.head).toHaveLength(SESSION_TINT.EDGE_MAX);
    expect(big.tail).toHaveLength(SESSION_TINT.EDGE_MAX);
    expect(locateTint(long, big)).toEqual({ start: 0, end: 500 });
  });
});

describe('paintTints — 겹치면 쪼개 덮고 같은 서식 이웃은 합친다', () => {
  const s = TEXT.indexOf('shared');

  it('새 칠은 정화를 그대로 통과한다(화면과 서버 왕복 비교)', () => {
    const out = paintTints([], 'evt', TEXT, s, s + 6, { color: 'red' });
    expect(out).toEqual([{ anchorId: 'evt', start: s, end: s + 6, head: 'shared', tail: 'shared', color: 'red' }]);
    expect(sanitizeSessionTints(out)).toEqual(out);
  });

  it('겹쳐 칠하면 겹친 부분만 바뀌고 나머지는 원래 색이 남는다', () => {
    const red = paintTints([], 'evt', TEXT, 0, 10, { color: 'red' });
    const out = paintTints(red, 'evt', TEXT, 5, 15, { bg: 'yellow' });
    expect(out.map((x) => [x.start, x.end, x.color ?? '-', x.bg ?? '-'])).toEqual([
      [0, 5, 'red', '-'],
      [5, 10, 'red', 'yellow'],
      [10, 15, '-', 'yellow'],
    ]);
    expect(sanitizeSessionTints(out)).toEqual(out);
  });

  it('기본값(null)을 고르면 그 서식만 걷고, 다 걷히면 칸이 사라진다', () => {
    const both = paintTints([], 'evt', TEXT, 0, 10, { color: 'red', bg: 'blue' });
    const noColor = paintTints(both, 'evt', TEXT, 0, 10, { color: null });
    expect(noColor).toEqual([makeTint('evt', TEXT, 0, 10, { bg: 'blue' })]);
    expect(paintTints(noColor, 'evt', TEXT, 0, 10, CLEAR_PAINT)).toEqual([]);
  });

  it('같은 서식으로 이어 칠하면 한 칸으로 합친다', () => {
    const a = paintTints([], 'evt', TEXT, 0, 5, { color: 'green' });
    expect(paintTints(a, 'evt', TEXT, 5, 9, { color: 'green' })).toEqual([makeTint('evt', TEXT, 0, 9, { color: 'green' })]);
  });

  it('다른 항목의 칸은 건드리지 않고, 지금 글에서 못 찾은 칸은 뒤에 둔다', () => {
    const other = makeTint('other', '다른 항목 글', 0, 2, { color: 'red' });
    const lost: SessionTextTint = { anchorId: 'evt', start: 0, end: 3, head: '없는', tail: '글', color: 'pink' };
    const out = paintTints([other, lost], 'evt', TEXT, 0, 2, { color: 'blue' });
    expect(out[0]).toBe(other);
    expect(out[out.length - 1]).toBe(lost);
  });

  it('범위는 글 길이 안으로 접는다', () => {
    expect(paintTints([], 'evt', TEXT, -5, 2, { strike: true })[0]!.start).toBe(0);
    expect(paintTints([], 'evt', TEXT, 10, 9999, { strike: true })[0]!.end).toBe(TEXT.length);
    expect(paintTints([], 'evt', TEXT, 5, 5, { strike: true })).toEqual([]);
  });
});

describe('coversAll·applyPaint·resolveAnchorTints', () => {
  it('고른 글자가 전부 밑줄이어야 true — 이어진 두 칸도 한 덮개로 본다', () => {
    const list = [...paintTints([], 'evt', TEXT, 0, 5, { underline: true, color: 'red' })];
    const more = paintTints(list, 'evt', TEXT, 5, 9, { underline: true });
    expect(coversAll(more, 'evt', TEXT, 0, 9, 'underline')).toBe(true);
    expect(coversAll(more, 'evt', TEXT, 0, 10, 'underline')).toBe(false);
    expect(coversAll(more, 'evt', TEXT, 2, 4, 'strike')).toBe(false);
  });

  it('applyPaint — undefined 는 그대로, false/null 은 걷는다', () => {
    expect(applyPaint({ color: 'red', underline: true }, { bg: 'gray', underline: false })).toEqual({ color: 'red', bg: 'gray' });
  });

  it('겹친 칸은 앞의 것만 자리 잡는다(정화와 같은 규칙)', () => {
    const a = makeTint('evt', TEXT, 0, 6, { color: 'red' });
    const b = makeTint('evt', TEXT, 3, 9, { color: 'blue' });
    expect(resolveAnchorTints([a, b], 'evt', TEXT).spans.map((x) => x.style.color)).toEqual(['red']);
  });
});

describe('하이라이트 이름·합집합', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('밑줄과 취소선이 함께면 합친 이름 하나 — 같은 text-decoration 이라 따로면 한쪽이 진다', () => {
    expect(tintHighlightNames({ color: 'red', bg: 'yellow', underline: true, strike: true })).toEqual(['vbs-tint-fg-red', 'vbs-tint-bg-yellow', 'vbs-tint-underline-strike']);
    expect(tintHighlightNames({ strike: true })).toEqual(['vbs-tint-strike']);
    expect(tintHighlightNames({})).toEqual([]);
  });

  it('여러 칸(창)의 범위를 이름별로 합치고, 한쪽이 빠지면 그쪽 이름만 지운다', () => {
    const highlights = new Map<string, { ranges: unknown[] }>();
    vi.stubGlobal('CSS', { highlights });
    vi.stubGlobal('Highlight', class { ranges: unknown[]; constructor(...ranges: unknown[]) { this.ranges = ranges; } });
    const a = Symbol('a');
    const b = Symbol('b');
    const r1 = {} as Range;
    const r2 = {} as Range;
    setTintRanges(a, new Map([['vbs-tint-fg-red', [r1]]]));
    setTintRanges(b, new Map([['vbs-tint-fg-red', [r2]], ['vbs-tint-underline', [r2]]]));
    expect(highlights.get('vbs-tint-fg-red')!.ranges).toEqual([r1, r2]);
    clearTintRanges(b);
    expect(highlights.get('vbs-tint-fg-red')!.ranges).toEqual([r1]);
    expect(highlights.has('vbs-tint-underline')).toBe(false);
    clearTintRanges(a);
    expect(highlights.size).toBe(0);
  });

  it('미지원 환경이면 조용히 아무것도 안 한다', () => {
    expect(() => setTintRanges(Symbol('x'), new Map([['vbs-tint-fg-red', [{} as Range]]]))).not.toThrow();
  });
});

describe('DOM 위치 — 텍스트 노드를 이은 글 기준', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('글자 위치를 여러 텍스트 노드에 걸친 Range 로 바꾼다', () => {
    vi.stubGlobal('NodeFilter', { SHOW_TEXT: 4 });
    const texts = [{ data: '이제 ' }, { data: 'shared' }, { data: ' 타입' }];
    const made: Array<{ start?: [unknown, number]; end?: [unknown, number] }> = [];
    const doc = {
      createTreeWalker: () => { let i = -1; return { nextNode: () => texts[++i] ?? null }; },
      createRange: () => {
        const r: { start?: [unknown, number]; end?: [unknown, number]; setStart: (n: unknown, o: number) => void; setEnd: (n: unknown, o: number) => void } = {
          setStart(n, o) { r.start = [n, o]; },
          setEnd(n, o) { r.end = [n, o]; },
        };
        made.push(r);
        return r;
      },
    };
    const root = { ownerDocument: doc } as unknown as Node;
    expect(itemText(root)).toBe('이제 shared 타입');
    rangeForText(root, 3, 12);
    expect(made[0]!.start).toEqual([texts[1], 0]);
    expect(made[0]!.end).toEqual([texts[2], 3]);
    expect(rangeForText(root, 3, 99)).toBeNull();
  });
});
