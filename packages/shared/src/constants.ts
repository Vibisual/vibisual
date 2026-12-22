import type {
  AgentEngineKind,
  BubbleType,
  AgentConfig,
  UiLocale,
  StreamDensity,
  CommandDispatchMode,
  CommandErrorCode,
  AgentMemoryScope,
  PreviewDevicePreset,
  StoryboardPresetId,
  StoryboardPreset,
  BuiltinSlashCommand,
  TidyBand,
  TidySort,
  TidyGeometry,
  AppThemeFamily,
  AppThemeShade,
  AppThemeToken,
} from './types.js';
export type { ModelPricing, ModelFamily, KnownModelFamily, ModelRegistry, ModelRegistryEntry } from './types.js';
export * from './bubbleStyles.js';
export * from './retentionPolicy.js';
export * from './processGuardSettings.js';
export * from './workspaceFileKinds.js';
export * from './externalFolderRules.js';
export * from './fileBubbleFaces.js';
export * from './modelPricing.js';
export * from './engineSetup.js';
export * from './pipelineTemplates.js';
import { CONTEXT_SOURCE_IDS, CONTEXT_SPAWN_SWITCHES } from './contextSources.js';
export * from './contextSources.js';
export * from './sessionMemos.js';
export * from './autoAgent.js';
import { cardEndpointRefs } from './agentReports.js';
export * from './agentReports.js';
export * from './sessionGoal.js';
export * from './remoteAccess.js';
export * from './agentLinks.js';
export * from './debugLaunch.js';
export * from './localLlm.js';
export * from './codexModels.js';
export * from './scriptShelf.js';
export * from './costMap.js';
export * from './contextInsurance.js';
export * from './auditBoundary.js';
import { SPEC_REQUIRED_MAX, SPEC_STOP_RETRY_DEFAULT } from './specReadingGate.js';
export * from './specReadingGate.js';
import { AVAILABLE_AGENT_TOOLS, AGENT_TOOLS_BACKFILL_GEN } from './agentSettings.js';
export * from './agentSettings.js';
import { ENGINE_DEFAULT_PERMISSION_MODE, AGENT_COMPACT_COMMAND } from './agentCliOptions.js';
export * from './agentCliOptions.js';
export * from './cmdTerminal.js';
export * from './contiSpec.js';
export * from './toolPermissions.js';
export * from './agentCardRules.js';

// ─── UI 다국어 (i18n) ───

/** 로케일별 메타데이터 */
export const LOCALE_META: Record<UiLocale, { nativeName: string }> = {
  en: { nativeName: 'English' },
  fr: { nativeName: 'Français' },
  de: { nativeName: 'Deutsch' },
  hi: { nativeName: 'हिन्दी' },
  id: { nativeName: 'Indonesia' },
  it: { nativeName: 'Italiano' },
  ja: { nativeName: '日本語' },
  ko: { nativeName: '한국어' },
  'pt-BR': { nativeName: 'Português' },
  'es-419': { nativeName: 'Español (LatAm)' },
  es: { nativeName: 'Español' },
  'zh-CN': { nativeName: '中文' },
};

// ─── 네트워크 ───

export const DEFAULT_PORT = 4800;
export const WS_PATH = '/ws';
export const RECONNECT_BASE_DELAY = 1000;
/** 재연결 간격의 상한(ms). 횟수 상한은 없다 — 붙을 때까지 잇는다. */
export const RECONNECT_MAX_DELAY = 30_000;
export const WS_BATCH_INTERVAL = 16;

/**
 * 스트림 이벤트 전용 클라 반영 주기(ms, 스냅샷 16ms 와 별개). StreamRenderer 는 반영마다 버퍼 전체(최대 4000)를 다시 파싱해 16ms 면 프레임 예산을 넘긴다
 * — 묶어서 빈도를 ~3배 낮춘다(20Hz 도 라이브로 보인다).
 */
export const WS_STREAM_BATCH_INTERVAL = 50;

/** §9 — 부하 적응형 배치 창 상한(ms). 다음 창 = 직전 flush 실측 비용 × `WS_BATCH_BACKOFF_FACTOR`(이 값이 상한 — 폭주 중에도 4Hz). 폭주 땐 스냅샷 생성·반영이 16ms 를 넘겨 입력·렌더가 굶는다. */
export const WS_BATCH_INTERVAL_MAX = 250;

/**
 * 적응 배수 — 다음 배치 창 = clamp(기본주기, 직전 flush 비용 × 이 값, 상한).
 * 4 ⇒ 스냅샷 경로가 해당 스레드 시간의 ~1/5 이상을 점유하지 못한다.
 */
export const WS_BATCH_BACKOFF_FACTOR = 4;

/**
 * §9 — 훅 도구 이벤트 경로만 체크포인트 저장을 trailing 창으로 코얼레스한다(ms). 저장은 메인 스레드 동기(stringify+fsync)라 이벤트당 저장이면 앱이 언다.
 * 다른 저장은 즉시(#4 내구성), 종료 땐 process 'exit' 동기 flush.
 */
export const CHECKPOINT_BATCH_INTERVAL = 500;

/** 체크포인트 배치 창 상한(ms) — 폭주 중에도 0.2Hz 저장, 비정상 종료 때 잃는 그래프 상태를 5초 분량으로 묶는다. */
export const CHECKPOINT_BATCH_INTERVAL_MAX = 5000;

/**
 * §9 — 체크포인트 창의 적응 배수(다음 창 = clamp(기본, 직전 저장 비용 × 이 값, 상한)). 방송 배수(4)를 같이 쓰면 저장만으로
 * 메인 스레드의 1/5 을 가져갔다(실측: 세션 여럿 · 바뀐 프로젝트 4개에 저장 1회 150~300ms). 10 ⇒ 1/11 이하. 상한·유실 창(5초)은 그대로다.
 */
export const CHECKPOINT_BATCH_BACKOFF_FACTOR = 10;

/**
 * §9 — 조용한 프로젝트도 이 주기(ms)마다 한 번은 무조건 재구축한다. 저장은 `mutationVersion` 이 바뀐 프로젝트만 하는데(실측 2026-08-19: 7탭 21.8ms → 1탭 3.8ms)
 * 인스턴스 밖 싱글턴(서브에이전트·카드류) 변경은 버전을 안 올린다. 키우면 그 반영이 늦어진다(종료 flush 는 전량).
 */
export const CHECKPOINT_QUIET_SWEEP_MS = 10_000;

// ─── 히스토리 ───

export const MAX_BASH_HISTORY = 50;
/** 파일 버블당 보관하는 diff 엔트리 상한(초과 시 오래된 것부터 drop). 노드별 `unlimitedFileEdits=true` 면 미적용(무한 저장) */
export const MAX_FILE_EDITS = 20;
/** §5.1 명령 앱 · §7.3 — 패널이 보이는 명령 수. 파일 수정 기록과 같은 `마지막 20개만 유지` 규칙이라 따로 수를 두지 않는다. `unlimitedCommandHistory` 면 전부(보관 상한과 별개). */
export const MAX_COMMAND_APP_HISTORY = MAX_FILE_EDITS;
/** Write diff 합성 시 old/new 본문 한 쪽당 최대 보관 길이(문자). 초과분은 잘라 표식 추가 — 스냅샷/메모리 폭증 방지 */
export const MAX_WRITE_DIFF_BYTES = 100_000;
/** §2.1 #3 — Bash diff 사전 스냅샷을 붙드는 `tool_use_id` 수 상한. 사후가 오면 곧 소비되니, 사후가 영영 안 올 때(중단·크래시)의 안전망이다(§3.2.4 F′축). */
export const BASH_WRITE_PENDING_MAX = 64;
/** §5.25 (F) — 코덱스 `apply_patch` 적용 전 덩어리(sub × 파일) 상한. `file_change` 완료·턴 시작 때 비워지니, 완료가 안 올 때의 안전망이다(F′축). */
export const CODEX_PATCH_PENDING_MAX = 64;

// ─── 런타임 메모리 자정작용 (§3.2.4) ───
// 실측 2026-08-14: 10.9시간 가동 메인 3,050MB — 개수로 묶은 세션 캐시가 26MB·4KB 를 같은 칸으로 세 같은 파일을 일곱 번 넘게 다시 읽었다. 0 = 그 축 끔.

/**
 * 세션 JSONL 파생 캐시 전체가 함께 쓰는 바이트 예산. ⚠ 기준은 가장 큰 파일이 아니라 작업 집합(스냅샷 한 바퀴의 세션 전체) — 작으면 LRU 스래싱으로 적중률 0
 * (실측 2026-08-16: 48MB 로 도구 이벤트마다 832MB 재파싱). 파생 상태라 트랜스크립트보다 작고, 밀려날 때 재파싱 피크가 4~5배라 넉넉한 쪽이 최대 점유가 낮다. 상한은 I축.
 */
export const SESSION_CACHE_BYTE_BUDGET = 256 * 1024 * 1024;

/** 같은 캐시의 항목 수 보조 상한(먼저 걸리는 쪽이 이긴다). ⚠ 캐시마다 몫으로 쪼개져(최소 8%) 작업 집합보다 넉넉해야 한다 — 512 는 개수만으로 스래싱했다. */
export const SESSION_CACHE_MAX_ENTRIES = 4096;

/** JSONL 을 훑을 때 한 번에 올리는 바이트(§3.2.4 G축). 통째 버퍼+`toString()`+`split` 은 피크가 파일의 4~5배 — 청크로 읽어도 결과는 같다. */
export const JSONL_SCAN_CHUNK_BYTES = 1024 * 1024;

/** 세션·에이전트 id 키 파생 Map 의 키 수 상한(§3.2.4 F축 경량판 — 값엔 캡이 있어도 키엔 없던 자리). 1,000 은 화면에 영향이 없는 선. */
export const SESSION_KEYED_MAP_MAX = 1_000;

/** 힙 표본 주기(ms) — §3.2.4 H축. 너무 잦으면 그 자체가 부하라 30초. */
export const MEMORY_SAMPLE_INTERVAL_MS = 30_000;

/** 진단 화면이 추이를 그릴 수 있게 보관하는 표본 개수(30초 × 120 = 1시간). */
export const MEMORY_SAMPLE_HISTORY = 120;

/**
 * 힙 사용률(`heapUsed / heap_size_limit`)이 이 값을 넘으면 캐시를 **절반** 버린다(§3.2.4 I축).
 * 0.75 = V8 이 노후 공간을 크게 늘리기 시작하는 지점보다 앞 — 늘어난 뒤에 버리면 이미 늦다.
 */
export const MEMORY_PRESSURE_HIGH_RATIO = 0.75;

/** 이 값을 넘으면 등록된 캐시를 **전부** 버린다. OOM 직전의 마지막 자정작용. */
export const MEMORY_PRESSURE_CRITICAL_RATIO = 0.88;

/** 고압(HIGH) 상태에서 한 번에 버리는 비율. */
export const MEMORY_PRESSURE_EVICT_FRACTION = 0.5;

/** 압력 대응 재실행 최소 간격(ms) — 축출 직후엔 GC 전이라 `heapUsed` 가 그대로라, 없으면 매번 캐시를 비워 재파싱이 는다. */
export const MEMORY_PRESSURE_COOLDOWN_MS = 120_000;

/** §3.2.4 J축 — 조용할 때 회수 판정 주기(ms). 판정 자체는 수 μs 라 H축 표본과 같은 30초. */
export const QUIET_PURGE_TICK_MS = 30_000;

/** 일(활성 에이전트·처리 중 세션·대기 명령)이 0 인 상태가 이만큼 이어져야 회수한다 — 턴 사이 짧은 틈에 돌지 않게. */
export const QUIET_PURGE_QUIET_MS = 3 * 60_000;

/** 사람의 입력이 이만큼 없어야 회수한다(메모리 축소 GC 는 메인을 수십~수백 ms 멈춘다 — 만지는 중엔 ❌). */
export const QUIET_PURGE_USER_IDLE_MS = 2 * 60_000;

/** 같은 조용한 구간 안에서 다시 회수하려면 이만큼 지나야 한다. */
export const QUIET_PURGE_REPEAT_MS = 30 * 60_000;

/** 같은 구간 재회수는 RSS 가 지난 회수 뒤로 이만큼 다시 자랐을 때만 — 아무 일 없는데 GC 로 CPU 를 쓰지 않게. */
export const QUIET_PURGE_REGROW_BYTES = 256 * 1024 * 1024;

/** 회수 때 등록 캐시에서 버리는 몫(LRU 뒤쪽). I축 high 와 같은 절반 — 자주 쓰는 절반은 남는다. */
export const QUIET_PURGE_CACHE_FRACTION = 0.5;

/** `logs/memory.log` 에 표본 한 줄을 남기는 간격(ms). 앱이 강제 종료돼도 추이를 다음에 읽게 한다. */
export const QUIET_PURGE_TRAIL_INTERVAL_MS = 30 * 60_000;

// ─── 위성(satellite) 상한 ───

/** 폴더당 표시 위성 기본 상한. 폴더 노드에 maxSatellites 가 없으면 이 값 사용. */
export const DEFAULT_MAX_SATELLITES = 2;
/** 사용자가 패널에서 폴더별 Max 를 편집할 때 허용 범위(클램프 경계). */
export const SATELLITE_MAX_BOUNDS = { MIN: 1, MAX: 50 } as const;

// ─── 버블 크기 ───

export const NODE_MIN_SIZE = 70;
export const NODE_MAX_SIZE = 180;
/** 파일(위성) 버블 최소/최대 크기 */
export const FILE_MIN_SIZE = 40;
export const FILE_MAX_SIZE = 90;

/** §2.3 · §5.1 #2-1 (A) — 파일 지름의 용량 눈금(로그). 정비례면 큰 파일 하나가 `FILE_MAX_SIZE` 를 먹고 나머지가 바닥에 눌린다(실측 57MB wav). */
export const FILE_SIZE_SCALE = {
  /** 눈금 폭 하한(배) — 몇 바이트 차이가 지름 차이가 되지 않게(실측 184~186B 그림이 56~90px 로 갈렸다). */
  minSpread: 16,
} as const;

/**
 * §2.3 · §5.1 「앱 버블 지름」 — 명령 앱 지름. 같은 화면의 앱끼리 사용 횟수를 자릿수로 견준다.
 * 활동량 자로 재면 명령마다 +1 되는 앱이 금방 `NODE_MAX_SIZE` 에 닿아 에이전트보다 커진다 — 상한은 그 2/3.
 */
export const COMMAND_APP_SIZE = {
  /** 더 작으면 이름 글자·아이콘이 하한(7px·12px)에 닿아 원만 줄고 글자는 넘친다. */
  min: 56,
  max: Math.round((NODE_MAX_SIZE * 2) / 3),
  /** 눈금 폭 하한(배) — 비슷하게 쓴 앱끼리 몇 번 차이가 지름 차이가 되지 않게(`FILE_SIZE_SCALE` 과 같은 뜻). */
  minSpread: 16,
} as const;

/** §5.4 #36 (K) — 말풍선 전용 버블(화면 전용). */
export const DEDICATED_BUBBLE = {
  /** 지름(px) — 종류 묶음(`BUNDLE_BUBBLE.size`)보다 커야 사슬의 위쪽으로 읽힌다. */
  size: 84,
  /** `BubbleData.dedicatedHidden` 항목 상한 — 프로필 수 × 종류 수보다 넉넉하게. */
  hiddenMax: 128,
  /** 체크 항목 한 칸(`<프로필>:<종류>`)의 모양. 저장값이라 서버·클라가 같은 식을 쓴다. */
  hiddenEntryPattern: /^[a-z0-9_-]{1,40}:[a-z0-9_-]{1,40}$/,
} as const;

/** §5.4 #36 (K) — 저장할 수 있는 모양으로 고른다(잘못된 칸은 버리고, 정렬·중복 제거·상한). 스냅샷과 비교하는 값이라 항상 같은 순서여야 한다. */
export function normalizeDedicatedHidden(value: readonly unknown[]): string[] {
  const entries = value.filter((v): v is string => typeof v === 'string' && DEDICATED_BUBBLE.hiddenEntryPattern.test(v));
  return [...new Set(entries)].sort().slice(0, DEDICATED_BUBBLE.hiddenMax);
}

/** §2.2 · §5.1 #2-1 (B) — 묶음 버블(화면 전용): 한 버블 위성 무리의 같은 미디어 종류(하위 폴더 무관). 파일은 묶음의 부모로 서지 않고, 묶음엔 그 종류만 든다. */
export const BUNDLE_BUBBLE = {
  /** 지름(px) — 파일 범위의 가운데보다 조금 커서 무리의 중심으로 읽히되 구성 파일을 덮지 않는다. 용량·활동과 무관하게 고정. */
  size: 64,
  /** 같은 종류 묶음이 서는 최소 구성 수 — 하나는 묶음이 아니라 파일이다(`planKindBundles`). */
  minMembers: 2,
  /** 묶음 안(더블클릭)에 세우는 구성 파일 상한 — 연속 번호는 수백 장일 수 있다. 넘치면 최근 것부터 이만큼. */
  interiorMax: 120,
  /** 툴팁에 이름을 적는 구성 수 상한 — 넘치면 "외 N개". */
  tooltipNameMax: 12,
  /** 묶음 안 지름 상한(px) — 넓이가 사용 횟수에 비례(하한 `FILE_FACE.mediaMinSize`). 이름 줄이 12px 고정이라 키우면 화면 맞춤이 줌을 내린다 — `NODE_MAX_SIZE` 보다 작게. */
  interiorMaxSize: 140,
  /**
   * 묶음 안 이웃 사이 틈(px) — 원과 원 · 원과 이름 줄 · 이름 줄끼리. 물리의 원끼리 틈(`PHYSICS_MAGNET_GAP` 12)보다 넉넉해 앉은 뒤
   * 겹침 풀기로 밀리지 않는다.
   */
  interiorGap: 18,
  /** 묶음 안 무리의 가로/세로 비 — 가운데까지의 거리를 이 비의 타원으로 잰다(화면이 가로로 길다). */
  interiorAspect: 1.35,
  /** 이미 앉은 버블 둘레에서 맞닿는 자리 후보를 고르는 방향 수 — 많을수록 촘촘하지만 느리다(구성 120 개에서도 한 번에 수 ms). */
  interiorSeatDirections: 24,
} as const;

// ─── §5.24 읽기 히트맵 ───

/** 히트맵 모드에서 파일·폴더·도메인이 **함께 쓰는** 지름 범위(한 자여야 서로 비교된다). */
export const HEAT_MIN_SIZE = 44;
export const HEAT_MAX_SIZE = 150;

/** 히트 램프 7칸(남색 → 빨강). 명도는 노랑(index 4)까지 단조 증가, 위 두 칸은 색상으로 — 색각 이상에서도 가장 뜨거운 쪽이 뭉개지지 않는다. */
export const HEATMAP_RAMP: readonly string[] = [
  '#312E81', // indigo-900 — 거의 안 읽음
  '#1D4ED8', // blue-700
  '#0891B2', // cyan-600
  '#65A30D', // lime-600
  '#FACC15', // yellow-400 — 명도 정점
  '#F97316', // orange-500
  '#DC2626', // red-600 — 가장 뜨겁다
];

