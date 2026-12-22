// §5.26 (F) — 보험 창이 그리는 압축 감시 한 줄. 판정은 서버가 했고, 여기는 어떤 문장과 손잡이를 세울지만 정한다.
import type { CompactWatchLevel, CompactWatchState, ProjectInsuranceLedger } from '@vibisual/shared';
import { filterByScope, type InsuranceScopeLevel, type InsuranceSessionScope } from './insuranceView.js';

type RaisedLevel = Exclude<CompactWatchLevel, 'ok'>;

export interface CompactWatchLine {
  row: CompactWatchState;
  level: RaisedLevel;
  /** 찬 비율(정수). 재지 못했으면 null. */
  percent: number | null;
  /** `send` 보낼 수 있다 · `scheduled` 이미 예약됐다 · `elsewhere` 여기서는 못 보낸다(그 세션의 터미널에서 친다). */
  action: 'send' | 'scheduled' | 'elsewhere';
}

/** 곧 멈출 것이 먼저, 그다음 이미 실패한 것, 마지막이 늦는 것(서버 `compactWatchRank` 와 같은 차례). */
const ORDER: Record<RaisedLevel, number> = { stalled: 0, rejected: 1, overdue: 2 };

export function compactWatchLines(
  ledger: ProjectInsuranceLedger | undefined,
  level: InsuranceScopeLevel,
  scope: InsuranceSessionScope,
): CompactWatchLine[] {
  return filterByScope(ledger?.watch, level, scope)
    .flatMap((row): CompactWatchLine[] => (row.level === 'ok' ? [] : [{
      row,
      level: row.level,
      // 올림하면 99.6% 가 "100% 참"이 된다.
      percent: row.ratio === undefined ? null : Math.floor(row.ratio * 100),
      action: row.compactPending ? 'scheduled' : row.canSendCompact && row.subAgentId ? 'send' : 'elsewhere',
    }]))
    .sort((a, b) => ORDER[a.level] - ORDER[b.level]);
}
