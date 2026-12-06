import { useState } from 'react';

export type SkillGroupTone = 'amber' | 'emerald' | 'sky' | 'purple' | 'gray' | 'rose';

const TONE_DOT: Record<SkillGroupTone, string> = {
  amber: 'bg-amber-400',
  emerald: 'bg-emerald-400',
  sky: 'bg-sky-400',
  purple: 'bg-purple-400',
  gray: 'bg-gray-500',
  rose: 'bg-rose-400',
};

interface IDESkillGroupProps {
  label: string;
  count: number;
  tone: SkillGroupTone;
  defaultOpen?: boolean;
  /** 검색 중에는 접힌 묶음도 편다 — 찾은 줄이 접힌 묶음 안에 숨으면 "없다"로 읽힌다. */
  forceOpen?: boolean;
  /** 펼쳤을 때 머리 아래 한 줄(이 묶음이 무엇인지). */
  note?: string;
  children: React.ReactNode;
}

/** §5.5 #17-4 ② — 스킬 묶음 머리(접기 화살표 · 색 점 · 이름 · 개수). 두 엔진 칸과 가져오기 탭이 같은 모양을 쓴다. */
export function IDESkillGroup({
  label, count, tone, defaultOpen = true, forceOpen = false, note, children,
}: IDESkillGroupProps): React.JSX.Element | null {
  const [open, setOpen] = useState(defaultOpen);
  if (count === 0) return null;
  const shown = open || forceOpen;
  return (
    <section className="flex flex-col gap-0.5">
      <button
        type="button"
        aria-expanded={shown}
        onClick={() => { setOpen(!shown); }}
        className="app-nodrag flex w-full items-center gap-1.5 rounded px-1.5 py-1 text-left text-[12px] font-semibold text-gray-400 transition-colors hover:bg-gray-800/70 hover:text-gray-200"
      >
        <svg
          viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          className={`h-3 w-3 flex-shrink-0 text-gray-500 transition-transform ${shown ? 'rotate-90' : ''}`} aria-hidden
        >
          <path d="m9 18 6-6-6-6" />
        </svg>
        <span className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${TONE_DOT[tone]}`} aria-hidden />
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="flex-shrink-0 font-normal tabular-nums text-gray-500">{count}</span>
      </button>
      {shown && note && <p className="px-2 pb-0.5 text-[12px] leading-snug text-gray-500">{note}</p>}
      {shown && <ul className="flex flex-col gap-0.5">{children}</ul>}
    </section>
  );
}