/**
 * **한 번도 안 읽은** 버블의 색. 램프의 최저온과 **일부러 다르다** —
 * "가장 차갑다"와 "아직 안 읽었다"는 다른 사실이고, 섞으면 안 읽은 것이 조금 읽은 것처럼 보인다.
 */
export const HEATMAP_ZERO_COLOR = '#374151'; // gray-700

/**
 * §5.24 히트 곡선(순서 = 범례 버튼 순서). 접촉 횟수가 롱테일이라 선형이면 극단값이 나머지를 첫 칸에 누른다(실측 2026-09-09: 97.8%) — 곡선은 사용자가 고른다.
 * `log` 기본(최대가 10배 자라도 1.3배만) · `linear` · `sqrt` · `cbrt` · `quantile`(순위 — 가장 고르지만 없는 차이를 만들 수 있어 기본이 아니다).
 */
export const HEAT_CURVES = ['log', 'linear', 'sqrt', 'cbrt', 'quantile'] as const;

/** 기본 곡선은 로그(실측 첫 칸 쏠림 97.8% → 46.2% — 나머지는 실제로 1~2회라 어떤 곡선으로도 못 나눈다). */
export const DEFAULT_HEAT_CURVE = 'log';

/**
 * `quantile` 곡선이 읽는 분포 표본의 칸 수(경계는 +1 개). 값 전체를 전선에 싣지 않기 위한 요약이라
 * 프로젝트·축마다 숫자 33개면 족하다(§9 전선 부피 규약).
 */
export const HEAT_QUANTILE_BINS = 32;

/** 범례 램프 위에 세우는 중간 눈금 개수(양 끝 `0`·`최대 N회` 는 범례가 따로 적는다). */
export const HEAT_LEGEND_TICKS = 3;
/** iframe 버블 높이 (네모, 고정) — 너비는 클라 쪽 레이아웃이 직접 산출한다. */
export const IFRAME_BUBBLE_HEIGHT = 90;

// ─── 에이전트 ───

export const MAX_AGENTS = 10;
export const MAX_AGENT_EVENTS = 30;

/**
 * §5.3 #10 — 프로젝트당 커스텀 에이전트 정원. `POST /api/create-custom-agent` 는 loopback 토큰으로 닿아 상한이 없으면 "끝나면 둘 더 만들어라" 한 줄로 자기증식한다.
 * 40 = 빌더 오케스트라(실측 5~8개)는 안 건드리는 값. 캔버스에서 만드는 것도 같은 정원 — 예외가 곧 우회로다.
 */
export const CUSTOM_AGENT_MAX_PER_PROJECT = 40;

/** §5.3 #9 — 세션 명령 대기열 상한. 에이전트가 자기 세션에 명령을 넣고 Stop 훅이 다시 띄우는 고리를 끊는다(사람은 실측 한 자릿수). */
export const COMMAND_QUEUE_MAX_PER_SESSION = 50;
/** 초기 로딩 시 띄울 최근 세션 수 */
export const INITIAL_AGENT_COUNT = 3;

/** 버블/에이전트 유지 시간 (ms) — 신호 올 때마다 리셋 */
export const BUBBLE_TTL = 5 * 60 * 1000;
/** stopping/completed 상태 유지 후 사라지는 시간 (ms) */
export const AGENT_FADE_DURATION = 60 * 1000;
/** Ghost 버블 소멸까지 시간 (ms) — pinned가 아닐 때 ghostedAt부터 카운트 */
export const GHOST_FADE_DURATION = 60 * 1000;

/** 세션 스캔 주기 (ms) */
export const SESSION_SCAN_INTERVAL = 10_000;

/** Cowork 설정 홈 재탐색 간격(ms, §3.6 · §5.7 #24 공유) — 3겹 `readdir` 을 세션 스캔(10초)마다 하지 않게 캐시한다. */
export const COWORK_HOME_CACHE_MS = 15_000;

/** Cowork 세션 홈 상한(최근 것부터) — 쌓이기만 해 상한이 없으면 훅 주입·스캔 대상이 무한히 는다(오래된 세션엔 훅이 발화하지 않는다). */
export const COWORK_HOME_SCAN_MAX = 48;

/** 자동 idle 전환 임계값(ms) — 부모/서브, active/completed 모두. 수동 dismiss·좀비 제거와 별개 축. */
export const AGENT_IDLE_THRESHOLD_MS = 5 * 60 * 1000;

/** §2.4 (잠듦) — 이만큼 명령이 없던 세션의 claude 자식을 회수한다. 대화는 JSONL 에 남아 다음 명령이 `--resume` 으로 잇는다. */
export const SUBAGENT_DORMANT_IDLE_MS = 5 * 60 * 1000;
/** 자동 idle 전환 판정 주기 (ms) */
export const AGENT_IDLE_SWEEP_INTERVAL_MS = 30_000;

/** §9 — 배경 탭 유휴 해제(ms): 구독 밖에서 이만큼 조용한 프로젝트를 `unloadProject`(stub)로 내려놓는다(탭은 남는다). 0 = 끔(§3.2.3). */
export const PROJECT_IDLE_UNLOAD_MS = 15 * 60 * 1000;

/** 배경 탭 유휴 해제 판정 주기 (ms). 판정 자체가 부하가 되면 안 되므로 넉넉히 잡는다. */
export const PROJECT_IDLE_UNLOAD_SWEEP_MS = 60_000;

/** 힙 압력(§3.2.4 I축) 때의 낮춘 유휴 임계값. `PROJECT_IDLE_UNLOAD_MS` 가 0 이면 쓰지 않는다 — 끈 것은 끈 것이다. */
export const PROJECT_IDLE_UNLOAD_PRESSURE_MS = 3 * 60 * 1000;

/** §9 — 탭 전환 뒤 "불러오는 중"을 띄우기까지(ms). 원격에선 스냅샷 왕복 동안 캔버스가 비고, 즉시 띄우면 빠른 전환마다 깜빡인다. */
export const PROJECT_LOAD_HINT_DELAY_MS = 400;

/** §9 — 이만큼 지나도 스냅샷이 없으면 문구를 "회선이 느립니다"로 — 같은 말만 계속되면 멈춘 것처럼 보인다. */
export const PROJECT_LOAD_HINT_SLOW_MS = 6_000;

/** §4 — Claude.ai 한도 사용률 경고 임계(%). 게이지·헤더 필·팝업이 함께 쓴다. */
export const USAGE_LIMIT_WARN_PCT = 70;
export const USAGE_LIMIT_DANGER_PCT = 90;

/** §4 — 사용량 갱신 주기 = 공식 CLI `/usage` print probe 간격(모델 0턴, 과금 없음 — 실측). 문서에 없는 `/api/oauth/usage` 를 OAuth 토큰으로 부르지 않는다 — 약관에 걸린다. */
export const CLAUDE_USAGE_POLL_INTERVAL_MS = 5 * 60 * 1000;

/** §4 — `claude -p "/usage"` probe 타임아웃(실측 2.3초). 못 받으면 `cli-unavailable` 을 말해야 해 무한정 기다리지 않는다. */
export const CLAUDE_USAGE_PROBE_TIMEOUT_MS = 30_000;

/** §4 — 앱 안 Claude 로그인: `claude auth status --json` spawn 으로 판정(수백 ms). 로그인 팝업 동안엔 `LOGIN_POLL` 간격 재조회가 성공 판정의 1차 근거다(CLI 문구 파싱은 보조). */
export const CLAUDE_AUTH_PROBE_TIMEOUT_MS = 8_000;
/** `claude auth logout` 은 네트워크 왕복이 있어 조금 더 길게. */
export const CLAUDE_AUTH_LOGOUT_TIMEOUT_MS = 20_000;
export const CLAUDE_AUTH_POLL_INTERVAL_MS = 10 * 60 * 1000;
/** 로그인 진행 중 상태 재조회 주기(클라). */
export const CLAUDE_AUTH_LOGIN_POLL_INTERVAL_MS = 3_000;
/**
 * 로그인 PTY 의 termId. 에이전트에 속하지 않는 유일한 터미널이라 고정 id 를 쓴다
 * (`term:<agentId>:<session>` 규약의 agentId 자리에 예약어 `auth`).
 */
export const CLAUDE_AUTH_LOGIN_TERM_ID = 'term:auth:login';
/** OAuth URL 을 이 시간 안에 못 찾으면 로그인 팝업이 터미널을 자동으로 펼친다(폴백). */
export const CLAUDE_AUTH_TERMINAL_REVEAL_MS = 6_000;

/** §4 Claude 계정 여러 개 (B) — 기본 슬롯 id. 환경변수 없이 도는 호스트 `~/.claude` 다. */
export const CLAUDE_ACCOUNT_DEFAULT_ID = 'default';
/** (B) 추가 슬롯이 사는 폴더 이름 — `~/.vibisual/<이것>/<id>/` 가 그 슬롯의 `CLAUDE_CONFIG_DIR`. */
export const CLAUDE_ACCOUNTS_DIR_NAME = 'claude-accounts';
/** (H) 로그인 PTY 에 대상 슬롯을 알리는 환경변수 이름 — 값은 id 뿐이고 경로는 main 이 서버 함수로 푼다. */
export const CLAUDE_ACCOUNT_LOGIN_ENV = 'VIBISUAL_CLAUDE_LOGIN_ACCOUNT';
/** (M) 띄운 세션이 어느 슬롯인지 알리는 환경변수 이름 — 엔진 다리 모드가 한도 보고에 싣는다. 기본 슬롯은 얹지 않는다. 모드(`register.js`)의 이름과 함께 고친다. */
export const CLAUDE_ACCOUNT_SPAWN_ENV = 'VIBISUAL_CLAUDE_ACCOUNT';
/**
 * (D) 슬롯에서 호스트 `~/.claude` 로 잇는 폴더(허용 목록). 대화 기록·세션 생존 파일이 갈라지면 캔버스가 비므로 `projects`·`sessions` 는 필수다.
 * 계정에 묶인 것(`cache`·`daemon`·`statsig`·`backups` 등)은 일부러 뺐다.
 */
export const CLAUDE_ACCOUNT_SHARED_DIRS: readonly string[] = [
  'projects', 'sessions', 'skills', 'agents', 'commands', 'plugins', 'output-styles',
  'todos', 'plans', 'file-history', 'shell-snapshots', 'session-env', 'tasks', 'ide',
];
/** (E) 연결에 실패하면 슬롯을 만들지 않는 폴더 — 없으면 그 계정의 대화가 캔버스에 안 뜬다. */
export const CLAUDE_ACCOUNT_REQUIRED_DIRS: readonly string[] = ['projects', 'sessions'];
/** (D) 슬롯에서 호스트로 잇는 파일. 링크를 못 걸면 호스트 → 슬롯 한 방향 사본(정본은 호스트). `.credentials.json`·`policy-limits*`·`remote-settings*` 는 계정 것이라 없다. */
export const CLAUDE_ACCOUNT_SHARED_FILES: readonly string[] = [
  'settings.json', 'settings.local.json', 'CLAUDE.md', 'keybindings.json', 'history.jsonl',
];
/** (F) 새 슬롯의 `.claude.json` 에 호스트에서 한 번 옮겨 적는 키 — 첫 실행 안내를 다시 띄우지 않을 만큼만. 로그인 정보(`oauthAccount`)는 넣지 않는다. */
export const CLAUDE_ACCOUNT_SEED_CONFIG_KEYS: readonly string[] = [
  'hasCompletedOnboarding', 'lastOnboardingVersion', 'theme', 'mcpServers',
];

/**
 * `BUILTIN_SLASH_COMMANDS` 설명 — `/` 자동완성용 CLI 내장 명령. 출처는 공개 문서 `code.claude.com/docs/en/commands`(실행본 추출 ❌ — 약관 §3 역설계 금지).
 * 표시 전용 — 없는 명령은 CLI 가 거절한다.
 */
/**
 * §4 — 헤드리스에선 안 도는 내장 명령(대화형 패널을 여는 부류): `"/<name> isn't available in this environment."` 한 줄로 끝난다(실측 turns=0).
 * 공개 동작이 근거라 낡아도 배지만 틀린다(실행 경로 불변, §3.3). CMD 버블(진짜 REPL)에선 다 되므로 `slashCommandNeedsTerminal` 이 실행 모드와 함께 본다.
 */
const TERMINAL_ONLY_SLASH_COMMANDS: ReadonlySet<string> = new Set([
  'add-dir', 'advisor', 'artifacts', 'autofix-pr', 'background', 'branch', 'btw', 'bug', 'cd',
  'copy', 'design-login', 'desktop', 'diff', 'export', 'feedback', 'focus', 'fork', 'help',
  'hooks', 'ide', 'install-github-app', 'login', 'logout', 'memory', 'mobile', 'passes',
  'permissions', 'plan', 'plugin', 'powerup', 'privacy-settings', 'rate-limit-options',
  'remote-control', 'remote-env', 'resume', 'scroll-speed', 'setup-bedrock', 'setup-vertex',
  'skills', 'status', 'subtask', 'tasks', 'teleport', 'terminal-setup', 'theme', 'tui',
  'upgrade', 'web-setup', 'workflows',
]);

/** §4 — 이 명령이 이 에이전트에선 안 도는가(터미널이 필요한가). 진짜 REPL(`interactiveTerminal`)이면 늘 false — 이름만 보면 CMD 버블에 거짓말한다. */
export function slashCommandNeedsTerminal(name: string, interactiveTerminal: boolean): boolean {
  if (interactiveTerminal) return false;
  return TERMINAL_ONLY_SLASH_COMMANDS.has(name.toLowerCase());
}

