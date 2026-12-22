import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useTranslation } from 'react-i18next';
import { BubbleMap } from '../BubbleMap/BubbleMap.js';
import { CanvasBreadcrumb } from '../BubbleMap/CanvasBreadcrumb.js';
import { CanvasLoadingHint } from '../BubbleMap/CanvasLoadingHint.js';
import { TrashToolbar } from '../BubbleMap/TrashToolbar.js';
import { IframeView } from './IframeView.js';
import { WindowControls } from './WindowControls.js';
import { ImmersiveExitControl } from './ImmersiveExitControl.js';
import { AreaErrorBoundary } from './AreaErrorBoundary.js';
import { ConnectionBand } from './ConnectionBand.js';
import { GuardedOverlay } from './GuardedOverlay.js';
import { GuardedDetailPanel } from '../Panel/GuardedDetailPanel.js';
import { TrashPurgeDialog } from '../Panel/TrashPurgeDialog.js';
import { MediaConvertDialog } from '../IDE/MediaConvertDialog.js';
import { AppWindowHost } from '../../apps/AppWindow.js';
import { FileWindowHost } from '../IDE/FileWindow.js';
import { IDEPaneHost } from '../IDE/IDEPaneHost.js';
import { PermissionPromptStack } from '../PermissionPrompt/PermissionPromptStack.js';
import { OptionsWindowHost } from '../Options/OptionsWindowHost.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useWebSocket } from '../../hooks/useWebSocket.js';
import { useDetachedSync } from '../../hooks/useDetachedSync.js';
import { useProjectImmersion } from '../../hooks/useProjectImmersion.js';
import { WS_PATH } from '@vibisual/shared';

// SCENARIO.md §5.4 #14-1 — 메인 TabBar 에서 떼어 낸 별창의 shell(미니 타이틀바 + 탭 하나).
// 같은 서버·preload 라 graphStore 는 같은 graph_snapshot 을 받는다.
// 격리(§3.5): 같은 projectId 는 메인·별창에 동시에 뜨지 않는다 — detach 즉시 메인이 `detachedTabKeys` 로 숨긴다.

const WS_URL = `${window.location.protocol === 'https:' ? 'wss' : 'ws'}://${window.location.host}${WS_PATH}`;

export interface DetachedShellProps {
  kind: 'project' | 'iframe';
  tabKey: string;
}

interface ParsedHash {
  kind: 'project' | 'iframe';
  tabKey: string;
}

/** main.tsx 가 부팅 시 호출 — `#detached=1&kind=...&tabKey=...` 파싱. */
export function parseDetachedHash(hash: string): ParsedHash | null {
  if (!hash || hash.length < 2) return null;
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (params.get('detached') !== '1') return null;
  const kindRaw = params.get('kind');
  const tabKey = params.get('tabKey');
  if (!tabKey) return null;
  if (kindRaw !== 'project' && kindRaw !== 'iframe') return null;
  return { kind: kindRaw, tabKey };
}

