import { afterEach, describe, expect, it } from 'vitest';
import { request, type IncomingHttpHeaders } from 'node:http';
import { createIngressServer, type IngressChannel } from './ingressServer';
import { INGRESS_NOT_FOUND_TEXT } from './ingressRoutes';
import type { IngressWorkerConfig, MainToWorker, WorkerToMain } from './protocol';

const TOKEN = 'ingress-test-token';
const AUTH = { 'x-vibisual-hook-token': TOKEN };
const GATE = { ...AUTH, 'x-vibisual-hook-gate': 'pre-tool-use' };

const BASE: IngressWorkerConfig = {
  token: TOKEN,
  preferredPort: 0,
  limits: { requestBytes: 1024 * 1024, totalBytes: 8 * 1024 * 1024 },
  maxInFlight: 4,
  promptDeadlineMs: 2_000,
  stopDeadlineMs: 2_000,
  verdictTtlMs: 15_000,
  trackTimeoutMs: 60_000,
  maxQueued: 100,
  maxQueuedBytes: 8 * 1024 * 1024,
};

type Msg<K extends WorkerToMain['type']> = Extract<WorkerToMain, { type: K }>;

interface Harness {
  port: number;
  ingress: ReturnType<typeof createIngressServer>;
  posted: WorkerToMain[];
  of<K extends WorkerToMain['type']>(type: K): Msg<K>[];
  send(msg: MainToWorker): void;
}

const open: Harness[] = [];

async function start(overrides: Partial<IngressWorkerConfig> = {}): Promise<Harness> {
  const posted: WorkerToMain[] = [];
  let handler: ((msg: MainToWorker) => void) | null = null;
  const channel: IngressChannel = {
    post: (msg) => { posted.push(msg); },
    onMessage: (h) => { handler = h; },
  };
  const ingress = createIngressServer({ ...BASE, ...overrides }, channel);
  const port = await ingress.listen(0);
  const h: Harness = {
    port,
    ingress,
    posted,
    of: <K extends WorkerToMain['type']>(type: K) => posted.filter((m): m is Msg<K> => m.type === type),
    send: (msg) => handler!(msg),
  };
  open.push(h);
  return h;
}

afterEach(async () => {
  await Promise.all(open.splice(0).map((h) => h.ingress.close()));
});

interface Reply { status: number; headers: IncomingHttpHeaders; body: string; raw: Buffer }

function call(port: number, opts: { method?: string; path: string; headers?: Record<string, string>; body?: string; signal?: AbortSignal }): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({
      host: '127.0.0.1',
      port,
      method: opts.method ?? 'POST',
      path: opts.path,
      headers: { 'content-type': 'application/json', ...opts.headers },
      agent: false,
      signal: opts.signal,
    }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => {
        const raw = Buffer.concat(chunks);
        resolve({ status: res.statusCode ?? 0, headers: res.headers, body: raw.toString('utf8'), raw });
      });
      res.on('error', reject);
    });
    req.on('error', reject);
    req.end(opts.body ?? '');
  });
}

const ev = (session: string, event: string, extra: Record<string, unknown> = {}) =>
  ({ session_id: session, hook_event_name: event, ...extra });
const pre = (session: string, extra: Record<string, unknown> = {}) => ev(session, 'PreToolUse', { tool_name: 'Bash', tool_input: { command: 'ls' }, ...extra });

function hook(port: number, payload: unknown, headers: Record<string, string> = AUTH, signal?: AbortSignal): Promise<Reply> {
  return call(port, { path: '/api/hook-event', headers, body: JSON.stringify(payload), signal });
}

const bodyOf = (m: { body: Uint8Array | null }): Record<string, unknown> => JSON.parse(Buffer.from(m.body ?? new Uint8Array()).toString('utf8'));
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitFor<T>(fn: () => T | undefined | null | false, timeoutMs = 2_000): Promise<T> {
  const startAt = Date.now();
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() - startAt > timeoutMs) throw new Error('waitFor timed out');
    await sleep(5);
  }
}

const ok = (id: number, body = ''): MainToWorker => ({ type: 'result', id, status: 200, headers: { 'content-type': 'application/json; charset=utf-8' }, body: Buffer.from(body) });
const nonStats = (h: Harness) => h.posted.filter((m) => m.type !== 'stats');

