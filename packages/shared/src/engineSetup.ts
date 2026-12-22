/** 앱 전용 엔진 · 첫 실행 설치 · 로그인 판정(§4). */
// ─── 앱 전용 엔진 (§4) ───
// 클로드·코덱스 실행본을 공식 배포처에서 받아 `~/.vibisual/cli-engines/<엔진>` 에 깐다. 인스톨러 동봉 ❌ — Claude Code 는 재배포 허락이 없고, 받는 곳은 문서의 공식 배포처뿐이다.
// 출처: https://code.claude.com/docs/en/setup · https://github.com/openai/codex/releases (Apache-2.0)

/** 앱 전용 엔진 폴더 이름(`~/.vibisual/<이름>/<엔진>`). 올모델 엔진(`~/.vibisual/engine`)과 같은 층이다. */
export const MANAGED_ENGINE_DIR_NAME = 'cli-engines';
/** 판 폴더 안 설치 메타 — 올모델 엔진(§5.19)의 같은 이름 메타와 같은 규약. */
export const MANAGED_ENGINE_META_NAME = '.vibisual-engine.json';
/** 사용자가 [이전 판으로] 로 물린 판의 표식 파일 — 상태 JSON 을 따로 두지 않고 폴더를 훑어 안다. */
export const MANAGED_ENGINE_ROLLBACK_MARK = '.vibisual-rolled-back';
/** 남겨 둘 판 수 — 지금 쓰는 판 + 바로 앞 판(되돌릴 자리). */
export const MANAGED_ENGINE_KEEP_VERSIONS = 2;
/** 켜 둔 동안 새 판을 확인하는 간격(6시간). 켤 때 한 번은 따로 돈다. */
export const MANAGED_ENGINE_UPDATE_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** Version 탭을 열 때 최신 판을 다시 묻지 않는 시간 — 코덱스 배포처는 GitHub API(비인증 시간당 60회)라 탭을 들락여도 몇 번만 묻게. */
export const MANAGED_ENGINE_LATEST_DISPLAY_TTL_MS = 5 * 60 * 1000;
/** 플래그 점검 한 번의 상한 — 프롬프트 없이 인자 검증에서 끝나는 실행이라 정상은 몇 초다. */
export const MANAGED_ENGINE_PROBE_TIMEOUT_MS = 20_000;
/** 동시에 띄우는 점검 수 — 판 하나에 수십 번 띄우므로 한꺼번에 띄우지 않는다. */
export const MANAGED_ENGINE_PROBE_CONCURRENCY = 4;
/** §4 (앱 전용 엔진) ⑭ — 도구 목록 점검이 `init` 줄을 기다리는 상한(2.1.334 실측 수 초). */
export const MANAGED_ENGINE_TOOL_PROBE_TIMEOUT_MS = 30_000;
/**
 * §4 (앱 전용 엔진) ⑭ — 도구 목록 점검에 얹는 env. 무효 키 + 닫힌 로컬 포트라 모델 요청이 PC 밖으로 못 나간다(과금 0).
 * 키가 있어야 `init` 이 로그인 세션과 같은 도구를 보고한다(없으면 `PowerShell`·`PushNotification` 이 빠졌다 — 실측).
 */
