import { useContext, useRef } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useGraphStore } from '../../stores/graphStore.js';
import { isCanvasCovered } from '../../stores/canvasVisibility.js';
import { useIDEPaneKey } from './idePane.js';
import { IDEPaneHost } from './IDEPaneHost.js';
import { setPreviewRetained } from './retainedPreviewPanes.js';
import { IDEWindowFocusEnabledContext } from './splitCellContext.js';

vi.mock('./VerifyDemoLayer.js', () => ({ VerifyDemoLayer: () => null }));
vi.mock('./reading/useReadingSettings.js', () => ({ useReadingSettings: () => ({}) }));
vi.mock('./IDEActivityBar.js', () => ({ IDEActivityBar: () => null }));
vi.mock('./IDESidebar.js', () => ({ IDESidebar: () => null }));
vi.mock('./IDESplitView.js', () => ({ IDESplitView: () => null }));
vi.mock('./IDEStatusBar.js', () => ({ IDEStatusBar: () => null }));
vi.mock('./IDETabBar.js', () => ({ IDETabBar: () => null }));
vi.mock('./IDEEditorPane.js', () => ({
  IDEEditorPane: () => {
    const pane = useIDEPaneKey();
    const instance = useRef({});
    const visible = useContext(IDEWindowFocusEnabledContext);
    return <section data-pane={pane} data-background={!visible} data-instance={instance.current} />;
  },
}));

const PROJECT = 'preview-project';
let view: ReactTestRenderer;

beforeEach(() => {
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('window', Object.assign(new EventTarget(), { location: { hash: '' }, innerWidth: 1200, innerHeight: 800 }));
  vi.stubGlobal('document', new EventTarget());
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
  useGraphStore.setState({
    ideOverlays: {}, activeProject: PROJECT,
    nodeMap: { 'preview-agent': { id: 'preview-agent', label: 'Preview', path: '', bubbleType: 'agent', status: 'idle', activity: 0 } },
  });
  useGraphStore.getState().openIDEOverlay('preview-agent', { pane: 'new' });
});

afterEach(() => {
  act(() => view?.unmount());
  setPreviewRetained(PROJECT, 1, false);
  useGraphStore.setState({ ideOverlays: {}, activeProject: null });
  vi.unstubAllGlobals();
});

describe('작업 중인 미리보기의 IDE 창 수명', () => {
  it('다른 프로젝트·iframe·캔버스 접기를 거쳐도 같은 창에 돌아오고 닫으면 해제한다', () => {
    act(() => { view = create(<IDEPaneHost />); });
    const pane = () => view.root.findByType('section');
    const original = pane().props['data-instance'];
    const expectSame = (background: boolean) => {
      expect(pane().props['data-instance']).toBe(original);
      expect(pane().props['data-background']).toBe(background);
    };
    expectSame(false);
    act(() => setPreviewRetained(PROJECT, 1, true));
    act(() => useGraphStore.setState({ activeProject: 'another-project' }));
    expectSame(true);
    expect(isCanvasCovered()).toBe(false);
    act(() => { window.dispatchEvent(Object.assign(new Event('keydown'), { key: 'Escape' })); });
    expectSame(true);
    act(() => useGraphStore.setState({ activeProject: PROJECT }));
    expectSame(false);
    act(() => view.update(<IDEPaneHost canvasVisible={false} />));
    expectSame(true);
    act(() => view.update(<IDEPaneHost />));
    expectSame(false);
    act(() => useGraphStore.getState().setIDEPaneCollapsed(PROJECT, true));
    expectSame(true);
    act(() => useGraphStore.getState().closeIDEOverlay(PROJECT));
    expect(view.toJSON()).toBeNull();
  });

  it('같은 도크의 뒤 탭과 일시적으로 비어 있는 에이전트 스냅샷에서도 문서를 해제하지 않는다', () => {
    const st = useGraphStore.getState();
    const node = st.nodeMap['preview-agent']!;
    useGraphStore.setState({ nodeMap: { ...st.nodeMap, second: { ...node, id: 'second' } } });
    st.openIDEOverlay('second', { pane: 'new' });
    const keys = Object.keys(useGraphStore.getState().ideOverlays);
    for (const key of keys) st.setIDEPaneDock(key, { side: 'right', size: 480, order: 0 });
    st.focusIDEPane(PROJECT);
    act(() => { view = create(<IDEPaneHost />); });
    const pane = () => view.root.findByProps({ 'data-pane': PROJECT });
    const original = pane().props['data-instance'];
    act(() => setPreviewRetained(PROJECT, 1, true));
    act(() => st.focusIDEPane(keys.find((key) => key !== PROJECT)!));
    expect(pane().props['data-background']).toBe(true);
    expect(pane().props['data-instance']).toBe(original);
    act(() => st.focusIDEPane(PROJECT));
    expect(pane().props['data-background']).toBe(false);
    const nodes = useGraphStore.getState().nodeMap;
    act(() => useGraphStore.setState({ nodeMap: {} }));
    expect(pane().props['data-background']).toBe(true);
    act(() => useGraphStore.setState({ nodeMap: nodes }));
    expect(pane().props['data-background']).toBe(false);
    expect(pane().props['data-instance']).toBe(original);
  });

  it('제어가 꺼진 창은 프로젝트 전환 때 해제한다', () => {
    act(() => { view = create(<IDEPaneHost />); });
    expect(view.root.findAllByType('section')).toHaveLength(1);
    act(() => useGraphStore.setState({ activeProject: 'another-project' }));
    expect(view.toJSON()).toBeNull();
  });
});
