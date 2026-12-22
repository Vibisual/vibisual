/** 모델 컨텍스트 한도와 가격의 시드 표 · 조회(§4). 런타임 정본은 `ModelRegistry` 다. */
import type { ModelPricing, ModelFamily, KnownModelFamily, ModelRegistry } from './types.js';

// ─── 모델 컨텍스트 한도 (토큰) ───
// §4 — 정적 표는 시드(폴백)다. 런타임 SSOT 는 `ModelRegistry`(서버가 짓고 `GraphSnapshot.modelRegistry` 로). 조회는 `getModelContextLimit` 로.

/**
 * 풀ID → 컨텍스트 한도 시드. 같은 패밀리도 값이 갈려(Sonnet 4.6 1M · 4.5 200K) 아는 ID 는 여기 적는다 — 패밀리 디폴트는 처음 보는 ID 폴백일 뿐.
 * 출처: 공개 모델 개요표 Context window 행(확인 2026-09-02, Sonnet 5.5·Haiku 5.5 는 2026-10-15, Fable 5.2 는 2026-11-10). 키가 있으면 `/v1/models` 의 `max_input_tokens` 가 덮는다.
 */
export const MODEL_CONTEXT_LIMITS: Record<string, number> = {
  // 1M 세대 — 4.6 이후는 1M 이 표준가에 포함된다(장문 프리미엄 ❌). Haiku 5.5 만 예외로 길이 구간 요금이다(`MODEL_PRICING`).
  'claude-fable-5-2': 1_000_000,
  'claude-fable-5-1': 1_000_000,
  'claude-fable-5': 1_000_000,
  'claude-opus-5-6': 1_000_000,
  'claude-opus-5-5': 1_000_000,
  'claude-opus-5': 1_000_000,
  'claude-opus-4-8': 1_000_000,
  'claude-opus-4-7': 1_000_000,
  'claude-opus-4-6': 1_000_000,
  'claude-sonnet-5-6': 1_000_000,
  'claude-sonnet-5-5': 1_000_000,
  'claude-sonnet-5': 1_000_000,
  'claude-sonnet-4-6': 1_000_000,
  'claude-haiku-5-5': 1_000_000,
  // 200K 세대 — 4.5 이하. 은퇴 모델도 남긴다(지난 세션 JSONL 에 그 ID 가 그대로 남아 조회된다).
  'claude-opus-4-5': 200_000,
  'claude-opus-4-1': 200_000,
  'claude-opus-4-0': 200_000,
  'claude-sonnet-4-5': 200_000,
  'claude-sonnet-4-0': 200_000,
  'claude-haiku-4-5': 200_000,
};
/** 모르는 모델의 컨텍스트 한도 — 낮게 둔다: 작으면 게이지가 일찍 찰 뿐, 크면 넘치기 직전까지 경고가 없다. */
export const DEFAULT_CONTEXT_LIMIT = 200_000;

// ─── 모델 가격 ($ per 1M tokens) ───
// §4 — `MODEL_PRICING` 은 시드(폴백), 런타임 SSOT 는 `ModelRegistry`. 조회는 `getModelPricing` 로.

/**
 * 단가 한 벌 — 캐시 값은 입력가에서 파생(쓰기 ×1.25, 읽기 ×0.1). 예외 `cacheReadMultiplier`: Fable/Mythos 5.1·5.2 0.025×, Opus 5.5·Sonnet 5.5 0.05×.
 * `longPrompt` 캐시도 같은 배수, 부동소수 꼬리는 6자리에서 끊는다.
 */
function makePricing(
  input: number,
  output: number,
  cacheReadMultiplier = 0.1,
  longPrompt?: { aboveTokens: number; input: number; output: number },
): ModelPricing {
  const round = (v: number): number => Math.round(v * 1e6) / 1e6;
  const tier = (i: number, o: number): Omit<ModelPricing, 'longPrompt'> => ({
    input: i,
    output: o,
    cacheRead: round(i * cacheReadMultiplier),
    cacheWrite: round(i * 1.25),
  });
  const base = tier(input, output);
  if (!longPrompt) return base;
  return { ...base, longPrompt: { aboveTokens: longPrompt.aboveTokens, ...tier(longPrompt.input, longPrompt.output) } };
}

