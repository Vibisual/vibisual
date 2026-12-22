/** 프로젝트 밖 폴더의 트리 — 짓기 · 접기 · 끌어올리기(§2.1). */
import { HOST_PLATFORM } from '../pathKey.js';
import { keepSatelliteSeats } from '@vibisual/shared';
import { externalPlaceKeyFor, externalFolderMergeTarget, volatileFoldTarget } from '@vibisual/shared';
import { hashString, extractDirToolFiles, EXT_KEY_MARK, EXTERNAL_JUNCTION_TOOL, EXTERNAL_PLACE_CTX } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ExternalTreeHost = Pick<
  ProjectGraph,
  | 'fileHistory' | 'folderMaxSatellites' | 'registerChild' | 'topLevelPaths' | 'nodeProjectNames' | 'addAgentRef'
  | 'externalView' | 'upsertNode' | 'registerSatellite' | 'nodes' | 'innerEdges' | 'satelliteMap' | 'previews'
  | 'nodeScope' | 'bumpHeat' | 'projects' | 'childrenMap' | 'mainEdges' | 'nodeAgentRefs' | 'bumpMutationVersion'
  | 'isAlive'
>;

export class ExternalTree {
  constructor(private readonly graph: ExternalTreeHost) {}

  /**
   * §2.1 #5 — 외부 폴더 조상이 물려받은 위성(자손이 만진 파일). 없으면 최상위에 서는 접합(만져진 적 없는 조상)에 파일이 하나도 안 보인다.
   * `satelliteMap` 에 심지 마라 — 접합/만진 폴더 판정이 그 크기로 돌아(§2.1 invariant) 1자형 경유 체인이 되살아난다.
   * 표시 전용 파생값(`rebuildExternalFolderTree` 가 매번 다시 만든다, 저장 ❌).
   */
  externalRollupSatellites = new Map<string, Set<string>>();
  /**
   * §2.1 (C) — 외부 폴더 키 → 그 아래로 접힌 휘발 자리(세션 UUID 등). 세션마다 생기는 폴더는 가장 가까운 비휘발 조상에 모이므로(`processExternalFile`)
   * 몇 곳이 접혔는지를 여기서 센다. 표시 전용 — 복원 뒤 `rebuildExternalFolderTree` 가 위성 실경로에서 다시 세운다.
   */
  externalFoldedPlaces = new Map<string, Set<string>>();

  /** 외부 폴더 접합 트리 재구성 중인가 — 재구성이 불러오는 제거·업서트가 다시 재구성을 부르는 것을 막는다. */
  private rebuildingExternalTree = false;

