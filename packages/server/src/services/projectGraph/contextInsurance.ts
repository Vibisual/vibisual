/** 컨텍스트 보험 — 파일 사본 · 세션 장부 · 압축 감시 · 되살릴 후보(§5.26). */
import type { ProjectInfo } from '@vibisual/shared';
import { capMapSize, SESSION_KEYED_MAP_MAX } from '@vibisual/shared';
import type { CompactWatchState, FilePreimage, ProjectInsuranceLedger, SessionLedgerEntry, SessionLedgerIndex, ResurrectableSession } from '@vibisual/shared';
import { INSURANCE_LIST_PAGE_SIZE, INSURANCE_RESUME_RISK_BYTES } from '@vibisual/shared';
import { subAgentManager } from '../subAgentManager.js';
import { InsuranceVault, fileMtime, fileSize, readSessionTitle } from '../insuranceVault.js';
import { InsuranceLedgerService } from '../insuranceLedger.js';
import type { PreimageRecordInput } from '../insuranceLedger.js';
import { resolveLedgerLineage } from '../sessionLedger.js';
import type { SessionLedgerEditInput, SessionLedgerRecordInput, SessionLedgerRecordResult } from '../sessionLedger.js';
import { buildLedgerBrief } from '../sessionLedgerBrief.js';
import { type FreshResurrectSource } from '../compactDiff.js';
import { judgeAll as judgeCompactWatchAll } from '../compactWatch.js';
import { claudeAutoCompactService } from '../claudeAutoCompactService.js';
import type { CompactWatchInput } from '../compactWatch.js';
import { canSendCompactTo } from '../compactRequest.js';
import { projectDirForInfo } from '../statePersistence.js';
import { getSessionJsonlPath, listJsonlSessionIds } from '../sessionDiscovery.js';
import { peekContextInfo, peekTranscriptBytes } from '../transcriptWatch.js';
import { logger } from '../../logger.js';
import { appStateGetRetention } from '../appState.js';
import { tabLineageSessionIds, findSubInLineage } from '../tabLineage.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ContextInsuranceHost = Pick<
  ProjectGraph,
  | 'getProjectByName' | 'bumpMutationVersion' | 'compaction' | 'projectNameForWatch' | 'agents' | 'sessionCwds'
  | 'getAgentConfig' | 'fileFacts' | 'projects'
>;

export class ContextInsurance {
  constructor(private readonly graph: ContextInsuranceHost) {}

  /**
   * §5.26 (A) — 컨텍스트 보험 저장고(`<projectPath>/.vibisual/save/insurance/` 에 바이트만, 색인은 원장이 든다).
   * `resolveSaveDir` 하나로만 바깥과 닿는다 — 시험이 임시 폴더만으로 저장고를 돌릴 수 있게.
   */
  private insuranceVault = new InsuranceVault({
    resolveSaveDir: (projectName) => {
      const info = this.graph.getProjectByName(projectName);
      if (!info?.path) return null;
      try {
        return projectDirForInfo(info);
      } catch {
        return null; // ghost meta(path 없음) — 사본을 못 뜨는 것이지 사고가 아니다
      }
    },
    log: (m, e) => logger.debug(`${m} ${String(e)}`),
  });
  /**
   * §5.26 — 압축 마커 + 파일 사본 원장. 보존 축(§3.2.3)은 앱 상태에서 물려 준다
   * (감사 원장과 같은 이유 — 서비스가 사용자 설정 파일을 직접 읽으면 시험이 그 기계에 좌우된다).
   */
  insuranceService = this.wireInsuranceLedger(new InsuranceLedgerService(
    this.insuranceVault,
    () => appStateGetRetention(),
    (m, e) => logger.debug(`${m} ${String(e)}`),
  ));
  /** §5.26 (F) — 5초 대조 루프가 갱신하는 감시 결과(파생, 영속 ❌). `getSnapshot()` 에서 계산하지 마라 — 가장 뜨거운 길인데 판정에 트랜스크립트 읽기가 든다. */
  private compactWatchCache: CompactWatchState[] = [];
  /** §5.26 (F) — 세션별 트랜스크립트 크기의 직전 관측(영속 ❌). 압축을 한 번도 안 한 세션엔 마커가 없어 자라는지 잴 기준이 없다 — 5초 루프마다 적어 차이를 낸다. */
  private transcriptSeenBySession = new Map<string, number>();
  /** §5.26 (F)(b) — 우리가 `/compact` 를 보낸 시각(CLI 세션 UUID 키). 파생이라 저장 ❌((I)(b)). `transcriptSeenBySession` 과 같은 상한(세션 키는 무한히 자란다). */
  private compactSentBySession = new Map<string, number>();

