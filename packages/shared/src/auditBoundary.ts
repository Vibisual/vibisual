/** 권한·감사 경계 — 규칙 · 위험 판정 · 고른 폴더 밖인가(§5.22). */
import type { AuditRiskKind, AuditBoundaryConfig, AuditCounts } from './types.js';
import { normalizePathShape, pathKey, type PlatformName } from './pathCase.js';
import { extractBashWritePaths, shellDialectOfTool } from './bashCommandPaths.js';
import {
  auditMatches,
  AUDIT_ABSOLUTE_PATH_PATTERNS,
  AUDIT_HOME_PREFIX_PATTERN,
  AUDIT_MSYS_PATH_PATTERN,
  AUDIT_OUTSIDE_IGNORE_PATTERNS,
  AUDIT_TOKEN_FLAG_VALUE_PATTERN,
  AUDIT_TOKEN_WRAPPER_PATTERNS,
  AUDIT_URL_PATTERN,
  AUDIT_RELATIVE_ESCAPE_PATTERN,
  AUDIT_PATCH_FILE_HEADER_PATTERN,
  AUDIT_PATCH_MOVE_HEADER_PATTERN,
  AUDIT_PATCH_TOOLS,
  auditFirstString,
  AUDIT_PATCH_INPUT_KEYS,
  AUDIT_PATH_INPUT_KEYS,
  AUDIT_NETWORK_TOOLS,
  isAuditLoopbackTarget,
  AUDIT_NETWORK_PATTERNS,
  auditLoopbackOnly,
  AUDIT_DELETE_PATTERNS,
  AUDIT_WRITE_TOOLS,
  AUDIT_CONFIG_PATH_PATTERNS,
  AUDIT_CONFIG_MUTATION_PATTERNS,
  AUDIT_FALLBACK_PATH_PLATFORM,
  AUDIT_PATH_INPUT_TOOLS,
  auditClip,
  DEFAULT_AUDIT_BOUNDARY,
} from './contextInsurance.js';

// ─── 권한·감사 경계 (§5.22) ───
// 판정은 여기 한 곳 — 서버(사전 승인)와 클라(배지)가 같은 답을 말해야 한다. 패턴은 아래 테이블에서만(§3.3).

/** 위험 종류 표시 순서(배지·스위치 공용). */
export const AUDIT_RISK_KINDS: readonly AuditRiskKind[] = ['delete', 'network', 'config', 'outside'] as const;

// 프로젝트당 원장 상한(`AUDIT_ENTRIES_MAX_PER_PROJECT`)은 이 파일 위쪽 **보존 정책(§3.2.3)** 블록에
// 산다 — 못박힌 상한이 아니라 `RetentionSettings.auditEntryMaxPerProject` 의 기본값이라
// `DEFAULT_RETENTION_SETTINGS` 가 초기화되는 시점에 이미 선언돼 있어야 한다.

/** 요약 한 줄 길이 상한 — 원장이 두 번째 트랜스크립트가 되지 않게. */
export const AUDIT_SUMMARY_MAX_CHARS = 200;

/** 대상(경로·호스트) 길이 상한. */
export const AUDIT_TARGET_MAX_CHARS = 160;

/** 거부 사유 보관 길이 상한. */
export const AUDIT_REASON_MAX_CHARS = 200;

/** 타임라인 팝업이 한 번에 그리는 줄 수(더 보기로 늘린다). */
export const AUDIT_TIMELINE_PAGE_SIZE = 60;

/** 전선에 싣는 감사 줄 수(§9) — 원장 전량(프로젝트당 500)은 체크포인트와 `GET /api/audit-log` 에. */
export const AUDIT_SNAPSHOT_ENTRIES = 120;

// ─── `outside` — 고른 폴더 밖인가 (§5.22) ───
// 정규식은 위 테이블에서만(§3.3). 플랫폼은 인자 — shared 는 브라우저에서도 로드되고, 그래야 세 OS 를 시험한다.

/** 경로의 앞머리(드라이브 루트·UNC·POSIX 루트)를 가려내는 모양 — 위험 패턴이 아니라 경로 구조다. */
const AUDIT_DRIVE_ROOT_SHAPE = /^[A-Za-z]:\//;

