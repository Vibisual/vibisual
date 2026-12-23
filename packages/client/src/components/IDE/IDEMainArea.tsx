import { memo, useState, useCallback, useRef, useEffect, useLayoutEffect, useMemo } from 'react';
import { Virtuoso, type VirtuosoHandle, type StateSnapshot } from 'react-virtuoso';
import { useTranslation } from 'react-i18next';
import type { QueuedCommand, CommandError, SubAgent, SubAgentStreamEvent, AgentEvent } from '@vibisual/shared';
import { displayCommands, SESSION_MEMO } from '@vibisual/shared';
import {
  useSessionRunning, useSessionWork, useSessionExecuting, useSessionLivenessFacts,
} from '../../hooks/useSessionRunning.js';
import { speechRunPositions, NO_SPEECH_RUNS } from './streamDensity.js';
import { commandAnchorTs, hasDispatched, PENDING_COMMAND_TS, settleCardsBelowTrailingText } from './streamItems.js';
import { describeCommandError, joinCommandErrorLine } from './commandError.js';
import { PlanBlock } from './PlanBlock.js';
import { useGraphStore, agentSessionInputKey, selectIDEOverlay } from '../../stores/graphStore.js';
import { useIDEPaneValue } from './idePane.js';
// §5.5 #17-34 — 창 안 분할. 칸 컨텍스트가 있으면 이 본문은 그 칸의 세션을 그리고, 창 단위 단축키는
//   초점 칸만 받는다(컨텍스트 밖 = 분할 없음 = 종전 동작 그대로).
import { useSplitCellFocused, useSplitCellSession } from './splitCellContext.js';
import { IDEContextMenu, type ContextMenuItem } from './IDEContextMenu.js';
import { openWebSearch } from './webSearchUrl.js';
import { StreamRenderer, StreamEndGap, type StreamRendererHandle } from './StreamRenderer.js';
import { copyStreamSelection, streamSelectionClipboard, writeStreamClipboard, type StreamClipboard } from './streamClipboard.js';
import { observeStreamScrollIntent } from './followDecision.js';
import { observeCommandSubmission } from '../../stores/commandSubmission.js';
import { followSessionKey } from './editorFollow.js';
import { useVirtuosoFrontShift } from './frontShift.js';
import { StreamItemBoundary } from './StreamItemBoundary.js';
import { installScrollCompensationGuard } from './scrollCompensationGuard.js';
import {
  DENSITY_ANCHOR_HOLD_MS, pickDensityAnchorEntries, resolveDensityAnchor, sessionSnapshotKey,
  type DensityAnchorEntry,
} from './densityAnchor.js';
import { measureViewportItems, probePromptPlace, samePromptOutline, settleItemAtTop, PROMPT_JUMP_TOP_GAP, type PromptProbe, type PromptRailEntry } from './promptRail.js';
import { PromptRail } from './PromptRailView.js';
import { readingItemAttrsNoProse } from './reading/readingModel.js';
import { STREAM_TOGGLE_ATTR } from './streamToggle.js';
import { findTextRangeInContainer, scrollRangeIntoCenter, scrollElementIntoCenter, flashElement, findItemElement, resolveAnchorIdFromSelection, markRange, clearFindHighlight, highlightSearchMatches, arriveAtStreamText } from './bookmarkScroll.js';
import { rememberStreamCopy } from './streamCopyOrigin.js';
import { isFindableTextKind, findTextMatches } from './streamSearch.js';
import { AskQuestionCard } from './AskQuestionCard.js';
import { PermissionStreamCard } from '../PermissionPrompt/PermissionPromptStack.js';
import { useInlinePermission } from '../PermissionPrompt/useInlinePermission.js';
import { AgentReportCard } from './AgentReportCard.js';
import { AgentQuestionCard } from './AgentQuestionCard.js';
import { AgentReviewCard } from './AgentReviewCard.js';
import { AgentListCard } from './AgentListCard.js';
import { UnseenCardPills } from './UnseenCardPills.js';
import type { UnseenCardMeta } from './unseenCardPillModel.js';
import { IDETerminalPanes } from './IDETerminalPanes.js';
import { SessionMemoLayer } from './SessionMemoLayer.js';
import { SessionSketchLayer } from './SessionSketchLayer.js';
import { SessionTintLayer } from './SessionTintLayer.js';
import { SessionBubbleView, isInsideSessionBubbles, sessionBubbleStreamsOf, useOlderSessionIds } from './SessionBubbleView.js';
import { bubbleMapSessionOf } from './sessionBubbles.js';
import type { SessionBubbleStream } from './sessionBubbles.js';
import { canAddMemoCount, hasHiddenMemoHeaders } from './sessionMemo.js';
import { useMemoLinkHost } from './useMemoLinkHost.js';
import { ThinkingLiveLine, WriteTraceLine } from './ThinkingIndicator.js';
import { mergeAdjacentThinkTraces } from './turnSteps.js';
import { autosizeInput } from './inputAutosize.js';
import { useCommand } from '../../hooks/useCommand.js';
import { ideCommandIsMine } from './ideKeyOwner.js';
import { liveLineActivityAt, liveLineMode } from '../../utils/sessionActivity.js';
import { MainStreamProjectionCache } from './mainStreamProjectionCache.js';
import {
  type TerminalEntry,
  MAIN_LIVE_LABEL_KEY,
  type TerminalItem,
  type MainTimelineNode,
  mainTimelineNodeId,
  withTailPermission,
  EMPTY_PROMPT_OUTLINE,
  isMainPromptNode,
  mainPromptOutlineOf,
  dropCardEchoNodes,
  mainCardSettleRole,
  sameMainCardOwner,
  collectMainCardSenderCalls,
  mainCardPlacementTs,
  readMainStepTrace,
  writeMainStepTrace,
  mainTimelineReadingKind,
  buildEntries,
  applyMainDensity,
  groupEntries,
} from './mainAreaEntries.js';
export { collectMainCardSenderCalls, mainCardPlacementTs, buildEntries, applyMainDensity, groupEntries } from './mainAreaEntries.js';
import { TerminalLine, TerminalGroupLine } from './mainAreaLines.js';
export { TerminalLine } from './mainAreaLines.js';
import { TerminalInput } from './TerminalInput.js';
export { TerminalInput } from './TerminalInput.js';
import { StreamStatusBar } from './StreamStatusBar.js';
import { ImageLightboxHost } from './ImageLightboxHost.js';
export { ImageLightboxHost } from './ImageLightboxHost.js';

const EMPTY_COMMANDS: QueuedCommand[] = [];
const EMPTY_SUBS: SubAgent[] = [];
const EMPTY_EVENTS: AgentEvent[] = [];
const EMPTY_STREAM_EVENTS: SubAgentStreamEvent[] = [];
const EMPTY_REPORTS: import('@vibisual/shared').AgentReport[] = [];
const EMPTY_QUESTIONS: import('@vibisual/shared').AgentQuestions[] = [];
const EMPTY_REVIEWS: import('@vibisual/shared').AgentReview[] = [];
const EMPTY_LISTS: import('@vibisual/shared').AgentList[] = [];

interface IDEMainAreaProps {
  agentId: string;
  isCustom: boolean;
}

/** 드롭된 File 의 절대경로 — Electron 은 preload `window.api.getPathForFile`(webUtils), 브라우저 dev 는 비표준 `File.path`. 둘 다 없으면 빈 문자열(첨부 불가). */
function resolveDroppedFilePath(file: File): string {
  const bridge = (window as unknown as { api?: { getPathForFile?: (f: File) => string } }).api;
  try {
    const p = bridge?.getPathForFile?.(file);
    if (p) return p;
  } catch { /* fall through to legacy */ }
  return (file as unknown as { path?: string }).path ?? '';
}

/** dataTransfer 가 OS 파일을 담고 있는지(텍스트 셀렉션 드래그 등과 구분). */
function dragHasFiles(e: React.DragEvent): boolean {
  const types = e.dataTransfer?.types;
  if (!types) return false;
  return Array.from(types).includes('Files');
}

/**
 * 북마크 이동 스크롤 — anchorId 항목 안 그 글의 첫 줄을 판 위 20% 에 + 플래시(§5.5 #17-36 ⑫ ⓙ), 없으면 보관 텍스트 검색(공백·노드 경계 관용). 가상 리스트는 먼저 scrollToIndex.
 * `preserveFocus` = 검색용 — selection 대신 CSS 하이라이트로 칠해 검색창 caret 을 지킨다(`markRange`).
 */
function performBookmarkScroll(container: HTMLElement, anchorId: string | undefined, text: string, preserveFocus = false): boolean {
  if (anchorId) {
    const el = findItemElement(container, anchorId);
    if (el) {
      // 인-페이지 검색(preserveFocus)은 **검색어가 든 그 줄**을 중앙에 놓고 선택 색으로 칠한다.
      //   항목 중앙 정렬만 하면 카드가 화면보다 길 때 정작 검색어는 화면 밖에 남는다.
      if (preserveFocus && highlightSearchMatches(container, el, text)) return true;
      if (!preserveFocus) return arriveAtStreamText(container, el, text);
      scrollElementIntoCenter(container, el);
      flashElement(el);
      // 항목 안에서 정확한 텍스트도 표시해 주면 더 좋다(있으면).
      const range = findTextRangeInContainer(el, text);
      if (range) markRange(range, preserveFocus);
      return true;
    }
  }
  if (preserveFocus && highlightSearchMatches(container, container, text)) return true;
  if (!preserveFocus) return arriveAtStreamText(container, null, text);
  const range = findTextRangeInContainer(container, text);
  if (range) {
    scrollRangeIntoCenter(container, range, preserveFocus);
    return true;
  }
  return false;
}

/** §5.5 #17-36 ⑫ — 메모 링크 이동에서 리스트를 옮긴 뒤 그려지기를 기다리는 틈(ms). 북마크 이동의 간격(60ms → 340ms)과 같은 280ms. */
const MEMO_LINK_JUMP_SETTLE_MS = 280;

/** §5.5 #17-50 — 버블 지도에서 대화로 돌아와 프롬프트로 옮기기 전 기다리는 틈(ms) — 대화가 서고 첫 측정을 마치는 동안. */
const BUBBLE_RETURN_SETTLE_MS = 180;
/** 지도가 꺼져 있을 때의 빈 재료 — 매 렌더 새 배열이면 지도 쪽 memo 가 헛돈다. */
const EMPTY_BUBBLE_STREAMS: readonly SessionBubbleStream[] = [];
const EMPTY_BUBBLE_SESSION_IDS: readonly string[] = [];

// IDE 본문 텍스트 줌 배율 사다리 — 크롬 페이지 줌처럼 정해진 단(段)만 밟아, 어디서 확대/축소해도 항상
//   60·67·75·80·90·100·110·125·150·175·200·240% 같은 깔끔한 값에 떨어진다(옛 ×1.1 곱셈 누적은
//   102%·112% 같은 어중간한 값을 만들었다). 범위는 store 클램프(0.6~2.4)와 동일.
const IDE_TEXT_ZOOM_LADDER = [0.6, 0.67, 0.75, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.4];
/** 현재 배율에서 사다리 한 단 위/아래 값. 사다리 밖 값(구버전 영속·핀치 잔여)도 다음 단부터 깔끔하게 복귀.
 *  끝단에서 더 가면 현재값 유지(store no-op). */
function stepIdeTextZoomLadder(cur: number, dir: 1 | -1): number {
  if (dir > 0) return IDE_TEXT_ZOOM_LADDER.find((v) => v > cur + 0.001) ?? cur;
  for (let i = IDE_TEXT_ZOOM_LADDER.length - 1; i >= 0; i--) {
    const v = IDE_TEXT_ZOOM_LADDER[i];
    if (v !== undefined && v < cur - 0.001) return v;
  }
  return cur;
}
/** 사다리에서 가장 가까운 단 — 핀치(연속값) 종료 시 스냅용. */
function nearestIdeTextZoomLadder(cur: number): number {
  let best = 1;
  let bestDist = Math.abs(1 - cur);
  for (const v of IDE_TEXT_ZOOM_LADDER) {
    const d = Math.abs(v - cur);
    if (d < bestDist) { best = v; bestDist = d; }
  }
  return best;
}

