import { describe, expect, it } from 'vitest';
import type { AgentReview } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';

describe('review links in project checkpoints', () => {
  it('restores a shared card and fills a missing bookmark during merge without overwriting a newer link', () => {
    const graph = new ProjectGraph();
    const project = graph.registerProject(process.cwd());
    const agent = graph.createCustomAgent('Reviewer', undefined, project.name);
    const card: AgentReview = { id: 'review', agentId: agent.id, createdAt: 1, changes: ['Test'], checkpoints: [] };
    const location = { repository: 'project/reviews', pullNumber: 1, commit: 'a'.repeat(40) };
    graph.addAgentReview(card);
    expect(graph.rememberTeamReview(agent.id, 'different-card', location)).toBe(false);
    expect(graph.rememberTeamReview(agent.id, card.id, location)).toBe(true);
    const checkpoint = JSON.parse(JSON.stringify(graph.toProjectCheckpoint(project.name)));
    const restored = new ProjectGraph();
    restored.restoreFromCheckpoint(checkpoint);
    expect(restored.getAgentReviewsRecord()?.[agent.id]?.[0]?.teamReview).toEqual(location);
    const live = new ProjectGraph();
    live.addAgentReview(card);
    live.mergeFromCheckpoint(checkpoint);
    expect(live.getAgentReviewsRecord()?.[agent.id]?.[0]?.teamReview).toEqual(location);
    live.rememberTeamReview(agent.id, card.id, { ...location, pullNumber: 2 });
    live.mergeFromCheckpoint(checkpoint);
    expect(live.getAgentReviewsRecord()?.[agent.id]?.[0]?.teamReview?.pullNumber).toBe(2);
  });
});
