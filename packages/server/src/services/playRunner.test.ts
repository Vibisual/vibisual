import { beforeEach, describe, expect, it } from 'vitest';
import { PLAY_START_TIMEOUT_MS, type PlayBubble, type PlayRecipe } from '@vibisual/shared';

import type { PlayLaunch } from './playProcess.js';
import { createPlayRunner, type PlayRunner } from './playRunner.js';

/**
 * §5.14 — 끄기·삭제·앱 종료가 우리가 띄운 것만 끝내는가. 포트와 프로세스를 흉내 낸 작은 세계에서 본다:
 * 포트마다 주인 이름이 여럿 있을 수 있고(같은 포트의 다른 주소), 명령은 정해진 시간 뒤 포트를 연다.
 */
interface FakeProcess {
  command: string;
  alive: boolean;
  killed: boolean;
}

let clock: number;
/** 포트 → 그 포트에서 듣는 주인들. */
let ports: Map<number, Set<string>>;
let launched: FakeProcess[];
let scheduled: { at: number; run: () => void }[];
/** 명령 → 띄웠을 때 벌어지는 일. */
let behavior: (proc: FakeProcess, name: string) => void;
let runner: PlayRunner;

function listen(port: number, owner: string): void {
  const owners = ports.get(port) ?? new Set<string>();
  owners.add(owner);
  ports.set(port, owners);
}

function close(port: number, owner: string): void {
  ports.get(port)?.delete(owner);
}

function owners(port: number): string[] {
  return [...(ports.get(port) ?? [])];
}

function after(ms: number, run: () => void): void {
  scheduled.push({ at: clock + ms, run });
}

/** 그 프로세스가 듣던 포트를 모두 닫고 끝낸다. */
function end(proc: FakeProcess, name: string): void {
  proc.alive = false;
  for (const set of ports.values()) set.delete(name);
}

/** 진행 중인 약속을 모두 흘려보낸다. */
async function flush(): Promise<void> {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
}

beforeEach(() => {
  clock = 0;
  ports = new Map();
  launched = [];
  scheduled = [];
  behavior = () => undefined;
  runner = createPlayRunner({
    now: () => clock,
    sleep: async (ms) => {
      clock += ms;
      const due = scheduled.filter((s) => s.at <= clock);
      scheduled = scheduled.filter((s) => s.at > clock);
      for (const s of due) s.run();
      await flush();
    },
    isPortAlive: async (port) => owners(port).length > 0,
    isUrlServing: async () => true,
    resolveServingUrl: async (url) => url,
    findFreePort: async () => 40_001,
    launch: (command): PlayLaunch => {
      const proc: FakeProcess = { command, alive: true, killed: false };
      const name = `ours#${launched.length}`;
      launched.push(proc);
      behavior(proc, name);
      return {
        alive: async () => proc.alive,
        kill: async () => {
          proc.killed = true;
          end(proc, name);
        },
      };
    },
  });
});

function bubble(recipe: Partial<PlayRecipe> = {}, over: Partial<PlayBubble> = {}): PlayBubble {
  return {
    id: 'play-1',
    projectName: 'app',
    x: 0, y: 0, width: 156, height: 100,
    status: 'idle',
    createdAt: 0,
    updatedAt: 0,
    recipe: { kind: 'command', command: 'pnpm dev', port: 5173, source: 'user', ...recipe },
    ...over,
  };
}

/** 1초 뒤 그 포트를 여는 보통 dev 서버. */
function serveOn(port: number): void {
  behavior = (_proc, name) => after(1_000, () => listen(port, name));
}

