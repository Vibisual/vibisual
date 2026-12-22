import type { UiLocale } from './types.js';

// 값 import 를 두지 않는다 — 데스크톱의 첫 묶음(시작 화면·동의 창)이 `@vibisual/shared/uiLocale` 로 이 파일만 읽는다.

/** 지원 UI 로케일 목록 — 메뉴 표시 순서와 동일 (Claude 공식 언어 스위처 기준) */
export const SUPPORTED_UI_LOCALES: readonly UiLocale[] = [
  'en',
  'fr',
  'de',
  'hi',
  'id',
  'it',
  'ja',
  'ko',
  'pt-BR',
  'es-419',
  'es',
  'zh-CN',
];

/** 저장된 언어도, 지원하는 OS 언어도 없을 때의 UI 언어. */
export const DEFAULT_UI_LOCALE: UiLocale = 'en';

const LATIN_AMERICAN_SPANISH_REGIONS: ReadonlySet<string> = new Set([
  '419', 'ar', 'bo', 'br', 'bz', 'cl', 'co', 'cr', 'cu', 'do', 'ec', 'gt',
  'hn', 'mx', 'ni', 'pa', 'pe', 'pr', 'py', 'sv', 'us', 'uy', 've',
]);

/**
 * OS·브라우저가 준 로케일(`ko-KR`·`pt_BR.UTF-8`·`es-Latn-MX`)을 가장 가까운 지원 언어로 접는다. 없으면 영어(§4 언어 기본값).
 * 저장된 언어가 없을 때만 부른다 — 사용자가 고른 값은 늘 이긴다.
 */
export function resolveOsUiLocale(osLocale: string | null | undefined): UiLocale {
  const normalized = (osLocale ?? '').trim().replace(/_/g, '-').replace(/[.@].*$/, '').toLowerCase();
  const exact = SUPPORTED_UI_LOCALES.find((supported) => supported.toLowerCase() === normalized);
  if (exact) return exact;

  const [language, ...subtags] = normalized.split('-');
  if (language === 'zh') return 'zh-CN';
  if (language === 'pt') return 'pt-BR';
  if (language === 'es') {
    // 문자 표기가 지역보다 앞에 올 수 있다(es-Latn-MX).
    const region = subtags.find((subtag) => /^[a-z]{2}$|^\d{3}$/.test(subtag));
    return region && LATIN_AMERICAN_SPANISH_REGIONS.has(region) ? 'es-419' : 'es';
  }
  return SUPPORTED_UI_LOCALES.find((supported) => supported === language) ?? DEFAULT_UI_LOCALE;
}
