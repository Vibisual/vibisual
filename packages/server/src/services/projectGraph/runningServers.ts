/** 에이전트가 띄운 서버의 목록과 주인 찾기 · 백그라운드 셸(§7.11). */
import fs from 'node:fs';
import { samePath } from '../pathKey.js';
import type { ServerEntry, HookEventPayload } from '@vibisual/shared';
import { capMapSize, SESSION_KEYED_MAP_MAX } from '@vibisual/shared';
import { extractLoopbackUrls, parseLoopbackUrl, LOOPBACK_SNIFF_URLS_PER_BASH, LOOPBACK_SNIFF_PROBE_TTL_MS } from '@vibisual/shared';
import {
  extractPort,
  extractPortFromInlineEval,
  extractPortFromScriptFile,
  isPortAlive,
  resolvePreviewUrl,
  isProbeCommand,
  isVibisualLauncherCommand,
  isVibisualOwnPort,
  urlHostname,
} from '../processChecker.js';
import { takeoverPortCommand } from '../portTakeover.js';
import { readPortOwnership, singleProcessOwnership, type PortOwnership, type PortOwnershipLookup, type ProcessStartInfo } from '../serverOrigin.js';
import { parseBackgroundShellResponse, stripAnsi } from '../backgroundShellWatcher.js';
import { logger } from '../../logger.js';
import { hashString, extractBashOutput } from '../toolPayload.js';
import { readDevServerMarker } from '../iframeServerHints.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type RunningServersHost = Pick<
  ProjectGraph,
  | 'sessionCwds' | 'agents' | 'iframes' | 'root' | 'projects' | 'onSnapshotChange' | 'bumpMutationVersion'
  | 'rehydrateBackgroundShells' | 'shellWatcher'
>;

export class RunningServers {
  constructor(private readonly graph: RunningServersHost) {}

  /** 에이전트(session)별 서버 목록 (session_id → 서버) */
  runningServers = new Map<string, ServerEntry[]>();
  /** §7.11 — `sniffLoopbackServers` probe 문(`"{세션}|{포트}"` → 마지막 시각). Bash 를 수백 번 돌려 문이 없으면 매번 TCP+HTTP 를 날린다. 영속 ❌(재기동하면 다시 확인한다). */
  private loopbackSniffProbedAt = new Map<string, number>();

  /** 전체 서버 목록 (flat, refresh/stop/restart용) */
  getRunningServers(): ServerEntry[] {
    const all: ServerEntry[] = [];
    for (const entries of this.runningServers.values()) {
      all.push(...entries);
    }
    return all;
  }

  /** §7.11 — /api/restart-server 가 원래 명령의 cwd 로 다시 띄울 때 쓴다. */
  findServerOwnerSession(serverId: string): { sessionId: string; cwd: string | undefined } | null {
    for (const [sessionId, entries] of this.runningServers) {
      if (entries.some((e) => e.id === serverId)) {
        return { sessionId, cwd: this.graph.sessionCwds.get(sessionId) };
      }
    }
    return null;
  }

