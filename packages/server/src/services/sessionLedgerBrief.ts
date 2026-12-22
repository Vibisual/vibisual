// §5.26 (K-e) — 장부 조각((E) ①)의 모양. 순수 함수 — 문구는 (E) 처럼 로케일을 타지 않는 한국어 한 벌(모델에게 주는 글이다).
// 말투: "원문이다, 요약이 아니다"를 적되 "반드시 지켜라"로 몰지 않는다 — 사람이 고친 최신 지시가 늘 우선이다.

import type { SessionLedgerEntry } from '@vibisual/shared';
import { SESSION_LEDGER_BRIEF_ITEM_MAX_CHARS, SESSION_LEDGER_BRIEF_MAX_CHARS } from '@vibisual/shared';

export interface LedgerBriefInput {
  /** 접은 장부 줄(적힌 순서). 지운 줄은 여기서 거른다. */
  entries: readonly SessionLedgerEntry[];
  /** 그 순간 읽은 세션 목표 한 줄(ⓒ — 복사하지 않는다). */
  goalLine?: string;
  /** (K-d) 상한에 밀려 장부에서 빠진 수. */
  retired?: { directives: number; decisions: number };
  /** (L) ③ 되찾기 안내 한 줄 — 창구와 주입원이 켜져 있을 때만 준다(`carry` 에서는 적지 않고 잘린 줄의 가리킴만 켠다). */
  recallLine?: string;
  /** 되찾기 창구를 받지 못하는 세션(훅 전용·CMD)의 원문 기록 위치 — 스스로 찾아 읽게 한다. */
  transcriptPath?: string;
  maxChars?: number;
  itemMaxChars?: number;
  /** `carry` = 다른 블록 안에 옮겨 싣는다(머리말을 줄이고 꼬리말을 뺀다). 기본은 압축 뒤 첫 턴 조각. */
  mode?: 'compact' | 'carry';
}

const HEADER = `

# 세션 장부 — 이 세션의 지시·결정 원문 (자동 안내 · 압축 뒤 첫 턴만)
대화가 압축됐다. 아래는 요약이 아니라 이 세션에서 사용자가 준 지시와 확정된 결정·금지의 **원문**이다(장부는 다시 요약되지 않는다).
지금 일과 이어지면 참고해라. 사용자의 가장 최근 지시가 늘 우선이다 — 아래와 어긋나면 최근 지시를 따른다.`;
/** 새 대화로 옮겨 싣는 자리(fresh 부활 · 교대) — 감싸는 블록이 자기 머리말·꼬리말을 갖는다. */
const CARRY_HEADER = `## 세션 장부 — 이전 대화의 지시·결정 원문
아래는 요약이 아니라 이전 대화에서 사용자가 준 지시와 확정된 결정·금지의 **원문**이다. 사용자의 가장 최근 지시가 늘 우선이다.`;
const FOOTER = '- 이 장부 조각은 다음 압축 전까지 다시 실리지 않는다.';
const PINNED_TITLE = '- 고정된 결정·금지:';
const RECENT_TITLE = '- 최근 지시(최신부터):';
const KIND_LABEL: Record<SessionLedgerEntry['kind'], string> = { directive: '지시', decision: '결정', prohibition: '금지' };

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

// 되찾기 창구가 없는 세션에 없는 창구를 가리키지 않는다(`recall` 이 꺼지면 잘림 표시만).
function itemLine(e: SessionLedgerEntry, max: number, recall: boolean): string {
  const text = oneLine(e.text);
  const cut = text.length > max;
  const body = cut ? text.slice(0, max) : text;
  const tail = cut || e.truncated ? (recall ? ` …(원문: 되찾기 \`directive:${e.id}\`)` : ' …(잘림)') : '';
  const edited = e.editedAt ? ' (사람이 고침)' : '';
  return `- [${KIND_LABEL[e.kind]}] ${body}${tail}${edited}`;
}

function moreLine(directivesHidden: number, pinnedHidden: number, retired: number, recall: boolean): string {
  const parts: string[] = [];
  if (pinnedHidden > 0) parts.push(`고정 ${pinnedHidden}건 더`);
  if (directivesHidden > 0) parts.push(`지시 ${directivesHidden}건 더`);
  if (retired > 0) parts.push(`상한에 밀려 장부에서 빠진 ${retired}건`);
  return parts.length > 0 ? `- ${parts.join(' · ')}${recall ? ' — 되찾기로 조회' : ''}` : '';
}

