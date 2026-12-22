/** 바깥 열기 · 마이크 · 미디어 변환 · 실행 구성 · MCP · 훅 · 플러그인. */
import type { Express } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { graphManager } from '../services/projectGraphManager.js';
import type { ClaudePluginInventory } from '@vibisual/shared';
import { normalizePluginRefreshSettings } from '@vibisual/shared';
import { scanRunConfigs } from '../services/runConfigScanner.js';
import { listExternalDebuggers, launchExternalDebugger } from '../services/externalDebuggerService.js';
import { scanMcpInventory, setMcpServerEnabled } from '../services/mcpInventoryService.js';
import { scanHookInventory, setHookEnabled } from '../services/hookInventoryService.js';
import {
  scanClaudePlugins,
  setClaudePluginEnabled,
  installClaudePlugin,
  uninstallClaudePlugin,
  addClaudeMarketplace,
  removeClaudeMarketplace,
  updateClaudeMarketplaces,
  updateClaudePlugin,
  type PluginMutationResult,
} from '../services/claudePluginService.js';
import { runClaudePluginRefresh, isClaudePluginRefreshRunning } from '../services/claudePluginRefresh.js';
import { attachDebuggerToEditor } from '../services/unrealProjectService.js';
import { debugSessionManager } from '../services/debug/debugSessionManager.js';
import { listDebugAdapters } from '../services/debug/adapterProbe.js';
import { appStateGetClaudePluginRefresh, appStateSetClaudePluginRefresh } from '../services/appState.js';
import { openWithDefaultApp } from '../services/editorLauncher.js';
import { isMicSettingsOpenable, openMicSettings, micSettingsHintKey } from '../services/micSettingsOpener.js';
import { detectMediaTools, installMediaTools } from '../services/mediaTools.js';
import { mediaConvertService } from '../services/mediaConvert.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

interface ToolingRoutesDeps extends Pick<RouteContext, 'isWithinOpenableRoots'> {
  readonly invalidatePluginStateCache: () => void;
}