/** 절대경로인가(플랫폼 무관 — 세 OS 의 모양을 전부 안다). */
function auditIsAbsolutePath(p: string): boolean {
  return auditMatches(p, AUDIT_ABSOLUTE_PATH_PATTERNS);
}

/** `~` 를 홈으로 편다. 홈을 모르면 그대로 두어 밖으로 남는다(모르는 값을 지어내지 않는다). */
function auditExpandHome(p: string, homeDir?: string): string {
  if (!homeDir) return p;
  if (p === '~') return homeDir;
  if (AUDIT_HOME_PREFIX_PATTERN.test(p)) return `${homeDir}/${p.slice(2)}`;
  return p;
}

/** win32 에서만 msys 경로(`/c/Users/…`)를 드라이브 경로로 되돌린다. */
function auditFromMsysPath(p: string, platform: PlatformName): string {
  if (platform !== 'win32') return p;
  const m = p.match(AUDIT_MSYS_PATH_PATTERN);
  if (!m || !m[1]) return p;
  return `${m[1]}:/${p.slice(3)}`;
}

/** `.`/`..` 를 접어 비교할 수 있는 한 모양으로 만든다. 루트 위로는 올라가지 않는다. */
function auditCollapsePath(p: string): string {
  const shaped = normalizePathShape(p);
  let prefix = '';
  let rest = shaped;
  const drive = shaped.match(AUDIT_DRIVE_ROOT_SHAPE);
  if (drive) {
    prefix = drive[0];
    rest = shaped.slice(drive[0].length);
  } else if (shaped.startsWith('//')) {
    prefix = '//';
    rest = shaped.slice(2);
  } else if (shaped.startsWith('/')) {
    prefix = '/';
    rest = shaped.slice(1);
  }
  const out: string[] = [];
  for (const seg of rest.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      out.pop();
      continue;
    }
    out.push(seg);
  }
  return `${prefix}${out.join('/')}`;
}

/** §5.22 — 경계 전부의 밖인가. `roots` 가 비면 false(등록 전 호출이 다 밖이 되지 않게), 하나에라도 들면 안. 상대경로는 각 root 에 붙여 접는다. */
export function isAuditPathOutside(
  rawPath: string,
  roots: readonly string[],
  platform: PlatformName,
  homeDir?: string,
): boolean {
  if (roots.length === 0) return false;
  const trimmed = rawPath.trim();
  if (!trimmed) return false;
  const expanded = auditFromMsysPath(auditExpandHome(trimmed, homeDir), platform);
  const shaped = normalizePathShape(expanded);
  if (!shaped) return false;
  if (auditMatches(shaped, AUDIT_OUTSIDE_IGNORE_PATTERNS)) return false;

  const absolute = auditIsAbsolutePath(shaped);
  for (const root of roots) {
    if (!root || !root.trim()) continue;
    const rootShaped = normalizePathShape(auditFromMsysPath(root.trim(), platform));
    const rootKey = pathKey(auditCollapsePath(rootShaped), platform);
    if (!rootKey) continue;
    const resolved = absolute ? shaped : `${rootShaped}/${shaped}`;
    const key = pathKey(auditCollapsePath(resolved), platform);
    const prefix = rootKey.endsWith('/') ? rootKey : `${rootKey}/`;
    if (key === rootKey || key.startsWith(prefix)) return false;
  }
  return true;
}

/** 명령 낱말 하나에서 껍데기를 걷어내 경로만 남긴다. */
function auditStripToken(raw: string): string {
  let s = raw.trim();
  const flagValue = s.match(AUDIT_TOKEN_FLAG_VALUE_PATTERN);
  if (flagValue && flagValue[1]) s = flagValue[1];
  for (const re of AUDIT_TOKEN_WRAPPER_PATTERNS) s = s.replace(re, '');
  return s.trim();
}

