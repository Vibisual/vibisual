/** 버블·엣지가 어떻게 보이는가 — 타입별 색·크기 표와 엣지 방향. */
import type { BubbleType, BubbleStyleConfig, EdgeStyleConfig } from './types.js';

// ─── 버블 스타일 Config 테이블 ───
// 새 BubbleType 추가 시 여기 한 줄만 추가하면 전체 반영

export const BUBBLE_STYLES: Record<BubbleType, BubbleStyleConfig> = {
  agent: {
    color: '#3B82F6',
    glow: '#93C5FD',
    icon: 'agent',
    ringIdle: 'border-blue-300',
    ringActive: 'border-blue-500 shadow-lg shadow-blue-500/30',
  },
  internal_folder: {
    color: '#F59E0B',
    glow: '#FCD34D',
    icon: 'folder',
    ringIdle: 'border-amber-300',
    ringActive: 'border-amber-500 shadow-lg shadow-amber-500/30',
  },
  external_folder: {
    color: '#10B981',
    glow: '#6EE7B7',
    icon: 'folder',
    ringIdle: 'border-emerald-300',
    ringActive: 'border-emerald-500 shadow-lg shadow-emerald-500/30',
  },
  file: {
    color: '#8B5CF6',
    glow: '#C4B5FD',
    icon: 'file',
    ringIdle: 'border-violet-300',
    ringActive: 'border-violet-500 shadow-lg shadow-violet-500/30',
  },
  bash: {
    color: '#1E293B',
    glow: '#475569',
    icon: 'terminal',
    ringIdle: 'border-slate-500',
    ringActive: 'border-slate-300 shadow-lg shadow-slate-400/30',
  },
  root: {
    color: '#C6C8D6',
    glow: '#E2E4EE',
    icon: 'root',
    ringIdle: 'border-gray-400',
    ringActive: 'border-gray-300 shadow-lg shadow-gray-300/30',
  },
  back: {
    color: '#475569',
    glow: '#94A3B8',
    icon: 'back',
    ringIdle: 'border-slate-400',
    ringActive: 'border-slate-300 shadow-lg shadow-slate-400/30',
  },
  ghost: {
    color: '#6B7280',
    glow: '#9CA3AF',
    icon: 'ghost',
    ringIdle: 'border-gray-500 border-dashed',
    ringActive: 'border-gray-400 border-dashed shadow-lg shadow-gray-400/20',
  },
  iframe: {
    color: '#0EA5E9',
    glow: '#7DD3FC',
    icon: 'iframe',
    ringIdle: 'border-sky-400',
    ringActive: 'border-sky-300 shadow-lg shadow-sky-400/30',
  },
  pipeline: {
    color: '#A855F7',
    glow: '#C084FC',
    icon: 'pipeline',
    ringIdle: 'border-purple-400',
    ringActive: 'border-purple-500 shadow-lg shadow-purple-500/30',
  },
  worktree: {
    color: '#84CC16',
    glow: '#BEF264',
    icon: 'worktree',
    ringIdle: 'border-lime-300',
    ringActive: 'border-lime-500 shadow-lg shadow-lime-500/30',
  },
  // §5.3 #28 — 콘티모드 버블(커스텀 에이전트와 dashed inner edge 로 1:1 연결)
  conti: {
    color: '#059669',
    glow: '#6EE7B7',
    icon: 'conti',
    ringIdle: 'border-emerald-300 border-dashed',
    ringActive: 'border-emerald-500 border-dashed shadow-lg shadow-emerald-500/30',
  },
  // §5.3 #10-2 — Auto Agent(메타 에이전트). 커스텀 에이전트(#3B82F6)보다 어두운 다크블루.
  auto: {
    color: '#1E3A8A',
    glow: '#3B82F6',
    icon: 'auto',
    ringIdle: 'border-blue-900',
    ringActive: 'border-blue-700 shadow-lg shadow-blue-900/40',
  },
  // §5.10 — 커스텀 에이전트 휴지통 버블(홈 버블 위성). 스톤 그레이.
  trash: {
    color: '#57534E',
    glow: '#A8A29E',
    icon: 'trash',
    ringIdle: 'border-stone-400',
    ringActive: 'border-stone-300 shadow-lg shadow-stone-400/30',
  },
  // §5.13 — 영상 버블(그레이파이트 + 실버 엣지). 앱 버블(`apps/registry.tsx`)과 같은 색 한 벌이다.
  video: {
    color: '#2C3446',
    glow: '#A8B4CC',
    icon: 'video',
    ringIdle: 'border-slate-400',
    ringActive: 'border-slate-200 shadow-lg shadow-slate-300/30',
  },
  // §5.15 — 스펙 보드. 팔레트에서 emerald(외부 폴더)와 sky(iframe) 사이가 비어 있어 식별이 서고,
  //   "합의된 문서"라는 은유에 맞게 채도를 절제한 teal 로 간다.
  spec: {
    color: '#0D9488',
    glow: '#5EEAD4',
    icon: 'spec',
    ringIdle: 'border-teal-300',
    ringActive: 'border-teal-500 shadow-lg shadow-teal-500/30',
  },
  // §5.18 — 에이전트 랩. amber-500(내부 폴더)보다 붉고 rose 계열보다 따뜻한 자리라 캔버스에서
  //   바로 갈린다. "같은 과제를 여러 벌 태워 본다"는 은유에 맞는 온도.
  lab: {
    color: '#EA580C',
    glow: '#FDBA74',
    icon: 'lab',
    ringIdle: 'border-orange-300',
    ringActive: 'border-orange-500 shadow-lg shadow-orange-500/30',
  },
  shelf: {
    color: '#0891B2',
    glow: '#67E8F9',
    icon: 'shelf',
    ringIdle: 'border-cyan-300',
    ringActive: 'border-cyan-500 shadow-lg shadow-cyan-500/30',
  },
  // §5.23 도메인 버블 — iframe(sky-500)과 같은 계열이되 두 단계 어둡다.
  // 둘 다 "웹"이라 계열을 나누는 쪽이 오히려 읽히고, 명도로 갈린다.
  domain: {
    color: '#0369A1',
    glow: '#7DD3FC',
    icon: 'globe',
    ringIdle: 'border-sky-300',
    ringActive: 'border-sky-600 shadow-lg shadow-sky-600/30',
  },
  // §2.2 · §5.1 #2-1 (B) — 묶음 버블(화면 전용). 파일 보라와 갈리는 남회색 + 점선 테 — 파일 한 장으로 읽히지 않게.
  bundle: {
    color: '#3F3F66',
    glow: '#A5B4FC',
    icon: 'bundle',
    ringIdle: 'border-indigo-300/70 border-dashed',
    ringActive: 'border-indigo-300 border-dashed shadow-lg shadow-indigo-400/30',
  },
};

