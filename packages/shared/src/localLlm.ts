/** 로컬 LLM — 모델 표 · 도구 · 끝까지 돕기(§5.19). */
import type { AgentProvider, LocalAssistOptions, LocalAssistPreset, LocalToolOutputCap, LocalEngineBackend, LocalModelCatalogSort } from './types.js';
import { normalizeCodexToolPolicy } from './codexToolPolicy.js';
import { normalizeLocalAssist } from './localAssist.js';

// ─── §5.19 All Model — 로컬 LLM ───

/** §5.19 (B) — All Model 설치 식별자(`UserDefaults.installedApps` — 새 영속 필드 ❌). 이건 의사일 뿐, 켜짐 판정은 디스크의 실물이 한다. */
export const ALL_MODEL_INSTALL_ID = 'allmodel';

/** §5.19 (D) — llama.cpp 최신 릴리스 조회. **빌드 번호를 코드에 박지 않는다.** */
export const LLAMA_RELEASE_LATEST_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases/latest';

/**
 * §5.19 (D) — 릴리스 목록 조회. `/releases/latest` 를 쓰지 마라 — llama.cpp 바이너리는 prerelease `b#####` 태그에만 붙는다
 * (2026-08-26 실측: latest 는 자산 1개 → 전 플랫폼 설치 실패). 자산을 가진 가장 최근 릴리스를 고른다.
 */
export const LLAMA_RELEASES_LIST_API = 'https://api.github.com/repos/ggml-org/llama.cpp/releases?per_page=20';

/**
 * §5.19 (B) — 받은 엔진 압축파일이 발행처의 것인가. 릴리스 자산엔 `.sha256` 이 없고(2026-09-08 실측) 자산 JSON 의 `digest` 를 대조한다(추가 요청 없음).
 * 모양이 다르거나 비면 `null` — "검증 못 함"과 "불일치"를 가른다.
 */
export function parseAssetSha256(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const m = /^sha256:([0-9a-f]{64})$/i.exec(value.trim());
  return m?.[1] ? m[1].toLowerCase() : null;
}

/** §5.19 (D) — 기본 설치 백엔드. Vulkan 한 벌이 NVIDIA·AMD·Intel 을 덮고 CPU 는 폴백. CUDA 는 크고 `cudart` 가 더 필요해 선택이다. */
export const LOCAL_ENGINE_DEFAULT_BACKENDS: readonly LocalEngineBackend[] = ['vulkan', 'cpu'];

/** §5.19 (F) — 동시에 메모리에 올려 두는 모델 수 상한. 넘는 요청은 거절이 아니라 줄을 선다. */
export const LOCAL_MODEL_MAX_LOADED = 1;

/** §5.19 (F) — 이만큼 안 쓰이면 모델을 내린다(ms). */
export const LOCAL_MODEL_IDLE_UNLOAD_MS = 5 * 60 * 1000;

/** §5.19 (D) — 로컬 엔진 HTTP 포트 탐색 시작점. 잡혀 있으면 1씩 올려 가며 빈 자리를 찾는다. */
export const LOCAL_ENGINE_PORT_BASE = 51500;

/** §5.19 (D) — 엔진이 응답할 때까지 기다리는 상한(ms). 큰 모델은 로드가 길다. */
export const LOCAL_ENGINE_BOOT_TIMEOUT_MS = 180_000;

/** §5.19 (E) — Hugging Face 모델 검색·조회 API(카탈로그는 코드가 아니라 조회로 만든다). */
export const HF_MODEL_API = 'https://huggingface.co/api/models';

/** §5.19 (E) — 검색 결과 상한. */
export const LOCAL_MODEL_SEARCH_LIMIT = 20;

/**
 * §5.19 (E) — 대화용이 아니라고 스스로 밝힌 작업 태그(음성인식·임베딩·이미지 생성 등) — 목록에서 뺀다. 모르면 막지 않는다.
 * 화이트리스트(`text-generation`)로 바꾸지 마라 — 2026-08-21 실측: 인기 GGUF 40건 중 6건만 그 태그였고, 대화 모델이 태그 없음·멀티모달 태그로 사라졌다.
 */
export const LOCAL_MODEL_NON_CHAT_PIPELINE_TAGS: readonly string[] = [
  'automatic-speech-recognition', 'audio-classification', 'audio-to-audio',
  'text-to-speech', 'text-to-audio', 'voice-activity-detection',
  'feature-extraction', 'sentence-similarity', 'text-ranking', 'fill-mask',
  'token-classification', 'text-classification', 'zero-shot-classification',
  'text-to-image', 'image-to-image', 'image-to-video', 'text-to-video',
  'image-classification', 'object-detection', 'image-segmentation', 'depth-estimation',
  'video-classification', 'unconditional-image-generation',
];

/** §5.19 (E) — 받기 목록에 올릴 저장소인가. 태그가 없으면 올린다. 판정은 여기 한 곳(서버와 화면이 같은 답). */
export function isChatCapablePipelineTag(pipelineTag: string | null | undefined): boolean {
  if (!pipelineTag) return true;
  return !LOCAL_MODEL_NON_CHAT_PIPELINE_TAGS.includes(pipelineTag);
}

/** §5.19 (E) — 한 저장소에서 보여 줄 GGUF 파일(양자화) 상한. */
export const LOCAL_MODEL_FILE_LIMIT = 40;