  /**
   * §7.11 — /api/restart-server 가 다시 띄운 직후 부른다. 우리가 띄운 detached 자식은 JSONL 에 active 셸로 안 남아
   * owning-shell 검사가 영영 false 다 — shellId 를 비워 port-only 판정으로 넘긴다.
   * @returns 바뀐 위성이 있으면 true
   */
  noteIframeRespawnedByServerId(serverId: string): boolean {
    let port: number | undefined;
    let shellId: string | undefined;
    for (const entries of this.runningServers.values()) {
      const hit = entries.find((s) => s.id === serverId);
      if (hit) { port = hit.port; shellId = hit.shellId; break; }
    }
    if (port == null && !shellId) return false;

    let changed = false;
    for (const agent of this.graph.agents.values()) {
      if (!agent.persistSatellites) continue;
      for (const sat of agent.persistSatellites) {
        if (sat.bubbleType !== 'iframe') continue;
        const match = (shellId && sat.shellId === shellId)
          || (port != null && sat.url?.includes(`:${port}`));
        if (!match) continue;
        // shellId 분리 — owning-shell 검사 우회
        if (sat.shellId !== undefined) {
          sat.shellId = undefined;
          changed = true;
        }
        // grace 시계 클리어 — 부활 직후 즉시 grace 제거되지 않게
        if (sat.iframeDeadAt !== undefined) {
          sat.iframeDeadAt = undefined;
          changed = true;
        }
        // §3.5 — shellId 를 비우면 owning shell 이라는 증거도 함께 사라진다. 우리가 방금 띄웠다는
        //   기록을 대신 세운다(상대경로 명령 `node serve.js` 는 명령줄만으로 `unknown` 이라, 이게 없으면
        //   다른 탭이 열려 있을 때 격리 sweep 이 우리 서버를 걷는다). 묶어 둔 pid 는 죽였으니 푼다.
        this.graph.iframes.noteIframeLaunchClaim(sat.path);
        this.graph.iframes.iframeBoundPids.delete(sat.path);
      }
    }
    return changed;
  }

  /**
   * §7.11 — /api/stop-server 가 killByPort 직후 부른다(5초 스윕을 기다리지 않고 바로 idle 로).
   * @returns 바뀐 위성이 있으면 true
   */
  markIframeStoppedByServerId(serverId: string): boolean {
    // ServerEntry 에서 shellId 또는 port 를 먼저 확인
    let shellId: string | undefined;
    let port: number | undefined;
    for (const entries of this.runningServers.values()) {
      const hit = entries.find((s) => s.id === serverId);
      if (hit) { shellId = hit.shellId; port = hit.port; break; }
    }
    if (!shellId && port == null) return false;

    let changed = false;
    for (const agent of this.graph.agents.values()) {
      if (!agent.persistSatellites) continue;
      for (const sat of agent.persistSatellites) {
        if (sat.bubbleType !== 'iframe') continue;
        const match = (shellId && sat.shellId === shellId)
          || (port != null && sat.url?.includes(`:${port}`));
        if (match && sat.iframeAlive !== false) {
          sat.iframeAlive = false;
          changed = true;
        }
      }
    }
    return changed;
  }


  /**
   * 같은 서버의 ServerEntry 중복을 합친다(등록 경로마다 백필 시점이 어긋나 둘이 생긴다).
   * 매칭: shellId → outputFile → command(포트 충돌 없을 때). 더 풍부한 값을 남긴다.
   */
  dedupRunningServers(): boolean {
    let changed = false;
    for (const [sid, entries] of this.runningServers) {
      if (entries.length <= 1) continue;
      const out: ServerEntry[] = [];

      const tryMerge = (target: ServerEntry, src: ServerEntry): void => {
        if (!target.shellId && src.shellId) target.shellId = src.shellId;
        if (!target.outputFile && src.outputFile) target.outputFile = src.outputFile;
        if (target.port == null && src.port != null) target.port = src.port;
        if (src.alive) target.alive = true;
        if (src.startedAt < target.startedAt) target.startedAt = src.startedAt;
      };

      // §7.11 — 같은 포트끼리만 합친다(entry 는 포트 단위). 포트 미상(null)은 흡수한다.
      const portCompat = (a: ServerEntry, b: ServerEntry): boolean =>
        a.port == null || b.port == null || a.port === b.port;

      for (const e of entries) {
        // 1) shellId 동일 + 포트 호환
        let matched = e.shellId
          ? out.find((x) => x.shellId === e.shellId && portCompat(x, e))
          : undefined;
        // 2) outputFile 동일 + 포트 호환
        if (!matched && e.outputFile) {
          matched = out.find((x) => x.outputFile === e.outputFile && portCompat(x, e));
        }
        // 3) command 동일 + 포트 호환
        if (!matched) {
          matched = out.find((x) => x.command === e.command && portCompat(x, e));
        }

        if (matched) { tryMerge(matched, e); changed = true; }
        else out.push(e);
      }

      if (out.length !== entries.length) {
        logger.info(`dedupRunningServers: session=${sid.slice(0, 8)} ${entries.length} → ${out.length}`);
        this.runningServers.set(sid, out);
      }
    }
    return changed;
  }

