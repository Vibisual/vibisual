/** 에이전트가 남긴 카드 — 완료 신고 · 질문 · 검토 · 목록 · 평가와 메모(§4). */
import type { AgentReport, AgentQuestions, AgentReview, AgentList, AgentFeedback, SessionMemo } from '@vibisual/shared';
import { AGENT_REPORT_MAX_PER_AGENT, AGENT_QUESTIONS_MAX_PER_AGENT, AGENT_REVIEWS_MAX_PER_AGENT, AGENT_LISTS_MAX_PER_AGENT, AGENT_FEEDBACK_MAX_PER_AGENT } from '@vibisual/shared';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AgentCardsHost = Pick<ProjectGraph, 'bumpMutationVersion' | 'memoSlice' | 'fileHistory'>;

export class AgentCards {
  constructor(private readonly graph: AgentCardsHost) {}

  /** §4 — 에이전트 작업 신고(did/userActions 색 구분용). 영속(ProjectCheckpoint.agentReports), 캡 = AGENT_REPORT_MAX_PER_AGENT. */
  agentReports = new VersionedMap<string, AgentReport[]>();
  /** §5.5 #17-36 — 메인 탭(세션 미선택) 스티키 메모. 세션 탭 메모는 `SubAgent.memos` 에 있다. 영속(ProjectCheckpoint.agentMemos), 열린 장수에만 상한. */
  agentMemos = new VersionedMap<string, SessionMemo[]>();
  canvasMemos = new VersionedMap<string, SessionMemo[]>();
  deletedCanvasMemos = new Map<string, string[]>();
  /** §4 — 에이전트 질문 카드(질문 + 제안 프롬프트). 영속(ProjectCheckpoint.agentQuestions), 캡 = AGENT_QUESTIONS_MAX_PER_AGENT. */
  agentQuestions = new VersionedMap<string, AgentQuestions[]>();
  /** §4 — 에이전트 검수 요청 카드(changes/checkpoints). 영속(ProjectCheckpoint.agentReviews), 캡 = AGENT_REVIEWS_MAX_PER_AGENT. */
  agentReviews = new VersionedMap<string, AgentReview[]>();
  /** §4 — 에이전트 번호 목록 정렬 카드. 영속(ProjectCheckpoint.agentLists), 캡 = AGENT_LISTS_MAX_PER_AGENT. */
  agentLists = new VersionedMap<string, AgentList[]>();
  /** §4 — 에이전트 피드백(좋아요/싫어요 → 규칙 되먹임). 영속(ProjectCheckpoint.agentFeedbacks), 캡 = AGENT_FEEDBACK_MAX_PER_AGENT. */
  agentFeedbacks = new VersionedMap<string, AgentFeedback[]>();

