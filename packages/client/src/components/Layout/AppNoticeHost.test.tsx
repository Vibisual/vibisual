import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../i18n/locales/en.json';

const mocks = vi.hoisted(() => {
  Object.assign(globalThis, {
    window: Object.assign(new EventTarget(), { location: { protocol: 'http:', host: 'localhost', hash: '' } }),
    document: Object.assign(new EventTarget(), { body: {}, documentElement: {} }),
  });
  return { blocked: null as (() => void) | null };
});
vi.mock('react-dom', () => ({ createPortal: (children: React.ReactNode) => children }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, values?: Record<string, unknown>) => {
      const text = key.split('.').reduce<unknown>((o, part) => (o as Record<string, unknown> | undefined)?.[part], en);
      return String(text ?? key).replace(/\{\{(\w+)\}\}/g, (_, name: string) => String(values?.[name] ?? ''));
    },
  }),
}));
vi.mock('../../transport/remoteAccessSignals.js', () => ({
  onExternalBlocked: (listener: () => void) => { mocks.blocked = listener; return () => { mocks.blocked = null; }; },
}));

const { AppNoticeHost } = await import('./AppNoticeHost.js');
const { appNotices, notifyRequestFailed } = await import('../../utils/appNotices.js');

let view: ReactTestRenderer;
const textOf = (node: ReactTestInstance): string => node.children.map((c) => (typeof c === 'string' ? c : textOf(c))).join('');
const messages = (): string[] => view.root.findAllByType('p').map(textOf);
const buttons = (): ReactTestInstance[] => view.root.findAllByType('button');
const card = (): ReactTestInstance => view.root.findAll((n) => n.type === 'div' && typeof n.props['onPointerEnter'] === 'function')[0]!;

beforeEach(() => {
  vi.useFakeTimers();
  act(() => { view = create(<AppNoticeHost />); });
});
afterEach(() => {
  act(() => { for (const { id } of appNotices.get()) appNotices.dismiss(id); });
  act(() => view.unmount());
  vi.useRealTimers();
});

describe('AppNoticeHost', () => {
  it('shows one plain sentence and keeps the server text behind Details', () => {
    act(() => notifyRequestFailed({ ok: false, status: 500, reason: 'failed', detail: 'EPERM: operation not permitted' }, 'POST /api/x'));
    expect(messages()).toEqual([en.common.requestFailed.failed]);
    expect(view.root.findAllByType('pre')).toHaveLength(0);
    act(() => buttons()[0]!.props['onClick']());
    expect(textOf(view.root.findByType('pre'))).toBe('POST /api/x · 500\nEPERM: operation not permitted');
    // 펼친 동안은 사라지지 않는다.
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(messages()).toHaveLength(1);
    act(() => buttons()[0]!.props['onClick']());
    act(() => { vi.advanceTimersByTime(8_000); });
    expect(messages()).toEqual([]);
  });

  it('opens the git text instead of repeating that it failed, and gives the reason when there is no text', () => {
    act(() => notifyRequestFailed({ ok: false, status: 500, reason: 'failed', detail: 'fatal: invalid reference' }, 'POST /api/create-worktree', { title: 'canvas.worktree.createFailed', showDetail: true }));
    expect(messages()[0]).toBe('The worktree was not created.');
    expect(textOf(view.root.findByType('pre'))).toBe('fatal: invalid reference');
    act(() => notifyRequestFailed({ ok: false, status: 0, reason: 'offline' }, 'POST /api/create-worktree', { title: 'canvas.worktree.createFailed', showDetail: true }));
    expect(messages()[1]).toBe(`The worktree was not created. ${en.common.requestFailed.offline}`);
  });

  it('shows only the newest two on a phone', () => {
    for (const reason of ['offline', 'missing', 'tooLarge'] as const) act(() => notifyRequestFailed({ ok: false, status: 0, reason }, 'POST /api/x'));
    const cards = view.root.findAll((n) => n.type === 'div' && typeof n.props['onPointerEnter'] === 'function');
    expect(cards.map((n) => String(n.props['className']).includes('max-md:hidden'))).toEqual([true, false, false]);
  });

  it('stays while the pointer is on it and closes with its button', () => {
    act(() => notifyRequestFailed({ ok: false, status: 0, reason: 'offline' }, 'POST /api/x'));
    act(() => card().props['onPointerEnter']({ pointerType: 'mouse' }));
    act(() => { vi.advanceTimersByTime(60_000); });
    expect(messages()).toHaveLength(1);
    act(() => buttons().at(-1)!.props['onClick']());
    expect(messages()).toEqual([]);
  });

  it('stacks the outside-the-home notice in the same column and lets presses through around the cards', () => {
    act(() => mocks.blocked?.());
    act(() => notifyRequestFailed({ ok: false, status: 0, reason: 'offline' }, 'POST /api/x'));
    const column = view.root.findByProps({ role: 'status' });
    expect(textOf(column)).toContain(en.common.requestFailed.external);
    expect(textOf(column)).toContain(en.common.requestFailed.offline);
    const classes = String(column.props['className']).split(' ');
    expect(classes).toContain('pointer-events-none');
    // 폰 360px 에서도 양끝 여백이 남고, 아래쪽 입력칸이 아니라 머리줄 아래에 선다.
    expect(classes).toContain('w-[min(28rem,calc(100vw-1rem))]');
    expect(classes.some((c) => c.startsWith('bottom-'))).toBe(false);
  });
});