export const CLAUDE_TOOL_PROBE_ENV: Readonly<Record<string, string>> = {
  ANTHROPIC_API_KEY: 'vibisual-tool-inventory-probe-invalid', // privacy-ok — 일부러 무효인 자리표시 값(비밀 아님)
  ANTHROPIC_BASE_URL: 'http://127.0.0.1:9',
};
/** §4 (CLI 사양 추종) (8) — 모르는 stream-json 줄 종류를 세는 칸 수 상한(넘으면 새 종류는 세지 않는다 — 형식이 통째로 바뀐 판에서 메모리가 늘지 않게). */
export const STREAM_DRIFT_MAX_KINDS = 50;
/** (8) 세지 않는 최상위 줄 — 우리가 보낸 제어 요청(`interrupt`)의 응답이라 버리는 것이 정상이다. */
export const STREAM_DRIFT_IGNORED_LINE_TYPES: readonly string[] = ['control_response'];
/** (8) 세지 않는 assistant 블록 — 암호화된 사고라 보여 줄 것이 없다. */
export const STREAM_DRIFT_IGNORED_BLOCK_TYPES: readonly string[] = ['redacted_thinking'];
/** 도구 목록 점검에서 걷는 인증 변수. 공급자 스위치(`CLAUDE_CODE_USE_*` — Bedrock·Vertex·Foundry 등)는 앞부분으로 걷는다. */
export const CLAUDE_TOOL_PROBE_STRIP_ENV: readonly string[] = ['ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];
export const CLAUDE_TOOL_PROBE_STRIP_ENV_PREFIX = 'CLAUDE_CODE_USE_';
/** 받기 전에 남아 있어야 하는 디스크 — 받을 크기의 이 배수(받은 파일 + 풀거나 옮기는 몫). */
export const MANAGED_ENGINE_DISK_HEADROOM_RATIO = 2;
/** 배포처 조회(포인터 · manifest · 릴리스 API)의 상한. 받기 자체에는 걸지 않는다(수백 MB). */
export const MANAGED_ENGINE_LOOKUP_TIMEOUT_MS = 15_000;
/** 받는 동안 진행을 화면에 미는 간격 — 청크마다 보내면 전선이 진행률로 도배된다. */
export const MANAGED_ENGINE_PROGRESS_PUSH_MS = 250;
/** 진행 줄 누적 상한 — 기존 설치 진행 칸과 같은 크기로 자른다. */
export const MANAGED_ENGINE_OUTPUT_MAX_CHARS = 20_000;
/** 받기 오류 뒤 재시도 간격 — 그 뒤로는 6시간 확인에 맡긴다. 점검 탈락은 다시 받아도 같은 판이라 재시도하지 않는다. */
export const MANAGED_ENGINE_RETRY_BACKOFF_MS: readonly number[] = [5 * 60 * 1000, 15 * 60 * 1000, 60 * 60 * 1000];
/** 받기가 이만큼 한 바이트도 못 받으면 끊고 실패로 적는다 — 없으면 멎은 받기가 그 엔진을 영영 "받는 중"으로 막는다. */
export const HELPER_DOWNLOAD_STALL_MS = 60_000;

/** Claude Code 공식 릴리스 저장소 — `latest` 포인터 · `<판>/manifest.json` · `<판>/<플랫폼>/<binary>`. */
export const CLAUDE_RELEASES_BASE_URL = 'https://downloads.claude.ai/claude-code-releases';
/** 코덱스 최신 릴리스 조회 — GitHub REST(공개 문서 API). prerelease 는 이 자리에 오지 않는다. */
export const CODEX_RELEASES_LATEST_API = 'https://api.github.com/repos/openai/codex/releases/latest';
/** 코덱스 릴리스 태그 접두사(`rust-v0.164.0`). */
export const CODEX_RELEASE_TAG_PREFIX = 'rust-v';
/** 코덱스 패키지 자산 이름 앞부분(`codex-package-<타깃>.tar.gz`). */
export const CODEX_PACKAGE_ASSET_PREFIX = 'codex-package-';
/** 코덱스 패키지 SHA-256 목록 자산 — 자산 `digest` 가 없을 때 이것으로 대조한다. */
export const CODEX_PACKAGE_CHECKSUM_ASSET = 'codex-package_SHA256SUMS';

/**
 * 앱 전용 claude 에만 얹어 엔진 자체 갱신을 전부 막는다(공식 문서가 자체 채널 배포용으로 지정한 값). 판은 앱이 바꾼다.
 * Version 탭에서 고른 자기 설치본에는 얹지 않는다 — 그 갱신은 그 주인의 것이다.
 */
export const CLAUDE_MANAGED_SPAWN_ENV: Readonly<Record<string, string>> = { DISABLE_UPDATES: '1' };
/** 앱 전용 코덱스 TUI 에 붙여 시작 시 업데이트 확인을 끈다 — 안 끄면 npm·brew 갱신을 권해 설치본을 따로 만들게 한다(`exec`·`app-server` 는 확인 안 함). */
export const CODEX_MANAGED_TUI_ARGS: readonly string[] = ['-c', 'check_for_update_on_startup=false'];

// §4 첫 실행 설치 온보딩 — 공식 네이티브 인스톨러로 `claude` CLI 를 깐다(Node 불필요 — npm 경로는 Node 가 있는 사람에게만 통한다).
// 출처: https://code.claude.com/docs/en/setup

/**
 * `irm | iex` 는 PowerShell 문법이라 명시 호출한다. `-NoProfile` = 프로필 스크립트의 방해 차단,
 * `-ExecutionPolicy Bypass` = 기본 정책(RemoteSigned)의 원격 스크립트 차단 회피(레지스트리 정책은 안 건드림).
 */
export const CLAUDE_SETUP_INSTALL_COMMAND_WIN =
  'powershell -NoProfile -ExecutionPolicy Bypass -Command "irm https://claude.ai/install.ps1 | iex"';

/** macOS / Linux / WSL 네이티브 설치 명령. */
export const CLAUDE_SETUP_INSTALL_COMMAND_POSIX = 'curl -fsSL https://claude.ai/install.sh | bash';

/** 자동 설치가 막혔을 때의 탈출구 — 공식 설치 문서. */
export const CLAUDE_SETUP_DOCS_URL = 'https://code.claude.com/docs/en/setup';

/**
 * 인스톨러 실행 타임아웃. 바이너리 다운로드(수십 MB)가 느린 회선에서 오래 걸릴 수 있어
 * `claudeVersionService` 의 npm 설치 상한(5분)보다 넉넉하게 잡는다.
 */
export const CLAUDE_SETUP_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;

/**
 * 설치 직후 재판정 재시도 간격/횟수. 인스톨러가 종료해도 PATH 반영·파일 flush 가 한 박자
 * 늦을 수 있어, 바로 실패로 단정하지 않고 짧게 몇 번 더 확인한다.
 */
export const CLAUDE_SETUP_VERIFY_RETRY_INTERVAL_MS = 1_500;
export const CLAUDE_SETUP_VERIFY_RETRY_MAX = 4;

/** 누적 출력 상한 — 인스톨러가 진행률을 대량으로 찍어도 메모리·전선이 부풀지 않게 자른다. */
export const CLAUDE_SETUP_OUTPUT_MAX_CHARS = 20_000;

/** 설치 뒤 게이트가 "준비 완료"를 보이고 스스로 닫히기까지 — 보고 있던 사람에게 확인만 남기므로 짧다. [계속]이면 즉시 로그인 단계로. */
export const CLAUDE_SETUP_READY_HOLD_MS = 1_600;

/** §4 — 앱을 켠 뒤 CLI 자동 업데이트까지의 지연. 설치(1.2s)·로그인(1.5s) 판정 뒤여야 하고(설치 온보딩이 먼저), 부팅 작업과도 겹치지 않게 민다. */
export const CLAUDE_AUTO_UPDATE_BOOT_DELAY_MS = 20_000;

/**
 * §3.6 — 부팅 후 훅 전송 경로(HTTP 승격) 재판정 지연. 설치 판정(1.2s) 뒤·자동 업데이트(20s) 앞 — 지금 판올림으로 먼저 승격하고
 * 업데이트 뒤 `onClaudeInstallSettled` 가 다시 판정한다.
 */
export const HOOK_TRANSPORT_REFRESH_DELAY_MS = 4_000;

/**
 * §3.7 · §9 「창이 뜬 직후의 메인 스레드」 ② — 부팅 확인들은 본체 창이 처음 보인 뒤 한 칸씩 돈다(위 지연값은 순서만 정한다).
 * 부팅 기준이면 느린 부팅에서 창이 뜨는 순간 한꺼번에 터져 창이 제목줄로 안 움직인다. 창 소식이 없으면 `STARTUP_JOB_RELEASE_CAP_MS` 뒤 풀린다.
 */
export const STARTUP_JOB_SETTLE_MS = 1_500;
export const STARTUP_JOB_GAP_MS = 750;
export const STARTUP_JOB_RELEASE_CAP_MS = 20_000;

/**
 * §3.7 · §9 「시작 화면(스플래시)」 — 스플래시가 있으면 위 확인들을 그 뒤에서 먼저 돌리고 본체 창은 줄이 다 돈 뒤 보인다
 * (실측: 창이 뜬 뒤 +1.5s·+2.1s·+2.6s 멈춤이 사라진다). 간격은 0.3초(설치 1.2s → 로그인 1.5s)보다 좁히지 않는다.
 */
export const STARTUP_JOB_SPLASH_SETTLE_MS = 300;
export const STARTUP_JOB_SPLASH_GAP_MS = 400;

/** §3.7 · §9 — 본체 창이 main 에 "첫 화면을 그렸다"고 알리는 조건: 지금 탭이 칠해진 뒤 긴 작업(50ms+)이 QUIET 동안 없을 때, 늦어도 CAP 뒤(창이 영영 숨으면 안 된다). */
export const MAIN_WINDOW_READY_QUIET_MS = 300;
export const MAIN_WINDOW_READY_CAP_MS = 2_500;
