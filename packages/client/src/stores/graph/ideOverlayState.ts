/** §5.5 — IDE 창 하나의 상태 모양과 그 기본값, 창 안 분할의 확정. */
import type { SkillSharingEntry, SpanGrowth } from '@vibisual/shared';
import { IDE_DOCK, type FloatGeom, type IDEDockSide } from '../../components/IDE/ideDockLayout.js';
import { switchEditorTabScope, type EditorTabStash } from '../editorTabScope.js';
import type { EditorPaneFileKind } from '@vibisual/shared';
import { listCells, splitAnchorShowsSession, type SplitNode } from '../../components/IDE/splitLayout.js';
import type { FollowSkipReason } from '../../components/IDE/editorFollow.js';
import { dockGrowthOnClose } from '../../components/IDE/ideResponsive.js';
import type { GraphState } from './graphState.js';

// §5.5 #17-20 — 'debug' = 디버그·실행 런처(실행 구성 + MCP 연결 + 외부 디버거 위임).
// §5.5 #17-7 · #17-9 ③ — 'bookmarks'·'subagents'·'loop' 는 덮개가 아닌 사이드바 뷰 — 여닫는 상태가 슬롯의 activeView 라 창마다 독립.
// 옛 뷰 id 는 `migrateIDEViewType` 이 옮긴다. §5.10 (P) — 'autoGoal'(화면 이름 「절차 감지」) 식별자는 바꾸지 마라
// — REST(`/api/auto-goal/*`)·저장고(`.vibisual/skills`)·집행 축이 물려 있다. §5.3 #10-4 — 'orchestra' 칸은 절차 감지 뒤(§5.5 #16-1 (H)).
export type IDEViewType = 'mcp' | 'hooks' | 'plugins' | 'files' | 'context' | 'skills' | 'goal' | 'autoGoal' | 'orchestra' | 'configTrim' | 'loop' | 'verify' | 'specReading' | 'debug' | 'bookmarks' | 'subagents' | 'localAssist';

/** §5.5 #17-28 · #17-31 — localStorage 에 남은 옛 뷰 id 를 지금 쓰는 것으로 옮긴다(모르는 값은 mcp). */
export function migrateIDEViewType(v: unknown): IDEViewType {
  if (v === 'events') return 'context';
  // #17-31 — 세션 목록 자리가 MCP 인벤토리로 바뀌었다. 이미 열려 있던 IDE 도 같은 칸을 본다.
  if (v === 'terminal') return 'mcp';
  // #17-17 (k) — 단계 지도 칸을 회수했다. 그 칸을 보고 있던 창은 **목표**로 내려앉는다
  //   (거기 [뷰 보기] 가 있어 지도로 가는 길이 끊기지 않는다 — 'mcp' 로 떨구면 길을 잃는다).
  if (v === 'goalMap') return 'goal';
  // 세션 요약 보드를 회수했다 — 그 칸을 보고 있던 창은 목록 첫 칸으로 내려앉는다(폴백에 묻히지
  //   않게 명시로 받는다 — 'events'·'terminal' 과 같은 규약).
  if (v === 'summary') return 'mcp';
  // §5.10 (P) — 'brain' 은 절차 감지로 — 되풀이 → 스킬 기능이 거기 있다('mcp' 로 떨구면 어디 갔는지 못 찾는다).
  if (v === 'brain') return 'autoGoal';
  const known: IDEViewType[] = ['mcp', 'hooks', 'plugins', 'files', 'context', 'skills', 'goal', 'autoGoal', 'orchestra', 'configTrim', 'loop', 'verify', 'specReading', 'debug', 'bookmarks', 'subagents', 'localAssist'];
  return known.includes(v as IDEViewType) ? (v as IDEViewType) : 'mcp';
}

