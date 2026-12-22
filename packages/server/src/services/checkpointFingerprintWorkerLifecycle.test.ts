/**
 * §9 「체크포인트 지문은 워커에서」 — 답의 순서·워커 고장을 손으로 일으켜 확인한다(가짜 워커).
 * 지문 워커는 성능 경로일 뿐이다: 답이 늦거나, 밀려나거나, 워커가 죽어도 저장은 하나도 사라지지 않고 메인에서 마무리된다.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectCheckpoint, ProjectInfo } from '@vibisual/shared';

interface FingerprintJob { id: number; coreJson: string; activityJson: string }
interface FakeWorker {
  source: string;
  sent: unknown[];
  terminated: boolean;
  emit(event: string, value: unknown): boolean;
}
const harness = vi.hoisted(() => ({ workers: [] as FakeWorker[] }));

vi.mock('node:worker_threads', async () => {
  const { EventEmitter } = await import('node:events');
  return {
    Worker: class extends EventEmitter {
      source: string;
      sent: unknown[] = [];
      terminated = false;
      constructor(source: string) {
        super();
        this.source = source;
        harness.workers.push(this);
      }
      unref(): this { return this; }
      postMessage(message: unknown): void { this.sent.push(message); }
      async terminate(): Promise<number> { this.terminated = true; return 0; }
    },
  };
});

const { computeCheckpointFingerprints, stopCheckpointFingerprintWorker } = await import('./checkpointFingerprintWorker.js');
const { SaveScheduler, hasPendingCheckpointFingerprints, writeCheckpoint } = await import('./statePersistence.js');
const { enableAsyncDiskWrites, flushPendingDiskWritesSync, getDiskWriteQueueStats, shutdownDiskWriteQueue } =
  await import('./diskWriteQueue.js');

let tmpRoot: string;

beforeEach(() => {
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-fplife-')));
});

afterEach(() => {
  stopCheckpointFingerprintWorker();
  shutdownDiskWriteQueue();
  harness.workers.length = 0;
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

function makeProject(name: string): ProjectInfo {
  const dir = path.join(tmpRoot, name);
  fs.mkdirSync(dir, { recursive: true });
  return { name, path: dir.replace(/\\/g, '/') };
}

function makeCheckpoint(project: ProjectInfo, savedAt: number, nodeKeys: string[]): ProjectCheckpoint {
  const bubble = (key: string) => ({ id: `file-${key}`, label: key, bubbleType: 'file', path: key, status: 'idle', activity: 0 });
  return {
    version: 1,
    seq: 1,
    savedAt,
    project,
    graph: { agentCounter: 0, agents: {}, nodes: Object.fromEntries(nodeKeys.map((k) => [k, bubble(k)])), refs: {} },
    activity: { bashHistory: {}, runningServers: {}, fileEdits: {} },
  } as unknown as ProjectCheckpoint;
}

function nodesOnDisk(project: ProjectInfo): string[] {
  const file = path.join(project.path, '.vibisual', 'save', 'checkpoint.json');
  return Object.keys((JSON.parse(fs.readFileSync(file, 'utf8')) as ProjectCheckpoint).graph.nodes);
}

/** 디스크 워커도 같은 가짜라, 지문 워커는 소스로 가린다. */
function fingerprintWorker(): FakeWorker {
  const found = harness.workers.filter((w) => w.source.includes('createHash')).at(-1);
  if (!found) throw new Error('fingerprint worker was not started');
  return found;
}

function answer(worker: FakeWorker, index: number): void {
  const job = worker.sent[index] as FingerprintJob;
  worker.emit('message', { id: job.id, ...computeCheckpointFingerprints(job.coreJson, job.activityJson) });
}

/** 이력 직렬화와 워커 요청은 저장 다음 틱에, 틱마다 한 프로젝트씩 나간다. */
async function sentToWorker(projects = 1): Promise<void> {
  for (let i = 0; i <= projects; i += 1) await new Promise<void>((resolve) => { setImmediate(resolve); });
}

const queued = (): number => getDiskWriteQueueStats().queued;

