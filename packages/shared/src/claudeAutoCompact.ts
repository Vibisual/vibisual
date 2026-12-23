import {
  CLI_AUTO_COMPACT_MIN_WINDOW, CLI_AUTO_COMPACT_RESERVE, cliAutoCompactWindow, normalizeModelId, resolveAliasToLatest,
} from './constants.js';
import type { ModelRegistry } from './types.js';

/**
 * §4 상태바 자동 압축 칸 — Claude CLI 자신의 자동 압축 설정을 읽고 고치는 순수 함수. 우리 사본은 두지 않는다.
 * 근거: 공개 문서 code.claude.com/docs/en/model-config 「Set the auto-compact window」 · settings-reference `modelSettings`·`autoCompactWindow`·`autoCompactEnabled`.
 */

/** 창 하나 — 토큰 수, 또는 CLI 가 모델에 맞춰 고르는 `auto`. */
export type AutoCompactWindow = number | 'auto';

/** 에이전트 하나가 공통 설정 대신 쓰는 값(`AgentConfig.autoCompactOwn`). 없으면 공통을 따른다. */
export type AgentAutoCompact = 'off' | AutoCompactWindow;

/** 값이 정해진 자리. 앞이 이긴다(`agent` = 스폰이 싣는 `--settings`, `default` = 아무 데도 없음). */
export type AutoCompactScope = 'env' | 'managed' | 'agent' | 'local' | 'project' | 'user' | 'default';

/** 세션의 CLI 가 답한 값(`get_context_usage`). 스냅샷 사본에만 싣는다. */
export interface SessionAutoCompact {
  enabled: boolean;
  window: number;
  /** 접기 시작하는 문맥 크기. 꺼져 있으면 없다. */
  startsAt?: number;
  /** 저장했지만 이 자식에는 아직 안 실린 값(창의 토큰 수 또는 끔). `background` = 배경 작업이 끝난 뒤의 턴부터. */
  next?: number | 'off';
  hold?: 'turn' | 'background';
}

/** 모델 하나의 CLI 설정 — `GET /api/claude-auto-compact` 의 답. */
export interface ClaudeAutoCompactState {
  model: string;
  contextMax: number;
  /** 공통 — 사용자 설정 파일이 모든 모델에 정한 값. */
  commonWindow: AutoCompactWindow;
  commonEnabled: boolean;
  /** 같은 파일이 이 모델에만 정한 창(`/autocompact` 가 적는 자리). 있으면 공통 창을 이긴다. */
  modelWindow?: AutoCompactWindow;
  /** 이 에이전트가 따로 정한 값. 없으면 공통을 따른다. */
  own?: AgentAutoCompact;
  /** 우선순위까지 푼 값과 그 자리. */
  window: AutoCompactWindow;
  windowFrom: AutoCompactScope;
  enabled: boolean;
  enabledFrom: AutoCompactScope;
  /** `auto` 를 토큰으로 편 값 — CLI 가 답한 창, 아직 못 들었으면 공식 기본. */
  autoWindow: number;
  /** `window` 를 토큰으로 편 값. */
  effectiveWindow: number;
  startsAt: number;
  /** 고른 CLI 가 모델별 창을 읽는 판인가. 판을 모르면 읽는다고 본다. */
  supported: boolean;
  cliVersion?: string;
}

/** 설정 파일 한 겹. `settings` 는 읽은 그대로다. */
export interface AutoCompactLayer {
  scope: Exclude<AutoCompactScope, 'env' | 'default'>;
  settings: Record<string, unknown> | null;
}

function asRecord(v: unknown): Record<string, unknown> | null {
  return typeof v === 'object' && v !== null && !Array.isArray(v) ? v as Record<string, unknown> : null;
}

/** 설정 파일에 적힌 창. CLI 가 받지 않는 값(하한 미만·글자)은 없는 것으로 읽는다. */
export function readAutoCompactWindowValue(v: unknown): AutoCompactWindow | undefined {
  if (v === 'auto') return 'auto';
  return typeof v === 'number' && Number.isFinite(v) && v >= CLI_AUTO_COMPACT_MIN_WINDOW ? Math.floor(v) : undefined;
}