export const BUILTIN_SLASH_COMMANDS: readonly BuiltinSlashCommand[] = [
  { name: "add-dir", description: "Add a working directory for file access during the current session", aliases: [] },
  { name: "advisor", description: "Enable or disable the advisor tool, which consults a second model for guidance at key moments during a task", aliases: [] },
  { name: "agents", description: "As of v2.1.198, running /agents prints a reminder to ask Claude to create or manage subagents, or to edit .claude/agents/ or ~/.claude/ag...", aliases: [] },
  { name: "artifacts", description: "List the artifacts you own or that are shared with you, then attach one to the session, open it in your browser, or copy its link", aliases: [] },
  { name: "auto-mode-setup", description: "Draft autoMode.environment entries from your project and recent sessions, then review the draft and save it to your user settings", aliases: [] },
  { name: "autocompact", description: "Set the auto-compact window: how full the context window gets before Claude Code compacts automatically", aliases: [] },
  { name: "autofix-pr", description: "Spawn a Claude Code on the web session that watches the current branch's PR and pushes fixes when CI fails or reviewers leave comments", aliases: [] },
  { name: "background", description: "Detach the current session to run as a background agent and free this terminal", aliases: ["bg"] },
  { name: "batch", description: "Orchestrate large-scale changes across a codebase in parallel", aliases: [] },
  { name: "branch", description: "Create a branch of the current conversation at this point, so you can try a different direction without losing the conversation as it stands", aliases: [] },
  { name: "btw", description: "Ask a side question about the current session without adding to the conversation", aliases: [] },
  { name: "bug", description: "Report a bug or share your conversation", aliases: ["share"] },
  { name: "cd", description: "Move this session to a new working directory, keeping the conversation and its prompt cache", aliases: [] },
  { name: "chrome", description: "Configure Claude in Chrome settings", aliases: [] },
  { name: "claude-api", description: "Load Claude API and Managed Agents reference material for your project's language", aliases: [] },
  { name: "clear", description: "Start a new conversation with empty context", aliases: ["reset", "new"] },
  { name: "code-review", description: "Review the current diff, or a PR number, branch, or path you pass, for correctness bugs and cleanup opportunities", aliases: ["review"] },
  { name: "color", description: "Set the prompt bar color for the current session", aliases: [] },
  { name: "compact", description: "Free up context by summarizing the conversation so far", aliases: [] },
  { name: "config", description: "Open the Settings interface to adjust theme, model, output style, and other preferences", aliases: ["settings"] },
  { name: "context", description: "Visualize current context usage as a colored grid", aliases: [] },
  { name: "copy", description: "Copy the last assistant response to clipboard", aliases: [] },
  { name: "dataviz", description: "Design guidance for charts, graphs, and dashboards", aliases: [] },
  { name: "debug", description: "Enable debug logging for the current session and troubleshoot issues by reading the session debug log", aliases: [] },
  { name: "deep-research", description: "Fan out web searches on a question, fetch and cross-check sources, and synthesize a cited report", aliases: [] },
  { name: "design-login", description: "Authorize design-system access for /design-sync with your claude.ai account", aliases: [] },
  { name: "design-sync", description: "Convert your repo's React design system and upload it to Claude Design, so designs it produces use your real components", aliases: [] },
  { name: "desktop", description: "Continue the current session in the Claude Code Desktop app", aliases: ["app"] },
  { name: "diff", description: "Open an interactive diff viewer showing uncommitted changes and per-turn diffs", aliases: [] },
  { name: "doctor", description: "Run a setup checkup that diagnoses issues and can fix them", aliases: ["checkup"] },
  { name: "effort", description: "Set the effort level: low to xhigh, max, ultracode, or auto; status prints it", aliases: [] },
  { name: "exit", description: "Exit the CLI", aliases: ["quit"] },
  { name: "export", description: "Export the current conversation as plain text", aliases: [] },
  { name: "fast", description: "Toggle fast mode on or off", aliases: [] },
  { name: "feedback", description: "Send product feedback about Claude Code", aliases: [] },
  { name: "fewer-permission-prompts", description: "Scan your transcripts for common read-only Bash and MCP tool calls, then add a prioritized allowlist to project .claude/settings.json to...", aliases: [] },
  { name: "focus", description: "Toggle the focus view, which shows only your last prompt, a one-line tool-call summary with edit diffstats, and the final response", aliases: [] },
  { name: "fork", description: "Copy the current conversation into a new background session and keep working here", aliases: [] },
  { name: "goal", description: "Set a goal: Claude keeps working across turns until the condition is met or the goal clears for another reason", aliases: [] },
  { name: "heapdump", description: "Write a JavaScript heap snapshot and a memory breakdown to ~/Desktop, or your home directory on Linux without a Desktop folder, for diagn...", aliases: [] },
  { name: "help", description: "Show help and available commands", aliases: [] },
  { name: "hooks", description: "View hook configurations for tool events", aliases: [] },
  { name: "ide", description: "Manage IDE integrations and show status", aliases: [] },
  { name: "import", description: "Bring configuration from other coding agents on your machine, currently OpenAI Codex and Google Gemini CLI, into Claude Code, including i...", aliases: [] },
  { name: "init", description: "Initialize project with a CLAUDE.md guide", aliases: [] },
  { name: "insights", description: "Generate an HTML report analyzing your recent sessions on this machine: which projects you work in, how you use Claude Code, where things...", aliases: [] },
  { name: "install-github-app", description: "Install the Claude GitHub App for a repository, with an optional step to set up GitHub Actions workflows and secrets", aliases: [] },
  { name: "install-slack-app", description: "Install the Claude Slack app", aliases: [] },
  { name: "keybindings", description: "Open your keyboard shortcuts file", aliases: [] },
  { name: "list-agents", description: "List the subagents, agent team teammates, and other Claude Code sessions Claude can message, with the name to use for each", aliases: [] },
  { name: "login", description: "Sign in to your Anthropic account", aliases: [] },
  { name: "logout", description: "Sign out from your Anthropic account", aliases: [] },
  { name: "loop", description: "Run a prompt repeatedly while the session stays open", aliases: ["proactive"] },
  { name: "mcp", description: "Manage MCP server connections and OAuth authentication", aliases: [] },
  { name: "memory", description: "Edit CLAUDE.md files, enable or disable auto memory, and view auto memory entries", aliases: [] },
  { name: "mobile", description: "Show QR code to download the Claude mobile app", aliases: ["ios", "android"] },
  { name: "model", description: "Switch the AI model and save it as your default for new sessions", aliases: [] },
  { name: "passes", description: "Share a free week of Claude Code with friends", aliases: [] },
  { name: "permissions", description: "Manage allow, ask, and deny rules for tool permissions", aliases: ["allowed-tools"] },
  { name: "plan", description: "Enter plan mode directly from the prompt", aliases: [] },
  { name: "plugin", description: "Manage Claude Code plugins", aliases: [] },
  { name: "powerup", description: "Discover Claude Code features through quick interactive lessons with animated demos", aliases: [] },
  { name: "privacy-settings", description: "View and update your privacy settings", aliases: [] },
  { name: "radio", description: "Open Claude FM lo-fi radio in your browser", aliases: [] },
  { name: "rate-limit-options", description: "Show ways to keep working when a claude.ai usage limit blocks a request: wait and continue automatically when the limit resets, add usage...", aliases: [] },
  { name: "recap", description: "Generate a one-line summary of the current session on demand", aliases: [] },
  { name: "release-notes", description: "View the changelog in an interactive version picker", aliases: [] },
  { name: "reload-plugins", description: "Reload all active plugins to apply pending changes without restarting", aliases: [] },
  { name: "reload-skills", description: "Re-scan skill and command directories so skills added or changed on disk during the session become available without restarting", aliases: [] },
  { name: "remote-control", description: "Make this session available for Remote Control from claude.ai", aliases: ["rc"] },
  { name: "remote-env", description: "Choose the default environment for cloud agents", aliases: [] },
  { name: "rename", description: "Rename the current session and show the name on the prompt bar", aliases: [] },
  { name: "resume", description: "Resume a conversation by ID or name, or open the session picker", aliases: ["continue"] },
  { name: "rewind", description: "Rewind the conversation and/or code to a previous point, or summarize from a selected message", aliases: ["checkpoint", "undo"] },
  { name: "run", description: "Launch and drive your project's app to see a change working, not only passing tests", aliases: [] },
  { name: "run-skill-generator", description: "Teach /run and /verify how to build, launch, and drive your project's app from a clean environment by writing a per-project skill", aliases: [] },
  { name: "sandbox", description: "Toggle sandbox mode", aliases: [] },
  { name: "schedule", description: "Create, update, list, or run routines, which execute in the cloud", aliases: ["routines"] },
  { name: "scroll-speed", description: "Adjust mouse wheel scroll speed interactively, with a ruler you can scroll while the dialog is open to preview the change", aliases: [] },
  { name: "security-review", description: "Analyze the changes on your current branch for security vulnerabilities", aliases: [] },
  { name: "setup-bedrock", description: "Configure Amazon Bedrock authentication, region, and model pins through an interactive wizard", aliases: [] },
  { name: "setup-vertex", description: "Configure Google Cloud's Agent Platform authentication, project, region, and model pins through an interactive wizard", aliases: [] },
  { name: "simplify", description: "Review the changed code for cleanup opportunities and apply the fixes", aliases: [] },
  { name: "skills", description: "List available skills", aliases: [] },
  { name: "status", description: "Open the Settings interface on the Status tab, showing version, model, account, and connectivity", aliases: [] },
  { name: "statusline", description: "Configure Claude Code's status line", aliases: [] },
  { name: "stickers", description: "Order Claude Code stickers", aliases: [] },
  { name: "stop", description: "Stop the current background session", aliases: [] },
  { name: "subtask", description: "Spawn a forked subagent: a background subagent that inherits the full conversation and works on the task while you keep working", aliases: [] },
  { name: "tasks", description: "View and manage background work in the current session, including subagents that have finished", aliases: [] },
  { name: "team-onboarding", description: "Generate a team onboarding guide from your Claude Code usage history", aliases: [] },
  { name: "teleport", description: "Pull a Claude Code on the web session into this terminal", aliases: [] },
  { name: "terminal-setup", description: "Configure terminal keybindings for Shift+Enter and other shortcuts", aliases: [] },
  { name: "theme", description: "Change the color theme", aliases: [] },
  { name: "tui", description: "Set the terminal UI renderer and relaunch into it with your conversation intact", aliases: [] },
  { name: "ultrareview", description: "Run a deep, multi-agent code review in a cloud sandbox with ultrareview", aliases: [] },
  { name: "upgrade", description: "Open the upgrade page in your browser to switch to a higher plan tier", aliases: [] },
  { name: "usage", description: "Show session cost, plan usage limits, and activity stats", aliases: ["cost", "stats"] },
  { name: "usage-credits", description: "Configure usage credits, or request them from your admin, when you hit a limit", aliases: [] },
  { name: "verify", description: "Confirm a code change does what it should by building your project's app, running it, and observing the result, rather than relying on te...", aliases: [] },
  { name: "voice", description: "Toggle voice dictation, or enable it in a specific mode", aliases: [] },
  { name: "web-setup", description: "Connect your GitHub account to Claude Code on the web using your local gh CLI credentials", aliases: [] },
  { name: "workflows", description: "Open the workflow progress view to watch, pause, resume, or save running and completed workflows", aliases: [] },
];


/** 인터럽트 해소 주기(ms). Claude Code 는 인터럽트·도구 거부 때 Stop 훅을 안 내(공식 명세) Hook 버블이 active 로 굳는다 — JSONL 끝이 인터럽트 sentinel 이면 Stop 을 대신 낸다. */
export const INTERRUPT_RECONCILE_INTERVAL_MS = 5_000;

/**
 * 좀비 `executing` 봉합 유예(ms) — 이만큼 살아 있는 일감이 없으면 끊긴 것으로 본다(완료 신호 유실로 탭이 `busy` 에 잠기는 것을 푼다).
 * 넉넉히 둔다 — dispatch→spawn 사이 빈 창에서 걷으면 정상 명령을 죽인다. PTY·백그라운드 작업·봉인 유예도 살아있음이다(`sealZombieExecutingCommands`).
 */
export const ZOMBIE_EXECUTING_GRACE_MS = 60_000;

/**
 * "살아 있다"와 "일한다"를 가르는 시한(ms). in-flight 표식으로 늘 일감이 있어 좀비 후보에 못 오르는 턴을, `lastActivityAt` 이 이만큼 멎으면 일하지 않는다고 본다.
 * 코덱스 워치독(20분)·세션 생존 판정(10분 주기)이 다 실패했을 때의 마지막 그물이라 둘보다 길어야 한다(늦게 걷는 쪽이 안전).
 */
export const TURN_STREAM_STALL_MS = 30 * 60_000;

/**
 * 코덱스 턴 워치독 점검 주기 (ms). 자식이 살아 있는 한 `close`·`exit` 가 오지 않는 턴은 타이머가
 * 하나도 돌지 않아(마감 타이머는 종료·중지에만 걸린다) **영영 아무도 보지 않는다.** 이 주기로 본다.
 */
export const CODEX_TURN_IDLE_CHECK_MS = 15_000;

/** 코덱스 턴 1단계(5분) — 끊기면 알리기만 한다(긴 도구가 조용한 것과 구분이 안 된다). 걷는 판단은 2단계. */
export const CODEX_TURN_IDLE_NOTICE_MS = 5 * 60_000;

/** 코덱스 턴 2단계 — 이만큼 끊기면 마감(트리 종료 + `onDone`). 실측 2026-09-20: MCP 가 `CONNECT_TIMEOUT` 으로 죽자 자식은 살아 `close`/`exit` 없이 `executing` 에 굳었다. */
export const CODEX_TURN_IDLE_SETTLE_MS = 20 * 60_000;

/**
 * 짝 없는 코덱스 MCP 호출 시한(ms) — 지나면 합성 실패 `tool_result` 로 카드를 닫는다(§5.25 (F)). MCP 는 자체 전송 시한이 있어 10분을 정상으로 도는 호출이 없다
 * (Bash `tool_timeout_sec=3600` 과 달리 여기만 걸 수 있다).
 */
export const CODEX_MCP_CALL_DEADLINE_MS = 10 * 60_000;

/** 파일 존재 확인 주기 (ms) — 삭제된 파일 버블 자동 제거 */
export const FILE_EXISTENCE_CHECK_INTERVAL = 30_000;

/** ghost(삭제 추정) 전환 전 연속 miss 횟수 — atomic-save·git·빌드툴이 찰나 치운 파일을 지우지 않게. 1 = 디바운스 없음. */
export const FILE_EXISTENCE_MISS_THRESHOLD = 2;

// ─── 레이아웃 ───

/** 에이전트 클러스터 (멀티 에이전트일 때 중앙 배치) */
export const AGENT_CLUSTER_BASE_RADIUS = 50;
export const AGENT_CLUSTER_RADIUS_PER_AGENT = 15;

/** 폴더 공전 궤도 */
export const ORBIT_BASE_RADIUS = 180;
export const ORBIT_RADIUS_PER_ITEM = 20;

/**
 * 위성 궤도 틈(px, §5.1 #2-2 (J)). 20 이면 미디어 위성의 이름 줄(17px)이 부모에 닿고 위성선이 안 보여 "붙은 것"으로 읽힌다 — 이름 줄 뒤에도 선이 보이게 둔다.
 * 등장 첫 고리·스프링 평형점·놓기·정리(§5.4 #33)·묶음 점선·앱 작업 궤도가 이 값 하나를 본다 — 따로 들면 서로 당겨 궤도가 풀린다.
 */
export const SATELLITE_ORBIT_GAP = 48;

/** §5.1 #2-2 (J) — 위성 고리의 이웃·고리 사이 틈(px). 이름 줄(지름의 1.8배 폭)을 달아 최상위 간격(`TIDY_LAYOUT`)보다 넓다. 등장 격자·물리·정리(§5.4 #33 (F))가 같이 쓴다. */
export const SATELLITE_RING_SPACING = {
  NEIGHBOR_GAP: 44,
  ROW_GAP: 40,
} as const;

/** 위성으로 허용되는 버블 타입 */
export const SATELLITE_TYPES: ReadonlySet<BubbleType> = new Set<BubbleType>(['file', 'bash', 'ghost', 'iframe']);

// ─── 네트워크 (서버 유틸) ───

/** TCP 연결 확인 타임아웃 (ms) */
export const TCP_TIMEOUT = 1000;

// ─── 디테일 패널 ───

/** 디테일 패널 기본 너비 (px) */
export const PANEL_DEFAULT_WIDTH = 320;
/** 디테일 패널 최소 너비 (px) */
export const PANEL_MIN_WIDTH = 240;
/** 디테일 패널 최대 너비 (px) */
export const PANEL_MAX_WIDTH = 720;

// ─── 상태 저장 ───

/** 물리 엔진 위치 자동 저장 주기 (ms) */
export const POSITION_SAVE_INTERVAL = 30_000;

/** §3.2.1 — checkpoint.json / identity.json 백업 세대 수(`.bak1…N` 회전, 빈/급감 저장을 수동 복구). */
export const CHECKPOINT_BACKUP_GENERATIONS = 3;

/** §3.2.1 — `app-state.json`(열린 프로젝트 목록 SSOT) 백업 세대 수. checkpoint 와 같은 손실방지를 쓴다 — 크래시로 잘리면 탭 0개로 부팅해 다음 저장이 손상을 확정한다. */
export const APP_STATE_BACKUP_GENERATIONS = 3;

/** §5.4 #14-4 — 닫은 탭 스택 최대 건수(§3.2.3 축 E). 보존 설정으로 빼지 않는다 — 밀려난 것도 폴더 열기로 다시 열 수 있어 잃는 게 없다(Chrome 과 같은 25). */
export const MAX_RECENTLY_CLOSED_TABS = 25;

/** §5.4 #14-2 (C-1) — 탭 순서 저장(`PATCH /api/projects/order`, SSOT = `openProjects` 순서). PATCH 전에 떠난 스냅샷이 옛 순서로 되돌리지 않게 클라가 놓은 순서를 붙든다. */
export const PROJECT_TAB_ORDER = {
  /**
   * 놓은 순서를 화면이 붙드는 최대 시간(ms). 보낸 PATCH 가 다 답한 뒤 서버 순서가 그것을 따르면 그 전에 놓는다 —
   * 이 값은 서버가 끝내 다른 순서를 말할 때(다른 창이 다시 옮겼다)의 안전망이다. `LINK_VIEW.pendingMs` 와 같은 창.
   */
  pendingMs: 8000,
  /** 한 번에 받는 경로 수 상한(입력 검증). 넘는 것은 언급하지 않은 것으로 보아 제자리에 둔다. */
  maxEntries: 1000,
} as const;

/** §3.2.1-3 — 삭제 에이전트 묘비 상한(지운 sessionId 의 부활 차단). 안전한 prune 기준이 없어 상한만 — 넘치면 오래된 묘비부터. */
export const DELETED_AGENT_TOMBSTONE_MAX = 1000;

/**
 * §3.2.1-3 — checkpoint 빈/급감 덮어쓰기 거부(크래시 뒤 빈 인스턴스가 덮지 않게, `agents + nodes` 합계). 직전 합계가 `EMPTY_GUARD_MIN_PRIOR` 이상이면 통째-0 저장을 거부한다.
 * 급감 가드(`SHRINK_GUARD_*`)는 정상 만료 오탐이라 기본 꺼짐(`CHECKPOINT_SHRINK_GUARD_ENABLED=false`).
 * ⚠ 직전 합계에서 루트 노드(`ROOT_NODE_KEY_PREFIX`)는 뺀다 — 안 빼면 루트뿐인 디스크 vs 빈 인스턴스가 매번 거부돼 같은 판정이 영원히 반복된다.
 */
export const CHECKPOINT_EMPTY_GUARD_MIN_PRIOR = 1;
export const CHECKPOINT_SHRINK_GUARD_MIN_PRIOR = 8;
export const CHECKPOINT_SHRINK_GUARD_RATIO = 0.34;
export const CHECKPOINT_SHRINK_GUARD_ENABLED = false;

/**
 * 프로젝트 루트 폴더 노드의 키 접두사 — 실제 키는 `__root__:<프로젝트명>`.
 * 그래프 계층(노드 생성·정리)과 영속 계층(빈 체크포인트 판정)이 **같은 기준**을 써야 하므로 공유 상수로 둔다.
 */
export const ROOT_NODE_KEY_PREFIX = '__root__:';
/** 프로젝트별 루트 키 도입 이전의 단일 루트 키(하위 호환 — 복원 시 접두사 키로 승격된다). */
export const LEGACY_ROOT_NODE_KEY = '__root__';

// ─── 버블 렌더링 ───

/** 텍스트 라벨 최대 너비 = size * TEXT_WIDTH_RATIO */
export const BUBBLE_TEXT_WIDTH_RATIO = 0.7;
/** 텍스트 스케일 기준 버블 크기 — 이 크기에서 기본 폰트 비율 1.0 */
export const BUBBLE_TEXT_REF_SIZE = 150;

// ─── 기본 레이아웃 중심 좌표 ───

/** 방사형 레이아웃 기본 중심 X */
export const LAYOUT_CENTER_X = 500;
/** 방사형 레이아웃 기본 중심 Y */
export const LAYOUT_CENTER_Y = 400;

/**
 * 캔버스 사각 바운딩 박스의 기본 반치수(사용자가 프로젝트마다 조절, `layoutBoundsByProject`).
 * 물리 클램프·바운딩 박스 표시·§5.4 #33 정리 배치가 **같은 기본값**을 봐야 한다 —
 * 따로 들면 한쪽만 고쳐져 정리한 고리가 상자 밖에 앉는다.
 */
export const LAYOUT_BOUNDS_DEFAULT = { hw: 1500, hh: 1100 } as const;

// ─── 물리 엔진 (위성 버블 반발/스프링) ───

/** 버블 간 최소 간격 (px) */
export const PHYSICS_MAGNET_GAP = 12;
/** 근거리 반발력 강도 */
export const PHYSICS_REPULSION_STRENGTH = 800;
/** 반발력 적용 범위 (px) */
export const PHYSICS_REPULSION_RANGE = 120;
/** 속도 감쇠 (매 프레임 × DAMPING) */
export const PHYSICS_DAMPING = 0.88;
/** 최대 속도 상한 (px/frame) */
export const PHYSICS_MAX_VELOCITY = 4;
/** 랜덤 미세 진동 강도 */
export const PHYSICS_JITTER = 0.05;
/** 물리 엔진 목표 FPS */
export const PHYSICS_FPS = 30;
/** 자동 슬립 판정 운동에너지 임계값 */
export const PHYSICS_SLEEP_THRESHOLD = 0.1;
/** 자동 슬립 필요 연속 프레임 수 */
export const PHYSICS_SLEEP_FRAMES = 15;

// ─── §5.13 (Q) 대본 → 콘티 → 렌더 ───

/** 출력 프리셋 표(§3.3) — 출력 판형만 정한다. 컷 좌표계(`CONTI_DEFAULTS.viewBox*`)는 고정 — 프리셋마다 갈면 그려 둔 콘티가 어긋난다. */
export const STORYBOARD_PRESETS = {
  landscape: {
    id: 'landscape',
    output: { width: 1920, height: 1080 },
    fps: 30,
    secondsPerFrame: 3.0,
    stacked: false,
    labelKey: 'panel.contiBoard.preset.landscape',
  },
  portrait: {
    id: 'portrait',
    output: { width: 1080, height: 1920 },
    fps: 30,
    secondsPerFrame: 2.5,
    stacked: false,
    labelKey: 'panel.contiBoard.preset.portrait',
  },
  webtoon: {
    id: 'webtoon',
    output: { width: 1080, height: 1920 },
    fps: 30,
    secondsPerFrame: 4.0,
    stacked: true,
    labelKey: 'panel.contiBoard.preset.webtoon',
  },
} as const satisfies Readonly<Record<StoryboardPresetId, StoryboardPreset>>;

