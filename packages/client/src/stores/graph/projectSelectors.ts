/** 보고 있는 프로젝트를 정하고 그 프로젝트의 것을 고르는 함수들, 그리고 닫는 중인 탭 가리기. */
import type { BubbleData, ProjectInfo, ProjectMetaSnapshot, SpecDoc, AutoGoalSummary, PluginFactMap } from '@vibisual/shared';
import { clientPathKey } from '../../utils/platform.js';
import type { GraphState } from './graphState.js';

/** 서버 appState(경로키)와 같은 규칙. 대소문자는 그 OS 파일시스템이 실제로 무시할 때만 접는다 — Linux 에서 접으면 케이스만 다른 두 프로젝트가 뭉개진다. */
export function npStore(p: string): string {
  return clientPathKey(p);
}

/**
 * 지금 보는 프로젝트 스코프 — worktree 드릴다운 중이면 그 worktree 프로젝트명, 아니면 activeProject.
 * 현재 캔버스에 귀속되는 동작(새 에이전트·파일 필터 등)은 이 값을 쓴다(§3.5 · §5.7 #26).
 */
export function selectEffectiveProject(state: { currentFolderId: string | null; worktreeProjects: Record<string, string>; activeProject: string | null }): string | null {
  const { currentFolderId, worktreeProjects, activeProject } = state;
  if (currentFolderId && worktreeProjects[currentFolderId]) return worktreeProjects[currentFolderId];
  return activeProject;
}

/**
 * §5.15 · §9 — 카드의 스펙이 그 뒤 바뀌었나를 버블당 O(1) 로. 선택자는 통지마다 버블 수만큼 돌므로 그 안에서 스펙 전체를 훑지 마라.
 * `specDocs` 참조가 그대로면 지난 표를 쓴다(구조적 공유라 안 고치면 참조가 유지된다).
 */
let specStaleCache: { src: readonly SpecDoc[]; map: Record<string, string> } | null = null;
export function selectSpecStaleTitle(state: { specDocs: SpecDoc[] }, agentId: string): string | null {
  const docs = state.specDocs;
  if (docs.length === 0) return null;
  if (!specStaleCache || specStaleCache.src !== docs) {
    const map: Record<string, string> = {};
    for (const doc of docs) {
      for (const item of doc.items) {
        const target = item.taskAgentId;
        if (!target) continue;
        if ((item.generatedRevision ?? 0) >= doc.bodyRevision) continue;
        // 먼저 만난 스펙이 이긴다 — 종전 선택자(첫 일치에서 return)와 같은 답을 내기 위함.
        if (map[target] === undefined) map[target] = doc.title || doc.id;
      }
    }
    specStaleCache = { src: docs, map };
  }
  return specStaleCache.map[agentId] ?? null;
}

/**
 * §5.11 — 플러그인 켬/끔의 프로젝트 키(= 루트 절대경로). `activeProject` 는 표시명이라 영속 키로 못 쓴다.
 * 창·호스트가 모두 이 값을 쓴다(다르면 켠 것이 캔버스에 안 뜬다). 워크트리 드릴다운은 보지 않는다 — 들어갔다고 켠 카드가 바뀌면 안 된다.
 */
export function selectActivePluginProjectPath(state: {
  activeProject: string | null;
  projects: Record<string, ProjectInfo>;
  stubProjects: Record<string, ProjectMetaSnapshot>;
}): string | null {
  const name = state.activeProject;
  if (!name) return null;
  return state.projects[name]?.path ?? state.stubProjects[name]?.project.path ?? null;
}

/** §5.10 — 활성 프로젝트의 자동 목표 요약(없거나 꺼지면 null). `activeProject` 키로만 읽는다 — 합산하면 탭을 바꿔도 숫자가 안 변한다. */
export function selectActiveAutoGoalSummary(state: { autoGoal: Record<string, AutoGoalSummary>; activeProject: string | null }): AutoGoalSummary | null {
  return (state.activeProject ? state.autoGoal[state.activeProject] : null) ?? null;
}

