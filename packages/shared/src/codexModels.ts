/** Codex 엔진의 모델 · 설정 · 색(§5.25). */
import type { AgentProvider, AgentEngineKind } from './types.js';
import { resolveCmdCliKind } from './agentCliOptions.js';

// ─── §5.25 Codex — 같은 지도 위의 두 번째 엔진 ───
// 클로드 쪽(`CLAUDE_SETUP_*`·`CLAUDE_AUTH_*`)과 같은 모양 · 클로드 경로는 여기 값을 읽지 않는다.

/** §5.25 (D) — 공식 standalone 설치 명령. 화면 안내와 서버 spawn 문자열이 같아야 한다. 실행본은 재배포하지 않는다(동봉 ❌). */
export const CODEX_SETUP_INSTALL_COMMAND_WIN = 'powershell -ExecutionPolicy ByPass -c "irm https://chatgpt.com/codex/install.ps1 | iex"';
export const CODEX_SETUP_INSTALL_COMMAND_POSIX = 'curl -fsSL https://chatgpt.com/codex/install.sh | sh';

/** 자동 설치가 막혔을 때의 탈출구 — 공식 설치 문서. */
export const CODEX_SETUP_DOCS_URL = 'https://developers.openai.com/codex/cli';

/** `codex --version` 판정 타임아웃. 짧게 — 이 값이 길면 부팅이 그만큼 늦어진다. */
export const CODEX_SETUP_PROBE_TIMEOUT_MS = 8_000;

/** 공식 설치본 다운로드는 네트워크 왕복이라 넉넉히. */
export const CODEX_SETUP_INSTALL_TIMEOUT_MS = 10 * 60 * 1000;

/** 설치 직후 `--version` 재확인 간격/횟수 — 파일 flush·shim 배치가 한 박자 늦을 수 있다. */
export const CODEX_SETUP_VERIFY_RETRY_INTERVAL_MS = 1_500;
export const CODEX_SETUP_VERIFY_RETRY_MAX = 4;

/** 설치 로그 보관 상한(꼬리). 넘으면 앞을 버린다 — 진행 화면은 최근 줄만 읽는다. */
export const CODEX_SETUP_OUTPUT_MAX_CHARS = 20_000;

/** `codex login status` 판정 타임아웃. */
export const CODEX_AUTH_PROBE_TIMEOUT_MS = 8_000;

/** `codex logout` 타임아웃 — 네트워크 왕복이 있어 조금 길게. */
export const CODEX_AUTH_LOGOUT_TIMEOUT_MS = 20_000;

/** 주기 재조회 간격(로그인 상태). 클로드와 같은 간격. */
export const CODEX_AUTH_POLL_INTERVAL_MS = 10 * 60 * 1000;

/** 로그인 창이 떠 있는 동안의 재조회 간격 — 성공 판정의 1차 근거. */
export const CODEX_AUTH_LOGIN_POLL_INTERVAL_MS = 3_000;

/**
 * 코덱스 로그인 PTY 의 termId 접두사. 각 시도에 고유 suffix를 붙여
 * 클로드 로그인이나 이전 로그인 시도의 늦은 응답이 현재 터미널을 건드리지 않는다.
 */
export const CODEX_AUTH_LOGIN_TERM_ID = 'term:codex:login';

/** 로그인 URL/코드를 이 시간 안에 못 찾으면 창이 터미널을 자동으로 펼친다(폴백). */
export const CODEX_AUTH_TERMINAL_REVEAL_MS = 6_000;

/** §5.25 (E) — 코덱스 홈 위치를 바꾸는 환경변수. 없으면 홈 아래 기본 폴더. */
export const CODEX_HOME_ENV = 'CODEX_HOME';

/** §5.25 (E) — 홈 아래 코덱스 폴더 이름(세 OS 공통 — 코덱스는 OS별 설정 폴더를 쓰지 않는다). */
export const CODEX_HOME_DIRNAME = '.codex';