describe('지문 답의 순서 — 판정은 최신 판본 하나만', () => {
  it('밀려난 판본의 답은 버리고, 키마다 한 건만 워커에 보낸다', async () => {
    const project = makeProject('superseded');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['old']));
    await sentToWorker();
    const worker = fingerprintWorker();
    expect(worker.sent).toHaveLength(1);
    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000, ['new-a', 'new-b']));
    await sentToWorker();
    expect(worker.sent).toHaveLength(1); // 새 판본은 앞 답을 기다린다

    const before = queued();
    answer(worker, 0);
    expect(queued()).toBe(before); // 옛 판본은 판정하지 않는다
    expect(worker.sent).toHaveLength(2); // 대신 새 판본을 보낸다
    expect(hasPendingCheckpointFingerprints()).toBe(true);

    answer(worker, 1);
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['new-a', 'new-b']);
  });

  it('flush 가 답을 기다리지 않고 메인에서 마무리하면 늦게 온 답은 다시 쓰지 않는다', async () => {
    const project = makeProject('late-reply');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['file-a']));
    await sentToWorker();
    const worker = fingerprintWorker();
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    flushPendingDiskWritesSync();
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    expect(nodesOnDisk(project)).toEqual(['file-a']);

    const before = queued();
    answer(worker, 0);
    expect(queued()).toBe(before);
  });

  it('같은 프로젝트의 직접 저장은 기다리던 자동 저장을 먼저 앉히고, 늦은 답은 버린다', async () => {
    const project = makeProject('direct-write');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();
    // 첫 저장은 가드가 디스크를 읽느라 flush 가 돈다 — 캐시를 데운 뒤라야 직접 저장의 순서만 본다.
    scheduler.forceCheckpoint(makeCheckpoint(project, 500, ['first']));
    await sentToWorker();
    const worker = fingerprintWorker();
    answer(worker, 0);

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['older']));
    await sentToWorker();
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    expect(writeCheckpoint(makeCheckpoint(project, 2_000, ['newer-a', 'newer-b']))).toBe(true);
    expect(hasPendingCheckpointFingerprints()).toBe(false);

    const before = queued();
    answer(worker, 1);
    expect(queued()).toBe(before);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['newer-a', 'newer-b']);
  });

  it('뒤 판본이 직렬화에서 실패하면 앞 판본이 앉아도 재시도 표시는 남는다', async () => {
    const project = makeProject('serialize-failure');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['kept']));
    const broken = makeCheckpoint(project, 2_000, ['kept']);
    (broken.graph.nodes as Record<string, unknown>)['broken'] = {
      toJSON() { throw new Error('temporary serialization failure'); },
    };
    expect(() => scheduler.forceCheckpoint(broken)).toThrow('temporary serialization failure');
    expect(scheduler.retryFailedWrites()).toEqual([]); // 앞 판본이 아직 답을 기다린다

    await sentToWorker();
    answer(fingerprintWorker(), 0);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['kept']);
    expect(scheduler.retryFailedWrites()).toEqual([project.name]); // 뒤 판본은 다시 지어야 한다
  });
});

describe('이력 직렬화를 다음 틱으로 넘긴 사이', () => {
  it('넘긴 뒤 같은 프로젝트의 새 저장이 오면 새 판본만 직렬화해 보낸다', async () => {
    const project = makeProject('replaced-before-tick');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();
    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['old']));
    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000, ['new']));
    await sentToWorker(2);
    const worker = fingerprintWorker();
    expect(worker.sent).toHaveLength(1);
    answer(worker, 0);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['new']);
  });

  it('보내기 전에 flush 가 오면 메인에서 마무리하고 워커에는 보내지 않는다', async () => {
    const project = makeProject('flushed-before-tick');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();
    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['file-a']));
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['file-a']);
    await sentToWorker();
    expect(harness.workers.filter((w) => w.source.includes('createHash')).flatMap((w) => w.sent)).toEqual([]);
    expect(scheduler.takeDeferredCostMs()).toBeGreaterThanOrEqual(0);
  });
});

describe('지문 워커가 내려가거나 죽어도 저장은 사라지지 않는다', () => {
  it('내리면 기다리던 저장을 메인에서 마무리하고, 다음 저장이 워커를 다시 띄운다', async () => {
    const project = makeProject('stopped');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpoint(makeCheckpoint(project, 1_000, ['file-a']));
    await sentToWorker();
    const first = fingerprintWorker();
    stopCheckpointFingerprintWorker();
    expect(first.terminated).toBe(true);
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(project)).toEqual(['file-a']);

    scheduler.forceCheckpoint(makeCheckpoint(project, 2_000, ['file-a', 'file-b']));
    await sentToWorker();
    expect(fingerprintWorker()).not.toBe(first);
    expect(hasPendingCheckpointFingerprints()).toBe(true);
  });

  // 죽은 워커는 이 프로세스에서 다시 띄우지 않으므로 이 파일의 마지막 시험이어야 한다.
  it('죽으면 기다리던 저장을 전부 메인에서 마무리하고, 이후 판정은 메인에서 바로 한다', async () => {
    const a = makeProject('crash-a');
    const b = makeProject('crash-b');
    const scheduler = new SaveScheduler();
    enableAsyncDiskWrites();

    scheduler.forceCheckpointAll([makeCheckpoint(a, 1_000, ['a1']), makeCheckpoint(b, 1_000, ['b1'])]);
    await sentToWorker(2);
    const worker = fingerprintWorker();
    expect(worker.sent).toHaveLength(2);
    worker.emit('error', new Error('worker crashed'));
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(a)).toEqual(['a1']);
    expect(nodesOnDisk(b)).toEqual(['b1']);
    worker.emit('exit', 1);

    const started = harness.workers.length;
    scheduler.forceCheckpoint(makeCheckpoint(a, 2_000, ['a1', 'a2']));
    await sentToWorker();
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    expect(harness.workers.length).toBe(started);
    flushPendingDiskWritesSync();
    expect(nodesOnDisk(a)).toEqual(['a1', 'a2']);
    expect(scheduler.retryFailedWrites()).toEqual([]);
  });
});
