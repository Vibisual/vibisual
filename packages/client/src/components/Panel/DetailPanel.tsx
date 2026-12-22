import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BubbleData, BashEntry, ServerEntry, AgentEvent, FileEdit, SubAgent, SessionTokenData, TurnTokenUsage, AgentConfig } from '@vibisual/shared';
import { BUBBLE_COLORS, BUBBLE_STYLES, PANEL_DEFAULT_WIDTH, PANEL_MIN_WIDTH, PANEL_MAX_WIDTH, MAX_FILE_EDITS, MAX_COMMAND_APP_HISTORY, TOKEN_SUBAGENT_FETCH_CONCURRENCY, LOCAL_TOOL_NAMES, realModelName } from '@vibisual/shared';
import { mapWithConcurrency } from '../../utils/tokenFanout.js';
import { useGraphStore, selectIDEOverlay } from '../../stores/graphStore.js';
import { useIDEDockLayout } from '../IDE/useIDEDockLayout.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { ScrollFade } from '../ScrollFade.js';
import { BashHistoryList } from './BashHistoryList.js';
import { commandHistoryRows } from './commandAppHistory.js';
import { CommandAppIcon } from '../CommandAppIcon.js';
import { useActiveAppTheme } from '../../theme/useAppTheme.js';
import { ServerList } from './ServerList.js';
import { IframeServerCard } from './IframeServerCard.js';
import { IframeServerLogsPopup } from './IframeServerLogsPopup.js';
import { AgentEventList } from './AgentEventList.js';
import { FileEditList } from './FileEditList.js';
import { SubAgentList } from './SubAgentList.js';
import { CommandQueue } from './CommandQueue.js';
import { TokenUsagePopup } from './TokenUsagePopup.js';
import { AgentConfigPopup } from './AgentConfigPopup.js';
import { localProviderOf, localToolVerdictOf } from '../LocalModel/localModelEntry.js';
import { codexProviderOf } from '../Codex/codexModelEntry.js';
import { FolderFileTree } from './FolderFileTree.js';
import { ExternalMergeDepthRow } from './ExternalMergeDepthRow.js';
import { WebEntryList } from './WebEntryList.js';
import { WebFoldHostList } from './WebFoldHostList.js';
import { webFoldTitle } from '../BubbleMap/webFoldTitle.js';
import { RootFileList } from './RootFileList.js';
import { TaskEdgeDetail } from './TaskEdgeDetail.js';
import { CommentBoxDetail } from './CommentBoxDetail.js';
import { CaptureBubbleDetail } from './CaptureBubbleDetail.js';
import { AppBubbleDetail } from './AppBubbleDetail.js';
import { getInternalApp } from '../../apps/registry.js';
import { CAPTURE_BUBBLE_DEFAULTS } from '@vibisual/shared';
import { AutoAgentPanel } from './AutoAgentPanel.js';
import { GitStatusCard } from './GitStatusCard.js';
import { AgentFeedbackSection } from './AgentFeedbackSection.js';
import { SessionMessageList, FileWriteOverlapNote } from './SessionMessageList.js';
import { PluginPanelSectionSlot } from '../../plugins/host.js';
import { ContiHistoryDetail } from './ContiHistoryDetail.js';
import { TASK_EDGE_STYLES } from '@vibisual/shared';
import { clampUsagePct, usageBarToneClass } from '../../utils/usageLimits.js';
import { formatSince } from '../../formatSince.js';
import { isProjectFolderNodeId } from '../../utils/projectFolderView.js';
import { isDedicatedHubNodeId } from '../../utils/dedicatedBubbleInfo.js';
import { DedicatedHubSection } from './DedicatedHubSection.js';
import { formatLocaleTime } from '../../utils/localeTime.js';

/**
 * §5.5 #17-50 — 남의 판(IDE 세션 지도)이 고른 버블. 캔버스 전역 선택 대신 이것을 그 판 안 오른쪽에 그린다.
 * 같은 노드가 캔버스에 있으면 그 id 를 넘겨라 — 살아 있는 노드로 캔버스와 같은 패널이 선다. 없으면 판이 지은 모양이라
 * 서버 장부를 고치는 칸(이름 편집·고정·이력 한도·위성 토글 등)은 세우지 않는다(그 id 는 서버에 없다).
 */
export interface DetailPanelHosted {
  node: BubbleData;
  /** 판의 사실(그 세션에서 닿은 횟수·동작 단추) — 본문 맨 위. */
  extra?: React.ReactNode;
}

interface DetailPanelProps {
  onClose: () => void;
  hosted?: DetailPanelHosted | undefined;
}

/** §5.1 — 패널 바탕은 테마를 따른다. 바탕별 공식 변형이 있는 동봉 그림(curl)이 그 바탕에 맞는 쪽을 고른다. */
function PanelCommandAppIcon({ executable }: { executable?: string }): React.JSX.Element {
  const tone = useActiveAppTheme().kind === 'light' ? 'light' : 'dark';
  return <CommandAppIcon executable={executable} px={28} tone={tone} />;
}

function getStatusLabel(status: string): { labelKey: string; classes: string } {
  const map: Record<string, { labelKey: string; classes: string }> = {
    idle: { labelKey: 'panel.taskEdgeDetail.status.idle', classes: 'bg-slate-500/20 text-slate-400' },
    active: { labelKey: 'common.bubble.active', classes: 'bg-blue-500/20 text-blue-400' },
    completed: { labelKey: 'panel.taskEdgeDetail.status.completed', classes: 'bg-red-500/20 text-red-400' },
    disappearing: { labelKey: 'common.bubble.disappearing', classes: 'bg-gray-500/20 text-gray-400' },
  };
  return map[status] ?? map['idle']!;
}

function formatDurationMs(ms: number): string {
  if (ms < 1000) return `${Math.round(ms)}ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`;
  const m = Math.floor(ms / 60_000);
  const s = Math.round((ms % 60_000) / 1000);
  return `${m}m${s ? ` ${s}s` : ''}`;
}

/** 본체는 `src/formatSince.ts` 하나(플러그인 창과 공용 — 두 벌이면 시간이 다르게 읽힌다). */
const formatRelativeTime = formatSince;

/** §4 — `used` 는 퍼센트(0~100) 고정 — 0~1 비율로 추측하면 1% 가 100% 가 된다. 정규화는 shared `clampUsagePct`. */
function RateLimitBar({
  label,
  used,
  resetAt,
  t,
}: {
  label: string;
  used: number;
  resetAt: number | undefined;
  t: (k: string, opts?: Record<string, unknown>) => string;
}): React.JSX.Element {
  const pct = clampUsagePct(used);
  const barColor = usageBarToneClass(pct);
  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex items-center justify-between text-[12px]">
        <span className="text-gray-400">{label}</span>
        <span className="font-mono text-gray-300">
          {pct.toFixed(0)}%
          {resetAt ? ` · ${t('panel.detailPanel.resetsIn', { in: formatRelativeTime(2 * Date.now() - resetAt, t) })}` : ''}
        </span>
      </div>
      <div className="h-1.5 overflow-hidden rounded-full bg-gray-700">
        <div className={`h-full transition-all ${barColor}`} style={{ width: `${pct}%` }} />
      </div>
    </div>
  );
}

/** §9 — 같은 에이전트 버블을 보는 동안 `/api/tokens` 재조회 최소 간격. */
const TOKEN_REFETCH_MIN_MS = 5_000;

const NO_DOCK_INSETS = { left: 0, right: 0 } as const;

