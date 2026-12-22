import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SESSION_LOOP_COMMAND_MAX, SESSION_LOOP_MAX_ITERATIONS, type SessionLoop } from '@vibisual/shared';
import { LARGE_JSON_BODY_LIMITS } from '../services/largeBodyParsers.js';
import { startIsolatedServer, waitFor, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, createSession, openProject } from './routeFixtures.testHelpers.js';

let server: IsolatedServer;
let agentId: string;

beforeAll(async () => {
  server = await startIsolatedServer();
  await openProject(server);
  ({ agentId } = await createAgent(server, 'loop-agent'));
}, 120_000);
afterAll(() => server?.close(), 60_000);

const put = (subId: string, body: unknown, owner = agentId) =>
  server.request<{ ok?: boolean; loop?: SessionLoop; error?: string }>('PUT', `/api/session-loop/${owner}/${subId}`, body);
const stored = async (subId: string): Promise<SessionLoop | undefined> => (await server.snapshot()).sessionLoops?.[subId];

describe('repeat runs over HTTP', () => {
  it('stores a loop without starting it', async () => {
    const subId = await createSession(server, agentId);
    const reply = await put(subId, { command: '  check the build  ', mode: 'count', total: 3, intervalMs: 1500, contextMode: 'clear', maxTokens: 9000, progressFile: '.\\notes\\progress.md', enabled: false });
    expect(reply.status).toBe(200);
    expect(await stored(subId)).toMatchObject({
      command: 'check the build', mode: 'count', total: 3, intervalMs: 1500, contextMode: 'clear', maxTokens: 9000,
      progressFile: 'notes/progress.md', enabled: false, status: 'idle', completed: 0,
    });
    expect(server.engineCalls().filter((c) => c['kind'] === 'turn' && String(c['promptTail']).includes('check the build'))).toEqual([]);
  });

  it('runs the asked number of rounds and stops by itself', async () => {
    const subId = await createSession(server, agentId);
    expect((await put(subId, { command: 'loop-round-marker', mode: 'count', total: 2, intervalMs: 0 })).status).toBe(200);
    const done = await waitFor('the loop to finish', async () => {
      const loop = await stored(subId);
      return loop && !loop.enabled ? loop : undefined;
    }, 60_000);
    expect(done).toMatchObject({ completed: 2, status: 'done' });
    expect(server.engineCalls().filter((c) => c['kind'] === 'turn' && String(c['promptTail']).includes('loop-round-marker'))).toHaveLength(2);
  }, 90_000);

  it('clamps numbers outside the allowed range', async () => {
    const subId = await createSession(server, agentId);
    await put(subId, { command: 'x', total: 1e9, intervalMs: -5, maxCostUsd: -1, enabled: false });
    const loop = await stored(subId);
    expect(loop).toMatchObject({ total: SESSION_LOOP_MAX_ITERATIONS, intervalMs: 0 });
    expect(loop?.maxCostUsd).toBeUndefined();
  });

  it('refuses a loop with nothing to run, an unknown session and a session of another agent', async () => {
    const subId = await createSession(server, agentId);
    expect((await put(subId, { command: '   ', enabled: false })).status).toBe(400);
    expect((await put(subId, '{"command":')).status).toBe(400);
    expect((await put('sub-does-not-exist', { command: 'x', enabled: false })).status).toBe(404);
    const other = await createAgent(server, 'loop-other');
    expect((await put(subId, { command: 'x', enabled: false }, other.agentId)).status).toBe(404);
    expect(await stored(subId)).toBeUndefined();
  });

  it('accepts a long pasted command by cutting it to the stored maximum, and refuses a body over the wire limit', async () => {
    const subId = await createSession(server, agentId);
    const reply = await put(subId, { command: 'a'.repeat(300_000), enabled: false });
    expect(reply.status).toBe(200);
    expect((await stored(subId))?.command).toHaveLength(SESSION_LOOP_COMMAND_MAX);
    expect((await put(subId, { command: 'b'.repeat(LARGE_JSON_BODY_LIMITS['/api/session-loop']!), enabled: false })).status).toBe(413);
    expect((await stored(subId))?.command.startsWith('a')).toBe(true);
  });

  it('removes a loop, and removing it twice is not an error', async () => {
    const subId = await createSession(server, agentId);
    await put(subId, { command: 'x', enabled: false });
    expect((await server.request('DELETE', `/api/session-loop/${agentId}/${subId}`)).status).toBe(200);
    expect(await stored(subId)).toBeUndefined();
    expect((await server.request('DELETE', `/api/session-loop/${agentId}/${subId}`)).status).toBe(200);
  });
});
