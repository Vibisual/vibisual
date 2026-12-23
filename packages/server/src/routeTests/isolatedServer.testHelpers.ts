/**
 * 서버를 통째로(`runServer`) 임시 홈·임시 프로젝트에서 띄워 진짜 HTTP 로 부르는 시험 틀.
 *
 * 격리는 두 겹이다. ① 환경변수를 물려주지 않고 새로 짓는다 — 홈(HOME·USERPROFILE)·앱 자료(APPDATA·LOCALAPPDATA·XDG_*·VIBISUAL_HOME)·
 * 임시 폴더가 전부 임시 뿌리 아래이고, 실제 설정을 가리키는 값(CLAUDE_CONFIG_DIR·CODEX_HOME·API 키)은 아예 없다. ② 그래도 새면
 * `sandboxGuard` 가 그 호출을 막고 적어 `close()` 가 시험을 실패시킨다.
 *
 * 따로 프로세스로 띄우는 까닭: 홈 경로가 모듈을 읽는 순간 상수로 굳고, 주기 작업은 끄는 창구가 없다 — 프로세스째 띄우고 내려야 남는 것이 없다.
 * 엔진은 `packages/desktop/e2e/fake-engine` 의 대역이다.
 */
import { fork, spawnSync, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { GraphSnapshot } from '@vibisual/shared';
import type { DiskState, HostReply, HostRequest } from './isolatedServerHost.testHelpers.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..', '..', '..');
export const SANDBOX_GUARD_ENV = 'VIBISUAL_TEST_SANDBOX_GUARD';
/** 서버보다 먼저 실리는 것 — 울타리, 그다음 TypeScript 읽기. */
export const guardedExecArgv = (): string[] => [
  '--require', path.join(HERE, 'sandboxGuard.cjs'),
  '--import', pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href,
];
const FAKE_ENGINE_DIR = path.join(REPO_ROOT, 'packages', 'desktop', 'e2e', 'fake-engine');
const TEMP_PREFIX = 'vib-routes-';
const BOOT_TIMEOUT_MS = 90_000;
const EXIT_TIMEOUT_MS = 15_000;
const CHILD_EXIT_TIMEOUT_MS = 15_000;
const REMOVE_TIMEOUT_MS = 20_000;

/** `sandboxGuard.cjs` 가 읽는 설정. */
export interface SandboxGuardConfig {
  /** 쓰기가 허용되는 유일한 뿌리(실경로). */
  root: string;
  /** 읽어서도 안 되는 실제 사용자 폴더들. */
  privateRoots: string[];
  /** `privateRoots` 안이어도 읽어도 되는 자리(node·git 실행본 폴더). */
  readable: string[];
  /** 한 줄에 하나씩 적는 기록(JSONL). `root` 안이어야 한다. */
  logFile: string;
}

export interface SandboxGuardEntry {
  kind: 'violation' | 'spawn' | 'network';
  what: string;
  detail: string;
  pid?: number;
}

export interface Sandbox {
  root: string;
  home: string;
  /** git 저장소 밖의 빈 프로젝트 폴더. */
  project: string;
  engineState: string;
}

export interface RouteReply<T> { status: number; body: T }

export interface IsolatedServer {
  sandbox: Sandbox;
  request<T = Record<string, unknown>>(method: string, route: string, body?: unknown, headers?: Record<string, string>): Promise<RouteReply<T>>;
  /** 화면이 받는 것과 같은 스냅샷. */
  snapshot(): Promise<GraphSnapshot>;
  /** 미뤄 둔 저장을 지금 디스크에 내리고, 저장이 앱과 같은 길(워커)로 갔는지 돌려준다. */
  flush(): Promise<DiskState>;
  /** 같은 임시 홈으로 껐다 켠다. */
  restart(): Promise<void>;
  /** 가짜 엔진이 불린 기록. */
  engineCalls(engine?: 'claude' | 'codex'): Record<string, unknown>[];
  guardLog(): SandboxGuardEntry[];
  /** 내리고, 남은 프로세스·새어 나간 접근이 없는지 확인하고, 임시 폴더를 지운다. */
  close(): Promise<void>;
}

/** `probe` 가 값을 낼 때까지 기다린다 — 바깥 일(엔진 실행)이 끝나야 바뀌는 상태용. */
export async function waitFor<T>(what: string, probe: () => Promise<T | undefined> | T | undefined, timeoutMs = 20_000): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await probe();
    if (value !== undefined) return value;
    if (Date.now() > deadline) throw new Error(`timed out waiting for ${what}`);
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
}

