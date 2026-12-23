import type { AutoCompactScope, AutoCompactWindow, ClaudeAutoCompactState, SessionAutoCompact } from '@vibisual/shared';
import { autoCompactStartsAt, formatAutoCompactWindow, resolveCmdCliKind } from '@vibisual/shared';

/** §4 상태바 자동 압축 칸 — 화면 없이 시험하는 판정. */

/** 이 설정을 읽는 버블인가 — 코덱스·로컬·클로드가 아닌 CMD 는 Claude CLI 설정과 무관하다. */
export function showsAutoCompact(input: { providerKind?: string; executionMode?: string; cliKind?: string }): boolean {
  if (input.providerKind) return false;
  return input.executionMode !== 'interactive-terminal' || resolveCmdCliKind(input.cliKind).managed;
}

/** 칸과 카드가 적는 값. `source` 가 `session` 이면 떠 있는 CLI 가 답한 값, `settings` 면 설정으로 계산한 값이다. */
export interface AutoCompactNow {
  source: 'session' | 'settings';
  /** 접기 시작하는 문맥 크기. 꺼져 있으면 `null`. */
  startsAt: number | null;
  window: number;
  /** 다음에 실릴 값 — 접기 시작하는 문맥 크기 또는 끔. */
  next?: number | 'off';
  hold?: 'turn' | 'background';
}

export function resolveAutoCompactNow(
  measured: SessionAutoCompact | undefined,
  state: ClaudeAutoCompactState | 'failed' | null,
): AutoCompactNow | null {
  if (measured) {
    const { enabled, window, startsAt, next, hold } = measured;
    return {
      source: 'session',
      window,
      startsAt: enabled ? startsAt ?? autoCompactStartsAt(window) : null,
      ...(next !== undefined ? { next: next === 'off' ? next : autoCompactStartsAt(next), hold: hold ?? 'turn' } : {}),
    };
  }
  if (!state || state === 'failed') return null;
  return { source: 'settings', window: state.effectiveWindow, startsAt: state.enabled ? state.startsAt : null };
}

/** 공통 설정보다 높은 자리가 정해 두었으면 그 자리 — 공통을 바꿔도 이 세션은 안 바뀐다. */
export function autoCompactOverride(scope: AutoCompactScope): 'env' | 'managed' | 'agent' | 'local' | 'project' | null {
  return scope === 'user' || scope === 'default' ? null : scope;
}

/** `auto` 는 CLI 가 고르는 값이라 낱말로, 나머지는 `/autocompact` 에 칠 수 있는 꼴로. */
export function autoCompactWindowLabel(window: AutoCompactWindow, autoLabel: string): string {
  return window === 'auto' ? autoLabel : formatAutoCompactWindow(window);
}
