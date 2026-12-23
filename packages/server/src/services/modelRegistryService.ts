/**
 * §4 — 동적 모델 레지스트리: 시드 → (`ANTHROPIC_API_KEY` 가 있으면) `/v1/models` 머지 → 패밀리별 latest.
 * 캐시 `~/.vibisual/model-registry.json`(TTL 안이면 페치 생략). SDK 없이 raw `fetch`. 키가 없으면 sourceMix='seed-only'(시드+관측).
 * §4 (상태바 모델 칸 ③) — 목록은 저절로 최신이어야 한다(출처는 법적 안전선 안만 — HTML 긁기·실행본 문자열 ❌):
 * `refreshIfDue()` 20초 스윕 · `refreshNow()` 모델 창 열 때 · `noteObservedModel()` 대화록·훅 관측.
 * §4 (상태바 모델 칸 ⑦) — 엔진에도 직접 묻는다(`cliModelListProbe`): 관측만으로는 키 없는 PC 가 새 모델을 한 번 써 본 뒤에야 안다.
 * §4 (상태바 모델 칸 ③⑤) — `claude --help` 한 번에서 `--effort` 등급과 `--model` 네이티브 별칭을 함께 읽어 레지스트리에 싣는다(치환 여부는 `buildConfigArgs` 가 `listNativeModelAliases` 로 가른다).
 * 콜사이트: `getSnapshot()` · `buildConfigArgs()`(alias 해소) · `readContextInfo()`·훅 라우트(관측) · `GET /api/models`·`POST /api/models/refresh`.
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import {
  EFFORT_LEVEL_PROBE_CANDIDATES,
  MODEL_REGISTRY_API_TTL_MS,
  MODEL_REGISTRY_CLI_MANUAL_FLOOR_MS,
  MODEL_REGISTRY_CLI_TTL_MS,
  MODEL_REGISTRY_MANUAL_REFRESH_FLOOR_MS,
  MODEL_REGISTRY_OBSERVED_MAX,
  MODEL_REGISTRY_RETRY_MS,
  MODEL_SEED_ENTRIES,
  normalizeModelId,
  parseFamilyFromFullId,
  parseModelSemver,
  type ModelRegistry,
  type ModelRegistryEntry,
} from '@vibisual/shared';
import { logger } from '../logger.js';
import { claudeSpawnEnv, getClaudeBin, noteClaudeSpawnFailure } from './claudeBin.js';
import { buildCliInvocation } from './claudeCliRun.js';
import {
  EFFORT_PROBE_SENTINEL,
  isEffortValueRejected,
  isUsableProbeOutput,
  mergeProbedEffortLevels,
  planEffortProbeCandidates,
} from './effortLevelProbe.js';
import { CLI_MODEL_LIST_ARGS, CLI_MODEL_LIST_REQUEST, parseCliModelList } from './cliModelListProbe.js';
import { parseNativeModelAliasesFromHelp } from './modelAliasProbe.js';

/** `claude --help` 한 번에서 함께 읽는 두 값. 못 읽은 쪽은 undefined(클라·스폰이 폴백). */
interface CliHelpScan {
  effortLevels: string[] | undefined;
  nativeAliases: string[] | undefined;
}
const EMPTY_HELP_SCAN: CliHelpScan = { effortLevels: undefined, nativeAliases: undefined };

/** §4 — 패밀리 화이트리스트가 없어 `/v1/models` 의 비모델 id 가 가짜 패밀리로 새지 않게 거르는 이름('code' 는 CLI 패키지명). */
const NON_MODEL_FAMILIES = new Set<string>(['code', 'cli', 'agent']);

const CACHE_DIR = path.join(os.homedir(), '.vibisual');
const CACHE_FILE = path.join(CACHE_DIR, 'model-registry.json');
/**
 * `limit` 은 문서화된 쿼리 인자다(기본 20). 기본값이면 목록이 20개에서 잘리는데, 응답이 최신순이라
 * 새 모델은 잡히지만 옛 판(버전 드롭다운의 "직전 판")이 빠질 수 있어 넉넉히 받는다.
 */
const API_URL = 'https://api.anthropic.com/v1/models?limit=100';
const API_VERSION = '2023-06-01';
const FETCH_TIMEOUT_MS = 8_000;
/**
 * §4 — CLI probe 실행 타임아웃(정상 응답 수백 ms).
 * `--help`(등급 목록 파싱)와 `--effort <값> --version`(값 수락 여부) 두 probe 가 함께 쓴다.
 */
const HELP_PROBE_TIMEOUT_MS = 4_000;
/** §4 (상태바 모델 칸 ⑦) — 모델 목록 질의 타임아웃(정상 응답 0.2초). 갱신 직후 첫 실행은 백신 검사로 수 초 늦어 넉넉히 둔다. */
const CLI_MODEL_LIST_TIMEOUT_MS = 20_000;
/**
 * §4 — `claude --help` 에서 `--effort <level>` 의 허용 등급을 뽑는 정규식.
 * 출력 예(줄바꿈됨):
 *   `--effort <level>   Effort level for the current session (low, medium, high, xhigh, max)`
 * `--effort` 뒤 가장 가까운 괄호 그룹을 non-greedy 로 캡처.
 */
const EFFORT_HELP_RE = /--effort\b[\s\S]{0,240}?\(([^)]+)\)/i;
/**
 * §4 (상태바 모델 칸 ③(다)) — 관측으로 배운 모델 ID 의 **정규 모양**. `claude-<패밀리>-<주>[-<부>]`.
 * `<synthetic>` · 옛 명명(`claude-3-5-sonnet`) · 꼬리 변형(`…-fast` 같은 것)은 여기서 떨어진다 —
 * 모양이 다른 ID 는 판 비교(`parseModelSemver`)가 `[0,0]` 으로 읽어 목록을 어지럽히기만 한다.
 */
