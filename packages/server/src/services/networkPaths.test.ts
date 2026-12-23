import { describe, expect, it, vi } from 'vitest';
import { NETWORK_HOST_TTL_MS, NetworkPathGate, networkPlaceOf } from './networkPaths.js';

const flush = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

describe('networkPlaceOf', () => {
  it.each([
    ['C:/work/a.ts', null],
    ['/usr/lib/a.ts', null],
    ['//?/C:/work/a.ts', null],
    ['//./pipe/x', null],
    ['//nas/share/a.ts', { host: 'nas', share: '//nas/share' }],
    ['\\\\NAS\\share\\a.ts', { host: 'nas', share: '//NAS/share' }],
    ['//?/UNC/nas/share/a.ts', { host: 'nas', share: '//nas/share' }],
    ['//comment', { host: 'comment', share: null }],
    ['//', { host: '', share: null }],
  ])('Windows — %s', (input, expected) => {
    expect(networkPlaceOf(input, 'win32')).toEqual(expected);
  });

  it.each(['darwin', 'linux'] as const)('%s 에서 `//a/b` 는 이 컴퓨터의 경로다', (platform) => {
    expect(networkPlaceOf('//nas/share/a.ts', platform)).toBeNull();
  });
});

describe('NetworkPathGate — 메인 스레드에서 물어도 되는가', () => {
  it('이 컴퓨터의 경로는 확인 없이 바로 묻는다', () => {
    const probe = vi.fn(() => Promise.resolve());
    const gate = new NetworkPathGate('win32', probe);
    expect(gate.canAskNow('C:/work/a.ts')).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it('없는 이름은 한 번만 뒤에서 확인하고 계속 막는다', async () => {
    const probe = vi.fn(() => Promise.reject(new Error('ENOENT')));
    const gate = new NetworkPathGate('win32', probe);
    expect(gate.canAskNow('//serve/mjs/x')).toBe(false);
    expect(gate.canAskNow('//serve/mjs/y')).toBe(false);
    await flush();
    expect(gate.canAskNow('//serve/mjs/x')).toBe(false);
    expect(probe).toHaveBeenCalledTimes(1);
  });

  it('닿는다고 확인되면 그 뒤로는 묻는다', async () => {
    const gate = new NetworkPathGate('win32', () => Promise.resolve());
    expect(gate.canAskNow('//nas/share/a.ts')).toBe(false);
    await flush();
    expect(gate.canAskNow('//NAS/share/b.ts')).toBe(true);
  });

  it('작업 폴더가 그 컴퓨터에 있으면 바로 묻는다', () => {
    const probe = vi.fn(() => Promise.resolve());
    const gate = new NetworkPathGate('win32', probe);
    expect(gate.canAskNow('//nas/share/proj/a.ts', '//nas/share/proj')).toBe(true);
    expect(probe).not.toHaveBeenCalled();
  });

  it('공유 이름이 없으면 파일일 수 없다 — 확인도 하지 않는다', () => {
    const probe = vi.fn(() => Promise.resolve());
    expect(new NetworkPathGate('win32', probe).canAskNow('//comment')).toBe(false);
    expect(probe).not.toHaveBeenCalled();
  });

  it('오래된 답은 쓰면서 다시 확인한다', async () => {
    let now = 0;
    const probe = vi.fn(() => Promise.resolve());
    const gate = new NetworkPathGate('win32', probe, () => now);
    gate.canAskNow('//nas/share/a.ts');
    await flush();
    now = NETWORK_HOST_TTL_MS;
    expect(gate.canAskNow('//nas/share/a.ts')).toBe(true);
    expect(gate.canAskNow('//nas/share/a.ts')).toBe(true);
    expect(probe).toHaveBeenCalledTimes(2);
  });
});
