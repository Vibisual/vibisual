/** 대화 압축의 기록 — 마커 · 되짚기 · 이어받을 브리핑 · 교대 재료(§5.26). */
import type { ToolDurationEntry, CompactCount, SessionGoal } from '@vibisual/shared';
import { capMapSize, capSetSize, SESSION_KEYED_MAP_MAX } from '@vibisual/shared';
import type { CompactMarker, CompactWorkingSet, SessionLineageHop } from '@vibisual/shared';
import {
  INSURANCE_COMPACT_TIMEOUT_MS,
  INSURANCE_COMPACT_VERDICT_MS,
  INSURANCE_SCAN_BUDGET_BYTES,
  INSURANCE_RESUME_SHORTFALL_RATIO,
  INSURANCE_SUMMARY_SCAN_MAX_BYTES,
  INSURANCE_TAIL_MAX_CHARS,
  INSURANCE_WORKING_SET_MAX,
} from '@vibisual/shared';
import { fileSize, readTail } from '../insuranceVault.js';
import { capWorkingSet } from '../insuranceLedger.js';
import type { CompactRecordInput } from '../insuranceLedger.js';
import { diffAgainstSummary, emptyNotCarried, emptyWorkingSet, hasNotCarried, readSummaryLine, scanCompactChunk, scanRolloverTail, type RolloverSource } from '../compactDiff.js';
import { readContextInfo, getSessionJsonlPath } from '../sessionDiscovery.js';
import { logger } from '../../logger.js';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

interface CompactScanState {
  /** 다음에 읽기 시작할 바이트. 마커의 `transcriptBytes` 에서 출발한다. */
  cursor: number;
  /** `compact_boundary` 를 봤다 = 압축이 실제로 일어났다는 파일 증거. */
  boundarySeen: boolean;
  /** 지금까지 지나친 경계의 **개수**. 둘째를 만나면 커서가 다음 압축으로 넘어간 것이다. */
  boundaryCount: number;
  /** 직전 줄이 경계였나. 표식 없는 판본의 요약은 그 다음 한 줄에만 앉는다. */
  justAfterBoundary: boolean;
  /** 그 증거를 **우리가 본** 시각. 요약을 더 기다릴 유예는 여기서부터 센다. */
  boundaryAt?: number;
  /** 요약 레코드 본문. 이것이 있어야 (D) 대조가 성립한다. */
  summaryText?: string;
  /** 요약 **레코드 한 줄**의 크기. 자란 구간 전체가 아니다(첨부가 섞여 있다). */
  summaryBytes: number;
  /** 요약 줄의 대화록 바이트 위치 — §5.26 (P) 교대가 그 한 줄만 다시 읽는다. */
  summaryOffset?: number;
  /** 이번 스윕에서 파일 끝까지 봤나. 결론은 **다 보고 나서만** 낸다. */
  atEof: boolean;
}

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type CompactionRecordsHost = Pick<
  ProjectGraph,
  | 'bumpMutationVersion' | 'agents' | 'nodeAgentRefs' | 'nodes' | 'resolveAbsolutePath' | 'fileHistory'
  | 'commandQueuesRef' | 'goals' | 'projectNameForSession' | 'sessionCwds' | 'insurance' | 'getProjectByName'
  | 'buildSessionLedgerBlock' | 'locateTranscript' | 'memoSlice'
>;

export class CompactionRecords {
  constructor(private readonly graph: CompactionRecordsHost) {}

  /** §5.26 (D) — 마커별 스캔 커서. 새로 붙은 바이트만 훑는다. 영속화 ❌(파생). */
  private readonly compactScans = new Map<string, CompactScanState>();
  /**
   * §5.26 (D) — 되짚기를 끝낸 마커 — 요약을 찾음·둘째 경계를 지남(그 뒤 요약은 다음 마커 것)·트랜스크립트가 사라짐일 때만 넣는다.
   * "끝까지 읽었다"로 넣지 마라(증거가 늦게 오는 것이 이 절의 결함이다). 예산이 모자라 못 본 마커도 안 넣는다(다음 스윕이 잇는다).
   */
  private readonly compactRechecked = new Set<string>();
  /** §5.26 (B) — 세션별 팀원 이름. 압축이 팀 구성을 지워도 남도록 훅이 지날 때마다 합집합으로 모은다(§3.6-1). 영속 ❌ — 마커에 박혀 나가면 그게 정본이다. */
  private teammatesBySession = new Map<string, Set<string>>();

  /** §4 — 에이전트(session)별 도구 실행 시간 ring buffer(최근 5건). 영속화 ❌. */
  recentToolDurations = new VersionedMap<string, ToolDurationEntry[]>();
  /** §4 — 에이전트(session)별 컨텍스트 컴팩션 카운트 + 마지막 시각. ProjectCheckpoint 영속. */
  compactCounts = new VersionedMap<string, CompactCount>();

