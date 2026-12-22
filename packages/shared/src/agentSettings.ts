/** 에이전트 설정의 기본값 · 도구 목록 · 선택지(§4 설정 3층). */
import type { AgentConfig, ModelRegistry, ModelRegistryEntry } from './types.js';
import { parseFamilyFromFullId, MODEL_CONTEXT_LIMITS, MODEL_PRICING, resolveAliasToLatest, parseModelSemver, normalizeModelId } from './modelPricing.js';

// ─── 에이전트 설정 ───

/** 선택 가능한 모델 패밀리 (드롭다운 · JSONL ID 파싱 기준). CLI `--model`도 이 값을 그대로 받음. */
export const AVAILABLE_AGENT_MODELS: readonly string[] = [
  'opus', 'sonnet', 'haiku', 'fable',
];

/**
 * §4 (상태바 모델 칸 ③⑤) — 설치본 `--help` 를 못 읽었을 때 "CLI 가 bare 별칭을 스스로 latest 로 해소한다"고 믿는 최소 집합.
 * 도움말은 예시("e.g.")라 전부를 적지 않으므로 파싱 결과에 늘 합친다. 밖의 별칭은 레지스트리 latest 풀ID 로 치환된다 — 옛 판 CLI 가 모르는 별칭을 bare 로 받으면 opus 로 조용히 떨어졌다.
 */
export const CLI_NATIVE_MODEL_ALIASES_FALLBACK: readonly string[] = ['opus', 'sonnet', 'haiku'];

/** §4 (상태바 모델 칸 ③⑤) — 지금 설치본이 bare 로 받는 별칭 = 폴백 셋 ∪ 레지스트리가 `--help` 에서 읽은 것. 서버 `buildConfigArgs` 가 치환 여부를 가른다. */
export function listNativeModelAliases(registry?: ModelRegistry | null): readonly string[] {
  const scanned = registry?.nativeModelAliases;
  if (!scanned || scanned.length === 0) return CLI_NATIVE_MODEL_ALIASES_FALLBACK;
  const out = [...CLI_NATIVE_MODEL_ALIASES_FALLBACK];
  for (const alias of scanned) if (!out.includes(alias)) out.push(alias);
  return out;
}

/**
 * 버전 드롭다운 풀ID 시드 — 출처는 공개 문서(모델 개요표·Claude Code 모델 설정 문서). 실행본 스캔 ❌(약관 §3 역설계 금지). 비면 패밀리 목록·드롭다운이 빈다.
 * 새 모델은 `/v1/models`(키가 있을 때)와 엔진 응답(§4 상태바 모델 칸 ⑦)이 먼저 알려 주지만 단가는 여기만 안다 — 새 모델이 나오면 갱신한다(날짜형 변형 ❌).
 * ⚠ alias 해소에도 쓰인다 — 설치본 도움말이 적지 않은 별칭(`listNativeModelAliases` 밖)은 `subAgentManager` 가 여기 latest 로 바꾼다. 그 경로에선 뒤처지면 최신을 골라도 구모델이 뜬다.
 */
export const AVAILABLE_AGENT_MODEL_FULL_IDS: readonly string[] = [
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-fable-5',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-opus-5',
  'claude-sonnet-5-6',
  'claude-sonnet-5-5',
  'claude-sonnet-5',
  'claude-haiku-5-5',
  'claude-haiku-4-5',
  'claude-opus-4-8',
  'claude-opus-4-7',
  'claude-opus-4-6',
  'claude-sonnet-4-6',
  'claude-sonnet-4-5',
];

/** §4 — 시드 → `ModelRegistryEntry[]`(`ModelRegistryService` 가 부팅 때 먼저 적재). */
export const MODEL_SEED_ENTRIES: readonly ModelRegistryEntry[] = AVAILABLE_AGENT_MODEL_FULL_IDS.map((id): ModelRegistryEntry => {
  const family = parseFamilyFromFullId(id);
  return {
    id,
    family: family ?? 'opus',
    contextWindow: MODEL_CONTEXT_LIMITS[id],
    pricing: MODEL_PRICING[id],
    source: 'seed',
  };
});

