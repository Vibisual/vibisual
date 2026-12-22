import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { collectCmdPaneIds, cmdPaneTermId } from '@vibisual/shared';
import type { SubAgent, SubAgentHistoryItem } from '@vibisual/shared';
import { useGraphStore, selectIDEOverlay, isIDESplitMenuSameTab } from '../../stores/graphStore.js';
import {
  orderRecentlyClosedFirst,
  selectRecentlyClosed,
  useRecentlyClosedSessionsStore,
} from '../../stores/recentlyClosedSessionsStore.js';
import { closeTerminal } from './terminalPaneRegistry.js';
import { cmdAttentionText, cmdBlockedText } from '../../utils/cmdSessionSignals.js';
import { useIDEPaneValue, useIDEPaneActions } from './idePane.js';
import { TabContextMenu } from '../Layout/TabContextMenu.js';
import { keepPressUnfocused, useTabBarKeys } from '../Layout/useTabBarKeys.js';
import { HoverTooltip } from '../Layout/HoverTooltip.js';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
import { useTabPushAnimation } from '../../hooks/useTabPushAnimation.js';
import { applyLocalOrder, sameMembers, sameOrder } from '../../hooks/tabPushGeom.js';
// §5.4 #14-2 — 집어 들어 옮기는 손짓 한 벌(활동바·프로젝트 탭과 같은 훅 — 탭은 꾹 누르지 않고 끌어서 든다, (F-6)).
import { usePointerDragReorder } from '../../hooks/usePointerDragReorder.js';
import { sessionDotClass, sessionRunStateOf, serializeBusySubIds, parseBusySubIds, serializePendingSubIds, serializeShellSubIds } from '../../utils/sessionStatus.js';
import { serializeRunningLoops, parseRunningLoops } from './sessionLoopIndicator.js';
// §5.5 #17-34 / §5.4 #14-2 — 탭을 본문으로 끌면 화면이 나뉜다. 탭은 이제 **누른 채 끌면 집어 들고**
//   (네이티브 DnD ❌ — 활동바와 같은 손맛), 어느 자리에 떨어지는지는 이 버스가 판정 쪽으로 날라 준다.
import {
  beginPointerSessionDrag, cancelPointerSessionDrag, endPointerSessionDrag, movePointerSessionDrag,
} from './sessionDragBus.js';
import { cellSessionIds } from './splitLayout.js';
// §5.5 #17-37 — 세션 탭 전환 단축키. 키를 뜻으로, 뜻을 갈 탭으로 바꾸는 판정은 저 모듈 한 곳에 있다.
import { tabSwitchIntentOf, applyTabSwitch, type TabKey, type TabSwitchCommandId } from './tabSwitchKeys.js';
// §6 — 어떤 키가 이 동작인지는 레지스트리가 정한다(여기 키를 적지 않는다).
import { useCommand } from '../../hooks/useCommand.js';
import { keyTokenFromCode } from '@vibisual/shared';
import { notePointerUse } from '../../stores/keyPromoter.js';
import { useIDESlotKey } from './ideSlot.js';
import { useSelectSessionInSplit } from './useSplitDrop.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { useIDEBodyLayout } from './ideBodyLayoutContext.js';
import {
  findHiddenRunningTabs, sameHiddenRunningTabs, noHiddenRunningTabs,
  type HiddenRunningTabs, type TabBox,
} from './hiddenRunningTabs.js';
// §5.5 #17-40 — 탭이 꽉 차 오른쪽 고정 + 와 붙게 되면 인라인 + 는 물러난다.
import { shouldShowInlineNew } from './inlineNewButton.js';
// §5.5 #17-41 — 탭 정렬 손잡이. 줄 세우는 판정은 `tabSort.ts` 가, 커밋은 아래 `commitOrder` 하나가 맡는다.
import { IDETabSortMenu } from './IDETabSortMenu.js';
// §5.5 #17-27 ⑱ — 우측 판에 무엇을 띄울지 판 쪽에서 고르는 목록.
import { IDEPaneLauncherMenu } from './IDEPaneLauncherMenu.js';
import { useActiveSessionTabScroll } from './useActiveSessionTabScroll.js';
import { formatLocaleTime } from '../../utils/localeTime.js';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { requestNotify } from '../../utils/apiRequest.js';
import { ALREADY_GONE_IS_FINE } from '../../utils/appNotices.js';

interface IDETabBarProps {
  subAgents: SubAgent[];
  isCustom: boolean;
  onNewSession: () => void;
  /** 이 창이 맨 앞인가 — §5.5 #17-37 탭 전환 단축키는 맨 앞 창 하나만 받는다(#17-1 (H-5) 와 같은 판정). */
  isFrontPane: boolean;
}

// 도트 색표는 `utils/sessionStatus` 한 곳 — 사본을 두면 화면마다 색이 갈린다.

/**
 * 훅 에이전트의 메인 탭(세션 `null`)을 끌 때 쓰는 키 — 실제 세션 id(`sub-…`)와 겹치지 않는다.
 * 끌기 훅은 키 문자열로만 돌아가므로 `null` 을 그대로 넘길 수 없다.
 */
const MAIN_TAB_DRAG_KEY = '@main';

/** 끌기 키를 세션 id 로 되돌린다 — 메인 탭만 `null` 이다. */
function sessionIdOfDragKey(key: string): string | null {
  return key === MAIN_TAB_DRAG_KEY ? null : key;
}

/** §5.5 #17-9 ④(b) — 가려진 실행 알림 갱신. 스크롤마다 도는 자리라 DOM 을 직접 만진다. */
function applyHiddenIndicator(
  btn: HTMLElement | null,
  countEl: HTMLElement | null,
  count: number,
  label: string,
): void {
  if (!btn) return;
  btn.style.display = count > 0 ? 'flex' : 'none';
  if (count === 0) return;
  if (countEl) countEl.textContent = String(count);
  btn.setAttribute('title', label);
  btn.setAttribute('aria-label', label);
}

