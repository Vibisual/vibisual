interface IDESkillIconButtonProps {
  label: string;
  onClick: () => void;
  /** 켜져 있으면 늘 보이고, 아니면 줄에 손을 올렸을 때만 보인다(터치는 늘). */
  pinned?: boolean;
  /** 손잡이 색(호버·켜짐). */
  tone: 'amber' | 'sky' | 'red';
  children: React.ReactNode;
}

const TONE: Record<IDESkillIconButtonProps['tone'], { hover: string; on: string }> = {
  amber: { hover: 'hover:bg-amber-500/20 hover:text-amber-300', on: 'text-amber-400' },
  sky: { hover: 'hover:bg-sky-500/20 hover:text-sky-300', on: 'text-sky-300' },
  red: { hover: 'hover:bg-red-500/20 hover:text-red-300', on: 'text-red-300' },
};

/**
 * §5.5 #17-4 ③ — 스킬 줄 오른쪽의 작은 손잡이(별·복사·삭제). 줄 클릭(삽입)·끌기로 번지지 않게 막는다.
 * 터치에는 호버가 없어 늘 보이고 손가락 크기로 선다. 키보드로 닿으면 보인다.
 */
export function IDESkillIconButton({ label, onClick, pinned = false, tone, children }: IDESkillIconButtonProps): React.JSX.Element {
  const toneClass = TONE[tone];
  return (
    <button
      type="button"
      draggable={false}
      onClick={(e) => { e.stopPropagation(); onClick(); }}
      onMouseDown={(e) => e.stopPropagation()}
      onDragStart={(e) => e.preventDefault()}
      title={label}
      aria-label={label}
      className={`app-nodrag flex h-5 w-5 flex-shrink-0 items-center justify-center rounded transition-opacity focus-visible:opacity-100 pointer-coarse:h-8 pointer-coarse:w-8 pointer-coarse:opacity-100 ${toneClass.hover} ${pinned ? `${toneClass.on} opacity-100` : 'text-gray-500 opacity-0 group-hover:opacity-100'}`}
    >
      {children}
    </button>
  );
}
