/** 정독 게이트 · 자동 목표 · 오케스트라 · 설정 다듬기 · 멈춤점의 설정과 그 요약. */
import type { BashEntry, DebugBreakpoint, SpecReadingSettings, AutoGoalSettings, AutoGoalSummary, SessionGoal } from '@vibisual/shared';
import { normalizeOrchestraSettings, orchestraRunsForSnapshot, appendOrchestraRun, orchestraScorecard, orchestraSuggestions } from '@vibisual/shared';
import type { OrchestraSettings, OrchestraRun, OrchestraSummary } from '@vibisual/shared';
import { normalizeConfigTrimSettings, configTrimRunsForSnapshot, appendConfigTrimRun } from '@vibisual/shared';
import type { ConfigTrimSettings, ConfigTrimRun, ConfigTrimSummary } from '@vibisual/shared';
import { getAutoGoalSummary as computeAutoGoalSummary } from '../autoGoalService.js';
import { autoGoalDiskRevision } from '../autoGoalLifecycle.js';
import { specSettingsKey } from '../projectLocation.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type AutomationSettingsHost = Pick<
  ProjectGraph,
  | 'root' | 'getPrimaryProjectName' | 'agents' | 'edges' | 'buildBashHistoryRecord' | 'getSessionGoalsRecord'
  | 'dropSnapshotCache' | 'asyncChangeCallback' | 'bumpMutationVersion' | 'history'
>;

export class AutomationSettings {
  constructor(private readonly graph: AutomationSettingsHost) {}

  /** §5.5 #17-20 ⑩ — 프로젝트별 중단점. 세션이 없어도 남는 사용자 표식이라 체크포인트로 영속한다(세션·콜스택·변수는 프로세스 수명). */
  debugBreakpoints = new Map<string, DebugBreakpoint[]>();
  /** §5.11 정독 게이트 — 프로젝트별 정독 설정(경로 키 — 표시명은 바뀔 수 있어 손으로 정한 값을 잃는다). 원장(어느 절을 열었나)은 `specReadingService` 가 휘발로 든다. */
  specReadingSettings = new Map<string, SpecReadingSettings>();
  /** §5.10 — 자동 목표 설정(경로 키 → 3층 켬/끔 + 물린 후보). 후보는 이력에서 매번 세는 파생, 스킬은 디스크 `SKILL.md` 가 원본이라 여기 없다. */
  autoGoalSettings = new Map<string, AutoGoalSettings>();
  /** §5.3 #10-4 — 오케스트라(지휘 모드) 설정(경로 키 → 2단 켬/끔 + 엔진 세부). 안 정한 프로젝트는 칸이 없다(= 꺼짐). */
  orchestraSettings = new Map<string, OrchestraSettings>();
  /**
   * §5.3 #10-4 — 오케스트라 런 기록(프로젝트 경로 키 → 최근 `ORCHESTRA_RUN_MAX_PER_PROJECT`건 ring).
   * 지휘 에이전트가 무엇을 골랐고 왜 골랐는지, 누구를 편성했는지가 여기 남는다.
   */
  orchestraRuns = new Map<string, OrchestraRun[]>();
  /**
   * §9 — `getOrchestraSummary` 참조 유지 메모. 설정·런은 바뀔 때마다 새 객체로 갈아 끼우므로 참조가 같으면 요약도 같다 —
   * 없으면 `orchestra` 슬라이스가 증분(`DELTA_SLICE_KEYS`)을 못 타 런 원문이 매 브로드캐스트마다 간다.
   */
  private orchestraSummaryMemo: {
    settings: OrchestraSettings | undefined;
    runs: OrchestraRun[] | undefined;
    /** §5.3 #10-6 (D) — 정리 제안이 엣지·버블에서 오므로 둘이 바뀌어도 다시 짓는다. */
    edgesVersion: number;
    liveKey: string;
    value: OrchestraSummary;
  } | null = null;
  /**
   * §5.3 #10-5 — 설정 덜어내기 범위·규칙 설정(프로젝트 경로 키 → 설정 한 벌).
   * 오케스트라와 같은 키 규칙(표시명 ❌ 경로 ⭕)이다. 안 정한 프로젝트는 칸이 없다(= 꺼짐).
   */
  configTrimSettings = new Map<string, ConfigTrimSettings>();
  /**
   * §5.3 #10-5 — 덜어내기 기록(프로젝트 경로 키 → 최근 `CONFIG_TRIM_RUN_MAX_PER_PROJECT`건 ring).
   * 어느 턴에 무엇을 덜어냈고 무엇을 왜 남겼는지가 여기 남는다.
   */
  configTrimRuns = new Map<string, ConfigTrimRun[]>();
  /**
   * §9 — `getConfigTrimSummary` 의 참조 유지 메모. 설정·기록 목록은 바뀔 때마다 **새 객체로 갈아
   * 끼워지므로** 두 참조가 같으면 요약도 같다. 이게 있어야 `configTrim` 슬라이스가 증분을 탄다.
   */
  private configTrimSummaryMemo: {
    settings: ConfigTrimSettings | undefined;
    runs: ConfigTrimRun[] | undefined;
    value: ConfigTrimSummary;
  } | null = null;

