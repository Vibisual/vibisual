/** §5.5 #17-6 — 열린 IDE 창들 중 무엇을 그리고 어디에 앉힐지 고르는 셀렉터. */
import type { BubbleData, ProjectInfo, SubAgent, SubAgentStreamEvent, ProjectMetaSnapshot } from '@vibisual/shared';
import type { OrchestraSummary } from '@vibisual/shared';
import type { ConfigTrimSummary } from '@vibisual/shared';
import { type DockedPane, type IDEDockSide } from '../../components/IDE/ideDockLayout.js';
import { type IDEOverlayState, DEFAULT_IDE_OVERLAY, migrateIDEViewType } from './ideOverlayState.js';

/** §5.5 #17-1 — 활성 프로젝트에서 맨 앞 IDE 창(컨텍스트 밖의 "그 IDE"). 슬롯 키 = 프로젝트명으로 찾지 마라 — 주 창이 닫히면 못 찾는다. */
function frontPaneOf(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): IDEOverlayState | undefined {
  const proj = state.activeProject;
  if (!proj) return undefined;
  let best: IDEOverlayState | undefined;
  for (const o of Object.values(state.ideOverlays)) {
    if (o.projectId !== proj || !o.agentId) continue;
    if (!best || o.z > best.z) best = o;
  }
  return best ?? state.ideOverlays[proj];
}

/**
 * 액션이 손댈 슬롯 키. 키를 명시하면 그 창, 안 주면 **맨 앞 창**(컨텍스트 밖 호출의 뜻).
 * 열린 창이 하나도 없으면 프로젝트명(=주 창 자리)으로 떨어진다.
 */
export function resolvePaneKey(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null },
  paneKey?: string | null,
): string | null {
  if (paneKey) return paneKey;
  return frontPaneOf(state)?.paneKey || state.activeProject;
}

/** 현재 활성 프로젝트 탭에서 맨 앞에 있는 IDE 창의 상태를 반환. 없으면 기본값. */
export function selectIDEOverlay(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): IDEOverlayState {
  if (!state.activeProject) return DEFAULT_IDE_OVERLAY;
  const cur = frontPaneOf(state);
  if (!cur) return DEFAULT_IDE_OVERLAY;
  // §5.5 #17-28 — 옛 뷰 id 를 여기서 옮긴다(읽는 길이 이 함수 하나).
  const migrated = migrateIDEViewType(cur.activeView);
  return migrated === cur.activeView ? cur : { ...cur, activeView: migrated };
}

/** 팬 키로 그 창의 슬롯을 읽는다. 키가 없으면(컨텍스트 밖) 종전대로 활성 프로젝트의 주 창. */
export function selectIDEPane(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null },
  paneKey: string | null | undefined,
): IDEOverlayState {
  if (!paneKey) return selectIDEOverlay(state);
  const cur = state.ideOverlays[paneKey];
  if (!cur) return DEFAULT_IDE_OVERLAY;
  const migrated = migrateIDEViewType(cur.activeView);
  return migrated === cur.activeView ? cur : { ...cur, activeView: migrated };
}

/**
 * §5.7 #26 — 이 IDE 창이 다루는 프로젝트(= 그 안 에이전트의 소속, `agentProjects[agentId]`). 그릴 자리 `projectId`(워크트리여도 부모)와 다르다.
 * 탐색기 뿌리·실행 cwd·중단점 키에 `projectId` 를 쓰지 마라 — 워크트리 버블이 부모 트리에서 명령을 돌린다. 모르면 `projectId ?? activeProject`.
 */
export function selectPaneProjectName(
  state: {
    ideOverlays: Record<string, IDEOverlayState>;
    activeProject: string | null;
    agentProjects: Record<string, string>;
    projects: Record<string, ProjectInfo>;
    stubProjects: Record<string, ProjectMetaSnapshot>;
  },
  paneKey: string | null | undefined,
): string | null {
  const pane = selectIDEPane(state, paneKey);
  const own = pane.agentId ? state.agentProjects[pane.agentId] : undefined;
  // 경로를 아는 프로젝트일 때만 채택한다 — 이름만 있고 경로가 없으면 뿌리를 못 만들어
  //   탐색기·편집창이 통째로 빈 화면이 된다(종전 폴백이 그 자리를 메운다).
  if (own && (state.projects[own] || state.stubProjects[own])) return own;
  return pane.projectId ?? state.activeProject;
}