/** `200000`·`500k`·`1M` → 토큰 수. 못 읽으면 undefined. */
function parseTokenText(text: string): number | undefined {
  const m = /^(\d+(?:\.\d+)?)\s*([km])?$/i.exec(text.trim());
  if (!m) return undefined;
  const unit = m[2]?.toLowerCase();
  const n = Number(m[1]) * (unit === 'm' ? 1_000_000 : unit === 'k' ? 1_000 : 1);
  return Number.isFinite(n) ? Math.floor(n) : undefined;
}

/** 직접 입력 칸 — `/autocompact` 와 같은 꼴을 받는다(100~1000 맨숫자는 천 단위). 하한 미만·못 읽으면 undefined. */
export function parseAutoCompactInput(text: string): AutoCompactWindow | undefined {
  if (text.trim().toLowerCase() === 'auto') return 'auto';
  const raw = parseTokenText(text);
  if (raw === undefined) return undefined;
  const tokens = /^\d+$/.test(text.trim()) && raw >= 100 && raw <= 1_000 ? raw * 1_000 : raw;
  return tokens >= CLI_AUTO_COMPACT_MIN_WINDOW ? tokens : undefined;
}

/** `CLAUDE_CODE_AUTO_COMPACT_WINDOW` — 맨숫자는 늘 토큰 수이고 하한 미만은 하한으로 올린다(공식 표). */
function envWindow(value: string | undefined): number | undefined {
  if (!value?.trim()) return undefined;
  const n = parseTokenText(value);
  return n === undefined || n <= 0 ? undefined : Math.max(n, CLI_AUTO_COMPACT_MIN_WINDOW);
}

const isOn = (v: string | undefined): boolean => v === '1' || v?.toLowerCase() === 'true';

/** 화면·대화록의 모델 이름 → 설정 파일의 키(날짜·`[1m]` 꼬리를 떼고 별칭은 레지스트리가 아는 만큼 편다). */
export function autoCompactModelKey(model: string, registry?: ModelRegistry | null): string {
  const base = normalizeModelId(model.trim());
  return resolveAliasToLatest(base, registry) ?? base;
}

/** `modelSettings` 에서 이 모델의 키. CLI 처럼 별칭·날짜 꼬리로 적힌 항목도 같은 모델로 본다. */
function findModelEntryKey(modelSettings: Record<string, unknown>, key: string, registry?: ModelRegistry | null): string | undefined {
  if (Object.hasOwn(modelSettings, key)) return key;
  return Object.keys(modelSettings).find((k) => autoCompactModelKey(k, registry) === key);
}

function modelWindowInSettings(settings: Record<string, unknown> | null, key: string, registry?: ModelRegistry | null): AutoCompactWindow | undefined {
  const models = asRecord(settings?.['modelSettings']);
  const entryKey = models ? findModelEntryKey(models, key, registry) : undefined;
  return models && entryKey !== undefined ? readAutoCompactWindowValue(asRecord(models[entryKey])?.['autoCompactWindow']) : undefined;
}

function windowInSettings(settings: Record<string, unknown> | null, key: string, registry?: ModelRegistry | null): AutoCompactWindow | undefined {
  return modelWindowInSettings(settings, key, registry) ?? readAutoCompactWindowValue(settings?.['autoCompactWindow']);
}

export interface ResolveAutoCompactInput {
  model: string;
  /** 앞이 이긴다 — 관리자 → local → 프로젝트 → 사용자. */
  layers: readonly AutoCompactLayer[];
  env: Readonly<Record<string, string | undefined>>;
  /** 이 에이전트가 따로 정한 값 — 관리자 바로 다음 자리다(실측 2.1.354: `--settings` 가 local·프로젝트·사용자를 이긴다). */
  own?: AgentAutoCompact;
  registry?: ModelRegistry | null;
}

