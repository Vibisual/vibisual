import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentReview, ReviewRequest } from '@vibisual/shared';
import { formatTeamReviewSnapshot } from './teamReviewSnapshot.js';
import { TeamReviewButton } from './TeamReviewButton.js';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const card: AgentReview = { id: 'card', agentId: 'agent', changes: ['Change'], checkpoints: [], createdAt: 1, reviewRequestId: 'lane' };
const lane: ReviewRequest = { id: 'lane', agentId: 'agent', projectName: 'project', worktreePath: '/private',
  sourceCommit: 'a'.repeat(40), captureComplete: true, status: 'pending', decisions: [], createdAt: 1, updatedAt: 1,
  diff: 'diff --git a/f b/f\n+updated', files: [{ path: 'f', changeType: 'modified', additions: 1, deletions: 0, uncommitted: true }] };
const evidence = { summary: '## Checks\n\n- passed', lane };
const t = (key: string): string => key;
let tree: ReactTestRenderer | undefined;
afterEach(() => { act(() => tree?.unmount()); tree = undefined; vi.unstubAllGlobals(); });

describe('publishing a team review from a card', () => {
  it('binds the captured HEAD and private diff only when included, marking partial or redacted evidence read-only', () => {
    const pinned = formatTeamReviewSnapshot(card, evidence, true, t);
    expect(pinned).toContain(lane.sourceCommit);
    expect(pinned).toContain(lane.diff);
    expect(pinned).not.toContain('evidence-only');
    for (const text of [formatTeamReviewSnapshot(card, evidence, false, t),
      formatTeamReviewSnapshot(card, { ...evidence, lane: undefined }, true, t),
      formatTeamReviewSnapshot(card, { ...evidence, lane: { ...lane, diffTruncated: true } }, true, t),
      formatTeamReviewSnapshot(card, { ...evidence, lane: { ...lane, diff: '+sk-' + 'p'.repeat(20) } }, true, t)]) {
      expect(text).toMatch(/^<!-- vibisual-review: evidence-only -->\n/);
      expect(text).not.toContain('sk-');
    }
  });

  it('sends exactly the preview on submit, persists the version and exposes the team room link', async () => {
    const commit = 'c'.repeat(40);
    const publish = vi.fn().mockResolvedValue({ ok: true, repository: 'Team/Reviews', pullNumber: 3, commit });
    const save = vi.fn().mockResolvedValue({ ok: true });
    vi.stubGlobal('fetch', save);
    vi.stubGlobal('window', { api: { teamReview: { publish } } });
    act(() => { tree = create(<TeamReviewButton review={card} getEvidence={() => evidence} />); });
    const view = tree!.root;
    act(() => view.findByType('button').props.onClick({ stopPropagation() {} }));
    const inputs = view.findAllByType('input');
    act(() => inputs[0]!.props.onChange({ target: { value: 'Team/Reviews' } }));
    act(() => inputs[1]!.props.onChange({ target: { value: 'https://room.example' } }));
    act(() => inputs[2]!.props.onChange({ target: { checked: true } }));
    const preview = view.findByType('pre').children.join('');
    expect(publish).not.toHaveBeenCalled();
    await act(async () => { view.findByType('form').props.onSubmit({ preventDefault() {} }); });
    expect(publish).toHaveBeenCalledWith({ repository: 'Team/Reviews', summary: preview });
    expect(JSON.parse(save.mock.calls[0]![1].body)).toEqual({ repository: 'Team/Reviews', pullNumber: 3, commit, roomOrigin: 'https://room.example' });
    expect(view.findAllByType('a').map(a => a.props.href)).toContain('https://room.example/r/Team/Reviews/3/' + commit);
  });
});
