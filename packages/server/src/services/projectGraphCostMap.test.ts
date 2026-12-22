import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SubAgent, TurnTokenUsage } from '@vibisual/shared';
import { calculateTokenCost, costDayKey } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';
import { subAgentManager } from './subAgentManager.js';
import { readCodexTokenUsage } from './codexContext.js';
import { peekSessionTurns } from './transcriptWatch.js';

vi.mock('./codexContext.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./codexContext.js')>(),
  readCodexContext: vi.fn(() => null),
  readCodexTokenUsage: vi.fn(() => null),
}));
vi.mock('./sessionDiscovery.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./sessionDiscovery.js')>(),
  discoverSessions: vi.fn(() => []),
}));
vi.mock('./transcriptWatch.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./transcriptWatch.js')>(),
  peekContextInfo: vi.fn(() => null),
  peekSessionTurns: vi.fn(() => null),
}));

afterEach(() => { vi.restoreAllMocks(); vi.clearAllMocks(); });

const now = Date.parse('2026-09-22T12:00:00');
const usage = (model: string, timestamp = now): TurnTokenUsage => ({
  model, timestamp, turnIndex: 0, inputTokens: 200, outputTokens: 100,
  cacheReadTokens: 800, cacheCreateTokens: 0, totalContext: 1000, tools: [],
});
const sub = (agentId: string, sessionId: string, lastActivityAt = now) => ({
  id: `sub-${sessionId}`, parentAgentId: agentId, sessionId, label: sessionId, lastActivityAt,
}) as SubAgent;

