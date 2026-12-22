import { memo as reactMemo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SESSION_MEMO, type SessionMemo, type SessionMemoLinkTarget } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { buildTextFieldMenuItems } from '../../hooks/textFieldContextMenu.js';
import { createTextFieldActions, hasSelectionFrom } from '../../hooks/textFieldActions.js';
import { isComposingKeyEvent } from '../../utils/inputComposition.js';
import { shortcutLabel } from '../../utils/platform.js';
import { IDEContextMenu, type ContextMenuItem } from './IDEContextMenu.js';
import { resolveAnchorIdFromSelection } from './bookmarkScroll.js';
import { SessionMemoCard, type MemoSaveWhen, type MemoTextMenuRequest } from './SessionMemoCard.js';
import { useCanvasMemoReturnAvailable } from './useCanvasMemoReturnAvailable.js';
import { CanvasMemoBubble } from './CanvasMemoBubble.js';
import { canvasMemoDestination, postCanvasMemo, type CanvasMemoDestination, type CanvasMemoExit } from './canvasMemoTransfer.js';
import { SessionMemoHistory } from './SessionMemoHistory.js';
import { MEMO_LINK_POPUP_Z } from './MemoLinkBubble.js';
import { MemoLinkFileEditor, MemoLinkUrlEditor } from './MemoLinkEditors.js';
import { MemoLinkIcon } from './memoLinkIcons.js';
import { buildMemoLinkKindItems, buildMemoLinkMenuItems, type MemoLinkKindHandlers } from './memoLinkMenu.js';
import {
  canAddMemoLink,
  linkForMenu,
  newMemoLinkId,
  rangeOverlapsLinks,
  removeMemoLink,
  retargetMemoLink,
  sessionLinkTarget,
  shiftTextRange,
  streamHeadText,
  streamLinkTarget,
  trimLinkRange,
  urlLikeSelection,
  withMemoLink,
  type TextEditHint,
  type TextRange,
} from './memoLinks.js';
import type { MemoLinkHost } from './useMemoLinkHost.js';
import { streamCopyLinkTarget } from './streamCopyOrigin.js';
import {
  activateMemoTab,
  canAddMemo,
  clampMemos,
  closeMemo,
  closedSessionMemos,
  detachMemo,
  memoCards,
  mergeMemos,
  openSessionMemos,
  patchMemo,
  raiseMemo,
  raiseNextUnder,
  restoreMemo,
  spawnMemo,
  spreadOverlappingMemos,
  stackedUnderCounts,
  type MemoBounds,
  type MemoPatch,
} from './sessionMemo.js';

/**
 * §5.5 #17-36 — 스티키 메모 판: 낙관 표시 + 잠잠해지면 전량 `PUT /api/session-memos`. 세션 탭은 `subAgents[].memos`, 메인 탭은 `agentMemos[agentId]`.
 * ⚠ 낙관 표시를 "서버 값이 바뀌면 놓기"로 만들지 마라 — 스냅샷이 16~250ms 마다 새 참조로 와 치던 글자가 되돌아간다. 우리가 올린 값이 됐을 때만 놓고(`pushedRef`), 새 편집이 오면 표식을 지운다.
 * 겹침은 막지 않는다 — 깐 장수 세기·밑장 올리기·[펼치기]가 여기 있다(판 크기를 아는 것이 이 층뿐).
 * ⚠ 카드 핸들러는 정체성 고정(id 인자 + ref) — 새 클로저면 `memo()` 가 헛돌아 24장이 다시 그려진다.
 * ⑫ 링크도 여기 — 대상은 `MemoLinkHost` 에 묻고 같은 저장 길(`apply`)로. 고르기 모드는 한 번에 하나, Esc·[취소]·탭 이동에 풀린다.
 */

/** 타자·드래그가 잠잠해지면 올린다. 매 글자마다 왕복하지 않기 위한 창(ms). */
const PUSH_DEBOUNCE_MS = 400;

const EMPTY_MEMOS: SessionMemo[] = [];

/** 고르기 모드에서 "여기에는 글이 없다"를 띠에 적어 두는 시간(ms) — 그 뒤엔 안내로 돌아온다. */
const PICK_MISS_MS = 1800;

interface SessionMemoLayerProps {
  agentId: string;
  canvas?: { project: string; folderId: string | null; scale: number };
  canvasLinkHost?: (memo: SessionMemo) => MemoLinkHost | null;
  /** 세션 탭이면 그 sub id, 메인 탭이면 null. */
  sessionId: string | null;
  /** 메모가 놓이는 판 — 좌표는 이 요소의 좌상단 기준이다. */
  containerRef: React.RefObject<HTMLDivElement | null>;
  /** 우클릭 메뉴가 넘긴 생성 지점(화면 좌표). 소비하면 `onSpawnConsumed` 로 알린다. */
  spawnAt: { x: number; y: number } | null;
  onSpawnConsumed: () => void;
  /**
   * 우클릭 메뉴의 [겹친 메모 펼치기] 요청 — 값이 바뀔 때 1회 수행하는 **신호**라 내용은 아무 숫자나
   * 상관없다(`spawnAt` 과 같은 규약). 판 크기를 아는 것이 이 층뿐이라 메뉴가 직접 못 한다.
   */
  spreadRequest: number | null;
  onSpreadConsumed: () => void;
  /**
   * ⑫ 링크가 이 화면에 묻는 것·따라가는 길(본문이 내려 준다). 없으면 본문 칸 메뉴는 글자 항목만 선다.
   */
  linkHost?: MemoLinkHost | null;
}

