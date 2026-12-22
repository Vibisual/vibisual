import { contextBridge, ipcRenderer, webFrame, webUtils } from 'electron';
import { electronAPI } from '@electron-toolkit/preload';
import type { TeamReviewPublishInput, TeamReviewPublishResult } from '@vibisual/shared';
import type { UpdateState, AgentConfig, MobileAccessState, ChatBridgeState, ChatChannelKind, ChatVerbosity, CaptureSourceInfo, CaptureInputEvent, CaptureSourceKind, CaptureTargetRect, CaptureInjectResult, PreviewSnipRect, PageRegionCapture, ExternalOpenFailure, PerfMemoryWire, PerfProcessMemoryWire, PerfRendererMemoryWire } from '@vibisual/shared';
// §9 — 스냅샷 무복사 경로의 채널명·디코더. electron 무의존 순수 모듈이라 preload 번들에 그대로
// 들어간다. main 과 **같은 상수**를 쓰게 해 채널명이 양쪽에서 따로 흘러가지 않게 한다.
import { WS_BUFFER_CHANNEL, WS_BUFFER_READY_CHANNEL, WS_OBJECT_CHANNEL, decodeWire } from '../main/snapshotWire';
import { COMMAND_APP_ICON_CHANNEL } from '../main/commandAppIconConfig';
import { PREVIEW_BACKGROUND_CHANNEL } from '../main/previewBackgroundChannel';
import { QUIET_PURGE_RENDERER_CHANNEL } from '../main/quietPurgeChannel';
import { IMMERSIVE_SHORTCUT_CHANNEL } from '../main/windowImmersive';

// Preload — SCENARIO.md §3.7 / §3.4 contextBridge surface.
//
// renderer 의 transport 어댑터(install-packaged-transport.ts)가 global fetch + WebSocket 을
// 이 채널들로 monkey-patch 한다(window.api 존재 시). UI 소스는 손대지 않는다.

export interface FetchInitWire {
  method?: string;
  headers?: Record<string, string>;
  body?: string | null;
  /** `body` 가 base64 인코딩 바이너리(FormData/Blob 등)임을 표시 — multipart 업로드 경로. */
  bodyEncoding?: 'base64';
}

export interface FetchResponseWire {
  ok: boolean;
  status: number;
  statusText: string;
  headers: Record<string, string>;
  body: string;
  /** `body` 가 base64 인코딩 바이너리임을 표시 — 옛 길(하위 호환). */
  bodyEncoding?: 'base64';
  /** §5.13 (Y) 40-7 ① — 비텍스트 응답의 바이트 그대로(구조화 복제 — 문자열로 바꾸지 않는다). 있으면 `body` 는 빈 문자열. */
  bodyBytes?: Uint8Array;
}

export interface ServerInfo {
  port: number;
  running: boolean;
}

// SCENARIO.md §5.4 #14-1 — 별창 detach/redock IPC surface.
export type DetachKindWire = 'project' | 'iframe';
export interface DetachedTabInfoWire {
  windowId: number;
  tabKey: string;
  kind: DetachKindWire;
}
export interface DetachPayloadWire {
  kind: DetachKindWire;
  tabKey: string;
  cursor?: { x: number; y: number };
  /**
   * §5.4 #14-1 (H) 탭을 끌어 놓았다 — main 에 **멈춰 세운 선(가상 창)**의 자리·크기 그대로 별창을 세운다.
   * 선의 경계는 main 이 직접 읽는다(렌더러 좌표는 배율이 다른 모니터에서 어긋난다). 선이 없으면 `cursor` 기준.
   */
  fromGhost?: boolean;
}
export interface RectWire { x: number; y: number; width: number; height: number }
export interface PointWire { x: number; y: number }

// SCENARIO.md §5.5 #17-6 — 버블 오버레이 창 IPC surface.
export interface OverlayInfoWire {
  windowId: number;
  agentId: string;
  projectId: string;
  expanded: boolean;
}
export interface OverlayListWire {
  overlays: OverlayInfoWire[];
  userVisible: boolean;
}

// SCENARIO.md §5.13 (S-11) — 밖에 떠 있는 앱 창과 그 창이 지금 보는 대상(앱 화면 파라미터 그대로).
export type AppWindowListWire = Array<{ windowId: number; appId: string; params: Record<string, string> }>;

// §9 스냅샷 수신 — main 은 `graph_snapshot` 을 1회만 UTF-8 바이트로 민다(`WS_BUFFER_CHANNEL`, 함정은 `main/snapshotWire.ts`). 렌더러는 이를 몰라야 해
// TextDecoder 로 문자열로 되돌려 `onMessage` 에 넘긴다(`useWebSocket` 의 `typeof raw === 'string'` 가지). 구독은 엔트리 객체로 — Set<함수> 면
// 같은 함수의 두 구독 중 하나를 끊을 때 둘 다 끊긴다.
// §3.2.4 J축 — 일이 끝나고 사람도 안 만질 때 main 이 보낸다. Blink 의 지난 이미지·리소스 캐시만 놓는다(DOM·스토어는 그대로).
ipcRenderer.on(QUIET_PURGE_RENDERER_CHANNEL, () => {
  try { webFrame.clearCache(); } catch { /* 닫히는 중인 창 */ }
});

interface WsListenerEntry { cb: (payload: unknown) => void }
const wsBufferListeners = new Set<WsListenerEntry>();

// 바이트 채널을 로드 시점에 붙이고 곧바로 신고한다(붙이기가 먼저여야 첫 바이트를 안 흘린다). postMessage 는 리스너가 없어도 조용히 사라져 신고제다 —
// 신고가 없으면 main 은 바이트를 안 보낸다. 이 신고를 지우면 화면이 통째로 조용히 죽는다.
ipcRenderer.on(WS_BUFFER_CHANNEL, (_e, payload: unknown) => {
  let text: string;
  try {
    text = decodeWire(payload);
  } catch (err) {
    // 디코드가 깨져도 렌더러를 죽이지 않는다 — 다음 스냅샷이 곧 온다(성능 경로일 뿐이다).
    console.error('[preload] ws buffer decode failed', err);
    return;
  }
  for (const entry of wsBufferListeners) entry.cb(text);
});
ipcRenderer.send(WS_BUFFER_READY_CHANNEL);

