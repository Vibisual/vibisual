import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { SESSION_ROLLOVER_DEFAULT_MB } from '@vibisual/shared';
import { describeSessionRollover, type SessionRolloverStatusInput } from './sessionRolloverStatus.js';

const MB = 1024 * 1024;

function input(over: Partial<SessionRolloverStatusInput> = {}): SessionRolloverStatusInput {
  return {
    sessionId: 'sid-1',
    rolling: false,
    agentConfig: {},
    tokenSaver: { sessionRollover: true, sessionRolloverMB: 8 },
    ownTab: true,
    transcriptBytes: () => 20 * MB,
    latestMarker: () => ({ id: 'm1', outcome: { summaryOffset: 100 } }),
    busy: false,
    nextIsSlash: false,
    liveBackgroundWork: false,
    recoverySourceOn: true,
    failedBefore: () => false,
    probes: () => ({ summaryReadable: () => true, tailAfterSummary: () => 'clean', preCompactForMarker: 'none' }),
    ...over,
  };
}

describe('§7.23 ⑤ 교대 상태 한 줄', () => {
  it('스위치를 끄면 어느 층이 껐는지와 함께 disabled', () => {
    const out = describeSessionRollover(input({ agentConfig: { sessionRollover: false } }));
    expect(out.switch).toMatchObject({ enabled: false, layer: 'agent' });
    expect(out.plan).toEqual({ roll: false, reason: 'disabled' });
    expect(out.transcriptBytes).toBe(20 * MB);
  });

  it('아무도 켜지 않으면 unset 이고 임계는 기본값', () => {
    const out = describeSessionRollover(input({ tokenSaver: {} }));
    expect(out.switch).toEqual({ enabled: false, layer: 'unset', thresholdBytes: SESSION_ROLLOVER_DEFAULT_MB * MB });
  });

  it('복원 주입원이 꺼져 있으면 그 사유를 낸다(조건 7)', () => {
    expect(describeSessionRollover(input({ recoverySourceOn: false })).plan).toEqual({ roll: false, reason: 'recovery-off' });
  });

  it('CMD·엔진 버블·남의 탭은 not-headless', () => {
    expect(describeSessionRollover(input({ agentConfig: { executionMode: 'interactive-terminal' } })).plan).toMatchObject({ reason: 'not-headless' });
    expect(describeSessionRollover(input({ agentConfig: { provider: { kind: 'codex-cli' } } })).plan).toMatchObject({ reason: 'not-headless' });
    expect(describeSessionRollover(input({ ownTab: false })).plan).toMatchObject({ reason: 'not-headless' });
  });

  it('작은 대화록은 below-threshold, 세션이 없으면 크기를 재지 않는다', () => {
    expect(describeSessionRollover(input({ transcriptBytes: () => MB })).plan).toMatchObject({ reason: 'below-threshold' });
    let measured = 0;
    const out = describeSessionRollover(input({ sessionId: '', transcriptBytes: () => { measured += 1; return 1; } }));
    expect(measured).toBe(0);
    expect(out.transcriptBytes).toBeNull();
  });

  it('교대가 걸려 있으면 판정 없이 rolling', () => {
    const out = describeSessionRollover(input({ rolling: true, recoverySourceOn: false }));
    expect(out.rolling).toBe(true);
    expect(out.plan).toEqual({ roll: true });
  });

  it('실패한 마커는 retry-blocked, 다 맞으면 roll', () => {
    expect(describeSessionRollover(input({ failedBefore: (id) => id === 'm1' })).plan).toMatchObject({ reason: 'retry-blocked' });
    expect(describeSessionRollover(input()).plan).toEqual({ roll: true });
  });

  it('요약을 못 읽거나 턴 도중 압축이면 그 사유를 같은 판정으로 낸다', () => {
    const probes = (over: object) => () => ({ summaryReadable: () => true, tailAfterSummary: () => 'clean' as const, preCompactForMarker: 'none' as const, ...over });
    expect(describeSessionRollover(input({ probes: probes({ summaryReadable: () => false }) })).plan).toMatchObject({ reason: 'summary-unreadable' });
    expect(describeSessionRollover(input({ probes: probes({ tailAfterSummary: () => 'dirty' }) })).plan).toMatchObject({ reason: 'mid-turn-compact' });
    expect(describeSessionRollover(input({ probes: probes({ tailAfterSummary: () => 'dirty', preCompactForMarker: 'pending' }) })).plan).toMatchObject({ reason: 'mid-turn-compact' });
    expect(describeSessionRollover(input({ probes: probes({ preCompactForMarker: 'tried' }) })).plan).toMatchObject({ reason: 'mid-turn-compact-gave-up' });
  });

  it('파일을 읽는 판정은 앞 조건이 다 선 뒤에만 부른다', () => {
    let reads = 0;
    const counted = () => ({ summaryReadable: () => { reads += 1; return true; }, tailAfterSummary: () => { reads += 1; return 'clean' as const; }, preCompactForMarker: 'none' as const });
    describeSessionRollover(input({ busy: true, probes: counted }));
    describeSessionRollover(input({ transcriptBytes: () => MB, probes: counted }));
    describeSessionRollover(input({ agentConfig: { sessionRollover: false }, probes: counted }));
    expect(reads).toBe(0);
  });
});

describe('§7.23 ⑤ 배선', () => {
  const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

  it('상태 라우트는 판정만 한다 — 교대를 걸거나 마커를 즉석 대조하지 않는다', () => {
    const start = source.indexOf('function sessionRolloverStatusFor(');
    expect(start).toBeGreaterThan(-1);
    const body = source.slice(start, source.indexOf('\n  }\n', start));
    expect(body).toContain('describeSessionRollover(');
    expect(body).not.toContain('beginRollover(');
    expect(body).not.toContain('settleCompactOutcomeNow(');
    expect(body).toContain('CONTEXT_SOURCE_IDS.compactRecovery');
    expect(source).toContain("app.get('/api/session-rollover/:subAgentId'");
  });

  it('장부 조회가 다음 압축 뒤 실릴 몫을 재주입과 같은 함수로 잰다', () => {
    expect(source).toMatch(/const briefChars = graphManager\.buildSessionLedgerBlock\(projectName, lineage, \{[\s\S]*?mode: 'compact',\s*\}\)\.length;/);
  });
});
