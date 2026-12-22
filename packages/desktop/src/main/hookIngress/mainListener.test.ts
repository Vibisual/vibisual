import { afterEach, describe, expect, it } from 'vitest';
import { request, type IncomingHttpHeaders, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import type { Express } from 'express';
import { createInjector } from './injector';
import { boundPort, startMainHookListener } from './mainListener';

const TOKEN = 'main-listener-token';
const AUTH = { 'x-vibisual-hook-token': TOKEN };
const GATE = { ...AUTH, 'x-vibisual-hook-gate': 'pre-tool-use' };

interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: string }
type Answer = { status: number; body: string } | null;

/** in-process 서버 자리 — 들어온 순서를 디스패치 시점에 적는다(본문은 다 읽은 뒤 채운다). */
function fakeApp(answer: (seen: Seen) => Answer): { app: Express; seen: Seen[] } {
  const seen: Seen[] = [];
  const app = ((req: IncomingMessage, res: ServerResponse) => {
    const entry: Seen = { method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: '' };
    seen.push(entry);
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer | string) => chunks.push(Buffer.from(c)));
    req.on('end', () => {
      entry.body = Buffer.concat(chunks).toString('utf8');
      const a = answer(entry);
      if (!a) return;
      res.statusCode = a.status;
      res.setHeader('content-type', 'application/json; charset=utf-8');
      res.end(a.body);
    });
  }) as unknown as Express;
  return { app, seen };
}

const servers: Server[] = [];
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => new Promise<void>((done) => { s.closeAllConnections?.(); s.close(() => done()); })));
});

async function listen(app: Express): Promise<number> {
  const server = await startMainHookListener({ injector: createInjector(app), isTokenValid: (t) => t === TOKEN, report: () => {} }, 0);
  servers.push(server);
  return boundPort(server);
}

interface Reply { status: number; headers: IncomingHttpHeaders; body: string }
function call(port: number, path: string, headers: Record<string, string>, body = '', signal?: AbortSignal, method = 'POST'): Promise<Reply> {
  return new Promise((resolve, reject) => {
    const req = request({ host: '127.0.0.1', port, method, path, headers: { 'content-type': 'application/json', ...headers }, agent: false, signal }, (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', reject);
    req.end(body);
  });
}

const pre = JSON.stringify({ session_id: 's1', hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' }, cwd: '/w' });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

describe('main-thread hook listener (fallback)', () => {
  it('composes the gate in one round trip — decision, then tracking, then the answer', async () => {
    const { app, seen } = fakeApp((s) => (s.url === '/api/permission-check'
      ? { status: 200, body: JSON.stringify({ decision: 'deny', reason: 'disallowed' }) }
      : { status: 200, body: '{"continue":true}' }));
    const port = await listen(app);
    const r = await call(port, '/api/hook-event', GATE, pre);
    expect(r.headers['x-vibisual-hook-gate']).toBe('handled');
    expect(JSON.parse(r.body).hookSpecificOutput.permissionDecision).toBe('deny');
    // 추적은 답을 쓰기 전에 디스패치된다 — 같은 세션의 PostToolUse 보다 앞선다.
    expect(seen.map((s) => s.url)).toEqual(['/api/permission-check', '/api/hook-event']);
    expect(seen[0]!.headers['x-vibisual-hook-gate']).toBeUndefined();
    expect(seen[0]!.headers['x-vibisual-hook-token']).toBe(TOKEN);
    expect(JSON.parse(seen[0]!.body)).toMatchObject({ sessionId: 's1', toolName: 'Bash', cwd: '/w' });
    expect(seen[1]!.headers['x-vibisual-hook-gate']).toBeUndefined();
    await sleep(10);
    expect(JSON.parse(seen[1]!.body).hook_event_name).toBe('PreToolUse');
  });

  it('does not track a gate whose caller left before the decision', async () => {
    const { app, seen } = fakeApp((s) => (s.url === '/api/permission-check' ? null : { status: 200, body: '{}' }));
    const port = await listen(app);
    const ac = new AbortController();
    const p = call(port, '/api/hook-event', GATE, pre, ac.signal).catch(() => null);
    for (let i = 0; i < 200 && seen.length === 0; i += 1) await sleep(5);
    ac.abort();
    await p;
    await sleep(50);
    expect(seen.map((s) => s.url)).toEqual(['/api/permission-check']);
  });

  it('relays other hook events as before', async () => {
    const { app, seen } = fakeApp(() => ({ status: 200, body: '{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit"}}' }));
    const port = await listen(app);
    const r = await call(port, '/api/hook-event', AUTH, JSON.stringify({ session_id: 's1', hook_event_name: 'UserPromptSubmit' }));
    expect(r.body).toBe('{"hookSpecificOutput":{"hookEventName":"UserPromptSubmit"}}');
    expect(seen).toHaveLength(1);
  });

  it('answers usage probes and rejects bad routes or tokens without dispatching', async () => {
    const { app, seen } = fakeApp(() => ({ status: 200, body: '{}' }));
    const port = await listen(app);
    const probe = await call(port, '/api/hook-event', { ...GATE, 'x-vibisual-usage-probe': '1' }, pre);
    expect(probe.headers['x-vibisual-hook-gate']).toBe('handled');
    expect(JSON.parse(probe.body)).toEqual({ continue: true });
    expect((await call(port, '/api/secret', AUTH, '', undefined, 'GET')).status).toBe(404);
    expect((await call(port, '/api/hook-event', {}, pre)).status).toBe(401);
    expect(seen).toHaveLength(0);
  });
});
