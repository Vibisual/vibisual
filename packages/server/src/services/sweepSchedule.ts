/**
 * §9 — 주기 작업의 시간표. 주기가 전부 5초의 배수라 같은 순간에 켜면 30초마다 여덟 개가 한 덩이로 돌아 짧은 일도 합쳐져 멈춤이 된다.
 * 작업마다 자기 자리(5초 안에서 0.5초 간격)를 두고 주기는 그대로 둔다. 첫 회만 자리만큼 늦다.
 */
export const SWEEP_PHASE_MS = {
  interrupt: 0,
  iframePing: 500,
  playPing: 1_000,
  sessionScan: 1_500,
  costMap: 2_000,
  fileExistence: 2_500,
  idle: 3_000,
  quietPurge: 3_500,
  projectUnload: 4_000,
  sessionProbe: 4_500,
} as const;

/** 늦게 돈 회차 바로 뒤에 다음 회차가 붙지 않게 하는 최소 간격(주기 대비). */
const MIN_GAP_RATIO = 0.2;

/**
 * 다음 회차까지(ms). `setInterval` 처럼 "돈 때부터 한 주기"로 재면, 한 번 길게 멈춘 뒤 밀린 작업들이 모두 그 순간에서 다시 재어 영영 한 덩이로 붙는다 —
 * 그래서 처음 정한 자리로 돌아온다.
 */
export function nextSweepDelayMs(nowMs: number, anchorMs: number, everyMs: number): number {
  const sinceSlot = (((nowMs - anchorMs) % everyMs) + everyMs) % everyMs;
  const toNext = everyMs - sinceSlot;
  return toNext < everyMs * MIN_GAP_RATIO ? toNext + everyMs : toNext;
}

/** `setInterval(run, everyMs)` 를 자기 자리에서. 돌려준 함수를 부르면 멈춘다. */
export function startSweep(run: () => void, everyMs: number, phaseMs: number): () => void {
  const anchor = performance.now() + phaseMs;
  let timer = setTimeout(function tick() {
    // 먼저 다음 회차를 건다 — 이번 회차가 던져도 주기는 끊기지 않는다(`setInterval` 과 같다).
    timer = setTimeout(tick, nextSweepDelayMs(performance.now(), anchor, everyMs));
    run();
  }, phaseMs + everyMs);
  return () => { clearTimeout(timer); };
}
