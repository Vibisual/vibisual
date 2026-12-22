import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { handleSocketClosed, installRemoteAccessSignals, onExternalBlocked } from './remoteAccessSignals.js';

let reload: ReturnType<typeof vi.fn<() => void>>;
let native: ReturnType<typeof vi.fn<() => Promise<Response>>>;
let store: Map<string, string>;
let page: { fetch: typeof fetch; location: { reload: () => void }; api?: unknown };

const answer = (headers: Record<string, string>, status = 403): void => {
  native.mockImplementation(async () => new Response('{}', { status, headers }));
};

beforeEach(() => {
  vi.useFakeTimers();
  reload = vi.fn<() => void>();
  native = vi.fn<() => Promise<Response>>(async () => new Response('{}'));
  store = new Map();
  page = { fetch: native as unknown as typeof fetch, location: { reload } };
  vi.stubGlobal('window', page);
  vi.stubGlobal('fetch', () => native());
  vi.stubGlobal('sessionStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => { store.set(k, v); } });
});
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

describe('requests a phone browser sends', () => {
  it('goes back to pairing when the listener no longer knows this device, but not in a loop', async () => {
    installRemoteAccessSignals();
    answer({ 'x-vibisual-pairing': 'required' }, 401);
    expect((await page.fetch('/api/projects')).status).toBe(401);
    await page.fetch('/api/projects');
    expect(reload).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(30_000);
    await page.fetch('/api/projects');
    expect(reload).toHaveBeenCalledTimes(2);
  });

  it('says why a button did nothing outside the home network, and stays quiet for reads', async () => {
    installRemoteAccessSignals();
    const told = vi.fn();
    const stop = onExternalBlocked(told);
    answer({ 'x-vibisual-blocked': 'external' });
    await page.fetch('/api/external-path');
    expect(told).not.toHaveBeenCalled();
    await page.fetch('/api/play-bubbles/p1/start', { method: 'post' });
    expect(told).toHaveBeenCalledTimes(1);
    stop();
    await page.fetch('/api/play-bubbles/p1/start', { method: 'POST' });
    expect(told).toHaveBeenCalledTimes(1);
  });

  it('leaves an ordinary refusal to whoever asked', async () => {
    installRemoteAccessSignals();
    const told = vi.fn();
    const stop = onExternalBlocked(told);
    answer({}, 403);
    await page.fetch('/api/x', { method: 'POST' });
    expect(told).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
    stop();
  });

  it('does not touch the desktop app', () => {
    page.api = {};
    const before = page.fetch;
    installRemoteAccessSignals();
    expect(page.fetch).toBe(before);
    expect(handleSocketClosed(4401, true)).toBe(false);
    expect(reload).not.toHaveBeenCalled();
  });
});

describe('handleSocketClosed', () => {
  it('returns to pairing instead of reconnecting when this device was disconnected', () => {
    expect(handleSocketClosed(4401, true)).toBe(true);
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it('keeps reconnecting after an ordinary drop', () => {
    expect(handleSocketClosed(1006, true)).toBe(false);
    expect(native).not.toHaveBeenCalled();
    expect(reload).not.toHaveBeenCalled();
  });

  it('asks over HTTP why the socket was never accepted', () => {
    expect(handleSocketClosed(1006, false)).toBe(false);
    expect(native).toHaveBeenCalledTimes(1);
  });
});
