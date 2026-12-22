import type { ReactNode } from 'react';

/** §5.4 #43 (G) — 팔레트 한 줄: 아이콘 · 이름 · 설명 한 줄 · 켜짐 표시 · 오른쪽 단축키. 흐린 줄은 누를 수 없다. 강조 색은 판 뿌리의 `--palette-accent`. */
export interface PaletteRowView {
  readonly id: string;
  readonly icon: ReactNode;
  readonly name: string;
  readonly detail?: string | undefined;
  readonly hint?: string | undefined;
  /** 화면 표기를 끝낸 단축키(`shortcutLabel()`). */
  readonly keys?: string | null | undefined;
  readonly enabled: boolean;
  /** 켜져 있을 때의 이름(「켜짐」). 없으면 표시하지 않는다. */
  readonly checkedLabel?: string | undefined;
  /** 지금 고른 항목일 때의 이름(「현재」). */
  readonly currentLabel?: string | undefined;
  /** 고르면 목록이 한 번 더 열린다. */
  readonly more?: boolean | undefined;
  /** 이 줄 위에 세울 묶음 이름. */
  readonly heading?: string | null | undefined;
}

interface PaletteRowProps {
  readonly row: PaletteRowView;
  readonly optionId: string;
  readonly active: boolean;
  readonly onHover: () => void;
  readonly onRun: () => void;
}

const ICON = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.75, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

export function PaletteRow({ row, optionId, active, onHover, onRun }: PaletteRowProps): React.JSX.Element {
  return (
    <li id={optionId} role="option" aria-selected={active} aria-disabled={!row.enabled}
      onMouseMove={row.enabled ? onHover : undefined}
      // 누르는 순간 검색 칸의 초점을 뺏기지 않게(줄은 초점을 받지 않는다 — 키는 검색 칸이 받는다).
      onMouseDown={(e) => e.preventDefault()}
      onClick={row.enabled ? onRun : undefined}
      className={`flex items-center gap-2.5 rounded-md px-2.5 py-1.5 pointer-coarse:py-3 ${row.enabled ? 'cursor-pointer text-slate-200' : 'cursor-default text-slate-500 opacity-60'} ${active ? 'bg-white/10 ring-1 ring-[var(--palette-accent)]' : ''}`}>
      {row.icon ? <span className="flex h-4 w-4 shrink-0 items-center justify-center text-slate-400">{row.icon}</span> : null}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-medium">{row.name}</span>
          {row.currentLabel ? <span className="shrink-0 text-[12px] text-slate-500">{row.currentLabel}</span> : null}
        </span>
        {row.detail ? <span className="block truncate text-[12px] text-slate-500">{row.detail}</span> : null}
      </span>
      {row.checkedLabel ? (
        <span className="flex shrink-0 items-center text-[var(--palette-accent)]" aria-label={row.checkedLabel} title={row.checkedLabel}>
          <svg className="h-3.5 w-3.5" {...ICON}><path d="M20 6 9 17l-5-5" /></svg>
        </span>
      ) : null}
      {row.hint ? <span className="shrink-0 text-[12px] tabular-nums text-slate-500">{row.hint}</span> : null}
      {row.keys ? <kbd className="shrink-0 rounded border border-white/10 px-1.5 py-0.5 font-sans text-[12px] tabular-nums text-slate-400">{row.keys}</kbd> : null}
      {row.more ? <svg className="h-3.5 w-3.5 shrink-0 text-slate-500" {...ICON}><path d="m9 6 6 6-6 6" /></svg> : null}
    </li>
  );
}
