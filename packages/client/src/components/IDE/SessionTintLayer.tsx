import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MEMO_TINTS, tintClass } from '@vibisual/memo';
import { SESSION_TINT, type SessionTextTint, type SessionTintName } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { sketchPaneKey, useSessionSketchUi } from '../../stores/sessionSketchUi.js';
import { useSessionTintUi } from '../../stores/sessionTintUi.js';
import { shortcutLabel } from '../../utils/platform.js';
import { useIDEPaneKey } from './idePane.js';
import { CLEAR_PAINT, coversAll, locateTint, paintTints, styleOf, type TintPaint } from './sessionTint.js';
import { clearTintRanges, itemText, rangeForText, setTintRanges, textOffsetOf, tintHighlightNames } from './textTintHighlights.js';

/**
 * §5.5 #17-54 — 대화 글자 칠: 고른 글자 위 막대(메모 앱과 같은 팔레트) + CSS Custom Highlight 칠하기.
 * 저장은 그림(#17-53)과 같은 꼴 — 낙관 표시 + 잠잠해지면 전량 `PUT /api/session-tints`, 서버 정화본과 같아지면 놓는다.
 */

const EMPTY: readonly SessionTextTint[] = [];
const PUSH_DEBOUNCE_MS = 300;
const ITEM_SELECTOR = '[data-stream-item-id]';
/** 막대를 위에 둘 자리가 이보다 좁으면 아래에 둔다. */
const BAR_ROOM = 44;
/** 막대 가운데를 판 가장자리에서 이만큼 안으로(막대 절반 폭 어림). */
const BAR_EDGE = 120;

interface SessionTintLayerProps {
  agentId: string;
  sessionId: string;
  containerRef: React.RefObject<HTMLElement | null>;
  scroller: HTMLElement | null;
}

interface BarPlace {
  x: number;
  y: number;
  below: boolean;
}

/** 고른 범위가 닿은 대화 항목마다 [start, end) — 항목 밖 경계는 항목 끝으로 접는다. */
interface Piece {
  anchorId: string;
  text: string;
  start: number;
  end: number;
}

function itemElements(scroller: HTMLElement | null): HTMLElement[] {
  return scroller ? Array.from(scroller.querySelectorAll<HTMLElement>(ITEM_SELECTOR)) : [];
}

/** 스크롤러가 사는 창 — 독립 창(#17-6)이면 그 창의 것이다. */
function viewOf(scroller: HTMLElement): (Window & typeof globalThis) | null {
  return scroller.ownerDocument?.defaultView ?? (typeof window === 'undefined' ? null : window);
}

/** 지금 선택이 이 스크롤러 안의 대화 글이면 그 범위. */
function streamSelection(scroller: HTMLElement | null): Range | null {
  if (!scroller) return null;
  const sel = scroller.ownerDocument?.getSelection?.() ?? null;
  if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
  const range = sel.getRangeAt(0);
  if (!scroller.contains(range.commonAncestorContainer)) return null;
  return range;
}

function piecesOf(scroller: HTMLElement | null, range: Range): Piece[] {
  const out: Piece[] = [];
  for (const el of itemElements(scroller)) {
    const anchorId = el.dataset.streamItemId;
    if (!anchorId || !range.intersectsNode(el)) continue;
    const text = itemText(el);
    const start = textOffsetOf(el, range.startContainer, range.startOffset) ?? 0;
    const end = textOffsetOf(el, range.endContainer, range.endOffset) ?? text.length;
    if (end > start) out.push({ anchorId, text, start, end });
  }
  return out;
}

