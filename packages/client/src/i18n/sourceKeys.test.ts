/**
 * **코드가 부르는 글자 키가 영어 파일에 있다.** 없으면 화면에 `panel.a.b` 같은 내부 이름이나 코드에 적힌 `defaultValue`(한 언어)가 그대로 나온다.
 * 로케일끼리의 대조(`untranslatedCopy.test.ts`)는 이것을 못 잡는다 — en 에 없는 키는 열두 벌 모두에 없어 서로 일치한다.
 */
import { describe, it, expect } from 'vitest';
import { pluginLocaleResources } from '@vibisual/plugins/locales';
import enFile from './locales/en.json';
import { keyShapedLiterals, parseSource, translatorKeys } from './sourceKeys.testHelpers.js';

type Tree = Record<string, unknown>;

/** 같은 로케일 파일을 읽는 곳 전부 — 메모 패키지의 화면과, 키를 표로 든 shared 도 여기 문장을 쓴다. */
const sources = import.meta.glob<string>(
  ['../**/*.{ts,tsx}', '../../../{memo,plugins,shared}/src/**/*.{ts,tsx}', '!**/*.{test,testHelpers}.{ts,tsx}'],
  { query: '?raw', import: 'default', eager: true },
);

/** 화면이 쓰는 것과 같은 모양 — 플러그인 문장은 각 폴더의 `strings.ts` 가 `panel.plugins` 아래로 얹는다. */
const en: Tree = {
  ...enFile,
  panel: { ...enFile.panel, plugins: { ...enFile.panel.plugins, ...pluginLocaleResources('en') } },
};

function read(tree: Tree, key: string): unknown {
  return key.split('.').reduce<unknown>((node, part) => (node && typeof node === 'object' ? (node as Tree)[part] : undefined), tree);
}

/** i18next 는 `count` 를 받으면 `key_one`·`key_other` 를 먼저 찾는다. */
const PLURALS = ['_zero', '_one', '_two', '_few', '_many', '_other'];

function problemOf(tree: Tree, key: { text: string; open: boolean }): string | null {
  const { text, open } = key;
  if (text === '') return null;
  if (!open) {
    const value = read(tree, text);
    if (typeof value === 'string') return null;
    if (value !== undefined) return '글자가 아니라 묶음이다';
    if (PLURALS.some((suffix) => typeof read(tree, text + suffix) === 'string')) return null;
    const parts = text.split('.');
    const blocker = parts.slice(0, -1).findIndex((_, i) => typeof read(tree, parts.slice(0, i + 1).join('.')) === 'string');
    return blocker < 0 ? 'en 에 없다' : `\`${parts.slice(0, blocker + 1).join('.')}\` 가 이미 글자라 그 아래에 키를 둘 수 없다`;
  }
  const dot = text.lastIndexOf('.');
  if (dot < 0) return null;
  const group = read(tree, text.slice(0, dot));
  if (!group || typeof group !== 'object') return '앞머리가 en 의 묶음이 아니다';
  const rest = text.slice(dot + 1);
  return Object.keys(group).some((name) => name.startsWith(rest)) ? null : '앞머리로 시작하는 키가 en 에 없다';
}

const files = Object.entries(sources).map(([path, text]) => ({ path: path.replace(/^(\.\.\/)+/, ''), file: parseSource(path, text) }));

describe('코드가 부르는 키는 영어 파일에 있다', () => {
  it('판정이 실제로 잡는다 — 비면 나머지가 공짜로 통과한다', () => {
    const tree: Tree = { panel: { scale: 'Scale', list: { empty: 'None', item_one: '{{count}}', item_other: '{{count}}' } } };
    const sample = [
      "// t('panel.comment')",
      'const code = "t(\'panel.string\')";',
      "const P = 'panel.list';",
      'const label = (key: string): string => t(`panel.list.${key}`);',
      "t('panel.list.empty'); t(`${P}.empty`); t('panel.list.item', { count: 1 }); t(`panel.list.${kind}`); label('empty');",
      "t('panel.scale.search'); t('panel.list'); t('panel.gone', { defaultValue: '있던 글' }); label('gone'); t(`${P}.lost`); t(`panel.none.${kind}`);",
      "t(open ? 'panel.scale' : 'panel.closed');",
    ].join('\n');
    const caught = translatorKeys(parseSource('sample.tsx', sample))
      .flatMap((key) => (problemOf(tree, key) === null ? [] : [key.text]));
    expect(caught).toEqual([
      'panel.scale.search', 'panel.list', 'panel.gone', 'panel.list.gone', 'panel.list.lost', 'panel.none.', 'panel.closed',
    ]);
  });

  it('`t()` 가 부르는 글자 키가 전부 있다', () => {
    let calls = 0;
    const missing = files.flatMap(({ path, file }) => translatorKeys(file).flatMap((key) => {
      calls += 1;
      const problem = problemOf(en, key);
      return problem === null ? [] : [`${path}:${key.line} ${key.text}${key.open ? '…' : ''} — ${problem}`];
    }));
    expect(calls).toBeGreaterThan(5000);
    expect(missing, `en.json 에 키를 더하고 /i18n-sync 를 돌릴 것 (총 ${missing.length}개)`).toEqual([]);
  }, 60_000);

  it('표에 적힌 키(`labelKey` 등)도 전부 있다', () => {
    const roots = new Set(Object.keys(en));
    const missing = files.flatMap(({ path, file }) => keyShapedLiterals(file, roots).flatMap((key) => (
      read(en, key.text) !== undefined || problemOf(en, key) === null ? [] : [`${path}:${key.line} ${key.text}`]
    )));
    expect(missing).toEqual([]);
  }, 60_000);
});