/** §5.19 (E) — 펼쳤을 때 먼저 서는 양자화 수(흔한 것 + 한 단계 위·아래). 나머지는 접힐 뿐 누르면 다 보인다. */
export const LOCAL_MODEL_TOP_QUANT_COUNT = 3;

/**
 * §5.19 (E) — 양자화 통용 순위(작을수록 앞). 카탈로그엔 파일별 내려받기 수가 없어(2026-08-24 확인) llama.cpp 통용 순서를 쓴다(`Q4_K_M` 기본).
 * 표에 없는 이름은 뒤로 갈 뿐 빠지지 않는다. 5씩 띄운 것은 새 양자화를 끼우기 위함이다.
 */
export const QUANT_POPULARITY: Readonly<Record<string, number>> = {
  // 가장 흔한 한 벌 — 대부분이 이 셋 안에서 고른다.
  Q4_K_M: 10, Q5_K_M: 20, Q8_0: 30,
  // 같은 계열의 이웃(_S 는 조금 작고 _L·_XL 은 조금 크다).
  Q6_K: 40, Q4_K_S: 50, Q4_K_XL: 55, Q5_K_S: 60, Q5_K_XL: 65, Q6_K_L: 70, Q6_K_XL: 75,
  // 자리가 모자랄 때 내려가는 층.
  Q3_K_M: 80, Q3_K_L: 85, Q3_K_XL: 88, IQ4_XS: 90, IQ4_NL: 95, Q3_K_S: 100,
  Q2_K: 110, Q2_K_L: 115, Q2_K_XL: 118,
  // i-quant — 같은 크기에서 더 낫지만 느리고, 그만큼 덜 쓰인다.
  IQ3_M: 120, IQ3_S: 125, IQ3_XS: 130, IQ3_XXS: 135,
  IQ2_M: 140, IQ2_S: 145, IQ2_XS: 150, IQ2_XXS: 155, IQ1_M: 160, IQ1_S: 165,
  // 옛 방식(K-quant 이전). 아직 올라오지만 새로 고를 이유는 거의 없다.
  Q4_0: 200, Q4_1: 205, Q5_0: 210, Q5_1: 215,
  // 양자화하지 않은 원본 — 크기가 대개 이 PC 로는 무리다.
  F16: 300, BF16: 305, F32: 310,
};

/** §5.19 (E) — 표에 없는 양자화의 자리. 옛 방식·원본보다는 앞이다(모르는 것을 맨 뒤로 밀지 않는다). */
export const QUANT_RANK_UNKNOWN = 190;

/** §5.19 (E) — 목록 순위(판정은 여기 한 곳). 대소문자 무시, unsloth `UD-` 접두는 `parseQuant` 가 이미 뗀다. */
export function quantRank(quant: string | null | undefined): number {
  if (!quant) return QUANT_RANK_UNKNOWN;
  return QUANT_POPULARITY[quant.toUpperCase()] ?? QUANT_RANK_UNKNOWN;
}

/** §5.19 (E) — 정렬 축은 카탈로그에 그대로 넘긴다 — 받아 온 스무 건을 다시 정렬하면 실제 순위와 갈린다. */
export const LOCAL_MODEL_CATALOG_SORTS: readonly LocalModelCatalogSort[] = ['downloads', 'likes', 'trending', 'recent'];

/** §5.19 (E) — 우리 정렬 축 → 카탈로그(허깅페이스) 필드 이름. */
export const HF_SORT_FIELD: Readonly<Record<LocalModelCatalogSort, string>> = {
  downloads: 'downloads',
  likes: 'likes',
  trending: 'trendingScore',
  recent: 'lastModified',
};

/**
 * §5.19 (E) — 목록에 함께 실어 달라고 카탈로그에 명시하는 필드들.
 * 기본 응답에는 **트렌딩 점수가 없다**(2026-08-24 실측) — 달라고 해야 온다.
 */
export const HF_EXPAND_FIELDS: readonly string[] = ['downloads', 'likes', 'trendingScore', 'pipeline_tag', 'lastModified'];

/** §5.19 — 엔진·모델이 놓이는 폴더 이름(홈의 `.vibisual` 아래). */
export const LOCAL_ENGINE_DIR_NAME = 'engine';
export const LOCAL_MODEL_DIR_NAME = 'models';

/** §5.19 (E) — 가중치 외 자리(문맥 캐시·작업 버퍼)로 파일 크기에 얹는 비율. 후하게 잡는다("된다고 했는데 안 되는" 쪽보다 낫다). */
export const LOCAL_MODEL_OVERHEAD_RATIO = 1.2;
/** 위 비율에 더해 붙는 고정 여유(문맥 16K 기준 대략치). */
export const LOCAL_MODEL_OVERHEAD_BYTES = 1_500_000_000;
/** 시스템 메모리는 다 쓸 수 없다 — OS·앱이 쓸 몫을 남긴다. */
export const LOCAL_MODEL_RAM_USABLE_RATIO = 0.7;
/** §5.19 (E) — 장치 총량이 시스템 메모리의 이 비율 이상이면 내장 GPU 일 수 있어 VRAM 을 더하지 않는다(엔진 장치 목록은 통합 여부를 주지 않는다). */
export const LOCAL_MODEL_SHARED_VRAM_RATIO = 0.45;
/** §5.19 (D) — 메모리 부족 재시도에서 자동 배치(`--fit-target`)가 남길 VRAM 여유(MiB, 엔진 기본 1024). 문맥을 깎기 전에 층부터 줄인다. */
export const LOCAL_FIT_RETRY_MARGINS_MIB: readonly number[] = [2048, 4096];

