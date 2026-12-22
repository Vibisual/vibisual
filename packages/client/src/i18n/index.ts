import i18n from 'i18next';
import type { BackendModule } from 'i18next';
import { initReactI18next } from 'react-i18next';
import { DEFAULT_UI_LOCALE, SUPPORTED_UI_LOCALES, resolveOsUiLocale } from '@vibisual/shared';
import type { UiLocale } from '@vibisual/shared';
import { pluginLocaleResources } from '@vibisual/plugins/locales';
import en from './locales/en.json';

type LocaleTree = Record<string, unknown>;

/**
 * §9 (H) — 화면이 쓰는 언어만 읽는다. 열두 벌(약 7MB)을 한 번들에 넣으면 창을 띄울 때마다 안 쓰는 언어까지 전부 해석한다.
 * 영어는 빠진 키의 대신이라 늘 함께 싣는다. 새 언어는 여기 한 줄이다 — 빠지면 타입이 막는다.
 */
const LOCALE_LOADERS: Record<Exclude<UiLocale, 'en'>, () => Promise<{ default: LocaleTree }>> = {
  ko: () => import('./locales/ko.json'),
  ja: () => import('./locales/ja.json'),
  'zh-CN': () => import('./locales/zh-CN.json'),
  es: () => import('./locales/es.json'),
  'es-419': () => import('./locales/es-419.json'),
  fr: () => import('./locales/fr.json'),
  de: () => import('./locales/de.json'),
  hi: () => import('./locales/hi.json'),
  id: () => import('./locales/id.json'),
  it: () => import('./locales/it.json'),
  'pt-BR': () => import('./locales/pt-BR.json'),
};

/** §5.11 — 플러그인 문자열의 정본은 **플러그인 폴더 안**(각 `strings.ts` — 폴더를 복사하면 함께 간다). 여기서는 `panel.plugins` 아래로 합치기만 한다. */
function withPlugins(base: Record<string, unknown>, locale: string): Record<string, unknown> {
  const panel = (base.panel ?? {}) as Record<string, unknown>;
  const plugins = (panel.plugins ?? {}) as Record<string, unknown>;
  return {
    ...base,
    // 호스트 창 뼈대(title·category·검색 …)는 여전히 로케일 파일에 있고, 카드 문자열만 얹는다.
    panel: { ...panel, plugins: { ...plugins, ...pluginLocaleResources(locale) } },
  };
}

const localeBackend: BackendModule = {
  type: 'backend',
  init: () => { /* 읽는 길이 위 표 하나라 받을 설정이 없다 */ },
  read: (language, _namespace, callback) => {
    const load = (LOCALE_LOADERS as Partial<Record<string, () => Promise<{ default: LocaleTree }>>>)[language];
    if (!load) {
      callback(new Error(`no locale file: ${language}`), null);
      return;
    }
    load().then(
      (file) => callback(null, withPlugins(file.default, language)),
      (err: unknown) => {
        // 폰은 끊긴 채로 언어를 고를 수 있다. `true` 는 다시 읽으라는 뜻이고, 끝내 못 읽으면 영어 글자로 보인다.
        console.error(`[i18n] could not load the "${language}" text`, err);
        callback(err instanceof Error ? err : new Error(String(err)), true);
      },
    );
  },
};

void i18n.use(localeBackend).use(initReactI18next).init({
  resources: { en: { translation: withPlugins(en, 'en') } },
  // 영어만 실린 채 시작하고 나머지는 `localeBackend` 가 고를 때 읽는다. `changeLanguage` 는 다 읽은 뒤에 바뀐다.
  partialBundledLanguages: true,
  // 첫 칠이 이 읽기를 기다린다 — 기본값(다섯 번, 약 11초)이면 읽지 못할 때 빈 창이 그만큼 남는다.
  maxRetries: 2,
  retryTimeout: 300,
  supportedLngs: [...SUPPORTED_UI_LOCALES],
  lng: DEFAULT_UI_LOCALE,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  returnEmptyString: false,
  react: { useSuspense: false },
});

/** 지난번에 쓴 언어 — 첫 칠 전에 그 언어를 읽어 두는 표시용 캐시다. 권위는 서버 저장값이고 스냅샷이 오면 그쪽을 따른다. */
const LAST_LOCALE_KEY = 'vibisual.uiLocale';

function rememberLocale(locale: string): void {
  try { globalThis.localStorage?.setItem(LAST_LOCALE_KEY, locale); } catch { /* 저장소가 막힌 창 — 다음에 영어로 시작할 뿐이다 */ }
}

/**
 * 첫 렌더 전에 부른다 — 지난번 언어를 읽어 두면 영어가 한 번 비쳤다 바뀌지 않는다. 못 읽으면 영어로 시작한다.
 * 지난번이 없으면(첫 실행) OS 언어다(§4) — 서버의 기본값·동의 창·시작 화면과 같은 함수라 스냅샷이 와도 뒤집히지 않는다.
 */
export async function restoreUiLocale(osLocale: string | undefined = globalThis.navigator?.language): Promise<void> {
  let last: string | null = null;
  try { last = globalThis.localStorage?.getItem(LAST_LOCALE_KEY) ?? null; } catch { /* 위와 같다 */ }
  const start = (SUPPORTED_UI_LOCALES as readonly string[]).includes(last ?? '') ? last! : resolveOsUiLocale(osLocale);
  if (start === i18n.language) return;
  try { await i18n.changeLanguage(start); } catch { /* 영어로 시작한다 */ }
}

/**
 * §5.5 #17-22 ⑤-3 — **`<html lang>` 은 UI 언어를 따라간다** — CSS `:lang()` 폴백 글꼴 차례(한자 통합)·Chromium 의 OS 글꼴 찾기·스크린리더가 읽는다.
 * `languageChanged` 에 건다(`changeUiLocale` ❌) — 서버 설정 복원 등 다른 길로 바뀌어도 따라오게.
 */
function syncDocumentLang(locale: string): void {
  if (typeof document === 'undefined') return;
  document.documentElement.lang = locale;
}

i18n.on('languageChanged', syncDocumentLang);
i18n.on('languageChanged', rememberLocale);
syncDocumentLang(i18n.language || DEFAULT_UI_LOCALE);

export function changeUiLocale(locale: UiLocale): void {
  if (!SUPPORTED_UI_LOCALES.includes(locale)) return;
  void i18n.changeLanguage(locale);
}

export default i18n;
