/** 파일 버블의 얼굴과 작업물 별자리(§5.1 #2-1). */
import type { BubbleType, FileFaceKind, FileFaceFamily } from './types.js';
import { WORKSPACE_MEDIA_MIME_BY_EXT, WORKSPACE_CONVERT_VIDEO_EXTENSIONS, WORKSPACE_CONVERT_AUDIO_EXTENSIONS, WORKSPACE_IMAGE_EXTENSIONS } from './workspaceFileKinds.js';

// ─── §5.1 #2-1 — 파일 버블 얼굴 · 작업물 별자리 ───

/** 미디어 MIME 표에서 그 갈래(`video/`·`audio/`·`model/`)의 확장자만 — 표를 두 벌로 들지 않게 펼쳐 쓴다. */
function mediaExtsWithMime(prefix: string): string[] {
  return Object.entries(WORKSPACE_MEDIA_MIME_BY_EXT)
    .filter(([, mime]) => mime.startsWith(prefix))
    .map(([ext]) => ext);
}

/** (A) 파일 얼굴 종류 표(판정은 `fileFaceKindOf`) — 확장자→앱 표가 아니다(앱은 레지스트리 선언, §5.13 (R-1)). 미디어는 기존 표를 펼친다(두 벌 ❌). 앞 갈래가 이긴다. `.ts` 는 코드다. */
export const FILE_FACE_EXTENSIONS: Readonly<Record<Exclude<FileFaceKind, 'other'>, readonly string[]>> = {
  video: [
    ...mediaExtsWithMime('video/'), '.mkv', '.3gp', '.3g2', ...WORKSPACE_CONVERT_VIDEO_EXTENSIONS,
    // §5.1 #2-1 (G) ⑥ — 날 스트림 · 카메라 RAW · 모션 그래픽 · 편집 원본(미리보기 없이 갈래 아이콘).
    '.y4m', '.h264', '.h265', '.hevc', '.ivf', '.braw', '.r3d', '.lottie', '.riv',
    '.prproj', '.aep', '.aepx', '.drp', '.veg', '.mogrt',
  ],
  audio: [
    ...mediaExtsWithMime('audio/'), ...WORKSPACE_CONVERT_AUDIO_EXTENSIONS, '.mid', '.midi',
    // §5.1 #2-1 (G) ⑥ — 그 밖의 소리 · 트래커 · 사운드폰트 · DAW 원본 · 악보 앱 원본.
    '.caf', '.aifc', '.w64', '.rf64', '.bwf', '.mp2', '.ac3', '.eac3', '.spx', '.gsm', '.voc', '.snd',
    '.xm', '.it', '.s3m', '.sf2', '.sf3', '.sfz',
    '.als', '.flp', '.logicx', '.rpp', '.cpr', '.song', '.band', '.aup3', '.sesx', '.mmp', '.mscz', '.gp5', '.gpx',
  ],
  image: [
    ...WORKSPACE_IMAGE_EXTENSIONS,
    // 우리가 그리지 못하는 사진·디자인 원본도 "사진"이다 — 미리보기 없이 얼굴(색·글리프)만 쓴다.
    '.tif', '.tiff', '.heic', '.heif', '.psd', '.psb', '.tga', '.exr', '.hdr', '.dds', '.raw', '.cr2', '.cr3',
    '.nef', '.arw', '.dng', '.orf', '.rw2', '.xcf', '.ai', '.eps', '.sketch', '.fig', '.kra',
    // §5.1 #2-1 (G) ⑥ — 그 밖의 그림 · GPU 텍스처 · 재질 그래프 · 그림 원본.
    '.jxl', '.jp2', '.j2k', '.qoi', '.ppm', '.pgm', '.pbm', '.pnm', '.pcx', '.icns', '.cur', '.svgz',
    '.ktx', '.ktx2', '.basis', '.sbs', '.sbsar',
    '.ora', '.pdn', '.clip', '.procreate', '.afphoto', '.afdesign', '.cdr', '.aseprite',
  ],
  model: [
    ...mediaExtsWithMime('model/'), '.obj', '.stl', '.ply', '.fbx', '.usd', '.usda', '.usdc', '.usdz', '.abc',
    '.blend', '.max', '.ma', '.mb', '.c4d', '.3ds', '.x3d', '.vrm',
    // §5.1 #2-1 (G) ⑥ — 저작 원본 · CAD · 건축 · 아바타 · 점구름 · 가우시안 스플랫.
    '.blend1', '.step', '.stp', '.iges', '.igs', '.skp', '.ifc', '.wrl', '.pmx', '.pmd', '.lwo',
    '.hip', '.hiplc', '.hipnc', '.hda', '.ztl', '.zpr', '.spp', '.splat', '.ksplat', '.spz', '.las', '.laz', '.e57', '.pcd',
  ],
  subtitle: [
    '.srt', '.vtt', '.ass', '.ssa', '.sbv', '.lrc', '.ttml', '.dfxp',
    // §5.1 #2-1 (G) ⑥ — 국내에서 흔한 SAMI · 디스크 자막 · 방송·애플 자막.
    '.smi', '.sami', '.sub', '.sup', '.scc', '.itt',
  ],
  font: ['.ttf', '.otf', '.ttc', '.woff', '.woff2', '.eot', '.fon', '.fnt'],
  code: [
    '.ts', '.tsx', '.mts', '.cts', '.js', '.jsx', '.mjs', '.cjs', '.py', '.rb', '.php', '.go', '.rs', '.java', '.kt',
    '.kts', '.scala', '.swift', '.m', '.mm', '.c', '.h', '.cc', '.cpp', '.cxx', '.hpp', '.hh', '.cs', '.fs', '.vb',
    '.lua', '.dart', '.r', '.jl', '.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.bat', '.cmd', '.html', '.htm',
    '.css', '.scss', '.sass', '.less', '.styl', '.vue', '.svelte', '.astro', '.glsl', '.hlsl', '.wgsl', '.vert',
    '.frag', '.comp', '.shader', '.cginc', '.gd', '.gdshader', '.sql', '.graphql', '.gql', '.ex', '.exs', '.erl',
    '.hs', '.clj', '.elm', '.zig', '.nim', '.sol', '.asm', '.wat', '.ipynb',
    // §5.1 #2-1 (G) ⑥ — 셰이더 · 3D 툴 스크립트 · 크리에이티브 코딩 · 소리 코딩.
    '.osl', '.metal', '.geom', '.tesc', '.tese', '.mel', '.ms', '.mcr', '.vex', '.scad', '.pde', '.ino',
    '.sc', '.scd', '.ck', '.csd', '.orc', '.sco', '.ly', '.tidal',
  ],
  data: [
    '.json', '.jsonc', '.json5', '.jsonl', '.ndjson', '.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env',
    '.xml', '.csv', '.tsv', '.plist', '.properties', '.lock', '.mtl', '.proto', '.prisma',
    // §5.1 #2-1 (G) ⑥ — 배열·표 · DB · 색 보정 LUT · 편집 타임라인 · 악보 · 동작 · 3D 출력 · 재질 · 곁 정보 · 모델 가중치.
    '.npy', '.npz', '.h5', '.hdf5', '.parquet', '.db', '.sqlite', '.sqlite3', '.xlsx', '.xls', '.ods', '.numbers',
    '.cube', '.3dl', '.edl', '.otio', '.fcpxml', '.kdenlive', '.mlt', '.musicxml', '.mxl', '.bvh', '.vmd', '.gcode',
    '.mtlx', '.xmp', '.safetensors', '.ckpt', '.pt', '.pth', '.onnx', '.gguf',
  ],
  doc: [
    '.md', '.mdx', '.markdown', '.txt', '.rst', '.adoc', '.org', '.tex', '.pdf', '.rtf', '.doc', '.docx', '.odt',
    '.hwp', '.hwpx', '.pages', '.epub', '.log',
    // §5.1 #2-1 (G) ⑥ — 대본 · Typst · 슬라이드.
    '.fountain', '.fdx', '.typ', '.pptx', '.ppt', '.odp',
  ],
};

