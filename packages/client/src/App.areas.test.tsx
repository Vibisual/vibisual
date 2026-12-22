import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useIDEPaneKey } from './components/IDE/idePane.js';
import { AppErrorBoundary } from './components/Layout/AppErrorBoundary.js';
import { resetAreaFailures } from './components/Layout/areaFailure.js';
import { useGraphStore } from './stores/graphStore.js';

/** 이름이 적힌 화면은 던지고, 나머지는 자기 이름을 단 표식 하나만 그린다. */
const mocks = vi.hoisted(() => {
  // 셸과 스토어는 모듈이 실릴 때 창·문서를 읽는다.
  Object.assign(globalThis, {
    HTMLElement: class {},
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost', hash: '' }, innerWidth: 1200, innerHeight: 800 }),
    document: Object.assign(new EventTarget(), { body: {}, visibilityState: 'visible', documentElement: { classList: { toggle: () => undefined, remove: () => undefined } } }),
  });
  const broken = new Set<string>();
  return { broken, enter: (name: string): void => { if (broken.has(name)) throw new Error(`${name} failed`); } };
});

vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock('./hooks/useWebSocket.js', () => ({ useWebSocket: () => ({ status: 'connected' }) }));
vi.mock('./hooks/useDetachedSync.js', () => ({ useDetachedSync: () => undefined }));
vi.mock('./hooks/useOverlaySync.js', () => ({ useOverlaySync: () => undefined }));
vi.mock('./hooks/useOverlayReveal.js', () => ({ useOverlayReveal: () => undefined }));
vi.mock('./hooks/useDetachedFollowRelease.js', () => ({ useDetachedFollowRelease: () => undefined }));
vi.mock('./hooks/useCommandCenterReveal.js', () => ({ useCommandCenterReveal: () => undefined }));
vi.mock('./hooks/useShellFolderOpen.js', () => ({ useShellFolderOpen: () => undefined }));
vi.mock('./hooks/useMobileBackAsEscape.js', () => ({ useMobileBackAsEscape: () => undefined }));
vi.mock('./hooks/useCodexModelsAutoRefresh.js', () => ({ useCodexModelsAutoRefresh: () => undefined }));
vi.mock('./hooks/useIsMobile.js', () => ({ useLowPowerMode: () => false, useIsNarrowViewport: () => false, isNarrowViewportNow: () => false, useFloatingWindowFullScreenLock: () => false }));
vi.mock('./utils/mainWindowReady.js', () => ({ installMainWindowReadySignal: () => () => undefined }));
vi.mock('./utils/mainWindowReadyNotify.js', () => ({ sendMainWindowReady: () => undefined }));

vi.mock('./components/Layout/Header.js', () => ({ Header: () => { mocks.enter('header'); return <section data-area="header" />; } }));
vi.mock('./components/Layout/ImmersiveExitControl.js', () => ({ ImmersiveExitControl: () => null }));
vi.mock('./components/BubbleMap/BubbleMap.js', () => ({ BubbleMap: () => { mocks.enter('canvas'); return <section data-area="canvas" />; } }));
vi.mock('./components/BubbleMap/CanvasBreadcrumb.js', () => ({ CanvasBreadcrumb: () => null }));
vi.mock('./components/BubbleMap/CanvasLoadingHint.js', () => ({ CanvasLoadingHint: () => null }));
vi.mock('./components/BubbleMap/TrashToolbar.js', () => ({ TrashToolbar: () => null }));
vi.mock('./components/Layout/IframeView.js', () => ({ IframeView: () => null }));
vi.mock('./components/Layout/StubProjectPlaceholder.js', () => ({ StubProjectPlaceholder: () => null }));
vi.mock('./components/Panel/DetailPanel.js', () => ({ DetailPanel: () => { mocks.enter('detail-panel'); return <section data-area="detail-panel" />; } }));
vi.mock('./components/Panel/DebugPanel.js', () => ({ DebugPanel: () => { mocks.enter('debug-panel'); return <section data-area="debug-panel" />; } }));
vi.mock('./components/IDE/AgentIDEOverlay.js', () => ({ AgentIDEOverlay: () => {
  const name = `ide-pane:${useIDEPaneKey()}`;
  mocks.enter(name);
  return <section data-area={name} />;
} }));
vi.mock('./components/IDE/VerifyDemoLayer.js', () => ({ VerifyDemoLayer: () => null }));
vi.mock('./components/Guide/GuideWindow.js', () => ({ GuideWindow: () => { mocks.enter('overlay:guide'); return <section data-area="overlay:guide" />; } }));
vi.mock('./components/Options/OptionsWindowHost.js', async () => {
  const { useGraphStore: store } = await import('./stores/graphStore.js');
  return { OptionsWindowHost: () => {
    if (store((s) => s.optionsCategory) === null) return null;
    mocks.enter('overlay:options');
    return <section data-area="overlay:options" />;
  } };
});
vi.mock('./components/Panel/WorktreeDeleteDialog.js', () => ({ WorktreeDeleteDialog: () => null }));
vi.mock('./components/Panel/TrashPurgeDialog.js', () => ({ TrashPurgeDialog: () => null }));
vi.mock('./components/IDE/MediaConvertDialog.js', () => ({ MediaConvertDialog: () => null }));
vi.mock('./components/LocalModel/LocalModelWindow.js', () => ({ LocalModelWindow: () => null }));
vi.mock('./apps/AppWindow.js', () => ({ AppWindowHost: () => null }));
vi.mock('./components/IDE/FileWindow.js', () => ({ FileWindowHost: () => null }));
vi.mock('./components/PermissionPrompt/PermissionPromptStack.js', () => ({ PermissionPromptStack: () => null }));
vi.mock('./components/Auth/LoginWindow.js', () => ({ LoginWindow: () => null }));
vi.mock('./components/Auth/ClaudeSetupGate.js', () => ({ ClaudeSetupGate: () => null, ClaudeSetupBanner: () => null }));
vi.mock('./components/Auth/ProjectFolderGate.js', () => ({ ProjectFolderGate: () => null, ProjectFolderBanner: () => null }));
vi.mock('./components/Engine/EngineChooserGate.js', () => ({ EngineChooserGate: () => null }));
vi.mock('./components/Codex/CodexSetupGate.js', () => ({ CodexSetupGate: () => null, CodexSetupBanner: () => null }));
vi.mock('./components/Codex/CodexLoginWindow.js', () => ({ CodexLoginWindow: () => null }));

