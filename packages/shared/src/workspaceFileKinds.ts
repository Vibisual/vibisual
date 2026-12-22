/** 작업 폴더 파일 하나를 무엇으로 여는가 — 상한·그림·영상·변환(§5.5 #17-27 · §5.13). */
import type { WorkspacePathKind } from './types.js';

// ─── IDE 워크스페이스 탐색기 (§5.5 #17-19) ───

/** 한 겹에서 넘기는 엔트리 상한(`node_modules` 가 사이드바를 얼리지 않게). 넘치면 자르고 `truncated`(가상화 ❌). */
export const WORKSPACE_DIR_ENTRY_MAX = 500;

// ─── IDE 내장 편집창 (§5.5 #17-27) ───

/**
 * 편집창이 통째로 읽어 들이는 파일 크기 상한(bytes).
 * 넘으면 앞부분만 담아 **읽기 전용**으로 열고 잘렸다는 사실을 그 자리에 적는다 —
 * 잘린 본문을 저장하면 원본 뒷부분이 사라지기 때문이다.
 */
export const WORKSPACE_FILE_MAX_BYTES = 2_000_000;
/** 그 파일을 저장하는 요청 본문의 상한 — 따옴표·역슬래시·줄바꿈은 JSON 에서 두 글자가 되고, 나머지 칸(경로·지문)에 여유를 둔다. */
export const WORKSPACE_FILE_JSON_MAX_BYTES = WORKSPACE_FILE_MAX_BYTES * 2 + 64 * 1024;

/**
 * 편집창에 동시에 열어 두는 탭 상한.
 * 넘으면 **저장할 것이 없는(= 안 고친) 가장 오래된 탭**부터 밀어낸다(고치던 파일은 밀리지 않는다).
 */
export const IDE_EDITOR_MAX_TABS = 12;

/** §5.5 #17-27 ⑯ — 편집창이 접어 두는 세션 수 상한(키 개수 캡). 넘치면 가장 오래전에 떠난 세션부터 버린다. */
export const IDE_EDITOR_TAB_SCOPE_MAX = 12;

/** 편집창 폭(px) — 기본값과 드래그 허용 범위. */
export const IDE_EDITOR_WIDTH = { DEFAULT: 520, MIN: 280, MAX: 1400 } as const;

// ─── §5.5 #17-27 ⑭ · #17-25 ④-1 — 편집창이 그림으로 여는 파일 ───

/** 편집창이 그림으로 여는 확장자(소문자·마침표 포함). 스니핑 없이 확장자로 — 틀려도 "안 그려짐"뿐. */
export const WORKSPACE_IMAGE_EXTENSIONS: readonly string[] = [
  '.png',
  '.jpg',
  '.jpeg',
  '.gif',
  '.webp',
  '.svg',
  '.bmp',
  '.avif',
  '.ico',
  // §5.1 #2-1 (G) ⑦ — 브라우저가 그대로 푸는 이름만 다른 형식(JPEG 의 다른 확장자 · 움직이는 PNG).
  '.jfif',
  '.jpe',
  '.apng',
];

/** §5.5 #17-25 ④-1 — 주석을 구워 덮어쓸 수 있는 확장자 = `canvas.toBlob` 이 실제로 인코딩하는 것만(나머지는 조용히 PNG 가 돼 확장자와 내용이 어긋난다). */
export const WORKSPACE_IMAGE_BAKEABLE_EXTENSIONS: readonly string[] = ['.png', '.jpg', '.jpeg', '.webp'];

/** 미리보기 이미지 상한(bytes). 텍스트 상한과 따로 — 읽기 전용이라 위험이 없고 4K 스크린샷은 예사로 5MB 다. */
export const WORKSPACE_IMAGE_MAX_BYTES = 32_000_000;

/** 확장자 → MIME. 미리보기 응답의 `Content-Type` 과 굽기 대상 형식이 같은 표를 본다. */
export const WORKSPACE_IMAGE_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.bmp': 'image/bmp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.jfif': 'image/jpeg',
  '.jpe': 'image/jpeg',
  '.apng': 'image/apng',
};

