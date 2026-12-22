/** §3.2.4 G축 — 청크 순회가 전량 읽기와 바이트 단위로 같은지(청크 크기 무관, UTF-8 멀티바이트가 경계에 걸려도) 고정한다. */
import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findTailLineOffset, followFileLines, scanFileLines, scanLinesBackward, scanTailLines, scanWholeFileLines } from './jsonlChunkReader.js';

let dir: string;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-chunk-'));
});

afterEach(() => {
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 무시 */ }
});

function write(name: string, content: string): string {
  const fp = path.join(dir, name);
  fs.writeFileSync(fp, content, 'utf8');
  return fp;
}

/** 종전 구현 — 비교 기준. */
function legacyLines(filePath: string): string[] {
  return fs.readFileSync(filePath, 'utf8').split('\n').filter((l) => l !== '');
}

function collect(filePath: string, chunkBytes: number): string[] {
  const out: string[] = [];
  scanWholeFileLines(filePath, (line) => { out.push(line); }, chunkBytes);
  return out;
}

describe('scanWholeFileLines — 전량 읽기와의 등가성', () => {
  it('청크 크기를 바꿔도 줄 목록이 같다', () => {
    const content = Array.from({ length: 200 }, (_, i) => JSON.stringify({ i, pad: 'x'.repeat(i % 37) })).join('\n') + '\n';
    const fp = write('a.jsonl', content);
    const expected = legacyLines(fp);

    for (const chunk of [1, 2, 3, 7, 16, 64, 512, 4096, 1 << 20]) {
      expect(collect(fp, chunk), `chunk=${chunk}`).toEqual(expected);
    }
  });

  it('한글(UTF-8 3바이트)이 청크 경계에 걸려도 깨지지 않는다', () => {
    // 줄마다 길이를 달리해 경계가 문자 중간에 오도록 강제한다.
    const lines = Array.from({ length: 80 }, (_, i) => JSON.stringify({ msg: '가나다라마'.repeat((i % 5) + 1), i }));
    const fp = write('ko.jsonl', lines.join('\n') + '\n');
    const expected = legacyLines(fp);

    for (const chunk of [1, 2, 3, 5, 8, 13, 64]) {
      const got = collect(fp, chunk);
      expect(got, `chunk=${chunk}`).toEqual(expected);
      // 깨졌다면 대체 문자가 섞인다.
      expect(got.join('').includes('�'), `chunk=${chunk} replacement char`).toBe(false);
    }
  });

  it('이모지(4바이트 서로게이트)도 경계에서 온전하다', () => {
    const lines = Array.from({ length: 40 }, (_, i) => JSON.stringify({ e: '🙂🚀🧠'.repeat((i % 3) + 1) }));
    const fp = write('emoji.jsonl', lines.join('\n') + '\n');
    const expected = legacyLines(fp);
    for (const chunk of [1, 3, 7, 11]) {
      expect(collect(fp, chunk), `chunk=${chunk}`).toEqual(expected);
    }
  });

  it('개행으로 끝나지 않는 파일도 마지막 줄을 먹인다', () => {
    const fp = write('tail.jsonl', '{"a":1}\n{"b":2}\n{"c":3}'); // 마지막에 개행 없음
    expect(collect(fp, 4)).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
    expect(collect(fp, 1 << 20)).toEqual(legacyLines(fp));
  });

  it('빈 줄은 먹이지 않는다 — 종전 `if (!line) continue` 와 같은 동작', () => {
    const fp = write('blank.jsonl', '{"a":1}\n\n\n{"b":2}\n');
    expect(collect(fp, 3)).toEqual(['{"a":1}', '{"b":2}']);
  });

  it('빈 파일·없는 파일은 조용히 아무것도 안 한다', () => {
    const empty = write('empty.jsonl', '');
    expect(collect(empty, 64)).toEqual([]);
    expect(collect(path.join(dir, 'nope.jsonl'), 64)).toEqual([]);
  });

  it('한 줄이 청크보다 길어도 온전히 전달된다', () => {
    const long = JSON.stringify({ big: 'y'.repeat(5000) });
    const fp = write('long.jsonl', `{"a":1}\n${long}\n{"b":2}\n`);
    expect(collect(fp, 64)).toEqual(['{"a":1}', long, '{"b":2}']);
  });

  it('소비자가 false 를 돌려주면 거기서 멈춘다', () => {
    const fp = write('stop.jsonl', Array.from({ length: 100 }, (_, i) => `{"i":${i}}`).join('\n') + '\n');
    const seen: string[] = [];
    scanWholeFileLines(fp, (line) => {
      seen.push(line);
      if (seen.length === 3) return false;
    }, 16);
    expect(seen).toEqual(['{"i":0}', '{"i":1}', '{"i":2}']);
  });
});