  /**
   * §5.26 (L) ② · (P) ② — 계보 한 칸의 대화록: 원본 → 금고 미러. 둘 다 없으면 경로 없이 돌려준다("이 구간 기록 없음").
   * 경로는 서버가 아는 값(탭 계보 칸·프로젝트 폴더)으로만 짓는다 — 요청이 준 경로를 받지 않는다.
   */
  locateTranscript(projectName: string, sid: string, given?: string): { sessionId: string; path?: string; bytes?: number; mirrored?: boolean } {
    const projectPath = this.graph.getProjectByName(projectName)?.path;
    const hint = given || (projectPath ? getSessionJsonlPath(projectPath, sid) : undefined);
    const own = hint ? fileSize(hint) : null;
    if (hint && own !== null) return { sessionId: sid, path: hint, bytes: own };
    const m = this.insuranceVault.mirrorFile(projectName, sid);
    const mb = m ? fileSize(m) : null;
    if (m && mb !== null) return { sessionId: sid, path: m, bytes: mb, mirrored: true };
    return { sessionId: sid };
  }

  /** 이 인스턴스가 그 프로젝트를 들고 있나(장부 위임이 프로젝트 이름으로 임자를 고른다). */
  ownsProjectName(projectName: string): boolean {
    return Boolean(this.graph.getProjectByName(projectName));
  }

  /**
   * (K) ① 그 CLI 세션의 계보 키 — 살아 있는·닫아 둔 탭이 그 세션(또는 지나온 계보)을 들면 그 탭의 키, 탭이 사라졌으면 색인에서, 그래도 없으면 세션 UUID.
   * 탭 id 와 CLI UUID 는 namespace 가 달라 서로 견주지 않는다(§5.26 (I)(c)).
   */
  ledgerLineageForSession(projectName: string, claudeSessionId: string, subAgentIdHint?: string): string {
    const sub = (subAgentIdHint ? subAgentManager.getSub(subAgentIdHint) : undefined)
      ?? subAgentManager.findSubBySessionId(claudeSessionId)
      ?? findSubInLineage(claudeSessionId);
    if (sub) return resolveLedgerLineage(sub, claudeSessionId);
    return this.insuranceService.sessionLedger.findLineage(projectName, claudeSessionId, subAgentIdHint) ?? claudeSessionId;
  }

  recordLedgerEntry(input: SessionLedgerRecordInput, now?: number): SessionLedgerRecordResult {
    const out = this.insuranceService.recordSessionLedger(input, now);
    if (out.ok && !out.duplicate) this.graph.bumpMutationVersion();
    return out;
  }

  editSessionLedger(input: SessionLedgerEditInput): SessionLedgerRecordResult {
    const out = this.insuranceService.editSessionLedger(input);
    if (out.ok) this.graph.bumpMutationVersion();
    return out;
  }

  /** 화면용 — 그 계보의 색인과 접은 줄 전부. 모르는 계보면 `null`. */
  getSessionLedger(projectName: string, lineageId: string): { index: SessionLedgerIndex; entries: SessionLedgerEntry[] } | null {
    const index = this.insuranceService.sessionLedger.index(projectName, lineageId);
    if (!index) return null;
    return { index, entries: this.insuranceService.sessionLedger.list(projectName, lineageId) };
  }

  /**
   * (K-e) 장부 조각 — 목표 줄은 그 순간 읽는다(ⓒ 복사 ❌). 파일이 없는 계보·빈 장부는 빈 문자열.
   * `recallLine` 은 되찾기 창구를 받는 세션에만, `transcriptPath` 는 받지 못하는 세션(훅·CMD)에만 준다.
   */
  buildSessionLedgerBlock(projectName: string, lineageId: string, opts: {
    agentId?: string; subAgentId?: string; recallLine?: string; transcriptPath?: string; mode?: 'compact' | 'carry';
  } = {}): string {
    const index = this.insuranceService.sessionLedger.index(projectName, lineageId);
    if (!index || index.missing) return '';
    const goal = opts.subAgentId || opts.agentId ? this.graph.compaction.pickSessionGoal(opts.agentId, opts.subAgentId) : undefined;
    const left = goal?.steps?.filter((s) => s.status !== 'done').length ?? 0;
    const goalLine = goal?.status === 'active' && goal.text?.trim()
      ? `${goal.text.trim()}${left > 0 ? ` (남은 단계 ${left})` : ''}`
      : undefined;
    return buildLedgerBrief({
      entries: this.insuranceService.sessionLedger.list(projectName, lineageId),
      retired: index.retired,
      ...(goalLine ? { goalLine } : {}),
      ...(opts.recallLine ? { recallLine: opts.recallLine } : {}),
      ...(opts.transcriptPath ? { transcriptPath: opts.transcriptPath } : {}),
      ...(opts.mode ? { mode: opts.mode } : {}),
    });
  }

