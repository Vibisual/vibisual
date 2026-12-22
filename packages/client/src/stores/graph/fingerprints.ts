/** 내용이 그대로인 프레임을 거르는 지문. */
import type { ProjectCostMap, ProjectAuditLog, ProjectInsuranceLedger } from '@vibisual/shared';

/**
 * §5.21 — 비용 지도가 실제로 달라졌는지 판별하는 지문.
 * 프로젝트별 갱신 시각과 줄 수만 보면 충분하다 — 값이 바뀌면 서버가 updatedAt 을 올린다.
 */
/**
 * §5.22 — 감사 원장 지문. 프로젝트별 갱신 시각과 줄 수·집계만 보면 충분하다
 * (결정이 적히면 `counts` 가 움직이고, 줄이 늘면 길이가 움직인다).
 */
export function auditLogFingerprint(list: readonly ProjectAuditLog[]): string {
  return list
    .map((l) => `${l.projectName}:${l.updatedAt}:${l.entries.length}:${l.counts.denied}:${l.counts.escalated}:${l.boundary.escalateRisky ? 1 : 0}`)
    .join('|');
}

/**
 * §5.26 — 보험 원장 지문. 사본은 도구 호출마다 늘지만 화면이 바뀌는 축은 **개수와 등급**뿐이라
 * 그 둘만 본다(감사 원장·비용 지도와 같은 이유 — 브로드캐스트마다 팝업이 다시 그려지지 않게).
 */
export function insuranceFingerprint(list: readonly ProjectInsuranceLedger[]): string {
  return list
    .map((l) => `${l.projectName}:${l.updatedAt}:${l.counts.markers}:${l.counts.preimages}`
      + `:${l.counts.failedCompacts}:${l.counts.restorable}`
      + `:${(l.watch ?? []).map((w) => `${w.sessionId}${w.level}`).join(',')}`
      // §5.26 (I) — 세션별 실패 건수도 지문에 넣는다. 상태바가 이 축을 그리는데 여기 없으면,
      //   프로젝트 합계가 그대로인 채 세션 사이에서만 옮겨간 변화(보존 축이 옛 마커를 걷을 때
      //   실제로 난다)가 화면에 영영 안 닿는다.
      + `:${(l.sessionCounts ?? []).map((c) => `${c.sessionId}${c.failedCompacts}`).join(',')}`)
    .join('|');
}

export function costMapFingerprint(list: readonly ProjectCostMap[]): string {
  return list.map((m) => `${m.projectName}:${m.updatedAt}:${m.sessions.length}:${m.agents.length}`).join('|');
}
