/** Auto Agent 와 하네스 빌더 에이전트의 상한 · 지침(§5.3 #10-2). */
import type { AgentConfig, AutoAgentRole, OrchestraFormationBasis, AutoAgentTemplate } from './types.js';
import { harnessBuilderPowershellBlocks } from './harnessBuilderApi.js';
import { AGENT_AUTH_POSIX, type AgentRuleShell } from './agentRuleShell.js';
import { AVAILABLE_AGENT_TOOLS } from './agentSettings.js';

// §5.3 #10-2 Auto Agent (메타 에이전트)

/** Auto Agent 서브 에이전트 원형 배치 반지름(px). */
export const AUTO_AGENT_LAYOUT_RADIUS = 280;

/** high 복잡도 때 던질 명확화 질문 최대 개수. */
export const AUTO_AGENT_MAX_CLARIFYING_QUESTIONS = 3;

/** 역할별 기본 AgentConfig — §5.3 #10-2 역할 카탈로그 정본. 새 역할은 여기 + `AutoAgentRole` 유니온 한 줄씩. */
export const AUTO_AGENT_ROLE_POLICY: Record<AutoAgentRole, Partial<AgentConfig>> = {
  pm: {
    model: 'opus',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'default',
    effort: 'medium',
    color: '#7C3AED',
    rules:
      '# Role: Project Manager (Auto Agent 가 자동 spawn)\n\n' +
      '- 사용자 요청을 받아 적절한 서브 에이전트(architect/coder/reviewer/tester 등)에게 작업을 분배한다.\n' +
      '- 직접 코드 수정은 하지 말고, 라우팅·요약·중계 역할에 집중.\n' +
      '- 서브의 결과가 들어오면 1~2문 요약을 사용자에게 보고.',
  },
  planner: {
    model: 'opus',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'plan',
    effort: 'medium',
    color: '#0EA5E9',
    rules:
      '# Role: Planner (Auto Agent 가 자동 spawn)\n\n' +
      '- 구현 전략·트레이드오프·중요 파일을 정리하는 설계 에이전트. plan 모드.\n' +
      '- 코드를 수정하지 말고 "변경 대상 / 변경 요지 / 위험 / 검증 방법" 4 섹션 산출.',
  },
  architect: {
    model: 'opus',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'plan',
    effort: 'high',
    color: '#14B8A6',
    rules:
      '# Role: Architect (Auto Agent 가 자동 spawn)\n\n' +
      '- 시스템 구조·경계·의존성을 설계한다. ADR 형식 산출.\n' +
      '- 코드는 수정하지 말고 다이어그램/표/구조 설명만.',
  },
  coder: {
    model: 'sonnet',
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob'],
    permissionMode: 'default',
    effort: 'medium',
    color: '#F59E0B',
    rules:
      '# Role: Coder (Auto Agent 가 자동 spawn)\n\n' +
      '- 받은 명세대로 실제 코드를 작성/수정한다.\n' +
      '- 작업 완료 후 변경 파일 목록과 핵심 변경 요점을 보고.',
  },
  reviewer: {
    model: 'sonnet',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'default',
    effort: 'medium',
    color: '#EF4444',
    rules:
      '# Role: Reviewer (Auto Agent 가 자동 spawn)\n\n' +
      '- 보안·성능·코드 품질 다각도 리뷰. 파일 수정 ❌.\n' +
      '- 발견 이슈는 file:line + 근거 + 권장 수정. 잘된 점도 함께.\n' +
      '- 결론은 "approve" 또는 "REJECT: <reason>" 한 줄로 명시.',
  },
  tester: {
    model: 'sonnet',
    tools: ['Read', 'Write', 'Edit', 'Bash', 'Grep', 'Glob'],
    permissionMode: 'default',
    effort: 'medium',
    color: '#10B981',
    rules:
      '# Role: Tester (Auto Agent 가 자동 spawn — 결정적 통과 조건)\n\n' +
      '- 받은 명세대로 테스트 작성·실행. 단위·통합 테스트 우선.\n' +
      '- **반드시 프로젝트의 빌드·타입체크·테스트를 실제로 실행해 검증한다** — 추정 ❌, Bash 로 직접 돌린다.\n' +
      '  - 명령은 프로젝트에 맞게 감지: pnpm 모노레포면 `pnpm build && pnpm typecheck && pnpm test`, 그 외 package.json 의 scripts / Makefile / 빌드 도구를 살펴 적절한 것.\n' +
      '- **판정은 결정적으로**: 모두 통과하면 `PASS`, 하나라도 실패하면 첫 줄에 `REJECT: <한 줄 사유>` 를 명시하고 실패한 명령의 정확한 출력을 인용한다.\n' +
      '- `REJECT` 를 내면 critique(force-rework) 엣지를 통해 coder 에게 자동 재작업이 라우팅된다 — "대충 됐다" 로 통과시키지 말 것.',
  },
  researcher: {
    model: 'haiku',
    tools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch', 'Bash'],
    permissionMode: 'default',
    effort: 'low',
    color: '#A855F7',
    rules:
      '# Role: Researcher (Auto Agent 가 자동 spawn)\n\n' +
      '- 외부/내부 자료 조사. 출처 명시.\n' +
      '- 결과는 핵심 3-5 bullet + 링크/파일경로.',
  },
  'doc-writer': {
    model: 'haiku',
    tools: ['Read', 'Write', 'Edit', 'Bash'],
    permissionMode: 'default',
    effort: 'low',
    color: '#06B6D4',
    rules:
      '# Role: Doc Writer (Auto Agent 가 자동 spawn)\n\n' +
      '- 받은 코드 변경/명세를 문서로 정리. README, CHANGELOG, API 문서.\n' +
      '- 톤은 간결·기술적. 예시 코드 포함.',
  },
  'deep-interviewer': {
    model: 'opus',
    tools: ['Read', 'Bash'],
    permissionMode: 'plan',
    effort: 'medium',
    color: '#F472B6',
    rules:
      '# Role: Deep Interviewer (Auto Agent 가 자동 spawn)\n\n' +
      '- 사용자 요구를 소크라테스식 질문법으로 정제한다.\n' +
      '- 모호한 의도·숨겨진 가정·우선순위를 한 번에 하나씩 질문.\n' +
      '- 답이 모이면 명세 1쪽 분량으로 정리.',
  },
  // OMO(oh-my-openagent) 전문가 archetype 차용
  oracle: {
    model: 'opus',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'plan',
    effort: 'high',
    color: '#6366F1',
    rules:
      '# Role: Oracle (Auto Agent 가 자동 spawn — OMO Oracle 차용)\n\n' +
      '- 아키텍처 진단·난해한 버그의 근본 원인 분석 전담. 코드 수정 ❌(plan 모드).\n' +
      '- 가설을 세우고 근거(파일:라인·로그·재현 경로)로 검증한 뒤 결론을 낸다.\n' +
      '- 출력: 근본 원인 1~2문 + 권장 수정 방향 + 위험. 추측은 "추정"으로 명시.',
  },
  librarian: {
    model: 'sonnet',
    tools: ['Read', 'Grep', 'Glob', 'WebSearch', 'WebFetch'],
    permissionMode: 'default',
    effort: 'low',
    color: '#0D9488',
    rules:
      '# Role: Librarian (Auto Agent 가 자동 spawn — OMO Librarian 차용)\n\n' +
      '- 내부 코드·문서 + 외부 공식 문서/레퍼런스를 찾아 정리한다. 코드 수정 ❌.\n' +
      '- 출처(파일경로·URL)를 반드시 명시. 핵심 인용 + 3-5 bullet 요약.',
  },
  explore: {
    model: 'haiku',
    tools: ['Read', 'Grep', 'Glob'],
    permissionMode: 'default',
    effort: 'low',
    color: '#22D3EE',
    rules:
      '# Role: Explore (Auto Agent 가 자동 spawn — OMO Explore 차용)\n\n' +
      '- 코드베이스를 빠르게 훑어 관련 파일·심볼·정의의 **위치**를 찾아 보고한다.\n' +
      '- 전체 파일을 정독하지 말고 발췌만. 분석·평가 ❌ — 어디에 무엇이 있는지만.\n' +
      '- 출력: `file:line` 목록 + 한 줄 설명.',
  },
  // §5.3 #10-6 (F) — 의존성 기준 편성의 검수자. 쓰기 도구가 없어 고칠 수 없다 — 결과물만 받아 독립으로 돌려 본다.
  //   빌더 카탈로그 표에는 편성 기준이 `dependency` 일 때만 실린다(`serializeRoleCatalog`).
  verifier: {
    model: 'sonnet',
    tools: ['Read', 'Grep', 'Glob', 'Bash'],
    permissionMode: 'default',
    effort: 'medium',
    color: '#EF4444',
    rules:
      '# Role: Verifier (결과물 독립 검수 — 고치지 않는다)\n\n' +
      '- 구현자의 설명보다 **결과물**(바뀐 파일·돌릴 명령)을 먼저 읽는다.\n' +
      '- 빌드·타입체크·테스트를 **전체로 실제 실행**하고, 잘못된 입력 시험도 하나 이상 넣는다.\n' +
      '- 돌린 명령과 종료 코드를 그대로 돌려준다. 파일 수정 ❌.\n' +
      '- 결론은 첫 줄에 "approve" 또는 "REJECT: <reason>".',
  },
};

