import { describe, it, expect } from 'vitest';
import {
  EMPTY_SESSION_RUN_INPUTS,
  isSessionRunning,
  isSessionExecuting,
  hasBackgroundShells,
  hasSessionWork,
  isPristineSession,
  resolveSessionRunState,
  resolveSessionLiveness,
  SESSION_NO_RESPONSE_MS,
  type SessionRunInputs,
  type QueuedCommand,
  type RunningSubagentTask,
  type SubAgent,
  type SessionLivenessProbeResult,
} from '@vibisual/shared';
import {
  NODE_STATUS_AS_SUB_STATUS,
  NODE_STATUS_RUN_STATE,
  SESSION_STATUS_DOT,
  SESSION_STATUS_LABEL_KEY,
  buildSessionRunInputs,
  sessionRunStateOf,
  serializeBusySubIds,
  serializeShellSubIds,
  sessionProbeNote,
  parseBusySubIds,
  isAgentDormant,
} from './sessionStatus.js';

function inputs(patch: Partial<SessionRunInputs>): SessionRunInputs {
  return { ...EMPTY_SESSION_RUN_INPUTS, ...patch };
}

function sub(patch: Partial<SubAgent> = {}): SubAgent {
  return {
    id: 'sub-1',
    sessionId: 'sess-1',
    label: 'Sub #1',
    parentAgentId: 'agent-1',
    status: 'idle',
    createdAt: 0,
    lastActivityAt: 0,
    ...patch,
  } as SubAgent;
}

function cmd(patch: Partial<QueuedCommand> = {}): QueuedCommand {
  return {
    id: 'c1',
    text: 'do it',
    status: 'queued',
    timestamp: 0,
    ...patch,
  } as QueuedCommand;
}

function task(patch: Partial<RunningSubagentTask> = {}): RunningSubagentTask {
  return { id: 't1', parentAgentId: 'agent-1', startedAt: 0, ...patch };
}

describe('isSessionRunning — 서버 상태와 실제 작업을 우선한다', () => {
  it('아무 근거도 없으면 안 돈다', () => {
    expect(isSessionRunning(EMPTY_SESSION_RUN_INPUTS)).toBe(false);
  });

  it('세션이 active 면 명령이 없어도 도는 것으로 본다 (봉인 후 깨어난 경우)', () => {
    expect(isSessionRunning(inputs({ subStatus: 'active' }))).toBe(true);
  });

  it('명령이 executing 이면 돈다', () => {
    expect(isSessionRunning(inputs({ hasExecutingCommand: true }))).toBe(true);
  });

  it.each(['idle', 'completed', 'error'] as const)('%s 상태는 오래된 executing만으로 실행중이 되지 않는다', (subStatus) => {
    const stale = inputs({ subStatus, hasExecutingCommand: true });
    expect(isSessionRunning(stale)).toBe(false);
    expect(isSessionExecuting(stale)).toBe(false);
    expect(hasSessionWork(stale)).toBe(false);
    expect(resolveSessionLiveness(stale, 1, SESSION_NO_RESPONSE_MS * 10)).toBe('idle');
    expect(resolveSessionRunState(stale)).toBe(sessionRunStateOf(sub({ status: subStatus }), false));
  });

  it('종료 기록이 남아도 active 또는 실제 모델 자식은 계속 실행 근거다', () => {
    expect(isSessionRunning(inputs({ subStatus: 'active', hasExecutingCommand: true }))).toBe(true);
    expect(isSessionExecuting(inputs({ subStatus: 'active', hasExecutingCommand: true }))).toBe(true);
    expect(isSessionRunning(inputs({ subStatus: 'idle', hasExecutingCommand: true, runningAgentTaskCount: 1 }))).toBe(true);
  });

  it('오래된 실행 명령 뒤의 대기는 완료나 실행중이 아닌 대기로 남는다', () => {
    const stale = inputs({ subStatus: 'idle', hasExecutingCommand: true, hasQueuedCommand: true });
    expect(isSessionRunning(stale)).toBe(false);
    expect(hasSessionWork(stale)).toBe(true);
    expect(resolveSessionRunState(stale)).toBe('waiting');
    expect(resolveSessionLiveness(stale, 1, SESSION_NO_RESPONSE_MS * 10)).toBe('waiting');
  });

  it('백그라운드 Task(모델 자식)가 남아 있으면 돈다', () => {
    expect(isSessionRunning(inputs({ runningAgentTaskCount: 1 }))).toBe(true);
  });

  // §5.5 #17-9 ⑰ — 이 제품이 "쓰냐 마냐"에 놓였던 바로 그 결함.
  //   `grep … | sort` 하나가 세션을 영원히 "실행 중"으로 붙들어 입력창이 [중지]로 굳었다.
  it('백단 셸만 남으면 **돌지 않는다** — 셸은 모델이 아니라 명령이 돌 뿐이다', () => {
    expect(isSessionRunning(inputs({ backgroundShellCount: 3 }))).toBe(false);
  });

  it('셸이 있어도 모델 자식이 함께 있으면 돈다 — 셸이 실행 축을 지우지는 않는다', () => {
    expect(isSessionRunning(inputs({ backgroundShellCount: 3, runningAgentTaskCount: 1 }))).toBe(true);
  });

  it('셸은 직교 축으로 따로 읽힌다 — 표시할 근거까지 사라지는 것은 아니다', () => {
    expect(hasBackgroundShells(inputs({ backgroundShellCount: 1 }))).toBe(true);
    expect(hasBackgroundShells(inputs({ runningAgentTaskCount: 9 }))).toBe(false);
  });

  it('큐 대기만으로는 돌지 않는다 — 스피너가 헛돌면 안 된다', () => {
    expect(isSessionRunning(inputs({ hasQueuedCommand: true }))).toBe(false);
  });
});

