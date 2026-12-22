/** 에이전트가 워크트리로 옮겨 일하면 버블도 그 프로젝트로 옮긴다(§7.6). */
import path from 'node:path';
import fs from 'node:fs';
import { HOST_PLATFORM } from '../pathKey.js';
import { relocateMissingCwd } from '../worktreeLocation.js';
import type { ProjectInfo } from '@vibisual/shared';
import { READ_TOOLS, capMapSize } from '@vibisual/shared';
import { subAgentManager } from '../subAgentManager.js';
import { hasSessionJsonlAt, carrySessionJsonlTo } from '../sessionDiscovery.js';
import { logger } from '../../logger.js';
import { isLiveWorktreeDir } from '../worktreeLiveness.js';
import { dbg } from '../debugLog.js';
import { normalize, detectWorktree } from '../projectLocation.js';
import { hashString } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type WorktreeMigrationHost = Pick<
  ProjectGraph,
  | 'getProjectForCwd' | 'sessionCwds' | 'agents' | 'bumpMutationVersion' | 'projects' | 'nodeAgentRefs'
  | 'getActiveAgentIds' | 'nodes' | 'nodeScope' | 'agentTurnNodes' | 'topLevelPaths' | 'registerChild' | 'childrenMap'
  | 'satelliteMap' | 'nodeProjectNames' | 'mainEdges' | 'innerEdges'
>;

export class WorktreeMigration {
  constructor(private readonly graph: WorktreeMigrationHost) {}

  /**
   * 워크트리 이주 read 누적(sessionId → 워크트리 path → 횟수, 임계치에서 이주). 같은 repo 안에서 경계를 넘을 때마다 재평가한다(부모→WT, WT A→B).
   * 자기 워크트리 안은 재이주 ❌(thrash 방지), 부모/타 repo 파일은 external 이라 트리거가 아니다.
   */
  agentWorktreeReadCounts = new Map<string, Map<string, number>>();
  /** read 임계치 — 워크트리 내부를 N회 읽으면 이주 확정. 단일 write/edit 은 즉시 이주. */
  private static readonly WORKTREE_READ_MIGRATION_THRESHOLD = 3;

  /**
   * 작업 폴더가 사라졌으면(워크트리를 합치고 지운 뒤 등) 그 폴더를 쓰던 세션 전부를 옮길 자리로 바꾼다.
   * 안 바꾸면 매 턴 spawn 이 ENOENT 로 죽는다. 옮겼으면 새 cwd, 폴더가 있거나 옮길 곳이 없으면 null.
   */
  relocateMissingAgentCwd(cwd: string, exists: (p: string) => boolean = fs.existsSync): string | null {
    if (exists(cwd)) return null;
    const next = relocateMissingCwd(cwd, this.graph.getProjectForCwd(cwd), HOST_PLATFORM, exists);
    if (!next) return null;
    const from = normalize(cwd);
    let moved = 0;
    for (const [key, value] of this.graph.sessionCwds) {
      if (normalize(value) !== from) continue;
      this.graph.sessionCwds.set(key, next);
      moved += 1;
    }
    if (moved === 0) return null;
    logger.warn(`Working folder missing, moved ${moved} session(s): "${cwd}" -> "${next}"`);
    return next;
  }

  /**
   * 이주로 워크트리에 들어간 커스텀 에이전트를 원래 프로젝트로 돌린다(§7.10 — 커스텀은 메인 캔버스에 남는다). 돌려보낸 수.
   * 탭이 도는 동안은 미룬다 — 쓰는 중인 기록을 복사하면 마지막 턴이 빠진 사본으로 `--resume` 한다. 복사가 하나라도 실패하면 그 에이전트는 두고 다음에 다시 본다.
   */
  returnMigratedCustomAgentsHome(onlySessionId?: string): number {
    let moved = 0;
    const only = onlySessionId === undefined ? undefined : this.graph.sessionCwds.get(onlySessionId);
    const entries: [string, string][] = onlySessionId === undefined ? [...this.graph.sessionCwds] : only ? [[onlySessionId, only]] : [];
    for (const [sessionId, cwd] of entries) {
      const agent = this.graph.agents.get(sessionId);
      if (!agent?.customCreated || !cwd) continue;
      const subs = subAgentManager.getAllSubs(agent.id);
      if (subs.some((s) => s.status === 'active' || subAgentManager.isSubRunning(s.id))) continue;
      const transcriptIds = [...new Set(subs.flatMap((s) => [s.sessionId, s.agentViewSessionId]).filter((id): id is string => Boolean(id)))];
      const home = this.customAgentHomeFor(cwd, transcriptIds);
      if (!home) continue;
      try {
        for (const id of transcriptIds) carrySessionJsonlTo(home, id);
      } catch (err) {
        logger.warn(`Custom agent return deferred (transcript copy failed): agentId=${agent.id} ${err instanceof Error ? err.message : String(err)}`);
        continue;
      }
      this.graph.sessionCwds.set(sessionId, home);
      this.agentWorktreeReadCounts.delete(sessionId);
      moved += 1;
      logger.info(`Custom agent returned from worktree: agentId=${agent.id} from="${cwd}" to="${home}"`);
    }
    if (moved > 0) this.graph.bumpMutationVersion();
    return moved;
  }

