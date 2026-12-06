import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  PREVIEW_CONTROL_PAGE_TIMEOUT_MS,
  WEB_PAGE_PARTITION,
  isRemoteWebUrl,
  previewControlBootstrap,
  previewControlExecScript,
  type PreviewControlErrorCode,
  type PreviewControlReply,
  type PreviewControlRequest,
} from '@vibisual/shared';

import { canUseWebview } from '../Preview/PreviewFrames.js';
import { toProxyUrl } from '../../utils/iframeProxyUrl.js';
import { normalizeWebAddress } from '../../utils/webAddress.js';
import { PreviewBrowserBar } from './PreviewBrowserBar.js';
import { usePreviewAgentControl } from './usePreviewAgentControl.js';

/**
 * IDEWebPagePane.tsx — §5.5 #17-27 ⑱ (j) 주소로 연 웹 탭의 몸통. 싣는 규칙은 §5.23 「더블클릭」 그대로:
 * 공인 호스트 = 격리 웹뷰(손님 설정은 main 이 다시 쓴다), 루프백·사설 = iframe 프록시, 웹뷰 없는 휴대폰 웹 = 샌드박스 iframe.
 * ⑱ (j) ⑤ [AI 조작] — 웹뷰는 `executeJavaScript` 로, 프록시 iframe 은 프록시가 넣은 조각에 메시지로. 휴대폰 웹의 남의 사이트는 길이 없어 토글을 세우지 않는다.
 */

const LOCAL_IFRAME_SANDBOX = 'allow-scripts allow-same-origin allow-forms allow-popups';
const WEB_IFRAME_SANDBOX = `${LOCAL_IFRAME_SANDBOX} allow-popups-to-escape-sandbox`;
/** 새로고침 뒤 다 실릴 때까지 기다리는 한도(에이전트의 `reload` 가 이 값 안에 답한다). */
const RELOAD_SETTLE_MS = 5_000;

/** Electron 웹뷰 요소에서 쓰는 몇 가지 — 타입 정의가 없어 필요한 것만 적는다. */
interface WebviewLike extends HTMLElement {
  canGoBack?: () => boolean;
  canGoForward?: () => boolean;
  goBack?: () => void;
  goForward?: () => void;
  reload?: () => void;
  getWebContentsId?: () => number;
  executeJavaScript?: (code: string) => Promise<unknown>;
}

/** 데스크톱 앱인가 — 웹뷰가 없는 데스크톱 창에서는 공인 페이지를 본체 렌더러에 싣지 않는다(§5.23 ①). */
function isDesktopRenderer(): boolean {
  return typeof navigator !== 'undefined' && /\bElectron\//.test(navigator.userAgent);
}

function failReply(requestId: string, error: PreviewControlErrorCode, text: string): PreviewControlReply {
  return { requestId, ok: false, error, text };
}