export type ResolvedAutoCompact = Pick<ClaudeAutoCompactState, 'commonWindow' | 'commonEnabled' | 'modelWindow' | 'window' | 'windowFrom' | 'enabled' | 'enabledFrom'>;

/** 저장분·REST 로 온 값 → 이 에이전트만의 값. 모르는 값은 없는 것(= 공통을 따름)으로 읽는다. */
export function readAgentAutoCompact(v: unknown): AgentAutoCompact | undefined {
  return v === 'off' ? 'off' : readAutoCompactWindowValue(v);
}

/** 창을 고른 에이전트는 켜 둔 것이다 — 공통이 꺼져 있어도 이 에이전트는 접는다. */
function agentAutoCompactSettings(own: AgentAutoCompact): Record<string, unknown> {
  return own === 'off' ? { autoCompactEnabled: false } : { autoCompactEnabled: true, autoCompactWindow: own };
}

/** 공식 우선순위대로 창과 켬/끔을 푼다. 켬/끔은 환경 변수와 설정 중 하나라도 끄면 꺼진다. */
export function resolveAutoCompactSettings({ model, layers: files, env, own, registry }: ResolveAutoCompactInput): ResolvedAutoCompact {
  const key = autoCompactModelKey(model, registry);
  const user = files.find((l) => l.scope === 'user')?.settings ?? null;
  const modelWindow = modelWindowInSettings(user, key, registry);
  const layers: readonly AutoCompactLayer[] = own === undefined ? files : [
    ...files.filter((l) => l.scope === 'managed'),
    { scope: 'agent', settings: agentAutoCompactSettings(own) },
    ...files.filter((l) => l.scope !== 'managed'),
  ];
  const out: ResolvedAutoCompact = {
    commonWindow: readAutoCompactWindowValue(user?.['autoCompactWindow']) ?? 'auto',
    commonEnabled: user?.['autoCompactEnabled'] !== false,
    ...(modelWindow !== undefined ? { modelWindow } : {}),
    window: 'auto', windowFrom: 'default', enabled: true, enabledFrom: 'default',
  };
  const fromEnv = envWindow(env['CLAUDE_CODE_AUTO_COMPACT_WINDOW']);
  if (fromEnv !== undefined) {
    out.window = fromEnv;
    out.windowFrom = 'env';
  } else {
    for (const layer of layers) {
      const w = windowInSettings(layer.settings, key, registry);
      if (w === undefined) continue;
      out.window = w;
      out.windowFrom = layer.scope;
      break;
    }
  }
  if (isOn(env['DISABLE_AUTO_COMPACT']) || isOn(env['DISABLE_COMPACT'])) {
    out.enabled = false;
    out.enabledFrom = 'env';
    return out;
  }
  const decided = layers.find((l) => typeof l.settings?.['autoCompactEnabled'] === 'boolean');
  if (decided) {
    out.enabled = decided.settings?.['autoCompactEnabled'] === true;
    out.enabledFrom = decided.scope;
  }
  return out;
}

/** 창 → 접기 시작하는 문맥 크기. 공식 문서의 두 점(400K → 약 367K, 1M → 약 967K)과 같다. */
export function autoCompactStartsAt(window: number): number {
  return Math.max(0, window - CLI_AUTO_COMPACT_RESERVE);
}

/** 1M 이지만 CLI 가 `auto` 를 따로 맞추지 않는 모델 — 모델 창 끝에서 접는다(공식 model-config 「Default auto-compact thresholds」). */
const UNTUNED_1M_MODELS: ReadonlySet<string> = new Set(['claude-opus-4-6', 'claude-sonnet-4-6']);

/** CLI 에 묻기 전의 `auto`. `tuned` = CLI 가 모델 창보다 작게 맞춘 창(스폰에 실어 고정할 값). */
export function defaultAutoWindow(modelKey: string, contextMax: number): { window: number; tuned: boolean } {
  const window = UNTUNED_1M_MODELS.has(modelKey) ? contextMax : cliAutoCompactWindow(contextMax) ?? contextMax;
  return { window, tuned: window < contextMax };
}

