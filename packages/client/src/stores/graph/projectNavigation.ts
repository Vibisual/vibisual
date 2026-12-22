/** 프로젝트 탭과 폴더 사이를 오가고, 프로젝트를 열고 닫고 다시 채운다. */
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { saveActiveProject } from './storage.js';
import { npStore, pruneClosingProjects, isStoreChannelSelection } from './projectSelectors.js';
import { API_BASE } from './storeRequests.js';
import type { ProjectMetaSnapshot } from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface ProjectNavigationSlice {
  /** 캔버스가 현재 렌더 중인 최상위 노드 id 목록을 publish (변경 시에만 갱신). */
  setCanvasVisibleNodeIds: (ids: string[]) => void;
  selectTaskEdge: (id: string | null) => void;
  selectCommentBox: (id: string | null) => void;
  selectCaptureBubble: (id: string | null) => void;
  selectAppBubble: (id: string | null) => void;
  setActiveProject: (name: string) => void;
  /** projectId(경로)로 닫는다. name 은 활성 탭 전환용 표시명(생략 시 역추론). */
  closeProject: (projectId: string, name?: string) => Promise<void>;
  /** §5.4 #14-3 — 탭 닫기 팝업 [닫기] 의 중지(`scope='all'` = 열린 모든 프로젝트). 목록은 서버가 만든다 — 배경 탭 에이전트는 클라 스냅샷에 없을 수 있다(§9). */
  stopProjectAgents: (projectId: string, scope?: 'project' | 'all') => Promise<void>;
  /** stub 프로젝트 hydrate 요청 — WS hydrate-project 발송 + pending 상태 set */
  hydrateProject: (name: string) => void;
  /** graph_snapshot.stubProjects 수신 시 호출 */
  applyStubProjects: (stubs: Record<string, ProjectMetaSnapshot>) => void;
  /** project-hydrated WS 수신 시 호출 */
  onProjectHydrated: (name: string, success: boolean, reason?: string) => void;
  /** project-unloaded WS 수신 시 호출 */
  onProjectUnloaded: (name: string) => void;
  goToMain: () => void;
  enterFolder: (folderId: string) => void;
  /** 깊은 폴더 진입 — 중간 경로 전부 navStack에 쌓음 */
  enterFolderDeep: (folderId: string) => void;
  goBack: () => void;
  selectNode: (id: string | null) => void;
  /** store 채널 선택만 내린다(`selectedNodeId` ❌) — 박스 다중 선택 때 방금 켜진 버블 선택은 남기고 반대편 채널만 비운다(`canvasSelectionChannel`). */
  clearElementSelection: () => void;
  /** 선택 링 의도만 즉시 갱신(패널 지연과 무관). 클릭 확정 시 호출. */
  setSelectIntent: (id: string | null) => void;
}

