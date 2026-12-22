/** §9 (C)(D) — 색인과 워커 스캔은 메인에서 곧바로 읽은 답과 같아야 하고, 읽는 동안 메인을 잡지 않는다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { __resetSessionCachesForTest, readContextInfo, readSessionTokenData, readUserMessagesByPath, PROJECTS_DIR } from './sessionDiscovery.js';
import {
  onTranscriptChange, peekContextInfo, peekSessionTurns, peekTranscriptBytes, peekUserMessages, resetTranscriptWatchForTest, stopTranscriptWatch,
  transcriptWatchSettled,
} from './transcriptWatch.js';

const cwd = path.join(os.tmpdir(), `vibisual-transcript-watch-${process.pid}`);
const dir = path.join(PROJECTS_DIR, cwd.replace(/[/\\:._]/g, '-'));
const elsewhere = `${dir}-worktree`;
let n = 0;
const nextId = (): string => `trwatch0-0000-0000-0000-${String(process.pid).padStart(6, '0')}${String(++n).padStart(6, '0')}`;
const fileOf = (id: string, folder = dir): string => path.join(folder, `${id}.jsonl`);

const answer = (input: number, extra: Record<string, unknown> = {}): string => `${JSON.stringify({
  type: 'assistant', timestamp: '2026-01-02T03:04:05.000Z',
  message: {
    model: 'claude-opus-5', usage: { input_tokens: input, output_tokens: 2, cache_read_input_tokens: 3, cache_creation_input_tokens: 4 },
    content: [{ type: 'tool_use', name: 'Read' }, { type: 'thinking' }, { type: 'text', text: '한글 "usage" 😀' }], ...extra,
  },
})}\n`;
const user = (text: string): string => `${JSON.stringify({ type: 'user', message: { content: [{ type: 'text', text }] } })}\n`;

/** 처음 보는 작은 기록을 그 자리에서 읽는 길(64KB)을 피해 워커 길만 탄다. */
const padding = user('x'.repeat(80 * 1024));

/** 물음 간격(1초)을 건너뛰어 다시 묻는다. */
async function later<T>(peek: () => T): Promise<T> {
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 5_000);
  peek();
  await transcriptWatchSettled();
  const got = peek();
  await transcriptWatchSettled();
  return got;
}

beforeEach(() => {
  fs.mkdirSync(dir, { recursive: true });
  fs.mkdirSync(elsewhere, { recursive: true });
  __resetSessionCachesForTest();
  resetTranscriptWatchForTest();
});
afterEach(async () => {
  await transcriptWatchSettled();
  vi.restoreAllMocks();
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(elsewhere, { recursive: true, force: true });
});

