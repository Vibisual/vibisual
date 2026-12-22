import { describe, expect, it } from 'vitest';
import xterm from '@xterm/xterm';
import { BackgroundScreen, readScreenLines } from './terminalScreen.js';

// §4 (CMD 2차 ⑪(E)) — 막힘 판정이 읽는 실제 화면. Windows ConPTY 는 바뀐 칸만 보내므로, 뷰를 떠난 사본도 같은 화면에서 이어 그려야 글이 된다.

const { Terminal } = xterm;
const ESC = String.fromCharCode(27);
const at = (row: number, col: number, text: string): string => `${ESC}[${row};${col}H${text}`;

type Term = InstanceType<typeof Terminal>;
const open = (cols = 40, rows = 6): Term => new Terminal({ cols, rows, scrollback: 50, allowProposedApi: true });
const write = (term: Term, data: string): Promise<void> => new Promise((done) => { term.write(data, done); });
/** 사본은 쓰기가 끝난 때를 알려 주지 않는다 — xterm 의 쓰기 줄이 다음 타이머에 풀린다. */
const settle = (): Promise<void> => new Promise((done) => { setTimeout(done, 20); });

describe('readScreenLines', () => {
  it('스크롤백은 빼고 지금 화면만, 폭에 꺾인 줄은 하나로 잇는다', async () => {
    const term = open(10, 4);
    await write(term, ['old 1', 'old 2', 'old 3', 'Continue with this? (y/n)'].join('\r\n'));
    expect(readScreenLines(term)).toEqual(['old 3', 'Continue with this? (y/n)']);
  });
});

describe('BackgroundScreen', () => {
  it('떠난 화면을 그대로 이어 그려, 바뀐 칸만 와도 글이 된다', async () => {
    const view = open();
    await write(view, at(1, 1, '한글 제목') + at(3, 1, 'letter to collect') + at(5, 3, ''));
    const copy = new BackgroundScreen(view);
    await settle();
    expect(copy.lines()).toEqual(readScreenLines(view));

    // 같은 글자가 이미 있던 칸(t·c)은 건너뛰고 온다.
    const diff = `${at(3, 1, 'En')}${ESC}[1C${at(3, 4, 'er to select ')}${ESC}[4C`;
    copy.write(diff);
    await write(view, diff);
    await settle();
    expect(copy.lines()).toEqual(readScreenLines(view));
    expect(copy.lines()[2]).toContain('Enter to select');
    copy.dispose();
  });

  it('커서 자리도 옮긴다 — 자리를 말하지 않고 이어 쓰는 출력이 제자리에 앉는다', async () => {
    const view = open();
    await write(view, `first\r\n$ \r\nstatus bar${at(2, 3, '')}`);
    const copy = new BackgroundScreen(view);
    copy.write('done');
    await settle();
    expect(copy.lines().slice(0, 3)).toEqual(['first', '$ done', 'status bar']);
    copy.dispose();
  });

  it('대체 화면에서 떠났으면 사본도 거기서 시작하고, 빠져나오면 걷힌다', async () => {
    const view = open();
    await write(view, `shell$ ${ESC}[?1049h${at(2, 1, 'full screen menu')}`);
    const copy = new BackgroundScreen(view);
    await settle();
    expect(copy.lines()).toContain('full screen menu');
    copy.write(`${ESC}[?1049l`);
    await settle();
    expect(copy.lines()).not.toContain('full screen menu');
    copy.dispose();
  });
});
