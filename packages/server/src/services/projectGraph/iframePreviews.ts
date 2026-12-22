/** 서버 미리보기 버블 — 만들기 · 겹침 정리 · 살아 있는지 보기(§7.11). */
import { HOST_PLATFORM } from '../pathKey.js';
import type { BubbleData, ServerEntry } from '@vibisual/shared';
import { IFRAME_DEAD_GRACE_MS, capMapSize, SESSION_KEYED_MAP_MAX } from '@vibisual/shared';
import { isPortAlive, resolvePreviewUrl, urlHostname } from '../processChecker.js';
import type { IframeTabVerdict } from '@vibisual/shared';
import { judgeIframeSatellite, judgeIframeTab, originForHost, originOfListeners, type IframeVerdict, type PortOwnership, type ServerEvidence } from '../serverOrigin.js';
import { followActiveBackgroundShells } from '../backgroundShellWatcher.js';
import { locateTranscript } from '../transcriptWatch.js';
import { logger } from '../../logger.js';
import { hashString } from '../toolPayload.js';
import { detectServerKind, iframePortKey, IFRAME_LAUNCH_CLAIM_BOOT_MS, type IframeSatelliteGate } from '../iframeServerHints.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type IframePreviewsHost = Pick<
  ProjectGraph,
  | 'servers' | 'agents' | 'findSessionByAgentId' | 'onSnapshotChange' | 'sessionCwds' | 'workerSessionsByOwner'
  | 'shellWatcher'
>;

export class IframePreviews {
  constructor(private readonly graph: IframePreviewsHost) {}

  /** 사용자가 Delete 로 지운 iframe(sessionId → port). 서버가 살아 있어도 watcher·rehydrate 로 되살리지 않고, 새 Bash `run_in_background` 훅이 오면 풀린다. */
  dismissedIframes = new Map<string, Set<number>>();
  /** §7.11 — 이미 만든 위성의 표시 URL 을 한 번씩만 다시 판정하는 표식(영속 ❌). 체크포인트에 API 경로(`/api/…`)를 실은 옛 위성이 있어, 서버가 살아나면 한 번 물어 정문으로 고친다. */
  private iframePreviewCheckedAt = new Map<string, number>();
  /**
   * §7.11 / §3.5 — 우리가 방금 띄웠다는 기록(영속 ❌). shellId 없는 위성(PreToolUse 직후)·우리가 respawn 한 서버는 셸로 증거를 못 대 격리 sweep 에 걷힌다 — 그 자리를 메운다.
   * 한 번 살아난 뒤 죽으면 지운다(그 포트의 새 서버는 다시 증명해야 한다).
   */
  private iframeLaunchClaims = new Map<string, { at: number; seenAlive: boolean }>();
  /** §7.11 / §3.5 — `launch` 증거가 묶인 리스너 pid(영속 ❌). 묶인 pid 가 살아 있는데 위성 주소가 다른 pid 에 닿으면 남이 같은 포트를 겹쳐 묶은 것이다(`launchEvidenceHolds`). */
  iframeBoundPids = new Map<string, number[]>();
  /** §7.11 — 소속 판정 중인 새 위성의 포트(→ 진행 수). 짝 ServerEntry 는 판정 뒤에 서므로, 그 사이 orphan 정리가 먼저 선 entry(`registerServerPort`)를 지우지 않게 한다. */
  private pendingIframePorts = new Map<number, number>();

  /** §7.11 / §3.5 — 이 주소를 이 캔버스 위성으로 둬도 되는가(생성 입구 전부, sweep 은 `judgeIframeSatellite` 를 묶어 쓴다). 다른 탭이 없으면 조회 없이 `keep`. */
  private async judgeIframeUrl(
    url: string,
    port: number,
    evidence: ServerEvidence,
    satellitePath: string,
  ): Promise<IframeVerdict> {
    const foreignRoots = this.graph.servers.foreignProjectRoots();
    if (foreignRoots.length === 0) return { action: 'keep', origin: 'unresolved' };
    const ownRoots = this.graph.servers.ownProjectRoots();
    const verdict = judgeIframeSatellite({
      url,
      ownership: await this.graph.servers.portOwnershipOf(port),
      evidence,
      boundPids: this.iframeBoundPids.get(satellitePath),
      ownRoots,
      foreignRoots,
      platform: HOST_PLATFORM,
    });
    if (verdict.action !== 'reject' && verdict.bindPids) this.bindIframeListenerPids(satellitePath, verdict.bindPids);
    return verdict;
  }

  /** `launch` 증거를 그 리스너 pid 에 묶는다(처음 본 것 / 재기동으로 바뀐 것). */
  private bindIframeListenerPids(satellitePath: string, pids: number[]): void {
    this.iframeBoundPids.set(satellitePath, pids);
    capMapSize(this.iframeBoundPids, SESSION_KEYED_MAP_MAX);
  }

  /** "우리가 방금 띄웠다" 기록을 새로 세운다(PreToolUse·watcher·rehydrate·respawn). */
  noteIframeLaunchClaim(satellitePath: string): void {
    this.iframeLaunchClaims.set(satellitePath, { at: Date.now(), seenAlive: false });
    capMapSize(this.iframeLaunchClaims, SESSION_KEYED_MAP_MAX);
  }

