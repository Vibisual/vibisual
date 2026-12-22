// SCENARIO.md §3.2.1-6 (A)~(C) — OS 종료·로그오프 신호에서 하는 마지막 저장. 어느 신호를 받는지는 `hookLifecycle.ts` 의 `osEndSignals`.
// electron·서버 코어를 import 하지 않는다 — 저장 함수를 주입받아 순서와 실패 처리를 단위 시험한다.

import type { HookRetireReason } from './hookLifecycle';

export type OsEndReason = Exclude<HookRetireReason, 'quit'>;

/** 전부 **동기**여야 한다 — 신호 처리기가 돌아오면 OS 가 언제든 프로세스를 끝낸다. 숫자는 못 앉혀 남은 수(0 이면 다 앉았다). */
export interface OsEndFlushDeps {
  /** 이 신호 뒤에 앱이 되살아날 수 없는가(`osEndIsFinal`) — 아니면 정상 종료 표식을 남기지 않는다. */
  final: boolean;
  /** 렌더러가 이미 넘긴 초안(DOMStorage)의 커밋을 재촉한다. 끝을 확인할 길은 없다. */
  commitDraftStorage(): void;
  flushStreams(): number;
  flushCheckpoints(): number;
  flushDiskQueue(): number;
  markCleanExit(): void;
  report(report: OsEndFlushReport): void;
  /** ms 시계 — 시험에서 주입한다. */
  now?(): number;
}

export interface OsEndFlushStep {
  name: 'drafts' | 'streams' | 'checkpoints' | 'disk-queue';
  ms: number;
  unsaved: number;
  error?: unknown;
}

export interface OsEndFlushReport {
  reason: OsEndReason;
  totalMs: number;
  steps: OsEndFlushStep[];
  /** 모든 단계가 끝까지 돌았고 남은 저장이 없다. */
  saved: boolean;
}

export interface OsEndFlush {
  /** 백엔드가 떴다 — 이 뒤에만 저장한다(뜨기 전에는 잃을 것이 없고, 반쯤 복원된 상태를 저장하면 안 된다). */
  markReady(): void;
  /** @returns 이번에 저장을 돌렸으면 true. 뜨기 전이거나 이미 돌았으면 false. 던지지 않는다. */
  flush(reason: OsEndReason): boolean;
}

export function createOsEndFlush(deps: OsEndFlushDeps): OsEndFlush {
  const now = deps.now ?? ((): number => performance.now());
  let ready = false;
  let flushed = false;

  const runStep = (name: OsEndFlushStep['name'], run: () => number): OsEndFlushStep => {
    const start = now();
    try {
      const unsaved = run();
      return { name, ms: now() - start, unsaved };
    } catch (error) {
      return { name, ms: now() - start, unsaved: 0, error };
    }
  };

  return {
    markReady(): void {
      ready = true;
    },
    flush(reason: OsEndReason): boolean {
      if (!ready || flushed) return false;
      flushed = true;
      const start = now();
      // 초안 커밋은 Chromium 스레드가 하므로 먼저 재촉해 아래 동기 저장과 나란히 돌게 한다.
      // 쓰기 큐는 맨 뒤다 — 앞서면 체크포인트가 만든 쓰기가 큐에 남은 채 프로세스가 사라진다.
      const steps = [
        runStep('drafts', () => { deps.commitDraftStorage(); return 0; }),
        runStep('streams', deps.flushStreams),
        runStep('checkpoints', deps.flushCheckpoints),
        runStep('disk-queue', deps.flushDiskQueue),
      ];
      const saved = steps.every((step) => step.error === undefined && step.unsaved === 0);
      try { deps.report({ reason, totalMs: now() - start, steps, saved }); } catch { /* 기록 실패가 종료를 막지 않게 */ }
      if (saved && deps.final) {
        try { deps.markCleanExit(); } catch { /* 위와 같다 */ }
      }
      return true;
    },
  };
}

/** `crash.log` 한 줄 — 어느 단계가 얼마나 걸렸고 무엇이 남았는지. */
export function describeOsEndFlush({ reason, totalMs, steps, saved }: OsEndFlushReport): string {
  const detail = steps.map(({ name, ms, unsaved, error }) => {
    const left = unsaved > 0 ? ` (${unsaved} unsaved)` : '';
    const failed = error === undefined ? '' : ` (failed: ${error instanceof Error ? error.message : String(error)})`;
    return `${name} ${Math.round(ms)}ms${left}${failed}`;
  }).join(', ');
  return `final save on ${reason} ${saved ? 'finished' : 'INCOMPLETE'} in ${Math.round(totalMs)}ms — ${detail}`;
}
