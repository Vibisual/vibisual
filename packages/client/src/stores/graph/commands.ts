/** 명령을 줄에 넣고 빼고 순서를 바꾼다. */
import type { CommandReceipt } from '@vibisual/shared';
import type { BubbleData } from '@vibisual/shared';
import { isReadOnlyHookAgent } from '@vibisual/shared';
import type { OrchestraPreparation } from '@vibisual/shared';
import { orchestraEnginePreparation } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { recordCommandHistory } from '../../components/IDE/commandHistory.js';
import { notifyCommandSubmission } from '../commandSubmission.js';
import { agentIDEPaneKey } from '../detachedIDEFocus.js';
import {
  type AgentSessionInputAttachment,
  type AgentSessionInputDraft,
  MISSING_ATTACHMENT_ERROR,
  agentSessionInputKey,
  scheduleSaveSessionInputDrafts,
  pendingCommandAttachments,
} from './sessionInputs.js';
import { API_BASE } from './storeRequests.js';
import type { QueuedCommand } from '@vibisual/shared';
import type { CommandDispatchMode } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

/** Only the latest send from a pane may select the session assigned by its response. */
const pendingCommandFocus = new Map<string, symbol>();

/** agentId → sessionId (agent.path に格納) */
function findSessionId(agents: BubbleData[], agentId: string): string | null {
  const agent = agents.find((a) => a.id === agentId);
  return agent?.path ?? null;
}

export interface CommandSlice {
  addCommand: (
    agentId: string, text: string, subAgentId?: string | null, attachments?: string[],
    /** §5.13 (R-10) — 명령 한 건의 턴·시간 상한(제작 앱의 '빠른 초안 / 정교하게'). */
    options?: {
      runLimits?: QueuedCommand['runLimits']; executionRequirements?: QueuedCommand['executionRequirements'];
      /** Restore the user's input, not the generated protocol sent to the engine. */
      draftText?: string; draftSessionId?: string | null;
      /** Start after the agent's work already accepted when this request reaches the server. */
      afterAgentWork?: boolean;
      /** §5.1 #2-1 (F) ① — 이 명령이 어느 앱 노드의 작업인가(말풍선이 넣은 노드). 서버가 그 명령 중 쓴 파일에 꼬리표를 단다. */
      appNodeIds?: readonly string[];
      /** §5.1 #2-1 (F) ① — 말풍선에서 이어진 앱을 모두 빼고 보낸다(칩을 다 끈 뜻) — 이 명령 중 쓴 파일은 앱 작업물이 아니다. */
      appNodesOff?: boolean;
    },
  ) => Promise<CommandReceipt | null> | void;
  /** 선택한 엔진의 기존 설치·로그인 창을 연다. 설치/로그인을 자동 실행하지 않는다. */
  prepareOrchestraEngine: (preparation: OrchestraPreparation) => Promise<void>;
  removeCommand: (agentId: string, commandId: string) => void;
  /** §5.3 #9-1 (P) — 옮길 명령과 놓을 자리를 **id** 로 가리킨다(화면과 큐의 자리가 다르다). */
  reorderCommands: (agentId: string, fromId: string, toId: string) => void;
  /** §5.5 #17-18 — 대기 중인 덧말의 처리 방식(대기/합치기/즉시) 변경. */
  setCommandDispatchMode: (agentId: string, commandId: string, mode: CommandDispatchMode) => void;
}