describe('hook ingress — tracking events', () => {
  it('acks at once and hands events to main one per session, in order', async () => {
    const h = await start();
    const r1 = await hook(h.port, ev('s1', 'PostToolUse', { n: 1 }));
    expect(r1.status).toBe(200);
    expect(JSON.parse(r1.body)).toEqual({ continue: true });
    await hook(h.port, ev('s1', 'PostToolUse', { n: 2 }));
    await hook(h.port, ev('s2', 'Notification'));
    // s1 의 둘째는 첫째의 답을 기다린다. s2 는 s1 에 막히지 않는다.
    await waitFor(() => h.of('track').length === 2);
    const [first, second] = h.of('track');
    expect([bodyOf(first!).session_id, bodyOf(second!).session_id]).toEqual(['s1', 's2']);
    h.send(ok(first!.id));
    await waitFor(() => h.of('track').length === 3);
    expect(bodyOf(h.of('track')[2]!).n).toBe(2);
    expect(h.ingress.stats().acked).toBe(3);
  });

  it('relays the main answer to UserPromptSubmit', async () => {
    const h = await start();
    const p = hook(h.port, ev('s1', 'UserPromptSubmit', { prompt: 'hi' }));
    const t = await waitFor(() => h.of('track')[0]);
    const answer = JSON.stringify({ hookSpecificOutput: { hookEventName: 'UserPromptSubmit', additionalContext: 'ctx' } });
    h.send(ok(t.id, answer));
    const r = await p;
    expect(r.body).toBe(answer);
    expect(r.headers['content-type']).toContain('application/json');
  });

  it('answers continue past the prompt deadline and still delivers the event', async () => {
    const h = await start({ promptDeadlineMs: 50 });
    const r = await hook(h.port, ev('s1', 'UserPromptSubmit'));
    expect(JSON.parse(r.body)).toEqual({ continue: true });
    expect(h.ingress.stats().deadlineFallbacks).toBe(1);
    const t = h.of('track')[0]!;
    h.send(ok(t.id, '{"late":true}'));
    await hook(h.port, ev('s1', 'PostToolUse'));
    await waitFor(() => h.of('track').length === 2);
  });

  it('relays a Stop block from main', async () => {
    const h = await start();
    const p = hook(h.port, ev('s1', 'Stop'));
    const t = await waitFor(() => h.of('track')[0]);
    h.send(ok(t.id, '{"decision":"block","reason":"read the spec first"}'));
    expect(JSON.parse((await p).body)).toEqual({ decision: 'block', reason: 'read the spec first' });
  });

  it('drops events past the queue cap but never holds the CLI', async () => {
    const h = await start({ maxQueued: 1 });
    await hook(h.port, ev('s1', 'PostToolUse'));
    await hook(h.port, ev('s1', 'PostToolUse'));
    const r = await hook(h.port, ev('s1', 'PostToolUse'));
    expect(r.status).toBe(200);
    expect(h.ingress.stats().dropped).toBe(1);
    const prompt = await hook(h.port, ev('s1', 'UserPromptSubmit'));
    expect(JSON.parse(prompt.body)).toEqual({ continue: true });
    expect(h.ingress.stats().dropped).toBe(2);
  });

  it('releases a session whose event main never answers', async () => {
    const h = await start({ trackTimeoutMs: 50 });
    await hook(h.port, ev('s1', 'PostToolUse', { n: 1 }));
    await hook(h.port, ev('s1', 'PostToolUse', { n: 2 }));
    await waitFor(() => h.of('track').length === 2, 1_000);
    expect(h.ingress.stats().stuckReleased).toBe(1);
  });

  it('answers usage probes without queueing anything', async () => {
    const h = await start();
    const g = await hook(h.port, pre('s1'), { ...GATE, 'x-vibisual-usage-probe': '1' });
    expect(g.headers['x-vibisual-hook-gate']).toBe('handled');
    const t = await hook(h.port, ev('s1', 'PostToolUse'), { ...AUTH, 'x-vibisual-usage-probe': '1' });
    expect(JSON.parse(t.body)).toEqual({ continue: true });
    expect(nonStats(h)).toHaveLength(0);
  });
});

