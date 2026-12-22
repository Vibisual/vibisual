import { describe, expect, it } from 'vitest';
import { MOBILE_SESSION_MAX, MOBILE_SESSION_TTL_MS } from '@vibisual/shared';
import {
  addMobileSession, deviceLabel, findMobileSession, mobileDeviceView, readMobileSessions, safeEqual, touchMobileSession,
} from './mobileSessions';

const NOW = 1_800_000_000_000;
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1';

describe('safeEqual', () => {
  it('compares bytes, so a text of equal length but more bytes is a plain mismatch', () => {
    expect(safeEqual('123456', '123456')).toBe(true);
    expect(safeEqual('123456', '123457')).toBe(false);
    expect('가나다라마바'.length).toBe('123456'.length);
    expect(safeEqual('가나다라마바', '123456')).toBe(false);
    expect(safeEqual('', '123456')).toBe(false);
  });
});

describe('readMobileSessions', () => {
  it('moves a list of bare tokens into device entries that still open the door', () => {
    const { sessions, changed } = readMobileSessions(['token-a', 'token-b'], NOW);
    expect(changed).toBe(true);
    expect(sessions.map((s) => s.token)).toEqual(['token-a', 'token-b']);
    expect(new Set(sessions.map((s) => s.id)).size).toBe(2);
    expect(findMobileSession(sessions, 'token-b', NOW)?.id).toBe(sessions[1]!.id);
    // 언제 처음 연결했는지 모르는 기기에 옮긴 날을 적어 보이지 않는다.
    expect(mobileDeviceView(sessions[0]!, false)).toEqual({ id: sessions[0]!.id, label: '', createdAt: null, lastSeenAt: null, connected: false });
  });

  it('reads back what it wrote without another change', () => {
    const first = readMobileSessions(['token-a'], NOW).sessions;
    const again = readMobileSessions(JSON.parse(JSON.stringify(first)), NOW + 1000);
    expect(again).toEqual({ sessions: first, changed: false });
  });

  it('counts the life of a moved entry from the day it moved', () => {
    const { sessions } = readMobileSessions(['token-a'], NOW);
    expect(readMobileSessions(JSON.parse(JSON.stringify(sessions)), NOW + MOBILE_SESSION_TTL_MS).sessions).toEqual([]);
  });

  it('drops broken, repeated and expired entries', () => {
    const good = { id: 'a', token: 't-a', label: 'iPhone', createdAt: NOW - 1000, lastSeenAt: NOW - 500 };
    const { sessions, changed } = readMobileSessions([
      good, { ...good, id: 'b' }, { id: 'c' }, null, 7, '', { ...good, id: 'd', token: 't-d', createdAt: NOW - MOBILE_SESSION_TTL_MS },
    ], NOW);
    expect(sessions).toEqual([good]);
    expect(changed).toBe(true);
  });

  it('does not let an entry from the future outlive the limit', () => {
    const { sessions } = readMobileSessions([{ id: 'a', token: 't', label: '', createdAt: NOW * 2, lastSeenAt: 0 }], NOW);
    expect(sessions[0]!.createdAt).toBe(NOW);
  });

  it('reads anything else as an empty list', () => {
    expect(readMobileSessions(undefined, NOW)).toEqual({ sessions: [], changed: false });
    expect(readMobileSessions({ 0: 'x' }, NOW).sessions).toEqual([]);
  });
});

describe('paired devices', () => {
  it('stops accepting a token 30 days after the first connection however often it is used', () => {
    const { sessions, created } = addMobileSession([], IPHONE, NOW);
    const last = NOW + MOBILE_SESSION_TTL_MS - 1;
    expect(findMobileSession(sessions, created.token, last)).toBe(created);
    touchMobileSession(created, IPHONE, last);
    expect(findMobileSession(sessions, created.token, last + 1)).toBeNull();
  });

  it('hands back the devices pushed out by the limit', () => {
    let sessions = addMobileSession([], IPHONE, NOW).sessions;
    const oldest = sessions[0]!;
    for (let i = 1; i < MOBILE_SESSION_MAX; i++) sessions = addMobileSession(sessions, IPHONE, NOW + i).sessions;
    const next = addMobileSession(sessions, IPHONE, NOW + 100);
    expect(next.sessions).toHaveLength(MOBILE_SESSION_MAX);
    expect(next.dropped).toEqual([oldest]);
  });

  it('asks to be saved at most once a minute', () => {
    const { created } = addMobileSession([], IPHONE, NOW);
    expect(touchMobileSession(created, IPHONE, NOW + 59_999)).toBe(false);
    expect(touchMobileSession(created, IPHONE, NOW + 60_000)).toBe(true);
    expect(touchMobileSession(created, IPHONE, NOW + 60_001)).toBe(false);
  });

  it('gives a moved entry its name on the next visit', () => {
    const moved = readMobileSessions(['token-a'], NOW).sessions[0]!;
    expect(touchMobileSession(moved, IPHONE, NOW + 1)).toBe(true);
    expect(moved.label).toBe('iPhone · Safari');
  });

  it('never puts the token into what the screen receives', () => {
    const { created } = addMobileSession([], IPHONE, NOW);
    expect(JSON.stringify(mobileDeviceView(created, true))).not.toContain(created.token);
    expect(created.id).not.toBe(created.token);
  });
});

describe('deviceLabel', () => {
  it('names the device with fixed words instead of the text it sent', () => {
    expect(deviceLabel('Mozilla/5.0 (Linux; Android 15) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0 Mobile Safari/537.36')).toBe('Android · Samsung Internet');
    expect(deviceLabel('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Safari/537.36 Edg/140.0')).toBe('Windows · Edge');
    expect(deviceLabel('<script>alert(1)</script>')).toBe('');
    expect(deviceLabel(undefined)).toBe('');
  });
});
