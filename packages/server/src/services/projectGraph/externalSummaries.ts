/** 프로젝트 밖 폴더를 몇 개까지 · 얼마나 깊게 보일지와 웹 버블 묶기(§2.1 · §5.23). */
import { HOST_PLATFORM } from '../pathKey.js';
import { keepSatelliteSeats } from '@vibisual/shared';
import {
  EXTERNAL_FOLDER_MAX,
  EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT,
  EXTERNAL_SUMMARY_CHIPS,
  EXTERNAL_TOP_BUDGET_DEFAULT,
  externalPromotionScore,
  normalizeExternalTopBudget,
  normalizeExternalFolderMergeDepth,
  pickPromotedExternalFolders,
  volatilePlaceOf,
  type ExternalPromotionCandidate,
} from '@vibisual/shared';
import { WEB_GROUP_OFF, normalizeWebGroupSettings, sameWebGroupSettings, type WebGroupSettings } from '@vibisual/shared';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ExternalSummariesHost = Pick<
  ProjectGraph,
  | 'external' | 'nodes' | 'nodeProjectNames' | 'getPrimaryProjectName' | 'bumpMutationVersion' | 'satelliteMap'
  | 'removeBubble' | 'mutationVersion' | 'previews' | 'folderMaxSatellites' | 'childrenMap' | 'topLevelPaths'
  | 'nodeAgentRefs' | 'existenceMissCount' | 'mainEdges' | 'innerEdges'
>;

export class ExternalSummaries {
  constructor(private readonly graph: ExternalSummariesHost) {}

  /** §2.1 (B) — 최상위에 동시에 세울 외부 폴더 예산(옵션창이 정하는 머신 단위 설정). 핀(`preservePinned`)은 이 수에 들지 않는다. */
  private externalTopBudget = EXTERNAL_TOP_BUDGET_DEFAULT;
  /** 같은 절대경로 앞 N단계를 외부 폴더 한 버블로 묶는다. 0이면 활동 기반 표시. 머신 기본값 — 아래 프로젝트 값이 이긴다. */
  private externalFolderMergeDepth = EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT;
  /** §2.1 #5 — 프로젝트 이름 → 그 프로젝트 외부 폴더 전체에 거는 통합 깊이(디테일 창에서 정함). 없으면 위 기본값. */
  externalFolderMergeDepthByProject = new Map<string, number>();
  /** §5.23 웹 버블 묶기 설정(`getSnapshot` 이 이대로 묶는다). 머신 단위라 매니저가 모든 인스턴스에 민다(`externalTopBudget` 과 같은 길). 씨앗은 꺼짐 — 기본값(켬)은 앱이 부팅 때 민다. */
  webGroup: WebGroupSettings = { ...WEB_GROUP_OFF };
  /** §5.23 — 접힌 버블의 자리(접힌 id → {x,y}). 노드 장부에 없는 보기라 저장하지 않는다 — 비면 가장 최근 호스트의 자리를 물려받는다. */
  webFoldPositions = new Map<string, { x: number; y: number }>();

  /** §2.1 (B) — 최상위 외부 폴더 예산. 바뀐 때만 다시 세운다(헛 rebuild 는 훅을 무겁게 하고 클라를 헛 리렌더시킨다). */
  setExternalTopBudget(budget: number): void {
    const next = normalizeExternalTopBudget(budget);
    if (next === this.externalTopBudget) return;
    this.externalTopBudget = next;
    this.graph.external.rebuildExternalFolderTree();
  }

  /** 저장 직후 이미 떠 있는 외부 폴더도 같은 깊이로 다시 묶는다. 내부 폴더는 대상이 아니다. */
  setExternalFolderMergeDepth(depth: number): void {
    const next = normalizeExternalFolderMergeDepth(depth);
    if (next === this.externalFolderMergeDepth) return;
    this.externalFolderMergeDepth = next;
    this.graph.external.rebuildExternalFolderTree();
  }

  /**
   * §2.1 #5 — 외부 폴더 버블 하나에서 그 프로젝트의 통합 깊이를 바꾼다(`null` = 전용 값 걷기 → 기본값).
   * 버블 하나가 아니라 그 프로젝트의 외부 폴더 전체가 다시 묶인다. `changed` 면 체크포인트 dirty.
   */
  setExternalFolderMergeDepthForNode(nodeId: string, depth: number | null): 'not-found' | 'unchanged' | 'changed' {
    let target: string | null = null;
    for (const [key, node] of this.graph.nodes) {
      if (node.bubbleType === 'external_folder' && node.id === nodeId) { target = key; break; }
    }
    if (!target) return 'not-found';
    const prefix = this.graph.external.externalKeyParts(target)?.prefix ?? '';
    const sameNamespace: string[] = [];
    for (const [key, node] of this.graph.nodes) {
      if (node.bubbleType === 'external_folder' && this.graph.external.externalKeyParts(key)?.prefix === prefix) sameNamespace.push(key);
    }
    const projectName = this.externalGroupProject(sameNamespace);
    if (!projectName) return 'not-found';
    const before = this.externalFolderMergeDepthByProject.get(projectName);
    if (depth === null) {
      if (before === undefined) return 'unchanged';
      this.externalFolderMergeDepthByProject.delete(projectName);
    } else {
      const next = normalizeExternalFolderMergeDepth(depth);
      if (before === next) return 'unchanged';
      this.externalFolderMergeDepthByProject.set(projectName, next);
    }
    this.graph.external.rebuildExternalFolderTree();
    return 'changed';
  }