/** 명령 문자열의 경로 후보. URL 을 먼저 걷는다 — `https://` 의 `//` 가 POSIX 절대경로로 읽혀 모든 curl 이 밖이 된다. */
function auditCommandPathCandidates(command: string): string[] {
  const withoutUrls = command.replace(AUDIT_URL_PATTERN, ' ');
  const out: string[] = [];
  for (const raw of withoutUrls.split(/\s+/)) {
    const token = auditStripToken(raw);
    if (!token) continue;
    if (auditIsAbsolutePath(token) || AUDIT_RELATIVE_ESCAPE_PATTERN.test(token)) out.push(token);
  }
  return out;
}

/** 패치 머리줄에서 뽑은 파일 조작 한 건. `move` 는 `Update File` 뒤에 붙는 새 이름이다. */
export interface AuditPatchFileOp {
  op: 'add' | 'update' | 'delete' | 'move';
  path: string;
}

/**
 * §5.22 · §5.25 (H) — 패치 본문의 머리줄만 읽어 파일 조작을 뽑는다. 본문(`+`·`-`·문맥 줄)은
 * 보지 않는다 — 거기 적힌 명령이나 경로는 **파일 내용**이지 이 호출이 한 일이 아니다.
 */
export function extractPatchFileOps(patch: string): AuditPatchFileOp[] {
  const out: AuditPatchFileOp[] = [];
  for (const rawLine of patch.split(/\r?\n/)) {
    const line = rawLine.trimEnd();
    const file = line.match(AUDIT_PATCH_FILE_HEADER_PATTERN);
    if (file && file[1] && file[2]?.trim()) {
      out.push({ op: file[1].toLowerCase() as AuditPatchFileOp['op'], path: file[2].trim() });
      continue;
    }
    const moved = line.match(AUDIT_PATCH_MOVE_HEADER_PATTERN);
    if (moved && moved[1]?.trim()) out.push({ op: 'move', path: moved[1].trim() });
  }
  return out;
}

/**
 * 패치 도구 입력에서 본문을 꺼낸다. 패치 도구가 아니면 undefined.
 * §5.25 (F) 코덱스 패치 장부도 이 한 곳에서 본문을 꺼낸다 — 실리는 칸(`AUDIT_PATCH_INPUT_KEYS`)을 두 벌로 두지 않는다.
 */
export function auditPatchText(toolName: string, input: Record<string, unknown>): string | undefined {
  if (!AUDIT_PATCH_TOOLS.has(toolName)) return undefined;
  return auditFirstString(input, AUDIT_PATCH_INPUT_KEYS) ?? '';
}

/** §5.22 — `outside` 판정에 넘기는 경계. 서버가 프로젝트 루트와 세션 cwd 를 실어 준다. */
export interface AuditRiskOptions {
  /** 이 호출이 머물러야 할 경계들. 비면 `outside` 를 판정하지 않는다. */
  roots?: readonly string[];
  /** 경로 대소문자 규칙을 정하는 플랫폼(shared 는 `process.platform` 을 읽지 않는다). */
  platform?: PlatformName;
  /** `~` 를 펴는 홈 디렉터리. 없으면 `~` 로 시작하는 경로는 밖으로 본다. */
  homeDir?: string;
}

/**
 * §5.22 — 위험 판정. 빈 배열이면 평범한 호출이다.
 * 서버(사전 승인)와 클라(배지)가 **같은 이 함수**를 쓴다.
 */
