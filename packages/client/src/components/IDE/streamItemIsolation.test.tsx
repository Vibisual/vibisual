import type { ReactNode } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentReport } from '@vibisual/shared';
import { useGraphStore } from '../../stores/graphStore.js';
import { AppErrorBoundary } from '../Layout/AppErrorBoundary.js';
import { IDEMainArea } from './IDEMainArea.js';
import { IDESplitCellContext } from './splitCellContext.js';
import { StreamRenderer } from './StreamRenderer.js';

interface ListProps { data?: readonly unknown[]; itemContent?: (index: number, item: unknown) => ReactNode; computeItemKey?: (index: number, item: unknown) => string }
/** 목록이 넘기는 키 — 경계가 이것을 바꾸면 가상 리스트가 위치를 잃는다. */
const mocks = vi.hoisted(() => ({ keys: [] as string[] }));
vi.mock('react-virtuoso', async () => {
  const { forwardRef } = await import('react');
  return { Virtuoso: forwardRef(function List({ data = [], itemContent, computeItemKey }: ListProps, _ref) {
    mocks.keys = data.map((item, i) => computeItemKey?.(i, item) ?? String(i));
    return <div>{data.map((item, i) => <div key={mocks.keys[i]} data-row="">{itemContent?.(i, item)}</div>)}</div>;
  }) };
});
vi.mock('./AgentReportCard.js', async (load) => ({
  ...await load<object>(),
  AgentReportCard: ({ report }: { report: AgentReport }) => {
    if (report.note === 'broken') throw new Error('card failed');
    return <article data-report={report.id} />;
  },
}));
vi.mock('./IDETerminalPanes.js', () => ({ IDETerminalPanes: () => null }));
vi.mock('./ImageAnnotator.js', () => ({ ImageLightboxView: () => null }));
vi.mock('./UnseenCardPills.js', () => ({ UnseenCardPills: () => null }));
vi.mock('../../hooks/useScrollReveal.js', () => ({ useScrollReveal: () => ({}) }));

const AGENT = 'agent-items';
const saved = useGraphStore.getState();
const report = (id: string, note: string, createdAt: number): AgentReport => ({ id, agentId: AGENT, did: [id], userActions: [], note, createdAt });
const REPORTS = [report('first', 'ok', 1_000), report('second', 'broken', 2_000), report('third', 'ok', 3_000)];
let view: ReactTestRenderer;

beforeEach(() => {
  mocks.keys = [];
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.stubGlobal('HTMLElement', class {});
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => undefined);
  vi.stubGlobal('window', Object.assign(new EventTarget(), { setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: () => 0, cancelAnimationFrame: () => undefined }));
});
afterEach(() => {
  act(() => view?.unmount());
  useGraphStore.setState(saved, true);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function expectOnlyTheBrokenOneFailed(): void {
  expect(view.root.findAllByType('article').map((n) => n.props['data-report'])).toEqual(['first', 'third']);
  expect(view.root.findAllByProps({ 'data-stream-item-error': '' })).toHaveLength(1);
  expect(view.root.findAllByProps({ role: 'alert' })).toHaveLength(0);
  // 죽은 항목의 줄도 제 키와 앵커를 지닌다 — 북마크·카드 이동이 그 자리를 찾는다.
  expect(mocks.keys.length).toBe(view.root.findAllByProps({ 'data-row': '' }).length);
  expect(new Set(mocks.keys).size).toBe(mocks.keys.length);
  expect(view.root.findAll((n) => typeof n.type === 'string' && n.props['data-card-id'] === 'second')).toHaveLength(1);
}

describe('대화 항목 하나의 오류', () => {
  it('세션 탭의 카드 하나가 던져도 앞뒤 카드는 그대로 읽힌다', () => {
    act(() => { view = create(<AppErrorBoundary><StreamRenderer events={[]} commands={[]} agentId={AGENT} subAgentId="session" reports={REPORTS} /></AppErrorBoundary>); });
    expectOnlyTheBrokenOneFailed();
  });

  it('메인 탭의 카드 하나가 던져도 앞뒤 카드는 그대로 읽힌다', () => {
    useGraphStore.setState({
      agents: [{ id: AGENT, label: 'Items', path: 'custom-items', bubbleType: 'agent', status: 'idle', activity: 0, customCreated: true }],
      agentReports: { [AGENT]: REPORTS }, completedCommands: {}, queuedCommands: {}, subAgentStreams: {},
    });
    act(() => {
      view = create(
        <AppErrorBoundary>
          <IDESplitCellContext.Provider value={{ cellId: 'one', sessionId: null, focused: false }}>
            <IDEMainArea agentId={AGENT} isCustom />
          </IDESplitCellContext.Provider>
        </AppErrorBoundary>,
        { createNodeMock: () => null },
      );
    });
    expectOnlyTheBrokenOneFailed();
  });
});