/**
 * 순서: 머리말 → 목표 → 고정된 결정·금지 전부(적힌 순서) → 최근 지시(최신부터) → "N건 더" → 되찾기 안내.
 * 상한을 넘으면 지시부터 덜고, 고정 줄만으로 넘치면 오래된 고정 줄부터 접는다 — 고정을 이유로 상한을 깨지 않는다.
 * 실을 줄이 없고 밀린 것도 없으면 빈 문자열(0바이트).
 */
export function buildLedgerBrief(input: LedgerBriefInput): string {
  const maxChars = input.maxChars ?? SESSION_LEDGER_BRIEF_MAX_CHARS;
  const itemMax = input.itemMaxChars ?? SESSION_LEDGER_BRIEF_ITEM_MAX_CHARS;
  const live = input.entries.filter((e) => !e.deletedAt);
  const retiredTotal = (input.retired?.directives ?? 0) + (input.retired?.decisions ?? 0);
  if (live.length === 0 && retiredTotal === 0) return '';

  const pinned = live.filter((e) => e.pinned);
  const directives = live.filter((e) => !e.pinned && e.kind === 'directive').reverse();
  // 결정·금지가 고정이 풀렸으면 지시와 같은 줄에 선다(사람이 푼 것이다).
  const unpinnedDecisions = live.filter((e) => !e.pinned && e.kind !== 'directive').reverse();
  const recent = [...directives, ...unpinnedDecisions].sort((a, b) => b.at - a.at);

  const carry = input.mode === 'carry';
  const recall = Boolean(input.recallLine?.trim());
  const head = [carry ? CARRY_HEADER : HEADER];
  if (input.goalLine?.trim()) head.push(`- 지금 목표: ${oneLine(input.goalLine)}`);
  const tailFixed: string[] = [];
  // carry 는 감싸는 블록(교대)이 안내 한 줄을 이미 적는다 — 여기서는 잘린 줄이 창구를 가리키게만 한다.
  if (input.recallLine?.trim() && !carry) tailFixed.push(input.recallLine.trim());
  if (input.transcriptPath) tailFixed.push(`- 이 대화의 원문 기록: ${input.transcriptPath} — 크다. 통째로 읽지 말고 필요한 부분만 찾아 읽어라.`);
  if (!carry) tailFixed.push(FOOTER);

  // "N건 더" 줄은 숫자가 정해진 뒤에야 길이를 안다 — 가장 긴 경우(전부 숨김)로 자리를 잡아 둔다.
  const reserve = moreLine(recent.length, pinned.length, retiredTotal, recall).length + 1
    + PINNED_TITLE.length + 1 + RECENT_TITLE.length + 1;
  const fixedLen = head.join('\n').length + 1 + tailFixed.join('\n').length + 1 + reserve;
  let room = maxChars - fixedLen;

  const pinnedLines = pinned.map((e) => itemLine(e, itemMax, recall));
  let pinnedStart = 0;
  let pinnedLen = pinnedLines.reduce((n, l) => n + l.length + 1, 0);
  while (pinnedLen > room && pinnedStart < pinnedLines.length) {
    pinnedLen -= pinnedLines[pinnedStart]!.length + 1;
    pinnedStart += 1;
  }
  room -= pinnedLen;
  const shownPinned = pinnedLines.slice(pinnedStart);

  const shownRecent: string[] = [];
  for (const e of recent) {
    const line = itemLine(e, itemMax, recall);
    if (line.length + 1 > room) break;
    shownRecent.push(line);
    room -= line.length + 1;
  }

  const body: string[] = [];
  if (shownPinned.length > 0) body.push(PINNED_TITLE, ...shownPinned);
  if (shownRecent.length > 0) body.push(RECENT_TITLE, ...shownRecent);
  const more = moreLine(recent.length - shownRecent.length, pinnedStart, retiredTotal, recall);
  const text = [...head, ...body, ...(more ? [more] : []), ...tailFixed].join('\n');
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}
