/** 이 창에 남기는 설정의 키와 읽고 쓰는 함수(localStorage). */
import type { StreamDensity } from '@vibisual/shared';
import { STREAM_DENSITIES, IDE_EDITOR_WIDTH } from '@vibisual/shared';
import { type GoalWire } from '../../components/IDE/goalDropTarget.js';

const ACTIVE_PROJECT_KEY = 'vibisual:activeProject';
export const DEFAULT_TABBAR_KEY = 'vibisual:defaultTabbar';
// IDE 본문(스트림/대화) 텍스트 줌 배율 — Ctrl+휠로 조절, 캔버스·창 UI 와 무관한 순수 클라 표시 환경설정.
//   localStorage 영속(앱·창 재시작 후에도 유지) + storage 이벤트로 다중 창 동기화. 캔버스 zoom 과 별개.
export const IDE_TEXT_ZOOM_KEY = 'vibisual:ideTextZoom';
// §5.5 #17-38 ⑰⑱ — 받아쓰기 두 스위치(클라 환경설정, 기본 켜짐).
//   ⑰ 잡음/에코 억제 — 오디오 인터페이스로 이미 처리하면 이중 처리로 뭉개지므로 끌 수 있어야 한다.
//   ⑱ 띄어쓰기 복원 — 규칙 기반이라 틀리는 자리가 있어 끌 길을 둔다.
export const IDE_VOICE_DENOISE_KEY = 'vibisual:ideVoiceDenoise';
export const IDE_VOICE_RESPACE_KEY = 'vibisual:ideVoiceRespace';
// §5.5 #17 「붙여넣기 자동 압축」 (E) — 받아쓰기 스위치와 같은 순수 클라 입력 환경설정(기본 켜짐).
export const IDE_PASTE_COMPACT_KEY = 'vibisual:idePasteCompact';
// §5.5 #17-27 — 내장 편집창 폭(px). 줌·밀도와 동형인 순수 클라 표시 환경설정(서버 미전달).
export const IDE_EDITOR_WIDTH_KEY = 'vibisual:ideEditorWidth';
// §5.5 #17-17 ㉔ — 무대는 우측 판의 탭이라 폭은 `IDE_EDITOR_WIDTH_KEY` 하나다(따로 두면 탭을 옮길 때마다 폭이 바뀐다).
// ㉒(e) — 무대 실황 칸을 펴 두는가(세션마다 가르지 않는다). 기본 펴짐 — 비출 것이 없으면 칸이 서지 않는다.
export const IDE_STAGE_LIVE_KEY = 'vibisual:ideStageLive';
/**
 * §5.5 #17-17 ⑭(d) — 무대에서 손으로 놓은 노드 자리(세션 → 단계 id → 좌표). 순서에서 다시 나오지 않아 저장한다 —
 * 클라 로컬에만(서버·`GraphSnapshot`·`ProjectCheckpoint` ❌ — 배치는 보는 사람의 것).
 */
export const GOAL_NODE_LAYOUT_KEY = 'vibisual:goalNodeLayout';
/** 세션은 계속 새로 생긴다 — 키 개수에 상한이 없으면 그것만으로 언젠가 용량 결함이 된다. */
export const GOAL_LAYOUT_SESSIONS_MAX = 40;
/** §5.5 #17-17 ㉖(c) — 무대에서 그은 선(노드 자리와 같은 축, 클라 로컬). 서버로 가는 것은 선이 만든 차례뿐이다. */
export const GOAL_WIRES_KEY = 'vibisual:goalWires';
/** §5.5 #17-17 ㉖(h)-3 — 무대에서 끊은 자리(같은 축·규율). 차례가 그리는 선은 지울 자료가 없어 끊었다는 사실을 따로 남긴다. */
export const GOAL_CUTS_KEY = 'vibisual:goalCuts';
/**
 * §5.5 #17-17 ㉖(c)·(h)-3 — 손댄 세션을 뒤로 다시 꽂아 키 차례가 곧 최근 순이고, 상한을 넘으면 앞부터 걷는다(상한이 없으면 용량 결함).
 * 빈 세션은 칸까지 지운다. 그은 선과 끊은 자리가 같은 함수를 쓴다 — 규율이 갈리면 한쪽만 고쳐진다.
 */
