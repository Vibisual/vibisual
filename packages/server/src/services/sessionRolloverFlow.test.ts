import { describe, it, expect } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { QueuedCommand, SubAgent } from '@vibisual/shared';
import { SESSION_LINEAGE_MAX_HOPS } from '@vibisual/shared';
import { SubAgentManager } from './subAgentManager.js';
import { lineageTokenBase, pushLineageHop } from './sessionLineage.js';

/**
 * §5.26 (P) 세션 교대 — 탭은 그대로, 다음 명령만 새 CLI 세션으로.
 * 고정: ① 시작은 쉬는 자식만 내리고 id 를 비운다 ② 첫 system 줄이 교대를 마무리(계보 한 칸·토큰·콜백)
 * ③ UUID 전에 죽으면 옛 세션으로 되돌리고 명령을 버리지 않는다 ④ 교대가 없던 세션은 종전과 같다.
 */

type FakeStdin = {
  destroyed: boolean; writableEnded: boolean; writable: boolean; writes: string[];
  write: (chunk: string) => boolean; setDefaultEncoding: () => FakeStdin; end: () => void; on: () => FakeStdin;
};
type FakeChild = { pid: undefined; exitCode: number | null; signalCode: NodeJS.Signals | null; stdin: FakeStdin; killed: string[]; kill: (s?: string) => boolean };

type Innards = {
  runningChildren: Map<string, FakeChild>;
  persistentChildReady: Map<string, boolean>;
  persistentInFlightCmd: Map<string, { cmd: QueuedCommand }>;
  intentionalKill: Set<string>;
  bgPromotedSubs: Set<string>;
  dispatchingSubs: Set<string>;
  _handlePersistentStdoutLine: (line: string, sub: SubAgent, child: FakeChild) => void;
  _executeViaLegacy: (cmd: QueuedCommand, sub: SubAgent, parentCwd: string, prompt: string, configArgs: string[], maxTurns: number) => void;
  revertRolloverIfUnassigned: (sub: SubAgent) => boolean;
};

function liveChild(): FakeChild {
  const stdin: FakeStdin = {
    destroyed: false, writableEnded: false, writable: true, writes: [],
    write(chunk: string) { this.writes.push(chunk); return true; },
    setDefaultEncoding() { return this; },
    end() { this.writableEnded = true; this.writable = false; },
    on() { return this; },
  };
  return { pid: undefined, exitCode: null, signalCode: null, stdin, killed: [], kill(s?: string) { this.killed.push(s ?? 'SIGTERM'); return true; } };
}

const systemLine = (sid: string): string => JSON.stringify({ type: 'system', subtype: 'init', session_id: sid });

function setup(opts: { child?: boolean } = {}): { m: SubAgentManager; priv: Innards; sub: SubAgent; child: FakeChild } {
  const m = new SubAgentManager();
  const priv = m as unknown as Innards;
  const created = m.create('agent-roll');
  m.adoptSession(created.id, 'old-uuid');
  const sub = m.getSub(created.id)!;
  sub.totalInputTokens = 5000;
  sub.totalOutputTokens = 700;
  const child = liveChild();
  if (opts.child !== false) {
    priv.runningChildren.set(sub.id, child);
    priv.persistentChildReady.set(sub.id, true);
  }
  return { m, priv, sub, child };
}

const FROM = { sessionId: 'old-uuid', markerId: 'mk-1', transcriptPath: path.join(os.tmpdir(), 'no-such-rollover.jsonl'), at: 1_000 };

