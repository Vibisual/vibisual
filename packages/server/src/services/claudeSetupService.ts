import { randomUUID } from 'node:crypto';
import type { ClaudeSetupState, ClaudeSetupProgress, WSMessage } from '@vibisual/shared';
import {
  CLAUDE_SETUP_INSTALL_TIMEOUT_MS,
  CLAUDE_SETUP_VERIFY_RETRY_INTERVAL_MS,
  CLAUDE_SETUP_VERIFY_RETRY_MAX,
  CLAUDE_SETUP_OUTPUT_MAX_CHARS,
} from '@vibisual/shared';
import { logger } from '../logger.js';
import { broadcast } from '../broadcastBus.js';
import { getClaudeBin, invalidateClaudeBinCache } from './claudeBin.js';
import { probeClaudeBinVersion } from './claudeVersionService.js';
import { managedEngineService } from './managedEngineService.js';
import { hostPlatformTarget } from './managedEngineLayout.js';

/**
 * §4 (첫 실행 설치 온보딩) — 앱 전용 `claude` 가 없는 사람에게 받아 주는 서버 창구.
 * 미설치는 화면 신호가 없다(`LoginWindow` 는 `error`=판정 불가면 일부러 안 뜬다). 그래서 "없다"를 1급 상태(`ClaudeSetupState.phase`)로 세워 클라가 권장형 게이트를 띄운다.
 * 받는 것은 앱 전용 사본(`~/.vibisual/cli-engines/claude`, `managedEngineService`) 하나다. PC 의 다른 Claude 는 있어도 "없음"이고, 공식 인스톨러 명령도 안내하지 않는다(앱이 쓰지 않는 자리에 깔린다).
 * 터미널이 아니라 서버가 받는다 — 터미널 transport 가 없는 창(§4 모바일 웹)에서도 돌고 진행을 모든 창에 같은 값으로 push 한다.
 * 영속화 ❌ — 설치 여부는 디스크로 아는 기기 단위 파생 사실이라 `ProjectCheckpoint` 에 넣지 않는다(런타임 캐시 + `GraphSnapshot.claudeSetup`).
 */

interface SetupSession {
  setupId: string;
  startedAt: number;
  status: ClaudeSetupProgress['status'];
  output: string;
  exitCode?: number;
  binPath?: string;
  version?: string;
  error?: string;
}

type StateListener = (state: ClaudeSetupState) => void;

class ClaudeSetupService {
  private cached: ClaudeSetupState | null = null;
  /** 동시 호출 합류 — 부팅 폴링·REST·게이트가 겹쳐도 probe 는 한 번만 돈다. */
  private inflightRefresh: Promise<ClaudeSetupState> | null = null;
  private install: SetupSession | null = null;
  private listeners = new Set<StateListener>();

  get(): ClaudeSetupState | null {
    return this.cached;
  }

  getProgress(): ClaudeSetupProgress | null {
    return this.install ? toProgress(this.install) : null;
  }