/** 위 프로젝트의 **절대 경로**. 탐색기 뿌리·실행 cwd·파일 열기의 `root` 가 전부 이 값 하나를 쓴다. */
export function selectPaneProjectPath(
  state: {
    ideOverlays: Record<string, IDEOverlayState>;
    activeProject: string | null;
    agentProjects: Record<string, string>;
    projects: Record<string, ProjectInfo>;
    stubProjects: Record<string, ProjectMetaSnapshot>;
  },
  paneKey: string | null | undefined,
): string | null {
  const name = selectPaneProjectName(state, paneKey);
  if (!name) return null;
  return state.projects[name]?.path ?? state.stubProjects[name]?.project.path ?? null;
}

/**
 * §5.3 #10-4 — 이 IDE 창 프로젝트의 오케스트라 요약(없으면 `null`). 조회는 표시명, REST 는 `selectPaneProjectPath`.
 * 활성 탭이 아니라 창의 프로젝트를 본다 — 다른 프로젝트 에이전트의 창이면 그 스위치가 보여야 한다.
 */
export function selectPaneOrchestraSummary(
  state: {
    ideOverlays: Record<string, IDEOverlayState>;
    activeProject: string | null;
    agentProjects: Record<string, string>;
    projects: Record<string, ProjectInfo>;
    stubProjects: Record<string, ProjectMetaSnapshot>;
    orchestra: Record<string, OrchestraSummary>;
  },
  paneKey: string | null | undefined,
): OrchestraSummary | null {
  const name = selectPaneProjectName(state, paneKey);
  return (name ? state.orchestra[name] : undefined) ?? null;
}

/** §5.3 #10-5 — 이 IDE 창 프로젝트의 설정 덜어내기 요약(없으면 `null`). 조회 규칙은 `selectPaneOrchestraSummary` 와 같다. */
export function selectPaneConfigTrimSummary(
  state: {
    ideOverlays: Record<string, IDEOverlayState>;
    activeProject: string | null;
    agentProjects: Record<string, string>;
    projects: Record<string, ProjectInfo>;
    stubProjects: Record<string, ProjectMetaSnapshot>;
    configTrim: Record<string, ConfigTrimSummary>;
  },
  paneKey: string | null | undefined,
): ConfigTrimSummary | null {
  const name = selectPaneProjectName(state, paneKey);
  return (name ? state.configTrim[name] : undefined) ?? null;
}

/** 지금 보고 있는 프로젝트에 열려 있는 IDE 창들 — 앞에 온 순서(z 오름차순, 마지막이 맨 앞). */
export function selectProjectIDEPanes(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): IDEOverlayState[] {
  const proj = state.activeProject;
  if (!proj) return [];
  return Object.values(state.ideOverlays)
    .filter((o) => o.projectId === proj && !!o.agentId)
    .sort((a, b) => a.z - b.z);
}

/** 그 창들의 팬 키만 — 배열 신원이 매번 바뀌는 것을 피하려 화면은 이 키 목록만 구독한다. */
export function selectProjectIDEPaneKeys(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): string[] {
  return selectProjectIDEPanes(state).map((o) => o.paneKey);
}

/** 지금 **화면에 그려지는** 창들(접힌 창 제외) — 겹침 순서·모달 강등 판정이 함께 읽는다. */
export function selectRenderedIDEPanes(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): IDEOverlayState[] {
  return selectProjectIDEPanes(state).filter((o) => !o.collapsed);
}

/** 그 창들의 팬 키만 — 앞뒤 순서(z 오름차순). 개수·존재 판정과 겹침 순위 계산이 읽는다. */
export function selectRenderedIDEPaneKeys(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): string[] {
  return selectRenderedIDEPanes(state).map((o) => o.paneKey);
}

