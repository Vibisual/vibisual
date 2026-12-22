/** 세션 목표와 살아 있는 단계 지도 · 무대 팔레트(§5.5 #17-17). */
import type { SessionGoalStep, SessionGoalStepStatus, VisualKindSurface } from './types.js';

// §5.5 #17-17 세션 목표(Goal)

/** 목표 본문 최대 길이 (체크포인트·프롬프트 비대 방지). */
export const SESSION_GOAL_TEXT_MAX = 2000;

/** 진행 신고 한 줄 근거의 최대 길이. */
export const SESSION_GOAL_NOTE_MAX = 200;

/** 진행 이력 ring buffer 크기 — 넘치면 오래된 것부터 버린다. */
export const SESSION_GOAL_HISTORY_MAX = 40;

/** §5.5 #17-17 — 목표 단계 최대 개수(넘으면 잘린다). */
export const SESSION_GOAL_STEPS_MAX = 30;

/** 단계 본문 최대 길이 — 사이드바 한 줄에 들어갈 정도로 짧게 쓰게 한다. */
export const SESSION_GOAL_STEP_TEXT_MAX = 200;

/** §5.5 #17-17 ⑰(c) — 목표 변천 기록(`pastTexts`) 상한(오래된 것부터 버린다). */
export const SESSION_GOAL_PAST_TEXT_MAX = 5;

/** §5.5 #17-17 ⑰(d) — 단계가 가리키는 두뇌 스킬을 그 턴에 더 싣는 상한(`BRAIN_SKILL_INJECTION_TOP_K` 예산 밖 — 명령과 안 맞아도 보게 하되 짧게). */
export const SESSION_GOAL_STEP_SKILLS_MAX = 2;

// ─── §5.5 #17-17 ⑪ 살아 있는 단계 지도 ───

/** ⑪(b) — 글리프 path 최대 길이. 아이콘 하나는 이 안에 들어간다(넘으면 글리프만 버린다). */
export const SVG_PATH_MAX = 512;

/** ⑪(a) — 시각 종류 카드 최대 개수. 넘으면 가장 식은 것부터 휴지통으로 간다. */
export const VISUAL_KIND_MAX = 40;

/** ⑪(c) — 이만큼 노출됐는데 `helpfulCount` 가 0이면 침전(`dormant`)시킨다. */
export const VISUAL_KIND_DORMANT_REF = 8;

/** ⑪(c) — 침전한 채 이 일수를 넘기면 휴지통으로 보낸다. */
export const VISUAL_KIND_TRASH_DAYS = 14;

/** ⑪(i) — 장면 그림 path 최대 개수. 넘는 것은 버린다(카드는 남는다). */
export const VISUAL_SCENE_PATHS_MAX = 8;

/** ⑪(i) — 장면 그림이 서는 좌표계. 목록·노드용 `glyph`(24)와 **다른 그림**이다. */
export const VISUAL_SCENE_VIEWBOX = '0 0 96 96';

/** ⑪(i) — "미리 표현하는 한 줄" 최대 길이. 무대 머리에 한 줄로 들어갈 만큼만. */
export const VISUAL_KIND_BLURB_MAX = 120;

// ─── §5.5 #17-17 ⑫ 무대 팔레트 — 배운 행동이 노드로 선다 ───

/** ⑫(a) — 팔레트에 서는 최소 반복 횟수(1~2회면 최근 목록이 된다). 스킬은 `GOAL_ACTION_SKILL_MIN_REPEAT`. */
export const GOAL_ACTION_MIN_REPEAT = 3;

/**
 * ⑫(a) — 스킬 카드의 문턱. 스킬은 이름 자체가 이미 "이 프로젝트에서 하는 일"이라
 * 한 번만 불려도 팔레트에 설 값이 있다(명령·단계와 달리 우연히 반복되지 않는다).
 */
export const GOAL_ACTION_SKILL_MIN_REPEAT = 1;

/** ⑫(a) — 팔레트 최대 칸 수. 넘어가면 그것은 "자주 쓰는 것"이 아니라 목록이다. */
export const GOAL_ACTION_MAX = 24;

/** ⑫(b) — 카드 이름 최대 길이(서랍 한 줄에 들어갈 만큼). */
export const GOAL_ACTION_LABEL_MAX = 48;

/** ⑫(b) — 떨궜을 때 단계 본문이 될 글의 최대 길이. 단계 본문 상한과 같은 자를 쓴다. */
export const GOAL_ACTION_PAYLOAD_MAX = SESSION_GOAL_STEP_TEXT_MAX;

