/**
 * §5.14 — 플레이 버블의 기동/정지. **새 실행 레이어를 만들지 않는다** — §7.11 의 `processChecker` 를 한 흐름으로 엮을 뿐이다:
 * 포트를 묻는다 → 띄운다 → 살아날 때까지 지켜본다 → URL 을 돌려준다(또는 왜 안 떴는지 한 줄로).
 * §7.11 의 `ServerEntry`·iframe 위성으로 **등록하지 않는다** — 그쪽은 Claude 의 background bash 가 띄운 서버를 전제로 owning-shell 검사·strict 1:1 을 걸어,
 * 여기서 직접 낳은 detached child 를 등록하면 1:1 self-healing 이 곧바로 지운다.
 */
import net from 'node:net';
import fs from 'node:fs';

import type { PlayBubble, PlayRecipe } from '@vibisual/shared';
import { PLAY_PROBE_INTERVAL_MS, PLAY_START_TIMEOUT_MS } from '@vibisual/shared';

import { logger } from '../logger.js';
import { launchPlayCommand, type PlayLaunch } from './playProcess.js';
import { isPortAlive, isUrlServing, resolveServingUrl } from './processChecker.js';
import { isStaticRootRegistered, registerStaticRoot, unregisterStaticRoot } from './playStaticHost.js';

/** 기동 결과. 실패해도 던지지 않는다 — 버블에 사유를 적어 보여 주는 게 목적이다. */
export interface PlayStartOutcome {
  ok: boolean;
  url?: string;
  port?: number;
  error?: string;
  /** 그 포트의 서버는 우리가 띄운 것이 아니다 — 프리뷰만 연결했고 끄기도 프리뷰만 닫는다. */
  attached?: boolean;
  /** 기다리는 동안 끄거나 다시 눌렀다. 버블 상태는 그 동작이 이미 정했으니 이 결과로 덮지 않는다. */
  cancelled?: boolean;
}

/** `owned` 우리 서버가 떠 있다 · `attached` 포트는 살아 있지만 우리 것이 아니다 · `gone` 포트가 죽었다. */
export type PlayLiveness = 'owned' | 'attached' | 'gone';

/** 시험이 갈아 끼우는 자리 — 기본값은 실제 포트와 프로세스를 다룬다. */
export interface PlayRunnerDeps {
  isPortAlive: (port: number) => Promise<boolean>;
  isUrlServing: (url: string) => Promise<boolean>;
  /** 루프백 별칭 중 실제로 응답하는 주소(없으면 null). */
  resolveServingUrl: (url: string) => Promise<string | null>;
  launch: (command: string, cwd?: string) => PlayLaunch | null;
  findFreePort: () => Promise<number>;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export interface PlayRunner {
  startPlay(bubble: PlayBubble): Promise<PlayStartOutcome>;
  stopPlay(bubble: PlayBubble): Promise<void>;
  checkPlay(bubble: PlayBubble): Promise<PlayLiveness>;
  stopAllPlays(): Promise<void>;
}

/**
 * 포트를 모르는 명령을 위한 후보 목록 — 명령에서 포트를 못 뽑으면 기동 전후로 **새로 열린 포트**를 여기서 찾는다
 * (배너를 정규식으로 뜯는 것보다 정확하다 — 실제로 listen 한 포트만 잡힌다).
 */
const COMMON_DEV_PORTS: readonly number[] = [
  3000, 3001, 3333, 4000, 4173, 4200, 4321, 5000, 5173, 5174, 5175, 5273,
  7357, 8000, 8080, 8081, 8082, 8787, 8788, 8888, 9000, 1420,
];

/** 끈 뒤 프로세스가 사라지길 기다리는 상한. `terminateChildTree` 의 SIGKILL(1.5초)보다 길고 앱 종료 상한(4초)보다 짧아야 한다. */
const RELEASE_TIMEOUT_MS = 2_000;
/** 프로세스가 사라진 뒤 포트까지 비길 기다리는 상한 — 남이 같은 포트를 다른 주소로 쥐고 있으면 영영 안 빈다. */
const RELEASE_PORT_GRACE_MS = 500;
const RELEASE_POLL_MS = 50;

const CANCELLED: PlayStartOutcome = { ok: false, cancelled: true };

/** 버블 하나가 띄운 것. 버블 레코드의 `port`·`status` 가 아니라 이 장부만이 "우리 것"의 근거다. */
interface PlayRun {
  cancelled: boolean;
  launch: PlayLaunch | null;
  port?: number;
  command?: string;
  cwd?: string;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** OS 에게 비어 있는 포트를 하나 받아 온다(`{port}` 토큰 치환용). */
function findFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = typeof addr === 'object' && addr !== null ? addr.port : 0;
      srv.close(() => (port > 0 ? resolve(port) : reject(new Error('no free port'))));
    });
  });
}

