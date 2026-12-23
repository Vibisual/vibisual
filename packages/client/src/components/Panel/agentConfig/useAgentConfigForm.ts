import { useState, useCallback } from 'react';
import type { AgentAutoCompact, AgentConfig, AgentDefinition, AgentProvider } from '@vibisual/shared';
import { readAgentAutoCompact, LOCAL_DEFAULT_CONTEXT_SIZE, isForwardSubagentTextEnabled, isThinkingEnabled, listModelFamilies } from '@vibisual/shared';
import { localContextPlaceholder, localTemperaturePlaceholder, useLocalSampling } from '../../LocalModel/localEffective.js';
import { normalizeRecentUseRingCount } from '@vibisual/shared';
import { useClaudeAutoCompact } from '../../IDE/useClaudeAutoCompact.js';
import { agentRolloverChoiceOf, type AgentRolloverChoice } from '../agentRolloverChoice.js';
import { bashMsToSec } from './agentConfigParts.js';
import type { ModelRegistry } from '@vibisual/shared';
import type { TFunction } from 'i18next';

interface AgentConfigFormDeps {
  readonly base: AgentConfig;
  readonly currentColor: string;
  readonly modelRegistry: ModelRegistry | null;
  readonly isProviderAgent: boolean;
  readonly isShellOnly: boolean;
  readonly view: "model" | "full";
  readonly agentId: string;
  readonly isLocal: boolean;
  readonly provider: AgentProvider | undefined;
  readonly t: TFunction<"translation", undefined>;
}

