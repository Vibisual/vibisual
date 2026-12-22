import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SANDBOX_GUARD_ENV, guardedExecArgv, privateRootsOf, removeTempDir, startIsolatedServer, toolDirs, type SandboxGuardConfig, type SandboxGuardEntry } from './isolatedServer.testHelpers.js';

/**
 * 울타리가 정말 막는지 — 여기가 조용히 무력해지면 경로 시험이 개발자의 실제 설정을 건드려도 아무도 모른다.
 * "실제 사용자 폴더" 자리에도 임시 폴더를 세워, 울타리가 고장 나도 진짜 홈에는 닿지 않는다.
 */
let base: string;
let config: SandboxGuardConfig;
let secret: string;

beforeAll(() => {
  base = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), 'vib-guard-'));
  const root = path.join(base, 'sandbox');
  const home = path.join(base, 'real-home', '.claude');
  fs.mkdirSync(root, { recursive: true });
  fs.mkdirSync(home, { recursive: true });
  secret = path.join(home, 'settings.json');
  fs.writeFileSync(secret, 'original');
  config = { root, privateRoots: [home], readable: [], logFile: path.join(root, 'guard.jsonl') };
});
afterAll(async () => { expect(await removeTempDir(base)).toBeNull(); }, 60_000);

/** 울타리 안에서 코드 조각을 돌리고 (표준 출력, 적힌 줄)을 돌려준다. */
function runInside(code: string, ...args: string[]): { out: string; log: SandboxGuardEntry[] } {
  fs.rmSync(config.logFile, { force: true });
  // `-e` 로 넘기지 않는다 — 워커가 그 인자까지 물려받아 서버와 다른 모양으로 뜬다.
  const script = path.join(config.root, 'snippet.mjs');
  fs.writeFileSync(script, code);
  const run = spawnSync(process.execPath, [...guardedExecArgv(), script, ...args], {
    cwd: config.root, encoding: 'utf8', windowsHide: true,
    env: { ...process.env, NODE_OPTIONS: '', TEMP: config.root, TMP: config.root, TMPDIR: config.root, [SANDBOX_GUARD_ENV]: JSON.stringify(config) },
  });
  if (run.status !== 0) throw new Error(`status=${run.status} signal=${run.signal} ${String(run.error)}\n${run.stdout}\n${run.stderr}`);
  const log = fs.existsSync(config.logFile)
    ? fs.readFileSync(config.logFile, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l) as SandboxGuardEntry) : [];
  return { out: run.stdout.trim(), log };
}
const violations = (log: SandboxGuardEntry[]): string[] => log.filter((e) => e.kind === 'violation').map((e) => e.what);
/** 조각 안에서 쓰는 도우미 — 결과를 `ok` 또는 오류 코드 한 줄로 적는다. */
const TRY = `const tryIt = async (f) => { try { await f(); console.log('ok'); } catch (e) { console.log(e.code ?? e.message); } };`;

