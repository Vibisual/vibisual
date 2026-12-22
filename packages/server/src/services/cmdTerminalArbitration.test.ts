import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { CMD_ATTENTION_DEDUPE_MS, CMD_HOOK_AUTHORITY_TTL_MS, splitCmdPane, type HookEventPayload, type SubAgent } from '@vibisual/shared';
import { cmdHookSignalOf } from './cmdHookSignal.js';
import {
  foldCmdHookSignal, foldCmdPaneSignal, foldCmdTerminalEvidence, mergeCmdPanes, parseCmdTerminalSignal, resolveCmdPane,
  type CmdPaneEvidence,
} from './cmdTerminalArbitration.js';
import { ProjectGraph } from './projectGraph.js';
import { subAgentManager } from './subAgentManager.js';

// §4 (CMD 2차 ⑩(D)·⑪) — 한 세션을 두고 엔진 신호·훅·화면 글자가 다르게 말할 때 누가 이기나를 고정한다.

const T0 = 50_000_000;
const created: string[] = [];

function session(agentId: string): { sub: () => SubAgent; termId: string; id: string } {
  const { id } = subAgentManager.create(agentId);
  created.push(id);
  return { id, termId: `term:${agentId}:${id}`, sub: () => subAgentManager.getSub(id)! };
}

afterEach(() => {
  while (created.length > 0) subAgentManager.remove(created.pop()!);
});

const TTL = CMD_HOOK_AUTHORITY_TTL_MS;

describe('resolveCmdPane · mergeCmdPanes', () => {
  const pane = (signal: Parameters<typeof foldCmdPaneSignal>[1], prev?: ReturnType<typeof foldCmdPaneSignal>) => foldCmdPaneSignal(prev, signal, T0);
  const resolve = (one: ReturnType<typeof pane>) => resolveCmdPane({ pane: one }, T0);
  const termId = 'term:a:b';

  it('엔진이 말하고 있으면 화면 글자는 묻지 않는다', () => {
    expect(resolve(pane({ termId, state: 'blocked', reason: 'y/n', engine: { state: 'working' } }))).toEqual({ state: 'working' });
    expect(resolve(pane({ termId, state: 'working', engine: { state: 'blocked', kind: 'question', message: 'Which one?' } })))
      .toEqual({ state: 'blocked', kind: 'question', reason: 'Which one?' });
    expect(resolve(pane({ termId, state: 'working', engine: { state: 'error' } }))).toEqual({ state: 'idle' });
  });

  it('엔진이 막혔다고만 하면 이유는 화면의 물음 줄이다', () => {
    const asked = 'Would you like to run the following command?';
    expect(resolve(pane({ termId, state: 'blocked', reason: asked, engine: { state: 'blocked', kind: 'permission' } })))
      .toEqual({ state: 'blocked', kind: 'permission', reason: asked });
    expect(resolve(pane({ termId, state: 'working', engine: { state: 'blocked', kind: 'permission' } })))
      .toEqual({ state: 'blocked', kind: 'permission' });
  });

  it('엔진이 한 번이라도 말했으면 걷힌 뒤에도 화면 글자가 막힘을 세우지 못한다', () => {
    const heard = pane({ termId, state: 'idle', engine: { state: 'working' } });
    const cleared = pane({ termId, state: 'blocked', reason: 'y/n', engine: null }, heard);
    expect(resolve(cleared)).toEqual({ state: 'idle' });
    expect(resolve(pane({ termId, state: 'working' }, cleared))).toEqual({ state: 'working' });
  });

  it('없는 칸은 그대로 두고 null 만 걷는다', () => {
    const first = pane({ termId, state: 'working', progress: { tone: 'normal', percent: 30 }, title: 'build' });
    expect(pane({ termId, state: 'working' }, first)).toMatchObject({ progress: { percent: 30 }, title: 'build' });
    expect(pane({ termId, state: 'working', progress: null, title: null }, first)).toMatchObject({ progress: null, title: null });
  });

  it('돌기 > 막힘 > 조용함', () => {
    const working = { pane: pane({ termId, state: 'working' }) };
    const blocked = { pane: pane({ termId, state: 'blocked', reason: 'y/n' }) };
    const idle = { pane: pane({ termId, state: 'idle' }) };
    expect(mergeCmdPanes([blocked, working, idle], T0).state).toBe('working');
    expect(mergeCmdPanes([idle, blocked], T0)).toMatchObject({ state: 'blocked', reason: 'y/n' });
    expect(mergeCmdPanes([], T0).state).toBe('idle');
  });

  it('도는 중이라던 화면이 오래 말이 없으면 창이 떠난 것이다 — 막힘은 답할 때까지 남는다', () => {
    const working = { pane: pane({ termId, state: 'working' }) };
    expect(resolveCmdPane(working, T0 + TTL - 1).state).toBe('working');
    expect(resolveCmdPane(working, T0 + TTL).state).toBe('idle');
    expect(resolveCmdPane({ pane: pane({ termId, state: 'blocked', reason: 'y/n' }) }, T0 + TTL).state).toBe('blocked');
  });
});

