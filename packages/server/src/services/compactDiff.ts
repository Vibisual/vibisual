// §5.26 (D) — 압축 전후 대조 + (E) 복원 브리핑 조립. 판정에 모델을 쓰지 않는다:
// 마커가 적은 바이트 오프셋 뒤에 붙은 요약 본문에서, 압축 직전 `workingSet` 항목이 나타나는지만 본다.
// 그래서 결과 이름이 `notCarried` 다 — "잃어버린 것"이 아니라 "요약에 안 나타났다"까지가 아는 것이고 화면도 그렇게 적는다(§5.19 (H)·§2.1 과 같은 규율).

import type { CompactNotCarried, CompactWorkingSet } from '@vibisual/shared';
import {
  INSURANCE_BRIEF_MAX_CHARS,
  INSURANCE_FRESH_BRIEF_MAX_CHARS,
  INSURANCE_SUMMARY_SCAN_MAX_BYTES,
  INSURANCE_WORKING_SET_MAX,
  SESSION_ROLLOVER_BRIEF_MAX_CHARS,
  SESSION_ROLLOVER_SUMMARY_MAX_CHARS,
  SESSION_ROLLOVER_TAIL_SCAN_MAX_BYTES,
} from '@vibisual/shared';
import { fileSize, readTail } from './insuranceVault.js';

/** 빈 `workingSet` — 그래프가 아무것도 모를 때의 정직한 값. */
export function emptyWorkingSet(): CompactWorkingSet {
  return {
    openFiles: [],
    recentEdits: [],
    runningTasks: [],
    queuedCommands: 0,
    goalSteps: [],
    teammates: [],
  };
}

/** 빈 대조 결과. */
export function emptyNotCarried(): CompactNotCarried {
  return { openFiles: [], recentEdits: [], runningTasks: [], goalSteps: [], teammates: [] };
}

/** 대조 결과가 실제로 무언가를 말하는가(전부 비면 브리핑을 실을 이유가 없다). */
export function hasNotCarried(nc: CompactNotCarried): boolean {
  return nc.openFiles.length > 0
    || nc.recentEdits.length > 0
    || nc.runningTasks.length > 0
    || nc.goalSteps.length > 0
    || nc.teammates.length > 0
    || nc.goal !== undefined;
}

/**
 * 요약 본문을 찾기 좋은 모양으로 접는다. 여기서만 `toLowerCase()` 를 쓴다 — 파일시스템 키가 아니라 산문 안의 텍스트 검색이라 접는 것이 맞다.
 * 경로를 키로 쓸 때는 `pathKey()` 다(Linux 는 `Feature-X ≠ feature-x`) — 두 규칙을 헷갈리면 한쪽이 깨진다.
 */
function foldForSearch(text: string): string {
  return text.replace(/\\/g, '/').toLowerCase();
}

/** 경로가 요약에 나타나는가 — 전체 경로 또는 마지막 두 조각(`dir/file.ts`) 또는 파일명. */
function pathMentioned(haystack: string, rawPath: string): boolean {
  const p = foldForSearch(rawPath);
  if (!p) return false;
  if (haystack.includes(p)) return true;
  const parts = p.split('/').filter(Boolean);
  const file = parts[parts.length - 1];
  if (!file) return false;
  const parent = parts.length >= 2 ? parts[parts.length - 2] : undefined;
  if (parent && haystack.includes(`${parent}/${file}`)) return true;
  // 파일명 단독은 너무 짧으면 오탐한다(`a.ts`·`index.ts` 는 어디에나 있다).
  // 그러나 "안 실렸다"고 **잘못 말하는 쪽**이 더 나쁘므로, 짧아도 이름이 보이면 실린 것으로 친다.
  return haystack.includes(file);
}

/**
 * 문장형 항목(작업 제목·목표 단계)이 요약에 나타나는가 — 앞머리 길이가 판정의 전부다.
 * 요약은 인용하지 않고 바꿔 쓴다("…구현을 끝까지 밀어붙인다" → "…구현을 이어감"). 앞머리를 길게 잡으면 전부 "안 실렸다"로 찍혀
 * 복원 브리핑이 잃지 않은 것을 잃었다고 모델에게 알린다 — 짧게 잡아 실린 쪽으로 기울인다(§5.26 (D)).
 * 하한(`PHRASE_HEAD_MIN`)은 반대쪽 때문이다 — 두세 글자는 어느 요약에나 있어 늘 "실렸다"가 된다.
 */
