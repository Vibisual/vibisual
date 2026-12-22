import { useCallback, useEffect } from 'react';
import { type Node, type XYPosition } from '@xyflow/react';
import type { BubbleData, BubbleType } from '@vibisual/shared';
import { COMMENT_BOX_DEFAULTS, SATELLITE_ORBIT_GAP, SATELLITE_TYPES } from '@vibisual/shared';
import { isBundleNodeId } from '../../../utils/constellationView.js';
import { isProjectFolderNodeId } from '../../../utils/projectFolderView.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import type { MutableRefObject, Dispatch, SetStateAction } from 'react';

interface CommentBoxMembershipDeps {
  readonly satInfosRef: MutableRefObject<{ parentId: string; bubble: BubbleData; }[]>;
  readonly flowNodesRef: MutableRefObject<Node[]>;
  readonly setFlowNodes: Dispatch<SetStateAction<Node[]>>;
  readonly positionsRef: MutableRefObject<Map<string, XYPosition>>;
  readonly onSatelliteDrag: (id: string, x: number, y: number) => void;
  readonly onSatelliteDragStop: (id: string, opts?: { keepDistance?: boolean; }) => void;
  readonly activeProject: string | null;
  readonly recomputeAllBoxesRef: MutableRefObject<() => void>;
}

