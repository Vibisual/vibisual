/** 서버 스냅샷을 화면 상태로 앉힌다. */
import type { BubbleData, CommentBox, CaptureBubble } from '@vibisual/shared';
import { LINK_VIEW } from '@vibisual/shared';
import { heatQuantileSamples } from '@vibisual/shared';
import { calcFileSizeRange, calcHeatCountRange } from '../../utils/sizeCalc.js';
import { followIframeTabUrls } from '../../utils/iframeTabFollow.js';
import { structuralShare } from '../structuralShare.js';
import { diffSubAcknowledgements } from '../subAckDiff.js';
import { applyLinkViewHolds } from '../linkViewHold.js';
import { pendingCommandAttachments } from './sessionInputs.js';
import { loadSavedActiveProject, saveActiveProject, saveJSON, ACK_SUBAGENTS_KEY } from './storage.js';
import type {
  ActivityEdge,
  BashEntry,
  ServerEntry,
  AgentEvent,
  FileEdit,
  AgentPhase,
  ProjectInfo,
  QueuedCommand,
  SubAgent,
  PipelineState,
  AgentConfig,
  TaskEdge,
  Conti,
  ActiveContiWork,
  AutoGoalSummary,
} from '@vibisual/shared';
import type { SetGraph, GetGraph } from './graphState.js';

export interface ProjectSnapshotSlice {
  loadSnapshot: (
    projects: Record<string, ProjectInfo>,
    agents: BubbleData[],
    topFolders: BubbleData[],
    children: Record<string, BubbleData[]>,
    edges: ActivityEdge[],
    innerEdges: Record<string, ActivityEdge[]>,
    satellites: Record<string, BubbleData[]>,
    bashHistory: Record<string, BashEntry[]>,
    runningServers: Record<string, ServerEntry[]>,
    agentEvents: Record<string, AgentEvent[]>,
    agentProjects: Record<string, string>,
    nodeProjects: Record<string, string>,
    fileEdits: Record<string, FileEdit[]>,
    commandQueues: Record<string, QueuedCommand[]>,
    completedCommands: Record<string, QueuedCommand[]>,
    subAgents: Record<string, SubAgent[]>,
    agentPhase: AgentPhase,
    activeAgentCount: number,
    satellitePositions: Record<string, { x: number; y: number }>,
    pipelineChildren: Record<string, BubbleData[]>,
    pipelines: Record<string, PipelineState>,
    agentConfigs: Record<string, AgentConfig>,
    taskEdges: Record<string, TaskEdge>,
    worktreeProjects: Record<string, string>,
    gitDirty: Record<string, boolean>,
    commentBoxes: CommentBox[],
    captureBubbles: CaptureBubble[],
    contis: Record<string, Conti>,
    activeContiWork: Record<string, ActiveContiWork>,
    autoGoal: Record<string, AutoGoalSummary>,
  ) => void;
}

