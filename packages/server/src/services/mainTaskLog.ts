// §9 「훅 입구를 메인 스레드에서 떼어 낸다」 (B) — 메인 스레드에서 돈 일(경로·스냅샷·저장·스윕)의 이름과 구간을 고리에 남긴다.
// 멈춤 줄(desktop `mainStallLog.ts`)이 그 창의 요약을 받아 붙인다 — 오래 켠 탓인지 세션이 많은 탓인지를 줄만으로 가르려고.
// 시계는 이 스레드의 `performance.now()` 다. 워커는 기준점이 달라 이 고리에 섞지 않는다.

/** 고리 칸 수 — 꽉 차면 가장 오래된 칸부터 덮는다. */
export const MAIN_TASK_RING_SIZE = 8192;

/** 이보다 짧은 일(ms)은 적지 않는다 — 멈춤을 만들지 못하는 잔일이 고리를 밀어내지 않게. */
export const MAIN_TASK_MIN_MS = 0.25;

/** 맞은 경로 틀이 없는 요청은 앞 마디 이만큼만 이름에 남긴다 — 요청마다 새 이름이 생기지 않게. */
const API_PATH_SEGMENTS = 3;
const API_PATH_SCAN_CHARS = 512;

interface TaskSlot {
  label: string;
  start: number;
  end: number;
}

// 칸은 미리 만들어 두고 덮어쓴다 — 적을 때마다 객체를 만들지 않는다.
const ring: TaskSlot[] = Array.from({ length: MAIN_TASK_RING_SIZE }, () => ({ label: '', start: 0, end: 0 }));
let nextSlot = 0;
let used = 0;

/** 끝난 일 하나(`performance.now()` 구간). 짧거나 뒤집힌 구간은 버린다. */
export function recordMainTask(label: string, start: number, end: number): void {
  if (!(end - start >= MAIN_TASK_MIN_MS)) return; // NaN 도 여기서 걸러진다
  const slot = ring[nextSlot];
  if (slot === undefined) return;
  slot.label = label;
  slot.start = start;
  slot.end = end;
  nextSlot = (nextSlot + 1) % MAIN_TASK_RING_SIZE;
  if (used < MAIN_TASK_RING_SIZE) used += 1;
}

/** `fn` 의 동기 구간을 잰다(던져도 적는다). 약속을 돌려주는 `fn` 은 기다린 시간이 아니라 첫 동기 구간만 적힌다. */
export function runMainTask<T>(label: string, fn: () => T): T {
  const start = performance.now();
  try {
    return fn();
  } finally {
    recordMainTask(label, start, performance.now());
  }
}

/**
 * 부팅을 이름 붙은 구간으로 끊는다. 부를 때마다 앞 구간을 `boot:<이름>` 으로 적고 새 구간을 연다(`null` = 끝).
 * 부팅은 한 덩이 동기 구간이라, 이름이 없으면 멈춤 줄에 길이만 남고 어느 단계인지 알 수 없다.
 */
export function bootStageMarker(): (next: string | null) => void {
  let open: { label: string; start: number } | null = null;
  return (next) => {
    const now = performance.now();
    if (open) recordMainTask(open.label, open.start, now);
    open = next === null ? null : { label: `boot:${next}`, start: now };
  };
}

/** Express 요청 중 이 계측이 읽는 것만. */
export interface MainTaskRequest {
  method?: string;
  originalUrl?: string;
  url?: string;
  baseUrl?: string;
  route?: unknown;
}

export type MainTaskMiddleware = (req: MainTaskRequest, res: unknown, next: () => void) => void;

/**
 * 뒤따르는 처리기의 동기 구간을 `api:<METHOD> <경로>` 로 적는다. 본문 파서는 다 읽은 뒤에야 next 를 부르므로 전역 파서 뒤에
 * 건다 — 앞에 걸면 처리기가 아니라 읽기 시작만 잰다. 계측 실패는 삼키고, 처리기가 던진 것은 그대로 올린다.
 */
export function mainTaskMiddleware(): MainTaskMiddleware {
  return (req, _res, next) => {
    const start = performance.now();
    try {
      next();
    } finally {
      try {
        const end = performance.now();
        // 이름은 적을 때만 만든다 — 대부분의 요청은 문턱 아래다.
        if (end - start >= MAIN_TASK_MIN_MS) recordMainTask(apiTaskLabel(req), start, end);
      } catch { /* 계측 실패가 요청을 500 으로 만들면 안 된다 */ }
    }
  };
}

