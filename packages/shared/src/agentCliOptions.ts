/** 에이전트 하나를 CLI 로 띄울 때의 선택지 — 권한 방식 · 격리 · 노력 단계 · 자동 압축 창 · 명령줄 종류(§5.3). */
import type { AgentEngineKind, AgentDefinition, ModelRegistry } from './types.js';
import { AGENT_AUTH_POSIX, agentPowershellRequest, type AgentRuleShell } from './agentRuleShell.js';

/** STRICT 위임 집행(dispatch curl)이 Bash 에 의존해 잠근다 — UI 에서 못 빼고, strip 계산에서도 보존되며, 서버 PUT 은 빠지면 자동 포함한다. */
export const LOCKED_AGENT_TOOLS: readonly string[] = ['Bash'];

/**
 * 퍼미션 모드 — 설치된 CLI enum 과 같은 6종(§4). `'default'` 는 저장값, 표시명은 Manual(옛 체크포인트 호환이라 바꾸지 않는다).
 * `auto` = 모델 분류기 · `dontAsk` = 사전 승인 없으면 거부(CLI 2.1.223 실측). 승인 게이트 매핑은 §5.3 #12-1.
 * ⚠ 저장값을 그대로 CLI 에 넘기지 마라 — 변환은 `toCliPermissionMode` 한 곳.
 */
export const AVAILABLE_PERMISSION_MODES: readonly string[] = [
  'default', 'acceptEdits', 'auto', 'dontAsk', 'plan', 'bypassPermissions',
];

/**
 * §4 — 저장값 → CLI `--permission-mode` 값. 모든 모드를 명시한다 — CLI 무플래그 기본이 2026-08-14 부터 `auto`(자동 승인)라
 * 빼면 Manual 로 보이는 에이전트가 자동 승인으로 돈다(`manual` 은 CLI 2.1.251 `--help` 에 실재). `bypassPermissions` 는 전용 플래그라 표에 없다.
 */
export const PERMISSION_MODE_CLI_VALUES: Readonly<Record<string, string>> = {
  default: 'manual',
  acceptEdits: 'acceptEdits',
  auto: 'auto',
  dontAsk: 'dontAsk',
  plan: 'plan',
};

/**
 * 표에 없으면 `null` — `bypassPermissions`(전용 플래그)이거나 모르는 값이라 플래그를 흘리지 않는다.
 * 빈 값은 3층 해소를 거치지 않은 이상 데이터라 내장 기본(`auto`)이 아니라 가장 좁은 manual 로 떨어뜨린다(§4 (2-a) ④).
 */
export function toCliPermissionMode(mode: string | undefined | null): string | null {
  if (!mode) return PERMISSION_MODE_CLI_VALUES['default'] ?? null;
  return PERMISSION_MODE_CLI_VALUES[mode] ?? null;
}

/**
 * §4 (2-a) — 엔진별 내장 권한 모드(설정 3층의 맨 아래). 클로드는 `auto`(CLI 분류기 — 모든 플랜, 못 쓰는 세션은 CLI 가 Manual 로 시작한다).
 * 코덱스 `auto` 는 분류기 없이 `approval never` 이고 로컬엔 분류기가 없어, 둘은 클로드 값을 따라 바꾸지 않는다.
 */
export const ENGINE_DEFAULT_PERMISSION_MODE: Readonly<Record<AgentEngineKind, string>> = {
  claude: 'auto',
  codex: 'default',
  local: 'default',
};

/**
 * §4 (2-a) ⑥ — 승인 게이트가 이 호출을 잴 모드. auto 를 못 쓰는 세션은 CLI 가 오류 없이 Manual 로 시작하고 훅 입력 `permission_mode` 가 그 실제 모드다 —
 * 그때 auto 통과를 주면 분류기도 사람도 없이 돈다. 그래서 설정이 `auto` 인데 CLI 가 아니라고 하면 Manual 로 잰다. 실제 모드를 모르면(옛 훅) 설정대로.
 */
export function gatePermissionMode(configMode: string | undefined | null, cliMode: string | undefined | null): string {
  const mode = configMode || 'default';
  return mode === 'auto' && cliMode && cliMode !== 'auto' ? 'default' : mode;
}