describe('scanFileLines — 증분(append) 규약', () => {
  it('구간을 나눠 읽어도 전량 1회 읽기와 결과가 같다', () => {
    const content = Array.from({ length: 120 }, (_, i) => `{"i":${i},"p":"${'z'.repeat(i % 23)}"}`).join('\n') + '\n';
    const fp = write('inc.jsonl', content);
    const size = fs.statSync(fp).size;

    const whole: string[] = [];
    scanFileLines(fp, 0, size, (l) => { whole.push(l); }, 1 << 20);

    // 임의 지점에서 끊어 두 번에 나눠 읽는다(append 를 흉내).
    const split = Math.floor(size / 3);
    const part: string[] = [];
    const first = scanFileLines(fp, 0, split, (l) => { part.push(l); }, 32);
    const second = scanFileLines(fp, first.nextOffset, size, (l) => { part.push(l); }, 32);

    expect(part).toEqual(whole);
    expect(second.pendingTail).toBe('');
  });

  it('개행이 하나도 없는 구간은 커밋하지 않고 꼬리로만 들고 간다', () => {
    const fp = write('nonl.jsonl', '{"partial":true'); // 개행 없음
    const size = fs.statSync(fp).size;
    const seen: string[] = [];
    const r = scanFileLines(fp, 0, size, (l) => { seen.push(l); }, 4);
    expect(seen).toEqual([]);
    expect(r.nextOffset).toBe(0);       // 커밋 ❌ — 다음에 뒷부분이 붙으면 그때 온전한 줄로 먹는다
    expect(r.pendingTail).toBe('{"partial":true');
  });

  it('완결된 줄 뒤의 미완결 꼬리는 pendingTail 로만 나온다', () => {
    const fp = write('mixed.jsonl', '{"a":1}\n{"b":2}\n{"half":');
    const size = fs.statSync(fp).size;
    const seen: string[] = [];
    const r = scanFileLines(fp, 0, size, (l) => { seen.push(l); }, 5);
    expect(seen).toEqual(['{"a":1}', '{"b":2}']);
    expect(r.pendingTail).toBe('{"half":');
    expect(r.nextOffset).toBe(size - '{"half":'.length);
  });

  it('빈 구간은 즉시 되돌아온다', () => {
    const fp = write('x.jsonl', '{"a":1}\n');
    const seen: string[] = [];
    const r = scanFileLines(fp, 5, 5, (l) => { seen.push(l); });
    expect(seen).toEqual([]);
    expect(r).toEqual({ nextOffset: 5, pendingTail: '' });
  });
});

