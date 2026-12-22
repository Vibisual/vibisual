/** §9 (A) — 아는 파일은 메인에서 다시 묻지 않고, 달라진 것은 반드시 알린다. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { FileFacts } from './fileFacts.js';

let root: string;
let now = 1_000_000;
beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-file-facts-'));
  now = 1_000_000;
  vi.spyOn(Date, 'now').mockImplementation(() => now);
});
afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(root, { recursive: true, force: true });
});
const make = (name: string, size: number): string => {
  const p = path.join(root, name);
  fs.writeFileSync(p, 'x'.repeat(size));
  return p;
};

describe('FileFacts', () => {
  it('처음 보는 파일은 바로 답하고, 그 뒤로는 기한이 지나도 메인에서 다시 묻지 않는다', async () => {
    const changed = vi.fn();
    const facts = new FileFacts(changed);
    const file = make('a.txt', 10);
    expect(facts.get(file)?.size).toBe(10);
    fs.writeFileSync(file, 'x'.repeat(25));
    now += 5_000;
    const stat = vi.spyOn(fs, 'statSync');
    expect(facts.get(file)?.size).toBe(10);
    expect(stat).not.toHaveBeenCalled();
    await facts.settled();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(facts.get(file)?.size).toBe(25);
  });

  it('없는 파일도 확인한 시각과 함께 기억한다 — 기한 안에는 묻지 않고, 생기면 알린다', async () => {
    const changed = vi.fn();
    const facts = new FileFacts(changed);
    const file = path.join(root, 'later.txt');
    const stat = vi.spyOn(fs, 'statSync');
    for (let i = 0; i < 20; i++) expect(facts.get(file)).toBeUndefined();
    expect(stat).toHaveBeenCalledTimes(1);
    make('later.txt', 7);
    now += 5_000;
    facts.get(file);
    await facts.settled();
    expect(changed).toHaveBeenCalledTimes(1);
    expect(facts.get(file)?.size).toBe(7);
  });

  it('방금 만진 파일은 기한 안이어도 다시 확인한다', async () => {
    const facts = new FileFacts(() => {});
    const file = make('b.txt', 1);
    facts.get(file);
    fs.writeFileSync(file, 'xyz');
    now += 100;
    facts.get(file, undefined, now);
    await facts.settled();
    expect(facts.get(file)?.size).toBe(3);
  });

  it('한꺼번에 많이 처음 보면 몫만 바로 답하고 나머지는 뒤에서 채운다', async () => {
    const changed = vi.fn();
    const facts = new FileFacts(changed);
    const files = Array.from({ length: 300 }, (_, i) => make(`f${i}`, i + 1));
    const stat = vi.spyOn(fs, 'statSync');
    const first = files.map((f) => facts.get(f));
    expect(stat.mock.calls.length).toBeLessThanOrEqual(64);
    expect(first.some((f) => f === undefined)).toBe(true);
    await facts.settled();
    expect(changed).toHaveBeenCalled();
    expect(files.map((f) => facts.get(f)?.size)).toEqual(files.map((_, i) => i + 1));
  });

  it('폴더는 파일이 아니다 · 그대로면 알리지 않는다', async () => {
    const changed = vi.fn();
    const facts = new FileFacts(changed);
    expect(facts.get(root)).toBeUndefined();
    const file = make('same.txt', 4);
    facts.get(file);
    now += 5_000;
    facts.get(file);
    facts.get(root);
    await facts.settled();
    expect(changed).not.toHaveBeenCalled();
  });
});