describe('hasSessionWork — 커맨드센터 레인 ④의 범위', () => {
  it('큐 대기도 "낼 일이 남았다"에는 포함된다', () => {
    expect(hasSessionWork(inputs({ hasQueuedCommand: true }))).toBe(true);
  });

  it('아무것도 없으면 일이 없다', () => {
    expect(hasSessionWork(EMPTY_SESSION_RUN_INPUTS)).toBe(false);
  });
});

describe('resolveSessionRunState — 화면이 그릴 한 값', () => {
  it('봉인 후 깨어난 세션(sub active + 명령은 completed)은 running 이다', () => {
    // 이 조합이 곧 버그 재현 조건이었다: 명령 상태만 보면 "완료"가 뜬다.
    expect(resolveSessionRunState(inputs({ subStatus: 'active', hasExecutingCommand: false })))
      .toBe('running');
  });

  it('실패는 자식이 남아 있어도 running 으로 세탁되지 않는다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'error', runningAgentTaskCount: 2 })))
      .toBe('error');
  });

  it('끝났고 미확인이면 doneUnseen', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', acknowledged: false })))
      .toBe('doneUnseen');
  });

  it('끝났고 확인했으면 done', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', acknowledged: true })))
      .toBe('done');
  });

  it('completed 는 미확인 강조 대상이 아니다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'completed' }))).toBe('done');
  });

  // §2.4 (한도 정지) — 한도 종료는 exit 0 으로 온다. 이 축이 없으면 아래 첫 번째가 doneUnseen 이다.
  it('한도로 끊긴 세션은 "끝남"이 아니라 limited 다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', usageLimited: true })))
      .toBe('limited');
  });

  it('확인까지 눌러도 한도로 끊긴 사실은 회색으로 내려가지 않는다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', acknowledged: true, usageLimited: true })))
      .toBe('limited');
  });

  it('무시하고 다시 돌리면 파랑이 이긴다 — 도는 것이 한도 표식보다 앞선다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'active', usageLimited: true })))
      .toBe('running');
  });

  // §5.5 #17-9 ⑲ — ⑰ 은 셸을 실행 축에서 뺐고(파랑 ❌ — 위 isSessionRunning 시험이 지킨다), 그 밖은 "끝남"이었다.
  //   그래서 셸 둘이 도는 세션이 초록 "완료"로 섰다. 이제 셋째 값으로 선다 — 파랑도 초록도 아니다.
  it('셸만 남은 세션은 background 다 — 확인 여부와 무관하게', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', backgroundShellCount: 2, acknowledged: false })))
      .toBe('background');
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', backgroundShellCount: 2, acknowledged: true })))
      .toBe('background');
  });

  it('셸이 끝나면 그때 끝남으로 내려간다 — 미확인이면 초록, 확인했으면 회색', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', backgroundShellCount: 0, acknowledged: false })))
      .toBe('doneUnseen');
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', backgroundShellCount: 0, acknowledged: true })))
      .toBe('done');
  });

  it('손댈 사유가 더 구체적인 셋이 이긴다 — 실패·한도·대기', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'error', backgroundShellCount: 1 }))).toBe('error');
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', usageLimited: true, backgroundShellCount: 1 }))).toBe('limited');
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', hasQueuedCommand: true, backgroundShellCount: 1 }))).toBe('waiting');
  });

  it('모델이 돌면 파랑이 이긴다 — 셸이 실행 축을 지우지 않는다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'active', backgroundShellCount: 1 }))).toBe('running');
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', runningAgentTaskCount: 1, backgroundShellCount: 1 })))
      .toBe('running');
  });

  it('셸이 있으면 빈 세션(fresh)이 아니다 — 이미 일을 했다는 사실이다', () => {
    expect(resolveSessionRunState(inputs({ subStatus: 'idle', pristine: true, backgroundShellCount: 1 }))).toBe('background');
  });
});