/**
 * §5.1 #2-1 (G) ⑤ — 종류마다의 **기본 갈래**. 아래 갈래 표에 없는 확장자는 이 갈래(그 종류의 종전 글리프)다.
 */
export const FILE_FACE_BASE_FAMILY: Readonly<Record<FileFaceKind, FileFaceFamily>> = {
  video: 'video',
  image: 'image',
  audio: 'audio',
  model: 'model',
  code: 'code',
  data: 'data',
  doc: 'doc',
  subtitle: 'subtitle',
  font: 'font',
  other: 'other',
};

/**
 * §5.1 #2-1 (G) ⑤ — **갈래 표**(소문자, 마침표 포함). 판정은 `fileFaceFamilyOf` 한 곳이고 앞 갈래가 이긴다.
 * 갈래는 아이콘만 정한다 — 종류(`FILE_FACE_EXTENSIONS`)와 다른 축이라 `.musicxml`(데이터 종류)도 악보 아이콘이다.
 * 기본 갈래(종류와 같은 이름)는 적지 않는다.
 */
export const FILE_FACE_FAMILY_EXTENSIONS: Readonly<Partial<Record<FileFaceFamily, readonly string[]>>> = {
  // 영상
  videoRaw: ['.braw', '.r3d', '.y4m', '.h264', '.h265', '.hevc', '.ivf'],
  motion: ['.lottie', '.riv'],
  videoProject: ['.prproj', '.aep', '.aepx', '.drp', '.veg', '.mogrt'],
  // 그림
  vector: ['.svg', '.svgz', '.ai', '.eps', '.cdr', '.afdesign'],
  photoRaw: ['.raw', '.cr2', '.cr3', '.nef', '.arw', '.dng', '.orf', '.rw2'],
  hdr: ['.exr', '.hdr'],
  texture: ['.ktx', '.ktx2', '.basis', '.dds', '.tga'],
  material: ['.sbs', '.sbsar', '.mtlx'],
  layered: ['.psd', '.psb', '.xcf', '.kra', '.ora', '.pdn', '.clip', '.procreate', '.afphoto', '.sketch', '.fig', '.aseprite'],
  icon: ['.ico', '.icns', '.cur'],
  // 소리
  sequence: ['.mid', '.midi', '.xm', '.it', '.s3m'],
  soundfont: ['.sf2', '.sf3', '.sfz'],
  daw: ['.als', '.flp', '.logicx', '.rpp', '.cpr', '.song', '.band', '.aup3', '.sesx', '.mmp'],
  score: ['.mscz', '.gp5', '.gpx', '.musicxml', '.mxl', '.ly'],
  // 3D
  scene: ['.usd', '.usda', '.usdc', '.usdz', '.abc'],
  modelSource: ['.blend', '.blend1', '.max', '.ma', '.mb', '.c4d', '.hip', '.hiplc', '.hipnc', '.hda', '.ztl', '.zpr', '.spp', '.skp'],
  cad: ['.step', '.stp', '.iges', '.igs', '.ifc'],
  avatar: ['.vrm', '.pmx', '.pmd'],
  pointCloud: ['.las', '.laz', '.e57', '.pcd'],
  splat: ['.splat', '.ksplat', '.spz'],
  motionData: ['.bvh', '.vmd'],
  // 자막
  lyrics: ['.lrc'],
  // 코드
  shader: ['.glsl', '.hlsl', '.wgsl', '.vert', '.frag', '.comp', '.shader', '.cginc', '.gdshader', '.osl', '.metal', '.geom', '.tesc', '.tese'],
  shell: ['.sh', '.bash', '.zsh', '.fish', '.ps1', '.psm1', '.bat', '.cmd'],
  notebook: ['.ipynb'],
  web: ['.html', '.htm', '.css', '.scss', '.sass', '.less', '.styl', '.vue', '.svelte', '.astro'],
  // 데이터
  table: ['.csv', '.tsv', '.xlsx', '.xls', '.ods', '.numbers', '.parquet', '.npy', '.npz', '.h5', '.hdf5'],
  database: ['.db', '.sqlite', '.sqlite3'],
  config: ['.yaml', '.yml', '.toml', '.ini', '.cfg', '.conf', '.env', '.properties', '.plist'],
  lut: ['.cube', '.3dl'],
  timeline: ['.edl', '.otio', '.fcpxml', '.kdenlive', '.mlt'],
  weights: ['.safetensors', '.ckpt', '.pt', '.pth', '.onnx', '.gguf'],
  // 문서
  pdf: ['.pdf'],
  slides: ['.pptx', '.ppt', '.odp'],
  screenplay: ['.fountain', '.fdx'],
  log: ['.log'],
  // 기타 — 종류 표에는 없는 것(얼굴은 `other`)도 갈래는 말한다.
  archive: ['.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.zst', '.lz', '.lz4', '.lzma', '.zipx'],
};