export function DetachedShell({ kind, tabKey }: DetachedShellProps): React.JSX.Element {
  // 같은 in-process 서버에 IPC WS 로 연결 — 초기 snapshot + 이후 broadcast 수신.
  useWebSocket(WS_URL);
  // 별창도 detached 목록을 동기화해야 자기 자신 redock 시 일관성 유지 + 다른 별창 상태 인지.
  useDetachedSync();

  const projects = useGraphStore((s) => s.projects);
  const iframeTabs = useGraphStore((s) => s.iframeTabs);

  // 별창은 자기 단일 탭만 활성. 메인의 setActiveProject 는 서버 appState 를 건드리므로 사용하지 않고
  // local 액션으로 자기 store 만 set (다른 윈도우와 격리).
  const setActiveProjectLocal = useGraphStore((s) => s.setActiveProjectLocal);
  const setActiveIframeIdLocal = useGraphStore((s) => s.setActiveIframeIdLocal);

  // 별창의 단일 탭을 식별 — tabKey 포맷은 TabBar 와 동일:
  //   'p:<projectName>' 또는 'i:<iframeTabId>'
  const targetName = useMemo(() => {
    if (kind === 'project') return tabKey.startsWith('p:') ? tabKey.slice(2) : tabKey;
    return tabKey.startsWith('i:') ? tabKey.slice(2) : tabKey;
  }, [kind, tabKey]);

  // 마운트 시 자기 창의 활성 탭을 설정. 이후 메인의 setActiveProject 변경이 broadcast 로 와도 영향 없음
  // (별창 store 는 독립 인스턴스).
  useEffect(() => {
    if (kind === 'project') {
      setActiveProjectLocal(targetName);
    } else {
      setActiveIframeIdLocal(targetName);
    }
  }, [kind, targetName, setActiveProjectLocal, setActiveIframeIdLocal]);

  const activeProjectInfo = kind === 'project' ? projects[targetName] : null;
  const iframeTab = kind === 'iframe' ? iframeTabs.find((t) => t.id === targetName) : null;
  const immersive = useProjectImmersion(kind === 'project' && activeProjectInfo ? targetName : null);

  // ─── 미니 타이틀바 (드래그 = redock 시도) ────────────────────────────────
  return (
    // h-dvh — 폰 브라우저가 해시로 바로 열 때 주소창 높이만큼 아래가 가려지지 않게(데스크톱 창에서는 h-screen 과 같다).
    <div className="flex h-dvh w-screen flex-col bg-gray-950 text-gray-100">
      <ImmersiveExitControl />
      <div className={immersive ? 'hidden' : 'contents'}>
        <DetachedTitleBar kind={kind} tabKey={tabKey} title={activeProjectInfo?.name ?? iframeTab?.label ?? targetName} />
      </div>
      <ConnectionBand />
      <DetailPanelHost immersive={immersive}>
        <main className="relative flex-1 overflow-hidden">
          {/* §9 「화면 오류는 그 구역 안에 가둔다」 — 별창도 본 창과 같은 단위다. */}
          <AreaErrorBoundary area="canvas" resetKeys={[!!activeProjectInfo, iframeTab?.url]}>
          {kind === 'iframe' && iframeTab ? (
            <IframeView url={iframeTab.url} tabId={iframeTab.id} />
          ) : kind === 'project' && activeProjectInfo ? (
            <>
              <BubbleMap />
              <CanvasBreadcrumb />
              {/* §9 — 별창도 자기 몫의 구독을 선언하므로 기다리는 시간이 똑같이 생긴다(본 창과 같은 표시). */}
              <CanvasLoadingHint />
              {/* §5.10 — 별창 캔버스에서도 휴지통 조작은 같아야 한다(본 창에만 넣으면 창마다 동작이 갈린다). */}
              <TrashToolbar />
            </>
          ) : (
            <DetachedMissingPlaceholder kind={kind} targetName={targetName} />
          )}
          </AreaErrorBoundary>
          <IDEPaneHost canvasVisible={kind === 'project' && !!activeProjectInfo} />
        </main>
      </DetailPanelHost>
      {/* InspectorOverlay 는 main.tsx 에서 전역 1회 마운트(창 종류 무관) — 여기 중복 마운트 ❌ */}
      <GuardedOverlay kind="trashPurge"><TrashPurgeDialog /></GuardedOverlay>
      {/* §5.13 (R-8) — 변환 팝업은 캔버스가 있는 셸마다 선다(누른 창에서 답해야 한다). */}
      <GuardedOverlay kind="mediaConvert"><MediaConvertDialog /></GuardedOverlay>
      {/* §5.13 (S) — 앱 안 창(내부 앱). 여는 문이 넷(버블 더블클릭·우클릭 메뉴·옵션 패널·파일
          클릭)이라 창은 여기서만 그리고 열림 여부는 store 가 든다. 캔버스가 있는 셸마다 하나. */}
      <AppWindowHost />
      {/* §5.5 #17-27 ⑳ — 파일 창. 별창 캔버스에서 누른 파일도 그 창에서 열린다(본 창에만 두면 별창에서는 아무 일도 안 일어난다). */}
      <FileWindowHost />
      {/* §5.10 (O) — 옵션 창. 별창의 IDE 기억 정리 칸에서 「활성화 하러 가기」를 누르면 **이 창**에서
          열려야 한다(본 창에만 두면 별창에서는 아무 일도 안 일어난다). 열림 여부는 store 가 든다. */}
      <GuardedOverlay kind="options"><OptionsWindowHost /></GuardedOverlay>
      <PermissionPromptStack />
    </div>
  );
}

