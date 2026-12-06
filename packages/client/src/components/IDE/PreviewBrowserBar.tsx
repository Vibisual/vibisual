import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { isComposingKeyEvent } from '../../utils/inputComposition.js';

/**
 * PreviewBrowserBar.tsx — §5.5 #17-27 ⑮ (b)·⑱ (j) ③ 파일 페이지 판과 웹 탭이 함께 쓰는 브라우저 줄.
 * 두 판이 따로 그리면 버튼 순서·[AI 조작] 자리가 어긋난다 — 줄은 여기 한 벌이고, 판마다 다른 것은 값으로만 넘긴다.
 */

function BarButton({ onClick, title, disabled, children }: {
  onClick: () => void;
  title: string;
  disabled?: boolean;
  children: React.ReactNode;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={title}
      className="flex-shrink-0 rounded p-0.5 text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-200 disabled:pointer-events-none disabled:opacity-25"
    >
      {children}
    </button>
  );
}

const ICON = 'h-3.5 w-3.5';

export interface PreviewBrowserBarProps {
  canBack: boolean;
  canForward: boolean;
  onBack: () => void;
  onForward: () => void;
  onReload: () => void;
  reloadDisabled?: boolean;
  /** [처음으로] — 파일 판만(열었던 파일로). 없으면 자리째 빠진다. */
  onHome?: { title: string; run: () => void };
  /** 주소 칸에 보이는 글. */
  address: string;
  /** 주소 칸 풍선(전체 주소). */
  addressTitle: string;
  /** 주소를 고쳐 Enter — 있으면 칸을 고칠 수 있다. 돌려준 값이 false 면 잘못된 주소로 칠한다. */
  onSubmitAddress?: (text: string) => boolean;
  /** ⑮ (i) [AI 조작] — 이 판이 조작될 수 있을 때만. */
  agentControl?: { on: boolean; acting: boolean; onToggle: () => void };
  onOpenExternal: () => void;
}

export function PreviewBrowserBar(props: PreviewBrowserBarProps): React.JSX.Element {
  const { t } = useTranslation();
  const { address, onSubmitAddress, agentControl } = props;
  const [draft, setDraft] = useState(address);
  const [editing, setEditing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  useEffect(() => { if (!editing) setDraft(address); }, [address, editing]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent<HTMLInputElement>): void => {
    if (isComposingKeyEvent(e.nativeEvent) || !onSubmitAddress) return;
    if (e.key === 'Enter') {
      e.preventDefault();
      const ok = onSubmitAddress(draft);
      setInvalid(!ok);
      if (ok) { setEditing(false); e.currentTarget.blur(); }
    } else if (e.key === 'Escape' && editing) {
      e.preventDefault();
      e.stopPropagation();
      setDraft(address);
      setEditing(false);
      setInvalid(false);
      e.currentTarget.blur();
    }
  }, [onSubmitAddress, draft, editing, address]);

  const toggleLabel = agentControl
    ? t(agentControl.on ? 'ide.editor.html.agentControlOn' : 'ide.editor.html.agentControlOff')
    : '';

  return (
    <div className="flex items-center gap-1 border-b border-gray-800 bg-gray-900/60 px-1.5 py-1">
      <BarButton onClick={props.onBack} disabled={!props.canBack} title={t('ide.editor.html.back')}>
        <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <line x1="19" y1="12" x2="5" y2="12" />
          <polyline points="12 19 5 12 12 5" />
        </svg>
      </BarButton>
      <BarButton onClick={props.onForward} disabled={!props.canForward} title={t('ide.editor.html.forward')}>
        <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <line x1="5" y1="12" x2="19" y2="12" />
          <polyline points="12 5 19 12 12 19" />
        </svg>
      </BarButton>
      <BarButton onClick={props.onReload} disabled={props.reloadDisabled} title={t('ide.editor.html.reload')}>
        <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <path d="M21 12a9 9 0 1 1-2.6-6.4" />
          <polyline points="21 3 21 9 15 9" />
        </svg>
      </BarButton>
      {props.onHome && (
        <BarButton onClick={props.onHome.run} title={props.onHome.title}>
          <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 10.5 12 3l9 7.5" />
            <path d="M5 9.5V20a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V9.5" />
          </svg>
        </BarButton>
      )}

      {/* 주소 칸 — 창이 좁아지면 이 칸만 양보한다(`min-w-0`). 고칠 수 없는 판은 같은 모양의 읽기 전용 칸이다. */}
      <input
        type="text"
        value={onSubmitAddress ? draft : address}
        readOnly={!onSubmitAddress}
        spellCheck={false}
        onChange={(e) => { setDraft(e.target.value); setEditing(true); setInvalid(false); }}
        onFocus={(e) => { if (onSubmitAddress) { setEditing(true); e.currentTarget.select(); } }}
        onBlur={() => { setEditing(false); setInvalid(false); }}
        onKeyDown={handleKeyDown}
        aria-label={t('ide.paneOpener.address.label')}
        title={invalid ? t('ide.paneOpener.address.invalid') : props.addressTitle}
        className={`min-w-0 flex-1 truncate rounded border bg-gray-950/70 px-2 py-0.5 text-[12px] text-gray-400 focus:outline-none ${
          invalid ? 'border-red-500/60' : 'border-gray-800 focus:border-blue-500/60'
        } ${onSubmitAddress ? 'focus:text-gray-200' : 'cursor-default'}`}
      />

      {/* ⑮ (i) [AI 조작] — 켜짐은 색으로, 꺼짐은 빗금으로(⑯ [고정] 과 같은 말투). 에이전트가 만지는 동안 잠깐 빛난다. */}
      {agentControl && (
        <button
          type="button"
          onClick={agentControl.onToggle}
          aria-pressed={agentControl.on}
          title={toggleLabel}
          aria-label={toggleLabel}
          className={`flex-shrink-0 rounded p-0.5 transition-colors hover:bg-gray-800 ${
            agentControl.acting
              ? 'animate-pulse bg-amber-500/20 text-amber-300'
              : agentControl.on ? 'text-sky-400 hover:text-sky-300' : 'text-gray-600 hover:text-gray-300'
          }`}
        >
          <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
            <rect x="4" y="8" width="16" height="12" rx="2" />
            <path d="M12 8V4" />
            <circle cx="12" cy="3" r="1" />
            <line x1="9" y1="13" x2="9" y2="15" />
            <line x1="15" y1="13" x2="15" y2="15" />
            {!agentControl.on && <line x1="3" y1="3" x2="21" y2="21" />}
          </svg>
        </button>
      )}

      <BarButton onClick={props.onOpenExternal} title={t('ide.editor.html.openExternal')}>
        <svg className={ICON} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round">
          <circle cx="12" cy="12" r="9" />
          <path d="M3 12h18M12 3a15 15 0 0 1 0 18a15 15 0 0 1 0-18z" />
        </svg>
      </BarButton>
    </div>
  );
}
