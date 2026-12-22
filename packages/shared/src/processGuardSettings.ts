/** 에이전트가 띄운 프로세스의 보호 설정과 토큰 절약 설정(§5.3 #9-1 · #9-2). */
import type { RetentionSettings, TokenSaverSettings, TokenSaverPreset, BackgroundTaskProbeSettings, ProcessGuardSettings } from './types.js';
import {
  FILE_EDIT_RETENTION_DAYS,
  MAX_FILE_EDIT_PATHS,
  FILE_EDIT_MERGE_WINDOW_MS,
  COMPLETED_COMMAND_MAX_PER_SESSION,
  SUB_STREAM_RETENTION_DAYS,
  ATTACHMENT_RETENTION_DAYS,
  AUDIT_ENTRIES_MAX_PER_PROJECT,
  TRASH_RETENTION_DAYS,
  INSURANCE_RETENTION_DAYS,
  INSURANCE_VAULT_MAX_MB,
  DEFAULT_BG_TASK_PROBE_SETTINGS,
  RETENTION_DAY_MS,
} from './retentionPolicy.js';
import { SESSION_ROLLOVER_MAX_MB, SESSION_ROLLOVER_MIN_MB } from './contextInsurance.js';

// ─── §5.3 #9-2 에이전트가 띄운 프로세스의 보호 (묶음 · 메모리 상한 · 정리) ───
// Claude Code 는 Windows 에서 bash.exe 만 끊어 자손이 고아로 남고(#76353) Node 묶음은 직계만 묶는다 — 손자까지 우리가 책임진다(실측 2026-10-12: grep 둘이 커밋 97GB).

/** 감시 주기. 평소 비용은 묶음·그룹 조회 몇 번이다(우리 것만 잰다). */
export const PROCESS_GUARD_TICK_MS = 15_000;

/** Windows 에서 묶음 없이(바인딩 실패) PowerShell 로 목록을 뜰 때의 주기 — 그 조회가 무겁다. */
export const PROCESS_GUARD_FALLBACK_TICK_MS = 60_000;

/** 프로세스 하나의 상한의 하한 — 정당한 큰 작업(언리얼 쿡·빌드)을 막지 않을 만큼 넉넉히. */
export const PROCESS_MEMORY_CAP_FLOOR_BYTES = 16 * 1024 ** 3;

/** 프로세스 하나의 상한 기본값 — 실메모리의 백분율. */
export const PROCESS_MEMORY_CAP_DEFAULT_PERCENT = 50;

/** 시스템 압박 바닥 — 여유가 전체의 이 비율 아래로 떨어지면 압박이다. */
export const MEMORY_PRESSURE_FLOOR_RATIO = 0.05;

/** 시스템 압박 바닥의 하한 — 작은 기계에서도 이만큼은 남긴다. */
export const MEMORY_PRESSURE_FLOOR_MIN_BYTES = 2 * 1024 ** 3;

/** 압박 때 끊을 후보의 최소 크기 — 작은 것을 끊어 봐야 여유가 돌아오지 않는다. */
export const PRESSURE_VICTIM_MIN_BYTES = 1024 ** 3;

/** 에이전트 본체(claude·codex)를 압박 후보로 삼는 최소 크기 — 본체를 끊으면 세션이 통째로 멈춘다. */
export const PRESSURE_ROOT_VICTIM_MIN_BYTES = 8 * 1024 ** 3;

/** 본체가 내려간 뒤 남은 자손을 정리하기까지의 유예 — 스스로 끝나는 중인 것을 기다린다. */
export const SESSION_END_REAP_GRACE_MS = 3_000;

/** 알림 줄의 머리. 하이픈이 칩 패턴(`[a-z0-9_]+`) 밖이라 표준·간결 밀도에서도 숨지 않는다. */
export const PROCESS_GUARD_NOTICE_TAG = '[process-guard]';

/** 보호 설정 기본값 — `AppState.processGuard` 가 없을 때(구버전) 이 값으로 동작한다. */
export const DEFAULT_PROCESS_GUARD_SETTINGS: ProcessGuardSettings = {
  enabled: true,
  memoryCapPercent: PROCESS_MEMORY_CAP_DEFAULT_PERCENT,
  pressureKill: true,
  reapOnSessionEnd: true,
};

