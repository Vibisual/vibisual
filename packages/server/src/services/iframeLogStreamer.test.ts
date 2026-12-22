import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WebSocket } from 'ws';
import {
  IFRAME_LOG_BATCH_MS, IFRAME_LOG_POLL_INTERVAL_MS, IFRAME_LOG_SERVER_BUFFER_MAX, IFRAME_LOG_TAIL_BYTES,
} from '@vibisual/shared';
import type { IframeLogAppendPayload, IframeLogInitPayload } from '@vibisual/shared';
import { IframeLogStreamer } from './iframeLogStreamer.js';

interface FakeSocket { ws: WebSocket; init: IframeLogInitPayload[]; append: IframeLogAppendPayload[]; readyState: number }

function socket(): FakeSocket {
  const fake: FakeSocket = { ws: undefined as unknown as WebSocket, init: [], append: [], readyState: 1 };
  fake.ws = {
    get readyState() { return fake.readyState; },
    send(data: string) {
      const message = JSON.parse(data) as { type: string; payload: never };
      if (message.type === 'iframe_log_init') fake.init.push(message.payload);
      else fake.append.push(message.payload);
    },
  } as unknown as WebSocket;
  return fake;
}

let root = '';
let file = '';
let streamer: IframeLogStreamer;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-iframe-log-'));
  file = path.join(root, 'out.log');
  vi.useFakeTimers();
  streamer = new IframeLogStreamer((port) => (port === 1 ? file : null));
});
afterEach(() => {
  streamer.shutdown();
  expect(vi.getTimerCount()).toBe(0);
  vi.useRealTimers();
  fs.rmSync(root, { recursive: true, force: true });
});

/** 다음 읽기와 그 묶음 전송까지 시간을 보낸다. */
function nextTick(): void { vi.advanceTimersByTime(IFRAME_LOG_POLL_INTERVAL_MS + IFRAME_LOG_BATCH_MS); }
function texts(payloads: { lines: { text: string }[] }[]): string[] { return payloads.flatMap((p) => p.lines.map((l) => l.text)); }

