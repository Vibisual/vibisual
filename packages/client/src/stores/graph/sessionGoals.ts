/** 세션 목표·루프와 결과물 평가. */
import { isReadOnlyHookAgent } from '@vibisual/shared';
import { requestJson, requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { structuralShare } from '../structuralShare.js';
import { API_BASE } from './storeRequests.js';
import type {
  AgentFeedbackTargetType,
  AgentFeedbackVerdict,
  SessionLoopMode,
  SessionLoopContextMode,
  SessionGoal,
  VisualKindCard,
  GoalActionCard,
  SessionMessageLink,
  SessionGoalStatus,
  SessionGoalStepStatus,
} from '@vibisual/shared';
import { type RequestResult } from '../../utils/apiRequest.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface SessionGoalSlice {
  /** §4 — 좋아요/싫어요 평가 전송(targetId 별 upsert, verdict null = 철회). broadcast 되는 graph_snapshot 이 SSOT — 클라는 전송만. */
  setFeedback: (input: {
    agentId: string;
    subAgentId?: string | null;
    targetType: AgentFeedbackTargetType;
    targetId: string;
    verdict: AgentFeedbackVerdict | null;
    reason?: string;
    summary: string[];
  }) => void;
  /** §5.5 #17-11 — 세션 루프 저장(PUT). `enabled:true` 면 서버가 즉시 1회차를 발사한다. broadcast 가 SSOT — 낙관적 갱신 ❌. */
  saveSessionLoop: (input: {
    agentId: string;
    subAgentId: string;
    command: string;
    mode: SessionLoopMode;
    total?: number;
    intervalMs: number;
    stopOnError: boolean;
    /** §5.5 #17-11 ⑪·⑫(b) — 회차 사이 컨텍스트 처리(없음/압축/초기화). */
    contextMode: SessionLoopContextMode;
    /** §5.5 #17-11 ⑫(a) — 누적 예산 상한. 0·미설정이면 무제한. */
    maxCostUsd?: number;
    maxTokens?: number;
    maxDurationMs?: number;
    /** §5.5 #17-11 ⑫(c)(d)(e)(f) — 회차 프롬프트 규약. */
    progressFile?: string;
    oneTaskPerRound: boolean;
    commitEachRound: boolean;
    commandFile?: string;
    enabled: boolean;
  }) => Promise<RequestResult>;
  /** §5.5 #17-11 — 루프 정지(설정 유지) 또는 삭제. */
  endSessionLoop: (agentId: string, subAgentId: string, mode: 'stop' | 'delete') => Promise<RequestResult>;
  /** §5.5 #17-17 — graph_snapshot 의 세션 목표 반영. */
  applySessionGoals: (goals: Record<string, SessionGoal> | undefined) => void;
  applyVisualKinds: (kinds: Record<string, VisualKindCard> | undefined) => void;
  /** §5.5 #17-17 ⑫(a) — 스냅샷의 팔레트 반영. */
  applyGoalActions: (cards: GoalActionCard[] | undefined) => void;
  applySessionMessages: (links: SessionMessageLink[] | undefined) => void;
  /** §5.5 #17-17 ⑪(c) - 종류 카드 고정/해제. 고정한 카드는 시들지 않는다. */
  /**
   * §5.5 #17-17 ⑪(i) - 한 단계의 종류만 바꾼다. `steps` 문과 갈라져 있다 - 그쪽은 목록을
   * 통째로 사용자 소유로 바꾸므로, 종류 하나 고르자고 쓰면 세션이 자기 목록을 잃는다.
   * `kind` 가 null 이면 종류를 뗀다(중립 점).
   */
  setGoalStepKind: (input: { agentId: string; subAgentId: string; stepId: string; kind: string | null }) => Promise<void>;
  setVisualKindPinned: (key: string, pinned: boolean) => Promise<void>;
  /**
   * §5.5 #17-17 ⑫(b) — 팔레트 한 칸 고정·해제.
   * 팔레트 **목록을 고치는 문은 없다** — 목록은 배운 것에서 파생된다.
   */
  setGoalActionPinned: (id: string, pinned: boolean) => Promise<void>;
  /** §5.5 #17-17 ⑪(c) - 휴지통으로 보내거나 꺼낸다(씨앗은 버려지지 않는다 - 서버가 막는다). */
  setVisualKindTrashed: (key: string, trashed: boolean) => Promise<void>;
  /** §5.5 #17-17 — 목표 저장(PUT) — 문장 수정·상태 변경 모두 이 문. 서버가 revision·textChangedAt 을 판정하므로 낙관적 갱신 ❌. */
  saveSessionGoal: (input: {
    agentId: string;
    subAgentId: string;
    text: string;
    status?: SessionGoalStatus;
  }) => Promise<void>;
  /**
   * §5.5 #17-17 ⑪(d) — **사용자가** 단계 목록을 다시 세운다(끼워 넣기·삭제·순서).
   * 여기로 보낸 단계는 서버가 `authoredBy='user'` 로 박으므로 세션이 지우지 못한다.
   * 진행 신고(`/progress`)와 다른 문이다 — 그쪽은 에이전트도 쓰는 길이다.
   */
  setUserGoalSteps: (input: {
    agentId: string;
    subAgentId: string;
    /** §5.5 #17-17 ⑰(a) — `parallel` 은 행 표식("앞 단계와 같은 행"). 사용자 목록은 표식까지 완전한 진실이다. */
    steps: { text: string; status: SessionGoalStepStatus; kind?: string; confidence?: 'high' | 'low'; parallel?: boolean }[];
  }) => Promise<void>;
  /** §5.5 #17-17 — 목표 해제(삭제). */
  endSessionGoal: (agentId: string, subAgentId: string) => Promise<void>;
}