  /**
   * §2.1 — 만진 외부 파일의 직속 부모 폴더 하나만 `external_folder` 로(드라이브 루트부터의 체인 ❌), 파일은 위성. 돌려주는 것은 다시 세운 트리(§2.1 #5)의 최상위 조상이다(엣지는 화면의 버블에).
   * wtPrefix 가 있으면 워크트리 버블 아래에 접두를 붙여 넣는다(부모 캔버스 최상위를 더럽히지 않게).
   */
  processExternalFile(
    absolutePath: string,
    toolName: string,
    agentId?: string,
    isDirectory = false,
    worktreeBubbleKey?: string | null,
    wtPrefix = '',
    projectName?: string | null,
    toolResponse?: Record<string, unknown>,
    dirToolCwd?: string,
    previewSessionId?: string,
  ): string | null {
    const normAbs = absolutePath.replace(/\\/g, '/');
    // 파일이면 부모 폴더가 외부 폴더, 디렉토리면 그 디렉토리 자체가 외부 폴더
    const rawFolderAbs = isDirectory ? normAbs : this.graph.fileHistory.externalParentFolder(normAbs);

    // §2.1 (C) — 세션마다 새로 생기는 자리(`…/<세션UUID>/tasks`)는 **자기 버블을 갖지 않고**
    //   가장 가까운 비휘발 조상에 모인다. 앱을 켜 둔 시간에 비례해 버블이 느는 축을 여기서 끊는다.
    //   위성(파일)은 아래에서 **실경로 그대로** 등록되므로 어느 세션의 것인지는 잃지 않는다.
    const folded = volatileFoldTarget(rawFolderAbs);
    const folderAbs = folded ? folded.abs : rawFolderAbs;

    const folderKey = this.externalFolderKey(wtPrefix, folderAbs);

    // §2.1 불변식 — external_folder 는 위성 ≥ 1. Grep/Glob 결과 0·파싱 실패면 폴더도 만들지 않는다.
    let resultFiles: string[] = [];
    if (isDirectory) {
      // 폴더 노드 미존재 상태에서도 maxSatellites 기본값을 알 수 있어야 함 (folderMaxSatellites 는 폴더 없으면 default 반환).
      const cap = this.graph.folderMaxSatellites(folderKey);
      // 결과 파일 검증·상대경로 해석의 기준은 **실제로 훑은 그 폴더**다(접힌 조상 ❌ —
      // 조상을 주면 하위 판정이 느슨해지고 상대경로가 엉뚱한 자리로 풀린다).
      resultFiles = extractDirToolFiles(toolResponse, dirToolCwd, rawFolderAbs, cap);
      if (resultFiles.length === 0) return null;
    }

    // 접은 자리는 세어 둔다 — 화면이 "세션 N곳"이라고 말할 수 있는 유일한 근거다.
    if (folded) {
      let places = this.externalFoldedPlaces.get(folderKey);
      if (!places) {
        places = new Set<string>();
        this.externalFoldedPlaces.set(folderKey, places);
      }
      places.add(folded.volatile);
    }

    // 외부 폴더 1개 업서트 + 계층 등록
    this.ensureExternalFolder(folderKey, folderAbs, toolName);
    if (worktreeBubbleKey) {
      this.graph.registerChild(worktreeBubbleKey, folderKey);
    } else {
      this.graph.topLevelPaths.add(folderKey);
    }
    if (projectName) this.graph.nodeProjectNames.set(folderKey, projectName);
    if (agentId) this.graph.addAgentRef(folderKey, agentId);

    // 파일 노드 + satellite 등록
    if (!isDirectory) {
      // 키는 canonicalFileKey 와 같은 헬퍼 — 두 벌이면 diff 가 안 붙는다.
      const fileKey = this.graph.fileHistory.externalFileNodeKey(normAbs, wtPrefix);
      this.registerExternalSatellite(folderKey, fileKey, toolName, agentId, projectName, previewSessionId);
    } else {
      // Grep/Glob — 하위 디렉토리 결과도 grep 한 폴더 하나의 위성으로 평탄화한다(§2.1).
      for (const absFile of resultFiles) {
        const fileKey = this.externalFolderKey(wtPrefix, absFile);
        this.registerExternalSatellite(folderKey, fileKey, toolName, agentId, projectName, previewSessionId);
      }
    }

    // 외부 폴더끼리의 계층을 다시 세우고, 이 폴더가 속한 최상위 조상을 돌려준다.
    const assigned = this.rebuildExternalFolderTree();
    return this.graph.externalView.externalTopAncestor(folderKey, assigned);
  }

  /** 외부 폴더의 파일 위성 1개 등록 — 노드/계층/내부 엣지/satellite/카운트 갱신 (§2.1). */
  private registerExternalSatellite(
    folderKey: string,
    fileKey: string,
    toolName: string,
    agentId?: string,
    projectName?: string | null,
    previewSessionId?: string,
  ): void {
    this.graph.upsertNode(fileKey, 'file', toolName, true);
    this.graph.registerChild(folderKey, fileKey);
    this.graph.registerSatellite(folderKey, fileKey);
    const folderNode = this.graph.nodes.get(folderKey);
    const fileNode = this.graph.nodes.get(fileKey);
    if (folderNode && fileNode) {
      this.graph.innerEdges.upsert(folderNode.id, folderNode, fileNode, toolName, agentId);
      const sat = this.graph.satelliteMap.get(folderKey);
      folderNode.satelliteFileCount = sat ? sat.size : 0;
    }
    if (projectName) this.graph.nodeProjectNames.set(fileKey, projectName);
    if (agentId) this.graph.addAgentRef(fileKey, agentId);
    this.graph.previews.recordPreviewSession(fileKey, agentId, previewSessionId);
  }