/** §4 (상태바 모델 칸 ③(나)) — `/v1/models` 가 낡았다고 보는 나이(ms). 부팅 캐시 신선도와 켜 둔 동안의 재조회 주기가 같이 쓴다. */
export const MODEL_REGISTRY_API_TTL_MS = 6 * 60 * 60 * 1000;

/** §4 (상태바 모델 칸 ③(나)) — `/v1/models` 가 실패했을 때 다시 두드리기까지 기다리는 시간(ms). */
export const MODEL_REGISTRY_RETRY_MS = 15 * 60 * 1000;

/**
 * §4 (상태바 모델 칸 ③) — 모델 창을 열 때의 "한 번 더 확인" 하한(ms).
 * 창을 연달아 열고 닫아도 API 는 이 간격 안에서 한 번만 부른다(실행본 확인은 싸서 매번 한다).
 */
export const MODEL_REGISTRY_MANUAL_REFRESH_FLOOR_MS = 5 * 60 * 1000;

/** §4 (상태바 모델 칸 ⑦) — 켜 둔 동안 엔진에 모델 목록을 다시 묻는 간격(ms). 실행본이 바뀌면 이 값과 무관하게 바로 묻는다. */
export const MODEL_REGISTRY_CLI_TTL_MS = 60 * 60 * 1000;

/** §4 (상태바 모델 칸 ⑦) — 창을 열 때 엔진에 다시 묻는 하한(ms). 로컬 자식 하나라 API 보다 짧다. */
export const MODEL_REGISTRY_CLI_MANUAL_FLOOR_MS = 30 * 1000;

/**
 * §4 (상태바 모델 칸 ③(다)) — 대화록에서 배운 모델 ID 를 캐시에 남기는 개수 상한.
 * 한 번 본 모델은 낡지 않아 시간 만료를 두지 않으므로 **개수**로 막는다(§9 — 키 개수엔 캡이 없다).
 */
export const MODEL_REGISTRY_OBSERVED_MAX = 64;

/** §4 — alias ∪ 풀ID(`--model` 가드). 시드 한정 — `buildConfigArgs` 는 런타임 레지스트리를 먼저 본다. */
export const AVAILABLE_AGENT_MODEL_IDS: readonly string[] = [
  ...AVAILABLE_AGENT_MODELS,
  ...AVAILABLE_AGENT_MODEL_FULL_IDS,
];

/** §4 — Opus 패밀리인가(1M 토글 노출/적용 가드). */
export function isOpusModel(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  if (modelId === 'opus') return true;
  return /^claude-opus-/.test(modelId);
}

/**
 * §4 — Effort 칸이 열리는 패밀리. 공식 개요표(2026-10-15)가 넷 다 effort 기본값을 적고 2.1.300 실측에서 옛 Sonnet/Haiku 4.5 도 `--effort` 를 받았다.
 * 레지스트리가 새로 알린 패밀리는 열기로 정하기 전엔 넣지 않는다.
 */
export const EFFORT_MODEL_FAMILIES: readonly string[] = ['opus', 'fable', 'sonnet', 'haiku'];

/** Effort 칸을 열어도 되는 모델인가(alias·풀ID 모두, 풀ID 는 패밀리로 접는다). 로컬·코덱스 버블은 부르는 쪽이 가린다. */
export function supportsEffortSelection(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  if (EFFORT_MODEL_FAMILIES.includes(modelId)) return true;
  const family = parseFamilyFromFullId(modelId);
  return family !== undefined && EFFORT_MODEL_FAMILIES.includes(family);
}

/** §4 (스트림 3종 ①) — 중첩 서브에이전트 텍스트 전달. 기본 켬이라 명시 `false` 만 끔 — 서버 인자와 클라 체크박스가 이 함수 하나를 본다. */
export function isForwardSubagentTextEnabled(value: boolean | undefined): boolean {
  return value !== false;
}

