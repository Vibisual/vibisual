/** 답을 기다리는 권한 요청과 질문. */
import { foldPermissionChoice } from '@vibisual/shared';
import { permissionPromptSync, askQuestionPromptSync } from '../../utils/pendingPromptSync.js';
import { restorePendingPrompts } from '../../utils/pendingPrompts.js';
import { API_BASE, postPromptDecision, withoutPromptFailure, promptFailuresStillPending } from './storeRequests.js';
import { type PromptSendError } from '../../utils/pendingPromptSync.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface PromptSlice {
  // §5.3 #12-1 — 권한 승인 요청 스택
  /** 대기 중인 권한 승인 요청 (requestId → PermissionRequest). 여러 개 쌓이면 스택 모달로 표시. */
  pendingPermissions: Record<string, import('@vibisual/shared').PermissionRequest>;
  /** WS permission_request 수신 시 호출 — 스택에 추가 */
  addPendingPermission: (req: import('@vibisual/shared').PermissionRequest) => void;
  /** WS permission_resolved 수신 또는 사용자 응답 후 호출 — 스택에서 제거 */
  removePendingPermission: (requestId: string) => void;
  /** 서버 재연결 시 기존 대기 요청 복구용 */
  setPendingPermissions: (list: import('@vibisual/shared').PermissionRequest[]) => void;
  /**
   * 권한 카드의 답을 보낸다 — POST /api/permission-decide, §5.3 #12-1-B 답 넷(`choice`).
   * 받았으면(또는 이미 풀린 카드면) `true`. 서버가 받지 않았거나 받았는지 모르면 카드가 되돌아오고 `false`.
   */
  respondPermission: (requestId: string, choice: import('@vibisual/shared').PermissionChoice, reason?: string) => Promise<boolean>;
  /** 보내지 못해 되돌아온 권한 카드의 안내와 적어 둔 거절 사유(requestId 별). 카드가 풀리면 함께 지운다. */
  permissionSendFailures: Record<string, { error: PromptSendError; reason?: string }>;

  // §5.3 #12-2 — AskUserQuestion 카드 큐(IDE 인라인)
  /** 대기 중인 AskUserQuestion 요청 (requestId → AskUserQuestionRequest). IDE 안 인라인 카드. */
  pendingAskQuestions: Record<string, import('@vibisual/shared').AskUserQuestionRequest>;
  /** WS ask_user_question 수신 시 호출 — 큐에 추가 */
  addPendingAskQuestion: (req: import('@vibisual/shared').AskUserQuestionRequest) => void;
  /** WS ask_user_question_resolved 수신 또는 사용자 응답 후 호출 — 큐에서 제거 */
  removePendingAskQuestion: (requestId: string) => void;
  /** 서버 재연결 시 대기 요청 복구용 */
  setPendingAskQuestions: (list: import('@vibisual/shared').AskUserQuestionRequest[]) => void;
  /**
   * 사용자 Send 결정 — 서버 POST /api/ask-user-question/decide. answers 는 request.items 와 1:1.
   * 받았으면(또는 이미 풀린 카드면) `true`. 아니면 카드가 고른 답과 함께 되돌아오고 `false`.
   */
  respondAskQuestion: (requestId: string, answers: import('@vibisual/shared').AskUserQuestionAnswer[]) => Promise<boolean>;
  /** 보내지 못해 되돌아온 질문 카드의 안내와 고른 답(requestId 별). 카드가 풀리면 함께 지운다. */
  askQuestionSendFailures: Record<string, { error: PromptSendError; answers: import('@vibisual/shared').AskUserQuestionAnswer[] }>;
}