  /** 위성이 사라질 때 그 위성에 딸린 증거 기록도 함께 버린다. */
  forgetIframeEvidence(satellitePath: string): void {
    this.iframeLaunchClaims.delete(satellitePath);
    this.iframeBoundPids.delete(satellitePath);
  }

  /**
   * 위성의 우리 쪽 증거 — 살아 있는 owning shell 이 있거나 "방금 띄웠다" 기록이 있으면 `launch`.
   * 둘 다 없으면 `observed`(감지·신고·클릭으로 들어왔거나, 셸이 이미 끝난 위성).
   */
  private iframeEvidenceOf(sat: BubbleData, activeShellIds: ReadonlySet<string>): ServerEvidence {
    if (sat.shellId && activeShellIds.has(sat.shellId)) return 'launch';
    return this.iframeLaunchClaims.has(sat.path) ? 'launch' : 'observed';
  }

  /** 판정 중인 새 위성의 포트 표식(+1/-1). */
  private markIframePortPending(port: number, delta: 1 | -1): void {
    const next = (this.pendingIframePorts.get(port) ?? 0) + delta;
    if (next > 0) this.pendingIframePorts.set(port, next);
    else this.pendingIframePorts.delete(port);
  }

  /** 이 포트를 여는 iframe 위성의 주소 호스트(없으면 null) — Stop/Restart·인계가 "그 주소의 리스너"를 고른다. */
  previewHostForPort(port: number): string | null {
    for (const agent of this.graph.agents.values()) {
      for (const s of agent.persistSatellites ?? []) {
        if (s.bubbleType !== 'iframe' || iframePortKey(s.url) !== String(port)) continue;
        const host = urlHostname(s.url);
        if (host) return host;
      }
    }
    return null;
  }

  /**
   * §7.11 / §3.5 — Stop/Restart 가 죽여도 되는 범위. 한 포트에 주인이 둘이면(옆 vite `[::1]`, 우리 `::`) 포트 킬이 남의 서버까지 내린다 —
   * 위성 주소로 닿는 리스너만(`host`), 그게 다른 열린 프로젝트 것이면 안 죽인다(`foreign`). 위성 없는 entry 는 포트 전체.
   */
  async serverControlScope(serverId: string): Promise<{ host?: string; foreign: boolean } | null> {
    let entry: ServerEntry | undefined;
    for (const entries of this.graph.servers.runningServers.values()) {
      entry = entries.find((e) => e.id === serverId);
      if (entry) break;
    }
    if (!entry) return null;
    if (entry.port === undefined) return { foreign: false };
    const port = entry.port;
    const host = this.previewHostForPort(port) ?? (entry.reportedOnly ? urlHostname(entry.command) : null);
    const foreignRoots = this.graph.servers.foreignProjectRoots();
    if (foreignRoots.length === 0) return { ...(host ? { host } : {}), foreign: false };
    const ownRoots = this.graph.servers.ownProjectRoots();
    const ownership = await this.graph.servers.portOwnershipOf(port);
    // 호스트를 모르면(위성 없는 entry) 포트의 리스너 전부를 본다 — 하나라도 남의 것이면 죽이지 않는다.
    const origin = !ownership || ownership.listeners.length === 0
      ? 'unresolved'
      : host
        ? originForHost(ownership, host, ownRoots, foreignRoots, HOST_PLATFORM)
        : originOfListeners(ownership, ownership.listeners, ownRoots, foreignRoots, HOST_PLATFORM);
    if (origin === 'foreign') {
      logger.warn(`Server control refused (port ${String(port)}): the listener belongs to another open project`);
    }
    return { ...(host ? { host } : {}), foreign: origin === 'foreign' };
  }

  /**
   * §7.11 / §3.5 — 프리뷰 탭이 불러오기 직전에 묻는다: 탭은 공유되고 스냅샷은 구독 프로젝트만 실어, 그새 B 가 같은 주소를 잡으면 A 의 탭에 B 화면이 뜬다.
   * 위성이 살아 있으면 위성 주소가 기준(옮겼으면 `follow`), `judgeIframeTab` 이 남의 것이라 하면 별칭 또는 `block`. 다른 탭이 없으면 통과.
   */
  async checkIframeTab(satelliteId: string | null, url: string): Promise<IframeTabVerdict> {
    const target = (satelliteId ? this.iframeSatelliteUrl(satelliteId) : null) ?? url;
    const pass = (): IframeTabVerdict => (target === url ? { action: 'show' } : { action: 'follow', url: target });
    const port = iframePortKey(target);
    const foreignRoots = this.graph.servers.foreignProjectRoots();
    if (port === null || foreignRoots.length === 0) return pass();
    const verdict = judgeIframeTab({
      url: target,
      ownership: await this.graph.servers.portOwnershipOf(Number(port)),
      ownRoots: this.graph.servers.ownProjectRoots(),
      foreignRoots,
      platform: HOST_PLATFORM,
    });
    if (verdict.action === 'show') return pass();
    if (verdict.action === 'block') logger.debug(`iframe tab held back (port ${port}): the address reaches another open project's server`);
    return verdict;
  }