  /**
   * 커스텀 에이전트가 돌아갈 프로젝트 뿌리. 그대로 둘 것이면 null.
   * 커스텀은 언제나 프로젝트 뿌리에서 만들어지므로 하위 폴더 cwd 는 이주의 흔적이다. 워크트리 뿌리는 그 안에서 만든 에이전트(Agent Lab 등)와 겉모습이 같아,
   * 탭 기록이 부모 프로젝트 자리에 있을 때만(= 거기서 돌다 옮겨 왔다) 돌아간다.
   */
  private customAgentHomeFor(cwd: string, transcriptIds: readonly string[]): string | null {
    const proj = this.graph.getProjectForCwd(cwd);
    if (!proj) return null;
    const host = proj.parentProjectPath ? this.graph.projects.get(normalize(proj.parentProjectPath)) : proj;
    if (!host) return null;
    const cwdKey = normalize(cwd);
    if (!proj.parentProjectPath) return cwdKey === normalize(proj.path) ? null : host.path;
    // 진짜 워크트리 뿌리가 아니면(하위 폴더·첫 스윕 전에 남은 옛 하위 폴더 프로젝트·죽은 워크트리) 이주의 흔적이다.
    if (detectWorktree(cwdKey)?.worktreeRoot !== cwdKey) return host.path;
    return transcriptIds.some((id) => hasSessionJsonlAt(host.path, id)) ? host.path : null;
  }

  /** 폴더 → `.git` 파일(linked 워크트리·서브모듈 표식)이 있는가. 훅마다 같은 폴더를 stat 하지 않게 잠깐 둔다(뒤늦게 만든 워크트리도 TTL 뒤 보인다). */
  private gitFileMarkers = new Map<string, { marked: boolean; at: number }>();
  private static readonly GIT_FILE_MARKER_TTL_MS = 10_000;
  private static readonly GIT_FILE_MARKERS_MAX = 4_096;

  /**
   * 파일 경로가 아직 등록 안 된 살아 있는 git 워크트리 안이면 그 뿌리(git 이 준 실제 표기). 경로 패턴 밖이라 문자열로는 못 알아봐,
   * 등록된 일반 프로젝트 안에서만 `.git` 파일을 찾아 올라간 뒤 git 으로 확인한다(서브모듈도 `.git` 파일이라 git 판정이 거른다).
   */
  unregisteredGitWorktreeRootFor(filePath: string, isDirectory: boolean): string | null {
    const owner = this.graph.getProjectForCwd(filePath);
    if (!owner || owner.parentProjectPath) return null;
    const ownerKey = normalize(owner.path);
    const now = Date.now();
    let dir = normalize(isDirectory ? filePath : path.posix.dirname(filePath.replace(/\\/g, '/')));
    while (dir.startsWith(`${ownerKey}/`)) {
      let hit = this.gitFileMarkers.get(dir);
      if (!hit || now - hit.at > WorktreeMigration.GIT_FILE_MARKER_TTL_MS) {
        let marked = false;
        try { marked = fs.statSync(path.join(dir, '.git'), { throwIfNoEntry: false })?.isFile() ?? false; } catch { /* 파일 경로·권한 — 표식 없음 */ }
        hit = { marked, at: now };
        this.gitFileMarkers.set(dir, hit);
        capMapSize(this.gitFileMarkers, WorktreeMigration.GIT_FILE_MARKERS_MAX);
      }
      if (hit.marked) {
        const wt = detectWorktree(dir);
        if (wt && wt.worktreeRoot === dir) {
          const rootPath = wt.worktreeRootPath ?? dir;
          return isLiveWorktreeDir(rootPath) ? rootPath : null;
        }
      }
      dir = path.posix.dirname(dir);
    }
    return null;
  }

