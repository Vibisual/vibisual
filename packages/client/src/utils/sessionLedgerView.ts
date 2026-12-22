// SCENARIO.md §7.23 ⑤ · §5.26 (K)·(P) — 보험 팝업 「장부」 갈피의 순수 판정. 값은 서버가 접어 준 것을 그대로 쓰고 여기는 표시 규칙만 둔다.

import type {
  CompactMarker,
  ProjectInsuranceLedger,
  SessionLedgerEntry,
  SessionLedgerEntryKind,
  SessionLedgerIndex,
  SessionLedgerOrigin,
  SessionLineageHop,
  SessionRolloverStatus,
  SessionRolloverSwitch,
  SubAgent,
} from '@vibisual/shared';
import type { InsuranceScopeLevel, InsuranceSessionScope } from './insuranceView.js';

/** 그 탭의 장부 계보 키 — 부활로 물려받은 키가 먼저, 없으면 탭 id(서버 `resolveLedgerLineage` 와 같은 규칙). */
export function sessionLedgerLineageOf(sub: Pick<SubAgent, 'id' | 'ledgerLineageId'> | null | undefined): string | null {
  if (!sub) return null;
  return sub.ledgerLineageId || sub.id;
}

/** `이 세션` 눈금이 여는 계보 — 탭이 있으면 그 키, 훅 버블이면 세션 UUID(서버가 계보로 푼다). */
export function sessionScopeLineage(scope: InsuranceSessionScope): string | null {
  return scope.ledgerLineageId || scope.sessionId || null;
}

/**
 * 계보 색인 하나가 눈금 안에 드는가. `agent` 는 귀속 기록이 있는 것만(§7.23 — 남의 것일 수 있는 줄을 내 것으로 적지 않는다).
 * `session` 은 그 탭의 계보 키, 아니면 세션 UUID·지나온 계보 UUID 가 그 계보를 연 세션인 것.
 */
export function ledgerIndexInScope(
  idx: Pick<SessionLedgerIndex, 'lineageId' | 'agentId' | 'rootSessionId'>,
  level: InsuranceScopeLevel,
  scope: InsuranceSessionScope,
): boolean {
  if (level === 'project') return true;
  if (level === 'agent') return !!idx.agentId && idx.agentId === scope.agentId;
  if (scope.ledgerLineageId) return idx.lineageId === scope.ledgerLineageId;
  const sids = [scope.sessionId, ...(scope.lineageSessionIds ?? [])].filter((s): s is string => !!s);
  return sids.includes(idx.lineageId) || (!!idx.rootSessionId && sids.includes(idx.rootSessionId));
}

/** 눈금 안 계보 색인들 — 서버가 준 순서(최근 움직인 것부터) 그대로. */
export function scopedLedgerIndexes(
  led: Pick<ProjectInsuranceLedger, 'sessionLedgers'> | undefined,
  level: InsuranceScopeLevel,
  scope: InsuranceSessionScope,
): SessionLedgerIndex[] {
  return (led?.sessionLedgers ?? []).filter((idx) => ledgerIndexInScope(idx, level, scope));
}

/** 지금 살아 있는(지우지 않은) 줄 수. */
export function ledgerLiveCount(idx: Pick<SessionLedgerIndex, 'counts'>): number {
  return idx.counts.directives + idx.counts.decisions + idx.counts.prohibitions;
}

/** 눈금 이름 옆 숫자 — 눈금 안 계보들의 살아 있는 줄 합. */
export function scopedLedgerEntryCount(
  led: Pick<ProjectInsuranceLedger, 'sessionLedgers'> | undefined,
  level: InsuranceScopeLevel,
  scope: InsuranceSessionScope,
): number {
  return scopedLedgerIndexes(led, level, scope).reduce((n, idx) => n + ledgerLiveCount(idx), 0);
}

export interface OrderedLedger {
  /** 결정·금지 — 적힌 순서. 재주입에서도 늘 먼저 실리는 줄이라 위에 선다. */
  rules: SessionLedgerEntry[];
  /** 지시 — 최신부터. */
  directives: SessionLedgerEntry[];
  /** 지운 줄 — 「지운 줄 N건」 안에서 되살린다. 최근에 지운 것부터. */
  deleted: SessionLedgerEntry[];
}

/** §7.23 ⑤ 줄 순서 — 결정·금지가 위, 지시는 최신부터, 지운 줄은 따로. 서버는 적힌 순서로 준다. */
export function orderLedgerEntries(entries: readonly SessionLedgerEntry[]): OrderedLedger {
  const live = entries.filter((e) => !e.deletedAt);
  return {
    rules: live.filter((e) => e.kind !== 'directive'),
    directives: live.filter((e) => e.kind === 'directive').reverse(),
    deleted: entries.filter((e) => !!e.deletedAt).sort((a, b) => (b.deletedAt ?? 0) - (a.deletedAt ?? 0)),
  };
}

export interface LedgerNumberPart {
  key: string;
  count: number;
}

