/** 에이전트 전환과 연결 — 말풍선 · 위성줄 · 꽃잎 고르기(§5.4 #36). */
// ─── §5.4 #36 전환과 연결 — 에이전트 말풍선 · 위성줄 · 꽃잎 고르기 ─────────────

/**
 * §5.4 #31 (K) · #36 (A)(B) — 움직임 줄이기에서 도는 움직임(선 흐름·궤도·구슬)을 끄지 않고 이만큼 느리게 — 끄면 일하는 선이 쉬는 선과 같아진다.
 * CSS 로만 도는 `.agent-orbit-spin`·`.ref-bead-flow` 는 곱한 값을 `*ReducedMs` 와 `index.css` 에 함께 적는다.
 */
export const REDUCED_MOTION_LOOP_SLOWDOWN = 1.5;

/**
 * §5.4 #36 (A) — 에이전트 말풍선 기하(캔버스 px). 원은 제자리, 왼쪽에 말풍선. 고정 크기다 — 물리·선 끝점·원 중심이 이 값으로 계산돼 자라면 흔들린다.
 * 원 중심 = `(balloonWidth + balloonGap + discSize/2, height/2)`, `width` = 중심 + 궤도 반지름 + 위성 손 자리 반(`agentCardDiscCenter` — 어긋나면 위성이 잘린다).
 */
export const AGENT_CARD = {
  /** 노드 전체 = 말풍선 236 + 틈 20 + 원 60 + (궤도 − 원 반지름 10) + 위성 손 자리 반 12. */
  width: 338,
  /** 노드 전체 높이 = 말풍선 높이. 원은 세로 가운데. */
  height: 200,
  /** 말풍선 판의 폭 — 노드 왼쪽 끝부터. */
  balloonWidth: 236,
  /** 말풍선 모서리 반경. */
  balloonRadius: 18,
  /** 말풍선·꼬리의 바탕 — 꼬리가 말풍선 테두리를 덮어 한 몸으로 보이려면 불투명해야 한다. */
  balloonFill: '#0A0C12',
  /** 말풍선 오른쪽 끝과 원 사이의 틈 — 꼬리가 이 틈을 건너 원을 가리킨다. */
  balloonGap: 20,
  /** 말풍선 꼬리(45° 돌린 정사각)의 한 변. 끝이 궤도에 닿을 만큼. */
  tailSize: 12,
  /** 원(접혀 남은 버블)의 지름. */
  discSize: 60,
  /** 궤도 반지름(원 중심에서). 위성 손잡이와 이어진 앱 점이 이 위에 앉는다. */
  orbitRadius: 40,
  /** 위성 손잡이 — 보이는 점의 지름과 누르는 자리의 지름. */
  satelliteSize: 12,
  satelliteHitSize: 24,
  /** 위성 손잡이가 앉는 궤도 각(도, 화면 좌표 — 0 = 오른쪽, 음수 = 위). */
  satelliteAngleDeg: -40,
  /** 이어진 앱 노드를 궤도에 찍는 점 — 지름·최대 개수·첫 각·간격(도). 손잡이 아래쪽으로 늘어선다. */
  orbitDotSize: 6,
  orbitDotMax: 5,
  orbitDotStartDeg: 14,
  orbitDotStepDeg: 17,
  /** 에이전트가 도는 동안 궤도가 한 바퀴 도는 시간(ms). `index.css` 의 `.agent-orbit-spin` 과 같은 값. */
  orbitSpinMs: 14000,
  /** 움직임 줄이기에서 궤도가 한 바퀴 도는 시간(ms) — 멈추지 않고 `REDUCED_MOTION_LOOP_SLOWDOWN` 배 느리게. `index.css` 와 같은 값. */
  orbitSpinReducedMs: 14000 * REDUCED_MOTION_LOOP_SLOWDOWN,
  /** 이름이 궤도 아래로 떨어지는 간격. */
  labelGap: 4,
  /** 위성을 누른 뒤 이만큼(px) 움직여야 끌기다 — 못 넘으면 "누름"(그 자리에 꽃). 손떨림이 줄이 되지 않게. */
  handleDragThreshold: 4,
  /** 위성을 눌러 만든 노드가 노드 오른쪽 끝에서 떨어지는 거리(캔버스 px). */
  spawnGap: 72,
  /** 같은 말풍선에서 거듭 눌러 만든 노드끼리 세로로 띄우는 간격(캔버스 px). */
  spawnStackGap: 16,
  /** 말풍선이 원 쪽에서 펴지는 시간(ms). `prefers-reduced-motion` 이면 0. */
  morphMs: 240,
  /** `작업 중` 말풍선이 원 안으로 들어가고 나오는 시간(ms). `index.css` 의 `.agent-balloon-tuck` 과 같은 값. */
  tuckMs: 260,
} as const;

