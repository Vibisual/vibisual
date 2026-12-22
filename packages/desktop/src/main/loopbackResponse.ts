import type { ServerResponse } from 'node:http';

interface InjectedResponse {
  statusCode: number;
  headers: Record<string, string | string[] | number | undefined>;
  rawPayload: Buffer;
}

/** 바깥 응답으로 옮기는 헤더 — 메인 리스너와 훅 입구 워커가 같은 셋을 쓴다(두 벌이면 한쪽만 신선도 헤더를 잃는다). */
export const LOOPBACK_RESPONSE_HEADERS = ['content-type', 'cache-control', 'x-vibi3d-revision'] as const;

/** Preserve binary captures. `payload` is a decoded string and corrupts JPEG/PNG bytes. */
export function forwardLoopbackResponse(res: ServerResponse, injected: InjectedResponse): void {
  res.statusCode = injected.statusCode;
  for (const name of LOOPBACK_RESPONSE_HEADERS) {
    const value = injected.headers[name];
    if (value !== undefined) res.setHeader(name, value);
  }
  res.end(injected.rawPayload);
}
