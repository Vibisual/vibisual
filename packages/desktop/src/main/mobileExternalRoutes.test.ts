import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import * as shared from '@vibisual/shared';
import { EXTERNAL_ROUTE_GROUPS } from './mobileExternalRoutes';

/**
 * 서버 소스에 적힌 쓰기 경로를 긁어 분류표와 대조한다. 새 경로를 만들고 분류를 빠뜨리면 여기서 걸린다.
 * 긁지 못하는 모양이 생겨도 조용히 넘어가지 않고 실패한다 — 못 본 경로를 "없다"고 읽으면 이 시험이 뜻을 잃는다.
 */
const PACKAGES = resolve(__dirname, '../../../');
const REGISTER = /\b(?:app|router)\s*\.(post|put|patch|delete|all)\s*(?:<[^(]*?>)?\(\s*('[^']*'|"[^"]*"|`[^`]*`|[\w$.]+)\s*[,)]/g;
/** 다른 이름의 등록 함수(파일 끝 이름 → 부르는 꼴과 메서드). */
const HELPERS: Readonly<Record<string, { call: RegExp; method: string; route: string }>> = {
  'autoGoalLifecycleRoutes.ts': { call: /\bendpoint\(\s*('[^']*'|`[^`]*`)\s*,/g, method: 'POST', route: 'route' },
};
/** 앞머리 없이 적는 라우터 → 붙는 자리(`appHost.ts` 의 `apiPrefix`). */
const PREFIXES: readonly (readonly [string, string])[] = [
  ['packages/memo/', '/api/app/memo'],
  ['packages/audio/', '/api/app/vibisound'],
  ['packages/video/', '/api/app/vibistudio'],
  ['services/creationRoutes.ts', '/api/app/creation'],
  ['services/vibi3d', '/api/app/vibi3d'],
];

function sourceFiles(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return ['node_modules', 'dist', 'routeTests'].includes(entry.name) ? [] : sourceFiles(path);
    return entry.name.endsWith('.ts') && !/\.(?:test|d)\.ts$|testHelpers/.test(entry.name) ? [path] : [];
  });
}

/** 등록의 첫 인자를 실제 경로들로. 모르는 모양이면 null. */
function routePaths(argument: string, source: string, at: number): string[] | null {
  if (/^['"]/.test(argument)) return [argument.slice(1, -1)];
  if (!argument.startsWith('`')) {
    const value = (shared as Record<string, unknown>)[argument];
    return typeof value === 'string' ? [value] : null;
  }
  const template = argument.slice(1, -1);
  const variable = /\$\{(\w+)\}/.exec(template);
  if (!variable) return template.includes('${') ? null : [template];
  const name = variable[1]!;
  const before = source.slice(0, at);
  const loop = [...before.matchAll(new RegExp(`for \\(const ${name} of \\[([^\\]]*)\\]`, 'g'))].at(-1);
  const values = loop
    ? [...loop[1]!.matchAll(/'([^']*)'/g)].map((m) => m[1]!)
    // 앞머리를 인자로 받는 등록 묶음 — 부르는 자리의 글자를 쓴다.
    : [...source.matchAll(/\bregisterCreditRoutes\('([^']*)'/g)].map((m) => (name === 'base' ? m[1]! : '')).filter((v) => v !== '');
  return values.length > 0 ? values.map((value) => template.replace(variable[0], value)) : null;
}

function scanSources(): { found: Set<string>; unreadable: string[] } {
  const found = new Set<string>();
  const unreadable: string[] = [];
  for (const name of readdirSync(PACKAGES)) {
    const root = join(PACKAGES, name, 'src');
    if (['client', 'desktop', 'shared', 'compute'].includes(name) || !existsSync(root)) continue;
    for (const path of sourceFiles(root)) {
      const file = path.slice(resolve(PACKAGES, '..').length + 1).split(sep).join('/');
      const source = readFileSync(path, 'utf8');
      const helper = Object.entries(HELPERS).find(([suffix]) => file.endsWith(suffix))?.[1];
      const add = (method: string, argument: string, at: number): void => {
        const paths = routePaths(argument, source, at);
        if (!paths) { unreadable.push(`${file}: ${method} ${argument}`); return; }
        for (const route of paths) {
          const prefix = route.startsWith('/api/') ? '' : PREFIXES.find(([part]) => file.includes(part))?.[1];
          if (prefix === undefined) unreadable.push(`${file}: ${method} ${route}`);
          else found.add(`${method} ${prefix}${route}`);
        }
      };
      for (const m of source.matchAll(REGISTER)) {
        if (helper && m[2] === helper.route) continue;
        add(m[1]!.toUpperCase(), m[2]!, m.index);
      }
      if (helper) for (const m of source.matchAll(helper.call)) add(helper.method, m[1]!, m.index);
      // 플러그인은 표(`routes`)로 신고한다.
      const plugin = /packages\/plugins\/src\/([\w-]+)\//.exec(file)?.[1];
      if (plugin) {
        for (const m of source.matchAll(/method:\s*'(post|put|patch|delete)',\s*path:\s*'([^']*)'/g)) {
          found.add(`${m[1]!.toUpperCase()} /api/plugins/${plugin}/${m[2]!}`);
        }
      }
    }
  }
  return { found, unreadable };
}

const { found, unreadable } = scanSources();
const listed = EXTERNAL_ROUTE_GROUPS.flatMap((group) => group.routes);

describe('classification of every server write route for clients outside the home network', () => {
  it('reads every route registration in the server sources', () => {
    expect(unreadable).toEqual([]);
    expect(found.size).toBeGreaterThan(300);
  });

  it('classifies every write route the server registers', () => {
    expect([...found].filter((route) => !listed.includes(route)).sort()).toEqual([]);
  });

  it('keeps no entry for a route that no longer exists', () => {
    expect(listed.filter((route) => !route.startsWith('GET ') && !found.has(route)).sort()).toEqual([]);
  });

  it('lists each route once', () => {
    expect(listed.filter((route, i) => listed.indexOf(route) !== i)).toEqual([]);
  });
});
