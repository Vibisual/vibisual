/** 컨텍스트 출처를 프로젝트 · 에이전트 · 세션 층으로 끈 기록(§5.5 #17-28). */
import type { ContextOverrides, ContextOverrideMap, ContextScopeLevel } from '@vibisual/shared';
import { subAgentManager } from '../subAgentManager.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ContextOverrideStoreHost = Pick<ProjectGraph, 'bumpMutationVersion'>;

export class ContextOverrideStore {
  constructor(private readonly graph: ContextOverrideStoreHost) {}

  /** §5.5 #17-28 — 컨텍스트 주입원 오버라이드(층: 프로젝트·에이전트 버블·세션 탭). 사용자의 뜻만 담는다(토큰 수는 조회 때 잰다). 영속 — 잃으면 껐던 것이 조용히 다시 실린다. */
  private contextOverridesProject = new Map<string, Map<string, boolean>>();
  /** 에이전트 버블 id → 그 버블의 모든 세션에 걸리는 층(프로젝트보다 우선, 세션보다 아래). */
  private contextOverridesAgent = new Map<string, Map<string, boolean>>();
  /** subAgentId → { 소속 에이전트(프로젝트 필터용), 값 }. 소속을 함께 들지 않으면 체크포인트를 못 가른다. */
  private contextOverridesSession = new Map<string, { agentId: string; values: Map<string, boolean> }>();
  private contextOverridesUpdatedAt = 0;

  // ─── §5.5 #17-28 — 컨텍스트 주입원 오버라이드 ───

  /**
   * 오버라이드 한 건 — `enabled: null` 은 그 층의 명시값 해제. 켬(true)도 저장한다(위층이 꺼도 이 층에서 켠 것은 켜져야 한다).
   * 층은 `scope.level` 로만 — 늘 따라오는 `agentId` 로 추론하면 에이전트 층 설정이 프로젝트 층에 걸린다.
   */
  setContextOverride(
    scope: { level: ContextScopeLevel; projectKey?: string; subAgentId?: string; agentId?: string },
    sourceId: string,
    enabled: boolean | null,
  ): void {
    if (!sourceId) return;
    if (scope.level === 'session') {
      if (!scope.subAgentId) return;
      const cur = this.contextOverridesSession.get(scope.subAgentId)
        ?? { agentId: scope.agentId ?? '', values: new Map<string, boolean>() };
      if (scope.agentId) cur.agentId = scope.agentId;
      if (enabled === null) cur.values.delete(sourceId);
      else cur.values.set(sourceId, enabled);
      if (cur.values.size === 0) this.contextOverridesSession.delete(scope.subAgentId);
      else this.contextOverridesSession.set(scope.subAgentId, cur);
    } else if (scope.level === 'agent') {
      if (!scope.agentId) return;
      const cur = this.contextOverridesAgent.get(scope.agentId) ?? new Map<string, boolean>();
      if (enabled === null) cur.delete(sourceId);
      else cur.set(sourceId, enabled);
      if (cur.size === 0) this.contextOverridesAgent.delete(scope.agentId);
      else this.contextOverridesAgent.set(scope.agentId, cur);
    } else {
      if (!scope.projectKey) return; // 프로젝트 키를 못 구했으면 아무것도 하지 않는다(조용한 오적용 방지).
      const cur = this.contextOverridesProject.get(scope.projectKey) ?? new Map<string, boolean>();
      if (enabled === null) cur.delete(sourceId);
      else cur.set(sourceId, enabled);
      if (cur.size === 0) this.contextOverridesProject.delete(scope.projectKey);
      else this.contextOverridesProject.set(scope.projectKey, cur);
    }
    this.contextOverridesUpdatedAt = Date.now();
    this.graph.bumpMutationVersion();
  }

