import { isWorkspaceMediaFile } from '@vibisual/shared';
import { EXTERNAL_ROUTE_GROUPS, type ExternalBodyCheck } from './mobileExternalRoutes.js';

/**
 * §4 「집 밖 접속의 경계」 — 인터넷 너머에서 온 요청을 코어로 넘겨도 되는지의 순수 판정(electron 없이 시험한다).
 * 집 안 접속에는 쓰지 않는다. 막는 것은 PC 에서 돌 명령을 정하거나 돌리는 일과 읽고 쓰는 범위를 넓히는 일이다.
 */

/** 재디스패치가 실제로 쓰는 모양의 주소. 판정과 전달이 같은 글자를 봐야 우회가 없다. */
export interface RequestTarget {
  pathname: string;
  query: URLSearchParams;
  /** `inject` 에 그대로 넘길 값. */
  url: string;
}

/**
 * 요청 주소를 재디스패치의 URL 파서와 같은 규칙으로 미리 푼다(`/x/../api`·`/%2e%2e/api`·`/x\..\api`).
 * 이어 붙여 푸는 까닭: 기준 주소를 따로 주면 `//host/api/…` 의 `host` 가 서버 이름으로 먹혀 판정과 전달이 갈린다.
 */
export function canonicalRequestTarget(raw: string | undefined): RequestTarget | null {
  if (!raw || !raw.startsWith('/')) return null;
  try {
    const parsed = new URL(`http://localhost${raw}`);
    if (parsed.host !== 'localhost') return null;
    return { pathname: parsed.pathname, query: parsed.searchParams, url: `${parsed.pathname}${parsed.search}` };
  } catch {
    return null;
  }
}

interface CompiledRoute { method: string; parts: readonly string[]; verdict: 'allow' | 'block' | ExternalBodyCheck }

const COMPILED: readonly CompiledRoute[] = EXTERNAL_ROUTE_GROUPS.flatMap((group) => group.routes.map((route) => {
  const [method = '', path = ''] = route.split(' ');
  return { method, parts: path.toLowerCase().split('/'), verdict: group.verdict };
}));

/** Express 의 기본 대조와 같다 — 대소문자를 가리지 않고 끝 슬래시 하나를 눈감으며, `:칸` 은 빈 칸이 아니어야 한다. 퍼센트 글자는 풀지 않는다. */
function pathMatches(parts: readonly string[], given: readonly string[]): boolean {
  return parts.length === given.length
    && parts.every((part, i) => (part.startsWith(':') ? given[i] !== '' : part === given[i]));
}

export type ExternalVerdict = 'allow' | 'block' | ExternalBodyCheck;

/**
 * 집 밖에서 온 요청의 판정. 표에 없는 쓰기는 막는다 — 막힌 단추는 눈에 띄어 고쳐지지만 열린 구멍은 아무도 모른다.
 * 읽기는 화면을 그리는 재료라 기본이 허용이고 막을 것만 표에 있다.
 */
export function externalRouteVerdict(method: string, pathname: string): ExternalVerdict {
  const verb = method.toUpperCase();
  const reading = verb === 'GET' || verb === 'HEAD';
  const lower = pathname.toLowerCase();
  if (lower === '/iframe-proxy' || lower.startsWith('/iframe-proxy/')) return reading && previewAllowed(pathname) ? 'allow' : 'block';
  const given = (lower.length > 1 && lower.endsWith('/') ? lower.slice(0, -1) : lower).split('/');
  const lookup = verb === 'HEAD' ? 'GET' : verb;
  const hits = COMPILED.filter((route) => route.method === lookup && pathMatches(route.parts, given));
  if (hits.some((route) => route.verdict === 'block')) return 'block';
  const checked = hits.find((route) => route.verdict !== 'allow');
  if (checked) return checked.verdict;
  return hits.length > 0 || reading ? 'allow' : 'block';
}

/**
 * 프리뷰는 이 PC 의 서버를 보는 것까지만 — 집 안 다른 기기(공유기 관리 화면 등)로 건너가지 못하게 한다.
 * 개발 서버의 "편집기로 열기"는 GET 한 번으로 PC 에서 프로그램을 띄운다(Vite `__open-in-editor`, Next `__nextjs_launch-editor`).
 */