/** 꼬리 읽기 = 전량 + `slice(-N)`(어긋나면 대화가 밀리거나 빈다). 맨 끝 개행·개행 없는 끝·N > 줄 수를 고정한다. */
describe('scanTailLines — 꼬리 N줄이 전량 읽기 + slice(-N) 과 같다', () => {
  function tail(filePath: string, n: number, chunkBytes: number): string[] {
    const out: string[] = [];
    scanTailLines(filePath, n, (line) => { out.push(line); }, chunkBytes);
    return out;
  }

  it('N 을 바꿔도, 청크를 바꿔도 slice(-N) 과 같다', () => {
    const content = Array.from({ length: 300 }, (_, i) => JSON.stringify({ i, pad: 'x'.repeat(i % 41) })).join('\n') + '\n';
    const fp = write('tail-a.jsonl', content);
    const all = legacyLines(fp);

    for (const n of [1, 2, 7, 50, 299, 300]) {
      for (const chunk of [1, 3, 16, 512, 1 << 20]) {
        expect(tail(fp, n, chunk), `n=${n} chunk=${chunk}`).toEqual(all.slice(-n));
      }
    }
  });

  it('N 이 줄 수보다 크면 전량과 같다', () => {
    const fp = write('tail-small.jsonl', '{"a":1}\n{"b":2}\n{"c":3}\n');
    const all = legacyLines(fp);
    expect(findTailLineOffset(fp, 10)).toBe(0); // 처음부터 읽으라는 뜻
    for (const chunk of [1, 4, 1 << 20]) expect(tail(fp, 10, chunk)).toEqual(all);
  });

  it('개행으로 끝나지 않는 파일도 마지막 줄이 꼬리에 든다', () => {
    const fp = write('tail-nonl.jsonl', '{"a":1}\n{"b":2}\n{"c":3}'); // 마지막 개행 없음
    expect(tail(fp, 2, 4)).toEqual(['{"b":2}', '{"c":3}']);
    expect(tail(fp, 1, 3)).toEqual(['{"c":3}']);
  });

  it('한글·이모지가 청크 경계에 걸려도 꼬리가 깨지지 않는다', () => {
    const lines = Array.from({ length: 60 }, (_, i) => JSON.stringify({ msg: '가나다🚀'.repeat((i % 4) + 1), i }));
    const fp = write('tail-ko.jsonl', lines.join('\n') + '\n');
    const all = legacyLines(fp);
    for (const chunk of [1, 2, 5, 13, 64]) {
      const got = tail(fp, 9, chunk);
      expect(got, `chunk=${chunk}`).toEqual(all.slice(-9));
      expect(got.join('').includes('�'), `chunk=${chunk} replacement char`).toBe(false);
    }
  });

  it('한 줄이 청크보다 길어도 온전히 나온다', () => {
    const long = JSON.stringify({ big: 'y'.repeat(5000) });
    const fp = write('tail-long.jsonl', `{"a":1}\n${long}\n{"b":2}\n`);
    expect(tail(fp, 2, 64)).toEqual([long, '{"b":2}']);
  });

  it('빈 파일·없는 파일·N<=0 은 조용히 빈 결과', () => {
    const empty = write('tail-empty.jsonl', '');
    expect(tail(empty, 5, 64)).toEqual([]);
    expect(tail(path.join(dir, 'nope.jsonl'), 5, 64)).toEqual([]);
    const fp = write('tail-zero.jsonl', '{"a":1}\n{"b":2}\n');
    expect(findTailLineOffset(fp, 0)).toBe(0);
  });

  it('꼬리 오프셋은 항상 개행 바로 뒤라 첫 줄이 반쪽으로 잘리지 않는다', () => {
    const content = Array.from({ length: 40 }, (_, i) => `{"i":${i}}`).join('\n') + '\n';
    const fp = write('tail-off.jsonl', content);
    const raw = fs.readFileSync(fp, 'utf8');
    for (const n of [1, 5, 39]) {
      const off = findTailLineOffset(fp, n);
      expect(off > 0, `n=${n}`).toBe(true);
      expect(raw[off - 1], `n=${n}`).toBe('\n');
      expect(raw.slice(off).split('\n').filter((l) => l !== '').length, `n=${n}`).toBe(n);
    }
  });
});

/**
 * §5.5 #17-12 — 과거 구간 조회는 **뒤에서 앞으로** 읽는다. 지켜야 하는 것 하나: 전량 읽기를 뒤집은
 * 것과 같아야 한다. 어긋나면 거슬러 올라간 대화가 한 줄씩 밀리거나 글자가 깨진다.
 */