/** PATH 를 물려주면 진짜 엔진이 딸려 온다 — 서버가 실제로 쓰는 것(node·git·OS 기본 도구)의 폴더만 남긴다. */
export function toolDirs(platform: NodeJS.Platform, env: NodeJS.ProcessEnv, exists: (file: string) => boolean): string[] {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const inherited = (Object.entries(env).find(([k]) => k.toLowerCase() === 'path')?.[1] ?? '').split(p.delimiter).filter(Boolean);
  const git = inherited.find((dir) => exists(p.join(dir, platform === 'win32' ? 'git.exe' : 'git')));
  const systemRoot = env['SystemRoot'] ?? env['SYSTEMROOT'] ?? 'C:\\Windows';
  const system = platform === 'win32'
    ? [p.join(systemRoot, 'System32'), systemRoot, p.join(systemRoot, 'System32', 'Wbem'), p.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0')]
    : ['/usr/bin', '/bin', '/usr/sbin', '/sbin'];
  return [...new Set([...(git ? [git] : []), ...system])];
}

/** 실제 사용자 자료가 사는 폴더들 — 읽기까지 막는다. 임시 폴더의 조상(홈·LOCALAPPDATA 자체)은 넣지 않는다: 위로 훑는 표식 찾기가 정상 동작이다. */
export function privateRootsOf(platform: NodeJS.Platform, home: string, env: NodeJS.ProcessEnv, localAppDataChildren: readonly string[]): string[] {
  const p = platform === 'win32' ? path.win32 : path.posix;
  const roots = ['.claude', '.claude.json', '.vibisual', '.codex', '.agents', '.vscode', '.cursor', '.gitconfig', '.config', '.local'].map((n) => p.join(home, n));
  if (platform === 'darwin') roots.push(p.join(home, 'Library', 'Application Support'), p.join(home, 'Library', 'Preferences'), p.join(home, 'Library', 'Caches'));
  if (platform === 'win32') {
    roots.push(env['APPDATA'] ?? p.join(home, 'AppData', 'Roaming'));
    const local = env['LOCALAPPDATA'] ?? p.join(home, 'AppData', 'Local');
    roots.push(...localAppDataChildren.filter((n) => n.toLowerCase() !== 'temp').map((n) => p.join(local, n)));
  }
  for (const key of ['CLAUDE_CONFIG_DIR', 'CODEX_HOME', 'VIBISUAL_HOME', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME']) {
    const value = env[key]?.trim();
    if (value) roots.push(value);
  }
  return roots;
}

function createSandbox(): Sandbox {
  const root = fs.mkdtempSync(path.join(fs.realpathSync.native(os.tmpdir()), TEMP_PREFIX));
  const s: Sandbox = { root, home: path.join(root, 'home'), project: path.join(root, 'workspace', 'route-project'), engineState: path.join(root, 'engine-state') };
  for (const dir of [s.home, s.project, s.engineState, path.join(root, 'tmp'), path.join(root, 'cwd', 'a', 'b')]) fs.mkdirSync(dir, { recursive: true });
  // 새 사용자의 기본값은 엔진 자동 갱신이 켜져 있다 — 진짜 엔진을 내려받으려 든다.
  fs.mkdirSync(path.join(s.home, '.vibisual'), { recursive: true });
  fs.writeFileSync(path.join(s.home, '.vibisual', 'user-defaults.json'), JSON.stringify({ claudeAutoUpdate: { enabled: false }, codexAutoUpdate: { enabled: false } }));
  return s;
}

function sandboxEnv(s: Sandbox, guard: SandboxGuardConfig, pathDirs: string[], scenarioFile: string): NodeJS.ProcessEnv {
  const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'NUMBER_OF_PROCESSORS',
    'PROCESSOR_ARCHITECTURE', 'OS', 'LANG', 'LC_ALL', 'CI'];
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (v !== undefined && keep.some((name) => name.toLowerCase() === k.toLowerCase())) env[k] = v;
  }
  const tmp = path.join(s.root, 'tmp');
  const { root: drive } = path.parse(s.home);
  return {
    ...env,
    PATH: pathDirs.join(path.delimiter),
    HOME: s.home,
    USERPROFILE: s.home,
    ...(process.platform === 'win32' ? { HOMEDRIVE: drive.replace(/[\\/]+$/, ''), HOMEPATH: s.home.slice(drive.length - 1) } : { SHELL: '/bin/sh' }),
    USER: 'route-test',
    USERNAME: 'route-test',
    APPDATA: path.join(s.home, 'AppData', 'Roaming'),
    LOCALAPPDATA: path.join(s.home, 'AppData', 'Local'),
    XDG_CONFIG_HOME: path.join(s.home, '.config'),
    XDG_DATA_HOME: path.join(s.home, '.local', 'share'),
    XDG_CACHE_HOME: path.join(s.home, '.cache'),
    TMPDIR: tmp,
    TEMP: tmp,
    TMP: tmp,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CEILING_DIRECTORIES: s.root,
    VIBISUAL_HOME: s.home,
    VIBISUAL_SKIP_HOOK_INSTALL: '1',
    // Windows 에서는 서버가 `.cmd` 를 벗겨 node 를 바로 띄우므로 실행기 안의 `set` 줄이 돌지 않는다 — 여기서도 준다.
    VIBISUAL_FAKE_ENGINE_STATE: s.engineState,
    VIBISUAL_FAKE_ENGINE_SCENARIO: scenarioFile,
    [SANDBOX_GUARD_ENV]: JSON.stringify(guard),
  };
}

