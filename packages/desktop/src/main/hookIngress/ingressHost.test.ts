import { afterEach, describe, expect, it } from 'vitest';
import { EventEmitter } from 'node:events';
import { createServer, request, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import type { Worker } from 'node:worker_threads';
import type { Response as InjectResponse } from 'light-my-request';
import { startHookIngress, type HookIngressHandle, type HookIngressOptions } from './ingressHost';
import type { HookPolicy } from './ingressCore';
import type { InjectRequest, Injector } from './injector';
import type { MainToWorker, WorkerToMain } from './protocol';

const TOKEN = 'host-test-token';

class FakeWorker extends EventEmitter {
  readonly toWorker: MainToWorker[] = [];
  terminated = false;
  constructor(private readonly replyToClose = true) { super(); }
  postMessage(msg: MainToWorker): void {
    this.toWorker.push(msg);
    if (msg.type === 'close' && this.replyToClose) setImmediate(() => this.emit('message', { type: 'closed' } satisfies WorkerToMain));
  }
  terminate(): Promise<number> { this.terminated = true; return Promise.resolve(1); }
  unref(): void { /* 시험에서는 의미 없음 */ }
  fromWorker(msg: WorkerToMain): void { this.emit('message', msg); }
}

type Answer = { status: number; body: string } | null;
function fakeInjector(answer: (req: InjectRequest) => Answer = () => ({ status: 200, body: '{"ok":true}' })): { injector: Injector; calls: InjectRequest[] } {
  const calls: InjectRequest[] = [];
  const injector: Injector = (req) => {
    calls.push(req);
    const a = answer(req);
    if (!a) return new Promise<InjectResponse>(() => {});
    return Promise.resolve({
      statusCode: a.status,
      headers: { 'content-type': 'application/json; charset=utf-8', 'x-not-forwarded': '1' },
      rawPayload: Buffer.from(a.body),
      payload: a.body,
    } as unknown as InjectResponse);
  };
  return { injector, calls };
}

function policySource(initial: HookPolicy) {
  let current = initial;
  const listeners = new Set<(p: HookPolicy) => void>();
  return {
    get: () => current,
    subscribe: (l: (p: HookPolicy) => void) => { listeners.add(l); return () => { listeners.delete(l); }; },
    set: (p: HookPolicy) => { current = p; for (const l of listeners) l(p); },
    get listeners() { return listeners.size; },
  };
}

const handles: HookIngressHandle[] = [];
const extraServers: Server[] = [];
afterEach(async () => {
  await Promise.all(handles.splice(0).map((h) => h.close()));
  await Promise.all(extraServers.splice(0).map((s) => new Promise<void>((done) => s.close(() => done()))));
});

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
async function waitFor(fn: () => boolean, timeoutMs = 2_000): Promise<void> {
  const startAt = Date.now();
  while (!fn()) {
    if (Date.now() - startAt > timeoutMs) throw new Error('waitFor timed out');
    await sleep(5);
  }
}

async function freePort(): Promise<number> {
  const s = createServer();
  await new Promise<void>((done) => s.listen(0, '127.0.0.1', () => done()));
  const port = (s.address() as AddressInfo).port;
  await new Promise<void>((done) => s.close(() => done()));
  return port;
}

async function occupy(port: number): Promise<void> {
  const s = createServer();
  await new Promise<void>((done) => s.listen(port, '127.0.0.1', () => done()));
  extraServers.push(s);
}

function health(port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method: 'GET', path: '/health', agent: false }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', reject);
    req.end();
  });
}

interface Setup {
  handle: HookIngressHandle;
  worker: FakeWorker | null;
  calls: InjectRequest[];
  reports: Array<{ where: string; message: string }>;
  portChanges: number[];
  policy: ReturnType<typeof policySource>;
}

async function setup(opts: {
  worker?: 'listening' | 'listen-failed' | 'none';
  workerPort?: number;
  answer?: (req: InjectRequest) => Answer;
} = {}): Promise<Setup> {
  const { injector, calls } = fakeInjector(opts.answer);
  const reports: Setup['reports'] = [];
  const portChanges: number[] = [];
  const policy = policySource({ epoch: 3, locksPresent: false });
  let worker: FakeWorker | null = null;
  const mode = opts.worker ?? 'listening';
  const createWorker: HookIngressOptions['createWorker'] = mode === 'none' ? null : () => {
    worker = new FakeWorker();
    const w = worker;
    setImmediate(() => w.fromWorker(mode === 'listening'
      ? { type: 'listening', port: opts.workerPort ?? 45_678 }
      : { type: 'listen-failed', code: 'EACCES', message: 'denied' }));
    return w as unknown as Worker;
  };
  const handle = await startHookIngress({
    injector,
    preferredPort: 0,
    token: TOKEN,
    limits: { requestBytes: 1024 * 1024, totalBytes: 4 * 1024 * 1024 },
    isTokenValid: (t) => t === TOKEN,
    createWorker,
    policy,
    report: (where, error) => reports.push({ where, message: error instanceof Error ? error.message : String(error) }),
    onPortChanged: (port) => portChanges.push(port),
  });
  handles.push(handle);
  return { handle, worker, calls, reports, portChanges, policy };
}

const enc = (v: unknown) => Buffer.from(JSON.stringify(v));