/** (A) 버블 안에 미리보기를 굽는 **미디어** 얼굴 — 이 넷만 렌즈가 된다. */
export const FILE_FACE_MEDIA_KINDS: ReadonlySet<FileFaceKind> = new Set<FileFaceKind>(['video', 'image', 'audio', 'model']);

/** (A) 얼굴 기본색 — 미디어는 그 확장자를 선언한 앱의 색이 이기고 이 값은 선언이 없을 때(psd 등)만. 그 밖은 §2.2 파일 보라 계열에서 명도만 가른다. */
export const FILE_FACE_STYLES: Readonly<Record<FileFaceKind, { readonly color: string; readonly glow: string }>> = {
  video: { color: '#2B3243', glow: '#9FB0CF' },
  image: { color: '#3A3024', glow: '#E2C08F' },
  audio: { color: '#1F3A3C', glow: '#86D0C4' },
  model: { color: '#2E2944', glow: '#B6A4E6' },
  code: { color: '#8B5CF6', glow: '#C4B5FD' },
  data: { color: '#7C5CE0', glow: '#BFB0F5' },
  doc: { color: '#6B63B5', glow: '#C2BCEB' },
  subtitle: { color: '#5E6AB0', glow: '#B7BFE9' },
  font: { color: '#8A5CC9', glow: '#D2B8F0' },
  other: { color: '#8B5CF6', glow: '#C4B5FD' },
};

