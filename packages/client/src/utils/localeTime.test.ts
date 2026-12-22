import { afterEach, describe, expect, it } from 'vitest';
import i18n from 'i18next';
import { SUPPORTED_UI_LOCALES } from '@vibisual/shared';
import ts from 'typescript';

import { parseSource } from '../i18n/sourceKeys.testHelpers.js';
import { formatLocaleTime, safeLocale, type LocaleTimeStyle } from './localeTime.js';

const AFTERNOON = new Date(2026, 11, 22, 14, 5, 9).getTime();
const MIDNIGHT = new Date(2026, 11, 22, 0, 3, 0).getTime();
const STYLES: readonly LocaleTimeStyle[] = [
  'clock', 'clockSeconds', 'time', 'date', 'monthDay', 'monthDayYear', 'monthDayClock', 'monthDayYearClock', 'monthDayClockSeconds', 'dateTime', 'full',
];

describe('formatLocaleTime — 화면 언어로 적는다', () => {
  const before = i18n.language;
  afterEach(() => { i18n.language = before; });

  it('같은 시각이 언어마다 그 언어의 모양으로 나온다', () => {
    expect(formatLocaleTime(AFTERNOON, 'monthDay', 'en')).toBe('Dec 22');
    expect(formatLocaleTime(AFTERNOON, 'monthDay', 'ko')).toBe('12월 22일');
    expect(formatLocaleTime(AFTERNOON, 'monthDay', 'ja')).toBe('12月22日');
    expect(formatLocaleTime(AFTERNOON, 'monthDay', 'de')).toBe('22. Dez.');
    expect(formatLocaleTime(AFTERNOON, 'monthDayYear', 'fr')).toBe('22 déc. 2026');
  });

  it('언어를 안 주면 지금 화면 언어를 따르고, 바꾸면 다음 줄부터 바뀐다', () => {
    i18n.language = 'ko';
    expect(formatLocaleTime(AFTERNOON, 'monthDay')).toBe('12월 22일');
    i18n.language = 'en';
    expect(formatLocaleTime(AFTERNOON, 'monthDay')).toBe('Dec 22');
  });

  it('`clock` 은 어느 언어에서나 24시간제고 자정은 `24` 가 아니라 `00` 이다', () => {
    for (const locale of SUPPORTED_UI_LOCALES) {
      expect(formatLocaleTime(AFTERNOON, 'clock', locale), locale).toMatch(/14.05/);
      expect(formatLocaleTime(MIDNIGHT, 'clock', locale), locale).toMatch(/00.03/);
    }
  });

  it('지원하는 언어 전부에서 모든 모양이 글자를 낸다', () => {
    for (const locale of SUPPORTED_UI_LOCALES) {
      for (const style of STYLES) expect(formatLocaleTime(AFTERNOON, style, locale), `${locale} ${style}`).not.toBe('');
    }
  });

  it('ISO 글자도 받고, 못 읽는 시각은 `Invalid Date` 대신 빈 글자다', () => {
    expect(formatLocaleTime(new Date(AFTERNOON).toISOString(), 'monthDay', 'en')).toBe('Dec 22');
    expect(formatLocaleTime('어제', 'monthDay', 'en')).toBe('');
    expect(formatLocaleTime(Number.NaN, 'clock', 'en')).toBe('');
  });

  it('못 알아듣는 언어 태그에도 던지지 않는다', () => {
    expect(safeLocale('not a tag')).toBeUndefined();
    expect(safeLocale('pt-BR')).toBe('pt-BR');
    expect(() => formatLocaleTime(AFTERNOON, 'monthDayClock', 'not a tag')).not.toThrow();
  });
});

const sources = import.meta.glob<string>(
  ['../**/*.{ts,tsx}', '../../../{memo,plugins}/src/**/*.{ts,tsx}', '!**/*.{test,testHelpers}.{ts,tsx}'],
  { query: '?raw', import: 'default', eager: true },
);