function SessionTintLayerImpl({ agentId, sessionId, containerRef, scroller }: SessionTintLayerProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const paneKey = sketchPaneKey(useIDEPaneKey());
  const drawing = useSessionSketchUi((s) => s.drawing[paneKey] === true);
  const last = useSessionTintUi((s) => s.last);
  const serverTints = useGraphStore((s) => s.subAgents[agentId]?.find((x) => x.id === sessionId)?.tints);

  const [draft, setDraft] = useState<readonly SessionTextTint[] | null>(null);
  const [bar, setBar] = useState<BarPlace | null>(null);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const [notice, setNotice] = useState<'limit' | 'saveFailed' | null>(null);
  const tints = draft ?? serverTints ?? EMPTY;
  const tintsRef = useRef(tints);
  tintsRef.current = tints;
  const scrollerRef = useRef(scroller);
  scrollerRef.current = scroller;
  const drawingRef = useRef(drawing);
  drawingRef.current = drawing;
  const ownerRef = useRef<symbol>(Symbol('tint-layer'));
  const pushedRef = useRef<string | null>(null);
  const writeVersion = useRef(0);
  const pushTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const pendingSend = useRef<(() => void) | null>(null);

  const serverJson = useMemo(() => JSON.stringify(serverTints ?? []), [serverTints]);
  useEffect(() => {
    if (draft === null || pushedRef.current === null) return;
    if (serverJson === pushedRef.current) setDraft(null);
  }, [serverJson, draft]);

  // ── 칠하기 ─────────────────────────────────────────────
  const paintRef = useRef<() => void>(() => {});
  paintRef.current = () => {
    const sc = scrollerRef.current;
    const list = tintsRef.current;
    if (!sc || list.length === 0) { clearTintRanges(ownerRef.current); return; }
    const byAnchor = new Map<string, SessionTextTint[]>();
    for (const tint of list) {
      const group = byAnchor.get(tint.anchorId);
      if (group) group.push(tint);
      else byAnchor.set(tint.anchorId, [tint]);
    }
    const byName = new Map<string, Range[]>();
    for (const el of itemElements(sc)) {
      const id = el.dataset.streamItemId;
      const group = id === undefined ? undefined : byAnchor.get(id);
      if (!group) continue;
      const text = itemText(el);
      const taken: Array<[number, number]> = [];
      for (const tint of group) {
        const at = locateTint(text, tint);
        if (!at || taken.some(([s, e]) => at.start < e && s < at.end)) continue;
        taken.push([at.start, at.end]);
        const range = rangeForText(el, at.start, at.end);
        if (!range) continue;
        for (const name of tintHighlightNames(styleOf(tint))) {
          const ranges = byName.get(name);
          if (ranges) ranges.push(range);
          else byName.set(name, [range]);
        }
      }
    }
    setTintRanges(ownerRef.current, byName);
  };

  const rafRef = useRef<number | null>(null);
  const schedulePaint = useCallback(() => {
    if (rafRef.current !== null) return;
    rafRef.current = requestAnimationFrame(() => {
      rafRef.current = null;
      paintRef.current();
    });
  }, []);

  const hasTints = tints.length > 0;
  // 칠할 것이 있을 때만 목록 DOM 변화(가상화로 항목이 들고 남·스트리밍 글 변화)를 따라 다시 칠한다.
  useEffect(() => {
    if (!hasTints || !scroller) return;
    const mo = new MutationObserver(() => schedulePaint());
    mo.observe(scroller, { childList: true, subtree: true, characterData: true });
    return () => mo.disconnect();
  }, [hasTints, scroller, schedulePaint]);
  useEffect(() => { schedulePaint(); }, [tints, scroller, schedulePaint]);
  useEffect(() => {
    const owner = ownerRef.current;
    return () => {
      if (rafRef.current !== null) cancelAnimationFrame(rafRef.current);
      clearTintRanges(owner);
    };
  }, []);

  // ── 저장 ─────────────────────────────────────────────
  const push = useCallback((next: readonly SessionTextTint[]) => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    const version = ++writeVersion.current;
    const send = (): void => {
      pendingSend.current = null;
      void fetch('/api/session-tints', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, subAgentId: sessionId, tints: next }),
      })
        .then((r) => r.json() as Promise<{ ok?: boolean; tints?: SessionTextTint[] }>)
        .then((data) => {
          if (version !== writeVersion.current) return;
          if (data?.ok && data.tints) {
            pushedRef.current = JSON.stringify(data.tints);
            setNotice((n) => (n === 'saveFailed' ? null : n));
          } else {
            setNotice('saveFailed');
          }
        })
        .catch(() => { if (version === writeVersion.current) setNotice('saveFailed'); });
    };
    pendingSend.current = send;
    pushTimer.current = setTimeout(send, PUSH_DEBOUNCE_MS);
  }, [agentId, sessionId]);

  // 떠날 때 미뤄 둔 저장을 바로 보낸다.
  useEffect(() => () => {
    if (pushTimer.current) clearTimeout(pushTimer.current);
    pendingSend.current?.();
  }, []);

  // ── 막대 자리 ─────────────────────────────────────────
  const evaluateRef = useRef<() => void>(() => {});
  evaluateRef.current = () => {
    const sc = scrollerRef.current;
    const container = containerRef.current;
    const range = drawingRef.current || sc?.ownerDocument?.querySelector('[data-memo-pick-bar]') ? null : streamSelection(sc);
    if (!sc || !container || !range || piecesOf(sc, range).length === 0) {
      setBar(null);
      setPaletteOpen(false);
      return;
    }
    const rect = range.getBoundingClientRect();
    const sRect = sc.getBoundingClientRect();
    if (rect.bottom < sRect.top || rect.top > sRect.bottom) { setBar(null); return; }
    const cRect = container.getBoundingClientRect();
    const half = Math.min(BAR_EDGE, cRect.width / 2);
    const x = Math.round(Math.min(Math.max(rect.left + rect.width / 2 - cRect.left, half), cRect.width - half));
    const top = Math.max(rect.top, sRect.top) - cRect.top;
    const below = top < BAR_ROOM;
    const y = Math.round(below ? Math.min(rect.bottom, sRect.bottom) - cRect.top + 6 : top - 6);
    setBar((prev) => (prev && prev.x === x && prev.y === y && prev.below === below ? prev : { x, y, below }));
  };

  useEffect(() => {
    if (!scroller) return;
    let raf: number | null = null;
    let down = false;
    const schedule = (): void => {
      if (raf !== null) return;
      raf = requestAnimationFrame(() => { raf = null; evaluateRef.current(); });
    };
    // 끄는 동안은 세우지 않는다 — 손을 뗀 뒤 한 번(메모 앱·노션과 같은 손버릇).
    const onDown = (): void => { down = true; setBar(null); setPaletteOpen(false); };
    const onUp = (): void => { if (!down) return; down = false; schedule(); };
    const onSelection = (): void => { if (!down) schedule(); };
    const view = viewOf(scroller);
    const doc = scroller.ownerDocument;
    scroller.addEventListener('pointerdown', onDown);
    view?.addEventListener('pointerup', onUp);
    doc?.addEventListener('selectionchange', onSelection);
    scroller.addEventListener('scroll', schedule, { passive: true });
    return () => {
      scroller.removeEventListener('pointerdown', onDown);
      view?.removeEventListener('pointerup', onUp);
      doc?.removeEventListener('selectionchange', onSelection);
      scroller.removeEventListener('scroll', schedule);
      if (raf !== null) cancelAnimationFrame(raf);
    };
  }, [scroller]);

  useEffect(() => { if (drawing) { setBar(null); setPaletteOpen(false); } }, [drawing]);

  // ── 칠 적용 ───────────────────────────────────────────
  const apply = useCallback((kind: TintPaint | 'underline' | 'strike'): boolean => {
    const range = streamSelection(scrollerRef.current);
    if (!range) return false;
    const pieces = piecesOf(scrollerRef.current, range);
    if (pieces.length === 0) return false;
    let paint: TintPaint;
    if (kind === 'underline' || kind === 'strike') {
      // 고른 글자가 이미 전부 그 서식이면 걷고, 아니면 건다.
      const all = pieces.every((p) => coversAll(tintsRef.current, p.anchorId, p.text, p.start, p.end, kind));
      paint = { [kind]: !all };
    } else {
      paint = kind;
    }
    let next: readonly SessionTextTint[] = tintsRef.current;
    for (const p of pieces) next = paintTints(next, p.anchorId, p.text, p.start, p.end, paint);
    if (next.length > SESSION_TINT.MAX_SEGMENTS) { setNotice('limit'); return false; }
    setNotice((n) => (n === 'limit' ? null : n));
    tintsRef.current = next;
    setDraft(next);
    pushedRef.current = null;
    push(next);
    schedulePaint();
    return true;
  }, [push, schedulePaint]);

  const pickTint = useCallback((paint: TintPaint) => {
    setPaletteOpen(false);
    if (apply(paint) && (paint.color || paint.bg)) useSessionTintUi.getState().setLast(paint);
  }, [apply]);

  // `Ctrl/Cmd+Shift+H` — 고른 대화 글자에 마지막 색을 다시 건다(메모 앱 (F-2) 와 같은 키).
  useEffect(() => {
    if (!scroller) return;
    const onKey = (e: KeyboardEvent): void => {
      if (!(e.ctrlKey || e.metaKey) || !e.shiftKey || e.altKey || e.key.toLowerCase() !== 'h') return;
      if (drawingRef.current || !streamSelection(scrollerRef.current)) return;
      if (!apply(useSessionTintUi.getState().last)) return;
      e.preventDefault();
      e.stopImmediatePropagation();
    };
    const view = viewOf(scroller);
    view?.addEventListener('keydown', onKey, true);
    return () => view?.removeEventListener('keydown', onKey, true);
  }, [scroller, apply]);

  if (!bar) return null;
  return (
    <TintBar
      place={bar}
      last={last}
      paletteOpen={paletteOpen}
      notice={notice}
      onTogglePalette={() => setPaletteOpen((v) => !v)}
      onApplyLast={() => apply(last)}
      onPick={pickTint}
      onUnderline={() => apply('underline')}
      onStrike={() => apply('strike')}
      onClear={() => apply(CLEAR_PAINT)}
      t={t}
    />
  );
}

