import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CLAUDE_MANAGED_SPAWN_ENV, type ClaudeBinSource } from '@vibisual/shared';
import { logger } from '../logger.js';
import { findManagedBin, isManagedEngineBin, pickManagedVersions, scanManagedVersions } from './managedEngineLayout.js';
import { claudeAccountEnv } from './claudeAccounts.js';

export type { ClaudeBinSource };

export interface ClaudeBinInfo {
  binPath: string;
  source: ClaudeBinSource;
}

/** §4 — 발견된 설치본 후보(버전 probe 전, 경로+출처만). */
export interface ClaudeBinCandidate {
  binPath: string;
  source: Exclude<ClaudeBinSource, 'unknown'>;
}

const IS_WIN = process.platform === 'win32';
/** 확장 번들/네이티브 바이너리 파일명 — Windows 만 `.exe`. */
const BIN_FILE = IS_WIN ? 'claude.exe' : 'claude';
/** VS Code(및 변종) 확장 폴더 이름 접두사 — 뒤에 `<version>-<platform>` 이 붙는다. */
const EXT_DIR_PREFIX = 'anthropic.claude-code-';

/**
 * §4 (실행본 자가 복구) — 낙관적 폴백(`'claude'`)일 때 다시 찾는 간격(ms).
 * 절대경로는 `isUsableBin()` stat 1회로 확인하지만 bare `'claude'` 는 stat 할 대상이 없고, 매 호출 PATH 전수 스캔은 못 하므로 이 간격으로만 재탐색한다(앱 밖 설치 직후에도 다음 spawn 이 잡는다).
 */
const CLAUDE_BIN_REVALIDATE_MS = 1_000;

/**
 * §4 — 옵션창 Version 탭에서 고른 override 경로의 SSOT. `userDefaultsService` 와 같은 글로벌 파일을 **동기로 직접** 읽는다 —
 * `resolveClaudeBin` 이 모듈 로드 때 top-level const 로 불리므로 서비스 import(초기화 순서·순환 위험)를 피해 자급한다.
 */
const USER_DEFAULTS_FILE = path.join(os.homedir(), '.vibisual', 'user-defaults.json');

/** override 경로 읽기 — 미설정/파일없음/파싱실패 시 null. 존재·파일 검증은 호출 측에서. */
export function readClaudeBinOverride(): string | null {
  try {
    const raw = fs.readFileSync(USER_DEFAULTS_FILE, 'utf-8');
    const parsed = JSON.parse(raw) as { claudeBinPath?: unknown };
    const p = parsed?.claudeBinPath;
    if (typeof p === 'string' && p.trim().length > 0) return p.trim();
  } catch {
    /* 파일 없음/파싱 실패 — override 없음 */
  }
  return null;
}

/**
 * §4 (실행본 자가 복구) — override 되쓰기 창구 **주입**. 이 모듈은 파일을 직접 읽어 자급하지만, 승계(확장 자동 갱신 추종)의 쓰기를 직접 하면
 * `userDefaultsService` 의 in-memory 사본이 다음 저장 때 되돌린다 — 그래서 쓰기만 부팅 때 주입받는다. 미배선이면 승계는 되고 되쓰기만 생략된다.
 */
let overrideWriter: ((nextPath: string) => void) | null = null;

/** 서버 부팅에서 `userDefaultsService.update({ claudeBinPath })` 로 배선한다. null 로 해제. */
export function setClaudeBinOverrideWriter(fn: ((nextPath: string) => void) | null): void {
  overrideWriter = fn;
}

/** 승계된 경로를 사용자 설정에 되쓴다 — 창구가 없으면 조용히 넘어간다(해석 결과는 이미 유효). */
function persistClaudeBinOverride(nextPath: string): void {
  if (!overrideWriter) return;
  try {
    overrideWriter(nextPath);
  } catch (err) {
    logger.warn(`[claudeBin] override persist failed: ${err instanceof Error ? err.message : String(err)}`);
  }
}

