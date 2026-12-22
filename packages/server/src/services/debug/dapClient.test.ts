import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEBUG_REQUEST_TIMEOUT_MS } from '@vibisual/shared';
import { DapClient, type DapEvent } from './dapClient.js';

function frame(message: unknown): string {
  const body = JSON.stringify(message);
  return `Content-Length: ${Buffer.byteLength(body, 'utf8')}\r\n\r\n${body}`;
}

function setup() {
  const sent: string[] = [];
  const events: DapEvent[] = [];
  const client = new DapClient((payload) => sent.push(payload), (event) => events.push(event));
  return { client, sent, events };
}

describe('DapClient — 프레임 읽기', () => {
  it('한 덩이에 여러 프레임이 와도, 한 글자씩 쪼개져 와도 같은 이벤트가 나온다', () => {
    const stream = frame({ type: 'event', event: 'initialized' })
      + frame({ type: 'event', event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } });
    const whole = setup();
    whole.client.feed(stream);
    const split = setup();
    for (const ch of stream) split.client.feed(ch);
    const expected = [
      { event: 'initialized' },
      { event: 'stopped', body: { reason: 'breakpoint', threadId: 1 } },
    ];
    expect(whole.events).toEqual(expected);
    expect(split.events).toEqual(expected);
  });

  it('본문에 한글·이모지가 있어도 다음 프레임이 밀리지 않는다 — Content-Length 는 글자 수가 아니라 바이트 수다', () => {
    const stream = frame({ type: 'event', event: 'output', body: { output: '한글 출력 🚀 끝' } })
      + frame({ type: 'event', event: 'terminated' });
    const { client, events } = setup();
    client.feed(stream);
    expect(events).toEqual([
      { event: 'output', body: { output: '한글 출력 🚀 끝' } },
      { event: 'terminated' },
    ]);
  });

  it('한글 본문 하나만 와도 다음 프레임을 기다리지 않고 바로 올린다', () => {
    const { client, events } = setup();
    client.feed(frame({ type: 'event', event: 'output', body: { output: '가나다' } }));
    expect(events).toHaveLength(1);
  });

  it('모르는 헤더와 JSON 이 아닌 본문은 그 프레임만 버린다', () => {
    const { client, events } = setup();
    client.feed('X-Unknown: 1\r\n\r\n');
    client.feed('Content-Length: 5\r\n\r\n{not}');
    client.feed(frame({ type: 'event', event: 'initialized' }));
    expect(events).toEqual([{ event: 'initialized' }]);
  });
});

describe('DapClient — 요청과 응답', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('응답이 뒤바뀐 순서로 와도 seq 로 짝을 찾는다', async () => {
    const { client, sent } = setup();
    const first = client.request('threads');
    const second = client.request('stackTrace', { threadId: 1 });
    expect(sent).toHaveLength(2);
    client.feed(frame({ type: 'response', request_seq: 2, success: true, body: { which: 'second' } }));
    client.feed(frame({ type: 'response', request_seq: 1, success: true, body: { which: 'first' } }));
    await expect(first).resolves.toEqual({ which: 'first' });
    await expect(second).resolves.toEqual({ which: 'second' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('보내는 길이도 바이트로 센다', () => {
    const { client, sent } = setup();
    void client.request('evaluate', { expression: '이름' }).catch(() => undefined);
    const [header, body] = sent[0]!.split('\r\n\r\n');
    expect(header).toBe(`Content-Length: ${Buffer.byteLength(body!, 'utf8')}`);
    client.dispose('done');
  });

  it('어댑터가 실패로 답하면 그 메시지로 거절한다', async () => {
    const { client } = setup();
    const request = client.request('setBreakpoints');
    client.feed(frame({ type: 'response', request_seq: 1, success: false, message: 'no such file' }));
    await expect(request).rejects.toThrow('no such file');
  });

  it('답이 없으면 정해진 시간 뒤 거절하고, 늦게 온 답은 무시한다', async () => {
    const { client } = setup();
    const request = client.request('pause');
    const rejected = expect(request).rejects.toThrow('adapter timeout: pause');
    await vi.advanceTimersByTimeAsync(DEBUG_REQUEST_TIMEOUT_MS);
    await rejected;
    expect(() => client.feed(frame({ type: 'response', request_seq: 1, success: true }))).not.toThrow();
  });

  it('쓰기가 던지면 바로 거절하고 타이머를 남기지 않는다', async () => {
    const client = new DapClient(() => { throw new Error('EPIPE'); }, () => undefined);
    await expect(client.request('initialize')).rejects.toThrow('EPIPE');
    expect(vi.getTimerCount()).toBe(0);
  });

  it('버리면 기다리던 요청을 전부 깨우고, 그 뒤의 입력과 요청을 받지 않는다', async () => {
    const { client, events } = setup();
    const waiting = [client.request('threads'), client.request('scopes')];
    client.dispose('session-closed');
    await expect(waiting[0]).rejects.toThrow('session-closed');
    await expect(waiting[1]).rejects.toThrow('session-closed');
    expect(vi.getTimerCount()).toBe(0);
    client.feed(frame({ type: 'event', event: 'stopped' }));
    expect(events).toEqual([]);
    await expect(client.request('threads')).rejects.toThrow('adapter disconnected');
  });
});
