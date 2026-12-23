import type { DispatchFunc, Response as InjectResponse } from 'light-my-request';
import type { Express } from 'express';
import { LOOPBACK_INGRESS_HEADER, LOOPBACK_INGRESS_VALUE } from '@vibisual/shared';
import { HOOK_GATE_HEADER } from '../../../../../hooks/lib/hookGate.mjs';
import { dispatchInProcess } from '../inProcessDispatch';
import { followOuterDisconnect, type InjectDispatch, type OuterResponseLike } from '../injectDisconnect';
import type { GateInject } from './gate';
import type { WireHeaders } from './protocol';

export interface InjectRequest {
  method: string;
  url: string;
  headers: WireHeaders;
  payload?: Buffer | string | undefined;
  /** 있으면 바깥 호출자가 끊길 때 안쪽 응답도 끊는다(hold 경로). */
  outer?: OuterResponseLike | undefined;
}

export type Injector = (req: InjectRequest) => Promise<InjectResponse>;

/**
 * §3.7 — loopback 유입을 in-process Express 로 다시 보낸다. 실제 IncomingMessage 를 Express 에 직접 먹이지 마라 —
 * light-my-request 가 `express.request` 프로토타입을 바꿔치기해 둔 상태라, 실제 req 가 Express 를 거치면 socket close 때
 * `req.destroy` 가 그쪽 것으로 풀려 크래시한다.
 */
export function createInjector(app: Express): Injector {
  const target = app as unknown as InjectDispatch;
  return (req) => {
    // §5.3 #12-1 — loopback 에서 왔다는 표식. 토큰 보유가 곧 사용자 의사가 아니라 서버가 이 표식으로 권한 축을 동결한다.
    //   같은 이름의 헤더가 와도 덮어쓴다(지우지 못하게).
    const headers: WireHeaders = { ...req.headers, [LOOPBACK_INGRESS_HEADER]: LOOPBACK_INGRESS_VALUE };
    const dispatchFn = (req.outer ? followOuterDisconnect(req.outer, target) : target) as unknown as DispatchFunc;
    return dispatchInProcess(dispatchFn, { method: req.method as 'GET', url: req.url, headers, payload: req.payload });
  };
}

/** 게이트가 부르는 창구용 헤더 — 원래 요청의 귀속·토큰은 두고, 본문이 바뀌므로 길이·전송 방식·게이트 표시는 뺀다. */
export function gateInjectHeaders(headers: WireHeaders): WireHeaders {
  const out: WireHeaders = {};
  for (const [k, v] of Object.entries(headers)) {
    if (k === 'content-length' || k === 'transfer-encoding' || k === HOOK_GATE_HEADER) continue;
    out[k] = v;
  }
  out['content-type'] = 'application/json';
  return out;
}

/** `composePreToolUseGate` 에 넘길 창구 호출 — 원래 요청 헤더로 in-process 창구를 부른다. */
export function gateInjectFor(injector: Injector, headers: WireHeaders, outer: OuterResponseLike | undefined): GateInject {
  const base = gateInjectHeaders(headers);
  return async (url, body, hold) => {
    const res = await injector({ method: 'POST', url, headers: base, payload: body, outer: hold ? outer : undefined });
    return { statusCode: res.statusCode, payload: res.payload };
  };
}
