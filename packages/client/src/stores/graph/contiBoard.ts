/** 콘티 보드와 그림 크게 보기. */
import i18n from '../../i18n/index.js';
import { requestNotify, requestQuiet } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { workspaceImageFileKey } from './imageLightbox.js';
import { API_BASE } from './storeRequests.js';
import type { ContiRenderStatus, StoryboardPresetId } from '@vibisual/shared';
import type { ImageLightboxState, ImageLightboxOrigin, ImageLightboxAttachment, ImageLightboxWorkspaceFile } from './imageLightbox.js';
import type { SetGraph } from './graphState.js';

export interface ContiBoardSlice {
  /** 콘티 보드 패널 — 더블 클릭 시 활성 콘티 ID 설정. null=닫힘. */
  contiBoardOpen: { agentId: string; contiId: string } | null;
  openContiBoard: (agentId: string, contiId: string) => void;
  closeContiBoard: () => void;
  /** 첨부 이미지 라이트박스(null = 닫힘, 영속 ❌). §5.5 #17-25 — 어느 첨부를 열었는지 알아야 주석본이 그 자리를 교체한다. */
  imageLightbox: ImageLightboxState | null;
  openImageLightbox: (url: string, origin: ImageLightboxOrigin, attachment?: ImageLightboxAttachment, workspace?: ImageLightboxWorkspaceFile) => void;
  closeImageLightbox: (expected?: ImageLightboxState) => void;
  /**
   * §5.5 #17-25 ④-1 — 라이트박스가 워크스페이스 이미지를 덮어쓴 시각(상대 경로별).
   * 편집창은 이 값이 바뀌면 그 파일을 다시 읽어 방금 그린 표시를 화면에 올린다.
   */
  workspaceImageSavedAt: Record<string, number>;
  markWorkspaceImageSaved: (root: string, relPath: string) => void;
  /** 콘티 생성 in-flight (agentId Set) — UX 스피너용. 완료 시 자동 제거. */
  contiGenerating: Record<string, true>;
  /** 사용자가 "새 콘티 생성" 버튼 누름 — 서버 POST /api/conti/generate. */
  generateConti: (agentId: string) => Promise<void>;
  /** 콘티 element patch — 서버 POST /api/conti/:id/patch-element. */
  patchContiElement: (contiId: string, frameId: string, elementId: string, prompt: string) => Promise<boolean>;
  /** 콘티 frame append — 서버 POST /api/conti/:id/frames. */
  addContiFrame: (contiId: string, title?: string, action?: string) => Promise<void>;
  /** 콘티 frame 삭제 — 서버 DELETE /api/conti/:id/frames/:idx. */
  deleteContiFrame: (contiId: string, frameIndex: number) => Promise<void>;
  /** 콘티 frame title/action patch — 서버 PATCH /api/conti/:id/frames/:idx. */
  patchContiFrame: (contiId: string, frameIndex: number, updates: { title?: string; action?: string }) => Promise<void>;
  /** §5.3 #28 — 콘티 frame 드래그앤드롭 순서 변경 — 서버 POST /api/conti/:id/frames/reorder. */
  reorderContiFrame: (contiId: string, fromIndex: number, toIndex: number) => Promise<void>;
  /**
   * §5.13 (Q) — 대본에서 콘티 생성 — 서버 POST /api/conti/from-script.
   * 성공하면 새 콘티, 실패하면 사유 한 줄을 돌려준다(화면이 그대로 보여 준다).
   */
  generateContiFromScript: (
    agentId: string,
    script: string,
    presetId: StoryboardPresetId,
    frameCount?: number,
  ) => Promise<{ ok: true; contiId: string } | { ok: false; error: string }>;
  /** §5.13 (Q) — 대본 콘티 생성 진행 중인 에이전트(버튼 스피너용). */
  contiScriptGenerating: Record<string, true>;
  /** §5.13 (Q) — 출력 프리셋 지정 — 서버 PATCH /api/conti/:id. */
  setContiPreset: (contiId: string, presetId: StoryboardPresetId) => Promise<void>;
  /** §5.13 (Q) — 콘티를 받아 간 앱의 산출물 기록 — 서버 POST /api/conti/:id/render-link. */
  linkContiRender: (
    contiId: string,
    link: { appId: string; docId: string; jobId?: string; presetId: StoryboardPresetId; status?: ContiRenderStatus; error?: string },
  ) => Promise<void>;
  /** element patch in-flight (`${cid}::${fid}::${eid}`) — 인라인 팝업 스피너용. */
  contiElementPatching: Record<string, true>;
}

