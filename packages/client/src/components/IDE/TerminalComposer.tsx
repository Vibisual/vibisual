import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CMD_COMPOSER_MAX_CHARS } from '@vibisual/shared';
import { runEnterKey } from '../../hooks/useEnterSubmit.js';
import { IME_ENTER_OWNER, isImeConsumedKey } from '../../utils/inputComposition.js';
import { shortcutLabel } from '../../utils/platform.js';

/** 닫거나 탭을 옮겨도 쓰던 글이 남는다 — 터미널마다 하나, 앱을 끄면 사라진다. */
const drafts = new Map<string, string>();

interface TerminalComposerProps {
  termId: string;
  /** 입력 줄에 넣는다(Enter ❌). 넣었으면 `true` — 그때만 초안을 비우고 닫는다. */
  onInsert: (text: string) => boolean;
  onClose: () => void;
}

/** §4 (CMD ⑬) — 여러 줄 입력 작성기. 보내는 것은 사람이 터미널에서 Enter 로 한다. */
export function TerminalComposer({ termId, onInsert, onClose }: TerminalComposerProps): React.JSX.Element {
  const { t } = useTranslation();
  const ref = useRef<HTMLTextAreaElement>(null);
  const [text, setText] = useState(() => drafts.get(termId) ?? '');

  useEffect(() => { ref.current?.focus(); }, []);

  const change = useCallback((next: string): void => {
    setText(next);
    if (next) drafts.set(termId, next);
    else drafts.delete(termId);
  }, [termId]);

  /** `live` 는 state 가 아니라 입력칸의 값이다 — 조합이 막 끝난 글자는 거기에 먼저 있다. */
  const insert = useCallback((live: string): void => {
    if (!onInsert(live)) return;
    drafts.delete(termId);
    onClose();
  }, [onInsert, onClose, termId]);

  return (
    <div className="absolute inset-x-2 bottom-2 z-20 flex max-h-[calc(100%-1rem)] flex-col gap-2 rounded-md border border-gray-700 bg-vb-terminal-panel/95 p-2 shadow-xl backdrop-blur">
      <textarea
        {...IME_ENTER_OWNER}
        ref={ref}
        value={text}
        maxLength={CMD_COMPOSER_MAX_CHARS}
        rows={6}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          // 맨 Enter 는 언제나 줄바꿈이다. 조합 중인 키는 입력기의 것이라 건드리지 않는다.
          if (runEnterKey(e, insert, 'chord') || isImeConsumedKey(e.nativeEvent)) return;
          if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); }
        }}
        placeholder={t('ide.terminal.composerPlaceholder')}
        aria-label={t('ide.terminal.composer')}
        className="scrollbar-thin min-h-0 w-full flex-1 resize-none rounded bg-transparent px-1.5 py-1 text-[13px] leading-relaxed text-gray-100 placeholder:text-gray-600 focus:outline-none"
        spellCheck={false}
      />
      <div className="flex shrink-0 flex-wrap items-center justify-end gap-2">
        <span className="min-w-0 flex-1 text-[12px] text-gray-500">{t('ide.terminal.composerHint', { shortcut: shortcutLabel('Ctrl+Enter') })}</span>
        <button type="button" onClick={onClose} className="rounded border border-gray-700 px-3 py-1.5 text-[12px] text-gray-300 transition-colors hover:bg-gray-800 pointer-coarse:py-2.5">
          {t('common.cancel')}
        </button>
        <button
          type="button"
          onClick={() => insert(ref.current?.value ?? text)}
          disabled={!text.trim()}
          className="rounded bg-teal-600 px-3 py-1.5 text-[12px] font-semibold text-white transition-colors hover:bg-teal-500 disabled:cursor-not-allowed disabled:bg-gray-700 disabled:text-gray-400 pointer-coarse:py-2.5"
        >
          {t('ide.terminal.composerInsert')}
        </button>
      </div>
    </div>
  );
}