describe('워커 스캔 — 메인에서 곧바로 읽은 답과 같다', () => {
  const variants: Record<string, string> = {
    '여러 턴': padding + answer(10) + user('q') + answer(20) + answer(30),
    '합성 줄은 모델도 문맥도 아니다': padding + answer(10) + answer(0, { model: '<synthetic>' }),
    '깨진 줄과 빈 줄': `${padding}{oops\n\n${answer(7)}null\n[]\n${answer(8)}`,
    '개행 없이 끝난 온전한 마지막 줄': padding + answer(10) + answer(20).trimEnd(),
    '쓰다 만 마지막 줄': padding + answer(10) + answer(20).slice(0, 60),
    '사용량 없는 기록': padding + user('only questions'),
  };
  for (const [name, body] of Object.entries(variants)) {
    it(name, async () => {
      const id = nextId();
      fs.writeFileSync(fileOf(id), body);
      expect(peekContextInfo(cwd, id)).toBeNull(); // 아직 — 메인은 읽지 않았다
      expect(peekSessionTurns(cwd, id)).toBeUndefined();
      await transcriptWatchSettled();
      expect(peekContextInfo(cwd, id)).toEqual(readContextInfo(cwd, id));
      expect(peekSessionTurns(cwd, id)).toEqual(readSessionTokenData(cwd, id)?.turns ?? []);
      expect(peekTranscriptBytes(cwd, id)).toBe(fs.statSync(fileOf(id)).size);
    });
  }

  it('덧붙은 줄은 이어 읽고, 다시 쓰인 기록은 처음부터 읽는다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), padding + answer(10));
    peekContextInfo(cwd, id);
    peekSessionTurns(cwd, id);
    await transcriptWatchSettled();

    fs.appendFileSync(fileOf(id), answer(20) + answer(30).slice(0, 50));
    await later(() => { peekSessionTurns(cwd, id); return peekContextInfo(cwd, id); });
    expect(peekContextInfo(cwd, id)?.contextUsed).toBe(27);
    fs.appendFileSync(fileOf(id), answer(30).slice(50));
    await later(() => { peekSessionTurns(cwd, id); return peekContextInfo(cwd, id); });
    expect(peekContextInfo(cwd, id)).toEqual(readContextInfo(cwd, id));
    expect(peekSessionTurns(cwd, id)).toEqual(readSessionTokenData(cwd, id)!.turns);
    expect(peekSessionTurns(cwd, id)).toHaveLength(3);

    fs.writeFileSync(fileOf(id), answer(99));
    await later(() => { peekSessionTurns(cwd, id); return peekContextInfo(cwd, id); });
    expect(peekSessionTurns(cwd, id)).toHaveLength(1);
    expect(peekContextInfo(cwd, id)).toEqual(readContextInfo(cwd, id));
  });
});

describe('알림 — 달라졌을 때만', () => {
  it('답이 도착하면 한 번 알리고, 그대로면 다시 물어도 조용하다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), padding + answer(10));
    const heard = vi.fn();
    const off = onTranscriptChange(heard);
    try {
      peekContextInfo(cwd, id);
      await transcriptWatchSettled();
      expect(heard).toHaveBeenCalledTimes(1);
      expect(heard).toHaveBeenLastCalledWith({ context: true, turns: false, messages: false });
      await later(() => peekContextInfo(cwd, id));
      expect(heard).toHaveBeenCalledTimes(1);
    } finally { off(); }
  });
});

describe('대화 줄 — 뒤에서 끊어 읽어도 한 번에 읽은 답과 같다', () => {
  const said = (text: string): string => `${JSON.stringify({ type: 'user', timestamp: '2026-01-02T03:04:05.000Z', message: { content: [{ type: 'text', text }] } })}\n`;
  const filler = said('x'.repeat(80 * 1024));
  const variants: Record<string, string> = {
    '여러 조각에 걸친 기록': Array.from({ length: 40 }, (_, i) => said(`질문 ${i} ${'가'.repeat(9_000)}`) + answer(i)).join(''),
    '조각보다 긴 한 줄': said('앞') + answer(1) + said('나'.repeat(400_000)) + answer(2) + said('뒤') + answer(3),
    '쓰다 만 마지막 줄': filler + said('끝') + answer(1) + answer(2).slice(0, 60),
    '개행 없이 끝난 온전한 마지막 줄': filler + said('끝') + answer(1).trimEnd(),
  };
  for (const [name, body] of Object.entries(variants)) {
    it(name, async () => {
      const id = nextId();
      fs.writeFileSync(fileOf(id), body);
      expect(peekUserMessages(cwd, id)).toEqual([]);
      await transcriptWatchSettled();
      const got = peekUserMessages(cwd, id);
      __resetSessionCachesForTest();
      expect(got.length).toBeGreaterThan(0);
      expect(got).toEqual(readUserMessagesByPath(fileOf(id)));
    });
  }

  it('작은 기록은 처음부터 답하고, 덧붙은 줄은 한 번 알린 뒤 보인다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), said('하나') + answer(1));
    expect(peekUserMessages(cwd, id).map((e) => e.message)).toEqual(['하나']);
    const heard = vi.fn();
    const off = onTranscriptChange(heard);
    try {
      fs.appendFileSync(fileOf(id), said('둘') + answer(2));
      expect((await later(() => peekUserMessages(cwd, id))).map((e) => e.message)).toEqual(['둘', '하나']);
      expect(heard).toHaveBeenCalledTimes(1);
      expect(heard).toHaveBeenLastCalledWith({ context: false, turns: false, messages: true });
      await later(() => peekUserMessages(cwd, id));
      expect(heard).toHaveBeenCalledTimes(1);
    } finally { off(); }
  });

  it('읽는 사이에 곧바로 읽는 길이 끼어들어도 두 답이 같다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), variants['여러 조각에 걸친 기록'] ?? '');
    peekUserMessages(cwd, id);
    await new Promise<void>((resolve) => { setImmediate(resolve); });
    const direct = readUserMessagesByPath(fileOf(id));
    await transcriptWatchSettled();
    expect(peekUserMessages(cwd, id)).toEqual(direct);
  });

  it('받은 쪽이 고쳐도 다음 답에 남지 않는다', () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), said('하나') + answer(1));
    for (const e of peekUserMessages(cwd, id)) e.response = 'changed';
    expect(peekUserMessages(cwd, id)[0]?.response).not.toBe('changed');
  });

  it('지워지면 비고, 다시 쓰이면 처음부터 읽는다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), filler + said('옛') + answer(1));
    peekUserMessages(cwd, id);
    await transcriptWatchSettled();
    fs.writeFileSync(fileOf(id), said('새') + answer(1));
    expect((await later(() => peekUserMessages(cwd, id))).map((e) => e.message)).toEqual(['새']);
    fs.rmSync(fileOf(id));
    expect(await later(() => peekUserMessages(cwd, id))).toEqual([]);
  });
});

