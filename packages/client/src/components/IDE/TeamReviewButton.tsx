import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TEAM_REVIEW_MAX_BYTES, isTeamReviewLocation, isTeamReviewRepository, teamReviewOrigin, type AgentReview, type TeamReviewLocation } from '@vibisual/shared';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { ScrollFade } from '../ScrollFade.js';
import { useBoxTier } from '../../hooks/useBoxTier.js';
import { CopyTextButton } from './CopyTextButton.js';
import { formatTeamReviewSnapshot, type TeamReviewEvidence } from './teamReviewSnapshot.js';

const buttonClass = 'rounded border border-gray-600 px-3 py-1.5 text-sm text-gray-200 hover:bg-gray-800 disabled:opacity-50';
const inputClass = 'w-full rounded border border-gray-600 bg-gray-950 px-3 py-1.5 text-sm text-gray-100';

function SharedLinks({ location }: { location: TeamReviewLocation }): React.JSX.Element {
  const { t } = useTranslation();
  const { repository, pullNumber, commit, roomOrigin } = location;
  const github = 'https://github.com/' + repository;
  const room = roomOrigin ? roomOrigin + '/r/' + repository + '/' + pullNumber + '/' + commit : undefined;
  const snapshot = github + '/blob/' + commit + '/review.md';
  const pull = github + '/pull/' + pullNumber;
  return <div className="space-y-2 rounded-md border border-violet-500/40 bg-violet-950/25 p-3">
    <div className="break-all text-xs text-gray-400">{repository} · #{pullNumber} · {commit.slice(0, 8)}</div>
    <div className="flex flex-wrap items-center gap-3 text-sm text-violet-200">
      {room && <a className="underline" href={room} target="_blank" rel="noreferrer">{t('ide.review.team.room')}</a>}
      <a className="underline" href={snapshot} target="_blank" rel="noreferrer">{t('ide.review.team.snapshot')}</a>
      <a className="underline" href={pull} target="_blank" rel="noreferrer">GitHub PR</a>
      <CopyTextButton text={room ?? (pull + '/commits/' + commit)} label={t('ide.review.team.copyLink')} className="text-violet-200" />
    </div>
  </div>;
}

