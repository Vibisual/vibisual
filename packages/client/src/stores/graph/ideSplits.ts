/** §5.5 #17-34 — 활성 세션과 창 안 분할. */
import { switchEditorTabScope, pruneEditorTabScopes } from '../editorTabScope.js';
import { adjacentCellId, cellIdForSession, closeCell, dropOnCell, findCell, listCells, makeCell, pruneCells, type SplitNode } from '../../components/IDE/splitLayout.js';
import { saveJSON, ACK_SUBAGENTS_KEY } from './storage.js';
import { commitIDESplit } from './ideOverlayState.js';
import { resolvePaneKey } from './idePaneSelectors.js';
import { notifyAgentTurnAck } from './storeRequests.js';
import type { GraphState } from './graphState.js';
import type { SplitDropSide } from '../../components/IDE/splitDrop.js';
import type { IDESplitState } from './ideOverlayState.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface IDESplitSlice {
  setIDEActiveSession: (sessionId: string | null, paneKey?: string | null) => void;
  /** §5.5 #17-34 — 창 **안**의 화면 분할. 키 = 그 IDE 창의 슬롯 키(창마다 따로). 항목이 없으면 분할 없음. */
  ideSplits: Record<string, IDESplitState>;
  /**
   * §5.5 #17-34 — 세션을 칸의 한 변(또는 가운데)에 떨군다.
   * `cellId=null` 이면 아직 안 나뉜 창 전체가 대상(첫 분할 — 지금 보던 세션이 반대쪽 칸이 된다).
   * `fromCellId` 를 주면 그 칸을 **옮기는** 것이라 칸 수가 늘지 않는다(원본 칸은 함께 닫힌다).
   */
  dropSessionOnIDECell: (
    slotKey: string,
    cellId: string | null,
    side: SplitDropSide,
    sessionId: string | null,
    fromCellId?: string | null,
  ) => void;
  /** §5.5 #17-34 — 칸 하나 닫기. 세션은 그대로 살아 있고 화면에서만 물러난다(탭바에 그대로 남는다). */
  closeIDESplitCell: (slotKey: string, cellId: string) => void;
  /** §5.5 #17-34 — 초점 칸 지정. 창 단위 단축키(Ctrl+F·Ctrl+휠)와 탭바 선택이 이 칸을 따라간다. */
  focusIDESplitCell: (slotKey: string, cellId: string) => void;
  /** §5.5 #17-34 — 손잡이 드래그 결과를 그대로 앉힌다(비율 계산은 `splitLayout` 순수 모듈이 한다). */
  setIDESplitLayout: (slotKey: string, layout: SplitNode) => void;
  /** §5.5 #17-34 — 사라진 세션을 문 칸을 걷어낸다. 바뀐 게 없으면 아무 일도 하지 않는다(되풀이 ❌). */
  syncIDESplitCells: (slotKey: string, validSessionIds: readonly string[]) => void;
  /** §5.5 #17-34 — 분할 해제. 초점 칸이 보던 세션 한 화면으로 되돌아간다. */
  resetIDESplit: (slotKey: string) => void;
  /** 커스텀 에이전트 버블이 표시할 "선택된 sub" 영구 맵 (agentId → subId).
   *  IDE 오버레이가 닫혀도 유지 — 버블의 context 게이지/라벨 override 소스. */
  selectedSubByAgent: Record<string, string>;
  selectSubForAgent: (agentId: string, subId: string) => void;
}

