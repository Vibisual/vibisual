/** 앱 버블 — 만들기·이름·크기·에이전트 잇기. */
import type { AppBubble } from '@vibisual/shared';
import { APP_BUBBLE_PENDING_MS, LINK_VIEW, makeAppBubbleId, withLinkedAgent, withoutLinkedAgent } from '@vibisual/shared';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';
import { structuralShare } from '../structuralShare.js';
import { applyLinkViewHolds } from '../linkViewHold.js';
import { API_BASE } from './storeRequests.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface AppBubbleSlice {
  /** §5.13 — 내부 앱 버블(범용). 앱이 늘어도 이 배열 하나. */
  appBubbles: AppBubble[];
  /** 스냅샷에서 받은 앱 버블을 반영. loadSnapshot 의 긴 인자 목록을 더 늘리지 않는다. */
  applyAppBubbles: (list: AppBubble[]) => void;
  /** §5.4 #36 (F) — 낙관 생성한 앱 버블 id → 만든 시각. 서버 목록에 뜨거나 `APP_BUBBLE_PENDING_MS` 가 지나면 빠지고, 그동안 `applyAppBubbles` 가 붙든다. */
  pendingAppBubbles: Readonly<Record<string, number>>;
  /** §5.4 #36 (F) — 앱 버블을 화면 먼저 만든다(지은 id 로 `POST /api/app-bubbles`). 다른 id·실패면 낙관본을 걷는다. 꽃잎·캔버스 우클릭 공용. */
  createAppBubble: (input: Omit<AppBubble, 'id' | 'createdAt'>) => string;
  /** 드래그 중 위치를 화면에만 먼저 반영(서버 왕복 전). */
  patchAppBubbleLocal: (id: string, updates: Partial<AppBubble>) => void;
  /** 드래그 중인 앱 버블 ID 집합 — applyAppBubbles 가 이 버블들의 geometry 를 로컬 값으로 보호. */
  draggingAppBubbleIds: string[];
  setAppBubbleDragLock: (id: string, on: boolean) => void;
  /** 앱 버블 삭제(우클릭·Delete 공용). 핀이면 서버가 409(§2.4)라 낙관 제거를 먼저 하지 않는다 — 지웠다 되살아나지 않게. 거절되면 false. */
  deleteAppBubble: (id: string) => Promise<boolean>;
  /** 빈 문자열이면 기본 이름. 우클릭·옵션 패널이 같은 경로를 쓴다 — 각자 fetch 하면 한쪽에서 옛 이름이 돌아온다. */
  renameAppBubble: (id: string, title: string) => void;
  /** §2.4 preserve-pin 토글. 우클릭 메뉴·옵션 패널 공용. */
  setAppBubblePin: (id: string, pinned: boolean) => void;
  /** §5.13 (L)(M) — 노드에 앱의 작업 문서(`ref`)를 묶는다(브리프·앱 창 공용). 화면 먼저. `at` = 형태(명패 → 화면)가 바뀔 때 가운데를 지키는 새 좌상단. */
  setAppBubbleRef: (id: string, ref: string, at?: { x: number; y: number } | null) => void;
  /**
   * §5.4 #36 (B) — 위성줄 잇기·끊기(놓기·[연결 끊기] 공용). 화면 먼저 — 실패해도 다음 스냅샷이 되돌린다.
   * (F) `at` 은 형태(명패 ↔ 화면)가 바뀔 때 가운데를 지키는 새 좌상단 — 같은 PATCH 에 싣는다.
   */
  linkAppBubbleAgent: (appBubbleId: string, agentId: string, at?: { x: number; y: number } | null) => void;
  unlinkAppBubbleAgent: (appBubbleId: string, agentId: string, at?: { x: number; y: number } | null) => void;
  /**
   * §5.4 #36 (G) — 크기 확정(손 뗄 때 한 번). 끄는 동안은 `patchAppBubbleLocal`, 여기서 store 에 앉히고 `PATCH {x, y, width, height, sizedForm}`.
   * 끝나면(성공·실패 무관) 돌아오고 그 뒤에 드래그 락을 푼다 — 먼저 출발한 스냅샷이 크기를 덮지 않게.
   */
  commitAppBubbleSize: (
    id: string,
    rect: { x: number; y: number; width: number; height: number },
    form: 'nameplate' | 'screen',
  ) => Promise<void>;
  /** §5.4 #36 (G) — [기본 크기로]: `sizedForm` 을 걷고 `at` 이 있으면 옮긴다. 화면 먼저, `PATCH {sizedForm: null, x, y}` 가 뒤따른다. */
  resetAppBubbleSize: (id: string, at: { x: number; y: number } | null) => void;
  /** §5.4 #36 (J) ① — 결과 칸 비율(`null` = 지움). `at` = 가운데를 지키는 새 좌상단. 화면 먼저, `PATCH {stageAspect, x, y}` 한 번. */
  setAppBubbleStageAspect: (id: string, aspect: number | null, at: { x: number; y: number } | null) => void;
}

