import { EXTERNAL_BLOCKED_ERROR } from '@vibisual/shared';
import { notifyRequestFailed, type FailureNoticeOptions } from './appNotices.js';

/**
 * §9 「누른 일이 안 되면 말한다」 — 바꾸는 요청의 한 길. 실패는 던지지 않고 이유를 값으로 돌려준다. 부르는 쪽이 실패를 어떻게 보일지 이름으로 고른다:
 * `requestNotify`(알림) · `requestJson`(그 자리에 표시) · `requestQuiet`(조용히 — 부르는 자리의 주석에 이유를 적는다).
 */

/** 서버가 요청을 받지 않은 이유 — `common.requestFailed.<이유>` 문구와 이름이 같다. */
export type RequestFailReason = 'offline' | 'external' | 'forbidden' | 'missing' | 'pinned' | 'conflict' | 'tooLarge' | 'invalid' | 'failed';

export interface RequestFailure {
  ok: false;
  /** 응답 코드. 서버에 닿지 못했으면 0. */
  status: number;
  reason: RequestFailReason;
  /** 서버가 적은 원문 — 번역되지 않은 말이라 화면에 그대로 띄우지 않는다. */
  detail?: string;
}

export type RequestResult<T = unknown> = { ok: true; data: T } | RequestFailure;

/** 응답 코드 → 이유. `error` 는 서버가 적은 코드 — 같은 403 이라도 집 밖이라 막힌 것은 읽기 전용과 할 일이 다르다. */
export function requestFailReason(status: number, error?: unknown): RequestFailReason {
  if (status === 0) return 'offline';
  if (status === 403 && error === EXTERNAL_BLOCKED_ERROR) return 'external';
  if (status === 401 || status === 403) return 'forbidden';
  if (status === 404 || status === 410) return 'missing';
  // 고정한 것은 지우기를 거절당한다 — "다른 곳에서 바뀌었다"로 읽히면 새로고침만 되풀이하게 된다.
  if (status === 409 && typeof error === 'string' && /preserve/.test(error)) return 'pinned';
  if (status === 409) return 'conflict';
  if (status === 413) return 'tooLarge';
  if (status === 400 || status === 422) return 'invalid';
  return 'failed';
}

function failureOf(status: number, body: unknown): RequestFailure {
  const said = body as { error?: unknown; message?: unknown } | null | undefined;
  const detail = said?.error ?? said?.message;
  return { ok: false, status, reason: requestFailReason(status, said?.error), ...(typeof detail === 'string' ? { detail } : {}) };
}

/** 본문 없는 204 나 JSON 이 아닌 오류 화면도 응답 코드로 판정이 끝난다 — 못 읽은 본문은 없는 것이다. */
async function readBody(res: Response): Promise<unknown> {
  try {
    return await res.json();
  } catch {
    return undefined;
  }
}

/** 응답을 직접 읽는 자리에서 거절 이유를 얻는다. `null` 은 응답 자체가 없던 것(끊김). 본문을 읽어 버리므로 실패로 판정한 뒤에 부른다. */
export async function readRequestFailure(res: Response | null): Promise<RequestFailure> {
  if (!res) return { ok: false, status: 0, reason: 'offline' };
  return failureOf(res.status, await readBody(res));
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
  const data = await readBody(res);
  if (res.ok) return { ok: true, data: data as T };
  return failureOf(res.status, data);
}

/** 사람이 눌러서 한 일 — 실패하면 앱 알림으로 이유를 말하고, 부른 쪽에도 같은 값을 돌려준다. */
export async function requestNotify<T = unknown>(url: string, method: string, body?: unknown, notice?: FailureNoticeOptions): Promise<RequestResult<T>> {
  const result = await requestJson<T>(url, method, body);
  if (!result.ok) notifyRequestFailed(result, `${method} ${url}`, notice);
  return result;
}

/** 실패해도 사람에게 알리지 않는 요청. 부르는 자리의 주석에 "조용히" 와 그 이유를 적는다(`requestContract.test.ts` 가 본다). */
export function requestQuiet<T = unknown>(url: string, method: string, body?: unknown): Promise<RequestResult<T>> {
  return requestJson<T>(url, method, body);
}
