import { afterEach, describe, expect, it, vi } from 'vitest';
import en from '../i18n/locales/en.json';
import { requestFailReason, requestJson } from './apiRequest.js';

afterEach(() => vi.unstubAllGlobals());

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
    const reasons = [...[0, 403, 404, 409, 413, 400, 500].map((status) => requestFailReason(status)), requestFailReason(403, 'external-blocked')];
    expect(new Set(reasons).size).toBe(reasons.length);
    // `notSaved` 는 이유가 아니라 이유를 감싸는 문장이다.
    expect(Object.keys(en.common.requestFailed).sort()).toEqual([...reasons, 'notSaved'].sort());
  });
});