/** §4 — 서브에이전트 이름 규칙(공식 문서): 소문자·숫자·하이픈, 하이픈 시작·`:` ❌. CLI 가 거부하면 그 에이전트가 통째로 못 뜨므로 미리 다듬는다. */
export function normalizeAgentDefinitionName(raw: string | undefined | null): string {
  if (!raw) return '';
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')   // 공백·언더스코어·콜론·한글 전부 하이픈으로
    .replace(/-{2,}/g, '-')          // 연달아 생긴 하이픈은 하나로
    .replace(/^-+|-+$/g, '')         // 앞뒤 하이픈 제거(선두 하이픈은 CLI 가 거부)
    .slice(0, AGENT_DEFINITION_NAME_MAX)
    .replace(/-+$/g, '');            // 자른 자리에 남은 끝 하이픈도 뗀다
}

/** §4 — 서브에이전트 이름 상한. CLI 2.1.292 부터 최대 256자(공식 변경 기록 — 더 긴 `name` 은 무시된다). 이름 칸·정규화가 같은 값을 쓴다. */
export const AGENT_DEFINITION_NAME_MAX = 256;

/**
 * §4 — `AgentDefinition[]` → `--agents` 의 이름 키 객체 JSON. 넘길 게 없으면 `null`(플래그를 안 붙인다 — `{}` 는 판본에 따라 파일 기반 에이전트를 가린다).
 * 빈 칸이 있는 항목과 앞엣것과 이름이 겹치는 항목은 버린다(객체 키라 조용히 덮어쓴다).
 */
export function buildAgentsFlagJson(defs: readonly AgentDefinition[] | undefined | null): string | null {
  if (!Array.isArray(defs) || defs.length === 0) return null;
  const out: Record<string, Record<string, unknown>> = {};
  for (const def of defs) {
    if (!def || typeof def !== 'object') continue;
    const name = normalizeAgentDefinitionName(def.name);
    const description = typeof def.description === 'string' ? def.description.trim() : '';
    const prompt = typeof def.prompt === 'string' ? def.prompt.trim() : '';
    if (!name || !description || !prompt) continue;
    if (Object.prototype.hasOwnProperty.call(out, name)) continue;
    const entry: Record<string, unknown> = { description, prompt };
    const tools = def.tools?.filter((t: string) => typeof t === 'string' && t.trim().length > 0);
    if (tools && tools.length > 0) entry['tools'] = tools;
    const model = typeof def.model === 'string' ? def.model.trim() : '';
    if (model) entry['model'] = model;
    out[name] = entry;
  }
  return Object.keys(out).length > 0 ? JSON.stringify(out) : null;
}

/** §4 — `--plugin-dir` 목록 정리(공백·빈 줄·중복 제거 — 중복이면 두 번 로드). 경로는 손대지 않는다 — 대소문자·구분자를 바꾸면 리눅스에서 다른 폴더다. */
export function normalizePluginDirs(dirs: readonly string[] | undefined | null): string[] {
  if (!Array.isArray(dirs)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of dirs) {
    if (typeof raw !== 'string') continue;
    const dir = raw.trim();
    if (!dir || seen.has(dir)) continue;
    seen.add(dir);
    out.push(dir);
  }
  return out;
}/**
 * §5.3 #12-1 — 승인 팝업이 원천적으로 안 뜨는 모드. 이 모드에서는 "60초 무응답 정책"
 * (`permissionTimeoutPolicy`) 이 무의미하므로 UI 가 그 토글을 숨긴다.
 * `dontAsk` 는 팝업 대신 즉시 거부라 여기에 함께 들어간다.
 */
export const PERMISSION_MODES_WITHOUT_PROMPT: readonly string[] = [
  'bypassPermissions', 'plan', 'auto', 'dontAsk',
];

/**
 * §5.3 #12-1-A — 승인 팝업이 뜰 수 있는가(`permissionTimeoutPolicy` 토글 표시). `askTools` 가 있으면 `bypassPermissions`·`auto` 에서도 뜬다 —
 * 그때 숨기면 60초 무응답 정책을 고칠 수 없다. `plan`·`dontAsk` 는 늘 숨긴다(실행 없음·즉시 거부, 서버와 같은 규칙).
 */
