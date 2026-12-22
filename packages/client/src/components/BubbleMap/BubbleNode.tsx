import { isBackgroundShellTask, satelliteSourceNodeId } from '@vibisual/shared';
import { memo, useMemo, useCallback, useState, useRef, useEffect } from 'react';
import { Handle, Position } from '@xyflow/react';
import { useTranslation } from 'react-i18next';
import type { BubbleData, BubbleStyleConfig } from '@vibisual/shared';
import { APP_WORK, clipNameList, BUBBLE_STYLES, HOOK_AGENT_STYLE, BUBBLE_TEXT_WIDTH_RATIO, BUBBLE_TEXT_REF_SIZE, GIT_STATUS_CONFIG, LINK_FOCUS, agentModelLabelOf, realModelName, resolveCmdCliKind } from '@vibisual/shared';
import { externalPlaceHint, formatHeatCount, heatColor, heatRatio, heatValueOf, isHeatBubbleType } from '@vibisual/shared';
import { calcBubbleSize } from '../../utils/sizeCalc.js';
import { useHeatScale } from '../../hooks/useHeatScale.js';
import { useGraphStore, selectIDEActiveSessionForAgent, selectSpecStaleTitle } from '../../stores/graphStore.js';
import { PROJECT_FOLDER_NODE_ID } from '../../utils/projectFolderView.js';
import { isAgentDormant } from '../../utils/sessionStatus.js';
// §5.4 #34 — 우클릭 메뉴는 캔버스가 그린다(원형 버블 안에서 그리면 잘린다). 여기서는 요청만 낸다.
import { BUBBLE_MENU_EVENT, type BubbleMenuRequest } from './BubbleContextMenu.js';
// §5.3 #12-3 — 자물쇠 표식(판정은 shared 한 벌, 언제 다시 재는지는 캐시 한 곳).
import { bubbleLockBadge } from '../../utils/pathLockView.js';
import { PathLockGlyph } from '../PathLockGlyph.js';
import { CmdBubbleSignalMarks, useCmdBubbleSignal } from './CmdBubbleSignals.js';
import { PluginBubbleBadgeSlot } from '../../plugins/host.js';
// §5.19 (G) — 로컬 버블 정체 판정은 패널과 **같은 함수**를 쓴다(두 화면이 어긋나지 않게).
import { localProviderOf, localModelLabelOf } from '../LocalModel/localModelEntry.js';
import { codexProviderOf, codexModelLabelOf } from '../Codex/codexModelEntry.js';
// §2.4 버블 타이포 오토핏 — 하단 블록 예약·요약·현(chord) 폭 계산은 전부 이 순수 모듈이 한다.
import { planBubbleText, BUBBLE_LINE_HEIGHT, type BubbleBottomLine, type BubbleCenterExtra } from './bubbleTextFit.js';
import { webFoldTitle } from './webFoldTitle.js';
// 클릭=선택 / 더블클릭=열기 를 가르는 상태기계는 캔버스 **공용 한 벌**이다 — 이 버블이 그 기준이고,
// 앱·캡처·스펙·랩·선반·플레이·메모 버블이 같은 것을 쓴다(따로 두면 손버릇이 갈린다).
import { SELECT_DEFER_MS, useBubbleSelectGesture } from './bubbleSelectGesture.js';
// §6 — 고른 묶음은 캔버스 한 칸(React Flow `selected`)이다. 클릭이 그 칸을 바꾸는 손잡이.
import { useCanvasNodeSelection } from './useCanvasNodeSelection.js';
// §5.5 #17-50 — 캔버스 밖 판(IDE 세션 버블 지도)이 이 버블을 빌려 그리면 손짓은 그 판에 알린다.
import { BUBBLE_HOST_RING, useBubbleHost } from './bubbleHost.js';
import { shouldDismissOnSelect } from './agentDismiss.js';
// §5.4 #31 — Ctrl/Cmd 를 쥔 채 에이전트를 잡으면 그 무리만 남고 나머지는 뒤로 물러난다.
import { useLinkRole, useLinkFocusStore, promoteLinkGrab, releaseLinkGrab } from '../../stores/linkFocus.js';
import { useWebOpenTargetStore } from '../../stores/webOpenTarget.js';
import { linkFocusNodeStyle } from './linkedBubbles.js';
import { BRAND_ICON_PATHS } from './brandIconPaths.js';
import { SunCorona } from './SunCorona.js';
import { BubbleStatusEffects } from './BubbleStatusEffects.js';
import { bubbleAgentStyle, bubbleStatusRingClass } from './bubbleStatus.js';
import { resolveBubbleSkin } from '@vibisual/shared';
import { isRecentUseBubble, recentUseFocus, recentUseRingStrength } from '@vibisual/shared';
import { DARK_THEME_LOCK } from '../../theme/themeLock.js';
import { bubbleSurface } from './bubbleSurface.js';
import { BubbleSurfaceDetail } from './BubbleSurfaceDetail.js';
import { BubbleHiddenIndicator } from './BubbleHiddenIndicator.js';
// §5.1 #2-1 — 파일 얼굴(미디어 렌즈 · 종류 글리프 · 원 아래 이름) · 작업물 별자리(중심 궤도 · 위성 툴팁).
import { getInternalApp } from '../../apps/registry.js';
import { faceSourcePath, fileFaceOf, fileFaceOpensInApp, fileFacePaneKind, fileFaceVersion } from '../../utils/fileFaceView.js';
import { PANE_KIND_TEXT } from '../IDE/paneKinds.js';
import type { ConstellationTag } from '../../utils/constellationView.js';
import { useFileFaceThumbnail } from './useFileFaceThumbnail.js';
import { FileFaceLens } from './FileFaceLens.js';
import { FileFaceRim } from './FileFaceRim.js';
import { BUNDLE_GLYPH_PATH } from './bundleGlyph.js';
import { FileFamilyGlyph } from './fileFaceGlyphs.js';
import { WorktreeGlyph } from './WorktreeGlyph.js';
import type { AppWorkFoldedBadge } from './appWorkFold.js';
import { CommandAppIcon } from '../CommandAppIcon.js';
import { requestQuiet } from '../../utils/apiRequest.js';

type BubbleNodeData = BubbleData & Record<string, unknown>;

interface BubbleNodeComponentProps {
  data: BubbleNodeData;
  id: string;
  [key: string]: unknown;
}

// ─── 아이콘 SVG paths — config의 icon 필드로 선택 ───

type BubbleIconKind = BubbleStyleConfig['icon'] | 'claude' | 'codex';

/** 워크트리는 두 색 그림이라 획 하나짜리 표에 들지 않는다(`WorktreeGlyph`). */
const ICON_PATHS: Record<Exclude<BubbleIconKind, 'worktree'>, { viewBox: string; d: string; fill: boolean }> = {
  codex: {
    viewBox: '0 0 24 24',
    d: BRAND_ICON_PATHS.codex,
    fill: true,
  },
  claude: {
    viewBox: '0 0 24 24',
    d: BRAND_ICON_PATHS.claude,
    fill: true,
  },
  agent: {
    viewBox: '0 0 24 24',
    d: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6ZM12 2v4m0 12v4M2 12h4m12 0h4',
    fill: false,
  },
  folder: {
    viewBox: '0 0 24 24',
    d: 'M3 7v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-6l-2-2H5a2 2 0 0 0-2 2z',
    fill: true,
  },
  file: {
    viewBox: '0 0 24 24',
    d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8l-6-6zM14 2v6h6',
    fill: true,
  },
  terminal: {
    viewBox: '0 0 24 24',
    d: 'M4 17l6-5-6-5m8 10h8',
    fill: false,
  },
  root: {
    viewBox: '0 0 24 24',
    d: 'M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9z M9 22V12h6v10',
    fill: true,
  },
  ghost: {
    viewBox: '0 0 24 24',
    d: 'M12 2C6.48 2 2 6.48 2 12v8c0 1.1.9 2 2 2h1.5c.83 0 1.5-.67 1.5-1.5S6.33 19 7.5 19s1.5.67 1.5 1.5S9.83 22 11 22h2c1.17 0 1.5-.67 1.5-1.5S15.17 19 16.5 19s1.5.67 1.5 1.5.67 1.5 1.5 1.5H22c1.1 0 2-.9 2-2v-8c0-5.52-4.48-10-10-10z M9 14a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z M15 14a1.5 1.5 0 1 1 0-3 1.5 1.5 0 0 1 0 3z',
    fill: true,
  },
  iframe: {
    viewBox: '0 0 24 24',
    d: 'M12 2C6.477 2 2 6.477 2 12s4.477 10 10 10 10-4.477 10-10S17.523 2 12 2zM4 12c0-.93.16-1.82.46-2.65L8 12.83V14a2 2 0 0 0 2 2v3.73A8.01 8.01 0 0 1 4 12zm14.54 3.35A2 2 0 0 0 17 14h-1v-3a1 1 0 0 0-1-1H9V8h2a1 1 0 0 0 1-1V5.08A7.97 7.97 0 0 1 20 12c0 1.2-.27 2.34-.74 3.35z',
    fill: true,
  },
  pipeline: {
    viewBox: '0 0 24 24',
    d: 'M7 12a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 7a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 23a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM10 10.5l4-3M10 13.5l4 3',
    fill: false,
  },
  back: {
    viewBox: '0 0 24 24',
    d: 'M15 18l-6-6 6-6',
    fill: false,
  },
  // §5.3 #28 — 콘티(스토리보드) 4칸 격자 아이콘.
  conti: {
    viewBox: '0 0 24 24',
    d: 'M3 4h7v7H3zM14 4h7v7h-7zM3 13h7v7H3zM14 13h7v7h-7z',
    fill: false,
  },
  // Auto Agent (메타 에이전트) — 별 + 작은 회전 점 (병행 작업 stub)
  auto: {
    viewBox: '0 0 24 24',
    d: 'M12 2l1.5 4.5L18 8l-4.5 1.5L12 14l-1.5-4.5L6 8l4.5-1.5L12 2z M19 16l.7 1.8L21.5 19l-1.8.7L19 22l-.7-1.8L16.5 19l1.8-.7L19 16z',
    fill: false,
  },
  // §5.10 — 커스텀 에이전트 휴지통 버블(trash-2)
  trash: {
    viewBox: '0 0 24 24',
    d: 'M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2m3 0v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6m5 5v6m4-6v6',
    fill: false,
  },
  // §5.15 — 스펙 보드. 체크가 든 문서(요구사항 + 수용 기준).
  spec: {
    viewBox: '0 0 24 24',
    d: 'M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M8.5 13.5l1.5 1.5 3-3M8.5 18h7',
    fill: false,
  },
  // §5.18 — 에이전트 랩. 플라스크(같은 과제를 여러 벌 태워 비교한다).
  lab: {
    viewBox: '0 0 24 24',
    d: 'M10 2v6.5L4.8 17.4A2 2 0 0 0 6.5 20.5h11a2 2 0 0 0 1.7-3.1L14 8.5V2M9 2h6M7.5 14h9',
    fill: false,
  },
  // §5.20 — 스크립트 선반. 칸이 나뉜 선반 옆모습.
  shelf: {
    viewBox: '0 0 24 24',
    d: 'M3 4h18M3 12h18M3 20h18M6 4v8M18 12v8',
    fill: false,
  },
  // §5.13 — 영상 문서. 재생 삼각형이 든 화면.
  video: {
    viewBox: '0 0 24 24',
    d: 'M2 6a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V6zm8 3 5 3-5 3V9z',
    fill: false,
  },
  // §5.23 — 도메인 버블. 경선·위선이 그려진 지구(lucide `globe`).
  globe: {
    viewBox: '0 0 24 24',
    d: 'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20zM2 12h20M12 2a15.3 15.3 0 0 1 4 10 15.3 15.3 0 0 1-4 10 15.3 15.3 0 0 1-4-10 15.3 15.3 0 0 1 4-10z',
    fill: false,
  },
  // §5.1 #2-1 (B) — 묶음 버블은 `BundleNode` 가 그리지만, 아이콘 표는 종류마다 한 칸이라 같은 획을 둔다.
  bundle: {
    viewBox: '0 0 24 24',
    d: BUNDLE_GLYPH_PATH,
    fill: false,
  },
};

/** claude·codex 는 우리가 그린 lucide 톤 글리프가 아니라 **브랜드 로고**다(속이 꽉 찬 그림). */
function isBrandIcon(icon: BubbleIconKind): boolean {
  return icon === 'claude' || icon === 'codex';
}

/** 브랜드 로고는 채운 그림이라 선 아이콘보다 무겁다 — 크기 0.74 배, 농도는 선 아이콘 채움(0.3)과 라벨 사이. 윤곽선 ❌(얇은 갈래가 뭉개진다). */
const BRAND_ICON_SCALE = 0.74;
const BRAND_ICON_FILL_OPACITY = 0.55;

/** §5.7 #26 (B) — 대기 중 지름(70px)에서 기본 크기는 15px 라 칸 안이 뭉개진다. 하단 줄이 없는 버블이라 자리가 남는다. */
const WORKTREE_ICON_SCALE = 1.5;

