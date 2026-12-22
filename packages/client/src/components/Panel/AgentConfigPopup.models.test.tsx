import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_CONFIG, type AgentConfig } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import i18n from '../../i18n/index.js';
import { AgentConfigPopup } from './AgentConfigPopup.js';

vi.mock('react-dom', () => ({ createPortal: (children: ReactNode) => children }));

let view: ReactTestRenderer;
beforeEach(() => {
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval }));
  vi.stubGlobal('document', { body: {}, documentElement: {} });
  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
});
afterEach(() => {
  act(() => view?.unmount());
  useGraphStore.setState(useGraphStore.getInitialState());
  vi.unstubAllGlobals();
});

async function renderModelCard(config: AgentConfig): Promise<void> {
  await act(async () => {
    view = create(<AgentConfigPopup agentId="agent" config={config} currentColor="#111" section="model" onClose={() => {}} />);
  });
}

function clickLabel(label: string): void {
  const span = view.root.findAllByType('span').find((node) => node.children[0] === label);
  expect(span?.parent?.type).toBe('button');
  act(() => span!.parent!.props.onClick());
}

it('opens the Codex menu with the inherited and explicit CLI IDs even when both display names match', async () => {
  const inherited = 'gpt-6.1-sol';
  const selected = 'gpt-6.2-sol';
  useGraphStore.setState({
    userDefaults: { updatedAt: 1, engineConfigs: { codex: { provider: { kind: 'codex-cli', modelId: inherited, modelName: 'Sol' } } } },
    codexModels: { checkedAt: 1, models: [inherited, selected].map((slug) => ({ slug, displayName: 'Sol', reasoningLevels: [] })) },
  });
  await renderModelCard({ ...DEFAULT_AGENT_CONFIG, provider: { kind: 'codex-cli', modelId: selected, modelName: 'Sol' } });
  clickLabel(selected);
  const inheritedLabel = i18n.t('panel.agentConfig.effective.resolved', { value: inherited, source: i18n.t('providers.inheritProject') });
  clickLabel(inheritedLabel);
  expect(view.root.findAllByType('span').some((node) => node.children[0] === inheritedLabel)).toBe(true);
});

it('keeps the pinned Claude version when its current model row is selected again', async () => {
  const pin = 'claude-opus-4-7';
  await renderModelCard({ ...DEFAULT_AGENT_CONFIG, model: 'opus', modelVersion: pin });
  clickLabel(pin);
  const rows = view.root.findAllByType('span').filter((node) => node.children[0] === pin && node.parent?.type === 'button');
  expect(rows).toHaveLength(2);
  act(() => rows[1]!.parent!.props.onClick());
  expect(view.root.findAllByType('span').filter((node) => node.children[0] === pin && node.parent?.type === 'button')).toHaveLength(1);
});

it('labels the version row by model ID alone — no "Latest" word, no duplicate ID, no CLI argument preview', async () => {
  useGraphStore.setState({
    modelRegistry: {
      updatedAt: 1, sourceMix: 'api-merged',
      entries: [
        { id: 'claude-opus-4-8', family: 'opus', source: 'api', isLatestOfFamily: true },
        { id: 'claude-opus-4-7', family: 'opus', source: 'api' },
      ],
    },
  });
  await renderModelCard({ ...DEFAULT_AGENT_CONFIG, model: 'opus' });
  const options = view.root.findAllByType('option').map((node) => String(node.children[0]));
  expect(options.slice(0, 2)).toEqual(['claude-opus-4-8', 'claude-opus-4-7']);
  expect(options.filter((label) => label === 'claude-opus-4-8')).toHaveLength(1);
  expect(options.some((label) => /latest|최신/i.test(label))).toBe(false);
  expect(view.root.findAllByType('span').some((node) => typeof node.children[0] === 'string' && node.children[0].startsWith('→'))).toBe(false);
});

it.each([
  ['a rejected save', async () => new Response('{}', { status: 500 })],
  ['an unreachable server', async () => { throw new Error('offline'); }],
])('stays open and says so after %s, then closes once the save goes through', async (_name, failingFetch) => {
  const onClose = vi.fn();
  await act(async () => {
    view = create(<AgentConfigPopup agentId="agent" config={DEFAULT_AGENT_CONFIG} currentColor="#111" section="model" onClose={onClose} />);
  });
  const save = async (): Promise<void> => {
    const button = view.root.findAllByType('button').find((node) => node.children[0] === i18n.t('panel.agentConfig.save'));
    await act(async () => { await button!.props.onClick(); });
  };
  const alerts = (): number => view.root.findAll((node) => node.props.role === 'alert').length;

  vi.stubGlobal('fetch', vi.fn(failingFetch));
  await save();
  expect(onClose).not.toHaveBeenCalled();
  expect(alerts()).toBe(1);

  vi.stubGlobal('fetch', vi.fn(async () => new Response('{}')));
  await save();
  expect(onClose).toHaveBeenCalledTimes(1);
  expect(alerts()).toBe(0);
});

it('keeps the rules editor and its text open until the server accepts the save', async () => {
  const onClose = vi.fn();
  await act(async () => {
    view = create(<AgentConfigPopup agentId="agent" config={{ ...DEFAULT_AGENT_CONFIG, rules: 'old' }} currentColor="#111" onClose={onClose} />);
  });
  const buttonsSaying = (key: string) => view.root.findAllByType('button').filter((node) => node.children.includes(i18n.t(key)));
  const editors = () => view.root.findAllByType('textarea').filter((node) => node.props.placeholder === i18n.t('panel.agentConfig.rulesEditor.placeholder'));
  const opener = view.root.findAllByType('button').find((node) => String(node.props.onClick).includes('setShowRulesEditor(true)'));
  act(() => opener!.props.onClick());
  act(() => editors()[0]!.props.onChange({ target: { value: 'new rule' } }));

  let answer!: (res: Response) => void;
  vi.stubGlobal('fetch', vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
  await act(async () => { buttonsSaying('panel.agentConfig.save').at(-1)!.props.onClick(); });
  expect(editors()).toHaveLength(1);
  expect(buttonsSaying('panel.agentConfig.saving').at(-1)!.props.disabled).toBe(true);

  await act(async () => { answer(new Response('{}', { status: 413 })); });
  expect(editors()[0]!.props.value).toBe('new rule');
  const alerts = view.root.findAll((node) => node.props.role === 'alert');
  expect(alerts).toHaveLength(1);
  expect(alerts[0]!.children.join('')).toContain(i18n.t('common.requestFailed.tooLarge'));

  const accepted = vi.fn(async (_url: string, _init: RequestInit) => new Response('{}'));
  vi.stubGlobal('fetch', accepted);
  await act(async () => { buttonsSaying('panel.agentConfig.save').at(-1)!.props.onClick(); });
  expect(JSON.parse(String(accepted.mock.calls[0]![1].body))).toMatchObject({ rules: 'new rule' });
  expect(editors()).toHaveLength(0);
  expect(onClose).not.toHaveBeenCalled();
});