  /** external_folder 업서트(라벨은 절대경로). 옛 file 타입은 고친다. `quiet` 는 접합 전용 — 활동을 올리거나 식은 버블을 깨우지 않는다(가짜 활동 ❌). 라벨은 트리 재구성이 확정한다. */
  private ensureExternalFolder(
    key: string,
    absolutePath: string,
    toolName: string,
    opts?: { quiet?: boolean },
  ): void {
    const existing = this.graph.nodes.get(key);
    if (!existing) {
      this.graph.nodes.set(key, {
        id: `folder-${hashString(`${this.graph.nodeScope()}::${key}`)}`,
        label: `(ext) ${absolutePath}`,
        bubbleType: 'external_folder',
        path: absolutePath,
        absolutePath,
        status: opts?.quiet ? 'idle' : 'active',
        activity: opts?.quiet ? 0 : 1,
        lastActivity: Date.now(),
        lastTool: toolName,
        childCount: 0,
        satelliteFileCount: 0,
      });
      // §5.24 — quiet 은 "실제로 만진 것이 아님"(접합 조상 세우기 등)이라 히트로 세지 않는다.
      if (!opts?.quiet) this.graph.bumpHeat(this.graph.nodes.get(key)!, toolName);
      return;
    }
    if (existing.bubbleType === 'file') {
      existing.bubbleType = 'external_folder';
      existing.id = `folder-${hashString(`${this.graph.nodeScope()}::${key}`)}`;
      existing.satelliteFileCount = existing.satelliteFileCount ?? 0;
    }
    existing.path = absolutePath;
    existing.absolutePath = absolutePath;
    if (opts?.quiet) return;
    existing.label = `(ext) ${absolutePath}`;
    existing.status = 'active';
    existing.activity += 1;
    this.graph.bumpHeat(existing, toolName);
    existing.lastActivity = Date.now();
    existing.lastTool = toolName;
  }

  // ─── 외부 폴더 접합 트리 (§2.1 #5) ───

  /** 외부 노드 키(`<wtPrefix>__ext__<절대경로>`)를 네임스페이스와 절대경로로 가른다. */
  externalKeyParts(key: string): { prefix: string; abs: string } | null {
    const i = key.indexOf(EXT_KEY_MARK);
    if (i < 0) return null;
    return { prefix: key.slice(0, i), abs: key.slice(i + EXT_KEY_MARK.length) };
  }

  /** 외부 폴더 키 조립 — `externalKeyParts` 의 역함수. */
  externalFolderKey(prefix: string, abs: string): string {
    return `${prefix}${EXT_KEY_MARK}${abs}`;
  }

  /** 드라이브 루트(`c:`) / POSIX 루트(`/`) 인가 — 접합 버블로 만들지 않을 자리. */
  private static isDriveRootPath(abs: string): boolean {
    return abs === '' || abs === '/' || /^[a-zA-Z]:$/.test(abs);
  }

  /** 외부 폴더 네임스페이스(wtPrefix) → 그 워크트리 버블 키. 최상위 스코프면 null.
   *  prefix 는 `wt<hash(워크트리경로)>__` 라 등록된 프로젝트를 되짚으면 복원된다(새 영속 상태 ❌). */
  private worktreeKeyForExtPrefix(prefix: string): string | null {
    if (!prefix) return null;
    for (const key of this.graph.projects.keys()) {
      if (`wt${hashString(key).toString(36)}__` === prefix) return key;
    }
    return null;
  }

