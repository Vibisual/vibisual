/** Codex 계정·설치·모델·훅. */
import type { CodexAuthStatus, CodexSetupState, CodexSetupProgress, CodexHookState } from '@vibisual/shared';
import { requestNotify, requestQuiet } from '../../utils/apiRequest.js';
import { notifyError } from '../../utils/appNotices.js';
import { structuralShare } from '../structuralShare.js';
import { codexModelCatalogClient } from '../codexModelCatalogClient.js';
import { codexInventoryClient, codexInventoryScopeKey, codexSkillsClient } from '../codexInventoryClient.js';
import { cacheCodexInventory, mergeCodexPaneInventory } from '../codexInventoryCache.js';
import { API_BASE } from './storeRequests.js';
import type { CodexModelCatalog, CodexInventory, CodexReviewRun, CodexReviewMode } from '@vibisual/shared';
import { type CodexPaneInventory } from '../codexInventoryClient.js';
import type { SetGraph, GetGraph, GraphApi } from './graphState.js';

export interface CodexSetupSlice {
  // ─── §5.25 — 코덱스(두 번째 엔진). 클로드 네 칸(설치·로그인·모델·게이트)의 대칭물이다. ───
  /** 코덱스 CLI 설치 판정. 글로벌·비영속. `ready` 가 아니면 코덱스 게이트가 뜬다. */
  codexSetup: CodexSetupState | null;
  applyCodexSetup: (setup: CodexSetupState | undefined) => void;
  /** 설치 진행(WS `codex_setup_progress`). 설치를 누르기 전엔 null. */
  codexSetupProgress: CodexSetupProgress | null;
  setCodexSetupProgress: (p: CodexSetupProgress) => void;
  /** 코덱스 로그인 상태. `error` 는 로그아웃이 아니라 **모름**이라 모달을 세우지 않는다. */
  codexAuth: CodexAuthStatus | null;
  applyCodexAuth: (auth: CodexAuthStatus | undefined) => void;
  /** 코덱스가 캐시해 둔 모델 목록(읽기만). 못 읽었으면 빈 목록 + 사유. */
  codexModels: CodexModelCatalog | null;
  applyCodexModels: (catalog: CodexModelCatalog | undefined) => void;
  /** §5.25 (M) — 코덱스의 MCP·스킬·플러그인·훅·`AGENTS.md`(클로드 목록을 빌리지 않는다). `null` = 아직 못 읽음(빈 목록과 구별). */
  codexInventory: CodexInventory | null;
  applyCodexInventory: (inventory: CodexInventory | undefined) => void;
  /** Scoped HTTP results; unscoped snapshots cannot replace a pane's project inventory. */
  codexInventories: Record<string, CodexPaneInventory>;
  /** 이 버블의 프로젝트 기준으로 인벤토리를 다시 읽는다(목록 새로고침 버튼). */
  refreshCodexInventory: (agentId?: string, force?: boolean, section?: 'skills') => Promise<void>;
  /** §5.25 (N) — 코덱스 리뷰 이력(최근 것이 앞). 화면이 `agentId` 로 걸러 본다. */
  codexReviews: CodexReviewRun[] | null;
  applyCodexReviews: (runs: CodexReviewRun[] | undefined) => void;
  /** 리뷰 한 번 시작. 결과는 스냅샷으로 온다 — 여기서 넣으면 두 벌이 된다. */
  startCodexReview: (agentId: string, mode: CodexReviewMode, target: string) => Promise<void>;
  /** 코덱스 훅 설치 상태. **기본 꺼짐** — 사용자가 옵션창에서 켤 때만 설치된다. */
  codexHooks: CodexHookState | null;
  applyCodexHooks: (state: CodexHookState | undefined) => void;
  /** 코덱스 설치·로그인 게이트의 "나중에" / "직접 열기". 클로드 게이트와 같은 규약. */
  codexSetupGateDismissed: boolean;
  codexSetupGateForced: boolean;
  setCodexSetupGate: (state: { forced?: boolean; dismissed?: boolean }) => void;
  codexLoginGateDismissed: boolean;
  codexLoginGateForced: boolean;
  setCodexLoginGate: (state: { forced?: boolean; dismissed?: boolean }) => void;
  /** [설치하기] — 서버가 `npm install -g @openai/codex` 를 돌린다. 진행은 WS 로 온다. */
  installCodexSetup: () => Promise<void>;
  refreshCodexSetup: (pressed?: boolean) => Promise<void>;
  refreshCodexAuth: (pressed?: boolean) => Promise<CodexAuthStatus | null>;
  /** `pressed` = 사람이 [다시 읽기]를 눌렀다 — 그때만 실패를 알린다. */
  refreshCodexModels: (force?: boolean, pressed?: boolean) => Promise<void>;
  /** 훅 설치/제거 — 남의 전역 설정을 고치는 일이라 **사용자가 누를 때만** 돈다. */
  setCodexHooksInstalled: (install: boolean) => Promise<void>;
}

