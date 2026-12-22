/** 프로젝트별 장부 — 비용 지도·감사 기록·컨텍스트 보험·오케스트라·설정 덜어내기. */
import type { OrchestraSummary } from '@vibisual/shared';
import { orchestraSummaryFingerprint } from '@vibisual/shared';
import type { ConfigTrimSummary } from '@vibisual/shared';
import { configTrimSummaryFingerprint } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { auditLogFingerprint, insuranceFingerprint, costMapFingerprint } from './fingerprints.js';
import { API_BASE } from './storeRequests.js';
import type { ProjectCostMap, ProjectAuditLog, AuditBoundaryConfig, ProjectInsuranceLedger } from '@vibisual/shared';
import type { SetGraph } from './graphState.js';

export interface ProjectLedgerSlice {
  // ─── §5.21 비용·토큰 지도 ───
  /** 서버가 접어 준 프로젝트별 비용·토큰 지도. 여기서 다시 더하지 않는다(§3.1). */
  costMaps: ProjectCostMap[];
  applyCostMaps: (list: ProjectCostMap[]) => void;

  // ─── §5.22 권한·감사 경계 ───
  /** 서버가 접어 준 프로젝트별 감사 원장·집계(`counts`). 여기서 다시 세지 않는다(§3.1). */
  auditLogs: ProjectAuditLog[];
  applyAuditLogs: (list: ProjectAuditLog[]) => void;
  /** 감사 타임라인 팝업이 열려 있는가(헤더 방패 필이 토글). */
  auditPopupOpen: boolean;
  setAuditPopupOpen: (open: boolean) => void;
  /** 경계 스위치 갱신(서버가 SSOT — 낙관 반영 없이 응답을 기다린다). */
  setAuditBoundary: (projectName: string, patch: Partial<AuditBoundaryConfig>) => Promise<void>;

  // ─── §5.26 컨텍스트 보험 ───
  /** 서버가 실어 준 보험 원장(최근분 + 감시 등급, 집계 포함 — 다시 세지 않는다 §3.1). 전문(부활 후보 포함)은 팝업이 REST 로 받는다. */
  contextInsurance: ProjectInsuranceLedger[];
  applyContextInsurance: (list: ProjectInsuranceLedger[]) => void;
  /** §7.23 팝업이 열려 있는가(상태바의 컨텍스트 칸이 토글). */
  insurancePopupOpen: boolean;
  /** 열 때 고를 갈피 — IDE 대화의 교대 구분선은 장부(`ledger`)로 연다. `null` = 첫 갈피. */
  insurancePopupTab: 'ledger' | null;
  setInsurancePopupOpen: (open: boolean, tab?: 'ledger') => void;
  /** §5.3 #10-4 — projectName → 오케스트라 요약(서버 권위, 영속 ❌). 키가 없으면 꺼짐. */
  orchestra: Record<string, OrchestraSummary>;
  /** §5.3 #10-4 — graph_snapshot 의 오케스트라 요약 반영. 프로젝트마다 지문이 같으면 그 참조를 그대로 둔다. */
  applyOrchestra: (map: Record<string, OrchestraSummary> | undefined) => void;
  /** §5.3 #10-5 — projectName → 설정 덜어내기 요약(서버 권위, 영속 ❌). 키가 없으면 꺼짐. */
  configTrim: Record<string, ConfigTrimSummary>;
  /** §5.3 #10-5 — graph_snapshot 의 덜어내기 요약 반영. 지문이 같으면 이전 참조를 그대로 둔다. */
  applyConfigTrim: (map: Record<string, ConfigTrimSummary> | undefined) => void;
}

export const createProjectLedgerSlice = (set: SetGraph): ProjectLedgerSlice => ({
  // ─── §5.21 비용·토큰 지도 ───
  costMaps: [],
  applyCostMaps: (list) => set((s) => {
    // 스냅샷은 매 브로드캐스트마다 새 배열을 싣지만 지도는 20초마다만 바뀐다. 참조를 그대로
    // 갈아 끼우면 모든 버블이 브로드캐스트마다 다시 그려지므로, 내용이 같으면 손대지 않는다.
    if (costMapFingerprint(s.costMaps) === costMapFingerprint(list)) return s;
    return { costMaps: list };
  }),

  // ─── §5.22 권한·감사 경계 ───
  auditLogs: [],
  applyAuditLogs: (list) => set((s) => {
    // 원장은 도구 호출이 있을 때만 바뀐다. 내용이 같으면 참조를 갈아 끼우지 않는다
    // (비용 지도와 같은 이유 — 브로드캐스트마다 헤더·팝업이 다시 그려지는 것을 막는다).
    if (auditLogFingerprint(s.auditLogs) === auditLogFingerprint(list)) return s;
    return { auditLogs: list };
  }),
  auditPopupOpen: false,
  setAuditPopupOpen: (open) => set({ auditPopupOpen: open }),

  // ─── §5.26 컨텍스트 보험 ───
  contextInsurance: [],
  applyContextInsurance: (list) => set((s) => {
    if (insuranceFingerprint(s.contextInsurance) === insuranceFingerprint(list)) return s;
    return { contextInsurance: list };
  }),
  insurancePopupOpen: false,
  insurancePopupTab: null,
  setInsurancePopupOpen: (open, tab) => set({ insurancePopupOpen: open, insurancePopupTab: open ? tab ?? null : null }),
  setAuditBoundary: async (projectName, patch) => {
    // 서버가 broadcastSnapshot 하므로 여기서 상태를 직접 만지지 않는다(§3.1).
    await requestNotify(`${API_BASE}/api/audit-boundary/${encodeURIComponent(projectName)}`, 'POST', patch);
  },
  orchestra: {},
  applyOrchestra: (map) => set((s) => {
    // 서버는 매 브로드캐스트마다 새 객체를 싣지만 설정·런은 스위치를 누르거나 지휘 턴이 움직일 때만
    //   바뀐다. 프로젝트마다 지문을 대조해 같은 것은 이전 참조를 그대로 두고, 전부 같으면 set 하지 않는다.
    const incoming = map ?? {};
    const prev = s.orchestra;
    const next: Record<string, OrchestraSummary> = {};
    let changed = Object.keys(prev).length !== Object.keys(incoming).length;
    for (const [name, summary] of Object.entries(incoming)) {
      const old = prev[name];
      if (old && orchestraSummaryFingerprint(old) === orchestraSummaryFingerprint(summary)) {
        next[name] = old;
      } else {
        next[name] = summary;
        changed = true;
      }
    }
    return changed ? { orchestra: next } : s;
  }),
  configTrim: {},
  applyConfigTrim: (map) => set((s) => {
    // 오케스트라와 같은 규칙 — 무변화 프레임은 지문으로 걸러 set 을 건너뛴다.
    const incoming = map ?? {};
    const prev = s.configTrim;
    const next: Record<string, ConfigTrimSummary> = {};
    let changed = Object.keys(prev).length !== Object.keys(incoming).length;
    for (const [name, summary] of Object.entries(incoming)) {
      const old = prev[name];
      if (old && configTrimSummaryFingerprint(old) === configTrimSummaryFingerprint(summary)) {
        next[name] = old;
      } else {
        next[name] = summary;
        changed = true;
      }
    }
    return changed ? { configTrim: next } : s;
  }),
});