/** 설정창 폼의 값들 — 저장된 설정을 첫 값으로 읽고, 손댄 값은 저장하기 전까지 여기 있다. */
export function useAgentConfigForm({ base, currentColor, modelRegistry, isProviderAgent, isShellOnly, view, agentId, isLocal, provider, t }: AgentConfigFormDeps) {
  const [model, setModel] = useState(base.model);
  // §4 — 특정 풀ID 핀. undefined = alias=latest 모드.
  const [modelVersion, setModelVersion] = useState<string | undefined>(base.modelVersion);
  // §5.5 #17-20 ⑥ — UI 는 없지만 저장 때 함께 실을 값(빠지면 IDE 디버그 뷰에서 켠 MCP 도구가 [저장]으로 꺼진다).
  const mcpServers = base.mcpServers;
  // 툴 구성은 사용자 책임(Bash 등 자동 포함 없음).
  const [tools, setTools] = useState<string[]>([...base.tools]);
  const [permissionMode, setPermissionMode] = useState(base.permissionMode);
  // §5.3 #12-1 — 60초 무응답 fallback(기본 allow). bypass/plan 이면 UI 숨김.
  const [permissionTimeoutPolicy, setPermissionTimeoutPolicy] = useState<'allow' | 'deny'>(
    base.permissionTimeoutPolicy ?? 'allow',
  );
  // §5.3 #28 — 커스텀 모드(conti/review/debug). undefined = 'none'.
  const [customMode, setCustomMode] = useState<'none' | 'conti' | 'review' | 'debug'>(base.customMode ?? 'none');
  const [skills, setSkills] = useState<string[]>([...base.skills]);
  const [color, setColor] = useState(base.color ?? currentColor);
  const [maxTurns, setMaxTurns] = useState(base.maxTurns ?? 3000);
  // §5.1 #3-5 — 캔버스 최근 사용 링 개수(0 = 끔). 미설정은 기본 개수로 보인다.
  const [recentUseRings, setRecentUseRings] = useState(() => normalizeRecentUseRingCount(base.recentUseRings));
  // §4 — API 비용 상한($). 0 = 무제한(기본), 양수면 헤드리스 스폰에 `--max-budget-usd`.
  const [maxBudgetUsd, setMaxBudgetUsd] = useState(base.maxBudgetUsd ?? 0);
  const [isolation, setIsolation] = useState(base.isolation ?? 'none');
  // §5.3 — 기억 범위 · 서브에이전트 중첩 깊이. 둘 다 미지정이 기본(CLI 기본 동작).
  const [memory, setMemory] = useState<string>(base.memory ?? 'default');
  const [subagentDepth, setSubagentDepth] = useState<number>(base.subagentDepth ?? 0);
  const [effort, setEffort] = useState(base.effort ?? 'default');
  // §4 (CLI 사양 추종) — 설치된 CLI 가 받는 신규 옵션들. 전부 "미설정"이 기본이고, 미설정이면
  //   해당 플래그를 아예 붙이지 않아 종전과 같은 인자로 스폰된다.
  const [fallbackModel, setFallbackModel] = useState(base.fallbackModel ?? '');
  // §4 (CLI 사양 추종) — 폴백 모델은 드롭다운이 기본이고, 목록에 없는 값(정확한 버전 id·콤마
  //   목록·구버전 저장분)일 때만 '직접 입력'으로 연다. 목록에 없다고 값을 버리면 사용자가 넣어
  //   둔 설정이 창을 여는 것만으로 사라진다.
  const [fallbackCustom, setFallbackCustom] = useState(() => {
    const v = (base.fallbackModel ?? '').trim();
    return v !== '' && !listModelFamilies(modelRegistry).includes(v);
  });
  const [excludeDynamicSections, setExcludeDynamicSections] = useState(base.excludeDynamicSystemPromptSections === true);
  const [settingSources, setSettingSources] = useState<string[]>([...(base.settingSources ?? [])]);
  const [safeMode, setSafeMode] = useState(base.safeMode === true);
  const [agentCanCompact, setAgentCanCompact] = useState(base.agentCanCompact === true);
  // §4 상태바 자동 압축 칸 (B)② — 이 에이전트만의 값. 없으면 공통을 따른다.
  const [autoCompactOwn, setAutoCompactOwn] = useState<AgentAutoCompact | undefined>(readAgentAutoCompact(base.autoCompactOwn));
  const autoCompact = useClaudeAutoCompact({ enabled: !isProviderAgent && !isShellOnly && view === 'full', agentId, model, refresh: '' });
  // §4 (Fast 모드) — 같은 Opus 를 출력 속도만 빠르게. 플래그가 아니라 settings 키라 서버가
  //   `--settings` 파일 한 장에 실어 보낸다. 미설정(false) 이면 그 키 자체가 안 생긴다.
  const [fastMode, setFastMode] = useState(base.fastMode === true);
  // §4 (Thinking on/off) — 확장 사고 자체를 켜고 끈다(`effort` 는 깊이라 직교 축). 플래그가 아니라
  //   settings 키(`alwaysThinkingEnabled`)라 Fast 와 **같은 설정 파일 한 장**에 실린다.
  //   기본이 켬이라 판정 함수를 거친다 — undefined/true = 켬, 명시 false 만 끔.
  const [thinking, setThinking] = useState(isThinkingEnabled(base.thinking));
  // §4 (스트림 3종) — CLI 가 주는데 우리가 안 받던 것들. ①은 기본 켬이라 판정 함수를 거친다.
  const [forwardSubagentText, setForwardSubagentText] = useState(isForwardSubagentTextEnabled(base.forwardSubagentText));
  const [replayUserMessages, setReplayUserMessages] = useState(base.replayUserMessages === true);
  const [promptSuggestions, setPromptSuggestions] = useState(base.promptSuggestions === true);
  // §4 (CLI 사양 추종) — 훅 생명주기를 스트림에도. 켜면 대화록에 훅 줄이 시간순으로 끼어든다.
  const [includeHookEvents, setIncludeHookEvents] = useState(base.includeHookEvents === true);
  const [betas, setBetas] = useState((base.betas ?? []).join(', '));
  // §4 (CLI 사양 추종) — 이 세션에만 존재하는 서브에이전트 정의(`--agents`). 파일을 만들지 않는다.
  const [agentDefinitions, setAgentDefinitions] = useState<AgentDefinition[]>(
    () => (base.agentDefinitions ?? []).map((d) => ({ ...d })),
  );
  // §4 (CLI 사양 추종) — 세션 한정 플러그인 폴더(`--plugin-dir`). **줄 단위**로 받는다 —
  //   경로에 쉼표가 들어갈 수 있어 쉼표 구분(betas 방식)을 쓰면 그 경로가 두 조각으로 잘린다.
  const [pluginDirs, setPluginDirs] = useState((base.pluginDirs ?? []).join('\n'));
  // §4 (CLI 사양 추종) — Bash 타임아웃(초). 0 = 미설정. 상한 쪽이 "600초에서 걸린다"를 푸는 축.
  const [bashDefaultTimeoutSec, setBashDefaultTimeoutSec] = useState(bashMsToSec(base.bashDefaultTimeoutMs));
  const [bashMaxTimeoutSec, setBashMaxTimeoutSec] = useState(bashMsToSec(base.bashMaxTimeoutMs));
  // §5.3 #9-1 (J·K·M) — 이 에이전트만의 토큰 절약. **0 = 전역을 따른다**(위 Bash 타임아웃과 같은 규약).
  //   여기 넣은 값은 전역보다 **더 조일 때만** 뜻이 있다 — 절약 축에서는 안전한 방향이다.
  const [bashMaxOutputChars, setBashMaxOutputChars] = useState(base.bashMaxOutputChars ?? 0);
  const [mcpMaxOutputTokens, setMcpMaxOutputTokens] = useState(base.mcpMaxOutputTokens ?? 0);
  const [maxOutputTokens, setMaxOutputTokens] = useState(base.maxOutputTokens ?? 0);
  const [maxThinkingTokens, setMaxThinkingTokens] = useState(base.maxThinkingTokens ?? 0);
  const [disableNonEssentialModelCalls, setDisableNonEssentialModelCalls] = useState(base.disableNonEssentialModelCalls ?? false);
  // §5.26 (P) R축 — 이 칸만 전역을 끌 수도 있다(대화 모양을 바꾸는 축이라 "조이기만"의 예외).
  const [sessionRolloverChoice, setSessionRolloverChoice] = useState<AgentRolloverChoice>(agentRolloverChoiceOf(base.sessionRollover));
  const [disallowedTools, setDisallowedTools] = useState<string[]>([...(base.disallowedTools ?? [])]);
  /** §5.3 #12-1-A — 도구별 확인 목록. Tools·Disallowed 와 직교 — 권한 모드가 통과시켰을 호출도 물어보고 쓴다. */
  const [askTools, setAskTools] = useState<string[]>([...(base.askTools ?? [])]);
  const toggleAskTool = useCallback((tool: string): void => {
    setAskTools((prev) => (prev.includes(tool) ? prev.filter((x) => x !== tool) : [...prev, tool]));
  }, []);
  // §4 — Opus 1M 토글. 기본 ON — undefined/'1m' 은 체크, '200k' 만 언체크.
  const [contextWindow, setContextWindow] = useState<'1m' | '200k' | undefined>(base.contextWindow);
  const oneMillionEnabled = contextWindow !== '200k';
  // §4 — 프리셋 트레이스(UI 없음, 기존 값을 저장 때 보존).
  const [presetId] = useState<string | undefined>(base.presetId);
  const [rules, setRules] = useState(base.rules ?? '');
  // §5.19 (G) — 로컬 버블에서만 서는 세 칸. 입력 중에는 문자열이고 저장할 때 숫자로 굳는다
  //   (숫자 상태로 들고 있으면 지우는 도중의 빈 칸이 0 으로 튄다).
  const [localContext, setLocalContext] = useState(
    String(base.provider?.contextSize ?? LOCAL_DEFAULT_CONTEXT_SIZE),
  );
  // 비워 두면 엔진이 정한 값 — "0" 과 "안 정함"은 다르다(0 은 항상 같은 말만 하는 설정이다).
  const [localTemperature, setLocalTemperature] = useState(
    typeof base.provider?.temperature === 'number' ? String(base.provider.temperature) : '',
  );
  /**
   * §5.25 (G-2) — 온도·문맥을 비워 두었을 때 **실제로 쓰이는 값**(올라간 엔진 → 모델 파일 → 엔진 `--help`).
   * 모델이 바뀌면 다시 묻는다. 못 읽었으면 칸은 값을 지어내지 않는다.
   */
  const localModelId = isLocal ? (provider?.modelId ?? '') : '';
  const localSampling = useLocalSampling(localModelId);
  const localTempHint = localTemperaturePlaceholder(t, localSampling);
  const localContextHint = localContextPlaceholder(t, localSampling);

  return {
    model, setModel, setModelVersion, modelVersion, mcpServers, setTools, tools, permissionMode, setPermissionMode,
    permissionTimeoutPolicy, setPermissionTimeoutPolicy, customMode, setCustomMode, setSkills, skills, color, setColor,
    maxTurns, setMaxTurns, recentUseRings, setRecentUseRings, maxBudgetUsd, setMaxBudgetUsd, isolation, setIsolation,
    memory, setMemory, subagentDepth, setSubagentDepth, setEffort, effort, fallbackModel, setFallbackModel, fallbackCustom,
    setFallbackCustom, excludeDynamicSections, setExcludeDynamicSections, settingSources, setSettingSources, safeMode,
    setSafeMode, agentCanCompact, setAgentCanCompact, autoCompactOwn, setAutoCompactOwn, autoCompact, fastMode, setFastMode,
    thinking, setThinking, forwardSubagentText, setForwardSubagentText, replayUserMessages, setReplayUserMessages,
    promptSuggestions, setPromptSuggestions, includeHookEvents, setIncludeHookEvents, betas, setBetas, agentDefinitions,
    setAgentDefinitions, pluginDirs, setPluginDirs, bashDefaultTimeoutSec, setBashDefaultTimeoutSec, bashMaxTimeoutSec,
    setBashMaxTimeoutSec, bashMaxOutputChars, setBashMaxOutputChars, mcpMaxOutputTokens, setMcpMaxOutputTokens,
    maxOutputTokens, setMaxOutputTokens, maxThinkingTokens, setMaxThinkingTokens, disableNonEssentialModelCalls,
    setDisableNonEssentialModelCalls, sessionRolloverChoice, setSessionRolloverChoice, disallowedTools, setDisallowedTools,
    setAskTools, askTools, toggleAskTool, contextWindow, setContextWindow, oneMillionEnabled, presetId, rules, setRules,
    localContext, setLocalContext, localTemperature, setLocalTemperature, localTempHint, localContextHint,
  };
}