const { App } = await import('./App.js');

const PROJECT = 'area-project';
const PANE_A = `ide-pane:${PROJECT}`;
let paneB: string;
let view: ReactTestRenderer;

beforeEach(() => {
  mocks.broken.clear();
  resetAreaFailures();
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const node = (id: string) => ({ id, label: id, path: '', bubbleType: 'agent' as const, status: 'idle' as const, activity: 0 });
  useGraphStore.setState({
    activeProject: PROJECT, ideOverlays: {}, activeIframeId: null, debugMode: true,
    nodeMap: { first: node('first'), second: node('second') }, selectedNodeId: 'first',
    guideCategory: 'start', optionsCategory: 'agent',
  });
  useGraphStore.getState().openIDEOverlay('first', { pane: 'new' });
  useGraphStore.getState().openIDEOverlay('second', { pane: 'new' });
  paneB = `ide-pane:${Object.keys(useGraphStore.getState().ideOverlays).find((key) => key !== PROJECT)!}`;
  act(() => { view = create(<AppErrorBoundary><App /></AppErrorBoundary>); });
});

afterEach(() => {
  act(() => view.unmount());
  useGraphStore.setState({ ideOverlays: {}, activeProject: null, nodeMap: {}, selectedNodeId: null, debugMode: false, guideCategory: null, optionsCategory: null });
  vi.restoreAllMocks();
});

const areas = (): string[] => view.root.findAllByType('section').map((n) => n.props['data-area'] as string).sort();
const alerts = (): ReactTestInstance[] => view.root.findAll((n) => typeof n.type === 'string' && n.props['role'] === 'alert');
const press = (action: string): void => { act(() => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };
/** 셸을 다시 그리게 해 그 구역이 이번 렌더에서 던지게 한다. */
const breakArea = (name: string): void => { mocks.broken.add(name); act(() => { view.update(<AppErrorBoundary key="again"><App /></AppErrorBoundary>); }); };
const all = (): string[] => ['canvas', 'debug-panel', 'detail-panel', 'header', PANE_A, paneB, 'overlay:guide', 'overlay:options'].sort();

describe('메인 창의 구역별 오류 격리', () => {
  it('멀쩡할 때 모든 구역이 선다', () => {
    expect(areas()).toEqual(all());
    expect(alerts()).toHaveLength(0);
  });

  const cases: ReadonlyArray<readonly [label: string, area: () => string, closable: boolean]> = [
    ['header', () => 'header', false],
    ['canvas', () => 'canvas', false],
    ['debug-panel', () => 'debug-panel', true],
    ['detail-panel', () => 'detail-panel', true],
    ['IDE 창 하나', () => PANE_A, true],
    ['두 번째 IDE 창', () => paneB, true],
    ['guide', () => 'overlay:guide', true],
    ['options', () => 'overlay:options', true],
  ];
  it.each(cases)('%s 가 던져도 나머지 구역은 모두 그대로다', (_label, name, closable) => {
    const area = name();
    const others = all().filter((n) => n !== area);
    breakArea(area);
    expect(areas()).toEqual(others);
    expect(alerts()).toHaveLength(1);
    expect(view.root.findAllByProps({ 'data-area-action': 'close' })).toHaveLength(closable ? 1 : 0);

    // 고쳐지지 않은 채 다시 시도해도 이웃은 흔들리지 않는다.
    press('retry');
    expect(areas()).toEqual(others);
    if (closable) {
      // 닫으면 그 구역만 사라지고 복구 화면도 남지 않는다.
      press('close');
      expect(areas()).toEqual(others);
      expect(alerts()).toHaveLength(0);
    } else {
      mocks.broken.clear();
      press('retry');
      expect(areas()).toEqual(all());
    }
  });

  it('죽은 IDE 창을 닫으면 그 창의 자리만 지워진다', () => {
    breakArea(paneB);
    press('close');
    expect(Object.keys(useGraphStore.getState().ideOverlays)).toEqual([PROJECT]);
  });

  it('상세 패널은 다른 것을 고르면 스스로 다시 선다', () => {
    breakArea('detail-panel');
    mocks.broken.clear();
    act(() => { useGraphStore.setState({ selectedNodeId: 'second' }); });
    expect(areas()).toEqual(all());
  });
});