/** §5.19 (E) — 판정 규칙은 여기 한 곳(서버와 화면이 같은 답). 잴 수 없으면 `unknown` — 넘겨짚어 "돌아갑니다"라 하지 않는다. */
export function classifyModelFit(
  sizeBytes: number,
  hardware?: { vramFreeBytes: number; totalRamBytes: number; measuredAt: number; dedicatedVram?: boolean } | null,
): 'gpu' | 'split' | 'ram' | 'too-big' | 'unknown' {
  if (!hardware || hardware.measuredAt === 0 || sizeBytes <= 0) return 'unknown';
  const need = sizeBytes * LOCAL_MODEL_OVERHEAD_RATIO + LOCAL_MODEL_OVERHEAD_BYTES;
  if (hardware.vramFreeBytes > 0 && need <= hardware.vramFreeBytes) return 'gpu';
  const usableRam = hardware.totalRamBytes * LOCAL_MODEL_RAM_USABLE_RATIO;
  // 층 분할은 엔진이 하지만 `--fit` 은 시스템 메모리를 무제한으로 가정한다 — RAM 상한은 여기서 말해야 한다.
  if (hardware.dedicatedVram === true && hardware.vramFreeBytes > 0 && usableRam > 0 && need <= hardware.vramFreeBytes + usableRam) return 'split';
  if (hardware.totalRamBytes > 0 && need <= usableRam) return 'ram';
  return 'too-big';
}

/**
 * §5.19 (D) — 로컬 대화의 기본 컨텍스트 길이(토큰).
 * 엔진 기본값(4K 급)을 그대로 쓰면 도구를 물리거나 대화가 조금만 길어져도 즉시 막힌다.
 */
export const LOCAL_DEFAULT_CONTEXT_SIZE = 16384;

/** §5.19 (D) — 대화 창 아래·위 끝(토큰). 아래는 도구 정의가 들어갈 만큼, 위는 학습 길이까지(모델 학습 문맥이 작으면 그 값으로 낮춰 뜬다). */
export const LOCAL_CONTEXT_MIN = 2048;
export const LOCAL_CONTEXT_MAX = 262_144;

/**
 * §5.19 (D) — 답 길이 상한의 문맥 비율(문맥을 늘리면 답도 늘게). 고정값으로 되돌리지 마라 —
 * 2026-08-21 실측: 4,096 고정이면 긴 생각이 상한을 다 써 빈 답(`finish_reason=length`). 상한 자체는 둔다(로컬은 느리다).
 */
export const LOCAL_ANSWER_BUDGET_RATIO = 0.75;

/** 그래도 이만큼은 준다 — 문맥을 아주 작게 잡아도 답이 통째로 잘리면 안 된다. */
export const LOCAL_ANSWER_BUDGET_MIN = 1024;

/**
 * §5.19 (D) — 창 끝에 남겨 두는 여유(토큰). 프롬프트 토큰 수를 알고 예산을 역산할 때,
 * 딱 맞게 채우면 채팅 서식이 붙이는 몇 토큰에 밀려 생성이 곧장 끝난다.
 */
export const LOCAL_ANSWER_BUDGET_RESERVE = 256;

/**
 * §5.19 (D) — 한 턴 생성 토큰 상한(판정은 여기 한 곳). `promptTokens`(직전 `usage`)가 있으면 남은 자리 안에서 잡는다 —
 * 고정 비율이면 엔진은 거절하지 않고(400 은 프롬프트만 본다) 생성 도중 창 끝에서 답을 자른다.
 */
export function localAnswerBudget(contextSize: number, promptTokens?: number): number {
  const ctx = contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;
  const byRatio = Math.floor(ctx * LOCAL_ANSWER_BUDGET_RATIO);
  const byRoom =
    promptTokens !== undefined && promptTokens > 0
      ? ctx - promptTokens - LOCAL_ANSWER_BUDGET_RESERVE
      : byRatio;
  return Math.max(LOCAL_ANSWER_BUDGET_MIN, Math.min(byRatio, byRoom));
}

/**
 * §5.19 (D) — 그중 생각 몫. 엔진 `--reasoning-budget` 로 끊는다 — 예산을 키워도 생각은 스스로 멈추지 않는다
 * (2026-08-21 실측: 답 예산 12,288 에도 빈 답, 사고 3,072 상한이면 `finish_reason=stop`). 생각 없는 모델엔 영향 없음.
 */
export const LOCAL_THINKING_BUDGET_RATIO = 0.25;

/** §5.19 (D) — 이 문맥에서 생각에 허용할 토큰. **판정은 여기 한 곳에서만.** */
export function localThinkingBudget(contextSize: number): number {
  const ctx = contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;
  return Math.max(LOCAL_ANSWER_BUDGET_MIN, Math.floor(ctx * LOCAL_THINKING_BUDGET_RATIO));
}

// ─── §5.19 (H) 도구 — 로컬 모델이 파일을 읽고 고친다 ───

