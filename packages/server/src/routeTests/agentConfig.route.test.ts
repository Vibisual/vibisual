import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXTERNAL_INGRESS_VALUE, LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE, type AgentConfig } from '@vibisual/shared';
import { LARGE_JSON_BODY_LIMITS } from '../services/largeBodyParsers.js';
import { startIsolatedServer, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, openProject, readConfig } from './routeFixtures.testHelpers.js';

const LIMIT = LARGE_JSON_BODY_LIMITS['/api/agent-config']!;
let server: IsolatedServer;

beforeAll(async () => {
  server = await startIsolatedServer();
  await openProject(server);
}, 120_000);
afterAll(() => server?.close(), 60_000);

const put = (agentId: string, body: unknown, headers?: Record<string, string>) =>
  server.request<{ config?: AgentConfig; error?: string }>('PUT', `/api/agent-config/${agentId}`, body, headers);

describe('agent settings over HTTP', () => {
  it('stores what the settings window sends and keeps the fields it did not send', async () => {
    const { agentId } = await createAgent(server, 'config-basic');
    const before = await readConfig(server, agentId);
    const saved = await put(agentId, { ...before, rules: 'Answer briefly.', maxTurns: 7, askTools: ['Bash'], permissionMode: 'plan' });
    expect(saved.status).toBe(200);
    expect(saved.body.config).toMatchObject({ rules: 'Answer briefly.', maxTurns: 7, askTools: ['Bash'], permissionMode: 'plan', model: before.model });
    expect(await readConfig(server, agentId)).toEqual(saved.body.config);

    // 일부만 보내는 경로 — 빠진 칸이 상수 기본값으로 내려앉으면 모델이 말없이 바뀐다.
    const partial = await put(agentId, { maxTurns: 3 });
    expect(partial.body.config).toMatchObject({ maxTurns: 3, model: before.model, permissionMode: 'plan', tools: before.tools });
  });

  it('keeps the settings of one agent apart from another', async () => {
    const a = await createAgent(server, 'config-a');
    const b = await createAgent(server, 'config-b');
    const untouched = await readConfig(server, b.agentId);
    await put(a.agentId, { ...(await readConfig(server, a.agentId)), rules: 'only for a' });
    expect(await readConfig(server, b.agentId)).toEqual(untouched);
  });

  it('ignores values of the wrong type instead of storing them', async () => {
    const { agentId } = await createAgent(server, 'config-types');
    const before = await readConfig(server, agentId);
    const reply = await put(agentId, { model: 5, tools: 'Bash', maxTurns: 'many', permissionMode: null, askTools: [1, 'Bash'], bashMaxOutputChars: -4 });
    expect(reply.status).toBe(200);
    expect(reply.body.config).toMatchObject({ model: before.model, tools: before.tools, permissionMode: before.permissionMode, askTools: ['Bash'] });
    expect(reply.body.config?.maxTurns ?? 0).toBe(0);
    expect(reply.body.config?.bashMaxOutputChars ?? 0).toBe(0);
  });

  it('refuses a body that is not JSON', async () => {
    const { agentId } = await createAgent(server, 'config-broken');
    expect((await put(agentId, '{"rules":')).status).toBe(400);
  });

  it('does not let a request from the agent-facing listener raise its own permissions', async () => {
    const { agentId } = await createAgent(server, 'config-loopback');
    await put(agentId, { ...(await readConfig(server, agentId)), permissionMode: 'default', askTools: ['Bash'] });
    const before = await readConfig(server, agentId);
    const reply = await put(agentId, { ...before, permissionMode: 'bypassPermissions', askTools: [] }, { [LOOPBACK_INGRESS_HEADER]: LOOPBACK_INGRESS_VALUE });
    expect(reply.status).toBe(200);
    const after = await readConfig(server, agentId);
    expect(after.permissionMode).not.toBe('bypassPermissions');
    expect(after.askTools).toEqual(['Bash']);
  });

  it('refuses a permission change from a phone outside the home network and stores nothing of it', async () => {
    const { agentId } = await createAgent(server, 'config-external');
    const outside = { [LOOPBACK_INGRESS_HEADER]: EXTERNAL_INGRESS_VALUE };
    const before = await readConfig(server, agentId);
    const refused = await put(agentId, { ...before, rules: 'changed', permissionMode: 'bypassPermissions' }, outside);
    expect(refused.status).toBe(403);
    expect(refused.body).toMatchObject({ error: 'external-blocked', fields: ['permissionMode'] });
    expect(await readConfig(server, agentId)).toEqual(before);

    const saved = await put(agentId, { ...before, rules: 'short answers' }, outside);
    expect(saved.status).toBe(200);
    expect((await readConfig(server, agentId)).rules).toBe('short answers');
  });

  it('stores rules far larger than the default 100KB body limit and refuses a body over its own limit', async () => {
    const { agentId } = await createAgent(server, 'config-large');
    const before = await readConfig(server, agentId);
    const rules = '규칙 '.repeat(100_000);
    const saved = await put(agentId, { ...before, rules });
    expect(saved.status).toBe(200);
    expect((await readConfig(server, agentId)).rules).toBe(rules);

    expect((await put(agentId, { ...before, rules: 'a'.repeat(LIMIT) })).status).toBe(413);
    expect((await readConfig(server, agentId)).rules).toBe(rules);
  });

  it('brings the settings back after the app is closed and opened again', async () => {
    const { agentId } = await createAgent(server, 'config-restart');
    await put(agentId, { ...(await readConfig(server, agentId)), rules: 'survive a restart', maxTurns: 11 });
    await server.restart();
    expect(await readConfig(server, agentId)).toMatchObject({ rules: 'survive a restart', maxTurns: 11 });
  }, 60_000);
});