  /**
   * §7.11 — 지금 열려 있는 프로젝트 루트 목록 공급자. manager 가 **지연 평가**로 물려준다
   * (인스턴스가 서는 시점엔 아직 자기 자신도 목록에 없어, 값으로 받으면 늘 비어 있다).
   */
  private knownProjectRootsProvider?: () => readonly string[];

  /** manager 전용 — 열린 프로젝트 루트 목록 공급자 등록. */
  setKnownProjectRootsProvider(fn: () => readonly string[]): void {
    this.knownProjectRootsProvider = fn;
  }

  /** 이 그래프가 그리는 프로젝트 경로들(루트 + 등록된 프로젝트). */
  ownProjectRoots(): string[] {
    const out: string[] = [];
    if (this.graph.root) out.push(this.graph.root);
    for (const p of this.graph.projects.keys()) {
      if (!out.some((o) => samePath(o, p))) out.push(p);
    }
    return out;
  }

  /** 지금 열려 있는 **다른** 프로젝트 경로들 — 전체 목록에서 우리 것을 뺀 나머지. */
  foreignProjectRoots(): string[] {
    const known = this.knownProjectRootsProvider?.() ?? [];
    if (known.length === 0) return [];
    const own = this.ownProjectRoots();
    return known.filter((r) => !own.some((o) => samePath(o, r)));
  }

  /** 포트 소유 조회 주입점(기본은 실제 OS `readPortOwnership`). `platform` 인자와 같은 이유 — 세 OS 판정을 단위 테스트로 지나가야 한다. */
  private portOwnershipLookup?: PortOwnershipLookup;

  /** 위 주입점 설정(테스트 전용 — 프로덕션 경로는 기본 조회를 쓴다). */
  setPortOwnershipLookup(fn: PortOwnershipLookup): void {
    this.portOwnershipLookup = fn;
  }

  /** 주소 미상 옛 주입점 — 주소를 가르지 않는 시험용 다리(`singleProcessOwnership`). */
  setPortOriginLookup(fn: (p: number) => Promise<ProcessStartInfo | null>): void {
    this.portOwnershipLookup = async (p) => singleProcessOwnership(await fn(p));
  }

  /** 포트의 소유 사실. 조회가 던지면 판정 불가(`null`) — 막지도 걷지도 않는다. */
  async portOwnershipOf(port: number): Promise<PortOwnership | null> {
    try {
      return await (this.portOwnershipLookup ?? readPortOwnership)(port);
    } catch {
      return null;
    }
  }