describe('test sandbox guard', () => {
  it('lets the process work inside its sandbox', () => {
    const { out, log } = runInside(`import fs, { writeFileSync } from 'node:fs'; import { mkdir, rename } from 'node:fs/promises'; ${TRY}
      await tryIt(() => writeFileSync('a.txt', '1'));
      await tryIt(() => mkdir('deep/er', { recursive: true }));
      await tryIt(() => rename('a.txt', 'deep/a.txt'));
      await tryIt(() => { if (fs.readFileSync('deep/a.txt', 'utf8') !== '1') throw new Error('bad'); });
      await tryIt(() => fs.rmSync('deep', { recursive: true }));`);
    expect(out.split(/\r?\n/)).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    expect(log).toEqual([]);
  });

  it('blocks and records every way to write outside', () => {
    const { out, log } = runInside(`import fs, { writeFileSync } from 'node:fs'; import { writeFile } from 'node:fs/promises'; ${TRY}
      const target = process.argv[2];
      await tryIt(() => writeFileSync(target, 'x'));
      await tryIt(() => writeFile(target, 'x'));
      await tryIt(() => new Promise((ok, no) => fs.appendFile(target, 'x', (e) => (e ? no(e) : ok()))));
      await tryIt(() => fs.closeSync(fs.openSync(target, 'r+')));
      await tryIt(() => { fs.writeFileSync('mine.txt', 'x'); fs.renameSync('mine.txt', target); });
      await tryIt(() => fs.unlinkSync(target));
      await tryIt(() => fs.createWriteStream(target));`, secret);
    expect(out.split(/\r?\n/)).toEqual(Array.from({ length: 7 }, () => 'ENOENT'));
    expect(violations(log)).toEqual(['write writeFile', 'write writeFile', 'write appendFile', 'write open', 'write rename', 'write unlink', 'write createWriteStream']);
    expect(fs.readFileSync(secret, 'utf8')).toBe('original');
  });

  it('hides the private folders from reads', () => {
    const { out, log } = runInside(`import fs from 'node:fs'; import { readFile } from 'node:fs/promises'; ${TRY}
      const target = process.argv[2];
      console.log(fs.existsSync(target), fs.statSync(target, { throwIfNoEntry: false }));
      await tryIt(() => readFile(target));
      await tryIt(() => fs.readdirSync(target + '/..'));`, secret);
    expect(out.split(/\r?\n/)).toEqual(['false undefined', 'ENOENT', 'ENOENT']);
    expect(violations(log)).toEqual(['read exists', 'read stat', 'read readFile', 'read readdir']);
  });

  it('follows links that lead out of the sandbox', () => {
    fs.symlinkSync(path.dirname(secret), path.join(config.root, 'link'), 'junction');
    const { out, log } = runInside(`import fs from 'node:fs'; ${TRY} await tryIt(() => fs.writeFileSync('link/new.json', 'x'));`);
    expect(out).toBe('ENOENT');
    expect(violations(log)).toEqual(['write writeFile']);
    expect(fs.existsSync(path.join(path.dirname(secret), 'new.json'))).toBe(false);
  });

  it('guards worker threads too', () => {
    const { log } = runInside(`import { Worker } from 'node:worker_threads';
      const w = new Worker("try { require('node:fs').writeFileSync(require('node:worker_threads').workerData, 'x') } catch {}", { eval: true, workerData: process.argv[2] });
      await new Promise((r) => w.once('exit', r));`, secret);
    expect(violations(log)).toEqual(['write writeFile']);
    expect(fs.readFileSync(secret, 'utf8')).toBe('original');
  });

  it('refuses to kill a process it did not start, but may stop its own child', async () => {
    const bystander = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore', windowsHide: true });
    try {
      const { out, log } = runInside(`import cp from 'node:child_process'; ${TRY}
        const pid = Number(process.argv[2]);
        await tryIt(() => process.kill(pid));
        await tryIt(() => process.kill(pid, 0));
        await tryIt(() => new Promise((ok, no) => cp.execFile('taskkill', ['/PID', String(pid), '/T', '/F'], (e) => (e ? no(e) : ok()))));
        await tryIt(() => cp.execSync('kill -9 ' + pid));
        const own = cp.spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
        const gone = new Promise((r) => own.once('exit', r));
        await tryIt(() => process.kill(own.pid));
        await gone;`, String(bystander.pid));
      expect(out.split(/\r?\n/)).toEqual(['ESRCH', 'ok', 'ENOENT', 'ENOENT', 'ok']);
      expect(violations(log)).toEqual(['kill', 'spawn', 'spawn']);
      expect(bystander.exitCode).toBeNull();
      expect(() => process.kill(bystander.pid!, 0)).not.toThrow();
    } finally {
      bystander.kill();
    }
  });

  it('refuses real engines and desktop windows', () => {
    const { out, log } = runInside(`import cp from 'node:child_process'; ${TRY}
      const run = (file, args) => new Promise((ok, no) => cp.execFile(file, args, (e) => (e ? no(e) : ok())));
      await tryIt(() => run(process.argv[2], ['--version']));
      await tryIt(() => run('explorer', ['.']));
      await tryIt(() => run('xdg-open', ['.']));
      await tryIt(() => run('powershell', ['-STA', '-Command', 'x']));
      console.log(cp.spawnSync(process.argv[2], ['--version']).error?.code);`, path.join(path.dirname(secret), 'bin', 'claude.exe'));
    expect(out.split(/\r?\n/)).toEqual(['ENOENT', 'ENOENT', 'ENOENT', 'ENOENT', 'ENOENT']);
    expect(violations(log)).toEqual(['spawn', 'spawn', 'spawn', 'spawn', 'spawn']);
  });

  it('cuts the internet but not loopback', () => {
    const { out, log } = runInside(`import net from 'node:net'; ${TRY}
      const dial = (o) => new Promise((ok, no) => { const s = net.connect(o); s.once('error', no); s.once('connect', () => { s.destroy(); ok(); }); });
      await tryIt(() => dial({ host: 'example.invalid', port: 443 }));
      await tryIt(() => fetch('https://example.invalid/').catch((e) => { throw e.cause; }));
      const srv = net.createServer().listen(0, '127.0.0.1');
      await new Promise((r) => srv.once('listening', r));
      await tryIt(() => dial({ host: '127.0.0.1', port: srv.address().port }));
      srv.close();`);
    expect(out.split(/\r?\n/)).toEqual(['ECONNREFUSED', 'ECONNREFUSED', 'ok']);
    expect(log.map((e) => e.kind)).toEqual(['network', 'network']);
  });
});

