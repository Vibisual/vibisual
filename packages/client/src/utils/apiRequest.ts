/** 서버가 요청을 받지 않은 이유 — `common.requestFailed.<이유>` 문구와 이름이 같다. */
export type RequestFailReason = 'offline' | 'forbidden' | 'missing' | 'conflict' | 'tooLarge' | 'invalid' | 'failed';

export interface RequestFailure {
  ok: false;
  /** 응답 코드. 서버에 닿지 못했으면 0. */
  status: number;
  reason: RequestFailReason;
  /** 서버가 적은 원문 — 번역되지 않은 말이라 화면에 그대로 띄우지 않는다. */
  detail?: string;
}

export type RequestResult<T = unknown> = { ok: true; data: T } | RequestFailure;

/** 응답 코드 → 이유. */
export function requestFailReason(status: number): RequestFailReason {
  if (status === 0) return 'offline';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'missing';
  if (status === 409) return 'conflict';
  if (status === 413) return 'tooLarge';
  if (status === 400 || status === 422) return 'invalid';
  return 'failed';
}

/** 던지지 않는 요청 — 거절·끊김을 값으로 돌려줘 부른 쪽이 성공과 구별하게 한다. `body` 는 JSON 으로 싣는다. */
export async function requestJson<T = unknown>(url: string, method: string, body?: unknown): Promise<RequestResult<T>> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    });
  } catch {
    return { ok: false, status: 0, reason: 'offline' };
  }
  // 본문 없는 204 나 JSON 이 아닌 오류 화면도 응답 코드로 판정이 끝난다.
  const data: unknown = await res.json().catch(() => undefined);
  if (res.ok) return { ok: true, data: data as T };
  const detail = (data as { error?: unknown } | undefined)?.error;
  return {
    ok: false,
    status: res.status,
    reason: requestFailReason(res.status),
    ...(typeof detail === 'string' ? { detail } : {}),
  };
}