function phraseMentioned(haystack: string, rawPhrase: string): boolean {
  const p = foldForSearch(rawPhrase).trim();
  if (!p) return false;
  if (haystack.includes(p)) return true;
  const head = p.slice(0, PHRASE_HEAD_MAX).trim();
  return head.length >= PHRASE_HEAD_MIN && haystack.includes(head);
}

/** 앞머리 매칭에 쓰는 조각 길이 — 위 주석이 이 두 숫자의 근거다. */
const PHRASE_HEAD_MAX = 12;
const PHRASE_HEAD_MIN = 8;

export interface CompactDiffResult {
  notCarried: CompactNotCarried;
  /** 요약이 실제로 실은 항목 수. `notCarried` 와 합하면 `workingSet` 의 전체 항목 수다. */
  carriedCount: number;
}

/**
 * 압축 직전 `workingSet` 과 요약 본문을 맞대 본다. `queuedCommands`(숫자)와 `lastTool`·`lastAssistantTail`(꼬리)은 대조하지 않는다 —
 * 숫자는 요약에 들어갈 성질이 아니고 꼬리는 요약이 당연히 다시 쓴다.
 */
export function diffAgainstSummary(
  workingSet: CompactWorkingSet,
  summaryText: string,
): CompactDiffResult {
  const hay = foldForSearch(summaryText ?? '');
  const nc = emptyNotCarried();
  let carried = 0;

  for (const p of workingSet.openFiles ?? []) {
    if (pathMentioned(hay, p)) carried += 1;
    else nc.openFiles.push(p);
  }
  for (const p of workingSet.recentEdits ?? []) {
    if (pathMentioned(hay, p)) carried += 1;
    else nc.recentEdits.push(p);
  }
  for (const t of workingSet.runningTasks ?? []) {
    if (phraseMentioned(hay, t)) carried += 1;
    else nc.runningTasks.push(t);
  }
  for (const s of workingSet.goalSteps ?? []) {
    if (phraseMentioned(hay, s)) carried += 1;
    else nc.goalSteps.push(s);
  }
  for (const m of workingSet.teammates ?? []) {
    if (phraseMentioned(hay, m)) carried += 1;
    else nc.teammates.push(m);
  }
  if (workingSet.goal) {
    if (phraseMentioned(hay, workingSet.goal)) carried += 1;
    else nc.goal = workingSet.goal;
  }

  return { notCarried: capNotCarried(nc), carriedCount: carried };
}

/** 배열 축마다 상한을 건다 — 원장이 두 번째 트랜스크립트가 되지 않게(§5.26 (B)). */
function capNotCarried(nc: CompactNotCarried): CompactNotCarried {
  const cap = INSURANCE_WORKING_SET_MAX;
  return {
    openFiles: nc.openFiles.slice(0, cap),
    recentEdits: nc.recentEdits.slice(0, cap),
    runningTasks: nc.runningTasks.slice(0, cap),
    goalSteps: nc.goalSteps.slice(0, cap),
    teammates: nc.teammates.slice(0, cap),
    ...(nc.goal !== undefined ? { goal: nc.goal } : {}),
  };
}

/**
 * §5.26 (D) — 압축 요약 구간에서 본문만 뽑는다. JSONL 한 줄씩 파싱해 문자열로 보이는 것만 모은다.
 * 판본마다 요약 자리가 달라(`summary`·`message.content`·`content[].text`·`isCompactSummary`) 한 모양을 고집하면 판올림 한 번에 빈 문자열이 된다 — 넓게 받아 합집합(§3.6-1).
 */
export function extractSummaryText(chunk: string): string {
  const out: string[] = [];
  for (const line of chunk.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    let obj: unknown;
    try {
      obj = JSON.parse(trimmed);
    } catch {
      continue; // 잘린 마지막 줄 — 다음 스윕이 온전한 줄로 다시 본다
    }
    collectText(obj, out, 0);
  }
  return out.join('\n');
}

/** 중첩 객체에서 텍스트를 긁는다. 깊이를 제한해 거대한 도구 응답까지 파고들지 않는다. */
function collectText(node: unknown, out: string[], depth: number): void {
  if (depth > 6 || node === null || node === undefined) return;
  if (typeof node === 'string') {
    if (node.length > 0) out.push(node);
    return;
  }
  if (Array.isArray(node)) {
    for (const item of node) collectText(item, out, depth + 1);
    return;
  }
  if (typeof node !== 'object') return;
  const rec = node as Record<string, unknown>;
  for (const key of ['summary', 'text', 'content', 'message']) {
    if (key in rec) collectText(rec[key], out, depth + 1);
  }
}

