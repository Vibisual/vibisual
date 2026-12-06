import { describe, expect, it } from 'vitest';
import { DEFAULT_AGENT_CONFIG, LAB_RULES_BEGIN, LAB_RULES_END, estimateLabCostUsd, type AgentConfig, type BashEntry, type ReviewCheckRecord } from '@vibisual/shared';
import { labAcceptance, labResultStatus, mergeLabVariantConfig } from './labVariant.js';
import { reviewShellChecks } from './reviewEvidence.js';

const base: AgentConfig = { ...DEFAULT_AGENT_CONFIG, model: 'opus', tools: ['Read', 'Write'], rules: 'Keep tests green.' };
const block = (n: string) => `${LAB_RULES_BEGIN}\nvariant ${n}\n${LAB_RULES_END}`;

describe('§5.18 mergeLabVariantConfig — 기준 전량 + 변형 축만', () => {
  it('변형이 바꾼 축만 덮고 나머지(도구 등)는 기준 그대로 둔다', () => {
    const merged = mergeLabVariantConfig(base, { config: { model: 'sonnet', effort: 'high' } });
    expect(merged.model).toBe('sonnet');
    expect(merged.effort).toBe('high');
    expect(merged.tools).toEqual(['Read', 'Write']);
    expect(merged.permissionMode).toBe(base.permissionMode);
    expect(merged.rules).toBe('Keep tests green.');
  });

  it('maxTurns 0 도 값이다 — 비어 있을 때만 기준을 따른다', () => {
    expect(mergeLabVariantConfig(base, { config: { maxTurns: 0 } }).maxTurns).toBe(0);
    expect(mergeLabVariantConfig(base, { config: {} }).maxTurns).toBe(base.maxTurns);
  });

  it('랩 규칙 섹션은 교체되고 사람이 쓴 규칙은 남는다 — 다시 돌려도 쌓이지 않는다', () => {
    const once = mergeLabVariantConfig(base, { config: {} }, block('A'));
    const twice = mergeLabVariantConfig(once, { config: {} }, block('B'));
    expect(twice.rules).toContain('variant B');
    expect(twice.rules).not.toContain('variant A');
    expect(twice.rules).toContain('Keep tests green.');
    expect(twice.rules!.split(LAB_RULES_BEGIN)).toHaveLength(2);
  });
});

describe('§5.18 결과 판정 — 서버가 정한다', () => {
  it.each([
    [{ status: 'error' as const, result: 'boom' }, 'failed'],
    [{ status: 'completed' as const, result: '[Stopped by user] halted' }, 'stopped'],
    [{ status: 'completed' as const, result: 'All good.' }, 'success'],
    [{ status: 'completed' as const, result: undefined }, 'success'],
    [{ status: 'error' as const, stopReason: 'cancelled' as const }, 'stopped'],
    [{ status: 'completed' as const, stopReason: 'cancelled' as const, result: 'Partial answer' }, 'stopped'],
    [{ status: 'completed' as const, stopReason: 'usage_limit' as const }, 'stopped'],
    [{ status: 'completed' as const, stopReason: 'disconnected' as const }, 'stopped'],
    [{ status: 'queued' as const }, 'pending'],
    [{ status: 'executing' as const }, 'running'],
  ])('%o → %s', (last, want) => {
    expect(labResultStatus(last)).toBe(want);
  });

  it('토큰이나 단가가 없으면 비용도 비워 둔다', () => {
    expect(estimateLabCostUsd({})).toBeUndefined();
    expect(estimateLabCostUsd({ inputTokens: 1000, outputTokens: 1000 })).toBeUndefined();
    expect(estimateLabCostUsd({ inputTokens: 1_000_000, outputTokens: 0, pricing: { input: 3, output: 15 } })).toBeCloseTo(3);
  });
});