  /**
   * 워크트리 이주: 워크트리 안 파일을 만지면 그리로 옮긴다(같은 root repo 면 WT A→B 도). 자기 워크트리 안 작업은 재이주 ❌(thrash).
   * 트리거: write/edit 1회, read 는 WORKTREE_READ_MIGRATION_THRESHOLD 회. 이주했으면 true.
   */
  maybeMigrateAgentToWorktree(sessionId: string, agentId: string, filePath: string, toolName: string): boolean {
    const currentCwd = this.graph.sessionCwds.get(sessionId);
    if (!currentCwd) return false;
    const currentProject = this.graph.getProjectForCwd(currentCwd);
    if (!currentProject) return false;
    // 파일 경로의 소속 프로젝트 — 워크트리가 아니면 무시
    const targetProject = this.graph.getProjectForCwd(filePath);
    if (!targetProject || !targetProject.parentProjectPath) return false;
    // 같은 root repo 안에서만(부모는 자기 path, 워크트리는 parentProjectPath 가 root).
    const currentRoot = normalize(currentProject.parentProjectPath ?? currentProject.path);
    if (currentRoot !== normalize(targetProject.parentProjectPath)) return false; // 다른 repo 워크트리 → 무관
    // 이미 그 워크트리 안(자기 워크트리 내부 작업)이면 재이주 안 함 — 단방향 락 대체, thrash 방지.
    if (normalize(targetProject.path) === normalize(currentProject.path)) return false;

    const targetKey = normalize(targetProject.path);
    const isReadOnly = READ_TOOLS.has(toolName);

    if (!isReadOnly) {
      this.executeWorktreeMigration(sessionId, agentId, targetProject);
      return true;
    }

    // read 계열 누적
    let counts = this.agentWorktreeReadCounts.get(sessionId);
    if (!counts) {
      counts = new Map();
      this.agentWorktreeReadCounts.set(sessionId, counts);
    }
    const next = (counts.get(targetKey) ?? 0) + 1;
    counts.set(targetKey, next);
    if (next >= WorktreeMigration.WORKTREE_READ_MIGRATION_THRESHOLD) {
      this.executeWorktreeMigration(sessionId, agentId, targetProject);
      return true;
    }
    return false;
  }

  /**
   * 이주 — 이전 위치에서 만지던 노드·엣지를 지우지 않고 워크트리 namespace 로 옮긴다(작업 흔적이 보여야 한다). 이미 namespace 된 노드는 옮기지 않는다(이중 prefix).
   * 단독 ref 는 re-key·재부착·엣지 remap, 공유 ref 는 남의 화면을 지키려 제자리에 두고 이 에이전트 ref 만 끊는다.
   */
  private executeWorktreeMigration(sessionId: string, agentId: string, target: ProjectInfo): void {
    const prevCwd = this.graph.sessionCwds.get(sessionId) ?? '';
    this.graph.sessionCwds.set(sessionId, target.path);
    this.agentWorktreeReadCounts.delete(sessionId);

    const worktreeBubbleKey = normalize(target.path);
    const wtPrefix = `wt${hashString(worktreeBubbleKey).toString(36)}__`;

    this.carryAgentNodesToWorktree(agentId, worktreeBubbleKey, wtPrefix, target.name);

    logger.info(
      `Agent migrated to worktree: session=${sessionId.slice(0, 8)} ` +
      `agentId=${agentId} from="${prevCwd}" to="${target.path}"`,
    );
    dbg('agent.migrate.worktree', { sessionId, agentId, from: prevCwd, to: target.path });
  }

