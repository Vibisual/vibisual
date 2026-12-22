/** 스냅샷이 실어 온 범위(프로젝트·폴더)와 전체 척도. */
import { structuralShare } from '../structuralShare.js';
import type { GraphState } from './graphState.js';
import type { ProjectAgentCounts } from '@vibisual/shared';
import type { SetGraph } from './graphState.js';

export interface SnapshotScopeSlice {
  /** §9 — 프로젝트별 에이전트 집계. 구독 범위 밖 프로젝트도 든다 — 배경 탭 배지가 0 이 되지 않게 서버가 늘 전량을 싣는 유일한 슬라이스. */
  projectAgentCounts: Record<string, ProjectAgentCounts>;
  /** 스냅샷에서 받은 프로젝트별 집계를 반영(별도 액션 — loadSnapshot 위치 인자 ❌). */
  applyProjectAgentCounts: (counts: Record<string, ProjectAgentCounts>) => void;
  /** §9 폴더 스코프 — 서버가 전량으로 잰 척도 둘(좁힌 스냅샷으로 재면 폴더를 드나들 때마다 크기·색이 바뀐다). **`loadSnapshot` 뒤에 부를 것.** */
  applySnapshotScales: (
    fileSizeRange: { min: number; max: number } | undefined,
    readCountMaxByProject: Record<string, number> | undefined,
    writeCountMaxByProject: Record<string, number> | undefined,
    readCountQuantilesByProject?: Record<string, number[]> | undefined,
    writeCountQuantilesByProject?: Record<string, number[]> | undefined,
  ) => void;
  /** §9 — 마지막 스냅샷의 구독 범위(null = 전량). "아직 안 옴"과 "원래 빔"을 가르는 값 — 판정은 `canvasLoading.ts` 단독. */
  snapshotScope: string[] | null;
  /** 이 창이 서버 스냅샷을 한 번이라도 받았는가. 부팅 첫 화면과 "빈 프로젝트"를 구분한다. */
  snapshotReceived: boolean;
  /** 스냅샷에서 받은 구독 범위를 반영(별도 액션 — loadSnapshot 위치 인자 ❌). */
  applySnapshotScope: (scope: string[] | undefined) => void;
  /** §9 폴더 스코프 — 마지막 스냅샷의 폴더 범위(null = 전량). 막 들어간 폴더와 원래 빈 폴더를 가른다(판정은 `canvasLoading.ts`). */
  snapshotFolderScope: string[] | null;
  /** 스냅샷에서 받은 폴더 범위를 반영. */
  applySnapshotFolderScope: (scope: string[] | undefined) => void;
}

export const createSnapshotScopeSlice = (set: SetGraph): SnapshotScopeSlice => ({
  projectAgentCounts: {},
  applyProjectAgentCounts: (counts) => set((s) => ({
    // 내용이 그대로면 이전 참조를 유지한다(구조적 공유) — 탭바가 스냅샷마다 다시 그리지 않게.
    projectAgentCounts: structuralShare(s.projectAgentCounts, counts),
  })),

  applySnapshotScales: (
    fileSizeRange,
    readCountMaxByProject,
    writeCountMaxByProject,
    readCountQuantilesByProject,
    writeCountQuantilesByProject,
  ) => set((s) => {
    const out: Partial<GraphState> = {};
    if (fileSizeRange
      && (fileSizeRange.min !== s.fileSizeRange.min || fileSizeRange.max !== s.fileSizeRange.max)) {
      out.fileSizeRange = fileSizeRange;
    }
    // 활성 프로젝트가 아직 안 정해졌으면 클라가 쓰던 규칙 그대로 **전부**를 대상으로 잰다 —
    //   그때는 가장 큰 값을 낸 프로젝트가 척도의 주인이고, **분포도 그 프로젝트 것을 쓴다**
    //   (최대값과 분포가 서로 다른 프로젝트에서 오면 색과 눈금이 다른 척도를 본다).
    const ownerOf = (byProject: Record<string, number>): string | null => {
      if (s.activeProject !== null) return s.activeProject;
      let best: string | null = null;
      let bestMax = -1;
      for (const [name, max] of Object.entries(byProject)) {
        if (max > bestMax) { bestMax = max; best = name; }
      }
      return best;
    };
    const readOwner = readCountMaxByProject ? ownerOf(readCountMaxByProject) : null;
    const writeOwner = writeCountMaxByProject ? ownerOf(writeCountMaxByProject) : null;
    if (readCountMaxByProject) {
      const max = readOwner === null ? 0 : (readCountMaxByProject[readOwner] ?? 0);
      if (max !== s.readCountRange.max) out.readCountRange = { max };
    }
    // §5.24 축 토글 — 쓰기 축도 같은 규칙. 구버전 서버가 안 실어 주면 클라가 잰 값이 그대로 산다.
    if (writeCountMaxByProject) {
      const max = writeOwner === null ? 0 : (writeCountMaxByProject[writeOwner] ?? 0);
      if (max !== s.writeCountRange.max) out.writeCountRange = { max };
    }
    // §5.24 `quantile` 곡선의 분포 — 표본이 그대로면 **참조까지 그대로**여야 한다(§9). 배열이라
    //   매 스냅샷 새 객체가 오는데, 그걸 그냥 담으면 곡선을 안 쓰는 사용자도 매번 리렌더한다.
    if (readCountQuantilesByProject) {
      const next = (readOwner === null ? undefined : readCountQuantilesByProject[readOwner]) ?? [];
      const shared = structuralShare(s.readCountQuantiles, next);
      if (!Object.is(shared, s.readCountQuantiles)) out.readCountQuantiles = shared;
    }
    if (writeCountQuantilesByProject) {
      const next = (writeOwner === null ? undefined : writeCountQuantilesByProject[writeOwner]) ?? [];
      const shared = structuralShare(s.writeCountQuantiles, next);
      if (!Object.is(shared, s.writeCountQuantiles)) out.writeCountQuantiles = shared;
    }
    return out;
  }),

  snapshotScope: null,
  snapshotReceived: false,
  applySnapshotScope: (scope) => set((s) => {
    const next = scope ?? null;
    // 같은 범위면 참조를 유지한다 — 이 값을 구독하는 쪽이 스냅샷 주기마다 깨어나지 않게.
    const same = next === null
      ? s.snapshotScope === null
      : s.snapshotScope !== null
        && s.snapshotScope.length === next.length
        && s.snapshotScope.every((n, i) => n === next[i]);
    if (same && s.snapshotReceived) return {};
    return { ...(same ? {} : { snapshotScope: next }), snapshotReceived: true };
  }),

  snapshotFolderScope: null,
  applySnapshotFolderScope: (scope) => set((s) => {
    const next = scope ?? null;
    // 같은 이유로 참조를 유지한다 — 폴더를 옮기지 않는 한 스냅샷마다 이 값이 새것이면 안 된다.
    const same = next === null
      ? s.snapshotFolderScope === null
      : s.snapshotFolderScope !== null
        && s.snapshotFolderScope.length === next.length
        && s.snapshotFolderScope.every((n, i) => n === next[i]);
    return same ? {} : { snapshotFolderScope: next };
  }),
});