export function DetailPanel({
  onClose,
  hosted,
}: DetailPanelProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const globalSelectedNodeId = useGraphStore((s) => s.selectedNodeId);
  const selectedNodeId = hosted ? hosted.node.id : globalSelectedNodeId;
  const nodeMap = useGraphStore((s) => s.nodeMap);
  const bundlePageNodes = useGraphStore((s) => s.bundlePageNodes);
  // 남의 판의 버블이 캔버스 노드가 아니면 서버에 없는 id 다 — 서버 장부를 고치는 칸은 세우지 않는다.
  const canvasBacked = !hosted || nodeMap[hosted.node.id] !== undefined;
  const agents = useGraphStore((s) => s.agents);
  const bashHistory = useGraphStore((s) => s.bashHistory);
  const runningServers = useGraphStore((s) => s.runningServers);
  const agentEvents = useGraphStore((s) => s.agentEvents);
  const fileEdits = useGraphStore((s) => s.fileEdits);
  const domainEntries = useGraphStore((s) => s.domainEntries);
  const currentFolderIdForRoot = useGraphStore((s) => s.currentFolderId);
  // §5.1 #2-3 — 프로젝트 폴더 버블은 화면이 짓는 자리다. 고르면 그 탭의 루트 노드 패널(루트 파일 목록·Git)을 띄운다.
  const projectFolderRoot = useGraphStore((s) => (!hosted && isProjectFolderNodeId(s.selectedNodeId)
    ? s.topFolders.find((f) => f.bubbleType === 'root' && (!s.activeProject || s.nodeProjects[f.id] === s.activeProject))
    : undefined));
  // §5.4 #36 (K) — 전용 버블도 화면이 짓는 자리다. 서버 노드가 없어 체크 목록과 이름만 띄운다.
  const dedicatedHub = useGraphStore((s) => (!hosted && isDedicatedHubNodeId(s.selectedNodeId)
    ? s.dedicatedHubs.find((h) => h.hubId === s.selectedNodeId)
    : undefined));
  const rawNode = hosted
    ? (nodeMap[hosted.node.id] ?? hosted.node)
    : selectedNodeId ? nodeMap[selectedNodeId] ?? bundlePageNodes[selectedNodeId] ?? projectFolderRoot ?? dedicatedHub?.bubble : undefined;
  // 폴더 내부에서 현재 폴더 자신이 선택된 경우 → root 타입으로 표시(캔버스 폴더 화면의 일 — 남의 판은 제 화면이 따로다)
  const node = !hosted && rawNode && currentFolderIdForRoot && selectedNodeId === currentFolderIdForRoot
    ? { ...rawNode, bubbleType: 'root' as const }
    : rawNode;
  // §5.1 명령 앱 · §7.3 — 파일 버블과 같은 `마지막 20개만 유지` 체크박스(끄면 남아 있는 기록 전부).
  const commandHistoryLimited = node?.unlimitedCommandHistory !== true;
  const selectedBashRows = useMemo(() => node?.bubbleType === 'bash'
    ? commandHistoryRows(bashHistory, node.id, !!node.commandApp, commandHistoryLimited ? MAX_COMMAND_APP_HISTORY : null)
    : [], [bashHistory, node?.id, node?.bubbleType, !!node?.commandApp, commandHistoryLimited]);
  const commandHistoryLimit = useMemo(() => (node?.bubbleType === 'bash' ? {
    keep: MAX_COMMAND_APP_HISTORY,
    limited: commandHistoryLimited,
    onChange: (limited: boolean) => {
      fetch('/api/command-history/unlimited', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nodeId: node.id, unlimited: !limited }),
      }).catch(() => {});
    },
  } : undefined), [node?.bubbleType, node?.id, commandHistoryLimited]);
  const subAgents = useGraphStore((s) => s.subAgents);
  const completedCommands = useGraphStore((s) => s.completedCommands);
  const agentConfigs = useGraphStore((s) => s.agentConfigs);
  const recentToolDurations = useGraphStore((s) => s.recentToolDurations);
  const compactCounts = useGraphStore((s) => s.compactCounts);
  const rateLimits = useGraphStore((s) => s.rateLimits);

  // §5.5 #17-1 — IDE 가 우측에 붙으면 패널은 왼쪽. 판정은 캔버스 축소와 같은 `useIDEDockLayout`. 양쪽이 막히면 우측에 서고 도크 두께만큼 안으로 물러난다.
  //   남의 판 안에서는 그 판의 오른쪽 — 도크 두께는 캔버스 자리의 사정이다.
  const { insets: canvasDockInsets } = useIDEDockLayout();
  const dockInsets = hosted ? NO_DOCK_INSETS : canvasDockInsets;
  const panelOnLeft = dockInsets.right > 0 && dockInsets.left === 0;
  // §4 — 폰(좁은 뷰포트)에선 하단 바텀시트.
  const isNarrow = useIsNarrowViewport();

  // 세션 토큰 팝업
  // 슬라이드 애니메이션 끝나면 클래스 제거 (transform 잔류 → fixed 팝업 깨짐 방지)
  const [animating, setAnimating] = useState(true);
  // §5.10 — 휴지통 영구 삭제 확인 팝업.
  const [purgeConfirm, setPurgeConfirm] = useState(false);
  useEffect(() => { setPurgeConfirm(false); }, [selectedNodeId]);

  // 좌/우 위치 전환 시 슬라이드 애니메이션 재실행
  useEffect(() => {
    setAnimating(true);
  }, [panelOnLeft]);

  // 리사이즈
  const [panelWidth, setPanelWidth] = useState(PANEL_DEFAULT_WIDTH);
  const resizing = useRef(false);
  const startX = useRef(0);
  const startWidth = useRef(PANEL_DEFAULT_WIDTH);

  const handleResizeStart = useCallback((e: React.MouseEvent) => {
    e.preventDefault();
    resizing.current = true;
    startX.current = e.clientX;
    startWidth.current = panelWidth;

    const onMove = (ev: MouseEvent): void => {
      if (!resizing.current) return;
      // 우측 패널은 좌로 끌면 +(handle 좌측), 좌측 패널은 우로 끌면 +(handle 우측)
      const delta = panelOnLeft ? ev.clientX - startX.current : startX.current - ev.clientX;
      const next = Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, startWidth.current + delta));
      setPanelWidth(next);
    };
    const onUp = (): void => {
      resizing.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      document.body.style.cursor = '';
      document.body.style.userSelect = '';
    };

    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
    document.body.style.cursor = 'col-resize';
    document.body.style.userSelect = 'none';
  }, [panelWidth, panelOnLeft]);

  const [showSessionTokens, setShowSessionTokens] = useState(false);
  const [showConfigPopup, setShowConfigPopup] = useState(false);
  const [showIframeLogs, setShowIframeLogs] = useState(false);
  /** 도구 요약 줄을 펼쳐 두었는가. 기본은 접힘(두 줄 고정) — 아래 Row 3 참고. */
  const [toolsExpanded, setToolsExpanded] = useState(false);

  // 노드 전환 시 iframe 로그 팝업 자동 닫기 (구독 해제까지 함께 발생)
  useEffect(() => {
    setShowIframeLogs(false);
    // 도구 줄도 접은 상태로 되돌린다 — 펼쳐 둔 채 다른 버블로 옮기면 그 버블 패널이 대뜸 길다.
    setToolsExpanded(false);
  }, [selectedNodeId]);

  // §4 — 패널 래퍼. 폰은 하단 시트(아래에서 올라온다 — `slide-in-right` ❌), 넓으면 사이드 패널.
  //   남의 판 안이면 높이·폭을 그 판에 맞춘다(뷰포트 단위로 재면 판 밖으로 넘친다).
  const panelWrapperClass = isNarrow
    ? `absolute inset-x-0 bottom-0 z-30 flex flex-col rounded-t-2xl border-t border-gray-800 bg-gray-900 ${animating ? 'animate-slide-in-up' : ''}`
    : `absolute ${panelOnLeft ? 'border-r' : 'border-l'} top-0 bottom-0 z-30 flex flex-col border-gray-800 bg-gray-900 ${hosted ? 'max-w-[calc(100%-1rem)]' : ''} ${animating ? (panelOnLeft ? 'animate-slide-in-left' : 'animate-slide-in-right') : ''}`;
  const panelWrapperStyle: React.CSSProperties = isNarrow
    ? { height: hosted ? '80%' : '80dvh' }
    : { width: panelWidth, ...(panelOnLeft ? { left: dockInsets.left } : { right: dockInsets.right }) };

  // billable tokens 가져오기 (자체 세션 비면 서브에이전트 세션 합산)
  const [tokenData, setTokenData] = useState<SessionTokenData | null>(null);
  const lastTokenActivity = useRef<number>(0);
  const agentSubIdsKey = node
    ? (subAgents[node.id] ?? []).filter((s) => s.sessionId).map((s) => s.sessionId).join(',')
    : '';
  const agentSubIds = useMemo(
    () => (agentSubIdsKey ? agentSubIdsKey.split(',') : []),
    [agentSubIdsKey],
  );
  // §9 — 토큰 조회 스로틀. `node.activity` 마다 `/api/tokens` 를 부르면 서버가 세션 JSONL 을 통째로 읽어 메인 스레드를 막는다.
  const tokenFetchAtRef = useRef(0);
  const tokenNodeRef = useRef<string | null>(null);
  useEffect(() => {
    if (!node || node.bubbleType !== 'agent' || !canvasBacked) { setTokenData(null); return; }
    // 다른 버블로 옮기면 즉시 조회(스로틀 창 초기화). `lastTokenActivity` 도 함께 비운다 —
    // 옮겨간 버블의 activity 가 직전 버블의 값과 우연히 같으면 아래 가드에 걸려
    // 새 버블 토큰을 영영 안 불러오기 때문.
    if (tokenNodeRef.current !== node.id) {
      tokenNodeRef.current = node.id;
      tokenFetchAtRef.current = 0;
      lastTokenActivity.current = -1;
    }
    if (node.activity === lastTokenActivity.current) return;
    const sessionId = node.path;
    let cancelled = false;
    const run = async (): Promise<void> => {
      tokenFetchAtRef.current = Date.now();
      try {
        const res = await fetch(`/api/tokens/${sessionId}`);
        if (!res.ok || cancelled) return;
        const primary = await res.json() as SessionTokenData;
        // 자체 세션 비면 서브에이전트 세션 합산
        if (primary.turns.length === 0 && agentSubIds.length > 0) {
          // §3.2.4 ② — 왕복을 겹친다. 결과는 **입력 순서 그대로** 오므로 합산 결과가 순차 때와 같다.
          const subResults = await mapWithConcurrency(
            agentSubIds,
            TOKEN_SUBAGENT_FETCH_CONCURRENCY,
            async (subSid): Promise<SessionTokenData | null> => {
              try {
                const subRes = await fetch(`/api/tokens/${subSid}`);
                if (!subRes.ok || cancelled) return null;
                return await subRes.json() as SessionTokenData;
              } catch { return null; }
            },
          );
          const allTurns: TurnTokenUsage[] = [];
          for (const subData of subResults) {
            if (subData) allTurns.push(...subData.turns);
          }
          if (!cancelled && allTurns.length > 0) {
            allTurns.sort((a, b) => a.timestamp - b.timestamp);
            setTokenData({ sessionId, turns: allTurns, categories: [] });
            lastTokenActivity.current = node.activity;
            return;
          }
        }
        if (!cancelled) {
          setTokenData(primary);
          lastTokenActivity.current = node.activity;
        }
      } catch { /* ignore */ }
    };

    // 최소 간격이 안 찼으면 남은 시간만큼 미뤄서 1회만 쏜다. activity 가 계속 올라 이 이펙트가
    // 재실행되면 아래 cleanup 이 예약을 걷어내고 다시 잡으므로, 폭주해도 창당 요청은 1건이다.
    const wait = Math.max(0, TOKEN_REFETCH_MIN_MS - (Date.now() - tokenFetchAtRef.current));
    if (wait === 0) {
      void run();
      return () => { cancelled = true; };
    }
    const timer = window.setTimeout(() => { void run(); }, wait);
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [node?.id, node?.bubbleType, node?.path, node?.activity, agentSubIds.length, canvasBacked]);

  const billableTokens = useMemo(() => {
    if (!tokenData) return 0;
    let input = 0, output = 0, cacheRead = 0, cacheCreate = 0;
    for (const t of tokenData.turns) {
      input += t.inputTokens;
      output += t.outputTokens;
      cacheRead += t.cacheReadTokens;
      cacheCreate += t.cacheCreateTokens;
    }
    return input + output + Math.round(cacheRead * 0.1) + cacheCreate;
  }, [tokenData]);

  // 인라인 이름 편집
  const [editing, setEditing] = useState(false);
  const [editValue, setEditValue] = useState('');
  const inputRef = useRef<HTMLInputElement>(null);

  const startEdit = useCallback(() => {
    if (!node || node.bubbleType !== 'agent') return;
    setEditValue(node.label);
    setEditing(true);
  }, [node]);

  useEffect(() => {
    if (editing) inputRef.current?.select();
  }, [editing]);

  const saveLabel = useCallback(() => {
    const trimmed = editValue.trim();
    if (!trimmed || !node) { setEditing(false); return; }
    if (trimmed !== node.label) {
      fetch(`/api/bubble/${node.id}/label`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ label: trimmed }),
      }).catch(() => {});
    }
    setEditing(false);
  }, [editValue, node]);

  const handleKeyDown = useCallback((e: React.KeyboardEvent) => {
    if (e.key === 'Enter') saveLabel();
    if (e.key === 'Escape') setEditing(false);
  }, [saveLabel]);

  // root 버블: 현재 뷰에 따라 실제 폴더 데이터를 결정
  const currentFolderId = useGraphStore((s) => s.currentFolderId);
  const storeNodeMap = useGraphStore((s) => s.nodeMap);

  const agentConfig = node ? agentConfigs[node.id] ?? null : null;

  /** §5.19 (G) — `provider` 가 있으면 상대는 로컬 엔진이고 `config.model`·`config.tools` 는 안 읽히는 칸이다 — 요약 줄은 여기서 가져온다. */
  const localProvider = localProviderOf(agentConfig);
  /** §5.25 (J) — 코덱스 버블의 정체(로컬과 같은 이유). */
  const codexProvider = codexProviderOf(agentConfig);
  /** 요약 줄들이 진실을 가져올 프로바이더 — 둘 중 있는 쪽(둘 다 있을 수는 없다). */
  const summaryProvider = localProvider ?? codexProvider;
  const localTokensTotal = (summaryProvider?.tokensIn ?? 0) + (summaryProvider?.tokensOut ?? 0);
  const localContextUsed = summaryProvider?.contextUsed;
  // 코덱스는 문맥 상한을 신고하지 않는다 — 없으면 아래 줄이 비율 대신 쓴 양만 적는다.
  const localContextLimit = summaryProvider?.contextLimit;
  // 도구 판정 문구·색은 설정 창(§5.19 (H))과 **같은 어휘**를 쓴다 — 두 화면이 다른 낱말로 같은
  //   상태를 말하면 사용자는 둘 다 믿지 않게 된다.
  const localToolVerdict = localToolVerdictOf(localProvider);
  const localToolVerdictTone = localToolVerdict === 'ok'
    ? 'text-emerald-400'
    : localToolVerdict === 'none' ? 'text-amber-400' : 'text-gray-500';
  const localToolVerdictLine = localToolVerdict === 'ok'
    ? t('panel.agentConfig.local.toolsOk', { defaultValue: '이 모델은 도구를 씁니다 — 파일을 읽고 고칠 수 있습니다.' })
    : localToolVerdict === 'none'
      ? t('panel.agentConfig.local.toolsNone', { defaultValue: '이 모델은 도구를 못 씁니다 — 대화만 합니다.' })
      : t('panel.agentConfig.local.toolsUnknown', { defaultValue: '아직 확인 전입니다 — 다음 턴에 도구를 실어 보내 확인합니다.' });

  /**
   * 요약 줄이 그릴 도구 이름들. 로컬 버블은 고정 한 벌, 클로드 버블은 설정에 저장된 목록
   * (없으면 최소 한 벌). 목록과 hover 툴팁이 **같은 배열**을 보게 한 곳에서 만든다.
   */
  const toolNames: readonly string[] = localProvider
    ? LOCAL_TOOL_NAMES
    // §5.25 (J) — 코덱스의 도구는 **그쪽 CLI 가 들고 있고 우리에게 목록을 주지 않는다.**
    //   여기에 클로드 목록을 적으면 그건 우리가 지어낸 것이다 — 없는 목록 대신 그 사실을 적는다.
    : codexProvider
      ? []
      : (agentConfig?.tools ?? ['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob']);

  // 캔버스에 없는 에이전트(남의 판의 서브에이전트)는 세션·설정·토큰이 없다 — 에이전트 칸 대신 종류·상태만.
  const isAgent = node?.bubbleType === 'agent' && canvasBacked;
  const isFile = node?.bubbleType === 'file';
  const isFolder = node?.bubbleType === 'internal_folder' || node?.bubbleType === 'external_folder';
  /** §5.23 — 도메인 버블. 디스크 경로가 없으므로 `hasPath` 대상이 아니다(탐색기 열기 ❌). */
  const isDomain = node?.bubbleType === 'domain';
  const isRoot = node?.bubbleType === 'root';
  const isGhost = node?.bubbleType === 'ghost';
  const isWorktree = node?.bubbleType === 'worktree';
  const hasPath = isFile || isFolder || isRoot || isGhost || isWorktree;

  // §7.6 — GitStatusCard 는 최상단 home(메인 root·worktree)만. 'root' 승격 전 rawNode 로 판정한다(승격된 중첩 폴더 ❌).
  const isTopLevelHome = rawNode?.bubbleType === 'root' || rawNode?.bubbleType === 'worktree';

  // preserve-pin(§2.4) — root/back 제외. 접힌 웹 버블도 제외(서버 장부에 없는 id 라 404).
  const isPinEligible = !!node
    && canvasBacked
    && node.bubbleType !== 'root'
    && node.bubbleType !== 'back'
    && !isDedicatedHubNodeId(node.id)
    && !node.webFold;
  const handleTogglePreservePin = useCallback(() => {
    if (!node) return;
    fetch(`/api/bubble/${node.id}/preserve-pin`, { method: 'PATCH' }).catch(() => {});
  }, [node?.id]);
  const currentFolder = currentFolderId ? storeNodeMap[currentFolderId] : undefined;
  const rootEffectivePath = isRoot && currentFolder ? currentFolder.path : (node?.path ?? '');
  const rootEffectiveAbsPath = isRoot && currentFolder ? currentFolder.absolutePath : node?.absolutePath;

  const handleOpenFile = useCallback(() => {
    if (!isFile || !node) return;
    // absolutePath 우선 — 서버가 올바른 프로젝트 인스턴스에서 이미 해석한 경로.
    // nodePath만 보내면 서버가 첫 매치 인스턴스를 고르다 타 프로젝트 파일이 열리는 버그(프로젝트 컨텍스트 소실).
    fetch(`/api/open-node-file`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodePath: node.path, absolutePath: node.absolutePath ?? null }),
    }).catch(() => {});
  }, [isFile, node?.path, node?.absolutePath]);

  const handleOpenFolder = useCallback(() => {
    if (!hasPath || !node) return;
    const folderNodePath = isRoot ? rootEffectivePath : node.path;
    const folderAbs = isRoot ? (rootEffectiveAbsPath ?? null) : (node.absolutePath ?? null);
    fetch(`/api/open-node-folder`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ nodePath: folderNodePath, absolutePath: folderAbs }),
    }).catch(() => {});
  }, [hasPath, isRoot, rootEffectivePath, rootEffectiveAbsPath, node?.path, node?.absolutePath]);

  // Task Edge / Comment Box 선택 훅 — 모든 조기 return 전에 호출해야 hooks order가 안정됨
  const selectedTaskEdgeId = useGraphStore((s) => s.selectedTaskEdgeId);
  const taskEdges = useGraphStore((s) => s.taskEdges);
  const selectedCommentBoxId = useGraphStore((s) => s.selectedCommentBoxId);
  const commentBoxes = useGraphStore((s) => s.commentBoxes);
  const selectedCaptureBubbleId = useGraphStore((s) => s.selectedCaptureBubbleId);
  const captureBubbles = useGraphStore((s) => s.captureBubbles);
  const selectedAppBubbleId = useGraphStore((s) => s.selectedAppBubbleId);
  const appBubbles = useGraphStore((s) => s.appBubbles);
  // §5.10 — 기억 카드/두뇌/휴지통 선택.
  const restoreTrashedAgent = useGraphStore((s) => s.restoreTrashedAgent);
  const purgeTrashedAgent = useGraphStore((s) => s.purgeTrashedAgent);

  // STRICT 엣지 박탈 — 서버 `computeStrictStripSet` 과 같은 규칙(command + tool-delegation 만, commandMode 없으면 strict 일 때).
  const strictStripSet = useMemo(() => {
    const strip = new Set<string>();
    if (!node || node.bubbleType !== 'agent') return strip;
    for (const edge of Object.values(taskEdges)) {
      if (edge.sourceAgentId !== node.id) continue;
      if ((edge.bundleRole ?? 'primary') !== 'primary') continue;
      if ((edge.kind ?? 'command') !== 'command') continue;
      const stripping = edge.commandMode !== undefined
        ? edge.commandMode === 'tool-delegation'
        : (edge.delegationPolicy ?? 'strict') === 'strict';
      if (!stripping) continue;
      const cfg = agentConfigs[edge.targetAgentId];
      for (const tool of (cfg?.tools ?? [])) strip.add(tool);
    }
    return strip;
  }, [taskEdges, agentConfigs, node]);

  if (!hosted && selectedCommentBoxId) {
    const box = commentBoxes.find((b) => b.id === selectedCommentBoxId);
    if (!box) return null;
    return (
      <aside
        className={panelWrapperClass}
        style={panelWrapperStyle}
        onAnimationEnd={() => setAnimating(false)}
      >
        <div
          className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
          onMouseDown={handleResizeStart}
        />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              className="h-3 w-3 flex-shrink-0 rounded-sm border"
              style={{ borderColor: box.color, backgroundColor: box.color, boxShadow: `0 0 6px ${box.color}` }}
            />
            <span className="truncate text-sm font-bold text-gray-100">
              {t('panel.commentBox.title', 'Comment')}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3"
            aria-label={t('panel.detailPanel.close')}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <div className="p-4">
            <CommentBoxDetail box={box} />
          </div>
        </ScrollFade>
      </aside>
    );
  }

  if (!hosted && selectedCaptureBubbleId) {
    const bubble = captureBubbles.find((b) => b.id === selectedCaptureBubbleId);
    if (!bubble) return null;
    return (
      <aside
        className={panelWrapperClass}
        style={panelWrapperStyle}
        onAnimationEnd={() => setAnimating(false)}
      >
        <div
          className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
          onMouseDown={handleResizeStart}
        />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              className="h-3 w-3 flex-shrink-0 rounded-sm"
              style={{ backgroundColor: CAPTURE_BUBBLE_DEFAULTS.ACCENT_COLOR, boxShadow: `0 0 6px ${CAPTURE_BUBBLE_DEFAULTS.ACCENT_COLOR}` }}
            />
            <span className="truncate text-sm font-bold text-gray-100" title={bubble.sourceName}>
              {bubble.sourceName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3"
            aria-label={t('panel.detailPanel.close')}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <div className="p-4">
            <CaptureBubbleDetail bubble={bubble} />
          </div>
        </ScrollFade>
      </aside>
    );
  }

  // §5.13 (M) — 앱 버블 전용 패널(우클릭 메뉴 조작을 여기서도).
  if (!hosted && selectedAppBubbleId) {
    const bubble = appBubbles.find((b) => b.id === selectedAppBubbleId);
    if (!bubble) return null;
    const appMeta = getInternalApp(bubble.appId);
    const headerName = bubble.title?.trim()
      ? bubble.title
      : appMeta
        ? t(appMeta.nameKey, { defaultValue: appMeta.name })
        : bubble.appId;
    return (
      <aside
        className={panelWrapperClass}
        style={panelWrapperStyle}
        onAnimationEnd={() => setAnimating(false)}
      >
        <div
          className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
          onMouseDown={handleResizeStart}
        />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              className="h-3 w-3 flex-shrink-0 rounded-sm border"
              style={appMeta
                ? { backgroundColor: appMeta.color, borderColor: appMeta.glow }
                : { backgroundColor: '#F59E0B', borderColor: '#FCD34D' }}
            />
            <span className="truncate text-sm font-bold text-gray-100" title={headerName}>
              {headerName}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3"
            aria-label={t('panel.detailPanel.close')}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <div className="p-4">
            <AppBubbleDetail bubble={bubble} />
          </div>
        </ScrollFade>
      </aside>
    );
  }

  // Task Edge 선택 시 전용 패널 렌더 (노드 선택과 배타)
  if (!hosted && selectedTaskEdgeId) {
    const edge = taskEdges[selectedTaskEdgeId];
    if (!edge) return null;
    const styleCfg = TASK_EDGE_STYLES[edge.status] ?? TASK_EDGE_STYLES['idle']!;
    return (
      <aside
        className={panelWrapperClass}
        style={panelWrapperStyle}
        onAnimationEnd={() => setAnimating(false)}
      >
        <div
          className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
          onMouseDown={handleResizeStart}
        />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div
              className="h-3 w-3 flex-shrink-0 rounded-full border"
              style={{ borderColor: styleCfg.color, boxShadow: `0 0 6px ${styleCfg.color}` }}
            />
            <span className="truncate font-mono text-sm text-white">{t('panel.detailPanel.taskEdge')}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3"
            aria-label={t('panel.detailPanel.close')}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <div className="p-4">
            <TaskEdgeDetail edge={edge} />
          </div>
        </ScrollFade>
      </aside>
    );
  }

  // §7.12 — 콘티 버블(id prefix `conti-bubble-`) 선택 시 ContiHistoryDetail.
  if (!hosted && selectedNodeId && selectedNodeId.startsWith('conti-bubble-')) {
    const agentId = selectedNodeId.slice('conti-bubble-'.length);
    return (
      <aside
        className={panelWrapperClass}
        style={panelWrapperStyle}
        onAnimationEnd={() => setAnimating(false)}
      >
        <div
          className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
          onMouseDown={handleResizeStart}
        />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="h-3 w-3 flex-shrink-0 rounded-full bg-emerald-600" />
            <span className="truncate text-sm font-bold text-gray-100">
              {t('panel.detailPanel.contiHistory', { defaultValue: 'Conti History' })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3"
            aria-label={t('panel.detailPanel.close')}
          >
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <ContiHistoryDetail agentId={agentId} />
        </ScrollFade>
      </aside>
    );
  }

  /* §5.10 — 기억 카드·메모리 버블 패널은 없다(축 폐기). 되풀이 절차는 IDE `목표` 뷰의 자동 목표가 맡는다. */

  // §5.10 — 휴지통 내부의 버려진 커스텀 에이전트 선택 시 전용 패널.
  if (canvasBacked && node?.trashed) {
    return (
      <aside className={panelWrapperClass} style={panelWrapperStyle} onAnimationEnd={() => setAnimating(false)}>
        <div className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`} onMouseDown={handleResizeStart} />
        <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            <div className="h-3 w-3 flex-shrink-0 rounded-full" style={{ backgroundColor: '#57534E' }} />
            <span className="truncate text-sm font-bold text-gray-100" title={node.label}>{node.label}</span>
          </div>
          <button type="button" onClick={onClose} className="rounded p-1 text-gray-400 hover:bg-gray-800 hover:text-white pointer-coarse:p-3" aria-label={t('panel.detailPanel.close')}>
            <svg viewBox="0 0 24 24" className="h-3.5 w-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>
        <ScrollFade fill className="flex-1">
          <div className="space-y-4 p-4">
            <div className="rounded border border-gray-800 bg-gray-800/40 p-3 text-xs text-gray-400">
              <div>{t('trash.trashedAt', { defaultValue: '휴지통 이동' })}: {node.trashedAt ? formatLocaleTime(node.trashedAt, 'dateTime') : '—'}</div>
            </div>
            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => void restoreTrashedAgent(node.id)}
                className="w-full rounded bg-emerald-600 px-3 py-2 text-sm font-semibold text-white hover:bg-emerald-500"
              >
                {t('trash.restore', { defaultValue: '복구' })}
              </button>
              {purgeConfirm ? (
                <div className="rounded border border-red-800 bg-red-950/40 p-3 text-sm">
                  <div className="mb-2 text-red-300">
                    {t('trash.purgeConfirm', { defaultValue: '되돌릴 수 없습니다 — 이 에이전트가 통째로 지워집니다.' })}
                  </div>
                  <div className="flex gap-2">
                    <button type="button" onClick={() => void purgeTrashedAgent(node.id)} className="rounded bg-red-600 px-3 py-1 text-xs font-semibold text-white hover:bg-red-500">
                      {t('trash.purgeYes', { defaultValue: '영구 삭제' })}
                    </button>
                    <button type="button" onClick={() => setPurgeConfirm(false)} className="rounded bg-gray-700 px-3 py-1 text-xs text-gray-200 hover:bg-gray-600">
                      {t('trash.cancel', { defaultValue: '취소' })}
                    </button>
                  </div>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setPurgeConfirm(true)}
                  className="w-full rounded bg-red-900/40 px-3 py-2 text-sm text-red-300 hover:bg-red-900/60"
                >
                  {t('trash.purge', { defaultValue: '영구 삭제' })}
                </button>
              )}
            </div>
          </div>
        </ScrollFade>
      </aside>
    );
  }

  if (!node) return null;

  const statusInfo = getStatusLabel(node.status);
  const color = BUBBLE_COLORS[node.bubbleType];

  return (
    <aside
      className={panelWrapperClass}
      style={panelWrapperStyle}
      onAnimationEnd={() => setAnimating(false)}
    >
      {/* Resize handle */}
      <div
        className={`absolute ${panelOnLeft ? 'right-0' : 'left-0'} top-0 bottom-0 z-20 w-1.5 cursor-col-resize transition-colors hover:bg-blue-500/40 ${isNarrow ? 'hidden' : ''}`}
        onMouseDown={handleResizeStart}
      />
      {/* Header */}
      <div className="flex items-center justify-between border-b border-gray-800 px-4 py-3">
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <div
            className="h-3 w-3 flex-shrink-0 rounded-full"
            style={{ backgroundColor: color }}
          />
          {editing ? (
            <input
              ref={inputRef}
              value={editValue}
              onChange={(e) => setEditValue(e.target.value)}
              onBlur={saveLabel}
              onKeyDown={handleKeyDown}
              className="min-w-0 flex-1 rounded border border-blue-500 bg-gray-800 px-1.5 py-0.5 text-sm font-bold text-gray-100 outline-none"
            />
          ) : (
            <h2
              className={`truncate text-sm font-bold text-gray-100 ${isAgent ? 'cursor-pointer hover:text-blue-400' : ''} ${isFile ? 'cursor-pointer hover:text-violet-400' : ''} ${isFolder || isRoot ? 'cursor-pointer hover:text-amber-400' : ''}`}
              onClick={isAgent ? startEdit : isFile ? handleOpenFile : (isFolder || isRoot) ? handleOpenFolder : undefined}
              title={isAgent ? t('panel.detailPanel.clickToRename') : isFile ? t('panel.detailPanel.clickToOpenFile') : (isFolder || isRoot) ? t('panel.detailPanel.clickToOpenFolder') : undefined}
            >
              {/* §5.23 웹 버블 묶기 — 접힌 웹 버블의 라벨 문자열은 최근 호스트 하나라, 캔버스와 같은 제목(사이트·종류·
                  그 밖의 웹·웹)을 같은 함수로 쓴다(§7.22). */}
              {isRoot && currentFolder ? currentFolder.label : node.webFold ? webFoldTitle(node.webFold, t) : node.label}
            </h2>
          )}
        </div>
        <div className="flex flex-shrink-0 items-center gap-1">
          {isPinEligible && (
            <button
              type="button"
              onClick={handleTogglePreservePin}
              className={`flex h-6 w-6 items-center justify-center rounded transition-colors pointer-coarse:h-10 pointer-coarse:w-10 ${
                node.preservePinned
                  ? 'text-amber-400 hover:bg-amber-500/20'
                  : 'text-gray-500 hover:bg-gray-800 hover:text-amber-400'
              }`}
              aria-label={node.preservePinned ? t('panel.detailPanel.pin.pinned') : t('panel.detailPanel.pin.unpinned')}
              title={node.preservePinned ? t('panel.detailPanel.pin.pinnedTitle') : t('panel.detailPanel.pin.unpinnedTitle')}
              aria-pressed={node.preservePinned ? true : false}
            >
              <svg className="h-4 w-4" viewBox="0 0 24 24" fill={node.preservePinned ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round">
                <path d="M12 17v5" />
                <path d="M9 10.76a2 2 0 0 1-1.11 1.79l-1.78.9A2 2 0 0 0 5 15.24V16a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1v-.76a2 2 0 0 0-1.11-1.79l-1.78-.9A2 2 0 0 1 15 10.76V7a1 1 0 0 1 1-1 2 2 0 0 0 0-4H8a2 2 0 0 0 0 4 1 1 0 0 1 1 1z" />
              </svg>
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="flex h-6 w-6 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-10 pointer-coarse:w-10"
            aria-label={t('panel.detailPanel.closePanel')}
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>
      </div>

      {/* Content */}
      <ScrollFade fill className="flex-1">
        <div className="flex flex-col gap-4 p-4">
          {hosted?.extra}
          {dedicatedHub && <DedicatedHubSection hub={dedicatedHub} />}
          {node.bubbleType === 'auto' && <AutoAgentPanel node={node} />}

          {/* Path */}
          {hasPath && (
            <div className="flex flex-col gap-0.5">
              <span className="text-xs text-gray-500">{t('panel.detailPanel.path')}</span>
              <p
                className="cursor-pointer truncate rounded bg-gray-800/50 px-2 py-1 font-mono text-xs text-gray-300 hover:text-violet-400"
                onClick={handleOpenFolder}
                title={t('panel.detailPanel.clickToOpenFolder')}
              >
                {isRoot ? (rootEffectiveAbsPath ?? rootEffectivePath) : (node.absolutePath ?? node.path)}
              </p>
            </div>
          )}

          {/* Agent info: compact row layout */}
          {isAgent ? (
            <>
              {/* Session ID */}
              <div className="flex flex-col gap-0.5 -mt-2">
                <span className="text-[12px] text-gray-500">{t('panel.detailPanel.sessionId')}</span>
                <p className="truncate font-mono text-[12px] text-gray-400" title={node.path}>
                  {node.path}
                </p>
              </div>

              {/* Row 1: Type / Status / Activity — 패널이 240px 까지 좁아지므로 넘치면 다음 줄로 내린다. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-gray-500">{t('panel.detailPanel.type')}</span>
                  <span className="rounded-full px-2 py-0.5 text-xs font-medium" style={{ backgroundColor: `${color}20`, color }}>{t('panel.detailPanel.agentBadge')}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-gray-500">{t('panel.detailPanel.status')}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${statusInfo.classes}`}>{t(statusInfo.labelKey)}</span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-xs text-gray-500">{t('panel.detailPanel.activity')}</span>
                  <span className="text-xs font-medium text-gray-300">{node.activity}</span>
                </div>
              </div>

              {/* §5.19 (G) — 로컬 버블은 청구 0, 창 수치도 엔진 값이라 클로드 어휘("청구 토큰"·M 단위)를 쓰지 않는다. */}
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {!summaryProvider && billableTokens > 0 && (
                  <button
                    type="button"
                    onClick={() => setShowSessionTokens(true)}
                    className="flex items-center gap-1.5 rounded bg-gray-800/40 px-2 py-1 transition-colors hover:bg-gray-800/80"
                  >
                    <span className="text-xs text-gray-500">{t('panel.detailPanel.billableTokens')}</span>
                    <span className="font-mono text-xs font-semibold text-amber-400">{billableTokens.toLocaleString()}</span>
                  </button>
                )}
                {/* §5.19 (D) — 로컬 누적 토큰(입+출). 청구액이 아니라 **양과 속도의 감각**이라
                    누를 팝업(턴별 청구 내역)도 없다 — 없는 원장을 여는 버튼은 고장으로 읽힌다. */}
                {summaryProvider && localTokensTotal > 0 && (
                  <div className="flex items-center gap-1.5 rounded bg-gray-800/40 px-2 py-1">
                    <span className="text-xs text-gray-500">{t('panel.cost.colTokens')}</span>
                    <span className="font-mono text-xs font-semibold text-amber-400">
                      {(summaryProvider.tokensIn ?? 0).toLocaleString()}+{(summaryProvider.tokensOut ?? 0).toLocaleString()}
                    </span>
                  </div>
                )}
                {!summaryProvider && (node.contextUsed !== undefined || node.contextMax !== undefined) && (
                  <div className="flex items-center gap-1.5">
                    <span className="text-xs text-gray-500">{t('panel.detailPanel.context')}</span>
                    <span className="font-mono text-xs text-cyan-400">
                      {node.contextUsed !== undefined ? `${(node.contextUsed / 1000).toFixed(0)}k` : '?'}
                      /{node.contextMax !== undefined ? `${(node.contextMax / 1_000_000).toFixed(0)}M` : '?'}
                    </span>
                  </div>
                )}
                {/* 로컬 창은 16K~262K 급이라 클로드의 M 단위 표기로는 전부 `0M` 이 된다. IDE 상태바
                    게이지와 **같은 K 표기**를 써 두 화면이 같은 숫자를 말하게 한다. */}
                {summaryProvider && localContextUsed !== undefined && (
                  <div
                    className="flex items-center gap-1.5"
                    title={localContextLimit !== undefined && localContextLimit > 0
                      ? t('ide.overlay.localContextUsed', {
                        defaultValue: '대화 창 {{used}} / {{limit}} 토큰 ({{percent}}%) — 넘치면 오래된 말부터 덜어 냅니다',
                        used: localContextUsed,
                        limit: localContextLimit,
                        percent: Math.round(Math.min(1, localContextUsed / localContextLimit) * 100),
                      })
                      : t('ide.overlay.codexContextUsed', {
                        defaultValue: '이번 대화가 쓴 문맥 {{used}} 토큰 — 상한은 엔진이 알려 주지 않습니다',
                        used: localContextUsed,
                      })}
                  >
                    <span className="text-xs text-gray-500">{t('panel.detailPanel.context')}</span>
                    {/* 코덱스는 상한을 신고하지 않는다 — 분모를 지어내지 않고 쓴 양만 적는다. */}
                    <span className="font-mono text-xs text-cyan-400">
                      {Math.round(localContextUsed / 100) / 10}K
                      {localContextLimit !== undefined && localContextLimit > 0 && `/${Math.round(localContextLimit / 1024)}K`}
                    </span>
                  </div>
                )}
              </div>

              {/* §5.19 (G) — 로컬 버블의 model·tools 는 안 읽히는 칸이라 그대로 그리면 `opus` 로 클로드 도구를 쓰는 듯 보인다. 권한 모드는 공통. */}
              <div className="flex flex-col gap-1.5 rounded border border-gray-700/50 bg-gray-800/30 p-2">
                <div className="flex items-center gap-2">
                  <span className="w-12 flex-shrink-0 text-xs text-gray-500">{t('panel.detailPanel.model')}</span>
                  {summaryProvider ? (
                    <span className="flex min-w-0 items-center gap-1.5">
                      <span className={`flex-shrink-0 rounded px-1.5 py-0.5 text-[12px] font-semibold ${
                        codexProvider ? 'bg-emerald-500/15 text-emerald-300' : 'bg-slate-500/15 text-slate-300'
                      }`}>
                        {codexProvider
                          ? t('ide.overlay.codexLabel', { defaultValue: 'Codex' })
                          : t('ide.overlay.localLabel', { defaultValue: 'All Model' })}
                      </span>
                      <span className={`truncate text-xs font-medium ${summaryProvider.modelId ? 'text-gray-300' : 'text-gray-500'}`}>
                        {summaryProvider.modelName || summaryProvider.modelId
                          || t('panel.agentConfig.local.noModel', { defaultValue: '아직 모델을 고르지 않았습니다' })}
                      </span>
                    </span>
                  ) : (
                    <span className="min-w-0 truncate text-xs font-medium text-gray-300">
                      {agentConfig?.model ?? (realModelName(node.modelName)?.replace('claude-', '').replace(/-\d+$/, '') ?? 'sonnet')}
                    </span>
                  )}
                </div>
                {/* 도구가 기본 45종이라 두 줄로 묶고 `…` 로 접는다 — 폭이 240~720px 로 변해 개수가 아니라 줄 수로. 전체는 툴팁·펼치기·설정 창. */}
                <div className="flex items-start gap-2">
                  <span className="w-12 flex-shrink-0 pt-px text-xs text-gray-500">{t('panel.detailPanel.tools')}</span>
                  <div
                    className={`min-w-0 flex-1 cursor-pointer break-words text-[12px] leading-relaxed ${toolsExpanded ? '' : 'line-clamp-2'}`}
                    title={toolNames.join(', ')}
                    onClick={() => setToolsExpanded((v) => !v)}
                  >
                    {codexProvider && (
                      <span className="text-gray-500">
                        {t('panel.agentConfig.codex.toolsManaged', { defaultValue: '코덱스 CLI 가 관리합니다' })}
                      </span>
                    )}
                    {toolNames.map((tool, i) => {
                      // 로컬은 고르는 목록이 아니라 **언제나 이 한 벌**이 간다 — 파랑(=허용된 도구)
                      //   대신 읽기 전용 회색이고, 엣지 도구 박탈(strictStripSet)도 걸리지 않는다.
                      const cls = localProvider
                        ? 'text-gray-300'
                        : strictStripSet.has(tool) ? 'text-gray-500 line-through' : 'text-blue-400';
                      return (
                        <span key={tool}>
                          {i > 0 && <span className="text-gray-600">, </span>}
                          <span className={cls}>{tool}</span>
                        </span>
                      );
                    })}
                  </div>
                </div>
                {/* §5.19 (H) — 목록이 간다고 쓰는 것은 아니다. 이 모델이 실제로 도구를 부르는지는
                    물어봐야 알고, 그 판정 한 줄이 없으면 사용자는 못 쓰는 도구를 쓴다고 읽는다.
                    되돌리는 손잡이([다시 확인])는 설정 창에 있다 — 같은 버튼을 두 곳에 두지 않는다. */}
                {localProvider && (
                  <p className={`pl-14 text-[12px] leading-snug ${localToolVerdictTone}`}>{localToolVerdictLine}</p>
                )}
                <div className="flex items-center gap-2">
                  <span className="w-12 flex-shrink-0 text-xs text-gray-500">{t('panel.detailPanel.perm')}</span>
                  <span className="text-xs font-medium text-gray-300">{agentConfig?.permissionMode ?? 'default'}</span>
                </div>
              </div>

              {/* Agent Settings button — 훅으로 등록된 에이전트(customCreated=false)는 Claude Code 본체 소유라
                  Vibisual에서 설정을 바꿀 수 없으므로 비활성화. */}
              <button
                type="button"
                onClick={() => setShowConfigPopup(true)}
                disabled={!node.customCreated}
                title={!node.customCreated ? t('panel.detailPanel.hookAgentSettingsLocked') : undefined}
                className="flex w-full items-center justify-center gap-1.5 rounded border border-gray-700 bg-gray-800/50 px-3 py-1.5 text-xs text-gray-400 transition-colors enabled:hover:border-blue-500/50 enabled:hover:bg-gray-800 enabled:hover:text-blue-400 disabled:cursor-not-allowed disabled:opacity-50"
              >
                <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z" />
                  <circle cx="12" cy="12" r="3" />
                </svg>
                {t('panel.detailPanel.agentSettings')}
              </button>
              {/* 잠긴 사유는 title(호버)에만 있었다 — 터치에는 호버가 없고 비활성 단추는 탭에도 아무 말이 없다.
                  굵은 포인터에서만 같은 문장을 본문으로 꺼낸다(마우스는 종전대로 호버). */}
              {!node.customCreated && (
                <p className="-mt-2 hidden text-[12px] leading-snug text-gray-500 pointer-coarse:block">
                  {t('panel.detailPanel.hookAgentSettingsLocked')}
                </p>
              )}
            </>
          ) : (
            <>
              {/* Non-agent: Type */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.type')}</span>
                <span className="rounded-full px-2.5 py-0.5 text-xs font-medium" style={{ backgroundColor: `${color}20`, color }}>
                  {node.bubbleType.replace('_', ' ')}
                </span>
              </div>

              {/* Non-agent: Status */}
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.status')}</span>
                <span className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${statusInfo.classes}`}>
                  {t(statusInfo.labelKey)}
                </span>
              </div>
            </>
          )}

          {/* Ghost 정보 */}
          {isGhost && node.ghostInfo && (
            <div className="flex flex-col gap-2 rounded border border-gray-700/50 bg-gray-800/40 p-2.5">
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.change')}</span>
                <span className="rounded-full bg-red-500/20 px-2.5 py-0.5 text-xs font-medium text-red-400">
                  {node.ghostInfo.changeType === 'deleted' ? t('panel.detailPanel.deleted') : t('panel.detailPanel.renamed')}
                </span>
              </div>
              {node.ghostInfo.changeType === 'renamed' && node.ghostInfo.toPath && (
                <div className="flex flex-col gap-0.5">
                  <span className="text-xs text-gray-500">{t('panel.detailPanel.newPath')}</span>
                  <p className="truncate font-mono text-xs text-emerald-400">
                    {node.ghostInfo.toPath}
                  </p>
                </div>
              )}
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.originalPath')}</span>
                <p className="truncate font-mono text-xs text-gray-400">
                  {node.ghostInfo.fromPath}
                </p>
              </div>
              <div className="flex flex-col gap-0.5">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.originalType')}</span>
                <span className="text-xs text-gray-400">
                  {node.ghostInfo.originalBubbleType.replace('_', ' ')}
                </span>
              </div>
              <label className="flex cursor-pointer items-center gap-2">
                <input
                  type="checkbox"
                  checked={node.ghostInfo?.pinned ?? false}
                  onChange={() => {
                    fetch(`/api/bubble/${node.id}/disappear-pause`, {
                      method: 'PATCH',
                    }).catch(() => {});
                  }}
                  className="h-3.5 w-3.5 rounded border-gray-600 bg-gray-700 accent-amber-500"
                />
                <span className="text-xs text-gray-400">{t('panel.detailPanel.persist')}</span>
              </label>
            </div>
          )}

          {/* Root 는 Activity 대신 §7.6 GitStatusCard(최상단 home 만). */}
          {isRoot && isTopLevelHome && <GitStatusCard projectName={node.label} />}
          {isRoot && rateLimits && (
            <div className="flex flex-col gap-1.5 rounded-md border border-gray-700 bg-gray-800/40 px-2.5 py-2">
              <div className="flex items-center justify-between">
                <span className="text-[12px] uppercase tracking-wide text-gray-500">
                  {t('panel.detailPanel.rateLimits')}
                </span>
                <span className="text-[12px] text-gray-600">
                  {formatRelativeTime(rateLimits.updatedAt, t)}
                </span>
              </div>
              {typeof rateLimits.used5h === 'number' && (
                <RateLimitBar
                  label={t('panel.detailPanel.window5h')}
                  used={rateLimits.used5h}
                  resetAt={rateLimits.resetAt5h}
                  t={t}
                />
              )}
              {typeof rateLimits.used7d === 'number' && (
                <RateLimitBar
                  label={t('panel.detailPanel.window7d')}
                  used={rateLimits.used7d}
                  resetAt={rateLimits.resetAt7d}
                  t={t}
                />
              )}
            </div>
          )}
          {!isAgent && !isRoot && (
            <>
              <div className="flex items-center justify-between">
                <span className="text-xs text-gray-500">{t('panel.detailPanel.activity')}</span>
                <span className="text-xs font-medium text-gray-300">{t('panel.detailPanel.activityEvents', { n: node.activity })}</span>
              </div>
              {node.lastTool && (
                <div className="flex items-center justify-between gap-2">
                  <span className="shrink-0 text-xs text-gray-500">{t('panel.detailPanel.lastTool')}</span>
                  {/* MCP 도구 이름은 40자를 넘는다 — 좁은 패널에서 줄 밖으로 밀어내지 않게 말줄임. */}
                  <span className="min-w-0 truncate text-xs font-medium text-gray-300" title={node.lastTool}>{node.lastTool}</span>
                </div>
              )}
            </>
          )}

          {/* Child count (folders) */}
          {node.childCount !== undefined && (
            <div className="flex items-center justify-between">
              <span className="text-xs text-gray-500">{t('panel.detailPanel.files')}</span>
              <span className="text-xs font-medium text-gray-300">
                {node.childCount}
              </span>
            </div>
          )}

          {/* Connected Agents (비-에이전트 노드용) — 클릭 시 해당 에이전트로 공간 점프 */}
          {node.bubbleType !== 'agent' && node.activeAgentIds && node.activeAgentIds.length > 0 && (
            <div className="flex flex-col gap-1">
              <span className="text-xs text-gray-500">{t('panel.detailPanel.activeAgents')}</span>
              {/* 이 파일·폴더를 건드린 에이전트 수만큼 늘어난다 — 바쁜 폴더에서는 칩이 예닐곱 줄이
                  되어 아래 내용을 밀어낸다. 세 줄까지만 보이고 그 뒤는 스크롤(집 표준). */}
              <ScrollFade maxHeight={76}><div className="flex flex-wrap gap-1">
                {node.activeAgentIds.map((agentId) => {
                  const agent = agents.find((a) => a.id === agentId);
                  return (
                    <button
                      key={agentId}
                      type="button"
                      onClick={() => {
                        const store = useGraphStore.getState();
                        // 에이전트는 메인 뷰 소속 — 폴더 내부였다면 먼저 메인으로 복귀
                        if (store.currentFolderId) store.goToMain();
                        store.selectNode(agentId);
                        store.focusOnNode(agentId);
                      }}
                      className="cursor-pointer rounded-full bg-blue-500/20 px-2.5 py-0.5 text-xs font-medium text-blue-400 transition-colors hover:bg-blue-500/40 hover:text-blue-300"
                      title={t('panel.detailPanel.goToAgent')}
                    >
                      {agent?.label ?? agentId}
                    </button>
                  );
                })}
              </div></ScrollFade>
            </div>
          )}

          {isAgent && (() => {
            const sessionId = node.path;
            const durations = recentToolDurations[sessionId] ?? [];
            const compact = compactCounts[sessionId];
            if (durations.length === 0 && !compact) return null;
            return (
              <div className="flex flex-col gap-1.5 rounded-md border border-gray-700 bg-gray-800/40 px-2.5 py-2">
                {durations.length > 0 && (
                  <div className="flex flex-col gap-1">
                    <span className="text-[12px] uppercase tracking-wide text-gray-500">
                      {t('panel.detailPanel.lastTools')}
                    </span>
                    <div className="flex flex-wrap gap-1.5">
                      {durations.map((d) => (
                        <span
                          key={`${d.ts}-${d.tool}`}
                          className="max-w-full break-all rounded bg-gray-700/60 px-1.5 py-0.5 text-[12px] font-mono text-gray-300"
                          title={formatLocaleTime(d.ts, 'time')}
                        >
                          {d.tool} {formatDurationMs(d.durationMs)}
                        </span>
                      ))}
                    </div>
                  </div>
                )}
                {compact && (
                  <div className="flex items-center justify-between">
                    <span className="text-[12px] uppercase tracking-wide text-gray-500">
                      {t('panel.detailPanel.contextCompacted')}
                    </span>
                    <span className="text-xs font-medium text-gray-300">
                      {t('panel.detailPanel.compactSummary', { count: compact.count, ago: formatRelativeTime(compact.lastAt, t) })}
                    </span>
                  </div>
                )}
              </div>
            );
          })()}

          {isAgent && <AgentFeedbackSection agentId={node.id} />}

          {/* §5.1 #3-4 (A) — 세션끼리 건넨 말(관찰). 없으면 DOM 도 없다. */}
          {isAgent && <SessionMessageList agentId={node.id} />}

          {/* §5.11 — 플러그인 섹션 슬롯(기여가 없으면 DOM 없음). 플러그인은 버블 id 로 서버를 부르므로 캔버스 노드만. */}
          {canvasBacked && !dedicatedHub && (
            <PluginPanelSectionSlot
              bubbleId={node.id}
              bubbleType={node.bubbleType}
              label={node.label}
              customCreated={node.customCreated ?? false}
              agentConfig={agentConfig ?? undefined}
            />
          )}

          {/* §7.2 — 아래는 끝낸 것 → 하는 것 → 할 것 순(마지막 결과 → 대기열 → 세션). IDE 스트림과 같은 방향. */}

          {/* Agent: 마지막 결과 한 건 — 누르면 IDE 의 그 세션(§7.1). 전체 기록은 IDE·지휘통제실의 몫이다. */}
          {isAgent && (
            <AgentEventList
              agentId={node.id}
              events={agentEvents[node.id] ?? []}
              subAgents={subAgents[node.id] ?? []}
              completedCommands={completedCommands[node.id] ?? []}
            />
          )}

          {/* Agent: 명령 대기열 (라이브 모드만).
              §5.5 #17-29 — 훅 버블은 읽기 전용이라 대기열은 보이되 [추가] 손잡이는 없다(비었으면 칸째 숨긴다). */}
          {isAgent && (
            <CommandQueue agentId={node.id} readOnly={!node.customCreated} />
          )}

          {/* Agent: SubAgent 목록 — 행을 누르면 IDE 의 그 세션 탭(§7.2). */}
          {isAgent && (subAgents[node.id] ?? []).length > 0 && (
            <SubAgentList subAgents={subAgents[node.id] ?? []} />
          )}

          {/* Bash: server list + command history */}
          {node.bubbleType === 'bash' && (
            <>
              {node.commandApp ? (
                <div className="flex items-start gap-2 rounded border border-gray-700/50 bg-gray-800/40 p-2.5">
                  <PanelCommandAppIcon executable={node.commandApp.iconSource ?? node.commandApp.executable} />
                  <div className="min-w-0 text-xs">
                    <p className="font-semibold text-gray-200">{node.commandApp.name}</p>
                    <p className="mt-1 text-gray-500">{t('panel.bashHistory.commandDetected')}</p>
                    {node.commandApp.executable && <p className="mt-1 break-all font-mono text-gray-400">{node.commandApp.executable}</p>}
                    {node.commandApp.projectPath && <p className="mt-1 break-all text-gray-400">{node.commandApp.projectPath}</p>}
                  </div>
                </div>
              ) : canvasBacked && <ServerList servers={runningServers[node.id] ?? []} />}
              {canvasBacked && <BashHistoryList key={node.id} rows={selectedBashRows} limitControl={commandHistoryLimit} />}
            </>
          )}

          {node.bubbleType === 'iframe' && (
            <>
              <IframeServerCard node={node} runningServers={runningServers} />
              {/* §7.11 — 패널엔 버튼만, 로그 구독은 팝업에서만. */}
              <IframeServerLogsButton node={node} onOpen={() => setShowIframeLogs(true)} />
            </>
          )}

          {/* Root: 1단계 플랫 리스트 (독립 버블 토글) */}
          {isRoot && (
            <RootFileList
              folderPath={rootEffectivePath}
              projectName={node.label}
              folderAbsPath={rootEffectiveAbsPath ?? undefined}
              parentNodeId={currentFolderId ?? undefined}
            />
          )}

          {/* §7.5 — 외부 폴더: 경로 통합 깊이(바꾸면 이 프로젝트의 외부 폴더 전체에 걸린다) */}
          {node.bubbleType === 'external_folder' && canvasBacked && (
            <ExternalMergeDepthRow
              nodeId={node.id}
              depth={node.externalMergeDepth}
              custom={node.externalMergeDepthCustom === true}
            />
          )}

          {/* Folder: 파일 트리 (위성 토글) */}
          {isFolder && !isRoot && canvasBacked && (
            <FolderFileTree
              folderPath={node.path}
              folderAbsPath={node.absolutePath ?? undefined}
              nodeId={node.id}
              maxSatellites={node.maxSatellites}
            />
          )}

          {/* §7.22 — 도메인 버블: 웹 이력(체크 = 제거). 접힌 웹 버블(§5.23)은 호스트마다 한 칸씩 같은 목록을 편다.
              key 를 버블 id 로 둬야 다른 접힌 버블로 옮겨 갈 때 "펴 둔 칸"이 새로 선다. */}
          {isDomain && node.webFold && canvasBacked && (
            <WebFoldHostList key={node.id} fold={node.webFold} domainEntries={domainEntries} />
          )}
          {isDomain && !node.webFold && canvasBacked && (
            <WebEntryList
              nodeId={node.id}
              host={node.label}
              entries={domainEntries[node.id] ?? []}
              maxWebEntries={node.maxWebEntries}
            />
          )}

          {/* File edits history */}
          {node.bubbleType === 'file' && canvasBacked && (
            <div className="flex flex-col gap-1.5">
              <label
                className="flex cursor-pointer select-none items-center gap-1.5 text-[12px] text-gray-400"
                title={t('panel.fileEdit.limitHint')}
              >
                <input
                  type="checkbox"
                  className="h-3 w-3 accent-violet-500"
                  checked={!node.unlimitedFileEdits}
                  onChange={(e) => {
                    const unlimited = !e.target.checked;
                    fetch('/api/file-edits/unlimited', {
                      method: 'POST',
                      headers: { 'Content-Type': 'application/json' },
                      body: JSON.stringify({ nodePath: node.path, unlimited }),
                    }).catch(() => {});
                  }}
                />
                {t('panel.fileEdit.limitLabel', { count: MAX_FILE_EDITS })}
              </label>
              {node.writeOverlap && node.writeOverlap.agentIds.length > 1 && <FileWriteOverlapNote overlap={node.writeOverlap} />}
              <FileEditList edits={fileEdits[node.id] ?? []} />
            </div>
          )}
        </div>
      </ScrollFade>

      {/* 세션 토큰 종합 팝업 — 자체 세션 없으면 첫 서브에이전트 세션으로 대체 */}
      {showSessionTokens && isAgent && (
        <TokenUsagePopup
          sessionId={node.path}
          subSessionIds={agentSubIds}
          mode="session"
          onClose={() => setShowSessionTokens(false)}
        />
      )}

      {/* 에이전트 설정 팝업 */}
      {showConfigPopup && isAgent && (
        <AgentConfigPopup
          agentId={node.id}
          config={agentConfig}
          currentColor={color}
          onClose={() => setShowConfigPopup(false)}
        />
      )}

      {/* §7.11 — 스트림 식별자 (shellId, port). */}
      {showIframeLogs && node.bubbleType === 'iframe' && (() => {
        const port = extractPortFromUrl(node.url);
        if (port == null) return null;
        return (
          <IframeServerLogsPopup
            port={port}
            shellId={node.shellId}
            url={node.url}
            onClose={() => setShowIframeLogs(false)}
          />
        );
      })()}
    </aside>
  );
}

function extractPortFromUrl(url?: string): number | null {
  if (!url) return null;
  const m = url.match(/:(\d+)(?:\/|$)/);
  return m?.[1] ? parseInt(m[1], 10) : null;
}

interface IframeServerLogsButtonProps {
  node: BubbleData;
  onOpen: () => void;
}

/** §7.11 — 평상시 구독 ❌, 버튼 + 설명만. */
function IframeServerLogsButton({ node, onOpen }: IframeServerLogsButtonProps): React.JSX.Element {
  const { t } = useTranslation();
  const port = extractPortFromUrl(node.url);
  const disabled = port == null;
  return (
    <div className="flex flex-col gap-1.5 rounded border border-gray-700/60 bg-gray-800/30 p-2.5">
      <button
        type="button"
        onClick={onOpen}
        disabled={disabled}
        className="flex items-center justify-center gap-1.5 rounded border border-sky-700/60 bg-sky-900/40 px-2 py-1.5 text-xs font-medium text-sky-200 transition-colors hover:bg-sky-800/60 hover:text-white disabled:cursor-not-allowed disabled:opacity-40"
      >
        <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <path d="M4 6h16M4 10h16M4 14h10M4 18h10" />
        </svg>
        {t('panel.iframeServerLog.openButton')}
      </button>
      <p className="text-[12px] leading-snug text-gray-500">
        {disabled
          ? t('panel.iframeServerLog.noPort')
          : t('panel.iframeServerLog.buttonHint')}
      </p>
    </div>
  );
}

