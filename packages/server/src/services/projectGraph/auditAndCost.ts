/** 도구 호출 감사 기록, 경로 잠금, 비용 지도(§5.21 · §5.22). */
import { HOST_PLATFORM, samePath } from '../pathKey.js';
import type { TurnTokenUsage } from '@vibisual/shared';
import type { BubbleData, HookEventPayload } from '@vibisual/shared';
import { agentEngineOf } from '@vibisual/shared';
import type { ModelRegistry } from '@vibisual/shared';
import type { AuditBoundaryConfig, AuditDecisionSource, ProjectAuditLog } from '@vibisual/shared';
import { buildPathLock, PATH_LOCK_MAX_PER_PROJECT } from '@vibisual/shared';
import type { PathLock, PathLockTarget } from '@vibisual/shared';
import { COST_MAP_ACTIVE_WINDOW_MS } from '@vibisual/shared';
import { subAgentManager } from '../subAgentManager.js';
import { CostMapService } from '../costMap.js';
import type { CostSweepSession } from '../costMap.js';
import { AuditLogService } from '../auditLog.js';
import type { AuditRecordInput } from '../auditLog.js';
import { readCodexTokenUsage } from '../codexContext.js';
import { peekSessionTurns } from '../transcriptWatch.js';
import { logger } from '../../logger.js';
import { appStateGetRetention } from '../appState.js';
import { normalize } from '../projectLocation.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AuditAndCostHost = Pick<
  ProjectGraph,
  | 'getAgentProjectName' | 'projects' | 'sessionCwds' | 'getAgentConfig' | 'getProjectByName' | 'bumpMutationVersion'
  | 'getAgentCwdByAgentId'
>;

export class AuditAndCost {
  constructor(private readonly graph: AuditAndCostHost) {}

  /**
   * §5.21 — 비용·토큰 지도. 원장은 세션 하나이고 에이전트·프로젝트 합계는 거기서 접은 파생이라
   * 이 인스턴스 하나가 자기 프로젝트들의 원장을 전부 들고 있다.
   */
  costMapService = new CostMapService();
  /**
   * §5.22 — 권한·감사 원장. 훅 이벤트가 지나가는 자리에서 한 줄씩 적고, 승인 창구의 결정도
   * **같은 줄**에 적힌다(요청 원장·결정 원장을 따로 두지 않는다).
   */
  /**
   * §3.2.3 B축 — 보관 줄 수는 **사용자 설정**에서 온다(`0`=무제한). 서비스가 앱 상태를 직접
   * 읽지 않고 여기서 물려 주는 이유는 그 서비스의 단위 테스트를 사용자 파일에서 떼기 위해서다.
   */
  auditLogService = new AuditLogService(() => appStateGetRetention().auditEntryMaxPerProject);
  /**
   * §5.3 #12-3 — 프로젝트별 자물쇠. 키 = projectName(감사 원장·바운딩 박스와 같은 키).
   * 사용자가 손으로 건 보호라 체크포인트 4지점 + identity 를 모두 지난다 — 조용히 사라지면 AI 가 그대로 연다.
   */
  pathLocks = new Map<string, PathLock[]>();


  // ─── §5.22 — 권한·감사 경계 ───

  /** `processHookEvent` 안에서만 부른다. 실패해도 그래프 처리를 멈추지 않는다 — 감사는 기록이지 판정이 아니다. */
  recordAuditFromHook(payload: HookEventPayload, agent: BubbleData): void {
    try {
      if (!payload.tool_name) return;
      const projectName = this.graph.getAgentProjectName(agent.id)
        ?? this.graph.projects.get(normalize(this.graph.sessionCwds.get(payload.session_id) ?? ''))?.name
        ?? null;
      if (!projectName) return;
      // 타임라인 좌측 dot 색은 그 에이전트의 설정 색(버블과 같은 색). 없으면 클라 기본값이 쓴다.
      const agentColor = this.graph.getAgentConfig(agent.id)?.color;
      this.auditLogService.record({
        projectName,
        sessionId: payload.session_id,
        agentId: agent.id,
        agentLabel: agent.label,
        ...(payload._vibisualSubAgentId ? { subAgentId: payload._vibisualSubAgentId } : {}),
        ...(agentColor ? { agentColor } : {}),
        toolName: payload.tool_name,
        toolInput: payload.tool_input ?? null,
        ...(payload.tool_use_id ? { toolUseId: payload.tool_use_id } : {}),
        roots: this.getAuditRoots(projectName, payload.cwd ?? this.graph.sessionCwds.get(payload.session_id)),
      });
    } catch (err) {
      logger.debug('[audit] hook record skipped', err);
    }
  }

