// §7.23 ⑤ 장부 갈피의 손잡이 글리프 — lucide 톤 stroke SVG(이모지 ❌). 색은 부모 `text-*` 가 정한다.

interface IconProps {
  className?: string;
}

function Svg({ className, children }: IconProps & { children: React.ReactNode }): React.JSX.Element {
  return (
    <svg className={className ?? 'h-3.5 w-3.5'} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {children}
    </svg>
  );
}

export function PencilIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M12 20h9" /><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z" /></Svg>;
}

export function TrashIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M3 6h18" /><path d="M8 6V4h8v2" /><path d="M19 6l-1 14H6L5 6" /></Svg>;
}

export function PinIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M12 17v5" /><path d="M9 10.8V4h6v6.8l3 3.2H6Z" /></Svg>;
}

export function RestoreIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M3 12a9 9 0 1 0 3-6.7L3 8" /><path d="M3 3v5h5" /></Svg>;
}

export function PlusIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M12 5v14" /><path d="M5 12h14" /></Svg>;
}

export function ChevronIcon({ open, className }: IconProps & { open: boolean }): React.JSX.Element {
  return (
    <Svg className={`${className ?? 'h-3.5 w-3.5'} transition-transform ${open ? 'rotate-90' : ''}`}>
      <path d="m9 18 6-6-6-6" />
    </Svg>
  );
}

export function SlidersIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M4 21v-7" /><path d="M4 10V3" /><path d="M12 21v-9" /><path d="M12 8V3" /><path d="M20 21v-5" /><path d="M20 12V3" /><path d="M2 14h4" /><path d="M10 8h4" /><path d="M18 16h4" /></Svg>;
}

/** 대화 파일을 갈아탄 자리 — 두 문서 사이 화살표. */
export function FileSwitchIcon(p: IconProps): React.JSX.Element {
  return <Svg {...p}><path d="M14 3H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h4" /><path d="M14 3v5h5" /><path d="M19 8v3" /><path d="M14 17h7" /><path d="m18 14 3 3-3 3" /></Svg>;
}