describe('훅과 화면 — 나중에 한 말이 이긴다', () => {
  const termId = 'term:a:b';
  const bash = { tool_name: 'Bash', tool_input: { command: 'npm test' } };
  const hook = (hook_event_name: string, more: Record<string, unknown> = {}): HookEventPayload => ({ hook_event_name, session_id: 's', ...more } as HookEventPayload);

  /** 시각 순서로 하나씩 얹는다. 문자열은 화면의 말, 객체는 훅 본문. */
  function play(steps: Array<[at: number, said: 'working' | 'idle' | 'blocked' | { answered: number } | HookEventPayload]>): (at: number) => ReturnType<typeof resolveCmdPane> {
    let evidence: CmdPaneEvidence = {};
    for (const [at, said] of steps) {
      if (typeof said === 'string') evidence = foldCmdTerminalEvidence(evidence, { termId, state: said, ...(said === 'blocked' ? { reason: 'Do you want to proceed?' } : {}) }, T0 + at);
      else if ('answered' in said) evidence = foldCmdTerminalEvidence(evidence, { termId, state: evidence.pane?.screen ?? 'working', answeredAgoMs: said.answered }, T0 + at);
      else evidence = foldCmdHookSignal(evidence, cmdHookSignalOf(said, false), T0 + at);
    }
    return (at) => resolveCmdPane(evidence, T0 + at);
  }

  it('Esc 로 끊은 턴에는 끝 훅이 없다 — 나중에 조용해진 화면이 내린다', () => {
    const during = play([[0, 'idle'], [100, hook('UserPromptSubmit')]]);
    expect(during(200).state).toBe('working');
    const after = play([[0, 'idle'], [100, hook('UserPromptSubmit')], [900, 'working'], [20_000, 'idle']]);
    expect(after(20_001).state).toBe('idle');
  });

  it('턴이 끝난 뒤의 다시 그리기와 맺는 글의 물음은 일도 막힘도 아니다 — 유효 시간이 지나도', () => {
    expect(play([[0, 'working'], [100, hook('Stop')], [200, 'working']])(300).state).toBe('idle');
    const asked = play([[0, 'working'], [100, hook('Stop')], [5_000, 'blocked']]);
    expect(asked(6_000).state).toBe('idle');
    expect(asked(TTL + 10_000).state).toBe('idle');
    // 유효 시간이 지난 뒤에 새로 선 막힘은 다른 프로그램의 것이다.
    expect(play([[100, hook('Stop')], [TTL + 1_000, 'blocked']])(TTL + 2_000).state).toBe('blocked');
  });

  it('권한 창 — 훅은 이름만 알리고, 화면이나 확인 알림이 서야 막힘이다', () => {
    const open: Parameters<typeof play>[0] = [[0, 'working'], [100, hook('PreToolUse', bash)], [200, hook('PermissionRequest', bash)]];
    expect(play(open)(300).state).toBe('working');
    expect(play([...open, [4_000, 'blocked']])(4_001)).toEqual({ state: 'blocked', kind: 'permission', reason: 'Bash · npm test' });
    const confirmed = hook('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' });
    expect(play([...open, [6_300, confirmed]])(6_301)).toEqual({ state: 'blocked', kind: 'permission', reason: 'Bash · npm test' });
  });

  it('답한 물음은 곧바로 걷힌다 — 승인과 도구의 끝 사이에는 훅이 없다', () => {
    const confirmed = hook('Notification', { notification_type: 'permission_prompt' });
    const asked: Parameters<typeof play>[0] = [[0, 'working'], [200, hook('PermissionRequest', bash)], [6_300, confirmed]];
    expect(play([...asked, [9_000, { answered: 400 }]])(9_001).state).toBe('working');
    // 프롬프트를 보낸 Enter 는 그 뒤에 선 물음의 답이 아니다.
    expect(play([...asked, [7_000, { answered: 6_900 }]])(7_001).state).toBe('blocked');
    // 답과 엇갈려 늦게 도착한 확인은 방금 답한 물음의 것이다.
    expect(play([[0, 'working'], [200, hook('PermissionRequest', bash)], [6_200, { answered: 100 }], [6_300, confirmed]])(6_301).state).toBe('working');
  });

  it('다른 도구의 끝은 떠 있는 물음을 걷지 않는다', () => {
    const confirmed = hook('Notification', { notification_type: 'permission_prompt' });
    const asked: Parameters<typeof play>[0] = [[0, 'working'], [200, hook('PermissionRequest', bash)], [6_300, confirmed]];
    expect(play([...asked, [7_000, hook('PostToolUse', { tool_name: 'Read', tool_input: { file_path: 'a.ts' } })]])(7_001).state).toBe('blocked');
    expect(play([...asked, [7_000, hook('PostToolUse', bash)]])(7_001).state).toBe('working');
    // 그 물음을 보고 선 화면의 막힘도 함께 걷힌다 — 다음 신고가 오기 전까지 이름 없는 막힘으로 남지 않는다.
    expect(play([...asked, [6_500, 'blocked'], [7_000, hook('PostToolUse', bash)]])(7_001).state).toBe('working');
    expect(play([...asked, [6_500, 'blocked'], [7_000, hook('PostToolUse', bash)], [8_000, 'blocked']])(8_001).state).toBe('blocked');
  });

  it('쉬는 동안 오는 알림은 탭을 깨우지 않는다', () => {
    const idle = hook('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' });
    expect(play([[0, 'working'], [100, hook('Stop')], [15_000, 'idle'], [60_000, idle]])(60_001).state).toBe('idle');
    expect(play([[0, hook('SessionStart', { source: 'startup' })]])(1).state).toBe('idle');
  });

  it('엔진이 떠난 터미널은 화면이 조용해지면 화면 말로 돌아간다', () => {
    const left: Parameters<typeof play>[0] = [[0, 'working'], [100, hook('SessionEnd', { reason: 'prompt_input_exit' })], [200, 'working']];
    expect(play(left)(300).state).toBe('idle');
    expect(play([...left, [16_000, 'idle'], [17_000, 'working']])(17_001).state).toBe('working');
  });

  it('엔진 다리가 턴을 말하는 세션에서 화면은 막힘만 보탠다', () => {
    const turn = foldCmdHookSignal({}, { phase: 'turn' }, T0);
    const quiet = foldCmdTerminalEvidence(turn, { termId, state: 'idle' }, T0 + 1_000);
    expect(resolveCmdPane(quiet, T0 + 2_000).state).toBe('idle');
    expect(resolveCmdPane(quiet, T0 + 2_000, true).state).toBe('working');
    expect(resolveCmdPane(foldCmdTerminalEvidence({}, { termId, state: 'working' }, T0), T0 + 1, true).state).toBe('idle');
    expect(resolveCmdPane(foldCmdTerminalEvidence(turn, { termId, state: 'blocked', reason: 'y/n' }, T0 + 1), T0 + 2, true).state).toBe('blocked');
  });
});