/**
 * §5.11 — 활성 프로젝트의 집행 실측(pluginId → 한 벌). 키는 정규화해 비교한다(대소문자·구분자 차이로 "측정 전"이 되지 않게).
 * 없음(`undefined` = 측정 전)과 빈 값(SSOT 없음)은 구분해서 넘긴다.
 */
export function selectActivePluginFacts(state: {
  activeProject: string | null;
  projects: Record<string, ProjectInfo>;
  stubProjects: Record<string, ProjectMetaSnapshot>;
  pluginFacts: Record<string, Record<string, PluginFactMap>>;
}): Record<string, PluginFactMap> | undefined {
  const path = selectActivePluginProjectPath(state);
  if (!path) return undefined;
  // 케이스 접기는 플랫폼이 정한다 — Linux 에서 접으면 다른 폴더의 실측이 서로 섞인다.
  const norm = clientPathKey;
  const want = norm(path);
  const direct = state.pluginFacts[path];
  if (direct) return direct;
  for (const [k, v] of Object.entries(state.pluginFacts)) {
    if (norm(k) === want) return v;
  }
  return undefined;
}

/** 캔버스에 선 에이전트 버블(휴지통 제외). `BubbleMap` 과 같은 산식이어야 한다 — 헤더 [창] 메뉴가 같은 목록을 보인다. */
export function selectCanvasAgentBubbles(state: {
  agents: BubbleData[];
  agentProjects: Record<string, string>;
  currentFolderId: string | null;
  worktreeProjects: Record<string, string>;
  activeProject: string | null;
}): BubbleData[] {
  const proj = selectEffectiveProject(state);
  return state.agents.filter((a) => !a.trashed && (!proj || state.agentProjects[a.id] === proj));
}

/**
 * §5.4 #14 — 닫는 중 표시(`closingProjectPaths`)를 서버 truth 로 정리(순수): ① 서버 목록에서 사라졌으면 걷는다 ② 유예(`CLOSING_TAB_GRACE_MS`)가
 * 지나도 실려 오면 닫기가 안 먹은 것이라 걷어 탭을 되돌린다(안 걷으면 실재 탭이 영영 안 보인다). 바뀐 게 없으면 원래 참조를 돌려준다.
 */
export const CLOSING_TAB_GRACE_MS = 5000;

export function pruneClosingProjects(
  closing: Record<string, number>,
  presentPaths: readonly string[],
  now: number = Date.now(),
): Record<string, number> {
  const keys = Object.keys(closing);
  if (keys.length === 0) return closing;
  const present = new Set(presentPaths.map(npStore));
  let changed = false;
  const next: Record<string, number> = {};
  for (const key of keys) {
    const at = closing[key]!;
    if (!present.has(key) || now - at > CLOSING_TAB_GRACE_MS) { changed = true; continue; }
    next[key] = at;
  }
  return changed ? next : closing;
}

/**
 * 이 id 가 **store 채널**(앱·캡처·플레이·스펙·랩·선반 버블 + 메모 상자 + 작업 엣지) 선택인가 — `clearElementSelection` 이 공용 링
 * (`selectIntentId`)의 주인을 이것으로 가린다. 채널이 늘면 여기에 한 줄 더한다.
 */
export function isStoreChannelSelection(
  state: Pick<
    GraphState,
    | 'selectedTaskEdgeId' | 'selectedCommentBoxId' | 'selectedCaptureBubbleId' | 'selectedAppBubbleId'
    | 'selectedPlayBubbleId' | 'selectedSpecDocId' | 'selectedLabRunId' | 'selectedShelfBubbleId'
  >,
  id: string | null,
): boolean {
  if (id === null) return false;
  return (
    state.selectedTaskEdgeId === id
    || state.selectedCommentBoxId === id
    || state.selectedCaptureBubbleId === id
    || state.selectedAppBubbleId === id
    || state.selectedPlayBubbleId === id
    || state.selectedSpecDocId === id
    || state.selectedLabRunId === id
    || state.selectedShelfBubbleId === id
  );
}
