import { useCallback, useEffect, useRef, useState, type RefObject } from 'react';
import type { Terminal } from '@xterm/xterm';
import { useCommand } from '../../hooks/useCommand.js';
import { useGraphStore } from '../../stores/graphStore.js';
import type { PackagedTerminalApi } from '../../transport/install-packaged-transport.js';
import { getCmdTerminalWatch } from './cmdTerminalWatch.js';
import { attachTerminalEngineSignals, type TerminalEngineAttachment } from './terminalEngineSignals.js';
import { BackgroundScreen, readScreenLines } from './terminalScreen.js';
import type { TerminalStateTracker } from './terminalStateSniffer.js';

interface TerminalEngineInput {
  agentId: string;
  sessionId: string | null;
  termId: string;
  hostRef: RefObject<HTMLElement | null>;
  transport: PackagedTerminalApi | null;
}

export interface TerminalEngine {
  /** 열린 xterm 과 감지기를 잇는다. 돌려준 함수는 `term.dispose()` **전에** 부른다. */
  attach: (term: Terminal, tracker: TerminalStateTracker) => () => void;
  turnMarks: number;
  jumpTurn: (dir: 'prev' | 'next') => boolean;
}

/** 사용자가 이 터미널을 지금 보고 있나 — 창에 초점이 있고 터미널 칸이 화면에 자리를 차지한다. */
function inSight(host: HTMLElement | null): boolean {
  return document.visibilityState === 'visible' && document.hasFocus() && !!host && host.clientWidth > 0 && host.clientHeight > 0;
}

/** §4 (CMD 2차 ⑩~⑫) — 터미널 뷰 하나의 엔진 신호 배선: 제어열 부착 · 뷰가 사라진 뒤의 감지 인계 · 턴 이동 · 본 주의 지우기. */
export function useTerminalEngine({ agentId, sessionId, termId, hostRef, transport }: TerminalEngineInput): TerminalEngine {
  const [turnMarks, setTurnMarks] = useState(0);
  const attachmentRef = useRef<TerminalEngineAttachment | null>(null);

  const attach = useCallback((term: Terminal, tracker: TerminalStateTracker): (() => void) => {
    setTurnMarks(0);
    tracker.readScreen = () => readScreenLines(term);
    tracker.isWaiting = () => !!sessionId && !!useGraphStore.getState().subAgents[agentId]?.find((x) => x.id === sessionId)?.blocked;
    const attachment = attachTerminalEngineSignals(term, {
      engine: tracker.engine,
      reply: (data) => { void transport?.write(termId, data); },
      isViewing: () => inSight(hostRef.current),
      onInput: (data) => tracker.noteInput(data),
      onTurnMarks: setTurnMarks,
    });
    attachmentRef.current = attachment;
    const release = transport ? getCmdTerminalWatch(transport).claim(termId, tracker, () => new BackgroundScreen(term)) : undefined;
    return () => {
      attachment.dispose();
      if (attachmentRef.current === attachment) attachmentRef.current = null;
      release?.();
    };
  }, [agentId, sessionId, termId, transport, hostRef]);

  const jumpTurn = useCallback((dir: 'prev' | 'next') => attachmentRef.current?.jumpTurn(dir) ?? false, []);

  // 이 터미널 안에서 난 키만 받는다(분할하면 같은 처리기가 pane 마다 선다). 표지가 없으면 키는 셸의 것이다.
  const onTurnKey = (dir: 'prev' | 'next') => (e: KeyboardEvent): boolean => {
    const host = hostRef.current;
    if (!host || !(e.target instanceof Node) || !host.contains(e.target) || turnMarks === 0) return false;
    jumpTurn(dir);
    return true;
  };
  useCommand('terminal.prevTurn', onTurnKey('prev'));
  useCommand('terminal.nextTurn', onTurnKey('next'));

  // §4 (CMD 2차 ⑪(C)) — 읽지 않은 주의는 그 탭을 보는 순간 서버가 지운다. 탭은 떠 있는데 다른 창을 보고 있었다면 돌아온 때가 그 순간이다.
  const hasAttention = useGraphStore((s) => !!sessionId && !!s.subAgents[agentId]?.find((x) => x.id === sessionId)?.attention);
  useEffect(() => {
    if (!hasAttention) return;
    const markSeen = (): void => {
      if (!inSight(hostRef.current)) return;
      void Promise.resolve(fetch('/api/cmd-attention-seen', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ termId }),
      })).catch(() => { /* 표시 전용 — 다음에 볼 때 다시 지운다 */ });
    };
    markSeen();
    window.addEventListener('focus', markSeen);
    document.addEventListener('visibilitychange', markSeen);
    return () => {
      window.removeEventListener('focus', markSeen);
      document.removeEventListener('visibilitychange', markSeen);
    };
  }, [hasAttention, termId, hostRef]);

  return { attach, turnMarks, jumpTurn };
}
