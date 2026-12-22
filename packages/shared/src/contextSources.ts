/** 컨텍스트 주입원 통제와 토큰 추정(§5.5 #17-28). */
import type { ContextScopeLevel } from './types.js';

// ─── 토큰 추정 ───

/** 혼합 텍스트 (한글+영어) 바이트당 토큰 추정 비율 */
export const TOKEN_BYTES_RATIO = 0.35;

/**
 * §3.2.4 ② — 서브에이전트 토큰 조회 동시 개수(커스텀은 서브 세션을 모두 합산한다). 순서는 `mapWithConcurrency` 가 보존한다.
 * 무제한 ❌ — 서버가 로컬 단일 프로세스라 메인 스레드가 막힌다.
 */
export const TOKEN_SUBAGENT_FETCH_CONCURRENCY = 4;
/** 시스템 프롬프트 추정 토큰 (도구 사용법, 코딩 규칙 등 내장 지침) */
export const SYSTEM_PROMPT_ESTIMATE = 5_000;
/** 도구 스키마 추정 토큰 (Bash, Read, Edit, Grep 등) */
export const TOOL_SCHEMA_ESTIMATE = 4_000;
/** Git 상태 추정 토큰 */
export const GIT_STATUS_ESTIMATE = 800;
/** 기본 고정 오버헤드 카테고리 목록 (동적 감지 전 기본값) */
export const TOKEN_FIXED_CATEGORIES: { key: string; label: string; estimate: number }[] = [
  { key: 'system_prompt', label: 'System Prompt', estimate: SYSTEM_PROMPT_ESTIMATE },
  { key: 'tool_schemas', label: 'Tool Schemas', estimate: TOOL_SCHEMA_ESTIMATE },
  { key: 'git_status', label: 'Git Status', estimate: GIT_STATUS_ESTIMATE },
];

/** §5.5 #17-28 — 텍스트의 추정 토큰(어림값). 서버 계측과 클라 합계가 같은 산식을 쓴다. 바이트 기준(한글 UTF-8 3바이트가 토큰에 가깝다)·`TOKEN_BYTES_RATIO`. */
export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  // TextEncoder 는 Node 18+/브라우저 공통. 없으면 문자 수 기반으로 물러난다(테스트 환경 보호).
  const bytes = typeof TextEncoder !== 'undefined'
    ? new TextEncoder().encode(text).length
    : text.length;
  return Math.round(bytes * TOKEN_BYTES_RATIO);
}

// ─── §5.5 #17-28 컨텍스트 주입원 통제 ───

/** 주입원 안정 키 — 저장되는 값이라 바꾸지 마라(꺼 둔 것이 되살아난다). 실리는지·얼마인지는 매번 읽어서 정한다. */
export const CONTEXT_SOURCE_IDS = {
  // ① Vibisual 이 프롬프트에 직접 조립하는 블록 — 그 자리에서 뺄 수 있다(control: 'session').
  skillsPrefix: 'vibisual.skills-prefix',
  agentRules: 'vibisual.agent-rules',
  edges: 'vibisual.edges',
  feedback: 'vibisual.feedback',
  intentFirst: 'vibisual.intent-first',
  /**
   * §4 (CLI 사양 추종) — 에이전트가 스스로 압축을 요청하는 창구 안내.
   * `AgentConfig.agentCanCompact` 를 켠 에이전트에게만 실리므로, 끄면 이 줄의 바이트도 0 이다.
   */
  compactSelf: 'vibisual.compact-self',
  /** §5.5 #17-27 ⑮ (i) — IDE 웹 페이지 판 조작 사용법(시스템 프롬프트) + 열린 판이 있는 턴의 한 줄. 우리가 띄운 Claude 세션에만. */
  previewControl: 'vibisual.preview-control',
  /** §5.5 #17-28 ⑧(a) — 카드 5종이 공유하는 규칙 한 벌. 카드가 하나라도 켜져 있을 때만 실린다. */
  cardCommon: 'vibisual.card.common',
  cardReport: 'vibisual.card.report',
  cardQuestion: 'vibisual.card.question',
  cardReview: 'vibisual.card.review',
  goal: 'vibisual.goal',
  /** §5.10 — 자동 목표가 싣는 줄. 이름·한 줄 설명뿐인 색인이라 얇다(본문은 에이전트가 필요할 때 연다). 꺼져 있으면 0자. */
  autoGoalSkills: 'vibisual.auto-goal.skills',
  /** §5.26 (E) — 압축 뒤 한 턴만 실리는 복원 브리핑. 평소 0바이트지만 표에 세운다 — 싣는 것이 표에서 빠지면 표가 거짓이다. */
  compactRecovery: 'vibisual.compact-recovery',
  /** §5.26 (L) ③ — 결정·금지 신고와 되찾기 창구 쓰는 법(시스템 프롬프트, 프로세스당 한 번). 끄면 (K-e) 의 되찾기 안내 한 줄도 빠진다. */
  sessionLedger: 'vibisual.session-ledger',
  /** 훅으로 붙은 외부 세션에 매 턴 실리는 집행 블록(§5.11). */
  hookEnforcement: 'vibisual.hook-enforcement',
  /** §5.11 집행 플러그인 전체 — 개별 플러그인은 `plugin:<id>` 로 따로 선다. */
  plugins: 'plugins.all',

  // ② Claude Code 쪽 — CLI 인자·환경변수로만 끌 수 있다(control: 'spawn').
  claudeMd: 'cc.claude-md',
  autoMemory: 'cc.auto-memory',
  slashCommands: 'cc.slash-commands',
  bundledSkills: 'cc.bundled-skills',
  workflows: 'cc.workflows',
  gitInstructions: 'cc.git-instructions',

  // ③ 계측만 — 여기서 끌 수 없다(control: 'external' | 'none').
  subagentDefs: 'cc.subagent-defs',
  systemPrompt: 'cc.system-prompt',
  toolSchemas: 'cc.tool-schemas',
  mcp: 'cc.mcp',
  hooks: 'cc.hooks',

  // Codex native sources use their own keys: Claude switches never control Codex.
  codexInstructions: 'codex.instructions',
  codexGlobalInstructions: 'codex.global-instructions',
  codexCollaborationInstructions: 'codex.collaboration-instructions',
  codexSkills: 'codex.skills',
  codexDeveloperInstructions: 'codex.developer-instructions',
  codexMcp: 'codex.mcp',
  codexRuntimeMcp: 'codex.runtime-mcp',
  codexPlugins: 'codex.plugins',
  codexRuntimePlugins: 'codex.runtime-plugins',
  codexHooks: 'codex.hooks',
  codexSystemPrompt: 'codex.system-prompt',
} as const;

