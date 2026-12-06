import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import type { AgentReview } from '@vibisual/shared';
import { FeedbackButtons } from './FeedbackButtons.js';
import { CardSection, CardDetails, CardHoverControls, CardLiveBadge, CompactCardLine, compactSummary, useCompactCards } from './AgentCardParts.js';
import { useStreamToggle } from './streamToggle.js';
import { FailedCheckList, latestFailedChecks, ReviewEvidenceBody, useReviewLane } from './ReviewEvidenceSection.js';
import { ReviewLaneSection } from './ReviewLaneSection.js';
import { CardPathText } from './CardPathText.js';
import { ReviewPrCopyButton } from './ReviewPrCopyButton.js';

interface AgentReviewCardProps {
  review: AgentReview;
  /** §5.5 #17-18 ⑦-2 — 이 카드가 속한 턴이 아직 도는 중(헤더에 `작업 중` 배지). */
  live?: boolean;
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString('en-US', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
}

/** 검수(돋보기 + 체크) — 헤더 글리프. 신고 카드가 검수를 흡수할 때도 같은 글리프를 쓴다(DRY). */
export function ReviewIcon(): React.JSX.Element {
  return (
    <svg className="h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="11" cy="11" r="8" />
      <path d="m21 21-4.3-4.3" />
      <path d="m8 11 2 2 4-4" />
    </svg>
  );
}

/** 받은 지시 (말풍선) */
export function InstructionIcon(): React.JSX.Element {
  return (
    <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
    </svg>
  );
}

/** 고친 내용 (렌치) */
export function ChangeIcon(): React.JSX.Element {
  return (
    <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M14.7 6.3a1 1 0 0 0 0 1.4l1.6 1.6a1 1 0 0 0 1.4 0l3.77-3.77a6 6 0 0 1-7.94 7.94l-6.91 6.91a2.12 2.12 0 0 1-3-3l6.91-6.91a6 6 0 0 1 7.94-7.94l-3.76 3.76z" />
    </svg>
  );
}

/** 검수 포인트 (확인 — 눈) */
export function VerifyIcon(): React.JSX.Element {
  return (
    <svg className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

/**
 * §4 — 검수 요청 카드(`POST /api/agent-review`): 할 일이 아니라 끝낸 결과의 확인을 청한다(violet).
 * instruction(받은 지시) · changes(고친 것) · checkpoints(확인할 점).
 */
export const AgentReviewCard = memo(function AgentReviewCard({ review, live }: AgentReviewCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const lane = useReviewLane(review);
  const failedChecks = latestFailedChecks(review);
  const hasCheckpoints = review.checkpoints.length > 0;
  // §5.5 #17-12 — 행동 구획(검수 포인트·레인 결정·마지막 실행 실패)만 기본 노출.
  //   맥락(받은 지시·고친 내용)과 근거(§5.16)·PR 복사는 [자세히] 안으로 — +1 이 그 근거 묶음.
  const detailCount = review.changes.length + (review.instruction ? 1 : 0) + 1;

  // §5.5 #17-21 ④ — 간결에서는 행동 구획만. 확인할 것이 없으면 카드 전체가 한 줄로 접힌다.
  //   한 줄 요약에서 note 는 뺀다 — 검증 안 된 자기 신고("다 통과")일 수 있다.
  const compact = useCompactCards();
  const [expanded, toggleExpanded] = useStreamToggle(`card-${review.id}`, false);
  if (compact && !hasCheckpoints && !lane && failedChecks.length === 0 && !expanded) {
    return (
      <CompactCardLine
        icon={<ReviewIcon />}
        label={t('ide.review.title')}
        labelClass="text-violet-300"
        summary={compactSummary([review.purpose, review.changes[0], review.instruction])}
        onExpand={toggleExpanded}
        live={live}
      />
    );
  }

  return (
    <div className="group/card mx-2 my-1.5 overflow-hidden rounded-md border border-gray-700/40 bg-gray-900/25">
      {/* 헤더 — 카드 본체는 연하게(작업 신고 카드보다 더 다운). violet 은 식별 라벨·제목에만 대비로. */}
      <div className="flex items-center gap-2 border-b border-gray-800/50 bg-gray-800/15 px-3 py-1.5">
        <span className="text-violet-300"><ReviewIcon /></span>
        <span className="flex-1 text-[12px] font-semibold uppercase tracking-wide text-violet-300">
          {t('ide.review.title')}
        </span>
        {live && <CardLiveBadge />}
        <span className="select-none text-[12px] text-gray-500">{formatTime(review.createdAt)}</span>
      </div>

      <div className="px-3 py-2">
        {/* §5.5 #17-21 ④ — 간결에서는 본문 note 를 접는다(사용자가 직접 펼쳤으면 그대로). */}
        {(!compact || expanded) && review.note && (
          <div className="mb-2">
            {!review.reviewRequestId && <h4 className="text-[12px] font-semibold text-gray-400">{t('ide.review.evidence.agentNote')}</h4>}
            <p className="text-[13px] leading-relaxed text-gray-300"><CardPathText text={review.note} /></p>
          </div>
        )}

        {/* 검수 포인트 — violet 강조 패널 (행동 구획: 항상 노출) */}
        {hasCheckpoints && (
          <CardSection
            title={t('ide.review.checkpointsTitle')}
            icon={<VerifyIcon />}
            items={review.checkpoints}
            titleClass="text-violet-200"
            textClass="text-violet-100/90 font-medium"
            glyphClass="text-violet-300/90"
            panelClass="border-violet-500/30 bg-violet-500/10"
          />
        )}

        {/* §5.16 / §7.15 — 리뷰·승인 레인 구획(브랜치·파일 목록·diff·결정) */}
        {lane && <ReviewLaneSection review={lane} />}

        <FailedCheckList checks={failedChecks} />

        {/* 맥락 구획 — 기본 접힘(받은 지시·고친 내용·근거·PR 요약) */}
        <CardDetails count={detailCount}>
          {review.instruction && (
            <CardSection
              title={t('ide.review.instructionTitle')}
              icon={<InstructionIcon />}
              items={[review.instruction]}
              titleClass="text-violet-300/60"
              textClass="text-gray-500 italic"
              glyphClass="text-gray-600"
            />
          )}
          <CardSection
            title={t(review.reviewRequestId ? 'ide.review.changesTitle' : 'ide.review.evidence.reportedChanges')}
            icon={<ChangeIcon />}
            items={review.changes}
            titleClass="text-violet-300/80"
            textClass="text-gray-400"
            glyphClass="text-violet-400/50"
          />
          <ReviewEvidenceBody review={review} hasLane={lane !== undefined} />
          <div className="mb-1 flex flex-wrap items-center gap-1">
            <ReviewPrCopyButton review={review} />
          </div>
        </CardDetails>

        {/* §4 — 좋아요/싫어요(규칙 되먹임 재료). §5.5 #17-12 호버 때만. */}
        <CardHoverControls>
          <FeedbackButtons
            agentId={review.agentId}
            subAgentId={review.subAgentId}
            targetType="review"
            targetId={review.id}
            summary={review.changes}
          />
        </CardHoverControls>
      </div>
    </div>
  );
});
