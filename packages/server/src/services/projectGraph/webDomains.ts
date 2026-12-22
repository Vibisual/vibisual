/** 에이전트가 열어 본 웹 주소를 도메인 버블로 모은다. */
import type { BubbleData, WebEntry, WebToolExtraction, HookEventPayload } from '@vibisual/shared';
import { DEFAULT_MAX_WEB_ENTRIES, WEB_ENTRY_MAX_BOUNDS, webNodeKey, extractWebEntry } from '@vibisual/shared';
import { logger } from '../../logger.js';
import { hashString, isPostToolPhase, WEB_READ_TOOL_NAME } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type WebDomainsHost = Pick<
  ProjectGraph,
  | 'sessionCwds' | 'topLevelPaths' | 'resolveOwnerTabProjectName' | 'nodeProjectNames' | 'addAgentRef' | 'nodes'
  | 'mainEdges' | 'nodeScope' | 'bumpHeat' | 'bumpMutationVersion'
>;

export class WebDomains {
  constructor(private readonly graph: WebDomainsHost) {}

  /**
   * §5.23 — 도메인 버블별 웹 이력 (노드 키 `__web__<host>` → 최신 우선 `WebEntry[]`).
   * 상한은 버블마다 `BubbleData.maxWebEntries` 가 정한다(없으면 `DEFAULT_MAX_WEB_ENTRIES`).
   */
  domainEntries = new Map<string, WebEntry[]>();

  // ─── §5.23 도메인 버블 ───

  /** §5.23 — `WebFetch`/`WebSearch` 한 건을 도메인 버블 + 항목으로 흘린다(사후에만 — 사전엔 결과가 없다). 도구명을 `Read` 로 정규화해 도메인 → 에이전트 화살표를 세운다(`lastTool` 엔 실제 이름). */
  routeWebTool(agent: BubbleData, payload: HookEventPayload): void {
    if (!isPostToolPhase(payload)) return;
    const toolName = payload.tool_name ?? '';
    if (!toolName) return;
    let found: WebToolExtraction | null;
    try {
      found = extractWebEntry(
        toolName,
        payload.tool_input,
        payload.tool_response,
        Date.now(),
        payload.tool_use_id ?? '',
      );
    } catch (err) {
      logger.debug('extractWebEntry failed', err);
      return;
    }
    // 모르는 것을 도메인으로 넘겨짚지 않는다 — 호스트를 못 세우면 버블도 항목도 만들지 않는다.
    if (!found) return;

    const key = webNodeKey(found.host);
    this.attachDomainNode(agent, key, found.host, toolName, this.graph.sessionCwds.get(payload.session_id) ?? payload.cwd);

    found.entry.agentId = agent.id;
    this.appendWebEntry(key, found.entry);
  }

  /**
   * 도메인 버블 하나를 그 에이전트에 잇는다 — 노드 · 최상위 · 탭 귀속 · 소유 기록 · 읽기 화살표.
   * 훅 경로(`routeWebTool`)와 §5.4 #36 (H) ①-2 다시 보기가 **같은 함수**를 탄다(두 벌이면 다시 선 버블이 어긋난다).
   */
  attachDomainNode(agent: BubbleData, key: string, host: string, toolName: string, sessionCwd: string | undefined): void {
    this.ensureDomainNode(key, host, toolName);
    this.graph.topLevelPaths.add(key);
    // 외부 폴더와 같은 규율 — 그 작업을 한 세션이 속한 탭 프로젝트로 귀속시켜야
    // `toProjectCheckpoint` 의 노드 필터를 통과해 껐다 켜도 남는다(§2.1 #5).
    const projName = this.graph.resolveOwnerTabProjectName(sessionCwd);
    if (projName) this.graph.nodeProjectNames.set(key, projName);
    this.graph.addAgentRef(key, agent.id);
    const node = this.graph.nodes.get(key);
    if (node) this.graph.mainEdges.upsert(agent.id, agent, node, WEB_READ_TOOL_NAME, agent.id);
  }

