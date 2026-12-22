import { describe, expect, it } from 'vitest';
import { COMMAND_IDS, resolveKeymap, type CommandId } from '@vibisual/shared';

import { rankEntries } from '../Palette/paletteModel.js';
import { commandLines, headingOf, PALETTE_GROUPS, PALETTE_SELF, placeLine, reasonScope, type CommandLine, type Translate } from './commandPaletteModel.js';

const LOCALES = import.meta.glob('../../i18n/locales/*.json', { eager: true, import: 'default' }) as Record<string, unknown>;

function translator(locale: string): Translate {
  const bundle = LOCALES[`../../i18n/locales/${locale}.json`];
  return (key, options) => {
    const hit = key.split('.').reduce<unknown>((node, k) => (node && typeof node === 'object' ? (node as Record<string, unknown>)[k] : undefined), bundle);
    return typeof hit === 'string' ? hit : String(options?.['defaultValue'] ?? key);
  };
}

const EVERY = new Set(COMMAND_IDS);
const linesIn = (locale: string, runnable: ReadonlySet<CommandId> = EVERY, resolved = resolveKeymap({}, 'win32')): CommandLine[] =>
  commandLines({ t: translator(locale), tEn: translator('en'), runnable, resolved });
const search = (lines: readonly CommandLine[], query: string, recent: readonly string[] = []) =>
  rankEntries(lines, query, { recent, groupOrder: PALETTE_GROUPS, enabledFirst: true });

describe('명령 줄 — 정본은 등록부 (§5.4 #43 (A))', () => {
  it('등록된 명령 전부가 한 줄씩 서고, 빠지는 것은 이 판을 여는 명령 하나뿐이다', () => {
    expect(linesIn('ko').map((l) => l.command)).toEqual(COMMAND_IDS.filter((id) => id !== PALETTE_SELF));
  });

  it('12개 언어 모두에서 그 언어의 이름으로도 영문 이름으로도 찾힌다', () => {
    const locales = Object.keys(LOCALES).map((p) => p.replace(/^.*\/|\.json$/g, ''));
    expect(locales.length).toBe(12);
    const english = new Map(linesIn('en').map((l) => [l.command, l.name]));
    for (const locale of locales) {
      const lines = linesIn(locale);
      for (const line of lines) {
        expect(search(lines, line.name).some((r) => r.command === line.command), `${locale} ${line.name}`).toBe(true);
        expect(search(lines, english.get(line.command) as string).some((r) => r.command === line.command), `${locale} ← en ${line.command}`).toBe(true);
      }
    }
  });

  it('한글은 치는 도중에도, 첫소리만으로도 찾힌다', () => {
    const lines = linesIn('ko');
    const target = lines.find((l) => l.command === 'canvas.createAgent')!;
    expect(target.name).toBe('에이전트 만들기');
    for (const typed of ['에이저', '에이전트 만', '에이전트만들기', 'ㅇㅇㅈㅌ']) {
      expect(search(lines, typed).some((r) => r.command === target.command), typed).toBe(true);
    }
  });

  it('단축키 표기로도 찾히고, 해제한 명령은 키 없이 선다', () => {
    const lines = linesIn('en', EVERY, resolveKeymap({ 'canvas.copy': null }, 'win32'));
    // 표기는 도는 OS 를 따른다(Windows·Linux `Ctrl+Shift+A`, mac `⌘⇧A`).
    const create = lines.find((l) => l.command === 'canvas.createAgent')!;
    expect(create.keys).not.toBe('');
    expect(search(lines, create.keys.toLowerCase()).some((r) => r.command === create.command)).toBe(true);
    expect(lines.find((l) => l.command === 'canvas.copy')?.keys).toBe('');
  });

  it('숫자를 고르는 명령만 두 번째 단계를 갖는다', () => {
    const withDigits = linesIn('en').filter((l) => l.digits !== null).map((l) => l.command);
    expect(withDigits).toEqual(['bookmark.assign', 'bookmark.jump', 'ide.tabNth', 'board.lane']);
  });
});

describe('지금 못 쓰는 명령 (§5.4 #43 (C))', () => {
  const lines = linesIn('en', new Set<CommandId>(['canvas.paste']));

  it('흐리게 맨 뒤에 서고 그 범위의 설명이 이유가 된다', () => {
    const ranked = search(lines, '');
    expect(ranked[0]?.command).toBe('canvas.paste');
    expect(ranked.slice(1).every((l) => !l.enabled && l.group === 'unavailable')).toBe(true);
    expect(lines.find((l) => l.command === 'terminal.paste')?.detail).toBe('Works in the terminal.');
    expect(lines.find((l) => l.command === 'canvas.copy')?.detail).toBe('Works on the bubble map.');
  });

  it('검색해도 쓸 수 있는 것이 먼저다 — 이름이 더 잘 맞아도', () => {
    const ranked = search(lines, 'paste');
    expect(ranked.map((l) => l.command)).toEqual(['canvas.paste', 'terminal.paste', 'terminal.pasteAlt']);
  });

  it('어디서나 듣는 명령은 "어디서나 작동합니다" 대신 이 창에 없다고 말한다 — IDE 의 것은 IDE 창을 가리킨다', () => {
    expect(lines.find((l) => l.command === 'bookmark.jump')?.detail).toBe("Can't be used in this window.");
    expect(reasonScope('ide.find')).toBe('ide');
    expect(lines.find((l) => l.command === 'ide.find')?.detail).toBe('Works while an IDE window is in front.');
  });
});

describe('순서와 묶음 제목', () => {
  it('빈 칸이면 최근에 쓴 것이 맨 위에 쓴 차례로 선다. 지금 못 쓰는 것은 최근이어도 올리지 않는다', () => {
    const lines = linesIn('en', new Set<CommandId>(['canvas.paste', 'canvas.copy']));
    const ranked = search(lines, '', ['cmd:canvas.copy', 'cmd:editor.save', 'cmd:canvas.paste']);
    expect(ranked.slice(0, 2).map((l) => [l.command, l.recent])).toEqual([['canvas.copy', true], ['canvas.paste', true]]);
    expect(ranked.find((l) => l.command === 'editor.save')?.recent).toBe(false);
  });

  it('묶음이 바뀌는 줄에만 제목이 서고 검색 중에는 서지 않는다', () => {
    const rows = [{ group: 'agent', recent: true }, { group: 'command', recent: false }, { group: 'command', recent: false }, { group: 'agent', recent: false }];
    expect(rows.map((_, i) => headingOf(rows, i, false))).toEqual(['recent', 'command', null, 'agent']);
    expect(rows.map((_, i) => headingOf(rows, i, true))).toEqual([null, null, null, null]);
  });

  it('창·프로젝트·에이전트 줄은 영문 이름과 딸린 글자로도 찾힌다', () => {
    const line = placeLine({ id: 'open:options:theme', group: 'window', icon: 'options', order: 0, name: '테마', nameEn: 'Theme', detail: '옵션', also: 'Options' });
    for (const q of ['테마', 'theme', '옵션', 'options theme']) expect(rankEntries([line], q, { recent: [], groupOrder: PALETTE_GROUPS }), q).toHaveLength(1);
  });
});
