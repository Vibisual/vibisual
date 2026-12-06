import { SESSION_TINT, type SessionTextTint, type SessionTintPaint, type SessionTintStyle } from '@vibisual/shared';

/**
 * §5.5 #17-54 — 대화 글자 칠의 순수 산수. 한 칸은 대화 항목 글자의 [start, end) 와 머리·꼬리 글로 산다 —
 * 앞 글자가 바뀌어 위치가 밀려도 같은 글을 다시 찾기 위해서다.
 */

export type TintStyle = SessionTintStyle;
export type TintPaint = SessionTintPaint;

export const CLEAR_PAINT: TintPaint = { color: null, bg: null, underline: false, strike: false };

export interface TintSpan {
  start: number;
  end: number;
  style: TintStyle;
}

export function styleOf(t: TintStyle): TintStyle {
  return {
    ...(t.color ? { color: t.color } : {}),
    ...(t.bg ? { bg: t.bg } : {}),
    ...(t.underline ? { underline: true as const } : {}),
    ...(t.strike ? { strike: true as const } : {}),
  };
}

export function isEmptyStyle(s: TintStyle): boolean {
  return !s.color && !s.bg && !s.underline && !s.strike;
}

export function sameStyle(a: TintStyle, b: TintStyle): boolean {
  return a.color === b.color && a.bg === b.bg && !!a.underline === !!b.underline && !!a.strike === !!b.strike;
}

export function applyPaint(style: TintStyle, paint: TintPaint): TintStyle {
  const color = paint.color === undefined ? style.color : paint.color ?? undefined;
  const bg = paint.bg === undefined ? style.bg : paint.bg ?? undefined;
  const underline = paint.underline === undefined ? style.underline === true : paint.underline;
  const strike = paint.strike === undefined ? style.strike === true : paint.strike;
  return {
    ...(color ? { color } : {}),
    ...(bg ? { bg } : {}),
    ...(underline ? { underline: true as const } : {}),
    ...(strike ? { strike: true as const } : {}),
  };
}

/**
 * 그 항목 글에서 칸의 지금 자리 — 저장 위치의 글이 머리·꼬리와 맞으면 그대로, 아니면 같은 머리·꼬리를 가진 곳 중
 * 저장 위치에 가장 가까운 곳. 못 찾으면 null(칠하지 않되 버리지도 않는다).
 */
export function locateTint(text: string, t: Pick<SessionTextTint, 'start' | 'end' | 'head' | 'tail'>): { start: number; end: number } | null {
  const len = t.end - t.start;
  if (len <= 0 || !t.head) return null;
  const fits = (s: number): boolean => s >= 0 && s + len <= text.length
    && text.startsWith(t.head, s) && text.startsWith(t.tail, s + len - t.tail.length);
  if (fits(t.start)) return { start: t.start, end: t.end };
  let best = -1;
  let bestDist = Infinity;
  for (let i = text.indexOf(t.head); i >= 0; i = text.indexOf(t.head, i + 1)) {
    if (!fits(i)) continue;
    const d = Math.abs(i - t.start);
    if (d < bestDist) { best = i; bestDist = d; }
  }
  return best < 0 ? null : { start: best, end: best + len };
}

/** 지금 글로 칸 하나를 만든다(키 순서는 shared 정화본과 같다 — 왕복 비교가 직렬화본이다). */
export function makeTint(anchorId: string, text: string, start: number, end: number, style: TintStyle): SessionTextTint {
  const edge = Math.min(end - start, SESSION_TINT.EDGE_MAX);
  return {
    anchorId,
    start,
    end,
    head: text.slice(start, start + edge),
    tail: text.slice(end - edge, end),
    ...styleOf(style),
  };
}

/** 그 항목의 칸들을 지금 글 기준 자리로 — 겹치면 앞의 것만(정화와 같은 규칙). */
export function resolveAnchorTints(list: readonly SessionTextTint[], anchorId: string, text: string): { spans: TintSpan[]; lost: SessionTextTint[] } {
  const spans: TintSpan[] = [];
  const lost: SessionTextTint[] = [];
  for (const t of list) {
    if (t.anchorId !== anchorId) continue;
    const at = locateTint(text, t);
    if (!at) { lost.push(t); continue; }
    if (spans.some((s) => at.start < s.end && s.start < at.end)) continue;
    spans.push({ ...at, style: styleOf(t) });
  }
  spans.sort((a, b) => a.start - b.start);
  return { spans, lost };
}

/**
 * [start, end) 에 칠한다 — 그 항목의 기존 칸을 지금 글 기준으로 다시 자리 잡아 경계에서 쪼개고, 서식이 같은 이웃은 합친다.
 * 다른 항목의 칸은 순서 그대로, 지금 글에서 못 찾은 칸은 맨 뒤에 둔다(새 칠과 겹치면 정화가 뒤의 것을 버린다).
 */
export function paintTints(list: readonly SessionTextTint[], anchorId: string, text: string, start: number, end: number, paint: TintPaint): SessionTextTint[] {
  const s0 = Math.max(0, Math.min(start, text.length));
  const e0 = Math.max(0, Math.min(end, text.length));
  if (e0 <= s0) return [...list];
  const { spans, lost } = resolveAnchorTints(list, anchorId, text);
  const cuts = [...new Set([s0, e0, ...spans.flatMap((s) => [s.start, s.end])])].sort((a, b) => a - b);
  const pieces: TintSpan[] = [];
  for (let i = 0; i + 1 < cuts.length; i++) {
    const a = cuts[i]!;
    const b = cuts[i + 1]!;
    const cover = spans.find((s) => s.start <= a && b <= s.end);
    let style: TintStyle = cover ? cover.style : {};
    if (a >= s0 && b <= e0) style = applyPaint(style, paint);
    if (isEmptyStyle(style)) continue;
    const prev = pieces[pieces.length - 1];
    if (prev && prev.end === a && sameStyle(prev.style, style)) prev.end = b;
    else pieces.push({ start: a, end: b, style });
  }
  const others = list.filter((t) => t.anchorId !== anchorId);
  return [...others, ...pieces.map((p) => makeTint(anchorId, text, p.start, p.end, p.style)), ...lost];
}

/** [start, end) 의 모든 글자가 그 서식인가 — 밑줄·취소선을 걸지 걷을지 정한다. */
export function coversAll(list: readonly SessionTextTint[], anchorId: string, text: string, start: number, end: number, prop: 'underline' | 'strike'): boolean {
  if (end <= start) return true;
  let at = start;
  for (const s of resolveAnchorTints(list, anchorId, text).spans) {
    if (!s.style[prop] || s.end <= at) continue;
    if (s.start > at) return false;
    at = s.end;
    if (at >= end) return true;
  }
  return at >= end;
}