  /**
   * §5.3 #10-4 — 오케스트라 요약(스냅샷 탑재분). `projectName` 1차 키라 Manager 병합이 spread 로 끝난다. 없으면 `undefined`(기본 꺼짐),
   * 런은 최근 `ORCHESTRA_RUN_SNAPSHOT_MAX`건만(전량은 체크포인트).
   */
  getOrchestraSummary(): Record<string, OrchestraSummary> | undefined {
    if (!this.graph.root) return undefined;
    const name = this.graph.getPrimaryProjectName();
    if (!name) return undefined;
    const key = specSettingsKey(this.graph.root);
    const settings = this.orchestraSettings.get(key);
    const runs = this.orchestraRuns.get(key);
    if (!settings && (!runs || runs.length === 0)) return undefined;
    const liveIds = new Set<string>();
    for (const a of this.graph.agents.values()) if (a.customCreated) liveIds.add(a.id);
    const liveKey = [...liveIds].sort().join(',');
    const edgesVersion = this.graph.edges.taskEdges.version;
    const memo = this.orchestraSummaryMemo;
    if (memo && memo.settings === settings && memo.runs === runs && memo.edgesVersion === edgesVersion && memo.liveKey === liveKey) {
      return { [name]: memo.value };
    }
    const value: OrchestraSummary = {
      settings: settings ? { ...settings } : normalizeOrchestraSettings(undefined),
      runs: runs ? orchestraRunsForSnapshot(runs) : [],
    };
    // §5.3 #10-6 (C)(D) — 파생값은 런 전량에서(스냅샷 꼬리만이 아니라). 저장하지 않는다.
    if (runs && runs.length > 0) {
      value.scorecard = orchestraScorecard(runs);
      const suggestions = orchestraSuggestions(runs, [...this.graph.edges.taskEdges.values()], liveIds, Date.now());
      if (suggestions) value.suggestions = suggestions;
    }
    this.orchestraSummaryMemo = { settings, runs, edgesVersion, liveKey, value };
    return { [name]: value };
  }
  /** §5.3 #10-5 — 설정 덜어내기 요약(오케스트라와 같은 모양). 없으면 `undefined`, 기록은 최근 `CONFIG_TRIM_RUN_SNAPSHOT_MAX`건만. */
  getConfigTrimSummary(): Record<string, ConfigTrimSummary> | undefined {
    if (!this.graph.root) return undefined;
    const name = this.graph.getPrimaryProjectName();
    if (!name) return undefined;
    const key = specSettingsKey(this.graph.root);
    const settings = this.configTrimSettings.get(key);
    const runs = this.configTrimRuns.get(key);
    if (!settings && (!runs || runs.length === 0)) return undefined;
    const memo = this.configTrimSummaryMemo;
    if (memo && memo.settings === settings && memo.runs === runs) return { [name]: memo.value };
    const value: ConfigTrimSummary = {
      settings: settings ? { ...settings } : normalizeConfigTrimSettings(undefined),
      runs: runs ? configTrimRunsForSnapshot(runs) : [],
    };
    this.configTrimSummaryMemo = { settings, runs, value };
    return { [name]: value };
  }
  /** §5.10 — 자동 목표 요약(스냅샷 탑재분, `projectName` 1차 키). 단일 객체로 두면 프로젝트가 둘 이상일 때 Manager 병합이 통째로 떨군다. 꺼진 프로젝트는 `undefined`. */
  getAutoGoalSummary(): Record<string, AutoGoalSummary> | undefined {
    if (!this.graph.root) return undefined;
    const name = this.graph.getPrimaryProjectName();
    if (!name) return undefined;
    const settings = this.autoGoalSettings.get(specSettingsKey(this.graph.root));
    const memo = this.autoGoalSummaryMemo;
    if (memo && memo.name === name && memo.settings === settings && memo.revision === autoGoalDiskRevision()) {
      if (Math.abs(Date.now() - memo.at) >= AutomationSettings.AUTO_GOAL_SUMMARY_TTL) this.refreshAutoGoalSummaryLater();
      return memo.value;
    }
    return this.readAutoGoalSummary(name, settings);
  }

