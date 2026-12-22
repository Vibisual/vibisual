import { isMainCanvasView, type CanvasScopeState } from './canvasScope.js';

/** §2.1 (B) — 첫 사용 안내를 얹을지 정하는 재료. 화면 상태는 스토어에서, 개수는 캔버스가 지금 그린 것에서 온다. */
export interface CanvasStartGuideState extends CanvasScopeState {
  activeProject: string | null;
  /** 이 프로젝트의 스냅샷이 도착했는가 — 도착 전에는 비었는지 아직 모른다. */
  dataReady: boolean;
  heatmapMode: boolean;
  /** 설치·로그인·폴더 같은 온보딩 창이 떠 있는가. */
  onboardingOpen: boolean;
  /** 휴지통 밖의 이 프로젝트 에이전트 수. */
  agentCount: number;
  /** 사용자가 놓은 다른 버블(앱·캡처·플레이·스펙·실험·선반·메모 상자)이 있는가 — 있으면 백지가 아니다. */
  hasPlacedNodes: boolean;
}

export function shouldShowCanvasStartGuide(s: CanvasStartGuideState): boolean {
  if (s.activeProject === null || !s.dataReady) return false;
  if (!isMainCanvasView(s) || s.heatmapMode || s.onboardingOpen) return false;
  return s.agentCount === 0 && !s.hasPlacedNodes;
}