/** §5.19 (H) — 한 턴의 도구 왕복 상한. 없으면 같은 도구를 무한히 부른다([중지]가 있어도 기본값에 끝을 둔다). */
export const LOCAL_TOOL_MAX_ROUNDS = 24;

/** 한 파일에서 읽어 모델에게 줄 최대 바이트. 넘으면 앞부분만 주고 잘렸다고 말한다. */
export const LOCAL_TOOL_READ_MAX_BYTES = 256 * 1024;

/** 도구 결과 한 건이 모델에게 갈 때의 글자 상한. 문맥을 한 번에 삼키지 않게. */
export const LOCAL_TOOL_RESULT_MAX_CHARS = 24_000;

/** §5.19 (D)(H) — 문맥 예산용 글자/토큰 환산비(토크나이저 아님). 한글 ≈ 1, 영문·코드 3~4 사이에서 적게 잡는다 — 크게 잡으면 예산을 넘겨 400 을 맞는다. */
export const LOCAL_CHARS_PER_TOKEN = 3;

/**
 * §5.19 (H) — 도구 결과 한 건의 문맥 몫(창의 4분의 1). 고정 글자 수로 두지 마라 —
 * 2026-08-21 실측: 24,000자 고정이면 기본 문맥(16,384 토큰)에서 웹 결과 하나가 창을 먹어 다음 요청이 400 으로 거절됐다.
 */
export const LOCAL_TOOL_RESULT_CONTEXT_RATIO = 0.25;

/**
 * §5.19 (H) — 이 문맥에서 도구 결과 한 건에 허용할 글자. **판정은 여기 한 곳에서만.**
 * §5.19 (J) — `charsPerToken` 은 그 대화에서 잰 비(없으면 3), `ratio` 는 출력 상한 옵션(없으면 창의 4분의 1).
 */
export function localToolResultBudget(
  contextSize: number,
  charsPerToken: number = LOCAL_CHARS_PER_TOKEN,
  ratio: number = LOCAL_TOOL_RESULT_CONTEXT_RATIO,
): number {
  const ctx = contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;
  const byContext = Math.floor(ctx * ratio * charsPerToken);
  return Math.max(2_000, Math.min(LOCAL_TOOL_RESULT_MAX_CHARS, byContext));
}

/** §5.19 (D) — 지난 이력의 문맥 몫. 이력은 스스로 줄지 않아 상한이 없으면 언젠가 그 버블은 무엇을 쳐도 400 이 된다. */
export const LOCAL_HISTORY_CONTEXT_RATIO = 0.5;

/** §5.19 (D) — 이 문맥에서 지난 이력에 허용할 글자. **판정은 여기 한 곳에서만.** */
export function localHistoryBudget(contextSize: number, charsPerToken: number = LOCAL_CHARS_PER_TOKEN): number {
  const ctx = contextSize > 0 ? contextSize : LOCAL_DEFAULT_CONTEXT_SIZE;
  return Math.max(4_000, Math.floor(ctx * LOCAL_HISTORY_CONTEXT_RATIO * charsPerToken));
}
/**
 * §5.19 (H) — 같은 도구·같은 인자를 실제로 돌릴 횟수(작은 모델은 같은 호출을 되풀이한다).
 * 1 이면 편집 뒤 같은 테스트 재실행까지 막힌다 — 넘으면 실행 대신 "방금 같은 호출"을 결과로 준다.
 */
export const LOCAL_TOOL_REPEAT_LIMIT = 3;

/** §5.19 (D) — 대화 접기 요약의 토큰(400 낱말 안팎). 넉넉하면 두 번째 대화가, 인색하면 결정·파일 경로가 잘린다. */
export const LOCAL_COMPACT_MAX_TOKENS = 800;

/** §5.19 (D) — KV 조각 재사용 최소 단위(llama.cpp 통용값). 이력 앞을 잘라 프리픽스가 바뀌어도 프롬프트 전체 재평가(로컬 수십 초)를 피한다. */
export const LOCAL_ENGINE_CACHE_REUSE = 256;

// ─── §5.19 (J) 끝까지 돕기 ───