/** 드롭다운이 그리는 순서. 가로 → 세로 → 웹툰. */
export const STORYBOARD_PRESET_IDS: readonly StoryboardPresetId[] = ['landscape', 'portrait', 'webtoon'] as const;

/** 프리셋을 안 고른 콘티(= 기존 콘티 전부)가 쓰는 값. */
export const DEFAULT_STORYBOARD_PRESET_ID: StoryboardPresetId = 'landscape';

/** 모르는 값은 기본 프리셋으로 떨어뜨린다 — REST body·옛 체크포인트 공용. */
export function resolveStoryboardPreset(id: unknown): StoryboardPreset {
  const key = typeof id === 'string' && id in STORYBOARD_PRESETS ? (id as StoryboardPresetId) : DEFAULT_STORYBOARD_PRESET_ID;
  return STORYBOARD_PRESETS[key];
}

/** 프리셋 id 로만 정규화한다(표 전체가 필요 없을 때). */
export function normalizeStoryboardPresetId(id: unknown): StoryboardPresetId {
  return typeof id === 'string' && id in STORYBOARD_PRESETS ? (id as StoryboardPresetId) : DEFAULT_STORYBOARD_PRESET_ID;
}

/** 한 번에 넘길 수 있는 대본 길이 상한(자). 넘으면 서버가 앞에서 자른다. */
export const CONTI_SCRIPT_MAX_CHARS = 12_000;

/** 콘티에 남기는 대본 발췌 상한(자) — 체크포인트가 대본 전문으로 부풀지 않게. */
export const CONTI_SCRIPT_EXCERPT_MAX = 2_000;

/** 대본에서 뽑을 컷 수의 상한·하한. 사용자가 비우면 모델이 `CONTI_DEFAULTS.defaultFrameCount` 근처로 정한다. */
export const CONTI_SCRIPT_FRAME_MIN = 2;
export const CONTI_SCRIPT_FRAME_MAX = 16;

/** 에이전트 기본 설정 — 새 에이전트 생성 시 / 설정이 없을 때. 도구는 전체 허용,
 *  maxTurns 0=무제한이 기본(subAgentManager 의 `maxTurns>0` 가드가 0을 무제한 처리).
 *  사용자가 AgentConfigPopup 에서 양수 지정 시에만 턴 제한이 걸린다. */
export const DEFAULT_AGENT_CONFIG: AgentConfig = {
  model: 'opus',
  tools: [...AVAILABLE_AGENT_TOOLS],
  // 클로드 값이다 — 다른 엔진은 `resolveAgentDefaults` 가 엔진별 표로 갈아 끼운다(§4 (2-a)).
  permissionMode: ENGINE_DEFAULT_PERMISSION_MODE.claude,
  skills: [],
  maxTurns: 0,
  // 갓 만든 설정은 이미 현행 목록 전체를 갖고 있으므로 백필이 다시 돌 이유가 없다.
  //   도장을 안 찍으면, 사용자가 도구 하나를 끄고 앱을 다시 켰을 때 백필이 그 선택을 되돌린다.
  toolsBackfillGen: AGENT_TOOLS_BACKFILL_GEN,
};
// §5.3 자기 기억 범위 · 중첩 깊이

/** 드롭다운이 그리는 순서. 맨 앞이 "지정 안 함"(= 레포 공용 기억). */
export const AGENT_MEMORY_SCOPES: readonly AgentMemoryScope[] = ['off', 'user', 'project', 'local'] as const;

/** 알 수 없는 값은 undefined(기본)로 떨어뜨린다 — REST body 검증 공용. */
export function normalizeAgentMemoryScope(value: unknown): AgentMemoryScope | undefined {
  return AGENT_MEMORY_SCOPES.includes(value as AgentMemoryScope) ? (value as AgentMemoryScope) : undefined;
}

/** 중첩 깊이 하한 — 1 이면 "이 에이전트는 서브에이전트를 못 만든다". */
export const SUBAGENT_DEPTH_MIN = 1;

/** 중첩 깊이 상한. CLI 기본은 3층이며, 그보다 깊게 파는 것은 사고에 가깝다. */
export const SUBAGENT_DEPTH_MAX = 5;

/** 이 칸을 비워 두었을 때(0) CLI 가 쓰는 중첩 깊이. 설정 창이 "0 = 3층"을 숫자로 적을 때 쓴다(§5.25 (G-2)). */
export const SUBAGENT_DEPTH_CLI_DEFAULT = 3;

/**
 * 범위를 벗어나거나 정수가 아니면 undefined(= CLI 기본 3층 유지).
 * 0 을 "중첩 없음"으로 오해해 넣는 경우가 있어 하한을 1 로 잡고 그 아래는 버린다.
 */
export function normalizeSubagentDepth(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isInteger(value)) return undefined;
  if (value < SUBAGENT_DEPTH_MIN || value > SUBAGENT_DEPTH_MAX) return undefined;
  return value;
}

// ─── §4 (CLI 사양 추종) Bash 도구 타임아웃 ───

/** Bash 타임아웃 하한(ms). 1초 미만은 오타로 본다. */
export const BASH_TIMEOUT_MS_MIN = 1_000;

/** Bash 타임아웃 상한(ms) = 24시간. 이보다 길면 사실상 무제한이라 값으로서 의미가 없다. */
export const BASH_TIMEOUT_MS_MAX = 86_400_000;

/** CLI 가 `timeout` 미지정 명령에 쓰는 기본 제한(ms). 우리 UI 의 "미설정" 안내용. */
export const BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT = 120_000;

/** CLI 가 허용하는 `timeout` 상한(ms). "600초에서 걸린다"의 정체 — 이 값을 넘기려면 설정이 필요하다. */
export const BASH_MAX_TIMEOUT_MS_CLI_DEFAULT = 600_000;

/**
 * 범위를 벗어나거나 정수가 아니면 undefined(= 미설정 = CLI 기본 유지).
 * 0/음수를 "무제한"으로 오해해 넣는 경우가 있어 하한 아래는 저장하지 않는다.
 */
export function normalizeBashTimeoutMs(value: unknown): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  const ms = Math.round(value);
  if (ms < BASH_TIMEOUT_MS_MIN || ms > BASH_TIMEOUT_MS_MAX) return undefined;
  return ms;
}

// §5.5 #17-18 덧말 처리 방식

/** 큐 항목 UI 가 그리는 순서(대기 → 합치기 → 작업에 반영 → 즉시). */
export const COMMAND_DISPATCH_MODES: readonly CommandDispatchMode[] = ['wait', 'merge', 'steer', 'immediate'] as const;

/** 방식 없이 넣은 명령의 기본 = 합치기 — 연달은 덧말은 대개 한 생각이라 한 턴에 간다(쪼개면 앞 지시가 뒤집히고 보고 카드만 는다). */
export const DEFAULT_COMMAND_DISPATCH_MODE: CommandDispatchMode = 'merge';

/** 합치기로 한 프롬프트에 이어 붙일 때 쓰는 구분자. */
export const COMMAND_MERGE_SEPARATOR = '\n\n';

/** 알 수 없는 값이 들어와도 기본값으로 떨어뜨리는 좁힘 함수(REST body 검증 공용). */
export function normalizeCommandDispatchMode(value: unknown): CommandDispatchMode {
  return COMMAND_DISPATCH_MODES.includes(value as CommandDispatchMode)
    ? (value as CommandDispatchMode)
    : DEFAULT_COMMAND_DISPATCH_MODE;
}

// ─── §5.5 #17-12 ③ 명령 실패 사유 코드 ───

/**
 * `CommandErrorCode` 런타임 목록 — 화면이 "아는 코드인가"를 이것으로 판정한다. 클라에 따로 두지 마라(빠진 코드가 엉뚱하게 "CLI 종료"로 말한다).
 * 코드를 늘릴 때는 유니언·이 목록·`ide.cmdError.<code>` 를 함께(클라 테스트가 확인한다).
 */
export const COMMAND_ERROR_CODES = [
  'spawn', 'stdin', 'exit', 'crash', 'cli', 'maxTurns', 'agentView', 'orphaned', 'local', 'dispatchResult',
  'usageLimit', 'creditCap',
] as const satisfies readonly CommandErrorCode[];

/** 종료 코드 유무로 문장이 갈리는 코드 — 코드가 없으면 `<code>Unknown` 문장을 쓴다. */
export const COMMAND_ERROR_CODES_WITH_EXIT = ['exit', 'crash'] as const satisfies readonly CommandErrorCode[];

/** §5.5 #17-12 ③-7 — 실패 문장이 부를 엔진 이름(번역하지 않는다). 문장에 박지 마라 — 같은 사유 코드의 다른 엔진이 남의 이름으로 불린다. */
export const AGENT_ENGINE_CLI_LABEL: Record<AgentEngineKind, string> = {
  claude: 'Claude CLI',
  codex: 'Codex CLI',
  // 로컬 엔진은 CLI 를 띄우지 않는다(자기 사유 코드 `local` 을 쓴다). CLI 문장에 닿는 길은 없지만,
  //   엔진이 늘 때 이 표가 비어 조용히 빈 이름이 뜨는 일이 없도록 채워 둔다.
  local: 'Local engine',
};

/** 엔진을 모르는 사유(옛 명령·세션이 사라진 봉합분)가 쓰는 이름 — **클로드로 단정하지 않는다**. */
export const UNKNOWN_ENGINE_CLI_LABEL = 'CLI';

/** §2.4 — 한도 정지로 고쳐 적어도 되는 실패 사유(엔진이 신고한 실패만). 나머지는 원인이 이미 분명하고, `local` 엔 요금제 한도가 없다. */
export const USAGE_LIMIT_PROMOTABLE_ERROR_CODES: ReadonlySet<CommandErrorCode> = new Set<CommandErrorCode>([
  'cli', 'exit', 'agentView',
]);

// ─── 훅 버블 읽기 전용 경계 (§5.5 #17 / #17-29) ───

/**
 * 훅 버블인가 = 읽기 전용인가. 외부에서 연 세션의 시각화라 스폰 주입(컨텍스트·카드 지시문·목표·집행)도 완료 신고도 없어 명령을 넣으면 매달린다.
 * 못 찾으면(`null`/`undefined`) 훅으로 본다. 서버 REST 가드와 클라 UI 가 같은 함수를 쓴다.
 */
export function isReadOnlyHookAgent(agent: { customCreated?: boolean } | null | undefined): boolean {
  return !agent?.customCreated;
}

/** 훅 버블에 쓰기를 시도했을 때 서버가 돌려주는 사유 코드(REST 403 공용). */
export const READ_ONLY_HOOK_AGENT_ERROR = 'read-only-hook-agent';

// ─── iframe 프록시 ───

/** 프록시 경로 — IframeView에서 cross-origin 페이지를 same-origin으로 로드 */
export const IFRAME_PROXY_PATH = '/iframe-proxy';

// ─── iframe 서버 감지 ───

/** 프론트엔드 dev server 판별 패턴 (명령어에 포함 시 frontend) */
export const FRONTEND_SERVER_PATTERNS: readonly string[] = [
  'vite', 'next dev', 'next start', 'nuxt dev', 'nuxt start',
  'webpack-dev-server', 'webpack serve', 'react-scripts start',
  'ng serve', 'angular', 'astro dev', 'remix dev', 'gatsby develop',
  'parcel', 'snowpack dev', 'turbopack',
];

/** §7.11 — 끝난 Bash 하나에서 프리뷰 후보로 삼을 루프백 주소의 상한. 한 명령이 주소를 수십 개
 *  뱉어도(테스트 로그·접근로그) 그만큼 probe 를 날리지 않게 막는다. */
export const LOOPBACK_SNIFF_URLS_PER_BASH = 4;

/** §7.11 — 같은 (세션, 포트)를 다시 probe 하기까지의 최소 간격(ms). 에이전트는 Bash 를 수백 번
 *  돌리므로 이 문이 없으면 같은 주소에 매번 TCP+HTTP 를 날린다. */
export const LOOPBACK_SNIFF_PROBE_TTL_MS = 60_000;

// §7.11 iframe 서버 로그 스트리밍

/** 서버 측 port 당 ring buffer 최대 라인 수 */
export const IFRAME_LOG_SERVER_BUFFER_MAX = 200;
/** 클라이언트 측 ring buffer 최대 라인 수 (팝업 렌더) */
export const IFRAME_LOG_CLIENT_BUFFER_MAX = 1000;
/** outputFile tail polling 간격 (ms) — BackgroundShellWatcher 와 동일 */
export const IFRAME_LOG_POLL_INTERVAL_MS = 1500;
/** 델타 push 마이크로배치 간격 (ms) — 폭주 보호 */
export const IFRAME_LOG_BATCH_MS = 50;
/** 구독 시작 시 tail read 최대 바이트 */
export const IFRAME_LOG_TAIL_BYTES = 64 * 1024;

// §7.11 죽은 iframe 위성 자동 제거

/** 죽은 iframe 위성이 자동으로 걷히기까지의 grace(ms) — 그동안 dim 으로 남아 Restart 로 되살릴 수 있다. */
export const IFRAME_DEAD_GRACE_MS = 60_000;

// ─── 이미지 붙여넣기 ───

/** 이미지 1장 최대 크기 (bytes) — 10MB */
export const IMAGE_MAX_SIZE = 10 * 1024 * 1024;
/** 한 번에 붙여넣기 가능한 최대 이미지 수 */
export const IMAGE_MAX_COUNT = 20;
/** 허용 MIME 타입 */
export const IMAGE_ALLOWED_TYPES: readonly string[] = [
  'image/png', 'image/jpeg', 'image/gif', 'image/webp', 'image/svg+xml',
];
/** 이미지 저장 디렉토리 이름 (save/ 하위) */
export const IMAGE_SAVE_DIR = 'images';


// ─── Git Status (§7.6 GitStatusCard) ───

export const GIT_STATUS_CONFIG = {
  /** 서버 캐시 TTL (ms). 동일 projectName 재조회 시 이 시간 내면 캐시 반환. */
  CACHE_TTL_MS: 3_000,
  /** 최근 커밋 리스트 길이 */
  COMMIT_LIST_SIZE: 3,
  /** git 명령 타임아웃 (ms) */
  COMMAND_TIMEOUT_MS: 5_000,
  /** root 버블 dirty dot 색상 (amber-500) */
  DIRTY_DOT_COLOR: '#F59E0B',
  /** Claude 생성 커밋 감지용 Co-Authored-By 문자열 (소문자 비교) */
  CLAUDE_COAUTHOR_MARKER: 'co-authored-by: claude',
} as const;

// Comment Box (언리얼 블프 스타일 주석)

/** Comment Box 기본값 — 크기·색·폰트·LOD 임계치는 여기서만(§3.3). */
export const COMMENT_BOX_DEFAULTS = {
  /** 새 박스 생성 시 선택된 버블 bbox 에 덧붙일 padding (px). */
  PADDING: 40,
  /** 선택 없이 빈 캔버스에서 생성했을 때 초기 크기 (px). */
  EMPTY_WIDTH: 320,
  EMPTY_HEIGHT: 200,
  /** 리사이즈 최소 크기. */
  MIN_WIDTH: 160,
  MIN_HEIGHT: 100,
  /** 텍스트 헤더 높이 (자식 영역 상단 여백). */
  HEADER_HEIGHT: 32,
  /** 기본 배경/텍스트. */
  FONT_SIZE: 14,
  OPACITY: 0.35,
  /** 기본 색 — 어두운 회색(slate-700). 사용자가 새 코멘트를 만들 때의 차분한 출발점. */
  DEFAULT_COLOR: '#334155',
  /** 기본 텍스트. i18n key 를 직접 넣지 않고 클라이언트에서 생성. */
  DEFAULT_TEXT: 'Comment',
  /** 자식이 떨어진 위치가 Comment 영역을 벗어나면 membership 에서 자동 제외 (px margin). */
  MEMBERSHIP_MARGIN: 8,
} as const;

/** 라벨 LOD — 줌 < BALLOON_BELOW 면 박스 밖 위에 큰 풍선 라벨, 그 위로는 박스 안 헤더. */
export const COMMENT_BOX_LOD = {
  /** 이 zoom 미만이면 외부 풍선 라벨 표시. */
  BALLOON_BELOW: 0.55,
  /** 풍선 폰트는 zoom 이 작을수록 상대적으로 커짐 — 스크린 고정 사이즈로 렌더하기 위해 1/zoom 비율 사용. */
  BALLOON_SCREEN_FONT_PX: 18,
  /** 풍선 최대 글자 수 (넘으면 ellipsis). */
  BALLOON_MAX_CHARS: 80,
} as const;

/** §4 가시성 LOD — 안 보이면(화면 밖·전면 오버레이에 가림) 안 그린다. 줌아웃은 멀리서 보는 것이라 이펙트·정보를 빼지 마라. */
export const CANVAS_LOD = {
  /** 뷰포트 밖 노드·엣지를 아예 렌더하지 않는다(React Flow onlyRenderVisibleElements). */
  CULL_OFFSCREEN: true,
} as const;

/**
 * §5.4 #31 연결 무리 강조(Ctrl/Cmd + 버블 잡기). 색을 새로 칠하지 않는다 — 카테고리 색 사이에서 새 색은 "종류"로 읽힌다. 밝기와 흰 빛으로만.
 * scale 은 건드리지 마라 — 엣지 끝점은 `measured` 기준이라 화살표가 어긋난다.
 */
export const LINK_FOCUS = {
  /** 무리 밖 버블이 물러나는 불투명도(곱). 0 이면 사라지므로 "거기 있다"는 것은 남긴다. */
  DIM_OPACITY: 0.22,
  /** 물러난 것에서 색기를 뺀다 — 투명도만 낮추면 원색이 그대로 눈에 걸린다. */
  DIM_SATURATE: 0.4,
  /** 무리 안 버블을 살짝 올려 주는 밝기(곱). */
  LIT_BRIGHTNESS: 1.12,
  /**
   * 빛의 색 — 흰빛 하나로 고정한다(`R,G,B`). 알파는 아래 값들이 따로 정하므로 문자열이 아니라
   * 성분으로 둔다: 미리보기와 확정 사이를 **알파로 보간**해야 세기가 한 축으로 이어진다.
   */
  TINT_RGB: '255,255,255',
  /** 무리 안 버블의 테두리 — 어떤 카테고리 색 위에서도 대비가 선다. */
  RING_ALPHA: 0.55,
  RING_WIDTH: 2,
  GLOW_ALPHA: 0.16,
  GLOW_BLUR: 16,
  /** 중심(잡은 버블) — 같은 모양을 한 단계 강하게. */
  FOCUS_RING_ALPHA: 0.92,
  FOCUS_RING_WIDTH: 3,
  FOCUS_GLOW_ALPHA: 0.3,
  FOCUS_GLOW_BLUR: 26,
  /** 강조가 켜지고 꺼지는 시간(ms) — 손끝 반응이라 짧게. */
  TRANSITION_MS: 150,
  /** 미리보기(Ctrl 만 쥐고 올림) 세기(곱) — 확정과 같으면 "이미 일어났다"로 읽힌다. */
  HOVER_STRENGTH: 0.55,
  /** 무리 밖 엣지의 불투명도(곱). 버블보다 더 물러난다 — 선이 남아 있으면 시야가 어지럽다. */
  EDGE_DIM_OPACITY: 0.12,
  /** 무리 안 엣지 굵기(곱)와 불투명도. */
  EDGE_LIT_WIDTH: 1.7,
  EDGE_LIT_OPACITY: 1,
} as const;

