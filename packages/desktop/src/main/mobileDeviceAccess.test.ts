import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage, type ServerResponse } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { X509Certificate } from 'node:crypto';
import { WebSocket } from 'ws';

// 시험은 늘 127.0.0.1 에서 부르므로 집 밖 접속은 이 한 칸으로 흉내 낸다.
const mocked = vi.hoisted(() => ({ userData: '', outside: false, clientMessages: [] as unknown[] }));
vi.mock('electron', () => ({ app: { getPath: () => mocked.userData }, BrowserWindow: { getAllWindows: () => [] } }));
vi.mock('@vibisual/server', () => ({
  getVoiceEnginePort: () => null,
  handleClientMessage: (message: unknown) => { mocked.clientMessages.push(message); },
  handleClientDisconnect: vi.fn(), buildConnectionMessages: () => [],
}));
vi.mock('./terminalManager', () => ({
  createTerminal: vi.fn(() => ({ ok: true })), writeTerminal: vi.fn(), resizeTerminal: vi.fn(), killTerminal: vi.fn(),
}));
vi.mock('node:os', async (original) => ({
  ...await original<typeof import('node:os')>(),
  networkInterfaces: () => ({ test: [{ family: 'IPv4', internal: false, address: '127.0.0.1' }] }),
}));
vi.mock('./mobileClientOrigin', async (original) => ({
  ...await original<typeof import('./mobileClientOrigin')>(),
  isLanClient: () => !mocked.outside,
}));
import {
  enableMobileAccess, getMobileAccessState, initMobileAccess, issueMobileQrTicket, regenMobilePairingCode, revokeAllMobileDevices,
  revokeMobileDevice, stopMobileAccess,
} from './mobileAccess';
import { createTerminal, killTerminal, writeTerminal } from './terminalManager';

interface Response { status: number; headers: IncomingHttpHeaders; text: string }
interface Options { method?: string; body?: unknown; cookie?: string; headers?: Record<string, string>; secure?: boolean }
interface Seen { method: string; url: string; headers: IncomingHttpHeaders; body: string }

const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Version/18.0 Mobile Safari/604.1';
const OLD_TOKEN = 'token-kept-by-an-earlier-version';

