/** 상단 탭 — 미리보기 탭·떼어 낸 창·닫은 탭 되열기. */
import type { ClosedTabEntry } from '@vibisual/shared';
import { requestJson, requestNotify, requestQuiet } from '../../utils/apiRequest.js';
import { notifyError, notifyRequestFailed } from '../../utils/appNotices.js';
import { npStore } from './projectSelectors.js';
import { API_BASE } from './storeRequests.js';
import { type OverlayWindowInfo } from '../detachedIDEFocus.js';
import type { IframeTab, SetGraph, GetGraph } from './graphState.js';

export interface TabSlice {
  /** iframe 탭 목록 (열린 iframe 탭들) */
  iframeTabs: IframeTab[];
  /** 현재 활성 iframe 탭 ID (null이면 프로젝트 뷰) */
  activeIframeId: string | null;
  openIframeTab: (tab: IframeTab) => void;
  /**
   * §7.11 / §3.5 — 서버가 `follow` 라 답하면 탭 주소를 옮긴다(위성 이동·같은 포트 우리 서버의 별칭). 없는 탭·같은 주소면 무시.
   * `label` 도 옮긴다 — §5.23 웹 탭은 다시 누르면 마지막 주소(검색이면 검색어)로 간다.
   */
  followIframeTab: (id: string, url: string, label?: string) => void;
  closeIframeTab: (id: string) => void;
  setActiveIframeTab: (id: string) => void;
  /**
   * §5.4 #14-4 — 닫은 탭 다시 열기(`key` 없으면 가장 최근 — Ctrl+Shift+T). 목록·꺼내기는 서버(`AppState.recentlyClosedTabs`), 여기선 앉히기만.
   * iframe 탭만 클라 로컬이라 돌려받은 항목으로 되살린다.
   */
  reopenClosedTab: (key?: string) => Promise<'ok' | 'empty' | 'missing' | 'error'>;
  /** §5.4 #14-4 — "다시 열기" 목록 비우기. */
  clearClosedTabs: () => Promise<void>;
  /** §5.4 #14-1 — 별창으로 분리된 탭 키(SSOT = main windowManager, IPC 'vibisual:detached:list'). 메인 TabBar 는 이 키를 안 그린다. 영속 ❌. */
  detachedTabKeys: Record<string, 'project' | 'iframe'>;
  applyDetachedList: (list: Array<{ tabKey: string; kind: 'project' | 'iframe' }>) => void;
  /**
   * §5.5 #17-6 — 오버레이 창으로 분리된 에이전트 id + 전역 토글(SSOT = windowManager, IPC 'vibisual:overlay:list'). 버블 본체는 미러로 남는다.
   * 영속 ❌, window.api 가 없으면 빈 집합.
   */
  overlayAgentIds: string[];
  /** 같은 목록의 창 단위 판 — `expanded`(IDE 로 펼쳤나)까지 안다. IDE 여는 손짓이 여기서 갈린다(`detachedIDEFocus.ts`). `overlayAgentIds` 는 "보냈나"만 묻는 자리다. */
  overlayWindows: OverlayWindowInfo[];
  overlaysVisible: boolean;
  applyOverlayList: (payload: {
    overlays: Array<{ agentId: string; projectId?: string; expanded?: boolean }>;
    userVisible: boolean;
  }) => void;
  /** 별창에서만 사용 — 자기 창의 단일 탭을 강제로 활성화 (서버 patchAppState 호출 ❌). */
  setActiveProjectLocal: (name: string | null) => void;
  setActiveIframeIdLocal: (id: string | null) => void;
}

