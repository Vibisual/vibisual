// §4 (동적 모델 레지스트리) — 단가·컨텍스트 표 시험: 고를 수 있는 모델이 값을 모르는 일이 없을 것(빠지면 오류 없이 폴백값이 뜬다 — fable 때 비용 1.5배·컨텍스트 1/5).
// 출처: Anthropic 공개 문서 `platform.claude.com/docs/en/about-claude/pricing`·`…/models/overview`(확인 2026-09-02, Fable 5.2 는 2026-11-10). 깨지면 문서를 먼저 다시 보고 표를 고친다.

import { describe, it, expect } from 'vitest';
import type { ModelRegistry } from '@vibisual/shared';
import {
  AVAILABLE_AGENT_MODELS,
  AVAILABLE_AGENT_MODEL_FULL_IDS,
  DEFAULT_CONTEXT_LIMIT,
  DEFAULT_PRICING,
  MODEL_CONTEXT_LIMITS,
  MODEL_FAMILY_DEFAULTS,
  MODEL_PRICING,
  getModelContextLimit,
  getModelPricing,
  isKnownFamily,
  isPricingEstimated,
  isPlaceholderModelId,
  lastRealTurnModel,
  normalizeModelId,
  realModelName,
  parseFamilyFromFullId,
  parseModelSemver,
  resolveModelContextLimit,
  resolveModelPricing,
  addCostTotals,
  calculateTokenCost,
  emptyCostTotals,
} from '@vibisual/shared';
import { mapApiModelEntry, mergeSeedAndApiEntries } from './modelRegistryService.js';

/** 소수 곱셈 꼬리를 끊는다 — 테이블이 쓰는 것과 같은 규칙. */
const round = (v: number): number => Math.round(v * 1e6) / 1e6;

describe('모델 테이블 — 고를 수 있는 것은 값도 안다', () => {
  it('(1) 드롭다운 시드의 모든 풀ID 는 단가·컨텍스트 시드를 갖는다 (폴백 금지)', () => {
    const noPrice = AVAILABLE_AGENT_MODEL_FULL_IDS.filter((id) => !MODEL_PRICING[id]);
    const noCtx = AVAILABLE_AGENT_MODEL_FULL_IDS.filter((id) => !MODEL_CONTEXT_LIMITS[id]);
    expect(noPrice, '단가 시드가 없는 풀ID').toEqual([]);
    expect(noCtx, '컨텍스트 시드가 없는 풀ID').toEqual([]);
  });

  it('(2) 드롭다운에 뜨는 모든 패밀리는 패밀리 디폴트를 갖는다 — fable 이 빠졌던 자리', () => {
    const unknown = AVAILABLE_AGENT_MODELS.filter((f) => !isKnownFamily(f));
    expect(unknown, '패밀리 디폴트가 없는 패밀리').toEqual([]);
    // 시드 풀ID 가 만들어 내는 패밀리도 전부 알려져 있어야 한다.
    const seedFamilies = [...new Set(AVAILABLE_AGENT_MODEL_FULL_IDS.map((id) => parseFamilyFromFullId(id)))];
    for (const f of seedFamilies) expect(isKnownFamily(f), `미지 패밀리: ${String(f)}`).toBe(true);
  });

  it('(3) isKnownFamily 는 MODEL_FAMILY_DEFAULTS 키와 정확히 같다 (손으로 적은 목록 금지)', () => {
    for (const f of Object.keys(MODEL_FAMILY_DEFAULTS)) expect(isKnownFamily(f)).toBe(true);
    for (const f of ['zzz', 'claude', '', 'opus5']) expect(isKnownFamily(f)).toBe(false);
    expect(isKnownFamily(undefined)).toBe(false);
    expect(isKnownFamily(null)).toBe(false);
  });
});