describe('ProjectGraph Codex cost map wiring', () => {
  it('routes provider records, retains model/day pricing, persists labels and ignores another graph', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(process.cwd()).name;
    const codex = graph.createCustomAgent('Codex costs', undefined, projectName, { provider: { kind: 'codex-cli', modelId: 'gpt-5.4' } });
    const claude = graph.createCustomAgent('Claude costs', undefined, projectName);
    const yesterday = Date.parse('2026-09-21T12:00:00');
    const codexTurns = [usage('gpt-5.4', yesterday), { ...usage('gpt-5.3-codex'), turnIndex: 1 }];
    vi.mocked(readCodexTokenUsage).mockReturnValue(codexTurns);
    vi.mocked(peekSessionTurns).mockReturnValue([usage('claude-sonnet-4-6')]);
    vi.spyOn(subAgentManager, 'getAllSubsFlat').mockReturnValue([
      sub(codex.id, 'codex-thread'), sub(claude.id, 'claude-thread'), sub('other-graph-agent', 'foreign-thread'),
    ]);

    expect(graph.sweepCostMap(null, now)).toBe(true);
    expect(readCodexTokenUsage).toHaveBeenCalledExactlyOnceWith('codex-thread');
    expect(peekSessionTurns).toHaveBeenCalledExactlyOnceWith(graph.getAgentCwdByAgentId(claude.id), 'claude-thread');
    const map = graph.toProjectCheckpoint(projectName).costMap!;
    expect(map.sessions).toHaveLength(2);
    expect(map.sessions.find(s => s.sessionId === 'codex-thread')).toMatchObject({ provider: 'codex', measured: true, inputTokens: 400, cacheReadTokens: 1600, outputTokens: 200 });
    expect(map.agents.find(a => a.agentId === codex.id)?.provider).toBe('codex');
    const gpt54 = calculateTokenCost(200, 100, 800, 0, 'gpt-5.4', null).total;
    const gpt53 = calculateTokenCost(200, 100, 800, 0, 'gpt-5.3-codex', null).total;
    expect(map.days.find(day => day.date === costDayKey(yesterday))?.costUsd).toBeCloseTo(gpt54, 10);
    const codexEntry = map.sessions.find(s => s.sessionId === 'codex-thread')!;
    expect(codexEntry.days?.[costDayKey(now)]?.costUsd).toBeCloseTo(gpt53, 10);
    expect(codexEntry.costUsd).toBeCloseTo(gpt54 + gpt53, 10);
    expect(graph.sweepCostMap(null, now + 1)).toBe(false);
    expect(graph.toProjectCheckpoint(projectName).costMap?.periods.all.costUsd).toBeCloseTo(map.periods.all.costUsd, 10);
  });

  /* 원장은 세션이 실제로 돈 엔진(`agentEngineOf`)에서 읽는다 — `cliKind` 를 보면 CMD→헤드리스로 되돌린 클로드 세션을 코덱스 기록에서 찾아 비용이 빠진다. */
  it('reads each session from the ledger of the engine it actually ran on', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(process.cwd()).name;
    const reverted = graph.createCustomAgent('Reverted CMD', undefined, projectName);
    graph.setAgentConfig(reverted.id, { ...graph.getAgentConfig(reverted.id)!, executionMode: 'headless', cliKind: 'codex' });
    const codexCmd = graph.createCustomAgent('', undefined, projectName, { executionMode: 'interactive-terminal', cliKind: 'codex' });
    vi.mocked(peekSessionTurns).mockReturnValue([usage('claude-sonnet-4-6')]);
    vi.mocked(readCodexTokenUsage).mockReturnValue([usage('gpt-5.4')]);
    vi.spyOn(subAgentManager, 'getAllSubsFlat').mockReturnValue([sub(reverted.id, 'claude-thread'), sub(codexCmd.id, 'codex-thread')]);

    expect(graph.sweepCostMap(null, now)).toBe(true);
    expect(peekSessionTurns).toHaveBeenCalledExactlyOnceWith(graph.getAgentCwdByAgentId(reverted.id), 'claude-thread');
    expect(readCodexTokenUsage).toHaveBeenCalledExactlyOnceWith('codex-thread');
    const sessions = graph.toProjectCheckpoint(projectName).costMap!.sessions;
    expect(sessions.find(s => s.sessionId === 'claude-thread')?.provider).toBe('claude');
    expect(sessions.find(s => s.sessionId === 'codex-thread')?.provider).toBe('codex');
  });

  it('retries a quiet legacy unmeasured Codex row instead of leaving it permanently empty', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(process.cwd()).name;
    const agent = graph.createCustomAgent('Legacy costs', undefined, projectName);
    vi.spyOn(subAgentManager, 'getAllSubsFlat').mockReturnValue([sub(agent.id, 'legacy-thread', 0)]);
    vi.mocked(peekSessionTurns).mockReturnValue(null);
    expect(graph.sweepCostMap(null, now)).toBe(true);
    expect(graph.toProjectCheckpoint(projectName).costMap?.sessions[0]?.measured).toBe(false);
    graph.setAgentConfig(agent.id, { ...graph.getAgentConfig(agent.id)!, provider: { kind: 'codex-cli', modelId: 'gpt-5.4' } });
    vi.mocked(readCodexTokenUsage).mockReturnValue([usage('gpt-5.4')]);

    expect(graph.sweepCostMap(null, now + 1)).toBe(true);
    expect(graph.toProjectCheckpoint(projectName).costMap?.sessions[0]).toMatchObject({ provider: 'codex', measured: true, inputTokens: 200 });
    vi.mocked(readCodexTokenUsage).mockClear();
    expect(graph.sweepCostMap(null, now + 2)).toBe(false);
    expect(readCodexTokenUsage).not.toHaveBeenCalled();
  });

  it('leaves a session whose transcript is still being read out of the ledger until its turns arrive', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(process.cwd()).name;
    const agent = graph.createCustomAgent('Cold transcript', undefined, projectName);
    vi.spyOn(subAgentManager, 'getAllSubsFlat').mockReturnValue([sub(agent.id, 'cold-thread', 0)]);
    vi.mocked(peekSessionTurns).mockReturnValue(undefined);
    expect(graph.sweepCostMap(null, now)).toBe(false);
    expect(graph.toProjectCheckpoint(projectName).costMap?.sessions ?? []).toHaveLength(0);

    vi.mocked(peekSessionTurns).mockReturnValue([usage('claude-sonnet-4-6')]);
    expect(graph.sweepCostMap(null, now + 1)).toBe(true);
    expect(graph.toProjectCheckpoint(projectName).costMap?.sessions[0]).toMatchObject({ measured: true, inputTokens: 200 });
  });

  it('uses the Codex reader for an interactive Codex CMD agent too', () => {
    const graph = new ProjectGraph();
    const projectName = graph.registerProject(process.cwd()).name;
    const agent = graph.createCustomAgent('Codex CMD costs', undefined, projectName, { executionMode: 'interactive-terminal', cliKind: 'codex' });
    vi.spyOn(subAgentManager, 'getAllSubsFlat').mockReturnValue([sub(agent.id, 'cmd-thread')]);
    vi.mocked(readCodexTokenUsage).mockReturnValue([usage('gpt-5.4')]);
    expect(graph.sweepCostMap(null, now)).toBe(true);
    expect(readCodexTokenUsage).toHaveBeenCalledExactlyOnceWith('cmd-thread');
    expect(peekSessionTurns).not.toHaveBeenCalled();
  });
});