  /** §9 (B) — 절차 문서를 전부 여는 값이라 방송마다 하지 않는다. 밖에서 고친 문서·근거 파일은 이 주기로 따라간다. */
  private static readonly AUTO_GOAL_SUMMARY_TTL = 10_000;
  private autoGoalSummaryMemo: {
    name: string;
    settings: AutoGoalSettings | undefined;
    revision: number;
    at: number;
    value: Record<string, AutoGoalSummary> | undefined;
  } | null = null;
  private autoGoalRefreshPending = false;

  private readAutoGoalSummary(name: string, settings: AutoGoalSettings | undefined): Record<string, AutoGoalSummary> | undefined {
    if (!this.graph.root) return undefined;
    try {
      const summary = computeAutoGoalSummary(this.graph.root, settings, {
        bashHistory: this.graph.buildBashHistoryRecord(),
        sessionGoals: this.graph.getSessionGoalsRecord(),
      });
      const value = summary ? { [name]: summary } : undefined;
      // 판본은 센 뒤에 잡는다 — 세는 동안 굳은 절차가 파일로 쓰인 것까지 이 값에 들어 있다.
      this.autoGoalSummaryMemo = { name, settings, revision: autoGoalDiskRevision(), at: Date.now(), value };
      return value;
    } catch {
      // 요약 하나 때문에 스냅샷 전체가 멎으면 안 된다 — 다음 브로드캐스트가 다시 시도한다.
      return undefined;
    }
  }

  /** 스냅샷을 짓는 중이 아닐 때 다시 센다. 달라졌을 때만 화면을 민다. */
  private refreshAutoGoalSummaryLater(): void {
    if (this.autoGoalRefreshPending) return;
    this.autoGoalRefreshPending = true;
    setImmediate(() => {
      this.autoGoalRefreshPending = false;
      const before = this.autoGoalSummaryMemo;
      if (!before) return;
      const value = this.readAutoGoalSummary(before.name, before.settings);
      const after = this.autoGoalSummaryMemo;
      if (!after || after === before) return;
      if (JSON.stringify(value) === JSON.stringify(before.value)) {
        after.value = before.value; // 같은 내용이면 같은 참조 — 전선 비교가 "그대로"로 끝난다.
        return;
      }
      this.graph.dropSnapshotCache();
      this.graph.asyncChangeCallback?.();
    });
  }

  // §5.5 #17-20 ⑩ 공통 디버그 층 — 중단점

  /** 이 프로젝트에 찍힌 중단점(없으면 빈 배열). */
  getDebugBreakpoints(projectName: string): DebugBreakpoint[] {
    return [...(this.debugBreakpoints.get(projectName) ?? [])];
  }

