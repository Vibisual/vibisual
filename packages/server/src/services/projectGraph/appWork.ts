/** 앱 버블이 시킨 일이 만진 파일을 앱에 묶는다(§5.1 #2-1). */
import path from 'node:path';
import fs from 'node:fs';
import { HOST_PLATFORM, pathKey, samePath } from '../pathKey.js';
import { APP_WORK, commandAppNodeIds, extractBashScanAnchors, sameAppWork, withAppWorkMark } from '@vibisual/shared';
import type { BubbleData, HookEventPayload, QueuedCommand, AppBubble } from '@vibisual/shared';
import { fileFaceKindOf, previewLaneOf, projectRelativePath, withWorkPreview, type PreviewLane } from '@vibisual/shared';
import { shellDialectOfTool } from '@vibisual/shared';
import { logger } from '../../logger.js';
import { normalize, resolveRelative, isAbsoluteNormalized } from '../projectLocation.js';
import { BASH_WRITE_TOOL_NAME, EXTERNAL_PLACE_CTX } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/**
 * §5.1 #2-1 (F) ① — 한 sub 의 **지금 앱 작업**. `nodeIds` 는 이 인스턴스에 실재하는 앱 노드, `since` 는 그 작업 명령이
 * 나간 시각(작업 폴더 훑기가 "그 뒤에 생긴 파일"을 가르는 기준 — 모르면 0 이고 훑지 않는다).
 */
export interface AppWorkContext {
  readonly subId: string;
  readonly nodeIds: readonly string[];
  readonly commandId: string | null;
  readonly since: number;
}

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AppWorkHost = Pick<
  ProjectGraph,
  | 'items' | 'commandQueuesRef' | 'completedCommandArchiveRef' | 'sessionCwds' | 'nodes' | 'fileHistory'
  | 'shellStartCwdFor' | 'getProjectForCwd' | 'agents' | 'nodeAgentRefs' | 'routeToolFilePath' | 'bumpMutationVersion'
  | 'asyncChangeCallback' | 'getProjectByName'
>;

export class AppWork {
  constructor(private readonly graph: AppWorkHost) {}

  /**
   * §5.1 #2-1 (F) ③ — 작업 폴더 훑기의 기준 자리(sub 마다 · 명령이 바뀌면 비운다) · 대기 중인 훑기. 둘 다 런타임 전용이다
   * (다시 만들 수 있는 파생물 — 체크포인트 ❌). 열쇠는 `세션 키 \0 sub id`.
   */
  private appWorkAnchors = new Map<string, { commandId: string | null; since: number; anchors: Set<string> }>();
  private appWorkScanTimers = new Map<string, ReturnType<typeof setTimeout>>();
  /** §5.4 #36 (L) — 결과 없는 화면의 작업 폴더 감시(앱 노드마다 · 런타임 전용 — 재시작 뒤엔 다음 앱 작업부터 다시 모은다). */
  workPreviewWatch = new Map<string, { anchors: string[]; since: number; touchedAt: number }>();
  private workPreviewScanning = false;

  // ─── §5.1 #2-1 (F) 앱 작업물 ───

