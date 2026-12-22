import type { BubbleData, ProjectInfo, ProjectMetaSnapshot } from '@vibisual/shared';

import { openAppWindow } from '../../apps/appWindows.js';
import { INTERNAL_APPS } from '../../apps/registry.js';
import { selectActivePluginProjectPath, selectEffectiveProject, selectIDEOverlay, useGraphStore } from '../../stores/graphStore.js';
import { clientPathKey } from '../../utils/platform.js';
import type { CategoryKey as GuideCategoryKey } from '../Guide/GuideWindow.js';
import type { CategoryKey as OptionsCategoryKey } from '../Options/OptionsWindow.js';
import { placeLine, type PaletteLine, type Translate } from './commandPaletteModel.js';

/** §5.4 #43 (A) — 명령이 아닌 줄(창 열기 · 프로젝트 · 에이전트로 가기). 창 줄은 그 창을 그리는 셸에서만 낸다. */
export type PaletteShell = 'main' | 'detached' | 'other' | 'none';

export interface PlaceLine extends PaletteLine { readonly open: () => void }

/** 창 종류(주소 해시, `main.tsx` 와 같은 표식). `none` 은 우클릭 메뉴 전용 창 — 판을 띄울 자리가 없다. */
export function paletteShellOf(hash: string): PaletteShell {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (params.get('detached') === '1') return 'detached';
  if (params.get('overlaymenu') === '1') return 'none';
  return params.get('overlay') === '1' || params.get('command') === '1' || params.has('app') ? 'other' : 'main';
}

const optionsKey = (key: OptionsCategoryKey): string => `panel.options.categories.${key}`;
const guideKey = (key: GuideCategoryKey): string => `panel.guide.cat.${key}`;

// Record 라서 창에 칸이 늘면 여기서 타입이 걸린다.
export const OPTIONS_PLACES: Readonly<Record<OptionsCategoryKey, string>> = {
  project: 'providers.project', account: optionsKey('account'), credits: optionsKey('credits'), agent: optionsKey('agent'),
  appearance: optionsKey('appearance'), theme: optionsKey('theme'), keyboard: optionsKey('keyboard'), storage: optionsKey('storage'),
  notifications: optionsKey('notifications'), advanced: optionsKey('advanced'), version: optionsKey('version'),
};
export const GUIDE_PLACES: Readonly<Record<GuideCategoryKey, string>> = {
  start: guideKey('start'), bubbleMap: guideKey('bubbleMap'), autoGoal: guideKey('autoGoal'), agents: guideKey('agents'), taskEdges: guideKey('taskEdges'),
  ide: guideKey('ide'), navigation: guideKey('navigation'), history: guideKey('history'), shortcuts: guideKey('shortcuts'),
};

export interface PlaceState {
  readonly projects: Readonly<Record<string, ProjectInfo>>;
  readonly stubProjects: Readonly<Record<string, ProjectMetaSnapshot>>;
  readonly closingProjectPaths: Readonly<Record<string, number>>;
  readonly activeProject: string | null;
  readonly agents: readonly BubbleData[];
  readonly agentProjects: Readonly<Record<string, string>>;
}

/** 탭바에 서는 프로젝트(워크트리·닫는 중인 것 제외). */
export function openProjects(s: PlaceState): Array<{ name: string; path: string }> {
  const infos: Array<[string, ProjectInfo]> = [
    ...Object.entries(s.projects),
    ...Object.entries(s.stubProjects).filter(([name]) => !s.projects[name]).map(([name, meta]): [string, ProjectInfo] => [name, meta.project]),
  ];
  return infos
    .filter(([, info]) => !info.parentProjectPath && !s.closingProjectPaths[clientPathKey(info.path)])
    .map(([name, info]) => ({ name, path: info.path }));
}