export const IDETabBar = memo(function IDETabBar({
  subAgents,
  isCustom,
  onNewSession,
  isFrontPane,
}: IDETabBarProps): React.JSX.Element {
  const { t } = useTranslation();
  const activeSessionId = useIDEPaneValue((o) => o.activeSessionId);
  const paneRevealKey = useIDEPaneValue((o) => o.z);
  const agentId = useIDEPaneValue((o) => o.agentId);
  const { setSession } = useIDEPaneActions();
  const tabPins = useGraphStore((s) => s.tabPins);
  const acknowledgedSubAgents = useGraphStore((s) => s.acknowledgedSubAgents);
  // (판올림 번호 발급 대기) 눌러 들어간 색의 여운 — 스토어 필드 그대로 구독한다(참조 안정).
  const sessionFocusGlow = useGraphStore((s) => s.sessionFocusGlow);
  // §5.5 #17-27 ⑪ (h) ⑤ — 추종 켜짐은 탭에 표시하지 않는다(토글과 추종 띠가 말한다).
  const defaultSubAgents = useGraphStore((s) => s.defaultSubAgents);
  const defaultSubId = agentId ? defaultSubAgents[agentId] ?? null : null;
  const subAgentLabels = useGraphStore((s) => s.subAgentLabels);
  const setSubAgentLabel = useGraphStore((s) => s.setSubAgentLabel);

  // §5.5 #17-11 ⑩ — 루프가 도는 탭 표시(점등 근거는 활동바와 같은 `enabled`). `sessionLoops` 는 매번 새 객체라 켜진 것만 문자열로 뽑아 구독한다.
  const runningLoopKey = useGraphStore((s) => serializeRunningLoops(s.sessionLoops));
  const runningLoops = useMemo(() => parseRunningLoops(runningLoopKey), [runningLoopKey]);
  // 백단 서브에이전트를 가진 탭 — 그 탭의 status 가 idle 이어도 도트는 켜져 있어야 한다.
  //   루프와 같은 수법으로 문자열 하나만 구독해 켜짐이 바뀔 때만 다시 그린다.
  const busySubKey = useGraphStore((s) => serializeBusySubIds(agentId ? s.runningSubagentTasks[agentId] : undefined));
  const busySubIds = useMemo(() => parseBusySubIds(busySubKey), [busySubKey]);
  // §5.5 #17-18 (대기) — 줄만 서 있는 탭도 **끝난 것이 아니다.** 같은 접기 수법이라 줄 선
  //   세션이 실제로 바뀔 때만 다시 그린다.
  const pendingSubKey = useGraphStore((s) => serializePendingSubIds(agentId ? s.queuedCommands[agentId] : undefined));
  const pendingSubIds = useMemo(() => parseBusySubIds(pendingSubKey), [pendingSubKey]);
  // §5.5 #17-9 ⑲ — 백단 셸이 도는 탭은 턴이 끝나도 "완료"가 아니다(sky). 같은 접기 수법.
  const shellSubKey = useGraphStore((s) => serializeShellSubIds(agentId ? s.runningSubagentTasks[agentId] : undefined));
  const shellSubIds = useMemo(() => parseBusySubIds(shellSubKey), [shellSubKey]);
  // §5.5 #17-34 — 지금 분할 칸에 떠 있는 세션들. Set 을 그대로 뽑으면 매 스냅샷마다 새 객체라
  //   선택자가 늘 달라진다 — 도트·루프와 같은 수법으로 문자열 하나만 구독한다.
  const splitSlotKey = useIDESlotKey();
  const isNarrowViewport = useIsNarrowViewport();
  // 탭을 좁게 세울지 — 뷰포트가 아니라 **이 창의 폭**으로 묻는다(타이틀바가 손잡이를 접는 것과 같은 판정).
  //   폰은 언제나 참이고(종전 `max-md` 와 같다), 넓은 화면에서 창만 좁힌 경우도 이제 같은 모양이 된다.
  const { titleBarNarrow: compactTabs } = useIDEBodyLayout();
  const splitCellKey = useGraphStore((s) => {
    const layout = s.ideSplits[splitSlotKey]?.layout;
    return layout ? [...cellSessionIds(layout)].sort().join('|') : '';
  });
  // §5.5 #17-34 — 탭 클릭은 분할을 아는 창구를 지난다(이미 떠 있는 칸이면 그 칸으로 초점만 옮긴다).
  const selectSessionInSplit = useSelectSessionInSplit(splitSlotKey);
  const splitCellSessions = useMemo(
    () => new Set(splitCellKey ? splitCellKey.split('|') : []),
    [splitCellKey],
  );

  // 탭 이름 인라인 편집 — 편집 중인 탭 id와 입력값.
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editValue, setEditValue] = useState('');

  // 표시용 라벨 — 사용자 지정(subAgentLabels) 우선, 없으면 서버 기본 라벨.
  const displayLabel = useCallback(
    (sub: SubAgent): string => subAgentLabels[sub.id] ?? sub.label,
    [subAgentLabels],
  );

  const startRename = useCallback((subId: string) => {
    const sub = subAgents.find((s) => s.id === subId);
    setEditValue(subAgentLabels[subId] ?? sub?.label ?? '');
    setEditingId(subId);
  }, [subAgents, subAgentLabels]);

  const commitRename = useCallback((subId: string) => {
    setSubAgentLabel(subId, editValue);
    setEditingId(null);
    setEditValue('');
  }, [editValue, setSubAgentLabel]);

  const cancelRename = useCallback(() => {
    setEditingId(null);
    setEditValue('');
  }, []);

  // 활성 탭의 인라인 이름 편집(VS Code 의 F2 자리) — 키 배정은 §6 레지스트리(`ide.renameTab`).
  //   임베디드 터미널이 포커스를 쥔 상태(xterm textarea)에서도 동작해야 해서 표에서 `typingSafe` 다.
  //   대신 **리네임 입력 자기 자신**만 `editingId` 로 제외한다.
  useCommand('ide.renameTab', () => {
    if (editingId) return false;
    if (!activeSessionId) return false;
    if (!subAgents.some((s) => s.id === activeSessionId)) return false;
    startRename(activeSessionId);
  });

  // 가로 스크롤 — 네이티브 스크롤바는 탭을 줄여 숨기고 오버레이 썸을 그린다. 페이드·썸은 ref 로 직접 갱신(리렌더 ❌). 끄는 손짓이 이 칸으로 재므로 선언이 앞에 있다.
  const scrollRef = useRef<HTMLDivElement>(null);

  // 드래그 재정렬 — 커밋 왕복 동안 화면을 붙들어 두는 로컬 순서(§5.4 #14-2 (C)).
  // §5.4 #14 밀어내기: 손이 지나가는 즉시 옆 탭이 비켜서야 하므로(드롭까지 기다린 뒤 서버 왕복 ❌)
  //   순서는 여기서 먼저 바뀌고, 손을 뗄 때 그 순서를 그대로 서버에 커밋한다.
  const [localOrder, setLocalOrder] = useState<string[] | null>(null);

  /**
   * 탭 순서 커밋 — **손으로 끌어 맞춘 순서와 정렬 버튼이 세운 순서가 같은 문으로 나간다**(§5.5 #17-41).
   * 화면을 먼저 바꾸고(로컬 순서) 서버에 보낸다 — 서버 왕복을 기다리면 정렬을 눌러도 한 박자 늦게 움직인다.
   */
  const commitOrder = useCallback((order: string[]) => {
    if (!agentId) return;
    if (sameOrder(subAgents.map((s) => s.id), order)) { setLocalOrder(null); return; }
    setLocalOrder(order);
    // snapshot 이 권위 — 커밋이 거절되면 로컬 순서를 놓아 서버 순서로 되돌아간다.
    void requestNotify(`/api/subagents/${agentId}/order`, 'PATCH', { order })
      .then((saved) => { if (!saved.ok) setLocalOrder(null); });
  }, [agentId, subAgents]);

  /*
   * 끌어 옮기기(§5.4 #14-2 (F-6) · 활동바 §5.5 #16-1 (E) 와 한 벌). 문턱(`POINTER_DRAG.dragStartPx`)을 넘으면 곧장 들리고 안에서 떼면 클릭이다(터치만 꾹 누르기).
   * HTML5 DnD 로 되돌리지 마라 — 스크린샷 유령·복귀 연출을 못 고친다. 분할(#17-34)로는 `sessionDragBus` 가 세션을 나른다.
   */
  const dragApi = usePointerDragReorder({
    axis: 'x',
    container: scrollRef,
    keyAttribute: 'data-tab-id',
    order: localOrder ?? subAgents.map((s) => s.id),
    // 닫기 버튼·이름 편집 입력 위에서 시작된 누르기는 그 위젯의 것이다(종전 `closest('button, input')` 가드).
    ignoreSelector: 'button, input',
    // §5.4 #14-2 (F-6) — 꾹 누르지 않는다. 누른 채 문턱을 넘게 끌면 곧장 든다.
    activation: 'drag',
    onDragStart: (key, p) => {
      if (!agentId) return;
      beginPointerSessionDrag({ sessionId: sessionIdOfDragKey(key), agentId, fromCellId: null });
      movePointerSessionDrag(p.x, p.y);
    },
    onDragMove: (_key, p) => { movePointerSessionDrag(p.x, p.y); },
    onCommit: (next, p) => {
      // 탭바 안에서 놓았으면 버스를 받아 주는 자리가 없어 그대로 흘러가고, 본문 위였으면 그 칸이 받는다.
      endPointerSessionDrag(p.x, p.y);
      if (next) commitOrder(next);
    },
    onCancel: () => { cancelPointerSessionDrag(); },
  });

  // 화면에 그릴 순서 = 서버 목록 + (있으면) 로컬 순서 덧씌움. 끄는 동안에는 손이 만든 순서가 이긴다.
  const liveOrder = dragApi.localOrder ?? localOrder;
  const orderedSubs = useMemo(
    () => (liveOrder ? applyLocalOrder(subAgents, liveOrder, (s) => s.id) : subAgents),
    [subAgents, liveOrder],
  );

  // §5.4 #14-2 (G) — 프로젝트 탭과 같은 키로 옮기고·열고·순서를 바꾼다. 순서는 끌어 놓은 것과 같은 길로 저장된다.
  const sessionKeys = useMemo(() => orderedSubs.map((sub) => sub.id), [orderedSubs]);
  const { rovingKey, listProps } = useTabBarKeys({
    keys: sessionKeys,
    activeKey: activeSessionId,
    container: scrollRef,
    dragging: dragApi.dragKey !== null,
    onOpen: selectSessionInSplit,
    onMove: commitOrder,
  });

  /** 고스트에 그릴 이름 — 메인 탭은 세션이 없으므로 그 라벨을 쓴다. */
  const ghostLabel = useMemo((): string => {
    const key = dragApi.dragKey;
    if (key === null) return '';
    if (key === MAIN_TAB_DRAG_KEY) return t('ide.tabbar.agentTabLabel');
    const sub = subAgents.find((s) => s.id === key);
    return sub ? displayLabel(sub) : key;
  }, [dragApi.dragKey, subAgents, displayLabel, t]);

  // 서버가 같은 순서를 돌려줬거나(커밋 반영) 식구가 달라지면(탭 추가·삭제) 로컬 순서는 소임을 다한다.
  useEffect(() => {
    if (!localOrder) return;
    const ids = subAgents.map((s) => s.id);
    if (sameOrder(ids, localOrder) || !sameMembers(ids, localOrder)) setLocalOrder(null);
  }, [subAgents, localOrder]);

  // §5.5 #17-37 — 세션 탭 전환 단축키가 세는 대상 = **탭 줄에 실제로 그려진 순서**(드래그로 바꾼
  //   로컬 순서 포함). 훅 에이전트의 메인 탭(세션 `null`)도 한 칸으로 센다 — 커스텀에는 그 탭이 없다.
  const tabOrder = useMemo<TabKey[]>(
    () => [...(isCustom ? [] : [null]), ...orderedSubs.map((s) => s.id)],
    [isCustom, orderedSubs],
  );

  // §5.5 #17-37 / §6 — 키 판정은 `useCommand`, 여기는 탭 누르는 문으로 흘린다. 맨 앞 창만·이름 편집 중엔 끔(`enabled` — 꺼지면 키를 삼키지 않는다).
  // `typingSafe: true` + 디스패처의 `stopPropagation` — 입력창·xterm 초점에서도 받고 셸로 새지 않게(④).
  const switchEnabled = isFrontPane && !editingId;
  const runSwitch = useCallback((id: TabSwitchCommandId, digit?: number): void => {
    const intent = tabSwitchIntentOf(id, digit);
    if (!intent) return;
    const next = applyTabSwitch(tabOrder, activeSessionId, intent);
    // 갈 곳이 없어도 **디스패처는 이미 삼켰다** — 탭이 하나뿐일 때만 같은 키가 터미널에 탭 문자를
    //   흘려보내면, 사용자에게는 단축키가 '가끔 새는' 물건이 된다(종전 규약 유지).
    if (next) selectSessionInSplit(next.target);
  }, [tabOrder, activeSessionId, selectSessionInSplit]);

  useCommand('ide.tabNext', () => runSwitch('ide.tabNext'), { enabled: switchEnabled });
  useCommand('ide.tabPrev', () => runSwitch('ide.tabPrev'), { enabled: switchEnabled });
  useCommand('ide.tabNextAlt', () => runSwitch('ide.tabNextAlt'), { enabled: switchEnabled });
  useCommand('ide.tabPrevAlt', () => runSwitch('ide.tabPrevAlt'), { enabled: switchEnabled });
  /** 마우스로 바로 옆 탭을 누르면 "옆으로 한 칸"으로 센다 — 쌓이면 "키로도 됩니다"가 뜬다(`stores/keyPromoter.ts`). 멀리 있는 탭은 단축키로 대신할 수 없어 세지 않는다. */
  const notePointerTabSwitch = useCallback((target: TabKey): void => {
    const from = tabOrder.indexOf(activeSessionId);
    const to = tabOrder.indexOf(target);
    if (from < 0 || to < 0) return;
    if (to === from + 1) notePointerUse('ide.tabNext');
    else if (to === from - 1) notePointerUse('ide.tabPrev');
  }, [tabOrder, activeSessionId]);

  useCommand('ide.tabNth', (e) => {
    // 자리표(`Ctrl+1…9`)라 **어느 숫자를 눌렀는지**는 이벤트에서만 알 수 있다.
    const token = keyTokenFromCode(e.code);
    runSwitch('ide.tabNth', token && /^[0-9]$/.test(token) ? Number(token) : undefined);
  }, { enabled: switchEnabled });

  // 활성 탭이 닫히는 집합에 포함되면 인접한 생존 탭(앞→뒤 순)으로 이동, 없으면 null.
  // 단일/일괄 닫기 공용 — 일괄 닫기에서 active 가 대상에 있어도 한 번에 올바른 생존 탭을 고른다.
  // "인접"은 **화면에 보이는** 이웃이어야 하므로 orderedSubs 기준으로 고른다.
  const reassignActiveIfClosing = useCallback((closing: Set<string>) => {
    if (!activeSessionId || !closing.has(activeSessionId)) return;
    const idx = orderedSubs.findIndex((s) => s.id === activeSessionId);
    let survivor: SubAgent | undefined;
    for (let i = idx + 1; i < orderedSubs.length; i++) {
      const s = orderedSubs[i];
      if (s && !closing.has(s.id)) { survivor = s; break; }
    }
    if (!survivor) {
      for (let i = idx - 1; i >= 0; i--) {
        const s = orderedSubs[i];
        if (s && !closing.has(s.id)) { survivor = s; break; }
      }
    }
    setSession(survivor ? survivor.id : null);
  }, [activeSessionId, orderedSubs, setSession]);

  // 탭 1개의 로컬 정리(서버 요청 제외) — PTY 종료 + 낙관적 제거 + 핀/Default 해제.
  // 단일·일괄 닫기가 공유한다. 서버 요청은 호출부가 단일 DELETE 또는 일괄 POST 로 1회만 보낸다.
  const purgeSubLocal = useCallback((subId: string) => {
    if (!agentId) return;
    const store = useGraphStore.getState();
    // §4 — CMD 세션 탭을 닫으면 그 세션의 PTY 를 `paneTree` 의 pane 까지 전부 끈다(기본 termId 만 끄면 분할 셸이 남는다).
    const base = `term:${agentId}:${subId}`;
    const paneTree = store.subAgents[agentId]?.find((x) => x.id === subId)?.paneTree ?? null;
    for (const paneId of collectCmdPaneIds(paneTree)) closeTerminal(cmdPaneTermId(base, paneId));
    // 낙관적 제거 — 서버 왕복/브로드캐스트(혹은 stale full-snapshot)를 기다리지 않고 즉시 탭 제거.
    store.optimisticRemoveSubAgent(agentId, subId);
    store.setTabPin(`subagent:${subId}`, false);
    // 닫힌 서브에이전트가 Default였으면 Default도 해제
    if (store.defaultSubAgents[agentId] === subId) {
      store.setDefaultSubAgent(agentId, null);
    }
  }, [agentId]);

  const deleteSubAgent = useCallback((subId: string) => {
    if (!agentId) return;
    reassignActiveIfClosing(new Set([subId]));
    purgeSubLocal(subId);
    void requestNotify(`/api/subagents/${agentId}/${subId}`, 'DELETE', undefined, ALREADY_GONE_IS_FINE);
  }, [agentId, reassignActiveIfClosing, purgeSubLocal]);

  // 여러 탭 일괄 닫기 — 개별 DELETE(매번 broadcast+checkpoint) 대신 1회 일괄 POST 로 서버 부하/지연을
  // 없앤다("다른 탭 닫기"가 한 개씩 느리게 닫히던 버그). 낙관적 제거는 즉시 모두 반영(React 가 배치).
  const deleteSubAgents = useCallback((ids: string[]) => {
    if (!agentId || ids.length === 0) return;
    if (ids.length === 1) { deleteSubAgent(ids[0]!); return; }
    reassignActiveIfClosing(new Set(ids));
    for (const id of ids) purgeSubLocal(id);
    void requestNotify(`/api/subagents/${agentId}/remove-bulk`, 'POST', { ids });
  }, [agentId, reassignActiveIfClosing, purgeSubLocal, deleteSubAgent]);

  // --- 동작 중 세션 닫기 확인 ---
  // 닫으려는 세션 중 status==='active'(동작 중)인 게 하나라도 있으면 즉시 닫지 않고 확인 팝업을 띄운다.
  // pendingClose = 확인 대기 중인 닫기 대상 세션 id 목록. "닫기" 확정 시 그대로 진행, "취소"/Esc 시 폐기.
  const [pendingClose, setPendingClose] = useState<string[] | null>(null);

  // 닫기 요청 공용 진입점(X 버튼·컨텍스트 메뉴). active 세션이 대상에 없으면 바로 닫고, 있으면 확인 팝업으로.
  const requestClose = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    const hasActive = ids.some((id) => subAgents.find((s) => s.id === id)?.status === 'active');
    if (hasActive) { setPendingClose(ids); return; }
    deleteSubAgents(ids);
  }, [subAgents, deleteSubAgents]);

  const confirmClose = useCallback(() => {
    if (pendingClose) deleteSubAgents(pendingClose);
    setPendingClose(null);
  }, [pendingClose, deleteSubAgents]);

  const cancelClose = useCallback(() => setPendingClose(null), []);
  const confirmBackdrop = useBackdropDismiss(cancelClose);

  // 확인 팝업이 목록으로 보여줄, 닫힘 대상 중 실제 동작 중인 세션들.
  const pendingActiveSubs = useMemo(() => {
    if (!pendingClose) return [];
    return pendingClose
      .map((id) => subAgents.find((s) => s.id === id))
      .filter((s): s is SubAgent => !!s && s.status === 'active');
  }, [pendingClose, subAgents]);

  // 확인 팝업 열림 동안 Esc 로 취소.
  useEffect(() => {
    if (!pendingClose) return;
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); setPendingClose(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [pendingClose]);

  const handleClose = useCallback((e: React.MouseEvent, subId: string) => {
    e.stopPropagation();
    requestClose([subId]);
  }, [requestClose]);

  // 페이드·썸의 나머지 손잡이(스크롤 칸 자체는 위에서 이미 선언했다 — 끄는 손짓이 그것을 기준으로 잰다).
  const fadeLeftRef = useRef<HTMLDivElement>(null);
  const fadeRightRef = useRef<HTMLDivElement>(null);
  const thumbRef = useRef<HTMLDivElement>(null);

  // §5.5 #17-9 ④(b) — 스크롤 밖으로 밀린 실행 중 탭 알림. 판정은 순수 모듈, 여기는 DOM 반영만.
  const hiddenLeftRef = useRef<HTMLButtonElement>(null);
  const hiddenRightRef = useRef<HTMLButtonElement>(null);
  const hiddenLeftCountRef = useRef<HTMLSpanElement>(null);
  const hiddenRightCountRef = useRef<HTMLSpanElement>(null);
  const runningIdsRef = useRef<ReadonlySet<string>>(new Set<string>());
  const hiddenRef = useRef<HiddenRunningTabs>(noHiddenRunningTabs());

  // §5.5 #17-40 — 마지막 탭 옆에 붙어 따라다니는 인라인 + (새 세션). 탭이 폭을 다 먹어
  //   오른쪽 고정 + 옆까지 밀려오면 같은 버튼이 두 번 찍힌 것처럼 보여 감춘다.
  //   판정은 순수 모듈이 하고, 여기서는 **바뀔 때만** display 를 쓴다(스크롤마다 리렌더 ❌).
  const inlineNewRef = useRef<HTMLButtonElement>(null);

  const syncHiddenRunning = useCallback((el: HTMLDivElement) => {
    const boxes: TabBox[] = [];
    for (const child of Array.from(el.children)) {
      // 탭이 아닌 자식(마지막 인라인 New 버튼)은 `data-tab-id` 가 없어 자연히 걸러진다.
      if (!(child instanceof HTMLElement)) continue;
      const id = child.dataset.tabId;
      if (!id) continue;
      boxes.push({ id, left: child.offsetLeft, right: child.offsetLeft + child.offsetWidth });
    }
    const hidden = findHiddenRunningTabs(boxes, runningIdsRef.current, el.scrollLeft, el.clientWidth);
    if (sameHiddenRunningTabs(hidden, hiddenRef.current)) return;
    hiddenRef.current = hidden;
    applyHiddenIndicator(hiddenLeftRef.current, hiddenLeftCountRef.current, hidden.left.length,
      t('ide.tabbar.hiddenRunning', { count: hidden.left.length }));
    applyHiddenIndicator(hiddenRightRef.current, hiddenRightCountRef.current, hidden.right.length,
      t('ide.tabbar.hiddenRunning', { count: hidden.right.length }));
  }, [t]);

  /** 그 방향으로 처음 만나는 실행 탭으로 이동 — 선택하면 아래 "활성 탭 자동 가시화"가 스크롤까지 맡는다. */
  const jumpToHidden = useCallback((dir: 'left' | 'right') => {
    const id = hiddenRef.current[dir][0];
    if (id) setSession(id);
  }, [setSession]);

  /** §5.5 #17-40 — 인라인 `+` 의 자리·노출. 값이 바뀔 때만 style 을 쓴다(쓰기→읽기는 강제 리플로우). 버튼 자기 폭은 세지 않는다 — 숨김↔노출 진동을 막는다. */
  const syncInlineNew = useCallback((el: HTMLDivElement) => {
    const btn = inlineNewRef.current;
    if (!btn) return;
    let tabsRight = 0;
    for (let i = el.children.length - 1; i >= 0; i -= 1) {
      const child = el.children[i];
      // 탭이 아닌 자식(인라인 + 자신)은 `data-tab-id` 가 없어 자연히 걸러진다.
      if (!(child instanceof HTMLElement) || !child.dataset.tabId) continue;
      tabsRight = child.offsetLeft + child.offsetWidth;
      break;
    }
    const show = shouldShowInlineNew(tabsRight, el.clientWidth);
    // 지금 상태는 별도 ref 가 아니라 **버튼 자신에게** 묻는다 — 인라인 style 읽기라
    //   리플로우가 없고, 버튼이 다시 마운트되어도 기억과 화면이 어긋나지 않는다.
    if ((btn.style.display !== 'none') === show) return;
    btn.style.display = show ? '' : 'none';
  }, []);

  const updateScrollState = useCallback(() => {
    const el = scrollRef.current;
    const fL = fadeLeftRef.current;
    const fR = fadeRightRef.current;
    const th = thumbRef.current;
    if (!el || !fL || !fR || !th) return;
    // §5.5 #17-40 — 인라인 + 를 먼저 정리한다. 이 버튼이 사라지면 `scrollWidth` 가 줄어드니
    //   아래 페이드·썸 계산은 **정리된 뒤의** 폭을 봐야 한 프레임 어긋나지 않는다.
    syncInlineNew(el);
    const overflow = el.scrollWidth - el.clientWidth;
    fL.classList.toggle('scroll-fade-shown', el.scrollLeft > 4);
    fR.classList.toggle('scroll-fade-shown', overflow - el.scrollLeft > 4);
    // 넘치지 않는 경우(아래 early return)에도 알림은 꺼져야 하므로 여기서 먼저 맞춘다.
    syncHiddenRunning(el);
    if (overflow <= 0 || el.clientWidth <= 0) {
      th.style.opacity = '0';
      th.style.width = '0px';
      return;
    }
    const ratio = el.clientWidth / el.scrollWidth;
    const width = Math.max(24, el.clientWidth * ratio);
    const left = (el.scrollLeft / overflow) * (el.clientWidth - width);
    th.style.opacity = '1';
    th.style.width = `${width}px`;
    th.style.transform = `translateX(${left}px)`;
  }, [syncHiddenRunning, syncInlineNew]);

  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    updateScrollState();
    el.addEventListener('scroll', updateScrollState, { passive: true });
    const ro = new ResizeObserver(updateScrollState);
    ro.observe(el);
    // 다중 ResizeObserver — 부모 트리 사이즈 변화도 잡는다(Electron maximize/restore 가
    // 자식 ResizeObserver 를 누락하는 케이스 대응).
    if (el.parentElement) ro.observe(el.parentElement);
    ro.observe(document.documentElement);
    const onWinResize = (): void => {
      updateScrollState();
      requestAnimationFrame(updateScrollState);
    };
    window.addEventListener('resize', onWinResize);
    return () => {
      el.removeEventListener('scroll', updateScrollState);
      ro.disconnect();
      window.removeEventListener('resize', onWinResize);
    };
  }, [updateScrollState]);

  // 탭 수·이름·핀이 바뀌면 다시 잰다. 도는 탭 집합도 여기서 — 가려진 알림 수가 따라 바뀌어야 한다.
  useEffect(() => {
    runningIdsRef.current = new Set(subAgents.filter((s) => s.status === 'active').map((s) => s.id));
    updateScrollState();
  }, [subAgents, tabPins, updateScrollState]);

  // §5.4 #14 — 순서가 바뀌면 옆 세션 탭이 **밀려나며** 제자리에 앉는다(FLIP). 끌고 있는 탭은 손을 바로
  // 따라오고 이웃은 살짝 넘겼다 돌아온다. 탭을 닫아 옆이 메워질 때도 같은 재생이 돈다.
  useTabPushAnimation({
    container: scrollRef,
    keyAttribute: 'data-tab-id',
    order: orderedSubs.map((s) => s.id),
    leadKey: dragApi.dragKey,
  });

  // 휠은 기본적으로 세로지만 가로 스크롤 영역에서는 가로로 변환 — VS Code 동일 동작.
  // shiftKey 휠이나 trackpad 가로 휠(deltaX)도 자연스럽게 처리.
  const handleWheel = useCallback((e: React.WheelEvent<HTMLDivElement>) => {
    const el = scrollRef.current;
    if (!el) return;
    if (el.scrollWidth <= el.clientWidth) return;
    const delta = Math.abs(e.deltaY) > Math.abs(e.deltaX) ? e.deltaY : e.deltaX;
    if (delta === 0) return;
    el.scrollLeft += delta;
    e.preventDefault();
  }, []);

  // 같은 세션으로 창을 다시 열 때도 탭을 보여 준다. 드래그 중에는 손의 스크롤이 우선한다.
  useActiveSessionTabScroll({
    container: scrollRef,
    sessionId: activeSessionId,
    orderKey: orderedSubs.map((sub) => sub.id).join('\0'),
    revealKey: paneRevealKey,
    paused: dragApi.dragKey !== null,
  });

  // --- Context menu ---
  const [ctx, setCtx] = useState<{ subId: string; index: number; x: number; y: number } | null>(null);

  const handleContextMenu = useCallback((e: React.MouseEvent, subId: string, index: number) => {
    e.preventDefault();
    e.stopPropagation();
    setCtx({ subId, index, x: e.clientX, y: e.clientY });
  }, []);

  const ctxIsPinned = ctx ? !!tabPins[`subagent:${ctx.subId}`] : false;
  const ctxIsDefault = ctx ? defaultSubId === ctx.subId : false;
  // ctx.index 는 **화면에 보이는** 자리다 — 좌/우 판정도 같은 순서(orderedSubs)로 봐야 어긋나지 않는다.
  const ctxHasOthers = useMemo(() => {
    if (!ctx) return false;
    return orderedSubs.some((s, i) => i !== ctx.index && !tabPins[`subagent:${s.id}`]);
  }, [ctx, orderedSubs, tabPins]);
  const ctxHasLeft = useMemo(() => {
    if (!ctx) return false;
    return orderedSubs.some((s, i) => i < ctx.index && !tabPins[`subagent:${s.id}`]);
  }, [ctx, orderedSubs, tabPins]);
  const ctxHasRight = useMemo(() => {
    if (!ctx) return false;
    return orderedSubs.some((s, i) => i > ctx.index && !tabPins[`subagent:${s.id}`]);
  }, [ctx, orderedSubs, tabPins]);
  // §5.5 #17-34 ⑬ — 메뉴로 나누는 기준 칸(초점 칸, 안 나뉜 창이면 창 전체)이 이미 그 탭을 보여 주면
  //   어느 쪽으로 나눠도 제자리라 스토어가 아무 일도 하지 않는다. 헛눌리게 두지 않고 드래그와 같은 말로 흐린다.
  //   기준은 스토어 `dropSessionOnIDECell` 이 보는 그대로다 — 판정은 스토어 곁 한 함수(시험이 둘을 대조한다).
  const ctxSplitSame = useGraphStore((s) => (ctx ? isIDESplitMenuSameTab(s, splitSlotKey, ctx.subId) : false));

  const handleCtxAction = useCallback((action: 'close' | 'closeOthers' | 'closeLeft' | 'closeRight' | 'closeAll' | 'togglePin' | 'toggleDefault' | 'splitRight' | 'splitDown') => {
    if (!ctx) return;
    const store = useGraphStore.getState();

    // §5.5 #17-34 — 끌어다 놓는 것과 같은 동작을 메뉴로도. 대상 칸을 `null` 로 주면 초점 칸이
    //   기준이 되고(아직 안 나눴으면 창 전체), 그 다음 그 세션으로 초점이 따라간다.
    if (action === 'splitRight' || action === 'splitDown') {
      store.dropSessionOnIDECell(splitSlotKey, null, action === 'splitRight' ? 'right' : 'bottom', ctx.subId);
      setSession(ctx.subId);
      return;
    }
    if (action === 'togglePin') {
      store.setTabPin(`subagent:${ctx.subId}`, !ctxIsPinned);
      return;
    }
    if (action === 'toggleDefault') {
      if (!agentId) return;
      store.setDefaultSubAgent(agentId, ctxIsDefault ? null : ctx.subId);
      return;
    }

    let targets: SubAgent[] = [];
    if (action === 'close') {
      const target = orderedSubs[ctx.index];
      if (target) targets = [target];
    } else if (action === 'closeOthers') {
      targets = orderedSubs.filter((s, i) => i !== ctx.index && !tabPins[`subagent:${s.id}`]);
    } else if (action === 'closeLeft') {
      targets = orderedSubs.filter((_, i) => i < ctx.index).filter((s) => !tabPins[`subagent:${s.id}`]);
    } else if (action === 'closeRight') {
      targets = orderedSubs.filter((_, i) => i > ctx.index).filter((s) => !tabPins[`subagent:${s.id}`]);
    } else if (action === 'closeAll') {
      targets = orderedSubs.filter((s) => !tabPins[`subagent:${s.id}`]);
    }

    // 단일은 단일 DELETE, 다중은 1회 일괄 POST 로 닫는다(deleteSubAgents 가 분기).
    // 단, 대상에 동작 중(active) 세션이 있으면 requestClose 가 확인 팝업을 먼저 띄운다.
    if (targets.length > 0) requestClose(targets.map((t) => t.id));
  }, [ctx, ctxIsPinned, ctxIsDefault, agentId, orderedSubs, tabPins, requestClose, splitSlotKey, setSession]);

  return (
    <div className="flex h-9 flex-shrink-0 items-end gap-0 border-b border-gray-700 bg-vb-ide-tabbar">
      {/* Hook 에이전트: 메인 세션 탭 (프롬프트+결과 read-only) */}
      {!isCustom && (
        <button
          type="button"
          // §5.5 #17-34 — 메인 탭도 칸으로 끌어 놓을 수 있다(세션 `null` = 에이전트 전체 합본).
          //   이 탭은 스크롤 칸 **밖**이라 재정렬 대상이 아니다 — 같은 훅이 받되 순서는 그대로 두고
          //   버스만 돈다(measure 에 안 잡히므로 `resolveAxisReorder` 가 늘 `null` 을 낸다).
          onPointerDown={(e) => { dragApi.onPointerDown(e, MAIN_TAB_DRAG_KEY); }}
          onClick={() => {
            if (dragApi.consumeClick()) return;
            notePointerTabSwitch(null);
            selectSessionInSplit(null);
          }}
          style={dragApi.dragKey !== null ? { touchAction: 'none' } : undefined}
          className={`flex h-8 flex-shrink-0 items-center gap-1.5 border-r border-gray-700 px-3 text-xs transition-colors ${
            activeSessionId === null
              ? 'border-b-2 border-b-blue-400 bg-gray-800 text-white'
              : 'bg-gray-900/40 text-gray-400 hover:bg-gray-800/60 hover:text-gray-300'
          } ${dragApi.dragKey === MAIN_TAB_DRAG_KEY ? 'opacity-0' : ''}`}
        >
          <span className="h-1.5 w-1.5 rounded-full bg-gray-400" />
          <HoverTooltip className={`truncate ${compactTabs ? 'max-w-[4.5rem]' : 'max-w-[100px]'}`} label={t('ide.tabbar.agentTabLabel')} />
        </button>
      )}

      {/* SubAgent session tabs — 가로 스크롤 컨테이너 (overflow 시 좌/우 페이드 + hover 오버레이 썸) */}
      <div className="group/tabscroll relative flex min-w-0 flex-1 items-end">
        <div
          ref={scrollRef}
          {...listProps}
          aria-label={t('ide.tabbar.listLabel')}
          onWheel={handleWheel}
          className="scrollbar-overlay relative flex h-9 min-w-0 flex-1 items-end overflow-x-auto overflow-y-hidden"
        >
          {orderedSubs.map((sub, index) => {
        const isActive = activeSessionId === sub.id;
        // 도트 색 = 공유 판정(실행/실패/완료·미확인/완료·확인) → 공유 색표. 규약은 한 곳에만 있다.
        const isAcked = !!acknowledgedSubAgents[sub.id];
        // (판올림 번호 발급 대기) 방금 눌러 들어간 색이 10초간 남아 뛴다 — 도착과 동시에 색이
        //   꺼져 무엇을 눌렀는지 알 수 없던 것(§5.5 #17-1). 실제로 무슨 일이 생기면 그쪽이 이긴다.
        const dot = sessionDotClass(
          sessionRunStateOf(sub, isAcked, busySubIds.has(sub.id), pendingSubIds.has(sub.id), shellSubIds.has(sub.id)),
          sessionFocusGlow[sub.id], Date.now(),
        );
        // §4 (CMD ①) — 막힌 세션은 **새 모양을 발명하지 않고** 기존 도트에 앰버 링만 덧입힌다
        //   (§2.4 '잠듦'이 상태 유니온을 늘리지 않고 표기 한 줄만 덧붙인 것과 같은 규율).
        const blockedRing = sub.blocked ? ' ring-2 ring-amber-400/80' : '';
        // §4 (CMD ②) — 전경 프로세스명은 **라벨을 덮지 않고** 도트 툴팁에만 덧붙인다(사용자 rename 우선).
        const tabTitle = [
          displayLabel(sub), sub.foregroundProcess,
          sub.blocked ? cmdBlockedText(t, sub) : undefined,
          sub.attention ? cmdAttentionText(t, sub.attention) : undefined,
        ]
          .filter((x): x is string => !!x && x.length > 0)
          .join(' · ');
        const isDragging = dragApi.dragKey === sub.id;
        const inSplitCell = splitCellSessions.has(sub.id);
        const isPinned = !!tabPins[`subagent:${sub.id}`];
        const isDefault = defaultSubId === sub.id;
        // 이 탭의 루프가 켜져 있는 동안에만 값이 있다 — [정지]·삭제·중지로 꺼지면 아이콘도 사라진다.
        // 툴팁은 활동바 배지와 같은 표기를 기존 i18n 키 조합으로 말한다(신규 키 ❌).
        const loopRun = runningLoops.get(sub.id);
        const loopTitle = loopRun
          ? `${t('ide.activityBar.loop')} — ${loopRun.total !== null
            ? t('ide.loop.progressCount', { done: loopRun.completed, total: loopRun.total })
            : t('ide.loop.progressInfinite', { done: loopRun.completed })}`
          : '';
        return (
          // 밀림 재생(`useTabPushAnimation`)이 미는 것은 이 겉칸이다 — 탭 본체가 고스트로 떠나도
          //   자리는 남아 있어야 하고(점선 홈), 자리를 미는 것과 본체를 숨기는 것이 같은 노드면
          //   `opacity-0` 이 홈까지 지운다(활동바 §5.5 #16-1 (E) 와 같은 구조).
          <div
            key={sub.id}
            data-tab-id={sub.id}
            data-tab-key={sub.id}
            role="presentation"
            className="relative flex flex-shrink-0 items-end"
          >
            {isDragging && (
              <span className="pointer-events-none absolute bottom-0 left-0 right-0 h-8 rounded-t border border-dashed border-blue-400/60 bg-blue-400/10" />
            )}
          <div
            role="tab"
            aria-selected={isActive}
            aria-label={displayLabel(sub)}
            aria-keyshortcuts="Alt+ArrowLeft Alt+ArrowRight"
            tabIndex={sub.id === rovingKey ? 0 : -1}
            data-tab-surface
            onMouseDown={keepPressUnfocused}
            onPointerDown={(e) => { dragApi.onPointerDown(e, sub.id); }}
            onClick={() => {
              if (dragApi.consumeClick()) return;
              notePointerTabSwitch(sub.id);
              selectSessionInSplit(sub.id);
            }}
            onContextMenu={(e) => handleContextMenu(e, sub.id, index)}
            // 끄는 동안 브라우저가 스크롤·선택으로 가로채지 않게(터치·펜 포함).
            style={dragApi.dragKey !== null ? { touchAction: 'none' } : undefined}
            className={`group relative flex h-8 flex-shrink-0 cursor-pointer select-none items-center gap-1.5 border-r border-gray-700 pl-3 pr-1.5 text-xs outline-none transition-colors focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-blue-400 ${
              isActive
                ? 'border-b-2 border-b-blue-400 bg-gray-800 text-white'
                : inSplitCell
                  // §5.5 #17-34 — 초점은 아니지만 **지금 옆 칸에 떠 있는** 세션. 옅은 밑줄로 그 사실만 말한다.
                  ? 'border-b-2 border-b-blue-400/40 bg-gray-800/50 text-gray-300 hover:bg-gray-800/70'
                  : 'bg-gray-900/40 text-gray-400 hover:bg-gray-800/60 hover:text-gray-300'
            } ${isDragging ? 'opacity-0' : ''}`}
          >
            {isPinned && (
              <span className="flex-shrink-0 cursor-help" title={t('tabMenu.pinTooltip')}>
                <svg className="h-2.5 w-2.5 text-amber-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 17v5" />
                  <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
                </svg>
              </span>
            )}
            {isDefault && (
              <span className="flex-shrink-0 cursor-help" title={t('tabMenu.defaultTooltip')}>
                <svg className="h-2.5 w-2.5 text-emerald-400" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M12 2.5l2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3-5.8 3 1.1-6.5L2.6 9.3l6.5-.9z" />
                </svg>
              </span>
            )}
            {loopRun && (
              <span className="flex-shrink-0 cursor-help text-amber-400" title={loopTitle}>
                <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                  <path d="M17 2l4 4-4 4" />
                  <path d="M3 11v-1a4 4 0 0 1 4-4h14" />
                  <path d="M7 22l-4-4 4-4" />
                  <path d="M21 13v1a4 4 0 0 1-4 4H3" />
                </svg>
              </span>
            )}
            <span className={`h-1.5 w-1.5 rounded-full ${dot}${blockedRing}`} title={tabTitle} />
            {/* §4 (CMD 2차 ⑪(C)) — 보지 않은 주의(턴 끝·알림). 상태 도트와 다른 뜻이라 그 옆에 점 하나로 선다. 떠 있는 탭은 서버가 곧 지우므로 그 사이 깜빡이지 않게 그리지 않는다. */}
            {sub.attention && !isActive && !inSplitCell && (
              <span role="img" aria-label={tabTitle} title={tabTitle} className="-ml-0.5 h-1.5 w-1.5 flex-shrink-0 rounded-full bg-cyan-300" />
            )}
            {editingId === sub.id ? (
              <input
                aria-label={t('tabMenu.rename')}
                autoFocus
                value={editValue}
                onChange={(e) => setEditValue(e.target.value)}
                onClick={(e) => e.stopPropagation()}
                onMouseDown={(e) => e.stopPropagation()}
                onKeyDown={(e) => {
                  e.stopPropagation();
                  if (e.key === 'Enter') commitRename(sub.id);
                  else if (e.key === 'Escape') cancelRename();
                }}
                onBlur={() => commitRename(sub.id)}
                className={`rounded border border-blue-400/60 bg-gray-900 px-1 py-0.5 text-xs text-gray-100 outline-none ${compactTabs ? 'w-[6.5rem]' : 'w-[120px]'}`}
              />
            ) : (
              // 탭 크기 고정 — 이름이 길면 ...(truncate). HoverTooltip 으로 전체 라벨 빠르게 호버 표시.
              //   좁은 창(폰·좁힌 창 — `compactTabs`)에서는 120px 탭 두 개면 창이 찬다 — **지금 보고 있는 탭만**
              //   넓게 두고 나머지는 좁혀, 세션이 여럿일 때 옆 탭이 창 밖으로 밀리지 않게 한다.
              <HoverTooltip
                className={`truncate ${compactTabs ? (isActive ? 'w-[6.5rem]' : 'w-[4rem]') : 'w-[120px]'}`}
                label={displayLabel(sub)}
              />
            )}
            <button
              type="button"
              onClick={(e) => handleClose(e, sub.id)}
              tabIndex={sub.id === rovingKey ? 0 : -1}
              className={`flex h-4 w-4 flex-shrink-0 items-center justify-center rounded text-gray-500 opacity-0 transition-all hover:bg-gray-600/50 hover:text-gray-200 group-hover:opacity-100 focus-visible:opacity-100 ${
                // 터치엔 hover 가 없다 — 폰에서 세션을 닫을 유일한 길. 좁은 탭이 X 로 덮이지 않게
                // **지금 보고 있는 탭**에만 띄우고, 손가락 크기에 맞춰 조금 키운다.
                isActive ? 'pointer-coarse:h-5 pointer-coarse:w-5 pointer-coarse:opacity-100' : ''
              }`}
              aria-label={t('ide.tabbar.closeTabNamed', { name: sub.label })}
              title={t('ide.tabbar.closeTab')}
            >
              <svg className="h-2.5 w-2.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
                <line x1="18" y1="6" x2="6" y2="18" />
                <line x1="6" y1="6" x2="18" y2="18" />
              </svg>
            </button>
          </div>
          </div>
        );
          })}
          {/* 세션 탭 바로 옆 인라인 New 버튼 — 우측 끝 + 버튼이 멀어서, 마지막 탭 옆에 바로 붙는다(크롬식).
              §5.5 #17-29 — 훅 버블은 읽기 전용이라 세션을 새로 붙일 손잡이 자체를 두지 않는다.
              §5.5 #17-40 — 탭이 폭을 다 먹어 오른쪽 고정 + 에 붙으면 `syncInlineNew` 가 이 버튼을 감춘다. */}
          {isCustom && (
          <button
            ref={inlineNewRef}
            type="button"
            onClick={onNewSession}
            className="flex h-8 w-8 flex-shrink-0 items-center justify-center self-end text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-300"
            title={t('ide.tabbar.newSession')}
          >
            <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round">
              <line x1="12" y1="5" x2="12" y2="19" />
              <line x1="5" y1="12" x2="19" y2="12" />
            </svg>
          </button>
          )}
        </div>
        {/* 좌/우 에지 페이드 — 가려진 방향에만 표시 (imperative class toggle) */}
        <div ref={fadeLeftRef} className="scroll-fade-left" />
        <div ref={fadeRightRef} className="scroll-fade-right" />
        {/* §5.5 #17-9 ④(b) — 이쪽에 가려진 실행 탭 알림(ref 로 갱신). 누르면 그 방향 첫 실행 탭으로. */}
        <button
          ref={hiddenLeftRef}
          type="button"
          onClick={() => jumpToHidden('left')}
          style={{ display: 'none' }}
          className="absolute bottom-1 left-0 z-20 items-center gap-1 rounded-r border border-l-0 border-blue-400/40 bg-gray-900/95 py-0.5 pl-0.5 pr-1.5 text-blue-200 transition-colors hover:bg-gray-800"
        >
          <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M15 18l-6-6 6-6" />
          </svg>
          <span className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-blue-400" />
          <span ref={hiddenLeftCountRef} className="text-[12px] font-semibold tabular-nums">0</span>
        </button>
        <button
          ref={hiddenRightRef}
          type="button"
          onClick={() => jumpToHidden('right')}
          style={{ display: 'none' }}
          className="absolute bottom-1 right-0 z-20 items-center gap-1 rounded-l border border-r-0 border-blue-400/40 bg-gray-900/95 py-0.5 pl-1.5 pr-0.5 text-blue-200 transition-colors hover:bg-gray-800"
        >
          <span className="h-1.5 w-1.5 flex-shrink-0 animate-pulse rounded-full bg-blue-400" />
          <span ref={hiddenRightCountRef} className="text-[12px] font-semibold tabular-nums">0</span>
          <svg className="h-3 w-3" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
            <path d="M9 18l6-6-6-6" />
          </svg>
        </button>
        {/* 오버레이 스크롤바 썸 — 탭 위로 떠서 hover 시 표시. 레이아웃 점유 X. style 은 ref 로 직접 갱신. */}
        <div
          ref={thumbRef}
          className="pointer-events-none absolute bottom-0 left-0 h-[3px] rounded-full bg-slate-400/0 transition-[background-color] duration-200 group-hover/tabscroll:bg-slate-400/50"
          style={{ opacity: 0, width: 0 }}
        />
      </div>

      {/* New tab button — 커스텀 에이전트만(§5.5 #17 / #17-29 훅 버블 = 읽기 전용) */}
      {isCustom && (
        <button
          type="button"
          onClick={onNewSession}
          className="flex h-8 w-8 flex-shrink-0 items-center justify-center text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-300"
          title={t('ide.tabbar.newSession')}
        >
          <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.5}>
            <line x1="12" y1="5" x2="12" y2="19" />
            <line x1="5" y1="12" x2="19" y2="12" />
          </svg>
        </button>
      )}

      {/* §5.5 #17-41 — 탭 정렬. `+` 바로 오른쪽에 서고, 세울 줄이 있을 때(세션 2개 이상)만 뜬다.
          정렬은 세션을 만들지 않으므로 훅 버블에서도 쓸 수 있다(#17-29 의 읽기 전용 경계 밖). */}
      <IDETabSortMenu subs={orderedSubs} agentId={agentId} onSort={commitOrder} />

      {/* §5.5 #17-27 ⑱ (a) — [우측 판] 목록(정렬 바로 오른쪽). 세션을 안 만들어 훅 버블에도 선다(#17-29 는 새 일 시키기만 막는다). */}
      <IDEPaneLauncherMenu />

      {/* History(폴더) button — 이 cwd에서 쓰였던 과거 세션을 다시 열기.
          §5.5 #17-29 — 되살리기도 세션 추가라 훅 버블에는 두지 않는다. */}
      {isCustom && <HistoryButton />}

      {ctx && (
        <TabContextMenu
          x={ctx.x}
          y={ctx.y}
          isPinned={ctxIsPinned}
          isDefault={ctxIsDefault}
          hasOthers={ctxHasOthers}
          hasLeft={ctxHasLeft}
          hasRight={ctxHasRight}
          showDetach={false}
          showRename
          // §5.5 #17-34 — 폰 폭에서는 나눠 봐야 두 칸 다 못 읽는다. 그 화면에서는 메뉴를 아예 안 준다.
          showSplit={!isNarrowViewport}
          splitBlockedReason={ctxSplitSame ? t('ide.split.alreadyHere') : undefined}
          onAction={(action) => {
            // §5.4 #14-1 — IDE 서브에이전트 탭은 detach 미지원. showDetach=false 라 도달하지 않지만
            // 타입 좁힘을 위해 가드.
            if (action === 'detach') return;
            // §5.4 #14-4 — "닫은 탭 다시 열기"는 프로젝트 탭바만의 것이다(onReopen 미전달 →
            //   메뉴에 항목 자체가 없다). 도달하지 않지만 타입 좁힘을 위한 가드.
            if (action === 'reopenClosed' || action === 'recentlyClosed') return;
            if (action === 'rename') { startRename(ctx.subId); return; }
            handleCtxAction(action);
          }}
          onClose={() => setCtx(null)}
        />
      )}

      {/* 동작 중 세션 닫기 확인 팝업 — 대상에 active 세션이 있을 때만. IDE 모달 위(`z-dialog-over`)로 body 포털. */}
      {pendingClose && (
        <LayerRoot
          modal={{ role: 'alertdialog', labelledBy: 'session-close-title' }}
          className="fixed inset-0 z-dialog-over flex items-center justify-center bg-black/60"
          {...confirmBackdrop}
        >
          <div className="mx-4 w-[clamp(20rem,34vw,28rem)] max-w-[calc(100vw-2rem)] rounded-lg border border-gray-700 bg-gray-900 shadow-xl shadow-black/40">
            <div id="session-close-title" className="border-b border-gray-800 px-5 py-3 text-sm font-semibold text-gray-100">
              {t('ide.tabbar.confirmCloseTitle')}
            </div>
            <div className="px-5 py-4">
              <p className="text-sm text-gray-300">{t('ide.tabbar.confirmCloseMessage')}</p>
              {pendingActiveSubs.length > 0 && (
                <ul className="scrollbar-thin mt-3 flex max-h-40 flex-col gap-1 overflow-y-auto">
                  {pendingActiveSubs.map((sub) => (
                    <li key={sub.id} className="flex items-center gap-2 text-xs text-gray-300">
                      <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-blue-400" />
                      <span className="truncate">{displayLabel(sub)}</span>
                    </li>
                  ))}
                </ul>
              )}
              <div className="mt-4 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={cancelClose}
                  className="rounded border border-gray-700 bg-gray-800 px-3 py-1.5 text-sm text-gray-200 transition-colors hover:bg-gray-700"
                >
                  {t('ide.tabbar.confirmCloseCancel')}
                </button>
                <button
                  type="button"
                  autoFocus
                  onClick={confirmClose}
                  className="rounded border border-red-700 bg-red-800 px-3 py-1.5 text-sm text-white transition-colors hover:bg-red-700"
                >
                  {t('ide.tabbar.confirmCloseConfirm')}
                </button>
              </div>
            </div>
          </div>
        </LayerRoot>
      )}

      {/* 손에 들린 탭은 `document.body` 로 포털한다 — IDE 창은 캔버스의 자식이라 React Flow `transform` 아래 `fixed` 가 어긋난다(§5.5 #17-6). 자리는 훅의 `transform`. */}
      {dragApi.dragKey !== null && typeof document !== 'undefined' && createPortal(
        <div
          ref={dragApi.ghostRef}
          aria-hidden
          className="pointer-events-none fixed left-0 top-0 z-drag will-change-transform"
          /* 집는 순간 원본 치수를 그대로 입는다 — 탭 폭은 라벨·닫기·글리프가 함께 정해 클래스 흉내로는 크기가 튄다. */
          style={dragApi.dragSize ?? undefined}
        >
          {/* 안쪽은 원본 탭과 같은 뼈대(`pl-3 pr-1.5 gap-1.5` + 도트 + 라벨). 치수는 겉이 정한다. */}
          <div className="flex h-full w-full items-center gap-1.5 rounded border border-blue-400/70 bg-gray-800 pl-3 pr-1.5 text-xs text-white shadow-lg shadow-black/60">
            <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-blue-400" />
            <span className="min-w-0 flex-1 truncate">{ghostLabel}</span>
          </div>
        </div>,
        document.body,
      )}
    </div>
  );
});

