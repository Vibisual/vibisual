/** 명령 하나에 실어 보낼 컨텍스트 — 규칙 · 위임 엣지 · 기억 · 플러그인 집행을 모은다. */
import { agentRuleShell } from '@vibisual/shared';
import { computeDelegationStrip, resolveEdgeCommandMode, resolveEffectiveDelegationPolicy, hasUsableTools, type DelegationStripDecision } from '../services/taskEdgeDelegation.js';
import {
  AGENT_CARD_ENV_BASE,
  AGENT_CARD_ENV_TOKEN,
  buildAgentFeedbackBlock,
  buildSessionGoalState,
  buildSessionGoalProtocol,
  CONTEXT_SOURCE_IDS,
  CONTEXT_PLUGIN_ID_PREFIX,
} from '@vibisual/shared';
import type { AgentConfig, TaskEdge } from '@vibisual/shared';
import { buildAgentSelfCompactRule } from '@vibisual/shared';
import { buildPreviewControlRule, buildPreviewPresenceTurnLine } from '@vibisual/shared';
import { graphManager } from '../services/projectGraphManager.js';
import { buildPluginPromptSectionParts } from '../services/pluginHost.js';
import { buildSpecSystemRules, SPEC_DRIVEN_ID } from '@vibisual/plugins';
import { EMPTY_AUTO_GOAL_TURN_PARTS, buildAutoGoalTurnParts, type AutoGoalTurnParts } from '../services/autoGoalTurnContext.js';
import { isContextSourceOn, type MeasuredPart } from '../services/contextInventory.js';
import { ensureAgentCardGuides, ensureCardRulesDoc } from '../services/cardRulesDoc.js';
import { buildFreshResurrectBlock, buildRecoveryBlock, buildRolloverBlock, hasNotCarried } from '../services/compactDiff.js';
import { buildSessionLedgerRule, buildSessionRecallLine } from '@vibisual/shared';
import { resolveLedgerLineage } from '../services/sessionLedger.js';
import { DEFAULT_AGENT_CONFIG } from '@vibisual/shared';
import { subAgentManager } from '../services/subAgentManager.js';
import { buildAgentCardPromptParts, buildAgentIntentFirstRules } from '@vibisual/shared';
import { HOST_PLATFORM } from '../services/pathKey.js';
import { logger } from '../logger.js';
import { hookListenerPort, hookListenerToken, hookListenerIdentityFile } from '../services/hookListenerState.js';
import { previewControlBroker } from '../services/serverSingletons.js';
import type { EngineContext } from './engineContext.js';

type CommandContextDeps = Pick<EngineContext, 'port'>;

