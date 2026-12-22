/** 스크립트·프롬프트 선반. */
import type { ShelfBubble } from '@vibisual/shared';
import { requestJson, requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE, notifyError, notifyRequestFailed } from '../../utils/appNotices.js';
import { API_BASE } from './storeRequests.js';
import type { ShelfItem, ShelfItemKind } from '@vibisual/shared';
import type { SetGraph } from './graphState.js';

export interface ShelfBubbleSlice {
  // ─── §5.20 스크립트 선반 (Shelf) ───
  /** 서버 스냅샷이 준 선반 목록. 렌더는 `projectName === activeProject` 로 거른다. */
  shelfBubbles: ShelfBubble[];
  applyShelfBubbles: (list: ShelfBubble[]) => void;
  /** 드래그 중 낙관 patch — 서버 왕복을 기다리면 버블이 손끝에서 뒤처진다. */
  patchShelfBubbleLocal: (id: string, updates: Partial<ShelfBubble>) => void;
  draggingShelfBubbleIds: string[];
  setShelfBubbleDragLock: (id: string, on: boolean) => void;
  selectedShelfBubbleId: string | null;
  selectShelfBubble: (id: string | null) => void;
  /** 전체 화면 선반 패널이 열려 있는 선반 id. */
  shelfPanelOpenId: string | null;
  openShelfPanel: (id: string) => void;
  closeShelfPanel: () => void;
  createShelfBubble: (input: { projectName: string; x: number; y: number; title?: string }) => Promise<ShelfBubble | null>;
  updateShelfBubble: (
    id: string,
    updates: Partial<Pick<ShelfBubble, 'x' | 'y' | 'width' | 'height' | 'title' | 'preservePinned'>>,
  ) => Promise<void>;
  addShelfItem: (id: string, draft: { label: string; kind: ShelfItemKind; command?: string; prompt?: string; icon?: string; color?: string }) => Promise<void>;
  updateShelfItem: (
    id: string,
    itemId: string,
    updates: Partial<Pick<ShelfItem, 'label' | 'kind' | 'command' | 'cwd' | 'prompt' | 'targetAgentId' | 'icon' | 'color'>>,
  ) => Promise<void>;
  removeShelfItem: (id: string, itemId: string) => Promise<void>;
  reorderShelfItems: (id: string, order: string[]) => Promise<void>;
  /** 클릭 한 번 = 이 줄 실행. 셸이면 출력이, 프롬프트면 그 카드가 결과로 붙는다. */
  runShelfItem: (id: string, itemId: string) => Promise<boolean>;
  /** 가져온 JSON 원문을 서버로 넘긴다(서버가 `normalizeShelfImport` 로 훑는다). */
  importShelfItems: (id: string, payload: unknown, replace: boolean) => Promise<{ added: number; dropped: number } | null>;
  deleteShelfBubble: (id: string) => Promise<boolean>;
}