/** (A) 얼굴 기하 — 크기 하한은 `calcBubbleSize` 한 곳이 읽어 렌더·배치·선 끝점이 같은 자를 쓴다. */
export const FILE_FACE = {
  /** 미디어 얼굴 지름 하한(px) — 그림이 읽혀야 한다. */
  mediaMinSize: 56,
  /** 영상 렌즈 둘레의 네모 구멍 수(필름 퍼포레이션을 원으로 감은 것). */
  sprocketCount: 12,
  /** 소리 방사형 파형의 막대 수(구운 파형을 이 수로 다시 뽑는다). */
  radialBars: 40,
  /** 이름 줄을 원 아래로 띄우는 거리(px). */
  captionGap: 3,
  /** 원 아래 이름 줄의 높이(px) — `FileFaceRim` 의 `leading-[14px]` 와 같은 값(묶음 안 배치가 이 줄까지 몸으로 친다). */
  captionLineHeight: 14,
  /** 원 아래 이름 줄의 최대 폭 — 지름의 `ratio` 배, 작은 원이라도 `min` px(`FileFaceRim` 과 묶음 안 배치가 같은 값을 읽는다). */
  captionMaxWidth: { ratio: 1.8, min: 96 },
  /** 중심 둘레 궤도 점선의 투명도. */
  orbitOpacity: 0.32,
} as const;

/** (B) 미디어 중심의 순위 — 한 파일이 둘 이상의 중심에 걸리면 높은 쪽으로 간다. */
export const CONSTELLATION_HUB_RANK: Readonly<Record<'video' | 'model' | 'audio' | 'image', number>> = {
  video: 4,
  model: 3,
  audio: 2,
  image: 1,
};

/** (B) 재료 미디어 — 이 종류는 저 종류 중심의 재료로 들어갈 수 있다(순위가 높은 쪽으로만). */
export const CONSTELLATION_INGREDIENT_OF: Readonly<Record<'image' | 'audio' | 'model', readonly ('video' | 'model')[]>> = {
  image: ['video', 'model'],
  audio: ['video'],
  model: ['video'],
};

/** (B) **같은 폴더만으로** 묶이는 곁 파일 종류. 코드는 여기 없다 — `src/` 의 로고 하나가 컴포넌트 전부를 삼키지 않게. */
export const CONSTELLATION_SIDECAR_KINDS: ReadonlySet<FileFaceKind> = new Set<FileFaceKind>(['data', 'doc', 'subtitle', 'font']);

/**
 * (B) 이름 갈래·같은 이름 판정에서 빼는 흔한 낱말. 이것들이 같다고 같은 작업물은 아니다
 * (`index.html` 과 `index.png`, `main.ts` 와 `main.wav`).
 */