  /**
   * §7.11 감지 폴백 — 끝난 Bash 의 명령어·출력에 찍힌 루프백 주소로 프리뷰를 만든다(이미 떠 있던 서버엔 붙을 셸이 없지만 확인차 친 `curl` 주소가 곧 응답한 서버다).
   * `isProbeCommand` 제외를 적용하지 않는다(셸 등록 가드일 뿐). 위성만 만들고 entry 는 신고 전용(`ensureReportedServerEntry`).
   * 오탐 문: ① 우리 포트 제외 ② 실응답(`isPortAlive` + `resolvePreviewUrl`) ③ (세션,포트) TTL ④ 프로젝트 격리(`observed` 판정 — 없으면 grep 출력의 주소로 남의 프리뷰가 선다). 지운 프리뷰는 되살리지 않는다.
   */
  sniffLoopbackServers(payload: HookEventPayload, output: string): void {
    const sessionId = payload.session_id;
    if (!this.graph.agents.has(sessionId)) return;
    const command = typeof payload.tool_input?.['command'] === 'string' ? payload.tool_input['command'] : '';
    // 우리 자신을 띄우는 명령(runapp 등)이 연 포트는 사용자의 서버가 아니다.
    if (isVibisualLauncherCommand(command)) return;

    // 출력이 먼저다 — 명령어에 적힌 주소보다 "실제로 응답을 받아 찍힌 주소"가 더 믿을 만하다.
    const candidates = [
      ...extractLoopbackUrls(stripAnsi(output), LOOPBACK_SNIFF_URLS_PER_BASH),
      ...extractLoopbackUrls(command, LOOPBACK_SNIFF_URLS_PER_BASH),
    ];
    if (candidates.length === 0) return;

    const now = Date.now();
    let picked = 0;
    const seenPorts = new Set<number>();
    for (const rawUrl of candidates) {
      if (picked >= LOOPBACK_SNIFF_URLS_PER_BASH) break;
      const parsed = parseLoopbackUrl(rawUrl);
      if (!parsed) continue;
      const { port } = parsed;
      if (seenPorts.has(port)) continue;
      seenPorts.add(port);
      if (isVibisualOwnPort(port)) continue;

      // (세션,포트) TTL 문 — 에이전트는 Bash 를 수백 번 돌린다. 이 문이 없으면 같은 주소에
      // 매번 TCP+HTTP probe 를 날려 세션이 길수록 조용히 느려진다.
      const gateKey = `${sessionId}|${String(port)}`;
      const last = this.loopbackSniffProbedAt.get(gateKey);
      if (last !== undefined && now - last < LOOPBACK_SNIFF_PROBE_TTL_MS) continue;
      this.loopbackSniffProbedAt.set(gateKey, now);
      capMapSize(this.loopbackSniffProbedAt, SESSION_KEYED_MAP_MAX);
      picked += 1;

      void isPortAlive(port).then(async (alive) => {
        if (!alive || !this.graph.agents.has(sessionId)) return;
        // 주운 주소를 그대로 열지 않는다 — 에이전트가 확인차 친 API 경로면 그 서버의 정문으로
        // 접는다(`resolvePreviewUrl`). `/game.html` 처럼 응답이 문서면 경로는 그대로 살아남는다.
        const servingUrl = await resolvePreviewUrl(rawUrl);
        if (!servingUrl || !this.graph.agents.has(sessionId)) return;
        // fromNewBash=false — 새로 띄운 게 아니라 관찰이다(지운 프리뷰가 curl 에 되살아나지 않게). ④ 격리는 위성 입구의 `observed` 판정이 한다.
        this.graph.iframes.createIframeSatellite(sessionId, command, port, undefined, output || undefined, false, servingUrl, {
          evidence: 'observed',
          onPlaced: (url) => {
            this.ensureReportedServerEntry(sessionId, url, port);
            this.graph.onSnapshotChange?.();
          },
        });
      }).catch(() => { /* probe 실패 — 표시 전용이라 조용히 무시 */ });
    }
  }

  /** §7.11 — shellWatcher 가 잡은 포트의 ServerEntry 생성·백필(1:1, port 필수). */
  ensureServerEntryForShell(
    sessionId: string,
    toolUseId: string | undefined,
    command: string,
    shellId: string,
    outputFile: string | undefined,
    port: number,
  ): void {
    this.registerServerPort(sessionId, command, port, shellId, outputFile, toolUseId);
  }

