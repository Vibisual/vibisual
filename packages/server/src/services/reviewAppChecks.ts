import { type ReviewCheckRecord, type VerificationCheck, type VerificationRun } from '@vibisual/shared';

function describeCheck(check: VerificationCheck): string {
  switch (check.kind) {
    case 'visible': return `visible ${check.selector}`;
    case 'url': return `url = ${check.expected}`;
    case 'screenshot': return `screenshot #${check.referenceFrame + 1}`;
    case 'text':
    case 'value': return `${check.kind}${check.selector ? ' ' + check.selector : ''} = ${check.expected}`;
  }
}

/** Finalizing a run clears its queue pointer. The stable command id still identifies its card. */
export function reviewAppChecks(runs: readonly VerificationRun[], turnId: string): ReviewCheckRecord[] {
  const run = runs.find((entry) => entry.target && (entry.commandId ?? entry.pendingCommandId) === turnId);
  if (!run?.target) return [];
  const records: ReviewCheckRecord[] = [];
  const evidence = new Set(run.evidence?.map((frame) => frame.id));
  const checkedSteps = new Set<number>();
  for (const event of run.toolEvents ?? []) {
    if (event.operation !== 'check' || !event.check) {
      if (!event.ok) records.push({
        source: 'app', command: `${event.action?.kind ?? event.operation} · ${event.detail}`, recordId: event.id, at: event.at, status: 'failed',
      });
      continue;
    }
    records.push({
      source: 'app', command: describeCheck(event.check), recordId: event.id, at: event.at,
      status: !event.ok ? 'failed' : event.evidenceId && evidence.has(event.evidenceId) ? 'passed' : 'unverified',
    });
    if (event.stepIndex !== undefined) checkedSteps.add(event.stepIndex);
  }
  for (const [index, step] of (run.procedure ?? []).entries()) {
    if (step.check && !checkedSteps.has(index)) {
      records.push({ source: 'app', command: describeCheck(step.check), recordId: `${run.id}/step/${index}`, at: run.startedAt, status: 'unverified' });
    }
  }
  const failWithoutRecord = run.verdict === 'fail' && !records.some((row) => row.status === 'failed');
  if (run.status === 'stopped' || records.length === 0 || run.verdict === 'held' || failWithoutRecord) {
    const target = run.target.kind === 'browser' ? run.target.url : run.target.sourceName;
    records.push({
      source: 'app', command: run.focus || run.expected || run.demoLabel || target, recordId: run.id,
      at: run.finishedAt ?? run.startedAt, status: run.status === 'stopped' ? 'interrupted' : 'unverified',
    });
  }
  return records;
}