  /**
   * 중단점 **전량 교체**. 화면이 한 줄을 토글할 때마다 그 프로젝트의 목록 전체를 보낸다 —
   * DAP `setBreakpoints` 가 파일 단위 전량 교체라 축을 맞춰 두면 어긋날 일이 없다.
   */
  setDebugBreakpoints(projectName: string, breakpoints: DebugBreakpoint[]): DebugBreakpoint[] {
    const normalized: DebugBreakpoint[] = breakpoints
      .filter((bp) => typeof bp?.file === 'string' && bp.file.length > 0 && Number.isFinite(bp.line) && bp.line > 0)
      .map((bp) => ({
        file: bp.file,
        line: Math.floor(bp.line),
        enabled: bp.enabled !== false,
        ...(bp.verified !== undefined ? { verified: bp.verified } : {}),
      }));
    if (normalized.length === 0) this.debugBreakpoints.delete(projectName);
    else this.debugBreakpoints.set(projectName, normalized);
    // Map 을 직접 건드렸으므로 스냅샷 캐시를 무효화한다(빠뜨리면 화면·테스트에 안 보인다).
    this.graph.bumpMutationVersion();
    return normalized;
  }

  // ─── §5.11 정독 게이트 — 프로젝트별 설정 ─────────────────────────────────

