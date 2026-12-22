/** 스토어 동작 여럿이 함께 쓰는 서버 요청. */
import { type StoreApi } from 'zustand';
import { useDebugSessions, pushBreakpointsToSession } from '../debugSessions.js';
import type { SubAgent, DebugBreakpoint } from '@vibisual/shared';
import { isNoProjectFolderError } from '@vibisual/shared';
import { promptSendOutcome, type PromptSendOutcome } from '../../utils/pendingPromptSync.js';
import { requestJson, requestNotify, requestQuiet, type RequestResult } from '../../utils/apiRequest.js';
import { notifyRequestFailed, type FailureNoticeOptions } from '../../utils/appNotices.js';
import { beginLinkViewHold, carriesHeldFields, linkViewHoldSince, settleLinkViewHold, withHeldFields } from '../linkViewHold.js';
import type { GraphState } from './graphState.js';

export const API_BASE = '';
/**
 * §5.1 #2-1 (B) — 세션 확인(ack)을 서버에도 알린다(안 알리면 턴이 안 닫혀 확인한 명령의 그림이 새 묶음에 들어온다).
 * 새로 확인된 끝난 세션만 보낸다. 닫을지는 서버가 정하고, 실패해도 다음 명령이 닫는다.
 */
export function notifyAgentTurnAck(subAgents: Record<string, SubAgent[]>, subAgentId: string): void {
  let status: SubAgent['status'] | undefined;
  for (const subs of Object.values(subAgents)) {
    const hit = subs.find((s) => s.id === subAgentId);
    if (hit) { status = hit.status; break; }
  }
  if (status !== 'idle' && status !== 'completed' && status !== 'error') return;
  // 조용히 — 탭을 고르면 따라가는 표식이라 사람이 시킨 일이 아니고, 다음 명령이 같은 턴을 닫는다.
  void requestQuiet('/api/agent-turn-ack', 'POST', { subAgentId });
}

/**
 * §5.5 #17-20 ⑩ / #17-27 ⑨ — 중단점 확정: 화면 먼저 → 서버 저장 → 붙은 세션에 주입.
 * `toggleBreakpoint`·`clearBreakpointsInFile` 이 이 한 곳을 쓴다 — 저장 경로가 둘이면 하나는 뒤처진다.
 */
export function commitBreakpoints(
  set: (updater: (s: GraphState) => Partial<GraphState>) => void,
  get: () => GraphState,
  projectName: string,
  next: DebugBreakpoint[],
): void {
  // 화면에 먼저 반영 — 클릭이 서버 왕복만큼 늦게 보이면 "안 눌렸다" 로 느껴진다.
  set((s) => ({ debugBreakpoints: { ...s.debugBreakpoints, [projectName]: next } }));
  // 저장이 안 되면 다음 방송이 원래 값으로 되돌린다 — 왜 사라졌는지는 알림이 말한다.
  void requestNotify('/api/debug/breakpoints', 'PUT', { projectName, breakpoints: next });
  // 붙어 있는 세션에는 **지금 바로** 밀어 넣는다 — 저장만 하면 다음에 붙을 때부터 걸린다.
  const projectPath = get().projects[projectName]?.path;
  for (const session of Object.values(useDebugSessions.getState().sessions)) {
    if (session.status === 'ended') continue;
    if (projectPath && session.projectPath !== projectPath) continue;
    void pushBreakpointsToSession(session.sessionId, next);
  }
}

/**
 * §4 (첫 실행 온보딩) ③ — 만들기 전에 프로젝트 폴더를 확인해, 없으면 보내지 않고 폴더 게이트를 연다
 * (보내면 서버가 `process.cwd()` 로 빈 탭과 루트에 매인 에이전트를 만든다). 진짜 방어는 서버 409(`postCreate`) — 캔버스 밖 경로도 같은 답을 받게.
 */
export function requireProjectFolder(get: () => GraphState): boolean {
  const s = get();
  if (Object.keys(s.projects).length > 0 || Object.keys(s.stubProjects).length > 0) return true;
  s.setProjectGate({ forced: true, dismissed: false, reason: 'create-blocked' });
  return false;
}

