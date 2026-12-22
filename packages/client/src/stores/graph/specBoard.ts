/** 스펙 보드. */
import type { SpecDoc } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { API_BASE } from './storeRequests.js';
import type { SetGraph } from './graphState.js';

export interface SpecBoardSlice {
  // ─── §5.15 — 스펙 보드 (요구사항 → 수용 기준 → 작업 카드 → 실행) ───
  /** 스펙 목록 (서버 스냅샷). 현재 프로젝트 필터로 렌더. */
  specDocs: SpecDoc[];
  /** 스냅샷 반영. 드래그 중인 스펙의 좌표는 로컬 값으로 보호한다(플레이 버블과 같은 규칙). */
  applySpecDocs: (list: SpecDoc[]) => void;
  patchSpecDocLocal: (id: string, updates: Partial<SpecDoc>) => void;
  draggingSpecDocIds: string[];
  setSpecDocDragLock: (id: string, on: boolean) => void;
  /** 선택된 스펙 ID — Delete 키 대상. 다른 선택과 배타. */
  selectedSpecDocId: string | null;
  selectSpecDoc: (id: string | null) => void;
  /** 스펙 보드 패널(전체 화면)에서 열려 있는 스펙 ID. null 이면 닫힘. */
  specBoardOpenId: string | null;
  openSpecBoard: (id: string) => void;
  closeSpecBoard: () => void;
  createSpecDoc: (input: { projectName: string; x: number; y: number; title?: string }) => Promise<SpecDoc | null>;
  updateSpecDoc: (
    id: string,
    updates: Partial<Omit<SpecDoc, 'id' | 'projectName' | 'createdAt' | 'updatedAt' | 'bodyRevision'>>,
  ) => Promise<void>;
  addSpecItem: (id: string, text: string) => Promise<void>;
  /** 핀이면 서버가 409 로 거절한다 — 낙관 제거 없이 결과를 돌려준다. */
  deleteSpecDoc: (id: string) => Promise<boolean>;
  /** 수용 기준 → 작업 카드. `itemIds` 를 주면 그 항목만, 없으면 카드 없는 전부. */
  generateSpecTasks: (id: string, itemIds?: string[], regenerate?: boolean) => Promise<boolean>;
  /** 항목에서 카드 연결만 끊는다(에이전트 버블은 남는다). */
  detachSpecTask: (id: string, itemId: string) => Promise<void>;
}