export const createProjectSnapshotSlice = (set: SetGraph, get: GetGraph): ProjectSnapshotSlice => ({
  loadSnapshot: (projects, incomingAgents, topFolders, children, edges, innerEdges, satellites, bashHistory, runningServers, agentEvents, agentProjects, nodeProjects, fileEdits, commandQueues, completedCommands, subAgents, agentPhase, activeAgentCount, satellitePositions, pipelineChildren, pipelines, agentConfigs, taskEdges, worktreeProjects, gitDirty, commentBoxes, captureBubbles, contis, activeContiWork, autoGoal) => {
    // §5.4 #36 (H) — 방금 누른 연결 보기 칸을, PATCH 전에 떠난 이 스냅샷이 되돌리지 않게 덧씌운다(`linkViewHold.ts`).
    //   nodeMap·ack diff·store 가 모두 덧씌운 목록을 본다 — 한쪽만 옛 값을 들면 메뉴와 캔버스가 갈린다.
    const heldBefore = get().agentLinkViewHolds;
    const { list: agents, holds: agentLinkViewHolds } = applyLinkViewHolds(incomingAgents, heldBefore, Date.now(), LINK_VIEW.pendingMs);
    // O(1) 조회용 nodeMap 빌드
    const nodeMap: Record<string, BubbleData> = {};
    for (const a of agents) nodeMap[a.id] = a;
    for (const f of topFolders) nodeMap[f.id] = f;
    for (const items of Object.values(children)) {
      for (const item of items) nodeMap[item.id] = item;
    }
    const allFiles: BubbleData[] = [];
    for (const items of Object.values(satellites)) {
      for (const item of items) {
        nodeMap[item.id] = item;
        if (item.bubbleType === 'file') allFiles.push(item);
      }
    }
    // topFolders 중 file 타입도 포함
    for (const f of topFolders) {
      if (f.bubbleType === 'file') allFiles.push(f);
    }
    const fileSizeRange = calcFileSizeRange(allFiles);

    // attachmentPreviews 정리 — 아래 명령들(대기·큐·완료) 어디에도 없는 basename 은 revoke + 삭제.
    const activeBasenames = new Set<string>();
    const basenameOf = (p: string): string => {
      const parts = p.split(/[/\\]/);
      return parts[parts.length - 1] ?? '';
    };
    for (const paths of pendingCommandAttachments.values()) {
      for (const p of paths) activeBasenames.add(basenameOf(p));
    }
    for (const queue of Object.values(commandQueues)) {
      for (const c of queue) {
        if (c.attachments) for (const p of c.attachments) activeBasenames.add(basenameOf(p));
        for (const message of c.followUps ?? []) {
          for (const p of message.attachments ?? []) activeBasenames.add(basenameOf(p));
        }
      }
    }
    // 완료 명령도 attachments 를 보존하므로(서버가 지우지 않는다) 그 미리보기도 살린다 — 전송 후에도 대화 스트림에 썸네일이 남는다.
    for (const queue of Object.values(completedCommands)) {
      for (const c of queue) {
        if (c.attachments) for (const p of c.attachments) activeBasenames.add(basenameOf(p));
        for (const message of c.followUps ?? []) {
          for (const p of message.attachments ?? []) activeBasenames.add(basenameOf(p));
        }
      }
    }

    // 서브에이전트 ack diff — 규칙은 `stores/subAckDiff.ts` 가 단독 소유한다.
    set((state) => {
      const nextAckResult = diffSubAcknowledgements({
        prevSubAgents: state.subAgents,
        nextSubAgents: subAgents,
        presentAgentIds: agents.map((a) => a.id),
        acknowledged: state.acknowledgedSubAgents,
      });
      const ackChanged = nextAckResult !== null;
      const nextAck = nextAckResult ?? state.acknowledgedSubAgents;
      // ack 변동(완료 재발생으로 해제 / 닫힌 sub 정리)을 localStorage 에 반영 — 재시작 후 색 유지.
      if (ackChanged) saveJSON(ACK_SUBAGENTS_KEY, nextAck);
      const saved = loadSavedActiveProject();
      // Default Tabbar 탭 중 프로젝트 타입만 부트 폴백 후보로 사용 (iframe은 세션 한정이라 재접속 시 복원 대상 아님)
      const defaultProject = state.defaultTabbarKey?.startsWith('project:')
        ? state.defaultTabbarKey.slice('project:'.length)
        : null;
      const resolvedProject = state.activeProject
        ?? (saved && projects[saved] ? saved : null)
        ?? (defaultProject && projects[defaultProject] ? defaultProject : null)
        ?? [...new Set(Object.values(agentProjects))][0]
        ?? null;
      if (resolvedProject !== state.activeProject) saveActiveProject(resolvedProject);
      // §5.24 — 히트 상대 척도. `fileSizeRange` 와 같은 자리·같은 방식(파생 순수 계산)이되,
      //   **지금 활성 프로젝트 소속만** 잰다(§3.5 — 다른 탭의 뜨거운 파일이 이 지도를 눌러선 안 된다).
      const heatNodes = Object.values(nodeMap);
      const readHeat = calcHeatCountRange(heatNodes, nodeProjects, resolvedProject, 'read');
      const writeHeat = calcHeatCountRange(heatNodes, nodeProjects, resolvedProject, 'write');
      const readCountRange = { max: readHeat.max };
      const writeCountRange = { max: writeHeat.max };
      // §5.24 `quantile` 곡선의 분포 — 최대값과 **같은 자리·같은 폴백**이다(서버 값이 오면 덮인다).
      const readCountQuantiles = heatQuantileSamples(readHeat.values);
      const writeCountQuantiles = heatQuantileSamples(writeHeat.values);
      let nextPreviews = state.attachmentPreviews;
      let previewChanged = false;
      for (const [bn, url] of Object.entries(state.attachmentPreviews)) {
        if (!activeBasenames.has(bn)) {
          URL.revokeObjectURL(url);
          if (!previewChanged) { nextPreviews = { ...state.attachmentPreviews }; previewChanged = true; }
          delete nextPreviews[bn];
        }
      }

      // 드래그/리사이즈 중인 Comment Box 의 geometry(x/y/width/height) 는 서버 값으로 덮어쓰지 않는다.
      // 진행 중 변경이 PATCH 되기 전 WS snapshot 도착으로 옛 위치/크기로 회귀해 박스가 마우스
      // 밖으로 튀는 현상 방지. 다른 필드(text/color/childNodeIds 등)는 서버 권위 유지.
      let mergedCommentBoxes = commentBoxes;
      if (state.draggingCommentBoxIds.length > 0) {
        const lockedById = new Map<string, CommentBox>();
        for (const id of state.draggingCommentBoxIds) {
          const local = state.commentBoxes.find((b) => b.id === id);
          if (local) lockedById.set(id, local);
        }
        if (lockedById.size > 0) {
          mergedCommentBoxes = commentBoxes.map((b) => {
            const local = lockedById.get(b.id);
            if (!local) return b;
            return { ...b, x: local.x, y: local.y, width: local.width, height: local.height };
          });
        }
      }

      // §5.9 — 캡처 버블 드래그/리사이즈 중 geometry 보호 (CommentBox 와 동일).
      let mergedCaptureBubbles = captureBubbles;
      if (state.draggingCaptureBubbleIds.length > 0) {
        const lockedById = new Map<string, CaptureBubble>();
        for (const id of state.draggingCaptureBubbleIds) {
          const local = state.captureBubbles.find((b) => b.id === id);
          if (local) lockedById.set(id, local);
        }
        if (lockedById.size > 0) {
          mergedCaptureBubbles = captureBubbles.map((b) => {
            const local = lockedById.get(b.id);
            if (!local) return b;
            return { ...b, x: local.x, y: local.y, width: local.width, height: local.height };
          });
        }
      }

      // §4 — 구조적 공유: 서버가 매번 전체 그래프를 보내 참조가 늘 새것이라, 값이 같은 가지는 이전 참조를 돌려준다(아니면 400+ 구독이 16ms 마다 깬다).
      // ⚠ 아래는 전부 서버 권위 순수 데이터여야 한다(조건은 structuralShare.ts).
      const share = <T,>(prevValue: unknown, nextValue: T): T => structuralShare(prevValue, nextValue);

      return {
        projects: share(state.projects, projects),
        agents: share(state.agents, agents),
        ...(agentLinkViewHolds !== heldBefore ? { agentLinkViewHolds } : {}),
        topFolders: share(state.topFolders, topFolders),
        children: share(state.children, children),
        edges: share(state.edges, edges),
        innerEdges: share(state.innerEdges, innerEdges),
        satellites: share(state.satellites, satellites),
        satellitePositions: share(state.satellitePositions, satellitePositions),
        nodeMap: share(state.nodeMap, nodeMap),
        // §7.11 / §3.5 — 열어 둔 프리뷰 탭이 위성 주소를 따라간다(한 포트 두 주인이면 서버가 위성을 우리
        //   서버에 닿는 별칭으로 옮긴다 — 탭이 연 순간의 주소를 붙들면 남의 화면이 그대로 남는다).
        //   바뀐 탭이 없으면 같은 배열이라 구독자는 조용하다.
        iframeTabs: followIframeTabUrls(state.iframeTabs, nodeMap),
        bashHistory: share(state.bashHistory, bashHistory),
        runningServers: share(state.runningServers, runningServers),
        agentProjects: share(state.agentProjects, agentProjects),
        nodeProjects: share(state.nodeProjects, nodeProjects),
        fileEdits: share(state.fileEdits, fileEdits),
        activeProject: resolvedProject,
        currentProject: resolvedProject ? (projects[resolvedProject] ?? null) : null,
        agentEvents: share(state.agentEvents, agentEvents),
        queuedCommands: share(state.queuedCommands, commandQueues),
        completedCommands: share(state.completedCommands, completedCommands),
        subAgents: share(state.subAgents, subAgents),
        ...(ackChanged ? { acknowledgedSubAgents: nextAck } : {}),
        fileSizeRange: share(state.fileSizeRange, fileSizeRange),
        readCountRange: share(state.readCountRange, readCountRange),
        writeCountRange: share(state.writeCountRange, writeCountRange),
        readCountQuantiles: share(state.readCountQuantiles, readCountQuantiles),
        writeCountQuantiles: share(state.writeCountQuantiles, writeCountQuantiles),
        agentPhase: share(state.agentPhase, agentPhase),
        activeAgentCount,
        pipelineChildren: share(state.pipelineChildren, pipelineChildren),
        pipelines: share(state.pipelines, pipelines),
        agentConfigs: share(state.agentConfigs, agentConfigs),
        taskEdges: share(state.taskEdges, taskEdges),
        worktreeProjects: share(state.worktreeProjects, worktreeProjects),
        gitDirty: share(state.gitDirty, gitDirty),
        attachmentPreviews: nextPreviews,
        commentBoxes: share(state.commentBoxes, mergedCommentBoxes),
        captureBubbles: share(state.captureBubbles, mergedCaptureBubbles),
        contis: share(state.contis, contis),
        activeContiWork: share(state.activeContiWork, activeContiWork),
        // §5.10 — 자동 목표 요약은 서버 권위(런타임, localStorage 미영속)라 매 스냅샷 교체.
        //   빈 맵도 정상값(껐다 = 이 축이 없다)이므로 그대로 갈아 끼워야 끈 뒤에도 숫자가 남지 않는다.
        autoGoal: share(state.autoGoal, autoGoal),
      };
    });
  },
});