/** 설정 UI 입력 한계. `memoryCapPercent: 0` 은 "상한 없음"이라 허용한다. */
export const PROCESS_GUARD_LIMITS = { memoryCapPercent: { min: 0, max: 100, step: 5 } } as const;

/** 들어온 보호 설정을 안전한 값으로 정규화한다(서버·클라 공용 — 판정이 두 벌이 되면 어긋난다). */
export function normalizeProcessGuardSettings(
  input?: Partial<ProcessGuardSettings> | null,
): ProcessGuardSettings {
  const out = { ...DEFAULT_PROCESS_GUARD_SETTINGS };
  if (!input || typeof input !== 'object') return out;
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled;
  if (typeof input.pressureKill === 'boolean') out.pressureKill = input.pressureKill;
  if (typeof input.reapOnSessionEnd === 'boolean') out.reapOnSessionEnd = input.reapOnSessionEnd;
  if (typeof input.memoryCapPercent === 'number' && Number.isFinite(input.memoryCapPercent)) {
    const { min, max } = PROCESS_GUARD_LIMITS.memoryCapPercent;
    out.memoryCapPercent = Math.min(max, Math.max(min, Math.round(input.memoryCapPercent)));
  }
  return out;
}

export const DEFAULT_RETENTION_SETTINGS: RetentionSettings = {
  fileEditRetentionDays: FILE_EDIT_RETENTION_DAYS,
  maxFileEditPaths: MAX_FILE_EDIT_PATHS,
  fileEditMergeWindowMs: FILE_EDIT_MERGE_WINDOW_MS,
  completedCommandMaxPerSession: COMPLETED_COMMAND_MAX_PER_SESSION,
  subStreamRetentionDays: SUB_STREAM_RETENTION_DAYS,
  attachmentRetentionDays: ATTACHMENT_RETENTION_DAYS,
  auditEntryMaxPerProject: AUDIT_ENTRIES_MAX_PER_PROJECT,
  trashRetentionDays: TRASH_RETENTION_DAYS,
  insuranceRetentionDays: INSURANCE_RETENTION_DAYS,
  insuranceVaultMaxMB: INSURANCE_VAULT_MAX_MB,
  insuranceMirror: true,
};

/** `RETENTION_LIMITS` — 설정 UI 입력 한계. `min: 0` = 무제한이라 허용(§3.2.3). */
/**
 * 숫자 축만 골라낸 키 — 스위치(boolean) 축은 min/max/step 이 뜻을 갖지 않는다.
 * 이렇게 파생시켜야 새 축을 넣을 때 **컴파일러가 빠뜨림을 잡아 준다**(손으로 나열하면 조용히 샌다).
 */
export type NumericRetentionKey = {
  [K in keyof RetentionSettings]: RetentionSettings[K] extends number ? K : never;
}[keyof RetentionSettings];

export const RETENTION_LIMITS: Record<NumericRetentionKey, { min: number; max: number; step: number }> = {
  fileEditRetentionDays: { min: 0, max: 3650, step: 1 },
  maxFileEditPaths: { min: 0, max: 100_000, step: 10 },
  fileEditMergeWindowMs: { min: 0, max: 600_000, step: 1_000 },
  completedCommandMaxPerSession: { min: 0, max: 100_000, step: 10 },
  subStreamRetentionDays: { min: 0, max: 3650, step: 1 },
  attachmentRetentionDays: { min: 0, max: 3650, step: 1 },
  auditEntryMaxPerProject: { min: 0, max: 100_000, step: 50 },
  trashRetentionDays: { min: 0, max: 3650, step: 1 },
  insuranceRetentionDays: { min: 0, max: 3650, step: 1 },
  // 저장고 예산은 GB 단위로 올리는 일이 잦아 step 을 크게 잡는다(0 = 무제한 — §3.2.3).
  insuranceVaultMaxMB: { min: 0, max: 1_000_000, step: 64 },
};

/** §5.5 #17-9 ⑭(g) — 판정 설정의 입력 한계. `quietMinutes: 0` 은 "끔"이라 허용한다. */
export const BG_TASK_PROBE_LIMITS = { quietMinutes: { min: 0, max: 1440, step: 1 } } as const;

/** 판정에 쓸 수 있는 모델 별칭 — 목록 밖 값은 기본값으로 되돌린다(임의 문자열이 CLI 로 새지 않게). */
export const BG_TASK_PROBE_MODELS = ['haiku', 'sonnet', 'opus'] as const;