describe('resolveSessionLiveness — 셸은 무응답 경고를 세우지 않는다(§5.5 #17-9 ⑰)', () => {
  const long = SESSION_NO_RESPONSE_MS * 10;

  it('셸만 남은 세션은 아무리 조용해도 stalled 가 아니다 — 조용한 것이 당연한 축이다', () => {
    // `sort` 는 stdin 이 닫힐 때까지 한 글자도 안 찍는다 — 이 침묵을 "3분째 응답 없음"으로 읽으면 멀쩡한 명령을 끊게 만든다.
    expect(resolveSessionLiveness(inputs({ subStatus: 'idle', backgroundShellCount: 1 }), 1, long))
      .toBe('idle');
  });

  it('모델 자식이 조용하면 여전히 stalled — 경고를 없앤 것이 아니라 대상을 바로잡은 것이다', () => {
    expect(resolveSessionLiveness(inputs({ runningAgentTaskCount: 1 }), 1, long))
      .toBe('stalled');
  });
});

describe('표시 규약 — 다섯 상태 전부 색·라벨이 있다', () => {
  const states = ['running', 'error', 'limited', 'background', 'doneUnseen', 'done'] as const;

  // §5.5 #17-9 ⑲ — 활동바 「백그라운드 작업」 점등과 같은 sky, 몸짓은 깜빡임이 아니라 번지는 고리.
  it('백단은 sky + 번지는 고리 — 실행 중의 깜빡임과 몸짓으로 갈린다', () => {
    expect(SESSION_STATUS_DOT.background).toContain('sky');
    expect(SESSION_STATUS_DOT.background).toContain('animate-session-background');
    expect(SESSION_STATUS_DOT.background).not.toContain('animate-pulse');
    expect(SESSION_STATUS_DOT.background).not.toBe(SESSION_STATUS_DOT.running);
    expect(SESSION_STATUS_LABEL_KEY.background).toBe('panel.subAgent.status.background');
  });

  it('sessionRunStateOf 의 다섯째 인자(셸)가 도트를 background 로 세운다 — 셋째 인자(모델 자식)와 섞이지 않는다', () => {
    const s = sub({ status: 'idle', sessionId: 'sess-1', lastCommand: 'x' });
    expect(sessionRunStateOf(s, false, false, false, true)).toBe('background');
    expect(sessionRunStateOf(s, true, false, false, true)).toBe('background');
    expect(sessionRunStateOf(s, false, true, false, true)).toBe('running');
    expect(sessionRunStateOf(s, false, false, false, false)).toBe('doneUnseen');
  });

  it('색표에 빠진 상태가 없다', () => {
    for (const s of states) expect(SESSION_STATUS_DOT[s]).toBeTruthy();
  });

  it('라벨 키에 빠진 상태가 없다', () => {
    for (const s of states) expect(SESSION_STATUS_LABEL_KEY[s]).toMatch(/^panel\.subAgent\.status\./);
  });

  it('미확인 완료만 초록으로 강조된다', () => {
    expect(SESSION_STATUS_DOT.doneUnseen).toContain('emerald');
    expect(SESSION_STATUS_DOT.done).not.toContain('emerald');
  });

  it('한도 정지는 실패의 빨강도, 완료의 초록도 아닌 주황이다', () => {
    expect(SESSION_STATUS_DOT.limited).toContain('orange');
    expect(SESSION_STATUS_DOT.limited).not.toContain('red');
    expect(SESSION_STATUS_DOT.limited).not.toContain('emerald');
  });
});