  /** §5.26 (C) ② — 덮기 직전 사본. `PreToolUse` 에서만 — 사후면 되돌릴 것이 없다. */
  recordFilePreimage(input: PreimageRecordInput): FilePreimage | null {
    try {
      const rec = this.insuranceService.recordPreimage(input);
      if (rec) this.graph.bumpMutationVersion();
      return rec;
    } catch (err) {
      logger.debug('[insurance] preimage skipped', err);
      return null;
    }
  }

  /** §5.26 (C) — 사본으로 되돌린다. **사용자가 눌렀을 때만** 부른다(자동 복구 ❌ — §5.26 (J)). */
  restoreInsuranceFile(projectName: string, id: string): { ok: boolean; undoId?: string } {
    const out = this.insuranceService.restorePreimage(projectName, id);
    if (out.ok) this.graph.bumpMutationVersion();
    return out;
  }

  /** §7.23 — 원장 전문(팝업용) + 파생 두 축. 부활 목록은 디스크를 훑어 여기서만 만든다(`getSnapshot` 에 실으면 매 프레임 그 비용을 낸다). */
  getInsuranceLedger(projectName: string): ProjectInsuranceLedger | undefined {
    const led = this.insuranceService.full(projectName);
    if (!led) return undefined;
    const watch = this.compactWatchCache.filter(
      (w) => this.graph.projectNameForWatch(w) === projectName,
    );
    const resurrectable = this.listResurrectable(projectName);
    return {
      ...led,
      ...(watch.length > 0 ? { watch } : {}),
      ...(resurrectable.length > 0 ? { resurrectable } : {}),
    };
  }

  /** §5.26 (C) — 미리보기용 사본 한 건 + 그 바이트. */
  readInsuranceBlob(projectName: string, id: string): { preimage: FilePreimage; text: string | null } | null {
    const preimage = this.insuranceService.getPreimage(projectName, id);
    if (!preimage) return null;
    const buf = preimage.sha256 ? this.insuranceVault.readBlob(projectName, preimage.sha256) : null;
    // 저장고는 바이트를 들고, 미리보기(§7.23 `[미리보기]`)는 글자를 쓴다 — 푸는 자리는 여기 하나다.
    const text = buf ? buf.toString('utf8') : null;
    return { preimage, text };
  }

  /** §3.2.3 — 부팅 정리와 보존 설정 변경 두 자리에서 부른다(주기 스윕은 없다 — 부팅 호출이 빠지면 만료·고아 회수가 안 돈다). 도는 중 회수는 `trimMarkers`/`trimPreimages` 몫. */
  async applyInsuranceRetention(now: number = Date.now()): Promise<boolean> {
    const changed = await this.insuranceService.applyRetention(now);
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }

  /**
   * §3.2.3 규칙 2 — 살아 있는 세션은 나이와 무관하게 남긴다(이 배선이 없으면 `liveSessions` 가 `undefined` 라 규칙이 죽는다).
   * CLI 세션 UUID 로 센다(`subAgentId` 와 섞지 마라 — §5.26 (I)(c)). 닫아 둔 탭도 산 것으로 — 아니면 "다시 열기"가 빈 화면이 된다.
   */
  private liveInsuranceSessions(): ReadonlySet<string> {
    const live = new Set<string>();
    const subsByAgent = subAgentManager.getSnapshot();
    const archived = subAgentManager.getArchiveSnapshot();
    for (const [sessionId, agent] of this.graph.agents) {
      if (agent.trashed) continue;
      live.add(sessionId);
      for (const sub of subsByAgent[agent.id] ?? []) if (sub.sessionId) live.add(sub.sessionId);
      for (const sub of archived[agent.id] ?? []) if (sub.sessionId) live.add(sub.sessionId);
    }
    // §5.26 (P) ④ — 탭이 교대로 지나온 옛 세션도 산 것이다(그 미러·마커가 되찾기의 재료다).
    for (const sid of tabLineageSessionIds()) live.add(sid);
    return live;
  }

