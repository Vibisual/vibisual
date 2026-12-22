import type { MoveItem, Point } from '../../stores/canvasHistoryOps.js';

/**
 * §5.4 #44 (C)(I) — 끌기 한 번을 기록 하나로 만들고, 되돌릴 때 위성을 데리고 가는 계산(순수).
 */

/** 이보다 적게 움직인 것은 제자리에 놓은 것이다(확대 배율의 소수 오차). */
const SETTLED_PX = 0.5;

interface Placed { readonly id: string; readonly position: Point }
interface PlacedBox extends Point { readonly id: string }

/** 끌기를 시작한 순간의 자리. 손에 잡힌 것 말고도 함께 갈 수 있어(무리·상자의 자식) 통째로 찍는다. */
export interface MoveOrigin {
  readonly project: string;
  readonly view: string;
  readonly bubbles: ReadonlyMap<string, Point>;
  readonly boxes: ReadonlyMap<string, Point>;
}

export function moveOrigin(project: string, view: string, nodes: readonly Placed[], boxes: readonly PlacedBox[]): MoveOrigin {
  return {
    project,
    view,
    bubbles: new Map(nodes.map((n) => [n.id, { x: n.position.x, y: n.position.y }])),
    boxes: new Map(boxes.map((b) => [b.id, { x: b.x, y: b.y }])),
  };
}

/** 이 끌기가 옮긴 것의 id — 잡은 것 · 함께 고른 것 · 연결 무리 · 상자의 자식. 물리가 밀어낸 이웃은 들지 않는다. */
export function draggedIds(
  node: { readonly id: string },
  dragged: readonly { readonly id: string }[] | undefined,
  ...groups: (ReadonlyMap<string, unknown> | undefined)[]
): Set<string> {
  const ids = new Set<string>([node.id, ...(dragged ?? []).map((n) => n.id)]);
  for (const group of groups) for (const id of group?.keys() ?? []) ids.add(id);
  return ids;
}

/** 시작 자리와 놓은 자리의 차이. 그사이 없어진 것과 제자리인 것은 빠진다. */
export function movesSince(origin: MoveOrigin, ids: Iterable<string>, nodes: readonly Placed[], boxes: readonly PlacedBox[]): MoveItem[] {
  const now = moveOrigin(origin.project, origin.view, nodes, boxes);
  const moves: MoveItem[] = [];
  for (const id of ids) {
    const on = origin.bubbles.has(id) ? 'bubble' : 'box';
    const from = (on === 'bubble' ? origin.bubbles : origin.boxes).get(id);
    const to = (on === 'bubble' ? now.bubbles : now.boxes).get(id);
    if (!from || !to || Math.hypot(to.x - from.x, to.y - from.y) < SETTLED_PX) continue;
    moves.push({ id, on, from, to });
  }
  return moves;
}

/** 정리(#33)가 옮긴 것 — 출발·도착 자리표를 기록 모양으로. */
export function movesBetween(from: ReadonlyMap<string, Point>, to: ReadonlyMap<string, Point>): MoveItem[] {
  return [...to].flatMap(([id, seat]) => {
    const start = from.get(id);
    return start ? [{ id, on: 'bubble' as const, from: { ...start }, to: { ...seat } }] : [];
  });
}

/**
 * 버블을 `targets` 로 옮길 때 함께 옮길 위성까지 더한 자리표 — 위성은 가장 가까운 옮겨지는 조상만큼 따라간다.
 * 스스로 옮겨지는 위성은 제자리가 우선이다.
 */
export function withFollowers(
  targets: ReadonlyMap<string, Point>,
  parentOf: ReadonlyMap<string, string>,
  positions: ReadonlyMap<string, Point>,
): Map<string, Point> {
  const out = new Map(targets);
  for (const id of parentOf.keys()) {
    const at = positions.get(id);
    if (!at || targets.has(id)) continue;
    const seen = new Set<string>([id]);
    let parent = parentOf.get(id);
    while (parent !== undefined && !targets.has(parent) && !seen.has(parent)) { seen.add(parent); parent = parentOf.get(parent); }
    const target = parent === undefined ? undefined : targets.get(parent);
    const start = parent === undefined ? undefined : positions.get(parent);
    if (target && start) out.set(id, { x: at.x + target.x - start.x, y: at.y + target.y - start.y });
  }
  return out;
}
