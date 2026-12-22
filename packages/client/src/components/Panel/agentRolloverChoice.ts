// §5.3 #9-1 R축 · §5.26 (P) — 설정창 토큰 절약 칸의 세 값(전역 따름 / 켬 / 끔).

import type { AgentConfig } from '@vibisual/shared';

export type AgentRolloverChoice = 'follow' | 'on' | 'off';

export const AGENT_ROLLOVER_CHOICES: readonly AgentRolloverChoice[] = ['follow', 'on', 'off'];

export function agentRolloverChoiceOf(value: boolean | undefined): AgentRolloverChoice {
  return value === true ? 'on' : value === false ? 'off' : 'follow';
}

/** 저장분·비교에 쓰는 값 — 따름은 키 없음(전역을 읽는다). */
export function agentRolloverValueOf(choice: AgentRolloverChoice): boolean | undefined {
  return choice === 'on' ? true : choice === 'off' ? false : undefined;
}

/**
 * PUT 본문에 싣는다. 서버는 키가 없으면 이전 값을 지키므로, 따름으로 되돌릴 때는 `null` 을 명시해야 풀린다
 * (`JSON.stringify` 는 `undefined` 키를 버린다).
 */
export function withAgentRolloverPayload<T extends Partial<AgentConfig>>(
  payload: T,
  choice: AgentRolloverChoice,
): Omit<T, 'sessionRollover'> & { sessionRollover: boolean | null } {
  const { sessionRollover: _drop, ...rest } = payload;
  return { ...rest, sessionRollover: agentRolloverValueOf(choice) ?? null };
}
