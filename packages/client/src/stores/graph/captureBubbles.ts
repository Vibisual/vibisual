/** 캡처 버블. */
import type { CaptureBubble } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { clearCapturePlaytest } from '../capturePlaytest.js';
import { API_BASE } from './storeRequests.js';
import type { SetGraph } from './graphState.js';

export interface CaptureBubbleSlice {
  /** §5.9 캡처 버블 목록 (서버 스냅샷). 현재 프로젝트 필터로 렌더. */
  captureBubbles: CaptureBubble[];
  /** 드래그/리사이즈 중인 캡처 버블 ID 집합 — loadSnapshot 이 이 버블들의 geometry 를 로컬 값으로 보호. */
  draggingCaptureBubbleIds: string[];
  setCaptureBubbleDragLock: (id: string, on: boolean) => void;
  /** 낙관적 업데이트 (드래그 중 위치 실시간 반영). */
  patchCaptureBubbleLocal: (id: string, updates: Partial<CaptureBubble>) => void;
  /** 서버 캡처 버블 생성. */
  createCaptureBubble: (input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    sourceId: string;
    sourceName: string;
    sourceKind: CaptureBubble['sourceKind'];
  }) => Promise<CaptureBubble | null>;
  /** 서버 캡처 버블 업데이트 (PATCH). */
  updateCaptureBubble: (id: string, updates: Partial<Omit<CaptureBubble, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  /** 서버 캡처 버블 삭제. */
  deleteCaptureBubble: (id: string) => Promise<void>;
}

export const createCaptureBubbleSlice = (set: SetGraph): CaptureBubbleSlice => ({
  // ─── §5.9 캡처 버블 (CommentBox 패턴) ───
  patchCaptureBubbleLocal: (id, updates) => set((s) => ({
    captureBubbles: s.captureBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)),
  })),
  draggingCaptureBubbleIds: [],
  setCaptureBubbleDragLock: (id, on) => set((s) => {
    const has = s.draggingCaptureBubbleIds.includes(id);
    if (on && !has) return { draggingCaptureBubbleIds: [...s.draggingCaptureBubbleIds, id] };
    if (!on && has) return { draggingCaptureBubbleIds: s.draggingCaptureBubbleIds.filter((x) => x !== id) };
    return s;
  }),
  createCaptureBubble: async (input) => {
    const made = await requestNotify<{ data?: CaptureBubble } | undefined>(`${API_BASE}/api/capture-bubbles`, 'POST', input);
    const bubble = made.ok ? made.data?.data ?? null : null;
    if (bubble) {
      set((s) => (s.captureBubbles.some((b) => b.id === bubble.id)
        ? s
        : { captureBubbles: [...s.captureBubbles, bubble] }));
    }
    return bubble;
  },
  updateCaptureBubble: async (id, updates) => {
    set((s) => ({
      captureBubbles: s.captureBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)),
    }));
    await requestNotify(`${API_BASE}/api/capture-bubbles/${id}`, 'PATCH', updates);
  },
  deleteCaptureBubble: async (id) => {
    set((s) => ({
      captureBubbles: s.captureBubbles.filter((b) => b.id !== id),
      selectedCaptureBubbleId: s.selectedCaptureBubbleId === id ? null : s.selectedCaptureBubbleId,
    }));
    // §5.9 플레이테스트 — 이 버블의 녹화 클립(렌더러 메모리 Blob)을 함께 반납한다.
    clearCapturePlaytest(id);
    await requestNotify(`${API_BASE}/api/capture-bubbles/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
  captureBubbles: [],
});