describe('scanLinesBackward — 전량 읽기를 뒤집은 것과 같다', () => {
  function backward(filePath: string, chunkBytes: number, stopAfter = Number.POSITIVE_INFINITY): { lines: string[]; stopped: boolean } {
    const lines: string[] = [];
    const stopped = scanLinesBackward(filePath, (line) => {
      lines.push(line);
      if (lines.length >= stopAfter) return false;
      return undefined;
    }, chunkBytes);
    return { lines, stopped };
  }

  it('청크 크기를 바꿔도 뒤집은 전량과 같다', () => {
    const content = Array.from({ length: 200 }, (_, i) => JSON.stringify({ i, pad: 'z'.repeat(i % 37) })).join('\n') + '\n';
    const fp = write('back-a.jsonl', content);
    const expected = legacyLines(fp).reverse();
    for (const chunk of [1, 2, 7, 64, 1 << 20]) {
      const got = backward(fp, chunk);
      expect(got.lines, `chunk=${chunk}`).toEqual(expected);
      expect(got.stopped).toBe(false);
    }
  });

  it('한글·이모지가 청크 경계에 걸려도 깨지지 않는다', () => {
    const lines = Array.from({ length: 50 }, (_, i) => JSON.stringify({ msg: '가나다🚀'.repeat((i % 5) + 1), i }));
    const fp = write('back-ko.jsonl', lines.join('\n') + '\n');
    const expected = legacyLines(fp).reverse();
    for (const chunk of [1, 2, 3, 5, 13]) {
      const got = backward(fp, chunk).lines;
      expect(got, `chunk=${chunk}`).toEqual(expected);
      expect(got.join('').includes('�'), `chunk=${chunk} replacement char`).toBe(false);
    }
  });

  it('개행으로 끝나지 않는 파일·빈 줄·청크보다 긴 줄도 온전하다', () => {
    const long = JSON.stringify({ big: 'w'.repeat(3000) });
    const fp = write('back-edge.jsonl', `{"a":1}\n\n${long}\n{"b":2}`);
    for (const chunk of [1, 16, 1 << 20]) {
      expect(backward(fp, chunk).lines, `chunk=${chunk}`).toEqual(['{"b":2}', long, '{"a":1}']);
    }
  });

  it('소비자가 false 를 돌려주면 거기서 멈추고 true 를 돌려준다', () => {
    const fp = write('back-stop.jsonl', '{"a":1}\n{"b":2}\n{"c":3}\n');
    const got = backward(fp, 4, 2);
    expect(got.lines).toEqual(['{"c":3}', '{"b":2}']);
    expect(got.stopped).toBe(true);
  });

  it('빈 파일·없는 파일은 조용히 아무것도 안 한다', () => {
    expect(backward(write('back-empty.jsonl', ''), 8).lines).toEqual([]);
    expect(backward(path.join(dir, 'nope.jsonl'), 8).lines).toEqual([]);
  });
});

describe('followFileLines — 비동기로 조각마다 쉬어도 같은 줄', () => {
  const content = `${Array.from({ length: 60 }, (_, i) => JSON.stringify({ msg: '가나다😀'.repeat((i * 7) % 23), i })).join('\n')}\n\n{"tail":"끝`;

  it('조각 크기와 무관하게 줄·다음 오프셋·남은 꼬리가 동기 판과 같다(한 줄이 조각보다 길어도)', async () => {
    const fp = write('follow.jsonl', content);
    const size = fs.statSync(fp).size;
    const expected: string[] = [];
    const { nextOffset, pendingTail } = scanFileLines(fp, 0, size, (line) => { expected.push(line); });
    for (const slice of [1, 3, 16, 64, 1_000, 1 << 20]) {
      const got: string[] = [];
      const at = { offset: 0 };
      const tail = await followFileLines(fp, size, at, (line) => { got.push(line); }, slice);
      expect(got, `slice=${String(slice)}`).toEqual(expected);
      expect([at.offset, tail], `slice=${String(slice)}`).toEqual([nextOffset, pendingTail]);
    }
  });

  it('기다리는 사이 자리가 앞으로 갔으면 읽은 조각을 버리고 그 자리부터 잇는다', async () => {
    const fp = write('moved.jsonl', 'a\nb\nc\nd\n');
    const got: string[] = [];
    const at = { offset: 0 };
    const pending = followFileLines(fp, 8, at, (line) => { got.push(line); }, 2);
    at.offset = 4; // 다른 쪽이 a·b 를 이미 먹었다
    expect(await pending).toBe('');
    expect(got).toEqual(['c', 'd']);

    const passed = { offset: 0 };
    const behind = followFileLines(fp, 8, passed, (line) => { got.push(line); }, 2);
    passed.offset = 8;
    expect(await behind).toBeNull();
    expect(got).toEqual(['c', 'd']);
  });

  it('읽는 도중 줄어든 파일은 있는 데까지만 먹고, 없는 파일은 거절한다', async () => {
    const fp = write('short.jsonl', 'a\nb');
    const got: string[] = [];
    const at = { offset: 0 };
    expect(await followFileLines(fp, 100, at, (line) => { got.push(line); })).toBe('b');
    expect([got, at.offset]).toEqual([['a'], 2]);
    await expect(followFileLines(path.join(dir, 'none.jsonl'), 5, { offset: 0 }, () => { /* 안 온다 */ })).rejects.toThrow();
  });
});
