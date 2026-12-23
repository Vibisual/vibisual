import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import type {
  ClaudeVersionInfo,
  ClaudeInstallProgress,
  ClaudeInstallsInfo,
  WSMessage,
} from '@vibisual/shared';
import { CLAUDE_VERSION_PROBE_TIMEOUT_MS, MANAGED_ENGINE_OUTPUT_MAX_CHARS } from '@vibisual/shared';
import { logger } from '../logger.js';
import { broadcast } from '../broadcastBus.js';
import { userDefaultsService } from './userDefaultsService.js';
import { managedEngineService } from './managedEngineService.js';
import { streamDriftService } from './streamDriftService.js';
import { claudeSpawnEnv, getClaudeBin, invalidateClaudeBinCache } from './claudeBin.js';
import { buildCliInvocation } from './claudeCliRun.js';

/**
 * §5.7 #23-1 — 앱 전용 `claude` 의 판 확인과 업데이트. 갱신 대상은 앱 전용 사본 하나이고 받기·대조·점검·전환은 `managedEngineService` 가 한다.
 * 다른 설치본을 갱신하던 `<bin> update`·`npm install -g` 와 npm registry 비교는 두지 않는다 — 앱이 쓰지 않는 설치본이다.
 */

/** `--version` spawn 타임아웃 — 정상 응답은 수십 ms */
const VERSION_DETECT_TIMEOUT_MS = 2_000;

interface InstallSession {
  installId: string;
  startedAt: number;
  status: ClaudeInstallProgress['status'];
  stdout: string;
  exitCode?: number;
  newVersion?: string;
  error?: string;
}

let inflightInstall: InstallSession | null = null;

/**
 * `<bin> --version` 실행 후 stdout 에서 semver 추출.
 * 정상 출력 예: "2.1.139 (Claude Code)" 또는 "2.1.139".
 */
function detectCurrentVersion(
  binPath: string,
  timeoutMs: number = VERSION_DETECT_TIMEOUT_MS,
): Promise<{ version: string | null; error?: string }> {
  return new Promise((resolve) => {
    let resolved = false;
    // detached 를 **일부러 안 붙인다** — `--version` 은 손자를 만들지 않고 즉시 끝나는 probe 다.
    //   그룹을 새로 팔 이유가 없고, 우리도 killTree 가 아니라 단일 kill 로 회수한다.
    // 셸 경유 여부는 공용 창구가 정한다 — 네이티브 실행본까지 셸을 태우면 공백 든 설치 경로에서 깨진다.
    const invocation = buildCliInvocation(binPath, ['--version'], process.platform);
    const child = spawn(invocation.file, invocation.args, {
      shell: invocation.shell,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      // §4 (앱 전용 엔진) ⑤ — 앱 전용 실행본이면 엔진 자체 갱신을 끈다.
      env: claudeSpawnEnv(process.env, binPath),
    });
    let stdout = '';
    let stderr = '';
    child.stdout?.on('data', (c) => { stdout += c.toString(); });
    child.stderr?.on('data', (c) => { stderr += c.toString(); });

    const finish = (result: { version: string | null; error?: string }): void => {
      if (resolved) return;
      resolved = true;
      try { child.kill(); } catch { /* ignore */ }
      resolve(result);
    };

    const timer = setTimeout(() => {
      finish({ version: null, error: `--version timed out after ${timeoutMs}ms` });
    }, timeoutMs);

    child.on('error', (err) => {
      clearTimeout(timer);
      finish({ version: null, error: `spawn failed: ${err.message}` });
    });

    child.on('close', () => {
      clearTimeout(timer);
      const text = (stdout || stderr).trim();
      const match = text.match(/(\d+\.\d+\.\d+(?:[-+][\w.]+)?)/);
      if (match && match[1]) {
        finish({ version: match[1] });
      } else {
        finish({ version: null, error: text ? `unparsable: ${text.slice(0, 80)}` : 'no output' });
      }
    });
  });
}

/**
 * §4 (첫 실행 설치 온보딩) — 임의 경로의 `claude` 실행본 버전 probe 공개 창구.
 * `claudeSetupService` 가 설치 전후 판정에 쓴다(같은 spawn·파싱 규칙을 공유해 판정이 갈리지 않게).
 */
export function probeClaudeBinVersion(
  binPath: string,
  timeoutMs: number = CLAUDE_VERSION_PROBE_TIMEOUT_MS,
): Promise<{ version: string | null; error?: string }> {
  return detectCurrentVersion(binPath, timeoutMs);
}

/** semver 비교: a < b 면 true. 한쪽이라도 null/형식 불일치면 false. */
function isOutdated(current: string | null, latest: string | null): boolean {
  if (!current || !latest) return false;
  const parse = (v: string): number[] => (v.split(/[-+]/)[0] ?? '').split('.').map((n) => parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const ai: number = a[i] ?? 0;
    const bi: number = b[i] ?? 0;
    if (ai < bi) return true;
    if (ai > bi) return false;
  }
  return false;
}