/** `IDEPaneHost` 가 그리는 순서 — 열린 순번으로 고정한다(겹침은 `zIndex`). z 로 정렬하지 마라 — 앞으로 꺼낼 때마다 DOM 노드가 옮겨져 `scrollTop` 이 0 이 된다. */
export function selectIDEPaneRenderOrderKeys(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
}): string[] {
  return selectRenderedIDEPanes(state)
    .slice()
    .sort((a, b) => idePaneKeySeq(a.paneKey) - idePaneKeySeq(b.paneKey) || (a.paneKey < b.paneKey ? -1 : a.paneKey > b.paneKey ? 1 : 0))
    .map((o) => o.paneKey);
}

/** 에이전트가 스냅샷에 없는 슬롯들. 슬롯은 자동으로 지우지 않고(스냅샷이 돌아오면 IDE 도 돌아와야 한다) 헤더 [창] 메뉴에서 직접 닫게 한다. */
export function selectOrphanIDEPanes(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
  nodeMap: Record<string, BubbleData>;
}): IDEOverlayState[] {
  return selectProjectIDEPanes(state).filter((o) => !o.agentId || !state.nodeMap[o.agentId]);
}

/**
 * §5.5 #17-1 — 실제로 화면을 차지하는 도크. `nodeMap[agentId]` 가 없으면 IDE 는 null 이라 도킹 비트만 보면 빈 도크가 남는다.
 * 자리를 비우는 쪽(App `main` 여백·DetailPanel 미러링)과 그리는 쪽이 이 판정 하나를 읽는다. 슬롯은 지우지 않는다.
 */
export function selectVisibleDockedPanes(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
  nodeMap: Record<string, BubbleData>;
}): DockedPane[] {
  const out: DockedPane[] = [];
  for (const o of selectProjectIDEPanes(state)) {
    if (o.collapsed) continue; // 접힌 창은 안 그리므로 자리도 안 먹는다(캔버스가 그만큼 돌아온다).
    if (!o.dockSide || !o.agentId || !state.nodeMap[o.agentId]) continue;
    out.push({ paneKey: o.paneKey, side: o.dockSide, size: o.dockSize, order: o.dockOrder, span: o.dockSpan });
  }
  return out;
}

/** 그 에이전트를 띄운 창의 활성 세션(없으면 null) — 창이 여럿이라 활성 세션은 하나가 아니다. */
export function selectIDEActiveSessionForAgent(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null },
  agentId: string,
): string | null {
  const proj = state.activeProject;
  if (!proj) return null;
  let best: IDEOverlayState | undefined;
  for (const o of Object.values(state.ideOverlays)) {
    if (o.projectId !== proj || o.agentId !== agentId) continue;
    if (!best || o.z > best.z) best = o;
  }
  return best?.activeSessionId ?? null;
}

/**
 * 도크 지문(원시 문자열) — 화면은 이것만 구독한다. 배열 선택자는 매번 새 참조라 zustand v5 가 캐시 안 된 스냅샷으로 보고,
 * 조각 구독은 `nodeMap` 때문에 App 전체가 매 스냅샷 다시 그려진다.
 */
export function selectDockSignature(state: {
  ideOverlays: Record<string, IDEOverlayState>;
  activeProject: string | null;
  nodeMap: Record<string, BubbleData>;
}): string {
  let out = '';
  for (const p of selectVisibleDockedPanes(state)) out += `${p.paneKey}|${p.side}|${p.size}|${p.order}|${p.span};`;
  return out;
}

/** 그 변에 실제로 그려지는 도크가 있는가 — DetailPanel 좌/우 미러링 판정. */
export function selectDockSideOccupied(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null; nodeMap: Record<string, BubbleData> },
  side: IDEDockSide,
): boolean {
  return selectVisibleDockedPanes(state).some((p) => p.side === side);
}

/** 팬 키의 열린 순번 — 탭 줄 순서(`z` 는 누를 때마다 바뀐다). 주 창은 -1, 나머지는 `::ide-N` 의 N. */
export function idePaneKeySeq(paneKey: string): number {
  const at = paneKey.lastIndexOf('::ide-');
  if (at < 0) return -1;
  const n = Number(paneKey.slice(at + 6));
  return Number.isFinite(n) ? n : -1;
}