  /** 외부 폴더 묶음(같은 네임스페이스)의 소속 프로젝트 — 영속화 귀속(`nodeProjectNames`)이 정본, 없으면 주 프로젝트. */
  externalGroupProject(keys: Iterable<string>): string | null {
    for (const key of keys) {
      const name = this.graph.nodeProjectNames.get(key);
      if (name) return name;
    }
    return this.graph.getPrimaryProjectName();
  }

  /** 그 프로젝트에 걸린 통합 깊이 — 전용 값이 없으면 머신 기본값. */
  externalMergeDepthFor(projectName: string | null): number {
    if (projectName) {
      const own = this.externalFolderMergeDepthByProject.get(projectName);
      if (own !== undefined) return own;
    }
    return this.externalFolderMergeDepth;
  }

  /** §5.23 웹 버블 묶기 설정. 판만 올린다 — 안 올리면 200ms 캐시가 옛 스냅샷을 준다. 바뀌면 접힌 자리를 비운다(묶음 id 가 바뀔 수 있다). */
  setWebGroupSettings(settings: WebGroupSettings): void {
    const next = normalizeWebGroupSettings(settings);
    if (sameWebGroupSettings(next, this.webGroup)) return;
    this.webGroup = next;
    this.webFoldPositions.clear();
    this.graph.bumpMutationVersion();
  }

  getWebGroupSettings(): WebGroupSettings {
    return { ...this.webGroup };
  }

  /** §2.1 (C) — `external_folder` 총량 상한(가장 식은 것부터, 화면 자리만 회수). 에이전트 참조는 보지 마라 — 강등에도 남아 거의 다 제외된다. 핀·도는 자리만 지킨다. 접합은 세지 않는다. */
  enforceExternalFolderCap(): void {
    const now = Date.now();
    let total = 0;
    const removable: { id: string; score: number }[] = [];
    for (const [key, node] of this.graph.nodes) {
      if (node.bubbleType !== 'external_folder') continue;
      if ((this.graph.satelliteMap.get(key)?.size ?? 0) === 0) continue; // 접합 ❌
      total++;
      if (node.pinned || node.preservePinned) continue;
      if (node.status === 'active') continue;
      removable.push({ id: node.id, score: externalPromotionScore(node, now) });
    }
    const excess = total - EXTERNAL_FOLDER_MAX;
    if (excess <= 0 || removable.length === 0) return;
    removable.sort((a, b) => a.score - b.score); // 식은 것부터
    for (const entry of removable.slice(0, excess)) this.graph.removeBubble(entry.id);
  }

  /** §2.1 (B) — 접합 밖으로 꺼낼 외부 폴더 고르기. 예산 = 최상위 외부 버블 수라 트라이 루트를 먼저 빼고 센다. 핀은 예산을 쓰지 않는다. */
  pickExternalPromotions(
    prefix: string,
    touchedAbs: readonly string[],
    tree: ReadonlyMap<string, string | null>,
    mergeDepth: number,
  ): Set<string> {
    const now = Date.now();
    let rootCount = 0;
    for (const parent of tree.values()) if (parent === null) rootCount++;
    // 경로 통합을 켜면 활동 예산으로 묶음을 다시 쪼개지 않는다. 명시적 핀은 계속 존중한다.
    const room = mergeDepth > 0 ? 0 : Math.max(0, this.externalTopBudget - rootCount);

    const candidates: ExternalPromotionCandidate[] = [];
    for (const abs of touchedAbs) {
      const parentAbs = tree.get(abs) ?? null;
      if (parentAbs === null) continue; // 이미 최상위 — 꺼낼 자리가 아니다
      const key = this.graph.external.externalFolderKey(prefix, abs);
      const node = this.graph.nodes.get(key);
      if (!node) continue;
      candidates.push({
        key,
        // 부모를 함께 넘겨야 "한 부모에서 몰아 꺼내지 않기"가 성립한다 — 이것이 없으면 형제
        //   12개가 예산을 통째로 먹어 접합 트리가 무너진다.
        parentKey: this.graph.external.externalFolderKey(prefix, parentAbs),
        pinned: node.pinned === true || node.preservePinned === true,
        activity: node.activity,
        readCount: node.readCount,
        writeCount: node.writeCount,
        lastActivity: node.lastActivity,
      });
    }
    return pickPromotedExternalFolders(candidates, room, now);
  }

