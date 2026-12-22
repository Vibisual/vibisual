/** §5.5 #17-17 — 무대에서 사용자가 옮긴 자리와 그은 선. */
import { addCut, addCuts, addWire, removeWire, removeWiresOf, pruneWires, type GoalWire } from '../../components/IDE/goalDropTarget.js';
import { loadJSON, saveJSON, GOAL_NODE_LAYOUT_KEY, GOAL_LAYOUT_SESSIONS_MAX, GOAL_WIRES_KEY, GOAL_CUTS_KEY, saveSessionWires } from './storage.js';
import { type GoalPinSide } from '../../components/IDE/goalDropTarget.js';
import type { SetGraph } from './graphState.js';

export interface GoalStageSlice {
  /**
   * §5.5 #17-17 ⑭(d) — 무대 캔버스에서 손으로 놓은 노드 자리 (`세션id` → `단계id` → 좌표).
   * localStorage 영속 · 서버 미전달(폭·밀도와 같은 축). 비어 있는 단계는 ⑪(f) 의 파생 배치를 쓴다.
   */
  goalNodeLayout: Record<string, Record<string, { x: number; y: number }>>;
  setGoalNodePosition: (sessionId: string, stepId: string, pos: { x: number; y: number }) => void;
  /**
   * §5.5 #17-17 ⑰(a) — 노드 **하나**의 저장 좌표만 지운다. [나란히 놓기]/[줄에서 떼기]가 쓴다 —
   * 행이 바뀐 노드는 파생 자리(왼쪽 이웃 옆 / 다음 줄)로 돌아가야 붙고 뗀 것이 보인다.
   */
  forgetGoalNodePosition: (sessionId: string, stepId: string) => void;
  /** ⑭(d) — [자동 정렬]. 그 세션의 저장 좌표를 지우면 파생 배치가 그대로 돌아온다. */
  clearGoalNodeLayout: (sessionId: string) => void;
  /**
   * §5.5 #17-17 ㉖(c) — 무대에서 **사용자가 그은 선**(`세션id` → 선 목록). 무대의 선은 이것뿐이다 — 차례(⑰(a))로 선을 짓지 않는다.
   * `goalNodeLayout` 과 같은 축: localStorage 영속 · 서버 미전달 · 세션 키 상한.
   */
  goalWires: Record<string, GoalWire[]>;
  /** ㉖(c) — 핀에서 핀으로 하나 긋는다. 중복·자기 자신·순환은 순수 함수(`addWire`)가 막는다. */
  addGoalWire: (sessionId: string, source: string, target: string) => void;
  /** ㉖(e) — 선 하나를 끊는다(선 끝을 잡아 빈 자리에 놓았을 때). */
  removeGoalWire: (sessionId: string, source: string, target: string) => void;
  /**
   * ㉖(e)(h) — 그 단계에 붙은 선을 끊는다. `side` 를 주면 **그 핀의 선만**(위 핀은 들어오는 선,
   * 아래 핀은 나가는 선), 주지 않으면 양쪽 전부다 — 노드 메뉴 [선 끊기] · 단계 삭제.
   */
  clearGoalWiresOf: (sessionId: string, stepId: string, side?: GoalPinSide) => void;
  /** ㉖(c) — 양 끝이 지금 목록에 없는 선은 저장고에서도 걷는다(그릴 수 없는 선이 쌓이지 않게). */
  pruneGoalWires: (sessionId: string, liveIds: readonly string[]) => void;
  /**
   * §5.5 #17-17 ㉖(h)-3 — 무대에서 **사용자가 끊은 자리** — `goalWires` 의 대칭(그은 선은 관계를 더하고 이것은 차례가 그린 관계를 뺀다).
   * 같은 축(localStorage · 서버 미전달 · 세션 키 상한). 차례 자체는 건드리지 않는다(뒤섞으면 ⑲ 의 오염이 재발한다).
   */
  goalCuts: Record<string, GoalWire[]>;
  /** ㉖(h)-3 — 선 하나를 끊는다(선 끝을 빈 자리에 놓기 · 그은 선이 아니라 차례가 그린 선이어도). */
  addGoalCut: (sessionId: string, source: string, target: string) => void;
  /** ㉖(h)-3 — 핀·노드 메뉴에서 끊는다 — 그 자리에 걸린 쌍이 팬아웃·팬인이라 여럿일 수 있다. */
  addGoalCuts: (sessionId: string, pairs: readonly GoalWire[]) => void;
  /** ㉖(h)-3 — 같은 쌍을 다시 이으면 끊은 자리도 함께 풀린다(선 긋기 한 손짓이 되살린다). */
  removeGoalCut: (sessionId: string, source: string, target: string) => void;
  /** ㉖(h)-3 — 양 끝이 지금 목록에 없는 끊은 자리는 걷는다(`pruneGoalWires` 와 같은 규율). */
  pruneGoalCuts: (sessionId: string, liveIds: readonly string[]) => void;
}

