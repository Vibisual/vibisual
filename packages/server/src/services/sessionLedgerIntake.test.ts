import { describe, it, expect, vi } from 'vitest';
import { SESSION_LEDGER_ENDPOINT, SESSION_RECALL_ENDPOINT, buildSessionLedgerRule } from '@vibisual/shared';
import {
  hookDirectiveId, isHookTurnAssembledByUs, isLedgerDirectiveCommand, isSessionLoopRoundCommand, ledgerDirectivePieces, recordLedgerDirective,
} from './sessionLedgerIntake.js';

// §5.26 (K-a) ⓐ — 사람의 말만 지시로 들어온다. 적기 실패는 명령을 막지 않는다.

describe('hookDirectiveId', () => {
  it('같은 이벤트는 같은 키, 같은 말을 다른 위치에서 치면 다른 키', () => {
    const a = hookDirectiveId('s1', '계속', 100);
    expect(hookDirectiveId('s1', '계속', 100)).toBe(a);
    expect(hookDirectiveId('s1', '계속', 200)).not.toBe(a);
    expect(hookDirectiveId('s2', '계속', 100)).not.toBe(a);
    expect(a.startsWith('hook:s1:100:')).toBe(true);
  });
});

describe('isLedgerDirectiveCommand', () => {
  it('사람의 명령만 지시다', () => {
    expect(isLedgerDirectiveCommand({})).toBe(true);
    expect(isLedgerDirectiveCommand({ silent: true })).toBe(false);
    expect(isLedgerDirectiveCommand({ internalSlash: true })).toBe(false);
    expect(isLedgerDirectiveCommand({ edgeId: 'e1' })).toBe(false);
    expect(isLedgerDirectiveCommand({ orchestraSelf: true })).toBe(false);
    expect(isLedgerDirectiveCommand({ autoContinueOf: 'c1' })).toBe(false);
    expect(isLedgerDirectiveCommand({ loopFollowUp: true })).toBe(false);
    expect(isLedgerDirectiveCommand({ sessionLoopRound: true })).toBe(false);
    expect(isLedgerDirectiveCommand({ agentIngress: true })).toBe(false);
  });
});

describe('isSessionLoopRoundCommand — 루프 회차는 지시가 아니다', () => {
  it('회차 표식이 있으면 루프가 무엇을 기다리든 회차다', () => {
    expect(isSessionLoopRoundCommand({ id: 'cmd-1', sessionLoopRound: 3 }, null)).toBe(true);
    expect(isSessionLoopRoundCommand({ id: 'cmd-1', sessionLoopRound: 1 }, { pendingCommandId: 'other' })).toBe(true);
  });

  it('표식이 없는 옛 명령은 루프가 기다리는 명령 id 로 알아본다', () => {
    expect(isSessionLoopRoundCommand({ id: 'cmd-7' }, { pendingCommandId: 'cmd-7' })).toBe(true);
    expect(isSessionLoopRoundCommand({ id: 'cmd-7' }, { pendingCommandId: 'cmd-8' })).toBe(false);
    expect(isSessionLoopRoundCommand({ id: 'cmd-7' }, { })).toBe(false);
    expect(isSessionLoopRoundCommand({ id: 'cmd-7' }, undefined)).toBe(false);
  });

  it('회차마다 id 가 달라도 장부에 한 줄도 쌓이지 않는다', () => {
    const record = vi.fn(() => ({ ok: true, id: 'x' }));
    for (let round = 1; round <= 5; round++) {
      const cmd = { id: `cmd-${round}-loop${round}`, sessionLoopRound: round };
      if (isLedgerDirectiveCommand({ sessionLoopRound: isSessionLoopRoundCommand(cmd, { pendingCommandId: cmd.id }) })) {
        recordLedgerDirective(record, { projectName: 'p', lineageId: 'l', id: `cmd:${cmd.id}`, text: '같은 루프 본문', origin: { at: round, via: 'queue' } });
      }
    }
    expect(record).not.toHaveBeenCalled();
  });
});