export const createSessionGoalSlice = (set: SetGraph, get: GetGraph): SessionGoalSlice => ({
  saveSessionLoop: async (input) => {
    // §5.5 #17-29 — 루프는 회차마다 큐에 명령을 넣는 또 하나의 입력구다. 훅 버블에는 걸지 않는다
    //   (서버도 같은 술어로 403 — 화면이 앞서가 "켜진 것처럼" 보이지 않게 여기서 먼저 끊는다).
    if (isReadOnlyHookAgent(get().agents.find((a) => a.id === input.agentId))) return { ok: false, status: 403, reason: 'forbidden' };
    return requestJson(`${API_BASE}/api/session-loop/${encodeURIComponent(input.agentId)}/${encodeURIComponent(input.subAgentId)}`, 'PUT', {
      command: input.command,
      mode: input.mode,
      ...(input.mode === 'count' ? { total: input.total } : {}),
      intervalMs: input.intervalMs,
      stopOnError: input.stopOnError,
      contextMode: input.contextMode,
      maxCostUsd: input.maxCostUsd ?? 0,
      maxTokens: input.maxTokens ?? 0,
      maxDurationMs: input.maxDurationMs ?? 0,
      progressFile: input.progressFile ?? '',
      oneTaskPerRound: input.oneTaskPerRound,
      commitEachRound: input.commitEachRound,
      commandFile: input.commandFile ?? '',
      enabled: input.enabled,
    });
  },
  endSessionLoop: (agentId, subAgentId, mode) => requestJson(
    `${API_BASE}/api/session-loop/${encodeURIComponent(agentId)}/${encodeURIComponent(subAgentId)}`, 'DELETE', { stopOnly: mode === 'stop' },
  ),
  // §5.5 #17-17 — 서버가 매 스냅샷에 전량을 싣는다(삭제도 곧 사라짐으로 반영).
  applySessionGoals: (goals) => set((s) => ({ sessionGoals: structuralShare(s.sessionGoals, goals ?? {}) })),
  applyVisualKinds: (kinds) => set((s) => ({ visualKinds: structuralShare(s.visualKinds, kinds ?? {}) })),
  applySessionMessages: (links) =>
    set((s) => {
      const next = links ?? [];
      // 스냅샷마다 새 배열로 온다 — 같은 내용(id·live)이면 참조를 지켜 캔버스 엣지가 다시 지어지지 않게 한다.
      if (
        s.sessionMessages.length === next.length
        && s.sessionMessages.every((l, i) => l.id === next[i]?.id && !!l.live === !!next[i]?.live && l.toAgentId === next[i]?.toAgentId)
      ) {
        return {};
      }
      return { sessionMessages: next };
    }),
  applyGoalActions: (cards) =>
    set((s) => {
      const next = cards ?? [];
      // 파생 목록이라 스냅샷마다 새 배열로 온다 — 내용이 같으면 **같은 참조를 유지**한다
      //   (팔레트가 매 프레임 새 참조를 받으면 끌고 있는 노드가 리렌더로 손에서 떨어진다).
      if (
        s.goalActions.length === next.length &&
        s.goalActions.every((c, i) => {
          const n = next[i];
          return !!n && c.id === n.id && c.useCount === n.useCount && !!c.pinned === !!n.pinned && c.kind === n.kind;
        })
      ) {
        return {};
      }
      return { goalActions: next };
    }),
  saveSessionGoal: async (input) => {
    await requestNotify(
      `${API_BASE}/api/session-goal/${encodeURIComponent(input.agentId)}/${encodeURIComponent(input.subAgentId)}`,
      'PUT',
      { text: input.text, ...(input.status ? { status: input.status } : {}) },
    );
  },
  setUserGoalSteps: async (input) => {
    await requestNotify(
      `${API_BASE}/api/session-goal/${encodeURIComponent(input.agentId)}/${encodeURIComponent(input.subAgentId)}/steps`,
      'PUT',
      { steps: input.steps },
    );
  },
  setGoalStepKind: async (input) => {
    const { agentId, subAgentId, stepId, kind } = input;
    await requestNotify(
      `${API_BASE}/api/session-goal/${encodeURIComponent(agentId)}/${encodeURIComponent(subAgentId)}/steps/${encodeURIComponent(stepId)}/kind`,
      'PUT',
      { kind },
    );
  },
  setGoalActionPinned: async (id, pinned) => {
    await requestNotify(`${API_BASE}/api/goal-action/pin`, 'POST', { id, pinned });
  },
  setVisualKindPinned: async (key, pinned) => {
    await requestNotify(`${API_BASE}/api/visual-kind/${encodeURIComponent(key)}/pin`, 'POST', { pinned });
  },
  setVisualKindTrashed: async (key, trashed) => {
    await requestNotify(`${API_BASE}/api/visual-kind/${encodeURIComponent(key)}/trash`, 'POST', { trashed });
  },
  endSessionGoal: async (agentId, subAgentId) => {
    await requestNotify(`${API_BASE}/api/session-goal/${encodeURIComponent(agentId)}/${encodeURIComponent(subAgentId)}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
  setFeedback: (input) => {
    void requestNotify(`${API_BASE}/api/agent-feedback`, 'POST', {
      agentId: input.agentId,
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      targetType: input.targetType,
      targetId: input.targetId,
      verdict: input.verdict,
      ...(input.reason?.trim() ? { reason: input.reason.trim() } : {}),
      summary: input.summary,
    });
  },
});