  /**
   * 외부 폴더 → 압축 트라이(재질화 경로 → 부모, null=최상위). 버블은 만진 폴더와 자식 둘 이상인 분기점(접합)뿐.
   * 드라이브 루트는 접합으로 만들지 않는다 — 만진 적 없는 `c:` 가 최상위에 서면 외부 폴더의 뜻이 무너진다.
   */
  private static compressExternalTrie(absPaths: string[]): Map<string, string | null> {
    interface TrieNode {
      abs: string;
      touched: boolean;
      children: Map<string, TrieNode>;
    }
    const roots = new Map<string, TrieNode>();

    for (const abs of absPaths) {
      const segs = abs.split('/');
      let level = roots;
      let node: TrieNode | undefined;
      for (let i = 0; i < segs.length; i++) {
        const seg = segs[i]!;
        // POSIX 절대경로는 첫 세그먼트가 빈 문자열 — 그 자리의 경로는 `/` 다.
        const stepAbs = segs.slice(0, i + 1).join('/') || '/';
        let child = level.get(seg);
        if (!child) {
          child = { abs: stepAbs, touched: false, children: new Map() };
          level.set(seg, child);
        }
        node = child;
        level = child.children;
      }
      if (node) node.touched = true;
    }

    const result = new Map<string, string | null>();
    const walk = (node: TrieNode, materializedAncestor: string | null): void => {
      const isBranch = node.children.size >= 2 && !ExternalTree.isDriveRootPath(node.abs);
      const materialized = node.touched || isBranch;
      let nextAncestor = materializedAncestor;
      if (materialized) {
        result.set(node.abs, materializedAncestor);
        nextAncestor = node.abs;
      }
      for (const child of node.children.values()) walk(child, nextAncestor);
    };
    for (const root of roots.values()) walk(root, null);
    return result;
  }

  /** 경로 앞 N단계가 다른 폴더끼리는 얕은 공통 조상 아래로 합치지 않는다. */
  private externalFolderTree(absPaths: string[], depth: number): Map<string, string | null> {
    if (depth === 0) return ExternalTree.compressExternalTrie(absPaths);
    const groups = new Map<string, string[]>();
    for (const abs of absPaths) {
      const target = externalFolderMergeTarget(abs, depth);
      const members = groups.get(target) ?? [];
      members.push(abs);
      groups.set(target, members);
    }
    const tree = new Map<string, string | null>();
    for (const [target, members] of groups) {
      // 일치하는 폴더가 여럿일 때만 지정 깊이의 조상을 세운다. 원본 노드·위성은 보존한다.
      const paths = members.length > 1 ? [...members, target] : members;
      for (const [abs, parent] of ExternalTree.compressExternalTrie(paths)) tree.set(abs, parent);
    }
    return tree;
  }