/** 지금 쓰는 판과 공식 배포처 최신(`managedEngineService` 가 마지막으로 확인한 값)의 비교. 네트워크를 부르지 않는다. */
export async function getClaudeVersionInfo(): Promise<ClaudeVersionInfo> {
  const bin = getClaudeBin();
  const detected = bin.source === 'managed' ? await detectCurrentVersion(bin.binPath) : { version: null, error: 'not installed' };
  const latest = managedEngineService.status('claude').latest;
  return {
    current: detected.version,
    latest,
    // 경로만 있고 못 돌면 없는 것과 같다.
    source: detected.version ? bin.source : 'unknown',
    binPath: bin.binPath,
    isOutdated: isOutdated(detected.version, latest),
    checkedAt: Date.now(),
    detectError: detected.error,
  };
}

/** §4 — 앱 자체 버전을 **동적**으로 읽는다(하드코딩 ❌): (1) `npm_package_version` → (2) 이 모듈에서 위로 올라가며 만나는 첫 package.json 의 version. 1회 계산 후 캐시. */
let appVersionCache: string | null = null;
function readAppVersion(): string {
  if (appVersionCache !== null) return appVersionCache;
  const fromEnv = process.env['npm_package_version'];
  if (fromEnv && /^\d+\.\d+\.\d+/.test(fromEnv)) {
    appVersionCache = fromEnv;
    return appVersionCache;
  }
  try {
    let dir = path.dirname(fileURLToPath(import.meta.url));
    for (let i = 0; i < 8; i++) {
      const pkg = path.join(dir, 'package.json');
      try {
        const raw = fs.readFileSync(pkg, 'utf-8');
        const parsed = JSON.parse(raw) as { version?: unknown; name?: unknown };
        // 워크스페이스 패키지(@vibisual/server 등) 도 같은 0.x 버전을 공유하므로 첫 매치 채택.
        if (typeof parsed.version === 'string' && parsed.version.length > 0) {
          appVersionCache = parsed.version;
          return appVersionCache;
        }
      } catch {
        /* 이 레벨엔 package.json 없음/파싱불가 — 위로 */
      }
      const parent = path.dirname(dir);
      if (parent === dir) break;
      dir = parent;
    }
  } catch {
    /* fileURLToPath 실패 등 */
  }
  appVersionCache = 'unknown';
  return appVersionCache;
}

/** §4 — 옵션창 Version 탭 데이터. 지금 쓰는 앱 전용 실행본 + 앱·런타임 메타(전부 런타임 동적). */
export async function getClaudeInstallsInfo(forceRefresh = false): Promise<ClaudeInstallsInfo> {
  const bin = getClaudeBin();
  const [probed] = await Promise.all([
    bin.source === 'managed' ? detectCurrentVersion(bin.binPath, CLAUDE_VERSION_PROBE_TIMEOUT_MS) : null,
    // 자동 업데이트를 꺼 두어도 최신 칸이 비지 않게 배포처만 확인한다(받지 않는다). 실패 사유는 `managed` 가 든다.
    managedEngineService.refreshLatestForDisplay('claude', forceRefresh ? 0 : undefined).catch(() => undefined),
  ]);
  const streamDrift = streamDriftService.snapshot();
  return {
    active: probed
      ? { binPath: bin.binPath, version: probed.version, ...(probed.error ? { detectError: probed.error } : {}) }
      : null,
    appVersion: readAppVersion(),
    // §4 (앱 전용 엔진) — Version 탭 "앱 전용" 칸(지금 판 · 앞 판 · 공식 배포처 최신 · 실패 사유).
    managed: managedEngineService.status('claude'),
    // §4 (CLI 사양 추종) (8) — 이번 실행에서 처리하지 못해 버린 줄 종류.
    ...(streamDrift.length > 0 ? { streamDrift } : {}),
    runtime: {
      node: process.versions.node,
      electron: process.versions.electron,
      platform: process.platform,
      arch: process.arch,
    },
    scannedAt: Date.now(),
  };
}

function pushProgress(): void {
  if (!inflightInstall) return;
  const payload: ClaudeInstallProgress = {
    installId: inflightInstall.installId,
    status: inflightInstall.status,
    stdout: inflightInstall.stdout,
    exitCode: inflightInstall.exitCode,
    newVersion: inflightInstall.newVersion,
    error: inflightInstall.error,
  };
  const msg: WSMessage = {
    type: 'claude_install_progress',
    timestamp: Date.now(),
    payload,
  };
  broadcast(msg);
}

/**
 * §4 (앱 전용 엔진) — 앱 전용 사본을 최신으로 맞추고, 진행을 기존 `claude_install_progress` 에 싣는다
 * (새 WS ❌ — Version 탭의 [지금 업데이트] 진행 칸이 그대로 보인다).
 */
