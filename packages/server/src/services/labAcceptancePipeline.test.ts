import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import type { HookEventPayload } from '@vibisual/shared';
import { labAcceptance, labResultStatus } from './labVariant.js';
import { ProjectGraph } from './projectGraph.js';
import { reviewShellChecks } from './reviewEvidence.js';
import { subAgentManager } from './subAgentManager.js';

afterEach(() => vi.restoreAllMocks());

it.each([
  { name: 'failed assertion', assertion: 'assert.fail()', code: 1, cancelled: false, verdict: 'failed' },
  { name: 'passing assertion', assertion: 'assert.ok(true)', code: 0, cancelled: false, verdict: 'passed' },
  { name: 'no test invocation', assertion: '', code: undefined, cancelled: false, verdict: 'unverified' },
  { name: 'user stop after passing test', assertion: 'assert.ok(true)', code: 0, cancelled: true, verdict: 'unverified' },
])('records $name through the shell hook pipeline', ({ assertion, code, cancelled, verdict }) => {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'lab-check-')));
  try {
    const graph = new ProjectGraph();
    graph.registerProject(root);
    const session = 'lab-session';
    const turn = 'lab-task';
    const tab = 'lab-tab';
    const command = 'node --test acceptance.test.mjs';
    graph.processHookEvent({ cwd: root, session_id: session, tool_name: 'Read', hook_event_name: 'PreToolUse', tool_input: { file_path: 'acceptance.test.mjs' } });
    const owner = graph.getAgentBySession(session)!.id;
    vi.spyOn(subAgentManager, 'getSub').mockReturnValue({
      id: tab, parentAgentId: owner, sessionId: tab, label: tab, status: 'active', createdAt: 1, lastActivityAt: 1,
    });
    vi.spyOn(subAgentManager, 'getCurrentTurnId').mockReturnValue(turn);
    if (assertion) {
      fs.writeFileSync(path.join(root, 'acceptance.test.mjs'), `import test from 'node:test'; import assert from 'node:assert/strict'; test('criterion', () => { ${assertion} });`);
      const hook: HookEventPayload = {
        cwd: root, session_id: session, tool_name: 'Bash', tool_use_id: 'check',
        hook_event_name: 'PreToolUse', _vibisualSubAgentId: tab, tool_input: { command },
      };
      graph.processHookEvent(hook);
      const child = spawnSync(process.execPath, ['--test', 'acceptance.test.mjs'], { cwd: root, encoding: 'utf8', windowsHide: true });
      expect(child.error).toBeUndefined();
      expect(child.status).toBe(code);
      graph.processHookEvent({
        ...hook, hook_event_name: child.status === 0 ? 'PostToolUse' : 'PostToolUseFailure',
        tool_response: { exit_code: child.status, stdout: child.stdout, stderr: child.stderr },
      });
    }
    const checks = reviewShellChecks(graph.getSessionShellHistory(session), tab, turn);
    const execution = labResultStatus({ status: 'completed', stopReason: cancelled ? 'cancelled' : 'end_turn' });
    const acceptance = labAcceptance(execution, [command], checks);
    expect(execution).toBe(cancelled ? 'stopped' : 'success');
    expect(acceptance.status).toBe(verdict);
    expect(acceptance.checks.map((entry) => entry.exitCode)).toEqual(assertion ? [code] : []);
    expect(acceptance.missingCriteria ?? []).toEqual(assertion ? [] : [command]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