/** 경로에서 소문자 확장자를 뽑는다(마침표 포함, 없으면 빈 문자열). 구분자는 `/`·`\` 둘 다. */
export function workspaceFileExt(filePath: string): string {
  const name = filePath.split(/[/\\]/).pop() ?? '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** 그림으로 열 수 있는 확장자인가. */
export function isWorkspaceImagePath(filePath: string): boolean {
  return WORKSPACE_IMAGE_EXTENSIONS.includes(workspaceFileExt(filePath));
}

/** 주석본을 **같은 형식으로 구워** 덮어쓸 수 있는가(§5.5 #17-25 ④-1). */
export function isWorkspaceImageBakeable(filePath: string): boolean {
  return WORKSPACE_IMAGE_BAKEABLE_EXTENSIONS.includes(workspaceFileExt(filePath));
}

/** 확장자에 맞는 MIME. 표에 없으면 `application/octet-stream`. */
export function workspaceImageMime(filePath: string): string {
  return WORKSPACE_IMAGE_MIME_BY_EXT[workspaceFileExt(filePath)] ?? 'application/octet-stream';
}

// ─── §5.13 (R) — 워크스페이스 파일 하나를 무엇으로 여는가 ───
// 클릭 지점마다 판정하면 같은 파일이 다르게 열린다 — 갈림은 아래 함수 하나. 확장자→앱 표는 코어가 들지 않고 앱 선언을 인자로 받는다(§5.13 (R-1)·(P)).

/** 파일·폴더 하나를 눌렀을 때 갈리는 일곱 갈래. */
export type WorkspaceOpenAction =
  /** 내장 텍스트 편집창(§5.5 #17-27 ②). */
  | 'editor'
  /** 내장 그림 미리보기(⑭). */
  | 'image'
  /** 내장 PDF 뷰어(Chromium 이 싣고 다니는 것을 그대로 쓴다). */
  | 'pdf'
  /** 내부 앱 창(§5.13 — 영상·음악·3D). */
  | 'app'
  /** 변환한 뒤 내부 앱 창((R-8) — 우리 엔진이 못 읽는 영상·소리). */
  | 'convert'
  /** 실행 세션(⑬ (h)). */
  | 'run'
  /** OS 연결 프로그램(⑬ (i) · §5.13 (R-6)). */
  | 'external'
  /** 시스템 탐색기 — 폴더. */
  | 'folder';

/** 앱이 스스로 선언하는 "내가 여는 확장자"(소문자, 마침표 포함). */
export interface WorkspaceOpenAppClaim {
  readonly appId: string;
  readonly opens: readonly string[];
}

/** 어디로 보낼지 + (앱이면) 어느 앱인지. */
export interface WorkspaceOpenPlan {
  readonly action: WorkspaceOpenAction;
  /** `action === 'app'` 일 때만 있다. */
  readonly appId?: string;
  /** `action === 'convert'` 일 때 — 변환 결과가 영상인지 소리인지((R-8)). */
  readonly convertTo?: MediaConvertKind;
}

/** 내장 PDF 뷰어가 받는 확장자. */
export const WORKSPACE_PDF_EXTENSIONS: readonly string[] = ['.pdf'];

/** OS 연결 프로그램으로 넘기는 확장자(§5.13 (R-6)) — 우리가 흉내 내지 않는 것(압축·폰트 등). **`.ts` 는 없다** — 영상 컨테이너보다 TypeScript 다. */
export const WORKSPACE_EXTERNAL_EXTENSIONS: readonly string[] = [
  // 압축·패키지
  '.zip', '.7z', '.rar', '.tar', '.gz', '.tgz', '.bz2', '.tbz2', '.xz', '.txz', '.zst', '.lz', '.lz4', '.lzma',
  '.cab', '.iso', '.dmg', '.deb', '.rpm', '.apk', '.jar', '.war', '.whl', '.nupkg', '.msix', '.msi', '.pkg', '.xpi', '.crx', '.zipx',
  // 폰트
  '.ttf', '.otf', '.ttc', '.woff', '.woff2', '.eot', '.fon', '.fnt',
  // 오피스·전자책 — 우리가 그리지 않는 문서
  '.doc', '.docx', '.docm', '.odt', '.rtf', '.hwp', '.hwpx', '.pages', '.wpd', '.wps', '.msg',
  '.xls', '.xlsx', '.xlsm', '.ods', '.numbers', '.ppt', '.pptx', '.pptm', '.odp', '.key',
  '.epub', '.mobi', '.azw3', '.djvu', '.xps', '.one',
  // 데이터·DB
  '.db', '.sqlite', '.sqlite3', '.mdb', '.accdb', '.parquet', '.pdb', '.dbf',
  // 영상·소리는 여기 없다 — (R-8) 이 가져갔다(변환하면 우리 안에서 열리므로).
  //   단 **mid·midi 만 예외**로 남는다: 악보라서 변환으로도 소리가 되지 않는다(신시사이저가 필요).
  '.mid', '.midi',
  // 디자인 원본·우리가 안 그리는 이미지
  '.psd', '.psb', '.ai', '.eps', '.tif', '.tiff', '.heic', '.heif', '.raw', '.cr2', '.cr3', '.nef', '.arw',
  '.dng', '.orf', '.rw2', '.xcf', '.sketch', '.fig', '.dds', '.tga', '.exr', '.hdr',
  // 엔진·3D 저작 원본(뷰어가 못 읽는 것)
  '.uasset', '.umap', '.ubulk', '.uexp', '.blend', '.max', '.ma', '.mb', '.c4d', '.bank', '.upk',
  // 바로가기
  '.lnk', '.appref-ms', '.jnlp',
];

/** 미디어 스트리밍 응답의 Content-Type. 표에 없으면 application/octet-stream. */
export const WORKSPACE_MEDIA_MIME_BY_EXT: Readonly<Record<string, string>> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.ogv': 'video/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.flac': 'audio/flac',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.oga': 'audio/ogg',
  '.opus': 'audio/opus',
  '.weba': 'audio/webm',
  // §5.1 #2-1 (G) ⑦ — mp4 소리의 다른 이름(오디오북 · 벨소리). 엔진이 m4a 와 똑같이 푼다.
  '.m4b': 'audio/mp4',
  '.m4r': 'audio/mp4',
  '.pdf': 'application/pdf',
  '.glb': 'model/gltf-binary',
  // §5.1 #2-1 (G) ⑦ — VRM 은 glb 그릇이다(같은 로더가 읽는다).
  '.vrm': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.obj': 'text/plain',
  '.mtl': 'text/plain',
  '.stl': 'application/octet-stream',
  '.ply': 'application/octet-stream',
  '.fbx': 'application/octet-stream',
  '.dae': 'model/vnd.collada+xml',
  '.3mf': 'model/3mf',
  // §5.4 #36 (F) — 그림 결과도 이 창구로 받는다(앱 위성 화면·그림 앱). blob 의 타입이 이 값이라 SVG 는 맞아야 그려진다.
  //   표는 그림 창구의 것 한 벌을 그대로 펼친다(두 벌이면 한쪽만 고쳐진다).
  ...WORKSPACE_IMAGE_MIME_BY_EXT,
};