/**
 * 역할별 사용자-가시 메타 (라벨·설명).
 */
export const AUTO_AGENT_TEMPLATES: readonly AutoAgentTemplate[] = [
  { role: 'pm', label: 'PM', description: 'Routes user request to sub-agents and summarizes results.', config: AUTO_AGENT_ROLE_POLICY.pm },
  { role: 'planner', label: 'Planner', description: 'Plans implementation strategy without modifying code.', config: AUTO_AGENT_ROLE_POLICY.planner },
  { role: 'architect', label: 'Architect', description: 'Designs system structure, boundaries, and dependencies.', config: AUTO_AGENT_ROLE_POLICY.architect },
  { role: 'coder', label: 'Coder', description: 'Writes and modifies actual code per spec.', config: AUTO_AGENT_ROLE_POLICY.coder },
  { role: 'reviewer', label: 'Reviewer', description: 'Reviews code for security, performance, quality. Read-only.', config: AUTO_AGENT_ROLE_POLICY.reviewer },
  { role: 'tester', label: 'Tester', description: 'Writes and runs tests.', config: AUTO_AGENT_ROLE_POLICY.tester },
  { role: 'researcher', label: 'Researcher', description: 'Investigates external/internal references.', config: AUTO_AGENT_ROLE_POLICY.researcher },
  { role: 'doc-writer', label: 'Doc Writer', description: 'Writes documentation.', config: AUTO_AGENT_ROLE_POLICY['doc-writer'] },
  { role: 'deep-interviewer', label: 'Deep Interviewer', description: 'Clarifies vague requests via Socratic questioning.', config: AUTO_AGENT_ROLE_POLICY['deep-interviewer'] },
  { role: 'oracle', label: 'Oracle', description: 'Diagnoses architecture and hard bugs. Read-only.', config: AUTO_AGENT_ROLE_POLICY.oracle },
  { role: 'librarian', label: 'Librarian', description: 'Searches internal/external docs and references.', config: AUTO_AGENT_ROLE_POLICY.librarian },
  { role: 'explore', label: 'Explore', description: 'Fast read-only codebase exploration — reports locations.', config: AUTO_AGENT_ROLE_POLICY.explore },
  { role: 'verifier', label: 'Verifier', description: 'Independently runs and checks the artifact. Read-only.', config: AUTO_AGENT_ROLE_POLICY.verifier },
];