describe('이미 떠 있는 서버', () => {
  it('명령을 실행하지 않고 그 주소로 연결만 한다', async () => {
    listen(5173, 'user');
    const outcome = await runner.startPlay(bubble());
    expect(outcome).toEqual({ ok: true, url: 'http://127.0.0.1:5173/', port: 5173, attached: true });
    expect(launched).toHaveLength(0);
  });

  it('실제로 응답하는 루프백 주소를 돌려준다', async () => {
    listen(5173, 'user');
    const r = createPlayRunner({
      isPortAlive: async () => true,
      resolveServingUrl: async () => 'http://[::1]:5173/app',
      launch: () => { throw new Error('must not launch'); },
    });
    expect((await r.startPlay(bubble({ openPath: '/app' }))).url).toBe('http://[::1]:5173/app');
  });

  it('끄기·삭제·앱 종료 어느 것으로도 죽지 않는다', async () => {
    listen(5173, 'user');
    const b = bubble();
    await runner.startPlay(b);
    Object.assign(b, { status: 'running', port: 5173, url: 'http://127.0.0.1:5173/', attached: true });

    await runner.stopPlay(b);
    expect(owners(5173)).toEqual(['user']);

    await runner.startPlay(b);
    await runner.stopAllPlays();
    expect(owners(5173)).toEqual(['user']);
    expect(await runner.checkPlay(b)).toBe('attached');
  });

  it('다른 버블이 띄운 서버에 연결한 버블을 꺼도 그 서버는 남는다', async () => {
    serveOn(5173);
    const first = bubble();
    await runner.startPlay(first);
    const second = bubble({}, { id: 'play-2' });
    expect((await runner.startPlay(second)).attached).toBe(true);

    await runner.stopPlay(second);
    expect(owners(5173)).toEqual(['ours#0']);
    await runner.stopPlay(first);
    expect(owners(5173)).toEqual([]);
  });
});

describe('우리가 띄운 서버', () => {
  it('끄면 끝나고 포트가 빈다', async () => {
    serveOn(5173);
    const b = bubble();
    const outcome = await runner.startPlay(b);
    expect(outcome).toEqual({ ok: true, url: 'http://127.0.0.1:5173/', port: 5173 });
    Object.assign(b, { status: 'running', port: 5173 });
    expect(await runner.checkPlay(b)).toBe('owned');

    await runner.stopPlay(b);
    expect(launched[0]?.killed).toBe(true);
    expect(owners(5173)).toEqual([]);
  });

  it('앱 종료가 끝낸다 — 같은 포트를 다른 주소로 잡은 남의 서버는 남는다', async () => {
    serveOn(5173);
    await runner.startPlay(bubble());
    listen(5173, 'user');

    await runner.stopAllPlays();
    expect(launched[0]?.killed).toBe(true);
    expect(owners(5173)).toEqual(['user']);
  });

  it('끈 직후 다시 눌러도 죽어 가는 우리 서버에 연결하지 않는다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    const stopping = runner.stopPlay(b);
    const again = await runner.startPlay(b);
    await stopping;
    expect(again.attached).toBeUndefined();
    expect(launched).toHaveLength(2);
    expect(owners(5173)).toEqual(['ours#1']);
  });

  it('`{port}` 실행법은 빈 포트를 받아 묻지 않고 띄운다', async () => {
    listen(5173, 'user');
    behavior = (_proc, name) => after(1_000, () => listen(40_001, name));
    const { port: _fixed, ...recipe } = bubble().recipe!;
    const b = bubble({}, { recipe: { ...recipe, command: 'serve --port {port}' } });
    expect(await runner.startPlay(b)).toEqual({ ok: true, url: 'http://127.0.0.1:40001/', port: 40_001 });
    expect(launched[0]?.command).toBe('serve --port 40001');
  });

  it('실행법이 바뀐 채 다시 누르면 앞서 띄운 것을 끝내고 새로 띄운다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    b.recipe = { ...b.recipe!, command: 'npm start' };
    const outcome = await runner.startPlay(b);
    expect(outcome.attached).toBeUndefined();
    expect(launched.map((p) => [p.command, p.killed])).toEqual([['pnpm dev', true], ['npm start', false]]);
  });
});