/** 편집 결과를 프로젝트에 쓸 때의 상한(bytes) — 쓰기는 본문이 통째로 메모리를 지난다(읽기는 구간 요청이라 무제한). WAV 한 시간분이 든다. */
export const WORKSPACE_MEDIA_MAX_BYTES = 768_000_000;

/** 확장자에 맞는 미디어 MIME. */
export function workspaceMediaMime(filePath: string): string {
  return WORKSPACE_MEDIA_MIME_BY_EXT[workspaceFileExt(filePath)] ?? 'application/octet-stream';
}

/** §5.13 40-1 — `vibproxy://proxy/api/workspace-media` 가 낼 수 있는 파일 = 미디어 표의 형식만. 같은 출처 프리뷰 페이지도 닿으므로 코드·설정·키는 내지 않는다. 화면도 이 표로 가른다. */
export function isWorkspaceMediaFile(filePath: string): boolean {
  return Object.prototype.hasOwnProperty.call(WORKSPACE_MEDIA_MIME_BY_EXT, workspaceFileExt(filePath));
}

// ─── §5.13 (R-8) — 못 읽는 영상·소리는 변환해서 우리 안에서 연다 ───
// Chromium 은 시스템 코덱을 안 써 코덱팩은 소용없다(실측 `.avi` → `DEMUXER_ERROR_COULD_NOT_OPEN`) — ffmpeg 리먹스(`-c copy`)가 먼저(실측 25MB 0.073초).

