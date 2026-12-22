import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TOKEN_SAVER_SETTINGS,
  SESSION_ROLLOVER_DEFAULT_MB,
  SESSION_ROLLOVER_MAX_MB,
  SESSION_ROLLOVER_MIN_MB,
  detectTokenSaverPreset,
  normalizeTokenSaverSettings,
  planSessionRollover,
  resolveSessionRollover,
  shouldAbortRollover,
} from '@vibisual/shared';
import type { SessionRolloverInput } from '@vibisual/shared';

// §5.26 (P) — 교대 스위치(3층)와 조건 판정. 끈 사용자는 키 자체가 없어야 한다(토큰 절약 정규화 규율).

const MB = 1024 * 1024;

describe('resolveSessionRollover — 3층', () => {
  it('아무도 안 켰으면 끔(unset), 기본 문턱', () => {
    expect(resolveSessionRollover(undefined, undefined)).toEqual({
      enabled: false, thresholdBytes: SESSION_ROLLOVER_DEFAULT_MB * MB, layer: 'unset',
    });
  });

  it('전역을 켜면 전역이 이긴다', () => {
    expect(resolveSessionRollover({}, { sessionRollover: true })).toMatchObject({ enabled: true, layer: 'global' });
  });

  it('에이전트 값이 전역보다 먼저 — 전역을 켠 채 에이전트만 끌 수 있다', () => {
    expect(resolveSessionRollover({ sessionRollover: false }, { sessionRollover: true })).toMatchObject({ enabled: false, layer: 'agent' });
    expect(resolveSessionRollover({ sessionRollover: true }, {})).toMatchObject({ enabled: true, layer: 'agent' });
  });

  it('MB 는 범위로 묶인다', () => {
    expect(resolveSessionRollover(null, { sessionRolloverMB: 0 }).thresholdBytes).toBe(SESSION_ROLLOVER_MIN_MB * MB);
    expect(resolveSessionRollover(null, { sessionRolloverMB: 1e9 }).thresholdBytes).toBe(SESSION_ROLLOVER_MAX_MB * MB);
    expect(resolveSessionRollover(null, { sessionRolloverMB: Number.NaN }).thresholdBytes).toBe(SESSION_ROLLOVER_DEFAULT_MB * MB);
    expect(resolveSessionRollover(null, { sessionRolloverMB: 16 }).thresholdBytes).toBe(16 * MB);
  });
});

describe('normalizeTokenSaverSettings — 교대 키', () => {
  it('안 켠 사용자는 키가 없다', () => {
    const out = normalizeTokenSaverSettings({ ...DEFAULT_TOKEN_SAVER_SETTINGS });
    expect('sessionRollover' in out).toBe(false);
    expect('sessionRolloverMB' in out).toBe(false);
    const off = normalizeTokenSaverSettings({ ...DEFAULT_TOKEN_SAVER_SETTINGS, sessionRollover: false });
    expect('sessionRollover' in off).toBe(false);
  });

  it('켜면 남고, MB 는 묶인다', () => {
    const out = normalizeTokenSaverSettings({ ...DEFAULT_TOKEN_SAVER_SETTINGS, sessionRollover: true, sessionRolloverMB: 99999 });
    expect(out.sessionRollover).toBe(true);
    expect(out.sessionRolloverMB).toBe(SESSION_ROLLOVER_MAX_MB);
  });

  it('교대 키는 프리셋 판정에 끼지 않는다(프리셋·사용자 지정과 서로 간섭 ❌)', () => {
    const base = normalizeTokenSaverSettings({ ...DEFAULT_TOKEN_SAVER_SETTINGS });
    const withRoll = normalizeTokenSaverSettings({ ...base, sessionRollover: true, sessionRolloverMB: 32 });
    expect(detectTokenSaverPreset(withRoll)).toBe(detectTokenSaverPreset(base));
  });
});