function previewAllowed(pathname: string): boolean {
  const rest = pathname.slice('/iframe-proxy/'.length);
  const slash = rest.indexOf('/');
  const target = slash < 0 ? rest : rest.slice(0, slash);
  if (target === '') return false;
  let page: URL;
  try {
    page = new URL(`http://${target}${slash < 0 ? '/' : rest.slice(slash)}`);
  } catch {
    return false;
  }
  if (!/^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])$/i.test(page.hostname)) return false;
  let opened = page.pathname;
  try { opened = decodeURIComponent(opened); } catch { /* 풀리지 않는 글자는 있는 그대로 본다 */ }
  return !opened.split('/').some((segment) => /^__.*editor$/i.test(segment));
}

export interface ExternalBodyInput {
  headers: Readonly<Record<string, string | string[] | undefined>>;
  query: URLSearchParams;
  body: Buffer;
}

/** 본문까지 봐야 하는 경로의 답. 읽지 못한 본문은 막는다 — 코어가 다르게 읽을 수 있다. */
export function externalBodyAllowed(check: ExternalBodyCheck, input: ExternalBodyInput): boolean {
  // 그림·미디어는 본문이 파일 바이트고 자리는 쿼리에 온다.
  if (check === 'workspace-media') {
    return input.query.getAll('path').every(isWorkspaceMediaFile) && [...input.query.values()].every((value) => !isProtectedPath(value));
  }
  const body = readJsonObject(input);
  if (!body) return false;
  switch (check) {
    case 'play-layout': return Object.keys(body).every((key) => PLAY_LAYOUT_KEYS.has(key));
    case 'user-defaults': return Object.keys(body).every((key) => USER_DEFAULT_KEYS.has(key));
    case 'permission-choice': return permissionChoiceAllowed(body);
    case 'workspace-save': return typeof body['path'] === 'string' && DOCUMENT_FILE.test(body['path']) && workspacePathsAllowed(body);
    case 'workspace-path': return workspacePathsAllowed(body);
    case 'export-dir': return exportDirUnset(body);
  }
}

