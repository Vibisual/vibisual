import { describe, expect, it } from 'vitest';
import {
  canStopSafely, describeFrames, describeUncleanRun, formatHangLine, HANG_ANSWER_MS, HANG_CHECK_MS, HangJudge, parseRunRecord,
  type HangAction, type HangFrame, type RunRecord,
} from './hangWatchCore';

const LOOP: HangFrame[] = [
  { functionName: 'extractPort', url: 'C:\\app\\out\\main\\index-ab12.cjs', line: 752 },
  { functionName: 'recordBashEntry', url: '/app/out/main/index-ab12.cjs', line: 283 },
];
const TIMER: HangFrame[] = [...LOOP, { functionName: 'listOnTimeout', url: 'node:internal/timers', line: 581 }];

/** 박동이 멎은 메인을 `untilMs` 까지 본다. `answer` 는 물은 뒤 몇 ms 만에 무엇으로 답하는지(null = 답 없음). */
function watch(untilMs: number, opts: { answer?: { afterMs: number; frames: HangFrame[] } | null; armed?: boolean; judge?: HangJudge; from?: number } = {}): HangAction[] {
  const { answer = { afterMs: 5, frames: LOOP }, armed = true, judge = new HangJudge(), from = 0 } = opts;
  const out: HangAction[] = [];
  let answerAt: number | null = null;
  for (let t = from; t <= untilMs; t += HANG_CHECK_MS) {
    if (answerAt !== null && answer && t >= answerAt) {
      out.push(...judge.answered(answerAt, 1, answer.frames, armed));
      answerAt = null;
    }
    for (const action of judge.tick(t, 1)) {
      out.push(action);
      if (action.type === 'ask' && answer) answerAt = t + answer.afterMs;
    }
  }
  return out;
}
const logs = (actions: HangAction[]): Array<Extract<HangAction, { type: 'log' }>> =>
  actions.filter((a): a is Extract<HangAction, { type: 'log' }> => a.type === 'log');
const secondsOf = (actions: HangAction[]): number[] => logs(actions).map((a) => Math.round(a.hangMs / 1000));

describe('HangJudge — 멈춘 동안', () => {
  it('박동이 이어지면 아무것도 하지 않는다', () => {
    const judge = new HangJudge();
    for (let i = 0; i < 400; i += 1) expect(judge.tick(i * HANG_CHECK_MS, i)).toEqual([]);
  });

  it('5·15·30·60초, 그 뒤 1분마다 멈춘 자리를 적는다', () => {
    const actions = watch(181_000, { armed: false });
    expect(secondsOf(actions)).toEqual([5, 15, 30, 60, 120, 180]);
    expect(logs(actions)[0]).toMatchObject({ running: true, where: 'extractPort (index-ab12.cjs:752) < recordBashEntry (index-ab12.cjs:283)' });
  });

  it('메인이 답하지 않으면 시스템을 기다리는 중이라고 적고, 다시 묻지 않는다', () => {
    const actions = watch(61_000, { answer: null });
    expect(logs(actions).every((a) => !a.running && a.where === '')).toBe(true);
    expect(logs(actions)).toHaveLength(4);
    expect(actions.filter((a) => a.type === 'ask')).toHaveLength(1);
  });

  it('풀리면 얼마나 멎었는지 한 번 적고 처음부터 센다', () => {
    const judge = new HangJudge();
    watch(7_000, { judge });
    expect(judge.tick(7_250, 2)).toEqual([{ type: 'recovered', hangMs: 7_250, stopped: false, where: expect.stringContaining('extractPort') as string }]);
    expect(judge.tick(7_500, 2)).toEqual([]);
    expect(judge.tick(7_750, 3)).toEqual([]);
  });

  it('워커의 시계도 함께 비었으면(절전) 멈춤이 아니다', () => {
    const judge = new HangJudge();
    judge.tick(0, 1);
    expect(judge.tick(3_600_000, 1)).toEqual([]);
    expect(judge.tick(3_600_250, 1)).toEqual([]);
  });
});

