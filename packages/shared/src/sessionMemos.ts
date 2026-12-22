/** 세션 스티키 메모의 상한 · 정화 · 링크(§5.5 #17-36). */
import type { SessionMemo, SessionMemoLink, SessionMemoLinkKind, SessionMemoLinkTarget } from './types.js';

// ─── 세션 스티키 메모 (§5.5 #17-36) ───

/** 스티키 메모 기본값·상한(§3.3). 글자 길이·장수 상한을 함께 둔다 — 하나만 막으면 다른 축으로 자란다(§3.2.3). */
export const SESSION_MEMO = {
  /** 새 메모 기본 크기 (px). */
  DEFAULT_W: 260,
  DEFAULT_H: 190,
  /** 리사이즈 하한/상한 (px). */
  MIN_W: 168,
  MIN_H: 96,
  MAX_W: 1200,
  MAX_H: 900,
  /** 제목줄 높이 (px) — 접으면 이만큼만 남는다. 12px 글자 + 손잡이가 들어가는 최소치(§9). */
  HEADER_H: 28,
  /** 본문 상한 (자). 넘치면 잘라 저장한다. */
  TEXT_MAX: 4000,
  /** 이름 상한(자) — 화면은 `…` 로 줄지만 저장값도 상한이 있어야 한다(§3.2.3). */
  NAME_MAX: 60,
  /** 한 세션(또는 메인 탭)에서 열 수 있는 메모 장수 상한. 닫은 기록은 포함하지 않는다. */
  MAX_PER_OWNER: 24,
  /** 좌표 상한 (px) — 창 밖 좌표가 들어와도 여기서 멈춘다(복원 시 화면 밖 실종 방지). */
  MAX_COORD: 20000,
  /** 같은 자리에 겹쳐 만들 때 계단식으로 밀어 놓는 간격 (px). [펼치기]가 자리를 찾는 격자도 이 눈금이다. */
  CASCADE_STEP: 18,
  /** 손이 올라간 카드를 잠시 맨 앞으로 올리는 z(판 `z-[15]` 안이라 IDE 크롬은 안 가린다). 저장하지 않는다 — 겹친 순서는 두고 보기만 바꾼다. */
  PEEK_Z: 1000,
  /**
   * [겹친 메모 펼치기]가 빈자리를 찾을 때 넓혀 가는 고리의 최대 수(고리 하나 = `CASCADE_STEP`).
   * 유한한 이유는 판이 꽉 찼을 때 **못 찾는 것이 정상**이기 때문이다 — 그때는 제자리에 둔다.
   */
  SPREAD_MAX_RING: 48,
  /** 컨테이너 밖으로 나가지 않게 남겨 두는 최소 여백 (px) — 제목줄은 항상 잡을 수 있어야 한다. */
  EDGE_KEEP: 24,
  /**
   * 종이의 불투명도 기본값. 1 이 아닌 것이 의도다 — 메모는 **대화 위에 뜬 유리판**이라
   * 아래 글이 비쳐야 "무엇을 가리고 있는지"가 보인다(뒤는 `backdrop-filter` 로 흐린다).
   */
  DEFAULT_ALPHA: 0.82,
  /** 불투명도 하한/상한. 하한이 0 이 아닌 것도 의도 — 완전 투명이면 잡을 수 없는 유령이 된다. */
  MIN_ALPHA: 0.2,
  MAX_ALPHA: 1,
  /** 불투명도 슬라이더 눈금. 저장은 소수 둘째 자리까지만(왕복 비교가 부동소수로 흔들리지 않게). */
  ALPHA_STEP: 0.01,
  /** §5.5 #17-36 ⑫ — 메모 한 장의 링크 수 상한(§3.2.3). */
  LINK_MAX: 32,
  /** 세션 글 위치 링크가 기억하는 **그 자리의 글** 상한(자) — 도착해 칠할 글자이자 링크 상자의 요약. */
  LINK_TEXT_MAX: 200,
  /** 눌러서 고른 항목이 남기는 글 머리 길이(자) — 본문이 수천 자일 수 있어 첫머리만(드래그로 고른 글은 `LINK_TEXT_MAX` 까지). */
  LINK_HEAD_MAX: 80,
  /** 다른 세션 링크가 기억하는 탭 이름 상한(자) — 탭이 닫힌 뒤에도 무엇을 가리켰는지 말하려고 둔다. */
  LINK_LABEL_MAX: 80,
  /** 파일 링크 경로 상한(자) — 본문 경로 링크(#17-27 ⑬ `MAX_LINK_PATH_LEN`)와 같은 값. */
  LINK_PATH_MAX: 1024,
  /** 웹 주소 링크 상한(자). */
  LINK_URL_MAX: 2048,
  /** 스트림 항목 id 상한(자). */
  LINK_ANCHOR_MAX: 200,
  /** [세션 글 위치 ▸] 목록에 세우는 **내 입력** 수(최근 것부터). 더 오래된 것은 대화에서 직접 고른다. */
  LINK_PROMPT_MAX: 12,
} as const;