/** 주석 상자 안에 든 버블 목록을 자리로 다시 센다. */
export function useCommentBoxMembership({
  satInfosRef, flowNodesRef, setFlowNodes, positionsRef, onSatelliteDrag, onSatelliteDragStop, activeProject,
  recomputeAllBoxesRef,
}: CommentBoxMembershipDeps) {
  // 선택 + dismiss는 BubbleNode의 pointerDown에서 처리 (click보다 확실)

  /**
   * Comment Box 멤버십의 단일 진실 — 박스 자식이 바뀔 수 있는 모든 시점에 이것만 부른다(바뀐 때만 PATCH). 후보 = 영역 안 노드, 위성은 부모도 후보일 때만 자식.
   * PATCH 에 x/y/width/height 도 실어 멱등하게 — 다른 PATCH 와 순서가 바뀌어도 서버 최종 상태가 같다(박스 튐 방지).
   */
  const recomputeBoxMembership = useCallback((boxId: string) => {
    const store = useGraphStore.getState();
    const box = store.commentBoxes.find((b) => b.id === boxId);
    if (!box) return;
    const m = COMMENT_BOX_DEFAULTS.MEMBERSHIP_MARGIN;
    const isInside = (nx: number, ny: number, w: number, h: number): boolean => {
      const cx = nx + w / 2;
      const cy = ny + h / 2;
      return (
        cx >= box.x + m &&
        cy >= box.y + m &&
        cx <= box.x + box.width - m &&
        cy <= box.y + box.height - m
      );
    };

    // 위성 → 부모 역색인 — store.satellites + 현재 뷰의 satInfosRef 합쳐 빌드.
    const parentByChildId = new Map<string, string>();
    for (const [parentId, sats] of Object.entries(store.satellites)) {
      for (const sat of sats) parentByChildId.set(sat.id, parentId);
    }
    for (const info of satInfosRef.current) parentByChildId.set(info.bubble.id, info.parentId);

    // (a) 영역 안에 들어와 있는 비-코멘트박스 노드 전부 후보 수집.
    const spatialInside = new Set<string>();
    const bubbleTypeById = new Map<string, BubbleType>();
    for (const n of flowNodesRef.current) {
      if (n.type === 'commentBox') continue;
      const w = n.measured?.width ?? (n.width ?? 80);
      const h = n.measured?.height ?? (n.height ?? 80);
      const bt = (n.data as unknown as BubbleData | undefined)?.bubbleType;
      if (bt) bubbleTypeById.set(n.id, bt);
      if (isInside(n.position.x, n.position.y, w, h)) spatialInside.add(n.id);
    }

    // (b) 부모 규칙 — 위성은 부모가 같은 후보 집합에 있을 때만 통과.
    //     parentByChildId 에 없어도 bubbleType 이 SATELLITE_TYPES 면 보수적 orphan 처리.
    const finalChildNodeIds: string[] = [];
    for (const id of spatialInside) {
      // §5.1 #2-1 (B) — 묶음 버블은 화면이 짓는 자리라 멤버로 싣지 않는다(구성 파일의 부모 판정에는 남는다).
      if (isBundleNodeId(id) || isProjectFolderNodeId(id)) continue;
      const pid = parentByChildId.get(id);
      if (pid) {
        if (!spatialInside.has(pid)) continue; // 위성: 부모가 박스 안에 없음 → 제외
      } else {
        const bt = bubbleTypeById.get(id);
        if (bt && SATELLITE_TYPES.has(bt)) continue; // 위성 타입인데 부모 매핑 없음 → 제외
      }
      finalChildNodeIds.push(id);
    }

    // 변경 없으면 PATCH 스킵 (순서 무관 비교)
    const prev = box.childNodeIds;
    const finalSet = new Set(finalChildNodeIds);
    const prevSet = new Set(prev);
    const removed: string[] = prev.filter((id) => !finalSet.has(id));
    const noChange = prev.length === finalChildNodeIds.length
      && finalChildNodeIds.every((id) => prevSet.has(id));

    // 박스에서 빠지는 위성은 부모도 함께 빠졌을 때만 부모 옆 궤도로 옮긴다(위성만 끌어냈으면 놓은 자리 그대로). 이후 궤도는 물리가 잡는다.
    const teleports: { id: string; x: number; y: number }[] = [];
    if (removed.length > 0) {
      for (const id of removed) {
        const pid = parentByChildId.get(id);
        if (!pid) continue; // 위성 매핑 없음 → 스킵
        // 부모가 여전히 박스 멤버면 사용자가 위성만 빼낸 케이스 → 텔레포트 ❌
        if (finalSet.has(pid)) continue;
        const parentNode = flowNodesRef.current.find((n) => n.id === pid);
        const satNode = flowNodesRef.current.find((n) => n.id === id);
        if (!parentNode || !satNode) continue;
        const pw = parentNode.measured?.width ?? (parentNode.width ?? 80);
        const ph = parentNode.measured?.height ?? (parentNode.height ?? 80);
        const sw = satNode.measured?.width ?? (satNode.width ?? 30);
        const sh = satNode.measured?.height ?? (satNode.height ?? 30);
        const angle = Math.random() * Math.PI * 2;
        // 물리 평형점과 같은 틈(§5.1 #2-2 (J)) — 따로 들면 옮긴 직후 스프링이 다시 끌어 한 번 더 움직인다.
        const orbit = (pw / 2) + (sw / 2) + SATELLITE_ORBIT_GAP;
        const cxParent = parentNode.position.x + pw / 2;
        const cyParent = parentNode.position.y + ph / 2;
        const newX = cxParent + Math.cos(angle) * orbit - sw / 2;
        const newY = cyParent + Math.sin(angle) * orbit - sh / 2;
        teleports.push({ id, x: newX, y: newY });
      }
    }

    if (teleports.length > 0) {
      setFlowNodes((cur) => cur.map((n) => {
        const t = teleports.find((x) => x.id === n.id);
        if (!t) return n;
        positionsRef.current.set(n.id, { x: t.x, y: t.y });
        // 물리 엔진이 새 위치를 인식하도록 위성 body 도 깨움 — onSatelliteDrag 후 즉시 dragStop
        // 으로 dragging 플래그를 풀고, 부모 스프링이 다음 tick 부터 자연 궤도로 잡아당기게.
        onSatelliteDrag(n.id, t.x, t.y);
        onSatelliteDragStop(n.id);
        return { ...n, position: { x: t.x, y: t.y } };
      }));
    }

    if (noChange) return;

    void store.updateCommentBox(boxId, {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      childNodeIds: finalChildNodeIds,
    });
  }, [setFlowNodes, onSatelliteDrag, onSatelliteDragStop, flowNodesRef, positionsRef, satInfosRef]);

  /** 활성 프로젝트의 모든 Comment Box 멤버십을 일괄 재계산. */
  const recomputeAllBoxesInActiveProject = useCallback(() => {
    const store = useGraphStore.getState();
    for (const box of store.commentBoxes) {
      if (activeProject && box.projectName !== activeProject) continue;
      recomputeBoxMembership(box.id);
    }
  }, [activeProject, recomputeBoxMembership]);

  // 물리 정착 콜백(위에서 선언)이 최신 재계산 함수를 부를 수 있게 ref 로 건네준다.
  useEffect(() => {
    recomputeAllBoxesRef.current = recomputeAllBoxesInActiveProject;
  }, [recomputeAllBoxesInActiveProject, recomputeAllBoxesRef]);

  return { recomputeBoxMembership, recomputeAllBoxesInActiveProject };
}
