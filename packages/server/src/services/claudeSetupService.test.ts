import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ClaudeSetupState } from '@vibisual/shared';

/**
 * §4 (첫 실행 설치 온보딩) ② — 앱 전용 실행본이 없으면 "없음"이고, 저절로 시작한 받기도 설치 창에 보이며, 실패가 "설치 중"으로 굳지 않는다.
 */

type EnsureResult = { outcome: string; version?: string; error?: string };

const h = vi.hoisted(() => ({
  bin: { binPath: '/engines/claude/not-installed/claude', source: 'unknown' as 'managed' | 'unknown' },
  target: 'linux-x64' as string | null,
  lastError: null as string | null,
  probe: vi.fn(async (): Promise<{ version: string | null }> => ({ version: '2.1.310' })),
  ensure: vi.fn((): Promise<EnsureResult> => Promise.resolve({ outcome: 'error', error: 'network down' })),
}));

vi.mock('../broadcastBus.js', () => ({ broadcast: vi.fn() }));
vi.mock('./claudeBin.js', () => ({ getClaudeBin: () => h.bin, invalidateClaudeBinCache: vi.fn() }));
vi.mock('./claudeVersionService.js', () => ({ probeClaudeBinVersion: h.probe }));
vi.mock('./managedEngineLayout.js', () => ({ hostPlatformTarget: () => h.target }));
vi.mock('./managedEngineService.js', () => ({
  managedEngineService: { status: () => ({ lastError: h.lastError }), ensureLatest: h.ensure },
}));

type Service = (typeof import('./claudeSetupService.js'))['claudeSetupService'];
let service: Service;

beforeEach(async () => {
  h.bin = { binPath: '/engines/claude/not-installed/claude', source: 'unknown' };
  h.target = 'linux-x64';
  h.lastError = null;
  h.probe.mockClear();
  h.ensure.mockReset().mockResolvedValue({ outcome: 'error', error: 'network down' });
  vi.resetModules();
  service = (await import('./claudeSetupService.js')).claudeSetupService;
});

const phaseReached = async (phase: ClaudeSetupState['phase']): Promise<ClaudeSetupState> =>
  vi.waitFor(() => {
    const state = service.get();
    if (state?.phase !== phase) throw new Error(`phase is ${String(state?.phase)}`);
    return state;
  });

describe('판정', () => {
  it('앱 전용 실행본이 없으면 아무것도 띄워 보지 않고 "없음"이다', async () => {
    expect((await service.refresh()).phase).toBe('missing');
    expect(h.probe).not.toHaveBeenCalled();
  });

  it('앱 전용 실행본이 답하면 준비됨이다', async () => {
    h.bin = { binPath: '/engines/claude/versions/2.1.310/claude', source: 'managed' };
    expect(await service.refresh()).toMatchObject({ phase: 'ready', version: '2.1.310', source: 'managed' });
  });

  it('저절로 받다가 실패했으면 사유와 함께 실패로 보인다', async () => {
    h.lastError = 'disk full';
    expect(await service.refresh()).toMatchObject({ phase: 'failed', error: 'disk full' });
  });

  it('배포본이 없는 기기면 설치할 수 없다고 밝힌다', async () => {
    h.target = null;
    expect((await service.refresh()).canAutoInstall).toBe(false);
  });
});

describe('받기', () => {
  it('도는 동안은 설치 중이고, 다시 불러도 받기는 하나다', async () => {
    h.ensure.mockReturnValue(new Promise<EnsureResult>(() => undefined));
    const first = service.startInstall();
    expect(service.get()?.phase).toBe('installing');
    expect(service.startInstall().setupId).toBe(first.setupId);
    expect(h.ensure).toHaveBeenCalledTimes(1);
    expect((await service.refresh()).phase).toBe('installing');
  });

  it('실패 직전에 시작한 판정과 겹쳐도 "설치 중"으로 굳지 않는다', async () => {
    let settle: (r: EnsureResult) => void = () => undefined;
    h.ensure.mockReturnValue(new Promise<EnsureResult>((resolve) => { settle = resolve; }));
    service.startInstall();
    settle({ outcome: 'error', error: 'network down' });
    void service.refresh(); // 받기가 끝났다는 알림이 부르는 판정 — 아직 "설치 중"을 본다
    expect(await phaseReached('failed')).toMatchObject({ error: 'network down' });
  });

  it('성공하면 실제로 도는지 확인한 뒤 준비됨으로 바뀐다', async () => {
    h.ensure.mockImplementation(async () => {
      h.bin = { binPath: '/engines/claude/versions/2.1.310/claude', source: 'managed' };
      return { outcome: 'installed', version: '2.1.310' };
    });
    service.startInstall();
    expect(await phaseReached('ready')).toMatchObject({ version: '2.1.310' });
  });
});