describe('모델 테이블 — 공개 가격표 대조', () => {
  // [풀ID, 입력, 출력, 캐시읽기, 캐시쓰기, 컨텍스트]
  const TABLE: ReadonlyArray<readonly [string, number, number, number, number, number]> = [
    ['claude-fable-5-2', 8, 40, 0.2, 10, 1_000_000], // 캐시 읽기만 0.025× (확인 2026-11-10) — 5.1 보다 싸졌다
    ['claude-fable-5-1', 10, 50, 0.25, 12.5, 1_000_000], // 캐시 읽기만 0.025× (이 세대 전용)
    ['claude-fable-5', 10, 50, 1, 12.5, 1_000_000],
    ['claude-opus-5-6', 4, 20, 0.2, 5, 1_000_000], // 캐시 읽기만 0.05× (확인 2026-12-22)
    ['claude-opus-5-5', 4, 20, 0.2, 5, 1_000_000], // 캐시 읽기만 0.05×
    ['claude-opus-5', 5, 25, 0.5, 6.25, 1_000_000],
    ['claude-opus-4-8', 5, 25, 0.5, 6.25, 1_000_000],
    ['claude-opus-4-5', 5, 25, 0.5, 6.25, 200_000],
    ['claude-opus-4-1', 15, 75, 1.5, 18.75, 200_000],
    ['claude-sonnet-5-6', 2, 10, 0.1, 2.5, 1_000_000], // 캐시 읽기만 0.05× (확인 2026-12-22)
    ['claude-sonnet-5-5', 2, 10, 0.1, 2.5, 1_000_000], // 캐시 읽기만 0.05× (확인 2026-10-15)
    ['claude-sonnet-5', 2, 10, 0.2, 2.5, 1_000_000],
    ['claude-sonnet-4-6', 3, 15, 0.3, 3.75, 1_000_000],
    ['claude-sonnet-4-5', 3, 15, 0.3, 3.75, 200_000],
    ['claude-haiku-5-5', 0.1, 0.5, 0.01, 0.125, 1_000_000], // 10만 토큰 이하 구간 — 초과는 아래 구간 요금 블록
    ['claude-haiku-4-5', 1, 5, 0.1, 1.25, 200_000],
  ];

  it.each(TABLE)('%s', (id, input, output, cacheRead, cacheWrite, ctx) => {
    const p = getModelPricing(id);
    expect(p.input).toBe(input);
    expect(p.output).toBe(output);
    expect(p.cacheRead).toBe(cacheRead);
    expect(p.cacheWrite).toBe(cacheWrite);
    expect(getModelContextLimit(id)).toBe(ctx);
  });

  it('Claude 캐시 단가는 전부 입력가에서 파생된 값이다 (손으로 옮겨 적은 값 금지)', () => {
    for (const [id, p] of Object.entries(MODEL_PRICING)) {
      if (!id.startsWith('claude-')) continue;
      expect(p.cacheWrite, `${id} 캐시쓰기 = 입력가 × 1.25`).toBe(round(p.input * 1.25));
      // 표준은 0.1×, Fable/Mythos 5.1·5.2 세대는 0.025×, Opus 5.5·Sonnet 5.5 는 0.05×(가격표 각주).
      expect([round(p.input * 0.1), round(p.input * 0.05), round(p.input * 0.025)], `${id} 캐시읽기 배수`).toContain(p.cacheRead);
      // 장문 구간도 같은 규칙으로 파생한다 — 구간마다 손으로 옮겨 적으면 한쪽만 틀어진다.
      const long = p.longPrompt;
      if (long) {
        expect(long.cacheWrite, `${id} 장문 캐시쓰기`).toBe(round(long.input * 1.25));
        expect(long.cacheRead / long.input, `${id} 장문 캐시읽기 배수 = 기본 구간 배수`).toBeCloseTo(p.cacheRead / p.input);
        expect(long.input, `${id} 장문 단가가 기본보다 싸면 자리 바뀜`).toBeGreaterThan(p.input);
      }
    }
  });

  it('출력가는 언제나 입력가보다 비싸다 (in/out 자리 바뀜 방지)', () => {
    for (const [id, p] of Object.entries(MODEL_PRICING)) {
      expect(p.output, `${id}`).toBeGreaterThan(p.input);
    }
  });
});

