/** IDE 북마크의 모양·상한·프로젝트별 고르기. */
import { loadJSON, IDE_BOOKMARKS_KEY } from './storage.js';

/** IDE 북마크 조각. §5.5 #17-7 — 보관함은 프로젝트가 소유한다. 출처 agentId/sessionId/projectId 는 "이동" 때 돌아가려고 둔다. */
export interface IDEBookmark {
  id: string;
  /** 보관한 본문(선택 텍스트 그대로). 매우 긴 선택은 저장 시 상한으로 잘린다. */
  text: string;
  /** 출처 에이전트 ID(IDE). 이동 시 openIDEOverlay 대상. */
  agentId: string;
  /** 출처 세션(SubAgent) ID. null = 메인 탭. */
  sessionId: string | null;
  /** 출처 프로젝트(표시명) — 다른 프로젝트의 북마크로 이동 시 탭 전환에 사용. */
  projectId: string | null;
  /** 표시용 출처 에이전트 라벨 스냅샷. */
  agentLabel: string;
  /** 출처 스트림/타임라인 항목 id(`data-stream-item-id`) — 이동 시 가상 리스트를 그 항목으로 직접 스크롤. */
  anchorId?: string;
  createdAt: number;
}

/** 북마크 본문 저장 상한(localStorage 비대화 방지). 표시도 이 길이까지. */
export const BOOKMARK_TEXT_MAX = 8000;
/** **프로젝트 한 칸당** 보관 가능한 북마크 최대 개수(오래된 것부터 밀어냄). */
export const BOOKMARK_MAX = 200;

/** §5.5 #17-7 — 프로젝트 표시명 → 그 프로젝트의 북마크(최신 앞). */
export type BookmarkStore = Record<string, IDEBookmark[]>;

/** 소속 프로젝트를 알 수 없는 항목이 들어가는 칸. 프로젝트 표시명은 비어 있을 수 없어 실제 칸과 겹치지 않는다. */
export const UNKNOWN_BOOKMARK_PROJECT = '';

/** 안정 참조용 빈 목록 — 선택자가 매번 새 배열을 만들면 구독이 매 갱신마다 다시 그린다. */
const EMPTY_BOOKMARKS: IDEBookmark[] = [];

/** 값이 배열(옛 전역 목록)이면 `projectId` 로 갈라 담는다(읽는 길이 이 함수 하나). 다음 저장 때 새 모양으로 덮인다. */
export function loadBookmarks(): BookmarkStore {
  const raw = loadJSON<BookmarkStore | IDEBookmark[] | null>(IDE_BOOKMARKS_KEY, {});
  if (!raw || typeof raw !== 'object') return {};
  if (!Array.isArray(raw)) return raw;
  const out: BookmarkStore = {};
  for (const bm of raw) {
    if (!bm || typeof bm !== 'object') continue;
    const key = bm.projectId ?? UNKNOWN_BOOKMARK_PROJECT;
    const bucket = out[key];
    if (bucket) bucket.push(bm);
    else out[key] = [bm];
  }
  return out;
}

/** 북마크를 프로젝트로 가르는 데 필요한 상태만 추린 것(활동바·사이드바·테스트가 함께 쓴다). */
export interface BookmarkScope {
  ideBookmarks: BookmarkStore;
  activeProject: string | null;
  projects: Record<string, unknown>;
  stubProjects: Record<string, unknown>;
}

/**
 * 지금 화면이 볼 칸 — 자기 칸 + 떠돌이 칸(미상 `''`·목록에 없는 이름). 떠돌이는 감추면 지울 수 없어 어디서나 보인다.
 * 프로젝트 목록을 모르는 부팅 순간에는 추측하지 않는다(자기 칸 + `''` 만).
 */
function visibleBookmarkKeys(state: BookmarkScope): string[] {
  const knowsProjects = Object.keys(state.projects).length > 0 || Object.keys(state.stubProjects).length > 0;
  const keys: string[] = [];
  for (const key of Object.keys(state.ideBookmarks)) {
    if ((state.ideBookmarks[key]?.length ?? 0) === 0) continue;
    if (key === state.activeProject || key === UNKNOWN_BOOKMARK_PROJECT) keys.push(key);
    else if (knowsProjects && !state.projects[key] && !state.stubProjects[key]) keys.push(key);
  }
  return keys;
}

/** 활동바 배지 개수(원시값이라 그대로 구독해도 된다). 목록과 같은 산식이 되도록 칸 고르기는 `visibleBookmarkKeys` 한 곳. */
export function countProjectBookmarks(state: BookmarkScope): number {
  let n = 0;
  for (const key of visibleBookmarkKeys(state)) n += state.ideBookmarks[key]?.length ?? 0;
  return n;
}

/** 지금 프로젝트의 북마크(최신 앞). ⚠ 새 배열을 만들 수 있어 zustand 선택자로 직접 쓰지 말고 `useMemo` 로 감싼다. */
export function selectProjectBookmarks(state: BookmarkScope): IDEBookmark[] {
  const keys = visibleBookmarkKeys(state);
  if (keys.length === 0) return EMPTY_BOOKMARKS;
  // 한 칸이면 저장 순서(최신 앞)가 그대로 답이고, 참조도 그대로 유지된다.
  if (keys.length === 1) return state.ideBookmarks[keys[0]!] ?? EMPTY_BOOKMARKS;
  const out: IDEBookmark[] = [];
  for (const key of keys) out.push(...(state.ideBookmarks[key] ?? []));
  return out.sort((a, b) => b.createdAt - a.createdAt);
}

/** 이동 직후 본문 위치로 스크롤하기 위한 1회성 타깃(IDEMainArea 가 소비 후 clear). */
export interface BookmarkScrollTarget {
  sessionId: string | null;
  text: string;
  /** 출처 항목 id — 가상 리스트 scrollToIndex 용. 없으면 텍스트 검색 폴백. */
  anchorId?: string;
  /** 소비 측이 매번 새 타깃으로 인식하도록 하는 nonce(같은 북마크를 연속 이동해도 effect 재실행). */
  nonce: number;
}
