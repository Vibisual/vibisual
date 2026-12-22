/** 세션 목록의 낙관 반영과, 본 세션·포커스 빛 표시. */
import { isBackgroundShellTask, isPendingQueuedCommand } from '@vibisual/shared';
import { SESSION_ACK_GLOW_MS, SESSION_FOCUS_GLOW_MS, sessionRunStateOf } from '../../utils/sessionStatus.js';
import { requestJson, requestQuiet } from '../../utils/apiRequest.js';
import { dropSessionCommandHistory } from '../../components/IDE/commandHistory.js';
import { useRecentlyClosedSessionsStore } from '../recentlyClosedSessionsStore.js';
import { loadJSON, saveJSON, ACK_SUBAGENTS_KEY } from './storage.js';
import { notifyAgentTurnAck } from './storeRequests.js';
import type { SubAgent } from '@vibisual/shared';
import type { SessionRunState } from '@vibisual/shared';
import { type SessionFocusGlow } from '../../utils/sessionStatus.js';
import type { SetGraph, GetGraph } from './graphState.js';

// 여운 타이머(세션 id → 걷어낼 예약)는 모듈 스코프가 든다 — 그리는 자리가 다섯이라 하나가 언마운트돼도 시계가 가야 하고,
// 10초 뒤 스토어가 바뀌어야 다섯 자리가 함께 돌아온다.
const sessionGlowTimers = new Map<string, ReturnType<typeof setTimeout>>();

export interface SessionAckSlice {
  /** 사용자가 확인(ack)한 서브에이전트 id 집합. 탭 도트 색을 녹색(완료·미확인) → 회색(확인됨) 으로 전환할 때 사용.
   *  active → idle 전이 시 자동 해제(다음 완료는 다시 녹색).
   *  탭 클릭/메인영역 클릭/타이핑 시 set. */
  acknowledgedSubAgents: Record<string, true>;
  /** 눌러 들어간 세션의 여운(세션 id → 색·시각). 누름 = 확인이라 표식은 바로 걷히고 표시만 10초 남긴다. 휘발. */
  sessionFocusGlow: Record<string, SessionFocusGlow>;
  /** 낙관적 제거 인텐트 — subId → parentAgentId. 서버 DELETE 왕복/스냅샷 전에 탭을 즉시 감춘다(파생 시 차감). */
  pendingSubAgentRemovals: Record<string, string>;
  /** 낙관적 복원 인텐트 — subId → SubAgent stub. 서버 restore 전에 탭을 즉시 띄운다(파생 시 합산). */
  pendingSubAgentRestores: Record<string, SubAgent>;
  markSubAcknowledged: (subId: string) => void;
  /**
   * §2.4 (한도 정지) — 주황불 확인을 서버에 알려 `SubAgent.usageLimit` 을 걷는다(§3.1 — 스토어의 `subAgents` 를 고치지 않는다).
   * `subAgentIds` = 세션 하나, `agentIds` = 그 버블의 멈춘 세션 전부, `projects` = 그 프로젝트의 멈춘 세션 전부. 걷을 것이 없으면 왕복을 내지 않는다.
   */
  acknowledgeUsageLimit: (target: { subAgentIds?: string[]; agentIds?: string[]; projects?: string[] }) => void;
  /** §5.5 #17-47 (J) — 그 프로젝트의 한도로 멈춘 세션 전부를 잇는다. 대상은 서버가 고른다. 보내지 못했으면 false. */
  resumeUsageLimited: (project: string) => Promise<boolean>;
  /** 누른 색의 자국 — 그 세션이 10초간 그 색으로 뛴다. 찍는 곳은 [창과 버블] 목록 줄 하나뿐이다(색을 겨눈 손짓). 회색(`done`)은 찍지 않는다. */
  markSessionFocusGlow: (sessionId: string, state: SessionRunState, ms?: number) => void;
  /** 완료를 확인한 탭에 여운 — 초록이 5초간 뛰고 회색이 된다. **확인(ack)을 찍기 전에** 불러야 한다 — 걷고 나서 물으면 언제나 회색이다. */
  markSessionAckGlow: (sessionId: string) => void;
  /** 탭 닫기 — 서버 응답 전에 즉시 제거(낙관적). full-snapshot race 에도 유지된다. */
  optimisticRemoveSubAgent: (agentId: string, subAgentId: string) => void;
  /** 히스토리 세션 다시 열기 — 서버 응답 전에 즉시 탭 추가(낙관적). full-snapshot race 에도 유지된다. */
  optimisticRestoreSubAgent: (agentId: string, subAgent: SubAgent) => void;
  /** 인텐트 정리 — 권위 스냅샷이 제거/복원을 반영했을 때 호출. */
  clearPendingSubAgentIntent: (subAgentId: string) => void;
}