  /** 원장이 태어나는 자리에서 규칙 2 를 물려 준다 — 배선을 만드는 자리 옆에 둔다(잊히지 않게). */
  private wireInsuranceLedger(svc: InsuranceLedgerService): InsuranceLedgerService {
    svc.liveSessions = () => this.liveInsuranceSessions();
    svc.sessionLedger.liveLineages = () => this.liveLedgerLineages();
    return svc;
  }

  /** §5.26 (K-d) — 나이·계보 수 캡이 밀지 않는 계보: 살아 있는·닫아 둔 탭의 키 + 화면에 뜬 훅 세션 UUID. */
  private liveLedgerLineages(): ReadonlySet<string> {
    const live = new Set<string>(this.liveInsuranceSessions());
    for (const group of [subAgentManager.getSnapshot(), subAgentManager.getArchiveSnapshot()]) {
      for (const list of Object.values(group)) {
        for (const sub of list) live.add(resolveLedgerLineage(sub, sub.sessionId ?? ''));
      }
    }
    return live;
  }

  /** §5.26 (F) 4단계 — 자동압축이 안 돌고 있는가. 모델 없이 숫자 비교 셋이 다 맞아야 말하고, 자동 조치는 하지 않는다. */
  getCompactWatch(now: number = Date.now(), isPending: (subAgentId: string) => boolean = () => false): CompactWatchState[] {
    const inputs: CompactWatchInput[] = [];
    /*
     * §5.26 (F) 판정은 세션 단위다 — 버블만 돌면 커스텀 에이전트의 세션 탭이 감시 밖이고 버블 등급이 탭 전부에 같은 색으로 뜬다.
     * 세션 탭도 각자 판정한다(근거는 sub 게이지와 같은 `readContextInfo(부모 cwd, sub.sessionId)`).
     */
    const subsByAgent = subAgentManager.getSnapshot();
    const seen = new Set<string>(); // 같은 세션을 두 번 판정하지 않는다(버블 세션 = sub 세션인 경우)
    for (const [sessionId, agent] of this.graph.agents) {
      if (agent.trashed) continue;
      const cwd = this.graph.sessionCwds.get(sessionId);
      if (!cwd) continue;
      const subs = subsByAgent[agent.id] ?? [];
      const canSendCompact = canSendCompactTo(agent, this.graph.getAgentConfig(agent.id));
      // ① 버블 자신의 세션(훅 버블은 이것 하나뿐이다). 같은 세션을 탭이 들고 있으면 ② 가 맡는다 — 탭 id 가 있어야 압축을 보낼 수 있다.
      if (!seen.has(sessionId) && !subs.some((sub) => sub.sessionId === sessionId)) {
        seen.add(sessionId);
        const input = this.buildCompactWatchInput(sessionId, cwd, {
          ...(agent.id ? { agentId: agent.id } : {}),
          canSendCompact: false,
          running: agent.status === 'active' || agent.status === 'idle',
        });
        if (input) inputs.push(input);
      }
      // ② 그 버블의 세션 탭들 — 상태바가 실제로 그리는 주어다.
      for (const sub of subs) {
        if (!sub.sessionId || seen.has(sub.sessionId)) continue;
        seen.add(sub.sessionId);
        const input = this.buildCompactWatchInput(sub.sessionId, cwd, {
          agentId: agent.id,
          subAgentId: sub.id,
          // 도는 중에도 받는다 — 요청은 예약이고 턴이 끝난 뒤에 접는다.
          canSendCompact,
          // "아직 일하는 중"은 **그 탭의** 상태로 본다 — 부모 버블 상태는 형제 중 하나만 돌아도 `active` 라, 그것으로 재면 멈춰 선 탭까지 벽으로 가는 중이 된다.
          running: sub.status === 'active' || sub.status === 'idle',
        });
        if (input) inputs.push(input);
      }
    }
    // §3.2.4 G축 — 세션 키는 무제한으로 자라면 안 된다.
    capMapSize(this.transcriptSeenBySession, SESSION_KEYED_MAP_MAX);
    capMapSize(this.compactSentBySession, SESSION_KEYED_MAP_MAX);
    return judgeCompactWatchAll(inputs, now).map((state) => (
      state.subAgentId && isPending(state.subAgentId) ? { ...state, compactPending: true } : state
    ));
  }

