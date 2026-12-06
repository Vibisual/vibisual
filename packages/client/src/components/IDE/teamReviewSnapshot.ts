import { redactSecrets, type AgentReview, type ReviewRequest } from '@vibisual/shared';

export interface TeamReviewEvidence {
  summary: string;
  lane?: ReviewRequest;
}

export function formatTeamReviewSnapshot(card: AgentReview, { summary, lane }: TeamReviewEvidence, includeDiff: boolean, t: (key: string) => string): string {
  const id = /^[a-z\d-]{1,100}$/i.test(card.id) ? card.id : String(card.createdAt);
  const diff = includeDiff && lane?.diff ? redactSecrets(lane.diff).replace(/\b(?:gh[pousr]_|github_pat_|AKIA)[\w-]{12,}/g, '[redacted]') : '';
  const hasDirty = lane?.files.some((file) => file.uncommitted);
  const limited = !!card.reviewRequestId && (!lane?.sourceCommit || lane.captureComplete !== true
    || !!lane.diffTruncated || !!lane.filesTruncated || (hasDirty && (!diff || diff !== lane.diff)));
  const lines = [`# ${t('ide.review.title')} · ${id}`, summary];
  if (lane?.sourceCommit && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(lane.sourceCommit)) lines.push(`Git HEAD · \`${lane.sourceCommit}\``);
  if (limited) {
    lines.unshift('<!-- vibisual-review: evidence-only -->');
    lines.push(t('ide.review.team.partial'));
  }
  if (diff) {
    const ticks = diff.match(/\x60+/g) ?? [];
    const fence = '`'.repeat(ticks.reduce((longest, run) => Math.max(longest, run.length + 1), 3));
    lines.push(`## Git diff\n\n${fence}diff\n${diff}\n${fence}`);
  }
  return lines.join('\n\n');
}
