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