export const SessionTintLayer = memo(SessionTintLayerImpl);

// ── 막대 ───────────────────────────────────────────────

const ICON = 'h-3.5 w-3.5';
const SVG_PROPS = { viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 2, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true } as const;
const BTN = 'flex h-7 items-center justify-center rounded text-gray-300 transition-colors pointer-coarse:h-9 hover:bg-gray-700/70 hover:text-gray-100';
/** 막대 단추가 선택을 풀지 않게 누름의 기본 동작(초점 이동)을 막는다. */
const keep = (e: { preventDefault: () => void }): void => e.preventDefault();

/** 색 견본 — 메모 앱 `TintSwatch` 와 같은 모양(그 색의 「A」, 배경 색은 그 바탕 위의 「A」). */
function Swatch({ color, bg, className = 'h-4 w-4' }: { color?: SessionTintName | null; bg?: SessionTintName | null; className?: string }): React.JSX.Element {
  return (
    <span aria-hidden="true" className={`inline-flex shrink-0 items-center justify-center rounded border border-gray-600 text-[12px] font-semibold leading-none ${className} ${color ? '' : 'text-gray-200'} ${tintClass({ color: color ?? null, bg: bg ?? null })}`}>
      A
    </span>
  );
}

interface TintBarProps {
  place: BarPlace;
  last: TintPaint;
  paletteOpen: boolean;
  notice: 'limit' | 'saveFailed' | null;
  onTogglePalette: () => void;
  onApplyLast: () => void;
  onPick: (paint: TintPaint) => void;
  onUnderline: () => void;
  onStrike: () => void;
  onClear: () => void;
  t: ReturnType<typeof useTranslation>['t'];
}