/** 새로 계산할 프롬프트 토큰이 이만큼이면 "읽는 중" 한 줄을 낸다 — 짧은 것까지 알리면 화면이 그 줄로 찬다. */
export const LOCAL_PREFILL_NOTICE_TOKENS = 2048;
/** 저사양 안전 모드의 RAM 프롬프트 캐시 상한(MiB) — 엔진 기본 8GiB 는 16GB PC 의 절반이다. */
export const LOCAL_SAFE_CACHE_RAM_MAX_MIB = 1024;
/** 원문 보관 파일을 세션마다 몇 개까지 남기나. */
export const LOCAL_OUTPUT_KEEP_MAX = 20;
/** KV 저장 파일을 몇 개까지 남기나 — 한 개가 수백 MB~수 GB 다. */
export const LOCAL_KV_KEEP_MAX = 4;
/** KV 저장·복원 요청의 시간 상한. */
export const LOCAL_KV_SLOT_TIMEOUT_MS = 60_000;
/** 릴레이 회차 상한 기본값과 위 끝. */
export const LOCAL_RELAY_DEFAULT_MAX_ROUNDS = 30;
export const LOCAL_RELAY_MAX_ROUNDS_LIMIT = 200;
/** 릴레이 검증 명령의 글자 상한. */
export const LOCAL_RELAY_VERIFY_COMMAND_MAX = 400;
/** 계획 요약에 싣는 줄 수·한 줄 글자 수. */
export const LOCAL_PLAN_ITEMS_MAX = 40;
export const LOCAL_PLAN_ITEM_TEXT_MAX = 160;
/** 정리할 때 그대로 두는 최근 도구 왕복 수. */
export const LOCAL_TIDY_KEEP_RECENT_GROUPS = 2;
/** 이보다 짧은 도구 결과는 가리지 않는다(자리표시가 더 길다). */
export const LOCAL_TIDY_MASK_MIN_CHARS = 400;
/** 정리 임계 선택지(%). */
export const LOCAL_TIDY_AT_CHOICES = [70, 80, 90] as const;
/** 유휴 해제 선택지(분). */
export const LOCAL_KEEP_LOADED_CHOICES = [5, 15, 30, 60] as const;
/** 도구 결과 한 건의 문맥 몫(창 대비). normal 은 종전 몫(`LOCAL_TOOL_RESULT_CONTEXT_RATIO`)과 같다. */
export const LOCAL_TOOL_OUTPUT_CAP_RATIO: Readonly<Record<LocalToolOutputCap, number>> = { short: 0.1, normal: 0.25, long: 0.4 };
/** 글자/토큰 비 클램프 — 한글 ≈1, 영문·코드 3~4. 엉뚱한 측정 한 번이 예산을 뒤집지 않게. */
export const LOCAL_CHARS_PER_TOKEN_MIN = 0.8;
export const LOCAL_CHARS_PER_TOKEN_MAX = 6;
/** Bash 출력의 앞·뒤 몫(글자). 가운데를 접는다 — 오류는 대개 끝에 있다. */
export const LOCAL_BASH_OUTPUT_HEAD_CHARS = 8_000;
export const LOCAL_BASH_OUTPUT_TAIL_CHARS = 8_000;

/** §5.19 (J) ③ — 프리셋이 채우는 칸. 칸을 한 번에 채울 뿐 모드가 아니다(`off` 는 전부 비운다). */
export const LOCAL_ASSIST_PRESETS: Readonly<Record<Exclude<LocalAssistPreset, 'custom'>, LocalAssistOptions>> = {
  off: {},
  lowSpec: { kvCache: 'q8_0', moeOffload: 'auto', lowSpecSafe: true, tidyAt: 70, tidyMethod: 'mask', toolOutputCap: 'short', keepFullOutput: true },
  balanced: { kvCache: 'q8_0', moeOffload: 'auto', tidyAt: 80, tidyMethod: 'mask', toolOutputCap: 'normal', keepFullOutput: true },
  longTask: {
    kvCache: 'q8_0', tidyAt: 80, tidyMethod: 'handoff', toolOutputCap: 'normal', keepFullOutput: true,
    planFirst: true, relay: true, resume: true, keepLoadedMinutes: 30,
  },
};
/** 목록·검색이 한 번에 돌려줄 최대 항목 수. */
export const LOCAL_TOOL_LIST_MAX_ENTRIES = 400;

/** §5.19 (H) — 검색 한 번이 모델에게 줄 최대 결과 수. 열 개를 넘겨도 고르는 일은 같다. */
export const LOCAL_WEB_SEARCH_MAX_HITS = 8;

/**
 * §5.19 (H) — 로컬 `WebSearch` 창구. 결과 화면 HTML 파싱(DDG)으로 되돌리지 마라 — 약관이 금지하는 자동 조회다.
 * 무료·키 불필요·약관 허용·일반 웹 결과를 다 만족한 것은 이것뿐이다(실측: DDG Instant Answer 0건 · Mojeek 403 · Marginalia 상업 금지 · 나머지는 사용자별 키).
 * Firecrawl 키 없는 접근은 공식 기능(2026-06-16~, IP 단위 일일 상한, 넘으면 429). `FIRECRAWL_API_KEY` 를 두면 자기 키로 올라간다.
 */
export const LOCAL_WEB_SEARCH_API_URL = 'https://api.firecrawl.dev/v2/search';
/** 검색 한 번의 상한(ms). 모델이 기다리는 시간이라 길게 잡지 않는다. */
export const LOCAL_WEB_SEARCH_TIMEOUT_MS = 20_000;

/** 명령 실행 도구의 상한(ms). 넘으면 죽이고 그 사실을 결과로 알린다. */
export const LOCAL_TOOL_COMMAND_TIMEOUT_MS = 120_000;

/**
 * §5.19 (H) — 셸도 루트 안에 둔다. 파일 도구 루트 가드는 `Bash` 에 안 걸린다(`cd ~` 면 나가고, 로컬엔 판정해 줄 CLI 가 없다).
 * 명령을 파싱하지 않는다(파서가 곧 우회 대상) — 눈에 띄는 이탈 신호만 거절해 결과로 알린다. 샌드박스가 아니다 — 진짜 봉인은 §5.22 경계.
 */
