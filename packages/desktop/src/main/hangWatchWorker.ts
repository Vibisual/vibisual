/**
 * §9 「끝나지 않는 멈춤」 (C)~(E) — 감시 워커의 진입점(`hangWatch.ts` 가 `?nodeWorker` 로 띄운다). 판정은 `hangWatchCore.ts`.
 * inspector 는 처음 멎었을 때만 붙인다. 포트를 열지 않는 같은 프로세스 안의 연결이다(`connectToMainThread`).
 */
import { appendFileSync, renameSync, writeFileSync } from 'node:fs';
import { Session, type Debugger } from 'node:inspector';
import { parentPort, workerData } from 'node:worker_threads';
import {
  formatHangLine, HANG_CHECK_MS, HANG_SLOT, HangJudge, RUN_ALIVE_WRITE_MS, RUN_ENDED_GRACE_MS,
  type HangAction, type HangFrame, type RunRecord,
} from './hangWatchCore';
import type { HangStopped, HangWatchConfig } from './hangWatch';

const config = workerData as HangWatchConfig;
const slots = new Int32Array(config.shared);
const judge = new HangJudge();

let session: Session | null = null;
const scriptUrls = new Map<string, string>();

function quietly(work: () => void): void {
  try { work(); } catch { /* 진단이 앱을 더 망가뜨리면 안 된다 */ }
}

function toFrames(callFrames: readonly Debugger.CallFrame[]): HangFrame[] {
  return callFrames.map((f) => ({
    functionName: f.functionName,
    url: f.url || scriptUrls.get(f.location.scriptId) || '',
    line: f.location.lineNumber + 1,
  }));
}

function askMain(): void {
  if (!session) {
    const s = new Session();
    s.connectToMainThread();
    s.on('Debugger.scriptParsed', ({ params }) => { if (params.url) scriptUrls.set(params.scriptId, params.url); });
    s.on('Debugger.paused', ({ params }) => {
      quietly(() => {
        const armed = Atomics.load(slots, HANG_SLOT.armed) === 1 && Atomics.load(slots, HANG_SLOT.ended) === 0;
        perform(judge.answered(performance.now(), Atomics.load(slots, HANG_SLOT.beat), toFrames(params.callFrames), armed));
      });
      // 무슨 일이 있어도 메인을 다시 돌린다.
      quietly(() => s.post('Debugger.resume'));
      quietly(() => s.post('Debugger.disable'));
      scriptUrls.clear();
    });
    session = s;
  }
  session.post('Debugger.enable');
  session.post('Debugger.pause');
}

let aliveAt = Date.now();
let hang: RunRecord['hang'];
let wroteAt = 0;
let endedSeenAt: number | null = null;

function writeRun(): void {
  if (Atomics.load(slots, HANG_SLOT.ended) === 1) return;
  wroteAt = performance.now();
  const record: RunRecord = {
    ...config.run, aliveAt, heapMB: Atomics.load(slots, HANG_SLOT.heapMB), clean: false, ...(hang ? { hang } : {}),
  };
  quietly(() => {
    const temp = `${config.runFile}.tmp`;
    writeFileSync(temp, JSON.stringify(record), 'utf8');
    // 그사이 메인이 정상 종료를 적었으면 덮지 않는다.
    if (Atomics.load(slots, HANG_SLOT.ended) === 0) renameSync(temp, config.runFile);
  });
}

function perform(actions: readonly HangAction[]): void {
  for (const action of actions) {
    if (action.type === 'ask') {
      quietly(askMain);
      continue;
    }
    if (action.type === 'stop') {
      session?.post('Runtime.terminateExecution');
      parentPort?.postMessage({ type: 'stopped', hangMs: action.hangMs, where: action.where } satisfies HangStopped);
      continue;
    }
    quietly(() => appendFileSync(config.logFile, formatHangLine(action, Date.now(), Atomics.load(slots, HANG_SLOT.heapMB)), 'utf8'));
    hang = action.type === 'log' ? { ms: Math.round(action.hangMs), where: action.where } : undefined;
    writeRun();
  }
}

let seenBeat = -1;
setInterval(() => {
  const now = performance.now();
  const beat = Atomics.load(slots, HANG_SLOT.beat);
  if (beat !== seenBeat) {
    seenBeat = beat;
    aliveAt = Date.now();
  }
  if (Atomics.load(slots, HANG_SLOT.ended) === 1) {
    endedSeenAt ??= now;
    if (now - endedSeenAt >= RUN_ENDED_GRACE_MS) {
      endedSeenAt = null;
      Atomics.store(slots, HANG_SLOT.ended, 0);
    }
  } else {
    endedSeenAt = null;
  }
  perform(judge.tick(now, beat));
  if (now - wroteAt >= RUN_ALIVE_WRITE_MS && !hang) writeRun();
}, HANG_CHECK_MS);
writeRun();
