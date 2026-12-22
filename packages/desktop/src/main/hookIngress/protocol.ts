/** §3.7 「훅 입구는 워커 스레드에서」 — 입구 워커 ↔ 메인 메시지. 본문은 복사로 넘긴다(작은 훅 본문이라 전송보다 단순함이 낫다). */

export type WireHeaders = Record<string, string | string[]>;

export interface IngressWorkerConfig {
  token: string;
  preferredPort: number;
  limits: { requestBytes: number; totalBytes: number };
  /** 메인에 동시에 맡기는 추적 이벤트 수. */
  maxInFlight: number;
  /** UserPromptSubmit 답 기한 — handler.mjs 의 1초 상한보다 짧게 잡아 입구가 먼저 답한다. */
  promptDeadlineMs: number;
  /** Stop 답 기한(정독 게이트 되돌림). */
  stopDeadlineMs: number;
  /** "비켜 선다" 답 재사용 기한. */
  verdictTtlMs: number;
  /** 메인이 끝내 답하지 않는 추적 칸을 놓아주는 기한 — 세션 줄이 영영 막히지 않게. */
  trackTimeoutMs: number;
  maxQueued: number;
  maxQueuedBytes: number;
}

export interface IngressStats {
  queued: number;
  inFlight: number;
  sessions: number;
  pendingGates: number;
  acked: number;
  fastPath: number;
  gates: number;
  dropped: number;
  deadlineFallbacks: number;
  stuckReleased: number;
}

export type WorkerToMain =
  | { type: 'listening'; port: number }
  | { type: 'listen-failed'; code: string; message: string }
  | { type: 'track'; id: number; headers: WireHeaders; body: Uint8Array }
  | { type: 'gate'; id: number; headers: WireHeaders; body: Uint8Array }
  | { type: 'request'; id: number; method: string; url: string; headers: WireHeaders; body: Uint8Array | null; hold: boolean }
  | { type: 'abort'; id: number }
  | { type: 'stats'; stats: IngressStats }
  | { type: 'diagnostic'; where: string; message: string }
  | { type: 'closed' };

export type MainToWorker =
  | { type: 'result'; id: number; status: number; headers: Record<string, string>; body: Uint8Array }
  | { type: 'gate-result'; id: number; output: unknown; cacheable: boolean; epoch: number }
  | { type: 'policy'; epoch: number; locksPresent: boolean }
  | { type: 'close' };
