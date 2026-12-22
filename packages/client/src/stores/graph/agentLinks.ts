/** §5.4 #36 — 버블을 카드로 펴기와 연결 보기. */
import { requestNotify } from '../../utils/apiRequest.js';
import { beginLinkViewHold, carriesHeldFields, linkViewHoldSince, NO_LINK_VIEW_HOLDS, settleLinkViewHold, withHeldFields } from '../linkViewHold.js';
import { API_BASE, sendHeldAgentFields } from './storeRequests.js';
import type { DedicatedHubPanel } from '../../utils/dedicatedBubbleView.js';
import type { LinkLens } from '@vibisual/shared';
import { type LinkViewHolds } from '../linkViewHold.js';
import type { SetGraph, GetGraph } from './graphState.js';

export interface AgentLinksSlice {
  /** §5.4 #36 (A) — 커스텀 에이전트 형태(말풍선 ↔ 버블). 화면 먼저, `PATCH /api/bubble/:id/form` 이 뒤따른다. 대상 판정은 부르는 쪽이 `canUseAgentCard` 로. */
  setAgentForm: (agentId: string, form: 'card' | 'bubble') => void;
  /**
   * §5.4 #36 (H) — 연결 보기(`hidden` ① · `bubblesHidden` ①-1 · `lens` ②, 준 칸만). 화면 먼저, `PATCH /api/bubble/:id/link-view` 가 뒤따른다.
   * 누른 칸은 `agentLinkViewHolds` 가 붙든다 — PATCH 전에 떠난 스냅샷이 되돌리지 않게, 실패하면 곧바로 서버 값으로.
   */
  setAgentLinkView: (agentId: string, patch: { hidden?: boolean; bubblesHidden?: boolean; lens?: LinkLens; dedicatedHidden?: string[] }) => void;
  /** §5.4 #36 (K) — 지금 캔버스의 전용 버블 체크 목록(화면이 짓는 파생값 — 영속 ❌). 디테일창이 읽는다. */
  dedicatedHubs: readonly DedicatedHubPanel[];
  setDedicatedHubs: (hubs: readonly DedicatedHubPanel[]) => void;
  /**
   * §5.4 #36 (H) ①-2 — 연결된 버블 고정: 그동안 확인 클릭·자동 유휴·5분 TTL 이 연결을 걷지 않는다. 화면 먼저(`linksPinned`), `PATCH /api/bubble/:id/link-pin` 이 뒤따른다.
   * 풀 때 실행 중이 아니면 서버가 그 자리에서 걷는다.
   */
  setAgentLinksPinned: (agentId: string, pinned: boolean) => void;
  /** §5.4 #36 (H) ①-2 — [이전 연결 다시 보기]. 서버(`POST /api/bubble/:id/link-replay`)가 다시 세우고 스냅샷이 그린다. */
  replayAgentLinks: (agentId: string) => void;
  /** §5.4 #36 (H) — 누른 연결 보기 칸의 낙관 붙들기. `loadSnapshot` 이 덧씌우고 확인·실패·`LINK_VIEW.pendingMs` 에 놓는다(규칙은 `linkViewHold.ts`, 영속 ❌). */
  agentLinkViewHolds: LinkViewHolds;
  /** §5.4 #36 (H) ① — 앱 노드 위성줄·구슬 줄 켜고 끄기. 화면 먼저, `PATCH /api/app-bubbles/:id` 가 뒤따른다. 붙들기는 `appBubbleLinkViewHolds`. */
  setAppBubbleLinksHidden: (id: string, hidden: boolean) => void;
  /** §5.4 #36 (H) ① — 앱 노드 `linksHidden` 의 같은 붙들기(앱 버블 id → 붙들기). `applyAppBubbles` 가 입힌다. */
  appBubbleLinkViewHolds: LinkViewHolds;
}

