import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { AGENT_COMPACT_COMMAND, planSilentPreCompact } from '@vibisual/shared';
import { canSendCompactTo, isCompactPending, scheduleUserCompact } from './compactRequest.js';

const tables = () => ({ afterTurn: new Set<string>(), beforeNext: new Set<string>() });
const queued = (id: string) => ({ id, text: 'go', status: 'queued' as const, subAgentId: 'sub' });

describe('who can receive a compaction from the button', () => {
  const custom = { customCreated: true };
  it.each([
    ['our own Claude session', custom, { executionMode: 'headless' }, true],
    ['a session with no saved config', custom, undefined, true],
    ['a session observed through hooks', {}, undefined, false],
    ['an unknown agent', undefined, undefined, false],
    ['a Codex session', custom, { provider: { kind: 'codex-cli' } }, false],
    ['a local model session', custom, { provider: { kind: 'local-llama' } }, false],
    ['a terminal the user types into', custom, { executionMode: 'interactive-terminal' }, false],
  ] as const)('%s', (_name, agent, config, expected) => {
    expect(canSendCompactTo(agent, config as Parameters<typeof canSendCompactTo>[1])).toBe(expected);
  });
});

describe('when the compaction runs', () => {
  it('goes right before the next command when the session is idle', () => {
    const t = tables();
    expect(scheduleUserCompact('sub', false, t)).toBe('before-next');
    expect(planSilentPreCompact([queued('c1')], t.beforeNext).slots).toEqual([{ index: 0, subAgentId: 'sub', beforeCommandId: 'c1' }]);
  });

  it('waits for the running turn to end and is taken once', () => {
    const t = tables();
    expect(scheduleUserCompact('sub', true, t)).toBe('after-turn');
    scheduleUserCompact('sub', true, t);
    expect(planSilentPreCompact([queued('c1')], t.beforeNext).slots).toEqual([]);
    // 턴 끝(`maybeCompactAfterTurn`)이 하는 이동.
    expect(t.afterTurn.delete('sub')).toBe(true);
    t.beforeNext.add('sub');
    expect(planSilentPreCompact([queued('c1'), queued('c2')], t.beforeNext).slots).toHaveLength(1);
  });

  it('reads as pending in either table and clears once taken', () => {
    const t = tables();
    scheduleUserCompact('a', true, t);
    scheduleUserCompact('b', false, t);
    expect([isCompactPending('a', t), isCompactPending('b', t), isCompactPending('c', t)]).toEqual([true, true, false]);
    t.beforeNext.delete('b');
    expect(isCompactPending('b', t)).toBe(false);
  });
});

/* 라우트는 index.ts 클로저 안이라 배선을 소스로 고정한다. */
describe('POST /api/insurance/compact', () => {
  const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const start = source.indexOf("app.post('/api/insurance/compact'");
  const route = source.slice(start, source.indexOf('\n  });\n', start));

  it('refuses a session we cannot type into before scheduling anything', () => {
    expect(start).toBeGreaterThan(0);
    const gate = route.indexOf('canSendCompactTo(');
    expect(gate).toBeGreaterThan(0);
    expect(gate).toBeLessThan(route.indexOf('scheduleUserCompact('));
  });

  it('tells the open windows at once instead of waiting for the next sweep', () => {
    expect(route.indexOf('refreshCompactWatch(')).toBeGreaterThan(route.indexOf('scheduleUserCompact('));
    expect(route.indexOf('broadcastSnapshot()')).toBeGreaterThan(route.indexOf('refreshCompactWatch('));
  });

  it('uses the literal compact command the CLI understands', () => {
    expect(AGENT_COMPACT_COMMAND).toBe('/compact');
  });
});
