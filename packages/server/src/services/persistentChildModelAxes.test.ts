import { afterEach, describe, it, expect, vi } from 'vitest';
import { DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import type { AgentConfig, ModelRegistry, QueuedCommand, SessionAutoCompact, SubAgent } from '@vibisual/shared';
import { decidePersistentReuse, describePendingModel, modelAxesKeyOf, PERSISTENT_MODEL_AXIS_FLAGS } from './persistentChildModelAxes.js';
import type { PendingModelInput } from './persistentChildModelAxes.js';
import { SubAgentManager } from './subAgentManager.js';
import { claudeAccountSpawnKey, noteClaudeAccountRelogin } from './claudeAccounts.js';
import { claudeAutoCompactService } from './claudeAutoCompactService.js';
import { CLAUDE_ACCOUNT_DEFAULT_ID } from '@vibisual/shared';

/**
 * §4 (상태바 모델 칸 ④) — 모델을 바꾸면 다음 턴부터(지속 자식은 인자를 스폰 때만 받는다). ① 지문은 모델 축 인자만(압축 창 제외 — 스폰에 안 실린다)
 * ② 지문이 바뀌고 배경 작업이 없으면 턴을 큐로 되돌리고 자식을 의도된 종료로 내린다 ③ 배경 작업이 있으면 안 내린다(`--resume` 이 못 살린다)
 * ④ 지문을 모르면 재사용한다(멀쩡한 자식을 한꺼번에 다시 띄우지 않게).
 */

describe('modelAxesKeyOf — 모델 축 인자만 지문에 든다', () => {
  const base = ['--model', 'opus[1m]', '--permission-mode', 'default', '--effort', 'xhigh', '--tools', 'Read,Edit'];

  it('모델·강도·설정 파일이 같으면 같은 지문이다 — 순서가 달라도', () => {
    const reordered = ['--tools', 'Read,Edit', '--effort', 'xhigh', '--permission-mode', 'default', '--model', 'opus[1m]'];
    expect(modelAxesKeyOf(base)).toBe(modelAxesKeyOf(reordered));
  });

  it('모델 축이 아닌 인자가 바뀌어도 지문은 그대로다 — 매 턴 재스폰 방지', () => {
    const otherTools = base.map((a) => (a === 'Read,Edit' ? 'Read,Edit,Bash' : a));
    const withPrompt = [...base, '--append-system-prompt', `규약 ${Date.now()}`, '--mcp-config', '/tmp/abc.json'];
    expect(modelAxesKeyOf(otherTools)).toBe(modelAxesKeyOf(base));
    expect(modelAxesKeyOf(withPrompt)).toBe(modelAxesKeyOf(base));
  });

  it('모델을 바꾸면 지문이 바뀐다', () => {
    const sonnet = base.map((a) => (a === 'opus[1m]' ? 'sonnet' : a));
    expect(modelAxesKeyOf(sonnet)).not.toBe(modelAxesKeyOf(base));
  });

  it('강도를 기본으로 되돌려 `--effort` 가 사라져도 바뀐 것이다', () => {
    const noEffort = ['--model', 'opus[1m]', '--permission-mode', 'default', '--tools', 'Read,Edit'];
    expect(modelAxesKeyOf(noEffort)).not.toBe(modelAxesKeyOf(base));
  });

  it('설정 파일(Fast·확장 사고가 드는 곳)이 바뀌면 지문이 바뀐다', () => {
    const a = [...base, '--settings', '/fixtures/.vibisual/agent-settings/aaa.json'];
    const b = [...base, '--settings', '/fixtures/.vibisual/agent-settings/bbb.json'];
    expect(modelAxesKeyOf(a)).not.toBe(modelAxesKeyOf(b));
    expect(modelAxesKeyOf(a)).not.toBe(modelAxesKeyOf(base));
  });

  it('지문에 드는 플래그는 모델 축 셋뿐이다', () => {
    expect([...PERSISTENT_MODEL_AXIS_FLAGS]).toEqual(['--model', '--effort', '--settings']);
  });

  // 창은 스폰에 안 실린다 — 지문에 넣으면 창을 바꿀 때마다 놀던 자식을 헛되이 갈아 끼운다.
  it('압축 창은 지문에 들지 않는다 — 창을 바꿔도 재스폰하지 않는다', () => {
    const w200 = [...base, '--autocompact', '200000'];
    const w400 = [...base, '--autocompact', '400000'];
    expect(modelAxesKeyOf(w200)).toBe(modelAxesKeyOf(w400));
    expect(modelAxesKeyOf(w400)).toBe(modelAxesKeyOf(base));
  });

  it('값 없이 끝난 플래그는 빈 값으로 읽는다(배열 밖을 읽지 않는다)', () => {
    expect(modelAxesKeyOf(['--model'])).toBe(modelAxesKeyOf([]));
  });
});

describe('decidePersistentReuse — 재사용 직전의 판정', () => {
  it('지문이 같으면 재사용', () => {
    expect(decidePersistentReuse({ spawnedKey: 'k', wantKey: 'k', hasLiveBackgroundWork: false })).toBe('reuse');
  });

  it('스폰 때 지문을 모르면 재사용 — 멀쩡한 자식을 헛되이 다시 띄우지 않는다', () => {
    expect(decidePersistentReuse({ spawnedKey: undefined, wantKey: 'k', hasLiveBackgroundWork: false })).toBe('reuse');
  });

  it('지문이 다르고 배경 작업이 없으면 갈아 끼운다', () => {
    expect(decidePersistentReuse({ spawnedKey: 'old', wantKey: 'new', hasLiveBackgroundWork: false })).toBe('respawn');
  });

  it('지문이 달라도 배경 작업이 살아 있으면 내리지 않는다', () => {
    expect(decidePersistentReuse({ spawnedKey: 'old', wantKey: 'new', hasLiveBackgroundWork: true })).toBe('reuse-held');
  });
});

// ─── 실제 재사용 경로(`_executeViaLegacy`) — 판정이 배선돼 있는지 ───

type FakeStdin = {
  destroyed: boolean;
  writableEnded: boolean;
  writable: boolean;
  writes: string[];
  write: (chunk: string, encoding?: string) => boolean;
  setDefaultEncoding: () => FakeStdin;
  end: () => void;
  on: () => FakeStdin;
};

type FakeChild = {
  pid: undefined;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
  stdin: FakeStdin;
  killed: string[];
  kill: (signal?: string) => boolean;
};

type Innards = {
  runningChildren: Map<string, FakeChild>;
  persistentChildReady: Map<string, boolean>;
  persistentInFlightCmd: Map<string, { cmd: { id: string } }>;
  persistentSpawnModelKey: Map<string, string>;
  persistentSpawnVerificationKey: Map<string, string>;
  spawnAccountKey: Map<string, string>;
  index: Map<string, SubAgent>;
  spawnAutoCompact: Map<string, { agentId: string; model: string; cwd: string; key: string; pinned: boolean }>;
  autoCompactSeen: Map<string, SessionAutoCompact>;
  autoCompactAskable: WeakSet<object>;
  getAutoCompact: (subId: string) => SessionAutoCompact | undefined;
  takeAutoCompactAnswer: (sub: SubAgent, obj: Record<string, unknown>) => boolean;
  followAutoCompact: (sub: SubAgent, obj: Record<string, unknown>, child: FakeChild) => void;
  childAccountBlocked: Set<string>;
  noteUsageLimitText: (sub: SubAgent, text: string) => void;
  noteUsageLimitLine: (sub: SubAgent, obj: unknown) => boolean;
  intentionalKill: Set<string>;
  bgPromotedSubs: Set<string>;
  dispatchingSubs: Set<string>;
  _executeViaLegacy: (
    cmd: QueuedCommand,
    sub: { id: string; parentAgentId: string; lastActivityAt: number },
    parentCwd: string,
    prompt: string,
    configArgs: string[],
    maxTurns: number,
  ) => void;
};

function liveChild(): FakeChild {
  const stdin: FakeStdin = {
    destroyed: false,
    writableEnded: false,
    writable: true,
    writes: [],
    write(chunk: string) { this.writes.push(chunk); return true; },
    setDefaultEncoding() { return this; },
    end() { this.writableEnded = true; this.writable = false; },
    on() { return this; },
  };
  return {
    pid: undefined,
    exitCode: null,
    signalCode: null,
    stdin,
    killed: [],
    kill(signal?: string) { this.killed.push(signal ?? 'SIGTERM'); return true; },
  };
}

const SUB = 'sub-model-axes-1';
const AGENT = 'agent-model-axes';
const OPUS_ARGS = ['--model', 'opus[1m]', '--effort', 'xhigh'];
const SONNET_ARGS = ['--model', 'sonnet', '--effort', 'xhigh'];

function dispatchedCmd(id = 'cmd-next-turn'): QueuedCommand {
  return {
    id,
    text: '다음 턴',
    timestamp: Date.now(),
    subAgentId: SUB,
    status: 'executing',
    startedAt: Date.now(),
  };
}

function setup(spawnedArgs: string[] | null): { priv: Innards; child: FakeChild } {
  const m = new SubAgentManager();
  const priv = m as unknown as Innards;
  const child = liveChild();
  priv.runningChildren.set(SUB, child);
  priv.persistentChildReady.set(SUB, true);
  priv.dispatchingSubs.add(SUB);
  if (spawnedArgs) priv.persistentSpawnModelKey.set(SUB, modelAxesKeyOf(spawnedArgs));
  return { priv, child };
}

const sub = (): { id: string; parentAgentId: string; lastActivityAt: number } => ({ id: SUB, parentAgentId: AGENT, lastActivityAt: 0 });

describe('재사용 경로 — 모델을 바꿨으면 놀던 자식을 갈아 끼운다', () => {
  it('모델 축이 바뀌었으면 쓰지 않고 큐로 되돌린 뒤 자식을 의도된 종료로 내린다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    const cmd = dispatchedCmd();

    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', SONNET_ARGS, 0);

    // 옛 모델 자식에게 한 글자도 쓰지 않았다.
    expect(child.stdin.writes).toHaveLength(0);
    // 이 턴은 살아서 큐로 돌아간다 — 자식의 close 가 다음 차례에 `--resume` fresh spawn 으로 보낸다.
    expect(cmd.status).toBe('queued');
    expect(priv.persistentChildReady.has(SUB)).toBe(false);
    // 크래시로 읽히면 멀쩡한 세션이 error 로 물든다 — 의도된 종료 표식이 있어야 한다.
    expect(priv.intentionalKill.has(SUB)).toBe(true);
    // stdin.end() → SIGTERM (terminateChildTree). 그 뒤의 execute 는 창구 닫힘 가드가 큐로 돌린다.
    expect(child.stdin.writableEnded).toBe(true);
    expect(child.killed).toContain('SIGTERM');
    // 옛 지문은 버린다 — 새 자식이 뜨면 그 자리에서 다시 적힌다.
    expect(priv.persistentSpawnModelKey.has(SUB)).toBe(false);
  });

  it('모델 축이 같으면 종전대로 재사용한다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    const cmd = dispatchedCmd();

    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', [...OPUS_ARGS, '--tools', 'Read'], 0);

    expect(child.stdin.writes).toHaveLength(1);
    expect(cmd.status).toBe('executing');
    expect(priv.intentionalKill.has(SUB)).toBe(false);
    expect(child.killed).toHaveLength(0);
  });

  it('배경 작업이 살아 있으면 모델이 바뀌어도 내리지 않고 이 턴은 옛 자식으로 보낸다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.bgPromotedSubs.add(SUB);
    const cmd = dispatchedCmd();

    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', SONNET_ARGS, 0);

    expect(child.stdin.writes).toHaveLength(1);
    expect(cmd.status).toBe('executing');
    expect(priv.intentionalKill.has(SUB)).toBe(false);
    expect(child.killed).toHaveLength(0);
  });

  it('스폰 때 지문이 없는 자식은 재사용한다', () => {
    const { priv, child } = setup(null);
    const cmd = dispatchedCmd();

    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', SONNET_ARGS, 0);

    expect(child.stdin.writes).toHaveLength(1);
    expect(cmd.status).toBe('executing');
  });
});