const OBSERVED_MODEL_ID_RE = /^claude-[a-z]+-\d+(?:-\d{1,2})?$/;
/** 한 번 판정한 원문(대화록의 `message.model` 그대로)은 다시 정규화하지 않는다 — 스냅샷마다 불리는 자리다. */
const OBSERVED_RAW_MEMO_MAX = 256;
/** 관측 반영 방송을 한 박자 미룬다 — `readContextInfo` 는 스냅샷 조립 **안**에서 불린다(재진입 방지). */
const OBSERVED_EMIT_DELAY_MS = 250;
/** 관측분 캐시 저장 디바운스 — 첫 스캔에서 여러 ID 가 한꺼번에 들어와도 파일은 한 번만 쓴다. */
const OBSERVED_SAVE_DELAY_MS = 2_000;

export interface ApiModelEntry {
  id: string;
  display_name?: string;
  created_at?: string; // ISO 8601
  type?: string;
  /**
   * 컨텍스트 한도(입력 토큰). `/v1/models` 가 2026-03 부터 내려 준다.
   * ⚠ 필드 이름은 `context_window` 가 **아니다** — 그런 필드는 응답에 없다.
   */
  max_input_tokens?: number;
}

interface ApiResponse {
  data?: ApiModelEntry[];
}

/** `/v1/models` 한 건 → entry(패밀리를 못 읽거나 `claude-code-…` 면 `null`). 순수 함수로 둬 시험한다 — 필드를 조용히 빠뜨리면 폴백값이 그럴듯하게 뜬다. */
export function mapApiModelEntry(m: ApiModelEntry): ModelRegistryEntry | null {
  const family = parseFamilyFromFullId(m.id);
  if (!family || NON_MODEL_FAMILIES.has(family)) return null;
  const parsed = m.created_at ? Date.parse(m.created_at) : undefined;
  // 컨텍스트 한도는 **API 가 주는 유일한 사양값**이다(가격은 안 준다). 안 받으면 시드에도 없는
  // 신규 풀ID 가 패밀리 디폴트로 떨어져, 한 패밀리에 여러 세대가 섞이면 반드시 한쪽이 틀린다
  // (Sonnet 5 = 1M vs Sonnet 4.5 = 200K). 0·음수·비수치는 값이 아니므로 버리고 시드에 맡긴다.
  const ctx = m.max_input_tokens;
  return {
    id: m.id,
    family,
    displayName: m.display_name,
    createdAt: parsed !== undefined && Number.isNaN(parsed) ? undefined : parsed,
    contextWindow: typeof ctx === 'number' && Number.isFinite(ctx) && ctx > 0 ? ctx : undefined,
    source: 'api',
  };
}

/** 시드 + `/v1/models` 머지(id 기준). 필드마다 `api ?? seed` — 응답에 없는 필드가 시드 값을 지우지 않게. `pricing` 은 API 가 주지 않아 늘 시드다. */
export function mergeSeedAndApiEntries(apiEntries: readonly ModelRegistryEntry[]): ModelRegistryEntry[] {
  const byId = new Map<string, ModelRegistryEntry>();
  for (const seed of MODEL_SEED_ENTRIES) byId.set(seed.id, { ...seed });
  for (const api of apiEntries) {
    const prev = byId.get(api.id);
    if (prev) {
      byId.set(api.id, {
        ...prev,
        displayName: api.displayName ?? prev.displayName,
        createdAt: api.createdAt ?? prev.createdAt,
        contextWindow: api.contextWindow ?? prev.contextWindow,
        source: 'api',
      });
    } else {
      byId.set(api.id, api);
    }
  }
  return [...byId.values()];
}

/** §4 (상태바 모델 칸 ③(다)) — 대화록 `message.model` → 배울 풀ID 또는 `null`. 정규화(`normalizeModelId`) 뒤 정규 모양의 모델 패밀리만(`<synthetic>`·옛 명명 제외). */
export function normalizeObservedModelId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const id = normalizeModelId(raw.trim());
  if (!OBSERVED_MODEL_ID_RE.test(id)) return null;
  const family = parseFamilyFromFullId(id);
  if (!family || NON_MODEL_FAMILIES.has(family)) return null;
  return id;
}

/** §4 (상태바 모델 칸 ③(다)·⑦) — 엔진 목록·관측분을 얹는다. 앞이 아는 ID 는 건드리지 않는다(시드·API 가 더 많이 안다). */
export function mergeObservedEntries(
  base: readonly ModelRegistryEntry[],
  observed: readonly ModelRegistryEntry[],
): ModelRegistryEntry[] {
  const out = base.map((e) => ({ ...e }));
  const known = new Set(out.map((e) => e.id));
  for (const o of observed) {
    if (known.has(o.id)) continue;
    known.add(o.id);
    out.push({ ...o });
  }
  return out;
}

/** §4 (상태바 모델 칸 ③(다)) — 관측분 상한. 최근 관측 순으로 `max` 개만 남긴다(§9 키 개수 캡). */
export function capObservedEntries(observed: readonly ModelRegistryEntry[], max: number): ModelRegistryEntry[] {
  return [...observed]
    .sort((a, b) => (b.observedAt ?? 0) - (a.observedAt ?? 0))
    .slice(0, Math.max(0, max));
}

/** `/v1/models` 를 지금 부를 때가 됐는가 — 판정에 필요한 시각들. */
export interface ApiRefreshClock {
  now: number;
  /** `ANTHROPIC_API_KEY` 가 있는가. 없으면 언제나 부르지 않는다. */
  hasKey: boolean;
  /** 마지막으로 **성공한** 조회 시각(0 = 없음). 신선도는 이 값으로 잰다. */
  fetchedAt: number;
  /** 마지막으로 **시도한** 시각(0 = 없음). 실패 뒤 재시도 간격과 수동 확인 하한은 이 값으로 잰다. */
  lastAttemptAt: number;
}