  /** 이 그래프의 iframe 위성 주소(위성 id 로). 없으면 null. */
  private iframeSatelliteUrl(satelliteId: string): string | null {
    for (const agent of this.graph.agents.values()) {
      for (const s of agent.persistSatellites ?? []) {
        if (s.id === satelliteId && s.bubbleType === 'iframe' && s.url) return s.url;
      }
    }
    return null;
  }

  /**
   * §7.11 — 에이전트 신고(`POST /api/agent-iframe`) URL 로 위성을 만든다(주 경로). listen 확인 뒤에만, boot race 는 재시도로 흡수, 같은 서버는 포트로 합친다.
   * @returns 세션 해석 + URL 파싱이 되면 true(위성은 비동기로 선다).
   */
  reportIframeFromAgent(agentId: string, rawUrl: string): boolean {
    const sessionId = this.graph.findSessionByAgentId(agentId);
    if (!sessionId) return false;
    let parsed: URL;
    try { parsed = new URL(rawUrl); } catch { return false; }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    const port = parsed.port
      ? parseInt(parsed.port, 10)
      : (parsed.protocol === 'https:' ? 443 : 80);
    if (!Number.isInteger(port) || port <= 0 || port > 65535) return false;

    const tryCreate = (retriesLeft: number): void => {
      void isPortAlive(port).then(async (alive) => {
        // await 중 세션이 사라졌을 수 있어 재확인
        if (!this.graph.agents.has(sessionId)) return;
        // listen 만으론 부족 — URL 이 2xx/3xx 를 줄 때만 만든다(포트는 살아도 404 인 경우). 접속되는 이름으로 바꿔 묻는다 — Windows Vite 는 `::1` 에만 묶여 `127.0.0.1` 만 물으면 죽었다고 본다.
        // 응답한 주소를 위성에 싣는다. 프리뷰는 API 응답이 아니라 서버 화면이다(shared `previewUrlForServer`).
        const servingUrl = alive ? await resolvePreviewUrl(rawUrl) : null;
        if (!this.graph.agents.has(sessionId)) return; // HTTP probe await 사이 재확인
        if (servingUrl) {
          // §7.11 프로젝트 격리 — 신고·클릭이라도 **다른 열린 프로젝트 안에서 도는 서버**는
          // 이 캔버스의 것이 아니다. 그 서버를 보려면 그 프로젝트 탭에서 열면 된다. 판정은 위성
          // 입구 한 곳이 `observed` 증거로 한다(그 주소가 실제로 닿는 리스너로 가른다).
          this.createIframeSatellite(sessionId, servingUrl, port, undefined, undefined, true, servingUrl, {
            evidence: 'observed',
            // §7.11 — 짝 ServerEntry 가 없으면 IframeServerCard 의 Restart/Stop 이 꺼진다.
            onPlaced: (url) => {
              this.graph.servers.ensureReportedServerEntry(sessionId, url, port);
              this.graph.onSnapshotChange?.();
            },
            onRejected: () => {
              logger.info(`agent-iframe: 이 프로젝트의 서버라는 판정이 서지 않음 — 위성 생성 보류 (${rawUrl.slice(0, 80)})`);
            },
          });
        } else if (retriesLeft > 0) {
          setTimeout(() => tryCreate(retriesLeft - 1), 1500);
        } else {
          const why = alive ? `url 404/에러 응답` : `port ${port} not alive`;
          logger.info(`agent-iframe: ${why} — 위성 생성 보류 (${rawUrl.slice(0, 80)})`);
        }
      }).catch(() => { /* probe 실패 — 조용히 무시 */ });
    };
    tryCreate(3);
    return true;
  }

