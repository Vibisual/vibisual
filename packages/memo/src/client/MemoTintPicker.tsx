import { useState, type JSX } from 'react';
import type { MemoContextMenuItem } from '../host.js';
import { MEMO_TINTS, TINT_BG, TINT_TEXT, type MemoTint, type TintPaint } from '../tints.js';
import { titled } from './shortcutTitle.js';
import type { MemoClientHost } from '../host.js';
import { useLastTint } from './tintMemory.js';
import type { MemoText } from './ui.js';

const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-blue-400';

/** 색 견본 — 글자 색은 그 색의 「A」, 배경 색은 그 바탕 위의 「A」. 기본값은 회색 테두리만. */
export function TintSwatch({ color, bg, className = 'h-4 w-4' }: { color?: MemoTint | null; bg?: MemoTint | null; className?: string }): JSX.Element {
  return <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded border border-gray-600 text-[11px] font-semibold leading-none ${className} ${color ? TINT_TEXT[color] : 'text-gray-200'} ${bg ? TINT_BG[bg] : ''}`}>A</span>;
}

const swatchLabel = (tr: MemoText, kind: 'color' | 'bg', tint: MemoTint | null): string =>
  tr(kind === 'color' ? 'tint.textLabel' : 'tint.bgLabel', { name: tr(tint ? `tint.name.${tint}` : 'tint.default') });

/** 도구 줄의 글자 색 단추: 왼쪽은 마지막 색을 바로 걸고, 오른쪽 화살표가 팔레트를 편다(워드·노션과 같은 짝). */
export function MemoTintButton({ tr, host, apply }: { tr: MemoText; host: MemoClientHost; apply: (paint: TintPaint) => void }): JSX.Element {
  const [open, setOpen] = useState(false);
  const last = useLastTint();
  const pick = (paint: TintPaint): void => { setOpen(false); apply(paint); };
  // 단추를 눌러도 본문 선택이 풀리지 않게 누름의 기본 동작(포커스 이동)을 막는다.
  const keep = (event: { preventDefault: () => void }): void => event.preventDefault();
  return <div className="relative flex items-center"
    onBlur={event => { if (!event.relatedTarget || !event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => { if (event.key === 'Escape' && open) { event.stopPropagation(); setOpen(false); } }}>
    <button type="button" onMouseDown={keep} onClick={() => apply(last)} title={titled(tr, host, tr('tint.apply'), 'Ctrl+Shift+H')} aria-label={tr('tint.apply')}
      className={`flex h-8 w-7 items-center justify-center rounded-l-lg text-gray-400 transition-colors hover:bg-gray-800 hover:text-gray-100 pointer-coarse:h-10 ${FOCUS}`}>
      <TintSwatch color={last.color ?? null} bg={last.bg ?? null} />
    </button>
    <button type="button" onMouseDown={keep} onClick={() => setOpen(value => !value)} aria-label={tr('tint.open')} title={tr('tint.open')} aria-expanded={open}
      className={`flex h-8 w-4 items-center justify-center rounded-r-lg transition-colors pointer-coarse:h-10 ${open ? 'bg-blue-500/15 text-blue-300' : 'text-gray-500 hover:bg-gray-800 hover:text-gray-100'} ${FOCUS}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="h-3 w-3" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
    </button>
    {open && <div className="absolute left-0 top-full z-20 mt-1"><MemoTintPalette tr={tr} pick={pick} /></div>}
  </div>;
}

/** 팔레트: 글자 색 열 칸(기본 + 9색)과 배경 색 열 칸. */
export function MemoTintPalette({ tr, pick }: { tr: MemoText; pick: (paint: TintPaint) => void }): JSX.Element {
  const row = (kind: 'color' | 'bg'): JSX.Element => <div role="group" aria-label={tr(kind === 'color' ? 'tint.text' : 'tint.bg')} className="grid grid-cols-5 gap-1">
    {[null, ...MEMO_TINTS].map(tint => {
      const label = swatchLabel(tr, kind, tint);
      return <button key={tint ?? 'default'} type="button" title={label} aria-label={label}
        onMouseDown={event => event.preventDefault()} onClick={() => pick(kind === 'color' ? { color: tint } : { bg: tint })}
        className={`flex h-7 w-7 items-center justify-center rounded-md hover:bg-gray-800 pointer-coarse:h-9 pointer-coarse:w-9 ${FOCUS}`}>
        <TintSwatch {...(kind === 'color' ? { color: tint } : { bg: tint })} className="h-5 w-5" />
      </button>;
    })}
  </div>;
  return <div className="w-48 rounded-xl border border-gray-700 bg-gray-900 p-2 shadow-xl">
    <p className="mb-1 px-0.5 text-xs text-gray-500">{tr('tint.text')}</p>
    {row('color')}
    <p className="mb-1 mt-2 px-0.5 text-xs text-gray-500">{tr('tint.bg')}</p>
    {row('bg')}
  </div>;
}

/** 우클릭 메뉴의 「글자 색」·「배경 색」 하위 메뉴. */
export function tintMenuItems(tr: MemoText, disabled: boolean, run: (paint: TintPaint) => void, keepOpen: () => void): MemoContextMenuItem[] {
  const items = (kind: 'color' | 'bg'): MemoContextMenuItem[] => [null, ...MEMO_TINTS].map(tint => ({
    id: `${kind}-${tint ?? 'default'}`, label: tr(tint ? `tint.name.${tint}` : 'tint.default'),
    icon: <TintSwatch {...(kind === 'color' ? { color: tint } : { bg: tint })} />,
    onClick: () => run(kind === 'color' ? { color: tint } : { bg: tint }),
  }));
  return [
    { id: 'text-color', label: tr('tint.text'), icon: <TintSwatch color="red" />, children: items('color'), disabled, onClick: keepOpen },
    { id: 'bg-color', label: tr('tint.bg'), icon: <TintSwatch bg="yellow" />, children: items('bg'), disabled, onClick: keepOpen },
  ];
}
