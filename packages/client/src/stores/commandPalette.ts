import { create } from 'zustand';
import { pushRecent } from '../components/Palette/paletteModel.js';

/** §5.4 #43 — 명령 찾기의 열림·최근 기록. 창마다 따로고 저장하지 않는다. */
interface CommandPaletteState {
  open: boolean;
  /** 열기 직전 초점이 있던 자리 — 편집기·터미널 명령은 그 칸이 대상이다. */
  origin: HTMLElement | null;
  /** 최근에 실행한 줄 id(최근 것 먼저). */
  recent: readonly string[];
  /** 불렀는데 할 일이 없던 명령의 이름 — 아래에 한 줄로 알린다. */
  idleName: string | null;
  openPalette: (origin?: HTMLElement | null) => void;
  close: () => void;
  noteRun: (rowId: string) => void;
  setIdleName: (name: string | null) => void;
}

export const useCommandPaletteStore = create<CommandPaletteState>((set) => ({
  open: false,
  origin: null,
  recent: [],
  idleName: null,
  openPalette: (origin = null) => set({ open: true, origin, idleName: null }),
  close: () => set({ open: false }),
  noteRun: (rowId) => set((s) => ({ recent: pushRecent(s.recent, rowId) })),
  setIdleName: (idleName) => set({ idleName }),
}));