/** §5.5 #17-50 — IDE 세션 버블 지도도 이 글리프를 쓴다(같은 종류 = 같은 획). */
export function BubbleIcon({ icon, px }: { icon: BubbleIconKind; px?: number }): React.JSX.Element {
  const s = px ?? 20;
  if (icon === 'worktree') return <WorktreeGlyph px={s} accent={BUBBLE_STYLES.worktree.glow} className="text-white" />;
  const cfg = ICON_PATHS[icon];
  if (isBrandIcon(icon)) {
    return (
      <svg width={s} height={s} viewBox={cfg.viewBox} fill="white" fillOpacity={BRAND_ICON_FILL_OPACITY} fillRule="evenodd" aria-hidden="true" className="shrink-0">
        <path d={cfg.d} />
      </svg>
    );
  }
  return (
    <svg width={s} height={s} viewBox={cfg.viewBox} fill={cfg.fill ? 'white' : 'none'} fillOpacity={cfg.fill ? 0.3 : undefined} stroke="white" strokeWidth={cfg.fill ? 1.5 : 2}>
      <path d={cfg.d} />
    </svg>
  );
}

// ─── 컨텍스트 표시 유틸 ───

function formatTokenCount(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(tokens % 1_000_000 === 0 ? 0 : 1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}K`;
  return String(tokens);
}

function formatModelName(model: string): string {
  // "claude-opus-4-6" → "opus-4-6", "claude-sonnet-4-5-20250414" → "sonnet-4-5"
  return model
    .replace(/^claude-/, '')
    .replace(/-\d{8}$/, '');
}

// ─── 물결 채움 SVG — 컨텍스트 비율로 높이 결정 ───

// (§5.7 #26 에서 `indeterminate` 모드 제거 — 수위가 위아래로 진동하던 "작업 중" 물결은 워크트리
//  생성 연출 전용이었고, 그 연출 자체가 폐기됐다. 여기 남은 물결은 **실측 컨텍스트 비율**뿐이다.)
function WaveFill({ ratio, color, opacity }: { ratio: number; color: string; opacity: number }): React.JSX.Element {
  // ratio 0~1 → 물 높이 (0 = 바닥, 1 = 꼭대기)
  const clamped = Math.max(0, Math.min(1, ratio));
  // SVG viewBox 100x100, 물결 y위치: 100(빈) → 0(가득)
  const baseY = 100 - clamped * 100;

  return (
    <svg
      className="pointer-events-none absolute inset-0 h-full w-full"
      viewBox="0 0 100 100"
      preserveAspectRatio="none"
      style={{ opacity }}
    >
      <defs>
        <clipPath id="wave-clip">
          <circle cx="50" cy="50" r="49" />
        </clipPath>
      </defs>
      <g clipPath="url(#wave-clip)">
        {/* 뒤쪽 물결 (느린 반투명) */}
        <path opacity={0.3} fill={color}>
          <animate
            attributeName="d"
            dur="4s"
            repeatCount="indefinite"
            values={`
              M0 ${baseY + 4} Q15 ${baseY - 3} 30 ${baseY + 4} T60 ${baseY + 4} T90 ${baseY + 4} T120 ${baseY + 4} V100 H0 Z;
              M0 ${baseY - 2} Q15 ${baseY + 5} 30 ${baseY - 2} T60 ${baseY - 2} T90 ${baseY - 2} T120 ${baseY - 2} V100 H0 Z;
              M0 ${baseY + 4} Q15 ${baseY - 3} 30 ${baseY + 4} T60 ${baseY + 4} T90 ${baseY + 4} T120 ${baseY + 4} V100 H0 Z
            `}
          />
        </path>
        {/* 앞쪽 물결 (메인) */}
        <path opacity={0.45} fill={color}>
          <animate
            attributeName="d"
            dur="3s"
            repeatCount="indefinite"
            values={`
              M0 ${baseY + 2} Q12 ${baseY - 4} 25 ${baseY + 2} T50 ${baseY + 2} T75 ${baseY + 2} T100 ${baseY + 2} V100 H0 Z;
              M0 ${baseY - 3} Q12 ${baseY + 4} 25 ${baseY - 3} T50 ${baseY - 3} T75 ${baseY - 3} T100 ${baseY - 3} V100 H0 Z;
              M0 ${baseY + 2} Q12 ${baseY - 4} 25 ${baseY + 2} T50 ${baseY + 2} T75 ${baseY + 2} T100 ${baseY + 2} V100 H0 Z
            `}
          />
        </path>
      </g>
    </svg>
  );
}

/** 툴팁 줄바꿈(여러 줄 `title`). */
const LINE_BREAK = '\n';

// ─── 핸들 스타일 (중심 1개 — CurvedEdge가 원 둘레 계산) ───

const HANDLE_STYLE: React.CSSProperties = {
  left: '50%',
  top: '50%',
  opacity: 0,
  width: 1,
  height: 1,
  minWidth: 0,
  minHeight: 0,
  border: 'none',
  background: 'transparent',
  pointerEvents: 'none',
};

// 테두리 근접 판정 — 반지름 비율을 기본으로 하되 화면px 상/하한으로 클램프
// - 줌아웃(버블 작음): MIN으로 중심 클릭 영역 확보
// - 줌인(버블 큼): MAX로 테두리 띠가 과하게 두꺼워지지 않도록 제한
const BORDER_HIT_RATIO = 0.22;
const BORDER_HIT_MIN = 5;
const BORDER_HIT_MAX = 20;
/** 테두리 하이라이트 반응까지 머물러야 하는 시간 (ms) — 스쳐 지나갈 때 깜빡임 방지 */
const BORDER_HOVER_DELAY_MS = 300;
/** 선택 하이라이트 퇴장 페이드 길이 (ms) — 언마운트 타이밍도 이 값 */
const SELECT_FADE_MS = 240;
/** 등장 페이드는 ~30% 빠르게 (반응성) */
const SELECT_FADE_IN_MS = 170;

/** §5.10 — 우측 더블클릭(기억 내부 진입) 판정 창(ms). 우클릭 컨텍스트 메뉴와 겹치지 않게. */
const RIGHT_DBLCLICK_MS = 350;
/**
 * §5.23 접어 보기 — 접힌 웹 버블이 칩으로 적는 호스트 수(최근 순). 총수는 바로 윗줄이 말하고
 * 전부는 칩 줄 툴팁에 남으므로, 작은 원 안에서는 최근 몇 곳만 읽히면 된다.
 */
const WEB_FOLD_CHIP_MAX = 3;

/** §5.10 — 이 버블의 우측 더블클릭 대상(null = 대상 아님). 휴지통 하나뿐이고 뜻은 "안으로 들어간다". */
type RightDblTarget = { kind: 'trash' };
function interiorTargetFor(data: BubbleData): RightDblTarget | null {
  if (data.id === '__trash__') return { kind: 'trash' };
  return null;
}

// ─── 컴포넌트 ───

/** 폴더 안 `Root→` 가 가리키는 폴더 — 실제 폴더 안이면 그 폴더, §5.1 #2-3 프로젝트 폴더 안이면 그 버블. */
function homeFolderIdOf(state: { currentFolderId: string | null; interiorView: { readonly kind: string } | null }): string | null {
  return state.currentFolderId ?? (state.interiorView?.kind === 'projectFolder' ? PROJECT_FOLDER_NODE_ID : null);
}

export const BubbleNode = memo(function BubbleNode({
  data,
  id: nodeId,
  ...rest
}: BubbleNodeComponentProps): React.JSX.Element {
  const { t } = useTranslation();
  // React Flow v12: positionAbsoluteX/Y로 전달
  const xPos = (rest['positionAbsoluteX'] ?? rest['xPos']) as number | undefined;
  const yPos = (rest['positionAbsoluteY'] ?? rest['yPos']) as number | undefined;
  // §2.2 — Hook 에이전트는 Custom/CMD 와 같은 파랑 계열의 어두운 톤(`HOOK_AGENT_STYLE`)으로 명도만 가른다(bubbleType 은 'agent').
  const isHookAgent = data.bubbleType === 'agent' && !data.customCreated;
  const baseStyle = isHookAgent ? HOOK_AGENT_STYLE : BUBBLE_STYLES[data.bubbleType];
  /** §5.1 #2-1 (A) — 파일의 얼굴(종류·굽는 앱·색). 경로가 같으면 같은 객체라 미리보기가 흔들리지 않는다. 미디어는 원 안이 렌즈. */
  const face = useMemo(
    () => fileFaceOf(data),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [data.bubbleType, data.absolutePath, data.path, data.label],
  );
  const isMediaFace = face !== null && face.media;
  /** §5.1 #2-1 (B) — 별자리: 중심이면 위성 수, 위성이면 이유 꼬리표(둘 다 화면이 단 표시 전용 값). */
  const constellationTag = (data as Record<string, unknown>)['_constellation'] as ConstellationTag | undefined;
  // 에이전트 커스텀 색상 — AgentConfig.color가 있으면 기본 스타일 오버라이드
  const customColor = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.color : undefined);
  const skin = useGraphStore((s) => resolveBubbleSkin(s.bubbleAppearancePending?.bubbleSkin ?? s.userDefaults?.appearance?.bubbleSkin));
  // §4 — CMD(인터랙티브 터미널) 에이전트면 'CMD' 배지로 구분.
  const isCmdAgent = useGraphStore((s) => data.bubbleType === 'agent' && s.agentConfigs[data.id]?.executionMode === 'interactive-terminal');
  const cmdSignal = useCmdBubbleSignal(data.id, isCmdAgent);
  // §2.4 — idle 하단은 설정 모델명. §5.25 (J) — 모델 칸 + 엔진 축 둘을 본다(아니면 코덱스 버블이 `opus` 라 한다).
  // 원시값으로 집는다 — 객체를 새로 돌려주면 매번 리렌더된다.
  const configModel = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.model : undefined);
  const configProviderKind = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.provider?.kind : undefined);
  const configProviderModelId = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.provider?.modelId : undefined);
  const configProviderModelName = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.provider?.modelName : undefined);
  // §5.25 (B-1) — CMD 버블은 셸에 채울 CLI 가 모델 줄의 주어다(Codex CMD 아래에 `opus` 가 뜨지 않게).
  //   판정은 `agentModelLabelOf` 가 하므로 여기서는 CMD 일 때만 그 두 칸을 실어 보낸다.
  const configCliKind = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id]?.cliKind : undefined);
  const idleModelConfig = useMemo(() => {
    const cmd = isCmdAgent ? { executionMode: 'interactive-terminal', cliKind: configCliKind } : {};
    return configProviderKind
      ? { model: configModel, provider: { kind: configProviderKind, modelId: configProviderModelId ?? '', modelName: configProviderModelName }, ...cmd }
      : { model: configModel, ...cmd };
  }, [configModel, configProviderKind, configProviderModelId, configProviderModelName, isCmdAgent, configCliKind]);
  // 클로드가 아닌 CLI 를 채우는 CMD 는 훅이 모델을 알려 주지 않는다 — 활동 중에도 CLI 이름을 적는다.
  const cmdCliModelLabel = isCmdAgent && !resolveCmdCliKind(configCliKind).managed
    ? agentModelLabelOf({ executionMode: 'interactive-terminal', cliKind: configCliKind })
    : null;
  /** §5.19 (G) — All Model 버블의 정체. 있으면 모델·문맥·토큰 줄은 이 프로바이더에서(`config.model` 은 로컬 턴이 안 읽는다). */
  const localProvider = useGraphStore((s) => (data.bubbleType === 'agent' ? localProviderOf(s.agentConfigs[data.id]) : null));
  /** §5.25 (J) — 코덱스 버블의 정체(`config.model` 은 코덱스 턴이 안 읽는다). 문맥 상한은 없다 — 코덱스는 쓴 양만 준다(지어내면 물결이 거짓 비율로 찬다). */
  const codexProvider = useGraphStore((s) => (data.bubbleType === 'agent' ? codexProviderOf(s.agentConfigs[data.id]) : null));
  const isCodexAgent = codexProvider !== null;
  // §5.11 — 플러그인 배지 슬롯에 넘길 읽기 전용 설정. 에이전트 버블이 아니면 undefined(슬롯이 빈다).
  const pluginAgentConfig = useGraphStore((s) => data.bubbleType === 'agent' ? s.agentConfigs[data.id] : undefined);
  /**
   * §5.15 — 스펙에서 나온 작업 카드의 스펙이 그 뒤 바뀌었으면 스펙 제목(아니면 null). `bodyRevision` vs `generatedRevision` 비교뿐(자동 재생성 ❌).
   * 원시값이라 바뀔 때만 리렌더.
   */
  const specStaleTitle = useGraphStore((s) => (
    data.bubbleType === 'agent' ? selectSpecStaleTitle(s, data.id) : null
  ));
  /**
   * §5.3 #12-3 — 자물쇠 표식. 자물쇠 목록이 바뀔 때만 다시 재고 같은 목록이면 같은 결과 객체를 돌려주므로
   * (`bubbleLockBadge` 캐시) 스냅샷이 흘러도 이 버블은 깨지 않는다.
   */
  const lockBadge = useGraphStore((s) => bubbleLockBadge(s.pathLocks, data));
  /*
   * §5.1 #3-4 (A) — 이 에이전트가 **받는 이를 모르는 세션**으로 보낸 살아 있는 메시지 수(선을 그을 끝이 없어 배지로 말한다).
   * `live` 는 서버가 찍는다 — 여기서 시계를 보지 않는다(§3.1). 숫자 하나만 구독해 메시지가 와도 다른 버블은 다시 그리지 않는다.
   */
  const externalMessageCount = useGraphStore((s) => (data.bubbleType === 'agent'
    ? s.sessionMessages.filter((l) => l.live === true && !l.toAgentId && l.fromAgentId === data.id).length
    : 0));
  const externalMessageTo = useGraphStore((s) => (data.bubbleType === 'agent'
    ? s.sessionMessages.filter((l) => l.live === true && !l.toAgentId && l.fromAgentId === data.id).map((l) => l.to).join(', ')
    : ''));
  // §5.10 — 휴지통 배지: 현재 프로젝트의 trashed 에이전트 수.
  //   store.agents 는 전 프로젝트 합본이라 여기서 세면 다른 프로젝트의 휴지통까지 합산된다(§3.5 프로젝트
  //   독립성 위반). 개수는 BubbleMap 이 프로젝트 필터를 거쳐 data.activity 로 실어 보낸다.
  const trashedCount = data.bubbleType === 'trash' ? data.activity : 0;
  const isTrashBubble = data.bubbleType === 'trash';
  const inTrashView = useGraphStore((s) => s.interiorView?.kind === 'trash');
  // §5.24 — 히트맵 척도. 켜져 있고 이 버블이 "읽히는 것"일 때만 색·지름이 갈린다.
  const heat = useHeatScale();
  const heatOn = !!heat && isHeatBubbleType(data.bubbleType);
  // Thumbnails cover the entire interior. Heat mode uses the same glyph/label
  // face as other files so media participates in the same visible color scale.
  const showMediaFace = isMediaFace && !heatOn;
  const style = useMemo<BubbleStyleConfig>(() => {
    // 히트 재도색이 타입 색·사용자 지정 색보다 앞선다 — 모드를 켠 동안은 색이 "얼마나 읽혔나"를
    //   말하기 때문이다. 대상은 file/폴더/domain 넷뿐이고 에이전트는 애초에 대상이 아니라
    //   `AgentConfig.color` 오버라이드와 부딪히지 않는다.
    if (heatOn && heat) {
      const r = heatRatio(heatValueOf(data, heat.axis), heat);
      // 글로우는 한 단계 더 뜨겁게 — 본체와 같은 색이면 평평해 보인다.
      return { ...baseStyle, color: heatColor(r), glow: heatColor(r > 0 ? Math.min(1, r + 0.25) : 0) };
    }
    // §5.1 #2-1 (A) — 파일 얼굴의 색. 미디어는 굽는 앱의 색(앱 노드와 한 가족), 나머지 종류는 보라 계열 안의 명도.
    if (face !== null) return { ...baseStyle, color: face.color, glow: face.glow };
    // Provider identity stays visible even when the agent has a custom body color.
    return bubbleAgentStyle(baseStyle, isCodexAgent, customColor);
  }, [baseStyle, customColor, isCodexAgent, heatOn, heat, face,
    data.readCount, data.writeCount, data.externalRollupReadCount, data.externalRollupWriteCount]);
  /**
   * §5.24 — 히트 숫자 배지가 적을 값. **색·지름과 같은 `heatValueOf` 한 함수에서 나온다** —
   * §2.1 (A) 접합이 자손 합으로 뜨겁게 칠해졌는데 숫자만 자기 카운터(=0)를 적으면 한 버블이
   * 두 가지 말을 한다.
   */
  const heatBadge = useMemo(() => {
    if (!heatOn || !heat) return null;
    const value = heatValueOf(data, heat.axis);
    return {
      value,
      axis: heat.axis,
      label: formatHeatCount(value),
      ring: heatColor(heatRatio(value, heat)),
    };
  }, [heatOn, heat,
    data.readCount, data.writeCount, data.externalRollupReadCount, data.externalRollupWriteCount]);
  const localRange = (data as Record<string, unknown>)['_localRange'] as { min: number; max: number } | undefined;
  const globalRange = useGraphStore((s) => s.fileSizeRange);
  const range = localRange ?? globalRange;
  // §5.1 #2-1 — 미디어 얼굴·별자리 중심의 지름 하한도 `calcBubbleSize` 가 읽는다(경로·위성 수가 바뀌면 다시 잰다). (B) 묶음 안은 `_usageRange` 로 잰다.
  const usageRange = (data as Record<string, unknown>)['_usageRange'];
  // §5.1 「앱 버블 지름」 — 명령 앱은 같은 화면의 앱끼리 견준 사용 횟수(`_appUsageRange`)로 잰다.
  const appUsageRange = (data as Record<string, unknown>)['_appUsageRange'];
  const size = useMemo(() => calcBubbleSize(data, range, heat), [data.activity, data.status, data.bubbleType, data.childCount, data.fileSize, data.readCount, data.writeCount, data.externalRollupReadCount, data.externalRollupWriteCount, data.absolutePath, data.path, range, heat, usageRange, appUsageRange, data.commandApp]); // eslint-disable-line react-hooks/exhaustive-deps
  // 단일 스케일 팩터 — 모든 텍스트/아이콘이 이 비율로 비례 축소/확대
  const ts = size / BUBBLE_TEXT_REF_SIZE;
  const isActive = data.status === 'active';
  const isCompleted = data.status === 'completed';
  // §4 — Notification 시각 신호(permission 대기만).
  const isAwaitingPermission = data.status === 'awaiting_permission';
  const isFolder = data.bubbleType === 'internal_folder' || data.bubbleType === 'external_folder';
  const isAgent = data.bubbleType === 'agent';
  const isGhost = data.bubbleType === 'ghost';
  const isIframe = data.bubbleType === 'iframe';
  const isRoot = data.bubbleType === 'root';
  // §5.5 #17-6 — 오버레이 위젯·남의 판(§5.5 #17-50 IDE 세션 지도)의 버블은 Task Edge 연결을 끈다(연결할 버블이 없다).
  // 남의 판엔 캔버스 묶음·숨김 표식도 없고, 고르기·우클릭은 그 판에 알린다(`bubbleHost.ts`).
  const host = useBubbleHost();
  const overlayMode = (data as Record<string, unknown>)['_overlayMode'] === true || host !== null;
  // §5.1 #3-5 — 최근 사용 링. 함께 쓴 버블은 가장 가까운 순위 하나로, 캔버스에서 에이전트를 고르면 그 에이전트의 순위만 본다.
  //   고른 것이 이 버블을 쓴 에이전트인지는 순위가 있는 버블만 묻는다(나머지 버블은 고를 때마다 다시 그리지 않는다).
  const recentUseManaged = isRecentUseBubble(data);
  const recentUseFocusId = useGraphStore((s) => (recentUseManaged && !overlayMode
    ? recentUseFocus(s.selectIntentId, data.recentUse, (id) => s.agents.some((a) => a.id === id))
    : null));
  const recentUseStrength = recentUseManaged ? recentUseRingStrength(data.recentUse, recentUseFocusId) : 0;
  const isBack = data.id === '__root_back__';
  // 더블클릭으로 동작이 있는 버블 — handleNodeDoubleClick(BubbleMap)과 1:1.
  // 이 버블들만 단일선택을 SELECT_DEFER_MS 만큼 늦춘다(나머지는 즉시 선택 유지).
  const isDoubleClickable =
    isAgent || isFolder || isIframe ||
    // §5.12 (A) — root 더블클릭 = 지휘통제실 창(desktop IPC 전용). 못 여는 환경에선 더블클릭 대상에서 빼 싱글 클릭이 늦지 않게.
    (isRoot && typeof window !== 'undefined' && !!window.api?.command) ||
    data.bubbleType === 'worktree' ||
    data.bubbleType === 'pipeline' ||
    data.bubbleType === 'conti' ||
    data.bubbleType === 'trash' ||
    // §5.23 「더블클릭」 — 웹 버블은 더블클릭이 마지막으로 읽은 주소를 연다(바깥 브라우저 · 옵션이면 앱 안 iframe 탭).
    data.bubbleType === 'domain' ||
    data.id.startsWith('sat-') ||
    // §5.1 #2-1 (A) — 미디어 얼굴은 더블클릭이 그 앱의 편집기를 연다(원 둘레에 선 직속 파일도).
    isMediaFace ||
    data.id === '__root_home__' ||
    data.id === '__pipeline_parent__';
  const isDespawning = !!(data as Record<string, unknown>)._despawning;

  /**
   * §5.4 #31 연결 무리 강조 — 이 버블이 지금 잡힌 무리에서 맡은 자리.
   *
   * 구독하는 것은 **판정 결과 한 글자**다(§9 "버블은 자기 것만 구독한다"). 무리 객체를 구독하면
   * 무리가 바뀔 때마다 화면의 모든 버블이 깨어난다.
   */
  const linkRole = useLinkRole(data.id);
  const linkPhase = useLinkFocusStore((s) => s.phase);
  /** Ctrl/Cmd 를 쥔 동안 테두리 연결 손짓(Task Edge)을 재운다 — 무리를 잡으려다 엣지가 그어지지 않게. */
  const linkModifierHeld = useLinkFocusStore((s) => s.modifierHeld);
  const linkVisual = useMemo(() => linkFocusNodeStyle(linkRole, linkPhase), [linkRole, linkPhase]);

  // 선택 링 — `selectIntentId`('sat-' 를 떼고 저장하므로 같게 비교). §9 — 판정 결과만 구독한다
  // (id 를 받으면 클릭마다 모든 버블이 다시 그려져 §5.4 #31 (K) 페이드 첫 프레임을 먹는다).
  const selectRingId = satelliteSourceNodeId(data.id);
  //   §5.5 #17-50 — 남의 판의 버블은 **그 판의 링만** 따른다. 가운데 에이전트처럼 캔버스와 같은 id 여도 캔버스에서 고른 것이
  //   여기 켜지지 않는다(구독도 하지 않는다 — 판의 링은 노드 데이터 표식이라 그 버블만 다시 그려진다).
  const canvasRing = useGraphStore((s) => host === null && s.selectIntentId !== null && s.selectIntentId === selectRingId);
  const showSelectRing = host !== null ? (data as Record<string, unknown>)[BUBBLE_HOST_RING] === true : canvasRing;
  /**
   * §6 — 고른 묶음(`selected`)에 든 버블. 보통 클릭은 묶음을 이 하나로, Ctrl/Cmd 는 넣고 뺀다(Shift·박스는 캔버스가 같은 칸에).
   * 오버레이 위젯은 못 고른다. 홈 버블(`__root_home__`)은 링 id 를 비운다.
   */
  const inGroup = rest['selected'] === true;
  const canvasSelection = useCanvasNodeSelection(
    overlayMode ? null : nodeId,
    data.id === '__root_home__' ? null : selectRingId,
  );

  // 등장/퇴장 모두 페이드. showSelectRing off 시 즉시 언마운트하지 않고
  // opacity 0 으로 트랜지션 후 SELECT_FADE_MS 뒤 언마운트.
  const [selectRender, setSelectRender] = useState(false);
  const [selectShown, setSelectShown] = useState(false);
  const selectHideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (showSelectRing) {
      if (selectHideTimer.current) { clearTimeout(selectHideTimer.current); selectHideTimer.current = null; }
      setSelectRender(true);
      // 더블 rAF — opacity:0 프레임이 실제로 페인트된 뒤에 1 로 올려야
      // 트랜지션이 걸린다(단일 rAF 면 같은 커밋에 합쳐져 즉시 등장).
      let raf2 = 0;
      const raf1 = requestAnimationFrame(() => {
        raf2 = requestAnimationFrame(() => setSelectShown(true));
      });
      return () => { cancelAnimationFrame(raf1); cancelAnimationFrame(raf2); };
    }
    setSelectShown(false); // opacity 1 → 0 페이드아웃
    selectHideTimer.current = setTimeout(() => {
      setSelectRender(false);
      selectHideTimer.current = null;
    }, SELECT_FADE_MS);
    return undefined;
  }, [showSelectRing]);
  useEffect(() => () => {
    if (selectHideTimer.current) clearTimeout(selectHideTimer.current);
  }, []);

  // 표시 sub: 지금 active → IDE 에서 고른 탭 → 서버 default. §5.3 #12-1 — 백단 작업 중 표시는 기존 동작중 이펙트 하나(서버가 `active` 로 둔다).
  // §9 — 자기 키만 구독한다(`s.subAgents` 맵 통째면 구조적 공유에도 맵이 새 참조라, 한 에이전트의 한 줄마다 모든 버블이 리렌더된다).
  const mySubAgents = useGraphStore((s) => s.subAgents[data.id]);
  // §5.5 #17-1 — 창이 여럿이므로 "IDE 의 활성 세션"이 아니라 **이 버블을 띄운 창의** 활성 세션을 본다.
  const ideActiveSessionId = useGraphStore((s) => selectIDEActiveSessionForAgent(s, data.id));
  const stickySelectedSubId = useGraphStore((s) => s.selectedSubByAgent[data.id]);
  // §2.4 (잠듦) — 서버가 유휴로 판정해 이 에이전트의 claude 자식 프로세스를 회수해 둔 상태.
  //   세션이 여럿이면 전부 잠들었을 때만 잠든 것이다(하나라도 자식을 들고 있으면 아니다).
  const isDormant = useMemo(
    () => isAgentDormant(isAgent ? mySubAgents : undefined),
    [isAgent, mySubAgents],
  );
  // §5.5 #17-9 ⑲ — 이 에이전트가 띄운 백단 셸 수(숫자 하나만 구독 — 목록 참조는 스냅샷마다 바뀐다).
  const backgroundShellCount = useGraphStore((s) => {
    if (!isAgent) return 0;
    let n = 0;
    for (const task of s.runningSubagentTasks[data.id] ?? []) if (isBackgroundShellTask(task)) n += 1;
    return n;
  });
  const effectiveSubOverride = useMemo(() => {
    if (!isAgent || !data.customCreated) return null;
    const subs = mySubAgents;
    if (!subs || subs.length === 0) return null;
    const activeSub = subs.find((s) => s.status === 'active');
    if (activeSub) return activeSub;
    // IDE 오버레이가 열려 있고 탭이 선택돼 있으면 그걸 우선 (실시간 클릭 반응)
    if (ideActiveSessionId) {
      const selected = subs.find((s) => s.id === ideActiveSessionId);
      if (selected) return selected;
    }
    // IDE 닫혀도 sticky 선택 유지
    if (stickySelectedSubId) {
      const selected = subs.find((s) => s.id === stickySelectedSubId);
      if (selected) return selected;
    }
    return null; // 서버 default 유지
  }, [isAgent, data.customCreated, mySubAgents, ideActiveSessionId, stickySelectedSubId]);

  // override 가 "있으면" 그 sub 기준으로만 일관되게 표기한다.
  // 부분 폴백(모델명만 override, 컨텍스트는 data.* 폴백)을 허용하면 라벨은 #16 인데 게이지는
  // 서버 default(최근 sub)가 그대로 남아 불일치가 발생한다 — 요구사항 위반.
  // `<synthetic>`(한도로 끊긴 턴)은 모델이 아니다 — 비우면 아래 설정 모델 줄로 떨어진다.
  const effectiveModelName = realModelName(effectiveSubOverride
    ? effectiveSubOverride.modelName
    : data.modelName);
  /** §5.19 (G) — 하단 모델 한 줄. 로컬 버블은 지금 문 모델 이름, 아직 안 골랐으면 `All Model` 만(긴 안내는 버블을 누르면 뜨는 설치 창 몫). */
  const localModelLabel = localModelLabelOf(localProvider, t('ide.overlay.localLabel', { defaultValue: 'All Model' }));
  const codexModelLabel = codexModelLabelOf(codexProvider, t('ide.overlay.codexLabel', { defaultValue: 'Codex' }));
  /** 클로드 별칭만 접는다(`claude-` 접두·날짜 꼬리) — 로컬 파일명은 그 규칙의 대상이 아니다. */
  const modelLineText = localModelLabel ?? codexModelLabel ?? cmdCliModelLabel ?? (effectiveModelName ? formatModelName(effectiveModelName) : '');
  /** §5.25 (J) — 첫 턴 전 모델 한 줄은 설정에서(실측 `data.modelName` 이 없다). `config.model` 은 클로드 전용이라 엔진을 본다 — `agentModelLabelOf` 한 곳. */
  const idleModelText = useMemo(() => {
    const label = agentModelLabelOf(idleModelConfig, {
      codex: t('ide.overlay.codexLabel', { defaultValue: 'Codex' }),
      local: t('ide.overlay.localLabel', { defaultValue: 'All Model' }),
    });
    if (!label) return '';
    // 접기는 클로드 별칭에만 쓴다 — 로컬 파일명·코덱스 slug·CMD 의 CLI 이름은 그 규칙의 대상이 아니다.
    return 'provider' in idleModelConfig || cmdCliModelLabel ? label : formatModelName(label);
  }, [idleModelConfig, cmdCliModelLabel, t]);
  // 로컬 문맥은 엔진이 왕복마다 돌려준 값이다(클로드 세션의 contextUsed/Max 는 로컬에 없다). 물결과 숫자가 같은 출처를 봐야 어긋나지 않는다.
  const effectiveContextUsed = localProvider
    ? localProvider.contextUsed
    : codexProvider ? (effectiveSubOverride ? effectiveSubOverride.contextUsed : data.contextUsed ?? codexProvider.contextUsed)
    : effectiveSubOverride ? effectiveSubOverride.contextUsed : data.contextUsed;
  const effectiveContextMax = localProvider
    ? localProvider.contextLimit
    // Codex rollout supplies the actual session window, including CLI configuration.
    : codexProvider ? (effectiveSubOverride ? effectiveSubOverride.contextMax : data.contextMax ?? codexProvider.contextLimit)
    : effectiveSubOverride ? effectiveSubOverride.contextMax : data.contextMax;
  const contextRatio = isAgent && effectiveContextMax ? (effectiveContextUsed ?? 0) / effectiveContextMax : 0;

  // §5.7 #26 — 워크트리 생성 연출은 폐기됐다. 남은 표식은 **실패** 하나뿐이다.
  const isCreatingError = data.creatingStatus === 'error';

  // 범용 disappearing fade: disappearStartedAt ~ disappearAt 사이에서 opacity 1→0.15
  const isDisappearing = data.status === 'disappearing';
  const disappearOpacity = useMemo(() => {
    if (!isDisappearing || !data.disappearStartedAt || !data.disappearAt) return 1;
    const total = data.disappearAt - data.disappearStartedAt;
    if (total <= 0) return 0.15;
    const elapsed = Date.now() - data.disappearStartedAt;
    const ratio = Math.max(0, 1 - elapsed / total);
    return Math.max(0.15, ratio * 0.85 + 0.15); // 0.15 ~ 1.0 범위
  }, [isDisappearing, data.disappearStartedAt, data.disappearAt]);

  /** §5.4 #31 — 무리 강조가 **곱해질** 원래 투명도(사라지는 중 / 죽은 프리뷰). 없으면 불투명. */
  const baseOpacity: number | undefined = isDisappearing
    ? disappearOpacity
    : isIframe && data.iframeAlive === false
      ? 0.35
      : undefined;

  const ringClass = bubbleStatusRingClass(data.status, style);

  // 마운트 시 스폰 애니메이션
  const [spawning, setSpawning] = useState(true);
  useEffect(() => {
    const t = setTimeout(() => setSpawning(false), 300);
    return () => clearTimeout(t);
  }, []);

  // 더블클릭 — 열림 애니메이션 (선택과 분리된 순수 시각 효과).
  // 핸들러 자체는 선택 제스처(`gesture`)가 만들어진 뒤에 정의된다 — 아래 `handleDoubleClick`.
  const [opening, setOpening] = useState(false);
  const openTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // 에이전트 테두리 근접 감지 — 마우스가 테두리 근처면 두꺼워짐
  const [nearBorder, setNearBorder] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);

  /** 마우스가 원 테두리 근처인지 판정 — zoom으로 버블이 작아져도 중심 영역 보장 */
  const isOnBorder = useCallback((e: { clientX: number; clientY: number }): boolean => {
    if (!wrapperRef.current) return false;
    const rect = wrapperRef.current.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const dx = e.clientX - cx;
    const dy = e.clientY - cy;
    const dist = Math.sqrt(dx * dx + dy * dy);
    const radius = rect.width / 2;
    const threshold = Math.min(BORDER_HIT_MAX, Math.max(BORDER_HIT_MIN, radius * BORDER_HIT_RATIO));
    return Math.abs(dist - radius) < threshold;
  }, []);

  // 테두리 위에 머무르는 시간 측정 — 300ms 유지 시에만 하이라이트
  const hoverTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const clearHoverTimer = useCallback(() => {
    if (hoverTimer.current) { clearTimeout(hoverTimer.current); hoverTimer.current = null; }
  }, []);
  useEffect(() => () => clearHoverTimer(), [clearHoverTimer]);

  const handleMouseMove = useCallback((e: React.MouseEvent) => {
    if (!isAgent || overlayMode) return;
    // §5.4 #31 — Ctrl/Cmd 를 쥐고 있는 동안은 무리 잡기가 테두리를 쓴다. 연결 손짓은 재운다.
    if (linkModifierHeld) {
      clearHoverTimer();
      setNearBorder((prev) => (prev ? false : prev));
      return;
    }
    if (isOnBorder(e)) {
      if (hoverTimer.current == null) {
        hoverTimer.current = setTimeout(() => {
          setNearBorder(true);
          hoverTimer.current = null;
        }, BORDER_HOVER_DELAY_MS);
      }
    } else {
      clearHoverTimer();
      setNearBorder((prev) => (prev ? false : prev));
    }
  }, [isAgent, overlayMode, isOnBorder, clearHoverTimer, linkModifierHeld]);
  const handleMouseLeave = useCallback(() => {
    clearHoverTimer();
    setNearBorder(false);
  }, [clearHoverTimer]);

  // 아래 `isConnectTarget` — 다른 커스텀 에이전트에서 연결 중일 때만(Task Edge 는 customCreated 끼리). §7.6 GitStatusCard — root 버블만(label = projectName).
  const gitDirty = useGraphStore((s) => isRoot ? (s.gitDirty[data.label] ?? false) : false);
  const gitRefreshing = useGraphStore((s) => isRoot ? (s.gitRefreshing[data.label] ?? false) : false);

  const isConnectTarget = useGraphStore((s) =>
    s.connectingFrom !== null
    && s.connectingFrom !== data.id
    && isAgent
    && data.customCreated === true,
  );

  const startTaskEdgeDrag = useGraphStore((s) => s.startTaskEdgeDrag);

  // 실제 단일선택 동작 (클릭 확정 후 즉시 또는 지연 실행).
  //   §6 — 고른 묶음도 이 버블 하나로 바꾼다. 패널과 같은 순간(더블클릭 보류가 끝난 뒤)이라, 창을 열려던
  //   더블클릭은 묶음을 건드리지 않는다.
  const performSelect = useCallback((): void => {
    // §5.5 #17-50 — 남의 판: 캔버스 선택·우측 패널·확인 dismiss 를 건드리지 않는다. 지도에서 가운데 에이전트를
    //   눌렀다고 캔버스의 그 에이전트가 확인 처리되어 버블이 걷히면 안 된다 — 고른 것은 그 판이 보여 준다.
    if (host) { host.select(nodeId); return; }
    canvasSelection.replace();
    if (data.id === '__root_home__') {
      const folderId = homeFolderIdOf(useGraphStore.getState());
      if (folderId) useGraphStore.getState().selectNode(folderId);
      return;
    }
    const rawId = data.id;
    const id = satelliteSourceNodeId(rawId);
    useGraphStore.getState().selectNode(id);

    // 확인 dismiss(§2.4) — 어느 상태가 대상인지는 `agentDismiss` 한 벌이 정한다.
    if (data.bubbleType === 'agent' && shouldDismissOnSelect(data.status)) {
      // 조용히 — 고르면 따라가는 "봤다" 표식이다. 못 보내면 완료 표시가 남아 다음에 고를 때 다시 보낸다.
      void requestQuiet('/api/dismiss-agent', 'POST', { agentId: data.id });
    }
  }, [data.id, data.bubbleType, data.status, canvasSelection, host, nodeId]);

  /**
   * 선택 제스처 — 캔버스 공용 상태기계(`bubbleSelectGesture`)의 기준: 움직임 없이 뗐을 때만, 더블클릭 버블은 {@link SELECT_DEFER_MS} 미룬다(링은 안 미룬다).
   * `ignore`: 커스텀 에이전트 테두리 누름(= Task Edge 드래그) · Back 버블. 우클릭은 고르지 않는다(§6) — 고르면 패널이 뜨고 끝난 에이전트가 dismiss(§2.4)된다.
   */
  const gesture = useBubbleSelectGesture({
    doubleClickable: isDoubleClickable,
    select: performSelect,
    // §6 — Ctrl/Cmd 클릭은 묶음에 넣고 뺀다(링·우측 패널 ❌). 오버레이 위젯에는 묶음이 없다.
    toggle: overlayMode ? undefined : canvasSelection.toggle,
    setIntent: (active) => {
      // §5.5 #17-50 — 남의 판의 링은 그 판이 든다(캔버스 링 한 칸을 건드리면 캔버스의 고른 것이 꺼진다).
      if (host) { host.intent(nodeId, active); return; }
      const store = useGraphStore.getState();
      if (!active) { store.setSelectIntent(null); return; }
      // selectNode/setSelectIntent 는 'sat-' 프리픽스를 떼고 저장 → 링 비교 규칙과 같은 모양으로.
      const intentId = data.id === '__root_home__'
        ? homeFolderIdOf(store)
        : (satelliteSourceNodeId(data.id));
      store.setSelectIntent(intentId);
    },
    ignore: (e) => {
      // §5.4 #31 — Ctrl/Cmd 쥔 에이전트 누름 = 무리 잡기: 미리보기를 확정으로 올리고(무리 계산은 hover 몫), 누름은 기록한다(끌면 동반 이동, 그냥 떼면 묶음 토글 — 링·패널 ❌).
      // `stopPropagation` ❌ — React Flow 드래그가 살아야 동반 이동이 된다. 테두리 판정보다 앞.
      if (isAgent && !overlayMode && linkModifierHeld) {
        promoteLinkGrab(data.id);
        return false;
      }
      // 커스텀 에이전트 테두리 클릭 → 연결 모드 진입 (노드 이동 차단).
      // Hook 에이전트/파이프라인/서브에이전트는 Task Edge 소스가 될 수 없다.
      if (isAgent && data.customCreated && !overlayMode && isOnBorder(e)) {
        e.stopPropagation?.();
        e.preventDefault?.();
        startTaskEdgeDrag(data.id, e.clientX, e.clientY);
        return true;
      }
      // Back 버블은 네비게이션 전용 — 선택 불가 (폴더 back + §5.10 기억 내부 back)
      return data.id === '__root_back__' || data.id === '__interior_back__';
    },
  });

  /** §5.4 #31 — 누르기만 했으면 확정(`grab`)을 미리보기로 되돌린다. 끌었으면 `pointerup` 이 안 올 수 있어 `onNodeDragStop` 도 같은 함수를 부른다(멱등). */
  const handlePointerUp = useCallback((e: React.PointerEvent) => {
    gesture.handlers.onPointerUp(e);
    releaseLinkGrab();
  }, [gesture]);

  // 더블클릭 — 열림 애니메이션. 첫 줄에서 보류 단일선택 + 1타 하이라이트를 함께 접는다.
  const handleDoubleClick = useCallback(() => {
    gesture.cancelPendingSelect();
    if (openTimer.current) clearTimeout(openTimer.current);
    setOpening(true);
    openTimer.current = setTimeout(() => { setOpening(false); openTimer.current = null; }, 500);
  }, [gesture]);

  // §5.10·§5.4 #34 — 우클릭 1회 = 메뉴, 2회 = 내부 진입. 대상 버블은 메뉴를 `RIGHT_DBLCLICK_MS` 미뤄 연다(2타가 오면 접는다), 아니면 즉시. 좌클릭 상태기계는 안 건드린다.
  const lastRightClickRef = useRef(0);
  const menuTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (menuTimerRef.current) clearTimeout(menuTimerRef.current); }, []);
  const handleContextMenu = useCallback((e: React.MouseEvent) => {
    // 노드 위 우클릭은 브라우저 기본 메뉴를 항상 억제(캔버스 생성 메뉴는 pane 우클릭 전용).
    e.preventDefault();
    // 좌표는 **지금** 뽑는다 — 미뤄서 여는 경로에서는 이벤트가 이미 지나간 뒤에 쓰이기 때문이다.
    const screenX = e.clientX;
    const screenY = e.clientY;
    // §5.5 #17-50 — 남의 판: 캔버스 버블 메뉴(지우기·잠그기)는 캔버스 노드의 것이다. 그 판에 알리고, 판을 품은 자리
    //   (IDE 대화 칸의 우클릭 메뉴)로도 올리지 않는다.
    if (host) { e.stopPropagation(); host.menu(nodeId, screenX, screenY); return; }
    const openMenu = (): void => {
      window.dispatchEvent(
        new CustomEvent<BubbleMenuRequest>(BUBBLE_MENU_EVENT, { detail: { nodeId, screenX, screenY } }),
      );
    };
    const target = interiorTargetFor(data);
    if (!target) { openMenu(); return; }
    const now = Date.now();
    if (now - lastRightClickRef.current <= RIGHT_DBLCLICK_MS) {
      lastRightClickRef.current = 0;
      // 2타가 왔다 — 미뤄 둔 메뉴는 열리지 않는다.
      if (menuTimerRef.current) { clearTimeout(menuTimerRef.current); menuTimerRef.current = null; }
      e.stopPropagation();
      // 직전 왼쪽 클릭이 걸어 둔 보류 단일선택·링이 남아 있으면 함께 접는다(우클릭 자체는 고르지 않는다).
      gesture.cancelPendingSelect();
      const store = useGraphStore.getState();
      store.setSelectIntent(null);
      // §5.10 — 남은 우더블클릭은 휴지통 진입 하나다(기억 피드는 폐기).
      store.enterInterior({ kind: 'trash' });
      return;
    }
    lastRightClickRef.current = now;
    if (menuTimerRef.current) clearTimeout(menuTimerRef.current);
    menuTimerRef.current = setTimeout(() => { menuTimerRef.current = null; openMenu(); }, RIGHT_DBLCLICK_MS);
  }, [data, gesture, nodeId, host]);

  // 모든 버블은 원형 (size = 지름)
  const bubbleWidth = size;
  const bubbleHeight = size;

  // 선택 코로나의 필터 id — 문서 안에서 유일해야 한다(SunCorona).
  const sunFilterId = `sun-${String(nodeId).replace(/[^\w-]/g, '')}`;

  /** §5.24 — 히트 배지는 원의 45° 림 위(사각 모서리면 허공에 뜬다). 버블이 44px 까지 작아지므로 하한을 둔다. */
  const heatBadgeSize = Math.max(17, Math.round(20 * ts));
  const heatBadgeFont = Math.max(11, Math.round(12 * ts));
  const heatBadgeInset = Math.max(0, Math.round((size / 2) * (1 - Math.SQRT1_2) - heatBadgeSize / 2));

  // 테두리 두께: 기본 2px → 근접 시 4px, 연결 타겟 시 4px + 색상 변경
  const borderWidth = nearBorder || isConnectTarget ? 4 : 2;
  const borderHighlight = isConnectTarget
    ? 'border-cyan-400 shadow-lg shadow-cyan-400/40'
    : nearBorder
      ? codexProvider
        ? 'border-violet-200 shadow-md shadow-violet-400/30'
        : 'border-blue-400 shadow-md shadow-blue-400/30'
      : '';
  const surface = bubbleSurface(skin, style.color, style.glow, data.status, { highlighted: !!borderHighlight, creatingError: isCreatingError, heatmap: heatOn });

  // §4 — 에이전트 종류 배지(All Model / CMD / Claude·Codex / 훅): 같은 자리·타이포, 색만 다르다. auto 버블 제외. 라벨은 영어 고정(i18n ❌).
  // §5.19 (G)·§5.25 (B) — 엔진대로 쓴다(`Custom` ❌ — 설정 창·IDE 와 다른 이름이 된다). All Model 본체는 무채색이라 배지는 밝게.
  const agentBadge = localProvider
    ? { text: 'All Model', cls: 'bg-slate-200/25 text-slate-50' }
    : codexProvider
      ? { text: 'Codex', cls: 'bg-violet-400/25 text-violet-100 ring-1 ring-inset ring-violet-300/40' }
      : isCmdAgent
        ? { text: 'CMD', cls: 'bg-teal-500/25 text-teal-100' }
        : isAgent && data.customCreated
          ? { text: 'Claude', cls: 'bg-indigo-500/25 text-indigo-100' }
          : isAgent
            ? { text: 'Claude', cls: 'bg-indigo-500/25 text-indigo-100' }
            : null;
  // Engine identity is the main badge; hook tracking is a smaller, separate line.
  const showHookLabel = isAgent && !data.customCreated && !isCmdAgent && !localProvider;

  /** §2.4 오토핏 ① — 하단 블록을 그릴 줄 목록으로 먼저 세운다. 예약 높이가 이 목록에서 나와 줄이 몇이든 중앙 열이 밟히지 않는다. */
  const bottomLines = useMemo<BubbleBottomLine[]>(() => {
    const px = (n: number, floor: number) => Math.max(floor, Math.round(n * ts));
    const lines: BubbleBottomLine[] = [];
    // 에이전트: 모델명 + 컨텍스트 + 상태 + 토큰 합산.
    // 버블 본체에는 세션 라벨(서브에이전트 이름)을 표시하지 않는다 — 자동 주제명(첫 프롬프트)이
    // 긴 문장이라 작은 버블에 노이즈가 된다. 어느 세션 컨텍스트인지는 IDE 탭에서 확인.
    if (isAgent && (localModelLabel ?? codexModelLabel ?? cmdCliModelLabel ?? effectiveModelName)) {
      // §5.19 (G) — 로컬 모델명은 파일명이라 길 수 있다. 원 밖으로 삐져나가는 대신 현(chord) 폭에
      //   맞춰 잘리고 전체 이름은 툴팁으로 남는다(클로드 별칭은 짧아 잘릴 일이 없다).
      lines.push({
        key: 'model',
        text: modelLineText,
        fontSize: px(9, 5),
        cls: 'font-semibold text-white/70',
        priority: 100,
        title: localModelLabel ?? undefined,
        summarize: 'middle',
      });
      if (effectiveContextMax || (codexModelLabel && effectiveContextUsed !== undefined)) {
        lines.push({
          key: 'context',
          text: `${formatTokenCount(effectiveContextUsed ?? 0)}/${effectiveContextMax ? formatTokenCount(effectiveContextMax) : '?'}`,
          fontSize: px(8, 5),
          cls: 'text-white/50',
          priority: 80,
          mergeGroup: 'status',
        });
      }
      // §2.4 (잠듦) — 자식 프로세스를 회수해 둔 세션. 새 모양 ❌, 기존 하단 타이포에 한 줄만.
      if (isDormant) {
        lines.push({
          key: 'dormant',
          text: t('common.bubble.dormant'),
          fontSize: px(8, 5),
          cls: 'text-white/40',
          priority: 60,
          mergeGroup: 'status',
        });
      }
      // §5.5 #17-9 ⑲ — 턴은 끝났는데 셸이 뒤에서 돈다. 잠듦과 같은 규약(새 모양 ❌). 버블이 도는 동안은 그 이펙트가 말한다.
      if (backgroundShellCount > 0 && !isActive) {
        lines.push({
          key: 'background',
          text: t('common.bubble.background', { count: backgroundShellCount }),
          fontSize: px(8, 5),
          cls: 'text-sky-300',
          priority: 70,
          mergeGroup: 'status',
        });
      }
      // §5.19 (G) — 로컬 버블은 모델명이 설정에서 곧장 오므로 아래 idle empty-state 분기를 타지
      //   않는다. 그 분기가 하던 "대기" 한 줄을 여기서 이어 받는다 — 정체를 바로잡으면서 상태를
      //   잃으면 사용자는 이 버블이 쉬는 중인지 죽은 것인지 구분할 수 없다.
      if ((localModelLabel || (codexModelLabel && effectiveContextUsed === undefined)) && !isDormant && !isActive && !isCreatingError) {
        lines.push({
          key: 'idle',
          text: t('common.bubble.idle'),
          fontSize: px(8, 5),
          cls: 'text-white/50',
          priority: 60,
          mergeGroup: 'status',
        });
      }
      // 누적 토큰 줄은 되살리지 마라 — 억 단위로 길어져 오토핏이 모델명·컨텍스트를 먼저 줄인다(값은 IDE 상태바·DetailPanel·`UsagePopup` 에 있다).
      return lines;
    }
    // §2.4 — 라이브 세션 전 idle 하단: 모델을 알면(커스텀) 모델명도, 아니면(훅) 상태 줄만.
    // §5.25 (J) — 엔진을 보고 적는다(`config.model` 그대로면 코덱스·로컬이 `opus` 로 뜬다).
    if (isAgent && !isActive && contextRatio === 0 && !isCreatingError) {
      if (idleModelText) {
        lines.push({
          key: 'model',
          text: idleModelText,
          fontSize: px(9, 5),
          cls: 'font-semibold text-white/70',
          priority: 100,
          summarize: 'middle',
        });
      }
      // §5.5 #17-9 ⑲ — 셸이 뒤에서 도는 버블에 "대기"는 사실이 아니다(잠듦과는 겹치지 않는다 — 셸이 있으면 회수하지 않는다).
      lines.push(backgroundShellCount > 0
        ? {
          key: 'state',
          text: t('common.bubble.background', { count: backgroundShellCount }),
          fontSize: px(8, 5),
          cls: 'text-sky-300',
          priority: 60,
        }
        : {
          key: 'state',
          text: t(isDormant ? 'common.bubble.dormant' : 'common.bubble.idle'),
          fontSize: px(8, 5),
          cls: 'text-white/50',
          priority: 60,
        });
      return lines;
    }
    // §5.23 접어 보기 — 접힌 웹 버블은 "몇 곳을 읽었나"와 "어디를"을 말한다. 라벨 문자열은 서버가
    //   가장 최근 호스트로 채워 두지만, 그 한 곳만 적으면 접혀 들어간 나머지가 화면에서 사라진다.
    const webFold = data.webFold;
    if (webFold && webFold.hosts.length > 0) {
      lines.push({
        key: 'webFoldHosts',
        // 화면의 낱말은 "도메인"이다 — 이 버블의 상한 창이 이미 "이 도메인의 최대 항목 수"라고 부른다.
        text: t('canvas.webFold.domainCount', { count: webFold.hosts.length }),
        fontSize: px(10, 6),
        cls: 'text-white/60',
        priority: 100,
      });
      lines.push({
        key: 'webFoldChips',
        text: webFold.hosts.slice(0, WEB_FOLD_CHIP_MAX).map((h) => h.host).join(' · '),
        fontSize: px(8, 5),
        cls: 'text-white/50',
        priority: 90,
        title: webFold.hosts.map((h) => h.host).join('\n'),
        summarize: 'middle',
      });
      return lines;
    }
    if (isFolder) {
      // §2.1 — 외부 폴더는 `satelliteFileCount`, 내부 폴더는 `childCount` 우선. 만진 파일 없는 접합 외부 폴더는 "0 files" 대신 하위 폴더 수(§2.1 #5).
      const satCount = data.satelliteFileCount ?? 0;
      const isExternalFolder = data.bubbleType === 'external_folder';
      // §2.1 (A) — 접합은 그 아래에서 실제로 만진 파일 수가 있으면 그것을 먼저 말한다(직속 자식 수는 아래 전체를 대표하지 못한다).
      const descFiles = data.externalDescendantFiles ?? 0;
      const descFolders = data.externalDescendantFolders ?? 0;
      const count = isExternalFolder
        ? (satCount > 0 ? satCount : (descFiles > 0 ? descFiles : (data.childCount ?? 0)))
        : (data.childCount ?? 0);
      lines.push({ key: 'files', text: t('common.bubble.files', { count }), fontSize: px(10, 6), cls: 'text-white/60', priority: 100 });
      if (isExternalFolder && descFolders > 0) {
        // "그 안에 몇 곳이 있나" — 접합이 자기 크기를 말하는 유일한 숫자.
        lines.push({
          key: 'extFolders',
          text: t('canvas.external.descendantFolders', { count: descFolders }),
          fontSize: px(8, 5),
          cls: 'text-white/45',
          priority: 80,
        });
      }
      if (isExternalFolder && (data.externalFoldedPlaces ?? 0) > 1) {
        // §2.1 (C) — 세션마다 새로 생기는 자리를 몇 곳 접었나("세션 4곳").
        lines.push({
          key: 'extFolded',
          text: t('canvas.external.foldedPlaces', { count: data.externalFoldedPlaces ?? 0 }),
          fontSize: px(8, 5),
          cls: 'text-white/40',
          priority: 60,
        });
      }
      const summaryChips = isExternalFolder ? data.externalSummaryChips : undefined;
      if (summaryChips && summaryChips.length > 0) {
        // "그 안에 **무엇이** 있나" — 경로만 적힌 접합이 아무 말도 하지 않던 자리를 메운다.
        lines.push({
          key: 'extChips',
          text: summaryChips.join(' · '),
          fontSize: px(8, 5),
          cls: 'text-white/50',
          priority: 90,
          summarize: 'middle',
        });
      }
      return lines;
    }
    if (isIframe) {
      lines.push({
        key: 'serverKind',
        text: data.serverKind === 'frontend' ? 'FE' : 'BE',
        fontSize: px(9, 5),
        cls: `rounded px-1 py-0.5 font-semibold ${data.serverKind === 'frontend' ? 'bg-sky-500/30 text-sky-300' : 'bg-amber-500/30 text-amber-300'}`,
        priority: 100,
        extraHeight: 4, // py-0.5 위아래
      });
      return lines;
    }
    return lines;
  }, [
    ts, isAgent, isFolder, isIframe, localModelLabel, codexModelLabel, cmdCliModelLabel, effectiveModelName, modelLineText,
    effectiveContextMax, effectiveContextUsed, isDormant, backgroundShellCount, isActive, isCreatingError,
    contextRatio, configModel, t,
    data.bubbleType, data.satelliteFileCount,
    data.childCount, data.serverKind,
    // §2.1 (A)(C) — 외부 폴더 요약. 값이 바뀌면 줄이 다시 서야 한다.
    data.externalDescendantFiles, data.externalDescendantFolders,
    data.externalFoldedPlaces, data.externalSummaryChips,
    // §5.23 접어 보기 — 속한 호스트가 늘고 줄면 개수·칩 줄이 다시 서야 한다.
    data.webFold,
  ]);

  /** 중앙 열에 라벨·배지 말고 더 얹히는 줄 — 예약 계산에 함께 들어가야 라벨이 잘리지 않는다. */
  const centerExtras = useMemo<BubbleCenterExtra[]>(() => {
    const extras: BubbleCenterExtra[] = [];
    if (showHookLabel) extras.push({ fontSize: Math.max(4, Math.round(6 * ts)) });
    if (data.lastTool && isActive && size >= 55) extras.push({ fontSize: Math.max(6, Math.round(11 * ts)) });
    if (isTrashBubble && trashedCount > 0) extras.push({ fontSize: Math.max(6, Math.round(9 * ts)) });
    return extras;
  }, [showHookLabel, data.lastTool, isActive, size, ts, isTrashBubble, trashedCount]);

  /** 하단 블록 바닥 여백 — 폴더만 종전 값(8·ts)을 그대로 지킨다(보이던 자리를 옮기지 않는다). */
  const bottomOffset = isFolder ? Math.max(4, Math.round(8 * ts)) : Math.max(3, Math.round(6 * ts));

  /** §2.1 (D) — 알려진 자리면 경로 대신 그 이름을 보인다(서버는 i18n 키만 보낸다). 번역이 없으면 원래 라벨 — 경로·열기 동작은 그대로. */
  const displayLabel = useMemo(() => {
    if (data.commandApp) return data.commandApp.name;
    if (data.bubbleType === 'back') return `← ${t('panel.videoStudio.palette.back')}`;
    // §5.1 #2-1 (F) ⑦ — 연속 번호 묶음의 대표 위성은 묶음 이름과 개수로 말한다(`frame_####.exr ×240`).
    const seqWork = constellationTag?.work;
    if (seqWork?.sequenceLabel) return `${seqWork.sequenceLabel} ×${seqWork.sequenceCount ?? 0}`;
    // §5.23 웹 버블 묶기 — 접힌 웹 버블의 제목은 호스트가 아니라 **무엇으로 묶었나**다(사이트·종류·그 밖의 웹·웹).
    //   어느 호스트들인지는 하단 줄이 말한다. 패널 머리와 같은 함수다(§7.22).
    if (data.webFold) return webFoldTitle(data.webFold, t);
    const placeKey = data.externalPlaceKey;
    if (!placeKey) return data.label;
    // 같은 이름의 자리가 여럿 생기는 곳(프로젝트별 기록 · 스킬)은 그 자리를 가르는 조각을 함께 넣는다 —
    //   이름만 넣으면 둘이 똑같아져 읽히게 만들려던 것이 오히려 구분을 지운다.
    const hint = externalPlaceHint(data.absolutePath ?? data.path, placeKey);
    const named = t(`canvas.externalPlace.${placeKey}`, { name: hint, defaultValue: '' });
    // 구분자를 못 뽑았으면 넘기는 구두점을 걷는다. 걷는 것은 **힌트가 빈 때뿐**이다 — 어떤 글자가
    //   구분자인지는 로케일마다 다른데(`·` · `–` · `：` …), 힌트가 있는 문장까지 걷으면 멀집한 끝글자를
    //   잘라 버린다. 남는 글자가 없으면 종전 라벨이 더 정확하다.
    const cleaned = hint ? named : named.replace(/[\s·・:：|/,、\-–—]+$/u, '');
    return cleaned.trim() || data.label;
  }, [data.commandApp, data.bubbleType, data.webFold, data.externalPlaceKey, data.absolutePath, data.path, data.label, t, constellationTag]);

  /**
   * §2.4 오토핏 — 중앙 아이콘. 종류와 px 를 **여기 한 곳에서** 정하고 예약(`iconPx`)과 실제 렌더가
   * 같은 값을 쓴다. 둘이 갈리면 예약 높이가 실제 높이와 어긋나 중앙 열이 하단 블록을 파고든다.
   */
  const bubbleIcon: BubbleIconKind = codexProvider ? 'codex' : isAgent && !localProvider ? 'claude' : style.icon;
  const bubbleIconPx = isBrandIcon(bubbleIcon)
    ? Math.max(10, Math.round(32 * ts * BRAND_ICON_SCALE))
    : Math.max(12, Math.round(32 * ts * (bubbleIcon === 'worktree' ? WORKTREE_ICON_SCALE : 1)));

  /** §5.1 #2-1 (A) — 미디어 얼굴의 미리보기(앱 위성 화면과 같은 기억 장소). 미디어가 아니면 일감이 없다(구독도 없다). */
  const { state: faceThumb, target: faceTarget, blocked: faceBlocked } = useFileFaceThumbnail(
    isMediaFace ? face : null, data.absolutePath, fileFaceVersion(data), size,
    // §5.1 #2-1 (G) — 성능 기준: 파일 크기(①) · 화면 속 상한(②③)이 이 자리 이름으로 가른다.
    { id: nodeId, bytes: data.fileSize, active: isActive, last: data.lastActivity },
  );

  /** §5.1 #2-1 — 파일 버블 툴팁: 이름 · 별자리 이유(판정 안 한 것은 단정 ❌) · 중심이면 위성 수 · 미디어면 여는 앱. 파일이 아니면 `undefined`. */
  const fileTitle = useMemo(() => {
    if (face === null) return undefined;
    // 첫 줄은 전체 경로 — 이름은 원 아래·안에 이미 보인다(같은 이름의 파일이 여럿일 때 어느 것인지 가른다).
    const lines: string[] = [data.absolutePath ?? data.label];
    if (constellationTag?.work) {
      // §5.1 #2-1 (F) ⑥ — 앱 작업 위성: "어느 앱의 작업물 · 무슨 역할 · 몇 번 썼나 · 스크립트가 만들었나 · 묶인 연속 번호".
      const work = constellationTag.work;
      lines.push(t('canvas.appWork.moon', { app: work.appName, role: t(`canvas.appWork.role.${work.role}`) }));
      if (work.writes > 0) lines.push(t('canvas.appWork.writes', { count: work.writes }));
      if (work.script) lines.push(t('canvas.appWork.script'));
      if (work.sequenceNames && work.sequenceNames.length > 0) {
        const { shown, more } = clipNameList(work.sequenceNames);
        lines.push(t('canvas.appWork.sequence', { count: work.sequenceCount ?? work.sequenceNames.length }));
        lines.push(...shown.map((n) => `  ${n}`));
        if (more > 0) lines.push(t('canvas.appWork.more', { count: more }));
      }
    } else if (constellationTag) {
      const reason = t(`canvas.constellation.reason.${constellationTag.reason}`);
      lines.push(constellationTag.viaLabel !== undefined
        ? t('canvas.constellation.groupVia', { hub: constellationTag.hubLabel, reason, via: constellationTag.viaLabel })
        : t('canvas.constellation.group', { hub: constellationTag.hubLabel, reason }));
    }
    // 실제로 열 수 있는 곳만 안내한다 — 더블클릭(`fileFaceOpenPlan`)과 같은 판정이다: 받는 앱(프로젝트 밖 파일은 보기 전용으로
    //   여는 앱만) → 파일 창의 판(코드 편집기 · 웹 페이지 · 그림 · PDF — 판 이름은 IDE [오른쪽에 표시] 목록의 그 이름을 받아 적는다).
    const appName = face.appId !== null && fileFaceOpensInApp(face, faceTarget) ? getInternalApp(face.appId)?.name : undefined;
    const paneKind = appName ? null : fileFacePaneKind(face, faceSourcePath(data));
    if (appName) lines.push(t('canvas.fileFace.openIn', { app: appName }));
    else if (paneKind) lines.push(t('canvas.fileFace.openIn', { app: t(PANE_KIND_TEXT[paneKind].label) }));
    // §5.1 #2-1 (G) ① — 미리보기를 굽지 않은 이유(앱 성능 기준). 파일은 그대로 열린다.
    if (faceBlocked === 'tooLarge') lines.push(t('canvas.fileFace.previewSkippedLarge'));
    return lines.join('\n');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [face, faceTarget, faceBlocked, constellationTag, data.label, data.absolutePath, data.path, data.bubbleType, t]);
  /**
   * §5.23 「더블클릭」 — 웹 버블은 더블클릭이 무엇을 하는지 툴팁이 말한다(어디서 여는지까지 — 옵션에서 바꿀 수 있다).
   * 구독하는 것은 **웹 버블일 때만 그 값**이다 — 나머지 버블은 늘 `null` 이라 설정이 바뀌어도 깨어나지 않는다(§9).
   */
  const domainOpenWhere = useWebOpenTargetStore((s) => (data.bubbleType === 'domain' ? s.target : null));
  const domainTitle = domainOpenWhere === null
    ? undefined
    : t(domainOpenWhere === 'iframe' ? 'canvas.domain.openHintIframe' : 'canvas.domain.openHintExternal');

  /**
   * §5.4 #36 (I) — 앱 작업 보기에서 이 에이전트 때문에 접힌 버블(그리는 사본에만 실린 표시 값). 점은 오른쪽 아래 45° 림에 앉고
   * 툴팁이 접힌 이름과 되돌리는 길([작업 파일 위주로 보기])을 말한다.
   */
  const appWorkFolded = (data as Record<string, unknown>)['_appWorkFolded'] as AppWorkFoldedBadge | undefined;
  const foldedDot = Math.max(18, Math.round(20 * ts));
  const foldedInset = Math.max(0, Math.round((size / 2) * (1 - Math.SQRT1_2) - foldedDot / 2));
  const hiddenIndicatorSize = Math.max(14, Math.min(18, Math.round(16 * ts)));
  const hiddenIndicatorInset = Math.max(0, (size / 2) * (1 - Math.SQRT1_2) - hiddenIndicatorSize / 2);
  const appWorkFoldedTitle = useMemo(() => {
    if (!appWorkFolded || appWorkFolded.count === 0) return undefined;
    const { shown, more } = clipNameList(appWorkFolded.names);
    return [
      t('canvas.appWork.folded', { count: appWorkFolded.count }),
      ...shown.map((n) => `  ${n}`),
      ...(more > 0 ? [t('canvas.appWork.more', { count: more })] : []),
      t('canvas.appWork.foldedHint', { label: t('canvas.bubbleMenu.lensFiles') }),
    ].join(LINE_BREAK);
  }, [appWorkFolded, t]);

  const fit = useMemo(() => planBubbleText({
    size,
    ts,
    borderWidth,
    iconPx: bubbleIconPx,
    label: displayLabel,
    labelFontSize: Math.max(7, Math.round(13 * ts)),
    labelMaxLines: isAgent ? 2 : 1,
    labelWidthRatio: BUBBLE_TEXT_WIDTH_RATIO,
    badge: agentBadge ? { text: agentBadge.text, fontSize: Math.max(5, Math.round(8 * ts)) } : null,
    centerExtras,
    bottomLines,
    bottomOffset,
  }), [size, ts, borderWidth, bubbleIconPx, displayLabel, isAgent, agentBadge?.text, centerExtras, bottomLines, bottomOffset]);

  return (
    <div
      ref={wrapperRef}
      className={`group relative ${isDespawning ? 'bubble-despawn' : spawning ? 'bubble-spawn' : ''} ${opening ? 'animate-bubble-open' : ''}`}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      style={{
        ...{
          width: bubbleWidth,
          height: bubbleHeight,
          // §5.4 #31 — 무리 강조는 이 버블이 이미 가진 투명도에 **곱한다**. 덮어쓰면 사라지는 중인
          // 버블이나 죽은 프리뷰가 강조 때문에 멀쩡해 보인다.
          opacity: linkVisual.opacityMul === 1 ? baseOpacity : (baseOpacity ?? 1) * linkVisual.opacityMul,
          filter: linkVisual.filter ?? undefined,
          // 무리 강조는 손끝 반응이라 페이드(0.4s)보다 빨라야 한다 — 걸린 동안만 짧은 곡선을 쓴다.
          transition: `width 0.45s cubic-bezier(0.4, 0, 0.2, 1), height 0.45s cubic-bezier(0.4, 0, 0.2, 1), opacity ${
            linkRole === 'off' ? '0.4s ease-out' : `${LINK_FOCUS.TRANSITION_MS}ms ease-out`
          }, filter ${LINK_FOCUS.TRANSITION_MS}ms ease-out`,
        },
        cursor: nearBorder ? 'crosshair' : undefined,
      }}
    >
      {/* §5.4 #31 — 무리 안 버블의 흰 빛 링·글로우. 본체 위에 얹되(z-10) 클릭은 통과시킨다.
          별도 겹면인 이유는 본체 div 가 자기 테두리·그림자를 이미 쓰고 있어서다(덮어쓰면
          카테고리 색 테두리가 사라진다). */}
      {linkVisual.boxShadow !== null && (
        <span
          className="pointer-events-none absolute inset-0 z-10 rounded-full"
          style={{ boxShadow: linkVisual.boxShadow, transition: `box-shadow ${LINK_FOCUS.TRANSITION_MS}ms ease-out` }}
        />
      )}
      <Handle type="source" id="src" position={Position.Top} style={HANDLE_STYLE} />
      <Handle type="target" id="tgt" position={Position.Top} style={HANDLE_STYLE} />

      {/* §5.1 #2-1 (B) — 파일은 별자리 중심이 되지 않는다 — 여기서 궤도를 그리지 않는다(묶음은 `BundleNode`). */}

      {/* §5.1 #2-1 (F) ⑥ — 앱 작업 위성의 **앱 색 테**. 본체는 종류 색 그대로, 테만 이 작업의 앱 색이다(새 배지 ❌). */}
      {constellationTag?.work ? (
        <span
          aria-hidden="true"
          className="pointer-events-none absolute rounded-full"
          style={{
            inset: -(APP_WORK.ringWidth + 1),
            borderStyle: 'solid',
            borderWidth: APP_WORK.ringWidth,
            borderColor: constellationTag.work.ring,
            opacity: 0.9,
          }}
        />
      ) : null}

      {/* §5.4 #36 (I) — 앱 작업 보기에서 접힌 버블 수(회색 숫자 점 · 표시 전용 — 누르는 손잡이 ❌). 오른쪽 아래 림. */}
      {appWorkFolded && appWorkFolded.count > 0 ? (
        <span
          className="absolute z-20 flex items-center justify-center rounded-full border border-gray-500/70 bg-gray-800 font-semibold leading-none tabular-nums text-gray-200"
          style={{
            right: foldedInset,
            bottom: foldedInset,
            minWidth: foldedDot,
            height: foldedDot,
            padding: '0 4px',
            fontSize: 12,
          }}
          title={appWorkFoldedTitle}
          aria-label={appWorkFoldedTitle}
        >
          {appWorkFolded.count}
        </span>
      ) : null}

      {/* Explicit hiding sits on the lower-left rim, clear of folded counts and status badges. */}
      {isAgent && !inTrashView && !overlayMode && (
        <BubbleHiddenIndicator
          bubblesHidden={data.bubblesHidden}
          linksHidden={data.linksHidden}
          size={hiddenIndicatorSize}
          style={{ left: hiddenIndicatorInset, bottom: hiddenIndicatorInset }}
          {...gesture.handlers}
          onPointerUp={handlePointerUp}
          onDoubleClick={handleDoubleClick}
          onContextMenu={handleContextMenu}
        />
      )}

      {/* §5.24 — 히트 숫자 배지(램프는 순서만 준다). 칩은 어둡게·글자는 흰색·히트색은 링 몫(히트색으로 채우면 뭉개진다). 네 자리부터 `1.2k`, 정확한 값은 title. */}
      {heatBadge && (
        <span
          className={`pointer-events-none absolute z-20 flex items-center justify-center rounded-full font-bold tabular-nums leading-none tracking-tight ${
            heatBadge.value > 0
              ? 'bg-gray-950/85 text-gray-50'
              // 0 은 뒤로 물러난다 — 한 번도 안 읽은 버블이 많은 지도에서 회색 숫자가 앞줄에 서면
              //   정작 뜨거운 곳의 숫자가 묻힌다(지우지는 않는다 — "왜 얘는 안 봤지?"가 이 절의 질문이다).
              : 'bg-gray-950/60 text-gray-400 opacity-75'
          }`}
          style={{
            top: heatBadgeInset,
            right: heatBadgeInset,
            minWidth: heatBadgeSize,
            height: heatBadgeSize,
            padding: '0 5px',
            fontSize: heatBadgeFont,
            // 동적 색은 캔버스 전반과 같이 style 로 준다(램프 색은 Tailwind 클래스로 표현할 수 없다).
            boxShadow: heatBadge.value > 0
              ? `0 0 0 1.5px ${heatBadge.ring}, 0 0 9px ${heatBadge.ring}80`
              : `0 0 0 1.5px ${heatBadge.ring}`,
          }}
          title={heatBadge.axis === 'write'
            ? t('canvas.heatmap.badgeWrite', { n: heatBadge.value.toLocaleString() })
            : t('canvas.heatmap.badgeRead', { n: heatBadge.value.toLocaleString() })}
        >
          {heatBadge.label}
        </span>
      )}

      {/* §5.15 — 스펙 변경됨 배지. 이 카드를 낳은 스펙이 그 뒤에 바뀌었다는 표시일 뿐,
          카드를 지우거나 다시 만들지는 않는다 — 무엇을 할지는 사람이 정한다. */}
      {specStaleTitle !== null && (
        <span
          className="pointer-events-none absolute z-20 flex items-center justify-center rounded-full bg-amber-400 text-gray-950 ring-2 ring-gray-950"
          style={{ bottom: -1, right: -1, width: 16, height: 16 }}
          title={t('canvas.spec.staleBadge', { defaultValue: '스펙 변경됨 — {{title}}', title: specStaleTitle })}
        >
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" className="h-2.5 w-2.5">
            <path d="M12 9v4" />
            <path d="M12 17h.01" />
            <path d="M10.29 3.86 1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
          </svg>
        </span>
      )}

      {/* §5.3 #12-3 — 자물쇠 표식(왼쪽 위 — 히트 숫자·대기 종이 오른쪽 위를 쓴다). 이 버블이 잠겼으면
          또렷하게, 상위 폴더·도메인 자물쇠에 덮였으면 같은 그림을 흐리게. 버블을 잡는 손을 가로채지 않게
          포인터는 통과시키고, 무엇이 잠갔는지는 aria-label 이 말한다(메뉴가 같은 말을 한다). */}
      {lockBadge && (
        <span
          className={`pointer-events-none absolute z-20 flex items-center justify-center rounded-full bg-gray-950/85 text-amber-300 ring-1 ring-amber-300/60 ${
            lockBadge.relation === 'inherited' ? 'opacity-55' : ''
          }`}
          style={{
            top: Math.max(1, Math.round(4 * ts)),
            left: Math.max(1, Math.round(4 * ts)),
            width: Math.max(12, Math.round(18 * ts)),
            height: Math.max(12, Math.round(18 * ts)),
          }}
          role="img"
          aria-label={lockBadge.relation === 'self'
            ? t('canvas.pathLock.badgeSelf')
            : t('canvas.pathLock.badgeInherited', { path: lockBadge.target })}
        >
          <PathLockGlyph className="h-[62%] w-[62%]" strokeWidth={2.2} />
        </span>
      )}

      {/* §5.1 #3-4 — 왼쪽 아래 표식 둘(관찰만 — 손짓을 가로채지 않는다). 메시지: 바깥 세션으로 보낸 것 · 겹침: 다른 에이전트도 짧은 간격으로 고친 파일. */}
      {externalMessageCount > 0 && (
        <span
          data-session-message-badge={externalMessageCount}
          className="pointer-events-none absolute z-20 flex items-center justify-center rounded-full bg-gray-950/85 text-cyan-300 ring-1 ring-cyan-300/60"
          style={{
            bottom: Math.max(1, Math.round(4 * ts)),
            left: Math.max(1, Math.round(4 * ts)),
            width: Math.max(12, Math.round(18 * ts)),
            height: Math.max(12, Math.round(18 * ts)),
          }}
          role="img"
          aria-label={t('canvas.sessionMessage.externalBadge', { count: externalMessageCount, names: externalMessageTo })}
          title={t('canvas.sessionMessage.externalBadge', { count: externalMessageCount, names: externalMessageTo })}
        >
          <svg className="h-[62%] w-[62%]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="2" y="4" width="20" height="16" rx="2" />
            <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
          </svg>
        </span>
      )}
      {data.writeOverlap && data.writeOverlap.agentIds.length > 1 && (
        <span
          data-write-overlap-badge={data.writeOverlap.agentIds.length}
          className="pointer-events-none absolute z-20 flex items-center justify-center rounded-full bg-gray-950/85 text-amber-300 ring-1 ring-amber-300/60"
          style={{
            bottom: Math.max(1, Math.round(4 * ts)),
            left: Math.max(1, Math.round(4 * ts)),
            width: Math.max(12, Math.round(18 * ts)),
            height: Math.max(12, Math.round(18 * ts)),
          }}
          role="img"
          aria-label={t('canvas.writeOverlap.badge', {
            count: data.writeOverlap.agentIds.length,
            minutes: Math.max(1, Math.round((data.writeOverlap.lastAt - data.writeOverlap.firstAt) / 60_000)),
          })}
          title={t('canvas.writeOverlap.badge', {
            count: data.writeOverlap.agentIds.length,
            minutes: Math.max(1, Math.round((data.writeOverlap.lastAt - data.writeOverlap.firstAt) / 60_000)),
          })}
        >
          <svg className="h-[62%] w-[62%]" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.2} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
            <rect x="8" y="8" width="14" height="14" rx="2" />
            <path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2" />
          </svg>
        </span>
      )}

      {/* §5.11 — 플러그인 배지 슬롯. 코어는 자리만 알고 무엇이 그려지는지 모른다. 활성 기여가 없으면 null 이라 DOM 도 없다. */}
      <PluginBubbleBadgeSlot
        bubbleId={data.id}
        bubbleType={data.bubbleType}
        label={data.label}
        customCreated={data.customCreated ?? false}
        agentConfig={pluginAgentConfig}
      />

      {/* 바디 — 드래그 핸들 (원/네모 영역만 잡아끌기 가능) */}
      <div
        className={`bubble-body bubble-press absolute inset-0 flex flex-col items-center justify-center overflow-hidden rounded-full ${borderHighlight || ringClass} ${isDisappearing ? 'bubble-ghost' : ''} ${isTrashBubble && trashedCount === 0 ? 'opacity-50' : ''}`}
        {...DARK_THEME_LOCK}
        data-bubble-skin={skin}
        {...gesture.handlers}
        onPointerUp={handlePointerUp}
        onDoubleClick={handleDoubleClick}
        onContextMenu={handleContextMenu}
        title={fileTitle ?? domainTitle ?? cmdSignal.title}
        style={{
          ...surface.body,
          borderStyle: 'solid',
          // §2.4 오토핏 — 하단 블록 높이만큼 바닥 예약. 값은 **그릴 줄에서 계산**한다(고정 3줄치 ❌).
          // justify-center 가 이 영역 위에서만 일어나 2줄 라벨이 길어져도 위로 밀려 겹치지 않음.
          // absolute 하단 블록은 padding box 기준이라 이 padding 에 안 밀리고 바닥 유지.
          paddingBottom: fit.paddingBottom || undefined,
          // 전이는 인라인으로 적지 않는다 — 적으면 `.bubble-press` 의 누름 스프링이 통째로 덮여 누를 때
          // 버블이 순간이동한다. 테두리·그림자 전이까지 `.bubble-body.bubble-press`(index.css)가 든다.
        }}
      >
        <BubbleSurfaceDetail surface={surface} />
        {/* 에이전트 물결 채움 */}
        {isAgent && contextRatio > 0 && (
          <WaveFill ratio={contextRatio} color={style.color} opacity={surface.contextOpacity} />
        )}
        {/* §2.4 — 커스텀 에이전트는 컨텍스트 전엔 물결 ❌, 반투명 배경만. 쌓이면 위 contextRatio>0 분기의 실측 물결이 뜬다. */}
        {/* §5.7 #26 — 워크트리 생성 연출(불확정 물결) 폐기. 만드는 동안 캔버스엔 아무것도 뜨지 않고
            다 만들어진 실물 버블이 그냥 나타난다. 실패했을 때의 붉은 표식만 남아 있다(아래 배경). */}

        {/* §2.4 오토핏 — gap·라벨 줄 수·배지 표시 여부는 fit 이 정한다(원 안에 들어갈 때까지 단계적으로).
            maxHeight 는 마지막 안전망 — 사다리를 다 내려가고도 안 들어가는 아주 작은 버블에서
            중앙 열이 예약 영역(하단 블록 자리)으로 흘러드는 것을 막는다(겹침 대신 잘림). */}
        {/* §5.1 #2-1 (A) — 미디어 얼굴은 원 안이 렌즈다(이름은 원 아래 — `FileFaceRim`). 나머지는 종전 중앙 열. */}
        {showMediaFace && face !== null ? <FileFaceLens face={face} thumb={faceThumb} size={size} /> : null}
        <div
          className={`z-10 flex-col items-center justify-center overflow-hidden ${showMediaFace ? 'hidden' : 'flex'}`}
          style={{ gap: fit.centerGap, maxHeight: fit.centerMaxHeight }}
        >
          {/* §5.1 #2-1 (A) — 파일은 종류 글리프(코드 `</>` · 데이터 `{}` · 문서 · 자막 · 글꼴). 모르는 종류는 종전 파일 아이콘. */}
          {/* §5.1 #2-1 (G) ⑤ — 갈래 아이콘(셸 · 노트북 · 표 · DB · 설정 · 압축 …). 갈래를 모르는 파일은 종전 파일 아이콘. */}
          {data.commandApp ? <CommandAppIcon executable={data.commandApp.iconSource ?? data.commandApp.executable} px={bubbleIconPx} /> : face !== null && face.family !== 'other'
            ? <FileFamilyGlyph family={face.family} px={bubbleIconPx} />
            : <BubbleIcon icon={bubbleIcon} px={bubbleIconPx} />}
          <span
            className={`${fit.labelLines > 1 ? 'line-clamp-2 break-words' : 'truncate'} leading-tight text-center font-bold text-white drop-shadow-sm ${isDisappearing ? 'bubble-ghost-label' : ''}`}
            style={{
              maxWidth: fit.labelMaxWidth,
              fontSize: Math.max(7, Math.round(13 * ts)),
            }}
            title={fileTitle ?? (isFolder
              ? (data.absolutePath ?? data.label)
              : (isAgent || fit.labelText !== displayLabel) ? displayLabel : undefined)}
          >
            {fit.labelText}
          </span>
          {fit.showBadge && agentBadge && (
            <span
              className={`rounded px-1 font-bold uppercase tracking-wide ${agentBadge.cls}`}
              style={{ fontSize: Math.max(5, Math.round(8 * ts)) }}
            >
              {agentBadge.text}
            </span>
          )}
          {fit.showBadge && showHookLabel && (
            <span
              className="font-medium uppercase tracking-widest text-white/45"
              style={{ fontSize: Math.max(4, Math.round(6 * ts)) }}
            >
              {t('ide.overlay.hookLabel')}
            </span>
          )}
          {data.lastTool && isActive && size >= 55 && (
            <span
              style={{ fontSize: Math.max(6, Math.round(11 * ts)), maxWidth: size * BUBBLE_TEXT_WIDTH_RATIO, color: heatOn ? 'rgb(255 255 255 / 90%)' : undefined }}
              className="block truncate text-center font-medium text-white/70"
              title={data.lastTool}
            >
              {data.lastTool}
            </span>
          )}
          {/* §5.10 — 카드 수는 위(라벨 앞)로 올라갔다. 최근 제목·단위는 툴팁·DetailPanel·라이브러리 담당. */}
          {/* §5.10 — 휴지통 버블: 버려진 에이전트 수 */}
          {isTrashBubble && trashedCount > 0 && (
            <span className="font-semibold text-white/80" style={{ fontSize: Math.max(6, Math.round(9 * ts)) }}>
              {t('trash.trashCountShort', { defaultValue: '{{n}}개', n: trashedCount })}
            </span>
          )}
        </div>

        {/* §2.4 오토핏 — 하단 블록. 줄은 `bottomLines`, 바디 예약도 같은 목록이라 겹치지 않는다. 접힌 내용은 이 블록 툴팁, 가로는 그 높이의 현(chord) 폭. */}
        {fit.bottomLines.length > 0 && (
          <div
            className="absolute z-10 flex flex-col items-center"
            style={{
              bottom: bottomOffset,
              // A small dark caption bed protects summaries over the lower glow.
              background: heatOn ? 'rgb(5 10 18 / 72%)' : undefined,
              boxShadow: heatOn ? '0 0 0 2px rgb(5 10 18 / 72%)' : undefined,
              borderRadius: heatOn ? 3 : undefined,
            }}
            title={fit.foldedText || undefined}
          >
            {fit.bottomLines.map((line, i) => (
              <span
                key={line.key}
                className={`max-w-full truncate text-center ${line.cls}`}
                style={{
                  fontSize: line.fontSize,
                  lineHeight: BUBBLE_LINE_HEIGHT,
                  maxWidth: fit.bottomMaxWidths[i],
                  // Muted folder/domain summaries need stronger contrast on heat fills.
                  color: heatOn ? 'rgb(255 255 255 / 90%)' : undefined,
                }}
                title={line.title}
              >
                {line.text}
              </span>
            ))}
          </div>
        )}

      </div>

      {/* §5.1 #2-1 (A) — 미디어 얼굴의 원 밖 표식: 종류 배지(45° 림) + 원 아래 이름 줄(영상·소리는 길이). */}
      {showMediaFace && face !== null ? (
        <FileFaceRim face={face} thumb={faceThumb} size={size} ts={ts} label={displayLabel} />
      ) : null}

      {/* 버블·말풍선 원이 같은 작업 파동과 완료·실패 후광을 쓴다. 에이전트가 쓰는 버블은 최근 사용 링(§5.1 #3-5). */}
      <BubbleStatusEffects status={data.status} glow={style.glow} recentUse={recentUseManaged ? { strength: recentUseStrength, size } : undefined} />

      {/* §7.6 root 버블: git 상태 보조 이펙트 (refresh sweep + dirty dot) */}
      {isRoot && gitRefreshing && (
        <div
          className="pointer-events-none absolute -inset-1 animate-git-sweep rounded-full opacity-70"
          style={{
            background: `conic-gradient(from 0deg, transparent 0deg, transparent 300deg, ${GIT_STATUS_CONFIG.DIRTY_DOT_COLOR}66 340deg, ${GIT_STATUS_CONFIG.DIRTY_DOT_COLOR} 360deg)`,
            WebkitMask: 'radial-gradient(circle, transparent calc(50% - 2px), black calc(50% - 1px), black 50%, transparent calc(50% + 1px))',
            mask: 'radial-gradient(circle, transparent calc(50% - 2px), black calc(50% - 1px), black 50%, transparent calc(50% + 1px))',
          }}
        />
      )}
      {isRoot && gitDirty && (
        <div
          className="pointer-events-none absolute rounded-full border border-gray-900"
          style={{
            width: Math.max(7, Math.round(10 * ts)),
            height: Math.max(7, Math.round(10 * ts)),
            top: Math.max(2, Math.round(6 * ts)),
            right: Math.max(2, Math.round(6 * ts)),
            backgroundColor: GIT_STATUS_CONFIG.DIRTY_DOT_COLOR,
            boxShadow: `0 0 6px ${GIT_STATUS_CONFIG.DIRTY_DOT_COLOR}99`,
          }}
          title={t('common.uncommittedChanges')}
        />
      )}

      {/* 선택 하이라이트 — 태양 코로나(외곽선이 일렁이는 플레어). 등장/퇴장 모두 페이드. */}
      {selectRender && (
        <SunCorona
          filterId={sunFilterId}
          size={size}
          glow={style.glow}
          className="z-[14]"
          style={{
            opacity: selectShown ? 1 : 0,
            transition: `opacity ${selectShown ? SELECT_FADE_IN_MS : SELECT_FADE_MS}ms ease`,
          }}
        />
      )}

      {/* §6 — 고른 묶음의 고리(코로나는 "고른 하나" 전용 — 버블마다 돌면 비싸고 중심이 흐려진다). 코로나가 뜬 버블엔 안 겹친다. 늘 깔고 투명도만 바꾼다. 클릭 통과. */}
      {!overlayMode && (
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute -inset-[3px] z-[14] rounded-full transition-opacity duration-150 ease-out ${
            inGroup && !showSelectRing ? 'opacity-100' : 'opacity-0'
          }`}
          // §4 앱 테마 — 고리는 "앞쪽" 색(white)이다. 기본 테마에서는 종전 그대로 흰색이고, 라이트 캔버스에서는
          //   어두워져 밝은 바탕에 묻히지 않는다.
          style={{ boxShadow: `0 0 0 2px var(--color-white), 0 0 0 5px ${style.glow}4D, 0 0 14px 2px ${style.glow}59` }}
        />
      )}

      <CmdBubbleSignalMarks signal={cmdSignal} scale={ts} />

      {/* §4 — Notification 신호는 awaiting_permission(bell)만. 입력 대기는 표시하지 않는다(--resume 으로 늘 이어져 "대기"가 끊김으로 읽힌다). */}
      {isAwaitingPermission && (
        <div
          className="pointer-events-none absolute z-20 flex items-center justify-center rounded-full border border-amber-300 bg-amber-500/90 text-amber-50 animate-pulse"
          style={{
            width: Math.max(14, Math.round(20 * ts)),
            height: Math.max(14, Math.round(20 * ts)),
            top: Math.max(2, Math.round(4 * ts)),
            right: Math.max(2, Math.round(4 * ts)),
          }}
          title={t('common.bubble.awaitingPermission')}
          aria-label={t('common.bubble.awaitingPermission')}
        >
          {/* bell (lucide stroke) */}
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" style={{ width: '70%', height: '70%' }}>
            <path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" />
            <path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" />
          </svg>
        </div>
      )}

      {/* 완료 요약 말풍선 — 임시로 끔. 아래 `false &&` 를 지우면 되살아난다. */}
      {false && isCompleted && data.summary && (
        <div
          className="pointer-events-none absolute left-1/2 z-20 -translate-x-1/2 animate-fade-in"
          style={{ top: '100%', marginTop: 12 }}
        >
          {/* 말풍선 꼬리 (삼각형) */}
          <div className="absolute -top-1.5 left-1/2 h-3 w-3 -translate-x-1/2 rotate-45 border-l border-t border-gray-600 bg-gray-800" />
          {/* 말풍선 본문 */}
          <div className="max-w-[260px] rounded-lg border border-gray-600 bg-gray-800 px-3 py-2 shadow-lg shadow-black/40">
            <p className="line-clamp-6 break-words text-[12px] leading-relaxed text-gray-200">
              {data.summary}
            </p>
          </div>
        </div>
      )}

      {/* Disappearing 상태 뱃지 */}
      {isDisappearing && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-700/80 px-2 py-0.5 text-[12px] text-gray-400">
          {isGhost && data.ghostInfo
            ? (data.ghostInfo.changeType === 'deleted' ? t('panel.detailPanel.deleted') : `${t('panel.detailPanel.renamed')} → ${data.ghostInfo.toPath?.split('/').pop() ?? '?'}`)
            : t('common.bubble.disappearing')}
        </div>
      )}

      {/* 폴더 더블클릭 힌트 — 클릭/드래그 투과 */}
      {isFolder && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-700 px-2 py-0.5 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100">
          {t('common.bubble.hint.enter')}
        </div>
      )}

      {/* 에이전트 더블클릭 힌트 — 남의 판(§5.5 #17-50 IDE 세션 지도)에서는 더블클릭이 IDE 를 열지 않는다(이미 IDE 안이다). */}
      {isAgent && !isBack && host === null && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-700 px-2 py-0.5 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100">
          {t('common.bubble.hint.openIDE')}
        </div>
      )}

      {/* Back 네비게이션 버블 hover 툴팁 — 더블클릭 시 상위 한 단계 복귀 */}
      {isBack && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-700 px-2 py-0.5 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100">
          {t('common.bubble.hint.goBack')}
        </div>
      )}

      {/* iframe 더블클릭 힌트 */}
      {isIframe && (
        <div className="pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2 whitespace-nowrap rounded bg-gray-700 px-2 py-0.5 text-[12px] text-white opacity-0 transition-opacity group-hover:opacity-100">
          {t('common.bubble.hint.expand')}
        </div>
      )}


      {/* 디버그 모드 — TTL 카운트다운 */}
      <DebugTTL data={data} nodeId={nodeId} nx={xPos} ny={yPos} />
    </div>
  );
});

// ─── 디버그 상태 뱃지 ───

interface DebugTTLProps {
  data: BubbleNodeData;
  nodeId: string;
  nx?: number;
  ny?: number;
}

function DebugTTL({ data, nodeId, nx, ny }: DebugTTLProps): React.JSX.Element | null {
  const debugMode = useGraphStore((s) => s.debugMode);
  if (!debugMode) return null;

  const saved = data.position;
  const nxStr = nx != null ? Math.round(nx) : '?';
  const nyStr = ny != null ? Math.round(ny) : '?';

  // 에이전트 버블 활성 체크 결과 (isSessionInUse)
  const liveness = data.lastLivenessCheck;
  const agoSec = liveness ? Math.round((Date.now() - liveness.timestamp) / 1000) : null;

  return (
    <div className="pointer-events-none absolute -top-10 left-1/2 -translate-x-1/2 flex flex-col items-center gap-0.5">
      <div className="whitespace-nowrap rounded bg-black/80 px-2 py-0.5 text-[12px] font-mono text-white">
        {saved && <><span className="text-yellow-400">S({Math.round(saved.x)},{Math.round(saved.y)})</span>{' '}</>}
        <span className="text-cyan-400">N({nxStr},{nyStr})</span>
      </div>
      {liveness && (
        <div
          className={`whitespace-nowrap rounded px-2 py-0.5 text-[12px] font-mono text-white ${
            liveness.inUse ? 'bg-emerald-700/90' : 'bg-rose-700/90'
          }`}
        >
          {liveness.inUse ? 'INUSE' : 'FREE'} · {liveness.durationMs}ms · {agoSec}s ago
        </div>
      )}
    </div>
  );
}