/** §5.5 #17-27 — 편집창 탭 하나. 여는 쪽이 절대·상대 경로를 함께 싣는다 — 편집창은 경로를 유추하지 않는다. */
export interface IDEEditorFile {
  /** 프로젝트 루트 기준 상대 경로 — 탭의 식별자 */
  relPath: string;
  /** 절대 경로 (외부 편집기로 열 때 그대로 쓴다) */
  absPath: string;
  /** 탭에 적는 이름(경로 마지막 조각) */
  name: string;
  /** 저장하지 않은 편집이 있는가 — 편집창이 신고한다(탭 점 표시 + 탭 밀어내기 예외 판정). */
  dirty?: boolean;
  /** §5.5 #17-27 ⑱ — 빈 탭이면 그 갈래(`relPath` 는 경로 아닌 키, `absPath`·`name` 은 빈 값). 판정은 언제나 이 칸으로 — 키를 읽지 않는다. */
  opener?: EditorPaneFileKind;
  /** §5.5 #17-27 ⑱ (j) — 주소로 연 웹 탭이면 그 주소(`opener:'html'` 과 함께 — 빈 탭의 예외 처리를 그대로 탄다). 판정은 이 칸으로. */
  webUrl?: string;
}

/** §5.5 #17-27 ⑪ — 편집창행 편집 신호(`fileEdits` 에서 뽑은 것). relPath = 다시 읽을 탭 · newString = 스크롤 실마리 · at = 중복 처리 방지. */
export interface EditorFollowSignal {
  /** §5.5 #17-27 ⑪ (g) — 이 신호를 낸 세션. 다른 세션을 보고 있으면 편집창은 이 신호를 따르지 않는다. */
  sessionKey: string;
  relPath: string;
  absPath: string;
  /** 그 편집으로 파일에 들어간 글자 — 다시 읽은 본문에서 이걸 찾아 줄 번호를 낸다. */
  newString: string;
  /** 편집 완료(결과) 시각(ms) — 신호의 신원. 같은 값이면 이미 처리한 편집이다. */
  at: number;
}

/**
 * §5.5 #17-27 ⑬ (g) — "이 창 편집창에서 이 파일을 이 줄 범위로" 요청. 추종 신호와 가른다 — 사용자가 누른 이동이라 추종 자국에 섞이면 거짓이 되고,
 * 주인은 누른 그 창이며(옆 창이 가로채면 안 된다), 실마리가 줄 번호다.
 */
export interface EditorLineReveal {
  /** 여는 손짓이 난 창(`resolvePaneKey` 로 푼 값). 다른 창의 편집창은 이 요청을 보지 않는다. */
  paneKey: string;
  relPath: string;
  /** 줄 범위(1-based, 양끝 포함) — 파일 길이에 맞추는 일은 본문을 읽은 편집창이 한다. */
  start: number;
  end: number;
  /** 요청의 신원(단조 증가). 같은 링크를 다시 눌러도 값이 달라 한 번 더 데려간다. */
  at: number;
}

/** §5.5 #17-27 ⑪ (h) — 방금 따라간 자국(강조가 꺼져도 남는다). 줄 번호가 없으면 새 글자를 못 찾아 파일만 열었다는 뜻. */
export interface EditorFollowMark {
  sessionKey: string;
  relPath: string;
  absPath: string;
  /** 탭에 적히는 짧은 이름(경로 마지막 조각). */
  name: string;
  startLine: number | null;
  endLine: number | null;
  /** 이미 열려 있던 탭을 **자동으로 다시 읽었는가** — "내가 안 건드렸는데 내용이 바뀌었다" 를 화면이 설명한다. */
  reloaded: boolean;
  at: number;
  /** §5.5 #17-27 ⑪ (h) — 끝까지 못 간 이유(갔으면 `null`). 조용히 넘기면 "고장"과 "따라갈 것 없음"이 같은 그림이 된다. */
  skip: FollowSkipReason | null;
}

/**
 * §5.5 #17-27 ⑪ (h) — 추종이 꺼진 동안 그 세션이 마지막으로 고친, 따라갈 수 있었던 편집. 화면에 상주하지 않는다(건수 배지는 흔들린다)
 * — 켜는 순간 그리로 데려가는 기억이라 (e) "자동으로 과거를 거슬러 오르지 ❌" 를 어기지 않는다.
 */
export interface EditorFollowPending {
  sessionKey: string;
  relPath: string;
  absPath: string;
  name: string;
  /** 그 편집으로 들어간 글자 — 켜는 순간 곧바로 신호로 옮겨 담는다. */
  newString: string;
  /** 마지막 편집의 완료 시각(ms). */
  at: number;
}

