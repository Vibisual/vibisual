import { memo, useCallback, useEffect, useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { NodeResizer, useViewport, type NodeProps } from '@xyflow/react';
import { COMMENT_BOX_DEFAULTS, COMMENT_BOX_LOD } from '@vibisual/shared';
import { canvasHistory } from '../../stores/canvasHistory.js';
import type { Rect } from '../../stores/canvasHistoryOps.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { pickReadableTextColor } from '../../utils/commentBoxStyle.js';
import { isInteractiveTarget, useBubbleSelectGesture } from './bubbleSelectGesture.js';
import { useCanvasNodeSelection } from './useCanvasNodeSelection.js';
import { useEnterSubmit } from '../../hooks/useEnterSubmit.js';
import { IME_ENTER_OWNER } from '../../utils/inputComposition.js';

export interface CommentBoxNodeData {
  /** Comment Box id (store 조회용, Node.id 와 동일 값이지만 명시적으로 data 에도 둠) */
  commentBoxId: string;
  text: string;
  color: string;
  textColor?: string;
  fontSize?: number;
  opacity?: number;
  width: number;
  height: number;
}

/**
 * Comment Box 노드 — React Flow 기본 드래그/선택/리사이즈에 올라타 배경 레이어(낮은 zIndex)에 깔린다. 줌아웃 시 화면 고정 크기 pill 라벨.
 * 자식 동반 이동·membership 갱신은 BubbleMap 의 onNodeDrag/onNodeDragStop 몫.
 */
export const CommentBoxNode = memo(function CommentBoxNode({
  id,
  data,
  selected,
  dragging,
  width: nodeWidth,
  height: nodeHeight,
}: NodeProps): React.JSX.Element {
  const d = data as unknown as CommentBoxNodeData;
  const { t } = useTranslation();
  const updateCommentBox = useGraphStore((s) => s.updateCommentBox);
  const patchCommentBoxLocal = useGraphStore((s) => s.patchCommentBoxLocal);
  const selectCommentBox = useGraphStore((s) => s.selectCommentBox);
  // 선택 표시는 `selectIntentId`(캔버스가 나눠 쓰는 "지금 고른 것 한 칸")도 함께 본다 —
  // 더블클릭(인라인 편집) 지연 동안 눈에 보이는 반응을 내는 것이 그 칸이다.
  // 둘 다 판정 결과만 구독한다(§9) — id 를 받으면 다른 상자를 고를 때마다 이 상자도 다시 그려진다.
  const chosenHere = useGraphStore((s) => s.selectedCommentBoxId === d.commentBoxId || s.selectIntentId === d.commentBoxId);

  // 실측 — store(d.width/d.height) → React Flow live(node.width/node.height) 순으로 fallback.
  // 리사이즈 중에는 store 가 아직 갱신되기 전에 React Flow 내부 dimension 이 먼저 바뀌므로
  // nodeWidth/nodeHeight 를 우선 사용해야 시각이 즉시 따라간다.
  const liveWidth = nodeWidth ?? d.width;
  const liveHeight = nodeHeight ?? d.height;

  const { zoom } = useViewport();
  const balloonMode = zoom < COMMENT_BOX_LOD.BALLOON_BELOW;

  const textColor = d.textColor ?? pickReadableTextColor(d.color);
  const fontSize = d.fontSize ?? COMMENT_BOX_DEFAULTS.FONT_SIZE;
  const opacity = d.opacity ?? COMMENT_BOX_DEFAULTS.OPACITY;

  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(d.text);
  const textareaRef = useRef<HTMLTextAreaElement>(null);

  // 외부 데이터가 갱신되면 draft 동기화 (편집 중이 아니면)
  useEffect(() => {
    if (!editing) setDraft(d.text);
  }, [d.text, editing]);

  useEffect(() => {
    if (editing) {
      textareaRef.current?.focus();
      textareaRef.current?.select();
    }
  }, [editing]);

  // live = 입력칸의 현재 값. 조합 확정 직후 프레임에는 `draft` 가 마지막 글자를 아직 못 받았다.
  const commit = useCallback((live?: string) => {
    setEditing(false);
    const trimmed = (live ?? draft).trim();
    if (trimmed === d.text) return;
    void updateCommentBox(d.commentBoxId, { text: trimmed });
  }, [draft, d.text, d.commentBoxId, updateCommentBox]);

  const cancel = useCallback(() => {
    setEditing(false);
    setDraft(d.text);
  }, [d.text]);

  /** 선택은 헤더에서만. `bubbleSelectGesture` 라 더블클릭으로 글을 고칠 때 1타 선택이 함께 발동하지 않는다. */
  const canvasSelection = useCanvasNodeSelection(id, d.commentBoxId);
  const gesture = useBubbleSelectGesture({
    doubleClickable: true,
    // §6 — 보통 클릭은 묶음을 이 상자 하나로 + 우측 패널, Ctrl/Cmd 클릭은 패널 없이 넣고 뺀다(Shift 클릭은 캔버스가 받는다).
    select: () => { canvasSelection.replace(); selectCommentBox(d.commentBoxId); },
    toggle: canvasSelection.toggle,
    setIntent: (active) => {
      useGraphStore.getState().setSelectIntent(active ? d.commentBoxId : null);
    },
    ignore: (e) => isInteractiveTarget(e.target),
  });

  const handleHeaderDoubleClick = useCallback(
    (e: React.MouseEvent) => {
      // React Flow 의 기본 더블클릭 포커스 등과 충돌 방지
      e.stopPropagation();
      gesture.cancelPendingSelect();
      setEditing(true);
    },
    [gesture],
  );

  // §6 — Enter 저장 / Shift+Enter 줄바꿈. 조합 중 Enter 도 줄이 아니라 저장이다(확정 뒤).
  const onEnterKey = useEnterSubmit(commit);

  const handleKeyDown = useCallback(
    (e: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (onEnterKey(e)) return;
      if (e.key === 'Escape') {
        e.preventDefault();
        cancel();
      }
      // 나머지는 일반 입력으로 흘려보냄 (Delete 포함 — BubbleMap 의 keydown 리스너는
      // target.tagName==='TEXTAREA' 일 때 스킵하므로 여기서 stopPropagation 불필요.)
    },
    [onEnterKey, cancel],
  );

  const setCommentBoxDragLock = useGraphStore((s) => s.setCommentBoxDragLock);

  // 라이브 리사이즈 — 매 프레임 store 의 commentBoxes 를 직접 갱신해서 캔버스 즉시 반영.
  // PATCH 는 끝에서만 보내 서버 트래픽 절약. 리사이즈 동안 WS snapshot 이 옛 geometry 로
  // 덮어쓰는 것 막기 위해 락을 건다.
  const resizeFrom = useRef<Rect | null>(null);
  const handleResizeStart: React.ComponentProps<typeof NodeResizer>['onResizeStart'] = (_evt, { x, y, width, height }) => {
    resizeFrom.current = { x, y, width, height };
    setCommentBoxDragLock(d.commentBoxId, true);
  };
  const handleResize: React.ComponentProps<typeof NodeResizer>['onResize'] = (_evt, params) => {
    patchCommentBoxLocal(d.commentBoxId, {
      x: params.x,
      y: params.y,
      width: params.width,
      height: params.height,
    });
  };
  const handleResizeEnd: React.ComponentProps<typeof NodeResizer>['onResizeEnd'] = (_evt, params) => {
    const from = resizeFrom.current;
    resizeFrom.current = null;
    if (from && (from.width !== params.width || from.height !== params.height)) {
      const to = { x: params.x, y: params.y, width: params.width, height: params.height };
      canvasHistory.record(useGraphStore.getState().activeProject, 'resizeBox', [{ kind: 'resizeBox', id: d.commentBoxId, from, to }]);
    }
    void (async () => {
      await updateCommentBox(d.commentBoxId, {
        x: params.x,
        y: params.y,
        width: params.width,
        height: params.height,
      });
      // PATCH 응답 후 300ms 버퍼 — 다른 broadcast 가 옛 geometry 를 들고 늦게 도착해도
      // 락 보호로 옛 값으로 회귀하지 않음 (드래그 종료 처리와 동일 패턴).
      setTimeout(() => setCommentBoxDragLock(d.commentBoxId, false), 300);
    })();
  };

  const isSelected = selected || chosenHere;
  const borderColor = d.color;
  const background = `${d.color}${Math.round(opacity * 255).toString(16).padStart(2, '0')}`;

  // 풍선 라벨(LOD): zoom 이 작을수록 화면상 고정 사이즈가 되도록 1/zoom 배율로 렌더.
  const balloonScreenFont = COMMENT_BOX_LOD.BALLOON_SCREEN_FONT_PX;
  const balloonFontCanvas = balloonScreenFont / Math.max(zoom, 0.01);
  const balloonText = d.text.length > COMMENT_BOX_LOD.BALLOON_MAX_CHARS
    ? `${d.text.slice(0, COMMENT_BOX_LOD.BALLOON_MAX_CHARS)}…`
    : d.text;

  return (
    <div
      className="relative"
      style={{
        width: liveWidth,
        height: liveHeight,
        borderRadius: 10,
        border: `2px solid ${borderColor}`,
        background,
        boxShadow: isSelected ? `0 0 0 2px ${borderColor}, 0 6px 24px rgba(0,0,0,0.35)` : 'none',
      }}
      data-comment-box-id={d.commentBoxId}
    >
      <NodeResizer
        // 항상 활성 — 선택 안 해도 외곽 hover 즉시 리사이즈 가능. hit 영역은 어차피 투명이라
        // 시각적 잡음 없음.
        isVisible
        minWidth={COMMENT_BOX_DEFAULTS.MIN_WIDTH}
        minHeight={COMMENT_BOX_DEFAULTS.MIN_HEIGHT}
        onResizeStart={handleResizeStart}
        onResize={handleResize}
        onResizeEnd={handleResizeEnd}
        // 시각은 투명(박스 테두리가 가이드)이되 hit area 는 살려 외곽 어디서든 리사이즈된다. 루트가 pointerEvents:'none' 이라 line/handle 에 'auto' 가 필요하다.
        lineStyle={{ borderColor: 'transparent', borderWidth: 6, pointerEvents: 'auto' }}
        handleStyle={{ background: 'transparent', border: 'none', width: 12, height: 12, pointerEvents: 'auto' }}
      />

      {/* 헤더 — 텍스트 표시/편집 영역 + 드래그 핸들 (BubbleMap 의 dragHandle 셀렉터 일치)
          선택(클릭)·인라인 편집(더블클릭) 도 헤더에서만 처리. 본문 클릭은 무반응. */}
      <div
        className="comment-box-header"
        {...gesture.handlers}
        // 헤더에서 시작한 클릭이 캔버스까지 흘러가지 않게 한다(선택 자체는 위 제스처가 맡는다).
        onClick={(e) => e.stopPropagation()}
        onDoubleClick={handleHeaderDoubleClick}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: COMMENT_BOX_DEFAULTS.HEADER_HEIGHT,
          padding: '4px 10px',
          background: borderColor,
          color: textColor,
          fontWeight: 600,
          fontSize,
          lineHeight: 1.2,
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          borderTopLeftRadius: 8,
          borderTopRightRadius: 8,
          overflow: 'hidden',
          cursor: editing ? 'text' : (dragging ? 'grabbing' : 'grab'),
          // 루트의 pointerEvents:'none' 를 헤더에서만 되살려 클릭/드래그/더블클릭 처리.
          pointerEvents: 'auto',
        }}
      >
        <svg width={fontSize - 2} height={fontSize - 2} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="opacity-80 flex-shrink-0"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
        {editing ? (
          <textarea
            aria-label={t('panel.commentBox.text')}
            ref={textareaRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => commit()}
            onKeyDown={handleKeyDown}
            {...IME_ENTER_OWNER}
            className="nodrag"
            style={{
              flex: 1,
              resize: 'none',
              outline: 'none',
              border: 'none',
              background: 'rgba(0,0,0,0.15)',
              color: textColor,
              fontSize,
              fontWeight: 600,
              fontFamily: 'inherit',
              padding: '2px 6px',
              borderRadius: 4,
              height: COMMENT_BOX_DEFAULTS.HEADER_HEIGHT - 8,
            }}
          />
        ) : (
          <span
            style={{
              flex: 1,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              whiteSpace: 'nowrap',
              // 헤더의 grab/grabbing 커서 상속 — 텍스트 캐럿(I) 금지. 이름 변경은 더블클릭으로만.
              cursor: 'inherit',
              userSelect: 'none',
            }}
            title={d.text}
          >
            {d.text}
          </span>
        )}
      </div>

      {/* LOD 풍선 — 줌아웃 시 박스 상단 바깥에 크게 부유 */}
      {balloonMode && !editing && (
        <div
          style={{
            position: 'absolute',
            left: '50%',
            bottom: `calc(100% + ${8 / Math.max(zoom, 0.01)}px)`,
            transform: 'translateX(-50%)',
            background: borderColor,
            color: textColor,
            fontSize: balloonFontCanvas,
            fontWeight: 700,
            padding: `${4 / Math.max(zoom, 0.01)}px ${12 / Math.max(zoom, 0.01)}px`,
            borderRadius: 9999,
            whiteSpace: 'nowrap',
            boxShadow: '0 4px 20px rgba(0,0,0,0.4)',
            pointerEvents: 'none',
            maxWidth: 'none',
          }}
        >
          {balloonText || '…'}
        </div>
      )}
    </div>
  );
});
