import net from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { killTree } from './processTree.js';
import { findPortOwnerPids, isPortAlive, killByPort, killByPortDetailed, respawn } from './processChecker.js';

/** §7.11 — 셸로 띄운 서버를 포트로 찾아 나무째 끈다. 실제 프로세스로 본다. */
const started: ChildProcess[] = [];
let dir = '';

beforeEach(() => { dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vib respawn-'))); });
afterEach(async () => {
  for (const child of started.splice(0)) killTree(child.pid);
  await vi.waitFor(() => { fs.rmSync(dir, { recursive: true, force: true }); }, { timeout: 10_000, interval: 100 });
});

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as net.AddressInfo;
      server.close(() => resolve(port));
    });
  });
}

function start(command: string, cwd?: string): ChildProcess {
  const child = respawn(command, cwd);
  if (!child) throw new Error('respawn returned null');
  started.push(child);
  return child;
}

describe('respawn', () => {
  it('따옴표와 빈칸이 든 명령을 그대로 돌리고, 준 폴더에서 돈다', async () => {
    fs.writeFileSync(path.join(dir, 'where.js'), 'require("fs").writeFileSync(process.argv[2], process.cwd());');
    start(`"${process.execPath}" where.js "out file.txt"`, dir);
    const written = path.join(dir, 'out file.txt');
    await vi.waitFor(() => expect(fs.readFileSync(written, 'utf8')).not.toBe(''), { timeout: 20_000, interval: 50 });
    expect(fs.realpathSync(fs.readFileSync(written, 'utf8'))).toBe(dir);
  }, 30_000);

  it('없는 폴더나 없는 명령이어도 부른 쪽을 쓰러뜨리지 않는다', async () => {
    const missing = start(`"${process.execPath}" -v`, path.join(dir, 'missing'));
    const unknown = start('vibisual-no-such-command-here');
    const ended = (child: ChildProcess): Promise<string> => new Promise((resolve) => {
      child.once('error', () => resolve('error'));
      child.once('exit', (code) => resolve(code === 0 ? 'ok' : 'failed'));
    });
    expect(await Promise.all([ended(missing), ended(unknown)])).toEqual(['error', 'failed']);
  }, 30_000);

  it('셸 밑에서 도는 서버를 포트로 찾아 끈다', async () => {
    const port = await freePort();
    fs.writeFileSync(path.join(dir, 'server.js'), 'require("http").createServer((q,s)=>s.end("ok")).listen(+process.argv[2],"127.0.0.1");');
    start(`"${process.execPath}" server.js ${port}`, dir);
    await vi.waitFor(async () => expect(await isPortAlive(port)).toBe(true), { timeout: 20_000, interval: 100 });
    expect(await killByPort(port)).toBe(true);
    await vi.waitFor(async () => expect(await isPortAlive(port)).toBe(false), { timeout: 20_000, interval: 100 });
    expect(await killByPortDetailed(port)).toMatchObject({ killed: false, outcome: 'not-listening', pids: [] });
  }, 60_000);
});

describe('killByPortDetailed — 우리 자신', () => {
  it('이 프로세스가 쥔 포트는 끄지 않는다', async () => {
    const server = net.createServer();
    const port = await new Promise<number>((resolve) => {
      server.listen(0, '127.0.0.1', () => resolve((server.address() as net.AddressInfo).port));
    });
    try {
      expect((await findPortOwnerPids(port)).pids).toEqual([process.pid]);
      expect(await killByPortDetailed(port)).toMatchObject({ killed: false, outcome: 'self', pids: [process.pid] });
      expect(await isPortAlive(port)).toBe(true);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  }, 30_000);
});