/**
 * §4 (상태바 모델 칸 ③(나)) — `/v1/models` 를 부를 차례인가. `periodic`: 성공이 TTL 보다 낡았을 때만, 실패 뒤엔 `MODEL_REGISTRY_RETRY_MS` 를 기다린다.
 * `manual`(모델 창): 마지막 시도가 `MODEL_REGISTRY_MANUAL_REFRESH_FLOOR_MS` 보다 오래됐을 때만.
 */
export function isApiRefreshDue(clock: ApiRefreshClock, mode: 'periodic' | 'manual'): boolean {
  if (!clock.hasKey) return false;
  if (mode === 'manual') return clock.now - clock.lastAttemptAt >= MODEL_REGISTRY_MANUAL_REFRESH_FLOOR_MS;
  if (clock.fetchedAt > 0 && clock.now - clock.fetchedAt < MODEL_REGISTRY_API_TTL_MS) return false;
  return clock.now - clock.lastAttemptAt >= MODEL_REGISTRY_RETRY_MS;
}

/** §4 (상태바 모델 칸 ⑦) — 엔진에 모델 목록을 물을 차례인가를 가르는 값들. */
export interface CliModelListClock {
  now: number;
  /** 지금 실행본의 정체(경로 + 수정 시각). 빈 문자열 = 엔진 없음. */
  identity: string;
  /** 마지막으로 **물어본** 실행본의 정체. 다르면 엔진이 갱신된 것이다. */
  askedIdentity: string | null;
  /** 마지막으로 **답을 받은** 시각(0 = 없음). */
  answeredAt: number;
  /** 마지막으로 **물어본** 시각(0 = 없음). */
  lastAttemptAt: number;
}

/**
 * §4 (상태바 모델 칸 ⑦) — 실행본이 바뀌었으면 시계와 무관하게 바로 묻는다(새 모델은 대개 새 엔진과 함께 온다).
 * 그 밖에는 `periodic` 은 답이 TTL 보다 낡고 재시도 간격이 지났을 때, `manual`(모델 창)은 하한이 지났을 때.
 */
export function isCliModelListDue(clock: CliModelListClock, mode: 'periodic' | 'manual'): boolean {
  if (!clock.identity) return false;
  if (clock.identity !== clock.askedIdentity) return true;
  const sinceAttempt = clock.now - clock.lastAttemptAt;
  if (mode === 'manual') return sinceAttempt >= MODEL_REGISTRY_CLI_MANUAL_FLOOR_MS;
  if (clock.answeredAt > 0 && clock.now - clock.answeredAt < MODEL_REGISTRY_CLI_TTL_MS) return false;
  return sinceAttempt >= MODEL_REGISTRY_RETRY_MS;
}

/** §4 (상태바 모델 칸 ⑦) — 엔진이 준 ID 원문 → entry. 별칭·`default`·게이트웨이 ID 는 관측과 같은 모양 판정에서 떨어진다. */
export function cliModelEntries(rawIds: readonly unknown[]): ModelRegistryEntry[] {
  const out = new Map<string, ModelRegistryEntry>();
  for (const raw of rawIds) {
    const id = normalizeObservedModelId(raw);
    const family = id ? parseFamilyFromFullId(id) : undefined;
    if (id && family && !out.has(id)) out.set(id, { id, family, source: 'cli' });
  }
  return [...out.values()];
}

interface CachedRegistry {
  registry: ModelRegistry;
  /** 마지막으로 **성공한** `/v1/models` 조회 시각. 0 = 한 번도 없음(관측분만 저장된 파일). */
  fetchedAt: number;
  /** §4 (상태바 모델 칸 ③(다)) — 대화록에서 배운 모델. TTL 과 무관하게 부팅 때 되살린다. */
  observed?: ModelRegistryEntry[];
  /** §4 (상태바 모델 칸 ⑦) — 엔진이 마지막으로 알려 준 모델 ID. 다음 부팅의 첫 화면이 답을 기다리지 않게 남긴다. */
  cliModels?: string[];
}

class ModelRegistryService {
  private registry: ModelRegistry;
  private listeners = new Set<(reg: ModelRegistry) => void>();
  /**
   * §4 — 설치된 `claude --help` 에서 파싱한 `--effort` 등급(예: ['low','medium','high','xhigh','max']).
   * refreshIfStale 초입에서 1회 채워지고, 이후 모든 buildMerged 결과에 실린다. undefined = 파싱 실패(클라 폴백).
   */
  private cliEffortLevels: string[] | undefined;
  /**
   * §4 (상태바 모델 칸 ③⑤) — 같은 `--help` 의 `--model` 설명이 인용한 별칭(2.1.300: fable·opus·sonnet). undefined = 못 읽음 → `listNativeModelAliases` 가 폴백 셋만 쓴다.
   * 여기 든 별칭은 `buildConfigArgs` 가 bare 로 넘긴다 — CLI 가 자기 latest 로 해소해야 대화록에 진짜 판이 찍히고 관측이 그것을 배운다.
   */
  private cliNativeAliases: string[] | undefined;
  /**
   * §4 (상태바 모델 칸 ③) — 도움말을 긁을 때의 실행본 정체(경로 + 수정 시각). 스윕·창 열기가
   * 이 값과 지금 실행본을 대조해 **바뀌었을 때만** `--help` 를 다시 띄운다(앱 전용 판이 도는 중에 바뀐다).
   */
  private effortBinIdentity: string | null = null;
  /** 지금 레지스트리에 머지돼 있는 `/v1/models` 결과. 관측 한 건으로 다시 짤 때 재조회 없이 쓴다. */
  private apiEntries: ModelRegistryEntry[] = [];
  private apiFetchedAt = 0;
  private lastApiAttemptAt = 0;
  /** 출처를 마지막으로 확인한 시각 — `ModelRegistry.checkedAt` 으로 나간다. */
  private checkedAt = 0;
  /** §4 (상태바 모델 칸 ⑦) — 엔진이 마지막으로 알려 준 모델. 답이 올 때마다 통째로 갈아 끼운다(엔진이 뺀 모델이 남지 않게). */
  private cliModels: ModelRegistryEntry[] = [];
  private cliModelsAnsweredAt = 0;
  private cliModelsAttemptAt = 0;
  private cliModelsAskedIdentity: string | null = null;
  /** 대화록에서 배운 모델(id → entry). 상한은 `MODEL_REGISTRY_OBSERVED_MAX`. */
  private observed = new Map<string, ModelRegistryEntry>();
  /** 이미 판정한 원문 — 스냅샷마다 같은 문자열이 들어오므로 정규화를 한 번만 한다. */
  private observedRawSeen = new Set<string>();
  private emitTimer: ReturnType<typeof setTimeout> | null = null;
  private saveTimer: ReturnType<typeof setTimeout> | null = null;
  /** 스윕·창 열기가 겹쳐도 확인은 한 줄로 — 돌고 있는 확인이 있으면 그것을 기다린다. */
  private inFlight: Promise<void> | null = null;
  /** 부팅 확인이 캐시를 한 번 읽었는가. 그 전의 저장은 미룬다(`savePending`). */
  private cacheLoaded = false;
  private savePending = false;

