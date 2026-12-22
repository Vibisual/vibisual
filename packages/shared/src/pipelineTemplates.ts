/** 파이프라인 에이전트와 Task Edge 템플릿. */
import type { AgentRole, PipelineChildConfig, PipelineType, TaskEdgeTemplate, TaskEdgeKind } from './types.js';

// ─── 파이프라인 에이전트 ───

/** 파이프라인 자식 에이전트 역할별 설정 */
export const PIPELINE_CHILD_CONFIGS: Record<AgentRole, PipelineChildConfig> = {
  explore: {
    role: 'explore',
    model: 'haiku',
    readOnly: true,
    tools: ['Read', 'Grep', 'Glob'],
    maxTurns: 15,
    color: '#3B82F6',
  },
  architect: {
    role: 'architect',
    model: 'sonnet',
    readOnly: true,
    tools: ['Read', 'Grep', 'Glob'],
    maxTurns: 10,
    color: '#8B5CF6',
  },
  implementer: {
    role: 'implementer',
    model: 'sonnet',
    readOnly: false,
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob'],
    maxTurns: 30,
    color: '#10B981',
  },
  verifier: {
    role: 'verifier',
    model: 'sonnet',
    readOnly: false,
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    maxTurns: 15,
    color: '#F97316',
  },
};

/** 파이프라인 타입별 메뉴 정보 (label + 장단점) */
export const PIPELINE_TYPE_INFO: Record<PipelineType, {
  label: string;
  description: string;
  pros: string[];
  cons: string[];
}> = {
  'pipeline-subagent': {
    label: 'Pipeline: Subagent',
    description: 'Sequential chaining: explore \u2192 architect \u2192 implementer \u2192 verifier',
    pros: ['Simple and predictable', 'Minimal token usage', 'Stable (production-ready)'],
    cons: ['No direct agent-to-agent communication', 'Limited parallel execution'],
  },
  'pipeline-teams': {
    label: 'Pipeline: Teams',
    description: 'Multiple agents work simultaneously with direct discussion',
    pros: ['True parallel execution', 'Direct agent-to-agent discussion', 'Excellent for competing hypothesis testing'],
    cons: ['Experimental feature', '3\u20135x token increase', 'Possible file edit conflicts'],
  },
  'pipeline-hybrid': {
    label: 'Pipeline: Hybrid',
    description: 'Sequential explore/design, parallel implement/verify',
    pros: ['Cost-optimized (cheap exploration)', 'Maximized implementation speed', 'Verification runs alongside implementation'],
    cons: ['Requires understanding both systems', 'Most configuration needed'],
  },
  // §5.3 #11 — 넘기는 자리가 의존성이면 나누지 않는다. 구현 하나가 분석·구현·시험을 한 맥락에서, 검수 하나가 결과물만 본다.
  'pipeline-single-writer': {
    label: 'Pipeline: Single writer',
    description: 'One implementer keeps the whole context; one read-only verifier checks the artifact',
    pros: ['No context lost between dependent steps', 'Fewest handoffs', 'Independent check on the result'],
    cons: ['No parallel implementation', 'One long context for big tasks'],
  },
};

/** 파이프라인 타입별 자식 역할(생성 순서). 없는 타입은 종전 넷이다. */
export const PIPELINE_CHILD_ROLES_BY_TYPE: Readonly<Partial<Record<PipelineType, readonly AgentRole[]>>> = {
  'pipeline-single-writer': ['implementer', 'verifier'],
};

/** 파이프라인 내부 뷰 Parents 버블 특수 ID */
export const PIPELINE_PARENT_BUBBLE_ID = '__pipeline_parent__';

// ─── Task Edge 템플릿 (newAgents 파이프라인 프리셋) ───