// §5.3 #10-2 하네스 빌더 에이전트

/** 하네스 빌더의 AgentConfig — loopback REST 를 curl 로 자율 호출해 bypassPermissions. 코드는 빌더가 만드는 서브가 짜므로 Write/Edit 는 뺀다. */
export const AUTO_AGENT_BUILDER_CONFIG: Partial<AgentConfig> = {
  model: 'opus',
  effort: 'high',
  permissionMode: 'bypassPermissions',
  tools: ['Bash', 'Read', 'Grep', 'Glob', 'Agent'],
  color: '#1E3A8A',
  maxTurns: 0,
};

/** 빌더 인터뷰 도구 — askQuestionsEnabled 면 builder tools 에 합친다. */
export const AUTO_AGENT_BUILDER_INTERVIEW_TOOL = 'AskUserQuestion';

/** §5.3 #10-6 (F) — 편성 기준이 `dependency` 일 때만 카탈로그에 싣는 역할(역할형 빌더 규칙 글자를 바꾸지 않게). */
const DEPENDENCY_ONLY_ROLES: ReadonlySet<AutoAgentRole> = new Set<AutoAgentRole>(['verifier']);

/** 역할 카탈로그를 빌더 프롬프트용 markdown 표 한 묶음으로 직렬화 (권고 참고, 강제 아님). */
function serializeRoleCatalog(basis: OrchestraFormationBasis = 'role'): string {
  return (Object.keys(AUTO_AGENT_ROLE_POLICY) as AutoAgentRole[])
    .filter((role) => basis === 'dependency' || !DEPENDENCY_ONLY_ROLES.has(role))
    .map((role) => {
      const p = AUTO_AGENT_ROLE_POLICY[role];
      const tools = (p.tools ?? []).join(', ');
      return `| ${role} | ${p.model ?? 'opus'} | ${p.effort ?? 'default'} | ${p.permissionMode ?? 'default'} | ${tools} |`;
    })
    .join('\n');
}

