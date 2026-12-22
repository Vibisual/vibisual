/** IDE 북마크와 새 스킬 표시. */
import { SKILLS_SEEN_KEY, IDE_BOOKMARKS_KEY, loadJSON, saveJSON } from './storage.js';
import { type IDEBookmark, BOOKMARK_TEXT_MAX, BOOKMARK_MAX, type BookmarkStore, UNKNOWN_BOOKMARK_PROJECT, loadBookmarks } from './bookmarks.js';
import type { BookmarkScrollTarget } from './bookmarks.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface IDEBookmarkSlice {
  /** IDE 북마크 — 프로젝트별 보관함(프로젝트 표시명 → 조각 목록, localStorage 영속). §5.5 #17-7. */
  ideBookmarks: BookmarkStore;
  /** 선택 텍스트를 지금 보고 있는 프로젝트 칸에 북마크로 추가(최신이 앞). 빈 텍스트는 무시. */
  addBookmark: (input: { text: string; agentId: string; sessionId: string | null; projectId: string | null; agentLabel: string; anchorId?: string }) => void;
  /** 북마크 1개 제거. */
  removeBookmark: (id: string) => void;
  /** 북마크 출처 세션으로 이동(필요 시 프로젝트 탭 전환 + IDE 오버레이 + 세션 선택) + 본문 스크롤 타깃 설정. */
  jumpToBookmark: (bookmark: IDEBookmark) => void;
  /** 이동 직후 본문 위치 스크롤용 타깃. 지우지 않는다 — IDEMainArea 가 `nonce` 로 새 점프만 가린다. */
  bookmarkScrollTarget: BookmarkScrollTarget | null;
  // §5.5 #17-7 · #17-9 ③ — 북마크·"실행 중 서브에이전트"는 사이드바 뷰(`IDEViewType`)라 따로 덮개 토글을 두지 않는다 —
  // 여닫는 상태는 `ideOverlays[proj].activeView` + `sidebarCollapsed` 하나다.
  /** §5.5 #17-4 — SkillsView 에서 사용자가 본(클릭한) 스킬 키 집합(`source:name`). 미클릭 신규 스킬 색 구분용. localStorage 영속. */
  seenSkills: { initialized: boolean; keys: Record<string, true> };
  /** 최초 1회 — 현재 보이는 전 스킬을 "본 것"으로 시드(첫 로드 전체 신규 깜빡임 방지). 이미 initialized 면 무시. */
  seedSeenSkills: (keys: string[]) => void;
  /** 스킬을 본 것으로 표시(클릭 시). 이미 본 것이면 무변경. */
  markSkillSeen: (key: string) => void;
}

export const createIDEBookmarkSlice = (set: SetGraph, get: GetGraph): IDEBookmarkSlice => ({
  ideBookmarks: loadBookmarks(),
  addBookmark: (input) => set((s) => {
    const text = input.text.trim();
    if (!text) return {};
    const bookmark: IDEBookmark = {
      id: `bm-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`,
      text: text.length > BOOKMARK_TEXT_MAX ? text.slice(0, BOOKMARK_TEXT_MAX) : text,
      agentId: input.agentId,
      sessionId: input.sessionId,
      projectId: input.projectId,
      agentLabel: input.agentLabel,
      anchorId: input.anchorId,
      createdAt: Date.now(),
    };
    // 들어갈 칸은 **보고 있는 프로젝트 우선** — openIDEOverlay 와 같은 순서다(워크트리로 드릴다운해도
    // activeProject 는 부모 그대로이고 agentProjects 만 워크트리명이 되므로, agentProjects 를 앞세우면
    // 부모 탭을 읽는 화면이 그 칸을 영영 못 본다).
    const key = s.activeProject ?? input.projectId ?? s.agentProjects[input.agentId] ?? UNKNOWN_BOOKMARK_PROJECT;
    const next: BookmarkStore = {
      ...s.ideBookmarks,
      [key]: [bookmark, ...(s.ideBookmarks[key] ?? [])].slice(0, BOOKMARK_MAX),
    };
    saveJSON(IDE_BOOKMARKS_KEY, next);
    return { ideBookmarks: next };
  }),
  removeBookmark: (id) => set((s) => {
    // 어느 칸에 있든 id 로 찾아 지운다(떠돌이 칸의 옛 항목도 지워진다).
    const next: BookmarkStore = {};
    let removed = false;
    for (const [key, list] of Object.entries(s.ideBookmarks)) {
      const kept = list.filter((b) => b.id !== id);
      if (kept.length !== list.length) removed = true;
      if (kept.length > 0) next[key] = kept.length === list.length ? list : kept;
    }
    if (!removed) return {};
    saveJSON(IDE_BOOKMARKS_KEY, next);
    return { ideBookmarks: next };
  }),
  seenSkills: loadJSON<{ initialized: boolean; keys: Record<string, true> }>(SKILLS_SEEN_KEY, { initialized: false, keys: {} }),
  seedSeenSkills: (keys) => set((s) => {
    if (s.seenSkills.initialized) return {};
    const seeded: Record<string, true> = {};
    for (const k of keys) seeded[k] = true;
    const next = { initialized: true, keys: seeded };
    saveJSON(SKILLS_SEEN_KEY, next);
    return { seenSkills: next };
  }),
  markSkillSeen: (key) => set((s) => {
    if (s.seenSkills.keys[key]) return {};
    const next = { initialized: true, keys: { ...s.seenSkills.keys, [key]: true as const } };
    saveJSON(SKILLS_SEEN_KEY, next);
    return { seenSkills: next };
  }),
  jumpToBookmark: (bookmark) => {
    const s = get();
    // 다른 프로젝트의 북마크면 그 프로젝트 탭으로 먼저 전환(hydrated/stub 존재 시에만).
    const proj = s.agentProjects[bookmark.agentId] ?? bookmark.projectId ?? s.activeProject;
    if (proj && proj !== s.activeProject && (s.projects[proj] || s.stubProjects[proj])) {
      get().setActiveProject(proj);
    }
    // §5.5 #17-6 (H-27) ⑦ 출처 세션과 그 자리는 여는 길에 **실어** 보낸다. 연 다음에 키 없이 세우면
    //   그 에이전트의 IDE 가 밖에 나가 있는 판에 앱 안의 **남의 창**이 그 세션으로 바뀌고, 밖의 창은
    //   끝내 그 세션·그 자리로 서지 않는다(창이 앱 안에 서면 여는 길이 그 창에 세운다).
    get().openIDEOverlay(bookmark.agentId, {
      focus: {
        sessionId: bookmark.sessionId,
        bookmark: bookmark.anchorId !== undefined
          ? { text: bookmark.text, anchorId: bookmark.anchorId }
          : { text: bookmark.text },
      },
    });
  },
  bookmarkScrollTarget: null,
});
