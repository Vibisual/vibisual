/** Claude·Codex 설치 상태 · 로컬 모델 · 음성 받아쓰기. */
import type { Express } from 'express';
import { LOCAL_MODEL_CATALOG_SORTS } from '@vibisual/shared';
import { getCodexInstallsInfo } from '../services/codexSetupService.js';
import { invalidateCodexBinCache } from '../services/codexCli.js';
import { getEngineState, getInflightEngineInstall, installEngine, uninstallEngine } from '../services/localEngineService.js';
import { cancelVoiceInstall, getVoiceAsrState, installVoiceAsr, removeVoiceAsr } from '../services/voiceAsrService.js';
import { ensureVoiceEngine, holdVoiceEngine, releaseVoiceEngine, stopVoiceEngine } from '../services/voiceRecognizerService.js';
import { getLocalHardware, invalidateLocalHardware } from '../services/localHardwareService.js';
import { cancelDownload, deleteModel, downloadModel, listDownloads, listModels, listRepoFiles, searchCatalog, setModelDownloadedHook } from '../services/localModelService.js';
import { listLoadedModels, verifyModelOutput } from '../services/localRunner.js';
import { getLocalSampling } from '../services/localSamplingService.js';
import { getClaudeVersionInfo, getClaudeInstallsInfo, installLatestClaude, getInflightInstall, invalidateLatestCache } from '../services/claudeVersionService.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type EngineRoutesDeps = Pick<RouteContext, 'broadcastSnapshot'>;