/**
 * §4 (첫 실행 설치 온보딩) — **공식 네이티브 인스톨러가 관리하는 설치 위치**. 이 아래 실행본이 `'native'` 출처다.
 * 우리가 깔고(`claudeSetupService`) `<bin> update` 로 갱신할 수 있는 유일한 부류라 사용자 override 다음으로 우선한다(VS Code 확장 번들은 마켓 밖에서 갱신할 수 없어 뒤로 간다).
 * `~/.local/bin`(공식 런처, `~/.local/share/claude/versions/…` 심볼릭) · `~/.local/share/claude`(버전 저장소) · `~/.claude/local`(`claude migrate-installer` 가 옮긴 설치본).
 */
function nativeInstallRoots(): string[] {
  const home = os.homedir();
  return [
    path.join(home, '.local', 'bin'),
    path.join(home, '.local', 'share', 'claude'),
    path.join(home, '.claude', 'local'),
  ];
}

/** 경로가 네이티브 설치 루트 아래인가 (대소문자는 Windows 만 무시). */
function isUnderNativeRoot(binPath: string): boolean {
  const norm = (p: string): string => (IS_WIN ? p.toLowerCase() : p);
  const target = norm(path.resolve(binPath));
  return nativeInstallRoots().some((root) => {
    const r = norm(path.resolve(root));
    return target === r || target.startsWith(r + path.sep);
  });
}

/** 네이티브 인스톨러가 깐 실행본 절대경로 — 없으면 null. 런처(`~/.local/bin`) 우선. */
function findNativeBin(): string | null {
  const home = os.homedir();
  const candidates = [
    path.join(home, '.local', 'bin', BIN_FILE),
    path.join(home, '.claude', 'local', BIN_FILE),
  ];
  for (const c of candidates) {
    if (isUsableBin(c)) return c;
  }
  return null;
}

/**
 * VS Code 본체 + 변종 IDE 의 `extensions` 디렉터리 후보.
 * 존재하는 것만 스캔하므로 다 넣어도 비용 없음. (mac/Linux/Win 모두 home 기준 동일 레이아웃)
 */
function vscodeExtensionDirs(): string[] {
  const home = os.homedir();
  return [
    '.vscode',           // VS Code stable
    '.vscode-insiders',  // VS Code Insiders
    '.vscode-oss',       // VSCodium
    '.vscode-server',    // Remote-SSH / devcontainer / code-server
    '.cursor',           // Cursor (VS Code fork — Claude Code 사용자 다수)
    '.windsurf',         // Windsurf (VS Code fork)
  ].map((b) => path.join(home, b, 'extensions'));
}

/**
 * §4 (실행본 자가 복구) — VS Code 가 **폐기 표시한** 확장 폴더 이름(소문자) 집합.
 * VS Code(와 변종)는 갱신 때 옛 폴더를 바로 지우지 않고 `<extensions>/.obsolete`(`{"<폴더 이름>": true}`)에 적었다가 다음 시작 때 지운다 — "폴더가 사라지면 승계"만으로는 못 따라간다(실측 2026-10-04: 2.1.288 설치 이튿날에도 새 에이전트가 전부 2.1.285).
 * 홈의 로컬 파일을 읽기만 한다(네트워크·토큰·실행본 문자열 무관 — 법적 안전선). 소문자로 접는 것은 경로가 아니라 확장 식별자라서다(VS Code 도 대소문자 없이 비교). 파일이 없거나 깨졌으면 빈 집합.
 */
function readObsoleteExtensionFolders(extensionsDir: string): Set<string> {
  const out = new Set<string>();
  try {
    const parsed = JSON.parse(fs.readFileSync(path.join(extensionsDir, '.obsolete'), 'utf-8')) as unknown;
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      for (const [folderName, flagged] of Object.entries(parsed as Record<string, unknown>)) {
        if (flagged) out.add(folderName.toLowerCase());
      }
    }
  } catch {
    /* 없음/깨짐 — 폐기 표시 없음 */
  }
  return out;
}