export function canPromptForPermission(
  permissionMode: string | undefined,
  askTools: readonly string[] | undefined,
): boolean {
  const mode = permissionMode || 'default';
  if (mode === 'plan' || mode === 'dontAsk') return false;
  if (askTools && askTools.length > 0) return true;
  return !PERMISSION_MODES_WITHOUT_PROMPT.includes(mode);
}

/** 선택 가능한 격리 모드 */
export const AVAILABLE_ISOLATION_MODES: readonly string[] = [
  'none', 'worktree',
];

/**
 * §4 (CLI 사양 추종) — `--setting-sources` 가 받는 설정 계층. 부분집합을 골라 전달한다.
 * 빈 목록 = 플래그 미전달 = CLI 기본(전부 로드).
 */
export const AVAILABLE_SETTING_SOURCES: readonly string[] = ['user', 'project', 'local'];

/**
 * §4 CLI 사양 추종 (5) — 네이티브 1M 모델에서 CLI 기본(`auto`) 자동 압축 창. 2.1.334 부터 1M → 400K 이고 실제로는 약 367K 에서 접는다(공식 model-config).
 * CLI 가 답한 창이 없을 때의 기본이다. 답은 `claudeAutoCompactService.autoWindow` 가 받는다(상태바 자동 압축 칸 (C)).
 */
export const CLI_AUTO_COMPACT_WINDOW_1M = 400_000;

/** §4 (5) — 시작 문맥(시스템 프롬프트·도구·지시 파일)이 이만큼을 넘는 대화는 CLI 가 400K 창을 스스로 올린다(공식 문서의 "약 180K"). */
export const CLI_AUTO_COMPACT_RAISE_FLOOR = 180_000;

/** §4 상태바 자동 압축 칸 — CLI 가 받는 가장 작은 창(`/autocompact`·`autoCompactWindow` 공통). */
export const CLI_AUTO_COMPACT_MIN_WINDOW = 100_000;

/** 같은 절 — 창과 실제 시작점의 차이. 공식 문서의 400K → 약 367K · 1M → 약 967K, 실측 2.1.354 도 100K~1M 에서 모두 33K. */
export const CLI_AUTO_COMPACT_RESERVE = 33_000;

/** 같은 절 — `get_context_usage` 의 `detail` 을 아는 첫 판. 그 아래에서는 토큰 계산 요청이 나가므로 묻지 않는다. */
export const CLI_CONTEXT_USAGE_SUMMARY_MIN_VERSION = '2.1.257';

/** 같은 절 — `modelSettings.<모델>.autoCompactWindow` 를 읽는 첫 판. */
export const CLI_MODEL_AUTO_COMPACT_MIN_VERSION = '2.1.288';

/** §4 (5) · §5.26 (F)(a) — CLI 기본(`auto`)으로 도는 세션이 접을 창의 **짐작**. 실측이나 설정이 있으면 그쪽이 먼저다. 모델 창을 모르면 `null`. */
export function cliAutoCompactWindow(contextMax?: number | null, startupFloor?: number | null): number | null {
  if (typeof contextMax !== 'number' || !Number.isFinite(contextMax) || contextMax <= 0) return null;
  if (contextMax < 1_000_000) return contextMax;
  if (typeof startupFloor === 'number' && startupFloor > CLI_AUTO_COMPACT_RAISE_FLOOR) return contextMax;
  return CLI_AUTO_COMPACT_WINDOW_1M;
}

/**
 * §4 — 비용 확인 팝업이 인용하는 압축 1회 실측 표본(트랜스크립트 `compact_boundary` `runs` 회 집계). 숫자가 없으면 경고를 그냥 넘긴다.
 * ⚠ 팝업은 "실측 예"로 소개해야 한다 — 자기 환경의 확정 비용으로 읽히면 거짓이다.
 */
export const AUTOCOMPACT_COST_SAMPLE = {
  /** 집계한 압축 횟수 */
  runs: 23,
  /** 요약에 먹인 대화 크기(=입력 토큰) 평균 */
  avgInputTokens: 364_566,
  /** 접은 뒤 남은 컨텍스트 평균 */
  avgAfterTokens: 10_386,
  /** 1회가 멈춰 있던 시간(초) 평균 */
  avgSeconds: 150,
} as const;

/** §4 — 에이전트 요청·교대 선행 압축 명령. `SESSION_LOOP_COMPACT_COMMAND` 와 글자는 같지만 축이 다르다. 입력창에 치는 것과 같은 길(큐의 `QueuedCommand` 한 건). */
export const AGENT_COMPACT_COMMAND = '/compact';

