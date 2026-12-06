/** §5.5 #17-4 — 스킬 칸 글리프(lucide 톤 stroke · `currentColor`). 두 엔진 칸·가져오기 탭이 같은 그림을 쓴다. */

const STROKE = {
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeLinecap: 'round' as const,
  strokeLinejoin: 'round' as const,
  'aria-hidden': true,
};

export function StarGlyph({ filled = false }: { filled?: boolean }): React.JSX.Element {
  return (
    <svg {...STROKE} fill={filled ? 'currentColor' : 'none'} strokeWidth={1.8} className="h-3 w-3">
      <path d="M12 2.5l2.95 5.98 6.6.96-4.77 4.65 1.13 6.57L12 17.52 6.09 20.63l1.13-6.57L2.45 9.44l6.6-.96L12 2.5z" />
    </svg>
  );
}

export function CopyGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={1.8} className="h-3 w-3">
      <rect x="9" y="9" width="12" height="12" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </svg>
  );
}

export function CloseGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={2} className="h-3 w-3">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  );
}

export function InfoGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={1.8} className="h-3.5 w-3.5">
      <circle cx="12" cy="12" r="9" />
      <path d="M12 11v5M12 8h.01" />
    </svg>
  );
}

/** 받기 — 가져오기 알약. */
export function ImportGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={2} className="h-3 w-3">
      <path d="M12 4v11M7 10l5 5 5-5M5 20h14" />
    </svg>
  );
}

/** 넣기 — 이미 가져온 스킬을 입력창에. */
export function UseGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={2} className="h-3 w-3">
      <path d="M20 6 9 17l-5-5" />
    </svg>
  );
}

export function SpinnerGlyph(): React.JSX.Element {
  return (
    <svg {...STROKE} strokeWidth={2} className="h-3 w-3 animate-spin">
      <path d="M21 12a9 9 0 1 1-6.22-8.56" />
    </svg>
  );
}