export const createSessionAckSlice = (set: SetGraph, get: GetGraph): SessionAckSlice => ({
  pendingSubAgentRemovals: {},
  pendingSubAgentRestores: {},
  optimisticRemoveSubAgent: (agentId, subAgentId) =>
    set((s) => {
      // §5.5 #17-23 ③ — 세션이 지워지면 그 세션의 명령 히스토리도 함께 지운다.
      //   세션 제거의 단일 창구(탭바·세션 요약·지휘통제실이 모두 이 액션을 지난다)라 여기 한 곳이면 된다.
      dropSessionCommandHistory(agentId, subAgentId);
      // §5.5 #17-52 — 「이전 세션」 목록이 방금 닫은 것을 앞에 세운다.
      useRecentlyClosedSessionsStore.getState().noteClosed(agentId, subAgentId);
      const nextRestores = { ...s.pendingSubAgentRestores };
      delete nextRestores[subAgentId];
      return {
        pendingSubAgentRemovals: { ...s.pendingSubAgentRemovals, [subAgentId]: agentId },
        pendingSubAgentRestores: nextRestores,
      };
    }),
  optimisticRestoreSubAgent: (agentId, subAgent) =>
    set((s) => {
      useRecentlyClosedSessionsStore.getState().forget(agentId, [subAgent.id]);
      const nextRemovals = { ...s.pendingSubAgentRemovals };
      delete nextRemovals[subAgent.id];
      return {
        pendingSubAgentRestores: { ...s.pendingSubAgentRestores, [subAgent.id]: subAgent },
        pendingSubAgentRemovals: nextRemovals,
      };
    }),
  clearPendingSubAgentIntent: (subAgentId) =>
    set((s) => {
      if (!(subAgentId in s.pendingSubAgentRemovals) && !(subAgentId in s.pendingSubAgentRestores)) return s;
      const nextRemovals = { ...s.pendingSubAgentRemovals };
      const nextRestores = { ...s.pendingSubAgentRestores };
      delete nextRemovals[subAgentId];
      delete nextRestores[subAgentId];
      return { pendingSubAgentRemovals: nextRemovals, pendingSubAgentRestores: nextRestores };
    }),
  acknowledgedSubAgents: loadJSON<Record<string, true>>(ACK_SUBAGENTS_KEY, {}),
  // (판올림 번호 발급 대기) 여운은 휘발이다 — `loadJSON` 으로 되살리지 않는다.
  sessionFocusGlow: {},
  markSessionFocusGlow: (sessionId, state, ms = SESSION_FOCUS_GLOW_MS) => {
    if (state === 'done') return;
    // 같은 세션을 다시 누르면 **시계를 새로 건다**(옛 예약이 살아 있으면 10초가 덜 차서 꺼진다).
    const prev = sessionGlowTimers.get(sessionId);
    if (prev !== undefined) clearTimeout(prev);
    sessionGlowTimers.set(sessionId, setTimeout(() => {
      sessionGlowTimers.delete(sessionId);
      set((s) => {
        if (!s.sessionFocusGlow[sessionId]) return {};
        const next = { ...s.sessionFocusGlow };
        delete next[sessionId];
        return { sessionFocusGlow: next };
      });
    }, ms));
    set((s) => ({
      // 기본 길이는 자국에 적지 않는다 — 적어 봐야 `sessionGlowLifespan` 이 같은 답을 내고,
      //   "수명이 따로 붙은 자국 = 확인 여운"이라는 읽기가 그대로 유지된다.
      sessionFocusGlow: {
        ...s.sessionFocusGlow,
        [sessionId]: { state, at: Date.now(), ...(ms === SESSION_FOCUS_GLOW_MS ? {} : { ms }) },
      },
    }));
  },
  markSessionAckGlow: (sessionId) => {
    const s = get();
    // **이미 자국이 있으면 건드리지 않는다**(목록 줄이 찍은 10초 자국이 5초로 잘린다 — #17-1). **이미 확인된 세션**도 곧바로 돌아간다(`handleInput` 핫패스).
    if (s.sessionFocusGlow[sessionId] || s.acknowledgedSubAgents[sessionId]) return;
    for (const [agentId, subs] of Object.entries(s.subAgents)) {
      const sub = subs.find((x) => x.id === sessionId);
      if (!sub) continue;
      // §5.5 #17-9 ⑲ — 도트와 같은 두 축으로 가른다(셸까지 `busy` 에 넣으면 셸만 남은 세션이 "실행 중"으로 읽힌다).
      const tasks = (s.runningSubagentTasks[agentId] ?? []).filter((t) => t.subAgentId === sessionId);
      const busy = tasks.some((t) => !isBackgroundShellTask(t));
      const shell = tasks.some((t) => isBackgroundShellTask(t));
      // §5.5 #17-18 (대기) — 도트를 그리는 그 재료 그대로. 줄 선 세션은 아래 조건에 걸리지
      //   않으므로(여운은 **걷히는 색**에만 있다) 결과적으로 자국을 남기지 않는다 — 맞는 동작이다.
      const pending = (s.queuedCommands[agentId] ?? []).some((c) => isPendingQueuedCommand(c) && c.subAgentId === sessionId);
      // **확인하기 직전의 색**이라야 한다(`acknowledged: false`) — 이 손짓으로 걷힐 표식이
      //   바로 그 색이기 때문이다. 조용하지 않은 세션(도는 중·실패)은 확인해도 색이 바뀌지
      //   않으므로 남길 것이 없다 — 여운은 **걷히는 색**에만 있다.
      const before = sessionRunStateOf(sub, false, busy, pending, shell);
      if (before === 'doneUnseen' || before === 'limited') {
        get().markSessionFocusGlow(sessionId, before, SESSION_ACK_GLOW_MS);
      }
      return;
    }
  },
  markSubAcknowledged: (subId) => {
    // (판올림 번호 발급 대기) **걷기 전에 자국부터** — 아래 확인이 돌면 그 색은 사라진다.
    get().markSessionAckGlow(subId);

    // §2.4 (한도 정지) — "봤다"는 손짓에 주황불 확인도 태운다. 아래 조기 반환보다 **앞에** 둔다 — 확인된 뒤 한도로 멎은 세션이 거기 묶이면 주황이 안 걷힌다.
    get().acknowledgeUsageLimit({ subAgentIds: [subId] });
    if (get().acknowledgedSubAgents[subId]) return;
    set((state) => {
      if (state.acknowledgedSubAgents[subId]) return state;
      const next: Record<string, true> = { ...state.acknowledgedSubAgents, [subId]: true };
      saveJSON(ACK_SUBAGENTS_KEY, next);
      return { acknowledgedSubAgents: next };
    });
    notifyAgentTurnAck(get().subAgents, subId);
  },
  acknowledgeUsageLimit: (target) => {
    const { subAgents, projectAgentCounts } = get();
    const wantedSubs = new Set(target.subAgentIds ?? []);
    const wantedAgents = new Set(target.agentIds ?? []);
    // 걷을 것이 있을 때만 부른다(세션 탭은 수시로 눌린다). 대상은 서버가 다시 정하므로(§3.1) 손짓 그대로 넘긴다.
    const worth = Object.entries(subAgents).some(([agentId, subs]) => subs.some(
      (sub) => sub.usageLimit !== undefined && (wantedAgents.has(agentId) || wantedSubs.has(sub.id)),
      // 다른 탭의 세션은 실려 오지 않으므로(구독 범위) 프로젝트 단위는 서버 집계로 본다.
    )) || (target.projects ?? []).some((name) => (projectAgentCounts[name]?.limited ?? 0) > 0);
    if (!worth) return;
    // 조용히 — 세션을 보면 따라가는 표식이다. 다음 확인이나 다음 명령이 같은 표식을 다시 걷는다.
    void requestQuiet('/api/usage-limit-ack', 'POST', {
      ...(target.subAgentIds?.length ? { subAgentIds: target.subAgentIds } : {}),
      ...(target.agentIds?.length ? { agentIds: target.agentIds } : {}),
      ...(target.projects?.length ? { projects: target.projects } : {}),
    });
  },
  resumeUsageLimited: async (project) => {
    // 실패는 누른 알약이 붉게 바뀌며 말한다(`ResumeStoppedPills`).
    return (await requestJson('/api/usage-limit-resume', 'POST', { project })).ok;
  },
});