describe('두 축 정규화 — 버블(NodeStatus)과 세션(SubAgentStatus)이 같은 낱말을 쓴다', () => {
  it('버블 상태도 같은 표시 어휘로 접힌다', () => {
    expect(NODE_STATUS_RUN_STATE.active).toBe('running');
    expect(NODE_STATUS_RUN_STATE.error).toBe('error');
    expect(NODE_STATUS_RUN_STATE.completed).toBe('done');
  });

  it('권한 대기는 "블록된 활성" — 사용자에게는 도는 중이다', () => {
    expect(NODE_STATUS_RUN_STATE.awaiting_permission).toBe('running');
  });

  it('세션 축에 없는 버블 상태는 판정에 기여하지 않는다', () => {
    expect(NODE_STATUS_AS_SUB_STATUS.awaiting_permission).toBeNull();
    expect(NODE_STATUS_AS_SUB_STATUS.disappearing).toBeNull();
  });

  it('겹치는 네 값은 그대로 통과한다 — SubAgentStatus 는 NodeStatus 의 부분집합', () => {
    expect(NODE_STATUS_AS_SUB_STATUS.idle).toBe('idle');
    expect(NODE_STATUS_AS_SUB_STATUS.active).toBe('active');
    expect(NODE_STATUS_AS_SUB_STATUS.completed).toBe('completed');
    expect(NODE_STATUS_AS_SUB_STATUS.error).toBe('error');
  });
});

describe('sessionRunStateOf — 도트를 그리는 모든 화면의 공통 입구', () => {
  it('확인 여부가 완료·미확인과 완료를 가른다', () => {
    const s = sub({ status: 'idle' });
    expect(sessionRunStateOf(s, false)).toBe('doneUnseen');
    expect(sessionRunStateOf(s, true)).toBe('done');
  });

  it('실행 중은 확인 여부와 무관하다', () => {
    const s = sub({ status: 'active' });
    expect(sessionRunStateOf(s, true)).toBe('running');
  });

  // §2.4 (한도 정지) — 서버가 세워 둔 사실을 이 입구가 접어야 탭 도트까지 주황이 된다.
  it('서버가 세운 한도 표식을 그대로 읽는다', () => {
    const s = sub({ status: 'idle', usageLimit: { kind: 'session', at: 1, message: 'x' } });
    expect(sessionRunStateOf(s, true)).toBe('limited');
  });
});

