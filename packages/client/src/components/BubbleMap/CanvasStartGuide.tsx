import { memo } from 'react';
import { useTranslation } from 'react-i18next';
import { useCoarsePointer } from '../../hooks/useIsMobile.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useAnyOnboardingGateOpen } from '../../stores/onboardingGates.js';
import { useBindingLabel } from '../Shortcuts/useBindingLabel.js';
import { PlusIcon } from './canvasControlKit.js';
import { shouldShowCanvasStartGuide } from './startGuideVisibility.js';

interface CanvasStartGuideProps {
  dataReady: boolean;
  agentCount: number;
  hasPlacedNodes: boolean;
  /** 만들기 메뉴가 떠 있는 동안은 메뉴 뒤로 비켜선다. 지우지 않는 이유 — 메뉴를 닫으면 포커스가 이 버튼으로 돌아온다. */
  menuOpen: boolean;
  onCreate: () => void;
}

/**
 * §2.1 (A) 첫 사용 안내 — 에이전트가 없는 캔버스 가운데의 한 줄과 만들기 버튼.
 * 글은 포인터를 받지 않는다: 안내 위에서도 끌기·확대·우클릭·길게 누르기가 그대로 캔버스로 간다.
 */
export const CanvasStartGuide = memo(function CanvasStartGuide({
  dataReady, agentCount, hasPlacedNodes, menuOpen, onCreate,
}: CanvasStartGuideProps): React.JSX.Element | null {
  const { t } = useTranslation();
  const activeProject = useGraphStore((s) => s.activeProject);
  const currentFolderId = useGraphStore((s) => s.currentFolderId);
  const interiorView = useGraphStore((s) => s.interiorView);
  const heatmapMode = useGraphStore((s) => s.heatmapMode);
  const onboardingOpen = useAnyOnboardingGateOpen();
  const touch = useCoarsePointer();
  const shortcut = useBindingLabel('canvas.createAgent');

  if (!shouldShowCanvasStartGuide({
    activeProject, currentFolderId, interiorView, dataReady, heatmapMode, onboardingOpen, agentCount, hasPlacedNodes,
  })) return null;

  return (
    <div
      data-canvas-start-guide=""
      // 한가운데는 늘 있는 홈·휴지통 버블 자리다 — 그 바로 아래(가운데 + 13rem)에 서고, 키가 모자라면 그만큼 올라온다.
      // 좁은 화면의 양옆 여백은 왼쪽 아래 조작 줄과 겹치지 않을 만큼이다.
      className={`pointer-events-none absolute inset-0 z-[4] grid grid-rows-[minmax(0,calc(50%+13rem))_auto_minmax(0.5rem,1fr)] justify-items-center px-6 transition-opacity max-md:px-[4.25rem] ${menuOpen ? 'opacity-0' : ''}`}
    >
      <div className="relative isolate row-start-2 flex max-w-md select-none flex-col items-center gap-3 px-5 py-3 text-center 2xl:max-w-xl 2xl:gap-4">
        {/* 키가 모자라 버블 위로 올라왔을 때 글이 읽히게 하는 바탕 — 빈 캔버스에서는 보이지 않는다. */}
        <div aria-hidden="true" className="absolute inset-1 -z-10 rounded-3xl bg-vb-canvas/85 blur-md" />
        <p className="break-keep text-balance text-sm leading-relaxed text-gray-200 [overflow-wrap:anywhere] 2xl:text-base">{t('canvas.startGuide.lead')}</p>
        <button
          type="button"
          onClick={onCreate}
          // 이 표식의 누름은 캔버스 것이 아니다(`canvasSurface`) — 오래 눌러도 메뉴가 두 번 열리지 않는다.
          data-canvas-start-button=""
          className={`inline-flex max-w-full items-center gap-2 rounded-lg bg-blue-600 px-4 py-2 text-sm font-medium text-white shadow-md shadow-black/30 transition-colors hover:bg-blue-500 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-400 pointer-coarse:min-h-11 2xl:text-base ${menuOpen ? '' : 'pointer-events-auto'}`}
        >
          <PlusIcon />
          <span className="min-w-0 [overflow-wrap:anywhere]">{t('canvas.controls.createAgent')}</span>
          {shortcut && !touch && <kbd className="shrink-0 rounded bg-white/15 px-1.5 py-0.5 font-sans text-[12px] font-normal">{shortcut}</kbd>}
        </button>
        <p className="break-keep text-[12px] leading-relaxed text-gray-400 2xl:text-sm">
          {t(touch ? 'canvas.startGuide.hintTouch' : 'canvas.startGuide.hintMouse')}
        </p>
      </div>
    </div>
  );
});