  /**
   * §5.22 `outside` 경계 — 프로젝트 루트와 세션 cwd 둘 다(어느 쪽이든 들면 안). 승인 창구와 훅 경로가 **이 함수 하나**를 써야 판정이 갈리지 않는다.
   * 루트를 못 찾으면 빈 배열 = `outside` 판정 안 함(등록 전 몇 초의 호출이 전부 밖으로 찍히지 않게).
   */
  getAuditRoots(projectName: string, cwd?: string | null): string[] {
    const roots: string[] = [];
    const projectPath = projectName ? this.graph.getProjectByName(projectName)?.path : undefined;
    if (projectPath) roots.push(projectPath);
    if (cwd && cwd.trim() && !roots.some((r) => samePath(r, cwd))) roots.push(cwd.trim());
    return roots;
  }

  /** 승인 창구(`/api/permission-check`)가 먼저 적는 줄 — `tool_use_id` 가 없어 뒤따르는 훅 이벤트가 찾아올 표식을 건다. */
  recordAuditCall(input: AuditRecordInput): string | null {
    try {
      const id = this.auditLogService.record(input).id;
      // §9 — 스냅샷 캐시는 mutationVersion 으로 무효화된다. 여기를 빼면 방금 적은 줄이
      //   200ms 동안 화면과 체크포인트 양쪽에서 안 보인다(내부 mutate 의 고전적 함정).
      this.graph.bumpMutationVersion();
      return id;
    } catch (err) {
      logger.debug('[audit] call record skipped', err);
      return null;
    }
  }

  /** 승인 카드가 뜬 줄에 "물었다"는 표식. */
  markAuditEscalated(projectName: string, entryId: string): void {
    this.auditLogService.markEscalated(projectName, entryId);
    this.graph.bumpMutationVersion();
  }

  /** 사람(또는 정책)의 답을 그 줄에 적는다. */
  recordAuditDecision(
    projectName: string,
    entryId: string,
    decision: 'allow' | 'deny',
    source: AuditDecisionSource,
    reason?: string,
  ): boolean {
    const ok = this.auditLogService.recordDecision(projectName, entryId, decision, source, reason);
    if (ok) this.graph.bumpMutationVersion();
    return ok;
  }

  /**
   * §3.2.3 — 보존 설정이 바뀐 직후 지금 들고 있는 원장 전부에 새 상한을 적용한다.
   * 잘린 줄이 있으면 true(호출부가 브로드캐스트·저장을 결정한다).
   */
  applyAuditRetention(): boolean {
    const changed = this.auditLogService.applyRetention();
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }

  /** 그 프로젝트의 경계 스위치(없으면 기본 = 전부 묻는다). */
  getAuditBoundary(projectName: string): AuditBoundaryConfig {
    return this.auditLogService.getBoundary(projectName);
  }

  /** 경계 스위치 갱신 — 부분 페이로드도 나머지 값을 잃지 않는다. */
  setAuditBoundary(projectName: string, patch: Partial<AuditBoundaryConfig>): AuditBoundaryConfig {
    const next = this.auditLogService.setBoundary(projectName, patch);
    this.graph.bumpMutationVersion();
    return next;
  }

  /** 조회용 — 그 프로젝트의 원장 한 장(없으면 undefined). */
  getAuditLog(projectName: string): ProjectAuditLog | undefined {
    return this.auditLogService.getSnapshot().find((l) => l.projectName === projectName);
  }

  // ─── §5.3 #12-3 — 자물쇠 ───

  /** 이 인스턴스가 든 프로젝트별 자물쇠(스냅샷·집행 공용 — 원래 이름 키). 빈 프로젝트는 싣지 않는다. */
  getPathLocksByProject(): Record<string, PathLock[]> {
    const out: Record<string, PathLock[]> = {};
    for (const [name, list] of this.pathLocks) {
      if (list.length > 0) out[name] = list.map((l) => ({ ...l }));
    }
    return out;
  }

  /** 그 프로젝트의 자물쇠(없으면 빈 배열). */
  getPathLocks(projectName: string): PathLock[] {
    return (this.pathLocks.get(projectName) ?? []).map((l) => ({ ...l }));
  }