/** 창 일괄 정리 방식 — `tile`·`cascade` 는 떼어 늘어놓고 `tabRight`·`splitLeftRight` 는 붙여 모으며, `undockAll` 은 자리를 둔 채 떼기만 한다. */
export type IDEWindowLayoutKind =
  | 'tile'
  | 'cascade'
  | 'tabRight'
  | 'splitLeftRight'
  | 'undockAll'
  | 'collapseAll'
  | 'expandAll';

/**
 * IDE 창 하나의 상태(`ideOverlays[paneKey]`). §5.5 #17-1 — 주 창 키는 `projectId`, 둘째부터 `<projectId>::ide-N`.
 * 창을 모으는 기준은 키 파싱이 아니라 `projectId` 필드다.
 */
/**
 * §5.5 #17-27 ①-1 — 판이 열리며 창을 넓힌 한 번의 기억(닫힐 때 되돌린다). 떠 있는 창은 가로 자리, 좌/우 도크는 두께,
 * 독립 창은 main 이 기록을 쥔다(여기는 "넓혔다"만).
 */
export type IDEEditorRoomGrowth =
  | { kind: 'float'; growth: SpanGrowth }
  /** `seq` = 이 두께를 넓힌 차례(판을 따진 차례) — 같은 변의 옆 창이 이 넓힘에 기대 판을 열었는지 가른다. */
  | { kind: 'dock'; side: IDEDockSide; before: number; after: number; seq: number }
  | { kind: 'os' };

export interface IDEEditorRoomMemo {
  /** 지금 열려 있는 판을 두고 넓힐지 이미 따졌나 — **열리는 순간 한 번**만 따진다. 판이 닫히면 기억째 지운다. */
  checked: boolean;
  /** 넓힐지 따진 차례(늦을수록 크다). 없으면 0 — 짐을 지고 온 창처럼 남의 넓힘에 기대지 않고 선 창이다. */
  seq?: number;
  growth: IDEEditorRoomGrowth | null;
}

/**
 * §5.5 #17-27 ①-1 — `self` 가 판을(또는 창째) 닫을 때 그 창이 쥔 **변 두께 기록**을 돌려준다(`dockGrowthOnClose`).
 * 두께는 같은 변의 창이 나눠 쓰므로 되돌리면 그 변의 창 **모두**가, 넘기면 그 넓힘에 기댄 창 하나의 기억이 바뀐다.
 * `overlays` 에 `self` 가 없어도 된다(창째 닫는 길은 슬롯을 먼저 지운다). 바뀔 것이 없으면 `null`.
 */
export function settleDockGrowth(
  overlays: Record<string, IDEOverlayState>,
  self: IDEOverlayState,
  rec: Extract<IDEEditorRoomGrowth, { kind: 'dock' }>,
): Record<string, IDEOverlayState> | null {
  if (self.dockSide !== rec.side) return null;
  const mates = Object.values(overlays)
    .filter((o) => o.paneKey !== self.paneKey && o.projectId === self.projectId && o.dockSide === rec.side);
  const heirs = mates
    .filter((o) => !o.collapsed && o.editorRoom?.checked === true)
    .map((o) => {
      const g = o.editorRoom?.growth;
      // 다른 모양으로 넓힌 기록(떠 있을 때 넓히고 붙인 창)은 이 변에서 되돌릴 일이 없어 빈 것으로 본다.
      return { key: o.paneKey, seq: o.editorRoom?.seq ?? 0, growth: g?.kind === 'dock' && g.side === rec.side ? g : null };
    });
  const act = dockGrowthOnClose(rec, self.dockSize, heirs);
  if (act.kind === 'keep') return null;
  const next = { ...overlays };
  if (act.kind === 'revert') {
    for (const o of [self, ...mates]) {
      const cur = next[o.paneKey];
      if (cur) next[o.paneKey] = { ...cur, dockSize: act.size };
    }
    return next;
  }
  const heir = next[act.key];
  if (!heir?.editorRoom) return null;
  next[act.key] = { ...heir, editorRoom: { ...heir.editorRoom, growth: { kind: 'dock', side: rec.side, ...act.growth } } };
  return next;
}

