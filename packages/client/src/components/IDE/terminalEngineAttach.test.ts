import { describe, expect, it, vi } from 'vitest';
import xterm from '@xterm/xterm';
import { CMD_PROGRAM_STATUS_REPLY } from '@vibisual/shared';
import { TerminalEngineState, attachTerminalEngineSignals } from './terminalEngineSignals.js';

const { Terminal } = xterm;

// §4 (CMD 2차 ⑩·⑫(B)) — 실제 xterm 파서에 붙여 본다. 처리기 등록·표지·재생 끝 신호는 xterm 의 쓰기 순서에 기대므로 흉내로는 못 잡는다.

const ESC = String.fromCharCode(27);
const osc = (body: string): string => `${ESC}]${body}${ESC}\\`;

function setup() {
  const term = new Terminal({ rows: 5, cols: 40, scrollback: 200, allowProposedApi: true });
  const engine = new TerminalEngineState();
  const replies: string[] = [];
  const onTurnMarks = vi.fn();
  const typed: string[] = [];
  const attachment = attachTerminalEngineSignals(term, { engine, reply: (d) => replies.push(d), isViewing: () => false, onInput: (d) => typed.push(d), onTurnMarks });
  const write = (data: string): Promise<void> => new Promise((done) => { term.write(data, done); });
  return { term, engine, replies, typed, onTurnMarks, attachment, write };
}

describe('attachTerminalEngineSignals', () => {
  it('제어열을 상자로 옮기고 지원 질의에 답한다', async () => {
    const { engine, replies, write } = setup();
    await write(osc('7501;?') + osc('0;My task') + osc('7501;state=blocked:kind=auth') + osc('9;4;1;25'));
    expect(replies).toEqual([CMD_PROGRAM_STATUS_REPLY]);
    expect(engine.drain()).toEqual({
      engine: { state: 'blocked', kind: 'auth' },
      progress: { tone: 'normal', percent: 25 },
      title: 'My task',
    });
  });

  it('재생 조각의 질의에는 답하지 않고, 재생이 풀린 뒤부터 다시 답한다', async () => {
    const { engine, replies, write } = setup();
    engine.beginReplay();
    await write(osc('7501;?') + osc('9;old'));
    await vi.waitFor(() => expect(engine.isReplaying).toBe(false));
    expect(replies).toEqual([]);
    expect(engine.drain()).toBeNull();
    await write(osc('7501;?'));
    expect(replies).toEqual([CMD_PROGRAM_STATUS_REPLY]);
  });

  it('표지를 오가며 스크롤한다 — 표지가 없으면 움직이지 않았다고 답한다', async () => {
    const { term, attachment, onTurnMarks, write } = setup();
    // 화면에 열지 않은 터미널은 스크롤 명령을 흘려버린다(뷰포트가 DOM 이다) — 버퍼를 직접 민다.
    const core = (term as unknown as { _core: { _bufferService: { scrollLines: (n: number) => void } } })._core;
    vi.spyOn(term, 'scrollToLine').mockImplementation((line) => core._bufferService.scrollLines(line - term.buffer.active.viewportY));
    expect(attachment.jumpTurn('prev')).toBe(false);
    const turn = (n: number): string => `${osc('133;A')}$ turn ${n}\r\n${osc('133;C')}${'line\r\n'.repeat(12)}${osc('133;D;0')}`;
    await write(turn(1) + turn(2) + turn(3));
    expect(onTurnMarks).toHaveBeenLastCalledWith(3);

    expect(attachment.jumpTurn('prev')).toBe(true);
    const third = term.buffer.active.viewportY;
    expect(term.buffer.active.getLine(third)?.translateToString(true)).toBe('$ turn 3');
    attachment.jumpTurn('prev');
    expect(term.buffer.active.getLine(term.buffer.active.viewportY)?.translateToString(true)).toBe('$ turn 2');
    attachment.jumpTurn('next');
    expect(term.buffer.active.viewportY).toBe(third);
  });

  it('친 글자만 입력으로 넘긴다 — 질의에 xterm 이 스스로 보낸 답은 사람이 친 것이 아니다', async () => {
    const { term, typed, write } = setup();
    const sent: string[] = [];
    term.onData((d) => sent.push(d));
    await write(`${ESC}[6n${ESC}[c`);
    expect(sent.length).toBeGreaterThan(0);
    expect(typed).toEqual([]);
    term.input('한글');
    expect(typed).toEqual(['한글']);
  });

  it('떼면 더 듣지 않는다', async () => {
    const { engine, replies, attachment, write } = setup();
    attachment.dispose();
    await write(osc('7501;?') + osc('9;hello'));
    expect(replies).toEqual([]);
    expect(engine.drain()).toBeNull();
  });
});