  /**
   * agent.persistSatellites 에 iframe 위성을 만든다.
   * @param fromNewBash true 면 dismissed 를 풀고 다시 만든다(Bash 로 새로 띄움), false 면 dismissed 포트는 건너뛴다.
   * §7.11 / §3.5 — 입구는 여기 하나다. 다른 탭이 열려 있으면 새 위성은 `judgeIframeUrl` 뒤에 선다.
   * 짝 entry 는 `gate.onPlaced` 에서 — 판정이 비동기라 바로 등록하면 거절된 위성의 entry 가 남는다.
   */
  createIframeSatellite(
    sessionId: string,
    command: string,
    port: number,
    shellId?: string,
    logText?: string,
    fromNewBash = false,
    /** §7.11 — 신고된 정확한 URL(경로·쿼리). 있으면 기본 `http://localhost:{port}` 대신 쓴다. */
    displayUrl?: string,
    /** §7.11 / §3.5 — 증거 종류(생략 = `launch`: 우리 셸 경로) + 짝 ServerEntry 등록 자리. */
    gate: IframeSatelliteGate = {},
  ): void {
    const iframeKey = `__special__iframe__${sessionId}__${port}`;
    const agent = this.graph.agents.get(sessionId);
    if (!agent) return;
    // 사용자가 지웠고 새 Bash 도 아니면 재생성 금지 — 판정 전에 본다(조회 비용도 아낀다).
    if (!fromNewBash && this.dismissedIframes.get(sessionId)?.has(port)) return;

    const evidence = gate.evidence ?? 'launch';
    const exists = agent.persistSatellites?.some((s) => s.path === iframeKey) === true;
    // 이미 있는 위성은 생사 sweep 이 같은 판정으로 돌본다 — 셸 경로는 수 초마다 이 자리를 지나므로
    // 여기서 다시 묻지 않는다. 다른 탭이 없으면 가를 대상이 없다.
    if (exists || this.graph.servers.foreignProjectRoots().length === 0) {
      this.placeIframeSatellite(sessionId, command, port, shellId, logText, fromNewBash, displayUrl, evidence, gate);
      return;
    }

    const url = displayUrl ?? `http://localhost:${port}`;
    this.markIframePortPending(port, 1);
    void this.judgeIframeUrl(url, port, evidence, iframeKey)
      .then((verdict) => {
        if (verdict.action === 'reject') {
          const why = verdict.origin === 'foreign' ? '다른 프로젝트의 서버' : '이 프로젝트의 서버라는 판정이 서지 않음';
          logger.info(`iframe 위성 보류(§3.5, port ${String(port)}): ${why} — ${url}`);
          gate.onRejected?.();
          return;
        }
        if (!this.graph.agents.has(sessionId)) return; // 판정 await 사이 재확인
        if (verdict.action === 'repoint') {
          logger.info(`iframe 위성 주소 교정(§3.5, port ${String(port)}): ${url} → ${verdict.url} — 원래 주소는 다른 프로젝트의 서버에 닿는다`);
        }
        const finalUrl = verdict.action === 'repoint' ? verdict.url : displayUrl;
        this.placeIframeSatellite(sessionId, command, port, shellId, logText, fromNewBash, finalUrl, evidence, gate);
        this.graph.onSnapshotChange?.();
      })
      .catch(() => { /* 판정 실패 — 표시 전용이라 조용히 무시 */ })
      .finally(() => { this.markIframePortPending(port, -1); });
  }

  /** 판정 뒤(또는 필요 없을 때) 위성을 세운다. 서 있게 되면 `gate.onPlaced` 를 부른다. */
  private placeIframeSatellite(
    sessionId: string,
    command: string,
    port: number,
    shellId: string | undefined,
    logText: string | undefined,
    fromNewBash: boolean,
    displayUrl: string | undefined,
    evidence: ServerEvidence,
    gate: IframeSatelliteGate,
  ): void {
    const iframeKey = `__special__iframe__${sessionId}__${port}`;

    const agent = this.graph.agents.get(sessionId);
    if (!agent) return;

    const dismissedPorts = this.dismissedIframes.get(sessionId);
    if (fromNewBash) {
      // 새 Bash 서버 시작 → 이전 Delete 기록 해제
      dismissedPorts?.delete(port);
    } else if (dismissedPorts?.has(port)) {
      // 사용자가 지웠고 새 Bash도 아니면 재생성 금지
      return;
    }
    // §3.5 — 우리 셸이 방금 띄웠다는 기록. owning shell 이 붙기 전(PreToolUse)에도 우리 서버로 읽힌다.
    if (evidence === 'launch' && fromNewBash) this.noteIframeLaunchClaim(iframeKey);

    if (!agent.persistSatellites) agent.persistSatellites = [];

    // 이미 있으면 serverKind 만 다시 본다. sweep 호출(fromNewBash=false)은 status/iframeAlive 를 켜지 마라 — dim 된 죽은 위성이 깨어 10초 주기로 깜빡인다.
    const existing = agent.persistSatellites.find((s) => s.path === iframeKey);
    if (existing) {
      if (fromNewBash) {
        existing.status = 'active';
        existing.lastActivity = Date.now();
        existing.iframeAlive = true;
      }
      if (shellId && !existing.shellId) existing.shellId = shellId;
      if (logText && existing.serverKind !== 'frontend') {
        existing.serverKind = detectServerKind(command, logText);
      }
      // §7.11 — 경로 있는 신고 URL 이 오면 표시 URL 을 그것으로 바꾼다. 같은 URL 의 다른 에이전트 iframe 은 이 에이전트로 옮긴다.
      if (displayUrl && displayUrl !== existing.url) {
        this.applyIframeDisplayUrl(sessionId, existing, displayUrl, port, evidence);
      } else if (existing.url) {
        this.dedupeIframeSatellitesByUrl(existing.url, sessionId);
      }
      gate.onPlaced?.(existing.url ?? displayUrl ?? `http://localhost:${port}`);
      return;
    }

    const kind = detectServerKind(command, logText);
    const url = displayUrl ?? `http://localhost:${port}`;

    agent.persistSatellites.push({
      id: `special-${hashString(iframeKey)}`,
      label: `localhost:${port}`,
      bubbleType: 'iframe',
      path: iframeKey,
      status: 'active',
      activity: 1,
      lastActivity: Date.now(),
      url,
      serverKind: kind,
      shellId,
      iframeAlive: true,
    });

    logger.info(`iframe satellite created: ${url} (${kind}) → Bash ${sessionId} shell=${shellId ?? '-'}`);
    // 같은 URL을 가진 다른 에이전트의 iframe은 제거 (가장 최근 실행한 이 에이전트만 유지)
    this.dedupeIframeSatellitesByUrl(url, sessionId);
    gate.onPlaced?.(url);
  }