/** §5.25 (G) — 모델 목록 캐시 파일 이름. 우리는 **읽기만** 한다. */
export const CODEX_MODELS_CACHE_FILENAME = 'models_cache.json';

/** §5.25 (G) — 모델 목록 자동 조회 간격. 서버 TTL과 클라이언트 재조회가 같은 주기를 쓴다. */
export const CODEX_MODELS_REFRESH_INTERVAL_MS = 5 * 60_000;

/** §5.25 (I) — 훅 정의 파일 이름(사용자 전역). */
export const CODEX_HOOKS_FILENAME = 'hooks.json';

/** §5.25 (I) — 우리 훅 블록 표식(우리 것만 골라 지운다 — `hookInstaller` 와 같은 규약). */
export const CODEX_HOOK_MARKER = '_vibisual';

/** §5.25 (I) — 설치하는 코덱스 훅 이벤트(클로드 캔버스가 쓰는 다섯). 안 쓰는 것은 남의 전역 설정에 심지 않는다 — 더하면 `/api/hook-event` 분기도 본다. */
export const CODEX_HOOK_EVENTS: readonly string[] = [
  'SessionStart',
  'UserPromptSubmit',
  'PreToolUse',
  'PostToolUse',
  'Stop',
];

/**
 * §5.25 (H) — 권한 모드 → 코덱스 두 축(`--sandbox`·`--ask-for-approval`). 표로 둔다(§3.3 — 스폰과 화면 설명이 같은 답).
 * `--dangerously-bypass-approvals-and-sandbox` 는 어느 모드에도 매핑하지 않는다.
 */
export const CODEX_PERMISSION_MAP: Readonly<Record<string, { sandbox: string; approval: string }>> = {
  /** 위험한 동작마다 확인 — 코덱스가 스스로 판단해 물어보는 정책. */
  default: { sandbox: 'workspace-write', approval: 'on-request' },
  /** 편집은 통과. 코덱스에서는 작업공간 쓰기 허용이 곧 그 뜻이다. */
  acceptEdits: { sandbox: 'workspace-write', approval: 'on-request' },
  /** 자동 승인 — 묻지 않고 작업공간 안에서 일한다. */
  auto: { sandbox: 'workspace-write', approval: 'never' },
  /**
   * 묻지 않는다 = 우리 쪽에서는 **승인이 필요한 일을 하지 않는다**는 뜻이라(즉시 거부),
   * 코덱스에서 가장 가까운 값은 읽기 전용 + 안 묻기다. 쓰기를 열어 두면 뜻이 뒤집힌다.
   */
  dontAsk: { sandbox: 'read-only', approval: 'never' },
  /** 계획만 — 실행이 없는 모드라 읽기 전용. */
  plan: { sandbox: 'read-only', approval: 'never' },
  /** 전부 허용. 그래도 CLI 가 위험하다고 이름 붙인 우회 플래그는 쓰지 않는다. */
  bypassPermissions: { sandbox: 'danger-full-access', approval: 'never' },
};

/** §5.25 (H) — 표에 없는 모드가 오면 가장 보수적인 값으로 떨어진다(모르는 것을 열지 않는다). */
export const CODEX_PERMISSION_FALLBACK = { sandbox: 'read-only', approval: 'on-request' } as const;

/**
 * §5.25 (H) — 권한 모드 → 코덱스 인자 두 개. 스폰과 화면 설명이 **같은 함수**를 본다.
 */
export function resolveCodexPermission(mode: string | undefined): { sandbox: string; approval: string } {
  // 없는 값과 모르는 값을 가른다 — 미설정은 앱 전체처럼 `default`, 모르는 문자열은 넓게 읽지 않는다(새 모드가 조용히 전면 허용이 되지 않게).
  const key = mode === undefined || mode === '' ? 'default' : mode;
  const hit = CODEX_PERMISSION_MAP[key];
  return hit ?? { ...CODEX_PERMISSION_FALLBACK };
}

