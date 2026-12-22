import { describe, expect, it, vi } from 'vitest';
import { CMD_BLOCK_REASON_MAX, CMD_ENGINE_TITLE_MAX, CMD_INPUT_ECHO_GRACE_MS, CMD_PROGRAM_STATUS_LIMITS, CMD_PROGRAM_STATUS_REPLY, sanitizeCmdEngineText } from '@vibisual/shared';
import {
  ENGINE_OSC,
  KittyNotificationAssembler,
  TerminalEngineState,
  isTerminalReply,
  normalizeWindowTitle,
  parseOsc777,
  parseOsc9,
  parseProgramStatus,
  parseTurnMark,
  pickTurnLine,
} from './terminalEngineSignals.js';

// §4 (CMD 2차 ⑩) — 엔진이 제어열로 말한 것의 해석. 남이 보낸 글자라 상한·제어문자·하위 기록을 거르는 자리를 고정한다.

const chr = String.fromCharCode;
const ESC = chr(27);
const b64 = (text: string): string => Buffer.from(text, 'utf8').toString('base64');

describe('sanitizeCmdEngineText', () => {
  it('제어문자·방향 전환 글자를 걷고 공백을 접고 상한을 지킨다', () => {
    expect(sanitizeCmdEngineText(`a${ESC}[31mb${chr(7)}`, 40)).not.toContain(ESC);
    expect(sanitizeCmdEngineText(`safe${chr(0x202e)}gnp.exe`, 40)).not.toContain(chr(0x202e));
    expect(sanitizeCmdEngineText(`one\r\n  two${chr(9)}three`, 40)).toBe('one two three');
    expect(sanitizeCmdEngineText('x'.repeat(500), 80).length).toBeLessThanOrEqual(80);
    expect(sanitizeCmdEngineText('   ', 80)).toBe('');
  });
});

describe('parseProgramStatus (OSC 7501)', () => {
  it('상태·막힌 종류·진행률·제목·본문을 읽는다', () => {
    const msg = parseProgramStatus(`state=blocked:kind=permission:progress=40:title=${b64('배포')}:msg=${b64('Bash 실행을 허락할까요?')}`);
    expect(msg).toEqual({
      type: 'status',
      status: { state: 'blocked', kind: 'permission', message: 'Bash 실행을 허락할까요?' },
      progress: 40,
      title: '배포',
    });
  });

  it('채움(=)을 뺀 base64 도 읽는다', () => {
    const msg = parseProgramStatus(`state=done:msg=${b64('ok').replace(/=+$/, '')}`);
    expect(msg).toMatchObject({ status: { state: 'done', message: 'ok' } });
  });

  it('질의와 걷기를 가른다', () => {
    expect(parseProgramStatus('?')).toEqual({ type: 'query' });
    expect(parseProgramStatus('state=clear')).toEqual({ type: 'clear' });
  });

  it('하위 기록은 id 를 달아 돌려준다 — 빈 id 는 버린다', () => {
    expect(parseProgramStatus('state=blocked:app=codex:kind=permission:id=startup/hooks'))
      .toEqual({ type: 'status', status: { state: 'blocked', kind: 'permission' }, id: 'startup/hooks' });
    expect(parseProgramStatus('state=clear:id=startup/hooks')).toEqual({ type: 'clear', id: 'startup/hooks' });
    expect(parseProgramStatus('state=done:id=')).toBeNull();
  });

  it('모르는 상태·상한 초과·깨진 본문·제어문자가 든 본문은 통째로 버린다', () => {
    expect(parseProgramStatus('state=dancing')).toBeNull();
    expect(parseProgramStatus('kind=permission')).toBeNull();
    expect(parseProgramStatus(`state=working:${'x'.repeat(CMD_PROGRAM_STATUS_LIMITS.report)}`)).toBeNull();
    expect(parseProgramStatus(`state=done:msg=${'A'.repeat(CMD_PROGRAM_STATUS_LIMITS.messageB64 + 4)}`)).toBeNull();
    expect(parseProgramStatus(`state=done:msg=${Buffer.from([0xff, 0xfe]).toString('base64')}`)).toBeNull();
    expect(parseProgramStatus(`state=done:msg=${b64(`a${ESC}]0;x`)}`)).toBeNull();
  });

  it('종류는 막혔을 때만, 진행률은 0~100 이고 돌거나 막혔을 때만 받는다', () => {
    expect(parseProgramStatus('state=working:kind=permission')).toEqual({ type: 'status', status: { state: 'working' } });
    expect(parseProgramStatus('state=working:progress=101')).toEqual({ type: 'status', status: { state: 'working' } });
    expect(parseProgramStatus('state=done:progress=50')).toEqual({ type: 'status', status: { state: 'done' } });
  });

  it('지원 답은 제어열 하나이고 개행이 없다 — 있으면 셸이 입력 줄을 실행한다', () => {
    expect(CMD_PROGRAM_STATUS_REPLY.startsWith(`${ESC}]7501;?`)).toBe(true);
    expect(/[\r\n]/.test(CMD_PROGRAM_STATUS_REPLY)).toBe(false);
  });
});

