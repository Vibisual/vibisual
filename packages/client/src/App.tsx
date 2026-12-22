import { useEffect, useCallback } from 'react';
import { useDetachedSync } from './hooks/useDetachedSync.js';
import { useOverlaySync } from './hooks/useOverlaySync.js';
import { useOverlayReveal } from './hooks/useOverlayReveal.js';
import { useDetachedFollowRelease } from './hooks/useDetachedFollowRelease.js';
import { useCommandCenterReveal } from './hooks/useCommandCenterReveal.js';
import { useShellFolderOpen } from './hooks/useShellFolderOpen.js';
import { useMobileBackAsEscape } from './hooks/useMobileBackAsEscape.js';
import { useLowPowerMode } from './hooks/useIsMobile.js';
import { useProjectImmersion } from './hooks/useProjectImmersion.js';
import { Header } from './components/Layout/Header.js';
import { ImmersiveExitControl } from './components/Layout/ImmersiveExitControl.js';
import { AreaErrorBoundary } from './components/Layout/AreaErrorBoundary.js';
import { AreaFailurePanel } from './components/Layout/AreaFailurePanel.js';
import { GuardedOverlay } from './components/Layout/GuardedOverlay.js';
import { HeaderFailureBar } from './components/Layout/HeaderFailureBar.js';
import { ConnectionBand } from './components/Layout/ConnectionBand.js';
import { BubbleMap } from './components/BubbleMap/BubbleMap.js';
import { CanvasBreadcrumb } from './components/BubbleMap/CanvasBreadcrumb.js';
import { CanvasLoadingHint } from './components/BubbleMap/CanvasLoadingHint.js';
import { TrashToolbar } from './components/BubbleMap/TrashToolbar.js';
import { IframeView } from './components/Layout/IframeView.js';
import { GuardedDetailPanel } from './components/Panel/GuardedDetailPanel.js';
import { GuideWindow } from './components/Guide/GuideWindow.js';
import { OptionsWindowHost } from './components/Options/OptionsWindowHost.js';
import { DebugPanel } from './components/Panel/DebugPanel.js';
import { WorktreeDeleteDialog } from './components/Panel/WorktreeDeleteDialog.js';
import { MediaConvertDialog } from './components/IDE/MediaConvertDialog.js';
import { TrashPurgeDialog } from './components/Panel/TrashPurgeDialog.js';
import { LocalModelWindow } from './components/LocalModel/LocalModelWindow.js';
import { AppWindowHost } from './apps/AppWindow.js';
import { FileWindowHost } from './components/IDE/FileWindow.js';
import { IDEPaneHost } from './components/IDE/IDEPaneHost.js';
import { StubProjectPlaceholder } from './components/Layout/StubProjectPlaceholder.js';
import { PermissionPromptStack } from './components/PermissionPrompt/PermissionPromptStack.js';
import { LoginWindow } from './components/Auth/LoginWindow.js';
import { ClaudeSetupGate, ClaudeSetupBanner } from './components/Auth/ClaudeSetupGate.js';
import { ProjectFolderGate, ProjectFolderBanner } from './components/Auth/ProjectFolderGate.js';
import { EngineChooserGate } from './components/Engine/EngineChooserGate.js';
import { CodexSetupGate, CodexSetupBanner } from './components/Codex/CodexSetupGate.js';
import { CodexLoginWindow } from './components/Codex/CodexLoginWindow.js';
import { useWebSocket } from './hooks/useWebSocket.js';
import { useCodexModelsAutoRefresh } from './hooks/useCodexModelsAutoRefresh.js';
import { useGraphStore } from './stores/graphStore.js';
import { useIDEDockLayout } from './components/IDE/useIDEDockLayout.js';
import { installMainWindowReadySignal } from './utils/mainWindowReady.js';
import { registerIframeTabHost } from './utils/iframeTabHost.js';
import { WS_PATH } from '@vibisual/shared';

