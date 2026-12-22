import { describe, expect, it } from 'vitest';
import { shouldShowCanvasStartGuide, type CanvasStartGuideState } from './startGuideVisibility.js';

/** §2.1 (B) — 첫 사용 안내는 정말 비어 있는 캔버스에만 뜬다. */
const EMPTY: CanvasStartGuideState = {
  activeProject: 'demo', dataReady: true, currentFolderId: null, interiorView: null,
  heatmapMode: false, onboardingOpen: false, agentCount: 0, hasPlacedNodes: false,
};
const shows = (patch: Partial<CanvasStartGuideState> = {}): boolean => shouldShowCanvasStartGuide({ ...EMPTY, ...patch });

describe('첫 사용 안내가 뜨는 조건', () => {
  it('폴더를 열었는데 에이전트가 하나도 없으면 뜬다', () => {
    expect(shows()).toBe(true);
  });

  it('첫 에이전트가 생기면 사라진다', () => {
    expect(shows({ agentCount: 1 })).toBe(false);
  });

  it('스냅샷이 도착하기 전에는 비어 보여도 뜨지 않는다', () => {
    expect(shows({ dataReady: false })).toBe(false);
  });

  it('열린 프로젝트가 없으면 뜨지 않는다', () => {
    expect(shows({ activeProject: null })).toBe(false);
  });

  it('폴더 안·휴지통·묶음 안에서는 뜨지 않는다', () => {
    expect(shows({ currentFolderId: 'folder-1' })).toBe(false);
    expect(shows({ interiorView: { kind: 'trash' } })).toBe(false);
    expect(shows({ interiorView: { kind: 'bundle' } })).toBe(false);
  });

  it('히트맵이나 온보딩 창이 떠 있으면 뜨지 않는다', () => {
    expect(shows({ heatmapMode: true })).toBe(false);
    expect(shows({ onboardingOpen: true })).toBe(false);
  });

  it('사용자가 놓은 다른 버블이 있으면 백지가 아니다', () => {
    expect(shows({ hasPlacedNodes: true })).toBe(false);
  });
});
