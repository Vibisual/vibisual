/** 한 세션이 함께 만진 파일의 미리보기 묶음. */
import { bundleSatelliteKey } from '@vibisual/shared';
import { samePath } from '../pathKey.js';
import { BUNDLE_BUBBLE, isPreviewBundleFile, previewBundleKindOf, type KindBundleKind } from '@vibisual/shared';
import { buildPreviewSessionState, type PreviewSessionState } from '../previewSessionState.js';
import { buildPreviewInventory, type PreviewInventoryGroup } from '../previewBundleInventory.js';
import type { BundleFilePage } from '@vibisual/shared';
import type { BubbleData } from '@vibisual/shared';
import { DEFAULT_MAX_SATELLITES, SATELLITE_MAX_BOUNDS, FOLDER_BUBBLE_TYPES } from '@vibisual/shared';
import { isRootKey } from './rootKeys.js';
import { normalize } from '../projectLocation.js';
import { ACTIVE_AGENT_MEMO_MS } from './graphShared.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type PreviewSessionsHost = Pick<
  ProjectGraph,
  | 'nodes' | 'mutationVersion' | 'agents' | 'childrenMap' | 'nodeAgentRefs' | 'isAlive' | 'usedInOpenTurn'
  | 'topLevelPaths' | 'satelliteMap' | 'external' | 'enrichNode' | 'resolveAbsolutePath' | 'audit' | 'fileHistory'
  | 'sessionCwds'
>;

export class PreviewSessions {
  constructor(private readonly graph: PreviewSessionsHost) {}

  recordPreviewSession(nodePath: string, agentId?: string, sessionId?: string): void {
    if (!isPreviewBundleFile(nodePath)) return;
    this.previewInventoryRevision += 1;
    if (!agentId || !sessionId) return;
    const node = this.graph.nodes.get(nodePath);
    if (!node || node.bubbleType !== 'file' || node.previewSessions?.[sessionId] === agentId) return;
    node.previewSessions = { ...node.previewSessions, [sessionId]: agentId };
    this.previewSessionMemo = null;
  }

  previewSessionMemo: { version: number; at: number; nodeCount: number; owners: Set<string>; state: PreviewSessionState } | null = null;

  previewSessionState(): PreviewSessionState {
    const now = Date.now();
    const memo = this.previewSessionMemo;
    if (memo && memo.version === this.graph.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS) return memo.state;
    const owners = new Set<string>();
    for (const agent of this.graph.agents.values()) if (!agent.trashed) owners.add(agent.id);
    if (memo && memo.nodeCount === this.graph.nodes.size && owners.size === memo.owners.size
      && [...owners].every((owner) => memo.owners.has(owner))) {
      memo.version = this.graph.mutationVersion;
      memo.at = now;
      return memo.state;
    }
    const state = buildPreviewSessionState(this.graph.nodes, this.graph.childrenMap, owners, this.graph.nodeAgentRefs);
    this.previewSessionMemo = { version: this.graph.mutationVersion, at: now, nodeCount: this.graph.nodes.size, owners, state };
    return state;
  }

  private previewInventoryRevision = 0;
  private previewInventoryMemo: {
    state: PreviewSessionState; revision: number; version: number; at: number;
    folders: Map<string, Map<string, PreviewInventoryGroup>>;
  } | null = null;

  /**
   * §5.1 #2-1 (B) — 묶음·미리보기 자리에 서는 것: 살아 있고(확인·유휴 TTL 이 걷지 않았다) 아직 확인하지 않은 턴에 쓴 것.
   * 소유 기록만 보면 확인한 지난 턴의 그림까지 묶음에 계속 쌓인다.
   */
  private isLivePreview(key: string): boolean {
    if (!isPreviewBundleFile(key)) return false;
    const node = this.graph.nodes.get(key);
    return node !== undefined && this.graph.isAlive(node) && this.graph.usedInOpenTurn(key);
  }

  private previewInventory(folderPath: string): Map<string, PreviewInventoryGroup> {
    const state = this.previewSessionState();
    const now = Date.now();
    const memo = this.previewInventoryMemo;
    // 살아 있음은 벽시계(TTL)와 턴 장부에 달려 있다 — 판과 시간 상한을 함께 건다(`activeAgentIdSet` 과 같은 규약).
    const folders = memo && memo.state === state && memo.revision === this.previewInventoryRevision
      && memo.version === this.graph.mutationVersion && now - memo.at < ACTIVE_AGENT_MEMO_MS
      ? memo.folders : new Map<string, Map<string, PreviewInventoryGroup>>();
    if (!memo || folders !== memo.folders) {
      this.previewInventoryMemo = { state, revision: this.previewInventoryRevision, version: this.graph.mutationVersion, at: now, folders };
    }
    const cached = folders.get(folderPath);
    if (cached) return cached;
    const keys = (isRootKey(folderPath)
      ? [...this.graph.topLevelPaths].filter((key) => this.graph.nodes.get(key)?.bubbleType === 'file')
      : [...new Set([...(state.folderFiles.get(folderPath) ?? []), ...(this.graph.satelliteMap.get(folderPath) ?? []), ...(this.graph.external.externalRollupSatellites.get(folderPath) ?? [])])])
      .filter((key) => this.isLivePreview(key));
    const groups = buildPreviewInventory(keys, this.graph.nodes, state.sessions);
    folders.set(folderPath, groups);
    return groups;
  }