function TeamReviewDialog({ review, evidence, onClose }: {
  review: AgentReview; evidence: TeamReviewEvidence; onClose: () => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const id = useId();
  const panel = useRef<HTMLDialogElement>(null);
  useBoxTier(panel);
  const existing = isTeamReviewLocation(review.teamReview) ? review.teamReview : undefined;
  const [repository, setRepository] = useState(existing?.repository ?? '');
  const [origin, setOrigin] = useState(existing?.roomOrigin ?? '');
  const [includeDiff, setIncludeDiff] = useState(false);
  const [published, setPublished] = useState<TeamReviewLocation>();
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);
  const [error, setError] = useState('');
  const summary = useMemo(() => formatTeamReviewSnapshot(review, evidence, includeDiff, t), [review, evidence, includeDiff, t]);
  const tooLarge = useMemo(() => new TextEncoder().encode(summary).length > TEAM_REVIEW_MAX_BYTES, [summary]);
  const validRepository = isTeamReviewRepository(repository.trim());
  const roomOrigin = teamReviewOrigin(origin.trim());
  const invalidOrigin = !!origin.trim() && !roomOrigin;
  useEffect(() => {
    const dialog = panel.current;
    if (dialog && !dialog.open) dialog.showModal?.();
    return () => dialog?.close?.();
  }, []);

  async function publish(): Promise<void> {
    const api = window.api?.teamReview;
    if (!api || pending.current || !validRepository || invalidOrigin || tooLarge) return;
    pending.current = true;
    setBusy(true);
    setError('');
    try {
      const result = await api.publish({ repository: repository.trim(), summary });
      if (!result.ok) {
        const errorKey = result.error === 'gh-unavailable' ? 'gh' : result.error === 'private-repository-required' ? 'private'
          : result.error === 'repository-unavailable' ? 'access' : result.error === 'snapshot-conflict' ? 'conflict' : 'failed';
        setError(t('ide.review.team.' + errorKey));
        return;
      }
      const location = { repository: result.repository, pullNumber: result.pullNumber, commit: result.commit, roomOrigin };
      setPublished(location);
      try {
        const saved = await fetch('/api/team-review-link/' + encodeURIComponent(review.agentId) + '/' + encodeURIComponent(review.id), {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(location),
        });
        if (!saved.ok) setError(t('ide.review.team.bookmark'));
      } catch { setError(t('ide.review.team.bookmark')); }
    } catch {
      setError(t('ide.review.team.failed'));
    } finally {
      pending.current = false;
      setBusy(false);
    }
  }
  return <LayerRoot className="fixed inset-0 z-dialog">
    <dialog ref={panel} aria-labelledby={id} onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}
      onClick={(event) => event.stopPropagation()} onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      className="m-auto max-h-[92dvh] w-full max-w-xl overflow-y-auto rounded-lg border border-gray-700 bg-gray-900 p-4 text-gray-100 shadow-xl backdrop:bg-black/60">
      <div className="mb-3 flex items-center justify-between gap-2">
        <h2 id={id} className="text-lg font-semibold">{t('ide.review.team.share')}</h2>
        <button type="button" className={buttonClass} disabled={busy} onClick={onClose}>{t('common.close')}</button>
      </div>
      {(published ?? existing) && <SharedLinks location={(published ?? existing)!} />}
      {!published && <form className="mt-3 space-y-3" onSubmit={(event) => { event.preventDefault(); void publish(); }}>
        <label className="block space-y-1 text-sm">{t('ide.review.team.repo')}
          <input required autoFocus className={inputClass} value={repository} disabled={busy} maxLength={140}
            aria-invalid={!!repository && !validRepository} placeholder="owner/repository" onChange={(e) => setRepository(e.target.value)} />
        </label>
        <label className="block space-y-1 text-sm">{t('ide.review.team.origin')}
          <input type="url" className={inputClass} value={origin} disabled={busy} maxLength={512}
            placeholder="https://review.example.com" aria-invalid={invalidOrigin} onChange={(e) => setOrigin(e.target.value)} />
        </label>
        {invalidOrigin && <p role="status" className="text-xs text-amber-300">{t('ide.review.team.badOrigin')}</p>}
        {evidence.lane?.diff && <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" disabled={busy} checked={includeDiff} onChange={(e) => setIncludeDiff(e.target.checked)} />
          {t('ide.review.team.diff')}
        </label>}
        <h3 className="text-sm font-semibold">{t('ide.review.team.snapshot')}</h3>
        <ScrollFade maxHeight={220}><pre className="whitespace-pre-wrap break-words rounded bg-gray-950 p-3 text-xs text-gray-300">{summary}</pre></ScrollFade>
        {tooLarge && <p role="status" className="text-xs text-amber-300">{t('ide.review.team.size')}</p>}
        <button type="submit" className="w-full rounded bg-violet-600 px-3 py-2 text-sm font-medium text-white hover:bg-violet-500 disabled:opacity-50"
          disabled={busy || !validRepository || invalidOrigin || tooLarge}>{busy ? t('ide.review.team.wait') : t('ide.review.team.publish')}</button>
      </form>}
      {error && <p role="alert" className="mt-2 text-sm text-amber-300">{error}</p>}
    </dialog>
  </LayerRoot>;
}

export function TeamReviewButton({ review, getEvidence }: { review: AgentReview; getEvidence: () => TeamReviewEvidence }): React.JSX.Element {
  const { t } = useTranslation();
  const [evidence, setEvidence] = useState<TeamReviewEvidence>();
  return <>
    <button type="button" className="rounded px-1.5 py-1 text-xs font-medium text-violet-200 hover:bg-violet-500/15"
      onPointerDown={(e) => e.stopPropagation()} onClick={(e) => { e.stopPropagation(); setEvidence(getEvidence()); }}>
      {t('ide.review.team.share')}
    </button>
    {evidence && <TeamReviewDialog review={review} evidence={evidence} onClose={() => setEvidence(undefined)} />}
  </>;
}