describe('planSessionRollover — 조건 순서', () => {
  const ok: SessionRolloverInput = {
    switch: { enabled: true, thresholdBytes: 8 * MB, layer: 'global' },
    headlessClaude: true,
    transcriptBytes: 9 * MB,
    marker: { id: 'm1', outcome: { summaryOffset: 1234 } },
    busy: false,
    nextIsSlash: false,
    liveBackgroundWork: false,
    recoverySourceOn: true,
    failedBefore: false,
    summaryReadable: () => true,
    tailAfterSummary: () => 'clean',
    preCompactForMarker: 'none',
  };

  it('전부 맞으면 교대', () => {
    expect(planSessionRollover(ok)).toEqual({ roll: true });
  });

  const cases: Array<[string, Partial<SessionRolloverInput>]> = [
    ['disabled', { switch: { ...ok.switch, enabled: false } }],
    ['not-headless', { headlessClaude: false }],
    ['below-threshold', { transcriptBytes: 1 * MB }],
    ['below-threshold', { transcriptBytes: null }],
    ['no-marker', { marker: null }],
    ['no-marker', { marker: { id: 'm', snapshot: true, outcome: { summaryOffset: 1 } } }],
    ['not-after-compact', { marker: { id: 'm', ledgerBriefedAt: 5, outcome: { summaryOffset: 1 } } }],
    ['outcome-pending', { marker: { id: 'm' } }],
    ['compact-failed', { marker: { id: 'm', outcome: { failed: 'x', summaryOffset: 1 } } }],
    ['compact-failed', { marker: { id: 'm', outcome: { summaryUnreadable: true, summaryOffset: 1 } } }],
    ['no-summary-offset', { marker: { id: 'm', outcome: {} } }],
    ['busy', { busy: true }],
    ['slash-next', { nextIsSlash: true }],
    ['background-work', { liveBackgroundWork: true }],
    ['recovery-off', { recoverySourceOn: false }],
    ['retry-blocked', { failedBefore: true }],
    ['summary-unreadable', { summaryReadable: () => false }],
    ['mid-turn-compact', { tailAfterSummary: () => 'dirty' }],
    ['mid-turn-compact', { tailAfterSummary: () => 'dirty', preCompactForMarker: 'pending' }],
    ['mid-turn-compact-gave-up', { tailAfterSummary: () => 'dirty', preCompactForMarker: 'tried' }],
  ];
  for (const [reason, over] of cases) {
    it(`${reason} 이면 건너뛴다`, () => {
      expect(planSessionRollover({ ...ok, ...over })).toEqual({ roll: false, reason });
    });
  }

  it('꺼져 있으면 다른 조건을 보지 않고 disabled', () => {
    expect(planSessionRollover({ ...ok, switch: { ...ok.switch, enabled: false }, busy: true, headlessClaude: false }))
      .toEqual({ roll: false, reason: 'disabled' });
  });

  it('꺼진 세션·임계 아래·도는 탭은 파일을 읽지 않는다(요약·꼬리 판정을 부르지 않는다)', () => {
    let reads = 0;
    const probe = { summaryReadable: () => { reads += 1; return true; }, tailAfterSummary: () => { reads += 1; return 'dirty' as const; } };
    expect(planSessionRollover({ ...ok, ...probe, switch: { ...ok.switch, enabled: false } }).roll).toBe(false);
    expect(planSessionRollover({ ...ok, ...probe, transcriptBytes: MB }).roll).toBe(false);
    expect(planSessionRollover({ ...ok, ...probe, busy: true }).roll).toBe(false);
    expect(reads).toBe(0);
  });

  it('요약을 못 읽으면 꼬리를 보지 않고 교대하지 않는다', () => {
    let tail = 0;
    expect(planSessionRollover({ ...ok, summaryReadable: () => false, tailAfterSummary: () => { tail += 1; return 'clean'; } }))
      .toEqual({ roll: false, reason: 'summary-unreadable' });
    expect(tail).toBe(0);
  });
});

describe('shouldAbortRollover — 조립 직전 재료 확인', () => {
  it('요약을 못 읽거나 주입원이 꺼졌으면 되돌린다', () => {
    expect(shouldAbortRollover({ summaryReadable: () => true, recoverySourceOn: true })).toBe(false);
    expect(shouldAbortRollover({ summaryReadable: () => false, recoverySourceOn: true })).toBe(true);
    expect(shouldAbortRollover({ summaryReadable: () => true, recoverySourceOn: false })).toBe(true);
  });
});