// ─── History 팝업 ───

function HistoryButton(): React.JSX.Element | null {
  const { t } = useTranslation();
  const agentId = useIDEPaneValue((o) => o.agentId);
  const { setSession } = useIDEPaneActions();
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<SubAgentHistoryItem[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!agentId) return;
    setLoading(true);
    setError(null);
    fetch(`/api/subagents/${agentId}/history`)
      .then(async (r) => {
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        return (await r.json()) as { ok: boolean; items?: SubAgentHistoryItem[] };
      })
      .then((data) => setItems(data.items ?? []))
      .catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
      .finally(() => setLoading(false));
  }, [agentId]);

  useEffect(() => {
    if (open) load();
  }, [open, load]);

  // §5.5 #17-52 — 방금 닫은 세션을 앞에 세운다. 표시는 팝업이 닫힐 때, 실제로 그려졌던 줄만 푼다.
  const recentIds = useRecentlyClosedSessionsStore(selectRecentlyClosed(agentId));
  const recentSet = useMemo(() => new Set(recentIds), [recentIds]);
  const ordered = useMemo(
    () => (items ? orderRecentlyClosedFirst(items, recentIds) : null),
    [items, recentIds],
  );
  const shownRecentRef = useRef<string[]>([]);
  useEffect(() => {
    if (!open || loading || error || !ordered) return;
    const shown = ordered.filter((it) => recentSet.has(it.subAgentId)).map((it) => it.subAgentId);
    if (shown.length > 0) shownRecentRef.current = shown;
  }, [open, loading, error, ordered, recentSet]);
  useEffect(() => {
    if (!open || !agentId) return;
    return () => {
      const seen = shownRecentRef.current;
      shownRecentRef.current = [];
      useRecentlyClosedSessionsStore.getState().forget(agentId, seen);
    };
  }, [open, agentId]);

  // 통합 앱 — restore 도 optimistic. 히스토리 항목에 stub 데이터가 다 있으므로
  // store 에 즉시 추가 + setSession 동기 호출. fetch 는 fire-and-forget (서버가 같은 id 로 archive→registry 이동).
  const handleRestore = useCallback((item: SubAgentHistoryItem) => {
    if (!agentId) return;
    const stub: SubAgent = {
      id: item.subAgentId,
      sessionId: item.sessionId,
      label: item.label,
      parentAgentId: agentId,
      status: 'idle',
      lastCommand: item.lastCommand,
      createdAt: item.lastActivityAt,
      lastActivityAt: item.lastActivityAt,
    };
    // 낙관적 복원 — 서버 restore 왕복 전에 즉시 탭 추가. full-snapshot race 에도 유지되도록
    // 복원 인텐트로 등록(loadSnapshot 이 스냅샷에 반영될 때까지 다시 채워 넣음).
    useGraphStore.getState().optimisticRestoreSubAgent(agentId, stub);
    setSession(stub.id);
    setOpen(false);
    void requestNotify(`/api/subagents/${agentId}/restore`, 'POST', { subAgentId: item.subAgentId });
  }, [agentId, setSession]);

  const backdrop = useBackdropDismiss(() => setOpen(false));

  if (!agentId) return null;

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex h-8 w-8 flex-shrink-0 items-center justify-center text-gray-500 transition-colors hover:bg-gray-800 hover:text-gray-300"
        title={t('ide.tabbar.pastSessions')}
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path d="M3 7v12a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-8l-2-2H5a2 2 0 0 0-2 2z" />
        </svg>
      </button>

      {open && (
        <LayerRoot
          modal={{ label: t('ide.tabbar.pastSessions') }}
          className="fixed inset-0 z-dialog flex items-center justify-center bg-black/60 backdrop-blur-sm"
          {...backdrop}
        >
          <div
            className="mx-4 flex max-h-[70vh] w-full max-w-xl flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl shadow-black/50"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-gray-700 px-4 py-3">
              <span className="text-sm font-semibold text-gray-100">{t('ide.tabbar.pastSessions')}</span>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-8 pointer-coarse:w-8"
                aria-label={t('ide.tabbar.pastSessionsClose')}
              >
                <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <div className="scrollbar-thin flex-1 overflow-y-auto p-3">
              {loading && <p className="p-4 text-center text-xs text-gray-500">{t('ide.tabbar.loading')}</p>}
              {error && <p className="p-4 text-center text-xs text-red-400">{error}</p>}
              {!loading && !error && items && items.length === 0 && (
                <p className="p-4 text-center text-xs text-gray-500">{t('ide.tabbar.noClosedSessions')}</p>
              )}
              {!loading && ordered && ordered.length > 0 && (
                <ul className="flex flex-col gap-1">
                  {ordered.map((it) => (
                    <li key={it.subAgentId}>
                      <button
                        type="button"
                        onClick={() => handleRestore(it)}
                        className={`flex w-full items-center gap-3 rounded border px-3 py-2 text-left transition-colors hover:border-blue-500/50 hover:bg-gray-700/60 ${
                          recentSet.has(it.subAgentId)
                            ? 'border-amber-400/40 bg-amber-400/10'
                            : 'border-gray-700/50 bg-gray-800/40'
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <span className="block truncate text-xs font-medium text-gray-200">{it.label}</span>
                          {it.lastCommand && (
                            <span className="block truncate text-[12px] text-gray-500">{it.lastCommand}</span>
                          )}
                        </div>
                        <span className="flex-shrink-0 text-[12px] text-gray-500">
                          {formatLocaleTime(it.lastActivityAt, 'monthDayClock')}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </LayerRoot>
      )}
    </>
  );
}