describe('색인', () => {
  it('없는 세션은 디스크를 뒤지지 않고 없다고 답하고, 나중에 생기면 알린 뒤 잡힌다', async () => {
    const id = nextId();
    expect(peekContextInfo(cwd, id)).toBeNull();
    await transcriptWatchSettled();
    const exists = vi.spyOn(fs, 'existsSync');
    const stat = vi.spyOn(fs, 'statSync');
    for (let i = 0; i < 50; i++) {
      expect(peekContextInfo(cwd, id)).toBeNull();
      expect(peekSessionTurns(cwd, id)).toBeNull();
    }
    expect(exists).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    exists.mockRestore();
    stat.mockRestore();

    const heard = vi.fn();
    const off = onTranscriptChange(heard);
    try {
      fs.writeFileSync(fileOf(id), answer(10));
      await later(() => peekContextInfo(cwd, id));
      expect(heard).toHaveBeenCalled();
      expect(peekContextInfo(cwd, id)?.contextUsed).toBe(17);
    } finally { off(); }
  });

  it('cwd 폴더에 없으면 다른 폴더에서 찾고, 둘 다 있으면 cwd 폴더가 먼저다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id, elsewhere), answer(1));
    expect(peekContextInfo(cwd, id)?.contextUsed).toBe(8);
    await transcriptWatchSettled();
    fs.writeFileSync(fileOf(id), answer(2));
    await later(() => peekContextInfo(cwd, id));
    expect(peekContextInfo(cwd, id)?.contextUsed).toBe(9);
  });

  it('지워진 기록은 없는 것이 된다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), padding + answer(10));
    peekContextInfo(cwd, id);
    await transcriptWatchSettled();
    expect(peekContextInfo(cwd, id)).not.toBeNull();
    fs.rmSync(fileOf(id));
    await later(() => peekContextInfo(cwd, id));
    expect(peekContextInfo(cwd, id)).toBeNull();
    expect(peekSessionTurns(cwd, id)).toBeNull();
  });

  it('워커를 내려도 다음 물음이 다시 띄운다', async () => {
    const id = nextId();
    fs.writeFileSync(fileOf(id), padding + answer(10));
    peekContextInfo(cwd, id);
    stopTranscriptWatch();
    await transcriptWatchSettled();
    await later(() => peekContextInfo(cwd, id));
    expect(peekContextInfo(cwd, id)?.contextUsed).toBe(17);
  });
});