  constructor() {
    this.registry = this.buildFromSeed();
  }

  /** 시드만으로 빌드된 초기 레지스트리 — 공개 문서에서 옮겨 둔 `MODEL_SEED_ENTRIES` 가 전부. */
  private buildFromSeed(): ModelRegistry {
    const entries: ModelRegistryEntry[] = MODEL_SEED_ENTRIES.map((e) => ({ ...e }));
    this.markLatestOfFamily(entries);
    return {
      entries,
      updatedAt: Date.now(),
      sourceMix: 'seed-only',
    };
  }

  /**
   * §4 — `claude --help` 한 번에서 `--effort` 등급과 `--model` 네이티브 별칭을 파싱한다(하드코딩 없음, 자식은 한 번만 띄운다).
   * 못 읽은 쪽은 undefined → 등급은 클라가 `AVAILABLE_EFFORT_LEVELS` 로, 별칭은 스폰이 폴백 셋으로.
   */
  private async scanCliHelp(): Promise<CliHelpScan> {
    let binPath: string | undefined;
    try {
      binPath = getClaudeBin()?.binPath;
    } catch { /* PATH 미발견 */ }
    if (!binPath) return EMPTY_HELP_SCAN;

    const help = await this.runCliCapture(binPath, ['--help']);
    if (!help) return EMPTY_HELP_SCAN;

    // §4 (상태바 모델 칸 ③⑤) — 설치본이 bare 로 받는 별칭. 치환 여부를 가르는 유일한 실측이다.
    const aliases = parseNativeModelAliasesFromHelp(help);
    const nativeAliases = aliases.length > 0 ? aliases : undefined;

    const m = EFFORT_HELP_RE.exec(help);
    if (!m?.[1]) return { effortLevels: undefined, nativeAliases };
    const levels = m[1]
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter((s) => /^[a-z][a-z0-9-]*$/.test(s) && s !== 'default');
    // 중복 제거, 최소 1개 이상일 때만 채택.
    const uniq = [...new Set(levels)];
    if (uniq.length === 0) return { effortLevels: undefined, nativeAliases };

    // §4 — 도움말은 CLI 가 받는 값을 **전부 적어 두지 않는다**(`ultracode` 가 그 자리). 도움말 밖
    //   후보만 실측으로 찔러 받아들여지는 것을 뒤에 붙인다. 도움말이 이미 적은 값은 안 찌른다.
    const extra = await this.probeExtraEffortLevels(binPath, uniq);
    const merged = mergeProbedEffortLevels(uniq, extra);
    logger.info(`[modelRegistry] cli effort levels: ${merged.join(', ')} (help=${uniq.length}, probed=${extra.length}); native model aliases: ${nativeAliases?.join(', ') ?? 'none'}`);
    return { effortLevels: merged, nativeAliases };
  }

  /**
   * §4 — 도움말에 없는 effort 후보를 설치본에 물어 수락되는 것만 낸다.
   * 보정 먼저 — 무효값(`EFFORT_PROBE_SENTINEL`)이 거절돼야 "경고 없음"을 수락으로 읽는다(값 검증이 없는 판이면 후보를 버린다).
   * probe `--effort <값> --version` 은 세션·네트워크 없이 끝나고 값 검증이 먼저 돈다(실측 2.1.259). 순차 실행, 후보가 없으면 띄우지 않는다.
   */
  private async probeExtraEffortLevels(binPath: string, helpLevels: readonly string[]): Promise<string[]> {
    const candidates = planEffortProbeCandidates(helpLevels, EFFORT_LEVEL_PROBE_CANDIDATES);
    if (candidates.length === 0) return [];

    const sentinelOut = await this.runCliCapture(binPath, ['--effort', EFFORT_PROBE_SENTINEL, '--version']);
    if (!isUsableProbeOutput(sentinelOut) || !isEffortValueRejected(sentinelOut, EFFORT_PROBE_SENTINEL)) {
      logger.info('[modelRegistry] effort value probe skipped — installed CLI does not reject an invalid --effort value');
      return [];
    }

    const accepted: string[] = [];
    for (const level of candidates) {
      const out = await this.runCliCapture(binPath, ['--effort', level, '--version']);
      if (!isUsableProbeOutput(out) || isEffortValueRejected(out, level)) continue;
      accepted.push(level);
    }
    return accepted;
  }