/** 우클릭 메뉴 — 본문 칸 위(글자 항목 + 링크 항목) 또는 링크 상자의 [다시 고르기](종류 목록만). */
type LinkMenuState =
  | ({ kind: 'text'; memoId: string } & MemoTextMenuRequest)
  | { kind: 'repick'; memoId: string; linkId: string; x: number; y: number };

/** 더 묻는 창(웹 주소·파일). `text` 는 연 순간의 본문 — 그사이 본문이 바뀌면 범위를 그만큼 옮긴다. */
interface LinkEditorState {
  kind: 'url' | 'file';
  memoId: string;
  range: TextRange;
  /** 다시 고르기면 그 링크(범위는 두고 가리키는 곳만 바꾼다). */
  linkId?: string;
  text: string;
  initial: string;
  x: number;
  y: number;
}

/** 대화에서 고르는 중. `text` 는 지금 범위가 기준 삼는 본문 — 본문이 바뀌면 범위를 따라 옮긴다. */
interface PickState {
  memoId: string;
  range: TextRange;
  linkId?: string;
  text: string;
}

/** 이 요소가 메모 카드·고르기 띠 안인가 — 고르기 모드의 누름 판정에서 뺀다. */
function insideMemoChrome(node: Node | null): boolean {
  const el = node instanceof Element ? node : node?.parentElement ?? null;
  return !!el?.closest('[data-session-memo], [data-memo-pick-bar]');
}

/** 누름을 그대로 둘 조작 손잡이인가(버튼·입력칸·링크) — 고르기 모드라도 "글이 없다"고 나무라지 않는다. */
function isControl(el: Element): boolean {
  return !!el.closest('button, a, input, textarea, select, [role="button"]');
}

