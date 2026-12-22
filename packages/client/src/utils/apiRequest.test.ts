import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../i18n/locales/en.json';
import { readRequestFailure, requestFailReason, requestJson, requestNotify, requestQuiet } from './apiRequest.js';
import { appNotices } from './appNotices.js';

afterEach(() => {
  vi.unstubAllGlobals();
  for (const { id } of appNotices.get()) appNotices.dismiss(id);
});

const answer = (make: () => Response): ReturnType<typeof vi.fn> => {
  const fetchMock = vi.fn(async () => make());
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('requestJson', () => {
  it('sends the body as JSON and returns the parsed answer', async () => {
    const fetchMock = answer(() => new Response('{"id":7}'));
    await expect(requestJson('/api/x', 'PUT', { a: 1 })).resolves.toEqual({ ok: true, data: { id: 7 } });
    expect(fetchMock).toHaveBeenCalledWith('/api/x', {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"a":1}',
    });
  });

  it('treats an empty success answer as success', async () => {
    answer(() => new Response(null, { status: 204 }));
    await expect(requestJson('/api/x', 'DELETE')).resolves.toEqual({ ok: true, data: undefined });
  });

  it.each([
    [400, 'invalid'], [401, 'forbidden'], [403, 'forbidden'], [404, 'missing'], [409, 'conflict'],
    [413, 'tooLarge'], [500, 'failed'],
  ] as const)('reports %i as %s with the server text kept aside', async (status, reason) => {
    answer(() => new Response('{"error":"nope"}', { status }));
    await expect(requestJson('/api/x', 'POST', {})).resolves.toEqual({ ok: false, status, reason, detail: 'nope' });
  });

  it('tells a request blocked outside the home network apart from a read-only item', async () => {
    answer(() => new Response('{"error":"external-blocked"}', { status: 403 }));
    await expect(requestJson('/api/x', 'POST', {})).resolves.toMatchObject({ ok: false, status: 403, reason: 'external' });
  });

  it('survives an error page that is not JSON', async () => {
    answer(() => new Response('<html>', { status: 502 }));
    await expect(requestJson('/api/x', 'POST')).resolves.toEqual({ ok: false, status: 502, reason: 'failed' });
  });

  it('reports an unreachable server instead of throwing', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await expect(requestJson('/api/x', 'POST')).resolves.toEqual({ ok: false, status: 0, reason: 'offline' });
  });

  it('has a sentence for every reason', () => {
    const reasons = [
      ...[0, 403, 404, 409, 413, 400, 500].map((status) => requestFailReason(status)),
      requestFailReason(403, 'external-blocked'), requestFailReason(409, 'bubble preserved'),
    ];
    expect(new Set(reasons).size).toBe(reasons.length);
    // `notSaved` 는 이유를 감싸는 문장, 나머지 둘은 알림이 공용 이유 대신 세우는 문장이다(`appNotices.ts`).
    expect(Object.keys(en.common.requestFailed).sort()).toEqual([...reasons, 'notSaved', 'refused', 'openBlocked'].sort());
  });
});

describe('the three ways a caller treats a refusal', () => {
  it('requestNotify tells the user and hands back the same result', async () => {
    answer(() => new Response('{"error":"agent limit"}', { status: 500 }));
    await expect(requestNotify('/api/x', 'POST', {})).resolves.toMatchObject({ ok: false, reason: 'failed' });
    expect(appNotices.get()).toMatchObject([{ tone: 'error', key: 'common.requestFailed.failed', detail: 'POST /api/x · 500\nagent limit' }]);
  });

  it('says nothing about a request that worked', async () => {
    answer(() => new Response('{"id":1}'));
    await expect(requestNotify('/api/x', 'POST')).resolves.toEqual({ ok: true, data: { id: 1 } });
    expect(appNotices.get()).toEqual([]);
  });

  it('requestJson and requestQuiet only return the reason', async () => {
    answer(() => new Response('{}', { status: 404 }));
    await expect(requestJson('/api/x', 'DELETE')).resolves.toMatchObject({ reason: 'missing' });
    await expect(requestQuiet('/api/x', 'DELETE')).resolves.toMatchObject({ reason: 'missing' });
    expect(appNotices.get()).toEqual([]);
  });

  it('reads the same reason from a response the caller fetched on its own', async () => {
    await expect(readRequestFailure(null)).resolves.toEqual({ ok: false, status: 0, reason: 'offline' });
    await expect(readRequestFailure(new Response('{"message":"gone"}', { status: 410 }))).resolves.toEqual({ ok: false, status: 410, reason: 'missing', detail: 'gone' });
  });
});