/** 확장 폴더 이름(`anthropic.claude-code-<ver>[-<platform>]`)의 숫자 버전 마디 — 못 읽으면 null. */
function extensionFolderVersion(folderName: string): number[] | null {
  const ver = /^(\d+(?:\.\d+)*)/.exec(folderName.slice(EXT_DIR_PREFIX.length))?.[1];
  return ver ? ver.split('.').map(Number) : null;
}

/**
 * 확장 폴더 정렬 — **버전 숫자** 내림차순(최신이 앞). 문자열 비교면 `2.1.99` 를 `2.1.288` 보다 새것으로 봐, 자릿수가 바뀌는 갱신마다 옛 번들을 고른다.
 * 버전이 같으면(플랫폼 접미사만 다름) 이름 내림차순.
 */
function compareExtensionFoldersNewestFirst(a: string, b: string): number {
  const va = extensionFolderVersion(a);
  const vb = extensionFolderVersion(b);
  if (va && vb) {
    for (let i = 0; i < Math.max(va.length, vb.length); i++) {
      const d = (vb[i] ?? 0) - (va[i] ?? 0);
      if (d !== 0) return d;
    }
  } else if (va || vb) {
    return va ? -1 : 1; // 버전을 읽을 수 있는 쪽이 앞
  }
  return a < b ? 1 : a > b ? -1 : 0;
}

/**
 * **한 `extensions` 디렉터리 안**의 확장 번들 실행본(`<ext>/resources/native-binary/claude(.exe)`, OS 무관) — 최신 버전 먼저.
 * 기본은 살아 있는 번들만 — `.obsolete` 에 폐기 표시된 폴더는 디스크에 남아도 고르지 않는다. `obsolete=true` 면 폐기 표시된 것만(최후 수단용).
 */
function listExtensionBinsIn(extensionsDir: string, obsolete = false): string[] {
  let entries: string[];
  try {
    entries = fs.readdirSync(extensionsDir);
  } catch {
    return []; // 해당 IDE 미설치
  }
  const doomed = readObsoleteExtensionFolders(extensionsDir);
  const matches = entries
    .filter((d) => d.startsWith(EXT_DIR_PREFIX) && doomed.has(d.toLowerCase()) === obsolete)
    .sort(compareExtensionFoldersNewestFirst);
  const out: string[] = [];
  for (const m of matches) {
    const bin = path.join(extensionsDir, m, 'resources', 'native-binary', BIN_FILE);
    if (isUsableBin(bin)) out.push(bin);
  }
  return out;
}

/**
 * VS Code(및 변종) 확장이 번들한 claude 바이너리 — **모든** 매칭 반환(버전·IDE 별 다수 가능).
 * `obsolete` 의 뜻은 `listExtensionBinsIn` 과 같다(기본 = 살아 있는 번들만).
 */
function listVscodeExtensionBins(obsolete = false): string[] {
  const out: string[] = [];
  for (const extDir of vscodeExtensionDirs()) out.push(...listExtensionBinsIn(extDir, obsolete));
  return out;
}

/** VS Code(및 변종) 확장이 번들한 claude 바이너리 절대경로 — 없으면 null (최신 우선, 폐기 표시 제외). */
function findVscodeExtensionBin(): string | null {
  return listVscodeExtensionBins()[0] ?? null;
}

/**
 * 확장 번들 실행본 경로를 `extensions` 디렉터리와 확장 폴더 이름으로 나눈다 — 아니면 null.
 * `<extensions>/anthropic.claude-code-<ver>/resources/native-binary/claude(.exe)`
 *   → `{ extensionsDir: <extensions>, folderName: anthropic.claude-code-<ver> }`
 */
function locateExtensionFolder(binPath: string): { extensionsDir: string; folderName: string } | null {
  const parts = path.resolve(binPath).split(path.sep);
  const i = parts.findIndex((seg) => seg.toLowerCase().startsWith(EXT_DIR_PREFIX));
  const folderName = parts[i];
  if (i <= 0 || !folderName) return null;
  return { extensionsDir: parts.slice(0, i).join(path.sep), folderName };
}