  previewRepresentativeKeys(folderPath: string): Set<string> {
    const settings = this.graph.nodes.get(folderPath)?.bundleMaxSatellites;
    const keep = new Set<string>();
    for (const [token, group] of this.previewInventory(folderPath)) {
      const configured = settings?.[token] ?? settings?.[group.kind] ?? DEFAULT_MAX_SATELLITES;
      const count = Math.max(BUNDLE_BUBBLE.minMembers, Math.min(SATELLITE_MAX_BOUNDS.MAX, Math.floor(configured)));
      for (const key of group.keys.slice(0, count)) keep.add(key);
    }
    return keep;
  }

  enrichPreviewMember(folderPath: string, key: string, node: BubbleData): BubbleData {
    const enriched = this.graph.enrichNode(key, node);
    const kind = previewBundleKindOf(key);
    if (!kind) return enriched;
    const counts: Record<string, number> = {};
    const dirs: Record<string, string> = {};
    for (const group of this.previewInventory(folderPath).values()) {
      if (group.kind !== kind) continue;
      counts[group.sessionId] = group.keys.length;
      dirs[group.sessionId] = group.dir;
    }
    enriched.folderNodeId = this.graph.nodes.get(folderPath)?.id;
    enriched.previewSessionCounts = counts;
    enriched.previewSessionDirs = dirs;
    // The '' group already holds every session's files; summing session groups would count shared files twice.
    enriched.folderKindCount = counts[''] ?? 0;
    enriched.folderKindDir = dirs[''] ?? '';
    return enriched;
  }

  getBundleFiles(folderId: string, kind: KindBundleKind, sessionId?: string, page = 0, folderAbsolutePath?: string): BundleFilePage | null {
    const folderPath = [...this.graph.nodes].find(([key, node]) =>
      (FOLDER_BUBBLE_TYPES.has(node.bubbleType) || node.bubbleType === 'root')
      && (folderAbsolutePath
        ? samePath(this.graph.resolveAbsolutePath(key) ?? '', folderAbsolutePath)
        : folderId ? node.id === folderId : isRootKey(key)))?.[0];
    if (!folderPath) return null;
    const keys = this.previewInventory(folderPath).get(bundleSatelliteKey(kind, sessionId))?.keys ?? [];
    const lastPage = Math.max(0, Math.ceil(keys.length / BUNDLE_BUBBLE.interiorMax) - 1);
    const actualPage = Math.min(lastPage, Math.max(0, Math.floor(Number.isFinite(page) ? page : 0)));
    const items = keys.slice(actualPage * BUNDLE_BUBBLE.interiorMax, (actualPage + 1) * BUNDLE_BUBBLE.interiorMax)
      .flatMap((key) => {
        const node = this.graph.nodes.get(key);
        return node ? [this.enrichPreviewMember(folderPath, key, node)] : [];
      });
    return { items, total: keys.length, page: actualPage };
  }

  getBundleMembers(ids: readonly string[], kind: KindBundleKind, sessionId?: string): BubbleData[] {
    const requested = new Set(ids);
    const sessions = this.previewSessionState().sessions;
    const found = new Map<string, BubbleData>();
    for (const [key, node] of this.graph.nodes) {
      if (!requested.has(node.id) || node.bubbleType !== 'file' || previewBundleKindOf(key) !== kind) continue;
      const owners = sessions.get(key);
      if (!owners || (sessionId && !owners.includes(sessionId))) continue;
      if (!this.isLivePreview(key)) continue;
      found.set(node.id, this.graph.enrichNode(key, node));
    }
    return [...new Set(ids)].flatMap((id) => {
      const node = found.get(id);
      return node ? [node] : [];
    });
  }

  backfillPreviewSessions(): void {
    // Only explicit audit ownership can recover a custom agent's past session.
    for (const log of this.graph.audit.auditLogService.getSnapshot()) for (const entry of log.entries) {
      if (!entry.target || !entry.agentId || !entry.subAgentId || entry.decision === 'deny') continue;
      if (!isPreviewBundleFile(entry.target)) continue;
      const key = this.graph.fileHistory.canonicalFileKey(normalize(entry.target), this.graph.sessionCwds.get(entry.sessionId));
      if (this.graph.nodeAgentRefs.get(key)?.has(entry.agentId)) this.recordPreviewSession(key, entry.agentId, entry.subAgentId);
    }
    const knownSessions = new Map<string, string>();
    for (const [session, agent] of this.graph.agents) if (!agent.customCreated) knownSessions.set(agent.id, session);
    for (const [key, refs] of this.graph.nodeAgentRefs) for (const owner of refs) {
      const session = knownSessions.get(owner);
      if (session) this.recordPreviewSession(key, owner, session);
    }
    this.previewSessionMemo = null;
  }
}
