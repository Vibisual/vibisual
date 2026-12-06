/**
 * §5.5 #17-53 — 세션 그림판. 한 획은 대화 항목(앵커)에 붙고 `SubAgent.sketches` 로 세션과 함께 저장된다.
 * 정화는 서버(저장·복원)와 화면이 같은 함수를 쓴다 — 어긋나면 낙관 표시를 놓는 왕복 비교가 영영 안 맞는다.
 */

/** 획 하나. 좌표는 본문 줌 1 기준 CSS px — x 는 앵커 항목 가운데, y 는 앵커 항목 위끝에서 잰다. */
export interface SessionSketchStroke {
  /** 획 id — 낙관 표시를 위해 화면이 발급한다. */
  id: string;
  /** 붙은 대화 항목(`data-stream-item-id`). `''` = 항목이 하나도 없는 빈 세션의 판. */
  anchorId: string;
  /** 형광펜이면 `'highlighter'`. 펜은 기본값이라 저장하지 않는다. */
  tool?: 'highlighter';
  /** `#RRGGBB` 대문자. */
  color: string;
  /** 굵기(px). */
  width: number;
  /** 정수 평탄 배열 `[x0, y0, x1, y1, …]` — 객체 배열보다 스냅샷이 훨씬 가볍다. */
  points: number[];
}

export const SESSION_SKETCH = {
  MAX_STROKES: 400,
  MAX_POINTS_PER_STROKE: 2000,
  /** 세션 하나의 점 총량 — 스냅샷마다 `subAgents` 에 실리므로 메모 상한과 같은 자릿수(수백 KB)로 묶는다. */
  MAX_TOTAL_POINTS: 20000,
  MAX_COORD: 100000,
  MIN_WIDTH: 1,
  MAX_WIDTH: 32,
  ID_MAX: 80,
  ANCHOR_MAX: 200,
  /** 형광펜 불투명도 — 글 위에 얹어도 글자가 읽힌다. */
  HIGHLIGHTER_ALPHA: 0.35,
  /** 지우개 판정 여유(px) — 획 굵기 절반에 더한다. */
  ERASER_SLOP: 6,
  UNDO_MAX: 50,
} as const;

/** 펜 색 — 어두운 본문(`bg-gray-950`) 위에서 서로 갈리는 여섯. 첫 칸이 기본값. */
export const SESSION_SKETCH_COLORS = ['#EF4444', '#F59E0B', '#22C55E', '#3B82F6', '#A855F7', '#F8FAFC'] as const;
/** 굵기 3단(가늘게·보통·굵게) — 펜과 형광펜이 같은 칸을 쓰되 값이 다르다. 가운데가 기본값. */
export const SESSION_SKETCH_WIDTHS = {
  pen: [2, 4, 8],
  highlighter: [10, 16, 24],
} as const;

const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

function clampInt(v: number, lo: number, hi: number): number {
  return Math.min(hi, Math.max(lo, Math.round(v)));
}

function sanitizeStroke(raw: unknown, pointBudget: number): SessionSketchStroke | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const id = typeof r.id === 'string' ? r.id.trim() : '';
  if (!id || id.length > SESSION_SKETCH.ID_MAX) return null;
  if (typeof r.anchorId !== 'string' || r.anchorId.length > SESSION_SKETCH.ANCHOR_MAX) return null;
  if (typeof r.color !== 'string' || !HEX_COLOR.test(r.color)) return null;
  if (typeof r.width !== 'number' || !Number.isFinite(r.width)) return null;
  if (!Array.isArray(r.points)) return null;
  const cap = Math.min(SESSION_SKETCH.MAX_POINTS_PER_STROKE, pointBudget) * 2;
  const points: number[] = [];
  for (let i = 0; i + 1 < r.points.length && points.length < cap; i += 2) {
    const x = r.points[i];
    const y = r.points[i + 1];
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isFinite(x) || !Number.isFinite(y)) continue;
    points.push(clampInt(x, -SESSION_SKETCH.MAX_COORD, SESSION_SKETCH.MAX_COORD), clampInt(y, -SESSION_SKETCH.MAX_COORD, SESSION_SKETCH.MAX_COORD));
  }
  if (points.length < 2) return null;
  // 키 순서를 고정한다 — 왕복 비교가 JSON 직렬화본이라 순서가 다르면 같은 획도 다르게 읽힌다.
  return {
    id,
    anchorId: r.anchorId,
    ...(r.tool === 'highlighter' ? { tool: 'highlighter' as const } : {}),
    color: r.color.toUpperCase(),
    width: clampInt(r.width, SESSION_SKETCH.MIN_WIDTH, SESSION_SKETCH.MAX_WIDTH),
    points,
  };
}

/**
 * 획 목록 정화 — id 중복 제거 · 획 수/획당 점/전체 점 상한 · 좌표·굵기 범위 · 색 형식.
 * 상한에 닿으면 **앞에서부터** 남긴다(새 획은 뒤에 붙으므로 이미 저장된 그림을 밀어내지 않는다). 두 번 걸러도 결과가 같다.
 */
export function sanitizeSessionSketches(input: unknown): SessionSketchStroke[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: SessionSketchStroke[] = [];
  let total = 0;
  for (const raw of input) {
    if (out.length >= SESSION_SKETCH.MAX_STROKES) break;
    const budget = SESSION_SKETCH.MAX_TOTAL_POINTS - total;
    if (budget <= 0) break;
    const stroke = sanitizeStroke(raw, budget);
    if (!stroke || seen.has(stroke.id)) continue;
    seen.add(stroke.id);
    total += stroke.points.length / 2;
    out.push(stroke);
  }
  return out;
}

/** 목록의 점 총량 — 화면이 상한 전에 새 획을 막는 데 쓴다. */
export function sessionSketchPointCount(strokes: readonly SessionSketchStroke[]): number {
  let n = 0;
  for (const s of strokes) n += s.points.length / 2;
  return n;
}