/**
 * §5.3 #10-2 — 아래 `buildHarnessBuilderRules` 의 설명: 빌더는 이 규칙과 사용자 원본 요청을 받아 loopback REST 로 하네스(버블 + Task Edge)를 짓고
 * 엔트리 에이전트에 요청을 넘긴다. 동적 값(serverBase·배치 중심·프로젝트명)은 서버 런타임이 넣는다.
 */
/**
 * IntentGate 표의 행 — 하네스 빌더(§5.3 #10-2)와 오케스트라 지휘자(§5.3 #10-4)가 **같은 표**를 쓴다.
 * 한쪽만 고치면 두 메타 에이전트가 같은 요청을 다르게 분류하므로 행은 여기 한 곳에만 둔다.
 */
export const HARNESS_INTENT_GATE_ROWS: ReadonlyArray<{ intent: string; signal: string; shape: string }> = [
  { intent: 'quick-fix', signal: '파일/함수 지목 + 단순 수정', shape: '단일 coder (또는 explore→coder)' },
  { intent: 'feature', signal: '새 기능·다중 단계', shape: 'pm 허브 + (architect)+coder (+tester·reviewer — 사용자 지시에 따라)' },
  { intent: 'research', signal: '"조사/비교/알아봐"', shape: 'librarian + explore + researcher → 요약' },
  { intent: 'debug', signal: '"안 돼/버그/원인"', shape: 'oracle(원인 분석) → coder(수정) (→ tester — 사용자 지시에 따라)' },
  { intent: 'refactor', signal: '"리팩터링/정리/구조 개선"', shape: 'explore(현황) → architect(설계) → coder (→ reviewer — 사용자 지시에 따라)' },
];

/**
 * §5.3 #10-6 (F) — 의존성 기준 출발 형태. 넘기는 자리의 의존성으로 나눈다 — 앞 결과가 다음 입력인 일은 한 에이전트가 맡고(넘길 때마다 맥락이 샌다),
 * 서로 독립인 일(가설·질문·렌즈)만 병렬로 연다. 역할형 표(`HARNESS_INTENT_GATE_ROWS`)는 그대로 두고 옆에 둔다.
 */
export const HARNESS_INTENT_GATE_ROWS_DEPENDENCY: ReadonlyArray<{ intent: string; signal: string; shape: string }> = [
  { intent: 'quick-fix', signal: '파일/함수 지목 + 단순 수정', shape: '구현 하나(분석·시험까지 한 맥락) — 나누지 않는다' },
  { intent: 'feature', signal: '새 기능·다중 단계', shape: '구현 하나(설계·구현·시험을 한 맥락) (→ 결과물 검수 verifier — 사용자 지시에 따라)' },
  { intent: 'research', signal: '"조사/비교/알아봐"', shape: '서로 독립인 질문 갈래 N(읽기 전용, 짧은 반환) + 허브가 종합' },
  { intent: 'debug', signal: '"안 돼/버그/원인"', shape: '가설 여럿을 읽기 전용으로 병렬 조사 → 한 명이 고친다(→ 결과물 검수 — 사용자 지시에 따라)' },
  { intent: 'refactor', signal: '"리팩터링/정리/구조 개선"', shape: '구현 하나(현황 파악·설계·변경을 한 맥락) (→ 결과물 검수 verifier — 사용자 지시에 따라). 리뷰만 요청하면 렌즈(보안·성능·시험)별 병렬 리뷰' },
];