  /**
   * §7.11 — (sessionId, shellId?, port) 단위 등록·백필, port 필수. 한 셸이 여러 포트를 열면 포트마다 entry — iframe 위성과 1:1.
   * @returns 새 entry 면 true, 기존 entry 백필이면 false.
   */
  registerServerPort(
    sessionId: string,
    command: string,
    port: number,
    shellId: string | undefined,
    outputFile: string | undefined,
    toolUseId: string | undefined,
  ): boolean {
    let servers = this.runningServers.get(sessionId);
    if (!servers) { servers = []; this.runningServers.set(sessionId, servers); }

    // §7.11 — 같은 포트의 신고 전용 entry 를 승격한다(신고 → watcher 순서에서 둘로 갈라지지 않게).
    const promoted = this.promoteReportedServerEntry(command, port, shellId, outputFile);
    if (promoted) return false;

    const baseId = toolUseId ?? (shellId ? `bg-${shellId}` : `cmd-${hashString(command)}`);
    const idFor = (p: number): string => `${baseId}__p${p}`;

    // 같은 셸/명령에 속하는 entry 판정 — 중복 판정 공통 술어
    const sameShell = (s: ServerEntry): boolean =>
      (shellId !== undefined && s.shellId === shellId)
      || (toolUseId !== undefined && (s.id === baseId || s.id.startsWith(`${baseId}__p`)))
      || (s.shellId === undefined && s.command === command);

    // 같은 port 의 기존 entry → 메타 백필 (신규 아님)
    const samePort = servers.find((s) => s.port === port && sameShell(s));
    if (samePort) {
      if (shellId && !samePort.shellId) samePort.shellId = shellId;
      if (outputFile && !samePort.outputFile) samePort.outputFile = outputFile;
      samePort.alive = true;
      return false;
    }

    // 새 포트 entry
    servers.push({
      id: idFor(port), command, port,
      startedAt: Date.now(), alive: true, shellId, outputFile,
    });
    logger.info(`Server registered (port ${port}): "${command.slice(0, 80)}"`);
    return true;
  }

  /** §7.11 — 신고 위성의 짝 entry 를 보장한다(포트당 1행 — 있으면 그대로). 기동 명령을 몰라 `reportedOnly`, `command` 엔 표시용 URL. */
  ensureReportedServerEntry(sessionId: string, url: string, port: number): void {
    for (const entries of this.runningServers.values()) {
      if (entries.some((e) => e.port === port)) return;
    }
    let servers = this.runningServers.get(sessionId);
    if (!servers) { servers = []; this.runningServers.set(sessionId, servers); }
    const id = `report-${hashString(`${sessionId}#${port}`)}__p${port}`;
    servers.push({
      id,
      command: url,
      port,
      startedAt: Date.now(),
      alive: true,
      reportedOnly: true,
    });
    this.graph.bumpMutationVersion();
    logger.info(`Server registered from agent report (port ${port}): ${url.slice(0, 80)}`);
    // §7.11 포트 인계 — 살아 있을 때 기동 명령을 못 읽으면 Stop 뒤엔 어디에도 없어 Start 가 영영 안 열린다. 실패는 조용히, 결과는 화면에 반영한다(버튼·툴팁).
    void this.takeoverServerEntry(id).then(() => this.graph.onSnapshotChange?.()).catch(() => { /* 표시 전용 */ });
  }

  /**
   * §7.11 포트 인계 — `reportedOnly` entry 의 기동 명령을 OS 프로세스 테이블에서 읽어 승격한다. 살아 있을 때만 읽혀 신고 직후·Stop 직전·Restart 때 부른다.
   * 못 읽으면 `takeoverFailed` 만 세우고 아무것도 죽이지 않는다.
   * @returns 승격했으면 true.
   */
  async takeoverServerEntry(serverId: string): Promise<boolean> {
    let target: ServerEntry | undefined;
    for (const entries of this.runningServers.values()) {
      target = entries.find((e) => e.id === serverId);
      if (target) break;
    }
    if (!target || target.reportedOnly !== true || target.port === undefined) return false;

    // §7.11 / §3.5 — 위성이 여는 주소로 **닿는 리스너**에서 읽는다. 한 포트에 주인이 둘이면
    //   (옆 프로젝트 vite 가 `[::1]`, 우리 서버가 `::`) 먼저 읽힌 pid 가 남의 서버일 수 있다.
    const host = this.graph.iframes.previewHostForPort(target.port) ?? urlHostname(target.command) ?? undefined;
    const taken = await takeoverPortCommand(target.port, process.platform, host);
    // await 사이에 Stop/제거로 entry 가 사라졌을 수 있어 다시 찾는다.
    let live: ServerEntry | undefined;
    for (const entries of this.runningServers.values()) {
      live = entries.find((e) => e.id === serverId);
      if (live) break;
    }
    if (!live) return false;
    if (!taken) {
      if (live.takeoverFailed !== true) { live.takeoverFailed = true; this.graph.bumpMutationVersion(); }
      return false;
    }
    live.command = taken.command;
    if (taken.cwd) live.cwd = taken.cwd;
    live.pid = taken.pid;
    live.reportedOnly = undefined;
    live.takeoverFailed = undefined;
    this.graph.bumpMutationVersion();
    logger.info(`Server entry taken over (port ${String(live.port)}) via ${taken.via}: "${taken.command.slice(0, 80)}"`);
    return true;
  }