describe('Codex 모델 — Standard API 환산 단가', () => {
  // [model ID, input, output, cached input, separate cache writes] per 1M tokens.
  const TABLE: ReadonlyArray<readonly [string, number, number, number, number]> = [
    ['gpt-6.2-astra', 8, 40, 0.4, 10],
    ['gpt-6.2-sol', 2, 10, 0.1, 2.5],
    ['gpt-6.1-terra', 1, 5, 0.05, 1.25],
    ['gpt-6-astra', 10, 50, 1, 12.5],
    ['gpt-6.1-sol', 2, 10, 0.1, 2.5],
    ['gpt-6-sol', 2, 10, 0.2, 2.5],
    ['gpt-6-luna', 0.1, 0.5, 0.01, 0.125],
    ['gpt-5.6-sol', 4, 20, 0.4, 5],
    ['gpt-5.6-terra', 2, 12, 0.2, 2.5],
    ['gpt-5.6-luna', 0.2, 1.2, 0.02, 0.25],
    ['gpt-5.5', 5, 30, 0.5, 0],
    ['gpt-5.4', 2.5, 15, 0.25, 0],
    ['gpt-5.4-mini', 0.75, 4.5, 0.075, 0],
    ['gpt-5.4-nano', 0.2, 1.25, 0.02, 0],
    ['gpt-5.3-codex', 1.75, 14, 0.175, 0],
    ['gpt-5.2-codex', 1.75, 14, 0.175, 0],
    ['gpt-5.2', 1.75, 14, 0.175, 0],
    ['gpt-5.1-codex-max', 1.25, 10, 0.125, 0],
    ['gpt-5.1-codex-mini', 0.25, 2, 0.025, 0],
    ['gpt-5.1-codex', 1.25, 10, 0.125, 0],
    ['gpt-5.1', 1.25, 10, 0.125, 0],
    ['gpt-5-codex', 1.25, 10, 0.125, 0],
    ['gpt-5', 1.25, 10, 0.125, 0],
  ];

  it.each(TABLE)('%s uses its published model rate rather than the Claude fallback', (id, input, output, cacheRead, cacheWrite) => {
    expect(resolveModelPricing(id)).toMatchObject({
      pricing: { input, output, cacheRead, cacheWrite },
      source: 'seed',
    });
    expect(isPricingEstimated(id)).toBe(false);
  });

  it.each([
    ['gpt-6.2-astra', 16, 60, 0.8, 20],
    ['gpt-6.2-sol', 4, 15, 0.2, 5],
    ['gpt-6.1-terra', 2, 7.5, 0.1, 2.5],
  ] as const)('%s applies the long rate to a request above 272K input tokens', (id, input, output, cacheRead, cacheWrite) => {
    const pricing = getModelPricing(id);
    expect(pricing.longPrompt).toEqual({ aboveTokens: 272_000, input, output, cacheRead, cacheWrite });

    const atThreshold = calculateTokenCost(151_000, 1_000, 120_000, 1_000, id, null, { singleRequest: true });
    expect(atThreshold.output).toBeCloseTo(pricing.output / 1_000);

    const aboveThreshold = calculateTokenCost(151_001, 1_000, 120_000, 1_000, id, null, { singleRequest: true });
    expect(aboveThreshold.input).toBeCloseTo(0.151001 * input);
    expect(aboveThreshold.output).toBeCloseTo(output / 1_000);
    expect(aboveThreshold.cacheRead).toBeCloseTo(0.12 * cacheRead);
    expect(aboveThreshold.cacheWrite).toBeCloseTo(cacheWrite / 1_000);

    const aggregate = calculateTokenCost(151_001, 1_000, 120_000, 1_000, id);
    expect(aggregate.output).toBeCloseTo(pricing.output / 1_000);
  });

  it('prices cached input separately from already-normalized uncached input', () => {
    const cost = calculateTokenCost(100_000, 20_000, 900_000, 0, 'gpt-5.4');
    expect(cost.input).toBe(0.25);
    expect(cost.output).toBe(0.3);
    expect(cost.cacheRead).toBe(0.225);
    expect(cost.cacheWrite).toBe(0);
    expect(cost.total).toBeCloseTo(0.775);
  });

  it('includes separate cache-write tokens when the model has a published rate', () => {
    const cost = calculateTokenCost(100_000, 20_000, 900_000, 40_000, 'gpt-5.6-terra');
    expect(cost.cacheWrite).toBe(0.1);
    expect(cost.total).toBeCloseTo(0.72);
  });

  it('resolves dated OpenAI snapshots without changing model variants or Claude IDs', () => {
    expect(normalizeModelId('gpt-5.1-2025-11-13')).toBe('gpt-5.1');
    expect(getModelPricing('gpt-5.1-2025-11-13')).toBe(MODEL_PRICING['gpt-5.1']);
    expect(isPricingEstimated('gpt-5.1-2025-11-13')).toBe(false);
    expect(normalizeModelId('gpt-5.1-codex-mini')).toBe('gpt-5.1-codex-mini');
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(normalizeModelId('claude-opus-4-5')).toBe('claude-opus-4-5');
  });

  it('keeps unpriced Codex variants on the visibly estimated fallback', () => {
    for (const id of ['gpt-5.3-codex-spark', 'gpt-9-codex', 'gpt-9-2026-09-21']) {
      expect(resolveModelPricing(id)).toEqual({ pricing: DEFAULT_PRICING, source: 'default' });
      expect(isPricingEstimated(id)).toBe(true);
    }
  });

  it('retains registry overrides for known, dated, and unknown Codex model IDs', () => {
    const pricing = { input: 3, output: 18, cacheRead: 0.3, cacheWrite: 0 };
    const registry: ModelRegistry = {
      entries: ['gpt-5.1', 'gpt-9-codex'].map((id) => ({ id, family: 'gpt', pricing, source: 'api' })),
      updatedAt: 0,
      sourceMix: 'api-merged',
    };
    for (const id of ['gpt-5.1', 'gpt-5.1-2025-11-13', 'gpt-9-codex']) {
      expect(resolveModelPricing(id, registry)).toEqual({ pricing, source: 'registry' });
      expect(calculateTokenCost(1_000_000, 0, 0, 0, id, registry).total).toBe(3);
      expect(isPricingEstimated(id, registry)).toBe(false);
    }
  });
});