/** 개별 플러그인 줄의 id 접두어 — `plugin:ssot-drift` 처럼 선다. */
export const CONTEXT_PLUGIN_ID_PREFIX = 'plugin:';

/** §5.5 #17-28 ⑦ — 상세창 본문 상한(글자, 지시 파일 전문이면 창이 멎는다). 글자·토큰 숫자는 자르기 전 기준(표 합계와 맞게). */
export const CONTEXT_PREVIEW_MAX_CHARS = 60_000;

/** 위 상수의 값 목록(검증·테스트용). */
export const CONTEXT_SOURCE_ID_LIST: string[] = Object.values(CONTEXT_SOURCE_IDS);

/** `control: 'spawn'` 줄을 끄는 인자·환경변수. 헤드리스는 매 턴 새 spawn 이라 다음 프롬프트부터 먹는다. 이름은 CLI 2.1.223 기준 — 모르는 환경변수는 무시돼 스폰이 안 깨진다. */
export const CONTEXT_SPAWN_SWITCHES: Record<string, { env?: string; flag?: string }> = {
  [CONTEXT_SOURCE_IDS.claudeMd]: { env: 'CLAUDE_CODE_DISABLE_CLAUDE_MDS' },
  [CONTEXT_SOURCE_IDS.autoMemory]: { env: 'CLAUDE_CODE_DISABLE_AUTO_MEMORY' },
  [CONTEXT_SOURCE_IDS.slashCommands]: { flag: '--disable-slash-commands' },
  [CONTEXT_SOURCE_IDS.bundledSkills]: { env: 'CLAUDE_CODE_DISABLE_BUNDLED_SKILLS' },
  [CONTEXT_SOURCE_IDS.workflows]: { env: 'CLAUDE_CODE_DISABLE_WORKFLOWS' },
  [CONTEXT_SOURCE_IDS.gitInstructions]: { env: 'CLAUDE_CODE_DISABLE_GIT_INSTRUCTIONS' },
};

/** 통제 층 순서(넓음 → 좁음). 상속 사슬을 도는 코드는 이 배열만 본다. */
export const CONTEXT_SCOPE_LEVELS: readonly ContextScopeLevel[] = ['project', 'agent', 'session'];

/** `resolveContextEnabled` 가 보는 오버라이드 묶음의 최소 모양(디스크에서 온 옛 값도 받도록 전부 선택). */
export interface ContextOverrideLayers {
  projects?: Record<string, Record<string, boolean>>;
  agents?: Record<string, Record<string, boolean>>;
  sessions?: Record<string, Record<string, boolean>>;
}

