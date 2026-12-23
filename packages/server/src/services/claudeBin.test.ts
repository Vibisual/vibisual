import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

/**
 * §4 (앱 전용 엔진) ④ · (실행본이 사라지면 다시 찾는다) — 앱은 앱 전용 `claude` 하나만 쓰고, 그것이 도는 중에 바뀌거나 사라지면 따라간다.
 * 홈은 mock 없이 환경변수로 갈아 끼운다(`os.homedir()` 는 win `USERPROFILE`, POSIX `HOME` 을 먼저 본다) — 실제 파일시스템에서 "다른 설치본이 깔려 있다"와 "폴더가 사라졌다"를 재현한다.
 */

const IS_WIN = process.platform === 'win32';
const BIN_FILE = IS_WIN ? 'claude.exe' : 'claude';

type ClaudeBinModule = typeof import('./claudeBin.js');

let tmpHome: string;
let mod: ClaudeBinModule;
const ENV_KEYS = ['USERPROFILE', 'HOME', 'PATH', 'APPDATA'] as const;
let envBackup: Record<string, string | undefined>;

function writeBin(file: string): string {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '#!/bin/sh\nexit 0\n');
  if (!IS_WIN) fs.chmodSync(file, 0o755);
  return file;
}

const versionDir = (version: string): string => path.join(tmpHome, '.vibisual', 'cli-engines', 'claude', 'versions', version);
const makeManaged = (version: string): string => writeBin(path.join(versionDir(version), BIN_FILE));
const removeManaged = (version: string): void => fs.rmSync(versionDir(version), { recursive: true, force: true });

/** PC 에 흔히 깔려 있는 다른 Claude 전부 — VS Code 계열 확장 · 공식 네이티브 · npm 전역 · PATH. */
function plantOtherInstalls(): string[] {
  const extension = path.join('extensions', 'anthropic.claude-code-9.9.9-win32-x64', 'resources', 'native-binary', BIN_FILE);
  const onPath = path.join(tmpHome, 'pathbin', BIN_FILE);
  process.env['PATH'] = path.dirname(onPath);
  return [
    ...['.vscode', '.vscode-insiders', '.vscode-oss', '.vscode-server', '.cursor', '.windsurf'].map((ide) => path.join(tmpHome, ide, extension)),
    path.join(tmpHome, '.local', 'bin', BIN_FILE),
    path.join(tmpHome, '.claude', 'local', BIN_FILE),
    path.join(tmpHome, 'AppData', 'Roaming', 'npm', IS_WIN ? 'claude.cmd' : 'claude'),
    onPath,
  ].map(writeBin);
}

const enoent = (): Error => Object.assign(new Error('spawn x ENOENT'), { code: 'ENOENT' });

beforeEach(async () => {
  tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-claudebin-'));
  envBackup = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
  process.env['USERPROFILE'] = tmpHome;
  process.env['HOME'] = tmpHome;
  process.env['PATH'] = '';
  process.env['APPDATA'] = path.join(tmpHome, 'AppData', 'Roaming');

  // 모듈 상태(지연 캐시 · 알림 배선)를 매번 새로 세운다.
  vi.resetModules();
  mod = await import('./claudeBin.js');
});