function TintBar({ place, last, paletteOpen, notice, onTogglePalette, onApplyLast, onPick, onUnderline, onStrike, onClear, t }: TintBarProps): React.JSX.Element {
  const name = (tint: SessionTintName | null): string => t(tint ? `memo.tint.name.${tint}` : 'memo.tint.default');
  const row = (kind: 'color' | 'bg'): React.JSX.Element => (
    <div role="group" aria-label={t(kind === 'color' ? 'memo.tint.text' : 'memo.tint.bg')} className="grid grid-cols-5 gap-1">
      {[null, ...MEMO_TINTS].map((tint) => {
        const label = t(kind === 'color' ? 'memo.tint.textLabel' : 'memo.tint.bgLabel', { name: name(tint) });
        return (
          <button
            key={tint ?? 'default'}
            type="button"
            title={label}
            aria-label={label}
            onMouseDown={keep}
            onClick={() => onPick(kind === 'color' ? { color: tint } : { bg: tint })}
            className="flex h-7 w-7 items-center justify-center rounded-md hover:bg-gray-800 pointer-coarse:h-9 pointer-coarse:w-9"
          >
            <Swatch {...(kind === 'color' ? { color: tint } : { bg: tint })} className="h-5 w-5" />
          </button>
        );
      })}
    </div>
  );
  return (
    <div
      role="toolbar"
      aria-label={t('ide.tint.bar')}
      data-session-tint-bar=""
      className={`absolute z-20 -translate-x-1/2 ${place.below ? '' : '-translate-y-full'}`}
      // 고른 글자 위(또는 아래) 자리는 그때그때 재는 값이라 인라인으로 둔다.
      style={{ left: place.x, top: place.y }}
      onMouseDown={keep}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center gap-0.5 rounded-lg border border-gray-700 bg-gray-900/95 p-1 shadow-lg shadow-black/40 backdrop-blur-sm">
        <button type="button" onMouseDown={keep} onClick={onApplyLast} className={`${BTN} w-7 rounded-r-none`}
          title={t('ide.tint.applyHint', { shortcut: shortcutLabel('Ctrl+Shift+H') })} aria-label={t('memo.tint.apply')}>
          <Swatch color={last.color ?? null} bg={last.bg ?? null} />
        </button>
        <button type="button" onMouseDown={keep} onClick={onTogglePalette} aria-expanded={paletteOpen}
          className={`${BTN} w-4 rounded-l-none ${paletteOpen ? 'bg-blue-500/15 text-blue-300' : ''}`}
          title={t('memo.tint.open')} aria-label={t('memo.tint.open')}>
          <svg className="h-3 w-3" {...SVG_PROPS}><path d="m6 9 6 6 6-6" /></svg>
        </button>
        <span className="mx-0.5 h-5 w-px bg-gray-700" aria-hidden="true" />
        <button type="button" onMouseDown={keep} onClick={onUnderline} className={`${BTN} w-7`} title={t('ide.tint.underline')} aria-label={t('ide.tint.underline')}>
          <svg className={ICON} {...SVG_PROPS}><path d="M6 4v6a6 6 0 0 0 12 0V4" /><line x1="4" x2="20" y1="20" y2="20" /></svg>
        </button>
        <button type="button" onMouseDown={keep} onClick={onStrike} className={`${BTN} w-7`} title={t('memo.format.strike')} aria-label={t('memo.format.strike')}>
          <svg className={ICON} {...SVG_PROPS}><path d="M16 4H9a3 3 0 0 0-2.83 4" /><path d="M14 12a4 4 0 0 1 0 8H6" /><line x1="4" x2="20" y1="12" y2="12" /></svg>
        </button>
        <button type="button" onMouseDown={keep} onClick={onClear} className={`${BTN} w-7`} title={t('ide.tint.clear')} aria-label={t('ide.tint.clear')}>
          <svg className={ICON} {...SVG_PROPS}><path d="M4 7V4h16v3" /><path d="M5 20h6" /><path d="M13 4 8 20" /><path d="m15 15 5 5" /><path d="m20 15-5 5" /></svg>
        </button>
      </div>
      {paletteOpen && (
        <div className={`absolute left-1/2 w-48 -translate-x-1/2 rounded-xl border border-gray-700 bg-gray-900 p-2 shadow-xl ${place.below ? 'top-full mt-1' : 'bottom-full mb-1'}`}>
          <p className="mb-1 px-0.5 text-xs text-gray-500">{t('memo.tint.text')}</p>
          {row('color')}
          <p className="mb-1 mt-2 px-0.5 text-xs text-gray-500">{t('memo.tint.bg')}</p>
          {row('bg')}
        </div>
      )}
      {notice && (
        <p role="status" className="mt-1 rounded bg-gray-900/95 px-2 py-0.5 text-center text-[12px] text-amber-300">
          {notice === 'limit' ? t('ide.tint.limit') : t('ide.tint.saveFailed')}
        </p>
      )}
    </div>
  );
}
