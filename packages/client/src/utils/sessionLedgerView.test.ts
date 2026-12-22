import { describe, expect, it } from 'vitest';
import type { SessionLedgerEntry, SessionLedgerIndex, SessionRolloverSkip } from '@vibisual/shared';
import en from '../i18n/locales/en.json';
import {
  ledgerIndexInScope,
  ledgerLineageLabel,
  ledgerNumberParts,
  lineageRows,
  orderLedgerEntries,
  rolloverReasonKey,
  scopedLedgerEntryCount,
  sessionLedgerLineageOf,
  sessionScopeLineage,
} from './sessionLedgerView.js';

function idx(over: Partial<SessionLedgerIndex> = {}): SessionLedgerIndex {
  return {
    lineageId: 'tab-1',
    projectName: 'p',
    file: 'tab-1.jsonl',
    fileBytes: 10,
    counts: { directives: 2, decisions: 1, prohibitions: 0 },
    retired: { directives: 0, decisions: 0 },
    createdAt: 1,
    updatedAt: 2,
    ...over,
  } as SessionLedgerIndex;
}

function entry(id: string, kind: SessionLedgerEntry['kind'], over: Partial<SessionLedgerEntry> = {}): SessionLedgerEntry {
  return { id, lineageId: 'tab-1', kind, text: id, at: 1, origin: { at: 1, via: 'queue' }, ...over };
}

describe('sessionLedgerView — lineage key', () => {
  it('prefers the inherited lineage id over the tab id', () => {
    expect(sessionLedgerLineageOf({ id: 'tab-1', ledgerLineageId: 'old' })).toBe('old');
    expect(sessionLedgerLineageOf({ id: 'tab-1' })).toBe('tab-1');
    expect(sessionLedgerLineageOf(null)).toBeNull();
  });

  it('falls back to the session UUID for hook-only bubbles', () => {
    expect(sessionScopeLineage({ agentId: 'a0', sessionId: 'uuid-a' })).toBe('uuid-a');
    expect(sessionScopeLineage({ agentId: 'a0', ledgerLineageId: 'tab-1', sessionId: 'uuid-a' })).toBe('tab-1');
    expect(sessionScopeLineage({ agentId: 'a0' })).toBeNull();
  });
});

describe('sessionLedgerView — scope', () => {
  it('session scope matches by lineage key when the tab has one', () => {
    expect(ledgerIndexInScope(idx(), 'session', { agentId: 'a0', ledgerLineageId: 'tab-1' })).toBe(true);
    expect(ledgerIndexInScope(idx(), 'session', { agentId: 'a0', ledgerLineageId: 'tab-2' })).toBe(false);
  });

  it('session scope without a tab matches the current or a past session UUID', () => {
    const i = idx({ lineageId: 'uuid-root', rootSessionId: 'uuid-root' });
    expect(ledgerIndexInScope(i, 'session', { agentId: 'a0', sessionId: 'uuid-new', lineageSessionIds: ['uuid-root'] })).toBe(true);
    expect(ledgerIndexInScope(i, 'session', { agentId: 'a0', sessionId: 'uuid-other' })).toBe(false);
  });

  it('agent scope needs an attributed agent id; project takes everything', () => {
    expect(ledgerIndexInScope(idx({ agentId: 'a1' }), 'agent', { agentId: 'a1' })).toBe(true);
    expect(ledgerIndexInScope(idx(), 'agent', { agentId: 'a1' })).toBe(false);
    expect(ledgerIndexInScope(idx(), 'project', { agentId: 'a0' })).toBe(true);
  });

  it('counts only live lines inside the scope', () => {
    const led = { sessionLedgers: [idx({ agentId: 'a1' }), idx({ lineageId: 'tab-2', agentId: 'a2' })] };
    expect(scopedLedgerEntryCount(led, 'agent', { agentId: 'a1' })).toBe(3);
    expect(scopedLedgerEntryCount(led, 'project', { agentId: 'a0' })).toBe(6);
    expect(scopedLedgerEntryCount(undefined, 'project', { agentId: 'a0' })).toBe(0);
  });
});