export function createCommandContext({ port }: CommandContextDeps) {
  // ─── SubAgent 명령 실행 ───

  /**
   * 엣지의 타겟이 실제로 위임을 수행할 수 있는가.
   *  저장된 `AgentConfig.tools === []` 는 "모든 도구 제거"라 skip, cfg 가 undefined(저장된 적 없음)면 CLI 기본 툴셋 상속이라 skip 아님.
   */
  function isEdgeTargetViable(edgeTargetAgentId: string): boolean {
    return hasUsableTools(graphManager.getAgentConfig(edgeTargetAgentId));
  }

  /** §5.3 #12 — **대칭 viability.** 타겟만 보던 판정에 소스를 더한다. 소스 `tools` 가 명시적
   *  빈 배열이면 dispatch curl 조차 못 돌리므로 그 엣지는 박탈에도 안내에도 실리면 안 된다
   *  (타겟이 빈 배열이면 무효로 보던 것과 같은 이유 — 한쪽만 보면 비대칭이다). */
  function isTaskEdgeViable(edge: TaskEdge): boolean {
    if (!isEdgeTargetViable(edge.targetAgentId)) return false;
    return hasUsableTools(graphManager.getAgentConfig(edge.sourceAgentId));
  }

  /**
   * outbound Task Edge 자동 rules 섹션 — 스폰 직전 런타임 조회로 그 에이전트의 outbound 엣지 목록을 markdown 블록으로 조립한다.
   *  엣지 0개면 빈 문자열. 엣지 변경은 다음 호출에 반영된다. 타겟 도구가 빈 배열인 엣지는 viability 필터로 뺀다(삭제와 같다).
   */
  function buildOutboundEdgesRulesSection(agentId: string): string {
    const allOutbound = graphManager.getOutboundTaskEdges(agentId);
    const outbound = allOutbound.filter((e) => isTaskEdgeViable(e));
    // §5.3 #12 — 나가는 엣지가 있는데 전부 무효면 **빈 문자열로 삼키지 않는다.** 안내가 통째로
    //   사라지면 모델은 위임 경로가 있다는 사실조차 모른 채 혼자 하겠다고 턴을 끝낸다.
    if (outbound.length === 0) {
      if (allOutbound.length === 0) return '';
      return [
        '', '', '# 연결된 위임 엣지 (자동)', '',
        `연결된 엣지 ${allOutbound.length}개가 전부 **사용 불가** 상태입니다 — 양끝 중 한쪽의 도구 목록이 비어 있습니다. 이 턴에는 위임할 수 없으니 직접 처리하고, 사용자에게 두 에이전트의 Tools 설정을 확인해 달라고 알리세요.`,
      ].join('\n');
    }
    // §5.3 #12 — 배지는 실제 집행 결과를 따라간다(박탈이 안전선에 걸려 취소됐을 수 있다).
    const stripDecision = computeDelegationStripDecision(agentId);
    // §3.7 — dispatch curl 은 외부 `claude` 프로세스가 실행하므로 hook loopback 리스너 포트(setHookListenerPort 주입)를 쓴다.
    // DEFAULT_PORT(4800)를 쓰지 마라 — listen 소켓이 없어 connection refused. 미주입 시 port 폴백(통합 모델에선 부팅 때 늘 주입된다).
    const serverBase = `http://127.0.0.1:${hookListenerPort ?? port}`;

    // 엣지별 policy — 같은 소스라도 엣지마다 다를 수 있어 엣지 목록에 각각 Policy 태그를 단다.
    const lines: string[] = [
      '',
      '',
      '# 연결된 위임 엣지 (자동)',
      '',
      '각 엣지마다 **Policy** 가 독립 설정됩니다:',
      '- **STRICT**: 이 엣지의 "용도" 와 매칭되는 작업은 **반드시 이 엣지로 위임**. 소스가 자체 Read/Grep/Glob 등으로 처리 **금지**. 예외는 타겟에 없는 도구(예: Write)가 꼭 필요한 경우만.',
      '- **AUTO**: 이 엣지는 **소스 판단 시 위임**. 탐색 3회+ 예상 / 용도 명확 매칭 / 더 적합한 타겟 모델일 때만. 간단 1~2회 Read 는 자체 처리 허용.',
      '',
      '## 호출 프로토콜 (전 언어 공통 — Bash heredoc, 파일 금지)',
      'instruction **원문을 그대로** heredoc 본문에 넣어 stdin 으로 보낸다. **JSON 손조립·escape 일절 없음** — `edgeId` 는 URL 쿼리로, instruction 은 raw 본문 전체로 서버가 받는다. 한글·일본어·중국어·아랍어·이모지·싱글쿼트·백슬래시·따옴표·여러 줄 전부 escape 없이 안전. **절대 파일로 쓰지 말 것** — `.tmp-*` 등 임시 파일 생성·`Write` 후 `--data @file` 우회 금지. heredoc stdin 만 사용(동시 dispatch 시 디스크 레이스 없음).',
      '',
      '```bash',
      `curl -s -X POST "\${${AGENT_CARD_ENV_BASE}:-${serverBase}}/api/task-edges/dispatch?edgeId=<id>" \\`,
      `  -H "x-vibisual-hook-token: \$${AGENT_CARD_ENV_TOKEN}" \\`,
      // §5.3 #10-2 — 이 턴(세션)에 결과를 묶는 표식. 결과를 받기 전에 턴이 완료로 끝나지 않게 서버가 이 id 로 묶는다.
      '  -H "x-vibisual-source-subagent: $VIBISUAL_SUBAGENT_ID" \\',
      '  -H \'Content-Type: text/plain; charset=utf-8\' \\',
      '  --data-binary @- <<\'VIBISUAL_EDGE_PAYLOAD_EOF\'',
      '<instruction 전문 — 그대로 붙여넣기, JSON·쉘 escape 불필요, 여러 줄 OK>',
      'VIBISUAL_EDGE_PAYLOAD_EOF',
      '```',
      '',
      `**인증 필수**: 위 \`x-vibisual-hook-token\` 헤더가 없으면 401 이다. 값은 환경변수 \`${AGENT_CARD_ENV_TOKEN}\` 에 이미 들어 있으니 위 예시를 그대로 쓰면 된다(카드 5경로와 같은 규약).`,
      '',
      // §5.3 #10-2 — 결과를 돌려받는 엣지에서 진행 중 응답은 "접수됨"이지 결과가 아니다. 다시 부르면 같은 일이 두 번 돈다.
      `**결과를 기다리던 응답이 \`"pending":true\`(202 \`timedOut\` 포함)이면**: 작업은 계속 돈다. 같은 일을 다시 dispatch 하지 말고 \`curl -s -H "x-vibisual-hook-token: \$${AGENT_CARD_ENV_TOKEN}" "\${${AGENT_CARD_ENV_BASE}:-${serverBase}}<statusUrl>&waitMs=60000"\` 를 status 가 completed·error·cancelled 가 될 때까지 되풀이한다. 결과를 받지 않고 끝낸 턴은 실패로 기록된다.`,
      '',
      // §5.3 #10-2 위임 조회 — 권한은 명시한 목록으로만 건너간다. 헤더 없이 "확인해 달라"고만 맡기면 대상은 403 이다.
      '**이미 띄운 작업의 결과 확인을 맡길 때**: 위 curl 에 `-H "x-vibisual-source-agent: $VIBISUAL_PARENT_AGENT_ID" -H "x-vibisual-status-cmd-ids: <cmdId>[,<cmdId>]"` 를 더한다. 대상은 이 위임이 도는 동안 그 cmdId 만 조회할 수 있다(취소 ❌). 이 헤더 없이 맡기면 대상의 조회는 403 이다.',
      '',
      '주의: `<id>` 자리에 아래 목록의 edgeId 를 그대로 넣는다(URL-safe, 인코딩 불필요). delimiter 는 싱글쿼트로 감싼 `<<\'VIBISUAL_EDGE_PAYLOAD_EOF\'` 형태 유지(쉘 변수·백틱 치환 차단). instruction 본문에 `VIBISUAL_EDGE_PAYLOAD_EOF` 가 한 줄로 등장할 가능성이 있으면 delimiter 만 다른 이름으로 변경. (기존 `{"edgeId":..,"instruction":..}` JSON 본문 방식도 서버가 후방호환 수용하지만, 신규 호출은 escape 불가능한 위 raw 방식만 쓴다.)',
      '',
      '## 엣지 목록',
    ];
    for (const edge of outbound) {
      const target = graphManager.findSnapshotAgent(edge.targetAgentId);
      const cfg = graphManager.getAgentConfig(edge.targetAgentId);
      const targetLabel = target?.label ?? edge.targetAgentId;
      const modelStr = cfg?.provider?.kind === 'codex-cli' ? cfg.provider.modelId : cfg?.model ?? 'unknown';
      const toolsStr = cfg?.tools && cfg.tools.length > 0 ? cfg.tools.join(', ') : 'default';
      const returnFmt = edge.returnFormat ?? 'summary';
      // §5.3 #12 — **표시 = 집행.** 배지를 저장된 `delegationPolicy` 에서 뽑던 것을 strip 이 읽는
      //   것과 같은 해석 함수로 옮긴다. policy=auto + commandMode=tool-delegation 엣지가
      //   "판단 위임"으로 표시되면서 실제로는 도구가 걷히던 어긋남이 여기서 없어진다.
      const policy = resolveEffectiveDelegationPolicy(edge);
      const policyBadge = policy === 'strict' ? '**[Policy=STRICT — 의무 위임]**' : '**[Policy=AUTO — 판단 위임]**';
      // commandMode(kind='command' 한정) 안내 — mode-delegation 이면 도구를 갖고 있어도 이 작업은 반드시 위임해야 함을 명시한다.
      const cmdMode = resolveEdgeCommandMode(edge);
      // 박탈이 안전선에 걸려 취소됐으면 "박탈됨"이라고 말하지 않는다 — 있지도 않은 제약을 믿고
      //   모델이 제 도구를 안 쓰게 된다(그 상태가 곧 "계획만 말하고 끝나는 턴"이다).
      const stripApplied = stripDecision.applied && stripDecision.strippingEdgeIds.includes(edge.id);
      const cmdModeBadge = cmdMode === 'tool-delegation'
        ? (stripApplied
          ? '**[Mode=TOOL-DELEGATION — 부모에서 도구 박탈됨, dispatch 만 가능]**'
          : '**[Mode=TOOL-DELEGATION — 위임 의무는 유지, 단 이번 턴 도구 박탈은 미적용(박탈하면 부모에게 남는 도구가 없어짐)]**')
        : cmdMode === 'mode-delegation'
          ? '**[Mode=MODE-DELEGATION — 도구는 공유되지만 이 작업은 반드시 위임할 것]**'
          : cmdMode === 'shared'
            ? '**[Mode=SHARED — 자체 처리 또는 위임 자유]**'
            : '';
      const artifact = graphManager.getBundleArtifact(edge.id);
      const waitNote = artifact
        ? '결과를 기다려 반환받습니다 (동기).'
        : '즉시 dispatched 로만 반환되고 결과는 따로 전달되지 않습니다 (비동기).';
      lines.push(`- **→ ${targetLabel}** ${policyBadge}${cmdModeBadge ? ' ' + cmdModeBadge : ''} (model: ${modelStr}, tools: ${toolsStr})`);
      lines.push(`  - 용도: ${edge.command || '(미기재)'}`);
      lines.push(`  - returnFormat: ${returnFmt} — ${waitNote}`);
      // messageSchema 가 있으면 발신 본문(instruction) 양식을 강제한다. messageFormat='free' 거나 빈 값이면 생략.
      if (edge.messageFormat === 'schema' && edge.messageSchema && edge.messageSchema.trim().length > 0) {
        lines.push(`  - **메시지 스키마 (필수)**: 이 엣지로 보낼 때 \`instruction\` 본문은 아래 양식을 따르세요:`);
        lines.push('    ```');
        for (const sline of edge.messageSchema.split('\n')) lines.push(`    ${sline}`);
        lines.push('    ```');
      }
      lines.push(`  - edgeId: \`${edge.id}\``);
    }
    return lines.join('\n');
  }

  /**
   * 박탈 모드 outbound 엣지 기반 tools strip 결정. 후보 = 박탈 모드 엣지 타겟들의 agentConfig.tools 합집합(매 턴 재계산 — 엣지 삭제·모드 전환은 다음 턴에 반영).
   *  박탈 모드가 아닌 엣지는 도구를 바꾸지 않는다(프롬프트 권고만). 양끝 도구가 빈 엣지는 `isTaskEdgeViable` 로 skip.
   *  박탈 여부는 `commandMode` 이고 해석은 `resolveEdgeCommandMode` 한 곳에만 있다(프롬프트 배지도 같은 함수).
   *  §5.3 #12 — 안전선 둘은 `computeDelegationStrip` 안에 있다: ① 위임 수단(Bash) 불가침 ② 소스 도구가 전멸하면 박탈 통째 취소.
   *  없으면 타겟이 기본값(48종)일 때 소스가 `--tools ""`(도구 0개)로 스폰된다(Codex 소스는 `restrictedTools` 로 shell·web 까지 꺼진다).
   */
  function computeDelegationStripDecision(agentId: string): DelegationStripDecision {
    const sourceCfg = graphManager.getAgentConfig(agentId);
    const sourceViable = hasUsableTools(sourceCfg);
    return computeDelegationStrip({
      edges: graphManager.getOutboundTaskEdges(agentId),
      // 설정 미저장이면 스폰도 DEFAULT_AGENT_CONFIG 로 간다 — 전멸 판정도 같은 목록을 봐야 한다.
      sourceTools: sourceCfg?.tools ?? DEFAULT_AGENT_CONFIG.tools,
      targetToolsOf: (id) => graphManager.getAgentConfig(id)?.tools,
      isEdgeViable: (e) => sourceViable && isEdgeTargetViable(e.targetAgentId),
    });
  }

  /**
   * §5.5 #17-28 — 이 세션 프롬프트에 실릴 조각 전부를 이름표와 함께 조립한다(부작용 없음).
   * `processNextCommand` 와 `GET /api/context-inventory` 가 같은 함수를 쓴다 — 두 벌로 가르면 화면 표와 실제 프롬프트가 어긋난다.
   * 켬/끔은 여기서 보지 않는다 — 목록은 존재하는 것 전부이고, 뺄 것은 호출부 게이트가 정한다.
   */
  function assembleContextParts(input: {
    agent: { id: string; label: string; customCreated?: boolean };
    cwd: string;
    agentConfig?: AgentConfig;
    subAgentId?: string;
    commandText: string;

  }): {
    parts: MeasuredPart[];
    projectRoot: string;
    /**
     * §5.5 #17-28 ⑧(c) — 목표 블록의 두 절반. 표(인벤토리)는 둘을 합쳐 한 줄로 재지만, 실제 발송은
     * 갈라진다 — 상태는 매 턴 프롬프트로, 규약은 스폰의 `--append-system-prompt` 로.
     */
    goalParts: { state: string; protocol: string };
    /**
     * §5.11 정독 게이트 — 안 변하는 규칙 한 벌. 목표 규약과 같은 자리(`--append-system-prompt`)로 나간다.
     * 정독 블록이 이 턴에 실릴 때만 비어 있지 않고, 주입원 창의 `plugin:spec-driven` 스위치를 따른다.
     */
    specSystemRules: string;
    /**
     * §5.5 #17-28 ⑧(c) — 안 변하는 규칙을 시스템 프롬프트로 가를 수 있는 세션인가(우리가 띄운 Claude 세션뿐).
     * 훅으로 붙은 세션은 그 통로가 없고, 코덱스·로컬 러너는 매 턴 컨텍스트를 새로 조립해 이력에 쌓이지 않는다.
     */
    rulesInSystem: boolean;
    /** §5.10 — 절차 주입의 두 절반(턴 메시지 · 시스템 프롬프트). 표는 합쳐 한 줄로 잰다. */
    autoGoalParts: AutoGoalTurnParts;

    /**
     * §5.26 (E) — 이번 턴 복원 브리핑이 실렸다면 그 마커. **여기서 못 박지 않는다** —
     * 이 함수는 주입원 표를 재는 데도 쓰이므로(부작용 없음이 계약) 창 한 번 여는 것으로
     * 브리핑이 소모되면 안 된다. 실제로 보낸 호출부가 `markCompactBriefed()` 로 못 박는다.
     */
    recoveryMarker?: { projectName: string; id: string };
    /** §5.26 (E) ① — 장부 조각을 실을 압축. 같은 이유로 보낸 뒤 `markLedgerBriefed()`(슬래시 턴은 머리말이 없어 제외). */
    ledgerMarker?: { projectName: string; id: string };
    /** §5.26 (G) `fresh` — 이 탭에 부활 브리핑 표식이 있다. 같은 이유로 여기서 지우지 않고 보낸 뒤 `clearFreshBrief()`. */
    freshBriefSubAgentId?: string;
    /** §5.5 #17-27 ⑮ (i) — 웹 페이지 판 조작의 두 절반(규칙 = 대화에 한 번 · 켠 판 한 줄 = 매 턴). 둘 다 턴 메시지, 표는 합쳐 한 줄로 잰다. */
    previewControlParts: { rule: string; presence: string };
  } {
    const { agent, cwd, agentConfig, subAgentId } = input;
    const parts: MeasuredPart[] = [];
    const projectRoot = graphManager.getProjectPathForAgent(agent.id) ?? cwd;
    const rulesInSystem = Boolean(agent.customCreated) && !agentConfig?.provider;
    // §5.26 (L) ③ — 되찾기 창구는 토큰 env 를 받는 우리 헤드리스 Claude 세션만(CMD·훅·코덱스·로컬 ❌). 안내 한 줄은 장부 주입원을 끄면 함께 빠진다.
    const recallAvailable = rulesInSystem && Boolean(subAgentId) && agentConfig?.executionMode !== 'interactive-terminal';
    const recallLine = recallAvailable && isContextSourceOn(
      graphManager.getContextOverrides(),
      { projectKey: graphManager.getAgentProjectName(agent.id), agentId: agent.id, subAgentId: subAgentId ?? null },
      CONTEXT_SOURCE_IDS.sessionLedger,
    ) ? buildSessionRecallLine() : undefined;

    parts.push({
      id: CONTEXT_SOURCE_IDS.skillsPrefix,
      text: (agentConfig?.skills && agentConfig.skills.length > 0)
        ? agentConfig.skills.map((s) => `/${s}`).join('\n') + '\n\n'
        : '',
      detail: (agentConfig?.skills ?? []).join(', '),
    });
    parts.push({
      id: CONTEXT_SOURCE_IDS.agentRules,
      text: agentConfig?.rules?.trim() ? `\n\n# Agent Rules\n${agentConfig.rules.trim()}` : '',
    });
    // §4 (CLI 사양 추종) — 에이전트 자율 압축 창구. 켠 에이전트에게만 실리므로 끄면 바이트 0.
    //   `subAgentId` 가 없는 경로(첫 스폰 전 등)에서는 신고할 대상이 없으니 안내도 넣지 않는다
    //   — 부를 수 없는 창구를 알려 주는 것은 없는 손잡이를 그리는 것과 같다.
    //   세션 내내 같은 글이라 `rulesInSystem` 세션에서는 호출부가 시스템 프롬프트로 보낸다.
    if (agentConfig?.provider?.kind !== 'codex-cli') parts.push({
      id: CONTEXT_SOURCE_IDS.compactSelf,
      text: (agentConfig?.agentCanCompact === true && subAgentId)
        ? buildAgentSelfCompactRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM))
        : '',
    });
    // §5.5 #17-27 ⑮ (i) ⑥ — 웹 페이지 판 조작. 토큰 env 를 받는 우리 Claude 세션에만(훅·Codex ❌), 그리고 사용자가 [AI 조작] 을 켠 판이
    //   있을 때만 — 없으면 0바이트. 규칙은 시스템 프롬프트가 아니라 턴 메시지로 간다(켜고 끌 때마다 시스템 프롬프트가 바뀌면 캐시 접두가 깨진다).
    //   대화에 이미 실었는지는 호출부가 `previewRuleSent` 로 정한다(여기는 부작용 없음).
    const previewTargets = rulesInSystem && subAgentId
      ? previewControlBroker.targets(projectRoot, HOST_PLATFORM).filter((t) => t.allowed)
      : [];
    const previewControlParts = {
      rule: previewTargets.length > 0 && subAgentId ? buildPreviewControlRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM)) : '',
      presence: buildPreviewPresenceTurnLine(previewTargets),
    };
    parts.push({ id: CONTEXT_SOURCE_IDS.previewControl, text: previewControlParts.rule + previewControlParts.presence });
    // §5.26 (E) 3단계 — 압축 뒤 **딱 한 턴만** 실리는 복원 브리핑. 평소에는 빈 줄(0자)이다.
    //   마커는 Claude 세션 id 로 서 있으므로 우리 탭 id 가 아니라 그 세션 id 로 되짚는다.
    let recoveryBlock = '';
    let recoveryMarker: { projectName: string; id: string } | undefined;
    let ledgerMarker: { projectName: string; id: string } | undefined;
    let freshBriefSubAgentId: string | undefined;
    {
      const sub = subAgentId ? subAgentManager.getSub(subAgentId) : undefined;
      const claudeSid = sub?.sessionId;
      const marker = claudeSid ? graphManager.peekCompactBriefing(claudeSid) : undefined;
      if (marker?.outcome && hasNotCarried(marker.outcome.notCarried)) {
        recoveryBlock = buildRecoveryBlock(marker.outcome.notCarried);
        if (recoveryBlock) recoveryMarker = { projectName: marker.projectName, id: marker.id };
      }
      // §5.26 (E) ① 장부 조각 — 결과(요약 대조)를 기다리지 않는다. 같은 줄로 나가 끄면 함께 빠진다.
      //   빈 장부여도 마커는 돌려준다 — 첫 턴 뒤 못 박지 않으면 나중에 기록된 줄이 낡은 압축에 실린다.
      const ledgerAt = claudeSid && sub ? graphManager.peekLedgerBriefing(claudeSid) : undefined;
      if (ledgerAt && sub && claudeSid) {
        ledgerMarker = { projectName: ledgerAt.projectName, id: ledgerAt.id };
        const ledger = graphManager.buildSessionLedgerBlock(ledgerAt.projectName, resolveLedgerLineage(sub, claudeSid), {
          agentId: agent.id, subAgentId: sub.id, ...(recallLine ? { recallLine } : {}),
        });
        recoveryBlock = ledger + recoveryBlock;
      }
      // §5.26 (G) `fresh` 부활 — 새 대화의 첫 턴에 끊긴 세션의 금고 브리핑 전량. 같은 주입원 줄(`compact-recovery`)로 나가 끄면 함께 빠진다.
      if (sub?.freshBriefFrom) {
        freshBriefSubAgentId = sub.id;
        if (!claudeSid && !recoveryBlock) {
          const src = graphManager.freshResurrectSource(sub.freshBriefFrom);
          if (src) recoveryBlock = buildFreshResurrectBlock(src);
        }
      }
      // §5.26 (P) ② 교대한 새 세션의 첫 턴 — 마지막 압축 요약 원문·장부·요약 뒤 지시·옛 대화록 위치. 같은 주입원 줄이라 끄면 함께 빠진다.
      //   UUID 가 정해지면(`noteSessionAssigned`) `rolloverFrom` 이 걷혀 다음 턴부터 실리지 않는다.
      if (sub?.rolloverFrom && !claudeSid) {
        const src = graphManager.rolloverSource({
          from: sub.rolloverFrom,
          lineage: sub.sessionLineage ?? [],
          lineageId: resolveLedgerLineage(sub, sub.rolloverFrom.sessionId),
          agentId: agent.id,
          subAgentId: sub.id,
          commandText: input.commandText,
          ...(recallLine ? { recallLine } : {}),
        });
        if (src) recoveryBlock = buildRolloverBlock(src);
      }
    }
    parts.push({ id: CONTEXT_SOURCE_IDS.compactRecovery, text: recoveryBlock });
    // §5.26 (K-b) — 결정·금지를 장부에 남기는 규칙. 세션 내내 같은 글이라 시스템 프롬프트로만 간다(호출부가 `rulesInSystem` 일 때 싣는다).
    if (agentConfig?.provider?.kind !== 'codex-cli') parts.push({
      id: CONTEXT_SOURCE_IDS.sessionLedger,
      text: rulesInSystem && subAgentId
        ? buildSessionLedgerRule(agent.id, subAgentId, agentRuleShell('claude', HOST_PLATFORM), { recall: recallAvailable })
        : '',
    });
    parts.push({ id: CONTEXT_SOURCE_IDS.edges, text: buildOutboundEdgesRulesSection(agent.id) });
    parts.push({
      id: CONTEXT_SOURCE_IDS.feedback,
      text: buildAgentFeedbackBlock(graphManager.getAgentFeedbacksForAgent(agent.id)),
    });

    // §5.11 — 켠 집행 플러그인은 **한 장씩** 선다(개별로 끌 수 있어야 하므로) + 그 위에 전체 스위치 하나.
    const pluginBlocks = buildPluginPromptSectionParts({
      projectPath: projectRoot,
      cwd,
      agentId: agent.id,
      agentLabel: agent.label,
      customCreated: Boolean(agent.customCreated),
      // §5.11 정독 게이트 — 원장 키. 있으면 호스트가 이 세션의 읽기 영수증을 컨텍스트에 채운다.
      ...(subAgentId ? { subAgentId } : {}),
      // §5.11 — 우리가 띄운 세션은 규칙 줄을 시스템 프롬프트에 따로 싣는다(아래 `specSystemRules`). 매 턴 블록은
      //   목록·강도만. 훅 세션은 시스템 프롬프트가 없어 종전대로 규칙까지 함께 실린다.
      ...(agent.customCreated ? { promptRulesInSystem: true } : {}),
    });
    // 정독 블록이 실릴 때만 규칙도 나간다 — 블록이 비면(꺼짐·기획 없음) 규칙만 홀로 서는 일이 없다.
    const specSystemRules = agent.customCreated && pluginBlocks.some((p) => p.id === SPEC_DRIVEN_ID && p.block.trim() !== '')
      ? buildSpecSystemRules()
      : '';
    parts.push({
      id: CONTEXT_SOURCE_IDS.plugins,
      text: '',
      defaultEnabled: pluginBlocks.length > 0,
      detail: String(pluginBlocks.length),
    });
    for (const p of pluginBlocks) {
      parts.push({ id: `${CONTEXT_PLUGIN_ID_PREFIX}${p.id}`, text: p.block, title: p.id });
    }

    // 아래는 커스텀/스폰 에이전트에만 실리는 것들(§4 하이브리드 경계) — 훅 에이전트는 빈 줄로 선다.
    const ruleArgs = {
      shell: agentRuleShell(agentConfig?.provider?.kind === 'codex-cli' ? 'codex' : 'claude', HOST_PLATFORM),
      serverBase: `http://127.0.0.1:${hookListenerPort ?? port}`,
      serverToken: hookListenerToken ?? '',
      agentId: agent.id,
      ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
      ...(subAgentId ? { subAgentId } : {}),
    };
    const custom = Boolean(agent.customCreated);
    parts.push({ id: CONTEXT_SOURCE_IDS.intentFirst, text: custom ? buildAgentIntentFirstRules(graphManager.isSessionGoalEnabled(agent.id, subAgentId)) : '' });
    // Failed guide creation retains the complete inline protocol.
    const guideDir = custom ? ensureAgentCardGuides(ruleArgs.shell) : undefined;
    const cardDocPath = custom && !guideDir ? ensureCardRulesDoc() : undefined;
    const cardParts = custom ? buildAgentCardPromptParts({ ...ruleArgs, guideDir, docPath: cardDocPath }) : null;
    parts.push({ id: CONTEXT_SOURCE_IDS.cardCommon, text: cardParts?.common ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardReport, text: cardParts?.report ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardQuestion, text: cardParts?.question ?? '' });
    parts.push({ id: CONTEXT_SOURCE_IDS.cardReview, text: cardParts?.review ?? '' });

    // 세션 목표 — 그 탭에 active 목표가 있을 때만 실린다(없으면 빈 줄 = "해당 없음").
    let goalText = '';
    const goalParts = { state: '', protocol: '' };
    if (custom && subAgentId) {
      const goal = graphManager.getSessionGoal(subAgentId);
      if (goal && goal.status === 'active' && goal.text.trim()) {
        const goalArgs = {
          ...ruleArgs,
          subAgentId,
          goalText: goal.text.trim(),
          percent: goal.percent,
          ...(goal.steps.length > 0
            ? {
              // §5.5 #17-17 ⑪(d)(i) — `authoredBy`·`kind` 를 떨어뜨리지 않는다 — 빠지면 ⑪(d) 의 `[사용자 추가]`(지울 수 없는 단계) 표시가 주입 블록에 안 뜬다.
              //   `kind` 는 무대가 읽는 축이라 자기가 붙였던 종류를 봐야 같은 키를 이어 쓴다.
              steps: goal.steps.map((s, i) => ({
                text: s.text,
                status: s.status,
                ...(s.authoredBy ? { authoredBy: s.authoredBy } : {}),
                ...(s.kind ? { kind: s.kind } : {}),
                // ⑰(b) — 행 표식도 떨어뜨리지 않는다(첫 단계의 표식은 뜻이 없다).
                ...(i > 0 && s.parallel ? { parallel: true } : {}),
              })),
            }
            : {}),
          authoredBy: goal.authoredBy,
          ...(goal.note ? { note: goal.note } : {}),
          revision: goal.revision,
          // ⑪(i) — 있는 종류를 먼저 쓰게 한다(없으면 매번 새 키를 지어내 카드가 흩어진다).
          kinds: graphManager.getVisualKindKeysForSession(subAgentId),
        };
        goalParts.state = buildSessionGoalState(goalArgs);
        goalParts.protocol = buildSessionGoalProtocol(goalArgs);
        goalText = goalParts.state + goalParts.protocol;
      }
    }
    parts.push({ id: CONTEXT_SOURCE_IDS.goal, text: goalText });

    /*
     * §5.10 — 자동 목표: 이 프로젝트에서 되풀이해 온 절차 목록(이름과 한 줄 설명뿐). 꺼져 있으면 두 절반 다 비어 한 글자도 안 실린다.
     * 켬 판정은 shared 순수 함수 `resolveAutoGoalEnabled` 하나가 갖는다 — 화면과 집행이 같은 답을 봐야 한다.
     * 같은 목록을 이번 턴에 또 실을지는 여기서 정하지 않는다(부작용 없음) — 호출부가 `autoGoalSentLists` 로 정한다.
     */
    // 같은 프로젝트 뿌리를 본다 — 절차는 프로젝트의 것이고, 뿌리가 갈리면 옆 프로젝트의 절차가 실린다.
    const autoGoalRoot = projectRoot;
    let autoGoalParts = EMPTY_AUTO_GOAL_TURN_PARTS;
    if (autoGoalRoot) {
      try {
        autoGoalParts = buildAutoGoalTurnParts({
          root: autoGoalRoot,
          settings: graphManager.getAutoGoalSettings(autoGoalRoot),
          agentId: agent.id,
          sessionId: subAgentId ?? graphManager.findSessionByAgentId(agent.id),
          task: input.commandText,
          ...(hookListenerIdentityFile ? { identityFile: hookListenerIdentityFile } : {}),
          rulesInSystem,
        });
        // 목록이 빈 턴에도 규약은 시스템 프롬프트에 서 있다 — 줄을 세워 둬야 표에서 끌 수 있다.
        if (autoGoalParts.turn || autoGoalParts.system) parts.push({
          id: CONTEXT_SOURCE_IDS.autoGoalSkills,
          text: autoGoalParts.turn + autoGoalParts.system,
          defaultEnabled: true,
        });
      } catch (e) {
        // 절차 목록을 못 실었다고 명령이 멈추면 안 된다 — 다음 턴이 다시 시도한다.
        logger.warn('[auto-goal] prompt block failed', e as Error);
      }
    }

    // §5.11 — 훅으로 붙은 외부 세션의 주입 통로. 글자 수로 재는 블록이 아니라 경로 스위치라 0자여도 켜져 있는 것이 맞다(내용은 위 플러그인 줄들).
    //   우리가 띄운 세션(custom)에는 해당이 없으므로 줄 자체를 세우지 않는다.
    if (!custom) {
      parts.push({ id: CONTEXT_SOURCE_IDS.hookEnforcement, text: '', defaultEnabled: true });
    }

    return {
      parts, projectRoot, goalParts, specSystemRules, rulesInSystem, autoGoalParts, previewControlParts,
      ...(recoveryMarker ? { recoveryMarker } : {}),
      ...(ledgerMarker ? { ledgerMarker } : {}),
      ...(freshBriefSubAgentId ? { freshBriefSubAgentId } : {}),
    };
  }

  return { isTaskEdgeViable, computeDelegationStripDecision, assembleContextParts };
}
