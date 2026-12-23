/**
 * §3.7 — 본문 없는 요청의 처리기가 동기로 끝나며 창에 방송해도 응답이 온다.
 * Electron 의 `webContents.send` 는 처리 도중 마이크로태스크를 돌린다 — V8 의 같은 동작을 불러 창 없이 재현한다.
 */
import { readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { setFlagsFromString } from 'node:v8';
import { describe, expect, it } from 'vitest';
import { inject, type InjectOptions, type Response } from 'light-my-request';
import { dispatchInProcess } from './inProcessDispatch';

setFlagsFromString('--allow-natives-syntax');
const runMicrotasksNow = new Function('%PerformMicrotaskCheckpoint()') as () => void;

/** ipcMain 처리기처럼 새 틱에서 부른다 — 시험 본문은 이미 마이크로태스크 안이라 순서가 달라진다. */
function fromFreshTick<T>(run: () => Promise<T>): Promise<T> {
  return new Promise((resolve, reject) => { setImmediate(() => { run().then(resolve, reject); }); });
}

async function readBody(response: Response): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of response.stream()) chunks.push(Buffer.from(chunk as Uint8Array));
  return Buffer.concat(chunks).toString('utf8');
}

function broadcastingRoute(): { readonly calls: () => number; readonly handle: (req: IncomingMessage, res: ServerResponse) => void } {
  let calls = 0;
  return {
    calls: () => calls,
    handle: (_req, res) => {
      calls += 1;
      runMicrotasksNow();
      res.setHeader('content-type', 'application/json');
      res.end('{"ok":true,"trashed":true}');
    },
  };
}

const DELETE_BUBBLE: InjectOptions = { method: 'DELETE', url: '/api/bubble/agent-1', payloadAsStream: true };

describe('dispatchInProcess', () => {
  it('returns the reply of a bodyless request whose handler broadcasts before answering', async () => {
    const route = broadcastingRoute();
    const body = await fromFreshTick(async () => readBody(await dispatchInProcess(route.handle, DELETE_BUBBLE)));
    expect(body).toBe('{"ok":true,"trashed":true}');
    expect(route.calls()).toBe(1);
  });

  it('reproduces the lost reply when the library promise form is awaited directly', async () => {
    const route = broadcastingRoute();
    await expect(fromFreshTick(async () => { await inject(route.handle, DELETE_BUBBLE); })).rejects.toThrow('already been invoked');
    expect(route.calls()).toBe(1);
  });

  it('rejects when the handler throws or the reply is cut off', async () => {
    await expect(dispatchInProcess(() => { throw new Error('boom'); }, DELETE_BUBBLE)).rejects.toThrow('boom');
    await expect(dispatchInProcess((_req, res) => { res.destroy(); }, DELETE_BUBBLE)).rejects.toThrow('response destroyed before completion');
  });

  it('is the only place in main that calls the library', () => {
    const files = readdirSync(__dirname, { recursive: true, encoding: 'utf8' })
      .filter((file) => file.endsWith('.ts') && !file.endsWith('.test.ts') && !file.endsWith('inProcessDispatch.ts'));
    expect(files.length).toBeGreaterThan(50);
    const direct = files.filter((file) => {
      const source = readFileSync(join(__dirname, file), 'utf8');
      return [...source.matchAll(/^import (?!type\b)(.*) from 'light-my-request'/gm)]
        .some(([, names = '']) => names.replace(/[{}]/g, '').split(',').some((name) => name.trim() !== '' && !name.trim().startsWith('type ')));
    });
    expect(direct).toEqual([]);
  });
});
