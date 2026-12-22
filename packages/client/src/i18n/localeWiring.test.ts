/**
 * §5.11 — **언어 배선이 제 짝을 물었는가.** 읽기 표의 파일과 언어가 어긋나도(`fr: () => import('./locales/de.json')`) 타입은 통과해 카드만 다른 언어로 뜬다.
 * 등록을 잊어도 그 언어 화면이 조용히 영어가 된다. 플러그인·호스트 검사는 둘을 잇는 이 줄을 못 본다.
 */
import { afterEach, beforeAll, beforeEach, describe, it, expect, vi } from 'vitest';
import { SUPPORTED_UI_LOCALES } from '@vibisual/shared';
import { pluginLocaleResources } from '@vibisual/plugins/locales';
import i18n, { restoreUiLocale } from './index.js';

/** 표가 가리킨 파일이 정말 그 언어 파일인지 견주는 원본. */
const FILES = import.meta.glob<Tree>('./locales/*.json', { import: 'default' });

const loadedAtStart = SUPPORTED_UI_LOCALES.filter((l) => i18n.hasResourceBundle(l, 'translation'));

type Tree = Record<string, unknown>;

function flatten(node: unknown, prefix = '', out: Record<string, string> = {}): Record<string, string> {
  if (!node || typeof node !== 'object') return out;
  for (const [k, v] of Object.entries(node as Tree)) {
    const key = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object') flatten(v, key, out);
    else if (typeof v === 'string') out[key] = v;
  }
  return out;
}

const bundleOf = (locale: string): Tree | undefined =>
  i18n.getResourceBundle(locale, 'translation') as Tree | undefined;

const cardStringsIn = (locale: string): Record<string, string> => {
  const panel = (bundleOf(locale)?.panel ?? {}) as Tree;
  return flatten(panel.plugins ?? {});
};

describe('언어 배선', () => {
  beforeAll(async () => { await i18n.loadLanguages([...SUPPORTED_UI_LOCALES]); });

  it('시작할 때는 영어만 실려 있다 — 나머지는 고를 때 읽는다(§9 (H))', () => {
    expect(loadedAtStart).toEqual(['en']);
  });

  it('지원 언어가 전부 등록돼 있다 — 빠진 언어를 고르면 화면이 통째로 영어가 된다', () => {
    const missing = SUPPORTED_UI_LOCALES.filter((l) => bundleOf(l) === undefined);
    expect(missing, `등록 안 된 언어: ${missing.join(', ')}`).toEqual([]);
  });

  it('번역 파일마다 고를 수 있는 언어가 있다 — 아무도 못 읽는 파일을 두지 않는다', () => {
    const names = Object.keys(FILES).map((f) => f.replace('./locales/', '').replace('.json', ''));
    expect(names.sort()).toEqual([...SUPPORTED_UI_LOCALES].sort());
  });

  for (const locale of SUPPORTED_UI_LOCALES) {
    it(`${locale} — 자기 번역 파일을 읽는다`, async () => {
      const file = flatten(await FILES[`./locales/${locale}.json`]?.());
      const wired = flatten(bundleOf(locale));
      const wrong = Object.entries(file).filter(([k, v]) => !k.startsWith('panel.plugins.') && wired[k] !== v);
      expect(wrong.slice(0, 5)).toEqual([]);
    });

    it(`${locale} — 카드 문자열이 그 언어 자신의 것이다(짝이 어긋나지 않았다)`, () => {
      const wired = cardStringsIn(locale);
      const own = flatten(pluginLocaleResources(locale));
      expect(Object.keys(own).length, `${locale} 의 카드 문자열이 비어 있다`).toBeGreaterThan(1000);

      const wrong = Object.entries(own).filter(([k, v]) => wired[k] !== v);
      // 어긋난 키를 몇 개만 보여 준다 — 배선이 통째로 어긋나면 목록이 1,000줄이 된다.
      expect(wrong.slice(0, 5), `${locale} 에 다른 언어의 카드 문자열이 실렸다 (총 ${wrong.length}개)`).toEqual([]);
    });
  }
});

describe('언어 바꾸기', () => {
  const kept = new Map<string, string>();
  beforeEach(() => {
    kept.clear();
    vi.stubGlobal('localStorage', {
      getItem: (key: string) => kept.get(key) ?? null,
      setItem: (key: string, value: string) => { kept.set(key, value); },
    });
  });
  afterEach(async () => {
    await i18n.changeLanguage('en');
    vi.unstubAllGlobals();
  });

  it('바꾸면 그 언어로 옮겨 가고, 다음 시작이 그 언어를 먼저 읽는다', async () => {
    await i18n.changeLanguage('ko');
    const korean = i18n.t('common.close');
    const remembered = kept.get('vibisual.uiLocale');
    expect(remembered).toBe('ko');
    await i18n.changeLanguage('en');
    kept.set('vibisual.uiLocale', remembered ?? '');
    await restoreUiLocale('ja-JP');
    expect(i18n.language).toBe('ko');
    expect(i18n.t('common.close')).toBe(korean);
  });

  it('영어를 쓰던 사람은 OS 언어가 달라도 영어로 시작한다', async () => {
    kept.set('vibisual.uiLocale', 'en');
    await restoreUiLocale('ko-KR');
    expect(i18n.language).toBe('en');
  });

  it('기억한 언어가 없거나 모르는 언어면 OS 언어로, 지원하지 않는 OS 언어면 영어로 시작한다', async () => {
    await restoreUiLocale('sw-KE');
    expect(i18n.language).toBe('en');
    await restoreUiLocale('');
    expect(i18n.language).toBe('en');
    await restoreUiLocale('pt-PT');
    expect(i18n.language).toBe('pt-BR');
    kept.set('vibisual.uiLocale', 'xx');
    await restoreUiLocale('ko-KR');
    expect(i18n.language).toBe('ko');
  });
});
