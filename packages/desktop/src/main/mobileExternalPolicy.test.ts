import { describe, expect, it } from 'vitest';
import type { ExternalBodyCheck } from './mobileExternalRoutes';
import { canonicalRequestTarget, externalBodyAllowed, externalRouteVerdict, isProtectedPath } from './mobileExternalPolicy';

/** 리스너와 같은 순서 — 주소를 먼저 풀고 그 모양으로 판정한다. */
function verdictOf(method: string, raw: string): string {
  const target = canonicalRequestTarget(raw);
  return target ? externalRouteVerdict(method, target.pathname) : 'invalid';
}

function allowed(check: ExternalBodyCheck, body: unknown, over: { headers?: Record<string, string>; query?: string; raw?: Buffer } = {}): boolean {
  return externalBodyAllowed(check, {
    headers: { 'content-type': 'application/json', ...over.headers },
    query: new URLSearchParams(over.query ?? ''),
    body: over.raw ?? Buffer.from(JSON.stringify(body)),
  });
}

describe('externalRouteVerdict', () => {
  it.each([
    ['POST', '/api/play-bubbles/p1/start'], ['POST', '/api/play-bubbles'], ['POST', '/api/play-bubbles/p1/detect'],
    ['POST', '/api/restart-server'], ['POST', '/api/shelf-bubbles/s1/items/i1/run'], ['POST', '/api/debug/evaluate'],
    ['POST', '/api/projects/open-path'], ['POST', '/api/open-external'], ['POST', '/api/mcp-servers/toggle'],
    ['POST', '/api/session-start'], ['POST', '/api/play-recipe'], ['GET', '/api/external-path'], ['HEAD', '/api/external-path'],
  ])('blocks %s %s', (method, path) => {
    expect(verdictOf(method, path)).toBe('block');
  });

  it.each([
    ['POST', '/api/commands/agent-1'], ['POST', '/api/ask-user-question/decide'], ['POST', '/api/play-bubbles/p1/stop'],
    ['POST', '/api/subagents/a/b/stop'], ['POST', '/api/git-commit'], ['GET', '/api/projects'], ['GET', '/health'],
    ['PUT', '/api/agent-config/agent-1'], ['POST', '/api/app/memo/notes'],
  ])('lets %s %s through', (method, path) => {
    expect(verdictOf(method, path)).toBe('allow');
  });

  it('blocks a write it does not know and allows a read it does not know', () => {
    expect(verdictOf('POST', '/api/brand-new')).toBe('block');
    expect(verdictOf('PROPFIND', '/api/projects')).toBe('block');
    expect(verdictOf('GET', '/api/brand-new')).toBe('allow');
  });

  it.each([
    '/API/Play-Bubbles/p1/START', '/api/play-bubbles/p1/start/', '/api/play-bubbles/p1/start?x=/api/commands/a',
    '/api/commands/../play-bubbles/p1/start', '/api/commands/%2e%2e/play-bubbles/p1/start', '/api/commands\\..\\play-bubbles\\p1\\start',
    '//api/play-bubbles/p1/start', '/api//play-bubbles/p1/start', '/api/play%2Dbubbles/p1/start', '/api/play-bubbles/p1/start;x=1',
    '/api/play-bubbles/p1/start#/api/commands/a', '/api/play-bubbles/..%2f..%2fcommands/start',
  ])('blocks the spelling %s', (path) => {
    expect(verdictOf('POST', path)).toBe('block');
  });

  it('does not take the method from the letter case', () => {
    expect(verdictOf('post', '/api/play-bubbles')).toBe('block');
    expect(verdictOf('get', '/api/external-path')).toBe('block');
  });

  it('refuses a target that is not a plain path', () => {
    expect(canonicalRequestTarget('http://evil.example/api/projects')).toBeNull();
    expect(canonicalRequestTarget('*')).toBeNull();
    expect(canonicalRequestTarget(undefined)).toBeNull();
  });

  it('hands over the exact address it judged', () => {
    expect(canonicalRequestTarget('/x/../api/projects?a=1&b=%2F')?.url).toBe('/api/projects?a=1&b=%2F');
    expect(canonicalRequestTarget('//evil.example/api/projects')?.url).toBe('//evil.example/api/projects');
  });
});