  /**
   * CLI 를 한 번 띄워 stdout+stderr 를 돌려준다(spawn 실패면 빈 문자열, 타임아웃이면 그때까지의 출력). 모든 probe 가 이 창구를 함께 쓴다 — 가르면 한쪽만 고쳐진다.
   * `ask` 를 주면 stdin 에 `input` 을 쓰고 닫은 뒤 stdout 만 모으고, `until` 이 참이 되는 즉시 돌려준다(자식은 스스로 끝나고, 안 끝나면 타이머가 내린다).
   */
  private runCliCapture(
    binPath: string,
    args: readonly string[],
    ask?: { input: string; until: (stdout: string) => boolean; timeoutMs: number },
  ): Promise<string> {
    return new Promise<string>((resolve) => {
      let done = false;
      let out = '';
      const finish = (text: string): void => { if (!done) { done = true; resolve(text); } };
      let child: ReturnType<typeof spawn>;
      try {
        // detached 를 **일부러 안 붙인다** — 이 probe 들은 손자를 만들지 않고 즉시 끝난다
        //   (단일 kill 로 회수하므로 프로세스 그룹이 필요 없다).
        // 셸 경유 여부는 공용 창구가 정한다(공백 든 설치 경로 대응).
        const invocation = buildCliInvocation(binPath, [...args], process.platform);
        child = spawn(invocation.file, invocation.args, {
          shell: invocation.shell,
          windowsHide: true,
          stdio: [ask ? 'pipe' : 'ignore', 'pipe', 'pipe'],
          // 앱의 작업 폴더에 딸린 프로젝트 설정·규칙을 읽지 않게 홈에서 묻는다.
          ...(ask ? { cwd: os.homedir() } : {}),
          // §4 (앱 전용 엔진) ⑤ — 앱 전용 실행본이면 엔진 자체 갱신을 끈다.
          env: claudeSpawnEnv(process.env, binPath),
        });
      } catch {
        return finish('');
      }
      const timer = setTimeout(() => { try { child.kill(); } catch { /* ignore */ } finish(out); }, ask?.timeoutMs ?? HELP_PROBE_TIMEOUT_MS);
      child.stdout?.on('data', (c) => {
        if (done) return;
        out += c.toString();
        if (ask?.until(out)) finish(out);
      });
      // `ask` 는 stdout 을 줄 단위 JSON 으로 읽는다 — stderr 가 끼면 줄이 깨지므로 비우기만 한다.
      child.stderr?.on('data', (c) => { if (!ask) out += c.toString(); });
      child.on('error', (err) => { clearTimeout(timer); noteClaudeSpawnFailure(err); finish(''); });
      child.on('close', () => { clearTimeout(timer); finish(out); });
      if (ask) {
        // 옛 판이 모르는 옵션으로 곧장 죽으면 파이프가 먼저 닫힌다 — 그 오류로 앱이 죽지 않게 받아 둔다(결과는 close 가 말한다).
        child.stdin?.on('error', () => { /* closed early */ });
        child.stdin?.end(ask.input);
      }
    });
  }

  /**
   * §4 (상태바 모델 칸 ⑦) — 엔진에 모델 목록을 묻는다. 목록이 달라졌으면 true. 답이 없으면 앞서 받은 목록을 그대로 둔다.
   * 응답에는 계정 정보도 들어 있다 — 원문을 로그·캐시에 남기지 않는다.
   */
  private async askCliModels(identity: string): Promise<boolean> {
    let binPath: string | undefined;
    try {
      binPath = getClaudeBin()?.binPath;
    } catch { /* PATH 미발견 */ }
    this.cliModelsAskedIdentity = identity;
    this.cliModelsAttemptAt = Date.now();
    if (!binPath) return false;

    const out = await this.runCliCapture(binPath, CLI_MODEL_LIST_ARGS, {
      input: CLI_MODEL_LIST_REQUEST,
      until: (stdout) => parseCliModelList(stdout) !== null,
      timeoutMs: CLI_MODEL_LIST_TIMEOUT_MS,
    });
    return this.applyCliModels(parseCliModelList(out));
  }

  private applyCliModels(rawIds: readonly string[] | null): boolean {
    const next = cliModelEntries(rawIds ?? []);
    if (next.length === 0) {
      logger.info('[modelRegistry] engine did not report a model list — keeping current list');
      return false;
    }
    this.cliModelsAnsweredAt = Date.now();
    this.checkedAt = this.cliModelsAnsweredAt;
    const idsOf = (list: readonly ModelRegistryEntry[]): string => list.map((e) => e.id).sort().join(',');
    if (idsOf(next) === idsOf(this.cliModels)) return false;
    this.cliModels = next;
    logger.info(`[modelRegistry] engine model list: ${next.map((e) => e.id).join(', ')}`);
    return true;
  }

  /**
   * §4 (상태바 모델 칸 ③) — `claude` 실행본의 정체 = 경로 + 수정 시각(못 찾으면 빈 문자열). 확장 갱신은 폴더를, 공식 인스톨러는 같은 경로 뒤 실체를 바꾼다
   * — 판 번호를 물으면 매번 자식을 띄우지만 `stat` 은 싸다.
   */
  private async currentBinIdentity(): Promise<string> {
    let binPath: string | undefined;
    try {
      binPath = getClaudeBin()?.binPath;
    } catch { /* PATH 미발견 */ }
    if (!binPath) return '';
    try {
      const st = await fs.stat(binPath);
      return `${binPath}|${Math.round(st.mtimeMs)}`;
    } catch {
      // bare `claude`(PATH 해석 위임)나 사라진 경로 — 경로만으로 정체를 삼는다.
      return `${binPath}|0`;
    }
  }

  /** 도움말(강도 등급 · 네이티브 별칭)을 다시 긁고, 그때의 실행본 정체를 기억한다. 둘 중 하나라도 바뀌었으면 true. */
  private async rescanCliHelp(identity?: string): Promise<boolean> {
    const snapshot = (): string => JSON.stringify([this.cliEffortLevels ?? null, this.cliNativeAliases ?? null]);
    const before = snapshot();
    try {
      const scanned = await this.scanCliHelp();
      this.cliEffortLevels = scanned.effortLevels;
      this.cliNativeAliases = scanned.nativeAliases;
    } catch (err) {
      logger.warn(`[modelRegistry] cli --help scan failed: ${err instanceof Error ? err.message : String(err)}`);
      this.cliEffortLevels = undefined;
      this.cliNativeAliases = undefined;
    }
    this.effortBinIdentity = identity ?? await this.currentBinIdentity();
    return snapshot() !== before;
  }