export const createContiBoardSlice = (set: SetGraph): ContiBoardSlice => ({
  contiBoardOpen: null,
  imageLightbox: null,
  workspaceImageSavedAt: {},
  contiGenerating: {},
  contiElementPatching: {},
  openContiBoard: (agentId, contiId) => set({ contiBoardOpen: { agentId, contiId } }),
  closeContiBoard: () => set({ contiBoardOpen: null }),
  openImageLightbox: (url, origin, attachment, workspace) =>
    set({
      imageLightbox: {
        url,
        origin: { slot: origin.slot, cell: origin.cell },
        ...(attachment ? { attachment } : {}),
        ...(workspace ? { workspace } : {}),
      },
    }),
  closeImageLightbox: (expected) => set((s) =>
    expected && s.imageLightbox !== expected ? s : { imageLightbox: null }),
  markWorkspaceImageSaved: (root, relPath) =>
    set((s) => {
      const key = workspaceImageFileKey(root, relPath);
      return { workspaceImageSavedAt: { ...s.workspaceImageSavedAt,
        [key]: Math.max(Date.now(), (s.workspaceImageSavedAt[key] ?? 0) + 1) } };
    }),
  generateConti: async (agentId) => {
    set((s) => ({ contiGenerating: { ...s.contiGenerating, [agentId]: true } }));
    await requestNotify(`${API_BASE}/api/conti/generate?agentId=${encodeURIComponent(agentId)}`, 'POST');
    set((s) => {
      const next = { ...s.contiGenerating };
      delete next[agentId];
      return { contiGenerating: next };
    });
  },
  patchContiElement: async (contiId, frameId, elementId, prompt) => {
    const key = `${contiId}::${frameId}::${elementId}`;
    set((s) => ({ contiElementPatching: { ...s.contiElementPatching, [key]: true } }));
    const sent = await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/patch-element`, 'POST', { frameId, elementId, prompt });
    set((s) => {
      const next = { ...s.contiElementPatching };
      delete next[key];
      return { contiElementPatching: next };
    });
    return sent.ok;
  },
  addContiFrame: async (contiId, title, action) => {
    await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/frames`, 'POST', { title, action });
  },
  deleteContiFrame: async (contiId, frameIndex) => {
    await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/frames/${frameIndex}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  },
  patchContiFrame: async (contiId, frameIndex, updates) => {
    await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/frames/${frameIndex}`, 'PATCH', updates);
  },
  reorderContiFrame: async (contiId, fromIndex, toIndex) => {
    if (fromIndex === toIndex) return;
    // 낙관적 로컬 업데이트 — 서버 응답 전에 화면이 즉시 튐. 다음 snapshot 으로 reconcile.
    set((state) => {
      const c = state.contis[contiId];
      if (!c) return state;
      if (fromIndex < 0 || fromIndex >= c.frames.length) return state;
      if (toIndex < 0 || toIndex >= c.frames.length) return state;
      const nextFrames = [...c.frames];
      const [moved] = nextFrames.splice(fromIndex, 1);
      if (!moved) return state;
      nextFrames.splice(toIndex, 0, moved);
      return { contis: { ...state.contis, [contiId]: { ...c, frames: nextFrames } } };
    });
    await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/frames/reorder`, 'POST', { fromIndex, toIndex });
  },
  contiScriptGenerating: {},
  generateContiFromScript: async (agentId, script, presetId, frameCount) => {
    set((s) => ({ contiScriptGenerating: { ...s.contiScriptGenerating, [agentId]: true } }));
    try {
      const r = await fetch(`${API_BASE}/api/conti/from-script`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ agentId, script, presetId, ...(frameCount ? { frameCount } : {}) }),
      });
      const body = (await r.json()) as { ok?: boolean; error?: string; conti?: { id: string } };
      if (!r.ok || !body.ok || !body.conti) {
        return { ok: false as const, error: body.error ?? i18n.t('common.msg.requestFailed', { status: r.status }) };
      }
      return { ok: true as const, contiId: body.conti.id };
    } catch (err) {
      return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
    } finally {
      set((s) => {
        const next = { ...s.contiScriptGenerating };
        delete next[agentId];
        return { contiScriptGenerating: next };
      });
    }
  },
  setContiPreset: async (contiId, presetId) => {
    // 낙관적 로컬 반영 — 셀렉터가 즉시 바뀌고 다음 snapshot 으로 reconcile.
    set((s) => {
      const c = s.contis[contiId];
      if (!c) return s;
      return { contis: { ...s.contis, [contiId]: { ...c, presetId } } };
    });
    await requestNotify(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}`, 'PATCH', { presetId });
  },
  linkContiRender: async (contiId, link) => {
    // 조용히 — 렌더가 걸린 뒤 따라가는 표시용 기록이라, 못 남겨도 시킨 렌더는 이미 돈다.
    await requestQuiet(`${API_BASE}/api/conti/${encodeURIComponent(contiId)}/render-link`, 'POST', link);
  },
});