describe('모델 테이블 — 폴백', () => {
  it('처음 보는 패밀리는 현행 최고가·보수적 컨텍스트로 떨어진다', () => {
    const p = getModelPricing('claude-zzz-9');
    expect(p).toEqual(DEFAULT_PRICING);
    expect(p.input).toBe(10); // 현행 최고가 티어. 은퇴한 Opus 4.1 의 $15 를 쓰면 전부 과대계상된다.
    expect(getModelContextLimit('claude-zzz-9')).toBe(DEFAULT_CONTEXT_LIMIT);
  });

  it('알려진 패밀리의 처음 보는 판올림은 그 패밀리 latest 단가로 떨어진다', () => {
    // 시드에 없는 미래 ID — 패밀리 디폴트가 받는다(fable 디폴트 = Fable 5.2 $8/$40, 2026-11-10).
    expect(getModelPricing('claude-fable-9')).toEqual(MODEL_PRICING['claude-fable-5-2']);
    expect(getModelPricing('claude-fable-9').input).toBe(8);
    expect(getModelContextLimit('claude-fable-9')).toBe(1_000_000);
    expect(getModelPricing('claude-opus-9')).toEqual(MODEL_PRICING['claude-opus-5-6']);
    expect(getModelPricing('claude-sonnet-9')).toEqual(MODEL_PRICING['claude-sonnet-5-6']);
    // 종전 haiku 디폴트는 Haiku 4.5($1/$5·200K)라 시드가 놓친 Haiku 5.5 가 비용 10배·컨텍스트 5배 과소로 보였다.
    expect(getModelPricing('claude-haiku-9')).toEqual(MODEL_PRICING['claude-haiku-5-5']);
    expect(getModelContextLimit('claude-haiku-9')).toBe(1_000_000);
  });

  it('패밀리 디폴트는 그 패밀리의 시드 최신과 같은 값이다 — 한 세대 뒤처지면 여기서 깨진다', () => {
    for (const family of ['fable', 'opus', 'sonnet', 'haiku'] as const) {
      const newest = AVAILABLE_AGENT_MODEL_FULL_IDS
        .filter((id) => parseFamilyFromFullId(id) === family)
        .sort((a, b) => {
          const [aMaj, aMin] = parseModelSemver(a);
          const [bMaj, bMin] = parseModelSemver(b);
          return bMaj - aMaj || bMin - aMin;
        })[0];
      expect(newest, `${family} 시드 최신`).toBeDefined();
      expect(MODEL_FAMILY_DEFAULTS[family].pricing, `${family} 디폴트 단가`).toEqual(MODEL_PRICING[newest!]);
      expect(MODEL_FAMILY_DEFAULTS[family].contextWindow, `${family} 디폴트 컨텍스트`).toBe(MODEL_CONTEXT_LIMITS[newest!]);
    }
  });

  it('모델 ID 가 없으면 폴백', () => {
    expect(getModelPricing(undefined)).toEqual(DEFAULT_PRICING);
    expect(getModelContextLimit(null)).toBe(DEFAULT_CONTEXT_LIMIT);
  });
});

