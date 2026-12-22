import { describe, it, expect } from 'vitest';
import xterm from '@xterm/xterm';
import { CMD_BLOCKED_IDLE_MS, CMD_IDLE_MS, CMD_INPUT_ECHO_GRACE_MS, CMD_WORKING_REPORT_MS } from '@vibisual/shared';
import { readScreenLines } from './terminalScreen.js';
import { classifyCmdTerminalTail, isAnswerKey, linesBelow, TerminalStateTracker } from './terminalStateSniffer.js';

// §4 (CMD 터미널 ①) 상태 감지기 — 지나가는 출력의 물음표를 "막힘"으로 읽지 않고, 조용해진 직후에 상태를 흔들지 않는다.

const ESC = String.fromCharCode(27);

describe('classifyCmdTerminalTail', () => {
  it('예/아니오 확인 프롬프트를 막힘으로 읽는다', () => {
    expect(classifyCmdTerminalTail('Overwrite existing file? (y/n)').blocked).toBe(true);
    expect(classifyCmdTerminalTail('Continue? [Y/n]').blocked).toBe(true);
    expect(classifyCmdTerminalTail('Proceed (yes/no)').blocked).toBe(true);
  });

  it('Claude Code 권한 프롬프트를 막힘으로 읽는다', () => {
    const screen = [
      'Bash(rm -rf build)',
      '',
      'Do you want to proceed?',
    ].join('\n');
    const out = classifyCmdTerminalTail(screen);
    expect(out.blocked).toBe(true);
    expect(out.reason).toBe('Do you want to proceed?');
  });

  it('자격증명 입력 대기를 막힘으로 읽는다', () => {
    expect(classifyCmdTerminalTail('Password:').blocked).toBe(true);
    expect(classifyCmdTerminalTail('Enter API key:').blocked).toBe(true);
  });

  it('ANSI 색·커서 시퀀스가 섞여 있어도 판정한다', () => {
    const colored = `${ESC}[32mDone.${ESC}[0m\n${ESC}[1mContinue? (y/n)${ESC}[0m`;
    expect(classifyCmdTerminalTail(colored).blocked).toBe(true);
  });

  it('평범한 출력은 막힘이 아니다', () => {
    expect(classifyCmdTerminalTail('build finished in 3.2s').blocked).toBe(false);
    expect(classifyCmdTerminalTail('$ ').blocked).toBe(false);
    expect(classifyCmdTerminalTail('').blocked).toBe(false);
  });

  it('꼬리 밖(오래된 줄)의 질문은 줍지 않는다 — 오탐 방지의 핵심', () => {
    const screen = [
      'Do you want to continue?',   // 옛 질문 — 이미 답한 줄
      'yes',
      'installing packages',
      'linking dependencies',
      'writing lockfile',
    ].join('\n');
    expect(classifyCmdTerminalTail(screen).blocked).toBe(false);
  });

  // ── QA 회귀: 오탐이 실제로 사용자를 때렸던 자리 ──────────────────────────
  it('에이전트가 답을 물음표로 끝내는 것은 막힘이 아니다 — idle 이다', () => {
    // 종전의 맨 물음표 규칙(/\?\s*$/)은 **매 턴 끝마다** 앰버 링과 OS 알림을 띄웠다.
    // herdr 정의상 "다음 프롬프트를 받을 준비"는 idle 이고 blocked 는 멈춰 선 상태다.
    expect(classifyCmdTerminalTail('이 방식으로 진행하면 될까요?').blocked).toBe(false);
    expect(classifyCmdTerminalTail('무엇을 더 도와드릴까요?').blocked).toBe(false);
    expect(classifyCmdTerminalTail('Shall I go ahead and refactor the whole module for you?').blocked).toBe(false);
  });

  it('무엇을 고를지 묻는 CLI 질문형은 여전히 막힘으로 읽는다', () => {
    expect(classifyCmdTerminalTail('Which file do you want to edit?').blocked).toBe(true);
    expect(classifyCmdTerminalTail('Select a template?').blocked).toBe(true);
    expect(classifyCmdTerminalTail('브랜치를 선택하세요:').blocked).toBe(true);
  });

  it('번호 선택지가 떠 있으면 막힘 — 단, 로그 속 번호 한 줄은 아니다', () => {
    expect(classifyCmdTerminalTail('❯ 1. Yes\n  2. No, tell Claude what to do differently').blocked).toBe(true);
    expect(classifyCmdTerminalTail('1) install\n2) skip').blocked).toBe(true);
    // 빌드 로그가 우연히 번호로 끝나는 경우는 줍지 않는다.
    expect(classifyCmdTerminalTail('Suites run: 4\n1) auth.spec.ts passed').blocked).toBe(false);
    // 입력 칸과 고르는 커서의 글자가 같은 CLI 가 있다 — 친 글 한 줄은 고르기 창이 아니다.
    expect(classifyCmdTerminalTail('❯ 1. rename the button').blocked).toBe(false);
  });

  it('근거 문자열은 마지막 줄 한 줄이다', () => {
    const out = classifyCmdTerminalTail('preparing\nApply this change? (y/n)');
    expect(out.reason).toBe('Apply this change? (y/n)');
  });

  it('물음 줄이 없으면 키 안내 줄과 선택지 줄을 건너뛴 가장 가까운 줄이 근거다 — 코덱스 시작 때의 훅 확인 창', () => {
    const screen = [
      'Hooks need review',
      '5 hooks are new or changed.',
      'Hooks can run outside the sandbox after you trust them.',
      '› 1. Review hooks',
      '  2. Trust all and continue',
      "  3. Continue without trusting (hooks won't run)",
      '  enter confirm · esc skip',
    ].join('\n');
    expect(classifyCmdTerminalTail(screen)).toEqual({ blocked: true, reason: 'Hooks can run outside the sandbox after you trust them.' });
    expect(classifyCmdTerminalTail('Enter API key:')).toEqual({ blocked: true, reason: 'Enter API key:' });
  });
});