/** §5.5 #17-10 ⑦ — 한 번도 돌지 않은 세션은 끝난 것이 아니다. 확인 표식은 창마다 따로라 빈 탭의 색을 거기에 맡기지 않는다. */
describe('빈 세션(fresh) — 명령을 한 번도 받지 않은 탭은 "끝남"이 아니다', () => {
  // 서버 `create()` 가 만든 그대로: CLI 세션·명령·결과 없음, 두 시각이 같다.
  const pristine = (patch: Partial<SubAgent> = {}): SubAgent =>
    sub({ id: 'sub-new', sessionId: '', createdAt: 1_000, lastActivityAt: 1_000, ...patch });

  it('새로 만든 그대로일 때만 빈 세션이다 — 명령·결과·CLI 세션·활동 중 하나라도 있으면 아니다', () => {
    expect(isPristineSession(pristine())).toBe(true);
    expect(isPristineSession(pristine({ lastCommand: 'do it' }))).toBe(false);
    expect(isPristineSession(pristine({ lastResult: 'done' }))).toBe(false);
    expect(isPristineSession(pristine({ sessionId: 'cli-1' }))).toBe(false);
    // CMD 탭은 명령·세션 id 를 남기지 않고 활동 시각만 민다 — 그것으로 "돈 탭"이 된다.
    expect(isPristineSession(pristine({ lastActivityAt: 1_001 }))).toBe(false);
  });

  it('확인 표식이 없어도 초록 "끝남"이 아니다 — 회색 점·"대기" 낱말', () => {
    expect(sessionRunStateOf(pristine(), false, false, false)).toBe('fresh');
    expect(sessionRunStateOf(pristine(), true, false, false)).toBe('fresh');
    expect(SESSION_STATUS_DOT.fresh).toBe(SESSION_STATUS_DOT.done);
    expect(SESSION_STATUS_LABEL_KEY.fresh).toBe('panel.subAgent.status.idle');
    expect(SESSION_STATUS_LABEL_KEY.fresh).not.toBe(SESSION_STATUS_LABEL_KEY.doneUnseen);
  });

  it('옆 세션이 끝나 초록이어도 빈 세션은 그대로다', () => {
    const finished = sub({ id: 'sub-done', lastCommand: 'fix it', lastResult: 'fixed', lastActivityAt: 5_000 });
    expect(sessionRunStateOf(finished, false, false, false)).toBe('doneUnseen');
    expect(sessionRunStateOf(pristine(), false, false, false)).toBe('fresh');
  });

  it('첫 명령이 줄 서거나 돌기 시작하면 그 사실이 이긴다', () => {
    expect(sessionRunStateOf(pristine(), false, false, /*hasQueuedCommand=*/true)).toBe('waiting');
    expect(sessionRunStateOf(pristine({ status: 'active' }), false, false, false)).toBe('running');
    expect(sessionRunStateOf(pristine(), false, /*hasBackgroundWork=*/true, false)).toBe('running');
    expect(sessionRunStateOf(pristine({ status: 'error' }), false, false, false)).toBe('error');
  });

  it('한 번이라도 돌고 끝나면 종전 규칙 — 미확인은 초록, 확인은 회색', () => {
    const ran = pristine({ lastCommand: 'do it', sessionId: 'cli-1', lastActivityAt: 2_000 });
    expect(sessionRunStateOf(ran, false, false, false)).toBe('doneUnseen');
    expect(sessionRunStateOf(ran, true, false, false)).toBe('done');
    // CMD 탭(활동 시각만 밀림)도 종전대로 — 턴이 끝나면 초록이 사용자를 부른다.
    expect(sessionRunStateOf(pristine({ lastActivityAt: 9_000 }), false, false, false)).toBe('doneUnseen');
  });

  it('buildSessionRunInputs 도 같은 판정을 싣는다 — 메인 탭은 빈 세션을 말하지 않는다', () => {
    const built = buildSessionRunInputs({ sub: pristine(), commands: [], runningTasks: [], acknowledged: false });
    expect(built.pristine).toBe(true);
    expect(resolveSessionRunState(built)).toBe('fresh');
    const main = buildSessionRunInputs({ sub: null, agentStatus: 'idle', commands: [], runningTasks: [], acknowledged: false });
    expect(main.pristine).toBe(false);
  });
});

