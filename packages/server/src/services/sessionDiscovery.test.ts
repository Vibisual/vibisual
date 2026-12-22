/** §3.2.4 — `readUserMessages`·`readLastAssistantMessage` 의 증분 이어읽기가 전량 재스캔과 같은 결과인지 고정한다(최적화가 결과를 바꾸면 안 된다). */
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { MAX_AGENT_EVENTS } from '@vibisual/shared';
import {
  readUserMessagesByPath,
  readLastAssistantMessageByPath,
  readLastAssistantEntryByPath,
  isTranscriptInterrupted,
  __resetSessionCachesForTest,
} from './sessionDiscovery.js';

let dir: string;
let fp: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-sessdisc-'));
  fp = path.join(dir, 'session.jsonl');
  __resetSessionCachesForTest();
});

afterEach(() => {
  __resetSessionCachesForTest();
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

let clock = 0;
/** 타임스탬프는 결과에 들어가므로(=id·timestamp) 호출 순서에 대해 결정적이어야 한다. */
function ts(): string {
  clock += 1000;
  return new Date(Date.UTC(2026, 7, 16, 0, 0, 0) + clock).toISOString();
}

function userLine(text: string): string {
  return JSON.stringify({ type: 'user', timestamp: ts(), message: { content: text } });
}

function assistantLine(text: string): string {
  return JSON.stringify({
    type: 'assistant',
    timestamp: ts(),
    message: { content: [{ type: 'text', text }] },
  });
}

function append(lines: string[]): void {
  fs.appendFileSync(fp, lines.join('\n') + '\n', 'utf8');
}

/** 캐시를 버리고 처음부터 다시 훑은 결과 — 비교 기준(= 종전 전량 재파싱). */
function fullUserMessages(): ReturnType<typeof readUserMessagesByPath> {
  __resetSessionCachesForTest();
  return readUserMessagesByPath(fp);
}

function fullLastAssistant(): string | null {
  __resetSessionCachesForTest();
  return readLastAssistantMessageByPath(fp);
}

describe('readUserMessages — 증분 == 전량 재스캔', () => {
  it('문자열 사용자 본문과 블록형 응답을 같은 표시 규칙으로 정리한다', () => {
    append([userLine('# Question\n[link](url)'), assistantLine('**Done** <tag>result</tag>')]);
    const events = readUserMessagesByPath(fp);
    expect(events[0]?.message).toBe('Question\nlink');
    expect(events[0]?.response).toBe('Done result');
    expect(readLastAssistantMessageByPath(fp)).toBe('Done result');
    expect(readUserMessagesByPath(fp)).toEqual(events);
  });

  it('append 를 나눠 먹여도 전량 재스캔과 같다', () => {
    append([userLine('첫 질문'), assistantLine('첫 답')]);
    const warmed = readUserMessagesByPath(fp); // 캐시 워밍(증분 경로 재현)

    append([userLine('둘째 질문'), assistantLine('둘째 답')]);
    const incremental = readUserMessagesByPath(fp);

    expect(incremental).toEqual(fullUserMessages());
    expect(incremental.length).toBe(2);
    expect(warmed.length).toBe(1);
  });

  it('여러 차례 이어 먹여도 매번 전량 재스캔과 같다', () => {
    append([userLine('q0'), assistantLine('a0')]);
    readUserMessagesByPath(fp);
    for (let i = 1; i <= 6; i++) {
      append([userLine(`q${i}`), assistantLine(`a${i}`)]);
      expect(readUserMessagesByPath(fp)).toEqual(fullUserMessages());
    }
  });

  it('한 턴에 assistant 가 여러 번 붙어도(진행 중 턴) 전량 재스캔과 같다', () => {
    // ⚠ 핵심 — 마지막 턴은 아직 안 끝났을 수 있어 누적 상태에 커밋하면 안 된다.
    append([userLine('작업해줘'), assistantLine('1단계 했습니다')]);
    const mid = readUserMessagesByPath(fp);
    expect(mid).toEqual(fullUserMessages());

    append([assistantLine('2단계도 했습니다')]);
    const after = readUserMessagesByPath(fp);
    expect(after).toEqual(fullUserMessages());
    // 같은 턴 하나로 합쳐져야 한다(턴이 둘로 갈라지면 안 된다).
    expect(after.length).toBe(1);
    expect(after[0]?.response).toBe('1단계 했습니다\n\n2단계도 했습니다');
  });

  it('MAX_AGENT_EVENTS 를 넘겨도 id 일련번호가 전량 재스캔과 같다', () => {
    append([userLine('q0'), assistantLine('a0')]);
    readUserMessagesByPath(fp);
    for (let i = 1; i <= MAX_AGENT_EVENTS + 5; i++) {
      append([userLine(`q${i}`), assistantLine(`a${i}`)]);
    }
    const incremental = readUserMessagesByPath(fp);
    expect(incremental).toEqual(fullUserMessages());
    expect(incremental.length).toBe(MAX_AGENT_EVENTS);
  });

  it('개행 없이 끝난 줄은 결과에만 반영되고, 완결된 뒤에도 중복되지 않는다', () => {
    append([userLine('완결된 질문'), assistantLine('완결된 답')]);
    readUserMessagesByPath(fp);

    const partial = userLine('아직 쓰는 중');
    const head = partial.slice(0, 20);
    fs.appendFileSync(fp, head, 'utf8'); // 반쪽 줄 — JSON 으로 안 읽힌다
    expect(readUserMessagesByPath(fp)).toEqual(fullUserMessages());

    fs.appendFileSync(fp, partial.slice(20) + '\n', 'utf8'); // 줄 완결
    const done = readUserMessagesByPath(fp);
    expect(done).toEqual(fullUserMessages());
    expect(done.filter((e) => e.message === '아직 쓰는 중').length).toBe(1);
  });

  it('파일이 줄어들면(재작성) 처음부터 다시 읽어 전량 재스캔과 같다', () => {
    append([userLine('q1'), assistantLine('a1'), userLine('q2'), assistantLine('a2')]);
    readUserMessagesByPath(fp);

    fs.writeFileSync(fp, [userLine('새 대화')].join('\n') + '\n', 'utf8');
    const after = readUserMessagesByPath(fp);
    expect(after).toEqual(fullUserMessages());
    expect(after.length).toBe(1);
  });

  it('빈 파일·없는 파일에서도 전량 재스캔과 같다', () => {
    fs.writeFileSync(fp, '', 'utf8');
    expect(readUserMessagesByPath(fp)).toEqual(fullUserMessages());
    expect(readUserMessagesByPath(path.join(dir, 'nope.jsonl'))).toEqual([]);
  });

  it('돌려준 배열을 호출부가 고쳐도 캐시 원본이 오염되지 않는다', () => {
    append([userLine('q'), assistantLine('a')]);
    const first = readUserMessagesByPath(fp);
    first[0]!.response = '덮어씀';
    expect(readUserMessagesByPath(fp)[0]?.response).toBe('a');
  });
});

describe('readLastAssistantMessage — 증분 == 전량 재스캔', () => {
  it('append 를 나눠 먹여도 전량 재스캔과 같다', () => {
    append([userLine('q1'), assistantLine('a1')]);
    readUserMessagesByPath(fp);
    expect(readLastAssistantMessageByPath(fp)).toEqual(fullLastAssistant());

    append([assistantLine('a2')]);
    const incremental = readLastAssistantMessageByPath(fp);
    expect(incremental).toEqual(fullLastAssistant());
    expect(incremental).toBe('a1\n\na2');
  });

  it('새 user 가 오면 그 앞의 assistant 는 버려진다(전량 재스캔과 같다)', () => {
    append([userLine('q1'), assistantLine('a1')]);
    readLastAssistantMessageByPath(fp);

    append([userLine('q2'), assistantLine('a2')]);
    const incremental = readLastAssistantMessageByPath(fp);
    expect(incremental).toEqual(fullLastAssistant());
    expect(incremental).toBe('a2');
  });

  it('마지막 user 뒤에 assistant 가 없으면 null 이고, 그 뒤 붙으면 값이 된다', () => {
    append([userLine('q1'), assistantLine('a1'), userLine('q2')]);
    expect(readLastAssistantMessageByPath(fp)).toBeNull();
    expect(fullLastAssistant()).toBeNull();

    append([assistantLine('늦은 답')]);
    const incremental = readLastAssistantMessageByPath(fp);
    expect(incremental).toEqual(fullLastAssistant());
    expect(incremental).toBe('늦은 답');
  });

  // 어느 턴의 글인가 — 시각이 함께 나와야 부르는 쪽이 가를 수 있다(§5.5 #17-12 ③-4).
  it('되찾은 글이 **언제 쓰였는지**를 함께 돌려준다', () => {
    append([userLine('q1'), assistantLine('a1')]);
    const first = readLastAssistantEntryByPath(fp);
    expect(first?.text).toBe('a1');
    expect(first?.ts).toBeGreaterThan(0);

    append([userLine('q2'), assistantLine('a2')]);
    const second = readLastAssistantEntryByPath(fp);
    expect(second?.text).toBe('a2');
    // 새 user 가 오면 시각도 함께 버려지고 뒤에 온 글의 시각만 남는다.
    expect(second!.ts).toBeGreaterThan(first!.ts);
  });

  // ⚠ 트랜스크립트는 append-only 라, 증분이 보장하는 되돌림은 **파일이 줄어든 경우**다
  //    (`readContextInfo`·`tokenScan` 도 같은 규약). 더 큰 내용으로의 전면 재작성은 규약 밖이다.
  it('파일이 줄어들면(재작성) 처음부터 다시 읽어 전량 재스캔과 같다', () => {
    for (let i = 0; i < 8; i++) append([userLine(`q${i}`), assistantLine(`a${i}`)]);
    readLastAssistantMessageByPath(fp);

    fs.writeFileSync(fp, [userLine('q'), assistantLine('새 답')].join('\n') + '\n', 'utf8');
    const after = readLastAssistantMessageByPath(fp);
    expect(after).toEqual(fullLastAssistant());
    expect(after).toBe('새 답');
  });
});

describe('readLastAssistantMessage — 첫 조회는 꼬리부터 읽어도 전량 파싱과 같다', () => {
  const KB = 1024;
  /** 규칙을 그대로 옮긴 기준 답: 마지막 `user` 뒤 assistant 글을 모두 잇는다. */
  const oracle = (): string | null => {
    let parts: string[] = [];
    for (const line of fs.readFileSync(fp, 'utf8').split('\n')) {
      let d: { type?: string; message?: { content?: { text?: string }[] } };
      try { d = JSON.parse(line) as typeof d; } catch { continue; }
      if (d.type === 'user') parts = [];
      else if (d.type === 'assistant') parts.push(d.message?.content?.[0]?.text ?? '');
    }
    return parts.length > 0 ? parts.join('\n\n') : null;
  };
  const bulk = (label: string, kb: number): string => assistantLine(`${label}${'x'.repeat(kb * KB)}`);

  it.each([
    ['마지막 user 가 첫 창 안에 있다', () => [userLine('q1'), bulk('old', 900), userLine('q2'), assistantLine('답')]],
    ['마지막 user 가 첫 창 앞에 있다 — 창을 넓힌다', () => [userLine('q1'), bulk('old', 900), userLine('q2'), bulk('a', 200), bulk('b', 200), assistantLine('끝')]],
    ['user 가 하나도 없다 — 처음까지 간다', () => [bulk('a', 200), bulk('b', 300), assistantLine('끝')]],
    ['한 줄이 창보다 길다', () => [userLine('q1'), assistantLine('앞'), bulk('huge', 700), assistantLine('끝')]],
    ['마지막 user 뒤에 글이 없다', () => [userLine('q1'), bulk('a', 400), userLine('q2')]],
  ])('%s', (_name, lines) => {
    append(lines());
    expect(readLastAssistantMessageByPath(fp)).toBe(oracle());
    // 이어 붙은 뒤에도 같다 — 꼬리에서 만든 상태가 증분의 출발점이다.
    append([assistantLine('덧붙은 글')]);
    expect(readLastAssistantMessageByPath(fp)).toBe(oracle());
    append([userLine('q9'), assistantLine('새 턴')]);
    expect(readLastAssistantMessageByPath(fp)).toBe('새 턴');
  });

  it('개행 없는 마지막 user 줄은 결과에만 반영하고, 온전해지면 한 번만 센다', () => {
    append([userLine('q1'), bulk('a', 400), assistantLine('끝')]);
    const half = userLine('q2');
    fs.appendFileSync(fp, half);
    expect(readLastAssistantMessageByPath(fp)).toBeNull();
    fs.appendFileSync(fp, `\n${assistantLine('q2 의 답')}\n`);
    expect(readLastAssistantMessageByPath(fp)).toBe('q2 의 답');
  });
});

describe('isTranscriptInterrupted — 바뀐 기록만 다시 읽는다', () => {
  const stopped = (): string => userLine('[Request interrupted by user]');
  /** `stopped()` 와 글자 수가 같은 평범한 입력. */
  const plain = (): string => userLine('[Request interrupted by USER]');
  const settle = (): void => { const now = Date.now(); vi.spyOn(Date, 'now').mockReturnValue(now + 60_000); };
  afterEach(() => { vi.restoreAllMocks(); });

  it('마지막 대화가 인터럽트 표식이면 true, 이어서 일했거나 평범한 입력이면 false', async () => {
    append([userLine('q'), assistantLine('a'), stopped()]);
    expect(await isTranscriptInterrupted(fp)).toBe(true);
    append([assistantLine('이어서')]);
    expect(await isTranscriptInterrupted(fp)).toBe(false);
    append([userLine('다음')]);
    expect(await isTranscriptInterrupted(fp)).toBe(false);
  });

  it('서브에이전트 줄은 건너뛰고 본 대화의 마지막 줄로 판정한다', async () => {
    append([assistantLine('a'), stopped()]);
    append([JSON.stringify({ type: 'assistant', isSidechain: true, message: { content: [] } })]);
    expect(await isTranscriptInterrupted(fp)).toBe(true);
  });

  it('긴 기록은 꼬리만 읽어 판정한다', async () => {
    append([assistantLine('x'.repeat(400 * 1024)), stopped()]);
    expect(await isTranscriptInterrupted(fp)).toBe(true);
  });

  it('그대로면 다시 열지 않고, 같은 크기로 바뀌거나 잘렸다 다시 자라면 다시 읽는다', async () => {
    append([assistantLine('a'), stopped()]);
    const { size } = fs.statSync(fp);
    settle();
    const open = vi.spyOn(fs.promises, 'open');
    expect(await isTranscriptInterrupted(fp)).toBe(true);
    expect(await isTranscriptInterrupted(fp)).toBe(true);
    expect(open).toHaveBeenCalledTimes(1);

    fs.writeFileSync(fp, `${assistantLine('a')}\n${plain()}\n`);
    fs.utimesSync(fp, 1_000, 1_000);
    expect(fs.statSync(fp).size).toBe(size);
    expect(await isTranscriptInterrupted(fp)).toBe(false);

    fs.truncateSync(fp, 5);
    expect(await isTranscriptInterrupted(fp)).toBe(false);
    fs.writeFileSync(fp, `${assistantLine('a')}\n${stopped()}\n`);
    fs.utimesSync(fp, 2_000, 2_000);
    expect(await isTranscriptInterrupted(fp)).toBe(true);
  });

  it('방금 고친 기록의 판정은 기억하지 않고, 지워진 기록은 false 다', async () => {
    append([assistantLine('a'), stopped()]);
    const open = vi.spyOn(fs.promises, 'open');
    await isTranscriptInterrupted(fp);
    await isTranscriptInterrupted(fp);
    expect(open).toHaveBeenCalledTimes(2);
    fs.rmSync(fp);
    expect(await isTranscriptInterrupted(fp)).toBe(false);
  });
});
