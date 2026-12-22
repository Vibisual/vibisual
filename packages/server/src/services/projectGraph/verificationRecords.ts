/** 에이전트의 검증 실행 기록과 시연 녹화. */
import type { VerificationRun, VerificationDemo } from '@vibisual/shared';
import { VERIFICATION_RUNS_MAX_PER_SESSION, VERIFICATION_DEMO_MAX_PER_SESSION } from '@vibisual/shared';
import { normalizeVerificationDemo } from '../sessionRecordNormalize.js';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type VerificationRecordsHost = Pick<ProjectGraph, 'bumpMutationVersion' | 'memoSlice'>;

export class VerificationRecords {
  constructor(private readonly graph: VerificationRecordsHost) {}

  /**
   * §5.5 #17-35 — 검증 실행 이력(세션 탭 키, 최신이 앞). `VERIFICATION_RUNS_MAX_PER_SESSION` 건에서 자른다(안 막으면 체크포인트가 무한히 자란다 — §9).
   * 영속 — identity.json 은 아니다(실행 기록 ≠ 정체성).
   */
  verificationRuns = new VersionedMap<string, VerificationRun[]>();
  /**
   * §5.5 #17-35 ⑧ — 시연(재현 절차) 목록(세션 탭 키, 최신이 앞, 세션당 `VERIFICATION_DEMO_MAX_PER_SESSION`). 단계 문장·프레임 경로만 든다(⑧-2).
   * 그림 폴더(`.vibisual/verify-demos/`)는 삭제 경로가 지운다.
   */
  verificationDemos = new VersionedMap<string, VerificationDemo[]>();

  // ─── §5.5 #17-35 — 검증(Verify) ───

  /** 한 세션 탭의 검증 이력(최신 우선). 없으면 빈 배열. */
  getVerificationRuns(subAgentId: string): VerificationRun[] {
    return this.verificationRuns.get(subAgentId) ?? [];
  }

  /**
   * 그 탭에서 아직 안 끝난 검증(있으면).
   * 겹쳐 쏘지 않기 위한 판정 — 루프의 "큐에 안 끝난 명령이 있으면 쏘지 않는다"와 같은 규율.
   */
  getActiveVerificationRun(subAgentId: string): VerificationRun | undefined {
    return this.getVerificationRuns(subAgentId).find((r) => r.status === 'queued' || r.status === 'running');
  }

  /** 검증 한 건 추가(최신이 앞). 세션당 상한을 넘으면 오래된 것부터 잘린다. */
  addVerificationRun(run: VerificationRun): VerificationRun {
    const list = this.verificationRuns.get(run.subAgentId) ?? [];
    const next = [run, ...list].slice(0, VERIFICATION_RUNS_MAX_PER_SESSION);
    this.verificationRuns.set(run.subAgentId, next);
    this.graph.bumpMutationVersion();
    return run;
  }

  /** id 로 찾기 — REST 는 subAgentId 를 모르고 들어온다. */
  findVerificationRun(runId: string): VerificationRun | undefined {
    for (const list of this.verificationRuns.values()) {
      const hit = list.find((r) => r.id === runId);
      if (hit) return hit;
    }
    return undefined;
  }

  /** 검증 부분 갱신(상태·판정·증거). 대상이 없으면 undefined. */
  updateVerificationRun(runId: string, patch: Partial<VerificationRun>): VerificationRun | undefined {
    for (const [subId, list] of this.verificationRuns) {
      const idx = list.findIndex((r) => r.id === runId);
      if (idx < 0) continue;
      const next: VerificationRun = { ...list[idx]!, ...patch };
      const copy = [...list];
      copy[idx] = next;
      this.verificationRuns.set(subId, copy);
      this.graph.bumpMutationVersion();
      return next;
    }
    return undefined;
  }

  /** 검증 한 줄 삭제(사용자가 목록에서 지움). 지웠으면 true. */
  deleteVerificationRun(runId: string): boolean {
    for (const [subId, list] of this.verificationRuns) {
      const next = list.filter((r) => r.id !== runId);
      if (next.length === list.length) continue;
      if (next.length === 0) this.verificationRuns.delete(subId);
      else this.verificationRuns.set(subId, next);
      this.graph.bumpMutationVersion();
      return true;
    }
    return false;
  }

  /** 한 에이전트의 검증 전부 삭제(에이전트 영구 제거). 지운 건수. */
  deleteVerificationRunsForAgent(agentId: string): number {
    let removed = 0;
    for (const [subId, list] of [...this.verificationRuns]) {
      const next = list.filter((r) => r.agentId !== agentId);
      if (next.length === list.length) continue;
      removed += list.length - next.length;
      if (next.length === 0) this.verificationRuns.delete(subId);
      else this.verificationRuns.set(subId, next);
    }
    if (removed > 0) this.graph.bumpMutationVersion();
    return removed;
  }