/** 한 칸을 나눠 쓰는 창들(같은 변 + 같은 `dockOrder`), 열린 순번 정렬 — 탭 줄이 흔들리지 않게. */
export function selectDockSlotPanes(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null; nodeMap: Record<string, BubbleData> },
  paneKey: string,
): IDEOverlayState[] {
  const cur = state.ideOverlays[paneKey];
  if (!cur?.dockSide) return cur ? [cur] : [];
  return selectProjectIDEPanes(state)
    .filter((o) => !o.collapsed
      && o.dockSide === cur.dockSide
      && o.dockOrder === cur.dockOrder
      && !!o.agentId
      && !!state.nodeMap[o.agentId])
    .sort((a, b) => idePaneKeySeq(a.paneKey) - idePaneKeySeq(b.paneKey));
}

/** 그 칸에서 지금 그려지는 창의 키 — 그리기와 탭 강조가 이 하나를 읽어야 "탭은 A, 내용은 B"가 안 생긴다. */
export function selectDockSlotFrontKey(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null; nodeMap: Record<string, BubbleData> },
  paneKey: string,
): string {
  const mates = selectDockSlotPanes(state, paneKey);
  if (mates.length <= 1) return paneKey;
  let best = mates[0]!;
  for (const o of mates) if (o.z > best.z) best = o;
  return best.paneKey;
}

/** 그 칸의 탭 줄 **지문**(원시 문자열) — 배열을 직접 구독하지 않기 위한 규약(선택자 캐시 함정). */
export function selectDockSlotSignature(
  state: { ideOverlays: Record<string, IDEOverlayState>; activeProject: string | null; nodeMap: Record<string, BubbleData> },
  paneKey: string,
): string {
  const mates = selectDockSlotPanes(state, paneKey);
  if (mates.length <= 1) return '';
  const front = selectDockSlotFrontKey(state, paneKey);
  // 이름까지 지문에 실어 탭 줄이 `nodeMap` 을 따로 구독하지 않게 한다(그러면 스냅샷마다 창이 다시 그려진다).
  //   구분자와 부딪히지 않도록 조각마다 인코딩한다 — 프로젝트명·버블 이름에는 무엇이든 들어올 수 있다.
  return mates
    .map((o) => {
      const label = (o.agentId ? state.nodeMap[o.agentId]?.label : '') ?? '';
      return `${encodeURIComponent(o.paneKey)}|${encodeURIComponent(label)}|${o.paneKey === front ? '1' : '0'}`;
    })
    .join(';');
}

// ─── 스트림 메모리 관리 (성능: 비활성 세션 차등 cap + 오래된 세션 pruning) ───

/** IDE 로 보고 있는 세션 집합 — 열린 IDE 의 에이전트에 속한 세션 전부(같은 IDE 안에서 세션을 바꿔도 버퍼가 남게). */
export function computeActiveSessionIds(
  ideOverlays: Record<string, IDEOverlayState>,
  subAgents: Record<string, SubAgent[]>,
  streams: Record<string, SubAgentStreamEvent[]>,
): Set<string> {
  const active = new Set<string>();
  const openAgents = new Set<string>();
  for (const ov of Object.values(ideOverlays)) {
    if (!ov.agentId) continue;
    openAgents.add(ov.agentId);
    if (ov.activeSessionId) active.add(ov.activeSessionId);
    for (const sub of subAgents[ov.agentId] ?? []) active.add(sub.id);
  }
  // §5.5 #17-12 — 다른 프로젝트 탭에 열어 둔 IDE 의 세션도 활성이다. 스코프드 스냅샷의 `subAgents` 는 지금 프로젝트 것뿐이라
  // 위 목록만 보면 탭을 옮길 때 300 으로 깎인다 — 스트림 줄의 부모 id 로 소속을 되짚는다.
  if (openAgents.size > 0) {
    for (const [sid, arr] of Object.entries(streams)) {
      if (active.has(sid)) continue;
      const parent = arr[0]?.parentAgentId ?? arr[arr.length - 1]?.parentAgentId;
      if (parent && openAgents.has(parent)) active.add(sid);
    }
  }
  return active;
}