/** §5.4 #36 (B) — 앱 노드 하나가 참조할 수 있는 에이전트 수 상한. */
export const APP_BUBBLE_LINK_MAX = 8;

/** §5.13 (L) — 앱 노드가 가리키는 작업 문서 열쇠(`AppBubble.ref`) 길이 상한. 앱이 짓는 id 라 이 안에 든다. */
export const APP_BUBBLE_REF_MAX = 200;

/** §5.4 #36 (B) — 위성줄 모양(파일 선·Task Edge 와 일부러 다르다). 구슬은 `stroke-dasharray` 로 path 하나 — 원 요소·필터·마스크 ❌(#31 (K)). 처짐 = 길이 × `sagRatio`. */
export const REF_LINK_STYLE = {
  /** 구슬 지름과 구슬 중심 사이 간격. 흐름 애니메이션 한 칸이 이 간격이다(`index.css` `.ref-bead-flow`). */
  beadSize: 4,
  beadGap: 10,
  /** 구슬 불투명도 — 평시 · 손을 올렸거나 끄는 중. */
  beadOpacity: 0.85,
  beadActiveOpacity: 1,
  /** 구슬을 꿴 실의 두께·불투명도. */
  threadWidth: 1.25,
  threadOpacity: 0.3,
  threadActiveOpacity: 0.55,
  /** 손을 올릴 자리(보이지 않는 넓은 선)의 두께 — 가는 줄만으로는 [연결 끊기]를 부르기 어렵다. */
  hitWidth: 16,
  /** 처짐 비율·하한·상한(px). */
  sagRatio: 0.12,
  sagMin: 6,
  sagMax: 56,
  /** 도는 동안 구슬이 한 칸(beadGap) 흐르는 시간(ms). `index.css` 의 `.ref-bead-flow` 와 같은 값. */
  flowMs: 600,
  /** 움직임 줄이기에서 구슬이 한 칸 흐르는 시간(ms) — 멈추지 않고 `REDUCED_MOTION_LOOP_SLOWDOWN` 배 느리게. `index.css` 와 같은 값. */
  flowReducedMs: 600 * REDUCED_MOTION_LOOP_SLOWDOWN,
  /** 앱 쪽 끝의 도킹 고리 — 반지름·두께. 끄는 중 앱 노드 위에 있으면 `dockActiveRadius`. */
  dockRadius: 4.5,
  dockActiveRadius: 7,
  dockStroke: 1.5,
  /** 고리 속 색(캔버스 바탕과 같은 어둠 — 고리가 구멍처럼 보이게). */
  dockFill: '#0A0C12',
  /** 출발 색을 모를 때(에이전트 색 미상). */
  fallbackColor: '#60A5FA',
} as const;

/**
 * §5.4 #36 (B) — 꽃잎 고르기. 위성을 빈 곳에 놓거나 눌렀을 때 앱들이 그 자리를 가운데로 부채꼴로 핀다.
 * 꽃잎은 끌어온 방향 **앞쪽**으로 펴진다(돌아오는 쪽 ❌ — 줄과 겹친다). 값은 화면 px 다(줌과 무관하게 같은 크기).
 */
export const REF_BLOOM = {
  /** 가운데에서 꽃잎 중심까지. */
  radius: 64,
  /** 꽃잎(원형 단추) 지름. */
  seedSize: 40,
  /** 꽃잎 사이 각(도). 앱이 많으면 `maxSpreadDeg` 안에서 좁아진다. */
  stepDeg: 40,
  maxSpreadDeg: 160,
  /** 화면 가장자리와 띄우는 여백. */
  margin: 12,
  /** 꽃잎이 차례로 피는 간격(ms). */
  staggerMs: 28,
  /** 가운데 고리와 그 아래(꽃잎이 아래로 피면 위) 이름 한 줄 사이. */
  captionGap: 12,
  /** 눌러서 연 꽃의 가운데가 궤도 바깥에서 떨어지는 거리. */
  besideGap: 36,
  /** §5.4 #36 (F) — 고른 노드가 화면 밖으로 삐져 서면 카메라를 밀어 들일 때 화면 가장자리와 띄우는 여백(px). */
  revealMargin: 24,
  /** 그 밀어 들이기의 이동 시간(ms). 줌은 그대로다. */
  revealMs: 240,
} as const;

