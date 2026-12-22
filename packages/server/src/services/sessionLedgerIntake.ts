/**
 * §5.26 (K-a) ⓐ — 지시 원문을 장부로 들이는 자리들(큐 명령·덧말·훅 프롬프트)의 공통 판정. 라우트 밖으로 빼 시험한다.
 * 적기 실패는 명령을 막지 않는다 — 장부는 보조 기록이고, 빠진 건수는 색인의 `unrecorded` 가 센다.
 */
import { createHash } from 'node:crypto';
import type { SessionLedgerOrigin } from '@vibisual/shared';
import type { SessionLedgerRecordInput, SessionLedgerRecordResult } from './sessionLedger.js';

/**
 * 훅 프롬프트의 멱등 키. 같은 말을 두 번 쳐도 두 줄이어야 하므로 대화록 크기(그 순간 위치)를 섞는다 —
 * 같은 이벤트가 두 번 와도 위치가 같아 한 줄로 남는다.
 */
export function hookDirectiveId(sessionId: string, prompt: string, transcriptBytes: number | null): string {
  const h = createHash('sha1').update(prompt).digest('hex').slice(0, 16);
  return `hook:${sessionId}:${transcriptBytes ?? 0}:${h}`;
}

/**
 * 큐 명령 중 사람의 지시가 아닌 것(내부 슬래시·엣지 전달·자기 예약·자동 이어가기·조용한 명령·검증 런 후속·세션 루프 회차·
 * loopback 입구로 들어온 명령)은 장부에 넣지 않는다.
 */
export function isLedgerDirectiveCommand(cmd: {
  silent?: boolean; internalSlash?: boolean; edgeId?: string; orchestraSelf?: boolean; autoContinueOf?: string; loopFollowUp?: boolean;
  sessionLoopRound?: boolean; agentIngress?: boolean;
}): boolean {
  return !cmd.silent && !cmd.internalSlash && !cmd.edgeId && !cmd.orchestraSelf && !cmd.autoContinueOf && !cmd.loopFollowUp
    && !cmd.sessionLoopRound && !cmd.agentIngress;
}

/**
 * 세션 루프 회차인가 — 회차를 만드는 자리가 단 표식(`sessionLoopRound`)이 먼저고, 표식이 없는 옛 명령은 루프가 기다리는 명령 id 로 본다.
 * 회차 id 는 매번 달라 멱등 키가 막지 못한다(§5.26 (K-a) "적지 않는 것").
 */
export function isSessionLoopRoundCommand(
  cmd: { id: string; sessionLoopRound?: number },
  loop: { pendingCommandId?: string } | null | undefined,
): boolean {
  return typeof cmd.sessionLoopRound === 'number' || (Boolean(loop?.pendingCommandId) && loop!.pendingCommandId === cmd.id);
}

/**
 * 한 턴으로 나간 명령에서 장부에 적을 조각. 합치기(§5.5 #17-18)가 사람 명령과 loopback 명령을 한 턴으로 묶었으면 사람 조각만
 * 제 id 로 따로 적는다 — 묶인 글자 그대로 적으면 에이전트가 넣은 글이 사람 지시가 된다. 섞이지 않았으면 종전대로 합친 글 한 줄.
 */
export function ledgerDirectivePieces(
  base: { id: string; text: string; agentIngress?: true },
  baseTextBeforeMerge: string,
  absorbed: readonly { id: string; text: string; agentIngress?: true }[],
): { id: string; text: string }[] {
  const mixed = Boolean(base.agentIngress) || absorbed.some((c) => c.agentIngress);
  if (!mixed) return [{ id: base.id, text: base.text }];
  return [{ id: base.id, text: baseTextBeforeMerge, agentIngress: base.agentIngress }, ...absorbed]
    .filter((c) => !c.agentIngress && c.text.trim())
    .map((c) => ({ id: c.id, text: c.text }));
}

/**
 * 훅 `UserPromptSubmit` 이 우리가 조립한 턴인가(§5.26 (E)·(K-a)). 탭에 붙은 세션이면 그렇고, 아직 세션 UUID 를 기다리는 우리 탭
 * (새 탭·fresh 부활·교대 — env 로 실려 온 `subAgentId`)이 보낸 첫 훅도 그렇다. CMD 탭(`ownerTermId`)은 우리가 조립하지 않는다.
 */
export function isHookTurnAssembledByUs(input: {
  ownerTermId?: string;
  /** 이 세션 UUID 가 붙은 우리 탭이 있다. */
  boundToTab: boolean;
  /** 훅을 보낸 탭(env `VIBISUAL_SUBAGENT_ID`) — 없거나 모르면 `undefined`. */
  declaredSub?: { sessionId?: string; headless: boolean } | undefined;
}): boolean {
  if (input.ownerTermId) return false;
  if (input.boundToTab) return true;
  const d = input.declaredSub;
  return Boolean(d?.headless) && !d!.sessionId;
}

export interface LedgerDirectiveInput {
  projectName: string | null | undefined;
  lineageId: string;
  id: string;
  text: string;
  origin: SessionLedgerOrigin;
  agentId?: string;
  subAgentId?: string;
  rootSessionId?: string;
}

/** 지시 한 줄을 적는다. 프로젝트를 모르거나 글이 비면 아무것도 안 한다(`null`). */
export function recordLedgerDirective(
  record: (input: SessionLedgerRecordInput) => SessionLedgerRecordResult,
  input: LedgerDirectiveInput,
  log?: (message: string, err: unknown) => void,
): SessionLedgerRecordResult | null {
  if (!input.projectName || !input.lineageId || !input.text.trim()) return null;
  try {
    return record({
      projectName: input.projectName,
      lineageId: input.lineageId,
      id: input.id,
      kind: 'directive',
      text: input.text,
      origin: input.origin,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      ...(input.rootSessionId ? { rootSessionId: input.rootSessionId } : {}),
    });
  } catch (err) {
    log?.('[session-ledger] record failed', err);
    return null;
  }
}