  /**
   * §5.1 #2-1 (F) ① — 이 sub 의 지금 앱 작업(실재하는 앱 노드만): 도는 명령의 `appNodeIds`(옛 명령은 본문 노드 id) → 없으면 지금 이어진 앱 노드(§5.4 #36 (I) —
   * 마지막 앱 명령 노드가 이어져 있으면 그것으로 좁힘) → 그것도 없으면 마지막 앱 명령. `appNodesOff` 명령은 앱 작업이 아니다(폴백 ❌).
   * 서버는 앱 이름·확장자를 모른다 — 어느 노드가 돌지는 화면이 고른다(§5.13 (P-4)).
   */
  appWorkFor(sessionKey: string, subId: string, agentId: string): AppWorkContext | null {
    const exists = (id: string): boolean => this.graph.items.appBubbles.has(id);
    const queue = this.graph.commandQueuesRef.get(sessionKey) ?? [];
    const executing = queue.find((c) => c.subAgentId === subId && c.status === 'executing') ?? null;
    let nodeIds = executing ? commandAppNodeIds(executing).filter(exists) : [];
    let source: QueuedCommand | null = executing;
    if (nodeIds.length === 0) {
      if (executing?.appNodesOff === true) return null; // 칩을 모두 끈 명령 — 사용자가 이 앱의 일이 아니라고 했다
      let archived: string[] = [];
      let archivedFrom: QueuedCommand | null = null;
      const archive = this.graph.completedCommandArchiveRef.get(sessionKey) ?? [];
      for (let i = archive.length - 1; i >= 0 && archived.length === 0; i -= 1) {
        const c = archive[i]!;
        if (c.subAgentId !== subId) continue;
        archived = commandAppNodeIds(c).filter(exists);
        if (archived.length > 0) archivedFrom = c;
      }
      const linked = this.linkedAppNodeIds(agentId);
      if (linked.length > 0) {
        const narrowed = archived.filter((id) => linked.includes(id));
        nodeIds = narrowed.length > 0 ? narrowed : linked;
        if (source === null && narrowed.length > 0) source = archivedFrom;
      } else {
        nodeIds = archived;
        if (source === null) source = archivedFrom;
      }
    }
    if (nodeIds.length === 0) return null;
    // 시작 시각을 모르면(도는 명령도 앞 앱 명령도 없이 이어진 노드만) 0 — 작업 폴더 훑기는 그때 돌지 않는다.
    const since = source ? (source.startedAt ?? source.timestamp) : 0;
    return { subId, nodeIds, commandId: source?.id ?? null, since };
  }

  /** 그 에이전트에 지금 이어진 앱 노드(`linkedAgentIds`) — 만든 순서, 상한 `APP_WORK.commandNodeMax`(명령 한 건과 같은 몫). */
  private linkedAppNodeIds(agentId: string): string[] {
    const out: string[] = [];
    for (const bubble of this.graph.items.appBubbles.values()) {
      if (!(bubble.linkedAgentIds ?? []).includes(agentId)) continue;
      out.push(bubble.id);
      if (out.length >= APP_WORK.commandNodeMax) break;
    }
    return out;
  }

  /**
   * §5.1 #2-1 (F) ① — 쓰기로 만진 파일 노드에 앱 꼬리표를 단다(확장자 무관). 노드 열쇠는 라우팅과 **같은 함수**
   * (`canonicalFileKey`)로 낸다 — 두 벌이면 꼬리표가 화면의 버블과 어긋난다. 그 파일의 폴더는 작업 폴더 훑기의 기준 자리다.
   */
  markAppWorkPath(
    filePathIn: string,
    payload: Pick<HookEventPayload, 'session_id' | 'cwd'>,
    work: AppWorkContext,
    opts: { write: boolean; script?: boolean },
  ): BubbleData | null {
    const sessionCwd = this.graph.sessionCwds.get(payload.session_id);
    let abs = filePathIn;
    if (!isAbsoluteNormalized(abs)) {
      const base = payload.cwd ?? sessionCwd;
      if (!base) return null;
      abs = resolveRelative(base, abs);
    }
    const node = this.graph.nodes.get(this.graph.fileHistory.canonicalFileKey(abs, sessionCwd));
    if (!node || node.bubbleType !== 'file') return null;
    const next = withAppWorkMark(node.appWork, work.nodeIds, {
      now: Date.now(),
      write: opts.write,
      ...(opts.script ? { script: true } : {}),
    });
    if (!sameAppWork(node.appWork, next)) node.appWork = next;
    // §5.4 #36 (L) — 스크립트 출력은 아직 쓰는 중일 수 있어 잠잠해진 뒤 감시(`scanWorkPreviews`)가 적는다.
    if (opts.write && !opts.script) for (const id of work.nodeIds) this.noteWorkPreview(id, abs, Date.now());
    const slash = abs.lastIndexOf('/');
    if (slash > 0) {
      this.noteAppWorkAnchor(payload.session_id, work, abs.slice(0, slash));
      this.noteWorkPreviewAnchor(work, abs.slice(0, slash));
    }
    return node;
  }

