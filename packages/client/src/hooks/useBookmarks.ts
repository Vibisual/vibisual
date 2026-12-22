/**
 * §5.4 #30 — 버블 북마크 / 단축키 점프. 키는 §6 단축키 레지스트리(`bookmark.assign`/`bookmark.jump`)가 정한다 — 아래는 기본값이다. 판별은 레이아웃 독립 `e.code` 로 `matchesBinding` 한 곳에서.
 * Alt + 1~0 : 현재 대상을 슬롯 N(0=10)에 지정 — IDE 오버레이가 열려 있으면 그 에이전트 + 세션 탭을 `session` 으로, 아니면 선택 버블을 `bubble` 로(소속 프로젝트 + 드릴다운 폴더 포함).
 * 1~0 : 비입력 포커스에서 점프 — `bubble`: 프로젝트 전환 → (폴더면 enterFolderDeep) → focusOnNode + selectNode. `session`: 프로젝트 전환 → focusOnNode → openIDEOverlay(창이 밖에 나가 있어도 그 창이 이 세션으로 선다, §5.5 #17-6 (H-27) ⑦).
 *   생존 게이트: 대상 노드가 지금 스냅샷에 없으면 상태를 바꾸지 않고 토스트만(`resolveJumpTarget`).
 * - 영속은 localStorage(`vibisual:bookmarks`) — 서버/스냅샷 미관여. 입력칸(xterm helper textarea·IDE 입력창 포함) 포커스에서는 비활성 — 지정만 IDE 안 입력칸에서도 받는다(`Alt+숫자` 는 타이핑이 아니다).
 */

import { useCallback } from 'react';
import { keyTokenFromCode } from '@vibisual/shared';
import { useGraphStore, selectIDEOverlay } from '../stores/graphStore.js';
// §6 — 어떤 키가 이 동작인지는 레지스트리가 정한다(여기 키를 적지 않는다).
import { useCommand, isEditableTarget } from './useCommand.js';

const BOOKMARKS_STORAGE_KEY = 'vibisual:bookmarks';

/** 버블(캔버스 노드) 북마크 — 점프 시 포커싱만. */
export interface BubbleBookmark {
  kind: 'bubble';
  projectName: string;
  /** 드릴다운 폴더 컨텍스트(메인 캔버스면 null). */
  folderId: string | null;
  nodeId: string;
  label: string;
}

/** 세션 북마크 — 점프 시 에이전트 버블 포커싱 + IDE 창 해당 세션 탭 열기. */
export interface SessionBookmark {
  kind: 'session';
  projectName: string;
  agentId: string;
  /** null = 메인 세션. */
  sessionId: string | null;
  label: string;
}

export type Bookmark = BubbleBookmark | SessionBookmark;
type BookmarkMap = Record<string, Bookmark>;

/** 점프 판정 결과 — `ok` 면 이동, 아니면 토스트만 내고 상태는 그대로 둔다. */
export type JumpDecision =
  | { ok: true; stub: boolean }
  | { ok: false; reason: 'unknown-project' | 'missing-target' };

/**
 * §5.4 #30 (C) 출처 생존 게이트 — "지금 갈 수 있는 자리인가"를 순수 함수로 판정한다.
 * `session` 점프는 `openIDEOverlay` 가 열린 도킹 슬롯의 agentId 를 갈아끼운다 — 대상이 스냅샷에 없으면 `AgentIDEOverlay` 는 `null` 인데 슬롯은 도킹으로 남아 도크 폭만 예약된 빈 칸이 캔버스를 가린다.
 * 그래서 이동 전에 생존을 본다(§5.5 #17-7 IDE 북마크 생존 게이트와 같은 규약·같은 산식 — `nodeMap` 하나).
 * stub(미hydrate) 프로젝트와 §9 폴더 스코프(서버는 그리는 폴더와 한 칸 앞만 싣는다)는 노드가 사라진 게 아니라 아직 안 와서 없으므로 게이트를 걸지 않는다 — 걸면 그리로 영영 못 간다.
 * stub 은 탭 전환까지만 하고(호출부 참조), 폴더는 점프가 그 폴더로 들어가며(`enterFolderDeep`) 선언이 나가 데이터가 따라온다.
 */