/** ⑪(i) — 화면 골격 전부(종류는 무한, 골격은 유한). 없는 값은 `none`. */
export const VISUAL_KIND_SURFACES: readonly VisualKindSurface[] = [
  'source',
  'log',
  'diff',
  'web',
  'terminal',
  'docs',
  // ㉒(a) — 산출물 넷. 무대가 **내부 앱**(§5.13)을 자기 몸 안에서 펴는 자리다(새 뷰어 ❌).
  'image',
  'model3d',
  'video',
  'audio',
  'none',
];

/**
 * ㉒(a) — 산출물 골격이 펴는 내부 앱 id(§5.13 `INTERNAL_APPS`). 무대가 앱 이름을 코드에 안 적게 표로 모은다. 없는 골격(`image` 등)은 기존 조각으로.
 * ⚠ 앱 id 만 — 여는 확장자는 앱이 선언하고(`InternalApp.opens`) 무대는 `workspaceOpenClaims()` 로 받는다(§5.13 (R-1)).
 */
export const STAGE_SURFACE_APPS: Readonly<Partial<Record<VisualKindSurface, string>>> = {
  model3d: 'vibi3d',
  video: 'vibistudio',
  audio: 'vibisound',
};

/** ㉒(c) — 앞 단계가 없을 때 실황 구간을 뒤로 여는 폭(ms, 없으면 첫 단계가 늘 빈 화면). */
export const STAGE_WINDOW_FALLBACK_MS = 10 * 60 * 1000;

/** ⑪(a)(i) — 카드 씨앗·시작 카드가 공유하는 모양. */
export interface VisualKindPreset {
  key: string;
  label: string;
  /** 목록·노드용 24px stroke path. */
  glyph: string;
  color: string;
  /** 무대 배경용 96px stroke path 들(⑪(i)). */
  scene?: string[];
  /** 이 종류가 펴는 화면 골격(⑪(i)). */
  surface?: VisualKindSurface;
}

/** ⑪(a) — 뿌리 씨앗 셋(시들지도 지워지지도 않는다). `blurb` 는 비운다 — 로케일을 모르는 자리라 화면이 `ide.stage.surfaceBlurb.*` 로 채운다. */
export const VISUAL_KIND_SEEDS: readonly VisualKindPreset[] = [
  // 찾기·읽기·설계 — 돋보기
  {
    key: 'locate',
    label: 'Locate',
    glyph: 'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.35-4.35',
    color: '#38BDF8',
    surface: 'source',
    scene: [
      'M42 18a24 24 0 1 0 0 48 24 24 0 0 0 0-48z',
      'M59 59 80 80',
      'M31 35h22M31 43h16M31 51h20',
    ],
  },
  // 쓰기·고치기 — 펜
  {
    key: 'change',
    label: 'Change',
    glyph: 'M12 20h9M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4z',
    color: '#F59E0B',
    surface: 'source',
    scene: [
      'M18 78h14L78 32a9 9 0 0 0-13-13L19 65z',
      'M62 22 75 35',
      'M18 78 32 78',
      'M14 88h68',
    ],
  },
  // 빌드·검사·실행 — 체크
  {
    key: 'verify',
    label: 'Verify',
    glyph: 'M20 6 9 17l-5-5',
    color: '#10B981',
    surface: 'log',
    scene: [
      'M48 10 80 22v24c0 20-13 32-32 40C29 78 16 66 16 46V22z',
      'M34 46 44 56 63 36',
    ],
  },
];

