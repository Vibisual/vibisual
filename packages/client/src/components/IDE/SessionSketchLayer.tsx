import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  SESSION_SKETCH,
  SESSION_SKETCH_COLORS,
  SESSION_SKETCH_WIDTHS,
  sessionSketchPointCount,
  type SessionSketchStroke,
} from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { sketchPaneKey, useSessionSketchUi, type SketchTool, type SketchWidthStep } from '../../stores/sessionSketchUi.js';
import { isEditableTarget } from '../../hooks/useCommand.js';
import { shortcutLabel } from '../../utils/platform.js';
import { useIDEPaneKey } from './idePane.js';
import { followSessionKey } from './editorFollow.js';
import {
  anchorOrigin,
  appendPoint,
  eraserRadius,
  groupByAnchor,
  newStrokeId,
  pickAnchor,
  pushUndo,
  rebasePoints,
  strokeHit,
  strokeMidY,
  toLocal,
  toViewport,
  type SketchAnchorBox,
  type SketchPoint,
} from './sessionSketch.js';

/**
 * §5.5 #17-53 — 세션 그림판: 대화 위 캔버스 한 장 + 그리기 모드의 도구 막대. 획은 대화 항목에 붙어 스크롤을 따라가고
 * 잠잠해지면 전량 `PUT /api/session-sketches`(낙관 표시는 서버가 정화본과 같아질 때 놓는다 — 메모 #17-36 ⑤ 와 같은 규약).
 */

const EMPTY: readonly SessionSketchStroke[] = [];
const PUSH_DEBOUNCE_MS = 400;
const ITEM_SELECTOR = '[data-stream-item-id]';
/** 점 솎기 간격(로컬 px) — 1px 마다 찍으면 획당 상한에 금방 닿는다. */
const MIN_POINT_GAP = 1.5;

interface SessionSketchLayerProps {
  agentId: string;
  sessionId: string;
  /** 본문 판(ideBodyRef) — 캔버스 위치의 기준. */
  containerRef: React.RefObject<HTMLElement | null>;
  /** 대화 스크롤러(Virtuoso 소유). 빈 세션이면 null. */
  scroller: HTMLElement | null;
}

interface LiveStroke {
  stroke: SessionSketchStroke;
  el: HTMLElement | null;
  origin: SketchPoint;
}

/** 여러 칸(#17-34)이 함께 그리기 모드일 때 단축키를 받을 칸 — 마지막으로 손댄 칸. */
let shortcutOwner: symbol | null = null;

function itemElements(scroller: HTMLElement | null): HTMLElement[] {
  return scroller ? Array.from(scroller.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) : [];
}

function boxOf(id: string, r: DOMRect): SketchAnchorBox {
  return { id, left: r.left, top: r.top, width: r.width, height: r.height };
}

