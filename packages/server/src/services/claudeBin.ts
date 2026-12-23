import fs from 'node:fs';
import path from 'node:path';
import { CLAUDE_MANAGED_SPAWN_ENV, type ClaudeBinSource } from '@vibisual/shared';
import { logger } from '../logger.js';
import { findManagedBin, isManagedEngineBin, managedEngineDir } from './managedEngineLayout.js';
import { claudeAccountEnv } from './claudeAccounts.js';

export type { ClaudeBinSource };

export interface ClaudeBinInfo {
  binPath: string;
  source: ClaudeBinSource;
}

/**
 * §4 (앱 전용 엔진) ④ — 앱이 쓰는 `claude` 는 **앱 전용 사본 하나뿐**이다. PC 의 다른 설치본(VS Code 확장·네이티브·npm·PATH)은 찾지 않는다.
 * 없을 때 맨 이름 `claude` 를 돌려주면 셸과 spawn 이 PATH 에서 다른 설치본을 찾아 띄운다 — 그래서 앱 전용 폴더 안의 없는 절대 경로를 준다(`ENOENT` 로 끝나고 설치 창이 뜬다).
 */
export function resolveClaudeBin(): ClaudeBinInfo {
  const managed = findManagedBin('claude');
  if (managed) return { binPath: managed, source: 'managed' };
  const file = process.platform === 'win32' ? 'claude.exe' : 'claude';
  return { binPath: path.join(managedEngineDir('claude'), 'not-installed', file), source: 'unknown' };
}

/** 실행본이 아직 없을 때 다시 찾는 간격(ms) — 받기가 끝난 직후의 다음 spawn 이 바로 잡되, 매 호출 폴더를 훑지는 않는다. */
const CLAUDE_BIN_REVALIDATE_MS = 1_000;

// §4 (실행본이 사라지면 다시 찾는다) — 값을 모듈 로드 때 굳히면 앱 안에서 CLI 를 깐 뒤에도 재시작 전까지 에이전트를 못 띄운다.
// 그래서 호출 시점에 풀어 캐시하고, 설치·전환·되돌리기 완료 · 그 파일이 사라짐(stat 1회) · spawn ENOENT 에서 버린다.

let cachedBin: ClaudeBinInfo | null = null;
/** `cachedBin` 을 푼 시각 — 실행본이 없을 때의 재탐색 간격 판정에만 쓴다. */
let cachedAt = 0;

function isFile(file: string): boolean {
  try {
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

/** 캐시된 해석 결과가 **아직 그 자리에 있는가**. */
function isCachedBinStillThere(info: ClaudeBinInfo, now: number): boolean {
  return info.source === 'unknown' ? now - cachedAt < CLAUDE_BIN_REVALIDATE_MS : isFile(info.binPath);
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
  if (prev && prev.binPath !== cachedBin.binPath) {
    // 앱이 도는 중에 실행본이 바뀐 유일한 흔적 — 이 줄이 없으면 다음 사람이 또 처음부터 추적해야 한다.
    logger.warn(
      `[claudeBin] resolved binary changed while running: ${prev.binPath} (${prev.source})`
      + ` → ${cachedBin.binPath} (${cachedBin.source})`,
    );
  }
  return cachedBin;
}

/** 실행본이 바뀔 수 있는 시점(설치·전환·되돌리기 완료 · spawn ENOENT)에 캐시를 버린다. */
export function invalidateClaudeBinCache(): void {
  cachedBin = null;
  cachedAt = 0;
}

/** 쓸 실행본이 하나도 남지 않았을 때의 알림 — 부팅에서 설치 상태 재판정으로 배선한다(이 모듈은 서비스를 import 하지 않는다). */
let missingListener: (() => void) | null = null;

export function setClaudeBinMissingListener(fn: (() => void) | null): void {
  missingListener = fn;
}

/**
 * **spawn 실패가 ENOENT 면 든 경로가 사라진 것**이라 캐시를 버린다 — `getClaudeBin()` 사전 확인과 `spawn()` 사이의 틈을 받는다.
 * 다른 설치본으로 넘어가지 않으므로, 남은 앱 전용 판이 없으면 알려야 한다(안 그러면 설치 창 없이 명령만 계속 실패한다).
 * @returns ENOENT 로 캐시를 버렸으면 true — 호출 측이 다시 태울지를 이 값으로 정한다.
 */
export function noteClaudeSpawnFailure(err: unknown): boolean {
  const code = (err as NodeJS.ErrnoException | null)?.code;
  const message = err instanceof Error ? err.message : String(err ?? '');
  if (code !== 'ENOENT' && !message.includes('ENOENT')) return false;
  logger.warn(`[claudeBin] spawn ENOENT — cached binary is gone, re-resolving on next use: ${message}`);
  invalidateClaudeBinCache();
  if (missingListener && resolveClaudeBin().source === 'unknown') {
    try {
      missingListener();
    } catch (e) {
      logger.warn(`[claudeBin] missing listener failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return true;
}

/**
 * §4 (앱 전용 엔진) ⑤ — 띄울 때 얹을 환경. **앱 전용이면 엔진 자체 갱신을 끈다**(`DISABLE_UPDATES=1`), 아니면 빈 객체.
 * 판은 앱이 바꾼다 — 공식 위치 밖 실행본이 자기 갱신을 하면 사용자의 `~/.local/bin` 을 건드릴 수 있다.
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
