/** §5.5 #17-6 — IDE 창의 자리와 크기. */
import { IDE_DOCK, cascadeFloatGeoms, clampDockSize, clampFloatGeom, defaultDockSize, tileFloatGeoms } from '../../components/IDE/ideDockLayout.js';
import { type IDEOverlayState } from './ideOverlayState.js';
import { resolvePaneKey, selectProjectIDEPanes, idePaneKeySeq } from './idePaneSelectors.js';
import { type FloatGeom, type IDEDockSide, type Viewport } from '../../components/IDE/ideDockLayout.js';
import type { IDEWindowLayoutKind } from './ideOverlayState.js';
import type { SetGraph } from './graphState.js';

export interface IDEWindowLayoutSlice {
  /**
   * §5.5 #17-1 — 창 접기/펴기. 접으면 안 그리고 자리도 안 먹는다. 펴면 붙던 변으로 돌아오며 맨 앞으로.
   * 접을 때는 그 창의 버블로 카메라도 옮긴다(focusNodeId).
   */
  setIDEPaneCollapsed: (paneKey: string, collapsed: boolean) => void;
  /**
   * §5.5 #17-1 — **하나만 남기고 본다**([창과 버블] 목록 줄 클릭) — 올리기만 하면 겹친 창 아래 묻힌다. 같은 프로젝트의 다른 창은 **접고**
   * (닫기는 편집 탭·상태를 지운다), 고른 창은 펴서 맨 앞으로, 카메라는 그 버블로(`setIDEPaneCollapsed` 와 같은 규율 — 살아 있는 버블만).
   */
  soloIDEPane: (paneKey: string) => void;
  /** §5.5 #17-1 — 떠 있는 창의 자리·크기. **끝났을 때만** 부른다(드래그·리사이즈 매 프레임이면 창 수만큼 리렌더). */
  setIDEPaneFloat: (paneKey: string | null | undefined, geom: FloatGeom) => void;
  /** §5.5 #17-1 — 최대화/복원(붙은 변은 그대로). 로컬 상태면 언마운트(프로젝트 탭 전환)에 사라지므로 스토어에 둔다. */
  setIDEPaneMaximized: (paneKey: string | null | undefined, maximized: boolean) => void;
  /** §5.5 #17-1 — 그 창을 어느 변에 붙일지(null 이면 뗀다). 같은 변 안 자리는 `order` 로 정한다. */
  setIDEPaneDock: (paneKey: string | null | undefined, dock: { side: IDEDockSide; size: number; order: number } | null) => void;
  /** 창 여러 개를 한 번에 늘어놓거나 한 칸에 모은다(언리얼 Window ▸ 레이아웃 관용). */
  applyIDEWindowLayout: (kind: IDEWindowLayoutKind, viewport: Viewport) => void;
  /** §5.5 #17-1 — 도크 두께. 같은 변에 붙은 창들은 한 칸을 나눠 쓰므로 **함께** 바뀐다. */
  setIDEDockSize: (paneKey: string | null | undefined, size: number) => void;
  /** §5.5 #17-1 — 같은 변에 쌓인 창들의 **몫**(가중치). 맵으로 받는다 — 이웃 두 칸을 따로 부르면 한 프레임 동안 합이 어긋난다. */
  setIDEDockSpans: (spans: Record<string, number>) => void;
}