afterEach(() => {
  vi.useRealTimers();
  for (const k of ENV_KEYS) {
    const v = envBackup[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  fs.rmSync(tmpHome, { recursive: true, force: true });
});

describe('resolveClaudeBin — 앱 전용만 쓴다', () => {
  it('다른 Claude 가 여럿 깔려 있어도 앱 전용이 없으면 "없음"이다', () => {
    const others = plantOtherInstalls();
    const bin = mod.resolveClaudeBin();
    expect(bin.source).toBe('unknown');
    expect(others).not.toContain(bin.binPath);
  });

  it('없을 때 돌려주는 경로는 맨 이름이 아니라 앱 전용 폴더 안의 없는 절대 경로다 — PATH 의 claude 가 대신 뜨지 않는다', () => {
    plantOtherInstalls();
    const { binPath } = mod.resolveClaudeBin();
    expect(path.isAbsolute(binPath)).toBe(true);
    expect(binPath.startsWith(path.join(tmpHome, '.vibisual', 'cli-engines', 'claude'))).toBe(true);
    expect(fs.existsSync(binPath)).toBe(false);
  });

  it('앱 전용이 있으면 더 새 판의 다른 설치본이 있어도 앱 전용을 쓴다', () => {
    plantOtherInstalls();
    const managed = makeManaged('2.1.310');
    expect(mod.resolveClaudeBin()).toEqual({ binPath: managed, source: 'managed' });
  });

  it('옛 설정 파일에 남은 직접 선택(claudeBinPath)은 따르지 않는다', () => {
    const [vscode] = plantOtherInstalls();
    fs.mkdirSync(path.join(tmpHome, '.vibisual'), { recursive: true });
    fs.writeFileSync(path.join(tmpHome, '.vibisual', 'user-defaults.json'), JSON.stringify({ claudeBinPath: vscode }));
    expect(mod.resolveClaudeBin().source).toBe('unknown');
    const managed = makeManaged('2.1.310');
    expect(mod.resolveClaudeBin()).toEqual({ binPath: managed, source: 'managed' });
  });
});

describe('getClaudeBin — 도는 중에 바뀌어도 따라간다', () => {
  it('실행본이 그대로면 같은 값을 계속 돌려준다(불필요한 재해석 ❌)', () => {
    const bin = makeManaged('2.1.310');
    const first = mod.getClaudeBin();
    expect(first.binPath).toBe(bin);
    expect(mod.getClaudeBin()).toBe(first); // 같은 객체 = 캐시 명중
  });

  it('쓰던 판이 사라지면 남은 앱 전용 판으로 옮겨 간다', () => {
    const older = makeManaged('2.1.305');
    makeManaged('2.1.310');
    mod.getClaudeBin();
    removeManaged('2.1.310');
    expect(mod.getClaudeBin()).toEqual({ binPath: older, source: 'managed' });
  });

  it('마지막 앱 전용 판까지 사라져도 다른 설치본으로 넘어가지 않는다', () => {
    plantOtherInstalls();
    makeManaged('2.1.310');
    mod.getClaudeBin();
    removeManaged('2.1.310');
    expect(mod.getClaudeBin().source).toBe('unknown');
  });

  it('없는 동안에는 간격을 두고 다시 찾아, 받기가 끝나면 재시작 없이 잡는다', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(1_000_000);
    const first = mod.getClaudeBin();
    expect(first.source).toBe('unknown');
    const managed = makeManaged('2.1.310');
    expect(mod.getClaudeBin()).toBe(first); // 간격 안에서는 매 호출 폴더를 훑지 않는다
    vi.setSystemTime(1_000_000 + 1_001);
    expect(mod.getClaudeBin()).toEqual({ binPath: managed, source: 'managed' });
  });
});

describe('noteClaudeSpawnFailure', () => {
  it('ENOENT 면 캐시를 버리고 true — 다음 호출이 새로 찾는다', () => {
    mod.getClaudeBin();
    const managed = makeManaged('2.1.310');
    expect(mod.noteClaudeSpawnFailure(enoent())).toBe(true);
    expect(mod.getClaudeBin()).toEqual({ binPath: managed, source: 'managed' });
  });

  it('ENOENT 가 아니면 false — 멀쩡한 캐시를 건드리지 않는다', () => {
    makeManaged('2.1.310');
    const first = mod.getClaudeBin();
    expect(mod.noteClaudeSpawnFailure(Object.assign(new Error('spawn EACCES'), { code: 'EACCES' }))).toBe(false);
    expect(mod.noteClaudeSpawnFailure(undefined)).toBe(false);
    expect(mod.getClaudeBin()).toBe(first);
  });

  it('쓸 판이 하나도 안 남았을 때만 알린다 — 설치 창이 뜨는 근거', () => {
    const missing = vi.fn();
    mod.setClaudeBinMissingListener(missing);
    makeManaged('2.1.310');
    mod.noteClaudeSpawnFailure(enoent());
    expect(missing).not.toHaveBeenCalled();
    removeManaged('2.1.310');
    mod.noteClaudeSpawnFailure(enoent());
    expect(missing).toHaveBeenCalledTimes(1);
  });
});