export const createPromptSlice = (set: SetGraph, get: GetGraph): PromptSlice => ({
  // §5.3 #12-1 — 권한 승인 스택
  pendingPermissions: {},
  permissionSendFailures: {},
  addPendingPermission: (req) => {
    permissionPromptSync.changed(req.requestId);
    if (permissionPromptSync.deciding(req.requestId)) return;
    set((s) => ({ pendingPermissions: { ...s.pendingPermissions, [req.requestId]: req } }));
  },
  removePendingPermission: (requestId) => set((s) => {
    permissionPromptSync.resolved(requestId);
    const permissionSendFailures = withoutPromptFailure(s.permissionSendFailures, requestId);
    if (!(requestId in s.pendingPermissions)) {
      return permissionSendFailures === s.permissionSendFailures ? s : { permissionSendFailures };
    }
    const next = { ...s.pendingPermissions };
    delete next[requestId];
    return { pendingPermissions: next, permissionSendFailures };
  }),
  setPendingPermissions: (list) => set((s) => {
    const pendingPermissions = Object.fromEntries(list.map((r) => [r.requestId, r]));
    return { pendingPermissions, permissionSendFailures: promptFailuresStillPending(s.permissionSendFailures, pendingPermissions) };
  }),
  respondPermission: async (requestId, choice, reason) => {
    const request = get().pendingPermissions[requestId];
    if (!request || permissionPromptSync.deciding(requestId)) return true;
    // 낙관적 제거 — 서버 응답 오면 broadcast 도 removePendingPermission 호출하지만 noop.
    get().removePendingPermission(requestId);
    const decision = permissionPromptSync.decide(requestId);
    // `decision` 도 함께 싣는다 — 답 넷을 모르는 서버는 그 낱말로 한 번짜리를 받는다.
    const outcome = await postPromptDecision(`${API_BASE}/api/permission-decide`, {
      requestId, decision: foldPermissionChoice(choice), choice, reason,
    });
    // settled 가 false 면 그사이 WS 가 이 카드를 풀었다 — 실패였어도 되살리지 않는다. 404 도 이미 풀린 카드다.
    if (!permissionPromptSync.settled(requestId, decision) || outcome === 'accepted' || outcome === 'gone') return true;
    // §5.3 #12-1-B — 받지 않았거나(4xx — "항상" 거절 포함) 받았는지 모르면(5xx·무응답) 카드는 서버에 아직 대기 중일 수 있다.
    //   되돌려 놓지 않으면 사용자는 거절했다고 믿는데 타임아웃 정책(기본 허용)으로 풀린다. 자동 재전송은 하지 않는다.
    set((s) => ({ permissionSendFailures: { ...s.permissionSendFailures, [requestId]: { error: outcome, reason } } }));
    get().addPendingPermission(request);
    // 받았는지 모르면 서버 대기 목록과 대조해 이미 처리된 카드는 다시 걷는다.
    if (outcome === 'unconfirmed') restorePendingPrompts();
    return false;
  },

  // §5.3 #12-2 — AskUserQuestion 카드 큐
  pendingAskQuestions: {},
  askQuestionSendFailures: {},
  addPendingAskQuestion: (req) => {
    askQuestionPromptSync.changed(req.requestId);
    if (askQuestionPromptSync.deciding(req.requestId)) return;
    set((s) => ({ pendingAskQuestions: { ...s.pendingAskQuestions, [req.requestId]: req } }));
  },
  removePendingAskQuestion: (requestId) => set((s) => {
    askQuestionPromptSync.resolved(requestId);
    const askQuestionSendFailures = withoutPromptFailure(s.askQuestionSendFailures, requestId);
    if (!(requestId in s.pendingAskQuestions)) {
      return askQuestionSendFailures === s.askQuestionSendFailures ? s : { askQuestionSendFailures };
    }
    const next = { ...s.pendingAskQuestions };
    delete next[requestId];
    return { pendingAskQuestions: next, askQuestionSendFailures };
  }),
  setPendingAskQuestions: (list) => set((s) => {
    const pendingAskQuestions = Object.fromEntries(list.map((r) => [r.requestId, r]));
    return { pendingAskQuestions, askQuestionSendFailures: promptFailuresStillPending(s.askQuestionSendFailures, pendingAskQuestions) };
  }),
  respondAskQuestion: async (requestId, answers) => {
    const request = get().pendingAskQuestions[requestId];
    if (!request || askQuestionPromptSync.deciding(requestId)) return true;
    get().removePendingAskQuestion(requestId);
    const decision = askQuestionPromptSync.decide(requestId);
    const outcome = await postPromptDecision(`${API_BASE}/api/ask-user-question/decide`, { requestId, answers });
    if (!askQuestionPromptSync.settled(requestId, decision) || outcome === 'accepted' || outcome === 'gone') return true;
    // 권한 카드와 같은 규칙 — 고른 답과 함께 되돌리고, 받았는지 모르면 서버 대기 목록과 대조한다.
    set((s) => ({ askQuestionSendFailures: { ...s.askQuestionSendFailures, [requestId]: { error: outcome, answers } } }));
    get().addPendingAskQuestion(request);
    if (outcome === 'unconfirmed') restorePendingPrompts();
    return false;
  },
});
