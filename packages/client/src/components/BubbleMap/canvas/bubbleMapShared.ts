import type { ActivityEdge, BubbleData } from '@vibisual/shared';
import { type RefLinkTarget } from '../../../stores/refLinkDrag.js';
import { type OrbitOrigin } from '../agentCard.js';
import { type SelectedFlowEdge, type SelectedFlowNode } from '../bubbleDeleteAction.js';
import { type BubbleMenuTextField } from '../BubbleContextMenu.js';
import { useGraphStore } from '../../../stores/graphStore.js';

/** §5.1 #2-1 (B) — 묶음 안이 아닐 때의 빈 구성(참조 고정). */
export const NO_BUNDLE_MEMBERS: BubbleData[] = [];
/** §5.1 #2-3 — 프로젝트 폴더 안이 아닐 때의 빈 입력(참조 고정 — 폴더 배치 memo 가 매 렌더 다시 돌지 않게). */
export const NO_ACTIVITY_EDGES: ActivityEdge[] = [];
export const NO_SATELLITE_MAP: Record<string, BubbleData[]> = {};

/** §5.14 — 프리뷰 노드 id(`<recordId>__preview`) → 레코드 id. 드래그·락·PATCH 는 늘 레코드 id 로(레코드 하나가 노드 둘이다). */
export function playRecordId(nodeId: string): string {
  return nodeId.endsWith('__preview') ? nodeId.slice(0, -'__preview'.length) : nodeId;
}

/**
 * §5.4 #36 (B) — `+` 로 연 "이 에이전트를 참조해 만들기" 목록. 새 노드를 **어디에** 세울지를 함께 든다 —
 * 손잡이를 눌렀으면 카드 오른쪽(`beside`), 빈 곳에 놓았으면 놓은 자리(`drop`).
 */
/** §5.4 #36 (B) — 피어 있는 꽃잎 고르기 하나. 화면 좌표의 꽃과, 고르면 새 앱 노드가 설 캔버스 자리. */
export interface RefBloomState {
  agentId: string;
  /** 꽃 가운데(화면 좌표). */
  x: number;
  y: number;
  /** 꽃잎이 향하는 쪽(라디안, 화면 좌표 — 0 = 오른쪽). 끌어온 방향 앞쪽이다. */
  facing: number;
  /** 보류 줄이 나오는 원(화면 좌표 — 원 중심·궤도 반지름). */
  origin: OrbitOrigin;
  /** 줄 색(에이전트 색). */
  color: string;
  /** 새 노드가 설 자리(캔버스 좌표) — 'beside' 는 말풍선 오른쪽에 차례로, 'drop' 은 놓은 자리. */
  place: { kind: 'beside' | 'drop'; x: number; cy: number; index: number };
}

/**
 * §5.4 #36 (B) — 손 아래의 앱 노드(화면 상자). 끄는 위성줄이 그 테두리에 붙고, 그 노드에 불이 켜진다.
 * 앱 노드가 아니면 null(다른 버블·창 위에서는 아무것도 잇지 않는다).
 */
export function refLinkTargetAt(x: number, y: number): RefLinkTarget | null {
  const el = document.elementFromPoint(x, y)?.closest('.react-flow__node');
  const id = el?.getAttribute('data-id');
  if (!el || !id || !useGraphStore.getState().appBubbles.some((b) => b.id === id)) return null;
  const r = el.getBoundingClientRect();
  return { id, cx: r.left + r.width / 2, cy: r.top + r.height / 2, halfW: r.width / 2, halfH: r.height / 2 };
}

/** 물리로 움직인 store 기반 요소의 종류 — 이동 반영/영속화 경로가 종류마다 다르다. */
export type PhysicsExternalKind = 'comment' | 'capture' | 'app' | 'play' | 'playPreview' | 'spec' | 'lab' | 'shelf';

/**
 * §5.4 #34 — 우클릭 메뉴가 **지금 무엇을 지울 참인가.** 여는 순간 확정해 담아 둔다 — 메뉴가 떠
 * 있는 동안 선택이 바뀌어도 눌렀을 때 지워지는 것은 그때 본 그것이어야 하기 때문이다.
 */
export interface BubbleMenuTarget {
  nodes: SelectedFlowNode[];
  edges: SelectedFlowEdge[];
  screenX: number;
  screenY: number;
  /** §5.4 #36 (A) — 카드 입력칸에서 열었으면 그 칸(메뉴 맨 위에 글자 항목). */
  textField?: BubbleMenuTextField;
}

/** §6 — 빈 묶음(참조 고정 — 비어 있을 때 매 렌더 새 집합을 만들어 헛 렌더를 부르지 않게). */
export const EMPTY_SELECTION: ReadonlySet<string> = new Set();
