/**
 * §5.5 #17-12 ③-2 (b) — 하단 상태바가 말하는 입력. [작업에 반영] 덧말은 새 명령이 아니라 바탕 턴의 `followUps` 로 실려,
 * 턴의 `text` 만 읽으면 줄에서 빠진다. 대상 턴(상태·사유·세션)과 말하는 입력(글·첨부·이동할 말풍선)을 나눠 낸다.
 */
import type { LiveFollowUpMessage, QueuedCommand } from '@vibisual/shared';
import { followUpAnchorTs } from './streamItems.js';
import type { FollowUpDeliveryDisplay } from './followUpDelivery.js';

/** 상태바가 말하는 입력 하나. 말풍선 항목 id 는 `cmd-${id}` — 턴 명령이면 명령 id, 덧말이면 덧말 id. */
export interface StatusBarInput {
  id: string;
  text: string;
  attachments?: string[];
}

type TurnInputSource = Pick<QueuedCommand, 'id' | 'text' | 'attachments' | 'followUps'>;

/** 입력으로 세는 말풍선인가 — 턴을 연 명령, 또는 그 턴에 실린 덧말. 아직 안 실린 덧말(대기·보내는 중·받음·확인 불가)은 턴의 일부가 아니다. */
export function isTurnInputBubble(isFollowUp: boolean | undefined, delivery: FollowUpDeliveryDisplay | undefined): boolean {
  return !isFollowUp || delivery?.state === 'delivered';
}

/** 턴의 마지막 입력 — 실린 덧말 중 말풍선이 가장 아래 선 것(받은 시각, 같으면 나중에 붙은 것), 없으면 명령 자체. */
export function latestTurnInput(command: TurnInputSource): StatusBarInput {
  // 배열 순서로 고르지 마라 — 확인 불가였다가 엔진 기록으로 늦게 확정된 덧말(§5.5 #17-18 ⑬ (b))은 앞선 시각으로 뒤에 붙는다.
  let latest: LiveFollowUpMessage | null = null;
  for (const message of command.followUps ?? []) {
    if (latest === null || followUpAnchorTs(message) >= followUpAnchorTs(latest)) latest = message;
  }
  return inputOf(latest ?? command);
}

/**
 * 잰 말풍선 id(`cmd-…`) → 대상 턴과 그 입력. 덧말이면 그것을 실은 턴이 대상이다. 모르는 id 면 `null`(부르는 쪽이 기본 대상으로).
 * `steer` 명령은 턴을 열지 않는다 — 턴으로 받으면 아직 안 실린 기록이 끝난 턴처럼 그려진다.
 */
export function resolveViewedInput<C extends TurnInputSource & Pick<QueuedCommand, 'dispatchMode'>>(
  commands: readonly C[],
  viewedId: string,
): { command: C; input: StatusBarInput } | null {
  for (const command of commands) {
    if (command.dispatchMode !== 'steer' && `cmd-${command.id}` === viewedId) return { command, input: inputOf(command) };
    for (const message of command.followUps ?? []) {
      if (`cmd-${message.id}` === viewedId) return { command, input: inputOf(message) };
    }
  }
  return null;
}

function inputOf(source: StatusBarInput): StatusBarInput {
  return source.attachments
    ? { id: source.id, text: source.text, attachments: source.attachments }
    : { id: source.id, text: source.text };
}