  /** §7.11 / §3.5 — 다른 탭이 열려 있고 호스트 별칭이 바뀌면 판정 뒤에 바꾼다 — sweep 이 옮겨 둔 `127.0.0.1` 을 `localhost` 신고가 도로 남의 화면으로 돌리지 않게. 경로만 살린다. */
  private applyIframeDisplayUrl(
    sessionId: string,
    sat: BubbleData,
    displayUrl: string,
    port: number,
    evidence: ServerEvidence,
  ): void {
    if (this.graph.servers.foreignProjectRoots().length === 0 || urlHostname(sat.url) === urlHostname(displayUrl)) {
      sat.url = displayUrl;
      this.dedupeIframeSatellitesByUrl(displayUrl, sessionId);
      return;
    }
    const satEvidence: ServerEvidence = this.iframeLaunchClaims.has(sat.path) ? 'launch' : evidence;
    void this.judgeIframeUrl(displayUrl, port, satEvidence, sat.path)
      .then((verdict) => {
        if (verdict.action === 'reject') return;
        const next = verdict.action === 'repoint' ? verdict.url : displayUrl;
        // 판정 await 사이 위성이 지워졌으면 건드리지 않는다.
        if (this.graph.agents.get(sessionId)?.persistSatellites?.includes(sat) !== true || sat.url === next) return;
        sat.url = next;
        this.dedupeIframeSatellitesByUrl(next, sessionId);
        this.graph.onSnapshotChange?.();
      })
      .catch(() => { /* 표시 전용 */ });
  }

  /** 같은 URL 위성이 여러 에이전트에 있으면 keepSessionId 것(없으면 가장 최근 것)만 남긴다. */
  private dedupeIframeSatellitesByUrl(url: string, keepSessionId?: string): void {
    // §7.11 — 포트로 맞춘다(문자열 일치 ❌) — 신고(`127.0.0.1:8777/page.html`)와 감지(`localhost:8777`)가 같은 서버를 다르게 적어 중첩 버블이 생긴다. 한 프로젝트 안에서 포트는 서버 하나다.
    const wantedPort = iframePortKey(url);
    if (wantedPort === null) return;
    // 대상 수집 — (sessionId, index, lastActivity)
    const candidates: { sessionId: string; index: number; lastActivity: number }[] = [];
    for (const [sid, agent] of this.graph.agents) {
      if (!agent.persistSatellites) continue;
      agent.persistSatellites.forEach((sat, idx) => {
        if (sat.bubbleType === 'iframe' && iframePortKey(sat.url) === wantedPort) {
          candidates.push({ sessionId: sid, index: idx, lastActivity: sat.lastActivity ?? 0 });
        }
      });
    }
    if (candidates.length <= 1) return;

    // keeper 결정
    let keeper: { sessionId: string; index: number } | null = null;
    if (keepSessionId && candidates.some((c) => c.sessionId === keepSessionId)) {
      keeper = candidates.find((c) => c.sessionId === keepSessionId) ?? null;
    } else {
      const latest = candidates.reduce((a, b) => (a.lastActivity >= b.lastActivity ? a : b));
      keeper = latest;
    }
    if (!keeper) return;

    // keeper 이외 제거 — 인덱스 영향 방지 위해 세션별로 역순 제거
    const toRemoveBySession = new Map<string, number[]>();
    for (const c of candidates) {
      if (c.sessionId === keeper.sessionId && c.index === keeper.index) continue;
      let arr = toRemoveBySession.get(c.sessionId);
      if (!arr) { arr = []; toRemoveBySession.set(c.sessionId, arr); }
      arr.push(c.index);
    }
    for (const [sid, indices] of toRemoveBySession) {
      const agent = this.graph.agents.get(sid);
      if (!agent?.persistSatellites) continue;
      indices.sort((a, b) => b - a);
      for (const idx of indices) agent.persistSatellites.splice(idx, 1);
    }
    logger.info(`iframe dedup: url=${url} kept on session=${keeper.sessionId.slice(0, 8)}, removed ${candidates.length - 1} duplicate(s)`);
  }

  /** 모든 iframe 위성에 대해 URL 단위 dedup (rehydrate 후 일괄 정리용) */
  dedupeAllIframeSatellites(): void {
    const urls = new Set<string>();
    for (const agent of this.graph.agents.values()) {
      for (const sat of agent.persistSatellites ?? []) {
        if (sat.bubbleType === 'iframe' && sat.url) urls.add(sat.url);
      }
    }
    for (const url of urls) this.dedupeIframeSatellitesByUrl(url);
  }