  /** §5.1 #2-1 (F) ③ — 훑을 자리를 기억한다. 명령이 바뀌면 앞 명령의 자리는 버린다(그 명령의 산출물은 이미 훑었다). */
  private noteAppWorkAnchor(sessionKey: string, work: AppWorkContext, absPath: string): void {
    const key = `${sessionKey}\u0000${work.subId}`;
    let entry = this.appWorkAnchors.get(key);
    if (!entry || entry.commandId !== work.commandId) {
      entry = { commandId: work.commandId, since: work.since, anchors: new Set() };
      this.appWorkAnchors.set(key, entry);
    }
    if (entry.anchors.size < APP_WORK.scanFolderMax * 4) entry.anchors.add(absPath);
  }

  /**
   * §5.1 #2-1 (F) ③ — 앱 작업 중의 Bash 가 끝났다. 명령 글에 적힌 경로 낱말도 기준 자리로 올리고, 잠깐 기다렸다가
   * (이어 도는 명령을 한 번에) **비동기로** 훑는다. 실패·중단은 아무 일도 없다(판단이 서지 않으면 묶지 않는다).
   */
  scheduleAppWorkScan(agent: BubbleData, payload: HookEventPayload, work: AppWorkContext): void {
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // §5.1 #1-1 (C) — 명령 글의 상대 경로는 그 명령이 시작될 때의 폴더 기준이다(세션의 첫 폴더 ❌).
    const cwd = this.graph.shellStartCwdFor(payload);
    let anchors: string[];
    try {
      anchors = extractBashScanAnchors(command, APP_WORK.scanCommandPathMax, {
        platform: HOST_PLATFORM,
        dialect: shellDialectOfTool(payload.tool_name),
        home: EXTERNAL_PLACE_CTX.home,
      });
    } catch {
      anchors = [];
    }
    for (const raw of anchors) {
      const norm = normalize(raw);
      const abs = isAbsoluteNormalized(norm) ? norm : cwd ? resolveRelative(cwd, norm) : null;
      if (!abs) continue;
      this.noteWorkPreviewAnchor(work, abs);
      if (work.since > 0) this.noteAppWorkAnchor(payload.session_id, work, abs);
    }
    if (work.since <= 0) return; // 언제부터 생긴 파일인지 모르면 훑지 않는다.
    const key = `${payload.session_id}\u0000${work.subId}`;
    const prev = this.appWorkScanTimers.get(key);
    if (prev) clearTimeout(prev);
    const sessionKey = payload.session_id;
    const timer = setTimeout(() => {
      this.appWorkScanTimers.delete(key);
      void this.runAppWorkScan(agent.id, sessionKey, work, cwd).catch((err) => {
        logger.debug('[app-work] scan failed', err);
      });
    }, APP_WORK.scanDelayMs);
    (timer as { unref?: () => void }).unref?.();
    this.appWorkScanTimers.set(key, timer);
  }