/** 요청 이름 — next() 뒤 맞은 경로 틀(`baseUrl` + `route.path`)이 있으면 그것, 없으면 id 같은 마디를 접은 앞 마디들. */
export function apiTaskLabel(req: MainTaskRequest): string {
  const method = typeof req.method === 'string' ? req.method : '?';
  const route = req.route;
  if (typeof route === 'object' && route !== null && 'path' in route && typeof route.path === 'string') {
    const base = typeof req.baseUrl === 'string' ? req.baseUrl : '';
    return `api:${method} ${base && route.path === '/' ? base : base + route.path}`;
  }
  const url = typeof req.originalUrl === 'string' ? req.originalUrl : typeof req.url === 'string' ? req.url : '';
  return `api:${method} ${collapseApiPath(url)}`;
}

/** `/api/sessions/5f2c…/events/42?x=1` → `/api/sessions/:id/*`. */
export function collapseApiPath(url: string): string {
  const head = url.slice(0, API_PATH_SCAN_CHARS);
  const cut = head.search(/[?#]/);
  const parts = (cut >= 0 ? head.slice(0, cut) : head).split('/').filter((part) => part.length > 0);
  const kept = parts.slice(0, API_PATH_SEGMENTS).map((part) => (isIdLike(part) ? ':id' : part));
  return `/${kept.join('/')}${parts.length > API_PATH_SEGMENTS ? '/*' : ''}`;
}

function isIdLike(part: string): boolean {
  return /^\d+$/.test(part) || (part.length >= 8 && /\d/.test(part)) || part.length > 24 || part.includes('%');
}

interface Span {
  label: string;
  start: number;
  end: number;
  self: number;
}

/**
 * [t0, t1] 에 걸친 일을 이름별로 모아 긴 순 `limit` 개 — `snapshot 412ms×3, api:POST /api/hook-event 180ms×42`. 없으면 ''.
 * 창 밖으로 삐져나온 몫은 자르고, 겹친 몫은 안쪽 일에만 준다(경로 안에서 돈 스냅샷을 경로에서 한 번 더 세지 않게 — 합이 창을 넘지 않는다).
 */
export function summarizeMainTasks(t0: number, t1: number, limit = 3): string {
  const take = Math.floor(limit);
  if (!(t1 > t0) || !(take >= 1)) return '';
  const spans: Span[] = [];
  for (let i = 0; i < used; i += 1) {
    const slot = ring[i];
    if (slot === undefined || slot.end <= t0 || slot.start >= t1) continue;
    spans.push({ label: slot.label, start: Math.max(slot.start, t0), end: Math.min(slot.end, t1), self: 0 });
  }
  if (spans.length === 0) return '';
  attributeSelfTime(spans);

  const byLabel = new Map<string, { ms: number; count: number }>();
  for (const span of spans) {
    const acc = byLabel.get(span.label);
    if (acc) {
      acc.ms += span.self;
      acc.count += 1;
    } else {
      byLabel.set(span.label, { ms: span.self, count: 1 });
    }
  }
  return [...byLabel]
    .sort(([labelA, a], [labelB, b]) => b.ms - a.ms || b.count - a.count || (labelA < labelB ? -1 : labelA > labelB ? 1 : 0))
    .slice(0, take)
    .map(([label, { ms, count }]) => `${label} ${Math.round(ms)}ms×${count}`)
    .join(', ');
}

/** 매 순간을 그때 열린 일 중 가장 늦게 시작한(가장 안쪽) 일에 준다. 시작 순으로 쌓고, 끝난 것은 맨 위에 올 때 걷는다. */
function attributeSelfTime(spans: Span[]): void {
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const open: Span[] = [];
  let at = -Infinity;
  const advance = (to: number): void => {
    while (at < to) {
      const top = open[open.length - 1];
      if (top === undefined) break;
      if (top.end <= at) {
        open.pop();
        continue;
      }
      const until = Math.min(top.end, to);
      top.self += until - at;
      at = until;
    }
    if (at < to) at = to;
  };
  for (const span of spans) {
    advance(span.start);
    open.push(span);
  }
  advance(Infinity);
}

/** 시험 전용 — 고리를 비운다. */
export function __resetMainTasksForTest(): void {
  for (const slot of ring) {
    slot.label = '';
    slot.start = 0;
    slot.end = 0;
  }
  nextSlot = 0;
  used = 0;
}