describe('parseCmdTerminalSignal', () => {
  it('필수 칸이 어긋나면 이유를 돌려준다', () => {
    expect(parseCmdTerminalSignal(undefined)).toHaveProperty('error');
    expect(parseCmdTerminalSignal({ termId: 'term:a:b', state: 'done' })).toHaveProperty('error');
  });

  it('어긋난 선택 칸은 그 칸만 버리고, null 은 "걷혔다"로 살린다', () => {
    expect(parseCmdTerminalSignal({
      termId: 't', state: 'idle', engine: { state: 'nope' }, progress: { tone: 'normal', percent: 900 }, title: 7, attention: { kind: 'x' }, viewing: 'yes',
    })).toEqual({ termId: 't', state: 'idle', progress: { tone: 'normal', percent: 100 } });
    expect(parseCmdTerminalSignal({ termId: 't', state: 'idle', engine: null, progress: null, title: null }))
      .toEqual({ termId: 't', state: 'idle', engine: null, progress: null, title: null });
  });
});

describe('세션 탭에 얹기', () => {
  it('훅이 끊긴 세션은 유효 시간이 지나면 스윕이 내린다', () => {
    const { termId, sub } = session('agent-arb-hook');
    subAgentManager.applyCmdHookSignal(termId, { phase: 'turn' }, T0);
    expect(sub().status).toBe('active');
    expect(subAgentManager.settleCmdTerminalStates(T0 + TTL - 1)).toBe(false);
    expect(subAgentManager.settleCmdTerminalStates(T0 + TTL)).toBe(true);
    expect(sub().status).toBe('idle');
    expect(subAgentManager.settleCmdTerminalStates(T0 + TTL + 1)).toBe(false);
  });

  it('실패로 끝난 턴은 다음 활동까지 error 다 — 조용해져도, 다른 pane 이 끝나도', () => {
    const { termId, sub } = session('agent-arb-failed');
    subAgentManager.applyCmdHookSignal(termId, { phase: 'turn' }, T0);
    subAgentManager.applyCmdHookSignal(termId, { phase: 'rest', failed: true }, T0 + 10);
    expect(sub().status).toBe('error');
    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle' }, T0 + 20);
    subAgentManager.settleCmdTerminalStates(T0 + TTL + 20);
    expect(sub().status).toBe('error');
    subAgentManager.applyCmdHookSignal(termId, { phase: 'turn' }, T0 + TTL + 30);
    expect(sub().status).toBe('active');
  });

  it('도는 탭은 유휴 스윕이 내리지 않는다 — 들은 말의 유효 시간이 정한다', () => {
    const { id, termId, sub } = session('agent-arb-idle-sweep');
    subAgentManager.applyCmdTerminalSignal({ termId, state: 'working' });
    sub().lastActivityAt = 0;
    expect(subAgentManager.sweepIdle(1_000)).not.toContain(id);
    expect(sub().status).toBe('active');
  });

  it('닫힌 pane 의 훅은 세션을 붙들지 않고, 닫는 순간 그 pane 의 막힘도 걷힌다', () => {
    const { id, termId, sub } = session('agent-arb-closed-pane');
    expect(subAgentManager.applyCmdHookSignal(`${termId}#9`, { phase: 'turn' }, T0).changed).toBe(false);
    subAgentManager.setCmdPaneTree(id, splitCmdPane(null, '0', '1', 'row'));
    subAgentManager.applyCmdTerminalSignal({ termId: `${termId}#1`, state: 'blocked', reason: 'y/n' });
    expect(sub().blocked).toBe(true);
    subAgentManager.setCmdPaneTree(id, null);
    expect(sub().blocked).toBeUndefined();
  });
});

