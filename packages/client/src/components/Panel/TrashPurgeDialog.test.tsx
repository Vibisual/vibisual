import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost', hash: '' } }),
    document: Object.assign(new EventTarget(), { body: {}, documentElement: {} }),
  });
});
vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({ t: (key: string, options?: { reason?: string }) => (options?.reason ? `${key} ${options.reason}` : key) }),
}));
vi.mock('../Layout/LayerRoot.js', () => ({ LayerRoot: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

const { TrashPurgeDialog } = await import('./TrashPurgeDialog.js');
const { useGraphStore } = await import('../../stores/graphStore.js');
const { appNotices } = await import('../../utils/appNotices.js');

let view: ReactTestRenderer;
const confirmButton = (): ReactTestInstance => view.root.findAllByType('button').at(-1)!;
const alerts = (): string[] => view.root.findAllByProps({ role: 'alert' }).map((n) => n.children.join(''));
const press = async (): Promise<void> => { await act(async () => { await confirmButton().props['onClick'](); }); };

beforeEach(() => {
  useGraphStore.setState({ trashPurgeTarget: { ids: ['a', 'b'] }, nodeMap: {} });
  act(() => { view = create(<TrashPurgeDialog />); });
});
afterEach(() => {
  act(() => view.unmount());
  vi.unstubAllGlobals();
  useGraphStore.setState({ trashPurgeTarget: null });
});

describe('TrashPurgeDialog', () => {
  it('stays open and says why when nothing was deleted, then closes once a retry works', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
    await press();
    expect(useGraphStore.getState().trashPurgeTarget).not.toBeNull();
    expect(alerts()).toEqual(['trash.purgeFailed common.requestFailed.offline']);
    expect(confirmButton().props['disabled']).toBe(false);
    // 그 자리에서 말했으니 알림을 겹치지 않는다.
    expect(appNotices.get()).toEqual([]);

    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true,"purged":["a","b"],"missing":[]}')));
    await press();
    expect(useGraphStore.getState().trashPurgeTarget).toBeNull();
  });

  it('stays open when the server refuses', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"error":"Internal server error"}', { status: 500 })));
    await press();
    expect(useGraphStore.getState().trashPurgeTarget).not.toBeNull();
    expect(alerts()).toEqual(['trash.purgeFailed common.requestFailed.failed']);
  });
});