describe('alias 는 그 패밀리의 진짜 최신을 가리킨다', () => {
  /** 시드 안에서 그 패밀리의 최신(semver 최대) 풀ID. `markLatestOfFamily` 와 같은 1순위 기준. */
  function newestSeedOf(family: string): string | undefined {
    return AVAILABLE_AGENT_MODEL_FULL_IDS
      .filter((id) => parseFamilyFromFullId(id) === family)
      .sort((a, b) => {
        const [aMaj, aMin] = parseModelSemver(a);
        const [bMaj, bMin] = parseModelSemver(b);
        return bMaj - aMaj || bMin - aMin;
      })[0];
  }

  it('fable 최신 시드는 claude-fable-5-2 이다', () => {
    // 설치본 도움말이 fable 을 적지 않는 기계에서는 subAgentManager 가 이 값으로 치환한다 — 여기가 뒤처지면
    // 그 기계의 사용자는 최신을 골랐는데 조용히 구모델이 뜬다(도움말이 적는 기계는 bare 로 넘겨 CLI 가 정한다).
    expect(newestSeedOf('fable')).toBe('claude-fable-5-2');
    expect(parseModelSemver('claude-fable-5-2')).toEqual([5, 2]);
    expect(parseModelSemver('claude-fable-5-1')).toEqual([5, 1]);
    expect(parseModelSemver('claude-fable-5')).toEqual([5, 0]);
  });

  it('나머지 패밀리 최신도 고정', () => {
    expect(newestSeedOf('opus')).toBe('claude-opus-5-6');
    expect(newestSeedOf('sonnet')).toBe('claude-sonnet-5-6');
    expect(newestSeedOf('haiku')).toBe('claude-haiku-5-5');
  });
});