  /** 이 프로젝트에 저장된 정독 설정. 사용자가 아직 아무것도 안 정했으면 undefined 다.
   *  (기본값을 여기서 채우지 않는다 — 안 정한 것과 `observe` 로 정한 것은 다르고,
   *   안 정했을 때는 팀 파일 `.vibisual/spec.json` 이 이겨야 하기 때문이다.) */
  getSpecReadingSettings(projectPath: string): SpecReadingSettings | undefined {
    const found = this.specReadingSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 정독 설정 **전량 교체**(부분 페이로드로 나머지가 강등되는 사고를 원천 차단한다). */
  setSpecReadingSettings(projectPath: string, settings: SpecReadingSettings): SpecReadingSettings {
    const stored: SpecReadingSettings = { ...settings, updatedAt: Date.now() };
    this.specReadingSettings.set(specSettingsKey(projectPath), stored);
    this.graph.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.10 — 안 정했으면 undefined. 기본값을 채우지 않는다 — 안 정한 것이 곧 꺼짐이고, 빈 객체면 설정이 있다고 읽혀 저장이 한 번 더 돈다. */
  getAutoGoalSettings(projectPath: string): AutoGoalSettings | undefined {
    const found = this.autoGoalSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 자동 목표 설정 **전량 교체**(정독과 같은 규약 — 한 칸만 갈아 끼우는 일은 REST 가 맡는다). */
  setAutoGoalSettings(projectPath: string, settings: AutoGoalSettings): AutoGoalSettings {
    const stored: AutoGoalSettings = { ...settings, updatedAt: Date.now() };
    this.autoGoalSettings.set(specSettingsKey(projectPath), stored);
    this.graph.bumpMutationVersion();
    return { ...stored };
  }

  /**
   * §5.3 #10-4 — 이 프로젝트에 저장된 오케스트라 설정. 아직 아무것도 안 정했으면 undefined(= 꺼짐).
   * 자동 목표와 같은 이유로 기본값을 여기서 채우지 않는다.
   */
  getOrchestraSettings(projectPath: string): OrchestraSettings | undefined {
    const found = this.orchestraSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 오케스트라 설정 **전량 교체**(한 칸만 갈아 끼우는 일은 REST 가 `applyOrchestraSettingsPatch`·`withOrchestraScope` 로 맡는다). */
  setOrchestraSettings(projectPath: string, settings: OrchestraSettings): OrchestraSettings {
    const stored: OrchestraSettings = { ...settings, updatedAt: Date.now() };
    this.orchestraSettings.set(specSettingsKey(projectPath), stored);
    this.graph.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.3 #10-4 — 이 프로젝트의 오케스트라 런 전량(오래된 것부터). 사본이다. */
  getOrchestraRuns(projectPath: string): OrchestraRun[] {
    const list = this.orchestraRuns.get(specSettingsKey(projectPath));
    return list ? [...list] : [];
  }

  /** 런 하나를 더한다 — 키는 런이 적어 둔 `projectPath`, ring 상한은 `appendOrchestraRun` 이 지킨다. */
  addOrchestraRun(run: OrchestraRun): void {
    const key = specSettingsKey(run.projectPath);
    this.orchestraRuns.set(key, appendOrchestraRun(this.orchestraRuns.get(key) ?? [], run));
    this.graph.bumpMutationVersion();
  }

  /** runId 로 찾는다 — 이 인스턴스의 모든 프로젝트 키를 훑는다. 사본이다. */
  findOrchestraRun(runId: string): OrchestraRun | undefined {
    for (const list of this.orchestraRuns.values()) {
      const found = list.find((r) => r.runId === runId);
      if (found) return { ...found, memberAgentIds: [...found.memberAgentIds] };
    }
    return undefined;
  }

  /**
   * runId 의 런을 갈아 끼운다(불변 교체). 못 찾으면 undefined.
   * `mutate` 가 같은 객체를 돌려주면 아무것도 안 바꾼 것으로 보고 저장 표식을 올리지 않는다.
   */
  updateOrchestraRun(runId: string, mutate: (run: OrchestraRun) => OrchestraRun): OrchestraRun | undefined {
    for (const [key, list] of this.orchestraRuns) {
      const idx = list.findIndex((r) => r.runId === runId);
      if (idx < 0) continue;
      const current = list[idx];
      if (!current) continue;
      const next = mutate(current);
      if (next === current) return { ...current };
      const copy = [...list];
      copy[idx] = next;
      this.orchestraRuns.set(key, copy);
      this.graph.bumpMutationVersion();
      return { ...next };
    }
    return undefined;
  }

  /**
   * §5.3 #10-5 — 이 프로젝트에 저장된 설정 덜어내기 설정. 아직 아무것도 안 정했으면 undefined(= 꺼짐).
   * 오케스트라와 같은 이유로 기본값을 여기서 채우지 않는다.
   */
  getConfigTrimSettings(projectPath: string): ConfigTrimSettings | undefined {
    const found = this.configTrimSettings.get(specSettingsKey(projectPath));
    return found ? { ...found } : undefined;
  }

  /** 설정 덜어내기 설정 **전량 교체**(한 칸만 갈아 끼우는 일은 REST 가 patch·scope 함수로 맡는다). */
  setConfigTrimSettings(projectPath: string, settings: ConfigTrimSettings): ConfigTrimSettings {
    const stored: ConfigTrimSettings = { ...settings, updatedAt: Date.now() };
    this.configTrimSettings.set(specSettingsKey(projectPath), stored);
    this.graph.bumpMutationVersion();
    return { ...stored };
  }

  /** §5.3 #10-5 — 이 프로젝트의 덜어내기 기록 전량(오래된 것부터). 사본이다. */
  getConfigTrimRuns(projectPath: string): ConfigTrimRun[] {
    const list = this.configTrimRuns.get(specSettingsKey(projectPath));
    return list ? [...list] : [];
  }

  /** 기록 하나를 더한다 — ring 상한은 `appendConfigTrimRun` 이 지킨다. 같은 runId 는 뒤의 것이 이긴다. */
  addConfigTrimRun(projectPath: string, run: ConfigTrimRun): void {
    const key = specSettingsKey(projectPath);
    this.configTrimRuns.set(key, appendConfigTrimRun(this.configTrimRuns.get(key) ?? [], run));
    this.graph.bumpMutationVersion();
  }

  /** §5.10 — 되풀이 분석 재료(셸 이력 + 세션 목표). 스코프드 스냅샷을 쓰지 않는다(§9) — 화면에 실린 것만 세면 답이 흔들린다. */
  getAutoGoalMaterial(): { bashHistory: Record<string, BashEntry[]>; sessionGoals: Record<string, SessionGoal> } {
    const bashHistory: Record<string, BashEntry[]> = {};
    for (const [k, v] of this.graph.history.bashHistory) bashHistory[k] = v;
    return { bashHistory, sessionGoals: this.graph.getSessionGoalsRecord() ?? {} };
  }
}