  /**
   * `changed` 면 방송·저장은 호출부가 정한다. 상한(`PATH_LOCK_MAX_PER_PROJECT`)을 넘는 새 자물쇠·못 쓰는 대상(상대경로 등)은 `rejected`
   * — 오래된 것을 풀어 자리를 내지 않는다(건 보호가 조용히 사라진다). 이미 잠긴 대상은 잠근 시각을 새로 찍지 않는다.
   */
  updatePathLocks(
    projectName: string,
    lock: readonly PathLockTarget[],
    unlock: readonly string[],
    now: number = Date.now(),
  ): { changed: boolean; rejected: number; locks: PathLock[] } {
    const current = this.pathLocks.get(projectName) ?? [];
    const unlockIds = new Set(unlock);
    const next = current.filter((l) => !unlockIds.has(l.id));
    const have = new Set(next.map((l) => l.id));
    let rejected = 0;
    for (const target of lock) {
      const built = buildPathLock(target, HOST_PLATFORM, now);
      if (!built) { rejected++; continue; }
      if (have.has(built.id)) continue;
      if (next.length >= PATH_LOCK_MAX_PER_PROJECT) { rejected++; continue; }
      have.add(built.id);
      next.push(built);
    }
    const changed = next.length !== current.length || next.some((l, i) => l.id !== current[i]?.id);
    if (changed) {
      if (next.length > 0) this.pathLocks.set(projectName, next);
      else this.pathLocks.delete(projectName);
      // §9 — 스냅샷 캐시는 mutationVersion 으로 무효화된다. 빠뜨리면 방금 건 자물쇠가 화면에 늦게 뜬다.
      this.graph.bumpMutationVersion();
    }
    return { changed, rejected, locks: next.map((l) => ({ ...l })) };
  }

  // ─── §5.21 — 비용·토큰 지도 ───

  /** 바뀌면 true(방송·저장은 호출부). 활성 세션만 넘긴다 — 조용한 세션은 값이 안 변하고, 스캐너도 mtime·size 가 같으면 파일을 열지 않는다. */
  sweepCostMap(registry: ModelRegistry | null, now: number = Date.now()): boolean {
    const sessions: CostSweepSession[] = [];
    for (const sub of subAgentManager.getAllSubsFlat()) {
      const projectName = this.graph.getAgentProjectName(sub.parentAgentId);
      const cwd = this.graph.getAgentCwdByAgentId(sub.parentAgentId);
      if (!projectName || !cwd) continue;
      const config = this.graph.getAgentConfig(sub.parentAgentId);
      // 어느 원장을 읽을지는 그 세션이 실제로 돈 엔진이다(`agentEngineOf`) — 헤드리스로 되돌린 버블에 남은
      //   옛 `cliKind` 를 읽으면 클로드 세션을 코덱스 기록에서 찾아 비용이 통째로 빠진다.
      const provider = agentEngineOf(config) === 'codex' ? 'codex' : 'claude';
      // §5.26 (P) ④ — 교대로 넘긴 옛 세션도 그 탭의 것이다. 넘기기 직전 턴(압축)이 아직 안 읽혔을 수 있어, 넘긴 시각을 활동 시각으로 한 번 더 본다.
      const owned: { sessionId: string; lastAt: number }[] = [];
      if (sub.sessionId) owned.push({ sessionId: sub.sessionId, lastAt: sub.lastActivityAt || 0 });
      for (const h of sub.sessionLineage ?? []) {
        if (h.reason === 'rollover' && h.sessionId) owned.push({ sessionId: h.sessionId, lastAt: h.endedAt });
      }
      for (const { sessionId, lastAt } of owned) {
        const quiet = now - lastAt > COST_MAP_ACTIVE_WINDOW_MS;
        const alreadyRead = provider === 'codex'
          ? this.costMapService.hasMeasuredSession(projectName, sessionId)
          : this.costMapService.hasSession(projectName, sessionId);
        if (quiet && alreadyRead) continue;
        sessions.push({
          sessionId,
          provider,
          agentId: sub.parentAgentId,
          subAgentId: sub.id,
          label: sub.label,
          cwd,
          projectName,
        });
      }
    }
    if (sessions.length === 0) return false;

    // §9 (D) — 턴은 워커가 읽는다. 아직 읽는 중인 세션은 이번에 넘기지 않는다(넘기면 "측정 없음"으로 굳어 다시 안 읽는다).
    const claudeTurns = new Map<string, TurnTokenUsage[] | null>();
    const ready = sessions.filter((s) => {
      if (s.provider === 'codex') return true;
      const turns = peekSessionTurns(s.cwd, s.sessionId);
      if (turns === undefined) return false;
      claudeTurns.set(s.sessionId, turns);
      return true;
    });
    const changed = this.costMapService.sweep(
      ready,
      (_cwd, sessionId, provider) => provider === 'codex'
        ? readCodexTokenUsage(sessionId)
        : claudeTurns.get(sessionId) ?? null,
      registry,
      now,
    );
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }
}
