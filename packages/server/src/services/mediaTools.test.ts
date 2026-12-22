import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** 진짜 패키지 관리자를 부르면 이 PC 에 프로그램이 깔린다 — 자식은 전부 가짜다. */
const mock = vi.hoisted(() => ({ spawn: vi.fn(), execFileSync: vi.fn(), locate: vi.fn() }));
vi.mock('node:child_process', async (importOriginal) => ({
  ...await importOriginal<typeof import('node:child_process')>(), spawn: mock.spawn, execFileSync: mock.execFileSync,
}));
vi.mock('./binLocator.js', () => ({ resolveBinary: mock.locate, augmentedEnv: () => ({ PATH: 'augmented' }) }));

const realPlatform = Object.getOwnPropertyDescriptor(process, 'platform')!;

/** 모듈이 실릴 때 OS 를 한 번 보므로, OS 를 갈아 끼운 뒤 새로 싣는다. */
async function load(platform: NodeJS.Platform): Promise<typeof import('./mediaTools.js')> {
  Object.defineProperty(process, 'platform', { ...realPlatform, value: platform });
  vi.resetModules();
  return import('./mediaTools.js');
}

/** 이름 → 경로. 없으면 못 찾은 것이다. */
let installed: Record<string, string>;
function installerExits(run: (child: EventEmitter) => void): void {
  mock.spawn.mockImplementation(() => {
    const child = Object.assign(new EventEmitter(), { stdout: new PassThrough(), stderr: new PassThrough() });
    queueMicrotask(() => run(child));
    return child;
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  installed = {};
  mock.locate.mockImplementation((name: string) => installed[name.replace(/\.exe$/, '')] ?? null);
  mock.execFileSync.mockReturnValue('ffmpeg version 7.1-full Copyright\nbuilt with gcc\n');
});
afterEach(() => { Object.defineProperty(process, 'platform', realPlatform); });

describe('detectMediaTools', () => {
  it.each([['win32', 'winget', 'ffmpeg.exe'], ['darwin', 'brew', 'ffmpeg'], ['linux', null, 'ffmpeg']] as const)(
    '%s: 그 OS 의 이름으로 찾고 설치 대행 수단을 밝힌다', async (platform, installer, name) => {
      const tools = await load(platform);
      expect(tools.detectMediaTools()).toMatchObject({ available: false, version: null, installer });
      expect(mock.locate).toHaveBeenCalledWith(name, expect.any(Array));
      expect(mock.execFileSync).not.toHaveBeenCalled();
    });

  it('한 번 본 결과를 기억하고, 버리거나 강제하면 다시 본다', async () => {
    const tools = await load('linux');
    tools.detectMediaTools();
    installed = { ffmpeg: '/usr/bin/ffmpeg' };
    expect(tools.detectMediaTools().available).toBe(false);
    expect(tools.detectMediaTools(true)).toMatchObject({ available: true, ffmpegPath: '/usr/bin/ffmpeg', version: '7.1-full' });
  });

  it('판올림을 못 읽어도 있다고 답한다', async () => {
    const tools = await load('linux');
    installed = { ffmpeg: '/usr/bin/ffmpeg' };
    mock.execFileSync.mockImplementation(() => { throw new Error('EACCES'); });
    expect(tools.detectMediaTools()).toMatchObject({ available: true, version: null });
  });
});

describe('installMediaTools', () => {
  it('설치 수단이 없는 OS 와 관리자가 없는 PC 는 아무것도 띄우지 않고 이유를 준다', async () => {
    expect(await (await load('linux')).installMediaTools()).toMatchObject({ ok: false, message: 'no-installer' });
    expect(await (await load('darwin')).installMediaTools()).toMatchObject({ ok: false, message: 'brew-not-found' });
    expect(await (await load('win32')).installMediaTools()).toMatchObject({ ok: false, message: 'winget-not-found' });
    expect(mock.spawn).not.toHaveBeenCalled();
  });

  it('찾은 경로로 띄우고 보강된 PATH 를 물려준다', async () => {
    installed = { brew: '/opt/homebrew/bin/brew' };
    installerExits((child) => { installed.ffmpeg = '/opt/homebrew/bin/ffmpeg'; child.emit('close', 0); });
    const result = await (await load('darwin')).installMediaTools();
    expect(result).toMatchObject({ ok: true, message: 'installed', info: { available: true } });
    expect(mock.spawn).toHaveBeenCalledWith('/opt/homebrew/bin/brew', ['install', 'ffmpeg'], expect.objectContaining({ env: { PATH: 'augmented' } }));
  });

  it('종료 코드가 0 이 아니어도 깔려 있으면 성공이고, 안 깔렸으면 코드를 준다', async () => {
    installed = { winget: 'C:\\winget.exe' };
    installerExits((child) => { installed.ffmpeg = 'C:\\ffmpeg.exe'; child.emit('close', 43); });
    expect(await (await load('win32')).installMediaTools()).toMatchObject({ ok: true, message: 'installed' });
    installed = { winget: 'C:\\winget.exe' };
    installerExits((child) => { child.emit('close', 43); });
    expect(await (await load('win32')).installMediaTools()).toMatchObject({ ok: false, message: 'exit 43' });
  });

  it('띄우다 실패하면 -1 로 답한다', async () => {
    installed = { brew: '/opt/homebrew/bin/brew' };
    installerExits((child) => { child.emit('error', new Error('EACCES')); });
    expect(await (await load('darwin')).installMediaTools()).toMatchObject({ ok: false, message: 'exit -1' });
  });
});