/** 확장 번들 실행본이 VS Code 의 폐기 표시(`.obsolete`) 대상인가 — 확장 번들이 아니면 false. */
function isObsoleteExtensionBin(binPath: string): boolean {
  if (!path.isAbsolute(binPath) || classifyClaudeBinSource(binPath) !== 'vscode-extension') return false;
  const loc = locateExtensionFolder(binPath);
  return loc != null && readObsoleteExtensionFolders(loc.extensionsDir).has(loc.folderName.toLowerCase());
}

/**
 * §4 (실행본 자가 복구) — **확장 자동 갱신 승계**. VS Code 는 갱신 때 새 버전 폴더를 만들고 옛 폴더를 지우거나 `.obsolete` 에 표시만 해 둔다 — 어느 쪽이든 Version 탭의 override 는 밀려난 번들이 된다.
 * 그 선택은 "이 확장 번들"이지 "그 버전 숫자"가 아니므로 같은 `extensions` 디렉터리의 살아 있는 최신 번들로 잇는다.
 * 승계할 게 없으면 null — 호출 측이 정한다(사라졌으면 자동 우선순위로 폴백, 폐기 표시만이면 그대로 사용).
 */
export function succeedStaleExtensionOverride(override: string): string | null {
  if (classifyClaudeBinSource(override) !== 'vscode-extension') return null;
  const loc = locateExtensionFolder(override);
  if (!loc) return null;
  const next = listExtensionBinsIn(loc.extensionsDir)[0];
  if (!next) return null;
  return normalizeForDedup(next) === normalizeForDedup(override) ? null : next;
}

/** PATH + 잘 알려진 네이티브/패키지 위치의 claude 후보 절대경로 목록 (존재 검증 전 후보). */
function pathAndKnownCandidates(): string[] {
  const home = os.homedir();
  const candidates: string[] = [];

  // 1) PATH 디렉터리 스캔
  const pathEntries = (process.env.PATH ?? '').split(IS_WIN ? ';' : ':').filter(Boolean);
  if (IS_WIN) {
    const exts = (process.env.PATHEXT ?? '.EXE;.CMD;.BAT').split(';').map((e) => e.trim()).filter(Boolean);
    for (const dir of pathEntries) {
      for (const ext of exts) candidates.push(path.join(dir, `claude${ext.toLowerCase()}`));
    }
  } else {
    for (const dir of pathEntries) candidates.push(path.join(dir, 'claude'));
  }

  // 2) 잘 알려진 설치 위치 (PATH 미상속 GUI 앱 보완)
  const known = IS_WIN
    ? [
        path.join(home, '.local', 'bin', 'claude.exe'),
        path.join(home, 'AppData', 'Local', 'Programs', 'claude', 'claude.exe'),
        path.join(home, '.claude', 'local', 'claude.exe'),
        path.join(process.env.APPDATA ?? path.join(home, 'AppData', 'Roaming'), 'npm', 'claude.cmd'),
      ]
    : [
        path.join(home, '.local', 'bin', 'claude'),       // 공식 네이티브 인스톨러
        path.join(home, '.claude', 'local', 'claude'),    // migrate-installer
        '/opt/homebrew/bin/claude',                       // Apple Silicon Homebrew
        '/usr/local/bin/claude',                          // Intel Homebrew / 수동
        '/usr/bin/claude',
        path.join(home, '.npm-global', 'bin', 'claude'),  // npm prefix 커스텀
      ];
  candidates.push(...known);
  return candidates;
}

/** 존재(+posix 실행권한) 검증 — 통과한 절대경로면 반환. */
function isUsableBin(c: string): boolean {
  try {
    const st = fs.statSync(c);
    if (!st.isFile()) return false;
    if (IS_WIN) return true;
    try {
      fs.accessSync(c, fs.constants.X_OK);
      return true;
    } catch {
      return false;
    }
  } catch {
    return false;
  }
}

