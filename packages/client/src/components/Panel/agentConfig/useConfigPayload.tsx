import { useState, useCallback, useMemo } from 'react';
import { type CmdCliKind } from '@vibisual/shared';
import type { AgentAutoCompact, AgentConfig, AgentDefinition, AgentProvider } from '@vibisual/shared';
import {
  readAgentAutoCompact,
  normalizeAgentMemoryScope,
  normalizeSubagentDepth,
  canPromptForPermission,
  canCodexPromptForPermission,
  normalizeBashTimeoutMs,
  BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT,
  BASH_MAX_TIMEOUT_MS_CLI_DEFAULT,
  SUBAGENT_DEPTH_CLI_DEFAULT,
  AGENT_MAX_TURNS_UI_FALLBACK,
  resolveAgentDefaults,
  diffAgentConfigFromDefaults,
  type AgentConfigComparedField,
} from '@vibisual/shared';
import { applyLocalProviderDraft } from '../localProviderPayload.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { normalizeRecentUseRingCount } from '@vibisual/shared';
import { clientPathPlatform } from '../../../utils/platform.js';
import { autoCompactWindowLabel } from '../../IDE/autoCompactView.js';
import { agentRolloverValueOf, type AgentRolloverChoice } from '../agentRolloverChoice.js';
import { DiffMark, bashSecToMs } from './agentConfigParts.js';
import type { UserDefaults, CodexToolDecision } from '@vibisual/shared';
import type { Dispatch, SetStateAction } from 'react';
import type { TFunction } from 'i18next';

interface ConfigPayloadDeps {
  readonly agentId: string;
  readonly provider: AgentProvider | undefined;
  readonly localContext: string;
  readonly localTemperature: string;
  readonly retryToolSupport: boolean;
  readonly model: string;
  readonly tools: string[];
  readonly permissionMode: string;
  readonly skills: string[];
  readonly color: string;
  readonly maxTurns: number;
  readonly recentUseRings: number;
  readonly maxBudgetUsd: number;
  readonly isolation: string;
  readonly memory: string;
  readonly subagentDepth: number;
  readonly effortEnabled: boolean;
  readonly effort: string;
  readonly disallowedTools: string[];
  readonly askTools: string[];
  readonly rules: string;
  readonly permissionTimeoutPolicy: "allow" | "deny";
  readonly customMode: "conti" | "review" | "debug" | "none";
  readonly isOpus: boolean;
  readonly contextWindow: "1m" | "200k" | undefined;
  readonly presetId: string | undefined;
  readonly modelVersion: string | undefined;
  readonly cliKind: CmdCliKind | undefined;
  readonly base: AgentConfig;
  readonly mcpServers: string[] | undefined;
  readonly fallbackModel: string;
  readonly excludeDynamicSections: boolean;
  readonly settingSources: string[];
  readonly safeMode: boolean;
  readonly agentCanCompact: boolean;
  readonly autoCompactOwn: AgentAutoCompact | undefined;
  readonly fastMode: boolean;
  readonly fastModeSupported: boolean;
  readonly thinking: boolean;
  readonly forwardSubagentText: boolean;
  readonly replayUserMessages: boolean;
  readonly promptSuggestions: boolean;
  readonly includeHookEvents: boolean;
  readonly agentDefinitions: AgentDefinition[];
  readonly pluginDirs: string;
  readonly betas: string;
  readonly bashDefaultTimeoutSec: number;
  readonly bashMaxTimeoutSec: number;
  readonly bashMaxOutputChars: number;
  readonly mcpMaxOutputTokens: number;
  readonly maxOutputTokens: number;
  readonly maxThinkingTokens: number;
  readonly disableNonEssentialModelCalls: boolean;
  readonly sessionRolloverChoice: AgentRolloverChoice;
  readonly isLocal: boolean;
  readonly isCodex: boolean;
  readonly isCodexCmd: boolean;
  readonly buildCodexProvider: () => AgentProvider | undefined;
  readonly userDefaults: UserDefaults | null;
  readonly projectPath: string | null;
  readonly setAgentCanCompact: Dispatch<SetStateAction<boolean>>;
  readonly codexTools: Partial<Record<"agents" | "read" | "shell" | "edit" | "mcp" | "web" | "image" | "computer", CodexToolDecision>>;
  readonly isProviderAgent: boolean;
  readonly isCmdAgent: boolean;
  readonly isShellOnly: boolean;
  readonly t: TFunction<"translation", undefined>;
}