export const createTabSlice = (set: SetGraph, get: GetGraph): TabSlice => ({
  iframeTabs: [],
  activeIframeId: null,
  detachedTabKeys: {},
  applyDetachedList: (list) =>
    set(() => {
      const next: Record<string, 'project' | 'iframe'> = {};
      for (const e of list) next[e.tabKey] = e.kind;
      return { detachedTabKeys: next };
    }),
  overlayAgentIds: [],
  overlayWindows: [],
  overlaysVisible: true,
  applyOverlayList: (payload) =>
    set(() => ({
      overlayAgentIds: payload.overlays.map((o) => o.agentId),
      // 구버전 preload 가 `projectId`/`expanded` 를 안 실어 보낼 수 있다 — 그때는 **접힌 것으로**
      //   본다(모르는 창을 "펼쳐져 있다"로 읽으면 앱 안에서 IDE 를 여는 길이 통째로 막힌다).
      overlayWindows: payload.overlays.map((o) => ({
        agentId: o.agentId,
        projectId: o.projectId ?? '',
        expanded: o.expanded === true,
      })),
      overlaysVisible: payload.userVisible,
    })),
  setActiveProjectLocal: (name) =>
    set((state) => ({
      activeProject: name,
      currentProject: name ? state.projects[name] ?? null : null,
      currentFolderId: null,
      navStack: [],
      selectedNodeId: null,
      selectIntentId: null,
      selectedTaskEdgeId: null, // setActiveProject 와 같은 이유
      activeIframeId: null,
    })),
  setActiveIframeIdLocal: (id) => set(() => ({ activeIframeId: id })),
  openIframeTab: (tab) => set((state) => {
    const exists = state.iframeTabs.find((t) => t.id === tab.id);
    if (exists) return { activeIframeId: tab.id };
    return { iframeTabs: [...state.iframeTabs, tab], activeIframeId: tab.id };
  }),
  followIframeTab: (id, url, label) => set((state) => {
    const at = state.iframeTabs.findIndex((t) => t.id === id);
    const tab = at >= 0 ? state.iframeTabs[at] : undefined;
    if (!tab || (tab.url === url && (label === undefined || tab.label === label))) return {};
    const next = [...state.iframeTabs];
    next[at] = { ...tab, url, ...(label !== undefined ? { label } : {}) };
    return { iframeTabs: next };
  }),
  closeIframeTab: (id) => {
    // §5.4 #14-4 — "다시 열기" 스택 신고는 **iframe 만** 여기서 한다(프로젝트 탭은 `DELETE /api/projects/:id` 가 서버에서 올린다 — 또 올리면 두 번 접힌다).
    // `set()` **밖에서** 한다(업데이터는 순수해야 한다). 실패해도 탭은 닫는다.
    const closed = get().iframeTabs.find((t) => t.id === id);
    if (closed) {
      // 조용히 — 탭은 이미 닫혔고, 못 적으면 "다시 열기" 목록에 한 줄이 덜 남을 뿐이다.
      void requestQuiet(`${API_BASE}/api/closed-tabs`, 'POST', {
        key: `i:${closed.id}`,
        label: closed.label,
        url: closed.url,
        serverKind: closed.serverKind,
        // §7.11 / §3.5 — 되연 탭도 연 프로젝트 기준으로 소속을 묻는다.
        projectPath: closed.projectPath,
      });
    }
    set((state) => ({
      iframeTabs: state.iframeTabs.filter((t) => t.id !== id),
      activeIframeId: state.activeIframeId === id ? null : state.activeIframeId,
    }));
  },
  reopenClosedTab: async (key) => {
    const sent = await requestJson<{ ok?: boolean; entry?: ClosedTabEntry; project?: { name: string } } | undefined>(
      `${API_BASE}/api/closed-tabs/reopen`, 'POST', key ? { key } : {},
    );
    if (!sent.ok) {
      // 404 = 되열 것이 없음(빈 스택) — 키를 한 번 더 누른 것이라 알리지 않는다. 410 = 폴더가 사라져 서버가 항목을 버림.
      if (sent.status === 404) return 'empty';
      const missing = sent.status === 410 || sent.detail === 'missing';
      if (missing) notifyError('header.tab.reopenMissing');
      else notifyRequestFailed(sent, 'POST /api/closed-tabs/reopen');
      return missing ? 'missing' : 'error';
    }
    const entry = sent.data?.entry;
    if (!entry || (entry.kind === 'iframe' && !entry.url)) {
      notifyError('common.requestFailed.failed');
      return 'error';
    }
    if (entry.kind === 'iframe') {
      get().openIframeTab({
        id: entry.key.slice(2),
        url: entry.url ?? '',
        label: entry.label,
        serverKind: entry.serverKind ?? 'frontend',
        ...(entry.projectPath ? { projectPath: entry.projectPath } : {}),
      });
      return 'ok';
    }
    // ⚠ **닫는 중 표시를 먼저 걷는다** — 닫자마자 되열면 서버 truth 에 도로 실려 와 `pruneClosingProjects` 조건이 안 서고 유예 5초 뒤에야 탭이 보인다.
    if (entry.path) {
      const pk = npStore(entry.path);
      set((state) => {
        if (!state.closingProjectPaths[pk]) return {};
        const next = { ...state.closingProjectPaths };
        delete next[pk];
        return { closingProjectPaths: next };
      });
    }
    // 프로젝트는 서버가 registerProject + showProject 까지 끝냈다. 스냅샷을 기다리지 않고
    //   그 탭을 활성으로 세운다(폴더 열기와 같은 경로 — 탭 전환의 부수 효과까지 함께 탄다).
    if (sent.data?.project?.name) get().setActiveProject(sent.data.project.name);
    return 'ok';
  },
  clearClosedTabs: async () => {
    await requestNotify(`${API_BASE}/api/closed-tabs`, 'DELETE');
  },
  setActiveIframeTab: (id) => set({ activeIframeId: id }),
});
