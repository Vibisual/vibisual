/**
 * §9 「체크포인트 지문은 워커에서」 — 진짜 워커로 확인한다.
 *  1. 워커가 센 지문은 메인 계산과 한 글자도 다르지 않다(다르면 안 바뀐 저장을 매번 다시 쓴다).
 *  2. 쓸지 말지는 답을 받은 메인이 종전 규칙 그대로 정한다 — 불변이면 쓰지 않고, 바뀌면 쓰고, 밀려난 판본은 판정하지 않는다.
 *  3. 답을 기다리는 저장은 읽기 전·종료 flush·같은 프로젝트의 직접 저장이 메인에서 먼저 마무리한다.
 */
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { ProjectCheckpoint, ProjectInfo } from '@vibisual/shared';
import {
  computeCheckpointFingerprints,
  fingerprintSource,
  requestCheckpointFingerprints,
  stopCheckpointFingerprintWorker,
  type CheckpointFingerprints,
} from './checkpointFingerprintWorker.js';
import {
  SaveScheduler,
  discoverProjectMetas,
  hasPendingCheckpointFingerprints,
  loadCheckpointByMeta,
  writeCheckpoint,
} from './statePersistence.js';
import {
  enableAsyncDiskWrites,
  flushPendingDiskWritesSync,
  getDiskWriteQueueStats,
  shutdownDiskWriteQueue,
} from './diskWriteQueue.js';

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-fpworker-')));
});

afterEach(() => {
  shutdownDiskWriteQueue();
  try { fs.rmSync(tmpRoot, { recursive: true, force: true }); } catch { /* best effort */ }
});

afterAll(() => {
  stopCheckpointFingerprintWorker();
});

function makeProject(name: string): ProjectInfo {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return { name, path: dir.replace(/\\/g, '/') };
}

function cpPathOf(project: ProjectInfo): string {
  return path.join(project.path, '.vibisual', 'save', 'checkpoint.json');
}

/** 노드는 늘 하나 이상 둔다 — 통째-0 가드가 저장을 거부하면 관찰 대상이 사라진다. */
function makeCheckpoint(project: ProjectInfo, savedAt: number, nodeKeys: string[] = ['file-a']): ProjectCheckpoint {
  const bubble = (key: string) => ({
    id: `file-${key}`,
    label: `${key} · 한글 라벨`,
    bubbleType: 'file',
    path: key,
    status: 'idle',
    activity: 0,
    lastActivity: 1_700_000_000_000,
    childCount: 0,
  });
  return {
    version: 1,
    seq: 1,
    savedAt,
    project,
    graph: {
      agentCounter: 0,
      agents: {},
      nodes: Object.fromEntries(nodeKeys.map((k) => [k, bubble(k)])),
      refs: {},
    },
    activity: { bashHistory: {}, runningServers: {}, fileEdits: {} },
  } as unknown as ProjectCheckpoint;
}

function nodesOnDisk(project: ProjectInfo): string[] {
  const saved = JSON.parse(fs.readFileSync(cpPathOf(project), 'utf8')) as ProjectCheckpoint;
  return Object.keys(saved.graph.nodes);
}

function askWorker(coreJson: string, activityJson: string): Promise<CheckpointFingerprints | null> {
  return new Promise((resolve, reject) => {
    if (!requestCheckpointFingerprints(coreJson, activityJson, resolve)) reject(new Error('fingerprint worker unavailable'));
  });
}

async function waitForVerdicts(): Promise<void> {
  await vi.waitFor(() => { expect(hasPendingCheckpointFingerprints()).toBe(false); }, { timeout: 10_000, interval: 10 });
}

const queued = (): number => getDiskWriteQueueStats().queued;

describe('지문 워커 — 메인 계산과 같은 지문', () => {
  const nestedCore = JSON.stringify({
    version: 1,
    savedAt: 1_700_000_123_456,
    graph: { nodes: { a: { label: '한글 라벨 · Ünïcödé · 𠀀', savedAt: 123 } } },
    identity: { savedAt: 1_699_999_999_999, list: [{ savedAt: 1 }, { savedAt: 22 }] },
    note: 'a string mentioning "savedAt":5 is not a stamp',
  });
  const activity = JSON.stringify({
    version: 1,
    projectName: '프로젝트',
    activity: { bashHistory: { s1: [{ command: 'echo 안녕 𠀀', savedAt: 9 }] } },
  });

  it('중첩된 savedAt · 비ASCII · 서로게이트 쌍이 섞여도 워커와 메인의 지문이 같다', async () => {
    const cases: Array<[string, string]> = [
      [nestedCore, activity],
      ['', ''],
      ['{"savedAt":42}', '{"savedAt":42}'],
      ['\uD800 lone surrogate', 'tail \uDC00'],
    ];
    for (const [core, act] of cases) {
      expect(await askWorker(core, act)).toEqual(computeCheckpointFingerprints(core, act));
    }
  });

  it('지문은 "savedAt 고정 사본의 길이:SHA-1" 이고, 문자열 안의 이스케이프된 savedAt 은 고정하지 않는다', async () => {
    const source = fingerprintSource(nestedCore);
    expect(source.match(/"savedAt":\d+/g)).toEqual(Array(5).fill('"savedAt":0'));
    expect(source).toContain('\\"savedAt\\":5');
    const sha1 = crypto.createHash('sha1').update(source).digest('hex');
    expect((await askWorker(nestedCore, activity))?.coreFp).toBe(`${source.length}:${sha1}`);
  });

  it('core 는 저장 시각만 다르면 같은 지문이고, activity 는 고정하지 않는다', async () => {
    const coreA = JSON.stringify({ savedAt: 10, identity: { savedAt: 11 }, graph: { nodes: { x: 1 } } });
    const coreB = JSON.stringify({ savedAt: 20, identity: { savedAt: 21 }, graph: { nodes: { x: 1 } } });
    const a = await askWorker(coreA, '{"savedAt":1}');
    const b = await askWorker(coreB, '{"savedAt":2}');
    expect(a?.coreFp).toBe(b?.coreFp);
    expect(a?.activityFp).not.toBe(b?.activityFp);
  });
});

