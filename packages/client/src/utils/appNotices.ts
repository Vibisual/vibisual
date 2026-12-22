import type { RequestFailReason, RequestFailure } from './apiRequest.js';
import { createNoticeQueue } from './noticeQueue.js';

/** §9 (C) — 앱 공용 알림. 창마다 하나씩 있고 `AppNoticeHost` 가 그린다. 문구는 번역 키로 들고 있어 언어를 바꾸면 함께 바뀐다. */
export interface AppNotice {
  readonly id: number;
  readonly tone: 'error' | 'info';
  readonly key: string;
  readonly values?: Readonly<Record<string, string | number>>;
  /** [자세히] 안의 원문 — 서버 말은 번역되지 않아 겉에 세우지 않는다. */
  readonly detail?: string;
  /** 원문이 곧 답인 것(git 문장 등)은 펼친 채로 떠서 닫을 때까지 남는다. */
  readonly detailOpen?: boolean;
}

/** 한꺼번에 보이는 알림 상한과 떠 있는 시간(ms). */
const APP_NOTICE_MAX = 3;
const APP_NOTICE_MS = 8_000;
/** 한 장으로 접힌 알림이 [자세히]에 남기는 원문 수. */
const FOLDED_DETAILS_MAX = 5;

/** 겉에 보이는 말이 같으면 한 장 — 서버가 꺼진 채 여러 단추를 누르면 원문만 다르다. */
function foldNotice(shown: AppNotice, next: Omit<AppNotice, 'id'>): AppNotice | null {
  if (shown.tone !== next.tone || shown.key !== next.key || JSON.stringify(shown.values) !== JSON.stringify(next.values)) return null;
  if (shown.detail === next.detail) return shown;
  // 펼친 원문은 그 자체가 읽을 말이라 다르면 따로 세운다.
  if (shown.detailOpen || next.detailOpen) return null;
  const lines = [...(shown.detail?.split('\n\n') ?? []), ...(next.detail ? [next.detail] : [])];
  return { ...shown, detail: [...new Set(lines)].slice(-FOLDED_DETAILS_MAX).join('\n\n') };
}

export const appNotices = createNoticeQueue<AppNotice>(APP_NOTICE_MAX, foldNotice);

export function notifyError(key: string, options: Omit<AppNotice, 'id' | 'tone' | 'key'> = {}): void {
  appNotices.push({ tone: 'error', key, ...options }, options.detailOpen ? undefined : APP_NOTICE_MS);
}

export interface FailureNoticeOptions {
  /** 이유 대신 겉에 세울 문장. `{{reason}}` 자리가 있으면 이유가 들어간다. */
  readonly title?: string;
  /** 서버가 준 문장이 곧 답이다 — 펼친 채로 띄운다. */
  readonly showDetail?: boolean;
  /** 알리지 않을 응답 코드 — 그 거절이 누른 사람이 바라던 결과와 같을 때만 적는다. */
  readonly quietStatuses?: readonly number[];
  /** 공용 이유 문장이 이 일에는 틀린 말일 때 갈아 끼울 키. */
  readonly reasonKeys?: Partial<Record<RequestFailReason, string>>;
}

/** 지우려던 것이 이미 없다 — 바라던 결과라 말하지 않는다. */
export const ALREADY_GONE_IS_FINE: FailureNoticeOptions = { quietStatuses: [404] };
/** 파일·폴더 열기 — 막힌 까닭이 "읽기 전용"이 아니라 "연 프로젝트 밖"이다. */
export const OPENING: FailureNoticeOptions = { reasonKeys: { forbidden: 'common.requestFailed.openBlocked' } };

/** 거절된 요청을 알린다. `request` 는 `POST /api/x` 꼴 — [자세히]에만 적는다. */
export function notifyRequestFailed(failure: RequestFailure, request: string, options: FailureNoticeOptions = {}): void {
  // 집 밖이라 막힌 것은 `ExternalBlockedNotice` 가 이미 말했다.
  if (failure.reason === 'external' || options.quietStatuses?.includes(failure.status)) return;
  // 누른 일이 409 로 막히는 까닭은 대개 "이미 돌고 있다 · 상한이 찼다"다 — 편집 충돌 문구("다른 곳에서 바뀌었다")는 틀린 말이 된다.
  const reasonKey = options.reasonKeys?.[failure.reason] ?? `common.requestFailed.${failure.reason === 'conflict' ? 'refused' : failure.reason}`;
  const line = [request, failure.status === 0 ? '' : String(failure.status)].filter(Boolean).join(' · ');
  const said = options.showDetail && failure.detail ? failure.detail : [line, failure.detail].filter(Boolean).join('\n');
  const spokenFor = options.showDetail && !!failure.detail;
  // 원문이 까닭을 말하면 "처리하지 못했습니다"는 같은 말의 되풀이다.
  const reason: Readonly<Record<string, string>> = spokenFor && failure.reason === 'failed' ? { reason: '' } : { reasonKey };
  notifyError(options.title ?? reasonKey, {
    ...(options.title ? { values: reason } : {}),
    detail: said,
    ...(spokenFor ? { detailOpen: true } : {}),
  });
}