/**
 * PATH + 잘 알려진 네이티브/패키지 설치 위치에서 claude 절대경로 탐색 (sync).
 * GUI 런치 앱은 사용자 셸 PATH 를 상속하지 않을 수 있어(특히 macOS) 알려진 위치로 보완한다.
 */
function findOnPathOrKnownLocations(): string | null {
  for (const c of pathAndKnownCandidates()) {
    if (isUsableBin(c)) return c;
  }
  return null;
}

/** §4 — 임의 바이너리 경로의 출처 분류(override·discovery 표시용). `'native'` 를 먼저 본다 — 우선순위 판정과 같은 기준을 쓰려고. */
export function classifyClaudeBinSource(binPath: string): Exclude<ClaudeBinSource, 'unknown'> {
  // §4 (앱 전용 엔진) — 앱이 받아 깐 사본을 가장 먼저 본다(우선순위 판정과 같은 기준).
  if (isManagedEngineBin('claude', binPath)) return 'managed';
  if (isUnderNativeRoot(binPath)) return 'native';
  // 디스크에 저장된 override 는 `/` 표기로 들어올 수 있다(사용자가 손으로 고쳤거나 다른 OS 표기).
  // 구분자를 OS 표준으로 맞춘 뒤 봐야 확장 번들을 놓치지 않는다 — 승계(자동 갱신 추종)가 이 판정에 걸려 있다.
  const lower = (path.isAbsolute(binPath) ? path.resolve(binPath) : binPath).toLowerCase();
  const isExt =
    lower.includes(EXT_DIR_PREFIX) &&
    lower.includes(`${path.sep}resources${path.sep}native-binary${path.sep}`.toLowerCase());
  return isExt ? 'vscode-extension' : 'path';
}

/** realpath 정규화 (심볼릭/대소문자 dedupe용). 실패 시 입력 그대로. Windows 는 lower-case. */
function normalizeForDedup(p: string): string {
  let real = p;
  try {
    real = fs.realpathSync.native(p);
  } catch {
    try { real = fs.realpathSync(p); } catch { /* keep p */ }
  }
  return IS_WIN ? real.toLowerCase() : real;
}

/**
 * §4 — PC 에 깔린 **모든** claude 설치본 후보(버전 probe 전). 출처 우선순위(vscode-extension → path/known)로 모으고 realpath 로 겹침을 없앤다.
 * `CLAUDE_INSTALL_SCAN_MAX` 는 호출 측(claudeVersionService)이 적용한다.
 */
export function discoverAllClaudeBins(): ClaudeBinCandidate[] {
  const out: ClaudeBinCandidate[] = [];
  const seen = new Set<string>();

  const push = (binPath: string, source: Exclude<ClaudeBinSource, 'unknown'>): void => {
    if (!isUsableBin(binPath)) return;
    const key = normalizeForDedup(binPath);
    if (seen.has(key)) return;
    seen.add(key);
    out.push({ binPath, source });
  };

  // §4 (앱 전용 엔진) — 앱이 받아 깐 판들이 맨 앞이다(지금 판 → 앞 판 → 나머지). resolveClaudeBin 의
  // 우선순위와 같은 순서라, 목록 첫 줄이 곧 "지금 활성일 가능성이 가장 높은 것"이 된다.
  const managedEntries = scanManagedVersions('claude');
  const { active: managedActive, previous: managedPrevious } = pickManagedVersions(managedEntries);
  for (const e of [managedActive, managedPrevious, ...managedEntries]) {
    if (e) push(e.binPath, 'managed');
  }
  // §4 (첫 실행 설치 온보딩) — 그다음 네이티브(공식 인스톨러 위치).
  const nativeBin = findNativeBin();
  if (nativeBin) push(nativeBin, 'native');
  // 폐기 표시(`.obsolete`)된 확장 번들은 올리지 않는다 — 고르는 즉시 같은 확장의 새 번들로 승계되니
  // 고를 수 없는 선택지다. 그래도 그것이 지금 활성이면 `getClaudeInstallsInfo` 가 목록 앞에 보강한다.
  for (const bin of listVscodeExtensionBins()) push(bin, 'vscode-extension');
  for (const c of pathAndKnownCandidates()) push(c, classifyClaudeBinSource(c));

  return out;
}

