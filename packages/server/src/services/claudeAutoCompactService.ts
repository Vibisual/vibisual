import fs from 'node:fs';
import path from 'node:path';
import {
  CLI_MODEL_AUTO_COMPACT_MIN_VERSION, autoCompactModelKey, autoCompactStartsAt, compareVersions, effectiveAutoCompactWindow,
  getModelContextLimit, resolveAutoCompactSettings, withAutoCompactWindow,
} from '@vibisual/shared';
import type { AutoCompactLayer, AutoCompactWindow, ClaudeAutoCompactState, ResolvedAutoCompact } from '@vibisual/shared';
import { logger } from '../logger.js';
import { activeClaudeConfigDir, hostClaudeSettingsPath, syncAllClaudeAccountSlots, writeHostClaudeSettings } from './claudeAccounts.js';
import { getClaudeBin } from './claudeBin.js';
import { probeClaudeBinVersion } from './claudeVersionService.js';
import { managedSettingsPath } from './hookInventoryService.js';
import { modelRegistryService } from './modelRegistryService.js';

/**
 * §4 상태바 자동 압축 칸 (B)②③·(C) — CLI 설정 파일의 자동 압축 값을 읽고 쓴다. 정본은 그 파일이고 우리 사본은 없다.
 * 쓰는 곳은 사용자 설정 하나다 — 관리자·프로젝트·local 파일은 읽기만 한다.
 */

/** 스냅샷 조립이 도는 세션마다 부르므로 파일은 이 간격으로만 다시 읽는다. */
const LAYER_CACHE_MS = 2_000;
/** 켬/끔을 적고 도는 CLI 에 다시 묻기까지 — CLI 의 설정 파일 감시가 알아챌 틈이다. */
export const AUTO_COMPACT_RECHECK_MS = 2_000;
const ENV_KEYS = ['CLAUDE_CODE_AUTO_COMPACT_WINDOW', 'DISABLE_AUTO_COMPACT', 'DISABLE_COMPACT'] as const;

type ReadResult = { settings: Record<string, unknown> | null; broken: boolean };

function readSettings(file: string): ReadResult {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf-8');
  } catch (err) {
    return { settings: null, broken: (err as NodeJS.ErrnoException).code !== 'ENOENT' };
  }
  if (text.trim() === '') return { settings: null, broken: false };
  try {
    const parsed: unknown = JSON.parse(text.replace(/^\uFEFF/, ''));
    const ok = typeof parsed === 'object' && parsed !== null && !Array.isArray(parsed);
    return { settings: ok ? parsed as Record<string, unknown> : null, broken: !ok };
  } catch {
    return { settings: null, broken: true };
  }
}

export type WriteAutoCompactResult = { ok: true } | { ok: false; error: 'settings-unreadable' | 'write-failed' };

class ClaudeAutoCompactService {
  private layerCache = new Map<string, { at: number; layers: AutoCompactLayer[]; env: Record<string, string | undefined> }>();
  /** `auto` 로 도는 세션이 답한 창(모델별 마지막 값) — `auto` 가 얼마인지는 계정·판마다 달라 재야 안다. */
  private autoWindows = new Map<string, number>();
  private versionCache: { binPath: string; mtimeMs: number; version: string | null } | null = null;

  private read(cwd: string | null): { layers: AutoCompactLayer[]; env: Record<string, string | undefined> } {
    const cacheKey = cwd ?? '';
    const hit = this.layerCache.get(cacheKey);
    const now = Date.now();
    if (hit && now - hit.at < LAYER_CACHE_MS) return hit;
    const files: [AutoCompactLayer['scope'], string][] = [
      ['managed', managedSettingsPath()],
      ...(cwd ? [
        ['local', path.join(cwd, '.claude', 'settings.local.json')],
        ['project', path.join(cwd, '.claude', 'settings.json')],
      ] satisfies [AutoCompactLayer['scope'], string][] : []),
      ['user', path.join(activeClaudeConfigDir(), 'settings.json')],
    ];
    const layers = files.map(([scope, file]) => ({ scope, settings: readSettings(file).settings }));
    const env: Record<string, string | undefined> = {};
    for (const key of ENV_KEYS) {
      env[key] = process.env[key];
      // 설정 파일의 `env` 묶음도 세션 환경이 된다 — 우선순위가 높은 겹이 이긴다.
      for (const { settings } of layers) {
        const block = settings?.['env'];
        const value = typeof block === 'object' && block !== null ? (block as Record<string, unknown>)[key] : undefined;
        if (typeof value === 'string' || typeof value === 'number') { env[key] = String(value); break; }
      }
    }
    const fresh = { at: now, layers, env };
    if (this.layerCache.size > 200) this.layerCache.clear();
    this.layerCache.set(cacheKey, fresh);
    return fresh;
  }

