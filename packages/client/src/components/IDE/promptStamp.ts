/**
 * promptStamp — 내 명령 말풍선의 "언제 보냈나". 오늘도 `오늘 14:32` 처럼 날짜를 숨기지 않는다. 문구는 `Intl.RelativeTimeFormat`·`Intl.DateTimeFormat` 이 낸다(새 i18n 키 ❌).
 * ⚠ 하루 차이는 달력 차 — 24시간으로 나누지 않고 자정 기준 날짜를 뺀다(23:59 글을 00:01 에 보면 "어제", 서머타임에도 같다).
 * ⚠ 정렬용 `timestamp`(§5.5 #17-18 ⑥, 대기 중이면 MAX_SAFE_INTEGER → 서기 275760년)가 아니라 보낸 시각(`QueuedCommand.timestamp`)을 받는다.
 * 날짜·시각 모양은 `utils/localeTime.ts` 가 낸다. 결과는 캐시하지 않는다(자정을 넘겨도 `오늘` 이 남는다).
 */

import { formatLocaleTime, safeLocale } from '../../utils/localeTime.js';

/** 말풍선 머리에 붙는 시각 표기 한 벌. */
export interface PromptStamp {
  /** 늘 보이는 짧은 표기 — `오늘 14:32` / `어제 09:07` / `9월 2일 14:32`. */
  text: string;
  /** 호버 툴팁 — 요일·초까지 있는 로케일 전체 표기. */
  title: string;
  /** `<time dateTime>` 에 넣을 기계 판독용 값. */
  iso: string;
  /** 오늘이 아닌가 — 날짜가 붙은 표기는 되감을 때 눈에 걸리도록 한 단계 굵게 그린다. */
  aged: boolean;
}

const DAY_MS = 86_400_000;

/** `Date` 로 못 만드는 값(대기 꼬리 표식·0·NaN)을 여기서 걸러 낸다. */
function toValidDate(at: number | undefined): Date | null {
  if (at === undefined || !Number.isFinite(at) || at <= 0) return null;
  const d = new Date(at);
  return Number.isNaN(d.getTime()) ? null : d;
}

/**
 * 자정 기준 며칠 차이인가(`0` = 오늘, `1` = 어제). 하루가 23/25시간인 날이 있어 `Math.round` 로 접는다.
 */
export function calendarDayDiff(at: Date, now: Date): number {
  const a = new Date(at.getFullYear(), at.getMonth(), at.getDate()).getTime();
  const b = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((b - a) / DAY_MS);
}

/** 로케일별로 한 번 짓고 붙든다(비싸다). */
const relCache = new Map<string, Intl.RelativeTimeFormat>();

/** `0` → "오늘", `-1` → "어제". `numeric: 'auto'` 라야 "0일 전"이 아니라 낱말이 나온다. */
function relativeDayWord(locale: string, days: 0 | -1): string {
  let format = relCache.get(locale);
  if (!format) {
    format = new Intl.RelativeTimeFormat(safeLocale(locale), { numeric: 'auto' });
    relCache.set(locale, format);
  }
  return format.format(days, 'day');
}

/**
 * 보낸 시각 → 말풍선 표기, 못 읽으면 `null`.
 * @param at 보낸 시각(ms) — 정렬용 anchor 가 아니라 큐 투입 시각.
 * @param now 비교 기준(테스트에서 고정).
 */
export function formatPromptStamp(at: number | undefined, locale: string, now: number = Date.now()): PromptStamp | null {
  const d = toValidDate(at);
  if (!d) return null;
  const ref = new Date(now);
  const ms = d.getTime();

  const time = formatLocaleTime(ms, 'clock', locale);
  const title = formatLocaleTime(ms, 'full', locale);
  const iso = d.toISOString();
  const days = calendarDayDiff(d, ref);

  if (days === 0) return { text: `${relativeDayWord(locale, 0)} ${time}`, title, iso, aged: false };
  if (days === 1) return { text: `${relativeDayWord(locale, -1)} ${time}`, title, iso, aged: true };
  // 그 밖(과거의 다른 날 · 시계가 앞선 미래)은 전부 날짜를 적는다 — 해가 다르면 연도까지.
  const date = formatLocaleTime(ms, d.getFullYear() === ref.getFullYear() ? 'monthDay' : 'monthDayYear', locale);
  return { text: `${date} ${time}`, title, iso, aged: true };
}

/** 스트림 한 항목의 오른쪽 끝 시각 한 벌. */
export interface StreamClock {
  /** 늘 보이는 `시:분`(24시간제) — `10:52`. */
  text: string;
  /** 호버 툴팁 — 요일·초까지 있는 로케일 전체 표기. */
  title: string;
  /** `<time dateTime>` 에 넣을 기계 판독용 값. */
  iso: string;
}

/** §5.5 #17-39 ⑫ — 그 일을 한 시각. 말풍선과 달리 `오늘`·날짜를 붙이지 않는다(턴의 말풍선이 이미 말한다). 못 읽으면 `null`. */
export function formatStreamClock(at: number | undefined, locale: string): StreamClock | null {
  const d = toValidDate(at);
  if (!d) return null;
  return { text: formatLocaleTime(d.getTime(), 'clock', locale), title: formatLocaleTime(d.getTime(), 'full', locale), iso: d.toISOString() };
}
