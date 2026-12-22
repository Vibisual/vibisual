import type { TFunction } from 'i18next';

/** 녹화기(`useCaptureRecorder`)·프레임 첨부(`useCapturePlaytestAttach`)가 남기는 사유 코드의 문구. */
const REASON_KEYS: Readonly<Record<string, string>> = {
  unsupported: 'ide.verify.demo.error.unsupported',
  noStream: 'ide.verify.demo.error.noStream',
  recorderError: 'ide.verify.demo.error.recorderError',
  emptyClip: 'ide.verify.demo.error.emptyClip',
  noFrames: 'ide.verify.demo.error.noFrames',
  agentNotFound: 'common.requestFailed.missing',
  failed: 'common.requestFailed.failed',
};

/** 표에 없는 값은 브라우저나 서버가 준 문장이라 그대로 보인다. */
export function captureErrorText(t: TFunction, reason: string): string {
  const key = Object.hasOwn(REASON_KEYS, reason) ? REASON_KEYS[reason] : undefined;
  return key ? t(key) : reason;
}
