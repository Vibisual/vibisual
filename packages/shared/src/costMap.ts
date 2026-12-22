/** 비용·토큰 지도의 집계 축과 색(§5.21). */
import type { CostPeriod, CostTotals, CostPeriodTotals } from './types.js';

// ─── §5.21 — 비용·토큰 지도 (Cost Map) ───

/** 지도 스윕 주기(ms). 훅 이벤트마다 재파싱하지 마라(전수 재파싱이 프리즈를 부른다) — 활성 세션만, mtime·size 가 그대로면 열지도 않는다. */
export const COST_MAP_SWEEP_INTERVAL_MS = 20_000;

/**
 * 이 시간보다 오래 조용한 세션은 스윕에서 건너뛴다 — 이미 원장에 있는 세션은 값이 변할 수 없다.
 * (원장에 아직 없는 세션은 조용하더라도 한 번은 읽는다.)
 */
export const COST_MAP_ACTIVE_WINDOW_MS = 24 * 60 * 60 * 1000;

/** 세션 원장 상한(키 개수 캡 — §9). 넘치면 오래된 순으로 빠지고 그 몫은 `retired` 로 접힌다. */
export const COST_MAP_SESSIONS_MAX = 400;

/** 에이전트 합계 상한(키 개수 캡). 비용 내림차순으로 남긴다. */
export const COST_MAP_AGENTS_MAX = 200;

/** 날짜 버킷 보관 일수(키 개수 캡). 최신 순으로 남긴다. */
export const COST_MAP_DAYS_MAX = 180;

/** 툴팁에 이름을 대 줄 단가 미상 모델 수 상한(§9) — 길면 소음이다. */
export const COST_MAP_UNSEEDED_MODELS_MAX = 8;

/** 이 금액을 넘으면 배지·표가 경고 색으로 바뀐다(USD). */
export const COST_WARN_USD = 5;

/** 이 금액을 넘으면 위험 색(USD). */
export const COST_DANGER_USD = 20;

/** 팝업 기간 탭 순서. */
export const COST_PERIODS: readonly CostPeriod[] = ['today', 'week', 'month', 'all'] as const;

/** 0 으로 채운 합계 한 벌(새 객체 — 공유 참조를 돌려주지 않는다). */
export function emptyCostTotals(): CostTotals {
  return { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, cacheCreateTokens: 0, costUsd: 0 };
}

/** 합계 둘을 더한 **새** 객체. 어느 쪽도 변형하지 않는다. */
export function addCostTotals(a: CostTotals, b: CostTotals): CostTotals {
  return {
    inputTokens: a.inputTokens + b.inputTokens,
    outputTokens: a.outputTokens + b.outputTokens,
    cacheReadTokens: a.cacheReadTokens + b.cacheReadTokens,
    cacheCreateTokens: a.cacheCreateTokens + b.cacheCreateTokens,
    costUsd: a.costUsd + b.costUsd,
    // 추정은 **전염된다** — 한쪽이라도 단가 미상의 몫을 담고 있으면 합계도 추정이다.
    // 접는 자리(날짜·기간·에이전트·프로젝트)가 전부 이 함수를 지나므로 여기서 한 번만 OR 한다.
    ...(a.estimated || b.estimated ? { estimated: true } : {}),
  };
}

/** 합계의 토큰 총량(4종 합) — 표에서 "토큰" 한 칸에 쓰는 값. */
export function costTokenTotal(t: CostTotals): number {
  return t.inputTokens + t.outputTokens + t.cacheReadTokens + t.cacheCreateTokens;
}

/** 이 합계가 실제로 무언가를 담고 있는가(토큰이든 비용이든). */
export function hasCostActivity(t: CostTotals): boolean {
  return costTokenTotal(t) > 0 || t.costUsd > 0;
}

/**
 * epoch ms → **로컬** 날짜 키(`YYYY-MM-DD`).
 * UTC 로 접으면 사용자가 보는 달력과 하루가 어긋난다(밤에 돌린 세션이 내일로 넘어감).
 */
export function costDayKey(ts: number): string {
  const d = new Date(ts);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/**
 * 기간의 시작 시각(epoch ms). 주는 **월요일 시작**, 달은 1일 0시.
 * `all` 은 0(=전부).
 */
export function costPeriodStart(period: CostPeriod, now: number): number {
  if (period === 'all') return 0;
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  if (period === 'today') return d.getTime();
  if (period === 'week') {
    // getDay(): 0=일요일 → 월요일 기준으로 되돌리려면 (day+6)%7 일만큼 뺀다.
    const back = (d.getDay() + 6) % 7;
    d.setDate(d.getDate() - back);
    return d.getTime();
  }
  d.setDate(1);
  return d.getTime();
}

/** 날짜 키가 그 기간 안인가. 키 자체가 로컬 날짜라 시작일 키와 문자열 비교로 충분하다. */
export function isCostDayInPeriod(date: string, period: CostPeriod, now: number): boolean {
  if (period === 'all') return true;
  return date >= costDayKey(costPeriodStart(period, now));
}

/** 날짜 버킷들에서 한 기간의 합을 접는다. */
export function sumCostDays(
  days: readonly (CostTotals & { date: string })[],
  period: CostPeriod,
  now: number,
): CostTotals {
  let acc = emptyCostTotals();
  for (const d of days) {
    if (!isCostDayInPeriod(d.date, period, now)) continue;
    acc = addCostTotals(acc, d);
  }
  return acc;
}

/** 기간 프리셋 4종을 한 번에 접는다. */
export function buildCostPeriodTotals(
  days: readonly (CostTotals & { date: string })[],
  now: number,
): CostPeriodTotals {
  return {
    today: sumCostDays(days, 'today', now),
    week: sumCostDays(days, 'week', now),
    month: sumCostDays(days, 'month', now),
    all: sumCostDays(days, 'all', now),
  };
}

/** §5.21 — 금액 색조. 배지와 표가 같은 함수를 통과해야 같은 금액이 두 화면에서 같은 색이 된다. */
export type CostTone = 'none' | 'normal' | 'warn' | 'danger';

/**
 * 금액 → 색조. `measured:false`(턴을 못 읽음)는 `none` 이고 화면은 0 이 아니라 "측정 없음"을 쓴다.
 */
export function costTone(costUsd: number | undefined, measured = true): CostTone {
  if (!measured || costUsd === undefined) return 'none';
  if (costUsd >= COST_DANGER_USD) return 'danger';
  if (costUsd >= COST_WARN_USD) return 'warn';
  return 'normal';
}

/**
 * 금액 표기. 아주 작은 값이 `$0.00` 으로 뭉개지지 않게 1센트 미만은 소수 3자리까지 쓴다.
 * 표시 전용 — 계산에 되먹이지 않는다.
 */
export function formatCostUsd(costUsd: number): string {
  if (costUsd > 0 && costUsd < 0.01) return `$${costUsd.toFixed(3)}`;
  if (costUsd >= 1000) return `$${Math.round(costUsd).toLocaleString('en-US')}`;
  return `$${costUsd.toFixed(2)}`;
}

/** 토큰 수 표기(1.2M / 34.5K / 812). 표 칸이 좁아 자리수를 고정한다. */
export function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${(tokens / 1_000).toFixed(1)}K`;
  return String(Math.round(tokens));
}