describe('길이 구간 요금 — Haiku 5.5', () => {
  // 공개 가격표: 프롬프트(입력 + 캐시 읽기 + 캐시 쓰기)가 10만 토큰을 **넘는** 요청은 그 요청 전체가
  // $0.50/$2.50(캐시 읽기 $0.05·쓰기 $0.625), 이하는 $0.10/$0.50. 확인 2026-10-15.
  it('시드가 두 구간을 모두 든다', () => {
    const p = MODEL_PRICING['claude-haiku-5-5'];
    expect(p?.longPrompt).toEqual({ aboveTokens: 100_000, input: 0.5, output: 2.5, cacheRead: 0.05, cacheWrite: 0.625 });
  });

  it('요청 한 번의 프롬프트가 문턱을 넘으면 장문 단가로 센다', () => {
    // 입력 50K + 캐시 읽기 60K = 110K > 100K
    const cost = calculateTokenCost(50_000, 1_000, 60_000, 0, 'claude-haiku-5-5', null, { singleRequest: true });
    expect(cost.input).toBeCloseTo(0.025);
    expect(cost.output).toBeCloseTo(0.0025);
    expect(cost.cacheRead).toBeCloseTo(0.003);
    expect(cost.total).toBeCloseTo(0.0305);
  });

  it('문턱과 같으면 아직 기본 단가다 ("over 100,000")', () => {
    const cost = calculateTokenCost(40_000, 1_000, 50_000, 10_000, 'claude-haiku-5-5', null, { singleRequest: true });
    expect(cost.input).toBeCloseTo(0.004);
    expect(cost.cacheRead).toBeCloseTo(0.0005);
    expect(cost.cacheWrite).toBeCloseTo(0.00125);
  });

  it('합산 호출에는 문턱을 대지 않는다 — 짧은 요청이 모여 전부 5배가 되면 안 된다', () => {
    const summed = calculateTokenCost(50_000, 1_000, 60_000, 0, 'claude-haiku-5-5');
    expect(summed.total).toBeCloseTo(0.0061);
  });

  it('구간이 없는 모델은 singleRequest 여도 그대로다', () => {
    const a = calculateTokenCost(500_000, 1_000, 400_000, 0, 'claude-opus-5-5', null, { singleRequest: true });
    const b = calculateTokenCost(500_000, 1_000, 400_000, 0, 'claude-opus-5-5');
    expect(a).toEqual(b);
  });
});

describe('/v1/models 매핑 — max_input_tokens', () => {
  it('max_input_tokens 를 컨텍스트로 읽는다 (필드명은 context_window 가 아니다)', () => {
    const e = mapApiModelEntry({
      id: 'claude-fable-5-1',
      display_name: 'Claude Fable 5.1',
      created_at: '2026-06-24T00:00:00Z',
      max_input_tokens: 1_000_000,
    });
    expect(e).not.toBeNull();
    expect(e?.contextWindow).toBe(1_000_000);
    expect(e?.family).toBe('fable');
    expect(e?.displayName).toBe('Claude Fable 5.1');
    expect(e?.source).toBe('api');
  });

  it('값이 아닌 것은 버린다 — 없음·0·음수·NaN', () => {
    expect(mapApiModelEntry({ id: 'claude-opus-5' })?.contextWindow).toBeUndefined();
    expect(mapApiModelEntry({ id: 'claude-opus-5', max_input_tokens: 0 })?.contextWindow).toBeUndefined();
    expect(mapApiModelEntry({ id: 'claude-opus-5', max_input_tokens: -1 })?.contextWindow).toBeUndefined();
    expect(mapApiModelEntry({ id: 'claude-opus-5', max_input_tokens: NaN })?.contextWindow).toBeUndefined();
  });

  it('모델이 아닌 항목은 채택하지 않는다', () => {
    expect(mapApiModelEntry({ id: 'claude-code-1' })).toBeNull();
    expect(mapApiModelEntry({ id: 'gpt-4' })).toBeNull();
  });

  it('망가진 created_at 은 undefined 로 흘린다 (NaN 이 정렬을 오염시키지 않게)', () => {
    expect(mapApiModelEntry({ id: 'claude-opus-5', created_at: '???' })?.createdAt).toBeUndefined();
  });
});