  /**
   * §2.1 (A) — 접합·조상의 요약(만진 폴더·파일 수 · 이름 칩 · 읽기/쓰기 합). 없으면 접합이 §5.24 히트맵에서 늘 회색이다.
   * 표시 전용 파생값이라 저장하지 않는다. 깊은 곳 → 얕은 곳 한 번(O(n)) — 훅 경로다.
   */
  rebuildExternalSummaries(assigned: ReadonlyMap<string, string | null>): void {
    // 사라진 자리의 접힘 기록을 걷는다(살아 있는 노드 것만 남긴다).
    for (const key of [...this.graph.external.externalFoldedPlaces.keys()]) {
      if (!this.graph.nodes.has(key)) this.graph.external.externalFoldedPlaces.delete(key);
    }
    // 복원 직후에는 이 맵이 비어 있다 — 위성 파일의 **실경로**에서 다시 센다(위성은 접히지 않은
    // 실경로로 등록되므로 휘발 세그먼트가 그대로 남아 있다). 위성 상한에 걸린 만큼은 셀 수 없어
    // 실제보다 작을 수 있고, 그래서 **모르는 것을 채우지 않는다** — 0 이면 배지를 아예 안 단다.
    for (const [key] of assigned) {
      const own = this.graph.satelliteMap.get(key);
      if (!own || own.size === 0) continue;
      let places = this.graph.external.externalFoldedPlaces.get(key);
      for (const fileKey of own) {
        const abs = this.graph.external.externalKeyParts(fileKey)?.abs;
        if (!abs) continue;
        const place = volatilePlaceOf(abs);
        if (!place) continue;
        if (!places) {
          places = new Set<string>();
          this.graph.external.externalFoldedPlaces.set(key, places);
        }
        places.add(place);
      }
    }

    const depthOf = (key: string): number => this.graph.external.externalKeyParts(key)?.abs.split('/').length ?? 0;
    const deepFirst = [...assigned.keys()].sort((a, b) => depthOf(b) - depthOf(a));

    const folders = new Map<string, number>();
    const files = new Map<string, Set<string>>();
    const reads = new Map<string, number>();
    const writes = new Map<string, number>();
    const chips = new Map<string, { name: string; score: number }[]>();
    const now = Date.now();
    // 굴리는 동안만 넉넉히 들고, 화면에는 `EXTERNAL_SUMMARY_CHIPS` 개만 간다 —
    // 중간에서 3개로 잘라 버리면 더 뜨거운 형제가 나중에 합류해도 자리가 없다.
    const chipCarry = EXTERNAL_SUMMARY_CHIPS * 4;

    for (const key of deepFirst) {
      const node = this.graph.nodes.get(key);
      if (!node) continue;
      const own = this.graph.satelliteMap.get(key);
      const touched = (own?.size ?? 0) > 0;

      // 화면에 적는 값은 **자손 것만**이다 — 만진 폴더는 자기 위성 수를 이미
      // `satelliteFileCount` 로 말하고 있어, 자기를 더하면 같은 파일을 두 번 세는 것처럼 읽힌다.
      const descFolders = folders.get(key) ?? 0;
      const descFiles = files.get(key);
      const descChips = chips.get(key);
      node.externalDescendantFolders = descFolders;
      node.externalDescendantFiles = descFiles?.size ?? 0;
      // 히트 합만 **자기 포함**이다 — 색이 답해야 하는 질문은 "이 서브트리가 얼마나 뜨거운가"이고,
      // 접합은 자기 히트가 늘 0 이라 포함해도 접합의 값은 달라지지 않는다.
      node.externalRollupReadCount = (reads.get(key) ?? 0) + (node.readCount ?? 0);
      node.externalRollupWriteCount = (writes.get(key) ?? 0) + (node.writeCount ?? 0);

      const places = this.graph.external.externalFoldedPlaces.get(key);
      if (places && places.size > 0) node.externalFoldedPlaces = places.size;
      else delete node.externalFoldedPlaces;

      if (descChips && descChips.length > 0) {
        node.externalSummaryChips = descChips.slice(0, EXTERNAL_SUMMARY_CHIPS).map((c) => c.name);
      } else {
        delete node.externalSummaryChips;
      }

      // 부모에게 물려줄 값 = 자손 것 + 자기 것.
      const parent = assigned.get(key) ?? null;
      if (!parent) continue;
      folders.set(parent, (folders.get(parent) ?? 0) + descFolders + (touched ? 1 : 0));
      let parentFiles = files.get(parent);
      if (!parentFiles) {
        parentFiles = new Set<string>();
        files.set(parent, parentFiles);
      }
      if (descFiles) for (const f of descFiles) parentFiles.add(f);
      if (own) for (const f of own) parentFiles.add(f);
      reads.set(parent, (reads.get(parent) ?? 0) + (node.externalRollupReadCount ?? 0));
      writes.set(parent, (writes.get(parent) ?? 0) + (node.externalRollupWriteCount ?? 0));

      const merged = [...(chips.get(parent) ?? []), ...(descChips ?? [])];
      if (touched) merged.push({ name: node.label, score: externalPromotionScore(node, now) });
      merged.sort((a, b) => b.score - a.score);
      chips.set(parent, merged.slice(0, chipCarry));
    }
  }