describe('buildSessionRunInputs — 세션 소유 필터', () => {
  it('세션 탭은 자기 명령만 센다', () => {
    const built = buildSessionRunInputs({
      sub: sub({ id: 'sub-1', status: 'idle' }),
      commands: [
        cmd({ id: 'a', status: 'executing', subAgentId: 'sub-2' }),
        cmd({ id: 'b', status: 'queued', subAgentId: 'sub-1' }),
      ],
      runningTasks: [task({ subAgentId: 'sub-2' })],
      acknowledged: false,
    });
    expect(built.hasExecutingCommand).toBe(false); // 옆 탭 명령은 내 것이 아니다
    expect(built.hasQueuedCommand).toBe(true);
    expect(built.runningAgentTaskCount).toBe(0);
    expect(built.backgroundShellCount).toBe(0);
  });

  // §5.5 #17-9 ⑰ — 한 목록에서 두 축이 갈려 나온다. 서버가 실어 보낸 `origin`·`subagentType` 이
  //   유일한 근거다(클라는 명령 원문을 못 본다).
  it('같은 세션의 목록을 모델 자식과 셸로 갈라 센다', () => {
    const built = buildSessionRunInputs({
      sub: sub({ id: 'sub-1', status: 'idle' }),
      commands: [],
      runningTasks: [
        task({ id: 'x1', subAgentId: 'sub-1', origin: 'stream' }),                          // 셸
        task({ id: 'x2', subAgentId: 'sub-1', origin: 'stream', subagentType: 'Explore' }), // 중첩 모델 자식
        task({ id: 'x3', subAgentId: 'sub-1', origin: 'hook' }),                            // 훅 대차대조
        task({ id: 'x4', subAgentId: 'sub-1' }),                                            // 미지정 = hook 호환
      ],
      acknowledged: false,
    });
    expect(built.backgroundShellCount).toBe(1);
    expect(built.runningAgentTaskCount).toBe(3);
    expect(isSessionRunning(built)).toBe(true);
  });

  it('셸만 남은 세션은 입력창을 돌려준다 — 여기가 [중지]가 풀리는 자리다', () => {
    const built = buildSessionRunInputs({
      sub: sub({ id: 'sub-1', status: 'idle' }),
      commands: [],
      runningTasks: [task({ subAgentId: 'sub-1', origin: 'stream' })],
      acknowledged: false,
    });
    expect(isSessionRunning(built)).toBe(false);
    expect(hasBackgroundShells(built)).toBe(true);
  });

  it('메인 탭(sub=null)은 에이전트 전체를 본다', () => {
    const built = buildSessionRunInputs({
      sub: null,
      commands: [cmd({ status: 'executing', subAgentId: 'sub-2' })],
      runningTasks: [task({ subAgentId: 'sub-9' })],
      acknowledged: false,
    });
    expect(built.hasExecutingCommand).toBe(true);
    expect(built.runningAgentTaskCount).toBe(1);
    expect(built.subStatus).toBeNull();
  });

  it('빈 store 조각도 안전하다', () => {
    const built = buildSessionRunInputs({
      sub: null, commands: undefined, runningTasks: undefined, acknowledged: false,
    });
    expect(built).toEqual(EMPTY_SESSION_RUN_INPUTS);
  });

  it.each(['idle', 'completed', 'disappearing'] as const)('메인 탭의 %s도 오래된 실행 기록을 되살리지 않는다', (agentStatus) => {
    const built = buildSessionRunInputs({
      sub: null, agentStatus, commands: [cmd({ status: 'executing' })], runningTasks: [], acknowledged: true,
    });
    expect(built.hasExecutingCommand).toBe(true); // 원본 사실은 남기고 해석만 가른다.
    expect(isSessionRunning(built)).toBe(false);
    expect(resolveSessionRunState(built)).toBe('done');
  });

  it('메인 탭 권한 승인은 실행중이고 세션 탭은 부모 상태를 물려받지 않는다', () => {
    const main = { sub: null, agentStatus: 'awaiting_permission', commands: [], runningTasks: [], acknowledged: true } as const;
    expect(isSessionRunning(buildSessionRunInputs({ ...main, commands: [], runningTasks: [] }))).toBe(true);
    expect(isSessionRunning(buildSessionRunInputs({ ...main, sub: sub(), commands: [], runningTasks: [] }))).toBe(false);
  });
});