export interface IDEOverlayState {
  /** 열려있는 에이전트 ID (null이면 닫힘) */
  agentId: string | null;
  /** 이 창의 슬롯 키(= ideOverlays 의 키). 주 창은 projectId 와 같다. */
  paneKey: string;
  /** 이 IDE 가 속한 프로젝트 ID. ideOverlays 의 키와 동일 — 일관성 보장용. */
  projectId: string | null;
  /** 현재 선택된 세션(SubAgent) ID (null이면 메인 세션) */
  activeSessionId: string | null;
  /** 사이드바 뷰 */
  activeView: IDEViewType;
  /** 사이드바 접힘 여부 */
  sidebarCollapsed: boolean;
  /** §5.5 #17-1 — 붙어 있는 변. null 이면 안 붙어 있다(모달/플로팅). */
  dockSide: IDEDockSide | null;
  /** §5.5 #17-1 — 붙은 변 기준 두께(px). 좌/우는 폭, 상/하는 높이(종전 `dockWidth`). */
  dockSize: number;
  /** §5.5 #17-1 — 같은 변에 여러 창이 붙었을 때의 순서(작을수록 위/왼쪽). */
  dockOrder: number;
  /** §5.5 #17-1 — 같은 변에서 이 창의 몫(가중치, 기본 1). 비율이라 앱 창 크기가 바뀌어도 배분이 유지된다. */
  dockSpan: number;
  /**
   * §5.5 #17-1 — 마지막으로 앞에 온 도장(단조 증가) — 앞뒤 순서이자 상한 초과 때 가장 오래 안 만진 창을 고르는 기준.
   * z-index 가 아니다(화면엔 이 도장의 순위를 써 헤더 위로 안 자란다).
   */
  z: number;
  /** §5.5 #17-1 — 안 붙어 있을 때의 자리·크기(null = 정한 적 없음). 컴포넌트 로컬로 두지 마라 — 언마운트마다 창이 한가운데로 돌아간다. */
  float: FloatGeom | null;
  /** §5.5 #17-1 — 최대화(헤더 아래 풀스크린). `dockSide` 는 지우지 않는다 — 복원하면 붙어 있던 자리로. `float` 와 같은 이유로 슬롯에 산다. */
  maximized: boolean;
  /** §5.5 #17-1 — 접어 둔 창: 그리지도 자리를 먹지도 않지만 변·두께·파일은 남아 펴면 돌아온다. 잃지 않게 헤더 [창] 메뉴가 목록을 든다. */
  collapsed: boolean;
  /** §5.5 #17-1 — 처음 뜰 때의 모양. 프로젝트의 첫 창은 중앙 모달, 이미 창이 있으면 플로팅(모달은 캔버스를 덮어 옆에 놓고 볼 수 없다). */
  openMode: 'modal' | 'floating';
  /** §5.5 #17-27 — 편집창에 열어 둔 파일들(탭 순서). 여는 곳과 그리는 곳이 멀어 슬롯에 둔다(경로만, 내용 ❌). */
  editorFiles: IDEEditorFile[];
  /** §5.5 #17-27 — 지금 보고 있는 탭의 relPath. null 이면 편집창이 닫혀 있다. */
  activeEditorPath: string | null;
  /** §5.5 #17-27 ⑯ — [고정]. 켜져 있으면 탭 줄이 세션을 따라 바뀌지 않고, 꺼져 있으면 세션을 옮길 때마다 접히고 펴진다. */
  editorPinned: boolean;
  /** §5.5 #17-27 ⑯ — 세션별로 접어 둔 탭 묶음(키 = 세션 id, 전체 보기 `'main'`). 지금 세션 것은 `editorFiles`/`activeEditorPath` 다. */
  editorTabsBySession: Record<string, EditorTabStash>;
  /** §5.5 #17-17 ⑪(k) — 무대(단계 지도)가 우측에 서 있나(목표 뷰 [뷰 보기]). 사이드바 `activeView` 와 합치지 마라 — 무대를 연 채 사이드바를 써야 한다. */
  stageOpen: boolean;
  /**
   * §5.5 #17-4 (엔진 탭) ② — 스킬 칸에서 고른 탭(키 `skillTabKey` = 에이전트 + 그때의 자기 엔진, 휘발 — 없으면 자기 엔진 탭).
   * 칸 로컬로 두지 마라 — 좁은 창에서 세션을 바꿀 때 칸이 내려가며 사라진다.
   */
  skillTabs?: Readonly<Record<string, SkillSharingEntry['sourceProvider']>>;
  /** §5.5 #17-27 ①-1 — 판이 창을 넓힌 기억(휘발). 컴포넌트 ref 로 두지 마라 — 내려가면 사라져 판을 닫아도 폭이 안 돌아오고 또 넓힌다. */
  editorRoom?: IDEEditorRoomMemo | null;
}