  /**
   * §5.1 #2-1 (F) ③ — 작업 폴더 훑기: 그 명령 뒤에 생기거나 바뀐 파일을 쓰기로 올리고 `script` 표식을 단다(프로젝트 안·상한 안).
   * 남이 만진 파일은 안 건드리고 프로젝트 루트는 기준 자리가 아니다(`cd <루트>` 하나로 저장소 전체를 훑지 않게).
   */
  private async runAppWorkScan(agentId: string, sessionKey: string, work: AppWorkContext, cwd: string | undefined): Promise<void> {
    const entry = this.appWorkAnchors.get(`${sessionKey}\u0000${work.subId}`);
    if (!entry || entry.anchors.size === 0) return;
    const skip = new Set(APP_WORK.scanSkipDirs);
    const folders: string[] = [];
    const seen = new Set<string>();
    for (const anchor of entry.anchors) {
      // 프로젝트 밖은 디스크에 묻지도 않는다(글자 비교가 먼저) — Windows 에서 `//renders/…`(Blender 상대 경로)·UNC 모양
      // 낱말은 stat 하나가 네트워크 이름 조회로 입출력 스레드를 수 초 붙든다(§5.1 #2-1 (G) — 앱을 느리게 하는 일은 하지 않는다).
      if (!this.graph.getProjectForCwd(anchor)) continue;
      let dir: string;
      try {
        const st = await fs.promises.stat(anchor);
        dir = st.isDirectory() ? anchor : path.dirname(anchor);
      } catch {
        continue;
      }
      const norm = normalize(dir);
      const project = this.graph.getProjectForCwd(norm);
      if (!project || samePath(normalize(project.path), norm)) continue;
      const k = pathKey(norm);
      if (seen.has(k)) continue;
      seen.add(k);
      folders.push(norm);
      if (folders.length >= APP_WORK.scanFolderMax) break;
    }
    if (folders.length === 0) return;

    const found: string[] = [];
    const walk = async (dir: string, depth: number): Promise<void> => {
      if (found.length >= APP_WORK.scanFileMax) return;
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (found.length >= APP_WORK.scanFileMax) return;
        const child = `${dir.replace(/\/+$/, '')}/${e.name}`;
        if (e.isDirectory()) {
          if (depth < APP_WORK.scanDepthMax && !skip.has(e.name) && !e.name.startsWith('.')) await walk(child, depth + 1);
          continue;
        }
        if (!e.isFile()) continue;
        try {
          const st = await fs.promises.stat(child);
          if (st.mtimeMs >= entry.since) found.push(child);
        } catch {
          /* 그 사이 사라졌다 */
        }
      }
    };
    for (const folder of folders) await walk(folder, 0);
    if (found.length === 0) return;