describe('백단 작업이 있으면 세션 도트가 켜진다 — 귀속이 늦어도 화면은 진실을 말한다', () => {
  it('세션 status 가 idle 이어도 그 세션의 백단 작업이 있으면 running', () => {
    const s = sub({ status: 'idle' });
    expect(sessionRunStateOf(s, false)).toBe('doneUnseen');
    expect(sessionRunStateOf(s, false, /*hasBackgroundWork=*/true)).toBe('running');
  });

  it('확인한 세션이어도 백단이 돌면 켜진다', () => {
    expect(sessionRunStateOf(sub({ status: 'idle' }), true, true)).toBe('running');
  });

  it('실패한 세션은 백단이 남아 있어도 실패로 남는다', () => {
    expect(sessionRunStateOf(sub({ status: 'error' }), false, true)).toBe('error');
  });
});

describe('serializeBusySubIds — 켜짐이 바뀔 때만 값이 달라진다', () => {
  const task = (subAgentId?: string): RunningSubagentTask =>
    ({ id: 't' + Math.random(), parentAgentId: 'agent-1', startedAt: 0, ...(subAgentId ? { subAgentId } : {}) });

  it('세션 순서가 달라도 같은 문자열 — 헛리렌더 방지', () => {
    expect(serializeBusySubIds([task('b'), task('a')]))
      .toBe(serializeBusySubIds([task('a'), task('b')]));
  });

  it('같은 세션의 작업이 여럿이어도 한 번만 센다', () => {
    expect(serializeBusySubIds([task('a'), task('a')])).toBe('a');
  });

  it('소유 미상 작업은 어느 도트도 켜지 않는다', () => {
    expect(serializeBusySubIds([task(undefined)])).toBe('');
  });

  it('빈 목록은 빈 문자열', () => {
    expect(serializeBusySubIds(undefined)).toBe('');
    expect(parseBusySubIds('').size).toBe(0);
  });

  it('왕복해도 같은 집합', () => {
    const set = parseBusySubIds(serializeBusySubIds([task('a'), task('b')]));
    expect([...set].sort()).toEqual(['a', 'b']);
  });

  // §5.5 #17-9 ⑰ — 도트는 실행 축이다. 셸이 켜면 끝난 대화의 탭이 영영 파랗게 남는다.
  it('셸은 도트를 켜지 않는다 — 대신 셸 집합에 선다', () => {
    const shell: RunningSubagentTask = {
      id: 's1', parentAgentId: 'agent-1', subAgentId: 'a', startedAt: 0, origin: 'stream',
    };
    expect(serializeBusySubIds([shell])).toBe('');
    expect(serializeShellSubIds([shell])).toBe('a');
  });

  it('스트림에서 왔어도 subagentType 이 있으면 모델 자식이다 — 중첩 자식의 유일한 증인', () => {
    const nested: RunningSubagentTask = {
      id: 's2', parentAgentId: 'agent-1', subAgentId: 'a', startedAt: 0,
      origin: 'stream', subagentType: 'Explore',
    };
    expect(serializeBusySubIds([nested])).toBe('a');
    expect(serializeShellSubIds([nested])).toBe('');
  });

  it('두 집합은 서로 배타 — 같은 항목이 양쪽에 서면 어느 쪽도 못 믿는다', () => {
    const mixed: RunningSubagentTask[] = [
      { id: 'm1', parentAgentId: 'agent-1', subAgentId: 'a', startedAt: 0, origin: 'stream' },
      { id: 'm2', parentAgentId: 'agent-1', subAgentId: 'b', startedAt: 0, origin: 'hook' },
    ];
    expect(serializeBusySubIds(mixed)).toBe('b');
    expect(serializeShellSubIds(mixed)).toBe('a');
  });
});