/** ⑪(i) — 시작 카드. 씨앗과 달리 보통 카드처럼 시들고 휴지통으로 간다. 상표·로고 ❌ — 우리가 그린 중립 도형만. */
export const VISUAL_KIND_STARTERS: readonly VisualKindPreset[] = [
  // 브랜치 — 갈라졌다 합쳐지는 선.
  {
    key: 'git',
    label: 'Git',
    glyph: 'M6 3v12M18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a9 9 0 0 0 9-9',
    color: '#F97316',
    surface: 'diff',
    scene: [
      'M28 22a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
      'M28 90a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
      'M72 52a8 8 0 1 0 0-16 8 8 0 0 0 0 16z',
      'M28 22v52',
      'M28 44h16a20 20 0 0 0 20-8',
    ],
  },
  // 원격 — 올려 보내는 화살표가 걸린 상자.
  {
    key: 'github',
    label: 'Remote',
    glyph: 'M6 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 9v6a3 3 0 0 0 3 3h6M13 15l3 3-3 3',
    color: '#A78BFA',
    surface: 'web',
    scene: [
      'M20 26a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
      'M20 26v28a12 12 0 0 0 12 12h28',
      'M76 78a10 10 0 1 0 0-20 10 10 0 0 0 0 20z',
      'M52 56 62 66 52 76',
    ],
  },
  // 소스 — 꺾쇠.
  {
    key: 'source',
    label: 'Source',
    glyph: 'M8 6 2 12l6 6M16 6l6 6-6 6',
    color: '#60A5FA',
    surface: 'source',
    scene: [
      'M32 26 10 48l22 22',
      'M64 26 86 48 64 70',
      'M56 18 40 78',
    ],
  },
  // 로그 — 줄글이 흐르는 화면(언리얼 로그도 이 골격이다).
  {
    key: 'log',
    label: 'Log',
    glyph: 'M4 5h16M4 10h10M4 15h13M4 20h7',
    color: '#94A3B8',
    surface: 'log',
    scene: [
      'M12 14h72v68H12z',
      'M12 28h72',
      'M22 40h52M22 52h34M22 64h44',
    ],
  },
  // 빌드 — 쌓이는 상자.
  {
    key: 'build',
    label: 'Build',
    glyph: 'M3 8 12 3l9 5v8l-9 5-9-5z M12 12l9-4M12 12v10M12 12 3 8',
    color: '#FBBF24',
    surface: 'terminal',
    scene: [
      'M48 8 84 26v36L48 80 12 62V26z',
      'M48 44 84 26',
      'M48 44v36',
      'M48 44 12 26',
    ],
  },
  // 검사 — 플라스크.
  {
    key: 'test',
    label: 'Test',
    glyph: 'M9 3h6M10 3v6L5 19a2 2 0 0 0 2 3h10a2 2 0 0 0 2-3l-5-10V3M8 15h8',
    color: '#34D399',
    surface: 'log',
    scene: [
      'M36 10h24',
      'M40 10v26L20 74a8 8 0 0 0 7 12h42a8 8 0 0 0 7-12L56 36V10',
      'M30 60h36',
    ],
  },
  // ㉒(b) 산출물 넷 — 규약이 `surface` 를 가르치지 않아(㉑) 이 카드들이 에이전트가 골격을 고르는 길이다. 색은 그 골격이 여는 앱의 `glow` 를 빌린다.
  // 그림 — 여는 곳이 편집창 그림 칸이라 빌릴 앱 색이 없어 따뜻한 종이 톤.
  {
    key: 'art',
    label: 'Art',
    glyph: 'M12 20h9M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z',
    color: '#FDBA74',
    surface: 'image',
    scene: [
      'M18 14h60v44H18z',
      'M28 46 42 30 52 42 62 34 70 46',
      'M18 58 8 88',
      'M78 58 88 88',
      'M48 58v22',
    ],
  },
  // 3D — 정육면체. `cube` 템플릿과 **같은 그림**이다(같은 뜻에 두 그림을 두지 않는다).
  {
    key: 'model',
    label: '3D',
    glyph: 'M12 2 21 7v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12 3 7',
    color: '#B9A8E0',
    surface: 'model3d',
    scene: ['M48 6 86 26v44L48 90 10 70V26z', 'M48 48 86 26', 'M48 48v42', 'M48 48 10 26'],
  },
  // 영상 — 필름 프레임 + 재생 삼각형. 가로가 긴 것 자체가 "영상"이라는 신호다(§5.13 (M) 와 같은 판단).
  {
    key: 'media',
    label: 'Video',
    glyph: 'M3 5h18v14H3zM7 5v14M17 5v14M3 12h4M17 12h4',
    color: '#A8B4CC',
    surface: 'video',
    scene: [
      'M10 24h76v48H10z',
      'M10 36h12M10 60h12M74 36h12M74 60h12',
      'M28 24v48M68 24v48',
      'M42 38 58 48 42 58z',
    ],
  },
  // 소리 — 파형. 막대 높이가 다른 것이 곧 "소리"다.
  {
    key: 'sound',
    label: 'Audio',
    glyph: 'M4 10v4M8 6v12M12 3v18M16 7v10M20 10v4',
    color: '#8FD3C7',
    surface: 'audio',
    scene: [
      'M14 40v16',
      'M26 30v36',
      'M38 18v60',
      'M50 26v44',
      'M62 34v28',
      'M74 42v12',
      'M86 46v4',
    ],
  },
];

// ─── §5.5 #17-17 ⑪(m) 기본 템플릿 — "스스로 진화"의 출발점 ───

/**
 * ⑪(m) — 장면 템플릿: 새 종류 그림의 출발점(`from: wave` 한 줄로 장면·글리프·골격·색). 그 위에 자기 path 를 얹는다 — 시작점이지 울타리가 아니다.
 * 상표·로고 ❌ — 우리가 그린 중립 도형만.
 */
export interface VisualSceneTemplate {
  /** `from: <이름>` 또는 `scene: @<이름>` 으로 지목한다. */
  name: string;
  /** 24 좌표계 글리프 — 카드가 자기 글리프를 안 냈을 때 이것이 쓰인다. */
  glyph: string;
  /** 96 좌표계 장면 path 들. */
  scene: string[];
  /** 이 그림에 어울리는 화면 골격 — 카드가 `surface` 를 안 냈을 때만 쓰인다. */
  surface?: VisualKindSurface;
  /** 이 그림에 어울리는 색 — 카드가 `color` 를 안 냈을 때만 쓰인다. */
  color?: string;
}