  /**
   * §7.11 / §3.5 — 살아 있어도 우리 프로젝트 것이 아니면 걷는다. 저장된 위성은 스스로 낫지 않는다 — shellId 없는 위성은 port-only 라 주인이 서버를 띄워 두는 한 grace 가 안 돈다
   * (실측 2026-09-11: 옆 프로젝트 3456·8080 이 재시작마다 되살아났다). 기준은 생성과 같은 `judgeIframeSatellite`(갈리면 재발). 고정핀은 걷지 않는다(주소 교정은 받는다).
   * 판정 단위는 위성 주소가 닿는 리스너 — 우리 서버에 닿는 별칭이 있으면 `repoint`, 없으면 걷는다.
   * @param activeShellIds 살아 있는 background shell — `launch` 증거의 출처.
   */
  private async evictDisownedIframeSatellites(
    results: readonly { t: { port: number }; portAlive: boolean }[],
    activeShellIds: ReadonlySet<string> = new Set(),
  ): Promise<boolean> {
    // 다른 프로젝트가 하나도 안 열려 있으면 가를 대상이 없다 — 조회 자체를 건너뛴다.
    const foreignRoots = this.graph.servers.foreignProjectRoots();
    if (foreignRoots.length === 0) return false;

    const livePorts = new Set<number>();
    for (const { t, portAlive } of results) if (portAlive) livePorts.add(t.port);
    if (livePorts.size === 0) return false;

    // 포트당 조회 한 번 — 같은 포트의 위성 여럿이 각자 OS 를 묻지 않게.
    const ownershipByPort = new Map<number, PortOwnership | null>();
    await Promise.all([...livePorts].map(async (p) => { ownershipByPort.set(p, await this.graph.servers.portOwnershipOf(p)); }));
    const ownRoots = this.graph.servers.ownProjectRoots();

    // `iframePortKey` 는 **문자열**을 돌려준다(host alias·경로·쿼리를 접어 주는 대신) —
    // 숫자 집합과 바로 비교하면 영원히 안 맞는다.
    const portOf = (s: BubbleData): number | null => {
      const key = iframePortKey(s.url);
      return key === null ? null : Number(key);
    };

    let changed = false;
    const evictedPorts = new Set<number>();
    for (const agent of this.graph.agents.values()) {
      if (!agent.persistSatellites) continue;
      const evicted: BubbleData[] = [];
      for (const s of agent.persistSatellites) {
        if (s.bubbleType !== 'iframe' || !s.url) continue;
        const port = portOf(s);
        if (port === null || !livePorts.has(port)) continue;
        const verdict = judgeIframeSatellite({
          url: s.url,
          ownership: ownershipByPort.get(port) ?? null,
          evidence: this.iframeEvidenceOf(s, activeShellIds),
          boundPids: this.iframeBoundPids.get(s.path),
          ownRoots,
          foreignRoots,
          platform: HOST_PLATFORM,
        });
        if (verdict.action !== 'reject' && verdict.bindPids) this.bindIframeListenerPids(s.path, verdict.bindPids);
        if (verdict.action === 'repoint') {
          logger.info(`iframe 위성 주소 교정(§3.5): ${s.url} → ${verdict.url} — 원래 주소는 다른 프로젝트의 서버에 닿는다`);
          s.url = verdict.url;
          changed = true;
          continue;
        }
        if (verdict.action === 'reject' && s.preservePinned !== true) evicted.push(s);
      }
      if (evicted.length === 0) continue;
      agent.persistSatellites = agent.persistSatellites.filter((s) => !evicted.includes(s));
      changed = true;
      for (const s of evicted) {
        const port = portOf(s);
        if (port !== null) evictedPorts.add(port);
        this.forgetIframeEvidence(s.path);
        logger.info(`iframe 위성 격리 제거(§3.5): 이 프로젝트의 서버가 아님 — ${s.url ?? s.path}`);
      }
    }

    // 짝 entry 도 걷는다 — 같은 포트 위성이 남아 있으면(다른 세션·주소 교정분) 둔다.
    if (evictedPorts.size > 0) {
      const stillOpen = new Set<number>();
      for (const agent of this.graph.agents.values()) {
        for (const s of agent.persistSatellites ?? []) {
          if (s.bubbleType !== 'iframe') continue;
          const port = portOf(s);
          if (port !== null) stillOpen.add(port);
        }
      }
      for (const [sid, entries] of this.graph.servers.runningServers) {
        const kept = entries.filter((e) => e.port === undefined || !evictedPorts.has(e.port) || stillOpen.has(e.port));
        if (kept.length !== entries.length) this.graph.servers.runningServers.set(sid, kept);
      }
    }
    return changed;
  }

