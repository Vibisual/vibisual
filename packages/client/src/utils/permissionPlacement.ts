import type { PermissionRequest, UserDefaults } from '@vibisual/shared';

/** §5.3 #12-1 「카드가 서는 자리」 — 이 창에서 지금 보이는 IDE 본문 한 칸. `sessionId: null` = 메인 탭(합본). */
export interface PermissionViewer {
  key: string;
  agentId: string;
  sessionId: string | null;
}

/** inline = 그 칸 안 · popup = 전역 모달 · held = 팝업을 꺼 둬 IDE 를 열 때까지 기다림 · elsewhere = 별창 IDE 가 맡음. */
export type PermissionPlacement =
  | { kind: 'inline'; viewerKey: string }
  | { kind: 'popup' }
  | { kind: 'held' }
  | { kind: 'elsewhere' };

/** §5.3 #12-1 (B) — 대화 스트림 끝에 서는 카드 한 장. total = 이 칸이 기다리는 요청 수(`1 / N`). */
export interface InlinePermission {
  request: PermissionRequest;
  total: number;
}

type PlacedRequest = Pick<PermissionRequest, 'agentId' | 'subAgentId'>;

/** 미설정 = 켬 — 옵션을 만지지 않은 사람은 종전처럼 팝업을 본다. */
export function isPermissionPopupWhenAway(defaults: Pick<UserDefaults, 'permissions'> | null | undefined): boolean {
  return defaults?.permissions?.popupWhenAway !== false;
}

/** 그 요청을 보고 있는 칸. 세션이 꼭 맞는 칸이 먼저고, 없으면 먼저 선 합본 칸 — 분할에서 같은 카드가 두 칸에 서지 않게 하나만 고른다. */
export function pickPermissionViewer(request: PlacedRequest, viewers: readonly PermissionViewer[]): PermissionViewer | null {
  let fallback: PermissionViewer | null = null;
  for (const viewer of viewers) {
    if (viewer.agentId !== request.agentId) continue;
    if (request.subAgentId && viewer.sessionId === request.subAgentId) return viewer;
    if (!fallback && (viewer.sessionId === null || !request.subAgentId)) fallback = viewer;
  }
  return fallback;
}

/** 별창 IDE 가 맡은 에이전트들. 별창 자신은 빼고 센다 — 넣으면 본창도 그 창도 서로 미뤄 카드가 아무 데도 안 선다. */
export function detachedIDEAgentIds(
  windows: readonly { agentId: string; expanded: boolean }[],
  ownAgentId?: string,
): ReadonlySet<string> {
  return new Set(windows.filter((w) => w.expanded && w.agentId !== ownAgentId).map((w) => w.agentId));
}

export function resolvePermissionPlacement(
  request: PlacedRequest,
  viewers: readonly PermissionViewer[],
  detachedAgentIds: ReadonlySet<string>,
  popupWhenAway: boolean,
): PermissionPlacement {
  const viewer = pickPermissionViewer(request, viewers);
  if (viewer) return { kind: 'inline', viewerKey: viewer.key };
  if (detachedAgentIds.has(request.agentId)) return { kind: 'elsewhere' };
  return popupWhenAway ? { kind: 'popup' } : { kind: 'held' };
}

/** 그 칸에 설 요청들 — 먼저 물은 것부터(먼저 만료된다). */
export function inlinePermissionsFor<T extends PlacedRequest & { createdAt: number }>(
  requests: readonly T[],
  viewers: readonly PermissionViewer[],
  viewerKey: string,
): T[] {
  return requests
    .filter((request) => pickPermissionViewer(request, viewers)?.key === viewerKey)
    .sort((a, b) => a.createdAt - b.createdAt);
}
