import { afterEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Request, Response } from 'express';
import { API_CREDIT_CONTINUE_PROMPT, type QueuedCommand, type UsageLimitStop } from '@vibisual/shared';
import { ProjectGraphManager } from './projectGraphManager.js';
import { subAgentManager } from './subAgentManager.js';
import { createUsageLimitResumeHandler, type UsageLimitedSessionRef } from './usageLimitResume.js';

// ⚠ `registerProject` 는 사용자 홈의 `~/.vibisual/app-state.json` 을 실제로 건드린다 — 쓰기만 막는다.
vi.mock('./appState.js', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./appState.js')>();
  return { ...actual, appStateAddOpenProject: () => false };
});

/** §5.5 #17-47 (J) — 한도로 멈춘 세션을 프로젝트째 잇는다. 버튼의 숫자(배지 `limited`)와 잇는 대상이 같은 순회에서 나와야 한다. */

const STOP: UsageLimitStop = {
  kind: 'weekly',
  at: 1_757_000_000_000,
  message: "You've hit your weekly limit · resets 3am (Asia/Seoul)",
};

const tmpDirs: string[] = [];
afterEach(() => {
  for (const dir of tmpDirs.splice(0)) {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 정리 실패는 테스트와 무관 */ }
  }
});

function addProject(manager: ProjectGraphManager, tag: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `vibi-limitresume-${tag}-`));
  tmpDirs.push(dir);
  return manager.registerProject(dir).name;
}

function stoppedSub(agentId: string): string {
  const sub = subAgentManager.create(agentId);
  sub.status = 'idle';
  sub.usageLimit = STOP;
  return sub.id;
}

function setup(canResume: (ref: UsageLimitedSessionRef) => boolean = () => true) {
  const manager = new ProjectGraphManager();
  const queues = new Map<string, QueuedCommand[]>();
  manager.setCommandQueuesRef(queues);
  const dispatch = vi.fn();
  const publish = vi.fn();
  const handler = createUsageLimitResumeHandler({
    listLimited: (project) => manager.listUsageLimitedSessions(project),
    canResume,
    queueOf: (sessionId) => queues.get(sessionId) ?? [],
    acknowledge: (ids) => { subAgentManager.acknowledgeUsageLimits(ids); },
    enqueue: (sessionId, command) => { queues.set(sessionId, [...(queues.get(sessionId) ?? []), command]); },
    dispatch,
    publish,
    logInfo: () => {},
    logError: () => {},
  });
  const post = (body: unknown): { status: number; body: Record<string, unknown> } => {
    const reply = { status: 200, body: {} as Record<string, unknown> };
    const res = {
      status(code: number) { reply.status = code; return res; },
      json(value: Record<string, unknown>) { reply.body = value; return res; },
    };
    void handler({ body } as Request, res as unknown as Response, () => {});
    return reply;
  };
  const limited = (name: string): number => manager.getBroadcastSnapshot().projectAgentCounts?.[name]?.limited ?? 0;
  return { manager, queues, dispatch, publish, post, limited };
}

describe('한도로 멈춘 세션을 프로젝트째 잇기', () => {
  it('그 프로젝트의 멈춘 세션마다 이어가기 지시 한 건 — 다른 프로젝트는 손대지 않는다', () => {
    const { manager, queues, dispatch, publish, post, limited } = setup();
    const mine = addProject(manager, 'mine');
    const other = addProject(manager, 'other');
    const a = manager.createCustomAgent('A', undefined, mine)!;
    const b = manager.createCustomAgent('B', undefined, mine)!;
    const c = manager.createCustomAgent('C', undefined, other)!;
    const wanted = [stoppedSub(a.id), stoppedSub(a.id), stoppedSub(b.id)];
    const quiet = subAgentManager.create(a.id);
    quiet.status = 'idle';
    stoppedSub(c.id);
    expect(limited(mine)).toBe(3);

    const reply = post({ project: mine });

    expect(reply.status).toBe(200);
    expect((reply.body.resumed as string[]).sort()).toEqual([...wanted].sort());
    const sent = [...queues.values()].flat();
    expect(sent.map((q) => q.subAgentId).sort()).toEqual([...wanted].sort());
    expect(new Set(sent.map((q) => q.id)).size).toBe(3);
    expect(sent.every((q) => q.text === API_CREDIT_CONTINUE_PROMPT && q.status === 'queued' && q.agentIngress === true)).toBe(true);
    // 내보내기는 버블의 큐마다 한 번.
    expect(dispatch).toHaveBeenCalledTimes(2);
    expect(publish).toHaveBeenCalledTimes(1);
    expect(limited(mine)).toBe(0);
    expect(limited(other)).toBe(1);
  });

  it('두 번 눌러도 한 번만 간다 — 표식을 넣기 전에 걷는다', () => {
    const { manager, queues, publish, post } = setup();
    const name = addProject(manager, 'twice');
    stoppedSub(manager.createCustomAgent('A', undefined, name)!.id);

    post({ project: name });
    const second = post({ project: name });

    expect(second.body).toEqual({ ok: true, resumed: [], skipped: 0 });
    expect([...queues.values()].flat()).toHaveLength(1);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it('기다리는 명령이 있는 세션에는 더 얹지 않지만, 버튼이 남지 않게 표식은 걷는다', () => {
    const { manager, queues, post, limited } = setup();
    const name = addProject(manager, 'pending');
    const agent = manager.createCustomAgent('A', undefined, name)!;
    const subId = stoppedSub(agent.id);
    const sessionId = manager.listUsageLimitedSessions(name)[0]!.sessionId;
    queues.set(sessionId, [{ id: 'mine', text: '다음 일', timestamp: 1, subAgentId: subId, status: 'queued' }]);

    expect(post({ project: name }).body).toEqual({ ok: true, resumed: [], skipped: 1 });
    expect(queues.get(sessionId)!.map((q) => q.id)).toEqual(['mine']);
    expect(limited(name)).toBe(0);
  });

  it('명령을 넣을 수 없는 버블은 건너뛴다', () => {
    const { manager, queues, dispatch, post } = setup(() => false);
    const name = addProject(manager, 'readonly');
    stoppedSub(manager.createCustomAgent('A', undefined, name)!.id);

    expect(post({ project: name }).body).toEqual({ ok: true, resumed: [], skipped: 1 });
    expect([...queues.values()].flat()).toHaveLength(0);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it('프로젝트 없이 부르면 거절하고, 모르는 이름이면 아무 일도 하지 않는다', () => {
    const { post, publish } = setup();
    expect(post({}).status).toBe(400);
    expect(post({ project: 'no-such-project' }).body).toEqual({ ok: true, resumed: [], skipped: 0 });
    expect(publish).not.toHaveBeenCalled();
  });
});
