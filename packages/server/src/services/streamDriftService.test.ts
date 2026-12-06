import { beforeEach, describe, expect, it, vi } from 'vitest';
import { STREAM_DRIFT_IGNORED_BLOCK_TYPES, STREAM_DRIFT_IGNORED_LINE_TYPES, type StreamDriftEntry } from '@vibisual/shared';
import { logger } from '../logger.js';
import { StreamDriftService } from './streamDriftService.js';
import { parseStreamLine } from './subAgentManager.js';

vi.mock('../logger.js', () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn(), debug: vi.fn() } }));

/** §4 (CLI 사양 추종) (8) — 처리하지 못해 버린 stream-json 종류를 세고, 첫 관측만 로그에 남긴다. 계측 전용이라 화면 판정에 쓰이지 않는다. */

let clock: number;
const now = (): number => clock;

beforeEach(() => {
  clock = 1_000;
  vi.mocked(logger.info).mockClear();
});

describe('StreamDriftService — 종류별로 센다', () => {
  it('같은 종류는 한 항목으로 세고, 처음·마지막 본 시각을 따로 남긴다', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'rate_window');
    clock = 2_000;
    svc.note('line', 'rate_window');
    expect(svc.snapshot()).toEqual<StreamDriftEntry[]>([
      { kind: 'line', name: 'rate_window', count: 2, firstSeenAt: 1_000, lastSeenAt: 2_000 },
    ]);
  });

  it('줄 종류와 블록 종류는 이름이 같아도 따로 센다', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'image');
    svc.note('block', 'image');
    expect(svc.snapshot().map((e) => `${e.kind}:${e.name}`).sort()).toEqual(['block:image', 'line:image']);
  });

  it('많이 본 것이 먼저, 같으면 먼저 본 것이 먼저', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'a');
    clock = 1_100;
    svc.note('line', 'b');
    svc.note('line', 'c');
    svc.note('line', 'c');
    expect(svc.snapshot().map((e) => e.name)).toEqual(['c', 'a', 'b']);
  });

  it('첫 관측만 로그에 남기고, 값이 아니라 키 이름만 적는다(대화 내용이 섞이지 않게)', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'mystery', { type: 'mystery', secret_text: 'do not log me' });
    svc.note('line', 'mystery', { type: 'mystery', secret_text: 'do not log me' });
    expect(logger.info).toHaveBeenCalledTimes(1);
    const msg = String(vi.mocked(logger.info).mock.calls[0]?.[0]);
    expect(msg).toContain('"mystery"');
    expect(msg).toContain('type,secret_text');
    expect(msg).not.toContain('do not log me');
  });

  it('상한에 닿으면 새 종류는 받지 않지만, 이미 본 종류는 계속 센다', () => {
    const svc = new StreamDriftService(now, 2);
    svc.note('line', 'a');
    svc.note('line', 'b');
    svc.note('line', 'c');
    svc.note('line', 'a');
    expect(svc.snapshot().map((e) => [e.name, e.count])).toEqual([['a', 2], ['b', 1]]);
  });

  it('이름은 64자에서 자르고, 빈 이름은 버린다', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'x'.repeat(200));
    svc.note('line', '');
    const [only, ...rest] = svc.snapshot();
    expect(rest).toEqual([]);
    expect(only?.name).toHaveLength(64);
  });

  it('snapshot 은 사본이다 — 받은 쪽이 고쳐도 기록이 바뀌지 않는다', () => {
    const svc = new StreamDriftService(now, 10);
    svc.note('line', 'a');
    const snap = svc.snapshot();
    snap[0]!.count = 99;
    expect(svc.snapshot()[0]?.count).toBe(1);
    svc.reset();
    expect(svc.snapshot()).toEqual([]);
  });
});

describe('parseStreamLine — 처리하지 못한 종류만 알린다', () => {
  const SUB = 'sub-1';
  const PARENT = 'agent-1';
  const collect = (obj: Record<string, unknown>, opts: { partialMessages?: boolean } = {}): string[] => {
    const seen: string[] = [];
    parseStreamLine(obj, SUB, PARENT, { ...opts, onUnknown: (kind, name) => seen.push(`${kind}:${name}`) });
    return seen;
  };

  it('모르는 최상위 줄 종류를 알린다', () => {
    expect(collect({ type: 'brand_new_line', payload: 1 })).toEqual(['line:brand_new_line']);
  });

  it('assistant 의 모르는 블록 종류를 알리고, 아는 블록은 그대로 그린다', () => {
    const seen: string[] = [];
    const events = parseStreamLine(
      { type: 'assistant', message: { content: [{ type: 'text', text: 'hi' }, { type: 'brand_new_block', data: 1 }] } },
      SUB,
      PARENT,
      { onUnknown: (kind, name) => seen.push(`${kind}:${name}`) },
    );
    expect(seen).toEqual(['block:brand_new_block']);
    expect(events.map((e) => e.eventType)).toEqual(['text']);
  });

  it('이미 처리하는 줄 종류는 알리지 않는다 — 그리지 않기로 한 것(result · init · 델타)도 처리한 것이다', () => {
    const handled: Array<Record<string, unknown>> = [
      { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Read', input: {} }] } },
      { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
      { type: 'tool_use', name: 'Read' },
      { type: 'tool_result', tool_result: { content: 'ok' } },
      { type: 'system', subtype: 'init', tools: [] },
      { type: 'system', subtype: 'status', status: 'compacting' },
      { type: 'result', subtype: 'success' },
      { type: 'stream_event', event: { type: 'message_start' } },
      { type: 'content_block_delta', delta: { type: 'text_delta', text: 'x' } },
      { type: 'prompt_suggestion', suggestion: 'next' },
    ];
    for (const obj of handled) expect(collect(obj), String(obj['type'])).toEqual([]);
    expect(collect({ type: 'stream_event', event: { type: 'message_start' } }, { partialMessages: true })).toEqual([]);
  });

  it('빈 text · thinking 블록은 모르는 종류가 아니다', () => {
    expect(collect({ type: 'assistant', message: { content: [{ type: 'text', text: '' }, { type: 'thinking', thinking: '' }] } })).toEqual([]);
  });

  it('무시 목록의 종류는 알리지 않는다(쓰지 않을 줄 · 가린 생각)', () => {
    for (const type of STREAM_DRIFT_IGNORED_LINE_TYPES) expect(collect({ type })).toEqual([]);
    for (const type of STREAM_DRIFT_IGNORED_BLOCK_TYPES) {
      expect(collect({ type: 'assistant', message: { content: [{ type, data: 'x' }] } })).toEqual([]);
    }
  });

  it('onUnknown 을 넘기지 않는 호출부(대화록 감시)는 종전대로 조용히 버린다', () => {
    expect(() => parseStreamLine({ type: 'brand_new_line' }, SUB, PARENT, {})).not.toThrow();
    expect(parseStreamLine({ type: 'brand_new_line' }, SUB, PARENT, {})).toEqual([]);
  });
});