export function classifyToolRisk(
  toolName: string,
  toolInput?: Record<string, unknown> | null,
  options?: AuditRiskOptions,
): AuditRiskKind[] {
  const input = toolInput ?? {};
  const patch = auditPatchText(toolName, input);
  if (patch !== undefined) return classifyPatchRisk(extractPatchFileOps(patch), options);
  const command = typeof input['command'] === 'string' ? input['command'] : '';
  const url = auditFirstString(input, ['url', 'endpoint']);
  const filePath = auditFirstString(input, AUDIT_PATH_INPUT_KEYS);
  const found = new Set<AuditRiskKind>();

  // ① 바깥과 말하는가 — 루프백(우리 자신)은 바깥이 아니다.
  if (AUDIT_NETWORK_TOOLS.has(toolName) && !(url && isAuditLoopbackTarget(url))) found.add('network');
  if (url && /^https?:/i.test(url) && !isAuditLoopbackTarget(url)) found.add('network');
  if (command && auditMatches(command, AUDIT_NETWORK_PATTERNS) && !auditLoopbackOnly(command)) found.add('network');

  // ② 지우는가.
  if (command && auditMatches(command, AUDIT_DELETE_PATTERNS)) found.add('delete');

  // ③ 설정을 바꾸는가 — 쓰기 도구가 설정 파일을 향하거나, 명령이 설정 경로를 **건드릴 때**.
  if (filePath && AUDIT_WRITE_TOOLS.has(toolName) && auditMatches(filePath, AUDIT_CONFIG_PATH_PATTERNS)) {
    found.add('config');
  }
  if (
    command
    && auditMatches(command, AUDIT_CONFIG_PATH_PATTERNS)
    && auditMatches(command, AUDIT_CONFIG_MUTATION_PATTERNS)
  ) {
    found.add('config');
  }

  // ④ 고른 폴더 **밖**인가 — `config` 와 달리 **읽기도 본다**(§5.22).
  //    경계를 모르면(roots 가 비면) 판정 자체를 하지 않는다 — 없는 근거로 위험을 지어내지 않는다.
  const roots = options?.roots ?? [];
  if (roots.length > 0) {
    const platform = options?.platform ?? AUDIT_FALLBACK_PATH_PLATFORM;
    const home = options?.homeDir;
    const candidates: string[] = [];
    if (AUDIT_PATH_INPUT_TOOLS.has(toolName)) {
      for (const k of AUDIT_PATH_INPUT_KEYS) {
        const v = input[k];
        if (typeof v === 'string' && v.trim()) candidates.push(v.trim());
      }
    }
    if (command) candidates.push(...auditCommandPathCandidates(command));
    if (candidates.some((p) => isAuditPathOutside(p, roots, platform, home))) found.add('outside');
  }

  return AUDIT_RISK_KINDS.filter((k) => found.has(k));
}

/**
 * §5.22 — 패치의 위험. 머리줄의 조작과 경로만 본다: 지우기는 `delete`, 설정 경로를 만들거나
 * 고치거나 지우면 `config`, 경계 밖 경로는 `outside`. 패치는 바깥과 말하지 않으므로 `network` 는 없다.
 */
function classifyPatchRisk(ops: readonly AuditPatchFileOp[], options?: AuditRiskOptions): AuditRiskKind[] {
  const found = new Set<AuditRiskKind>();
  if (ops.some((o) => o.op === 'delete')) found.add('delete');
  if (ops.some((o) => auditMatches(o.path, AUDIT_CONFIG_PATH_PATTERNS))) found.add('config');
  const roots = options?.roots ?? [];
  if (roots.length > 0) {
    const platform = options?.platform ?? AUDIT_FALLBACK_PATH_PLATFORM;
    if (ops.some((o) => isAuditPathOutside(o.path, roots, platform, options?.homeDir))) found.add('outside');
  }
  return AUDIT_RISK_KINDS.filter((k) => found.has(k));
}

/**
 * §5.22 — 원장 한 줄이 보여 줄 요약과 대상. 도구 입력 전문을 담지 않기 위한 접기다.
 */
