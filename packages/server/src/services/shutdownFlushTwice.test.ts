/**
 * SCENARIO §3.2.1-6 (A)~(C) — OS 종료 신호의 저장과 정상 종료의 저장이 이어서 와도 마지막 내용이 남고,
 * 못 앉은 저장은 "남았다"고 답한다(그래야 정상 종료 표식이 거짓으로 남지 않는다).
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectCheckpoint, ProjectInfo, SubAgentStreamEvent } from '@vibisual/shared';
import {
  CheckpointCoalescer, flushPendingCheckpointSave, hasPendingCheckpointSave, setActiveCheckpointCoalescer,
} from './checkpointCoalescer.js';
import { stopCheckpointFingerprintWorker } from './checkpointFingerprintWorker.js';
import {
  enableAsyncDiskWrites, flushPendingDiskWritesSync, getDiskWriteQueueStats, isAsyncDiskWriteEnabled, shutdownDiskWriteQueue,
} from './diskWriteQueue.js';
import { SaveScheduler, hasPendingCheckpointFingerprints } from './statePersistence.js';
import { appendEvent, flushAll, loadBuffer } from './streamBufferStore.js';

let tmpRoot: string;
let project: ProjectInfo;
let scheduler: SaveScheduler;
/** 지금 화면의 버블 — 코얼레서가 저장할 때 읽는 "마지막 상태". */
let nodes: string[];
let coalescer: CheckpointCoalescer;

function checkpoint(): ProjectCheckpoint {
  const bubble = (key: string) => ({ id: `file-${key}`, label: key, bubbleType: 'file', path: key, status: 'idle', activity: 0 });
  return {
    version: 1,
    seq: 1,
    savedAt: Date.now(),
    project,
    graph: { agentCounter: 0, agents: {}, nodes: Object.fromEntries(nodes.map((key) => [key, bubble(key)])), refs: {} },
    activity: { bashHistory: {}, runningServers: {}, fileEdits: {} },
  } as unknown as ProjectCheckpoint;
}

const saveDir = (): string => path.join(project.path, '.vibisual', 'save');

function nodesOnDisk(): string[] {
  const raw = fs.readFileSync(path.join(saveDir(), 'checkpoint.json'), 'utf8');
  return Object.keys((JSON.parse(raw) as ProjectCheckpoint).graph.nodes);
}

/** desktop 이 OS 종료 신호에서 부르는 순서 — 단계별로 못 앉힌 수. */
function osEndFlush(): number[] {
  const streams = flushAll();
  flushPendingCheckpointSave();
  const checkpoints = hasPendingCheckpointSave() ? 1 : 0;
  flushPendingDiskWritesSync();
  return [streams, checkpoints, getDiskWriteQueueStats().unsaved];
}

/** 정상 종료(`finishApprovedQuit`)의 저장 순서. */
function normalQuitFlush(): void {
  flushPendingCheckpointSave();
  shutdownDiskWriteQueue();
  flushAll();
}

function streamEvent(id: string): SubAgentStreamEvent {
  return { id, subAgentId: 'sub', parentAgentId: 'agent', timestamp: 1, eventType: 'text', content: id };
}

beforeEach(() => {
  tmpRoot = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'vibi-osend-')));
  const dir = path.join(tmpRoot, 'project');
  fs.mkdirSync(dir);
  project = { name: 'os-end', path: dir.replace(/\\/g, '/') };
  scheduler = new SaveScheduler();
  nodes = ['first'];
  coalescer = new CheckpointCoalescer({
    save: () => scheduler.forceCheckpoint(checkpoint()), baseIntervalMs: 60_000, maxIntervalMs: 60_000, backoffFactor: 1,
  });
  setActiveCheckpointCoalescer(coalescer);
});

afterEach(() => {
  vi.restoreAllMocks();
  coalescer.cancel();
  setActiveCheckpointCoalescer(null);
  // 일부러 실패시킨 저장이 다음 시험의 "남은 수"에 섞이지 않게 앉힌 뒤 내린다.
  scheduler.forceCheckpoint(checkpoint());
  shutdownDiskWriteQueue();
  stopCheckpointFingerprintWorker();
  expect(getDiskWriteQueueStats().unsaved).toBe(0);
  fs.rmSync(tmpRoot, { recursive: true, force: true });
});