    const agentEntry = [...this.graph.agents.entries()].find(([, a]) => a.id === agentId);
    if (!agentEntry) return;
    const [agentSession, agent] = agentEntry;
    const payload: HookEventPayload = {
      session_id: agentSession,
      hook_event_name: 'PostToolUse',
      tool_name: BASH_WRITE_TOOL_NAME,
      tool_input: {},
      ...(cwd ? { cwd } : {}),
    } as HookEventPayload;
    let changed = false;
    for (const abs of found) {
      const key = this.graph.fileHistory.canonicalFileKey(abs, this.graph.sessionCwds.get(agentSession));
      const refs = this.graph.nodeAgentRefs.get(key);
      if (refs && refs.size > 0 && !refs.has(agentId)) continue; // 남의 파일은 건드리지 않는다
      const before = this.graph.nodes.get(key)?.appWork;
      const fresh = !this.graph.nodes.has(key);
      // 이미 이 작업의 꼬리표가 이 명령 뒤에 달렸으면(도구로 쓴 파일) 다시 올리지 않는다.
      if (!fresh && before && work.nodeIds.every((id) => (before[id]?.at ?? 0) >= entry.since)) continue;
      this.graph.routeToolFilePath(agent, payload, abs, BASH_WRITE_TOOL_NAME, { isDirectory: false, allowWorktreeMigration: false });
      const node = this.markAppWorkPath(abs, payload, work, { write: true, script: true });
      if (node) changed = true;
    }
    if (changed) {
      this.graph.bumpMutationVersion();
      this.graph.asyncChangeCallback?.();
      logger.debug(`[app-work] script outputs: ${found.length} file(s) under ${folders.length} folder(s)`);
    }
  }

  // ─── §5.4 #36 (L) 작업 중 미리보기 ───

  /** 결과도 문서도 없는 노드만 대상이다 — 있으면 화면이 미리보기를 쓰지 않는다. */
  private workPreviewTarget(id: string): { bubble: AppBubble; root: string } | null {
    const bubble = this.graph.items.appBubbles.get(id);
    if (!bubble || bubble.file || bubble.ref) return null;
    const root = this.graph.getProjectByName(bubble.projectName)?.path;
    return root ? { bubble, root } : null;
  }

  /** 프로젝트 안 미디어 파일이면 그 노드의 미리보기로 적는다. 바뀌었으면 true. */
  private noteWorkPreview(nodeId: string, abs: string, at: number): boolean {
    const kind = previewLaneOf(fileFaceKindOf(abs));
    const target = this.workPreviewTarget(nodeId);
    if (!kind || !target) return false;
    const rel = projectRelativePath(target.root, abs, HOST_PLATFORM);
    if (!rel) return false;
    const next = withWorkPreview(target.bubble.workPreviews, kind, rel, at);
    if (!next || next === target.bubble.workPreviews) return false;
    target.bubble.workPreviews = next;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 감시할 자리를 모은다. (F) ③ 의 기준 자리는 명령이 바뀌면 비워지지만, 턴 뒤의 렌더까지 따라가야 하므로 노드마다 따로 둔다. */
  private noteWorkPreviewAnchor(work: AppWorkContext, absPath: string): void {
    const now = Date.now();
    const key = pathKey(absPath);
    for (const id of work.nodeIds) {
      const target = this.workPreviewTarget(id);
      if (!target || !projectRelativePath(target.root, absPath, HOST_PLATFORM)) continue;
      const entry = this.workPreviewWatch.get(id) ?? { anchors: [], since: work.since > 0 ? work.since : now, touchedAt: now };
      entry.touchedAt = now;
      entry.anchors = [...entry.anchors.filter((a) => pathKey(a) !== key), absPath].slice(-APP_WORK.previewAnchorMax);
      this.workPreviewWatch.set(id, entry);
    }
  }

  clearWorkPreview(bubble: AppBubble): void {
    delete bubble.workPreviews;
    this.workPreviewWatch.delete(bubble.id);
  }

  /** 세션 스윕이 부른다 — 결과 없는 노드의 작업 폴더에서 종류마다 가장 새 미디어를 적는다. 버블·꼬리표는 건드리지 않는다. */
  async scanWorkPreviews(now: number = Date.now()): Promise<boolean> {
    if (this.workPreviewScanning || this.workPreviewWatch.size === 0) return false;
    this.workPreviewScanning = true;
    let changed = false;
    try {
      for (const [id, watch] of this.workPreviewWatch) {
        const target = this.workPreviewTarget(id);
        if (!target || now - watch.touchedAt > APP_WORK.previewWatchMs) {
          this.workPreviewWatch.delete(id);
          continue;
        }
        const newest = await this.findNewestWorkMedia(target.root, watch, now);
        for (const { abs, mtime } of newest.values()) {
          if (this.noteWorkPreview(id, abs, mtime)) changed = true;
        }
      }
    } catch (err) {
      logger.debug('[work-preview] scan failed', err);
    } finally {
      this.workPreviewScanning = false;
    }
    if (changed) this.graph.asyncChangeCallback?.();
    return changed;
  }

  /** 최근 기준 자리부터 훑어 종류마다 가장 새 파일을 찾는다. 작업 시작 전 파일과 아직 쓰는 중인 파일은 뺀다. 비동기 · 항목 수 상한. */
  private async findNewestWorkMedia(
    root: string,
    watch: { readonly anchors: readonly string[]; readonly since: number },
    now: number,
  ): Promise<Map<PreviewLane, { abs: string; mtime: number }>> {
    const best = new Map<PreviewLane, { abs: string; mtime: number }>();
    const skip = new Set(APP_WORK.scanSkipDirs);
    const seen = new Set<string>();
    let budget = APP_WORK.previewScanEntryMax;
    const walk = async (dir: string, depth: number): Promise<void> => {
      const dirKey = pathKey(dir);
      if (seen.has(dirKey)) return;
      seen.add(dirKey);
      let entries: fs.Dirent[];
      try {
        entries = await fs.promises.readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (budget <= 0) return;
        budget -= 1;
        const child = `${dir.replace(/\/+$/, '')}/${e.name}`;
        if (e.isDirectory()) {
          if (depth < APP_WORK.scanDepthMax && !skip.has(e.name) && !e.name.startsWith('.')) await walk(child, depth + 1);
          continue;
        }
        const kind = e.isFile() ? previewLaneOf(fileFaceKindOf(e.name)) : null;
        if (!kind) continue;
        try {
          const { mtimeMs } = await fs.promises.stat(child);
          if (mtimeMs < watch.since || now - mtimeMs < APP_WORK.previewSettleMs) continue;
          if (mtimeMs > (best.get(kind)?.mtime ?? 0)) best.set(kind, { abs: child, mtime: Math.round(mtimeMs) });
        } catch {
          /* 그 사이 사라졌다 */
        }
      }
    };
    for (const anchor of [...watch.anchors].reverse()) {
      if (budget <= 0) break;
      let dir: string;
      try {
        const st = await fs.promises.stat(anchor);
        dir = normalize(st.isDirectory() ? anchor : path.dirname(anchor));
      } catch {
        continue;
      }
      // 프로젝트 루트는 기준 자리가 아니다(`cd <루트>` 하나로 저장소 전체를 훑지 않게 — (F) ③ 과 같다).
      if (projectRelativePath(root, dir, HOST_PLATFORM)) await walk(dir, 0);
    }
    return best;
  }

  /**
   * §5.1 #2-1 (F) ② — 이미 떠 있던 캔버스의 꼬리표를 앱 명령 이력으로 채운다(체크포인트를 열 때, 판단이 설 때만). 전부 앱 명령이면 그 에이전트 혼자 쓴 파일에,
   * 섞였으면 sub 가 하나일 때만 `fileEdits` 시각의 명령 구간으로 단다(둘 이상이면 구간이 겹친다).
   */
  backfillAppWork(): number {
    if (this.graph.items.appBubbles.size === 0) return 0;
    const exists = (id: string): boolean => this.graph.items.appBubbles.has(id);
    let marked = 0;
    for (const [sessionKey, agent] of this.graph.agents) {
      if (!agent.customCreated) continue;
      const cmds = [
        ...(this.graph.completedCommandArchiveRef.get(sessionKey) ?? []),
        ...(this.graph.commandQueuesRef.get(sessionKey) ?? []),
      ].filter((c) => typeof c.subAgentId === 'string' && c.subAgentId !== '');
      if (cmds.length === 0) continue;
      const sets = cmds.map((c) => commandAppNodeIds(c).filter(exists));
      const union = [...new Set(sets.flat())];
      if (union.length === 0) continue;

      const owned: Array<[string, BubbleData]> = [];
      for (const [key, refs] of this.graph.nodeAgentRefs) {
        if (refs.size !== 1 || !refs.has(agent.id)) continue;
        const node = this.graph.nodes.get(key);
        if (!node || node.bubbleType !== 'file' || (node.writeCount ?? 0) < 1 || node.appWork) continue;
        owned.push([key, node]);
      }
      if (owned.length === 0) continue;

      if (sets.every((s) => s.length > 0)) {
        for (const [, node] of owned) {
          node.appWork = withAppWorkMark(undefined, union, {
            now: node.lastActivity ?? 0, write: false, retro: true, writes: node.writeCount ?? 1,
          });
          marked += 1;
        }
        continue;
      }
      const subs = new Set(cmds.map((c) => c.subAgentId));
      if (subs.size !== 1) continue;
      const windows = cmds
        .map((c, i) => ({ start: c.startedAt ?? c.timestamp, set: sets[i] ?? [] }))
        .sort((a, b) => a.start - b.start);
      for (const [key, node] of owned) {
        const edits = this.graph.fileHistory.fileEdits.get(key);
        if (!edits || edits.length === 0) continue;
        const last = edits.reduce((m, e) => Math.max(m, e.timestamp), 0);
        let win: { start: number; set: string[] } | null = null;
        for (const w of windows) {
          if (w.start <= last) win = w;
          else break;
        }
        if (!win || win.set.length === 0) continue;
        node.appWork = withAppWorkMark(undefined, win.set, {
          now: last, write: false, retro: true, writes: node.writeCount ?? 1,
        });
        marked += 1;
      }
    }
    if (marked > 0) {
      this.graph.bumpMutationVersion();
      logger.info(`[app-work] 이미 떠 있던 캔버스 — 앱 작업 꼬리표 ${marked}건을 명령 이력으로 되짚음`);
    }
    return marked;
  }
}
