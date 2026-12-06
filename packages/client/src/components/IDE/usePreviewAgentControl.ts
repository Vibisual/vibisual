import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { PreviewControlReply, PreviewControlRequest } from '@vibisual/shared';

import {
  readPreviewAgentControl,
  registerPreviewControl,
  schedulePreviewPresence,
  writePreviewAgentControl,
} from './previewControlClient.js';

/** 에이전트가 만진 뒤 토글이 빛나는 시간. */
const ACTING_GLOW_MS = 1_500;

/**
 * §5.5 #17-27 ⑮ (i)·⑱ (j) ⑤ — 판 하나의 [AI 조작] 상태와 등록. 파일 페이지 판과 웹 탭이 같은 규칙을 쓰게 한 곳에 둔다.
 * 등록부는 값이 아니라 읽는 함수를 쥐므로 매 렌더 최신 값을 ref 로 건넨다. `enabled=false` 면 등록하지 않는다(조작할 길이 없는 판).
 */
export function usePreviewAgentControl(input: {
  enabled: boolean;
  visible: boolean;
  onControlChange?: (on: boolean) => void;
  /** 웹뷰는 dom-ready 이후 받은 guest ID, 붙기 전에는 null. iframe은 창의 실행권을 함께 쓴다. */
  guestId?: number | null;
  root: string | null;
  relPath: string;
  page: string;
  frame: () => HTMLIFrameElement | null;
  reload: () => Promise<void>;
  exec?: (req: PreviewControlRequest) => Promise<PreviewControlReply>;
  /** 켜는 순간(웹뷰는 이때 조각을 세워 그 뒤의 콘솔을 받아 둔다). */
  onTurnOn?: () => void;
}): { on: boolean; acting: boolean; toggle: () => void } {
  const [on, setOn] = useState(readPreviewAgentControl);
  const [acting, setActing] = useState(false);
  const latest = useRef(input);
  latest.current = input;
  const onRef = useRef(on);
  onRef.current = on;
  const regRef = useRef<{ touch: () => void } | null>(null);

  const { enabled, root, relPath, onControlChange } = input;
  const controlled = enabled && on;
  useLayoutEffect(() => { onControlChange?.(controlled); }, [controlled, onControlChange]);

  const frameId = useId();
  const backgroundTarget = input.guestId === undefined ? frameId : input.guestId;
  useEffect(() => {
    if (!controlled || backgroundTarget === null) return;
    const setExecution = window.api?.setPreviewBackgroundExecution;
    if (!setExecution) return;
    void setExecution(backgroundTarget, true).catch(() => {});
    return () => { void setExecution(backgroundTarget, false).catch(() => {}); };
  }, [controlled, backgroundTarget]);

  useEffect(() => {
    if (!enabled || !root) return undefined;
    let glow: ReturnType<typeof setTimeout> | null = null;
    const reg = registerPreviewControl({
      root,
      relPath,
      page: () => latest.current.page,
      frame: () => latest.current.frame(),
      allowed: () => onRef.current,
      reload: () => latest.current.reload(),
      ...(latest.current.exec ? { exec: (req: PreviewControlRequest) => latest.current.exec!(req) } : {}),
      onActing: () => {
        setActing(true);
        if (glow) clearTimeout(glow);
        glow = setTimeout(() => setActing(false), ACTING_GLOW_MS);
      },
    });
    regRef.current = reg;
    return () => {
      if (glow) clearTimeout(glow);
      regRef.current = null;
      reg.dispose();
    };
  }, [enabled, root, relPath]);

  // 숨은 문서의 리디렉트는 주소만 갱신하고 사용자가 방금 선택한 판의 순위를 지킨다.
  useEffect(() => {
    if (!regRef.current) return;
    if (input.visible) regRef.current.touch();
    else schedulePreviewPresence();
  }, [input.visible, input.page, enabled, root, relPath]);

  const toggle = useCallback(() => {
    const next = !onRef.current;
    onRef.current = next;
    setOn(next);
    writePreviewAgentControl(next);
    if (next) {
      regRef.current?.touch();
      latest.current.onTurnOn?.();
    } else schedulePreviewPresence();
  }, []);

  return { on, acting, toggle };
}