  /** `claude-<family>-A[-B]` 의 (A,B), minor 없으면 0 — shared `parseModelSemver` 에 맡긴다(클라와 같은 규칙). */
  private parseSemverPair(id: string): [number, number] {
    return parseModelSemver(id);
  }

  /** 패밀리별 latest — semver > createdAt > source(api > seed > cli > observed) > id. 패밀리 목록은 entries 에서 모으고, 관측된 더 높은 판은 시드를 기다리지 않고 latest 가 된다. */
  private markLatestOfFamily(entries: ModelRegistryEntry[]): void {
    const families = [...new Set(entries.map((e) => e.family).filter(Boolean))];
    for (const e of entries) e.isLatestOfFamily = false;
    const sourceRank: Record<ModelRegistryEntry['source'], number> = { api: 3, seed: 2, cli: 1, observed: 0 };
    for (const family of families) {
      const fams = entries.filter((e) => e.family === family);
      if (fams.length === 0) continue;
      fams.sort((a, b) => {
        const [aMaj, aMin] = this.parseSemverPair(a.id);
        const [bMaj, bMin] = this.parseSemverPair(b.id);
        if (aMaj !== bMaj) return bMaj - aMaj;
        if (aMin !== bMin) return bMin - aMin;
        const aT = a.createdAt ?? 0;
        const bT = b.createdAt ?? 0;
        if (aT !== bT) return bT - aT;
        const aR = sourceRank[a.source] ?? 0;
        const bR = sourceRank[b.source] ?? 0;
        if (aR !== bR) return bR - aR;
        return b.id.localeCompare(a.id);
      });
      fams[0]!.isLatestOfFamily = true;
    }
  }

  /** 현재 레지스트리 — 항상 즉시 반환(부팅 직후엔 시드, refresh 완료 후엔 머지). */
  getRegistry(): ModelRegistry {
    return this.registry;
  }

