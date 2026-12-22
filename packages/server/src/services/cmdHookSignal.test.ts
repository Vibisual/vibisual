import { describe, expect, it } from 'vitest';
import type { HookEventPayload } from '@vibisual/shared';
import { cmdHookSignalOf, firstSentenceLine } from './cmdHookSignal.js';

// §4 (CMD 2차 ⑩(D)·⑪(E)) — 훅 한 건이 CMD 탭에 무엇을 뜻하나. 칸 이름은 실제 엔진이 보낸 본문 그대로다.

const body = (hook_event_name: string, more: Record<string, unknown> = {}): HookEventPayload => ({ session_id: 's', hook_event_name, ...more } as HookEventPayload);
const of = (name: string, more?: Record<string, unknown>) => cmdHookSignalOf(body(name, more), false);

describe('cmdHookSignalOf', () => {
  it('턴 안의 사건만 "도는 중"이다 — 쉬는 동안에도 오는 사건은 탭을 깨우지 않는다', () => {
    for (const name of ['UserPromptSubmit', 'PreToolUse', 'PostToolUse', 'PostToolBatch', 'SubagentStart', 'PreCompact']) expect(of(name).phase).toBe('turn');
    for (const name of ['Notification', 'TeammateIdle', 'MessageDisplay', 'ConfigChange', 'FileChanged', 'SubagentStop', 'InstructionsLoaded']) expect(of(name).phase).toBeUndefined();
  });

  it('세션이 열리면 쉬는 것이고, 압축 뒤의 재시작은 턴 한가운데다', () => {
    expect(of('SessionStart', { source: 'startup' }).phase).toBe('rest');
    expect(of('SessionStart', { source: 'resume' }).phase).toBe('rest');
    expect(of('SessionStart', { source: 'compact' })).toEqual({});
  });

  it('턴 끝은 쉼 + 읽지 않은 주의 한 건이고, 서브에이전트의 끝은 이 터미널의 끝이 아니다', () => {
    expect(of('Stop', { last_assistant_message: '## 정리했습니다\n\n자세히…' })).toMatchObject({ phase: 'rest', attention: { kind: 'turnEnd', text: '정리했습니다' } });
    expect(of('StopFailure')).toMatchObject({ phase: 'rest', failed: true, attention: { kind: 'error' } });
    expect(cmdHookSignalOf(body('Stop', { agent_id: 'a1' }), true)).toEqual({});
    expect(of('SessionEnd', { reason: 'prompt_input_exit' }).phase).toBe('leave');
  });

  it('물음의 종류와 근거 — 질문은 질문 글, 계획은 첫 줄, 나머지는 도구와 대상', () => {
    expect(of('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'npm test' } }).ask).toMatchObject({ kind: 'permission', reason: 'Bash · npm test' });
    expect(of('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [{ question: '어느 쪽으로 할까요?' }] } }).ask)
      .toMatchObject({ kind: 'question', reason: '어느 쪽으로 할까요?' });
    expect(of('PermissionRequest', { tool_name: 'ExitPlanMode', tool_input: { plan: '# 결제 순서 바꾸기\n1. …' } }).ask).toMatchObject({ kind: 'permission', reason: '결제 순서 바꾸기' });
  });

  it('확인 알림은 `notification_type` 으로 읽고, 옛 이름 `type` 도 받는다', () => {
    expect(of('Notification', { notification_type: 'permission_prompt', message: 'Claude needs your permission' }).asking).toEqual({ kind: 'permission', reason: 'Claude needs your permission' });
    expect(of('Notification', { type: 'elicitation_dialog' }).asking).toEqual({ kind: 'question' });
    expect(of('Notification', { notification_type: 'idle_prompt', message: 'Claude is waiting for your input' })).toEqual({});
  });

  it('같은 도구의 끝만 물음을 걷는다 — 질문·계획 창은 답하는 사이 입력이 바뀌어도 같은 물음이다', () => {
    const ask = of('PermissionRequest', { tool_name: 'Bash', tool_input: { command: 'a' } }).ask!;
    expect(of('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'a' } }).settles?.(ask)).toBe(true);
    expect(of('PostToolUse', { tool_name: 'Bash', tool_input: { command: 'b' } }).settles?.(ask)).toBe(false);
    expect(of('PreToolUse', { tool_name: 'Bash', tool_input: { command: 'a' } }).settles).toBeUndefined();
    const question = of('PermissionRequest', { tool_name: 'AskUserQuestion', tool_input: { questions: [] } }).ask!;
    expect(of('PostToolUse', { tool_name: 'AskUserQuestion', tool_input: { questions: [], answers: { q: 'a' } } }).settles?.(question)).toBe(true);
    for (const name of ['UserPromptSubmit', 'Stop', 'SessionEnd', 'PermissionDenied']) expect(of(name).settles?.(ask)).toBe(true);
  });
});

describe('firstSentenceLine', () => {
  it('펜스·구분선·표·카드 마커를 건너뛰고 꾸밈을 걷는다', () => {
    expect(firstSentenceLine('---\n```ts\n- **끝냈습니다** — `pnpm test` 통과')).toBe('끝냈습니다 — pnpm test 통과');
    expect(firstSentenceLine('::VIBISUAL-CARD:: {"a":1}\n| a | b |')).toBeUndefined();
    expect(firstSentenceLine('')).toBeUndefined();
  });
});