export const createIDEWindowLayoutSlice = (set: SetGraph): IDEWindowLayoutSlice => ({
  applyIDEWindowLayout: (kind, vp) => set((state) => {
    const all = selectProjectIDEPanes(state).filter((o) => !!o.agentId);
    if (all.length === 0) return {};
    const epoch = state.ideLayoutEpoch + 1;
    const next = { ...state.ideOverlays };
    const write = (paneKey: string, patch: Partial<IDEOverlayState>): void => {
      const cur = next[paneKey];
      if (cur) next[paneKey] = { ...cur, ...patch };
    };

    if (kind === 'collapseAll' || kind === 'expandAll') {
      // 여기서는 카메라를 옮기지 않는다(창 하나를 접는 setIDEPaneCollapsed 와 다른 점) —
      //   한꺼번에 접는 창이 여럿이면 "그 창의 버블"이 하나로 정해지지 않는다.
      const collapsed = kind === 'collapseAll';
      for (const o of all) write(o.paneKey, { collapsed });
      return { ideOverlays: next, ideLayoutEpoch: epoch };
    }

    // 정리 대상은 **펴져 있는 창**뿐이다 — 접어 둔 창을 몰래 펴지 않는다(접기는 사용자의 뜻).
    const open = all
      .filter((o) => !o.collapsed)
      .sort((a, b) => idePaneKeySeq(a.paneKey) - idePaneKeySeq(b.paneKey));
    if (open.length === 0) return {};

    if (kind === 'undockAll') {
      // 자리는 그대로 두고 떼기만 한다 — 사용자가 잡아 둔 배치를 지우지 않는다.
      // 자리를 새로 정하는 프리셋은 **최대화를 푼다** — 안 그러면 늘어놓은 배치 위에 한 창이
      //   여전히 화면을 덮어 "정리 버튼을 눌렀는데 아무 일도 안 일어난" 화면이 된다.
      for (const o of open) write(o.paneKey, { dockSide: null, openMode: 'floating', maximized: false });
      return { ideOverlays: next, ideLayoutEpoch: epoch };
    }

    if (kind === 'tile' || kind === 'cascade') {
      const bounds = { x: 0, y: IDE_DOCK.HEADER_H, w: vp.w, h: Math.max(1, vp.h - IDE_DOCK.HEADER_H) };
      const geoms = kind === 'tile'
        ? tileFloatGeoms(open.length, bounds)
        : cascadeFloatGeoms(open.length, bounds);
      open.forEach((o, i) => {
        const g = geoms[i];
        if (!g) return;
        write(o.paneKey, { dockSide: null, openMode: 'floating', float: clampFloatGeom(g, vp), maximized: false });
      });
      return { ideOverlays: next, ideLayoutEpoch: epoch };
    }

    if (kind === 'tabRight') {
      // 전부 오른쪽 **한 칸**에 겹친다(같은 order = 탭). 화면은 한 번만 잘리고 창은 탭으로 오간다.
      const size = clampDockSize('right', open[0]!.dockSide === 'right' ? open[0]!.dockSize : defaultDockSize('right'), vp, []);
      for (const o of open) write(o.paneKey, { dockSide: 'right', dockSize: size, dockOrder: 0, dockSpan: 1, maximized: false });
      return { ideOverlays: next, ideLayoutEpoch: epoch };
    }

    // splitLeftRight — 앞 절반은 왼쪽 한 칸, 뒤 절반은 오른쪽 한 칸(각 칸 안에서는 탭).
    const each = Math.max(
      IDE_DOCK.MIN_SIZE,
      Math.min(defaultDockSize('left'), Math.floor((vp.w - IDE_DOCK.KEEP_CANVAS.w) / 2)),
    );
    const half = Math.ceil(open.length / 2);
    open.forEach((o, i) => {
      write(o.paneKey, {
        dockSide: i < half ? 'left' : 'right',
        dockSize: each,
        dockOrder: 0,
        dockSpan: 1,
        maximized: false,
      });
    });
    return { ideOverlays: next, ideLayoutEpoch: epoch };
  }),
  setIDEPaneCollapsed: (paneKey, collapsed) => set((s) => {
    const cur = s.ideOverlays[paneKey];
    if (!cur || cur.collapsed === collapsed) return {};
    // 펴는 김에 맨 앞으로 — 접었다 편 창이 다른 창 뒤에 숨어 "안 펴졌다"로 보이지 않게.
    const seq = collapsed ? s.idePaneSeq : s.idePaneSeq + 1;
    // 접기 = 캔버스를 돌려주는 것 — 어느 버블을 접었는지 보이도록 카메라를 그 창의 버블로 옮긴다(selectNode ❌ — 상세 패널이 캔버스를 덮는다).
    // **살아 있는 버블**에만 던진다 — 사라진 버블이면 focusNodeId 만 남아 나중에 카메라가 튄다(selectOrphanIDEPanes).
    const focusTarget = collapsed ? cur.agentId : null;
    const focusNode = focusTarget ? s.nodeMap[focusTarget] : undefined;
    const focus = focusNode && !focusNode.trashed ? focusTarget : null;
    return {
      idePaneSeq: seq,
      ideOverlays: { ...s.ideOverlays, [paneKey]: { ...cur, collapsed, z: collapsed ? cur.z : seq } },
      ...(focus ? { focusNodeId: focus } : {}),
    };
  }),
  soloIDEPane: (paneKey) => set((s) => {
    const cur = s.ideOverlays[paneKey];
    if (!cur) return {};
    // 대상은 **같은 프로젝트의 창**뿐이다 — 다른 탭의 창은 지금 화면에 없으므로 건드릴 이유가 없고,
    //   건드리면 그 탭으로 돌아갔을 때 사용자가 만든 배치가 이유 없이 접혀 있다.
    const seq = s.idePaneSeq + 1;
    const next = { ...s.ideOverlays };
    for (const o of Object.values(s.ideOverlays)) {
      if (o.projectId !== cur.projectId) continue;
      if (o.paneKey === paneKey) continue;
      if (o.collapsed) continue;
      next[o.paneKey] = { ...o, collapsed: true };
    }
    // 목록에서 명시적으로 다시 연다. 같은 창·세션이어도 도장을 갱신해 가려진 활성 탭을 보여 준다.
    // 창 안의 평범한 클릭은 focusIDEPane 의 기존 가드가 맡아 수동 스크롤을 유지한다.
    next[paneKey] = { ...cur, collapsed: false, z: seq };
    // 카메라는 **그 창의 버블**로. 던지는 대상은 지금 살아 있는 버블뿐이다 — 삭제·휴지통으로
    //   사라진 버블(유령 창)로 보내면 캔버스가 못 찾아 `focusNodeId` 만 남고, 나중에 그 id 가
    //   다시 그려지는 엉뚱한 순간에 카메라가 튄다(`setIDEPaneCollapsed` 와 같은 판정).
    const focusNode = cur.agentId ? s.nodeMap[cur.agentId] : undefined;
    const focus = focusNode && !focusNode.trashed ? cur.agentId : null;
    return {
      ideOverlays: next,
      idePaneSeq: seq,
      ...(focus ? { focusNodeId: focus } : {}),
    };
  }),
  setIDEPaneFloat: (paneKey, geom) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const prev = cur.float;
    if (prev && prev.x === geom.x && prev.y === geom.y && prev.w === geom.w && prev.h === geom.h) return {};
    return { ideOverlays: { ...s.ideOverlays, [key]: { ...cur, float: geom } } };
  }),
  setIDEPaneMaximized: (paneKey, maximized) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur || cur.maximized === maximized) return {};
    return { ideOverlays: { ...s.ideOverlays, [key]: { ...cur, maximized } } };
  }),
  setIDEPaneDock: (paneKey, dock) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur) return {};
    const nextSide = dock?.side ?? null;
    if (cur.dockSide === nextSide && (!dock || (cur.dockSize === dock.size && cur.dockOrder === dock.order))) return {};
    return {
      ideOverlays: {
        ...s.ideOverlays,
        [key]: dock
          ? { ...cur, dockSide: dock.side, dockSize: dock.size, dockOrder: dock.order }
          : { ...cur, dockSide: null },
      },
    };
  }),
  setIDEDockSpans: (spans) => set((s) => {
    let changed = false;
    const next = { ...s.ideOverlays };
    for (const [key, span] of Object.entries(spans)) {
      const cur = next[key];
      if (!cur || cur.dockSpan === span) continue;
      next[key] = { ...cur, dockSpan: span };
      changed = true;
    }
    return changed ? { ideOverlays: next } : {};
  }),
  setIDEDockSize: (paneKey, size) => set((s) => {
    const key = resolvePaneKey(s, paneKey);
    if (!key) return {};
    const cur = s.ideOverlays[key];
    if (!cur?.dockSide || cur.dockSize === size) return {};
    // 같은 변에 붙은 창들은 한 칸을 나눠 쓴다 — 두께는 그 변 전체의 성질이라 함께 바뀐다.
    //   (한 창만 바꾸면 레이아웃이 `max` 를 집어 손잡이가 "가끔 안 먹는" 것처럼 보인다.)
    const next = { ...s.ideOverlays };
    for (const o of Object.values(s.ideOverlays)) {
      if (o.projectId === cur.projectId && o.dockSide === cur.dockSide) next[o.paneKey] = { ...o, dockSize: size };
    }
    return { ideOverlays: next };
  }),
});
