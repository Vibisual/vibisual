/**
 * §5.5 #17-54 — 대화 글자 칠. 고른 글자에 건 색·밑줄·취소선을 `SubAgent.tints` 로 세션과 함께 저장한다.
 * 정화는 서버(저장·복원)와 화면이 같은 함수를 쓴다 — 어긋나면 낙관 표시를 놓는 왕복 비교가 영영 안 맞는다.
 */

/** 색 이름 — 메모 앱 `MEMO_TINTS` 와 글자까지 같아야 한다(shared 는 memo 를 가져올 수 없어 시험이 짝을 지킨다). */
export const SESSION_TINT_NAMES = ['gray', 'brown', 'orange', 'yellow', 'green', 'blue', 'purple', 'pink', 'red'] as const;
export type SessionTintName = typeof SESSION_TINT_NAMES[number];

/** 칠 한 칸 — 대화 항목 하나 안의 [start, end) 글자. */
export interface SessionTextTint {
  /** 그 대화 항목(`data-stream-item-id`). */
  anchorId: string;
  /** 항목 글자(텍스트 노드를 이은 것) 기준 위치. */
  start: number;
  end: number;
  /** 칠한 글의 앞·뒤 최대 `SESSION_TINT.EDGE_MAX` 자 — 앞 글자가 바뀌어 위치가 밀려도 같은 글을 다시 찾는다. */
  head: string;
  tail: string;
  color?: SessionTintName;
  bg?: SessionTintName;
  underline?: true;
  strike?: true;
}

/** 한 칸의 서식. */
export interface SessionTintStyle {
  color?: SessionTintName;
  bg?: SessionTintName;
  underline?: true;
  strike?: true;
}

/** 칠할 것만 적는다 — undefined 는 그대로, null/false 는 걷는다(메모 앱 `TintPaint` 와 같은 뜻). */
export interface SessionTintPaint {
  color?: SessionTintName | null;
  bg?: SessionTintName | null;
  underline?: boolean;
  strike?: boolean;
}

export const SESSION_TINT = {
  MAX_SEGMENTS: 1000,
  EDGE_MAX: 48,
  MAX_OFFSET: 5_000_000,
  ANCHOR_MAX: 200,
} as const;

export function isSessionTintName(value: unknown): value is SessionTintName {
  return typeof value === 'string' && (SESSION_TINT_NAMES as readonly string[]).includes(value);
}

function sanitizeTint(raw: unknown): SessionTextTint | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.anchorId !== 'string' || !r.anchorId || r.anchorId.length > SESSION_TINT.ANCHOR_MAX) return null;
  const { start, end } = r;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if ((start as number) < 0 || (end as number) <= (start as number) || (end as number) > SESSION_TINT.MAX_OFFSET) return null;
  const len = (end as number) - (start as number);
  if (typeof r.head !== 'string' || typeof r.tail !== 'string') return null;
  if (r.head.length === 0 || r.head.length > Math.min(len, SESSION_TINT.EDGE_MAX)) return null;
  if (r.tail.length === 0 || r.tail.length > Math.min(len, SESSION_TINT.EDGE_MAX)) return null;
  const color = isSessionTintName(r.color) ? r.color : undefined;
  const bg = isSessionTintName(r.bg) ? r.bg : undefined;
  const underline = r.underline === true;
  const strike = r.strike === true;
  if (!color && !bg && !underline && !strike) return null;
  // 키 순서를 고정한다 — 왕복 비교가 JSON 직렬화본이다.
  return {
    anchorId: r.anchorId,
    start: start as number,
    end: end as number,
    head: r.head,
    tail: r.tail,
    ...(color ? { color } : {}),
    ...(bg ? { bg } : {}),
    ...(underline ? { underline: true as const } : {}),
    ...(strike ? { strike: true as const } : {}),
  };
}

/**
 * 칠 목록 정화 — 형식·색 이름·위치 범위, 서식 없는 칸 제거, 항목 안에서 겹치는 칸은 **앞의 것만** 남긴다(화면이 새 칠을 앞에 둔다).
 * 상한에 닿으면 앞에서부터 남긴다. 두 번 걸러도 결과가 같다.
 */
export function sanitizeSessionTints(input: unknown): SessionTextTint[] {
  if (!Array.isArray(input)) return [];
  const taken = new Map<string, Array<[number, number]>>();
  const out: SessionTextTint[] = [];
  for (const raw of input) {
    if (out.length >= SESSION_TINT.MAX_SEGMENTS) break;
    const tint = sanitizeTint(raw);
    if (!tint) continue;
    const spans = taken.get(tint.anchorId) ?? [];
    if (spans.some(([s, e]) => tint.start < e && s < tint.end)) continue;
    spans.push([tint.start, tint.end]);
    taken.set(tint.anchorId, spans);
    out.push(tint);
  }
  return out;
}
