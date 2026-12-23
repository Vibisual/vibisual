/** 셸 명령 기록과 명령이 부른 앱 버블. */
import { HOST_PLATFORM } from '../pathKey.js';
import type { CommandAppTarget, BubbleData, BashEntry, HookEventPayload } from '@vibisual/shared';
import { COMMAND_ACTIVITY_LIMITS, commandAppGroupKey, detectCommandApps, mergeCommandAppTarget } from '@vibisual/shared';
import { boundedBashEntry, trimCommandActivity } from '../commandActivityRetention.js';
import { extractPort, extractPortFromInlineEval, extractPortFromScriptFile, isProbeCommand } from '../processChecker.js';
import { subAgentManager } from '../subAgentManager.js';
import { logger } from '../../logger.js';
import { bashProcedureOutcome, shellResultDetails } from '../bashProcedureOutcome.js';
import { EXTERNAL_PLACE_CTX, hashString, isPostToolPhase, extractBashOutput } from '../toolPayload.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type CommandHistoryHost = Pick<
  ProjectGraph,
  | 'nodes' | 'nodeProjectNames' | 'removeBubble' | 'nodeScope' | 'topLevelPaths' | 'addAgentRef' | 'mainEdges'
  | 'resolveOwnerTabProjectName' | 'sessionCwds' | 'shellStartCwdFor' | 'servers'
>;

export class CommandHistory {
  constructor(private readonly graph: CommandHistoryHost) {}

  /** 에이전트(session)별 Bash 히스토리 (session_id → 최신순 엔트리) */
  bashHistory = new Map<string, BashEntry[]>();
  /** [session_id, tool_use_id] → BashEntry (도구 id가 다른 세션에서 재사용되어도 결과를 섞지 않는다). */
  bashEntryIndex = new Map<string, BashEntry>();
  /** Small derived index. Rebuilt once after restore, never scan the graph on each command. */
  commandAppKeys: Set<string> | null = null;

  /** 에이전트별 bash history → bash bubble ID 기준 Record */
  /** §9 — bash 히스토리 사본 메모(파일 편집과 같다: 앞에 추가 + 뒤 자르기만). */
  bashHistoryViewCache = new WeakMap<
    BashEntry[],
    { len: number; head: BashEntry | undefined; out: BashEntry[] }
  >();

  bashEntryKey(sessionId: string, toolUseId: string, subAgentId?: string): string {
    return JSON.stringify([sessionId, subAgentId, toolUseId]);
  }

  dropBashHistory(sessionId: string): void {
    for (const entry of this.bashHistory.get(sessionId) ?? []) {
      this.bashEntryIndex.delete(this.bashEntryKey(sessionId, entry.id, entry.subAgentId));
    }
    this.bashHistory.delete(sessionId);
    this.reconcileCommandAppActivity();
  }

  boundCommandActivity(): void {
    const removed = trimCommandActivity(this.bashHistory);
    for (const { sessionId, entry } of removed) {
      const key = this.bashEntryKey(sessionId, entry.id, entry.subAgentId);
      if (this.bashEntryIndex.get(key) === entry) this.bashEntryIndex.delete(key);
      const list = this.bashHistory.get(sessionId);
      if (list) this.bashHistoryViewCache.delete(list);
    }
    if (removed.length) this.reconcileCommandAppActivity();
  }

  private reconcileCommandAppActivity(): void {
    if (!this.commandAppKeys?.size) return;
    const runningIds = new Set<string>();
    for (const list of this.bashHistory.values()) for (const entry of list) {
      if (entry.status === 'running') for (const id of entry.appNodeIds ?? []) runningIds.add(id);
    }
    for (const key of this.commandAppKeys) {
      const node = this.graph.nodes.get(key);
      if (node?.status === 'active' && !runningIds.has(node.id)) node.status = 'idle';
    }
  }