/**
 * §2.2 (C안) — Hook 에이전트(`customCreated=false`) 본체 색. Custom 파랑(#3B82F6) 계열에서 명도만 낮춘다 — `bubbleType` 은 'agent' 그대로,
 * `BubbleNode` 가 `!customCreated` 일 때만 바꾼다(새 BubbleType ❌). Auto(#1E3A8A)와는 별 아이콘·`Auto:` 라벨로 가른다. 활성 glow 는 Custom 파랑.
 */
export const HOOK_AGENT_STYLE: BubbleStyleConfig = {
  color: '#1E3A6B',
  glow: '#3B82F6',
  icon: 'agent',
  ringIdle: 'border-blue-900',
  ringActive: 'border-blue-700 shadow-lg shadow-blue-900/40',
};

/** 편의 접근자 — BUBBLE_STYLES[type].color */
export const BUBBLE_COLORS: Record<BubbleType, string> = Object.fromEntries(
  Object.entries(BUBBLE_STYLES).map(([k, v]) => [k, v.color]),
) as Record<BubbleType, string>;

// ─── 엣지 방향 (Read=파일→폴더→에이전트, Write=에이전트→폴더→파일) ───

/** Read 계열 도구 — 데이터가 파일→폴더→에이전트 방향으로 흐름 */
export const READ_TOOLS: ReadonlySet<string> = new Set(['Read', 'Grep', 'Glob']);

/** §5.24 — 쓰기로 확실한 도구(`READ_TOOLS` 짝, 히트 카운터용 — Bash 는 §2.1 #3 이 `Read`/`Write` 로 정규화해 온다). 표 밖(`manual` 등)은 세지 않는다. */
export const WRITE_TOOLS: ReadonlySet<string> = new Set([
  'Write',
  'Edit',
  'MultiEdit',
  'NotebookEdit',
]);

// ─── 엣지 스타일 Config ───

export const EDGE_STYLE: EdgeStyleConfig = {
  activeOpacity: 'CC',
  inactiveColor: 'rgba(100,116,139,0.25)',
  activeWidth: 2.5,
  inactiveWidth: 1.5,
  ttl: 30_000,
};
