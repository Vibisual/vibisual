/** §9 (G)·(E) ② — 붙이기는 디스크 호출 한 번이고, 복원은 스트림을 미리 읽지 않는다. 잃는 줄은 없다. */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectInfo, SubAgent, SubAgentStreamEvent } from '@vibisual/shared';
import { appendEvent, flushAll, loadBuffer, subStreamsDir } from './streamBufferStore.js';
import { subAgentManager } from './subAgentManager.js';

let root: string;
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'vibisual-stream-cost-')); });
afterEach(() => {
  vi.restoreAllMocks();
  flushAll();
  fs.rmSync(root, { recursive: true, force: true });
});

const event = (id: string, subAgentId = 'sub-cost'): SubAgentStreamEvent => (
  { id, subAgentId, parentAgentId: 'agent-cost', timestamp: 1, eventType: 'text', content: `${id} 한글` }
);
const ids = (dir: string): string[] => loadBuffer(dir, 'sub-cost', 100).map((e) => e.id);

describe('스트림 붙이기', () => {
  it('두 번째부터는 존재·길이를 묻지 않고 붙이기만 한다', () => {
    const dir = path.join(root, 'new', 'folder');
    appendEvent(dir, event('a'));
    flushAll();
    const exists = vi.spyOn(fs, 'existsSync');
    const stat = vi.spyOn(fs, 'statSync');
    const append = vi.spyOn(fs, 'appendFileSync');
    appendEvent(dir, event('b'));
    flushAll();
    expect(append).toHaveBeenCalledTimes(1);
    expect(exists).not.toHaveBeenCalled();
    expect(stat).not.toHaveBeenCalled();
    vi.restoreAllMocks();
    expect(ids(dir)).toEqual(['a', 'b']);
  });

  it('쓰는 사이 폴더가 지워져도 다시 만들어 이어 쓴다', () => {
    const dir = path.join(root, 'gone');
    appendEvent(dir, event('a'));
    flushAll();
    fs.rmSync(dir, { recursive: true });
    appendEvent(dir, event('b'));
    flushAll();
    expect(ids(dir)).toEqual(['b']);
  });
});

describe('복원', () => {
  it('스트림 파일을 열지 않고 끝나고, 처음 볼 때 전부 나온다', () => {
    const project = { name: 'stream-cost', path: root } as ProjectInfo;
    const dir = subStreamsDir(project, 'agent-cost');
    for (const id of ['a', 'b', 'c']) appendEvent(dir, event(id));
    flushAll();
    const sub = { id: 'sub-cost', parentAgentId: 'agent-cost', status: 'idle', label: 'x', lastActivityAt: 1 } as unknown as SubAgent;
    const opened = vi.spyOn(fs, 'openSync');
    try {
      subAgentManager.restore({ 'agent-cost': [sub] }, 1, project);
      expect(opened).not.toHaveBeenCalled();
      expect(subAgentManager.getStreamBuffer('sub-cost').map((e) => e.id)).toEqual(['a', 'b', 'c']);
      expect(Object.keys(subAgentManager.getStreamBuffersForAgent('agent-cost'))).toEqual(['sub-cost']);
    } finally {
      subAgentManager.restore({}, 0);
    }
  });

  it('보기 전에 새 줄이 먼저 와도 디스크의 과거 뒤에 붙는다', () => {
    const project = { name: 'stream-cost', path: root } as ProjectInfo;
    const dir = subStreamsDir(project, 'agent-cost');
    appendEvent(dir, event('old'));
    flushAll();
    const sub = { id: 'sub-cost', parentAgentId: 'agent-cost', status: 'idle', label: 'x', lastActivityAt: 1 } as unknown as SubAgent;
    try {
      subAgentManager.restore({ 'agent-cost': [sub] }, 1, project);
      subAgentManager.emitSystemMessage('agent-cost', 'sub-cost', 'new');
      expect(subAgentManager.getStreamBuffer('sub-cost').map((e) => e.content)).toEqual(['old 한글', 'new']);
    } finally {
      subAgentManager.restore({}, 0);
    }
  });
});