  /** §4 — PostToolUse `duration_ms`, 에이전트별 최근 5건. */
  recordToolDuration(sessionId: string, tool: string, durationMs: number): void {
    this.graph.bumpMutationVersion();
    if (!this.graph.agents.has(sessionId)) return;
    if (!Number.isFinite(durationMs) || durationMs < 0) return;
    const arr = this.recentToolDurations.get(sessionId) ?? [];
    arr.unshift({ ts: Date.now(), tool, durationMs });
    if (arr.length > 5) arr.length = 5;
    this.recentToolDurations.set(sessionId, arr);
    // §3.2.4 F축 — 세션당 5건 캡은 있었으나 세션 키가 무제한이었다. 소요시간 표시용이라 안전.
    capMapSize(this.recentToolDurations, SESSION_KEYED_MAP_MAX);
  }

  /** §4 — PreCompact 카운터(영속 대상). */
  recordCompact(sessionId: string): void {
    this.graph.bumpMutationVersion();
    if (!this.graph.agents.has(sessionId)) return;
    const prev = this.compactCounts.get(sessionId);
    this.compactCounts.set(sessionId, {
      count: (prev?.count ?? 0) + 1,
      lastAt: Date.now(),
    });
  }

  // ─── §5.26 — 컨텍스트 보험 ───

  /** §5.26 (B) — 이 세션의 팀원 이름(합집합, 지우지 않는다). 훅 판본마다 자리가 달라 호출부가 넓게 긁는다(§3.6-1) — 압축이 지우고 늦게 알아채는 축이라 넉넉히 담는다. */
  noteTeammates(sessionId: string, names: readonly string[]): void {
    if (!sessionId || names.length === 0) return;
    let set = this.teammatesBySession.get(sessionId);
    if (!set) { set = new Set(); this.teammatesBySession.set(sessionId, set); }
    for (const raw of names) {
      const name = String(raw ?? '').trim();
      if (!name || name.length > 120) continue;
      if (set.size >= INSURANCE_WORKING_SET_MAX) break;
      set.add(name);
    }
    // §3.2.4 G축 — 세션 키는 무제한으로 자라면 안 된다(다른 세션 키 맵과 같은 상한).
    capMapSize(this.teammatesBySession, SESSION_KEYED_MAP_MAX);
  }

  /** §5.26 (B) — 압축 직전 작업셋. 이미 그래프에 있는 것만 담는다 — 훅이 기다리는 자리라 디스크를 훑으면 압축이 늦어진다. 그래프가 모르는 축은 호출부가 `extra` 로 준다. */
  buildCompactWorkingSet(
    sessionId: string,
    extra?: Partial<CompactWorkingSet> & { subAgentId?: string },
  ): CompactWorkingSet {
    const ws = emptyWorkingSet();
    const agent = this.graph.agents.get(sessionId);
    const agentId = agent?.id;

    if (agentId) {
      // 이 에이전트가 붙잡고 있는 파일 노드 — 최근에 움직인 것부터.
      const touched: { key: string; at: number }[] = [];
      for (const [key, refs] of this.graph.nodeAgentRefs) {
        if (!refs.has(agentId)) continue;
        const node = this.graph.nodes.get(key);
        if (!node || node.bubbleType !== 'file') continue;
        touched.push({ key, at: node.lastActivity ?? 0 });
      }
      touched.sort((a, b) => b.at - a.at);
      for (const t of touched) {
        if (ws.openFiles.length >= INSURANCE_WORKING_SET_MAX) break;
        ws.openFiles.push(this.graph.resolveAbsolutePath(t.key) ?? t.key);
      }

      // ⚠ `FileEdit` 에는 agentId 가 없다. 그래서 "이 세션이 고친 파일"은 위 참조 집합과 편집
      //   이력의 **교집합**으로만 짚을 수 있다 — 그 이상은 그래프가 모르고, 모르는 것을 지어내지
      //   않는다(§5.26 (D) 의 `notCarried` 명명 규율과 같은 이유).
      const edited: { key: string; at: number }[] = [];
      for (const t of touched) {
        const list = this.graph.fileHistory.fileEdits.get(t.key);
        if (!list || list.length === 0) continue;
        edited.push({ key: t.key, at: list[0]?.timestamp ?? t.at }); // 리스트는 최신순(unshift)
      }
      edited.sort((a, b) => b.at - a.at);
      for (const e of edited) {
        if (ws.recentEdits.length >= INSURANCE_WORKING_SET_MAX) break;
        ws.recentEdits.push(this.graph.resolveAbsolutePath(e.key) ?? e.key);
      }
    }

    // 목표는 세션 탭(subAgentId) 축이다. 탭을 모르면 이 에이전트의 목표 중 가장 최근 것으로
    // 물러선다 — 압축은 목표 문장도 지우므로 "하나도 안 적는" 것보다 낫다.
    const goal = this.pickSessionGoal(agentId, extra?.subAgentId);
    if (goal?.text) ws.goal = goal.text;
    if (goal?.steps?.length) {
      ws.goalSteps = goal.steps
        .filter((s) => s.status !== 'done')
        .slice(0, INSURANCE_WORKING_SET_MAX)
        .map((s) => s.text);
    }

    ws.queuedCommands = this.graph.commandQueuesRef.get(sessionId)?.length ?? 0;
    ws.teammates = [...(this.teammatesBySession.get(sessionId) ?? [])];
    if (agent?.lastTool) ws.lastTool = agent.lastTool;

    // 호출부가 아는 축을 얹는다(그래프가 모르는 것만 — 위에서 채운 값을 덮지 않는다).
    if (extra?.runningTasks?.length) ws.runningTasks = [...extra.runningTasks].slice(0, INSURANCE_WORKING_SET_MAX);
    if (extra?.teammates?.length) {
      const merged = new Set([...ws.teammates, ...extra.teammates]);
      ws.teammates = [...merged].slice(0, INSURANCE_WORKING_SET_MAX);
    }
    if (extra?.lastTool) ws.lastTool = extra.lastTool;
    if (extra?.lastAssistantTail) ws.lastAssistantTail = extra.lastAssistantTail.slice(-INSURANCE_TAIL_MAX_CHARS);
    if (extra?.goal && !ws.goal) ws.goal = extra.goal;
    if (extra?.goalSteps?.length && ws.goalSteps.length === 0) {
      ws.goalSteps = [...extra.goalSteps].slice(0, INSURANCE_WORKING_SET_MAX);
    }

    return capWorkingSet(ws);
  }