function SessionSketchLayerImpl({ agentId, sessionId, containerRef, scroller }: SessionSketchLayerProps): React.JSX.Element | null {
  const paneKey = sketchPaneKey(useIDEPaneKey());
  const sessionKey = followSessionKey(agentId, sessionId);
  const active = useSessionSketchUi((s) => s.drawing[paneKey] === true);
  const hidden = useSessionSketchUi((s) => s.hidden[sessionKey] === true);
  const tool = useSessionSketchUi((s) => s.tool);
  const color = useSessionSketchUi((s) => s.color);
  const widthStep = useSessionSketchUi((s) => s.widthStep);
  const zoom = useGraphStore((s) => s.ideTextZoom);
  const serverStrokes = useGraphStore((s) => s.subAgents[agentId]?.find((x) => x.id === sessionId)?.sketches);

  const [draft, setDraft] = useState<readonly SessionSketchStroke[] | null>(null);
  const [saveFailed, setSaveFailed] = useState(false);
  const [limitHit, setLimitHit] = useState(false);
  /** 되돌리기 줄은 ref 라 React 가 모른다 — 바뀔 때 이 값을 올려 막대를 다시 그린다. */
  const [, setHistoryTick] = useState(0);
  const strokes = draft ?? serverStrokes ?? EMPTY;

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const tokenRef = useRef<symbol>(Symbol('sketch-layer'));
  /** 화면에 칠할 목록 — 제스처 중에는 React 를 거치지 않고 이것만 바꾼다(지우개). */
  const strokesRef = useRef<readonly SessionSketchStroke[]>(strokes);
  const gestureRef = useRef<'draw' | 'erase' | null>(null);
  if (gestureRef.current === null) strokesRef.current = strokes;
  const liveRef = useRef<LiveStroke | null>(null);
  const eraseStartRef = useRef<readonly SessionSketchStroke[] | null>(null);
  const hoverRef = useRef<SketchPoint | null>(null);
  const undoRef = useRef<(readonly SessionSketchStroke[])[]>([]);
  const redoRef = useRef<(readonly SessionSketchStroke[])[]>([]);
  const pushedRef = useRef<string | null>(null);
  const writeVersion = useRef(0);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingSend = useRef<(() => void) | null>(null);
  const paintVersion = useRef(0);
  const lastSig = useRef('');
  const rafRef = useRef<number | null>(null);
  // 핸들러가 의존성 없이 최신 값을 읽는 창구.
  const zoomRef = useRef(zoom);
  zoomRef.current = zoom;
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const toolRef = useRef<SketchTool>(tool);
  toolRef.current = tool;
  const activeRef = useRef(active);
  activeRef.current = active;
  const scrollerRef = useRef(scroller);
  scrollerRef.current = scroller;

  const serverJson = useMemo(() => JSON.stringify(serverStrokes ?? []), [serverStrokes]);
  useEffect(() => {
    if (draft === null || pushedRef.current === null) return;
    if (serverJson === pushedRef.current) setDraft(null);
  }, [serverJson, draft]);

  // ── 칠하기 ─────────────────────────────────────────────
  const paint = useCallback((): void => {
    const canvas = canvasRef.current;
    const container = containerRef.current;
    if (!canvas || !container) return;
    const sc = scrollerRef.current;
    const cRect = container.getBoundingClientRect();
    // 스크롤러의 보이는 칸(스크롤바 제외)에 정확히 겹친다 — 그리는 중에도 스크롤바를 끌 수 있게.
    let left = 0;
    let top = 0;
    let w = container.clientWidth;
    let h = container.clientHeight;
    if (sc && sc.isConnected) {
      const sRect = sc.getBoundingClientRect();
      left = sRect.left - cRect.left + sc.clientLeft;
      top = sRect.top - cRect.top + sc.clientTop;
      w = sc.clientWidth;
      h = sc.clientHeight;
    }
    const dpr = window.devicePixelRatio || 1;
    const z = zoomRef.current;
    const list = hiddenRef.current ? EMPTY : strokesRef.current;
    const live = liveRef.current;
    const groups = groupByAnchor(live ? [...list, live.stroke] : list);
    const viewLeft = cRect.left + left;
    const viewTop = cRect.top + top;
    const origins = new Map<string, SketchPoint>();
    if (groups.size > 0) {
      if (groups.has('')) origins.set('', { x: viewLeft + w / 2, y: viewTop });
      for (const el of itemElements(sc)) {
        const id = el.dataset.streamItemId;
        if (id === undefined || !groups.has(id) || origins.has(id)) continue;
        origins.set(id, anchorOrigin(boxOf(id, el.getBoundingClientRect())));
      }
    }
    const hover = activeRef.current && toolRef.current === 'eraser' ? hoverRef.current : null;
    let sig = `${dpr}|${Math.round(left)},${Math.round(top)},${w}x${h}|${z}|${paintVersion.current}|${live ? live.stroke.points.length : -1}`;
    for (const [id, o] of origins) sig += `|${id}:${Math.round(o.x * 2)},${Math.round(o.y * 2)}`;
    if (hover) sig += `|h${Math.round(hover.x)},${Math.round(hover.y)}`;
    if (sig === lastSig.current) return;
    lastSig.current = sig;

    const pw = Math.max(1, Math.round(w * dpr));
    const ph = Math.max(1, Math.round(h * dpr));
    if (canvas.width !== pw || canvas.height !== ph) {
      canvas.width = pw;
      canvas.height = ph;
    }
    canvas.style.left = `${left}px`;
    canvas.style.top = `${top}px`;
    canvas.style.width = `${w}px`;
    canvas.style.height = `${h}px`;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, pw, ph);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (const [id, group] of groups) {
      const o = origins.get(id);
      if (!o) continue; // 앵커가 가상화 버퍼 밖 — 화면에도 없다.
      for (const s of group) {
        const pts = s.points;
        ctx.globalAlpha = s.tool === 'highlighter' ? SESSION_SKETCH.HIGHLIGHTER_ALPHA : 1;
        ctx.strokeStyle = s.color;
        ctx.fillStyle = s.color;
        ctx.lineWidth = s.width * z;
        const p0 = toViewport(pts[0]!, pts[1]!, o, z);
        if (pts.length === 2) {
          ctx.beginPath();
          ctx.arc(p0.x - viewLeft, p0.y - viewTop, (s.width * z) / 2, 0, Math.PI * 2);
          ctx.fill();
          continue;
        }
        ctx.beginPath();
        ctx.moveTo(p0.x - viewLeft, p0.y - viewTop);
        for (let i = 2; i + 1 < pts.length; i += 2) {
          const p = toViewport(pts[i]!, pts[i + 1]!, o, z);
          ctx.lineTo(p.x - viewLeft, p.y - viewTop);
        }
        ctx.stroke();
      }
    }
    ctx.globalAlpha = 1;
    if (hover) {
      ctx.beginPath();
      ctx.arc(hover.x - viewLeft, hover.y - viewTop, eraserRadius(SESSION_SKETCH_WIDTHS.pen[1]) * z, 0, Math.PI * 2);
      ctx.lineWidth = 1;
      ctx.strokeStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.stroke();
    }
  }, [containerRef]);

  const schedule = useCallback((force = false): void => {
    if (force) paintVersion.current++;
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      paint();
    });
  }, [paint]);

  const visible = !hidden && strokes.length > 0;
  const mounted = active || visible;

  // 스크롤·크기·목록 DOM 변화를 한 프레임에 하나로 모은다. 칠할 것이 없으면 아무것도 달지 않는다.
  useEffect(() => {
    if (!mounted) return;
    const container = containerRef.current;
    if (!container) return;
    const onScroll = (): void => schedule();
    scroller?.addEventListener('scroll', onScroll, { passive: true });
    const ro = new ResizeObserver(() => schedule());
    ro.observe(container);
    let mo: MutationObserver | null = null;
    if (scroller) {
      ro.observe(scroller);
      const list = scroller.querySelector('[data-testid="virtuoso-item-list"]') ?? scroller.firstElementChild;
      if (list) ro.observe(list);
      mo = new MutationObserver(() => schedule());
      mo.observe(scroller, { childList: true, subtree: true });
    }
    schedule(true);
    return () => {
      scroller?.removeEventListener('scroll', onScroll);
      ro.disconnect();
      mo?.disconnect();
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
      lastSig.current = '';
    };
  }, [mounted, scroller, containerRef, schedule]);

  useEffect(() => { schedule(true); }, [strokes, zoom, hidden, active, tool, schedule]);

  // ── 저장 ─────────────────────────────────────────────
  const push = useCallback((next: readonly SessionSketchStroke[]) => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const version = ++writeVersion.current;
    const send = (): void => {
      pendingSend.current = null;
      void fetch('/api/session-sketches', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, subAgentId: sessionId, strokes: next }),
      })
        .then((r) => r.json() as Promise<{ ok?: boolean; strokes?: SessionSketchStroke[] }>)
        .then((data) => {
          if (version !== writeVersion.current) return;
          if (data?.ok && data.strokes) {
            // 서버 정화본을 기준으로 삼는다 — 보낸 원본과 한 점이라도 다르면 낙관 표시를 영영 못 놓는다.
            pushedRef.current = JSON.stringify(data.strokes);
            setSaveFailed(false);
          } else {
            setSaveFailed(true);
          }
        })
        .catch(() => { if (version === writeVersion.current) setSaveFailed(true); });
    };
    pendingSend.current = send;
    pushTimer.current = setTimeout(send, PUSH_DEBOUNCE_MS);
  }, [agentId, sessionId]);

  // 떠날 때(탭 전환·창 닫기) 미뤄 둔 저장을 지금 보낸다 — 방금 그은 획을 잃지 않게.
  useEffect(() => () => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pendingSend.current?.();
    if (shortcutOwner === tokenRef.current) shortcutOwner = null;
  }, []);

  const commit = useCallback((next: readonly SessionSketchStroke[], prev: readonly SessionSketchStroke[]) => {
    undoRef.current = pushUndo(undoRef.current, prev);
    redoRef.current = [];
    strokesRef.current = next;
    setDraft(next);
    pushedRef.current = null;
    setHistoryTick((n) => n + 1);
    push(next);
  }, [push]);

  const undo = useCallback(() => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current = [...redoRef.current, strokesRef.current];
    strokesRef.current = prev;
    setDraft(prev);
    pushedRef.current = null;
    setLimitHit(false);
    setHistoryTick((n) => n + 1);
    push(prev);
  }, [push]);

  const redo = useCallback(() => {
    const next = redoRef.current.pop();
    if (!next) return;
    undoRef.current = pushUndo(undoRef.current, strokesRef.current);
    strokesRef.current = next;
    setDraft(next);
    pushedRef.current = null;
    setHistoryTick((n) => n + 1);
    push(next);
  }, [push]);

  const clearAll = useCallback(() => {
    if (strokesRef.current.length === 0) return;
    setLimitHit(false);
    commit(EMPTY, strokesRef.current);
  }, [commit]);

  const setDrawing = useSessionSketchUi((s) => s.setDrawing);
  const setHidden = useSessionSketchUi((s) => s.setHidden);
  const finish = useCallback(() => setDrawing(paneKey, false), [setDrawing, paneKey]);

  // ── 입력 ─────────────────────────────────────────────
  /** 그 점(뷰포트)의 앵커 — 항목이 하나도 없으면 판의 위끝 가운데(`''`). */
  const anchorAt = useCallback((y: number): { el: HTMLElement | null; box: SketchAnchorBox } => {
    const els = itemElements(scrollerRef.current);
    const boxes = els.map((el) => boxOf(el.dataset.streamItemId ?? '', el.getBoundingClientRect()));
    const hit = pickAnchor(boxes.filter((b) => b.id !== ''), y);
    if (hit) return { el: els[boxes.indexOf(hit)] ?? null, box: hit };
    const canvas = canvasRef.current;
    const r = canvas?.getBoundingClientRect();
    return { el: null, box: { id: '', left: r?.left ?? 0, top: r?.top ?? 0, width: r?.width ?? 0, height: 0 } };
  }, []);

  const liveOrigin = (live: LiveStroke): SketchPoint => {
    if (live.el && live.el.isConnected) live.origin = anchorOrigin(boxOf(live.stroke.anchorId, live.el.getBoundingClientRect()));
    return live.origin;
  };

  const roomLeft = (): number => SESSION_SKETCH.MAX_TOTAL_POINTS - sessionSketchPointCount(strokesRef.current);

  const startStroke = (p: SketchPoint, widthPx: number, highlighter: boolean): LiveStroke | null => {
    if (strokesRef.current.length >= SESSION_SKETCH.MAX_STROKES || roomLeft() <= 0) {
      setLimitHit(true);
      return null;
    }
    const { el, box } = anchorAt(p.y);
    const origin = anchorOrigin(box);
    const [x, y] = toLocal(p, origin, zoomRef.current);
    return {
      stroke: {
        id: newStrokeId(),
        anchorId: box.id,
        ...(highlighter ? { tool: 'highlighter' as const } : {}),
        color: color.toUpperCase(),
        width: widthPx,
        points: [x, y],
      },
      el,
      origin,
    };
  };

  /** 다 그린 획을 세로 가운데 항목에 다시 붙인다 — 긴 획도 그 몸통이 보이는 동안 그려진다. */
  const settleStroke = (live: LiveStroke): SessionSketchStroke => {
    const origin = liveOrigin(live);
    const z = zoomRef.current;
    const midViewY = origin.y + strokeMidY(live.stroke.points) * z;
    const { box } = anchorAt(midViewY);
    if (box.id === live.stroke.anchorId) return live.stroke;
    return { ...live.stroke, anchorId: box.id, points: rebasePoints(live.stroke.points, origin, anchorOrigin(box), z) };
  };

  const eraseAt = (p: SketchPoint): void => {
    const list = strokesRef.current;
    if (list.length === 0) return;
    const z = zoomRef.current;
    const origins = new Map<string, SketchPoint>();
    const wanted = new Set(list.map((s) => s.anchorId));
    if (wanted.has('')) {
      const r = canvasRef.current?.getBoundingClientRect();
      if (r) origins.set('', { x: r.left + r.width / 2, y: r.top });
    }
    for (const el of itemElements(scrollerRef.current)) {
      const id = el.dataset.streamItemId;
      if (id !== undefined && wanted.has(id) && !origins.has(id)) origins.set(id, anchorOrigin(boxOf(id, el.getBoundingClientRect())));
    }
    const next = list.filter((s) => {
      const o = origins.get(s.anchorId);
      if (!o) return true;
      const [lx, ly] = toLocal(p, o, z);
      return !strokeHit(s.points, lx, ly, eraserRadius(s.width));
    });
    if (next.length !== list.length) {
      strokesRef.current = next;
      schedule(true);
    }
  };

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!active) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    shortcutOwner = tokenRef.current;
    // 그리는 동안은 입력칸 단축키(되돌리기)가 아니라 그림의 단축키가 먹어야 한다.
    if (isEditableTarget(document.activeElement)) (document.activeElement as HTMLElement).blur();
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = { x: e.clientX, y: e.clientY };
    if (tool === 'eraser') {
      gestureRef.current = 'erase';
      eraseStartRef.current = strokesRef.current;
      eraseAt(p);
      return;
    }
    if (hidden) setHidden(sessionKey, false);
    const highlighter = tool === 'highlighter';
    const widthPx = SESSION_SKETCH_WIDTHS[highlighter ? 'highlighter' : 'pen'][widthStep];
    const live = startStroke(p, widthPx, highlighter);
    if (!live) return;
    gestureRef.current = 'draw';
    liveRef.current = live;
    schedule();
  };

  const onPointerMove = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (!active) return;
    const events = typeof e.nativeEvent.getCoalescedEvents === 'function' ? e.nativeEvent.getCoalescedEvents() : [];
    const samples = events.length > 0 ? events : [e.nativeEvent];
    if (tool === 'eraser') {
      const last = samples[samples.length - 1]!;
      hoverRef.current = { x: last.clientX, y: last.clientY };
      if (gestureRef.current === 'erase') for (const ev of samples) eraseAt({ x: ev.clientX, y: ev.clientY });
      schedule();
      return;
    }
    const live = liveRef.current;
    if (gestureRef.current !== 'draw' || !live) return;
    const origin = liveOrigin(live);
    const z = zoomRef.current;
    for (const ev of samples) {
      const pts = live.stroke.points;
      if (pts.length / 2 >= roomLeft()) { setLimitHit(true); break; }
      if (pts.length / 2 >= SESSION_SKETCH.MAX_POINTS_PER_STROKE) {
        // 획당 상한 — 지금 획을 닫고 같은 자리에서 새 획으로 잇는다(손은 끊김을 모른다).
        const done = settleStroke(live);
        const prev = strokesRef.current;
        commit([...prev, done], prev);
        const [lx, ly] = [pts[pts.length - 2]!, pts[pts.length - 1]!];
        const next = startStroke(toViewport(lx, ly, origin, z), live.stroke.width, live.stroke.tool === 'highlighter');
        if (!next) { liveRef.current = null; gestureRef.current = null; break; }
        liveRef.current = next;
        continue;
      }
      const [x, y] = toLocal({ x: ev.clientX, y: ev.clientY }, origin, z);
      appendPoint(pts, x, y, MIN_POINT_GAP / z);
    }
    schedule();
  };

  const endGesture = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (e.currentTarget.hasPointerCapture(e.pointerId)) e.currentTarget.releasePointerCapture(e.pointerId);
    const kind = gestureRef.current;
    gestureRef.current = null;
    if (kind === 'erase') {
      const before = eraseStartRef.current ?? EMPTY;
      eraseStartRef.current = null;
      const after = strokesRef.current;
      if (after.length !== before.length) {
        strokesRef.current = before;
        commit(after, before);
      }
      return;
    }
    const live = liveRef.current;
    liveRef.current = null;
    if (kind !== 'draw' || !live) return;
    const done = settleStroke(live);
    const prev = strokesRef.current;
    commit([...prev, done], prev);
  };

  // 그리는 중의 휠은 대화를 민다 — 캔버스는 스크롤러 밖이라 놔두면 아무 데도 안 간다.
  //   Ctrl/Cmd+휠은 본문 판의 capture 단계가 먼저 가져간다(본문 줌).
  const onWheel = (e: React.WheelEvent<HTMLCanvasElement>): void => {
    const sc = scrollerRef.current;
    if (!active || !sc || e.ctrlKey || e.metaKey) return;
    // 바닥 추종(`followDecision.ts`)은 스크롤러가 받은 휠로 사용자의 뜻을 읽는다 — 그 자리에 먼저 알리지 않으면
    //   스트리밍 중 위로 올려도 바닥으로 끌려 내려간다. 원래 휠은 이미 판 위로 올라갔으므로 다시 올리지 않는다.
    sc.dispatchEvent(new WheelEvent('wheel', { deltaX: e.deltaX, deltaY: e.deltaY, deltaMode: e.deltaMode, shiftKey: e.shiftKey, bubbles: false, cancelable: true }));
    const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? sc.clientHeight : 1;
    sc.scrollBy({ top: e.deltaY * unit, left: e.deltaX * unit });
  };

  // ── 단축키 ───────────────────────────────────────────
  useEffect(() => {
    if (!active) return;
    if (shortcutOwner === null) shortcutOwner = tokenRef.current;
    const onKey = (e: KeyboardEvent): void => {
      if (isEditableTarget(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      if (e.key === 'Escape' && !mod) {
        // 창 닫기 같은 다른 Esc 처리까지 흘러가면 그리기를 끄려다 IDE 가 닫힌다.
        e.preventDefault();
        e.stopImmediatePropagation();
        finish();
        return;
      }
      if (shortcutOwner !== tokenRef.current || !mod || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'z' && !e.shiftKey) undo();
      else if ((key === 'z' && e.shiftKey) || key === 'y') redo();
      else return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [active, finish, undo, redo]);

  // 그리기 모드를 끄면 남은 제스처·지우개 고리를 걷는다.
  useEffect(() => {
    if (active) return;
    hoverRef.current = null;
    liveRef.current = null;
    gestureRef.current = null;
    setLimitHit(false);
  }, [active]);

  if (!mounted) return null;

  const cursor = !active ? '' : tool === 'eraser' ? 'cursor-none' : 'cursor-crosshair';
  return (
    <>
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        data-session-sketch-layer={sessionId}
        className={`absolute left-0 top-0 z-[5] ${active ? `pointer-events-auto touch-none ${cursor}` : 'pointer-events-none'}`}
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={endGesture}
        onPointerCancel={endGesture}
        onPointerLeave={() => { if (hoverRef.current) { hoverRef.current = null; schedule(); } }}
        onWheel={onWheel}
        // 본문 판의 클릭·우클릭 처리(완료 확인·글자 메뉴)가 그리기 동작에 끌려 나오지 않게.
        onClick={(e) => e.stopPropagation()}
        onContextMenu={(e) => { if (active) { e.preventDefault(); e.stopPropagation(); } }}
      />
      {active && (
        <SketchToolbar
          tool={tool}
          color={color}
          widthStep={widthStep}
          hidden={hidden}
          canUndo={undoRef.current.length > 0}
          canRedo={redoRef.current.length > 0}
          canClear={strokes.length > 0}
          limitHit={limitHit}
          saveFailed={saveFailed}
          onTool={useSessionSketchUi.getState().setTool}
          onColor={useSessionSketchUi.getState().setColor}
          onWidth={useSessionSketchUi.getState().setWidthStep}
          onUndo={undo}
          onRedo={redo}
          onClear={clearAll}
          onToggleHidden={() => setHidden(sessionKey, !hidden)}
          onDone={finish}
          onTouch={() => { shortcutOwner = tokenRef.current; }}
        />
      )}
    </>
  );
}

export const SessionSketchLayer = memo(SessionSketchLayerImpl);

const ICON = 'h-3.5 w-3.5';
const SVG_PROPS = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;

function PenIcon(): React.JSX.Element {
  return (
    <svg className={ICON} {...SVG_PROPS}>
      <path d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" />
      <path d="m15 5 4 4" />
    </svg>
  );
}

function HighlighterIcon(): React.JSX.Element {
  return (
    <svg className={ICON} {...SVG_PROPS}>
      <path d="m9 11-6 6v3h9l3-3" />
      <path d="m22 12-4.6 4.6a2 2 0 0 1-2.8 0l-5.2-5.2a2 2 0 0 1 0-2.8L14 4" />
    </svg>
  );
}

function EraserIcon(): React.JSX.Element {
  return (
    <svg className={ICON} {...SVG_PROPS}>
      <path d="M21 21H8a2 2 0 0 1-1.42-.587l-3.994-3.999a2 2 0 0 1 0-2.828l10-10a2 2 0 0 1 2.829 0l5.999 6a2 2 0 0 1 0 2.828L12.834 21" />
      <path d="m5.082 11.09 8.828 8.828" />
    </svg>
  );
}

interface SketchToolbarProps {
  tool: SketchTool;
  color: string;
  widthStep: SketchWidthStep;
  hidden: boolean;
  canUndo: boolean;
  canRedo: boolean;
  canClear: boolean;
  limitHit: boolean;
  saveFailed: boolean;
  onTool: (tool: SketchTool) => void;
  onColor: (color: string) => void;
  onWidth: (step: SketchWidthStep) => void;
  onUndo: () => void;
  onRedo: () => void;
  onClear: () => void;
  onToggleHidden: () => void;
  onDone: () => void;
  onTouch: () => void;
}

const WIDTH_STEPS: readonly SketchWidthStep[] = [0, 1, 2];
const WIDTH_LABEL_KEYS = ['ide.imageAnnotate.width.thin', 'ide.imageAnnotate.width.medium', 'ide.imageAnnotate.width.thick'] as const;
const WIDTH_DOT = ['h-1 w-1', 'h-1.5 w-1.5', 'h-2.5 w-2.5'] as const;

function SketchToolbar(p: SketchToolbarProps): React.JSX.Element {
  const { t } = useTranslation();
  const btn = (on: boolean): string => `flex h-7 w-7 items-center justify-center rounded transition-colors pointer-coarse:h-9 pointer-coarse:w-9 disabled:cursor-default disabled:opacity-30 ${
    on ? 'bg-gray-700 text-gray-100' : 'text-gray-400 hover:bg-gray-700/70 hover:text-gray-100 disabled:hover:bg-transparent'
  }`;
  const sep = <span className="mx-0.5 h-5 w-px bg-gray-700" aria-hidden="true" />;
  const tools: ReadonlyArray<{ id: SketchTool; label: string; icon: React.JSX.Element }> = [
    { id: 'pen', label: t('ide.imageAnnotate.tool.pen'), icon: <PenIcon /> },
    { id: 'highlighter', label: t('ide.imageAnnotate.tool.highlight'), icon: <HighlighterIcon /> },
    { id: 'eraser', label: t('ide.sketch.eraser'), icon: <EraserIcon /> },
  ];
  return (
    <div
      role="toolbar"
      aria-label={t('ide.sketch.toolbar')}
      data-session-sketch-toolbar=""
      className="absolute left-1/2 top-2 z-20 flex max-w-[calc(100%-1rem)] -translate-x-1/2 flex-wrap items-center justify-center gap-0.5 rounded-lg border border-gray-700 bg-gray-900/90 p-1 shadow-lg shadow-black/40 backdrop-blur-sm"
      onPointerDown={p.onTouch}
      onClick={(e) => e.stopPropagation()}
    >
      {tools.map((tool) => (
        <button key={tool.id} type="button" aria-pressed={p.tool === tool.id} title={tool.label} aria-label={tool.label} className={btn(p.tool === tool.id)} onClick={() => p.onTool(tool.id)}>
          {tool.icon}
        </button>
      ))}
      {sep}
      <div role="group" aria-label={t('ide.imageAnnotate.color')} className="flex items-center gap-0.5">
        {SESSION_SKETCH_COLORS.map((c) => {
          const on = p.tool !== 'eraser' && p.color.toUpperCase() === c;
          return (
            <button
              key={c}
              type="button"
              aria-pressed={on}
              aria-label={t('ide.sketch.colorSwatch', { hex: c })}
              title={c}
              onClick={() => p.onColor(c)}
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors pointer-coarse:h-9 pointer-coarse:w-9 ${on ? 'bg-gray-700' : 'hover:bg-gray-700/70'}`}
            >
              <span
                className={`h-3.5 w-3.5 rounded-full ring-1 ${on ? 'ring-2 ring-white/90' : 'ring-white/25'}`}
                // 팔레트 값 그대로 칠한다(색 칸 자체가 내용이다).
                style={{ backgroundColor: c }}
              />
            </button>
          );
        })}
      </div>
      {sep}
      <div role="group" className="flex items-center gap-0.5">
        {WIDTH_STEPS.map((step) => (
          <button
            key={step}
            type="button"
            aria-pressed={p.widthStep === step}
            title={t(WIDTH_LABEL_KEYS[step])}
            aria-label={t(WIDTH_LABEL_KEYS[step])}
            disabled={p.tool === 'eraser'}
            onClick={() => p.onWidth(step)}
            className={btn(p.widthStep === step && p.tool !== 'eraser')}
          >
            <span className={`${WIDTH_DOT[step]} rounded-full bg-current`} />
          </button>
        ))}
      </div>
      {sep}
      <button type="button" disabled={!p.canUndo} onClick={p.onUndo} className={btn(false)}
        title={t('ide.imageAnnotate.undo', { shortcut: shortcutLabel('Ctrl+Z') })} aria-label={t('ide.imageAnnotate.undo', { shortcut: shortcutLabel('Ctrl+Z') })}>
        <svg className={ICON} {...SVG_PROPS}><path d="M9 14 4 9l5-5" /><path d="M4 9h10.5a5.5 5.5 0 0 1 5.5 5.5a5.5 5.5 0 0 1-5.5 5.5H11" /></svg>
      </button>
      <button type="button" disabled={!p.canRedo} onClick={p.onRedo} className={btn(false)}
        title={t('ide.imageAnnotate.redo', { shortcut: shortcutLabel('Ctrl+Shift+Z') })} aria-label={t('ide.imageAnnotate.redo', { shortcut: shortcutLabel('Ctrl+Shift+Z') })}>
        <svg className={ICON} {...SVG_PROPS}><path d="m15 14 5-5-5-5" /><path d="M20 9H9.5A5.5 5.5 0 0 0 4 14.5A5.5 5.5 0 0 0 9.5 20H13" /></svg>
      </button>
      <button type="button" aria-pressed={p.hidden} onClick={p.onToggleHidden} className={btn(p.hidden)}
        title={p.hidden ? t('ide.sketch.show') : t('ide.sketch.hide')} aria-label={p.hidden ? t('ide.sketch.show') : t('ide.sketch.hide')}>
        {p.hidden ? (
          <svg className={ICON} {...SVG_PROPS}>
            <path d="M10.733 5.076a10.744 10.744 0 0 1 11.205 6.575 1 1 0 0 1 0 .696 10.747 10.747 0 0 1-1.444 2.49" />
            <path d="M14.084 14.158a3 3 0 0 1-4.242-4.242" />
            <path d="M17.479 17.499a10.75 10.75 0 0 1-15.417-5.151 1 1 0 0 1 0-.696 10.75 10.75 0 0 1 4.446-5.143" />
            <path d="m2 2 20 20" />
          </svg>
        ) : (
          <svg className={ICON} {...SVG_PROPS}>
            <path d="M2.062 12.348a1 1 0 0 1 0-.696 10.75 10.75 0 0 1 19.876 0 1 1 0 0 1 0 .696 10.75 10.75 0 0 1-19.876 0" />
            <circle cx="12" cy="12" r="3" />
          </svg>
        )}
      </button>
      <button type="button" disabled={!p.canClear} onClick={p.onClear} className={btn(false)} title={t('ide.sketch.clear')} aria-label={t('ide.sketch.clear')}>
        <svg className={ICON} {...SVG_PROPS}><path d="M3 6h18" /><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6" /><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2" /></svg>
      </button>
      {sep}
      <button type="button" onClick={p.onDone}
        className="flex h-7 items-center gap-1 rounded px-2 text-[12px] font-medium text-blue-300 transition-colors pointer-coarse:h-9 hover:bg-blue-500/15"
        title={t('ide.sketch.done', { shortcut: shortcutLabel('Esc') })}>
        <svg className={ICON} {...SVG_PROPS}><path d="M20 6 9 17l-5-5" /></svg>
        {t('ide.sketch.doneLabel')}
      </button>
      {(p.limitHit || p.saveFailed) && (
        <p role="status" className="w-full px-1 pt-0.5 text-center text-[12px] text-amber-300">
          {p.limitHit ? t('ide.sketch.limit') : t('ide.sketch.saveFailed')}
        </p>
      )}
    </div>
  );
}