function buildUrl(port: number, openPath?: string): string {
  const suffix = openPath && openPath !== '/' ? (openPath.startsWith('/') ? openPath : `/${openPath}`) : '/';
  return `http://127.0.0.1:${port}${suffix}`;
}

const SYSTEM_DEPS: PlayRunnerDeps = {
  isPortAlive,
  isUrlServing,
  resolveServingUrl,
  launch: launchPlayCommand,
  findFreePort,
  sleep,
  now: Date.now,
};

export function createPlayRunner(overrides: Partial<PlayRunnerDeps> = {}): PlayRunner {
  const deps: PlayRunnerDeps = { ...SYSTEM_DEPS, ...overrides };
  const runs = new Map<string, PlayRun>();
  /** 끝내는 중인 것들. 다음 기동은 이걸 기다린다 — 죽어 가는 우리 서버를 "이미 떠 있는 서버"로 읽지 않게. */
  const releasing = new Set<Promise<void>>();

  async function aliveSet(ports: readonly number[]): Promise<Set<number>> {
    const out = new Set<number>();
    await Promise.all(
      ports.map(async (p) => {
        if (await deps.isPortAlive(p)) out.add(p);
      }),
    );
    return out;
  }

  async function killAndWait(launch: PlayLaunch, port: number | undefined): Promise<void> {
    await launch.kill();
    let deadline = deps.now() + RELEASE_TIMEOUT_MS;
    let dead = false;
    while (deps.now() < deadline) {
      if (!dead && !(await launch.alive())) {
        dead = true;
        deadline = Math.min(deadline, deps.now() + RELEASE_PORT_GRACE_MS);
      }
      if (dead && (port === undefined || !(await deps.isPortAlive(port)))) return;
      await deps.sleep(RELEASE_POLL_MS);
    }
    logger.info(
      dead
        ? `play: port ${port} still answers after our process ended — not ours, left alone`
        : `play: process still running ${RELEASE_TIMEOUT_MS}ms after stop`,
    );
  }

  /** 이 장부가 띄운 것을 끝내고 사라질 때까지 기다린다. 띄운 것이 없으면(연결만 했거나 아직 안 띄움) 아무것도 안 한다. */
  function release(run: PlayRun): Promise<void> {
    const { launch, port } = run;
    run.launch = null;
    if (!launch) return Promise.resolve();
    const job: Promise<void> = killAndWait(launch, port)
      .catch((err: unknown) => { logger.warn(`play: stop failed — ${String(err)}`); })
      .finally(() => { releasing.delete(job); });
    releasing.add(job);
    return job;
  }

  /** 정적 서빙 — 명령 없이 폴더를 그대로 연다. */
  async function startStatic(bubble: PlayBubble, recipe: PlayRecipe, run: PlayRun): Promise<PlayStartOutcome> {
    const root = recipe.root;
    if (!root) return { ok: false, error: 'recipe.root missing' };
    try {
      if (!fs.statSync(root).isDirectory()) return { ok: false, error: `not a directory: ${root}` };
    } catch {
      return { ok: false, error: `folder not found: ${root}` };
    }

    const { port, base } = await registerStaticRoot(bubble.id, root);
    const suffix = recipe.openPath && recipe.openPath !== '/' ? (recipe.openPath.startsWith('/') ? recipe.openPath : `/${recipe.openPath}`) : '/';
    const url = `${base}${suffix}`;

    // 우리가 서빙하므로 응답 확인이 곧 "그 파일이 실제로 있다" 는 확인이다.
    for (let i = 0; i < 5 && !run.cancelled; i += 1) {
      const serving = await deps.isUrlServing(url);
      if (run.cancelled) break;
      if (serving) return { ok: true, url, port };
      await deps.sleep(120);
    }
    if (run.cancelled) {
      // 다시 누른 것이면 새 기동이 같은 등록을 쓴다 — 꺼진 것일 때만 내린다.
      if (!runs.has(bubble.id)) unregisterStaticRoot(bubble.id);
      return CANCELLED;
    }
    unregisterStaticRoot(bubble.id);
    return { ok: false, error: `no page at ${suffix} — check the folder` };
  }

  /** 명령 기동 — 포트를 묻고, 띄우고, 살아날 때까지 지켜본다. */
  async function startCommand(recipe: PlayRecipe, run: PlayRun): Promise<PlayStartOutcome> {
    const raw = recipe.command?.trim();
    if (!raw) return { ok: false, error: 'recipe.command missing' };

    if (run.launch) {
      // 이 버블이 앞서 띄운 것이 아직 장부에 있다(실행법이 바뀌었거나, 시간 안에 못 떴다가 늦게 뜬 경우).
      const kept = run.launch;
      const sameRecipe =
        run.command === raw && run.cwd === recipe.cwd && (recipe.port === undefined || recipe.port === run.port);
      if (sameRecipe && run.port !== undefined && (await kept.alive()) && (await deps.isPortAlive(run.port))) {
        return run.cancelled ? CANCELLED : { ok: true, url: buildUrl(run.port, recipe.openPath), port: run.port };
      }
      await release(run);
    }
    await Promise.all(releasing);
    if (run.cancelled) return CANCELLED;

    let port = recipe.port;
    if (port !== undefined) {
      // 이미 누가 쓰는 포트면 띄우지 않고 연결만 한다 — 우리 장부에 올리지 않으므로 끄기·앱 종료가 건드리지 않는다.
      if (await deps.isPortAlive(port)) {
        const url = buildUrl(port, recipe.openPath);
        const serving = await deps.resolveServingUrl(url);
        return run.cancelled ? CANCELLED : { ok: true, url: serving ?? url, port, attached: true };
      }
    } else if (raw.includes('{port}')) {
      try {
        port = await deps.findFreePort();
      } catch {
        return { ok: false, error: 'could not reserve a free port' };
      }
    }
    const command = port !== undefined ? raw.replace(/\{port\}/g, String(port)) : raw;

    // 포트를 모르면 "기동 전에 이미 열려 있던 포트"를 먼저 찍어 둔다 — 새로 열린 것만 후보다.
    const before = port === undefined ? await aliveSet(COMMON_DEV_PORTS) : new Set<number>();
    if (run.cancelled) return CANCELLED;

    const launch = deps.launch(command, recipe.cwd);
    if (!launch) return { ok: false, error: 'could not start the command — check the folder' };
    run.launch = launch;
    run.command = raw;
    run.cwd = recipe.cwd;
    run.port = port;

    const deadline = deps.now() + PLAY_START_TIMEOUT_MS;
    while (deps.now() < deadline) {
      await deps.sleep(PLAY_PROBE_INTERVAL_MS);
      if (run.cancelled) return CANCELLED;
      const opened = port !== undefined
        ? ((await deps.isPortAlive(port)) ? port : undefined)
        : [...(await aliveSet(COMMON_DEV_PORTS))].find((p) => !before.has(p));
      if (run.cancelled) return CANCELLED;
      if (opened === undefined) continue;

      run.port = opened;
      const url = buildUrl(opened, recipe.openPath);
      // 포트가 열렸으면 성공으로 본다. 그 경로가 404 인지는 프리뷰 화면이 정직하게 보여 준다.
      void deps.isUrlServing(url).then((serving) => {
        if (!serving) logger.info(`play: port ${opened} alive but ${url} not serving (2xx/3xx) yet`);
      });
      // 우리 명령은 끝났는데 포트가 열렸다 = 기다리는 사이 남이 그 포트를 잡았다.
      const owned = await launch.alive();
      if (run.cancelled) return CANCELLED;
      return { ok: true, url, port: opened, ...(owned ? {} : { attached: true }) };
    }

    return {
      ok: false,
      error:
        port !== undefined
          ? `no response on port ${port} within ${Math.round(PLAY_START_TIMEOUT_MS / 1000)}s`
          : `could not find the port within ${Math.round(PLAY_START_TIMEOUT_MS / 1000)}s — set it in the recipe`,
    };
  }

  /** 버블 하나를 켠다. 실패는 예외가 아니라 사유 문자열로 돌아온다. */
  async function startPlay(bubble: PlayBubble): Promise<PlayStartOutcome> {
    const recipe = bubble.recipe;
    if (!recipe) return { ok: false, error: 'no recipe' };

    // 앞선 것을 이어받는다 — 첫 `await` 전에 장부를 바꿔야 그 사이의 끄기가 이 기동을 취소할 수 있다.
    const previous = runs.get(bubble.id);
    const run: PlayRun = previous ? { ...previous, cancelled: false } : { cancelled: false, launch: null };
    if (previous) { previous.cancelled = true; previous.launch = null; }
    runs.set(bubble.id, run);

    let outcome: PlayStartOutcome;
    try {
      if (recipe.kind === 'static') {
        void release(run);
        outcome = await startStatic(bubble, recipe, run);
      } else {
        if (isStaticRootRegistered(bubble.id)) unregisterStaticRoot(bubble.id);
        outcome = await startCommand(recipe, run);
      }
    } catch (err) {
      outcome = run.cancelled ? CANCELLED : { ok: false, error: String(err) };
    }
    // 못 떴어도 우리가 띄운 것이 살아 있으면 장부에 남긴다 — 앱 종료가 정리하고, 다시 누르면 이어 간다.
    const keep = run.launch !== null && (await run.launch.alive());
    if (!keep && runs.get(bubble.id) === run) runs.delete(bubble.id);
    return run.cancelled ? CANCELLED : outcome;
  }

  /** 버블 하나를 끈다. static 은 서빙 해제, command 는 우리가 띄운 프로세스만 — 연결만 한 서버는 그대로 둔다. */
  async function stopPlay(bubble: PlayBubble): Promise<void> {
    const run = runs.get(bubble.id);
    runs.delete(bubble.id);
    if (run) run.cancelled = true;
    if (isStaticRootRegistered(bubble.id)) unregisterStaticRoot(bubble.id);
    if (run) await release(run);
  }

  /** running 버블이 아직 살아 있는지, 그 서버가 우리 것인지 — 5초 스윕이 쓴다. */
  async function checkPlay(bubble: PlayBubble): Promise<PlayLiveness> {
    const { port } = bubble;
    const portAlive = port !== undefined && (await deps.isPortAlive(port));
    const run = runs.get(bubble.id);
    const launch = run?.launch ?? null;
    const owned = launch !== null && (await launch.alive());
    // 포트가 죽어도 본체가 살아 있으면(재기동 도구) 장부에 둔다 — 포트로 끄지 않으므로 남의 서버를 겨누지 않는다.
    if (run && launch && !owned && run.launch === launch && runs.get(bubble.id) === run) runs.delete(bubble.id);
    if (!portAlive) return 'gone';
    return owned ? 'owned' : 'attached';
  }

  /** 앱 종료 — 우리가 띄운 것만 정리한다(기동을 기다리던 것 포함). 사용자가 직접 켠 서버는 장부에 없다. */
  async function stopAllPlays(): Promise<void> {
    const all = [...runs.values()];
    runs.clear();
    for (const run of all) {
      run.cancelled = true;
      void release(run);
    }
    await Promise.all(releasing);
  }

  return { startPlay, stopPlay, checkPlay, stopAllPlays };
}

const runner = createPlayRunner();

export const startPlay = runner.startPlay;
export const stopPlay = runner.stopPlay;
export const checkPlay = runner.checkPlay;
export const stopAllPlays = runner.stopAllPlays;
