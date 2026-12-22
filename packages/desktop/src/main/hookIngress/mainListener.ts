import { createServer, type Server as HttpServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { HOOK_GATE_HANDLED, HOOK_GATE_HEADER, HOOK_GATE_PRE_TOOL_USE } from '../../../../../hooks/lib/hookGate.mjs';
import { isHoldPath } from '../injectDisconnect';
import { LoopbackBodyBudget, readLoopbackBody } from '../loopbackBody';
import { forwardLoopbackResponse } from '../loopbackResponse';
import { composePreToolUseGate } from './gate';
import { headerValue, readHookEnvelope } from './ingressCore';
import { INGRESS_NOT_FOUND_TEXT, isIngressPathAllowed } from './ingressRoutes';
import { gateInjectFor, type Injector } from './injector';
import type { WireHeaders } from './protocol';

export interface MainListenerDeps {
  injector: Injector;
  isTokenValid(incoming: string | string[] | undefined): boolean;
  report(where: string, error: unknown): void;
}

function wireHeaders(headers: Record<string, string | string[] | undefined>): WireHeaders {
  const out: WireHeaders = {};
  for (const [k, v] of Object.entries(headers)) if (v !== undefined) out[k] = v;
  return out;
}

/**
 * §3.7 — 메인 스레드 loopback 리스너(입구 워커가 못 뜨거나 죽었을 때의 폴백 · 종전 동작 그대로).
 * 화이트리스트 밖은 404, `/health` 밖은 토큰 필수. 승인 게이트(`x-vibisual-hook-gate`)는 워커와 같이 판정 → 추적 순서로 묶는다.
 */
export async function startMainHookListener(deps: MainListenerDeps, preferredPort: number): Promise<HttpServer> {
  const bodyBudget = new LoopbackBodyBudget();
  const server = createServer((req, res) => {
    const path = (req.url ?? '').split('?')[0] ?? '';
    if (!isIngressPathAllowed(req.method, path)) {
      res.statusCode = 404;
      res.end(INGRESS_NOT_FOUND_TEXT);
      req.resume();
      return;
    }
    if (path !== '/health' && !deps.isTokenValid(req.headers['x-vibisual-hook-token'])) {
      res.statusCode = 401;
      res.end('Unauthorized');
      req.resume();
      return;
    }
    void readLoopbackBody(req, res, bodyBudget).then(async (body): Promise<void> => {
      if (!body) return;
      try {
        if (res.destroyed || res.writableEnded) return;
        const headers = wireHeaders(req.headers);
        const env = path === '/api/hook-event' && req.method === 'POST' ? readHookEnvelope(body.payload) : null;
        if (env && env.event === 'PreToolUse' && headerValue(headers, HOOK_GATE_HEADER) === HOOK_GATE_PRE_TOOL_USE) {
          const done = (json: unknown): void => {
            if (res.destroyed || res.writableEnded) return;
            res.statusCode = 200;
            res.setHeader('content-type', 'application/json; charset=utf-8');
            res.setHeader(HOOK_GATE_HEADER, HOOK_GATE_HANDLED);
            res.end(JSON.stringify(json));
          };
          if (headerValue(headers, 'x-vibisual-usage-probe') === '1') { done({ continue: true }); return; }
          const outcome = await composePreToolUseGate(env.payload, headers, gateInjectFor(deps.injector, headers, res));
          // CLI 가 끊겼으면 종전 handler.mjs 처럼 추적도 하지 않는다.
          if (res.destroyed || res.writableEnded) return;
          // 판정 → 추적. 응답을 쓰기 전에 세워 같은 세션의 PostToolUse 보다 앞서게 한다.
          const { [HOOK_GATE_HEADER]: _gate, ...trackingHeaders } = headers;
          void deps.injector({ method: 'POST', url: '/api/hook-event', headers: trackingHeaders, payload: body.payload })
            .catch((error: unknown) => deps.report('hook', error));
          done(outcome.output);
          return;
        }
        // §5.3 #10-2 · #12-1-B — 결과를 붙드는 dispatch·조회와 권한 카드 창구는 바깥 호출자가 끊기면 안쪽 응답도 끊는다.
        await deps.injector({
          method: req.method ?? 'GET',
          url: req.url ?? path,
          headers,
          payload: body.payload,
          outer: isHoldPath(path) ? res : undefined,
        }).then((injected) => {
          if (res.destroyed || res.writableEnded) return;
          forwardLoopbackResponse(res, injected);
        }).catch((err: unknown) => {
          // 바깥이 먼저 끊겨 안쪽을 끊은 경우 — 받을 쪽이 없다.
          if (res.writableEnded || res.destroyed) return;
          res.statusCode = 500;
          res.end(`hook dispatch failed: ${err instanceof Error ? err.message : String(err)}`);
        });
      } finally { body.release(); }
    }).catch((error: unknown) => {
      deps.report('hook', error);
      try {
        if (!res.destroyed && !res.writableEnded) { res.statusCode = 500; res.end('Hook dispatch failed'); }
      } catch { /* The response stream also owns asynchronous write errors. */ }
    });
  });
  // The temporary listen/fallback handler below is removed after startup; runtime errors still need an owner.
  server.on('error', (error) => { if (server.listening) deps.report('hook-listener', error); });
  // 저장된 선호 포트를 먼저 시도하고, 점유됐으면(EADDRINUSE 등) 동적 포트(:0)로 폴백한다.
  await new Promise<void>((resolve, reject) => {
    let triedFallback = false;
    const onError = (err: NodeJS.ErrnoException): void => {
      if (!triedFallback && preferredPort > 0) {
        triedFallback = true;
        console.warn(`[main] preferred hook port ${preferredPort} unavailable (${err.code ?? err.message}) — falling back to a dynamic port`);
        server.listen(0, '127.0.0.1');
        return;
      }
      reject(err);
    };
    server.on('error', onError);
    server.listen(preferredPort > 0 ? preferredPort : 0, '127.0.0.1', () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
  return server;
}

export function boundPort(server: HttpServer): number {
  return (server.address() as AddressInfo).port;
}
