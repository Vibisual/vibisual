/**
 * §9 「체크포인트 지문은 워커에서」. 저장마다 core·activity 직렬화의 `savedAt` 고정 + SHA-1(1회 150~300ms)이 메인 스레드에서 돌았다 — 서버가 Electron 메인과 한 몸이라(§3.7) 그 시간이 곧 UI 정지다.
 * 워커는 지문만 센다. 쓸지 말지·손실 방지 가드는 답을 받은 메인(`SaveScheduler`)이 종전 규칙 그대로 정한다.
 * ⚠ 메인 계산과 워커 소스는 아래 규칙 상수 하나에서 나온다 — 둘이 갈라지면 같은 내용을 "바뀜"으로 보고 매번 다시 쓴다(`checkpointFingerprintWorker.test.ts` 가 대조).
 */
import crypto from 'node:crypto';
import { Worker } from 'node:worker_threads';
import { logger } from '../logger.js';

/** 지문에서 지워야 할 휘발 필드. 중첩된 `savedAt`(identity 등)도 같은 성격이라 함께 고정한다. */
const VOLATILE_STAMP_RE = /"savedAt":\d+/g;
const VOLATILE_STAMP_FIXED = '"savedAt":0';
/** 보안 용도 아님 — 변경 감지용이다. */
const FINGERPRINT_HASH = 'sha1';
const FINGERPRINT_SEPARATOR = ':';

/** §3.2.4 — 변경 감지 지문 = 길이 + SHA-1(직렬화 문자열 전체를 들면 프로젝트당 수십 MB). 길이를 붙여 해시 충돌도 걸러진다. */
export function contentFingerprint(json: string): string {
  return `${json.length}${FINGERPRINT_SEPARATOR}${crypto.createHash(FINGERPRINT_HASH).update(json).digest('hex')}`;
}

/**
 * 지문 전 `savedAt` 처럼 매번 바뀌는 값을 고정한다 — 없으면 안 바뀐 저장도 지문이 달라 쓰기 생략(§3.2.4)이 발동하지 않는다(실측 2026-08-31: 6.1시간 15.2GB 쓰기).
 * 비교용 사본에만 적용한다 — 파일의 `savedAt` 은 진짜 시각이고, 건너뛴 동안 과거에 머무는 것은 의도다(신선도는 `lastSavedAt`).
 */
export function fingerprintSource(json: string): string {
  return json.replace(VOLATILE_STAMP_RE, VOLATILE_STAMP_FIXED);
}

export interface CheckpointFingerprints {
  /** `savedAt` 을 고정한 `checkpoint.json` 본문의 지문. */
  coreFp: string;
  /** `activity.json` 본문 그대로의 지문(시각 필드가 없는 포맷이라 고정하지 않는다). */
  activityFp: string;
}

/** 메인 스레드 계산 — 워커를 못 쓰거나 답을 기다릴 수 없는 경로(읽기 전·종료 flush)가 쓴다. */
export function computeCheckpointFingerprints(coreJson: string, activityJson: string): CheckpointFingerprints {
  return { coreFp: contentFingerprint(fingerprintSource(coreJson)), activityFp: contentFingerprint(activityJson) };
}

/** 소스는 문자열로 띄운다 — `diskWriteQueue` 와 같은 이유(electron-vite 번들·asar 에서 별도 청크 경로를 풀 필요가 없다). 규칙은 `workerData` 로만 받는다. */
const WORKER_SOURCE = `
const { parentPort, workerData } = require('node:worker_threads');
const crypto = require('node:crypto');
const stamp = new RegExp(workerData.stampSource, workerData.stampFlags);
const fingerprint = (json) => json.length + workerData.separator + crypto.createHash(workerData.hash).update(json).digest('hex');
parentPort.on('message', (job) => {
  try {
    parentPort.postMessage({
      id: job.id,
      coreFp: fingerprint(job.coreJson.replace(stamp, workerData.stampFixed)),
      activityFp: fingerprint(job.activityJson),
    });
  } catch (err) {
    parentPort.postMessage({ id: job.id, error: String((err && err.message) || err) });
  }
});
`;

interface FingerprintReply {
  id: number;
  coreFp?: string;
  activityFp?: string;
  error?: string;
}

/** 답(지문) 또는 `null`(워커 고장·내림 — 호출자가 메인에서 센다). 요청마다 정확히 한 번 불린다. */
export type FingerprintCallback = (result: CheckpointFingerprints | null) => void;