/** 설정된 창을 토큰으로 편다. CLI 는 어떤 값이든 모델 창에서 자른다. */
export function effectiveAutoCompactWindow(window: AutoCompactWindow, contextMax: number, autoWindow: number): number {
  return Math.min(window === 'auto' ? autoWindow : window, contextMax);
}

/**
 * 사용자 설정에 공통 창을 적은 새 객체. 모델마다 따로 남은 창은 걷는다 — 그쪽이 이겨 공통이 안 먹는다.
 * `auto` 는 키를 뺀다. 다른 칸은 건드리지 않는다.
 */
export function withCommonAutoCompactWindow(settings: Record<string, unknown>, window: AutoCompactWindow): Record<string, unknown> {
  const out: Record<string, unknown> = { ...settings };
  if (window === 'auto') delete out['autoCompactWindow'];
  else out['autoCompactWindow'] = window;
  const models = asRecord(settings['modelSettings']);
  if (!models || !Object.values(models).some((entry) => asRecord(entry)?.['autoCompactWindow'] !== undefined)) return out;
  const kept = Object.entries(models).flatMap(([key, value]): [string, unknown][] => {
    const entry = asRecord(value);
    if (entry?.['autoCompactWindow'] === undefined) return [[key, value]];
    const { autoCompactWindow: _dropped, ...rest } = entry;
    return Object.keys(rest).length > 0 ? [[key, rest]] : [];
  });
  if (kept.length > 0) out['modelSettings'] = Object.fromEntries(kept);
  else delete out['modelSettings'];
  return out;
}

/** 사용자 설정에 이 모델의 창을 적은 새 객체 — `/autocompact` 가 적는 모양 그대로. 다른 칸은 건드리지 않는다. */
export function withAutoCompactWindow(
  settings: Record<string, unknown>, model: string, window: AutoCompactWindow, registry?: ModelRegistry | null,
): Record<string, unknown> {
  const key = autoCompactModelKey(model, registry);
  const models = asRecord(settings['modelSettings']) ?? {};
  const entryKey = findModelEntryKey(models, key, registry) ?? key;
  const entry = Object.hasOwn(models, entryKey) ? asRecord(models[entryKey]) : null;
  return { ...settings, modelSettings: { ...models, [entryKey]: { ...entry, autoCompactWindow: window } } };
}

/** `modelSettings` 의 모델별 창만 — 계정 슬롯 사본을 호스트로 올릴 때의 대조 재료. */
export function autoCompactWindowsOf(settings: Record<string, unknown> | null): Record<string, AutoCompactWindow> {
  const out: Record<string, AutoCompactWindow> = {};
  for (const [key, entry] of Object.entries(asRecord(settings?.['modelSettings']) ?? {})) {
    const w = readAutoCompactWindowValue(asRecord(entry)?.['autoCompactWindow']);
    if (w !== undefined) out[key] = w;
  }
  return out;
}

/** 카드가 내놓는 창 — 모델 창보다 큰 것은 뺀다. */
export function autoCompactWindowChoices(contextMax: number): AutoCompactWindow[] {
  return ['auto', ...[200_000, 300_000, 400_000, 500_000, 700_000, 1_000_000].filter((w) => w <= contextMax)];
}

/** `400000` → `400K` · `1000000` → `1M`. `/autocompact` 에 그대로 칠 수 있는 꼴이다. */
export function formatAutoCompactWindow(window: number): string {
  if (window >= 1_000_000) return `${Number((window / 1_000_000).toFixed(2))}M`;
  return `${Math.round(window / 1_000)}K`;
}

/** 설정 파일의 키로 쓸 수 있는 모델 이름인가 — REST 로 온 글자를 그대로 키로 적지 않는다. */
export function isAutoCompactModelName(model: unknown): model is string {
  return typeof model === 'string' && /^[A-Za-z0-9][\w.:/@-]{1,127}(\[\w+\])?$/.test(model);
}
