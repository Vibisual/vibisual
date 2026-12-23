import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ClaudeAutoCompactState, QueuedCommand } from '@vibisual/shared';
import { startIsolatedServer, waitFor, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, openProject, readConfig, type AgentFixture } from './routeFixtures.testHelpers.js';

/** §4 상태바 자동 압축 칸 — 공통은 CLI 설정 파일로, 개별은 그 에이전트의 자식에게만. 실제로 엔진이 받은 인자까지 본다. */

const MODEL = 'claude-opus-5-6';
let server: IsolatedServer;
let a: AgentFixture;
let b: AgentFixture;

beforeAll(async () => {
  server = await startIsolatedServer({
    // 문서의 기본(400K)과 다른 값을 답하게 해, 짐작이 아니라 CLI 의 답을 따르는지 본다.
    scenario: { turns: [{ match: '/autocompact', steps: [], result: 'Auto-compact window for Opus 5.6: auto (500k tokens)' }] },
  });
  await openProject(server);
  a = await createAgent(server, 'compact-a');
  b = await createAgent(server, 'compact-b');
}, 120_000);
afterAll(() => server?.close(), 60_000);

const read = async (agentId: string): Promise<ClaudeAutoCompactState> =>
  (await server.request<ClaudeAutoCompactState>('GET', `/api/claude-auto-compact?agentId=${agentId}&model=${MODEL}`)).body;
const save = (body: Record<string, unknown>) =>
  server.request<ClaudeAutoCompactState & { error?: string }>('PUT', '/api/claude-auto-compact', { model: MODEL, ...body });
const hostSettings = (): Record<string, unknown> =>
  JSON.parse(fs.readFileSync(path.join(server.sandbox.home, '.claude', 'settings.json'), 'utf8')) as Record<string, unknown>;

/** 한 턴을 돌리고, 그 턴을 받은 엔진이 `--settings` 로 받은 본문을 돌려준다. */
async function settingsOfTurn(agent: AgentFixture, marker: string): Promise<Record<string, unknown>> {
  const { body } = await server.request<{ command: QueuedCommand }>('POST', `/api/commands/${agent.sessionId}`, { text: marker });
  await waitFor(`command ${marker} to finish`, async () => {
    const all = Object.values((await server.snapshot()).completedCommands ?? {}).flat();
    return all.find((c) => c.id === body.command.id && c.status === 'completed');
  }, 30_000);
  const calls = server.engineCalls();
  const turn = calls.find((c) => c['kind'] === 'turn' && `${String(c['promptHead'])}${String(c['promptTail'])}`.includes(marker));
  const argv = calls.find((c) => c['kind'] === 'invoke' && c['call'] === turn?.['call'])?.['argv'] as string[];
  expect(argv.filter((arg) => arg === '--settings')).toHaveLength(1);
  return JSON.parse(fs.readFileSync(argv[argv.indexOf('--settings') + 1]!, 'utf8')) as Record<string, unknown>;
}

describe('auto-compact settings over HTTP', () => {
  it('follows the window the CLI reports and starts every session with it', async () => {
    const state = await waitFor('the CLI answer', async () => {
      const got = await read(a.agentId);
      return got.autoWindow === 500_000 ? got : undefined;
    });
    expect(state).toMatchObject({ commonWindow: 'auto', window: 'auto', effectiveWindow: 500_000, startsAt: 467_000 });
    expect(await settingsOfTurn(a, 'first-turn-common')).toMatchObject({ autoCompactWindow: 500_000 });
  }, 60_000);

  it('changes one agent without touching the shared setting or another agent', async () => {
    const saved = await save({ agentId: a.agentId, own: 700_000 });
    expect(saved.status).toBe(200);
    expect(saved.body).toMatchObject({ own: 700_000, window: 700_000, windowFrom: 'agent', commonWindow: 'auto' });
    expect((await readConfig(server, a.agentId)).autoCompactOwn).toBe(700_000);
    expect(await read(b.agentId)).toMatchObject({ window: 'auto', effectiveWindow: 500_000 });
    // 떠 있던 자식을 내리고 새 값으로 다시 띄운다 — 다음 턴부터다.
    expect(await settingsOfTurn(a, 'second-turn-own')).toMatchObject({ autoCompactEnabled: true, autoCompactWindow: 700_000 });
    expect(await settingsOfTurn(b, 'other-agent-turn')).toMatchObject({ autoCompactWindow: 500_000 });
  }, 60_000);

  it('shares one setting with every agent and model, and leaves an agent with its own value alone', async () => {
    const saved = await save({ agentId: b.agentId, window: 300_000 });
    expect(saved.body).toMatchObject({ commonWindow: 300_000, window: 300_000, windowFrom: 'user', startsAt: 267_000 });
    expect(hostSettings()).toMatchObject({ autoCompactWindow: 300_000 });
    expect((await server.request<ClaudeAutoCompactState>('GET', '/api/claude-auto-compact?agentId=&model=claude-sonnet-5-6')).body.window).toBe(300_000);
    expect(await read(a.agentId)).toMatchObject({ commonWindow: 300_000, window: 700_000, windowFrom: 'agent' });

    const back = await save({ agentId: a.agentId, own: null });
    expect(back.body).toMatchObject({ window: 300_000, windowFrom: 'user' });
    expect(back.body.own).toBeUndefined();
    expect((await save({ agentId: b.agentId, window: 'auto' })).body).toMatchObject({ commonWindow: 'auto', effectiveWindow: 500_000 });
    expect(hostSettings()).not.toHaveProperty('autoCompactWindow');
  }, 60_000);

  it('keeps the agent value when a window that does not know it saves other fields', async () => {
    await save({ agentId: a.agentId, own: 'off' });
    await server.request('PUT', `/api/agent-config/${a.agentId}`, { maxTurns: 9 });
    expect(await readConfig(server, a.agentId)).toMatchObject({ maxTurns: 9, autoCompactOwn: 'off' });
    await server.request('PUT', `/api/agent-config/${a.agentId}`, { autoCompactOwn: null });
    expect((await readConfig(server, a.agentId)).autoCompactOwn).toBeUndefined();
  });

  it.each([
    ['a size the CLI does not accept', { own: 5_000 }],
    ['text instead of a size', { own: '400k' }],
    ['nothing to change', {}],
  ])('refuses %s', async (_label, body) => {
    expect((await save({ agentId: a.agentId, ...body })).status).toBe(400);
  });

  it('refuses an agent it did not create', async () => {
    expect((await save({ agentId: 'nobody', own: 'off' })).status).toBe(404);
  });
});
