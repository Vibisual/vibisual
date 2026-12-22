import { HoverTooltip } from '../Layout/HoverTooltip.js';
import { PRESS_RING, pressable } from '../../utils/pressable.js';

interface IDESkillRowProps {
  /** 그 엔진의 호출 글자(`/이름`·`$이름`). */
  token: string;
  /** 출처 색(이름 글자). */
  accent: string;
  description?: string | undefined;
  /** 이름 호버 박스의 둘째 줄. 확인·복사 칸이 열려 있으면 비운다. */
  tooltip?: string | undefined;
  isNew?: boolean;
  newLabel?: string;
  /** 이름 뒤 칩(플러그인 이름·상태). */
  badges?: React.ReactNode;
  /** 오른쪽 손잡이(횟수·별·복사·삭제). */
  actions?: React.ReactNode;
  /** 있으면 설명 대신 그린다(삭제 확인). */
  replaceDescription?: React.ReactNode;
  /** 설명 아래에 붙는 칸(복사 대상). */
  extra?: React.ReactNode;
  onActivate?: () => void;
  title?: string | undefined;
  drag?: Pick<React.LiHTMLAttributes<HTMLLIElement>, 'draggable' | 'onDragStart' | 'onDragOver' | 'onDragEnd'>;
}

/** §5.5 #17-4 ③ — 자기 엔진 스킬 한 줄. Claude·Codex 칸이 같은 모양을 쓴다(호출 글자 + 출처 색 · 칩 · 손잡이 · 설명 2줄). */
export function IDESkillRow({
  token, accent, description, tooltip, isNew = false, newLabel, badges, actions, replaceDescription, extra, onActivate, title, drag,
}: IDESkillRowProps): React.JSX.Element {
  const dragging = drag?.draggable === true;
  return (
    <li
      {...drag}
      onClick={onActivate}
      title={title}
      className={`group relative rounded-md px-2 py-1.5 transition-colors ${dragging ? 'cursor-grab active:cursor-grabbing' : onActivate ? 'cursor-pointer' : ''} ${isNew ? 'bg-amber-500/10 hover:bg-amber-500/20' : 'hover:bg-gray-800/80'}`}
    >
      <div className="flex min-w-0 items-center gap-1.5">
        {isNew && (
          <span title={newLabel} aria-label={newLabel} className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-amber-400" />
        )}
        {/* 사이드바 폭에 이름이 잘리기 쉽다 — 호버하면 풀 네임과 설명을 따로 띄운다(overflow 밖이라 portal).
            부모 li 의 네이티브 title 이 이 박스 위에 겹쳐 뜨지 않게 빈 title 로 누른다. */}
        <HoverTooltip
          press={pressable(onActivate)}
          className={`min-w-0 truncate rounded-sm font-mono text-[12px] font-semibold ${PRESS_RING} ${accent}`}
          label={token}
          labelClassName={`font-mono font-semibold ${accent}`}
          detail={tooltip}
          always
          maxWidth={360}
          title=""
        />
        {badges}
        {actions && <span className="ml-auto flex flex-shrink-0 items-center gap-0.5">{actions}</span>}
      </div>
      {replaceDescription ?? (description ? (
        <p className="mt-0.5 line-clamp-2 text-[12px] leading-snug text-gray-500">{description}</p>
      ) : null)}
      {extra}
    </li>
  );
}
