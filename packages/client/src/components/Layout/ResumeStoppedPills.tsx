import { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { selectEffectiveProject, useGraphStore } from '../../stores/graphStore.js';
import { listStoppedProjects } from './headerAgentCounts.js';

/**
 * §5.5 #17-47 (J) — 한도로 멈춘 세션을 프로젝트마다 한 번에 잇는 알약. 멈춘 것이 없으면 아무것도 그리지 않는다.
 * 걷히는 것은 서버 표식 하나(`SubAgent.usageLimit`)라, 눌러 잇기·`×`·그 세션을 직접 쓰기 중 무엇을 해도 다음 스냅샷에서 줄거나 사라진다.
 */
export const ResumeStoppedPills = memo(function ResumeStoppedPills(): React.JSX.Element | null {
  const { t } = useTranslation();
  const counts = useGraphStore((s) => s.projectAgentCounts);
  const projects = useGraphStore((s) => s.projects);
  const activeProject = useGraphStore((s) => s.activeProject);
  const current = useGraphStore(selectEffectiveProject);
  const [sending, setSending] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);

  const stopped = useMemo(
    () => listStoppedProjects({ counts, projects, current, activeProject }),
    [counts, projects, current, activeProject],
  );

  const resume = useCallback(async (project: string): Promise<void> => {
    setSending(project);
    setFailed(null);
    const ok = await useGraphStore.getState().resumeUsageLimited(project);
    setSending(null);
    if (!ok) setFailed(project);
  }, []);

  if (stopped.length === 0) return null;

  return (
    <>
      {stopped.map(({ name, count, isCurrent }) => {
        const hint = failed === name
          ? t('header.ideWindows.resumeStoppedFailed')
          : t('header.ideWindows.resumeStoppedHint', { project: name, n: count });
        return (
          <span
            key={name}
            className={`inline-flex min-w-0 max-w-full items-center overflow-hidden rounded-full border text-[12px] font-medium normal-case tracking-normal ${
              failed === name
                ? 'border-red-400/40 bg-red-400/10 text-red-200'
                : 'border-orange-400/30 bg-orange-400/10 text-orange-200'
            }`}
          >
            <button
              type="button"
              disabled={sending !== null}
              onClick={() => { void resume(name); }}
              title={hint}
              aria-label={hint}
              className="flex min-w-0 items-center gap-1 py-0.5 pl-2 pr-1 transition-colors hover:bg-orange-400/20 disabled:opacity-50 pointer-coarse:py-1.5"
            >
              <svg className="h-3 w-3 flex-shrink-0" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M6 4l14 8-14 8z" />
              </svg>
              <span className="truncate">{isCurrent ? t('header.ideWindows.resumeStopped') : name}</span>
              <span className="flex-shrink-0 tabular-nums">{count}</span>
            </button>
            <button
              type="button"
              onClick={() => useGraphStore.getState().acknowledgeUsageLimit({ projects: [name] })}
              title={t('header.ideWindows.resumeStoppedDismiss')}
              aria-label={t('header.ideWindows.resumeStoppedDismiss')}
              className="flex flex-shrink-0 items-center self-stretch pl-1 pr-1.5 text-orange-200/60 transition-colors hover:bg-orange-400/20 hover:text-orange-100 pointer-coarse:px-2.5"
            >
              <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M18 6L6 18M6 6l12 12" />
              </svg>
            </button>
          </span>
        );
      })}
    </>
  );
});