export const createCommandSlice = (set: SetGraph, get: GetGraph): CommandSlice => ({
  prepareOrchestraEngine: async (preparation) => {
    let next: OrchestraPreparation | null = preparation;
    if (preparation.action === 'refresh') {
      // 실행본 탐색을 갱신한 뒤 로그인 판정한다. 병렬이면 설치 전 cli-missing 캐시로 로그인 판정이 먼저 끝날 수 있다.
      if (preparation.engine === 'codex') { await get().refreshCodexSetup(); await get().refreshCodexAuth(); }
      else { await get().refreshClaudeSetup(); await get().refreshClaudeAuth(); }
      next = orchestraEnginePreparation(preparation.engine, get());
    }
    if (!next || next.action === 'refresh') return; // 판정 불가는 로그아웃이 아니다. 입력의 다시 확인 안내를 유지한다.
    const state = get();
    const open = next.engine === 'codex'
      ? next.action === 'setup' ? state.setCodexSetupGate : state.setCodexLoginGate
      : next.action === 'setup' ? state.setSetupGate : state.setLoginGate;
    open({ forced: true, dismissed: false });
  },
  addCommand: (agentId, text, subAgentId, attachments, options) => {
    const sid = findSessionId(get().agents, agentId);
    if (!sid) return Promise.resolve(null);
    // §5.5 #17-29 — 훅 버블은 읽기 전용. 여기가 클라의 **유일한 전송 창구**라, 화면 어딘가에서
    //   손잡이를 지우는 걸 놓쳐도 명령은 나가지 않는다(서버도 같은 술어로 403 — 이중 방어).
    //   판정 원천은 `sid` 를 찾은 것과 같은 `agents` 배열이라 둘이 어긋나지 않는다.
    if (isReadOnlyHookAgent(get().agents.find((a) => a.id === agentId))) return Promise.resolve(null);
    const submittedState = get();
    const submittedPane = agentIDEPaneKey(Object.values(submittedState.ideOverlays),
      submittedState.activeProject ?? submittedState.agentProjects[agentId], agentId);
    const submittedSelection = submittedPane ? submittedState.ideOverlays[submittedPane]?.activeSessionId : undefined;
    const focusRequest = Symbol();
    if (submittedPane) pendingCommandFocus.set(submittedPane, focusRequest);
    const draftSessionId = options?.draftSessionId !== undefined ? options.draftSessionId : subAgentId ?? null;
    const draftText = options?.draftText ?? text;
    const draftKey = agentSessionInputKey(agentId, draftSessionId);
    const submittedAttachments = (attachments ?? []).map((serverPath): AgentSessionInputAttachment =>
      get().agentSessionInputs[draftKey]?.attachments.find((a) => a.serverPath === serverPath)
      // 명령 팝업처럼 draft 밖에서 보낸 첨부도 보관한다. 썸네일은 기존 파일 조회 경로로 다시 읽는다.
      ?? { tempId: `retry:${serverPath}`, previewUrl: '', serverPath, uploading: false });
    const submittedSubExisted = !!draftSessionId && (get().subAgents[agentId] ?? []).some((sub) => sub.id === draftSessionId);
    pendingCommandAttachments.set(focusRequest, attachments ?? []);
    const restoreSubmission = (failure: Pick<AgentSessionInputDraft, 'sendError' | 'sendFailure'>, missingAttachments: readonly string[] = []): boolean => {
      let retained = false;
      set((state) => {
        if (!state.agents.some((a) => a.id === agentId)
          || (submittedSubExisted && !(state.subAgents[agentId] ?? []).some((sub) => sub.id === draftSessionId))) return state;
        retained = true;
        const current = state.agentSessionInputs[draftKey];
        const currentText = current?.text ?? '';
        const restoredText = currentText === draftText || !currentText ? draftText : `${draftText}\n\n${currentText}`;
        const restoredAttachments = [...(current?.attachments ?? [])];
        for (const a of submittedAttachments) {
          if (!restoredAttachments.some((v) => v.serverPath === a.serverPath)) restoredAttachments.push(a);
        }
        // 서버가 사라졌다고 짚은 이미지는 오류로 표시해 남긴다 — 사용자가 빼거나 다시 붙인다(오류 첨부는 다음 전송에서 빠진다).
        const missing = new Set(missingAttachments);
        const markedAttachments = missing.size === 0 ? restoredAttachments : restoredAttachments.map((a) =>
          missing.has(a.serverPath.split(/[/\\]/).pop() ?? '') ? { ...a, uploading: false, error: MISSING_ATTACHMENT_ERROR } : a);
        const attachmentPreviews = { ...state.attachmentPreviews };
        for (const a of submittedAttachments) {
          const basename = a.serverPath.split(/[/\\]/).pop() ?? '';
          if (a.previewUrl && attachmentPreviews[basename] === a.previewUrl) delete attachmentPreviews[basename];
        }
        const agentSessionInputs = { ...state.agentSessionInputs, [draftKey]: {
          text: restoredText, attachments: markedAttachments, ...failure,
        } };
        scheduleSaveSessionInputDrafts(agentSessionInputs);
        return { agentSessionInputs, attachmentPreviews };
      });
      return retained;
    };
    // §5.5 #17-23 — **보낸** 프롬프트를 그 세션의 ↑/↓ 히스토리에 적재(유일한 전송 창구 — 서버 큐를 되읽으면 완료 순간 사라진다).
    // 키는 **사용자가 친 자리**(subAgentId, 메인 탭이면 null) — 서버가 세션을 배정하기 전이다.
    recordCommandHistory(agentId, draftSessionId, draftText);
    notifyCommandSubmission(agentId, subAgentId ?? null);
    // 호출자는 전송 표시를 응답·실패 초안 복원까지 유지할 수 있다. 실행 상태는 서버 스냅샷이 결정한다.
    return (async (): Promise<CommandReceipt | null> => {
      try {
        const r = await fetch(`${API_BASE}/api/commands/${sid}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            text,
            subAgentId: subAgentId ?? null,
            ...(attachments && attachments.length > 0 ? { attachments } : {}),
            ...(options?.runLimits ? { runLimits: options.runLimits } : {}),
            ...(options?.executionRequirements ? { executionRequirements: options.executionRequirements } : {}),
            ...(options?.afterAgentWork ? { afterAgentWork: true } : {}),
            ...(options?.appNodeIds && options.appNodeIds.length > 0
              ? { appNodeIds: [...options.appNodeIds] }
              : options?.appNodesOff ? { appNodesOff: true } : {}),
          }),
        });
        const data = await r.json() as { command?: Partial<CommandReceipt>; error?: string; preparation?: OrchestraPreparation; missing?: unknown };
        if (!r.ok && data?.error === 'orchestra-engine-not-ready' && data.preparation
          && (data.preparation.engine === 'claude' || data.preparation.engine === 'codex')
          && ['setup', 'login', 'refresh'].includes(data.preparation.action)) {
          const preparation = data.preparation;
          const retained = restoreSubmission({ sendError: preparation });
          if (retained) {
            try { await get().prepareOrchestraEngine(preparation); }
            catch { /* 초안과 준비 오류는 보존된다. 입력의 다시 확인 손잡이로 재시도한다. */ }
          }
          return null;
        }
        if (!r.ok && data?.error === 'attachments-missing') {
          const missing = Array.isArray(data.missing) ? data.missing.filter((m): m is string => typeof m === 'string') : [];
          restoreSubmission({ sendFailure: 'attachments-missing' }, missing);
          return null;
        }
        if (!r.ok) {
          restoreSubmission({ sendFailure: data?.error === 'local-images-unsupported' ? 'local-images-unsupported' : 'rejected' });
          return null;
        }
        if (!data?.command || typeof data.command !== 'object'
          || typeof data.command.id !== 'string' || !data.command.id
          || (data.command.subAgentId !== null && (typeof data.command.subAgentId !== 'string' || !data.command.subAgentId))) {
          restoreSubmission({ sendFailure: 'unconfirmed' });
          return null;
        }
        // 서버가 정한 세션으로 자동 전환 — **그 에이전트의 창**에서만(§5.5 #17-6 (H-27) ⑦ — 키 없이면 창 밖에서 보낸 명령이 앱 안 남의 창을 바꾼다).
        // 창이 없어도 한도 정지 확인은 한다(#17-47 ①).
        const sentTo = data.command?.subAgentId;
        if (sentTo) {
          const now = get();
          const own = agentIDEPaneKey(
            Object.values(now.ideOverlays),
            now.activeProject ?? now.agentProjects[agentId],
            agentId,
          );
          // A delayed success must not undo a tab change, target a newly opened pane, or beat a later send.
          if (own && own === submittedPane && pendingCommandFocus.get(own) === focusRequest
            && now.ideOverlays[own]?.activeSessionId === submittedSelection) now.setIDEActiveSession(sentTo, own);
          else now.acknowledgeUsageLimit({ subAgentIds: [sentTo] });
        }
        return { id: data.command.id, subAgentId: data.command.subAgentId };
      } catch {
        // 응답 유실은 서버 미수락의 증거가 아니다. 입력만 돌려주고 자동 재전송은 하지 않는다.
        // 사용자 정의 transport의 동기 throw도 입력창이 비운 뒤에 복원한다.
        await Promise.resolve();
        restoreSubmission({ sendFailure: 'unconfirmed' });
        return null;
      }
      finally {
        pendingCommandAttachments.delete(focusRequest);
        if (submittedPane && pendingCommandFocus.get(submittedPane) === focusRequest) pendingCommandFocus.delete(submittedPane);
      }
    })();
  },
  removeCommand: (agentId, commandId) => {
    const sid = findSessionId(get().agents, agentId);
    if (!sid) return;
    void requestNotify(`${API_BASE}/api/commands/${sid}/${commandId}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
  setCommandDispatchMode: (agentId, commandId, mode) => {
    const sid = findSessionId(get().agents, agentId);
    if (!sid) return;
    // 서버가 SSOT — 성공하면 broadcast 로 돌아온 스냅샷이 칩을 갱신한다(낙관 반영 없음:
    // 즉시(immediate)는 서버가 실제로 끊었는지까지 판정하므로 화면이 앞서가면 거짓이 된다).
    void requestNotify(`${API_BASE}/api/commands/${sid}/${commandId}/mode`, 'PATCH', { dispatchMode: mode });
  },
  reorderCommands: (agentId, fromId, toId) => {
    const sid = findSessionId(get().agents, agentId);
    if (!sid) return;
    void requestNotify(`${API_BASE}/api/commands/${sid}/reorder`, 'PUT', { fromId, toId });
  },
});