/** §4 — 확장 사고가 켜져 있는가: 명시 `false` 만 끔(설치본 스키마 `alwaysThinkingEnabled` 의 "absent or true → enabled"). 서버 설정 조립·클라 체크박스가 같이 쓴다. */
export function isThinkingEnabled(value: boolean | undefined): boolean {
  return value !== false;
}

/**
 * §4 — 사고를 끌 수 없는 모델(공개 문서 근거 있는 ID 만): 개요표 "Adaptive (always on)" 인 Opus 5.6·5.5·Sonnet 5.6·Fable 5.2·5.1 과 Fable 5. API 가 `thinking: disabled` 를 400 으로 거부한다(확인 2026-10-15, Fable 5.2 는 2026-11-10, 5.6 은 2026-12-22).
 * 끌 수 있는 Sonnet 5.5(`between_tools`)·근거 없는 Haiku 5.5 는 넣지 않는다 — 모르는 것을 잠그지 않는다.
 */
export const THINKING_ALWAYS_ON_MODEL_IDS: readonly string[] = [
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-fable-5',
  'claude-opus-5-6',
  'claude-opus-5-5',
  'claude-sonnet-5-6',
];

/** §4 — 이 모델은 사고를 끌 수 없는가(설정창 잠금·상태바 「확장 사고 꺼짐」 칸이 같이 쓴다). alias 는 지금 가리키는 최신 풀ID 로 본다(레지스트리 latest, 없으면 시드). */
export function isThinkingAlwaysOnModel(modelId: string | undefined | null, registry?: ModelRegistry | null): boolean {
  if (!modelId) return false;
  let full = modelId;
  if (AVAILABLE_AGENT_MODELS.includes(modelId)) {
    const latest = resolveAliasToLatest(modelId, registry)
      ?? AVAILABLE_AGENT_MODEL_FULL_IDS
        .filter((id) => parseFamilyFromFullId(id) === modelId)
        .sort((a, b) => {
          const [aMaj, aMin] = parseModelSemver(a);
          const [bMaj, bMin] = parseModelSemver(b);
          return bMaj - aMaj || bMin - aMin;
        })[0];
    if (!latest) return false;
    full = latest;
  }
  return THINKING_ALWAYS_ON_MODEL_IDS.includes(normalizeModelId(full));
}

/**
 * §4 (Fast 모드) — ID 에 `opus-5` 가 있을 때만(그 밖은 CLI 가 사유 없이 `off`, 실측). bare `'opus'` 는 true(CLI 가 latest 로 해소), `[1m]` 은 그대로.
 * Opus 4.8 은 뺀다 — Fast 가 2026-10-30 폐지·11-30 제거되고 제거 뒤엔 그 요청이 오류로 끝나 표준으로 내려가지 않는다(CLI 2.1.316 변경 기록, §4 Fast 모드 (4)).
 */
export function supportsFastMode(modelId: string | undefined | null): boolean {
  if (!modelId) return false;
  const id = modelId.toLowerCase();
  if (id === 'opus') return true;
  return id.includes('opus-5');
}

/** JSONL model ID → 패밀리(임의 패밀리 수용 — 새 패밀리 세션도 버블에 뜬다). 실패 시 undefined. */
export function parseModelFamily(modelId: string | undefined | null): string | undefined {
  return parseFamilyFromFullId(modelId);
}

/** §4 — 드롭다운 패밀리 = 레지스트리 패밀리 ∪ 기본 3종(opus/sonnet/haiku 먼저, 나머지 알파벳순). 레지스트리가 비어도 기본 3종은 있다. */
export function listModelFamilies(registry?: ModelRegistry | null): string[] {
  const found = new Set<string>(AVAILABLE_AGENT_MODELS);
  for (const e of registry?.entries ?? []) {
    if (e.family) found.add(e.family);
  }
  const known = AVAILABLE_AGENT_MODELS.filter((f) => found.has(f));
  const extra = [...found].filter((f) => !AVAILABLE_AGENT_MODELS.includes(f)).sort();
  return [...known, ...extra];
}