describe('the isolated server as a whole', () => {
  it('fails the test when a route reaches for the real profile, even though the reach was blocked', async () => {
    const server = await startIsolatedServer();
    const real = path.join(os.homedir(), '.claude', 'settings.json');
    const reply = await server.request('GET', `/api/external-path?path=${encodeURIComponent(real)}`);
    expect(reply.status).toBe(404);
    await expect(server.close()).rejects.toThrow(/reached outside its sandbox/);
    expect(fs.existsSync(server.sandbox.root)).toBe(false);
  }, 120_000);
});

describe('removing the temp folder', () => {
  it('keeps trying while a finished process still holds it', async () => {
    let busy = 2;
    const rm = async (): Promise<void> => { if (busy-- > 0) throw new Error('EBUSY'); };
    expect(await removeTempDir('unused', { rm })).toBeNull();
  });

  it('reports a folder it could not remove instead of throwing over the real failure', async () => {
    const rm = async (): Promise<void> => { throw new Error('EBUSY: resource busy'); };
    expect(await removeTempDir('unused', { rm, timeoutMs: 0 })).toBe('temp folder could not be removed: EBUSY: resource busy');
  });

  it('waits for a process whose working folder is inside', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vib-guard-held-'));
    const holder = spawn(process.execPath, ['-e', 'console.log("in"); setTimeout(() => {}, 1500)'], { cwd: dir, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
    await new Promise((resolve) => holder.stdout.once('data', resolve));
    expect(await removeTempDir(dir)).toBeNull();
    expect(fs.existsSync(dir)).toBe(false);
  }, 60_000);
});

describe('what the isolated server may see', () => {
  it('puts only git and system tools on PATH', () => {
    expect(toolDirs('win32', { Path: 'C:\\Profiles\\u\\AppData\\Roaming\\npm;C:\\Program Files\\Git\\cmd', SystemRoot: 'C:\\Windows' }, (f) => f === 'C:\\Program Files\\Git\\cmd\\git.exe')).toEqual([
      'C:\\Program Files\\Git\\cmd', 'C:\\Windows\\System32', 'C:\\Windows', 'C:\\Windows\\System32\\Wbem', 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0',
    ]);
    expect(toolDirs('darwin', { PATH: '/Profiles/u/.local/bin:/opt/homebrew/bin' }, (f) => f === '/opt/homebrew/bin/git')).toEqual(['/opt/homebrew/bin', '/usr/bin', '/bin', '/usr/sbin', '/sbin']);
    expect(toolDirs('linux', { PATH: '/profiles/u/.local/bin:/usr/bin' }, (f) => f === '/usr/bin/git')).toEqual(['/usr/bin', '/bin', '/usr/sbin', '/sbin']);
  });

  it('names the real profile folders on each OS, but never the parent of the temp folder', () => {
    const win = privateRootsOf('win32', 'C:\\Profiles\\u', { APPDATA: 'C:\\Profiles\\u\\AppData\\Roaming', LOCALAPPDATA: 'C:\\Profiles\\u\\AppData\\Local', CLAUDE_CONFIG_DIR: 'D:\\claude' }, ['Temp', 'Programs']);
    expect(win).toEqual(expect.arrayContaining(['C:\\Profiles\\u\\.claude', 'C:\\Profiles\\u\\.vibisual', 'C:\\Profiles\\u\\AppData\\Roaming', 'C:\\Profiles\\u\\AppData\\Local\\Programs', 'D:\\claude']));
    expect(win).not.toEqual(expect.arrayContaining(['C:\\Profiles\\u\\AppData\\Local\\Temp']));
    expect(win).not.toEqual(expect.arrayContaining(['C:\\Profiles\\u\\AppData\\Local']));
    expect(privateRootsOf('darwin', '/Profiles/u', {}, [])).toEqual(expect.arrayContaining(['/Profiles/u/.claude', '/Profiles/u/Library/Application Support']));
    const linux = privateRootsOf('linux', '/profiles/u', { XDG_CONFIG_HOME: '/profiles/u/cfg' }, []);
    expect(linux).toEqual(expect.arrayContaining(['/profiles/u/.codex', '/profiles/u/.config', '/profiles/u/cfg']));
    expect(linux).not.toContain('/profiles/u');
  });
});
