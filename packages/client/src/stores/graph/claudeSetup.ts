/** 클로드 계정·설치·사용량. */
import type { ClaudeAuthStatus, ClaudeSetupState, ClaudeSetupProgress } from '@vibisual/shared';
import { requestNotify, requestQuiet } from '../../utils/apiRequest.js';
import { structuralShare } from '../structuralShare.js';
import { API_BASE } from './storeRequests.js';
import type { ToolDurationEntry, CompactCount, RateLimitInfo, ClaudeUsageInfo, ApiCreditState, ClaudeAccountsState } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface ClaudeSetupSlice {
  /** 서버 스냅샷/REST 응답으로 받은 로그인 상태 반영. */
  applyClaudeAuth: (auth: ClaudeAuthStatus | undefined) => void;
  applyApiCredits: (state: ApiCreditState | undefined) => void;
  applyOpenaiCredits: (state: ApiCreditState | undefined) => void;
  /** 로그인 상태 즉시 재조회(`POST /api/auth/status/refresh`). 서버 폴링이 10분이라, 방금 바뀐 것을 아는 자리는 이걸로 확인한다. 실패하면 `null`. */
  refreshClaudeAuth: (pressed?: boolean) => Promise<ClaudeAuthStatus | null>;
  /** 사용자가 로그인 팝업을 "나중에"로 닫았는가 — 이 앱 실행 동안 다시 자동으로 뜨지 않게. */
  loginGateDismissed: boolean;
  /** 팝업 강제 열기(옵션창 Account 의 [로그인]) / 닫기. 요청이 없으면 자동 판정에 맡긴다. */
  loginGateForced: boolean;
  /**
   * §4 Claude 계정 여러 개 (H) — 로그인 창의 대상 슬롯. null = 고른 계정(종전). 값이 있으면 "계정 추가" 로그인이라,
   * 고른 계정이 로그인돼 있어도 창을 닫지 않는다. 창을 닫으면(`forced:false`·`dismissed:true`) 비운다.
   */
  loginGateAccountId: string | null;
  setLoginGate: (state: { forced?: boolean; dismissed?: boolean; accountId?: string | null }) => void;
  /** §4 Claude 계정 여러 개 — 저장된 슬롯과 고른 슬롯(서버 스냅샷 `claudeAccounts`). */
  claudeAccounts: ClaudeAccountsState | null;
  applyClaudeAccounts: (state: ClaudeAccountsState | undefined) => void;
  /**
   * §4 (첫 실행 설치 온보딩) — `claude` CLI 설치 판정. 글로벌, 비영속.
   * `phase === 'missing' | 'failed'` 이면 설치 게이트가 뜬다(**로그인 게이트보다 앞 단계**).
   */
  claudeSetup: ClaudeSetupState | null;
  /** 서버 스냅샷/REST 응답으로 받은 설치 판정 반영. */
  applyClaudeSetup: (setup: ClaudeSetupState | undefined) => void;
  /** 네이티브 인스톨러 진행 상황(WS `claude_setup_progress`). 설치를 누르기 전엔 null. */
  claudeSetupProgress: ClaudeSetupProgress | null;
  setClaudeSetupProgress: (p: ClaudeSetupProgress) => void;
  /**
   * 사용자가 설치 게이트를 "나중에"로 닫았는가.
   * **권장형**이라 닫으면 모달만 사라지고 상단 배너가 남는다(배너를 누르면 다시 열린다).
   */
  setupGateDismissed: boolean;
  /** 게이트 강제 열기(상단 배너 클릭) / 닫기. */
  setupGateForced: boolean;
  setSetupGate: (state: { forced?: boolean; dismissed?: boolean }) => void;
  /**
   * §5.25 (C) — 클로드 버블을 열려다 설치·로그인 창으로 돌린 버블. 준비가 끝나면 `resumeClaudeEntry` 가 그 IDE 를 연다.
   * 두 창 중 하나라도 [나중에] 로 닫으면 지운다(한참 뒤 다른 경로의 로그인이 엉뚱한 IDE 를 열지 않게). 비영속.
   */
  claudeEntryAgentId: string | null;
  /** 설치·로그인 창이 다음 칸으로 넘길 때 부른다. 기다리는 버블이 없거나 지워졌으면 아무것도 안 한다. */
  resumeClaudeEntry: () => void;
  /** [설치하기] — 서버가 공식 네이티브 인스톨러를 실행한다. 진행은 WS 로 온다. */
  installClaudeSetup: () => Promise<void>;
  /** 설치 판정 재조회(수동 설치한 뒤 [다시 확인]). */
  refreshClaudeSetup: (pressed?: boolean) => Promise<void>;
  /** §4 — graph_snapshot 의 도구 시간·컴팩션·한도 메트릭 반영. */
  applyV150Metrics: (
    recentToolDurations: Record<string, ToolDurationEntry[]> | undefined,
    compactCounts: Record<string, CompactCount> | undefined,
    rateLimits: RateLimitInfo | undefined,
    claudeUsage: ClaudeUsageInfo | undefined,
  ) => void;
}

