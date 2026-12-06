import { describe, expect, it } from 'vitest';
import type { AgentReview } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';

describe('review snapshots', () => {
  it('preserves recorded checks and older narrative-only reviews after restore and merge', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Reviewer', undefined, project.name);
    const legacy: AgentReview = { id: 'old', agentId: agent.id, createdAt: 1, changes: ['Tests passed'], checkpoints: [] };
    const current: AgentReview = {
      ...legacy, id: 'new', turnId: 'turn', createdAt: 2, changedFiles: ['src/example.ts'], reportedChecks: ['pnpm test'],
      unverified: ['Browser interaction'], evidence: { checks: [
        { recordId: 'exec-1', at: 1, command: 'pnpm test', exitCode: 1, source: 'shell', status: 'failed' },
        { recordId: 'exec-2', at: 2, command: 'pnpm test', exitCode: 0, source: 'shell', status: 'passed' },
      ] },
    };
    graph.addAgentReview(legacy);
    graph.addAgentReview(current);
    const checkpoint = JSON.parse(JSON.stringify(graph.toProjectCheckpoint(project.name)));
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(checkpoint);
    expect(restored.getSnapshot().agentReviews?.[agent.id]).toEqual([legacy, current]);
    const live = new ProjectGraph();
    live.addAgentReview(legacy);
    expect(live.getSnapshot().agentReviews?.[agent.id]).toEqual([legacy]);
    live.mergeFromCheckpoint(checkpoint);
    live.mergeFromCheckpoint(checkpoint);
    expect(live.getSnapshot().agentReviews?.[agent.id]).toEqual([legacy, current]);
  });
});
