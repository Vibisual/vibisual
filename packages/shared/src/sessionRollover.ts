/**
 * §5.26 (P) 세션 교대 — 스위치 해소와 조건 판정(순수). 서버 판정과 두 화면 표시가 이 한 벌을 쓴다.
 * 끈 세션(기본)은 이 함수가 늘 `roll: false` 라 종전 경로가 바이트 단위로 같다.
 */

import {
  SESSION_ROLLOVER_DEFAULT_MB,
  SESSION_ROLLOVER_MAX_MB,
  SESSION_ROLLOVER_MIN_MB,
} from './constants.js';

export interface SessionRolloverSwitch {
  enabled: boolean;
  thresholdBytes: number;
  /** 어느 층이 이겼나 — `unset` 이면 아무도 켜지 않았다(끔). */
  layer: 'agent' | 'global' | 'unset';
}

const MB = 1024 * 1024;

/** 3층: 에이전트 값 → 전역 값 → 미설정(끔). 에이전트는 전역을 켠 채 끌 수도 있다(토큰 절약 "조이기만"의 예외). */
export function resolveSessionRollover(
  agentConfig: { sessionRollover?: boolean } | null | undefined,
  tokenSaver: { sessionRollover?: boolean; sessionRolloverMB?: number } | null | undefined,
): SessionRolloverSwitch {
  const rawMb = tokenSaver?.sessionRolloverMB;
  const mb = typeof rawMb === 'number' && Number.isFinite(rawMb)
    ? Math.min(SESSION_ROLLOVER_MAX_MB, Math.max(SESSION_ROLLOVER_MIN_MB, Math.floor(rawMb)))
    : SESSION_ROLLOVER_DEFAULT_MB;
  const thresholdBytes = mb * MB;
  const agentValue = agentConfig?.sessionRollover;
  if (typeof agentValue === 'boolean') return { enabled: agentValue, thresholdBytes, layer: 'agent' };
  if (typeof tokenSaver?.sessionRollover === 'boolean') {
    return { enabled: tokenSaver.sessionRollover, thresholdBytes, layer: 'global' };
  }
  return { enabled: false, thresholdBytes, layer: 'unset' };
}

/** (P) 조건 1~8 의 재료 — 서버가 잰 사실만 받는다(`process.platform`·파일 접근 ❌). */
export interface SessionRolloverInput {
  /** 1 — `resolveSessionRollover` 결과. */
  switch: SessionRolloverSwitch;
  /** 2 — 우리가 띄운 헤드리스 Claude 세션(CMD·훅 전용·코덱스·로컬·`--bg` 아님). */
  headlessClaude: boolean;
  /** 3 — 그 세션 대화록 크기. 못 재면 `null`. */
  transcriptBytes: number | null;
  /** 4 — 그 CLI 세션의 최근 마커(손 사본 제외). 대조가 아직이면 `outcome` 이 없다. */
  marker?: {
    id: string;
    snapshot?: boolean;
    /** 그 압축 뒤 첫 턴이 이미 나갔다 — 그 뒤 대화는 요약에 없어 "직후"가 아니다. */
    ledgerBriefedAt?: number;
    outcome?: { failed?: string; summaryUnreadable?: boolean; summaryOffset?: number };
  } | null;
  /** 5 — 그 탭이 도는 중이다(턴 경계가 아니다). */
  busy: boolean;
  /** 5 — 대기열 맨 앞 명령이 슬래시다(슬래시 첫 턴은 첫 스폰 문맥을 미룬다). */
  nextIsSlash: boolean;
  /** 6 — 자식 안에서 백그라운드 작업이 돈다. */
  liveBackgroundWork: boolean;
  /** 7 — 그 세션의 `vibisual.compact-recovery` 주입원이 켜져 있다. */
  recoverySourceOn: boolean;
  /** 8 — 이 마커로 이미 교대를 시도해 실패했다. */
  failedBefore: boolean;
  /**
   * 4-b — 새 세션에 실을 요약 원문 한 줄이 **지금** 원본 대화록에서 읽히는가. 앞 조건이 다 선 뒤에만 부른다(파일 읽기).
   * 미러는 압축 직전까지의 사본이라 그 압축의 요약 줄을 담지 않는다 — 원본만 본다.
   */
  summaryReadable: () => boolean;
  /** 4-c — 요약 줄 뒤에 요약에 없는 대화(모델 응답·도구 사용)가 있나. 턴 도중 자동 압축이면 `dirty`. */
  tailAfterSummary: () => RolloverTail;
  /** 4-c — 이 마커 때문에 교대를 위한 선행 압축을 걸었나: 아직 안 돌았음 `pending` · 돌았는데 새 마커가 없음 `tried`. */
  preCompactForMarker: 'none' | 'pending' | 'tried';
}