/** Haiku 5.5 길이 구간 요금 — 프롬프트가 10만 토큰을 넘는 요청은 전체가 $0.50/$2.50(이하 $0.10/$0.50, 확인 2026-10-15). 시드·패밀리 디폴트가 같이 쓴다. */
const HAIKU_5_5_PRICING: ModelPricing = makePricing(0.1, 0.5, 0.1, { aboveTokens: 100_000, input: 0.5, output: 2.5 });
const GPT_LONG_PROMPT_THRESHOLD = 272_000;

/**
 * 풀ID → 가격 시드. 같은 패밀리도 값이 갈려(Sonnet 5 $2/$10 · 4.6 $3/$15) 아는 ID 는 여기 적는다. 출처: 공개 가격표 Model pricing(확인 2026-09-02, Sonnet 5.5·Haiku 5.5 는 2026-10-15, Fable 5.2 는 2026-11-10).
 * 은퇴 모델도 남긴다 — 지난 세션 JSONL 의 ID 로 조회된다. 순서: 레지스트리 → 시드 → 패밀리 → `DEFAULT_PRICING`.
 */
export const MODEL_PRICING: Record<string, ModelPricing> = {
  'claude-fable-5-2': makePricing(8, 40, 0.025), // 캐시 읽기만 0.025× — 가격표 각주 1(확인 2026-11-10). 5.1 보다 싸졌다.
  'claude-fable-5-1': makePricing(10, 50, 0.025),
  'claude-fable-5': makePricing(10, 50),
  'claude-opus-5-6': makePricing(4, 20, 0.05), // 5.5 와 같은 단가 — 가격표 각주 2(확인 2026-12-22)
  'claude-opus-5-5': makePricing(4, 20, 0.05), // 캐시 읽기만 0.05× — 가격표 각주 2(확인 2026-10-01)
  'claude-opus-5': makePricing(5, 25),
  'claude-opus-4-8': makePricing(5, 25),
  'claude-opus-4-7': makePricing(5, 25),
  'claude-opus-4-6': makePricing(5, 25),
  'claude-opus-4-5': makePricing(5, 25),
  'claude-opus-4-1': makePricing(15, 75),
  'claude-opus-4-0': makePricing(15, 75),
  'claude-sonnet-5-6': makePricing(2, 10, 0.05), // 5.5 와 같은 단가 — 가격표 각주 2(확인 2026-12-22)
  'claude-sonnet-5-5': makePricing(2, 10, 0.05), // 캐시 읽기만 0.05× — 가격표 각주 2(확인 2026-10-15)
  'claude-sonnet-5': makePricing(2, 10),
  'claude-sonnet-4-6': makePricing(3, 15),
  'claude-sonnet-4-5': makePricing(3, 15),
  'claude-sonnet-4-0': makePricing(3, 15),
  'claude-haiku-5-5': HAIKU_5_5_PRICING, // 길이 구간 요금 — 10만 토큰 초과 요청은 5배
  'claude-haiku-4-5': makePricing(1, 5),
  // OpenAI Standard API rates per 1M tokens with 30-minute cache writes. See https://developers.openai.com/api/docs/pricing
  // Model pages give the thresholds and rate multipliers for long requests.
  'gpt-6.2-astra': makePricing(8, 40, 0.05, { aboveTokens: GPT_LONG_PROMPT_THRESHOLD, input: 16, output: 60 }),
  'gpt-6.2-sol': makePricing(2, 10, 0.05, { aboveTokens: GPT_LONG_PROMPT_THRESHOLD, input: 4, output: 15 }),
  'gpt-6.1-terra': makePricing(1, 5, 0.05, { aboveTokens: GPT_LONG_PROMPT_THRESHOLD, input: 2, output: 7.5 }),
  'gpt-6-astra': { input: 10, output: 50, cacheRead: 1, cacheWrite: 12.5 },
  'gpt-6.1-sol': { input: 2, output: 10, cacheRead: 0.1, cacheWrite: 2.5 },
  'gpt-6-sol': { input: 2, output: 10, cacheRead: 0.2, cacheWrite: 2.5 },
  'gpt-6-luna': { input: 0.1, output: 0.5, cacheRead: 0.01, cacheWrite: 0.125 },
  'gpt-5.6-sol': { input: 4, output: 20, cacheRead: 0.4, cacheWrite: 5 },
  'gpt-5.6-terra': { input: 2, output: 12, cacheRead: 0.2, cacheWrite: 2.5 },
  'gpt-5.6-luna': { input: 0.2, output: 1.2, cacheRead: 0.02, cacheWrite: 0.25 },
  'gpt-5.5': { input: 5, output: 30, cacheRead: 0.5, cacheWrite: 0 },
  'gpt-5.4': { input: 2.5, output: 15, cacheRead: 0.25, cacheWrite: 0 },
  'gpt-5.4-mini': { input: 0.75, output: 4.5, cacheRead: 0.075, cacheWrite: 0 },
  'gpt-5.4-nano': { input: 0.2, output: 1.25, cacheRead: 0.02, cacheWrite: 0 },
  'gpt-5.3-codex': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  'gpt-5.2-codex': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  'gpt-5.2': { input: 1.75, output: 14, cacheRead: 0.175, cacheWrite: 0 },
  'gpt-5.1-codex-max': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  'gpt-5.1-codex-mini': { input: 0.25, output: 2, cacheRead: 0.025, cacheWrite: 0 },
  'gpt-5.1-codex': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  'gpt-5.1': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  'gpt-5-codex': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
  'gpt-5': { input: 1.25, output: 10, cacheRead: 0.125, cacheWrite: 0 },
};