describe('paired devices on the real listener', () => {
  let ca: string;
  let port: number;
  let httpPort: number;
  let seen: Seen[] = [];

  function request(path: string, options: Options = {}): Promise<Response> {
    const secure = options.secure !== false;
    return new Promise((resolve, reject) => {
      const req = (secure ? httpsRequest : httpRequest)({
        host: '127.0.0.1', port: secure ? port : httpPort, path, ca, agent: false,
        method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'),
        headers: {
          'user-agent': IPHONE,
          ...(options.cookie ? { cookie: options.cookie } : {}),
          ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}), ...options.headers,
        },
      }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      });
      req.on('error', reject);
      req.end(options.body === undefined ? undefined : JSON.stringify(options.body));
    });
  }

  async function pair(): Promise<{ cookie: string; id: string }> {
    const paired = await request('/mobile/pair', { body: { code: getMobileAccessState().pairingCode } });
    expect(paired.status).toBe(200);
    return { cookie: paired.headers['set-cookie']![0]!.split(';')[0]!, id: getMobileAccessState().devices[0]!.id };
  }

  async function openSocket(cookie: string): Promise<WebSocket> {
    const ws = new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca, headers: { cookie } });
    ws.on('error', () => {});
    await once(ws, 'open');
    return ws;
  }

  beforeAll(async () => {
    mocked.userData = mkdtempSync(join(tmpdir(), 'vibisual-mobile-device-test-'));
    writeFileSync(join(mocked.userData, 'mobile-access.json'), JSON.stringify({ enabled: false, externalEnabled: true, sessions: [OLD_TOKEN] }), 'utf8');
    const core = (req: IncomingMessage, res: ServerResponse): void => {
      const chunks: Buffer[] = [];
      req.on('data', (chunk: Buffer) => chunks.push(chunk));
      req.on('end', () => {
        seen.push({ method: req.method ?? '', url: req.url ?? '', headers: req.headers, body: Buffer.concat(chunks).toString('utf8') });
        res.setHeader('content-type', 'application/json');
        res.end('{"ok":true}');
      });
    };
    initMobileAccess(core as unknown as Parameters<typeof initMobileAccess>[0]);
    const state = await enableMobileAccess();
    port = state.httpsPort!;
    httpPort = Number(new URL(state.certificateUrl!).port);
    ca = new X509Certificate(Buffer.from((await downloadCa()))).toString();
  });

  function downloadCa(): Promise<Buffer> {
    return new Promise((resolve, reject) => {
      httpRequest({ host: '127.0.0.1', port: httpPort, path: '/mobile/ca.crt' }, (res) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => resolve(Buffer.concat(chunks)));
      }).on('error', reject).end();
    });
  }

  afterAll(async () => {
    mocked.outside = false;
    await stopMobileAccess();
    rmSync(mocked.userData, { recursive: true, force: true });
  });

  beforeEach(() => {
    seen = [];
    mocked.outside = false;
    mocked.clientMessages.length = 0;
    vi.clearAllMocks();
    regenMobilePairingCode();
  });

  it('keeps a phone paired by an earlier version and gives it a name of its own', async () => {
    const cookie = `vibisual_mobile_session=${OLD_TOKEN}`;
    expect((await request('/api/projects', { cookie })).status).toBe(200);
    const device = getMobileAccessState().devices.at(-1)!;
    expect(device).toMatchObject({ label: 'iPhone · Safari', createdAt: null });
    expect(device.lastSeenAt).toBeGreaterThan(0);
    const saved = JSON.parse(readFileSync(join(mocked.userData, 'mobile-access.json'), 'utf8')) as { sessions: { id: string }[] };
    expect(saved.sessions.some((session) => session.id === device.id)).toBe(true);
  });

  it('never shows a token in the state sent to the window', async () => {
    const { cookie } = await pair();
    const state = JSON.stringify(getMobileAccessState());
    expect(state).not.toContain(cookie.split('=')[1]!);
    expect(state).not.toContain(OLD_TOKEN);
  });

  it('sends a disconnected phone back to pairing and leaves the other phone alone', async () => {
    const lost = await pair();
    const kept = await pair();
    const lostSocket = await openSocket(lost.cookie);
    const keptSocket = await openSocket(kept.cookie);
    await vi.waitFor(() => expect(getMobileAccessState().devices.filter((d) => d.connected)).toHaveLength(2));

    const closed = once(lostSocket, 'close');
    const state = revokeMobileDevice(lost.id);
    expect(state.devices.some((device) => device.id === lost.id)).toBe(false);
    expect((await closed)[0]).toBe(4401);
    expect(keptSocket.readyState).toBe(WebSocket.OPEN);

    for (const [method, body] of [['GET', undefined], ['POST', {}]] as const) {
      const answer = await request('/api/projects', { method, body, cookie: lost.cookie });
      expect(answer.status).toBe(401);
      expect(answer.headers['x-vibisual-pairing']).toBe('required');
    }
    const page = await request('/', { cookie: lost.cookie });
    expect(page.headers['content-type']).toContain('text/html');
    expect(page.headers['x-vibisual-pairing']).toBe('required');
    expect(seen).toEqual([]);
    const retry = new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca, headers: { cookie: lost.cookie } });
    await once(retry, 'error');
    expect((await request('/api/projects', { cookie: kept.cookie })).status).toBe(200);
    keptSocket.terminate();
  });

  it('ignores what a disconnected phone still sends while its socket closes', async () => {
    const { cookie, id } = await pair();
    const ws = await openSocket(cookie);
    revokeMobileDevice(id);
    ws.send(JSON.stringify({ type: 'term_write', payload: { termId: 't', data: 'x' } }));
    ws.send(JSON.stringify({ type: 'set-project-scope', payload: { projects: [] } }));
    await once(ws, 'close');
    expect(writeTerminal).not.toHaveBeenCalled();
    expect(mocked.clientMessages).toEqual([]);
  });

  it('does not finish a request that was held open across the disconnection', async () => {
    const { cookie, id } = await pair();
    const status = await new Promise<number>((resolve, reject) => {
      const req = httpsRequest({
        host: '127.0.0.1', port, path: '/api/commands/agent-1', ca, agent: false, method: 'POST',
        headers: { cookie, 'content-type': 'application/json', 'transfer-encoding': 'chunked' },
      }, (res) => { res.resume(); resolve(res.statusCode ?? 0); });
      req.on('error', reject);
      req.write('{"text":');
      setTimeout(() => { revokeMobileDevice(id); req.end('"hi"}'); }, 100);
    });
    expect(status).toBe(401);
    expect(seen).toEqual([]);
  });

  it('disconnects every phone at once, in the saved file too', async () => {
    const one = await pair();
    const two = await pair();
    expect(revokeAllMobileDevices().devices).toEqual([]);
    for (const { cookie } of [one, two]) expect((await request('/api/projects', { cookie })).status).toBe(401);
    expect((JSON.parse(readFileSync(join(mocked.userData, 'mobile-access.json'), 'utf8')) as { sessions: unknown[] }).sessions).toEqual([]);
  });

  it('counts a code or ticket of equal length but more bytes as a failed attempt', async () => {
    const code = getMobileAccessState().pairingCode!;
    for (let i = 0; i < 9; i++) {
      expect((await request('/mobile/pair', { body: { code: '가'.repeat(code.length) } })).status).toBe(401);
    }
    const token = new URL(issueMobileQrTicket().qrTicket!.targets[0]!.url).searchParams.get('t')!;
    const scanned = await request(`/mobile/qr?t=${encodeURIComponent('가'.repeat(token.length))}`);
    expect(scanned.headers.location).toBe('/?qr=expired');
    // 열 번째 실패에서 잠긴다 — 맞는 코드도 받지 않는다.
    expect((await request('/mobile/pair', { body: { code } })).status).toBe(429);
  });

  it('does not let a phone outside change or start what runs on the computer', async () => {
    const { cookie } = await pair();
    mocked.outside = true;
    const recipe = { recipe: { command: 'calc' } };
    for (const [method, path, body] of [
      ['PATCH', '/api/play-bubbles/p1', recipe], ['POST', '/api/play-bubbles/p1/start', {}], ['POST', '/api/PLAY-bubbles/p1/START/', {}],
      ['POST', '/api/commands/../play-bubbles/p1/start', {}], ['POST', '/api/projects/open-path', { path: '/' }],
      ['PUT', '/api/workspace-file', { root: '/w', path: '.claude/settings.json', text: '{}' }],
    ] as const) {
      const answer = await request(path, { method, body, cookie });
      expect(answer.status, `${method} ${path}`).toBe(403);
      expect(JSON.parse(answer.text)).toEqual({ ok: false, error: 'external-blocked' });
      expect(answer.headers['x-vibisual-blocked']).toBe('external');
    }
    expect(seen).toEqual([]);
  });

  it('still lets a phone outside talk to agents and move bubbles', async () => {
    const { cookie } = await pair();
    mocked.outside = true;
    expect((await request('/api/commands/agent-1', { body: { text: 'hi' }, cookie })).status).toBe(200);
    expect((await request('/api/play-bubbles/p1', { method: 'PATCH', body: { x: 1 }, cookie })).status).toBe(200);
    expect(seen.map((s) => [s.method, s.url, s.body])).toEqual([
      ['POST', '/api/commands/agent-1', '{"text":"hi"}'], ['PATCH', '/api/play-bubbles/p1', '{"x":1}'],
    ]);
  });

  it('leaves the home network as it was', async () => {
    const { cookie } = await pair();
    expect((await request('/api/play-bubbles/p1', { method: 'PATCH', body: { recipe: { command: 'dev' } }, cookie })).status).toBe(200);
    expect((await request('/api/play-bubbles/p1/start', { body: {}, cookie })).status).toBe(200);
    expect(seen).toHaveLength(2);
  });

  it('decides where a request came from by itself, never by what the phone claims', async () => {
    const { cookie } = await pair();
    await request('/api/projects', { cookie, headers: { 'x-vibisual-ingress': 'loopback' } });
    mocked.outside = true;
    await request('/api/projects', { cookie, headers: { 'x-vibisual-ingress': 'loopback', 'x-forwarded-for': '192.168.0.2' } });
    expect(seen.map((s) => s.headers['x-vibisual-ingress'])).toEqual([undefined, 'external']);
    const claimed = await request('/api/play-bubbles/p1/start', { body: {}, cookie, headers: { 'x-forwarded-for': '192.168.0.2', 'x-http-method-override': 'GET' } });
    expect(claimed.status).toBe(403);
  });

  it('gives a phone outside no hold on terminals over the socket', async () => {
    const { cookie } = await pair();
    mocked.outside = true;
    const ws = await openSocket(cookie);
    const answered = once(ws, 'message');
    for (const type of ['term_kill', 'term_write', 'term_create']) ws.send(JSON.stringify({ type, payload: { termId: 't', data: 'x' } }));
    expect(JSON.parse(String((await answered)[0]))).toMatchObject({ type: 'term_unavailable', payload: { reason: 'external' } });
    expect(killTerminal).not.toHaveBeenCalled();
    expect(writeTerminal).not.toHaveBeenCalled();
    expect(createTerminal).not.toHaveBeenCalled();
    ws.terminate();

    mocked.outside = false;
    const home = await openSocket(cookie);
    home.send(JSON.stringify({ type: 'term_kill', payload: { termId: 't' } }));
    await vi.waitFor(() => expect(killTerminal).toHaveBeenCalledWith('t'));
    home.terminate();
  });
});