export function resolveJumpTarget(
  bm: Bookmark,
  state: {
    projects: Record<string, unknown>;
    stubProjects: Record<string, unknown>;
    nodeMap: Record<string, unknown>;
    /** §9 마지막 스냅샷이 적용한 폴더 범위. `null`/미지정 = 범위 미적용(= 폴더가 전량 왔다). */
    snapshotFolderScope?: string[] | null;
  },
): JumpDecision {
  const loaded = !!state.projects[bm.projectName];
  const stub = !loaded && !!state.stubProjects[bm.projectName];
  if (!loaded && !stub) return { ok: false, reason: 'unknown-project' };
  if (stub) return { ok: true, stub: true };
  const targetId = bm.kind === 'session' ? bm.agentId : bm.nodeId;
  if (!state.nodeMap[targetId]) {
    // 폴더 안의 버블 북마크인데 그 폴더가 이번 스냅샷의 범위 밖이면 "없어진 것"이 아니다.
    // 에이전트(session)는 범위와 무관하게 항상 실리므로 이 예외를 타지 않는다.
    const scope = state.snapshotFolderScope;
    const pending = bm.kind === 'bubble'
      && bm.folderId !== null
      && scope !== null && scope !== undefined
      && !scope.includes(bm.folderId);
    if (!pending) return { ok: false, reason: 'missing-target' };
  }
  return { ok: true, stub: false };
}

/** 키('0'~'9') → 사람이 읽는 슬롯 번호('0' = 10). */
function slotLabel(key: string): string {
  return key === '0' ? '10' : key;
}

