import { useEffect, useMemo, useState } from 'react';
import { createNoticeQueue, useNotices } from '../../utils/noticeQueue.js';
import { classifyStudioError, type StudioErrorKind } from './studioErrors.js';

/**
 * §5.13 (V) 37-1 — 스튜디오 알림. 오류는 사람이 읽는 말 한 줄 + [자세히](원문은 접어 둔다), 성공은 잠깐 떴다 사라진다.
 * 같은 말이 연달아 오면 한 장으로 접는다(폴링이 같은 오류를 되풀이해도 쌓이지 않게). 목록은 앱 공용 알림과 한 벌이다(`noticeQueue.ts`).
 */
export type StudioToast =
  | { readonly id: number; readonly tone: 'error'; readonly kind: StudioErrorKind; readonly detail: string; readonly code?: string }
  | { readonly id: number; readonly tone: 'success' | 'info'; readonly key: string; readonly values?: Readonly<Record<string, string | number>> };

/** 성공·안내 알림이 떠 있는 시간(ms). */
const TOAST_SUCCESS_MS = 2400;
/** 한꺼번에 보이는 알림 상한. */
const TOAST_MAX = 3;

type ToastValues = Readonly<Record<string, string | number>>;

export interface StudioToasts {
  readonly toasts: readonly StudioToast[];
  readonly error: (err: unknown) => void;
  readonly success: (key: string, values?: ToastValues) => void;
  readonly info: (key: string, values?: ToastValues) => void;
  readonly dismiss: (id: number) => void;
}

export function useStudioToasts(): StudioToasts {
  const [queue] = useState(() => createNoticeQueue<StudioToast>(TOAST_MAX));
  const toasts = useNotices(queue);
  useEffect(() => () => queue.dispose(), [queue]);

  const actions = useMemo(() => {
    const say = (tone: 'success' | 'info') => (key: string, values?: ToastValues): void => {
      queue.push({ tone, key, ...(values ? { values } : {}) } as Omit<StudioToast, 'id'>, TOAST_SUCCESS_MS);
    };
    return {
      error: (err: unknown): void => {
        const e = classifyStudioError(err);
        queue.push({ tone: 'error', kind: e.kind, detail: e.detail, ...(e.code ? { code: e.code } : {}) } as Omit<StudioToast, 'id'>);
      },
      success: say('success'),
      info: say('info'),
      dismiss: queue.dismiss,
    };
  }, [queue]);
  return { toasts, ...actions };
}
