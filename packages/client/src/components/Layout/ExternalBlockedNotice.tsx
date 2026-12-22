import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { onExternalBlocked } from '../../transport/remoteAccessSignals.js';

const VISIBLE_MS = 6_000;

/**
 * §4 「집 밖 접속의 경계」 (E) — 막힌 단추를 눌렀을 때 폰 화면이 이유를 말한다. 같은 일이 겹치면 한 장으로 남는다.
 * 부팅 지점(main.tsx)에서 한 번만 마운트한다 — 막히는 단추는 화면 어디에나 있다.
 */
export function ExternalBlockedNotice(): React.ReactElement | null {
  const { t } = useTranslation();
  // 뜬 횟수 — 떠 있는 동안 또 막히면 남은 시간을 처음부터 다시 센다.
  const [shown, setShown] = useState(0);

  useEffect(() => onExternalBlocked(() => setShown((n) => n + 1)), []);
  useEffect(() => {
    if (shown === 0) return;
    const timer = setTimeout(() => setShown(0), VISIBLE_MS);
    return () => clearTimeout(timer);
  }, [shown]);

  if (shown === 0) return null;
  return createPortal(
    <div
      role="status"
      className="fixed left-1/2 top-14 z-toast flex w-max max-w-[min(28rem,calc(100vw-2rem))] -translate-x-1/2 items-start gap-2 rounded-lg border border-amber-600/60 bg-amber-950/95 px-3.5 py-3 shadow-xl"
    >
      <svg className="mt-px h-4 w-4 shrink-0 text-amber-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <rect width="18" height="11" x="3" y="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 10 0v4" />
      </svg>
      <span className="min-w-0 flex-1 text-[13px] leading-snug text-amber-100">{t('common.requestFailed.external')}</span>
      <button
        type="button"
        onClick={() => setShown(0)}
        aria-label={t('common.close')}
        className="-mr-1 -mt-1 shrink-0 rounded p-1 text-amber-300/70 transition-colors hover:bg-amber-900/60 hover:text-amber-100 pointer-coarse:p-2.5"
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          <path d="M18 6 6 18" /><path d="m6 6 12 12" />
        </svg>
      </button>
    </div>,
    document.body,
  );
}