export const LOCAL_BASH_ESCAPE_PATTERNS: readonly RegExp[] = [
  // 홈 확장 — `cd ~`, `cat ~/.claude/.credentials.json`
  /(^|[\s=:'"(])~[/\\]?/,
  // POSIX 절대경로 중 홈·시스템 자리(프로젝트가 `/home/<user>/p` 여도 `/home/<user>/.ssh` 는 이탈이다)
  /(^|[\s=:'"(])\/(etc|root|home|Users|var\/root)(\/|\s|$)/,
  // Windows 사용자 프로필·드라이브 루트 이동
  /(^|[\s=:'"(])[A-Za-z]:[/\\](Users|Windows)(\/|\\|\s|$)/i,
  // 상위로 두 칸 이상 거슬러 올라가는 상대경로
  /\.\.[/\\]\.\.[/\\]/,
  // 홈·프로필 환경변수 참조
  /\$HOME\b|\$\{HOME\}|%USERPROFILE%|\$env:USERPROFILE/i,
];

/**
 * 위 신호가 하나라도 보이면 그 이름을 돌려준다(없으면 `null`). **순수 함수** — 테스트가 직접 부른다.
 */
export function detectLocalBashEscape(command: string): string | null {
  for (const re of LOCAL_BASH_ESCAPE_PATTERNS) {
    re.lastIndex = 0;
    const m = re.exec(command);
    if (m) return m[0].trim();
  }
  return null;
}

/** §5.19 (H) — 로컬 도구 정의(OpenAI 함수 호출 서식 — llama-server 가 받는다). 이름은 클로드 경로와 같게 — 권한·감사·도구 카드가 이름으로 갈린다. */
export const LOCAL_TOOL_DEFS = [
  {
    type: 'function',
    function: {
      name: 'Read',
      description: 'Read a text file from the project. Returns the file content with 1-based line numbers.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, relative to the project root (or absolute inside it).' },
          offset: { type: 'integer', description: 'Optional 1-based line to start from.' },
          limit: { type: 'integer', description: 'Optional number of lines to read.' },
        },
        required: ['path'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'Write',
      description: 'Create a file or replace its entire content. Use Edit for partial changes.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, relative to the project root.' },
          content: { type: 'string', description: 'The full new content of the file.' },
        },
        required: ['path', 'content'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'Edit',
      description:
        'Replace an exact string in a file. old_string must appear exactly once unless replace_all is true.',
      parameters: {
        type: 'object',
        properties: {
          path: { type: 'string', description: 'File path, relative to the project root.' },
          old_string: { type: 'string', description: 'Exact text to replace, including indentation.' },
          new_string: { type: 'string', description: 'Replacement text.' },
          replace_all: { type: 'boolean', description: 'Replace every occurrence instead of requiring one.' },
        },
        required: ['path', 'old_string', 'new_string'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'Glob',
      description: 'List project files matching a glob pattern, e.g. "src/**/*.ts".',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Glob pattern relative to the project root.' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'Grep',
      description: 'Search project file contents with a regular expression. Returns matching lines with paths.',
      parameters: {
        type: 'object',
        properties: {
          pattern: { type: 'string', description: 'Regular expression to search for.' },
          glob: { type: 'string', description: 'Optional glob to narrow which files are searched.' },
        },
        required: ['pattern'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'Bash',
      description: 'Run a shell command in the project root and return its output.',
      parameters: {
        type: 'object',
        properties: {
          command: { type: 'string', description: 'The command line to run.' },
        },
        required: ['command'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'TodoWrite',
      description:
        'Record or update your plan for this task as a checklist. The user sees it as a plan block and a progress list, and can stop you if the plan is wrong. Call this before starting multi-step work, and again each time a step is finished. Always send the WHOLE list, not just the changed item.',
      parameters: {
        type: 'object',
        properties: {
          todos: {
            type: 'array',
            description: 'The complete checklist, in order.',
            items: {
              type: 'object',
              properties: {
                content: { type: 'string', description: 'What this step does, in one short line.' },
                status: {
                  type: 'string',
                  enum: ['pending', 'in_progress', 'completed'],
                  description: 'Mark a step completed only when it is actually done.',
                },
              },
              required: ['content', 'status'],
            },
          },
          goal: { type: 'string', description: 'Optional one-sentence goal for this session.' },
        },
        required: ['todos'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'AskUserQuestion',
      description:
        'Ask the user a question and offer suggested answers. The user sees a question card with one-click replies. Use this when you need a decision you cannot make yourself. This does not block: finish what you can, then ask, and the user answers in their next message.',
      parameters: {
        type: 'object',
        properties: {
          questions: {
            type: 'array',
            description: 'One or more questions.',
            items: {
              type: 'object',
              properties: {
                question: { type: 'string', description: 'The question, in the user\'s language.' },
                header: { type: 'string', description: 'Optional one-line summary of what is being decided.' },
                options: {
                  type: 'array',
                  description: 'Suggested answers, written as the user would say them.',
                  items: { type: 'string' },
                },
              },
              required: ['question'],
            },
          },
        },
        required: ['questions'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'ExitPlanMode',
      description:
        'Call this when you are in plan mode and your plan is ready. It shows the plan to the user for approval; if they approve, editing is unlocked and you can start doing the work. Do not call it before the plan is complete.',
      parameters: {
        type: 'object',
        properties: {
          plan: { type: 'string', description: 'The plan you want approved, as a short numbered list.' },
        },
        required: ['plan'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'WebFetch',
      description:
        'Fetch a web page and read it as text. Use this for documentation, release notes, issue pages — anything you need to read but cannot find on disk. HTML is stripped; you get the readable text.',
      parameters: {
        type: 'object',
        properties: {
          url: { type: 'string', description: 'Full URL including https://' },
        },
        required: ['url'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'WebSearch',
      description:
        'Search the web and get back titles, URLs and short snippets. Use it to find pages worth fetching. Your training data has a cutoff; this does not.',
      parameters: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'What to search for.' },
        },
        required: ['query'],
      },
    },
  },
] as const;

/** 위 목록의 도구 이름들 — 모델이 없는 도구를 부를 때 걸러내는 근거. */
export const LOCAL_TOOL_NAMES: readonly string[] = LOCAL_TOOL_DEFS.map((t) => t.function.name);

/** §5.19 (H) — 읽기 전용 도구(묻지 않는다 — `READ_TOOLS` 와 같은 규율). 여기 없는 것은 전부 바꾸는 도구로 본다. */
export const LOCAL_READ_ONLY_TOOLS: readonly string[] = ['Read', 'Glob', 'Grep'];

/** §5.19 (H) — 파일을 고치는 도구(권한 모드 `acceptEdits` 가 자동 승인하는 범위). */
export const LOCAL_EDIT_TOOLS: readonly string[] = ['Write', 'Edit'];

/** §5.19 (H) — 서버가 대신 처리하는 도구(화면·설정을 움직인다) — 러너가 호스트 처리기로 넘긴다. */
export const LOCAL_HOST_TOOLS: readonly string[] = ['TodoWrite', 'AskUserQuestion', 'ExitPlanMode'];

/** §5.19 (H) — `TodoWrite` 의 `completed`(모델이 배운 낱말)를 목표창 `done` 으로. 없으면 단계가 완료로 안 넘어가 퍼센트가 0에 머문다. */
export function normalizeTodoStatus(raw: unknown): 'pending' | 'in_progress' | 'done' | undefined {
  if (raw === 'completed' || raw === 'done') return 'done';
  if (raw === 'in_progress' || raw === 'active') return 'in_progress';
  if (raw === 'pending' || raw === 'todo') return 'pending';
  return undefined;
}

/** 계획을 적고 사용자에게 묻는 도구 — 프로젝트를 건드리지 않아 어떤 권한 모드에서도 통과한다. */
export const LOCAL_PLANNING_TOOLS: readonly string[] = ['TodoWrite', 'AskUserQuestion'];

/** 계획 모드를 끝내는 도구. 이름을 한 곳에 둔다(게이트와 처리기가 같은 문자열을 봐야 한다). */
export const LOCAL_EXIT_PLAN_TOOL = 'ExitPlanMode';

/** 바깥으로 나가는 도구 — 밖에서 받아 오는 일이라 사람이 한 번 본다. */
export const LOCAL_NETWORK_TOOLS: readonly string[] = ['WebFetch', 'WebSearch'];

/** 도구 한 건을 어떻게 처리할지. `ask` 만 사람에게 팝업이 뜬다. */
export type LocalToolGate = 'allow' | 'ask' | 'deny';

/**
 * §5.19 (H) — 권한 모드 × 도구 판정(여기 한 곳). 로컬엔 CLI 가 없어 CLI 가 하던 차단·분류를 우리가 진다.
 * `bypassPermissions` 안 묻기 · `plan` 바꾸기 막기 · `dontAsk` 묻지 않고 거절 · `acceptEdits` 편집만 자동 승인 · 그 밖은 가변 도구를 묻는다.
 */
export function resolveLocalToolGate(permissionMode: string | undefined, toolName: string): LocalToolGate {
  if (LOCAL_READ_ONLY_TOOLS.includes(toolName)) return 'allow';
  // 계획을 적고 사용자에게 묻는 일은 프로젝트를 한 글자도 건드리지 않는다 — 어떤 모드에서도
  //   막을 이유가 없고, 막으면 `plan` 모드가 **계획을 세울 수단조차 없는** 모드가 된다.
  if (LOCAL_PLANNING_TOOLS.includes(toolName)) return 'allow';
  const mode = permissionMode || 'default';
  // 계획을 끝내는 것은 권한을 푸는 일이라 사람이 승인한다. 여기서 `plan` 을 deny 로 떨구면
  //   그 모드에 들어간 에이전트는 **나올 길이 없다**(클로드 경로의 ExitPlanMode 와 같은 자리).
  if (toolName === LOCAL_EXIT_PLAN_TOOL) return mode === 'bypassPermissions' ? 'allow' : 'ask';
  if (mode === 'bypassPermissions') return 'allow';
  if (mode === 'dontAsk') return 'deny';
  // 바깥으로 나가는 호출은 파일을 고치지 않으므로 `plan` 에서도 막지 않는다(계획에는 조사가 든다).
  //   다만 밖으로 나가는 일이라 사람이 한 번 본다.
  if (LOCAL_NETWORK_TOOLS.includes(toolName)) return 'ask';
  if (mode === 'plan') return 'deny';
  if (mode === 'acceptEdits' && LOCAL_EDIT_TOOLS.includes(toolName)) return 'allow';
  return 'ask';
}

/**
 * §5.19 (B) — 요청 본문 `provider` 좁히기(생성·저장 두 입구 공통 — 저장 한 번에 정체를 잃지 않게).
 * `modelId === ''` 도 통과 — 버블이 먼저 생기고 모델은 뒤에 매인다(거르면 All Model 버블이 클로드 버블이 된다).
 */
export function normalizeAgentProvider(value: unknown): AgentProvider | undefined {
  if (!value || typeof value !== 'object') return undefined;
  const raw = value as {
    kind?: unknown; modelId?: unknown; modelName?: unknown; contextSize?: unknown; temperature?: unknown;
    toolSupport?: unknown; contextUsed?: unknown; contextLimit?: unknown;
    tokensIn?: unknown; tokensOut?: unknown; reasoningEffort?: unknown;
    webSearch?: unknown; networkAccess?: unknown; modelVerbosity?: unknown; codexTools?: unknown;
    reasoningSummary?: unknown; personality?: unknown; serviceTier?: unknown; autoCompactTokenLimit?: unknown;
    assist?: unknown;
  };
  if (raw.kind !== 'local-llama' && raw.kind !== 'codex-cli') return undefined;
  const provider: AgentProvider = {
    kind: raw.kind,
    modelId: typeof raw.modelId === 'string' ? raw.modelId.trim() : '',
  };
  // §5.25 (G) — 코덱스 추론 강도. **값을 검증하지 않는다** — 유효한 단계 목록은 모델마다 다르고
  //   그 목록은 CLI 의 모델 캐시가 들고 있다(우리가 표를 들면 새 단계가 생긴 날 거짓이 된다).
  //   빈 문자열만 떨어뜨려 "안 고름"과 구별한다.
  if (typeof raw.reasoningEffort === 'string' && raw.reasoningEffort.trim()) {
    provider.reasoningEffort = raw.reasoningEffort.trim();
  }
  const modelName = typeof raw.modelName === 'string' ? raw.modelName.trim() : '';
  if (raw.kind === 'codex-cli') {
    if (raw.reasoningSummary === 'auto' || raw.reasoningSummary === 'concise' || raw.reasoningSummary === 'detailed' || raw.reasoningSummary === 'none') provider.reasoningSummary = raw.reasoningSummary;
    if (raw.personality === 'none' || raw.personality === 'friendly' || raw.personality === 'pragmatic') provider.personality = raw.personality;
    if (typeof raw.serviceTier === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(raw.serviceTier.trim())) provider.serviceTier = raw.serviceTier.trim();
    if (typeof raw.autoCompactTokenLimit === 'number' && Number.isSafeInteger(raw.autoCompactTokenLimit) && raw.autoCompactTokenLimit > 0) provider.autoCompactTokenLimit = raw.autoCompactTokenLimit;
    const codexTools = normalizeCodexToolPolicy(raw.codexTools);
    if (codexTools) provider.codexTools = codexTools;
    if (raw.webSearch === 'disabled' || raw.webSearch === 'cached' || raw.webSearch === 'live') provider.webSearch = raw.webSearch;
    if (typeof raw.networkAccess === 'boolean') provider.networkAccess = raw.networkAccess;
    if (raw.modelVerbosity === 'low' || raw.modelVerbosity === 'medium' || raw.modelVerbosity === 'high') provider.modelVerbosity = raw.modelVerbosity;
  }
  if (modelName) provider.modelName = modelName;
  if (typeof raw.contextSize === 'number' && raw.contextSize > 0) provider.contextSize = raw.contextSize;
  if (typeof raw.temperature === 'number') provider.temperature = raw.temperature;
  // §5.19 (H) — 도구 지원 판정은 **실제로 물어봐서** 얻은 값이라, 설정 저장 한 번에 날아가면
  //   매 턴 다시 물어보게 된다(그리고 못 쓰는 모델에 매번 도구를 실어 보낸다). 여기서 태워 보낸다.
  if (raw.toolSupport === 'ok' || raw.toolSupport === 'none' || raw.toolSupport === 'unknown') {
    provider.toolSupport = raw.toolSupport;
  }
  // 문맥 사용량도 같은 이유로 태워 보낸다 — 설정을 한 번 저장했다고 게이지가 빈칸이 되면
  //   사용자는 그걸 "안 재고 있다"로 읽는다(다음 왕복까지 기다려야 다시 찬다).
  if (typeof raw.contextUsed === 'number' && raw.contextUsed >= 0) provider.contextUsed = raw.contextUsed;
  if (typeof raw.contextLimit === 'number' && raw.contextLimit > 0) provider.contextLimit = raw.contextLimit;
  if (typeof raw.tokensIn === 'number' && raw.tokensIn >= 0) provider.tokensIn = raw.tokensIn;
  if (typeof raw.tokensOut === 'number' && raw.tokensOut >= 0) provider.tokensOut = raw.tokensOut;
  // §5.19 (J) — 끝까지 돕기 옵션. 로컬 전용이라 코덱스 버블에 실려 와도 버린다.
  if (raw.kind === 'local-llama') {
    const assist = normalizeLocalAssist(raw.assist);
    if (assist) provider.assist = assist;
  }
  return provider;
}

/** §5.19 (B) — 모델을 아직 안 문 All Model 버블의 기본 라벨 모양. 모델을 매면 이 모양일 때만 모델명이 잇는다(바꾼 이름은 별도 플래그 없이 보존). */
export const ALL_MODEL_DEFAULT_LABEL_RE = /^All Model \d+$/;