describe('IframeLogStreamer', () => {
  it('구독하면 지금까지의 줄을 시각 없이 주고, 그 뒤 줄은 시각과 함께 준다', () => {
    fs.writeFileSync(file, 'ready\r\n\x1b[31merror: boom\x1b[0m\n\n');
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    expect(a.init).toHaveLength(1);
    expect(a.init[0]).toMatchObject({ port: 1, shellId: 'sh' });
    expect(a.init[0]!.lines).toEqual([
      { seq: 0, ts: 0, text: 'ready' },
      { seq: 1, ts: 0, text: 'error: boom', level: 'error' },
    ]);
    fs.appendFileSync(file, 'warning: slow\n');
    nextTick();
    expect(a.append).toHaveLength(1);
    expect(a.append[0]!.lines[0]).toMatchObject({ seq: 2, text: 'warning: slow', level: 'warn' });
    expect(a.append[0]!.lines[0]!.ts).toBeGreaterThan(0);
  });

  it('짝이 되는 서버가 없으면 이유를 주고 타이머를 걸지 않는다', () => {
    const a = socket();
    streamer.subscribe(2, undefined, a.ws);
    expect(a.init[0]).toEqual({ port: 2, lines: [], unavailable: 'no-server-entry' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('아직 없는 파일은 기다렸다가 생기면 읽는다', () => {
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    nextTick();
    fs.writeFileSync(file, 'late\n');
    nextTick();
    expect(texts(a.append)).toEqual(['late']);
  });

  it('줄이 덜 끝났으면 이어 붙여 한 줄로 준다', () => {
    fs.writeFileSync(file, 'half');
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    expect(a.init[0]!.lines).toEqual([]);
    fs.appendFileSync(file, ' done\n');
    nextTick();
    expect(texts(a.append)).toEqual(['half done']);
  });

  it('한글 한 글자의 바이트가 두 번에 나뉘어 와도 깨지지 않는다', () => {
    const bytes = Buffer.from('서버 준비\n', 'utf8');
    fs.writeFileSync(file, bytes.subarray(0, 1));
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    fs.appendFileSync(file, bytes.subarray(1, 5));
    nextTick();
    fs.appendFileSync(file, bytes.subarray(5));
    nextTick();
    expect(texts(a.append)).toEqual(['서버 준비']);
  });

  it('파일이 줄어들면(다시 만들어짐) 처음부터 읽고 옛 조각을 버린다', () => {
    fs.writeFileSync(file, 'old line that is long\nleft over');
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    fs.writeFileSync(file, 'new\n');
    nextTick();
    expect(texts(a.append)).toEqual(['new']);
  });

  it('큰 파일은 끝부분만 읽고, 잘려 나간 첫 줄은 보여 주지 않는다', () => {
    // 보관 줄 수 상한에 걸리면 잘린 첫 줄이 저절로 밀려나 이 시험이 뜻을 잃는다 — 그보다 적게 들어가는 긴 줄로 잰다.
    const text = '가'.repeat(1000);
    const line = `${text}\n`;
    const count = Math.ceil((IFRAME_LOG_TAIL_BYTES * 2) / Buffer.byteLength(line)) + 1;
    fs.writeFileSync(file, line.repeat(count));
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    expect(a.init[0]!.lines.length).toBeGreaterThan(0);
    expect(a.init[0]!.lines.length).toBeLessThan(IFRAME_LOG_SERVER_BUFFER_MAX);
    expect(new Set(a.init[0]!.lines.map((l) => l.text))).toEqual(new Set([text]));
  });

  it('늦게 들어온 구독자는 최근 줄만 받고, 보관 줄 수는 상한을 넘지 않는다', () => {
    const a = socket();
    streamer.subscribe(1, 'sh', a.ws);
    fs.writeFileSync(file, Array.from({ length: IFRAME_LOG_SERVER_BUFFER_MAX + 50 }, (_, i) => `line ${i}\n`).join(''));
    nextTick();
    const b = socket();
    streamer.subscribe(1, 'sh', b.ws);
    expect(b.init[0]!.lines).toHaveLength(IFRAME_LOG_SERVER_BUFFER_MAX);
    expect(b.init[0]!.lines.at(-1)!.text).toBe(`line ${IFRAME_LOG_SERVER_BUFFER_MAX + 49}`);
    expect(a.append[0]!.lines).toHaveLength(IFRAME_LOG_SERVER_BUFFER_MAX + 50);
  });

  it('같은 포트라도 셸이 다르면 따로 돌고, 마지막 구독자가 나가면 타이머를 멈춘다', () => {
    fs.writeFileSync(file, '');
    const a = socket();
    const b = socket();
    streamer.subscribe(1, 'one', a.ws);
    streamer.subscribe(1, 'two', b.ws);
    streamer.subscribe(1, 'one', b.ws);
    expect(vi.getTimerCount()).toBe(2);
    streamer.unsubscribe(1, 'one', a.ws);
    expect(vi.getTimerCount()).toBe(2);
    streamer.unsubscribeAll(b.ws);
    expect(vi.getTimerCount()).toBe(0);
    fs.appendFileSync(file, 'after\n');
    nextTick();
    expect(texts([...a.append, ...b.append])).toEqual([]);
  });

  it('닫힌 연결에는 보내지 않고 다른 구독자에게는 그대로 보낸다', () => {
    fs.writeFileSync(file, '');
    const a = socket();
    const b = socket();
    streamer.subscribe(1, 'sh', a.ws);
    streamer.subscribe(1, 'sh', b.ws);
    a.readyState = 3;
    fs.appendFileSync(file, 'x\n');
    nextTick();
    expect(texts(a.append)).toEqual([]);
    expect(texts(b.append)).toEqual(['x']);
  });
});
