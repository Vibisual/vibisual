/** A/B 실험 랩. */
import type { LabRun } from '@vibisual/shared';
import { requestJson, requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { API_BASE } from './storeRequests.js';
import type { LabVariantConfig } from '@vibisual/shared';
import type { SetGraph } from './graphState.js';

export interface LabRunSlice {
  // ─── §5.18 — 에이전트 랩 (같은 과제를 설정만 바꿔 N벌 → 비교 표 → 승격) ───
  /** 랩 목록 (서버 스냅샷). 현재 프로젝트 필터로 렌더. */
  labRuns: LabRun[];
  /** 스냅샷 반영. 드래그 중인 랩의 좌표는 로컬 값으로 보호한다(스펙 보드와 같은 규칙). */
  applyLabRuns: (list: LabRun[]) => void;
  patchLabRunLocal: (id: string, updates: Partial<LabRun>) => void;
  draggingLabRunIds: string[];
  setLabRunDragLock: (id: string, on: boolean) => void;
  /** 선택된 랩 ID — Delete 키 대상. 다른 선택과 배타. */
  selectedLabRunId: string | null;
  selectLabRun: (id: string | null) => void;
  /** 랩 보드 패널(전체 화면)에서 열려 있는 랩 ID. null 이면 닫힘. */
  labPanelOpenId: string | null;
  openLabPanel: (id: string) => void;
  closeLabPanel: () => void;
  createLabRun: (input: { projectName: string; x: number; y: number; title?: string }) => Promise<LabRun | null>;
  updateLabRun: (
    id: string,
    updates: Partial<Pick<LabRun, 'x' | 'y' | 'width' | 'height' | 'title' | 'task' | 'acceptanceCriteria' | 'baseAgentId' | 'preservePinned'>>,
  ) => Promise<LabRun | null>;
  /** 변형 목록 통째 교체(패널 편집 결과). 이미 측정된 결과는 서버가 지킨다. */
  setLabVariants: (id: string, variants: { id?: string; label?: string; config?: LabVariantConfig }[]) => Promise<void>;
  addLabVariant: (id: string, label?: string, config?: LabVariantConfig) => Promise<void>;
  removeLabVariant: (id: string, variantId: string) => Promise<void>;
  /** 변형마다 워크트리 + 카드 + 과제 발사. `variantIds` 를 주면 그 줄만. */
  startLabRun: (id: string, variantIds?: string[]) => Promise<boolean>;
  /** 이긴 줄의 설정을 그 에이전트의 기본값으로. */
  promoteLabVariant: (id: string, variantId: string, targetAgentId?: string) => Promise<boolean>;
  /** 핀이면 서버가 409 로 거절한다 — 낙관 제거 없이 결과를 돌려준다. */
  deleteLabRun: (id: string) => Promise<boolean>;
}

export const createLabRunSlice = (set: SetGraph): LabRunSlice => ({
  // ─── §5.18 에이전트 랩 (스펙 보드 패턴 — 낙관 반영 + 드래그 락이 한 쌍) ───
  labRuns: [],
  applyLabRuns: (list) => set((s) => {
    const keepSelected = s.selectedLabRunId !== null && list.some((r) => r.id === s.selectedLabRunId)
      ? s.selectedLabRunId
      : null;
    // 패널이 열려 있던 랩이 사라졌으면 패널도 닫는다(빈 오버레이가 남지 않게).
    const keepOpen = s.labPanelOpenId !== null && list.some((r) => r.id === s.labPanelOpenId)
      ? s.labPanelOpenId
      : null;
    if (s.draggingLabRunIds.length === 0) {
      return { labRuns: list, selectedLabRunId: keepSelected, labPanelOpenId: keepOpen };
    }
    const locked = new Map<string, LabRun>();
    for (const id of s.draggingLabRunIds) {
      const local = s.labRuns.find((r) => r.id === id);
      if (local) locked.set(id, local);
    }
    if (locked.size === 0) {
      return { labRuns: list, selectedLabRunId: keepSelected, labPanelOpenId: keepOpen };
    }
    return {
      labRuns: list.map((r) => {
        const local = locked.get(r.id);
        if (!local) return r;
        return { ...r, x: local.x, y: local.y, width: local.width, height: local.height };
      }),
      selectedLabRunId: keepSelected,
      labPanelOpenId: keepOpen,
    };
  }),
  patchLabRunLocal: (id, updates) => set((s) => ({
    labRuns: s.labRuns.map((r) => (r.id === id ? { ...r, ...updates } : r)),
  })),
  draggingLabRunIds: [],
  setLabRunDragLock: (id, on) => set((s) => {
    const has = s.draggingLabRunIds.includes(id);
    if (on && !has) return { draggingLabRunIds: [...s.draggingLabRunIds, id] };
    if (!on && has) return { draggingLabRunIds: s.draggingLabRunIds.filter((x) => x !== id) };
    return s;
  }),
  selectedLabRunId: null,
  // 다른 선택과 배타 — 캔버스의 선택은 언제나 하나여야 Delete 키가 무엇을 지울지 헷갈리지 않는다.
  selectLabRun: (id) => set({
    selectedLabRunId: id,
    selectedNodeId: null,
    selectIntentId: id,
    selectedTaskEdgeId: null,
    selectedCommentBoxId: null,
    selectedCaptureBubbleId: null,
    selectedAppBubbleId: null,
    selectedPlayBubbleId: null,
    selectedSpecDocId: null,
  }),
  labPanelOpenId: null,
  openLabPanel: (id) => set({ labPanelOpenId: id }),
  closeLabPanel: () => set({ labPanelOpenId: null }),
  createLabRun: async (input) => {
    const made = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs`, 'POST', input);
    const run = made.ok ? made.data?.data ?? null : null;
    if (run) {
      set((s) => (s.labRuns.some((r) => r.id === run.id) ? s : { labRuns: [...s.labRuns, run] }));
    }
    return run;
  },
  updateLabRun: async (id, updates) => {
    // 과제·합격 기준은 패널이 칸 옆에서 저장 실패를 말한다(`LabPanel`). 나머지 칸은 알림이 말한다.
    const typed = updates.task !== undefined || updates.acceptanceCriteria !== undefined;
    if (!typed) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? { ...r, ...updates } : r)) }));
    const saved = await (typed ? requestJson : requestNotify)<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}`, 'PATCH', updates);
    if (!saved.ok) return null;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
    return run ?? null;
  },
  setLabVariants: async (id, variants) => {
    const saved = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}/variants`, 'PUT', { variants });
    if (!saved.ok) return;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
  },
  addLabVariant: async (id, label, config) => {
    const saved = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}/variants`, 'POST', { ...(label ? { label } : {}), ...(config ? { config } : {}) });
    if (!saved.ok) return;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
  },
  removeLabVariant: async (id, variantId) => {
    const saved = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}/variants/${variantId}`, 'DELETE');
    if (!saved.ok) return;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
  },
  startLabRun: async (id, variantIds) => {
    const saved = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}/start`, 'POST', variantIds ? { variantIds } : {});
    if (!saved.ok) return false;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
    return true;
  },
  promoteLabVariant: async (id, variantId, targetAgentId) => {
    const saved = await requestNotify<{ data?: LabRun } | undefined>(`${API_BASE}/api/lab-runs/${id}/variants/${variantId}/promote`, 'POST', targetAgentId ? { targetAgentId } : {});
    if (!saved.ok) return false;
    const run = saved.data?.data;
    if (run) set((s) => ({ labRuns: s.labRuns.map((r) => (r.id === id ? run : r)) }));
    return true;
  },
  deleteLabRun: async (id) => {
    const gone = await requestNotify(`${API_BASE}/api/lab-runs/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!gone.ok) return false; // 409 = 핀으로 보호됨, 404 = 이미 없음
    set((s) => ({
      labRuns: s.labRuns.filter((r) => r.id !== id),
      selectedLabRunId: s.selectedLabRunId === id ? null : s.selectedLabRunId,
      labPanelOpenId: s.labPanelOpenId === id ? null : s.labPanelOpenId,
    }));
    return true;
  },
});