export function summarizeToolCall(
  toolName: string,
  toolInput?: Record<string, unknown> | null,
  options?: { platform?: PlatformName; homeDir?: string },
): { summary: string; target?: string } {
  const input = toolInput ?? {};
  const patch = auditPatchText(toolName, input);
  if (patch !== undefined) {
    // 패치 본문 전문 대신 "무엇을 어디에" 한 줄 — `update a.ts · delete b.ts`.
    const ops = extractPatchFileOps(patch);
    if (ops.length === 0) return { summary: toolName };
    return {
      summary: auditClip(ops.map((o) => `${o.op} ${o.path}`).join(' · '), AUDIT_SUMMARY_MAX_CHARS),
      target: auditClip(ops[0]!.path, AUDIT_TARGET_MAX_CHARS),
    };
  }
  const command = typeof input['command'] === 'string' ? input['command'] : '';
  const url = auditFirstString(input, ['url', 'endpoint']);
  const filePath = auditFirstString(input, AUDIT_PATH_INPUT_KEYS);

  if (command) {
    const urls = command.match(AUDIT_URL_PATTERN);
    // §2.1 #3 쓰기 축 — 셸로 고친 줄은 명령만 있고 **어느 파일인지가 비어 있었다**.
    // 그래프가 쓰기 화살표를 세우는 것과 같은 추출기로 그 칸을 채운다(첫 경로 하나면 족하다).
    // §5.1 #1-1 — PowerShell 도구의 명령은 PowerShell 말씨로 자른다(따옴표·here-string·주석 규칙이 다르다).
    const written = extractBashWritePaths(command, 1, {
      platform: options?.platform, dialect: shellDialectOfTool(toolName), home: options?.homeDir?.replace(/\\/g, '/'),
    })[0];
    const target = urls?.[0] ?? filePath ?? written;
    return {
      summary: auditClip(command, AUDIT_SUMMARY_MAX_CHARS),
      ...(target ? { target: auditClip(target, AUDIT_TARGET_MAX_CHARS) } : {}),
    };
  }
  if (url) {
    return {
      summary: auditClip(url, AUDIT_SUMMARY_MAX_CHARS),
      target: auditClip(url, AUDIT_TARGET_MAX_CHARS),
    };
  }
  if (filePath) {
    return {
      summary: auditClip(filePath, AUDIT_SUMMARY_MAX_CHARS),
      target: auditClip(filePath, AUDIT_TARGET_MAX_CHARS),
    };
  }
  const fallback = auditFirstString(input, ['query', 'pattern', 'description', 'prompt', 'subagent_type']);
  return { summary: fallback ? auditClip(fallback, AUDIT_SUMMARY_MAX_CHARS) : toolName };
}

/** 그 종류를 지금 물어야 하는가. 스위치가 아예 없으면 **기본값 하나**(`DEFAULT_AUDIT_BOUNDARY`)를 따른다. */
export function isAuditRiskEnabled(boundary: AuditBoundaryConfig | undefined, kind: AuditRiskKind): boolean {
  const b = boundary ?? DEFAULT_AUDIT_BOUNDARY;
  if (!b.escalateRisky) return false;
  return b.kinds?.[kind] !== false;
}

/** 이 호출을 실행 전에 붙잡아야 하는가(위험 종류 중 하나라도 켜져 있으면). */
export function shouldEscalateRisk(
  boundary: AuditBoundaryConfig | undefined,
  kinds: readonly AuditRiskKind[],
): boolean {
  return kinds.some((k) => isAuditRiskEnabled(boundary, k));
}

/** 외부(REST 바디·옛 체크포인트)에서 온 스위치를 안전한 모양으로 되돌린다. */
export function normalizeAuditBoundary(input: unknown): AuditBoundaryConfig {
  const raw = (input ?? {}) as Partial<AuditBoundaryConfig>;
  const kinds: Partial<Record<AuditRiskKind, boolean>> = {};
  for (const k of AUDIT_RISK_KINDS) {
    const v = (raw.kinds ?? {})[k];
    kinds[k] = v === undefined ? DEFAULT_AUDIT_BOUNDARY.kinds[k] !== false : v !== false;
  }
  return {
    escalateRisky: raw.escalateRisky === undefined
      ? DEFAULT_AUDIT_BOUNDARY.escalateRisky
      : raw.escalateRisky !== false,
    kinds,
  };
}

/** 아직 손대지 않은 기본 상태인가 — 체크포인트가 기본값을 직접 비교하면 기본이 바뀔 때 켜 둔 경계가 사라진다(판정은 여기 한 곳). */
export function isDefaultAuditBoundary(boundary: AuditBoundaryConfig | undefined): boolean {
  const b = boundary ?? DEFAULT_AUDIT_BOUNDARY;
  if (b.escalateRisky !== DEFAULT_AUDIT_BOUNDARY.escalateRisky) return false;
  return AUDIT_RISK_KINDS.every(
    (k) => (b.kinds?.[k] !== false) === (DEFAULT_AUDIT_BOUNDARY.kinds[k] !== false),
  );
}

/** 빈 집계(원장이 비었을 때). */
export function emptyAuditCounts(): AuditCounts {
  return { total: 0, risky: 0, denied: 0, escalated: 0, todayRisky: 0 };
}