describe('TerminalStateTracker', () => {
  it('바이트가 흐르면 working 을 한 번 신고한다', () => {
    const t0 = 1_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('compiling...', t0 + 10);
    expect(tr.poll(t0 + 20)).toEqual({ state: 'working' });
    // 같은 상태는 다시 신고하지 않는다(신호 스팸 방지).
    expect(tr.poll(t0 + 30)).toBeNull();
  });

  it('조용해지고 꼬리가 프롬프트면 blocked 로 전이한다', () => {
    const t0 = 2_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('Do you want to proceed? (y/n)', t0);
    tr.poll(t0 + 10); // working
    const out = tr.poll(t0 + CMD_BLOCKED_IDLE_MS + 1);
    expect(out?.state).toBe('blocked');
    expect(out?.reason).toContain('Do you want to proceed?');
  });

  it('막힌 뒤 사용자가 답해 출력이 다시 흐르면 working 으로 돌아온다', () => {
    const t0 = 3_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('Continue? (y/n)', t0);
    tr.poll(t0 + CMD_BLOCKED_IDLE_MS + 1);
    tr.feed('\nrunning tests', t0 + CMD_BLOCKED_IDLE_MS + 50);
    expect(tr.poll(t0 + CMD_BLOCKED_IDLE_MS + 60)).toEqual({ state: 'working' });
  });

  it('프롬프트가 아닌 채로 오래 조용하면 idle 로 내려간다', () => {
    const t0 = 4_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('build finished', t0);
    tr.poll(t0 + 10);
    // 애매한 구간(조용하지만 idle 이라 하기엔 이른) — 상태를 흔들지 않는다.
    expect(tr.poll(t0 + CMD_BLOCKED_IDLE_MS + 1)).toBeNull();
    expect(tr.poll(t0 + CMD_IDLE_MS + 1)).toEqual({ state: 'idle' });
  });

  it('reset 은 꼬리를 버려 옛 화면으로 막힘을 오판하지 않는다', () => {
    const t0 = 5_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('Continue? (y/n)', t0);
    tr.reset(t0 + 100);
    expect(tr.poll(t0 + 100 + CMD_BLOCKED_IDLE_MS + 1)?.state).not.toBe('blocked');
  });
});