function readJsonLines<T>(file: string): T[] {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((line) => JSON.parse(line) as T);
}

function isAlive(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/** 이 시험이 띄운 것만 받는다(번호는 우리 기록에서 온다). */
function killTreeSync(pid: number): void {
  if (process.platform === 'win32') spawnSync('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true });
  else try { process.kill(pid, 'SIGKILL'); } catch { /* 이미 끝났다 */ }
}

/**
 * 임시 폴더를 지운다. 못 지우면 던지지 않고 이유를 돌려준다 — 여기서 던지면 그 앞에서 찾은 진짜 이유(울타리 이탈)를 덮는다.
 * Windows 는 그 폴더를 작업 폴더로 쓰던 프로세스가 완전히 사라질 때까지 EBUSY 를 주고, 바쁜 PC 에서는 그 사이가 몇 초로 늘어난다.
 */
export async function removeTempDir(
  dir: string,
  { timeoutMs = REMOVE_TIMEOUT_MS, rm = (target: string) => fs.promises.rm(target, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 }) }:
  { timeoutMs?: number; rm?: (dir: string) => Promise<void> } = {},
): Promise<string | null> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await rm(dir);
      return null;
    } catch (err) {
      if (Date.now() >= deadline) return `temp folder could not be removed: ${err instanceof Error ? err.message : String(err)}`;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
}

