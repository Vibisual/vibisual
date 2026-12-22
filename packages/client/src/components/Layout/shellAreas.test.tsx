import type { ReactElement } from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AppHash } from '../../apps/appHash.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { AppErrorBoundary } from './AppErrorBoundary.js';
import { resetAreaFailures } from './areaFailure.js';

const mocks = vi.hoisted(() => {
  Object.assign(globalThis, {
    HTMLElement: class {},
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost', hash: '' }, innerWidth: 1200, innerHeight: 800, setTimeout, clearTimeout, setInterval, clearInterval }),
    document: Object.assign(new EventTarget(), { body: {}, title: '', visibilityState: 'visible', documentElement: {} }),
    requestAnimationFrame: () => 0,
    cancelAnimationFrame: () => undefined,
  });
  const broken = new Set<string>();
  return { broken, closeSelf: vi.fn(async () => undefined), enter: (name: string): void => { if (broken.has(name)) throw new Error(`${name} failed`); } };
});

vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock('../../hooks/useWebSocket.js', () => ({ useWebSocket: () => ({ status: 'connected', reconnect: () => undefined, getLastSnapshotAt: () => null }) }));
vi.mock('../../hooks/useDetachedSync.js', () => ({ useDetachedSync: () => undefined }));
vi.mock('../../hooks/useOverlaySync.js', () => ({ useOverlaySync: () => undefined }));
vi.mock('./WindowControls.js', () => ({ WindowControls: () => <section data-area="window-controls" /> }));
vi.mock('./ImmersiveExitControl.js', () => ({ ImmersiveExitControl: () => null }));
vi.mock('./IframeView.js', () => ({ IframeView: () => null }));
vi.mock('../BubbleMap/BubbleMap.js', () => ({ BubbleMap: () => { mocks.enter('canvas'); return <section data-area="canvas" />; } }));
vi.mock('../BubbleMap/CanvasBreadcrumb.js', () => ({ CanvasBreadcrumb: () => null }));
vi.mock('../BubbleMap/CanvasLoadingHint.js', () => ({ CanvasLoadingHint: () => null }));
vi.mock('../BubbleMap/TrashToolbar.js', () => ({ TrashToolbar: () => null }));
vi.mock('../BubbleMap/BubbleNode.js', () => ({ BubbleNode: () => null }));
vi.mock('@xyflow/react/dist/style.css', () => ({}));
vi.mock('@xyflow/react', async (load) => ({
  ...await load<object>(),
  ReactFlow: () => { mocks.enter('bubble'); return <section data-area="bubble" />; },
}));
vi.mock('../Panel/DetailPanel.js', () => ({ DetailPanel: () => { mocks.enter('detail-panel'); return <section data-area="detail-panel" />; } }));
vi.mock('../IDE/AgentIDEOverlay.js', () => ({ AgentIDEOverlay: () => { mocks.enter('ide-pane'); return <section data-area="ide-pane" />; } }));
vi.mock('../IDE/VerifyDemoLayer.js', () => ({ VerifyDemoLayer: () => null }));
vi.mock('../Panel/TrashPurgeDialog.js', () => ({ TrashPurgeDialog: () => null }));
vi.mock('../IDE/MediaConvertDialog.js', () => ({ MediaConvertDialog: () => null }));
vi.mock('../../apps/AppWindow.js', () => ({ AppWindowHost: () => null }));
vi.mock('../IDE/FileWindow.js', () => ({ FileWindowHost: () => null }));
vi.mock('../Options/OptionsWindowHost.js', () => ({ OptionsWindowHost: () => null }));
vi.mock('../PermissionPrompt/PermissionPromptStack.js', () => ({ PermissionPromptStack: () => null }));
vi.mock('../CommandCenter/CommandCenterBoard.js', () => ({ CommandCenterBoard: () => { mocks.enter('board'); return <section data-area="board" />; } }));
vi.mock('../../apps/registry.js', () => ({ getInternalApp: (id: string) => ({ id, name: 'Editor', refKey: 'modelId' }) }));
vi.mock('../../apps/AppShellHost.js', () => ({ AppShellHost: () => { mocks.enter('app'); return <section data-area="app" />; } }));

const { DetachedShell } = await import('./DetachedShell.js');
const { OverlayShell } = await import('./OverlayShell.js');
const { CommandCenterShell } = await import('../CommandCenter/CommandCenterShell.js');
const { DetachedAppWindow } = await import('../../apps/DetachedAppWindow.js');

