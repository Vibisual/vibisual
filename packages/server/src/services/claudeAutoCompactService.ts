import fs from 'node:fs';
import path from 'node:path';
import {
  CLI_MODEL_AUTO_COMPACT_MIN_VERSION, autoCompactModelKey, autoCompactStartsAt, compareVersions, defaultAutoWindow, effectiveAutoCompactWindow,
  getModelContextLimit, resolveAutoCompactSettings, withCommonAutoCompactWindow,
} from '@vibisual/shared';
import type { AgentAutoCompact, AutoCompactLayer, AutoCompactWindow, ClaudeAutoCompactState, ResolvedAutoCompact } from '@vibisual/shared';
import { logger } from '../logger.js';
import { activeClaudeConfigDir, hostClaudeSettingsPath, syncAllClaudeAccountSlots, writeHostClaudeSettings } from './claudeAccounts.js';
import { getClaudeBin } from './claudeBin.js';
import { probeClaudeBinVersion } from './claudeVersionService.js';
import { askCliAutoWindow, type CliAutoWindow } from './cliAutoWindowProbe.js';
import { managedSettingsPath } from './hookInventoryService.js';
import { modelRegistryService } from './modelRegistryService.js';

/**
 * §4 상태바 자동 압축 칸 (B)(C) — 자동 압축 값을 풀고, 스폰에 실을 값을 정하고, 공통 값을 CLI 설정 파일에 적는다.
 * 공통의 정본은 사용자의 CLI 설정 파일이고 우리 사본은 없다 — 관리자·프로젝트·local 파일은 읽기만 한다.
 */

/** 스냅샷 조립이 도는 세션마다 부르므로 파일은 이 간격으로만 다시 읽는다. */
const LAYER_CACHE_MS = 2_000;
/** 켬/끔을 적고 도는 CLI 에 다시 묻기까지 — CLI 의 설정 파일 감시가 알아챌 틈이다. */
export const AUTO_COMPACT_RECHECK_MS = 2_000;
/** `auto` 를 다시 묻는 간격. 못 들었으면 짧게. */
const AUTO_WINDOW_TTL_MS = 6 * 60 * 60 * 1000;
const AUTO_WINDOW_RETRY_MS = 10 * 60 * 1000;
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

/** 스폰이 `--settings` 한 장에 함께 싣는 값. */
export interface AutoCompactPin {
  autoCompactEnabled?: boolean;
  autoCompactWindow?: number;
}

export interface AutoCompactSpawnPlan {
  pin: AutoCompactPin;
  window: number;
  enabled: boolean;
  /** 자식이 뜰 때와 지금을 견주는 지문. 공통 켬/끔은 CLI 가 바로 따르므로 넣지 않는다. */
  key: string;
}

class ClaudeAutoCompactService {
  private layerCache = new Map<string, { at: number; layers: AutoCompactLayer[]; env: Record<string, string | undefined> }>();
  /** CLI 가 `auto` 라고 답한 창(실행본·계정·모델별). `answer: null` = 물었는데 못 들었다. */
  private autoWindows = new Map<string, { at: number; answer: CliAutoWindow | null }>();
  private asking = false;
  private engineCache: { at: number; id: string } | null = null;
  /** 켜기 전에는 CLI 를 띄우지 않는다(시험·서버 밖 사용). */
  private onAutoWindow: (() => void) | null = null;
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

  resolve(model: string, cwd: string | null, own?: AgentAutoCompact): ResolvedAutoCompact {
    const { layers, env } = this.read(cwd);
    return resolveAutoCompactSettings({ model, layers, env, own, registry: modelRegistryService.getRegistry() });
  }

  /** `auto` 를 CLI 에 묻기 시작한다. 답이 화면에 적힌 값과 다르면 `onChange` 가 불린다. */
  followCliAutoWindow(onChange: () => void): void {
    this.onAutoWindow = onChange;
  }

  /** 실행본(경로·수정 시각)과 계정. 어느 쪽이 바뀌어도 `auto` 의 답이 달라질 수 있다. */
  private engineId(): string {
    const now = Date.now();
    if (this.engineCache && now - this.engineCache.at < LAYER_CACHE_MS) return this.engineCache.id;
    const { binPath } = getClaudeBin();
    let mtimeMs = 0;
    try { mtimeMs = fs.statSync(binPath).mtimeMs; } catch { /* PATH 이름만 있는 경우 */ }
    const id = `${binPath}|${mtimeMs}|${activeClaudeConfigDir()}`;
    this.engineCache = { at: now, id };
    return id;
  }

