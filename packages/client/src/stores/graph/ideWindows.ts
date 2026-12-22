/** §5.5 #17-6 — IDE 창을 열고 닫고 앞으로 세운다. */
import { isReadOnlyHookAgent } from '@vibisual/shared';
import { guardIDEEditorClose } from '../ideEditorClose.js';
import { IDE_DOCK, IDE_MAX_PANES } from '../../components/IDE/ideDockLayout.js';
import { handoffPanePatch } from '../idePaneHandoff.js';
import { agentIDEPaneKey, hasAppIDEPane, isOverlayWindowHash, resolveOpenIDEDestination } from '../detachedIDEFocus.js';
import { forgetIDEEditorTabs, rememberIDEEditorTabs, restoreIDEEditorTabs } from '../ideEditorReopen.js';
import { resolveLocalEntry } from '../../components/LocalModel/localModelEntry.js';
import { resolveCodexEntry } from '../../components/Codex/codexModelEntry.js';
import { resolveClaudeEntry, windowHostsSetupGates } from '../../components/Auth/setupGateFlow.js';
import { migrateIDEViewType, settleDockGrowth, type IDEOverlayState } from './ideOverlayState.js';
import { resolvePaneKey, selectRenderedIDEPanes, idePaneKeySeq } from './idePaneSelectors.js';
import { type HandoffTarget, type IDEPaneHandoff } from '../idePaneHandoff.js';
import { type IDEFocusTarget } from '../detachedIDEFocus.js';
import { type IDEEditorReopenState } from '../ideEditorReopen.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface IDEWindowSlice {
  /** IDE 오버레이 상태 — 프로젝트별 독립 슬롯 (projectId → state). 활성 탭의 슬롯만 화면에 노출. */
  ideOverlays: Record<string, IDEOverlayState>;
  /**
   * §5.5 #17-1 — 창 순번·앞뒤 도장 발급기(단조 증가). 팬 키(`<projectId>::ide-N`)와
   * 앞뒤 도장(`z`)을 같은 자리에서 받아 두 값이 어긋나지 않게 한다.
   */
  idePaneSeq: number;
  /** §5.5 #17-27 ⑦ — 닫은 창의 편집 탭. 프로젝트·에이전트별 휘발 기억(본문은 보관하지 않는다). */
  closedIDEEditorTabs: IDEEditorReopenState[];
  /**
   * IDE 창을 연다. `pane: 'new'` 면 **새 창**(캔버스 버블 더블클릭), 기본은 열린 창의 **자리를 재사용**(북마크 점프처럼 쌓이면 안 되는 곳).
   * 그 에이전트를 이미 띄운 창이 있으면 그 창을 앞으로 올린다.
   */
  openIDEOverlay: (
    agentId: string,
    opts?: {
      pane?: 'new' | 'reuse';
      /** §5.5 #17-6 (H) — 다른 창에서 **건너온 창 상태**(편집 탭·뷰·세션·붙은 변). 있으면 그 상태로 연다(앱 안 ↔ 독립 창 왕복에 하던 일이 이어진다). */
      handoff?: IDEPaneHandoff | null;
      /** 그 짐 중 무엇을 물려받을지 — 독립 창은 붙은 변·창 안 좌표를 물려받지 않는다. */
      handoffTarget?: HandoffTarget;
      /**
       * §5.5 #17-6 — **밖에서 앱 안으로 되돌아오는 길**(되돌리기 · 합치기 · 꺼내기 실패 복구). 밖 창을 앞으로 세우는 기본 갈래의 예외다 —
       * 그 창은 닫히는 중에도 목록에 남아, 걸리면 되돌리기가 자기 자신을 포커스하고 앱 안엔 아무것도 서지 않는다.
       */
      redock?: boolean;
      /**
       * §5.5 #17-6 (H-27) ⑦ — **그 창에 세울 세션**(북마크면 위치까지). 앱 안이면 그 에이전트의 창에, 밖이면 그 창의 렌더에 건넨다 —
       * 연 **다음에** 키 없이 `setIDEActiveSession` 을 부르면 밖으로 간 판에는 앱 안 **남의 창**에 그 세션이 선다.
       */
      focus?: IDEFocusTarget;
    },
  ) => void;
  /** 창 하나를 닫는다. 창 인계는 옛 탭을 기억하지 않는다(그 뒤의 최신 상태는 건너간 창의 것). */
  closeIDEOverlay: (paneKey?: string | null, opts?: { rememberEditorTabs?: boolean; beforeClose?: () => void }) => void;
  /** 그 창을 맨 앞으로(겹칠 때 앞뒤 + 상한 초과 시 재사용 대상 판정에 함께 쓰인다). */
  focusIDEPane: (paneKey: string) => void;
  /** 레이아웃이 **밖에서** 바뀐 세대 — 오르면 창 컴포넌트가 자기 모양(로컬 상태)을 스토어에서 다시 읽는다(없으면 프리셋이 화면에 안 닿는다). */
  ideLayoutEpoch: number;
  /** (판올림 번호 발급 대기) 다음(+1)/이전(-1) 창을 앞으로 — 겹쳐 쌓인 창을 키보드로 훑는 자리. */
  cycleIDEPaneFocus: (dir: 1 | -1) => void;
}