  /** Load-time migration also applies the new cap; live inserts only inspect this small index. */
  boundCommandAppNodes(): void {
    this.commandAppKeys = new Set<string>();
    const groups = new Map<string, Array<{ key: string; node: BubbleData }>>();
    for (const [key, node] of this.graph.nodes) {
      if (!node.commandApp) continue;
      this.commandAppKeys.add(key);
      const project = this.graph.nodeProjectNames.get(key) ?? '';
      const group = groups.get(project) ?? [];
      group.push({ key, node });
      groups.set(project, group);
    }
    for (const group of groups.values()) {
      let excess = group.length - COMMAND_ACTIVITY_LIMITS.appsPerProject;
      if (excess <= 0) continue;
      const candidates = group.filter(({ node }) => !node.preservePinned && !node.pinned && node.status !== 'active')
        .sort((a, b) => (a.node.lastActivity ?? 0) - (b.node.lastActivity ?? 0));
      for (const { key, node } of candidates) {
        if (excess-- <= 0) break;
        this.graph.removeBubble(node.id);
        this.commandAppKeys.delete(key);
      }
    }
  }

  /** 명령 앱 버블의 노드 키 — 탭 프로젝트와 앱 id 로 짓는다(같은 앱이라도 탭마다 따로다). */
  private commandAppKey(projectName: string, targetId: string): string {
    return `__special__commandapp__${hashString(JSON.stringify([projectName, targetId]))}`;
  }

  /**
   * 명령 앱 버블 하나를 그 에이전트에 잇는다 — 자리가 꽉 찼으면 가장 식은 것을 비키고, 자리가 없으면(전부 고정·작업 중) null.
   * 훅 경로(`routeCommandApps`)와 §5.4 #36 (H) ①-2 다시 보기가 **같은 함수**를 탄다.
   * §5.1 — 같은 탭에 이름이 같은 앱 버블이 있으면 그 버블을 쓴다(옛 기록의 키·다른 실행 경로로 와도 둘째 버블을 세우지 않는다).
   */
  upsertCommandAppNode(
    agent: BubbleData,
    requestedKey: string,
    target: CommandAppTarget,
    projectName: string,
    toolName: string,
    isRunning: (node: BubbleData) => boolean,
  ): BubbleData | null {
    if (this.commandAppKeys === null) {
      this.commandAppKeys = new Set([...this.graph.nodes].filter(([, node]) => node.commandApp).map(([k]) => k));
    }
    let key = requestedKey;
    let node = this.graph.nodes.get(key);
    const siblings: Array<{ key: string; node: BubbleData }> = [];
    if (!node) {
      for (const existingKey of this.commandAppKeys) {
        const existing = this.graph.nodes.get(existingKey);
        if (!existing) { this.commandAppKeys.delete(existingKey); continue; }
        if (this.graph.nodeProjectNames.get(existingKey) === projectName) siblings.push({ key: existingKey, node: existing });
      }
      const group = commandAppGroupKey(target);
      const same = siblings.find(({ node: item }) => item.commandApp && commandAppGroupKey(item.commandApp) === group);
      if (same) ({ key, node } = same);
    }
    if (!node) {
      if (siblings.length >= COMMAND_ACTIVITY_LIMITS.appsPerProject) {
        const oldest = siblings.filter(({ node: item }) => !item.preservePinned && !item.pinned && item.status !== 'active')
          .sort((a, b) => (a.node.lastActivity ?? 0) - (b.node.lastActivity ?? 0))[0];
        // Every visible seat may be pinned or working. The command still lives in Bash history.
        if (!oldest) return null;
        this.graph.removeBubble(oldest.node.id);
        this.graph.nodeProjectNames.delete(oldest.key);
        this.commandAppKeys.delete(oldest.key);
      }
      node = {
        id: `command-app-${hashString(`${this.graph.nodeScope()}::${key}`)}`,
        path: key, label: target.name, bubbleType: 'bash', status: 'idle', activity: 0,
        commandApp: target,
      };
      this.graph.nodes.set(key, node);
      this.commandAppKeys.add(key);
      this.graph.nodeProjectNames.set(key, projectName);
      this.graph.topLevelPaths.add(key);
    }
    node.commandApp = mergeCommandAppTarget(node.commandApp, target);
    node.label = target.name;
    node.lastTool = toolName;
    node.lastActivity = Date.now();
    node.activity += 1;
    node.status = isRunning(node) ? 'active' : 'idle';
    this.graph.addAgentRef(key, agent.id);
    this.graph.mainEdges.upsert(agent.id, agent, node, toolName, agent.id);
    return node;
  }