/**
 * §5.26 (D) — 압축 구간을 조각 하나치만 훑은 결과. 누적은 부르는 쪽(스윕)이 한다.
 * (D) 가 판정을 30분까지 미루므로 매 스윕 마커 오프셋부터 다시 읽으면 §9 의 전량 재파싱이 된다 — 커서를 물고 이어 읽는다.
 */
export interface CompactScanCarry {
  /** 마커 오프셋 이후 지나친 `compact_boundary` 의 **수**. */
  boundaries: number;
  /**
   * **직전 레코드가 경계였다.** 표식(`isCompactSummary`) 없는 판본에서 요약이 앉는 자리는
   * 경계 바로 다음 한 줄뿐이라, 그 한 줄을 지났는지를 조각 너머로 기억해야 한다.
   */
  justAfterBoundary: boolean;
}

/** 아무것도 안 본 상태. 마커 오프셋에서 출발할 때 쓴다. */
export function emptyScanCarry(): CompactScanCarry {
  return { boundaries: 0, justAfterBoundary: false };
}

export interface CompactScanChunk {
  /** `compact_boundary` 를 봤다 = **압축이 실제로 일어났다**는 파일 증거. */
  boundarySeen: boolean;
  /**
   * 이 조각에 든 경계 레코드 수 — 되짚기를 언제 멈출지 정한다.
   * 마커 뒤 첫 경계가 그 마커의 것이고 요약은 그 바로 뒤에 앉는다. 요약을 못 본 채 두 번째 경계를 만나면 이미 다음 압축 구간이라, 더 읽으면 남의 요약을 이 마커 것으로 적는다.
   */
  boundaries: number;
  /** 요약 레코드의 본문. 못 봤으면 `undefined`. */
  summaryText?: string;
  /** 요약 레코드 한 줄의 바이트 — 화면의 `summaryBytes` 는 이 값이다(자란 총량이 아니다). */
  summaryBytes: number;
  /** 요약 줄이 이 조각 안에서 시작하는 바이트 위치(조각 첫 바이트 = 0). 부르는 쪽이 조각의 파일 오프셋을 더해 `outcome.summaryOffset` 으로 적는다. */
  summaryLineOffset?: number;
  /** **온전히 읽은 마지막 줄**까지의 바이트. 다음 스캔은 여기서 이어 읽는다. */
  consumedBytes: number;
  /** 이 조각의 **마지막 온전한 줄**이 경계였나. 다음 조각의 carry 로 넘긴다. */
  justAfterBoundary: boolean;
}

/**
 * JSONL 조각에서 압축의 증거 두 가지(경계·요약)만 골라낸다.
 * ⚠ `extractSummaryText` 를 쓰지 마라 — 구간의 모든 문자열을 모으는데 `attachment`(실측 한 건 86KB)·`last-prompt`·`atis-latch` 가 섞여,
 * 압축 전 잡음을 요약으로 읽어 "실패"로 적고(실측 2건) 첨부 속 파일명으로 "실렸다"고 적는다. 바이트 수는 요약의 유무가 아니다.
 * 요약 고르기(위부터): 1. `isCompactSummary: true` — CLI 표식, 있으면 끝. 2. 경계 바로 다음 한 줄의 `user` 레코드 — 표식 없는 판본용(§3.6-1).
 * 한 줄이라도 지나면 후보가 아니다(평범한 사용자 턴을 요약으로 읽게 된다). 둘째 경계를 지나면 아무것도 고르지 않는다 — 다음 마커의 요약이다.
 */