export const createIDESplitSlice = (set: SetGraph, get: GetGraph): IDESplitSlice => ({
  setIDEActiveSession: (sessionId, paneKey) => {
    // §2.4 — 세션을 앞으로 세우는 **모든 길**이 이 액션으로 모이므로 주황불 확인을 여기 붙인다.
    // **걷기 전에 자국부터** — 안 남기면 탭 도트가 초록에서 회색으로 한 프레임에 건너뛴다.
    if (sessionId) get().markSessionAckGlow(sessionId);
    if (sessionId) get().acknowledgeUsageLimit({ subAgentIds: [sessionId] });
    set((s) => {
      const key = resolvePaneKey(s, paneKey);
      if (!key) return {};
      const cur = s.ideOverlays[key];
      if (!cur) return {};
      // §5.5 #17-27 ⑯ — 세션이 바뀌면 탭 줄도 함께 간다(고정이 켜져 있으면 지금 탭이 따라간다).
      //   여는 손잡이가 사이드바·스트림·북마크로 여럿이라 여기 한 곳에서 갈아야 어긋나지 않는다.
      const scoped = switchEditorTabScope(cur, cur.activeSessionId, sessionId);
      // 사라진 세션이 접어 둔 탭은 다시는 펴지지 않는다 — 세션 목록을 아는 이 자리에서 걷는다.
      //   목록이 아직 안 온 찰나(빈 배열)에는 손대지 않는다(멀쩡한 묶음을 통째로 날리지 않게).
      const live = cur.agentId ? (s.subAgents[cur.agentId] ?? []) : [];
      const editorTabsBySession = live.length > 0
        ? pruneEditorTabScopes(scoped.editorTabsBySession, live.map((x) => x.id))
        : scoped.editorTabsBySession;
      // §5.5 #17-17 ㉔ — 무대를 보던 중이면 세션을 옮겨도 **무대에 남는다** — ⑯ 의 세션별 탭 복원(파일 축)이 덮으면 지도가 사라진다.
      const stageStays = cur.stageOpen && cur.activeEditorPath === null;
      const activeEditorPath = stageStays ? null : scoped.activeEditorPath;
      const next: Partial<GraphState> = {
        ideOverlays: {
          ...s.ideOverlays,
          [key]: { ...cur, ...scoped, editorTabsBySession, activeEditorPath, activeSessionId: sessionId },
        },
      };
      // sticky 선택 맵 동시 업데이트 — IDE 오버레이가 닫혀도 버블이 이 선택을 유지
      if (cur.agentId && sessionId) {
        next.selectedSubByAgent = { ...s.selectedSubByAgent, [cur.agentId]: sessionId };
      }
      // 탭 클릭 = 완료 알림 확인 — 도트가 녹색이었으면 회색으로 전환되도록 ack 마킹
      if (sessionId && !s.acknowledgedSubAgents[sessionId]) {
        next.acknowledgedSubAgents = { ...s.acknowledgedSubAgents, [sessionId]: true };
        saveJSON(ACK_SUBAGENTS_KEY, next.acknowledgedSubAgents);
        notifyAgentTurnAck(s.subAgents, sessionId);
      }
      return next;
    });
  },
  // ─── §5.5 #17-34 창 안 화면 분할 ───
  // 모든 변형은 순수 모듈(`splitLayout`)이 트리를 만들고 `commitIDESplit` 이 앉힌다 —
  // "두 칸 이상일 때만 분할이 존재한다"는 규칙이 한 곳에만 있어야 화면이 어긋나지 않는다.
  ideSplits: {},
  dropSessionOnIDECell: (slotKey, cellId, side, sessionId, fromCellId) => set((s) => {
    const slot = s.ideOverlays[slotKey];
    if (!slot?.agentId) return {};
    // **이 창의 세션인가.** 창이 여럿이면 옆 창의 탭이 끌려 들어올 수 있는데, 그 칸은 다음 정리
    //   (`syncIDESplitCells`)에서 곧바로 걷혀 사용자 눈에는 "떨궜는데 사라졌다"로만 보인다.
    //   화면이 그 사실을 미리 말하고(미리보기 호박색), 스토어가 여기서 한 번 더 막는다.
    if (sessionId !== null && !(s.subAgents[slot.agentId] ?? []).some((x) => x.id === sessionId)) return {};
    const cur = s.ideSplits[slotKey];
    // 창이 다른 에이전트로 갈아 끼워졌으면 남아 있던 분할은 남의 것이다 — 새로 시작한다.
    const existing = cur && cur.agentId === slot.agentId ? cur : null;
    // 아직 안 나뉜 창이면 **지금 보고 있는 세션**이 첫 칸이 된다(떨군 세션이 그 옆에 선다).
    const base: SplitNode = existing?.layout ?? makeCell(slot.activeSessionId);
    const targetId = cellId ?? existing?.focusedCellId ?? listCells(base)[0]?.id ?? '';
    // 이미 다른 칸에 떠 있는 세션을 떨구면 **복제가 아니라 옮기기**다. 같은 세션을 두 칸에 띄워
    //   얻는 것은 없고(같은 스트림 두 벌), CMD 세션이면 한 PTY 에 두 화면이 붙어 입력이 갈린다.
    //   아직 안 나뉜 창도 마찬가지다 — 지금 보고 있는 그 세션을 본문에 떨구면 같은 것이 두 칸에 뜬다.
    const dupCellId = cellIdForSession(base, sessionId);
    const from = fromCellId ?? dupCellId;
    if (from && from === targetId) return {}; // 제자리 드롭 — 아무 일도 없다.
    let layout = base;
    if (from && side !== 'center') {
      // 옮기기 — 원본을 **먼저** 닫아 칸 수가 늘지 않게 한다(상한에도 걸리지 않는다).
      const without = closeCell(layout, from);
      if (without && findCell(without, targetId)) layout = without;
    }
    const res = dropOnCell(layout, targetId, side, sessionId);
    if (!res) return {}; // 칸 상한 도달 — 화면이 그 사실을 따로 알린다.
    let next = res.layout;
    if (from && side === 'center') {
      const closed = closeCell(next, from);
      if (closed) next = closed;
    }
    return commitIDESplit(s, slotKey, slot.agentId, next, res.focusCellId);
  }),
  closeIDESplitCell: (slotKey, cellId) => set((s) => {
    const cur = s.ideSplits[slotKey];
    if (!cur) return {};
    const inherit = cur.focusedCellId === cellId ? adjacentCellId(cur.layout, cellId) : cur.focusedCellId;
    return commitIDESplit(s, slotKey, cur.agentId, closeCell(cur.layout, cellId), inherit);
  }),
  focusIDESplitCell: (slotKey, cellId) => set((s) => {
    const cur = s.ideSplits[slotKey];
    if (!cur || cur.focusedCellId === cellId) return {};
    if (!findCell(cur.layout, cellId)) return {};
    return { ideSplits: { ...s.ideSplits, [slotKey]: { ...cur, focusedCellId: cellId } } };
  }),
  setIDESplitLayout: (slotKey, layout) => set((s) => {
    const cur = s.ideSplits[slotKey];
    if (!cur) return {};
    return commitIDESplit(s, slotKey, cur.agentId, layout, cur.focusedCellId);
  }),
  syncIDESplitCells: (slotKey, validSessionIds) => set((s) => {
    const cur = s.ideSplits[slotKey];
    if (!cur) return {};
    const valid = new Set(validSessionIds);
    const pruned = pruneCells(cur.layout, (id) => valid.has(id));
    // `pruneCells` 는 걷어낸 게 없어도 새 객체를 돌려준다 — 참조로 비교하면 effect 가 서로를 깨워
    // 무한히 돈다. **무엇이 남았는가**로 비교한다.
    const before = listCells(cur.layout).map((c) => c.id).join('|');
    const after = pruned ? listCells(pruned).map((c) => c.id).join('|') : '';
    if (before === after) return {};
    return commitIDESplit(s, slotKey, cur.agentId, pruned, cur.focusedCellId);
  }),
  resetIDESplit: (slotKey) => set((s) => {
    const cur = s.ideSplits[slotKey];
    if (!cur) return {};
    const keep = (cur.focusedCellId ? findCell(cur.layout, cur.focusedCellId) : null) ?? listCells(cur.layout)[0] ?? null;
    return commitIDESplit(s, slotKey, cur.agentId, keep, keep?.id ?? null);
  }),
  selectedSubByAgent: {},
  selectSubForAgent: (agentId, subId) => set((s) => ({
    selectedSubByAgent: { ...s.selectedSubByAgent, [agentId]: subId },
  })),
});
