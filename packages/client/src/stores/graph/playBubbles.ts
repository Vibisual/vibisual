/** 플레이 버블 — 실행 방법을 찾고 켜고 끈다. */
import type { PlayBubble, PlayRecipeCandidate } from '@vibisual/shared';
import { requestJson, requestNotify, requestQuiet } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { API_BASE } from './storeRequests.js';
import type { SetGraph } from './graphState.js';

export interface PlayBubbleSlice {
  // §5.14 — 플레이 버블 (이 프로젝트를 켜는 버튼)
  /** 플레이 버블 목록 (서버 스냅샷). 현재 프로젝트 필터로 렌더. */
  playBubbles: PlayBubble[];
  /** 스냅샷 반영. 드래그 중인 버블의 좌표는 로컬 값으로 보호한다(앱 버블과 같은 규칙). */
  applyPlayBubbles: (list: PlayBubble[]) => void;
  /** 드래그 중 좌표를 화면에만 먼저 반영(서버 왕복 전). */
  patchPlayBubbleLocal: (id: string, updates: Partial<PlayBubble>) => void;
  draggingPlayBubbleIds: string[];
  setPlayBubbleDragLock: (id: string, on: boolean) => void;
  /** 선택된 플레이 버블 ID — Delete 키 대상. 다른 선택과 배타. */
  selectedPlayBubbleId: string | null;
  selectPlayBubble: (id: string | null) => void;
  createPlayBubble: (input: { projectName: string; x: number; y: number }) => Promise<PlayBubble | null>;
  updatePlayBubble: (id: string, updates: Partial<Omit<PlayBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  /** 핀이면 서버가 409 로 거절한다 — 낙관 제거 없이 결과를 돌려준다(앱 버블과 같은 규칙). */
  deletePlayBubble: (id: string) => Promise<boolean>;
  /** 버튼 누름 — 서버가 띄우고, 진행은 스냅샷으로 흘러온다. */
  startPlayBubble: (id: string) => Promise<void>;
  stopPlayBubble: (id: string) => Promise<void>;
  /** 실행법 다시 찾기(4단 계단 1~3단). apply=true 면 1등 후보를 바로 확정. */
  detectPlayRecipe: (id: string, apply: boolean) => Promise<PlayRecipeCandidate[]>;
  /** 4단 계단 ④ — 에이전트에게 실행법 조사를 맡긴다(기존 명령 큐). */
  askAgentForPlayRecipe: (id: string, agentId: string) => Promise<boolean>;
}

export const createPlayBubbleSlice = (set: SetGraph): PlayBubbleSlice => ({
  // §5.14 플레이 버블 — 앱 버블 패턴(낙관 반영 + 드래그 락이 한 쌍)
  playBubbles: [],
  applyPlayBubbles: (list) => set((s) => {
    const keepSelected = s.selectedPlayBubbleId !== null && list.some((b) => b.id === s.selectedPlayBubbleId)
      ? s.selectedPlayBubbleId
      : null;
    if (s.draggingPlayBubbleIds.length === 0) return { playBubbles: list, selectedPlayBubbleId: keepSelected };
    // 드래그 중인 버블의 좌표만 로컬 값으로 지킨다(실행 상태·레시피는 서버가 권위).
    const locked = new Map<string, PlayBubble>();
    for (const id of s.draggingPlayBubbleIds) {
      const local = s.playBubbles.find((b) => b.id === id);
      if (local) locked.set(id, local);
    }
    if (locked.size === 0) return { playBubbles: list, selectedPlayBubbleId: keepSelected };
    return {
      playBubbles: list.map((b) => {
        const local = locked.get(b.id);
        if (!local) return b;
        return {
          ...b,
          x: local.x, y: local.y, width: local.width, height: local.height,
          previewX: local.previewX, previewY: local.previewY,
          previewWidth: local.previewWidth, previewHeight: local.previewHeight,
        };
      }),
      selectedPlayBubbleId: keepSelected,
    };
  }),
  patchPlayBubbleLocal: (id, updates) => set((s) => ({
    playBubbles: s.playBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)),
  })),
  draggingPlayBubbleIds: [],
  setPlayBubbleDragLock: (id, on) => set((s) => {
    const has = s.draggingPlayBubbleIds.includes(id);
    if (on && !has) return { draggingPlayBubbleIds: [...s.draggingPlayBubbleIds, id] };
    if (!on && has) return { draggingPlayBubbleIds: s.draggingPlayBubbleIds.filter((x) => x !== id) };
    return s;
  }),
  selectedPlayBubbleId: null,
  // 다른 선택과 배타 — 캔버스의 선택은 언제나 하나여야 Delete 키가 무엇을 지울지 헷갈리지 않는다.
  selectPlayBubble: (id) => set({
    selectedPlayBubbleId: id,
    selectedNodeId: null,
    selectIntentId: id,
    selectedTaskEdgeId: null,
    selectedCommentBoxId: null,
    selectedCaptureBubbleId: null,
    selectedAppBubbleId: null,
    selectedSpecDocId: null,
    selectedLabRunId: null,
    selectedShelfBubbleId: null,
  }),
  createPlayBubble: async (input) => {
    const made = await requestNotify<{ data?: PlayBubble } | undefined>(`${API_BASE}/api/play-bubbles`, 'POST', input);
    const bubble = made.ok ? made.data?.data ?? null : null;
    if (bubble) {
      set((s) => (s.playBubbles.some((b) => b.id === bubble.id) ? s : { playBubbles: [...s.playBubbles, bubble] }));
    }
    return bubble;
  },
  updatePlayBubble: async (id, updates) => {
    set((s) => ({ playBubbles: s.playBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)) }));
    await requestNotify(`${API_BASE}/api/play-bubbles/${id}`, 'PATCH', updates);
  },
  deletePlayBubble: async (id) => {
    const gone = await requestNotify(`${API_BASE}/api/play-bubbles/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!gone.ok) return false; // 409 = 핀으로 보호됨, 404 = 이미 없음
    set((s) => ({
      playBubbles: s.playBubbles.filter((b) => b.id !== id),
      selectedPlayBubbleId: s.selectedPlayBubbleId === id ? null : s.selectedPlayBubbleId,
    }));
    return true;
  },
  startPlayBubble: async (id) => {
    // 낙관 반영 — 누른 즉시 버튼이 반응해야 한다(기동은 수십 초까지 걸린다).
    set((s) => ({ playBubbles: s.playBubbles.map((b) => (b.id === id ? { ...b, status: 'starting' as const, error: undefined } : b)) }));
    // 켜다가 실패한 것은 서버가 status='failed' 로 보여 준다 — 여기 알림은 켜 달라는 말이 닿지 못한 때다.
    await requestNotify(`${API_BASE}/api/play-bubbles/${id}/start`, 'POST');
  },
  stopPlayBubble: async (id) => {
    set((s) => ({ playBubbles: s.playBubbles.map((b) => (b.id === id ? { ...b, status: 'idle' as const, url: undefined } : b)) }));
    await requestNotify(`${API_BASE}/api/play-bubbles/${id}/stop`, 'POST');
  },
  detectPlayRecipe: async (id, apply) => {
    // 조용히 — 빈손이면 부른 쪽이 에이전트에게 맡기고, 그것까지 안 되면 버블이 말한다(`PlayNode`).
    const found = await requestQuiet<{ candidates?: PlayRecipeCandidate[]; data?: PlayBubble } | undefined>(`${API_BASE}/api/play-bubbles/${id}/detect`, 'POST', { apply });
    if (!found.ok) return [];
    const updated = found.data?.data;
    if (updated) set((s) => ({ playBubbles: s.playBubbles.map((b) => (b.id === id ? updated : b)) }));
    return found.data?.candidates ?? [];
  },
  askAgentForPlayRecipe: async (id, agentId) => {
    // 실패는 버블이 그 자리에서 말한다(`PlayNode`).
    return (await requestJson(`${API_BASE}/api/play-bubbles/${id}/ask-agent`, 'POST', { agentId })).ok;
  },
});