  /** §5.26 (F) — 증거만 모은다(판정은 `compactWatch.ts`). `contextMax` 를 모르면 `null` — 고장으로 넘겨짚지 않는다. */
  private buildCompactWatchInput(
    sessionId: string,
    cwd: string,
    owner: Pick<CompactWatchInput, 'canSendCompact' | 'running'>
      & { agentId?: string; subAgentId?: string },
  ): CompactWatchInput | null {
    // §9 (D) — 5초마다 세션 전부를 도는 자리라 지난 답을 본다(읽기는 워커).
    const ctx = peekContextInfo(cwd, sessionId);
    if (!ctx?.contextMax) return null; // 눈금을 모르면 넘겨짚지 않는다
    // §5.26 (F)(b) — 우리가 보낸 시각(있으면).
    const sentAt = this.compactSentBySession.get(sessionId);
    const marker = this.insuranceService.findLatestMarker(sessionId);
    // 성장 폭의 기준선: 마커가 있으면 그 마커, 없으면 **직전 회차에 본 크기**.
    const nowBytes = marker
      ? this.graph.fileFacts.get(marker.transcriptPath)?.size ?? null
      : peekTranscriptBytes(cwd, sessionId);
    let grown: number | undefined;
    if (nowBytes !== null) {
      const baseline = marker ? marker.transcriptBytes : this.transcriptSeenBySession.get(sessionId);
      // 첫 관측에는 기준선이 없다 — 이번 회차에 적어 두고 **다음 회차부터** 판정한다
      //   (`0` 을 기준선으로 삼으면 처음 본 세션이 전부 "자라는 중"이 된다).
      if (baseline !== undefined) grown = Math.max(0, nowBytes - baseline);
      if (!marker) this.transcriptSeenBySession.set(sessionId, nowBytes);
    }
    // §5.26 (F)(a) — CLI 가 답한 창이 먼저, 없으면 설정(이 에이전트 → 공통). `auto` 면 비워 두어 판정이 기본 창을 짐작한다.
    const measured = owner.subAgentId ? subAgentManager.getAutoCompact(owner.subAgentId) : undefined;
    const configured = !measured && ctx.modelName ? claudeAutoCompactService.resolve(
      ctx.modelName, cwd, owner.agentId ? this.graph.getAgentConfig(owner.agentId)?.autoCompactOwn : undefined,
    ) : undefined;
    const compactWindow = measured?.window
      ?? (configured && configured.window !== 'auto' ? Math.min(configured.window, ctx.contextMax) : undefined);
    return {
      sessionId,
      ...(compactWindow !== undefined ? { autoCompactWindow: compactWindow } : {}),
      ...((measured ?? configured)?.enabled === false ? { autoCompactOff: true } : {}),
      ...(owner.agentId ? { agentId: owner.agentId } : {}),
      ...(owner.subAgentId ? { subAgentId: owner.subAgentId } : {}),
      contextUsed: ctx.contextUsed,
      contextMax: ctx.contextMax,
      ...(ctx.firstContextUsed > 0 ? { startupFloor: ctx.firstContextUsed } : {}),
      ...(marker ? { lastCompactAt: marker.at } : {}),
      ...(grown !== undefined ? { grownBytes: grown } : {}),
      ...(sentAt !== undefined ? { compactSentAt: sentAt } : {}),
      canSendCompact: owner.canSendCompact,
      running: owner.running,
    };
  }

  /**
   * §5.26 (F)(b) — `/compact` 를 보낸 시각. 도착(`PreCompact`)이 없으면 그것이 `rejected` 의 유일한 증거다(CLI 는 거절을 `is_error: false` 로 준다).
   * ⚠ 키는 CLI 세션 UUID(`subAgentId` 아님).
   */
  markCompactSent(sessionId: string, at: number = Date.now()): void {
    if (!sessionId) return;
    this.compactSentBySession.set(sessionId, at);
  }

