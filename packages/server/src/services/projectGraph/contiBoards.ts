/** 콘티 보드와 진행 중인 콘티 작업(§5.13). */
import type { Conti, ContiFrame, ContiElement, ActiveContiWork, ContiRenderLink, StoryboardPresetId, ContiWorkSource } from '@vibisual/shared';
import { VersionedMap } from '../versionedMap.js';
import type { ProjectGraph } from '../projectGraph.js';

/** 이 묶음이 그래프에서 빌려 쓰는 것. */
type ContiBoardsHost = Pick<ProjectGraph, 'memoSlice' | 'bumpMutationVersion'>;

export class ContiBoards {
  constructor(private readonly graph: ContiBoardsHost) {}

  /** §5.3 #28 — 콘티(contiId → Conti). 에이전트 cascade 삭제. */
  contis = new VersionedMap<string, Conti>();

  /** §5.3 #28 (L) — 콘티 인플라이트 작업 추적. 트리거 측에서 workId 발급, 첫 응답에 contiId 머지. 영속화 ❌. */
  activeContiWork = new VersionedMap<string, ActiveContiWork>();

  // §5.3 #28 — 콘티(Conti)

  /** 콘티 단건 조회 */
  getConti(id: string): Conti | undefined {
    return this.contis.get(id);
  }

  /** 모든 콘티 (snapshot/checkpoint 직렬화 공통) */
  getContis(): Conti[] {
    return [...this.contis.values()];
  }

  /** agentId 가 소유한 콘티 (createdAt asc) */
  getContisByAgent(agentId: string): Conti[] {
    return [...this.contis.values()]
      .filter((c) => c.agentId === agentId)
      .sort((a, b) => a.createdAt - b.createdAt);
  }

  /** 콘티 신규 추가 (id 는 미리 발급됨, ContiManager.contiId.conti() 또는 호출자 발급) */
  addConti(c: Conti): void {
    this.contis.set(c.id, c);
  }

  /** 콘티 삭제 */
  deleteConti(id: string): boolean {
    return this.contis.delete(id);
  }

