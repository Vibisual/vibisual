/** 에이전트 설정 읽기와 저장(§4 설정 3층). */
import type { Express } from 'express';
import { normalizeRecentUseRingCount } from '@vibisual/shared';
import { CONTI_AGENT_RULES, RULES_HISTORY_MAX } from '@vibisual/shared';
import type { AgentConfig, RulesHistoryEntry } from '@vibisual/shared';
import { resolveAgentDefaults } from '@vibisual/shared';
import { CMD_CLI_KINDS } from '@vibisual/shared';
import type { CmdCliKind, AgentDefinition } from '@vibisual/shared';
import {
  findMcpPreset,
  normalizeAgentProvider,
  normalizeAgentMemoryScope,
  normalizeSubagentDepth,
  normalizeBashTimeoutMs,
  normalizePluginDirs,
  AVAILABLE_SETTING_SOURCES,
} from '@vibisual/shared';
import {
  applyIngressPermissionGuard,
  LOOPBACK_INGRESS_HEADER,
  LOOPBACK_INGRESS_VALUE,
  EXTERNAL_INGRESS_VALUE,
  EXTERNAL_BLOCKED_ERROR,
  EXTERNAL_BLOCKED_HEADER,
} from '@vibisual/shared';
import { broadcast } from '../broadcastBus.js';
import { graphManager } from '../services/projectGraphManager.js';
import { userDefaultsService } from '../services/userDefaultsService.js';
import { externalAgentConfigChanges, isExternalIngress } from '../services/externalIngress.js';
import { readAgentAutoCompact } from '@vibisual/shared';
import { prepareLocalModelSelection } from '../services/localModelConfig.js';
import { normalizeCmdProvider } from '../services/cmdLaunchEnv.js';
import { createEmptyConti } from '../services/contiManager.js';
import { logger } from '../logger.js';
import type { RouteContext } from './routeContext.js';

type AgentConfigRoutesDeps = Pick<RouteContext, 'broadcastSnapshot' | 'saveCheckpoint'>;