describe('재사용 경로 — 계정을 바꿨으면 놀던 자식을 새 계정으로 갈아 끼운다 (§4 Claude 계정 여러 개 (G))', () => {
  const OLD_ACCOUNT = 'acct-old000000000#0';
  const run = (priv: Innards, cmd: QueuedCommand): void => priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', OPUS_ARGS, 0);

  it('옛 계정으로 뜬 자식에는 쓰지 않고 큐로 되돌린 뒤 의도된 종료로 내린다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.spawnAccountKey.set(SUB, OLD_ACCOUNT);
    const cmd = dispatchedCmd();
    run(priv, cmd);
    expect(child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
    expect(priv.intentionalKill.has(SUB)).toBe(true);
    expect(child.killed).toContain('SIGTERM');
  });

  it('계정이 그대로면 재사용한다 — 매 턴 다시 띄우지 않는다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.spawnAccountKey.set(SUB, claudeAccountSpawnKey());
    run(priv, dispatchedCmd());
    expect(child.stdin.writes).toHaveLength(1);
    expect(child.killed).toHaveLength(0);
  });

  it('같은 슬롯에서 다시 로그인한 것도 계정 변경이다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    const before = claudeAccountSpawnKey();
    priv.spawnAccountKey.set(SUB, before);
    noteClaudeAccountRelogin(before.split('#')[0] ?? CLAUDE_ACCOUNT_DEFAULT_ID);
    const cmd = dispatchedCmd();
    run(priv, cmd);
    expect(child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
  });

  it('배경 작업이 살아 있으면 미루되, 옛 계정이 한도에 닿았으면 옮긴다', () => {
    const held = setup(OPUS_ARGS);
    held.priv.spawnAccountKey.set(SUB, OLD_ACCOUNT);
    held.priv.bgPromotedSubs.add(SUB);
    run(held.priv, dispatchedCmd());
    expect(held.child.stdin.writes).toHaveLength(1);
    expect(held.child.killed).toHaveLength(0);

    const limited = setup(OPUS_ARGS);
    limited.priv.spawnAccountKey.set(SUB, OLD_ACCOUNT);
    limited.priv.bgPromotedSubs.add(SUB);
    const s: SubAgent = { id: SUB, sessionId: 's', label: 'x', parentAgentId: AGENT, status: 'active', createdAt: 1, lastActivityAt: 1 };
    limited.priv.noteUsageLimitText(s, "You've hit your session limit");
    expect(limited.priv.childAccountBlocked.has(SUB)).toBe(true);
    const cmd = dispatchedCmd();
    run(limited.priv, cmd);
    expect(limited.child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
  });

  it.each(['oauth_org_not_allowed', 'billing_error', 'authentication_failed'])('옛 계정이 %s 로 거절됐으면 배경 작업이 있어도 옮기고, 한도 표식은 세우지 않는다', (error) => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.spawnAccountKey.set(SUB, OLD_ACCOUNT);
    priv.bgPromotedSubs.add(SUB);
    const s: SubAgent = { id: SUB, sessionId: 's', label: 'x', parentAgentId: AGENT, status: 'active', createdAt: 1, lastActivityAt: 1 };
    priv.noteUsageLimitLine(s, {
      type: 'assistant',
      error,
      message: { model: '<synthetic>', content: [{ type: 'text', text: "Claude Code can't use your Claude subscription, usually because a payment is past due" }] },
    });
    expect(s.usageLimit).toBeUndefined();
    const cmd = dispatchedCmd();
    run(priv, cmd);
    expect(child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
  });

  it('일시 장애나 본문 인용은 계정 거절이 아니다 — 배경 작업을 지킨다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.spawnAccountKey.set(SUB, OLD_ACCOUNT);
    priv.bgPromotedSubs.add(SUB);
    const s: SubAgent = { id: SUB, sessionId: 's', label: 'x', parentAgentId: AGENT, status: 'active', createdAt: 1, lastActivityAt: 1 };
    const content = [{ type: 'text', text: 'payment is past due' }];
    priv.noteUsageLimitLine(s, { type: 'assistant', error: 'server_error', message: { model: '<synthetic>', content } });
    priv.noteUsageLimitLine(s, { type: 'assistant', error: 'billing_error', message: { model: 'claude-opus-5-5', content } });
    priv.noteUsageLimitLine(s, { type: 'user', error: 'billing_error', message: { model: '<synthetic>', content } });
    run(priv, dispatchedCmd());
    expect(child.stdin.writes).toHaveLength(1);
    expect(child.killed).toHaveLength(0);
  });

  it('한도에 닿았어도 계정이 그대로면 배경 작업을 지킨다', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.spawnAccountKey.set(SUB, claudeAccountSpawnKey());
    priv.bgPromotedSubs.add(SUB);
    priv.childAccountBlocked.add(SUB);
    run(priv, dispatchedCmd());
    expect(child.stdin.writes).toHaveLength(1);
    expect(child.killed).toHaveLength(0);
    expect(priv.childAccountBlocked.has(SUB)).toBe(false);
  });
});