export const createClaudeSetupSlice = (set: SetGraph, get: GetGraph): ClaudeSetupSlice => ({
  applyV150Metrics: (recentToolDurations, compactCounts, rateLimits, claudeUsage) => set((s) => ({
    recentToolDurations: structuralShare(s.recentToolDurations, recentToolDurations ?? {}),
    compactCounts: structuralShare(s.compactCounts, compactCounts ?? {}),
    rateLimits: structuralShare(s.rateLimits, rateLimits ?? null),
    claudeUsage: structuralShare(s.claudeUsage, claudeUsage ?? null),
  })),
  // §4 API 크레딧 — 값이 그대로면 참조도 그대로(헤더 필·팝업이 스냅샷마다 다시 그려지지 않게).
  applyApiCredits: (state) => set((s) => {
    const next = structuralShare(s.apiCredits, state ?? null);
    return next === s.apiCredits ? {} : { apiCredits: next };
  }),
  applyOpenaiCredits: (state) => set((s) => {
    const next = structuralShare(s.openaiCredits, state ?? null);
    return next === s.openaiCredits ? {} : { openaiCredits: next };
  }),
  // §4 — 로그인 상태. 서버가 판정 전이면 필드가 없어 null 로 남고, 그동안 팝업은 뜨지 않는다.
  applyClaudeAuth: (auth) => set((s) => {
    if (!auth) return s.claudeAuth === null ? {} : { claudeAuth: null };
    const prev = s.claudeAuth;
    // 로그아웃 → 로그인으로 바뀌면 "나중에" 기억을 푼다(다음에 로그아웃되면 다시 물어야 하므로).
    const dismissed = prev?.loggedIn === false && auth.loggedIn ? false : s.loginGateDismissed;
    // 계정 추가 로그인(대상 슬롯이 있음) 중에는 고른 계정이 로그인돼 있어도 창을 닫지 않는다.
    const release = auth.loggedIn && s.loginGateAccountId === null;
    return { claudeAuth: auth, loginGateDismissed: dismissed, ...(release ? { loginGateForced: false } : {}) };
  }),
  claudeAccounts: null,
  applyClaudeAccounts: (state) => set((s) => {
    const next = structuralShare(s.claudeAccounts, state ?? null);
    return next === s.claudeAccounts ? {} : { claudeAccounts: next };
  }),
  refreshClaudeAuth: async (pressed = false) => {
    // 저절로 묻는 길(로그인 감시·창이 열릴 때)은 조용히 — 답은 스냅샷으로도 온다. 단추로 부른 것만 알린다.
    const got = await (pressed ? requestNotify : requestQuiet)<ClaudeAuthStatus | undefined>(`${API_BASE}/api/auth/status/refresh`, 'POST');
    if (!got.ok || typeof got.data?.loggedIn !== 'boolean') return null;
    get().applyClaudeAuth(got.data);
    return got.data;
  },
  loginGateDismissed: false,
  loginGateForced: false,
  loginGateAccountId: null,
  setLoginGate: (state) => set((s) => ({
    loginGateForced: state.forced ?? s.loginGateForced,
    loginGateDismissed: state.dismissed ?? s.loginGateDismissed,
    loginGateAccountId: state.accountId !== undefined
      ? state.accountId
      : state.forced === false || state.dismissed === true ? null : s.loginGateAccountId,
    ...(state.dismissed === true ? { claudeEntryAgentId: null } : {}),
  })),

  // §5.25 (C) — 준비 창으로 돌린 클로드 버블. 복귀 판정은 `openIDEOverlay` 가 다시 한다(아직 안 됐으면 창을 또 연다).
  claudeEntryAgentId: null,
  resumeClaudeEntry: () => {
    const agentId = get().claudeEntryAgentId;
    if (!agentId) return;
    set({ claudeEntryAgentId: null });
    const now = get();
    if (!now.nodeMap[agentId] && !now.agents.some((a) => a.id === agentId)) return;
    now.openIDEOverlay(agentId);
  },

  // §4 (첫 실행 설치 온보딩) — CLI 설치 판정. 서버가 판정 전이면 null 이라 게이트는 뜨지 않는다.
  claudeSetup: null,
  applyClaudeSetup: (setup) => set((s) => {
    if (!setup) return s.claudeSetup === null ? {} : { claudeSetup: null };
    const prev = s.claudeSetup;
    // 없다 → 있다(설치 성공/수동 설치 감지)로 바뀌면 "나중에" 기억을 푼다. 나중에 실행본이
    // 사라져 다시 missing 이 되면 그때는 사용자에게 다시 물어야 하기 때문이다.
    const becameReady = prev?.phase !== 'ready' && setup.phase === 'ready';
    return {
      claudeSetup: setup,
      ...(becameReady ? { setupGateDismissed: false, setupGateForced: false } : {}),
    };
  }),
  claudeSetupProgress: null,
  setClaudeSetupProgress: (p) => set({ claudeSetupProgress: p }),
  setupGateDismissed: false,
  setupGateForced: false,
  setSetupGate: (state) => set((s) => ({
    setupGateForced: state.forced ?? s.setupGateForced,
    setupGateDismissed: state.dismissed ?? s.setupGateDismissed,
    ...(state.dismissed === true ? { claudeEntryAgentId: null } : {}),
  })),
  installClaudeSetup: async () => {
    // 진행과 설치 실패는 WS 가 밀어 주는 진행 칸이 말한다 — 여기 알림은 시키는 말이 서버에 닿지 못한 때다.
    const sent = await requestNotify<{ progress?: ClaudeSetupProgress } | undefined>(`${API_BASE}/api/claude-setup/install`, 'POST');
    if (sent.ok && sent.data?.progress) set({ claudeSetupProgress: sent.data.progress });
  },
  refreshClaudeSetup: async (pressed = false) => {
    // 저절로 묻는 길은 조용히 — 판정은 다음 스냅샷에서 따라온다. 단추로 부른 것만 알린다.
    const got = await (pressed ? requestNotify : requestQuiet)<ClaudeSetupState | undefined>(`${API_BASE}/api/claude-setup/refresh`, 'POST');
    if (got.ok && typeof got.data?.phase === 'string') get().applyClaudeSetup(got.data);
  },
});