/** 모르는 모델의 최종 폴백 = 아직 팔리는 모델 중 최고가 티어(Fable 5.1 $10/$50 — Fable 5.2 는 $8/$40 으로 내렸다. 은퇴 모델 단가는 현행보다 비싸 부풀린다). 캐시 읽기는 표준 0.1×(할인 배수면 과소계상). */
export const DEFAULT_PRICING: ModelPricing = makePricing(10, 50);

/**
 * §4 — 패밀리 디폴트(처음 보는 ID 폴백). `/v1/models` 는 가격을 주지 않아 그 패밀리의 현재 latest 단가로 추정한다 — latest 가 아니면 시드가 놓친 세션의 비용·컨텍스트가 몇 배씩 틀린다(§4 ⑧).
 * fable/mythos 도 채운다 — 빠지면 `DEFAULT_*` 로 떨어져 컨텍스트가 5배 과소로 잡힌다.
 */
export const MODEL_FAMILY_DEFAULTS: Record<KnownModelFamily, { contextWindow: number; pricing: ModelPricing }> = {
  fable:  { contextWindow: 1_000_000, pricing: makePricing(8, 40, 0.025) }, // Fable 5.2(확인 2026-11-10)
  mythos: { contextWindow: 1_000_000, pricing: makePricing(8, 40, 0.025) }, // Mythos 5.2 — Fable 5.2 와 같은 단가
  opus:   { contextWindow: 1_000_000, pricing: makePricing(4, 20, 0.05) },
  sonnet: { contextWindow: 1_000_000, pricing: makePricing(2, 10, 0.05) },
  haiku:  { contextWindow: 1_000_000, pricing: HAIKU_5_5_PRICING },
};

/** §4 — 표에서 직접 읽는다(손으로 적은 목록은 패밀리 추가 때 잊혀 조용히 폴백된다). */
export function isKnownFamily(family: string | undefined | null): family is KnownModelFamily {
  return !!family && Object.prototype.hasOwnProperty.call(MODEL_FAMILY_DEFAULTS, family);
}

/** §4 — 풀ID 에서 패밀리 추론(임의 패밀리 수용). 패밀리 뒤에 숫자가 와야 한다 — `claude-code-…` 같은 비모델 문자열을 거른다. */
export function parseFamilyFromFullId(id: string | undefined | null): ModelFamily | undefined {
  if (!id) return undefined;
  const m = /^claude-([a-z]+)-\d/.exec(id);
  return m?.[1] as ModelFamily | undefined;
}