  /**
   * 상태가 바뀔 때 알림 — `index.ts` 가 `graphManager.setClaudeSetup` + `broadcastSnapshot` 을 건다.
   * 설치는 비동기로 끝나므로, 끝나는 순간을 REST 응답이 아니라 이 경로로 화면에 전달한다.
   */
  onChange(listener: StateListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(state: ClaudeSetupState): void {
    this.cached = state;
    for (const l of this.listeners) {
      try {
        l(state);
      } catch (err) {
        logger.warn(`[claudeSetup] listener failed: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  }

  /** 현재 실행본을 판정해 상태를 갱신한다. 실패해도 throw 하지 않는다. */
  async refresh(): Promise<ClaudeSetupState> {
    if (this.inflightRefresh) return this.inflightRefresh;
    const run: Promise<ClaudeSetupState> = this.probe().finally(() => {
      if (this.inflightRefresh === run) this.inflightRefresh = null;
    });
    this.inflightRefresh = run;
    return run;
  }

  private async probe(): Promise<ClaudeSetupState> {
    const bin = getClaudeBin();
    const det = bin.source === 'managed' ? await probeClaudeBinVersion(bin.binPath) : { version: null };
    const base = {
      canAutoInstall: hostPlatformTarget('claude') !== null,
      checkedAt: Date.now(),
    };

    if (det.version) {
      // 쓸 수 있는 실행본이 있다 — 직전 설치 실패 기록이 있어도 여기서 해소된다.
      const next: ClaudeSetupState = {
        ...base,
        phase: 'ready',
        binPath: bin.binPath,
        version: det.version,
        source: bin.source,
      };
      this.emit(next);
      return next;
    }

    // 설치가 도는 중이면 "없음"이 아니라 "설치 중"이다(게이트가 진행 화면을 유지하도록).
    const running = this.install?.status === 'starting' || this.install?.status === 'running';
    const error = (this.install?.status === 'error' ? this.install.error : undefined) ?? managedEngineService.status('claude').lastError ?? undefined;
    const next: ClaudeSetupState = {
      ...base,
      phase: running ? 'installing' : error ? 'failed' : 'missing',
      source: 'unknown',
      ...(!running && error ? { error } : {}),
    };
    this.emit(next);
    return next;
  }

  /**
   * 앱 전용 받기 실행. 이미 도는 중이면 같은 in-flight 진행 상태를 그대로 돌려준다
   * (여러 창에서 동시에 눌러도 설치는 한 번만).
   */
  startInstall(): ClaudeSetupProgress {
    if (this.install && (this.install.status === 'starting' || this.install.status === 'running')) {
      return toProgress(this.install);
    }

    const session: SetupSession = {
      setupId: randomUUID(),
      startedAt: Date.now(),
      status: 'starting',
      output: '',
    };
    this.install = session;

    if (!hostPlatformTarget('claude')) {
      this.finishInstall(session, {
        status: 'error',
        error: `No official Claude Code build for ${process.platform}/${process.arch}.`,
      });
      return toProgress(session);
    }
    logger.info('[claudeSetup] installing the app-managed Claude Code');
    session.status = 'running';
    this.pushProgress(session);
    this.emitInstallingState();

    const appendOutput = (line: string): void => {
      if (this.install !== session) return;
      const next = `${session.output}${line}\n`;
      session.output =
        next.length > CLAUDE_SETUP_OUTPUT_MAX_CHARS ? next.slice(-CLAUDE_SETUP_OUTPUT_MAX_CHARS) : next;
      this.pushProgress(session);
    };

    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      this.finishInstall(session, {
        status: 'error',
        error: `install timed out after ${CLAUDE_SETUP_INSTALL_TIMEOUT_MS}ms`,
      });
    }, CLAUDE_SETUP_INSTALL_TIMEOUT_MS);

    void managedEngineService.ensureLatest('claude', { manual: true, report: appendOutput }).then((result) => {
      clearTimeout(timer);
      if (timedOut) return;
      const ok = result.outcome === 'installed' || result.outcome === 'up-to-date' || result.outcome === 'skipped-rolled-back';
      session.exitCode = ok ? 0 : 1;
      if (!ok) {
        this.finishInstall(session, { status: 'error', error: result.error ?? 'install failed' });
        return;
      }
      // 받기가 끝나도 곧바로 성공으로 단정하지 않는다 — 실제로 `--version` 이 도는지가 유일한 근거다.
      // 확인하다 던지면 끝맺어 준다 — 안 그러면 화면이 "설치 중"에서 멈춘다.
      this.verifyAfterInstall(session).catch((err: unknown) => {
        this.finishInstall(session, { status: 'error', error: err instanceof Error ? err.message : String(err) });
      });
    });

    return toProgress(session);
  }

  /**
   * 설치 직후 검증. 받기가 끝나도 파일 flush·백신 검사가 한 박자 늦을 수 있어
   * 바로 실패로 단정하지 않고 짧은 간격으로 몇 번 더 확인한다.
   */
  private async verifyAfterInstall(session: SetupSession): Promise<void> {
    for (let attempt = 0; attempt < CLAUDE_SETUP_VERIFY_RETRY_MAX; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, CLAUDE_SETUP_VERIFY_RETRY_INTERVAL_MS));
      }
      // 방금 깔린 실행본은 캐시된 해석 결과(없음)와 다르다 — 매 시도마다 다시 푼다.
      // 이게 있어야 **재시작 없이** 바로 로그인·에이전트 실행으로 넘어갈 수 있다.
      invalidateClaudeBinCache();
      const bin = getClaudeBin();
      const det = await probeClaudeBinVersion(bin.binPath);
      if (det.version) {
        this.finishInstall(session, {
          status: 'done',
          binPath: bin.binPath,
          version: det.version,
        });
        return;
      }
    }
    const tail = session.output.trim().slice(-300);
    this.finishInstall(session, {
      status: 'error',
      error: tail || `install finished with code ${String(session.exitCode)} but no working claude was found`,
    });
  }

  private finishInstall(
    session: SetupSession,
    patch: { status: 'done' | 'error'; error?: string; binPath?: string; version?: string },
  ): void {
    if (this.install !== session) return;
    if (session.status === 'done' || session.status === 'error') return;
    session.status = patch.status;
    if (patch.error !== undefined) session.error = patch.error;
    if (patch.binPath !== undefined) session.binPath = patch.binPath;
    if (patch.version !== undefined) session.version = patch.version;
    if (patch.status === 'done') {
      logger.info(`[claudeSetup] installed ${patch.version ?? '?'} at ${patch.binPath ?? '?'}`);
    } else {
      logger.warn(`[claudeSetup] install failed: ${patch.error ?? 'unknown'}`);
    }
    this.pushProgress(session);
    // 방금 바뀐 결과를 실어야 하므로, 그 전에 시작한 판정에 합류하지 않는다(합류하면 실패가 "설치 중"으로 굳는다).
    this.inflightRefresh = null;
    void this.refresh().catch((err: unknown) => { logger.warn(`[claudeSetup] state check after install failed: ${err instanceof Error ? err.message : String(err)}`); });
  }

  /** 설치 시작 시점의 상태(=installing)를 화면에 먼저 반영한다. */
  private emitInstallingState(): void {
    const prev = this.cached;
    this.emit({
      canAutoInstall: hostPlatformTarget('claude') !== null,
      checkedAt: Date.now(),
      phase: 'installing',
      ...(prev?.binPath ? { binPath: prev.binPath } : {}),
    });
  }

  private pushProgress(session: SetupSession): void {
    const msg: WSMessage = {
      type: 'claude_setup_progress',
      timestamp: Date.now(),
      payload: toProgress(session),
    };
    broadcast(msg);
  }
}

function toProgress(s: SetupSession): ClaudeSetupProgress {
  return {
    setupId: s.setupId,
    status: s.status,
    output: s.output,
    ...(s.exitCode !== undefined ? { exitCode: s.exitCode } : {}),
    ...(s.binPath !== undefined ? { binPath: s.binPath } : {}),
    ...(s.version !== undefined ? { version: s.version } : {}),
    ...(s.error !== undefined ? { error: s.error } : {}),
  };
}

export const claudeSetupService = new ClaudeSetupService();
