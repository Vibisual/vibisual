import { SESSION_SKETCH, type SessionSketchStroke } from '@vibisual/shared';

/**
 * §5.5 #17-53 — 세션 그림판의 순수 산수. 한 획은 대화 항목(앵커)의 가운데·위끝 기준 오프셋(본문 줌 1 기준 px)으로 산다 —
 * 가상 목록이라 화면 좌표·전체 높이 좌표는 과거 앞붙임·밀도 전환·줌에 밀리기 때문이다.
 */

/** 앵커 항목의 화면 상자(뷰포트 px). `id === ''` 은 항목이 없는 빈 판. */
export interface SketchAnchorBox {
  id: string;
  left: number;
  top: number;
  width: number;
  height: number;
}

export interface SketchPoint {
  x: number;
  y: number;
}

/** 앵커의 기준점 — 가로는 가운데(가운데 정렬된 글 칼럼과 함께 움직인다), 세로는 위끝. */
export function anchorOrigin(box: SketchAnchorBox): SketchPoint {
  return { x: box.left + box.width / 2, y: box.top };
}

/**
 * 세로 위치 `y`(뷰포트 px)의 앵커 — 그 y 를 품은 항목, 없으면 세로로 가장 가까운 항목. 상자는 위에서 아래 순서라고 가정하지 않는다.
 */
export function pickAnchor(boxes: readonly SketchAnchorBox[], y: number): SketchAnchorBox | null {
  let best: SketchAnchorBox | null = null;
  let bestDist = Infinity;
  for (const b of boxes) {
    const dist = y < b.top ? b.top - y : y > b.top + b.height ? y - (b.top + b.height) : 0;
    if (dist < bestDist) {
      best = b;
      bestDist = dist;
      if (dist === 0) break;
    }
  }
  return best;
}

/** 뷰포트 점 → 앵커 로컬(줌 1, 정수). */
export function toLocal(p: SketchPoint, origin: SketchPoint, zoom: number): [number, number] {
  const z = zoom > 0 ? zoom : 1;
  return [Math.round((p.x - origin.x) / z), Math.round((p.y - origin.y) / z)];
}

/** 앵커 로컬 점 → 뷰포트 점. */
export function toViewport(x: number, y: number, origin: SketchPoint, zoom: number): SketchPoint {
  const z = zoom > 0 ? zoom : 1;
  return { x: origin.x + x * z, y: origin.y + y * z };
}

/** 직전 점과 `minDist`(로컬 px) 이상 떨어졌을 때만 잇는다. 이었으면 true. */
export function appendPoint(points: number[], x: number, y: number, minDist = 1): boolean {
  const n = points.length;
  if (n >= 2) {
    const dx = x - points[n - 2]!;
    const dy = y - points[n - 1]!;
    if (dx * dx + dy * dy < minDist * minDist) return false;
  }
  points.push(x, y);
  return true;
}

/** 획의 세로 가운데(로컬 y) — 다 그린 획을 붙일 앵커를 고르는 기준. */
export function strokeMidY(points: readonly number[]): number {
  let lo = Infinity;
  let hi = -Infinity;
  for (let i = 1; i < points.length; i += 2) {
    const y = points[i]!;
    if (y < lo) lo = y;
    if (y > hi) hi = y;
  }
  return lo === Infinity ? 0 : (lo + hi) / 2;
}

/** 같은 줌에서 앵커를 갈아 끼운다 — 점이 화면에서 한 픽셀도 움직이지 않게 오프셋만 옮긴다. */
export function rebasePoints(points: readonly number[], from: SketchPoint, to: SketchPoint, zoom: number): number[] {
  const z = zoom > 0 ? zoom : 1;
  const dx = Math.round((from.x - to.x) / z);
  const dy = Math.round((from.y - to.y) / z);
  if (dx === 0 && dy === 0) return [...points];
  const out = new Array<number>(points.length);
  for (let i = 0; i + 1 < points.length; i += 2) {
    out[i] = points[i]! + dx;
    out[i + 1] = points[i + 1]! + dy;
  }
  return out;
}

/** 점 p 와 선분 ab 의 거리. */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const vx = bx - ax;
  const vy = by - ay;
  const len2 = vx * vx + vy * vy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((px - ax) * vx + (py - ay) * vy) / len2));
  const cx = ax + t * vx - px;
  const cy = ay + t * vy - py;
  return Math.sqrt(cx * cx + cy * cy);
}

/** 지우개 판정 — 로컬 좌표의 획이 로컬 점 (px, py) 에서 `radius` 안을 지나는가. 점 하나짜리 획도 잡는다. */
export function strokeHit(points: readonly number[], px: number, py: number, radius: number): boolean {
  if (points.length < 2) return false;
  if (points.length === 2) return Math.hypot(points[0]! - px, points[1]! - py) <= radius;
  for (let i = 0; i + 3 < points.length; i += 2) {
    if (distToSegment(px, py, points[i]!, points[i + 1]!, points[i + 2]!, points[i + 3]!) <= radius) return true;
  }
  return false;
}

/** 지우개 반경(로컬 px) — 굵은 획일수록 잡기 쉽다. */
export function eraserRadius(width: number): number {
  return width / 2 + SESSION_SKETCH.ERASER_SLOP;
}

/** 새 획 id — 시각 + 난수 꼬리(같은 밀리초에 두 획이 나와도 겹치지 않게). */
export function newStrokeId(now: number = Date.now(), rand: () => number = Math.random): string {
  return `sk-${now.toString(36)}-${Math.floor(rand() * 36 ** 4).toString(36).padStart(4, '0')}`;
}

/** 되돌리기 줄 — 바꾸기 직전 목록을 쌓는다. 상한을 넘으면 가장 오래된 것부터 버린다. */
export function pushUndo(stack: readonly (readonly SessionSketchStroke[])[], prev: readonly SessionSketchStroke[]): (readonly SessionSketchStroke[])[] {
  const next = [...stack, prev];
  return next.length > SESSION_SKETCH.UNDO_MAX ? next.slice(next.length - SESSION_SKETCH.UNDO_MAX) : next;
}

/** 획을 앵커별로 묶는다 — 그리기 한 번에 앵커 DOM 을 한 번씩만 잰다. */
export function groupByAnchor(strokes: readonly SessionSketchStroke[]): Map<string, SessionSketchStroke[]> {
  const out = new Map<string, SessionSketchStroke[]>();
  for (const s of strokes) {
    const list = out.get(s.anchorId);
    if (list) list.push(s);
    else out.set(s.anchorId, [s]);
  }
  return out;
}
