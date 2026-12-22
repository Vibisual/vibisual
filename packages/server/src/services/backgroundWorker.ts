/**
 * §9 「스냅샷 경로는 디스크를 기다리지 않는다」 — 묻고 답을 받는 워커 하나의 수명(지연 기동·고장·내림)만 맡는다. 일은 소스 문자열이 한다.
 * 소스를 문자열로 띄우는 까닭: electron-vite 번들·asar 에서 별도 청크 경로를 풀 필요가 없다.
 * 워커는 성능 경로일 뿐이다 — 못 쓰면 `null` 을 돌려주고 호출자가 메인에서 대신한다.
 */
import { Worker } from 'node:worker_threads';
import { logger } from '../logger.js';

interface WorkerReply<Res> { id: number; result?: Res; error?: string }

/** 워커 소스의 공통 머리·꼬리. `handle(job)` 만 있으면 된다. `__name` 은 이름을 보존하는 번들러가 함수 본문에 끼워 넣는 호출을 받아 준다. */
export function workerSource(body: string): string {
  return `
const { parentPort, workerData } = require('node:worker_threads');
const fs = require('node:fs');
const __name = (fn) => fn;
${body}
parentPort.on('message', ({ id, job }) => {
  try {
    parentPort.postMessage({ id, result: handle(job) });
  } catch (err) {
    parentPort.postMessage({ id, error: String((err && err.message) || err) });
  }
});
`;
}

export class BackgroundWorker<Req, Res> {
  private worker: Worker | null = null;
  /** 한 번 죽은 워커는 이 프로세스에서 다시 띄우지 않는다 — 원인이 남아 있으면 같은 실패를 되풀이한다. */
  private failed = false;
  private nextId = 1;
  private readonly waiters = new Map<number, (result: Res | null) => void>();

  constructor(
    private readonly name: string,
    private readonly source: () => string,
    private readonly data: () => unknown = () => null,
  ) {}

  /** 쓸 수 없다고 이미 밝혀졌는가. 아직 안 띄웠으면 `true`. */
  get usable(): boolean {
    return !this.failed;
  }

  /** 답 또는 `null`(워커 고장·내림·작업 실패). 던지지 않는다. */
  request(job: Req): Promise<Res | null> {
    const w = this.ensure();
    if (!w) return Promise.resolve(null);
    const id = this.nextId++;
    return new Promise((resolve) => {
      this.waiters.set(id, resolve);
      try {
        w.postMessage({ id, job });
      } catch (err) {
        this.waiters.delete(id);
        logger.warn(`${this.name}: post failed (${err instanceof Error ? err.message : String(err)})`);
        resolve(null);
      }
    });
  }

  /** 내린다(고장이 아니라 다음 요청이 다시 띄운다). */
  stop(): void {
    const w = this.worker;
    if (!w) return;
    this.worker = null;
    this.failWaiters();
    void w.terminate().catch(() => { /* 이미 내려감 */ });
  }

  private ensure(): Worker | null {
    if (this.worker) return this.worker;
    if (this.failed) return null;
    try {
      const w = new Worker(this.source(), { eval: true, workerData: this.data() });
      w.unref(); // 이 스레드 때문에 종료가 미뤄지지 않게.
      w.on('message', (msg: WorkerReply<Res>) => {
        if (this.worker !== w) return;
        const done = this.waiters.get(msg.id);
        if (!done) return;
        this.waiters.delete(msg.id);
        if (msg.error !== undefined) logger.warn(`${this.name}: ${msg.error}`);
        done(msg.result ?? null);
      });
      w.on('error', (err: Error) => {
        this.retire(w, `worker error (${err.message})`);
        void w.terminate().catch(() => { /* 이미 내려감 */ });
      });
      w.on('exit', (code: number) => this.retire(w, `worker exited (code=${code})`));
      this.worker = w;
      return w;
    } catch (err) {
      this.failed = true;
      logger.warn(`${this.name}: failed to start (${err instanceof Error ? err.message : String(err)})`);
      return null;
    }
  }

  private retire(w: Worker, reason: string): void {
    if (this.worker !== w) return;
    this.worker = null;
    this.failed = true;
    logger.warn(`${this.name}: ${reason} — falling back to the main thread for this process`);
    this.failWaiters();
  }

  private failWaiters(): void {
    const pending = [...this.waiters.values()];
    this.waiters.clear();
    for (const done of pending) done(null);
  }
}