  /** §4 — 작업 신고 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-report` 로 보낸 did/userActions 신고. */
  addAgentReport(report: AgentReport): void {
    const list = this.agentReports.get(report.agentId) ?? [];
    list.push(report);
    if (list.length > AGENT_REPORT_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_REPORT_MAX_PER_AGENT);
    }
    this.agentReports.set(report.agentId, list);
    this.graph.bumpMutationVersion();
  }

  /** §4 — 작업 신고 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentReportsRecord(): Record<string, AgentReport[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentReports.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentReports', this.agentReports, () => {
      if (this.agentReports.size === 0) return undefined;
      const out: Record<string, AgentReport[]> = {};
      for (const [k, v] of this.agentReports) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  /**
   * §5.5 #17-36 — 메인 탭 스티키 메모 **전체 교체**(부분 갱신 ❌ — `setSessionMemos` 와 같은 규약).
   * 빈 목록이면 항목 자체를 지운다(빈 배열만 남은 좀비 키를 만들지 않는다).
   */
  setAgentMemos(agentId: string, memos: SessionMemo[]): boolean {
    const before = JSON.stringify(this.agentMemos.get(agentId) ?? []);
    if (memos.length > 0) this.agentMemos.set(agentId, memos);
    else this.agentMemos.delete(agentId);
    const after = JSON.stringify(this.agentMemos.get(agentId) ?? []);
    if (after === before) return false;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 영구 삭제는 복구용 저장본에서도 되살리지 않는다. */
  markCanvasMemoDeleted(project: string, id: string): void {
    this.deletedCanvasMemos.set(project, [...new Set([...this.getDeletedCanvasMemoIds(project), id])]);
    this.graph.bumpMutationVersion();
  }

  getDeletedCanvasMemoIds(project: string): string[] {
    return this.deletedCanvasMemos.get(project) ?? [];
  }

  getCanvasMemos(project: string): SessionMemo[] {
    return this.canvasMemos.get(project) ?? [];
  }

  setCanvasMemos(project: string, memos: SessionMemo[]): void {
    // 빈 배열도 삭제 결과다. identity의 이전 판본이 지운 메모를 되살리지 않게 보존한다.
    this.canvasMemos.set(project, memos);
    this.graph.bumpMutationVersion();
  }

  getCanvasMemosRecord(): Record<string, SessionMemo[]> {
    return this.graph.memoSlice('canvasMemos', this.canvasMemos, () => Object.fromEntries(this.canvasMemos));
  }

  getAgentMemos(agentId: string): SessionMemo[] {
    return this.agentMemos.get(agentId) ?? [];
  }

  /** §5.5 #17-36 — 메모 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentMemosRecord(): Record<string, SessionMemo[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentMemos.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentMemos', this.agentMemos, () => {
      if (this.agentMemos.size === 0) return undefined;
      const out: Record<string, SessionMemo[]> = {};
      for (const [k, v] of this.agentMemos) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  /** §4 — 질문 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-questions` 로 보낸 질문 + 제안 프롬프트. */
  addAgentQuestions(q: AgentQuestions): void {
    const list = this.agentQuestions.get(q.agentId) ?? [];
    list.push(q);
    if (list.length > AGENT_QUESTIONS_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_QUESTIONS_MAX_PER_AGENT);
    }
    this.agentQuestions.set(q.agentId, list);
    this.graph.bumpMutationVersion();
  }

  /** §4 — 질문 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentQuestionsRecord(): Record<string, AgentQuestions[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentQuestions.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentQuestions', this.agentQuestions, () => {
      if (this.agentQuestions.size === 0) return undefined;
      const out: Record<string, AgentQuestions[]> = {};
      for (const [k, v] of this.agentQuestions) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  /** §4 — 검수 요청 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-review` 로 보낸 검수 요청. */
  addAgentReview(review: AgentReview): void {
    const list = this.agentReviews.get(review.agentId) ?? [];
    list.push(review);
    if (list.length > AGENT_REVIEWS_MAX_PER_AGENT) {
      list.splice(0, list.length - AGENT_REVIEWS_MAX_PER_AGENT);
    }
    this.agentReviews.set(review.agentId, list);
    this.graph.bumpMutationVersion();
  }

  /** §4 — 검수 요청 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentReviewsRecord(): Record<string, AgentReview[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentReviews.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentReviews', this.agentReviews, () => {
      if (this.agentReviews.size === 0) return undefined;
      const out: Record<string, AgentReview[]> = {};
      for (const [k, v] of this.agentReviews) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  rememberTeamReview(agentId: string, cardId: string, location: NonNullable<AgentReview['teamReview']>): boolean {
    const cards = this.agentReviews.get(agentId);
    if (!cards?.some((card) => card.id === cardId)) return false;
    this.agentReviews.set(agentId, cards.map((card) => card.id === cardId ? { ...card, teamReview: location } : card));
    this.graph.bumpMutationVersion();
    return true;
  }

  /** §4 — 번호 목록 정렬 카드 추가(append + ring buffer 캡). 커스텀/스폰 에이전트가 `POST /api/agent-list` 로 보낸 번호 목록. */
  addAgentList(list: AgentList): void {
    const arr = this.agentLists.get(list.agentId) ?? [];
    arr.push(list);
    if (arr.length > AGENT_LISTS_MAX_PER_AGENT) {
      arr.splice(0, arr.length - AGENT_LISTS_MAX_PER_AGENT);
    }
    this.agentLists.set(list.agentId, arr);
    this.graph.bumpMutationVersion();
  }

  /** §4 — 번호 목록 정렬 카드 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentListsRecord(): Record<string, AgentList[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentLists.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentLists', this.agentLists, () => {
      if (this.agentLists.size === 0) return undefined;
      const out: Record<string, AgentList[]> = {};
      for (const [k, v] of this.agentLists) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  /** §4 — 피드백 upsert(targetId 별 1건 — 재평가는 verdict 교체). `verdict:null` 은 평가 철회. 캡 = AGENT_FEEDBACK_MAX_PER_AGENT. */
  setAgentFeedback(feedback: AgentFeedback): void {
    const arr = (this.agentFeedbacks.get(feedback.agentId) ?? []).filter(
      (f) => !(f.targetType === feedback.targetType && f.targetId === feedback.targetId),
    );
    arr.push(feedback);
    if (arr.length > AGENT_FEEDBACK_MAX_PER_AGENT) {
      arr.splice(0, arr.length - AGENT_FEEDBACK_MAX_PER_AGENT);
    }
    this.agentFeedbacks.set(feedback.agentId, arr);
    this.graph.bumpMutationVersion();
  }

  /** §4 — 피드백 철회(그 target 의 기존 평가 제거). 제거했으면 true. */
  removeAgentFeedback(agentId: string, targetType: string, targetId: string): boolean {
    const arr = this.agentFeedbacks.get(agentId);
    if (!arr) return false;
    const next = arr.filter((f) => !(f.targetType === targetType && f.targetId === targetId));
    if (next.length === arr.length) return false;
    if (next.length === 0) this.agentFeedbacks.delete(agentId);
    else this.agentFeedbacks.set(agentId, next);
    this.graph.bumpMutationVersion();
    return true;
  }

  /** §4 — 피드백 전체 맵(broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getAgentFeedbacksRecord(): Record<string, AgentFeedback[]> | undefined {
    // §9 (2d) — 소스 맵이 그대로면 순회조차 안 한다(`memoSlice` 주석).
    //   값 배열은 `list.push(...)` 뒤에 반드시 `this.agentFeedbacks.set(...)` 을 다시 부르는 것을
    //   확인했다 — 그래서 제자리 append 도 `VersionedMap` 이 잡는다.
    return this.graph.memoSlice('agentFeedbacks', this.agentFeedbacks, () => {
      if (this.agentFeedbacks.size === 0) return undefined;
      const out: Record<string, AgentFeedback[]> = {};
      for (const [k, v] of this.agentFeedbacks) out[k] = this.graph.fileHistory.stableCopy(v);
      return out;
    });
  }

  /** §4 — 한 에이전트의 피드백 목록(스폰 다이제스트 주입/distill 용). */
  getAgentFeedbacksForAgent(agentId: string): AgentFeedback[] {
    return [...(this.agentFeedbacks.get(agentId) ?? [])];
  }
}