  /** §5.26 (G) 5단계 — 되살릴 수 있는 세션(디스크 기록만 있고 버블이 없는 것). 손잡이지 알림이 아니다 — 자동으로 되살리지 않고(§5.26 (J)) 사실만 적는다. */
  listResurrectable(projectName?: string, limit: number = INSURANCE_LIST_PAGE_SIZE): ResurrectableSession[] {
    const out: ResurrectableSession[] = [];
    const targets = projectName
      ? [this.graph.getProjectByName(projectName)].filter((i): i is ProjectInfo => !!i)
      : [...this.graph.projects.values()];
    // §5.26 (P) ④ — 살아 있거나 닫아 둔 탭이 교대로 넘긴 세션은 죽은 것이 아니다(되살리면 한 대화를 두 탭이 민다).
    const handedOver = tabLineageSessionIds();

    for (const info of targets) {
      if (!info.path) continue;
      let entries: { sessionId: string; jsonlPath: string }[];
      try {
        entries = listJsonlSessionIds(info.path);
      } catch {
        continue; // 그 프로젝트의 기록 폴더를 못 읽는다 — 없는 목록을 지어내지 않는다
      }
      for (const e of entries) {
        if (this.graph.agents.has(e.sessionId)) continue; // 살아 있는 버블 = 되살릴 것이 아니다
        if (handedOver.has(e.sessionId)) continue;
        const size = fileSize(e.jsonlPath);
        const mtime = fileMtime(e.jsonlPath);
        if (size === null || size === 0) continue; // 빈 기록은 되살려도 아무것도 없다
        // §7.23 — 그 대화가 **무엇에 대한 것이었나**. 못 읽으면 붙이지 않는다(화면이 id 앞자리로
        //   물러선다) — 없는 제목을 지어내지 않는다. 읽는 것은 파일 앞 32KB 뿐이다.
        const title = readSessionTitle(e.jsonlPath);
        out.push({
          sessionId: e.sessionId,
          projectName: info.name,
          cwd: info.path,
          ...(title ? { label: title } : {}),
          lastActivityAt: mtime ?? 0,
          transcriptBytes: size,
          // 원본이 살아 있으니 미러만 남은 경우가 아니다(미러만 남은 것은 아래에서 더한다).
          mirroredOnly: false,
          // 너무 크면 `--resume` 이 문맥을 다 못 싣고 시작한다 — 그럴 수 있다고 **미리 말한다**.
          resumeRisky: size >= INSURANCE_RESUME_RISK_BYTES,
        });
      }
    }

    // 원본은 지워지고 사본만 남은 것. ⚠ 스냅샷(최근 30건)이 아니라 전문(`full`)을 훑는다 — 사본만 남은 오래된 세션이 그 밖에 있다.
    for (const name of this.insuranceService.projects()) {
      if (projectName && name !== projectName) continue;
      const led = this.insuranceService.full(name);
      if (!led) continue;
      for (const m of led.markers) {
        if (!m.mirrored) continue;
        if (this.graph.agents.has(m.sessionId)) continue;
        if (handedOver.has(m.sessionId)) continue;
        if (out.some((r) => r.sessionId === m.sessionId)) continue;
        if (fileSize(m.transcriptPath) !== null) continue; // 원본이 아직 있다 — 위에서 이미 잡혔다
        // 원본이 사라진 줄 — 제목은 **미러**에서 읽는다(원본 자리를 봐야 소용이 없다).
        //   미러도 못 읽으면 마커가 그때 적어 둔 세션 목표를 쓴다. 둘 다 없으면 안 붙인다.
        const mirrorPath = this.insuranceVault.mirrorFile(name, m.sessionId);
        const title = (mirrorPath ? readSessionTitle(mirrorPath) : undefined)
          ?? (m.workingSet.goal?.trim() || undefined);
        out.push({
          sessionId: m.sessionId,
          projectName: name,
          ...(m.agentId ? { agentId: m.agentId } : {}),
          ...(m.subAgentId ? { subAgentId: m.subAgentId } : {}),
          ...(title ? { label: title } : {}),
          cwd: this.graph.getProjectByName(name)?.path ?? '',
          lastActivityAt: m.at,
          transcriptBytes: m.transcriptBytes,
          // ⚠ 사본만 남았다는 뜻이다. `--resume` 은 **원본 자리를 보므로** 그대로는 이어붙지 않는다 —
          //   화면이 이 칸을 근거로 "사본 보기"만 내주고 이어붙이기 손잡이는 감춘다.
          mirroredOnly: true,
          resumeRisky: true,
        });
      }
    }

    out.sort((a, b) => b.lastActivityAt - a.lastActivityAt);
    return out.slice(0, Math.max(1, limit));
  }

