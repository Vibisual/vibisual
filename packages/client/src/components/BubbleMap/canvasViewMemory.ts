import type { XYPosition } from '@xyflow/react';

/** 카메라와 그 카메라가 보던 배치를 함께 복원한다. 서버의 노드 상태는 보관하지 않는다. */
export interface CanvasViewSnapshot {
  viewport: { x: number; y: number; zoom: number };
  positions: Map<string, XYPosition>;
}

type CanvasViewport = CanvasViewSnapshot['viewport'];
interface PositionedNode { id: string; position: XYPosition }

// 창마다 독립된 모듈 메모리. 프리뷰/stub 탭으로 BubbleMap이 언마운트되어도 보던 자리는 남는다.
const windowViewCache = new Map<string, CanvasViewSnapshot>();

/** 경로 대소문자와 세 축을 그대로 보존한다. 구분자가 들어 있는 경로도 서로 충돌하지 않는다. */
export function canvasViewKey(projectId: string | null, folderId: string | null, interiorKind: string | null): string | null {
  return projectId === null ? null : JSON.stringify([projectId, folderId, interiorKind]);
}

/** 휴지통은 종류 하나, 묶음 안(§5.1 #2-1 (B))은 묶음마다 기억한다(나눠 쓰면 한쪽에서 옮긴 화면이 다른 쪽을 덮는다). */
export function interiorViewKeyOf(view: { readonly kind: string; readonly bundleId?: string } | null): string | null {
  if (view === null) return null;
  return view.kind === 'bundle' && view.bundleId ? `bundle:${view.bundleId}` : view.kind;
}

function copySnapshot(snapshot: CanvasViewSnapshot): CanvasViewSnapshot {
  return {
    viewport: { ...snapshot.viewport },
    positions: new Map([...snapshot.positions].map(([id, position]) => [id, { ...position }])),
  };
}

/** 복원을 마친 뷰만 저장 — B 를 기다리는 동안 남은 A 의 카메라는 B 것이 아니다. settle 은 복원·최초 정렬이 끝난 뒤에 부른다. */
export class CanvasViewMemory {
  private currentKey: string | null = null;
  private isSettled = false;

  constructor(private readonly cache: Map<string, CanvasViewSnapshot> = windowViewCache) {}

  get key(): string | null { return this.currentKey; }
  get settled(): boolean { return this.isSettled; }

  read(key: string | null): CanvasViewSnapshot | undefined {
    const saved = key === null ? undefined : this.cache.get(key);
    return saved ? copySnapshot(saved) : undefined;
  }

  /** 보고 있지 않은 화면의 자리를 고친다 — 돌아가면 이 자리다. 기억이 없으면 서버 자리가 이미 정답이다. */
  patchPositions(key: string, next: (positions: ReadonlyMap<string, XYPosition>) => ReadonlyMap<string, XYPosition>): void {
    const saved = this.cache.get(key);
    if (!saved) return;
    for (const [id, position] of next(saved.positions)) saved.positions.set(id, { ...position });
  }

  /** Other projects can change while away; retain cameras, but re-read their server layouts. */
  clearPositions(): void {
    for (const saved of this.cache.values()) saved.positions.clear();
  }

  enter(key: string | null, viewport: CanvasViewport | null | undefined, nodes: readonly PositionedNode[]): CanvasViewSnapshot | undefined {
    if (key === this.currentKey) return this.read(key);
    this.remember(viewport, nodes);
    this.currentKey = key;
    this.isSettled = false;
    return this.read(key);
  }

  remember(viewport: CanvasViewport | null | undefined, nodes: readonly PositionedNode[]): void {
    if (!this.isSettled || this.currentKey === null || !viewport) return;
    this.cache.set(this.currentKey, {
      viewport: { ...viewport },
      positions: new Map(nodes.map((node) => [node.id, { ...node.position }])),
    });
  }

  settle(key: string | null): void {
    if (key !== null && key === this.currentKey) this.isSettled = true;
  }

  leave(viewport: CanvasViewport | null | undefined, nodes: readonly PositionedNode[]): void {
    this.remember(viewport, nodes);
    this.currentKey = null;
    this.isSettled = false;
  }
}
