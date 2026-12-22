/** 에이전트·워크트리를 만들고, 휴지통에서 되살리거나 지운다. */
import type { BubbleData, AgentConfig } from '@vibisual/shared';
import i18n from '../../i18n/index.js';
import { requestJson, requestNotify } from '../../utils/apiRequest.js';
import { localLlmResponseError, type LocalModelBindingResult } from '../../components/LocalModel/localLlmApi.js';
import { selectEffectiveProject } from './projectSelectors.js';
import { API_BASE, requireProjectFolder, postCreate } from './storeRequests.js';
import type { PipelineType } from '@vibisual/shared';
import type { LocalAssistOptions } from '@vibisual/shared';
import { type RequestResult } from '../../utils/apiRequest.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface AgentCreationSlice {
  /** 휴지통 커스텀 에이전트 복구. */
  restoreTrashedAgent: (sessionId: string) => Promise<void>;
  /** 휴지통 커스텀 에이전트 영구 삭제. */
  purgeTrashedAgent: (sessionId: string) => Promise<void>;
  /** §5.10 — 휴지통 일괄 영구 삭제(배치 1회 = 스냅샷 1회). 확인 팝업을 거친 뒤에만 호출. */
  /** 결과를 돌려준다 — 확인 창이 실패하면 닫지 않고 그 자리에서 까닭을 말한다. */
  purgeTrashedAgents: (sessionIds: string[]) => Promise<RequestResult>;
  /** §5.10 — 휴지통 영구 삭제 확인 팝업 대상([모두 삭제]·Delete 키 공용). null 이면 안 뜬다. */
  trashPurgeTarget: { ids: string[] } | null;
  /** §5.19 (B) — All Model 설치 창. 그 버블에 매인다(좌표 ❌). 엔진 → 모델 → 고르기를 흘려보내고 끝나면 그 버블의 IDE 를 연다. */
  localModelWindow: { agentId: string; error?: string } | null;
  openLocalModelWindow: (agentId: string) => void;
  closeLocalModelWindow: () => void;
  requestTrashPurge: (ids: string[]) => void;
  closeTrashPurge: () => void;
  createCustomAgent: (canvasX: number, canvasY: number) => void;
  /** §4 — CMD(인터랙티브 터미널) 에이전트 생성. 커스텀 에이전트 기반 + executionMode baked. */
  createCmdAgent: (canvasX: number, canvasY: number) => void;
  /** §5.25 (B-1) — Codex CMD 에이전트. `createCmdAgent` 와 같은 엔드포인트에 `cliKind:'codex'` 만 더 싣는다(새 REST ❌). */
  createCodexCmdAgent: (canvasX: number, canvasY: number) => void;
  /** §5.19 (B) — All Model(로컬 LLM) 에이전트. 모델 없이 먼저 놓고, 엔진·모델 준비는 그 버블을 눌렀을 때 판정한다. */
  createLocalAgent: (canvasX: number, canvasY: number) => void;
  /** §5.25 (B) — 코덱스 커스텀 에이전트(All Model 과 같은 엔드포인트, provider 만 다름). 빈 modelId 가 "준비 중"인 정상 상태다. */
  createCodexAgent: (canvasX: number, canvasY: number) => void;
  /** §5.19 (B) — 이 버블의 모델을 정한다(설치 창에서 고르거나 받아 둔 것으로 자동). 성공하면 그 버블의 IDE 가 열린다. */
  bindLocalModel: (agentId: string, modelId: string, modelName: string) => Promise<LocalModelBindingResult>;
  /** §5.19 (D) — 대화 창 크기(토큰). 창이 넘칠 때 사용자가 쓸 수 있는 유일한 손잡이다. */
  setLocalContextSize: (agentId: string, contextSize: number) => void;
  /** §5.19 (J) — 끝까지 돕기 옵션을 통째로 저장한다(설정 전체를 실어 보내는 같은 PUT). 실패하면 `false`. */
  setLocalAssist: (agentId: string, assist: LocalAssistOptions) => Promise<boolean>;
  /** §5.19 (J) ④ — 계획 승인·이어하기·새 계획·다시 맞추기. 서버가 판정하고 스냅샷으로 돌려준다. 실패하면 서버 사유. */
  runLocalPlanAction: (agentId: string, subAgentId: string, action: 'approve' | 'resume' | 'reset' | 'refresh') => Promise<{ ok: boolean; error?: string }>;
  /** §5.3 #10-2 — Auto Agent 메타 버블 생성 */
  createAutoAgent: (canvasX: number, canvasY: number) => void;
  /** §5.3 #10-2 — Auto Agent 에게 자연어 메시지 → 서버 spawn + dispatch */
  sendMessageToAutoAgent: (autoAgentSessionId: string, text: string) => void;
  /** §5.3 #10-2 — Auto Agent "질문하기" 토글 */
  toggleAutoAgentQuestions: (autoAgentSessionId: string, enabled: boolean) => void;
  /** §5.3 #10-2 — 명확화 질문에 사용자 답 전송 → spawn 재개 */
  answerAutoAgentQuestions: (
    autoAgentSessionId: string,
    answers: { questionIndex: number; selectedLabels: string[]; note?: string }[],
  ) => void;
  createPipeline: (type: PipelineType, canvasX: number, canvasY: number) => void;
  createWorktree: (canvasX: number, canvasY: number) => void;
  /** §5.7 #26 — 워크트리 생성 실패 표식(클라 전용, 2.2초 뒤 소멸). 성공 땐 표식 없이 실물 버블이 나타난다. */
  failedWorktrees: BubbleData[];
  reportWorktreeCreateFailure: (canvasX: number, canvasY: number) => void;
  /** worktree 삭제 확인 모달 — nodeId 가 설정되면 모달이 떠서 merge 상태 조회 + 사용자 선택 대기 */
  worktreeDeleteTarget: { nodeId: string; label: string } | null;
  requestWorktreeDelete: (nodeId: string, label: string) => void;
  closeWorktreeDelete: () => void;
}

