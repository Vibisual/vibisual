/** 에이전트와 그가 만진 파일 · 폴더의 연결 기록과 다시 잇기(§2.4). */
import { followsActivityBubbleLifecycle } from '../activityBubbleLifecycle.js';
import { capAgentLinkEntries, planLinkReplay, type LinkReplayOp } from '../agentLinkRecord.js';
import type { AgentLinkEntry, AgentLinkRecord, BubbleData, ActivityEdge, HookEventPayload } from '@vibisual/shared';
import { volatileFoldTarget } from '@vibisual/shared';
import { logger } from '../../logger.js';
import { normalize } from '../projectLocation.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AgentLinksHost = Pick<
  ProjectGraph,
  | 'nodeAgentRefs' | 'nodes' | 'nodeProjectNames' | 'web' | 'external' | 'resolveAbsolutePath' | 'mainEdges'
  | 'innerEdges' | 'childrenMap' | 'fileHistory' | 'agents' | 'bumpMutationVersion' | 'getActiveAgentIds'
  | 'removeAgentRefsPurging' | 'sessionCwds' | 'removeAgentRefs' | 'routeToolFilePath' | 'history'
>;

export class AgentLinks {
  constructor(private readonly graph: AgentLinksHost) {}

  /**
   * §5.4 #36 (H) ①-2 — 에이전트마다 마지막으로 걷힌 연결. 걷는 자리(`markAgentIdle`·고정 풀기)가 적고 `replayAgentLinks` 가 읽는다. 영속(한도 `capAgentLinkEntries`).
   * 바꿀 때 `bumpMutationVersion` — 스냅샷 `prevLinkCount` 가 여기서 나온다.
   */
  agentLinkRecords = new Map<string, AgentLinkRecord>();

  /**
   * §5.4 #36 (H) ①-2 — 걷기 직전에 연결을 한 벌 적는다([이전 연결 다시 보기]). 다시 세우기가 훅 라우팅이라 그 입력(경로·호스트·앱)과 라우팅이 모르는 칸(횟수·자리·표식·상한)만 적는다.
   * 하나도 없으면 옛 기록을 둔다 — 걷힌 뒤의 헛클릭이 빈 것으로 덮으면 다시 볼 길이 사라진다.
   */
  captureAgentLinks(agentId: string): void {
    let parentsOf: Map<string, string[]> | null = null;
    let touchedAt: Map<string, number> | null = null;
    const entries: AgentLinkEntry[] = [];
    for (const [key, refs] of this.graph.nodeAgentRefs) {
      if (!refs.has(agentId)) continue;
      const node = this.graph.nodes.get(key);
      if (!node || !followsActivityBubbleLifecycle(node)) continue;
      const entry: AgentLinkEntry = { key, bubbleType: node.bubbleType };
      if (node.commandApp) {
        const project = this.graph.nodeProjectNames.get(key);
        if (!project) continue;
        entry.commandApp = node.commandApp;
        entry.project = project;
      } else if (node.bubbleType === 'domain') {
        entry.target = node.path; // 도메인 노드의 path 는 호스트다(`ensureDomainNode`).
        const web = this.graph.web.domainEntries.get(key);
        if (web && web.length > 0) entry.webEntries = web.map((w) => ({ ...w }));
      } else {
        const ext = this.graph.external.externalKeyParts(key);
        const abs = ext ? ext.abs : this.graph.resolveAbsolutePath(key);
        if (!abs) continue;
        entry.target = normalize(abs);
        if (ext && node.bubbleType === 'file') {
          // Grep/Glob 결과는 훑은 폴더에 붙는다(§2.1) — 그 모양을 다시 세우려고 적는다.
          parentsOf ??= this.childParentIndex();
          const natural = this.naturalExternalFolder(entry.target);
          const parents = (parentsOf.get(key) ?? [])
            .map((p) => this.graph.external.externalKeyParts(p)?.abs)
            .filter((p): p is string => typeof p === 'string');
          const others = parents.filter((p) => p !== natural);
          if (others.length > 0) {
            entry.folders = others;
            if (!parents.includes(natural)) entry.folderOnly = true;
          }
        }
      }
      if (node.lastTool) entry.lastTool = node.lastTool;
      // 순서의 근거는 노드의 `lastActivity` 가 아니라 **선의 시각**이다 — 완료 강등이 그 에이전트의 버블을 모두 같은
      // 시각으로 다시 찍어(§2.4 TTL 시계) 누가 마지막이었는지가 지워지지만, 선은 만질 때마다만 시각을 받는다.
      touchedAt ??= this.edgeTouchTimes();
      const at = touchedAt.get(node.id) ?? node.lastActivity;
      if (at !== undefined) entry.lastActivity = at;
      entry.activity = node.activity;
      if (node.readCount !== undefined) entry.readCount = node.readCount;
      if (node.writeCount !== undefined) entry.writeCount = node.writeCount;
      if (node.position) entry.position = { ...node.position };
      if (node.appWork) entry.appWork = { ...node.appWork };
      if (node.maxSatellites !== undefined) entry.maxSatellites = node.maxSatellites;
      if (node.bundleMaxSatellites) entry.bundleMaxSatellites = { ...node.bundleMaxSatellites };
      if (node.maxWebEntries !== undefined) entry.maxWebEntries = node.maxWebEntries;
      entries.push(entry);
    }
    if (entries.length === 0) return;
    this.agentLinkRecords.set(agentId, { at: Date.now(), entries: capAgentLinkEntries(entries) });
  }