describe('§5.26 (P) ① beginRollover', () => {
  it('쉬는 자식을 의도된 종료로 내리고 id 를 비운다 — 다음 명령은 --resume 없이 뜬다', () => {
    const { m, priv, sub, child } = setup();
    expect(m.beginRollover(sub.id, FROM)).toBe(true);
    expect(sub.sessionId).toBe('');
    expect(sub.rolloverFrom).toMatchObject({ sessionId: 'old-uuid', markerId: 'mk-1' });
    expect(priv.intentionalKill.has(sub.id)).toBe(true);
    expect(child.stdin.writableEnded).toBe(true);
    expect(priv.persistentChildReady.has(sub.id)).toBe(false);
  });

  it('곧 나갈 명령은 내려가는 자식을 보고 큐로 돌아간다(버려지지 않는다)', () => {
    const { m, priv, sub, child } = setup();
    m.beginRollover(sub.id, FROM);
    const cmd: QueuedCommand = { id: 'c1', text: '다음 일', timestamp: 1, subAgentId: sub.id, status: 'executing', startedAt: 1 };
    priv._executeViaLegacy(cmd, sub, os.tmpdir(), '다음 일', [], 0);
    expect(cmd.status).toBe('queued');
    expect(child.stdin.writes).toHaveLength(0);
  });

  it('도는 턴·배경 작업·다른 세션 id·이미 교대 중이면 시작하지 않는다', () => {
    const busy = setup();
    busy.priv.persistentChildReady.set(busy.sub.id, false);
    expect(busy.m.beginRollover(busy.sub.id, FROM)).toBe(false);
    expect(busy.sub.sessionId).toBe('old-uuid');

    const bg = setup();
    bg.priv.bgPromotedSubs.add(bg.sub.id);
    expect(bg.m.beginRollover(bg.sub.id, FROM)).toBe(false);
    expect(bg.m.rolloverBlockers(bg.sub.id)).toEqual({ busy: false, liveBackgroundWork: true });

    const other = setup();
    expect(other.m.beginRollover(other.sub.id, { ...FROM, sessionId: 'someone-else' })).toBe(false);

    const twice = setup();
    expect(twice.m.beginRollover(twice.sub.id, FROM)).toBe(true);
    expect(twice.m.beginRollover(twice.sub.id, FROM)).toBe(false);
  });

  it('자식이 이미 잠들어 없어도 시작한다', () => {
    const { m, sub } = setup({ child: false });
    expect(m.beginRollover(sub.id, FROM)).toBe(true);
    expect(sub.sessionId).toBe('');
  });
});

