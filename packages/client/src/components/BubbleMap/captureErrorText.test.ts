import { describe, expect, it } from 'vitest';
import type { TFunction } from 'i18next';

import en from '../../i18n/locales/en.json';
import { captureErrorText } from './captureErrorText.js';

const t = ((key: string): string => (
  key.split('.').reduce<unknown>((node, part) => (node as Record<string, unknown> | undefined)?.[part], en) as string ?? key
)) as unknown as TFunction;

/** 두 훅이 `setError('…')`·`new Error('…')` 로 남기는 코드 전부. */
const sources = import.meta.glob<string>(
  ['../../hooks/useCaptureRecorder.ts', '../../hooks/useCapturePlaytestAttach.ts'],
  { query: '?raw', import: 'default', eager: true },
);

describe('captureErrorText — 녹화·첨부 실패 사유', () => {
  it('훅이 남기는 코드는 하나도 이름 그대로 화면에 나오지 않는다', () => {
    const codes = Object.values(sources).flatMap((source) => (
      [...source.matchAll(/(?:setError|new Error)\('([^']+)'\)|\.message : '([^']+)'/g)].map((m) => m[1] ?? m[2]!)
    ));
    expect(codes).toEqual(expect.arrayContaining(['unsupported', 'noStream', 'recorderError', 'emptyClip', 'noFrames', 'agentNotFound', 'failed']));
    for (const code of codes) expect(captureErrorText(t, code), code).toMatch(/^[A-Z].+\.$/);
  });

  it('브라우저나 서버가 준 문장은 그대로 보인다', () => {
    expect(captureErrorText(t, 'HTTP 413')).toBe('HTTP 413');
    expect(captureErrorText(t, 'toString')).toBe('toString');
  });
});