const WS_URL = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}${WS_PATH}`;

/** §5.10 — 사용법 가이드 창의 유일한 마운트 지점 — 여는 쪽이 둘이라 각자 그리면 두 벌 뜬다(열림 여부는 스토어 `guideCategory`). */
function GuideWindowHost(): React.JSX.Element | null {
  const category = useGraphStore((s) => s.guideCategory);
  const closeGuide = useGraphStore((s) => s.closeGuide);
  if (!category) return null;
  return <GuideWindow open onClose={closeGuide} initialCategory={category as never} />;
}

export function App(): React.JSX.Element {
  // §5.5 #17-11 ⑦ — 완료음·완료 알림은 **메인 창 하나만** 낸다(부속 셸은 기본값대로 침묵).
  const { status } = useWebSocket(WS_URL, { announceCompletions: true });
  useCodexModelsAutoRefresh();
  // §5.4 #14-1 — detached BrowserWindow 목록을 store 와 sync.
  useDetachedSync();
  // §5.5 #17-6 — 오버레이 위젯 창 목록·전역 토글을 store 와 sync.
  useOverlaySync();
  // §5.5 #17-6 (G) — 오버레이 버블의 "본체로 점프" 신호(메인 창만).
  useOverlayReveal();
  // SCENARIO.md §5.5 #17-6 (H-23) — 밖의 IDE 창이 앱 안으로 들어오는 판의 **뗌을 메인 창도 듣는다**.
  //   그 판은 들어온 순간 창을 숨기는데, 숨는 창은 마우스 캡처를 잃어 제 뗌을 못 듣는다(메인 윈도우 한정).
  useDetachedFollowRelease();
  // §5.12 (D) — 지휘통제실 카드 [이동] 신호(메인 창만).
  useCommandCenterReveal();
  useShellFolderOpen();
  // §4 — 모바일 웹의 back 을 ESC(오버레이·팝업 닫기)로 — 앱 이탈 방지.
  useMobileBackAsEscape();
  // §3.7 · §9 「시작 화면(스플래시)」 — 앱을 켤 때 이 창은 숨긴 채 그린다. 지금 보는 탭의 첫 화면을 다 그리고 조용해지면
  //   main 에 알린다 — 그때 스플래시가 걷히고 이 창이 보인다(메인 윈도우 한정 · 웹 모드에선 아무것도 하지 않는다).
  useEffect(() => installMainWindowReadySignal(), []);
  // §5.23 「더블클릭」 — 이 셸이 iframe 탭 줄을 그린다는 표식. 도메인 버블을 앱 안에서 열 때, 표식이 없는 창(별창·오버레이…)은
  //   보이지 않는 탭을 만드는 대신 바깥 브라우저로 연다(`iframeTabHost.ts`).
  useEffect(() => registerIframeTabHost(), []);
  // §4 — 모바일/터치·동작 줄이기면 root 저전력 클래스로 상시 GPU 부하(애니메이션 엣지·pulse/ping·backdrop-blur)를 끈다(폰 발열). 데스크톱엔 미적용.
  const lowPower = useLowPowerMode();
  useEffect(() => {
    const cls = 'vibisual-low-power';
    document.documentElement.classList.toggle(cls, lowPower);
    return () => document.documentElement.classList.remove(cls);
  }, [lowPower]);
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedTaskEdgeId = useGraphStore((s) => s.selectedTaskEdgeId);
  const selectedCommentBoxId = useGraphStore((s) => s.selectedCommentBoxId);
  const selectedCaptureBubbleId = useGraphStore((s) => s.selectedCaptureBubbleId);
  // §5.13 (M) — 앱 버블도 선택하면 우측 옵션 패널이 뜬다(캡처 버블과 같은 자리).
  const selectedAppBubbleId = useGraphStore((s) => s.selectedAppBubbleId);
  const agentPhase = useGraphStore((s) => s.agentPhase);
  const debugMode = useGraphStore((s) => s.debugMode);
  const activeIframeId = useGraphStore((s) => s.activeIframeId);
  const iframeTabs = useGraphStore((s) => s.iframeTabs);

  const activeProject = useGraphStore((s) => s.activeProject);
  const stubProjects = useGraphStore((s) => s.stubProjects);
  const hydratingProjects = useGraphStore((s) => s.hydratingProjects);

  const activeIframeTab = activeIframeId
    ? iframeTabs.find((t) => t.id === activeIframeId)
    : undefined;

  const activeIsStub = activeProject !== null && !!stubProjects[activeProject];
  const immersive = useProjectImmersion(activeIframeTab || activeIsStub ? null : activeProject);

  // §5.5 #17-1 — 활성 탭 IDE 창이 붙은 변만큼 캔버스를 줄인다(겹치지 않게). 판정은 IDE 가 실제로 그려지는가 — 창과 같은 `useIDEDockLayout` 산식.
  // 도킹 비트로 가르면 에이전트가 스냅샷에서 사라져 AgentIDEOverlay 가 null 일 때도 빈 칸이 화면을 가린다.
  const { insets: dockInsets } = useIDEDockLayout();
  const shrinkForDock = !immersive && !activeIframeTab
    && (dockInsets.left > 0 || dockInsets.right > 0 || dockInsets.top > 0 || dockInsets.bottom > 0);

  // 도크 폭은 여기 `main` 의 marginRight 로만 반영한다 — 전역 `fixed inset-0` 모달/팝업까지 도크를
  //   피해 줄이던 body 신호(data-ide-dock·--ide-dock-width)는 폐기했다. 전면 오버레이는 도킹 여부와
  //   무관하게 창 전체를 덮어야 한다(사유는 index.css §5.5 #17-1 주석).

  // DebugPanel onClose 를 안정 참조로 — 매 렌더 새 함수가 prop 으로 들어가 memo 를 깨지 않도록.
  const closeDebug = useCallback(() => useGraphStore.getState().toggleDebug(), []);

  return (
    // §4 — h-dvh: 모바일 동적 URL 바가 하단(입력창·상태바)을 가리지 않게(Electron 에선 100vh 와 같다).
    <div className="flex h-dvh w-screen flex-col bg-gray-950">
      <ImmersiveExitControl />
      {/* §4 (첫 실행 설치 온보딩) — 게이트를 [나중에]로 닫았을 때 남는 배너. 헤더보다 위에 둬야
          "에이전트를 아직 못 돌린다"는 사실이 화면 맨 처음에 읽힌다. */}
      <div className={immersive ? 'hidden' : 'contents'}>
      {/* §9 「화면 오류는 그 구역 안에 가둔다」 — 아래 구역마다 경계를 둔다. 경계는 DOM 을 더하지 않아 배치가 그대로다. */}
      <AreaErrorBoundary area="header" fallback={(failure) => <HeaderFailureBar failure={failure} />}>
      <ClaudeSetupBanner />
      {/* §5.25 (D) — 코덱스 설치 배너. **코덱스를 고른 사람에게만** 뜬다(다른 엔진을 쓰는 사람의
          화면 위에 늘 떠 있으면 그건 안내가 아니라 광고다). */}
      <CodexSetupBanner />
      {/* §4 (첫 실행 온보딩) ③ — 설치 배너와 같은 자리. 순서 판정이 한 번에 한 칸만 내주므로
          둘이 동시에 뜨지 않는다. */}
      <ProjectFolderBanner />
      <Header connectionStatus={status} agentPhase={agentPhase} />
      </AreaErrorBoundary>
      </div>
      {/* §9 (F) — 끊긴 동안 서는 띠. 머리줄을 감춘 전체 화면에서도 보여야 해서 위 묶음 밖이다. */}
      <ConnectionBand />
      <div className="relative flex flex-1 overflow-hidden">
        {/* DebugPanel — 평소엔 숨김, `~`/` 키로 debugMode 토글 시에만 마운트(꺼지면 비용 0).
            켜져 있을 때의 잦은 리렌더는 DebugPanel 내부 React.memo + 안정 onClose 로 완화. */}
        <div className={immersive ? 'hidden' : 'contents'}>
          {debugMode && (
            <AreaErrorBoundary area="debug-panel" onClose={closeDebug} fallback={(failure) => <AreaFailurePanel failure={failure} layout="column" />}>
              <DebugPanel onClose={closeDebug} />
            </AreaErrorBoundary>
          )}
        </div>
        {/* ⚠ `min-w-0` 필수 — 없으면 가로 flex 의 `min-width:auto` 로 이 칸이 프리뷰 폭 프리셋(1280px·비교 모드)만큼 부풀고, 위 `overflow-hidden` 이
           스크롤바 없이 잘라 프리셋을 되돌릴 조작 줄이 화면 밖으로 밀린다(§5.17). 0 이면 넘침은 프리뷰의 가로 스크롤이 받는다(§7.16). */}
        <main
          className="relative min-w-0 flex-1"
          style={shrinkForDock ? {
            marginLeft: dockInsets.left,
            marginRight: dockInsets.right,
            marginTop: dockInsets.top,
            marginBottom: dockInsets.bottom,
          } : undefined}
        >
          <AreaErrorBoundary area="canvas" resetKeys={[activeProject, activeIframeId, activeIsStub]}>
          {activeIframeTab ? (
            <IframeView url={activeIframeTab.url} tabId={activeIframeTab.id} />
          ) : activeIsStub ? (
            <StubProjectPlaceholder
              projectName={activeProject}
              hydrating={!!hydratingProjects[activeProject]}
              onLoad={() => useGraphStore.getState().hydrateProject(activeProject)}
            />
          ) : (
            <>
              <BubbleMap />
              <CanvasBreadcrumb />
              {/* §9 — 탭을 옮긴 직후 스냅샷이 아직 안 왔을 때 뜨는 조용한 "불러오는 중"(오면 사라진다). */}
              <CanvasLoadingHint />
              {/* §5.10 — 휴지통 안에서만 뜨는 [모두 삭제] 툴바. */}
              <TrashToolbar />
            </>
          )}
          </AreaErrorBoundary>
          <IDEPaneHost canvasVisible={!activeIframeTab && !activeIsStub} />
        </main>
        <div className={immersive ? 'hidden' : 'contents'}>
        {(selectedNodeId !== null || selectedTaskEdgeId !== null || selectedCommentBoxId !== null || selectedCaptureBubbleId !== null || selectedAppBubbleId !== null ) && !activeIframeTab && (
          <GuardedDetailPanel
            onClose={() => {
              const s = useGraphStore.getState();
              s.selectNode(null);
              s.selectTaskEdge(null);
              s.selectCommentBox(null);
              s.selectCaptureBubble(null);
              s.selectAppBubble(null);
            }}
          />
        )}
        </div>
      </div>
      {/* §5.10 — 사용법 가이드. 여는 문이 여럿(File 메뉴 · 메모리 라이브러리 [사용법])이라
          창은 여기서 전역 1회만 마운트하고 열림 여부는 스토어가 들고 있다. */}
      <GuardedOverlay kind="guide"><GuideWindowHost /></GuardedOverlay>
      {/* §5.10 (O) — 옵션 창. 여는 문이 여럿이라 창은 여기서 한 번만 그리고 열림 여부는
          스토어(`optionsCategory`)가 든다 — 가이드와 같은 문법. */}
      <GuardedOverlay kind="options"><OptionsWindowHost /></GuardedOverlay>
      {/* §5.10 — 첫 실행 안내 배너는 두지 않는다 — 자동 목표를 켜는 자리는 활동바 목표 칸의 3층 스위치 하나다. */}
      {/* InspectorOverlay 는 main.tsx 에서 전역 1회 마운트 — 여기서 또 그리면 복사가 두 번 일어난다. */}
      <GuardedOverlay kind="worktreeDelete"><WorktreeDeleteDialog /></GuardedOverlay>
      {/* §5.10 — 휴지통 영구 삭제 확인. 트리거와 같은 창의 스토어를 보므로 캔버스가 있는 셸(App·DetachedShell)마다 마운트한다. */}
      <GuardedOverlay kind="trashPurge"><TrashPurgeDialog /></GuardedOverlay>
      {/* §5.13 (R-8) — 못 읽는 영상·소리를 눌렀을 때 뜨는 변환 팝업(캐시가 있으면 뜨지 않는다). */}
      <GuardedOverlay kind="mediaConvert"><MediaConvertDialog /></GuardedOverlay>
      {/* §5.19 — All Model 창(엔진 설치 + 모델 고르기). 캔버스 우클릭이 여는 유일한 진입이다. */}
      <GuardedOverlay kind="localModel"><LocalModelWindow /></GuardedOverlay>
      {/* §5.13 (S) — 앱 안 창(내부 앱). 여는 문이 넷(버블 더블클릭·우클릭 메뉴·옵션 패널·파일
          클릭)이라 창은 여기서만 그리고 열림 여부는 store 가 든다. 캔버스가 있는 셸마다 하나. */}
      <AppWindowHost />
      {/* §5.5 #17-27 ⑳ — 파일 창(IDE [오른쪽에 표시] 판을 IDE 밖에 따로 세운 창). 캔버스 파일 버블 더블클릭이 연다 —
          열림 여부는 store 가 들고 창은 여기서만 그린다(앱 안 창과 같은 문법). 캔버스가 있는 셸마다 하나. */}
      <FileWindowHost />
      <PermissionPromptStack />
      {/* §4 (첫 실행 설치 온보딩) — 설치 게이트. 로그인보다 **앞** 단계라 z-index 도 위다
          (CLI 가 없으면 로그인 자체가 불가능하다). 로그인과 같은 이유로 메인 창에만 마운트. */}
      {/* §5.25 (C) — 첫 진입 엔진 선택. 설치보다 **앞선 질문**이라 z-index 도 위다(`Z_LAYER.GATE_ENGINE`).
          기본값만 정하고 나머지 둘을 잠그지 않는다 — 셋 다 병행해 쓸 수 있다. */}
      <GuardedOverlay kind="engineChooser"><EngineChooserGate /></GuardedOverlay>
      <GuardedOverlay kind="claudeSetup"><ClaudeSetupGate /></GuardedOverlay>
      {/* §5.25 (D)(E) — 코덱스 설치·로그인. 클로드 것과 같은 층에 나란히 선다. 코덱스를 고른
          적 있는 사용자에게만 저절로 뜨므로, 그 밖에는 이 두 줄이 아무것도 그리지 않는다. */}
      <GuardedOverlay kind="codexSetup"><CodexSetupGate /></GuardedOverlay>
      <GuardedOverlay kind="codexLogin"><CodexLoginWindow /></GuardedOverlay>
      {/* §4 — 로그인 게이트는 main.tsx 가 아니라 여기 — 별창마다 모달이 겹쳐 뜨면 안 된다(로그인은 메인 창에서 한 번). */}
      <GuardedOverlay kind="claudeLogin"><LoginWindow /></GuardedOverlay>
      {/* §4 (첫 실행 온보딩) ③ — 폴더 선택 게이트. 설치·로그인 **다음** 칸이라 z-index 도 아래다.
          로그인과 같은 이유로 메인 창에만 마운트한다(별창마다 겹쳐 뜨면 안 된다). */}
      <GuardedOverlay kind="projectFolder"><ProjectFolderGate /></GuardedOverlay>
    </div>
  );
}