export const createCodexSetupSlice = (set: SetGraph, get: GetGraph, api: GraphApi): CodexSetupSlice => ({
  // ─── §5.25 — 코덱스. 클로드 네 칸의 대칭물이라 **같은 규약**을 쓴다(새 패턴 발명 ❌). ───
  codexSetup: null,
  applyCodexSetup: (setup) => set((s) => {
    if (!setup) return s.codexSetup === null ? {} : { codexSetup: null };
    // 없다 → 있다로 바뀌면 "나중에" 기억을 푼다. 나중에 실행본이 사라지면 다시 물어야 하므로.
    const becameReady = s.codexSetup?.phase !== 'ready' && setup.phase === 'ready';
    return {
      codexSetup: setup,
      ...(becameReady ? { codexSetupGateDismissed: false, codexSetupGateForced: false } : {}),
    };
  }),
  codexSetupProgress: null,
  setCodexSetupProgress: (p) => set({ codexSetupProgress: p }),
  codexAuth: null,
  applyCodexAuth: (auth) => set((s) => {
    if (!auth) return s.codexAuth === null ? {} : { codexAuth: null };
    const dismissed = s.codexAuth?.loggedIn === false && auth.loggedIn ? false : s.codexLoginGateDismissed;
    return { codexAuth: auth, codexLoginGateDismissed: dismissed, ...(auth.loggedIn ? { codexLoginGateForced: false } : {}) };
  }),
  codexModels: null,
  applyCodexModels: (catalog) => set((s) => ({ codexModels: structuralShare(s.codexModels, catalog ?? null) })),
  codexInventory: null,
  codexInventories: {},
  applyCodexInventory: (inventory) => set((s) => ({
    codexInventory: structuralShare(s.codexInventory, inventory ?? null),
  })),
  refreshCodexInventory: async (agentId, force = true, section) => {
    const scope = codexInventoryScopeKey(get(), agentId);
    let current = true;
    // A scope change permanently invalidates this attempt, including A → B → A.
    const unsubscribe = api.subscribe((state) => {
      if (codexInventoryScopeKey(state, agentId) !== scope) current = false;
    });
    try {
      const client = section === 'skills' ? codexSkillsClient : codexInventoryClient;
      const inventory = await client.refresh(scope, agentId, force, () => current);
      // 저절로 읽는 길은 `force` 가 없다 — [다시 읽기]를 눌렀는데 그대로면 고장으로 보인다.
      if (!inventory && current && force) notifyError('common.requestFailed.failed');
      if (!inventory || !current) return;
      // Another pane may be active, but this agent must still own the requested scope.
      set((s) => {
        const pinned = new Set(Object.values(s.ideOverlays)
          .filter(pane => pane.agentId && !pane.collapsed)
          .map(pane => codexInventoryScopeKey(s, pane.agentId)));
        const previous = s.codexInventories[scope];
        const merged = mergeCodexPaneInventory(previous, inventory);
        return { codexInventories: cacheCodexInventory(s.codexInventories, scope, structuralShare(previous, merged), pinned) };
      });
    } finally { unsubscribe(); }
  },
  codexReviews: null,
  applyCodexReviews: (runs) => set((st) => ({ codexReviews: structuralShare(st.codexReviews, runs ?? null) })),
  startCodexReview: async (agentId, mode, target) => {
    const res = await fetch(`${API_BASE}/api/codex-review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ agentId, mode, target }),
    });
    if (!res.ok) {
      // 서버가 사유를 주면 그대로 화면에 올린다 — "실패했습니다"만으로는 고칠 수가 없다.
      const body = (await res.json().catch(() => null)) as { error?: string } | null;
      throw new Error(body?.error ?? String(res.status));
    }
  },
  codexHooks: null,
  applyCodexHooks: (state) => set((s) => ({ codexHooks: structuralShare(s.codexHooks, state ?? null) })),
  codexSetupGateDismissed: false,
  codexSetupGateForced: false,
  setCodexSetupGate: (state) => set((s) => ({
    codexSetupGateForced: state.forced ?? s.codexSetupGateForced,
    codexSetupGateDismissed: state.dismissed ?? s.codexSetupGateDismissed,
  })),
  codexLoginGateDismissed: false,
  codexLoginGateForced: false,
  setCodexLoginGate: (state) => set((s) => ({
    codexLoginGateForced: state.forced ?? s.codexLoginGateForced,
    codexLoginGateDismissed: state.dismissed ?? s.codexLoginGateDismissed,
  })),
  installCodexSetup: async () => {
    // 진행과 설치 실패는 WS 가 밀어 주는 진행 칸이 말한다 — 여기 알림은 시키는 말이 서버에 닿지 못한 때다.
    const sent = await requestNotify<{ progress?: CodexSetupProgress } | undefined>(`${API_BASE}/api/codex-setup/install`, 'POST');
    if (sent.ok && sent.data?.progress) set({ codexSetupProgress: sent.data.progress });
  },
  refreshCodexSetup: async (pressed = false) => {
    // 저절로 묻는 길은 조용히 — 판정은 다음 스냅샷에서 따라온다. 단추로 부른 것만 알린다.
    const got = await (pressed ? requestNotify : requestQuiet)<CodexSetupState | undefined>(`${API_BASE}/api/codex-setup/refresh`, 'POST');
    if (got.ok && typeof got.data?.phase === 'string') get().applyCodexSetup(got.data);
  },
  refreshCodexAuth: async (pressed = false) => {
    // 저절로 묻는 길(로그인 감시·창이 열릴 때)은 조용히 — 답은 스냅샷으로도 온다. 단추로 부른 것만 알린다.
    const got = await (pressed ? requestNotify : requestQuiet)<CodexAuthStatus | undefined>(`${API_BASE}/api/codex-auth/refresh`, 'POST');
    if (!got.ok || typeof got.data?.loggedIn !== 'boolean') return null;
    get().applyCodexAuth(got.data);
    return got.data;
  },
  refreshCodexModels: async (force = true, pressed = false) => {
    const catalog = await codexModelCatalogClient.refresh(force);
    if (!catalog && pressed) notifyError('common.requestFailed.failed');
    const current = get().codexModels;
    // A delayed HTTP response must not undo a newer WebSocket refresh/auth invalidation.
    if (catalog && (!current || catalog.checkedAt >= current.checkedAt)) get().applyCodexModels(catalog);
  },
  setCodexHooksInstalled: async (install) => {
    // 실패하면 상태가 그대로 남는다 — 토글이 켜진 척하지 않고, 까닭은 알림이 말한다.
    const sent = await requestNotify<CodexHookState | undefined>(`${API_BASE}/api/codex-hooks/${install ? 'install' : 'uninstall'}`, 'POST');
    if (sent.ok && typeof sent.data?.installed === 'boolean') get().applyCodexHooks(sent.data);
  },
});
