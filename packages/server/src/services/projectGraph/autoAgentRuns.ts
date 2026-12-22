/** 자동 에이전트의 요약과 실행 기록 · 재작업 횟수(§5.3 #10-3). */
import type { AutoAgentSummary, AutoAgentRun, AutoAgentRunStatus, VerificationAttempt, EscalationReason } from '@vibisual/shared';
import { AUTO_AGENT_RUN_MAX_PER_AGENT, AUTO_AGENT_RUN_DEFAULT_REWORK_BUDGET } from '@vibisual/shared';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AutoAgentRunsHost = Pick<ProjectGraph, 'memoSlice' | 'bumpMutationVersion'>;

export class AutoAgentRuns {
  constructor(private readonly graph: AutoAgentRunsHost) {}

  /** §5.3 #10-2 — Auto Agent 가 생성한 서브 군의 메타. 영속(ProjectCheckpoint.autoAgentSummaries). */
  autoAgentSummaries = new VersionedMap<string, AutoAgentSummary>();
  /** §5.3 #10-3 — 검증 런(최신이 뒤). 영속(ProjectCheckpoint.autoAgentRuns), 캡 = AUTO_AGENT_RUN_MAX_PER_AGENT. 요청마다 레코드가 늘어난다(덮어쓰지 않는다). */
  autoAgentRuns = new VersionedMap<string, AutoAgentRun[]>();

  getAutoAgentSummary(autoAgentId: string): AutoAgentSummary | null {
    return this.autoAgentSummaries.get(autoAgentId) ?? null;
  }

  /** §5.3 #10-2 — 런타임이 phase 를 진행할 때 부른다. */
  setAutoAgentSummary(autoAgentId: string, summary: AutoAgentSummary): void {
    this.autoAgentSummaries.set(autoAgentId, summary);
  }

  /** §5.3 #10-2 — 부분 갱신(phase·finalSummary 등). */
  updateAutoAgentSummary(autoAgentId: string, patch: Partial<AutoAgentSummary>): AutoAgentSummary | null {
    const existing = this.autoAgentSummaries.get(autoAgentId);
    if (!existing) return null;
    const next: AutoAgentSummary = { ...existing, ...patch };
    this.autoAgentSummaries.set(autoAgentId, next);
    return next;
  }

  /** §5.3 #10-2 — broadcast 스냅샷용 전체 맵. */
  getAutoAgentSummaries(): Record<string, AutoAgentSummary> {
    // §9 (2d) — **얕은** 사본이라 값 객체를 제자리로 고쳐도 공유 참조를 통해 그대로 보인다.
    //   그래서 여기서 memo 가 놓칠 수 있는 것은 **키 변경뿐**이고, 그건 `VersionedMap` 이 전부 잡는다.
    return this.graph.memoSlice('autoAgentSummaries', this.autoAgentSummaries, () =>
      Object.fromEntries(this.autoAgentSummaries));
  }

  // §5.3 #10-3 — 검증 런. 완료를 LLM 의 문장이 아니라 서버가 보관한 증거로 판정한다 — `ok`·`verified` 는 이 클래스가 계산하고 에이전트는 주장할 수 없다.