describe('가장자리와 주의', () => {
  it('막힌 순간에만 becameBlocked 다 — 근거만 바뀐 신고는 다시 부르지 않는다', () => {
    const { termId, sub } = session('agent-arb-edge');
    expect(subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'blocked', reason: 'A? (y/n)' }, T0).becameBlocked).toBe(true);
    const again = subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'blocked', reason: 'B? (y/n)' }, T0 + 10);
    expect(again).toMatchObject({ changed: true, becameBlocked: false });
    expect(sub().blockedSince).toBe(T0);
  });

  it('주의는 읽을 때까지 남고, 겹쳐 온 알림은 OS 로 한 번만 나간다', () => {
    const { termId, sub } = session('agent-arb-attention');
    const send = (at: number) => subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle', attention: { kind: 'turnEnd', text: `n${at}` } }, T0 + at);
    expect(send(0).announce).toBe(true);
    expect(send(100).announce).toBe(false);
    expect(send(CMD_ATTENTION_DEDUPE_MS + 100).announce).toBe(true);
    expect(sub().attention).toMatchObject({ kind: 'turnEnd' });
    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'working' }, T0 + 9_000);
    expect(sub().attention).toBeDefined();
    expect(subAgentManager.clearCmdAttention(termId)).toBe(true);
    expect(sub().attention).toBeUndefined();
    expect(subAgentManager.clearCmdAttention(termId)).toBe(false);
  });

  it('보고 있는 탭과 막힌 세션의 주의는 남기지 않는다', () => {
    const { termId, sub } = session('agent-arb-viewing');
    expect(subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle', attention: { kind: 'bell' }, viewing: true }, T0).announce).toBe(false);
    expect(sub().attention).toBeUndefined();
    const blocked = subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle', engine: { state: 'blocked' }, attention: { kind: 'notice' } }, T0 + 1);
    expect(blocked).toMatchObject({ becameBlocked: true, announce: false });
    expect(sub().attention).toBeUndefined();
  });

  it('주의의 글자는 서버에서도 씻는다', () => {
    const { termId, sub } = session('agent-arb-sanitize');
    const esc = String.fromCharCode(27);
    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle', title: `a${esc}b`, attention: { kind: 'notice', text: `x${esc}[31m\ny` } }, T0);
    expect(sub().attention?.text).not.toContain(esc);
    expect(sub().terminalTitle).not.toContain(esc);
  });
});

