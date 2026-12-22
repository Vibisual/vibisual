/** 캔버스에 놓는 Task Edge 와 메모 상자, 엣지 끌기의 진행 상태. */
import type { TaskEdge, CommentBox } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { canvasHistory } from '../canvasHistory.js';
import { API_BASE } from './storeRequests.js';
import type { TaskEdgeForwardMode } from '@vibisual/shared';
import type { TaskEdgeOptions, SetGraph, GetGraph } from './graphState.js';

export interface CanvasObjectSlice {
  createTaskEdge: (sourceAgentId: string, targetAgentId: string, command: string, forwardMode: TaskEdgeForwardMode, templateId: string | null, options?: TaskEdgeOptions) => void;
  updateTaskEdge: (id: string, updates: { command?: string; forwardMode?: TaskEdgeForwardMode } & TaskEdgeOptions) => void;
  deleteTaskEdge: (id: string) => void;
  /** 드래그/리사이즈 중인 Comment Box — loadSnapshot 이 이 박스들의 x/y/width/height 는 로컬 값으로 둔다(옛 스냅샷에 덮이면 박스가 튄다). */
  draggingCommentBoxIds: string[];
  /** 드래그/리사이즈 시작/종료 마킹. */
  setCommentBoxDragLock: (id: string, on: boolean) => void;
  /** 낙관적 업데이트 (드래그 중 위치 실시간 반영) — 서버 PATCH 후 덮어쓰기. */
  patchCommentBoxLocal: (id: string, updates: Partial<CommentBox>) => void;
  /** 서버 Comment Box 생성. 성공 시 서버 snapshot 으로 동기화. */
  createCommentBox: (input: {
    projectName: string;
    x: number;
    y: number;
    width: number;
    height: number;
    text?: string;
    color?: string;
    childNodeIds?: string[];
  }) => Promise<CommentBox | null>;
  /** 서버 Comment Box 업데이트 (PATCH). */
  updateCommentBox: (id: string, updates: Partial<Omit<CommentBox, 'id' | 'projectName' | 'createdAt' | 'updatedAt'>>) => Promise<void>;
  /** 서버 Comment Box 삭제. */
  deleteCommentBox: (id: string) => Promise<void>;
  /** Task Edge 연결 중인 소스 노드 ID (null이면 연결 안 함) */
  connectingFrom: string | null;
  /** 커스텀 Task Edge 연결 상태. `drag` = 테두리 pointerdown 뒤 버튼이 눌린 단계 · `follow` = 무효 드롭 뒤 버튼을 뗀 채 따라다니는 단계(다음 좌클릭에서 확정/취소). */
  taskEdgeDrag: { sourceId: string; mouseX: number; mouseY: number; phase: 'drag' | 'follow' } | null;
  startTaskEdgeDrag: (sourceId: string, mouseX: number, mouseY: number) => void;
  updateTaskEdgeDrag: (clientX: number, clientY: number) => void;
  setTaskEdgeDragFollow: () => void;
  endTaskEdgeDrag: () => void;
  /** Task Edge 편집 팝업 (아이콘 더블클릭 시 오픈).
   *  `projectName` = 연 순간의 활성 프로젝트 — 설정창은 그 프로젝트에 귀속된다(`taskEdgePopupOwner.ts`). */
  taskEdgeEditPopup: { edgeId: string; screenX: number; screenY: number; projectName: string | null } | null;
  openTaskEdgeEdit: (edgeId: string, screenX: number, screenY: number) => void;
  closeTaskEdgeEdit: () => void;

  /** Task Edge 편집 중 실시간 프리뷰 — 팝업에서 필드 바꿀 때 캔버스에 즉시 반영.
   * Save 확정 시 서버 스냅샷이 덮어쓰고, Cancel/unmount 시 clear. 서버 전송 없음. */
  taskEdgePreview: { edgeId: string; overrides: Partial<TaskEdge> } | null;
  setTaskEdgePreview: (edgeId: string, overrides: Partial<TaskEdge>) => void;
  clearTaskEdgePreview: () => void;
}