  /**
   * §7.11 — 같은 포트의 `reportedOnly` entry 를 감지된 명령으로 승격.
   * @returns 승격했으면 true(호출자는 새 entry 를 만들지 않는다).
   */
  private promoteReportedServerEntry(
    command: string,
    port: number,
    shellId: string | undefined,
    outputFile: string | undefined,
  ): boolean {
    for (const entries of this.runningServers.values()) {
      const reported = entries.find((e) => e.port === port && e.reportedOnly === true);
      if (!reported) continue;
      reported.command = command;
      if (shellId) reported.shellId = shellId;
      if (outputFile) reported.outputFile = outputFile;
      reported.alive = true;
      reported.reportedOnly = undefined;
      // §7.11 포트 인계 — 인계 실패 표식도 함께 지운다. 명령을 알아낸 이상 "읽지 못했다" 툴팁이
      // 남아 있으면 열린 버튼 위에 틀린 설명이 붙는다.
      reported.takeoverFailed = undefined;
      this.graph.bumpMutationVersion();
      logger.info(`Server entry promoted (port ${port}): "${command.slice(0, 80)}"`);
      return true;
    }
    return false;
  }

  /** PostToolUse Bash run_in_background 응답에서 shell_id + output 경로 추출 후 감시 시작 */
  attachBackgroundShell(payload: HookEventPayload): void {
    const responseText = extractBashOutput(payload.tool_response);
    const parsed = responseText ? parseBackgroundShellResponse(responseText) : null;
    if (!parsed) {
      // §7.11 — CLI 의 run_in_background Bash 는 tool_response 에 출력 경로 텍스트 없이 `backgroundTaskId` + 빈 stdout 만 줘 파싱이 실패한다.
      // 경로는 세션 JSONL 의 tool_result 에 있어 rehydrateBackgroundShells 에 맡긴다(안 하면 `npm run dev` 류에 위성이 안 선다).
      // `backgroundTaskId` 를 게이트로 두지 마라 — 판·스폰 경로마다 달라 위성을 못 얻는다. JSONL flush 레이스로 2s 뒤 1회 더(멱등), 주기 rehydrateAllBackgroundShells 가 마저 메운다.
      const sessionId = payload.session_id;
      const cwd = this.graph.sessionCwds.get(sessionId) ?? payload.cwd;
      if (cwd) {
        void this.graph.rehydrateBackgroundShells(sessionId, cwd);
        setTimeout(() => {
          const cwdRetry = this.graph.sessionCwds.get(sessionId) ?? cwd;
          void this.graph.rehydrateBackgroundShells(sessionId, cwdRetry).then(() => { this.graph.onSnapshotChange?.(); });
        }, 2000);
      }
      return;
    }

    const sessionId = payload.session_id;
    const toolUseId = payload.tool_use_id;
    const command = typeof payload.tool_input?.['command'] === 'string'
      ? payload.tool_input['command'] as string
      : '';

    // §7.11 — 자체 런처(scripts/runapp.mjs 등)는 감지 제외 — 출력이 앱 자신의 로그라 모든 포트를 서버로 등록한다.
    if (isVibisualLauncherCommand(command)) return;

    // §7.11 — probe 명령(curl/wget/nc)은 건너뛴다 — 등록하면 죽은 entry 가 좀비로 남는다.
    if (isProbeCommand(command)) return;

    // 이미 서버로 등록된 엔트리가 있으면 shellId/outputFile 백필
    const servers = this.runningServers.get(sessionId);
    if (servers) {
      const target = servers.find((s) =>
        (toolUseId && s.id === toolUseId) || (!s.shellId && s.command === command),
      );
      if (target) {
        target.shellId = parsed.shellId;
        target.outputFile = parsed.outputPath;
      }
    }

    // runserver — 서버가 이미 살아 있으면 spawn 없이 끝나 output 으로 포트를 못 잡는다. 마커 파일의 server/client 포트로 위성을 만든다.
    if (/runserver\.mjs\b/i.test(command)) {
      const sessionCwd = this.graph.sessionCwds.get(sessionId) ?? payload.cwd;
      const marker = readDevServerMarker(sessionCwd);
      if (marker) {
        // §7.11 — 두 포트 각각 등록(1:1). §3.5 — 등록은 위성이 선 뒤에(소속 판정 뒤).
        this.graph.iframes.createIframeSatellite(sessionId, command, marker.port, parsed.shellId, undefined, true, undefined, {
          onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, marker.port),
        });
        this.graph.iframes.createIframeSatellite(sessionId, command, marker.clientPort, parsed.shellId, 'vite', true, undefined, {
          onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, marker.clientPort),
        });
        return;
      }
    }

    // 명령어에서 포트를 바로 뽑는다(--port= · env · `node -e` · node script.js). isProbeCommand 를 통과한 명령만 온다.
    const cwdForScript = this.graph.sessionCwds.get(sessionId) ?? payload.cwd;
    const inlinePort = extractPort(command)
      ?? extractPortFromInlineEval(command)
      ?? extractPortFromScriptFile(command, cwdForScript);
    if (inlinePort) {
      // §3.5 — 짝 ServerEntry 는 위성이 선 뒤에(다른 탭이 열려 있으면 소속 판정 뒤에) 등록한다.
      this.graph.iframes.createIframeSatellite(sessionId, command, inlinePort, parsed.shellId, undefined, true, undefined, {
        onPlaced: () => this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, inlinePort),
      });
      return;
    }

    // 없으면 output 파일 감시 → 포트 탐지 시 iframe 위성 생성 + ServerEntry 늦은 등록.
    // (포트가 끝내 안 뜨면 ServerEntry 생성 자체가 안 됨 → installer/빌드 걸러짐)
    this.graph.shellWatcher.start(parsed.shellId, parsed.outputPath, (port) => {
      let log = '';
      try { log = fs.readFileSync(parsed.outputPath, 'utf8'); } catch { /* ignore */ }
      this.graph.iframes.createIframeSatellite(sessionId, command, port, parsed.shellId, log, true, undefined, {
        // 포트 감지 = 서버 증명 → 엔트리 생성 or port/shellId 백필(§3.5 — 소속 판정을 통과한 뒤에)
        onPlaced: () => {
          this.ensureServerEntryForShell(sessionId, toolUseId, command, parsed.shellId, parsed.outputPath, port);
          this.graph.onSnapshotChange?.();
        },
      });
    });
  }

  /** KillShell PostToolUse → 매칭되는 iframe 위성 제거 */
  handleKillShell(payload: HookEventPayload): boolean {
    const shellId = typeof payload.tool_input?.['shell_id'] === 'string'
      ? payload.tool_input['shell_id'] as string
      : undefined;
    if (!shellId) return false;

    this.graph.shellWatcher.stop(shellId);

    let removed = false;
    for (const agent of this.graph.agents.values()) {
      if (!agent.persistSatellites) continue;
      const before = agent.persistSatellites.length;
      const kept = agent.persistSatellites.filter(
        (s) => !(s.bubbleType === 'iframe' && s.shellId === shellId),
      );
      for (const s of agent.persistSatellites) if (!kept.includes(s)) this.graph.iframes.forgetIframeEvidence(s.path);
      agent.persistSatellites = kept;
      if (agent.persistSatellites.length < before) removed = true;
    }
    // ServerEntry 비활성 처리
    for (const entries of this.runningServers.values()) {
      for (const e of entries) {
        if (e.shellId === shellId) e.alive = false;
      }
    }
    if (removed) logger.info(`KillShell: removed iframe satellite for shell=${shellId}`);
    return removed;
  }
}