  /**
   * §2.1 #5 — 같은 부모면 같은 버블 밑으로(전부 최상위면 `…/<세션UUID>/tasks` 류가 캔버스를 쪼갠다). 만진 폴더 = 위성 ≥ 1 — 새 영속 필드 없이 왕복에도 같은 답.
   * @returns 외부 폴더 키 → 부모 키(null=최상위).
   */
  rebuildExternalFolderTree(): Map<string, string | null> {
    const assigned = new Map<string, string | null>();
    if (this.rebuildingExternalTree) return assigned;
    this.rebuildingExternalTree = true;
    try {
      // ⓪ 총량 상한 — 넘치면 가장 식은 것부터 걷는다(§2.1 (C)). 트리를 세우기 **전에** 한다:
      //    여기서 사라진 노드가 아래 ①의 수집에 섞이면 이미 없는 자리에 부모를 배선하게 된다.
      //    `removeBubble` 이 다시 부르는 rebuild 는 위 재진입 가드가 삼킨다(무한 루프 ❌).
      this.graph.externalView.enforceExternalFolderCap();

      // ① 살아 있는 외부 폴더를 네임스페이스별로 모아 "만진 것 / 접합" 으로 가른다.
      //    `all` 은 ③의 청소 범위 — 외부 폴더의 부모가 될 수 있는 자리는 같은 네임스페이스의
      //    외부 폴더와 워크트리 컨테이너뿐이라, `childrenMap` 전체를 훑을 필요가 없다(훅 경로다).
      const groups = new Map<string, { touched: string[]; junctions: Set<string>; all: Set<string> }>();
      for (const [key, node] of this.graph.nodes) {
        if (node.bubbleType !== 'external_folder') continue;
        const parts = this.externalKeyParts(key);
        if (!parts) continue;
        let group = groups.get(parts.prefix);
        if (!group) {
          group = { touched: [], junctions: new Set(), all: new Set() };
          groups.set(parts.prefix, group);
        }
        group.all.add(key);
        if ((this.graph.satelliteMap.get(key)?.size ?? 0) > 0) group.touched.push(parts.abs);
        else group.junctions.add(key);
      }

      for (const [prefix, group] of groups) {
        const container = this.worktreeKeyForExtPrefix(prefix);
        // §2.1 #5 — 깊이는 이 묶음이 속한 프로젝트의 것(디테일 창 값 → 없으면 머신 기본값).
        const groupProject = this.graph.externalView.externalGroupProject(group.all);
        const mergeDepth = this.graph.externalView.externalMergeDepthFor(groupProject);
        const mergeDepthCustom = groupProject !== null && this.graph.externalView.externalFolderMergeDepthByProject.has(groupProject);
        const tree = this.externalFolderTree(group.touched, mergeDepth);
        // §2.1 (B) — 예산 안에서 무엇을 최상위로 꺼낼지. 트리를 세운 **뒤에** 정해야 한다
        //   (누가 이미 최상위인지 알아야 남은 자리를 셀 수 있다).
        const promoted = this.graph.externalView.pickExternalPromotions(prefix, group.touched, tree, mergeDepth);
        const liveKeys = new Set<string>();
        // ③-b 가 "새로 최상위에 선 버블"을 가리려면 ②가 배선을 바꾸기 **전** 최상위가 필요하다.
        const rootsBefore = new Set<string>();
        for (const key of group.all) {
          if (this.graph.topLevelPaths.has(key) || (container !== null && this.graph.childrenMap.get(container)?.has(key) === true)) {
            rootsBefore.add(key);
          }
        }

        // ② 노드 업서트 + 부모 배선. 얕은 곳부터 — 부모가 먼저 서야 registerChild 가 카운트를 맞춘다.
        const ordered = [...tree.keys()].sort((a, b) => a.split('/').length - b.split('/').length);
        for (const abs of ordered) {
          const key = this.externalFolderKey(prefix, abs);
          // 승격된 폴더는 조상 접합 아래가 아니라 **최상위**에 선다. 서브트리는 따라 올라간다
          //   (그 자손의 부모는 여전히 이 폴더라 관계가 끊기지 않는다).
          const parentAbs = promoted.has(key) ? null : (tree.get(abs) ?? null);
          const parentKey = parentAbs === null ? null : this.externalFolderKey(prefix, parentAbs);
          liveKeys.add(key);
          assigned.set(key, parentKey);

          // 접합은 에이전트가 만진 적 없다 — 활동 카운트를 올리지 않는다(가짜 활동 금지).
          this.ensureExternalFolder(key, abs, EXTERNAL_JUNCTION_TOOL, { quiet: true });

          if (parentKey) {
            this.graph.registerChild(parentKey, key);
            this.graph.topLevelPaths.delete(key);
            if (container) this.graph.externalView.detachChild(container, key);
            const parentNode = this.graph.nodes.get(parentKey);
            const childNode = this.graph.nodes.get(key);
            if (parentNode && childNode) {
              this.graph.innerEdges.upsert(parentNode.id, parentNode, childNode, EXTERNAL_JUNCTION_TOOL);
            }
          } else if (container) {
            this.graph.registerChild(container, key);
            this.graph.topLevelPaths.delete(key);
          } else {
            this.graph.topLevelPaths.add(key);
          }

          // 라벨: 최상위는 전체 절대경로(어디인지 알아야 한다), 중첩은 부모로부터의 상대경로
          // — 내부 폴더가 폴더명만 보여 주는 것과 같은 규율. 전체 경로는 `absolutePath` 에 남는다.
          const node = this.graph.nodes.get(key);
          if (node) {
            node.label = parentAbs === null
              ? `(ext) ${abs}`
              : abs.slice(parentAbs.length + 1) || abs;
            // §2.1 (D) — 알려진 자리면 **i18n 키**를 실어 보낸다(문구는 클라이언트가 고른다 —
            //   서버에는 i18n 런타임이 없고 화면 글자는 12개 로케일이다). 라벨·`absolutePath`·
            //   노드 키는 그대로라 탐색기 열기·위성 매칭은 한 글자도 바뀌지 않는다.
            const placeKey = externalPlaceKeyFor(abs, EXTERNAL_PLACE_CTX);
            if (placeKey) node.externalPlaceKey = placeKey;
            else delete node.externalPlaceKey;
            // §2.1 (B) — 예산으로 꺼내 온 자리인가(핀으로 올라온 것은 `preservePinned` 가 말한다).
            if (promoted.has(key) && !(node.pinned || node.preservePinned) && parentAbs === null) {
              node.externalPromoted = true;
            } else {
              delete node.externalPromoted;
            }
            // §2.1 #5 — 디테일 창이 이 값을 그대로 보인다(클라가 기본값과 섞어 계산하지 않게).
            node.externalMergeDepth = mergeDepth;
            if (mergeDepthCustom) node.externalMergeDepthCustom = true;
            else delete node.externalMergeDepthCustom;
          }
        }

        // ③ 옮겨 간 외부 폴더의 옛 배선 청소(컨테이너 부착은 ② 몫). 훅 경로라 이 네임스페이스만 훑는다(`childrenMap` 전량 ❌).
        for (const parentKey of group.all) {
          const children = this.graph.childrenMap.get(parentKey);
          if (!children) continue;
          for (const childKey of [...children]) {
            if (!liveKeys.has(childKey)) continue;
            if ((assigned.get(childKey) ?? null) !== parentKey) this.graph.externalView.detachChild(parentKey, childKey);
          }
        }

        // 기존 활동선도 지금 보이는 조상으로 옮긴다. 접합을 지우기 전에 옮겨야 선이 함께
        // 삭제되지 않는다. 시간·활성·참조를 그대로 옮기며 새 활동(upsert)은 만들지 않는다.
        const rootKeys = [...assigned].filter(([key, parent]) => liveKeys.has(key) && parent === null).map(([key]) => key);
        const edgeHosts = new Map<string, string>();
        for (const key of group.all) {
          const node = this.graph.nodes.get(key);
          if (!node) continue;
          const oldAbs = this.externalKeyParts(key)!.abs;
          const candidates = rootKeys.filter((root) => key.startsWith(`${root}/`)
            && (mergeDepth === 0
              || externalFolderMergeTarget(this.externalKeyParts(root)!.abs, mergeDepth)
                === externalFolderMergeTarget(oldAbs, mergeDepth)));
          const hostKey = assigned.has(key)
            ? this.graph.externalView.externalTopAncestor(key, assigned)
            : candidates.length === 1 ? candidates[0] : undefined;
          // 삭제될 접합이 여러 새 묶음의 조상이면 여기서 한 곳에 몰지 않는다 — 조각마다 ③-b 가 나눠 준다.
          const host = hostKey ? this.graph.nodes.get(hostKey) : undefined;
          if (host && host.id !== node.id) edgeHosts.set(node.id, host.id);
        }
        if (edgeHosts.size > 0) {
          this.graph.mainEdges.remapIds(edgeHosts);
          this.graph.mainEdges.pruneOppositePairs();
        }

        // ③-b 갈라져 새로 최상위에 선 버블은 자기를 담던 옛 최상위의 선·생존을 물려받는다(⑤가 접합을 지우기 전에).
        //   캔버스는 에이전트와 이어진 외부 버블만 그린다 — 안 넘기면 조각째 사라지고, 다시 묶어도 넘길 선이 없다.
        this.inheritSurfacedExternalRoots(rootKeys.filter((key) => !rootsBefore.has(key)), rootsBefore);

        // ④ 접합은 자손의 소속·참조·생사를 물려받는다 — 없으면 체크포인트·dismiss 정리에서 빠지고, TTL 로 부모만 먼저 사라져 자식이 스냅샷에서 빠진다. 아래에서 위로(깊은 곳부터).
        //    만진 폴더는 소속·참조가 이미 자기 것이라 생사만 받는다 — 건너뛰면 그 위 접합까지 자손의 생사가 끊긴다.
        const deepFirst = [...tree.keys()].sort((a, b) => b.split('/').length - a.split('/').length);
        for (const abs of deepFirst) {
          const key = this.externalFolderKey(prefix, abs);
          const touched = (this.graph.satelliteMap.get(key)?.size ?? 0) > 0;
          const children = this.graph.childrenMap.get(key);
          if (!children) continue;
          const node = this.graph.nodes.get(key);
          for (const childKey of children) {
            if (!touched) {
              const childProject = this.graph.nodeProjectNames.get(childKey);
              if (childProject && !this.graph.nodeProjectNames.has(key)) this.graph.nodeProjectNames.set(key, childProject);
              for (const agentId of this.graph.nodeAgentRefs.get(childKey) ?? []) this.graph.addAgentRef(key, agentId, childKey);
            }
            const childNode = this.graph.nodes.get(childKey);
            if (node && childNode) {
              node.lastActivity = Math.max(node.lastActivity ?? 0, childNode.lastActivity ?? 0);
              if (childNode.status === 'active') node.status = 'active';
            }
          }
        }

        // ⑤ 더 이상 분기점이 아닌 접합은 껍데기만 지운다(자식은 ②에서 이미 새 부모로 옮겨 갔다 —
        //    `removeBubble` 의 자식 동반 제거를 태우면 멀쩡한 폴더까지 딸려 나간다).
        for (const key of group.junctions) {
          if (liveKeys.has(key)) continue;
          const node = this.graph.nodes.get(key);
          if (!node || node.pinned || node.preservePinned) continue;
          this.graph.externalView.dropExternalJunction(key, node.id);
        }
      }

      this.rebuildExternalRollupSatellites(assigned);
      this.graph.externalView.rebuildExternalSummaries(assigned);
      this.graph.bumpMutationVersion();
      return assigned;
    } finally {
      this.rebuildingExternalTree = false;
    }
  }

