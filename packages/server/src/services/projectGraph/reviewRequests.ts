/** 사람이 판정하는 검수 요청 카드(§5.16). */
import type { ReviewRequest, ReviewDecision, ReviewFileChange } from '@vibisual/shared';
import { REVIEW_FILES_MAX, REVIEW_DIFF_MAX_BYTES, REVIEW_REQUESTS_MAX_PER_PROJECT, REVIEW_DECISIONS_MAX, REVIEW_REASON_MAX } from '@vibisual/shared';
import { sanitizeReviewRequestOnLoad } from '../graphLoadSanitize.js';
import { idTail } from './graphShared.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ReviewRequestsHost = Pick<ProjectGraph, 'bumpMutationVersion'>;

export class ReviewRequests {
  constructor(private readonly graph: ReviewRequestsHost) {}

  /** §5.16 — 리뷰·승인 레인(격리 변경분 + 사람이 내린 결정 이력). */
  reviewRequests = new Map<string, ReviewRequest>();
  /** 리뷰·결정 id 발급 카운터. 같은 밀리초에 둘을 만들어도 id 가 겹치지 않게 한다. */
  private reviewIdCounter = 0;

  // ─── §5.16 — 리뷰·승인 레인 (머지 전에 사람이 붙잡는 자리) ───

  /**
   * §5.16 — **id 발급은 여기서만.** 캡(`REVIEW_REQUESTS_MAX_PER_PROJECT`)은 프로젝트별이고, 넘치면 결정이 끝난 것부터 오래된 순으로 버린다
   * (판단 전인 pending 을 치우면 그 변경분이 본선에 갈 길이 사라진다).
   */
  createReviewRequest(input: {
    projectName: string;
    parentProjectName?: string;
    agentId: string;
    subAgentId?: string;
    worktreeNodeId?: string;
    worktreePath: string;
    branch?: string;
    baseBranch?: string;
    sourceCommit?: string;
    captureComplete?: boolean;
    files: ReviewFileChange[];
    filesTruncated?: boolean;
    diff: string;
    diffTruncated?: boolean;
  }): ReviewRequest {
    this.reviewIdCounter += 1;
    const now = Date.now();
    const files = input.files.slice(0, REVIEW_FILES_MAX);
    const req: ReviewRequest = {
      id: `review-${now.toString(36)}-${this.reviewIdCounter.toString(36)}-${idTail()}`,
      projectName: input.projectName,
      ...(input.parentProjectName ? { parentProjectName: input.parentProjectName } : {}),
      agentId: input.agentId,
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      ...(input.worktreeNodeId ? { worktreeNodeId: input.worktreeNodeId } : {}),
      worktreePath: input.worktreePath,
      ...(input.branch ? { branch: input.branch } : {}),
      ...(input.baseBranch ? { baseBranch: input.baseBranch } : {}),
      ...(input.sourceCommit ? { sourceCommit: input.sourceCommit } : {}),
      ...(input.captureComplete !== undefined ? { captureComplete: input.captureComplete } : {}),
      files,
      ...(input.filesTruncated === true || files.length < input.files.length ? { filesTruncated: true } : {}),
      diff: input.diff.slice(0, REVIEW_DIFF_MAX_BYTES),
      ...(input.diffTruncated === true || input.diff.length > REVIEW_DIFF_MAX_BYTES ? { diffTruncated: true } : {}),
      status: 'pending',
      decisions: [],
      createdAt: now,
      updatedAt: now,
    };
    this.reviewRequests.set(req.id, req);
    this.pruneReviewRequests(req.projectName);
    this.graph.bumpMutationVersion();
    return req;
  }