export const CONSTELLATION_STOP_TOKENS: ReadonlySet<string> = new Set([
  'index', 'main', 'app', 'test', 'tests', 'spec', 'src', 'lib', 'util', 'utils', 'file', 'files', 'new', 'old',
  'copy', 'temp', 'tmp', 'out', 'output', 'input', 'default', 'final', 'draft', 'the', 'and', 'readme', 'style',
  'styles', 'image', 'img', 'asset', 'assets', 'data', 'config', 'types', 'common', 'base', 'untitled',
]);

/** (C) 내용 언급을 읽는 글 파일 중 종류가 3D 인 것(텍스트로 된 모델·재질 형식). 나머지 3D 는 바이너리라 읽지 않는다. */
export const CONSTELLATION_SCAN_MODEL_EXTENSIONS: readonly string[] = ['.gltf', '.obj', '.dae'];

/** (C) 글 종류여도 읽지 않는 것 — 바이너리 문서(앞부분이 압축·이진이다)와 잠금 파일(크고 남의 이름만 가득하다). */
export const CONSTELLATION_SCAN_SKIP_EXTENSIONS: readonly string[] = [
  '.pdf', '.doc', '.docx', '.odt', '.hwp', '.hwpx', '.pages', '.epub', '.lock',
];

/** (B)(C)(D) 작업물 별자리의 수치 — 점수는 `ConstellationReason` 의 근거별 세기다. */
export const CONSTELLATION = {
  /** 한 중심이 거느리는 위성 상한. 넘치는 것은 원래 부모 곁에 남는다(화면) · 오래된 것부터 뺀다(서버 위성 상한). */
  moonMax: 8,
  /** 이 점수 아래면 묶지 않는다. */
  minScore: 20,
  /** 이름 갈래로 치는 낱말의 최소 글자 수(라틴·숫자). */
  familyTokenMin: 3,
  /** 한글·한자·가나가 든 낱말은 한 글자에 뜻이 더 담겨 두 글자부터 친다(영상·배경·로고). */
  familyTokenMinCjk: 2,
  score: {
    appResult: 140,
    /**
     * (F) ④ — 그 앱 노드의 작업 중에 생긴 파일(앱 작업 보기에서만 넘어온다). 앱 결과 아래 · 소재 위 —
     * 다른 노드가 결과로 선언한 파일은 그 노드에 남고, 언급·이름 같은 약한 근거는 작업 귀속을 이기지 못한다.
     */
    appWork: 135,
    appPart: 120,
    appPartFolder: 110,
    mention: 100,
    sameStem: 60,
    chain: 50,
    stemFamily: 30,
    sameFolder: 20,
  },
  /** 한 번에 판정하는 파일 수 상한 — 넘으면 최근 것만 본다(판정 비용이 파일 수의 제곱으로 자라지 않게). */
  planMaxFiles: 600,
  /** (C) 글 파일에서 읽는 앞부분 크기(bytes). */
  scanMaxBytes: 262_144,
  /** (C) 동시에 읽는 파일 수. */
  scanConcurrency: 2,
  /** (C) 기억해 두는 파일 수(§3.2.4 F′ — 다시 만들 수 있는 파생물). */
  scanCacheMax: 2_000,
  /** (C) 한 파일에서 뽑는 이름 낱말 상한. */
  scanTokenMax: 256,
  /** (C) 한 파일이 가리키는 파일 수 상한(스냅샷에 싣는 id). */
  mentionMax: 32,
} as const;

/** §5.4 #36 (C) 연결 강제의 상한 — 도구 호출을 붙잡는 자리라 스크립트 추적을 묶는다. */
export const APP_LINK_GATE = {
  scriptMaxChars: 256 * 1024,
  scriptFollowDepth: 3,
  scriptFollowFiles: 16,
  scriptFollowProbes: 64,
  pointedSessionsMax: 512,
} as const;

/**
 * §5.1 #2-1 (F) · §5.4 #36 (I) — **앱 작업물**(앱과 연결해 한 일의 파일)의 수치. 귀속은 서버(`appWork` 꼬리표),
 * 보기는 클라(`appWorkView.ts`)가 하고 둘 다 이 표를 본다.
 */