describe('parseOsc9', () => {
  it('9;4 는 진행률이다', () => {
    expect(parseOsc9('4;1;37')).toEqual({ type: 'progress', progress: { tone: 'normal', percent: 37 } });
    expect(parseOsc9('4;2;90')).toEqual({ type: 'progress', progress: { tone: 'error', percent: 90 } });
    expect(parseOsc9('4;3')).toEqual({ type: 'progress', progress: { tone: 'normal' } });
    expect(parseOsc9('4;4;250')).toEqual({ type: 'progress', progress: { tone: 'paused', percent: 100 } });
    expect(parseOsc9('4;0')).toEqual({ type: 'progress', progress: null });
  });

  it('다른 하위 명령은 알림으로 읽지 않는다', () => {
    expect(parseOsc9('9;C:/work')).toBeNull();
    expect(parseOsc9('4;9;1')).toBeNull();
  });

  it('그 밖은 알림 글자다', () => {
    expect(parseOsc9('Agent turn complete')).toEqual({ type: 'notice', text: 'Agent turn complete' });
    expect(parseOsc9('   ')).toBeNull();
  });
});

describe('OSC 777 · 99', () => {
  it('777;notify 는 제목과 본문을 한 줄로 잇는다', () => {
    expect(parseOsc777('notify;Claude;Done; really')).toBe('Claude — Done; really');
    expect(parseOsc777('notify;;')).toBeNull();
    expect(parseOsc777('precmd;x')).toBeNull();
  });

  it('99 는 나뉘어 온 제목·본문을 모아 마지막에 한 번 낸다', () => {
    const kitty = new KittyNotificationAssembler();
    expect(kitty.push('i=1:d=0:p=title;Build')).toBeNull();
    expect(kitty.push(`i=1:p=body:e=1;${b64('끝났습니다')}`)).toBe('Build — 끝났습니다');
    expect(kitty.push('i=2:p=?;')).toBeNull();
    expect(kitty.push(';plain')).toBe('plain');
  });

  it('끝내지 않는 알림이 쌓이지 않는다', () => {
    const kitty = new KittyNotificationAssembler();
    for (let i = 0; i < 100; i += 1) kitty.push(`i=${i}:d=0;t`);
    expect(kitty.push('i=0;late')).toBe('late');
  });
});

describe('parseTurnMark · pickTurnLine', () => {
  it('이어 쓰는 줄의 프롬프트는 새 턴이 아니다', () => {
    expect(parseTurnMark('A')).toBe('prompt');
    expect(parseTurnMark('A;cl=m;aid=1')).toBe('prompt');
    expect(parseTurnMark('A;k=s')).toBeNull();
    expect(parseTurnMark('B')).toBeNull();
    expect(parseTurnMark('C')).toBe('output');
    expect(parseTurnMark('D;0')).toBe('end');
  });

  it('가장 가까운 앞뒤 턴을 고른다', () => {
    expect(pickTurnLine([10, 40, 90], 40, 'prev')).toBe(10);
    expect(pickTurnLine([10, 40, 90], 40, 'next')).toBe(90);
    expect(pickTurnLine([10], 10, 'prev')).toBeNull();
    expect(pickTurnLine([], 0, 'next')).toBeNull();
  });
});

