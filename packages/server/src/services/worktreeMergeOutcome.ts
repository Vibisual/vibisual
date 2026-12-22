/** 워크트리 합치기의 결과 — 합치기 경로와 검수 승인이 같은 모양을 읽는다(§7.6 · §5.16). */
export type WorktreeMergeOutcome =
  | { ok: true; branch: string }
  | {
      ok: false;
      httpStatus: number;
      step: 'resolve' | 'precheck' | 'merge';
      error: string;
      branch?: string;
      files?: string[];
      conflicts?: string[];
      ownerAgentId?: string;
      stderr?: string;
    };