describe('verification connection on existing Claude sessions', () => {
  const verificationArgs = [...OPUS_ARGS, '--mcp-config', '/app/mcp/verification.json', '--allowedTools', 'mcp__vibisual_verify'];

  it('reconnects an old idle child before submitting the verification command', () => {
    const { priv, child } = setup(OPUS_ARGS);
    const cmd = dispatchedCmd('cmd-verify');
    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', 'verify', verificationArgs, 0);
    expect(child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
    expect(priv.intentionalKill.has(SUB)).toBe(true);
    expect(child.stdin.writableEnded).toBe(true);
  });

  it('reuses a connected child across different verification run prompts', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.persistentSpawnVerificationKey.set(SUB, '/app/mcp/verification.json');
    const cmd = dispatchedCmd('cmd-new-run');
    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', 'runId: run-second', verificationArgs, 0);
    expect(child.stdin.writes).toHaveLength(1);
    expect(child.stdin.writes[0]).toContain('run-second');
    expect(cmd.status).toBe('executing');
    expect(child.killed).toHaveLength(0);
  });

  it('preserves background work and reports unavailable tools instead of silently sending a text-only check', () => {
    const { priv, child } = setup(OPUS_ARGS);
    priv.bgPromotedSubs.add(SUB);
    const cmd = dispatchedCmd('cmd-verify-bg');
    priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', 'verify', verificationArgs, 0);
    expect(child.stdin.writes).toHaveLength(0);
    expect(child.killed).toHaveLength(0);
    expect(child.stdin.writableEnded).toBe(false);
    expect(cmd.status).toBe('error');
    expect(cmd.result).toContain('live background work');
    expect(priv.dispatchingSubs.has(SUB)).toBe(false);
  });
});