  /** 한 층의 오버라이드를 통째로 비운다(= 그 층은 위에서 물려받음). 지운 게 있으면 true. */
  clearContextOverrides(scope: { level: ContextScopeLevel; projectKey?: string; subAgentId?: string; agentId?: string }): boolean {
    let changed = false;
    if (scope.level === 'session') changed = scope.subAgentId ? this.contextOverridesSession.delete(scope.subAgentId) : false;
    else if (scope.level === 'agent') changed = scope.agentId ? this.contextOverridesAgent.delete(scope.agentId) : false;
    else changed = scope.projectKey ? this.contextOverridesProject.delete(scope.projectKey) : false;
    if (!changed) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 세션 탭이 닫힐 때 그 탭의 오버라이드도 함께 정리(좀비 설정 차단 — 루프·목표와 같은 규칙). */
  deleteContextOverridesForSession(subAgentId: string): boolean {
    if (!this.contextOverridesSession.delete(subAgentId)) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return true;
  }

  /**
   * 에이전트 버블이 사라질 때 그 버블 층 + 그 버블이 소유한 세션 층을 함께 정리.
   * 버블이 없으면 그 설정에 닿을 화면도 없다 — 남겨 두면 체크포인트만 불리는 좀비가 된다.
   */
  deleteContextOverridesForAgent(agentId: string): boolean {
    let changed = this.contextOverridesAgent.delete(agentId);
    for (const [sub, entry] of [...this.contextOverridesSession]) {
      if (entry.agentId !== agentId) continue;
      this.contextOverridesSession.delete(sub);
      changed = true;
    }
    if (!changed) return false;
    this.contextOverridesUpdatedAt = Date.now();
    this.graph.bumpMutationVersion();
    return true;
  }

  /**
   * 오버라이드 전체 (스냅샷/게이트 공용). 아무것도 없으면 undefined.
   * `agentIds` 를 주면 그 에이전트들에 속한 세션 층만 담는다(프로젝트별 체크포인트가 쓴다).
   */
  getContextOverrides(filter?: { projectKey?: string; agentIds?: Set<string> }): ContextOverrides | undefined {
    const projects: Record<string, ContextOverrideMap> = {};
    for (const [key, map] of this.contextOverridesProject) {
      if (filter?.projectKey && key !== filter.projectKey) continue;
      if (map.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of map) rec[k] = v;
      projects[key] = rec;
    }
    const agents: Record<string, ContextOverrideMap> = {};
    for (const [agentId, map] of this.contextOverridesAgent) {
      if (filter?.agentIds && !filter.agentIds.has(agentId)) continue;
      if (map.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of map) rec[k] = v;
      agents[agentId] = rec;
    }
    const sessions: Record<string, ContextOverrideMap> = {};
    for (const [sub, entry] of this.contextOverridesSession) {
      if (filter?.agentIds && !filter.agentIds.has(entry.agentId)) continue;
      if (entry.values.size === 0) continue;
      const rec: ContextOverrideMap = {};
      for (const [k, v] of entry.values) rec[k] = v;
      sessions[sub] = rec;
    }
    if (Object.keys(projects).length === 0 && Object.keys(agents).length === 0 && Object.keys(sessions).length === 0) return undefined;
    return { projects, agents, sessions, updatedAt: this.contextOverridesUpdatedAt };
  }

  /**
   * 체크포인트 복원·병합용 — **없는 키만** 채운다(메모리에 있는 현재 뜻을 디스크가 이기지 않게).
   * 세션 층의 소속 에이전트는 저장 포맷에 없으므로 복원 시 세션→에이전트 역참조로 다시 채운다.
   */
  restoreContextOverrides(saved: ContextOverrides | undefined): void {
    if (!saved) return;
    for (const [projectKey, rec] of Object.entries(saved.projects ?? {})) {
      const cur = this.contextOverridesProject.get(projectKey) ?? new Map<string, boolean>();
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.has(k)) cur.set(k, v);
      }
      if (cur.size > 0) this.contextOverridesProject.set(projectKey, cur);
    }
    // `agents` 는 이 층이 생기기 전 디스크에는 없다 — `?? {}` 라 옛 체크포인트도 그대로 복원된다.
    for (const [agentId, rec] of Object.entries(saved.agents ?? {})) {
      const cur = this.contextOverridesAgent.get(agentId) ?? new Map<string, boolean>();
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.has(k)) cur.set(k, v);
      }
      if (cur.size > 0) this.contextOverridesAgent.set(agentId, cur);
    }
    for (const [sub, rec] of Object.entries(saved.sessions ?? {})) {
      const cur = this.contextOverridesSession.get(sub)
        ?? { agentId: this.getAgentIdForSubAgent(sub) ?? '', values: new Map<string, boolean>() };
      if (!cur.agentId) cur.agentId = this.getAgentIdForSubAgent(sub) ?? '';
      for (const [k, v] of Object.entries(rec)) {
        if (!cur.values.has(k)) cur.values.set(k, v);
      }
      if (cur.values.size > 0) this.contextOverridesSession.set(sub, cur);
    }
    if (saved.updatedAt > this.contextOverridesUpdatedAt) this.contextOverridesUpdatedAt = saved.updatedAt;
  }

  /** subAgentId → 소속 에이전트 버블 id. 못 찾으면 undefined(오버라이드는 그대로 살아 있고 필터에서만 빠진다). */
  private getAgentIdForSubAgent(subAgentId: string): string | undefined {
    for (const sub of subAgentManager.getAllSubsFlat()) {
      if (sub.id === subAgentId) return sub.parentAgentId;
    }
    return undefined;
  }
}
