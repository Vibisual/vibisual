/**
 * §4 Claude 계정 여러 개 — 계정마다 `CLAUDE_CONFIG_DIR` 슬롯 하나. 한 번 로그인해 두면 이후는 고르기만 한다.
 * 자격증명은 CLI 가 슬롯 안에 쓴다 — 여기는 폴더·링크·고른 id 만 만진다(토큰 읽기·복사 ❌).
 * 공유 항목(대화 기록·세션 생존 파일·스킬·설정)은 호스트 `~/.claude` 로 이어, 어느 계정으로 띄워도 캔버스·훅·스킬이 같다.
 * 이 모듈은 `claudeBin`(spawn 환경)이 부르므로 `claudeBin`·`claudeCliRun` 을 import 하지 않는다(순환).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  CLAUDE_ACCOUNT_DEFAULT_ID,
  CLAUDE_ACCOUNTS_DIR_NAME,
  CLAUDE_ACCOUNT_SHARED_DIRS,
  CLAUDE_ACCOUNT_REQUIRED_DIRS,
  CLAUDE_ACCOUNT_SHARED_FILES,
  CLAUDE_ACCOUNT_SEED_CONFIG_KEYS,
  CLAUDE_ACCOUNT_SPAWN_ENV,
  autoCompactWindowsOf,
  claudeAccountLinkType,
  isClaudeAccountSlotDirName,
  isPathWithin,
  newClaudeAccountId,
  withAutoCompactWindow,
} from '@vibisual/shared';
import type { AutoCompactWindow, ClaudeAccountsState, ClaudeAuthStatus, PlatformName } from '@vibisual/shared';
import { appStateHomeDir, appStateGetClaudeAccount, appStateSetClaudeAccount } from './appState.js';
import { hostConfigHome } from './claudeConfigHomes.js';
import { HOST_PLATFORM, samePath } from './pathKey.js';
import { logger } from '../logger.js';

/** 경로 묶음 — 시험이 임시 폴더로 갈아 끼운다. */
export interface ClaudeAccountLayout {
  /** 호스트 설정 홈(`~/.claude`) — 공유 항목의 정본. */
  hostDir: string;
  /** 슬롯들이 사는 폴더. */
  rootDir: string;
  /** 호스트 `~/.claude.json` — 새 슬롯 첫 실행 값을 옮겨 올 곳(§4 (F)). */
  hostConfigJson: string;
  platform: PlatformName;
}

let layoutOverride: ClaudeAccountLayout | null = null;

export function __setClaudeAccountLayoutForTest(next: ClaudeAccountLayout | null): void {
  layoutOverride = next;
  mirrorStamps.clear();
  slotWindows.clear();
}

function layout(): ClaudeAccountLayout {
  return layoutOverride ?? {
    hostDir: hostConfigHome().dir,
    rootDir: path.join(appStateHomeDir(), CLAUDE_ACCOUNTS_DIR_NAME),
    hostConfigJson: path.join(os.homedir(), '.claude.json'),
    platform: HOST_PLATFORM,
  };
}

function lstatOrNull(p: string): fs.Stats | null {
  try {
    return fs.lstatSync(p);
  } catch {
    return null;
  }
}

