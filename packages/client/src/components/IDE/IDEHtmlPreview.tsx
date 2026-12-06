import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { workspaceSiteSrc } from '../../utils/workspaceSite.js';
import {
  EMPTY_HTML_PREVIEW_HISTORY,
  canGoBack,
  canGoForward,
  htmlPreviewAddress,
  pushHtmlPreviewHistory,
  readHtmlPreviewBackdrop,
  readHtmlPreviewReport,
  stepHtmlPreviewHistory,
  withCacheToken,
  type HtmlPreviewHistory,
} from './htmlPreviewNav.js';
import { PreviewBrowserBar } from './PreviewBrowserBar.js';
import { usePreviewAgentControl } from './usePreviewAgentControl.js';
import { useIDEPaneActions } from './idePane.js';
import { editorWebTab } from '../../stores/editorOpener.js';
import { normalizeWebAddress } from '../../utils/webAddress.js';

/** 새로고침 뒤 새 문서가 위치를 신고하기까지 기다리는 한도(에이전트의 `reload` 가 이 값 안에 답한다). */
const RELOAD_SETTLE_MS = 5_000;

/**
 * IDEHtmlPreview.tsx — §5.5 #17-27 ⑮ 편집창 안 작은 브라우저(iframe + 조작 줄). 렌더는 Chromium(§5.13 (R) 과 같은 판단).
 * 폭 프리셋·요소 집기는 넣지 않는다 — §7.11 프리뷰의 몫이고 여기는 파일 한 장을 보는 자리다.
 * 브라우저 줄은 웹 탭과 같은 `PreviewBrowserBar` 한 벌(⑱ (j) ③). ⑮ (i) [AI 조작] 은 `usePreviewAgentControl`.
 */

interface IDEHtmlPreviewProps {
  /** 프로젝트 루트 절대 경로. */
  root: string;
  /** 루트 기준 상대 경로(열려 있는 그 파일). */
  relPath: string;
  /** 디스크 수정 시각. 저장하거나 밖에서 바뀌면 이 값이 달라지고, 그때 페이지가 다시 그려진다(⑮ (e)). */
  mtimeMs: number;
  /** OS 기본 브라우저로 넘긴다(§5.13 (R-6) 재사용 — 새 레일 ❌). */
  onOpenExternal: () => void;
  /** §5.5 #17-27 ⑰ — 최대화하면 브라우저 줄만 걷는다(iframe 은 그대로 — 보던 페이지·기록이 다시 실리지 않게). */
  barHidden?: boolean;
  visible?: boolean;
  onControlChange?: (on: boolean) => void;
}