/** §5.4 #36 (F) — 낙관 생성 노드를 붙드는 시간(ms) — 먼저 출발한 스냅샷에 없어 한 프레임 사라지지 않게. 지나도 없으면 걷는다. */
export const APP_BUBBLE_PENDING_MS = 8000;

/**
 * §5.4 #36 (F) — 앱 위성 화면의 미리보기. 앱이 레지스트리 `thumbnail` 로 굽고 코어가 기억한다.
 * 비용은 "보이는 화면만 · 한 번 굽고 캐시 · 동시 건수 상한" 셋으로 묶는다.
 */
export const APP_THUMB = {
  /** 미리보기 LRU 수(밀려나면 blob URL 회수). 파일 버블 얼굴도 함께 쓴다(§5.1 #2-1 (A)) — 작게 구워 상한을 넉넉히 둬도 된다. */
  cacheMax: 120,
  /** 동시에 굽는 수 — 영상 디코더·WebGL 문맥이 한꺼번에 뜨지 않게. */
  concurrency: 2,
  /** 화면 크기에 곱해 굽는 배율의 상한(고해상 화면에서 흐리지 않게, 그 이상은 낭비). */
  pixelRatioMax: 2,
  /** 소리 파형을 그리려고 통째로 받는 파일의 상한(bytes). 넘으면 파형 없이 아이콘. */
  audioMaxBytes: 48_000_000,
  /** 3D 정지 화면을 찍으려고 통째로 받는 모델의 상한(bytes). */
  modelMaxBytes: 64_000_000,
  /** 파형 막대 수. */
  peakColumns: 48,
  /** 영상 대표 프레임 시각 = 길이 × 이 비율, 최대 `videoSeekMaxSec` 초(첫 프레임은 검은 화면이 흔하다). */
  videoSeekRatio: 0.1,
  videoSeekMaxSec: 1,
  /** 영상 읽기 구간(bytes). 디코더가 끝이 열린 구간(`bytes=N-`)을 청하는데 패키지 앱 fetch 는 응답을 IPC 한 번에 싣는다 — 묶지 않으면 파일 전체가 건너온다. */
  videoChunkBytes: 1_048_576,
  /** 한 장을 굽는 시간 상한(ms). 넘으면 못 구운 것으로 치고 줄을 비운다(멈춘 디코더가 자리를 영영 쥐지 않게). */
  renderTimeoutMs: 20_000,
  /**
   * §5.4 #36 (G) — 굽는 크기를 이 단위(캔버스 px)로 올려 잡는다. 노드 크기를 바꿀 때마다 1px 단위로 다시 굽지 않게 —
   * 같은 칸 안에서 바꾼 크기는 앞서 구운 한 장을 그대로 늘려 쓴다.
   */
  bakeStep: 64,
} as const;

/** §5.13 (X) 39-3 — 늦은 화면(동적 청크)을 기다리는 동안의 뼈대. `delayMs` 를 넘길 때만 띄운다(바로 뜨는 화면 앞에서 번쩍이지 않게). */
export const APP_SHELL_SKELETON = {
  delayMs: 120,
} as const;

/** §5.4 #36 (G) — 앱 노드 크기 하한(형태마다)·상한(캔버스 px). 서버도 상한으로 자른다(PATCH 가 캔버스를 덮는 노드를 만들지 않게). */
export const APP_NODE_RESIZE = {
  nameplateMinWidth: 64,
  nameplateMinHeight: 40,
  screenMinWidth: 176,
  screenMinHeight: 120,
  maxWidth: 1280,
  maxHeight: 960,
} as const;

/**
 * §5.4 #36 (G) — 앱 위성 화면 안에서 바로 하는 조작(재생·돌려 보기·맞춤). 무엇을 하는지는 앱이 레지스트리 `canvasFace` 로
 * 선언하고, 비용의 한도는 여기 한 곳에 둔다.
 */