export const VISUAL_SCENE_TEMPLATES: readonly VisualSceneTemplate[] = [
  {
    name: 'window',
    glyph: 'M3 5h18v14H3zM3 9h18',
    scene: ['M12 18h72v60H12z', 'M12 34h72', 'M22 26h6M34 26h6', 'M24 48h34M24 60h48'],
    surface: 'source',
    color: '#60A5FA',
  },
  {
    name: 'branch',
    glyph: 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a9 9 0 0 0 9-9',
    scene: [
      'M26 24a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
      'M26 90a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
      'M70 54a9 9 0 1 0 0-18 9 9 0 0 0 0 18z',
      'M26 24v48',
      'M26 45h18a17 17 0 0 0 17-9',
    ],
    surface: 'diff',
    color: '#F97316',
  },
  {
    name: 'flow',
    glyph: 'M4 7h6v6H4zM14 11h6v6h-6zM10 10h4',
    scene: ['M10 20h28v22H10z', 'M58 54h28v22H58z', 'M38 31h10a10 10 0 0 1 10 10v14', 'M52 59l6 6-6 6'],
    color: '#A78BFA',
  },
  {
    name: 'stack',
    glyph: 'M3 7l9-4 9 4-9 4zM3 12l9 4 9-4M3 17l9 4 9-4',
    scene: ['M48 10 86 28 48 46 10 28z', 'M10 48l38 18 38-18', 'M10 68l38 18 38-18'],
    surface: 'terminal',
    color: '#FBBF24',
  },
  {
    name: 'terminal',
    glyph: 'M4 5h16v14H4zM8 10l3 2-3 2M13 14h4',
    scene: ['M10 16h76v64H10z', 'M10 32h76', 'M24 46l10 8-10 8', 'M42 62h26'],
    surface: 'terminal',
    color: '#34D399',
  },
  {
    name: 'doc',
    glyph: 'M6 3h8l4 4v14H6zM14 3v4h4',
    scene: ['M22 8h34l18 18v62H22z', 'M56 8v18h18', 'M34 44h30M34 56h30M34 68h20'],
    surface: 'docs',
    color: '#22D3EE',
  },
  {
    name: 'gear',
    glyph: 'M12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6zM12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2',
    scene: [
      'M48 34a14 14 0 1 0 0 28 14 14 0 0 0 0-28z',
      'M48 8v14M48 74v14M8 48h14M74 48h14',
      'M20 20l10 10M66 66l10 10M76 20 66 30M30 66l-10 10',
    ],
    color: '#94A3B8',
  },
  {
    name: 'wave',
    glyph: 'M2 12h3l3-7 4 14 3-7h7',
    scene: ['M8 52h14l12-30 16 56 12-38 8 12h18'],
    surface: 'log',
    color: '#F472B6',
  },
  {
    name: 'grid',
    glyph: 'M3 3h18v18H3zM9 3v18M15 3v18M3 9h18M3 15h18',
    scene: ['M12 12h72v72H12z', 'M36 12v72M60 12v72', 'M12 36h72M12 60h72'],
    surface: 'source',
    color: '#818CF8',
  },
  {
    name: 'target',
    glyph: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8z',
    scene: [
      'M48 10a38 38 0 1 0 0 76 38 38 0 0 0 0-76z',
      'M48 26a22 22 0 1 0 0 44 22 22 0 0 0 0-44z',
      'M48 40a8 8 0 1 0 0 16 8 8 0 0 0 0-16z',
    ],
    color: '#FB7185',
  },
  {
    name: 'shield',
    glyph: 'M12 2 20 5v6c0 5-3 8-8 10-5-2-8-5-8-10V5z',
    scene: ['M48 8 84 22v26c0 22-15 34-36 40C27 82 12 70 12 48V22z', 'M32 46l12 12 22-22'],
    surface: 'log',
    color: '#10B981',
  },
  {
    name: 'cube',
    glyph: 'M12 2 21 7v10l-9 5-9-5V7zM12 12l9-5M12 12v10M12 12 3 7',
    scene: ['M48 6 86 26v44L48 90 10 70V26z', 'M48 48 86 26', 'M48 48v42', 'M48 48 10 26'],
    // ㉒(b) — 정육면체 그림에 터미널이 열리던 것을 고친다. 이미 만들어진 카드는 생성 시점에
    //   자기 `surface` 를 저장하므로 바뀌지 않는다(템플릿은 **다음** 카드부터 관여한다).
    surface: 'model3d',
    color: '#B9A8E0',
  },
  {
    name: 'bug',
    glyph: 'M9 4h6v3a3 3 0 0 1-6 0zM6 9h12v4a6 6 0 0 1-12 0zM3 11h3M18 11h3M4 17l3-2M20 17l-3-2',
    scene: [
      'M36 14h24v12a12 12 0 0 1-24 0z',
      'M24 36h48v18a24 24 0 0 1-48 0z',
      'M8 44h16M72 44h16',
      'M12 72l14-8M84 72l-14-8',
    ],
    surface: 'log',
    color: '#EF4444',
  },
  {
    name: 'globe',
    glyph: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM3 12h18M12 3c3 4 3 14 0 18M12 3c-3 4-3 14 0 18',
    scene: [
      'M48 10a38 38 0 1 0 0 76 38 38 0 0 0 0-76z',
      'M10 48h76',
      'M48 10c12 16 12 60 0 76',
      'M48 10c-12 16-12 60 0 76',
    ],
    surface: 'web',
    color: '#38BDF8',
  },
  {
    name: 'store',
    glyph: 'M12 3c5 0 8 1 8 3s-3 3-8 3-8-1-8-3 3-3 8-3zM4 6v12c0 2 3 3 8 3s8-1 8-3V6',
    scene: [
      'M48 10c17 0 28 5 28 11s-11 11-28 11-28-5-28-11 11-11 28-11z',
      'M20 21v54c0 6 11 11 28 11s28-5 28-11V21',
      'M20 48c0 6 11 11 28 11s28-5 28-11',
    ],
    surface: 'source',
    color: '#A3E635',
  },
  {
    name: 'spark',
    glyph: 'M12 3l2.5 6.5L21 12l-6.5 2.5L12 21l-2.5-6.5L3 12l6.5-2.5z',
    scene: ['M48 8l10 26 26 10-26 10-10 26-10-26-26-10 26-10z', 'M20 14l4 8 8 4-8 4-4 8-4-8-8-4 8-4z'],
    color: '#FACC15',
  },
];

