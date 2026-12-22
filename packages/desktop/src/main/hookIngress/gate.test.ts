import { describe, expect, it } from 'vitest';
import { composePreToolUseGate, type GateInject } from './gate';

interface Call { url: string; body: Record<string, unknown>; hold: boolean }

function fakeInject(answer: { statusCode: number; payload: unknown } | Error): { inject: GateInject; calls: Call[] } {
  const calls: Call[] = [];
  const inject: GateInject = async (url, body, hold) => {
    calls.push({ url, body: JSON.parse(body), hold });
    if (answer instanceof Error) throw answer;
    return { statusCode: answer.statusCode, payload: typeof answer.payload === 'string' ? answer.payload : JSON.stringify(answer.payload) };
  };
  return { inject, calls };
}

const payload = (extra: Record<string, unknown> = {}) => ({
  session_id: 's1',
  hook_event_name: 'PreToolUse',
  tool_name: 'Bash',
  tool_input: { command: 'ls' },
  cwd: '/work',
  permission_mode: 'default',
  ...extra,
});

describe('composePreToolUseGate', () => {
  it('asks the permission route as a held call with the attribution ids', async () => {
    const { inject, calls } = fakeInject({ statusCode: 200, payload: { decision: 'allow' } });
    const out = await composePreToolUseGate(payload(), { 'x-vibisual-subagent-id': 'sub-1', 'x-vibisual-parent-agent-id': 'agent-1' }, inject);
    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ url: '/api/permission-check', hold: true });
    expect(calls[0]!.body).toMatchObject({
      sessionId: 's1', subAgentId: 'sub-1', parentAgentId: 'agent-1', toolName: 'Bash', toolInput: { command: 'ls' }, cwd: '/work', cliPermissionMode: 'default',
    });
    expect(out).toEqual({ output: { hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow' } }, cacheable: false });
  });

  it('falls back to the body sub id and treats empty headers as absent', async () => {
    const { inject, calls } = fakeInject({ statusCode: 200, payload: { decision: 'allow', reason: 'not-managed' } });
    await composePreToolUseGate(payload({ _vibisualSubAgentId: 'sub-body' }), { 'x-vibisual-subagent-id': '', 'x-vibisual-parent-agent-id': '' }, inject);
    expect(calls[0]!.body.subAgentId).toBe('sub-body');
    expect(calls[0]!.body.parentAgentId).toBeUndefined();
  });

  it('marks only plain pass-through answers as reusable', async () => {
    const cases: Array<[unknown, boolean]> = [
      [{ decision: 'allow', reason: 'not-managed' }, true],
      [{ decision: 'allow', reason: 'view-only-agent' }, true],
      [{ decision: 'allow', reason: 'not-managed', additionalContext: 'once per session' }, false],
      [{ decision: 'allow', reason: 'cli-auto-classifier' }, false],
      [{ decision: 'allow', reason: 'codex-app-hook' }, false],
      [{ decision: 'deny', reason: 'locked' }, false],
      [{ decision: 'ask' }, false],
    ];
    for (const [answer, cacheable] of cases) {
      const { inject } = fakeInject({ statusCode: 200, payload: answer });
      expect((await composePreToolUseGate(payload(), {}, inject)).cacheable).toBe(cacheable);
    }
  });

  it('maps a deny to the same text the command handler uses', async () => {
    const { inject } = fakeInject({ statusCode: 200, payload: { decision: 'deny', reason: 'timeout' } });
    const out = await composePreToolUseGate(payload(), {}, inject);
    expect(out.output).toMatchObject({ hookSpecificOutput: { permissionDecision: 'deny' } });
    expect(JSON.stringify(out.output)).toContain('auto-denied');
  });

  it('routes AskUserQuestion to the question card without holding', async () => {
    const { inject, calls } = fakeInject({ statusCode: 200, payload: { decision: 'answer', answers: [{ question: 'Q', selectedLabels: ['A'] }] } });
    const out = await composePreToolUseGate(payload({ tool_name: 'AskUserQuestion', tool_input: { questions: [] } }), {}, inject);
    expect(calls[0]).toMatchObject({ url: '/api/ask-user-question', hold: false });
    expect(calls[0]!.body).toMatchObject({ sessionId: 's1', toolInput: { questions: [] } });
    expect(out.cacheable).toBe(false);
    expect(JSON.stringify(out.output)).toContain('USER ANSWERED via Vibisual');
  });

  it('steps aside when the route fails, like the command handler', async () => {
    for (const answer of [{ statusCode: 500, payload: 'boom' }, { statusCode: 404, payload: '' }, new Error('down')]) {
      const { inject } = fakeInject(answer);
      expect(await composePreToolUseGate(payload(), {}, inject)).toEqual({ output: { continue: true }, cacheable: false });
    }
    const { inject } = fakeInject({ statusCode: 200, payload: 'not json' });
    expect((await composePreToolUseGate(payload(), {}, inject)).output).toEqual({ continue: true });
  });
});