export function registerEngineRoutes(app: Express, { broadcastSnapshot }: EngineRoutesDeps): void {
  /** §5.7 #23-1 — GET /api/claude-version — 지금 쓰는 `claude` 버전 + npm registry latest 비교. latest 는 5분 TTL 캐시(`?refresh=1` 로 무효화). */
  app.get('/api/claude-version', async (req, res) => {
    try {
      const force = req.query['refresh'] === '1';
      const info = await getClaudeVersionInfo(force);
      res.json({ ok: true, info });
    } catch (err) {
      logger.error('GET /api/claude-version failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /**
   * §4 — GET /api/claude-installs — 옵션창 Version 탭: PC 의 모든 claude 설치본 + 현재 활성/선택 + 앱·런타임 메타 + npm latest.
   * `?refresh=1` 로 registry 캐시 무효화. 선택 저장은 기존 `PUT /api/user-defaults {claudeBinPath}`.
   */
  app.get('/api/claude-installs', async (req, res) => {
    try {
      const force = req.query['refresh'] === '1';
      const info = await getClaudeInstallsInfo(force);
      res.json({ ok: true, info });
    } catch (err) {
      logger.error('GET /api/claude-installs failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /**
   * §4 (앱 전용 엔진) ④ — GET /api/codex-installs. Version 탭 코덱스 칸의 고르기 목록(기본 = 앱 전용 · 나머지 = 보조).
   * 선택 저장은 `PUT /api/user-defaults {codexBinPath}`(빈 문자열 = 기본). 렌더러 전용(루프백 화이트리스트 ❌).
   */
  app.get('/api/codex-installs', async (_req, res) => {
    try {
      invalidateCodexBinCache(); // 앱 밖에서 깔거나 지웠을 수 있다 — 들어올 때마다 다시 찾는다
      res.json({ ok: true, info: await getCodexInstallsInfo() });
    } catch (err) {
      logger.error('GET /api/codex-installs failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /** §5.7 #23-1 — POST /api/claude-version/install — `npm install -g @anthropic-ai/claude-code` 1회. 단일 in-flight 락(동시 호출은 같은 installId). 진행은 WS `claude_install_progress`. */
  app.post('/api/claude-version/install', (_req, res) => {
    try {
      const progress = installLatestClaude();
      res.json({ ok: true, progress });
    } catch (err) {
      logger.error('POST /api/claude-version/install failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /** §5.7 #23-1 — GET /api/claude-version/install — 진행 중 설치 상태(WS 재연결/새로고침 복구용). */
  app.get('/api/claude-version/install', (_req, res) => {
    res.json({ ok: true, progress: getInflightInstall() });
  });

  /** §5.7 #23-1 — POST /api/claude-version/dismiss-session — "이번 세션 건너뛰기"/"이 버전 계속 쓰기". registry 캐시를 비워 다음 세션(새로고침)에 신선한 결과를 받게 한다. */
  app.post('/api/claude-version/dismiss-session', (_req, res) => {
    invalidateLatestCache();
    res.json({ ok: true });
  });

  // §5.19 All Model — 로컬 LLM(엔진 설치 · 모델 카탈로그 · 내려받기). 그래프 상태는 건드리지 않고, 목록이 바뀌는 조작(설치·내려받기·삭제) 뒤에는 스냅샷을 한 번 민다.

  // §5.19 (E) — 내려받기가 끝나면 그 모델에게 실제로 몇 마디 시켜 본다.
  //   러너와 모델 서비스가 서로 물지 않도록 배선은 여기 한 곳에서 한다.
  setModelDownloadedHook((modelId) => {
    void verifyModelOutput(modelId).then(() => broadcastSnapshot()).catch((err: unknown) => {
      logger.warn('Local model output check failed', err);
    });
  });

  /** GET /api/local-llm — 엔진 상태 + 받아 둔 모델 + 진행 중 내려받기. */
  app.get('/api/local-llm', (_req, res) => {
    void (async (): Promise<void> => {
      try {
        // 사양은 엔진에게 물어 온다 — 캐시가 살아 있으면 프로세스를 띄우지 않는다.
        const hardware = await getLocalHardware();
        res.json({
          ok: true,
          state: {
            engine: getEngineState(),
            models: listModels(),
            downloads: listDownloads(),
            loaded: listLoadedModels(),
            hardware,
          },
        });
      } catch (err) {
        logger.error('GET /api/local-llm failed', err);
        res.status(500).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  /**
   * POST /api/local-llm/engine/install — 엔진 설치 1회 발사.
   * 동시 호출은 같은 in-flight installId 를 돌려준다. 진행은 WS `local_engine_progress`.
   */
  app.post('/api/local-llm/engine/install', (req, res) => {
    try {
      const body = req.body as { backends?: string[] } | undefined;
      const raw = Array.isArray(body?.backends) ? body.backends : [];
      const backends = raw.filter((b): b is 'vulkan' | 'cpu' | 'cuda' => b === 'vulkan' || b === 'cpu' || b === 'cuda');
      const progress = installEngine(backends.length > 0 ? backends : undefined);
      broadcastSnapshot();
      res.json({ ok: true, progress });
    } catch (err) {
      logger.error('POST /api/local-llm/engine/install failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /** GET /api/local-llm/engine/install — 진행 중(또는 마지막) 설치 상태. 재연결 복구용. */
  app.get('/api/local-llm/engine/install', (_req, res) => {
    res.json({ ok: true, progress: getInflightEngineInstall() });
  });

  /**
   * DELETE /api/local-llm/engine — 엔진 삭제.
   * 받아 둔 모델은 건드리지 않는다 — 수십 GB 를 말없이 지우지 않는다(§5.19 (B)).
   */
  app.delete('/api/local-llm/engine', (_req, res) => {
    void (async (): Promise<void> => {
      try {
        await uninstallEngine();
        invalidateLocalHardware(); // 엔진이 없어졌으니 재 둔 장치 정보도 버린다
        broadcastSnapshot();
        res.json({ ok: true });
      } catch (err) {
        logger.error('DELETE /api/local-llm/engine failed', err);
        res.status(500).json({ ok: false, error: (err as Error).message });
      }
    })();
  });

  // §5.5 #17-38 ⑫ 오프라인 받아쓰기 — 마이크를 누르면 화면이 먼저 여기에 묻는다. 준비돼 있으면 곧장 듣고, 아니면 설치 창이 뜬다(§5.19 (B) 와 같은 흐름).

  /** GET /api/voice-asr — 지금 이 PC 가 받아쓰기를 할 수 있는가. 판정 근거는 **디스크의 실물**. */
  app.get('/api/voice-asr', (_req, res) => {
    try {
      res.json({ ok: true, state: getVoiceAsrState() });
    } catch (err) {
      logger.error('GET /api/voice-asr failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /**
   * POST /api/voice-asr/install — 엔진 + 모델을 한 흐름으로 받는다.
   * 동시 호출은 같은 in-flight 를 돌려준다. 진행은 WS `voice_asr_progress`.
   */
  app.post('/api/voice-asr/install', (_req, res) => {
    try {
      res.json({ ok: true, progress: installVoiceAsr() });
    } catch (err) {
      logger.error('POST /api/voice-asr/install failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /** POST /api/voice-asr/install/cancel — 중간에 그만둔다. 받다 만 것은 남겨 다음에 이어받는다. */
  app.post('/api/voice-asr/install/cancel', (_req, res) => {
    res.json({ ok: true, canceled: cancelVoiceInstall() });
  });

  /** DELETE /api/voice-asr — 받아 둔 엔진·모델을 지운다. 묻는 것은 화면 몫(§5.19 (B)). */
  app.delete('/api/voice-asr', (_req, res) => {
    void (async (): Promise<void> => {
      try {
        stopVoiceEngine();
        await removeVoiceAsr();
        res.json({ ok: true });
      } catch (err) {
        logger.error('DELETE /api/voice-asr failed', err);
        res.status(500).json({ ok: false, error: (err as Error).message });
      }
    })();
  });

  /**
   * POST /api/voice-asr/session/start — 받아쓰기 한 번을 시작한다. 엔진이 안 떠 있으면 여기서 띄운다(모델 적재에 몇 초).
   * 데스크톱은 반환 포트에 직접 연결한다. 원격 웹은 모바일 리스너의 인증된 /api/voice-asr/socket 으로 연결한다.
   */
  app.post('/api/voice-asr/session/start', (req, res) => {
    void (async (): Promise<void> => {
      const body = req.body as { sessionId?: string } | undefined;
      const sessionId = typeof body?.sessionId === 'string' ? body.sessionId : '';
      if (!sessionId) {
        res.status(400).json({ ok: false, error: 'sessionId required' });
        return;
      }
      try {
        holdVoiceEngine(sessionId);
        const port = await ensureVoiceEngine();
        res.json({ ok: true, port });
      } catch (err) {
        releaseVoiceEngine(sessionId);
        logger.error('POST /api/voice-asr/session/start failed', err);
        res.status(500).json({ ok: false, error: (err as Error).message });
      }
    })();
  });

  /** POST /api/voice-asr/session/stop — 이 받아쓰기가 끝났다. 마지막 하나가 놓으면 엔진이 유휴로. */
  app.post('/api/voice-asr/session/stop', (req, res) => {
    const body = req.body as { sessionId?: string } | undefined;
    if (typeof body?.sessionId === 'string' && body.sessionId) releaseVoiceEngine(body.sessionId);
    res.json({ ok: true });
  });

  /**
   * GET /api/local-llm/catalog?q=&sort= — 받을 수 있는 저장소 검색(조회로 만든다, 하드코딩 목록 ❌).
   * `sort` 는 §5.19 (E) 네 축(내려받기·하트·트렌딩·최근) 중 하나 — 모르는 값은 내려받기 순으로 떨어뜨린다(낯선 문자열을 카탈로그에 넘기지 않는다).
   */
  app.get('/api/local-llm/catalog', (req, res) => {
    void (async (): Promise<void> => {
      try {
        const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
        const raw = req.query['sort'];
        const sort = LOCAL_MODEL_CATALOG_SORTS.find((s) => s === raw) ?? 'downloads';
        const repos = await searchCatalog(q, sort);
        res.json({ ok: true, repos });
      } catch (err) {
        logger.warn('GET /api/local-llm/catalog failed', err);
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  /** GET /api/local-llm/catalog/files?repo= — 그 저장소의 GGUF(=양자화 선택지) 목록. */
  app.get('/api/local-llm/catalog/files', (req, res) => {
    void (async (): Promise<void> => {
      try {
        const repo = typeof req.query['repo'] === 'string' ? req.query['repo'] : '';
        if (!repo) {
          res.status(400).json({ ok: false, error: 'repo required' });
          return;
        }
        const files = await listRepoFiles(repo);
        res.json({ ok: true, files });
      } catch (err) {
        logger.warn('GET /api/local-llm/catalog/files failed', err);
        res.status(502).json({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
  });

  /** POST /api/local-llm/models/download — 모델 내려받기(재개 가능). 진행은 WS `local_model_progress`. */
  app.post('/api/local-llm/models/download', (req, res) => {
    try {
      const body = req.body as { repo?: string; file?: string; partFiles?: unknown } | undefined;
      const repo = body?.repo ?? '';
      const file = body?.file ?? '';
      if (!repo || !file) {
        res.status(400).json({ ok: false, error: 'repo and file required' });
        return;
      }
      // 쪼개진 모델은 조각 전부를 함께 받는다 — 한 조각만 있으면 그 모델은 못 쓴다.
      const partFiles = Array.isArray(body?.partFiles)
        ? body.partFiles.filter((f): f is string => typeof f === 'string' && f.length > 0)
        : [];
      const progress = downloadModel(repo, file, partFiles.length > 0 ? partFiles : undefined);
      broadcastSnapshot();
      res.json({ ok: true, progress });
    } catch (err) {
      logger.error('POST /api/local-llm/models/download failed', err);
      res.status(500).json({ ok: false, error: (err as Error).message });
    }
  });

  /** POST /api/local-llm/models/cancel — 내려받기 중단. 받다 만 조각은 남긴다(다음에 이어 받게). */
  app.post('/api/local-llm/models/cancel', (req, res) => {
    const body = req.body as { downloadId?: string } | undefined;
    const ok = cancelDownload(body?.downloadId ?? '');
    broadcastSnapshot();
    res.json({ ok });
  });

  /** DELETE /api/local-llm/models/:modelId — 받아 둔 모델 삭제. */
  app.delete('/api/local-llm/models/:modelId', (req, res) => {
    void (async (): Promise<void> => {
      try {
        const removed = await deleteModel(req.params.modelId ?? '');
        broadcastSnapshot();
        res.json({ ok: removed });
      } catch (err) {
        logger.error('DELETE /api/local-llm/models failed', err);
        res.status(500).json({ ok: false, error: (err as Error).message });
      }
    })();
  });

  /**
   * §5.25 (G-2) — GET /api/local-llm/models/:modelId/sampling — 온도를 비워 두면 실제로 쓰이는 값과 출처.
   * 읽기만 한다(엔진을 올리지 않는다). 모르면 `temperature: null`.
   */
  app.get('/api/local-llm/models/:modelId/sampling', (req, res) => {
    void (async (): Promise<void> => {
      try {
        res.json(await getLocalSampling(req.params.modelId ?? ''));
      } catch {
        res.json({ temperature: null, source: null });
      }
    })();
  });
}
