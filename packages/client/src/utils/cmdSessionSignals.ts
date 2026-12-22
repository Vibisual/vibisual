import type { CmdBlockedKind, SubAgent } from '@vibisual/shared';

// §4 (CMD 2차 ⑪) — CMD 세션의 막힘·주의를 **한 낱말로** 말한다. 탭 도트·버블·터미널 머리줄이 같은 세션을 다르게 부르지 않게 문구는 여기서만 고른다.

type Translate = (key: string, vars?: Record<string, unknown>) => string;

const BLOCKED_KEY: Record<CmdBlockedKind, string> = {
  permission: 'ide.terminal.blocked.permission',
  question: 'ide.terminal.blocked.question',
  auth: 'ide.terminal.blocked.auth',
};

/** 막힌 종류의 이름. 엔진이 종류를 말하지 않았으면(화면 글자로 알아챈 막힘) "입력을 기다림". */
export function cmdBlockedLabel(t: Translate, kind: CmdBlockedKind | undefined): string {
  return t(kind ? BLOCKED_KEY[kind] : 'ide.terminal.blocked.input');
}

const joinLine = (parts: ReadonlyArray<string | undefined>): string => parts.filter((x) => !!x).join(' · ');

/** 막힌 세션의 툴팁 한 줄 조각 — `막힌 종류 · 근거`. */
export function cmdBlockedText(t: Translate, sub: Pick<SubAgent, 'blockedKind' | 'blockedReason'>): string {
  return joinLine([cmdBlockedLabel(t, sub.blockedKind), sub.blockedReason]);
}

/** 읽지 않은 주의의 툴팁 한 줄 조각 — `종류 · 엔진이 준 한 줄`. */
export function cmdAttentionText(t: Translate, attention: NonNullable<SubAgent['attention']>): string {
  return joinLine([t(`ide.terminal.attention.${attention.kind}`), attention.text]);
}

export interface CmdBubbleSignal {
  blocked?: Pick<SubAgent, 'id' | 'label' | 'blockedKind' | 'blockedReason'>;
  attention?: Pick<SubAgent, 'id' | 'label'> & { attention: NonNullable<SubAgent['attention']> };
}

/**
 * 버블에 올릴 신호를 **글자 하나로** 접는다(없으면 빈 문자열). 선택자가 객체를 돌려주면 스냅샷마다 새 값이라 캔버스의 모든 CMD 버블이 다시 그려진다.
 * 막힘은 가장 먼저 막힌 세션, 주의는 가장 최근 것을 대표로 세운다.
 */
export function cmdBubbleSignature(subs: readonly SubAgent[] | undefined): string {
  const blocked = subs?.filter((s) => s.blocked).sort((a, b) => (a.blockedSince ?? 0) - (b.blockedSince ?? 0))[0];
  const unread = subs?.filter((s) => s.attention).sort((a, b) => (b.attention?.at ?? 0) - (a.attention?.at ?? 0))[0];
  if (!blocked && !unread) return '';
  const signal: CmdBubbleSignal = {
    ...(blocked ? { blocked: { id: blocked.id, label: blocked.label, blockedKind: blocked.blockedKind, blockedReason: blocked.blockedReason } } : {}),
    ...(unread?.attention ? { attention: { id: unread.id, label: unread.label, attention: unread.attention } } : {}),
  };
  return JSON.stringify(signal);
}
