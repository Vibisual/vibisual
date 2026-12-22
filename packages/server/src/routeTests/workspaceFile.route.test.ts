import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { WORKSPACE_FILE_MAX_BYTES, type WorkspaceFileContent } from '@vibisual/shared';
import { LARGE_JSON_BODY_LIMITS } from '../services/largeBodyParsers.js';
import { startIsolatedServer, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { openProject } from './routeFixtures.testHelpers.js';

const ROUTE = '/api/workspace-file';
let server: IsolatedServer;
let root: string;
let file: string;

beforeAll(async () => {
  server = await startIsolatedServer();
  root = server.sandbox.project;
  file = path.join(root, 'notes.txt');
  await openProject(server);
}, 120_000);
afterAll(() => server?.close(), 60_000);
beforeEach(() => { fs.writeFileSync(file, 'before\n'); });

const read = (rel: string) => server.request<WorkspaceFileContent>('GET', `${ROUTE}?root=${encodeURIComponent(root)}&path=${encodeURIComponent(rel)}`);
const save = (body: unknown) => server.request<{ error?: string; mtimeMs?: number; revision?: string; size?: number }>('PUT', ROUTE, body);

describe('saving a file from the editor over HTTP', () => {
  it('reads a file, saves it back and reports the new state', async () => {
    const opened = await read('notes.txt');
    expect(opened.status).toBe(200);
    expect(opened.body.text).toBe('before\n');

    const saved = await save({ root, path: 'notes.txt', text: 'after 한글\n', eol: 'lf', baseMtimeMs: opened.body.mtimeMs, baseRevision: opened.body.revision });
    expect(saved.status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).toBe('after 한글\n');
    expect((await read('notes.txt')).body.revision).toBe(saved.body.revision);
  });

  it('keeps CRLF files CRLF on every OS', async () => {
    fs.writeFileSync(file, 'one\r\ntwo\r\n');
    const opened = await read('notes.txt');
    expect(opened.body.eol).toBe('crlf');
    const saved = await save({ root, path: 'notes.txt', text: 'one\ntwo\nthree\n', eol: 'crlf', baseMtimeMs: opened.body.mtimeMs });
    expect(saved.status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).toBe('one\r\ntwo\r\nthree\r\n');
  });

  it('refuses to overwrite a file that changed on disk after it was opened, unless told to', async () => {
    const opened = await read('notes.txt');
    fs.writeFileSync(file, 'changed by an agent\n');
    fs.utimesSync(file, new Date(), new Date(Date.now() + 5_000));
    const refused = await save({ root, path: 'notes.txt', text: 'mine\n', baseMtimeMs: opened.body.mtimeMs });
    expect(refused.status).toBe(409);
    expect(refused.body.error).toBe('conflict');
    expect(fs.readFileSync(file, 'utf8')).toBe('changed by an agent\n');

    expect((await save({ root, path: 'notes.txt', text: 'mine\n', baseMtimeMs: 0 })).status).toBe(200);
    expect(fs.readFileSync(file, 'utf8')).toBe('mine\n');
  });

  it.each([
    ['no root', { path: 'notes.txt', text: 'x' }, 400],
    ['no path', { root: '$ROOT', text: 'x' }, 400],
    ['no text', { root: '$ROOT', path: 'notes.txt' }, 400],
    ['text that is not a string', { root: '$ROOT', path: 'notes.txt', text: { a: 1 } }, 400],
    ['a file that does not exist', { root: '$ROOT', path: 'missing.txt', text: 'x' }, 404],
    ['a folder', { root: '$ROOT', path: '.', text: 'x' }, 404],
    ['a path that climbs out of the project', { root: '$ROOT', path: '../outside.txt', text: 'x' }, 403],
    ['a root that is not an open project', { root: '$HOME', path: 'x.txt', text: 'x' }, 403],
  ])('refuses %s', async (_label, body, status) => {
    const outside = path.join(root, '..', 'outside.txt');
    fs.writeFileSync(outside, 'keep me\n');
    fs.writeFileSync(path.join(server.sandbox.home, 'x.txt'), 'keep me\n');
    const filled = JSON.parse(JSON.stringify(body), (_k, v: unknown) => (v === '$ROOT' ? root : v === '$HOME' ? server.sandbox.home : v)) as unknown;
    const reply = await save(filled);
    expect(reply.status).toBe(status);
    expect(reply.body.error).toBeTruthy();
    expect(fs.readFileSync(file, 'utf8')).toBe('before\n');
    expect(fs.readFileSync(outside, 'utf8')).toBe('keep me\n');
    expect(fs.readFileSync(path.join(server.sandbox.home, 'x.txt'), 'utf8')).toBe('keep me\n');
  });

  it('refuses a body that is not JSON', async () => {
    expect((await save('{"root": ')).status).toBe(400);
  });

  it('saves a file far larger than the default 100KB body limit', async () => {
    // 이스케이프로 전선 길이가 두 배가 되는 글 — 본문 상한이 디스크 상한의 두 배여야 하는 까닭이다.
    const text = '"\n'.repeat(WORKSPACE_FILE_MAX_BYTES / 2);
    expect(Buffer.byteLength(text)).toBe(WORKSPACE_FILE_MAX_BYTES);
    const saved = await save({ root, path: 'notes.txt', text, eol: 'lf', baseMtimeMs: 0 });
    expect(saved.status).toBe(200);
    expect(fs.statSync(file).size).toBe(WORKSPACE_FILE_MAX_BYTES);
  });

  it('refuses one byte over the disk limit and a body over the wire limit, leaving the file alone', async () => {
    const overDisk = await save({ root, path: 'notes.txt', text: 'a'.repeat(WORKSPACE_FILE_MAX_BYTES + 1), baseMtimeMs: 0 });
    expect(overDisk.status).toBe(413);
    expect(overDisk.body.error).toBe('too-large');

    const limit = LARGE_JSON_BODY_LIMITS[ROUTE]!;
    expect((await save({ root, path: 'notes.txt', text: 'a'.repeat(limit), baseMtimeMs: 0 })).status).toBe(413);
    expect(fs.readFileSync(file, 'utf8')).toBe('before\n');
  });
});