describe('describePendingModel — 저장했지만 아직 안 실린 모델', () => {
  const registry: ModelRegistry = {
    updatedAt: 1,
    sourceMix: 'seed-only',
    entries: [
      { id: 'claude-opus-5-5', family: 'opus', source: 'seed', isLatestOfFamily: true },
      { id: 'claude-fable-5-2', family: 'fable', source: 'seed', isLatestOfFamily: true },
    ],
  };
  const pending = (over: Partial<PendingModelInput>): ReturnType<typeof describePendingModel> => describePendingModel({
    wantArgs: OPUS_ARGS, spawnedKey: undefined, measuredModel: 'claude-fable-5-2', busy: false, awaitingFirstAnswer: false, hasLiveBackgroundWork: false, registry, ...over,
  });
  const fableKey = modelAxesKeyOf(['--model', 'fable', '--effort', 'high']);

  it('도는 턴은 시작할 때의 모델이다 — 새 모델과 지금 강도를 함께 싣는다', () => {
    expect(pending({ spawnedKey: fableKey, busy: true })).toEqual({
      model: 'claude-opus-5-5', effort: 'xhigh', runningEffort: 'high', hold: 'turn',
    });
  });

  it('쉬는 자식에 배경 작업이 남았으면 이유가 배경 작업이다 — 교체를 미루는 판정과 같은 조건', () => {
    expect(pending({ spawnedKey: fableKey, hasLiveBackgroundWork: true })?.hold).toBe('background');
    expect(decidePersistentReuse({ spawnedKey: fableKey, wantKey: modelAxesKeyOf(OPUS_ARGS), hasLiveBackgroundWork: true })).toBe('reuse-held');
    expect(pending({ spawnedKey: fableKey, hasLiveBackgroundWork: true, busy: true })?.hold).toBe('turn');
  });

  it('새 자식이 첫 응답 전이면 "이번 턴부터"로 잇고, 응답이 오면 사라진다', () => {
    const spawnedKey = modelAxesKeyOf(OPUS_ARGS);
    expect(pending({ spawnedKey, busy: true, awaitingFirstAnswer: true })).toEqual({ model: 'claude-opus-5-5', effort: 'xhigh', hold: 'starting' });
    expect(pending({ spawnedKey, busy: true })).toBeUndefined();
    // 모델이 안 바뀐 새 자식(재시작·잠듦에서 깸)은 첫 응답 전이어도 조용하다.
    expect(pending({ spawnedKey, busy: true, awaitingFirstAnswer: true, measuredModel: 'claude-opus-5-5' })).toBeUndefined();
  });

  it('강도만 바꿔도 뜨고, 창 크기만 바꾸면 이름이 같아 안 뜬다', () => {
    expect(pending({ spawnedKey: modelAxesKeyOf(['--model', 'opus[1m]', '--effort', 'high']) })).toMatchObject({ effort: 'xhigh', runningEffort: 'high' });
    expect(pending({ spawnedKey: modelAxesKeyOf(['--model', 'opus', '--effort', 'xhigh']) })).toBeUndefined();
  });

  it('자식이 없으면 실측과 대조하되 별칭은 패밀리까지만 본다', () => {
    expect(pending({})).toEqual({ model: 'claude-opus-5-5', effort: 'xhigh', hold: 'turn' });
    expect(pending({ measuredModel: 'claude-opus-5-4' })).toBeUndefined();
    expect(pending({ measuredModel: 'claude-opus-5-5-20261101' })).toBeUndefined();
  });

  it('판을 고정했으면 판까지 본다', () => {
    const wantArgs = ['--model', 'claude-opus-5-5[1m]'];
    expect(pending({ wantArgs, measuredModel: 'claude-opus-5-4' })).toEqual({ model: 'claude-opus-5-5', hold: 'turn' });
    expect(pending({ wantArgs, measuredModel: 'claude-opus-5-5' })).toBeUndefined();
  });

  it('모르면 말하지 않는다 — 첫 턴 전 · 모델 인자 없음 · 풀 수 없는 별칭', () => {
    expect(pending({ measuredModel: undefined })).toBeUndefined();
    expect(pending({ wantArgs: [] })).toBeUndefined();
    expect(pending({ wantArgs: ['--model', 'opusplan'] })).toBeUndefined();
  });
});