// §4 (CMD 2차 ⑩(E)) — 화면이 움직였다고 전부 일은 아니다.
describe('TerminalStateTracker — 에코·재생·종료', () => {
  it('친 글자의 에코는 working 이 아니다', () => {
    const t0 = 6_000_000;
    const tr = new TerminalStateTracker(t0 - CMD_IDLE_MS);
    expect(tr.poll(t0)?.state).toBe('idle');
    tr.engine.noteInput(t0 + 100);
    tr.feed('h', t0 + 120);
    expect(tr.poll(t0 + 130)).toBeNull();
    // 유예가 지난 출력은 친 글자가 아니라 일이다.
    tr.feed('thinking', t0 + 100 + CMD_INPUT_ECHO_GRACE_MS);
    expect(tr.poll(t0 + 110 + CMD_INPUT_ECHO_GRACE_MS)?.state).toBe('working');
  });

  it('탭을 다시 열어 지난 출력이 재생돼도 working 이 뜨지 않는다', () => {
    const t0 = 7_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.engine.onReplayStart = () => {};
    tr.reset(t0);
    tr.feed('yesterday output', t0 + 5);
    expect(tr.poll(t0 + 10)?.state).toBe('idle');
    tr.engine.endReplay();
    tr.feed('new output', t0 + 20);
    expect(tr.poll(t0 + 30)?.state).toBe('working');
  });

  it('재생된 화면이 확인 프롬프트면 막힘으로 읽는다', () => {
    const t0 = 8_000_000;
    const tr = new TerminalStateTracker(t0);
    tr.engine.onReplayStart = () => {};
    tr.reset(t0);
    tr.feed('Continue? (y/n)', t0 + 5);
    expect(tr.poll(t0 + 10)?.state).toBe('blocked');
  });

  it('상태가 그대로여도 엔진이 새로 말하면 신고에 얹는다', () => {
    const t0 = 9_000_000;
    const tr = new TerminalStateTracker(t0 - CMD_IDLE_MS);
    tr.poll(t0);
    tr.engine.handleOsc(7501, 'state=blocked:kind=question');
    expect(tr.poll(t0 + 10)).toEqual({ state: 'idle', engine: { state: 'blocked', kind: 'question' } });
    expect(tr.poll(t0 + 20)).toBeNull();
  });

  it('끝난 터미널은 지난 화면으로 판정하지 않는다', () => {
    const t0 = 9_500_000;
    const tr = new TerminalStateTracker(t0);
    tr.feed('Continue? (y/n)', t0);
    tr.clear(t0 + 1);
    expect(tr.poll(t0 + 10)).toBeNull();
  });
});

describe('isAnswerKey', () => {
  it('Enter·Esc·Ctrl+C 는 언제나, 번호와 y/n 은 물음이 떠 있을 때만 답이다', () => {
    for (const key of ['\r', ESC, String.fromCharCode(3), 'yes\r']) expect(isAnswerKey(key, false)).toBe(true);
    for (const key of ['1', 'y', 'N']) {
      expect(isAnswerKey(key, true)).toBe(true);
      expect(isAnswerKey(key, false)).toBe(false);
    }
    // 화살표는 고르는 중이지 답이 아니다.
    for (const key of [`${ESC}[A`, 'x', '10']) expect(isAnswerKey(key, true)).toBe(false);
  });
});

describe('linesBelow', () => {
  it('아래로 이어진 줄만 돌려준다 — 위가 밀려 올라가도, 마지막 줄에 에코가 붙어도', () => {
    expect(linesBelow(['a', 'Go? (y/n)'], ['a', 'Go? (y/n) y', 'working'])).toEqual(['working']);
    expect(linesBelow(['a', 'b', 'Go? (y/n)'], ['b', 'Go? (y/n) y', 'one', 'two'])).toEqual(['one', 'two']);
    expect(linesBelow(['Go? (y/n)'], ['Go? (y/n)'])).toEqual([]);
  });

  it('제자리에서 고쳐 그려졌으면 null', () => {
    expect(linesBelow(['Question 1?', '❯ 1. A', '2. B'], ['Question 2?', '❯ 1. C', '2. D'])).toBeNull();
    expect(linesBelow(['Question 1?', '❯ 1. A', '2. B'], ['$'])).toBeNull();
  });
});