describe('터미널이 끝나면 표식도 끝난다', () => {
  it('마지막 pane 이 끝나면 전부 걷고, 다른 pane 이 남았으면 그 결론으로 선다', () => {
    const { id, termId, sub } = session('agent-arb-exit');
    subAgentManager.setCmdPaneTree(id, splitCmdPane(null, '0', '1', 'row'));
    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'working', engine: { state: 'working' }, progress: { tone: 'normal', percent: 5 }, title: 't' }, T0);
    subAgentManager.applyCmdTerminalSignalDetailed({ termId: `${termId}#1`, state: 'blocked', reason: 'y/n' }, T0);
    expect(sub()).toMatchObject({ status: 'active', progress: { percent: 5 }, terminalTitle: 't' });

    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'idle', exited: true }, T0 + 1);
    expect(sub()).toMatchObject({ blocked: true });
    expect(sub().progress).toBeUndefined();

    subAgentManager.applyCmdTerminalSignalDetailed({ termId: `${termId}#1`, state: 'idle', exited: true }, T0 + 2);
    expect(sub()).toMatchObject({ status: 'idle' });
    expect(sub().blocked).toBeUndefined();
  });

  it('체크포인트에서 되살린 세션에는 남지 않는다 — PTY 가 없다', () => {
    const { id, termId } = session('agent-arb-restore');
    subAgentManager.applyCmdTerminalSignalDetailed({ termId, state: 'blocked', reason: 'y/n', progress: { tone: 'normal', percent: 1 }, title: 't' }, T0);
    const saved = structuredClone(subAgentManager.getSub(id)!);
    subAgentManager.remove(id);
    subAgentManager.mergeSnapshot({ 'agent-arb-restore': [saved] }, 0);
    const back = subAgentManager.getSub(id)!;
    expect(back).toBeDefined();
    for (const key of ['blocked', 'blockedKind', 'blockedReason', 'progress', 'terminalTitle', 'attention'] as const) expect(back[key]).toBeUndefined();
  });
});