describe('hook ingress — PreToolUse gate', () => {
  it('asks main once and queues tracking before answering', async () => {
    const h = await start();
    const p = hook(h.port, pre('s1'), GATE);
    const g = await waitFor(() => h.of('gate')[0]);
    expect(g.headers['x-vibisual-hook-gate']).toBe('pre-tool-use');
    const output = { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'no' } };
    h.send({ type: 'gate-result', id: g.id, output, cacheable: false, epoch: 1 });
    const r = await p;
    expect(r.headers['x-vibisual-hook-gate']).toBe('handled');
    expect(JSON.parse(r.body)).toEqual(output);
    // 답을 받은 시점에 추적이 이미 줄에 있다 — 같은 세션의 PostToolUse 보다 늘 앞선다.
    const tracks = h.of('track');
    expect(tracks).toHaveLength(1);
    expect(tracks[0]!.headers['x-vibisual-hook-gate']).toBeUndefined();
    expect(bodyOf(tracks[0]!).tool_name).toBe('Bash');
  });

  it('reuses a pass-through verdict for an outside session until the policy moves', async () => {
    const h = await start();
    h.send({ type: 'policy', epoch: 5, locksPresent: false });
    const p1 = hook(h.port, pre('s1'), GATE);
    const g1 = await waitFor(() => h.of('gate')[0]);
    h.send({ type: 'gate-result', id: g1.id, output: { continue: true }, cacheable: true, epoch: 5 });
    await p1;
    h.send(ok(h.of('track')[0]!.id));

    const r2 = await hook(h.port, pre('s1'), GATE);
    expect(r2.headers['x-vibisual-hook-gate']).toBe('handled');
    expect(JSON.parse(r2.body)).toEqual({ continue: true });
    expect(h.of('gate')).toHaveLength(1);
    await waitFor(() => h.of('track').length === 2);
    expect(h.ingress.stats().fastPath).toBe(1);
    // 게이트는 같은 세션의 앞 이벤트가 메인에서 끝난 뒤 나간다 — 빠른 길이 세운 추적을 끝내 둔다.
    h.send(ok(h.of('track')[1]!.id));

    const other = hook(h.port, pre('s2'), GATE);
    const g2 = await waitFor(() => h.of('gate')[1]);
    h.send({ type: 'gate-result', id: g2.id, output: { continue: true }, cacheable: false, epoch: 5 });
    await other;

    h.send({ type: 'policy', epoch: 6, locksPresent: false });
    const p3 = hook(h.port, pre('s1'), GATE);
    const g3 = await waitFor(() => h.of('gate')[2]);
    h.send({ type: 'gate-result', id: g3.id, output: { continue: true }, cacheable: false, epoch: 6 });
    await p3;
  });

  it('never reuses while a lock exists, for sessions we spawned, or from an older epoch', async () => {
    const h = await start();
    let gates = 0;
    const roundTrip = async (headers: Record<string, string>, epoch: number): Promise<void> => {
      const p = hook(h.port, pre('s1'), headers);
      const g = await waitFor(() => h.of('gate')[gates]);
      gates += 1;
      h.send({ type: 'gate-result', id: g.id, output: { continue: true }, cacheable: true, epoch });
      await p;
      const t = await waitFor(() => h.of('track')[gates - 1]);
      h.send(ok(t.id));
    };
    h.send({ type: 'policy', epoch: 7, locksPresent: true });
    await roundTrip(GATE, 7);
    await roundTrip(GATE, 7);
    expect(h.of('gate')).toHaveLength(2);

    h.send({ type: 'policy', epoch: 8, locksPresent: false });
    const spawned = { ...GATE, 'x-vibisual-parent-agent-id': 'agent-1' };
    await roundTrip(spawned, 8);
    await roundTrip(spawned, 8);
    expect(h.of('gate')).toHaveLength(4);

    await roundTrip(GATE, 7);
    await roundTrip(GATE, 8);
    expect(h.of('gate')).toHaveLength(6);
    expect(h.ingress.stats().fastPath).toBe(0);
  });

  it('withdraws a gate main is holding when the CLI disconnects', async () => {
    const h = await start();
    const ac = new AbortController();
    const p = hook(h.port, pre('s1'), GATE, ac.signal).catch(() => null);
    const g = await waitFor(() => h.of('gate')[0]);
    ac.abort();
    await p;
    const abort = await waitFor(() => h.of('abort')[0]);
    expect(abort.id).toBe(g.id);
    // 끊긴 호출의 늦은 판정은 추적하지 않는다(종전 handler.mjs 가 Esc 로 죽던 것과 같다).
    h.send({ type: 'gate-result', id: g.id, output: { continue: true }, cacheable: false, epoch: 1 });
    await sleep(20);
    expect(h.of('track')).toHaveLength(0);
  });

  it('drops a queued gate the CLI abandoned before main saw it', async () => {
    const h = await start();
    await hook(h.port, ev('s1', 'PostToolUse'));
    const t = await waitFor(() => h.of('track')[0]);
    const ac = new AbortController();
    const p = hook(h.port, pre('s1'), GATE, ac.signal).catch(() => null);
    await waitFor(() => h.ingress.stats().pendingGates === 1);
    expect(h.of('gate')).toHaveLength(0);
    ac.abort();
    await p;
    await waitFor(() => h.ingress.stats().pendingGates === 0);
    h.send(ok(t.id));
    await sleep(20);
    expect(h.of('gate')).toHaveLength(0);
    expect(h.of('abort')).toHaveLength(0);
    expect(h.ingress.stats().queued).toBe(0);
  });

  it('answers waiting gates with continue when closing', async () => {
    const h = await start();
    const p = hook(h.port, pre('s1'), GATE);
    await waitFor(() => h.of('gate')[0]);
    await h.ingress.close();
    const r = await p;
    expect(r.headers['x-vibisual-hook-gate']).toBe('handled');
    expect(JSON.parse(r.body)).toEqual({ continue: true });
  });
});

