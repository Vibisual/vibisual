import { flushAllPersisted } from '../../utils/persistFlush.js';

/** §9 「화면 오류는 그 구역 안에 가둔다」 — 구역 경계와 대화 항목 경계가 함께 쓰는 기록·되풀이 판정. */

/** 같은 구역이 이 안에 또 죽으면 되풀이로 본다(ms). */
export const AREA_REPEAT_WINDOW_MS = 10_000;

/** 구역 이름 → 마지막으로 죽은 때. 창을 닫았다 다시 열어도 이어지도록 컴포넌트 밖에 둔다. */
const lastFailedAt = new Map<string, number>();

/** 이번 실패를 적고, 되풀이인지 답한다. */
export function markAreaFailure(area: string, now: number = Date.now()): boolean {
  const before = lastFailedAt.get(area);
  lastFailedAt.set(area, now);
  return before !== undefined && now - before < AREA_REPEAT_WINDOW_MS;
}

/** 진단 통로(`installRendererDiagnostics` 가 감싼 console.error)에 구역 이름과 함께 남기고, 밀린 초안을 앉힌다. */
export function reportAreaFailure(area: string, error: unknown, componentStack: string | null | undefined): void {
  try {
    console.error(`[AreaErrorBoundary] ${area} rendering failed`, error, componentStack ?? '');
  } catch {
    // 기록이 실패해도 복구 화면은 서야 한다.
  }
  try {
    flushAllPersisted();
  } catch {
    // 저장이 막힌 환경에서도 복구 화면은 서야 한다.
  }
}

/** 시험용 — 되풀이 기억을 비운다. */
export function resetAreaFailures(): void {
  lastFailedAt.clear();
}