/** §4 — 풀ID 의 (major, minor), minor 없으면 0. latest 선정·드롭다운 정렬의 공통 정규식(클라/서버가 갈라지지 않게). */
export function parseModelSemver(id: string): [number, number] {
  const m = /^claude-[a-z]+-(\d+)(?:-(\d{1,2}))?$/.exec(id);
  if (!m) return [0, 0];
  return [Number(m[1]), m[2] ? Number(m[2]) : 0];
}

/** §4 — 풀ID → 가격(순서는 `resolveModelPricing`). registry 없이도 부른다. */
export function getModelPricing(modelId: string | undefined | null, registry?: ModelRegistry | null): ModelPricing {
  return resolveModelPricing(modelId, registry).pricing;
}

/**
 * §4 — 조회용 정규화: 날짜형(`claude-haiku-4-5-20251001` — 트랜스크립트에 그대로 남는다, 실측 2026-09-02)·`[1m]` 꼬리를 뗀다.
 * 안 떼면 시드를 빗나가 패밀리 디폴트로 떨어진다. 그래도 못 찾으면 "추정" 표식.
 */
export function normalizeModelId(id: string): string {
  const base = id.replace(/\[[^\]]*\]$/, '').replace(/-\d{8}$/, '');
  // OpenAI snapshots use YYYY-MM-DD (for example, gpt-5.1-2025-11-13).
  return base.startsWith('gpt-') ? base.replace(/-\d{4}-\d{2}-\d{2}$/, '') : base;
}

/**
 * §4 (상태바 모델 칸 ①) — `<synthetic>` 같은 `<…>` 꼴은 모델이 아니라 CLI 가 한도·빈 턴에 적는 합성 줄의 자리표시다.
 * 실측 모델로 채택하면 상태바 모델 칸에 `<synthetic>` 이 뜬다. 빈 문자열도 모델 없음으로 본다.
 */
export function isPlaceholderModelId(model: string | null | undefined): boolean {
  if (typeof model !== 'string') return true;
  const trimmed = model.trim();
  return trimmed.length === 0 || (trimmed.startsWith('<') && trimmed.endsWith('>'));
}

/** 실측으로 쓸 수 있는 모델 이름 또는 `undefined` — 자리표시(`isPlaceholderModelId`)는 버린다. */
export function realModelName(model: unknown): string | undefined {
  return typeof model === 'string' && !isPlaceholderModelId(model) ? model : undefined;
}

/** 턴 목록에서 뒤에서부터 첫 실제 모델 — 한도로 끊긴 마지막 턴이 직전 모델을 지우지 않게 한다. */
export function lastRealTurnModel(turns: readonly { model?: string }[]): string | undefined {
  for (let i = turns.length - 1; i >= 0; i--) {
    const model = realModelName(turns[i]?.model);
    if (model) return model;
  }
  return undefined;
}

/** §4 — 단가 출처(화면 "추정" 표식이 쓴다). `registry`/`seed` = 아는 값, `family`/`default` = 폴백 환산(자릿수가 틀릴 수 있다). */
export type ModelPricingSource = 'registry' | 'seed' | 'family' | 'default';

/** 단가 + 출처 — 해소 순서는 이 한 벌(`getModelPricing` 은 껍데기). 레지스트리·시드는 정규화한 ID 로도 한 번 더 찾는다. */
export function resolveModelPricing(
  modelId: string | undefined | null,
  registry?: ModelRegistry | null,
): { pricing: ModelPricing; source: ModelPricingSource } {
  if (!modelId) return { pricing: DEFAULT_PRICING, source: 'default' };
  const base = normalizeModelId(modelId);
  const entry = registry?.entries.find((e) => e.id === modelId || e.id === base);
  if (entry?.pricing) return { pricing: entry.pricing, source: 'registry' };
  const seed = MODEL_PRICING[modelId] ?? MODEL_PRICING[base];
  if (seed) return { pricing: seed, source: 'seed' };
  const family = parseFamilyFromFullId(base);
  if (isKnownFamily(family)) return { pricing: MODEL_FAMILY_DEFAULTS[family].pricing, source: 'family' };
  return { pricing: DEFAULT_PRICING, source: 'default' };
}

/** "추정"으로 표시할 금액인가 — 폴백 환산이거나 모델 이름이 없는 턴(표식 없이 그리면 사실로 읽힌다). */
export function isPricingEstimated(modelId: string | undefined | null, registry?: ModelRegistry | null): boolean {
  const source = resolveModelPricing(modelId, registry).source;
  return source === 'family' || source === 'default';
}