/** Task Edge 템플릿 — 드래그 연결 때 역할 조합의 프리셋. `default*` 는 고급 옵션 채움(없으면 `TASK_EDGE_DEFAULTS`). */
export const TASK_EDGE_TEMPLATES: TaskEdgeTemplate[] = [
  {
    id: 'explore-to-architect',
    label: 'Explore → Architect',
    defaultCommand: 'Write an ADR based on the exploration results. Include implementation strategy, alternatives, and risks.',
    sourceRole: 'explore',
    targetRole: 'architect',
    defaultForwardMode: 'auto',
    defaultKind: 'command',
    defaultMessageFormat: 'schema',
    defaultReturnFormat: 'artifact',
    defaultPriority: 'normal',
  },
  {
    id: 'architect-to-implementer',
    label: 'Architect → Implement',
    defaultCommand: 'Write code following the ADR implementation plan. Always follow the user\'s direct instructions and scope, and report tests not run.',
    sourceRole: 'architect',
    targetRole: 'implementer',
    defaultForwardMode: 'auto',
    defaultKind: 'command',
    defaultMessageFormat: 'free',
    defaultReturnFormat: 'both',
    defaultPriority: 'normal',
  },
  {
    id: 'implementer-to-verifier',
    label: 'Implement → Verify',
    defaultCommand: 'Independently review the implementation. Always follow the user\'s direct instructions and scope, and report what was not run.',
    sourceRole: 'implementer',
    targetRole: 'verifier',
    defaultForwardMode: 'auto',
    defaultKind: 'command',
    defaultMessageFormat: 'schema',
    defaultReturnFormat: 'artifact',
    defaultPriority: 'normal',
  },
  {
    id: 'verifier-to-implementer',
    label: 'Verify → Fix',
    defaultCommand: 'Review the verification failures and fix them. Always follow the user\'s direct instructions and scope.',
    sourceRole: 'verifier',
    targetRole: 'implementer',
    defaultForwardMode: 'manual',
    defaultKind: 'request',
    defaultMessageFormat: 'schema',
    defaultReturnFormat: 'artifact',
    defaultPriority: 'high',
  },
  {
    id: 'generic',
    label: 'Custom',
    defaultCommand: '',
    sourceRole: null,
    targetRole: null,
    // Custom 엣지 기본값: Gate=auto · 반환=둘 다 · Command 모드=tool-delegation · 위임 정책=auto.
    defaultForwardMode: 'auto',
    defaultKind: 'command',
    defaultMessageFormat: 'free',
    defaultReturnFormat: 'both',
    defaultPriority: 'normal',
    defaultCommandMode: 'tool-delegation',
    defaultDelegationPolicy: 'auto',
  },
  // §5.3 #10-6 (F) — 의존성 기준 편성의 짝 둘. 위 줄들(역할형)은 그대로 두고 끝에 더한다 — 오케스트라 지휘 규칙 표에는 `dependency` 일 때만 실린다.
  {
    id: 'maker-to-artifact-review',
    label: 'Maker → Artifact review',
    // 구현자의 서술은 넘기지 않는다 — 검수자가 같은 이야기를 믿고 같은 실수를 지나친다. 결과물만.
    defaultCommand: 'Review the artifact independently: run the full build/tests yourself, add at least one invalid-input check, and report each command with its exit code. Do not edit files. First line: approve or REJECT: <reason>.',
    sourceRole: 'implementer',
    targetRole: 'verifier',
    defaultForwardMode: 'auto',
    defaultKind: 'artifact',
    defaultMessageFormat: 'schema',
    defaultMessageSchema: '{"changedFiles":["<path>"],"commandsToRun":["<command>"],"knownLimits":"<what is not done>"}',
    defaultReturnFormat: 'both',
    defaultPriority: 'high',
    formationBasis: 'dependency',
  },
  {
    id: 'research-short-return',
    label: 'Hub → Research (short return)',
    defaultCommand: 'Answer one research question only. Read-only. Return within 1,000-2,000 tokens: the answer first, then evidence as path:line or URL, then your confidence.',
    sourceRole: null,
    targetRole: 'explore',
    defaultForwardMode: 'manual',
    defaultKind: 'command',
    defaultMessageFormat: 'schema',
    defaultMessageSchema: '{"answer":"<one paragraph>","evidence":["<path:line or URL>"],"confidence":"high|medium|low"}',
    defaultReturnFormat: 'summary',
    defaultPriority: 'normal',
    formationBasis: 'dependency',
  },
];

/** 템플릿·필드가 비었을 때의 Task Edge 폴백. */
export const TASK_EDGE_DEFAULTS = {
  kind: 'command' as TaskEdgeKind,
  messageFormat: 'free' as const,
  returnFormat: 'summary' as const,
  forwardMode: 'manual' as const,
  retryCount: 0,
  cacheEnabled: false,
  priority: 'normal' as const,
  delegationPolicy: 'strict' as const,
  // kind='critique' 일 때만 의미.
  critiqueTiming: 'intermediate' as const,
  critiqueAuthority: 'force-rework' as const,
  maxReworkCount: 3,
  // kind='command' 일 때만 의미. 'shared' = 부모 도구 박탈 ❌(박탈은 'tool-delegation' 을 고를 때만).
  commandMode: 'shared' as const,
};