let worker: Worker | null = null;
/** 한 번 죽은 워커는 이 프로세스에서 다시 띄우지 않는다 — 원인이 남아 있으면 띄울 때마다 같은 실패를 되풀이한다. */
let failed = false;
let nextRequestId = 1;
const waiters = new Map<number, FingerprintCallback>();

function notify(done: FingerprintCallback, result: CheckpointFingerprints | null): void {
  // 이벤트 핸들러에서 던지면 메인 프로세스가 죽는다 — 저장 실패로만 남긴다(재시도 표시는 호출자 쪽에 남아 있다).
  try {
    done(result);
  } catch (err) {
    logger.error('checkpointFingerprintWorker: settling a checkpoint verdict failed', err);
  }
}

function failAllWaiters(): void {
  const pending = [...waiters.values()];
  waiters.clear();
  for (const done of pending) notify(done, null);
}

function retire(w: Worker, reason: string): void {
  if (worker !== w) return;
  worker = null;
  failed = true;
  logger.warn(`checkpointFingerprintWorker: ${reason} — fingerprints fall back to the main thread for this process`);
  failAllWaiters();
}

function handleReply(msg: FingerprintReply): void {
  const done = waiters.get(msg.id);
  if (!done) return;
  waiters.delete(msg.id);
  if (typeof msg.coreFp === 'string' && typeof msg.activityFp === 'string') {
    notify(done, { coreFp: msg.coreFp, activityFp: msg.activityFp });
  } else {
    logger.warn(`checkpointFingerprintWorker: worker could not fingerprint (${msg.error ?? 'unknown'}) — computing on the main thread`);
    notify(done, null);
  }
}

function ensureWorker(): Worker | null {
  if (worker) return worker;
  if (failed) return null;
  try {
    const w = new Worker(WORKER_SOURCE, {
      eval: true,
      workerData: {
        stampSource: VOLATILE_STAMP_RE.source,
        stampFlags: VOLATILE_STAMP_RE.flags,
        stampFixed: VOLATILE_STAMP_FIXED,
        hash: FINGERPRINT_HASH,
        separator: FINGERPRINT_SEPARATOR,
      },
    });
    w.unref(); // 이 스레드 때문에 종료가 미뤄지지 않게 — 답을 못 받은 저장은 종료 flush 가 메인에서 마무리한다.
    w.on('message', (msg: FingerprintReply) => { if (worker === w) handleReply(msg); });
    w.on('error', (err: Error) => {
      retire(w, `worker error (${err.message})`);
      void w.terminate().catch(() => { /* 이미 내려감 */ });
    });
    w.on('exit', (code: number) => retire(w, `worker exited (code=${code})`));
    worker = w;
    return w;
  } catch (err) {
    failed = true;
    logger.warn(`checkpointFingerprintWorker: failed to start (${err instanceof Error ? err.message : String(err)}) — fingerprints stay on the main thread`);
    return null;
  }
}

/**
 * core·activity 직렬화의 지문을 워커에 맡긴다(처음 부를 때 워커를 띄운다).
 * @returns `false` 면 워커를 쓸 수 없다 — 호출자가 `computeCheckpointFingerprints()` 로 메인에서 센다(`onDone` 은 불리지 않는다).
 *          `true` 면 `onDone` 이 답 또는 `null`(워커 고장·내림)로 정확히 한 번 불린다.
 */
export function requestCheckpointFingerprints(coreJson: string, activityJson: string, onDone: FingerprintCallback): boolean {
  const w = ensureWorker();
  if (!w) return false;
  const id = nextRequestId++;
  waiters.set(id, onDone);
  try {
    w.postMessage({ id, coreJson, activityJson });
  } catch (err) {
    waiters.delete(id);
    logger.warn(`checkpointFingerprintWorker: post failed (${err instanceof Error ? err.message : String(err)}) — computing on the main thread`);
    return false;
  }
  return true;
}

/** 워커를 내린다(고장이 아니라 다음 요청이 다시 띄운다). 답을 기다리던 요청은 `null` 을 받아 메인에서 마무리된다. */
export function stopCheckpointFingerprintWorker(): void {
  const w = worker;
  if (!w) return;
  worker = null;
  failAllWaiters();
  void w.terminate().catch(() => { /* 이미 내려감 */ });
}
