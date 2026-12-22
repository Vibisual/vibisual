import fs from 'node:fs';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { QueuedCommand } from '@vibisual/shared';
import { LARGE_JSON_BODY_LIMITS } from '../services/largeBodyParsers.js';
import { startIsolatedServer, waitFor, type IsolatedServer } from './isolatedServer.testHelpers.js';
import { createAgent, openProject, type AgentFixture } from './routeFixtures.testHelpers.js';

let server: IsolatedServer;
let agent: AgentFixture;

beforeAll(async () => {
  server = await startIsolatedServer({
    scenario: {
      turns: [
        { match: 'write-a-file', steps: [{ tool: 'Write', input: { file_path: 'made-by-engine.txt', content: 'hello\n' } }], result: 'Wrote it.' },
        // 마지막에 한마디 해야 한다 — 말 없이 온 결과는 다른 턴의 것으로 보고 닫지 않는다.
        { match: 'hold-this-turn', steps: [{ waitForFile: 'release' }, { text: 'Released.' }], result: 'Released.' },
      ],
    },
  });
  await openProject(server);
  agent = await createAgent(server, 'command-agent');
}, 120_000);
afterAll(() => server?.close(), 60_000);

const send = (sessionId: string, body: unknown) => server.request<{ command?: QueuedCommand; error?: string }>('POST', `/api/commands/${sessionId}`, body);
const queued = async (sessionId: string): Promise<QueuedCommand[]> => (await server.request<{ commands: QueuedCommand[] }>('GET', `/api/commands/${sessionId}`)).body.commands;
const turns = (marker: string) => server.engineCalls().filter((c) => c['kind'] === 'turn' && `${String(c['promptHead'])}${String(c['promptTail'])}`.includes(marker));
const finished = (id: string) => waitFor(`command ${id} to finish`, async () => {
  const all = Object.values((await server.snapshot()).completedCommands ?? {}).flat();
  return all.find((c) => c.id === id && c.status !== 'executing' && c.status !== 'queued');
}, 30_000);

describe('sending a command over HTTP', () => {
  it('runs the engine in the project folder and records the result', async () => {
    const reply = await send(agent.sessionId, { text: 'write-a-file please' });
    expect(reply.status).toBe(200);
    expect(reply.body.command).toMatchObject({ text: 'write-a-file please' });
    expect(await finished(reply.body.command!.id)).toMatchObject({ status: 'completed', result: 'Wrote it.' });
    expect(fs.readFileSync(path.join(server.sandbox.project, 'made-by-engine.txt'), 'utf8')).toBe('hello\n');
    expect(await queued(agent.sessionId)).toEqual([]);
  }, 60_000);

  it('takes a plain-text body with Windows line endings', async () => {
    const reply = await server.request<{ command: QueuedCommand }>('POST', `/api/commands/${agent.sessionId}`, 'plain-text-marker\r\nsecond "line"\r\n', { 'Content-Type': 'text/plain' });
    expect(reply.status).toBe(200);
    expect(reply.body.command.text).toBe('plain-text-marker\nsecond "line"');
    await finished(reply.body.command.id);
    expect(turns('plain-text-marker')).toHaveLength(1);
  }, 60_000);

  it('keeps the next command waiting while one runs, lets it be removed, and runs the rest in order', async () => {
    const own = await createAgent(server, 'command-queue');
    const first = (await send(own.sessionId, { text: 'hold-this-turn' })).body.command!;
    await waitFor('the first turn to reach the engine', () => (turns('hold-this-turn').length > 0 ? true : undefined));
    const removed = (await send(own.sessionId, { text: 'removed-before-start', dispatchMode: 'wait' })).body.command!;
    const kept = (await send(own.sessionId, { text: 'kept-until-the-end', dispatchMode: 'wait' })).body.command!;
    expect((await queued(own.sessionId)).map((c) => [c.id, c.status])).toEqual([[first.id, 'executing'], [removed.id, 'queued'], [kept.id, 'queued']]);

    expect((await server.request('DELETE', `/api/commands/${own.sessionId}/${removed.id}`)).status).toBe(200);
    fs.writeFileSync(path.join(server.sandbox.engineState, 'release'), '');
    expect(await finished(kept.id)).toMatchObject({ status: 'completed' });
    expect(turns('removed-before-start')).toEqual([]);
  }, 60_000);

  it.each([
    ['no text', {}],
    ['blank text', { text: '  \n ' }],
    ['text that is not a string', { text: ['a'] }],
    ['broken JSON', '{"text":'],
    ['an attachment that is gone', { text: 'look at this', attachments: ['missing.png'] }],
  ])('refuses %s without queueing anything', async (_label, body) => {
    const own = await createAgent(server, 'command-refused');
    expect((await send(own.sessionId, body)).status).toBe(400);
    expect(await queued(own.sessionId)).toEqual([]);
  });

  it('refuses a session that belongs to another agent', async () => {
    const other = await createAgent(server, 'command-other');
    const { body } = await server.request<{ subAgent: { id: string } }>('POST', `/api/subagents/${other.agentId}`, {});
    expect((await send(agent.sessionId, { text: 'x', subAgentId: body.subAgent.id })).status).toBe(404);
  });

  it('hands a long pasted text to the engine whole, and refuses one over the wire limit', async () => {
    const own = await createAgent(server, 'command-large');
    const text = `${'긴 글 '.repeat(100_000)}large-text-end`;
    const reply = await send(own.sessionId, { text });
    expect(reply.status).toBe(200);
    expect(await finished(reply.body.command!.id)).toMatchObject({ status: 'completed' });
    const [turn] = turns('large-text-end');
    expect(Number(turn?.['promptLength'])).toBeGreaterThanOrEqual(text.length);

    expect((await send(own.sessionId, { text: 'a'.repeat(LARGE_JSON_BODY_LIMITS['/api/commands']!) })).status).toBe(413);
    expect(await queued(own.sessionId)).toEqual([]);
  }, 60_000);
});
