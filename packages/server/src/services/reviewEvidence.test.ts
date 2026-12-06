import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BashEntry, HookEventPayload, SubAgent } from '@vibisual/shared';
import { ProjectGraph } from './projectGraph.js';
import { mergeReviewChecks, reportedReviewFields, reviewShellChecks } from './reviewEvidence.js';
import { subAgentManager } from './subAgentManager.js';

const entries = (command: string): BashEntry[] => [{
  id: 'record', subAgentId: 'tab', turnId: 'turn', timestamp: 100, command, status: 'success',
}];

afterEach(() => vi.restoreAllMocks());

describe('review evidence in the shell hook pipeline', () => {
  it('keeps failures, retries, interruption and unknown completions scoped to the invoking turn and tab', () => {
    const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'review-checks-')));
    try {
      const graph = new ProjectGraph();
      graph.registerProject(root);
      const send = (id: string, phase: HookEventPayload['hook_event_name'], response?: Record<string, unknown>, tab = 'tab'): void => {
        graph.processHookEvent({
          cwd: root, session_id: 's', tool_name: 'Bash', tool_use_id: id, hook_event_name: phase,
          _vibisualSubAgentId: tab, tool_input: { command: 'pnpm test' }, tool_response: response,
        });
      };
      graph.processHookEvent({ cwd: root, session_id: 's', tool_name: 'Read', hook_event_name: 'PreToolUse', tool_input: { file_path: 'a.ts' } });
      const owner = graph.getAgentBySession('s')!.id;
      vi.spyOn(subAgentManager, 'getSub').mockImplementation((id): SubAgent => ({
        id, parentAgentId: owner, sessionId: id, label: id, status: 'active', createdAt: 1, lastActivityAt: 1,
      }));
      const turn = vi.spyOn(subAgentManager, 'getCurrentTurnId').mockReturnValue('old');
      send('past', 'PreToolUse');
      turn.mockReturnValue('turn');
      send('past', 'PostToolUse', { exit_code: 0 });
      send('fail', 'PreToolUse');
      send('fail', 'PostToolUseFailure', { exit_code: 4 });
      send('retry', 'PreToolUse');
      send('retry', 'PostToolUse', { exit_code: 0, stdout: 'failed is plain text' });
      send('stop', 'PreToolUse');
      send('stop', 'PostToolUseFailure', { interrupted: true });
      send('unknown', 'PreToolUse');
      send('unknown', 'PostToolUse', { stdout: 'passed' });
      send('declined', 'PreToolUse');
      send('declined', 'PostToolUseFailure', { status: 'declined' });
      send('unfinished', 'PreToolUse');
      send('post-only', 'PostToolUse', { exit_code: 0 });
      send('fail', 'PreToolUse', undefined, 'sibling');
      send('fail', 'PostToolUse', { exit_code: 0 }, 'sibling');
      const checks = reviewShellChecks(graph.getSessionShellHistory('s'), 'tab', 'turn');
      expect(checks.map(({ recordId, status, exitCode }) => [recordId, status, exitCode])).toEqual([
        ['unfinished', 'unverified', undefined], ['declined', 'unverified', undefined], ['unknown', 'unverified', undefined], ['stop', 'interrupted', undefined],
        ['retry', 'passed', 0], ['fail', 'failed', 4],
      ]);
      const recorded = mergeReviewChecks(checks, [checks[0]!]);
      expect(recorded).toHaveLength(6);
      expect(recorded.filter((c) => c.status === 'failed')).toHaveLength(1);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('accepts only reported metadata, leaving submitted result records and turn ids out', () => {
    expect(reportedReviewFields({
      changedFiles: ['src/a.ts'], reportedChecks: ['pnpm test'], unverified: ['device unavailable'],
      turnId: 'some-other-turn', evidence: { checks: [{ source: 'shell', command: 'pnpm test', status: 'passed', recordId: 'forged', at: 1 }] },
    })).toEqual({ changedFiles: ['src/a.ts'], reportedChecks: ['pnpm test'], unverified: ['device unavailable'] });
    expect(reviewShellChecks([], 'tab', 'turn', ['pnpm test'])).toEqual([]);
  });

  it.each(['pnpm test || true', 'git status | pnpm test', 'echo passed', 'printf passed', 'Write-Output passed',
    'pnpm test &', 'pnpm test # skipped', 'pnpm test --help', 'pnpm --version', 'python -c "print(0)"',
    'pwsh -Command "echo passed"', 'pnpm run --if-present test'])('keeps a claim for %s unverified', command => {
    expect(reviewShellChecks(entries(command), 'tab', 'turn', [command])).toEqual([]);
  });
  it.each(['pnpm -w test', 'pnpm --filter @demo/server exec vitest run', 'npm -w server run test', 'git diff --check',
    '"/bin/bash" -lc "pnpm typecheck"', 'pwsh.exe -Command "pnpm build"'])('recognizes a directly observed check %s', command => {
    expect(reviewShellChecks(entries(command), 'tab', 'turn')[0]).toMatchObject({ command, status: 'passed' });
  });
  it('requires the exact invocation for a custom script', () => {
    const command = 'node scripts/smoke.mjs --target staging';
    expect(reviewShellChecks(entries(command), 'tab', 'turn', ['node scripts/smoke.mjs'])).toEqual([]);
    expect(reviewShellChecks(entries(command), 'tab', 'turn', [command])[0]).toMatchObject({ command, status: 'passed' });
  });
  it.each(['pnpm run smoke', './gradlew check', 'pnpm exec playwright test', './bin/smoke-test',
    '.\\gradlew.bat check', 'pwsh -File scripts/smoke.ps1', 'bash scripts/smoke.sh'])('can corroborate a reported custom invocation %s', command => {
    expect(reviewShellChecks(entries(command), 'tab', 'turn', [command])[0]).toMatchObject({ command, status: 'passed' });
  });
});
