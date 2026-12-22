import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { RequestFailure } from './apiRequest.js';
import { ALREADY_GONE_IS_FINE, appNotices, notifyError, notifyRequestFailed, OPENING } from './appNotices.js';

const failure = (status: number, reason: RequestFailure['reason'], detail?: string): RequestFailure =>
  ({ ok: false, status, reason, ...(detail === undefined ? {} : { detail }) });

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => {
  for (const { id } of appNotices.get()) appNotices.dismiss(id);
  vi.useRealTimers();
});

describe('notifyRequestFailed', () => {
  it('shows one notice when many buttons fail for the same reason, keeping what each asked for', () => {
    for (const path of ['a', 'b', 'c', 'a']) notifyRequestFailed(failure(0, 'offline'), `POST /api/${path}`);
    expect(appNotices.get()).toHaveLength(1);
    expect(appNotices.get()[0]).toMatchObject({ key: 'common.requestFailed.offline', detail: 'POST /api/a\n\nPOST /api/b\n\nPOST /api/c' });
  });

  it('keeps only the latest requests in one folded notice', () => {
    for (let i = 0; i < 12; i += 1) notifyRequestFailed(failure(0, 'offline'), `POST /api/${i}`);
    expect(appNotices.get()[0]?.detail?.split('\n\n')).toEqual([7, 8, 9, 10, 11].map((i) => `POST /api/${i}`));
  });

  it('leaves the block outside the home network to its own notice', () => {
    notifyRequestFailed(failure(403, 'external', 'external-blocked'), 'POST /api/x');
    expect(appNotices.get()).toEqual([]);
  });

  it('does not complain that something being deleted was already gone', () => {
    notifyRequestFailed(failure(404, 'missing'), 'DELETE /api/x', ALREADY_GONE_IS_FINE);
    expect(appNotices.get()).toEqual([]);
    notifyRequestFailed(failure(500, 'failed'), 'DELETE /api/x', ALREADY_GONE_IS_FINE);
    expect(appNotices.get()).toHaveLength(1);
  });

  it('does not say "changed somewhere else" when a pressed button is refused', () => {
    notifyRequestFailed(failure(409, 'conflict', 'already running'), 'POST /api/x');
    expect(appNotices.get()[0]).toMatchObject({ key: 'common.requestFailed.refused', detail: 'POST /api/x · 409\nalready running' });
  });

  it('says a file is outside the project rather than read-only', () => {
    notifyRequestFailed(failure(403, 'forbidden'), 'POST /api/open-external', OPENING);
    expect(appNotices.get()[0]?.key).toBe('common.requestFailed.openBlocked');
  });

  it('opens the server text when that text is the answer, and leaves it up until closed', () => {
    notifyRequestFailed(failure(500, 'failed', 'fatal: not a git repository'), 'POST /api/create-worktree', { title: 'canvas.worktree.createFailed', showDetail: true });
    expect(appNotices.get()[0]).toMatchObject({
      key: 'canvas.worktree.createFailed', values: { reason: '' }, detail: 'fatal: not a git repository', detailOpen: true,
    });
    vi.advanceTimersByTime(60_000);
    expect(appNotices.get()).toHaveLength(1);
  });

  it('keeps a reason the server text does not carry', () => {
    notifyRequestFailed(failure(0, 'offline'), 'POST /api/create-worktree', { title: 'canvas.worktree.createFailed', showDetail: true });
    expect(appNotices.get()[0]).toMatchObject({ values: { reasonKey: 'common.requestFailed.offline' }, detail: 'POST /api/create-worktree' });
    expect(appNotices.get()[0]?.detailOpen).toBeUndefined();
  });

  it('takes other notices down by itself', () => {
    notifyError('trash.purgeFailed');
    vi.advanceTimersByTime(8_000);
    expect(appNotices.get()).toEqual([]);
  });
});