describe('시드 ↔ API 머지', () => {
  it('API 가 컨텍스트를 안 주면 시드 값이 살아남는다', () => {
    const merged = mergeSeedAndApiEntries([
      { id: 'claude-fable-5-1', family: 'fable', source: 'api' },
    ]);
    const e = merged.find((x) => x.id === 'claude-fable-5-1');
    expect(e?.contextWindow).toBe(1_000_000);
    expect(e?.source).toBe('api');
  });

  it('API 가 컨텍스트를 주면 그쪽이 이긴다 (시드가 낡아도 따라간다)', () => {
    const merged = mergeSeedAndApiEntries([
      { id: 'claude-sonnet-4-5', family: 'sonnet', contextWindow: 1_000_000, source: 'api' },
    ]);
    expect(merged.find((x) => x.id === 'claude-sonnet-4-5')?.contextWindow).toBe(1_000_000);
  });

  it('가격은 API 가 주지 않으므로 언제나 시드가 유지된다', () => {
    const merged = mergeSeedAndApiEntries([
      { id: 'claude-opus-5', family: 'opus', displayName: 'Claude Opus 5', source: 'api' },
    ]);
    const e = merged.find((x) => x.id === 'claude-opus-5');
    expect(e?.pricing?.input).toBe(5);
    expect(e?.pricing?.output).toBe(25);
    expect(e?.displayName).toBe('Claude Opus 5');
  });

  it('시드에 없는 신규 모델은 그대로 들어온다', () => {
    const merged = mergeSeedAndApiEntries([
      { id: 'claude-fable-9', family: 'fable', contextWindow: 2_000_000, source: 'api' },
    ]);
    const e = merged.find((x) => x.id === 'claude-fable-9');
    expect(e?.contextWindow).toBe(2_000_000);
    // 가격은 시드에 없으니 조회 시점에 패밀리 디폴트(= fable 시드 최신 Fable 5.2)가 받는다.
    expect(getModelPricing('claude-fable-9')).toEqual(MODEL_FAMILY_DEFAULTS.fable.pricing);
    expect(getModelPricing('claude-fable-9').input).toBe(8);
  });
});

// §4 — 조회용 정규화와 단가 출처(화면의 "추정" 표식이 이 판정에 선다).
// (1) 날짜형 ID 는 정규화 없이 시드를 빗나간다(2026-09-02 실측: 135,150턴 중 1,225턴이 `claude-haiku-4-5-20251001`).
// (2) 출처 판정이 틀리면 표식이 무의미해진다(아는 모델에 붙거나 모르는 모델에 안 붙거나).

describe('조회용 정규화 — 날짜형·변형 ID', () => {
  it('날짜 꼬리와 변형 표기를 떼어 별칭형으로 접는다', () => {
    expect(normalizeModelId('claude-haiku-4-5-20251001')).toBe('claude-haiku-4-5');
    expect(normalizeModelId('claude-opus-5[1m]')).toBe('claude-opus-5');
  });

  it('별칭형은 건드리지 않는다 (마이너 판올림을 날짜로 오인하지 않는다)', () => {
    expect(normalizeModelId('claude-opus-4-5')).toBe('claude-opus-4-5');
    expect(normalizeModelId('claude-fable-5-1')).toBe('claude-fable-5-1');
  });

  it('날짜형 opus-4-5 의 컨텍스트는 200K 다 — 폴백을 타면 1M(5배)이 된다', () => {
    expect(getModelContextLimit('claude-opus-4-5-20251101')).toBe(200_000);
    expect(resolveModelContextLimit('claude-opus-4-5-20251101').source).toBe('seed');
  });

  it('실제 대화록에 있는 날짜형 haiku 는 시드 단가를 그대로 받는다', () => {
    const r = resolveModelPricing('claude-haiku-4-5-20251001');
    expect(r.source).toBe('seed');
    expect(r.pricing.input).toBe(1);
    expect(r.pricing.output).toBe(5);
    expect(isPricingEstimated('claude-haiku-4-5-20251001')).toBe(false);
  });
});