const api = {
  teamReview: {
    publish: (input: TeamReviewPublishInput): Promise<TeamReviewPublishResult> => ipcRenderer.invoke('vibisual:team-review:publish', input),
  },
  serverInfo: (): Promise<ServerInfo> => ipcRenderer.invoke('vibisual:server-info'),
  getCommandAppIcon: (executable: string): Promise<string | null> => ipcRenderer.invoke(COMMAND_APP_ICON_CHANNEL, executable),
  setPreviewBackgroundExecution: (target: number | string, enabled: boolean): Promise<boolean> =>
    ipcRenderer.invoke(PREVIEW_BACKGROUND_CHANNEL, target, enabled),
  /** OS 파일 드롭의 절대경로(`webUtils.getPathForFile`, 동기) — `File.path` 는 Electron 32 에서 제거 예정이다. */
  getPathForFile: (file: File): string => {
    try { return webUtils.getPathForFile(file); } catch { return ''; }
  },
  request: (path: string, init?: FetchInitWire): Promise<FetchResponseWire> =>
    ipcRenderer.invoke('vibisual:fetch', path, init),
  send: (message: unknown): Promise<void> => ipcRenderer.invoke('vibisual:send', message),
  /** IpcWebSocket 생성 시 호출 → main 이 초기 connection_ack + graph_snapshot 을 푸시한다. */
  connect: (): Promise<void> => ipcRenderer.invoke('vibisual:ws-connect'),
  onMessage: (cb: (payload: unknown) => void): (() => void) => {
    // 두 길을 함께 구독한다. 바이트 채널(무복사 경로)과 종전 객체 채널 —
    // 후자는 폴백이자, ipc.ts 의 초기 ack·`vibisual:ws-connect` 스냅샷이 그대로 쓰는 길이라
    // **없어지지 않는다.** 한쪽만 구독하면 그 경로의 메시지가 통째로 사라진다.
    const listener = (_e: unknown, payload: unknown): void => cb(payload);
    ipcRenderer.on(WS_OBJECT_CHANNEL, listener);
    const entry: WsListenerEntry = { cb };
    wsBufferListeners.add(entry);
    return () => {
      ipcRenderer.removeListener(WS_OBJECT_CHANNEL, listener);
      wsBufferListeners.delete(entry);
    };
  },
  /** §5.4 #14-1 별창 surface. */
  window: {
    /** §3.7 — `point` 는 렌더러가 잰 그 손짓의 화면 좌표(DIP). 메인이 늦게 받아도 누른·놓은 자리로 옮긴다. */
    moveSelf: (phase: 'start' | 'move' | 'end', point?: PointWire): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:move-self', phase, point),
    detach: (payload: DetachPayloadWire): Promise<{ windowId: number; reused: boolean }> =>
      ipcRenderer.invoke('vibisual:window:detach', payload),
    closeDetached: (tabKey: string): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:close-detached', tabKey),
    closeSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:window:close-self'),
    minimizeSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:window:minimize-self'),
    toggleMaximizeSelf: (): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:toggle-maximize-self'),
    setImmersiveSelf: (enabled: boolean): Promise<void> =>
      ipcRenderer.invoke('vibisual:window:set-immersive-self', enabled),
    onImmersionShortcut: (cb: () => void): (() => void) => {
      const listener = (): void => cb();
      ipcRenderer.on(IMMERSIVE_SHORTCUT_CHANNEL, listener);
      return () => ipcRenderer.removeListener(IMMERSIVE_SHORTCUT_CHANNEL, listener);
    },
    onImmersiveState: (cb: (payload: { immersive: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { immersive: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:window:immersive-state', listener);
      return () => ipcRenderer.removeListener('vibisual:window:immersive-state', listener);
    },
    /** main 이 maximize/unmaximize 시 푸시하는 자기 창의 최대화 상태 구독(아이콘 토글용). */
    onMaximizeState: (cb: (payload: { maximized: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { maximized: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:window:maximize-state', listener);
      return () => ipcRenderer.removeListener('vibisual:window:maximize-state', listener);
    },
    listDetached: (): Promise<DetachedTabInfoWire[]> =>
      ipcRenderer.invoke('vibisual:window:list-detached'),
    hasTab: (tabKey: string): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:has-tab', tabKey),
    cursorScreen: (): Promise<PointWire> => ipcRenderer.invoke('vibisual:window:cursor-screen'),
    mainBounds: (): Promise<RectWire | null> =>
      ipcRenderer.invoke('vibisual:window:main-bounds'),
    redockDrag: (tabKey: string, hovering: boolean): Promise<void> =>
      ipcRenderer.invoke('vibisual:window:redock-drag', { tabKey, hovering }),
    redockCommit: (tabKey: string): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:redock-commit', tabKey),
    /** 모든 창에 푸시되는 현재 detached 목록 — 메인 TabBar 가 그 키 숨김. */
    onDetachedList: (cb: (list: DetachedTabInfoWire[]) => void): (() => void) => {
      const listener = (_e: unknown, list: DetachedTabInfoWire[]): void => cb(list);
      ipcRenderer.on('vibisual:detached:list', listener);
      return () => ipcRenderer.removeListener('vibisual:detached:list', listener);
    },
    /** 별창에서 보낸 redock-drag 가 메인의 탭바 위에 있을 때 메인에 푸시. */
    onRedockHover: (cb: (payload: { tabKey: string; hovering: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { tabKey: string; hovering: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:tab:redock-hover', listener);
      return () => ipcRenderer.removeListener('vibisual:tab:redock-hover', listener);
    },
    /** 별창이 redock 확정 시 메인에 푸시 — 메인 TabBar 가 탭 재등장. */
    onRedockCommit: (cb: (payload: { tabKey: string; kind: DetachKindWire | null }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { tabKey: string; kind: DetachKindWire | null }): void => cb(payload);
      ipcRenderer.on('vibisual:tab:redock-commit', listener);
      return () => ipcRenderer.removeListener('vibisual:tab:redock-commit', listener);
    },
    // §5.4 #14-1 — 별창 미니 타이틀바 드래그 시작/종료. 별창 자체가 mini ghost 로 줄어 커서를 따른다(main 의 windowManager 가 폴링).
    startDetachDrag: (): Promise<boolean> => ipcRenderer.invoke('vibisual:window:detach-drag-start'),
    endDetachDrag: (commit: boolean): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:window:detach-drag-end', commit),
    /** main 의 polling 이 별창 자신에게 dragging/hovering 상태 변경을 푸시. */
    onDragState: (cb: (payload: { dragging: boolean; hovering: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { dragging: boolean; hovering: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:tab:redock-drag-state', listener);
      return () => ipcRenderer.removeListener('vibisual:tab:redock-drag-state', listener);
    },
  },
  /** §5.5 #17-6 — 버블 오버레이 창 surface. */
  overlay: {
    /** 에이전트 버블을 데스크톱 상시-위 위젯 창으로 분리(이미 있으면 focus). `expanded` 면 IDE 크기로 바로 뜬다 — 앱 밖으로 끌어낸 IDE 창의 경로(`size` = 끌던 창 크기). */
    open: (payload: {
      agentId: string;
      projectId: string;
      cursor?: { x: number; y: number };
      expanded?: boolean;
      size?: { width: number; height: number };
      /** §17-6 (H) — 앱 안에서 그 창이 들고 있던 것(열어 둔 편집 탭·보던 뷰·붙어 있던 변). */
      handoff?: unknown;
      /**
       * §17-6 (H-4) — 앱 경계를 넘는 **그 순간** 만들어지는 창. 잡고 있던 지점(창 좌상단에서
       * 커서까지의 거리)을 그대로 물려받아 커서에 매달린 채 뜬다 — 끌던 손 아래에서 창이 이어진다.
       */
      follow?: {
        grabX: number;
        grabY: number;
        /** (H-12) 되돌아올 때 그릴 윤곽선에 적을 이름·안내 — main 에는 번역이 없다. */
        label?: string;
        hint?: string;
        /**
         * (H-17) **이미 놓인 자리다** — 커서에 매달리지 않고 그 자리에 선다. 손을 뗀 뒤에
         * 태어나는 창이라 매달릴 손이 없다(매달면 창이 커서를 계속 따라다닌다).
         */
        settled?: boolean;
      };
      /**
       * §17-6 (H-27) ⑦ — 그 창에 세울 세션(북마크 점프면 그 위치까지). main 은 뜻을 모르고 그 창의
       * [IDE 열기]에 실어 건넨다 — 모양은 받는 렌더(`coerceIDEFocusTarget`)가 가린다.
       */
      focus?: unknown;
    }): Promise<{ windowId: number; reused: boolean }> =>
      ipcRenderer.invoke('vibisual:overlay:open', payload),
    /**
     * §17-6 (H-25) — 놓기 전에 미리 짓는다(선의 무장 때). 부팅만 하고 안 보여 화면은 선 하나다 — 뗌에 `open` 이 재사용해 창 짓기가 뗌 프레임에 몰리지 않는다.
     * 그 에이전트의 창이 이미 있으면 거짓.
     */
    warm: (payload: {
      agentId: string;
      projectId: string;
      size?: { width: number; height: number };
      handoff?: unknown;
    }): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:warm', payload),
    /** §17-6 (H-25) ⑤ — 나가지 않기로 끝난 판이 예열 창을 거둔다(이미 태어난 창은 건드리지 않는다). */
    warmCancel: (agentId: string): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:warm-cancel', agentId),
    /** §17-6 (H) — 새로 뜬 창이 자기 짐을 꺼낸다. 한 번 꺼내면 사라지고, 없으면 null(첫 화면에서 시작 — 짐이 없다고 창이 안 뜨지는 않는다). */
    takeHandoff: (agentId: string): Promise<unknown> =>
      ipcRenderer.invoke('vibisual:overlay:take-handoff', agentId),
    /** 특정 에이전트의 오버레이 창 닫기(메인에서 토글 해제 시). */
    close: (agentId: string): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:close', agentId),
    /** 오버레이 창이 자기 자신을 닫기. */
    closeSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:close-self'),
    /** 버블 클릭 → 자기 창을 IDE 크기로 확대. */
    expandSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:expand-self'),
    /** IDE 닫기 → 자기 창을 버블 크기로 축소. */
    collapseSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:collapse-self'),
    /**
     * §17-6 (H-5) — 독립 창의 [최대화/복원] 토글. 이 창은 `frame:false + transparent` 라 OS
     * 타이틀바도 시스템 최대화도 없어, main 이 작업영역으로 bounds 를 옮겨 직접 한다.
     */
    toggleMaximizeSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:toggle-maximize-self'),
    /** §17-6 (H-5) — main 이 밀어 주는 자기 창의 최대화 상태(아이콘은 **이 값만** 따른다). */
    onMaximizeState: (cb: (payload: { maximized: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { maximized: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:maximize-state', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:maximize-state', listener);
    },
    /**
     * §17-6 (H-28) — 자기 창 [항상 위에 고정]을 켜고 끈다(원하는 값을 보내는 멱등 set).
     * 돌아오는 값은 main 이 기억한 값이다 — 버튼은 이 값으로 칠한다.
     */
    setPinnedSelf: (pinned: boolean): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:set-pinned-self', pinned),
    /** §17-6 (H-28) — 자기 창이 지금 고정돼 있는가(창이 IDE 로 설 때 한 번 묻는다). */
    getPinnedSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:get-pinned-self'),
    /** §5.5 #17-27 ①-1 — 편집창 판이 열리며 자기 창을 오른쪽으로 `dx` 만큼 넓힌다(작업영역 안에서). */
    growEditorRoomSelf: (dx: number): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:grow-editor-room-self', dx),
    /** §5.5 #17-27 ①-1 — 판이 닫히면 넓힌 만큼 되돌린다(그 사이 사용자가 폭을 바꿨으면 그대로). */
    restoreEditorRoomSelf: (): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:restore-editor-room-self'),
    /**
     * §17-6 — 버블 드래그 = OS 창 이동. mousedown 시 시작(main 이 커서 폴링으로 창을 따라가게).
     * (H-4) 펼친 IDE 창의 타이틀바는 `redockOnEnter` 를 켜서 부른다 — 끌다 앱 안에 들면 앱 안 IDE 로 돌아간다(실어 보낼 짐도 시작할 때 맡긴다).
     */
    dragStart: (payload?: {
      redockOnEnter?: boolean;
      handoff?: unknown;
      /** (H-12) 되돌아오는 구간의 윤곽선에 적을 이름·안내(그 판의 로케일로 지어 넘긴다). */
      label?: string;
      hint?: string;
    }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:drag-start', payload),
    /** 버블 드래그 종료(window mouseup) — 커서 폴링 해제. */
    dragEnd: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:drag-end'),
    /**
     * §17-6 (H-4) — **다른 창의** 매달림을 끝낸다(앱에서 끌어내 만든 창은 손이 메인 창에 있다).
     * 뗌은 두 창이 함께 듣는다 — 캡처가 어디에 있든 한쪽은 반드시 듣게(두 번 불려도 안전).
     */
    dragEndFor: (agentId: string): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:drag-end-for', agentId),
    /**
     * §17-6 (H-6) — 밖으로 빼는 동안 그리는 **가상 창 윤곽선**. 앱 창 밖은 렌더러가 그릴 수 없어
     * main 이 클릭통과 투명 창으로 대신 그린다. 자리는 main 이 커서를 폴링해 정하므로(= `follow` 와
     * 같은 물리) 윤곽선과 곧 태어날 창이 같은 자리를 그린다. 거짓이면 앱 안 윤곽선으로 폴백한다.
     */
    ghostShow: (payload: {
      width: number;
      height: number;
      grabX: number;
      grabY: number;
      label?: string;
      /** 지금 손을 떼도 그대로 나가는가 — 선이 밝아져 놓기 **전에** 그것을 말한다. */
      armed?: boolean;
      /** (H-19) 선 안에 적을 한 줄 — 나가는 길도 말한다(본체가 숨어 앱 안 안내 띠가 없다). */
      hint?: string;
      /** §5.13 (S-10) 손을 뗐다 — 선을 그 자리에 **멈춘다**(끌어낸 창이 그 선의 자리·크기에 선다). */
      settled?: boolean;
    }): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:ghost-show', payload),

    /** §17-6 (H-6) — 가장자리 버팀 동안 윤곽선을 그 변 밖으로 밀어 낸다(어디에 설지 미리 보여 주기). */
    ghostNudge: (payload: { dx: number; dy: number }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:ghost-nudge', payload),
    /** §17-6 (H-6) — 윤곽선 걷기(도로 앱 안 · 손 뗌). 밖으로 나간 경우는 main 이 스스로 걷는다. */
    ghostHide: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:ghost-hide'),
    /**
     * §17-6 (H-7) — **이 창이 다 그려졌다.** 끌어내서 만든 창은 부팅(스냅샷 → 짐 꺼내기 → IDE
     * 마운트)이 `ready-to-show` 보다 한참 뒤에 끝난다 — main 은 이 신호를 받고서야 윤곽선을
     * 걷는다(그전에 걷으면 투명한 빈 창만 커서 아래 남는다).
     */
    shellReady: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:shell-ready'),
    /**
     * §17-6 (H-8) — **앱 안 IDE 창을 끄는 동안 커서를 main 이 대신 본다.**
     * 밖에서 끌던 손을 이어받은 판에는 이 창의 `mousedown` 이 없어 마우스 캡처가 없다 —
     * 커서가 창 밖으로 나가면 렌더러에 이벤트가 끊겨 "밖으로 나갔다"가 영영 서지 않는다.
     */
    paneDragWatch: (on: boolean): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:ide:pane-drag-watch', on),
    /** §17-6 (H-8) — 커서가 이 창 밖으로 나갔다(한 판에 한 번). 좌표는 **화면 좌표**다. */
    onPaneDragEscape: (cb: (payload: { cursor: { x: number; y: number } }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { cursor: { x: number; y: number } }): void => cb(payload);
      ipcRenderer.on('vibisual:ide:pane-drag-escape', listener);
      return () => ipcRenderer.removeListener('vibisual:ide:pane-drag-escape', listener);
    },
    /**
     * §17-6 (H-4) — 이 창이 지금 커서에 매달려 있는가(그렇다면 이 창도 뗌을 듣는다).
     * (H-23) 메인 창도 받는다 — 들어오는 판(`redockOnEnter`)은 창이 숨는 순간 그 렌더러가 뗌을 못 들어 메인 창이 대신 듣는다. 자기 판인지는 `agentId` 로 가른다.
     */
    onFollowDragState: (cb: (payload: { following: boolean; agentId?: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { following: boolean; agentId?: string }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:follow-drag-state', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:follow-drag-state', listener);
    },
    /** §17-6 (H) — 이미 서 있던 창에 짐이 뒤늦게 도착했을 때(부팅을 다시 하지 않으므로 push 로 온다). */
    onPaneHandoff: (cb: (payload: { agentId: string; handoff: unknown }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { agentId: string; handoff: unknown }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:pane-handoff', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:pane-handoff', listener);
    },
    /**
     * §17-6 (H-16) — **앱 안에서 이 창을 불렀다**(그 버블 더블클릭). main 이 창을 앞으로
     * 세운 직후에 온다 — 받는 창은 그 손짓이 자기에게 닿았다고 짧게 한 번 비춘다.
     * 구버전 preload 에는 없으므로 **선택 속성**이다(없으면 기척 없이 앞으로 오기만 한다).
     */
    onAttention: (cb: (payload: { agentId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { agentId: string }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:attention', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:attention', listener);
    },
    /**
     * §17-6 (H-27) ⑤ — **밖의 그 창이 IDE 로 펴졌다**(메인 창만 듣는다). 앱 안에 같은 에이전트의
     * 창이 남아 있으면 두 벌이므로, 받는 쪽은 그 창들의 짐을 밖으로 넘기고 닫는다.
     */
    onIdeOpened: (cb: (payload: { agentId: string; projectId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { agentId: string; projectId: string }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:ide-opened', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:ide-opened', listener);
    },
    /** 현재 오버레이 목록 + 전역 토글 상태 조회(초기 동기화용). */
    list: (): Promise<OverlayListWire> => ipcRenderer.invoke('vibisual:overlay:list'),
    /** Header 전역 토글 — 모든 오버레이 창 show/hide. */
    setVisible: (visible: boolean): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:set-visible', visible),
    /** §17-6 (G) — 우클릭 "숨기기(이 버블만)" — 이 창만 숨김(복귀는 Header 전역 토글). */
    hideSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:hide-self'),
    /** §17-6 (G) — 우클릭 불투명도(1/0.75/0.5) — 접힘 버블에 적용. */
    setOpacitySelf: (opacity: number): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:set-opacity-self', opacity),
    /**
     * §17-6 (G) — 우클릭 "본체에서 이 버블로 점프" — 메인 창 포커스 + reveal 신호.
     * `openIde` 면 앱 안에서 IDE 창까지 다시 연다(밖으로 끌어냈던 창을 되돌리는 길).
     */
    revealInMain: (payload: {
      agentId: string;
      projectId: string;
      openIde?: boolean;
      /** §17-6 (H-9) — 닫기가 타는 길. 그 버블만 보여 주고 앱 안 창은 열지도 닫지도 않는다. */
      keepPanes?: boolean;
      /** §17-6 (H) — 되돌아가며 들고 가는 짐. 메인 창이 `takeHandoff` 로 꺼내 그 창을 이어 세운다. */
      handoff?: unknown;
    }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:reveal-in-main', payload),
    /** §17-6 (G) — 메인 윈도우 한정: 오버레이가 보낸 캔버스 점프 신호 구독. */
    onReveal: (
      cb: (payload: {
        agentId: string;
        projectId: string;
        openIde?: boolean;
        keepPanes?: boolean;
        hasHandoff?: boolean;
      }) => void,
    ): (() => void) => {
      const listener = (
        _e: unknown,
        payload: {
          agentId: string;
          projectId: string;
          openIde?: boolean;
          keepPanes?: boolean;
          hasHandoff?: boolean;
        },
      ): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:reveal', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:reveal', listener);
    },
    /** §17-6 (G) — 버블 창: 우클릭 → 커서 위치에 메뉴 팝업 창 열기. */
    openMenu: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:open-menu'),
    /** §17-6 (G) — 메뉴 창: 실제 메뉴 크기 신고(main 이 창을 딱 맞춰 커서 아래 배치). */
    menuResize: (size: { width: number; height: number }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:menu-resize', size),
    /** §17-6 (G) — 메뉴 창: 액션(open-ide·reveal·opacity·hide·close)을 대상 버블 창에 적용. */
    menuAction: (payload: { action: string; value?: number }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:overlay:menu-action', payload),
    /** §17-6 (G) — 메뉴 창: 자기 자신 닫기(Esc 등). */
    closeMenu: (): Promise<boolean> => ipcRenderer.invoke('vibisual:overlay:close-menu'),
    /**
     * §17-6 (G) — 버블 창: 메뉴가 보낸 명령(open-ide) 구독 → openIDEOverlay.
     * (H-27) ⑦ 앱이 세션을 골라 이 창을 불렀으면 `focus` 에 그 세션이 실려 온다(모양은 받는 렌더가 가린다).
     */
    onMenuCommand: (cb: (payload: { command: string; focus?: unknown }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { command: string; focus?: unknown }): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:menu-command', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:menu-command', listener);
    },
    /** main 이 모든 창에 푸시하는 현재 오버레이 목록 + 토글 상태. */
    onList: (cb: (payload: OverlayListWire) => void): (() => void) => {
      const listener = (_e: unknown, payload: OverlayListWire): void => cb(payload);
      ipcRenderer.on('vibisual:overlay:list', listener);
      return () => ipcRenderer.removeListener('vibisual:overlay:list', listener);
    },
  },
  /** §5.12 — 지휘통제실 창 surface. 앱 전체에 1창이며 활성 프로젝트를 따라간다. */
  command: {
    /** 프로젝트 root 버블 더블클릭 → 지휘통제실 창. 이미 있으면 focus + show-project push. */
    open: (payload: { projectId: string; cursor?: { x: number; y: number } }): Promise<{ windowId: number; reused: boolean }> =>
      ipcRenderer.invoke('vibisual:command:open', payload),
    /** 지휘통제실 창 닫기(창이 하나라 인자 없음). */
    close: (): Promise<boolean> => ipcRenderer.invoke('vibisual:command:close'),
    /** 지휘통제실 창 한정 — "이 프로젝트를 보여라" 신호 구독. */
    onShowProject: (cb: (payload: { projectId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { projectId: string }): void => cb(payload);
      ipcRenderer.on('vibisual:command:show-project', listener);
      return () => ipcRenderer.removeListener('vibisual:command:show-project', listener);
    },
    /** 카드 [이동] — 메인 창 focus + 그 세션으로 점프 신호. */
    revealInMain: (payload: { projectId: string; agentId: string; subAgentId?: string | null }): Promise<boolean> =>
      ipcRenderer.invoke('vibisual:command:reveal-in-main', payload),
    /** 메인 윈도우 한정 — 지휘통제실이 보낸 세션 점프 신호 구독. */
    onReveal: (cb: (payload: { projectId: string; agentId: string; subAgentId: string | null }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { projectId: string; agentId: string; subAgentId: string | null }): void => cb(payload);
      ipcRenderer.on('vibisual:command:reveal', listener);
      return () => ipcRenderer.removeListener('vibisual:command:reveal', listener);
    },
  },
  /** §5.13 (O) — 내부 앱 surface(앱 무관). 앱마다 surface 를 만들지 않는다 — `appId` 만 다르고 통로는 셋으로 고정이다. */
  app: {
    open: (appId: string, params?: Record<string, string>, placement?: { width: number; height: number; x?: number; y?: number; fromGhost?: boolean }): Promise<{ windowId: number; reused: boolean }> =>
      ipcRenderer.invoke('vibisual:app:open', { appId, params, placement }),
    close: (appId: string): Promise<boolean> => ipcRenderer.invoke('vibisual:app:close', { appId }),
    hideSelf: (): Promise<boolean> => ipcRenderer.invoke('vibisual:app:hide-self'),
    setCloseRetention: (retained: boolean): Promise<boolean> => ipcRenderer.invoke('vibisual:app:close-retention', retained),
    onCloseRequested: (cb: () => void): (() => void) => {
      const listener = (): void => cb();
      ipcRenderer.on('vibisual:app:close-requested', listener);
      return () => ipcRenderer.removeListener('vibisual:app:close-requested', listener);
    },
    updateTarget: (params: Record<string, string>): Promise<boolean> => ipcRenderer.invoke('vibisual:app:update-target', params),
    startDrag: (): Promise<boolean> => ipcRenderer.invoke('vibisual:app:drag-start'),
    endDrag: (commit?: boolean, appId?: string): Promise<boolean> => ipcRenderer.invoke('vibisual:app:drag-end', { commit, appId }),
    redock: (): Promise<boolean> => ipcRenderer.invoke('vibisual:app:redock'),
    ackRedock: (requestId: string): Promise<boolean> => ipcRenderer.invoke('vibisual:app:redock-ack', requestId),
    ackTarget: (requestId: string, accepted: boolean): Promise<boolean> => ipcRenderer.invoke('vibisual:app:target-ack', { requestId, accepted }),
    onRedock: (cb: (payload: { requestId: string; appId: string; params: Record<string, string>; geometry?: { x: number; y: number; w: number; h: number } }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { requestId: string; appId: string; params: Record<string, string>; geometry?: { x: number; y: number; w: number; h: number } }): void => cb(payload);
      ipcRenderer.on('vibisual:app:redock', listener);
      return () => ipcRenderer.removeListener('vibisual:app:redock', listener);
    },
    onDragState: (cb: (payload: { appId: string; dragging: boolean; armed: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { appId: string; dragging: boolean; armed: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:app:drag-state', listener);
      return () => ipcRenderer.removeListener('vibisual:app:drag-state', listener);
    },
    onTransferSettled: (cb: (payload: { appId: string; transferred: boolean }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { appId: string; transferred: boolean }): void => cb(payload);
      ipcRenderer.on('vibisual:app:transfer-settled', listener);
      return () => ipcRenderer.removeListener('vibisual:app:transfer-settled', listener);
    },
    /** 그 앱만 아는 기능. 코어는 뜻을 모르고 그대로 넘긴다. */
    invoke: (appId: string, action: string, payload?: unknown): Promise<unknown> =>
      ipcRenderer.invoke('vibisual:app:invoke', { appId, action, payload }),
    /** 앱 창 한정 — "이 대상을 보여라" 신호 구독(같은 앱을 다시 열었을 때). */
    onShowTarget: (cb: (payload: { appId: string; hash: string; requestId?: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { appId: string; hash: string; requestId?: string }): void => cb(payload);
      ipcRenderer.on('vibisual:app:show-target', listener);
      return () => ipcRenderer.removeListener('vibisual:app:show-target', listener);
    },
    /** §5.13 (S-11) 밖에 떠 있는 앱 창 목록 — 처음 한 번 묻는다(바뀔 때는 `onList` 로 받는다). */
    list: (): Promise<AppWindowListWire> => ipcRenderer.invoke('vibisual:app:list'),
    onList: (cb: (list: AppWindowListWire) => void): (() => void) => {
      const listener = (_e: unknown, list: AppWindowListWire): void => cb(list);
      ipcRenderer.on('vibisual:app:list', listener);
      return () => ipcRenderer.removeListener('vibisual:app:list', listener);
    },
    /** §5.13 (S-11) 밖에 이미 떠 있는 그 창을 앞으로 세운다(새로 열지 않는다). 그 창이 없으면 false. */
    focus: (appId: string, windowId?: number): Promise<boolean> => ipcRenderer.invoke('vibisual:app:focus', { appId, windowId }),
    /** §5.13 (S-11) 앱 창 한정 — 본체가 이 창을 불렀다는 기척 신호(테두리를 한 번 비춘다). */
    onAttention: (cb: (payload: { appId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { appId: string }): void => cb(payload);
      ipcRenderer.on('vibisual:app:attention', listener);
      return () => ipcRenderer.removeListener('vibisual:app:attention', listener);
    },
  },
  /** §4 자동 업데이트 surface — VS Code 식 업데이트 버튼. */
  update: {
    /** 수동 체크 트리거(부팅 직후·주기 체크는 main 이 자동). 갱신된 상태를 반환. */
    check: (): Promise<UpdateState> => ipcRenderer.invoke('vibisual:update:check'),
    /** 다운로드 완료 상태에서 재시작+설치. true=실행됨. */
    install: (): Promise<boolean> => ipcRenderer.invoke('vibisual:update:install'),
    /** 현재 업데이트 상태 1회 조회(마운트 시 초기값 채우기). */
    getState: (): Promise<UpdateState> => ipcRenderer.invoke('vibisual:update:get-state'),
    /** main 이 푸시하는 업데이트 상태 구독 — checking/available/downloading/downloaded/error. */
    onStatus: (cb: (state: UpdateState) => void): (() => void) => {
      const listener = (_e: unknown, state: UpdateState): void => cb(state);
      ipcRenderer.on('vibisual:update:status', listener);
      return () => ipcRenderer.removeListener('vibisual:update:status', listener);
    },
  },
  /** §4 모바일 웹 접속 모드 surface — File 메뉴 Mobile Access 모달. */
  mobile: {
    /** 현재 상태 1회 조회(모달 오픈 시 초기값). */
    getState: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:get-state'),
    /** LAN 리스너 기동 + 페어링 코드 발급. 갱신된 상태를 반환. */
    enable: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:enable'),
    /** LAN 리스너 종료(연결된 모바일 클라이언트도 끊는다). */
    disable: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:disable'),
    /** 새 페어링 코드 발급 — 실패 잠금 해제 겸용. */
    regenCode: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:regen-code'),
    /** §4 — UPnP 외부 개방 켜기(공유기 포트 자동 개방 + HTTPS). */
    enableExternal: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:enable-external'),
    /** §4 — 외부 개방 끄기(UPnP 매핑 제거 + HTTPS 종료). */
    disableExternal: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:disable-external'),
    /** §4 — QR 페어링 티켓 발급(3분). 기존 티켓이 있으면 폐기하고 새로 만든다. */
    issueQr: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:issue-qr'),
    /** §4 — QR 페어링 티켓 즉시 폐기(이미 페어링된 기기는 유지). */
    revokeQr: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:revoke-qr'),
    /**
     * 공유기에 손으로 만든 포워딩 규칙을 지웠다는 확인 — 뒷정리 안내를 내린다.
     * 우리가 지울 수 없는 규칙이라 사람이 알려 주는 것 말고는 확인할 방법이 없다.
     */
    ackManualForward: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:ack-manual-forward'),
    /** §4 — 페어링된 기기 하나를 끊는다(세션 폐기 + 열린 소켓 종료). 저장하지 못하면 reject. */
    revokeDevice: (id: string): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:revoke-device', id),
    /** §4 — 페어링된 기기를 모두 끊는다. */
    revokeAllDevices: (): Promise<MobileAccessState> => ipcRenderer.invoke('vibisual:mobile:revoke-all-devices'),
    /** main 이 푸시하는 상태 변경 구독(페어링 성공/클라이언트 접속·해제 등). */
    onStatus: (cb: (state: MobileAccessState) => void): (() => void) => {
      const listener = (_e: unknown, state: MobileAccessState): void => cb(state);
      ipcRenderer.on('vibisual:mobile:status', listener);
      return () => ipcRenderer.removeListener('vibisual:mobile:status', listener);
    },
  },
  /**
   * §4 메신저 원격제어 브리지 surface — File 메뉴 Remote Control 모달.
   * 모바일 웹(위)과 **방향이 반대**다: 여기서는 우리가 포트를 열지 않고 바깥으로 나가서 붙는다.
   * 봇 토큰은 이 문으로 **되돌아 나오지 않는다**(상태에는 hasToken 만 실린다).
   */
  chat: {
    /** 현재 상태 1회 조회(모달 오픈 시 초기값). */
    getState: (): Promise<ChatBridgeState> => ipcRenderer.invoke('vibisual:chat:get-state'),
    /** 저장 전 토큰 검증 — 봇 이름을 돌려줘 사용자가 성공을 눈으로 확인한다. */
    verifyToken: (kind: ChatChannelKind, token: string): Promise<{ ok: boolean; botName?: string; error?: string }> =>
      ipcRenderer.invoke('vibisual:chat:verify-token', kind, token),
    /** 토큰 저장(빈 문자열이면 지우고 채널을 끈다). */
    setToken: (kind: ChatChannelKind, token: string): Promise<ChatBridgeState> =>
      ipcRenderer.invoke('vibisual:chat:set-token', kind, token),
    /** 채널 켜기 — 그때 처음 바깥으로 나간다. */
    enable: (kind: ChatChannelKind): Promise<ChatBridgeState> => ipcRenderer.invoke('vibisual:chat:enable', kind),
    /** 채널 끄기(재시도 타이머까지 정리). */
    disable: (kind: ChatChannelKind): Promise<ChatBridgeState> => ipcRenderer.invoke('vibisual:chat:disable', kind),
    /** 딥링크 페어링 티켓 발급(3분). 채널당 살아 있는 티켓은 항상 한 장. */
    issuePair: (kind: ChatChannelKind): Promise<ChatBridgeState> => ipcRenderer.invoke('vibisual:chat:issue-pair', kind),
    /** 티켓 즉시 폐기(이미 페어링된 대화는 유지). */
    revokePair: (kind: ChatChannelKind): Promise<ChatBridgeState> => ipcRenderer.invoke('vibisual:chat:revoke-pair', kind),
    /** 페어링된 대화 하나 끊기. */
    unpair: (kind: ChatChannelKind, chatId: string): Promise<ChatBridgeState> =>
      ipcRenderer.invoke('vibisual:chat:unpair', kind, chatId),
    /** 폰으로 나가는 전송량 정책(기본 cards). */
    setVerbosity: (verbosity: ChatVerbosity): Promise<ChatBridgeState> =>
      ipcRenderer.invoke('vibisual:chat:set-verbosity', verbosity),
    /** main 이 푸시하는 상태 변경 구독(연결/페어링/티켓 만료 등). */
    onStatus: (cb: (state: ChatBridgeState) => void): (() => void) => {
      const listener = (_e: unknown, state: ChatBridgeState): void => cb(state);
      ipcRenderer.on('vibisual:chat:status', listener);
      return () => ipcRenderer.removeListener('vibisual:chat:status', listener);
    },
  },
  /** §4 임베디드 인터랙티브 터미널 surface — IDE 창 안 PTY. */
  terminal: {
    /**
     * 셸+claude prefill PTY 생성. termId 는 renderer 가 (agent+session) 으로 부여.
     * §5.5 #17-20 — `command` 를 주면 claude 대신 그 명령을 띄우는 실행 런처가 된다.
     */
    create: (spec: {
      termId: string;
      cwd: string;
      config: AgentConfig;
      cols?: number;
      rows?: number;
      command?: string;
      autoRun?: boolean;
      env?: Record<string, string>;
      scrollbackLines?: number;
    }): Promise<{ ok: boolean; error?: string; windowsBuild?: number }> =>
      ipcRenderer.invoke('vibisual:term:create', spec),
    /** xterm 키 입력 → PTY stdin. */
    write: (termId: string, data: string): Promise<void> =>
      ipcRenderer.invoke('vibisual:term:write', { termId, data }),
    /** xterm 리사이즈 → PTY. */
    resize: (termId: string, cols: number, rows: number): Promise<void> =>
      ipcRenderer.invoke('vibisual:term:resize', { termId, cols, rows }),
    /** PTY 종료(컴포넌트 unmount / IDE 닫기 / 모드 전환). */
    kill: (termId: string): Promise<void> => ipcRenderer.invoke('vibisual:term:kill', termId),
    /** §4 (CMD ②) — 전경 프로세스명·크기. 탭 라벨 보조 표기 + 상태 신고에 실린다. */
    info: (termId: string): Promise<{ process?: string; cols: number; rows: number } | null> =>
      ipcRenderer.invoke('vibisual:term:info', termId),
    /** main 이 PTY 출력 바이트를 푸시 — 해당 termId 만 골라 xterm.write. */
    onData: (cb: (payload: { termId: string; data: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { termId: string; data: string }): void => cb(payload);
      ipcRenderer.on('vibisual:term:data', listener);
      return () => ipcRenderer.removeListener('vibisual:term:data', listener);
    },
    /** main 이 PTY 종료를 푸시 — xterm 에 종료 안내 표시. */
    onExit: (cb: (payload: { termId: string; exitCode: number }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { termId: string; exitCode: number }): void => cb(payload);
      ipcRenderer.on('vibisual:term:exit', listener);
      return () => ipcRenderer.removeListener('vibisual:term:exit', listener);
    },
    /** §4 (CMD ⑫ I) — 다른 창·폰이 이 터미널을 가져갔다. */
    onDetached: (cb: (payload: { termId: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { termId: string }): void => cb(payload);
      ipcRenderer.on('vibisual:term:detached', listener);
      return () => ipcRenderer.removeListener('vibisual:term:detached', listener);
    },
  },
  /** §5.9 화면/프로그램 캡처 버블 surface — desktopCapturer 소스 열거 + 원격 조작 입력 주입. */
  capture: {
    /** 캡처 가능한 화면·창 목록(썸네일 data URL 포함). picker 그리드 렌더용. */
    listSources: (): Promise<CaptureSourceInfo[]> => ipcRenderer.invoke('vibisual:capture:list-sources'),
    /** §5.9 Phase B — 캡처 본체 위 제스처를 OS 입력으로 주입(원격 조작). */
    sendInput: (event: CaptureInputEvent): Promise<CaptureInjectResult> => ipcRenderer.invoke('vibisual:capture:input', event),
    /** §5.9 — 대상 화면/창의 사각형(DIP+물리). 드래그 중 손 움직임만 뽑아내는 데 쓴다. */
    targetRect: (spec: { sourceId: string; sourceKind: CaptureSourceKind; sourceName: string }): Promise<CaptureTargetRect> =>
      ipcRenderer.invoke('vibisual:capture:target-rect', spec),
    /** §5.17 (B) — 프리뷰에서 그은 사각형을 이 창에서 그대로 찍는다(프리뷰 → 입력창 첨부). */
    pageRegion: (rect: PreviewSnipRect): Promise<PageRegionCapture> =>
      ipcRenderer.invoke('vibisual:capture:page-region', rect),
  },
  /**
   * §3.7 — 바깥 브라우저 열기 실패 알림(여는 길은 renderer 의 `window.open(url, '_blank')` 하나 — 이건 main 이 "안 열렸다"를 알리는 반대 방향).
   * 리눅스는 `shell.openExternal` 이 실패해도 resolve 해 renderer 가 스스로 알 수 없다.
   */
  externalOpen: {
    onFailed: (cb: (payload: ExternalOpenFailure) => void): (() => void) => {
      const listener = (_e: unknown, payload: ExternalOpenFailure): void => cb(payload);
      ipcRenderer.on('vibisual:external-open-failed', listener);
      return () => ipcRenderer.removeListener('vibisual:external-open-failed', listener);
    },
  },

  /**
   * §4 폴더 우클릭으로 프로젝트 열기 — main 이 등록을 끝낸 프로젝트의 표시명을 메인 창에 넘긴다.
   * 구독을 건 **뒤** `shellOpenReady()` 를 불러야 한다 — 그 전에 열린 것은 그 응답으로 온다.
   */
  project: {
    onOpenedFromShell: (cb: (payload: { name: string }) => void): (() => void) => {
      const listener = (_e: unknown, payload: { name: string }): void => cb(payload);
      ipcRenderer.on('vibisual:project:opened-from-shell', listener);
      return () => ipcRenderer.removeListener('vibisual:project:opened-from-shell', listener);
    },
    shellOpenReady: (): Promise<string[]> => ipcRenderer.invoke('vibisual:project:shell-open-ready'),
  },

  /**
   * §3.2.1 — 종료 직전 디스크에 안 앉힌 초안(세션 입력·IDE 폼·명령 히스토리)을 지금 밀라는 신호. 평소 flush 는 `pagehide`/`beforeunload`/`visibilitychange` 인데
   * `app.exit(0)` 종료엔 셋 다 안 뜬다. Durable writes must finish before acknowledging success. Failure keeps the app open.
   */
  lifecycle: {
    onFlushDraftsCanceled: (cb: () => void): (() => void) => {
      const listener = (): void => { cb(); };
      ipcRenderer.on('vibisual:lifecycle:flush-drafts:canceled', listener);
      return () => ipcRenderer.removeListener('vibisual:lifecycle:flush-drafts:canceled', listener);
    },
    onFlushDrafts: (cb: () => boolean | Promise<boolean>): (() => void) => {
      // 채널 이름 정본은 main 의 `rendererFlushPlan.ts` — 바꾸면 양쪽을 함께 고친다.
      const listener = (_e: unknown, payload: { requestId?: number } | undefined): void => {
        void Promise.resolve().then(cb).then(
          (ok) => ipcRenderer.send('vibisual:lifecycle:flush-drafts:done', { requestId: payload?.requestId ?? 0, ok: ok === true }),
          () => ipcRenderer.send('vibisual:lifecycle:flush-drafts:done', { requestId: payload?.requestId ?? 0, ok: false }),
        );
      };
      ipcRenderer.on('vibisual:lifecycle:flush-drafts', listener);
      return () => ipcRenderer.removeListener('vibisual:lifecycle:flush-drafts', listener);
    },
    /**
     * §3.7 · §9 「시작 화면(스플래시)」 — **본체 창이 첫 화면을 다 그렸다.** 앱을 켤 때 본체 창은 숨긴 채 그리고
     * 스플래시가 그 앞을 지킨다. main 은 이 신호(와 부팅 확인·메인 스레드의 조용함)를 보고 창을 보인다.
     * 본체 창이 아닌 창이 보내거나 이미 보인 뒤면 main 이 무시한다(거짓). 채널 정본은 main 의 `mainReveal.ts`.
     */
    mainReady: (): Promise<boolean> => ipcRenderer.invoke('vibisual:lifecycle:main-ready'),
  },
  /**
   * §5.13 (Y) 40-12 — 계측. 렌더러 계측 스위치(`__VIBI_PERF__`)를 켠 창만 부른다(기본 비용 0). 이 창(렌더러)의 메모리·Blink 힙과
   * 앱 전체 프로세스별 메모리(main 의 `app.getAppMetrics()` — GPU 포함, Windows 는 privateBytes 도), 그리고 `main-stall.log` 에
   * 남길 한 줄. `residentSet` 은 Linux·Windows 만 준다(macOS 에서는 비어 있다).
   */
  perf: {
    memory: async (): Promise<PerfMemoryWire> => {
      let renderer: PerfRendererMemoryWire | null = null;
      try {
        const info = await process.getProcessMemoryInfo();
        const blink = process.getBlinkMemoryInfo();
        renderer = {
          privateKB: info.private,
          ...(typeof info.residentSet === 'number' ? { residentKB: info.residentSet } : {}),
          blinkAllocatedKB: blink.allocated,
          blinkTotalKB: blink.total,
        };
      } catch {
        renderer = null;
      }
      const processes = await (ipcRenderer.invoke('vibisual:perf:metrics') as Promise<PerfProcessMemoryWire[]>).catch(() => []);
      return { renderer, processes };
    },
    log: (line: string): void => { ipcRenderer.send('vibisual:perf:line', String(line).slice(0, 4000)); },
  },
};

if (process.contextIsolated) {
  try {
    contextBridge.exposeInMainWorld('electron', electronAPI);
    contextBridge.exposeInMainWorld('api', api);
  } catch (error) {
    console.error('[preload] contextBridge expose failed', error);
  }
} else {
  console.error('[preload] contextIsolation is OFF — refusing to expose api (security invariant).');
}

export type DesktopApi = typeof api;