describe('isAgentDormant — 자식 프로세스를 하나도 안 들고 있는가(§2.4 잠듦)', () => {
  const sub = (id: string, dormant?: boolean): SubAgent => ({
    id,
    sessionId: `session-${id}`,
    label: id,
    parentAgentId: 'agent-1',
    status: 'idle',
    createdAt: 0,
    lastActivityAt: 0,
    ...(dormant === undefined ? {} : { dormant }),
  });

  it('세션이 없으면 잠든 것이 아니다(갓 만든 버블에 잠듦이 붙으면 안 된다)', () => {
    expect(isAgentDormant(undefined)).toBe(false);
    expect(isAgentDormant([])).toBe(false);
  });

  it('모든 세션이 잠들었을 때만 잠든 것으로 본다', () => {
    expect(isAgentDormant([sub('a', true), sub('b', true)])).toBe(true);
  });

  it('하나라도 자식을 들고 있으면 잠든 것이 아니다 — 그 버블은 여전히 메모리를 쓴다', () => {
    expect(isAgentDormant([sub('a', true), sub('b')])).toBe(false);
  });
});

describe('sessionProbeNote — §2.4 "실행중…" 옆의 한 마디', () => {
  // 넣는 칸만 받는다 — `Partial<SubAgent>` 를 펼치면 필수 칸까지 undefined 로 넓어진다.
  const sub = (extra: { probing?: boolean; probe?: SessionLivenessProbeResult }): SubAgent => ({
    id: 's1',
    sessionId: 'sess-1',
    label: 'Sub #1',
    parentAgentId: 'agent-1',
    status: 'active',
    createdAt: 0,
    lastActivityAt: 0,
    ...(extra.probing === undefined ? {} : { probing: extra.probing }),
    ...(extra.probe === undefined ? {} : { probe: extra.probe }),
  });

  it('판정이 없으면 아무 말도 하지 않는다 — 스피너만 있던 종전 화면 그대로', () => {
    expect(sessionProbeNote(sub({}))).toBeNull();
    expect(sessionProbeNote(null)).toBeNull();
    expect(sessionProbeNote(undefined)).toBeNull();
  });

  it('물어보는 중이면 그 사실을 곧바로 말한다', () => {
    const note = sessionProbeNote(sub({ probing: true }));
    expect(note?.key).toBe('panel.subAgent.probe.checking');
    expect(note?.warn).toBe(false);
  });

  it('stuck 만 경고 색이다 — 사용자를 부르는 자리는 하나뿐이어야 한다', () => {
    const stuck = sessionProbeNote(sub({ probe: { at: 1, verdict: 'stuck', reason: '사용자 답을 기다림' } }));
    expect(stuck?.warn).toBe(true);
    expect(stuck?.detail).toBe('사용자 답을 기다림');

    const working = sessionProbeNote(sub({ probe: { at: 1, verdict: 'working', reason: '빌드 진행 중' } }));
    expect(working?.warn).toBe(false);
    expect(working?.key).toBe('panel.subAgent.probe.working');
  });

  it('unknown 은 적지 않는다 — 할 말이 없으면 비워 두는 편이 낫다', () => {
    expect(sessionProbeNote(sub({ probe: { at: 1, verdict: 'unknown', reason: '' } }))).toBeNull();
  });

  it('물어보는 중이 판정보다 앞선다 — 방금 시작한 확인이 옛 답에 가려지면 안 된다', () => {
    const note = sessionProbeNote(sub({ probing: true, probe: { at: 1, verdict: 'working', reason: 'x' } }));
    expect(note?.key).toBe('panel.subAgent.probe.checking');
  });
});