describe('단가 출처 — "추정" 표식의 판정 근거', () => {
  it('드롭다운에 띄운 모델은 하나도 추정이 아니다', () => {
    for (const id of AVAILABLE_AGENT_MODEL_FULL_IDS) {
      expect(resolveModelPricing(id).source, id).toBe('seed');
      expect(isPricingEstimated(id), id).toBe(false);
    }
  });

  it('모르는 모델은 패밀리 디폴트로 떨어지고 추정이 된다', () => {
    expect(resolveModelPricing('claude-fable-9').source).toBe('family');
    expect(isPricingEstimated('claude-fable-9')).toBe(true);
  });

  it('모델 자체를 모르면 DEFAULT_PRICING 이고 그것도 추정이다', () => {
    expect(resolveModelPricing(undefined).source).toBe('default');
    expect(resolveModelPricing('<synthetic>').pricing).toBe(DEFAULT_PRICING);
    expect(isPricingEstimated('<synthetic>')).toBe(true);
  });

  it('레지스트리가 단가를 들고 있으면 그쪽이 이기고 추정이 아니다', () => {
    const registry: ModelRegistry = {
      entries: [{
        id: 'claude-fable-9',
        family: 'fable',
        pricing: { input: 7, output: 35, cacheRead: 0.7, cacheWrite: 8.75 },
        source: 'api',
      }],
      updatedAt: 0,
      sourceMix: 'api-merged',
    };
    const r = resolveModelPricing('claude-fable-9', registry);
    expect(r.source).toBe('registry');
    expect(r.pricing.input).toBe(7);
    expect(isPricingEstimated('claude-fable-9', registry)).toBe(false);
  });

  it('레지스트리도 날짜형을 접어서 찾는다', () => {
    const registry: ModelRegistry = {
      entries: [{ id: 'claude-fable-9', family: 'fable', contextWindow: 2_000_000, source: 'api' }],
      updatedAt: 0,
      sourceMix: 'api-merged',
    };
    expect(resolveModelContextLimit('claude-fable-9-20260901', registry).contextWindow).toBe(2_000_000);
  });

  it('얇은 껍데기가 같은 값을 준다 — 해소 순서는 한 벌뿐이다', () => {
    for (const id of ['claude-opus-5', 'claude-fable-9', 'claude-haiku-4-5-20251001', '<synthetic>']) {
      expect(getModelPricing(id), id).toEqual(resolveModelPricing(id).pricing);
      expect(getModelContextLimit(id), id).toBe(resolveModelContextLimit(id).contextWindow);
    }
  });
});

describe('추정 전파 — addCostTotals', () => {
  it('한쪽만 추정이어도 합계는 추정이다 (순서 무관)', () => {
    const known = { ...emptyCostTotals(), costUsd: 1 };
    const guess = { ...emptyCostTotals(), costUsd: 2, estimated: true };
    expect(addCostTotals(known, guess).estimated).toBe(true);
    expect(addCostTotals(guess, known).estimated).toBe(true);
  });

  it('둘 다 아니면 깃발을 만들지 않는다 — 빈 필드를 전선에 싣지 않는다', () => {
    expect(addCostTotals(emptyCostTotals(), emptyCostTotals()).estimated).toBeUndefined();
  });
});

describe('자리표시 모델 ID — `<synthetic>` 은 모델 이름이 아니다', () => {
  it('<…> 꼴·빈 값은 자리표시, 실제 ID 는 그대로', () => {
    expect(isPlaceholderModelId('<synthetic>')).toBe(true);
    expect(isPlaceholderModelId('  ')).toBe(true);
    expect(isPlaceholderModelId(undefined)).toBe(true);
    expect(isPlaceholderModelId('claude-opus-5-5')).toBe(false);
    expect(realModelName('<synthetic>')).toBeUndefined();
    expect(realModelName(42)).toBeUndefined();
    expect(realModelName('claude-opus-5-5')).toBe('claude-opus-5-5');
  });

  it('마지막 턴이 한도로 끊겨도 직전 실제 모델을 고른다', () => {
    expect(lastRealTurnModel([{ model: 'claude-opus-5' }, { model: '<synthetic>' }, {}])).toBe('claude-opus-5');
    expect(lastRealTurnModel([{ model: '<synthetic>' }])).toBeUndefined();
    expect(lastRealTurnModel([])).toBeUndefined();
  });
});
