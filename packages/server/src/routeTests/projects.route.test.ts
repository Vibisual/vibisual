import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE, type AppState } from '@vibisual/shared';
import { samePath } from '../services/pathKey.js';
import { startIsolatedServer, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, openProject } from './routeFixtures.testHelpers.js';

let server: IsolatedServer;

beforeAll(async () => { server = await startIsolatedServer(); }, 120_000);
afterAll(() => server?.close(), 60_000);

const makeFolder = (name: string): string => {
  const dir = path.join(server.sandbox.root, 'workspace', name);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
};
const open = (body: unknown, headers?: Record<string, string>) =>
  server.request<{ project?: { name: string; path: string }; displayName?: string; error?: string }>('POST', '/api/projects/open-path', body, headers);
const openPaths = async (): Promise<string[]> => (await server.request<AppState>('GET', '/api/app-state')).body.openProjects;
const isOpen = async (dir: string): Promise<boolean> => (await openPaths()).some((p) => samePath(p, dir));

describe('opening a project over HTTP', () => {
  it('starts with no project and refuses to make an agent until one is open', async () => {
    expect(await openPaths()).toEqual([]);
    const refused = await server.request('POST', '/api/create-custom-agent', { label: 'too early' });
    expect(refused.status).toBeGreaterThanOrEqual(400);
    expect(refused.status).toBeLessThan(500);
  });

  it('opens exactly the chosen folder, once, with a trailing separator or not', async () => {
    const dir = makeFolder('한글 folder (1)');
    const first = await open({ path: dir });
    expect(first.status).toBe(200);
    expect(first.body.project?.name).toBe('한글 folder (1)');
    expect(samePath(first.body.project!.path, dir)).toBe(true);
    expect((await open({ path: `${dir}${path.sep}` })).status).toBe(200);
    expect((await openPaths()).filter((p) => samePath(p, dir))).toHaveLength(1);
  });

  it('gives two folders with the same name two tabs', async () => {
    const a = await open({ path: makeFolder(path.join('team-a', 'app')) });
    const b = await open({ path: makeFolder(path.join('team-b', 'app')) });
    expect(a.body.displayName).toBe('app');
    expect(b.body.displayName).toMatch(/^app .*team-b/);
    expect(samePath(a.body.project!.path, b.body.project!.path)).toBe(false);
  });

  it('refuses paths that are missing, relative, not a folder or not a string', async () => {
    const before = await openPaths();
    const file = path.join(makeFolder('has-a-file'), 'file.txt');
    fs.writeFileSync(file, '');
    expect((await open({})).status).toBe(400);
    expect((await open({ path: 7 })).status).toBe(400);
    expect((await open({ path: 'relative/folder' })).status).toBe(400);
    expect((await open('{"path":')).status).toBe(400);
    expect((await open({ path: path.join(server.sandbox.root, 'nowhere') })).status).toBe(404);
    expect((await open({ path: file })).status).toBe(404);
    expect(await openPaths()).toEqual(before);
  });

  it('does not let the agent-facing listener open folders', async () => {
    const dir = makeFolder('not-for-agents');
    expect((await open({ path: dir }, { [LOOPBACK_INGRESS_HEADER]: LOOPBACK_INGRESS_VALUE })).status).toBe(403);
    expect(await isOpen(dir)).toBe(false);
  });

  it('refuses a body over the default limit', async () => {
    expect((await open({ path: path.join(server.sandbox.root, 'a'.repeat(200_000)) })).status).toBe(413);
  });

  it('closes a tab, remembers it across a restart and reopens it with its agents', async () => {
    const dir = makeFolder('close-and-reopen');
    const project = await openProject(server, dir);
    const reply = await server.request<{ agent: { id: string } }>('POST', '/api/create-custom-agent', { label: 'kept', project: project.name });
    const agentId = reply.body.agent.id;
    expect((await server.request('DELETE', `/api/projects/${encodeURIComponent(project.path)}`)).status).toBe(200);
    expect(await isOpen(dir)).toBe(false);
    expect((await server.request('DELETE', '/api/projects/no-such-project')).status).toBe(404);

    await server.restart();
    expect(await isOpen(dir)).toBe(false);
    expect((await server.request('POST', '/api/closed-tabs/reopen', {})).status).toBe(200);
    expect(await isOpen(dir)).toBe(true);
    expect((await server.snapshot()).agents.map((a) => a.id)).toContain(agentId);
  }, 60_000);

  it('saves inside the project folder it opened', async () => {
    const dir = makeFolder('saved-here');
    await openProject(server, dir);
    await createAgent(server, 'saved');
    // 워커가 죽으면 서버는 조용히 동기 저장으로 물러난다 — 그러면 이 시험들이 앱과 다른 길을 보는 셈이다.
    expect(await server.flush()).toEqual({ asyncWrites: true, unsaved: 0 });
    expect(fs.existsSync(path.join(dir, '.vibisual'))).toBe(true);
  });
});
