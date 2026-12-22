import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createHash, timingSafeEqual } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import { HOOK_GATE_HANDLED, HOOK_GATE_HEADER, HOOK_GATE_PRE_TOOL_USE } from '../../../../../hooks/lib/hookGate.mjs';
import { LoopbackBodyBudget, readLoopbackBody } from '../loopbackBodyCore';
import { isHoldPath } from '../injectDisconnect';
import { INGRESS_NOT_FOUND_TEXT, isIngressPathAllowed } from './ingressRoutes';
import { FairQueue, VerdictCache, headerValue, isFastPathCandidate, readHookEnvelope, type HookEnvelope } from './ingressCore';
import type { IngressStats, IngressWorkerConfig, MainToWorker, WireHeaders, WorkerToMain } from './protocol';

export interface IngressChannel {
  post(msg: WorkerToMain): void;
  onMessage(handler: (msg: MainToWorker) => void): void;
}

interface Waiter {
  res: ServerResponse;
  responded: boolean;
  timer: ReturnType<typeof setTimeout> | null;
}

type QueuedValue =
  | { kind: 'track'; id: number; headers: WireHeaders; body: Uint8Array; waiter: Waiter | null }
  | { kind: 'gate'; id: number; headers: WireHeaders; body: Uint8Array };

interface PendingGate {
  session: string;
  res: ServerResponse;
  trackingHeaders: WireHeaders;
  body: Uint8Array;
  candidate: boolean;
  dispatched: boolean;
}

const CONTINUE_JSON = '{"continue":true}';
const JSON_TYPE = 'application/json; charset=utf-8';

function wireHeaders(headers: IncomingMessage['headers']): WireHeaders {
  const out: WireHeaders = {};
  for (const [k, v] of Object.entries(headers)) if (v !== undefined) out[k] = v;
  return out;
}

function withoutGateHeader(headers: WireHeaders): WireHeaders {
  const { [HOOK_GATE_HEADER]: _gate, ...rest } = headers;
  return rest;
}

/**
 * §3.7 「훅 입구는 워커 스레드에서」 — loopback 리스너 본체. 워커 스레드에서 돌고(같은 프로세스), 메인과는 `channel` 로만 말한다.
 * 메인이 멈춰도 CLI 를 붙잡지 않는 일만 여기서 한다: 추적 선응답 · 세션별 공정 줄 · 관할 밖 세션의 "비켜 선다" 답 재사용.
 * 판정·상태는 전부 메인에 있다 — 여기서 스스로 내는 답은 선응답과 메인이 직전에 낸 답의 재사용뿐이다.
 */