export const IDEMainArea = memo(function IDEMainArea({
  agentId,
  isCustom,
}: IDEMainAreaProps): React.JSX.Element {
  const { t } = useTranslation();
  // §5.5 #17-12 ③ — 실패 사유(코드 + 원문) → 한 줄 문장. 타임라인 조립은 순수 함수라 로케일을 주입한다.
  const formatError = useCallback((error: CommandError): string => {
    const desc = describeCommandError(error);
    return joinCommandErrorLine(t(desc.labelKey, desc.labelParams), desc.detail);
  }, [t]);
  const paneSessionId = useIDEPaneValue((o) => o.activeSessionId);
  // §5.5 #17-34 — 창을 나눴으면 **이 칸의** 세션, 안 나눴으면 종전대로 창의 활성 세션.
  const activeSessionId = useSplitCellSession(paneSessionId);
  // §5.5 #17-34 — 이 본문이 창 단위 단축키(Ctrl+F 검색·Ctrl± 배율)의 임자인가. 분할 중이면 초점 칸만
  //   참이다(칸마다 window 리스너를 달아 두면 한 번 누른 확대가 칸 수만큼 먹는다).
  const cellFocused = useSplitCellFocused();
  // 하단 상태바의 "완료"/"실행 중" 근거. 입력창 [중지] 토글과 같은 훅을 써야 두 자리가 어긋나지 않는다.
  const streamSessionRunning = useSessionRunning(agentId, activeSessionId);
  // §2.4 (생존 판정 단일화) — **원본 큐 + 세션 필터 + 공유 술어**로 낸 "작동 중"(도는 중 ∪ 줄 서 있음).
  //   라이브 1줄(작업 중)과 스트림 렌더러가 이 값 하나를 본다. 화면용 사본(`displayCommands`)을
  //   생존 판정에 쓰면 아무것도 돌지 않는 세션이 영영 "실행 중"으로 굳는다(constants.ts 의 경고 그대로).
  const sessionHasWork = useSessionWork(agentId, activeSessionId);
  // §2.4 — "진짜 도는 명령이 있는가"(원본 큐). 하단 상태바가 되살아난 턴을 가려낼 때 쓴다.
  const sessionExecuting = useSessionExecuting(agentId, activeSessionId);
  // §2.4 `lastActivityAt` 무응답 시작점(서버 값) · §5.5 #17-18 ⑪ `waiting` 줄만 섰나(라이브 1줄 세 번째 모습, Sub 탭에도) ·
  // §5.3 #9-1 (P) `hiddenTurn` 감춘 턴 중(경과만 세고 무응답 ❌) · §5.5 #17-10 ⑥-6 턴 시계(원본 큐 + 세션 필터, 줄이 와도 되감기지 않는다).
  const {
    lastActivityAt: sessionLastActivityAt, waiting: sessionWaiting, hiddenTurn: sessionHiddenTurn,
    turnStartedAt: sessionTurnStartedAt, compactingSince: sessionCompactingSince,
    waitingForAgentsSince: sessionWaitingForAgentsSince,
  } = useSessionLivenessFacts(agentId, activeSessionId);
  // §5.5 #17-12 ③ — 여기엔 useSessionStop 이 없다(중지 창구는 TerminalInput 의 [중지] 하나, #17-10).
  const markSubAcknowledged = useGraphStore((s) => s.markSubAcknowledged);
  // 사용자가 메인 영역(스크롤 영역) 안을 클릭하면 현재 sub 의 완료 알림을 확인 처리(녹색→회색).
  const handleAckClick = useCallback(() => {
    if (activeSessionId) markSubAcknowledged(activeSessionId);
  }, [activeSessionId, markSubAcknowledged]);
  const queuedCmds = useGraphStore((s) => s.queuedCommands[agentId] ?? EMPTY_COMMANDS);
  const completedCmds = useGraphStore((s) => s.completedCommands[agentId] ?? EMPTY_COMMANDS);
  const runningTasks = useGraphStore((s) => s.runningSubagentTasks[agentId]);
  const originalCommands = useMemo(() => [...queuedCmds, ...completedCmds], [queuedCmds, completedCmds]);
  // queued/executing + completed/error 시간순(완료 뒤에도 프롬프트가 남게). §5.3 #9-1 (P) 우리가 끼운 조용한 압축은 말풍선 ❌ — "작업 중" 판정은 그대로 센다.
  const commands = useMemo(
    () => [...displayCommands(queuedCmds), ...completedCmds].sort((a, b) => a.timestamp - b.timestamp),
    [queuedCmds, completedCmds],
  );
  const subAgents = useGraphStore((s) => s.subAgents[agentId] ?? EMPTY_SUBS);
  const agentEvents = useGraphStore((s) => s.agentEvents[agentId] ?? EMPTY_EVENTS);
  // 스트림: 선택된 세션의 이벤트 배열만 구독 (참조 안정 — 해당 세션 이벤트만 변경 시 리렌더)
  const activeStreamEvents = useGraphStore((s) =>
    activeSessionId !== null
      ? (s.subAgentStreams[activeSessionId] ?? EMPTY_STREAM_EVENTS)
      : EMPTY_STREAM_EVENTS,
  );
  // §5.5 — 메인 탭 전용 스트림 갱신 신호(이벤트 개수 합). `subAgents` 참조 변화에 기대지 마라 — 구조적 공유로 안정되면 출력이 멎는다.
  const mainStreamVersion = useGraphStore((s) => {
    if (activeSessionId !== null) return 0;
    let total = 0;
    for (const sub of s.subAgents[agentId] ?? EMPTY_SUBS) {
      total += s.subAgentStreams[sub.id]?.length ?? 0;
    }
    return total;
  });
  // scrollRef/scrollEl = virtuoso 내부 스크롤러(Sub 탭 onScrollerRef · 메인 scrollerRef 가 올린다). 상태바·북마크·Select All 이 이 안에서만 돈다.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const [scrollEl, setScrollEl] = useState<HTMLDivElement | null>(null);
  const setScrollNode = useCallback((node: HTMLElement | Window | null) => {
    const el = node instanceof HTMLElement ? (node as HTMLDivElement) : null;
    scrollRef.current = el;
    setScrollEl(el);
  }, []);
  // §5.5 #17-55 — 메인 탭 타임라인도 같은 가드를 쓴다(Sub 탭은 StreamRenderer 가 건다 — 같은 스크롤러면 하나로 합쳐진다).
  useEffect(() => (scrollEl ? installScrollCompensationGuard(scrollEl) : undefined), [scrollEl]);

  // 본문 텍스트 줌(Ctrl+휠) — 배율은 항목 래퍼의 zoom(스크롤러에 걸면 가상화 측정과 부딪힌다). 비-passive capture wheel 로 preventDefault + stopPropagation.
  const ideTextZoom = useGraphStore((s) => s.ideTextZoom);
  // §5.5 #17-12 — 메인 탭도 같은 표시 밀도를 따른다(계획 접기·동종 도구 합치기).
  const density = useGraphStore((s) => s.ideStreamDensity);
  const setIdeTextZoom = useGraphStore((s) => s.setIdeTextZoom);
  const ideBodyRef = useRef<HTMLDivElement | null>(null);
  // 배율 배지 표시 상태 — 배율이 "바뀐 직후"에만 잠깐 떠 있다가 스르륵 사라진다(계속 떠 있으면 잡음).
  //   prevZoomRef 를 현재값으로 초기화해 localStorage 영속 배율로 부팅해도 첫 렌더엔 배지가 안 뜬다.
  //   연속 줌(휠 연타/핀치) 중엔 타이머가 계속 리셋돼 떠 있고, 손을 떼면 1.5s 뒤 페이드아웃.
  const [zoomBadgeVisible, setZoomBadgeVisible] = useState(false);
  const zoomBadgeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const prevZoomRef = useRef(ideTextZoom);
  useEffect(() => {
    if (prevZoomRef.current === ideTextZoom) return;
    prevZoomRef.current = ideTextZoom;
    setZoomBadgeVisible(true);
    if (zoomBadgeTimerRef.current) clearTimeout(zoomBadgeTimerRef.current);
    zoomBadgeTimerRef.current = setTimeout(() => setZoomBadgeVisible(false), 1500);
  }, [ideTextZoom]);
  useEffect(() => () => {
    if (zoomBadgeTimerRef.current) clearTimeout(zoomBadgeTimerRef.current);
  }, []);
  // 배지에 마우스를 올리면 페이드아웃 보류(초기화 버튼을 누르러 가는 도중 사라지지 않게), 떠나면 재개.
  const holdZoomBadge = useCallback((): void => {
    if (zoomBadgeTimerRef.current) {
      clearTimeout(zoomBadgeTimerRef.current);
      zoomBadgeTimerRef.current = null;
    }
  }, []);
  const releaseZoomBadge = useCallback((): void => {
    if (zoomBadgeTimerRef.current) clearTimeout(zoomBadgeTimerRef.current);
    zoomBadgeTimerRef.current = setTimeout(() => setZoomBadgeVisible(false), 1500);
  }, []);
  useEffect(() => {
    const el = ideBodyRef.current;
    if (!el) return;
    const onWheelZoom = (e: WheelEvent): void => {
      if (!e.ctrlKey) return; // 줌 제스처만 가로챔 — 일반 스크롤은 그대로 통과.
      if (isInsideSessionBubbles(e.target)) return; // §5.5 #17-50 — 버블 지도 위 Ctrl+휠은 지도 배율이다.
      e.preventDefault();
      e.stopPropagation();
      const cur = useGraphStore.getState().ideTextZoom;
      setIdeTextZoom(stepIdeTextZoomLadder(cur, e.deltaY < 0 ? 1 : -1));
    };
    el.addEventListener('wheel', onWheelZoom, { passive: false, capture: true });
    return () => el.removeEventListener('wheel', onWheelZoom, { capture: true });
  }, [setIdeTextZoom]);
  // §4 — 핀치 = 텍스트 줌(Ctrl+휠의 짝, 같은 setIdeTextZoom 0.6~2.4). 핀치 중 touchmove 는 preventDefault + stopPropagation(capture — 추종 해제 판정이 돌지 않게).
  useEffect(() => {
    const el = ideBodyRef.current;
    if (!el) return;
    let pinchStartDist = 0;
    let pinchStartZoom = 1;
    let pinching = false;
    const touchDist = (touches: TouchList): number => {
      const a = touches[0];
      const b = touches[1];
      if (!a || !b) return 0;
      return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    };
    const onTouchStart = (e: TouchEvent): void => {
      if (e.touches.length !== 2) return;
      if (isInsideSessionBubbles(e.target)) return; // §5.5 #17-50 — 버블 지도 위 두 손가락은 지도 배율이다.
      // 시작부터 앱이 핀치를 맡는다. 이동 때만 취소하면 모바일 브라우저가 먼저 페이지 전체를 확대할 수 있다.
      e.preventDefault();
      pinching = true;
      pinchStartDist = touchDist(e.touches);
      pinchStartZoom = useGraphStore.getState().ideTextZoom;
    };
    const onTouchMove = (e: TouchEvent): void => {
      if (!pinching || e.touches.length !== 2) return;
      e.preventDefault();
      e.stopPropagation();
      const d = touchDist(e.touches);
      if (pinchStartDist <= 0 || d <= 0) return;
      const next = pinchStartZoom * (d / pinchStartDist);
      // 미세 변동은 스킵 — 매 touchmove 마다 전 항목 재측정 + localStorage 기록을 하지 않게.
      if (Math.abs(next - useGraphStore.getState().ideTextZoom) < 0.01) return;
      setIdeTextZoom(next);
    };
    const onTouchEnd = (e: TouchEvent): void => {
      if (e.touches.length < 2 && pinching) {
        pinching = false;
        // 제스처 중엔 연속값이지만 손을 떼면 크롬 줌처럼 가장 가까운 사다리 단으로 스냅해 %를 깔끔하게.
        setIdeTextZoom(nearestIdeTextZoomLadder(useGraphStore.getState().ideTextZoom));
      }
    };
    el.addEventListener('touchstart', onTouchStart, { passive: false, capture: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false, capture: true });
    el.addEventListener('touchend', onTouchEnd, { passive: true, capture: true });
    el.addEventListener('touchcancel', onTouchEnd, { passive: true, capture: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart, { capture: true });
      el.removeEventListener('touchmove', onTouchMove, { capture: true });
      el.removeEventListener('touchend', onTouchEnd, { capture: true });
      el.removeEventListener('touchcancel', onTouchEnd, { capture: true });
    };
  }, [setIdeTextZoom]);
  // "맨 아래로" 점프 버튼 노출 여부 — 사용자가 위로 스크롤해 바닥에서 멀어졌을 때만 뜬다(onScroll 이 갱신).
  const [showJumpBottom, setShowJumpBottom] = useState(false);
  // 본문 텍스트 줌 키보드 — 휠 줌(위)의 짝. §5.5 #17-34 — 분할 중에는 초점 칸 하나만 이 키를 받는다.
  const mainRootRef = useRef<HTMLDivElement>(null);
  const zoomText = useCallback((e: KeyboardEvent, dir: 1 | -1 | 0): boolean => {
    if (!ideCommandIsMine(e, mainRootRef.current)) return false;
    setIdeTextZoom(dir === 0 ? 1 : stepIdeTextZoomLadder(useGraphStore.getState().ideTextZoom, dir));
    return true;
  }, [setIdeTextZoom]);
  useCommand('ide.textZoomIn', (e) => zoomText(e, 1), { enabled: cellFocused });
  useCommand('ide.textZoomInAlt', (e) => zoomText(e, 1), { enabled: cellFocused });
  useCommand('ide.textZoomOut', (e) => zoomText(e, -1), { enabled: cellFocused });
  useCommand('ide.textZoomOutAlt', (e) => zoomText(e, -1), { enabled: cellFocused });
  useCommand('ide.textZoomReset', (e) => zoomText(e, 0), { enabled: cellFocused });
  const sessionKey = activeSessionId ?? '__main__';
  const followRef = useRef(true);
  // 세션별 "추종 중이었나" — 추종 세션은 복귀 시 (옛 위치가 아니라) **새 바닥**으로 가야 하므로
  //   restoreStateFrom 대신 initialTopMostItemIndex=LAST 를 쓴다. 스크롤 핸들러가 현재 세션 키로 기록.
  const sessionAtBottomRef = useRef<Map<string, boolean>>(new Map());
  // §5.5 #17-16 ③ — 직접 스크롤하거나 다른 곳으로 이동하면 진행 중인 앵커 보정을 놓는다.
  const expandHoldUntilRef = useRef(0);
  const cancelScrollIntentRef = useRef<(() => void) | null>(null);
  const setFollowing = useCallback((follow: boolean): void => {
    followRef.current = follow;
    sessionAtBottomRef.current.set(sessionKey, follow);
  }, [sessionKey]);
  const releaseFollowForJump = useCallback((): void => {
    cancelScrollIntentRef.current?.();
    expandHoldUntilRef.current = 0;
    setFollowing(false);
  }, [setFollowing]);
  // 바닥 붙이기는 실제 DOM(scrollHeight-clientHeight)으로만 — virtuoso 모델 좌표(scrollToIndex LAST)는 DOM 과 어긋나면 위로 역주행한다. DOM 쓰기는 idempotent.
  const glueToBottomDom = useCallback((): void => {
    const el = scrollEl;
    if (!el) return;
    const target = el.scrollHeight - el.clientHeight;
    if (el.scrollTop < target - 0.5) el.scrollTop = target;
  }, [scrollEl]);
  const jumpToBottom = useCallback((): void => {
    cancelScrollIntentRef.current?.();
    expandHoldUntilRef.current = 0;
    setFollowing(true);
    glueToBottomDom();
    setShowJumpBottom(false);
  }, [glueToBottomDom, setFollowing]);
  // 세션별 virtuoso 스냅샷(스크롤 중 throttled 저장 → restoreStateFrom). 키는 세션 × 밀도(sessionSnapshotKey) — 밀도가 다른 목록에 쓰면 엉뚱한 곳에 떨어진다.
  const sessionSnapshotsRef = useRef<Map<string, StateSnapshot>>(new Map());
  const densityRef = useRef(density);
  densityRef.current = density;
  // 세션 복원 스냅샷: 떠날 때 바닥이었거나 첫 진입이면 undefined(자식이 LAST 에서 시작), 위로 올려 둔 세션이면 저장 스냅샷.
  const restoreStateFor = useCallback((key: string): StateSnapshot | undefined => {
    if (sessionAtBottomRef.current.get(key) ?? true) return undefined;
    return sessionSnapshotsRef.current.get(sessionSnapshotKey(key, density));
  }, [density]);
  // 북마크 이동 nonce — 막 전환된 세션이 북마크 점프인지 식별해 스크롤 복원을 양보(중복 스크롤 충돌 방지).
  const handledBookmarkNonceRef = useRef<number>(-1);

  // §5.5 #17 / #17-29 — 훅 버블은 **어느 탭에서도** read-only. 종전엔 `activeSessionId === null`(메인 탭)
  //   조건이 붙어 있어 훅 버블의 세션 탭 위에서는 입력창이 열렸고, 그렇게 보낸 명령은 우리가 spawn 하지
  //   않은 부모에 자식을 매달았다(스폰 주입·완료 신고 경로가 통째로 없는 세션). 커스텀만 interactive.
  const isReadOnly = !isCustom;

  // §4 — CMD 에이전트는 모든 탭이 임베디드 PTY(탭마다 termId, IDE 를 닫아도 reattach 로 보존).
  const executionMode = useGraphStore((s) => s.agentConfigs[agentId]?.executionMode);
  const showInteractiveTerminal = isCustom && executionMode === 'interactive-terminal';

  // §5.5 #17-50 — [버블]: 이 칸의 대화 자리에 이 세션만의 버블 지도를 세우나. 키는 [추종]과 같은 꼴(칸마다 따로 · 휘발).
  //   CMD 탭은 대화 칸이 PTY 라 지도가 설 자리도 손잡이(상태바)도 없다.
  const bubbleViewKey = followSessionKey(agentId, activeSessionId);
  const bubbleOn = useGraphStore((s) => s.ideBubbleView[bubbleViewKey] === true) && !showInteractiveTerminal;
  const setBubbleView = useGraphStore((s) => s.setIdeBubbleView);
  // §5.5 #17-50 (C) — 상태바가 가리키는 명령의 세션(`StreamStatusBar` 가 올린다). 메인 탭의 지도는 이 세션 하나를 그린다.
  const [statusBarSessionId, setStatusBarSessionId] = useState<string | null>(null);
  // 지도로 갈 때는 대화 스크롤러를 내려놓는다 — 화면에 없는 스크롤러를 워치독·정착 덮개가 계속 붙들지 않게.
  //   돌아오면 대화가 새 스크롤러를 올리고, 그것이 정착·추종 정렬을 세션 탭을 오갈 때와 같은 길로 다시 돌린다.
  useEffect(() => {
    if (bubbleOn) setScrollNode(null);
  }, [bubbleOn, setScrollNode]);

  // §5.5 #17-3 — 우클릭 컨텍스트 메뉴. anchorId = 선택 출처 항목(§17-7 북마크 이동용).
  const [ctxMenu, setCtxMenu] = useState<{ x: number; y: number; selection: string; clipboard?: StreamClipboard; anchorId?: string } | null>(null);
  // §5.5 #17-36 — 우클릭 메뉴가 찍은 스티키 메모 생성 지점(화면 좌표). 판(SessionMemoLayer)이 소비하고 비운다.
  const [memoSpawn, setMemoSpawn] = useState<{ x: number; y: number } | null>(null);
  // 이 화면(세션 탭 또는 메인 탭)에 붙은 메모 장수 — 상한에 닿으면 메뉴 항목을 흐린다.
  const memoCount = useGraphStore((s) => (
    activeSessionId
      ? (s.subAgents[agentId]?.find((x) => x.id === activeSessionId)?.memos?.filter((m) => m.closedAt === undefined).length ?? 0)
      : (s.agentMemos[agentId]?.filter((m) => m.closedAt === undefined).length ?? 0)
  ));
  // §5.5 #17-36 ⑨ — 이 화면에 **이름이 가려진** 메모가 있나. 불린 하나만 돌려주므로 스냅샷마다
  //   새 참조가 나오지 않는다(배열을 그대로 돌려주면 매 스냅샷이 리렌더가 된다 — 스토어 규약).
  const memoHeadersHidden = useGraphStore((s) => hasHiddenMemoHeaders(
    (activeSessionId
      ? s.subAgents[agentId]?.find((x) => x.id === activeSessionId)?.memos
      : s.agentMemos[agentId]) ?? [],
  ));
  const setAgentSessionInputText = useGraphStore((s) => s.setAgentSessionInputText);
  const addCommand = useGraphStore((s) => s.addCommand);

  // OS 파일 드래그앤드롭 — 출력 영역/입력창 어디에 떨궈도 그 파일들의 절대경로를 활성 세션 입력에
  //   덧붙인다(에이전트가 Read 로 읽도록). 다른 IDE 처럼 드래그 중 오버레이 힌트 표시.
  const [dragActive, setDragActive] = useState(false);
  const dragDepth = useRef(0);

  // 입력 textarea(data-ide-input) 를 찾아 focus + caret 끝 + 자동높이 복원 (quote-reply 와 동일 셀렉터).
  const focusInputEnd = useCallback(() => {
    const sessionAttr = activeSessionId ?? '';
    const ta = document.querySelector<HTMLTextAreaElement>(
      `textarea[data-ide-input="${agentId}"][data-ide-input-session="${sessionAttr}"]`,
    );
    if (!ta) return;
    ta.focus();
    ta.setSelectionRange(ta.value.length, ta.value.length);
    autosizeInput(ta);
  }, [agentId, activeSessionId]);

  const insertDroppedPaths = useCallback((paths: string[]) => {
    if (paths.length === 0) return;
    const key = agentSessionInputKey(agentId, activeSessionId);
    const existing = useGraphStore.getState().agentSessionInputs[key]?.text ?? '';
    // 경로에 공백이 있어도 에이전트가 인식하도록 따옴표로 감싼다(공백 없으면 원문 그대로).
    const joined = paths.map((p) => (/\s/.test(p) ? `"${p}"` : p)).join(' ');
    const next = existing.trim().length > 0 ? `${existing.replace(/\s*$/, '')} ${joined} ` : `${joined} `;
    setAgentSessionInputText(agentId, activeSessionId, next);
    requestAnimationFrame(focusInputEnd);
  }, [agentId, activeSessionId, setAgentSessionInputText, focusInputEnd]);

  const handleDragEnter = useCallback((e: React.DragEvent) => {
    if (isReadOnly || !dragHasFiles(e)) return;
    e.preventDefault();
    dragDepth.current += 1;
    setDragActive(true);
  }, [isReadOnly]);

  const handleDragOver = useCallback((e: React.DragEvent) => {
    if (isReadOnly || !dragHasFiles(e)) return;
    e.preventDefault();
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
  }, [isReadOnly]);

  const handleDragLeave = useCallback((e: React.DragEvent) => {
    if (isReadOnly || !dragHasFiles(e)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragActive(false);
  }, [isReadOnly]);

  const handleDrop = useCallback((e: React.DragEvent) => {
    dragDepth.current = 0;
    setDragActive(false);
    if (isReadOnly || !dragHasFiles(e)) return;
    e.preventDefault();
    const files = Array.from(e.dataTransfer?.files ?? []);
    const paths = files.map(resolveDroppedFilePath).filter((p) => p.length > 0);
    insertDroppedPaths(paths);
  }, [isReadOnly, insertDroppedPaths]);

  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    // textarea 위 우클릭은 가로채지 ❌ (브라우저 기본 Paste/Cut/Spell-check 보존).
    const tgt = e.target as HTMLElement;
    if (tgt.closest('textarea, input, [contenteditable="true"]')) return;
    const sel = (window.getSelection()?.toString() ?? '').trim();
    // 선택이 시작된 출처 항목 id 를 지금(선택 살아있을 때) 캡처 — 메뉴 클릭 후엔 선택이 풀릴 수 있다.
    const anchorId = resolveAnchorIdFromSelection();
    e.preventDefault();
    const clipboard = ideBodyRef.current ? streamSelectionClipboard(ideBodyRef.current, window.getSelection()) : null;
    setCtxMenu({ x: e.clientX, y: e.clientY, selection: sel, clipboard: clipboard ?? undefined, anchorId });
  }, []);

  /** 복사 — 표 선택은 마크다운으로 싣고, 대화에서 고른 글이면 출처를 기억해 둔다(메모에 붙이면 그 자리로 링크 — §5.5 #17-36 ⑫ ⓘ). */
  const handleBodyCopy = useCallback((e: React.ClipboardEvent<HTMLDivElement>) => {
    copyStreamSelection(e);
    const body = e.currentTarget;
    const origin = e.target instanceof Element ? e.target : null;
    if (origin?.closest('textarea, input, [contenteditable="true"], [data-session-memo]')) return;
    const sel = window.getSelection();
    const text = sel && !sel.isCollapsed ? sel.toString() : '';
    if (!text.trim() || !sel?.anchorNode || !body.contains(sel.anchorNode) || !sel.focusNode || !body.contains(sel.focusNode)) return;
    const anchorId = resolveAnchorIdFromSelection();
    rememberStreamCopy({
      agentId, sessionId: activeSessionId, ...(anchorId ? { anchorId } : {}), text,
      clipboardText: (e.defaultPrevented ? e.clipboardData.getData('text/plain') : '') || text,
    });
  }, [agentId, activeSessionId]);

  const closeCtxMenu = useCallback(() => setCtxMenu(null), []);
  const clearMemoSpawn = useCallback(() => setMemoSpawn(null), []);
  // §5.5 #17-36 ⑨ — [겹친 메모 펼치기] 요청 신호. 값이 바뀌면 판(SessionMemoLayer)이 1회 수행한다.
  const [memoSpread, setMemoSpread] = useState<number | null>(null);
  const clearMemoSpread = useCallback(() => setMemoSpread(null), []);

  const ctxItems = useMemo<ContextMenuItem[]>(() => {
    const sel = ctxMenu?.selection ?? '';
    const hasSel = sel.length > 0;
    const selectionRequired = t('ide.mainArea.ctxSelectionRequired');
    return [
      {
        label: t('ide.mainArea.ctxCopy'),
        disabled: !hasSel && !ctxMenu?.clipboard,
        disabledTitle: selectionRequired,
        onClick: () => {
          const clip = ctxMenu?.clipboard ?? { text: sel };
          if (sel) rememberStreamCopy({ agentId, sessionId: activeSessionId, ...(ctxMenu?.anchorId ? { anchorId: ctxMenu.anchorId } : {}), text: sel, clipboardText: clip.text });
          void writeStreamClipboard(clip).catch(() => {});
        },
      },
      {
        // §5.5 #17-3 (판올림 번호 발급 대기) — 고른 글자를 기본 브라우저에서 검색.
        //   창을 여는 길은 이미 있는 것 하나(window.open → Electron main 의 shell.openExternal).
        label: t('ide.mainArea.ctxSearchWeb'),
        disabled: !hasSel,
        disabledTitle: selectionRequired,
        onClick: () => { openWebSearch(sel); },
      },
      {
        label: t('ide.mainArea.ctxBookmark'),
        disabled: !hasSel,
        disabledTitle: selectionRequired,
        onClick: () => {
          if (!sel) return;
          const st = useGraphStore.getState();
          const agentLabel = st.nodeMap[agentId]?.label ?? agentId;
          const projectId = st.agentProjects[agentId] ?? null;
          st.addBookmark({ text: sel, agentId, sessionId: activeSessionId, projectId, agentLabel, anchorId: ctxMenu?.anchorId });
        },
      },
      {
        label: t('ide.mainArea.ctxQuoteReply'),
        disabled: !hasSel || isReadOnly,
        disabledTitle: !hasSel ? selectionRequired : undefined,
        onClick: () => {
          const quoted = sel.split('\n').map((line) => `> ${line}`).join('\n');
          const key = agentSessionInputKey(agentId, activeSessionId);
          const existing = useGraphStore.getState().agentSessionInputs[key]?.text ?? '';
          const next = existing.length > 0 ? `${quoted}\n${existing}` : `${quoted}\n`;
          setAgentSessionInputText(agentId, activeSessionId, next);
          // textarea 자동 focus + cursor end + 자동높이 — data-ide-input 셀렉터로 매칭.
          requestAnimationFrame(() => {
            const sessionAttr = activeSessionId ?? '';
            const ta = document.querySelector<HTMLTextAreaElement>(
              `textarea[data-ide-input="${agentId}"][data-ide-input-session="${sessionAttr}"]`,
            );
            if (!ta) return;
            ta.focus();
            ta.setSelectionRange(ta.value.length, ta.value.length);
            autosizeInput(ta);
          });
        },
      },
      {
        label: t('ide.mainArea.ctxSendAsPrompt'),
        disabled: !hasSel || isReadOnly,
        disabledTitle: !hasSel ? selectionRequired : undefined,
        onClick: () => {
          addCommand(agentId, sel, activeSessionId, []);
        },
      },
      {
        label: t('ide.mainArea.ctxSelectAll'),
        onClick: () => {
          const el = ideBodyRef.current?.querySelector('[data-prompt-reader-body]') ?? scrollRef.current;
          if (!el) return;
          const range = document.createRange();
          range.selectNodeContents(el);
          const selObj = window.getSelection();
          if (selObj) {
            selObj.removeAllRanges();
            selObj.addRange(range);
          }
        },
      },
      {
        // §5.5 #17-36 — 누른 그 자리에 스티키 메모 한 장. 고른 글자가 없어도 되는 유일한 항목이라
        //   구분선으로 위 묶음(선택 텍스트를 다루는 것들)과 가른다.
        id: 'add-memo',
        label: t('ide.mainArea.ctxAddMemo'),
        separatorBefore: true,
        disabled: !canAddMemoCount(memoCount),
        disabledTitle: t('ide.memo.limitReached', { max: SESSION_MEMO.MAX_PER_OWNER }),
        onClick: () => {
          if (!ctxMenu) return;
          setMemoSpawn({ x: ctxMenu.x, y: ctxMenu.y });
        },
      },
      // §5.5 #17-36 ⑨ — 겹쳐 둔 것을 떼어 놓는다. 두 장 미만이면 겹칠 자리가 없으므로 항목 자체를
      //   내지 않고, 두 장 이상인데 안 겹쳤으면 **이유를 달아 흐린다**(있다가 없어지는 항목 ❌).
      ...(memoCount >= 2 ? [{
        id: 'spread-memos',
        label: t('ide.mainArea.ctxSpreadMemos'),
        disabled: !memoHeadersHidden,
        disabledTitle: t('ide.mainArea.ctxSpreadMemosNone'),
        onClick: () => { setMemoSpread(Date.now()); },
      }] : []),
    ];
  }, [ctxMenu, isReadOnly, t, agentId, activeSessionId, setAgentSessionInputText, addCommand, memoCount, memoHeadersHidden]);

  // 스트림 데이터 조립: 서브 탭이면 해당 스트림만, 메인이면 전체
  const streams = useMemo<Record<string, SubAgentStreamEvent[]>>(() => {
    if (activeSessionId !== null) {
      return activeStreamEvents.length > 0 ? { [activeSessionId]: activeStreamEvents } : {};
    }
    // 메인 뷰: 스토어에서 현재 스냅샷 직접 읽기 (리렌더 유발 없이 최신 데이터)
    const all = useGraphStore.getState().subAgentStreams;
    const result: Record<string, SubAgentStreamEvent[]> = {};
    for (const sub of subAgents) {
      const arr = all[sub.id];
      if (arr && arr.length > 0) result[sub.id] = arr;
    }
    return result;
    // mainStreamVersion — 메인 탭에서 스트림이 실제로 늘었을 때만 재조립(위 주석 참조).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeSessionId, activeStreamEvents, subAgents, mainStreamVersion]);

  const streamProjectionCache = useMemo(() => new MainStreamProjectionCache<TerminalEntry>(), []);
  const groupedTranscript = useMemo(() => {
    // [perf-snapshot] 계측 — 콘솔에서 `__VIBI_PERF__ = true`. 메인 탭(activeSessionId===null)은 증분 파서가
    // 없어 매 스냅샷마다 전 세션 이벤트를 재파싱·정렬한다. 이 비용이 스냅샷 비용과 겹치는지 확인.
    const _PERF = !!(globalThis as unknown as { __VIBI_PERF__?: boolean }).__VIBI_PERF__;
    const _t0 = _PERF ? performance.now() : 0;
    const flat = buildEntries(commands, subAgents, streams, activeSessionId, agentEvents, formatError, originalCommands, runningTasks, streamProjectionCache);
    const grouped = applyMainDensity(groupEntries(flat), density);
    if (_PERF && activeSessionId === null) {
      const _t1 = performance.now();
      let _n = 0;
      for (const _a of Object.values(streams)) _n += _a.length;
      console.warn(
        `[perf-snapshot] mainTab buildEntries+group=${(_t1 - _t0).toFixed(1)}ms events=${_n} subs=${subAgents.length}`,
      );
    }
    return grouped;
  }, [commands, subAgents, streams, activeSessionId, agentEvents, density, formatError, originalCommands, runningTasks, streamProjectionCache]);

  // 활동 시계·라이브 라벨만 바뀌면 이미 계산한 본문을 재사용한다. 라이브 줄은 사본에 붙여
  // 위 memo의 결과를 변경하지 않는다(다음 재계산에서 줄이 중복되지 않게).
  const items = useMemo(() => {
    const grouped = groupedTranscript.slice();
    // §2.4 — 실행 판정은 표시용 commands가 아니라 기존 sessionHasWork 그대로다.
    const agentBusy = sessionHasWork;
    // §5.5 #17-24 ②⑦ — 라이브 1줄은 작동 중 늘 `작업 중`(최근 이벤트로 켜고 끄거나 `생각 중`을 고르지 않는다 — 턴 시계와 붙으면 멈춘 듯 읽힌다).
    if (agentBusy) {
      // 가장 최근 이벤트는 각 스트림 배열의 마지막 원소만 본다(도착 순 append — O(세션 수)).
      let latest: SubAgentStreamEvent | null = null;
      for (const evts of Object.values(streams)) {
        const tail = evts[evts.length - 1];
        if (tail && (!latest || tail.timestamp > latest.timestamp)) latest = tail;
      }
      // §5.5 #17-18 ⑪ — 줄 선 것이 먼저다(Sub 탭 `computeThinkingLive` 와 동형).
      // §5.5 #17-24 ⑥ ⑦ — 접는 중이면 압축 중. 고르는 규칙은 Sub 탭과 같은 함수 한 곳(`liveLineMode`).
      const mode = liveLineMode(sessionWaiting, sessionCompactingSince !== null, sessionWaitingForAgentsSince !== null);
      // §2.4 — 경과 시계 = 마지막 활동(보인 줄·세션 활동 중 늦은 쪽, Sub 탭과 같은 함수). 근거 없으면 `null` — `Date.now()` 면 영영 무응답이 안 된다.
      grouped.push({
        kind: 'thinking-live', id: 'thinking-live', mode,
        timestamp: latest?.timestamp ?? Date.now(),
        lastActivityAt: liveLineActivityAt(latest?.timestamp, sessionLastActivityAt),
        // §5.5 #17-10 ⑥-6 — 평소 적는 경과는 턴 시작부터(Sub 탭과 같은 사실).
        turnStartedAt: sessionTurnStartedAt,
        ...(mode === 'compacting' && sessionCompactingSince !== null ? { compactingSince: sessionCompactingSince } : {}),
        ...(mode === 'delegating' && sessionWaitingForAgentsSince !== null ? { waitingForAgentsSince: sessionWaitingForAgentsSince } : {}),
        ...(sessionHiddenTurn ? { hiddenTurn: true as const } : {}),
      });
    }
    return grouped;
  }, [groupedTranscript, streams, sessionHasWork, sessionWaiting, sessionLastActivityAt, sessionHiddenTurn, sessionTurnStartedAt, sessionCompactingSince, sessionWaitingForAgentsSince]);

  // §5.3 #12-2 — AskUserQuestion 카드. 메인 탭: 이 에이전트의 모든 sub 질문 시간순, sub 탭: 그 sub 의 질문만.
  const pendingAskQuestions = useGraphStore((s) => s.pendingAskQuestions);
  const askCards = useMemo(() => {
    const matches = Object.values(pendingAskQuestions).filter((r) => {
      if (r.agentId !== agentId) return false;
      // 메인 탭은 이 에이전트의 질문 전부(소속은 `r.agentId` 가 보장). subIdSet 으로 거르지 마라 — 막 스폰된 세션의 질문이 빠져 60s 타임아웃된다.
      return activeSessionId !== null ? r.subAgentId === activeSessionId : true;
    });
    return matches.sort((a, b) => a.createdAt - b.createdAt);
  }, [pendingAskQuestions, agentId, activeSessionId]);

  // §5.3 #12-1 (B) — 이 칸의 대화 끝에 설 권한 카드(커스텀 에이전트에만 뜬다). 대화가 화면에 없으면(지도·PTY) 팝업이 맡는다.
  const { permission: inlinePermission, heldCount: heldPermissions } = useInlinePermission(
    agentId, activeSessionId, !isReadOnly && !bubbleOn && !showInteractiveTerminal,
  );

  // §4 — 작업 신고 카드(agentReports 는 agentId 1차 키). 메인 탭: 모든 신고, sub 탭: 그 세션 신고만.
  const agentReportsForAgent = useGraphStore((s) => s.agentReports[agentId] ?? EMPTY_REPORTS);
  const reportCards = useMemo(() => {
    const matches = agentReportsForAgent.filter((r) =>
      activeSessionId !== null ? r.subAgentId === activeSessionId : true,
    );
    return [...matches].sort((a, b) => a.createdAt - b.createdAt);
  }, [agentReportsForAgent, activeSessionId]);

  // §4 — 질문 카드. reportCards 와 같은 필터/정렬.
  const agentQuestionsForAgent = useGraphStore((s) => s.agentQuestions[agentId] ?? EMPTY_QUESTIONS);
  const questionCards = useMemo(() => {
    const matches = agentQuestionsForAgent.filter((q) =>
      activeSessionId !== null ? q.subAgentId === activeSessionId : true,
    );
    return [...matches].sort((a, b) => a.createdAt - b.createdAt);
  }, [agentQuestionsForAgent, activeSessionId]);

  // §4 — 검수 요청 카드. reportCards 와 같은 필터/정렬.
  const agentReviewsForAgent = useGraphStore((s) => s.agentReviews[agentId] ?? EMPTY_REVIEWS);
  const reviewCards = useMemo(() => {
    const matches = agentReviewsForAgent.filter((r) =>
      activeSessionId !== null ? r.subAgentId === activeSessionId : true,
    );
    return [...matches].sort((a, b) => a.createdAt - b.createdAt);
  }, [agentReviewsForAgent, activeSessionId]);

  // §4 — 번호 목록 정렬 카드. reviewCards 와 같은 필터/정렬.
  const agentListsForAgent = useGraphStore((s) => s.agentLists[agentId] ?? EMPTY_LISTS);
  const listCards = useMemo(() => {
    const matches = agentListsForAgent.filter((l) =>
      activeSessionId !== null ? l.subAgentId === activeSessionId : true,
    );
    return [...matches].sort((a, b) => a.createdAt - b.createdAt);
  }, [agentListsForAgent, activeSessionId]);

  // §5.5 — "놓친 카드" pill 후보(신고/질문/검수/목록 + 답을 기다리는 권한 카드). createdAt 오름차순. 새 카드 생성·소멸 때만 정체성 변경.
  //   AskUserQuestion(ask)은 이미 강조 카드(60초 동기 hold)라 제외.
  const unseenCandidateCards = useMemo<UnseenCardMeta[]>(() => {
    const all: UnseenCardMeta[] = [
      ...reportCards.map((r) => ({ id: r.id, kind: 'report' as const, createdAt: r.createdAt })),
      ...questionCards.map((q) => ({ id: q.id, kind: 'question' as const, createdAt: q.createdAt })),
      ...reviewCards.map((r) => ({ id: r.id, kind: 'review' as const, createdAt: r.createdAt })),
      ...listCards.map((l) => ({ id: l.id, kind: 'list' as const, createdAt: l.createdAt })),
      ...(inlinePermission
        ? [{ id: inlinePermission.request.requestId, kind: 'permission' as const, createdAt: inlinePermission.request.createdAt }]
        : []),
    ];
    return all.sort((a, b) => a.createdAt - b.createdAt);
  }, [reportCards, questionCards, reviewCards, listCards, inlinePermission]);

  // §4 · §5.5 #17-18 ⑦-1 — 카드는 신고 시각(`createdAt`)에 못 박는다(StreamRenderer 와 같다). 턴 끝으로 미루지 마라(`turnEndSortTs`) — 도는 턴에선 바닥에 붙어 끝난 듯 보인다.
  const mainTimeline = useMemo(() => {
    // §5.5 #17-18 ⑥-3 — 턴 경계 = 나간 명령의 dispatch 시각(대기 덧말 제외, Ask 의 "맨 끝" 폴백은 대기 말풍선보다 위).
    // ⑥-5 판정은 `hasDispatched` 하나(Sub 탭과 같다) — 재개 대기로 큐에 돌아간 명령도 경계에 남는다.
    const cmdTsAsc = commands
      .filter(hasDispatched)
      .map((c) => commandAnchorTs(c))
      .sort((a, b) => a - b);
    // §5.3 #12-2 — 답을 기다리는 AskUserQuestion 만 종전대로 그 턴 끝(없으면 꼬리)에 둔다(60초 안에 답해야
    //   하는 요청이라 눈앞에서 밀려 올라가면 안 된다). 지나간 보고인 카드류는 ⑦-1 로 제자리 고정.
    const pendingAskSortTs = (createdAt: number): number => {
      for (const ts of cmdTsAsc) { if (ts > createdAt) return ts - 0.5; }
      return PENDING_COMMAND_TS - 1;
    };
    // §5.5 #17-18 ⑦-3 — 턴 식별은 정렬과 분리: dispatch 경계를 몇 개 지났는가가 곧 턴 번호다.
    const turnIndexOf = (createdAt: number): number => {
      let n = 0;
      for (const ts of cmdTsAsc) { if (ts <= createdAt) n += 1; else break; }
      return n;
    };
    // §5.5 #17-18 ⑦-2 — 이 카드가 속한 턴이 아직 도는 중인가(뒤에 나간 명령이 없고 지금 실행 중).
    const lastAnchor = cmdTsAsc[cmdTsAsc.length - 1];
    // §2.4 — 원본 큐 답만 본다(표시용 사본의 executing 은 승격된 대기 명령으로 지나간 카드까지 "도는 중"으로 만든다).
    const turnRunning = sessionExecuting;
    const isLive = (createdAt: number): boolean =>
      turnRunning && !(lastAnchor !== undefined && lastAnchor > createdAt);
    // §5.5 #17-18 ⑦-7 — 카드를 보낸 도구 줄이 카드보다 뒤에 정렬되면(코덱스는 명령 시작을 카드 뒤에 알린다)
    //   카드는 그 줄(묶음) 바로 아래에 선다. 정렬 자리(`ts`)만 바뀌고 턴 귀속·`작업 중` 은 신고 시각 그대로다.
    const senderCallsBySub = collectMainCardSenderCalls(items);
    // §5.5 #17-12 — 같은 턴의 검수는 그 턴 신고 카드로 흡수해 한 장으로 보여준다.
    //   짝 없는 검수만 독립 카드로 남는다(StreamRenderer 의 mergeCardsIntoItems 와 동일 규칙).
    const reportNodes: Array<{ ts: number; node: MainTimelineNode }> = [];
    const reportNodeByTurn = new Map<number, { node: MainTimelineNode }>();
    for (const r of reportCards) {
      const entry = {
        ts: mainCardPlacementTs('report', r, senderCallsBySub),
        node: { t: 'report' as const, report: r, live: isLive(r.createdAt) } as MainTimelineNode,
      };
      reportNodes.push(entry);
      reportNodeByTurn.set(turnIndexOf(r.createdAt), entry);
    }
    const reviewNodes: Array<{ ts: number; node: MainTimelineNode }> = [];
    for (const rv of reviewCards) {
      const host = reportNodeByTurn.get(turnIndexOf(rv.createdAt));
      if (host && host.node.t === 'report' && !host.node.review) {
        host.node = { ...host.node, review: rv };
        continue;
      }
      reviewNodes.push({ ts: mainCardPlacementTs('review', rv, senderCallsBySub), node: { t: 'review' as const, review: rv, live: isLive(rv.createdAt) } });
    }
    const merged: Array<{ ts: number; node: MainTimelineNode }> = [
      ...items.map((item) => ({ ts: item.sortTimestamp ?? item.timestamp, node: { t: 'item' as const, item } })),
      ...reportNodes,
      ...questionCards.map((q) => ({ ts: mainCardPlacementTs('question', q, senderCallsBySub), node: { t: 'question' as const, questions: q, live: isLive(q.createdAt) } })),
      ...reviewNodes,
      ...listCards.map((l) => ({ ts: mainCardPlacementTs('list', l, senderCallsBySub), node: { t: 'list' as const, list: l, live: isLive(l.createdAt) } })),
      // §5.3 #12-2 — pending AskUserQuestion 카드도 타임라인 안으로(가상 리스트 밖 형제 렌더 → 겹침 제거).
      ...askCards.map((req) => ({ ts: pendingAskSortTs(req.createdAt), node: { t: 'ask' as const, request: req } })),
    ];
    merged.sort((a, b) => a.ts - b.ts);
    // §5.5 #17-18 ⑦-5 — 카드 바로 뒤에 붙는 "~카드로 보냈습니다" 한 줄은 화면에서 뺀다(카드가 이미 하는 말).
    //   정렬 **뒤**에 걷는다: "바로 앞이 카드"라는 자리 조건은 시간순으로 놓인 뒤에야 성립한다.
    //   ⑦-8 — 그다음 카드 뒤에 같은 세션이 이어 쓴 결론을 카드 위로(Sub 탭과 같은 함수).
    const nodes = settleCardsBelowTrailingText(dropCardEchoNodes(merged.map((m) => m.node)), mainCardSettleRole, sameMainCardOwner);
    // §5.5 #17-39 ⑩ — 간결에서 이어 붙은 사고 자국을 주인별 한 줄로(Sub 탭과 같은 함수). 카드가 **여기서야**
    //   타임라인에 합류하므로 합치기도 이 뒤에 돌린다 — `applyMainDensity` 안에서 돌리면 카드를 사이에 둔
    //   자국까지 한 줄로 합쳐져 같은 대화가 탭에 따라 다르게 접힌다.
    const settled = density === 'compact' ? mergeAdjacentThinkTraces(nodes, readMainStepTrace, writeMainStepTrace) : nodes;
    return withTailPermission(settled, inlinePermission);
  }, [items, reportCards, questionCards, reviewCards, listCards, askCards, inlinePermission, commands, density, sessionExecuting]);

  // 앞쪽 절단을 메인 Virtuoso 에 shift 로 알린다(안 하면 sizeTree 가 밀려 스크롤이 말린다). 밀도도 리셋 키로(전환을 절단으로 오인하지 않게).
  const mainFirstItemIndex = useVirtuosoFrontShift(mainTimeline, mainTimelineNodeId, density);

  // §5.5 #17-45 — 연속 발화 런(Sub 탭과 **같은 순수 함수**). 간결에서만 켠다.
  //   주인은 **세션 이름표**다 — 전체 보기에서는 여러 세션의 말이 한 타임라인에 섞여 오므로,
  //   세션이 바뀌면 다른 사람의 말이라 런을 끊어야 한다(Sub 탭의 중첩 서브에이전트와 같은 자리).
  const mainSpeechRuns = useMemo(
    () => (density === 'compact'
      ? speechRunPositions(mainTimeline.map((n) => {
        const id = mainTimelineNodeId(n);
        const isText = n.t === 'item' && n.item.kind === undefined && n.item.type === 'text';
        return { id, text: isText, owner: isText ? (n.item as TerminalEntry).sessionLabel : undefined };
      }))
      : NO_SPEECH_RUNS),
    [mainTimeline, density],
  );

  // 세션 전환 = key={sessionKey} 재마운트 + restoreStateFrom. 스냅샷은 스크롤 중 throttled 로 저장한다 — 언마운트 cleanup 땐 getState 가 이미 무효다.
  const mainTimelineRef = useRef(mainTimeline);
  mainTimelineRef.current = mainTimeline;
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    let raf = 0;
    const save = (): void => {
      raf = 0;
      const handle = activeSessionId === null ? mainVirtuosoRef.current : streamRef.current;
      const key = sessionSnapshotKey(sessionKey, densityRef.current);
      handle?.getState((snap) => { sessionSnapshotsRef.current.set(key, snap); });
    };
    // §5.5 #17-16 ③ — 펼치는 클릭은 추종을 먼저 끄고 헤더 위치를 400ms 붙든다(안 하면 워치독이 펼친 내용을 밀어낸다). 접기는 그대로, 직접 스크롤하면 놓는다.
    let holdRaf = 0;
    let holdEl: HTMLElement | null = null;
    let holdOffset = 0;
    let holdUntil = 0;
    const cancelHold = (): void => {
      holdEl = null;
      expandHoldUntilRef.current = 0;
      if (holdRaf) { cancelAnimationFrame(holdRaf); holdRaf = 0; }
    };
    const holdTick = (): void => {
      holdRaf = 0;
      const target = holdEl;
      if (!target || !target.isConnected || expandHoldUntilRef.current !== holdUntil || performance.now() > holdUntil) { holdEl = null; return; }
      const delta = (target.getBoundingClientRect().top - el.getBoundingClientRect().top) - holdOffset;
      if (Math.abs(delta) > 1) el.scrollTop += delta;
      holdRaf = requestAnimationFrame(holdTick);
    };
    // §5.5 #17-12 — 밀도 전환 자리 지키기: 바꾸기 직전(구독이 리렌더보다 먼저) 화면 항목을 적고, 새 목록에도 있는 첫 항목을 같은 높이에 붙든다.
    // 2프레임 못 찾으면 순번으로 한 번 옮긴다. 표식은 `expandHoldUntilRef`(cancelHold 가 놓는다).
    let anchorRaf = 0;
    let anchor: { entries: DensityAnchorEntry[]; until: number; misses: number; jumped: boolean } | null = null;
    const jumpToDensityAnchor = (entries: readonly DensityAnchorEntry[]): void => {
      if (activeSessionId !== null) {
        const handle = streamRef.current;
        if (!handle) return;
        const found = resolveDensityAnchor(entries, (id) => { const i = handle.indexOfItemId(id); return i >= 0 ? i : null; });
        if (found) handle.scrollToItemIndex(found.hit, found.entry.offset);
        return;
      }
      const timeline = mainTimelineRef.current;
      const found = resolveDensityAnchor(entries, (id) => {
        const i = timeline.findIndex((n) => mainTimelineNodeId(n) === id);
        return i >= 0 ? i : null;
      });
      if (found) mainVirtuosoRef.current?.scrollToIndex({ index: found.hit, align: 'start', offset: -found.entry.offset });
    };
    const anchorTick = (): void => {
      anchorRaf = 0;
      const a = anchor;
      if (!a || expandHoldUntilRef.current !== a.until || performance.now() > a.until) { anchor = null; return; }
      const found = resolveDensityAnchor(a.entries, (id) => findItemElement(el, id));
      if (found) {
        a.misses = 0;
        const delta = (found.hit.getBoundingClientRect().top - el.getBoundingClientRect().top) - found.entry.offset;
        if (Math.abs(delta) > 1) el.scrollTop += delta;
      } else if (!a.jumped && ++a.misses >= 2) {
        a.jumped = true;
        jumpToDensityAnchor(a.entries);
      }
      anchorRaf = requestAnimationFrame(anchorTick);
    };
    const unsubscribeDensity = useGraphStore.subscribe((state, prev) => {
      if (state.ideStreamDensity === prev.ideStreamDensity) return;
      if (followRef.current) return; // 바닥을 따라가던 화면은 새 바닥이 곧 보던 자리다(워치독이 붙인다).
      const contTop = el.getBoundingClientRect().top;
      const rects: { id: string; top: number; bottom: number }[] = [];
      el.querySelectorAll<HTMLElement>('[data-stream-item-id]').forEach((node) => {
        const id = node.dataset.streamItemId;
        if (!id) return;
        const r = node.getBoundingClientRect();
        rects.push({ id, top: r.top - contTop, bottom: r.bottom - contTop });
      });
      const entries = pickDensityAnchorEntries(rects, el.clientHeight);
      if (entries.length === 0) return;
      cancelHold();
      cancelScrollIntentRef.current?.();
      const until = performance.now() + DENSITY_ANCHOR_HOLD_MS;
      anchor = { entries, until, misses: 0, jumped: false };
      expandHoldUntilRef.current = until;
      if (!anchorRaf) anchorRaf = requestAnimationFrame(anchorTick);
    });
    const onToggleClick = (e: MouseEvent): void => {
      const btn = (e.target as Element | null)?.closest?.(`[${STREAM_TOGGLE_ATTR}]`);
      if (!(btn instanceof HTMLElement)) return;
      // React onClick 은 루트 컨테이너에서 뒤에 처리되므로, 여기서 읽는 aria-expanded 는 **클릭 이전** 상태다.
      if (btn.getAttribute('aria-expanded') !== 'false') return; // 접는 클릭 — 그대로 둔다.
      releaseFollowForJump();
      holdEl = btn;
      holdOffset = btn.getBoundingClientRect().top - el.getBoundingClientRect().top;
      holdUntil = performance.now() + 400;
      expandHoldUntilRef.current = holdUntil;
      if (!holdRaf) holdRaf = requestAnimationFrame(holdTick);
    };
    const onScroll = (): void => {
      const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
      // 바닥에서 충분히 떨어졌을 때만 "맨 아래로" 버튼 노출(자잘한 이탈엔 안 뜨게 240px 임계).
      setShowJumpBottom(dist > 240);
      if (!raf) raf = requestAnimationFrame(save);
    };
    const stopObserving = observeStreamScrollIntent(el, setFollowing, cancelHold);
    cancelScrollIntentRef.current = stopObserving.cancelPending;
    el.addEventListener('scroll', onScroll, { passive: true });
    el.addEventListener('click', onToggleClick);
    return () => {
      stopObserving();
      cancelScrollIntentRef.current = null;
      el.removeEventListener('scroll', onScroll);
      el.removeEventListener('click', onToggleClick);
      unsubscribeDensity();
      cancelHold();
      anchor = null;
      if (anchorRaf) cancelAnimationFrame(anchorRaf);
      if (raf) cancelAnimationFrame(raf);
    };
  }, [scrollEl, activeSessionId, sessionKey, releaseFollowForJump, setFollowing]);

  // 세션 진입 정착 덮개 — 버퍼 항목이 늦게 측정되며 출렁이므로 scrollHeight 가 5프레임 안정(상한 1200ms)될 때까지 가렸다 드러낸다.
  // 바닥이던 세션은 그동안 다시 붙이고, 올려 둔 세션은 복원 위치 그대로. useLayoutEffect(첫 프레임부터 덮는다).
  const [covering, setCovering] = useState(true);
  useLayoutEffect(() => {
    const el = scrollEl;
    if (!el) { setCovering(true); return; }
    setCovering(true);
    // 첫 프레임부터 이 세션의 의도를 쓰고, 이후 위치 보정은 같은 워치독에 맡긴다.
    followRef.current = sessionAtBottomRef.current.get(sessionKey) ?? true;
    let raf = 0;
    let stable = 0;
    let lastH = -1;
    const start = performance.now();
    const tick = (): void => {
      raf = 0;
      const h = el.scrollHeight;
      if (h === lastH) stable += 1; else { stable = 0; lastH = h; }
      if (stable >= 5 || performance.now() - start > 1200) { setCovering(false); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { if (raf) cancelAnimationFrame(raf); };
  }, [scrollEl, sessionKey]);

  useEffect(() => observeCommandSubmission((senderId, targetSessionId) => {
    if (senderId !== agentId) return;
    if (targetSessionId !== null) sessionAtBottomRef.current.set(targetSessionId, true);
    if (activeSessionId === null || activeSessionId === targetSessionId) jumpToBottom();
  }), [agentId, activeSessionId, jumpToBottom]);

  // 바닥 추종의 유일한 집행자 = DOM 워치독: followRef 가 켜진 동안 매 프레임 실제 바닥과 0.5px 넘게 어긋나면 붙인다(xterm 방식, 모든 높이 변화 흡수).
  // 모델 좌표를 목표로 삼지 마라(역주행). followRef=false 면 DOM 도 안 읽는다(그 자리 고정, 프레임 비용 0).
  useEffect(() => {
    const el = scrollEl;
    if (!el) return;
    let raf = 0;
    let lastWarnAt = 0;
    const tick = (): void => {
      if (followRef.current) {
        const target = el.scrollHeight - el.clientHeight;
        const delta = target - el.scrollTop;
        if (delta > 0.5) {
          // 진단 — 추종 중인데 바닥에서 600px 이상 벌어져 있었다면 무언가가 스크롤을 위로 끌어올린 것.
          //   재발 시 원인 추적용(2s 스로틀). 동작엔 영향 없음.
          if (delta > 600 && performance.now() - lastWarnAt > 2000) {
            lastWarnAt = performance.now();
            console.warn('[follow-watchdog] 추종 중 대편차 재접착', { delta: Math.round(delta) });
          }
          el.scrollTop = target;
        }
      }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { if (raf) cancelAnimationFrame(raf); };
  }, [scrollEl]);

  // 북마크 이동 소비 — 출처 항목으로 스크롤(메인 탭은 scrollToIndex 후). nonce 로 1회 — 스토어를 clear 하면 effect cleanup 이 타이머를 취소해 handledNonce 로 가른다.
  const bookmarkScrollTarget = useGraphStore((s) => s.bookmarkScrollTarget);
  const streamRef = useRef<StreamRendererHandle>(null);
  const mainVirtuosoRef = useRef<VirtuosoHandle>(null);
  useEffect(() => {
    const target = bookmarkScrollTarget;
    if (!target) return;
    if (target.nonce === handledBookmarkNonceRef.current) return;
    if (target.sessionId !== activeSessionId) return; // 타깃 세션 활성화 전 — 대기(아직 nonce 미처리)
    // §5.5 #17-50 — 북마크는 대화의 자리다. 버블 지도를 보고 있으면 대화로 돌아가고, 대화가 선 다음 실행에서 옮긴다
    //   (nonce 를 아직 처리하지 않았으므로 bubbleOn 이 바뀌어 이 효과가 다시 돌 때 이어서 간다).
    if (bubbleOn) { setBubbleView(bubbleViewKey, false); return; }
    handledBookmarkNonceRef.current = target.nonce;
    releaseFollowForJump();
    const { anchorId, text } = target;

    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const later = (fn: () => void, ms: number): void => {
      timers.push(setTimeout(() => { if (!cancelled) fn(); }, ms));
    };

    if (activeSessionId !== null) {
      // Sub 탭 — StreamRenderer 가 index 스크롤 + 하이라이트를 담당.
      later(() => streamRef.current?.scrollToBookmark(anchorId, text), 120);
    } else {
      // 메인 탭 — 메인 Virtuoso 를 anchorId 인덱스로 보낸 뒤(렌더 후) 컨테이너 스크롤+하이라이트.
      const idx = anchorId ? mainTimeline.findIndex((n) => mainTimelineNodeId(n) === anchorId) : -1;
      // scrollToIndex 는 짧은 타이머 안에서 — 오버레이가 새로 마운트(프로젝트 전환)된 직후엔 ref 가 아직 null.
      later(() => { if (idx >= 0) mainVirtuosoRef.current?.scrollToIndex({ index: idx, align: 'center' }); }, 60);
      later(() => {
        const el = scrollRef.current;
        if (el) performBookmarkScroll(el, anchorId, text);
      }, idx >= 0 ? 340 : 140);
    }
    return () => { cancelled = true; for (const tmr of timers) clearTimeout(tmr); };
    // mainTimeline 은 의도적으로 deps 제외(스크롤은 nonce 변경 시 1회만; deps 에 넣으면 타임라인 갱신마다
    // cleanup 이 진행 중 타이머를 취소). nonce 가드가 중복 실행을 막는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookmarkScrollTarget, activeSessionId, bubbleOn, bubbleViewKey, setBubbleView]);

  // §5.5 대화 검색(Ctrl+F) — 화면 밖은 DOM 이 없어 데이터로 매칭 → scrollToIndex + performBookmarkScroll(Sub 탭은 StreamRenderer 핸들, 메인은 mainTimeline).
  // 터미널 모드는 IDETerminalView 자체 검색.
  const [searchOpen, setSearchOpen] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [searchMatches, setSearchMatches] = useState<string[]>([]);
  const [searchIdx, setSearchIdx] = useState(0);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const searchCaretRef = useRef(0);

  // 검색창 포커스 — 비동기 이동 끝에 포커스를 잃었고 다른 입력칸으로 간 것도 아니면 되돌린다. 이미 포커스면 손대지 않는다(focus/setSelectionRange 는 IME 조합을 깬다).
  const restoreSearchFocus = useCallback(() => {
    const el = searchInputRef.current;
    if (!el || document.activeElement === el) return;
    const active = document.activeElement as HTMLElement | null;
    if (active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA' || active.isContentEditable)) return;
    const caret = Math.min(searchCaretRef.current, el.value.length);
    el.focus();
    try { el.setSelectionRange(caret, caret); } catch { /* 선택 범위를 지원 안 하는 입력이면 무시 */ }
  }, []);

  // 검색 대상은 **본문 텍스트뿐** — 도구 묶음·계획·라이브 줄은 물론, 명령(`command`)·도구 출력
  //   엔트리도 제외한다. 판정은 Sub 탭과 같은 술어(streamSearch.isFindableTextKind)를 쓴다.
  const mainItemSearchText = useCallback((item: TerminalItem): string => {
    if (item.kind !== undefined) return ''; // 도구 묶음·계획·라이브 줄
    return isFindableTextKind(item.type) ? item.text ?? '' : '';
  }, []);

  const computeMatches = useCallback((query: string): string[] => {
    if (!query.trim()) return [];
    if (activeSessionId !== null) return streamRef.current?.searchMatchIds(query) ?? [];
    const ids: string[] = [];
    for (const n of mainTimeline) {
      if (n.t !== 'item') continue;
      if (findTextMatches(mainItemSearchText(n.item), query)) ids.push(n.item.id);
    }
    return ids;
  }, [activeSessionId, mainTimeline, mainItemSearchText]);

  const navigateSearch = useCallback((ids: string[], idx: number, query: string) => {
    const id = ids[idx];
    if (!id) return;
    // 이동 전 검색창 caret 을 기억해 둔다 — 도중에 포커스가 빠졌을 때 그 자리로 되돌리기 위함.
    const input = searchInputRef.current;
    if (input && document.activeElement === input) searchCaretRef.current = input.selectionStart ?? input.value.length;
    // 이동이 끝나는 시점들(다음 프레임 · 하이라이트 직후 · 부드러운 스크롤 꼬리)에서 포커스를 확인·복구.
    requestAnimationFrame(restoreSearchFocus);
    window.setTimeout(restoreSearchFocus, 340);
    window.setTimeout(restoreSearchFocus, 620);
    releaseFollowForJump();
    // preserveFocus=true — 찾은 텍스트는 selection 이 아니라 CSS 하이라이트로 칠한다(검색창 caret 보존).
    if (activeSessionId !== null) { streamRef.current?.scrollToBookmark(id, query, true); return; }
    const nodeIdx = mainTimeline.findIndex((n) => n.t === 'item' && n.item.id === id);
    if (nodeIdx >= 0) mainVirtuosoRef.current?.scrollToIndex({ index: nodeIdx, align: 'center' });
    window.setTimeout(() => {
      const cont = scrollRef.current;
      if (cont) performBookmarkScroll(cont, id, query, true);
    }, nodeIdx >= 0 ? 260 : 40);
  }, [activeSessionId, mainTimeline, releaseFollowForJump, restoreSearchFocus]);

  // query/열림/탭 변경 시 매칭 재계산 + 첫 매칭으로 이동. 스트리밍 데이터 변경마다 자동 점프하지 않도록
  //   deps 는 최소화(검색 중 본문이 계속 자라도 화면이 튀지 않게).
  useEffect(() => {
    if (!searchOpen) return;
    const ids = computeMatches(searchQuery);
    setSearchMatches(ids);
    setSearchIdx(0);
    if (ids.length > 0) navigateSearch(ids, 0, searchQuery);
    else clearFindHighlight(); // 매칭 0 — 앞 검색어의 하이라이트가 남아 있지 않게.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchOpen, searchQuery, activeSessionId]);

  const searchStep = useCallback((dir: 1 | -1) => {
    if (searchMatches.length === 0) return;
    const next = (searchIdx + dir + searchMatches.length) % searchMatches.length;
    setSearchIdx(next);
    navigateSearch(searchMatches, next, searchQuery);
  }, [searchMatches, searchIdx, searchQuery, navigateSearch]);

  const closeSearch = useCallback(() => {
    setSearchOpen(false); setSearchQuery(''); setSearchMatches([]); setSearchIdx(0);
    clearFindHighlight();
  }, []);

  // 하이라이트 레지스트리는 document 전역이라, 이 IDE 가 사라질 때 남은 칠을 거둔다.
  useEffect(() => () => clearFindHighlight(), []);

  // §5.5 #17-34 — 검색창도 초점 칸에서만 열린다(칸마다 동시에 뜨지 않게).
  useCommand('ide.find', (e) => {
    if (!ideCommandIsMine(e, mainRootRef.current)) return false;
    // §5.5 #17-50 — 찾기는 대화에서 한다. 버블 지도를 보고 있으면 대화로 돌아가 검색바를 연다.
    if (bubbleOn) setBubbleView(bubbleViewKey, false);
    setSearchOpen(true);
    requestAnimationFrame(() => { const el = searchInputRef.current; if (el) { el.focus(); el.select(); } });
    return true;
  }, { enabled: cellFocused && !showInteractiveTerminal });

  // ─── §5.5 #17-48 내 입력 레일 — 맨 위 · 이전 · 다음 · 입력 눈금(맨 아래로 위) ───
  //   Sub 탭은 렌더러가 입력 목록을 올려 주고(목록이 실제로 바뀔 때만), 메인 탭은 타임라인의 command 줄이다.
  //   세션 키를 함께 적어 두어, 탭을 바꾼 첫 프레임에 앞 세션의 목록으로 그리지 않게 한다.
  const [subPromptOutline, setSubPromptOutline] = useState<{ key: string; prompts: readonly PromptRailEntry[] }>({ key: '', prompts: EMPTY_PROMPT_OUTLINE });
  const handlePromptOutline = useCallback((prompts: readonly PromptRailEntry[]) => {
    setSubPromptOutline({ key: sessionKey, prompts });
  }, [sessionKey]);
  const mainPromptOutlineNow = useMemo(
    () => (activeSessionId === null ? mainPromptOutlineOf(mainTimeline) : EMPTY_PROMPT_OUTLINE),
    [activeSessionId, mainTimeline],
  );
  // 타임라인은 스트리밍 줄마다 새 배열이다 — 입력 목록이 같으면 옛 참조를 써서 레일을 다시 그리지 않는다.
  const mainPromptOutlineRef = useRef<readonly PromptRailEntry[]>(EMPTY_PROMPT_OUTLINE);
  if (!samePromptOutline(mainPromptOutlineRef.current, mainPromptOutlineNow)) mainPromptOutlineRef.current = mainPromptOutlineNow;
  const railPrompts = activeSessionId !== null
    ? (subPromptOutline.key === sessionKey ? subPromptOutline.prompts : EMPTY_PROMPT_OUTLINE)
    : mainPromptOutlineRef.current;
  const railProbe = useCallback((): PromptProbe | null => {
    if (activeSessionId !== null) return streamRef.current?.promptProbe() ?? null;
    const el = scrollRef.current;
    if (!el) return null;
    const viewport = measureViewportItems(el);
    if (!viewport) return null;
    return probePromptPlace(mainTimelineRef.current, isMainPromptNode, viewport, mainTimelineNodeId);
  }, [activeSessionId]);
  // 입력으로 옮기기 — 상태바 점프와 같이 추종부터 놓는다(워치독이 바닥으로 되끌지 않게).
  const jumpToPrompt = useCallback((itemId: string) => {
    releaseFollowForJump();
    if (activeSessionId !== null) { streamRef.current?.jumpToItem(itemId); return; }
    const idx = mainTimelineRef.current.findIndex((n) => mainTimelineNodeId(n) === itemId);
    if (idx < 0) return;
    mainVirtuosoRef.current?.scrollToIndex({ index: idx, align: 'start', offset: -PROMPT_JUMP_TOP_GAP });
    settleItemAtTop(() => scrollRef.current, itemId);
  }, [activeSessionId, releaseFollowForJump]);
  const jumpToListTop = useCallback(() => {
    releaseFollowForJump();
    if (activeSessionId !== null) { streamRef.current?.jumpToTop(); return; }
    mainVirtuosoRef.current?.scrollToIndex({ index: 0, align: 'start' });
  }, [activeSessionId, releaseFollowForJump]);

  // ─── §5.5 #17-50 버블 지도 → 대화로 돌아가기 ───
  //   돌아갈 자리: undefined = 없음 · 문자열 = 입력 말풍선 항목(`cmd-<명령 id>`, 상태바에서 오면 덧말 `cmd-<덧말 id>` 도 — 두 탭이 같은 id 를 쓴다).
  //   맨 아래(답을 기다리는 질문)는 정착 덮개가 바닥에 붙여 주므로 따로 옮기지 않는다.
  const bubbleReturnRef = useRef<string | undefined>(undefined);
  const jumpToPromptRef = useRef(jumpToPrompt);
  jumpToPromptRef.current = jumpToPrompt;
  const returnFromBubbles = useCallback((inputId: string | null) => {
    if (inputId === null) {
      followRef.current = true;
      sessionAtBottomRef.current.set(sessionKey, true);
      bubbleReturnRef.current = undefined;
    } else {
      // 그 프롬프트로 — 돌아올 때 정착 덮개가 바닥 고정을 돌리지 않게 먼저 추종을 놓는다.
      followRef.current = false;
      sessionAtBottomRef.current.set(sessionKey, false);
      bubbleReturnRef.current = `cmd-${inputId}`;
    }
    setBubbleView(bubbleViewKey, false);
  }, [sessionKey, setBubbleView, bubbleViewKey]);
  // 가운데 에이전트 버블 더블클릭 = 보기 묶음의 [표준] 칸을 누른 것과 같다. 밀도는 전역이라 다른 칸의 대화도 표준이 된다.
  const setStreamDensity = useGraphStore((s) => s.setIdeStreamDensity);
  const showStandardFromBubbles = useCallback(() => {
    setStreamDensity('standard');
    returnFromBubbles(null);
  }, [setStreamDensity, returnFromBubbles]);
  useEffect(() => {
    if (bubbleOn || bubbleReturnRef.current === undefined) return;
    // 대화가 다시 서고(가상 리스트 첫 측정) 난 뒤에 옮긴다 — 북마크 이동이 세션을 세운 뒤 기다리는 것과 같은 결.
    const timer = window.setTimeout(() => {
      const target = bubbleReturnRef.current;
      bubbleReturnRef.current = undefined;
      if (target) jumpToPromptRef.current(target);
    }, BUBBLE_RETURN_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [bubbleOn]);

  // §5.5 #17-50 (C) — 지도는 세션 하나다. 메인 탭은 상태바가 가리키는 명령의 세션(`bubbleMapSessionOf`) — 세션들을 합쳐 그리지 않는다.
  //   재료는 이 칸의 대화와 **같은 조립**(`streams`)에서 그 세션만 + 원본 명령(턴 귀속은 원본 상태로 —
  //   표시용 사본은 조용한 압축 동안 대기 명령을 실행 중으로 올려 둔다). 꺼져 있으면 아무것도 만들지 않는다.
  const bubbleSessionId = bubbleOn ? bubbleMapSessionOf(activeSessionId, statusBarSessionId, subAgents) : null;
  const bubbleStreams = useMemo(
    () => (bubbleSessionId !== null ? sessionBubbleStreamsOf(streams, originalCommands, bubbleSessionId) : EMPTY_BUBBLE_STREAMS),
    [bubbleSessionId, streams, originalCommands],
  );
  const bubbleSessionIds = useMemo(
    () => (bubbleSessionId !== null ? [bubbleSessionId] : EMPTY_BUBBLE_SESSION_IDS),
    [bubbleSessionId],
  );
  const bubbleOlderSessionIds = useOlderSessionIds(bubbleSessionIds);
  // 메인 탭이면 상태바(에이전트 전체)가 아니라 그 세션이 도는가로 — 다른 세션이 돌아도 이 지도의 선은 흐르지 않는다.
  const bubbleSessionRunning = useSessionRunning(agentId, bubbleSessionId ?? activeSessionId);
  const bubbleTitle = useGraphStore((s) => {
    if (!bubbleOn) return '';
    const agentLabel = s.nodeMap[agentId]?.label ?? '';
    if (bubbleSessionId === null) return agentLabel;
    return s.subAgents[agentId]?.find((x) => x.id === bubbleSessionId)?.label || agentLabel;
  });

  // §5.5 #17-36 ⑫ — 메모 링크의 "세션 글 위치"로 가기. 같은 화면 안이라 북마크 이동(#17-7)과 **같은 손잡이**를
  //   기다림 없이 부른다(북마크는 세션을 세운 뒤라 소비 효과가 타이머로 기다린다). 추종부터 놓는다.
  const jumpToStreamAnchor = useCallback((anchorId: string | undefined, text: string) => {
    releaseFollowForJump();
    if (activeSessionId !== null) { streamRef.current?.scrollToBookmark(anchorId, text); return; }
    const idx = anchorId ? mainTimelineRef.current.findIndex((n) => mainTimelineNodeId(n) === anchorId) : -1;
    if (idx >= 0) mainVirtuosoRef.current?.scrollToIndex({ index: idx, align: 'center' });
    // 가상 리스트가 그 항목을 그린 뒤에 찾는다 — 화면 밖 항목은 DOM 에 없다.
    window.setTimeout(() => {
      const el = scrollRef.current;
      if (el) performBookmarkScroll(el, anchorId, text);
    }, idx >= 0 ? MEMO_LINK_JUMP_SETTLE_MS : 0);
  }, [activeSessionId, releaseFollowForJump]);
  // ⑫ 메모 판이 묻는 것(내 입력·다른 세션·루트)과 따라가는 길 — 정체가 고정된 묶음이라 판·카드가 다시 그려지지 않는다.
  const memoLinkHost = useMemoLinkHost({
    agentId,
    activeSessionId,
    isCustom,
    prompts: railPrompts,
    jumpToStream: jumpToStreamAnchor,
  });

  // §5.5 — 놓친 카드로 이동하는 동안 중앙 정렬·플래시가 하단 추종과 다투지 않게 한다.
  const scrollToCard = useCallback((card: UnseenCardMeta) => {
    releaseFollowForJump();
    if (activeSessionId !== null) {
      // Sub 탭 StreamRenderer 는 카드 stream item.id 를 `${kind}-${rawId}` 로 접두어 붙여 관리한다
      //   (mergeCardsIntoItems). scrollToBookmark 는 item.id 기준으로 인덱스를 찾으므로 접두어를 붙여 넘긴다.
      streamRef.current?.scrollToBookmark(`${card.kind}-${card.id}`, '');
      return;
    }
    // §5.5 #17-12 — 신고 카드로 흡수된 검수는 독립 노드가 아니므로 흡수한 신고 노드를 찾아준다.
    const idx = mainTimeline.findIndex((n) =>
      mainTimelineNodeId(n) === card.id || (n.t === 'report' && n.review?.id === card.id));
    if (idx >= 0) mainVirtuosoRef.current?.scrollToIndex({ index: idx, align: 'center' });
    window.setTimeout(() => {
      const el = scrollRef.current;
      if (!el) return;
      const found = findItemElement(el, card.id);
      if (found) { scrollElementIntoCenter(el, found); flashElement(found); }
    }, idx >= 0 ? 260 : 40);
  }, [activeSessionId, mainTimeline, releaseFollowForJump]);

  // §4 — 터미널 모드: 활성 탭을 PTY 로(key=termId, PTY 는 main 이 보존 → reattach). 훅은 전부 위에서 불러 이 조기 return 이 안전하다.
  if (showInteractiveTerminal) {
    // §4 (CMD) — 세션 탭이 정해지기 전엔 터미널을 세우지 않는다(CMD 는 메인 탭이 없고 세션은 곧 자동 선택·생성된다).
    // 'main' 으로 세우면 실제 PTY 가 떠 prefill 까지 그린 뒤 갈아엎히고, 그 PTY 는 회수되지 않는다(unmount 는 PTY 를 살려 두는 규약).
    if (!activeSessionId) {
      // 배경색은 터미널과 같은 값 — 이 찰나의 자리바꿈이 깜빡임으로 드러나지 않게.
      return <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-vb-terminal" />;
    }
    // §4 — CMD 카드는 터미널 안 ANSI 박스(IDETerminalView 의 TerminalCardSniffer). 여기선 터미널만.
    return (
      <div className="flex min-h-0 min-w-0 flex-1 flex-col">
        {/* §4 (CMD ⑤) — 탭 하나가 pane 트리를 갖는다. 분할이 없으면 pane '0' 단일 렌더라
            종전(IDETerminalView 직접 렌더)과 화면·termId 가 바이트 단위로 같다. */}
        <IDETerminalPanes key={activeSessionId} agentId={agentId} sessionId={activeSessionId} />
      </div>
    );
  }

  return (
    <div
      ref={mainRootRef}
      className="relative flex min-h-0 min-w-0 flex-1 flex-col"
      // §5.5 #17-38 ③ — 창 단위 단축키가 "초점이 이 판 안에 있는가"를 물을 때 보는 표식.
      //   칸(분할)마다 이 판이 하나씩이라 창이 여럿이어도 임자가 하나로 정해진다.
      data-ide-main={agentId}
      onDragEnter={handleDragEnter}
      onDragOver={handleDragOver}
      onDragLeave={handleDragLeave}
      onDrop={handleDrop}
    >
      {/* OS 파일 드래그앤드롭 오버레이 — 드래그 중에만 출력+입력 영역 전체를 덮는 점선 힌트 */}
      {dragActive && (
        <div className="pointer-events-none absolute inset-0 z-30 flex items-center justify-center bg-blue-950/40 backdrop-blur-[1px]">
          <div className="flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-blue-400/70 bg-gray-900/85 px-8 py-6 shadow-xl">
            <svg className="h-8 w-8 text-blue-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
              <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
              <path d="M14 2v6h6" />
              <path d="M12 18v-6" />
              <path d="m9 15 3 3 3-3" />
            </svg>
            <span className="text-sm font-semibold text-blue-100">{t('ide.mainArea.dropFilesHint')}</span>
          </div>
        </div>
      )}
      {/* 출력 영역 — 스크롤은 virtuoso 단독. 이 div 는 클릭/우클릭 위임 + flex 높이만. */}
      <div
        ref={ideBodyRef}
        data-ide-text-viewport=""
        onClick={handleAckClick}
        onCopy={handleBodyCopy}
        onContextMenu={handleContextMenu}
        className="relative flex min-h-0 flex-1 flex-col bg-gray-950"
        // 손가락 스크롤은 유지하고 페이지 자체의 핀치 확대만 막는다. 지도는 자체 제스처를 쓴다.
        style={bubbleOn ? undefined : { touchAction: 'pan-x pan-y' }}
      >
        {bubbleOn ? (
          /* §5.5 #17-50 — 대화 칸 자리에 이 세션만의 버블 지도. 대화에만 사는 덧판(메모 판·배율 배지·검색바·놓친 카드·
             내 입력 레일·정착 덮개)은 서지 않는다 — 그 판들이 가리키는 대화가 화면에 없다. */
          <SessionBubbleView
            agentId={agentId}
            sessionId={bubbleSessionId}
            streams={bubbleStreams}
            olderSessionIds={bubbleOlderSessionIds}
            title={bubbleTitle}
            running={bubbleSessionRunning}
            pendingAsks={askCards.length + heldPermissions}
            onReturnToStream={returnFromBubbles}
            onShowStandard={showStandardFromBubbles}
          />
        ) : (<>
        {/* §5.5 #17-36 — 이 화면에 붙여 둔 스티키 메모. 대화 위에 떠 있고 함께 스크롤되지 않는다.
            좌표는 이 컨테이너(ideBodyRef) 기준이라 창을 좁혀도 판 안에 남는다. */}
        <SessionMemoLayer
          agentId={agentId}
          sessionId={activeSessionId}
          containerRef={ideBodyRef}
          spawnAt={memoSpawn}
          onSpawnConsumed={clearMemoSpawn}
          spreadRequest={memoSpread}
          onSpreadConsumed={clearMemoSpread}
          linkHost={memoLinkHost}
        />
        {/* §5.5 #17-53 — 대화 위에 그린 획. 항목에 붙어 스크롤을 따라가고, 세션 탭에서만 선다(그림은 세션의 소지품). */}
        {activeSessionId !== null && (
          // key 는 아래 입력 레일과 달라야 한다 — 같은 부모 안에서 겹치면 옛 것이 화면에 남는다.
          <SessionSketchLayer
            key={`sketch:${sessionKey}`}
            agentId={agentId}
            sessionId={activeSessionId}
            containerRef={ideBodyRef}
            scroller={scrollEl}
          />
        )}
        {/* §5.5 #17-54 — 고른 대화 글자에 색·밑줄·취소선(고른 글자 위 막대 + CSS 하이라이트). 세션 탭에서만. */}
        {activeSessionId !== null && (
          <SessionTintLayer
            key={`tint-${sessionKey}`}
            agentId={agentId}
            sessionId={activeSessionId}
            containerRef={ideBodyRef}
            scroller={scrollEl}
          />
        )}
        {/* 줌 배율 배지 — 바뀐 직후만 떴다 사라진다. 페이드를 위해 늘 마운트(opacity 만), 검색바가 열리면 양보, pointer-events-none. */}
        {!searchOpen && (
          <div
            className={`absolute right-3 top-2 z-20 flex select-none items-center gap-1 rounded-md bg-gray-900/60 py-0.5 pl-2 pr-1 shadow-sm backdrop-blur-sm transition-opacity duration-500 ${zoomBadgeVisible ? 'pointer-events-auto opacity-100' : 'pointer-events-none opacity-0'}`}
            aria-hidden={!zoomBadgeVisible}
            onMouseEnter={holdZoomBadge}
            onMouseLeave={releaseZoomBadge}
          >
            <span className="text-[12px] font-medium tabular-nums text-gray-500">{Math.round(ideTextZoom * 100)}%</span>
            {/* 크롬 줌 버블의 "재설정" 짝 — 100% 가 아닐 때만 활성화. 배지가 떠 있는 동안에만 클릭 가능
                (pointer-events 는 컨테이너에서 일괄 제어)라 본문 클릭/스크롤을 가리지 않는다. */}
            <button
              type="button"
              onClick={() => setIdeTextZoom(1)}
              disabled={ideTextZoom === 1}
              className="rounded px-1.5 py-0.5 text-[12px] font-medium text-gray-300 transition-colors hover:bg-gray-700/70 hover:text-gray-100 disabled:cursor-default disabled:text-gray-600 disabled:hover:bg-transparent"
            >
              {t('ide.zoom.reset')}
            </button>
          </div>
        )}
        {/* §5.5 대화 인-페이지 검색바 — Ctrl+F. 본문(항목별 zoom) 위 chrome 이라 zoom 영향 없음(z-20 > 덮개 z-10). */}
        {searchOpen && (
          <div className="absolute right-3 top-2 z-20 flex items-center gap-1 rounded-md border border-gray-700 bg-gray-900/95 px-2 py-1 shadow-lg backdrop-blur-sm">
            <svg className="h-3.5 w-3.5 flex-shrink-0 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.3-4.3" />
            </svg>
            <input
              ref={searchInputRef}
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') { e.preventDefault(); searchStep(e.shiftKey ? -1 : 1); }
                else if (e.key === 'Escape') { e.preventDefault(); closeSearch(); }
              }}
              placeholder={t('ide.search.placeholder')}
              spellCheck={false}
              className="w-44 bg-transparent text-[12px] text-gray-100 placeholder-gray-500 outline-none"
            />
            <span className="min-w-[40px] text-right text-[12px] tabular-nums text-gray-400">
              {searchQuery.trim() ? `${searchMatches.length ? searchIdx + 1 : 0}/${searchMatches.length}` : ''}
            </span>
            {/* 다음/이전은 mousedown 기본동작(포커스 이동)을 막아 **입력칸이 포커스를 잃지 않게** 한다 —
                브라우저 찾기막대처럼 눌러 가며 계속 타이핑할 수 있어야 한다(클릭 이벤트는 그대로 뜬다). */}
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => searchStep(-1)}
              disabled={searchMatches.length === 0}
              title={t('ide.search.prev')}
              aria-label={t('ide.search.prev')}
              className="flex h-5 w-5 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-700/60 hover:text-gray-100 disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m18 15-6-6-6 6" /></svg>
            </button>
            <button
              type="button"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => searchStep(1)}
              disabled={searchMatches.length === 0}
              title={t('ide.search.next')}
              aria-label={t('ide.search.next')}
              className="flex h-5 w-5 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-700/60 hover:text-gray-100 disabled:opacity-30 disabled:hover:bg-transparent"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
            </button>
            <button
              type="button"
              onClick={closeSearch}
              title={t('ide.search.close')}
              aria-label={t('ide.search.close')}
              className="flex h-5 w-5 items-center justify-center rounded text-gray-400 transition-colors hover:bg-gray-700/60 hover:text-gray-100"
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
            </button>
          </div>
        )}
        {activeSessionId !== null ? (
          /* ── Sub 탭: CLI 스타일 스트림 렌더러 (마크다운 + 접이식 도구) ── */
          <>
            {/* §4 — 작업 신고 카드는 StreamRenderer 안에서 createdAt 기준 인라인 합류(하단 고정 ❌). */}
            {/* StreamRenderer Virtuoso 가 스크롤러를 단독 소유(onScrollerRef 로 상태바·북마크에), key={sessionKey} + restoreState 로 복원.
               §5.3 #12-2 AskUserQuestion 카드는 askRequests 로 리스트 안에. */}
            <StreamRenderer
              key={sessionKey}
              ref={streamRef}
              events={activeStreamEvents}
              commands={commands.filter((c) => c.subAgentId === activeSessionId)}
              // §2.4 — 바닥 "작업 중..." 은 원본 큐 공유 술어로 정한다(표시용 사본이면 승격 탓에 켜지거나 조용한 압축 중 꺼진다).
              sessionBusy={sessionHasWork}
              // §5.5 #17-18 ⑪ — 같은 원본 큐 + 세션 필터에서 나온 "줄만 서 있는가".
              sessionWaiting={sessionWaiting}
              // §2.4 (무응답) — 라이브 1줄 시계의 재료(메인 탭과 같은 값). 보인 줄만 재면 조용한 압축 뒤의
              //   새 턴이 앞 턴 끝부터 잰 "마지막 업데이트 N 전"으로 시작한다.
              sessionActivityAt={sessionLastActivityAt}
              sessionActivityHidden={sessionHiddenTurn}
              // §5.5 #17-10 ⑥-6 — 라이브 1줄이 평소 적는 경과의 시작점(메인 탭과 같은 값).
              sessionTurnStartedAt={sessionTurnStartedAt}
              // §5.5 #17-24 ⑥ — 접는 중이면 라이브 1줄이 `압축 중`(메인 탭과 같은 값).
              sessionCompactingSince={sessionCompactingSince}
              sessionWaitingForAgentsSince={sessionWaitingForAgentsSince}
              // §4 — result 블록 좋아요/싫어요 피드백 컨텍스트(소유 에이전트 + 이 세션 탭).
              agentId={agentId}
              subAgentId={activeSessionId ?? undefined}
              reports={reportCards}
              questions={questionCards}
              reviews={reviewCards}
              lists={listCards}
              askRequests={askCards}
              permission={inlinePermission}
              onScrollerRef={setScrollNode}
              restoreState={restoreStateFor(sessionKey)}
              // §5.5 #17-48 — 내 입력 레일의 눈금 목록.
              onPromptOutline={handlePromptOutline}
            />
          </>
        ) : (
          /* ── Agent 탭(메인): 기존 터미널 라인 + AskUserQuestion 카드. 비어있을 땐 그냥 빈 배경(미니멀) ── */
          <>
            {/* §4 — 터미널 항목과 작업 신고 카드를 시간순으로 합친 mainTimeline(신고 하단 고정 ❌). */}
            {/* 메인 Virtuoso 도 스크롤러를 단독 소유(height:100%). mainTimeline 이 비면 그리지 않는다. */}
            {mainTimeline.length > 0 && (
              <Virtuoso
                key={sessionKey}
                ref={mainVirtuosoRef}
                className="scrollbar-thin"
                style={{ height: '100%' }}
                scrollerRef={setScrollNode}
                // 바닥 추종 집행은 DOM 워치독 단독 — followOutput 을 주지 마라(모델 좌표로 역주행한다).
                // 마지막 줄과 하단 입력부 사이 여백(리스트 일부라 바닥 접착에 포함).
                components={{ Footer: StreamEndGap }}
                // 복원 스냅샷이 있으면(위로 올려둔 세션) 그 위치/측정값으로, 없으면(첫 진입/바닥 추종 세션)
                //   마지막 항목(새 바닥)에서 시작 — 둘은 배타.
                {...(restoreStateFor(sessionKey)
                  ? { restoreStateFrom: restoreStateFor(sessionKey) }
                  : { initialTopMostItemIndex: { index: 'LAST' as const, align: 'end' as const } })}
                data={mainTimeline}
                // 앞쪽 절단 누적 수 — virtuoso 가 공식 shift 경로로 sizeTree 키 재정렬 + scrollTop 보정을 한다.
                firstItemIndex={mainFirstItemIndex}
                computeItemKey={(_i, n) => mainTimelineNodeId(n)}
                // §5.5 #17-55 ⑥ — Sub 탭과 같다: 크기 측정을 그 프레임에 처리해 위로 올릴 때 한 프레임 튀었다 돌아오지 않게.
                skipAnimationFrameInResizeObserver
                itemContent={(_i, n) => {
                  const itemId = mainTimelineNodeId(n);
                  // §5.5 — 놓친 카드 pill 이 관측할 앵커. 카드류(신고/질문/검수/목록/권한)에만 표식.
                  const isCard = n.t === 'report' || n.t === 'question' || n.t === 'review' || n.t === 'list' || n.t === 'permission';
                  return (
                    <div
                      data-stream-item-id={itemId}
                      className="ide-stream"
                      {...readingItemAttrsNoProse(mainTimelineReadingKind(n))}
                      {...(isCard ? { 'data-card-id': itemId } : {})}
                      style={ideTextZoom === 1 ? undefined : { zoom: ideTextZoom }}
                    >
                      <StreamItemBoundary itemId={itemId} data={n.t === 'item' ? n.item : n}>
                      {n.t === 'report'
                        ? <AgentReportCard report={n.report} review={n.review} live={n.live} />
                        : n.t === 'review'
                          ? <AgentReviewCard review={n.review} live={n.live} />
                        : n.t === 'list'
                          ? <AgentListCard list={n.list} live={n.live} />
                        : n.t === 'question'
                          ? <AgentQuestionCard questions={n.questions} live={n.live} />
                        : n.t === 'ask'
                          ? <AskQuestionCard request={n.request} />
                        : n.t === 'permission'
                          ? <PermissionStreamCard permission={n.permission} />
                          : n.item.kind === 'plan'
                            ? <PlanBlock item={n.item} />
                          : n.item.kind === 'group'
                            ? <TerminalGroupLine group={n.item} density={density} />
                            : n.item.kind === 'thinking-live'
                              ? <ThinkingLiveLine label={t(MAIN_LIVE_LABEL_KEY[n.item.mode])} mode={n.item.mode} lastActivityAt={n.item.lastActivityAt} turnStartedAt={n.item.turnStartedAt} hiddenTurn={n.item.hiddenTurn === true} compactingSince={n.item.compactingSince ?? null} waitingForAgentsSince={n.item.waitingForAgentsSince ?? null} />
                              : <TerminalLine entry={n.item} density={density} run={mainSpeechRuns.get(itemId) ?? 'solo'} agentId={agentId} />}
                      </StreamItemBoundary>
                    </div>
                  );
                }}
                // A: 뷰포트 밖 선렌더 버퍼 확대 — 중간 속도 스크롤에서 본문이 미리 준비돼 pop-in 이 줄어든다.
                increaseViewportBy={{ top: 1600, bottom: 2000 }}
                // B(제거): scrollSeek 자리표시자는 스트리밍 중/빠른 스크롤 시 추정 높이≠실제 높이 교체로 화면이
                //   위아래로 떨리던(발발 떨림) 원인 — 항상 실제 본문을 그려 떨림 제거(StreamRenderer 와 동일 조치).
              />
            )}
          </>
        )}

        {/* 진입 정착 덮개(gray-950) — 가릴 본문이 있을 때만 불투명·클릭 차단, 아니면 투명 + pointer-events-none. */}
        <div
          aria-hidden
          className={`absolute inset-0 z-10 bg-gray-950 transition-opacity duration-150 ${
            covering &&
            (activeSessionId === null
              ? mainTimeline.length > 0
              : activeStreamEvents.length > 0 || commands.some((c) => c.subAgentId === activeSessionId))
              ? 'opacity-100'
              : 'pointer-events-none opacity-0'
          }`}
        />

        {/* §5.5 놓친 카드 pill 스택 — 좌하단. 뷰포트에 머물지 못하고 스쳐 지나간/못 본 카드만 쌓인다.
            클릭하면 그 카드 위치로 이동하고 pill 은 사라진다(입력창 위, 우하단 "맨 아래로" 버튼과 안 겹침). */}
        <UnseenCardPills scrollEl={scrollEl} cards={unseenCandidateCards} onJump={scrollToCard} />

        {/* §5.5 #17-48 — 입력 레일 알약(맨 위·이전·입력 점·다음·맨 아래로). "맨 아래로"는 바닥에서 멀면 켜진다(입력이 없으면 그것만).
           key 로 세션마다 새로 세운다(붙든 자리·팝업이 새지 않게). */}
        <PromptRail
          key={`rail:${sessionKey}`}
          prompts={railPrompts}
          probe={railProbe}
          scrollEl={scrollEl}
          onJumpToPrompt={jumpToPrompt}
          onJumpToTop={jumpToListTop}
          onJumpToBottom={jumpToBottom}
          showJumpBottom={showJumpBottom}
        />
        </>)}
      </div>

      {/* 하단 상태바 — §5.5 #17-12 메인 탭에도(밀도 토글이 닿게, 명령 전체). [중지]는 입력창에만. */}
      <StreamStatusBar
        commands={activeSessionId !== null ? commands.filter((c) => c.subAgentId === activeSessionId) : commands}
        scrollRef={scrollRef}
        streamRef={streamRef}
        onJump={releaseFollowForJump}
        // §5.5 #17-12 — "지금 무엇을"(마지막 계획 단계).
        //   메인 탭은 단일 스트림이 아니므로 계획 줄 없이 프롬프트 미리보기를 유지한다.
        events={activeSessionId !== null ? activeStreamEvents : EMPTY_STREAM_EVENTS}
        sessionRunning={streamSessionRunning}
        hasExecutingCommand={sessionExecuting}
        // §5.5 #17-50 — 지도를 보고 있으면 줄 누름 = 대화로 돌아가 그 프롬프트로.
        returnToStream={bubbleOn ? returnFromBubbles : undefined}
        onTargetSession={setStatusBarSessionId}
      />

      {/* Command input — 커스텀 에이전트만 입력 가능(§5.5 #17-29) */}
      {!isReadOnly && (
        <TerminalInput agentId={agentId} activeSessionId={activeSessionId} />
      )}

      {/* Read-only — 훅 버블은 모든 탭에서 관측 전용 */}
      {isReadOnly && (
        <div className="flex h-8 items-center justify-center border-t border-gray-700 bg-gray-900/60">
          <span className="text-[12px] text-gray-600">{t('ide.mainArea.readOnly')}</span>
        </div>
      )}

      <ImageLightboxHost agentId={agentId} activeSessionId={activeSessionId} canAttach={!isReadOnly} />

      {ctxMenu && (
        <IDEContextMenu
          x={ctxMenu.x}
          y={ctxMenu.y}
          items={ctxItems}
          onClose={closeCtxMenu}
        />
      )}
    </div>
  );
});