  /** 이 세션(탭)의 목표 — 탭을 알면 그것, 모르면 이 에이전트의 가장 최근 활성 목표. */
  pickSessionGoal(agentId: string | undefined, subAgentId?: string): SessionGoal | undefined {
    if (subAgentId) {
      const direct = this.graph.goals.sessionGoals.get(subAgentId);
      if (direct) return direct;
    }
    if (!agentId) return undefined;
    let best: SessionGoal | undefined;
    let bestAt = -1;
    for (const g of this.graph.goals.sessionGoals.values()) {
      if (g.agentId !== agentId || g.status !== 'active') continue;
      const at = g.history[g.history.length - 1]?.at ?? 0;
      if (at >= bestAt) { bestAt = at; best = g; }
    }
    return best;
  }

  /**
   * §5.26 (B) 1단계 — `PreCompact` 를 원장에 앉힌다. 훅을 붙잡지 않게 디스크는 `statSync`·앞부분 해시뿐, 미러 복사는 응답 뒤 `mirrorCompactMarker()` 로.
   * `sessionId` = 그래프 키(훅 세션 키), `claudeSessionId` = 마커 신원(CLI UUID) — 우리가 띄운 세션은 둘이 다르다(§5.26 (E)).
   */
  recordCompactMarker(input: {
    sessionId: string;
    /** 소유자 태그 재작성 전의 CLI 세션 id. 버블 키로 세우면 형제 탭이 한 마커를 나눠 갖는다. */
    claudeSessionId?: string;
    transcriptPath?: string;
    trigger?: string;
    /** §7.23 `[지금 사본 뜨기]` — 압축이 아닌 손 사본. */
    snapshot?: boolean;
    subAgentId?: string;
    cwd?: string;
    model?: string;
    runningTasks?: string[];
    teammates?: string[];
    lastAssistantTail?: string;
  }): CompactMarker | null {
    try {
      const projectName = this.graph.projectNameForSession(input.sessionId, input.cwd);
      if (!projectName) return null; // 프로젝트를 모르면 저장고 자리도 없다
      const agent = this.graph.agents.get(input.sessionId);
      const cwd = input.cwd ?? this.graph.sessionCwds.get(input.sessionId) ?? '';
      const markerSessionId = input.claudeSessionId?.trim() || input.sessionId;
      // 훅이 준 경로가 정본이다. 없을 때만 세션 id 로 되짚는다(그쪽은 폴백이다).
      const transcriptPath = input.transcriptPath?.trim()
        || (cwd ? getSessionJsonlPath(cwd, markerSessionId) : '');
      if (!transcriptPath) return null;

      // 컨텍스트 눈금은 훅이 주지 않는다(claude-code#44790) — JSONL 에서 읽는 게 유일한 길이고,
      // 이 읽기는 증분 캐시가 받쳐 준다(`readContextInfo`).
      const ctx = cwd ? readContextInfo(cwd, markerSessionId) : null;

      const workingSet = this.buildCompactWorkingSet(input.sessionId, {
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
        ...(input.runningTasks ? { runningTasks: input.runningTasks } : {}),
        ...(input.teammates ? { teammates: input.teammates } : {}),
        ...(input.lastAssistantTail ? { lastAssistantTail: input.lastAssistantTail } : {}),
      });

      const rec: CompactRecordInput = {
        projectName,
        sessionId: markerSessionId,
        ...(agent?.id ? { agentId: agent.id } : {}),
        ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
        // 판본이 값을 안 주면 `auto` 로 본다 — 자동이 훨씬 흔하고, 틀려도 (F) 감시가 한 번 더 볼 뿐이다.
        trigger: input.trigger === 'manual' ? 'manual' : 'auto',
        ...(input.snapshot ? { snapshot: true } : {}),
        transcriptPath,
        ...(ctx?.contextUsed ? { contextUsed: ctx.contextUsed } : {}),
        ...(ctx?.contextMax ? { contextMax: ctx.contextMax } : {}),
        ...(input.model ?? ctx?.modelName ? { model: input.model ?? ctx?.modelName } : {}),
        workingSet,
      };
      const marker = this.graph.insurance.insuranceService.recordCompact(rec);
      if (marker) this.graph.bumpMutationVersion();
      return marker;
    } catch (err) {
      logger.debug('[insurance] recordCompactMarker skipped', err);
      return null;
    }
  }