export function scanCompactChunk(
  chunk: string,
  carry: CompactScanCarry = emptyScanCarry(),
): CompactScanChunk {
  const nl = chunk.lastIndexOf('\n');
  const complete = nl >= 0 ? chunk.slice(0, nl + 1) : '';
  let boundaries = carry.boundaries;
  let justAfter = carry.justAfterBoundary;
  const out: CompactScanChunk = {
    boundarySeen: boundaries > 0,
    boundaries: 0,
    summaryBytes: 0,
    consumedBytes: Buffer.byteLength(complete, 'utf8'),
    justAfterBoundary: justAfter,
  };
  if (!complete) return out;

  let lineStart = 0;
  let nextStart = 0;
  for (const line of complete.split('\n')) {
    lineStart = nextStart;
    nextStart += Buffer.byteLength(line, 'utf8') + 1;
    const trimmed = line.trim();
    if (!trimmed || trimmed[0] !== '{') continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(trimmed) as Record<string, unknown>;
    } catch {
      continue; // 깨진 줄 — 다음 스윕이 온전한 줄로 다시 본다
    }
    if (obj.subtype === 'compact_boundary' || obj.compactMetadata !== undefined) {
      boundaries += 1;
      justAfter = true;
      out.boundaries += 1;
      out.boundarySeen = true;
      continue; // 경계 자신의 본문("Conversation compacted")은 요약이 아니다
    }
    // 이 줄이 "경계 바로 다음"인지는 **여기서만** 유효하다 — 읽었으면 그 자리는 소모된다.
    const afterBoundary = justAfter;
    justAfter = false;
    // 둘째 경계를 지났다 = 커서가 **다음 압축 구간**에 들어섰다. 여기 요약은 남의 것이다.
    if (boundaries >= 2) continue;
    // 표식이 붙은 줄은 경계를 못 봤어도 요약이다 — 그것 자체가 압축이 일어났다는 증거다.
    const tagged = obj.isCompactSummary === true;
    if (tagged) out.boundarySeen = true;
    if (out.summaryText !== undefined) continue;
    /*
     * 표식이 없으면 경계 바로 다음 한 줄의 `user` 만 후보다. "경계 뒤 첫 `user` 줄"로 넓히지 마라 — 요약이 안 온 구간에서 평범한 사용자 턴을 집어 정상으로 적어, 진짜 실패가 사라진다.
     * 못 읽으면 "판독 불가"로 적는 쪽이 낫다(모른다고 말하는 것이지 거짓이 아니다).
     */
    if (!tagged && (!afterBoundary || obj.type !== 'user')) continue;

    const text: string[] = [];
    collectText(obj, text, 0);
    const joined = text.join('\n').trim();
    if (!joined) continue; // 본문 없는 `user` 줄(도구 결과만 든 줄)은 요약이 아니다
    out.summaryText = joined;
    out.summaryBytes = Buffer.byteLength(line, 'utf8');
    out.summaryLineOffset = lineStart;
  }
  out.justAfterBoundary = justAfter;
  return out;
}

/**
 * §5.26 (E) — 복원 브리핑 블록. 한 턴에만 실린다.
 * 짧게 유지한다 — 복원용 글이 다음 압축을 앞당기면 안 된다. 넘치면 최근 것부터 남기고 "그리고 N건 더"로 접는다(전문은 팝업 §7.23).
 */
export function buildRecoveryBrief(
  nc: CompactNotCarried,
  labels: RecoveryBriefLabels,
  maxChars: number = INSURANCE_BRIEF_MAX_CHARS,
): string {
  if (!hasNotCarried(nc)) return '';
  const lines: string[] = [labels.header];
  if (nc.goal) lines.push(`- ${labels.goal}: ${nc.goal}`);
  pushList(lines, labels.goalSteps, nc.goalSteps, labels.more);
  pushList(lines, labels.openFiles, nc.openFiles, labels.more);
  pushList(lines, labels.recentEdits, nc.recentEdits, labels.more);
  pushList(lines, labels.runningTasks, nc.runningTasks, labels.more);
  pushList(lines, labels.teammates, nc.teammates, labels.more);
  lines.push(labels.footer);

  let text = lines.join('\n');
  if (text.length <= maxChars) return text;
  // 넘치면 뒤에서부터 줄을 덜어낸다 — 머리말과 꼬리말은 남긴다(문장이 끊기면 뜻이 사라진다).
  const head = lines[0] ?? '';
  const foot = lines[lines.length - 1] ?? '';
  const body = lines.slice(1, -1);
  while (body.length > 0) {
    body.pop();
    text = [head, ...body, foot].join('\n');
    if (text.length <= maxChars) return text;
  }
  return [head, foot].join('\n').slice(0, maxChars);
}

export interface RecoveryBriefLabels {
  header: string;
  footer: string;
  goal: string;
  goalSteps: string;
  openFiles: string;
  recentEdits: string;
  runningTasks: string;
  teammates: string;
  /** `(N건 더)` 같은 꼬리를 만드는 함수. */
  more: (n: number) => string;
}