/**
 * 들어온 판정 설정을 안전한 값으로 정규화한다(서버·클라 공용 — 판정이 두 벌이 되면 어긋난다).
 * 모르는 값·범위 밖·목록 밖 모델은 전부 기본값으로 되돌린다.
 */
export function normalizeBgTaskProbeSettings(
  input?: Partial<BackgroundTaskProbeSettings> | null,
): BackgroundTaskProbeSettings {
  const out = { ...DEFAULT_BG_TASK_PROBE_SETTINGS };
  if (!input || typeof input !== 'object') return out;
  if (typeof input.enabled === 'boolean') out.enabled = input.enabled;
  if (typeof input.autoClose === 'boolean') out.autoClose = input.autoClose;
  if (typeof input.killProcess === 'boolean') out.killProcess = input.killProcess;
  if (typeof input.quietMinutes === 'number' && Number.isFinite(input.quietMinutes)) {
    const { min, max } = BG_TASK_PROBE_LIMITS.quietMinutes;
    out.quietMinutes = Math.min(max, Math.max(min, Math.floor(input.quietMinutes)));
  }
  if (typeof input.model === 'string' && (BG_TASK_PROBE_MODELS as readonly string[]).includes(input.model)) {
    out.model = input.model;
  }
  return out;
}

/**
 * 들어온 보존 설정을 안전한 값으로 정규화한다(서버·클라 공용 — 판정이 두 벌이 되면 어긋난다).
 * 숫자가 아니거나 범위를 벗어나면 기본값/경계로 되돌린다.
 */
export function normalizeRetentionSettings(input?: Partial<RetentionSettings> | null): RetentionSettings {
  const out = { ...DEFAULT_RETENTION_SETTINGS };
  if (!input || typeof input !== 'object') return out;
  for (const key of Object.keys(RETENTION_LIMITS) as NumericRetentionKey[]) {
    const raw = input[key];
    if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
    const { min, max } = RETENTION_LIMITS[key];
    out[key] = Math.min(max, Math.max(min, Math.floor(raw)));
  }
  // 스위치 축은 범위가 아니라 참/거짓이다 — 값이 안 왔으면 기본값을 그대로 둔다(끔으로 넘겨짚지 않는다).
  if (typeof input.insuranceMirror === 'boolean') out.insuranceMirror = input.insuranceMirror;
  return out;
}

/**
 * 보존 기간 판정 한 곳 — `0`(무제한)을 여기서만 해석한다.
 * 여러 곳에서 `days > 0 && age > days*DAY` 를 각자 쓰면 한 곳이 빠졌을 때 조용히 무제한이 된다.
 */
export function isExpiredByDays(timestampMs: number, days: number, now: number = Date.now()): boolean {
  if (!Number.isFinite(days) || days <= 0) return false; // 0 = 무제한
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return false; // 시각 미상은 건드리지 않는다
  return now - timestampMs > days * RETENTION_DAY_MS;
}

// ─── 토큰 절약 (§5.3 #9-1 · 토큰 축 J·K·M·N·O·R) ───

/**
 * §5.3 #9-1 (K축) — 생성 상한의 **하한**. 0(끔)이 아닌 값은 이 아래로 못 내려간다.
 * 너무 낮게 잡으면 답이 문장 중간에서 잘려 같은 일을 다시 시키게 된다(= 절약이 아니다).
 */
export const TOKEN_SAVER_OUTPUT_FLOOR = 1024;

/** 전 축이 꺼진 기본값 — `AppState.tokenSaver` 가 없을 때(구버전) 이 값으로 판정한다. */
export const DEFAULT_TOKEN_SAVER_SETTINGS: TokenSaverSettings = {
  preset: 'off',
  bashMaxOutputChars: 0,
  mcpMaxOutputTokens: 0,
  maxOutputTokens: 0,
  maxThinkingTokens: 0,
  disableNonEssentialModelCalls: false,
  maxConcurrentAgents: 0,
  spawnStaggerMs: 0,
};