export const createAgentLinksSlice = (set: SetGraph, get: GetGraph): AgentLinksSlice => ({
  // §5.4 #36 (A) — 형태는 버블의 데이터 칸이다(`agents` 배열). 바꾼 버블만 새 객체로 — 나머지는 참조 그대로.
  setAgentForm: (agentId, form) => {
    set((s) => {
      let changed = false;
      const agents = s.agents.map((a) => {
        if (a.id !== agentId) return a;
        const isCard = a.agentForm === 'card';
        if ((form === 'card') === isCard) return a;
        changed = true;
        if (form === 'card') return { ...a, agentForm: 'card' as const };
        const { agentForm: _drop, ...rest } = a;
        return rest;
      });
      return changed ? { agents } : s;
    });
    void requestNotify(`${API_BASE}/api/bubble/${encodeURIComponent(agentId)}/form`, 'PATCH', { form });
  },
  // §5.4 #36 (H) — 연결 보기도 버블의 데이터 칸(`agents` 배열)이라 서버와 같은 모양으로 적는다(기본값은 칸을 지운다 — 다르면 한 번 더 그려진다).
  // 누른 칸은 붙든다 — 늦게 온 옛 스냅샷이 되돌리면 #31 (K) 초점이 깜빡인다. 적기와 덧씌우기는 같은 함수다.
  dedicatedHubs: [],
  setDedicatedHubs: (hubs) => set({ dedicatedHubs: hubs }),
  agentLinkViewHolds: NO_LINK_VIEW_HOLDS,
  setAgentLinkView: (agentId, patch) => {
    if (patch.hidden === undefined && patch.bubblesHidden === undefined && patch.lens === undefined && patch.dedicatedHidden === undefined) return;
    const want: Record<string, unknown> = {};
    if (patch.hidden !== undefined) want['linksHidden'] = patch.hidden ? true : undefined;
    if (patch.bubblesHidden !== undefined) want['bubblesHidden'] = patch.bubblesHidden ? true : undefined;
    if (patch.lens !== undefined) want['linkLens'] = patch.lens === 'files' ? 'files' : undefined;
    if (patch.dedicatedHidden !== undefined) want['dedicatedHidden'] = patch.dedicatedHidden.length > 0 ? patch.dedicatedHidden : undefined;
    sendHeldAgentFields(set, get, agentId, want, `${API_BASE}/api/bubble/${encodeURIComponent(agentId)}/link-view`, patch);
  },
  // §5.4 #36 (H) ①-2 — 고정도 버블의 데이터 칸이다. 누른 칸은 연결 보기와 같은 붙들기로 지킨다. 풀 때 실행 중이 아니면
  //   서버가 같은 PATCH 안에서 걷고, 버블은 그 뒤 스냅샷이 내린다(걷기를 화면이 먼저 흉내 내지 않는다 — 판정은 서버 몫).
  setAgentLinksPinned: (agentId, pinned) => {
    sendHeldAgentFields(
      set,
      get,
      agentId,
      { linksPinned: pinned ? true : undefined },
      `${API_BASE}/api/bubble/${encodeURIComponent(agentId)}/link-pin`,
      { pinned },
    );
  },
  // §5.4 #36 (H) ①-2 — 다시 세우는 일은 서버가 기존 라우팅으로 한다. 화면은 다음 스냅샷을 그린다(통합 앱은 IPC 직결 — 답을 기다리지 않는다).
  replayAgentLinks: (agentId) => {
    void requestNotify(`${API_BASE}/api/bubble/${encodeURIComponent(agentId)}/link-replay`, 'POST');
  },
  appBubbleLinkViewHolds: NO_LINK_VIEW_HOLDS,
  setAppBubbleLinksHidden: (id, hidden) => {
    const want = { linksHidden: hidden ? true : undefined };
    const now = Date.now();
    const since = linkViewHoldSince(get().appBubbleLinkViewHolds, id, now);
    set((s) => {
      let changed = false;
      const appBubbles = s.appBubbles.map((b) => {
        if (b.id !== id || carriesHeldFields(b, want)) return b;
        changed = true;
        return withHeldFields(b, want);
      });
      const appBubbleLinkViewHolds = beginLinkViewHold(s.appBubbleLinkViewHolds, id, want, now);
      return changed ? { appBubbles, appBubbleLinkViewHolds } : { appBubbleLinkViewHolds };
    });
    const settle = (ok: boolean): void => set((s) => {
      const appBubbleLinkViewHolds = settleLinkViewHold(s.appBubbleLinkViewHolds, id, since, ok);
      return appBubbleLinkViewHolds === s.appBubbleLinkViewHolds ? s : { appBubbleLinkViewHolds };
    });
    void requestNotify(`${API_BASE}/api/app-bubbles/${id}`, 'PATCH', { linksHidden: hidden }).then((sent) => settle(sent.ok));
  },
});
