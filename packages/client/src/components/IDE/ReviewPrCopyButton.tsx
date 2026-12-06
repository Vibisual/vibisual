import { memo, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentReview } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { CopyTextButton } from './CopyTextButton.js';
import { formatReviewPrSummary } from './reviewPrSummary.js';
import { TeamReviewButton } from './TeamReviewButton.js';

export const ReviewPrCopyButton = memo(function ReviewPrCopyButton({ review, projectId }: {
  review: AgentReview;
  projectId?: string;
}): React.JSX.Element {
  const { t } = useTranslation();
  const getEvidence = useCallback(() => {
    const state = useGraphStore.getState();
    const project = state.agentProjects[review.agentId] ?? projectId;
    const lane = review.reviewRequestId
      ? state.reviewRequests.find((item) => item.id === review.reviewRequestId && item.agentId === review.agentId)
      : undefined;
    const owner = project ? state.projects[project] ?? state.stubProjects[project]?.project : undefined;
    const root = lane?.worktreePath ?? owner?.repositoryRoot ?? owner?.path;
    const desktop = (globalThis.window as { electron?: { process?: { platform?: string } } } | undefined)?.electron;
    // A remote browser may run on a different OS. Match POSIX paths case-sensitively when the host is unknown.
    const platform = desktop?.process?.platform ?? (/^(?:[a-z]:[\\/]|[\\/]{2})/i.test(root ?? '') ? 'win32' : 'linux');
    return { summary: formatReviewPrSummary(review, { root, laneFiles: lane?.files.map((file) => file.path), platform }, t), lane };
  }, [review, projectId, t]);
  const getText = useCallback(() => getEvidence().summary, [getEvidence]);

  return <>
    <CopyTextButton text={getText} label={t('ide.review.prSummary.copy')} className="text-violet-200 hover:bg-violet-500/15" />
    {globalThis.window?.api?.teamReview && <TeamReviewButton review={review} getEvidence={getEvidence} />}
  </>;
});
