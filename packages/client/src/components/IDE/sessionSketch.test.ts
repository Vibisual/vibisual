import { describe, expect, it } from 'vitest';
import { SESSION_SKETCH, type SessionSketchStroke } from '@vibisual/shared';
import {
  anchorOrigin,
  appendPoint,
  distToSegment,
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
} from './sessionSketch.js';

/** §5.5 #17-53 — 획은 화면이 아니라 대화 항목(가운데·위끝)에 붙는다. 그 산수가 스크롤·줌·앞붙임에 흔들리지 않는지. */

const box = (id: string, top: number, height: number, left = 100, width = 600): SketchAnchorBox => ({ id, left, top, width, height });

describe('앵커 — 획이 붙을 대화 항목', () => {
  const boxes = [box('a', 0, 100), box('b', 100, 50), box('c', 200, 80)];

  it('그 높이를 품은 항목을 고른다', () => {
    expect(pickAnchor(boxes, 120)?.id).toBe('b');
    expect(pickAnchor(boxes, 0)?.id).toBe('a');
  });

  it('항목 사이 틈·목록 밖이면 세로로 가장 가까운 항목', () => {
    expect(pickAnchor(boxes, 160)?.id).toBe('b');
    expect(pickAnchor(boxes, 190)?.id).toBe('c');
    expect(pickAnchor(boxes, 5000)?.id).toBe('c');
    expect(pickAnchor(boxes, -50)?.id).toBe('a');
  });

  it('항목이 없으면 null', () => {
    expect(pickAnchor([], 10)).toBeNull();
  });

  it('기준점은 가로 가운데 · 세로 위끝', () => {
    expect(anchorOrigin(box('a', 40, 100, 100, 600))).toEqual({ x: 400, y: 40 });
  });
});

describe('좌표 변환 — 스크롤·줌에도 같은 자리', () => {
  it('로컬 ↔ 뷰포트 왕복', () => {
    const origin = { x: 400, y: 40 };
    const [x, y] = toLocal({ x: 430, y: 100 }, origin, 1);
    expect([x, y]).toEqual([30, 60]);
    expect(toViewport(x, y, origin, 1)).toEqual({ x: 430, y: 100 });
  });

  it('스크롤로 항목이 위로 올라가도 로컬 좌표는 같은 점을 가리킨다', () => {
    const before = { x: 400, y: 300 };
    const local = toLocal({ x: 420, y: 330 }, before, 1);
    const scrolled = { x: 400, y: 300 - 250 };
    expect(toViewport(local[0], local[1], scrolled, 1)).toEqual({ x: 420, y: 80 });
  });

  it('로컬은 줌 1 기준이라 줌을 바꾸면 그림도 같은 배율로 커진다', () => {
    const origin = { x: 0, y: 0 };
    const local = toLocal({ x: 50, y: 100 }, origin, 2);
    expect(local).toEqual([25, 50]);
    expect(toViewport(local[0], local[1], origin, 1)).toEqual({ x: 25, y: 50 });
    expect(toViewport(local[0], local[1], origin, 1.5)).toEqual({ x: 37.5, y: 75 });
  });

  it('잘못된 줌은 1 로 본다(0 으로 나누지 않는다)', () => {
    expect(toLocal({ x: 10, y: 10 }, { x: 0, y: 0 }, 0)).toEqual([10, 10]);
  });

  it('앵커를 갈아 끼워도 화면의 점은 한 픽셀도 움직이지 않는다', () => {
    const from = { x: 400, y: 100 };
    const to = { x: 400, y: 260 };
    const pts = [0, 0, 10, 200, 20, 220];
    const moved = rebasePoints(pts, from, to, 1);
    for (let i = 0; i < pts.length; i += 2) {
      expect(toViewport(moved[i]!, moved[i + 1]!, to, 1)).toEqual(toViewport(pts[i]!, pts[i + 1]!, from, 1));
    }
    expect(rebasePoints(pts, from, from, 1)).toEqual(pts);
  });
});

describe('점 잇기·세로 가운데', () => {
  it('직전 점과 너무 가까우면 버린다', () => {
    const pts: number[] = [];
    expect(appendPoint(pts, 0, 0, 2)).toBe(true);
    expect(appendPoint(pts, 1, 1, 2)).toBe(false);
    expect(appendPoint(pts, 2, 2, 2)).toBe(true);
    expect(pts).toEqual([0, 0, 2, 2]);
  });

  it('세로 가운데는 최소·최대의 가운데', () => {
    expect(strokeMidY([0, 10, 0, 50, 0, 30])).toBe(30);
    expect(strokeMidY([])).toBe(0);
  });
});

describe('지우개 — 획 단위', () => {
  it('선분까지의 거리', () => {
    expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(distToSegment(-4, 3, 0, 0, 10, 0)).toBe(5);
    expect(distToSegment(1, 1, 0, 0, 0, 0)).toBeCloseTo(Math.SQRT2);
  });

  it('반경 안을 지나는 획만 잡는다(점 하나짜리 획 포함)', () => {
    const line = [0, 0, 100, 0];
    expect(strokeHit(line, 50, 5, 6)).toBe(true);
    expect(strokeHit(line, 50, 7, 6)).toBe(false);
    expect(strokeHit([10, 10], 13, 14, 6)).toBe(true);
    expect(strokeHit([], 0, 0, 6)).toBe(false);
  });

  it('굵은 획일수록 반경이 넓다', () => {
    expect(eraserRadius(8)).toBe(4 + SESSION_SKETCH.ERASER_SLOP);
    expect(eraserRadius(24)).toBeGreaterThan(eraserRadius(2));
  });
});

describe('되돌리기 줄·묶기·id', () => {
  const s = (id: string, anchorId = 'a'): SessionSketchStroke => ({ id, anchorId, color: '#EF4444', width: 4, points: [0, 0] });

  it('상한을 넘으면 가장 오래된 것부터 버린다', () => {
    let stack: (readonly SessionSketchStroke[])[] = [];
    for (let i = 0; i < SESSION_SKETCH.UNDO_MAX + 3; i++) stack = pushUndo(stack, [s(`s${i}`)]);
    expect(stack).toHaveLength(SESSION_SKETCH.UNDO_MAX);
    expect(stack[0]![0]!.id).toBe('s3');
  });

  it('앵커별로 묶는다 — 한 번 칠할 때 앵커 DOM 을 한 번씩만 잰다', () => {
    const groups = groupByAnchor([s('1', 'a'), s('2', 'b'), s('3', 'a')]);
    expect([...groups.keys()]).toEqual(['a', 'b']);
    expect(groups.get('a')!.map((x) => x.id)).toEqual(['1', '3']);
  });

  it('id 는 시각 + 난수 꼬리이고 sanitize 의 길이 상한 안이다', () => {
    const id = newStrokeId(1_700_000_000_000, () => 0.5);
    expect(id).toMatch(/^sk-[0-9a-z]+-[0-9a-z]{4}$/);
    expect(id.length).toBeLessThanOrEqual(SESSION_SKETCH.ID_MAX);
    expect(newStrokeId(1, () => 0.1)).not.toBe(newStrokeId(1, () => 0.2));
  });
});