/** 폼 값을 저장할 설정으로 묶고, 기본값과 달라진 칸을 센다. */
export function useConfigPayload({
  agentId, provider, localContext, localTemperature, retryToolSupport, model, tools, permissionMode, skills, color,
  maxTurns, recentUseRings, maxBudgetUsd, isolation, memory, subagentDepth, effortEnabled, effort, disallowedTools,
  askTools, rules, permissionTimeoutPolicy, customMode, isOpus, contextWindow, presetId, modelVersion, cliKind, base,
  mcpServers, fallbackModel, excludeDynamicSections, settingSources, safeMode, agentCanCompact, autoCompactOwn, fastMode,
  fastModeSupported, thinking, forwardSubagentText, replayUserMessages, promptSuggestions, includeHookEvents,
  agentDefinitions, pluginDirs, betas, bashDefaultTimeoutSec, bashMaxTimeoutSec, bashMaxOutputChars, mcpMaxOutputTokens,
  maxOutputTokens, maxThinkingTokens, disableNonEssentialModelCalls, sessionRolloverChoice, isLocal, isCodex, isCodexCmd,
  buildCodexProvider, userDefaults, projectPath, setAgentCanCompact, codexTools, isProviderAgent, isCmdAgent, isShellOnly,
  t,
}: ConfigPayloadDeps) {
  /** §5.19 (G) — 저장할 `provider`: 지금 스토어 값을 바닥에 깔고 이 창이 만진 칸만 얹는다(연 시점 사본이면 왕복 수치가 뒤로 간다). */
  const buildLocalProvider = useCallback((): AgentProvider | undefined => {
    const live = useGraphStore.getState().agentConfigs[agentId]?.provider ?? provider;
    if (!live) return undefined;
    // 굳히는 규칙(클램프 · 빈 칸 = 엔진 기본값 · 판정 되돌리기 · 라이브 값 보존)은 순수 함수 한 곳에
    //   있고 `localProviderPayload.test.ts` 가 지킨다.
    return applyLocalProviderDraft(live, {
      contextDraft: localContext,
      temperatureDraft: localTemperature,
      retryToolSupport,
    });
  }, [agentId, provider, localContext, localTemperature, retryToolSupport]);

  const buildPayload = useCallback((): AgentConfig => ({
    model, tools, permissionMode, skills, color,
    // §4 (설정 3층) — 미설정을 `undefined` 로 담지 않는다. `JSON.stringify` 가 키를 버려 `sparsifyAgentConfig` 비교에 못 오르면 위층이 켠 축을 여기서 끌 수 없다.
    // 그 축의 미설정 표기(0 · '' · [] · false · 'none' · 'default' · 'allow')를 명시로 보낸다 — 기본값과 같고 이번에 안 바꾼 칸이면 서버가 버린다.
    maxTurns: maxTurns > 0 ? maxTurns : 0,
    // §5.1 #3-5 — 0 은 끔이라 그대로 보낸다(기본 개수와 같고 안 바꿨으면 서버가 버린다).
    recentUseRings,
    // §4 — 0 = 무제한. 위층 상한을 되돌리려면 0 이 건너가야 한다.
    maxBudgetUsd: maxBudgetUsd > 0 ? maxBudgetUsd : 0,
    isolation,
    // §5.3 — 'default'(미지정)는 저장하지 않는다. 깊이 0 = 미지정이라 undefined.
    memory: normalizeAgentMemoryScope(memory),
    subagentDepth: normalizeSubagentDepth(subagentDepth),
    // 'default' = 오버라이드 없음. 드롭다운이 그 뜻으로 고르는 값이라 그대로 실어 보낸다.
    effort: effortEnabled ? effort : undefined,
    // §5.3 #12-1-A — 빈 목록도 그대로 보낸다. "전부 지웠다"와 "안 골랐다"는 같은 뜻이지만,
    //   위층이 채워 둔 목록을 비우려면 그 빈 목록이 비교에 올라야 한다.
    disallowedTools,
    askTools,
    rules: rules.trim(),
    // §5.3 #12-1 — 'allow' 가 기본. 위층이 'deny' 면 여기서 되돌릴 길이 있어야 한다.
    permissionTimeoutPolicy,
    // §5.3 #28 — 설정 창에 칸이 없어 되돌릴 위층 값이 없으므로 'none' 은 undefined 로 접는다.
    customMode: customMode === 'none' ? undefined : customMode,
    // §4 — 1M 기본 ON. Opus 면 '200k'(opt-out) 또는 '1m' 을 명시로 보낸다 — '1m' 은 위층의 '200k' 를 되돌리는 유일한 표기다. 그 외 모델은 undefined.
    contextWindow: isOpus ? (contextWindow === '200k' ? '200k' : '1m') : undefined,
    presetId,
    // §4 — '' = alias=latest. 위층의 핀을 되돌리려면 빈 문자열이 건너가야 한다.
    modelVersion: modelVersion ?? '',
    // §4 (CMD ⑧) — 고른 CLI. 고른 적 없는 기본('claude')은 보내지 않되, 다른 CLI 에서 되돌릴 때는 명시로 보낸다 — 서버는 빈 칸을 "이전 값 유지"로 읽는다.
    cliKind: cliKind && (cliKind !== 'claude' || base.cliKind) ? cliKind : undefined,
    // §5.5 #17-20 ⑥ — PUT 은 config 전량을 재구축하므로 이 창이 모르는 `mcpServers` 도 실어야 한다(빠지면 저장 때 조용히 꺼진다).
    mcpServers: mcpServers && mcpServers.length > 0 ? mcpServers : undefined,
    // §4 (CLI 사양 추종) — 미설정은 빈 값으로 보낸다(플래그는 스폰부가 정한다) — "이 버블은 안 쓴다"가 위층에 닿아야 한다.
    fallbackModel: fallbackModel.trim(),
    excludeDynamicSystemPromptSections: excludeDynamicSections,
    settingSources,
    safeMode,
    agentCanCompact,
    autoCompactOwn,
    // §4 — Fast 는 지원 모델일 때만. 값이 남으면 그 모델로 돌아갔을 때 켠 적 없는 Fast 가 살아난다.
    fastMode: fastMode && fastModeSupported,
    // §4 — Thinking 은 켬이 기본이라 위층이 끈 것을 켜려면 명시 `true` 가 건너가야 한다.
    thinking,
    // §4 (스트림 3종) — ①도 켬이 기본. 나머지 둘은 끔이 기본이고, 규약은 같다.
    forwardSubagentText,
    replayUserMessages,
    promptSuggestions,
    includeHookEvents,
    // §4 (CLI 사양 추종) — 필수 칸이 빈 정의는 저장하지 않는다. 반쯤 채운 채로 나가면 CLI 가
    //   인자 파싱에서 거부해 **그 에이전트가 통째로 못 뜬다**(서버도 같은 규칙으로 한 번 더 접는다).
    agentDefinitions: (() => {
      const kept = agentDefinitions.filter(
        (d) => d.name.trim() !== '' && d.description.trim() !== '' && d.prompt.trim() !== '',
      );
      return kept;
    })(),
    pluginDirs: (() => {
      return pluginDirs.split('\n').map((d) => d.trim()).filter(Boolean);
    })(),
    betas: betas.split(',').map((b) => b.trim()).filter(Boolean),
    // §4 (CLI 사양 추종) — 초 → ms. 0 = 미설정(env 키 자체가 안 붙는다). 위층이 걸어 둔
    //   타임아웃을 이 버블에서 푸는 길이 그 0 이다.
    bashDefaultTimeoutMs: bashSecToMs(bashDefaultTimeoutSec) ?? 0,
    bashMaxTimeoutMs: bashSecToMs(bashMaxTimeoutSec) ?? 0,
    // §5.3 #9-1 — **항상 전부 싣는다.** 부분 페이로드는 서버에서 나머지 축을 기본값으로 강등시킨다.
    bashMaxOutputChars,
    mcpMaxOutputTokens,
    maxOutputTokens,
    maxThinkingTokens,
    disableNonEssentialModelCalls,
    // 따름은 키 없음 — 저장 본문에서는 `withAgentRolloverPayload` 가 `null` 로 바꿔 실어 전역 따름으로 푼다.
    sessionRollover: agentRolloverValueOf(sessionRolloverChoice),
    // §5.19 (G) — 프로바이더는 저장 순간의 스토어 값 위에 만진 칸만 얹는다. 로컬·코덱스가 아니면 안 보낸다(서버가 유지).
    provider: isLocal ? buildLocalProvider() : isCodex && !isCodexCmd ? buildCodexProvider() : undefined,
    // §4 (CMD ⑭) — Codex CMD 의 코덱스 칸. `provider` 에 실으면 버블이 헤드리스 코덱스로 바뀐다.
    cmdProvider: isCodexCmd ? buildCodexProvider() : undefined,
  }), [
    model, tools, permissionMode, permissionTimeoutPolicy, skills, color, maxTurns, recentUseRings, maxBudgetUsd, isolation, effort,
    memory, subagentDepth,
    isOpus, effortEnabled, disallowedTools, askTools, rules, customMode,
    contextWindow, presetId, modelVersion, mcpServers,
    fallbackModel, agentCanCompact, autoCompactOwn, excludeDynamicSections, settingSources, safeMode, fastMode, fastModeSupported, thinking, forwardSubagentText, replayUserMessages, promptSuggestions, includeHookEvents, betas, agentDefinitions, pluginDirs,
    bashDefaultTimeoutSec, bashMaxTimeoutSec,
    bashMaxOutputChars, mcpMaxOutputTokens, maxOutputTokens, maxThinkingTokens, disableNonEssentialModelCalls,
    sessionRolloverChoice,
    isLocal, buildLocalProvider, isCodex, buildCodexProvider, cliKind, base.cliKind, isCodexCmd,
  ]);

  // §4 — 이 창 값이 설정 창 전역 기본과 갈라지는 칸(점 — 표시 전용). 폼이 저장하려는 값으로 재 즉시 붙는다.
  //   저장은 점 칸에 더해 이미 못 박은 칸·이번에 바꾼 칸도 남긴다(서버 `sparsifyAgentConfig` 기준선) — 고른 값이 지금 전역과 같으면 점만 없다.
  const agentDefaults = useMemo(() => resolveAgentDefaults(userDefaults, isCodex ? 'codex' : isLocal ? 'local' : 'claude', projectPath, clientPathPlatform()), [userDefaults, isCodex, isLocal, projectPath]);
  // §4 (CLI 사양 추종) (6) — 자율 압축은 켜는 방향에만 비용 확인. 설정 창과 같은 컴포넌트(두 벌이면 문구가 어긋난다).
  const [selfCompactConfirmOpen, setSelfCompactConfirmOpen] = useState(false);

  const requestAgentCanCompact = (next: boolean): void => {
    if (next && !agentCanCompact) {
      setSelfCompactConfirmOpen(true);
      return;
    }
    setAgentCanCompact(next);
  };

  const confirmSelfCompact = (): void => {
    setAgentCanCompact(true);
    setSelfCompactConfirmOpen(false);
  };
  // 지금 그리지 않는 축은 세지 않는다(점 수와 머리 숫자가 같아야 한다). 60초 무응답 정책은 승인 카드가 뜰 수 있을 때만 — 토글과 점 개수가 같은 판정.
  // Codex CMD 는 승인을 터미널 안에서 묻는다 — 앱의 승인 카드·60초 정책이 걸릴 자리가 없다.
  const timeoutPolicyVisible = isCodexCmd ? false : isCodex
    ? canCodexPromptForPermission(permissionMode) || (permissionMode !== 'dontAsk' && Object.values(codexTools).includes('ask'))
    : canPromptForPermission(permissionMode, askTools);
  const hiddenDiffFields = useMemo(() => {
    const hidden: string[] = [];
    if (isProviderAgent) {
      hidden.push(
        'model', 'modelVersion', 'contextWindow', 'fastMode', 'customMode', 'tools', 'disallowedTools', 'askTools',
        'maxTurns', 'isolation', 'effort', 'memory', 'subagentDepth', 'maxBudgetUsd', 'thinking', 'fallbackModel',
        'agentCanCompact', 'autoCompactOwn', 'settingSources',
        'excludeDynamicSystemPromptSections', 'safeMode', 'forwardSubagentText', 'replayUserMessages',
        'promptSuggestions', 'includeHookEvents', 'betas', 'agentDefinitions', 'pluginDirs',
        'bashDefaultTimeoutMs', 'bashMaxTimeoutMs', 'skills',
        'bashMaxOutputChars', 'mcpMaxOutputTokens', 'maxOutputTokens', 'maxThinkingTokens',
        'disableNonEssentialModelCalls', 'sessionRollover',
      );
    }
    // 교대는 우리가 띄운 헤드리스 클로드에만 선다(§5.26 (P) 조건 2) — CMD 에는 칸이 없다.
    else if (isCmdAgent) hidden.push('sessionRollover');
    if (isShellOnly) hidden.push('model', 'modelVersion', 'contextWindow', 'fastMode', 'autoCompactOwn');
    if (!timeoutPolicyVisible) hidden.push('permissionTimeoutPolicy');
    return hidden;
  }, [isProviderAgent, isCmdAgent, isShellOnly, timeoutPolicyVisible]);
  const diffFields = useMemo(
    () => diffAgentConfigFromDefaults(buildPayload(), agentDefaults, { skip: hiddenDiffFields }),
    [buildPayload, agentDefaults, hiddenDiffFields],
  );
  const diffSet = useMemo(() => new Set<string>(diffFields), [diffFields]);
  /** 요약이 부르는 이름 — 각 칸의 라벨을 그대로 쓴다(창과 다른 이름을 지어내면 찾아갈 수 없다). */
  const DIFF_FIELD_LABELS = useMemo((): Record<AgentConfigComparedField, string> => ({
    model: t('panel.agentConfig.model.label'),
    modelVersion: t('panel.agentConfig.modelVersion.label', { defaultValue: 'Version' }),
    contextWindow: t('panel.agentConfig.contextWindow.oneMillion', { defaultValue: '1M context window' }),
    fastMode: t('panel.agentConfig.fastMode.label'),
    permissionMode: t('panel.agentConfig.permissionMode.label'),
    permissionTimeoutPolicy: t('panel.agentConfig.permissionTimeoutPolicy.label', { defaultValue: 'On no response (60s)' }),
    customMode: t('panel.agentConfig.customMode.label', { defaultValue: 'Custom Mode' }),
    rules: t('panel.agentConfig.agentRules'),
    tools: t('panel.agentConfig.tools.label'),
    disallowedTools: t('panel.agentConfig.disallowedTools.label', { defaultValue: 'Disallowed Tools' }),
    askTools: t('panel.agentConfig.askTools.label', { defaultValue: 'Ask before use' }),
    maxTurns: t('panel.agentConfig.maxTurns'),
    isolation: t('panel.agentConfig.isolation.label'),
    effort: t('panel.agentConfig.effort.label'),
    memory: t('panel.agentConfig.memory.label'),
    subagentDepth: t('panel.agentConfig.subagentDepth.label'),
    maxBudgetUsd: t('panel.agentConfig.maxBudgetUsd', { defaultValue: 'Budget ($, 0=Inf)' }),
    thinking: t('panel.agentConfig.thinking.label'),
    fallbackModel: t('panel.agentConfig.fallbackModel.label'),
    agentCanCompact: t('panel.agentConfig.agentCanCompact.label'),
    autoCompactOwn: t('ide.statusBar.autoCompact.label'),
    settingSources: t('panel.agentConfig.settingSources.label'),
    excludeDynamicSystemPromptSections: t('panel.agentConfig.excludeDynamicSections.label'),
    safeMode: t('panel.agentConfig.safeMode.label'),
    forwardSubagentText: t('panel.agentConfig.forwardSubagentText.label'),
    replayUserMessages: t('panel.agentConfig.replayUserMessages.label'),
    promptSuggestions: t('panel.agentConfig.promptSuggestions.label'),
    includeHookEvents: t('panel.agentConfig.includeHookEvents.label'),
    betas: t('panel.agentConfig.betas.label'),
    agentDefinitions: t('panel.agentConfig.agentDefinitions.label'),
    pluginDirs: t('panel.agentConfig.pluginDirs.label'),
    bashDefaultTimeoutMs: t('panel.agentConfig.bashTimeout.defaultLabelSec', { sec: BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT / 1000 }),
    bashMaxTimeoutMs: t('panel.agentConfig.bashTimeout.maxLabelSec', { sec: BASH_MAX_TIMEOUT_MS_CLI_DEFAULT / 1000 }),
    bashMaxOutputChars: t('panel.agentConfig.tokenSaver.bashOutput'),
    mcpMaxOutputTokens: t('panel.agentConfig.tokenSaver.mcpOutput'),
    maxOutputTokens: t('panel.agentConfig.tokenSaver.output'),
    maxThinkingTokens: t('panel.agentConfig.tokenSaver.thinking'),
    disableNonEssentialModelCalls: t('panel.agentConfig.tokenSaver.noExtraCalls'),
    sessionRollover: t('panel.agentConfig.sessionRollover.label'),
    skills: t('panel.agentConfig.defaultSkills'),
    recentUseRings: t('panel.agentConfig.recentUseRings.label'),
  }), [t]);
  /** hover 에 띄울 **기본값 자체**. "다르다"만 알려 주면 무엇으로 되돌려야 할지 알 수 없다. */
  const defaultValueText = useCallback((field: AgentConfigComparedField): string => {
    const raw = (agentDefaults as unknown as Record<string, unknown>)[field];
    const unset = t('panel.agentConfig.diff.unset');
    const on = t('panel.agentConfig.diff.on');
    const off = t('panel.agentConfig.diff.off');
    if (Array.isArray(raw)) {
      if (raw.length === 0) return unset;
      const head = raw.slice(0, 4).join(', ');
      return raw.length > 4 ? head + ' +' + (raw.length - 4) : head;
    }
    switch (field) {
      // 저장분에 값이 없을 때의 **뜻이 축마다 다르다** — 전부 "미설정"이라 적으면 거짓말이 된다.
      case 'contextWindow': return raw === '200k' ? '200k' : '1M';
      case 'permissionTimeoutPolicy': return raw === 'deny' ? 'deny' : 'allow';
      case 'forwardSubagentText':
      case 'thinking': return raw === false ? off : on;
      case 'autoCompactOwn': {
        const own = readAgentAutoCompact(raw);
        if (own === undefined) return t('ide.statusBar.autoCompact.scope.common');
        return own === 'off' ? off : autoCompactWindowLabel(own, 'auto');
      }
      case 'maxTurns': return String(typeof raw === 'number' && raw > 0 ? raw : AGENT_MAX_TURNS_UI_FALLBACK);
      // §5.25 (G-2) — 비어 있으면 CLI 가 쓰는 값을 적는다("미설정"은 무엇이 적용되는지 말하지 않는다).
      case 'bashDefaultTimeoutMs':
      case 'bashMaxTimeoutMs': {
        const ms = normalizeBashTimeoutMs(raw)
          ?? (field === 'bashDefaultTimeoutMs' ? BASH_DEFAULT_TIMEOUT_MS_CLI_DEFAULT : BASH_MAX_TIMEOUT_MS_CLI_DEFAULT);
        return t('ide.stepTrace.sec', { sec: ms / 1000 });
      }
      case 'recentUseRings': {
        const count = normalizeRecentUseRingCount(raw);
        return count === 0 ? off : String(count);
      }
      case 'subagentDepth':
        return t('panel.agentConfig.subagentDepth.layers', { count: normalizeSubagentDepth(raw) ?? SUBAGENT_DEPTH_CLI_DEFAULT });
      case 'rules': {
        const body = typeof raw === 'string' ? raw.trim() : '';
        return body ? t('panel.agentConfig.lines', { count: body.split('\n').length }) : unset;
      }
      default: break;
    }
    if (typeof raw === 'boolean') return raw ? on : off;
    if (typeof raw === 'number') return Number.isFinite(raw) && raw > 0 ? String(raw) : unset;
    const text = typeof raw === 'string' ? raw.trim() : '';
    if (!text) return unset;
    return text.length > 48 ? text.slice(0, 48) + '...' : text;
  }, [agentDefaults, t]);
  /** 다른 칸에만 붙는 점. 같은 칸에는 아무것도 그리지 않는다 — 그게 심플함의 전부다. */
  const diffDot = (field: AgentConfigComparedField): React.JSX.Element | null => (
    diffSet.has(field)
      ? <DiffMark text={t('panel.agentConfig.diff.tipOptions', { value: defaultValueText(field), options: t('panel.options.title') })} />
      : null
  );

  return {
    buildPayload, selfCompactConfirmOpen, setSelfCompactConfirmOpen, requestAgentCanCompact, confirmSelfCompact,
    timeoutPolicyVisible, diffFields, DIFF_FIELD_LABELS, diffDot,
  };
}