  /** 버블 id → 닿은 활동 선(메인·내부) 중 가장 늦은 시각(파일이면 마지막으로 만진 때). */
  private edgeTouchTimes(): Map<string, number> {
    const out = new Map<string, number>();
    for (const edge of [...this.graph.mainEdges.getAll(), ...this.graph.innerEdges.getAll()]) {
      for (const id of [edge.source, edge.target]) {
        const prev = out.get(id);
        if (prev === undefined || edge.timestamp > prev) out.set(id, edge.timestamp);
      }
    }
    return out;
  }

  /** 자식 키 → 부모 키들(`childrenMap` 의 역). 연결을 적을 때 한 번 짓는다 — 외부 파일이 어느 폴더에 붙어 있었나. */
  private childParentIndex(): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const [parent, children] of this.graph.childrenMap) {
      for (const child of children) {
        const list = out.get(child);
        if (list) list.push(parent);
        else out.set(child, [parent]);
      }
    }
    return out;
  }

  /** 외부 파일이 낱개로 흘렀을 때 붙는 폴더 — `processExternalFile` 과 같은 규칙(직속 부모 → 휘발 자리 접기). */
  private naturalExternalFolder(normAbs: string): string {
    const raw = this.graph.fileHistory.externalParentFolder(normAbs);
    const folded = volatileFoldTarget(raw);
    return folded ? folded.abs : raw;
  }

  /**
   * §5.4 #36 (H) ①-2 — 연결 고정/풀기. 풀 때 실행 중이 아니면 확인 dismiss 처럼 바로 걷되 에이전트 상태는 건드리지 않는다.
   * 고정돼 있지 않던 것을 푸는 요청은 걷지 않는다(늦게 온 중복 요청이 버블을 지우지 않게).
   */
  setAgentLinksPinned(
    nodeId: string,
    pinned: boolean,
  ): { ok: true; linksPinned: boolean; purged: string[] } | { ok: false; reason: 'not-found' | 'not-eligible' } {
    let agent: BubbleData | undefined;
    for (const a of this.graph.agents.values()) {
      if (a.id === nodeId) { agent = a; break; }
    }
    if (!agent) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.trashed === true) return { ok: false, reason: 'not-eligible' };
    this.graph.bumpMutationVersion();
    if (pinned) {
      agent.linksPinned = true;
      return { ok: true, linksPinned: true, purged: [] };
    }
    const wasPinned = agent.linksPinned === true;
    delete agent.linksPinned;
    if (!wasPinned || agent.status === 'active') return { ok: true, linksPinned: false, purged: [] };
    delete agent.linksReplay;
    const activeIds = this.graph.getActiveAgentIds(agent.id);
    this.captureAgentLinks(agent.id);
    const purged = this.graph.removeAgentRefsPurging(agent.id, activeIds);
    this.graph.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.graph.innerEdges.removeAgentRefs(agent.id, activeIds);
    this.removeAgentFileFolderEdges(agent.id);
    return { ok: true, linksPinned: false, purged };
  }

  /**
   * §5.4 #36 (H) ①-2 — [이전 연결 다시 보기]: 걷힌 연결을 훅과 같은 라우팅으로 다시 세운다. 새로 선 버블만 기록의 횟수·자리·표식을 받는다(다시 흘리는 것은 활동이 아니다).
   * 끝은 idle · 선 비활성. 에이전트를 완료로 꾸미지 않는다 — 완료음·알림이 거짓으로 울린다. `linksReplay` 가 다음 확인 클릭까지 붙든다.
   */
  replayAgentLinks(
    nodeId: string,
  ): { ok: true; restored: number } | { ok: false; reason: 'not-found' | 'not-eligible' | 'running' | 'empty' } {
    let agent: BubbleData | undefined;
    let sessionId: string | undefined;
    for (const [sid, a] of this.graph.agents) {
      if (a.id === nodeId) { agent = a; sessionId = sid; break; }
    }
    if (!agent || sessionId === undefined) return { ok: false, reason: 'not-found' };
    if (agent.bubbleType !== 'agent' || agent.trashed === true) return { ok: false, reason: 'not-eligible' };
    if (agent.status === 'active') return { ok: false, reason: 'running' };
    const record = this.agentLinkRecords.get(agent.id);
    if (!record || record.entries.length === 0) return { ok: false, reason: 'empty' };
    this.graph.bumpMutationVersion();

    const kept = new Map<string, Pick<BubbleData, 'activity' | 'readCount' | 'writeCount' | 'lastTool'>>();
    for (const e of record.entries) {
      const n = this.graph.nodes.get(e.key);
      if (n) kept.set(e.key, { activity: n.activity, readCount: n.readCount, writeCount: n.writeCount, lastTool: n.lastTool });
    }
    const sessionCwd = this.graph.sessionCwds.get(sessionId);
    for (const op of planLinkReplay(record.entries)) this.replayLinkOp(agent, sessionId, sessionCwd, op);

    const activeIds = this.graph.getActiveAgentIds(agent.id);
    this.graph.removeAgentRefs(agent.id, activeIds);
    this.graph.mainEdges.removeAgentRefs(agent.id, activeIds);
    this.graph.innerEdges.removeAgentRefs(agent.id, activeIds);

    let restored = 0;
    for (const e of record.entries) {
      const n = this.graph.nodes.get(e.key);
      if (!n) continue;
      restored += 1;
      const prev = kept.get(e.key);
      if (prev) {
        n.activity = prev.activity;
        if (prev.readCount === undefined) delete n.readCount; else n.readCount = prev.readCount;
        if (prev.writeCount === undefined) delete n.writeCount; else n.writeCount = prev.writeCount;
        if (prev.lastTool === undefined) delete n.lastTool; else n.lastTool = prev.lastTool;
        continue;
      }
      if (e.activity !== undefined) n.activity = e.activity;
      if (e.readCount !== undefined) n.readCount = e.readCount;
      if (e.writeCount !== undefined) n.writeCount = e.writeCount;
      if (e.lastTool !== undefined) n.lastTool = e.lastTool;
      if (e.position && !n.position) n.position = { ...e.position };
      if (e.appWork && !n.appWork) n.appWork = { ...e.appWork };
      if (e.maxSatellites !== undefined && n.maxSatellites === undefined) n.maxSatellites = e.maxSatellites;
      if (e.bundleMaxSatellites && !n.bundleMaxSatellites) n.bundleMaxSatellites = { ...e.bundleMaxSatellites };
      if (e.maxWebEntries !== undefined && n.maxWebEntries === undefined) n.maxWebEntries = e.maxWebEntries;
    }
    if (restored > 0) agent.linksReplay = true;
    return { ok: true, restored };
  }

  /** 다시 세우기 한 걸음 — 걸음마다 그 종류의 기존 등록 함수를 탄다. 한 걸음이 실패해도 나머지는 선다. */
  private replayLinkOp(agent: BubbleData, sessionId: string, sessionCwd: string | undefined, op: LinkReplayOp): void {
    try {
      if (op.kind === 'file' || op.kind === 'dir') {
        const payload: HookEventPayload = {
          session_id: sessionId,
          hook_event_name: 'PostToolUse',
          tool_name: op.tool,
          tool_input: {},
          ...(sessionCwd ? { cwd: sessionCwd } : {}),
          ...(op.kind === 'dir' && op.files ? { tool_response: { filenames: [...op.files] } } : {}),
        };
        // 워크트리 이주는 태우지 않는다 — 지난 연결을 다시 보는 것은 "그 워크트리로 옮겨 앉았다"는 신호가 아니다.
        this.graph.routeToolFilePath(agent, payload, op.target, op.tool, {
          isDirectory: op.kind === 'dir',
          allowWorktreeMigration: false,
        });
        return;
      }
      if (op.kind === 'domain') {
        this.graph.web.attachDomainNode(agent, op.key, op.host, op.tool, sessionCwd);
        // 버블과 함께 사라진 웹 이력을 되돌린다 — 이미 있으면(버블이 남아 있었다) 그쪽이 권위다.
        if (op.webEntries && !this.graph.web.domainEntries.has(op.key)) {
          const list = op.webEntries.map((w) => ({ ...w }));
          this.graph.web.domainEntries.set(op.key, list);
          this.graph.web.trimWebEntries(op.key, list);
        }
        return;
      }
      this.graph.history.upsertCommandAppNode(agent, op.key, op.target, op.project, op.tool, () => false);
    } catch (err) {
      logger.debug(`replayLinkOp failed (${op.kind})`, err);
    }
  }

  /** 공통 활동 버블 ID 집합 — 파일·폴더·도메인·명령 앱은 같은 엣지 정리 규칙을 따른다. */
  collectFileFolderBubbleIds(): Set<string> {
    const ids = new Set<string>();
    for (const n of this.graph.nodes.values()) {
      if (followsActivityBubbleLifecycle(n)) {
        ids.add(n.id);
      }
    }
    return ids;
  }

  /** 에이전트와 공통 활동 버블 사이의 엣지를 메인/이너 양쪽에서 삭제. */
  removeAgentFileFolderEdges(agentBubbleId: string, fileFolderIds?: Set<string>): void {
    const ids = fileFolderIds ?? this.collectFileFolderBubbleIds();
    const pred = (edge: ActivityEdge): boolean => {
      if (edge.source === agentBubbleId) return ids.has(edge.target);
      if (edge.target === agentBubbleId) return ids.has(edge.source);
      return false;
    };
    this.graph.mainEdges.removeByPredicate(pred);
    this.graph.innerEdges.removeByPredicate(pred);
  }
}