export function registerToolingRoutes(app: Express, { isWithinOpenableRoots, invalidatePluginStateCache }: ToolingRoutesDeps): void {
  /**
   * POST /api/open-external — §5.13 (R-6) 그 파일을 OS 연결 프로그램으로 연다(`/api/open-node-file` 의 외부 에디터 열기와 병행).
   * 에디터 길은 VS Code 가 없으면 메모장으로 떨어져 zip·폰트·xlsx 의 이진 바이트가 쏟아진다. 가드는 열기 라우트 둘과 같다(`isWithinOpenableRoots` 또는 화면의 버블 경로) — 페어링된 모바일 기기도 이 라우트에 닿는다.
   */
  app.post('/api/open-external', (req, res) => {
    try {
      const { absolutePath } = req.body as { absolutePath?: string };
      if (typeof absolutePath !== 'string' || absolutePath.length === 0) {
        res.status(400).json({ error: 'absolutePath required' });
        return;
      }
      const resolved = path.resolve(absolutePath);
      if (!isWithinOpenableRoots(resolved) && !graphManager.hasNodeAbsolutePath(resolved)) {
        logger.warn(`open-external blocked (not a project root / known bubble path): "${absolutePath}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      if (!fs.existsSync(resolved)) {
        res.status(404).json({ error: 'File not found' });
        return;
      }

      openWithDefaultApp(resolved);
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/open-external failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/mic-settings — §5.5 #17-38 ⑮ 이 PC 에서 마이크 설정 창을 열 수 있는가([설정 열기] 버튼을 그릴지).
   * linux 는 데스크톱 환경마다 창이 갈려 `openable: false` — 화면은 버튼 대신 무엇을 확인할지 글로 보여 준다(눌러도 아무 일 없는 버튼 ❌).
   */
  app.get('/api/mic-settings', (_req, res) => {
    res.json({
      openable: isMicSettingsOpenable(),
      hintKey: micSettingsHintKey(),
    });
  });

  /**
   * POST /api/mic-settings/open — §5.5 #17-38 ⑮ OS 의 마이크 설정 창을 연다.
   * 본문에서 URL 을 받지 않는다 — 여는 주소는 `micSettingsTarget()` 이 플랫폼으로 정한 하나뿐이라 임의 URI 를 여는 문이 되지 않는다(페어링된 모바일 기기도 닿는다 — `/api/open-external` 과 같은 이유).
   */
  app.post('/api/mic-settings/open', (_req, res) => {
    try {
      res.json(openMicSettings());
    } catch (err) {
      logger.error('POST /api/mic-settings/open failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/media-tools — §5.13 (R-8) (e) 이 PC 에 변환기(ffmpeg)가 있는가. 코덱이 아니다 — Chromium 은 시스템 코덱을 안 쓰므로 코덱팩은 무효다.
   * `?force=1` 이면 캐시를 무시하고 다시 훑는다(설치 직후).
   */
  app.get('/api/media-tools', (req, res) => {
    try {
      res.json(detectMediaTools(req.query['force'] === '1'));
    } catch (err) {
      logger.error('GET /api/media-tools failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/media-tools/install — 변환기 설치(사용자가 눌렀을 때만). 바이너리를 나르지 않고 OS 표준 창구(winget·brew)에 맡긴다 — 라이선스·용량(§5.13 (R-8) (e)). 끝나면 다시 훑은 결과를 돌려준다. */
  app.post('/api/media-tools/install', (_req, res) => {
    void installMediaTools()
      .then((result) => res.json(result))
      .catch((err: unknown) => {
        logger.error('POST /api/media-tools/install failed', err);
        res.status(500).json({ ok: false, error: 'Internal server error' });
      });
  });

  /**
   * GET /api/media-convert/cached — 이 파일의 변환 결과가 이미 있는가(팝업을 띄울지 그냥 열지). 변환을 시작하지 않는 순수 조회.
   * 라우트 순서 주의 — `/:jobId` 보다 먼저 서야 `cached` 가 작업 id 로 읽히지 않는다.
   */
  app.get('/api/media-convert/cached', (req, res) => {
    try {
      const root = req.query['root'];
      const relPath = req.query['path'];
      const kind = req.query['kind'];
      if (typeof root !== 'string' || typeof relPath !== 'string' || (kind !== 'video' && kind !== 'audio')) {
        res.status(400).json({ error: 'root, path, kind required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      res.json({ outRel: mediaConvertService.cachedOutput(resolvedRoot, relPath, kind) });
    } catch (err) {
      logger.error('GET /api/media-convert/cached failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/media-convert — 변환 시작(또는 이미 있는 결과·작업 반환). 같은 파일을 두 번 갈지 않고 캐시가 있으면 곧바로 `done` — 호출부는 `status` 만 본다. */
  app.post('/api/media-convert', (req, res) => {
    try {
      const { root, path: relPath, kind } = req.body as { root?: string; path?: string; kind?: string };
      if (typeof root !== 'string' || typeof relPath !== 'string' || (kind !== 'video' && kind !== 'audio')) {
        res.status(400).json({ error: 'root, path, kind required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`media-convert blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }

      const result = mediaConvertService.start(resolvedRoot, relPath, kind);
      if ('error' in result) {
        // 없는 파일(404)과 변환기 없음(409)은 화면이 서로 다르게 답해야 한다 —
        // 앞은 잘못된 경로, 뒤는 [변환기 설치] 를 낼 자리다.
        res.status(result.error === 'not-found' ? 404 : 409).json({ error: result.error });
        return;
      }
      res.json({ job: result });
    } catch (err) {
      logger.error('POST /api/media-convert failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** GET /api/media-convert/:jobId — 진행 상황(화면이 폴링한다. 상태는 휘발성이라 서버가 죽으면 사라진다). */
  app.get('/api/media-convert/:jobId', (req, res) => {
    try {
      const job = mediaConvertService.getJob(req.params.jobId);
      if (!job) {
        res.status(404).json({ error: 'unknown job' });
        return;
      }
      res.json({ job });
    } catch (err) {
      logger.error('GET /api/media-convert/:jobId failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });


  /**
   * GET /api/run-configs — §5.5 #17-20 ② 디버그·실행 런처: 이 프로젝트의 실행 구성.
   * `.vscode/launch.json`·`tasks.json`(JSONC)·`package.json` scripts·`.vibisual/run.json` + §5.14 탐지기 결과를 한 목록으로. 디스크가 SSOT 라 조회 전용. 가드는 탐색기와 같은 `isWithinOpenableRoots`.
   */
  app.get('/api/run-configs', (req, res) => {
    try {
      const root = req.query['root'];
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root query required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`run-configs blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      const { configs, scanned } = scanRunConfigs(resolvedRoot);
      res.json({ projectPath: resolvedRoot, configs, scanned });
    } catch (err) {
      logger.error('GET /api/run-configs failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/external-debuggers — §5.5 #17-20 ⑦ C층: 설치된 외부 디버거 목록.
   * 설치돼 있지 않은 항목도 함께 돌려준다(화면이 "설치되어 있지 않음"을 적어야 하므로).
   */
  app.get('/api/external-debuggers', (req, res) => {
    try {
      const root = req.query['root'];
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root query required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      res.json({ debuggers: listExternalDebuggers(resolvedRoot) });
    } catch (err) {
      logger.error('GET /api/external-debuggers failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** POST /api/external-debuggers/launch — 고른 도구로 `.sln`/`.uproject`/폴더를 연다(detached). */
  app.post('/api/external-debuggers/launch', (req, res) => {
    try {
      const { id, root } = req.body as { id?: string; root?: string };
      if (typeof id !== 'string' || typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'id and root required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      const result = launchExternalDebugger(id as Parameters<typeof launchExternalDebugger>[0], resolvedRoot);
      if (!result.ok) {
        res.status(400).json({ error: result.error ?? 'launch failed' });
        return;
      }
      res.json({ ok: true });
    } catch (err) {
      logger.error('POST /api/external-debuggers/launch failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/mcp-servers — §5.5 #17-31: 이 프로젝트에서 쓸 수 있는 MCP 전부 — 글로벌(`~/.claude.json` 최상위) · 로컬(그 프로젝트 엔트리) · 프로젝트(`.mcp.json`) · 프리셋.
   * 매 호출마다 디스크를 다시 읽는다(앱 밖에서 `claude mcp add` 한 직후에도 새로고침으로 보이게). 가드는 `isWithinOpenableRoots`.
   */
  app.get('/api/mcp-servers', (req, res) => {
    try {
      const root = req.query['root'];
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root query required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`mcp-servers blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      // 프리셋 줄의 켜짐은 파일이 아니라 이 에이전트의 설정이 진실이다(#17-20 ⑥).
      const agentId = req.query['agentId'];
      const presetIds = typeof agentId === 'string' && agentId.length > 0
        ? graphManager.getAgentConfig(agentId)?.mcpServers
        : undefined;
      res.json(scanMcpInventory(resolvedRoot, presetIds));
    } catch (err) {
      logger.error('GET /api/mcp-servers failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/mcp-servers/toggle — §5.5 #17-31 ④: 그 서버를 이 프로젝트에서 켜거나 끈다.
   * 쓰는 곳은 `~/.claude.json` 의 그 프로젝트 엔트리 하나뿐(= `/mcp disable` 과 같은 자리) — `.mcp.json`·`.claude/settings*.json` 은 읽기만. 프리셋(`scope='preset'`)은 받지 않는다 — `PUT /api/agent-config/:agentId` 가 통로다.
   * 응답은 갱신된 인벤토리라 화면이 다시 묻지 않는다.
   */
  app.post('/api/mcp-servers/toggle', (req, res) => {
    try {
      const { root, scope, name, enabled, agentId } = req.body as {
        root?: string; scope?: string; name?: string; enabled?: boolean; agentId?: string;
      };
      if (typeof root !== 'string' || root.length === 0 || typeof name !== 'string' || name.length === 0) {
        res.status(400).json({ error: 'root and name required' });
        return;
      }
      if (scope !== 'global' && scope !== 'local' && scope !== 'project') {
        res.status(400).json({ error: 'scope must be global | local | project' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      const result = setMcpServerEnabled(resolvedRoot, scope, name, enabled === true);
      if (!result.ok) {
        res.status(400).json({ error: result.reason });
        return;
      }
      const presetIds = typeof agentId === 'string' && agentId.length > 0
        ? graphManager.getAgentConfig(agentId)?.mcpServers
        : undefined;
      res.json({ ok: true, inventory: scanMcpInventory(resolvedRoot, presetIds) });
    } catch (err) {
      logger.error('POST /api/mcp-servers/toggle failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/hooks — §5.5 #17-32: 이 프로젝트(=이 세션)에 적용되는 Claude Code 훅 전부 — 글로벌(`~/.claude/settings.json`)·프로젝트·로컬(`settings.local.json`)·관리자 정책.
   * 매 호출마다 디스크를 다시 읽는다(앱 밖에서 훅을 추가한 직후에도 보이게, #17-32 ③). 가드는 `isWithinOpenableRoots`.
   */
  app.get('/api/hooks', (req, res) => {
    try {
      const root = req.query['root'];
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root query required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        logger.warn(`hooks blocked (outside project root): "${root}"`);
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      res.json(scanHookInventory(resolvedRoot));
    } catch (err) {
      logger.error('GET /api/hooks failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/hooks/toggle — §5.5 #17-32 ④: 그 훅을 이 컴퓨터에서 켜거나 끈다.
   * Claude Code 에는 훅 끄기 손잡이가 없어 명령 객체를 같은 블록 안 `hooks` ↔ `_vibisualDisabled` 사이로 옮긴다(지우지 않는다 = 늘 되돌릴 수 있다).
   * 관리자 정책(`managed`)과 우리 자신의 블록은 받지 않는다. 응답은 갱신된 인벤토리.
   */
  app.post('/api/hooks/toggle', (req, res) => {
    try {
      const { root, scope, event, matcher, command, enabled } = req.body as {
        root?: string; scope?: string; event?: string; matcher?: string; command?: string; enabled?: boolean;
      };
      if (typeof root !== 'string' || root.length === 0
        || typeof event !== 'string' || event.length === 0
        || typeof command !== 'string' || command.length === 0) {
        res.status(400).json({ error: 'root, event and command required' });
        return;
      }
      if (scope !== 'user' && scope !== 'project' && scope !== 'local') {
        res.status(400).json({ error: 'scope must be user | project | local' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      const result = setHookEnabled(
        resolvedRoot, scope, event, typeof matcher === 'string' ? matcher : '', command, enabled === true,
      );
      if (!result.ok) {
        res.status(400).json({ error: result.reason });
        return;
      }
      res.json({ ok: true, inventory: scanHookInventory(resolvedRoot) });
    } catch (err) {
      logger.error('POST /api/hooks/toggle failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * GET /api/claude-plugins — §5.5 #17-33: 이 프로젝트에서 본 Claude Code 플러그인 + 마켓.
   * 진실은 CLI 자신의 답(`claude plugin list --json --available`) — 매 호출마다 다시 묻는다. CLI 가 `cwd` 로 `project`/`local` 범위를 해석하므로 그 프로젝트에서 띄운다. 가드는 `isWithinOpenableRoots`.
   */
  /**
   * §5.5 #17-33 ⑦ — 인벤토리에 마지막 마켓 갱신 시각을 얹는다.
   * CLI 는 클론 시각을 알려 주지 않고 `known_marketplaces.json` 읽기는 ② 가 막으므로 우리가 부른 시각을 우리가 적는다(없으면 클론이 오래 멈춰도 화면이 말이 없다 — 실측 36일).
   */
  async function inventoryWithRefreshMarks(projectPath: string): Promise<ClaudePluginInventory> {
    const inv = await scanClaudePlugins(projectPath);
    const refresh = appStateGetClaudePluginRefresh();
    return {
      ...inv,
      ...(refresh.lastMarketAt ? { marketRefreshedAt: refresh.lastMarketAt } : {}),
      ...(refresh.lastError ? { marketRefreshError: refresh.lastError } : {}),
    };
  }

  app.get('/api/claude-plugins', (req, res) => {
    void (async () => {
      try {
        const root = req.query['root'];
        if (typeof root !== 'string' || root.length === 0) {
          res.status(400).json({ error: 'root query required' });
          return;
        }
        const resolvedRoot = path.resolve(root);
        if (!isWithinOpenableRoots(resolvedRoot)) {
          logger.warn(`claude-plugins blocked (outside project root): "${root}"`);
          res.status(403).json({ error: 'Path outside project root' });
          return;
        }
        res.json(await inventoryWithRefreshMarks(resolvedRoot));
      } catch (err) {
        logger.error('GET /api/claude-plugins failed', err);
        res.status(500).json({ error: 'Internal server error' });
      }
    })();
  });

  /** §5.5 #17-33 ⑦ — 자동 갱신 설정 읽기/쓰기. 플러그인은 사용자 컴퓨터에서 임의 코드를 도는 물건이라 끌 자리가 반드시 있어야 한다. 기본은 켬. */
  app.get('/api/claude-plugin-refresh', (_req, res) => {
    res.json({ ok: true, ...appStateGetClaudePluginRefresh(), running: isClaudePluginRefreshRunning() });
  });

  app.put('/api/claude-plugin-refresh', (req, res) => {
    try {
      const body = req.body as { market?: unknown; plugins?: unknown; intervalHours?: unknown };
      const current = appStateGetClaudePluginRefresh().settings;
      // 부분 페이로드로 와도 나머지를 강등시키지 않는다(§5.3 #12-1 agent-config 가 겪은 그 사고).
      appStateSetClaudePluginRefresh({
        settings: normalizePluginRefreshSettings({
          market: typeof body.market === 'boolean' ? body.market : current.market,
          plugins: typeof body.plugins === 'boolean' ? body.plugins : current.plugins,
          intervalHours: typeof body.intervalHours === 'number' ? body.intervalHours : current.intervalHours,
        }),
      });
      res.json({ ok: true, ...appStateGetClaudePluginRefresh() });
    } catch (err) {
      logger.error('PUT /api/claude-plugin-refresh failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /**
   * POST /api/claude-plugins/action — §5.5 #17-33 ④⑤: 켜기·끄기·설치·제거·마켓 추가/제거.
   * 전부 CLI 위임이라 창구 하나 — git clone·설치 상태 파일 쓰기를 흉내 내면 CLI 상태와 갈린다. 응답에 갱신된 인벤토리를 싣는다.
   */
  app.post('/api/claude-plugins/action', (req, res) => {
    void (async () => {
      try {
        const { root, action, id, scope, source } = req.body as {
          root?: string; action?: string; id?: string; scope?: string; source?: string;
        };
        if (typeof root !== 'string' || root.length === 0) {
          res.status(400).json({ error: 'root required' });
          return;
        }
        const resolvedRoot = path.resolve(root);
        if (!isWithinOpenableRoots(resolvedRoot)) {
          res.status(403).json({ error: 'Path outside project root' });
          return;
        }
        const pluginScope = scope === 'project' || scope === 'local' ? scope : 'user';

        let result: PluginMutationResult;
        switch (action) {
          case 'enable':
          case 'disable': {
            if (typeof id !== 'string' || id.length === 0) {
              res.status(400).json({ error: 'id required' });
              return;
            }
            result = await setClaudePluginEnabled(resolvedRoot, id, pluginScope, action === 'enable');
            break;
          }
          case 'install': {
            if (typeof id !== 'string' || id.length === 0) {
              res.status(400).json({ error: 'id required' });
              return;
            }
            result = await installClaudePlugin(resolvedRoot, id, pluginScope);
            break;
          }
          case 'uninstall': {
            if (typeof id !== 'string' || id.length === 0) {
              res.status(400).json({ error: 'id required' });
              return;
            }
            result = await uninstallClaudePlugin(resolvedRoot, id, pluginScope);
            break;
          }
          case 'marketplace-add': {
            if (typeof source !== 'string' || source.trim().length === 0) {
              res.status(400).json({ error: 'source required' });
              return;
            }
            result = await addClaudeMarketplace(resolvedRoot, source.trim());
            break;
          }
          case 'marketplace-remove': {
            if (typeof source !== 'string' || source.trim().length === 0) {
              res.status(400).json({ error: 'source required' });
              return;
            }
            result = await removeClaudeMarketplace(resolvedRoot, source.trim());
            break;
          }
          // §5.5 #17-33 ⑦ — 여기부터 셋이 "손으로 하던 갱신" 을 앱 안으로 들인 자리다.
          case 'marketplace-update': {
            // `source` 는 선택 — 없으면 붙어 있는 마켓 전부(CLI 규약 그대로).
            result = await updateClaudeMarketplaces(
              resolvedRoot,
              typeof source === 'string' ? source.trim() : undefined,
            );
            if (result.ok) appStateSetClaudePluginRefresh({ lastMarketAt: Date.now(), lastError: null });
            else appStateSetClaudePluginRefresh({ lastError: result.reason });
            break;
          }
          case 'update': {
            if (typeof id !== 'string' || id.length === 0) {
              res.status(400).json({ error: 'id required' });
              return;
            }
            result = await updateClaudePlugin(resolvedRoot, id, pluginScope);
            break;
          }
          case 'update-all': {
            // 마켓을 먼저 끌어오고 뒤처진 것을 올린다 — 순서가 뒤집히면 옛 마켓으로 견줘 새 판을 놓친다.
            const refreshed = await runClaudePluginRefresh(resolvedRoot, { force: true, market: true, plugins: true });
            const failed = refreshed.plugins.failed;
            result = failed.length === 0
              ? { ok: true }
              // 일부만 실패해도 사유는 CLI 출력 그대로 — 우리가 요약하면 원인이 지워진다(④).
              : { ok: false, reason: failed.map((f) => `${f.id}: ${f.reason}`).join(' / ').slice(0, 400) };
            break;
          }
          default:
            res.status(400).json({ error: 'unknown action' });
            return;
        }

        // §5.5 #17-33 ⑦ — **아홉 동작이 전부 플러그인 상태를 바꾼다.** 스킬 목록이 들고 있는
        // "이 플러그인이 켜져 있는가" 메모를 여기서 한 번에 버린다. 갈래마다 따로 버리면
        // 언젠가 하나를 빠뜨리고, 그 빠뜨림은 "왜 목록이 그대로지" 라는 로직 버그로 오진된다.
        invalidatePluginStateCache();

        if (!result.ok) {
          // 실패해도 목록은 함께 준다 — 실패 뒤 화면이 옛 상태로 남아 있으면 무엇이 됐는지 알 수 없다.
          res.status(400).json({ error: result.reason, inventory: await inventoryWithRefreshMarks(resolvedRoot) });
          return;
        }
        res.json({ ok: true, inventory: await inventoryWithRefreshMarks(resolvedRoot) });
      } catch (err) {
        logger.error('POST /api/claude-plugins/action failed', err);
        res.status(500).json({ error: 'Internal server error' });
      }
    })();
  });

  /**
   * POST /api/unreal/attach — §5.5 #17-20 ③⑦: 실행 중인 언리얼 에디터에 디버거를 붙인다(`-WaitForDebugger` 로 띄우면 붙을 때까지 멈춰 있다).
   * 멈춰 세우는 일은 재배포할 수 없는 네이티브 디버거(⑦) 몫이라 우리는 pid 를 찾아 JIT 디버거에 넘기기만 한다. 조회·위임 전용.
   */
  app.post('/api/unreal/attach', (req, res) => {
    try {
      const { root } = req.body as { root?: string };
      if (typeof root !== 'string' || root.length === 0) {
        res.status(400).json({ error: 'root required' });
        return;
      }
      const resolvedRoot = path.resolve(root);
      if (!isWithinOpenableRoots(resolvedRoot)) {
        res.status(403).json({ error: 'Path outside project root' });
        return;
      }
      const result = attachDebuggerToEditor(resolvedRoot);
      if (!result.ok) {
        // 실패 사유는 화면이 그대로 적어야 한다(에디터가 안 떠 있는 것과 디버거가 없는 것은 다른 문제).
        res.status(409).json({ error: result.error ?? 'attach failed' });
        return;
      }
      res.json({ ok: true, pid: result.pid });
    } catch (err) {
      logger.error('POST /api/unreal/attach failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  // §5.5 #17-20 ⑩⑫ — 공통 디버그 층. 연결은 서버가 소유한다(소켓·자식 프로세스는 브라우저가 못 연다).
  // 전부 런타임 무관 창구 — 언어가 갈리는 것은 표(`DEBUG_ADAPTERS`) 안에서다. 세션은 프로세스 수명이라 broadcast 는 `debug_event` 로만, checkpoint 미관여.

  /** GET /api/debug/adapters — 이 컴퓨터에서 쓸 수 있는 디버그 어댑터 목록(없으면 없다고 답한다). */
  app.get('/api/debug/adapters', (_req, res) => {
    try {
      res.json({ adapters: listDebugAdapters() });
    } catch (err) {
      logger.error('GET /api/debug/adapters failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** GET /api/debug/sessions — 살아 있는 디버그 세션(클라 재접속 시 한 번 받아 간다). */
  app.get('/api/debug/sessions', (_req, res) => {
    res.json({ sessions: debugSessionManager.list() });
  });
}
