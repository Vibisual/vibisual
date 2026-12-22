import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BubbleData } from '@vibisual/shared';
import { startIsolatedServer, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, openProject, readConfig } from './routeFixtures.testHelpers.js';

let server: IsolatedServer;

beforeAll(async () => {
  server = await startIsolatedServer();
  await openProject(server);
}, 120_000);
afterAll(() => server?.close(), 60_000);

const find = async (agentId: string): Promise<BubbleData | undefined> => (await server.snapshot()).agents.find((a) => a.id === agentId);
const toTrash = (...ids: string[]) => server.request<{ deleted: string[] }>('POST', '/api/bubbles/delete', { ids });

describe('agent trash over HTTP', () => {
  it('moves an agent to the trash and brings it back with its settings, by either id', async () => {
    const { agentId, sessionId } = await createAgent(server, 'trash-restore');
    await server.request('PUT', `/api/agent-config/${agentId}`, { ...(await readConfig(server, agentId)), rules: 'remember me' });
    for (const id of [agentId, sessionId]) {
      expect((await toTrash(agentId)).body.deleted).toEqual([agentId]);
      expect((await find(agentId))?.trashed).toBe(true);
      expect((await server.request('POST', '/api/trash/restore', { sessionId: id })).status).toBe(200);
      expect((await find(agentId))?.trashed).toBeFalsy();
    }
    expect((await readConfig(server, agentId)).rules).toBe('remember me');
  });

  it('deletes for good only what is in the trash, and it stays gone after a restart', async () => {
    const gone = await createAgent(server, 'trash-gone');
    const alive = await createAgent(server, 'trash-alive');
    expect((await server.request('DELETE', `/api/trash/agent/${alive.agentId}`)).status).toBe(404);
    await toTrash(gone.agentId);
    expect((await server.request('DELETE', `/api/trash/agent/${gone.sessionId}`)).status).toBe(200);
    expect((await server.request('POST', '/api/trash/restore', { sessionId: gone.sessionId })).status).toBe(404);

    await server.restart();
    expect(await find(gone.agentId)).toBeUndefined();
    expect((await find(alive.agentId))?.trashed).toBeFalsy();
  }, 60_000);

  it('empties the trash in one call and reports what was not there', async () => {
    const a = await createAgent(server, 'trash-many-a');
    const b = await createAgent(server, 'trash-many-b');
    const living = await createAgent(server, 'trash-many-living');
    await toTrash(a.agentId, b.agentId);
    const reply = await server.request<{ purged: string[]; missing: string[] }>('POST', '/api/trash/purge', { sessionIds: [a.agentId, b.sessionId, living.agentId, 'custom-none', '', 7] });
    expect(reply.status).toBe(200);
    expect(reply.body).toMatchObject({ purged: [a.agentId, b.sessionId], missing: [living.agentId, 'custom-none'] });
    expect(await find(living.agentId)).toBeDefined();
  });

  it.each([
    ['restore without an id', 'POST', '/api/trash/restore', {}, 400],
    ['restore with a number', 'POST', '/api/trash/restore', { sessionId: 3 }, 400],
    ['restore of an unknown agent', 'POST', '/api/trash/restore', { sessionId: 'custom-none' }, 404],
    ['delete of an unknown agent', 'DELETE', '/api/trash/agent/custom-none', undefined, 404],
    ['purge without a list', 'POST', '/api/trash/purge', {}, 400],
    ['purge of an empty list', 'POST', '/api/trash/purge', { sessionIds: [] }, 400],
    ['broken JSON', 'POST', '/api/trash/purge', '{"sessionIds":[', 400],
  ])('refuses %s', async (_label, method, route, body, status) => {
    expect((await server.request(method, route, body)).status).toBe(status);
  });

  it('refuses a body over the default limit without deleting anything', async () => {
    const { agentId } = await createAgent(server, 'trash-large');
    await toTrash(agentId);
    const sessionIds = [agentId, ...Array.from({ length: 10_000 }, (_, i) => `custom-none-${i}`)];
    expect((await server.request('POST', '/api/trash/purge', { sessionIds })).status).toBe(413);
    expect((await find(agentId))?.trashed).toBe(true);
  });
});
