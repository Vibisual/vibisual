import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';

/**
 * §5.26 (K-a) — index.ts 배선: 사람이 친 것만 지시로 적힌다. 루프 회차·loopback 명령은 적지 않고,
 * 우리가 띄운 탭의 첫 훅(UUID 가 붙기 전)은 큐 쪽이 이미 적었으니 훅이 또 적지 않는다.
 */
const source = readFileSync(new URL('../index.ts', import.meta.url), 'utf8').replace(/\r\n/g, '\n');

function fnBody(name: string): string {
  const start = source.indexOf(`function ${name}(`);
  expect(start, name).toBeGreaterThan(-1);
  const end = source.indexOf('\n  }\n', start);
  return source.slice(start, end);
}

describe('§5.26 (K-a) 장부 배선', () => {
  it('루프 회차 명령은 만드는 자리에서 회차 표식을 단다', () => {
    expect(fnBody('fireSessionLoopIteration')).toMatch(/const cmd: QueuedCommand = \{[\s\S]*?sessionLoopRound: round,[\s\S]*?\};/);
  });

  it('지시 판정이 세션 루프 회차를 본다', () => {
    const body = fnBody('processNextCommand');
    expect(body).toMatch(/isLedgerDirectiveCommand\(\{[\s\S]*?sessionLoopRound: isSessionLoopRoundCommand\(next, graphManager\.getSessionLoop\(next\.subAgentId\)\)/);
  });

  it('loopback 입구로 들어온 명령에 표식을 달고, 그 조각과 그 덧말은 적지 않는다', () => {
    expect(source).toMatch(/\.\.\.\(fromLoopback \? \{ agentIngress: true as const \} : \{\}\)/);
    expect(fnBody('processNextCommand')).toContain('ledgerDirectivePieces(');
    expect(source).toMatch(/onDelivered: \(message\) => \{ if \(!cmd\.agentIngress\) recordFollowUpToLedger\(/);
    expect(fnBody('settleLockedFollowUpFromEvidence')).toContain('if (!cmd.agentIngress) recordFollowUpToLedger(');
  });

  it('훅의 "우리가 조립한 턴" 판정은 교대 중일 때만이 아니라 UUID 를 기다리는 우리 탭 전부를 본다', () => {
    expect(source).toMatch(/const assembledByUs = \(sid: string\) => isHookTurnAssembledByUs\(/);
    expect(source).not.toMatch(/Boolean\(rollingSub\?\.rolloverFrom\)/);
  });
});
