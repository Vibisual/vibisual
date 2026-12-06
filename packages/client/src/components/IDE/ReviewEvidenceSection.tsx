import { useTranslation } from 'react-i18next';
import type { AgentReview, ReviewCheckRecord, ReviewRequest } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { ReviewLaneSection } from './ReviewLaneSection.js';

const RESULT = {
  passed: { label: 'ide.verify.verdict.pass', color: 'text-emerald-300' },
  failed: { label: 'ide.verify.verdict.fail', color: 'text-rose-300' },
  interrupted: { label: 'ide.turnStop.interrupted', color: 'text-amber-300' },
  unverified: { label: 'ide.review.evidence.unverified', color: 'text-gray-400' },
} satisfies Record<ReviewCheckRecord['status'], { label: string; color: string }>;

export function RecordedCheck({ check }: { check: ReviewCheckRecord }): React.JSX.Element {
  const { t, i18n } = useTranslation();
  const result = RESULT[check.status] ?? RESULT.unverified;
  const date = new Date(check.at);
  return (
    <li className="min-w-0 py-1">
      <div className="flex flex-wrap items-baseline gap-x-2">
        <span className={`font-semibold ${result.color}`}>{t(result.label)}</span>
        <code className="min-w-0 whitespace-pre-wrap break-all text-gray-200">{check.command}</code>
      </div>
      <div className="flex flex-wrap gap-x-2 text-gray-400">
        <span>{t(check.source === 'shell' ? 'ide.review.evidence.shell' : 'ide.review.evidence.app')}</span>
        {Number.isFinite(check.at) && Number.isFinite(date.getTime()) && (
          <time dateTime={date.toISOString()}>{date.toLocaleString(i18n.language)}</time>
        )}
        {check.exitCode !== undefined && <span>{t('ide.runningSubagents.exitCode', { code: check.exitCode })}</span>}
      </div>
    </li>
  );
}

export function useReviewLane(review: AgentReview | undefined): ReviewRequest | undefined {
  return useGraphStore((s) => review?.reviewRequestId
    ? s.reviewRequests.find((r) => r.id === review.reviewRequestId && r.agentId === review.agentId)
    : undefined);
}

/** Commands whose latest run in the turn failed. An earlier failure the agent fixed and re-ran is not an alarm. */
export function latestFailedChecks(review: AgentReview | undefined): ReviewCheckRecord[] {
  const latest = new Map<string, ReviewCheckRecord>();
  for (const check of review?.evidence?.checks ?? []) {
    const prior = latest.get(check.command);
    if (!prior || !(prior.at > check.at)) latest.set(check.command, check);
  }
  return [...latest.values()].filter((check) => check.status === 'failed');
}

/** Stays outside the collapsed evidence: a failed last run contradicts the card's claim of finished work. */
export function FailedCheckList({ checks }: { checks: ReviewCheckRecord[] }): React.JSX.Element | null {
  if (checks.length === 0) return null;
  return (
    <ul className="mb-2 divide-y divide-rose-500/20 rounded border border-rose-500/30 bg-rose-500/10 px-2 text-[12px]">
      {checks.map((check) => <RecordedCheck key={`${check.source}-${check.recordId}`} check={check} />)}
    </ul>
  );
}

export function ReviewEvidenceSection({ review, readOnly = false }: { review: AgentReview; readOnly?: boolean }): React.JSX.Element {
  const lane = useReviewLane(review);
  const body = <ReviewEvidenceBody review={review} hasLane={lane !== undefined} />;
  return lane ? <ReviewLaneSection review={lane} readOnly={readOnly}>{body}</ReviewLaneSection> : body;
}

export function ReviewEvidenceBody({ review, hasLane }: { review: AgentReview; hasLane: boolean }): React.JSX.Element {
  const { t } = useTranslation();
  const checks = review.evidence?.checks ?? [];
  const outcomes: ReviewCheckRecord[] = [];
  const incomplete: ReviewCheckRecord[] = [];
  for (const check of checks) {
    if (check.status === 'passed' || check.status === 'failed' || check.status === 'interrupted') outcomes.push(check);
    else incomplete.push(check);
  }
  const recordedCommands = new Set(checks.map((check) => check.command));
  const missingCommands = review.reportedChecks?.filter((command) => !recordedCommands.has(command)) ?? [];
  const files = review.changedFiles ?? [];
  const heading = 'text-[12px] font-semibold text-gray-300';
  return (
    <div className="my-2 space-y-2 border-t border-gray-700/50 pt-2 text-[12px]">
      {(!hasLane || files.length > 0) && (
        <div>
          <h4 className={heading}>{t('ide.review.evidence.reportedFiles')}</h4>
          {files.length > 0 ? (
            <ul className="mt-0.5 space-y-0.5 font-mono text-gray-300">
              {files.map((path, i) => <li key={i} className="break-all">{path}</li>)}
            </ul>
          ) : <p className="text-gray-400">{t('ide.review.evidence.noFileList')}</p>}
        </div>
      )}
      <div>
        <h4 className={heading}>{t('ide.review.evidence.recordedChecks')}</h4>
        {outcomes.length === 0 ? (
          <p className="text-amber-300">{t(checks.length === 0 ? 'ide.review.evidence.noRecords' : 'ide.review.evidence.unverified')}</p>
        ) : (
          <ul className="mt-1 divide-y divide-gray-700/40">
            {outcomes.map((check) => <RecordedCheck key={`${check.source}-${check.recordId}`} check={check} />)}
          </ul>
        )}
      </div>
      <div>
        <h4 className={heading}>{t('ide.review.evidence.unverifiedItems')}</h4>
        {incomplete.length > 0 && (
          <ul className="mt-1 divide-y divide-gray-700/40">
            {incomplete.map((check) => <RecordedCheck key={`${check.source}-${check.recordId}`} check={check} />)}
          </ul>
        )}
        {!!(review.unverified?.length || missingCommands.length) && (
          <ul className="mt-0.5 list-inside list-disc space-y-0.5 text-gray-300">
            {missingCommands.map((command, i) => (
              <li key={`cmd-${i}`} className="break-all">
                <code>{command}</code> <span className="text-amber-300">{t('ide.review.evidence.reportOnly')}</span>
              </li>
            ))}
            {review.unverified?.map((item, i) => <li key={i} className="break-words">{item}</li>)}
          </ul>
        )}
        {!incomplete.length && !review.unverified?.length && !missingCommands.length && (
          <p className="text-gray-400">{t('ide.review.evidence.noneReported')}</p>
        )}
      </div>
    </div>
  );
}