/** `displayCommands` 가 읽는 최소 모양 — 서버 `QueuedCommand` 를 통째로 알 필요가 없다. */
export interface DisplayCommandLike {
  silent?: boolean;
  status?: string;
  subAgentId?: string | null;
  startedAt?: number;
  dispatchMode?: string;
}

/**
 * §5.3 #9-1 (P)(b) — 도는 조용한 압축의 진행 표시를 물려받는 명령(세션의 첫 대기 명령 하나) → 시작 시각. 압축이 대기 중이면 없다.
 * 화면(`displayCommands`)과 서버 두 중지 라우트가 이 규칙을 같이 써야 실행 중으로 보인 명령과 중지된 명령이 같다.
 */
export function silentPreCompactHeirs<T extends DisplayCommandLike>(list: readonly T[]): Map<T, number | undefined> {
  // 키는 **그 명령 객체**다 — id 를 몰라도 되고, 같은 배열을 도는 호출자가 그대로 `has` 로 묻는다.
  const heirs = new Map<T, number | undefined>();
  const runningSilent = new Map<string, number | undefined>();
  for (const c of list) {
    if (c.silent && c.status === 'executing' && typeof c.subAgentId === 'string') {
      runningSilent.set(c.subAgentId, c.startedAt);
    }
  }
  if (runningSilent.size === 0) return heirs;
  for (const c of list) {
    if (c.silent || c.status !== 'queued' || typeof c.subAgentId !== 'string') continue;
    // [작업에 반영]은 턴을 열지 않는다 — 앞에 남은 잠긴 기록(§5.5 #17-18 ⑬)이 압축을 물려받으면 진짜 다음 명령이 가려진다.
    if (c.dispatchMode === 'steer') continue;
    if (!runningSilent.has(c.subAgentId)) continue;
    heirs.set(c, runningSilent.get(c.subAgentId));
    runningSilent.delete(c.subAgentId);
  }
  return heirs;
}

/**
 * §5.3 #9-1 (P)(b) — [즉시] 덧말이 끊을 도는 턴이 물려받은 명령이면 그것(아니면 `null`). CLI 인터럽트는 압축만 끊어, 안 그러면 압축 뒤 그 명령이 그대로 돈다.
 * 서버는 이 명령을 실행 중에 멈춘 명령처럼 봉합한다. `cmd` 가 바로 그 명령이면 압축만 비켜선다(`planSilentPreCompact` 와 같은 규율).
 */
export function heirCutByImmediate<T extends DisplayCommandLike>(
  list: readonly T[],
  cmd: T,
): { heir: T; startedAt: number | undefined } | null {
  if (typeof cmd.subAgentId !== 'string') return null;
  for (const [heir, startedAt] of silentPreCompactHeirs(list)) {
    if (heir.subAgentId !== cmd.subAgentId) continue;
    return heir === cmd ? null : { heir, startedAt };
  }
  return null;
}

/**
 * §5.3 #9-1 (P) — 화면용 명령 목록: 조용한 압축을 감추고 그 진행을 세션의 첫 대기 명령에 넘겨 실행 중으로 그린다(안 넘기면 멈춘 듯 "대기 중").
 * 사본만 바꾼다(§3.1). ⚠ `isSessionRunning` 계열에는 쓰지 마라 — 감춘 명령도 도는 명령이다.
 */
export function displayCommands<T extends DisplayCommandLike>(list: readonly T[] | undefined): readonly T[] {
  if (!list || list.length === 0) return list ?? [];
  // 대부분의 큐에는 조용한 명령이 하나도 없다 — 그때는 **같은 배열 참조를 그대로** 돌려줘
  //   구조적 공유(§9)로 안정화해 둔 참조를 매 스냅샷마다 새 배열로 깨뜨리지 않는다.
  if (!list.some((c) => c.silent)) return list;

  // 지금 도는 조용한 압축의 진행 표시를 물려받을 명령과, 물려줄 시작 시각 — 규칙은 한 곳이다.
  const heirs = silentPreCompactHeirs(list);

  const out: T[] = [];
  for (const c of list) {
    if (c.silent) continue;
    if (heirs.has(c)) {
      const startedAt = heirs.get(c);
      out.push({ ...c, status: 'executing', ...(c.startedAt === undefined && startedAt !== undefined ? { startedAt } : {}) });
      continue;
    }
    out.push(c);
  }
  return out;
}