/** 저장된 슬롯 id — 폴더 열거가 곧 목록이다(따로 장부 ❌). id 에 만든 시각이 들어 있어 이름순 = 만든 순. */
export function listClaudeAccountSlotIds(): string[] {
  try {
    return fs.readdirSync(layout().rootDir, { withFileTypes: true })
      .filter((e) => e.isDirectory() && isClaudeAccountSlotDirName(e.name))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

/** 슬롯 폴더. 기본 슬롯이거나 없는 슬롯이면 null. */
export function claudeAccountDir(id: string): string | null {
  if (!isClaudeAccountSlotDirName(id)) return null;
  const dir = path.join(layout().rootDir, id);
  return lstatOrNull(dir)?.isDirectory() ? dir : null;
}

/** 고른 슬롯 id. 저장된 슬롯 폴더가 사라졌으면 기본으로 읽는다(저장값은 고르기가 다시 쓸 때 고친다). */
export function getActiveClaudeAccountId(): string {
  const id = appStateGetClaudeAccount();
  return id === CLAUDE_ACCOUNT_DEFAULT_ID || claudeAccountDir(id) ? id : CLAUDE_ACCOUNT_DEFAULT_ID;
}

/** §4 (G) ③ — 슬롯마다 앱이 뜬 뒤 다시 로그인한 횟수. 같은 슬롯에서 다른 계정으로 로그인해도 지문이 달라진다. */
const reloginCounts = new Map<string, number>();

export function noteClaudeAccountRelogin(id: string): void {
  reloginCounts.set(id, (reloginCounts.get(id) ?? 0) + 1);
}

/** §4 (G) ① — 지금 claude 를 띄우면 어느 로그인으로 뜨는가. 떠 있는 자식의 스폰 때 값과 다르면 그 자식은 옛 계정이다. */
export function claudeAccountSpawnKey(): string {
  // 스폰 환경(`claudeAccountEnv`)이 고른 값을 못 읽으면 기본 계정으로 띄우므로 지문도 같이 물러선다.
  let id = CLAUDE_ACCOUNT_DEFAULT_ID;
  try {
    id = getActiveClaudeAccountId();
  } catch { /* 기본 슬롯 */ }
  return `${id}#${reloginCounts.get(id) ?? 0}`;
}

/** claude 를 띄울 때 얹을 환경. 기본 슬롯·없는 슬롯은 빈 객체(종전 그대로). `accountId` 를 안 주면 고른 슬롯. */
export function claudeAccountEnv(accountId?: string): Record<string, string> {
  // 모든 claude spawn 이 지나는 자리다 — 고른 값을 못 읽으면 막지 말고 기본 계정(종전 동작)으로 띄운다.
  try {
    const id = accountId ?? getActiveClaudeAccountId();
    const dir = claudeAccountDir(id);
    return dir ? { CLAUDE_CONFIG_DIR: dir, [CLAUDE_ACCOUNT_SPAWN_ENV]: id } : {};
  } catch {
    return {};
  }
}

/**
 * §4 (M) — 한도 보고자의 `CLAUDE_CONFIG_DIR` 이 어느 슬롯인가. 우리 슬롯 폴더가 아니면(빈 값·호스트·사용자 자신의 설정 홈) 기본 슬롯이다.
 * 값은 `claudeAccountEnv` 가 얹은 경로가 그대로 돌아오는 것이라 링크를 풀지 않고 모양만 맞춰 견준다.
 */
export function claudeAccountIdOfConfigDir(configDir: string | undefined): string {
  const raw = configDir?.trim();
  if (!raw) return CLAUDE_ACCOUNT_DEFAULT_ID;
  const resolved = path.resolve(raw);
  const name = path.basename(resolved);
  if (!isClaudeAccountSlotDirName(name)) return CLAUDE_ACCOUNT_DEFAULT_ID;
  return samePath(path.dirname(resolved), path.resolve(layout().rootDir)) ? name : CLAUDE_ACCOUNT_DEFAULT_ID;
}

/**
 * §4 (M) — 이 한도 보고가 고른 계정의 것인가. 아니면 버린다 — 다른 계정으로 도는 세션의 값이 헤더 필을 덮는다.
 * `accountId` 는 엔진 다리가 싣는 슬롯 id(빈 문자열 = 기본), `configDir` 은 상태줄이 싣는 설정 홈이다.
 */
export function isUsageReportFromActiveClaudeAccount(source: { accountId?: string; configDir?: string }): boolean {
  const reported = source.accountId !== undefined
    ? (source.accountId || CLAUDE_ACCOUNT_DEFAULT_ID)
    : claudeAccountIdOfConfigDir(source.configDir);
  return reported === getActiveClaudeAccountId();
}

/** 고른 슬롯의 설정 홈 — 기본이면 호스트. 계정마다 다른 파일(`.credentials.json`)을 읽는 자리가 쓴다. */
export function activeClaudeConfigDir(): string {
  return claudeAccountDir(getActiveClaudeAccountId()) ?? layout().hostDir;
}

/** 고른 슬롯이 기본이 아니면 그 폴더, 기본이면 undefined — `CLAUDE_CONFIG_DIR` 를 받는 자리에 그대로 넘긴다. */
export function activeClaudeConfigDirOverride(): string | undefined {
  return claudeAccountDir(getActiveClaudeAccountId()) ?? undefined;
}

export interface SharedEntriesResult {
  /** 링크를 못 건 폴더. 필수 폴더가 여기 있으면 슬롯을 쓰면 안 된다. */
  failedDirs: string[];
  /** 링크 대신 사본으로 둔 파일. */
  mirroredFiles: string[];
}

/**
 * §4 (D)(E) — 슬롯 안의 공유 항목을 호스트로 잇는다. 이미 있는 항목(링크든 실제든)은 건드리지 않는다.
 * 필수 폴더는 호스트에 없으면 만들어 두고 잇는다 — 첫 대화가 슬롯 안 실제 폴더에 쌓이면 캔버스가 못 본다.
 */
export function ensureClaudeAccountSharedEntries(slotDir: string, l: ClaudeAccountLayout = layout()): SharedEntriesResult {
  const out: SharedEntriesResult = { failedDirs: [], mirroredFiles: [] };
  for (const name of CLAUDE_ACCOUNT_SHARED_DIRS) {
    const hostPath = path.join(l.hostDir, name);
    const slotPath = path.join(slotDir, name);
    const required = CLAUDE_ACCOUNT_REQUIRED_DIRS.includes(name);
    const existing = lstatOrNull(slotPath);
    if (existing) {
      // 필수 폴더가 링크가 아닌 실제 폴더면 기록이 갈라진다 — 실패로 알린다(지우지는 않는다).
      if (required && !existing.isSymbolicLink()) out.failedDirs.push(name);
      continue;
    }
    try {
      if (required) fs.mkdirSync(hostPath, { recursive: true });
      if (!lstatOrNull(hostPath)?.isDirectory()) continue;
      fs.symlinkSync(hostPath, slotPath, claudeAccountLinkType('dir', l.platform));
    } catch (err) {
      out.failedDirs.push(name);
      logger.warn(`[claudeAccounts] link failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  for (const name of CLAUDE_ACCOUNT_SHARED_FILES) {
    const hostPath = path.join(l.hostDir, name);
    const slotPath = path.join(slotDir, name);
    const existing = lstatOrNull(slotPath);
    if (existing) {
      if (existing.isFile()) out.mirroredFiles.push(name);
      continue;
    }
    if (!lstatOrNull(hostPath)?.isFile()) continue;
    try {
      fs.symlinkSync(hostPath, slotPath, claudeAccountLinkType('file', l.platform));
    } catch {
      // Windows 개발자 모드가 꺼져 있으면 파일 링크는 EPERM — 사본으로 물러서고 스윕이 맞춘다.
      try {
        copyAtomic(hostPath, slotPath);
        out.mirroredFiles.push(name);
      } catch (err) {
        logger.warn(`[claudeAccounts] mirror failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }
  return out;
}

function copyAtomic(from: string, to: string): void {
  const tmp = `${to}.tmp-vibisual-${process.pid}`;
  fs.copyFileSync(from, tmp);
  fs.renameSync(tmp, to);
}

/** 사본 파일마다 마지막으로 맞춘 호스트 파일 지문 — 10초 스윕이 매번 내용을 읽지 않게. */
const mirrorStamps = new Map<string, string>();

/** 호스트 사용자 설정 — 공유 설정의 정본. */
export function hostClaudeSettingsPath(l: ClaudeAccountLayout = layout()): string {
  return path.join(l.hostDir, 'settings.json');
}

/** 호스트 사용자 설정을 통째로 갈아 쓴다. 훅 토큰이 들어 있어 소유자만 읽게 둔다. */
export function writeHostClaudeSettings(settings: Record<string, unknown>, l: ClaudeAccountLayout = layout()): void {
  let target = hostClaudeSettingsPath(l);
  // 설정 파일을 다른 곳으로 링크해 둔 사람의 링크를 끊지 않는다.
  try { target = fs.realpathSync(target); } catch { fs.mkdirSync(l.hostDir, { recursive: true }); }
  const tmp = `${target}.tmp-vibisual-${process.pid}`;
  fs.writeFileSync(tmp, `${JSON.stringify(settings, null, 2)}\n`, { encoding: 'utf-8', mode: 0o600 });
  fs.renameSync(tmp, target);
}

function readJsonObject(file: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed) ? parsed as Record<string, unknown> : null;
  } catch {
    return null;
  }
}

function fileStamp(file: string): string {
  const st = fs.statSync(file);
  return `${st.mtimeMs}:${st.size}`;
}

/** 설정 사본마다 마지막으로 본 모델별 자동 압축 창 — 그 뒤 달라진 것만 슬롯의 CLI 가 적은 것이다. */
const slotWindows = new Map<string, { stamp: string; windows: Record<string, AutoCompactWindow> }>();

function noteSlotWindows(slotPath: string, settings: Record<string, unknown> | null): void {
  slotWindows.set(slotPath, { stamp: fileStamp(slotPath), windows: autoCompactWindowsOf(settings) });
}

/**
 * §4 상태바 자동 압축 칸 (E) — 슬롯으로 도는 CLI 의 `/autocompact` 는 사본에 적힌다. 덮기 전에 그 칸만 호스트로 올린다.
 * 앞서 본 적이 없으면(부팅 직후) 올리지 않는다 — 어느 쪽이 나중인지 알 수 없고, 앱이 꺼질 때 이미 맞췄다.
 */
function liftSlotAutoCompactWindows(hostPath: string, slotPath: string, l: ClaudeAccountLayout): void {
  const seen = slotWindows.get(slotPath);
  if (seen?.stamp === fileStamp(slotPath)) return;
  const slot = readJsonObject(slotPath);
  if (!slot) return;
  const host = seen ? readJsonObject(hostPath) : null;
  if (seen && host) {
    let next = host;
    for (const [model, window] of Object.entries(autoCompactWindowsOf(slot))) {
      if (seen.windows[model] !== window) next = withAutoCompactWindow(next, model, window);
    }
    if (next !== host) writeHostClaudeSettings(next, l);
  }
  noteSlotWindows(slotPath, slot);
}

/** §4 (D) — 사본으로 둔 공유 파일을 호스트와 맞춘다(호스트 → 슬롯 한 방향, 자동 압축 창만 먼저 올린다). 맞춘 파일 수. */
export function syncClaudeAccountMirrors(slotDir: string, l: ClaudeAccountLayout = layout()): number {
  let synced = 0;
  for (const name of CLAUDE_ACCOUNT_SHARED_FILES) {
    const slotPath = path.join(slotDir, name);
    const slotStat = lstatOrNull(slotPath);
    if (!slotStat?.isFile()) continue; // 링크거나 없다 — 맞출 것이 없다
    const hostPath = path.join(l.hostDir, name);
    if (name === 'settings.json') {
      try {
        liftSlotAutoCompactWindows(hostPath, slotPath, l);
      } catch (err) {
        logger.warn(`[claudeAccounts] auto-compact window lift failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
    const hostStat = lstatOrNull(hostPath);
    if (!hostStat?.isFile()) continue;
    const stamp = `${hostStat.mtimeMs}:${hostStat.size}`;
    if (mirrorStamps.get(slotPath) === stamp) continue;
    try {
      const same = hostStat.size === slotStat.size && fs.readFileSync(hostPath).equals(fs.readFileSync(slotPath));
      if (!same) {
        copyAtomic(hostPath, slotPath);
        if (name === 'settings.json') noteSlotWindows(slotPath, readJsonObject(slotPath));
        synced += 1;
      }
      mirrorStamps.set(slotPath, stamp);
    } catch (err) {
      logger.warn(`[claudeAccounts] mirror sync failed ${name}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
  return synced;
}

/** 모든 슬롯의 링크·사본을 맞춘다 — 부팅·훅 10초 스윕·앱 종료가 부른다. 실패해도 던지지 않는다. */
export function syncAllClaudeAccountSlots(): void {
  // 훅 유지 스윕·종료 걷기 안에서 돈다 — 여기서 던지면 훅 보수가 멈추므로 경로 계산부터 감싼다.
  let l: ClaudeAccountLayout;
  try {
    l = layout();
  } catch (err) {
    logger.warn(`[claudeAccounts] slot sync skipped: ${err instanceof Error ? err.message : String(err)}`);
    return;
  }
  for (const id of listClaudeAccountSlotIds()) {
    const dir = path.join(l.rootDir, id);
    try {
      ensureClaudeAccountSharedEntries(dir, l);
      syncClaudeAccountMirrors(dir, l);
    } catch (err) {
      logger.warn(`[claudeAccounts] slot sync failed ${id}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }
}

/** §4 (F) — 새 슬롯의 `.claude.json` 에 호스트의 첫 실행 값만 옮겨 적는다. 이미 있으면 손대지 않는다. */
function seedSlotConfig(slotDir: string, l: ClaudeAccountLayout): void {
  const target = path.join(slotDir, '.claude.json');
  if (lstatOrNull(target)) return;
  let host: Record<string, unknown>;
  try {
    host = JSON.parse(fs.readFileSync(l.hostConfigJson, 'utf-8')) as Record<string, unknown>;
  } catch {
    return;
  }
  const seed: Record<string, unknown> = {};
  for (const key of CLAUDE_ACCOUNT_SEED_CONFIG_KEYS) {
    if (host[key] !== undefined) seed[key] = host[key];
  }
  if (Object.keys(seed).length === 0) return;
  fs.writeFileSync(target, `${JSON.stringify(seed, null, 2)}\n`, 'utf-8');
}

export type CreateSlotResult = { ok: true; id: string; dir: string } | { ok: false; error: string };

/** §4 (H) — 빈 슬롯을 만든다(링크·첫 실행 값 포함). 필수 폴더를 못 이으면 지우고 실패를 돌려준다. */
export function createClaudeAccountSlot(now: number = Date.now()): CreateSlotResult {
  const l = layout();
  try {
    fs.mkdirSync(l.rootDir, { recursive: true });
    let id = newClaudeAccountId(now, Math.random());
    let dir = path.join(l.rootDir, id);
    if (lstatOrNull(dir)) {
      id = newClaudeAccountId(now + 1, Math.random());
      dir = path.join(l.rootDir, id);
    }
    fs.mkdirSync(dir);
    const linked = ensureClaudeAccountSharedEntries(dir, l);
    const missing = linked.failedDirs.filter((n) => CLAUDE_ACCOUNT_REQUIRED_DIRS.includes(n));
    if (missing.length > 0) {
      removeSlotTree(dir, l);
      return { ok: false, error: `link-failed:${missing.join(',')}` };
    }
    seedSlotConfig(dir, l);
    return { ok: true, id, dir };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** §4 (B) — 슬롯을 고른다. 없는 슬롯이면 false. 고르기 전에 링크를 다시 맞춘다(호스트에 새로 생긴 공유 항목). */
export function selectClaudeAccount(id: string): boolean {
  if (id !== CLAUDE_ACCOUNT_DEFAULT_ID) {
    const dir = claudeAccountDir(id);
    if (!dir) return false;
    try {
      ensureClaudeAccountSharedEntries(dir);
      syncClaudeAccountMirrors(dir);
    } catch {
      /* 링크 보수 실패는 고르기를 막지 않는다 — 필수 폴더는 만들 때 이미 확인했다 */
    }
  }
  appStateSetClaudeAccount(id);
  return true;
}

/**
 * 슬롯 폴더를 지운다. **링크는 끊기만 하고 따라 들어가지 않는다** — 정션을 타고 `~/.claude/projects` 를 지우면 모든 대화 기록이 사라진다.
 * 실경로가 슬롯 밖인 항목은 남기고, 그래서 폴더가 비지 않으면 실패로 알린다.
 */
function removeSlotTree(dir: string, l: ClaudeAccountLayout): { ok: boolean; error?: string } {
  const realRoot = fs.realpathSync(l.rootDir);
  const realDir = fs.realpathSync(dir);
  if (realDir === realRoot || !isPathWithin(realDir, realRoot, l.platform)) return { ok: false, error: 'outside-root' };
  for (const name of fs.readdirSync(dir)) {
    const p = path.join(dir, name);
    const st = lstatOrNull(p);
    if (!st) continue;
    if (st.isSymbolicLink()) {
      // Windows 정션도 lstat 에서 링크로 보인다 — unlink 는 링크만 지우고 대상은 남긴다.
      fs.unlinkSync(p);
      continue;
    }
    let real: string;
    try {
      real = fs.realpathSync(p);
    } catch {
      continue;
    }
    if (!isPathWithin(real, realDir, l.platform)) continue;
    fs.rmSync(p, { recursive: true, force: true });
  }
  try {
    fs.rmdirSync(dir);
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** §4 (J) — 슬롯 폴더 삭제(로그아웃은 호출자가 먼저 CLI 로). 고른 슬롯이었으면 기본으로 돌린다. 기본 슬롯은 지우지 않는다. */
export function deleteClaudeAccountSlot(id: string): { ok: boolean; error?: string } {
  const dir = claudeAccountDir(id);
  if (!dir) return { ok: false, error: 'not-found' };
  if (appStateGetClaudeAccount() === id) appStateSetClaudeAccount(CLAUDE_ACCOUNT_DEFAULT_ID);
  mirrorStamps.forEach((_, key) => { if (key.startsWith(dir)) mirrorStamps.delete(key); });
  try {
    return removeSlotTree(dir, layout());
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/** 스냅샷 `claudeAccounts`. 슬롯 판정은 `claudeAuthService` 가 가진 것을 받아 싣는다(이 모듈은 CLI 를 부르지 않는다). */
export function buildClaudeAccountsState(statusOf: (id: string) => ClaudeAuthStatus | undefined): ClaudeAccountsState {
  const l = layout();
  const slots: ClaudeAccountsState['slots'] = [{
    id: CLAUDE_ACCOUNT_DEFAULT_ID,
    isDefault: true,
    configDir: l.hostDir,
    ...(statusOf(CLAUDE_ACCOUNT_DEFAULT_ID) ? { status: statusOf(CLAUDE_ACCOUNT_DEFAULT_ID) } : {}),
  }];
  for (const id of listClaudeAccountSlotIds()) {
    const dir = path.join(l.rootDir, id);
    const status = statusOf(id);
    const mirrored = CLAUDE_ACCOUNT_SHARED_FILES.some((name) => lstatOrNull(path.join(dir, name))?.isFile() === true);
    slots.push({ id, isDefault: false, configDir: dir, ...(status ? { status } : {}), ...(mirrored ? { mirrored } : {}) });
  }
  return { activeId: getActiveClaudeAccountId(), slots };
}