/** §5.4 #33 — 정리 띠 순서 = 지금 봐야 하는 급한 정도(종류가 아니라 상태). 새 띠는 한 줄 추가로만(배치 함수는 이름을 모른다, §3.3). */
export const TIDY_BAND_ORDER: readonly TidyBand[] = ['running', 'attention', 'waiting', 'folder', 'other'];

/** §5.4 #33 정리 배치 값 — 간격은 물리(`MAGNET_GAP`·`REPULSION_RANGE`)보다 넉넉해야 한다(물리가 다시 밀면 곧 풀린다). */
export const TIDY_LAYOUT = {
  /** 이웃 간격(px). `RING_GAP` < `ROW_GAP` < `BAND_GAP` 의 크기 차이가 이웃 / 다음 줄 / 다른 칸으로 읽힌다(§5.4 #33 (C)). */
  RING_GAP: 34,
  /** 한 칸이 여러 줄(또는 여러 고리)로 접혔을 때 줄과 줄 사이 간격(px). */
  ROW_GAP: 30,
  /** 칸과 칸 사이 간격(px) — 여기서 "무리가 갈렸다"가 읽힌다. 줄 사이보다 확실히 넓다. */
  BAND_GAP: 96,
  /** 가장 안쪽 고리의 최소 반경(px). 하나뿐이어도 다음 띠가 코앞에 붙지 않게. */
  MIN_RADIUS: 150,
  /**
   * 세로 눌림의 하한(0<a≤1). 캔버스 바운딩 박스의 세로/가로 비를 그대로 쓰되 이보다 납작해지지
   * 않게 막는다 — 너무 납작하면 고리가 띠처럼 보여 "동심"이라는 뜻이 사라진다.
   */
  MIN_ASPECT: 0.62,
  /** 타원 호 길이를 재는 표본 수. 자리 나눔이 각도가 아니라 **호 길이** 기준이라 필요하다. */
  ARC_SAMPLES: 720,
  /** 옮겨 가는 시간(ms). */
  DURATION_MS: 720,
  /** 띠마다 늦게 출발하는 간격(ms) — 안쪽부터 차례로 앉아 한꺼번에 뒤엉키지 않는다. */
  BAND_STAGGER_MS: 70,
  /** 이만큼도 안 움직이는 버블은 목록에서 뺀다(px) — 이미 제자리다. */
  SETTLED_EPSILON: 1,
  /** §5.4 #33 (I) 무리 사이 간격(px) — `BAND_GAP` 보다 넓다(덩어리는 빈 자리 말고 경계가 없다). */
  CLUSTER_GAP: 130,
  /** §5.4 #33 (I-2) 연속값을 자르는 분위 수 — 절대 기준이면 한 칸에 몰린다(§5.24 `quantile`). `TIDY_BAND_ORDER` 수와 맞춰 지도 크기가 안 튀게 한다. */
  QUANTILE_BUCKETS: 5,
  /**
   * §5.4 #33 (I-5) 줄 세우기 — 한 줄이 캔버스 바운딩 박스(§3.3 `layoutBounds`)의 이 비율까지만
   * 쓴다. 상자를 넘겨 앉히면 (B) 가 말한 물리 클램프에 도로 눌려 정리한 모양이 앉자마자 망가진다.
   */
  LANE_FILL: 0.92,
} as const;

/**
 * §5.1 #2-2 등장 영역 — 새 버블의 첫 자리(주인 둘레 동심 고리 — 가장 가까운 고리부터 빈칸, 없으면 한 고리씩 바깥). 간격은 정리(§5.4 #33)와 같은 `TIDY_LAYOUT`·`SATELLITE_*` 값을 쓴다
 * — 같아야 물리가 다시 밀지 않는다(§5.1 #2-2 (J)).
 */
export const SPAWN_ZONE = {
  /** 바깥 방향을 모를 때 고리 첫 칸 방향(라디안) = 12시, 각이 커지면 시계 방향(화면 y 가 아래로). 위성은 윗선 반대편 부채꼴이 먼저다. */
  START_ANGLE: -Math.PI / 2,
  /** 위성 칸 기준 지름(px, 파일 위성 범위의 가운데). 한 부모의 위성이 한 격자를 나눠 써야 고리로 보인다(큰 위성은 겹침 판정이 거른다). */
  SATELLITE_SLOT: (FILE_MIN_SIZE + FILE_MAX_SIZE) / 2,
  /** 상자가 없을 때(시험·폴백) 훑는 고리 수의 상한 — 탐색이 끝나는 자리. */
  MAX_RINGS: 24,
} as const;

/** §5.23 큰 원(`radialLayout`)에서 빼는 타입 — 반지름이 개수에 비례해 수십 개가 들면 원이 물리 상자를 넘어 이웃까지 벽으로 민다. 새 타입은 한 줄로. */
export const WEB_ORBIT_TYPES: ReadonlySet<BubbleType> = new Set<BubbleType>(['domain']);

/**
 * §5.4 #33 (I) 정리 기준(순서 = 패널 순서). `geometry` 는 별개 축이다 — 순위 있는 기준은 줄 세우기, 순위 없는 분류는 덩어리(뜻 없는 서열 ❌).
 * 새 기준은 한 줄 추가로만(§3.3).
 */
export const TIDY_SORTS: readonly { readonly id: TidySort; readonly geometry: TidyGeometry }[] = [
  /** (A) 의 띠 순서 — 도는 것이 맨 윗 줄. */
  { id: 'status', geometry: 'rows' },
  /** 같은 종류끼리 한 덩어리 — "이 파일들이 다 어디 있더라". */
  { id: 'kind', geometry: 'clusters' },
  /** 많이 만진 순 — 축(읽기/쓰기)은 §5.24 히트맵이 정한다. */
  { id: 'heat', geometry: 'rows' },
  /** 최근에 만진 순 — 방금 만진 것이 맨 윗 줄 왼쪽. */
  { id: 'recent', geometry: 'rows' },
  /** 에이전트 무리끼리 한 덩어리 — "이 에이전트가 건드린 게 뭐뭐지". 주인이 덩어리 가운데. */
  { id: 'lineage', geometry: 'clusters' },
];

/** §5.4 #33 (I-4) 정리 기준 기본값 — 종전 동작 그대로라 이 기능이 아무것도 빼앗지 않는다. */
export const DEFAULT_TIDY_SORT: TidySort = 'status';

/** 알 수 없는 값이 들어와도 화면이 비지 않게 — 기본값으로 접는다(`normalizeHeatCurve` 선례). */
export function normalizeTidySort(value: unknown): TidySort {
  return TIDY_SORTS.some((s) => s.id === value) ? (value as TidySort) : DEFAULT_TIDY_SORT;
}

/** 이 기준이 어떤 기하로 앉는가. 표 밖의 값이면 줄 세우기(기본 기하). */
export function tidyGeometryOf(sort: TidySort): TidyGeometry {
  return TIDY_SORTS.find((s) => s.id === sort)?.geometry ?? 'rows';
}

/** §5.9 캡처 버블 기본값(캔버스 독립 요소라 절대좌표, 16:9). 크롬은 무채색 — 채도 높은 색면은 라이브 영상과 싸운다. 색은 라이브 도트·선택 링·조작 링에만. */
export const CAPTURE_BUBBLE_DEFAULTS = {
  /** 새 캡처 버블 초기 크기 (px, 16:9). */
  DEFAULT_WIDTH: 320,
  DEFAULT_HEIGHT: 180,
  /** 리사이즈 최소 크기. */
  MIN_WIDTH: 160,
  MIN_HEIGHT: 90,
  /** 라벨 헤더 높이(px). */
  HEADER_HEIGHT: 26,
  /** 정체성/선택 액센트 — sky-400. 링·아이콘 등 얇은 선에만 쓴다(색면 ❌). */
  ACCENT_COLOR: '#38BDF8',
  /** 라이브(녹화등) 도트 — 옛 rose 는 여기 6px 점으로만 남는다. */
  LIVE_COLOR: '#FB7185',
  /** 조작 중 링 — 기존 emerald 규칙 유지. */
  CONTROL_COLOR: '#10B981',
  /** 크롬(헤더·타이틀바) 유리면. */
  CHROME_BG: 'rgba(14,17,23,0.88)',
  /** 크롬 테두리 헤어라인. */
  CHROME_BORDER: 'rgba(255,255,255,0.10)',
  /** 영상 배경(레터박스). */
  STAGE_BG: '#07090D',
} as const;

/** §5.9 캡처 버블 자석 스냅 값. 임계값은 화면 px — 판정 때 줌으로 나눈다(줌과 무관하게 손끝 감각이 같게). */
export const CAPTURE_SNAP = {
  /** 이 거리(화면 px) 안으로 들어오면 변을 붙인다. */
  THRESHOLD_PX: 12,
  /**
   * 맞대기(변끼리 이어 붙이기) 후보에 주는 우선 가중치(화면 px). 같은 거리에서 "정렬"과
   * "붙이기"가 경합하면 붙이기가 이긴다 — 사용자가 원하는 건 대개 이어 붙이기다.
   */
  BUTT_BONUS_PX: 5,
  /**
   * 맞대기로 인정할 최소 겹침(캔버스 px). 옆을 스치듯 지나가는 먼 버블에 변이 빨려가는
   * 착시를 막는다(세로로 거의 안 겹치는데 좌우 변이 붙는 현상).
   */
  MIN_OVERLAP: 24,
  /** 스냅이 걸린 축을 보여 주는 가이드선 색 — 맞대기(이어 붙임). */
  GUIDE_BUTT_COLOR: '#38BDF8',
  /** 가이드선 색 — 정렬(변 맞춤, 붙지는 않음). */
  GUIDE_ALIGN_COLOR: '#A78BFA',
  /** 가이드선 두께(화면 px) — 렌더 시 줌으로 나눠 캔버스 단위로 환산. */
  GUIDE_WIDTH_PX: 1.5,
} as const;

/** §5.9 캡처 플레이테스트(녹화 + 구간 프레임 첨부). 영상은 렌더러 메모리(Blob)에만 살아 길이·개수 상한이 곧 안전장치다. */
export const CAPTURE_PLAYTEST = {
  /** 한 클립 최대 길이(초). 넘으면 녹화가 스스로 멈춘다(누르고 잊어도 메모리가 자라지 않게). */
  MAX_CLIP_SECONDS: 180,
  /** 버블당 보관 클립 수. 넘치면 가장 오래된 것부터 버린다(Blob URL 도 함께 되돌린다). */
  MAX_CLIPS_PER_BUBBLE: 6,
  /** 구간에서 뽑을 프레임 장수 선택지(세그먼트 피커). */
  FRAME_COUNT_OPTIONS: [1, 2, 4, 6, 9],
  /** 기본 프레임 장수 — 한 장은 맥락이 없고 열 장은 입력창을 덮는다. */
  DEFAULT_FRAME_COUNT: 4,
  /** 한 번에 붙일 수 있는 최대 프레임 장수. */
  MAX_FRAME_COUNT: 9,
  /** 구간 최소 길이(ms). 손잡이가 이보다 좁아지지 않는다(프레임이 전부 같은 그림이 되는 것 방지). */
  MIN_RANGE_MS: 200,
  /** MediaRecorder 조각 주기(ms). 조각이 있어야 중간에 멈춰도 앞부분이 살아 있다. */
  TIMESLICE_MS: 1000,
  /** 녹화 컨테이너 후보 — 앞에서부터 이 환경이 지원하는 첫 번째를 쓴다(Chromium/Electron 기준). */
  MIME_CANDIDATES: ["video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"],
  /** 프레임 한 장을 뽑을 때 seek 를 기다리는 상한(ms). 못 받으면 그 장은 건너뛴다(무한 대기 ❌). */
  SEEK_TIMEOUT_MS: 4000,
  /** 첨부 프레임 가로 상한(px). 4K 원본이어도 이 폭으로 줄여 붙인다(업로드·토큰 절감). */
  FRAME_MAX_WIDTH: 1280,
  /** 녹화 중 표시색 — 라이브 도트(LIVE_COLOR)와 구분되는 진한 붉음(red-500). */
  RECORD_COLOR: "#EF4444",
} as const;

/** UE 블프 풍 팔레트 — CommentBoxDetail 색 버튼 소스. */
export const COMMENT_BOX_PALETTE: readonly { id: string; label: string; color: string }[] = [
  { id: 'amber', label: 'Amber', color: '#F59E0B' },
  { id: 'rose', label: 'Rose', color: '#F43F5E' },
  { id: 'emerald', label: 'Emerald', color: '#10B981' },
  { id: 'sky', label: 'Sky', color: '#0EA5E9' },
  { id: 'violet', label: 'Violet', color: '#8B5CF6' },
  { id: 'pink', label: 'Pink', color: '#EC4899' },
  { id: 'teal', label: 'Teal', color: '#14B8A6' },
  { id: 'slate', label: 'Slate', color: '#64748B' },
] as const;

// ─── 클라 스트림 이벤트 누적 상한 (성능: 장시간 세션 메모리/렌더 폭증 방지) ───

/** 세션 스트림 클라 버퍼 상한(오래된 것부터 자른다). 표시 전용이라 오래된 tool_use↔tool_result 짝이 깨져도 된다. */
export const STREAM_EVENTS_MAX_PER_SESSION = 4000;

/** 상한을 넘으면 slack 을 넘겼을 때만 한 번에 cap 으로 자른다 — 매 append 마다 앞을 자르면 StreamRenderer 증분 파서가 매번 전체 재구축한다. */
export const STREAM_EVENTS_TRIM_SLACK = 512;

/** 비활성 세션 클라 스트림 버퍼 상한 — 렌더되지 않아 작게. 다시 열면 서버 버퍼(/api/subagent-streams/:agentId)에서 복구된다. */
export const STREAM_EVENTS_MAX_PER_INACTIVE_SESSION = 300;

/** 비활성 버퍼를 둘 세션 수 — 넘으면 마지막 수신이 오래된 것부터 지운다(다시 열면 서버에서 복구). */
export const STREAM_INACTIVE_SESSIONS_MAX = 20;

/** §5.5 #17-12 — 복원 창 위쪽을 거슬러 받는 이벤트 수(경계 가까이 올라왔을 때만). 받은 만큼 활성 상한에 더한다 — 안 그러면 다음 라이브 줄에 도로 잘린다. */
export const STREAM_HISTORY_PAGE_EVENTS = 1000;

/** 서버가 과거 구간 한 번에 내주는 최대 이벤트 수 — 요청 값이 커도 이 수로 자른다. */
export const STREAM_HISTORY_PAGE_MAX = 2000;

// 서버 코어 로그 뷰어 (§7.7)

/** 서버 serverLogService ring buffer 최대 라인 수. 초과 시 가장 오래된 것부터 제거. */
export const SERVER_LOG_BUFFER_MAX = 1000;
/** 클라 ServerLogPopup ring buffer 최대 라인 수 (팝업 렌더 메모리 상한). */
export const SERVER_LOG_CLIENT_BUFFER_MAX = 2000;
/** 새 로그 라인 델타 push 마이크로배치 간격 (ms) — 폭주 보호. */
export const SERVER_LOG_BATCH_MS = 50;
/** "최근 N줄만" 토글 때 렌더할 줄 수(§7.7) — DOM 비용 고정. */
export const SERVER_LOG_RECENT_VIEW_LIMIT = 200;

// ─── §5.5 #17-12 IDE 스트림 표시 밀도 (표시 계층 전용 설정) ───

/** 밀도 토글 순환 순서 = UI 표시 순서. */
export const STREAM_DENSITIES: readonly StreamDensity[] = ['compact', 'standard', 'raw'] as const;

// §5.5 #17-16 — 묶음 최소 개수 문턱(STREAM_TOOL_GROUP_MIN_RUN)은 폐지됐다. 도구는 1개짜리도 처음부터
//   묶음 안에서 태어난다(문턱이 있으면 "홑 상자 → 묶음 흡수" 로 리스트 높이가 출렁였다).

/** Edit 계열 diff 를 자동으로 펼쳐 두는 변경 줄 수 상한(초과하면 접힌 채 "+N줄"). */
export const STREAM_DIFF_AUTO_EXPAND_MAX_LINES = 20;

/** §5.5 #17-30 — 세션당 diff 리뷰 코멘트 개수 상한(영속하지 않지만 메모리가 자라지 않게, §3.2.3). 넘으면 화면이 안내한다. */
export const DIFF_COMMENT_MAX = 50;

// §5.5 #17-28 "간결" 밀도 — 아래 상수가 얼마나 남길지 정한다.

/** 간결에서 번호 목록 카드가 보여주는 항목 수 — 나머지는 `+N` 한 줄. */
export const STREAM_COMPACT_LIST_PREVIEW = 3;

/** 간결에서 접힌 카드/본문 요약 한 줄의 최대 글자 수(넘으면 말줄임). */
export const STREAM_COMPACT_SUMMARY_CHARS = 90;


/** agentId 당 보관하는 번호 목록 정렬 카드 최대 개수 (ring buffer 캡, 초과 시 오래된 것부터 제거). */
export const AGENT_LISTS_MAX_PER_AGENT = 50;


// §5.14 플레이 버블 (이 프로젝트를 켜는 버튼)

/** 플레이 버튼 버블 기본 크기. 캔버스에서 한 손에 잡히는 작은 판. */
export const PLAY_BUBBLE_DEFAULT_WIDTH = 156;
export const PLAY_BUBBLE_DEFAULT_HEIGHT = 100;

/** 프리뷰(iframe) 버블 기본 크기. */
export const PLAY_PREVIEW_DEFAULT_WIDTH = 520;
export const PLAY_PREVIEW_DEFAULT_HEIGHT = 340;

/** 프리뷰가 처음 뜰 때 버튼과 벌리는 간격(px) — "버튼 주변에" 뜬다는 규칙의 수치. */
export const PLAY_PREVIEW_GAP = 32;

/** start 후 서버가 응답하기를 기다리는 최대 시간. 넘기면 `failed` + 사유 표시. */
export const PLAY_START_TIMEOUT_MS = 40_000;

/** 기동 대기 중 포트/URL 을 확인하는 간격. */
export const PLAY_PROBE_INTERVAL_MS = 500;

/** running 버블의 생사를 확인하는 스윕 간격(§7.11 checkIframesAlive 와 같은 주기). */
export const PLAY_ALIVE_SWEEP_MS = 5_000;