describe('normalizeWindowTitle', () => {
  it('도는 표시를 걷어 프레임마다 새 제목이 되지 않는다', () => {
    expect(normalizeWindowTitle(`${chr(0x2802)} Fix the login bug`)).toBe('Fix the login bug');
    expect(normalizeWindowTitle(`${chr(0x2733)} Fix the login bug`)).toBe('Fix the login bug');
  });

  it('셸 실행 파일 경로는 제목이 아니고, 긴 제목은 자른다', () => {
    expect(normalizeWindowTitle('C:\\Windows\\System32\\cmd.exe')).toBe('');
    expect(normalizeWindowTitle('C:\\WINDOWS\\system32\\cmd.exe - claude')).toBe('');
    expect(normalizeWindowTitle('Fix C:\\app\\run.exe crash')).toBe('Fix C:\\app\\run.exe crash');
    expect(normalizeWindowTitle('a'.repeat(400)).length).toBeLessThanOrEqual(CMD_ENGINE_TITLE_MAX);
    expect(normalizeWindowTitle('~/work/app')).toBe('~/work/app');
  });
});

describe('isTerminalReply', () => {
  it('터미널이 스스로 낸 답과 사람이 친 글자를 가른다', () => {
    for (const reply of ['[?1;2c', '[>0;276;0c', '[24;80R', '[0n', '[?2026;2$y', ']11;rgb:0000/0000/0000', 'P1$r0m']) {
      expect(isTerminalReply(ESC + reply)).toBe(true);
    }
    for (const typed of ['a', '한', chr(13), chr(3), `${ESC}[A`, `${ESC}[1;5C`, ESC, `${ESC}[200~paste${ESC}[201~`]) {
      expect(isTerminalReply(typed)).toBe(false);
    }
  });
});