describe('getPendingModel — 실제 자식 장부에서 읽는다', () => {
  const config: AgentConfig = { ...DEFAULT_AGENT_CONFIG, model: 'opus', effort: 'xhigh' };
  function managed(spawnedArgs: string[]): { m: SubAgentManager; priv: Innards; s: SubAgent } {
    const m = new SubAgentManager();
    const priv = m as unknown as Innards;
    const s: SubAgent = { id: SUB, sessionId: 's', label: 'x', parentAgentId: AGENT, status: 'active', createdAt: 1, lastActivityAt: 1 };
    (m as unknown as { index: Map<string, SubAgent> }).index.set(SUB, s);
    priv.runningChildren.set(SUB, liveChild());
    priv.persistentSpawnModelKey.set(SUB, modelAxesKeyOf(spawnedArgs));
    return { m, priv, s };
  }

  it('도는 중 → 배경 작업만 남음 → 새 자식으로 이유가 옮겨 가다 사라진다', () => {
    const { m, priv, s } = managed(['--model', 'fable', '--effort', 'xhigh']);
    priv.persistentChildReady.set(SUB, false);
    expect(m.getPendingModel(s, config, 'claude-fable-5-2')?.hold).toBe('turn');
    priv.persistentChildReady.set(SUB, true);
    priv.bgPromotedSubs.add(SUB);
    expect(m.getPendingModel(s, config, 'claude-fable-5-2')?.hold).toBe('background');
    priv.persistentSpawnModelKey.set(SUB, modelAxesKeyOf(OPUS_ARGS));
    expect(m.getPendingModel(s, config, 'claude-fable-5-2')).toBeUndefined();
  });

  it('새 자식의 첫 응답 줄이 오면 "이번 턴부터"가 걷힌다 — 토큰 줄만으로는 아니다', () => {
    const { m, priv, s } = managed(OPUS_ARGS);
    const inner = m as unknown as {
      awaitingFirstAnswer: Set<string>;
      _handlePersistentStdoutLine: (line: string, sub: SubAgent, child: FakeChild) => void;
    };
    priv.persistentChildReady.set(SUB, false);
    inner.awaitingFirstAnswer.add(SUB);
    const hold = (): string | undefined => m.getPendingModel(s, config, 'claude-fable-5-2')?.hold;
    const feed = (line: object): void => inner._handlePersistentStdoutLine(JSON.stringify(line), s, priv.runningChildren.get(SUB)!);
    expect(hold()).toBe('starting');
    feed({ type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'a' } }, parent_tool_use_id: null });
    expect(hold()).toBe('starting');
    feed({ type: 'assistant', message: { model: 'claude-opus-5-5', content: [{ type: 'text', text: 'a' }] }, parent_tool_use_id: null });
    expect(hold()).toBeUndefined();
  });

  it('CMD·프로바이더 버블에는 싣지 않는다', () => {
    const { m, priv, s } = managed(['--model', 'fable']);
    priv.persistentChildReady.set(SUB, true);
    expect(m.getPendingModel(s, { ...config, executionMode: 'interactive-terminal' }, 'claude-fable-5-2')).toBeUndefined();
    expect(m.getPendingModel(s, { ...config, provider: { kind: 'codex-cli', modelId: 'x' } }, 'claude-fable-5-2')).toBeUndefined();
  });
});