describe('sessionLedgerView — order and numbers', () => {
  it('puts decisions and prohibitions first, directives newest first, deleted apart', () => {
    const o = orderLedgerEntries([
      entry('d1', 'directive'),
      entry('r1', 'decision'),
      entry('d2', 'directive'),
      entry('x', 'directive', { deletedAt: 5 }),
      entry('r2', 'prohibition'),
      entry('y', 'decision', { deletedAt: 9 }),
    ]);
    expect(o.rules.map((e) => e.id)).toEqual(['r1', 'r2']);
    expect(o.directives.map((e) => e.id)).toEqual(['d2', 'd1']);
    expect(o.deleted.map((e) => e.id)).toEqual(['y', 'x']);
  });

  it('always lists the three kinds and only non-zero losses', () => {
    const clean = ledgerNumberParts(idx());
    expect(clean.kinds.map((p) => p.count)).toEqual([2, 1, 0]);
    expect(clean.losses).toEqual([]);
    expect(clean.allCarried).toBe(true);

    const lossy = ledgerNumberParts(idx({ retired: { directives: 4, decisions: 0 }, unrecorded: 1 }));
    expect(lossy.losses.map((p) => p.key)).toEqual([
      'panel.insurance.ledger.count.retiredDirectives',
      'panel.insurance.ledger.count.unrecorded',
    ]);
    expect(lossy.allCarried).toBe(false);
  });
});

describe('sessionLedgerView — lineage rows and labels', () => {
  it('lists hops newest first and reads the copy state from markers', () => {
    const rows = lineageRows(
      [
        { sessionId: 's1', endedAt: 10, reason: 'clear' },
        { sessionId: 's2', endedAt: 20, reason: 'rollover', markerId: 'm2', transcriptBytes: 9_000_000 },
      ],
      [{ id: 'm2', sessionId: 's2', mirrored: true }, { id: 'm1', sessionId: 's1', mirrored: false }],
    );
    expect(rows.map((r) => r.sessionId)).toEqual(['s2', 's1']);
    expect(rows[0]).toMatchObject({ reason: 'rollover', bytes: 9_000_000, copy: 'mirrored' });
    expect(rows[1]).toMatchObject({ reason: 'clear', copy: 'indexOnly' });
    expect(rows[1]).not.toHaveProperty('bytes');
    expect(lineageRows(undefined, [])).toEqual([]);
  });

  it('names a lineage after the tab that holds it', () => {
    const subs = [{ id: 'tab-9', label: ' Refactor ', ledgerLineageId: 'tab-1' }];
    expect(ledgerLineageLabel(idx(), subs)).toBe('Refactor');
    expect(ledgerLineageLabel(idx({ lineageId: 'gone' }), subs)).toBeNull();
  });
});

describe('sessionLedgerView — rollover reason', () => {
  it('shows no reason when rolling, allowed or simply off', () => {
    expect(rolloverReasonKey({ rolling: true, plan: { roll: false, reason: 'busy' } })).toBeNull();
    expect(rolloverReasonKey({ rolling: false, plan: { roll: true } })).toBeNull();
    expect(rolloverReasonKey({ rolling: false, plan: { roll: false, reason: 'disabled' } })).toBeNull();
  });

  it('maps every other skip reason to a key that en.json has', () => {
    const reasons: SessionRolloverSkip[] = [
      'not-headless', 'below-threshold', 'no-marker', 'not-after-compact', 'outcome-pending', 'compact-failed',
      'no-summary-offset', 'busy', 'slash-next', 'background-work', 'recovery-off', 'retry-blocked',
      'summary-unreadable', 'mid-turn-compact', 'mid-turn-compact-gave-up',
    ];
    for (const reason of reasons) {
      const key = rolloverReasonKey({ rolling: false, plan: { roll: false, reason } });
      expect(key).toBe(`panel.insurance.ledger.rollover.reason.${reason}`);
      const text = key!.split('.').reduce<unknown>((o, k) => (o as Record<string, unknown> | undefined)?.[k], en);
      expect(typeof text, reason).toBe('string');
    }
  });
});