describe('TerminalEngineState', () => {
  const status = (s: TerminalEngineState, body: string): string | null => s.handleOsc(ENGINE_OSC.status, body);

  it('아무 말도 없었으면 낼 것이 없다', () => {
    const s = new TerminalEngineState();
    expect(s.drain()).toBeNull();
    expect(s.drain(true)).toBeNull();
  });

  it('바뀐 것만 내고, 걷히면 null 로 걷어 준다', () => {
    const s = new TerminalEngineState();
    status(s, 'state=working:progress=10');
    expect(s.drain()).toEqual({ engine: { state: 'working' }, progress: { percent: 10, tone: 'normal' } });
    status(s, 'state=working:progress=10');
    expect(s.drain()).toBeNull();
    status(s, 'state=working');
    expect(s.drain()).toEqual({ progress: null });
    status(s, 'state=clear');
    expect(s.drain()).toEqual({ engine: null });
  });

  it('온 적 없는 기록을 걷는 말은 아무 일도 아니다 — 화면 폴백을 끄지 않는다', () => {
    const s = new TerminalEngineState();
    status(s, 'state=clear');
    expect(s.drain(true)).toBeNull();
  });

  it('턴 끝은 가장자리에서 한 번만 주의를 낸다', () => {
    const s = new TerminalEngineState();
    status(s, `state=done:msg=${b64('다 했습니다')}`);
    expect(s.drain()?.attention).toEqual({ kind: 'turnEnd', text: '다 했습니다' });
    status(s, `state=done:msg=${b64('다 했습니다')}`);
    expect(s.drain()?.attention).toBeUndefined();
    status(s, 'state=working');
    status(s, 'state=error');
    expect(s.drain()?.attention).toEqual({ kind: 'error' });
  });

  it('턴 하나의 끝을 알림·벨이 겹쳐 알려도 하나로 남고 글자는 살린다', () => {
    const s = new TerminalEngineState();
    s.handleBell(1_000_000);
    s.handleOsc(ENGINE_OSC.notify, 'Finished the refactor');
    status(s, 'state=done');
    expect(s.drain()?.attention).toEqual({ kind: 'turnEnd', text: 'Finished the refactor' });
    expect(s.drain()).toBeNull();
  });

  it('친 글자 바로 뒤의 벨은 부르는 소리가 아니다', () => {
    const s = new TerminalEngineState();
    s.noteInput(5_000);
    s.handleBell(5_000 + CMD_INPUT_ECHO_GRACE_MS - 1);
    expect(s.drain()).toBeNull();
    s.handleBell(5_000 + CMD_INPUT_ECHO_GRACE_MS);
    expect(s.drain()?.attention).toEqual({ kind: 'bell' });
  });

  it('보고 있었는지를 주의와 함께 싣는다', () => {
    const s = new TerminalEngineState();
    s.isViewing = () => true;
    s.handleOsc(ENGINE_OSC.notify, 'hi');
    expect(s.drain()).toEqual({ attention: { kind: 'notice', text: 'hi' }, viewing: true });
  });

  it('지원 질의에 답한다 — 재생 중에는 답하지 않고 주의도 만들지 않는다', () => {
    const s = new TerminalEngineState();
    expect(status(s, '?')).toBe(CMD_PROGRAM_STATUS_REPLY);
    const started = vi.fn();
    s.onReplayStart = started;
    s.beginReplay();
    expect(started).toHaveBeenCalledOnce();
    expect(status(s, '?')).toBeNull();
    s.handleOsc(ENGINE_OSC.notify, 'old news');
    status(s, 'state=done');
    expect(s.drain()).toEqual({ engine: { state: 'done' } });
    s.endReplay();
    expect(status(s, '?')).toBe(CMD_PROGRAM_STATUS_REPLY);
  });

  it('명령이 끝나면 걷지 않고 죽은 진행률을 걷는다', () => {
    const s = new TerminalEngineState();
    s.handleOsc(ENGINE_OSC.notify, '4;1;50');
    expect(s.drain()).toEqual({ progress: { tone: 'normal', percent: 50 } });
    s.handleOsc(ENGINE_OSC.turnMark, 'D;1');
    expect(s.drain()).toEqual({ progress: null });
  });

  it('터미널이 끝나면 전부 잊는다', () => {
    const s = new TerminalEngineState();
    status(s, 'state=working');
    s.handleWindowTitle('task');
    s.drain();
    s.clear();
    expect(s.drain(true)).toBeNull();
  });

  it('막힘 본문은 근거 상한 안에 든다', () => {
    const s = new TerminalEngineState();
    status(s, `state=blocked:msg=${b64('q'.repeat(CMD_BLOCK_REASON_MAX + 50))}`);
    expect(s.drain()?.engine?.message?.length).toBeLessThanOrEqual(CMD_BLOCK_REASON_MAX);
  });

  it('하위 기록은 막힘과 그 해제만 얹는다 — 하위 작업의 끝은 턴의 끝이 아니다', () => {
    const s = new TerminalEngineState();
    status(s, 'state=blocked:app=codex:kind=permission:id=startup/hooks');
    expect(s.drain()).toEqual({ engine: { state: 'blocked', kind: 'permission' } });
    status(s, 'state=clear:id=startup/hooks');
    expect(s.drain()).toEqual({ engine: null });
    status(s, 'state=working:app=codex');
    status(s, 'state=blocked:kind=question:id=sub-1');
    expect(s.drain()).toEqual({ engine: { state: 'blocked', kind: 'question' } });
    status(s, 'state=done:id=sub-1');
    expect(s.drain()).toEqual({ engine: { state: 'working' } });
    status(s, 'state=clear:id=never-seen');
    expect(s.drain()).toBeNull();
  });

  it('설명 없이 온 막힘의 이유는 바로 앞의 알림 글이다 — 지난 턴의 끝 알림은 아니다', () => {
    const s = new TerminalEngineState();
    s.handleOsc(ENGINE_OSC.notify, '가짜 답변입니다.');
    status(s, 'state=done:app=codex');
    status(s, 'state=working:app=codex');
    status(s, 'state=blocked:app=codex:kind=permission');
    expect(s.drain()?.engine).toEqual({ state: 'blocked', kind: 'permission' });
    status(s, 'state=working:app=codex');
    s.handleOsc(ENGINE_OSC.notify, 'Approval requested: node -e "1"');
    status(s, 'state=blocked:app=codex:kind=permission');
    expect(s.drain()?.engine).toEqual({ state: 'blocked', kind: 'permission', message: 'Approval requested: node -e "1"' });
    s.handleOsc(ENGINE_OSC.notify, 'later notice');
    status(s, `state=blocked:kind=permission:msg=${b64('Run it?')}`);
    expect(s.drain()?.engine).toEqual({ state: 'blocked', kind: 'permission', message: 'Run it?' });
  });
});