  /**
   * §2.1 #5 — 새로 최상위에 선 외부 버블에 그것을 담던 옛 최상위(경로상 가장 가까운 조상)의 생존 시계와 에이전트 선을 넘긴다.
   * 선은 그 아래를 실제로 만진 에이전트(`nodeAgentRefs`) 것만, 그런 기록이 없으면 전부 — 어느 쪽이든 조각은 캔버스에 남는다.
   */
  private inheritSurfacedExternalRoots(surfaced: readonly string[], rootsBefore: ReadonlySet<string>): void {
    if (surfaced.length === 0 || rootsBefore.size === 0) return;
    let neighbors: Map<string, Set<string>> | null = null;
    let copiedAny = false;
    for (const key of surfaced) {
      const node = this.graph.nodes.get(key);
      if (!node) continue;
      let hostKey: string | null = null;
      for (const old of rootsBefore) {
        if (key.startsWith(`${old}/`) && (hostKey === null || old.length > hostKey.length)) hostKey = old;
      }
      const host = hostKey ? this.graph.nodes.get(hostKey) : undefined;
      if (!host) continue;

      // 옛 버블이 보이던 중이면 조각도 지금 보여야 한다 — 오래 전에 만진 폴더가 갈라지자마자 TTL 에 걸려 빠지지 않게.
      const hostAlive = this.graph.isAlive(host);
      node.lastActivity = Math.max(node.lastActivity ?? 0, host.lastActivity ?? 0);
      if (hostAlive && !this.graph.isAlive(node)) node.lastActivity = Date.now();

      neighbors ??= this.mainEdgeNeighbors();
      if (neighbors.has(node.id)) continue; // 이미 자기 선이 있다
      const hostAgents = neighbors.get(host.id);
      if (!hostAgents || hostAgents.size === 0) continue;
      const touchedBy = new Set<string>();
      for (const [refKey, refs] of this.graph.nodeAgentRefs) {
        if (refKey !== key && !refKey.startsWith(`${key}/`)) continue;
        for (const agentId of refs) if (hostAgents.has(agentId)) touchedBy.add(agentId);
      }
      const keep = (other: string): boolean => touchedBy.size === 0 || touchedBy.has(other);
      if (this.graph.mainEdges.copyEndpoint(host.id, node.id, keep) === 0) continue;
      copiedAny = true;
      neighbors.set(node.id, new Set([...hostAgents].filter(keep)));
    }
    if (copiedAny) this.graph.mainEdges.pruneOppositePairs();
  }