export const createAgentCreationSlice = (set: SetGraph, get: GetGraph): AgentCreationSlice => ({
  createCustomAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-custom-agent', { label: '', x: canvasX, y: canvasY, project }, get);
  },
  // §5.10 — 인자는 세션 키(`custom-…`)·버블 id(`agent-…`) 둘 다 허용(서버가 해소). 실패(404 등)면
  //   선택을 유지해 패널이 닫히지 않게 한다 — 닫히면 실패가 성공처럼 보인다.
  restoreTrashedAgent: async (sessionId) => {
    const sent = await requestNotify(`${API_BASE}/api/trash/restore`, 'POST', { sessionId });
    if (sent.ok) set({ selectedNodeId: null, selectIntentId: null });
  },
  purgeTrashedAgent: async (sessionId) => {
    const sent = await requestNotify(`${API_BASE}/api/trash/agent/${encodeURIComponent(sessionId)}`, 'DELETE');
    if (sent.ok) set({ selectedNodeId: null, selectIntentId: null });
  },
  // §5.10 — [모두 삭제] / Delete 키 공용. 개별 DELETE N 번이면 스냅샷 N 번에 버블이 나눠 사라지므로 서버 배치 경로로 한 번에 보낸다.
  purgeTrashedAgents: async (sessionIds) => {
    const ids = sessionIds.filter(Boolean);
    if (ids.length === 0) return { ok: true, data: undefined };
    // 실패는 확인 창이 닫히지 않고 그 자리에서 말한다(`TrashPurgeDialog`).
    const sent = await requestJson(`${API_BASE}/api/trash/purge`, 'POST', { sessionIds: ids });
    if (sent.ok) set({ selectedNodeId: null, selectIntentId: null });
    return sent;
  },
  trashPurgeTarget: null,
  localModelWindow: null,
  requestTrashPurge: (ids) => {
    const unique = [...new Set(ids.filter(Boolean))];
    if (unique.length === 0) return;
    set({ trashPurgeTarget: { ids: unique } });
  },
  closeTrashPurge: () => set({ trashPurgeTarget: null }),
  openLocalModelWindow: (agentId) => set({ localModelWindow: { agentId } }),
  closeLocalModelWindow: () => set({ localModelWindow: null }),
  // §4 — CMD 에이전트는 같은 엔드포인트에 executionMode 만 싣는다. §5.19 (B) — All Model 도 provider 만 싣는다(새 REST ❌).
  // 빈 modelId 는 "아직 준비 중인 버블"이라는 정상 상태다.
  createLocalAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-custom-agent', {
      label: '',
      x: canvasX,
      y: canvasY,
      project,
      provider: { kind: 'local-llama', modelId: '' },
    }, get);
  },
  // §5.19 (B) — 모델 매기. 기존 `PUT /api/agent-config` 를 그대로 탄다(새 REST ❌).
  //   ⚠ 이 PUT 은 body 로 config **전량을 재구축**한다 — 한 필드만 보내면 tools 가 [] 로 날아간다.
  //   그래서 지금 설정을 통째로 스프레드한 위에 provider 만 얹는다.
  setLocalContextSize: (agentId, contextSize) => {
    const prev = get().agentConfigs[agentId];
    if (!prev?.provider) return;
    const provider = { ...prev.provider, contextSize };
    // 설정 저장은 **설정 전체**를 실어 보낸다 — 한 필드만 보내면 서버가 body 로 config 를
    //   통째로 다시 세우면서 tools 같은 다른 칸이 빈 값으로 덮인다.
    void requestNotify(`${API_BASE}/api/agent-config/${encodeURIComponent(agentId)}`, 'PUT', { ...prev, provider }).then((saved) => {
      if (!saved.ok) return;
      set((s) => ({
        agentConfigs: { ...s.agentConfigs, [agentId]: { ...(s.agentConfigs[agentId] ?? prev), provider } },
      }));
    });
  },
  setLocalAssist: async (agentId, assist) => {
    const prev = get().agentConfigs[agentId];
    if (prev?.provider?.kind !== 'local-llama') return false;
    // 저장하는 순간의 최신값 위에 이 칸만 얹는다 — 창을 연 시점 사본이면 게이지·누적 토큰이 뒤로 간다.
    const provider = { ...prev.provider, assist };
    // 실패는 화면이 그 자리에서 말한다(`IDELocalAssistView`).
    const saved = await requestJson(`${API_BASE}/api/agent-config/${encodeURIComponent(agentId)}`, 'PUT', { ...prev, provider });
    if (!saved.ok) return false;
    set((s) => ({
      agentConfigs: { ...s.agentConfigs, [agentId]: { ...(s.agentConfigs[agentId] ?? prev), provider } },
    }));
    return true;
  },
  runLocalPlanAction: async (agentId, subAgentId, action) => {
    try {
      const res = await fetch(
        `${API_BASE}/api/local-assist/${encodeURIComponent(agentId)}/${encodeURIComponent(subAgentId)}/plan`,
        { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) },
      );
      const body = await res.json().catch(() => ({})) as { ok?: boolean; error?: string };
      return res.ok && body.ok !== false ? { ok: true } : { ok: false, error: body.error ?? String(res.status) };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
  },
  bindLocalModel: async (agentId, modelId, modelName) => {
    const prev = get().agentConfigs[agentId];
    if (!prev) return { ok: false, error: i18n.t('panel.options.tokenSaver.saveError') };
    const windowAtStart = get().localModelWindow;
    const provider = { ...(prev.provider ?? {}), kind: 'local-llama' as const, modelId, modelName };
    return fetch(`${API_BASE}/api/agent-config/${encodeURIComponent(agentId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ...prev, provider }),
    })
      .then(async (res): Promise<LocalModelBindingResult> => {
        if (!res.ok) throw new Error(await localLlmResponseError(res));
        const response = await res.json() as { config?: AgentConfig };
        if (response.config && (response.config.provider?.kind !== 'local-llama' || response.config.provider.modelId !== modelId)) {
          throw new Error(i18n.t('panel.options.tokenSaver.saveError'));
        }
        // 낙관 반영 — 서버 스냅샷을 기다리면 아래 openIDEOverlay 의 진입 판정이 아직 옛 설정을
        // 보고 다시 'bind' 로 떨어져 같은 자리를 맴돈다(서버가 곧 같은 값을 덮어쓴다).
        set((s) => ({
          agentConfigs: { ...s.agentConfigs, [agentId]: response.config ?? { ...(s.agentConfigs[agentId] ?? prev), provider } },
        }));
        // A late response must not close a different bubble's setup window or reopen a dismissed one.
        if (get().localModelWindow === windowAtStart) {
          set({ localModelWindow: null });
          get().openIDEOverlay(agentId);
        }
        return { ok: true };
      })
      // 매지 못했으면 **아무 일도 안 일어난 것처럼 두지 않는다** — 버블을 눌렀는데 조용한 화면이
      // 남으면 사용자는 기능이 죽은 줄 안다. 설치 창을 열어 지금 상태를 그대로 보여 준다.
      .catch((error: unknown): LocalModelBindingResult => {
        const reason = error instanceof Error ? error.message : String(error);
        if (get().localModelWindow === windowAtStart && !windowAtStart) set({ localModelWindow: { agentId, error: reason } });
        return { ok: false, error: reason };
      });
  },
  // §5.25 (B) — 코덱스. All Model 과 같은 엔드포인트에 provider 만 다르게 싣는다.
  createCodexAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-custom-agent', {
      label: '',
      x: canvasX,
      y: canvasY,
      project,
      provider: { kind: 'codex-cli', modelId: '' },
    }, get);
  },
  createCmdAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-custom-agent', { label: '', x: canvasX, y: canvasY, project, executionMode: 'interactive-terminal' }, get);
  },
  // §5.25 (B-1) — Codex 칸의 CMD. 같은 CMD 버블에 셸이 채울 CLI 만 `codex` 로 실어 보낸다.
  createCodexCmdAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-custom-agent', {
      label: '',
      x: canvasX,
      y: canvasY,
      project,
      executionMode: 'interactive-terminal',
      cliKind: 'codex',
    }, get);
  },
  // §5.3 #10-2 — Auto Agent
  createAutoAgent: (canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-auto-agent', { label: '', x: canvasX, y: canvasY, project }, get);
  },
  sendMessageToAutoAgent: (autoAgentSessionId, text) => {
    void requestNotify(`${API_BASE}/api/auto-agent/${encodeURIComponent(autoAgentSessionId)}/message`, 'POST', { text });
  },
  toggleAutoAgentQuestions: (autoAgentSessionId, enabled) => {
    void requestNotify(`${API_BASE}/api/auto-agent/${encodeURIComponent(autoAgentSessionId)}/toggle-questions`, 'POST', { enabled });
  },
  answerAutoAgentQuestions: (autoAgentSessionId, answers) => {
    void requestNotify(`${API_BASE}/api/auto-agent/${encodeURIComponent(autoAgentSessionId)}/answer-questions`, 'POST', { answers });
  },
  createPipeline: (type, canvasX, canvasY) => {
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    void postCreate('/api/create-pipeline', { type, label: '', x: canvasX, y: canvasY, project }, get);
  },
  createWorktree: (canvasX, canvasY) => {
    // 워크트리는 **부모 프로젝트의 사본**이라, 부모가 없으면 만들 것 자체가 없다(§4 온보딩 ③).
    if (!requireProjectFolder(get)) return;
    const project = selectEffectiveProject(get());
    // §5.7 #26 — **생성 연출 없음**(스탠드인을 세우면 실물과 잠시 공존해 새 버블이 튄다). 다 만든 워크트리 버블이 우클릭한 자리에 나타난다(좌표는 서버가).
    // 실패 까닭은 git 이 한 말이 곧 답이라 알림에 펼쳐 싣는다.
    void postCreate('/api/create-worktree', { x: canvasX, y: canvasY, project }, get, { title: 'canvas.worktree.createFailed', showDetail: true })
      // 폴더가 없어 막힌 것(409)은 게이트가 이미 설명하고 있다 — 그 위에 붉은 실패 표식까지
      // 겹치면 "무언가 고장났다"로 읽힌다. 그때는 표식을 내지 않는다.
      .then((made) => {
        if (made.ok || made.status === 409) return;
        get().reportWorktreeCreateFailure(canvasX, canvasY);
      });
  },
  failedWorktrees: [],
  reportWorktreeCreateFailure: (canvasX, canvasY) => {
    // 성공 경로엔 아무것도 안 뜨지만 **실패는 반드시 보여야 한다** — 아무 반응이 없으면 사용자는
    // 만들어졌는지 아닌지 알 길이 없다. 그 자리에 붉은 표식 하나가 2.2초 떴다 사라진다.
    const id = `failed-wt-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const marker: BubbleData = {
      id,
      label: i18n.t('canvas.lab.status.failed'),
      bubbleType: 'worktree',
      path: id,
      status: 'idle',
      activity: 0,
      childCount: 0,
      position: { x: canvasX, y: canvasY },
      creatingStatus: 'error',
    };
    set((s) => ({ failedWorktrees: [...s.failedWorktrees, marker] }));
    setTimeout(() => {
      set((s) => ({ failedWorktrees: s.failedWorktrees.filter((p) => p.id !== id) }));
    }, 2200);
  },
  worktreeDeleteTarget: null,
  requestWorktreeDelete: (nodeId, label) => set({ worktreeDeleteTarget: { nodeId, label } }),
  closeWorktreeDelete: () => set({ worktreeDeleteTarget: null }),
});