  /** Command targets reuse normal graph persistence and edges; no extra activity store. */
  routeCommandApps(agent: BubbleData, payload: HookEventPayload, entry: BashEntry): void {
    if (!entry.apps?.length) return;
    // Tools may execute in an external engine/install directory. Keep those calls
    // attached to their owning session's project while preserving the actual cwd.
    const projectName = this.graph.resolveOwnerTabProjectName(payload.cwd)
      ?? this.graph.resolveOwnerTabProjectName(this.graph.sessionCwds.get(payload.session_id));
    if (!projectName) return;
    // 한 명령이 같은 앱을 두 번 불러도(`Build.bat … && UnrealEditor.exe …`) 버블 하나에 한 번만 센다.
    const targets = new Map<string, CommandAppTarget>();
    for (const target of entry.apps) {
      const group = commandAppGroupKey(target);
      targets.set(group, mergeCommandAppTarget(targets.get(group), target));
    }
    const ids: string[] = [];
    for (const target of targets.values()) {
      const node = this.upsertCommandAppNode(
        agent,
        this.commandAppKey(projectName, target.id),
        target,
        projectName,
        payload.tool_name ?? 'Bash',
        // A second command may still be running against the same app.
        (app) => entry.status === 'running' || [...this.bashHistory.values()].some((list) => list.some((other) =>
          other !== entry && other.status === 'running' && other.appNodeIds?.includes(app.id))),
      );
      if (node && !ids.includes(node.id)) ids.push(node.id);
    }
    entry.appNodeIds = ids;
    const list = this.bashHistory.get(payload.session_id);
    if (list) this.bashHistoryViewCache.delete(list);
    this.boundCommandActivity();
  }

  /** Bash 명령을 히스토리에 기록 / output 매칭 */
  getSessionShellHistory(sessionId: string): readonly BashEntry[] {
    return this.bashHistory.get(sessionId) ?? [];
  }