function DetachedMissingPlaceholder({ kind, targetName }: { kind: 'project' | 'iframe'; targetName: string }): React.JSX.Element {
  const { t } = useTranslation();
  return (
    <div className="flex h-full w-full flex-col items-center justify-center gap-2 bg-gray-950 px-6 text-center">
      <svg className="h-10 w-10 text-gray-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="10" />
        <path d="M12 8v4M12 16h.01" />
      </svg>
      <p className="text-[13px] text-gray-300">{t('tabDetach.missingTitle', { defaultValue: 'Tab no longer available' })}</p>
      <p className="text-[12px] text-gray-500">
        {kind === 'project'
          ? t('tabDetach.missingProject', { defaultValue: 'The project "{{name}}" is not loaded in this Vibisual instance.', name: targetName })
          : t('tabDetach.missingIframe', { defaultValue: 'The iframe tab "{{id}}" was closed.', id: targetName })}
      </p>
    </div>
  );
}

// DetailPanel 은 별창 안에서도 자기 창의 selectedNodeId 를 따라 뜨도록 wrapping.
function DetailPanelHost({ children, immersive }: { children: React.ReactNode; immersive: boolean }): React.JSX.Element {
  const selectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedTaskEdgeId = useGraphStore((s) => s.selectedTaskEdgeId);
  const selectedCommentBoxId = useGraphStore((s) => s.selectedCommentBoxId);
  const selectedCaptureBubbleId = useGraphStore((s) => s.selectedCaptureBubbleId);
  // §5.13 (M) — 별창에서도 앱 버블 옵션 패널이 떠야 한다(본 창에만 넣으면 창마다 동작이 갈린다).
  const selectedAppBubbleId = useGraphStore((s) => s.selectedAppBubbleId);
  return (
    <div className="relative flex flex-1 overflow-hidden">
      {children}
      <div className={immersive ? 'hidden' : 'contents'}>
      {(selectedNodeId !== null || selectedTaskEdgeId !== null || selectedCommentBoxId !== null || selectedCaptureBubbleId !== null || selectedAppBubbleId !== null) && (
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
  );
}

// Mini title bar — 잡으면 별창이 mini ghost(200×44)로 줄어 커서를 따라가고, 메인 헤더 위에서 떼면 redock.
// 창 이동 폴링은 main 의 windowManager 몫 — renderer 는 pointer down/up 만 보낸다.

interface DetachedTitleBarProps {
  kind: 'project' | 'iframe';
  tabKey: string;
  title: string;
}

function DetachedTitleBar({ kind, tabKey, title }: DetachedTitleBarProps): React.JSX.Element {
  const { t } = useTranslation();
  const [dragging, setDragging] = useState(false);
  const [hovering, setHovering] = useState(false);
  // redock 드래그 중인지. 뗌은 window mouseup 으로 판정한다 — unmaximize 때 pointercancel 이 날 수 있어
  // onPointerUp/onPointerCancel 에 기대면 드래그가 도중에 끊긴다.
  const initiatedRef = useRef(false);
  // window mouseup 핸들러에서 최신 hovering 을 읽기 위한 ref (콜백 closure 의 stale 값 방지).
  const hoveringRef = useRef(false);

  // main 이 polling 중 dragging/hovering 변경을 push — 그 신호로 미니 박스 모양 갱신.
  useEffect(() => {
    const api = window.api;
    if (!api?.window?.onDragState) return;
    const off = api.window.onDragState((s) => {
      setDragging(s.dragging);
      setHovering(s.hovering);
      hoveringRef.current = s.hovering;
    });
    return () => { off(); };
  }, []);

  // 최소화 · 최대화/복원 · 닫기 버튼과 그 상태 추종은 WindowControls 가 맡는다.

  // 드래그 종료 — window mouseup 으로 호출(엘리먼트 pointer 이벤트가 unmaximize 로 cancel 돼도 안전).
  const endDrag = useCallback((): void => {
    if (!initiatedRef.current) return;
    initiatedRef.current = false;
    window.removeEventListener('mouseup', endDrag);
    const commit = hoveringRef.current; // main 이 polling 한 마지막 hover 상태(미진입이면 false → 복원)
    setDragging(false);
    setHovering(false);
    hoveringRef.current = false;
    void window.api?.window?.endDetachDrag(commit);
  }, []);

  const handlePointerDown = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (e.button !== 0) return;
    initiatedRef.current = true;
    // window mouseup 을 권위 있는 종료 신호로 등록 — 마우스가 어디서 떼지든, 또 unmaximize 로
    // 엘리먼트 pointer 가 취소되든 상관없이 물리적 해제 시 endDrag 가 1회 호출된다.
    window.addEventListener('mouseup', endDrag);
    void window.api?.window?.startDetachDrag();
  }, [endDrag]);

  // 언마운트(별창 닫힘) 시 잔여 리스너 정리.
  useEffect(() => () => { window.removeEventListener('mouseup', endDrag); }, [endDrag]);

  // 미니 모드면 박스 전체를 mini ghost 모양으로 재구성 (200×44 안에 라벨 + 메시지).
  if (dragging) {
    return (
      <div
        data-tab-key={tabKey}
        data-detached-titlebar="1"
        data-mini-ghost="1"
        className={`flex h-full w-full flex-col items-stretch justify-center gap-0.5 select-none px-3 py-1 ${
          hovering
            ? 'bg-blue-600/90 ring-2 ring-blue-300/80'
            : 'bg-vb-raised ring-1 ring-amber-400/50 shadow-lg shadow-black/60'
        } rounded-md`}
        onPointerDown={handlePointerDown}
      >
        <div className="flex items-center gap-1.5">
          {kind === 'project' ? (
            <svg className="h-3 w-3 flex-shrink-0 text-blue-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
            </svg>
          ) : (
            <svg className="h-3 w-3 flex-shrink-0 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="12" cy="12" r="9" />
              <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
            </svg>
          )}
          <span className="truncate text-[12px] font-semibold text-white">{title}</span>
        </div>
        <span
          className={`truncate text-[12px] font-medium ${
            hovering ? 'text-blue-100' : 'text-amber-200/90'
          }`}
        >
          {hovering
            ? t('tabDetach.redockCardTitle', { defaultValue: 'Drop on the main tab bar to redock' })
            : t('tabDetach.redockCardSubtitle', { defaultValue: 'Or release anywhere else to leave detached' })}
        </span>
      </div>
    );
  }

  // §5.4 #14-1 — 좌측(아이콘·라벨·배지)은 app-nodrag 로 redock 드래그를 받고, 우측 빈 공간은 OS drag 로 창을 옮긴다(닫기 버튼만 app-nodrag).
  return (
    <div
      data-tab-key={tabKey}
      data-detached-titlebar="1"
      className="flex h-9 flex-shrink-0 items-stretch border-b border-black/40 bg-vb-raised select-none"
    >
      {/* (a) 좌측 redock-trigger zone — 컨텐츠 폭만큼만. 창이 좁아지면 이름이 먼저 줄어든다(min-w-0 +
          이름 truncate) — 줄지 않으면 오른쪽 창 조작 단추가 창 밖으로 밀려 [닫기]를 누를 길이 없어진다. */}
      <div
        data-redock-trigger="1"
        className="app-nodrag flex min-w-0 items-center gap-2 px-3 text-[12px] font-medium text-gray-200 cursor-grab active:cursor-grabbing hover:bg-white/[0.04]"
        onPointerDown={handlePointerDown}
        title={t('tabDetach.redockHint', { defaultValue: 'Drag to the main tab bar to redock' })}
      >
        {kind === 'project' ? (
          <svg className="h-3.5 w-3.5 flex-shrink-0 text-blue-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7z" />
          </svg>
        ) : (
          <svg className="h-3.5 w-3.5 flex-shrink-0 text-sky-300" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="9" />
            <path d="M3 12h18M12 3a13 13 0 0 1 0 18M12 3a13 13 0 0 0 0 18" />
          </svg>
        )}
        <span className="min-w-0 truncate max-w-[200px]">{title}</span>
        <span className="ml-1 flex-shrink-0 whitespace-nowrap rounded bg-white/[0.06] px-1.5 py-[1px] text-[12px] uppercase tracking-wide text-gray-400">
          {t('tabDetach.detachedBadge', { defaultValue: 'detached' })}
        </span>
      </div>

      {/* (b) 우측 OS-drag zone — flex-1 로 남은 폭 차지. CSS 변수 webkit-app-region 으로 OS 드래그. */}
      <div
        className="app-drag flex-1"
        style={{ minWidth: 0 }}
        title={t('tabDetach.osDragHint', { defaultValue: 'Drag here to move the window' })}
      />

      {/* (c) 최소화 · 최대화/복원 · 닫기 버튼 — app-nodrag 라 OS 드래그 영향 받지 않음.
          pointerdown 은 여기서 멈춘다(위 redock 드래그 시작 핸들러로 새면 버튼이 드래그가 된다). */}
      <WindowControls stopPointerDown />
    </div>
  );
}