export function saveSessionWires(
  all: Record<string, GoalWire[]>,
  sessionId: string,
  wires: GoalWire[],
  storageKey: string,
): Record<string, GoalWire[]> {
  const next: Record<string, GoalWire[]> = {};
  for (const [key, value] of Object.entries(all)) {
    if (key !== sessionId) next[key] = value;
  }
  if (wires.length > 0) next[sessionId] = wires;
  for (const stale of Object.keys(next).slice(0, Math.max(0, Object.keys(next).length - GOAL_LAYOUT_SESSIONS_MAX))) {
    delete next[stale];
  }
  saveJSON(storageKey, next);
  return next;
}
export function clampIdeEditorWidth(w: number): number {
  if (!Number.isFinite(w)) return IDE_EDITOR_WIDTH.DEFAULT;
  return Math.min(IDE_EDITOR_WIDTH.MAX, Math.max(IDE_EDITOR_WIDTH.MIN, Math.round(w)));
}
// §5.5 #17-27 ⑪ — 편집창이 에이전트가 고치는 파일을 따라가는가([추종] 토글). 폭·밀도와 동형인
//   순수 클라 표시 환경설정(서버 미전달). 기본은 꺼짐 — 켜기 전까지 화면은 종전과 같아야 한다(#17-27 ①).
//   (g) 켜짐은 **세션마다** 따로다 — 값은 "켜진 세션키의 집합"(꺼면 키를 지운다)이라 저절로 작게 유지된다.
export const IDE_EDITOR_FOLLOW_KEY = 'vibisual:ideEditorFollow';
/** 세션은 계속 새로 생기므로 켜 둔 기록이 무한히 쌓이지 않도록 상한을 둔다(오래된 것부터 정리). */
export const IDE_FOLLOW_MAX_KEYS = 60;
/** localStorage 에서 읽어 온 켜짐 집합 정규화 — 옛 판(전역 boolean)이 남아 있어도 조용히 버린다. */
export function normalizeFollowMap(raw: unknown): Record<string, true> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out: Record<string, true> = {};
  for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
    if (value === true) out[key] = true;
  }
  return out;
}
const IDE_TEXT_ZOOM_MIN = 0.6;
const IDE_TEXT_ZOOM_MAX = 2.4;
export function clampIdeTextZoom(z: number): number {
  if (!Number.isFinite(z)) return 1;
  return Math.min(IDE_TEXT_ZOOM_MAX, Math.max(IDE_TEXT_ZOOM_MIN, z));
}
// §5.5 #17-12 — IDE 스트림 표시 밀도(간결/표준/원문). 줌과 동형인 순수 클라 표시 환경설정(서버 미전달).
export const IDE_STREAM_DENSITY_KEY = 'vibisual:ideStreamDensity';
export function normalizeStreamDensity(value: string | null | undefined): StreamDensity {
  return STREAM_DENSITIES.includes(value as StreamDensity) ? (value as StreamDensity) : 'standard';
}
// §5.5 — IDE 읽기 설정(폭 안·읽기 폭·행간·자간·어간·문단 간격·글꼴·모바일 자동 변형).
//   밀도·줌과 동형인 순수 클라 표시 환경설정(서버 미전달). 값 검증은 readingModel 이 전담한다.
export const IDE_READING_KEY = 'vibisual:ideReading';
export const DEFAULT_SUBAGENTS_KEY = 'vibisual:defaultSubAgents';
export const TAB_PINS_KEY = 'vibisual:tabPins';
// §5.5 #17-41 — 세션 탭 정렬이 어느 쪽을 기준으로 삼는가(오른쪽 기본). 순수 클라 표시 환경설정.
export const IDE_TAB_SORT_ANCHOR_KEY = 'vibisual:ideTabSortAnchor';
export const SUBAGENT_LABELS_KEY = 'vibisual:subAgentLabels';
// 서브에이전트 완료 확인(ack) 상태 — 재시작 후에도 "확인함(회색)" 이 유지되도록 localStorage 영속.
// 없으면 부팅 시 메모리 기본값 {} 으로 시작 → idle sub 들이 전부 미확인(녹색)으로 회귀.
export const ACK_SUBAGENTS_KEY = 'vibisual:ackSubAgents';
// IDE 북마크(localStorage, 순수 클라). §5.5 #17-7 — 값 = BookmarkStore(프로젝트 표시명 → IDEBookmark[]). 옛 전역 배열은 loadBookmarks 가 갈라 담는다.
export const IDE_BOOKMARKS_KEY = 'vibisual:ideBookmarks';
// §5.5 #17-4 — SkillsView 에서 본 스킬(키 `source:name`) — 안 본 신규만 다른 색. initialized=false 면 첫 로드에 보이는 전부를 시드한다(전체 깜빡임 방지).
export const SKILLS_SEEN_KEY = 'vibisual:skillsSeenSkills';

export function loadSavedActiveProject(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY);
  } catch {
    return null;
  }
}

export function saveActiveProject(name: string | null): void {
  try {
    if (name) {
      localStorage.setItem(ACTIVE_PROJECT_KEY, name);
    } else {
      localStorage.removeItem(ACTIVE_PROJECT_KEY);
    }
  } catch { /* noop */ }
}

export function loadJSON<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

export function saveJSON(key: string, value: unknown): void {
  try {
    if (value === null || value === undefined) localStorage.removeItem(key);
    else localStorage.setItem(key, JSON.stringify(value));
  } catch { /* noop */ }
}

/** 회수된 기능의 영속 키를 부팅 때 걷는다 — 남기면 devtools 에서 "아직 쓰는 기능"으로 읽힌다. */
const RETIRED_STORAGE_KEYS: readonly string[] = [
  // §5.5 #17-7 — 회수된 세션 요약 보드의 캐시.
  'vibisual:sessionSummaries',
];
for (const key of RETIRED_STORAGE_KEYS) {
  try { localStorage.removeItem(key); } catch { /* noop */ }
}