/** ⑪(m) — 이름으로 장면 템플릿을 찾는다. 대소문자·앞의 `@` 는 무시한다(모델이 어느 쪽으로 적든 통하게). */
export function findSceneTemplate(name: unknown): VisualSceneTemplate | undefined {
  if (typeof name !== 'string') return undefined;
  const want = name.trim().replace(/^@/u, '').toLowerCase();
  if (!want) return undefined;
  return VISUAL_SCENE_TEMPLATES.find((tpl) => tpl.name === want);
}

/** ⑪(m) — 흐름 템플릿: 빈 무대에 자주 하는 일의 뼈대를 깐다. 본문은 i18n(`ide.stage.flow.<id>.title`·`.steps.<key>`), `kind` 는 씨앗·시작 카드 중에서만. */
export interface GoalFlowTemplateStep {
  /** i18n 키 조각. */
  key: string;
  /** 이 단계에 기본으로 붙는 종류(⑪(a)). */
  kind: string;
}

export interface GoalFlowTemplate {
  id: string;
  /** 목록에 세우는 24px 글리프. */
  glyph: string;
  color: string;
  steps: readonly GoalFlowTemplateStep[];
}

export const GOAL_FLOW_TEMPLATES: readonly GoalFlowTemplate[] = [
  {
    id: 'feature',
    glyph: 'M12 5v14M5 12h14',
    color: '#38BDF8',
    steps: [
      { key: 'survey', kind: 'locate' },
      { key: 'design', kind: 'locate' },
      { key: 'implement', kind: 'change' },
      { key: 'build', kind: 'build' },
      { key: 'test', kind: 'test' },
    ],
  },
  {
    id: 'bugfix',
    glyph: 'M9 4h6v3a3 3 0 0 1-6 0zM6 9h12v4a6 6 0 0 1-12 0zM3 11h3M18 11h3',
    color: '#EF4444',
    steps: [
      { key: 'reproduce', kind: 'verify' },
      { key: 'cause', kind: 'locate' },
      { key: 'fix', kind: 'change' },
      { key: 'regress', kind: 'test' },
    ],
  },
  {
    id: 'refactor',
    glyph: 'M4 7h6v6H4zM14 11h6v6h-6zM10 10h4',
    color: '#A78BFA',
    steps: [
      { key: 'scope', kind: 'locate' },
      { key: 'move', kind: 'change' },
      { key: 'build', kind: 'build' },
      { key: 'test', kind: 'test' },
    ],
  },
  {
    id: 'release',
    glyph: 'M6 3v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM18 9a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM6 15a9 9 0 0 0 9-9',
    color: '#F97316',
    steps: [
      { key: 'changelog', kind: 'change' },
      { key: 'bump', kind: 'change' },
      { key: 'build', kind: 'build' },
      { key: 'publish', kind: 'github' },
    ],
  },
  {
    id: 'investigate',
    glyph: 'M11 3a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM21 21l-4.35-4.35',
    color: '#22D3EE',
    steps: [
      { key: 'sweep', kind: 'locate' },
      { key: 'read', kind: 'source' },
      { key: 'summarize', kind: 'change' },
    ],
  },
];