/**
 * §5.7 #23-1 / §4 — `claude` CLI 바이너리 위치 + 출처 판정 SSOT(멀티플랫폼). spawn(`subAgentManager`)·버전/업데이트(`claudeVersionService`)가 같은 경로를 쓴다. **동기 함수 유지** — 여러 서비스가 모듈 로드 시 top-level 로 부르므로 async 화 금지(탐색은 전부 sync fs).
 * 우선순위 0) 사용자 override(`UserDefaults.claudeBinPath` — 파일이 있으면 최우선, 사라졌으면 자동 폴백, 확장 번들이 사라졌거나 `.obsolete` 면 같은 확장의 새 번들로 승계. 확장 번들을 쓰려면 여기서 고른다)
 * → 0') 앱 전용 사본(`~/.vibisual/cli-engines/claude/versions/<판>`, 'managed' — 앱이 받아 점검한 판) → 1) 네이티브 인스톨러 설치본(`~/.local/bin`·`~/.claude/local`, 'native' — `<bin> update` 로 갱신 가능한 유일한 출처)
 * → 2) VS Code(및 변종) 확장 번들('vscode-extension' — 마켓 밖 갱신 ❌) → 3) PATH/알려진 설치 위치('path') → 3') `.obsolete` 확장 번들(다른 설치본이 없을 때만)
 * → 4) 'claude' 문자열 + source='path'(낙관 — spawn 이 ENOENT 를 던지고, `--version` 실패 시 `claudeVersionService` 가 'unknown' 으로 내린다).
 */
export function resolveClaudeBin(): ClaudeBinInfo {
  const override = readClaudeBinOverride();
  // §4 (앱 전용 엔진) — 앱 전용 폴더 안을 가리키는 선택은 "자동"과 같다(그 판 경로로 굳히면 앱이 판을 바꿔도
  //   옛 판에 남는다). 아래 0') 이 지금 판을 고른다.
  if (override && !isManagedEngineBin('claude', override)) {
    const usable = isUsableBin(override);
    if (usable && !isObsoleteExtensionBin(override)) {
      return { binPath: override, source: classifyClaudeBinSource(override) };
    }
    // §4 (실행본 자가 복구) — 확장 자동 갱신으로 override 번들이 밀려났으면(폴더 삭제 또는 `.obsolete` 표시) 같은 확장의 최신 번들로 승계하고 저장된 경로도 되쓴다.
    // 되쓰지 않으면 Version 탭의 `selected` 판정이 갱신 때마다 어긋난다.
    const successor = succeedStaleExtensionOverride(override);
    if (successor) {
      logger.info(`[claudeBin] override succeeded to updated extension bundle: ${override} → ${successor}`);
      persistClaudeBinOverride(successor);
      return { binPath: successor, source: 'vscode-extension' };
    }
    // 폐기 표시만 됐고 이을 번들이 없으면(확장 제거 대기 등) 사용자가 고른 그대로 쓴다 —
    //   폴더가 실제로 지워지면 그때 아래 자동 우선순위로 넘어간다.
    if (usable) return { binPath: override, source: classifyClaudeBinSource(override) };
  }

  // §4 (앱 전용 엔진) — 앱이 받아 깔고 판을 맡는 사본. 없으면(첫 받기 전 · 오프라인 · 받기 실패) 아래 종전 탐색.
  const managed = findManagedBin('claude');
  if (managed) return { binPath: managed, source: 'managed' };

  const native = findNativeBin();
  if (native) return { binPath: native, source: 'native' };

  const ext = findVscodeExtensionBin();
  if (ext) return { binPath: ext, source: 'vscode-extension' };

  const found = findOnPathOrKnownLocations();
  if (found) return { binPath: found, source: 'path' };

  // 폐기 표시된 확장 번들은 최후 수단 — VS Code 가 곧 지울 폴더라 다른 설치본이 하나라도 있으면 그쪽을
  // 쓰지만, 이것밖에 없을 때 bare 'claude'(= ENOENT) 로 떨어뜨리면 아직 도는 실행본을 버리게 된다.
  const doomed = listVscodeExtensionBins(true)[0];
  if (doomed) return { binPath: doomed, source: 'vscode-extension' };

  // 낙관적 폴백 — bare 'claude'. spawn PATH 해석에 맡기고, --version 검증 실패 시 호출 측이 'unknown' 격하.
  return { binPath: 'claude', source: 'path' };
}

