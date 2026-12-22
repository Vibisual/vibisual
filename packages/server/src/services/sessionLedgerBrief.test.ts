import { describe, it, expect } from 'vitest';
import type { SessionLedgerEntry } from '@vibisual/shared';
import { SESSION_LEDGER_BRIEF_MAX_CHARS } from '@vibisual/shared';
import { buildLedgerBrief } from './sessionLedgerBrief.js';

// §5.26 (K-e) — 장부 조각: 고정 줄 전부 → 최근 지시(최신부터) → "N건 더". 상한을 깨지 않는다.

let seq = 0;
function entry(over: Partial<SessionLedgerEntry> & { text: string }): SessionLedgerEntry {
  seq += 1;
  return {
    id: `e${seq}`,
    lineageId: 'sub-1',
    kind: 'directive',
    at: seq,
    origin: { at: seq, via: 'queue' },
    ...over,
  };
}

describe('buildLedgerBrief', () => {
  it('실을 줄도 밀린 것도 없으면 0바이트', () => {
    expect(buildLedgerBrief({ entries: [] })).toBe('');
    expect(buildLedgerBrief({ entries: [entry({ text: '지운 것', deletedAt: 1 })] })).toBe('');
  });

  it('고정 줄이 먼저, 지시는 최신부터', () => {
    const out = buildLedgerBrief({
      entries: [
        entry({ text: '첫 지시' }),
        entry({ text: 'B 로 간다', kind: 'decision', pinned: true }),
        entry({ text: '둘째 지시' }),
      ],
      goalLine: '로그인 고치기 (남은 단계 2)',
    });
    const iGoal = out.indexOf('지금 목표: 로그인 고치기');
    const iPinned = out.indexOf('[결정] B 로 간다');
    const iSecond = out.indexOf('[지시] 둘째 지시');
    const iFirst = out.indexOf('[지시] 첫 지시');
    expect(iGoal).toBeGreaterThan(0);
    expect(iGoal).toBeLessThan(iPinned);
    expect(iPinned).toBeLessThan(iSecond);
    expect(iSecond).toBeLessThan(iFirst);
    expect(out).toContain('다음 압축 전까지 다시 실리지 않는다');
  });

  it('사람이 고친 줄은 표시한다 · 지운 줄은 싣지 않는다', () => {
    const out = buildLedgerBrief({
      entries: [entry({ text: '고친 지시', editedAt: 5 }), entry({ text: '지운 지시', deletedAt: 6 })],
    });
    expect(out).toContain('고친 지시 (사람이 고침)');
    expect(out).not.toContain('지운 지시');
  });

  it('전체 상한을 넘지 않고, 못 실은 지시는 수로 남긴다', () => {
    const entries = Array.from({ length: 80 }, (_, i) => entry({ text: `지시 ${i} ${'가'.repeat(80)}` }));
    const out = buildLedgerBrief({ entries });
    expect(out.length).toBeLessThanOrEqual(SESSION_LEDGER_BRIEF_MAX_CHARS);
    expect(out).toMatch(/지시 \d+건 더/);
    // 최신이 살아남는다.
    expect(out).toContain('지시 79 ');
  });

  it('고정 줄만으로 넘치면 오래된 고정 줄부터 접는다', () => {
    const entries = Array.from({ length: 40 }, (_, i) => entry({ text: `결정 ${i} ${'나'.repeat(200)}`, kind: 'decision', pinned: true }));
    const out = buildLedgerBrief({ entries, maxChars: 2000 });
    expect(out.length).toBeLessThanOrEqual(2000);
    expect(out).toMatch(/고정 \d+건 더/);
    expect(out).toContain('결정 39 ');
    expect(out).not.toContain('결정 0 ');
  });

  it('한 줄 상한 — 잘린 줄은 표시하고, 되찾기 창구가 없으면 창구를 가리키지 않는다', () => {
    const long = entry({ text: '다'.repeat(500) });
    const off = buildLedgerBrief({ entries: [long], itemMaxChars: 50 });
    expect(off).toContain('…(잘림)');
    expect(off).not.toContain('되찾기');
    const on = buildLedgerBrief({ entries: [long], itemMaxChars: 50, recallLine: '- 원문 되찾기: …' });
    expect(on).toContain(`directive:${long.id}`);
  });

  it('밀린 것만 있어도 그 수를 알린다', () => {
    const out = buildLedgerBrief({ entries: [], retired: { directives: 3, decisions: 1 } });
    expect(out).toContain('상한에 밀려 장부에서 빠진 4건');
  });

  it('carry 모드는 꼬리말이 없고, 기록 위치를 줄 수 있다', () => {
    const out = buildLedgerBrief({ entries: [entry({ text: '지시' })], mode: 'carry', transcriptPath: '/x/y.jsonl' });
    expect(out.startsWith('## 세션 장부')).toBe(true);
    expect(out).not.toContain('다음 압축 전까지');
    expect(out).toContain('/x/y.jsonl');
  });
});