  /**
   * §5.26 (G) `fresh` — 끊긴 세션에 대해 금고가 아는 것(마지막 압축 작업셋·기록 위치·제목). 하나도 모르면 `null`.
   * 기록 위치는 실제로 있는 파일만 — 원본(마커가 적은 자리 → 프로젝트 기록 폴더) 다음에 금고 미러. 없는 경로를 주면 에이전트가 헛걸음한다.
   */
  freshResurrectSource(sessionId: string): FreshResurrectSource | null {
    const marker = this.insuranceService.findLatestMarker(sessionId);
    let transcriptPath: string | undefined;
    if (marker && fileSize(marker.transcriptPath) !== null) transcriptPath = marker.transcriptPath;
    if (!transcriptPath) {
      for (const info of this.graph.projects.values()) {
        if (!info.path) continue;
        const p = getSessionJsonlPath(info.path, sessionId);
        if (fileSize(p) !== null) { transcriptPath = p; break; }
      }
    }
    if (!transcriptPath && marker) transcriptPath = this.insuranceVault.mirrorFile(marker.projectName, sessionId) ?? undefined;
    // §5.26 (K-e) — 끊긴 세션의 장부도 새 세션 첫 턴에 그대로 넘긴다(압축 요약과 달리 원문).
    let ledgerBlock = '';
    const ledgerProject = marker?.projectName
      ?? [...this.graph.projects.values()].map((p) => p.name)
        .find((n) => this.insuranceService.sessionLedger.findLineage(n, sessionId) !== undefined);
    if (ledgerProject) {
      const lineage = this.ledgerLineageForSession(ledgerProject, sessionId, marker?.subAgentId);
      ledgerBlock = this.buildSessionLedgerBlock(ledgerProject, lineage, {
        ...(marker?.subAgentId ? { subAgentId: marker.subAgentId } : {}),
        mode: 'carry',
      });
    }
    if (!marker && !transcriptPath && !ledgerBlock) return null;
    const title = (transcriptPath ? readSessionTitle(transcriptPath) : undefined)
      ?? (marker?.workingSet.goal?.trim() || undefined);
    return {
      ...(title ? { title } : {}),
      ...(transcriptPath ? { transcriptPath } : {}),
      ...(marker ? { workingSet: marker.workingSet } : {}),
      ...(ledgerBlock ? { ledgerBlock } : {}),
    };
  }

  /** §5.26 (F) — 5초 대조 루프가 부른다(새 타이머 ❌). 등급이나 손잡이 상태가 바뀌었을 때만 `true`. */
  refreshCompactWatch(now: number = Date.now(), isPending?: (subAgentId: string) => boolean): boolean {
    const next = this.getCompactWatch(now, isPending);
    const same = next.length === this.compactWatchCache.length
      && next.every((s, i) => {
        const prev = this.compactWatchCache[i];
        return prev?.sessionId === s.sessionId && prev.level === s.level
          && prev.canSendCompact === s.canSendCompact && !!prev.compactPending === !!s.compactPending;
      });
    if (same) return false;
    this.compactWatchCache = next;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 원장에 감시 축을 얹는다. ⚠ 감시에 걸린 프로젝트엔 원장이 아직 없을 수 있다(압축이 한 번도 안 돈 게 바로 그 경고) — 빈 원장을 지어 싣는다. 거르면 경고가 화면에 못 닿는다. */
  attachInsuranceDerived(ledgers: ProjectInsuranceLedger[]): ProjectInsuranceLedger[] {
    if (this.compactWatchCache.length === 0) return ledgers;
    const byProject = new Map<string, CompactWatchState[]>();
    for (const w of this.compactWatchCache) {
      const name = this.graph.projectNameForWatch(w);
      if (!name) continue;
      const list = byProject.get(name);
      if (list) list.push(w);
      else byProject.set(name, [w]);
    }
    if (byProject.size === 0) return ledgers;

    const out = ledgers.map((led) => {
      const watch = byProject.get(led.projectName);
      if (!watch) return led;
      byProject.delete(led.projectName);
      return { ...led, watch };
    });
    for (const [projectName, watch] of byProject) {
      out.push({
        projectName,
        markers: [],
        preimages: [],
        counts: { markers: 0, preimages: 0, vaultBytes: 0, failedCompacts: 0, restorable: 0 },
        watch,
        updatedAt: Date.now(),
      });
    }
    return out;
  }
}