describe('SaveScheduler — 디스크 워커가 돌면 지문은 워커가, 판정은 메인이', () => {
  it('디스크 워커를 켜지 않으면 판정은 그 자리에서 끝난다(종전 동기 경로)', () => {
    const project = makeProject('sync-mode');
    const scheduler = new SaveScheduler();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000));
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    expect(nodesOnDisk(project)).toEqual(['file-a']);
  });

  it('내용이 그대로면 답을 받은 뒤에도 디스크를 건드리지 않는다', async () => {
    const project = makeProject('async-unchanged');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000));
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    expect(fs.existsSync(cpPathOf(project))).toBe(true);

    // 파일을 치운다 — 다시 생기면 "생략이 안 됐다"는 뜻이다.
    fs.rmSync(cpPathOf(project));
    const before = queued();
    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000));
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    expect(fs.existsSync(cpPathOf(project))).toBe(false);
    expect(queued()).toBe(before);
  });

  it('내용이 바뀌면 답을 받은 뒤 쓴다', async () => {
    const project = makeProject('async-changed');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000));
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    fs.rmSync(cpPathOf(project));

    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000, ['file-a', 'file-b']));
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['file-a', 'file-b']);
  });

  it('답을 기다리는 동안 새 판본이 오면 옛 판본은 판정하지 않고 새 판본만 앉는다', async () => {
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    // 기준: 새 프로젝트를 한 번 저장할 때 큐에 들어가는 쓰기 수.
    const baseline = makeProject('baseline');
    let before = queued();
    scheduler.forceCheckpoint(makeCheckpoint(baseline, 1_000, ['x', 'y']));
    await waitForVerdicts();
    const perSave = queued() - before;
    expect(perSave).toBeGreaterThan(0);

    const project = makeProject('superseded');
    before = queued();
    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['old']));
    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000, ['new-a', 'new-b']));
    await waitForVerdicts();
    expect(queued() - before).toBe(perSave);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['new-a', 'new-b']);
  });

  it('flush 는 답을 기다리지 않고 판정부터 마무리한 뒤 쓴다 — 늦게 온 답은 다시 쓰지 않는다', async () => {
    const project = makeProject('flush-settles');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000));
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    flushPendingDiskWritesSync();
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    expect(nodesOnDisk(project)).toEqual(['file-a']);

    const afterFlush = queued();
    await askWorker('', ''); // 워커는 받은 순서대로 답한다 — 이 답이 오면 앞 답도 이미 왔다
    expect(queued()).toBe(afterFlush);
  });

  it('이력 직렬화를 다음 틱으로 넘겨도 곧바로 온 flush 가 골격과 이력을 함께 앉힌다', () => {
    enableAsyncDiskWrites();
    const scheduler = new SaveScheduler();
    const projects = [makeProject('split-a'), makeProject('split-b')];
    scheduler.forceCheckpointAll(projects.map((project) => {
      const cp = makeCheckpoint(project, Date.now());
      cp.activity.fileEdits['file-a'] = [{ id: 'e1', filePath: 'x', oldString: '', newString: project.name, timestamp: 1 }];
      return cp;
    }));

    flushPendingDiskWritesSync();

    for (const project of projects) {
      expect(nodesOnDisk(project)).toEqual(['file-a']);
      const activity = JSON.parse(fs.readFileSync(path.join(path.dirname(cpPathOf(project)), 'activity.json'), 'utf8')) as {
        activity: ProjectCheckpoint['activity'];
      };
      expect(activity.activity.fileEdits['file-a']?.[0]?.newString).toBe(project.name);
    }
    expect(hasPendingCheckpointFingerprints()).toBe(false);
  });

  it('여러 프로젝트를 한 번에 저장하면 첫 골격만 지금, 나머지는 틱마다 한 덩이씩 글자로 만든다 — 결과는 같다', async () => {
    enableAsyncDiskWrites();
    const scheduler = new SaveScheduler();
    const projects = ['tick-a', 'tick-b', 'tick-c'].map(makeProject);
    const made: string[] = [];
    let tick = 0;
    const checkpoints = projects.map((project) => {
      const cp = makeCheckpoint(project, 1_000, [`src/${project.name}.ts`]);
      Object.defineProperty(cp.graph, 'toJSON', { enumerable: false, value() { made.push(`${project.name}@${String(tick)}`); return { ...this }; } });
      return cp;
    });
    scheduler.forceCheckpointAll(checkpoints);
    expect(made).toEqual(['tick-a@0']);
    while (hasPendingCheckpointFingerprints()) { tick += 1; await new Promise((resolve) => { setImmediate(resolve); }); }
    flushPendingDiskWritesSync();

    expect(made.map((m) => m.split('@')[0])).toEqual(['tick-a', 'tick-b', 'tick-c']);
    expect(new Set(made.map((m) => m.split('@')[1])).size).toBe(3);
    for (const project of projects) expect(nodesOnDisk(project)).toEqual([`src/${project.name}.ts`]);
    expect(scheduler.retryFailedWrites()).toEqual([]);
  });

  it('뒤 틱에서 골격을 글자로 만들지 못한 프로젝트만 재시도 목록에 남고, 나머지는 앉는다', async () => {
    enableAsyncDiskWrites();
    const scheduler = new SaveScheduler();
    const [good, broken, last] = ['core-good', 'core-broken', 'core-last'].map(makeProject) as [ProjectInfo, ProjectInfo, ProjectInfo];
    const bad = makeCheckpoint(broken, 1_000);
    (bad.graph as unknown as Record<string, unknown>)['self'] = bad.graph;
    scheduler.forceCheckpointAll([makeCheckpoint(good, 1_000), bad, makeCheckpoint(last, 1_000)]);
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(good)).toEqual(['file-a']);
    expect(nodesOnDisk(last)).toEqual(['file-a']);
    expect(fs.existsSync(cpPathOf(broken))).toBe(false);
    expect(scheduler.retryFailedWrites()).toEqual([broken.name]);
  });

  it('이력을 글자로 만들지 못하면 그 판본만 버리고 재시도 목록에 남긴다', async () => {
    enableAsyncDiskWrites();
    const scheduler = new SaveScheduler();
    const project = makeProject('broken-history');
    const cp = makeCheckpoint(project, Date.now());
    const loop: Record<string, unknown> = {};
    loop['self'] = loop;
    cp.activity.fileEdits['file-a'] = [loop] as never;
    scheduler.forceCheckpoint(cp);
    await waitForVerdicts();

    expect(fs.existsSync(cpPathOf(project))).toBe(false);
    expect(scheduler.retryFailedWrites()).toEqual([project.name]);
    // 다음 저장은 정상으로 앉고 재시도 표시도 걷힌다.
    scheduler.forceCheckpoint(makeCheckpoint(project, Date.now()));
    await waitForVerdicts();
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['file-a']);
    expect(scheduler.retryFailedWrites()).toEqual([]);
  });

  it('저장 직후 곧바로 읽어도 방금 판본이 보인다(읽기 전 마무리)', () => {
    const project = makeProject('read-after-save');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['src/main.ts']));
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    const metas = discoverProjectMetas([project.path]);
    expect(metas).toHaveLength(1);
    const restored = loadCheckpointByMeta(metas[0]!);
    expect(Object.keys(restored?.graph.nodes ?? {})).toEqual(['src/main.ts']);
  });

  it('같은 프로젝트의 직접 저장은 기다리던 자동 저장을 먼저 앉힌다 — 늦은 답이 새 내용을 옛 내용으로 덮지 않는다', async () => {
    const project = makeProject('direct-write');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();
    // 첫 저장은 가드가 디스크를 읽느라 flush 가 돌아 대기분이 어차피 앉는다 — 캐시를 데운 뒤라야 직접 저장의 순서만 본다.
    scheduler.forceCheckpoint(makeCheckpoint(project, 500, ['first']));
    await waitForVerdicts();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['older']));
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    expect(writeCheckpoint(makeCheckpoint(project, 2_000, ['newer-a', 'newer-b']))).toBe(true);
    expect(hasPendingCheckpointFingerprints()).toBe(false);

    await askWorker('', '');
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['newer-a', 'newer-b']);
  });

  it('답을 기다리는 저장은 재시도 목록에 오르지 않고, 거부된 저장은 판정 뒤에 오른다', async () => {
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    const project = makeProject('pending-not-failed');
    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000));
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    expect(scheduler.retryFailedWrites()).toEqual([]);
    await waitForVerdicts();
    expect(scheduler.retryFailedWrites()).toEqual([]);

    // 폴더가 사라진 프로젝트는 쓰기 거부 — 답을 받은 뒤에야 실패로 남는다.
    const gone = makeProject('gone');
    fs.rmSync(gone.path, { recursive: true, force: true });
    scheduler.forceCheckpoint(makeCheckpoint(gone, 1_000));
    expect(scheduler.retryFailedWrites()).toEqual([]);
    await waitForVerdicts();
    expect(scheduler.retryFailedWrites()).toEqual(['gone']);
  });
});