describe('ledgerDirectivePieces — loopback 명령은 사람 지시가 아니다', () => {
  it('섞이지 않았으면 합친 글 한 줄(종전대로)', () => {
    expect(ledgerDirectivePieces({ id: 'a', text: '하나\n\n둘' }, '하나', [{ id: 'b', text: '둘' }]))
      .toEqual([{ id: 'a', text: '하나\n\n둘' }]);
  });

  it('loopback 명령 하나뿐이면 아무것도 적지 않는다', () => {
    expect(ledgerDirectivePieces({ id: 'a', text: '에이전트가 넣은 글', agentIngress: true }, '에이전트가 넣은 글', [])).toEqual([]);
  });

  it('사람 명령에 loopback 명령이 합쳐지면 사람 조각만 제 id 로', () => {
    expect(ledgerDirectivePieces({ id: 'a', text: '사람\n\n에이전트' }, '사람', [{ id: 'b', text: '에이전트', agentIngress: true }]))
      .toEqual([{ id: 'a', text: '사람' }]);
    expect(ledgerDirectivePieces({ id: 'a', text: '에이전트\n\n사람', agentIngress: true }, '에이전트', [{ id: 'b', text: '사람' }]))
      .toEqual([{ id: 'b', text: '사람' }]);
  });
});

describe('isHookTurnAssembledByUs — 우리가 띄운 탭의 첫 훅', () => {
  it('세션이 붙은 탭이면 우리 조립 턴', () => {
    expect(isHookTurnAssembledByUs({ boundToTab: true })).toBe(true);
  });

  it('UUID 를 기다리는 우리 헤드리스 탭(새 탭·fresh 부활·교대)의 첫 훅도 우리 조립 턴', () => {
    expect(isHookTurnAssembledByUs({ boundToTab: false, declaredSub: { headless: true } })).toBe(true);
  });

  it('이미 다른 세션이 붙은 탭·CMD 탭·모르는 탭이면 아니다', () => {
    expect(isHookTurnAssembledByUs({ boundToTab: false, declaredSub: { sessionId: 'other', headless: true } })).toBe(false);
    expect(isHookTurnAssembledByUs({ boundToTab: false, declaredSub: { headless: false } })).toBe(false);
    expect(isHookTurnAssembledByUs({ boundToTab: false })).toBe(false);
    expect(isHookTurnAssembledByUs({ ownerTermId: 'term-1', boundToTab: true })).toBe(false);
  });
});

describe('recordLedgerDirective', () => {
  it('프로젝트를 모르거나 글이 비면 부르지 않는다', () => {
    const record = vi.fn(() => ({ ok: true, id: 'x' }));
    expect(recordLedgerDirective(record, { projectName: null, lineageId: 'l', id: 'cmd:1', text: '지시', origin: { at: 1, via: 'queue' } })).toBeNull();
    expect(recordLedgerDirective(record, { projectName: 'p', lineageId: 'l', id: 'cmd:1', text: '  ', origin: { at: 1, via: 'queue' } })).toBeNull();
    expect(record).not.toHaveBeenCalled();
  });

  it('지시 종류로 적는다', () => {
    const record = vi.fn(() => ({ ok: true, id: 'cmd:1' }));
    recordLedgerDirective(record, { projectName: 'p', lineageId: 'l', id: 'cmd:1', text: '지시', origin: { at: 1, via: 'queue' }, subAgentId: 'sub-1' });
    expect(record).toHaveBeenCalledWith(expect.objectContaining({ kind: 'directive', lineageId: 'l', subAgentId: 'sub-1' }));
  });

  it('적기가 던져도 삼키고 로그만 남긴다', () => {
    const log = vi.fn();
    const out = recordLedgerDirective(() => { throw new Error('boom'); }, {
      projectName: 'p', lineageId: 'l', id: 'cmd:1', text: '지시', origin: { at: 1, via: 'queue' },
    }, log);
    expect(out).toBeNull();
    expect(log).toHaveBeenCalled();
  });
});

describe('buildSessionLedgerRule', () => {
  it('신고 창구와 자기 id 를 싣고, 되찾기는 켤 때만', () => {
    const rule = buildSessionLedgerRule('agent-1', 'sub-1', 'posix');
    expect(rule).toContain(SESSION_LEDGER_ENDPOINT);
    expect(rule).toContain('sub-1');
    expect(rule).not.toContain(SESSION_RECALL_ENDPOINT);
    expect(buildSessionLedgerRule('agent-1', 'sub-1', 'posix', { recall: true })).toContain(SESSION_RECALL_ENDPOINT);
  });

  it('PowerShell 셸이면 PowerShell 예시', () => {
    expect(buildSessionLedgerRule('agent-1', 'sub-1', 'powershell')).not.toBe(buildSessionLedgerRule('agent-1', 'sub-1', 'posix'));
  });
});