/** 정적 서빙(kind='static') 후보로 볼 index 파일 이름. 앞에서부터 먼저 찾는다. */
export const PLAY_STATIC_INDEX_FILES: readonly string[] = ['index.html', 'index.htm'];

/** 정적 서빙 루트 후보 폴더(프로젝트 루트 기준). 빈 문자열 = 루트 자신. */
export const PLAY_STATIC_ROOT_DIRS: readonly string[] = ['', 'public', 'dist', 'build', 'docs', 'src', 'web', 'www'];

/** §5.14 ④ — 실행법을 못 찾았을 때 에이전트에게 보내는 명령(기존 큐, 답은 `POST /api/play-recipe`). 서버를 띄우지 마라 — 켜는 법만 등록한다. */
export function buildPlayRecipeAskPrompt(args: {
  serverBase: string;
  serverToken: string;
  bubbleId: string;
  projectPath: string;
  identityFile?: string;
}): string {
  const { serverBase, serverToken, bubbleId, projectPath } = args;
  const { base, tokenHdr } = cardEndpointRefs(serverBase, serverToken);
  return `이 프로젝트(\`${projectPath}\`)를 **어떻게 실행하는지**만 알아내서 아래 엔드포인트로 등록해 주세요.

**서버를 띄우지 마세요.** 실행은 사용자가 캔버스의 플레이 버튼을 누를 때 Vibisual 이 합니다. 당신이 할 일은 조사와 등록뿐입니다.

1. \`package.json\` 의 scripts, vite/next/astro 설정, python(app.py·main.py·manage.py), go/cargo, 또는 그냥 열면 되는 \`index.html\` 이 있는지 확인하세요.
2. 사용자가 "플레이"를 눌렀을 때 열려야 할 **한 가지**를 고르세요(여러 개면 사용자가 눈으로 볼 화면 쪽).
3. 아래 curl 을 **1회** 실행해 등록하세요.

- \`kind\`: 명령 없이 정적 파일만 열면 되면 \`"static"\`, 셸 명령이 필요하면 \`"command"\`.
- \`command\`: (\`kind="command"\`) 실제 기동 명령. 포트를 인자로 받으면 \`{port}\` 토큰을 써도 됩니다.
- \`cwd\`: 명령을 실행할 절대 경로(대개 프로젝트 루트).
- \`root\`: (\`kind="static"\`) 서빙할 폴더의 절대 경로.
- \`port\`: 알고 있으면 숫자로. 모르면 생략.
- \`openPath\`: 열 경로(예: \`/index.html\`). 루트면 생략.
- \`label\`: 사람이 읽을 한 줄(예: \`pnpm dev (vite)\`).

\`\`\`bash
curl -s -X POST "${base}/api/play-recipe" \\
  ${tokenHdr} \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"bubbleId":"${bubbleId}","kind":"command","command":"pnpm dev","cwd":"${projectPath.replace(/\\/g, '/')}","port":5173,"openPath":"/","label":"pnpm dev"}
JSON
\`\`\`

등록이 끝나면 한 줄로만 알려 주세요("실행법을 등록했습니다: <label>"). 서버 기동·빌드·설치는 하지 마세요.`;
}

// ─── §5.15 — 스펙 보드 (요구사항 → 수용 기준 → 작업 카드 → 실행) ───

/** 스펙 표지 버블 기본 크기. 캔버스에서는 표지만 보이고 본문은 보드 패널에서 읽는다. */
export const SPEC_BUBBLE_DEFAULT_WIDTH = 220;
export const SPEC_BUBBLE_DEFAULT_HEIGHT = 140;

/** 스펙 제목·수용 기준 한 줄의 길이 상한 — 한 줄이 문단이 되면 목록이 읽히지 않는다. */
export const SPEC_TITLE_MAX = 120;
export const SPEC_ITEM_TEXT_MAX = 400;

/** 스펙 본문(마크다운) 길이 상한. 넘으면 서버가 잘라서 저장한다(무한 성장 차단). */
export const SPEC_BODY_MAX = 20_000;

/** 스펙 한 장이 가질 수 있는 수용 기준 개수 상한. */
export const SPEC_MAX_ITEMS = 60;

// ─── §5.16 — 리뷰·승인 레인 ───

/**
 * 리뷰 한 건에 실을 diff 본문 바이트 상한. 넘으면 자르고 `diffTruncated` 로 말한다.
 * 체크포인트에 함께 저장되므로(§5.16 영속) 이 값이 곧 리뷰 한 건의 최대 무게다.
 */
export const REVIEW_DIFF_MAX_BYTES = 120_000;

/** 리뷰 한 건에 실을 변경 파일 개수 상한. 넘으면 자르고 `filesTruncated` 로 말한다. */
export const REVIEW_FILES_MAX = 200;

/** 프로젝트당 리뷰 개수 상한(§9). 넘으면 오래된 것부터 버리되 pending 은 남긴다. */
export const REVIEW_REQUESTS_MAX_PER_PROJECT = 40;

/** 리뷰 한 건이 보관할 결정 이력 개수 상한. 넘으면 오래된 것부터 버린다. */
export const REVIEW_DECISIONS_MAX = 20;

/** 반려 사유 길이 상한. 그대로 다음 프롬프트가 되므로 한 명령에 실릴 만큼만 받는다. */
export const REVIEW_REASON_MAX = 2_000;

/** 반려 명령에 실을 변경 파일 수 상한 — 넘으면 잘라 내고 "+N" 으로 말한다. */
export const REVIEW_REJECT_FILES_MAX = 40;


/** 작업 카드(커스텀 에이전트) 라벨로 쓸 수용 기준 앞머리 길이. */
export const SPEC_TASK_LABEL_MAX = 40;

/** 작업 카드를 놓을 자리 — 스펙 표지 오른쪽으로 이만큼 띄우고, 세로로 이 간격씩 쌓는다. */
export const SPEC_TASK_OFFSET_X = 320;
export const SPEC_TASK_GAP_Y = 150;

/** §5.15 — 작업 카드의 `AgentConfig.rules` 앞에 붙는 자동 섹션(새 주입 경로 ❌). 손으로 고친 rules 에서 이 블록만 갈아 끼우려고 표식을 둔다. */
export const SPEC_RULES_BEGIN = '<!-- vibisual:spec-task:begin -->';
export const SPEC_RULES_END = '<!-- vibisual:spec-task:end -->';

/** 작업 카드 규칙 블록 본문 조립. 스펙 본문은 길 수 있으므로 앞부분만 싣는다. */
export function buildSpecTaskRules(args: {
  specTitle: string;
  specBody: string;
  itemText: string;
  itemIndex: number;
  itemTotal: number;
  bodyExcerptMax?: number;
}): string {
  const { specTitle, specBody, itemText, itemIndex, itemTotal } = args;
  const max = args.bodyExcerptMax ?? 2_000;
  const body = specBody.length > max ? `${specBody.slice(0, max)}\n…(생략)` : specBody;
  return [
    SPEC_RULES_BEGIN,
    `# 스펙 작업 카드 (자동 — 스펙 보드 §5.15)`,
    '',
    `이 카드는 스펙 **"${specTitle}"** 의 수용 기준 ${itemIndex + 1}/${itemTotal} 에서 나왔습니다.`,
    '',
    `## 이 카드가 만족시켜야 할 수용 기준`,
    `- ${itemText}`,
    '',
    `## 스펙 본문`,
    body.trim().length > 0 ? body : '(본문 없음)',
    '',
    `수용 기준을 벗어나는 변경은 하지 말고, 스펙과 어긋나는 점을 발견하면 고치지 말고 보고하세요.`,
    SPEC_RULES_END,
  ].join('\n');
}


// ─── §5.18 — 에이전트 랩 (같은 과제를 설정만 바꿔 N벌) ───

/** 랩 표지 버블 기본 크기. 캔버스에서는 표지만 보이고 비교 표는 보드 패널에서 읽는다. */
export const LAB_BUBBLE_DEFAULT_WIDTH = 240;
export const LAB_BUBBLE_DEFAULT_HEIGHT = 150;

/** 랩 제목·변형 이름 길이 상한 — 한 줄이 문단이 되면 표가 읽히지 않는다. */
export const LAB_TITLE_MAX = 120;
export const LAB_VARIANT_LABEL_MAX = 60;

/** 과제 프롬프트 길이 상한. 그대로 명령 큐로 나가므로 한 명령에 실릴 만큼만 받는다. */
export const LAB_TASK_MAX = 8_000;

/** 변형 덧말(`rulesAppend`) 길이 상한 — 기준 rules 앞에 붙는 실험용 문장. */
export const LAB_RULES_APPEND_MAX = 2_000;

/** 표에 싣는 결과 요약(마지막 응답 앞머리) 길이 상한. */
export const LAB_SUMMARY_MAX = 300;

/** 랩당 변형 수 상한(§9) — 변형 하나 = 워크트리 + 에이전트 + CLI 라 한 번에 태우는 프로세스 수다. */
export const LAB_MAX_VARIANTS = 8;

/** 프로젝트당 보관할 랩 개수 상한. 넘으면 오래된 것부터 버리되 도는 랩은 남긴다. */
export const LAB_RUNS_MAX_PER_PROJECT = 20;

/** 변형 워크트리 이름 앞머리 — `.claude/worktrees/lab-<랩id끝자리>-<변형순번>`. */
export const LAB_WORKTREE_PREFIX = 'lab';

/** §7.10 — 트리째 죽인 뒤 폴더 삭제 전 대기(ms). `taskkill /T /F`·`kill(-pgid)` 는 신호만 보내 핸들이 남아, 곧바로 `rmSync` 하면 반만 지워진다. */
export const WORKTREE_REAP_SETTLE_MS = 700;

/** 변형 카드를 놓을 자리 — 랩 표지 오른쪽으로 이만큼 띄우고, 세로로 이 간격씩 쌓는다. */
export const LAB_CARD_OFFSET_X = 320;
export const LAB_CARD_GAP_Y = 150;

/** §5.18 — 변형 에이전트의 `AgentConfig.rules` 앞에 붙는 자동 섹션(§5.15 와 같은 문법). */
export const LAB_RULES_BEGIN = '<!-- vibisual:lab-variant:begin -->';
export const LAB_RULES_END = '<!-- vibisual:lab-variant:end -->';

/** 변형 규칙 블록 본문 조립. 덧말이 없으면 안내 줄만 남는다. */
export function buildLabVariantRules(args: {
  labTitle: string;
  variantLabel: string;
  variantIndex: number;
  variantTotal: number;
  rulesAppend?: string;
}): string {
  const { labTitle, variantLabel, variantIndex, variantTotal } = args;
  const append = (args.rulesAppend ?? '').trim();
  return [
    LAB_RULES_BEGIN,
    `# 에이전트 랩 변형 (자동 — 에이전트 랩 §5.18)`,
    '',
    `이 카드는 랩 **"${labTitle}"** 의 변형 ${variantIndex + 1}/${variantTotal}("${variantLabel}") 입니다.`,
    `같은 과제를 설정만 바꿔 여러 벌 돌려 비교하는 중이므로, **주어진 과제 범위만** 처리하고`,
    `다른 변형의 작업 공간을 건드리지 마세요.`,
    ...(append ? ['', '## 이 변형에만 적용되는 지시', append] : []),
    LAB_RULES_END,
  ].join('\n');
}

/** §5.18 — 추정 비용(USD). 단가를 모르면 `undefined`(0 이면 "공짜"로 읽힌다). 입력은 input 단가 하나로 — 변형끼리 상대 비교라 충분하다. */
export function estimateLabCostUsd(args: {
  inputTokens?: number;
  outputTokens?: number;
  pricing?: { input: number; output: number } | undefined;
}): number | undefined {
  const { pricing } = args;
  if (!pricing) return undefined;
  const input = args.inputTokens ?? 0;
  const output = args.outputTokens ?? 0;
  if (input === 0 && output === 0) return undefined;
  const usd = (input / 1_000_000) * pricing.input + (output / 1_000_000) * pricing.output;
  return Math.round(usd * 10_000) / 10_000;
}

// §5.5 #17-11 세션 반복 실행(루프)

/** `mode='count'` 루프의 목표 횟수 상한 (실수로 수만 회를 걸어 세션이 폭주하는 것 차단). */
export const SESSION_LOOP_MAX_ITERATIONS = 999;

/** 루프 폼의 기본 반복 횟수. */
export const SESSION_LOOP_DEFAULT_TOTAL = 5;

/** 회차 사이 기본 대기(ms). 0 = 직전 회차가 끝나는 즉시 다음 회차. */
export const SESSION_LOOP_DEFAULT_INTERVAL_MS = 0;

/** 회차 사이 대기 상한(ms) — 1시간. 이보다 긴 주기는 루프가 아니라 스케줄러의 영역. */
export const SESSION_LOOP_MAX_INTERVAL_MS = 60 * 60 * 1000;

/** 반복 명령 본문 최대 길이 (체크포인트 비대 방지). */
export const SESSION_LOOP_COMMAND_MAX = 8000;

/**
 * §5.5 #17-11 ⑪ — `contextMode='compact'` 루프가 회차 사이에 보내는 압축 명령 본문.
 * CLI 내장 슬래시 명령(§5.5 #17-2)이라 사용자가 입력창에 직접 치는 것과 같은 길을 탄다.
 */
export const SESSION_LOOP_COMPACT_COMMAND = '/compact';

/** §5.5 #17-11 ⑫(b) — `contextMode='clear'` 루프가 회차 사이에 보내는 초기화 명령 본문. */
export const SESSION_LOOP_CLEAR_COMMAND = '/clear';

/**
 * §5.5 #17-28 ⑩ (c) — 우리가 내부적으로 쏘는 슬래시 명령인가. `--disable-slash-commands` 는 내장 명령까지 막아(실측 2.1.263)
 * 그 줄을 끄면 `/compact` 셋(자율·교대·루프)이 조용히 죽는다. 사용자가 친 슬래시는 해당 없음 — 끈 스위치를 우리가 무력화하면 안 된다.
 */
export function isInternalSlashCommand(text: string): boolean {
  const t = text.trim();
  return t === AGENT_COMPACT_COMMAND
    || t === SESSION_LOOP_COMPACT_COMMAND
    || t === SESSION_LOOP_CLEAR_COMMAND;
}

/** §5.5 #17-28 ⑩ (c) — 스폰 인자에서 슬래시 차단 플래그만 뺀다(다른 주입 스위치는 그대로 — 명령 등록만 되살린다). 플래그 이름은 `CONTEXT_SPAWN_SWITCHES` 를 따른다. */
export function withoutSlashCommandFlag(args: readonly string[]): string[] {
  const flag = CONTEXT_SPAWN_SWITCHES[CONTEXT_SOURCE_IDS.slashCommands]?.flag;
  if (!flag) return [...args];
  return args.filter((a) => a !== flag);
}

/** §5.5 #17-11 ⑫(c)(f) — 진행 파일·명령 파일 경로 입력 길이 상한(경로 한 줄). */
export const SESSION_LOOP_PATH_MAX = 260;

/** §5.5 #17-11 ⑫(a) — 누적 비용 상한(USD)의 상한. 이보다 큰 값은 사실상 무제한과 같다. */
export const SESSION_LOOP_MAX_COST_USD_LIMIT = 10_000;

/** §5.5 #17-11 ⑫(a) — 벽시계 상한의 상한(ms) — 7일. */
export const SESSION_LOOP_MAX_DURATION_LIMIT_MS = 7 * 24 * 60 * 60 * 1000;

// ─── §5.5 #17-35 — 검증(Verify) ───

/** 세션 탭당 검증 이력 상한(§9). */
export const VERIFICATION_RUNS_MAX_PER_SESSION = 20;

/** "무엇을 확인할지" 한 줄의 최대 길이 (프롬프트·체크포인트 비대 방지). */
export const VERIFICATION_FOCUS_MAX = 2000;

/** 한 검증이 보관하는 시도(attempts) 최대 건수. */
export const VERIFICATION_ATTEMPTS_MAX = 12;

/** 판정 사유 한 줄의 최대 길이. */
export const VERIFICATION_REASON_MAX = 500;

/** 시도 한 줄의 `command`/`detail` 최대 길이. */
export const VERIFICATION_ATTEMPT_TEXT_MAX = 300;

// §5.5 #17-35 ⑨ 시연 상한 — 디스크에 PNG 를 남기는 유일한 검증 데이터라 개수 상한이 폴더 크기 상한이다(§9).

/** 세션 탭 하나가 보관하는 시연 최대 건수. 넘치면 가장 오래된 것부터 지운다(프레임 폴더째). */
export const VERIFICATION_DEMO_MAX_PER_SESSION = 6;

/** 시연 하나의 단계 최대 개수. */
export const VERIFICATION_DEMO_STEPS_MAX = 20;

/** 단계 한 줄의 최대 길이. */
export const VERIFICATION_DEMO_STEP_TEXT_MAX = 200;

/** 시연 이름 한 줄의 최대 길이. */
export const VERIFICATION_DEMO_LABEL_MAX = 80;

/** 기대 결과 한 줄의 최대 길이. */
export const VERIFICATION_DEMO_EXPECTED_MAX = 300;

/** 시연 하나의 프레임 상한 — `CAPTURE_PLAYTEST.MAX_FRAME_COUNT` 와 같은 수·이유(입력창을 그림으로 덮지 않는다). 매 검증 토큰에도 든다. */
export const VERIFICATION_DEMO_FRAMES_MAX = 9;

/** 시연 프레임이 사는 곳 — 프로젝트 `.vibisual/` 아래 폴더 이름(첨부 폴더와 **다른** 자리). */
export const VERIFICATION_DEMO_DIR = 'verify-demos';

/**
 * §5.5 #17-35 ③ — 그 탭 큐에 실제로 나가는 명령의 머리.
 * Claude Code 번들 스킬이라 우리가 실행 로직을 갖지 않는다 — 부르기만 한다.
 */
export const VERIFY_SLASH_COMMAND = '/verify';

/**
 * §5.5 #17-35 ④(b) — `/verify` 가 스스로 적어 두는 레시피 파일(리포 루트 기준 상대 경로).
 * 있으면 "그대로 따르라"고 알릴 뿐 **우리가 쓰지도 고치지도 않는다** — 그건 `/verify` 자신의 자리다.
 */
export const VERIFY_RECORDED_SKILL_PATH = '.claude/skills/verify/SKILL.md';

// ─── §7.11 프리뷰 조작 (판올림 번호 발급 대기) ───

/** 프리뷰 ↔ 주입 스크립트 메시지 표식 — 페이지 자신의 `postMessage` 와 가르려고, 이게 없는 메시지는 양쪽 다 무시한다. */
export const PREVIEW_PICK_SOURCE = 'vibisual-preview';

/** 집은 요소에서 가져올 텍스트 길이 상한. */
export const PREVIEW_PICK_TEXT_MAX = 80;

