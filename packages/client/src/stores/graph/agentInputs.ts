/** 입력칸에 치던 글과 첨부. */
import { type AgentSessionInputDraft, agentSessionInputKey, loadSessionInputDrafts, scheduleSaveSessionInputDrafts } from './sessionInputs.js';
import type { AgentSessionInputAttachment } from './sessionInputs.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface AgentInputSlice {
  /** §5.3 #28 — IDE 입력창에 미리 채울 draft(트리거가 넣고 TerminalInput 이 mount/agent 변경 때 consume). 자동 send ❌ — 사용자가 직접 Send 한다. */
  agentInputDrafts: Record<string, string>;
  setAgentInputDraft: (agentId: string, text: string) => void;
  /** TerminalInput 이 hydrate 후 호출 — 동일 텍스트가 다시 prefill 되지 않도록 정리 */
  consumeAgentInputDraft: (agentId: string) => string | undefined;
  /** §5.3 #28 — 세션 스코프 draft(text + attachments). 키는 agentSessionInputKey(agentId, sessionId). */
  agentSessionInputs: Record<string, AgentSessionInputDraft>;
  setAgentSessionInputText: (agentId: string, sessionId: string | null, text: string) => void;
  updateAgentSessionInputAttachments: (
    agentId: string,
    sessionId: string | null,
    updater: (prev: AgentSessionInputAttachment[]) => AgentSessionInputAttachment[],
  ) => void;
  /** 특정 세션 draft 비우기 (제출 후 등). */
  clearAgentSessionInput: (agentId: string, sessionId: string | null) => void;
}

export const createAgentInputSlice = (set: SetGraph, get: GetGraph): AgentInputSlice => ({
  agentInputDrafts: {},
  setAgentInputDraft: (agentId, text) =>
    set((s) => ({ agentInputDrafts: { ...s.agentInputDrafts, [agentId]: text } })),
  consumeAgentInputDraft: (agentId) => {
    const cur = get().agentInputDrafts[agentId];
    if (cur === undefined) return undefined;
    set((s) => {
      const next = { ...s.agentInputDrafts };
      delete next[agentId];
      return { agentInputDrafts: next };
    });
    return cur;
  },
  // 부팅 시 세션별 텍스트와 업로드된 첨부 경로를 함께 복원한다.
  agentSessionInputs: loadSessionInputDrafts(),
  setAgentSessionInputText: (agentId, sessionId, text) =>
    set((s) => {
      const key = agentSessionInputKey(agentId, sessionId);
      const prev = s.agentSessionInputs[key];
      if (prev?.text === text) return s;
      const nextEntry: AgentSessionInputDraft = {
        text,
        attachments: prev?.attachments ?? [],
      };
      const agentSessionInputs = { ...s.agentSessionInputs, [key]: nextEntry };
      scheduleSaveSessionInputDrafts(agentSessionInputs); // v2.x — 키 입력은 in-memory 즉시, 영속화는 debounce
      return { agentSessionInputs };
    }),
  updateAgentSessionInputAttachments: (agentId, sessionId, updater) =>
    set((s) => {
      const key = agentSessionInputKey(agentId, sessionId);
      const prev = s.agentSessionInputs[key];
      const prevAttachments = prev?.attachments ?? [];
      const nextAttachments = updater(prevAttachments);
      if (nextAttachments === prevAttachments) return s;
      const nextEntry: AgentSessionInputDraft = {
        text: prev?.text ?? '',
        attachments: nextAttachments,
      };
      const agentSessionInputs = { ...s.agentSessionInputs, [key]: nextEntry };
      scheduleSaveSessionInputDrafts(agentSessionInputs);
      return { agentSessionInputs };
    }),
  clearAgentSessionInput: (agentId, sessionId) =>
    set((s) => {
      const key = agentSessionInputKey(agentId, sessionId);
      if (!(key in s.agentSessionInputs)) return s;
      const next = { ...s.agentSessionInputs };
      delete next[key];
      scheduleSaveSessionInputDrafts(next); // v2.x — 같은 스케줄러로 last-write-wins(되살아남 방지)
      return { agentSessionInputs: next };
    }),
});