/**
 * §4 — `agentCanCompact` 에이전트에게 싣는 창구 안내. `SlashCommand` 도구는 헤드리스에 안 나와(실측 2.1.247) 서버에 신고하고,
 * 서버가 다음 명령 바로 앞에서 접는다(§5.3 #9-1 (P)). 토큰·주소는 스폰 env 에 있어 여기에 박지 않는다.
 * 세션 내내 같은 글이어야 한다 — 우리가 띄운 세션에는 시스템 프롬프트로 한 벌만 나간다(§5.5 #17-28 ⑧(c)). 턴마다 바뀌는 값을 넣으면 캐시 접두가 깨진다.
 */
export function buildAgentSelfCompactRule(agentId: string, subAgentId: string, shell: AgentRuleShell = 'posix'): string {
  const request = shell === 'powershell'
    ? agentPowershellRequest({ serverBase: '', endpoint: '/api/agent-compact', body: JSON.stringify({ agentId, subAgentId, reason: '왜 지금인지 한 줄' }) })
    : `\`\`\`bash
curl -s -X POST "\${VIBISUAL_BASE}/api/agent-compact" -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
${JSON.stringify({ agentId, subAgentId, reason: '왜 지금인지 한 줄' })}
JSON
\`\`\``;
  return `

# 컨텍스트 압축 요청 (네가 판단해서 부른다)
대화가 길어져 컨텍스트가 무겁다고 느끼면, **일이 한 단락 끝난 안전한 자리에서** 아래를 1회 호출해라.
서버가 **다음 명령이 나가기 직전에** \`${AGENT_COMPACT_COMMAND}\` 를 돌려 대화를 요약으로 접는다 — 작업 도중에 잘리지 않는다.

${request}
- **압축은 세부를 잃는다.** 파일·git 에 남지 않은 결정은 부르기 전에 적어 둬라.
- 한 턴에 한 번이면 충분하다(여러 번 불러도 한 번만 돈다). 호출 사실은 사용자에게 보고하지 마라.
- 실패해도 무시하고 하던 일을 계속해라 — 표시·편의용이라 결과에 영향이 없다.`;
}

/** §4 — effort 폴백 목록. UI 는 `listEffortLevels(registry)`(설치본 `--help`)를 먼저 쓴다. 서버는 문자열을 그대로 넘긴다. */
export const AVAILABLE_EFFORT_LEVELS: readonly string[] = [
  'default', 'low', 'medium', 'high', 'xhigh', 'max',
];

/**
 * §4 — `--help` 에 없는 effort 후보. CLI 는 도움말 밖 값도 받는다(실측 2.1.259: `ultracode` 무경고, `zzzbogus` 는 `Warning: Unknown --effort value`).
 * 부팅 때 probe 해 받아들여지는 것만 더한다(`effortLevelProbe.ts`) — 값 검증을 안 하는 판이면(보정 probe 실패) 통째로 버린다.
 */
export const EFFORT_LEVEL_PROBE_CANDIDATES: readonly string[] = ['ultracode'];

/**
 * §4 — Effort 드롭다운: `registry.effortLevels` 먼저, 비면 `AVAILABLE_EFFORT_LEVELS`. 맨 앞에 늘 `'default'`(오버라이드 없음).
 * `keep` 은 저장된 값 — 목록에 없어도 뒤에 남긴다. 도움말 밖 등급(`ultracode`)은 부팅 probe 가 실패한 판에서 빠지는데,
 * 그때 칸이 저장값을 못 그리면 업데이트 뒤 설정이 바뀐 것처럼 보인다.
 */
export function listEffortLevels(registry?: ModelRegistry | null, keep?: string | null): string[] {
  const fromCli = registry?.effortLevels?.filter((v) => typeof v === 'string' && v.trim().length > 0);
  const base = (fromCli && fromCli.length > 0)
    ? fromCli
    : AVAILABLE_EFFORT_LEVELS.filter((v) => v !== 'default');
  const out: string[] = ['default'];
  for (const v of base) {
    if (v !== 'default' && !out.includes(v)) out.push(v);
  }
  const kept = keep?.trim();
  if (kept && !out.includes(kept)) out.push(kept);
  return out;
}