export const createAppBubbleSlice = (set: SetGraph, get: GetGraph): AppBubbleSlice => ({
  applyAppBubbles: (raw) => set((s) => {
    // §5.4 #36 (H) ① — 방금 누른 `linksHidden` 을 PATCH 전에 떠난 스냅샷이 되돌리지 않게 덧씌운다(`linkViewHold.ts`).
    //   덧씌운 노드가 지금 store 의 것과 같으면 그 참조를 쓴다 — 붙드는 동안 노드가 스냅샷마다 다시 그려지지 않게.
    const held = applyLinkViewHolds(raw, s.appBubbleLinkViewHolds, Date.now(), LINK_VIEW.pendingMs);
    const incoming = held.list === raw
      ? raw
      : held.list.map((b, i) => (b === raw[i] ? b : structuralShare(s.appBubbles.find((c) => c.id === b.id), b)));
    const holdsPatch = held.holds === s.appBubbleLinkViewHolds ? {} : { appBubbleLinkViewHolds: held.holds };
    // §5.4 #36 (F) — 낙관 생성분: 서버 목록에 나타난 것은 확인이 끝났고, 아직 없고 시간이 남은 것은 붙든다.
    //   서버가 만들기 전에 출발한 스냅샷이 방금 선 노드를 한 프레임 지웠다 되살리지 않게.
    let pendingAppBubbles = s.pendingAppBubbles;
    let list = incoming;
    const pendingIds = Object.keys(pendingAppBubbles);
    if (pendingIds.length > 0) {
      const now = Date.now();
      const confirmed = new Set(incoming.map((b) => b.id));
      const keep: Record<string, number> = {};
      const held: AppBubble[] = [];
      for (const id of pendingIds) {
        const madeAt = pendingAppBubbles[id] ?? 0;
        if (confirmed.has(id) || now - madeAt > APP_BUBBLE_PENDING_MS) continue;
        const local = s.appBubbles.find((b) => b.id === id);
        if (!local) continue;
        keep[id] = madeAt;
        held.push(local);
      }
      pendingAppBubbles = keep;
      if (held.length > 0) list = [...incoming, ...held];
    }
    // 드래그 중인 버블의 geometry 는 서버 값으로 덮지 않는다(CommentBox·CaptureBubble 과 동일 규칙).
    // 손이 움직이는 도중 WS 스냅샷이 도착하면 옛 좌표로 회귀해 버블이 마우스 뒤로 튄다.
    // 다른 창·다른 인스턴스에서 지워졌으면 선택도 함께 놓는다(없는 것을 고른 채로 두지 않는다).
    const keepSelected = s.selectedAppBubbleId !== null && list.some((b) => b.id === s.selectedAppBubbleId)
      ? s.selectedAppBubbleId
      : null;
    if (s.draggingAppBubbleIds.length === 0) return { appBubbles: list, selectedAppBubbleId: keepSelected, pendingAppBubbles, ...holdsPatch };
    const locked = new Map<string, AppBubble>();
    for (const id of s.draggingAppBubbleIds) {
      const local = s.appBubbles.find((b) => b.id === id);
      if (local) locked.set(id, local);
    }
    if (locked.size === 0) return { appBubbles: list, selectedAppBubbleId: keepSelected, pendingAppBubbles, ...holdsPatch };
    return {
      ...holdsPatch,
      appBubbles: list.map((b) => {
        const local = locked.get(b.id);
        if (!local) return b;
        // §5.4 #36 (G) — 크기를 정한 형태도 geometry 다. 끄는 중에 옛 스냅샷의 칸(없음)이 오면 렌더 치수가 선언값으로
        //   튀었다가 손을 따라 돌아온다 — 크기와 함께 붙든다.
        const { sizedForm: _incoming, ...rest } = b;
        const geometry = { ...rest, x: local.x, y: local.y, width: local.width, height: local.height };
        return local.sizedForm === undefined ? geometry : { ...geometry, sizedForm: local.sizedForm };
      }),
      selectedAppBubbleId: keepSelected,
      pendingAppBubbles,
    };
  }),
  pendingAppBubbles: {},
  createAppBubble: (input) => {
    const id = makeAppBubbleId();
    const bubble: AppBubble = { ...input, id, createdAt: Date.now() };
    set((s) => ({
      appBubbles: [...s.appBubbles, bubble],
      pendingAppBubbles: { ...s.pendingAppBubbles, [id]: bubble.createdAt },
    }));
    // 서버가 받지 않았으면 낙관본만 걷는다 — 이미 확인된(목록에 들어온) 것은 건드리지 않는다.
    const drop = (): void => set((s) => {
      if (!(id in s.pendingAppBubbles)) return s;
      const { [id]: _gone, ...rest } = s.pendingAppBubbles;
      return {
        appBubbles: s.appBubbles.filter((b) => b.id !== id),
        pendingAppBubbles: rest,
        selectedAppBubbleId: s.selectedAppBubbleId === id ? null : s.selectedAppBubbleId,
      };
    });
    void (async () => {
      const made = await requestNotify<{ data?: { id?: unknown } } | undefined>(`${API_BASE}/api/app-bubbles`, 'POST', { id, ...input });
      // 거절이면 걷는다. 서버가 id 를 새로 지었을 때(형식 밖·중복)도 진짜는 스냅샷으로 오니 낙관본은 걷는다 —
      // 답을 못 받았을 뿐 만들어졌다면 다음 스냅샷이 같은 id 로 되돌려 놓는다.
      if (!made.ok || made.data?.data?.id !== id) drop();
    })();
    return id;
  },
  patchAppBubbleLocal: (id, updates) => set((s) => ({
    appBubbles: s.appBubbles.map((b) => (b.id === id ? { ...b, ...updates } : b)),
  })),
  draggingAppBubbleIds: [],
  setAppBubbleDragLock: (id, on) => set((s) => {
    const has = s.draggingAppBubbleIds.includes(id);
    if (on && !has) return { draggingAppBubbleIds: [...s.draggingAppBubbleIds, id] };
    if (!on && has) return { draggingAppBubbleIds: s.draggingAppBubbleIds.filter((x) => x !== id) };
    return s;
  }),
  deleteAppBubble: async (id) => {
    const gone = await requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
    if (!gone.ok) return false; // 409 = 핀으로 보호됨, 404 = 이미 없음, 0 = 끊김(지운 척하지 않는다)
    set((s) => ({
      appBubbles: s.appBubbles.filter((b) => b.id !== id),
      selectedAppBubbleId: s.selectedAppBubbleId === id ? null : s.selectedAppBubbleId,
    }));
    return true;
  },
  // 이름·핀은 화면 먼저(낙관), 서버는 뒤따른다 — 실패해도 다음 스냅샷이 진실을 되돌린다.
  //   삭제와 달리 되돌아와도 사용자가 잃는 것이 없어 즉시 반영이 낫다.
  renameAppBubble: (id, title) => {
    const next = title.trim();
    get().patchAppBubbleLocal(id, { title: next });
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { title: next });
  },
  setAppBubblePin: (id, pinned) => {
    get().patchAppBubbleLocal(id, { preservePinned: pinned });
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { preservePinned: pinned });
  },
  setAppBubbleRef: (id, ref, at) => {
    const bubble = get().appBubbles.find((b) => b.id === id);
    if (!bubble || bubble.ref === ref || ref === '') return;
    const move = at ? { x: at.x, y: at.y } : {};
    get().patchAppBubbleLocal(id, { ref, ...move });
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { ref, ...move });
  },
  // §5.4 #36 (B) — 목록 전체를 보낸다(부분 페이로드가 다른 연결을 지우지 않게 — 다듬기 규칙은 shared 한 벌).
  linkAppBubbleAgent: (appBubbleId, agentId, at) => {
    const bubble = get().appBubbles.find((b) => b.id === appBubbleId);
    if (!bubble) return;
    const next = withLinkedAgent(bubble.linkedAgentIds, agentId);
    if (next.length === (bubble.linkedAgentIds ?? []).length) return; // 이미 이어졌거나 상한이 찼다
    // §5.4 #36 (F) — 형태가 바뀌면(명패 → 화면) 가운데를 지키는 자리로 함께 옮긴다. 같은 PATCH 한 번.
    const move = at ? { x: at.x, y: at.y } : {};
    get().patchAppBubbleLocal(appBubbleId, { linkedAgentIds: next, ...move });
    void requestNotify(`${API_BASE}/api/app-bubbles/${appBubbleId}`, 'PATCH', { linkedAgentIds: next, ...move });
  },
  unlinkAppBubbleAgent: (appBubbleId, agentId, at) => {
    const bubble = get().appBubbles.find((b) => b.id === appBubbleId);
    if (!bubble || !(bubble.linkedAgentIds ?? []).includes(agentId)) return;
    const next = withoutLinkedAgent(bubble.linkedAgentIds, agentId);
    const move = at ? { x: at.x, y: at.y } : {};
    get().patchAppBubbleLocal(appBubbleId, { linkedAgentIds: next, ...move });
    void requestNotify(`${API_BASE}/api/app-bubbles/${appBubbleId}`, 'PATCH', { linkedAgentIds: next, ...move });
  },
  // §5.4 #36 (G) — 크기·정한 형태·자리를 한 PATCH 로(부분 페이로드가 다른 칸을 건드리지 않는 것은 서버 규칙).
  commitAppBubbleSize: async (id, rect, form) => {
    const body = { x: rect.x, y: rect.y, width: rect.width, height: rect.height, sizedForm: form };
    get().patchAppBubbleLocal(id, body);
    await requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', body);
  },
  resetAppBubbleSize: (id, at) => {
    set((s) => ({
      appBubbles: s.appBubbles.map((b) => {
        if (b.id !== id) return b;
        const { sizedForm: _cleared, ...rest } = b;
        return at ? { ...rest, x: at.x, y: at.y } : rest;
      }),
    }));
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { sizedForm: null, ...(at ? { x: at.x, y: at.y } : {}) });
  },
  setAppBubbleStageAspect: (id, aspect, at) => {
    const move = at ? { x: at.x, y: at.y } : {};
    set((s) => ({
      appBubbles: s.appBubbles.map((b) => {
        if (b.id !== id) return b;
        const { stageAspect: _old, ...rest } = b;
        return { ...rest, ...move, ...(aspect === null ? {} : { stageAspect: aspect }) };
      }),
    }));
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { stageAspect: aspect, ...move });
  },
  appBubbles: [],
});