/** §5.25 (H) — 이 모드의 코덱스 버블이 승인 카드를 띄울 수 있나(`on-request` 일 때만 묻는다 — 60초 무응답 정책의 뜻). 클로드 `askTools` 는 코덱스에 없어 보지 않는다. */
export function canCodexPromptForPermission(mode: string | undefined): boolean {
  return resolveCodexPermission(mode).approval === 'on-request';
}

/** §5.25 (B) — 모델을 안 문 Codex 버블의 기본 라벨 모양(All Model 과 같은 규약). `Agent` 는 선택 — 옛 기본 이름 `Codex 3` 버블도 받는다. */
export const CODEX_DEFAULT_LABEL_RE = /^Codex (?:Agent )?\d+$/;

/** §5.25 (C) — 엔진 → 새 에이전트 `provider` 초깃값. 클로드는 `undefined`(기존 경로 그대로). 엔진 이름과 프로바이더를 잇는 곳은 여기 하나다. */
export function providerForEngine(engine: AgentEngineKind): AgentProvider | undefined {
  if (engine === 'codex') return { kind: 'codex-cli', modelId: '' };
  if (engine === 'local') return { kind: 'local-llama', modelId: '' };
  return undefined;
}

/** §5.25 (C) — 반대 방향. `provider` 가 없으면 클로드다. */
export function engineForProvider(provider: AgentProvider | undefined): AgentEngineKind {
  if (provider?.kind === 'codex-cli') return 'codex';
  if (provider?.kind === 'local-llama') return 'local';
  return 'claude';
}

/**
 * §5.25 (B-1)·(M-1) — 실제로 도는 엔진(스킬을 읽고 세션 기록을 남기는 쪽). 판정은 여기 한 곳.
 * CMD 버블은 셸에 채우는 CLI 가 엔진이다. `cliKind` 는 CMD 에서만 읽는다(헤드리스로 되돌린 버블에 옛 값이 남는다).
 */
export function agentEngineOf(
  config: { provider?: AgentProvider; executionMode?: string; cliKind?: string } | null | undefined,
): AgentEngineKind {
  if (config?.executionMode === 'interactive-terminal' && resolveCmdCliKind(config.cliKind).value === 'codex') return 'codex';
  return engineForProvider(config?.provider);
}

/**
 * §5.25 (J) — 이 버블의 모델 라벨을 답하는 한 곳(새 엔진은 `engineForProvider` 에 갈래만 더한다).
 * `AgentConfig.model` 은 클로드 칸(기본 `opus`)이라 엔진을 안 보고 적으면 코덱스·로컬 버블에 `opus` 가 뜬다.
 * CMD 는 셸에 채울 CLI 가 먼저(§5.25 (B-1)) — 클로드 아닌 CLI 는 CLI 이름을 적고, `cliKind` 는 CMD 에서만 읽는다.
 * @param fallbacks 프로바이더가 모델을 아직 안 물었을 때 적을 엔진 이름(i18n 문구).
 * @returns `null` 이면 적을 것이 없다(훅 버블처럼 설정이 없거나 아직 안 읽힌 자리).
 */
export function agentModelLabelOf(
  config: { model?: string; provider?: AgentProvider; executionMode?: string; cliKind?: string } | null | undefined,
  fallbacks?: { codex?: string; local?: string },
): string | null {
  if (config?.executionMode === 'interactive-terminal') {
    const cli = resolveCmdCliKind(config.cliKind);
    if (!cli.managed) return cli.bin ? cli.label : null;
  }
  const provider = config?.provider;
  const engine = engineForProvider(provider);
  if (engine === 'claude') return config?.model || null;
  // 문 모델이 있으면 그 이름, 아직이면 그 사실이 곧 상태라 제품 이름만 적는다.
  //   (자세한 것은 그 버블이 여는 설치·로그인 창이 말한다 — §5.19 (G) · §5.25 (J) 와 같은 규약.)
  const fallback = engine === 'codex' ? fallbacks?.codex : fallbacks?.local;
  return provider?.modelName || provider?.modelId || fallback || null;
}
