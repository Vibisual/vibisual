import { afterEach, describe, expect, it, vi } from 'vitest';
import type { SubAgent } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';
import { subAgentManager } from './subAgentManager.js';
import { peekContextInfo } from './transcriptWatch.js';

vi.mock('./transcriptWatch.js', async (importOriginal) => ({
  ...await importOriginal<typeof import('./transcriptWatch.js')>(),
  peekContextInfo: vi.fn(() => null),
}));

/** §4 (상태바 모델 칸 ⑥) — 매니저의 `modelName` 은 명령이 끝날 때만 갱신된다. 모델을 바꾼 첫 턴이 도는 동안에도 스냅샷은 대화록의 실제 모델을 말해야 한다. */

type ContextInfo = { modelName: string; contextUsed: number; contextMax: number; cumulativeInputTokens: number; cumulativeOutputTokens: number; firstContextUsed: number };

const created: string[] = [];
afterEach(() => { for (const id of created.splice(0)) subAgentManager.remove(id); });

function snapshotSession(transcriptModel: string | null, storedModel: string): SubAgent {
  const graph = new ProjectGraph();
  const { name } = graph.registerProject('/tmp/example-session-model');
  const agent = graph.createCustomAgent('', { x: 0, y: 0 }, name);
  const sub = subAgentManager.create(agent.id);
  created.push(sub.id);
  Object.assign(sub, { sessionId: 'session-1', modelName: storedModel });
  const info: ContextInfo | null = transcriptModel === null ? null : {
    modelName: transcriptModel, contextUsed: 138_000, contextMax: 1_000_000, cumulativeInputTokens: 1, cumulativeOutputTokens: 1, firstContextUsed: 1,
  };
  vi.mocked(peekContextInfo).mockReturnValue(info);
  return graph.getSnapshot().subAgents![agent.id]!.find((s) => s.id === sub.id)!;
}

describe('세션 모델 이름 — 대화록의 마지막 응답이 먼저다', () => {
  it('저장값이 앞 모델이어도 도는 턴의 실제 모델을 싣는다', () => {
    expect(snapshotSession('claude-opus-5-5', 'claude-fable-5-2').modelName).toBe('claude-opus-5-5');
  });

  it('대화록을 못 읽으면 저장값을 쓴다', () => {
    expect(snapshotSession(null, 'claude-fable-5-2').modelName).toBe('claude-fable-5-2');
  });
});