  /**
   * 주기 iframe 생사 확인 — 버블은 두고 iframeAlive 만 바꾼다. §3.5 — TCP probe 만이면 남이 같은 포트를 띄울 때 옛 위성이 살아난다:
   * owning shellId 가 이 그래프의 active 셸(sessionCwds + 워커 세션)에 있어야 alive.
   */
  async checkIframesAlive(): Promise<boolean> {
    const targets: { agentSessionId: string; port: number; index: number; shellId?: string; url: string }[] = [];
    for (const [sessionId, agent] of this.graph.agents) {
      if (!agent.persistSatellites) continue;
      agent.persistSatellites.forEach((s, index) => {
        if (s.bubbleType === 'iframe' && s.url) {
          const m = s.url.match(/:(\d+)(?:\/|$)/);
          if (m?.[1]) {
            targets.push({
              agentSessionId: sessionId,
              port: parseInt(m[1], 10),
              index,
              shellId: s.shellId,
              url: s.url,
            });
          }
        }
      });
    }
    if (targets.length === 0) return false;

    // §3.5 — 자기 세션만 훑는다(sweep 당 1회). §7.11 — 대상에 워커 세션을 넣어라 — 커스텀 에이전트 셸 JSONL 은 워커 이름이라 `custom-…` 만 보면 집합이 늘 비어
    // 그 dev server 가 60초 grace 로 지워진다. 생성(rehydrateBackgroundShells)과 스캔 대상은 같이 움직인다.
    const scanTargets = new Map<string, string>(); // 세션id → 그 세션의 cwd
    for (const [sid, cwd] of this.graph.sessionCwds) {
      scanTargets.set(sid, cwd);
      const mapped = this.graph.workerSessionsByOwner.get(sid);
      if (mapped) for (const [ws, wcwd] of mapped) scanTargets.set(ws, wcwd || cwd);
    }

    const activeShellIds = new Set<string>();
    for (const [sid, cwd] of scanTargets) {
      try {
        const jsonlPath = locateTranscript(cwd, sid);
        if (!jsonlPath) continue;
        for (const sh of await followActiveBackgroundShells(jsonlPath)) {
          activeShellIds.add(sh.shellId);
        }
      } catch { /* ignore — 한 세션 스캔 실패가 전체 sweep 을 막지 않게 */ }
    }

    const results = await Promise.all(targets.map(async (t) => ({ t, portAlive: await isPortAlive(t.port) })));
    let changed = false;
    for (const { t, portAlive } of results) {
      const agent = this.graph.agents.get(t.agentSessionId);
      if (!agent?.persistSatellites) continue;
      const target = agent.persistSatellites[t.index];
      if (!target || target.bubbleType !== 'iframe') continue;
      // shellId 가 있으면 owning shell 도 살아야 alive(없는 옛 위성은 port-only).
      const shellOk = t.shellId ? activeShellIds.has(t.shellId) : true;
      const alive = portAlive && shellOk;
      // §3.5 — "우리가 방금 띄웠다" 기록의 수명: 서버가 한 번 살아난 뒤 죽으면 버린다(그 포트에 새로
      //   선 서버는 다시 증명해야 한다). 끝내 안 살아나면 부팅 유예 뒤에 버린다.
      const claim = this.iframeLaunchClaims.get(target.path);
      if (claim) {
        if (portAlive) claim.seenAlive = true;
        else if (claim.seenAlive || Date.now() - claim.at > IFRAME_LAUNCH_CLAIM_BOOT_MS) {
          this.iframeLaunchClaims.delete(target.path);
        }
      }
      if (target.iframeAlive !== alive) {
        target.iframeAlive = alive;
        // SSOT: 생사에 따라 status도 동기화 — 클라는 이 값을 그대로 렌더
        target.status = alive ? 'active' : 'idle';
        if (alive) target.lastActivity = Date.now();
        changed = true;
        const reason = !portAlive ? 'port closed' : !shellOk ? 'owning shell dead' : 'port up + shell alive';
        logger.info(`iframe satellite ${alive ? 'revived' : 'dimmed'} (port ${t.port}, ${reason})`);
      }
      // §7.11 grace 시계 — 죽은 채 처음 본 시각, 살아나면 지운다(이미 false 인 위성도 찍는다).
      if (!alive) {
        if (target.iframeDeadAt === undefined) target.iframeDeadAt = Date.now();
      } else if (target.iframeDeadAt !== undefined) {
        target.iframeDeadAt = undefined;
      }
      // ServerEntry alive 동기화 — 한 port 는 한 process 만 점유 가능하므로
      // 가장 최근 startedAt 1개만 alive=true 로 유지하고 나머지는 dead 처리.
      // (서버 재기동마다 stale entry 가 7개씩 누적되어 "실행 중" 7번 표시되는 버그 방지)
      const sameByPort: ServerEntry[] = [];
      for (const entries of this.graph.servers.runningServers.values()) {
        for (const e of entries) {
          if (e.port === t.port) sameByPort.push(e);
        }
      }
      if (!alive) {
        for (const e of sameByPort) e.alive = false;
      } else {
        sameByPort.sort((a, b) => b.startedAt - a.startedAt);
        sameByPort.forEach((e, i) => { e.alive = i === 0; });
      }
    }

    // §7.11 / §3.5 — **이미 박힌 남의 서버는 여기서 걷힌다.** 생성 문만 고치면 체크포인트에
    //   굳은 위성은 그대로 남는다(바로 아래 URL 정규화가 같은 이유로 서 있는 자리다).
    //   살아 있는 owning shell 집합을 함께 넘긴다 — 우리 셸이 띄운 서버(`launch` 증거)를 가르는 출처다.
    if (await this.evictDisownedIframeSatellites(results, activeShellIds)) changed = true;
    // §7.11 — 옛 감지 폴백이 API 경로(`/api/backtest/state` 등)를 프리뷰 주소로 저장했고 그 문자열은 스스로 안 낫는다 — 살아난 순간 한 번 물어 정문으로 고친다(URL 당 실행당 1회).
    if (await this.normalizeIframePreviewUrls(results)) changed = true;
    // §7.11 1:1 self-healing — `port === undefined` placeholder 와 짝 위성 없는 entry(복원된 옛 것)를 sweep 마다 지운다.
    {
      const iframePorts = new Set<number>();
      for (const agent of this.graph.agents.values()) {
        if (!agent.persistSatellites) continue;
        for (const s of agent.persistSatellites) {
          if (s.bubbleType === 'iframe' && s.url) {
            const m = s.url.match(/:(\d+)(?:\/|$)/);
            if (m?.[1]) iframePorts.add(parseInt(m[1], 10));
          }
        }
      }
      // §3.5 — 소속 판정이 진행 중인 새 위성의 포트는 아직 위성이 없어도 orphan 이 아니다
      //   (짝 entry 가 먼저 선 경로 — PreToolUse 의 `registerServerPort` — 를 판정 도중에 지우지 않게).
      for (const port of this.pendingIframePorts.keys()) iframePorts.add(port);
      for (const [sid, entries] of this.graph.servers.runningServers) {
        const before = entries.length;
        const kept = entries.filter((e) => e.port !== undefined && iframePorts.has(e.port));
        if (kept.length !== before) {
          this.graph.servers.runningServers.set(sid, kept);
          changed = true;
          for (const removed of entries) {
            if (!kept.includes(removed)) {
              logger.info(`ServerEntry orphan removed (no matching iframe): "${removed.command.slice(0, 80)}" (port=${removed.port ?? 'undefined'})`);
            }
          }
        }
      }
    }

    // §7.11 — grace 를 넘긴 죽은 위성과 그 포트의 dead entry 를 지운다. 고정핀은 둔다(IframeServerCard 로 계속 다룬다). 지울 때 forgetPort 해 다시 감지되게 한다.
    const nowMs = Date.now();
    for (const agent of this.graph.agents.values()) {
      if (!agent.persistSatellites) continue;
      const expired = agent.persistSatellites.filter(
        (s) => s.bubbleType === 'iframe'
          && s.iframeAlive === false
          && s.preservePinned !== true
          && s.iframeDeadAt !== undefined
          && nowMs - s.iframeDeadAt > IFRAME_DEAD_GRACE_MS,
      );
      if (expired.length === 0) continue;
      const expiredPorts = new Set<number>();
      for (const s of expired) {
        const m = s.url?.match(/:(\d+)(?:\/|$)/);
        if (m?.[1]) {
          const port = parseInt(m[1], 10);
          expiredPorts.add(port);
          // 서버가 같은 포트로 재시작하면 watcher 가 재감지 → 위성 재등장.
          if (s.shellId) this.graph.shellWatcher.forgetPort(s.shellId, port);
        }
      }
      agent.persistSatellites = agent.persistSatellites.filter((s) => !expired.includes(s));
      changed = true;
      for (const s of expired) {
        this.forgetIframeEvidence(s.path);
        logger.info(`iframe satellite auto-removed (dead > ${IFRAME_DEAD_GRACE_MS}ms): ${s.url ?? s.path}`);
      }
      if (expiredPorts.size > 0) {
        for (const [sid, entries] of this.graph.servers.runningServers) {
          const kept = entries.filter(
            (e) => !(e.port !== undefined && !e.alive && expiredPorts.has(e.port)),
          );
          if (kept.length !== entries.length) this.graph.servers.runningServers.set(sid, kept);
        }
      }
    }

    // 같은 서버 가리키는 중복 entries 머지 (dead entry 는 보존 — Start/Restart UX 위해)
    if (this.graph.servers.dedupRunningServers()) changed = true;
    return changed;
  }