export const APP_WORK = {
  /** 명령 한 건이 싣는 앱 노드 수 상한(`QueuedCommand.appNodeIds`). */
  commandNodeMax: 8,
  /** 파일 노드 하나가 드는 앱 꼬리표 수 상한 — 넘으면 오래된 것부터 뺀다. */
  nodeTagMax: 4,
  /** (F) ⑦ — 이름 끝 번호만 다른 같은 확장자 파일이 이 수 이상이면 위성 하나로 묶는다. */
  sequenceMin: 3,
  /** (F) ③ 작업 폴더 훑기 — Bash 가 끝나고 이만큼 기다렸다가 훑는다(이어 도는 명령을 한 번에). */
  scanDelayMs: 400,
  /** (F) ③ — 한 번에 훑는 폴더 수 · 파일 수 · 깊이(시작 폴더가 0). */
  scanFolderMax: 8,
  scanFileMax: 200,
  scanDepthMax: 3,
  /** (F) ③ — 명령 글에서 폴더 후보로 보는 경로 낱말 수 상한. */
  scanCommandPathMax: 4,
  /** §5.4 #36 (L) — 마지막 앱 작업 뒤 결과 없는 화면의 작업 폴더를 지켜보는 시간(긴 렌더·음성 생성을 덮는다). */
  previewWatchMs: 3 * 60 * 60_000,
  /** §5.4 #36 (L) — 이만큼 안 바뀐 파일만 고른다(쓰는 중인 미완성 파일은 풀리지 않는다). */
  previewSettleMs: 5_000,
  /** §5.4 #36 (L) — 노드 한 번의 감시가 보는 폴더 항목 수 상한. */
  previewScanEntryMax: 4_000,
  /** §5.4 #36 (L) — 노드가 기억하는 기준 자리 수(최근 것이 남는다). */
  previewAnchorMax: 16,
  /** (F) ③ — 훑지 않는 폴더 이름(정확히 같은 이름 · 대소문자 그대로). */
  scanSkipDirs: [
    '.git', 'node_modules', '.vibisual', '__pycache__', '.venv', 'venv', '.next', '.turbo', '.cache', '.idea', '.vscode',
    '.svn', '.hg', 'bower_components', '.pnpm-store', '.yarn',
  ] as readonly string[],
  /** (F) ⑤ — 위성이 앉는 위쪽 반원(라디안 · 화면 좌표: 0 = 3시, π/2 = 6시). 9시(π) → 12시(1.5π) → 3시(2π). */
  seatArcFrom: Math.PI,
  seatArcTo: Math.PI * 2,
  /** (F) ⑤ — 앱 노드 둘레 타원 궤도의 불투명도. */
  orbitOpacity: 0.3,
  /** (F) ⑥ — 작업 위성 테(앱 색)의 두께(캔버스 px). */
  ringWidth: 2,
  /** (F) ⑦⑧ · (I) — 툴팁에 적는 이름 목록 상한(넘치면 "…외 N"). */
  tooltipNameMax: 12,
  /**
   * §5.1 #2-1 (F) — 앱 노드가 파일 위성을 거느리는가. false 면 앱 연결이 에이전트의 파일·폴더 표시를 바꾸지 않는다
   * (앱 노드 별자리·앱 작업 보기·파일 선 흐림·보기 전환이 함께 꺼진다). 서버 `appWork` 꼬리표는 그대로 쌓인다.
   */
  nodeHoldsFiles: false,
} as const;

/**
 * §5.1 #2-1 (G) — **미리보기 성능 기준**. 앱을 무겁게 하는 미리보기는 굽지 않고 갈래 아이콘으로 둔다.
 * 판정은 shared `previewPolicy.ts`(파일·크기) 와 클라 `previewBudget.ts`(화면·한눈·시각) 둘이 이 표 하나를 본다.
 */