describe('previews from outside', () => {
  it('shows pages served by this computer only', () => {
    expect(verdictOf('GET', '/iframe-proxy/localhost:5173/index.html')).toBe('allow');
    expect(verdictOf('GET', '/iframe-proxy/127.0.0.1:3000/')).toBe('allow');
    expect(verdictOf('GET', '/iframe-proxy/192.168.0.1/')).toBe('block');
    expect(verdictOf('GET', '/iframe-proxy/localhost@192.168.0.1/')).toBe('block');
    expect(verdictOf('GET', '/iframe-proxy/')).toBe('block');
  });

  it('does not send anything to the previewed server', () => {
    expect(verdictOf('POST', '/iframe-proxy/localhost:5173/save')).toBe('block');
  });

  it('does not open an editor on the computer through a dev server', () => {
    for (const page of ['__open-in-editor?file=a.ts', '%5F_open-in-editor?file=a.ts', 'base/__nextjs_launch-editor?file=a', '__OPEN-in-editor/']) {
      expect(verdictOf('GET', `/iframe-proxy/localhost:5173/${page}`)).toBe('block');
    }
  });
});

describe('externalBodyAllowed', () => {
  it('takes the place and size of a play bubble but not its command', () => {
    expect(verdictOf('PATCH', '/api/play-bubbles/p1')).toBe('play-layout');
    expect(allowed('play-layout', { x: 1, y: 2, title: 'web' })).toBe(true);
    expect(allowed('play-layout', { x: 1, recipe: { command: 'calc' } })).toBe(false);
    expect(allowed('play-layout', { status: 'running' })).toBe(false);
  });

  it('takes the look of the app but not what it runs', () => {
    expect(allowed('user-defaults', { appearance: { themeId: 'dark' } })).toBe(true);
    for (const key of ['claudeBinPath', 'codexBinPath', 'agentConfig', 'engineConfigs', 'projectEngineConfigs', 'permissions', 'advanced']) {
      expect(allowed('user-defaults', { appearance: {}, [key]: 'x' })).toBe(false);
    }
  });

  it('answers a permission card once but never for good', () => {
    expect(allowed('permission-choice', { requestId: 'r', choice: 'allow_once' })).toBe(true);
    expect(allowed('permission-choice', { requestId: 'r', choice: 'reject_always' })).toBe(true);
    expect(allowed('permission-choice', { requestId: 'r', decision: 'allow' })).toBe(true);
    expect(allowed('permission-choice', { requestId: 'r', choice: 'allow_always' })).toBe(false);
    expect(allowed('permission-choice', { requestId: 'r', decision: 'allow', choice: ['allow_always'] })).toBe(false);
  });

  it('saves documents but not code, which a running dev server executes at once', () => {
    expect(allowed('workspace-save', { root: '/work/app', path: 'docs/notes.md', text: '' })).toBe(true);
    for (const path of ['vite.config.ts', 'src/server.js', 'nodemon.json', 'package.json', 'run', 'notes.md.ts', 'vite.config.ts:x.md', '.claude/commands/x.md', 'vite.config.ts/.']) {
      expect(allowed('workspace-save', { root: '/work/app', path, text: '' }), path).toBe(false);
    }
    expect(allowed('workspace-save', { root: '/work/app/.git', path: 'notes.md' })).toBe(false);
    expect(allowed('workspace-save', { root: '/work/app', path: 'vite.config.ts' }, { query: 'path=notes.md' })).toBe(false);
    expect(allowed('workspace-save', { root: '/work/app', path: ['notes.md'] })).toBe(false);
  });

  it('does not turn a saved document into code by renaming or moving it', () => {
    expect(verdictOf('PATCH', '/api/workspace-entry')).toBe('block');
    expect(verdictOf('POST', '/api/workspace-entry/move')).toBe('block');
  });

  it('creates and deletes entries outside the folders tools read', () => {
    expect(allowed('workspace-path', { root: '/work/app', path: 'src', name: 'new', kind: 'directory' })).toBe(true);
    expect(allowed('workspace-path', { root: '/work/app', path: '', name: '.claude', kind: 'directory' })).toBe(false);
    expect(allowed('workspace-path', { root: '/work/app', path: '.git/hooks/pre-commit' })).toBe(false);
  });

  it('judges an uploaded file by the address, where its place is', () => {
    const raw = Buffer.from([1, 2, 3]);
    expect(allowed('workspace-media', null, { raw, query: 'root=/work/app&path=img/a.png' })).toBe(true);
    for (const path of ['%2Egit/a.png', 'vite.config.ts', 'hook', 'a.png&path=vite.config.ts']) {
      expect(allowed('workspace-media', null, { raw, query: `root=/work/app&path=${path}` }), path).toBe(false);
    }
  });

  it('exports into the project, not into a folder chosen from outside', () => {
    expect(allowed('export-dir', { settings: { outputDir: null } })).toBe(true);
    expect(allowed('export-dir', { output: { fileName: 'a' } })).toBe(true);
    expect(allowed('export-dir', { settings: { outputDir: 'C:/Start' } })).toBe(false);
    expect(allowed('export-dir', { output: { dir: '/tmp' } })).toBe(false);
  });

  it('blocks a body the core could read differently', () => {
    const recipe = Buffer.from('{"+AHIAZQBjAGkAcABl-":1}');
    expect(allowed('play-layout', {}, { headers: { 'content-type': 'application/json; charset=utf-7' }, raw: recipe })).toBe(false);
    expect(allowed('play-layout', { x: 1 }, { headers: { 'content-encoding': 'gzip' } })).toBe(false);
    expect(allowed('play-layout', { x: 1 }, { headers: { 'content-type': 'text/plain' } })).toBe(false);
    expect(allowed('play-layout', null, { raw: Buffer.from('{"x":1') })).toBe(false);
    expect(allowed('play-layout', null, { raw: Buffer.from('[{"recipe":1}]') })).toBe(false);
    expect(allowed('play-layout', { x: 1 }, { headers: { 'content-type': 'application/json; charset=UTF-8' } })).toBe(true);
    expect(allowed('play-layout', null, { raw: Buffer.alloc(0) })).toBe(true);
  });
});

describe('isProtectedPath', () => {
  it.each([
    '.claude/settings.json', '.CLAUDE/settings.json', '.claude./settings.json', '.claude /settings.json', '.claude::$INDEX_ALLOCATION/settings.json',
    'CLAUDE~1/settings.json', '.cla\u200bude/settings.json', '.git\\hooks\\pre-commit', 'a/./.git/config', 'src/../.git/config',
    'package.json', 'web/Package.JSON', '.mcp.json', 'run.bat', 'scripts/deploy.sh', 'scripts/deploy.sh/.', 'node_modules/x/index.js',
    '.claude/worktrees', '.claude/worktrees/one/../../settings.json', '.claude/worktrees/one/.claude/settings.json', '.claude/worktrees/one/package.json',
  ])('protects %s', (path) => {
    expect(isProtectedPath(path)).toBe(true);
  });

  it.each([
    'src/main.ts', 'C:\\work\\app', '/srv/work/app', 'docs/README.md', 'brew.sh/index.html', 'packages.json',
    '.claude/worktrees/one/src/main.ts', 'C:\\work\\app\\.claude\\worktrees\\one', '',
  ])('leaves %s alone', (path) => {
    expect(isProtectedPath(path)).toBe(false);
  });
});