  /** `auto` 의 창 — CLI 가 답한 값, 아직 못 들었으면 공식 기본. 답이 없거나 낡았으면 뒤에서 묻는다. */
  autoWindow(model: string): CliAutoWindow {
    const registry = modelRegistryService.getRegistry();
    const key = autoCompactModelKey(model, registry);
    const fallback = defaultAutoWindow(key, getModelContextLimit(key, registry));
    if (!fallback.tuned) return fallback;
    const id = `${this.engineId()}|${key}`;
    const hit = this.autoWindows.get(id);
    if (!hit || Date.now() - hit.at >= (hit.answer ? AUTO_WINDOW_TTL_MS : AUTO_WINDOW_RETRY_MS)) void this.askAutoWindow(id, key, fallback);
    return hit?.answer ?? fallback;
  }

  private async askAutoWindow(id: string, model: string, fallback: CliAutoWindow): Promise<void> {
    if (!this.onAutoWindow || this.asking) return;
    this.asking = true;
    try {
      const version = await this.cliVersion();
      const prev = this.autoWindows.get(id)?.answer ?? null;
      const answer = version && compareVersions(version, CLI_MODEL_AUTO_COMPACT_MIN_VERSION) >= 0
        ? await askCliAutoWindow(getClaudeBin().binPath, model)
        : null;
      if (this.autoWindows.size > 100) this.autoWindows.clear();
      this.autoWindows.set(id, { at: Date.now(), answer: answer ?? prev });
      logger.info(`[auto-compact] CLI auto window for ${model}: ${answer ? `${answer.window}${answer.tuned ? '' : ' (model default)'}` : 'no answer'}`);
      if (answer && answer.window !== (prev ?? fallback).window) this.onAutoWindow?.();
    } finally {
      this.asking = false;
    }
  }

  /**
   * (C) 이 에이전트의 자식에 실을 값. `auto` 는 확정한 숫자로 싣는다 — 안 실으면 서버가 맞춘 창이 오기 전의 첫 턴이 모델 창으로 돈다.
   * `cwd` 가 `undefined`(CMD 등)면 이 에이전트가 정한 것만 싣는다 — 프로젝트 설정이나 사람이 친 `/autocompact` 를 덮지 않는다.
   */
  spawnPlan(model: string, cwd: string | undefined, own?: AgentAutoCompact): AutoCompactSpawnPlan {
    const resolved = this.resolve(model, cwd ?? null, own);
    const auto = this.autoWindow(model);
    const registry = modelRegistryService.getRegistry();
    const window = effectiveAutoCompactWindow(resolved.window, getModelContextLimit(autoCompactModelKey(model, registry), registry), auto.window);
    const pin: AutoCompactPin = {};
    if (resolved.enabledFrom === 'agent') pin.autoCompactEnabled = resolved.enabled;
    if (resolved.windowFrom === 'agent') {
      // 맞춘 창이 없는 모델의 `auto` 는 가장 큰 창이다 — CLI 가 모델 창에서 자른다. 글자 `"auto"` 는 아래 층 숫자에 진다(실측 2.1.354).
      pin.autoCompactWindow = resolved.window !== 'auto' ? resolved.window : auto.tuned ? auto.window : 1_000_000;
    } else if (resolved.window === 'auto' && auto.tuned && cwd !== undefined) {
      pin.autoCompactWindow = auto.window;
    }
    return { pin, window, enabled: resolved.enabled, key: `${pin.autoCompactEnabled ?? ''}|${window}` };
  }

  async state(model: string, cwd: string | null, own?: AgentAutoCompact): Promise<ClaudeAutoCompactState> {
    const registry = modelRegistryService.getRegistry();
    const key = autoCompactModelKey(model, registry);
    const resolved = this.resolve(model, cwd, own);
    const contextMax = getModelContextLimit(key, registry);
    const autoWindow = this.autoWindow(model).window;
    const effectiveWindow = effectiveAutoCompactWindow(resolved.window, contextMax, autoWindow);
    const cliVersion = await this.cliVersion();
    return {
      model: key,
      contextMax,
      ...resolved,
      ...(own !== undefined ? { own } : {}),
      autoWindow,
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

  /** 공통 값을 사용자 설정에 적는다. 읽히지 않는 파일에는 손대지 않는다 — 다시 쓰면 나머지 설정이 사라진다. */
  write(change: { window?: AutoCompactWindow; enabled?: boolean }): WriteAutoCompactResult {
    // 슬롯에서 `/autocompact` 로 적은 값을 먼저 올린다 — 나중에 올리면 지금 고른 값을 덮는다.
    syncAllClaudeAccountSlots();
    const host = readSettings(hostClaudeSettingsPath());
    if (host.broken) return { ok: false, error: 'settings-unreadable' };
    let next = host.settings ?? {};
    if (change.window !== undefined) next = withCommonAutoCompactWindow(next, change.window);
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