/**
 * §4 — 공식 도구 표(`code.claude.com/docs/en/tools-reference`, 2.1.334) 53종 대조본(표의 "Removed" 행은 `LEGACY_AGENT_TOOLS`).
 * `AVAILABLE_AGENT_TOOLS` 에서 빠진 도구는 어느 검사에도 안 걸려 회귀로 고정한다. 대조 절차는 `scripts/claude-compat.mjs`.
 */
export const CLI_BUILTIN_TOOLS: readonly string[] = [
  'Agent', 'Artifact', 'AskUserQuestion', 'Bash', 'CronCreate', 'CronDelete', 'CronList',
  'Edit', 'EndConversation', 'EnterPlanMode', 'EnterWorktree', 'ExitPlanMode', 'ExitWorktree',
  'Glob', 'Grep', 'ListAgents', 'ListMcpResourcesTool', 'ListPlugins', 'ListSkills', 'LSP',
  'Monitor', 'NotebookEdit', 'PowerShell', 'propose_skills', 'PushNotification', 'Read',
  'ReadMcpResourceTool', 'RemoteTrigger', 'REPL', 'ReportFindings', 'ScheduleWakeup',
  'SearchPlugins', 'SearchSkills', 'SendFeedback', 'SendMessage', 'SendUserFile',
  'ShareOnboardingGuide', 'Skill', 'SubagentHandback', 'SuggestPluginInstall', 'SuggestSkills',
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskStop', 'TaskUpdate', 'TodoWrite', 'ToolSearch',
  'WaitForMcpServers', 'WebFetch', 'WebSearch', 'Workflow', 'Write',
];

/**
 * §4 — 공식 표에는 없지만 설치본 `init`(`--tools default`)이 기본으로 켜는 도구. 빠뜨리면 그 기능이 우리 에이전트에만 없다.
 * `DesignSync` = `/design-sync` 의 몸체(2.1.334 실측 · 공개 변경 기록).
 */
export const CLI_UNDOCUMENTED_TOOLS: readonly string[] = ['DesignSync'];

/** §4 — `init` 이 보고하는 이름 → 우리가 `--tools` 로 보내는 이름. `--tools Agent` 로 켜도 `init` 은 옛 이름 `Task` 로 적는다(2.1.334 실측). */
export const CLI_TOOL_WIRE_ALIASES: Readonly<Record<string, string>> = { Task: 'Agent' };

/**
 * §4 — 공식 표에서 사라졌지만 계속 보내는 이름(`Bash`·`Monitor`·`Task*`·`Edit`·`Read` 로 갈렸다). CLI 가 모르는 이름을 거부하지 않아(실측) 남겨도 잃는 게 없고,
 * 살아 있는 별칭이면 지울 때 능력을 뺏는다. 제거가 확인되면 이 배열만 비운다.
 */
export const LEGACY_AGENT_TOOLS: readonly string[] = ['BashOutput', 'KillShell', 'MultiEdit', 'TaskOutput'];

/**
 * §4 — 대조를 마친 마지막 판. `scripts/claude-compat.mjs` 가 공개 변경 기록에서 이 판 이후 항목만 추린다 — 대조를 마치면 올린다.
 */
export const CLAUDE_COMPAT_BASELINE_VERSION = '2.1.334';

/**
 * §4 — `init` 도구 목록 중 우리 목록에 없는 이름(별칭을 거친 뒤). 빈 배열이면 어긋남 없음.
 * 거꾸로(우리에만 있는 이름)는 보지 않는다 — 플랜·플랫폼·모드에 따라 안 켜지는 도구가 많아 "사라짐"으로 읽을 수 없다.
 */
export function toolsMissingFromCatalog(observed: readonly string[], catalog: readonly string[] = AVAILABLE_AGENT_TOOLS): string[] {
  const known = new Set(catalog);
  const out: string[] = [];
  for (const name of observed) {
    const ours = CLI_TOOL_WIRE_ALIASES[name] ?? name;
    if (!known.has(ours) && !out.includes(ours)) out.push(ours);
  }
  return out;
}