/** 한 판정에 필요한 층 키들. 없는 키(예: 세션 탭이 없을 때)는 그 층을 건너뛴다는 뜻이다. */
export interface ContextScopeKeys {
  projectKey?: string | null;
  agentId?: string | null;
  subAgentId?: string | null;
}

/** 층 → 그 층의 키를 어디서 꺼내고 어느 맵에서 찾는가. 사슬을 도는 유일한 표다. */
const CONTEXT_SCOPE_LOOKUP: Record<
  ContextScopeLevel,
  { key: (k: ContextScopeKeys) => string | null | undefined; map: (o: ContextOverrideLayers) => Record<string, Record<string, boolean>> | undefined }
> = {
  session: { key: (k) => k.subAgentId, map: (o) => o.sessions },
  agent: { key: (k) => k.agentId, map: (o) => o.agents },
  project: { key: (k) => k.projectKey, map: (o) => o.projects },
};

/**
 * 최종 판정 한 곳 — 세션 > 에이전트 > 프로젝트 > 기본값. 서버와 클라가 함께 쓴다(두 벌이면 화면과 프롬프트가 갈린다).
 * `level` 을 주면 그 층 아래는 보지 않는다 — 아래층을 섞어 그리면 위층 스위치가 안 움직이는 것처럼 보인다.
 */
export function resolveContextEnabled(
  overrides: ContextOverrideLayers | null | undefined,
  scopeKeys: ContextScopeKeys,
  sourceId: string,
  defaultEnabled: boolean,
  level: ContextScopeLevel = 'session',
): { enabled: boolean; scope?: ContextScopeLevel } {
  if (overrides) {
    // 좁은 층부터 — 먼저 걸리는 명시값이 이긴다. `level` 보다 좁은 층은 아예 보지 않는다.
    const from = CONTEXT_SCOPE_LEVELS.indexOf(level); // 0=project, 1=agent, 2=session
    for (let i = from; i >= 0; i--) {
      const lv = CONTEXT_SCOPE_LEVELS[i]!;
      const look = CONTEXT_SCOPE_LOOKUP[lv];
      const key = look.key(scopeKeys);
      if (!key) continue;
      const v = look.map(overrides)?.[key]?.[sourceId];
      if (typeof v === 'boolean') return { enabled: v, scope: lv };
    }
  }
  return { enabled: defaultEnabled };
}

/** 그 층에 명시적으로 걸린 값(undefined = 물려받는 중). 화면이 되돌리기·아래층 별도 설정을 가르는 근거 — 판정은 `resolveContextEnabled` 뿐. */
export function contextOverrideAt(
  overrides: ContextOverrideLayers | null | undefined,
  scopeKeys: ContextScopeKeys,
  sourceId: string,
  level: ContextScopeLevel,
): boolean | undefined {
  if (!overrides) return undefined;
  const look = CONTEXT_SCOPE_LOOKUP[level];
  const key = look.key(scopeKeys);
  if (!key) return undefined;
  const v = look.map(overrides)?.[key]?.[sourceId];
  return typeof v === 'boolean' ? v : undefined;
}

/** 명시값을 지웠을 때 물려받을 값 — 토글이 이것과 같아지면 명시값을 지운다. `defaultEnabled` 로 재지 마라 — 프로젝트에서 끈 줄을 세션에서 켜면 도로 꺼진다. */
export function contextInheritedAt(
  overrides: ContextOverrideLayers | null | undefined,
  scopeKeys: ContextScopeKeys,
  sourceId: string,
  defaultEnabled: boolean,
  level: ContextScopeLevel,
): boolean {
  const idx = CONTEXT_SCOPE_LEVELS.indexOf(level);
  if (idx <= 0) return defaultEnabled; // 프로젝트 층 위에는 기본값뿐이다.
  return resolveContextEnabled(overrides, scopeKeys, sourceId, defaultEnabled, CONTEXT_SCOPE_LEVELS[idx - 1]!).enabled;
}

/** 층마다 "여기서 보면 켜져 있나" 한 벌 — 화면이 고른 층의 스위치를 이 값으로 그린다. */
export function contextScopeStates(
  overrides: ContextOverrideLayers | null | undefined,
  scopeKeys: ContextScopeKeys,
  sourceId: string,
  defaultEnabled: boolean,
): Record<ContextScopeLevel, boolean> {
  return {
    project: resolveContextEnabled(overrides, scopeKeys, sourceId, defaultEnabled, 'project').enabled,
    agent: resolveContextEnabled(overrides, scopeKeys, sourceId, defaultEnabled, 'agent').enabled,
    session: resolveContextEnabled(overrides, scopeKeys, sourceId, defaultEnabled, 'session').enabled,
  };
}