/** 생성 REST 공통 전송 — "폴더부터"(409)면 폴더 게이트를 연다(클라 목록은 스냅샷이라 화면 판정을 통과하고도 막힐 수 있다). 그 밖의 실패는 알림이 말한다. */
export async function postCreate(path: string, body: unknown, get: () => GraphState, notice?: FailureNoticeOptions): Promise<RequestResult> {
  const result = await requestJson(`${API_BASE}${path}`, 'POST', body);
  if (result.ok) return result;
  if (isNoProjectFolderError({ error: result.detail })) {
    get().setProjectGate({ forced: true, dismissed: false, reason: 'create-blocked' });
  } else {
    notifyRequestFailed(result, `POST ${path}`, notice);
  }
  return result;
}

/**
 * §5.4 #36 (H) — 에이전트 칸 몇 개를 **화면 먼저** 적고, 누른 칸을 붙든 채 서버에 보낸다. 연결 보기(①·①-1·② — `/link-view`)와
 * 연결된 버블 고정(①-2 — `/link-pin`)이 같은 길을 탄다 — 붙들기 규칙(`linkViewHold.ts`)이 두 벌이 되면 한쪽만 깜빡인다.
 * `want` 는 서버와 같은 모양이다(기본값은 칸을 지운다 — `undefined`). 바꾼 버블만 새 객체.
 */
export function sendHeldAgentFields(
  set: StoreApi<GraphState>['setState'],
  get: StoreApi<GraphState>['getState'],
  agentId: string,
  want: Record<string, unknown>,
  url: string,
  body: unknown,
): void {
  const now = Date.now();
  const since = linkViewHoldSince(get().agentLinkViewHolds, agentId, now);
  set((s) => {
    let changed = false;
    const agents = s.agents.map((a) => {
      if (a.id !== agentId || carriesHeldFields(a, want)) return a;
      changed = true;
      return withHeldFields(a, want);
    });
    const agentLinkViewHolds = beginLinkViewHold(s.agentLinkViewHolds, agentId, want, now);
    return changed ? { agents, agentLinkViewHolds } : { agentLinkViewHolds };
  });
  const settle = (ok: boolean): void => set((s) => {
    const agentLinkViewHolds = settleLinkViewHold(s.agentLinkViewHolds, agentId, since, ok);
    return agentLinkViewHolds === s.agentLinkViewHolds ? s : { agentLinkViewHolds };
  });
  void requestNotify(url, 'PATCH', body).then((sent) => settle(sent.ok));
}

// §9 — 스냅샷 1건은 `set()` 을 36번 부른다(loadSnapshot 1 + apply* 35). zustand 는 호출마다
//   구독자 전원의 선택자를 다시 돌리므로 그 36벌이 통째로 낭비였다(실측 5.01ms → 0.15ms, 33배).
//   `batchStoreNotify()` 로 감싼 구간은 통지가 1회로 접힌다 — 상태는 종전대로 즉시 갱신된다.
/** §5.3 #12-1 · #12-2 — 카드 답 POST. 응답을 못 받으면(통신 실패·응답 유실) status 없이 판정한다. */
export async function postPromptDecision(url: string, body: unknown): Promise<PromptSendOutcome> {
  const sent = await requestJson(url, 'POST', body);
  if (sent.ok) return 'accepted';
  return promptSendOutcome(sent.status === 0 ? null : sent.status);
}

export function withoutPromptFailure<T>(failures: Record<string, T>, requestId: string): Record<string, T> {
  if (!(requestId in failures)) return failures;
  const next = { ...failures };
  delete next[requestId];
  return next;
}

/** 서버 목록으로 갈아끼울 때 사라진 카드의 실패 안내도 걷는다. */
export function promptFailuresStillPending<T>(failures: Record<string, T>, pending: Record<string, unknown>): Record<string, T> {
  const ids = Object.keys(failures);
  if (ids.every((id) => id in pending)) return failures;
  return Object.fromEntries(ids.filter((id) => id in pending).map((id) => [id, failures[id]!]));
}
