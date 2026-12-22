import type { CompactWatchState, ProjectInsuranceLedger } from '@vibisual/shared';
import { describe, expect, it } from 'vitest';
import { compactWatchLines } from './compactWatchView.js';

const scope = { agentId: 'agent', subAgentId: 'sub', sessionId: 'uuid' };
const row = (over: Partial<CompactWatchState>): CompactWatchState => ({ sessionId: 'uuid', subAgentId: 'sub', agentId: 'agent', level: 'overdue', ratio: 0.996, canSendCompact: true, ...over });
const ledger = (...watch: CompactWatchState[]) => ({ watch }) as unknown as ProjectInsuranceLedger;

describe('compactWatchLines', () => {
  it('says nothing without a ledger or a raised level', () => {
    expect(compactWatchLines(undefined, 'project', scope)).toEqual([]);
    expect(compactWatchLines(ledger(row({ level: 'ok' })), 'project', scope)).toEqual([]);
  });

  it('puts the session about to stop first, then the failed one, then the late one', () => {
    const lines = compactWatchLines(ledger(row({ sessionId: 'a' }), row({ sessionId: 'b', level: 'rejected' }), row({ sessionId: 'c', level: 'stalled' })), 'project', scope);
    expect(lines.map((l) => l.level)).toEqual(['stalled', 'rejected', 'overdue']);
  });

  it('shows only the session being viewed at the session scope', () => {
    const other = row({ sessionId: 'other', subAgentId: 'sub2' });
    expect(compactWatchLines(ledger(row({}), other), 'session', scope).map((l) => l.row.sessionId)).toEqual(['uuid']);
    expect(compactWatchLines(ledger(row({}), other), 'agent', scope)).toHaveLength(2);
  });

  it('never rounds a nearly full conversation up to 100%', () => {
    expect(compactWatchLines(ledger(row({})), 'session', scope)[0]?.percent).toBe(99);
    expect(compactWatchLines(ledger(row({ ratio: undefined })), 'session', scope)[0]?.percent).toBeNull();
  });

  it.each([
    ['can be sent', {}, 'send'],
    ['is already scheduled', { compactPending: true }, 'scheduled'],
    ['cannot be typed into', { canSendCompact: false }, 'elsewhere'],
    ['has no tab to address', { subAgentId: undefined }, 'elsewhere'],
  ] as const)('offers the matching handle when the session %s', (_name, over, action) => {
    expect(compactWatchLines(ledger(row(over)), 'project', scope)[0]?.action).toBe(action);
  });
});