/** §4 — 풀ID → 컨텍스트 한도(토큰). 순서는 `getModelPricing` 과 같다. */
export function getModelContextLimit(modelId: string | undefined | null, registry?: ModelRegistry | null): number {
  return resolveModelContextLimit(modelId, registry).contextWindow;
}

/**
 * 컨텍스트 한도 + 그 출처. `resolveModelPricing` 과 **같은 골격**이다 — 한쪽만 정규화를 타면
 * 같은 ID 가 단가는 맞고 한도는 틀리는, 화면에서 절대 못 알아챌 어긋남이 생긴다.
 */
export function resolveModelContextLimit(
  modelId: string | undefined | null,
  registry?: ModelRegistry | null,
): { contextWindow: number; source: ModelPricingSource } {
  if (!modelId) return { contextWindow: DEFAULT_CONTEXT_LIMIT, source: 'default' };
  const base = normalizeModelId(modelId);
  const entry = registry?.entries.find((e) => e.id === modelId || e.id === base);
  if (entry?.contextWindow) return { contextWindow: entry.contextWindow, source: 'registry' };
  const seed = MODEL_CONTEXT_LIMITS[modelId] ?? MODEL_CONTEXT_LIMITS[base];
  if (seed) return { contextWindow: seed, source: 'seed' };
  const family = parseFamilyFromFullId(base);
  if (isKnownFamily(family)) return { contextWindow: MODEL_FAMILY_DEFAULTS[family].contextWindow, source: 'family' };
  return { contextWindow: DEFAULT_CONTEXT_LIMIT, source: 'default' };
}

/** §4 — alias → 레지스트리 latest 풀ID. UI 라벨("Latest = X") 전용 — CLI 인자엔 alias 를 그대로 넘긴다(CLI 가 해소). 시드 폴백 ❌. */
export function resolveAliasToLatest(alias: string | undefined | null, registry?: ModelRegistry | null): string | undefined {
  if (!alias) return undefined;
  // 레지스트리가 찾은 미지 패밀리도 해소된다. 없으면 undefined(UI 는 "Latest" 만).
  return registry?.entries.find((e) => e.family === alias && e.isLatestOfFamily)?.id;
}

/**
 * 한 요청의 프롬프트 길이(입력 + 캐시 읽기 + 캐시 쓰기)로 단가 한 벌을 고른다.
 * 구간 요금(`longPrompt`)이 없거나 문턱 이하인 요청은 기본 단가로 센다.
 */
export function pricingForPromptTokens(pricing: ModelPricing, promptTokens: number): ModelPricing {
  const long = pricing.longPrompt;
  if (!long || !(promptTokens > long.aboveTokens)) return pricing;
  return { input: long.input, output: long.output, cacheRead: long.cacheRead, cacheWrite: long.cacheWrite };
}

/** 토큰 → 비용($). `singleRequest` = API 요청 한 번의 토큰일 때만 길이 구간 요금을 가른다 — 합친 값에 문턱을 대면 짧은 요청들이 모여 전부 장문 단가(5배)가 된다. */
export function calculateTokenCost(
  inputTokens: number,
  outputTokens: number,
  cacheReadTokens: number,
  cacheCreateTokens: number,
  model?: string,
  registry?: ModelRegistry | null,
  opts?: { singleRequest?: boolean },
): { total: number; input: number; output: number; cacheRead: number; cacheWrite: number } {
  const base: ModelPricing = getModelPricing(model, registry);
  const p: ModelPricing = opts?.singleRequest
    ? pricingForPromptTokens(base, inputTokens + cacheReadTokens + cacheCreateTokens)
    : base;
  const input = (inputTokens / 1_000_000) * p.input;
  const output = (outputTokens / 1_000_000) * p.output;
  const cacheRead = (cacheReadTokens / 1_000_000) * p.cacheRead;
  const cacheWrite = (cacheCreateTokens / 1_000_000) * p.cacheWrite;
  return { total: input + output + cacheRead + cacheWrite, input, output, cacheRead, cacheWrite };
}