  /** 메인 엣지의 끝 id → 반대쪽 끝 id 들. */
  private mainEdgeNeighbors(): Map<string, Set<string>> {
    const neighbors = new Map<string, Set<string>>();
    const link = (end: string, other: string): void => {
      const set = neighbors.get(end);
      if (set) set.add(other);
      else neighbors.set(end, new Set([other]));
    };
    for (const edge of this.graph.mainEdges.getAll()) {
      link(edge.source, edge.target);
      link(edge.target, edge.source);
    }
    return neighbors;
  }

  /**
   * §2.1 #5 — 조상에 자손의 파일을 물려준다. `externalRollupSatellites` 에 심어 위성 ≥ 1 판정을 흔들지 않는다. 매번 통째로 — 증분이면 옛 조상에 유령 위성이 남는다.
   * @param assigned 방금 세운 자식 키 → 부모 키(null=최상위).
   */
  private rebuildExternalRollupSatellites(assigned: ReadonlyMap<string, string | null>): void {
    this.externalRollupSatellites.clear();
    for (const [key] of assigned) {
      const own = this.graph.satelliteMap.get(key);
      if (!own || own.size === 0) continue; // 접합은 스스로 만진 것이 없다 — 물려줄 것도 없다
      let ancestor = assigned.get(key) ?? null;
      // 최상위까지 올라가며 모든 조상에 얹는다(내부 폴더의 조상 루프와 같은 모양).
      while (ancestor) {
        let set = this.externalRollupSatellites.get(ancestor);
        if (!set) {
          set = new Set();
          this.externalRollupSatellites.set(ancestor, set);
        }
        for (const fileKey of own) set.add(fileKey);
        ancestor = assigned.get(ancestor) ?? null;
      }
    }
    // Rollups use the same document quota as direct satellites.
    for (const [key, set] of this.externalRollupSatellites) {
      const cap = this.graph.folderMaxSatellites(key);
      if (set.size <= cap) continue;
      const kept = keepSatelliteSeats([...set].map((id) => ({ id, path: id, lastActivity: this.graph.nodes.get(id)?.lastActivity ?? 0 })), cap, { platform: HOST_PLATFORM });
      this.externalRollupSatellites.set(key, kept);
    }
  }
}