/**
 * §7.11 (G) — 프리뷰 안 Alt 를 부모로 넘기는 메시지 종류(`{ source, type, down, shift }`).
 * 주입 스크립트·`usePreviewPicker`·`useInspector` 가 이 한 곳을 본다 — 각자 적으면 한쪽만 고쳐져 다리가 끊긴다.
 */
export const PREVIEW_ALT_MESSAGE = 'alt';

/** 부모 → 프리뷰: Alt 를 우리가 가져갈지(`on`). 헤더 토글이 이 메시지를 보낸다. */
export const PREVIEW_ALT_CAPTURE_MESSAGE = 'alt-capture';

/** §7.16 — 프리뷰 → 부모: 마우스가 프레임 안에 있나(`on`). iframe 위에선 바깥 스크롤 상자가 `:hover` 를 못 받아 스크롤바가 안 뜬다 — 안에서 알려 hover 를 대신 세운다. */
export const PREVIEW_HOVER_MESSAGE = 'hover';

/**
 * §7.11 (G) — Alt 를 우리가 먼저 가진다(기본 `true` — 인스펙터는 프리뷰 안에서도 같은 손짓이어야 한다).
 * 안의 앱이 Alt 를 쓰면 헤더 토글로 양보한다(끄면 이 다리가 쉬고 키는 페이지 몫).
 */
export const PREVIEW_ALT_CAPTURE_DEFAULT = true;

/** 프리뷰 폭 프리셋. `transform: scale()` 로 줄이지 마라 — 미디어쿼리가 실제 폭을 못 본다. */
export const PREVIEW_DEVICE_PRESETS: readonly PreviewDevicePreset[] = [
  { id: 'auto', labelKey: 'common.preview.deviceAuto', width: null },
  { id: 'mobile', labelKey: 'common.preview.deviceMobile', width: 390 },
  { id: 'tablet', labelKey: 'common.preview.deviceTablet', width: 820 },
  { id: 'desktop', labelKey: 'common.preview.deviceDesktop', width: 1280 },
  // §5.17 (A) — 한 칸이지만 폭이 하나가 아니다. 고르면 아래 `resolveCompareWidths()` 가 준 폭을
  //   **모두** 나란히 그린다(그래서 `width` 는 null — 이 칸 자체의 폭이라는 게 없다).
  { id: 'compare', labelKey: 'common.preview.deviceCompare', width: null },
] as const;

/** §5.17 (A) — `compare` 가 나란히 놓는 폭 한 칸. */
export interface PreviewCompareWidth {
  id: PreviewDevicePreset['id'];
  labelKey: string;
  width: number;
}

/** §5.17 (A) — `compare` 칸이 나란히 놓을 폭 = 위 표에서 폭이 있는 칸 전부(§3.3 — 따로 적지 않는다). */
export function resolveCompareWidths(
  presets: readonly PreviewDevicePreset[] = PREVIEW_DEVICE_PRESETS,
): readonly PreviewCompareWidth[] {
  const out: PreviewCompareWidth[] = [];
  for (const preset of presets) {
    if (preset.width === null) continue;
    out.push({ id: preset.id, labelKey: preset.labelKey, width: preset.width });
  }
  return out;
}

/** §5.17 (B) — 가로·세로 둘 다 이보다 작게 그은 사각형은 오조작(무심코 한 클릭)으로 보고 버린다. */
export const PREVIEW_SNIP_MIN_PX = 8;

// ─── §5.3 #12-3 자물쇠 ───
// 판정(`pathLock.ts`)은 이 표만 읽는다(§3.3). 표는 넓히는 쪽이 안전하다(놓치면 "잠갔는데 열림", 더 물으면 카드 한 장).

/** 프로젝트당 자물쇠 상한. 넘치면 새로 걸지 않는다 — 오래된 자물쇠를 말없이 푸는 일은 하지 않는다. */
export const PATH_LOCK_MAX_PER_PROJECT = 200;

/** 승인 카드·거부 사유에 싣는 자물쇠 접촉 수(나머지는 수로만 말한다). */
export const PATH_LOCK_CARD_HITS_MAX = 3;

/** 화면 이름(버블 라벨) 상한 — 저장되는 글이라 길이를 묶는다. */
export const PATH_LOCK_LABEL_MAX_CHARS = 200;

/**
 * 경로 칸에 **쓰는** 도구. 그 밖의 도구가 경로 칸으로 잠긴 곳을 가리키면 읽기로 센다 —
 * 도구 이름을 몰라도(MCP) 경로 칸은 본다.
 */
export const PATH_LOCK_WRITE_TOOLS: ReadonlySet<string> = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit']);

/** 이름만 훑는 도구 — 잠긴 폴더 **안**을 가리킬 때만 센다(상위 폴더를 훑는 것은 이름뿐이다). */
export const PATH_LOCK_LIST_TOOLS: ReadonlySet<string> = new Set(['Glob', 'LS']);

/** 내용을 검색하는 도구 — 범위가 자물쇠를 **덮어도** 센다(내용을 읽는다). 경로가 없으면 cwd 가 범위다. */
export const PATH_LOCK_SEARCH_TOOLS: ReadonlySet<string> = new Set(['Grep']);

/**
 * URL 이 담겨 오는 입력 칸 — 도구 이름과 무관하게 본다(`WebFetch` · 모르는 MCP 도구의 `url`).
 * 셸 명령(`command` 칸 — 클로드 `Bash`·`PowerShell`, 코덱스도 훅에서 `Bash`)도 이름과 무관하게 본다.
 */
export const PATH_LOCK_URL_INPUT_KEYS: readonly string[] = ['url', 'endpoint'];

/** 경로 없이 부르면 **cwd 트리의 내용**을 읽는 셸 명령(첫 인자는 검색어). */
export const PATH_LOCK_TREE_READ_COMMANDS: ReadonlySet<string> = new Set(['rg', 'ag', 'ack', 'ugrep']);

/** 재귀 플래그가 붙을 때만 트리의 내용을 읽는 셸 명령(첫 인자는 검색어). 경로가 없으면 cwd. */
export const PATH_LOCK_RECURSIVE_READ_COMMANDS: ReadonlySet<string> = new Set([
  'grep', 'egrep', 'fgrep', 'zgrep', 'select-string', 'sls', 'findstr',
]);

/** 위 명령의 재귀 플래그(`-r` · `-nri` · `--recursive` · PowerShell `-Recurse` · findstr `/s`). */
export const PATH_LOCK_RECURSIVE_FLAG_PATTERNS: readonly RegExp[] = [
  /^-[A-Za-z]*[rR][A-Za-z]*$/,
  /^--(dereference-)?recursive$/,
  /^-recurse$/i,
  /^\/s$/i,
];

/** `find` 가 이름을 넘어 **내용·파일 자체**를 다루는 동작 — 있으면 경로(없으면 cwd) 트리를 센다. */
export const PATH_LOCK_FIND_ACTION_FLAGS: ReadonlySet<string> = new Set([
  '-exec', '-execdir', '-ok', '-okdir', '-delete',
]);

/** 인자로 받은 폴더를 **통째로** 지우고·묶고·권한을 바꾸는 명령 — 인자가 자물쇠를 덮으면 센다. */
export const PATH_LOCK_TREE_ALL_ARGS_COMMANDS: ReadonlySet<string> = new Set([
  'rm', 'rmdir', 'rd', 'del', 'erase', 'remove-item', 'ri',
  'chmod', 'chown', 'chgrp', 'icacls', 'attrib',
  'tar', 'zip', '7z', 'cpio', 'robocopy', 'xcopy',
]);

/** 원본(앞 인자)·목적지(마지막) 복사·이동 명령 — 원본이 자물쇠를 덮으면 센다. 목적지가 자물쇠의 상위 폴더면 세지 않는다(자물쇠 안 목적지는 직접 접촉으로 이미 잡힌다). */
export const PATH_LOCK_TREE_SOURCE_DEST_COMMANDS: ReadonlySet<string> = new Set([
  'cp', 'mv', 'rsync', 'scp', 'ditto', 'copy', 'move', 'copy-item', 'move-item', 'cpi', 'mi',
]);

// ─── §4 메신저 원격제어 브리지 ───
// 아웃바운드 전용 — 여는 포트는 없고, 부르는 주소와 그 왕복 상한만 있다.

/** 딥링크 페어링 티켓 수명(ms) — §4 QR 티켓처럼 짧게(사진에 찍혀도 곧 죽는다). */
export const CHAT_PAIR_TICKET_TTL_MS = 3 * 60 * 1000;

/** 페어링 티켓 토큰 바이트 수(hex 인코딩 전) — 3분 안에 맞힐 수 없는 수준. */
export const CHAT_PAIR_TOKEN_BYTES = 24;

/** 페어링 시도 실패 허용 횟수 — 초과 시 `CHAT_PAIR_BAN_MS` 동안 그 발신자를 차단. */
export const CHAT_PAIR_MAX_ATTEMPTS = 10;

/** 페어링 실패 한도를 넘긴 발신자를 격리하는 시간(ms). 소유자 lockout 없이 공격자만 막는다. */
export const CHAT_PAIR_BAN_MS = 10 * 60 * 1000;

/** 동시에 페어링해 둘 수 있는 대화(기기) 수 상한 — 초과 시 가장 오래된 것부터 밀어낸다. */
export const CHAT_PEER_MAX = 5;

/** 미페어링 발신자 안내 간격(ms). 침묵이 원칙이지만(§4 ⑤) `/start`·만료 뒤 페어링 시도엔 안내한다 — 간격이 없으면 아무나 반복해 rate limit 을 소진시킨다. */
export const CHAT_UNPAIRED_NOTICE_MS = 10 * 60 * 1000;

/** 대기 버튼(권한·질문) 레지스트리 키 상한 — 누를 때만 짝을 거둬 만료돼도 남는다. 넘치면 만료된 것 → 오래된 것 순으로 버린다. */
export const CHAT_PENDING_ACTION_MAX = 500;

/** `/log` 원문 버퍼를 들고 있을 에이전트 수 상한. 줄 수(`CHAT_LOG_BUFFER_LINES`)와 짝이다. */
export const CHAT_LOG_AGENT_MAX = 32;

/** 페어링 실패 누적 맵의 키 개수 상한 — 미페어링 발신자가 많아져도 무한히 자라지 않게. */
export const CHAT_PAIR_ATTEMPT_MAX = 200;

/** 텔레그램 Bot API 베이스. 토큰은 경로에 실리므로 로그에 URL 을 그대로 남기지 않는다. */
export const CHAT_TELEGRAM_API_BASE = 'https://api.telegram.org';

/** 텔레그램 `getUpdates` long-poll 대기 시간(초). 이 시간만큼 서버가 붙잡고 있다가 응답한다. */
export const CHAT_TELEGRAM_POLL_S = 30;

/** 텔레그램 한 메시지 최대 길이(공식 4096) — 여유를 두고 자른다. */
export const CHAT_TELEGRAM_MESSAGE_MAX = 3800;

/** 디스코드 REST 베이스(v10). */
export const CHAT_DISCORD_API_BASE = 'https://discord.com/api/v10';

/** 디스코드 Gateway intents — GUILD_MESSAGES·DIRECT_MESSAGES·MESSAGE_CONTENT. 평문 명령을 읽으려면 Developer Portal 에서 "Message Content Intent" 를 켜야 IDENTIFY 가 통과한다. */
export const CHAT_DISCORD_INTENTS = (1 << 9) | (1 << 12) | (1 << 15);

/** 하트비트 ACK(op 11) 없이 넘길 횟수(1 = 한 번 놓치면 끊고 재연결 — 디스코드 문서 요구). 안 보면 반쯤 죽은 소켓이 `online` 인 채 아무것도 안 받는다. */
export const CHAT_DISCORD_HEARTBEAT_MISS_MAX = 1;

/** 좀비 커넥션을 우리가 끊을 때 쓰는 close code(1000 이 아니어야 RESUME 가능 범위로 다뤄진다). */
export const CHAT_DISCORD_ZOMBIE_CLOSE_CODE = 4009;

/** 디스코드 한 메시지 최대 길이(공식 2000) — 여유를 두고 자른다. */
export const CHAT_DISCORD_MESSAGE_MAX = 1900;

/** 슬래시 없는 명령 접두어(`!vibisual <명령>` = `/<명령>`). 디스코드 클라이언트가 `/` 를 가로채고 application command 는 등록하지 않으므로, 이게 없으면 `/projects` 를 칠 수 없다. */
export const CHAT_TEXT_COMMAND_PREFIX = '!vibisual';

/** 디스코드 페어링 명령 접두어. DM 딥링크가 없어 평문 한 줄로 같은 결과를 만든다. */
export const CHAT_DISCORD_PAIR_COMMAND = `${CHAT_TEXT_COMMAND_PREFIX} pair`;

/** 연결 실패 후 재시도 간격(ms) — 최소/최대. 지수 백오프로 이 사이를 오간다. */
export const CHAT_RECONNECT_MIN_MS = 2_000;
export const CHAT_RECONNECT_MAX_MS = 60_000;

/** 버튼(승인/거부 등) 하나가 유효한 시간(ms). 지나면 눌러도 "만료됨" 으로 답한다. */
export const CHAT_ACTION_TTL_MS = 10 * 60 * 1000;

/** `/log` 가 인자 없이 왔을 때 보내는 줄 수. */
export const CHAT_LOG_DEFAULT_LINES = 30;

/** `/log n` 으로 요청할 수 있는 줄 수 상한 — 제3자 서버로 나가는 양의 하드 캡. */
export const CHAT_LOG_MAX_LINES = 200;

/** 원문 버퍼에 붙들어 두는 스트림 줄 수(peer 무관, 세션별). `/log` 가 여기서 잘라 간다. */
export const CHAT_LOG_BUFFER_LINES = 400;

/** 브리지 설정·페어링 목록을 담는 userData 파일 이름(봇 토큰 포함 — 체크포인트 미관여). */
export const CHAT_BRIDGE_FILE = 'chat-bridge.json';

/** 선택 카드 한 장의 버튼 수 상한(인라인 키보드 한계). 넘치면 "+N" 한 줄 — 나머지는 상위 단계에서 좁힌다. */
export const CHAT_PICK_MAX = 20;

/** 선택 버튼 하나에 쓸 글자 수 상한 — 넘으면 잘린다(라벨이 길면 버튼이 줄바꿈으로 뭉개진다). */
export const CHAT_PICK_LABEL_MAX = 40;

/** 선택 버튼 토큰의 hex 길이 — 텔레그램 `callback_data` 64바이트 상한이라 표시명 대신 해시를 싣고, 눌렸을 때 그 시점 목록에서 되찾는다(사라진 항목은 안내로). */
export const CHAT_PICK_TOKEN_HEX = 10;

/** "세션을 고르지 않고 서버에 맡긴다"를 뜻하는 선택 토큰(새 대화 / 정규 세션 재사용). */
export const CHAT_PICK_AUTO_SESSION = '*';

/** 명령 대상 목록(`listChatCommandTargets`) 재생성 최소 간격(ms) — 전량 스냅샷인데 카드 라벨 경로는 초당 여러 번 돈다. 클릭 간격보다 짧아 사실상 늘 최신이다. */
export const CHAT_TARGETS_TTL_MS = 1_000;

/**
 * 기본 전송량. `'cards'` = 카드/요약만 나간다(스트림 원문·diff·bash 출력 ❌).
 * 메신저는 제3자 서버를 통과하는 경로라 기본값을 좁게 잡고, 원문은 `/log` 로 명시 요청할 때만.
 */
export const DEFAULT_CHAT_VERBOSITY = 'cards';

// ─── §5.10 자동 목표 — 되풀이를 스킬로 굳히는 문턱 ───────────────────────

/** 스킬로 굳히는 되풀이 문턱. 2 면 우연이 스킬이 되고 5 면 안 생긴다. `GOAL_ACTION_MIN_REPEAT` 와 같은 값이라 "되풀이"의 뜻이 하나다. */
export const AUTO_GOAL_MIN_RUNS = 3;

/** 절차 한 벌로 인정하는 **최소 단계 수** — 한 줄짜리는 절차가 아니라 명령이다(팔레트의 몫). */
export const AUTO_GOAL_SEQUENCE_MIN = 2;

/** 절차 최대 단계 수. 올리지 마라 — 길수록 같은 순서가 안 되풀이돼 아무것도 안 잡힌다. */
export const AUTO_GOAL_SEQUENCE_MAX = 6;

/** 한 절차로 묶는 시간 창 — 어제 명령과 오늘 명령을 가르는 증거는 시간뿐이다. */
export const AUTO_GOAL_WINDOW_MS = 15 * 60 * 1000;

/** 화면에 세우는 후보 수 상한 — 넘으면 "자주 하는 일"이 아니라 목록이 된다(팔레트와 같은 규율). */
export const AUTO_GOAL_CANDIDATE_MAX = 12;

/** 후보 제목 길이 상한 — 한 줄에 들어가야 목록으로 읽힌다. */
export const AUTO_GOAL_TITLE_MAX = 56;

/** 단계 한 줄의 길이 상한 — 원문을 지우지 않되 화면과 frontmatter 가 감당할 만큼만. */
export const AUTO_GOAL_STEP_MAX = 200;

/** Store execution text losslessly; reject oversized observations instead of truncating. */
export const AUTO_GOAL_COMMAND_MAX = 16_384;
export const AUTO_GOAL_EVIDENCE_FILE_MAX = 16;
export const AUTO_GOAL_EVIDENCE_FILE_BYTES = 2 * 1024 * 1024;
export const AUTO_GOAL_ASSESSMENT_TTL_MS = 30 * 60 * 1000;
export const AUTO_GOAL_ASSESSMENT_MAX = 256;
export const AUTO_GOAL_COMPLETION_MAX = 16;
/** 한 턴 검토 대기 절차 수(§5.10 (R)ⓑ) — 자리가 모자라면 규약이 검토를 지시해도 안 실린다. 관련도 순위(`autoGoalRelevanceScore`)로 골라 무관한 것은 안 늘린다. */
export const AUTO_GOAL_REVIEW_QUEUE_MAX = 6;
/** 한 턴에 실을 검토 통과 절차 수 — 검토 대기와 합쳐 한 턴의 주입 총량이 된다. */
export const AUTO_GOAL_ACTIVE_QUEUE_MAX = 8;
/**
 * 절차를 턴에 싣는 최소 관련도(`autoGoalRelevanceScore`) = 낱말 하나가 통째로 겹친 값. 조사·어미 두 글자 짝("하고"·"으로") 둘이 우연히 겹친 2점은 못 넘는다.
 * 올리지 마라 — 4 면 낱말 하나(3)·활용형만 다른 같은 말(짝 셋 = 3)이 빠진다. 근거 파일 이름(5)은 혼자서 넘는다.
 */