  /** 콘티에 frame append. 반환=신규 frame. id 는 호출자 발급. */
  addContiFrame(contiId: string, frame: ContiFrame): ContiFrame | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.frames.push(frame);
    return frame;
  }

  /** 콘티 frame 인덱스 기반 삭제 */
  deleteContiFrame(contiId: string, frameIndex: number): boolean {
    const c = this.contis.get(contiId);
    if (!c) return false;
    if (frameIndex < 0 || frameIndex >= c.frames.length) return false;
    c.frames.splice(frameIndex, 1);
    return true;
  }

  /** §5.3 #28 — 드래그앤드롭 순서 변경. 같은 인덱스·범위 밖이면 무동작. */
  moveContiFrame(contiId: string, fromIndex: number, toIndex: number): boolean {
    const c = this.contis.get(contiId);
    if (!c) return false;
    if (fromIndex < 0 || fromIndex >= c.frames.length) return false;
    if (toIndex < 0 || toIndex >= c.frames.length) return false;
    if (fromIndex === toIndex) return false;
    const [moved] = c.frames.splice(fromIndex, 1);
    if (!moved) return false;
    c.frames.splice(toIndex, 0, moved);
    c.updatedAt = Date.now();
    return true;
  }

  /** 콘티 frame title/action patch (LLM 미경유) */
  patchContiFrame(
    contiId: string,
    frameIndex: number,
    updates: { title?: string; action?: string },
  ): ContiFrame | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames[frameIndex];
    if (!f) return null;
    if (updates.title !== undefined) f.title = updates.title.slice(0, 200);
    if (updates.action !== undefined) f.action = updates.action.slice(0, 400);
    return f;
  }

  /** 콘티 element 단건 교체 (LLM patch 결과 적용) */
  replaceContiElement(
    contiId: string,
    frameId: string,
    elementId: string,
    next: ContiElement,
  ): ContiElement | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames.find((x) => x.id === frameId);
    if (!f) return null;
    const idx = f.elements.findIndex((e) => e.id === elementId);
    if (idx < 0) return null;
    f.elements[idx] = next;
    return next;
  }

  /** 콘티 element 단건 조회 — patch LLM 호출 전 현재값 확보용 */
  findContiElement(
    contiId: string,
    frameId: string,
    elementId: string,
  ): { conti: Conti; frame: ContiFrame; element: ContiElement } | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    const f = c.frames.find((x) => x.id === frameId);
    if (!f) return null;
    const e = f.elements.find((x) => x.id === elementId);
    if (!e) return null;
    return { conti: c, frame: f, element: e };
  }

  /** snapshot/checkpoint 직렬화 (Object) */
  getContisRecord(): Record<string, Conti> {
    // §9 (2d) — 얕은 사본. 콘티는 `c.frames.push` 처럼 제자리로 많이 바뀌는데, 그 값들은
    //   공유 참조라 memo 가 걸려도 내용은 최신이다. memo 가 막는 것은 순회 비용뿐.
    return this.graph.memoSlice('contis', this.contis, () => Object.fromEntries(this.contis));
  }

  /** §5.3 #28 (L) — 수정 시 frames 통째 교체. title 도 갱신, updatedAt 만 bump(id/agentId/workId/createdAt 보존). */
  updateContiFrames(contiId: string, frames: ContiFrame[], title?: string): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.frames = frames;
    if (title !== undefined) c.title = title.slice(0, 200);
    c.updatedAt = Date.now();
    return c;
  }

  /** §5.13 (Q) — `updatedAt` 은 건드리지 않는다: "edited" 마커는 컷 변경을 뜻해, 판형만 고른 콘티가 고쳐진 것처럼 보이면 안 된다. */
  setContiPreset(contiId: string, presetId: StoryboardPresetId): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.presetId = presetId;
    this.graph.bumpMutationVersion();
    return c;
  }

  /** §5.13 (Q) — 마지막 한 건만 든다. 쌓으면 체크포인트가 이력으로 부푼다(§3.2.3) — 지난 문서는 앱 쪽 목록에 있다. */
  setContiRenderLink(contiId: string, link: ContiRenderLink): Conti | null {
    const c = this.contis.get(contiId);
    if (!c) return null;
    c.render = link;
    this.graph.bumpMutationVersion();
    return c;
  }

  /** §5.3 #28 (L) — 콘티 작업 트래커. */
  getActiveContiWork(agentId: string): ActiveContiWork | undefined {
    return this.activeContiWork.get(agentId);
  }

  /** 모든 인플라이트 작업 (snapshot 직렬화용) */
  getActiveContiWorkRecord(): Record<string, ActiveContiWork> {
    return this.graph.memoSlice('activeContiWork', this.activeContiWork, () =>
      Object.fromEntries(this.activeContiWork));
  }

  /** 작업 시작 — workId 발급 후 트래커에 저장. 이미 있으면 덮어쓰지 않고 기존 반환. */
  startContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork {
    const existing = this.activeContiWork.get(agentId);
    if (existing) return existing;
    const work: ActiveContiWork = {
      workId: `work-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
      source,
      startedAt: Date.now(),
    };
    this.activeContiWork.set(agentId, work);
    return work;
  }

  /** 첫 응답으로 Conti 가 만들어진 뒤 호출 — contiId 머지. */
  attachContiIdToWork(agentId: string, contiId: string): boolean {
    const w = this.activeContiWork.get(agentId);
    if (!w) return false;
    w.contiId = contiId;
    return true;
  }

  /** 사용자가 명시적으로 새 콘티 작업을 시작하고 싶을 때 호출 — 기존 트래커 항목 폐기 후 새로 발급. */
  resetContiWork(agentId: string, source: ContiWorkSource): ActiveContiWork {
    this.activeContiWork.delete(agentId);
    return this.startContiWork(agentId, source);
  }
}
