import { EventEmitter } from 'node:events';
import type { Server as HttpServer } from 'node:http';
import type { Worker, WorkerOptions } from 'node:worker_threads';
import { composePreToolUseGate } from './gate';
import type { HookPolicy } from './ingressCore';
import { LOOPBACK_RESPONSE_HEADERS } from '../loopbackResponse';
import { gateInjectFor, type Injector } from './injector';
import { boundPort, startMainHookListener } from './mainListener';
import {
  type IngressStats,
  type IngressWorkerConfig,
  type MainToWorker,
  type WireHeaders,
  type WorkerToMain,
} from './protocol';

export type HookIngressMode = 'worker' | 'main';

export interface HookIngressOptions {
  injector: Injector;
  preferredPort: number;
  token: string;
  limits: { requestBytes: number; totalBytes: number };
  isTokenValid(incoming: string | string[] | undefined): boolean;
  /** `?nodeWorker` 팩토리. 없으면(시험·번들 밖) 메인 리스너로 바로 간다. */
  createWorker: ((options: WorkerOptions) => Worker) | null;
  /** 서버 코어의 정책 판본·자물쇠 유무(§3.7 빠른 길). */
  policy: { get(): HookPolicy; subscribe(listener: (policy: HookPolicy) => void): () => void };
  report(where: string, error: unknown): void;
  /** 워커가 죽어 메인 리스너로 넘어가며 포트가 바뀌었다 — 신원 저장·훅 설치를 다시 맞춘다. */
  onPortChanged(port: number): void;
  tuning?: Partial<Omit<IngressWorkerConfig, 'token' | 'preferredPort' | 'limits'>>;
}

export interface HookIngressHandle {
  readonly port: number;
  readonly mode: HookIngressMode;
  stats(): IngressStats & { mode: HookIngressMode };
  close(): Promise<void>;
}

/** 워커 쪽 바깥 호출자를 대신하는 "바깥 응답" — 워커가 끊김을 알리면 `close` 를 낸다(`followOuterDisconnect`). */
class DetachedOuter extends EventEmitter {
  writableFinished = false;
}

const DEFAULT_TUNING = {
  maxInFlight: 4,
  promptDeadlineMs: 900,
  stopDeadlineMs: 5_000,
  verdictTtlMs: 15_000,
  trackTimeoutMs: 60_000,
  maxQueued: 10_000,
  maxQueuedBytes: 64 * 1024 * 1024,
};

const EMPTY_STATS: IngressStats = {
  queued: 0, inFlight: 0, sessions: 0, pendingGates: 0, acked: 0, fastPath: 0, gates: 0, dropped: 0, deadlineFallbacks: 0, stuckReleased: 0,
};

const toBuffer = (u8: Uint8Array): Buffer => Buffer.from(u8.buffer, u8.byteOffset, u8.byteLength);

function pickHeaders(headers: Record<string, string | string[] | number | undefined>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const name of LOOPBACK_RESPONSE_HEADERS) {
    const v = headers[name];
    if (v !== undefined) out[name] = Array.isArray(v) ? v.join(', ') : String(v);
  }
  return out;
}

/**
 * §3.7 「훅 입구는 워커 스레드에서」 — 메인 쪽 손. 워커가 받은 요청을 in-process Express 로 다시 보내고 답을 돌려준다.
 * 워커가 못 뜨거나 죽으면 같은 포트로 종전 메인 리스너를 연다(입구는 성능 경로일 뿐 정확성 경로가 아니다).
 */
