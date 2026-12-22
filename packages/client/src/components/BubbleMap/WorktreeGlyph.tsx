/**
 * §5.7 #26 — 워크트리 글리프: 흐린 본선에서 갈라져 나온 가지가 코드 칸에 닿는다. 직접 그린 획(남의 로고 ❌).
 * 폴더와 윤곽·색이 둘 다 달라야 한다 — 스킨이 본체를 어둡게 칠하면 종류 색 테두리만으로는 폴더와 구분되지 않는다.
 */

interface WorktreeGlyphProps {
  /** 한 변(px). 없으면 `className` 이 크기를 정한다. */
  readonly px?: number;
  /** 가지·칸의 색. 본선은 언제나 `currentColor` 를 흐리게 쓴다. */
  readonly accent?: string;
  readonly className?: string;
}

export function WorktreeGlyph({ px, accent = 'currentColor', className = '' }: WorktreeGlyphProps): React.JSX.Element {
  return (
    <svg
      data-worktree-glyph
      width={px}
      height={px}
      viewBox="0 0 24 24"
      fill="none"
      stroke={accent}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className={`shrink-0 ${className}`}
    >
      <path d="M4.5 2v20" stroke="currentColor" strokeOpacity={0.55} />
      <path d="M4.5 20c5.5 0 10.5-1 10.5-5.5" />
      <rect x="8.5" y="2.5" width="13.5" height="12" rx="2.4" fill={accent} fillOpacity={0.22} />
      <path d="m13.2 6.2-2 2.3 2 2.3M17.3 6.2l2 2.3-2 2.3" strokeWidth={1.6} />
    </svg>
  );
}