export const createSpecBoardSlice = (set: SetGraph): SpecBoardSlice => ({
  // ─── §5.15 스펙 보드 (플레이 버블 패턴 — 낙관 반영 + 드래그 락이 한 쌍) ───
  specDocs: [],
  applySpecDocs: (list) => set((s) => {
    const keepSelected = s.selectedSpecDocId !== null && list.some((d) => d.id === s.selectedSpecDocId)
      ? s.selectedSpecDocId
      : null;
    // 패널이 열려 있던 스펙이 사라졌으면 패널도 닫는다(빈 오버레이가 남지 않게).
    const keepOpen = s.specBoardOpenId !== null && list.some((d) => d.id === s.specBoardOpenId)
      ? s.specBoardOpenId
      : null;
    if (s.draggingSpecDocIds.length === 0) {
      return { specDocs: list, selectedSpecDocId: keepSelected, specBoardOpenId: keepOpen };
    }
    const locked = new Map<string, SpecDoc>();
    for (const id of s.draggingSpecDocIds) {
      const local = s.specDocs.find((d) => d.id === id);
      if (local) locked.set(id, local);
    }
    if (locked.size === 0) {
      return { specDocs: list, selectedSpecDocId: keepSelected, specBoardOpenId: keepOpen };
    }
    return {
      specDocs: list.map((d) => {
        const local = locked.get(d.id);
        if (!local) return d;
        return { ...d, x: local.x, y: local.y, width: local.width, height: local.height };
      }),
      selectedSpecDocId: keepSelected,
      specBoardOpenId: keepOpen,
    };
  }),
  patchSpecDocLocal: (id, updates) => set((s) => ({
    specDocs: s.specDocs.map((d) => (d.id === id ? { ...d, ...updates } : d)),
  })),
  draggingSpecDocIds: [],
  setSpecDocDragLock: (id, on) => set((s) => {
    const has = s.draggingSpecDocIds.includes(id);
    if (on && !has) return { draggingSpecDocIds: [...s.draggingSpecDocIds, id] };
    if (!on && has) return { draggingSpecDocIds: s.draggingSpecDocIds.filter((x) => x !== id) };
    return s;
  }),
  selectedSpecDocId: null,
  // 다른 선택과 배타 — 캔버스의 선택은 언제나 하나여야 Delete 키가 무엇을 지울지 헷갈리지 않는다.
  selectSpecDoc: (id) => set({
    selectedSpecDocId: id,
    selectedNodeId: null,
    selectIntentId: id,
    selectedTaskEdgeId: null,
    selectedCommentBoxId: null,
    selectedCaptureBubbleId: null,
    selectedAppBubbleId: null,
    selectedPlayBubbleId: null,
    selectedLabRunId: null,
    selectedShelfBubbleId: null,
  }),
  specBoardOpenId: null,
  openSpecBoard: (id) => set({ specBoardOpenId: id }),
  closeSpecBoard: () => set({ specBoardOpenId: null }),
  createSpecDoc: async (input) => {
    const made = await requestNotify<{ data?: SpecDoc } | undefined>(`${API_BASE}/api/spec-docs`, 'POST', input);
    const doc = made.ok ? made.data?.data ?? null : null;
    if (doc) {
      set((s) => (s.specDocs.some((d) => d.id === doc.id) ? s : { specDocs: [...s.specDocs, doc] }));
    }
    return doc;
  },
  updateSpecDoc: async (id, updates) => {
    set((s) => ({ specDocs: s.specDocs.map((d) => (d.id === id ? { ...d, ...updates } : d)) }));
    const saved = await requestNotify<{ data?: SpecDoc } | undefined>(`${API_BASE}/api/spec-docs/${id}`, 'PATCH', updates);
    if (!saved.ok) return;
    // 개정 번호·항목 id 는 서버가 발급한다 — 응답으로 덮어 로컬 낙관값을 진실로 되돌린다.
    const doc = saved.data?.data;
    if (doc) set((s) => ({ specDocs: s.specDocs.map((d) => (d.id === id ? doc : d)) }));
  },
  addSpecItem: async (id, text) => {
    const saved = await requestNotify<{ data?: SpecDoc } | undefined>(`${API_BASE}/api/spec-docs/${id}/items`, 'POST', { text });
    if (!saved.ok) return;
    const doc = saved.data?.data;
    if (doc) set((s) => ({ specDocs: s.specDocs.map((d) => (d.id === id ? doc : d)) }));
  },
  deleteSpecDoc: async (id) => {
    const gone = await requestNotify(`${API_BASE}/api/spec-docs/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!gone.ok) return false; // 409 = 핀으로 보호됨, 404 = 이미 없음
    set((s) => ({
      specDocs: s.specDocs.filter((d) => d.id !== id),
      selectedSpecDocId: s.selectedSpecDocId === id ? null : s.selectedSpecDocId,
      specBoardOpenId: s.specBoardOpenId === id ? null : s.specBoardOpenId,
    }));
    return true;
  },
  generateSpecTasks: async (id, itemIds, regenerate) => {
    const made = await requestNotify<{ data?: SpecDoc } | undefined>(`${API_BASE}/api/spec-docs/${id}/generate-tasks`, 'POST', {
      ...(itemIds ? { itemIds } : {}),
      ...(regenerate === true ? { regenerate: true } : {}),
    });
    if (!made.ok) return false;
    const doc = made.data?.data;
    if (doc) set((s) => ({ specDocs: s.specDocs.map((d) => (d.id === id ? doc : d)) }));
    return true;
  },
  detachSpecTask: async (id, itemId) => {
    const detached = await requestNotify(`${API_BASE}/api/spec-docs/${id}/items/${itemId}/task`, 'DELETE');
    if (!detached.ok) return;
    set((s) => ({
      specDocs: s.specDocs.map((d) => (d.id === id
        ? {
          ...d,
          items: d.items.map((it) => {
            if (it.id !== itemId) return it;
            const { taskAgentId: _a, taskSessionId: _s, generatedRevision: _r, ...rest } = it;
            return rest;
          }),
        }
        : d)),
    }));
  },
});
