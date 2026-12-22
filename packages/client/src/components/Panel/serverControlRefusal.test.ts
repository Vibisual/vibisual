/** §7.11 / §3.5 — Stop(200)·Restart(409)의 `refused: 'foreign'` 거절을 화면이 읽는다. */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { appNotices } from '../../utils/appNotices.js';
import { controlServer, isRefusedForOtherProject } from './serverControlRefusal.js';

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

describe('isRefusedForOtherProject', () => {
  it('서버의 거절 표식만 거절로 읽는다', () => {
    expect(isRefusedForOtherProject({ killed: false, refused: 'foreign', servers: [] })).toBe(true);
    expect(isRefusedForOtherProject({ error: 'port held by another project', refused: 'foreign' })).toBe(true);
  });

  it('정상 응답·인계 실패·빈 값은 거절이 아니다(인계 실패는 스냅샷 표식이 따로 알린다)', () => {
    expect(isRefusedForOtherProject({ killed: true, servers: [] })).toBe(false);
    expect(isRefusedForOtherProject({ error: 'command unknown (takeover failed)', takeoverFailed: true })).toBe(false);
    expect(isRefusedForOtherProject(null)).toBe(false);
    expect(isRefusedForOtherProject('foreign')).toBe(false);
  });
});

describe('controlServer — 누른 조작이 안 되면 말한다', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const { id } of appNotices.get()) appNotices.dismiss(id);
  });
  const answer = (make: () => Response | Promise<Response>): void => { vi.stubGlobal('fetch', vi.fn(async () => make())); };
  const said = (): string[] => appNotices.get().map((n) => n.key);

  it('성공은 조용하고, 다른 프로젝트의 서버는 그 줄이 말하도록 값으로 돌려준다', async () => {
    answer(() => jsonResponse(200, { killed: true, servers: [] }));
    expect(await controlServer('/api/stop-server', { id: 's' })).toBe(false);
    answer(() => jsonResponse(200, { killed: false, refused: 'foreign' }));
    expect(await controlServer('/api/stop-server', { id: 's' })).toBe(true);
    answer(() => jsonResponse(409, { error: 'port held by another project', refused: 'foreign' }));
    expect(await controlServer('/api/restart-server', { id: 's' })).toBe(true);
    expect(said()).toEqual([]);
  });

  it('인계 실패는 그 까닭의 문장으로, 나머지 거절과 끊김은 공용 이유로 알린다', async () => {
    answer(() => jsonResponse(409, { error: 'command unknown (takeover failed)', takeoverFailed: true }));
    expect(await controlServer('/api/restart-server', { id: 's' })).toBe(false);
    answer(() => new Response('Internal error', { status: 500 }));
    await controlServer('/api/restart-server', { id: 's' });
    answer(() => { throw new TypeError('Failed to fetch'); });
    await controlServer('/api/restart-server', { id: 's' });
    expect(said()).toEqual(['panel.serverList.takeoverFailed', 'common.requestFailed.failed', 'common.requestFailed.offline']);
  });
});
