import { describe, expect, it } from 'vitest';
import { DEFAULT_UI_LOCALE, SUPPORTED_UI_LOCALES, resolveOsUiLocale } from '@vibisual/shared';
import { resolveOsUiLocale as fromLeaf } from '@vibisual/shared/uiLocale';

/** §4 — 저장된 언어가 없을 때의 UI 언어. 본체·서버 기본값·동의 창·시작 화면이 이 함수 하나를 쓴다. */
describe('OS 언어 → UI 언어', () => {
  it('지원하는 언어는 적는 모양이 달라도 자기 자신이다', () => {
    for (const locale of SUPPORTED_UI_LOCALES) {
      expect(resolveOsUiLocale(locale), locale).toBe(locale);
      expect(resolveOsUiLocale(locale.toUpperCase()), locale).toBe(locale);
      expect(resolveOsUiLocale(`${locale.replace('-', '_')}.UTF-8`), locale).toBe(locale);
    }
  });

  it('지역은 가장 가까운 지원 언어로 접는다', () => {
    const cases: Array<[string, string]> = [
      ['ko-KR', 'ko'], ['en-GB', 'en'], ['fr-CA', 'fr'], ['de_AT', 'de'], ['ja-JP', 'ja'], ['hi-IN', 'hi'],
      ['zh-TW', 'zh-CN'], ['zh-Hant-HK', 'zh-CN'], ['zh', 'zh-CN'],
      ['pt', 'pt-BR'], ['pt-PT', 'pt-BR'],
      ['es-ES', 'es'], ['es-MX', 'es-419'], ['es-US', 'es-419'], ['es-Latn-AR', 'es-419'],
      ['ca_ES.UTF-8@valencia', 'en'],
    ];
    for (const [os, ui] of cases) expect(resolveOsUiLocale(os), os).toBe(ui);
  });

  it('지원하지 않거나 읽지 못한 값은 영어다', () => {
    for (const os of ['sw-KE', 'C', 'POSIX', '', '  ', null, undefined]) {
      expect(resolveOsUiLocale(os), String(os)).toBe(DEFAULT_UI_LOCALE);
    }
  });

  it('데스크톱 첫 묶음이 읽는 한 장짜리 입구도 같은 함수다', () => {
    expect(fromLeaf).toBe(resolveOsUiLocale);
  });
});