/**
 * §5.5 #17-17 ⑪(b) — 글리프 path 검증: 에이전트 문자열이 SVG 속성으로 그대로 들어가는 길을 막는다. path 문법 문자만 통과, 아니면 글리프를 버린다(카드는 남는다).
 * 서버 저장과 클라 그리기가 같은 답을 내야 한다.
 */
export function sanitizeGlyphPath(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const trimmed = raw.trim();
  if (trimmed.length === 0 || trimmed.length > SVG_PATH_MAX) return undefined;
  if (!/^[MmLlHhVvCcSsQqTtAaZz0-9eE+\-.,\s]+$/.test(trimmed)) return undefined;
  // 명령 문자가 하나도 없으면 path 가 아니다(숫자만 늘어놓은 문자열 방어).
  if (!/[MmLlHhVvCcSsQqTtAaZz]/.test(trimmed)) return undefined;
  return trimmed;
}

/** §5.5 #17-17 ⑪(i) — 장면 path 마다 같은 검사. 깨진 path 만 버린다(통째로 버리면 매번 다시 그린다). 남은 게 없으면 `undefined`. */
export function sanitizeScenePaths(raw: unknown): string[] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const out: string[] = [];
  for (const item of raw) {
    if (out.length >= VISUAL_SCENE_PATHS_MAX) break;
    const path = sanitizeGlyphPath(item);
    if (path) out.push(path);
  }
  return out.length > 0 ? out : undefined;
}

/** §5.5 #17-17 ⑪(i) — 골격 정규화. 목록 밖은 `undefined`(무대가 `none` 으로 읽는다 — `'none'` 과 같은 그림이라 가르지 않는다). */
export function normalizeKindSurface(raw: unknown): VisualKindSurface | undefined {
  if (typeof raw !== 'string') return undefined;
  const v = raw.trim() as VisualKindSurface;
  if (v === 'none') return undefined;
  return VISUAL_KIND_SURFACES.includes(v) ? v : undefined;
}

/** §5.5 #17-17 ⑪(i) — 미리 표현하는 한 줄. 줄바꿈은 한 칸으로 접고 `VISUAL_KIND_BLURB_MAX` 로 자른다. */
export function sanitizeKindBlurb(raw: unknown): string | undefined {
  if (typeof raw !== 'string') return undefined;
  const flat = raw.replace(/\s+/gu, ' ').trim();
  return flat ? flat.slice(0, VISUAL_KIND_BLURB_MAX) : undefined;
}

/** §5.5 #17-17 ⑪(m) — `from` 템플릿을 밑칠로 깐다 — 카드가 낸 값이 이긴다(덮어쓰면 템플릿 위에 얹은 자기 그림을 잃는다). 서버·클라가 같은 답을 내야 한다. */
export interface SceneTemplateMerge {
  glyph?: string | undefined;
  color?: string | undefined;
  scene?: readonly string[] | undefined;
  surface?: VisualKindSurface | undefined;
}

export function applySceneTemplate(input: SceneTemplateMerge, from: unknown): SceneTemplateMerge {
  const tpl = findSceneTemplate(from);
  if (!tpl) return input;
  const own = input.scene ?? [];
  return {
    glyph: input.glyph ?? tpl.glyph,
    color: input.color ?? tpl.color,
    // 자기 path 가 있으면 템플릿 **위에** 얹는다(템플릿이 배경, 자기 것이 앞).
    scene: own.length > 0 ? [...tpl.scene, ...own] : tpl.scene,
    surface: input.surface ?? tpl.surface,
  };
}

