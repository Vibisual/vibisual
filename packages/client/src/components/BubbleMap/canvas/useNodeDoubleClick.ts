import { useCallback } from 'react';
import { type Node, type ReactFlowInstance } from '@xyflow/react';
import type { BubbleData } from '@vibisual/shared';
import { bundleInfoOf, bundleInteriorIds } from '../../../utils/constellationView.js';
import { isProjectFolderNodeId } from '../../../utils/projectFolderView.js';
import { useGraphStore, selectActivePluginProjectPath } from '../../../stores/graphStore.js';
import { openFileBubble } from '../fileBubbleOpen.js';
import { shouldDismissOnOpen } from '../agentDismiss.js';
import { isNarrowViewportNow } from '../../../hooks/useIsMobile.js';
import { openDomainBubble } from '../openDomainBubble.js';
import { requestNotify, requestQuiet } from '../../../utils/apiRequest.js';
import { OPENING } from '../../../utils/appNotices.js';
import type { MutableRefObject } from 'react';
import type { Viewport } from '@xyflow/react';

interface NodeDoubleClickDeps {
  readonly rfRef: MutableRefObject<ReactFlowInstance | null>;
  readonly rememberViewport: (event: MouseEvent | TouchEvent | null, viewport: Viewport) => void;
}

/** 버블 더블클릭 — 종류마다 여는 곳이 다르다. */
export function useNodeDoubleClick({ rfRef, rememberViewport }: NodeDoubleClickDeps) {
  const handleNodeDoubleClick = useCallback((event: React.MouseEvent, node: Node) => {
    const data = node.data as unknown as BubbleData;
    const store = useGraphStore.getState();
    // §5.1 #2-1 (B) · §5.4 #14-5 (B) — 들어가는 더블클릭은 그 순간의 화면(위치·줌)을 기억해, 나오면 그 화면으로 돌아온다(`rememberViewport` 가 열쇠를 대조).
    const rememberHere = (): void => {
      const flow = rfRef.current;
      if (flow) rememberViewport(event.nativeEvent, flow.getViewport());
    };
    // §5.10 — 휴지통 내부 back → 내부 종료(캔버스 복귀).
    if (data.id === '__interior_back__') { store.exitInterior(); return; }
    // 휴지통은 기존 버블 진입 방식 유지(소수라 피드 불요).
    if (data.id === '__trash__') { rememberHere(); store.enterInterior({ kind: 'trash' }); return; }
    // §5.1 #2-1 (B) — 묶음 버블 더블클릭 = 묶음 안(그 종류의 구성 파일만 · `← Back` 으로 나온다). 지울·열 파일이 아니라 자리다.
    //   같은 폴더 묶음은 그 폴더를 싣고 들어간다 — 범위 선언이 그 폴더의 같은 종류(위성 상한으로 빠진 것까지)를 받아 온다.
    if (data.bubbleType === 'bundle') {
      const info = bundleInfoOf(data);
      const memberIds = info ? bundleInteriorIds(info, store.nodeMap) : [];
      if (info && memberIds.length > 0) {
        rememberHere();
        store.enterInterior({
          kind: 'bundle',
          bundleId: node.id,
          label: data.label,
          memberIds,
          totalCount: info.count,
          source: info.source,
          fileKind: info.kind,
          ...(info.sessionId ? { sessionId: info.sessionId } : {}),
          ...(info.source === 'folder' && info.folderId !== undefined ? { folderId: info.folderId, fileKind: info.kind } : {}),
          // §5.1 #2-3 — 프로젝트 폴더 안에서 들어가면 나올 때 그 폴더 안으로 돌아간다.
          ...(store.interiorView?.kind === 'projectFolder' ? { parent: store.interiorView } : {}),
        });
      }
      return;
    }
    // §5.10 — trashed 커스텀 에이전트는 IDE 사용 불가(휴지통 내부). 좌더블클릭 무시.
    if (data.bubbleType === 'agent' && data.trashed) { return; }
    // §5.1 #2-3 — 프로젝트 폴더 안의 `← Back` 은 폴더 계층이 아니라 내부 뷰에서 나온다.
    if (data.id === '__root_back__') {
      if (store.interiorView?.kind === 'projectFolder') store.exitInterior();
      else store.goBack();
      return;
    }
    // §5.1 #2-3 — 프로젝트 폴더 더블클릭 = 루트 파일 전부가 서는 폴더 안(폴더 버블과 같은 화면 · 영속 ❌).
    if (isProjectFolderNodeId(data.id)) {
      rememberHere();
      store.enterInterior({ kind: 'projectFolder', label: data.label });
      return;
    }
    if (data.id === '__root_home__') {
      store.goToMain();
      return;
    }
    if (data.id === '__pipeline_parent__') { store.goBack(); return; }
    // §5.12 (A) — root(home) 버블 더블클릭 → 지휘통제실 창(프로젝트별 1창, 다시 누르면 main 이 기존 창을 focus).
    if (data.bubbleType === 'root') {
      const projectId = store.nodeProjects[data.id] ?? store.activeProject;
      if (!projectId) return;
      void window.api?.command?.open({ projectId });
      return;
    }
    // §2.1 #5 — 외부 폴더 더블클릭은 OS 탐색기에서 그 절대경로를 연다(위성은 이미 캔버스에 있다).
    // 하위 외부 폴더(접합 트리)가 있으면 드릴다운한다 — 안 그러면 묶인 폴더가 영영 안 열린다.
    if (data.bubbleType === 'external_folder') {
      const hasSubFolders = (store.children[data.id] ?? [])
        .some((c) => c.bubbleType === 'external_folder' || c.bubbleType === 'internal_folder');
      if (hasSubFolders) {
        rememberHere();
        store.enterFolder(data.id);
        return;
      }
      void requestNotify('/api/open-node-folder', 'POST', { nodePath: data.path, absolutePath: data.absolutePath ?? null }, OPENING);
      return;
    }
    if (data.bubbleType === 'internal_folder' || data.bubbleType === 'worktree') {
      rememberHere();
      store.enterFolder(data.id);
      return;
    }
    // 파이프라인 버블 더블클릭 → 내부 진입
    if (data.bubbleType === 'pipeline') {
      rememberHere();
      store.enterFolder(data.id);
      return;
    }
    // Hook 부모 에이전트 더블클릭은 안으로 들어가지 않는다(플랫 캔버스).
    // §5.1 #2-1 (A) — 파일 버블 더블클릭은 그 파일을 앱 안에서 연다(폴더·묶음 안으로 ❌). 어디서 열지는 `openFileBubble` 한 벌
    // (§5.5 #17-50 과 같은 길, 파일 창은 §5.5 #17-27 ⑳).
    if (data.bubbleType === 'file') {
      openFileBubble(data);
      return;
    }
    // §5.3 #28 v1.47 — 콘티 버블 더블클릭 → 가장 최근 콘티의 보드를 연다. (이 줄 머리는 mediaDoubleClickOpensFile.test 의 자르는 표지다)
    if (data.bubbleType === 'conti') {
      const agentId = data.path.startsWith('__conti__:') ? data.path.slice('__conti__:'.length) : null;
      if (!agentId) return;
      const owned = Object.values(useGraphStore.getState().contis)
        .filter((c) => c.agentId === agentId)
        .sort((a, b) => b.createdAt - a.createdAt);
      const latest = owned[0];
      if (latest) {
        useGraphStore.getState().openContiBoard(agentId, latest.id);
      }
      return;
    }
    // 에이전트 더블클릭 → IDE 오버레이 (Hook=read-only, Custom=interactive)
    if (data.bubbleType === 'agent') {
      // §6 — completed 에이전트를 IDE 로 여는 것도 확인이라 싱글 클릭처럼 dismiss 한다(fire-and-forget). 조건이 더 좁은 이유는 `agentDismiss` 주석.
      if (shouldDismissOnOpen(data.status)) {
        // 조용히 — 고르면 따라가는 "봤다" 표식이다. 못 보내면 완료 표시가 남아 다음에 고를 때 다시 보낸다.
        void requestQuiet('/api/dismiss-agent', 'POST', { agentId: data.id });
      }
      // §5.5 #17-1 — 캔버스에서 여는 IDE 는 새 창(나란히 보게; 그 에이전트 창이 있으면 앞으로). 폰·좁은 화면은 자리를 재사용한다(가득 채워 서로 덮기만 한다).
      useGraphStore.getState().openIDEOverlay(data.id, { pane: isNarrowViewportNow() ? 'reuse' : 'new' });
      return;
    }
    // §5.23 「더블클릭」 — 도메인(웹) 버블은 그 버블에서 마지막으로 읽은 주소를 연다. 기본은 바깥 브라우저이고,
    //   옵션창 고급 탭 "웹 버블"에서 고르면 탭 줄의 iframe 탭으로 연다(판정·여는 길은 `openDomainBubble` 한 곳).
    if (data.bubbleType === 'domain') {
      openDomainBubble(data);
      return;
    }
    // iframe 더블클릭 → 탭 열기
    if (data.bubbleType === 'iframe' && data.url) {
      // §7.11 / §3.5 — 탭은 프로젝트 탭과 상관없이 공유되므로, 연 프로젝트를 함께 담아 화면을 불러오기
      //   전에 그 프로젝트 기준으로 소속을 묻게 한다(루트 경로 = 서버 인스턴스 키 — 플러그인 키와 같은 값).
      const projectPath = selectActivePluginProjectPath(store);
      store.openIframeTab({
        id: data.id,
        url: data.url,
        label: data.label,
        serverKind: data.serverKind ?? 'backend',
        ...(projectPath ? { projectPath } : {}),
      });
      return;
    }
    // §5.1 #2-1 (A) — 위성 더블클릭은 그 폴더로 들어가지 않는다(파일은 위 갈래가 열고, Ghost 는 아무 일 없다). 폴더로 가는 길은 폴더 버블 더블클릭과 경로 표시뿐.
  }, [rememberViewport, rfRef]);

  return { handleNodeDoubleClick };
}
