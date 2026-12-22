import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppErrorBoundary } from '../components/Layout/AppErrorBoundary.js';
import { resetAreaFailures } from '../components/Layout/areaFailure.js';
import { FileWindowHost } from '../components/IDE/FileWindow.js';
import { openFileInFileWindow } from '../components/IDE/fileWindowOpen.js';
import { useFileWindowsStore } from '../stores/fileWindows.js';
import { useGraphStore } from '../stores/graphStore.js';
import { __resetCaptureWindowsForTest } from '../components/BubbleMap/captureWindowManager.js';
import { AppWindowHost } from './AppWindow.js';
import type { AppHash } from './appHash.js';
import { useAppWindowsStore, type AppWindow } from './appWindows.js';
import { registerAppWindowCloseGuard } from './appWindowCloseGuard.js';

const mocks = vi.hoisted(() => {
  const broken = new Set<string>();
  return { broken, enter: (name: string): void => { if (broken.has(name)) throw new Error(`${name} failed`); } };
});
vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock('./useAppWindowRedock.js', () => ({ useAppWindowRedock: () => undefined }));
vi.mock('./registry.js', () => {
  const Icon = (): null => null;
  const app = { id: 'editor', name: 'Editor', nameKey: 'editor', icon: Icon, color: '#334455', glow: '#667788', open: async () => true };
  return { getInternalApp: () => app, appShellParams: (_app: unknown, args: Record<string, unknown>) => args };
});
vi.mock('./AppShellHost.js', () => ({ AppShellHost: ({ hash }: { hash: AppHash }) => {
  const id = String(hash.params['appWindowId']);
  mocks.enter(id);
  return <textarea data-editor={id} />;
} }));
vi.mock('../components/IDE/IDEEditorPane.js', () => ({
  IDEEditorPane: () => { mocks.enter('file-pane'); return <textarea data-editor="file-pane" />; },
}));
vi.mock('../components/IDE/IDEMainArea.js', () => ({ ImageLightboxHost: () => null }));

const base = { appId: 'editor', projectId: '/projects/a', geometry: { x: 0, y: 0, w: 600, h: 400 } };
const windowA: AppWindow = { ...base, id: 'window-a', ref: 'a', focusAt: 1 };
const windowB: AppWindow = { ...base, id: 'window-b', ref: 'b', focusAt: 2 };
let view: ReactTestRenderer;

beforeEach(() => {
  mocks.broken.clear();
  resetAreaFailures();
  __resetCaptureWindowsForTest();
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { innerWidth: 1280, innerHeight: 900, screenX: 0, screenY: 0, location: { hash: '' }, setTimeout, clearTimeout, setInterval, clearInterval }));
  vi.stubGlobal('document', Object.assign(new EventTarget(), { body: {} }));
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ json: async () => ({}) }));
  useGraphStore.setState({ activeProject: 'project-a', activeIframeId: null, ideOverlays: {}, stubProjects: {}, projects: { 'project-a': { name: 'project-a', path: '/projects/a' }, 'project-b': { name: 'project-b', path: '/projects/b' } } } as never);
  useAppWindowsStore.setState({ windows: [windowA, windowB] });
});
afterEach(() => {
  act(() => view?.unmount());
  useAppWindowsStore.setState({ windows: [] });
  useFileWindowsStore.setState({ windows: [] });
  useGraphStore.setState({ ideOverlays: {}, activeProject: null, projects: {} });
  __resetCaptureWindowsForTest();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const mount = (): void => {
  act(() => {
    view = create(<AppErrorBoundary><AppWindowHost /><FileWindowHost /></AppErrorBoundary>, {
      createNodeMock: () => ({ getBoundingClientRect: () => ({ left: 0, top: 0, width: 600, height: 400 }), addEventListener: () => undefined, removeEventListener: () => undefined }),
    });
  });
};
const editors = (): string[] => view.root.findAllByType('textarea').map((n) => n.props['data-editor'] as string).sort();
const alerts = () => view.root.findAll((n) => typeof n.type === 'string' && n.props['role'] === 'alert');
const press = async (action: string): Promise<void> => { await act(async () => { (view.root.findByProps({ 'data-area-action': action }).props.onClick as () => void)(); }); };

describe('앱 안 창 하나의 오류 격리', () => {
  it('앱 화면이 죽어도 창 틀과 옆 창은 남고, [닫기]가 그 창만 목록에서 지운다', async () => {
    mocks.broken.add('window-a');
    mount();
    expect(editors()).toEqual(['window-b']);
    expect(alerts()).toHaveLength(1);
    expect(view.root.findAllByProps({ 'data-app-window-titlebar': '' }).filter((n) => typeof n.type === 'string')).toHaveLength(2);
    await press('close');
    expect(useAppWindowsStore.getState().windows.map((w) => w.id)).toEqual(['window-b']);
    expect(alerts()).toHaveLength(0);
  });

  it('닫기를 막는 앱이면 복구 화면의 [닫기]도 그 답을 따른다', async () => {
    const off = registerAppWindowCloseGuard('window-a', () => false);
    mocks.broken.add('window-a');
    mount();
    await press('close');
    expect(useAppWindowsStore.getState().windows).toHaveLength(2);
    off();
  });

  it('다시 시도하면 그 창의 앱이 다시 선다', async () => {
    mocks.broken.add('window-a');
    mount();
    mocks.broken.clear();
    await press('retry');
    expect(editors()).toEqual(['window-a', 'window-b']);
  });
});

describe('파일 창의 오류 격리', () => {
  it('판이 죽어도 앱 안 창은 남고, [닫기]가 창과 판 자리를 함께 지운다', async () => {
    openFileInFileWindow('/projects/a/note.txt');
    mocks.broken.add('file-pane');
    mount();
    expect(editors()).toEqual(['window-a', 'window-b']);
    expect(alerts()).toHaveLength(1);
    await press('close');
    expect(useFileWindowsStore.getState().windows).toEqual([]);
    expect(useGraphStore.getState().ideOverlays).toEqual({});
    expect(alerts()).toHaveLength(0);
  });
});
