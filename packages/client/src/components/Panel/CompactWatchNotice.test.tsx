import type { CompactWatchState } from '@vibisual/shared';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, expect, it, vi } from 'vitest';
import i18n from '../../i18n/index.js';
import type { CompactWatchLine } from '../../utils/compactWatchView.js';
import { CompactWatchNotice } from './CompactWatchNotice.js';

let view: ReactTestRenderer;
afterEach(() => {
  act(() => view.unmount());
  vi.unstubAllGlobals();
});

const line = (over: Partial<CompactWatchLine> = {}): CompactWatchLine => ({
  row: { sessionId: 'uuid', subAgentId: 'sub', level: 'overdue', canSendCompact: true } as CompactWatchState,
  level: 'overdue', percent: 96, action: 'send', ...over,
});
const render = (l: CompactWatchLine): void => {
  act(() => { view = create(<CompactWatchNotice lines={[l]} showSession={false} />); });
};
const text = (): string => JSON.stringify(view.toJSON());
const T = 'panel.insurance.watch.';

it('tells the three states apart', () => {
  const seen = (['overdue', 'stalled', 'rejected'] as const).map((level) => {
    render(line({ level }));
    expect(text()).toContain(i18n.t(`${T}${level}`, { percent: 96 }));
    return text();
  });
  expect(new Set(seen).size).toBe(3);
});

it('asks the server to compact that tab and keeps the reason when it refuses', async () => {
  const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}', { status: 403 }));
  vi.stubGlobal('fetch', fetchMock);
  render(line());
  await act(async () => { view.root.findByType('button').props.onClick(); });
  expect(fetchMock.mock.calls[0]).toEqual(['/api/insurance/compact', expect.objectContaining({ method: 'POST', body: '{"subAgentId":"sub"}' })]);
  expect(view.root.findByProps({ role: 'alert' }).children.join('')).toContain(i18n.t('common.requestFailed.forbidden'));
  expect(view.root.findByType('button').props.disabled).toBe(false);
});

it.each([
  ['scheduled', {}],
  ['elsewhere', { command: '/compact' }],
] as const)('has no button when the compaction is %s', (action, params) => {
  render(line({ action }));
  expect(view.root.findAllByType('button')).toHaveLength(0);
  expect(text()).toContain(i18n.t(`${T}${action}`, params));
});