// §4 (첫 실행 설치 온보딩) — 지연 해석 + 명시 무효화. 모듈 로드 때 1회 캡처하면 앱 안에서 CLI 를 깐 뒤에도 폴백 `'claude'` 가 남아 재시작 전까지 에이전트를 못 띄운다.
// 그래서 호출 시점에 해석해 캐시하되(매 spawn PATH 전수 스캔 ❌), 값이 바뀔 수 있는 지점에서 버린다:
// ① 설치 완료(`claudeSetupService`) ② Version 탭에서 실행본을 바꿈 ③ 캐시가 가리키는 파일이 사라짐(stat 1회) ④ 캐시가 가리키는 확장 번들이 `.obsolete` 에 폐기 표시됨.
// ③: VS Code 확장 자동 갱신은 옛 폴더를 지운다 — 실측(2026-08-19) `2.1.234` → `2.1.235` 뒤 모든 spawn 이 `ENOENT`(libuv `-4058`)로 죽고 재시작 전까지 복구되지 않았다.
// ④: 옛 폴더를 지우기 전 `.obsolete` 에만 적어 둔 사이엔 ③ 이 발동하지 않는다 — 실측(2026-10-04) 2.1.288 설치 이튿날에도 새 spawn 이 전부 2.1.285 였다.

let cachedBin: ClaudeBinInfo | null = null;
/** `cachedBin` 을 해석한 시각 — 낙관적 폴백(`'claude'`)·최후 수단 번들의 재탐색 간격 판정에만 쓴다. */
let cachedAt = 0;
/** `cachedBin` 이 해석 시점에 이미 폐기 표시된 번들이었나(= 다른 설치본이 없어 최후 수단으로 고른 것). */
let cachedObsolete = false;

/** 캐시된 해석 결과가 **아직 그 자리에 있는가**. */
function isCachedBinStillThere(info: ClaudeBinInfo, now: number): boolean {
  // 낙관적 폴백(bare `'claude'`)은 stat 할 대상이 없다 — 간격을 두고 다시 찾아본다.
  if (!path.isAbsolute(info.binPath)) return now - cachedAt < CLAUDE_BIN_REVALIDATE_MS;
  if (!isUsableBin(info.binPath)) return false;
  // ④ 폐기 표시된 번들을 알고 든 경우(이을 것이 없었다) — 폴백처럼 간격을 두고 다시 찾아본다.
  if (cachedObsolete) return now - cachedAt < CLAUDE_BIN_REVALIDATE_MS;
  // ④ 들고 있던 번들에 VS Code 가 그 사이 폐기 표시를 했다 — 폴더는 남아 있어도 새 번들로 옮긴다.
  return !isObsoleteExtensionBin(info.binPath);
}

/**
 * 지금 이 앱이 쓰는 `claude` 실행본 — **캐시된 해석 결과**. spawn·probe 전 콜사이트가 이것을 쓴다.
 * 첫 호출에 `resolveClaudeBin()` 을 돌리고, 이후에는 무효화되거나 **그 파일이 사라지기 전까지**
 * 같은 값을 돌려준다.
 */