function runManagedClaudeUpdate(session: InstallSession, manual: boolean): void {
  session.status = 'running';
  pushProgress();
  const append = (line: string): void => {
    if (inflightInstall !== session) return;
    const next = `${session.stdout}${line}\n`;
    session.stdout = next.length > MANAGED_ENGINE_OUTPUT_MAX_CHARS ? next.slice(-MANAGED_ENGINE_OUTPUT_MAX_CHARS) : next;
    pushProgress();
  };
  void managedEngineService.ensureLatest('claude', { manual, report: append }).then((result) => {
    if (inflightInstall !== session) return;
    invalidateClaudeBinCache();
    const ok = result.outcome === 'installed' || result.outcome === 'up-to-date' || result.outcome === 'skipped-rolled-back';
    session.status = ok ? 'done' : 'error';
    session.exitCode = ok ? 0 : 1;
    if (result.version) session.newVersion = result.version;
    if (!ok) session.error = result.error ?? 'update failed';
    pushProgress();
    const settled = getInflightInstall();
    inflightInstall = null;
    // 실행본이 실제로 바뀐 경우에만 CLI 파생 캐시를 다시 태운다(헛된 재스캔 방지).
    if (settled && result.outcome === 'installed') emitInstallSettled(settled);
  });
}

/**
 * Claude Code 업데이트 실행 + WS 진행 push — 앱 전용 사본을 공식 배포처에서 받아 점검을 통과하면 바꾼다. 동시 호출은 같은 in-flight installId 를 나눈다.
 * `manual=false`(켤 때 자동)는 사용자가 되돌린 판으로 다시 가지 않는다.
 */
export function installLatestClaude(opts: { manual?: boolean } = {}): ClaudeInstallProgress {
  if (inflightInstall) {
    // 진행 중 — 즉시 현재 상태만 반환. 클라는 WS 로 후속 push 받음.
    return {
      installId: inflightInstall.installId,
      status: inflightInstall.status,
      stdout: inflightInstall.stdout,
      exitCode: inflightInstall.exitCode,
      newVersion: inflightInstall.newVersion,
      error: inflightInstall.error,
    };
  }

  const session: InstallSession = {
    installId: randomUUID(),
    startedAt: Date.now(),
    status: 'starting',
    stdout: '',
  };
  inflightInstall = session;

  runManagedClaudeUpdate(session, opts.manual !== false);
  return { installId: session.installId, status: session.status, stdout: session.stdout };
}

// §4 — 설치/갱신 완료 알림. CLI 가 바뀌면 CLI 에서 파생된 캐시(로그인 판정·모델 레지스트리·effort 등급·내장 슬래시 명령)가 통째로 낡는다.
// 앱을 켠 뒤 CLI 가 깔리거나 바뀌는 순간을 알리는 창구다 — 없으면 갓 설치한 사용자는 다음 실행까지 로그인 창도 못 보고 모델 목록도 빈다.

type InstallSettledListener = (progress: ClaudeInstallProgress) => void;
const installSettledListeners = new Set<InstallSettledListener>();

/**
 * **실행본이 실제로 바뀐** 순간 알림 — 실패·이미 최신은 바뀐 게 없으므로 발화하지 않는다(헛된 재스캔 방지).
 * 해제 함수를 돌려준다.
 */
export function onClaudeInstallSettled(listener: InstallSettledListener): () => void {
  installSettledListeners.add(listener);
  return () => installSettledListeners.delete(listener);
}

function emitInstallSettled(progress: ClaudeInstallProgress): void {
  for (const l of installSettledListeners) {
    try {
      l(progress);
    } catch (err) {
      logger.warn(`[claudeVersionService] settled listener failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/**
 * §4 (CLI 자동 업데이트) — 앱을 켤 때 + 6시간마다 앱 전용 사본을 최신으로 맞춘다.
 * 건너뛰는 경우: 사용자가 껐다(`UserDefaults.claudeAutoUpdate.enabled === false`) · Claude 를 쓰지 않는 PC(`autoGate`) · 이미 최신이거나 최신을 못 읽음.
 * ⚠ 앱 자체 자동 업데이트(§4, electron-updater)와는 무관하다.
 */
export async function autoUpdateClaudeIfEnabled(): Promise<{ started: boolean; reason?: string }> {
  if (userDefaultsService.get().claudeAutoUpdate?.enabled === false) {
    return { started: false, reason: 'disabled' };
  }
  // 먼저 최신 판만 보고(받지 않는다), 이미 있으면 진행 칸을 건드리지 않는다 — 매번 "끝남"이 뜨지 않게.
  const gate = managedEngineService.autoGate('claude');
  if (gate !== 'ok') return { started: false, reason: gate };
  const peek = await managedEngineService.peekLatest('claude');
  if (peek.error) return { started: false, reason: 'lookup-failed' };
  if (peek.installed) return { started: false, reason: peek.rolledBack ? 'rolled-back' : 'up-to-date' };
  logger.info(`[claudeVersionService] app-managed update: → ${peek.latest ?? '?'}`);
  installLatestClaude({ manual: false });
  return { started: true };
}

export function getInflightInstall(): ClaudeInstallProgress | null {
  if (!inflightInstall) return null;
  return {
    installId: inflightInstall.installId,
    status: inflightInstall.status,
    stdout: inflightInstall.stdout,
    exitCode: inflightInstall.exitCode,
    newVersion: inflightInstall.newVersion,
    error: inflightInstall.error,
  };
}
