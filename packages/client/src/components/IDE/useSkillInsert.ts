import { useCallback } from 'react';
import { agentSessionInputKey, useGraphStore } from '../../stores/graphStore.js';
import { getTerminalTransport } from '../../transport/terminalTransport.js';
import { useIDEPaneValue } from './idePane.js';
import { autosizeInput } from './inputAutosize.js';

/**
 * §5.5 #17-4 ③ — 스킬 호출문을 지금 세션 입력에 넣는다(두 엔진 칸 공용). 초안이 있으면 그 위 줄에 붙인다.
 * CMD 는 PTY 에 직접 치고 줄바꿈은 보내지 않는다 — 보낼지는 사용자가 Enter 로 정한다.
 * `format` 은 모듈 함수로 넘긴다(렌더마다 새 함수면 콜백이 매번 바뀐다).
 */
export function useSkillInsert(agentId: string | null, format: (name: string) => string): (name: string) => void {
  const activeSessionId = useIDEPaneValue((o) => o.activeSessionId);
  const executionMode = useGraphStore((s) => (agentId ? s.agentConfigs[agentId]?.executionMode : undefined));
  const setAgentSessionInputText = useGraphStore((s) => s.setAgentSessionInputText);
  return useCallback((name: string) => {
    if (!agentId) return;
    const insert = format(name);
    if (executionMode === 'interactive-terminal') {
      // 데스크톱 IPC·모바일 /ws 를 한 길로 — `window.api` 만 보면 모바일에서 PTY 대신 초안에 들어간다.
      void getTerminalTransport()?.write(`term:${agentId}:${activeSessionId ?? 'main'}`, insert).catch(() => {});
      return;
    }
    const existing = useGraphStore.getState().agentSessionInputs[agentSessionInputKey(agentId, activeSessionId)]?.text ?? '';
    setAgentSessionInputText(agentId, activeSessionId, existing.length > 0 ? `${insert}\n${existing}` : insert);
    requestAnimationFrame(() => {
      const ta = document.querySelector<HTMLTextAreaElement>(
        `textarea[data-ide-input="${agentId}"][data-ide-input-session="${activeSessionId ?? ''}"]`,
      );
      if (!ta) return;
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
      // 인라인 height 를 직접 만지면 field-sizing 자동 확장이 리마운트 전까지 죽는다.
      autosizeInput(ta);
    });
  }, [agentId, activeSessionId, executionMode, format, setAgentSessionInputText]);
}