/** 언어 자리가 비었거나(OS 언어) 글자로 박혔나(늘 그 언어). 변수를 넘긴 것은 화면 언어를 넘긴 것으로 본다. */
function fixedLocale(args: readonly ts.Expression[] | undefined): boolean {
  const first = args?.[0];
  if (!first) return true;
  if (ts.isArrayLiteralExpression(first)) return first.elements.length === 0 || first.elements.every((e) => fixedLocale([e]));
  return ts.isStringLiteralLike(first) || (ts.isIdentifier(first) && first.text === 'undefined');
}

/** 화면 언어를 안 따르는 날짜 표기 자리의 줄 번호. */
function strayDates(source: ts.SourceFile): number[] {
  const lines: number[] = [];
  const visit = (node: ts.Node): void => {
    let stray = false;
    if (ts.isNewExpression(node) || ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.getText(source) === 'Intl.DateTimeFormat') {
        // `resolvedOptions()` 는 시간대를 묻는 자리라 표기가 아니다.
        const parent = node.parent;
        stray = fixedLocale(node.arguments) && !(ts.isPropertyAccessExpression(parent) && parent.name.text === 'resolvedOptions');
      } else if (ts.isPropertyAccessExpression(callee)) {
        const { name, expression } = callee;
        const onDate = ts.isNewExpression(expression) && expression.expression.getText(source) === 'Date';
        stray = (name.text === 'toLocaleTimeString' || name.text === 'toLocaleDateString' || (name.text === 'toLocaleString' && onDate))
          && fixedLocale(node.arguments);
      }
    }
    if (stray) lines.push(source.getLineAndCharacterOfPosition(node.getStart(source)).line + 1);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return lines;
}

/** 화면이 아닌 곳 — 앞에 까닭을 적는다. */
const MACHINE_READ: readonly string[] = [
  // 로그 줄 앞의 시각 — 개발용 로그 창이라 로그 파일과 같은 모양이어야 맞대어 읽는다.
  '../components/Panel/ServerLogPopup.tsx',
  '../components/Panel/IframeServerLogsPopup.tsx',
  '../components/Panel/DebugPanel.tsx',
];

describe('날짜 표기는 `formatLocaleTime` 을 거친다', () => {
  it('판정 — 언어 자리가 비었거나 글자로 박힌 것만 잡는다', () => {
    const lines = (code: string): number[] => strayDates(parseSource('a.tsx', code));
    expect(lines('new Date(at).toLocaleTimeString()')).toEqual([1]);
    expect(lines("d.toLocaleDateString('en-US', {})")).toEqual([1]);
    expect(lines('d.toLocaleTimeString([], {})\nd.toLocaleTimeString(undefined, {})')).toEqual([1, 2]);
    expect(lines('new Date(at).toLocaleString()\nnew Intl.DateTimeFormat(undefined, {}).format(d)')).toEqual([1, 2]);
    expect(lines('d.toLocaleTimeString(locale)\ncount.toLocaleString()\nIntl.DateTimeFormat().resolvedOptions().timeZone')).toEqual([]);
    expect(lines("// d.toLocaleTimeString()\nconst s = 'd.toLocaleTimeString()'")).toEqual([]);
  });

  it('화면 코드에 언어를 안 따르는 날짜 표기가 없다', () => {
    const paths = Object.keys(sources).filter((path) => !path.endsWith('/localeTime.ts') && !MACHINE_READ.includes(path));
    expect(paths.length).toBeGreaterThan(1000);
    const strays = paths.flatMap((path) => (
      /toLocale(Time|Date)?String|DateTimeFormat/.test(sources[path]!) ? strayDates(parseSource(path, sources[path]!)).map((line) => `${path}:${line}`) : []
    ));
    expect(strays, '`utils/localeTime.ts` 의 `formatLocaleTime` 으로 바꿀 것').toEqual([]);
  }, 60_000);
});
