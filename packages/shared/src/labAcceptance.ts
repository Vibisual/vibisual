import type { LabResult } from './types.js';

export const LAB_ACCEPTANCE_CRITERIA_MAX = 12;
export const LAB_ACCEPTANCE_COMMAND_MAX = 512;

/** 일부만 저장하면 요구한 검사 전체를 통과한 것으로 잘못 판정할 수 있다. */
export function parseLabAcceptanceCriteria(raw: unknown): string[] | null {
  if (!Array.isArray(raw) || raw.length > LAB_ACCEPTANCE_CRITERIA_MAX) return null;
  const criteria = new Set<string>();
  for (const line of raw) {
    if (typeof line !== 'string' || /[\r\n\0]/.test(line)) return null;
    const command = line.trim();
    if (!command || command.length > LAB_ACCEPTANCE_COMMAND_MAX) return null;
    criteria.add(command);
  }
  return [...criteria];
}

export function buildLabTaskPrompt(task: string, criteria: readonly string[]): string {
  if (!criteria.length) return task;
  return [task, '', 'Run each acceptance check separately in this worktree, using the exact command shown.', ...criteria].join('\n');
}

export function canPromoteLabResult(result?: LabResult): boolean {
  return result?.status === 'success' && result.acceptance?.status === 'passed' && result.testedConfig !== undefined;
}