export async function startHookIngress(opts: HookIngressOptions): Promise<HookIngressHandle> {
  let mode: HookIngressMode = 'main';
  let port = 0;
  let worker: Worker | null = null;
  let mainServer: HttpServer | null = null;
  let lastStats: IngressStats = EMPTY_STATS;
  let closing = false;
  let unsubscribePolicy: (() => void) | null = null;
  const aborts = new Map<number, DetachedOuter>();
  const { injector } = opts;

  const post = (msg: MainToWorker): void => {
    try { worker?.postMessage(msg); } catch (error) { opts.report('hook-ingress', error); }
  };

  const releaseHolds = (): void => {
    for (const outer of aborts.values()) outer.emit('close');
    aborts.clear();
  };

  const runTrack = (msg: { id: number; headers: WireHeaders; body: Uint8Array }): void => {
    injector({ method: 'POST', url: '/api/hook-event', headers: msg.headers, payload: toBuffer(msg.body) }).then(
      (res) => post({ type: 'result', id: msg.id, status: res.statusCode, headers: pickHeaders(res.headers), body: res.rawPayload }),
      (error: unknown) => {
        opts.report('hook', error);
        post({ type: 'result', id: msg.id, status: 500, headers: {}, body: new Uint8Array(0) });
      },
    );
  };

  const runGate = (msg: { id: number; headers: WireHeaders; body: Uint8Array }): void => {
    const outer = new DetachedOuter();
    aborts.set(msg.id, outer);
    // 판정 전에 읽는다 — 그 사이 판본이 바뀌면 워커가 이 답을 재사용하지 않는다(안전한 쪽).
    const epoch = opts.policy.get().epoch;
    const finish = (output: unknown, cacheable: boolean): void => {
      outer.writableFinished = true;
      aborts.delete(msg.id);
      post({ type: 'gate-result', id: msg.id, output, cacheable, epoch });
    };
    let payload: unknown = null;
    try { payload = JSON.parse(toBuffer(msg.body).toString('utf8')); } catch { payload = null; }
    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) { finish({ continue: true }, false); return; }
    composePreToolUseGate(payload as Record<string, unknown>, msg.headers, gateInjectFor(injector, msg.headers, outer)).then(
      (outcome) => finish(outcome.output, outcome.cacheable),
      (error: unknown) => { opts.report('hook-gate', error); finish({ continue: true }, false); },
    );
  };

  const runRequest = (msg: { id: number; method: string; url: string; headers: WireHeaders; body: Uint8Array | null; hold: boolean }): void => {
    const outer = msg.hold ? new DetachedOuter() : undefined;
    if (outer) aborts.set(msg.id, outer);
    injector({ method: msg.method, url: msg.url, headers: msg.headers, payload: msg.body ? toBuffer(msg.body) : undefined, outer })
      .then(
        (res) => post({ type: 'result', id: msg.id, status: res.statusCode, headers: pickHeaders(res.headers), body: res.rawPayload }),
        (error: unknown) => post({
          type: 'result',
          id: msg.id,
          status: 500,
          headers: { 'content-type': 'text/plain; charset=utf-8' },
          body: Buffer.from(`hook dispatch failed: ${error instanceof Error ? error.message : String(error)}`),
        }),
      )
      .finally(() => {
        if (!outer) return;
        outer.writableFinished = true;
        aborts.delete(msg.id);
      });
  };

  const onWorkerMessage = (msg: WorkerToMain): void => {
    try {
      switch (msg.type) {
        case 'track': runTrack(msg); return;
        case 'gate': runGate(msg); return;
        case 'request': runRequest(msg); return;
        case 'abort': aborts.get(msg.id)?.emit('close'); return;
        case 'stats': lastStats = msg.stats; return;
        case 'diagnostic': opts.report(msg.where, new Error(`${msg.where}: ${msg.message}`)); return;
        default: return;
      }
    } catch (error) {
      opts.report('hook-ingress', error);
    }
  };

  const startMain = async (preferred: number): Promise<void> => {
    mainServer = await startMainHookListener({ injector, isTokenValid: opts.isTokenValid, report: opts.report }, preferred);
    mode = 'main';
    port = boundPort(mainServer);
  };

  /** 워커가 도중에 죽었다 — 붙들던 대기를 걷고 같은 포트로 메인 리스너를 연다. */
  const failover = async (reason: string): Promise<void> => {
    if (closing) return;
    opts.report('hook-ingress-worker', new Error(`hook ingress worker stopped (${reason}) — serving on the main thread`));
    unsubscribePolicy?.();
    unsubscribePolicy = null;
    worker = null;
    lastStats = EMPTY_STATS;
    releaseHolds();
    const previous = port;
    try {
      await startMain(previous);
      if (port !== previous) opts.onPortChanged(port);
    } catch (error) {
      opts.report('hook-listener', error);
    }
  };

  const tryWorker = async (): Promise<boolean> => {
    if (!opts.createWorker) return false;
    const config: IngressWorkerConfig = {
      ...DEFAULT_TUNING,
      ...opts.tuning,
      token: opts.token,
      preferredPort: opts.preferredPort,
      limits: opts.limits,
    };
    let w: Worker;
    try {
      w = opts.createWorker({ workerData: config, name: 'vibisual-hook-ingress' });
    } catch (error) {
      opts.report('hook-ingress-worker', error);
      return false;
    }
    const bound = await new Promise<number | null>((resolve) => {
      const cleanup = (): void => {
        w.off('message', onStartMessage);
        w.off('error', onStartError);
        w.off('exit', onStartExit);
      };
      const onStartMessage = (msg: WorkerToMain): void => {
        if (msg.type === 'listening') { cleanup(); resolve(msg.port); return; }
        if (msg.type === 'listen-failed') {
          cleanup();
          opts.report('hook-ingress-worker', new Error(`listen failed: ${msg.code} ${msg.message}`));
          resolve(null);
        }
      };
      const onStartError = (error: Error): void => { cleanup(); opts.report('hook-ingress-worker', error); resolve(null); };
      const onStartExit = (code: number): void => { cleanup(); opts.report('hook-ingress-worker', new Error(`exited during start (${code})`)); resolve(null); };
      w.on('message', onStartMessage);
      w.once('error', onStartError);
      w.once('exit', onStartExit);
    });
    if (bound === null) {
      await w.terminate().catch(() => 0);
      return false;
    }
    worker = w;
    mode = 'worker';
    port = bound;
    w.unref();
    w.on('message', onWorkerMessage);
    w.on('error', (error) => opts.report('hook-ingress-worker', error));
    w.once('exit', (code) => {
      if (worker !== w) return;
      void failover(`exit ${code}`);
    });
    post({ type: 'policy', ...opts.policy.get() });
    unsubscribePolicy = opts.policy.subscribe((policy) => post({ type: 'policy', ...policy }));
    return true;
  };

  if (!(await tryWorker())) await startMain(opts.preferredPort);

  return {
    get port() { return port; },
    get mode() { return mode; },
    stats: () => ({ ...(mode === 'worker' ? lastStats : EMPTY_STATS), mode }),
    close: async () => {
      closing = true;
      unsubscribePolicy?.();
      unsubscribePolicy = null;
      const w = worker;
      worker = null;
      if (w) {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, 1_000);
          const onMessage = (msg: WorkerToMain): void => {
            if (msg.type !== 'closed') return;
            clearTimeout(timer);
            w.off('message', onMessage);
            resolve();
          };
          w.on('message', onMessage);
          w.once('exit', () => { clearTimeout(timer); resolve(); });
          try { w.postMessage({ type: 'close' } satisfies MainToWorker); } catch { clearTimeout(timer); resolve(); }
        });
        await w.terminate().catch(() => 0);
      }
      releaseHolds();
      const server = mainServer;
      mainServer = null;
      if (server) {
        await new Promise<void>((resolve) => {
          // close() 는 열린 연결이 다 끝나야 콜백이 온다 — 훅이 물고 있으면 종료가 밀리므로 소켓을 먼저 끊는다.
          try { server.closeAllConnections?.(); } catch { /* 이미 닫힘/미지원 */ }
          server.close(() => resolve());
        });
      }
    },
  };
}
