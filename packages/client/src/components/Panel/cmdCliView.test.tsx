import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_AGENT_CONFIG, resolveAgentDefaults, type AgentConfig } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import i18n from '../../i18n/index.js';
import { AgentConfigPopup } from './AgentConfigPopup.js';
import { cmdCliView, permissionModeForCliChange } from './cmdCliView.js';

vi.mock('react-dom', () => ({ createPortal: (children: ReactNode) => children }));

/** §4 (CMD ⑭) — CMD 설정창은 고른 CLI 가 실제로 받는 칸만 그리고, 코덱스 값은 버블 정체(`provider`)를 건드리지 않고 저장한다. */

const CMD = { executionMode: 'interactive-terminal' } as const;

describe('cmdCliView', () => {
  it('claude·codex·전달 없는 CLI·셸을 표로 가른다', () => {
    expect(cmdCliView(CMD, undefined)).toEqual({ isCodexCmd: false, isShellOnly: false, settingsIgnored: false, provider: undefined });
    expect(cmdCliView(CMD, 'codex')).toMatchObject({ isCodexCmd: true, isShellOnly: false, settingsIgnored: false });
    expect(cmdCliView(CMD, 'gemini')).toMatchObject({ isCodexCmd: false, isShellOnly: false, settingsIgnored: true });
    expect(cmdCliView(CMD, 'shell')).toMatchObject({ isCodexCmd: false, isShellOnly: true, settingsIgnored: true });
  });

  it('코덱스 칸의 값은 cmdProvider 에서 온다 — 없으면 빈 코덱스 값이고, 같은 객체를 돌려준다', () => {
    const cmdProvider = { kind: 'codex-cli', modelId: 'gpt-x' } as const;
    expect(cmdCliView({ ...CMD, cmdProvider }, 'codex').provider).toBe(cmdProvider);
    expect(cmdCliView({ ...CMD, cmdProvider }, 'claude').provider).toBeUndefined();
    expect(cmdCliView(CMD, 'codex').provider).toEqual({ kind: 'codex-cli', modelId: '' });
    expect(cmdCliView(CMD, 'codex').provider).toBe(cmdCliView(CMD, 'codex').provider);
  });

  it('헤드리스 버블은 종전 그대로 provider 를 본다', () => {
    const provider = { kind: 'codex-cli', modelId: 'gpt-x' } as const;
    expect(cmdCliView({ executionMode: 'headless', provider }, 'codex')).toEqual({ isCodexCmd: false, isShellOnly: false, settingsIgnored: false, provider });
    expect(cmdCliView(undefined, undefined).provider).toBeUndefined();
  });
});

describe('permissionModeForCliChange', () => {
  const defaultFor = (engine: string): string => resolveAgentDefaults(undefined, engine as 'claude' | 'codex').permissionMode;
  it.each([
    ['claude', 'codex', 'auto', 'default'],
    ['codex', 'claude', 'default', 'auto'],
    ['codex', 'gemini', 'default', 'auto'],
    ['claude', 'gemini', 'auto', 'auto'],
    ['claude', 'codex', 'bypassPermissions', 'bypassPermissions'],
    ['codex', 'claude', 'plan', 'plan'],
  ])('%s → %s: %s 은 %s', (from, to, permissionMode, expected) => {
    expect(permissionModeForCliChange({ from, to, permissionMode, defaultFor })).toBe(expected);
  });
});

describe('설정창 — CLI 를 바꾸면 칸이 바뀌고, 저장은 cmdProvider 로 나간다', () => {
  let view: ReactTestRenderer;
  let saved: AgentConfig | undefined;
  beforeEach(() => {
    saved = undefined;
    vi.stubGlobal('window', Object.assign(new EventTarget(), { setInterval, clearInterval, innerWidth: 1400, innerHeight: 900 }));
    vi.stubGlobal('document', { body: {}, documentElement: {} });
    vi.stubGlobal('fetch', vi.fn(async (_url: string, init?: RequestInit) => {
      if (init?.method === 'PUT') saved = JSON.parse(String(init.body)) as AgentConfig;
      return new Response('{}');
    }));
  });
  afterEach(() => {
    act(() => view?.unmount());
    useGraphStore.setState(useGraphStore.getInitialState());
    vi.unstubAllGlobals();
  });

  const open = async (config: AgentConfig): Promise<void> => {
    useGraphStore.setState({ agentConfigs: { agent: config } });
    await act(async () => {
      view = create(<AgentConfigPopup agentId="agent" config={config} currentColor="#111" onClose={() => {}} />);
    });
  };
  const text = (): string => JSON.stringify(view.toJSON());
  const cliSelect = () => view.root.findAllByType('select').find((node) => node.findAllByType('option').some((o) => o.props.value === 'codex'))!;
  const pickCli = (value: string): void => { act(() => { cliSelect().props.onChange({ target: { value } }); }); };
  const save = async (): Promise<void> => {
    const label = i18n.t('panel.agentConfig.save');
    const button = view.root.findAllByType('button').find((node) => node.children.some((c) => c === label))!;
    await act(async () => { button.props.onClick(); });
  };

  it('claude → codex: 코덱스 실행 칸이 서고, 앱 승인 카드를 말하는 안내와 도구별 허용은 없다', async () => {
    await open({ ...DEFAULT_AGENT_CONFIG, ...CMD });
    expect(text()).not.toContain(i18n.t('panel.agentConfig.codex.execution'));
    pickCli('codex');
    expect(text()).toContain(i18n.t('panel.agentConfig.codex.execution'));
    expect(text()).toContain(JSON.stringify(i18n.t('panel.agentConfig.cliKind.codexNote')).slice(1, -1));
    expect(text()).not.toContain(i18n.t('panel.agentConfig.codex.permissionTip'));
    expect(text()).not.toContain(i18n.t('panel.agentConfig.cliKind.nonClaudeNote').slice(0, 20));

    await save();
    expect(saved).toMatchObject({ cliKind: 'codex', permissionMode: 'default', cmdProvider: { kind: 'codex-cli' } });
    expect(saved?.provider).toBeUndefined();
  });

  it('codex → claude 로 되돌리면 그 선택이 명시로 나가고 코덱스 칸은 건드리지 않는다', async () => {
    await open({ ...DEFAULT_AGENT_CONFIG, ...CMD, cliKind: 'codex', permissionMode: 'default', cmdProvider: { kind: 'codex-cli', modelId: 'gpt-x' } });
    pickCli('claude');
    await save();
    expect(saved).toMatchObject({ cliKind: 'claude', permissionMode: 'auto' });
    expect(saved?.cmdProvider).toBeUndefined();
  });

  it('다른 CLI 로 열려 있던 창에서 코덱스로 바꿔도 저장해 둔 코덱스 값이 남는다', async () => {
    await open({ ...DEFAULT_AGENT_CONFIG, ...CMD, cmdProvider: { kind: 'codex-cli', modelId: 'gpt-x', webSearch: 'live' } });
    pickCli('codex');
    await save();
    expect(saved?.cmdProvider).toMatchObject({ kind: 'codex-cli', modelId: 'gpt-x', webSearch: 'live' });
  });

  it('gemini 는 종전 안내 그대로다', async () => {
    await open({ ...DEFAULT_AGENT_CONFIG, ...CMD });
    pickCli('gemini');
    expect(text()).toContain(i18n.t('panel.agentConfig.cliKind.nonClaudeNote').slice(0, 20));
    expect(text()).not.toContain(i18n.t('panel.agentConfig.codex.execution'));
  });
});