const PROJECT = 'shell-project';
let view: ReactTestRenderer;

beforeEach(() => {
  mocks.broken.clear();
  mocks.closeSelf.mockClear();
  resetAreaFailures();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  Object.assign(window, { api: { window: { closeSelf: mocks.closeSelf } } });
  useGraphStore.setState({
    activeProject: PROJECT, ideOverlays: {}, projects: { [PROJECT]: { name: PROJECT, path: '/shell-project' } },
    nodeMap: { agent: { id: 'agent', label: 'Agent', path: '', bubbleType: 'agent', status: 'idle', activity: 0 } },
    selectedNodeId: null,
  });
});
afterEach(() => {
  act(() => view?.unmount());
  useGraphStore.setState({ activeProject: null, ideOverlays: {}, projects: {}, nodeMap: {}, selectedNodeId: null });
  vi.restoreAllMocks();
});

const mount = (node: ReactElement): void => { act(() => { view = create(<AppErrorBoundary>{node}</AppErrorBoundary>, { createNodeMock: () => null }); }); };
const areas = (): string[] => view.root.findAllByType('section').map((n) => n.props['data-area'] as string).sort();
const alerts = (): ReactTestInstance[] => view.root.findAll((n) => typeof n.type === 'string' && n.props['role'] === 'alert');
const press = async (action: string): Promise<void> => { await act(async () => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };

describe('별도 창의 구역별 오류 격리', () => {
  it.each(['canvas', 'detail-panel', 'ide-pane'])('떼어 낸 탭 창 — %s 가 던져도 제목줄과 나머지는 남는다', (name) => {
    useGraphStore.getState().openIDEOverlay('agent', { pane: 'new' });
    mocks.broken.add(name);
    mount(<DetachedShell kind="project" tabKey={`p:${PROJECT}`} />);
    // 창이 제 탭을 잡으며 고른 것을 비우므로 선 다음에 고른다.
    act(() => { useGraphStore.setState({ selectedNodeId: 'agent' }); });
    expect(areas()).toEqual(['canvas', 'detail-panel', 'ide-pane', 'window-controls'].filter((n) => n !== name));
    expect(alerts()).toHaveLength(1);
  });

  it('지휘통제실 — 판이 던져도 제목줄은 남고 다시 시도할 수 있다', async () => {
    mocks.broken.add('board');
    mount(<CommandCenterShell projectId={PROJECT} />);
    expect(areas()).toEqual(['window-controls']);
    expect(alerts()).toHaveLength(1);
    mocks.broken.clear();
    await press('retry');
    expect(areas()).toEqual(['board', 'window-controls']);
  });

  it('독립 앱 창 — 앱이 던져도 제목줄은 남고 [닫기]가 창을 닫는다', async () => {
    mocks.broken.add('app');
    const initial: AppHash = { appId: 'editor', mode: 'main', params: { projectId: '/shell-project' } };
    mount(<DetachedAppWindow initial={initial} />);
    expect(areas()).toEqual(['window-controls']);
    await press('close');
    expect(mocks.closeSelf).toHaveBeenCalledTimes(1);
  });

  it('오버레이 — 접힌 버블이 던지면 그 자리에 알리고 [닫기]가 창을 닫는다', async () => {
    const closeSelf = vi.fn(async () => undefined);
    Object.assign(window, { api: { overlay: { closeSelf } } });
    mocks.broken.add('bubble');
    mount(<OverlayShell agentId="agent" projectId={PROJECT} />);
    expect(alerts()).toHaveLength(1);
    await press('close');
    expect(closeSelf).toHaveBeenCalledTimes(1);
  });

  it('오버레이 — 펼친 IDE 가 던지면 [닫기]가 열림 상태를 지우고 평소처럼 창을 닫는다', async () => {
    const closeSelf = vi.fn(async () => undefined);
    Object.assign(window, { api: { overlay: { closeSelf, expandSelf: async () => undefined, collapseSelf: async () => undefined } } });
    mount(<OverlayShell agentId="agent" projectId={PROJECT} />);
    mocks.broken.add('ide-pane');
    act(() => { useGraphStore.getState().openIDEOverlay('agent'); });
    expect(alerts()).toHaveLength(1);
    await press('close');
    expect(useGraphStore.getState().ideOverlays).toEqual({});
    expect(closeSelf).toHaveBeenCalledTimes(1);
  });
});
