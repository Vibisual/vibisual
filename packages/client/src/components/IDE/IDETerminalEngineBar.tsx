import { useTranslation } from 'react-i18next';
import { resolveCmdCliKind, type CmdTerminalProgress } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { cmdBlockedLabel, cmdBlockedText } from '../../utils/cmdSessionSignals.js';
import { SESSION_STATUS_LABEL_KEY, sessionDotClass, sessionRunStateOf } from '../../utils/sessionStatus.js';
import { useTitleWithBinding } from '../Shortcuts/useBindingLabel.js';
import { terminalChipParts } from './ideResponsive.js';

interface IDETerminalEngineBarProps {
  agentId: string;
  sessionId: string | null;
  /** 머리줄이 선 칸의 폭(px, 못 쟀으면 0) — 뷰포트가 아니라 이 폭으로 접는다. */
  width: number;
  /** 이동할 수 있는 턴 표지 수. 0 이면 단추를 그리지 않는다. */
  turnMarks: number;
  onJumpTurn: (dir: 'prev' | 'next') => void;
}

const PROGRESS_TONE: Record<CmdTerminalProgress['tone'], string> = {
  normal: 'text-teal-300',
  error: 'text-red-300',
  paused: 'text-amber-300',
};

/** §4 (CMD 2차 ⑫(B)·(H)) — 터미널 머리줄의 상태 칩과 턴 이동 단추. 값은 전부 서버가 정한 것(`SubAgent`)이라 여기서 판정하지 않는다. */
export function IDETerminalEngineBar({ agentId, sessionId, width, turnMarks, onJumpTurn }: IDETerminalEngineBarProps): React.JSX.Element {
  const { t } = useTranslation();
  const sub = useGraphStore((s) => (sessionId ? s.subAgents[agentId]?.find((x) => x.id === sessionId) : undefined));
  const acked = useGraphStore((s) => !!sessionId && !!s.acknowledgedSubAgents[sessionId]);
  const cliLabel = useGraphStore((s) => resolveCmdCliKind(s.agentConfigs[agentId]?.cliKind).label);
  const prevTitle = useTitleWithBinding(t('ide.terminal.prevTurn'), 'terminal.prevTurn');
  const nextTitle = useTitleWithBinding(t('ide.terminal.nextTurn'), 'terminal.nextTurn');

  const parts = terminalChipParts(width);
  const runState = sub ? sessionRunStateOf(sub, acked) : null;
  const stateLabel = sub?.blocked ? cmdBlockedLabel(t, sub.blockedKind) : runState ? t(SESSION_STATUS_LABEL_KEY[runState]) : null;
  const percent = sub?.progress?.percent;
  const full = [
    sub?.blocked ? cmdBlockedText(t, sub) : stateLabel,
    percent === undefined ? null : t('ide.terminal.progress', { percent }),
    cliLabel,
    sub?.terminalTitle,
  ].filter((x): x is string => !!x).join(' · ');

  return (
    <div className="flex min-w-0 items-center gap-1">
      <span
        title={full}
        aria-label={full}
        className={`flex min-w-0 items-center gap-1.5 rounded border px-1.5 py-0.5 text-[12px] leading-snug ${
          sub?.blocked ? 'border-amber-400/40 text-amber-300' : 'border-gray-700/70 text-gray-400'
        }`}
      >
        {runState && (
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${sessionDotClass(runState, undefined, 0)}${sub?.blocked ? ' ring-2 ring-amber-400/80' : ''}`} />
        )}
        {parts.state && stateLabel && <span className="shrink-0">{stateLabel}</span>}
        {sub?.progress && percent !== undefined && (
          <span className={`shrink-0 tabular-nums ${PROGRESS_TONE[sub.progress.tone]}`}>{percent}%</span>
        )}
        {parts.cli && <span className="shrink-0 text-gray-500">{cliLabel}</span>}
        {parts.title && sub?.terminalTitle && <span className="max-w-[16rem] truncate text-gray-500">{sub.terminalTitle}</span>}
        {/* 좁아서 글자를 다 접었는데 도트도 없으면(메인 탭) 빈 상자가 된다 — 그때는 CLI 이름을 남긴다. */}
        {!runState && !parts.cli && <span className="truncate text-gray-500">{cliLabel}</span>}
      </span>
      {turnMarks > 0 && (
        <>
          <TurnButton label={t('ide.terminal.prevTurn')} title={prevTitle} path="M18 15l-6-6-6 6M6 5h12" onClick={() => onJumpTurn('prev')} />
          <TurnButton label={t('ide.terminal.nextTurn')} title={nextTitle} path="M6 9l6 6 6-6M6 19h12" onClick={() => onJumpTurn('next')} />
        </>
      )}
    </div>
  );
}

function TurnButton({ label, title, path, onClick }: {
  label: string;
  title: string;
  path: string;
  onClick: () => void;
}): React.JSX.Element {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={label}
      className="shrink-0 rounded p-1 text-gray-500 transition-colors hover:bg-gray-700/50 hover:text-teal-200 pointer-coarse:p-2.5"
    >
      <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={path} /></svg>
    </button>
  );
}