  /**
   * 단독 ref 는 re-key — nodes/topLevelPaths/childrenMap/satelliteMap/nodeAgentRefs/nodeProjectNames + 엣지 id 를 모두 고친다. 공유 ref 는 이 에이전트만 빠진다.
   * worktree/root 타입·이미 wt 접두가 붙은 키는 대상이 아니다.
   */
  private carryAgentNodesToWorktree(agentId: string, worktreeBubbleKey: string, wtPrefix: string, projectName: string): void {
    const ownedKeys: string[] = [];
    for (const [nodePath, refs] of this.graph.nodeAgentRefs) {
      if (refs.has(agentId)) ownedKeys.push(nodePath);
    }
    if (ownedKeys.length === 0) return;

    const idMap = new Map<string, string>();
    const otherActive = this.graph.getActiveAgentIds(agentId);

    // 깊은 키부터 처리해야 부모를 처리할 때 자식이 이미 새 키로 바뀐 상태가 보장된다 (childrenMap 일관성).
    ownedKeys.sort((a, b) => b.split('/').length - a.split('/').length);

    for (const oldKey of ownedKeys) {
      const refs = this.graph.nodeAgentRefs.get(oldKey);
      if (!refs) continue;
      const node = this.graph.nodes.get(oldKey);

      // 비rekey 대상: 노드가 이미 사라졌거나 worktree/root/이미 namespaced
      const isAlreadyNamespaced = /^wt[0-9a-z]+__/.test(oldKey);
      const isExtKey = oldKey.startsWith('__ext__') || /^wt[0-9a-z]+__ext__/.test(oldKey);
      const skipRekey =
        !node ||
        node.bubbleType === 'worktree' ||
        node.bubbleType === 'root' ||
        isAlreadyNamespaced ||
        isExtKey;

      if (skipRekey) {
        // 단순 ref/edge 정리만
        refs.delete(agentId);
        if (refs.size === 0) this.graph.nodeAgentRefs.delete(oldKey);
        continue;
      }

      // 활성 에이전트 기준 unique 판정 — idle 한 과거 에이전트의 잔여 ref 는 carry 에 영향 안 줌.
      // 같은 파일을 다른 ACTIVE 에이전트도 만지는 경우만 "공유" 로 판정해 carry 스킵(다른 에이전트 캔버스 보존).
      let sharedWithActive = false;
      for (const otherId of refs) {
        if (otherId !== agentId && otherActive.has(otherId)) {
          sharedWithActive = true;
          break;
        }
      }
      if (sharedWithActive) {
        refs.delete(agentId);
        continue;
      }

      // 단독 ref → re-key
      const newKey = `${wtPrefix}${oldKey}`;
      const newId = node!.bubbleType === 'file'
        ? `file-${hashString(`${this.graph.nodeScope()}::${newKey}`)}`
        : `folder-${hashString(`${this.graph.nodeScope()}::${newKey}`)}`;
      const oldId = node!.id;

      // nodes Map 이전
      this.graph.nodes.delete(oldKey);
      node!.path = newKey;
      node!.id = newId;
      this.graph.nodes.set(newKey, node!);
      idMap.set(oldId, newId);

      // nodeAgentRefs 이전
      this.graph.nodeAgentRefs.delete(oldKey);
      this.graph.nodeAgentRefs.set(newKey, new Set([agentId]));
      // §5.1 #2-1 (B) — 이번 턴 장부도 새 키로(그 에이전트 단독 버블이라 그 에이전트의 장부만 본다).
      const turn = this.graph.agentTurnNodes.get(agentId);
      if (turn?.delete(oldKey)) turn.add(newKey);

      // topLevelPaths: 마스터 top-level 이었으면 worktree children 으로 이전
      const wasTopLevel = this.graph.topLevelPaths.has(oldKey);
      if (wasTopLevel) {
        this.graph.topLevelPaths.delete(oldKey);
        this.graph.registerChild(worktreeBubbleKey, newKey);
      }

      // childrenMap: 부모의 children set 안의 oldKey → newKey 치환
      for (const [, childSet] of this.graph.childrenMap) {
        if (childSet.has(oldKey)) {
          childSet.delete(oldKey);
          childSet.add(newKey);
        }
      }
      // 자기 자신이 부모로서 가진 children 컬렉션도 키 이전
      const ownChildren = this.graph.childrenMap.get(oldKey);
      if (ownChildren) {
        this.graph.childrenMap.delete(oldKey);
        this.graph.childrenMap.set(newKey, ownChildren);
      }

      // satelliteMap: 부모 키로 가진 sats 이전 + 다른 부모의 sats set 안의 oldKey → newKey
      const ownSats = this.graph.satelliteMap.get(oldKey);
      if (ownSats) {
        this.graph.satelliteMap.delete(oldKey);
        this.graph.satelliteMap.set(newKey, ownSats);
      }
      for (const [, satSet] of this.graph.satelliteMap) {
        if (satSet.has(oldKey)) {
          satSet.delete(oldKey);
          satSet.add(newKey);
        }
      }

      // nodeProjectNames 이전 → worktree project 로 갱신
      this.graph.nodeProjectNames.delete(oldKey);
      this.graph.nodeProjectNames.set(newKey, projectName);
    }

    // 엣지 id remap (mainEdges + innerEdges)
    if (idMap.size > 0) {
      this.graph.mainEdges.remapIds(idMap);
      this.graph.innerEdges.remapIds(idMap);
    }

    // 공유 노드들의 엣지 cleanup (이 에이전트만 ref 에서 제거 — 다른 에이전트가 살아있으면 idle 안 됨)
    this.graph.mainEdges.removeAgentRefs(agentId, otherActive);
    this.graph.innerEdges.removeAgentRefs(agentId, otherActive);

    logger.info(`Carried ${idMap.size} unique nodes + ${ownedKeys.length - idMap.size} shared cleared for agent=${agentId} → worktree=${projectName}`);
    dbg('agent.carry.worktree', {
      agentId,
      worktreeBubbleKey,
      projectName,
      ownedTotal: ownedKeys.length,
      uniqueRekeyed: idMap.size,
      sharedCleared: ownedKeys.length - idMap.size,
    });
  }
}