export const createShelfBubbleSlice = (set: SetGraph): ShelfBubbleSlice => ({
  // ─── §5.20 스크립트 선반 (Shelf) ───
  shelfBubbles: [],
  applyShelfBubbles: (list) => set((s) => {
    const keepSelected = s.selectedShelfBubbleId !== null && list.some((b) => b.id === s.selectedShelfBubbleId)
      ? s.selectedShelfBubbleId
      : null;
    // 패널이 열려 있던 선반이 사라졌으면 패널도 닫는다(빈 오버레이가 남지 않게).
    const keepOpen = s.shelfPanelOpenId !== null && list.some((b) => b.id === s.shelfPanelOpenId)
      ? s.shelfPanelOpenId
      : null;
    if (s.draggingShelfBubbleIds.length === 0) {
      return { shelfBubbles: list, selectedShelfBubbleId: keepSelected, shelfPanelOpenId: keepOpen };
    }
    // 드래그 중인 선반은 좌표만 손끝 값을 지킨다(항목·결과는 서버 값이 진실).
    const locked = new Map<string, ShelfBubble>();
    for (const id of s.draggingShelfBubbleIds) {
      const local = s.shelfBubbles.find((b) => b.id === id);
      if (local) locked.set(id, local);
    }
    if (locked.size === 0) {
      return { shelfBubbles: list, selectedShelfBubbleId: keepSelected, shelfPanelOpenId: keepOpen };
    }
    return {
      shelfBubbles: list.map((b) => {
        const local = locked.get(b.id);
        if (!local) return b;
        return { ...b, x: local.x, y: local.y, width: local.width, height: local.height };
      }),
      selectedShelfBubbleId: keepSelected,
      shelfPanelOpenId: keepOpen,
    };
  }),
  patchShelfBubbleLocal: (id, updates) => set((s) => ({
    shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)),
  })),
  draggingShelfBubbleIds: [],
  setShelfBubbleDragLock: (id, on) => set((s) => {
    const has = s.draggingShelfBubbleIds.includes(id);
    if (on && !has) return { draggingShelfBubbleIds: [...s.draggingShelfBubbleIds, id] };
    if (!on && has) return { draggingShelfBubbleIds: s.draggingShelfBubbleIds.filter((x) => x !== id) };
    return s;
  }),
  selectedShelfBubbleId: null,
  // 다른 선택과 배타 — 캔버스의 선택은 언제나 하나여야 Delete 키가 무엇을 지울지 헷갈리지 않는다.
  selectShelfBubble: (id) => set({
    selectedShelfBubbleId: id,
    selectedNodeId: null,
    selectIntentId: id,
    selectedTaskEdgeId: null,
    selectedCommentBoxId: null,
    selectedCaptureBubbleId: null,
    selectedAppBubbleId: null,
    selectedPlayBubbleId: null,
    selectedSpecDocId: null,
    selectedLabRunId: null,
  }),
  shelfPanelOpenId: null,
  openShelfPanel: (id) => set({ shelfPanelOpenId: id }),
  closeShelfPanel: () => set({ shelfPanelOpenId: null }),
  createShelfBubble: async (input) => {
    const made = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles`, 'POST', input);
    const bubble = made.ok ? made.data?.data ?? null : null;
    if (bubble) {
      set((s) => (s.shelfBubbles.some((b) => b.id === bubble.id) ? s : { shelfBubbles: [...s.shelfBubbles, bubble] }));
    }
    return bubble;
  },
  updateShelfBubble: async (id, updates) => {
    set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)) }));
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}`, 'PATCH', updates);
    if (!saved.ok) return;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
  },
  addShelfItem: async (id, draft) => {
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/items`, 'POST', draft);
    if (!saved.ok) return;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
  },
  updateShelfItem: async (id, itemId, updates) => {
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/items/${itemId}`, 'PATCH', updates);
    if (!saved.ok) return;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
  },
  removeShelfItem: async (id, itemId) => {
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/items/${itemId}`, 'DELETE');
    if (!saved.ok) return;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
  },
  reorderShelfItems: async (id, order) => {
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/items/order`, 'PUT', { order });
    if (!saved.ok) return;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
  },
  runShelfItem: async (id, itemId) => {
    const saved = await requestNotify<{ data?: ShelfBubble } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/items/${itemId}/run`, 'POST');
    if (!saved.ok) return false;
    const bubble = saved.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
    return true;
  },
  importShelfItems: async (id, payload, replace) => {
    const got = await requestJson<{ data?: ShelfBubble; added?: number; dropped?: number } | undefined>(`${API_BASE}/api/shelf-bubbles/${id}/import`, 'POST', { payload, replace });
    if (!got.ok) {
      // 400 = 고른 파일이 선반 파일이 아니다 — "값을 확인하라"로는 무엇을 고칠지 알 수 없다.
      if (got.status === 400) notifyError('canvas.shelf.importFailed', { ...(got.detail ? { detail: got.detail } : {}) });
      else notifyRequestFailed(got, 'POST /api/shelf-bubbles/import');
      return null;
    }
    const bubble = got.data?.data;
    if (bubble) set((s) => ({ shelfBubbles: s.shelfBubbles.map((b) => (b.id === id ? bubble : b)) }));
    return { added: got.data?.added ?? 0, dropped: got.data?.dropped ?? 0 };
  },
  deleteShelfBubble: async (id) => {
    const gone = await requestNotify(`${API_BASE}/api/shelf-bubbles/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!gone.ok) return false; // 409 = 핀으로 보호됨, 404 = 이미 없음
    set((s) => ({
      shelfBubbles: s.shelfBubbles.filter((b) => b.id !== id),
      selectedShelfBubbleId: s.selectedShelfBubbleId === id ? null : s.selectedShelfBubbleId,
      shelfPanelOpenId: s.shelfPanelOpenId === id ? null : s.shelfPanelOpenId,
    }));
    return true;
  },
});
