import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { LayerRoot } from '../Layout/LayerRoot.js';

const API_BASE = '';

type Phase = 'loading' | 'confirm' | 'running' | 'error' | 'partial';

interface StatusResponse {
  branch: string | null;
  baseBranch: string;
  isMerged: boolean;
  wtPath: string;
  parentPath: string;
  /** §7.10 — 지우면 강제 종료될 것들(서버가 센다). 미리 알리고, 확인되면 망설이지 않는다(안 죽이면 반쯤 지운 폴더가 남는다). */
  running?: { agents: number; terminals: number };
}

export const WorktreeDeleteDialog = memo(function WorktreeDeleteDialog(): React.JSX.Element | null {
  const { t } = useTranslation();
  const target = useGraphStore((s) => s.worktreeDeleteTarget);
  const close = useGraphStore((s) => s.closeWorktreeDelete);
  const [phase, setPhase] = useState<Phase>('loading');
  const [status, setStatus] = useState<StatusResponse | null>(null);
  const [errText, setErrText] = useState<string>('');
  /** 병합이 막힌 것과 지우기가 안 된 것은 할 일이 다르다 — 제목이 가른다. */
  const [errTitle, setErrTitle] = useState<'mergeFailed' | 'deleteFailed'>('deleteFailed');
  const [copied, setCopied] = useState(false);
  /** 잠긴 파일 때문에 반만 지워진 폴더의 잔여 목록. */
  const [leftover, setLeftover] = useState<{ path: string; files: string[] } | null>(null);
  const errRef = useRef<HTMLPreElement>(null);

  useEffect(() => {
    if (!target) { setStatus(null); setPhase('loading'); setErrText(''); setLeftover(null); return; }
    let cancelled = false;
    setPhase('loading');
    fetch(`${API_BASE}/api/worktree/${encodeURIComponent(target.nodeId)}/status`)
      .then(async (r) => {
        if (!r.ok) throw new Error('status fetch failed');
        return r.json() as Promise<StatusResponse>;
      })
      .then((s) => { if (!cancelled) { setStatus(s); setPhase('confirm'); } })
      .catch(() => { if (!cancelled) { setStatus(null); setPhase('confirm'); } });
    return () => { cancelled = true; };
  }, [target]);

  const runDelete = useCallback(async (mergeFirst: boolean) => {
    if (!target) return;
    setPhase('running');
    try {
      const url = `${API_BASE}/api/worktree/${encodeURIComponent(target.nodeId)}${mergeFirst ? '?merge=1' : ''}`;
      const res = await fetch(url, { method: 'DELETE' });
      const body = await res.json().catch(() => ({})) as {
        ok?: boolean; error?: string; stderr?: string; step?: string;
        partial?: boolean; remainingPath?: string; remaining?: string[]; cleanupError?: string;
      };
      if (!res.ok || !body.ok) {
        const message = [
          body.step === 'merge' ? t('panel.worktreeDelete.mergeFailedLine', { branch: status?.branch ?? '' }) : (body.error ?? t('common.requestFailed.failed')),
          '',
          body.stderr ?? '',
        ].join('\n').trim();
        setErrTitle(body.step === 'merge' ? 'mergeFailed' : 'deleteFailed');
        setErrText(message);
        setPhase('error');
        return;
      }
      // 폴더가 일부만 지워졌으면(잠긴 파일) 조용히 닫지 않고 남은 것을 그대로 보여준다.
      if (body.partial && body.remainingPath) {
        setLeftover({ path: body.remainingPath, files: body.remaining ?? [] });
        setErrText([body.remainingPath, '', ...(body.remaining ?? []), body.cleanupError ?? ''].join('\n').trim());
        setPhase('partial');
        return;
      }
      close();
    } catch {
      setErrTitle('deleteFailed');
      setErrText(t('common.requestFailed.offline'));
      setPhase('error');
    }
  }, [target, status, close, t]);

  /** 잠금 파일로 남은 폴더 재삭제 — 버블은 이미 사라져 nodeId 로는 못 찾으므로 경로로 요청한다. */
  const retryCleanup = useCallback(async () => {
    if (!leftover) return;
    setPhase('running');
    try {
      const res = await fetch(`${API_BASE}/api/worktree/cleanup-folder`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: leftover.path }),
      });
      const body = await res.json().catch(() => ({})) as {
        ok?: boolean; error?: string; partial?: boolean; remainingPath?: string; remaining?: string[]; cleanupError?: string;
      };
      if (!res.ok || !body.ok) {
        setErrTitle('deleteFailed');
        setErrText(body.error ?? t('common.requestFailed.failed'));
        setPhase('error');
        return;
      }
      if (body.partial && body.remainingPath) {
        setLeftover({ path: body.remainingPath, files: body.remaining ?? [] });
        setErrText([body.remainingPath, '', ...(body.remaining ?? []), body.cleanupError ?? ''].join('\n').trim());
        setPhase('partial');
        return;
      }
      close();
    } catch {
      setErrTitle('deleteFailed');
      setErrText(t('common.requestFailed.offline'));
      setPhase('error');
    }
  }, [leftover, close, t]);

  const copyErr = useCallback(async () => {
    try { await navigator.clipboard.writeText(errText); setCopied(true); setTimeout(() => setCopied(false), 1500); }
    catch { /* ignore */ }
  }, [errText]);

  useEffect(() => {
    if (!target) return;
    function onKey(e: KeyboardEvent): void {
      if (e.key === 'Escape') close();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [target, close]);

  const backdrop = useBackdropDismiss(close);

  if (!target) return null;

  return (
    <LayerRoot
      modal={{ labelledBy: 'worktree-delete-title' }}
      className="fixed inset-0 z-dialog flex items-center justify-center bg-black/60"
      {...backdrop}
    >
      {/* 하한 22rem(352px)은 360px 폰에서 화면 끝에 닿는다 — 화면 폭에서 여백만큼은 늘 남기고, 낮으면 안에서 구른다. */}
      <div className="max-h-[calc(100dvh-2rem)] w-[clamp(22rem,40vw,32rem)] max-w-[calc(100vw-2rem)] overflow-y-auto rounded-lg border border-gray-700 bg-gray-900 shadow-xl shadow-black/40">
        <div className="border-b border-gray-800 px-5 py-3">
          <div id="worktree-delete-title" className="text-sm font-semibold text-gray-100">{t('panel.worktreeDelete.title')}</div>
          <div className="truncate text-xs text-gray-400">{target.label}</div>
        </div>

        {phase === 'loading' && (
          <div className="px-5 py-6 text-sm text-gray-300">{t('panel.worktreeDelete.checking')}</div>
        )}

        {phase === 'confirm' && (
          <div className="px-5 py-4">
            {status?.branch && status.isMerged && (
              <div className="mb-4 text-sm text-gray-300">
                {t('panel.worktreeDelete.mergedInto', { branch: status.branch, base: status.baseBranch })}
              </div>
            )}
            {status?.branch && !status.isMerged && (
              <div className="mb-4 text-sm text-gray-300">
                {t('panel.worktreeDelete.notMerged', { branch: status.branch, base: status.baseBranch })}
              </div>
            )}
            {!status?.branch && (
              <div className="mb-4 text-sm text-amber-300">
                {t('panel.worktreeDelete.branchUnresolved')}
              </div>
            )}
            {/* §7.10 — 안에서 도는 것이 있을 때만 뜬다. 없는데 늘 떠 있으면 아무도 안 읽는다. */}
            {!!status?.running && (status.running.agents > 0 || status.running.terminals > 0) && (
              <div className="mb-4 flex items-start gap-2 rounded border border-amber-700/50 bg-amber-950/30 px-3 py-2 text-sm text-amber-200">
                <svg
                  className="mt-0.5 h-4 w-4 shrink-0"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d="M12 9v4" />
                  <path d="M12 17h.01" />
                  <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                </svg>
                <div>
                  <div className="font-semibold">{t('panel.worktreeDelete.forceStopTitle')}</div>
                  <div className="mt-0.5 text-amber-300/90">
                    {t('panel.worktreeDelete.forceStopDesc', {
                      terminals: status.running.terminals,
                      agents: status.running.agents,
                    })}
                  </div>
                </div>
              </div>
            )}
            <div className="flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm text-gray-200 hover:bg-gray-700 transition-colors"
              >
                {t('panel.worktreeDelete.cancel')}
              </button>
              {status?.branch && !status.isMerged && (
                <button
                  type="button"
                  onClick={() => { void runDelete(true); }}
                  className="rounded border border-lime-600 bg-lime-700 px-3 py-1.5 text-sm text-white hover:bg-lime-600 transition-colors"
                >
                  {t('panel.worktreeDelete.mergeAndDelete')}
                </button>
              )}
              <button
                type="button"
                onClick={() => { void runDelete(false); }}
                className="rounded border border-red-700 bg-red-800 px-3 py-1.5 text-sm text-white hover:bg-red-700 transition-colors"
              >
                {status?.branch && !status.isMerged ? t('panel.worktreeDelete.deleteAnyway') : t('panel.worktreeDelete.delete')}
              </button>
            </div>
          </div>
        )}

        {phase === 'running' && (
          <div className="px-5 py-6 text-sm text-gray-300">{t('panel.worktreeDelete.working')}</div>
        )}

        {phase === 'partial' && leftover && (
          <div className="px-5 py-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="flex items-center gap-1.5 text-sm font-semibold text-amber-300">
                <svg
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.8"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  className="h-3.5 w-3.5 shrink-0"
                  aria-hidden="true"
                >
                  <path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0Z" />
                  <path d="M12 9v4" />
                  <path d="M12 17h.01" />
                </svg>
                {t('panel.worktreeDelete.partialTitle')}
              </div>
              <button
                type="button"
                onClick={() => { void copyErr(); }}
                className="rounded border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-gray-200 hover:bg-gray-700 transition-colors"
              >
                {copied ? t('panel.worktreeDelete.copied') : t('panel.worktreeDelete.copy')}
              </button>
            </div>
            <div className="mb-2 text-xs text-gray-300">
              {t('panel.worktreeDelete.partialDesc', { files: leftover.files.length, path: leftover.path })}
            </div>
            <pre className="scrollbar-thin max-h-48 overflow-auto rounded border border-gray-800 bg-black/60 p-3 font-mono text-xs text-gray-200 select-text whitespace-pre-wrap break-words">
              {leftover.files.length > 0 ? leftover.files.join('\n') : leftover.path}
            </pre>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm text-gray-200 hover:bg-gray-700 transition-colors"
              >
                {t('panel.worktreeDelete.close')}
              </button>
              <button
                type="button"
                onClick={() => { void retryCleanup(); }}
                className="rounded border border-amber-700 bg-amber-800 px-3 py-1.5 text-sm text-white hover:bg-amber-700 transition-colors"
              >
                {t('panel.worktreeDelete.retryDelete')}
              </button>
            </div>
          </div>
        )}

        {phase === 'error' && (
          <div className="px-5 py-4">
            <div className="mb-2 flex items-center justify-between">
              <div className="text-sm font-semibold text-red-300">{t(`panel.worktreeDelete.${errTitle}`)}</div>
              <button
                type="button"
                onClick={() => { void copyErr(); }}
                className="rounded border border-gray-700 bg-gray-800 px-2 py-1 text-xs text-gray-200 hover:bg-gray-700 transition-colors"
              >
                {copied ? t('panel.worktreeDelete.copied') : t('panel.worktreeDelete.copy')}
              </button>
            </div>
            <pre
              ref={errRef}
              className="scrollbar-thin max-h-64 overflow-auto rounded border border-gray-800 bg-black/60 p-3 font-mono text-xs text-gray-200 select-text whitespace-pre-wrap break-words"
            >
              {errText}
            </pre>
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={close}
                className="rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm text-gray-200 hover:bg-gray-700 transition-colors"
              >
                {t('panel.worktreeDelete.close')}
              </button>
              <button
                type="button"
                onClick={() => { void runDelete(false); }}
                className="rounded border border-red-700 bg-red-800 px-3 py-1.5 text-sm text-white hover:bg-red-700 transition-colors"
              >
                {t('panel.worktreeDelete.deleteAnyway')}
              </button>
            </div>
          </div>
        )}
      </div>
    </LayerRoot>
  );
});