export const createProjectNavigationSlice = (set: SetGraph, get: GetGraph): ProjectNavigationSlice => ({
  setCanvasVisibleNodeIds: (ids) =>
    set((state) => {
      const prev = state.canvasVisibleNodeIds;
      const prevKeys = Object.keys(prev);
      // 동일 집합이면 no-op (BubbleMap 이 매 렌더마다 호출해도 리렌더 루프 방지)
      if (prevKeys.length === ids.length && ids.every((id) => prev[id])) return state;
      const next: Record<string, true> = {};
      for (const id of ids) next[id] = true;
      return { canvasVisibleNodeIds: next };
    }),

  // §5.10 — "메인 캔버스로"는 내부 뷰(휴지통)에서도 빠져나온다(interiorView 를 안 지우면 홈에서 휴지통 안이 그려진다).
  goToMain: () => set({ currentFolderId: null, navStack: [], interiorView: null, selectedNodeId: null, selectIntentId: null }),

  enterFolder: (folderId) =>
    set((state) => ({
      currentFolderId: folderId,
      navStack: state.currentFolderId
        ? [...state.navStack, state.currentFolderId]
        : [],
      selectedNodeId: null,
      selectIntentId: null,
    })),

  enterFolderDeep: (folderId) =>
    set((state) => {
      // 타겟 폴더의 path에서 중간 폴더들 찾아서 스택 구성
      let targetPath: string | undefined;
      for (const items of Object.values(state.children)) {
        const found = items.find((f) => f.id === folderId);
        if (found) { targetPath = found.path; break; }
      }
      if (!targetPath) {
        const top = state.topFolders.find((f) => f.id === folderId);
        if (top) targetPath = top.path;
      }

      if (!targetPath) {
        return { currentFolderId: folderId, navStack: [], selectedNodeId: null, selectIntentId: null };
      }

      // path 세그먼트로 중간 폴더 ID 수집
      const segments = targetPath.split('/');
      const stack: string[] = [];

      for (let i = 1; i < segments.length; i++) {
        const ancestorPath = segments.slice(0, i).join('/');
        // topFolders에서 찾기
        const top = state.topFolders.find((f) => f.path === ancestorPath);
        if (top) { stack.push(top.id); continue; }
        // children에서 찾기
        for (const items of Object.values(state.children)) {
          const found = items.find((f) => f.path === ancestorPath);
          if (found) { stack.push(found.id); break; }
        }
      }

      return { currentFolderId: folderId, navStack: stack, selectedNodeId: null, selectIntentId: null };
    }),

  goBack: () =>
    set((state) => {
      const stack = [...state.navStack];
      const prev = stack.pop() ?? null;
      return {
        currentFolderId: prev,
        navStack: stack,
        selectedNodeId: null,
        selectIntentId: null,
      };
    }),

  setActiveProject: (name) => {
    saveActiveProject(name);
    // 서버 appState 는 projectId(경로) 키 — 표시명을 path 로 바꿔 기록한다. fire-and-forget.
    const st = get();
    const pid = st.projects[name]?.path ?? st.stubProjects[name]?.project.path ?? null;
    if (pid) void get().patchAppState({ lastActiveProject: pid });
    return set((state) => ({
      activeProject: name,
      currentProject: state.projects[name] ?? null,
      currentFolderId: null,
      navStack: [],
      selectedNodeId: null,
      selectIntentId: null,
      // 엣지 선택도 노드처럼 따라가지 않는다. 독립 창이 앞 프로젝트를 구독 범위에 붙들면 그 엣지가
      //   스토어에 남아 DetailPanel 이 옮겨 간 프로젝트 위에 앞 프로젝트의 엣지를 띄우고, 그 [편집]이
      //   설정창을 이쪽 프로젝트 소속으로 다시 연다(`taskEdgePopupOwner.ts`).
      selectedTaskEdgeId: null,
      activeIframeId: null,
      // §5.10 — 프로젝트 전환 시 내부(휴지통) 뷰는 리셋(전역 전이 상태, 영속 X).
      interiorView: null,
    }));
  },
  stopProjectAgents: async (projectId, scope = 'project') => {
    // 중지에 실패해도 닫기 자체는 진행한다(여기서 멈추면 탭이 안 닫히는 것으로 보인다). 대신 알린다 —
    //   말이 없으면 다 멈춘 줄 알고 탭을 닫은 채 에이전트가 계속 돈다.
    await requestNotify(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}/stop-agents`, 'POST', { scope }, { title: 'header.tab.stopAgentsFailed' });
  },
  closeProject: async (projectId, name) => {
    // 표시명(로컬 활성탭 전환용) — 생략 시 projectId 로 역추론.
    const s0 = get();
    const pk = npStore(projectId);
    const displayName = name
      ?? Object.keys(s0.projects).find((k) => npStore(s0.projects[k]!.path) === pk)
      ?? Object.keys(s0.stubProjects).find((k) => npStore(s0.stubProjects[k]!.project.path) === pk)
      ?? projectId;

    // §5.4 #14 — **× 를 누른 즉시 탭이 사라진다**(응답·스냅샷 배치를 기다리면 "눌렀는데 그대로"). 닫는 중 표시를 먼저 세우고, 활성 탭이면 옆 탭으로 옮긴다.
    set((state) => {
      const closing: Record<string, number> = { ...state.closingProjectPaths, [pk]: Date.now() };
      if (state.activeProject !== displayName) return { closingProjectPaths: closing };
      // 다음 활성 탭 — 닫는 중인 것들은 후보에서 뺀다(연속으로 닫아도 사라진 탭으로 넘어가지 않게).
      const alive = (p: string, path: string | undefined): boolean =>
        p !== displayName && !!path && !closing[npStore(path)];
      const nextHydrated = Object.keys(state.projects).find((p) => alive(p, state.projects[p]?.path)) ?? null;
      const nextStub = Object.keys(state.stubProjects).find((p) => alive(p, state.stubProjects[p]?.project.path)) ?? null;
      const next = nextHydrated ?? nextStub;
      saveActiveProject(next);
      return {
        closingProjectPaths: closing,
        activeProject: next,
        currentProject: next ? (state.projects[next] ?? null) : null,
        currentFolderId: null,
        navStack: [],
        selectedNodeId: null,
        selectIntentId: null,
      };
    });

    // 닫는 중 표시 해제 — 서버가 닫기를 받아주지 않았을 때 탭을 되돌리는 유일한 경로.
    const unmark = (): void => set((state) => {
      if (!state.closingProjectPaths[pk]) return {};
      const next = { ...state.closingProjectPaths };
      delete next[pk];
      return { closingProjectPaths: next };
    });

    // 식별 = projectId(경로). 서버 resolveProjectRef 가 path 를 해소한다.
    const closed = await requestNotify(`${API_BASE}/api/projects/${encodeURIComponent(projectId)}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!closed.ok) {
      // 404 = 서버가 이미 모르는 프로젝트 = 닫힌 것이므로 표시를 걷지 않는다(같은 탭을 두 번
      // 닫는 요청이 겹쳐도 탭이 도로 나타나지 않게). 그 밖의 실패·끊김만 되돌린다.
      if (closed.status !== 404) unmark();
      return;
    }
    // unload-project WS 발송 — 서버가 인메모리 그래프 해제 + broadcast.
    // projectName 에 projectId(경로) 전달 — 서버 unloadProject 가 ref 해소.
    const wsSend = get()._wsSend;
    if (wsSend) {
      wsSend({ type: 'unload-project', timestamp: Date.now(), payload: { projectName: projectId } });
    }
  },
  hydrateProject: (name) => {
    set((s) => {
      if (s.hydratingProjects[name]) return {};
      return { hydratingProjects: { ...s.hydratingProjects, [name]: true } };
    });
    const wsSend = get()._wsSend;
    if (wsSend) {
      wsSend({ type: 'hydrate-project', timestamp: Date.now(), payload: { projectName: name } });
    }
  },
  // ⚠ 이 액션은 `loadSnapshot`(= 서버가 준 hydrated `projects`) **다음에** 불린다(useWebSocket).
  //   닫는 중 표시를 그 두 목록의 합집합으로 정리하는 자리가 여기인 이유다 — stub 만 보고 판정하면
  //   hydrated 로 살아 있는 프로젝트를 "사라졌다"로 읽는다.
  applyStubProjects: (stubs) => set((state) => {
    const closing = pruneClosingProjects(state.closingProjectPaths, [
      ...Object.values(state.projects).map((p) => p.path),
      ...Object.values(stubs).map((m) => m.project.path),
    ]);
    return closing === state.closingProjectPaths
      ? { stubProjects: stubs }
      : { stubProjects: stubs, closingProjectPaths: closing };
  }),
  onProjectHydrated: (name, success, reason) => {
    set((s) => {
      const next = { ...s.hydratingProjects };
      delete next[name];
      return { hydratingProjects: next };
    });
    if (!success) {
      console.warn(`[Vibisual] hydrate-project failed: ${name}${reason ? ` (${reason})` : ''}`);
    }
    // hydrate 성공 시 activeProject 전환은 다음 graph_snapshot broadcast에서 자동 반영
  },
  onProjectUnloaded: (name) => {
    // stub 강등은 다음 graph_snapshot broadcast에서 자동 반영.
    // 닫은 프로젝트가 현재 활성 탭이면 다른 hydrated 또는 stub로 전환
    set((s) => {
      if (s.activeProject !== name) return {};
      const remaining = Object.keys(s.projects).filter((p) => p !== name);
      const nextHydrated = remaining[0] ?? null;
      const nextStub = Object.keys(s.stubProjects)[0] ?? null;
      const next = nextHydrated ?? nextStub;
      saveActiveProject(next);
      return {
        activeProject: next,
        currentProject: next ? (s.projects[next] ?? null) : null,
        currentFolderId: null,
        navStack: [],
        selectedNodeId: null,
        selectIntentId: null,
      };
    });
  },
  selectNode: (id) => set({ selectedNodeId: id, selectIntentId: id, selectedTaskEdgeId: null, selectedCommentBoxId: null, selectedCaptureBubbleId: null, selectedAppBubbleId: null, selectedPlayBubbleId: null, selectedSpecDocId: null, selectedLabRunId: null, selectedShelfBubbleId: null }),
  setSelectIntent: (id) => set({ selectIntentId: id }),
  // 작업 엣지는 버블이 아니라 선(線)이라 선택 링을 쓰지 않는다 — 고른 순간 버블 쪽 링은 내려간다.
  selectTaskEdge: (id) => set({ selectedTaskEdgeId: id, selectedNodeId: null, selectIntentId: null, selectedCommentBoxId: null, selectedCaptureBubbleId: null, selectedAppBubbleId: null, selectedPlayBubbleId: null, selectedSpecDocId: null, selectedLabRunId: null, selectedShelfBubbleId: null }),
  // ⚠ 아래 store 채널 선택들은 `selectIntentId`(캔버스 공용 선택 링)를 **자기 id 로 채운다** — 비우면 더블클릭 지연(`bubbleSelectGesture`) 동안
  // 링이 안 뜨고 에이전트 버블과 손버릇이 갈린다.
  selectCommentBox: (id) => set({ selectedCommentBoxId: id, selectedNodeId: null, selectIntentId: id, selectedTaskEdgeId: null, selectedCaptureBubbleId: null, selectedAppBubbleId: null, selectedPlayBubbleId: null, selectedSpecDocId: null, selectedLabRunId: null, selectedShelfBubbleId: null }),
  selectCaptureBubble: (id) => set({ selectedCaptureBubbleId: id, selectedNodeId: null, selectIntentId: id, selectedTaskEdgeId: null, selectedCommentBoxId: null, selectedAppBubbleId: null, selectedPlayBubbleId: null, selectedSpecDocId: null, selectedLabRunId: null, selectedShelfBubbleId: null }),
  // §5.13 (M) — 앱 버블 선택. 다른 선택과 배타 — 캔버스 선택은 언제나 하나여야 Delete 키가 무엇을 지울지 분명하다.
  selectAppBubble: (id) => set({ selectedAppBubbleId: id, selectedNodeId: null, selectIntentId: id, selectedTaskEdgeId: null, selectedCommentBoxId: null, selectedCaptureBubbleId: null, selectedPlayBubbleId: null, selectedSpecDocId: null, selectedLabRunId: null, selectedShelfBubbleId: null }),
  // 선택 채널 조정 — store 채널만 비운다(`selectedNodeId` 는 그대로). 네이티브 버블의 `selectIntentId` 는 두되, **내리는 store 채널이
  // 그 칸을 들고 있었으면** 함께 비운다(안 그러면 링만 남는다 — 박스 드래그 선택).
  clearElementSelection: () => set((s) => ({
    selectIntentId: isStoreChannelSelection(s, s.selectIntentId) ? null : s.selectIntentId,
    selectedTaskEdgeId: null,
    selectedCommentBoxId: null,
    selectedCaptureBubbleId: null,
    selectedAppBubbleId: null,
    selectedPlayBubbleId: null,
    selectedSpecDocId: null,
    selectedLabRunId: null,
    selectedShelfBubbleId: null,
  })),
});
