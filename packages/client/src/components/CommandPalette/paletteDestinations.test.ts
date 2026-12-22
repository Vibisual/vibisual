import { afterEach, describe, expect, it, vi } from 'vitest';
import type { BubbleData, ProjectInfo } from '@vibisual/shared';

import { INTERNAL_APPS } from '../../apps/registry.js';
import { useGraphStore } from '../../stores/graphStore.js';
import guideSource from '../Guide/GuideWindow.tsx?raw';
import optionsSource from '../Options/OptionsWindow.tsx?raw';
import { GUIDE_PLACES, goToAgent, openProjects, OPTIONS_PLACES, paletteShellOf, placeLines } from './paletteDestinations.js';

const t = (key: string, options?: Record<string, unknown>): string => String(options?.['defaultValue'] ?? key);
const project = (path: string, extra: Partial<ProjectInfo> = {}): ProjectInfo => ({ name: path, path, ...extra }) as ProjectInfo;
const agent = (id: string, extra: Partial<BubbleData> = {}): BubbleData => ({ id, label: id.toUpperCase(), bubbleType: 'agent', ...extra }) as BubbleData;

const initial = useGraphStore.getState();
afterEach(() => { useGraphStore.setState(initial, true); vi.unstubAllGlobals(); });

function seed(): void {
  useGraphStore.setState({
    projects: { alpha: project('/w/alpha'), beta: project('/w/beta'), 'alpha-wt': project('/w/alpha-wt', { parentProjectPath: '/w/alpha' }) },
    stubProjects: {},
    closingProjectPaths: {},
    activeProject: 'alpha',
    agents: [agent('a1'), agent('b1'), agent('w1'), agent('gone', { trashed: true })],
    agentProjects: { a1: 'alpha', b1: 'beta', w1: 'alpha-wt', gone: 'alpha' },
    worktreeProjects: { 'folder-wt': 'alpha-wt' },
  });
}

describe('창 종류', () => {
  it('주소 해시로 가른다 — 메뉴 전용 창에는 판을 띄우지 않는다', () => {
    expect(paletteShellOf('')).toBe('main');
    expect(paletteShellOf('#detached=1&kind=project&tabKey=p%3Aalpha')).toBe('detached');
    expect(paletteShellOf('#overlay=1&agentId=a')).toBe('other');
    expect(paletteShellOf('#command=1&projectId=x')).toBe('other');
    expect(paletteShellOf('#app=video')).toBe('other');
    expect(paletteShellOf('#overlaymenu=1')).toBe('none');
  });
});

describe('갈 수 있는 곳 — 그 창을 그리는 셸에서만 (§5.4 #43 (A))', () => {
  it('메인 창은 옵션·가이드·앱·프로젝트·에이전트 전부', () => {
    seed();
    const ids = placeLines('main', t, t).map((l) => l.id);
    expect(ids.filter((id) => id.startsWith('open:options:'))).toHaveLength(Object.keys(OPTIONS_PLACES).length);
    expect(ids.filter((id) => id.startsWith('open:guide:'))).toHaveLength(Object.keys(GUIDE_PLACES).length);
    expect(ids.filter((id) => id.startsWith('open:app:'))).toHaveLength(INTERNAL_APPS.length);
    expect(ids.filter((id) => id.startsWith('project:'))).toEqual(['project:/w/alpha', 'project:/w/beta']);
    // 휴지통에 든 에이전트는 갈 곳이 없다.
    expect(ids.filter((id) => id.startsWith('agent:'))).toEqual(['agent:a1', 'agent:b1', 'agent:w1']);
  });

  it('별창은 가이드·다른 프로젝트가 없고 제 프로젝트의 에이전트만 낸다', () => {
    seed();
    const ids = placeLines('detached', t, t).map((l) => l.id);
    expect(ids.some((id) => id.startsWith('open:guide:') || id.startsWith('project:'))).toBe(false);
    expect(ids.filter((id) => id.startsWith('agent:'))).toEqual(['agent:a1']);
  });

  it('IDE 오버레이·지휘통제실·앱 창에서는 명령뿐이다', () => {
    seed();
    expect(placeLines('other', t, t)).toEqual([]);
  });

  it('닫는 중이거나 워크트리인 프로젝트는 빼고, 내려가 있는 프로젝트는 넣는다', () => {
    const state = {
      projects: { alpha: project('/w/alpha'), wt: project('/w/wt', { parentProjectPath: '/w/alpha' }), bye: project('/w/bye') },
      stubProjects: { sleepy: { project: project('/w/sleepy') } } as never,
      closingProjectPaths: { '/w/bye': 1 },
      activeProject: 'alpha', agents: [], agentProjects: {},
    };
    expect(openProjects(state).map((p) => p.name)).toEqual(['alpha', 'sleepy']);
  });

  it('옵션·가이드의 칸 이름표가 그 창이 그리는 칸과 같다', () => {
    const keysOf = (source: string): string[] => [...source.matchAll(/\{ key: '(\w+)', label: t\(/g)].map((m) => m[1] as string).sort();
    expect(keysOf(optionsSource)).toEqual(Object.keys(OPTIONS_PLACES).sort());
    expect(keysOf(guideSource)).toEqual(Object.keys(GUIDE_PLACES).sort());
  });
});

describe('에이전트로 가기', () => {
  it('다른 프로젝트의 에이전트면 그 탭으로 옮긴 뒤 버블을 고르고 화면을 맞춘다', () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    goToAgent('b1');
    expect(useGraphStore.getState()).toMatchObject({ activeProject: 'beta', focusNodeId: 'b1', selectedNodeId: 'b1' });
  });

  it('워크트리의 에이전트는 부모 프로젝트의 그 폴더 안으로 간다', () => {
    seed();
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
    useGraphStore.setState({ activeProject: 'beta' });
    goToAgent('w1');
    expect(useGraphStore.getState()).toMatchObject({ activeProject: 'alpha', currentFolderId: 'folder-wt', selectedNodeId: 'w1' });
  });

  it('소속을 모르는 버블이면 아무것도 바꾸지 않는다', () => {
    seed();
    goToAgent('nobody');
    expect(useGraphStore.getState()).toMatchObject({ activeProject: 'alpha', selectedNodeId: initial.selectedNodeId });
  });
});