export const PREVIEW_POLICY = {
  /** ① 파일 기준 — 종류별 크기 상한(bytes). 영상은 구간 읽기라 상한이 없다(표에 없다). */
  maxBytes: {
    /** 래스터 그림 — 통째로 받아 해독한다. */
    image: 16_000_000,
    /** 벡터 그림 — 그리는 비용이 메인 스레드다. */
    svg: 1_000_000,
    /** 압축 소리(mp3·m4a·ogg·opus…) ≈ 16분. */
    audioCompressed: 16_000_000,
    /** PCM·무손실 소리(wav·flac·aiff…). */
    audioPcm: 48_000_000,
    /** 3D 정지 화면 — 읽기·파싱·GPU 올리기가 메인 스레드다. 끌어 돌려 보기는 `APP_THUMB.modelMaxBytes`. */
    model: 8_000_000,
  },
  /** ① — PCM·무손실로 보는 소리 확장자. 나머지 소리는 압축으로 본다(더 작은 상한). */
  audioPcmExtensions: ['.wav', '.flac', '.aiff', '.aif', '.aifc', '.w64', '.rf64', '.bwf', '.caf'] as readonly string[],
  /** ① — 그림 크기를 알려고 머리만 읽는 바이트(구간 요청). */
  headerBytes: 65_536,
  /** ① — 그림 픽셀 상한(가로×세로). 넘으면 아이콘 — 해독 메모리가 픽셀 × 4 바이트다. */
  imageMaxPixels: 40_000_000,
  /** ① — 소리 파형을 푸는 표본률(Hz). 48칸 파형에는 충분하고 해독 메모리가 44.1kHz 의 약 1/15 이다. */
  audioDecodeSampleRate: 3000,
  /** ② 화면 기준 — 화면에서 이 지름(px)보다 작으면 굽지도 그리지도 않는다. */
  minScreenPx: 28,
  /** ② — 아이콘이던 것을 다시 미리보기로 켜는 문턱(깜빡임 방지). */
  showScreenPx: 34,
  /** ② — 구슬 안 미리보기(지름 `APP_LINKED_ITEMS.beadSize` − 2)의 문턱 — 제 크기에 맞춘다(배율 1 에서 보인다). */
  beadMinScreenPx: 15,
  beadShowScreenPx: 19,
  /** ③ 한눈 기준 — 한 화면에 동시에 그리는 미리보기 수 상한. */
  maxOnScreen: 24,
  /** ④ 시각 기준 — 캔버스가 멈추고 이만큼 지나야 새로 굽기 시작한다(ms). */
  idleAfterMotionMs: 250,
  /** ④ — 종류별 동시 굽기 수(전체 상한은 `APP_THUMB.concurrency`). */
  laneConcurrency: { image: 2, video: 1, audio: 1, model: 1 },
  /** ④ — 줄에 서고 이만큼 지나도록 아무도 보지 않으면 시작 전에 버린다(ms). */
  staleQueuedMs: 1_500,
} as const;

/**
 * §5.13 (R-9) — 그림 **보기 창**이 필요한 만큼만 풀고 안 보면 내려놓는 기준. 판단은 클라 `imageViewPlan.ts`(순수) 한 곳이다.
 * 너비는 전부 **장치 픽셀**(CSS px × 화면 배율)로 비교한다.
 */
export const IMAGE_VIEW = {
  /** 미리보기(창에 맞춘 저화질) 너비를 이 단위로 올려 잡는다 — 창을 조금씩 키울 때마다 다시 풀지 않게. */
  previewStepPx: 256,
  /** 원본 너비가 미리보기 너비의 이 배 이하면 미리보기 없이 원본을 바로 푼다(두 번 풀 이득이 없다). */
  directMaxRatio: 1.5,
  /** 보이는 배율이 미리보기보다 이 배 넘게 촘촘해야 하면 원본을 푼다. */
  fullAboveRatio: 1.1,
  /** 미리보기로 충분해진 뒤(필요 너비 ≤ 미리보기 너비) 이만큼 지나면 원본을 놓는다(ms) — 확대·축소를 오가며 다시 풀지 않게. */
  fullReleaseDelayMs: 1_500,
  /** 창이 숨은(다른 탭 · 최소화) 지 이만큼 지나면 받은 바이트 · 미리보기 · 원본을 다 놓는다(ms). 다시 보이면 다시 받는다. */
  hiddenReleaseMs: 5_000,
  /** 창이 커져 미리보기를 다시 풀기 전에 기다리는 시간(ms) — 창 가장자리를 끄는 동안 매 프레임 풀지 않게. */
  regrowDebounceMs: 200,
} as const;

/** 안에 들어갈 수 있는 폴더 버블 타입 — §9 폴더 스코프드 스냅샷이 한 칸 앞 `children` 까지 실어 드릴다운이 즉시 열린다. `pipeline` 은 `pipelineChildren` 으로 그려 뺀다. */
export const FOLDER_BUBBLE_TYPES: ReadonlySet<BubbleType> = new Set<BubbleType>([
  'internal_folder',
  'external_folder',
  'worktree',
]);