/** §4 규약 (3) — 선택 가능한 내장 도구. `--tools` 를 늘 명시하므로 여기 없는 도구는 에이전트에게 없다(능력의 상한). ⚠ 새 도구를 넣으면 `AGENT_TOOLS_BACKFILL_GEN` 을 올린다. */
export const AVAILABLE_AGENT_TOOLS: readonly string[] = [
  // ── 파일·검색 ──
  'Read', 'Write', 'Edit', 'Glob', 'Grep', 'NotebookEdit',
  // ── 실행 ──
  //   `PowerShell` 은 Windows 네이티브 셸 도구다. 우리 주력 플랫폼인데 목록에 없어서, 윈도우
  //   에이전트가 PowerShell 을 쓰려면 `Bash` 안에서 우회하는 수밖에 없었다.
  'Bash', 'PowerShell',
  // ── 코드 인텔리전스 ──
  //   정의로 점프·참조 찾기·타입 오류 보고. IDE(§5.5)를 얹어 놓고 정작 에이전트에게는 이 도구가
  //   없어서, 우리 에이전트는 텍스트 검색으로만 코드를 읽었다.
  'LSP',
  // ── 위임·오케스트레이션 ──
  // `SubagentHandback` 을 빼면 위임받은 자식이 부모 대화에 결과를 건넬 길이 없다.
  'Agent', 'Workflow', 'ListAgents', 'SendMessage', 'SubagentHandback', 'TaskStop',
  // ── 작업(Task) 장부 ──
  //   `TaskCreated`/`TaskCompleted` 훅이 발화하는 바로 그 도구들이다(§3.6). 이게 없으면 훅을
  //   등록해도 영영 한 건도 오지 않는다 — 목표 창(§5.5 #17-17)과 한 쌍으로 다룬다.
  'TaskCreate', 'TaskGet', 'TaskList', 'TaskUpdate', 'TodoWrite',
  // ── 모드·워크트리 ──
  // 들어가는 쪽(`EnterPlanMode`·`EnterWorktree`)이 없으면 세션 도중엔 들어갈 수단이 없다.
  'EnterPlanMode', 'ExitPlanMode', 'EnterWorktree', 'ExitWorktree',
  // ── 사용자에게 닿는 것 ──
  //   `PushNotification` 은 데스크톱 알림 + Remote Control 연결 시 폰 푸시까지 간다.
  'AskUserQuestion', 'PushNotification', 'SendUserFile', 'RemoteTrigger',
  'SendFeedback', 'ShareOnboardingGuide', 'ReportFindings', 'EndConversation',
  // ── 예약 실행 ──
  'ScheduleWakeup', 'CronCreate', 'CronList', 'CronDelete',
  // ── 웹·산출물 ──
  'WebSearch', 'WebFetch', 'Artifact', 'DesignSync',
  // ── 스킬·플러그인 ──
  //   `List*`·`Search*`·`Suggest*`·`propose_skills` 는 클라우드·데스크톱 앱 세션에서만 켜진다 — 여기서 빼면 그런 세션에서도 없다.
  'Skill', 'ListSkills', 'SearchSkills', 'SuggestSkills', 'propose_skills',
  'ListPlugins', 'SearchPlugins', 'SuggestPluginInstall',
  // ── 코드 실행 ──
  //   Code Mode 를 켰을 때만 켜진다. 빼 두면 Code Mode 세션의 도구 호출 길이 막힌다.
  'REPL',
  // ── 배경 관찰 ──
  'Monitor',
  // ── MCP ──
  'ToolSearch', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'WaitForMcpServers',
  // ── 공식 표에서 내려갔지만 계속 실어 보내는 이름 (위 주석 참고) ──
  ...LEGACY_AGENT_TOOLS,
];