  /** 표시할 위성 키의 단일 창구(자기 것 + 물려받은 것, 상한까지 최근순). 헤더 카운트(`satelliteFileCount`)도 이 함수를 봐야 한다 — 두 벌이면 숫자와 위성 수가 어긋난다. */
  private effectiveSatelliteMemo: { version: number; entries: Map<string, string[]> } | null = null;

  effectiveSatelliteKeys(folderPath: string): string[] {
    if (!this.effectiveSatelliteMemo || this.effectiveSatelliteMemo.version !== this.graph.mutationVersion) {
      this.effectiveSatelliteMemo = { version: this.graph.mutationVersion, entries: new Map() };
    }
    const cached = this.effectiveSatelliteMemo.entries.get(folderPath);
    if (cached) return cached;
    const keys = this.computeEffectiveSatelliteKeys(folderPath);
    this.effectiveSatelliteMemo.entries.set(folderPath, keys);
    return keys;
  }

  private computeEffectiveSatelliteKeys(folderPath: string): string[] {
    const own = this.graph.satelliteMap.get(folderPath);
    const inherited = this.graph.external.externalRollupSatellites.get(folderPath);
    const merged = new Set<string>(own ?? []);
    for (const k of inherited ?? []) merged.add(k);
    for (const k of this.graph.previews.previewSessionState().folderFiles.get(folderPath) ?? []) merged.add(k);
    const cap = this.graph.folderMaxSatellites(folderPath);
    if (merged.size <= cap) return [...merged];
    const previews = this.graph.previews.previewSessionState().sessions;
    const ordinary = [...merged].filter((id) => !previews.has(id));
    const keep = keepSatelliteSeats(ordinary.map((id) => ({ id, path: id, lastActivity: this.graph.nodes.get(id)?.lastActivity ?? 0 })), cap, { platform: HOST_PLATFORM });
    return [...merged].filter((id) => previews.has(id) || keep.has(id));
  }

  /** 부모-자식 링크 1개 해제 (childCount 동기화 포함). 노드 자체는 건드리지 않는다. */
  detachChild(parentKey: string, childKey: string): void {
    const children = this.graph.childrenMap.get(parentKey);
    if (!children) return;
    if (!children.delete(childKey)) return;
    this.graph.previews.previewSessionMemo = null;
    if (children.size === 0) this.graph.childrenMap.delete(parentKey);
    const parent = this.graph.nodes.get(parentKey);
    if (parent) parent.childCount = children.size;
  }

  /** 쓸모를 다한 접합 버블 껍데기 제거 — 자식은 이미 다른 부모로 옮겨 간 뒤에만 호출한다. */
  dropExternalJunction(key: string, nodeId: string): void {
    this.graph.nodes.delete(key);
    this.graph.childrenMap.delete(key);
    this.graph.satelliteMap.delete(key);
    this.graph.external.externalRollupSatellites.delete(key);
    this.graph.external.externalFoldedPlaces.delete(key);
    this.graph.topLevelPaths.delete(key);
    this.graph.nodeAgentRefs.delete(key);
    this.graph.nodeProjectNames.delete(key);
    this.graph.existenceMissCount.delete(key);
    for (const [parentKey] of [...this.graph.childrenMap]) this.detachChild(parentKey, key);
    this.graph.mainEdges.removeByPredicate((e) => e.source === nodeId || e.target === nodeId);
    this.graph.innerEdges.removeByPredicate((e) => e.source === nodeId || e.target === nodeId);
  }

  /** 외부 폴더 키의 **최상위 조상** — 에이전트 엣지가 걸릴 자리(내부 폴더가 첫 세그먼트를
   *  돌려주는 것과 대칭). 부모 사슬이 끊겨 있으면 자기 자신. */
  externalTopAncestor(key: string, assigned: Map<string, string | null>): string {
    let cur = key;
    for (let hop = 0; hop < 64; hop++) {
      const parent = assigned.get(cur);
      if (!parent) return cur;
      cur = parent;
    }
    return cur;
  }
}
