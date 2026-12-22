import { useState } from 'react';
import { useTranslation } from 'react-i18next';

interface NoticeCardProps {
  readonly tone: 'error' | 'success' | 'info';
  readonly message: string;
  /** [자세히]로 여닫는 원문. */
  readonly detail?: string | undefined;
  readonly detailOpen?: boolean | undefined;
  /** 오류가 아닌 알림의 아이콘 색 — 앱마다 강조색이 다르다. */
  readonly accentClassName?: string;
  readonly className?: string;
  readonly onDismiss: () => void;
  /** 읽는 동안(가리킴·초점·펼침) 사라지지 않게 붙잡는다. */
  readonly onHold?: (on: boolean) => void;
}

const ICON = 'h-4 w-4 shrink-0';

/** §9 (C) · §5.13 (V) 37-1 — 알림 한 장. 앱 공용 알림과 스튜디오 알림이 같이 쓴다. */
export function NoticeCard({ tone, message, detail, detailOpen = false, accentClassName = 'text-blue-300', className = '', onDismiss, onHold }: NoticeCardProps): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(detailOpen);
  const [touched, setTouched] = useState({ over: false, focused: false });
  const isError = tone === 'error';
  const hold = (next: { over: boolean; focused: boolean; open: boolean }): void => {
    setTouched({ over: next.over, focused: next.focused });
    setOpen(next.open);
    onHold?.(next.over || next.focused || next.open);
  };
  return (
    <div
      className={`pointer-events-auto rounded-lg border bg-vb-raised px-3 py-2 text-[13px] shadow-lg shadow-black/40 ${isError ? 'border-rose-400/40' : 'border-white/10'} ${className}`}
      onPointerEnter={(e) => { if (e.pointerType === 'mouse') hold({ ...touched, open, over: true }); }}
      onPointerLeave={() => hold({ ...touched, open, over: false })}
      onFocus={() => hold({ ...touched, open, focused: true })}
      onBlur={() => hold({ ...touched, open, focused: false })}
    >
      <div className="flex items-start gap-2">
        <svg className={`mt-0.5 ${ICON} ${isError ? 'text-rose-300' : accentClassName}`} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
          {isError ? <><path d="M12 3 2 20h20z" /><path d="M12 10v4" /><path d="M12 17h.01" /></> : <path d="M20 6 9 17l-5-5" />}
        </svg>
        <p className="min-w-0 flex-1 break-words leading-snug text-slate-100">{message}</p>
        {detail ? (
          <button type="button" className="shrink-0 rounded px-1.5 text-[12px] text-slate-400 hover:bg-white/10 hover:text-slate-100 pointer-coarse:py-1.5" aria-expanded={open} onClick={() => hold({ ...touched, open: !open })}>
            {t('common.notice.details')}
          </button>
        ) : null}
        <button type="button" className="shrink-0 rounded p-0.5 text-slate-500 hover:bg-white/10 hover:text-slate-200 pointer-coarse:p-2" aria-label={t('common.close')} onClick={onDismiss}>
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M18 6 6 18" /><path d="m6 6 12 12" />
          </svg>
        </button>
      </div>
      {detail && open ? (
        <pre className="mt-2 max-h-40 overflow-auto whitespace-pre-wrap break-all rounded bg-vb-sunken px-2 py-1.5 text-[12px] text-slate-400">{detail}</pre>
      ) : null}
    </div>
  );
}