describe('hook ingress — other routes', () => {
  it('forwards whitelisted routes and relays the main answer', async () => {
    const h = await start();
    const p = call(h.port, { path: '/api/agent-report', headers: AUTH, body: '{"x":1}' });
    const req = await waitFor(() => h.of('request')[0]);
    expect(req).toMatchObject({ method: 'POST', url: '/api/agent-report', hold: false });
    h.send({ type: 'result', id: req.id, status: 201, headers: { 'content-type': 'application/json' }, body: Buffer.from('{"ok":true}') });
    const r = await p;
    expect(r.status).toBe(201);
    expect(r.body).toBe('{"ok":true}');
  });

  it('relays binary bytes and freshness headers unchanged', async () => {
    const h = await start();
    const picture = Buffer.from([255, 216, 255, 224, 0, 16, 128, 192, 193, 255, 217]);
    const p = call(h.port, { method: 'GET', path: '/api/app/vibi3d/sessions/x/frame', headers: AUTH });
    const req = await waitFor(() => h.of('request')[0]);
    h.send({ type: 'result', id: req.id, status: 200, headers: { 'content-type': 'image/jpeg', 'cache-control': 'no-store', 'x-vibi3d-revision': '4' }, body: picture });
    const r = await p;
    expect(r.raw).toEqual(picture);
    expect(r.headers['content-type']).toBe('image/jpeg');
    expect(r.headers['cache-control']).toBe('no-store');
    expect(r.headers['x-vibi3d-revision']).toBe('4');
  });

  it('withdraws a held request when the caller disconnects', async () => {
    const h = await start();
    const ac = new AbortController();
    const p = call(h.port, { path: '/api/permission-check', headers: AUTH, body: '{}', signal: ac.signal }).catch(() => null);
    const req = await waitFor(() => h.of('request')[0]);
    expect(req.hold).toBe(true);
    ac.abort();
    await p;
    expect((await waitFor(() => h.of('abort')[0])).id).toBe(req.id);
  });

  it('lets main answer a hook body it cannot read', async () => {
    const h = await start();
    const p = call(h.port, { path: '/api/hook-event', headers: AUTH, body: 'not json' });
    const req = await waitFor(() => h.of('request')[0]);
    expect(req.url).toBe('/api/hook-event');
    h.send({ type: 'result', id: req.id, status: 400, headers: {}, body: Buffer.from('bad') });
    expect((await p).status).toBe(400);
  });

  it('rejects unknown routes and bad tokens without touching main', async () => {
    const h = await start();
    const r404 = await call(h.port, { method: 'GET', path: '/api/secret' });
    expect(r404.status).toBe(404);
    expect(r404.body).toBe(INGRESS_NOT_FOUND_TEXT);
    expect((await hook(h.port, ev('s1', 'Stop'), {})).status).toBe(401);
    expect((await hook(h.port, ev('s1', 'Stop'), { 'x-vibisual-hook-token': 'nope' })).status).toBe(401);
    expect(nonStats(h)).toHaveLength(0);

    const health = call(h.port, { method: 'GET', path: '/health' });
    const req = await waitFor(() => h.of('request')[0]);
    expect(req.url).toBe('/health');
    h.send(ok(req.id, '{"status":"ok"}'));
    expect((await health).status).toBe(200);
  });
});