  invalidate(): void {
    this.layerCache.clear();
  }

  resolve(model: string, cwd: string | null): ResolvedAutoCompact {
    const { layers, env } = this.read(cwd);
    return resolveAutoCompactSettings({ model, layers, env, registry: modelRegistryService.getRegistry() });
  }

  /** 자식이 뜰 때와 지금을 견주는 지문. */
  windowKey(model: string, cwd: string | null): string {
    return String(this.resolve(model, cwd).window);
  }

  noteAutoWindow(model: string, window: number): void {
    this.autoWindows.set(autoCompactModelKey(model, modelRegistryService.getRegistry()), window);
  }

  async state(model: string, cwd: string | null): Promise<ClaudeAutoCompactState> {
    const registry = modelRegistryService.getRegistry();
    const key = autoCompactModelKey(model, registry);
    const resolved = this.resolve(model, cwd);
    const contextMax = getModelContextLimit(key, registry);
    const effectiveWindow = effectiveAutoCompactWindow(resolved.window, contextMax, this.autoWindows.get(key));
    const cliVersion = await this.cliVersion();
    return {
      model: key,
      contextMax,
      ...resolved,
      effectiveWindow,
      startsAt: autoCompactStartsAt(effectiveWindow),
      supported: cliVersion === null || compareVersions(cliVersion, CLI_MODEL_AUTO_COMPACT_MIN_VERSION) >= 0,
      ...(cliVersion ? { cliVersion } : {}),
    };
  }

  /** 실행본이 바뀌었을 때만 `--version` 을 다시 띄운다. */
  private async cliVersion(): Promise<string | null> {
    const { binPath } = getClaudeBin();
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(binPath).mtimeMs; } catch { /* PATH 이름만 있는 경우 */ }
    if (this.versionCache?.binPath === binPath && this.versionCache.mtimeMs === mtimeMs) return this.versionCache.version;
    const { version } = await probeClaudeBinVersion(binPath);
    if (version) this.versionCache = { binPath, mtimeMs, version };
    return version;
  }

  /** 사용자 설정에 적는다. 읽히지 않는 파일에는 손대지 않는다 — 다시 쓰면 나머지 설정이 사라진다. */
  write(model: string, change: { window?: AutoCompactWindow; enabled?: boolean }): WriteAutoCompactResult {
    // 슬롯에서 `/autocompact` 로 적은 값을 먼저 올린다 — 나중에 올리면 지금 고른 값을 덮는다.
    syncAllClaudeAccountSlots();
    const host = readSettings(hostClaudeSettingsPath());
    if (host.broken) return { ok: false, error: 'settings-unreadable' };
    let next = host.settings ?? {};
    if (change.window !== undefined) next = withAutoCompactWindow(next, model, change.window, modelRegistryService.getRegistry());
    if (change.enabled !== undefined) next = { ...next, autoCompactEnabled: change.enabled };
    try {
      writeHostClaudeSettings(next);
    } catch (err) {
      logger.warn(`[auto-compact] settings write failed: ${err instanceof Error ? err.message : String(err)}`);
      return { ok: false, error: 'write-failed' };
    }
    syncAllClaudeAccountSlots();
    this.invalidate();
    return { ok: true };
  }
}

export const claudeAutoCompactService = new ClaudeAutoCompactService();
