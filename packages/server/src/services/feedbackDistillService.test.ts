import { spawn, type ChildProcess } from 'node:child_process';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AGENT_FEEDBACK_DISTILL_MAX, type AgentFeedback } from '@vibisual/shared';
import { collectDownFeedbackLines, distillFeedbackToRules } from './feedbackDistillService.js';

/** 진짜 엔진 대신 짧은 node 스크립트를 띄운다 — 표준출력·종료 코드·끝내기는 실제 자식으로 본다. */
const mock = vi.hoisted(() => ({ script: '', child: null as ChildProcess | null, spawned: vi.fn(), failure: vi.fn() }));
vi.mock('./claudeBin.js', () => ({
  getClaudeBin: () => ({ binPath: 'stand-in-engine' }),
  claudeSpawnEnv: () => process.env,
  noteClaudeSpawnFailure: mock.failure,
}));
vi.mock('./claudeCliRun.js', () => ({
  spawnEngineProcess: (bin: string, args: string[], options: object) => {
    mock.spawned(bin, args);
    mock.child = mock.script === 'missing'
      ? spawn('vibisual-no-such-binary', [], options)
      : spawn(process.execPath, ['-e', mock.script], options);
    return mock.child;
  },
}));

function feedback(patch: Partial<AgentFeedback>): AgentFeedback {
  return { id: 'f', verdict: 'down', summary: ['did a thing'], createdAt: 1, ...patch } as AgentFeedback;
}

beforeEach(() => { mock.spawned.mockClear(); mock.failure.mockClear(); mock.child = null; });
afterEach(() => { vi.useRealTimers(); });

describe('collectDownFeedbackLines', () => {
  it('싫어요만 최근 순으로, 상한까지만 고른다', () => {
    const many = Array.from({ length: AGENT_FEEDBACK_DISTILL_MAX + 5 }, (_, i) => feedback({ createdAt: i, summary: [`s${i}`] }));
    const lines = collectDownFeedbackLines([...many, feedback({ verdict: 'up', createdAt: 999 })]);
    expect(lines).toHaveLength(AGENT_FEEDBACK_DISTILL_MAX);
    expect(lines[0]).toBe(`- 작업: s${AGENT_FEEDBACK_DISTILL_MAX + 4}`);
    expect(collectDownFeedbackLines([feedback({ reason: 'too slow' })])[0]).toContain('사유: too slow');
  });
});

describe('distillFeedbackToRules', () => {
  it('싫어요가 없으면 엔진을 띄우지 않는다', async () => {
    expect(await distillFeedbackToRules([feedback({ verdict: 'up' })])).toBeNull();
    expect(mock.spawned).not.toHaveBeenCalled();
  });

  it('한글 답이 글자 중간에서 나뉘어 와도 그대로 준다', async () => {
    mock.script = `const b = Buffer.from('- 규칙을 지킨다\\n'); process.stdout.write(b.subarray(0, 3)); setTimeout(() => process.stdout.write(b.subarray(3)), 200);`;
    expect(await distillFeedbackToRules([feedback({})])).toBe('- 규칙을 지킨다');
  });

  it.each([
    ['빈 답', ''],
    ['실패로 끝남', `process.stdout.write('- half'); process.exitCode = 2;`],
  ])('%s 이면 null', async (_name, script) => {
    mock.script = script;
    expect(await distillFeedbackToRules([feedback({})])).toBeNull();
  });

  it('실행본이 없으면 null 이고 그 사실을 알린다', async () => {
    mock.script = 'missing';
    expect(await distillFeedbackToRules([feedback({})])).toBeNull();
    expect(mock.failure).toHaveBeenCalledTimes(1);
  });

  it('제때 안 끝나면 null 로 답하고 그 자식을 끝낸다', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    mock.script = 'setInterval(() => {}, 1000)';
    const result = distillFeedbackToRules([feedback({})]);
    const gone = new Promise<void>((resolve) => { mock.child!.once('exit', () => resolve()); });
    await new Promise<void>((resolve) => { mock.child!.once('spawn', () => resolve()); });
    vi.advanceTimersByTime(60_000);
    expect(await result).toBeNull();
    await gone;
  }, 30_000);
});