export const APP_CANVAS_FACE = {
  /**
   * 캔버스에서 바로 틀려고 **통째로 받는** 영상·소리 파일의 상한(bytes). 엘리먼트의 `/api` 요청은 패키지 앱에서 비므로
   * (§5.13 (R-5)) fetch 로 받아 blob URL 로 건다 — 넘으면 받지 않고 "에디터에서 여세요"로 안내한다.
   */
  playMaxBytes: 200_000_000,
  /** 3D 를 돌려 본 뒤 손을 떼고 이만큼(ms) 지나면 WebGL 문맥을 돌려주고 그 각도의 한 장을 정지 화면으로 남긴다. */
  liveIdleMs: 6000,
  /** 끌어 돌리는 감도(도/px — **화면** px 기준이라 캔버스를 키우거나 줄여도 같은 손맛이다). */
  orbitDegPerPx: 0.6,
  /** 위아래로 돌릴 수 있는 한계(도). 넘으면 위아래가 뒤집혀 보인다. */
  orbitPitchLimitDeg: 85,
  /** 자동 회전 속도(도/초). */
  spinDegPerSec: 36,
  /** 이미지 복사가 끝났다는 표시(✓)를 남기는 시간(ms). */
  copiedFlashMs: 1400,
  /** §5.13 (R-10) — 편집 원본을 비추는 노드가 원본 머리(판 번호)만 묻는 간격(ms). 본문은 판이 바뀔 때만 읽는다. */
  sourcePollMs: 5000,
  /** §5.4 #36 (J) ① — 결과 칸 비율을 알린 화면의 기본 결과 칸 면적(캔버스 px², 16:9 기준 240×135). 머리줄·조작줄은 따로 더한다. */
  stageArea: 240 * 135,
  /** 결과 칸 비율(가로/세로)의 하·상한 — 서버도 이 값으로 자른다. */
  stageAspectMin: 0.25,
  stageAspectMax: 4,
  /** 비율 차이가 이 안이면 같은 것으로 본다(다시 적지 않는다). */
  stageAspectEpsilon: 0.005,
  /** §5.4 #36 (J) ② — 장면이 없는 문서를 처음 훑을 때 판본마다 굽는 정지 화면 수. */
  scrubStills: 6,
} as const;

/** §5.4 #36 (H) ② — "연결된 것 위주" 보기에서 에이전트 활동 선을 흐리는 배율. 지우지 않는다("만"이 아니다). #31 강조 배율과 곱해진다. */
export const LINK_VIEW = {
  dimOpacity: 0.18,
  /** 누른 칸을 화면이 붙드는 최대 시간(ms). PATCH 답 뒤 스냅샷이 같은 값을 실으면 먼저 놓는다 — 서버가 끝내 다른 값을 말할 때의 안전망(`APP_BUBBLE_PENDING_MS` 와 같은 창). */
  pendingMs: 8000,
} as const;

/** §5.4 #36 (H) ①-2 — [이전 연결 다시 보기]가 기억하는 연결 한도(§3.2.3). 에이전트마다 한 벌, 넘치면 오래 안 만진 것부터 버린다. */
export const AGENT_LINK_RECORD = {
  /** 한 에이전트가 기억하는 버블 수 — 파일 하나는 그 폴더 사슬까지 몇 장이다. */
  maxEntries: 300,
  /** 도메인 버블 하나가 같이 기억하는 웹 이력 수(버블의 기본 상한과 같다). */
  maxWebEntries: 20,
} as const;

/** §5.4 #36 (H) ③ — 결과 전달로 바뀌기 전 파일을 노드에 남기는 수(지난 결과, 최근 것부터). */
export const APP_BUBBLE_PAST_FILE_MAX = 6;

/** §5.4 #36 (H) ③ — 앱 노드 아래 구슬 줄(연결된 것). 무엇을 띄울지는 앱의 `linkedItems`, 크기·간격·주기 한도는 여기. 길이는 캔버스 px. */
export const APP_LINKED_ITEMS = {
  /** 구슬 지름. */
  beadSize: 22,
  /** 구슬 사이(테두리 사이) 간격. */
  beadGap: 6,
  /** 묶음(장면 · 소재 · 지난 결과) 사이에 더 띄우는 간격. */
  groupGap: 10,
  /** 노드 아래 가장자리에서 구슬 줄(구슬 중심선)까지. */
  dropY: 24,
  /** 한 줄에 보이는 구슬 수 상한 — 넘치면 마지막 자리가 `+N` 이다. */
  maxVisible: 10,
  /** 노드가 마운트된 동안 앱에 다시 묻는 주기(ms). 영상은 판본만 묻고 바뀔 때만 문서를 읽는다. */
  pollMs: 5000,
  /** 한 번 묻는 시간 상한(ms) — 넘으면 그 회차는 건너뛰고 앞 결과를 그대로 둔다. */
  readTimeoutMs: 8000,
  /** 읽은 결과를 기억하는 노드 수(화면 밖에서 돌아오면 바로 보이게 — 넘치면 오래 안 본 것부터). */
  cacheMax: 64,
  /** 구슬을 꿴 실의 불투명도. */
  threadOpacity: 0.35,
  /** §5.4 #36 (J) ⑤ — 장면 알약 폭 = 길이(초) × `pillPxPerSec`, 하·상한 안. 높이는 `beadSize`. */
  pillPxPerSec: 6,
  pillMinWidth: 30,
  pillMaxWidth: 72,
} as const;