export const IDEWebPagePane = memo(function IDEWebPagePane({
  root,
  url,
  onNavigate,
  barHidden = false,
  visible = true,
  onControlChange,
}: {
  root: string | null;
  /** 이 탭이 연 주소. */
  url: string;
  /** 주소 칸에서 새 주소로 — 이 탭이 그 주소의 탭이 된다. */
  onNavigate: (url: string) => void;
  /** ⑰ 최대화 중이면 브라우저 줄을 걷는다. */
  barHidden?: boolean;
  visible?: boolean;
  onControlChange?: (on: boolean) => void;
}): React.JSX.Element {
  const { t } = useTranslation();
  const remote = isRemoteWebUrl(url);
  const webview = remote && canUseWebview();
  const blocked = remote && !webview && isDesktopRenderer();
  /** 조작할 길이 있는가 — 웹뷰(직접 실행) 또는 프록시 iframe(우리 조각). */
  const controllable = webview || !remote;

  /** 지금 보는 곳(웹뷰 안 링크로 옮겨 가면 따라간다). */
  const [current, setCurrent] = useState(url);
  const [nav, setNav] = useState({ back: false, forward: false });
  const [reloadKey, setReloadKey] = useState(0);
  const [guestId, setGuestId] = useState<number | null>(null);
  const viewRef = useRef<WebviewLike | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  /** 다 실리기를 기다리는 자리(에이전트의 `reload`). */
  const loadWaitersRef = useRef<Array<() => void>>([]);
  const settleLoads = useCallback((): void => {
    for (const w of loadWaitersRef.current.splice(0)) w();
  }, []);

  useEffect(() => { setCurrent(url); }, [url]);

  const call = useCallback((fn: 'goBack' | 'goForward' | 'reload'): void => {
    try { viewRef.current?.[fn]?.(); } catch { /* dom-ready 전 */ }
  }, []);
  const handleReload = useCallback((): void => {
    if (webview) call('reload');
    else setReloadKey((n) => n + 1);
  }, [webview, call]);

  // ⑱ (j) ⑤ — [AI 조작]. 웹뷰는 메시지 다리가 없어 직접 실행한다.
  const exec = useCallback(async (req: PreviewControlRequest): Promise<PreviewControlReply> => {
    const el = viewRef.current;
    if (!el?.executeJavaScript) return failReply(req.requestId, 'no-bridge', 'the page is not loaded yet');
    let timer: ReturnType<typeof setTimeout> | null = null;
    try {
      const out = await Promise.race([
        el.executeJavaScript(previewControlExecScript(req)),
        new Promise<null>((resolve) => { timer = setTimeout(() => resolve(null), PREVIEW_CONTROL_PAGE_TIMEOUT_MS); }),
      ]);
      const r = (out && typeof out === 'object' ? out : null) as { ok?: unknown; text?: unknown; error?: unknown } | null;
      if (!r) return failReply(req.requestId, 'no-bridge', 'the page did not answer — it may still be loading; try reload then snapshot');
      const text = typeof r.text === 'string' ? r.text : '';
      return r.ok === true
        ? { requestId: req.requestId, ok: true, text }
        : failReply(req.requestId, (typeof r.error === 'string' ? r.error : 'page-error') as PreviewControlErrorCode, text);
    } catch (err) {
      return failReply(req.requestId, 'page-error', err instanceof Error ? err.message : String(err));
    } finally {
      if (timer) clearTimeout(timer);
    }
  }, []);
  const control = usePreviewAgentControl({
    enabled: controllable && !blocked,
    visible,
    onControlChange,
    ...(webview ? { guestId } : {}),
    root,
    relPath: url,
    page: current,
    frame: () => frameRef.current,
    reload: () => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RELOAD_SETTLE_MS);
      loadWaitersRef.current.push(() => { clearTimeout(timer); resolve(); });
      handleReload();
    }),
    ...(webview ? { exec } : {}),
    // 켜는 순간 조각을 세워 그 뒤의 콘솔·오류를 받아 둔다(웹뷰는 문서마다 다시 세운다 — 아래 dom-ready).
    onTurnOn: () => {
      if (guestId !== null) void viewRef.current?.executeJavaScript?.(previewControlBootstrap()).catch(() => {});
    },
  });
  const controlOnRef = useRef(control.on);
  controlOnRef.current = control.on;

  // 웹뷰의 이동 신호 — 주소 칸·뒤로/앞으로 손잡이를 맞추고, 켜 둔 판이면 새 문서마다 조각을 세운다.
  useEffect(() => {
    const el = viewRef.current;
    if (!webview || !el) return undefined;
    const sync = (e: Event): void => {
      const next = (e as Event & { url?: string }).url;
      if (typeof next === 'string' && next) setCurrent(next);
      try {
        setNav({ back: el.canGoBack?.() ?? false, forward: el.canGoForward?.() ?? false });
      } catch { /* dom-ready 전 */ }
    };
    const ready = (e: Event): void => {
      sync(e);
      const id = el.getWebContentsId?.();
      setGuestId(typeof id === 'number' && id > 0 ? id : null);
      if (controlOnRef.current) void el.executeJavaScript?.(previewControlBootstrap()).catch(() => {});
    };
    el.addEventListener('did-navigate', sync);
    el.addEventListener('did-navigate-in-page', sync);
    el.addEventListener('dom-ready', ready);
    el.addEventListener('did-stop-loading', settleLoads);
    return () => {
      el.removeEventListener('did-navigate', sync);
      el.removeEventListener('did-navigate-in-page', sync);
      el.removeEventListener('dom-ready', ready);
      el.removeEventListener('did-stop-loading', settleLoads);
    };
  }, [webview, url, settleLoads]);

  // 바깥 브라우저 — 앱에 하나뿐인 여는 길(`window.open` → main 의 바깥 열기, §3.7).
  const openExternal = useCallback((): void => {
    window.open(current, '_blank', 'noopener');
  }, [current]);

  const submitAddress = useCallback((text: string): boolean => {
    const next = normalizeWebAddress(text);
    if (!next) return false;
    if (next === url) handleReload();
    else onNavigate(next);
    return true;
  }, [url, onNavigate, handleReload]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-gray-950">
      {!barHidden && (
        <PreviewBrowserBar
          canBack={webview && nav.back}
          canForward={webview && nav.forward}
          onBack={() => call('goBack')}
          onForward={() => call('goForward')}
          onReload={handleReload}
          reloadDisabled={blocked}
          address={current}
          addressTitle={current}
          onSubmitAddress={submitAddress}
          {...(controllable && !blocked
            ? { agentControl: { on: control.on, acting: control.acting, onToggle: control.toggle } }
            : {})}
          onOpenExternal={openExternal}
        />
      )}

      {blocked ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-4 text-center text-[12px] text-gray-500">
          <p>{t('ide.paneOpener.address.noWebview')}</p>
          <button
            type="button"
            onClick={openExternal}
            className="rounded border border-gray-700 px-2 py-0.5 text-gray-300 transition-colors hover:bg-gray-800"
          >
            {t('ide.editor.html.openExternal')}
          </button>
        </div>
      ) : webview ? (
        <webview
          ref={(el: HTMLElement | null) => { viewRef.current = el as WebviewLike | null; }}
          key={url}
          src={url}
          partition={WEB_PAGE_PARTITION}
          title={current}
          className="min-h-0 flex-1 bg-white"
        />
      ) : (
        <iframe
          ref={frameRef}
          key={`${url}#${String(reloadKey)}`}
          src={remote ? url : toProxyUrl(url)}
          title={current}
          sandbox={remote ? WEB_IFRAME_SANDBOX : LOCAL_IFRAME_SANDBOX}
          onLoad={settleLoads}
          className="min-h-0 flex-1 border-0 bg-white"
        />
      )}
    </div>
  );
});
