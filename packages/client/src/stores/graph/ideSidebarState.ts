/** IDE 사이드바의 뷰·접기와 우측 무대. */
import { loadJSON, saveJSON, IDE_STAGE_LIVE_KEY } from './storage.js';
import { settleDockGrowth } from './ideOverlayState.js';
import { resolvePaneKey } from './idePaneSelectors.js';
import type { SkillSharingEntry } from '@vibisual/shared';
import type { IDEViewType, IDEEditorRoomMemo, IDEEditorRoomGrowth } from './ideOverlayState.js';
import type { SetGraph } from './graphState.js';

export interface IDESidebarSlice {
  setIDEActiveView: (view: IDEViewType, paneKey?: string | null) => void;
  /** §5.5 #17-4 (엔진 탭) — 스킬 칸에서 고른 탭을 그 창 슬롯에 적는다. `null` 이면 기억을 지운다(자기 엔진 탭). */
  setIDESkillTab: (key: string, tab: SkillSharingEntry['sourceProvider'] | null, paneKey?: string | null) => void;
  /** §5.5 #17-27 ①-1 — 그 창이 판을 두고 넓힌 기억을 적는다(`null` 이면 지운다). */
  setIDEEditorRoom: (paneKey: string | null | undefined, memo: IDEEditorRoomMemo | null) => void;
  /** §5.5 #17-27 ①-1 — 판을 닫은 도크 창의 두께 기록을 돌려준다(되돌리기 · 기댄 옆 창에 넘기기 — `settleDockGrowth`). */
  settleIDEDockGrowth: (paneKey: string | null | undefined, rec: Extract<IDEEditorRoomGrowth, { kind: 'dock' }>) => void;
  toggleIDESidebar: (paneKey?: string | null) => void;
  /** §5.5 #17-17 ⑪(k) — 무대(단계 지도)를 우측에 열고 닫는다. `open` 을 안 주면 뒤집는다. */
  setIDEStageOpen: (open?: boolean, paneKey?: string | null) => void;
  /** §5.5 #17-17 ㉒(e) — 무대 실황 칸을 펴 두는가. localStorage 영속 · 서버 미전달(폭과 같은 축). */
  ideStageLive: boolean;
  setIdeStageLive: (open: boolean) => void;
}

export const createIDESidebarSlice = (set: SetGraph): IDESidebarSlice => ({
  setIDEActiveView: (view, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    return {
      ideOverlays: { ...s.ideOverlays, [key]: { ...cur, activeView: view } },
    };
  }),
  setIDESkillTab: (tabKey, tab, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    if ((cur.skillTabs?.[tabKey] ?? null) === tab) return {};
    const skillTabs = { ...cur.skillTabs };
    if (tab === null) delete skillTabs[tabKey];
    else skillTabs[tabKey] = tab;
    return {
      ideOverlays: { ...s.ideOverlays, [key]: { ...cur, skillTabs } },
    };
  }),
  setIDEEditorRoom: (paneKey, memo) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur || (cur.editorRoom ?? null) === memo) return {};
    return {
      ideOverlays: { ...s.ideOverlays, [key]: { ...cur, editorRoom: memo } },
    };
  }),
  settleIDEDockGrowth: (paneKey, rec) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    const cur = key ? s.ideOverlays[key] : undefined;
    if (!cur) return {};
    const next = settleDockGrowth(s.ideOverlays, cur, rec);
    return next ? { ideOverlays: next } : {};
  }),
  toggleIDESidebar: (paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    return {
      ideOverlays: { ...s.ideOverlays, [key]: { ...cur, sidebarCollapsed: !cur.sidebarCollapsed } },
    };
  }),
  // §5.5 #17-17 ⑪(k) · ㉔ — 무대 열고 닫기(`open` 없으면 뒤집는다). 무대는 우측 판의 **탭 하나**다 — 열면 앞으로 오고(활성 파일을 비운다),
  // 닫으면 남은 첫 파일 탭으로 돌아간다(안 그러면 빈 판). 무엇을 비추는가는 `activeEditorPath` 하나가 쥔다.
  setIDEStageOpen: (open, paneKey) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    // 인자 없는 [뷰 보기]는 **"지금 보이는가"**를 뒤집는다 — 무대가 열려 있어도 파일 탭을 비추면 그때 누른 것은 "보여 달라"다.
    const showing = cur.stageOpen && cur.activeEditorPath === null;
    const next = open ?? !showing;
    const activeEditorPath = next
      ? null
      : (cur.activeEditorPath ?? cur.editorFiles[0]?.relPath ?? null);
    if (cur.stageOpen === next && cur.activeEditorPath === activeEditorPath) return {};
    return { ideOverlays: { ...s.ideOverlays, [key]: { ...cur, stageOpen: next, activeEditorPath } } };
  }),
  ideStageLive: loadJSON<boolean>(IDE_STAGE_LIVE_KEY, true),
  setIdeStageLive: (open) => set((s) => {
    if (s.ideStageLive === open) return s;
    saveJSON(IDE_STAGE_LIVE_KEY, open);
    return { ideStageLive: open };
  }),
});
