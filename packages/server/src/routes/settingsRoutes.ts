/** 앱 설정 — 보존 · 절약 · 단축키 · 탐지 간격 · 저장 공간. */
import type { Express } from 'express';
import os from 'node:os';
import type { SessionTokenData } from '@vibisual/shared';
import {
  RETENTION_LIMITS,
  DEFAULT_RETENTION_SETTINGS,
  BG_TASK_PROBE_LIMITS,
  BG_TASK_PROBE_MODELS,
  DEFAULT_BG_TASK_PROBE_SETTINGS,
  type BackgroundTaskProbeSettings,
} from '@vibisual/shared';
import { defaultKeymap, isCommandId } from '@vibisual/shared';
import { SESSION_PROBE_LIMITS, SESSION_PROBE_MODELS, DEFAULT_SESSION_PROBE_SETTINGS, type SessionLivenessProbeSettings } from '@vibisual/shared';
import { PROCESS_GUARD_LIMITS, DEFAULT_PROCESS_GUARD_SETTINGS, type ProcessGuardSettings } from '@vibisual/shared';
import { processGuard } from '../services/processGuard.js';
import { EXTERNAL_TOP_BUDGET_BOUNDS, EXTERNAL_TOP_BUDGET_DEFAULT, EXTERNAL_FOLDER_MERGE_DEPTH_BOUNDS, EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT } from '@vibisual/shared';
import { WEB_GROUP_DEFAULTS, WEB_GROUP_MAX_BOUNDS, WEB_OPEN_TARGET_DEFAULT } from '@vibisual/shared';
import type { StorageCleanupResult } from '@vibisual/shared';
import { scanStorageUsage } from '../services/storageRetention.js';
import { TOKEN_SAVER_LIMITS, DEFAULT_TOKEN_SAVER_SETTINGS, TOKEN_SAVER_PRESET_VALUES } from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import {
  loadAppState,
  publicAppState,
  appStateGetRetention,
  appStateSetRetention,
  appStateGetTokenSaver,
  appStateSetTokenSaver,
  appStateGetBgTaskProbe,
  appStateSetBgTaskProbe,
  appStateGetSessionProbe,
  appStateSetSessionProbe,
  appStateGetProcessGuard,
  appStateSetProcessGuard,
  appStateGetExternalTopBudget,
  appStateGetExternalFolderMergeDepth,
  appStateSetExternalFolderSettings,
  appStateGetWebGroup,
  appStateSetWebGroup,
  appStateGetWebOpenTarget,
  appStateSetWebOpenTarget,
  appStateGetKeymap,
  appStateSetKeymap,
  appStateResetKeymap,
  appStateGetIDEActivityBar,
  appStateSetIDEActivityBar,
  appStateResetIDEActivityBar,
} from '../services/appState.js';
import { readSessionTokenData } from '../services/sessionDiscovery.js';
import { subAgentManager } from '../services/subAgentManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface SettingsRoutesDeps extends Pick<RouteContext, 'saveCheckpoint' | 'broadcastSnapshot'> {
  readonly pumpTokenSaverQueues: () => void;
  readonly runProjectStorageCleanup: () => Promise<StorageCleanupResult>;
}