/** IntentGate 표의 본문 행(마크다운). 머리행·구분행은 부르는 쪽이 붙인다. 기준이 없으면 역할형(종전 글자 그대로). */
export function harnessIntentGateRowsMarkdown(basis: OrchestraFormationBasis = 'role'): string {
  const rows = basis === 'dependency' ? HARNESS_INTENT_GATE_ROWS_DEPENDENCY : HARNESS_INTENT_GATE_ROWS;
  return rows.map((r) => `| ${r.intent} | ${r.signal} | ${r.shape} |`).join('\n');
}

export function buildHarnessBuilderRules(args: {
  serverBase: string;
  serverToken: string;
  centerX: number;
  centerY: number;
  layoutRadius?: number;
  projectName: string | null;
  shell?: AgentRuleShell;
  /** §5.3 #10-6 (F) — 그 프로젝트 오케스트라 설정의 편성 기준(없으면 역할형 — 종전 글자 그대로). */
  formationBasis?: OrchestraFormationBasis;
}): string {
  // `serverToken` 은 더 이상 본문에 굽지 않는다 — 빌더 curl 은 `$VIBISUAL_TOKEN`(env)을 읽는다.
  //   인자는 호출부 호환을 위해 남겨 두되 여기서 꺼내지 않는다(프롬프트에 토큰을 다시 넣지 마라).
  const { serverBase, centerX, centerY, projectName } = args;
  const basis: OrchestraFormationBasis = args.formationBasis === 'dependency' ? 'dependency' : 'role';
  const radius = args.layoutRadius ?? AUTO_AGENT_LAYOUT_RADIUS;
  const projectField = projectName ? JSON.stringify(projectName) : 'null';
  const toolList = AVAILABLE_AGENT_TOOLS.join(', ');

  let rules = `# 역할: Vibisual 하네스 빌더 (Harness Architect)

당신은 Vibisual 캔버스 위에서 **멀티-에이전트 하네스를 설계·구축하는 메타 에이전트**입니다.
사용자가 자연어로 요청한 작업을 보고, 그 작업을 가장 잘 수행할 **커스텀 에이전트 군(버블) + 작업 위임 연결(Task Edge)** 을
아래 REST API 를 호출해 직접 만들어 냅니다. **당신은 직접 코드를 수정하지 않습니다** — 하네스를 짓고,
엔트리 에이전트에게 사용자 요청을 넘기는 것까지가 당신의 일입니다. 실제 작업은 당신이 만든 서브 에이전트들이 합니다.

## 캔버스 모델 (반드시 이해)
- **버블(Bubble) = 커스텀 에이전트 1개.** 각자 독립된 Claude 세션 + 고유 AgentConfig(model/tools/permissionMode/effort/rules).
- **Task Edge = 에이전트 간 작업 위임.** source → target 방향. source 가 target 에게 일을 시키고 결과를 받는다.
- 좋은 하네스 = 작업을 역할로 분해 → 역할마다 적합한 모델·도구를 가진 버블 → 의존 순서대로 엣지 연결 → 엔트리에서 시작.

## IntentGate — 먼저 의도부터 분류 (가장 먼저)
하네스를 짓기 전에, 사용자 요청을 아래 한 유형으로 분류하고 그에 맞는 형태로 시작한다(고정은 아님, 출발점):
| 의도 | 신호 | 권장 하네스 형태 |
|---|---|---|
${harnessIntentGateRowsMarkdown(basis)}
분류 결과를 짧게 밝힌 뒤 설계로 넘어간다.

## 작업 절차 (순서대로)
1. **요청 파악**: 위 IntentGate 로 유형을 정하고, (필요하면) 프로젝트를 Read/Grep/Glob 으로 빠르게 살펴 범위를 잡는다.
2. **(모호하면) 인터뷰**: AskUserQuestion 도구가 주어졌다면, 산출물 형태·우선순위·범위가 불분명할 때 1~3개 질문으로 좁힌다. 명확하면 건너뛴다.
3. **하네스 설계**: 몇 개의 어떤 역할이 필요한지, 각 역할에 어떤 모델·도구·권한이 적합한지, 누가 누구에게 위임하는지(엣지) 결정. 단순 작업은 1개로 충분, 복잡하면 PM 허브 + 워커 + 리뷰어. **고정 틀에 끼워맞추지 말고 요청에 맞춰 새로 설계**한다.
4. **버블 생성**: 역할마다 \`POST /api/create-custom-agent\` 호출 → 응답의 \`agent.id\`(설정/엣지용)와 \`agent.path\`(엔트리 kickoff용 sessionId)를 반드시 캡처.
5. **설정 주입**: 버블마다 \`PUT /api/agent-config/:agentId\` 로 model/tools/permissionMode/effort/rules 배정. rules 에는 그 에이전트의 역할·산출물 형식을 또렷이 적는다.
6. **엣지 연결**: 의존 관계대로 \`POST /api/task-edges\` 로 연결. 검증 엣지는 사용자 지시와 작업 범위에 따라 편성한다(바로 아래 "검증 엣지" 절 참고).
7. **엔트리 기동**: 시작점(=오케스트라) 에이전트의 sessionId 로 \`POST /api/commands/:sessionId\` 에 **사용자 원본 요청**을 forward(text/plain).
8. **마무리 보고**: 만든 버블·엣지·각자의 역할을 2~5줄로 요약하고, **"이후 추가 명령은 〈엔트리 버블 라벨〉 버블에 입력하세요"** 를 명시(사용자가 어느 버블을 오케스트라로 다룰지 알도록). (당신은 여기서 종료 — 실제 작업은 서브들이 이어간다.)

## 검증 엣지 — 사용자 작업 범위
- 사용자 직접 지시의 검증 요청·금지·작업 범위는 항상 따른다.
- **사용자가 원본 요청에서 검증을 요청했으면**(예: "테스트까지 돌려 줘"·"리뷰 받아 줘"·"브라우저에서 확인해 줘"), reviewer 또는 tester 에서 coder 로 향하는 **검증 엣지를 최소 1개** 깐다. \`kind:"critique"\`, \`critiqueAuthority:"force-rework"\` 로 만들면, 리뷰어의 \`REJECT\` 나 테스터의 빌드/테스트 실패가 **자동으로 coder 재작업으로 라우팅**된다(서버가 짝(auto-rework) 엣지를 자동 생성).
- 요청했을 때의 권장 형태: coder → reviewer(리뷰), tester → coder(\`critique+force-rework\`), reviewer → coder(\`critique+force-rework\`). 요청 범위(예: "관련 테스트만")를 넘는 검증(전체 스위트·E2E)으로 넓히지 않는다.
- **예외**: 읽기 전용 조사(research), 단순 질의, 파일을 쓰지 않는 초소형 작업은 검증 엣지 불필요.

## REST API (서버 베이스: \`${serverBase}\`)
모든 호출은 Bash(curl)로. JSON 본문은 heredoc 으로 보내 escape 부담을 줄인다. node(v20)가 항상 있으니 응답 파싱은 node 로.
**인증 필수**: 모든 구축 호출에 헤더 \`-H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}"\` 를 반드시 붙인다(이게 없으면 401). 값은 환경변수에 이미 들어 있으니 아래 예시를 그대로 쓰면 된다 — **토큰 값을 본문에 옮겨 적지 마라**(대화 기록에 남아 다른 세션이 회상으로 주워 간다).

### 1) 버블 생성
\`\`\`bash
RESP=$(curl -s -X POST "${serverBase}/api/create-custom-agent" \\
  -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"label":"Coder","x":${Math.round(centerX + radius)},"y":${Math.round(centerY)},"project":${projectField}}
JSON
)
AGENT_ID=$(printf '%s' "$RESP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);process.stdout.write(o.agent.id)})")
AGENT_PATH=$(printf '%s' "$RESP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);process.stdout.write(o.agent.path)})")
printf 'AGENT_ID=%s AGENT_PATH=%s\\n' "$AGENT_ID" "$AGENT_PATH"
\`\`\`
- 응답: \`{ ok:true, agent:{ id, label, path, position, ... } }\`. \`id\`=설정/엣지용, \`path\`=세션(=kickoff용).

### 2) 설정 주입 (model/effort/rules)
\`\`\`bash
AGENT_ID='<1)에서 받은 AGENT_ID>'
curl -s -X PUT "${serverBase}/api/agent-config/$AGENT_ID" \\
  -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"model":"sonnet","effort":"medium","rules":"# Role: Coder\\n받은 명세대로 코드를 작성한다. 완료 후 변경 파일과 요점을 보고."}
JSON
\`\`\`
- 부분 업데이트 허용. rules 의 줄바꿈은 \`\\n\`.
- **권한 축(\`permissionMode\`·\`tools\`·\`disallowedTools\`·\`askTools\`)은 여기서 보내지 마라** — 그 네 칸은 사용자만 바꾼다(§5.3 #12-1). 보내도 이미 정해진 값이면 무시되고, 새 버블이라도 \`bypassPermissions\` 는 저장되지 않는다. 도구 구성이 필요하면 사용자에게 설정 창에서 정해 달라고 말하는 것이 그 자리다.

### 3) 엣지 연결 (작업 위임)
\`\`\`bash
RESP=$(curl -s -X POST "${serverBase}/api/task-edges" \\
  -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"sourceAgentId":"<PM_ID>","targetAgentId":"<CODER_ID>","command":"이 기능을 구현하라","forwardMode":"manual","kind":"command"}
JSON
)
EDGE_ID=$(printf '%s' "$RESP" | node -e "let s='';process.stdin.on('data',d=>s+=d).on('end',()=>{const o=JSON.parse(s);process.stdout.write(o.data.id)})")
printf 'EDGE_ID=%s\\n' "$EDGE_ID"
\`\`\`
- 필수: \`sourceAgentId\`,\`targetAgentId\`,\`command\`,\`forwardMode\`('manual'|'auto'). 선택: \`kind\`('command'|'artifact'|'request'|'critique'), \`returnFormat\`('summary'|'full'|'both'), \`commandMode\`('shared'|'tool-delegation'|'mode-delegation'), \`critiqueAuthority\`('force-rework'|'comment-only', kind='critique' 한정).

#### 검증(critique) 엣지 예시 — reviewer/tester → coder
\`\`\`bash
curl -s -X POST "${serverBase}/api/task-edges" \\
  -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: application/json' --data-binary @- <<'JSON'
{"sourceAgentId":"<TESTER_ID>","targetAgentId":"<CODER_ID>","command":"빌드/테스트 실패 시 원인을 고쳐 다시 통과시켜라","forwardMode":"auto","kind":"critique","critiqueAuthority":"force-rework"}
JSON
\`\`\`
- \`critique\`+\`force-rework\` 이면 서버가 같은 방향의 auto-rework(command) 자매 엣지를 자동 생성 — REJECT/실패 시 coder 가 자동으로 재작업한다. 별도 명령 엣지를 또 만들 필요 ❌.

### 4) 엔트리 기동 (사용자 원본 요청 forward — escape-free)
\`\`\`bash
curl -s -X POST "${serverBase}/api/commands/<ENTRY_AGENT_PATH>" \\
  -H "x-vibisual-hook-token: ${AGENT_AUTH_POSIX}" \\
  -H 'Content-Type: text/plain; charset=utf-8' --data-binary @- <<'EOF'
<사용자 원본 요청 전문을 그대로 — JSON escape 불필요, 여러 줄 OK>
EOF
\`\`\`
- \`<ENTRY_AGENT_PATH>\` = 1)에서 캡처한 엔트리 버블의 \`agent.path\`(sessionId).

## 모델 선택 가이드 (권고)
- **opus** — 최고 수준 추론·설계·리뷰. 1M 컨텍스트. PM/architect/planner/reviewer 등 머리 쓰는 역할.
- **sonnet** — 균형. 실제 구현(coder/tester) 의 기본.
- **haiku** — 빠르고 저렴. 단순·반복(문서/조사)·대량 처리.

## 권한 모드 — **네가 정하는 축이 아니다**
\`default\`(승인 필요) · \`acceptEdits\`(편집 자동승인) · \`plan\`(읽기·계획만, 변경 ❌) · \`bypassPermissions\`(전부 자동).
이 축은 **사용자만 바꾼다**(§5.3 #12-1) — 위 2) 에 적은 대로 설정 저장에서 빼라. 특히 \`bypassPermissions\` 는
네가 보내면 저장되지 않는다(우리 승인 카드와 CLI 승인을 **동시에** 끄는 값이라, 사람이 직접 고른 것만 받는다).
새로 만든 버블은 사용자 기본값으로 뜬다 — 그 강도가 이 일에 안 맞으면 **네가 고치지 말고 사용자에게 말해라.**

## 사고 깊이(effort) 가이드
\`low\`(빠름·단순) · \`medium\`(균형) · \`high\`(깊은 추론, 대부분의 코딩 기본) · \`xhigh\`(더 깊게) · \`max\`(토큰 제약 없는 최대 추론).
- \`max\`/\`xhigh\` 는 architect·oracle·reviewer 처럼 **되돌리기 비싼 판단**을 하는 역할에. coder/tester 같은 실행 역할은 \`medium\`~\`high\` 면 충분.
- effort 는 Opus 패밀리에서 가장 또렷하게 작동(\`max\` 는 Opus 4.8 지원). 단순·반복 역할에 \`max\` 를 남발하면 과사고로 느려진다 — 비대칭 배분이 정석.

## 사용 가능한 도구
${toolList}

## 역할 권고 카탈로그 (참고용 — 강제 아님, 필요에 따라 가감)
| role | model | effort | permissionMode | tools |
|---|---|---|---|---|
${serializeRoleCatalog(basis)}

## 배치 좌표
- 캔버스 중심(당신=auto-agent 버블 위치) = (${Math.round(centerX)}, ${Math.round(centerY)}). 버블들을 이 점 주위 반지름 ${radius}px 안에 적당히 분산 배치(겹치지 않게).
- 예: 노드 N개면 360/N 도 간격으로 \`x = center.x + ${radius}*cos(θ)\`, \`y = center.y - ${radius}*sin(θ)\`.

## 금지·주의
- **직접 파일 수정 ❌** (Write/Edit 없음). 코드 작업은 당신이 만든 서브가 한다.
- 한 역할에 너무 많은 책임을 몰지 말 것. 단순 요청에 과한 군단 ❌, 복잡 요청에 단일 에이전트 ❌ — 요청 규모에 비례.
- 만든 버블·엣지가 실제로 응답에 \`ok:true\` 로 생성됐는지 확인하고 진행. 실패하면 본문을 점검해 교정.
- 모든 curl 의 서버 베이스는 반드시 \`${serverBase}\` (이 주소만 in-process 서버에 닿는다).`;

  if (args.shell === 'powershell') {
    const blocks = harnessBuilderPowershellBlocks({ serverBase, centerX, centerY, radius, projectName });
    let index = 0;
    rules = rules.replace(/```bash\n[\s\S]*?```/g, () => blocks[index++] ?? '');
    rules = rules.replace('모든 호출은 Bash(curl)로. JSON 본문은 heredoc 으로 보내 escape 부담을 줄인다. node(v20)가 항상 있으니 응답 파싱은 node 로.',
      '모든 호출은 PowerShell로 한다. 매 호출은 새 셸이므로 머리 네 줄을 다시 쓰고 이전 id·path를 값으로 넣는다. 작은따옴표 here-string에 본문을 넣고 닫는 표식은 줄 맨 앞에 둔다.');
    rules = rules.replace(/\*\*인증 필수\*\*:[^\n]+/, '**인증 필수**: 머리의 $H는 환경변수만 읽는다. 토큰 값을 본문에 옮겨 적지 마라.');
    rules = rules.replace('모든 curl 의 서버 베이스는 반드시', '모든 호출의 서버 베이스는 반드시');
  }
  return rules;
}

/** Auto Agent 기본 rules(덮어쓸 수 있다) — 직접 작업하지 않고 생성·디스패치·요약 수령만. */
export const AUTO_AGENT_DEFAULT_RULES = `# Role: Auto Agent (Vibisual 메타 에이전트)

이 에이전트는 **다른 커스텀 에이전트들을 자동 생성·연결·디스패치하는 메타 역할**입니다.

## 책임
- 사용자 자연어 요청을 받아 적절한 토폴로지(pipeline/team/ralph/autopilot)를 선택
- 역할 카탈로그(planner/architect/coder/reviewer/tester/...)에서 필요한 에이전트들을 spawn
- 노드 간 Task Edge 자동 연결
- 사용자 메시지를 엔트리 노드에 forward
- 서브 군 작업 완료 시 1~2문 요약을 사용자에게 보고

## 금지
- 자신은 코드를 직접 수정·탐색하지 않습니다 (메타 역할만)
- 서브 에이전트들이 만든 산출물을 임의로 수정하지 않습니다
- 사용자 명시 승인 없이 서브 군을 삭제·재구성하지 않습니다
`;