export const createGoalStageSlice = (set: SetGraph): GoalStageSlice => ({
  goalNodeLayout: loadJSON<Record<string, Record<string, { x: number; y: number }>>>(GOAL_NODE_LAYOUT_KEY, {}),
  setGoalNodePosition: (sessionId, stepId, pos) => set((s) => {
    if (!sessionId || !stepId || !Number.isFinite(pos.x) || !Number.isFinite(pos.y)) return s;
    const cur = s.goalNodeLayout[sessionId];
    if (cur?.[stepId]?.x === pos.x && cur[stepId]?.y === pos.y) return s;
    // 손댄 세션을 **뒤로 다시 꽂는다** — 객체 키는 넣은 차례를 지키므로 이것만으로 앞이 가장 오래된 것이 된다.
    const next: Record<string, Record<string, { x: number; y: number }>> = {};
    for (const [key, value] of Object.entries(s.goalNodeLayout)) {
      if (key !== sessionId) next[key] = value;
    }
    next[sessionId] = { ...(cur ?? {}), [stepId]: { x: pos.x, y: pos.y } };
    for (const stale of Object.keys(next).slice(0, Math.max(0, Object.keys(next).length - GOAL_LAYOUT_SESSIONS_MAX))) {
      delete next[stale];
    }
    saveJSON(GOAL_NODE_LAYOUT_KEY, next);
    return { goalNodeLayout: next };
  }),
  forgetGoalNodePosition: (sessionId, stepId) => set((s) => {
    const cur = s.goalNodeLayout[sessionId];
    if (!cur || !(stepId in cur)) return s;
    const { [stepId]: _dropped, ...rest } = cur;
    const next = { ...s.goalNodeLayout, [sessionId]: rest };
    saveJSON(GOAL_NODE_LAYOUT_KEY, next);
    return { goalNodeLayout: next };
  }),
  clearGoalNodeLayout: (sessionId) => set((s) => {
    if (!s.goalNodeLayout[sessionId]) return s;
    const next = { ...s.goalNodeLayout };
    delete next[sessionId];
    saveJSON(GOAL_NODE_LAYOUT_KEY, next);
    return { goalNodeLayout: next };
  }),
  goalWires: loadJSON<Record<string, GoalWire[]>>(GOAL_WIRES_KEY, {}),
  addGoalWire: (sessionId, source, target) => set((s) => {
    if (!sessionId) return s;
    const cur = s.goalWires[sessionId] ?? [];
    const next = addWire(cur, source, target);
    // 순수 함수가 **같은 배열**을 돌려주면 바뀐 것이 없다는 뜻이다 — 저장도 리렌더도 하지 않는다.
    if (next === cur) return s;
    return { goalWires: saveSessionWires(s.goalWires, sessionId, next, GOAL_WIRES_KEY) };
  }),
  removeGoalWire: (sessionId, source, target) => set((s) => {
    const cur = s.goalWires[sessionId];
    if (!cur) return s;
    const next = removeWire(cur, source, target);
    if (next === cur) return s;
    return { goalWires: saveSessionWires(s.goalWires, sessionId, next, GOAL_WIRES_KEY) };
  }),
  clearGoalWiresOf: (sessionId, stepId, side) => set((s) => {
    const cur = s.goalWires[sessionId];
    if (!cur) return s;
    const next = removeWiresOf(cur, stepId, side);
    if (next === cur) return s;
    return { goalWires: saveSessionWires(s.goalWires, sessionId, next, GOAL_WIRES_KEY) };
  }),
  pruneGoalWires: (sessionId, liveIds) => set((s) => {
    const cur = s.goalWires[sessionId];
    if (!cur || cur.length === 0) return s;
    const next = pruneWires(cur, liveIds);
    if (next === cur) return s;
    return { goalWires: saveSessionWires(s.goalWires, sessionId, next, GOAL_WIRES_KEY) };
  }),
  goalCuts: loadJSON<Record<string, GoalWire[]>>(GOAL_CUTS_KEY, {}),
  addGoalCut: (sessionId, source, target) => set((s) => {
    if (!sessionId) return s;
    const cur = s.goalCuts[sessionId] ?? [];
    const next = addCut(cur, source, target);
    if (next === cur) return s;
    return { goalCuts: saveSessionWires(s.goalCuts, sessionId, next, GOAL_CUTS_KEY) };
  }),
  addGoalCuts: (sessionId, pairs) => set((s) => {
    if (!sessionId || pairs.length === 0) return s;
    const cur = s.goalCuts[sessionId] ?? [];
    const next = addCuts(cur, pairs);
    if (next === cur) return s;
    return { goalCuts: saveSessionWires(s.goalCuts, sessionId, next, GOAL_CUTS_KEY) };
  }),
  removeGoalCut: (sessionId, source, target) => set((s) => {
    const cur = s.goalCuts[sessionId];
    if (!cur) return s;
    const next = removeWire(cur, source, target);
    if (next === cur) return s;
    return { goalCuts: saveSessionWires(s.goalCuts, sessionId, next, GOAL_CUTS_KEY) };
  }),
  pruneGoalCuts: (sessionId, liveIds) => set((s) => {
    const cur = s.goalCuts[sessionId];
    if (!cur || cur.length === 0) return s;
    const next = pruneWires(cur, liveIds);
    if (next === cur) return s;
    return { goalCuts: saveSessionWires(s.goalCuts, sessionId, next, GOAL_CUTS_KEY) };
  }),
});