/** 한 줄에 몇 개까지 나열할지 — 목록이 길어지면 개수로 접는다. */
const BRIEF_ITEMS_PER_LINE = 6;

function pushList(lines: string[], label: string, items: readonly string[], more: (n: number) => string): void {
  if (items.length === 0) return;
  const shown = items.slice(0, BRIEF_ITEMS_PER_LINE);
  const rest = items.length - shown.length;
  lines.push(`- ${label}: ${shown.join(', ')}${rest > 0 ? ` ${more(rest)}` : ''}`);
}

/**
 * §5.26 (E) — 프롬프트에 실리는 실제 문구. 다른 조립 블록과 같은 언어(한국어)이고 로케일을 타지 않는다 — 모델에게 주는 글이라 번역마다 복원 품질이 달라진다.
 * 말투가 곧 규율이다: "잃어버렸다"가 아니라 "요약에 안 보인다"로 적는다(§5.26 (D)) — 없는 확신을 주면 모델이 지어낸다.
 */
export const RECOVERY_BRIEF_LABELS_KO: RecoveryBriefLabels = {
  // 앞의 빈 줄 둘은 앞 블록과 떼기 위한 것 — 다른 주입 블록들과 같은 규약이다.
  header: `

# 방금 대화가 압축됐다 (자동 안내 · 이번 턴만)
아래는 압축 직전에 이 세션이 붙잡고 있었는데 **요약 본문에서는 보이지 않는** 것들이다.
요약이 다른 말로 옮겼을 수도 있으니 사라졌다고 단정하지 말고, 이어서 일할 때 참고만 해라.`,
  footer: '- 위 목록이 지금 하는 일과 무관하면 무시해라. 이 안내는 **다음 턴부터 실리지 않는다.**',
  goal: '목표',
  goalSteps: '남은 단계',
  openFiles: '보고 있던 파일',
  recentEdits: '고치던 파일',
  runningTasks: '돌던 작업',
  teammates: '팀원',
  more: (n) => `외 ${n}건`,
};

/** §5.26 (E) — 위 문구로 브리핑 한 벌. 실을 것이 없으면 빈 문자열이다. */
export function buildRecoveryBlock(nc: CompactNotCarried, maxChars?: number): string {
  return buildRecoveryBrief(nc, RECOVERY_BRIEF_LABELS_KO, maxChars);
}

/** §5.26 (G) `fresh` — 끊긴 세션에 대해 금고가 아는 것. 셋 다 없으면 브리핑도 없다. */
export interface FreshResurrectSource {
  /** 그 대화의 제목(기록 앞머리 또는 마커의 세션 목표). */
  title?: string;
  /** 원본 기록, 없으면 금고 미러. 실제로 있는 파일만 적는다. */
  transcriptPath?: string;
  /** 그 세션 마지막 압축 마커의 작업셋. 압축이 한 번도 없었으면 없다. */
  workingSet?: CompactWorkingSet;
  /** §5.26 (K-e) 그 계보의 장부 조각(`buildLedgerBrief` carry 모양). 작업셋 앞에 서고, 넘치면 작업셋부터 던다. */
  ledgerBlock?: string;
}

/** fresh 브리핑은 빈 문맥의 첫 턴이라 한 줄에 더 많이 싣는다((E) 는 6). 작업셋 상한이 이미 있다(`INSURANCE_WORKING_SET_MAX`). */
const FRESH_ITEMS_PER_LINE = 20;

/**
 * §5.26 (G) `fresh` — 새 세션 첫 턴에 싣는 금고 브리핑 전량. (E) 와 달리 "요약에 안 보인 것"이 아니라 **작업셋 전체**다 — 새 대화에는 실린 것이 하나도 없다.
 * 기록 위치를 머리에 둬 잘리지 않게 한다(목록이 넘쳐도 원문으로 갈 길은 남는다). 문구는 (E) 처럼 로케일을 타지 않는다.
 */