describe('재사용 경로 — 실릴 압축 창이 바뀌었으면 갈아 끼운다 (§4 상태바 자동 압축 칸 (F))', () => {
  const run = (priv: Innards, cmd: QueuedCommand): void => priv._executeViaLegacy(cmd, sub(), 'C:\\tmp', '다음 턴', OPUS_ARGS, 0);
  const fullSub: SubAgent = { id: SUB, sessionId: 's', label: 'x', parentAgentId: AGENT, status: 'active', createdAt: 1, lastActivityAt: 1 };
  const spawned = (priv: Innards, window: number, pinned = false): void => {
    priv.spawnAutoCompact.set(SUB, { agentId: AGENT, model: 'opus', cwd: 'C:\\tmp', key: `|${window}`, pinned });
  };
  /** 지금 다시 띄우면 실릴 값. */
  const settingsSay = (window: number, enabled = true): void => {
    vi.spyOn(claudeAutoCompactService, 'spawnPlan').mockReturnValue({ pin: {}, window, enabled, key: `${enabled ? '' : 'false'}|${window}` });
  };
  const answer = (window: number): Record<string, unknown> => ({
    type: 'control_response',
    response: {
      subtype: 'success', request_id: 'vibisual-context-usage-1',
      response: { maxTokens: window, autoCompactThreshold: window - 33_000, isAutoCompactEnabled: true, model: 'claude-opus-5-6', totalTokens: 10 },
    },
  });
  afterEach(() => { vi.restoreAllMocks(); });

  it('창이 바뀌었으면 큐로 되돌리고 자식을 의도된 종료로 내린다', () => {
    settingsSay(500_000);
    const { priv, child } = setup(OPUS_ARGS);
    spawned(priv, 400_000);
    const cmd = dispatchedCmd();
    run(priv, cmd);
    expect(child.stdin.writes).toHaveLength(0);
    expect(cmd.status).toBe('queued');
    expect(priv.intentionalKill.has(SUB)).toBe(true);
    expect(child.killed).toContain('SIGTERM');
    expect(priv.spawnAutoCompact.has(SUB)).toBe(false);
  });

  it('창이 그대로거나 뜰 때의 창을 모르면 재사용한다', () => {
    settingsSay(500_000);
    const same = setup(OPUS_ARGS);
    spawned(same.priv, 500_000);
    run(same.priv, dispatchedCmd());
    expect(same.child.stdin.writes).toHaveLength(1);
    const unknown = setup(OPUS_ARGS);
    run(unknown.priv, dispatchedCmd());
    expect(unknown.child.stdin.writes).toHaveLength(1);
  });

  it('배경 작업이 살아 있으면 이번 턴은 옛 창으로 보낸다', () => {
    settingsSay(500_000);
    const { priv, child } = setup(OPUS_ARGS);
    spawned(priv, 400_000);
    priv.bgPromotedSubs.add(SUB);
    run(priv, dispatchedCmd());
    expect(child.stdin.writes).toHaveLength(1);
    expect(child.killed).toHaveLength(0);
  });

  it('CLI 가 답한 창을 칸에 싣고, 저장했지만 안 실린 값은 따로 적는다', () => {
    settingsSay(400_000);
    const { priv } = setup(OPUS_ARGS);
    spawned(priv, 400_000);
    expect(priv.getAutoCompact(SUB)).toBeUndefined();
    expect(priv.takeAutoCompactAnswer(fullSub, answer(400_000))).toBe(true);
    expect(priv.getAutoCompact(SUB)).toEqual({ enabled: true, window: 400_000, startsAt: 367_000 });
    settingsSay(1_000_000);
    expect(priv.getAutoCompact(SUB)).toMatchObject({ window: 400_000, next: 1_000_000, hold: 'turn' });
    settingsSay(400_000, false);
    expect(priv.getAutoCompact(SUB)).toMatchObject({ window: 400_000, next: 'off' });
    // 실릴 인자만 다르고 값이 같으면(공통과 같은 값을 따로 고름) 바뀐다고 적지 않는다.
    vi.spyOn(claudeAutoCompactService, 'spawnPlan').mockReturnValue({ pin: { autoCompactEnabled: true }, window: 400_000, enabled: true, key: 'true|400000' });
    expect(priv.getAutoCompact(SUB)).not.toHaveProperty('next');
    settingsSay(1_000_000);
    // 놀고 있는데 배경 작업만 남았으면 그 작업이 끝나야 갈아 끼운다.
    priv.index.set(SUB, { ...fullSub, status: 'idle' });
    priv.dispatchingSubs.delete(SUB);
    priv.bgPromotedSubs.add(SUB);
    expect(priv.getAutoCompact(SUB)?.hold).toBe('background');
    // 자식이 내려가면 실측은 옛말이다.
    priv.runningChildren.delete(SUB);
    expect(priv.getAutoCompact(SUB)).toBeUndefined();
  });

  it('뜬 직후와 턴 끝에 묻고, 모르는 판에는 묻지 않는다', () => {
    settingsSay(400_000);
    const { priv, child } = setup(OPUS_ARGS);
    const init = (version: string): Record<string, unknown> => ({ type: 'system', subtype: 'init', claude_code_version: version });
    priv.followAutoCompact(fullSub, init('2.1.200'), child);
    priv.followAutoCompact(fullSub, { type: 'result' }, child);
    expect(child.stdin.writes).toHaveLength(0);
    priv.followAutoCompact(fullSub, init('2.1.354'), child);
    priv.followAutoCompact(fullSub, init('2.1.354'), child);
    priv.followAutoCompact(fullSub, { type: 'result' }, child);
    expect(child.stdin.writes).toHaveLength(2);
    expect(child.stdin.writes.every((w) => w.includes('get_context_usage'))).toBe(true);
  });

  it('세션 안에서 친 /autocompact 는 이미 실린 것이라 헛되이 갈아 끼우지 않는다 — 우리가 창을 실은 자식은 가려지므로 갈아 끼운다', () => {
    settingsSay(500_000);
    for (const pinned of [false, true]) {
      const { priv, child } = setup(OPUS_ARGS);
      spawned(priv, 400_000, pinned);
      priv.persistentInFlightCmd.set(SUB, { cmd: { id: 'c', text: '/autocompact 500k' } as unknown as { id: string } });
      priv.followAutoCompact(fullSub, { type: 'result' }, child);
      expect(priv.spawnAutoCompact.get(SUB)?.key).toBe(pinned ? '|400000' : '|500000');
    }
  });

  it('이 에이전트만의 값으로 다시 띄울 값을 정한다', () => {
    const plan = vi.spyOn(claudeAutoCompactService, 'spawnPlan');
    const { priv } = setup(OPUS_ARGS);
    (priv as unknown as SubAgentManager).setAgentConfigResolver((id) => (id === AGENT ? { ...DEFAULT_AGENT_CONFIG, autoCompactOwn: 700_000 } : undefined));
    spawned(priv, 400_000);
    priv.takeAutoCompactAnswer(fullSub, answer(400_000));
    expect(priv.getAutoCompact(SUB)?.next).toBe(700_000);
    expect(plan).toHaveBeenLastCalledWith('opus', 'C:\\tmp', 700_000);
  });
});
