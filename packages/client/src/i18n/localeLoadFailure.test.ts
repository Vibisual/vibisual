/** §9 (H) — 고른 언어의 파일을 못 읽거나, 읽는 사이 다른 언어를 또 고른 경우. */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type I18nModule = typeof import('./index.js');

// 시험마다 모듈을 새로 읽는다 — 다른 시험과 함께 돌면 그 읽기만 몇 초다.
vi.setConfig({ testTimeout: 30_000 });

let reported: ReturnType<typeof vi.spyOn>;

async function freshModule(): Promise<I18nModule> {
  vi.resetModules();
  return import('./index.js');
}

beforeEach(() => { reported = vi.spyOn(console, 'error').mockImplementation(() => undefined); });

afterEach(() => {
  vi.doUnmock('./locales/hi.json');
  vi.doUnmock('./locales/ko.json');
  vi.unstubAllGlobals();
  reported.mockRestore();
});

describe('언어 파일을 못 읽었을 때', () => {
  it('영어 글자로 보이고 이유를 남긴다 — 빈 칸이나 키 이름이 뜨지 않는다', async () => {
    vi.doMock('./locales/hi.json', () => { throw new Error('offline'); });
    const { default: i18n } = await freshModule();
    const english = i18n.t('common.close');

    await i18n.changeLanguage('hi');

    expect(i18n.t('common.close')).toBe(english);
    expect(reported.mock.calls.some((c: unknown[]) => String(c[0]).includes('"hi"'))).toBe(true);
  });

  it('시작할 때도 창을 막지 않는다', async () => {
    vi.stubGlobal('localStorage', { getItem: () => 'hi', setItem: () => undefined });
    vi.doMock('./locales/hi.json', () => { throw new Error('offline'); });
    const { default: i18n, restoreUiLocale } = await freshModule();
    const english = i18n.t('common.close');

    await expect(restoreUiLocale()).resolves.toBeUndefined();
    expect(i18n.t('common.close')).toBe(english);
  });
});

describe('빠르게 두 번 바꿨을 때', () => {
  it('늦게 읽힌 앞 언어가 뒤에 고른 언어를 덮지 않는다', async () => {
    let releaseKorean = (): void => undefined;
    const slow = new Promise<void>((resolve) => { releaseKorean = resolve; });
    vi.doMock('./locales/ko.json', async (original) => {
      await slow;
      return original();
    });
    const { default: i18n } = await freshModule();

    const first = i18n.changeLanguage('ko');
    await i18n.changeLanguage('ja');
    expect(i18n.language).toBe('ja');
    const japanese = i18n.t('common.close');

    releaseKorean();
    await first;
    expect(i18n.language).toBe('ja');
    expect(i18n.t('common.close')).toBe(japanese);
  });
});