describe('HangJudge — 끊기', () => {
  it('30초 넘게 자바스크립트가 돌고 있으면 한 번만 끊는다', () => {
    const actions = watch(125_000);
    const stops = actions.filter((a) => a.type === 'stop');
    expect(stops).toHaveLength(1);
    expect(stops[0]).toMatchObject({ where: expect.stringContaining('extractPort') as string });
    expect(logs(actions).find((a) => a.note === 'stopping')?.hangMs).toBeGreaterThanOrEqual(30_000);
  });

  it('외부를 기다리는 멈춤은 돌아온 순간에도 끊지 않는다', () => {
    const judge = new HangJudge();
    const waiting = watch(40_000, { judge, answer: null });
    expect(waiting.some((a) => a.type === 'stop')).toBe(false);
    expect(judge.answered(40_100, 1, LOOP, true)).toEqual([]);
  });

  it('중간에 한 번이라도 늦게 답했으면 잇단 횟수를 다시 센다', () => {
    const actions = watch(31_000, { answer: { afterMs: HANG_ANSWER_MS + HANG_CHECK_MS, frames: LOOP } });
    expect(actions.some((a) => a.type === 'stop')).toBe(false);
  });

  it('창이 뜨기 전이나 종료 중에는 끊지 않는다', () => {
    expect(watch(125_000, { armed: false }).some((a) => a.type === 'stop')).toBe(false);
  });

  it('타이머 안의 일은 끊지 않고 그렇다고 적는다 — 끊으면 프로세스가 죽는다', () => {
    const actions = watch(61_000, { answer: { afterMs: 5, frames: TIMER } });
    expect(actions.some((a) => a.type === 'stop')).toBe(false);
    expect(logs(actions).filter((a) => a.note === 'unstoppable')).toHaveLength(2);
  });

  it('물은 사이에 풀렸으면 끊지 않는다', () => {
    const judge = new HangJudge();
    watch(29_750, { judge });
    judge.tick(30_000, 1);
    expect(judge.answered(30_005, 2, LOOP, true)).toEqual([]);
  });
});

describe('멈춘 자리', () => {
  it.each(['listOnTimeout', 'processImmediate', 'runInAsyncScope'])('%s 가 끼면 안전하지 않다', (name) => {
    expect(canStopSafely([...LOOP, { functionName: name, url: 'node:internal', line: 1 }])).toBe(false);
  });
  it('자리를 모르면 끊지 않는다', () => { expect(canStopSafely([])).toBe(false); });
  it('폴더는 적지 않는다', () => { expect(describeFrames(LOOP)).not.toMatch(/app|out/); });
  it('이름 없는 함수와 모르는 파일', () => {
    expect(describeFrames([{ functionName: '', url: '', line: 3 }])).toBe('(anonymous)');
  });
});

describe('줄 모양', () => {
  const at = Date.UTC(2026, 0, 1, 0, 0, 30);
  it('멈춤이 시작된 시각을 앞에 둔다', () => {
    expect(formatHangLine({ type: 'log', hangMs: 30_000, running: true, where: 'a (b.cjs:1)', note: 'stopping' }, at, 812))
      .toBe('[2026-01-01T00:00:00.000Z] main-thread hang for 30.0s and still going: running a (b.cjs:1) — stopping this task heapMB=812\n');
    expect(formatHangLine({ type: 'log', hangMs: 30_000, running: false, where: '', note: '' }, at, 1)).toContain('waiting on the system');
    expect(formatHangLine({ type: 'recovered', hangMs: 30_000, stopped: true, where: '' }, at, 1))
      .toBe('[2026-01-01T00:00:00.000Z] main-thread hang over after 30.0s — the task was stopped\n');
  });
});

describe('지난 실행의 끝', () => {
  const run: RunRecord = { pid: 7, version: '1.2.3', startedAt: 0, aliveAt: 600_000, heapMB: 900, clean: false };
  it('정상 종료했거나 기록이 없으면 말하지 않는다', () => {
    expect(describeUncleanRun(null)).toBeNull();
    expect(describeUncleanRun({ ...run, clean: true })).toBeNull();
  });
  it('마지막으로 살아 있던 때와 멈춘 자리를 말한다', () => {
    expect(describeUncleanRun(run)).toBe('previous run ended without a clean exit (v1.2.3, pid 7, last alive 1970-01-01T00:10:00.000Z, up 10min, heap 900MB)');
    expect(describeUncleanRun({ ...run, hang: { ms: 60_000, where: 'a (b.cjs:1)' } })).toContain('hung for at least 60.0s, running a (b.cjs:1)');
    expect(describeUncleanRun({ ...run, hang: { ms: 60_000, where: '' } })).toContain('waiting on the system');
  });
  it('깨진 기록은 버린다', () => {
    for (const text of ['', '{', 'null', '[]', '{"pid":1}', '{"pid":1,"startedAt":0,"aliveAt":"x","clean":false}']) expect(parseRunRecord(text)).toBeNull();
    expect(parseRunRecord(JSON.stringify({ ...run, hang: { ms: 5, where: 'x' } }))).toEqual({ ...run, hang: { ms: 5, where: 'x' } });
    expect(describeUncleanRun({ ...run, aliveAt: 1e300 })).toBeNull();
  });
});