/** §5.5 #17-17 ⑪(d) — 세션 단계 목록에 사용자 단계를 합친다. `authoredBy==='user'` 는 목록에 없어도 지우지 않는다 — 앞 이웃 뒤에, 없으면 꼬리에. */
export function mergeGoalSteps(
  incoming: SessionGoalStep[],
  existing: SessionGoalStep[],
): SessionGoalStep[] {
  // §5.5 #17-17 ⑰(b) — 세션이 사용자 단계까지 **통째로** 다시 신고하면(규약 "목록 전체를 통째로") 본문 일치로
  //   같은 id 가 `incoming` 에 이미 실려 온다. 그 단계는 incoming 쪽(갱신된 상태·행 표식)이 진실이라 여기서
  //   다시 꽂지 않는다 — 안 그러면 사용자 단계가 신고마다 한 벌씩 더 붙어 목록이 두 배로 는다(⑪(d) 정정).
  const incomingIds = new Set(incoming.map((s) => s.id));
  const userSteps = existing.filter((s) => s.authoredBy === 'user' && !incomingIds.has(s.id));
  if (userSteps.length === 0) return incoming.slice(0, SESSION_GOAL_STEPS_MAX);

  // 사용자 단계가 원래 어느 단계 **뒤**에 있었는지 기억한다(본문 기준 — id 는 재발급될 수 있다).
  const anchorOf = new Map<string, string | null>();
  for (const step of userSteps) {
    const idx = existing.findIndex((s) => s.id === step.id);
    let anchor: string | null = null;
    for (let i = idx - 1; i >= 0; i--) {
      const prev = existing[i];
      if (prev && prev.authoredBy !== 'user') {
        anchor = prev.text;
        break;
      }
    }
    anchorOf.set(step.id, anchor);
  }

  const merged: SessionGoalStep[] = [];
  const placed = new Set<string>();
  // 맨 앞(앵커 없음)에 있던 사용자 단계 먼저.
  for (const step of userSteps) {
    if (anchorOf.get(step.id) === null) {
      merged.push(step);
      placed.add(step.id);
    }
  }
  for (const step of incoming) {
    merged.push(step);
    for (const userStep of userSteps) {
      if (!placed.has(userStep.id) && anchorOf.get(userStep.id) === step.text) {
        merged.push(userStep);
        placed.add(userStep.id);
      }
    }
  }
  // 앵커가 사라진 것은 꼬리에(사라지게 두지 않는다).
  for (const step of userSteps) {
    if (!placed.has(step.id)) merged.push(step);
  }
  return merged.slice(0, SESSION_GOAL_STEPS_MAX);
}

/**
 * §5.5 #17-28 ⑧(c) · #17-17 ㉑ — 목표 블록의 변하는 절반(매 턴 앞). 지금 값만 — 규칙은 `buildSessionGoalProtocol` 에(여기 두면 이력에 N벌 쌓인다).
 * 목록은 블록 문법 그대로 적어 세션이 옮기게 한다(`[사용자 추가]` 표지는 `stageBlock.ts` 가 버린다). `**목표**:` 줄은 `sessionTitle.ts` 의 닻이라 모양을 지키고 표지는 다음 줄에.
 */
export function buildSessionGoalState(args: {
  /** 최종 목표 한 문장. */
  goalText: string;
  /** 지금까지의 진행률 (0~100). 단계가 있으면 `done/전체` 파생값이다. */
  percent: number;
  /** §5.5 #17-17 — 단계 체크리스트. `kind`·`parallel`·`authoredBy` 를 보여야 모델이 키를 바꿔 붙이거나 행을 풀거나 사용자 단계를 덮지 않는다. */
  steps?: { text: string; status: SessionGoalStepStatus; authoredBy?: 'session' | 'user'; kind?: string; parallel?: boolean }[];
  /** §5.5 #17-17 — 목표 문장의 주인(`user` 면 에이전트가 건드리지 못한다). */
  authoredBy?: 'session' | 'user';
  /** 마지막 진행 신고의 한 줄 근거 (있으면 "직전에 어디까지 왔는지"를 모델이 이어받는다). */
  note?: string;
  /** 목표 문장이 바뀐 횟수 — 바뀌었다는 사실 자체가 모델에게 신호다. */
  revision: number;
  /**
   * §5.5 #17-17 ⑪(i) — 이 프로젝트에 **지금 있는 종류 키**(무대가 그릴 줄 아는 것들). 키만 이어 붙인
   * 한 줄이라 매 턴 실어도 싸다. 없으면 모델은 매번 새 키를 지어내 카드가 흩어진다.
   */
  kinds?: string[];
}): string {
  const { goalText, percent, steps, authoredBy, note, revision, kinds } = args;
  const mark: Record<SessionGoalStepStatus, string> = { done: '[x]', in_progress: '[~]', pending: '[ ]' };
  // Revisions describe the display text, not cancellation of earlier task obligations.
  const tags = [
    authoredBy === 'user' ? '사용자가 고친 문장 — 그대로' : '',
    revision > 0 ? `목표 문장 ${revision}회 수정` : '',
  ].filter(Boolean);
  const tagLine = tags.length > 0 ? `\n(${tags.join(' · ')})` : '';
  const progressLine = `진행률: ${percent}%${note ? ` · 메모: ${note}` : ''}`;
  const list = steps && steps.length > 0
    ? steps
      .map((s, i) => `- ${mark[s.status]} ${i > 0 && s.parallel ? '∥ ' : ''}${s.text}${s.kind ? ` @${s.kind}` : ''}${s.authoredBy === 'user' ? ' [사용자 추가]' : ''}`)
      .join('\n')
    : '(목록 없음 — 도구 쓰기 전에 지금 세워라)';
  const kindsLine = kinds && kinds.length > 0 ? `\n종류: ${kinds.join(' · ')}` : '';
  return `

# 목표 창 (규약은 시스템 프롬프트에)
**목표**: ${goalText}${tagLine}
${progressLine}
${list}${kindsLine}`;
}