  /** 변경 시 listener 호출 (WS broadcast 등). */
  subscribe(fn: (reg: ModelRegistry) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) {
      try { fn(this.registry); } catch (err) { logger.error('[modelRegistry] listener error', err); }
    }
  }

  /** 지금 가진 재료(API 결과 · 관측분 · 강도 등급)로 레지스트리를 다시 짠다. 네트워크·자식 ❌. */
  private rebuild(): void {
    this.registry = this.buildMerged(this.apiEntries);
    this.markLatestOfFamily(this.registry.entries);
  }

  /**
   * 부팅 시: 캐시 → 아니면 `/v1/models` 머지 → 실패면 시드만(await 없이 시작, 끝나면 listener push). CLI 재설치(`reprimeClaudeDerivedCaches`)도 부른다 —
   * 돌고 있는 확인과 합치지 않고 뒤에 잇는다(처음부터 다시 긁는 것이라 건너뛰면 안 된다).
   */
  refreshIfStale(): Promise<void> {
    return this.runSerialized(() => this.refreshIfStaleCore());
  }

  private async refreshIfStaleCore(): Promise<void> {
    // §4 — effort 등급·네이티브 별칭은 CLI(`claude --help`)에서 동적 파싱(하드코딩 폐기). 실패 시 undefined→클라·스폰 폴백.
    // `--help` 는 CLI 가 공개한 인터페이스라 그대로 둔다(실행본을 뜯어 읽던 모델 raw scan 과 다르다).
    await this.rescanCliHelp();

    // 캐시에서 API 결과만 추출 (시드 entry 는 매 부팅 재생성)
    let cachedApiEntries: ModelRegistryEntry[] = [];
    try {
      const cached = await this.loadCache();
      if (cached) {
        // §4 (상태바 모델 칸 ③(다)) — 관측분은 **TTL 과 무관하게** 되살린다(한 번 본 모델은 낡지 않는다).
        this.absorbObserved(cached.observed ?? []);
        if (this.cliModels.length === 0) this.cliModels = cliModelEntries(cached.cliModels ?? []);
        if (cached.fetchedAt > 0 && Date.now() - cached.fetchedAt < MODEL_REGISTRY_API_TTL_MS) {
          cachedApiEntries = (cached.registry?.entries ?? [])
            .filter((e) => e?.source === 'api')
            .map((e) => ({ ...e }));
          if (cachedApiEntries.length > 0) {
            this.apiFetchedAt = cached.fetchedAt;
            this.lastApiAttemptAt = Math.max(this.lastApiAttemptAt, cached.fetchedAt);
          }
        }
      }
    } catch (err) {
      logger.warn(`[modelRegistry] cache load failed: ${err instanceof Error ? err.message : String(err)}`);
    }
    // 캐시를 한 번 읽기 전까지는 저장을 미뤄 두었다 — 먼저 쓰면 아직 안 읽은 API 결과를 덮어 버린다.
    this.cacheLoaded = true;
    if (this.savePending) {
      this.savePending = false;
      this.scheduleSave();
    }

    // 공개 문서 시드 + 캐시 API 결과(+관측분) 머지로 임시 레지스트리 구성
    this.apiEntries = cachedApiEntries;
    this.checkedAt = Date.now();
    this.rebuild();
    this.emit();
    logger.info(`[modelRegistry] initial: seed=${MODEL_SEED_ENTRIES.length} cached-api=${cachedApiEntries.length} observed=${this.observed.size} total=${this.registry.entries.length} mix=${this.registry.sourceMix}`);

    // §4 (상태바 모델 칸 ⑦) — 첫 목록을 이미 내보낸 뒤에 묻는다(엔진이 늦어도 화면이 기다리지 않는다).
    const listChanged = await this.askCliModels(await this.currentBinIdentity());
    this.rebuild();
    this.emit();
    if (listChanged) this.scheduleSave();

    // 캐시 fresh 면 API 재fetch 생략
    if (cachedApiEntries.length > 0) return;

    const apiKey = process.env.ANTHROPIC_API_KEY;
    if (!apiKey) {
      logger.info('[modelRegistry] ANTHROPIC_API_KEY not set — seed + observed mode (no api enrichment)');
      return;
    }

    if (await this.fetchApiAndMerge(apiKey)) this.emit();
  }

  /**
   * `/v1/models` 를 한 번 부르고 성공하면 머지·캐시 저장까지 한다. 성공 여부를 돌려준다.
   * 시각 둘을 여기서만 갱신한다 — 신선도(`apiFetchedAt`)는 성공만, 재시도 간격(`lastApiAttemptAt`)은 시도마다.
   */
  private async fetchApiAndMerge(apiKey: string): Promise<boolean> {
    this.lastApiAttemptAt = Date.now();
    try {
      const apiEntries = await this.fetchFromApi(apiKey);
      this.apiEntries = apiEntries;
      this.apiFetchedAt = Date.now();
      this.checkedAt = this.apiFetchedAt;
      this.rebuild();
      await this.saveCache();
      logger.info(`[modelRegistry] api-fresh: seed=${MODEL_SEED_ENTRIES.length} api=${apiEntries.length} observed=${this.observed.size} total=${this.registry.entries.length} mix=${this.registry.sourceMix}`);
      return true;
    } catch (err) {
      logger.warn(`[modelRegistry] /v1/models fetch failed — keeping current list: ${err instanceof Error ? err.message : String(err)}`);
      return false;
    }
  }

  /** §4 (상태바 모델 칸 ③(나)) — 주기 확인(20초 스윕). 실행본이 그대로면 `--help` 를 안 띄우고 API 는 `isApiRefreshDue` 일 때만. 바뀐 것이 있을 때만 방송한다. */
  refreshIfDue(): Promise<void> {
    return this.runCoalesced(() => this.refreshCore('periodic'));
  }

  /**
   * §4 (상태바 모델 칸 ③) — **모델 창을 열 때 한 번 더 확인.** 끝난 뒤의 레지스트리를 돌려준다.
   * 바뀐 것이 없어도 `checkedAt` 은 지금으로 옮긴다 — 창 머리의 "목록 확인 N분 전" 이 방금 확인한 사실을 말하게.
   */
  async refreshNow(): Promise<ModelRegistry> {
    await this.runCoalesced(() => this.refreshCore('manual'));
    return this.registry;
  }

  /** 앞선 확인이 끝난 뒤에 이어서 돈다(부팅·CLI 재설치 — 건너뛰면 안 되는 확인). */
  private runSerialized(task: () => Promise<void>): Promise<void> {
    const prev = this.inFlight ?? Promise.resolve();
    const run: Promise<void> = prev
      .then(task)
      .catch((err) => {
        logger.warn(`[modelRegistry] refresh failed: ${err instanceof Error ? err.message : String(err)}`);
      })
      .finally(() => {
        if (this.inFlight === run) this.inFlight = null;
      });
    this.inFlight = run;
    return run;
  }

  /** 이미 확인이 돌고 있으면 **그것을 기다린다**(주기·수동 — 같은 확인을 겹쳐 돌릴 이유가 없다). */
  private runCoalesced(task: () => Promise<void>): Promise<void> {
    if (this.inFlight) return this.inFlight;
    return this.runSerialized(task);
  }

  private async refreshCore(mode: 'periodic' | 'manual'): Promise<void> {
    let changed = false;

    const identity = await this.currentBinIdentity();
    if (identity !== this.effortBinIdentity) {
      logger.info(`[modelRegistry] claude binary changed (${this.effortBinIdentity ?? 'none'} -> ${identity || 'none'}) — rescanning --help (effort levels · native model aliases)`);
      if (await this.rescanCliHelp(identity)) changed = true;
    }

    const cliDue = isCliModelListDue({
      now: Date.now(),
      identity,
      askedIdentity: this.cliModelsAskedIdentity,
      answeredAt: this.cliModelsAnsweredAt,
      lastAttemptAt: this.cliModelsAttemptAt,
    }, mode);
    if (cliDue && await this.askCliModels(identity)) {
      changed = true;
      this.scheduleSave();
    }

    const apiKey = process.env.ANTHROPIC_API_KEY;
    const due = isApiRefreshDue({
      now: Date.now(),
      hasKey: !!apiKey,
      fetchedAt: this.apiFetchedAt,
      lastAttemptAt: this.lastApiAttemptAt,
    }, mode);
    if (due && apiKey && await this.fetchApiAndMerge(apiKey)) changed = true;

    if (changed) {
      this.checkedAt = Date.now();
      this.rebuild();
      this.emit();
      return;
    }
    if (mode === 'manual') {
      this.checkedAt = Date.now();
      // 내용은 그대로라 방송하지 않는다 — REST 응답이 이 값을 싣고, 다음 스냅샷이 나머지 창에 나른다.
      this.registry = { ...this.registry, checkedAt: this.checkedAt };
    }
  }

  /**
   * §4 (상태바 모델 칸 ③(다)) — 대화록에서 본 모델 ID 를 배운다(`readContextInfo` 의 한도 조회 자리 — 실제 API 응답이라 가짜가 없다). 이미 본 원문은 Set 으로 거른다.
   * 새 ID 면 레지스트리를 다시 짜되 방송·저장은 미룬다 — 스냅샷 조립 안이라 곧장 방송하면 조립 중에 또 조립이 돈다.
   */
  noteObservedModel(raw: unknown): void {
    if (typeof raw !== 'string' || raw.length === 0) return;
    if (this.observedRawSeen.has(raw)) return;
    if (this.observedRawSeen.size >= OBSERVED_RAW_MEMO_MAX) this.observedRawSeen.clear();
    this.observedRawSeen.add(raw);

    const id = normalizeObservedModelId(raw);
    if (!id || this.observed.has(id)) return;
    // 엔진 목록(`cli`)은 통째로 바뀐다 — 거기에만 있는 ID 는 관측으로도 남겨야 엔진이 뺀 뒤에 쓰던 모델이 사라지지 않는다.
    if (this.registry.entries.some((e) => e.id === id && (e.source === 'seed' || e.source === 'api'))) return;
    const family = parseFamilyFromFullId(id);
    if (!family) return;

    this.observed.set(id, { id, family, source: 'observed', observedAt: Date.now() });
    this.trimObserved();
    this.rebuild();
    logger.info(`[modelRegistry] learned model id from local transcripts: ${id}`);
    this.scheduleEmit();
    this.scheduleSave();
  }

  /** 캐시에서 읽은 관측분을 합친다 — 부팅 전에 이미 배운 것이 있으면 그것을 지우지 않는다. */
  private absorbObserved(entries: readonly ModelRegistryEntry[]): void {
    for (const e of entries) {
      const id = normalizeObservedModelId(e?.id);
      if (!id || this.observed.has(id)) continue;
      const family = parseFamilyFromFullId(id);
      if (!family) continue;
      this.observed.set(id, {
        id,
        family,
        source: 'observed',
        observedAt: typeof e.observedAt === 'number' && Number.isFinite(e.observedAt) ? e.observedAt : 0,
      });
    }
    this.trimObserved();
  }

  private trimObserved(): void {
    if (this.observed.size <= MODEL_REGISTRY_OBSERVED_MAX) return;
    const kept = capObservedEntries([...this.observed.values()], MODEL_REGISTRY_OBSERVED_MAX);
    this.observed = new Map(kept.map((e) => [e.id, e]));
  }

  private scheduleEmit(): void {
    if (this.emitTimer) return;
    this.emitTimer = setTimeout(() => {
      this.emitTimer = null;
      this.emit();
    }, OBSERVED_EMIT_DELAY_MS);
    this.emitTimer.unref?.();
  }

  private scheduleSave(): void {
    if (!this.cacheLoaded) {
      this.savePending = true;
      return;
    }
    if (this.saveTimer) return;
    this.saveTimer = setTimeout(() => {
      this.saveTimer = null;
      void this.saveCache();
    }, OBSERVED_SAVE_DELAY_MS);
    this.saveTimer.unref?.();
  }

  /** 공개 문서 시드 + `/v1/models` API entries(+엔진 목록·관측분) 머지 — 규칙은 순수 함수 둘(테스트됨). */
  private buildMerged(apiEntries: ModelRegistryEntry[]): ModelRegistry {
    const sourceMix: ModelRegistry['sourceMix'] =
      apiEntries.length > 0 ? 'api-merged' : 'seed-only';
    return {
      entries: mergeObservedEntries(mergeSeedAndApiEntries(apiEntries), [...this.cliModels, ...this.observed.values()]),
      updatedAt: Date.now(),
      ...(this.checkedAt > 0 ? { checkedAt: this.checkedAt } : {}),
      ...(this.cliModelsAnsweredAt > 0 ? { cliModelsAt: this.cliModelsAnsweredAt } : {}),
      sourceMix,
      // §4 — CLI --help 에서 파싱한 effort 등급·네이티브 별칭을 registry 에 실어 같은 WS/REST 경로로 전파.
      effortLevels: this.cliEffortLevels,
      nativeModelAliases: this.cliNativeAliases,
    };
  }

  /** `/v1/models` 호출 — family 추론 가능한 항목만 채택. */
  private async fetchFromApi(apiKey: string): Promise<ModelRegistryEntry[]> {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(API_URL, {
        method: 'GET',
        headers: {
          'x-api-key': apiKey,
          'anthropic-version': API_VERSION,
        },
        signal: ctl.signal,
      });
      if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      }
      const json = (await res.json()) as ApiResponse;
      const out: ModelRegistryEntry[] = [];
      for (const m of json.data ?? []) {
        const entry = mapApiModelEntry(m);
        if (entry) out.push(entry);
      }
      return out;
    } finally {
      clearTimeout(timer);
    }
  }


  private async loadCache(): Promise<CachedRegistry | null> {
    try {
      const raw = await fs.readFile(CACHE_FILE, 'utf-8');
      const parsed = JSON.parse(raw) as Partial<CachedRegistry>;
      if (!parsed?.registry?.entries) return null;
      // `fetchedAt` 이 없거나 0 이면 API 결과가 없는 파일(관측분만 저장된 것) — 버리지 않고 0 으로 읽는다.
      const fetchedAt = typeof parsed.fetchedAt === 'number' && Number.isFinite(parsed.fetchedAt) ? parsed.fetchedAt : 0;
      return {
        registry: parsed.registry,
        fetchedAt,
        observed: Array.isArray(parsed.observed) ? parsed.observed : [],
        cliModels: Array.isArray(parsed.cliModels) ? parsed.cliModels : [],
      };
    } catch {
      return null;
    }
  }

  private async saveCache(): Promise<void> {
    try {
      await fs.mkdir(CACHE_DIR, { recursive: true });
      const payload: CachedRegistry = {
        registry: this.registry,
        // 관측분 저장이 API 신선도를 늘리면 안 된다 — 성공한 조회 시각을 그대로 적는다.
        fetchedAt: this.apiFetchedAt,
        observed: capObservedEntries([...this.observed.values()], MODEL_REGISTRY_OBSERVED_MAX),
        cliModels: this.cliModels.map((e) => e.id),
      };
      await fs.writeFile(CACHE_FILE, JSON.stringify(payload, null, 2), 'utf-8');
    } catch (err) {
      logger.warn(`[modelRegistry] cache save failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

export const modelRegistryService = new ModelRegistryService();
