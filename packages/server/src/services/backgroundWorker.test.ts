import { afterEach, describe, expect, it } from 'vitest';
import { BackgroundWorker, workerSource } from './backgroundWorker.js';

const live: { stop(): void }[] = [];
afterEach(() => { for (const worker of live.splice(0)) worker.stop(); });

function make<Req, Res>(body: string, data?: () => unknown): BackgroundWorker<Req, Res> {
  const worker = new BackgroundWorker<Req, Res>('test-worker', () => workerSource(body), data);
  live.push(worker);
  return worker;
}

describe('BackgroundWorker', () => {
  it('동시에 물어도 답이 물은 쪽에 짝지어 온다', async () => {
    const worker = make<number, number>('function handle(n) { return n * workerData.by; }', () => ({ by: 3 }));
    expect(await Promise.all([1, 2, 3].map((n) => worker.request(n)))).toEqual([3, 6, 9]);
  });

  it('일이 던지면 그 답만 null 이고 다음 일은 계속한다', async () => {
    const worker = make<string, string>('function handle(s) { if (s === "bad") throw new Error("boom"); return s; }');
    expect(await Promise.all([worker.request('bad'), worker.request('good')])).toEqual([null, 'good']);
    expect(worker.usable).toBe(true);
  });

  it('보낼 수 없는 값은 null 로 답하고 워커는 산다', async () => {
    const worker = make<unknown, string>('function handle() { return "ok"; }');
    expect(await worker.request(() => undefined)).toBeNull();
    expect(await worker.request(1)).toBe('ok');
  });

  it('워커가 죽으면 기다리던 요청을 전부 깨우고 다시 띄우지 않는다', async () => {
    const worker = make<string, string>('function handle(s) { if (s === "die") process.exit(3); return s; }');
    expect(await Promise.all([worker.request('die'), worker.request('after')])).toEqual([null, null]);
    expect(worker.usable).toBe(false);
    expect(await worker.request('again')).toBeNull();
  });

  it('소스가 깨져 있어도 던지지 않고 null 로 답한다', async () => {
    const worker = make<string, string>('this is not javascript');
    expect(await worker.request('x')).toBeNull();
    expect(worker.usable).toBe(false);
  });

  it('내리면 기다리던 요청이 null 로 끝나고, 다음 요청이 다시 띄운다', async () => {
    const worker = make<string, string>('function handle(s) { if (s === "spin") { const end = Date.now() + 60000; while (Date.now() < end); } return s; }');
    const spinning = worker.request('spin');
    worker.stop();
    expect(await spinning).toBeNull();
    expect(worker.usable).toBe(true);
    expect(await worker.request('back')).toBe('back');
  });
});