/** §5.5 #17-36 ⑫ — 메모 링크 종류와 목록 순서(첫 자리는 세션 글 위치). [링크 ▸] 목록이 이 표를 돈다. */
export const SESSION_MEMO_LINK_KINDS: readonly SessionMemoLinkKind[] = ['stream', 'session', 'file', 'url'] as const;

/** 메모 팔레트 — `COMMENT_BOX_PALETTE` 계열의 깊은 판(어두운 IDE 위에서 파스텔은 튄다). 글자색은 알파를 섞어 실제로 보이는 색으로 판정한다(`memoSurface`). */
export const SESSION_MEMO_PALETTE: readonly { id: string; label: string; color: string }[] = [
  { id: 'slate', label: 'Slate', color: '#334155' },
  { id: 'sky', label: 'Sky', color: '#075985' },
  { id: 'teal', label: 'Teal', color: '#115E59' },
  { id: 'emerald', label: 'Emerald', color: '#065F46' },
  { id: 'amber', label: 'Amber', color: '#92400E' },
  { id: 'rose', label: 'Rose', color: '#9F1239' },
  { id: 'violet', label: 'Violet', color: '#5B21B6' },
  { id: 'paper', label: 'Paper', color: '#E2E8F0' },
] as const;

/** 새 메모의 기본색 — 팔레트 첫 칸과 같아야 한다(`sessionMemo.test.ts` 가 지킨다). */
export const SESSION_MEMO_DEFAULT_COLOR = '#334155';

/** 옛 파스텔 → 새 팔레트 이관표(키는 대문자 `#RRGGBB`). 색이 메모에 저장돼 정화 때 갈아 끼운다 — 옛 8칸은 스와치 전용이라 자유색을 덮지 않는다. */
export const SESSION_MEMO_LEGACY_COLOR_MAP: Readonly<Record<string, string>> = {
  '#FDE68A': '#92400E', // yellow → amber
  '#FED7AA': '#92400E', // orange → amber
  '#FBCFE8': '#9F1239', // pink   → rose
  '#BBF7D0': '#065F46', // green  → emerald
  '#99F6E4': '#115E59', // teal   → teal
  '#BFDBFE': '#075985', // blue   → sky
  '#DDD6FE': '#5B21B6', // violet → violet
  '#F1F5F9': '#E2E8F0', // white  → paper
};

/** `#RRGGBB` 만 통과. 임의 문자열이 style 속성으로 새어 들어가는 것을 막는다. */
const SESSION_MEMO_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

function clampNumber(v: unknown, min: number, max: number, fallback: number): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return fallback;
  return Math.round(Math.max(min, Math.min(max, v)));
}

/**
 * 불투명도를 `ALPHA_STEP` 눈금에 맞춘다 — 나눗셈으로. `Math.round(0.82 / 0.01) * 0.01 === 0.8200000000000001` 이라
 * 곱하면 기본값이 "다르다"로 판정돼 기본값 생략·저장 왕복 비교가 무너진다.
 */
function clampMemoAlpha(v: unknown): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return SESSION_MEMO.DEFAULT_ALPHA;
  const clamped = Math.max(SESSION_MEMO.MIN_ALPHA, Math.min(SESSION_MEMO.MAX_ALPHA, v));
  const scale = Math.round(1 / SESSION_MEMO.ALPHA_STEP);
  return Math.round(clamped * scale) / scale;
}

/**
 * 메모 이름 정화 — 줄바꿈·탭을 공백으로 접고(제목줄은 한 줄) 다듬어 상한까지. 빈 값이면 `''`.
 * ⚠ 화면과 서버가 같은 함수를 쓴다 — 다르면 낙관 왕복 비교(`SessionMemoLayer.pushedRef`)가 영영 안 맞는다. 클라에 복제하지 마라.
 */