/** 변환해야 열리는 컨테이너(데먹서가 빠진 것). mkv 는 동봉 ffmpeg 로 그냥 열려 없다(실측). */
export const WORKSPACE_CONVERT_VIDEO_EXTENSIONS: readonly string[] = [
  '.avi', '.divx', '.wmv', '.asf', '.flv', '.f4v', '.mpg', '.mpeg', '.mpe', '.m2v',
  '.m2ts', '.vob', '.rm', '.rmvb', '.mxf', '.ogm',
  // **.ts·.mts 는 일부러 없다** — MPEG 전송 스트림이기도 하지만 이 저장소에서는 TypeScript 다.
  //   영상 하나를 살리려고 소스 파일 전부를 변환기로 보낼 수는 없다(테스트가 이 자리를 지킨다).
];

/** 변환하면 음악 편집기가 여는 형식(WAV 로 뽑는다). mid·midi 는 없다 — 악보라 신시사이저가 필요하다. */
export const WORKSPACE_CONVERT_AUDIO_EXTENSIONS: readonly string[] = [
  '.wma', '.aiff', '.aif', '.au', '.ape', '.amr', '.dsf', '.dff', '.ra', '.mka', '.wv', '.tta', '.mpc',
];

/** 변환 결과가 어느 앱으로 가는가. */
export type MediaConvertKind = 'video' | 'audio';

/** 변환 산출물이 놓이는 폴더(프로젝트 루트 기준). 지워도 안전한 파생물이다. */
export const MEDIA_CACHE_DIR = '.vibisual/media-cache';

/** 문자열 → 32비트 해시(FNV-1a). 캐시 이름을 만드는 데만 쓰므로 암호학적 강도가 필요 없다. */
function mediaHash(input: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** §5.13 (R-8) (d) — 변환 결과 자리. 키에 크기·수정 시각이 들어 원본이 바뀌면 캐시가 저절로 빗나간다. */
export function mediaCacheRelPath(
  relPath: string,
  size: number,
  mtimeMs: number,
  kind: MediaConvertKind,
): string {
  const name = relPath.replace(/\\/g, '/').split('/').filter((p) => p.length > 0).pop() ?? 'media';
  const base = (name.includes('.') ? name.slice(0, name.lastIndexOf('.')) : name)
    // 파일 이름에 쓸 수 없는 글자만 걷어낸다(한글·공백은 그대로 둔다 — 사람이 찾을 수 있어야 한다).
    .replace(/[\\/:*?"<>|]/g, '_')
    .slice(0, 60);
  const key = mediaHash(`${relPath.replace(/\\/g, '/')}|${size}|${Math.round(mtimeMs)}`);
  return `${MEDIA_CACHE_DIR}/${base}-${key}${kind === 'video' ? '.mp4' : '.wav'}`;
}

/**
 * §5.13 (R-1) — 클릭 지점 전부의 유일한 갈림길. 순서에 뜻이 있다: ① 실행(macOS `.app` 은 폴더이기도 해 먼저) ② 폴더 ③ 앱이 선언한 확장자
 * ④ 그림·PDF(`.svg` 는 편집창) ⑤ 연결 프로그램 ⑥ 나머지는 편집창(모르는 확장자는 텍스트일 가능성이 가장 크다).
 */
export function resolveWorkspaceOpen(args: {
  readonly relPath: string;
  readonly kind: WorkspacePathKind;
  readonly executable?: boolean;
  readonly apps?: readonly WorkspaceOpenAppClaim[];
}): WorkspaceOpenPlan {
  if (args.executable === true) return { action: 'run' };
  if (args.kind === 'directory') return { action: 'folder' };

  const ext = workspaceFileExt(args.relPath);
  for (const claim of args.apps ?? []) {
    if (claim.opens.includes(ext)) return { action: 'app', appId: claim.appId };
  }
  if (ext !== '.svg' && WORKSPACE_IMAGE_EXTENSIONS.includes(ext)) return { action: 'image' };
  if (WORKSPACE_PDF_EXTENSIONS.includes(ext)) return { action: 'pdf' };
  // (R-8) — 변환하면 우리 안에서 열리는 것들. 연결 프로그램보다 먼저 본다.
  if (WORKSPACE_CONVERT_VIDEO_EXTENSIONS.includes(ext)) return { action: 'convert', convertTo: 'video' };
  if (WORKSPACE_CONVERT_AUDIO_EXTENSIONS.includes(ext)) return { action: 'convert', convertTo: 'audio' };
  if (WORKSPACE_EXTERNAL_EXTENSIONS.includes(ext)) return { action: 'external' };
  return { action: 'editor' };
}