describe('lab acceptance checks', () => {
  const criteria = ['pnpm test', 'pnpm typecheck'];
  function check(command: string, status: ReviewCheckRecord['status'], at: number): ReviewCheckRecord {
    return { command, status, at, source: 'shell', recordId: String(at) };
  }

  it('retains a failed test when the agent exits normally and reports completion', () => {
    const history: BashEntry[] = [
      { id: 'test', turnId: 'task', subAgentId: 'tab', command: 'pnpm test', status: 'error', exitCode: 1, timestamp: 1 },
      { id: 'echo', turnId: 'task', subAgentId: 'tab', command: 'echo done', status: 'success', exitCode: 0, timestamp: 2 },
    ];
    const checks = reviewShellChecks(history, 'tab', 'task', criteria);
    const execution = labResultStatus({ status: 'completed', result: 'All checks passed.' });
    expect(execution).toBe('success');
    expect(labAcceptance(execution, criteria, checks)).toMatchObject({
      status: 'failed', criteria, checks: [{ command: 'pnpm test', status: 'failed', exitCode: 1 }],
    });
    expect(labAcceptance(execution, [], checks).status).toBe('failed');
  });

  it('keeps the task unverified when checks only ran in another turn or tab', () => {
    const entry: BashEntry = { id: 'check', subAgentId: 'tab', turnId: 'other', command: 'pnpm test', status: 'success', timestamp: 1 };
    const checks = reviewShellChecks([entry, { ...entry, turnId: 'task', subAgentId: 'sibling' }], 'tab', 'task', criteria);
    expect(labAcceptance('success', criteria, checks)).toEqual({ status: 'unverified', criteria, missingCriteria: criteria, checks: [] });
    expect(labAcceptance('success', [], []).status).toBe('unverified');
  });

  it('keeps a cancelled execution unverified with its observations intact', () => {
    const execution = labResultStatus({ status: 'completed', stopReason: 'cancelled', result: 'Partial output' });
    const checks = [check('pnpm test', 'passed', 1), check('pnpm typecheck', 'failed', 2)];
    expect(execution).toBe('stopped');
    expect(labAcceptance(execution, criteria, checks)).toEqual({ status: 'unverified', criteria, checks });
  });

  it('requires a passing observation for every exact shell criterion', () => {
    const tests = check('pnpm test', 'passed', 1);
    const types = check('pnpm typecheck', 'passed', 2);
    expect(labAcceptance('success', criteria, [tests]).status).toBe('unverified');
    expect(labAcceptance('success', criteria, [tests, { ...types, source: 'app' }]).status).toBe('unverified');
    expect(labAcceptance('success', criteria, [tests, { ...types, command: 'pnpm typecheck --help' }]).status).toBe('unverified');
    expect(labAcceptance('success', [], [tests, types]).status).toBe('unverified');
    expect(labAcceptance('failed', criteria, [tests, types]).status).toBe('unverified');
    expect(labAcceptance('success', criteria, [tests, types, check('pnpm lint', 'failed', 3)]).status).toBe('passed');
  });

  it.each([
    ['/bin/bash -lc "node scripts/check.mjs"', true],
    ['"C:\\Tools\\pwsh.exe" -NoProfile -Command "node scripts/check.mjs"', true],
    ['cmd.exe /c "node scripts/check.mjs"', true],
    ['bash -n -c "node scripts/check.mjs"', false],
    ['bash -lc "node scripts/check.mjs" extra', false],
    ['bash -lc "node scripts/check.mjs || true"', false],
    ['pwsh -Command "node scripts/check.mjs" extra', false],
  ] as const)('matches a declared script conservatively through %s', (command, matches) => {
    const expected = ['node scripts/check.mjs'];
    const entry: BashEntry = { id: 'record', turnId: 'turn', subAgentId: 'tab', command, status: 'success', timestamp: 1 };
    const checks = reviewShellChecks([entry], 'tab', 'turn', expected);
    const acceptance = labAcceptance('success', expected, checks);
    expect(acceptance.status).toBe(matches ? 'passed' : 'unverified');
    expect(acceptance.missingCriteria ?? []).toEqual(matches ? [] : expected);
    if (matches) expect(acceptance.checks[0]?.command).toBe(command);
  });

  it('uses the last observed attempt and keeps incomplete or ambiguous retries unverified', () => {
    const first = check('pnpm test', 'failed', 1);
    const retry = check('pnpm test', 'passed', 2);
    expect(labAcceptance('success', ['pnpm test'], [retry, first]).status).toBe('passed');
    expect(labAcceptance('success', [], [retry, first]).status).toBe('unverified');
    expect(labAcceptance('success', [], [first, check('pnpm lint', 'passed', 2)]).status).toBe('failed');
    for (const status of ['unverified', 'interrupted'] as const) {
      expect(labAcceptance('success', ['pnpm test'], [retry, check('pnpm test', status, 3)]).status).toBe('unverified');
    }
    const concurrent = check('pnpm test', 'failed', retry.at);
    expect(labAcceptance('success', ['pnpm test'], [concurrent, retry]).status).toBe('unverified');
    expect(labAcceptance('success', ['pnpm test'], [retry, concurrent]).status).toBe('unverified');
  });
});
