// §5.3 #9-1 R축 · §5.26 (P) — 토큰 절약 폼이 교대 두 칸을 다루는 규칙. 두 칸은 기본값 표에 키가 없고(끈 사용자는 키가 없다) 프리셋이 건드리지 않는다.

import type { TokenSaverSettings } from '@vibisual/shared';
import { DEFAULT_TOKEN_SAVER_SETTINGS, SESSION_ROLLOVER_DEFAULT_MB } from '@vibisual/shared';

/** 칸에 보일 임계(MB) — 저장분에 없으면 기본값. */
export function rolloverMbOf(settings: Pick<TokenSaverSettings, 'sessionRolloverMB'>): number {
  return settings.sessionRolloverMB ?? SESSION_ROLLOVER_DEFAULT_MB;
}

/** 저장 안 한 변경이 있나 — 기본값 표의 키에 더해 교대 두 칸도 본다(표에 없어 빠지면 고쳐도 저장 단추가 안 켜진다). */
export function tokenSaverDirty(a: TokenSaverSettings, b: TokenSaverSettings): boolean {
  const keys = Object.keys(DEFAULT_TOKEN_SAVER_SETTINGS) as (keyof TokenSaverSettings)[];
  if (keys.some((k) => a[k] !== b[k])) return true;
  return (a.sessionRollover === true) !== (b.sessionRollover === true) || rolloverMbOf(a) !== rolloverMbOf(b);
}

/** 프리셋은 값을 채우되 교대 두 칸은 지금 값 그대로 둔다 — 프리셋 하나로 대화 구조가 바뀌면 안 된다(§5.26 (P)). */
export function applyTokenSaverPreset(current: TokenSaverSettings, preset: TokenSaverSettings): TokenSaverSettings {
  const next: TokenSaverSettings = { ...preset };
  delete next.sessionRollover;
  delete next.sessionRolloverMB;
  if (current.sessionRollover !== undefined) next.sessionRollover = current.sessionRollover;
  if (current.sessionRolloverMB !== undefined) next.sessionRolloverMB = current.sessionRolloverMB;
  return next;
}

/**
 * PUT 본문. 서버는 지금 값 위에 덮어쓰므로 끔은 `false` 로 명시해야 꺼진다(키를 빼면 켠 값이 남는다).
 * 임계는 칸을 만졌거나 저장분에 있을 때만 싣는다 — 안 만진 사용자의 저장본에 키가 새로 생기지 않게.
 */
export function tokenSaverPayload(settings: TokenSaverSettings): Record<string, unknown> {
  const { sessionRolloverMB, ...rest } = settings;
  return {
    ...rest,
    sessionRollover: settings.sessionRollover === true,
    ...(sessionRolloverMB !== undefined ? { sessionRolloverMB } : {}),
  };
}
