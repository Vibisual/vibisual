/** 세션 탭마다 하나인 반복 실행 설정과 진행(§5.5 #17-11). */
import type { SessionLoop } from '@vibisual/shared';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type SessionLoopsHost = Pick<ProjectGraph, 'bumpMutationVersion' | 'memoSlice'>;

export class SessionLoops {
  constructor(private readonly graph: SessionLoopsHost) {}

  /** §5.5 #17-11 — 세션 반복 실행(루프) 설정. 키가 세션 탭 ID 라 탭마다 반복 명령이 다르다. 영속 — 재시작 뒤에도 이어진다(발사·정지 판단은 index.ts 런타임). */
  sessionLoops = new VersionedMap<string, SessionLoop>();

  // §5.5 #17-11 — 세션 반복 실행(루프)

  /** 한 세션 탭의 루프 설정 (없으면 undefined). */
  getSessionLoop(subAgentId: string): SessionLoop | undefined {
    return this.sessionLoops.get(subAgentId);
  }

  /** 루프 설정 저장(생성/전체 교체). 호출자가 이미 정규화한 값을 넣는다. */
  setSessionLoop(loop: SessionLoop): void {
    this.sessionLoops.set(loop.subAgentId, loop);
    this.graph.bumpMutationVersion();
  }

  /** 루프 부분 갱신 (진행 카운트·상태·타이머 필드). 대상이 없으면 undefined. */
  updateSessionLoop(subAgentId: string, patch: Partial<SessionLoop>): SessionLoop | undefined {
    const cur = this.sessionLoops.get(subAgentId);
    if (!cur) return undefined;
    const next: SessionLoop = { ...cur, ...patch, updatedAt: Date.now() };
    this.sessionLoops.set(subAgentId, next);
    this.graph.bumpMutationVersion();
    return next;
  }

  /** 루프 설정 삭제 (세션 탭 닫힘/사용자 삭제). 지웠으면 true. */
  deleteSessionLoop(subAgentId: string): boolean {
    if (!this.sessionLoops.delete(subAgentId)) return false;
    this.graph.bumpMutationVersion();
    return true;
  }

  /** 한 에이전트에 속한 루프 전부 (전체 중지·에이전트 제거 시 순회용). */
  getSessionLoopsForAgent(agentId: string): SessionLoop[] {
    const out: SessionLoop[] = [];
    for (const loop of this.sessionLoops.values()) {
      if (loop.agentId === agentId) out.push(loop);
    }
    return out;
  }

  /** 한 에이전트의 루프 전부 삭제 (에이전트 영구 제거). 지운 subAgentId 목록. */
  deleteSessionLoopsForAgent(agentId: string): string[] {
    const removed: string[] = [];
    for (const [subId, loop] of this.sessionLoops) {
      if (loop.agentId === agentId) removed.push(subId);
    }
    for (const subId of removed) this.sessionLoops.delete(subId);
    if (removed.length > 0) this.graph.bumpMutationVersion();
    return removed;
  }

  /** 루프 전체 맵 (broadcast 스냅샷/체크포인트용). 빈 맵이면 undefined. */
  getSessionLoopsRecord(): Record<string, SessionLoop> | undefined {
    // §9 (2d) — 루프는 항상 `set` 으로 통째 교체된다(`setSessionLoop`/`updateSessionLoop`).
    //   그래서 맵 버전이 곧 이 사본의 유효기간이다.
    return this.graph.memoSlice('sessionLoops', this.sessionLoops, () => {
      if (this.sessionLoops.size === 0) return undefined;
      const out: Record<string, SessionLoop> = {};
      for (const [k, v] of this.sessionLoops) out[k] = { ...v };
      return out;
    });
  }
}
