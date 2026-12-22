// §5.26 (F) — 사용자가 누른 [압축 보내기]를 받을 수 있는 세션인지, 어느 대기표에 적을지. 라우트가 쓰는 순수 판정.
import { agentEngineOf, isReadOnlyHookAgent, type AgentConfig } from '@vibisual/shared';

/** 우리가 `/compact` 를 보낼 수 있는 버블인가 — 훅 버블은 입력구가 없고, CMD 버블은 사람이 터미널에 직접 치며, 코덱스·로컬은 클로드의 `/compact` 를 모른다. */
export function canSendCompactTo(
  agent: { customCreated?: boolean } | null | undefined,
  config: Pick<AgentConfig, 'provider' | 'executionMode' | 'cliKind'> | undefined,
): boolean {
  return !isReadOnlyHookAgent(agent) && agentEngineOf(config) === 'claude' && config?.executionMode !== 'interactive-terminal';
}

export interface CompactTables {
  /** 지금 도는 턴이 끝나면 `beforeNext` 로 넘어간다. */
  afterTurn: Set<string>;
  /** 다음 명령 바로 앞에서 접는다. */
  beforeNext: Set<string>;
}

/** 쉬는 세션의 요청을 `afterTurn` 에 적으면 안 된다 — 끝날 턴이 없어, 다음 명령을 압축 없이 보내고 그다음 명령에서야 접는다. */
export function scheduleUserCompact(subAgentId: string, turnRunning: boolean, tables: CompactTables): 'after-turn' | 'before-next' {
  if (turnRunning) {
    tables.afterTurn.add(subAgentId);
    return 'after-turn';
  }
  tables.beforeNext.add(subAgentId);
  return 'before-next';
}

export function isCompactPending(subAgentId: string, tables: CompactTables): boolean {
  return tables.afterTurn.has(subAgentId) || tables.beforeNext.has(subAgentId);
}