function readMap(): BookmarkMap {
  try {
    const raw = window.localStorage.getItem(BOOKMARKS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as unknown;
    if (!parsed || typeof parsed !== 'object') return {};
    return parsed as BookmarkMap;
  } catch {
    return {};
  }
}

/** 슬롯(`'0'`~`'9'`, `'0'` = 10번)에 지정해 둔 이름. 비어 있으면 `null` — 명령 찾기(#43 (E))의 숫자 목록이 읽는다. */
export function bookmarkSlotName(slotKey: string): string | null {
  return readMap()[slotKey]?.label ?? null;
}

function writeMap(map: BookmarkMap): void {
  try {
    window.localStorage.setItem(BOOKMARKS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    /* 저장 실패는 무시 — 북마크는 탐색 보조라 치명적 아님 */
  }
}

interface Params {
  onToast: (message: string, kind: 'success' | 'error') => void;
  /** i18n 메시지 빌더 — placeholder 치환은 호출자(BubbleMap)에서. */
  messages: {
    assigned: (slot: string, label: string) => string;
    assignEmpty: string;
    jumped: (label: string) => string;
    jumpEmpty: (slot: string) => string;
    jumpMissing: string;
  };
}

export function useBookmarks({ onToast, messages }: Params): void {
  /** 키 이벤트가 IDE 오버레이 DOM 안에서 일어났는지(=사용자가 IDE 를 보고 있는지). */
  const isInIDE = useCallback((target: EventTarget | null): boolean => {
    return target instanceof HTMLElement && !!target.closest('[data-ide-overlay]');
  }, []);

  function assign(slotKey: string, inIDE: boolean): void {
    const st = useGraphStore.getState();
    const ide = selectIDEOverlay(st);
    // `selectIntentId` 는 선택 링 한 칸이라 앱·캡처 같은 store 채널 버블 id 도 들어온다(더블클릭 지연 창 동안 링만 먼저 켜지는 구간 — `bubbleSelectGesture`).
    //   버블 북마크는 노드 버블만 가리키므로 폴백은 `nodeMap` 에 있는 id 만 받는다. `selectedNodeId` 는 그대로 통과 — `__trash__` 처럼 캔버스가 합성한 버블은 `nodeMap` 에 없지만 정당한 대상이다.
    const intentId = st.selectIntentId;
    const nodeId = st.selectedNodeId
      ?? (intentId !== null && st.nodeMap[intentId] !== undefined ? intentId : null);
    let bm: Bookmark | null = null;

    const sessionBookmark = (): SessionBookmark | null => {
      if (!ide.agentId || !ide.projectId) return null;
      return {
        kind: 'session',
        projectName: ide.projectId,
        agentId: ide.agentId,
        sessionId: ide.activeSessionId,
        label: st.nodeMap[ide.agentId]?.label ?? ide.agentId,
      };
    };
    const bubbleBookmark = (): BubbleBookmark | null => {
      if (!nodeId || !st.activeProject) return null;
      return {
        kind: 'bubble',
        projectName: st.activeProject,
        folderId: st.currentFolderId,
        nodeId,
        label: st.nodeMap[nodeId]?.label ?? nodeId,
      };
    };

    const sb = sessionBookmark();
    const bb = bubbleBookmark();
    // "지금 앞에 떠 있는 IDE" = 모달/플로팅(도킹 아님) 으로 캔버스를 덮고 있는 상태.
    // 이때는 클릭(포커스)·이전 선택과 무관하게 그 IDE 를 그대로 잡는다(사용자: "지금 떠있는 상태를 지정").
    const ideForeground = !!sb && !ide.dockSide;
    // 우선순위:
    //   (1) 포커스가 IDE 안(=IDE 를 보는 중) → 그 세션.
    //   (2) IDE 가 앞에 떠 있으면(모달/플로팅) → 그 세션. 클릭 불필요, 이전 선택 무시.
    //   (3) IDE(도킹 포함)가 열려 있고, 그 에이전트와 "다른" 버블을 따로 고르지 않았으면 → 그 세션.
    //   (4) 캔버스에서 IDE 의 에이전트와 다른 버블을 선택 중이면 → 그 버블(도킹된 무관 IDE 보다 우선).
    //   (5) IDE 도 선택도 없으면 → 없음.
    if (inIDE) {
      bm = sb ?? bb;
    } else if (ideForeground) {
      bm = sb;
    } else if (sb && (!nodeId || nodeId === sb.agentId)) {
      bm = sb;
    } else {
      bm = bb ?? sb;
    }

    if (!bm) {
      onToast(messages.assignEmpty, 'error');
      return;
    }
    const map = readMap();
    map[slotKey] = bm;
    writeMap(map);
    onToast(messages.assigned(slotLabel(slotKey), bm.label), 'success');
  }

  function jump(slotKey: string): void {
    const map = readMap();
    const bm = map[slotKey];
    if (!bm) {
      onToast(messages.jumpEmpty(slotLabel(slotKey)), 'error');
      return;
    }
    const store = useGraphStore.getState();
    // 생존 게이트 — 프로젝트가 없거나(종전 판정) 대상 노드가 스냅샷에서 사라졌으면 아무것도
    //   바꾸지 않는다. 특히 session 점프를 그냥 통과시키면 도킹 슬롯이 사라진 에이전트를 가리켜
    //   "IDE 는 안 보이는데 도크 폭만 남는" 빈 칸이 된다(resolveJumpTarget 주석 참조).
    const decision = resolveJumpTarget(bm, store);
    if (!decision.ok) {
      onToast(messages.jumpMissing, 'error');
      return;
    }

    if (bm.kind === 'session') {
      store.setActiveProject(bm.projectName);
      // stub(미hydrate) 프로젝트는 아직 버블이 없다 — 탭만 열어 주고 IDE 는 열지 않는다.
      //   여기서 openIDEOverlay 를 부르면 그리지도 못할 에이전트로 도킹 슬롯이 만들어진다.
      if (!decision.stub) {
        store.focusOnNode(bm.agentId);
        // 세션이 사라졌으면 메인 세션으로 폴백
        const subs = useGraphStore.getState().subAgents[bm.agentId] ?? [];
        const sessionId = bm.sessionId && subs.some((s) => s.id === bm.sessionId) ? bm.sessionId : null;
        // §5.5 #17-6 (H-27) ⑦ 세션은 여는 길에 **실어** 보낸다. 연 다음에 키 없이 세우면 그 에이전트의
        //   IDE 가 밖에 나가 있는 판에 앱 안의 **남의 창**이 그 세션으로 바뀌고, 밖의 창은 그대로다.
        store.openIDEOverlay(bm.agentId, { focus: { sessionId } });
      }
    } else {
      // 버블 북마크는 캔버스의 버블을 보여주는 용도 — 직전 세션 점프로 열린 IDE 오버레이가
      // 남아 캔버스를 가리지 않도록, 그 프로젝트의 IDE 창을 닫는다. 버리기를 취소하면 이동도 안 한다.
      const target = selectIDEOverlay({ ...store, activeProject: bm.projectName });
      store.closeIDEOverlay(target.paneKey || bm.projectName, { beforeClose: () => {
        const current = useGraphStore.getState();
        current.setActiveProject(bm.projectName);
        if (!decision.stub) {
          if (bm.folderId) current.enterFolderDeep(bm.folderId);
          current.focusOnNode(bm.nodeId);
          current.selectNode(bm.nodeId);
        }
        onToast(messages.jumped(bm.label), 'success');
      } });
      return;
    }
    onToast(messages.jumped(bm.label), 'success');
  }


  // 자리표(`Alt+1…0`)라 **어느 숫자를 눌렀는지**는 이벤트에서만 알 수 있다.
  const slotOf = useCallback((code: string): string | null => {
    const token = keyTokenFromCode(code);
    return token && /^[0-9]$/.test(token) ? token : null;
  }, []);

  useCommand('bookmark.assign', (e) => {
    const slotKey = slotOf(e.code);
    if (slotKey === null) return false;
    const inIDE = isInIDE(e.target);
    // 지정은 IDE 안(터미널 textarea 등)에서도 허용 — 단, IDE 가 아닌 일반 입력칸에서 타이핑
    //   중이면 가로채지 않는다(표의 `typingSafe: true` 가 여기까지 흘려보내 주고, 그 다음의
    //   섬세한 판정은 이 자리가 한다).
    if (isEditableTarget(e.target) && !inIDE) return false;
    assign(slotKey, inIDE);
  });

  useCommand('bookmark.jump', (e) => {
    const slotKey = slotOf(e.code);
    if (slotKey === null) return false;
    // 점프는 표의 `typingSafe` 가 없으므로 입력칸에서는 애초에 여기 오지 않는다.
    jump(slotKey);
  });
}
