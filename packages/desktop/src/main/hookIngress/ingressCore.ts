/**
 * §3.7 「훅 입구는 워커 스레드에서」 — 입구 워커의 순수 판단부(소켓·스레드 없음, 시험 대상).
 * 세션별 공정 줄 · 관할 밖 세션의 "비켜 선다" 답 재사용 · 훅 본문 봉투 읽기.
 */

export type IngressHeaders = Record<string, string | string[] | undefined>;

export function headerValue(headers: IngressHeaders, name: string): string | undefined {
  const v = headers[name];
  const s = Array.isArray(v) ? v[0] : v;
  // 풀리지 않은 `$VAR` 는 빈 문자열로 온다 — "없음"으로 읽는다.
  return typeof s === 'string' && s.trim() !== '' ? s.trim() : undefined;
}

export interface HookEnvelope {
  sessionId: string;
  event: string;
  payload: Record<string, unknown>;
}

/** 훅 본문에서 세션·이벤트만 읽는다. 못 읽으면 null — 그 요청은 줄을 거치지 않고 메인의 답(400 등)을 그대로 받는다. */
export function readHookEnvelope(body: Uint8Array | undefined): HookEnvelope | null {
  if (!body || body.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(Buffer.from(body.buffer, body.byteOffset, body.byteLength).toString('utf8'));
  } catch {
    return null;
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
  const payload = parsed as Record<string, unknown>;
  const sessionId = payload['session_id'];
  const event = payload['hook_event_name'];
  if (typeof sessionId !== 'string' || sessionId === '' || typeof event !== 'string' || event === '') return null;
  return { sessionId, event, payload };
}

/**
 * 빠른 길 후보 — 메인이 그 세션에 낸 "비켜 선다" 답이 이 호출에도 그대로 맞는 경우만.
 * 우리가 띄운 세션(부모 버블·sub id)은 설정·승인 카드가 걸리고, AskUserQuestion 은 카드 경로가 따로며, 코덱스 턴은 자물쇠 답이 다르다.
 */
export function isFastPathCandidate(headers: IngressHeaders, payload: Record<string, unknown>): boolean {
  if (payload['tool_name'] === 'AskUserQuestion') return false;
  if (typeof payload['turn_id'] === 'string' && payload['turn_id'] !== '') return false;
  if (headerValue(headers, 'x-vibisual-parent-agent-id') || headerValue(headers, 'x-vibisual-subagent-id')) return false;
  const bodySub = payload['_vibisualSubAgentId'];
  if (typeof bodySub === 'string' && bodySub.trim() !== '') return false;
  return true;
}

export interface HookPolicy {
  epoch: number;
  locksPresent: boolean;
}

/**
 * 관할 밖 세션의 "비켜 선다" 답 재사용. 메인이 정책 판본·자물쇠 유무를 밀어 주기 전에는 쓰지 않는다(첫 값은 자물쇠 있음).
 * 판본이 바뀌거나 TTL 이 지나면 다시 메인에 묻는다 — 판본이 못 잡는 드문 전환(세션이 커스텀 버블에 묶임)도 TTL 안에 바로잡힌다.
 */
export class VerdictCache {
  private policy: HookPolicy = { epoch: -1, locksPresent: true };
  private readonly entries = new Map<string, { epoch: number; expiresAt: number }>();

  constructor(private readonly ttlMs: number, private readonly maxEntries = 5000) {}

  setPolicy(policy: HookPolicy): void {
    if (policy.epoch !== this.policy.epoch) this.entries.clear();
    this.policy = { epoch: policy.epoch, locksPresent: policy.locksPresent };
  }

  getPolicy(): HookPolicy { return this.policy; }

  remember(sessionId: string, epoch: number, now: number): void {
    if (epoch !== this.policy.epoch) return;
    if (this.entries.size >= this.maxEntries) this.prune(now);
    if (this.entries.size >= this.maxEntries) {
      const oldest = this.entries.keys().next().value;
      if (oldest !== undefined) this.entries.delete(oldest);
    }
    this.entries.delete(sessionId);
    this.entries.set(sessionId, { epoch, expiresAt: now + this.ttlMs });
  }

  canPass(sessionId: string, now: number): boolean {
    if (this.policy.locksPresent) return false;
    const entry = this.entries.get(sessionId);
    if (!entry) return false;
    if (entry.epoch !== this.policy.epoch || now >= entry.expiresAt) {
      this.entries.delete(sessionId);
      return false;
    }
    return true;
  }

  prune(now: number): void {
    for (const [key, entry] of this.entries) {
      if (now >= entry.expiresAt || entry.epoch !== this.policy.epoch) this.entries.delete(key);
    }
  }

  get size(): number { return this.entries.size; }
}

/**
 * 줄의 한 칸. `track` 은 같은 세션의 다음 칸을 막는다(서버가 이벤트를 순서대로 보게). `gate` 는 앞 칸들이 나간 뒤 바로 나가고
 * 다음 칸을 막지 않는다 — 승인 대기는 사람을 기다리므로 줄을 붙잡으면 안 된다.
 */
export interface QueueItem<T> {
  kind: 'track' | 'gate';
  /** 답을 기다리는 사람이 있다(프롬프트 주입·Stop 되돌림) — 세션 사이 순서에서 먼저 뽑는다. */
  interactive: boolean;
  bytes: number;
  value: T;
}

export interface Dispatch<T> {
  session: string;
  item: QueueItem<T>;
}

/**
 * 세션별 공정 줄 — 세션 안은 도착 순서, 세션 사이는 돌아가며(답을 기다리는 칸이 머리인 세션이 먼저), 메인에 동시에 맡긴 `track` 은
 * `maxInFlight` 까지. 메인이 멈춘 동안 쌓인 것을 한꺼번에 밀어 넣지 않아 그 사이 IPC·화면 일이 끼어들 틈이 생긴다.
 */
export class FairQueue<T> {
  private readonly lanes = new Map<string, { items: QueueItem<T>[]; busy: boolean }>();
  private order: string[] = [];
  /** `order` 에 이미 있는 세션 — 비워져 지운 칸이 정리 전에 다시 들어와도 두 번 넣지 않는다(겹치면 `order` 가 이벤트마다 자란다). */
  private readonly ordered = new Set<string>();
  private cursor = 0;
  private inFlightCount = 0;
  private queuedCount = 0;
  private queuedBytes = 0;

  constructor(private readonly opts: { maxInFlight: number; maxQueued: number; maxQueuedBytes: number }) {}

  /** 상한을 넘으면 false — 호출자가 버린 것으로 센다. */
  push(session: string, item: QueueItem<T>): boolean {
    if (this.queuedCount >= this.opts.maxQueued || this.queuedBytes + item.bytes > this.opts.maxQueuedBytes) return false;
    let lane = this.lanes.get(session);
    if (!lane) {
      lane = { items: [], busy: false };
      this.lanes.set(session, lane);
      if (!this.ordered.has(session)) {
        this.ordered.add(session);
        this.order.push(session);
      }
    }
    lane.items.push(item);
    this.queuedCount += 1;
    this.queuedBytes += item.bytes;
    return true;
  }

  /** 아직 나가지 않은 칸을 걷는다(끊긴 승인 대기). 걷었으면 true. */
  remove(session: string, predicate: (value: T) => boolean): boolean {
    const lane = this.lanes.get(session);
    if (!lane) return false;
    const idx = lane.items.findIndex((it) => predicate(it.value));
    if (idx < 0) return false;
    const [removed] = lane.items.splice(idx, 1);
    if (removed) {
      this.queuedCount -= 1;
      this.queuedBytes -= removed.bytes;
    }
    this.dropLaneIfIdle(session);
    return true;
  }

  /** 지금 내보낼 수 있는 칸들. 내보낸 `track` 은 `complete(session)` 전까지 그 세션을 막는다. */
  takeReady(): Dispatch<T>[] {
    const out: Dispatch<T>[] = [];
    let progressed = true;
    while (progressed) {
      progressed = false;
      // 답을 기다리는 칸이 머리인 세션부터, 그다음 돌아가며 한 칸씩.
      for (const interactiveOnly of [true, false]) {
        const n = this.order.length;
        // 한 바퀴의 출발점은 고정한다 — 도는 중에 움직인 cursor 로 세면 바로 다음 세션을 건너뛴다.
        const start = this.cursor;
        for (let step = 0; step < n; step += 1) {
          const idx = (start + step) % n;
          const session = this.order[idx];
          if (session === undefined) continue;
          const lane = this.lanes.get(session);
          if (!lane || lane.busy || lane.items.length === 0) continue;
          const head = lane.items[0]!;
          if (interactiveOnly && !head.interactive && head.kind !== 'gate') continue;
          if (head.kind === 'gate') {
            lane.items.shift();
            this.queuedCount -= 1;
            this.queuedBytes -= head.bytes;
            out.push({ session, item: head });
            this.dropLaneIfIdle(session);
            progressed = true;
            continue;
          }
          if (this.inFlightCount >= this.opts.maxInFlight) continue;
          lane.items.shift();
          this.queuedCount -= 1;
          this.queuedBytes -= head.bytes;
          lane.busy = true;
          this.inFlightCount += 1;
          out.push({ session, item: head });
          this.cursor = (idx + 1) % Math.max(1, n);
          progressed = true;
        }
      }
      this.compact();
    }
    return out;
  }

  /** 내보낸 `track` 이 끝났다(답이 왔거나 기한을 넘겨 놓아줬다). */
  complete(session: string): void {
    const lane = this.lanes.get(session);
    if (!lane || !lane.busy) return;
    lane.busy = false;
    this.inFlightCount = Math.max(0, this.inFlightCount - 1);
    this.dropLaneIfIdle(session);
  }

  get queued(): number { return this.queuedCount; }
  get inFlight(): number { return this.inFlightCount; }
  get sessions(): number { return this.lanes.size; }

  private dropLaneIfIdle(session: string): void {
    const lane = this.lanes.get(session);
    if (lane && !lane.busy && lane.items.length === 0) this.lanes.delete(session);
  }

  private compact(): void {
    if (this.order.length === this.lanes.size) return;
    const before = this.order[this.cursor % Math.max(1, this.order.length)];
    this.order = this.order.filter((s) => this.lanes.has(s));
    this.ordered.clear();
    for (const s of this.order) this.ordered.add(s);
    const at = before === undefined ? -1 : this.order.indexOf(before);
    this.cursor = at >= 0 ? at : 0;
  }
}