/** IDE 닫힘/없음 상태 기본값. selectIDEOverlay 가 미보유 프로젝트에 대해 반환. */
export const DEFAULT_IDE_OVERLAY: IDEOverlayState = {
  agentId: null,
  paneKey: '',
  projectId: null,
  activeSessionId: null,
  activeView: 'mcp',
  sidebarCollapsed: true,
  dockSide: null,
  dockSize: IDE_DOCK.DEFAULT_SIZE.x,
  dockOrder: 0,
  dockSpan: 1,
  z: 0,
  float: null,
  maximized: false,
  collapsed: false,
  openMode: 'modal',
  editorFiles: [],
  activeEditorPath: null,
  editorPinned: false,
  editorTabsBySession: {},
  stageOpen: false,
};

/** §5.5 #17-34 — IDE 창 안의 분할(`ideSplits[슬롯키]`). 두 칸 이상일 때만 존재한다 — 한 칸이 남으면 항목을 지우고 그 세션을 창 활성 세션으로 돌려준다. */
export interface IDESplitState {
  /** 이 분할이 붙어 있는 에이전트. 창이 다른 버블로 갈아 끼워지면 남은 분할은 무시된다(자가 치유). */
  agentId: string;
  layout: SplitNode;
  /** 초점 칸 — 창 단위 단축키와 탭바 선택이 이 칸을 따라간다. */
  focusedCellId: string | null;
}

/** §5.5 #17-34 ⑬ — 탭 우클릭 [나누기]가 제자리인가(`dropSessionOnIDECell` 과 같은 판정 — `ideSplits.test.ts` 가 지킨다). 참이면 메뉴가 항목을 흐린다. */
export function isIDESplitMenuSameTab(
  state: { ideSplits: Record<string, IDESplitState>; ideOverlays: Record<string, IDEOverlayState> },
  slotKey: string,
  sessionId: string | null,
): boolean {
  const slot = state.ideOverlays[slotKey];
  if (!slot?.agentId) return false;
  const cur = state.ideSplits[slotKey];
  const own = cur && cur.agentId === slot.agentId ? cur : null;
  return splitAnchorShowsSession(own?.layout ?? null, own?.focusedCellId ?? null, slot.activeSessionId, sessionId);
}

/** §5.5 #17-34 — 분할 트리를 앉히는 유일한 창구. 한 칸 이하로 줄면 분할을 접고 마지막 칸의 세션을 창이 이어받는다. */
export function commitIDESplit(
  state: { ideSplits: Record<string, IDESplitState>; ideOverlays: Record<string, IDEOverlayState> },
  slotKey: string,
  agentId: string,
  layout: SplitNode | null,
  focusedCellId: string | null,
): Partial<GraphState> {
  const splits = { ...state.ideSplits };
  const cells = layout ? listCells(layout) : [];
  if (!layout || cells.length <= 1) {
    delete splits[slotKey];
    const slot = state.ideOverlays[slotKey];
    const only = cells[0];
    if (slot && only) {
      // §5.5 #17-27 ⑯ — 창의 세션이 바뀌는 자리는 여기도 마찬가지다. 탭 줄을 함께 갈지 않으면
      //   분할을 접는 순간 **남의 세션 탭**이 그대로 남는다(세션 탭으로 옮길 때와 다른 화면이 된다).
      const scoped = switchEditorTabScope(slot, slot.activeSessionId, only.sessionId);
      return {
        ideSplits: splits,
        ideOverlays: {
          ...state.ideOverlays,
          [slotKey]: { ...slot, ...scoped, activeSessionId: only.sessionId },
        },
      };
    }
    return { ideSplits: splits };
  }
  const focus = focusedCellId && cells.some((c) => c.id === focusedCellId)
    ? focusedCellId
    : (cells[0]?.id ?? null);
  splits[slotKey] = { agentId, layout, focusedCellId: focus };
  return { ideSplits: splits };
}