/** 코어의 `express.json` 이 받는 것보다 좁게 받는다 — 압축 본문과 utf-7 같은 문자셋은 두 쪽이 다른 글자를 본다. */
function readJsonObject(input: ExternalBodyInput): Record<string, unknown> | null {
  if (input.body.length === 0) return {};
  const encoding = input.headers['content-encoding'];
  if (encoding !== undefined && String(encoding).toLowerCase() !== 'identity') return null;
  if (!/^application\/json\s*(?:;\s*charset\s*=\s*"?utf-8"?\s*)?$/i.test(String(input.headers['content-type'] ?? ''))) return null;
  try {
    const parsed: unknown = JSON.parse(input.body.toString('utf8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

/** 플레이 버블에서 실행과 무관한 칸(자리·크기·이름·펼침·고정). */
const PLAY_LAYOUT_KEYS: ReadonlySet<string> = new Set([
  'x', 'y', 'width', 'height', 'previewX', 'previewY', 'previewWidth', 'previewHeight', 'title', 'previewOpen', 'preservePinned',
]);

/** 실행 파일 경로·에이전트 기본값·권한·고급·자동 업데이트는 여기 없다. */
const USER_DEFAULT_KEYS: ReadonlySet<string> = new Set([
  'appearance', 'notifications', 'engineChoice', 'installedApps', 'internalAppSettings', 'videoStudio',
  'enabledPluginsByProject', 'enabledPlugins',
]);

/** 이번 한 번의 답과 거절은 받는다. "항상 허용"은 다음 명령을 묻지 않게 하는 일이라 PC 앞에서만 고른다. */
function permissionChoiceAllowed(body: Record<string, unknown>): boolean {
  if (body['choice'] !== undefined) return ['allow_once', 'reject_once', 'reject_always'].includes(body['choice'] as string);
  return body['decision'] === 'allow' || body['decision'] === 'deny';
}

/** 내보낼 폴더를 고르는 칸 — 프로젝트 밖 아무 자리에나 파일을 쓰게 된다. 비워 두면 기본 자리다. */
function exportDirUnset(body: Record<string, unknown>): boolean {
  const empty = (value: unknown): boolean => value === undefined || value === null || value === '';
  const field = (value: unknown, key: string): unknown => (typeof value === 'object' && value !== null ? (value as Record<string, unknown>)[key] : undefined);
  return empty(body['outputDir']) && empty(field(body['settings'], 'outputDir')) && empty(field(body['output'], 'dir'));
}

/** 실행되지 않는 글 문서. JSON·YAML·HTML 은 도구 설정과 스크립트를 겸해 뺐다. */
const DOCUMENT_FILE = /\.(?:md|markdown|txt|rst|adoc|org|csv|tsv|log)$/i;

function workspacePathsAllowed(body: Record<string, unknown>): boolean {
  return ['root', 'path', 'name'].every((key) => {
    const value = body[key];
    return value === undefined || (typeof value === 'string' && !isProtectedPath(value));
  });
}

const PROTECTED_DIRS: ReadonlySet<string> = new Set([
  '.claude', '.codex', '.git', '.husky', '.githooks', '.vscode', '.idea', '.vibisual', '.devcontainer', 'node_modules',
]);
const PROTECTED_FILES: ReadonlySet<string> = new Set([
  '.mcp.json', '.claude.json', 'package.json', '.npmrc', '.yarnrc', '.yarnrc.yml', '.pnp.cjs', '.pnpmfile.cjs', 'pnpm-workspace.yaml',
  '.envrc', 'makefile', 'gnumakefile', 'justfile', '.justfile', 'taskfile.yml', 'taskfile.yaml', 'procfile',
  'docker-compose.yml', 'docker-compose.yaml', 'compose.yml', 'compose.yaml', 'dockerfile',
  'lefthook.yml', '.lefthook.yml', 'lefthook.yaml', '.pre-commit-config.yaml', '.gitmodules', '.gitattributes',
]);
const SCRIPT_FILE = /\.(?:bat|cmd|exe|msi|scr|ps1|psm1|psd1|vbs|vbe|wsf|wsh|hta|reg|lnk|url|sh|bash|zsh|fish|command|desktop|applescript|scpt)$/;

/**
 * 고치면 PC 의 도구가 그대로 실행하는 자리인가(훅·MCP·git 훅·npm 스크립트·편집기 작업·스크립트 파일).
 * 파일 시스템이 같은 이름으로 보는 모양을 모두 접는다 — 대소문자, Windows 의 끝 점·공백·`:스트림`·8.3 이름, macOS 의 안 보이는 글자.
 */
export function isProtectedPath(raw: string): boolean {
  const segments = raw.split(/[\\/]/)
    .map((segment) => segment.normalize('NFKC').replace(/\p{Cf}/gu, '').toUpperCase().toLowerCase())
    .filter((segment, i) => !(i === 0 && /^[a-z]:$/.test(segment)));
  for (let i = 0; i < segments.length; i++) {
    const segment = segments[i] ?? '';
    if (segment === '' || segment === '.') continue;
    if (segment.includes(':') || segment.includes('\u0000') || /~\d/.test(segment)) return true;
    const name = segment.replace(/[. ]+$/, '');
    // `..` 와 그 변형(`...`·`.. `) — 화면은 보내지 않고, 아래의 워크트리 예외를 되짚어 나올 수 있다.
    if (name === '') return true;
    // 워크트리는 `.claude/worktrees/<이름>` 아래의 평범한 소스 트리다 — 그 아래를 다시 본다.
    if (name === '.claude' && segments[i + 1] === 'worktrees' && /[^. ]/.test(segments[i + 2] ?? '')) { i += 2; continue; }
    if (PROTECTED_DIRS.has(name) || PROTECTED_FILES.has(name)) return true;
    // 폴더 이름에는 `brew.sh` 같은 주소가 흔하다 — 끝 칸만 파일로 본다.
    if (SCRIPT_FILE.test(name) && segments.slice(i + 1).every((rest) => rest === '' || rest === '.')) return true;
  }
  return false;
}