/** `NumericRetentionKey` 와 같은 수법 — 숫자 축만 파생(빠뜨림을 컴파일러가 잡는다). */
// 선택 칸(`sessionRolloverMB` 등)은 뺀다 — 미설정이면 키가 없어야 하는 축이라 숫자 축 루프(클램프·프리셋 비교)에 들면 안 된다.
export type NumericTokenSaverKey = {
  [K in keyof TokenSaverSettings]-?: undefined extends TokenSaverSettings[K] ? never
    : TokenSaverSettings[K] extends number ? K : never;
}[keyof TokenSaverSettings];

/** 설정 UI 가 쓰는 입력 한계. `min: 0` 은 전부 "그 축 끄기"라 허용한다. */
export const TOKEN_SAVER_LIMITS: Record<NumericTokenSaverKey, { min: number; max: number; step: number }> = {
  // CLI 상한이 150,000자다(그 위는 CLI 가 자른다) — 그보다 크게 받을 이유가 없다.
  bashMaxOutputChars: { min: 0, max: 150_000, step: 1_000 },
  mcpMaxOutputTokens: { min: 0, max: 200_000, step: 1_000 },
  maxOutputTokens: { min: 0, max: 64_000, step: 1_000 },
  maxThinkingTokens: { min: 0, max: 64_000, step: 1_000 },
  maxConcurrentAgents: { min: 0, max: 64, step: 1 },
  spawnStaggerMs: { min: 0, max: 60_000, step: 500 },
};

/** §5.3 #9-1 프리셋 — 값을 채우는 손일 뿐 판정은 값으로. `off` = 기능 전과 바이트 단위로 같은 env · `balanced` = 문맥 증가만 늦춤 · `saver` = 생성 상한까지(긴 답이 잘릴 수 있다). 압축은 어느 벌도 건드리지 않는다(CLI 몫 — §4 CLI 사양 추종 (5)). */
export const TOKEN_SAVER_PRESET_VALUES: Record<Exclude<TokenSaverPreset, 'custom'>, TokenSaverSettings> = {
  off: { ...DEFAULT_TOKEN_SAVER_SETTINGS, preset: 'off' },
  balanced: {
    preset: 'balanced',
    bashMaxOutputChars: 20_000,
    mcpMaxOutputTokens: 10_000,
    maxOutputTokens: 0,
    maxThinkingTokens: 0,
    disableNonEssentialModelCalls: true,
    maxConcurrentAgents: 4,
    spawnStaggerMs: 1_500,
  },
  saver: {
    preset: 'saver',
    bashMaxOutputChars: 8_000,
    mcpMaxOutputTokens: 4_000,
    maxOutputTokens: 8_000,
    maxThinkingTokens: 4_000,
    disableNonEssentialModelCalls: true,
    maxConcurrentAgents: 2,
    spawnStaggerMs: 3_000,
  },
};

/** 값 → 프리셋 역판정. 어느 벌과도 값이 다르면 `custom`(프리셋을 지어내지 않는다). */
export function detectTokenSaverPreset(input: TokenSaverSettings): TokenSaverPreset {
  for (const name of ['off', 'balanced', 'saver'] as const) {
    const preset = TOKEN_SAVER_PRESET_VALUES[name];
    const same = (Object.keys(TOKEN_SAVER_LIMITS) as NumericTokenSaverKey[]).every((k) => input[k] === preset[k])
      && input.disableNonEssentialModelCalls === preset.disableNonEssentialModelCalls;
    if (same) return name;
  }
  return 'custom';
}