export function normalizeMemoName(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const oneLine = raw.replace(/\s+/g, ' ').trim();
  return oneLine.length > SESSION_MEMO.NAME_MAX ? oneLine.slice(0, SESSION_MEMO.NAME_MAX).trim() : oneLine;
}

// §5.5 #17-36 ⑫ 메모 링크 정화 — 화면과 서버가 같은 함수를 쓴다(낙관 왕복 비교).

/** id·세션 id 모양 — 메모 id 와 같은 규칙(임의 문자열이 키·DOM 속성으로 새지 않게). */
const SESSION_MEMO_ID_RE = /^[\w-]{1,64}$/;
/** 제어 문자 — 경로·주소·항목 id 에 들어오면 그 링크는 버린다. */
const SESSION_MEMO_LINK_CONTROL_RE = /[\u0000-\u001f\u007f]/;
/** 스트림 항목 id — 공백·따옴표·역슬래시·꺾쇠 ❌. 화면이 이 값으로 항목을 찾으므로 선택자·속성 문자열을 깨뜨리면 안 된다. */
const SESSION_MEMO_LINK_ANCHOR_RE = /^[^\s"'`\\<>]+$/;
/**
 * 웹 주소 — **http(s) 만**. 링크를 누르면 바깥 브라우저로 가는 길(`window.open`)을 타므로
 * `javascript:`·`file:`·`data:` 가 그 길로 새면 안 된다. 호스트 자리가 비어 있어도 버린다.
 */
const SESSION_MEMO_LINK_URL_RE = /^https?:\/\/[^\s/?#"'<>\\][^\s"'<>\\]*$/i;

/** 링크가 기억하는 글 정화 — 제어 문자·공백을 한 칸으로 접어 상한까지. 화면도 칠할 때도(`findTextRangeInContainer`) 공백을 접어 견준다. */
export function normalizeMemoLinkText(raw: unknown, max: number = SESSION_MEMO.LINK_TEXT_MAX): string {
  if (typeof raw !== 'string') return '';
  const folded = raw.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return folded.length > max ? folded.slice(0, max).trim() : folded;
}

/** 웹 주소 정화 — 앞뒤 공백만 다듬고, 규칙에 안 맞으면 `''`(= 그 링크는 버린다). */
export function normalizeMemoLinkUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const url = raw.trim();
  if (url.length === 0 || url.length > SESSION_MEMO.LINK_URL_MAX) return '';
  return SESSION_MEMO_LINK_URL_RE.test(url) ? url : '';
}

/** 파일 링크 경로 정화 — 앞뒤 공백만 다듬는다. 제어 문자가 있거나 상한을 넘으면 `''`. */
export function normalizeMemoLinkPath(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const p = raw.trim();
  if (p.length === 0 || p.length > SESSION_MEMO.LINK_PATH_MAX) return '';
  return SESSION_MEMO_LINK_CONTROL_RE.test(p) ? '' : p;
}

/** 세션 id — null(메인 탭)은 그대로, 문자열은 모양이 맞을 때만. 안 맞으면 `undefined`(= 버린다). */
function sanitizeMemoLinkSessionId(v: unknown): string | null | undefined {
  if (v === null) return null;
  if (typeof v !== 'string') return undefined;
  const id = v.trim();
  return SESSION_MEMO_ID_RE.test(id) ? id : undefined;
}

/**
 * 링크가 가리키는 곳 한 개 정화. 모양이 어긋나면 `null`(= 그 링크는 버린다).
 * 키 순서를 **종류마다 고정**해 돌려준다 — 저장 왕복 비교는 직렬화한 글자로 견주기 때문이다.
 */
export function sanitizeMemoLinkTarget(input: unknown): SessionMemoLinkTarget | null {
  if (!input || typeof input !== 'object') return null;
  const n = input as Record<string, unknown>;
  switch (n['kind']) {
    case 'stream': {
      const sessionId = sanitizeMemoLinkSessionId(n['sessionId']);
      if (sessionId === undefined) return null;
      const rawAnchor = typeof n['anchorId'] === 'string' ? n['anchorId'].trim() : '';
      const anchorId = rawAnchor.length > 0
        && rawAnchor.length <= SESSION_MEMO.LINK_ANCHOR_MAX
        && SESSION_MEMO_LINK_ANCHOR_RE.test(rawAnchor)
        && !SESSION_MEMO_LINK_CONTROL_RE.test(rawAnchor)
        ? rawAnchor
        : '';
      const text = normalizeMemoLinkText(n['text']);
      // 갈 곳이 하나도 없으면(항목도 글도 없다) 링크가 아니다.
      if (!anchorId && !text) return null;
      return { kind: 'stream', sessionId, ...(anchorId ? { anchorId } : {}), text };
    }
    case 'session': {
      const sessionId = sanitizeMemoLinkSessionId(n['sessionId']);
      if (sessionId === undefined) return null;
      const label = normalizeMemoLinkText(n['label'], SESSION_MEMO.LINK_LABEL_MAX);
      return { kind: 'session', sessionId, ...(label ? { label } : {}) };
    }
    case 'file': {
      const path = normalizeMemoLinkPath(n['path']);
      return path ? { kind: 'file', path } : null;
    }
    case 'url': {
      const url = normalizeMemoLinkUrl(n['url']);
      return url ? { kind: 'url', url } : null;
    }
    default:
      return null;
  }
}

/** 링크 한 개 정화 — 범위가 본문 밖이거나 비었거나 정수가 아니면 `null`. */
function sanitizeMemoLink(input: unknown, textLength: number): SessionMemoLink | null {
  if (!input || typeof input !== 'object') return null;
  const n = input as Record<string, unknown>;
  const id = typeof n['id'] === 'string' ? n['id'].trim() : '';
  if (!SESSION_MEMO_ID_RE.test(id)) return null;
  const start = n['start'];
  const end = n['end'];
  if (typeof start !== 'number' || typeof end !== 'number') return null;
  if (!Number.isInteger(start) || !Number.isInteger(end)) return null;
  if (start < 0 || end <= start || end > textLength) return null;
  const target = sanitizeMemoLinkTarget(n['target']);
  return target ? { id, start, end, target } : null;
}

/**
 * 메모 링크 목록 정화(멱등): 어긋난 것·id 겹침·범위 겹침(시작 순, 앞의 것만 — 한 글자가 두 곳을 가리키면 안 된다)을 버리고 `LINK_MAX` 까지.
 * @param textLength 정화된 본문 길이 — 잘린 본문 뒤의 링크도 사라진다.
 */
export function sanitizeMemoLinks(input: unknown, textLength: number): SessionMemoLink[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const candidates: SessionMemoLink[] = [];
  // 거대한 배열이 들어와도 일을 묶는다 — 상한의 몇 배까지만 본다(겹침으로 버려질 몫까지 여유를 둔다).
  for (const raw of input.slice(0, SESSION_MEMO.LINK_MAX * 4)) {
    const link = sanitizeMemoLink(raw, textLength);
    if (!link || seen.has(link.id)) continue;
    seen.add(link.id);
    candidates.push(link);
  }
  candidates.sort((a, b) => a.start - b.start || a.end - b.end);
  const out: SessionMemoLink[] = [];
  let lastEnd = -1;
  for (const link of candidates) {
    if (link.start < lastEnd) continue;
    out.push(link);
    lastEnd = link.end;
    if (out.length >= SESSION_MEMO.LINK_MAX) break;
  }
  return out;
}

/** §5.5 #17-36 — 신뢰할 수 없는 입력에서 메모 1장 복원. 어긋나면 `null`(버린다). */
export function sanitizeSessionMemo(input: unknown): SessionMemo | null {
  if (!input || typeof input !== 'object') return null;
  const n = input as Record<string, unknown>;
  const id = typeof n['id'] === 'string' ? n['id'].trim() : '';
  if (!id || !/^[\w-]{1,64}$/.test(id)) return null;
  const rawText = typeof n['text'] === 'string' ? n['text'] : '';
  const text = rawText.length > SESSION_MEMO.TEXT_MAX ? rawText.slice(0, SESSION_MEMO.TEXT_MAX) : rawText;
  const rawColor = typeof n['color'] === 'string' && SESSION_MEMO_COLOR_RE.test(n['color'])
    ? n['color']
    : SESSION_MEMO_DEFAULT_COLOR;
  // 옛 파스텔 8칸은 새 팔레트로 갈아 끼운다(위 이관표 주석 참고).
  const color = SESSION_MEMO_LEGACY_COLOR_MAP[rawColor.toUpperCase()] ?? rawColor;
  const alpha = clampMemoAlpha(n['alpha']);
  const name = normalizeMemoName(n['name']);
  const closedAt = typeof n['closedAt'] === 'number' && Number.isFinite(n['closedAt']) && n['closedAt'] >= 0
    ? clampNumber(n['closedAt'], 0, Number.MAX_SAFE_INTEGER, 0)
    : undefined;
  // 묶음 이름표는 id 와 같은 모양만 통과 — 임의 문자열이 그룹 키·DOM 속성으로 새지 않게.
  const rawGroup = typeof n['groupId'] === 'string' ? n['groupId'].trim() : '';
  const groupId = closedAt === undefined && /^[\w-]{1,64}$/.test(rawGroup) ? rawGroup : '';
  // ⑫ 링크는 **잘린 뒤의 본문**을 기준으로 거른다 — 상한 밖으로 밀려난 글자에 걸린 링크는 갈 글자가 없다.
  const links = sanitizeMemoLinks(n['links'], text.length);
  const home = n['canvas'];
  const c = home && typeof home === 'object' ? home as Record<string, unknown> : null;
  const canvas = c && typeof c['agentId'] === 'string' && c['agentId'].length > 0 && c['agentId'].length <= 256
    && (c['subAgentId'] === null || (typeof c['subAgentId'] === 'string' && c['subAgentId'].length > 0 && c['subAgentId'].length <= 256))
    ? { agentId: c['agentId'], subAgentId: c['subAgentId'],
      x: clampNumber(c['x'], 0, SESSION_MEMO.MAX_COORD, 0), y: clampNumber(c['y'], 0, SESSION_MEMO.MAX_COORD, 0),
      folderId: typeof c['folderId'] === 'string' && c['folderId'].length <= 1024 ? c['folderId'] : null }
    : undefined;
  const now = Date.now();
  const createdAt = clampNumber(n['createdAt'], 0, Number.MAX_SAFE_INTEGER, now);
  return {
    id,
    text,
    x: clampNumber(n['x'], canvas ? -SESSION_MEMO.MAX_COORD : 0, SESSION_MEMO.MAX_COORD, 0),
    y: clampNumber(n['y'], canvas ? -SESSION_MEMO.MAX_COORD : 0, SESSION_MEMO.MAX_COORD, 0),
    ...(canvas ? { canvas } : {}),
    w: clampNumber(n['w'], SESSION_MEMO.MIN_W, SESSION_MEMO.MAX_W, SESSION_MEMO.DEFAULT_W),
    h: clampNumber(n['h'], SESSION_MEMO.MIN_H, SESSION_MEMO.MAX_H, SESSION_MEMO.DEFAULT_H),
    color,
    // 기본값은 남기지 않는다(`collapsed` 와 같은 규약) — 옛 체크포인트가 새 필드로 부풀지 않고,
    //   낙관 표시의 왕복 비교(`pushedRef`)도 판본 사이에서 흔들리지 않는다.
    //   이름도 같다 — 빈 이름은 "이름 없음"이지 "빈 문자열을 붙였다"가 아니다.
    ...(name ? { name } : {}),
    ...(alpha !== SESSION_MEMO.DEFAULT_ALPHA ? { alpha } : {}),
    ...(n['collapsed'] === true ? { collapsed: true } : {}),
    ...(closedAt !== undefined ? { closedAt } : {}),
    ...(groupId ? { groupId } : {}),
    ...(groupId && n['groupActive'] === true ? { groupActive: true } : {}),
    // 링크도 같은 규약 — 하나도 없으면 필드를 남기지 않는다.
    ...(links.length > 0 ? { links } : {}),
    createdAt,
    updatedAt: clampNumber(n['updatedAt'], 0, Number.MAX_SAFE_INTEGER, createdAt),
  };
}

/** 메모 목록 정화 — 열린 장수 상한 + id 중복 제거(React key 충돌 방지). 닫은 기록은 세션 최종 삭제까지 보관 — 상한에 닿아도 순회를 끝내지 않는다. */
export function sanitizeSessionMemos(input: unknown): SessionMemo[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: SessionMemo[] = [];
  let openCount = 0;
  for (const raw of input) {
    const memo = sanitizeSessionMemo(raw);
    if (!memo || seen.has(memo.id)) continue;
    seen.add(memo.id);
    if (memo.closedAt === undefined) {
      if (openCount >= SESSION_MEMO.MAX_PER_OWNER) continue;
      openCount++;
    }
    out.push(memo);
  }
  return repairMemoGroups(out);
}

/**
 * 합쳐진 묶음 보정(정화의 마지막): ① 혼자 남은 묶음은 이름표를 지운다 ② 활성 탭은 묶음당 하나(없으면 마지막 장, 여럿이면 마지막 하나)
 * ③ 자리·크기는 활성 장을 따른다. 안 바뀌면 같은 배열을 돌려준다(저장 왕복 비교).
 */
export function repairMemoGroups(memos: SessionMemo[]): SessionMemo[] {
  const members = new Map<string, SessionMemo[]>();
  for (const m of memos) {
    if (!m.groupId || m.closedAt !== undefined) continue;
    const list = members.get(m.groupId);
    if (list) list.push(m);
    else members.set(m.groupId, [m]);
  }
  if (members.size === 0 && !memos.some((m) => m.closedAt !== undefined && (m.groupId || m.groupActive))) return memos;

  /** 각 묶음의 정본 장(활성) — 표시된 것 중 마지막, 없으면 마지막 멤버. */
  const anchors = new Map<string, SessionMemo>();
  for (const [gid, list] of members) {
    if (list.length < 2) continue;
    const marked = list.filter((m) => m.groupActive === true);
    const anchor = marked[marked.length - 1] ?? list[list.length - 1];
    if (anchor) anchors.set(gid, anchor);
  }

  let changed = false;
  const out = memos.map((m) => {
    if (m.closedAt !== undefined && (m.groupId || m.groupActive)) {
      changed = true;
      const closed = { ...m };
      delete closed.groupId;
      delete closed.groupActive;
      return closed;
    }
    if (!m.groupId) return m;
    const anchor = anchors.get(m.groupId);
    if (!anchor) {
      // ① 혼자 남은 묶음.
      changed = true;
      const solo: SessionMemo = { ...m };
      delete solo.groupId;
      delete solo.groupActive;
      return solo;
    }
    const active = anchor.id === m.id;
    const same = (m.groupActive === true) === active
      && m.x === anchor.x && m.y === anchor.y && m.w === anchor.w && m.h === anchor.h
      && (m.collapsed === true) === (anchor.collapsed === true);
    if (same) return m;
    changed = true;
    const next: SessionMemo = { ...m, x: anchor.x, y: anchor.y, w: anchor.w, h: anchor.h };
    if (active) next.groupActive = true;
    else delete next.groupActive;
    if (anchor.collapsed === true) next.collapsed = true;
    else delete next.collapsed;
    return next;
  });
  return changed ? out : memos;
}


// Canvas Clipboard (§5.4 #29)

/** localStorage key — Vibisual 내부 클립보드 단일 슬롯. 시스템 클립보드와 분리. */
export const CANVAS_CLIPBOARD_STORAGE_KEY = 'vibisual.canvasClipboard';

/** CanvasClipboardPayload 의 schemaVersion. paste 시 일치 가드(불일치 페이로드 거부). */
export const CANVAS_CLIPBOARD_SCHEMA_VERSION = 1 as const;

/** 마우스 좌표 미상 시 fallback offset(원본 좌표에서 우측-아래로 이만큼 옮겨 표시). */
export const CANVAS_CLIPBOARD_DEFAULT_PASTE_OFFSET = 40;


// 자동 업데이트 (§4)

/** 자동 업데이트 주기(ms) — 창이 뜬 뒤 ~10s 첫 체크, 그 뒤 이 간격(잦으면 GitHub API 부담, 드물면 새 릴리스가 늦다). */
export const UPDATE_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

/**
 * 업데이트 피드 프록시 주소(비면 GitHub 직접, 요청 수 = 돌고 있는 설치 수). 프록시는 yml 만 넘기고 설치 파일은 GitHub 302 — 무결성 검사는 그대로다.
 * 채택 규칙·폴백은 `updateFeed.ts`, 실행 시 `VIBISUAL_UPDATE_FEED_URL` 로 덮어쓴다.
 */
export const UPDATE_FEED_URL = '';

/** 프록시 생존 확인 대기(ms, 넘기면 GitHub 피드). 짧게 — 죽은 프록시가 첫 확인을 늦출 뿐이다. */
export const UPDATE_FEED_PROBE_TIMEOUT_MS = 4000;

// 진단 에러 로그 (§4)

/** 서버 diagnosticService ring buffer 최대 보관 건수. 초과 시 가장 오래된 것부터 제거. */
export const DIAGNOSTIC_LOG_MAX = 200;