  /** 프로젝트당 개수 캡 — 결정이 끝난 것부터 오래된 순으로 버린다(pending 은 남긴다). */
  private pruneReviewRequests(projectName: string): void {
    const mine = [...this.reviewRequests.values()].filter((r) => r.projectName === projectName);
    if (mine.length <= REVIEW_REQUESTS_MAX_PER_PROJECT) return;
    const decided = mine
      .filter((r) => r.status !== 'pending')
      .sort((a, b) => a.updatedAt - b.updatedAt);
    let over = mine.length - REVIEW_REQUESTS_MAX_PER_PROJECT;
    for (const r of decided) {
      if (over <= 0) break;
      this.reviewRequests.delete(r.id);
      over -= 1;
    }
    // 전부 pending 이라 못 줄였으면 그대로 둔다 — 판단 대기분을 버리는 것보다 낫다.
  }

  getReviewRequest(id: string): ReviewRequest | undefined {
    return this.reviewRequests.get(id);
  }

  /** 모든 리뷰 (스냅샷/체크포인트 직렬화 공통). */
  getReviewRequests(): ReviewRequest[] {
    return [...this.reviewRequests.values()];
  }

  /** 아직 결정 안 난 리뷰가 있으면 새로 만들지 않는다(§5.16 (d)). 보류(`held`)도 판단 중이다. */
  findOpenReviewRequestByAgent(agentId: string): ReviewRequest | undefined {
    let best: ReviewRequest | undefined;
    for (const r of this.reviewRequests.values()) {
      if (r.agentId !== agentId) continue;
      if (r.status !== 'pending' && r.status !== 'held') continue;
      if (!best || r.createdAt > best.createdAt) best = r;
    }
    return best;
  }

  /**
   * §5.16 — id/시각은 서버가 stamp. `status` 는 마지막 결정의 파생값으로 여기서만 계산한다(§3.1).
   * 승인 후 병합이 실패하면(`mergeOk === false`) `pending` 으로 되돌려 다시 승인할 자리를 남긴다(실패는 결정 이력에 남는다).
   */
  recordReviewDecision(
    id: string,
    input: Omit<ReviewDecision, 'id' | 'decidedAt'> & { decidedAt?: number },
  ): ReviewRequest | null {
    const req = this.reviewRequests.get(id);
    if (!req || (req.status !== 'pending' && req.status !== 'held')) return null;
    this.reviewIdCounter += 1;
    const now = input.decidedAt ?? Date.now();
    const decision: ReviewDecision = {
      id: `rdec-${now.toString(36)}-${this.reviewIdCounter.toString(36)}-${idTail()}`,
      kind: input.kind,
      ...(input.reason ? { reason: input.reason.slice(0, REVIEW_REASON_MAX) } : {}),
      decidedAt: now,
      ...(input.mergeOk !== undefined ? { mergeOk: input.mergeOk } : {}),
      ...(input.mergeError ? { mergeError: input.mergeError } : {}),
      ...(input.conflicts && input.conflicts.length > 0 ? { conflicts: input.conflicts.slice(0, REVIEW_FILES_MAX) } : {}),
      ...(input.reworkDispatched !== undefined ? { reworkDispatched: input.reworkDispatched } : {}),
    };
    req.decisions.push(decision);
    if (req.decisions.length > REVIEW_DECISIONS_MAX) {
      req.decisions.splice(0, req.decisions.length - REVIEW_DECISIONS_MAX);
    }
    req.status = decision.kind === 'approve'
      ? (decision.mergeOk === false ? 'pending' : 'approved')
      : decision.kind === 'reject' ? 'rejected' : 'held';
    req.updatedAt = now;
    this.graph.bumpMutationVersion();
    return req;
  }

  /** 사람이 치운다 — 서버가 결정 안 난 리뷰를 스스로 지우지는 않는다(§5.16 경계). */
  deleteReviewRequest(id: string): boolean {
    const removed = this.reviewRequests.delete(id);
    if (removed) this.graph.bumpMutationVersion();
    return removed;
  }

  /** 기존 ID 그대로 수용 (체크포인트 복원/머지용). */
  acceptReviewRequest(req: ReviewRequest): boolean {
    if (this.reviewRequests.has(req.id)) return false;
    this.reviewRequests.set(req.id, sanitizeReviewRequestOnLoad(req));
    this.graph.bumpMutationVersion();
    return true;
  }
}
