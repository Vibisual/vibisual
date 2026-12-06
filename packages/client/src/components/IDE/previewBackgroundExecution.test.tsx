import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PREVIEW_CONTROL_PRESENCE_PATH, type PreviewPresenceEntry } from '@vibisual/shared';
import { IDEHtmlPreview } from './IDEHtmlPreview.js';
import { IDEWebPagePane } from './IDEWebPagePane.js';
import { PreviewBrowserBar } from './PreviewBrowserBar.js';
import { handlePreviewControlRequest, previewControlClientId, resetPreviewControlForTest } from './previewControlClient.js';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../transport/index.js', () => ({ isPackagedDesktop: () => false }));
vi.mock('./idePane.js', () => ({ useIDEPaneActions: () => ({ openEditorFile: vi.fn() }) }));

const site = 'https://example.org/';
const setExecution = vi.fn<(target: number | string, enabled: boolean) => Promise<boolean>>();
const executeScript = vi.fn<(code: string) => Promise<unknown>>();
const guest = Object.assign(new EventTarget(), { getWebContentsId: () => 17, executeJavaScript: executeScript });
const report = vi.fn<(on: boolean) => void>();
let entries: PreviewPresenceEntry[];
let view: ReactTestRenderer;

beforeEach(() => {
  vi.useFakeTimers();
  entries = [];
  setExecution.mockReset().mockResolvedValue(true);
  executeScript.mockReset().mockResolvedValue({ ok: true, text: 'page state' });
  report.mockReset();
  const storage = new Map<string, string>();
  vi.stubGlobal('localStorage', { getItem: (k: string) => storage.get(k), setItem: (k: string, v: string) => storage.set(k, v) });
  vi.stubGlobal('window', Object.assign(new EventTarget(), {
    api: { setPreviewBackgroundExecution: setExecution },
    customElements: { get: () => class {} },
  }));
  vi.stubGlobal('fetch', vi.fn(async (path: string, init: RequestInit) => {
    if (path === PREVIEW_CONTROL_PRESENCE_PATH) entries = JSON.parse(String(init.body)).previews;
    return new Response();
  }));
});

afterEach(() => {
  act(() => view.unmount());
  resetPreviewControlForTest();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function renderPages(webVisible: boolean, showFile = true): React.JSX.Element {
  return <>
    <IDEWebPagePane root="/project" url={site} visible={webVisible} onControlChange={report} onNavigate={() => {}} />
    {showFile && <IDEHtmlPreview root="/project" relPath="index.html" mtimeMs={1} visible={!webVisible} onOpenExternal={() => {}} />}
  </>;
}

function toggle(index: number): void {
  act(() => view.root.findAllByType(PreviewBrowserBar)[index]!.props.agentControl.onToggle());
}

describe('preview background execution', () => {
  it('attaches the webview after dom-ready and releases it on disable and close', () => {
    act(() => { view = create(renderPages(true, false), { createNodeMock: () => guest }); });
    expect(report).toHaveBeenLastCalledWith(false);
    toggle(0);
    expect(report).toHaveBeenLastCalledWith(true);
    expect(setExecution).not.toHaveBeenCalled();
    act(() => { guest.dispatchEvent(new Event('dom-ready')); });
    act(() => view.update(renderPages(false, false)));
    expect(setExecution.mock.calls).toEqual([[17, true]]);
    toggle(0);
    expect(report).toHaveBeenLastCalledWith(false);
    expect(setExecution).toHaveBeenLastCalledWith(17, false);
    toggle(0);
    act(() => view.update(<></>));
    expect(setExecution.mock.calls).toEqual([[17, true], [17, false], [17, true], [17, false]]);
  });

  it('keeps the hidden target reachable while foreground selection owns priority', async () => {
    act(() => { view = create(renderPages(true), { createNodeMock: (e) => e.type === 'webview' ? guest : null }); });
    act(() => { guest.dispatchEvent(new Event('dom-ready')); });
    toggle(0);
    vi.advanceTimersByTime(300);
    const web = entries.find((p) => p.relPath === site)!;
    expect(web.allowed).toBe(true);

    act(() => view.update(renderPages(false)));
    toggle(1);
    const fileTarget = setExecution.mock.lastCall![0];
    expect(typeof fileTarget).toBe('string');
    act(() => { guest.dispatchEvent(Object.assign(new Event('did-navigate-in-page'), { url: site + 'discover' })); });
    vi.advanceTimersByTime(300);
    expect(entries[0]?.relPath).toBe('index.html');
    expect(entries.find((p) => p.relPath === site)).toMatchObject({ ...web, page: site + 'discover' });
    executeScript.mockClear();
    await act(async () => {
      await handlePreviewControlRequest({
        clientId: previewControlClientId(), previewId: web.previewId, requestId: 'hidden',
        agentId: 'agent', action: 'snapshot', args: {},
      });
    });
    expect(executeScript).toHaveBeenCalled();
    vi.advanceTimersByTime(30_000);
    expect(entries[0]?.relPath).toBe('index.html');
    act(() => view.update(renderPages(true)));
    vi.advanceTimersByTime(300);
    expect(entries[0]).toMatchObject({ previewId: web.previewId, page: site + 'discover' });
    expect(entries[0]!.activeAt).toBeGreaterThan(web.activeAt);
    act(() => view.update(renderPages(true, false)));
    vi.advanceTimersByTime(300);
    expect(entries).toHaveLength(1);
    expect(setExecution).toHaveBeenLastCalledWith(fileTarget, false);
  });
});