/**
 * 목록 아래 숫자 줄. 종류 셋은 늘 적고(0 도 — 센 적 없음과 세어 보니 0 을 가른다), 잃은 몫(밀림·못 적음)은 0 이 아닌 것만.
 * 잃은 몫이 하나도 없으면 `allCarried` — 화면은 "밀리거나 잃은 줄 없음"이라고 적는다 — 싣는 상한(3000자) 때문에 "모두 실린다"고는 못 한다(§5.26 (K-d)·(K-e)).
 */
export function ledgerNumberParts(
  idx: Pick<SessionLedgerIndex, 'counts' | 'retired' | 'unrecorded'>,
): { kinds: LedgerNumberPart[]; losses: LedgerNumberPart[]; allCarried: boolean } {
  const kinds: LedgerNumberPart[] = [
    { key: 'panel.insurance.ledger.count.directives', count: idx.counts.directives },
    { key: 'panel.insurance.ledger.count.decisions', count: idx.counts.decisions },
    { key: 'panel.insurance.ledger.count.prohibitions', count: idx.counts.prohibitions },
  ];
  const losses: LedgerNumberPart[] = [
    { key: 'panel.insurance.ledger.count.retiredDirectives', count: idx.retired.directives },
    { key: 'panel.insurance.ledger.count.retiredDecisions', count: idx.retired.decisions },
    { key: 'panel.insurance.ledger.count.unrecorded', count: idx.unrecorded ?? 0 },
  ].filter((p) => p.count > 0);
  return { kinds, losses, allCarried: losses.length === 0 };
}

export function ledgerKindKey(kind: SessionLedgerEntryKind): string {
  return `panel.insurance.ledger.kind.${kind}`;
}

export function ledgerViaKey(via: SessionLedgerOrigin['via']): string {
  return `panel.insurance.ledger.via.${via}`;
}

/** 계보 머리 한 줄의 이름 — 그 계보를 든 탭의 이름. 탭이 사라졌으면 `null`(화면은 세션 id 앞 8자를 곁들인다). */
export function ledgerLineageLabel(
  idx: Pick<SessionLedgerIndex, 'lineageId' | 'subAgentId'>,
  subs: readonly Pick<SubAgent, 'id' | 'label' | 'ledgerLineageId'>[] | undefined,
): string | null {
  const sub = subs?.find((s) => s.id === idx.subAgentId || sessionLedgerLineageOf(s) === idx.lineageId);
  const label = sub?.label?.trim();
  return label ? label : null;
}

export interface LineageRow {
  sessionId: string;
  endedAt: number;
  reason: SessionLineageHop['reason'];
  bytes?: number;
  /** 그 대화록의 금고 사본이 있는가 — 마커가 디스크와 맞대 본 값(`mirrored`)으로만 말한다. */
  copy: 'mirrored' | 'indexOnly';
}

/** §7.23 ⑤ 계보 줄 — 탭이 지나온 옛 세션을 최신부터. 사본 여부는 그 칸의 마커(없으면 그 세션의 아무 마커)가 말한다. */
export function lineageRows(
  hops: readonly SessionLineageHop[] | undefined,
  markers: readonly Pick<CompactMarker, 'id' | 'sessionId' | 'mirrored'>[] | undefined,
): LineageRow[] {
  if (!hops || hops.length === 0) return [];
  const list = markers ?? [];
  return [...hops].reverse().map((h) => {
    const own = h.markerId ? list.find((m) => m.id === h.markerId) : undefined;
    const mirrored = own?.mirrored || list.some((m) => m.sessionId === h.sessionId && m.mirrored);
    return {
      sessionId: h.sessionId,
      endedAt: h.endedAt,
      reason: h.reason,
      ...(typeof h.transcriptBytes === 'number' ? { bytes: h.transcriptBytes } : {}),
      copy: mirrored ? 'mirrored' : 'indexOnly',
    };
  });
}

export function rolloverLayerKey(layer: SessionRolloverSwitch['layer']): string {
  return `panel.insurance.ledger.rollover.layer.${layer}`;
}

/**
 * 상태 한 줄에 사유를 붙일까 — 꺼짐은 "꺼짐"이 이미 말하고, 교대가 걸렸거나 설 수 있으면 사유가 없다.
 * 돌려주는 것은 i18n 키(사유 코드 그대로 — 새 코드가 생기면 en 에 줄을 더한다).
 */
export function rolloverReasonKey(status: Pick<SessionRolloverStatus, 'rolling' | 'plan'>): string | null {
  if (status.rolling || status.plan.roll) return null;
  if (status.plan.reason === 'disabled') return null;
  return `panel.insurance.ledger.rollover.reason.${status.plan.reason}`;
}

/** 직접 적기로 쓸 수 있는 종류 — 지시는 사람이 큐로 보내는 것이라 여기서 지어 넣지 않는다(§7.23 ⑤ 결정·금지 한 줄). */
export const LEDGER_MANUAL_KINDS: readonly SessionLedgerEntryKind[] = ['decision', 'prohibition'];
