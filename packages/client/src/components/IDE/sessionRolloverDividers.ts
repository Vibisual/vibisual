// §5.26 (P) ⑥ — IDE 대화의 교대 구분선. 탭의 계보 시각(`sessionLineage[].endedAt` · `rolloverFailedAt`)으로 화면이 끼운다.

import type { SubAgent } from '@vibisual/shared';
import type { StreamItemFull, StreamSessionRollover } from './streamItems.js';

export interface RolloverDivider {
  at: number;
  failed: boolean;
  bytes?: number;
}

/**
 * 스토어 구독용 원시 문자열 — 객체를 그대로 고르면 스냅샷마다 새 참조라 대화가 통째로 다시 그려진다.
 * `/clear` 칸은 사람이 비운 것이라 선을 긋지 않는다(교대 칸만).
 */
export function rolloverDividerKey(
  sub: Pick<SubAgent, 'sessionLineage' | 'rolloverFailedAt'> | null | undefined,
): string {
  if (!sub) return '';
  const parts = (sub.sessionLineage ?? [])
    .filter((h) => h.reason === 'rollover')
    .map((h) => `r:${h.endedAt}:${h.transcriptBytes ?? ''}`);
  if (sub.rolloverFailedAt) parts.push(`f:${sub.rolloverFailedAt}:`);
  return parts.join('|');
}

export function parseRolloverDividers(key: string): RolloverDivider[] {
  if (!key) return [];
  const out: RolloverDivider[] = [];
  for (const part of key.split('|')) {
    const [tag, at, bytes] = part.split(':');
    const when = Number(at);
    if (!Number.isFinite(when) || when <= 0) continue;
    const size = bytes ? Number(bytes) : NaN;
    out.push({ at: when, failed: tag === 'f', ...(Number.isFinite(size) ? { bytes: size } : {}) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** 끝에 붙는 살아 있는 줄(작업 중 1줄·대기 말풍선)은 시간 축 밖이라 구분선이 그 뒤로 가지 않는다. */
function isTrailing(item: StreamItemFull): boolean {
  return item.kind === 'thinking-live' || (item.kind === 'command' && item.status === 'queued');
}

/** 새 대화로 나간 그 명령 — 덧말이 아닌, 이미 나간 말풍선. */
function isDispatchedTurn(item: StreamItemFull): boolean {
  return item.kind === 'command' && item.status !== 'queued' && !item.isFollowUp;
}

/**
 * 구분선을 끼운다. 새 세션 UUID 는 그 명령이 나간 **뒤**에 정해지므로, 그 시각 이전의 마지막 턴 말풍선 바로 **앞**이 자리다
 * (그 말풍선부터가 새 대화 파일이다). 그런 말풍선이 없으면 시각 순서 자리, 그것도 없으면 끝의 살아 있는 줄 앞.
 */
export function insertRolloverDividers(
  items: readonly StreamItemFull[],
  dividers: readonly RolloverDivider[],
): StreamItemFull[] {
  if (dividers.length === 0) return items as StreamItemFull[];
  const out = [...items];
  for (const d of dividers) {
    const line: StreamSessionRollover = {
      kind: 'rollover',
      id: `rollover-${d.failed ? 'f' : 'r'}-${d.at}`,
      failed: d.failed,
      ...(d.bytes !== undefined ? { bytes: d.bytes } : {}),
      timestamp: d.at,
    };
    let at = -1;
    for (let i = out.length - 1; i >= 0; i--) {
      const it = out[i]!;
      if (isDispatchedTurn(it) && it.timestamp <= d.at) { at = i; break; }
    }
    if (at < 0) at = out.findIndex((it) => isTrailing(it) || (it.kind !== 'rollover' && it.timestamp > d.at));
    if (at < 0) at = out.length;
    out.splice(at, 0, line);
  }
  return out;
}