/** Critique 재작업 횟수 UI 상한(무한 루프 방지). */
export const TASK_EDGE_CRITIQUE_MAX_REWORK_LIMIT = 10;

/** §5.3 #10-3 — autoAgentId 당 검증 런 보관 상한(오래된 것부터 밀려난다). */
export const AUTO_AGENT_RUN_MAX_PER_AGENT = 50;

/** §5.3 #10-3 — 런 전체 합산 재작업 예산(엣지마다 세면 reviewer·tester 각 3번 = 6번이 된다). 소진은 에스컬레이션. */
export const AUTO_AGENT_RUN_DEFAULT_REWORK_BUDGET = 3;

/** §5.3 #10-3 — 검수자 구조화 판정 형식. 어긋나거나 증거 없는 approve 는 `held` — 해석 실패를 승인으로 흘리면 fail-open 이다. */
export const VERIFICATION_VERDICT_SCHEMA_GUIDE = `
=== Verdict format (structured — required) ===
Reply with a fenced JSON block exactly like this:
\`\`\`json
{
  "verdict": "approve" | "reject",
  "reason": "one line",
  "attempts": [
    { "kind": "build|typecheck|test|run|custom", "command": "pnpm typecheck", "exitCode": 0, "revision": "<git sha, optional>", "detail": "<optional>" }
  ]
}
\`\`\`
Rules:
- "approve" REQUIRES at least one attempt you actually ran, with its real exitCode. Do not invent numbers.
- If you could not run anything, use "reject" or omit the verdict — an approve without evidence is held, not accepted.
- exitCode is the real process exit code. The server decides pass/fail from it; your own opinion of "it looks fine" is not evidence.
`.trim();

/** `bundleRole='auto-rework'` 자동 엣지의 command 라벨(critique force-rework 의 자동 본문, 편집 불가). */
export const TASK_EDGE_AUTO_REWORK_COMMAND_LABEL = 'Rework on critique reject';

/** Task Edge dispatch 기본 타임아웃(ms, 엣지 `timeoutMs` 가 없거나 0 일 때). 0 = 무제한(타이머 없이 완료까지). */
export const TASK_EDGE_DISPATCH_DEFAULT_TIMEOUT_MS = 0;

/**
 * kind 별 시각 스타일(상태 스타일 `TASK_EDGE_STYLES` 와 독립). ⚠ `label`·`description` 을 화면에 그리지 마라 — 한국어라 전 로케일에 한국어로 나간다.
 * 화면 정본은 `bubbleMap.taskEdgeKind.<kind>.{label,description}`.
 */
export const TASK_EDGE_KIND_STYLES: Record<TaskEdgeKind, {
  color: string;
  label: string;
  description: string;
  icon: string;
}> = {
  command: {
    color: '#3B82F6', // blue-500
    label: 'Command',
    description: '지시/명령 — "이 일을 해달라"',
    icon: '▶',
  },
  artifact: {
    color: '#10B981', // emerald-500
    label: 'Artifact',
    description: '결과물 전달 — 파일/diff 자체를 넘김',
    // 비이모지 기하 글리프 — <option> 안에서도 stroke color 적용·텍스트 렌더 가능
    // (command ▶ / request ↩ / critique ◉ 와 동일 정책). 캔버스는 inline SVG 로 렌더.
    icon: '▤',
  },
  request: {
    color: '#F59E0B', // amber-500
    label: 'Request',
    description: '역요청 — "막혔으니 도와달라"',
    icon: '↩',
  },
  critique: {
    color: '#A78BFA', // violet-400 — 비평은 위협이 아니라 관찰이다.
    label: 'Critique',
    description: '비평/리뷰 — 감사·레드팀 역할 (감시자)',
    // 이모지 대신 Unicode 기호라야 stroke color 가 먹는다.
    icon: '◉', // ◉ — 동공이 응시하는 눈
  },
};

/** Task Edge 상태별 엣지 시각 스타일 */
export const TASK_EDGE_STYLES: Record<string, {
  color: string;
  strokeDasharray: string;
  animated: boolean;
}> = {
  idle: { color: '#6B7280', strokeDasharray: '6 4', animated: false },
  executing: { color: '#3B82F6', strokeDasharray: '0', animated: true },
  completed: { color: '#10B981', strokeDasharray: '0', animated: false },
  error: { color: '#EF4444', strokeDasharray: '0', animated: false },
};