  /** §5.26 (B) — 응답을 보낸 뒤에 부른다. JSONL 은 append-only 라 늦게 떠도 같은 바이트다. */
  mirrorCompactMarker(marker: CompactMarker): void {
    try {
      if (this.graph.insurance.insuranceService.mirrorFor(marker.id, marker.projectName)) this.graph.bumpMutationVersion();
    } catch (err) {
      logger.debug('[insurance] mirror skipped', err);
    }
  }

  /**
   * §5.26 (D) — `PostCompact` 는 표식만 남기고 대조는 스윕에 맡긴다(이때 요약이 아직 파일에 없을 수 있다).
   * 판정 주인으로 쓰지 마라 — 실측(2026-09-23) 마커 100건 중 14건에만 왔다. 스윕은 파일 증거(`compact_boundary` · `isCompactSummary`)가 먼저, 이건 보조 증거다.
   */
  notePostCompact(sessionId: string, now: number = Date.now()): boolean {
    const changed = this.graph.insurance.insuranceService.notePostCompact(sessionId, now);
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }

  /**
   * §5.26 (G) — 되살아난 세션에 문맥이 실렸는지 첫 턴에 잰다(#43696: `--resume` 이 성공 코드로 빈 문맥을 준다).
   * 첫 턴 입력이 죽기 전의 `INSURANCE_RESUME_SHORTFALL_RATIO` 에 못 미치면 (E) 브리핑 표식을 풀어 작업셋을 다시 싣는다(새 주입 통로 ❌).
   */
  sweepResumeChecks(now: number = Date.now()): boolean {
    let changed = false;
    for (const marker of this.graph.insurance.insuranceService.armedResumeChecks()) {
      try {
        const baseline = marker.contextUsed;
        if (!baseline) { // 기준이 없으면 판정하지 않는다(걸릴 때 걸렀지만 복원본은 뚫고 올 수 있다)
          if (this.graph.insurance.insuranceService.settleResumeCheck(marker.id, false, now)) changed = true;
          continue;
        }
        const cwd = this.graph.getProjectByName(marker.projectName)?.path
          ?? this.graph.sessionCwds.get(marker.sessionId);
        if (!cwd) continue;
        let ctx: ReturnType<typeof readContextInfo> = null;
        try { ctx = readContextInfo(cwd, marker.sessionId); } catch { ctx = null; }
        // 아직 한 턴도 안 돌았다 — 잴 것이 없으니 다음 회차에 다시 본다(표식은 그대로 둔다).
        if (!ctx?.contextUsed) continue;

        const shortfall = ctx.contextUsed < baseline * INSURANCE_RESUME_SHORTFALL_RATIO;
        /*
         * 되살렸는데 비었다 — 작업셋 전체를 "안 실린 것"으로 세워 (E) 브리핑이 나가게 한다. `failed` 는 적지 않는다(실패한 것은 되살리기다).
         * 결과가 이미 있어도 실을 것이 없으면 덮는다 — `summaryUnreadable` 은 `notCarried` 가 비어 그대로면 아무것도 못 싣는다(#43696).
         */
        if (shortfall && !hasNotCarried(marker.outcome?.notCarried ?? emptyNotCarried())) {
          this.graph.insurance.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
            carriedCount: 0,
          });
        }
        if (this.graph.insurance.insuranceService.settleResumeCheck(marker.id, shortfall, now)) changed = true;
      } catch (err) {
        logger.debug('[insurance] resume check skipped', err);
      }
    }
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }

  /** §5.26 (G) — 되살리기 직후 확인을 건다(라우트가 부른다). */
  armResumeCheck(sessionId: string, now: number = Date.now()): boolean {
    const armed = this.graph.insurance.insuranceService.armResumeCheck(sessionId, now);
    if (armed) this.graph.bumpMutationVersion();
    return armed;
  }

  /**
   * §5.26 (D) 2단계 — 파일 증거로만 가른다: ① 요약 레코드 → 대조 ② 경계(또는 완료 훅)만 → 유예 뒤 `summaryUnreadable` ③ 없음 → `INSURANCE_COMPACT_VERDICT_MS` 까지 미룬다.
   * ⚠ 자란 바이트를 요약으로 읽지 마라(`attachment` 실측 86KB 등이 섞여 1초 만에 실패로 굳는다).
   * ⚠ 유예를 줄이지 마라 — 실측 요약 도착 +2분·+9분·+28분, 3분 시한에선 실패 10건 중 7건이 오탐이었다.
   */
  sweepCompactOutcomes(now: number = Date.now()): boolean {
    let changed = false;
    // 한 스윕이 읽는 총량에 천장을 둔다. 마커별 상한만으로는 **마커 수 × 상한**이 되어
    // 10초마다 수십 MB 를 읽는다 — 예산이 떨어진 마커는 다음 스윕이 커서 그대로 이어 본다.
    let budget = INSURANCE_SCAN_BUDGET_BYTES;
    for (const marker of this.graph.insurance.insuranceService.pendingOutcomes()) {
      try {
        const size = fileSize(marker.transcriptPath);
        if (size === null) {
          // 파일이 사라졌다 — 요약을 볼 길이 없다. 시한이 지났으면 못 박는다.
          if (now - marker.at >= INSURANCE_COMPACT_VERDICT_MS) {
            changed = this.graph.insurance.insuranceService.attachOutcome(marker.projectName, marker.id, {
              at: now,
              summaryBytes: 0,
              // 빈 요약과 대조하면 곧 "하나도 안 실렸다" — 상한·모양이 정상 경로와 같아진다.
              notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
              carriedCount: 0,
              failed: 'transcript-gone',
            }) || changed;
            this.compactScans.delete(marker.id);
          }
          continue;
        }
        const scanned = this.advanceCompactScan(marker, size, budget, now);
        budget -= scanned.read;
        const state = scanned.state;

        // ① 요약 레코드를 봤다 — 유일한 정상 결론.
        if (state.summaryText !== undefined) {
          const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
          changed = this.graph.insurance.insuranceService.attachOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: state.summaryBytes,
            ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
            notCarried,
            carriedCount,
          }) || changed;
          this.compactScans.delete(marker.id);
          continue;
        }
        // 끝까지 못 봤으면 결론을 내지 않는다(예산이 떨어졌거나 꼬리가 반 줄이다).
        if (!state.atEof) continue;

        // ② 요약을 못 읽음 — `notCarried` 는 반드시 빈다(잃은 것을 모른다). 작업셋을 적으면 (E) 브리핑이 "다 잃었다"는 거짓을 보낸다.
        const evidenceAt = state.boundaryAt ?? marker.postCompactAt;
        if (evidenceAt !== undefined) {
          if (now - evidenceAt >= INSURANCE_COMPACT_TIMEOUT_MS) {
            changed = this.graph.insurance.insuranceService.attachOutcome(marker.projectName, marker.id, {
              at: now,
              summaryBytes: 0,
              notCarried: emptyNotCarried(),
              carriedCount: 0,
              summaryUnreadable: true,
            }) || changed;
            // 커서는 남긴다 — 이 줄은 곧 되짚기 대상이고, 지우면 자란 구간을 한 번 더 읽는다.
          }
          continue;
        }
        // ③ 증거가 하나도 없다 — 시한까지 미룬다. 압축이 진짜로 막힌 세션은 사용자가 손 쓸
        //    때까지 그대로 막혀 있으므로 **늦게 알려도 늦지 않다.**
        if (now - marker.at >= INSURANCE_COMPACT_VERDICT_MS) {
          changed = this.graph.insurance.insuranceService.attachOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: diffAgainstSummary(marker.workingSet, '').notCarried,
            carriedCount: 0,
            failed: 'no-summary',
          }) || changed;
          // 커서는 남긴다 — 이 줄은 곧 되짚기 대상이고, 지우면 자란 구간을 한 번 더 읽는다.
        }
      } catch (err) {
        logger.debug('[insurance] outcome sweep skipped', err);
      }
    }
    if (this.sweepCompactRechecks(now, budget)) changed = true;
    if (changed) this.graph.bumpMutationVersion();
    return changed;
  }

  /**
   * §5.26 (D) — 새로 붙은 바이트만큼, 온전한 줄까지만 민다(반 줄은 다음 스윕).
   * @param budget 남은 읽기 몫 — 읽은 바이트를 돌려줘 호출자가 깎는다.
   */
  private advanceCompactScan(
    marker: CompactMarker,
    size: number,
    budget: number,
    now: number,
  ): { state: CompactScanState; read: number } {
    let state = this.compactScans.get(marker.id);
    if (!state || state.cursor < marker.transcriptBytes) {
      // 커서가 마커보다 앞에 있으면 파일이 갈아치워진 것이다 — 마커 오프셋에서 다시 시작한다.
      state = {
        cursor: marker.transcriptBytes,
        boundarySeen: false,
        boundaryCount: 0,
        justAfterBoundary: false,
        summaryBytes: 0,
        atEof: false,
      };
      this.compactScans.set(marker.id, state);
      capMapSize(this.compactScans, SESSION_KEYED_MAP_MAX);
    }
    let read = 0;
    while (state.summaryText === undefined && state.cursor < size && read < budget) {
      const want = Math.min(INSURANCE_SUMMARY_SCAN_MAX_BYTES, size - state.cursor, budget - read);
      if (want <= 0) break;
      const chunk = readTail(marker.transcriptPath, state.cursor, want);
      if (!chunk) break; // 못 읽었다(사라졌거나 잠겼다) — 다음 스윕이 같은 자리에서 다시 본다
      read += Buffer.byteLength(chunk, 'utf8');
      const scan = scanCompactChunk(chunk, {
        boundaries: state.boundaryCount,
        justAfterBoundary: state.justAfterBoundary,
      });
      state.boundaryCount += scan.boundaries;
      state.justAfterBoundary = scan.justAfterBoundary;
      if (scan.boundarySeen && !state.boundarySeen) {
        state.boundarySeen = true;
        state.boundaryAt = now; // 붙은 시각이 아니라 **우리가 본 시각** — 유예는 여기서부터
      }
      if (scan.summaryText !== undefined) {
        state.summaryText = scan.summaryText;
        state.summaryBytes = scan.summaryBytes;
        // 커서를 밀기 전 — 조각은 지금 커서에서 시작했다.
        if (scan.summaryLineOffset !== undefined) state.summaryOffset = state.cursor + scan.summaryLineOffset;
      }
      if (scan.consumedBytes > 0) {
        state.cursor += scan.consumedBytes;
      } else if (want >= INSURANCE_SUMMARY_SCAN_MAX_BYTES) {
        // 한 줄이 창보다 길다(거대 첨부). 건너뛰지 않으면 커서가 영영 안 움직인다.
        state.cursor += want;
      } else {
        break; // 꼬리에 반 줄만 남았다
      }
    }
    state.atEof = state.cursor >= size;
    return { state, read };
  }

  /**
   * §5.26 (D) — 실패로 적은 줄을 늦게 온 증거로 되돌린다(짧은 시한의 실패는 대부분 오탐): 요약이 오면 `failed` 를 지워 갈아 적고, 경계만이면 판독 불가로.
   * 안 자라는 파일은 `fileSize` 한 번이라 계속 본다. 요약을 찾거나 두 번째 경계를 만나면(더 읽으면 남의 요약을 적는다) `compactRechecked` 로 닫는다.
   */
  private sweepCompactRechecks(now: number, budget: number): boolean {
    if (budget <= 0) return false;
    let changed = false;
    let left = budget;
    for (const marker of this.graph.insurance.insuranceService.recheckableOutcomes()) {
      if (left <= 0) break;
      if (this.compactRechecked.has(marker.id)) continue;
      try {
        const size = fileSize(marker.transcriptPath);
        if (size === null) {
          this.closeCompactRecheck(marker.id); // 파일이 없으면 되짚을 것도 없다
          continue;
        }
        const scanned = this.advanceCompactScan(marker, size, left, now);
        left -= scanned.read;
        const state = scanned.state;
        if (state.summaryText !== undefined) {
          const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
          // `failed` 를 **빼고** 적는다 — 남긴 채 성공으로 적으면 화면이 두 말을 한다.
          if (this.graph.insurance.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: state.summaryBytes,
            ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
            notCarried,
            carriedCount,
          })) changed = true;
          this.closeCompactRecheck(marker.id);
          continue;
        }
        // 경계는 뒤늦게 보였다 — 교착이 아니라 우리가 요약을 못 읽은 것이다. 문구도 색도 달라진다.
        // 한 번만 적힌다: 바꾸고 나면 `failed` 가 사라져 다음 스윕에는 이 가지로 안 온다.
        if (state.boundarySeen && marker.outcome?.failed === 'no-summary') {
          if (this.graph.insurance.insuranceService.replaceOutcome(marker.projectName, marker.id, {
            at: now,
            summaryBytes: 0,
            notCarried: emptyNotCarried(),
            carriedCount: 0,
            summaryUnreadable: true,
          })) changed = true;
        }
        // 둘째 경계를 지났으면 이 마커의 요약은 영영 안 온다 — 여기서 손을 뗀다.
        if (state.boundaryCount >= 2) this.closeCompactRecheck(marker.id);
      } catch (err) {
        logger.debug('[insurance] outcome recheck skipped', err);
      }
    }
    return changed;
  }

  /** §5.26 (D) — 이 마커는 더 되짚지 않는다. 커서도 함께 버린다(다시 읽을 일이 없다). */
  private closeCompactRecheck(markerId: string): void {
    this.compactRechecked.add(markerId);
    capSetSize(this.compactRechecked, SESSION_KEYED_MAP_MAX);
    this.compactScans.delete(markerId);
  }

  /** §5.26 (E) 3단계 — 꺼내는 순간 `briefedAt` 이 찍혀 한 번만 나간다(두 주입 지점이 동시에 물어도 한쪽만). */
  takeCompactBriefing(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const marker = this.graph.insurance.insuranceService.takeBriefing(sessionId, now);
    if (marker) this.graph.bumpMutationVersion();
    return marker;
  }

  /** §5.26 (E) — 고르기만 한다. 프롬프트 조립은 부작용 없음이 계약이라 보낸 뒤 `markCompactBriefed()` 로 못 박는다. */
  peekCompactBriefing(sessionId: string): CompactMarker | undefined {
    return this.graph.insurance.insuranceService.peekBriefing(sessionId);
  }

  /** §5.26 (E) — 브리핑을 실제로 보낸 뒤 못 박는다. 이미 찍혀 있으면 `false`. */
  markCompactBriefed(projectName: string, markerId: string, now: number = Date.now()): boolean {
    const done = this.graph.insurance.insuranceService.markBriefed(projectName, markerId, now);
    if (done) this.graph.bumpMutationVersion();
    return done;
  }

  // ─── §5.26 (K) 세션 장부 ───

  /** (E) ① — 장부 조각을 실을 마커(못 박지 않는다). */
  peekLedgerBriefing(sessionId: string): CompactMarker | undefined {
    return this.graph.insurance.insuranceService.peekLedgerBriefing(sessionId);
  }

  /** (E) ① 훅 경로 — 집으며 못 박는다. */
  takeLedgerBriefing(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const m = this.graph.insurance.insuranceService.takeLedgerBriefing(sessionId, now);
    if (m) this.graph.bumpMutationVersion();
    return m;
  }

  markLedgerBriefed(projectName: string, markerId: string, now: number = Date.now()): boolean {
    const done = this.graph.insurance.insuranceService.markLedgerBriefed(projectName, markerId, now);
    if (done) this.graph.bumpMutationVersion();
    return done;
  }

  // ─── §5.26 (P) 세션 교대 ───

  /** 그 CLI 세션의 최근 마커(손 사본 제외). 고르기만 한다. */
  latestCompactMarker(sessionId: string): CompactMarker | undefined {
    return this.graph.insurance.insuranceService.findLatestMarker(sessionId);
  }

  /**
   * (P) 조건 4 — 최근 마커에 결과가 아직 없으면 그 마커 하나만 그 자리에서 한 번 대조한다(창 `INSURANCE_SUMMARY_SCAN_MAX_BYTES`).
   * 스윕 10초를 기다리면 한 턴이 옛 파일로 나간다. 요약을 봤을 때만 결과를 적는다 — 실패·판독 불가 판정은 유예가 필요해 스윕 몫이다.
   */
  settleCompactOutcomeNow(sessionId: string, now: number = Date.now()): CompactMarker | undefined {
    const marker = this.graph.insurance.insuranceService.findLatestMarker(sessionId);
    if (!marker || marker.outcome) return marker;
    try {
      const size = fileSize(marker.transcriptPath);
      if (size === null) return marker;
      const { state } = this.advanceCompactScan(marker, size, INSURANCE_SUMMARY_SCAN_MAX_BYTES, now);
      if (state.summaryText !== undefined) {
        const { notCarried, carriedCount } = diffAgainstSummary(marker.workingSet, state.summaryText);
        if (this.graph.insurance.insuranceService.attachOutcome(marker.projectName, marker.id, {
          at: now,
          summaryBytes: state.summaryBytes,
          ...(state.summaryOffset !== undefined ? { summaryOffset: state.summaryOffset } : {}),
          notCarried,
          carriedCount,
        })) this.graph.bumpMutationVersion();
        this.compactScans.delete(marker.id);
      }
    } catch (err) {
      logger.debug('[insurance] rollover settle skipped', err);
    }
    return marker;
  }

  /** (P) ③ — 교대 블록이 장부·안 실린 것을 함께 실었다. 새 세션 UUID 가 정해질 때 그 마커의 두 표식을 찍는다. */
  markRolloverBriefed(markerId: string, now: number = Date.now()): boolean {
    const m = this.graph.insurance.insuranceService.markerById(markerId);
    if (!m) return false;
    const a = this.graph.insurance.insuranceService.markLedgerBriefed(m.projectName, m.id, now);
    const b = this.graph.insurance.insuranceService.markBriefed(m.projectName, m.id, now);
    if (a || b) this.graph.bumpMutationVersion();
    return true;
  }

  /**
   * (P) 조건 4-b · ② — 그 마커의 요약 줄을 원본 대화록에서 그 자리 한 줄만 읽는다. 마커를 모르거나 위치가 없거나 그 자리가 요약 줄이 아니면 `undefined`.
   * 금고 미러는 보지 않는다 — 미러는 압축 직전(`transcriptBytes`)까지의 사본이라 그 압축의 요약 줄은 거기 없다.
   */
  readRolloverSummary(from: { markerId: string; transcriptPath?: string }): { text: string; endOffset: number } | undefined {
    const marker = this.graph.insurance.insuranceService.markerById(from.markerId);
    const offset = marker?.outcome?.summaryOffset;
    if (!marker || typeof offset !== 'number') return undefined;
    const want = marker.outcome?.summaryBytes && marker.outcome.summaryBytes > 0
      ? marker.outcome.summaryBytes + 1
      : INSURANCE_SUMMARY_SCAN_MAX_BYTES;
    return readSummaryLine(from.transcriptPath || marker.transcriptPath, offset, want);
  }

  /** (P) 조건 4-c — 그 마커의 요약 줄 뒤에 요약에 없는 대화가 있나. 요약을 못 읽으면 `dirty`(판정할 수 없으면 넘기지 않는다). */
  rolloverTailAfterSummary(from: { markerId: string; transcriptPath?: string }): 'clean' | 'dirty' {
    const marker = this.graph.insurance.insuranceService.markerById(from.markerId);
    const read = this.readRolloverSummary(from);
    if (!marker || !read) return 'dirty';
    return scanRolloverTail(from.transcriptPath || marker.transcriptPath, read.endOffset);
  }

  /**
   * (P) ② 교대 블록의 재료. 그 마커를 모르는 인스턴스면 `null`.
   * 요약은 원본 대화록에서 그 줄 하나만 다시 읽는다(`readRolloverSummary`). 기록 위치는 계보 전부(최신부터) — 원본, 없으면 미러.
   */
  rolloverSource(input: {
    from: { sessionId: string; markerId: string; transcriptPath: string };
    lineage: readonly SessionLineageHop[];
    lineageId: string;
    agentId?: string;
    subAgentId?: string;
    /** 지금 나가는 명령 — 요약 뒤 지시 목록에서 뺀다(그 턴 본문에 이미 있다). */
    commandText?: string;
    /** (L) ③ 되찾기 안내 한 줄 — 창구를 받는 세션에만. */
    recallLine?: string;
  }): RolloverSource | null {
    const marker = this.graph.insurance.insuranceService.markerById(input.from.markerId);
    if (!marker) return null;
    const projectName = marker.projectName;
    const read = this.readRolloverSummary(input.from);
    const summaryText = read?.text;
    const offset = marker.outcome?.summaryOffset;
    const summaryPath = input.from.transcriptPath || marker.transcriptPath;
    const summaryAt = typeof offset === 'number' && summaryPath ? { path: summaryPath, offset } : undefined;
    const ledgerBlock = this.graph.buildSessionLedgerBlock(projectName, input.lineageId, {
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.subAgentId ? { subAgentId: input.subAgentId } : {}),
      ...(input.recallLine ? { recallLine: input.recallLine } : {}),
      mode: 'carry',
    });
    const now = input.commandText?.trim();
    const directivesAfter = this.graph.insurance.insuranceService.sessionLedger.list(projectName, input.lineageId)
      .filter((e) => e.kind === 'directive' && !e.deletedAt && e.at > marker.at && e.text.trim() !== now)
      .map((e) => e.text);
    const locate = (sid: string, given?: string): RolloverSource['transcripts'][number] => this.graph.locateTranscript(projectName, sid, given);
    const transcripts = [
      locate(input.from.sessionId, input.from.transcriptPath || marker.transcriptPath),
      ...[...input.lineage].reverse().map((h) => locate(h.sessionId, h.transcriptPath)),
    ];
    return {
      ...(summaryText ? { summaryText } : {}),
      ...(summaryAt ? { summaryAt } : {}),
      ...(ledgerBlock ? { ledgerBlock } : {}),
      ...(directivesAfter.length > 0 ? { directivesAfter } : {}),
      transcripts,
      ...(input.recallLine ? { recallLine: input.recallLine } : {}),
    };
  }

  getRecentToolDurations(): Record<string, ToolDurationEntry[]> {
    // §9 (2d) — 적재는 `arr.push` 뒤에 반드시 `set` 을 다시 부른다(바로 위 기록 경로).
    return this.graph.memoSlice('recentToolDurations', this.recentToolDurations, () => {
      const out: Record<string, ToolDurationEntry[]> = {};
      for (const [sid, arr] of this.recentToolDurations) {
        if (arr.length > 0) out[sid] = arr;
      }
      return out;
    });
  }

  getCompactCounts(): Record<string, CompactCount> {
    return this.graph.memoSlice('compactCounts', this.compactCounts, () => {
      const out: Record<string, CompactCount> = {};
      for (const [sid, c] of this.compactCounts) out[sid] = c;
      return out;
    });
  }

  setCompactCounts(map: Record<string, CompactCount>): void {
    this.compactCounts.clear();
    for (const [sid, c] of Object.entries(map)) {
      this.compactCounts.set(sid, c);
    }
  }
}