/**
 * §5.5 #17-17 ⑨ — 복원 때 한 번 채우는 도구 = 전체 목록(옛 설정엔 화면에 없어서 빠진 도구가 있다). 복원 경로에서만 채운다(이후 해제는 되살리지 않는다).
 * 손으로 나열하지 마라 — 새 도구 때 잊으면 옛 에이전트만 영영 못 갖는다.
 */
export const BACKFILL_AGENT_TOOLS: readonly string[] = [...AVAILABLE_AGENT_TOOLS];

/**
 * §4 — 백필 세대: 이보다 낮은 설정에만 한 번 돈다(없으면 매 복원마다 해제한 도구를 되살린다). ⚠ 새 도구를 넣으면 `AGENT_TOOLS_GEN_ADDITIONS` 에 적고 1 올려라.
 * 세대: 1 `TodoWrite` · 2 공식 표 45종 · 3 `SubagentHandback` · 4 2.1.334 대조(공식 표 8종 + `DesignSync`).
 */
export const AGENT_TOOLS_BACKFILL_GEN = 4;

/** §4 — 세대 차분 백필이 시작되는 세대. 이 도장 이상인 설정은 그 뒤 세대의 새 도구만 받는다(전체를 채우면 좁혀 둔 에이전트에 끈 도구가 되살아난다). */
const AGENT_TOOLS_DELTA_FROM_GEN = 3;

/** §4 — 세대마다 새로 생긴 도구(세대 4 부터). 키의 최댓값은 `AGENT_TOOLS_BACKFILL_GEN` 과 같아야 한다(시험이 본다). */
export const AGENT_TOOLS_GEN_ADDITIONS: Readonly<Record<number, readonly string[]>> = {
  4: [
    'DesignSync', 'ListSkills', 'SearchSkills', 'SuggestSkills', 'propose_skills',
    'ListPlugins', 'SearchPlugins', 'SuggestPluginInstall', 'REPL',
  ],
};

/**
 * §4 — 세대 도장 전 한 번만 새 도구를 채운다. 대상 셋(오버라이드·옛 저장분·전역 프리셋 `UserDefaults.agentConfig`) — 프리셋을 빼면 새 에이전트 전부의 상한이 되고 회복되지 않는다.
 * `tools` 가 없으면 그대로 — "고르지 않았다"이지 "비워 뒀다"가 아니다. 세대 3 이상이면 그 뒤 세대의 차분만, 그 밖(옛 설정)은 전체를 채운다.
 */
export function backfillAgentTools<T extends Partial<AgentConfig>>(config: T): T {
  if (!Array.isArray(config.tools)) return config;
  const gen = config.toolsBackfillGen ?? 0;
  if (gen >= AGENT_TOOLS_BACKFILL_GEN) return config;
  let pool: readonly string[] = BACKFILL_AGENT_TOOLS;
  if (gen >= AGENT_TOOLS_DELTA_FROM_GEN) {
    const added: string[] = [];
    for (let g = gen + 1; g <= AGENT_TOOLS_BACKFILL_GEN; g += 1) added.push(...(AGENT_TOOLS_GEN_ADDITIONS[g] ?? []));
    pool = added;
  }
  const missing = pool.filter((t, i) => !config.tools!.includes(t) && pool.indexOf(t) === i);
  // 채울 게 없어도 도장은 찍는다 — 안 그러면 다음 복원에서 또 판정하러 들어온다.
  return { ...config, tools: [...config.tools, ...missing], toolsBackfillGen: AGENT_TOOLS_BACKFILL_GEN };
}

/** §5.3 #12-2 — AskUserQuestion 요청 타임아웃(60s, permissionBroker 와 같은 창) */
export const ASK_USER_QUESTION_TIMEOUT_MS = 60_000;

/** §4 — 옵션창 Version 탭: 설치본 하나당 `--version` probe 타임아웃(정상 응답 수십 ms) */
export const CLAUDE_VERSION_PROBE_TIMEOUT_MS = 2_500;

/** §4 — 옵션창 Version 탭: 다중 설치본 스캔 때 probe 할 최대 후보 수(폭주 가드) */
export const CLAUDE_INSTALL_SCAN_MAX = 24;