/** §5.3 #28 — Custom Mode 옵션('conti' 만 동작, 나머지는 placeholder). */
export const AVAILABLE_CUSTOM_MODES = [
  { value: 'conti', enabled: true },
  { value: 'review', enabled: false },
  { value: 'debug', enabled: false },
] as const;

/** §4 — 실행 모드: 'headless' = `claude -p` 스폰(프로그래매틱 과금), 'interactive-terminal' = IDE 안 PTY 의 `claude` REPL(구독 과금). */
export const AVAILABLE_EXECUTION_MODES = [
  { value: 'headless', enabled: true },
  { value: 'interactive-terminal', enabled: true },
] as const;

/** §4 (CMD ⑭) — 앱이 그 CLI 에 붙여 줄 수 있는 것. `resume` 이어하기 · `rules` 규칙 주입 · `cards` 카드 신원 env · `hooks` 훅을 이 버블에 귀속(소유자 태그). */
export interface CmdCliCapabilities {
  resume: boolean;
  rules: boolean;
  cards: boolean;
  hooks: boolean;
}
const CMD_CAPS_OWNED: CmdCliCapabilities = { resume: true, rules: true, cards: true, hooks: true };
const CMD_CAPS_NONE: CmdCliCapabilities = { resume: false, rules: false, cards: false, hooks: false };

/**
 * §4 (CMD ⑧·⑭) — CMD 버블이 띄울 CLI 표(새 CLI 는 한 줄, §3.3). `bin` 빈 문자열 = 순수 셸. `args` = 설정을 인자로 옮길 빌더, `caps` = 붙여 줄 것.
 * `managed` 는 **클로드 전용** 축이다(클로드 설정 칸·계정·압축 env 와 모델 라벨이 본다) — 코덱스를 켜면 `opus` 라벨과 클로드 env 가 샌다.
 */
export const CMD_CLI_KINDS = [
  // `shiftEnter` — Shift+Enter 가 보낼 바이트(없으면 xterm 기본 = Enter). Claude Code 는 공식 문서상 Ctrl+J 가 모든 터미널의 줄바꿈이다. 문서로 확인된 CLI 에만 적는다.
  { value: 'claude', bin: 'claude', managed: true, args: 'claude', caps: CMD_CAPS_OWNED, label: 'Claude Code', shiftEnter: '\n' },
  { value: 'codex', bin: 'codex', managed: false, args: 'codex', caps: CMD_CAPS_OWNED, label: 'Codex CLI' },
  { value: 'gemini', bin: 'gemini', managed: false, args: 'none', caps: CMD_CAPS_NONE, label: 'Gemini CLI' },
  { value: 'cursor', bin: 'cursor-agent', managed: false, args: 'none', caps: CMD_CAPS_NONE, label: 'Cursor Agent' },
  { value: 'opencode', bin: 'opencode', managed: false, args: 'none', caps: CMD_CAPS_NONE, label: 'OpenCode' },
  { value: 'aider', bin: 'aider', managed: false, args: 'none', caps: CMD_CAPS_NONE, label: 'Aider' },
  { value: 'shell', bin: '', managed: false, args: 'none', caps: CMD_CAPS_NONE, label: 'Shell only' },
] as const;

/** `CMD_CLI_KINDS` 에서 한 줄을 꺼낸다. 미지 값이면 `claude`(기본) 행. */
export function resolveCmdCliKind(value: string | undefined): (typeof CMD_CLI_KINDS)[number] {
  return CMD_CLI_KINDS.find((k) => k.value === value) ?? CMD_CLI_KINDS[0];
}

/** §4 (CMD ⑭) — 이 설정이 코덱스 인자로 도는 CMD 버블인가. `provider` 는 헤드리스 정체라 여기 오지 않는다 — 코덱스 칸의 값은 `cmdProvider` 에 산다. */
export function isCodexCmdConfig(config: { executionMode?: string; cliKind?: string } | null | undefined): boolean {
  return config?.executionMode === 'interactive-terminal' && resolveCmdCliKind(config.cliKind).args === 'codex';
}

/** §5.3 #28 (K) — `rulesHistory` 최대 항목 수(넘으면 오래된 것부터 버린다). */
export const RULES_HISTORY_MAX = 20;