export const createCanvasObjectSlice = (set: SetGraph, get: GetGraph): CanvasObjectSlice => ({
  createTaskEdge: (sourceAgentId, targetAgentId, command, forwardMode, templateId, options) => {
    canvasHistory.record(get().activeProject, 'createEdge', requestNotify<{ data: TaskEdge }>(
      `${API_BASE}/api/task-edges`, 'POST', { sourceAgentId, targetAgentId, command, forwardMode, templateId, ...options },
    ).then((made) => (made.ok ? [{ kind: 'createEdge', edge: made.data.data }] : [])));
  },
  updateTaskEdge: (id, updates) => {
    void requestNotify(`${API_BASE}/api/task-edges/${id}`, 'PUT', updates);
  },
  deleteTaskEdge: (id) => {
    const edge = get().taskEdges[id];
    canvasHistory.record(get().activeProject, 'deleteEdge', requestNotify(`${API_BASE}/api/task-edges/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE)
      .then((gone) => (gone.ok && edge ? [{ kind: 'deleteEdge', edge }] : [])));
  },
  patchCommentBoxLocal: (id, updates) => set((s) => ({
    commentBoxes: s.commentBoxes.map((b) => (b.id === id ? { ...b, ...updates } : b)),
  })),
  draggingCommentBoxIds: [],
  setCommentBoxDragLock: (id, on) => set((s) => {
    const has = s.draggingCommentBoxIds.includes(id);
    if (on && !has) return { draggingCommentBoxIds: [...s.draggingCommentBoxIds, id] };
    if (!on && has) return { draggingCommentBoxIds: s.draggingCommentBoxIds.filter((x) => x !== id) };
    return s;
  }),
  createCommentBox: async (input) => {
    const request = requestNotify<{ data?: CommentBox } | undefined>(`${API_BASE}/api/comment-boxes`, 'POST', input)
      .then((made) => (made.ok ? made.data?.data ?? null : null));
    canvasHistory.record(get().activeProject, 'createBox', request.then((made) => (made ? [{ kind: 'createBox', box: made }] : [])));
    const box = await request;
    // WS snapshot 도착 전이라도 직후 호출자(예: recomputeBoxMembership) 가 박스를 찾을 수 있도록
    // 낙관적 로컬 삽입. 다음 snapshot 이 권위 값으로 자연스럽게 덮어쓴다.
    if (box) {
      set((s) => (s.commentBoxes.some((b) => b.id === box.id)
        ? s
        : { commentBoxes: [...s.commentBoxes, box] }));
    }
    return box;
  },
  updateCommentBox: async (id, updates) => {
    // 낙관적 로컬 패치 (드래그 종료 등 한방 업데이트용)
    set((s) => ({
      commentBoxes: s.commentBoxes.map((b) => (b.id === id ? { ...b, ...updates } : b)),
    }));
    await requestNotify(`${API_BASE}/api/comment-boxes/${id}`, 'PATCH', updates);
  },
  deleteCommentBox: async (id) => {
    const box = get().commentBoxes.find((b) => b.id === id);
    // 낙관적 로컬 제거
    set((s) => ({
      commentBoxes: s.commentBoxes.filter((b) => b.id !== id),
      selectedCommentBoxId: s.selectedCommentBoxId === id ? null : s.selectedCommentBoxId,
    }));
    // 서버에 닿지 못했으면 재연결 뒤 다음 snapshot 이 되돌려 놓는다.
    const gone = requestNotify(`${API_BASE}/api/comment-boxes/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    canvasHistory.record(get().activeProject, 'deleteBox', gone.then((done) => (done.ok && box ? [{ kind: 'deleteBox', box }] : [])));
    await gone;
  },
  connectingFrom: null,
  taskEdgeDrag: null,
  startTaskEdgeDrag: (sourceId, clientX, clientY) => set({
    taskEdgeDrag: { sourceId, mouseX: clientX, mouseY: clientY, phase: 'drag' },
    connectingFrom: sourceId,
  }),
  updateTaskEdgeDrag: (clientX, clientY) => set((s) =>
    s.taskEdgeDrag ? { taskEdgeDrag: { ...s.taskEdgeDrag, mouseX: clientX, mouseY: clientY } } : {},
  ),
  setTaskEdgeDragFollow: () => set((s) =>
    s.taskEdgeDrag ? { taskEdgeDrag: { ...s.taskEdgeDrag, phase: 'follow' } } : {},
  ),
  endTaskEdgeDrag: () => set({ taskEdgeDrag: null, connectingFrom: null }),
  taskEdgeEditPopup: null,
  // 연 프로젝트를 함께 적는다 — 그리는 쪽은 "스토어에 있나"가 아니라 이것으로 가른다(`taskEdgePopupOwner.ts`).
  openTaskEdgeEdit: (edgeId, screenX, screenY) => set({
    taskEdgeEditPopup: { edgeId, screenX, screenY, projectName: get().activeProject },
  }),
  closeTaskEdgeEdit: () => set({ taskEdgeEditPopup: null }),

  taskEdgePreview: null,
  setTaskEdgePreview: (edgeId, overrides) => set({ taskEdgePreview: { edgeId, overrides } }),
  clearTaskEdgePreview: () => set({ taskEdgePreview: null }),
});