describe('OS 종료 저장', () => {
  it('예약된 창과 스트림을 그 자리에서 앉히고, 지문 답을 기다리던 저장도 빠뜨리지 않는다', () => {
    enableAsyncDiskWrites();
    const streamDir = path.join(tmpRoot, 'streams');
    appendEvent(streamDir, streamEvent('last-line'));
    scheduler.forceCheckpoint(checkpoint());
    expect(hasPendingCheckpointFingerprints()).toBe(true);
    nodes = ['first', 'moved-just-now'];
    coalescer.schedule();

    expect(osEndFlush()).toEqual([0, 0, 0]);
    expect(hasPendingCheckpointFingerprints()).toBe(false);
    expect(nodesOnDisk()).toEqual(['first', 'moved-just-now']);
    expect(fs.readFileSync(path.join(streamDir, 'sub.jsonl'), 'utf8')).toContain('last-line');
  });

  it('예약된 창 없이 지문 답만 기다리던 저장도 앉힌다', () => {
    enableAsyncDiskWrites();
    scheduler.forceCheckpoint(checkpoint());
    expect(hasPendingCheckpointSave()).toBe(false);
    expect(osEndFlush()).toEqual([0, 0, 0]);
    expect(nodesOnDisk()).toEqual(['first']);
  });

  it('쓰기 워커를 내리지 않는다', () => {
    enableAsyncDiskWrites();
    osEndFlush();
    expect(isAsyncDiskWriteEnabled()).toBe(true);
  });
});

describe('이어서 정상 종료가 와도', () => {
  it('그 사이 바뀐 내용까지 앉고, 큐를 내린 뒤의 저장은 동기로 앉는다', () => {
    enableAsyncDiskWrites();
    const streamDir = path.join(tmpRoot, 'streams');
    coalescer.schedule();
    osEndFlush();

    nodes = ['first', 'between'];
    coalescer.schedule();
    appendEvent(streamDir, streamEvent('between'));
    normalQuitFlush();
    expect(nodesOnDisk()).toEqual(['first', 'between']);
    expect(loadBuffer(streamDir, 'sub', 10).map((event) => event.id)).toEqual(['between']);

    // 자식 종료가 남기는 뒤늦은 저장 — 큐가 내려간 뒤다.
    nodes = ['first', 'between', 'after-queue-down'];
    scheduler.forceCheckpoint(checkpoint());
    expect(nodesOnDisk()).toEqual(['first', 'between', 'after-queue-down']);
  });

  it('거꾸로 정상 종료 뒤에 신호가 와도 던지지 않고 마지막 내용이 남는다', () => {
    enableAsyncDiskWrites();
    coalescer.schedule();
    normalQuitFlush();
    nodes = ['first', 'late'];
    coalescer.schedule();
    expect(osEndFlush()).toEqual([0, 0, 0]);
    expect(nodesOnDisk()).toEqual(['first', 'late']);
  });
});

describe('못 앉은 저장은 남았다고 답한다', () => {
  it('디스크 쓰기가 실패하면 큐에 남은 것으로', () => {
    enableAsyncDiskWrites();
    // 체크포인트 자리에 폴더가 있으면 교체가 실패한다(잠긴 파일·꽉 찬 디스크와 같은 자리).
    fs.mkdirSync(path.join(saveDir(), 'checkpoint.json'), { recursive: true });
    coalescer.schedule();
    expect(osEndFlush()[2]).toBeGreaterThan(0);

    fs.rmdirSync(path.join(saveDir(), 'checkpoint.json'));
    expect(osEndFlush()).toEqual([0, 0, 0]);
    expect(nodesOnDisk()).toEqual(['first']);
  });

  it('큐에 닿기 전에 실패해도(프로젝트 메타를 못 씀) 센다', () => {
    enableAsyncDiskWrites();
    fs.mkdirSync(path.join(saveDir(), 'project.json'), { recursive: true });
    coalescer.schedule();
    const [, , unsaved] = osEndFlush();
    expect(getDiskWriteQueueStats().pending).toBe(0);
    expect(unsaved).toBe(1);

    fs.rmdirSync(path.join(saveDir(), 'project.json'));
    scheduler.forceCheckpoint(checkpoint());
    expect(osEndFlush()).toEqual([0, 0, 0]);
  });

  it('체크포인트를 짓다가 실패하면 창이 남은 것으로 — 다음 저장이 성공하면 풀린다', () => {
    let broken = true;
    const c = new CheckpointCoalescer({
      save: () => { if (broken) throw new Error('cannot build'); },
      baseIntervalMs: 60_000, maxIntervalMs: 60_000, backoffFactor: 1,
    });
    setActiveCheckpointCoalescer(c);
    c.schedule();
    flushPendingCheckpointSave();
    expect(hasPendingCheckpointSave()).toBe(true);
    broken = false;
    c.schedule();
    flushPendingCheckpointSave();
    expect(hasPendingCheckpointSave()).toBe(false);
  });

  it('스트림을 못 붙이면 남은 파일 수로', () => {
    const streamDir = path.join(tmpRoot, 'streams');
    appendEvent(streamDir, streamEvent('kept'));
    vi.spyOn(fs, 'appendFileSync').mockImplementationOnce((): never => { throw new Error('file locked'); });
    expect(flushAll()).toBe(1);
    expect(flushAll()).toBe(0);
  });

  it('지워진 프로젝트 폴더처럼 가드가 거부한 저장은 세지 않는다', () => {
    enableAsyncDiskWrites();
    fs.rmSync(project.path, { recursive: true, force: true });
    coalescer.schedule();
    expect(osEndFlush()).toEqual([0, 0, 0]);
  });
});
