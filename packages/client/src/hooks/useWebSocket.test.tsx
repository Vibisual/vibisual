import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { WSMessage } from '@vibisual/shared';

const mocks = vi.hoisted(() => {
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), {
      location: { protocol: 'http:', host: 'localhost', hash: '', reload: () => undefined }, innerWidth: 1200, innerHeight: 800,
    }),
    document: Object.assign(new EventTarget(), { body: {}, title: '', visibilityState: 'visible', documentElement: {} }),
  });
  return { resync: vi.fn() };
});
vi.mock('./reconnectResync.js', () => ({ resyncAfterReconnect: mocks.resync }));

const { useWebSocket } = await import('./useWebSocket.js');
const { useConnection } = await import('../stores/connection.js');
const { useGraphStore } = await import('../stores/graphStore.js');
const { useKeymapStore } = await import('../stores/keymap.js');

/** 서버가 살아 있는지를 시험이 정하는 가짜 소켓 — 열기·닫기 신호는 진짜처럼 다음 틱에 온다. */
class FakeSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;
  static serverUp = true;
  static made: { socket: FakeSocket; at: number }[] = [];

  readyState = FakeSocket.CONNECTING;
  onopen: (() => void) | null = null;
  onclose: ((event: { code: number }) => void) | null = null;
  onerror: (() => void) | null = null;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly sent: string[] = [];
  closedAt = 0;

  constructor(readonly url: string) {
    FakeSocket.made.push({ socket: this, at: Date.now() });
    setTimeout(() => {
      if (this.readyState !== FakeSocket.CONNECTING) return;
      if (FakeSocket.serverUp) { this.readyState = FakeSocket.OPEN; this.onopen?.(); }
      else this.drop(1006);
    }, 0);
  }

  send(data: string): void { this.sent.push(data); }
  close(): void { if (this.readyState < FakeSocket.CLOSING) this.drop(1000); }
  drop(code: number): void { this.readyState = FakeSocket.CLOSED; this.closedAt = Date.now(); this.onclose?.({ code }); }
}

const latest = (): FakeSocket => FakeSocket.made.at(-1)!.socket;
const advance = (ms: number): void => { act(() => { vi.advanceTimersByTime(ms); }); };
const receive = (data: unknown): void => { act(() => latest().onmessage?.({ data })); };

let status: string;
let view: ReactTestRenderer;
let logged: ReturnType<typeof vi.spyOn>;

function Shell(): null {
  status = useWebSocket('ws://localhost/ws').status;
  return null;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('WebSocket', FakeSocket);
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  mocks.resync.mockClear();
  FakeSocket.serverUp = true;
  FakeSocket.made = [];
  act(() => { view = create(<Shell />); });
  advance(0);
});
afterEach(() => {
  act(() => view.unmount());
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a connection that drops', () => {
  it('keeps trying past ten failures and attaches as soon as the server is back', () => {
    expect(status).toBe('connected');
    FakeSocket.serverUp = false;
    act(() => latest().drop(1006));
    expect(useConnection.getState().lost).toBe(true);

    const before = FakeSocket.made.length;
    // 10번을 넘기고도 한참 — 상한 30초로 한 시간이면 백 번이 넘는다.
    advance(60 * 60_000);
    const tries = FakeSocket.made.slice(before);
    expect(tries.length).toBeGreaterThan(100);
    expect(status).not.toBe('connected');
    const waits = tries.map(({ at }, i) => at - FakeSocket.made[before + i - 1]!.socket.closedAt);
    expect(waits.slice(0, 7)).toEqual([1_000, 2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
    expect(Math.max(...waits)).toBe(30_000);

    FakeSocket.serverUp = true;
    advance(30_001);
    expect(status).toBe('connected');
    expect(useConnection.getState().lost).toBe(false);
    expect(mocks.resync).toHaveBeenCalledTimes(1);

    // 붙었으면 더 시도하지 않고, 다음에 끊기면 다시 1초부터 센다.
    const attached = FakeSocket.made.length;
    advance(5 * 60_000);
    expect(FakeSocket.made).toHaveLength(attached);
    act(() => latest().drop(1006));
    advance(1_001);
    expect(status).toBe('connected');
  });

  it('attaches at once when asked, without leaving a second attempt behind', () => {
    FakeSocket.serverUp = false;
    act(() => latest().drop(1006));
    advance(10 * 60_000);
    FakeSocket.serverUp = true;
    const before = FakeSocket.made.length;
    act(() => useConnection.getState().reconnect?.());
    advance(1);
    expect(status).toBe('connected');
    advance(5 * 60_000);
    expect(FakeSocket.made).toHaveLength(before + 1);
  });

  it('does not come back when the computer cut this device off', () => {
    act(() => latest().drop(4401));
    const before = FakeSocket.made.length;
    advance(60 * 60_000);
    expect(FakeSocket.made).toHaveLength(before);
  });

  it('warns once per outage, not once per attempt', () => {
    FakeSocket.serverUp = false;
    act(() => latest().drop(1006));
    advance(60 * 60_000);
    expect(console.warn).toHaveBeenCalledTimes(1);
  });

  it('lets go of the shared connection state when the window closes', () => {
    act(() => latest().drop(1006));
    act(() => view.unmount());
    expect(useConnection.getState()).toMatchObject({ lost: false, reconnect: null });
    const before = FakeSocket.made.length;
    vi.advanceTimersByTime(60 * 60_000);
    expect(FakeSocket.made).toHaveLength(before);
  });
});

describe('a message that does not reach the screen', () => {
  const keymap = (): WSMessage => ({ type: 'keymap_updated', timestamp: 1, payload: {} } as unknown as WSMessage);

  it('records an unreadable message and keeps the connection', () => {
    const before = FakeSocket.made.length;
    receive('{not json');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('unreadable message');
    receive('{"half":true}');
    expect(logged).toHaveBeenCalledTimes(1);
    expect(FakeSocket.made).toHaveLength(before);
  });

  it('records a message it could not apply and names it, without reconnecting for what a reconnect cannot restore', () => {
    const apply = vi.fn(() => { throw new Error('bad keymap'); });
    const was = useKeymapStore.getState().applyOverrides;
    useKeymapStore.setState({ applyOverrides: apply });
    const before = FakeSocket.made.length;
    receive(JSON.stringify(keymap()));
    useKeymapStore.setState({ applyOverrides: was });
    expect(apply).toHaveBeenCalledTimes(1);
    expect(String(logged.mock.calls[0]?.[0])).toContain('keymap_updated');
    expect(FakeSocket.made).toHaveLength(before);
  });

  it('reloads the full state after a snapshot it could not apply, but not for the same failure over and over', () => {
    const was = useGraphStore.getState().loadSnapshot;
    useGraphStore.setState({ loadSnapshot: () => { throw new Error('bad snapshot'); } });
    const before = FakeSocket.made.length;
    const snapshot = { type: 'graph_snapshot', timestamp: 1, payload: { agents: [], topFolders: [] } };
    for (let i = 0; i < 20; i += 1) {
      receive(snapshot);
      advance(1_000);
    }
    useGraphStore.setState({ loadSnapshot: was });
    expect(FakeSocket.made).toHaveLength(before + 1);
    expect(status).toBe('connected');
    expect(logged).toHaveBeenCalledTimes(2);
  });
});
