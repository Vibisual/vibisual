import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { PlayBubble } from '@vibisual/shared';

import { createPlayRunner, type PlayRunner } from './playRunner.js';

/**
 * §5.14 — 실제 프로세스로 "우리가 띄운 것만 끈다"를 이 OS 에서 잰다. 남의 서버는 이 시험이 직접 띄운 자식이다.
 * 서버는 시작할 때 표식 파일을 남긴다 — 명령이 정말 실행되지 않았는지를 그것으로 본다.
 */
const SERVER_SOURCE = `
const http = require('node:http');
const fs = require('node:fs');
const [, , port, host, marker] = process.argv;
if (marker) fs.writeFileSync(marker, String(process.pid));
http.createServer((q, s) => s.end('ok')).listen(Number(port), host);
`;

let dir: string;
let script: string;
let runner: PlayRunner;
const others: ChildProcess[] = [];

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'play runner '));
  script = path.join(dir, 'server.cjs');
  fs.writeFileSync(script, SERVER_SOURCE);
  runner = createPlayRunner();
});

afterEach(async () => {
  await runner.stopAllPlays();
  await Promise.all(others.splice(0).map((c) => new Promise<void>((resolve) => {
    if (c.exitCode !== null || c.signalCode !== null) { resolve(); return; }
    c.once('exit', () => { resolve(); });
    c.kill();
  })));
  fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
});

function connects(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect(port, host);
    socket.once('connect', () => { socket.destroy(); resolve(true); });
    socket.once('error', () => { resolve(false); });
  });
}

async function until(check: () => Promise<boolean> | boolean, ms = 10_000): Promise<void> {
  const deadline = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > deadline) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 50));
  }
}

function freePort(host = '127.0.0.1'): Promise<number | null> {
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once('error', () => { resolve(null); });
    srv.listen(0, host, () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : null;
      srv.close(() => { resolve(port); });
    });
  });
}

async function startOther(port: number, host = '127.0.0.1'): Promise<ChildProcess> {
  const child = spawn(process.execPath, [script, String(port), host], { stdio: 'ignore', windowsHide: true });
  others.push(child);
  await until(() => connects(port, host));
  return child;
}

function bubble(port: number, marker: string): PlayBubble {
  return {
    id: `play-live-${port}`,
    projectName: 'live',
    x: 0, y: 0, width: 156, height: 100,
    status: 'idle',
    createdAt: 0,
    updatedAt: 0,
    recipe: {
      kind: 'command',
      command: `"${process.execPath}" "${script}" {port} 127.0.0.1 "${marker}"`,
      cwd: dir,
      port,
      source: 'user',
    },
  };
}

describe('실제 프로세스 — 플레이 버블이 끄는 범위', () => {
  it('먼저 떠 있던 서버에는 연결만 하고, 끄기와 앱 종료 뒤에도 살아 있다', async () => {
    const port = (await freePort())!;
    const other = await startOther(port);
    const marker = path.join(dir, 'ran');
    const b = bubble(port, marker);

    const outcome = await runner.startPlay(b);
    expect(outcome).toMatchObject({ ok: true, port, attached: true });
    expect(fs.existsSync(marker)).toBe(false);

    await runner.stopPlay(b);
    await runner.startPlay(b);
    await runner.stopAllPlays();
    expect(other.exitCode).toBeNull();
    expect(await connects(port, '127.0.0.1')).toBe(true);
  }, 30_000);

  it('우리가 띄운 서버는 끄면 내려가고, 같은 포트를 다른 주소로 잡은 서버는 남는다', async () => {
    const port = await freePort('::1');
    if (port === null) return; // IPv6 루프백이 없는 기기
    const marker = path.join(dir, 'ran');
    const b = bubble(port, marker);
    const outcome = await runner.startPlay(b);
    expect(outcome).toMatchObject({ ok: true, port });
    expect(outcome.attached).toBeUndefined();
    expect(fs.existsSync(marker)).toBe(true);

    const other = await startOther(port, '::1');
    await runner.stopAllPlays();
    await until(async () => !(await connects(port, '127.0.0.1')));
    expect(other.exitCode).toBeNull();
    expect(await connects(port, '::1')).toBe(true);
  }, 30_000);

  it('우리 서버가 죽은 자리에 뜬 서버는 연결만 한 것으로 바뀌고 끄기에도 살아 있다', async () => {
    const port = (await freePort())!;
    const marker = path.join(dir, 'ran');
    const b = bubble(port, marker);
    expect((await runner.startPlay(b)).attached).toBeUndefined();
    Object.assign(b, { status: 'running', port });
    expect(await runner.checkPlay(b)).toBe('owned');

    process.kill(Number(fs.readFileSync(marker, 'utf8')), 'SIGKILL');
    await until(async () => !(await connects(port, '127.0.0.1')));
    const other = await startOther(port);

    expect(await runner.checkPlay(b)).toBe('attached');
    await runner.stopPlay(b);
    await runner.stopAllPlays();
    expect(other.exitCode).toBeNull();
    expect(await connects(port, '127.0.0.1')).toBe(true);
  }, 30_000);

  it('셸이 서버만 남기고 먼저 끝나는 명령도 우리 것으로 알고 끈다', async () => {
    const port = (await freePort())!;
    const marker = path.join(dir, 'ran');
    const b = bubble(port, marker);
    const direct = b.recipe!.command!;
    b.recipe = { ...b.recipe!, command: process.platform === 'win32' ? `start "" /b ${direct}` : `${direct} &` };
    expect((await runner.startPlay(b)).attached).toBeUndefined();
    Object.assign(b, { status: 'running', port });
    expect(await runner.checkPlay(b)).toBe('owned');

    await runner.stopPlay(b);
    await until(async () => !(await connects(port, '127.0.0.1')));
  }, 60_000);
});
