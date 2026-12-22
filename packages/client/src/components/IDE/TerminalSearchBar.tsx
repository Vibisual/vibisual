import { forwardRef } from 'react';
import { useTranslation } from 'react-i18next';
import { isComposingKeyEvent } from '../../utils/inputComposition.js';
import {
  isUsableSearchQuery,
  searchCountText,
  type TerminalSearchFlag,
  type TerminalSearchFlags,
  type TerminalSearchResult,
} from './terminalSearch.js';

interface TerminalSearchBarProps {
  query: string;
  flags: TerminalSearchFlags;
  result: TerminalSearchResult | null;
  onQuery: (query: string) => void;
  onToggle: (flag: TerminalSearchFlag) => void;
  onNext: () => void;
  onPrev: () => void;
  onClose: () => void;
}

const BUTTON = 'flex-shrink-0 rounded p-0.5 text-gray-400 transition-colors hover:bg-gray-700/60 hover:text-gray-100 pointer-coarse:p-2.5';

/** 토글 글리프 — 편집기들이 쓰는 표기(Aa · 낱말 밑줄 · .*)를 stroke 로 그린다. */
const FLAG_GLYPHS: ReadonlyArray<{ flag: TerminalSearchFlag; labelKey: string; paths: readonly string[] }> = [
  { flag: 'caseSensitive', labelKey: 'ide.editor.find.matchCase', paths: ['M3 17l4-10 4 10', 'M4.4 13.5h5.2', 'M21 17v-6', 'M21 14a3 3 0 1 1-6 0 3 3 0 0 1 6 0z'] },
  { flag: 'wholeWord', labelKey: 'ide.editor.find.wholeWord', paths: ['M3 16v3h18v-3', 'M6 14V9', 'M18 14V9', 'M10 5v9', 'M10 11.5a2.5 2.5 0 1 1 5 0 2.5 2.5 0 0 1-5 0z'] },
  { flag: 'regex', labelKey: 'ide.editor.find.regex', paths: ['M15 4v9', 'M11 6.3l8 4.4', 'M19 6.3l-8 4.4', 'M6 18h.01'] },
];

/** §4 (CMD ⑫ C) — 터미널 안 검색 막대. 좁은 칸(분할·폰)에서는 줄을 바꾼다(`flex-wrap`) — 칸 밖으로 나가지 않는다. */
export const TerminalSearchBar = forwardRef<HTMLInputElement, TerminalSearchBarProps>(function TerminalSearchBar(
  { query, flags, result, onQuery, onToggle, onNext, onPrev, onClose }, ref,
) {
  const { t } = useTranslation();
  const invalid = query.length > 0 && !isUsableSearchQuery(query, flags);
  const count = invalid ? t('ide.editor.find.invalidRegex') : query ? searchCountText(result) : '';
  return (
    <div className="absolute right-2 top-2 z-20 flex max-w-[calc(100%-1rem)] flex-wrap items-center gap-1 rounded-md border border-gray-700 bg-vb-terminal-panel/95 px-1.5 py-1 shadow-xl backdrop-blur">
      <svg className="h-3.5 w-3.5 shrink-0 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="11" cy="11" r="7" /><line x1="21" y1="21" x2="16.65" y2="16.65" /></svg>
      <input
        ref={ref}
        value={query}
        onChange={(e) => onQuery(e.target.value)}
        onKeyDown={(e) => {
          if (isComposingKeyEvent(e.nativeEvent)) return;
          if (e.key === 'Enter') { e.preventDefault(); if (e.shiftKey) onPrev(); else onNext(); }
          else if (e.key === 'Escape') { e.preventDefault(); onClose(); }
        }}
        placeholder={t('ide.terminal.findPlaceholder')}
        aria-label={t('ide.terminal.findPlaceholder')}
        aria-invalid={invalid}
        className="w-44 min-w-0 flex-1 bg-transparent text-[12px] text-gray-100 placeholder:text-gray-600 focus:outline-none"
        spellCheck={false}
      />
      <span aria-live="polite" className={`shrink-0 text-right text-[12px] tabular-nums ${invalid ? 'text-amber-300' : 'text-gray-400'}`}>{count}</span>
      {FLAG_GLYPHS.map(({ flag, labelKey, paths }) => (
        <button
          key={flag}
          type="button"
          onClick={() => onToggle(flag)}
          title={t(labelKey)}
          aria-label={t(labelKey)}
          aria-pressed={flags[flag]}
          className={`${BUTTON} ${flags[flag] ? 'bg-teal-500/20 text-teal-200' : ''}`}
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {paths.map((d) => <path key={d} d={d} />)}
          </svg>
        </button>
      ))}
      <button type="button" onClick={onPrev} title={t('ide.terminal.findPrev')} aria-label={t('ide.terminal.findPrev')} className={BUTTON}>
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M18 15l-6-6-6 6" /></svg>
      </button>
      <button type="button" onClick={onNext} title={t('ide.terminal.findNext')} aria-label={t('ide.terminal.findNext')} className={BUTTON}>
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <button type="button" onClick={onClose} title={t('ide.terminal.findClose')} aria-label={t('ide.terminal.findClose')} className={BUTTON}>
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
      </button>
    </div>
  );
});