export const createIDEWindowSlice = (set: SetGraph, get: GetGraph): IDEWindowSlice => ({
  ideOverlays: {},
  closedIDEEditorTabs: [],
  idePaneSeq: 0,
  ideLayoutEpoch: 0,
  openIDEOverlay: (agentId, opts) => {
    // §5.5 #17-6 — **밖에 이미 서 있는 IDE 창은 다시 열지 않고** 앞으로 세운다(같은 IDE 가 두 곳에 뜨면 안 된다 — (H)).
    // 판정·실행은 여기 한 곳(손잡이마다 두면 새 손잡이가 또 두 벌을 만든다). 규칙은 `detachedIDEFocus.ts` 가 쥔다.
    const overlayApi = typeof window !== 'undefined' ? window.api?.overlay : undefined;
    const ideDestination = resolveOpenIDEDestination({
      agentId,
      overlays: get().overlayWindows,
      selfIsOverlayWindow: typeof window !== 'undefined' && isOverlayWindowHash(window.location.hash),
      redock: opts?.redock === true,
      hasOverlayApi: !!overlayApi?.open,
      // (H-27) ⓐ 슬롯 주인은 아래 `set` 의 `ownerProject` 와 같은 순서다 — 그래야 `already` 와 같은 창을 본다.
      appHasPane: hasAppIDEPane(
        Object.values(get().ideOverlays),
        get().activeProject ?? get().agentProjects[agentId],
        agentId,
      ),
      overlaysVisible: get().overlaysVisible,
    });
    if (ideDestination.kind === 'detached') {
      // `expanded: true` 인 까닭 — ① **접힌 버블**이면 main 재사용 갈래가 [IDE 열기]로 편다(§17-6 (H-27) ③)
      // ② 전역 표시 토글이 꺼져 있었으면 **켜고** 보여 준다(§17-6 (D)(H-3) — 창만 보이면 스위치와 어긋난다).
      void overlayApi?.open({
        agentId: ideDestination.agentId,
        projectId: ideDestination.projectId,
        expanded: true,
        // (H-27) ⑦ 세울 세션은 **그 창의 렌더**가 세운다 — 앱 안에는 그 에이전트의 창이 없다.
        ...(opts?.focus ? { focus: opts.focus } : {}),
      }).catch(() => { /* 그 창이 닫히는 중이면 다음 목록 푸시가 정리한다 */ });
      return;
    }
    // §5.19 (B) — All Model 버블은 **여기서** 준비 여부가 갈린다(여는 손잡이가 전부 이리 모인다): 안 됐으면 설치 창, 모델이 있는데
    // 안 물었으면 매고 들어간다(bindLocalModel 이 다시 부른다). §5.25 (B) — **kind 로 가른다** — `!!provider` 면 코덱스 버블이 All Model 설치 창을 연다.
    const entryConfig = get().agentConfigs[agentId];
    const providerKind = entryConfig?.provider?.kind;
    // MCP 는 클로드 CLI 에 매인 자리라 **프로바이더 버블 전체**(로컬·코덱스)에서 뺀다.
    const isProviderAgent = providerKind !== undefined;
    if (providerKind === 'local-llama') {
      const decision = resolveLocalEntry(entryConfig, get().localLlm);
      if (decision.kind === 'setup') {
        set({ localModelWindow: { agentId } });
        return;
      }
      if (decision.kind === 'bind') {
        get().bindLocalModel(agentId, decision.model.id, decision.model.name);
        return;
      }
    } else if (providerKind === 'codex-cli') {
      const now = get();
      const decision = resolveCodexEntry(entryConfig, {
        setup: now.codexSetup,
        auth: now.codexAuth,
        models: now.codexModels?.models,
      });
      if (decision.kind === 'setup') {
        now.setCodexSetupGate({ forced: true, dismissed: false });
        return;
      }
      if (decision.kind === 'login') {
        now.setCodexLoginGate({ forced: true, dismissed: false });
        return;
      }
    } else if (providerKind === undefined && !opts?.handoff && !opts?.redock) {
      // §5.25 (C) — 클로드 버블도 눌렀을 때 판정한다(기본 엔진 무관). 앱이 돌리는 버블만 — 훅 버블은 바깥 CLI 의 기록이다.
      //   창 이동(handoff·redock)은 진입이 아니고, 설치·로그인 창이 없는 별창에서 막으면 아무 창도 없이 IDE 만 안 열린다.
      const now = get();
      const entryAgent = now.nodeMap[agentId] ?? now.agents.find((a) => a.id === agentId);
      const decision = !isReadOnlyHookAgent(entryAgent)
        && windowHostsSetupGates(typeof window !== 'undefined' ? window.location.hash : '')
        ? resolveClaudeEntry({ setup: now.claudeSetup, auth: now.claudeAuth })
        : 'ide';
      if (decision !== 'ide') {
        set({ claudeEntryAgentId: agentId });
        if (decision === 'setup') now.setSetupGate({ forced: true, dismissed: false });
        else now.setLoginGate({ forced: true, dismissed: false });
        return;
      }
    }
    // §5.5 #17-6 (H) — 다른 창에서 건너온 짐을 **슬롯을 세우기 전에** 조각으로 편다.
    //   뷰 이름은 여기서 한 번 가린다(`migrateIDEViewType`) — 건너온 값이라 아는 뷰라는 보장이 없고,
    //   모르는 뷰를 그대로 넣으면 활동바가 아무것도 안 고른 빈 화면이 된다.
    const handoffPatch = opts?.handoff
      ? handoffPanePatch(opts.handoff, opts.handoffTarget ?? 'app')
      : null;
    const handoffView = opts?.handoff ? migrateIDEViewType(opts.handoff.activeView) : null;
    set((state) => {
      // 우선순위: (1) 마지막 활성 서브에이전트 → (2) Default 서브에이전트 → (3) null
      const subAgents = state.subAgents[agentId] ?? [];
      const exists = (subId: string): boolean => subAgents.some((s) => s.id === subId);
      const lastActive = state.selectedSubByAgent[agentId];
      const defaultSub = state.defaultSubAgents[agentId];
      const initialSession =
        (lastActive && exists(lastActive) ? lastActive : null)
        ?? (defaultSub && exists(defaultSub) ? defaultSub : null);
      // IDE 오버레이는 activeProject 슬롯에 산다(다른 변경자가 모두 그 키를 쓴다). agentProjects 로 쓰지 마라 — 워크트리로 옮긴 에이전트는
      // 워크트리명인데 드릴다운해도 activeProject 는 부모라 IDE 가 안 열린다. 교차 프로젝트 열기는 먼저 setActiveProject 로 탭을 바꾼다.
      const ownerProject = state.activeProject ?? state.agentProjects[agentId];
      if (!ownerProject) return {}; // 소속 프로젝트 미상이면 무시

      const panes = Object.values(state.ideOverlays).filter((o) => o.projectId === ownerProject && !!o.agentId);
      const seq = state.idePaneSeq + 1;

      // 그 에이전트를 이미 띄운 창이 있으면 **두 벌로 만들지 않는다** — 앞으로 올리기만.
      //   (같은 버블을 두 번 더블클릭했을 때 똑같은 창이 둘 서면 어느 쪽이 진짜인지 알 수 없다.)
      const already = panes.find((o) => o.agentId === agentId);
      if (already) {
        // 접혀 있던 창이면 펴서 보여 준다 — 안 그러면 눌렀는데 아무 일도 안 일어난 것처럼 보인다.
        //   §5.5 #17-6 (H) — 짐을 지고 왔으면 **그 자리에서** 이어 붙인다(밖에서 돌아온 창이
        //   이미 서 있던 슬롯을 만났을 때. 안 그러면 되돌아온 창만 옛 상태로 남는다).
        return {
          idePaneSeq: seq,
          ideOverlays: {
            ...state.ideOverlays,
            [already.paneKey]: {
              ...already,
              ...(handoffPatch ?? {}),
              ...(handoffView ? { activeView: handoffView } : {}),
              z: seq,
              collapsed: false,
            },
          },
        };
      }

      // 어느 자리에 여나: ① 주 창(키=projectId)이 비면 그 자리 ② `pane:'new'` 면 새 창 — 상한을 넘으면 **가장 오래 안 만진 창** 재사용(§3.2.3 — 캡은 개수에)
      // ③ 그 밖(북마크·지휘통제실·콘티)은 맨 앞 창의 자리를 교체.
      const primary = state.ideOverlays[ownerProject];
      let targetKey: string;
      let prev: IDEOverlayState | undefined;
      if (!primary?.agentId) {
        targetKey = ownerProject;
        prev = primary;
      } else if (opts?.pane === 'new' && panes.length < IDE_MAX_PANES) {
        targetKey = `${ownerProject}::ide-${seq}`;
        prev = undefined;
      } else if (opts?.pane === 'new') {
        const lru = [...panes].sort((a, b) => a.z - b.z)[0]!;
        targetKey = lru.paneKey;
        prev = lru;
      } else {
        const mru = [...panes].sort((a, b) => b.z - a.z)[0] ?? primary;
        targetKey = mru.paneKey;
        prev = mru;
      }

      // §5.5 #17-1 — 자리를 재사용할 때는 붙어 있던 변·두께·순서를 이어받는다(붙여 둔 창에서 에이전트만 갈아 끼운다).
      const keepDock = !!prev?.agentId && !!prev.dockSide;
      // 새로 서는 창이 프로젝트의 첫 창이 아니면 **플로팅**으로 뜬다 — 모달은 캔버스를 통째로 덮어
      //   "옆에 놓고 같이 본다"는 목적과 정면으로 어긋난다.
      const openMode: 'modal' | 'floating' = keepDock || panes.length > 0 ? 'floating' : 'modal';
      const savedTabs = state.closedIDEEditorTabs.find((entry) => entry.projectId === ownerProject && entry.agentId === agentId);
      // 새로 건너온 짐이 최우선이다. 꺼낸 기억은 지워 직접 닫은 탭이 다음에 되살아나지 않게 한다.
      const restoredTabs = savedTabs && !handoffPatch
        ? restoreIDEEditorTabs(savedTabs, initialSession, subAgents.map((sub) => sub.id))
        : null;
      const remainingTabs = forgetIDEEditorTabs(state.closedIDEEditorTabs, ownerProject, agentId);
      return {
        idePaneSeq: seq,
        closedIDEEditorTabs: prev?.agentId ? rememberIDEEditorTabs(remainingTabs, prev) : remainingTabs,
        ideOverlays: {
          ...state.ideOverlays,
          [targetKey]: {
            agentId,
            paneKey: targetKey,
            projectId: ownerProject,
            activeSessionId: initialSession,
            // §5.19 (G) · §5.25 (J) — 프로바이더 버블의 IDE 에는 MCP 항목 자체가 없다(클로드 CLI 에 매인 자리).
            //   첫 화면은 프로바이더와 무관하게 뜻이 통하는 파일 탐색기다.
            activeView: isProviderAgent ? 'files' : 'mcp',
            sidebarCollapsed: true,
            dockSide: keepDock ? prev!.dockSide : null,
            dockSize: keepDock ? prev!.dockSize : IDE_DOCK.DEFAULT_SIZE.x,
            dockOrder: keepDock ? prev!.dockOrder : 0,
            dockSpan: keepDock ? prev!.dockSpan : 1,
            z: seq,
            float: keepDock ? prev?.float ?? null : null,
            // 붙어 있던 자리를 이어받는 재사용이면 **최대화도 그 자리의 성질**이다(우측에 붙여 크게
            //   펴 둔 창에서 버블만 갈아 끼우는 종전 패턴 — 갈아 끼울 때마다 크기가 줄면 안 된다).
            maximized: keepDock ? prev?.maximized ?? false : false,
            collapsed: false,
            openMode,
            // §5.5 #17-27 ⑦ — 처음 여는 주인은 빈 상태, 다시 여는 주인은 아래 기억으로 복원한다.
            editorFiles: [],
            activeEditorPath: null,
            // §5.5 #17-27 ①-1 — 자리를 재사용하면 그 창이 판 때문에 넓힌 기억도 함께 넘어온다. 창 컴포넌트는 같은
            //   슬롯 키 아래 그대로 서 있고, 판이 비는 순간 이 기억으로 넓힌 만큼 되돌린다(지우면 넓힌 폭이 남는다).
            editorRoom: prev?.editorRoom ?? null,
            // §5.5 #17-27 ⑯ — 세션 묶음·고정은 주인의 것이다. 이전 버블 것은 기억에 접고 자기 것만 복원한다.
            editorPinned: false,
            editorTabsBySession: {},
            // §5.5 #17-17 ⑪(k) — 무대도 편집창과 같다. 버블이 갈리면 그 무대는 남의 목표를 그리던
            //   것이라 닫고 시작한다(도킹·최대화처럼 "그 자리의 성질"이 아니라 그 세션의 내용이다).
            stageOpen: false,
            ...(restoredTabs ?? {}),
            // §5.5 #17-6 (H) — 짐을 지고 온 창은 **위 초기값 대신** 그 상태로 선다(맨 끝에 덮는다).
            //   창을 연 다음에 고치면 첫 프레임에 빈 창이 한 번 보였다가 바뀐다.
            ...(handoffPatch ?? {}),
            ...(handoffView ? { activeView: handoffView } : {}),
          },
        },
      };
    });
    // §5.5 #17-6 (H-27) ⑦ — **그 에이전트의 창**에만 세운다(키 없이면 맨 앞 남의 창이 바뀐다). 같은 세션이어도 부른다(한도 정지 확인 — #17-47 ①).
    // 북마크 자리는 세션이 선 **다음에** 건넨다.
    const focus = opts?.focus;
    if (focus) {
      const after = get();
      const paneKey = agentIDEPaneKey(
        Object.values(after.ideOverlays),
        after.activeProject ?? after.agentProjects[agentId],
        agentId,
      );
      if (paneKey) {
        after.setIDEActiveSession(focus.sessionId, paneKey);
        const bookmark = focus.bookmark;
        if (bookmark) {
          set((s) => ({
            bookmarkScrollTarget: {
              sessionId: focus.sessionId,
              text: bookmark.text,
              ...(bookmark.anchorId !== undefined ? { anchorId: bookmark.anchorId } : {}),
              nonce: (s.bookmarkScrollTarget?.nonce ?? 0) + 1,
            },
          }));
        }
      }
    }
  },
  closeIDEOverlay: (paneKey, opts) => {
    const key = resolvePaneKey(get(), paneKey);
    const owner = key ? get().ideOverlays[key] : undefined;
    if (!key || !owner) { opts?.beforeClose?.(); return; }
    const close = (): void => {
      opts?.beforeClose?.();
      set((state) => {
        // 닫기는 그 창 하나만. 키를 안 주면 종전대로 활성 프로젝트의 주 창.
        //   슬롯은 제거하되 편집 탭은 주인별로 기억한다(다른 창은 그대로 남는다).
        const cur = state.ideOverlays[key];
        if (!cur) return {};
        const next = { ...state.ideOverlays };
        delete next[key];
        // §5.5 #17-27 ①-1 — 판 때문에 넓힌 **변 두께**는 창과 함께 사라지지 않는다(같은 변의 창들이 나눠 쓴다).
        //   판을 닫을 때와 같은 규칙으로 돌려준다 — 안 그러면 판을 연 채 창을 닫았을 때 옆 창이 넓힌 두께로 남았다.
        const g = cur.editorRoom?.growth;
        const settled = g?.kind === 'dock' ? settleDockGrowth(next, cur, g) : null;
        // §5.5 #17-25 — 라이트박스는 **연 창**의 것이다(`origin.slot`). 창과 함께 내린다 — 남기면 그릴 호스트가 없는 채로
        //   store 에 떠 있다가, 같은 창을 다시 열 때 지난 그림이 느닷없이 뜬다.
        const lightboxGone = state.imageLightbox?.origin.slot === key;
        return {
          ideOverlays: settled ?? next,
          closedIDEEditorTabs: opts?.rememberEditorTabs === false && cur.agentId && cur.projectId
            ? forgetIDEEditorTabs(state.closedIDEEditorTabs, cur.projectId, cur.agentId)
            : rememberIDEEditorTabs(state.closedIDEEditorTabs, cur),
          ...(lightboxGone ? { imageLightbox: null } : {}),
        };
      });
    };
    // A completed handoff already moved the tab owner to another renderer. Do not interrupt it here.
    if (opts?.rememberEditorTabs === false) { close(); return; }
    guardIDEEditorClose(key, () => {
      const current = get().ideOverlays[key];
      if (!current) return {};
      const files = [...current.editorFiles, ...Object.values(current.editorTabsBySession).flatMap((stash) => stash.files)];
      return Object.fromEntries(files.filter((file) => file.dirty).map((file) => [file.relPath, file.absPath]));
    }, () => {
      const current = get().ideOverlays[key];
      return current?.agentId === owner.agentId && current?.projectId === owner.projectId;
    }, close);
  },
  focusIDEPane: (paneKey) => set((s) => {
    const cur = s.ideOverlays[paneKey];
    if (!cur) return {};
    // 이미 맨 앞이면 도장을 새로 찍지 않는다 — 클릭마다 상태가 바뀌면 리렌더만 늘어난다.
    const front = Object.values(s.ideOverlays).reduce((m, o) => (o.projectId === cur.projectId && o.z > m ? o.z : m), -1);
    if (cur.z >= front) return {};
    const seq = s.idePaneSeq + 1;
    return { idePaneSeq: seq, ideOverlays: { ...s.ideOverlays, [paneKey]: { ...cur, z: seq } } };
  }),
  cycleIDEPaneFocus: (dir) => set((s) => {
    // 순서는 **열린 순번**으로 고정한다 — 앞뒤 도장으로 돌면 누를 때마다 두 창 사이만 오간다.
    const list = selectRenderedIDEPanes(s)
      .filter((o) => !!o.agentId && !!s.nodeMap[o.agentId!])
      .sort((a, b) => idePaneKeySeq(a.paneKey) - idePaneKeySeq(b.paneKey));
    if (list.length <= 1) return {};
    let frontIdx = 0;
    let bestZ = Number.NEGATIVE_INFINITY;
    list.forEach((o, i) => { if (o.z > bestZ) { bestZ = o.z; frontIdx = i; } });
    const target = list[(frontIdx + (dir > 0 ? 1 : list.length - 1)) % list.length]!;
    const seq = s.idePaneSeq + 1;
    return { idePaneSeq: seq, ideOverlays: { ...s.ideOverlays, [target.paneKey]: { ...target, z: seq } } };
  }),
});
