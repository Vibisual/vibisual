import i18n from 'i18next';

/**
 * 화면에 적는 날짜·시각의 한 창구 — 화면 언어를 따른다. 인자 없는 `toLocaleString()` 은 OS 언어로, `'en-US'` 는 늘 영어로 나온다.
 * 파일 이름·로그·정렬 키처럼 기계가 읽는 날짜는 여기를 거치지 않는다. 되돌아가는 것은 `localeTime.test.ts` 가 막는다.
 */

/** `h23` — 옛 V8 은 `hour12: false` 를 h24 로 읽어 자정을 `24:00` 으로 찍는다. */
const CLOCK = { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' } as const;

const STYLES = {
  /** `14:05` — 어느 언어에서나 24시간제. */
  clock: CLOCK,
  /** `14:05:09`. */
  clockSeconds: { ...CLOCK, second: '2-digit' },
  /** 그 언어의 시계 — `2:05:09 PM` · `오후 2:05:09`. */
  time: { hour: 'numeric', minute: '2-digit', second: '2-digit' },
  /** `12/22/2026`. */
  date: { year: 'numeric', month: 'numeric', day: 'numeric' },
  /** `Dec 22` · `12월 22일`. */
  monthDay: { month: 'short', day: 'numeric' },
  /** `Dec 22, 2026`. */
  monthDayYear: { year: 'numeric', month: 'short', day: 'numeric' },
  /** `Dec 22, 14:05`. */
  monthDayClock: { month: 'short', day: 'numeric', ...CLOCK },
  /** `Dec 22, 2026, 14:05`. */
  monthDayYearClock: { year: 'numeric', month: 'short', day: 'numeric', ...CLOCK },
  /** `12/22, 14:05:09` — 촘촘한 이력 줄. */
  monthDayClockSeconds: { month: 'numeric', day: 'numeric', ...CLOCK, second: '2-digit' },
  /** `12/22/2026, 2:05:09 PM`. */
  dateTime: { year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', second: '2-digit' },
  /** 요일·초까지 — 툴팁. */
  full: { dateStyle: 'full', timeStyle: 'medium' },
} as const satisfies Record<string, Intl.DateTimeFormatOptions>;

export type LocaleTimeStyle = keyof typeof STYLES;

/** 못 알아듣는 태그에 `Intl` 은 `RangeError` 를 던진다 — 시각 하나 때문에 화면이 무너지지 않게 기본 로케일로 물러선다. */
export function safeLocale(locale: string): string | undefined {
  try {
    Intl.getCanonicalLocales(locale);
    return locale;
  } catch {
    return undefined;
  }
}

/** `Intl.DateTimeFormat` 은 짓기가 비싸다 — 언어·모양마다 한 벌만 짓고 붙든다. */
const formats = new Map<string, Intl.DateTimeFormat>();

/** 못 읽는 시각이면 빈 글자. `locale` 을 안 주면 지금 화면 언어다(언어가 바뀌면 `useTranslation` 이 다시 그린다). */
export function formatLocaleTime(at: number | string, style: LocaleTimeStyle, locale: string = i18n.language ?? 'en'): string {
  const date = new Date(at);
  if (Number.isNaN(date.getTime())) return '';
  const key = `${locale}|${style}`;
  let format = formats.get(key);
  if (!format) {
    format = new Intl.DateTimeFormat(safeLocale(locale), STYLES[style]);
    formats.set(key, format);
  }
  return format.format(date);
}
