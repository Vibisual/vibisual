import fs from 'node:fs';
import { createRequire } from 'node:module';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  PLAY_PREVIEW_DEFAULT_HEIGHT, PLAY_PREVIEW_DEFAULT_WIDTH, PLAY_PREVIEW_GAP, type PlayBubble,
} from '@vibisual/shared';

import type { PlayLaunch } from './playProcess.js';
import { createPlayRunner, type PlayRunner } from './playRunner.js';
import { ProjectGraph } from './projectGraph.js';

/**
 * §5.14 — 끄기·삭제·스윕 라우트가 실행기와 맞물려 남의 서버를 살리는가. `index.ts` 의 콜백 원문을 꺼내
 * 진짜 `ProjectGraph` 와 가짜 포트 위에서 돌린다(HTTP 서버·프로세스는 띄우지 않는다).
 */
const ts = createRequire(import.meta.url)('typescript') as typeof import('typescript');
const source = fs.readFileSync(new URL('../index.ts', import.meta.url), 'utf8');
const tree = ts.createSourceFile('index.ts', source, ts.ScriptTarget.ES2022, true);

/** `<callee>('<첫 인자>', 콜백)` 의 콜백 원문. */
function callback(callee: string, first: string): string {
  let found: string | undefined;
  const visit = (node: import('typescript').Node): void => {
    if (ts.isCallExpression(node) && node.expression.getText(tree) === callee
      && node.arguments[0] && ts.isStringLiteral(node.arguments[0]) && node.arguments[0].text === first) {
      found = node.arguments[1]?.getText(tree);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  if (!found) throw new Error(`missing ${callee}('${first}')`);
  return found;
}

const compiled = ts.transpileModule(`return {
  start: ${callback('app.post', '/api/play-bubbles/:id/start')},
  stop: ${callback('app.post', '/api/play-bubbles/:id/stop')},
  remove: ${callback('app.delete', '/api/play-bubbles/:id')},
  sweep: ${callback('timedMainTask', 'sweep:play-ping')},
};`, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText;

type Handler = (req: { params: { id: string } }, res: unknown) => void;
interface Routes { start: Handler; stop: Handler; remove: Handler; sweep: () => void }

/** 포트 → 주인들. */
let ports: Map<number, Set<string>>;
let killed: string[];
/** 우리가 끄지 않았는데 스스로 죽은 프로세스. */
let crashed: string[];
/** 명령을 띄우면 이 시간 뒤 포트를 연다. null 이면 안 연다. */
let opensAfter: number | null;
let waiting: (() => void)[];
let clock: number;
let graph: ProjectGraph;
let runner: PlayRunner;
let routes: Routes;
let id: string;

const PORT = 5173;
const owners = (): string[] => [...(ports.get(PORT) ?? [])];
const listen = (owner: string): void => { ports.set(PORT, new Set([...owners(), owner])); };

async function flush(): Promise<void> {
  for (let i = 0; i < 40; i += 1) await Promise.resolve();
}

/** 잠든 쪽을 한 번씩 깨운다 — 시간은 이 함수로만 흐른다. */
async function tick(times = 1): Promise<void> {
  for (let i = 0; i < times; i += 1) {
    clock += 500;
    for (const wake of waiting.splice(0)) wake();
    await flush();
  }
}

function call(handler: Handler): number {
  let status = 200;
  const res = { status(code: number) { status = code; return res; }, json() { /* 본문은 보지 않는다 */ } };
  handler({ params: { id } }, res);
  return status;
}

const now = (): PlayBubble | undefined => graph.getPlayBubble(id);

beforeEach(async () => {
  ports = new Map();
  killed = [];
  crashed = [];
  opensAfter = 0;
  waiting = [];
  clock = 0;
  let count = 0;
  runner = createPlayRunner({
    now: () => clock,
    sleep: () => new Promise<void>((resolve) => { waiting.push(resolve); }),
    isPortAlive: async (port) => (ports.get(port)?.size ?? 0) > 0,
    isUrlServing: async () => true,
    resolveServingUrl: async (url) => url,
    launch: (): PlayLaunch => {
      const name = `ours#${count}`;
      count += 1;
      if (opensAfter === 0) listen(name);
      return {
        alive: async () => !killed.includes(name) && !crashed.includes(name),
        kill: async () => { killed.push(name); ports.get(PORT)?.delete(name); },
      };
    },
  });
  graph = new ProjectGraph();
  id = graph.createPlayBubble({
    projectName: 'app', x: 0, y: 0, width: 156, height: 100,
    recipe: { kind: 'command', command: 'pnpm dev', port: PORT, source: 'user' },
  }).id;
  const graphManager = {
    getPlayBubble: (key: string) => graph.getPlayBubble(key),
    getAllPlayBubbles: () => graph.getPlayBubbles(),
    updatePlayBubble: (key: string, updates: Partial<PlayBubble>) => graph.updatePlayBubble(key, updates),
    deletePlayBubble: (key: string) => graph.deletePlayBubble(key),
  };
  const scope: Record<string, unknown> = {
    graphManager,
    playProjectPath: () => '/project',
    playRecipeWithinProject: () => true,
    startPlay: runner.startPlay,
    stopPlay: runner.stopPlay,
    checkPlay: runner.checkPlay,
    broadcastSnapshot: () => undefined,
    saveCheckpoint: () => undefined,
    PLAY_PREVIEW_GAP, PLAY_PREVIEW_DEFAULT_WIDTH, PLAY_PREVIEW_DEFAULT_HEIGHT,
  };
  routes = new Function(...Object.keys(scope), compiled)(...Object.values(scope)) as Routes;
});

describe('이미 떠 있는 서버에 연결한 버블', () => {
  beforeEach(async () => {
    listen('user');
    call(routes.start);
    await tick(2);
  });

  it('연결만 한 것으로 표시하고 프리뷰를 연다', () => {
    expect(now()).toMatchObject({ status: 'running', attached: true, port: PORT, previewOpen: true });
  });

  it('끄면 프리뷰만 닫히고 서버는 남는다', async () => {
    call(routes.stop);
    await tick(2);
    expect(now()).toMatchObject({ status: 'idle', previewOpen: false });
    expect(now()?.attached).toBeUndefined();
    expect(owners()).toEqual(['user']);
  });

  it('지워도 서버는 남는다', async () => {
    call(routes.remove);
    await tick(2);
    expect(now()).toBeUndefined();
    expect(owners()).toEqual(['user']);
  });
});

describe('기동을 기다리는 중', () => {
  beforeEach(async () => {
    opensAfter = null;
    call(routes.start);
    await tick(1);
    expect(now()?.status).toBe('starting');
  });

  it('끄면 띄운 것을 끝내고, 늦은 결과가 버블을 다시 켜지 않는다', async () => {
    call(routes.stop);
    listen('user');
    await tick(4);
    expect(killed).toEqual(['ours#0']);
    expect(now()?.status).toBe('idle');
    expect(owners()).toEqual(['user']);
  });

  it('지우면 띄운 것도 끝낸다', async () => {
    call(routes.remove);
    await tick(2);
    expect(killed).toEqual(['ours#0']);
  });

  it('끄고 바로 다시 누르면 새 기동만 상태를 정한다', async () => {
    call(routes.stop);
    opensAfter = 0;
    call(routes.start);
    expect(now()?.status).toBe('starting');
    await tick(6);
    expect(killed).toEqual(['ours#0']);
    expect(now()).toMatchObject({ status: 'running', port: PORT });
    expect(now()?.attached).toBeUndefined();
    expect(owners()).toEqual(['ours#1']);
  });
});

describe('5초 스윕', () => {
  beforeEach(async () => {
    call(routes.start);
    await tick(2);
    expect(now()).toMatchObject({ status: 'running' });
    expect(now()?.attached).toBeUndefined();
  });

  it('우리 서버가 떠 있으면 그대로 둔다', async () => {
    const before = { ...now()! };
    routes.sweep();
    await flush();
    expect(now()).toEqual(before);
  });

  it('포트가 죽었으면 꺼진 것으로 돌린다', async () => {
    ports.clear();
    routes.sweep();
    await flush();
    expect(now()).toMatchObject({ status: 'idle', previewOpen: false });
    expect(now()?.port).toBeUndefined();
  });

  it('우리 서버가 죽은 자리에 남이 떴으면 연결만 한 것으로 바꾸고, 꺼도 그 서버는 남는다', async () => {
    crashed.push('ours#0');
    ports.clear();
    listen('user');
    routes.sweep();
    await flush();
    expect(now()).toMatchObject({ status: 'running', attached: true, port: PORT });

    call(routes.stop);
    await runner.stopAllPlays();
    expect(now()?.status).toBe('idle');
    expect(killed).toEqual([]);
    expect(owners()).toEqual(['user']);
  });

  it('확인하는 사이 끄면 그 상태를 덮지 않는다', async () => {
    routes.sweep();
    call(routes.stop);
    listen('user');
    await tick(2);
    expect(now()?.status).toBe('idle');
    expect(now()?.attached).toBeUndefined();
    expect(owners()).toEqual(['user']);
  });
});