  /** 새 검증 런 시작. 같은 auto-agent 의 이전 런은 지우지 않고 뒤에 쌓는다. */
  createAutoAgentRun(params: {
    autoAgentId: string;
    userRequest: string;
    acceptanceCriteria?: string[];
    baselineRevision?: string;
    reworkBudget?: number;
    selfTest?: boolean;
  }): AutoAgentRun {
    const run: AutoAgentRun = {
      runId: `run-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      autoAgentId: params.autoAgentId,
      userRequest: params.userRequest,
      acceptanceCriteria: params.acceptanceCriteria ?? [],
      baselineRevision: params.baselineRevision,
      attempts: [],
      reworkUsed: 0,
      reworkBudget: params.reworkBudget ?? AUTO_AGENT_RUN_DEFAULT_REWORK_BUDGET,
      status: 'running',
      selfTest: params.selfTest,
      startedAt: Date.now(),
    };
    const list = this.autoAgentRuns.get(params.autoAgentId) ?? [];
    list.push(run);
    // ring buffer — 오래된 런부터 밀어낸다.
    while (list.length > AUTO_AGENT_RUN_MAX_PER_AGENT) list.shift();
    this.autoAgentRuns.set(params.autoAgentId, list);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** runId 로 런 조회 (어느 auto-agent 소속이든) */
  getAutoAgentRun(runId: string): AutoAgentRun | null {
    for (const list of this.autoAgentRuns.values()) {
      const found = list.find((r) => r.runId === runId);
      if (found) return found;
    }
    return null;
  }

  /** 그 auto-agent 의 가장 최근 running 런 (없으면 null) */
  getActiveAutoAgentRun(autoAgentId: string): AutoAgentRun | null {
    const list = this.autoAgentRuns.get(autoAgentId) ?? [];
    for (let i = list.length - 1; i >= 0; i--) {
      const run = list[i]!;
      if (run.status === 'running') return run;
    }
    return null;
  }

  /**
   * 검증 증거 1건 적재.
   * **`ok` 는 인자로 받지 않고 `exitCode === 0` 으로 서버가 계산한다** — 에이전트가
   * "통과했다"고 주장하는 것과 실제로 통과한 것을 구분하기 위한 지점이다.
   */
  appendVerificationAttempt(
    runId: string,
    attempt: Omit<VerificationAttempt, 'id' | 'ok'>,
  ): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    run.attempts.push({
      ...attempt,
      id: `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
      ok: attempt.exitCode === 0,
    });
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 재작업 1회 소모. 예산을 넘겼으면 false (호출부가 에스컬레이션한다). */
  consumeAutoAgentRework(runId: string): { run: AutoAgentRun; withinBudget: boolean } | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    const next = run.reworkUsed + 1;
    if (next > run.reworkBudget) return { run, withinBudget: false };
    run.reworkUsed = next;
    this.graph.bumpMutationVersion();
    return { run, withinBudget: true };
  }

  /**
   * 런을 닫는다.
   * **`verified` 는 통과 증거가 1개 이상일 때만 허용** — 증거 없이 verified 를 요청하면
   * `escalated`(`no-evidence`) 로 떨어진다. 이것이 "완료는 서버가 소유한다"의 집행 지점이다.
   */
  closeAutoAgentRun(
    runId: string,
    desired: AutoAgentRunStatus,
    escalation?: EscalationReason,
  ): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    if (desired === 'verified' && !run.attempts.some((a) => a.ok)) {
      run.status = 'escalated';
      run.escalation = 'no-evidence';
    } else {
      run.status = desired;
      run.escalation = desired === 'escalated' ? (escalation ?? 'verification-failed') : undefined;
    }
    run.endedAt = Date.now();
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 판정 기록 (표시용 — 판정 자체로 런이 닫히지는 않는다) */
  setAutoAgentRunVerdict(runId: string, verdict: AutoAgentRun['lastVerdict'], reason?: string): AutoAgentRun | null {
    const run = this.getAutoAgentRun(runId);
    if (!run) return null;
    run.lastVerdict = verdict;
    run.lastVerdictReason = reason;
    this.graph.bumpMutationVersion();
    return run;
  }

  /** 전체 런 맵 (broadcast 스냅샷·체크포인트용) */
  getAutoAgentRunsRecord(): Record<string, AutoAgentRun[]> | undefined {
    // §9 (2d) — 얕은 사본(위 `getAutoAgentSummaries` 와 같은 이유). `appendVerificationAttempt`
    //   가 `run.attempts` 를 제자리로 민다는 사실이 여기서 문제가 안 되는 까닭도 그것이다.
    return this.graph.memoSlice('autoAgentRuns', this.autoAgentRuns, () => {
      if (this.autoAgentRuns.size === 0) return undefined;
      return Object.fromEntries(this.autoAgentRuns);
    });
  }
}