/** 그 버블이 보이는 캔버스로 옮겨 가 고른다. 워크트리의 에이전트는 부모 프로젝트의 그 폴더 안에 있다. */
export function goToAgent(agentId: string): void {
  const state = useGraphStore.getState();
  const owner = state.agentProjects[agentId];
  if (!owner) return;
  const parentPath = state.projects[owner]?.parentProjectPath;
  const parent = parentPath ? Object.keys(state.projects).find((name) => clientPathKey(state.projects[name]?.path ?? '') === clientPathKey(parentPath)) : undefined;
  const folderId = parent ? Object.keys(state.worktreeProjects).find((id) => state.worktreeProjects[id] === owner) : undefined;
  const project = parent ?? owner;
  const show = (): void => {
    const store = useGraphStore.getState();
    if (store.activeProject !== project || store.activeIframeId) store.setActiveProject(project);
    else store.goToMain();
    if (folderId) store.enterFolderDeep(folderId);
    store.focusOnNode(agentId);
    store.selectNode(agentId);
  };
  // 캔버스를 덮은 IDE 창이 남으면 가서도 버블이 안 보인다(도킹한 창은 덮지 않는다). 저장 안 한 편집을 지키기로 하면 이동도 하지 않는다.
  const pane = selectIDEOverlay({ ideOverlays: state.ideOverlays, activeProject: project });
  if (pane.agentId && !pane.dockSide) state.closeIDEOverlay(pane.paneKey, { beforeClose: show });
  else show();
}

function windowPlaces(shell: PaletteShell, t: Translate, tEn: Translate): PlaceLine[] {
  const store = useGraphStore.getState();
  const out: PlaceLine[] = [];
  const add = (line: Omit<Parameters<typeof placeLine>[0], 'group' | 'order'>, open: () => void): void => {
    out.push({ ...placeLine({ ...line, group: 'window', order: out.length }), open });
  };
  const options = t('panel.options.title');
  for (const [key, label] of Object.entries(OPTIONS_PLACES)) {
    add({ id: `open:options:${key}`, icon: 'options', name: t(label), nameEn: tEn(label), detail: options, also: tEn('panel.options.title') }, () => store.openOptions(key));
  }
  if (shell === 'main') {
    const guide = t('panel.guide.title');
    for (const [key, label] of Object.entries(GUIDE_PLACES)) {
      add({ id: `open:guide:${key}`, icon: 'guide', name: t(label), nameEn: tEn(label), detail: guide, also: tEn('panel.guide.title') }, () => store.openGuide(key));
    }
  }
  const projectPath = selectActivePluginProjectPath(store);
  if (projectPath) {
    for (const app of INTERNAL_APPS) {
      add({ id: `open:app:${app.id}`, icon: 'app', name: t(app.nameKey, { defaultValue: app.name }), nameEn: app.name, detail: t(app.descKey) },
        () => { openAppWindow({ appId: app.id, projectId: projectPath }); });
    }
  }
  const command = typeof window === 'undefined' ? undefined : window.api?.command;
  const project = selectEffectiveProject(store);
  if (shell === 'main' && command?.open && project) {
    add({ id: 'open:command-center', icon: 'board', name: t('commandCenter.title'), nameEn: tEn('commandCenter.title'), detail: project }, () => { void command.open({ projectId: project }); });
  }
  return out;
}

/** 이 창에서 갈 수 있는 곳 전부. 별창은 제 프로젝트 하나만 비추므로 그 안의 에이전트만 낸다. */
export function placeLines(shell: PaletteShell, t: Translate, tEn: Translate): PlaceLine[] {
  if (shell === 'other' || shell === 'none') return [];
  const store = useGraphStore.getState();
  const projects = shell === 'main' ? openProjects(store).map(({ name, path }, order): PlaceLine => ({
    ...placeLine({ id: `project:${path}`, group: 'project', icon: 'project', order, name, detail: path, current: name === store.activeProject }),
    open: () => useGraphStore.getState().setActiveProject(name),
  })) : [];
  const agents = store.agents
    .filter((a) => !a.trashed && store.agentProjects[a.id] && (shell === 'main' || store.agentProjects[a.id] === store.activeProject))
    .map((a, order): PlaceLine => ({
      ...placeLine({ id: `agent:${a.id}`, group: 'agent', icon: 'agent', order, name: a.label || a.id, detail: store.agentProjects[a.id] ?? '' }),
      open: () => goToAgent(a.id),
    }));
  return [...windowPlaces(shell, t, tEn), ...projects, ...agents];
}
