import { describe, it, expect, afterEach } from 'vitest';
import { subAgentManager } from './subAgentManager.js';
import { tabLineageSessionIds } from './projectGraph.js';

// §5.26 (P) ④ — 교대로 넘긴 옛 세션은 죽은 세션이 아니다: 부활 목록·보존 판정이 이 집합으로 뺀다.
//   `/clear` 칸은 넣지 않는다 — 스위치를 끈 세션의 부활 목록이 종전과 같아야 한다.

const made: string[] = [];
afterEach(() => {
  for (const id of made.splice(0)) subAgentManager.remove(id);
});

describe('tabLineageSessionIds', () => {
  it('교대 칸만 모으고 `/clear` 칸·지금 세션은 넣지 않는다', () => {
    const sub = subAgentManager.create('agent-lineage-test');
    made.push(sub.id);
    subAgentManager.adoptSession(sub.id, 'now-uuid');
    const live = subAgentManager.getSub(sub.id)!;
    live.sessionLineage = [
      { sessionId: 'rolled-uuid', endedAt: 1, reason: 'rollover' },
      { sessionId: 'cleared-uuid', endedAt: 2, reason: 'clear' },
    ];
    const ids = tabLineageSessionIds();
    expect(ids.has('rolled-uuid')).toBe(true);
    expect(ids.has('cleared-uuid')).toBe(false);
    expect(ids.has('now-uuid')).toBe(false);
  });

  it('닫아 둔 탭(아카이브)의 계보도 센다 — 다시 열면 그 대화로 이어진다', () => {
    const sub = subAgentManager.create('agent-lineage-test-2');
    subAgentManager.getSub(sub.id)!.sessionLineage = [{ sessionId: 'archived-rolled', endedAt: 1, reason: 'rollover' }];
    subAgentManager.remove(sub.id);
    expect(tabLineageSessionIds().has('archived-rolled')).toBe(true);
  });
});
