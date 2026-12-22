import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useGraphStore } from '../../stores/graphStore.js';
import { cmdAttentionText, cmdBlockedText, cmdBubbleSignature, type CmdBubbleSignal } from '../../utils/cmdSessionSignals.js';

export interface CmdBubbleSignalView {
  blocked: boolean;
  attention: boolean;
  /** 버블 툴팁 한 줄(세션 이름 · 막힌 종류). 알릴 것이 없으면 undefined. */
  title: string | undefined;
}

/** §4 (CMD 2차 ⑪) — 이 버블의 세션들이 막혔거나 읽지 않은 주의가 있나. CMD 버블이 아니면 늘 비어 있다. */
export function useCmdBubbleSignal(agentId: string, isCmd: boolean): CmdBubbleSignalView {
  const { t } = useTranslation();
  const signature = useGraphStore((s) => (isCmd ? cmdBubbleSignature(s.subAgents[agentId]) : ''));
  const labels = useGraphStore((s) => s.subAgentLabels);
  return useMemo(() => {
    if (!signature) return { blocked: false, attention: false, title: undefined };
    const { blocked, attention } = JSON.parse(signature) as CmdBubbleSignal;
    const nameOf = (sub: { id: string; label: string }): string => labels[sub.id] ?? sub.label;
    const title = blocked
      ? `${nameOf(blocked)} · ${cmdBlockedText(t, blocked)}`
      : attention && `${nameOf(attention)} · ${cmdAttentionText(t, attention.attention)}`;
    return { blocked: !!blocked, attention: !!attention, title };
  }, [signature, labels, t]);
}

interface CmdBubbleSignalMarksProps {
  signal: CmdBubbleSignalView;
  /** 버블 글자 배율 — 점 크기가 버블을 따라간다. */
  scale: number;
}

/** 막힘 = 탭 도트와 같은 앰버 링, 읽지 않은 주의 = 왼쪽 아래 점 하나. 손짓은 본체로 통과시킨다(설명은 본체의 `title`). */
export function CmdBubbleSignalMarks({ signal, scale }: CmdBubbleSignalMarksProps): React.JSX.Element | null {
  if (!signal.blocked && !signal.attention) return null;
  const dot = Math.max(8, Math.round(11 * scale));
  return (
    <>
      {signal.blocked && (
        <span
          role="img"
          aria-label={signal.title}
          className="pointer-events-none absolute -inset-[4px] z-[13] rounded-full ring-2 ring-amber-400/80"
        />
      )}
      {signal.attention && (
        <span
          role="img"
          aria-label={signal.title}
          className="pointer-events-none absolute bottom-[14%] left-[14%] z-20 -translate-x-1/2 translate-y-1/2 rounded-full bg-cyan-300 ring-2 ring-gray-950"
          style={{ width: dot, height: dot }}
        />
      )}
    </>
  );
}
