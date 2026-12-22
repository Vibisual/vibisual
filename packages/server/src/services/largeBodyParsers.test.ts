import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Server } from 'node:http';
import { WORKSPACE_FILE_MAX_BYTES } from '@vibisual/shared';
import { LARGE_JSON_BODY_LIMITS, mountLargeBodyParsers } from './largeBodyParsers.js';
import { writeWorkspaceFile } from './workspaceFile.js';
import { readServerSource } from '../serverSource.testHelpers.js';

/** 편집창은 2MB 까지 고칠 수 있는데 저장은 100KB 에서 막히면 안 된다 — 실제 파서 순서로 앱을 세워 HTTP 로 잰다. */
let server: Server;
let base: string;
let dir: string;

beforeEach(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-large-body-'));
  fs.writeFileSync(path.join(dir, 'a.json'), 'old');
  const app = express();
  mountLargeBodyParsers(app);
  app.use(express.json());
  app.put('/api/workspace-file', (req: Request, res: Response) => {
    const out = writeWorkspaceFile(dir, 'a.json', (req.body as { text: string }).text, 'lf', 0);
    res.status(out.ok ? 200 : out.error === 'too-large' ? 413 : 500).json(out);
  });
  const echo = (req: Request, res: Response): void => { res.json({ length: (req.body as { text: string }).text.length }); };
  app.post('/api/commands/:id', echo);
  app.put('/api/agent-config/:id', echo);
  app.put('/api/user-defaults', echo);
  app.put('/api/session-loop/:a/:b', echo);
  app.post('/api/canvas/paste', echo);
  app.post('/api/elsewhere', echo);
  app.use((error: { status?: number }, _req: Request, res: Response, _next: NextFunction): void => {
    res.status(error.status ?? 500).json({ ok: false });
  });
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()); });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('port');
  base = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve, reject) => server.close((error) => (error ? reject(error) : resolve())));
  fs.rmSync(dir, { recursive: true, force: true });
});

const send = (method: string, url: string, text: string): Promise<globalThis.Response> =>
  fetch(base + url, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ text }) });
const onDisk = (): string => fs.readFileSync(path.join(dir, 'a.json'), 'utf8');

describe('파일 저장의 본문 상한', () => {
  it.each([['150KB', 150_000], ['1.9MB', 1_900_000]])('%s 를 저장한다', async (_name, size) => {
    const text = 'a'.repeat(size);
    expect((await send('PUT', '/api/workspace-file', text)).status).toBe(200);
    expect(onDisk()).toBe(text);
  });

  it.each([
    ['한글', '한글을 쓴 줄\n'],
    ['이모지', '🙂🚀'],
    ['JSON 에서 두 글자로 느는 글자', '"\\\n\t'],
  ])('상한 바로 아래의 %s 파일도 저장한다', async (_name, unit) => {
    const text = unit.repeat(Math.floor(WORKSPACE_FILE_MAX_BYTES / Buffer.byteLength(unit)));
    expect((await send('PUT', '/api/workspace-file', text)).status).toBe(200);
    expect(onDisk()).toBe(text);
  });

  it('상한을 넘으면 413 이고 원본이 남는다 — 라우트가 재는 크기와 파서가 막는 크기 모두', async () => {
    expect((await send('PUT', '/api/workspace-file', 'a'.repeat(WORKSPACE_FILE_MAX_BYTES + 1))).status).toBe(413);
    expect((await send('PUT', '/api/workspace-file', 'a'.repeat(LARGE_JSON_BODY_LIMITS['/api/workspace-file']! + 1))).status).toBe(413);
    expect(onDisk()).toBe('old');
  });
});

describe('사람이 쓴 긴 글이 실리는 다른 경로', () => {
  it.each([
    ['POST', '/api/commands/s1'],
    ['PUT', '/api/agent-config/a1'],
    ['PUT', '/api/user-defaults'],
    ['PUT', '/api/session-loop/a1/s1'],
    ['POST', '/api/canvas/paste'],
  ])('%s %s 는 300KB 를 받는다', async (method, url) => {
    const res = await send(method, url, '가'.repeat(100_000));
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ length: 100_000 });
  });

  it('적지 않은 경로는 전역 기본 상한 그대로다', async () => {
    expect((await send('POST', '/api/elsewhere', 'a'.repeat(150_000))).status).toBe(413);
  });
});

it('서버가 전역 파서보다 앞에 건다', () => {
  const source = readServerSource();
  const mounted = source.indexOf('mountLargeBodyParsers(app);');
  expect(mounted).toBeGreaterThan(-1);
  expect(mounted).toBeLessThan(source.indexOf('app.use(express.json());'));
});
