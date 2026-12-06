import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ImportGlyph, InfoGlyph, SpinnerGlyph, UseGlyph } from './skillGlyphs.js';

export type SkillImportAction = 'import' | 'use' | 'why' | 'busy';

/** 가져오기 탭 한 줄의 화면 모형 — 번역·판정은 목록이 끝내고 줄은 그리기만 한다. */
export interface SkillImportRowModel {
  key: string;
  name: string;
  description?: string | undefined;
  /** 이름 색(원본 엔진). */
  accent: string;
  /** 둘째 줄 칩(범위·플러그인). */
  meta: string[];
  /** 가져와도 되지만 확인할 점의 수 — 줄에는 수만, 내용은 자세히에. */
  noteCount: number;
  action: SkillImportAction;
  actionLabel: string;
  /** 줄 단추의 읽어 주는 이름(무엇이 일어나는지). */
  primaryLabel: string;
  /** 자세히에 펼 줄(못 가져오는 이유 또는 확인할 점). */
  details: string[];
  detailsTone: 'amber' | 'gray';
  /** 원본 자리 — 줄에는 적지 않고 자세히에만. */
  path?: string | undefined;
  /** 없으면 줄을 누르면 자세히를 편다(못 가져오는 줄). */
  onPrimary?: (() => void) | undefined;
  disabled?: boolean;
}

const PILL: Record<SkillImportAction, string> = {
  import: 'bg-sky-500/15 text-sky-300 group-hover:bg-sky-500/25',
  use: 'bg-emerald-500/15 text-emerald-300 group-hover:bg-emerald-500/25',
  why: 'bg-gray-700/60 text-gray-400 group-hover:text-gray-200',
  busy: 'bg-sky-500/15 text-sky-300',
};

const PILL_GLYPH: Record<SkillImportAction, React.ReactNode> = {
  import: <ImportGlyph />, use: <UseGlyph />, why: null, busy: <SpinnerGlyph />,
};

/** §5.5 #17-4 ④ — 줄을 누르면 끝난다(가져오기·사용·이유). 오른쪽 알약이 그 동작을 미리 말한다. */
export function IDESkillImportRow({ row }: { row: SkillImportRowModel }): React.JSX.Element {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const hasDetails = row.details.length > 0 || Boolean(row.path);
  const primary = row.onPrimary ?? (() => { setOpen((value) => !value); });
  return (
    <li className="rounded-md transition-colors hover:bg-gray-800/70">
      <div className="group flex items-start">
        <button
          type="button"
          data-import-id={row.key}
          data-import-action={row.action}
          onClick={primary}
          disabled={row.disabled}
          aria-label={row.primaryLabel}
          aria-expanded={row.onPrimary ? undefined : open}
          className="app-nodrag flex min-w-0 flex-1 flex-col gap-0.5 rounded-md px-2 py-1.5 text-left disabled:cursor-not-allowed disabled:opacity-60"
        >
          <span className="flex w-full min-w-0 items-center gap-1.5">
            <span className={`min-w-0 flex-1 truncate font-mono text-[12px] font-semibold ${row.accent}`} title={row.name}>{row.name}</span>
            <span className={`flex flex-shrink-0 items-center gap-1 rounded px-1.5 py-0.5 text-[12px] font-semibold transition-colors ${PILL[row.action]}`}>
              {PILL_GLYPH[row.action]}
              {row.actionLabel}
            </span>
          </span>
          {row.description && <span className="line-clamp-2 text-[12px] leading-snug text-gray-500">{row.description}</span>}
          {(row.meta.length > 0 || row.noteCount > 0) && (
            <span className="flex flex-wrap items-center gap-x-1.5 text-[12px] text-gray-500">
              {row.meta.map((item) => <span key={item}>{item}</span>)}
              {row.noteCount > 0 && <span className="text-amber-300/80">{t('ide.skillImport.notes', { count: row.noteCount })}</span>}
            </span>
          )}
        </button>
        {hasDetails && (
          <button
            type="button"
            onClick={() => { setOpen((value) => !value); }}
            aria-expanded={open}
            title={t('ide.skillImport.details')}
            aria-label={t('ide.skillImport.details')}
            className={`app-nodrag mr-1 mt-1.5 flex h-5 w-5 flex-shrink-0 items-center justify-center rounded transition-opacity hover:bg-gray-700/60 hover:text-gray-200 focus-visible:opacity-100 pointer-coarse:h-8 pointer-coarse:w-8 pointer-coarse:opacity-100 ${open ? 'text-gray-200 opacity-100' : 'text-gray-500 opacity-0 group-hover:opacity-100'}`}
          >
            <InfoGlyph />
          </button>
        )}
      </div>
      {open && hasDetails && (
        <div className="mx-2 mb-1.5 flex flex-col gap-1 rounded border border-gray-700/60 bg-gray-900/70 px-2 py-1.5 text-[12px] leading-snug">
          {row.details.map((line) => (
            <p key={line} className={row.detailsTone === 'amber' ? 'text-amber-300' : 'text-gray-300'}>{line}</p>
          ))}
          {row.path && <p className="break-all text-gray-500">{t('ide.skillImport.source', { path: row.path })}</p>}
        </div>
      )}
    </li>
  );
}