export function buildFreshResurrectBlock(
  src: FreshResurrectSource,
  maxChars: number = INSURANCE_FRESH_BRIEF_MAX_CHARS,
): string {
  const ws = src.workingSet;
  const ledger = src.ledgerBlock?.trim() ?? '';
  if (!src.title && !src.transcriptPath && !ws && !ledger) return '';
  const head: string[] = [
    `

# 끊긴 대화를 새 세션으로 이어받았다 (자동 안내 · 첫 턴만)
이 세션은 이어서 열지 못한 이전 대화 대신 새로 시작됐다 — 그 대화의 문맥은 실리지 않았다.
아래는 Vibisual 금고가 그 대화에서 남겨 둔 것이다. 지금 일과 이어지면 참고하되, 그대로라고 단정하지 마라.`,
  ];
  if (src.title) head.push(`- 이전 대화: ${oneLine(src.title)}`);
  if (src.transcriptPath) head.push(`- 이전 대화 기록: ${src.transcriptPath} — 크다. 통째로 읽지 말고 필요한 부분만 찾아 읽어라.`);
  // 장부는 머리(기록 위치) 뒤·작업셋 앞 — 작업셋은 다시 만들 수 있는 짐작이고 장부는 원문이라, 넘치면 작업셋부터 덜어 낸다.
  if (ledger) head.push(ledger);
  const body: string[] = [];
  if (ws) {
    body.push('- 아래는 마지막 압축 직전에 그 세션이 붙잡고 있던 것이다.');
    if (ws.goal) body.push(`- 목표: ${oneLine(ws.goal)}`);
    pushListN(body, '목표 단계', ws.goalSteps, FRESH_ITEMS_PER_LINE);
    pushListN(body, '보고 있던 파일', ws.openFiles, FRESH_ITEMS_PER_LINE);
    pushListN(body, '고치던 파일', ws.recentEdits, FRESH_ITEMS_PER_LINE);
    pushListN(body, '돌던 작업', ws.runningTasks, FRESH_ITEMS_PER_LINE);
    pushListN(body, '팀원', ws.teammates, FRESH_ITEMS_PER_LINE);
    if (ws.lastAssistantTail) body.push(`- 마지막 응답 끝: ${oneLine(ws.lastAssistantTail)}`);
    if (body.length === 1) body.pop(); // 머리말만 남은 빈 작업셋 — 적을 것이 없다
  }
  const foot = '- 이 안내는 **다음 턴부터 실리지 않는다.**';

  let text = [...head, ...body, foot].join('\n');
  // 넘치면 목록 줄을 뒤에서부터 덜어낸다 — 머리(제목·기록 위치)와 꼬리는 남긴다.
  while (text.length > maxChars && body.length > 0) {
    body.pop();
    text = [...head, ...body, foot].join('\n');
  }
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}

function oneLine(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function pushListN(lines: string[], label: string, items: readonly string[], perLine: number): void {
  if (items.length === 0) return;
  const shown = items.slice(0, perLine);
  const rest = items.length - shown.length;
  lines.push(`- ${label}: ${shown.join(', ')}${rest > 0 ? ` 외 ${rest}건` : ''}`);
}

/**
 * §5.26 (P) ② — 요약 줄 하나를 그 바이트 위치에서 다시 읽는다(`outcome.summaryOffset`). 미러는 원본의 앞부분 복사라 위치가 같다.
 * 그 자리가 온전한 JSON 한 줄이 아니면(파일이 갈렸거나 미러가 거기까지 없다) `undefined` — 엉뚱한 줄을 요약이라 싣지 않는다.
 * 요약 줄은 스윕 창(`INSURANCE_SUMMARY_SCAN_MAX_BYTES`) 안에서 찾은 것이라 그보다 길 수 없다.
 */
export function readSummaryLineAt(
  filePath: string,
  offset: number,
  maxBytes: number = INSURANCE_SUMMARY_SCAN_MAX_BYTES,
): string | undefined {
  return readSummaryLine(filePath, offset, maxBytes)?.text;
}

/** `readSummaryLineAt` 에 그 줄이 끝난 바이트(다음 줄 머리 — 파일 절대)를 더해 준다. 조건 4-c 꼬리 판정이 거기서 읽는다. */
export function readSummaryLine(
  filePath: string,
  offset: number,
  maxBytes: number = INSURANCE_SUMMARY_SCAN_MAX_BYTES,
): { text: string; endOffset: number } | undefined {
  if (!filePath || !Number.isFinite(offset) || offset < 0) return undefined;
  const raw = readTail(filePath, offset, Math.max(1, maxBytes));
  const nl = raw.indexOf('\n');
  const rawLine = nl >= 0 ? raw.slice(0, nl) : raw;
  const line = rawLine.trim();
  if (!line || line[0] !== '{') return undefined;
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(line) as Record<string, unknown>;
  } catch {
    return undefined;
  }
  if (obj.isCompactSummary !== true && obj.type !== 'user') return undefined;
  const text: string[] = [];
  collectText(obj, text, 0);
  const joined = text.join('\n').trim();
  if (!joined) return undefined;
  return { text: joined, endOffset: offset + Buffer.byteLength(rawLine, 'utf8') + (nl >= 0 ? 1 : 0) };
}