export function getClaudeBin(): ClaudeBinInfo {
  const now = Date.now();
  if (cachedBin && isCachedBinStillThere(cachedBin, now)) return cachedBin;

  const prev = cachedBin;
  cachedBin = resolveClaudeBin();
  cachedAt = now;
  cachedObsolete = isObsoleteExtensionBin(cachedBin.binPath);
  if (prev && prev.binPath !== cachedBin.binPath) {
    // 앱이 도는 중에 실행본이 바뀐 유일한 흔적 — 이 줄이 없으면 다음 사람이 또 처음부터 추적해야 한다.
    logger.warn(
      `[claudeBin] resolved binary changed while running: ${prev.binPath} (${prev.source})`
      + ` → ${cachedBin.binPath} (${cachedBin.source})`,
    );
  }
  return cachedBin;
}

/** 실행본이 바뀔 수 있는 시점(설치 완료 · override 변경 · spawn ENOENT)에 캐시를 버린다. */
export function invalidateClaudeBinCache(): void {
  cachedBin = null;
  cachedAt = 0;
  cachedObsolete = false;
}

/**
 * §4 (실행본 자가 복구) — **spawn 실패가 ENOENT 면 든 경로가 사라진 것**이라 캐시를 버린다.
 * `getClaudeBin()` 사전 확인과 `spawn()` 사이의 틈(그 사이 확장 갱신이 끝난 경우)과 bare `'claude'` 로 띄운 경우를 함께 받는다. 다음 호출이 재해석한다.
 * @returns ENOENT 로 캐시를 버렸으면 true — 호출 측이 다시 태울지를 이 값으로 정한다.
 */
export function noteClaudeSpawnFailure(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (code !== 'ENOENT' && !message.includes('ENOENT')) return false;
  logger.warn(`[claudeBin] spawn ENOENT — cached binary is gone, re-resolving on next use: ${message}`);
  invalidateClaudeBinCache();
  return true;
}

/**
 * §4 (앱 전용 엔진) ⑤ — 띄울 때 얹을 환경. **앱 전용이면 엔진 자체 갱신을 끈다**(`DISABLE_UPDATES=1`), 아니면 빈 객체.
 * 판은 앱이 바꾼다 — 공식 위치 밖 실행본이 자기 갱신을 하면 사용자의 `~/.local/bin` 을 건드릴 수 있다. 사용자가 고른 자기 설치본에는 얹지 않으므로 판정은 **경로**(앱 전용 폴더 안인가)로 한다.
 */
export function claudeManagedEnvFor(binPath: string): Record<string, string> {
  return isManagedEngineBin('claude', binPath) ? { ...CLAUDE_MANAGED_SPAWN_ENV } : {};
}

/**
 * claude 스폰 환경 — `base`(기본 `process.env`) 위에 고른 계정(§4 Claude 계정 여러 개)과 `claudeManagedEnvFor` 를 얹는다. 얹을 것이 없으면 `base` 그대로.
 * 모든 claude 스폰 자리(헤드리스·Agent View·보조 서비스·probe)가 이것 하나를 탄다 — 하나라도 빠지면 그 자리에서만 엔진이 스스로 판을 바꾸거나 다른 계정으로 돈다.
 * 호출자가 `CLAUDE_CONFIG_DIR` 를 직접 바꿔 넘겼으면(격리 점검 등) 계정은 얹지 않는다. `accountId` 는 특정 슬롯을 재는 자리만 준다.
 */
export function claudeSpawnEnv(
  base: NodeJS.ProcessEnv = process.env,
  binPath: string = getClaudeBin().binPath,
  accountId?: string,
): NodeJS.ProcessEnv {
  const account = base['CLAUDE_CONFIG_DIR'] === process.env['CLAUDE_CONFIG_DIR'] ? claudeAccountEnv(accountId) : {};
  const extra = { ...account, ...claudeManagedEnvFor(binPath) };
  return Object.keys(extra).length > 0 ? { ...base, ...extra } : base;
}
