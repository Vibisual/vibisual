import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AgentReport, AgentReview, ReviewRequest } from '@vibisual/shared';
import { CommandCenterDetail } from '../CommandCenter/CommandCenterDetail.js';
import type { CommandCenterItem } from '../CommandCenter/commandCenterModel.js';
import { AgentReportCard } from './AgentReportCard.js';
import { AgentReviewCard } from './AgentReviewCard.js';
import { ReviewPrCopyButton } from './ReviewPrCopyButton.js';
import { resetStreamToggles } from './streamToggle.js';

const state = {
  activeProject: 'other', agentProjects: { agent: 'owner' }, stubProjects: {},
  projects: { owner: { path: '/project', repositoryRoot: undefined as string | undefined }, other: { path: '/elsewhere' } },
  ideStreamDensity: 'compact', agentFeedbacks: {}, reviewRequests: [] as ReviewRequest[],
};
vi.mock('../../stores/graphStore.js', () => ({
  useGraphStore: Object.assign((select: (s: typeof state) => unknown) => select(state), { getState: () => state }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }) }));
vi.mock('./CardPathText.js', () => ({ CardPathText: ({ text }: { text: string }) => text }));

const review: AgentReview = { id: 'review', agentId: 'agent', createdAt: 1, changes: [], checkpoints: [] };
const report: AgentReport = { id: 'report', agentId: 'agent', createdAt: 1, did: [], userActions: [] };
const idle = 'ide.review.prSummary.copy';
const copied = 'ide.streamRenderer.copied';
const retry = 'common.appError.retry';
const writeText = vi.fn<(_text: string) => Promise<void>>();
let view: ReactTestRenderer;

function mount(element: React.JSX.Element): void {
  act(() => { view = create(element); });
}

function openDetails(): void {
  const button = view.root.findAll((node) => node.type === 'button'
    && node.findAllByType('span').some((span) => span.children[0] === 'ide.card.showDetails'))[0]!;
  act(() => button.props.onClick());
}

async function click(label: string): Promise<void> {
  const node = view.root.findByProps({ 'aria-label': label });
  await act(async () => { node.props.onClick({ stopPropagation: vi.fn() }); });
}

beforeEach(() => {
  resetStreamToggles();
  state.ideStreamDensity = 'compact';
  state.reviewRequests = [];
  state.projects.owner = { path: '/project', repositoryRoot: undefined };
  writeText.mockReset().mockResolvedValue(undefined);
  vi.stubGlobal('navigator', { clipboard: { writeText } });
});
afterEach(() => { act(() => view?.unmount()); vi.unstubAllGlobals(); });

describe('review PR clipboard', () => {
  it.each(['standalone', 'merged'])('keeps a %s compact card to one line and copies from its details, retrying on denial', async (kind) => {
    writeText.mockRejectedValueOnce(new Error('denied'));
    mount(kind === 'standalone' ? <AgentReviewCard review={review} /> : <AgentReportCard report={report} review={review} />);
    expect(view.root.findAllByProps({ 'aria-label': idle })).toHaveLength(0);
    act(() => view.root.findByProps({ title: 'ide.streamRenderer.clickToExpand' }).props.onClick());
    expect(view.root.findAllByProps({ 'aria-label': idle })).toHaveLength(0);
    openDetails();
    await click(idle);
    expect(view.root.findAllByProps({ 'aria-label': copied })).toHaveLength(0);
    await click(retry);
    expect(view.root.findByProps({ 'aria-label': copied })).toBeDefined();
    expect(writeText).toHaveBeenCalledTimes(2);
    expect(writeText.mock.calls[1]![0]).toContain('ide.review.prSummary.unverified');
  });

  it.each(['standalone', 'merged'])('copies only review fields on a %s expanded card', async (kind) => {
    state.ideStreamDensity = 'standard';
    const change = { ...review, changedFiles: ['src/action.ts'] };
    mount(kind === 'standalone' ? <AgentReviewCard review={change} />
      : <AgentReportCard report={{ ...report, note: 'Private task context' }} review={change} />);
    openDetails();
    await click(idle);
    const summary = writeText.mock.calls[0]![0];
    expect(summary).toContain('`src/action.ts`');
    expect(summary).not.toContain('Private task context');
  });

  it('copies from the read-only Command Center without including queued prompts', async () => {
    const item: CommandCenterItem = {
      key: 'agent::main', agentId: 'agent', agentLabel: 'Agent', agentColor: '#888', subAgentId: null,
      sessionLabel: 'Main', lane: 'needs-review', laneReason: '', waitingSince: 1, laneSince: 1,
      startedAt: 1, status: 'completed', lastTool: undefined, lastActivityAt: 1,
      contextUsed: undefined, contextMax: undefined, queuedCount: 1, runningTaskCount: 0,
      backgroundShellCount: 0, unacknowledged: false, readOnly: true, questionPrompts: [], searchText: '',
      detail: {
        review: { ...review, changedFiles: ['/project/read-only.ts'] }, report: null, question: null,
        permission: null, queuedTexts: ['Private queued prompt'], lastCommand: undefined, lastResult: undefined,
      },
    };
    mount(<CommandCenterDetail item={item} projectId="owner" now={5} onClose={() => {}} />);
    await click(idle);
    const summary = writeText.mock.calls[0]![0];
    expect(summary).toContain('`read-only.ts`');
    expect(summary).not.toContain('Private queued prompt');
  });

  it('reads the card owner and only the linked worktree at click time', async () => {
    const linked = { ...review, reviewRequestId: 'lane', changedFiles: ['/project/main.ts', '/worktree/branch.ts', '/elsewhere/private.ts'] };
    mount(<ReviewPrCopyButton review={linked} projectId="other" />);
    await click(idle);
    const first = writeText.mock.calls[0]![0];
    expect(first).toContain('`main.ts`');
    expect(first).not.toMatch(/branch\.ts|private\.ts/);
    state.reviewRequests.push({
      id: 'lane', agentId: 'agent', projectName: 'topic', worktreePath: '/worktree',
      files: [{ path: 'actual.ts', changeType: 'modified', additions: 2, deletions: 0 }],
      diff: '', status: 'pending', decisions: [], createdAt: 1, updatedAt: 1,
    });
    await click(copied);
    const second = writeText.mock.calls[1]![0];
    expect(second).toContain('`branch.ts`');
    expect(second).toContain('`actual.ts`');
    expect(second).not.toMatch(/main\.ts|private\.ts/);
  });

  it('copies from the repository top level when the project is a subdirectory', async () => {
    state.projects.owner = { path: '/repo/client', repositoryRoot: '/repo' };
    mount(<ReviewPrCopyButton review={{ ...review, changedFiles: ['/repo/client/view.ts', '/repo/server/api.ts'] }} />);
    await click(idle);
    expect(writeText.mock.calls[0]![0]).toContain('- `client/view.ts`\n- `server/api.ts`');
  });

  it.each([['darwin', true], ['linux', false]] as const)('uses the %s host when interpreting path case', async (platform, included) => {
    vi.stubGlobal('window', { electron: { process: { platform } } });
    mount(<ReviewPrCopyButton review={{ ...review, changedFiles: ['/PROJECT/App.ts'] }} />);
    await click(idle);
    expect(writeText.mock.calls[0]![0].includes('`App.ts`')).toBe(included);
  });

  it('keeps a report without a review free of review actions', () => {
    mount(<AgentReportCard report={report} />);
    expect(view.root.findAllByProps({ 'aria-label': idle })).toHaveLength(0);
  });
});