export function registerAgentConfigRoutes(app: Express, { broadcastSnapshot, saveCheckpoint }: AgentConfigRoutesDeps): void {
  /** GET /api/agent-config/:agentId — 에이전트 설정 조회 */
  app.get('/api/agent-config/:agentId', (req, res) => {
    try {
      const config = graphManager.getAgentConfig(req.params.agentId);
      res.json({ ok: true, config: config ?? null });
    } catch (err) {
      logger.error('GET /api/agent-config failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });

  /** PUT /api/agent-config/:agentId — 에이전트 설정 저장 */
  app.put('/api/agent-config/:agentId', (req, res) => {
    try {
      const { agentId } = req.params;
      const body = req.body as Partial<AgentConfig>;
      if (!body || typeof body !== 'object') {
        res.status(400).json({ error: 'config body required' });
        return;
      }
      // §4 (설정 3층) — 빠진 칸의 기준선은 상수가 아니라 그 에이전트의 지금 값(없으면 설정 창 기본값)이다.
      //   상수(`'sonnet'`·`'default'`·`[]`)로 메우면 일부만 보내는 경로(루프백 빌더)가 저장할 때 모델이 조용히 강등되고 도구가 빈다.
      const base = graphManager.getAgentConfig(agentId) ?? resolveAgentDefaults(userDefaultsService.get());
      // Bash 를 자동으로 넣지 않는다 — 도구 구성은 사용자 몫. Bash 를 빼면 dispatch curl 경로가 동작하지 않을 수 있다.
      const tools = Array.isArray(body.tools) ? body.tools.filter((t): t is string => typeof t === 'string') : [...base.tools];
      // §5.3 #28 (K) — 이전 config(rules diff + customMode 전이 감지용).
      const prev = graphManager.getAgentConfig(agentId);
      const prevRules = typeof prev?.rules === 'string' ? prev.rules : '';
      const prevHistory: RulesHistoryEntry[] = Array.isArray(prev?.rulesHistory) ? [...prev.rulesHistory] : [];
      const prevCustomMode = prev?.customMode;
      const incomingCustomMode =
        body.customMode === 'conti' || body.customMode === 'review' || body.customMode === 'debug'
          ? body.customMode
          : undefined;
      const userRules = typeof body.rules === 'string' ? body.rules : '';

      // §5.3 #28 (K) — 콘티모드 전이 자동 룰.
      // (i) → 'conti' 진입: rules 를 CONTI_AGENT_RULES 로 덮어쓴다.
      // (ii) 'conti' → 그 외: rules 를 비운다(자동 복원 ❌, 사용자가 히스토리에서 직접).
      // (iii) 그 외: 입력 그대로.
      let nextRules = userRules;
      let autoLabel: 'auto:conti-on' | 'auto:conti-off' | null = null;
      if (incomingCustomMode === 'conti' && prevCustomMode !== 'conti') {
        nextRules = CONTI_AGENT_RULES;
        autoLabel = 'auto:conti-on';
      } else if (prevCustomMode === 'conti' && incomingCustomMode !== 'conti') {
        nextRules = '';
        autoLabel = 'auto:conti-off';
      }

      // §5.3 #28 (K) — rules 가 실제로 바뀌었고 prev 가 비어있지 않을 때만 history push(빈→빈·동일 본문은 노이즈). 라벨: 자동 전이면 auto:*, 아니면 manual.
      const nextHistory: RulesHistoryEntry[] = [...prevHistory];
      if (prevRules !== nextRules && prevRules !== '') {
        nextHistory.push({
          ts: Date.now(),
          rules: prevRules,
          label: autoLabel ?? 'manual',
        });
        // FIFO drop
        while (nextHistory.length > RULES_HISTORY_MAX) nextHistory.shift();
      }

      /*
       * §5.3 #12-1 — 권한 축은 사용자만 올린다.
       * 이 창구는 §3.7 빌더 경로라 loopback 토큰만 있으면 닿는데, 그 토큰은 우리가 스폰한 에이전트의 env·프롬프트에 실려 나간다 — 토큰 보유가 사용자 의사가 아니다.
       * 표식은 desktop main 리스너가 재디스패치 직전에 덮어써 심는다(클라가 보낸 같은 이름의 헤더는 믿지 않는다). 판정은 shared 순수 함수 한 곳.
       */
      const fromLoopback = req.get(LOOPBACK_INGRESS_HEADER) === LOOPBACK_INGRESS_VALUE;
      const guarded = applyIngressPermissionGuard(
        {
          permissionMode: typeof body.permissionMode === 'string' ? body.permissionMode : base.permissionMode,
          tools,
          disallowedTools: Array.isArray(body.disallowedTools)
            ? body.disallowedTools.filter((t): t is string => typeof t === 'string')
            : undefined,
          // §5.3 #12-1-A — 도구별 확인 목록. `disallowedTools` 와 같은 규약(창은 항상 전량을 보낸다).
          askTools: Array.isArray(body.askTools)
            ? body.askTools.filter((t): t is string => typeof t === 'string')
            : undefined,
        },
        prev
          ? {
              permissionMode: prev.permissionMode,
              tools: [...prev.tools],
              disallowedTools: prev.disallowedTools,
              askTools: prev.askTools,
            }
          : undefined,
        fromLoopback,
      );
      // 막은 것은 조용히 넘기지 않는다 — 아무 기록이 없으면 "왜 안 먹었나"를 되짚을 수 없다.
      if (guarded.frozen.length > 0) {
        logger.warn(
          `agent-config(${agentId}): loopback ingress tried to change ${guarded.frozen.join(', ')} — kept previous values (§5.3 #12-1)`,
        );
      }
      if (guarded.downgraded) {
        logger.warn(
          `agent-config(${agentId}): loopback ingress asked for bypassPermissions — stored acceptEdits instead (§5.3 #12-1)`,
        );
      }

      const config: AgentConfig = {
        model: typeof body.model === 'string' ? body.model : base.model,
        tools: guarded.tools,
        permissionMode: guarded.permissionMode,
        skills: Array.isArray(body.skills) ? body.skills.filter((s): s is string => typeof s === 'string') : [...base.skills],
        color: typeof body.color === 'string' ? body.color : undefined,
        maxTurns: typeof body.maxTurns === 'number' ? body.maxTurns : undefined,
        isolation: typeof body.isolation === 'string' ? body.isolation : undefined,
        effort: typeof body.effort === 'string' ? body.effort : undefined,
        disallowedTools: guarded.disallowedTools,
        /*
         * §5.3 #12-1-A — 도구별 확인 목록. **여기 없으면 저장할 때마다 사라진다.**
         * 이 핸들러는 `AgentConfig` 한 벌을 새로 짓고 `setAgentConfig` 는 병합 없이 통째로 갈아치운다 — 빠지면 매 저장마다 비워져 `shouldAskForTool` 이 늘 false 다. `PUT → GET` 왕복 회귀가 지킨다.
         */
        askTools: guarded.askTools,
        memory: normalizeAgentMemoryScope(body.memory),
        // §5.3 — 서브에이전트 중첩 깊이. 범위를 벗어난 값은 저장하지 않는다(CLI 기본 3층 유지).
        subagentDepth: normalizeSubagentDepth(body.subagentDepth),
        // §4 (설정 3층) — 빈 규칙을 `undefined` 로 접으면 **위층이 깔아 둔 규칙을 이 버블에서
        //   지울 수 없다**(저장분에 키가 없으면 읽는 순간 위층이 도로 얹힌다). 빈 문자열은
        //   기본값과 대조돼 필요할 때만 남는다.
        rules: nextRules,
        rulesHistory: nextHistory.length > 0 ? nextHistory : undefined,
        // §5.3 #12-1 — 권한 축은 permissionMode 하나다.
        // §5.3 #12-1 — 60초 무응답 fallback 정책. 미설정(undefined)은 allow.
        permissionTimeoutPolicy: body.permissionTimeoutPolicy === 'deny' ? 'deny'
          : body.permissionTimeoutPolicy === 'allow' ? 'allow' : undefined,
        // §5.3 #28 — Custom Mode (conti/review/debug). 그 외는 undefined.
        customMode: incomingCustomMode,
        // §4 — 1M 컨텍스트 토글, 기본 1M. '200k' = 명시적 opt-out · '1m' = 명시적 opt-in(undefined 와 같은 동작) · 그 외 = undefined(기본 1M).
        contextWindow: body.contextWindow === '200k' ? '200k' : body.contextWindow === '1m' ? '1m' : undefined,
        // §4 — 프리셋 트레이스 메타. 값 검증은 클라 몫(자유 문자열).
        presetId: typeof body.presetId === 'string' && body.presetId.trim() ? body.presetId.trim() : undefined,
        /*
         * §4 — 모델 풀ID 핀. **여기 없으면 저장할 때마다 사라진다**(`askTools` 와 같은 이유 — 다음 저장 한 번에 alias 로 되돌아간다).
         * `''` 는 alias=latest 라 빈 문자열을 그대로 받아야 위층의 핀을 이 버블에서 풀 수 있다.
         */
        modelVersion: typeof body.modelVersion === 'string' ? body.modelVersion.trim() : undefined,
        // §4 — executionMode 는 에이전트 정체성(CMD vs 헤드리스)이라 AgentConfigPopup 이 보내지 않는다.
        //   PUT 이 config 를 새로 지으므로 body 에 명시값이 없으면 이전 값을 유지한다 — 안 하면 설정 저장 때 CMD→커스텀으로 되돌아간다.
        executionMode:
          body.executionMode === 'interactive-terminal' || body.executionMode === 'headless'
            ? body.executionMode
            : prev?.executionMode,
        // §5.19 (B) — provider(All Model 의 정체)는 executionMode 와 같은 규약이다: **body 에 없으면
        //   이전 값을 유지**한다. 이 축을 모르는 창(에이전트 설정 팝업)이 저장하는 순간 provider 가
        //   지워지면 All Model 버블이 조용히 클로드 버블로 되돌아간다. 모델을 새로 매는 것도 이 통로다.
        provider: fromLoopback ? prev?.provider : prepareLocalModelSelection(prev?.provider, normalizeAgentProvider(body.provider) ?? prev?.provider),
        // §4 (CMD ⑭) — Codex CMD 의 코덱스 칸. `provider` 와 같은 규약(없으면 이전 값 유지, 루프백은 못 바꾼다)이고 코덱스 값만 받는다.
        cmdProvider: fromLoopback ? prev?.cmdProvider : normalizeCmdProvider(body.cmdProvider) ?? prev?.cmdProvider,
        // §4 (CMD 터미널 업그레이드 ⑧) — CMD 버블이 띄울 CLI. `executionMode`·`provider` 와 **같은
        //   규약**이다: body 에 유효값이 오면 그걸, 없으면 이전 값을 유지한다. 이 축을 모르는 창이
        //   저장하는 순간 고른 CLI 가 조용히 claude 로 되돌아가는 것을 막는다.
        cliKind: CMD_CLI_KINDS.some((k) => k.value === body.cliKind) ? (body.cliKind as CmdCliKind) : prev?.cliKind,
        // §4 — API 비용 상한(달러). 0 = 무제한 — 위층이 건 상한을 이 버블에서 푸는 표기라 그대로 받는다(음수만 버린다).
        maxBudgetUsd: typeof body.maxBudgetUsd === 'number' && body.maxBudgetUsd >= 0 ? body.maxBudgetUsd : undefined,
        // §5.5 #17-20 ⑥ — MCP 디버그 도구 선택. 알 수 없는 id 는 걸러 스폰 인자 조립(`prepareMcpConfig`)이 옛 설정에 흔들리지 않게 한다.
        //   `executionMode` 와 같은 이유로 body 에 없으면 이전 값을 유지한다 — 이 필드를 모르는 창이 저장해도 켜 둔 도구가 꺼지지 않게.
        mcpServers: Array.isArray(body.mcpServers)
          ? body.mcpServers.filter((id): id is string => typeof id === 'string' && !!findMcpPreset(id))
          : prev?.mcpServers,
        /*
         * §4 (설정 3층) — 설치된 CLI 가 받는 옵션들. 검증은 여기서 좁게, 인자 조립은 `buildConfigArgs` 한 곳.
         * ⚠ "안 보냈다"와 "비워서 보냈다"를 가른다 — 빈 값을 `undefined` 로 접으면 `sparsifyAgentConfig` 의 위층 대조에 오르지 못해, 읽는 순간 위층이 도로 얹힌다("껐는데 프로젝트 설정을 따라간다").
         * 키가 있으면 그 값을(빈 값 포함) 그대로, 없을 때만 undefined — 일부만 보내는 경로(루프백 빌더)는 위층을 따른다.
         */
        fallbackModel: typeof body.fallbackModel === 'string' ? body.fallbackModel.trim() : undefined,
        // §4 (CLI 사양 추종) (6) — 에이전트가 스스로 압축을 부르는 스위치. 압축 시점은 CLI 가 정하고 우리 칸은 없다.
        agentCanCompact: typeof body.agentCanCompact === 'boolean' ? body.agentCanCompact : undefined,
        excludeDynamicSystemPromptSections: typeof body.excludeDynamicSystemPromptSections === 'boolean' ? body.excludeDynamicSystemPromptSections : undefined,
        settingSources: Array.isArray(body.settingSources)
          ? body.settingSources.filter((s): s is string => typeof s === 'string' && AVAILABLE_SETTING_SOURCES.includes(s))
          : undefined,
        safeMode: typeof body.safeMode === 'boolean' ? body.safeMode : undefined,
        // §4 (Fast 모드) — settings 키로만 켜지는 축(플래그 아님). 모델 지원 여부는 저장이 아니라
        //   스폰부(`wantsFastMode`)가 판정한다 — 사용자가 모델을 Opus 로 되돌리면 값이 그대로 살아난다.
        fastMode: typeof body.fastMode === 'boolean' ? body.fastMode : undefined,
        // §4 (Thinking on/off) — 사고도 settings 키로만 꺼지는 축이며 **기본이 켬**이다. 위층이
        //   꺼 둔 것을 이 버블에서 켜려면 명시 `true` 가 저장돼야 하므로 둘 다 받는다.
        thinking: typeof body.thinking === 'boolean' ? body.thinking : undefined,
        // §4 (스트림 3종) — ①은 기본 켬, ②③은 기본 끔. 방향은 달라도 규약은 하나다.
        forwardSubagentText: typeof body.forwardSubagentText === 'boolean' ? body.forwardSubagentText : undefined,
        replayUserMessages: typeof body.replayUserMessages === 'boolean' ? body.replayUserMessages : undefined,
        promptSuggestions: typeof body.promptSuggestions === 'boolean' ? body.promptSuggestions : undefined,
        /*
         * §4 (CLI 사양 추종) — 훅 생명주기를 스트림에 끼운다(`--include-hook-events`).
         * **여기 없으면 저장할 때마다 사라진다** — `subAgentManager` 가 읽어 플래그를 붙이는 축이다.
         */
        includeHookEvents: typeof body.includeHookEvents === 'boolean' ? body.includeHookEvents : undefined,
        // §4 (CLI 사양 추종) — Bash 타임아웃(ms). 0/범위 밖은 미설정이고, 그 0 이 위층의
        //   타임아웃을 이 버블에서 푸는 표기라 키가 오면 그대로 받는다.
        bashDefaultTimeoutMs: body.bashDefaultTimeoutMs === undefined ? undefined : (normalizeBashTimeoutMs(body.bashDefaultTimeoutMs) ?? 0),
        bashMaxTimeoutMs: body.bashMaxTimeoutMs === undefined ? undefined : (normalizeBashTimeoutMs(body.bashMaxTimeoutMs) ?? 0),
        /*
         * §5.3 #9-1 (J·K·M) — 이 에이전트만의 토큰 절약. 숫자 축은 0 이 "전역을 따른다"라 그대로 저장한다.
         * 범위 클램프는 `buildTokenSaverEnv` 가 env 를 만들 때 한 곳에서 건다 — 두 곳에 두면 한쪽만 고쳐져 어긋난다.
         */
        bashMaxOutputChars: typeof body.bashMaxOutputChars === 'number' ? Math.max(0, Math.floor(body.bashMaxOutputChars)) : undefined,
        mcpMaxOutputTokens: typeof body.mcpMaxOutputTokens === 'number' ? Math.max(0, Math.floor(body.mcpMaxOutputTokens)) : undefined,
        maxOutputTokens: typeof body.maxOutputTokens === 'number' ? Math.max(0, Math.floor(body.maxOutputTokens)) : undefined,
        maxThinkingTokens: typeof body.maxThinkingTokens === 'number' ? Math.max(0, Math.floor(body.maxThinkingTokens)) : undefined,
        disableNonEssentialModelCalls: typeof body.disableNonEssentialModelCalls === 'boolean' ? body.disableNonEssentialModelCalls : undefined,
        // §5.26 (P) 세 값 — 키가 없으면 이전 값 유지(이 축을 모르는 창이 저장해도 안 사라지게), `null` 이면 전역 따름으로 푼다.
        sessionRollover: typeof body.sessionRollover === 'boolean'
          ? body.sessionRollover
          : ('sessionRollover' in body ? undefined : prev?.sessionRollover),
        // §4 상태바 자동 압축 칸 (B)② — 같은 규칙: 키가 없으면 유지, `null` 이면 공통을 따른다.
        autoCompactOwn: 'autoCompactOwn' in body ? readAgentAutoCompact(body.autoCompactOwn) : prev?.autoCompactOwn,
        // §5.1 #3-5 — 최근 사용 링 개수(0 = 끔). 캔버스 표시 축이라 스폰 인자에는 안 닿는다.
        recentUseRings: typeof body.recentUseRings === 'number' ? normalizeRecentUseRingCount(body.recentUseRings) : undefined,
        betas: Array.isArray(body.betas)
          ? body.betas.filter((b): b is string => typeof b === 'string' && b.trim().length > 0).map((b) => b.trim())
          : undefined,
        /*
         * §4 (CLI 사양 추종) — 세션 한정 서브에이전트 정의(`--agents`)와 플러그인 폴더(`--plugin-dir`). 둘 다 여기 없으면 저장할 때마다 사라진다.
         * 필수 칸이 빈 정의는 서버에서도 접는다 — 반쯤 채운 채 나가면 CLI 가 인자 파싱에서 거부해 에이전트가 통째로 못 뜬다.
         */
        agentDefinitions: Array.isArray(body.agentDefinitions)
          ? (body.agentDefinitions as AgentDefinition[]).filter(
              (d) => !!d && typeof d.name === 'string' && d.name.trim() !== ''
                && typeof d.description === 'string' && d.description.trim() !== ''
                && typeof d.prompt === 'string' && d.prompt.trim() !== '',
            )
          : undefined,
        pluginDirs: Array.isArray(body.pluginDirs)
          ? normalizePluginDirs(body.pluginDirs.filter((d): d is string => typeof d === 'string'))
          : undefined,
      };
      // §5.3 #28 — Custom Mode 는 커스텀 에이전트(customCreated=true)에만 켤 수 있다. Hook 에이전트는 사용자가 만든 게 아니라 모드를 붙이지 않는다.
      if (config.customMode) {
        if (!graphManager.findSnapshotAgent(agentId)?.customCreated) {
          res.status(400).json({ error: 'customMode is only allowed on custom-created agents' });
          return;
        }
      }
      // §4 「집 밖 접속의 경계」 (C) — 일부만 저장하지 않고 통째로 거절한다. 저장된 줄 알았는데 권한만 그대로인 것보다 낫다.
      const guardedChanges = isExternalIngress(req) ? externalAgentConfigChanges(base, config) : [];
      if (guardedChanges.length > 0) {
        res.set(EXTERNAL_BLOCKED_HEADER, EXTERNAL_INGRESS_VALUE);
        res.status(403).json({ ok: false, error: EXTERNAL_BLOCKED_ERROR, fields: guardedChanges });
        return;
      }
      graphManager.setAgentConfig(agentId, config);
      // §5.3 #28 — customMode='conti' 최초 활성화 때 빈 conti 1건 자동 생성(LLM 호출 ❌).
      if (config.customMode === 'conti') {
        const existing = graphManager.getContisByAgent(agentId);
        if (existing.length === 0) {
          const empty = createEmptyConti(agentId);
          graphManager.addConti(empty);
          broadcast({ type: 'conti_generated', timestamp: Date.now(), payload: { contiId: empty.id, agentId } });
        }
      }
      broadcastSnapshot();
      saveCheckpoint();
      res.json({ ok: true, config: graphManager.getAgentConfig(agentId) });
    } catch (err) {
      logger.error('PUT /api/agent-config failed', err);
      res.status(500).json({ error: 'Internal server error' });
    }
  });
}