// §4 (CMD 2차 ⑪(E)) — 판정의 근거는 바이트가 아니라 실제 화면이다.
describe('TerminalStateTracker — 실제 화면', () => {
  const T0 = 20_000_000;
  const at = (row: number, text: string): string => `${ESC}[${row};1H${text}`;
  const DIALOG = [at(2, 'Do you want to proceed?'), at(3, '❯ 1. Yes'), at(4, '  2. No'), at(6, 'Esc to cancel')].join('');
  const GONE = [2, 3, 4, 6].map((row) => at(row, `${ESC}[K`)).join('');

  function setup() {
    const term = new xterm.Terminal({ cols: 60, rows: 8, scrollback: 50, allowProposedApi: true });
    const tracker = new TerminalStateTracker(T0);
    tracker.readScreen = () => readScreenLines(term);
    /** 뷰와 같은 순서 — 화면에 쓰고 감지기에 먹인다. */
    const feed = (data: string, now: number): Promise<void> => new Promise((done) => { term.write(data, done); tracker.feed(data, now); });
    return { tracker, feed };
  }
  const quiet = (from: number): number => from + CMD_BLOCKED_IDLE_MS + 1;

  it('바뀐 칸만 와서 바이트로는 글이 안 되는 물음도 알아챈다', async () => {
    const { tracker, feed } = setup();
    await feed(at(5, 'letter to collect'), T0);
    const diff = `${at(5, 'En')}${ESC}[1C${ESC}[5;4Her to select ${ESC}[4C`;
    expect(classifyCmdTerminalTail(diff).blocked).toBe(false);
    await feed(diff, T0 + 10);
    expect(tracker.poll(quiet(T0 + 10))?.state).toBe('blocked');
  });

  it('답한 줄 물음은 그 뒤 조용히 일해도 다시 막힘이 아니다', async () => {
    const { tracker, feed } = setup();
    await feed('Install now? (y/n) ', T0);
    expect(tracker.poll(quiet(T0))).toMatchObject({ state: 'blocked', reason: 'Install now? (y/n)' });
    const answered = quiet(T0) + 10;
    tracker.noteInput('y', answered);
    await feed('y', answered + 5);
    tracker.noteInput('\r', answered + 10);
    await feed('\r\n', answered + 15);
    expect(tracker.poll(answered + 20)).toMatchObject({ answeredAgoMs: 10 });
    expect(tracker.poll(quiet(answered + 15))?.state).not.toBe('blocked');
    // 아래에 새 물음이 이어지면 그것은 다시 막힘이다.
    await feed('Overwrite? (y/n) ', quiet(answered + 100));
    expect(tracker.poll(quiet(quiet(answered + 100)))).toMatchObject({ state: 'blocked', reason: 'Overwrite? (y/n)' });
  });

  it('답한 창이 걷힌 자리에 똑같은 창이 또 뜨면 새 물음이다', async () => {
    const { tracker, feed } = setup();
    await feed(DIALOG, T0);
    expect(tracker.poll(quiet(T0))?.state).toBe('blocked');
    const answered = quiet(T0) + 10;
    tracker.noteInput('1', answered);
    expect(tracker.poll(answered + 5)?.state).not.toBe('blocked');
    await feed(GONE, answered + 20);
    await feed(DIALOG, answered + 700);
    expect(tracker.poll(quiet(answered + 700))).toMatchObject({ state: 'blocked', reason: 'Do you want to proceed?' });
  });

  it('창이 걷히지 않고 글만 바뀐 다음 물음도 새 물음이다', async () => {
    const { tracker, feed } = setup();
    await feed(DIALOG, T0);
    tracker.poll(quiet(T0));
    const answered = quiet(T0) + 10;
    tracker.noteInput('\r', answered);
    await feed(at(2, `Which color should it be?${ESC}[K`), answered + 700);
    expect(tracker.poll(quiet(answered + 700))).toMatchObject({ state: 'blocked', reason: 'Which color should it be?' });
  });

  it('입력 줄에 친 번호 목록은 고르기 창이 아니다', async () => {
    const { tracker, feed } = setup();
    tracker.noteInput(`${ESC}[200~1. fix the header\n2. fix the footer${ESC}[201~`, T0);
    await feed(`${at(6, '❯ 1. fix the header')}${at(7, '  2. fix the footer')}`, T0 + 20);
    expect(tracker.poll(quiet(T0 + 20))?.state).not.toBe('blocked');
  });

  it('일하는 동안은 바뀐 것이 없어도 1분마다 다시 신고한다', () => {
    const { tracker } = setup();
    tracker.feed('step 1', T0);
    expect(tracker.poll(T0 + 10)?.state).toBe('working');
    tracker.feed('step 2', T0 + CMD_WORKING_REPORT_MS - 10);
    expect(tracker.poll(T0 + CMD_WORKING_REPORT_MS)).toBeNull();
    tracker.feed('step 3', T0 + CMD_WORKING_REPORT_MS + 10);
    expect(tracker.poll(T0 + CMD_WORKING_REPORT_MS + 20)).toEqual({ state: 'working' });
  });

  it('보낸 Enter 에 이어 곧바로 뜬 창은 다 그려진 뒤 한 번만 막힘이 된다 — 막힘과 실행 중을 오가지 않는다', async () => {
    const { tracker, feed } = setup();
    tracker.noteInput('run it', T0 + CMD_IDLE_MS);
    tracker.noteInput('\r', T0 + CMD_IDLE_MS + 10);
    const shown = T0 + CMD_IDLE_MS + 400;
    await feed(DIALOG, shown); // 에코로 치는 시간 안이다.
    const seen: unknown[] = [];
    for (let t = shown + 50; t < shown + CMD_BLOCKED_IDLE_MS * 2; t += 1000) {
      const out = tracker.poll(t);
      if (out) seen.push(out.state);
      await feed(at(1, t % 2000 < 1000 ? '●' : ' '), t + 200); // 떠 있는 내내 깜빡이는 점.
    }
    expect(seen).toEqual(['working', 'blocked']);
  });

  it('막힌 창에서 고르느라 커서를 옮기는 동안은 계속 막힘이다', async () => {
    const { tracker, feed } = setup();
    await feed(DIALOG, T0);
    expect(tracker.poll(quiet(T0))?.state).toBe('blocked');
    const moved = quiet(T0) + 500;
    tracker.noteInput(`${ESC}[B`, moved);
    await feed(`${at(3, '  1. Yes')}${at(4, '❯ 2. No')}`, moved + 30);
    expect(tracker.poll(moved + 100)).toBeNull();
  });

  it('오래 조용하던 탭에서 지시를 보낸 순간을 유휴로 읽지 않는다', async () => {
    const { tracker, feed } = setup();
    await feed('done', T0);
    expect(tracker.poll(T0 + 10)?.state).toBe('working');
    const sent = T0 + CMD_IDLE_MS - 100;
    tracker.noteInput('next task', sent - 50);
    tracker.noteInput('\r', sent);
    expect(tracker.poll(sent + 400)?.state).not.toBe('idle');
    expect(tracker.poll(sent + CMD_IDLE_MS + 1)?.state).toBe('idle');
  });

  it('Esc 로 끊고 조용해지면 15초를 기다리지 않고 유휴다 — 계속 흐르면 여전히 실행 중이다', async () => {
    const { tracker, feed } = setup();
    await feed('answering', T0);
    expect(tracker.poll(T0 + 10)?.state).toBe('working');
    tracker.noteInput(ESC, T0 + 1000);
    await feed('still answering', T0 + 1600);
    expect(tracker.poll(T0 + CMD_BLOCKED_IDLE_MS + 1010)).toMatchObject({ state: 'working' });
    expect(tracker.poll(T0 + 1600 + CMD_BLOCKED_IDLE_MS)?.state).toBe('idle');
  });

  it('쉬던 탭에서 누른 Esc·Enter 는 실행 중으로 올리지 않는다', () => {
    const { tracker } = setup();
    expect(tracker.poll(T0 + CMD_IDLE_MS)?.state).toBe('idle');
    for (const [i, key] of [ESC, '\r'].entries()) {
      const at0 = T0 + CMD_IDLE_MS + 10_000 * (i + 1);
      tracker.noteInput(key, at0);
      expect(tracker.poll(at0 + 500)?.state).toBe('idle');
      expect(tracker.poll(at0 + 4000)).toBeNull();
    }
  });

  it('다시 실어 보낼 때는 막힌 까닭도 함께다', async () => {
    const { tracker, feed } = setup();
    await feed(DIALOG, T0);
    tracker.poll(quiet(T0));
    expect(tracker.current).toEqual({ state: 'blocked', reason: 'Do you want to proceed?' });
  });
});