export async function startIsolatedServer(options: { scenario?: unknown } = {}): Promise<IsolatedServer> {
  const sandbox = createSandbox();
  const binDir = path.join(sandbox.root, 'bin');
  const scenarioFile = path.join(sandbox.root, 'scenario.json');
  fs.writeFileSync(scenarioFile, JSON.stringify({ stepDelayMs: 10, ...(options.scenario as object | undefined) }));
  const { installFakeEngines } = await import(pathToFileURL(path.join(FAKE_ENGINE_DIR, 'install.mjs')).href) as {
    installFakeEngines(o: { home: string; binDir: string; stateDir: string; scenarioFile: string }): void;
  };
  installFakeEngines({ home: sandbox.home, binDir, stateDir: sandbox.engineState, scenarioFile });

  const tools = toolDirs(process.platform, process.env, (file) => fs.existsSync(file));
  const localAppData = process.env['LOCALAPPDATA'];
  const guard: SandboxGuardConfig = {
    root: sandbox.root,
    privateRoots: privateRootsOf(process.platform, os.homedir(), process.env, localAppData && fs.existsSync(localAppData) ? fs.readdirSync(localAppData) : []),
    readable: [REPO_ROOT, path.dirname(process.execPath), ...tools],
    logFile: path.join(sandbox.root, 'guard.jsonl'),
  };
  const env = sandboxEnv(sandbox, guard, [binDir, ...tools], scenarioFile);
  const guardLog = (): SandboxGuardEntry[] => readJsonLines<SandboxGuardEntry>(guard.logFile);

  let child: ChildProcess | undefined;
  let base = '';
  let output = '';
  let nextId = 1;
  const waiting = new Map<number, { resolve: (reply: Extract<HostReply, { type: 'reply' }>) => void; reject: (err: Error) => void }>();

  const boot = async (): Promise<void> => {
    const spawned = fork(path.join(HERE, 'isolatedServerHost.testHelpers.ts'), [], {
      // 저장소를 작업 폴더로 주면 서버가 옛 저장 위치(`cwd/../../save`)를 저장소 안에서 찾는다.
      cwd: path.join(sandbox.root, 'cwd', 'a', 'b'),
      env,
      execArgv: guardedExecArgv(),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    });
    child = spawned;
    const keep = (chunk: Buffer): void => { output = (output + chunk.toString('utf8')).slice(-20_000); };
    spawned.stdout?.on('data', keep);
    spawned.stderr?.on('data', keep);
    const port = await new Promise<number>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error(`server did not start in ${BOOT_TIMEOUT_MS}ms\n${output}`)), BOOT_TIMEOUT_MS);
      spawned.once('exit', (code, signal) => {
        clearTimeout(timer);
        const err = new Error(`server exited (code=${code} signal=${signal})\n${output}`);
        reject(err);
        for (const w of waiting.values()) w.reject(err);
        waiting.clear();
      });
      spawned.on('message', (reply: HostReply) => {
        if (reply.type === 'ready') {
          clearTimeout(timer);
          resolve(reply.port);
        } else if (reply.type === 'boot-failed') {
          clearTimeout(timer);
          reject(new Error(`server failed to start: ${reply.error}\n${output}`));
        } else {
          const w = waiting.get(reply.id);
          waiting.delete(reply.id);
          if (reply.error) w?.reject(new Error(reply.error));
          else w?.resolve(reply);
        }
      });
    });
    base = `http://127.0.0.1:${port}`;
  };

  const ask = (op: HostRequest['op']): Promise<Extract<HostReply, { type: 'reply' }>> => new Promise((resolve, reject) => {
    const id = nextId++;
    waiting.set(id, { resolve, reject });
    child?.send({ id, op } satisfies HostRequest, (err) => {
      if (!err) return;
      waiting.delete(id);
      reject(err);
    });
  });

  const stop = async (): Promise<string[]> => {
    const problems: string[] = [];
    const running = child;
    if (running && running.exitCode === null && running.signalCode === null) {
      const exited = new Promise<void>((resolve) => running.once('exit', () => resolve()));
      const timeout = new Promise<'timeout'>((resolve) => setTimeout(() => resolve('timeout'), EXIT_TIMEOUT_MS).unref());
      const asked = ask('shutdown').catch((err: unknown) => { problems.push(`shutdown failed: ${String(err)}`); });
      if (await Promise.race([Promise.all([asked, exited]), timeout]) === 'timeout') {
        problems.push(`server did not exit in ${EXIT_TIMEOUT_MS}ms`);
        if (running.pid) killTreeSync(running.pid);
      }
    } else {
      problems.push(`server was already gone (code=${running?.exitCode} signal=${running?.signalCode})`);
    }
    // 서버가 띄운 것(가짜 엔진·OS 조회 명령)이 주인보다 오래 살면 다음 시험·다음 작업의 짐이 된다.
    const pids = guardLog().filter((e) => e.kind === 'spawn' && e.pid !== undefined).map((e) => e.pid as number);
    const deadline = Date.now() + CHILD_EXIT_TIMEOUT_MS;
    let left = pids.filter(isAlive);
    while (left.length > 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 100));
      left = left.filter(isAlive);
    }
    for (const pid of left) killTreeSync(pid);
    if (left.length > 0) problems.push(`child process(es) outlived the server: ${left.join(', ')}`);
    return problems;
  };

  const removeSandbox = async (): Promise<string | null> => {
    if (!path.basename(sandbox.root).startsWith(TEMP_PREFIX)) return `refusing to remove ${sandbox.root}`;
    return removeTempDir(sandbox.root);
  };

  try {
    await boot();
  } catch (err) {
    if (child?.pid) killTreeSync(child.pid);
    const kept = await removeSandbox();
    if (kept) throw new Error(`${err instanceof Error ? err.message : String(err)}\n${kept}`, { cause: err });
    throw err;
  }

  return {
    sandbox,
    async request<T>(method: string, route: string, body?: unknown, headers: Record<string, string> = {}): Promise<RouteReply<T>> {
      const res = await fetch(`${base}${route}`, {
        method,
        headers: { ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
        ...(body === undefined ? {} : { body: typeof body === 'string' ? body : JSON.stringify(body) }),
      });
      const text = await res.text();
      let parsed: unknown = text;
      try { parsed = JSON.parse(text); } catch { /* 오류 화면(HTML)은 글 그대로 */ }
      return { status: res.status, body: parsed as T };
    },
    async snapshot() {
      const { snapshot } = await ask('snapshot');
      if (!snapshot) throw new Error('host returned no snapshot');
      return snapshot;
    },
    async flush() {
      const { disk } = await ask('flush');
      if (!disk) throw new Error('host returned no disk state');
      return disk;
    },
    async restart() {
      const problems = await stop();
      if (problems.length > 0) throw new Error(problems.join('\n'));
      await boot();
    },
    engineCalls: (engine = 'claude') => readJsonLines(path.join(sandbox.engineState, `${engine}-calls.jsonl`)),
    guardLog,
    async close() {
      const stopping = await stop();
      const leaks = guardLog().filter((e) => e.kind === 'violation');
      const kept = await removeSandbox();
      const problems = [
        ...(leaks.length > 0 ? [`the server reached outside its sandbox:\n${leaks.map((l) => `  ${l.what}: ${l.detail}`).join('\n')}`] : []),
        ...stopping,
        ...(kept ? [kept] : []),
      ];
      if (problems.length > 0) throw new Error(`${problems.join('\n')}\n--- server output ---\n${output}`);
    },
  };
}