export function createIngressServer(config: IngressWorkerConfig, channel: IngressChannel, now: () => number = Date.now) {
  const budget = new LoopbackBodyBudget(config.limits);
  const queue = new FairQueue<QueuedValue>({
    maxInFlight: config.maxInFlight,
    maxQueued: config.maxQueued,
    maxQueuedBytes: config.maxQueuedBytes,
  });
  const verdicts = new VerdictCache(config.verdictTtlMs);
  const tokenDigest = createHash('sha256').update(config.token).digest();
  const inFlightTracks = new Map<number, { session: string; waiter: Waiter | null; timer: ReturnType<typeof setTimeout> }>();
  const pendingGates = new Map<number, PendingGate>();
  const pendingRequests = new Map<number, ServerResponse>();
  const stats = { acked: 0, fastPath: 0, gates: 0, dropped: 0, deadlineFallbacks: 0, stuckReleased: 0 };
  let nextId = 1;
  let closing = false;
  let server: Server | null = null;

  const isValidToken = (incoming: string | string[] | undefined): boolean => {
    if (typeof incoming !== 'string') return false;
    // 걸리는 시간이 값에 따라 달라지면 안 된다 — 양쪽을 sha256 으로 접어 같은 길이로 비교한다(길이도 신호다).
    return timingSafeEqual(createHash('sha256').update(incoming).digest(), tokenDigest);
  };

  const writeRaw = (res: ServerResponse, status: number, headers: Record<string, string>, body: Uint8Array | string): void => {
    if (res.destroyed || res.writableEnded) return;
    try {
      res.statusCode = status;
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      res.end(body);
    } catch { /* 바깥이 쓰는 사이 닫혔다 */ }
  };
  const writeContinue = (res: ServerResponse, gateHandled = false): void => {
    writeRaw(res, 200, gateHandled ? { 'content-type': JSON_TYPE, [HOOK_GATE_HEADER]: HOOK_GATE_HANDLED } : { 'content-type': JSON_TYPE }, CONTINUE_JSON);
  };
  const answerWaiter = (waiter: Waiter, write: () => void): void => {
    if (waiter.responded) return;
    waiter.responded = true;
    if (waiter.timer) clearTimeout(waiter.timer);
    write();
  };

  const pump = (): void => {
    for (const { session, item } of queue.takeReady()) {
      const value = item.value;
      if (value.kind === 'gate') {
        const gate = pendingGates.get(value.id);
        if (!gate) continue;
        gate.dispatched = true;
        channel.post({ type: 'gate', id: value.id, headers: value.headers, body: value.body });
        continue;
      }
      const timer = setTimeout(() => releaseTrack(value.id, true), config.trackTimeoutMs);
      timer.unref?.();
      inFlightTracks.set(value.id, { session, waiter: value.waiter, timer });
      channel.post({ type: 'track', id: value.id, headers: value.headers, body: value.body });
    }
  };

  /** 메인이 답했거나(정상) 기한 안에 끝내 답하지 않았다(stuck) — 그 세션의 다음 칸을 푼다. */
  const releaseTrack = (id: number, stuck: boolean): { waiter: Waiter | null } | null => {
    const entry = inFlightTracks.get(id);
    if (!entry) return null;
    inFlightTracks.delete(id);
    clearTimeout(entry.timer);
    if (stuck) {
      stats.stuckReleased += 1;
      if (entry.waiter) answerWaiter(entry.waiter, () => writeContinue(entry.waiter!.res));
    }
    queue.complete(entry.session);
    pump();
    return { waiter: entry.waiter };
  };

  const enqueueTrack = (session: string, headers: WireHeaders, body: Uint8Array, waiter: Waiter | null): void => {
    const id = nextId++;
    const accepted = queue.push(session, {
      kind: 'track',
      interactive: waiter !== null,
      bytes: body.byteLength,
      value: { kind: 'track', id, headers, body, waiter },
    });
    if (!accepted) {
      // 메인이 오래 멈춰 줄이 찼다 — 그 이벤트는 버리되 CLI 는 붙잡지 않는다.
      stats.dropped += 1;
      if (waiter) answerWaiter(waiter, () => writeContinue(waiter.res));
      return;
    }
    pump();
  };

  /** UserPromptSubmit·Stop — 메인의 진짜 답(주입·되돌림)을 기한까지 기다리고, 넘으면 통과로 답한다(이벤트는 줄에 남는다). */
  const trackWithDeadline = (env: HookEnvelope, res: ServerResponse, headers: WireHeaders, body: Uint8Array, deadlineMs: number): void => {
    const waiter: Waiter = { res, responded: false, timer: null };
    waiter.timer = setTimeout(() => {
      if (waiter.responded) return;
      stats.deadlineFallbacks += 1;
      answerWaiter(waiter, () => writeContinue(res));
    }, deadlineMs);
    waiter.timer.unref?.();
    enqueueTrack(env.sessionId, headers, body, waiter);
  };

  const handleGate = (env: HookEnvelope, res: ServerResponse, headers: WireHeaders, body: Uint8Array): void => {
    stats.gates += 1;
    const trackingHeaders = withoutGateHeader(headers);
    const candidate = isFastPathCandidate(headers, env.payload);
    if (candidate && verdicts.canPass(env.sessionId, now())) {
      stats.fastPath += 1;
      // 판정 → 추적 순서는 종전과 같다. 줄에 먼저 세우므로 같은 세션의 PostToolUse 보다 늘 앞선다.
      enqueueTrack(env.sessionId, trackingHeaders, body, null);
      writeContinue(res, true);
      return;
    }
    const id = nextId++;
    const gate: PendingGate = { session: env.sessionId, res, trackingHeaders, body, candidate, dispatched: false };
    pendingGates.set(id, gate);
    // 같은 세션의 앞선 이벤트가 메인에 나간 뒤에 묻는다 — 서버가 그 세션의 앞 상태(버블 등)를 본 뒤 판정하게.
    const accepted = queue.push(env.sessionId, { kind: 'gate', interactive: true, bytes: 0, value: { kind: 'gate', id, headers, body } });
    if (!accepted) {
      pendingGates.delete(id);
      stats.dropped += 1;
      writeContinue(res, true);
      return;
    }
    res.once('close', () => {
      if (!pendingGates.has(id)) return;
      pendingGates.delete(id);
      // CLI 가 끊겼다(Esc 등) — 메인의 승인 카드 대기도 걷는다. 아직 안 나갔으면 줄에서 뺀다.
      if (gate.dispatched) channel.post({ type: 'abort', id });
      else queue.remove(gate.session, (v) => v.kind === 'gate' && v.id === id);
    });
    pump();
  };

  const forwardRequest = (req: IncomingMessage, res: ServerResponse, path: string, headers: WireHeaders, body: Uint8Array | undefined): void => {
    const id = nextId++;
    const hold = isHoldPath(path);
    pendingRequests.set(id, res);
    res.once('close', () => {
      if (!pendingRequests.has(id)) return;
      pendingRequests.delete(id);
      if (hold && !res.writableFinished) channel.post({ type: 'abort', id });
    });
    channel.post({ type: 'request', id, method: req.method ?? 'GET', url: req.url ?? path, headers, body: body ?? null, hold });
  };

  const handleRequest = (req: IncomingMessage, res: ServerResponse): void => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (closing || !isIngressPathAllowed(req.method, path)) {
      res.statusCode = 404;
      res.end(INGRESS_NOT_FOUND_TEXT);
      req.resume();
      return;
    }
    if (path !== '/health' && !isValidToken(req.headers['x-vibisual-hook-token'])) {
      res.statusCode = 401;
      res.end('Unauthorized');
      req.resume();
      return;
    }
    void readLoopbackBody(req, res, budget).then((lease) => {
      if (!lease) return;
      try {
        if (res.destroyed || res.writableEnded) return;
        const headers = wireHeaders(req.headers);
        const body = lease.payload;
        if (path === '/api/hook-event' && req.method === 'POST') {
          const env = readHookEnvelope(body);
          if (env && body) {
            const isGate = headerValue(headers, HOOK_GATE_HEADER) === HOOK_GATE_PRE_TOOL_USE && env.event === 'PreToolUse';
            // §4 — 사용량 probe 세션은 서버가 첫 줄에서 버린다. 줄도 메인도 거치지 않는다.
            if (headerValue(headers, 'x-vibisual-usage-probe') === '1') { writeContinue(res, isGate); return; }
            if (isGate) { handleGate(env, res, headers, body); return; }
            if (env.event === 'UserPromptSubmit') { trackWithDeadline(env, res, headers, body, config.promptDeadlineMs); return; }
            if (env.event === 'Stop') { trackWithDeadline(env, res, headers, body, config.stopDeadlineMs); return; }
            stats.acked += 1;
            writeContinue(res);
            enqueueTrack(env.sessionId, withoutGateHeader(headers), body, null);
            return;
          }
        }
        forwardRequest(req, res, path, headers, body);
      } catch (error) {
        channel.post({ type: 'diagnostic', where: 'hook-ingress', message: error instanceof Error ? error.message : String(error) });
        writeRaw(res, 500, {}, 'Hook dispatch failed');
      } finally {
        lease.release();
      }
    });
  };

  channel.onMessage((msg) => {
    try {
      if (msg.type === 'result') {
        const request = pendingRequests.get(msg.id);
        if (request) {
          pendingRequests.delete(msg.id);
          writeRaw(request, msg.status, msg.headers, msg.body);
          return;
        }
        const released = releaseTrack(msg.id, false);
        const waiter = released?.waiter;
        if (waiter) answerWaiter(waiter, () => writeRaw(waiter.res, msg.status, msg.headers, msg.body));
        return;
      }
      if (msg.type === 'gate-result') {
        const gate = pendingGates.get(msg.id);
        if (!gate) return;
        pendingGates.delete(msg.id);
        if (msg.cacheable && gate.candidate) verdicts.remember(gate.session, msg.epoch, now());
        enqueueTrack(gate.session, gate.trackingHeaders, gate.body, null);
        writeRaw(gate.res, 200, { 'content-type': JSON_TYPE, [HOOK_GATE_HEADER]: HOOK_GATE_HANDLED }, JSON.stringify(msg.output ?? { continue: true }));
        return;
      }
      if (msg.type === 'policy') {
        verdicts.setPolicy({ epoch: msg.epoch, locksPresent: msg.locksPresent });
        return;
      }
      if (msg.type === 'close') {
        void close().then(() => channel.post({ type: 'closed' }));
      }
    } catch (error) {
      channel.post({ type: 'diagnostic', where: 'hook-ingress-message', message: error instanceof Error ? error.message : String(error) });
    }
  });

  const snapshotStats = (): IngressStats => ({
    queued: queue.queued,
    inFlight: queue.inFlight,
    sessions: queue.sessions,
    pendingGates: pendingGates.size,
    ...stats,
  });
  let lastStats = '';
  const statsTimer = setInterval(() => {
    verdicts.prune(now());
    const s = snapshotStats();
    const key = JSON.stringify(s);
    if (key === lastStats) return;
    lastStats = key;
    channel.post({ type: 'stats', stats: s });
  }, 1000);
  statsTimer.unref?.();

  /** 선호 포트를 먼저 시도하고, 점유됐으면 동적 포트로(종전 리스너와 같은 규칙). */
  const listen = (preferredPort: number): Promise<number> => new Promise((resolve, reject) => {
    const srv = createServer(handleRequest);
    server = srv;
    let triedFallback = false;
    const onError = (err: NodeJS.ErrnoException): void => {
      if (!triedFallback && preferredPort > 0) {
        triedFallback = true;
        srv.listen(0, '127.0.0.1');
        return;
      }
      reject(err);
    };
    srv.on('error', onError);
    srv.listen(preferredPort > 0 ? preferredPort : 0, '127.0.0.1', () => {
      srv.removeListener('error', onError);
      srv.on('error', (error) => channel.post({ type: 'diagnostic', where: 'hook-listener', message: error.message }));
      resolve((srv.address() as AddressInfo).port);
    });
  });

  const close = (): Promise<void> => new Promise((resolve) => {
    closing = true;
    clearInterval(statsTimer);
    // 남은 대기자는 통과로 답한다 — 앱이 꺼지는 동안 CLI 를 붙잡지 않게.
    for (const gate of pendingGates.values()) writeContinue(gate.res, true);
    pendingGates.clear();
    for (const entry of inFlightTracks.values()) {
      clearTimeout(entry.timer);
      if (entry.waiter) answerWaiter(entry.waiter, () => writeContinue(entry.waiter!.res));
    }
    inFlightTracks.clear();
    const srv = server;
    if (!srv) { resolve(); return; }
    srv.close(() => resolve());
    // 방금 쓴 통과 답이 나갈 틈을 준 뒤 남은 연결(keep-alive·메인 답을 기다리던 요청)을 끊는다 — 물고 있으면 종료가 밀린다.
    setTimeout(() => {
      try { srv.closeAllConnections?.(); } catch { /* 이미 닫힘 */ }
    }, 100);
  });

  return { listen, close, stats: snapshotStats };
}
