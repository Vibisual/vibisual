import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CMD_BLOCKED_IDLE_MS, CMD_IDLE_MS, CMD_PROGRAM_STATUS_REPLY, CMD_STATE_TICK_MS, type CmdTerminalSignal } from '@vibisual/shared';
import { CmdTerminalWatch } from './cmdTerminalWatch.js';
import { TerminalStateTracker } from './terminalStateSniffer.js';

// §4 (CMD 2차 ⑪(C)) — 화면에 없는 탭의 턴 끝·막힘. 뷰가 붙은 터미널은 뷰의 감지기가 주인이다.

const ESC = String.fromCharCode(27);
const BEL = String.fromCharCode(7);
const TERM = 'term:agent-1:session-1';

function setup() {
  const posted: CmdTerminalSignal[] = [];
  const written: string[] = [];
  const ears: { data?: (p: { termId: string; data: string }) => void; exit?: (p: { termId: string; exitCode: number }) => void } = {};
  const transport = {
    write: (_id: string, data: string) => { written.push(data); },
    onData: (cb: NonNullable<typeof ears.data>) => { ears.data = cb; return () => {}; },
    onExit: (cb: NonNullable<typeof ears.exit>) => { ears.exit = cb; return () => {}; },
  } as unknown as ConstructorParameters<typeof CmdTerminalWatch>[0];
  return { watch: new CmdTerminalWatch(transport, (s) => posted.push(s)), posted, written, ears };
}

beforeEach(() => { vi.useFakeTimers(); vi.setSystemTime(10_000_000); });
afterEach(() => { vi.useRealTimers(); });

describe('CmdTerminalWatch', () => {
  it('뷰가 떠난 뒤의 턴 끝을 올린다', () => {
    const { watch, posted, ears } = setup();
    const release = watch.claim(TERM, new TerminalStateTracker());
    ears.data!({ termId: TERM, data: `${ESC}]9;seen by the view${BEL}` });
    vi.advanceTimersByTime(CMD_STATE_TICK_MS * 2);
    expect(posted).toEqual([]);

    release();
    ears.data!({ termId: TERM, data: `${ESC}]7501;state=done${BEL}` });
    vi.advanceTimersByTime(CMD_STATE_TICK_MS);
    expect(posted.at(-1)).toMatchObject({ termId: TERM, engine: { state: 'done' }, attention: { kind: 'turnEnd' }, viewing: false });
  });

  it('화면만으로 알아채는 막힘도 이어진다', () => {
    const { watch, posted } = setup();
    watch.feed(TERM, 'Continue? (y/n)');
    vi.advanceTimersByTime(CMD_BLOCKED_IDLE_MS + CMD_STATE_TICK_MS);
    expect(posted.at(-1)).toMatchObject({ state: 'blocked' });
  });

  it('지원 질의에 답하되, 재생 조각의 옛 질의·알림은 건너뛴다', () => {
    const { watch, posted, written } = setup();
    watch.feed(TERM, `${ESC}[2J${ESC}[3J${ESC}[H${ESC}]7501;?${BEL}${ESC}]9;old${BEL}`);
    vi.advanceTimersByTime(CMD_STATE_TICK_MS);
    expect(written).toEqual([]);
    expect(posted).toEqual([]);
    watch.feed(TERM, `${ESC}]7501;?${BEL}`);
    expect(written).toEqual([CMD_PROGRAM_STATUS_REPLY]);
  });

  it('세션 터미널이 아닌 것은 듣지 않는다', () => {
    const { watch, posted, ears } = setup();
    watch.feed('run:agent-1:cfg', `hi${BEL}`);
    ears.exit!({ termId: 'run:agent-1:cfg', exitCode: 0 });
    vi.advanceTimersByTime(CMD_IDLE_MS * 2);
    expect(posted).toEqual([]);
  });

  it('끝난 터미널을 알리고, 조용해지면 시계를 세운다', () => {
    const { watch, posted, ears } = setup();
    watch.feed(TERM, 'compiling');
    vi.advanceTimersByTime(CMD_IDLE_MS + CMD_STATE_TICK_MS * 3);
    expect(posted.map((p) => p.state)).toEqual(['working', 'idle']);
    expect(vi.getTimerCount()).toBe(0);
    ears.exit!({ termId: TERM, exitCode: 0 });
    expect(posted.at(-1)).toEqual({ termId: TERM, state: 'idle', exited: true });
  });

  it('새 뷰가 먼저 붙은 자리는 옛 뷰가 떼며 빼앗지 않는다', () => {
    const { watch, posted } = setup();
    const releaseOld = watch.claim(TERM, new TerminalStateTracker());
    watch.claim(TERM, new TerminalStateTracker());
    releaseOld();
    watch.feed(TERM, `x${BEL}`);
    vi.advanceTimersByTime(CMD_STATE_TICK_MS * 2);
    expect(posted).toEqual([]);
  });

  it('떠난 뷰의 화면을 이어받아 읽고, 다시 붙으면 사본을 버린다', () => {
    const { watch, posted } = setup();
    const screen = { write: vi.fn(), lines: vi.fn(() => ['Continue? (y/n)']), dispose: vi.fn() };
    const release = watch.claim(TERM, new TerminalStateTracker(), () => screen);
    release();
    // 온 바이트에는 글이 없다 — 막힘은 이어받은 화면에서 나온다.
    watch.feed(TERM, `${ESC}[3;1H`);
    expect(screen.write).toHaveBeenCalledExactlyOnceWith(`${ESC}[3;1H`);
    vi.advanceTimersByTime(CMD_BLOCKED_IDLE_MS + CMD_STATE_TICK_MS);
    expect(posted.at(-1)).toMatchObject({ state: 'blocked', reason: 'Continue? (y/n)' });
    watch.claim(TERM, new TerminalStateTracker());
    expect(screen.dispose).toHaveBeenCalledTimes(1);
  });

  it('우리가 끈 터미널은 뷰가 떨어질 때 되살아나지 않는다', () => {
    const { watch, posted } = setup();
    const carry = vi.fn();
    const release = watch.claim(TERM, new TerminalStateTracker(), carry);
    watch.forget(TERM);
    release();
    vi.advanceTimersByTime(CMD_IDLE_MS);
    expect(carry).not.toHaveBeenCalled();
    expect(posted).toEqual([]);
  });

  it('우리가 써 넣은 글의 에코는 일이 아니다 — 뷰가 있든 없든 그 감지기에 알린다', () => {
    const { watch, posted } = setup();
    const tracker = new TerminalStateTracker();
    const release = watch.claim(TERM, tracker);
    tracker.reset();
    release();
    watch.noteWrite(TERM, '"C:\\a.png"');
    watch.feed(TERM, '"C:\\a.png"');
    vi.advanceTimersByTime(CMD_STATE_TICK_MS);
    expect(posted.map((p) => p.state)).toEqual(['idle']);
  });
});
