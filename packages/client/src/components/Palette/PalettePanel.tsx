import { Fragment, useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';

import { shortcutLabel } from '../../utils/platform.js';
import { ScrollFade } from '../ScrollFade.js';
import { firstEnabled, paletteKeyAction } from './paletteModel.js';
import { PaletteRow, type PaletteRowView } from './PaletteRow.js';

/**
 * §5.4 #43 (G) — 검색 칸 + 목록 한 벌. 앱의 명령 찾기와 스튜디오 팔레트가 줄만 만들어 넘긴다.
 * 키는 검색 칸이 다 받고 바깥으로 흘려보내지 않는다(열린 동안 뒤 화면의 단축키는 쉰다).
 */
export interface PaletteTexts {
  readonly title: string;
  readonly placeholder: string;
  readonly back: string;
  /** 맞는 것이 없을 때(검색어를 넣어서). */
  readonly empty: (query: string) => string;
  /** 검색어 없이 고를 것이 하나도 없을 때. */
  readonly nothing: string;
  readonly footer: (keys: { move: string; run: string; close: string }) => string;
}

export interface PalettePanelProps {
  readonly rows: readonly PaletteRowView[];
  readonly query: string;
  readonly onQuery: (query: string) => void;
  /** 2단계면 그 명령의 이름, 1단계면 `null`. */
  readonly step: string | null;
  readonly onBack: () => void;
  readonly onRun: (index: number) => void;
  readonly onClose: () => void;
  /** 여는 키를 다시 눌렀는가(닫는다). */
  readonly isToggleKey?: (e: KeyboardEvent<HTMLInputElement>) => boolean;
  readonly texts: PaletteTexts;
  /** 닫힐 때 초점을 돌려줄 자리 — 열기 전 자리가 사라졌거나 문서 몸이었을 때만. */
  readonly fallbackFocus?: RefObject<HTMLElement | null>;
}

const hasDom = (): boolean => typeof document !== 'undefined';
const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export function PalettePanel(p: PalettePanelProps): React.JSX.Element {
  const listId = useId();
  const optionId = (i: number): string => `${listId}-${i}`;
  const [active, setActive] = useState(-1);
  const composing = useRef(false);
  const inputRef = useRef<HTMLInputElement>(null);
  const { texts, step, query, rows } = p;
  const enabled = rows.map((r) => r.enabled);
  const count = rows.length;

  // 검색어·단계·목록 길이가 바뀌면 첫 실행 가능한 줄로.
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  useEffect(() => { setActive(firstEnabled(enabledRef.current)); }, [query, step, count]);

  // 단계가 바뀌면(줄을 눌러 들어가거나 [뒤로]) 검색 칸이 초점을 이어받는다.
  useEffect(() => { inputRef.current?.focus(); }, [step]);

  const fallbackRef = useRef(p.fallbackFocus);
  fallbackRef.current = p.fallbackFocus;
  useEffect(() => {
    if (!hasDom()) return undefined;
    const before = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // 판이 먼저 떨어져 나가면 닫힐 때 못 찾는다 — 돌려줄 자리를 열 때 적어 둔다.
    const fallback = fallbackRef.current?.current ?? null;
    inputRef.current?.focus();
    return () => {
      const target = before && before.isConnected && before !== document.body ? before : fallback;
      target?.focus({ preventScroll: true });
    };
  }, []);

  useEffect(() => {
    if (hasDom() && active >= 0) document.getElementById(optionId(active))?.scrollIntoView?.({ block: 'nearest' });
  }, [active]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: KeyboardEvent<HTMLInputElement>): void => {
    e.stopPropagation();
    const isComposing = composing.current || e.nativeEvent.isComposing;
    if (!isComposing && p.isToggleKey?.(e)) { e.preventDefault(); p.onClose(); return; }
    if (e.key === 'Tab') { e.preventDefault(); return; }
    const action = paletteKeyAction(e.key, { composing: isComposing, enabled, active, step: step !== null, queryEmpty: query === '' });
    if (action.kind === 'none') return;
    e.preventDefault();
    if (action.kind === 'move') setActive(action.index);
    else if (action.kind === 'run') p.onRun(active);
    else if (action.kind === 'back') p.onBack();
    else p.onClose();
  };

  return (
    <div role="dialog" aria-modal="true" aria-label={texts.title}
      className="flex max-h-[min(34rem,100%)] w-full max-w-xl animate-[vs-pop_140ms_ease-out] flex-col overflow-hidden rounded-xl border border-white/15 bg-vb-raised text-slate-200 shadow-2xl shadow-black/60 box-wide:max-w-2xl box-narrow:max-h-full box-narrow:max-w-none">
      <div className="flex shrink-0 items-center gap-2 border-b border-white/10 px-3">
        {step !== null ? (
          <button type="button" onClick={p.onBack} aria-label={texts.back} title={texts.back}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-white/10 hover:text-slate-100 pointer-coarse:h-10 pointer-coarse:w-10">
            <svg className="h-3.5 w-3.5" {...ICON}><path d="m15 6-6 6 6 6" /></svg>
          </button>
        ) : <svg className="h-4 w-4 shrink-0 text-slate-500" {...ICON}><circle cx="11" cy="11" r="7" /><path d="m20 20-3.6-3.6" /></svg>}
        {step !== null ? <span className="max-w-[40%] shrink-0 truncate rounded-md bg-white/10 px-2 py-0.5 text-[12px] font-semibold text-slate-200">{step}</span> : null}
        <input ref={inputRef} value={query} spellCheck={false} autoComplete="off"
          role="combobox" aria-expanded="true" aria-controls={listId} aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? optionId(active) : undefined}
          aria-label={step ?? texts.title} placeholder={step ?? texts.placeholder}
          onChange={(e) => p.onQuery(e.target.value)}
          onCompositionStart={() => { composing.current = true; }}
          onCompositionEnd={() => { composing.current = false; }}
          onKeyDown={onKeyDown}
          className="h-11 min-w-0 flex-1 bg-transparent text-[14px] text-slate-100 outline-none placeholder:text-slate-500 pointer-coarse:h-12" />
      </div>
      <ScrollFade fill className="min-h-0 flex-1">
        <ul id={listId} role="listbox" aria-label={step ?? texts.title} className="flex flex-col gap-0.5 p-1.5">
          {rows.map((row, i) => (
            <Fragment key={row.id}>
              {row.heading ? <li role="presentation" className="px-2.5 pb-0.5 pt-2 text-[12px] font-semibold text-slate-500">{row.heading}</li> : null}
              <PaletteRow row={row} optionId={optionId(i)} active={i === active} onHover={() => setActive(i)} onRun={() => p.onRun(i)} />
            </Fragment>
          ))}
          {count === 0 ? (
            <li role="presentation" className="px-2.5 py-4 text-center text-[13px] text-slate-500">
              {query.trim() !== '' ? texts.empty(query.trim()) : texts.nothing}
            </li>
          ) : null}
        </ul>
      </ScrollFade>
      <p className="shrink-0 border-t border-white/10 px-3 py-1.5 text-[12px] text-slate-500 pointer-coarse:hidden">
        {texts.footer({ move: `${shortcutLabel('Up')}${shortcutLabel('Down')}`, run: shortcutLabel('Enter'), close: shortcutLabel('Esc') })}
      </p>
    </div>
  );
}