  /** 도메인 버블 1개 업서트. 외부 폴더(`ensureExternalFolder`)와 같은 모양이다. */
  private ensureDomainNode(key: string, host: string, toolName: string): void {
    const existing = this.graph.nodes.get(key);
    if (!existing) {
      this.graph.nodes.set(key, {
        id: `domain-${hashString(`${this.graph.nodeScope()}::${key}`)}`,
        label: host,
        bubbleType: 'domain',
        path: host,
        status: 'active',
        activity: 1,
        lastActivity: Date.now(),
        lastTool: toolName,
        childCount: 0,
      });
      // §5.24 — 웹 도구는 읽기 축이다(§5.23 이 엣지를 `Read` 로 정규화하는 것과 같은 사실).
      this.graph.bumpHeat(this.graph.nodes.get(key)!, toolName);
      return;
    }
    existing.bubbleType = 'domain';
    existing.label = host;
    existing.path = host;
    existing.status = 'active';
    existing.activity += 1;
    this.graph.bumpHeat(existing, toolName);
    existing.lastActivity = Date.now();
    existing.lastTool = toolName;
  }

  /** 이 도메인 버블의 항목 상한 — 노드의 `maxWebEntries` 우선, 없으면 기본값(§5.23). */
  private domainMaxEntries(key: string): number {
    const raw = this.graph.nodes.get(key)?.maxWebEntries;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) return DEFAULT_MAX_WEB_ENTRIES;
    return Math.min(WEB_ENTRY_MAX_BOUNDS.MAX, Math.max(WEB_ENTRY_MAX_BOUNDS.MIN, Math.floor(raw)));
  }

  /** 항목 1건 추가 — 최신이 위. 상한 초과분은 FIFO(오래된 것부터) 잘린다. */
  private appendWebEntry(key: string, entry: WebEntry): void {
    let list = this.domainEntries.get(key);
    if (!list) { list = []; this.domainEntries.set(key, list); }
    list.unshift(entry);
    this.trimWebEntries(key, list);
  }

  /** 목록을 그 버블의 상한까지 줄인다(오래된 것부터). */
  trimWebEntries(key: string, list: WebEntry[]): void {
    const cap = this.domainMaxEntries(key);
    if (list.length > cap) list.splice(cap);
  }

  /** 도메인 노드 ID → 내부 키. 없으면 null. 노드 ID 는 프로젝트 스코프가 섞여 유일하다. */
  domainKeyById(nodeId: string): string | null {
    for (const [key, node] of this.graph.nodes) {
      if (node.bubbleType === 'domain' && node.id === nodeId) return key;
    }
    return null;
  }

  /**
   * 도메인 버블별 항목 상한을 저장 + 기존 목록을 새 상한까지 즉시 FIFO 트림
   * (§7.5 `setFolderMaxSatellites` 선례와 동일).
   */
  setDomainMaxEntries(nodeId: string, max: number): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    const node = this.graph.nodes.get(key);
    if (!node) return false;
    const clamped = Math.min(
      WEB_ENTRY_MAX_BOUNDS.MAX,
      Math.max(WEB_ENTRY_MAX_BOUNDS.MIN, Math.floor(max)),
    );
    node.maxWebEntries = clamped;
    const list = this.domainEntries.get(key);
    if (list) this.trimWebEntries(key, list);
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 체크 = 제거 (§5.23). 그 항목 한 줄을 목록에서 뺀다. 없으면 false. */
  removeWebEntry(nodeId: string, entryId: string): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    const list = this.domainEntries.get(key);
    if (!list) return false;
    const idx = list.findIndex((e) => e.id === entryId);
    if (idx < 0) return false;
    list.splice(idx, 1);
    if (list.length === 0) this.domainEntries.delete(key);
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 그 도메인의 항목을 통째로 비운다. 버블 자체는 남는다(사용자가 따로 지운다). */
  clearWebEntries(nodeId: string): boolean {
    const key = this.domainKeyById(nodeId);
    if (!key) return false;
    this.domainEntries.delete(key);
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 도메인별 웹 이력 → domain node ID 기준 Record (`buildFileEditsRecord` 와 같은 규약). */
  buildDomainEntriesRecord(): Record<string, WebEntry[]> {
    const result: Record<string, WebEntry[]> = {};
    for (const [key, entries] of this.domainEntries) {
      const node = this.graph.nodes.get(key);
      if (!node) continue;
      result[node.id] = entries;
    }
    return result;
  }
}