/** 절약 설정 정규화(서버·클라 공용). 표에 없는 옛 칸은 버리고, 켠 값은 `TOKEN_SAVER_OUTPUT_FLOOR` 아래로 못 간다. `preset` 은 값에서 다시 판정한다. */
export function normalizeTokenSaverSettings(input?: Partial<TokenSaverSettings> | null): TokenSaverSettings {
  const out: TokenSaverSettings = { ...DEFAULT_TOKEN_SAVER_SETTINGS };
  if (input && typeof input === 'object') {
    for (const key of Object.keys(TOKEN_SAVER_LIMITS) as NumericTokenSaverKey[]) {
      const raw = input[key];
      if (typeof raw !== 'number' || !Number.isFinite(raw)) continue;
      const { min, max } = TOKEN_SAVER_LIMITS[key];
      out[key] = Math.min(max, Math.max(min, Math.floor(raw)));
    }
    if (typeof input.disableNonEssentialModelCalls === 'boolean') {
      out.disableNonEssentialModelCalls = input.disableNonEssentialModelCalls;
    }
    // (R) 교대 — 켰을 때만 키를 둔다(끈 사용자의 저장본·판정이 기능 전과 같게). 임계는 정해 둔 값만 맞춰 남긴다.
    if (input.sessionRollover === true) out.sessionRollover = true;
    const mb = input.sessionRolloverMB;
    if (typeof mb === 'number' && Number.isFinite(mb)) {
      out.sessionRolloverMB = Math.min(SESSION_ROLLOVER_MAX_MB, Math.max(SESSION_ROLLOVER_MIN_MB, Math.floor(mb)));
    }
  }
  if (out.maxOutputTokens > 0) out.maxOutputTokens = Math.max(TOKEN_SAVER_OUTPUT_FLOOR, out.maxOutputTokens);
  if (out.maxThinkingTokens > 0) out.maxThinkingTokens = Math.max(TOKEN_SAVER_OUTPUT_FLOOR, out.maxThinkingTokens);
  out.preset = detectTokenSaverPreset(out);
  return out;
}

/** §5.3 #9-1 — 에이전트 값 → 전역 값 → 미설정. 에이전트 `0`/미설정 = 전역을 따른다(`bashDefaultTimeoutMs` 규약) — 조일 수는 있어도 풀 수는 없다. 결과 `0` 이면 env 키를 만들지 않는다. */
export function resolveTokenSaverNumber(agentValue: number | undefined, globalValue: number): number {
  if (typeof agentValue === 'number' && Number.isFinite(agentValue) && agentValue > 0) return Math.floor(agentValue);
  return globalValue;
}

/**
 * §5.3 #9-1 (J·K·M) — 절약 축 → 스폰 env. ⚠ 켜지 않은 축은 키를 넣지 않는다(전부 꺼지면 기능 전과 바이트 단위로 같다).
 * ⚠ `CLAUDE_AUTOCOMPACT_PCT_OVERRIDE` 를 다시 넣지 마라 — 네이티브 1M 모델에서 CLI 기본 압축 창을 400K → 1M 으로 되돌려 오히려 늦춘다(공식 env-vars).
 * `DISABLE_NON_ESSENTIAL_MODEL_CALLS` 는 값을 보므로 끌 때 키를 뺀다(빈 문자열은 판본에 따라 참).
 */
export function buildTokenSaverEnv(
  agent: {
    bashMaxOutputChars?: number;
    mcpMaxOutputTokens?: number;
    maxOutputTokens?: number;
    maxThinkingTokens?: number;
    disableNonEssentialModelCalls?: boolean;
  } | undefined,
  global: TokenSaverSettings = DEFAULT_TOKEN_SAVER_SETTINGS,
): Record<string, string> {
  const env: Record<string, string> = {};
  const bash = resolveTokenSaverNumber(agent?.bashMaxOutputChars, global.bashMaxOutputChars);
  if (bash > 0) env['BASH_MAX_OUTPUT_LENGTH'] = String(Math.min(TOKEN_SAVER_LIMITS.bashMaxOutputChars.max, bash));
  const mcp = resolveTokenSaverNumber(agent?.mcpMaxOutputTokens, global.mcpMaxOutputTokens);
  if (mcp > 0) env['MAX_MCP_OUTPUT_TOKENS'] = String(mcp);
  const out = resolveTokenSaverNumber(agent?.maxOutputTokens, global.maxOutputTokens);
  if (out > 0) env['CLAUDE_CODE_MAX_OUTPUT_TOKENS'] = String(Math.max(TOKEN_SAVER_OUTPUT_FLOOR, out));
  const think = resolveTokenSaverNumber(agent?.maxThinkingTokens, global.maxThinkingTokens);
  if (think > 0) env['MAX_THINKING_TOKENS'] = String(Math.max(TOKEN_SAVER_OUTPUT_FLOOR, think));
  // 스위치도 숫자 축과 같은 방향이다 — 에이전트는 **더 끌 수만** 있고 전역이 끈 것을 되살리지 못한다.
  const noExtra = agent?.disableNonEssentialModelCalls === true || global.disableNonEssentialModelCalls;
  if (noExtra) env['DISABLE_NON_ESSENTIAL_MODEL_CALLS'] = '1';
  return env;
}