export type RolloverTail = 'clean' | 'dirty';

export type SessionRolloverSkip =
  | 'disabled'
  | 'not-headless'
  | 'below-threshold'
  | 'no-marker'
  | 'not-after-compact'
  | 'outcome-pending'
  | 'compact-failed'
  | 'no-summary-offset'
  | 'busy'
  | 'slash-next'
  | 'background-work'
  | 'recovery-off'
  | 'retry-blocked'
  | 'summary-unreadable'
  | 'mid-turn-compact'
  | 'mid-turn-compact-gave-up';

export type SessionRolloverPlan = { roll: true } | { roll: false; reason: SessionRolloverSkip };

/** §7.23 ⑤ 교대 상태 한 줄의 재료 — 서버가 판정과 같은 함수로 낸 값을 화면은 그대로 적는다. */
export interface SessionRolloverStatus {
  switch: SessionRolloverSwitch;
  /** 지금 대화록 크기. 세션이 아직 없거나 못 재면 `null`. */
  transcriptBytes: number | null;
  /** 교대가 걸려 다음 명령이 새 세션으로 나간다(`SubAgent.rolloverFrom`). */
  rolling: boolean;
  plan: SessionRolloverPlan;
}

/**
 * (P) ② — 교대를 건 뒤 새 세션 첫 턴을 조립하기 직전에 다시 본다. 실을 재료(요약 원문·`compact-recovery` 주입원)가 사라졌으면
 * 빈손 새 세션을 띄우지 말고 옛 세션으로 되돌린다(⑤ 와 같은 되돌림).
 */
export function shouldAbortRollover(input: { summaryReadable: () => boolean; recoverySourceOn: boolean }): boolean {
  return !input.recoverySourceOn || !input.summaryReadable();
}

/** 전부 참일 때만 선다. 이유는 화면(§7.23 ⑤ 교대 상태 한 줄)이 그대로 적는다. */
export function planSessionRollover(input: SessionRolloverInput): SessionRolloverPlan {
  if (!input.switch.enabled) return { roll: false, reason: 'disabled' };
  if (!input.headlessClaude) return { roll: false, reason: 'not-headless' };
  if (input.transcriptBytes === null || input.transcriptBytes < input.switch.thresholdBytes) {
    return { roll: false, reason: 'below-threshold' };
  }
  const m = input.marker;
  if (!m || m.snapshot) return { roll: false, reason: 'no-marker' };
  if (m.ledgerBriefedAt) return { roll: false, reason: 'not-after-compact' };
  if (!m.outcome) return { roll: false, reason: 'outcome-pending' };
  if (m.outcome.failed || m.outcome.summaryUnreadable) return { roll: false, reason: 'compact-failed' };
  if (typeof m.outcome.summaryOffset !== 'number' || !Number.isFinite(m.outcome.summaryOffset)) {
    return { roll: false, reason: 'no-summary-offset' };
  }
  if (input.busy) return { roll: false, reason: 'busy' };
  if (input.nextIsSlash) return { roll: false, reason: 'slash-next' };
  if (input.liveBackgroundWork) return { roll: false, reason: 'background-work' };
  if (!input.recoverySourceOn) return { roll: false, reason: 'recovery-off' };
  if (input.failedBefore) return { roll: false, reason: 'retry-blocked' };
  // 파일을 읽는 두 조건은 맨 뒤 — 작은 세션·도는 탭은 여기까지 오지 않는다.
  if (!input.summaryReadable()) return { roll: false, reason: 'summary-unreadable' };
  // 턴 도중 압축의 요약에는 그 턴의 압축 뒤 작업·최종 답이 없다 — 턴 경계 압축을 한 번 돌린 뒤 그 요약으로 넘긴다.
  if (input.preCompactForMarker === 'tried') return { roll: false, reason: 'mid-turn-compact-gave-up' };
  if (input.tailAfterSummary() === 'dirty') return { roll: false, reason: 'mid-turn-compact' };
  return { roll: true };
}