export const IDEHtmlPreview = memo(function IDEHtmlPreview({
  root,
  relPath,
  mtimeMs,
  onOpenExternal,
  barHidden = false,
  visible = true,
  onControlChange,
}: IDEHtmlPreviewProps): React.JSX.Element {
  const { t } = useTranslation();
  const frameRef = useRef<HTMLIFrameElement>(null);

  /** 캐시 무력화 토큰(처음 = 디스크 수정 시각, [새로고침] = 지금). 저장했는데 안 바뀜(브라우저 캐시)이 가장 흔한 실패라 URL 자체를 바꾼다. */
  const [token, setToken] = useState(() => mtimeMs);
  // 아래 효과와 **같은 식**으로 시작한다 — 다르면 마운트 직후 한 번 더 실어 오게 된다.
  const [src, setSrc] = useState(() => withCacheToken(workspaceSiteSrc(root, relPath), token));
  const [current, setCurrent] = useState<string | null>(null);
  const [history, setHistory] = useState<HtmlPreviewHistory>(EMPTY_HTML_PREVIEW_HISTORY);
  /** 페이지가 알려 온 바탕색(`null` = 흰 종이). iframe 자기 바탕을 이 색으로 칠한다 — 아래 iframe 주석. */
  const [backdrop, setBackdrop] = useState<string | null>(null);

  /** 다른 파일로 갈아탔다 — 기록도 주소도 처음부터 다시 센다(옛 파일의 기록이 남으면 안 된다). */
  useEffect(() => {
    setCurrent(null);
    setHistory(EMPTY_HTML_PREVIEW_HISTORY);
  }, [root, relPath]);

  /** 파일이 디스크에서 바뀌면(저장 포함) 그 자리에서 다시 그린다 — 보고 있던 페이지 그대로. */
  useEffect(() => {
    setToken(mtimeMs);
  }, [mtimeMs]);

  /** 토큰이 바뀌면 지금 보는 곳을 다시 연다(처음 연 파일 ❌ — 링크로 옮겨 간 페이지가 저장마다 튕기지 않게). */
  const currentRef = useRef<string | null>(null);
  currentRef.current = current;
  useEffect(() => {
    setSrc(withCacheToken(currentRef.current ?? workspaceSiteSrc(root, relPath), token));
    // 열었던 파일이 아니라 token 을 보는 이유 — 위 설명대로 "지금 보고 있는 곳"을 다시 열기 위해서다.
  }, [token, root, relPath]);

  /** ⑮ (i) — 에이전트의 `reload` 가 새 문서의 첫 신고를 기다리는 자리. */
  const reloadWaitersRef = useRef<Array<() => void>>([]);

  /** ⑮ (b) — 페이지가 알려 온 위치는 우리 창구 주소만 받는다(`readHtmlPreviewReport` — iframe 안 프로젝트 스크립트가 주소 칸을 쓰지 못하게). */
  useEffect(() => {
    const onMessage = (e: MessageEvent): void => {
      if (e.source !== frameRef.current?.contentWindow) return;
      const url = readHtmlPreviewReport(e.data);
      if (url === null) return;
      const nextBackdrop = readHtmlPreviewBackdrop(e.data);
      if (nextBackdrop !== undefined) setBackdrop(nextBackdrop);
      setCurrent(url);
      setHistory((prev) => pushHtmlPreviewHistory(prev, url));
      const waiters = reloadWaitersRef.current.splice(0);
      for (const w of waiters) w();
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, []);

  const step = useCallback((direction: -1 | 1): void => {
    setHistory((prev) => {
      const moved = stepHtmlPreviewHistory(prev, direction);
      if (!moved) return prev;
      setCurrent(moved.url);
      setSrc(moved.url);
      return moved.history;
    });
  }, []);

  const handleReload = useCallback(() => setToken(Date.now()), []);
  const handleHome = useCallback(() => {
    const url = workspaceSiteSrc(root, relPath, Date.now());
    setCurrent(null);
    setHistory(EMPTY_HTML_PREVIEW_HISTORY);
    setSrc(url);
  }, [root, relPath]);

  const address = htmlPreviewAddress(current, root, relPath);

  // ⑮ (i) — 에이전트 조작(웹 탭과 같은 훅).
  const control = usePreviewAgentControl({
    enabled: true,
    visible,
    onControlChange,
    root,
    relPath,
    page: address,
    frame: () => frameRef.current,
    reload: () => new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, RELOAD_SETTLE_MS);
      reloadWaitersRef.current.push(() => { clearTimeout(timer); resolve(); });
      setToken(Date.now());
    }),
  });

  // ⑱ (j) ③ — 주소 칸에 웹 주소를 치면 새 웹 탭으로 연다(보던 파일은 그대로 — 브라우저 새 탭과 같은 손버릇).
  const { openEditorFile } = useIDEPaneActions();
  const submitAddress = useCallback((text: string): boolean => {
    const url = normalizeWebAddress(text);
    if (!url) return false;
    openEditorFile(editorWebTab(url));
    return true;
  }, [openEditorFile]);

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-gray-950">
      {/* 브라우저 줄 — 창이 좁아져도 주소 칸만 양보한다(`min-w-0`), 손잡이는 줄지 않는다.
          ⑰ 최대화 중에는 서지 않는다(자리째 빠진다 — 아래 iframe 은 같은 자리의 같은 노드다). */}
      {/* ⑰ 최대화 중에는 서지 않는다(자리째 빠진다 — 아래 iframe 은 같은 자리의 같은 노드다). */}
      {!barHidden && (
        <PreviewBrowserBar
          canBack={canGoBack(history)}
          canForward={canGoForward(history)}
          onBack={() => step(-1)}
          onForward={() => step(1)}
          onReload={handleReload}
          onHome={{ title: t('ide.editor.html.home', { path: relPath }), run: handleHome }}
          address={address}
          addressTitle={t('ide.editor.html.address', { path: address })}
          onSubmitAddress={submitAddress}
          agentControl={{ on: control.on, acting: control.acting, onToggle: control.toggle }}
          onOpenExternal={onOpenExternal}
        />
      )}

      {/* `sandbox` 로 최상위 이동을 막는다(⑮ (f)). `allow-same-origin` 은 남긴다 — 빼면 불투명 오리진이라 `localStorage` 한 줄에 페이지가 죽는다
         (패키지 앱은 `vibproxy://` 라 어차피 다른 오리진). `target="_blank"` 는 main `setWindowOpenHandler` 가 OS 브라우저로(§3.7). */}
      <iframe
        ref={frameRef}
        src={src}
        title={relPath}
        sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups allow-popups-to-escape-sandbox allow-downloads"
        // 페이지가 자기 배경을 안 칠해도 브라우저처럼 흰 종이에서 시작한다(어두운 깜빡임 ❌).
        // 페이지가 바탕을 알려 오면 그 색 — 판 경계를 빠르게 끌면 다른 프로세스의 페이지가 새 폭을 늦게 그려
        // 그 틈에 이 요소 바탕이 드러난다(다크 페이지 옆에 흰 띠가 번쩍였다).
        className="min-h-0 flex-1 border-0 bg-white"
        style={backdrop === null ? undefined : { backgroundColor: backdrop }}
      />
    </div>
  );
});
