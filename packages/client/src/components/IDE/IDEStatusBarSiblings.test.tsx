import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentConfig, BubbleData, SubAgent } from '@vibisual/shared';
import { IDEStatusBar } from './IDEStatusBar.js';

const fixture = vi.hoisted(() => ({ state: null as unknown }));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: (select: (state: unknown) => unknown) => select(fixture.state),
}));
vi.mock('../Panel/ContextInsurancePopup.js', () => ({ ContextInsurancePopup: () => null }));
vi.mock('../Panel/AgentConfigPopup.js', () => ({ AgentConfigPopup: () => <i data-popup="" /> }));
vi.mock('../Codex/useCodexEffectiveConfig.js', () => ({ useCodexEffectiveConfig: () => null }));

/** §4 상태바 자동 압축 칸 (A) — 상태바의 형제 요소끼리 `key` 가 겹치면 React 가 옛 칸을 못 지워 화면에 하나씩 쌓인다. */

const agent: BubbleData = { id: 'a1', label: 'Agent', bubbleType: 'agent', path: '/project', status: 'idle', activity: 0 };
const session: SubAgent = { id: 's1', sessionId: 't1', label: 'Session', parentAgentId: 'a1', status: 'idle', createdAt: 1, lastActivityAt: 1 };

let view: ReactTestRenderer;

beforeEach(() => {
  fixture.state = {
    userDefaults: { updatedAt: 1 }, agentConfigs: { a1: { model: 'claude-opus-5-6' } as Partial<AgentConfig> },
    agentProjects: {}, projects: {}, codexModels: null, modelRegistry: undefined,
    acknowledgedSubAgents: {}, sessionFocusGlow: {}, contextInsurance: [], diffComments: {},
    subAgents: { a1: [session] }, subAgentStreams: {}, queuedCommands: {}, runningSubagentTasks: {},
    insurancePopupOpen: false, setInsurancePopupOpen: vi.fn(), addCommand: vi.fn(), clearDiffComments: vi.fn(),
  };
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
});
afterEach(() => {
  act(() => { view.unmount(); });
  vi.unstubAllGlobals();
});

const bar = (sessionCount: number): React.JSX.Element => (
  <IDEStatusBar agent={agent} activeSession={session} isCustom sessionCount={sessionCount} />
);
const count = (needle: string): number => JSON.stringify(view.toJSON()).split(needle).length - 1;

describe('상태바의 형제 요소', () => {
  it('모델 카드가 떠 있는 동안 여러 번 다시 그려도 자동 압축 칸은 하나다', () => {
    act(() => { view = create(bar(1)); });
    expect(count('autoCompact.chip')).toBe(1);
    const modelChip = view.root.findAll((n) => n.type === 'button' && n.props['aria-haspopup'] === 'dialog')[0]!;
    act(() => {
      modelChip.props.onClick({ currentTarget: { getBoundingClientRect: () => ({ left: 0, top: 0, right: 0, bottom: 0 }) } });
    });
    expect(count('data-popup')).toBe(1);
    for (let i = 2; i < 15; i += 1) act(() => { view.update(bar(i)); });
    expect(count('autoCompact.chip')).toBe(1);
    expect(count('data-popup')).toBe(1);
  });
});