function SessionMemoLayerImpl({
  agentId, sessionId, containerRef, spawnAt, onSpawnConsumed, spreadRequest, onSpreadConsumed, linkHost = null, canvas, canvasLinkHost,
}: SessionMemoLayerProps): React.JSX.Element {
  const { t } = useTranslation();
  const serverMemos = useGraphStore((s) => (
    canvas ? s.canvasMemos[canvas.project] : sessionId
      ? s.subAgents[agentId]?.find((x) => x.id === sessionId)?.memos
      : s.agentMemos[agentId]
  ));

  /** 낙관 표시 — null 이면 서버 값을 그대로 본다. */
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const [cardMenu, setCardMenu] = useState<{ id: string; x: number; y: number } | null>(null);
  const writeVersion = useRef(0);
  const [draft, setDraft] = useState<SessionMemo[] | null>(null);
  /** 마지막으로 서버가 확인해 준 목록의 직렬화본. 이 값과 같아지면 낙관 표시를 놓아준다. */
  const pushedRef = useRef<string | null>(null);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [bounds, setBounds] = useState<MemoBounds>({ w: 0, h: 0 });
  const [autoFocusId, setAutoFocusId] = useState<string | null>(null);

  // ⑫ 링크 — 메뉴·창·고르기 모드.
  const [linkMenu, setLinkMenu] = useState<LinkMenuState | null>(null);
  const returnAvailable = useCanvasMemoReturnAvailable(canvas?.project ?? null, cardMenu?.id ?? linkMenu?.memoId ?? null);
  const [linkEditor, setLinkEditor] = useState<LinkEditorState | null>(null);
  const [pick, setPick] = useState<PickState | null>(null);
  const pickRef = useRef(pick);
  pickRef.current = pick;
  /** 고르기 모드에서 글이 없는 곳을 눌렀나 — 띠의 안내가 잠시 그 사실로 바뀐다. */
  const [pickMiss, setPickMiss] = useState(false);
  // 묶음·세션은 핸들러가 의존성 없이 읽는다(카드 `memo()` 를 살리는 같은 규약).
  const hostRef = useRef(linkHost);
  hostRef.current = linkHost;
  const sessionIdRef = useRef(sessionId);
  sessionIdRef.current = sessionId;

  const memos = draft ?? serverMemos ?? EMPTY_MEMOS;
  const memosRef = useRef(memos);
  memosRef.current = memos;
  const closedMemosRef = useRef(EMPTY_MEMOS);
  const closedMemos = useMemo(() => {
    const next = closedSessionMemos(memos).filter((m) => !canvas || m.canvas?.folderId === canvas.folderId);
    const prev = closedMemosRef.current;
    if (next.length === prev.length && next.every((m, i) => m === prev[i])) return prev;
    closedMemosRef.current = next;
    return next;
  }, [memos, canvas?.folderId]);
  const serverJson = useMemo(() => JSON.stringify(serverMemos ?? []), [serverMemos]);

  // 서버가 우리가 올린 그 값이 되면 낙관 표시를 놓아준다(= 다른 창의 변경도 그때부터 따라간다).
  useEffect(() => {
    if (draft === null || pushedRef.current === null) return;
    if (serverJson === pushedRef.current) setDraft(null);
  }, [serverJson, draft]);

  // 탭을 갈아타면 남은 낙관 표시는 다른 세션 것이다 — 들고 가지 않는다(링크 메뉴·창·고르기 모드도 함께 접는다).
  useEffect(() => {
    setDraft(null);
    pushedRef.current = null;
    setAutoFocusId(null);
    setLinkMenu(null);
    setLinkEditor(null);
    setPick(null);
    setCardMenu(null);
    setSaveFailed(false);
    writeVersion.current++;
    busyRef.current = false; setBusy(false);
  }, [agentId, sessionId, canvas?.project]);

  // 판 크기 추적 — 창을 좁히면 메모를 판 안으로 되돌려 그린다.
  //   ⚠ 값이 같으면 **상태를 갈지 않는다**. contentRect 는 소수라 리사이즈 중 같은 픽셀에서도
  //   새 객체가 나오고, 그때마다 판 전체가 다시 그려진다.
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const put = (w: number, h: number): void => {
      const rw = Math.round(w);
      const rh = Math.round(h);
      setBounds((prev) => (prev.w === rw && prev.h === rh ? prev : { w: rw, h: rh }));
    };
    put(el.clientWidth, el.clientHeight);
    const ro = new ResizeObserver((entries) => {
      const r = entries[0]?.contentRect;
      if (r) put(r.width, r.height);
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [containerRef]);

  useEffect(() => () => { if (pushTimer.current) clearTimeout(pushTimer.current); }, []);

  const push = useCallback((next: SessionMemo[], immediate: boolean) => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const version = ++writeVersion.current;
    const send = (): void => {
      if (canvas) {
        void postCanvasMemo('save', { project: canvas.project, memos: next }).then((saved) => {
          if (version !== writeVersion.current) return;
          setSaveFailed(saved === null);
          if (saved) pushedRef.current = JSON.stringify(saved);
        });
        return;
      }
      void fetch('/api/session-memos', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, subAgentId: sessionId, memos: next }),
      })
        .then((r) => r.json() as Promise<{ ok?: boolean; memos?: SessionMemo[] }>)
        // 서버가 정화한 판본을 기준으로 삼는다 — 우리가 보낸 원본과 한 글자라도 다르면
        //   비교가 영영 안 맞아 낙관 표시를 놓아주지 못한다.
        .then((data) => { if (version === writeVersion.current && data?.memos) pushedRef.current = JSON.stringify(data.memos); })
        .catch(() => { pushedRef.current = null; /* 실패 — 낙관 표시를 계속 들고 있는다 */ });
    };
    if (immediate) send();
    else pushTimer.current = setTimeout(send, PUSH_DEBOUNCE_MS);
  }, [agentId, sessionId, canvas?.project]);

  /** 화면을 먼저 바꾸고(낙관) 저장을 예약한다. `immediate` 면 지금 올린다. */
  const commit = useCallback((next: SessionMemo[], immediate = false) => {
    if (busyRef.current) return;
    memosRef.current = next;
    setDraft(next);
    // 새 편집이 들어왔으므로 직전 확인 표식은 무효 — 한 박자 전 값과 같아진 순간 되감기는 것을 막는다.
    pushedRef.current = null;
    push(next, immediate);
  }, [push]);

  // 화면 편집은 열린 장만 넘긴다. 보관 중인 장은 모든 저장에 함께 실어 지워지지 않게 한다.
  const apply = useCallback((next: SessionMemo[], immediate = false) => {
    commit([...next, ...memosRef.current.filter((m) => m.closedAt !== undefined || (canvas && m.canvas?.folderId !== canvas.folderId))], immediate);
  }, [commit, canvas?.folderId]);

  const cardBounds = useMemo<MemoBounds>(() => canvas
    ? { w: SESSION_MEMO.MAX_COORD, h: SESSION_MEMO.MAX_COORD, unbounded: true, scale: canvas.scale }
    : bounds, [bounds, canvas?.scale, canvas?.project]);
  const shown = useMemo(() => clampMemos(openSessionMemos(memos).filter((m) => !canvas || m.canvas?.folderId === canvas.folderId), cardBounds), [memos, cardBounds, canvas?.folderId]);
  // 핸들러가 의존성 없이 현재 목록을 읽는 창구 — 이것이 카드 `memo()` 를 살린다(위 ⚠ 참고).
  const shownRef = useRef(shown);
  shownRef.current = shown;

  // 우클릭 메뉴가 찍은 지점에 새 메모 한 장.
  useEffect(() => {
    if (!spawnAt) return;
    onSpawnConsumed();
    const el = containerRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const board = { w: el.clientWidth, h: el.clientHeight };
    const cur = shownRef.current;
    if (!canAddMemo(cur)) return;
    const memo = spawnMemo({ x: spawnAt.x - rect.left, y: spawnAt.y - rect.top }, cur, board);
    setAutoFocusId(memo.id);
    apply([...cur, memo], true);
    // 목록을 의존성에 넣으면 스냅샷마다 재실행되어 같은 지점에 여러 장이 생긴다.
    //   생성은 spawnAt 이 바뀌는 순간 1회다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spawnAt]);

  const handlePatch = useCallback((id: string, patch: MemoPatch, when: MemoSaveWhen, editHint?: TextEditHint) => {
    const pending = pickRef.current;
    if (pending?.memoId === id && typeof patch.text === 'string') {
      const moved = shiftTextRange(pending.range, pending.text, patch.text, editHint);
      const next = moved ? { ...pending, range: moved, text: patch.text } : null;
      pickRef.current = next;
      setPick(next);
    }
    apply(patchMemo(shownRef.current, id, patch), when === 'now');
  }, [apply]);

  const handleRaise = useCallback((id: string) => {
    const cur = shownRef.current;
    const next = raiseMemo(cur, id);
    if (next !== cur) apply(next, true);
  }, [apply]);

  /** 겹침 배지 — 이 장이 덮고 있는 것 중 바로 밑장을 위로. 자리는 그대로, 순서만 바뀐다. */
  const handleRaiseUnder = useCallback((id: string) => {
    const cur = shownRef.current;
    const next = raiseNextUnder(cur, id, canvas?.scale);
    if (next !== cur) apply(next, true);
  }, [apply, canvas?.scale]);

  // [겹친 메모 펼치기] — 판 크기를 아는 곳이 여기뿐이라 이 층이 수행한다.
  //   목록을 의존성에 넣지 않는 이유는 생성(spawnAt)과 같다 — 스냅샷마다 재실행되면 안 된다.
  useEffect(() => {
    if (spreadRequest === null) return;
    onSpreadConsumed();
    const el = containerRef.current;
    if (!el) return;
    const cur = shownRef.current;
    const next = spreadOverlappingMemos(cur, { w: el.clientWidth, h: el.clientHeight });
    if (next !== cur) apply(next, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spreadRequest]);

  const underCounts = useMemo(() => stackedUnderCounts(shown, canvas?.scale), [shown, canvas?.scale]);

  /** 합쳐진 것끼리 묶어 **카드 목록**으로 — 화면은 장이 아니라 카드를 그린다. */
  const cards = useMemo(() => memoCards(shown), [shown]);

  const handleActivateTab = useCallback((id: string) => {
    const cur = shownRef.current;
    const next = activateMemoTab(cur, id);
    if (next !== cur) apply(next, true);
  }, [apply]);

  /** 합치기 — 자리는 받는 쪽이 정하므로 판 크기가 필요 없다. */
  const handleMerge = useCallback((dragId: string, targetId: string, wholeCard: boolean) => {
    const cur = shownRef.current;
    const next = mergeMemos(cur, dragId, targetId, wholeCard);
    if (next !== cur) apply(next, true);
  }, [apply]);

  /** 떼어내기 — 놓은 자리를 판 안으로 접어야 하므로 판 크기를 아는 이 층이 한다. */
  const handleDetach = useCallback((id: string, at: { x: number; y: number }) => {
    const el = containerRef.current;
    if (!el) return; // 판을 모르면 어디에 놓을지도 모른다 — 엉뚱한 자리로 떨어뜨리지 않는다.
    const cur = shownRef.current;
    const next = detachMemo(cur, id, at, cardBounds);
    if (next !== cur) apply(next, true);
  }, [apply, containerRef, cardBounds]);

  const handleDelete = useCallback((id: string) => {
    const cur = memosRef.current;
    const next = closeMemo(cur, id);
    if (next === cur) return;
    if (pickRef.current?.memoId === id) {
      pickRef.current = null;
      setPick(null);
    }
    setLinkMenu(null);
    setLinkEditor(null);
    commit(next, true);
  }, [commit]);

  const handleRestore = useCallback((id: string) => {
    const el = containerRef.current;
    if (!el) return;
    const cur = memosRef.current;
    const next = restoreMemo(cur, id, cardBounds);
    if (next === cur) return;
    setAutoFocusId(id);
    commit(next, true);
  }, [commit, containerRef, cardBounds]);

  const findCanvasDestination = useCallback((pointer: { x: number; y: number }, position: { x: number; y: number }, exit?: CanvasMemoExit): CanvasMemoDestination | null => {
    if (canvas) return null;
    const destination = canvasMemoDestination(pointer, position, exit);
    const project = useGraphStore.getState().agentProjects[agentId];
    return destination?.project === project ? destination : null;
  }, [canvas?.project, agentId]);

  const handleCanvasDrop = useCallback((id: string, wholeCard: boolean, pointer: { x: number; y: number }, position: { x: number; y: number }, exit?: CanvasMemoExit): boolean => {
    if (canvas) return false;
    if (busyRef.current) return true;
    const destination = findCanvasDestination(pointer, position, exit);
    if (!destination) return false;
    const moving = shownRef.current.find((m) => m.id === id);
    if (!moving) return false;
    // 좁은 세션에서 화면에 맞춰진 크기도 함께 옮긴다. 다른 장의 저장 크기는 유지한다.
    const transferMemos = memosRef.current.map((m) => {
      if (m.id !== id && !(wholeCard && moving.groupId && m.groupId === moving.groupId)) return m;
      const next = { ...m, w: moving.w, h: moving.h };
      // 탭 한 장의 표시 크기가 서버의 묶음 정화에서 남은 장으로 전파되지 않게 한다.
      if (!wholeCard) { delete next.groupId; delete next.groupActive; }
      return next;
    });
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const version = ++writeVersion.current;
    busyRef.current = true; setBusy(true);
    void postCanvasMemo('move', { agentId, subAgentId: sessionId, memoId: id, wholeCard,
      memos: transferMemos, x: destination.x, y: destination.y, folderId: destination.folderId }).then((remaining) => {
      if (version !== writeVersion.current) return;
      busyRef.current = false; setBusy(false);
      setSaveFailed(remaining === null);
      if (!remaining) return;
      memosRef.current = remaining;
      pushedRef.current = JSON.stringify(remaining);
      setDraft(remaining);
    });
    return true;
  }, [canvas?.project, agentId, sessionId, findCanvasDestination]);

  const handleCardMenu = useCallback((id: string, at: { x: number; y: number }): void => setCardMenu({ id, ...at }), []);
  const canvasAction = useCallback((action: 'return' | 'delete', id: string): void => {
    if (!canvas || busyRef.current) return;
    busyRef.current = true; setBusy(true);
    setCardMenu(null);
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const version = ++writeVersion.current;
    void (async (): Promise<void> => {
      const saved = await postCanvasMemo('save', { project: canvas.project, memos: memosRef.current });
      const next = saved && await postCanvasMemo(action, { project: canvas.project, memoId: id });
      if (version !== writeVersion.current) return;
      busyRef.current = false; setBusy(false);
      setSaveFailed(!next);
      if (next) { memosRef.current = next; pushedRef.current = JSON.stringify(next); setDraft(next); }
    })();
  }, [canvas?.project]);
  const deleteBubble = useCallback((id: string): void => canvasAction('delete', id), [canvasAction]);
  const moveBubble = useCallback((id: string, x: number, y: number): void => {
    commit(patchMemo(memosRef.current, id, { x, y }), true);
  }, [commit]);
  const canvasMenuItems = useCallback((id: string): ContextMenuItem[] => {
    const memo = memosRef.current.find((m) => m.id === id);
    const home = memo?.canvas;
    if (!home) return [];
    const store = useGraphStore.getState();
    const canReturn = returnAvailable ?? (store.agents.some((a) => a.id === home.agentId && !a.trashed)
      && (!home.subAgentId || store.subAgents[home.agentId]?.some((sub) => sub.id === home.subAgentId)));
    return [
      ...(canReturn ? [{ label: t('ide.memo.returnToSession'), onClick: () => canvasAction('return', id) }] : []),
      memo?.closedAt !== undefined
        ? { label: t('ide.memo.deleteForever'), onClick: () => deleteBubble(id) }
        : { label: t('ide.memo.close'), onClick: () => handleDelete(id) },
    ];
  }, [canvasAction, deleteBubble, handleDelete, returnAvailable, t]);

  // ─── ⑫ 링크 ───

  /** 방금 건 링크 끝으로 캐럿을 돌려보낸다(이어 쓸 자리). 상자는 링크 글자를 눌러야 뜬다(§5.5 #17-36 ⑫ⓚ). */
  const focusMemoRange = useCallback((memoId: string, range: TextRange) => {
    requestAnimationFrame(() => {
      const ta = containerRef.current?.querySelector<HTMLTextAreaElement>(`[data-session-memo="${CSS.escape(memoId)}"] textarea`);
      if (!ta) return;
      ta.focus({ preventScroll: true });
      try { ta.setSelectionRange(range.end, range.end); } catch { /* 선택 API 가 없는 칸 — 캐럿은 브라우저에 맡긴다 */ }
    });
  }, [containerRef]);

  /**
   * 링크 걸기·다시 고르기의 **한 문**. `text` 는 범위를 잡은 순간의 본문이다 — 그사이 본문이 바뀌었으면
   * 범위를 그 편집만큼 옮겨서 건다(링크가 글을 따라 움직이는 것과 같은 규칙). 글자가 지워졌으면 걸지 않는다.
   */
  const applyLink = useCallback((memoId: string, range: TextRange, target: SessionMemoLinkTarget, linkId: string | undefined, text: string) => {
    const cur = shownRef.current;
    const memo = cur.find((m) => m.id === memoId);
    if (!memo) return;
    let links: SessionMemo['links'] | null;
    let at: TextRange;
    if (linkId) {
      const existing = memo.links?.find((l) => l.id === linkId);
      if (!existing) return;
      links = retargetMemoLink(memo.links, linkId, target);
      at = existing;
    } else {
      const moved = memo.text === text ? range : shiftTextRange(range, text, memo.text);
      if (!moved) return;
      links = withMemoLink(memo.links, moved, target, newMemoLinkId());
      at = moved;
    }
    if (!links) return;
    apply(patchMemo(cur, memoId, { links }), true);
    focusMemoRange(memoId, at);
  }, [apply, focusMemoRange]);

  const handleTextMenu = useCallback((id: string, req: MemoTextMenuRequest) => {
    setLinkEditor(null);
    setLinkMenu({ kind: 'text', memoId: id, ...req });
  }, []);

  const handleLinkRepick = useCallback((id: string, linkId: string, at: { x: number; y: number }) => {
    setLinkEditor(null);
    setLinkMenu({ kind: 'repick', memoId: id, linkId, x: at.x, y: at.y });
  }, []);

  const handleLinkRemove = useCallback((id: string, linkId: string) => {
    const cur = shownRef.current;
    const memo = cur.find((m) => m.id === id);
    if (!memo?.links?.some((l) => l.id === linkId)) return;
    apply(patchMemo(cur, id, { links: removeMemoLink(memo.links, linkId) }), true);
  }, [apply]);

  /**
   * 링크를 따라간다 — 갈 길은 본문이 안다(`MemoLinkHost.open`). 가고 나면 메모 칸의 초점을 놓는다:
   * 대화로 갔으면 그 자리의 글이 골라져 있는데 캐럿이 메모에 남아 있으면 이어 친 글자가 메모로 간다.
   */
  const handleLinkFollow = useCallback(async (id: string, linkId: string): Promise<boolean> => {
    const memo = shownRef.current.find((m) => m.id === id);
    const host = memo && canvasLinkHost ? canvasLinkHost(memo) : hostRef.current;
    const link = memo?.links?.find((l) => l.id === linkId);
    if (!host || !link) return false;
    let ok = false;
    try {
      ok = await host.open(link.target);
    } catch {
      // 이동 실패도 상자의 기존 실패 표시로 돌린다(네트워크 오류가 미처리 거절로 새지 않게).
      return false;
    }
    if (ok) {
      const active = document.activeElement;
      if (active instanceof HTMLTextAreaElement && active.closest('[data-session-memo]')) active.blur();
    }
    return ok;
  }, [canvasLinkHost]);

  /** ⓘ 붙여넣은 글이 이 에이전트의 대화에서 복사한 글이면 그 자리. 캔버스 메모는 세션 글 위치를 걸지 않는다. */
  const resolvePasteLink = useCallback((pasted: string): SessionMemoLinkTarget | null => (
    canvas || !hostRef.current ? null : streamCopyLinkTarget(agentId, pasted)
  ), [agentId, canvas?.project]);

  const closeLinkMenu = useCallback(() => setLinkMenu(null), []);
  const closeLinkEditor = useCallback(() => setLinkEditor(null), []);
  const cancelPick = useCallback(() => setPick(null), []);

  /** 종류 목록에서 고른 것 — 새로 걸기·다시 고르기가 같은 손잡이를 쓴다(다른 것은 `linkId` 뿐이다). */
  const kindHandlers = useCallback((memo: SessionMemo, range: TextRange, linkId: string | undefined, at: { x: number; y: number }): MemoLinkKindHandlers => {
    const existing = linkId ? memo.links?.find((l) => l.id === linkId)?.target : undefined;
    return {
      pick: () => {
        setPickMiss(false);
        setPick({ memoId: memo.id, range, ...(linkId ? { linkId } : {}), text: memo.text });
      },
      prompt: (entry) => {
        const target = streamLinkTarget(sessionIdRef.current, entry.id, streamHeadText(entry.text));
        if (target) applyLink(memo.id, range, target, linkId, memo.text);
      },
      session: (option) => {
        const target = sessionLinkTarget(option.id, option.label);
        if (target) applyLink(memo.id, range, target, linkId, memo.text);
      },
      file: () => setLinkEditor({
        kind: 'file', memoId: memo.id, range, ...(linkId ? { linkId } : {}), text: memo.text, x: at.x, y: at.y,
        initial: existing?.kind === 'file' ? existing.path : '',
      }),
      url: () => setLinkEditor({
        kind: 'url', memoId: memo.id, range, ...(linkId ? { linkId } : {}), text: memo.text, x: at.x, y: at.y,
        // 다시 고르는 웹 링크면 지금 주소, 아니면 고른 글자가 주소처럼 생겼을 때 그 글자.
        initial: existing?.kind === 'url' ? existing.url : urlLikeSelection(memo.text.slice(range.start, range.end)),
      }),
    };
  }, [applyLink]);

  /** 우클릭 메뉴의 줄들 — 연 순간 한 번 짓는다(내 입력·세션 목록도 그때 한 번 읽는다). */
  const linkMenuItems = useMemo<ContextMenuItem[]>(() => {
    if (!linkMenu) return [];
    const memo = shownRef.current.find((m) => m.id === linkMenu.memoId);
    if (!memo) return [];
    const host = canvasLinkHost ? canvasLinkHost(memo) : hostRef.current;
    const at = { x: linkMenu.x, y: linkMenu.y };
    const kindItems = (range: TextRange, linkId?: string): ContextMenuItem[] => (host
      ? buildMemoLinkKindItems(
        { prompts: host.prompts(), sessions: host.sessions(), formatTime: host.formatTime },
        kindHandlers(memo, range, linkId, at),
        t,
      ).filter((item) => !canvas || item.id !== 'link-kind-stream')
      : []);

    if (linkMenu.kind === 'repick') {
      const link = memo.links?.find((l) => l.id === linkMenu.linkId);
      return link ? kindItems({ start: link.start, end: link.end }, link.id) : [];
    }

    const { el, sel } = linkMenu;
    const textItems = buildTextFieldMenuItems(
      { hasSelection: hasSelectionFrom(sel), readOnly: el.readOnly },
      createTextFieldActions(el, sel),
      t,
    );
    const canvasItems = canvas ? canvasMenuItems(memo.id) : [];
    if (!host) return [...textItems, ...canvasItems];
    const start = sel.start ?? 0;
    const end = sel.end ?? start;
    const link = linkForMenu(memo.links, memo.text, start, end) ?? null;
    const range = link || start === end ? null : trimLinkRange(memo.text, start, end);
    const linkItems = buildMemoLinkMenuItems(
      {
        link,
        range,
        replaces: range ? rangeOverlapsLinks(memo.links, range) : false,
        atLimit: range ? !canAddMemoLink(memo.links, range) : false,
      },
      {
        follow: () => { if (link) void handleLinkFollow(memo.id, link.id); },
        remove: () => { if (link) handleLinkRemove(memo.id, link.id); },
        kinds: link ? kindItems({ start: link.start, end: link.end }, link.id) : range ? kindItems(range) : [],
        followHint: t('ide.memo.link.followHint', { shortcut: shortcutLabel('Ctrl') }),
      },
      t,
    );
    return [...textItems, ...linkItems, ...canvasItems];
  }, [linkMenu, t, kindHandlers, handleLinkFollow, handleLinkRemove, canvas?.project, canvasMenuItems, canvasLinkHost]);

  // 고르기 모드 중에 그 장의 본문이 바뀌면(옆에서 쳤다) 걸릴 범위도 따라 옮긴다 — 점선이 엉뚱한 글자에 남지 않게.
  //   장이 사라졌거나 그 글자가 지워졌으면 모드를 접는다.
  useEffect(() => {
    const p = pickRef.current;
    if (!p) return;
    const memo = shown.find((m) => m.id === p.memoId);
    if (!memo) { setPick(null); return; }
    if (memo.text === p.text) return;
    const moved = shiftTextRange(p.range, p.text, memo.text);
    setPick(moved ? { ...p, range: moved, text: memo.text } : null);
  }, [shown]);

  /**
   * 고르기 모드 — 대화 누름을 가로챈다(끝: 고름·Esc/[취소]·탭 이동). `mouseup` 은 다음 틀에 선택을 읽고(북마크 #17-7 과 같은 항목 id·글),
   * `click` 은 항목 위 본래 동작(경로 열기·접기·완료 확인)을 끊는다. 클릭이 선택 읽기보다 먼저라 그동안 모드는 살아 있다.
   */
  const pickActive = pick !== null;
  useEffect(() => {
    if (!pickActive) return;
    const container = containerRef.current;
    if (!container) return;
    let missTimer: ReturnType<typeof setTimeout> | undefined;
    let finishTimer: ReturnType<typeof setTimeout> | undefined;
    let disposed = false;
    let hoverEl: HTMLElement | null = null;
    let raf = 0;

    const itemOf = (node: Element | null): HTMLElement | null => {
      const item = node?.closest('[data-stream-item-id]');
      return item instanceof HTMLElement && container.contains(item) && !insideMemoChrome(item) ? item : null;
    };
    const setHover = (el: HTMLElement | null): void => {
      if (el === hoverEl) return;
      if (hoverEl) { hoverEl.style.outline = ''; hoverEl.style.outlineOffset = ''; }
      hoverEl = el;
      if (el) { el.style.outline = '1px dashed rgba(56, 189, 248, 0.7)'; el.style.outlineOffset = '2px'; }
    };
    const miss = (): void => {
      setPickMiss(true);
      if (missTimer) clearTimeout(missTimer);
      missTimer = setTimeout(() => setPickMiss(false), PICK_MISS_MS);
    };

    const finish = (clicked: Element, request: PickState): void => {
      if (disposed || pickRef.current !== request) return;
      const sid = sessionIdRef.current;
      const sel = window.getSelection();
      const selected = sel && !sel.isCollapsed ? sel.toString() : '';
      let target: SessionMemoLinkTarget | null = null;
      if (selected.trim() && sel?.anchorNode && container.contains(sel.anchorNode) && !insideMemoChrome(sel.anchorNode)) {
        // 선택의 시작만 이 판에 있다고 다른 판·메모의 글까지 대상에 넣으면 안 된다.
        if (!sel.focusNode || !container.contains(sel.focusNode) || insideMemoChrome(sel.focusNode)) {
          miss();
          return;
        }
        target = streamLinkTarget(sid, resolveAnchorIdFromSelection(), selected);
      } else {
        const item = itemOf(clicked);
        if (item) target = streamLinkTarget(sid, item.getAttribute('data-stream-item-id') ?? undefined, streamHeadText(item.textContent ?? ''));
      }
      if (!target) {
        if (!isControl(clicked)) miss();
        return;
      }
      sel?.removeAllRanges();
      pickRef.current = null;
      setPick(null);
      applyLink(request.memoId, request.range, target, request.linkId, request.text);
    };

    const onMouseUp = (e: MouseEvent): void => {
      if (e.button !== 0) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || !container.contains(el) || insideMemoChrome(el)) return;
      const request = pickRef.current;
      if (!request) return;
      if (finishTimer) clearTimeout(finishTimer);
      finishTimer = setTimeout(() => finish(el, request), 0);
    };
    const onClick = (e: MouseEvent): void => {
      if (!pickRef.current) return;
      const el = e.target instanceof Element ? e.target : null;
      if (!el || !container.contains(el) || insideMemoChrome(el) || !itemOf(el)) return;
      e.preventDefault();
      e.stopPropagation();
    };
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape' || isComposingKeyEvent(e)) return;
      e.preventDefault();
      e.stopPropagation();
      setPick(null);
    };
    const onMove = (e: MouseEvent): void => {
      if (raf) return;
      const el = e.target instanceof Element ? e.target : null;
      raf = requestAnimationFrame(() => {
        raf = 0;
        setHover(itemOf(el));
      });
    };

    document.addEventListener('mouseup', onMouseUp, true);
    document.addEventListener('click', onClick, true);
    window.addEventListener('keydown', onKey, true);
    container.addEventListener('mousemove', onMove, { passive: true });
    return () => {
      disposed = true;
      document.removeEventListener('mouseup', onMouseUp, true);
      document.removeEventListener('click', onClick, true);
      window.removeEventListener('keydown', onKey, true);
      container.removeEventListener('mousemove', onMove);
      if (raf) cancelAnimationFrame(raf);
      if (missTimer) clearTimeout(missTimer);
      if (finishTimer) clearTimeout(finishTimer);
      setHover(null);
    };
  }, [pickActive, containerRef, applyLink]);

  const pickMemoId = pick?.memoId ?? null;
  const pickRange = pick?.range ?? null;

  return (
    // 판 자체는 클릭을 먹지 않는다 — 대화 본문의 스크롤·선택·우클릭이 그대로 통과해야 한다.
    //   층은 대화(기본)와 창 크롬(검색바·줌 배지 z-20, 드롭 덮개 z-30) 사이다 — 메모가 도구를 가리지 않는다.
    <div className="pointer-events-none absolute inset-0 z-[15]" data-session-memo-layer={sessionId ?? 'main'}>
      {cards.map((card) => (
        <SessionMemoCard
          key={card.key}
          memo={card.active}
          interactionDisabled={busy}
          tabs={card.members}
          bounds={cardBounds}
          onCanvasTarget={canvas ? undefined : findCanvasDestination}
          onCanvasDrop={canvas ? undefined : handleCanvasDrop}
          onCardMenu={canvas ? handleCardMenu : undefined}
          zIndex={card.zIndex}
          stackedUnder={underCounts.get(card.active.id) ?? 0}
          autoFocus={card.active.id === autoFocusId}
          onPatch={handlePatch}
          onRaise={handleRaise}
          onRaiseUnder={handleRaiseUnder}
          onDelete={handleDelete}
          closedMemos={canvas ? undefined : closedMemos}
          onRestore={handleRestore}
          restoreDisabled={!canAddMemo(shown)}
          onActivateTab={handleActivateTab}
          onMerge={handleMerge}
          onDetach={handleDetach}
          linkHost={canvasLinkHost ? canvasLinkHost(card.active) : linkHost}
          pickRange={card.active.id === pickMemoId ? pickRange : null}
          onTextMenu={handleTextMenu}
          onLinkFollow={handleLinkFollow}
          onLinkRepick={handleLinkRepick}
          onLinkRemove={handleLinkRemove}
          resolvePasteLink={resolvePasteLink}
        />
      ))}

      {canvas && closedMemos.map((memo) => (
        <CanvasMemoBubble key={memo.id} memo={memo} disabled={busy} scale={canvas.scale} onMove={moveBubble}
          onRestore={handleRestore} onDelete={deleteBubble} onMenu={handleCardMenu} />
      ))}
      {canvas && cardMenu && <IDEContextMenu x={cardMenu.x} y={cardMenu.y} items={canvasMenuItems(cardMenu.id)}
        onClose={() => setCardMenu(null)} zIndex={MEMO_LINK_POPUP_Z} />}
      {saveFailed && <div role="alert" className="pointer-events-auto fixed bottom-4 left-1/2 rounded border border-rose-400 bg-gray-900 px-3 py-2 text-[12px] text-rose-200">
        {t('ide.memo.canvasSaveFailed')}
        <button type="button" className="ml-2 underline" onClick={() => push(memosRef.current, true)}>{t('common.appError.retry')}</button>
        <button type="button" className="ml-2 underline" onClick={() => setSaveFailed(false)}>{t('common.close')}</button>
      </div>}
      {!canvas && cards.length === 0 && closedMemos.length > 0 && (
        <div className="pointer-events-auto absolute right-2 top-2 rounded-md border border-gray-600/60 bg-gray-900/95 px-2 py-1 text-gray-200 shadow-lg" data-memo-history="">
          <SessionMemoHistory closedMemos={closedMemos} onRestore={handleRestore} showLabel />
        </div>
      )}

      {/* ⑫ 고르기 모드 — 판 테두리와 위쪽 안내 띠. 띠만 누름을 받는다(대화는 그대로 스크롤·선택된다). */}
      {pick && (
        <>
          <div className="pointer-events-none absolute inset-1 rounded-md border border-dashed border-sky-400/60" />
          <div
            data-memo-pick-bar=""
            role="status"
            className="pointer-events-auto absolute left-1/2 top-2 flex max-w-[calc(100%-16px)] -translate-x-1/2 items-center gap-2 rounded-full border border-sky-400/40 bg-gray-900/95 py-1 pl-3 pr-1 text-[12px] text-sky-100 shadow-lg shadow-black/40 backdrop-blur-sm"
            // 메모 카드(손이 올라가면 PEEK_Z)보다 위 — 안내가 메모에 덮이면 모드를 빠져나갈 손잡이가 사라진다.
            style={{ zIndex: SESSION_MEMO.PEEK_Z + 1 }}
          >
            <MemoLinkIcon name="pick" />
            <span className={`min-w-0 truncate ${pickMiss ? 'text-amber-200' : ''}`}>
              {pickMiss ? t('ide.memo.link.pickMiss') : t('ide.memo.link.pickHint')}
            </span>
            <kbd className="flex-shrink-0 rounded border border-gray-600 px-1 text-[12px] leading-4 text-gray-400">Esc</kbd>
            <button
              type="button"
              onClick={cancelPick}
              className="flex-shrink-0 rounded-full px-2 py-0.5 text-gray-300 transition-colors hover:bg-white/10"
            >
              {t('common.cancel')}
            </button>
          </div>
        </>
      )}

      {/* ⑫ 본문 칸 우클릭 메뉴 · [다시 고르기] 목록. 포털이라도 리액트 이벤트는 조상(대화 본문)으로 오른다 —
          본문의 글자 메뉴·완료 확인이 같이 돌지 않게 감싼 자리에서 끊는다. */}
      {linkMenu && linkMenuItems.length > 0 && (
        <span
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => { e.preventDefault(); e.stopPropagation(); }}
        >
          <IDEContextMenu
            x={linkMenu.x}
            y={linkMenu.y}
            items={linkMenuItems}
            zIndex={MEMO_LINK_POPUP_Z}
            onClose={closeLinkMenu}
          />
        </span>
      )}

      {linkEditor?.kind === 'url' && (
        <MemoLinkUrlEditor
          x={linkEditor.x}
          y={linkEditor.y}
          initial={linkEditor.initial}
          onApply={(target) => {
            setLinkEditor(null);
            applyLink(linkEditor.memoId, linkEditor.range, target, linkEditor.linkId, linkEditor.text);
          }}
          onClose={closeLinkEditor}
        />
      )}
      {linkEditor?.kind === 'file' && (
        <MemoLinkFileEditor
          x={linkEditor.x}
          y={linkEditor.y}
          rootPath={(canvasLinkHost && memos.find((m) => m.id === linkEditor.memoId)
          ? canvasLinkHost(memos.find((m) => m.id === linkEditor.memoId)!) : linkHost)?.rootPath() ?? null}
          initial={linkEditor.initial}
          onApply={(target) => {
            setLinkEditor(null);
            applyLink(linkEditor.memoId, linkEditor.range, target, linkEditor.linkId, linkEditor.text);
          }}
          onClose={closeLinkEditor}
        />
      )}
    </div>
  );
}

/**
 * IDE 본문은 스트리밍 중 초당 수십 번 다시 그려진다 — 그때마다 이 판까지 따라 그릴 이유가 없다
 * (props 는 탭이 바뀌거나 새 메모를 찍을 때만 바뀐다).
 */
export const SessionMemoLayer = reactMemo(SessionMemoLayerImpl);