export function registerSettingsRoutes(app: Express, { saveCheckpoint, broadcastSnapshot, pumpTokenSaverQueues, runProjectStorageCleanup }: SettingsRoutesDeps): void {
  /** GET /api/tokens/:sessionId — 세션 토큰 사용량 데이터 */
  app.get('/api/tokens/:sessionId', (req, res) => {
    try {
      const { sessionId } = req.params;
      const cwd = graphManager.getAgentCwd(sessionId);
      const empty: SessionTokenData = { sessionId, turns: [], categories: [] };
      if (!cwd) {
        res.json(empty);
        return;
      }
      res.json(readSessionTokenData(cwd, sessionId) ?? empty);
    } catch (err) {
      logger.error('GET /api/tokens failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** GET /api/app-state — 현재 서버의 탭 라이프사이클 상태 반환 */
  app.get('/api/app-state', (_req, res) => {
    try {
      res.json(publicAppState(loadAppState())); // §4 API 크레딧 — 키가 든 칸은 빼고 보낸다.
    } catch (err) {
      logger.error('GET /api/app-state failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §3.2.3 보존 정책 — 모든 축을 사용자가 조절하고 `0` 이면 그 축은 정리하지 않는다(Claude Code 가 `cleanupPeriodDays` 를 끌 수 없게 해 반발을 산 자리 #59248·#64999 를 비껴간다).

  /** GET /api/retention-settings — 현재 설정 + 입력 한계 + 기본값(설정 UI 가 "되돌리기"에 쓴다). */
  app.get('/api/retention-settings', (_req, res) => {
    try {
      res.json({
        settings: appStateGetRetention(),
        limits: RETENTION_LIMITS,
        defaults: DEFAULT_RETENTION_SETTINGS,
      });
    } catch (err) {
      logger.error('GET /api/retention-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/retention-settings — 부분 갱신. 정규화(범위 클램프)는 shared 한 곳에서. */
  app.put('/api/retention-settings', async (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      // §5.26 — 보존 축에 **숫자가 아닌 칸**이 생겼다(`insuranceMirror` 스위치). 종전처럼 숫자만
      //   받으면 그 스위치는 화면에서 눌러도 서버에 영영 닿지 않는다 — 값의 종류로 갈라 받는다.
      const patch: Record<string, number | boolean> = {};
      for (const key of Object.keys(DEFAULT_RETENTION_SETTINGS)) {
        const v = body[key];
        if (typeof v === 'number' && Number.isFinite(v)) patch[key] = v;
        else if (typeof v === 'boolean') patch[key] = v;
      }
      const settings = appStateSetRetention(patch as Partial<typeof DEFAULT_RETENTION_SETTINGS>);
      // 상한이 내려갔으면 즉시 반영해야 "적용했는데 그대로다"로 보이지 않는다.
      for (const inst of graphManager.getInstancesForRetention()) inst.pruneFileEditRetention();
      // §5.22 감사 원장도 같은 자리에서 — 조용한 프로젝트는 다음 도구 호출까지 옛 크기 그대로다.
      graphManager.applyAuditRetention();
      // §5.26 보험 저장고도 같은 자리에서 — 여기가 유일하게 "예산을 줄였다"를 아는 순간이라,
      //   빠뜨리면 사용자가 256MB 를 64MB 로 내려도 디스크는 그대로 남는다.
      if (await graphManager.applyInsuranceRetention()) saveCheckpoint();
      broadcastSnapshot();
      res.json({ settings, limits: RETENTION_LIMITS, defaults: DEFAULT_RETENTION_SETTINGS });
    } catch (err) {
      logger.error('PUT /api/retention-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.3 #9-1 토큰 절약 — 보존 정책(§3.2.3)과 같은 모양의 창구(머신 단위 설정 하나, 정규화는 shared 한 곳, `0` = 그 축 끔). 대상이 디스크가 아니라 스폰 정책일 뿐이다.

  /** GET /api/token-saver-settings — 현재 설정 + 입력 한계 + 기본값 + 프리셋 세 벌. */
  app.get('/api/token-saver-settings', (_req, res) => {
    try {
      res.json({
        settings: appStateGetTokenSaver(),
        limits: TOKEN_SAVER_LIMITS,
        defaults: DEFAULT_TOKEN_SAVER_SETTINGS,
        presets: TOKEN_SAVER_PRESET_VALUES,
      });
    } catch (err) {
      logger.error('GET /api/token-saver-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/token-saver-settings — 부분 갱신. 정규화(범위 클램프·바닥·프리셋 재판정)는 shared 한 곳.
   * `preset` 이름을 주면 그 벌의 값으로 통째 교체(칸을 하나씩 보낸 것과 같은 결과라 판정 경로가 하나다). 이름과 개별 값이 함께 오면 개별 값이 이긴다 — 프리셋을 고른 뒤 한 칸을 고친 순서를 따른다.
   */
  app.put('/api/token-saver-settings', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const presetName = typeof body['preset'] === 'string' ? String(body['preset']) : '';
      const base = (presetName === 'off' || presetName === 'balanced' || presetName === 'saver')
        ? TOKEN_SAVER_PRESET_VALUES[presetName]
        : appStateGetTokenSaver();
      const { preset: _ignoredPreset, ...baseValues } = base;
      const patch: Record<string, number | boolean> = { ...baseValues };
      // §5.26 (P) 교대 두 칸은 기본값 표에 키가 없다(끈 사용자는 키가 없다) — 따로 받는다. 프리셋은 이 둘을 건드리지 않는다(위 base 에 없어 지금 값이 남는다).
      for (const key of [...Object.keys(DEFAULT_TOKEN_SAVER_SETTINGS), 'sessionRollover', 'sessionRolloverMB']) {
        const v = body[key];
        if (typeof v === 'number' && Number.isFinite(v)) patch[key] = v;
        else if (typeof v === 'boolean') patch[key] = v;
      }
      delete patch['preset']; // 값에서 다시 판정한다 — 들어온 이름을 그대로 믿지 않는다(위에서 이미 뺐다).
      const settings = appStateSetTokenSaver(patch as Partial<typeof DEFAULT_TOKEN_SAVER_SETTINGS>);
      // 상한이 **올라갔으면** 기다리던 명령이 지금 나갈 수 있다 — 여기가 그것을 아는 유일한 순간이다
      // (다음 턴 종료까지 기다리면 "적용했는데 아무 일도 안 일어난다"로 보인다).
      pumpTokenSaverQueues();
      broadcastSnapshot();
      res.json({
        settings,
        limits: TOKEN_SAVER_LIMITS,
        defaults: DEFAULT_TOKEN_SAVER_SETTINGS,
        presets: TOKEN_SAVER_PRESET_VALUES,
      });
    } catch (err) {
      logger.error('PUT /api/token-saver-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §6 단축키 재매핑 — 정본은 `shared/keymap.ts` 의 `COMMANDS` 표. 서버는 사용자가 바꾼 것만 든다 — 기본값은 코드에 있어, 기본 바인딩을 고치면 안 건드린 칸이 자동으로 새 값을 따라간다.

  /** GET /api/keymap — 사용자 덮어쓰기 + 기본값(설정 UI 가 "되돌리기"에 쓴다). */
  app.get('/api/keymap', (_req, res) => {
    try {
      res.json({ overrides: appStateGetKeymap(), defaults: defaultKeymap(process.platform) });
    } catch (err) {
      logger.error('GET /api/keymap failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * PUT /api/keymap — 부분 갱신. 본문 `{ overrides?: Record<CommandId, string|null>, reset?: CommandId[] }`.
   * `overrides` 의 `null` 은 해제(키보드에서 내림), `reset` 은 기본값 복귀 — 한 값으로 뭉개면 "되돌리기"가 "해제"가 되어 그 명령을 영영 못 쓴다.
   * 정규화(모르는 명령·못 읽는 바인딩 버리기)는 shared 한 곳.
   */
  app.put('/api/keymap', (req, res) => {
    try {
      const body = (req.body ?? {}) as { overrides?: unknown; reset?: unknown };
      const patch: Record<string, string | null> = {};
      if (body.overrides && typeof body.overrides === 'object' && !Array.isArray(body.overrides)) {
        for (const [id, value] of Object.entries(body.overrides as Record<string, unknown>)) {
          if (!isCommandId(id)) continue;
          if (value === null) patch[id] = null;
          else if (typeof value === 'string') patch[id] = value;
        }
      }
      const reset = Array.isArray(body.reset)
        ? body.reset.filter((id): id is string => typeof id === 'string' && isCommandId(id))
        : [];
      const overrides = appStateSetKeymap(patch, reset);
      // 창이 여럿이면 다른 창도 즉시 같은 키를 써야 한다 — 안 그러면 창마다 다른 단축키가 된다.
      broadcast({ type: 'keymap_updated', timestamp: Date.now(), payload: overrides });
      res.json({ overrides, defaults: defaultKeymap(process.platform) });
    } catch (err) {
      logger.error('PUT /api/keymap failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** DELETE /api/keymap — 전부 기본값으로. */
  app.delete('/api/keymap', (_req, res) => {
    try {
      const overrides = appStateResetKeymap();
      broadcast({ type: 'keymap_updated', timestamp: Date.now(), payload: overrides });
      res.json({ overrides, defaults: defaultKeymap(process.platform) });
    } catch (err) {
      logger.error('DELETE /api/keymap failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.5 #16-1 IDE 활동바 구성(순서·제외) — 단축키와 같은 모양의 창구(머신 단위, 바꾼 것만 저장, 창이 여럿이면 WS 로 즉시 같은 배치).
  // 서버는 항목 이름을 모른다(문자열 배열만 정규화) — 실재하는 뷰는 클라 정본 표가 판정하므로 칸이 늘어도 이 라우트는 안 고친다(`/api/skill-order` 와 같은 규약).

  /** GET /api/ide-activity-bar — 사용자가 정한 활동바 순서·제외 목록. */
  app.get('/api/ide-activity-bar', (_req, res) => {
    try {
      res.json({ prefs: appStateGetIDEActivityBar() });
    } catch (err) {
      logger.error('GET /api/ide-activity-bar failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/ide-activity-bar — 부분 갱신. 순서와 표시 선택은 언급한 필드만 치환한다. */
  app.put('/api/ide-activity-bar', (req, res) => {
    try {
      const body = (req.body ?? {}) as { order?: unknown; hidden?: unknown; shown?: unknown; reset?: unknown };
      const list = (v: unknown): string[] | undefined => (
        Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && !!x) : undefined
      );
      const prefs = body.reset === true
        ? appStateResetIDEActivityBar()
        : appStateSetIDEActivityBar({
          ...(list(body.order) !== undefined ? { order: list(body.order)! } : {}),
          ...(list(body.hidden) !== undefined ? { hidden: list(body.hidden)! } : {}),
          ...(list(body.shown) !== undefined ? { shown: list(body.shown)! } : {}),
        });
      // 창이 여럿이면 다른 창도 즉시 같은 배치를 써야 한다 — 창마다 항목 순서가 다르면 그게 곧 버그다.
      broadcast({ type: 'ide_activity_bar_updated', timestamp: Date.now(), payload: prefs });
      res.json({ prefs });
    } catch (err) {
      logger.error('PUT /api/ide-activity-bar failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ─── §5.5 #17-9 ⑭ 조용한 백그라운드 작업 판정 ───
  //
  // 모델을 부르는 기능이라 **끌 수 있어야 한다**(§3.2.3 규칙 1 과 같은 선). `quietMinutes: 0` 도 끔.

  /** GET /api/bg-task-probe-settings — 현재 설정 + 입력 한계 + 기본값(설정 UI 의 "되돌리기"용). */
  app.get('/api/bg-task-probe-settings', (_req, res) => {
    try {
      res.json({
        settings: appStateGetBgTaskProbe(),
        limits: BG_TASK_PROBE_LIMITS,
        models: BG_TASK_PROBE_MODELS,
        defaults: DEFAULT_BG_TASK_PROBE_SETTINGS,
      });
    } catch (err) {
      logger.error('GET /api/bg-task-probe-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/bg-task-probe-settings — 부분 갱신. 정규화(범위·목록)는 shared 한 곳에서. */
  app.put('/api/bg-task-probe-settings', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Partial<BackgroundTaskProbeSettings> = {};
      for (const key of ['enabled', 'autoClose', 'killProcess'] as const) {
        if (typeof body[key] === 'boolean') patch[key] = body[key] as boolean;
      }
      if (typeof body['quietMinutes'] === 'number') patch.quietMinutes = body['quietMinutes'] as number;
      if (typeof body['model'] === 'string') patch.model = body['model'] as string;
      const settings = appStateSetBgTaskProbe(patch);
      // 저장과 동시에 판정부에 먹인다 — 다음 회차부터 곧바로 새 값으로 돈다.
      subAgentManager.setBackgroundTaskProbeSettings(settings);
      res.json({
        settings,
        limits: BG_TASK_PROBE_LIMITS,
        models: BG_TASK_PROBE_MODELS,
        defaults: DEFAULT_BG_TASK_PROBE_SETTINGS,
      });
    } catch (err) {
      logger.error('PUT /api/bg-task-probe-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ─── §2.4 "실행중…"이 진짜인가 — 세션 생존 판정 ───
  //
  // 위와 같은 이유로 **끌 수 있어야 한다**. 끄면 모델 호출이 0 이 되고 종전 동작으로 돌아간다.

  /** GET /api/session-probe-settings — 현재 설정 + 입력 한계 + 기본값(설정 UI 의 "되돌리기"용). */
  app.get('/api/session-probe-settings', (_req, res) => {
    try {
      res.json({
        settings: appStateGetSessionProbe(),
        limits: SESSION_PROBE_LIMITS,
        models: SESSION_PROBE_MODELS,
        defaults: DEFAULT_SESSION_PROBE_SETTINGS,
      });
    } catch (err) {
      logger.error('GET /api/session-probe-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/session-probe-settings — 부분 갱신. 정규화(범위·목록)는 shared 한 곳에서. */
  app.put('/api/session-probe-settings', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Partial<SessionLivenessProbeSettings> = {};
      for (const key of ['enabled', 'autoClose'] as const) {
        if (typeof body[key] === 'boolean') patch[key] = body[key] as boolean;
      }
      if (typeof body['quietMinutes'] === 'number') patch.quietMinutes = body['quietMinutes'] as number;
      if (typeof body['model'] === 'string') patch.model = body['model'] as string;
      const settings = appStateSetSessionProbe(patch);
      // 저장과 동시에 판정부에 먹인다 — 다음 회차부터 곧바로 새 값으로 돈다.
      subAgentManager.setSessionProbeSettings(settings);
      res.json({
        settings,
        limits: SESSION_PROBE_LIMITS,
        models: SESSION_PROBE_MODELS,
        defaults: DEFAULT_SESSION_PROBE_SETTINGS,
      });
    } catch (err) {
      logger.error('PUT /api/session-probe-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // ─── §5.3 #9-2 에이전트가 띄운 프로세스의 보호 (묶음 · 메모리 상한 · 정리) ───
  //
  // 프로세스를 자동으로 끊는 기능이라 위 판정들과 같은 이유로 **끌 수 있어야 한다**.

  /** GET /api/process-guard-settings — 현재 설정 + 입력 한계 + 기본값(설정 UI 의 "되돌리기"용). */
  app.get('/api/process-guard-settings', (_req, res) => {
    try {
      res.json({
        settings: appStateGetProcessGuard(),
        limits: PROCESS_GUARD_LIMITS,
        defaults: DEFAULT_PROCESS_GUARD_SETTINGS,
        // 설정 UI 가 "이 컴퓨터에서 실제 상한"을 같은 shared 함수로 미리 보여 주도록 실메모리 총량을 싣는다.
        totalMemBytes: os.totalmem(),
      });
    } catch (err) {
      logger.error('GET /api/process-guard-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/process-guard-settings — 부분 갱신. 정규화(범위)는 shared 한 곳에서. */
  app.put('/api/process-guard-settings', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      const patch: Partial<ProcessGuardSettings> = {};
      for (const key of ['enabled', 'pressureKill', 'reapOnSessionEnd'] as const) {
        if (typeof body[key] === 'boolean') patch[key] = body[key] as boolean;
      }
      if (typeof body['memoryCapPercent'] === 'number') patch.memoryCapPercent = body['memoryCapPercent'] as number;
      const settings = appStateSetProcessGuard(patch);
      // 저장과 동시에 감시에 먹인다 — 이미 떠 있는 묶음의 상한·닫힘 동작도 곧바로 바뀐다.
      processGuard.setSettings(settings);
      res.json({ settings, limits: PROCESS_GUARD_LIMITS, defaults: DEFAULT_PROCESS_GUARD_SETTINGS, totalMemBytes: os.totalmem() });
    } catch (err) {
      logger.error('PUT /api/process-guard-settings failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §2.1 (B) — GET /api/external-folder-budget
   * 외부 폴더의 표시 예산·경로 통합 깊이 + 입력 범위 + 기본값(설정 UI 의 "되돌리기"용).
   */
  app.get('/api/external-folder-budget', (_req, res) => {
    try {
      res.json({
        budget: appStateGetExternalTopBudget(),
        bounds: EXTERNAL_TOP_BUDGET_BOUNDS,
        defaults: EXTERNAL_TOP_BUDGET_DEFAULT,
        mergeDepth: appStateGetExternalFolderMergeDepth(),
        mergeDepthBounds: EXTERNAL_FOLDER_MERGE_DEPTH_BOUNDS,
        mergeDepthDefault: EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT,
      });
    } catch (err) {
      logger.error('GET /api/external-folder-budget failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** §2.1 (B) — PUT /api/external-folder-budget. 정규화(범위 클램프)는 shared 한 곳에서. */
  app.put('/api/external-folder-budget', (req, res) => {
    try {
      const { budget, mergeDepth } = appStateSetExternalFolderSettings(req.body);
      // 저장과 동시에 그래프에 먹인다 — 트리가 곧바로 다시 서고 다음 스냅샷부터 새 밀도로 그려진다.
      graphManager.setExternalTopBudget(budget);
      graphManager.setExternalFolderMergeDepth(mergeDepth);
      broadcastSnapshot();
      res.json({
        budget,
        bounds: EXTERNAL_TOP_BUDGET_BOUNDS,
        defaults: EXTERNAL_TOP_BUDGET_DEFAULT,
        mergeDepth,
        mergeDepthBounds: EXTERNAL_FOLDER_MERGE_DEPTH_BOUNDS,
        mergeDepthDefault: EXTERNAL_FOLDER_MERGE_DEPTH_DEFAULT,
      });
    } catch (err) {
      logger.error('PUT /api/external-folder-budget failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.23 웹 버블 묶기 — GET /api/web-fold. 같은 사이트 · 비슷한 종류 · 에이전트마다 최대 N개(머신 단위 앱 설정) + 되돌리기용 기본값 + 최대 개수의 범위.
   * §5.23 「더블클릭」 — 같은 칸의 [더블클릭하면 열 곳](`openTarget`)과 그 기본값도 싣는다(옵션창 한 칸 = 창구 하나).
   */
  app.get('/api/web-fold', (_req, res) => {
    try {
      res.json({
        group: appStateGetWebGroup(),
        defaults: WEB_GROUP_DEFAULTS,
        bounds: WEB_GROUP_MAX_BOUNDS,
        openTarget: appStateGetWebOpenTarget(),
        openTargetDefault: WEB_OPEN_TARGET_DEFAULT,
      });
    } catch (err) {
      logger.error('GET /api/web-fold failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * §5.23 웹 버블 묶기 — PUT /api/web-fold `{ group?, openTarget? }`. **준 칸만 바꾼다**(빠진 칸은 지금 값 유지),
   * 정규화(범위 클램프·모르는 값)는 shared 한 곳에서. 둘은 서로 다른 일을 깨운다 — 묶기는 그래프의 판을 올리고,
   * 여는 곳은 창들에 알리기만 한다(스냅샷 모양과 무관하다).
   */
  app.put('/api/web-fold', (req, res) => {
    try {
      const body = (req.body ?? {}) as Record<string, unknown>;
      let group = appStateGetWebGroup();
      if (body['group'] !== undefined) {
        group = appStateSetWebGroup(body['group']);
        // 저장과 동시에 그래프에 먹인다 — 판이 올라 다음 스냅샷부터 묶인(또는 풀린) 모양으로 그려진다.
        graphManager.setWebGroupSettings(group);
        broadcastSnapshot();
      }
      let openTarget = appStateGetWebOpenTarget();
      if (body['openTarget'] !== undefined) {
        openTarget = appStateSetWebOpenTarget(body['openTarget']);
        // 창이 여럿이면 다른 창도 즉시 같은 곳에서 연다(단축키 `keymap_updated` 와 같은 길).
        broadcast({ type: 'web_open_target_updated', timestamp: Date.now(), payload: openTarget });
      }
      res.json({
        group,
        defaults: WEB_GROUP_DEFAULTS,
        bounds: WEB_GROUP_MAX_BOUNDS,
        openTarget,
        openTargetDefault: WEB_OPEN_TARGET_DEFAULT,
      });
    } catch (err) {
      logger.error('PUT /api/web-fold failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** GET /api/storage-usage — 어디가 몇 MB 인지 실측(디스크를 훑으므로 사용자가 열 때만 돈다). */
  app.get('/api/storage-usage', async (_req, res) => {
    try {
      const stubInfos = Object.values(graphManager.getStubProjects()).map((m) => m.project);
      const report = await scanStorageUsage([...Object.values(graphManager.getProjects()), ...stubInfos]);
      res.json(report);
    } catch (err) {
      logger.error('GET /api/storage-usage failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/storage-cleanup — 사용자가 [정리] 를 눌렀을 때. 무엇을 얼마나 지웠는지 그대로 돌려준다. */
  app.post('/api/storage-cleanup', async (_req, res) => {
    try {
      const result = await runProjectStorageCleanup();
      let removedEdits = 0;
      let removedPaths = 0;
      for (const inst of graphManager.getInstancesForRetention()) {
        const r = inst.pruneFileEditRetention();
        removedEdits += r.removedEdits;
        removedPaths += r.removedPaths;
      }
      if (removedEdits > 0 || removedPaths > 0) {
        // 편집 이력은 파일이 아니라 체크포인트 안쪽이라 `removedFiles` 로 셀 수 없다 —
        // 사용자가 "무엇이 정리됐는지" 알 수 있게 별도 줄로 보고한다.
        result.skipped.push(`fileEdits:${removedEdits} edit(s), ${removedPaths} path(s)`);
        saveCheckpoint(); // 줄어든 이력을 디스크에 반영해야 실제 용량이 준다
        broadcastSnapshot();
      }
      res.json(result);
    } catch (err) {
      logger.error('POST /api/storage-cleanup failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
