import { EventEmitter } from 'node:events';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { UpdateState } from '@vibisual/shared';
import type { prepareSelfInstall } from './macSelfInstall';

type Prepare = typeof prepareSelfInstall;

const mocks = vi.hoisted(() => ({
  prepare: vi.fn(),
  openExternal: vi.fn(),
  send: vi.fn(),
  updater: null as unknown as EventEmitter,
}));

vi.mock('electron', () => ({
  app: { isPackaged: true, getVersion: () => '1.0.0', getPath: () => '/Applications/Vibisual.app/Contents/MacOS/Vibisual', quit: vi.fn() },
  BrowserWindow: { getAllWindows: () => [{ isDestroyed: () => false, webContents: { send: mocks.send } }] },
}));
vi.mock('electron-updater', async () => {
  const { EventEmitter: Emitter } = await import('node:events');
  mocks.updater = new Emitter();
  return { default: { autoUpdater: mocks.updater } };
});
vi.mock('@vibisual/server', () => ({ recordDiagnostic: vi.fn() }));
vi.mock('./externalOpen', () => ({ openExternalWithNotice: mocks.openExternal }));
vi.mock('./macSelfInstall', () => ({ prepareSelfInstall: mocks.prepare, runSwap: vi.fn() }));
vi.mock('@vibisual/shared', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@vibisual/shared')>()),
  // 개발기가 어느 OS 든 직접 설치 갈래를 잰다.
  resolveUpdateDelivery: () => 'self-install',
}));

const NEXT = '1.1.0';
const STAGED = { stagedAppPath: '/tmp/w/Vibisual.app', workDir: '/tmp/w', targetAppPath: '/Applications/Vibisual.app', version: NEXT };

let manager: typeof import('./updaterManager');
const prepare = mocks.prepare as unknown as ReturnType<typeof vi.fn<Prepare>>;

const announce = (): boolean => mocks.updater.emit('update-available', { version: NEXT });
const state = (): UpdateState => manager.getUpdateState();

beforeEach(async () => {
  vi.resetModules();
  vi.clearAllMocks();
  prepare.mockReset();
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  manager = await import('./updaterManager');
  manager.initAutoUpdater();
});

afterEach(() => {
  manager.stopAutoUpdater();
  // 가짜 업데이터는 시험끼리 나눠 쓴다 — 안 떼면 앞 시험의 모듈이 같은 신호에 함께 반응한다.
  mocks.updater.removeAllListeners();
  vi.restoreAllMocks();
});

describe('직접 설치 — 어떤 실패 뒤에도 다시 받을 수 있다', () => {
  it.each(['download-failed', 'checksum-mismatch', 'checksum-missing', 'arch-mismatch', 'mount-failed', 'not-writable', 'install-failed'] as const)(
    '%s 로 끝나면 사유를 알리고, 다음 확인에서 다시 시도한다',
    async (code) => {
      prepare.mockResolvedValueOnce({ ok: false, code, message: 'x' });
      announce();
      await vi.waitFor(() => expect(state()).toMatchObject({ phase: 'error', errorCode: code }));

      prepare.mockResolvedValueOnce({ ok: true, staged: STAGED });
      announce();
      await vi.waitFor(() => expect(state()).toMatchObject({ phase: 'downloaded', readyVersion: NEXT }));
      expect(prepare).toHaveBeenCalledTimes(2);
    },
  );

  it('준비가 예외를 던져도 화면이 받는 중에 굳지 않고 다시 시도할 수 있다', async () => {
    prepare.mockRejectedValueOnce(new Error('boom'));
    announce();
    await vi.waitFor(() => expect(state()).toMatchObject({ phase: 'error', errorCode: 'install-failed', error: 'boom' }));

    prepare.mockResolvedValueOnce({ ok: true, staged: STAGED });
    announce();
    await vi.waitFor(() => expect(state().phase).toBe('downloaded'));
  });

  it('받는 동안 같은 판이 또 알려져도 한 번만 받는다', async () => {
    let finish: (r: Awaited<ReturnType<Prepare>>) => void = () => undefined;
    prepare.mockReturnValueOnce(new Promise((resolve) => { finish = resolve; }));
    announce();
    announce();
    finish({ ok: true, staged: STAGED });
    await vi.waitFor(() => expect(state().phase).toBe('downloaded'));
    announce();
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

describe('직접 설치 — 막힌 상태에서 버튼을 누르면', () => {
  it('받다가 끊긴 것이면 릴리스 페이지를 열고 처음부터 다시 받는다', async () => {
    prepare.mockResolvedValueOnce({ ok: false, code: 'download-failed', message: 'stalled' });
    announce();
    await vi.waitFor(() => expect(state().phase).toBe('error'));

    prepare.mockResolvedValueOnce({ ok: true, staged: STAGED });
    expect(manager.quitAndInstall()).toBe(true);
    expect(mocks.openExternal).toHaveBeenCalledTimes(1);
    expect(mocks.openExternal.mock.calls[0]?.[0]).toContain(`/tag/v${NEXT}`);
    await vi.waitFor(() => expect(state()).toMatchObject({ phase: 'downloaded', readyVersion: NEXT }));
  });

  it('다시 받아도 같은 사유면 페이지만 연다', async () => {
    prepare.mockResolvedValueOnce({ ok: false, code: 'arch-mismatch', message: 'x' });
    announce();
    await vi.waitFor(() => expect(state().phase).toBe('error'));
    expect(manager.quitAndInstall()).toBe(true);
    expect(mocks.openExternal).toHaveBeenCalledTimes(1);
    expect(prepare).toHaveBeenCalledTimes(1);
  });
});

describe('직접 설치 — 종료', () => {
  it('받던 것을 끊고, 그것을 실패로 알리지 않는다', async () => {
    prepare.mockImplementationOnce(({ signal }) => new Promise((resolve) => {
      signal?.addEventListener('abort', () => resolve({ ok: false, code: 'download-failed', message: 'cancelled' }));
    }));
    announce();
    await vi.waitFor(() => expect(state().phase).toBe('downloading'));
    mocks.send.mockClear();
    manager.stopAutoUpdater();
    await new Promise((resolve) => setImmediate(resolve));
    expect(prepare.mock.calls[0]?.[0].signal?.aborted).toBe(true);
    expect(state().phase).toBe('downloading');
    expect(mocks.send).not.toHaveBeenCalled();
  });
});
