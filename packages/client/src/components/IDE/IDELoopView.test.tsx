import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BubbleData } from '@vibisual/shared';
import i18n from '../../i18n/index.js';
import { agentSessionInputKey, useGraphStore } from '../../stores/graphStore.js';
import { sessionFormDraftKey, useSessionFormDraftStore } from '../../stores/sessionFormDrafts.js';
import { IDELoopView } from './IDELoopView.js';

vi.mock('./idePane.js', () => ({ useIDEPaneValue: (pick: (pane: { activeSessionId: string }) => unknown) => pick({ activeSessionId: 'sub' }) }));

const draftKey = sessionFormDraftKey('ide.loop', agentSessionInputKey('agent', 'sub'));
const draft = (): unknown => useSessionFormDraftStore.getState().drafts[draftKey]?.values['command'];

let view: ReactTestRenderer;
beforeEach(async () => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }));
  const agent = { id: 'agent', customCreated: true } as unknown as BubbleData;
  useGraphStore.setState({ agents: [agent], nodeMap: { agent } });
  await act(async () => { view = create(<IDELoopView agentId="agent" />); });
  act(() => view.root.findByType('textarea').props.onChange({ target: { value: 'keep me' } }));
});
afterEach(() => {
  act(() => view.unmount());
  useSessionFormDraftStore.setState({ drafts: {} });
  useGraphStore.setState(useGraphStore.getInitialState());
  vi.unstubAllGlobals();
});

const press = async (key: string): Promise<void> => {
  const button = view.root.findAllByType('button').find((node) => node.children[0] === i18n.t(key))!;
  await act(async () => { button.props.onClick(); });
};
const alertText = (): string => view.root.findAll((node) => node.props.role === 'alert').map((node) => node.children.join('')).join('|');

it.each([
  ['invalid', async () => new Response('{"error":"command required"}', { status: 400 })],
  ['forbidden', async () => new Response('{}', { status: 403 })],
  ['missing', async () => new Response('{}', { status: 404 })],
  ['failed', async () => new Response('<html>', { status: 500 })],
  ['offline', async () => { throw new TypeError('Failed to fetch'); }],
])('keeps the typed command and says why when the save is refused (%s)', async (reason, refuse) => {
  vi.stubGlobal('fetch', vi.fn(refuse));
  await press('ide.loop.start');
  expect(draft()).toBe('keep me');
  expect(view.root.findByType('textarea').props.value).toBe('keep me');
  expect(alertText()).toBe(i18n.t('ide.loop.saveFailed', { reason: i18n.t(`common.requestFailed.${reason}`) }));
});

it('drops the draft and the failure line once the server accepts the loop', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}', { status: 500 })));
  await press('ide.loop.start');
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}')));
  await press('ide.loop.start');
  expect(draft()).toBeUndefined();
  expect(alertText()).toBe('');
});