  /** §7.11 — 표시 URL 이 프리뷰로 열 만한지 한 번씩 본다(`resolvePreviewUrl`). 경로 없는 주소·확인한 URL·죽은 위성은 건너뛰어 평소엔 HTTP 를 안 보낸다. */
  private async normalizeIframePreviewUrls(
    results: { t: { agentSessionId: string; index: number; url: string }; portAlive: boolean }[],
  ): Promise<boolean> {
    const now = Date.now();
    const pending: { agentSessionId: string; index: number; url: string }[] = [];
    for (const { t, portAlive } of results) {
      if (!portAlive) continue;
      let pathname = '/';
      try { pathname = new URL(t.url).pathname; } catch { continue; }
      if (pathname === '' || pathname === '/') continue;
      if (this.iframePreviewCheckedAt.has(t.url)) continue;
      // 먼저 표식을 세운다 — sweep 이 겹쳐도 같은 주소를 두 번 묻지 않게.
      this.iframePreviewCheckedAt.set(t.url, now);
      pending.push({ agentSessionId: t.agentSessionId, index: t.index, url: t.url });
    }
    capMapSize(this.iframePreviewCheckedAt, SESSION_KEYED_MAP_MAX);
    if (pending.length === 0) return false;

    const resolved = await Promise.all(
      pending.map(async (t) => ({ t, preview: await resolvePreviewUrl(t.url) })),
    );
    let changed = false;
    for (const { t, preview } of resolved) {
      if (preview === null || preview === t.url) continue;
      const sat = this.graph.agents.get(t.agentSessionId)?.persistSatellites?.[t.index];
      // probe 를 기다리는 사이 위성이 지워졌거나 다른 URL 로 바뀌었으면 건드리지 않는다.
      if (!sat || sat.bubbleType !== 'iframe' || sat.url !== t.url) continue;
      sat.url = preview;
      changed = true;
      logger.info(`iframe preview url normalized: ${t.url} → ${preview}`);
    }
    return changed;
  }
}