describe('우리 서버가 스스로 죽었다', () => {
  it('포트가 비면 gone 이고, 뒤에 사용자가 같은 포트로 띄운 서버는 앱 종료가 건드리지 않는다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    Object.assign(b, { status: 'running', port: 5173 });
    end(launched[0]!, 'ours#0');
    expect(await runner.checkPlay(b)).toBe('gone');

    listen(5173, 'user');
    await runner.stopAllPlays();
    expect(launched[0]?.killed).toBe(false);
    expect(owners(5173)).toEqual(['user']);
  });

  it('스윕이 보기 전에 사용자가 같은 포트로 띄웠으면 연결만 한 것이 되고, 꺼도 남는다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    Object.assign(b, { status: 'running', port: 5173 });
    end(launched[0]!, 'ours#0');
    listen(5173, 'user');

    expect(await runner.checkPlay(b)).toBe('attached');
    await runner.stopPlay(b);
    expect(owners(5173)).toEqual(['user']);
  });

  it('스윕이 한 번도 돌지 않았어도 끄기는 새 주인을 건드리지 않는다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    Object.assign(b, { status: 'running', port: 5173 });
    end(launched[0]!, 'ours#0');
    listen(5173, 'user');
    await runner.stopPlay(b);
    expect(owners(5173)).toEqual(['user']);
  });

  it('포트만 닫히고 본체가 살아 있으면(재기동 도구) 앱 종료가 본체를 정리한다', async () => {
    serveOn(5173);
    const b = bubble();
    await runner.startPlay(b);
    Object.assign(b, { status: 'running', port: 5173 });
    close(5173, 'ours#0');
    expect(await runner.checkPlay(b)).toBe('gone');
    await runner.stopAllPlays();
    expect(launched[0]?.killed).toBe(true);
  });
});

describe('기동을 기다리는 중', () => {
  it('끄면 띄운 것을 끝내고 늦은 결과를 취소로 돌려준다', async () => {
    behavior = (_proc, name) => after(10_000, () => listen(5173, name));
    const b = bubble();
    const starting = runner.startPlay(b);
    await flush();
    expect(launched).toHaveLength(1);
    await runner.stopPlay(b);
    expect(await starting).toEqual({ ok: false, cancelled: true });
    expect(launched[0]?.killed).toBe(true);
    expect(owners(5173)).toEqual([]);
  });

  it('명령을 띄우기 전에 끄면 아예 띄우지 않는다', async () => {
    const b = bubble();
    const starting = runner.startPlay(b);
    const stopping = runner.stopPlay(b);
    expect(await starting).toEqual({ ok: false, cancelled: true });
    await stopping;
    expect(launched).toHaveLength(0);
  });

  it('기다리는 중에 앱을 끄면 띄운 것도 함께 끝난다', async () => {
    const starting = runner.startPlay(bubble());
    await flush();
    await runner.stopAllPlays();
    expect(launched[0]?.killed).toBe(true);
    expect((await starting).cancelled).toBe(true);
  });

  it('그 사이 남이 포트를 잡고 우리 명령은 끝났으면 연결만 한 것이다', async () => {
    behavior = (proc, name) => {
      after(500, () => listen(5173, 'user'));
      after(500, () => end(proc, name));
    };
    const b = bubble();
    expect((await runner.startPlay(b)).attached).toBe(true);
    await runner.stopPlay(b);
    await runner.stopAllPlays();
    expect(owners(5173)).toEqual(['user']);
  });

  it('시간 안에 못 뜬 것도 장부에 남아, 늦게 뜨면 이어 받고 앱 종료가 정리한다', async () => {
    behavior = (_proc, name) => after(PLAY_START_TIMEOUT_MS + 5_000, () => listen(5173, name));
    const b = bubble();
    const failed = await runner.startPlay(b);
    expect(failed.ok).toBe(false);
    expect(failed.error).toContain('no response on port 5173');

    listen(5173, 'ours#0');
    expect(await runner.startPlay(b)).toEqual({ ok: true, url: 'http://127.0.0.1:5173/', port: 5173 });
    expect(launched).toHaveLength(1);
    await runner.stopAllPlays();
    expect(launched[0]?.killed).toBe(true);
  });
});

describe('앱을 다시 켠 뒤', () => {
  it('장부가 비어 있으면 버블에 남은 running·포트로 아무것도 죽이지 않는다', async () => {
    listen(5173, 'user');
    const stale = bubble({}, { status: 'running', port: 5173, url: 'http://127.0.0.1:5173/' });
    expect(await runner.checkPlay(stale)).toBe('attached');
    await runner.stopPlay(stale);
    await runner.stopAllPlays();
    expect(owners(5173)).toEqual(['user']);
  });
});
