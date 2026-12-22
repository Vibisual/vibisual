import {
  planSessionRollover,
  resolveSessionRollover,
  type SessionRolloverInput,
  type SessionRolloverStatus,
} from '@vibisual/shared';

/**
 * §7.23 ⑤ 교대 상태 한 줄 — 서버 판정(`maybeBeginSessionRollover`)과 같은 `planSessionRollover` 로 사유를 낸다.
 * 읽기 전용이라 마커 즉석 대조(`settleCompactOutcomeNow`)는 하지 않는다 — 대조 전이면 `outcome-pending` 으로 그대로 말한다.
 */
export interface SessionRolloverStatusInput {
  sessionId: string;
  rolling: boolean;
  agentConfig: { sessionRollover?: boolean; provider?: unknown; executionMode?: string } | null | undefined;
  tokenSaver: { sessionRollover?: boolean; sessionRolloverMB?: number } | null | undefined;
  /** 우리가 띄운 탭이고 `--bg` 짧은 탭이 아니다. */
  ownTab: boolean;
  transcriptBytes: (sessionId: string) => number | null;
  latestMarker: (sessionId: string) => SessionRolloverInput['marker'];
  busy: boolean;
  nextIsSlash: boolean;
  liveBackgroundWork: boolean;
  recoverySourceOn: boolean;
  failedBefore: (markerId: string) => boolean;
  /** 조건 4-b·4-c 재료(파일 읽기) — 판정과 같은 것을 쓴다. `plan` 이 앞 조건을 다 본 뒤에만 부른다. */
  probes: (marker: (NonNullable<SessionRolloverInput['marker']> & { transcriptPath?: string }) | null) =>
    Pick<SessionRolloverInput, 'summaryReadable' | 'tailAfterSummary' | 'preCompactForMarker'>;
}

export function describeSessionRollover(input: SessionRolloverStatusInput): SessionRolloverStatus {
  const sw = resolveSessionRollover(input.agentConfig, input.tokenSaver);
  const transcriptBytes = input.sessionId ? input.transcriptBytes(input.sessionId) : null;
  if (input.rolling) return { switch: sw, transcriptBytes, rolling: true, plan: { roll: true } };
  const marker = input.sessionId ? input.latestMarker(input.sessionId) ?? null : null;
  const plan = planSessionRollover({
    switch: sw,
    headlessClaude: input.ownTab && !input.agentConfig?.provider && input.agentConfig?.executionMode !== 'interactive-terminal',
    transcriptBytes,
    marker,
    busy: input.busy,
    nextIsSlash: input.nextIsSlash,
    liveBackgroundWork: input.liveBackgroundWork,
    recoverySourceOn: input.recoverySourceOn,
    failedBefore: marker ? input.failedBefore(marker.id) : false,
    ...input.probes(marker),
  });
  return { switch: sw, transcriptBytes, rolling: false, plan };
}