/**
 * §5.5 #17-28 ⑧(c)(f) · #17-17 ㉑ — 목표 블록의 안 변하는 절반(규약, `--append-system-prompt` 한 벌 — 사용자 메시지는 압축에 쓸린다).
 * 블록 문법과 규칙 몇 줄만 가르친다(파서 `stageBlock.ts` 는 `glyph`·`scene`·`surface`·`color` 도 받는다).
 * ㉓ 시점을 못 박는다 — "이 턴에"면 턴 끝에 붙여도 된다(2026-09-10 실측: 14분 세션에서 끝나기 37초 전에 한 번).
 * 면제를 특정 도구에 걸지 마라 — 설치본에서 `TodoWrite` 는 발화하지 않는다(실측: 40 세션 0건).
 */
export function buildSessionGoalProtocol(args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId: string;
}): string {
  // 서명은 지킨다(호출부 · 주입원 표가 같은 인자를 넘긴다). REST 폴백 줄은 ㉑ 로 걷어 인자를 쓰지 않는다 —
  // 블록은 `percent:` 까지 말할 수 있어 `/progress` 가 프롬프트에 설 이유가 없다(엔드포인트 자체는 남는다).
  void args;
  return `

# 목표 창
사용자 화면에 이 세션의 목표와 진행 목록이 떠 있고, 매 턴 프롬프트 앞에 그 상태가 붙는다. **목록은 도구를 쓰기 전에 이 턴 첫 답에서 세우고, 단계를 끝낼 때마다 그 자리에서 옮겨라** — 다 끝내고 마지막에 한 번 적는 것은 적지 않은 것과 같다. 제공된 작업 장부(\`TaskCreate\`/\`TaskUpdate\`)를 써도 같은 목록으로 흐른다. 갱신은 답 안에 코드블록으로:
\`\`\`vibisual
goal: 한 문장 (바꿀 때만)
- [x] 끝난 단계 @locate
- [~] 하는 중 @change ?
- [~] ∥ 앞 단계와 같은 행 = 병렬(갈라 돌리고, 행이 다 끝나면 한 번에 보고)
- [ ] 아직 @build
note: 한 줄
\`\`\`
- 목록은 통째로 적고 본문·표식(\`∥\`·\`@키\`)은 그대로 옮긴다(같은 본문 = 같은 항목). 실제로 끝난 것만 \`[x]\`, 꼬리 \`?\` 는 확신 낮음. 바뀐 게 없으면 적지 마라 — 표시 전용이다.
- 사용자가 방금 보낸 명령이 목표보다 우선이다. "사용자가 고친 문장"과 \`[사용자 추가]\` 단계는 지우지 말고 그대로 따르라.
- 후속 질문·상태 문의만으로 기존 작업과 단계를 지우지 마라. 명시적인 취소·방향 변경은 반영하고, 실제 목표가 바뀌면 \`goal:\`과 전체 단계로 갱신하라. 확인·설명만 끝낸 것을 요청한 작업의 완료로 표시하지 마라.
- \`@키\` 는 있는 종류(상태의 \`종류:\` 줄)를 먼저 쓴다. 없으면 같은 블록에 \`kind 키: 이름\` 과 들여쓴 \`from: 밑그림\`(${VISUAL_SCENE_TEMPLATES.map((t) => t.name).join('·')}) · \`blurb: 들어설 때 뜨는 한 줄\` 을 적어 만든다.`;
}

/** §5.5 #17-17 — 목표 블록 전량(주입원 표 계측용). 실제로는 상태는 매 턴, 규약은 `--append-system-prompt` 로 갈라 나간다. */
export function buildSessionGoalRules(args: {
  serverBase: string;
  serverToken: string;
  agentId: string;
  subAgentId: string;
  goalText: string;
  percent: number;
  steps?: { text: string; status: SessionGoalStepStatus; authoredBy?: 'session' | 'user'; kind?: string; parallel?: boolean }[];
  authoredBy?: 'session' | 'user';
  note?: string;
  revision: number;
  identityFile?: string;
  /** §5.5 #17-17 ⑪(i) — 지금 있는 종류 키(무대가 그릴 줄 아는 것들). */
  kinds?: string[];
}): string {
  return buildSessionGoalState(args) + buildSessionGoalProtocol(args);
}
