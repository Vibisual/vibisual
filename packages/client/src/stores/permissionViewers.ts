import { create } from 'zustand';
import type { PermissionViewer } from '../utils/permissionPlacement.js';

/**
 * §5.3 #12-1 「카드가 서는 자리」 — 이 창에서 지금 보이는 IDE 본문 칸들. 비영속 · 창(렌더러)마다 한 벌.
 * 칸이 스스로 등록·해제한다 — 창·분할·도킹 상태를 여기서 다시 계산하면 그쪽 규칙과 두 벌이 된다.
 */
interface PermissionViewersState {
  viewers: readonly PermissionViewer[];
  register: (viewer: PermissionViewer) => void;
  unregister: (key: string) => void;
}

export const usePermissionViewers = create<PermissionViewersState>((set) => ({
  viewers: [],
  register: (viewer) => set((s) => ({ viewers: [...s.viewers.filter((v) => v.key !== viewer.key), viewer] })),
  unregister: (key) => set((s) => (s.viewers.some((v) => v.key === key) ? { viewers: s.viewers.filter((v) => v.key !== key) } : s)),
}));