describe('부모 버블 굴려 올리기', () => {
  let graph: ProjectGraph;
  beforeEach(() => { graph = new ProjectGraph(); });

  function cmdBubble(cliKind: 'gemini' | 'codex' | 'claude'): { id: string; status: () => string | undefined } {
    const { id } = graph.createCustomAgent(`cmd-${cliKind}`, undefined, undefined, { executionMode: 'interactive-terminal', cliKind });
    return { id, status: () => graph.getSnapshot().agents.find((a) => a.id === id)?.status };
  }

  it('훅 없는 CLI 는 세션이 도는 동안 활성, 전부 조용하거나 막히면 유휴다', () => {
    const bubble = cmdBubble('gemini');
    const one = session(bubble.id);
    const two = session(bubble.id);
    subAgentManager.applyCmdTerminalSignal({ termId: one.termId, state: 'working' });
    graph.recomputeCustomAgentStatus(bubble.id);
    expect(bubble.status()).toBe('active');
    subAgentManager.applyCmdTerminalSignal({ termId: two.termId, state: 'working' });
    subAgentManager.applyCmdTerminalSignal({ termId: one.termId, state: 'idle' });
    expect(graph.recomputeCustomAgentStatus(bubble.id)).toBe(false);
    expect(bubble.status()).toBe('active');
    subAgentManager.applyCmdTerminalSignal({ termId: two.termId, state: 'blocked', reason: 'y/n' });
    graph.recomputeCustomAgentStatus(bubble.id);
    expect(bubble.status()).toBe('idle');
  });

  it('훅이 모는 버블 — 끊은 턴은 유휴로 내리고, 답한 승인 대기는 도로 활성이다', () => {
    const { id, status } = cmdBubble('claude');
    const sessionId = graph.findSessionByAgentId(id)!;
    const tab = session(id);
    const turn = (): void => {
      subAgentManager.applyCmdHookSignal(tab.termId, { phase: 'turn' });
      graph.resumeAgentStatus(sessionId, 'any');
    };
    turn();
    expect(graph.recomputeCustomAgentStatus(id)).toBe(false);
    expect(status()).toBe('active');

    // 물음이 걸린 동안은 훅이 세운 승인 대기를 그대로 둔다.
    subAgentManager.applyCmdHookSignal(tab.termId, { phase: 'turn', ask: { kind: 'permission' } });
    graph.setAgentNotificationStatus(sessionId, 'awaiting_permission');
    expect(graph.recomputeCustomAgentStatus(id)).toBe(false);
    subAgentManager.applyCmdTerminalSignal({ termId: tab.termId, state: 'working', answeredAgoMs: 0 });
    expect(graph.recomputeCustomAgentStatus(id)).toBe(true);
    expect(status()).toBe('active');

    subAgentManager.applyCmdTerminalSignalDetailed({ termId: tab.termId, state: 'idle' }, Date.now() + 10);
    expect(graph.recomputeCustomAgentStatus(id)).toBe(true);
    expect(status()).toBe('idle');
  });

  it('탭 없는 본 터미널의 턴은 탭이 조용하다고 내리지 않는다', () => {
    const { id, status } = cmdBubble('claude');
    session(id);
    subAgentManager.applyCmdHookSignal(`term:${id}:main`, { phase: 'turn' });
    graph.resumeAgentStatus(graph.findSessionByAgentId(id)!, 'any');
    expect(graph.recomputeCustomAgentStatus(id)).toBe(false);
    expect(status()).toBe('active');
    subAgentManager.applyCmdHookSignal(`term:${id}:main`, { phase: 'rest' });
    graph.recomputeCustomAgentStatus(id);
    expect(status()).toBe('idle');
  });

  it('쉬는 훅 버블을 화면 글자로 깨우지 않는다 — 코덱스는 훅이 실제로 온 때만 훅의 것이다', () => {
    const claude = cmdBubble('claude');
    subAgentManager.applyCmdTerminalSignal({ termId: session(claude.id).termId, state: 'working' });
    expect(graph.recomputeCustomAgentStatus(claude.id)).toBe(false);

    const codex = cmdBubble('codex');
    const sub = session(codex.id);
    subAgentManager.markCmdSubActivity(sub.termId, false);
    expect(graph.recomputeCustomAgentStatus(codex.id)).toBe(false);
    const hookless = cmdBubble('codex');
    subAgentManager.applyCmdTerminalSignal({ termId: session(hookless.id).termId, state: 'working' });
    expect(graph.recomputeCustomAgentStatus(hookless.id)).toBe(true);
  });
});