describe('§5.26 (P) ③ 첫 system 줄이 교대를 마무리한다', () => {
  it('옛 세션을 계보 한 칸으로 넘기고 그 토큰을 칸에 적는다 — 콜백은 한 번', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rollover-'));
    const transcriptPath = path.join(dir, 'old-uuid.jsonl');
    fs.writeFileSync(transcriptPath, 'x'.repeat(321));
    const { m, priv, sub } = setup({ child: false });
    const committed: string[] = [];
    m.setOnRolloverCommitted((_s, from) => committed.push(from.markerId));
    m.beginRollover(sub.id, { ...FROM, transcriptPath });

    const child = liveChild();
    priv._handlePersistentStdoutLine(systemLine('new-uuid'), sub, child);

    expect(sub.sessionId).toBe('new-uuid');
    expect(sub.rolloverFrom).toBeUndefined();
    expect(sub.sessionLineage).toEqual([{
      sessionId: 'old-uuid', endedAt: FROM.at, reason: 'rollover', markerId: 'mk-1',
      transcriptPath, transcriptBytes: 321, inputTokens: 5000, outputTokens: 700,
    }]);
    expect(committed).toEqual(['mk-1']);
    // 같은 줄이 또 와도 다시 넘기지 않는다.
    priv._handlePersistentStdoutLine(systemLine('new-uuid'), sub, child);
    expect(sub.sessionLineage).toHaveLength(1);
    expect(committed).toHaveLength(1);
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('탭 누적 토큰 = 넘긴 칸의 합 + 지금 대화록 — 교대 순간 줄지 않는다', () => {
    const { m, priv, sub } = setup({ child: false });
    m.beginRollover(sub.id, FROM);
    priv._handlePersistentStdoutLine(systemLine('new-uuid'), sub, liveChild());
    expect(lineageTokenBase(sub)).toEqual({ input: 5000, output: 700 });
  });

  it('`/clear` 회전도 계보에 남지만 토큰 합에는 빠진다(종전처럼 0 부터)', () => {
    const { priv, sub } = setup({ child: false });
    const clearCmd: QueuedCommand = { id: 'c-clear', text: '/clear', timestamp: 1, subAgentId: sub.id, status: 'executing' };
    priv.persistentInFlightCmd.set(sub.id, { cmd: clearCmd } as { cmd: QueuedCommand });
    priv._handlePersistentStdoutLine(systemLine('cleared-uuid'), sub, liveChild());
    expect(sub.sessionId).toBe('cleared-uuid');
    expect(sub.sessionLineage).toEqual([{ sessionId: 'old-uuid', endedAt: expect.any(Number), reason: 'clear' }]);
    expect(lineageTokenBase(sub)).toEqual({ input: 0, output: 0 });
  });
});

describe('§5.26 (P) ⑤ 새 세션이 UUID 전에 죽으면', () => {
  it('옛 세션으로 되돌리고 실패를 알린다 — 같은 마커는 다시 시도하지 않게 부르는 쪽이 적는다', () => {
    const { m, priv, sub } = setup();
    const failed: string[] = [];
    m.setOnRolloverFailed((_s, from) => failed.push(from.markerId));
    m.beginRollover(sub.id, FROM);
    expect(priv.revertRolloverIfUnassigned(sub)).toBe(true);
    expect(sub.sessionId).toBe('old-uuid');
    expect(sub.rolloverFrom).toBeUndefined();
    expect(typeof sub.rolloverFailedAt).toBe('number');
    expect(failed).toEqual(['mk-1']);
    // 계보는 건드리지 않는다.
    expect(sub.sessionLineage).toBeUndefined();
  });

  it('UUID 를 얻은 뒤의 실패는 교대 실패가 아니다(종전 크래시 처리)', () => {
    const { m, priv, sub } = setup({ child: false });
    m.beginRollover(sub.id, FROM);
    priv._handlePersistentStdoutLine(systemLine('new-uuid'), sub, liveChild());
    expect(priv.revertRolloverIfUnassigned(sub)).toBe(false);
    expect(sub.sessionId).toBe('new-uuid');
  });

  it('교대 중이 아니면 아무것도 하지 않는다', () => {
    const { priv, sub } = setup();
    expect(priv.revertRolloverIfUnassigned(sub)).toBe(false);
    expect(sub.sessionId).toBe('old-uuid');
  });
});

describe('§5.26 (P) ② 조립 직전 재료가 사라지면', () => {
  it('abortRollover 가 빈손 새 세션 대신 옛 세션으로 되돌리고 그 마커를 실패로 알린다', () => {
    const { m, sub } = setup({ child: false });
    const failed: string[] = [];
    m.setOnRolloverFailed((_s, from) => failed.push(from.markerId));
    m.beginRollover(sub.id, FROM);
    expect(m.abortRollover(sub.id)).toBe(true);
    expect(sub.sessionId).toBe('old-uuid');
    expect(sub.rolloverFrom).toBeUndefined();
    expect(failed).toEqual(['mk-1']);
  });

  it('교대 중이 아니거나 이미 새 id 가 섰으면 건드리지 않는다', () => {
    const { m, priv, sub } = setup({ child: false });
    expect(m.abortRollover(sub.id)).toBe(false);
    m.beginRollover(sub.id, FROM);
    priv._handlePersistentStdoutLine(systemLine('new-uuid'), sub, liveChild());
    expect(m.abortRollover(sub.id)).toBe(false);
    expect(sub.sessionId).toBe('new-uuid');
    expect(m.abortRollover('no-such-tab')).toBe(false);
  });
});

describe('§5.26 (P) 영속과 스위치를 끈 세션', () => {
  it('교대 중 표식과 계보가 체크포인트를 왕복한다 — 재시작 뒤 첫 명령도 교대 블록을 싣는다', () => {
    const { m, sub } = setup({ child: false });
    m.beginRollover(sub.id, FROM);
    const revived = new SubAgentManager();
    revived.restore(m.getSnapshot(), 1);
    expect(revived.getSub(sub.id)?.rolloverFrom).toMatchObject({ sessionId: 'old-uuid', markerId: 'mk-1' });
    expect(revived.getSub(sub.id)?.sessionId).toBe('');
  });

  it('교대가 없던 세션은 첫 id 대입이 종전 그대로다 — 계보·표식 키가 생기지 않는다', () => {
    const m = new SubAgentManager();
    const priv = m as unknown as Innards;
    const sub = m.create('agent-plain');
    priv._handlePersistentStdoutLine(systemLine('first-uuid'), sub, liveChild());
    expect(sub.sessionId).toBe('first-uuid');
    expect('sessionLineage' in sub).toBe(false);
    expect('rolloverFrom' in sub).toBe(false);
    expect('rolloverFailedAt' in sub).toBe(false);
    expect(lineageTokenBase(sub)).toEqual({ input: 0, output: 0 });
  });
});

describe('pushLineageHop — 상한', () => {
  it('상한을 넘으면 오래된 칸부터 접고 접은 수를 센다', () => {
    const sub: Pick<SubAgent, 'sessionLineage' | 'sessionLineageRetired'> = {};
    for (let i = 0; i < 4; i++) pushLineageHop(sub, { sessionId: `s${i}`, endedAt: i, reason: 'rollover' }, 3);
    expect(sub.sessionLineage?.map((h) => h.sessionId)).toEqual(['s1', 's2', 's3']);
    expect(sub.sessionLineageRetired).toBe(1);
  });

  it('기본 상한은 공용 상수다', () => {
    const sub: Pick<SubAgent, 'sessionLineage' | 'sessionLineageRetired'> = {};
    for (let i = 0; i < SESSION_LINEAGE_MAX_HOPS + 2; i++) pushLineageHop(sub, { sessionId: `s${i}`, endedAt: i, reason: 'clear' });
    expect(sub.sessionLineage).toHaveLength(SESSION_LINEAGE_MAX_HOPS);
    expect(sub.sessionLineageRetired).toBe(2);
  });
});
