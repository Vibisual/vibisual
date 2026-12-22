/** 에이전트 사이의 작업 엣지 — 만들기 · 짝 맞추기 · 되돌림 세기(§5.4). */
import type {
  TaskEdge,
  TaskEdgeStatus,
  TaskEdgeForwardMode,
  TaskEdgeKind,
  TaskEdgeMessageFormat,
  TaskEdgeReturnFormat,
  TaskEdgePriority,
  TaskEdgeCritiqueTiming,
  TaskEdgeCritiqueAuthority,
  TaskEdgeCommandMode,
} from '@vibisual/shared';
import { TASK_EDGE_AUTO_REWORK_COMMAND_LABEL } from '@vibisual/shared';
import { applyTaskEdgeStatus, type TaskEdgeStatusOptions } from '../taskEdgeStatus.js';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type TaskEdgesHost = Pick<ProjectGraph, 'resolveAgentTabProject' | 'getPrimaryProjectName' | 'memoSlice'>;

export class TaskEdges {
  constructor(private readonly graph: TaskEdgesHost) {}

  /** 에이전트 간 작업 흐름 엣지 (TaskEdge ID → TaskEdge) */
  taskEdges = new VersionedMap<string, TaskEdge>();

  createTaskEdge(
    sourceAgentId: string,
    targetAgentId: string,
    command: string,
    forwardMode: TaskEdgeForwardMode,
    templateId: string | null,
    options?: {
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
      messageSchema?: string;
      returnFormat?: TaskEdgeReturnFormat;
      timeoutMs?: number;
      retryCount?: number;
      cacheEnabled?: boolean;
      priority?: TaskEdgePriority;
      bundleId?: string;
      bundleRole?: 'primary' | 'auto-artifact' | 'auto-rework';
      delegationPolicy?: 'strict' | 'auto';
      critiqueTiming?: TaskEdgeCritiqueTiming;
      critiqueAuthority?: TaskEdgeCritiqueAuthority;
      maxReworkCount?: number;
      commandMode?: TaskEdgeCommandMode;
    },
  ): TaskEdge {
    const id = `tedge-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    // 엣지를 탭 프로젝트에 귀속(소스 → 타겟 → primary) — 끝점 에이전트가 사라져도 이 값으로 영속한다.
    const projectId =
      this.graph.resolveAgentTabProject(sourceAgentId) ??
      this.graph.resolveAgentTabProject(targetAgentId) ??
      this.graph.getPrimaryProjectName() ??
      undefined;
    const edge: TaskEdge = {
      id,
      sourceAgentId,
      targetAgentId,
      command,
      status: 'idle',
      forwardMode,
      templateId,
      createdAt: Date.now(),
      ...(projectId !== undefined && { projectId }),
      ...(options?.kind !== undefined && { kind: options.kind }),
      ...(options?.messageFormat !== undefined && { messageFormat: options.messageFormat }),
      ...(options?.messageSchema !== undefined && { messageSchema: options.messageSchema }),
      ...(options?.returnFormat !== undefined && { returnFormat: options.returnFormat }),
      ...(options?.timeoutMs !== undefined && { timeoutMs: options.timeoutMs }),
      ...(options?.retryCount !== undefined && { retryCount: options.retryCount }),
      ...(options?.cacheEnabled !== undefined && { cacheEnabled: options.cacheEnabled }),
      ...(options?.priority !== undefined && { priority: options.priority }),
      ...(options?.bundleId !== undefined && { bundleId: options.bundleId }),
      ...(options?.bundleRole !== undefined && { bundleRole: options.bundleRole }),
      ...(options?.delegationPolicy !== undefined && { delegationPolicy: options.delegationPolicy }),
      ...(options?.critiqueTiming !== undefined && { critiqueTiming: options.critiqueTiming }),
      ...(options?.critiqueAuthority !== undefined && { critiqueAuthority: options.critiqueAuthority }),
      ...(options?.maxReworkCount !== undefined && { maxReworkCount: options.maxReworkCount }),
      ...(options?.commandMode !== undefined && { commandMode: options.commandMode }),
    };
    this.taskEdges.set(id, edge);
    return edge;
  }

  /** returnFormat='both' 인 command 엣지의 auto-artifact 자매(반대 방향)를 만들고 지운다. primary 는 호출자가 만든 뒤다(bundleId 가 없으면 준다). */
  syncBundleForReturnFormat(primaryEdgeId: string): void {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary) return;
    const wantBundle = primary.returnFormat === 'both' && (primary.kind ?? 'command') === 'command';
    const existing = primary.bundleId
      ? Array.from(this.taskEdges.values()).find(
          (e) => e.bundleId === primary.bundleId && e.id !== primary.id && e.bundleRole === 'auto-artifact',
        )
      : undefined;

    if (wantBundle && !existing) {
      if (!primary.bundleId) {
        primary.bundleId = `bundle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        primary.bundleRole = 'primary';
      }
      // artifact 자매 엣지: 방향 반대, 같은 번들. command 엣지와 달리 사용자 편집 대상 아님.
      this.createTaskEdge(
        primary.targetAgentId,
        primary.sourceAgentId,
        '',
        primary.forwardMode,
        null,
        {
          kind: 'artifact',
          messageFormat: primary.messageFormat,
          returnFormat: 'artifact',
          bundleId: primary.bundleId,
          bundleRole: 'auto-artifact',
        },
      );
    } else if (!wantBundle && existing) {
      this.taskEdges.delete(existing.id);
      delete primary.bundleId;
      delete primary.bundleRole;
    } else if (wantBundle && existing) {
      // forwardMode 동기화만 — 방향/kind 는 고정.
      existing.forwardMode = primary.forwardMode;
    }
  }

  /** force-rework critique 엣지의 auto-rework command 자매(같은 방향)를 만들고 지운다. syncBundleForReturnFormat 과 같은 패턴, 다른 kind 라 안 겹친다. */
  syncReworkBundleForCritique(primaryEdgeId: string): void {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary) return;
    const wantBundle =
      primary.kind === 'critique' &&
      (primary.critiqueAuthority ?? 'force-rework') === 'force-rework';
    const existing = primary.bundleId
      ? Array.from(this.taskEdges.values()).find(
          (e) => e.bundleId === primary.bundleId && e.id !== primary.id && e.bundleRole === 'auto-rework',
        )
      : undefined;

    if (wantBundle && !existing) {
      if (!primary.bundleId) {
        primary.bundleId = `bundle-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
        primary.bundleRole = 'primary';
      }
      // auto-rework 자매 엣지: 방향 동일(감시자→작업자), kind='command'. 사용자 편집 불가.
      this.createTaskEdge(
        primary.sourceAgentId,
        primary.targetAgentId,
        TASK_EDGE_AUTO_REWORK_COMMAND_LABEL,
        primary.forwardMode,
        null,
        {
          kind: 'command',
          bundleId: primary.bundleId,
          bundleRole: 'auto-rework',
        },
      );
    } else if (!wantBundle && existing) {
      this.taskEdges.delete(existing.id);
      // primary 가 auto-artifact 짝도 안 가지고 있으면 bundleId 자체를 비운다.
      const stillBundled = Array.from(this.taskEdges.values()).some(
        (e) => e.bundleId === primary.bundleId && e.id !== primary.id,
      );
      if (!stillBundled) {
        delete primary.bundleId;
        delete primary.bundleRole;
      }
    } else if (wantBundle && existing) {
      // forwardMode 동기화만 — 방향/kind/command 본문은 고정.
      existing.forwardMode = primary.forwardMode;
    }
  }

  /** 같은 번들의 auto-rework 자매(DetailPanel Bundle 섹션용). */
  getBundleAutoRework(primaryEdgeId: string): TaskEdge | undefined {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary || !primary.bundleId) return undefined;
    for (const edge of this.taskEdges.values()) {
      if (edge.id !== primary.id && edge.bundleId === primary.bundleId && edge.bundleRole === 'auto-rework') {
        return edge;
      }
    }
    return undefined;
  }

  /** 어느 쪽을 지워도 짝을 함께 지운다(고아 방지). */
  deleteTaskEdgeCascade(id: string): boolean {
    const edge = this.taskEdges.get(id);
    if (!edge) return false;
    const bundleId = edge.bundleId;
    const removed = this.taskEdges.delete(id);
    if (bundleId) {
      for (const [sibId, sib] of this.taskEdges) {
        if (sib.bundleId === bundleId) this.taskEdges.delete(sibId);
      }
    }
    return removed;
  }

  getTaskEdge(id: string): TaskEdge | undefined {
    return this.taskEdges.get(id);
  }

  /** 이 에이전트가 타겟인 critique primary 엣지 — 작업 끝에 발사할 감시자. comment-only 도 든다(거부 때 rework 만 안 보낸다). */
  getIncomingCritiqueEdges(targetAgentId: string): TaskEdge[] {
    const result: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (
        edge.targetAgentId === targetAgentId &&
        edge.kind === 'critique' &&
        (edge.bundleRole ?? 'primary') === 'primary'
      ) {
        result.push(edge);
      }
    }
    return result;
  }

  /** 'reset' 이면 0, 'increment' 면 +1 한 reworkCount. */
  bumpCritiqueReworkCount(edgeId: string, mode: 'reset' | 'increment'): number {
    const edge = this.taskEdges.get(edgeId);
    if (!edge) return 0;
    if (mode === 'reset') edge.reworkCount = 0;
    else edge.reworkCount = (edge.reworkCount ?? 0) + 1;
    return edge.reworkCount;
  }

  /** maxReworkCount 초과 시 comment-only 로 내린다. 자매 동기화는 호출자 몫. */
  downgradeCritiqueAuthority(edgeId: string): TaskEdge | undefined {
    const edge = this.taskEdges.get(edgeId);
    if (!edge || edge.kind !== 'critique') return undefined;
    edge.critiqueAuthority = 'comment-only';
    return edge;
  }

  getBundleArtifact(primaryEdgeId: string): TaskEdge | undefined {
    const primary = this.taskEdges.get(primaryEdgeId);
    if (!primary || !primary.bundleId) return undefined;
    for (const edge of this.taskEdges.values()) {
      if (edge.id !== primary.id && edge.bundleId === primary.bundleId && edge.bundleRole === 'auto-artifact') {
        return edge;
      }
    }
    return undefined;
  }

  /** 이 에이전트가 source 인 엣지(시스템 프롬프트 주입용). */
  getOutboundTaskEdges(sourceAgentId: string): TaskEdge[] {
    const out: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (edge.sourceAgentId === sourceAgentId && (edge.bundleRole ?? 'primary') === 'primary') {
        out.push(edge);
      }
    }
    return out;
  }

  updateTaskEdge(
    id: string,
    updates: {
      command?: string;
      forwardMode?: TaskEdgeForwardMode;
      kind?: TaskEdgeKind;
      messageFormat?: TaskEdgeMessageFormat;
      messageSchema?: string;
      returnFormat?: TaskEdgeReturnFormat;
      timeoutMs?: number;
      retryCount?: number;
      cacheEnabled?: boolean;
      priority?: TaskEdgePriority;
      delegationPolicy?: 'strict' | 'auto';
      critiqueTiming?: TaskEdgeCritiqueTiming;
      critiqueAuthority?: TaskEdgeCritiqueAuthority;
      maxReworkCount?: number;
      commandMode?: TaskEdgeCommandMode;
    },
  ): TaskEdge | null {
    const edge = this.taskEdges.get(id);
    if (!edge) return null;
    if (updates.command !== undefined) edge.command = updates.command;
    if (updates.forwardMode !== undefined) edge.forwardMode = updates.forwardMode;
    if (updates.kind !== undefined) edge.kind = updates.kind;
    if (updates.messageFormat !== undefined) edge.messageFormat = updates.messageFormat;
    if (updates.messageSchema !== undefined) edge.messageSchema = updates.messageSchema;
    if (updates.returnFormat !== undefined) edge.returnFormat = updates.returnFormat;
    if (updates.timeoutMs !== undefined) edge.timeoutMs = updates.timeoutMs;
    if (updates.retryCount !== undefined) edge.retryCount = updates.retryCount;
    if (updates.cacheEnabled !== undefined) edge.cacheEnabled = updates.cacheEnabled;
    if (updates.priority !== undefined) edge.priority = updates.priority;
    if (updates.delegationPolicy !== undefined) edge.delegationPolicy = updates.delegationPolicy;
    if (updates.critiqueTiming !== undefined) edge.critiqueTiming = updates.critiqueTiming;
    if (updates.critiqueAuthority !== undefined) edge.critiqueAuthority = updates.critiqueAuthority;
    if (updates.maxReworkCount !== undefined) edge.maxReworkCount = updates.maxReworkCount;
    if (updates.commandMode !== undefined) edge.commandMode = updates.commandMode;
    return edge;
  }

  /** Task Edge 삭제 */
  deleteTaskEdge(id: string): boolean {
    return this.taskEdges.delete(id);
  }

  /** Task Edge 를 기존 ID·필드 그대로 이 인스턴스로 수용. 오배치된 엣지를 올바른 인스턴스로
   *  옮길 때 사용(마이그레이션). 이미 같은 ID 가 있으면 덮어쓰지 않고 false. */
  acceptTaskEdge(edge: TaskEdge): boolean {
    if (this.taskEdges.has(edge.id)) return false;
    this.taskEdges.set(edge.id, edge);
    return true;
  }

  /** Task Edge 상태 변경 (서버 내부용). 전이 규칙은 `applyTaskEdgeStatus` 한 벌. */
  setTaskEdgeStatus(id: string, status: TaskEdgeStatus, result?: string, errorMessage?: string, options?: TaskEdgeStatusOptions): void {
    const edge = this.taskEdges.get(id);
    if (!edge) return;
    applyTaskEdgeStatus(edge, status, result, errorMessage, options);
  }

  /** 특정 에이전트가 소스인 auto Task Edge 조회 (완료 시 자동 전파용) */
  getAutoForwardEdges(sourceAgentId: string): TaskEdge[] {
    const result: TaskEdge[] = [];
    for (const edge of this.taskEdges.values()) {
      if (edge.sourceAgentId === sourceAgentId && edge.forwardMode === 'auto' && edge.status === 'idle') {
        result.push(edge);
      }
    }
    return result;
  }

  /** Task Edge 스냅샷 (GraphSnapshot용) */
  getTaskEdgesSnapshot(): Record<string, TaskEdge> {
    // §9 (2d) — 얕은 사본. 엣지 객체 필드(status 등)를 제자리로 고치는 곳이 여럿 있지만
    //   공유 참조라 그 변경은 memo 를 통과해 그대로 보인다.
    return this.graph.memoSlice('taskEdges', this.taskEdges, () => Object.fromEntries(this.taskEdges));
  }
}