  /** 검증 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getVerificationRunsRecord(): Record<string, VerificationRun[]> | undefined {
    // §9 (2d) — 이 슬라이스는 **깊은 사본**이라 제자리 변경이 사본에 안 비친다.
    //   갱신 경로는 전부 `set` 을 타지만(`updateVerificationRun` 은 배열을 복사해 다시 넣는다)
    //   그것만 믿지 않는다 — `SLICE_MEMO_TTL` 이 둘째 층이다.
    return this.graph.memoSlice('verificationRuns', this.verificationRuns, () => {
      if (this.verificationRuns.size === 0) return undefined;
      const out: Record<string, VerificationRun[]> = {};
      for (const [k, v] of this.verificationRuns) out[k] = v.map((r) => ({ ...r, attempts: [...r.attempts] }));
      return out;
    });
  }

  // §5.5 #17-35 ⑨ — 시연(재현 절차). 검증 이력과 같은 모양이지만 디스크 그림이 딸려 있어, 잘리거나 지워지는 경로는 "지워진 레코드"를 돌려주고
  // 프레임 폴더는 호출자(서버)가 지운다 — 이 클래스는 파일시스템을 안 만진다(§3.1).

  /** 한 세션 탭의 시연 목록(최신 우선). 없으면 빈 배열. */
  getVerificationDemos(subAgentId: string): VerificationDemo[] {
    return this.verificationDemos.get(subAgentId) ?? [];
  }

  /** 시연 한 건 추가(최신이 앞). 상한을 넘겨 **밀려난 것들**을 돌려준다(그림 정리는 호출자 몫). */
  addVerificationDemo(demo: VerificationDemo): VerificationDemo[] {
    const list = this.verificationDemos.get(demo.subAgentId) ?? [];
    const all = [demo, ...list];
    this.verificationDemos.set(demo.subAgentId, all.slice(0, VERIFICATION_DEMO_MAX_PER_SESSION));
    this.graph.bumpMutationVersion();
    return all.slice(VERIFICATION_DEMO_MAX_PER_SESSION);
  }

  /** id 로 찾기 — REST 는 subAgentId 를 모르고 들어온다. */
  findVerificationDemo(demoId: string): VerificationDemo | undefined {
    for (const list of this.verificationDemos.values()) {
      const hit = list.find((d) => d.id === demoId);
      if (hit) return hit;
    }
    return undefined;
  }

  /** 시연 부분 갱신(이름·단계·기대 결과 고치기). 대상이 없으면 undefined. */
  updateVerificationDemo(demoId: string, patch: Partial<VerificationDemo>): VerificationDemo | undefined {
    for (const [subId, list] of this.verificationDemos) {
      const idx = list.findIndex((d) => d.id === demoId);
      if (idx < 0) continue;
      const next = normalizeVerificationDemo({ ...list[idx]!, ...patch });
      const copy = [...list];
      copy[idx] = next;
      this.verificationDemos.set(subId, copy);
      this.graph.bumpMutationVersion();
      return next;
    }
    return undefined;
  }

  /** 시연 한 건 삭제. **지운 레코드**를 돌려준다(호출자가 그 프레임 폴더를 지운다). */
  deleteVerificationDemo(demoId: string): VerificationDemo | undefined {
    for (const [subId, list] of this.verificationDemos) {
      const hit = list.find((d) => d.id === demoId);
      if (!hit) continue;
      const next = list.filter((d) => d.id !== demoId);
      if (next.length === 0) this.verificationDemos.delete(subId);
      else this.verificationDemos.set(subId, next);
      this.graph.bumpMutationVersion();
      return hit;
    }
    return undefined;
  }

  /** 한 에이전트의 시연 전부 삭제(에이전트 영구 제거). 지운 레코드들. */
  deleteVerificationDemosForAgent(agentId: string): VerificationDemo[] {
    const removed: VerificationDemo[] = [];
    for (const [subId, list] of [...this.verificationDemos]) {
      const next = list.filter((d) => d.agentId !== agentId);
      if (next.length === list.length) continue;
      for (const d of list) if (d.agentId === agentId) removed.push(d);
      if (next.length === 0) this.verificationDemos.delete(subId);
      else this.verificationDemos.set(subId, next);
    }
    if (removed.length > 0) this.graph.bumpMutationVersion();
    return removed;
  }

  /** 시연 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getVerificationDemosRecord(): Record<string, VerificationDemo[]> | undefined {
    // §9 (2d) — `verificationRuns` 와 같은 규약(깊은 사본 + TTL 둘째 층).
    return this.graph.memoSlice('verificationDemos', this.verificationDemos, () => {
      if (this.verificationDemos.size === 0) return undefined;
      const out: Record<string, VerificationDemo[]> = {};
      for (const [k, v] of this.verificationDemos) {
        out[k] = v.map((d) => ({ ...d, steps: [...d.steps], frames: [...d.frames] }));
      }
      return out;
    });
  }
}