export const AUTO_GOAL_RELEVANCE_MIN = 3;
/** 승인 뒤 이만큼 안 쓰인 절차는 걷을 후보로 규약문에 적는다(§5.10 (R)ⓒ — 지우지 않는다). 30일 = 릴리스·점검 같은 절차가 한 번은 돌아올 길이. */
export const AUTO_GOAL_STALE_REVIEW_MS = 30 * 24 * 60 * 60 * 1000;
export const AUTO_GOAL_REFRESH_MS = 15_000;

/**
 * @deprecated 호환용 옛 상수. 제외 기록은 사용자 결정이므로 개수 제한으로 버리지 않는다.
 * §5.10 (Q): 오래된 제외 기록이 사라지면 동일 절차가 다시 제안되므로 저장·정규화에 사용 금지.
 */
export const AUTO_GOAL_DISMISSED_MAX = 200;

/** 훑는 행동 이력 꼬리 길이(에이전트당) — 전량을 매번 세면 쓸수록 느려진다(§9). */
export const AUTO_GOAL_SCAN_TAIL = 400;

/** 자동으로 굳히는 스킬 수의 총량 상한 — 넘으면 더 짓지 않는다(디스크·주입 둘 다 지킨다). */
export const AUTO_GOAL_SKILL_BUDGET = 40;

/** 기본은 알림(막기는 사용자가 켠다) — 오탐으로 매 턴 막히면 기능을 꺼 버린다. */
export const DEFAULT_SPEC_READING_SETTINGS = {
  strength: 'observe' as const,
  maxRequired: SPEC_REQUIRED_MAX,
  stopRetries: SPEC_STOP_RETRY_DEFAULT,
};

// ─── §5.5 #17-33 ⑦ — Claude Code 플러그인 자동 갱신 ───
// 마켓 클론은 `claude plugin marketplace update` 를 부르기 전까지 그대로다(실측 2026-09-09: 공식 클론이 36일 낡아 있었다) — 그래서 주기를 둔다.

/** 기본은 둘 다 켬 — 끌 자리를 주는 편이 켤 자리를 못 찾아 멈춰 있는 것보다 낫다. */
export const CLAUDE_PLUGIN_REFRESH_DEFAULTS = {
  market: true,
  plugins: true,
  intervalHours: 24,
};

/** 주기 하한 — 이보다 자주 부르면 매번 git 을 타 사용자 회선만 축낸다. */
export const CLAUDE_PLUGIN_REFRESH_MIN_INTERVAL_HOURS = 1;

/** 주기 상한 2주 — 이보다 길면 "자동" 이라 부를 수 없다. */
export const CLAUDE_PLUGIN_REFRESH_MAX_INTERVAL_HOURS = 24 * 14;

/** 기동 후 첫 확인 유예 — 부팅 직후(복원·체크포인트 읽기)에 git 스폰을 얹으면 첫 화면이 늦는다. */
export const CLAUDE_PLUGIN_REFRESH_STARTUP_DELAY_MS = 45_000;

/** "할 때가 됐나" 판정 간격(갱신 자체가 아니다) — 시각 비교뿐이라 값이 0 에 가깝고 며칠 켜 둬도 주기를 놓치지 않는다. */
export const CLAUDE_PLUGIN_REFRESH_TICK_MS = 30 * 60_000;

/** 갱신 뒤 화면에 적어 두는 "이번에 올라간 것" 최대 개수(그 이상은 수로만 적는다). */
export const CLAUDE_PLUGIN_REFRESH_UPDATED_KEEP = 12;

/** 한 번에 올릴 설치본 상한 — 하나에 최대 180초라 한꺼번에 하면 몇 시간이다. 남은 것은 다음 주기에. */
export const CLAUDE_PLUGIN_REFRESH_MAX_PER_RUN = 8;

// ─── §5.3 #10-4 — 오케스트라(지휘 모드) ───
// 켜 둔 커스텀 에이전트가 요청을 받은 그 턴만 지휘자가 되어 `ORCHESTRA_STRATEGIES` 중 맞는 방안만 골라 편성하고 이유를 신고한다(자동 적용 ❌).

/** 한 런에서 새로 만들 수 있는 멤버 수 기본값 — 분석 1번("머릿수는 비싸다")이 상한의 이유다. */
export const ORCHESTRA_DEFAULT_MAX_MEMBERS = 6;

/** `maxMembers` 설정 상한. 프로젝트 전체 상한(`CUSTOM_AGENT_MAX_PER_PROJECT`)이 따로 한 번 더 막는다. */
export const ORCHESTRA_MAX_MEMBERS_LIMIT = 12;

/** 프로젝트당 보관하는 런 수(ring) — 넘치면 가장 오래된 런부터 버린다(§3.2.4 단조 증가 방지). */
export const ORCHESTRA_RUN_MAX_PER_PROJECT = 100;

/** 스냅샷에 싣는 최근 런 수 — 나머지는 체크포인트에만 있다(전선 무게). */
export const ORCHESTRA_RUN_SNAPSHOT_MAX = 20;

/** 런 기록용 요청 원문 길이 상한(글자) — 명령 본문은 자르지 않는다. */
export const ORCHESTRA_RUN_REQUEST_MAX = 4000;

/** 계획 신고의 방안별 이유 길이 상한(글자) — 넘으면 400. */
export const ORCHESTRA_PLAN_REASON_MAX = 300;

/** 계획 신고의 note 길이 상한(글자) — 넘으면 400. */
export const ORCHESTRA_PLAN_NOTE_MAX = 1000;

/** 지휘 턴 도구 — #10-2 빌더(`AUTO_AGENT_BUILDER_CONFIG.tools`)와 같은 벌(loopback REST 는 Bash(curl), 나머지는 읽기). `askQuestions` 면 `AUTO_AGENT_BUILDER_INTERVIEW_TOOL` 을 더한다. */
export const ORCHESTRA_CONDUCTOR_TOOLS: readonly string[] = ['Bash', 'Read', 'Grep', 'Glob', 'Agent'];

/** 지휘 턴에서 막는 도구 — 지휘자는 코드를 고치지 않는다(고치는 것은 멤버다). */
export const ORCHESTRA_CONDUCTOR_DISALLOWED_TOOLS: readonly string[] = ['Write', 'Edit', 'NotebookEdit'];

// ─── §5.3 #10-6 — 멀티에이전트 점검 ───

/** 인계 사슬 한 줄의 지시·결과 앞머리(글자). 런과 함께 영속되므로 짧게. */
export const ORCHESTRA_HOP_TEXT_MAX = 240;

/** 런당 인계 사슬 줄 상한 — 넘치면 오래된 줄부터 버린다. */
export const ORCHESTRA_RUN_HOPS_MAX = 24;

/** 마지막 런 참가가 이만큼(일) 지난 멤버를 "오래 안 쓴 멤버"로 보인다(제안만). */
export const ORCHESTRA_IDLE_MEMBER_DAYS = 14;

/** 계획 신고 `splitBasis`(나눈 근거) 길이 상한(글자) — 넘으면 400. */
export const ORCHESTRA_PLAN_SPLIT_BASIS_MAX = 300;

/** 정리 제안 목록 상한(각각) — 화면이 그래프 크기를 따라 자라지 않게. */
export const ORCHESTRA_SUGGESTIONS_MAX = 8;

/** §5.1 #3-4 (A) — 그래프당 보관하는 최근 세션 간 메시지 수(저장 ❌). */
export const SESSION_MESSAGE_LINKS_MAX = 20;

/** 이 시간 안의 메시지만 캔버스에 선으로 그린다(서버가 `live` 를 찍는다). */
export const SESSION_MESSAGE_LINK_LIVE_MS = 60_000;

/** 메시지 첫 줄 앞머리 길이(글자). */
export const SESSION_MESSAGE_PREVIEW_MAX = 120;

/** §5.1 #3-4 (B) — 가장 최근 쓰기로부터 이 시간 안에 다른 에이전트가 같은 파일을 썼으면 겹침이다. */
export const FILE_WRITE_OVERLAP_WINDOW_MS = 10 * 60_000;

/** 파일당 기억하는 최근 쓴 이(에이전트) 수. */
export const FILE_WRITE_OVERLAP_PER_FILE = 8;

/** §5.5 #17-51 ⑤ — 중첩 서브에이전트 토큰 몫을 다시 받아 오는 간격(그 줄이 보이는 동안만). */
export const SUBAGENT_TOKEN_SHARE_POLL_MS = 10_000;

// ─── §5.3 #10-5 — 설정 덜어내기(Config Trim) ──────────────────────────────────
// 왜 있는가: 켜 둔 자리의 턴만, `AgentConfig` 에서 이 모델/CLI 가 받지 않거나 기본값과 같거나
// 본체가 없는 칸을 **사본에서만** 떼고 돈다. 저장된 설정은 그대로다. 기본은 꺼짐이다.

/** 프로젝트당 보관하는 덜어내기 기록 수(ring) — 넘치면 가장 오래된 것부터 버린다. */
export const CONFIG_TRIM_RUN_MAX_PER_PROJECT = 100;

/** 스냅샷에 싣는 최근 기록 수 — 나머지는 체크포인트에만 있다(전선 무게). */
export const CONFIG_TRIM_RUN_SNAPSHOT_MAX = 20;

/** Bounds for user-started, app-owned verification tool sessions. */
export const VERIFICATION_AUTOMATION = {
  maxEvents: 80,
  maxEvidence: 80,
  maxDurationMs: 10 * 60 * 1000,
  actionTimeoutMs: 30_000,
  maxWaitMs: 5_000,
  maxText: 2_000,
  maxSelector: 500,
  maxUrl: 2_000,
  maxElements: 80,
  maxImageBytes: 16 * 1024 * 1024,
  maxScroll: 4_000,
  imageWidth: 1280,
  imageHeight: 720,
  screenshotMaxDifference: 0.12,
  evidenceDirectory: 'verify-runs',
} as const;

// ─── §4 앱 테마 ───
// 본체는 Tailwind 팔레트 변수(`--color-<계열>-<칸>`) 교체, 클래스로 못 칠하는 자리만 의미 토큰. 해석 `appThemeResolve.ts`, 목록 `appThemeCatalog.ts`.

/** 최초 설치의 기본 테마. 고른 테마를 못 찾을 때도 여기로 떨어진다. */
export const DEFAULT_APP_THEME_ID = 'graphite';

/** 테마 상속과 고정 다크 화면의 기준. 최초 선택값이 바뀌어도 기존 테마의 색은 유지한다. */
export const BASE_APP_THEME_ID = 'vibisual-dark';

/** `kind: "light"` 인데 `extends` 가 없는 사용자 테마의 출발점. */
export const DEFAULT_LIGHT_APP_THEME_ID = 'light';

/** 테마 파일 형식 판수. 이보다 큰 판수의 파일은 읽지 않는다(모르는 형식을 넘겨짚지 않는다). */
export const APP_THEME_SCHEMA_VERSION = 1;

/** 사용자 테마 id 접두 — 기본 테마 id 를 가리지 못하게 이름 공간을 가른다. */
export const CUSTOM_APP_THEME_PREFIX = 'custom:';

/** 팔레트 계열 — 이 앱이 싣는 Tailwind 기본 색 이름(`TAILWIND_DEFAULT_PALETTE` 와 같은 순서). */
export const APP_THEME_FAMILIES: readonly AppThemeFamily[] = [
  'slate', 'gray', 'zinc', 'neutral', 'stone',
  'red', 'orange', 'amber', 'yellow', 'lime', 'green', 'emerald', 'teal', 'cyan',
  'sky', 'blue', 'indigo', 'violet', 'purple', 'fuchsia', 'pink', 'rose',
];

/** 팔레트 칸 — 밝은 쪽부터. 뒤집기(50↔950)는 이 배열의 양끝을 맞바꾼다. */
export const APP_THEME_SHADES: readonly AppThemeShade[] = ['50', '100', '200', '300', '400', '500', '600', '700', '800', '900', '950'];

/** 사용자 테마 폴더를 읽을 때의 상한 — 부팅·창 생성 경로에서 동기로 읽으므로 작게 묶는다. */
export const APP_THEME_LIMITS = {
  maxFiles: 64,
  maxFileBytes: 256 * 1024,
  maxIdLength: 48,
  maxNameLength: 60,
  maxDescriptionLength: 240,
  maxAuthorLength: 60,
  /** `extends` 사슬 깊이 — 넘으면 거기서 끊는다(순환은 따로 잡는다). */
  maxExtendsDepth: 8,
  /** 문제 목록에 원문을 실을 때 자르는 길이. */
  maxIssueDetailLength: 80,
} as const;

/** 마지막 칠한 테마의 표시 캐시(localStorage). 권위는 `UserDefaults.appearance.themeId` — 첫 칠 깜빡임을 막고 스냅샷을 안 받는 창이 따라오게 한다. */
export const APP_THEME_BOOT_CACHE_KEY = 'vibisual.appTheme.v1';

/** 어두운 판 고정 속성 — 고정 어두운 바탕 전제의 화면(내부 앱·미디어 무대)에 붙인다(라이트에서 글자만 뒤집혀 사라지지 않게). */
export const APP_THEME_LOCK_ATTR = 'data-vb-theme-lock';

/**
 * 의미 토큰 — Tailwind 클래스로 못 칠하는 자리. `default` 는 상속 기준(Vibisual Dark)의 값, `{gray.950}` 은 팔레트 참조.
 * `cssVar` 가 있는 것만 CSS 변수로 나간다(`bg-vb-*`), 없는 것은 JS(xterm)만 읽는다. 터미널 16색은 Catppuccin Mocha(MIT).
 */
export const APP_THEME_TOKEN_SPECS: Readonly<Record<AppThemeToken, { readonly default: string; readonly cssVar?: string }>> = {
  'window.background': { default: '{gray.950}', cssVar: '--color-vb-window' },
  'titleBar.background': { default: '#334155', cssVar: '--color-vb-titlebar' },
  'titleBar.foreground': { default: '#cbd5e1', cssVar: '--color-vb-titlebar-fg' },
  'canvas.background': { default: '{gray.950}', cssVar: '--color-vb-canvas' },
  'canvas.dots': { default: '#1e293b', cssVar: '--color-vb-canvas-dots' },
  'surface.raised': { default: '#1f2937', cssVar: '--color-vb-raised' },
  'surface.card': { default: '#1a1d26', cssVar: '--color-vb-card' },
  'surface.inset': { default: '#242833', cssVar: '--color-vb-inset' },
  'surface.sunken': { default: '#0f1117', cssVar: '--color-vb-sunken' },
  'ide.titleBar': { default: '#1a2236', cssVar: '--color-vb-ide-titlebar' },
  'ide.tabBar': { default: '#15192a', cssVar: '--color-vb-ide-tabbar' },
  'code.background': { default: '#1a1c20', cssVar: '--color-vb-code' },
  'code.foreground': { default: '#e6e8ec', cssVar: '--color-vb-code-fg' },
  'code.border': { default: 'rgb(255 255 255 / 0.06)', cssVar: '--color-vb-code-border' },
  'code.inlineBackground': { default: 'rgb(140 149 165 / 0.24)', cssVar: '--color-vb-code-inline' },
  'code.inlineForeground': { default: '#eceef1', cssVar: '--color-vb-code-inline-fg' },
  'find.match': { default: '#2563eb', cssVar: '--color-vb-find' },
  'find.matchForeground': { default: '#f8fafc', cssVar: '--color-vb-find-fg' },
  'find.matchAll': { default: 'rgb(37 99 235 / 0.28)', cssVar: '--color-vb-find-all' },
  'terminal.background': { default: '#11111b', cssVar: '--color-vb-terminal' },
  'terminal.panel': { default: '#181825', cssVar: '--color-vb-terminal-panel' },
  'terminal.foreground': { default: '#cdd6f4' },
  'terminal.cursor': { default: '#94e2d5' },
  'terminal.cursorAccent': { default: '#11111b' },
  'terminal.selection': { default: 'rgb(203 166 247 / 0.3)' },
  'terminal.black': { default: '#45475a' },
  'terminal.red': { default: '#f38ba8' },
  'terminal.green': { default: '#a6e3a1' },
  'terminal.yellow': { default: '#f9e2af' },
  'terminal.blue': { default: '#89b4fa' },
  'terminal.magenta': { default: '#f5c2e7' },
  'terminal.cyan': { default: '#94e2d5' },
  'terminal.white': { default: '#bac2de' },
  'terminal.brightBlack': { default: '#585b70' },
  'terminal.brightRed': { default: '#f38ba8' },
  'terminal.brightGreen': { default: '#a6e3a1' },
  'terminal.brightYellow': { default: '#f9e2af' },
  'terminal.brightBlue': { default: '#89b4fa' },
  'terminal.brightMagenta': { default: '#f5c2e7' },
  'terminal.brightCyan': { default: '#94e2d5' },
  'terminal.brightWhite': { default: '#a6adc8' },
};

/**
 * §5.1 #3-5 — 최근 사용 링. 일하는 에이전트가 최근에 쓴 버블 N개만 작업 파동을 두르고, 가까운 순위일수록 멀리·밝게 번진다.
 * 번짐은 버블 지름과 무관한 px 이다 — 지름에 비례하면 큰 폴더의 오래된 쓰임이 작은 파일의 방금 쓰임보다 커 보인다.
 * `alphaMax` 0.4 는 §5.1 #3-2 의 시작 불투명도 그대로다(올리지 마라). 시간 값은 CSS 변수로 건너가 `index.css` 가 이 표를 따른다.
 */
export const RECENT_USE_RING = {
  /** 에이전트가 정하지 않았을 때의 개수. */
  defaultCount: 5,
  /** 설정 칸 범위. 0 = 이 에이전트는 링을 두르지 않는다. */
  countMin: 0,
  countMax: 12,
  /** 가장 최근 / 가장 오래된 순위가 원 밖으로 번지는 거리(캔버스 px). */
  reachMaxPx: 36,
  reachMinPx: 8,
  /** 순위 → 번짐 곡선 지수. 1 보다 크면 앞 순위끼리의 차이가 더 벌어진다. */
  reachCurve: 1.35,
  /** 파동 시작 불투명도(가장 최근 / 가장 오래된). */
  alphaMax: 0.4,
  alphaMin: 0.14,
  /** 파동 한 번(ms). 종전 `animate-pulse-ring` 과 같다. */
  pulseMs: 1500,
  /** 순위가 바뀔 때 번짐·밝기가 새 값으로 옮겨 가는 시간(ms). 도중에 또 바뀌면 그 자리에서 이어 간다. */
  resizeMs: 720,
  /** 목록에서 빠질 때 사라지는 시간(ms). 이 안에 다시 쓰이면 꺼지지 않고 그 자리에서 다시 커진다. */
  fadeOutMs: 900,
  /** 같은 에이전트의 접촉이 이 간격(ms) 안에 이어지면 한 번의 쓰임이다 — 파일과 그 조상 폴더가 같은 순위를 받는다. */
  sameUseMs: 40,
  /** 에이전트마다 기억하는 접촉 경로 수 상한(오래된 것부터 버린다). 개수 상한보다 넉넉해야 순위가 비지 않는다. */
  ledgerMax: 256,
} as const;