describe('startHookIngress', () => {
  it('serves on the main thread when no worker factory exists', async () => {
    const s = await setup({ worker: 'none' });
    expect(s.handle.mode).toBe('main');
    expect(s.handle.port).toBeGreaterThan(0);
    expect(await health(s.handle.port)).toBe(200);
    expect(s.handle.stats().mode).toBe('main');
  });

  it('falls back to the main thread when the worker cannot listen', async () => {
    const s = await setup({ worker: 'listen-failed' });
    expect(s.handle.mode).toBe('main');
    expect(s.worker!.terminated).toBe(true);
    expect(s.reports.some((r) => r.message.includes('listen failed'))).toBe(true);
    expect(await health(s.handle.port)).toBe(200);
  });

  it('pushes the policy to the worker now and on every change', async () => {
    const s = await setup();
    expect(s.handle.mode).toBe('worker');
    expect(s.worker!.toWorker[0]).toEqual({ type: 'policy', epoch: 3, locksPresent: false });
    s.policy.set({ epoch: 4, locksPresent: true });
    expect(s.worker!.toWorker.at(-1)).toEqual({ type: 'policy', epoch: 4, locksPresent: true });
  });

  it('dispatches tracked events and relays raw bytes with the forwarded headers only', async () => {
    const s = await setup();
    s.worker!.fromWorker({ type: 'track', id: 7, headers: { 'x-vibisual-hook-token': TOKEN }, body: enc({ session_id: 's', hook_event_name: 'PostToolUse' }) });
    await waitFor(() => s.worker!.toWorker.some((m) => m.type === 'result'));
    expect(s.calls[0]).toMatchObject({ method: 'POST', url: '/api/hook-event' });
    const result = s.worker!.toWorker.find((m) => m.type === 'result') as Extract<MainToWorker, { type: 'result' }>;
    expect(result.id).toBe(7);
    expect(result.headers).toEqual({ 'content-type': 'application/json; charset=utf-8' });
    expect(Buffer.from(result.body).toString()).toBe('{"ok":true}');
  });

  it('composes a gate and reports the epoch read before judging', async () => {
    const s = await setup({ answer: (req) => (req.url === '/api/permission-check' ? { status: 200, body: '{"decision":"allow","reason":"not-managed"}' } : null) });
    s.worker!.fromWorker({
      type: 'gate',
      id: 9,
      headers: { 'x-vibisual-hook-token': TOKEN, 'x-vibisual-hook-gate': 'pre-tool-use', 'content-length': '99' },
      body: enc({ session_id: 's', hook_event_name: 'PreToolUse', tool_name: 'Read', tool_input: {} }),
    });
    await waitFor(() => s.worker!.toWorker.some((m) => m.type === 'gate-result'));
    const res = s.worker!.toWorker.find((m) => m.type === 'gate-result') as Extract<MainToWorker, { type: 'gate-result' }>;
    expect(res).toEqual({ type: 'gate-result', id: 9, output: { continue: true }, cacheable: true, epoch: 3 });
    expect(s.calls[0]!.url).toBe('/api/permission-check');
    expect(s.calls[0]!.headers['x-vibisual-hook-gate']).toBeUndefined();
    expect(s.calls[0]!.headers['content-length']).toBeUndefined();
    expect(s.calls[0]!.outer).toBeDefined();
  });

  it('cuts a held request when the worker says its caller left', async () => {
    const s = await setup({ answer: () => null });
    s.worker!.fromWorker({ type: 'request', id: 11, method: 'POST', url: '/api/permission-check', headers: {}, body: Buffer.from('{}'), hold: true });
    await waitFor(() => s.calls.length === 1);
    const outer = s.calls[0]!.outer as unknown as EventEmitter;
    const closed = new Promise<void>((done) => outer.once('close', () => done()));
    s.worker!.fromWorker({ type: 'abort', id: 11 });
    await closed;
  });

  it('keeps the latest worker stats and names the source of worker diagnostics', async () => {
    const s = await setup();
    const stats = { queued: 2, inFlight: 1, sessions: 1, pendingGates: 0, acked: 5, fastPath: 1, gates: 2, dropped: 0, deadlineFallbacks: 0, stuckReleased: 0 };
    s.worker!.fromWorker({ type: 'stats', stats });
    expect(s.handle.stats()).toEqual({ ...stats, mode: 'worker' });
    s.worker!.fromWorker({ type: 'diagnostic', where: 'hook-ingress', message: 'boom' });
    expect(s.reports.at(-1)).toEqual({ where: 'hook-ingress', message: 'hook-ingress: boom' });
  });

  it('takes over on the same port when the worker dies', async () => {
    const port = await freePort();
    const s = await setup({ workerPort: port });
    expect(s.handle.port).toBe(port);
    s.worker!.emit('exit', 1);
    await waitFor(() => s.handle.mode === 'main');
    expect(s.handle.port).toBe(port);
    expect(s.portChanges).toEqual([]);
    expect(s.policy.listeners).toBe(0);
    expect(await health(port)).toBe(200);
  });

  it('announces a new port when the old one is taken by then', async () => {
    const port = await freePort();
    const s = await setup({ workerPort: port });
    await occupy(port);
    s.worker!.emit('exit', 1);
    await waitFor(() => s.handle.mode === 'main');
    expect(s.handle.port).not.toBe(port);
    expect(s.portChanges).toEqual([s.handle.port]);
  });

  it('asks the worker to close and then terminates it', async () => {
    const s = await setup();
    await s.handle.close();
    handles.splice(handles.indexOf(s.handle), 1);
    expect(s.worker!.toWorker.at(-1)).toEqual({ type: 'close' });
    expect(s.worker!.terminated).toBe(true);
    expect(s.policy.listeners).toBe(0);
  });
});