  recordBashEntry(payload: HookEventPayload, subAgentId?: string): BashEntry | undefined {
    // §3.6 — `PostToolUseFailure` 도 사후로 센다 — 아니면 같은 tool_use_id 로 사전 엔트리가 또 생겨 중복된다.
    const isPost = isPostToolPhase(payload);
    const toolUseId = payload.tool_use_id;
    const sid = payload.session_id;
    const key = toolUseId ? this.bashEntryKey(sid, toolUseId, subAgentId) : undefined;
    const existing = key ? this.bashEntryIndex.get(key) : undefined;
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // §5.1 #1-1 (C) — 이력의 cwd·앱 감지의 기준은 그 명령이 시작될 때의 폴더다(사후 이벤트의 cwd 는 그 명령의 cd 뒤다).
    const cwd = this.graph.shellStartCwdFor(payload);

    if (isPost) {
      const output = extractBashOutput(payload.tool_response);
      let updated: BashEntry | undefined;
      // PostToolUse → 기존 엔트리에 output 매칭
      if (existing) {
        const matches = !command || command.slice(0, COMMAND_ACTIVITY_LIMITS.commandChars) === existing.command;
        const status = matches ? bashProcedureOutcome(payload) : 'running';
        const { exitCode: _exit, interrupted: _interrupted, declined: _declined, ...prior } = existing;
        updated = boundedBashEntry({ ...prior, output, status, ...(matches ? shellResultDetails(payload) : {}),
          ...(status !== 'running' ? { endedAt: existing.endedAt ?? Date.now() } : {}),
        });
        if (updated.output === existing.output && updated.status === existing.status && updated.endedAt === existing.endedAt &&
            updated.exitCode === existing.exitCode && updated.interrupted === existing.interrupted && updated.declined === existing.declined) {
          updated = undefined;
        } else {
          const list = this.bashHistory.get(sid);
          const index = list?.indexOf(existing) ?? -1;
          if (list && index >= 0) { list[index] = updated; this.bashHistoryViewCache.delete(list); }
          if (key) this.bashEntryIndex.set(key, updated);
        }
      } else if (command) {
        // Some adapters report only completion. Keep it without inventing a start time.
        const status = bashProcedureOutcome(payload);
        updated = boundedBashEntry({ id: toolUseId ?? `bash-${Date.now()}-${hashString(command)}`,
          command, output, timestamp: Date.now(), cwd, status, ...(subAgentId ? { subAgentId } : {}), ...shellResultDetails(payload),
          ...(status !== 'running' ? { endedAt: Date.now() } : {}),
          apps: detectCommandApps(command, { cwd, platform: HOST_PLATFORM, home: EXTERNAL_PLACE_CTX.home }),
        });
        let list = this.bashHistory.get(sid);
        if (!list) { list = []; this.bashHistory.set(sid, list); }
        list.unshift(updated);
        if (key) this.bashEntryIndex.set(key, updated);
      }
      // run_in_background 응답에서 shell_id + output 경로 파싱 → 파일 감시 시작
      if (payload.tool_input?.['run_in_background'] === true) {
        this.graph.servers.attachBackgroundShell(payload);
      }
      // §7.11 — 끝난 Bash 의 명령어·출력에 찍힌 루프백 주소도 훑는다(background 밖의 서버 회수).
      this.graph.servers.sniffLoopbackServers(payload, output);
      this.boundCommandActivity();
      return updated;
    }

    // PreToolUse → 새 엔트리 생성
    if (!command || existing) return;

    const turnId = subAgentId ? subAgentManager.getCurrentTurnId(subAgentId) : undefined;
    const entry: BashEntry = boundedBashEntry({
      id: toolUseId ?? `bash-${Date.now()}-${hashString(command)}`,
      command,
      timestamp: Date.now(),
      startedAt: Date.now(),
      cwd,
      status: 'running',
      ...(subAgentId ? { subAgentId } : {}),
      ...(turnId ? { turnId } : {}),
      apps: detectCommandApps(command, { cwd, platform: HOST_PLATFORM, home: EXTERNAL_PLACE_CTX.home }),
    });

    let list = this.bashHistory.get(sid);
    if (!list) { list = []; this.bashHistory.set(sid, list); }
    list.unshift(entry);
    if (key) {
      this.bashEntryIndex.set(key, entry);
    }
    this.boundCommandActivity();

    // §7.11 — ServerEntry 는 port 가 확정됐을 때만 등록(1:1). 포트 추출 3단계(extractPort → InlineEval → ScriptFile)는 PreToolUse Bash 특수도구 블록과 같아야 1:1 이 안 깨진다.
    // probe 명령은 단축 경로를 건너뛴다.
    if (payload.tool_input?.['run_in_background'] === true && !isProbeCommand(command)) {
      const sessionCwd = cwd;
      const port = extractPort(command)
        ?? extractPortFromInlineEval(command)
        ?? extractPortFromScriptFile(command, sessionCwd);
      if (port !== undefined) {
        this.graph.servers.registerServerPort(sid, command, port, undefined, undefined, entry.id);
      } else {
        logger.info(`Server registration deferred (no inline port; watcher will probe): "${command.slice(0, 80)}"`);
      }
    }
    return entry;
  }
}