/** 꼬리의 줄이 요약에 없는 대화인가 — 모델 응답(합성 줄 제외)·도구 사용·도구 결과. 경계·첨부·명령 출력·메타 줄은 아니다. */
function isUnsummarizedRecord(obj: Record<string, unknown>): boolean {
  const message = obj.message as { model?: unknown; content?: unknown } | undefined;
  if (obj.type === 'assistant') return message?.model !== '<synthetic>';
  if (obj.type !== 'user' || !Array.isArray(message?.content)) return false;
  return message.content.some((b) => Boolean(b) && typeof b === 'object' && (b as { type?: unknown }).type === 'tool_result');
}

/**
 * §5.26 (P) 조건 4-c — 요약 줄 뒤 꼬리(순수). 턴 경계 압축(조용한 선행 압축·손 `/compact`)의 꼬리는 경계 뒤 첨부·명령 출력뿐이라 `clean`,
 * 턴 도중 자동 압축 뒤에 그 턴이 이어 한 일(응답·도구)이 있으면 `dirty` — 그 요약에는 그것이 없다.
 * 깨진 줄은 판정 재료가 아니다(마지막 줄이 쓰이는 중일 수 있다).
 */
export function classifyRolloverTail(tail: string): 'clean' | 'dirty' {
  for (const raw of tail.split('\n')) {
    const line = raw.trim();
    // 구조 키를 바이트로 먼저 거른다 — 문자열 값 안의 따옴표는 이스케이프돼 이 꼴로 나오지 않는다. 큰 첨부 줄은 풀지 않는다.
    if (!line || line[0] !== '{' || !/"type":"(assistant|tool_result)"/.test(line)) continue;
    let obj: Record<string, unknown>;
    try {
      obj = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (isUnsummarizedRecord(obj)) return 'dirty';
  }
  return 'clean';
}

/** 조건 4-c 파일 판정 — `fromOffset`(요약 줄 다음)부터 끝까지. 상한을 넘는 꼬리는 읽지 않고 `dirty`(턴 경계 압축의 꼬리는 그렇게 크지 않다). */
export function scanRolloverTail(
  filePath: string,
  fromOffset: number,
  maxBytes: number = SESSION_ROLLOVER_TAIL_SCAN_MAX_BYTES,
): 'clean' | 'dirty' {
  const size = fileSize(filePath);
  if (size === null || size <= fromOffset) return 'clean';
  if (size - fromOffset > maxBytes) return 'dirty';
  return classifyRolloverTail(readTail(filePath, fromOffset, maxBytes));
}

/** §5.26 (P) ② 교대 블록의 재료 — 서버가 모은 사실만(파일 접근은 부르는 쪽). */
export interface RolloverSource {
  /** 마지막 압축 요약 원문. 못 읽었으면 없다. */
  summaryText?: string;
  /** 그 요약 줄의 원문 위치 — 중략·못 읽음일 때 찾아갈 자리. */
  summaryAt?: { path: string; offset: number };
  /** (K-e) 장부 조각(`carry` 모양). */
  ledgerBlock?: string;
  /** 그 압축 뒤에 받은 지시 원문(적힌 순서). */
  directivesAfter?: readonly string[];
  /** 계보의 옛 기록(최신부터). `path` 가 없으면 원본도 미러도 없는 구간이다. */
  transcripts: readonly { sessionId: string; path?: string; bytes?: number; mirrored?: boolean }[];
  /** (L) ③ 되찾기 안내 한 줄(창구를 받는 세션에만). */
  recallLine?: string;
}

const MB_BYTES = 1024 * 1024;

/** 넘치는 요약은 가운데를 접는다 — 앞(무엇을 하던 대화인가)과 뒤(어디까지 왔나)가 둘 다 쓸모 있다. */
function elideMiddle(text: string, max: number, where: string): string {
  if (text.length <= max) return text;
  const marker = (n: number): string => `\n…(중략 ${n}자${where ? ` — 원문: ${where}` : ''})…\n`;
  const room = Math.max(0, max - marker(text.length).length);
  const head = Math.ceil(room / 2);
  const tail = room - head;
  return `${text.slice(0, head)}${marker(text.length - head - tail)}${tail > 0 ? text.slice(text.length - tail) : ''}`;
}

/**
 * §5.26 (P) ② — 새 CLI 세션 첫 턴의 교대 블록: 요약 원문 + 장부 + 요약 뒤 지시 + 옛 기록 위치(+ 되찾기 안내). 문구는 (E) 처럼 로케일을 타지 않는다.
 * 넘치면 요약 뒤 지시를 오래된 것부터 덜고, 그래도 넘치면 요약 가운데를 더 접는다 — 장부와 기록 위치(원문으로 갈 길)는 남긴다.
 */
export function buildRolloverBlock(
  src: RolloverSource,
  maxChars: number = SESSION_ROLLOVER_BRIEF_MAX_CHARS,
  summaryMaxChars: number = SESSION_ROLLOVER_SUMMARY_MAX_CHARS,
): string {
  const where = src.summaryAt ? `${src.summaryAt.path} 의 ${src.summaryAt.offset} 바이트 줄` : '';
  const head = [
    `

# 대화 파일을 새로 열었다 (자동 안내 · 첫 턴만)
이 탭의 대화는 이어지고 있다. 이전 대화 파일이 너무 커져, 방금 압축이 끝난 자리에서 새 대화 파일로 넘어왔다 — 이전 대화의 문맥은 아래 요약으로만 실렸다.
아래 요약은 CLI 가 만든 압축 요약 **원문**이다. 장부는 사용자가 준 지시·결정의 원문이다. 더 필요한 것은 이전 기록에서 찾아 읽어라.`,
  ];
  const ledger = src.ledgerBlock?.trim() ?? '';
  const after = [...(src.directivesAfter ?? [])].map((t) => oneLine(t)).filter(Boolean);
  const tail: string[] = [];
  if (src.transcripts.length > 0) {
    tail.push('## 이전 대화 기록 (최신부터 — 크다. 통째로 읽지 말고 필요한 부분만 찾아 읽어라)');
    for (const t of src.transcripts) {
      if (!t.path) {
        tail.push(`- 세션 ${t.sessionId.slice(0, 8)}: 기록 없음`);
        continue;
      }
      const size = typeof t.bytes === 'number' ? ` · ${(t.bytes / MB_BYTES).toFixed(1)}MB` : '';
      tail.push(`- ${t.path} (세션 ${t.sessionId.slice(0, 8)}${size}${t.mirrored ? ' · 금고 사본' : ''})`);
    }
  }
  if (src.recallLine?.trim()) tail.push(src.recallLine.trim());
  tail.push('- 이 안내는 **다음 턴부터 실리지 않는다.**');

  const compose = (summaryMax: number, afterShown: readonly string[]): string => {
    const body: string[] = [];
    body.push('## 마지막 압축 요약 (원문)');
    body.push(src.summaryText
      ? elideMiddle(src.summaryText.trim(), summaryMax, where)
      : `- 요약 원문을 읽지 못했다${where ? ` — 원문 위치: ${where}` : ''}. 아래 장부와 이전 기록을 참고해라.`);
    if (ledger) body.push(ledger);
    if (after.length > 0) {
      body.push('## 요약 뒤에 받은 지시 (원문 · 적힌 순서)');
      for (const t of afterShown) body.push(`- ${t}`);
      const hidden = after.length - afterShown.length;
      if (hidden > 0) body.push(`- 그리고 앞선 지시 ${hidden}건 더 — 장부·이전 기록에 있다`);
    }
    return [...head, ...body, ...tail].join('\n');
  };

  let shown = after;
  let summaryMax = summaryMaxChars;
  let text = compose(summaryMax, shown);
  while (text.length > maxChars && shown.length > 0) {
    shown = shown.slice(1);
    text = compose(summaryMax, shown);
  }
  if (text.length > maxChars && src.summaryText) {
    summaryMax = Math.max(0, summaryMax - (text.length - maxChars));
    text = compose(summaryMax, shown);
  }
  return text.length > maxChars ? text.slice(0, maxChars) : text;
}
