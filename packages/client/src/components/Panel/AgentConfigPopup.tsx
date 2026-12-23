import { useState, useCallback, useRef, useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { CMD_CLI_KINDS, type CmdCliKind } from '@vibisual/shared';
// §4 (CMD ⑧·⑭) — 고른 CLI 에 따라 이 창이 갈리는 판정(표를 읽는 순수 함수).
import { cmdCliView } from './cmdCliView.js';
import type { AgentConfig } from '@vibisual/shared';
import {
  AVAILABLE_AGENT_TOOLS,
  DEFAULT_AGENT_CONFIG,
  supportsEffortSelection,
  listEffortLevels,
  AGENT_MEMORY_SCOPES,
  resolveCodexPermission,
  resolveAgentDefaults,
  MODEL_REGISTRY_API_TTL_MS,
} from '@vibisual/shared';
import { HexColorPicker } from 'react-colorful';
import { ScrollFade } from '../ScrollFade.js';
import { CodexAdvancedSettings } from '../Codex/CodexAdvancedSettings.js';
// §4 (상태바 모델 칸 ②③) — 모델 구역만 연 카드의 자리·목록 확인 시각·반영 시점. 판정은 순수 함수 쪽에 있다.
import {
  formatCheckedAgo,
  modelListCheckedAt,
  modelListSourcesOf,
  modelSectionApplyTiming,
  placeModelSectionCard,
  type ModelListSource,
  type PopupAnchorRect,
} from './modelSectionView.js';
import { useIsNarrowViewport } from '../../hooks/useIsMobile.js';
import { SelfCompactConfirm } from './SelfCompactConfirm.js';
import { useGraphStore } from '../../stores/graphStore.js';
import { useBackdropDismiss } from '../../hooks/usePopupDismiss.js';
// §5.5 #17-33 ⑦ — 고른 스킬이 실제로 실리는지(깔림·켜짐)를 말하고, 그 자리에서 살린다.
import { installPluginSkill } from '../../hooks/useAvailableSkills.js';
import type { AvailableSkill } from '@vibisual/shared';
import { RECENT_USE_RING, normalizeRecentUseRingCount } from '@vibisual/shared';
import { requestJson, type RequestFailReason } from '../../utils/apiRequest.js';
import { withAgentRolloverPayload } from './agentRolloverChoice.js';
import { LayerRoot } from '../Layout/LayerRoot.js';
import { type SelectOption, HoverTip, InfoTip, usePortalDropdown, CustomSelect, PERMISSION_VALUES, ISOLATION_VALUES, API_BASE, useStrictStripSet } from './agentConfig/agentConfigParts.js';
import { AutoEdgeSection } from './agentConfig/AutoEdgeSection.js';
import { useFieldTips } from './agentConfig/useFieldTips.js';
import { useAgentConfigForm } from './agentConfig/useAgentConfigForm.js';
import { useCodexConfigForm } from './agentConfig/useCodexConfigForm.js';
import { useModelChoices } from './agentConfig/useModelChoices.js';
import { useToolSelection } from './agentConfig/useToolSelection.js';
import { useConfigPayload } from './agentConfig/useConfigPayload.js';
import { useModelBlocks } from './agentConfig/useModelBlocks.js';
import { ModelOnlyView } from './agentConfig/ModelOnlyView.js';
import { ModeSection } from './agentConfig/ModeSection.js';
import { ProjectContextSection } from './agentConfig/ProjectContextSection.js';
import { ToolsSection } from './agentConfig/ToolsSection.js';
import { LimitsSection } from './agentConfig/LimitsSection.js';
import { AdvancedSection } from './agentConfig/AdvancedSection.js';
import { SkillsSection } from './agentConfig/SkillsSection.js';
import { RulesEditor } from './agentConfig/RulesEditor.js';

// ─── Main Component ───

interface AgentConfigPopupProps {
  agentId: string;
  config: AgentConfig | null;
  currentColor: string;
  onClose: () => void;
  /** §4 (상태바 모델 칸 ②) — `'model'` 이면 모델 구역만 연 카드. 새 창이 아니라 같은 창의 다른 보기(상태·저장 한 벌) — [전체 설정]은 값을 든 채 넓힌다. */
  section?: 'model';
  /** `section` 카드를 붙일 칸의 화면 사각형(상태바 모델 칸). 없으면 화면 아래 가운데에 뜬다. */
  anchorRect?: PopupAnchorRect | null;
}

export function AgentConfigPopup({
  agentId, config, currentColor, onClose, section, anchorRect,
}: AgentConfigPopupProps): React.JSX.Element {
  const { t, i18n } = useTranslation();
  // §4 (상태바 모델 칸 ②) — 지금 그리는 보기. 여는 자리가 정한 값에서 출발하고, 모델 구역 카드의
  //   [전체 설정]만 `'full'` 로 넓힌다(거꾸로 좁히는 길은 없다 — 전체 보기에서 고친 다른 칸이 가려진다).
  const [view, setView] = useState<'full' | 'model'>(section === 'model' ? 'model' : 'full');
  const narrowViewport = useIsNarrowViewport();
  // §4 (설정 3층) — 저장분이 없으면 설정 창 기본을 따른다. 내장값으로 떨어지면 서버와 답이 갈려 저장 때 고른 적 없는 값이 박힌다.
  const userDefaults = useGraphStore((st) => st.userDefaults);
  const base = config ?? { ...resolveAgentDefaults(userDefaults), color: currentColor };
  // §4 (CMD ⑧) — 이 CMD 버블이 띄울 CLI. CMD(임베디드 터미널) 버블에서만 의미가 있어
  //   아래 화면에서도 그 경우에만 칸이 뜬다(헤드리스는 이 값을 읽지 않는다).
  const [cliKind, setCliKind] = useState<CmdCliKind | undefined>(base.cliKind);
  // §5.19 (G) — 이 버블이 **내 PC 에서 도는 모델**인가. 아래 화면의 모든 갈림이 이 한 줄만 본다.
  //   `provider` 는 창을 열어 둔 사이에도 왕복마다 갱신되므로(문맥 게이지·누적 토큰) `base` 사본이
  //   아니라 **지금 값**(`config`)을 읽는다 — 사본을 그리면 열어 둔 창만 과거를 보여 준다.
  //   Codex CMD 는 코덱스 칸을 같은 모양으로 그리되 값이 `cmdProvider` 에 산다(§4 CMD ⑭).
  const { provider, isCodexCmd, isShellOnly, settingsIgnored } = cmdCliView(config, cliKind);
  const isLocal = provider?.kind === 'local-llama';
  /** §5.25 (J) — 코덱스 CLI 버블인가. `!isProviderAgent` 로 접는 칸은 클로드 CLI 스폰 인자·env 라, 코덱스에 그리면 거짓 선택지가 된다. */
  const isCodex = provider?.kind === 'codex-cli';
  /** 클로드 경로가 아닌 버블 = 프로바이더 버블(로컬·코덱스). `undefined` 면 종전 클로드 그대로다. */
  const isProviderAgent = isLocal || isCodex;
  // §4 (CMD ⑧) — 이 버블이 임베디드 터미널(CMD)인가. `executionMode` 는 이 창이 만지지 않는
  //   정체성 축이라 **지금 값**(config)을 읽는다.
  const isCmdAgent = config?.executionMode === 'interactive-terminal';
  // STRICT outbound 엣지 타겟 툴은 소스에서 박탈(회색) — 서버 dispatch strip 과 같다.
  const strictStripSet = useStrictStripSet(agentId);
  const modelRegistry = useGraphStore((s) => s.modelRegistry);

  // §4 (CLI 사양 추종) — 저장값 `'default'` 의 CLI 표시명은 **manual** 이라 이름만 바꿔 보여준다
  //   (저장값을 바꾸면 기존 에이전트 설정을 전부 마이그레이션해야 하고, CLI 내부 enum 도 여전히 `default` 다).
  const PERMISSION_OPTIONS: SelectOption[] = useMemo(() => PERMISSION_VALUES.map((v) => ({
    value: v,
    label: v === 'default' ? 'manual' : v,
    description: t(`panel.agentConfig.permissionMode.${v}`),
  })), [t]);
  const ISOLATION_OPTIONS: SelectOption[] = useMemo(() => ISOLATION_VALUES.map((v) => ({ value: v, description: t(`panel.agentConfig.isolation.${v}`) })), [t]);
  // §5.3 — 기억 범위. 'default' 는 저장 안 하는 값(레포 공용 기억)이라 맨 앞.
  const MEMORY_OPTIONS: SelectOption[] = useMemo(() => (
    ['default', ...AGENT_MEMORY_SCOPES].map((v) => ({ value: v, description: t(`panel.agentConfig.memory.${v}`) }))
  ), [t]);
  // §4 — 설치된 CLI 가 실제로 받는 effort 등급(`modelRegistry.effortLevels`) 기반 동적 목록.
  //   known 등급은 전용 설명, CLI 가 새로 노출한 미지 등급은 공통 'unknown' 설명으로 폴백.
  //   저장된 등급은 이번 CLI 목록에 없어도 남긴다(`listEffortLevels` 의 keep).
  const savedEffort = base.effort;
  const EFFORT_OPTIONS: SelectOption[] = useMemo(() => listEffortLevels(modelRegistry, savedEffort).map((v) => ({
    value: v,
    description: t(`panel.agentConfig.effort.${v}`, {
      defaultValue: t('panel.agentConfig.effort.unknown', {
        defaultValue: '{{name}} — reasoning effort level supported by the installed CLI.',
        name: v,
      }),
    }),
  })), [t, modelRegistry, savedEffort]);

  const { TOOL_DESCRIPTIONS, FIELD_TIPS } = useFieldTips({ t });

  const {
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
  } = useAgentConfigForm({ base, currentColor, modelRegistry, isProviderAgent, isShellOnly, view, agentId, isLocal, provider, t });
  // §5.19 (H) — 도구 강등(`toolSupport='none'`)은 **판정**이지 사용자가 정한 값이 아니다.
  //   잘못 박히면 그 버블은 영영 파일을 못 보므로 되돌릴 손잡이가 화면에 있어야 한다.
  const [retryToolSupport, setRetryToolSupport] = useState(false);
  const [showColorPicker, setShowColorPicker] = useState(false);
  const [showRulesEditor, setShowRulesEditor] = useState(false);
  // §5.3 #28 (K) — 히스토리 미리보기(null = 텍스트영역, ts = 그 항목 본문).
  const [historyPreviewTs, setHistoryPreviewTs] = useState<number | null>(null);
  // 폰 폭에서는 히스토리가 본문 **아래로** 접혀 쌓인다(옆 칸 320px 를 둘 자리가 없다). 기본은 접힘 — 본문 편집이 먼저다.
  const [rulesHistoryOpen, setRulesHistoryOpen] = useState(false);
  const rulesHistory = base.rulesHistory ?? [];
  const [saving, setSaving] = useState(false);
  const [saveFailed, setSaveFailed] = useState<RequestFailReason | null>(null);
  const [contextItems, setContextItems] = useState<{ name: string; type: string; summary?: string; lines?: number; path?: string }[]>([]);
  const [contextOpen, setContextOpen] = useState(false);
  /** §5.5 #17-33 ⑦ — 서버와 같은 `AvailableSkill` 모양을 쓴다(따로 들면 새 칸이 조용히 빠진다). */
  const [availableSkills, setAvailableSkills] = useState<AvailableSkill[]>([]);
  /** 지금 깔고 있는 플러그인 스킬 이름 — 그 줄만 잠근다(설치는 git 을 탄다). */
  const [skillInstalling, setSkillInstalling] = useState<string | null>(null);
  /** 스킬 이름 → 직전 시도가 실패한 사유. 태그가 그 자리에서 그대로 드러낸다. */
  const [skillError, setSkillError] = useState<Record<string, string>>({});
  /** §5.5 #17-33 ⑦ — CLI 는 `cwd` 로 설치 범위를 풀어 경로가 필요하다(`agentProjects` 는 표시명이라 한 번 더 푼다). */
  const projectPath = useGraphStore((s) => {
    const name = s.agentProjects[agentId];
    return name ? (s.projects[name]?.path ?? null) : null;
  });

  // §5.5 #17-6 — 오버레이 위젯 창 토글(packaged Electron + customCreated 한정).
  const overlayAgentIds = useGraphStore((s) => s.overlayAgentIds);
  const isCustomAgent = useGraphStore(
    (s) => (s.nodeMap[agentId] as { customCreated?: boolean } | undefined)?.customCreated ?? false,
  );
  const hasOverlayApi = typeof window !== 'undefined' && !!window.api?.overlay;
  const isInOverlay = overlayAgentIds.includes(agentId);
  const handleToggleOverlay = useCallback(() => {
    const ov = window.api?.overlay;
    if (!ov) return;
    if (isInOverlay) {
      void ov.close(agentId);
      return;
    }
    const projectId = useGraphStore.getState().agentProjects[agentId];
    if (!projectId) return;
    void ov.open({ agentId, projectId });
  }, [agentId, isInOverlay]);

  // §5.19 (B)(G) — 모델을 바꾸는 자리는 **이미 있는 설치 창** 하나뿐이다(새 창 ❌ — 카탈로그·받기·
  //   삭제가 거기 있고, 상태바 뱃지도 같은 창을 연다). 이 창은 닫는다 — 두 창이 겹쳐 뜨면 어느 쪽이
  //   지금 값인지 알 수 없고, 그쪽에서 모델을 매면 여기 열려 있던 값은 이미 옛것이다.
  const openLocalModelWindow = useGraphStore((s) => s.openLocalModelWindow);
  /**
   * §5.25 (G) — 서버가 갱신한 Codex 카탈로그. 선택값과 CLI 상속은 조회 결과와 무관하게 보존한다.
   */
  const codexModels = useGraphStore((st) => st.codexModels);
  const refreshCodexModels = useGraphStore((st) => st.refreshCodexModels);
  /** §4 (상태바 모델 칸 ③) — 열 때 모델 목록을 한 번 더 확인한다(클로드 레지스트리 refresh · 코덱스 카탈로그, 로컬 제외). 겹친 확인은 서버가 합친다. */
  const refreshModelRegistry = useGraphStore((st) => st.refreshModelRegistry);
  const [modelListChecking, setModelListChecking] = useState(false);
  const recheckModelList = useCallback(async (force = true): Promise<void> => {
    if (isLocal) return;
    setModelListChecking(true);
    try {
      await (isCodex ? refreshCodexModels(force, force) : refreshModelRegistry(force));
    } finally {
      setModelListChecking(false);
    }
  }, [isLocal, isCodex, refreshCodexModels, refreshModelRegistry]);
  const checkedOnOpenRef = useRef(false);
  useEffect(() => {
    if (checkedOnOpenRef.current) return;
    checkedOnOpenRef.current = true;
    void recheckModelList(false);
  }, [recheckModelList]);
  // "목록 확인 N분 전"이 열어 둔 동안 낡지 않게 — 카드에서만 30초마다 다시 잰다(전체 보기는 그 줄이 없다).
  //   창 크기가 바뀌어도 다시 그린다 — 카드 자리가 뷰포트 안으로 다시 맞춰진다.
  const [nowTick, setNowTick] = useState(() => Date.now());
  useEffect(() => {
    if (view !== 'model') return;
    const tick = (): void => setNowTick(Date.now());
    tick();
    const timer = window.setInterval(tick, 30_000);
    window.addEventListener('resize', tick);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('resize', tick);
    };
  }, [view]);

  const {
    codexModelId, codexEffort, setCodexEffort, codexAdvanced, setCodexAdvanced, codexWebSearch, setCodexWebSearch,
    codexTools, setCodexTools, codexVerbosity, setCodexVerbosity, codexNetwork, setCodexNetwork, codexModelOptions,
    codexEffortOptions, codexParentProvider, codexInheritedFor, handleCliKindChange, handleCodexModelChange,
    buildCodexProvider,
  } = useCodexConfigForm({
    isCmdAgent, config, provider, isCodex, agentId, codexModels, t, userDefaults, projectPath, isCodexCmd, strictStripSet,
    permissionMode, setPermissionMode, cliKind, setCliKind,
  });

  const handleSwitchLocalModel = useCallback(() => {
    openLocalModelWindow(agentId);
    onClose();
  }, [openLocalModelWindow, agentId, onClose]);

  const toolPicker = usePortalDropdown();
  const skillPicker = usePortalDropdown('left');
  const denyPicker = usePortalDropdown();

  // Fetch project context + available skills on mount
  useEffect(() => {
    fetch(`${API_BASE}/api/project-context`)
      .then((r) => r.json())
      .then((data: { ok: boolean; items: typeof contextItems }) => {
        if (data.ok) setContextItems(data.items);
      })
      .catch(() => {});
    // §5.5 #17-33 ⑦ — `agent=` 를 붙여야 서버가 그 프로젝트의 플러그인 상태로 `installed`/`enabled` 를 단다(없으면 전 프로젝트 병합이 온다).
    fetch(`${API_BASE}/api/available-skills?agent=${encodeURIComponent(agentId)}`)
      .then((r) => r.json())
      .then((data: { ok: boolean; skills: typeof availableSkills }) => {
        if (data.ok) setAvailableSkills(data.skills);
      })
      .catch(() => {});
  }, [agentId]);

  /** §5.5 #17-33 ⑦ — 안 실리는 스킬을 그 자리에서 살린다(범위 `user` 고정). 처방은 `SkillStateTag` 의 shared 판정 — 여기서 갈래를 또 만들지 말 것. */
  const activateSkill = useCallback(async (s: AvailableSkill, action: 'install' | 'enable'): Promise<void> => {
    if (!s.pluginId || !projectPath) return;
    setSkillInstalling(s.name);
    setSkillError((prev) => { const next = { ...prev }; delete next[s.name]; return next; });
    const res = await installPluginSkill(projectPath, s.pluginId, action);
    if (res.ok) {
      // 목록을 다시 물어 칩이 사라지게 한다(성공했는데 "미설치" 로 남으면 또 누른다).
      fetch(`${API_BASE}/api/available-skills?agent=${encodeURIComponent(agentId)}`)
        .then((r) => r.json())
        .then((data: { ok: boolean; skills: AvailableSkill[] }) => { if (data.ok) setAvailableSkills(data.skills); })
        .catch(() => {});
    } else {
      // 실패를 삼키지 않는다 — 눌렀는데 조용하면 사용자는 몇 번이고 다시 누른다.
      setSkillError((prev) => ({ ...prev, [s.name]: res.error ?? t('common.skillState.failedUnknown') }));
    }
    setSkillInstalling(null);
  }, [agentId, projectPath, t]);

  const isOpus = model === 'opus';
  // §4 — Effort 칸은 클로드 네 패밀리, 1M 토글은 Opus 전용(`isOpus`). 옵션창과 같은 판정 함수.
  const effortEnabled = supportsEffortSelection(model);

  const backdrop = useBackdropDismiss(onClose);
  const closeRulesEditor = useCallback(() => setShowRulesEditor(false), []);
  const rulesBackdrop = useBackdropDismiss(closeRulesEditor);

  // Esc 는 캡처 단계에서 소비한다 — 안 끊으면 뒤의 IDE 창 닫기까지 발동한다. 규칙 편집기가 열려 있으면 그것부터(편집 글이 사라진다).
  useEffect(() => {
    const handleKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      if (showRulesEditor) {
        setShowRulesEditor(false);
        return;
      }
      onClose();
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  }, [onClose, showRulesEditor]);

  const {
    handleModelChange, VERSION_OPTIONS, isCustomVersion, effectiveVersionValue, handleVersionChange, MODEL_OPTIONS,
    FALLBACK_MODEL_OPTIONS, effectiveFallbackValue, handleFallbackChange, fastModeSupported,
  } = useModelChoices({
    model, setModel, setEffort, setModelVersion, modelRegistry, modelVersion, t, fallbackCustom, fallbackModel,
    setFallbackCustom, setFallbackModel,
  });

  const { removeTool, toolTemplate, applyToolTemplate, toolTemplateOptions, removeSkill, addSkill } = useToolSelection({ setTools, setAskTools, tools, askTools, t, setSkills });

  const {
    buildPayload, selfCompactConfirmOpen, setSelfCompactConfirmOpen, requestAgentCanCompact, confirmSelfCompact,
    timeoutPolicyVisible, diffFields, DIFF_FIELD_LABELS, diffDot,
  } = useConfigPayload({
    agentId, provider, localContext, localTemperature, retryToolSupport, model, tools, permissionMode, skills, color,
    maxTurns, recentUseRings, maxBudgetUsd, isolation, memory, subagentDepth, effortEnabled, effort, disallowedTools,
    askTools, rules, permissionTimeoutPolicy, customMode, isOpus, contextWindow, presetId, modelVersion, cliKind, base,
    mcpServers, fallbackModel, excludeDynamicSections, settingSources, safeMode, agentCanCompact, autoCompactOwn, fastMode,
    fastModeSupported, thinking, forwardSubagentText, replayUserMessages, promptSuggestions, includeHookEvents,
    agentDefinitions, pluginDirs, betas, bashDefaultTimeoutSec, bashMaxTimeoutSec, bashMaxOutputChars, mcpMaxOutputTokens,
    maxOutputTokens, maxThinkingTokens, disableNonEssentialModelCalls, sessionRolloverChoice, isLocal, isCodex, isCodexCmd,
    buildCodexProvider, userDefaults, projectPath, setAgentCanCompact, codexTools, isProviderAgent, isCmdAgent, isShellOnly,
    t,
  });

  /** 이 창의 저장은 전부 여기로 온다(전량 페이로드). 거부된 저장에 창을 닫으면 성공처럼 보이고 고친 값도 사라진다(§4 상태바 모델 칸 ⑥ (라)) — `close` 는 서버가 받은 뒤에만 부른다. */
  const saveConfig = useCallback(async (close: () => void) => {
    setSaving(true);
    setSaveFailed(null);
    const result = await requestJson(
      `${API_BASE}/api/agent-config/${agentId}`, 'PUT',
      // 키가 없으면 서버가 이전 값을 지키므로, 공통으로 되돌릴 때도 `null` 을 명시한다.
      { ...withAgentRolloverPayload(buildPayload(), sessionRolloverChoice), autoCompactOwn: autoCompactOwn ?? null },
    );
    setSaving(false);
    if (result.ok) close();
    else setSaveFailed(result.reason);
  }, [agentId, buildPayload, sessionRolloverChoice, autoCompactOwn]);
  const handleSave = useCallback(() => saveConfig(onClose), [saveConfig, onClose]);
  const handleSaveRules = useCallback(() => saveConfig(closeRulesEditor), [saveConfig, closeRulesEditor]);

  const availableToAdd = AVAILABLE_AGENT_TOOLS.filter((t) => !tools.includes(t));

  const { localModelBlock, codexModelBlock, claudeModelBlock, effortField, thinkingToggle, saveFailedNote } = useModelBlocks({
    isLocal, t, provider, handleSwitchLocalModel, localContext, setLocalContext, localContextHint, localTemperature,
    setLocalTemperature, localTempHint, isCodex, codexModelId, handleCodexModelChange, codexParentProvider,
    codexModelOptions, codexModels, refreshCodexModels, codexEffortOptions, codexEffort, setCodexEffort, codexInheritedFor,
    isProviderAgent, isShellOnly, FIELD_TIPS, diffDot, model, handleModelChange, MODEL_OPTIONS, effectiveVersionValue,
    handleVersionChange, VERSION_OPTIONS, isCustomVersion, modelVersion, setModelVersion, oneMillionEnabled,
    setContextWindow, fastModeSupported, fastMode, setFastMode, effortEnabled, effort, setEffort, EFFORT_OPTIONS,
    modelRegistry, thinking, setThinking, saveFailed,
  });

  // §4 (상태바 모델 칸 ②) — 모델 구역 카드. 조각·상태·저장(`handleSave` 전량 PUT)이 전체 보기와 한 벌이다.
  // 닫기는 백드롭 — 드롭다운이 body 포털이라 바깥 press 방식이면 드롭다운 클릭이 카드를 닫는다.
  if (view === 'model') {
    const applyTiming = modelSectionApplyTiming({ isLocal, isCodex, isCmdAgent });
    const applyNote = applyTiming === 'nextTurn'
      ? t('panel.agentConfig.modelSection.applyNextTurn')
      : applyTiming === 'newSession'
        ? t('panel.agentConfig.modelSection.applyNewSession')
        : applyTiming === 'codex' ? t('panel.agentConfig.codex.applyNoteEffective') : null;
    // 목록의 출처·확인 시각 — 코덱스는 코덱스 캐시, 나머지(클로드 경로)는 서버 레지스트리.
    const checkedAgo = formatCheckedAgo(
      isCodex ? (codexModels?.checkedAt ?? null) : modelListCheckedAt(modelRegistry),
      nowTick,
      i18n.language,
    );
    const sourceLabel: Record<ModelListSource, string> = {
      seed: t('panel.agentConfig.modelSection.source.seed'),
      cli: t('panel.agentConfig.modelSection.source.cli'),
      api: t('panel.agentConfig.modelSection.source.api'),
      observed: t('panel.agentConfig.modelSection.source.observed'),
    };
    const sourceLabels = isCodex
      ? [t('panel.agentConfig.modelSection.source.codex')]
      : modelListSourcesOf(modelRegistry).map((s) => sourceLabel[s]);
    const sourcesTip = isCodex
      ? t('panel.agentConfig.modelSection.sourcesTipCodex')
      : t('panel.agentConfig.modelSection.sourcesTip', { hours: Math.round(MODEL_REGISTRY_API_TTL_MS / 3_600_000) });
    // 칸에 붙이는 자리. 폰 폭이거나 붙일 칸을 모르면 계산하지 않는다(시트·화면 아래 가운데).
    const placement = anchorRect && !narrowViewport
      ? placeModelSectionCard(anchorRect, { w: window.innerWidth, h: window.innerHeight })
      : null;

    return (
      <LayerRoot
        modal={{ label: t('panel.agentConfig.model.label') }}
        className={`fixed inset-0 z-dialog-over ${
          narrowViewport
            ? 'flex items-end bg-black/60'
            : placement ? 'bg-black/20' : 'flex items-end justify-center bg-black/20 pb-12'
        }`}
        {...backdrop}
      >
        <div
          className={narrowViewport
            ? 'flex max-h-[85dvh] w-screen flex-col rounded-t-lg border-t border-gray-700 bg-gray-900 shadow-2xl'
            : `flex flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl ${placement ? 'absolute' : 'max-h-[70dvh] w-[360px] max-w-[94vw]'}`}
          style={placement
            ? { left: placement.left, width: placement.width, top: placement.top, bottom: placement.bottom, maxHeight: placement.maxHeight }
            : undefined}
        >
          <ModelOnlyView
            t={t} isLocal={isLocal} sourcesTip={sourcesTip} modelListChecking={modelListChecking} checkedAgo={checkedAgo}
            sourceLabels={sourceLabels} recheckModelList={recheckModelList} onClose={onClose} localModelBlock={localModelBlock}
            codexModelBlock={codexModelBlock} claudeModelBlock={claudeModelBlock} isProviderAgent={isProviderAgent} effortField={effortField}
            thinkingToggle={thinkingToggle} applyNote={applyNote} setView={setView} saveFailedNote={saveFailedNote} handleSave={handleSave}
            saving={saving}
          />
        </div>
      </LayerRoot>
    );
  }

  // §5.5 #17-1 — body 포털. 부모 z-index 층에 갇히면 `z-50` 이어도 IDE 창 뒤로 깔린다 — 설정창은 늘 맨 위.
  return (
    <LayerRoot modal={{ labelledBy: 'agent-config-title' }} className="fixed inset-0 z-dialog flex items-center justify-center bg-black/60" {...backdrop}>
      <div className="flex max-h-[80dvh] w-[420px] max-w-[94vw] flex-col rounded-lg border border-gray-700 bg-gray-900 shadow-2xl max-md:h-dvh max-md:max-h-dvh max-md:w-screen max-md:max-w-none max-md:rounded-none max-md:border-0">
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-gray-700 px-4 py-3">
          <div className="flex min-w-0 flex-col gap-0.5">
            <h3 id="agent-config-title" className="flex items-center gap-1.5 text-sm font-bold text-gray-100">
              {t('panel.agentConfig.title')}
              <HoverTip text={t('panel.agentConfig.fieldTips.agentSettingsNote')} className="inline-flex cursor-help">
                <svg className="h-3.5 w-3.5 text-yellow-500/70 hover:text-yellow-400" viewBox="0 0 16 16" fill="currentColor">
                  <path d="M8 1a7 7 0 1 0 0 14A7 7 0 0 0 8 1Zm-.75 3.5a.75.75 0 0 1 1.5 0v4a.75.75 0 0 1-1.5 0v-4Zm.75 7a.75.75 0 1 1 0-1.5.75.75 0 0 1 0 1.5Z" />
                </svg>
              </HoverTip>
            </h3>
            {/* §4 — 이 에이전트만 다르게 설정된 칸이 몇 개인가. 아래 점들과 **같은 수**를 센다. */}
            {diffFields.length > 0 && (
              <HoverTip
                text={t('panel.agentConfig.diff.summaryTipOptions', { list: diffFields.map((f) => DIFF_FIELD_LABELS[f]).join(', '), options: t('panel.options.title') })}
                className="inline-flex w-fit cursor-help items-center gap-1 rounded bg-indigo-500/10 px-1.5 py-0.5 text-[12px] font-medium text-indigo-300"
              >
                <span className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-indigo-400" aria-hidden="true" />
                {t('panel.agentConfig.diff.badgeOptions', { count: diffFields.length, options: t('panel.options.title') })}
              </HoverTip>
            )}
            {/* §5.19 (G) — 정체를 창이 스스로 말한다. 이 한 줄이 없으면 **왜 칸이 적은지**를
                설명할 것이 없어 빈자리가 고장으로 읽힌다. */}
            {isLocal && (
              <span className="flex min-w-0 items-center gap-1.5 text-[12px]">
                <span className="flex-shrink-0 rounded bg-slate-500/15 px-1.5 py-0.5 font-semibold text-slate-300">
                  {t('ide.overlay.localLabel', { defaultValue: 'All Model' })}
                </span>
                <span className="truncate text-slate-400">
                  {provider?.modelName || provider?.modelId
                    || t('panel.agentConfig.local.noModel', { defaultValue: '아직 모델을 고르지 않았습니다' })}
                </span>
              </span>
            )}
            {/* §5.25 (J) — 코덱스도 같은 자리에서 스스로 정체를 말한다(왜 칸이 적은지의 근거). */}
            {isCodex && (
              <span className="flex min-w-0 items-center gap-1.5 text-[12px]">
                <span className="flex-shrink-0 rounded bg-emerald-500/15 px-1.5 py-0.5 font-semibold text-emerald-300">
                  {t('ide.overlay.codexLabel', { defaultValue: 'Codex' })}
                </span>
                <span className="truncate text-emerald-400/80">
                  {provider?.modelId || t('panel.agentConfig.codex.noModel', { defaultValue: '아직 모델을 고르지 않았습니다' })}
                </span>
              </span>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label={t('common.close')} className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded text-gray-400 hover:bg-gray-800 hover:text-gray-200 pointer-coarse:h-10 pointer-coarse:w-10">
            <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
          </button>
        </div>

        {/* Body */}
        <ScrollFade fill className="flex-1">
          <div className="flex flex-col gap-4 p-4">

            {/* §5.19 (G) — 로컬 버블의 모델 자리. 이름과 [바꾸기] 뿐이다 — 카탈로그·받기·삭제는
                이미 설치 창에 있고, 같은 목록을 두 곳에 그리면 둘이 어긋나는 날이 온다. */}
            {localModelBlock}

            {/* §4 (CMD ⑧) — CLI 종류. CMD(임베디드 터미널) 버블에서만. */}
            {isCmdAgent && (
              <div className="flex flex-col gap-1">
                <label className="flex items-center text-xs font-medium text-gray-400">
                  {t('panel.agentConfig.cliKind.label', { defaultValue: 'CLI' })}
                  <InfoTip text={t('panel.agentConfig.cliKind.tip', { defaultValue: '이 CMD 터미널이 띄울 에이전트 CLI 입니다. Claude Code 와 Codex 외에는 우리 훅의 자식이 아니라 대화 이어받기·규칙 주입이 붙지 않고, 상태는 터미널 출력에서 읽습니다.' })} />
                </label>
                <select
                  aria-label={t('panel.agentConfig.cliKind.label', { defaultValue: 'CLI' })}
                  value={cliKind ?? 'claude'}
                  onChange={(e) => handleCliKindChange(e.target.value as CmdCliKind)}
                  className="w-full cursor-pointer rounded border border-gray-700 bg-gray-800 px-2 py-1.5 text-sm text-gray-200 outline-none focus:border-blue-500"
                >
                  {CMD_CLI_KINDS.map((k) => (
                    <option key={k.value} value={k.value}>{k.label}</option>
                  ))}
                </select>
                {/* 고른 CLI 가 claude 가 아니면 **아래 칸들이 전달되지 않는다** — 말해 주지 않으면
                    설정을 채워 놓고 안 먹는다고 읽는다. 반영 시점(새 세션)도 함께 알린다. */}
                {isCodexCmd && (
                  <p className="text-[12px] leading-relaxed text-gray-500">
                    {t('panel.agentConfig.cliKind.codexNote', { defaultValue: '아래 모델·권한·실행 설정과 규칙은 "+" 로 연 새 세션부터 Codex 에 전달됩니다. 대화 이어받기와 실시간 상태는 Codex 훅이 켜져 있어야 동작합니다.' })}
                  </p>
                )}
                {settingsIgnored && (
                  <p className="text-[12px] leading-relaxed text-amber-300/80">
                    {t('panel.agentConfig.cliKind.nonClaudeNote', { defaultValue: '이 CLI 는 Claude Code 가 아니라 아래 설정(모델·권한·도구·규칙)이 전달되지 않습니다. 상태는 터미널 출력으로 읽습니다. 바꾼 값은 "+" 로 연 새 세션부터 적용됩니다.' })}
                  </p>
                )}
                {cliKind === 'claude' && base.cliKind && base.cliKind !== 'claude' && (
                  <p className="text-[12px] leading-relaxed text-gray-500">
                    {t('panel.agentConfig.cliKind.applyNote', { defaultValue: '바꾼 CLI 는 "+" 로 연 새 세션부터 적용됩니다(이미 떠 있는 터미널은 그대로).' })}
                  </p>
                )}
              </div>
            )}

            {/* §5.25 (G) — 코덱스 버블의 모델·추론 강도. 목록은 코덱스가 캐시해 둔 것을 **읽기만**
                한다(우리가 표를 들면 그쪽이 모델을 바꾼 날 우리만 옛 이름을 고른다). 캐시는 코덱스를
                한 번 돌려야 생기므로, 없을 때는 고르는 칸 대신 다시 읽는 버튼을 둔다. */}
            {codexModelBlock}

            {claudeModelBlock}

            {/* Permission Mode */}
            <div className="flex flex-col gap-1">
              <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.permissionMode.label')}<InfoTip text={isCodex && !isCodexCmd ? t('panel.agentConfig.codex.permissionTip') : FIELD_TIPS.permissionMode} />{diffDot('permissionMode')}</label>
              <CustomSelect ariaLabel={t('panel.agentConfig.permissionMode.label')} value={permissionMode} onChange={setPermissionMode} options={isCodex ? PERMISSION_OPTIONS.map((option) => ({ ...option, label: t(`panel.agentConfig.codex.permission.${option.value}`), description: `${resolveCodexPermission(option.value).sandbox} · ${resolveCodexPermission(option.value).approval}` })) : PERMISSION_OPTIONS} />
              {isCodex && !isCodexCmd && <p className="text-[12px] text-gray-500">{t('panel.agentConfig.codex.permissionTip')}</p>}
            </div>

            {/* Model */}
            {isCodex && (
              <div className="flex flex-col gap-4 rounded-lg border border-gray-700/60 bg-gray-900/40 p-3">
                <p className="text-xs font-semibold text-gray-200">{t('panel.agentConfig.codex.execution')}</p>
                <p className="text-[12px] text-gray-400">{t('providers.individualSettingsHint', { inherit: t('providers.inheritProject') })}</p>
                {([
                  ['webSearch', 'webSearch', codexWebSearch, setCodexWebSearch, ['disabled', 'cached', 'live']],
                  ['verbosity', 'modelVerbosity', codexVerbosity, setCodexVerbosity, ['low', 'medium', 'high']],
                  ...(resolveCodexPermission(permissionMode).sandbox === 'workspace-write'
                    ? [['network', 'networkAccess', codexNetwork, setCodexNetwork, ['false', 'true']] as const] : []),
                ] as const).map(([key, field, value, onChange, values]) => (
                  <div key={key} className="flex flex-col gap-1.5">
                    <label className="flex items-center text-xs font-medium text-gray-400">
                      {t(`panel.agentConfig.codex.${key}.label`)}
                      <InfoTip text={t(`panel.agentConfig.codex.${key}.tip`)} />
                    </label>
                    <CustomSelect ariaLabel={t(`panel.agentConfig.codex.${key}.label`)} value={value} onChange={onChange} options={[
                      { value: '', ...codexInheritedFor(field) },
                      ...values.map((v) => ({ value: v, label: t(`panel.agentConfig.codex.${key}.${v}`), description: '' })),
                    ]} />
                  </div>
                ))}
                <CodexAdvancedSettings value={codexAdvanced} onChange={patch => setCodexAdvanced(d => ({ ...d, ...patch }))}
                  supportsPersonality={codexModels?.models.find(m => m.slug === (codexModelId || codexParentProvider?.modelId))?.supportsPersonality} />
                {/* CMD 의 반영 시점은 위 CLI 칸의 안내가 말한다(새 세션부터). */}
                {!isCodexCmd && <p className="text-[12px] leading-relaxed text-gray-500">{t('panel.agentConfig.codex.applyNoteEffective')}</p>}
              </div>
            )}
            <ModeSection
              timeoutPolicyVisible={timeoutPolicyVisible} t={t} diffDot={diffDot} permissionTimeoutPolicy={permissionTimeoutPolicy}
              setPermissionTimeoutPolicy={setPermissionTimeoutPolicy} isProviderAgent={isProviderAgent} customMode={customMode}
              setRules={setRules} base={base} setCustomMode={setCustomMode}
            />

            {/* Agent Rules */}
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.agentRules')}<InfoTip text={FIELD_TIPS.rules} />{diffDot('rules')}</label>
              <button type="button" onClick={() => setShowRulesEditor(true)} className="flex items-center gap-2 rounded border border-gray-700 bg-gray-800 px-2.5 py-1.5 text-left transition-colors hover:border-blue-500/50">
                <svg className="h-3.5 w-3.5 flex-shrink-0 text-gray-500" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" /><polyline points="14 2 14 8 20 8" /><line x1="16" y1="13" x2="8" y2="13" /><line x1="16" y1="17" x2="8" y2="17" />
                </svg>
                <span className="truncate text-xs text-gray-400">
                  {rules.trim() ? t('panel.agentConfig.lines', { count: rules.trim().split('\n').length }) : t('panel.agentConfig.noRulesDefined')}
                </span>
              </button>
              {/* 읽기 전용 — 서버가 같은 내용을 rules 에 자동 주입한다. */}
              <AutoEdgeSection agentId={agentId} compact />
            </div>

            <ProjectContextSection setContextOpen={setContextOpen} contextOpen={contextOpen} t={t} contextItems={contextItems} />

            <ToolsSection
              isLocal={isLocal} t={t} retryToolSupport={retryToolSupport} provider={provider} setRetryToolSupport={setRetryToolSupport}
              isCodex={isCodex} isCodexCmd={isCodexCmd} codexTools={codexTools} setCodexTools={setCodexTools} strictStripSet={strictStripSet}
              isProviderAgent={isProviderAgent} FIELD_TIPS={FIELD_TIPS} diffDot={diffDot} toolTemplate={toolTemplate}
              applyToolTemplate={applyToolTemplate} toolTemplateOptions={toolTemplateOptions} tools={tools} removeTool={removeTool}
              askTools={askTools} toggleAskTool={toggleAskTool} toolPicker={toolPicker} availableToAdd={availableToAdd} setTools={setTools}
              TOOL_DESCRIPTIONS={TOOL_DESCRIPTIONS} disallowedTools={disallowedTools} setDisallowedTools={setDisallowedTools}
              denyPicker={denyPicker}
            />

            <LimitsSection
              isProviderAgent={isProviderAgent} t={t} FIELD_TIPS={FIELD_TIPS} diffDot={diffDot} setMaxTurns={setMaxTurns} maxTurns={maxTurns}
              isolation={isolation} setIsolation={setIsolation} ISOLATION_OPTIONS={ISOLATION_OPTIONS} effortField={effortField} memory={memory}
              setMemory={setMemory} MEMORY_OPTIONS={MEMORY_OPTIONS} setSubagentDepth={setSubagentDepth} subagentDepth={subagentDepth}
              maxBudgetUsd={maxBudgetUsd} setMaxBudgetUsd={setMaxBudgetUsd} thinkingToggle={thinkingToggle}
            />

            <AdvancedSection
              isProviderAgent={isProviderAgent} t={t} diffDot={diffDot} effectiveFallbackValue={effectiveFallbackValue}
              handleFallbackChange={handleFallbackChange} FALLBACK_MODEL_OPTIONS={FALLBACK_MODEL_OPTIONS} fallbackCustom={fallbackCustom}
              fallbackModel={fallbackModel} setFallbackModel={setFallbackModel} agentCanCompact={agentCanCompact}
              requestAgentCanCompact={requestAgentCanCompact} isShellOnly={isShellOnly} autoCompact={autoCompact}
              autoCompactOwn={autoCompactOwn} setAutoCompactOwn={setAutoCompactOwn} settingSources={settingSources}
              setSettingSources={setSettingSources} excludeDynamicSections={excludeDynamicSections}
              setExcludeDynamicSections={setExcludeDynamicSections} safeMode={safeMode} setSafeMode={setSafeMode}
              forwardSubagentText={forwardSubagentText} setForwardSubagentText={setForwardSubagentText} replayUserMessages={replayUserMessages}
              setReplayUserMessages={setReplayUserMessages} promptSuggestions={promptSuggestions} setPromptSuggestions={setPromptSuggestions}
              includeHookEvents={includeHookEvents} setIncludeHookEvents={setIncludeHookEvents} betas={betas} setBetas={setBetas}
              agentDefinitions={agentDefinitions} tools={tools} setAgentDefinitions={setAgentDefinitions} pluginDirs={pluginDirs}
              setPluginDirs={setPluginDirs} bashDefaultTimeoutSec={bashDefaultTimeoutSec} setBashDefaultTimeoutSec={setBashDefaultTimeoutSec}
              bashMaxTimeoutSec={bashMaxTimeoutSec} setBashMaxTimeoutSec={setBashMaxTimeoutSec} bashMaxOutputChars={bashMaxOutputChars}
              setBashMaxOutputChars={setBashMaxOutputChars} mcpMaxOutputTokens={mcpMaxOutputTokens}
              setMcpMaxOutputTokens={setMcpMaxOutputTokens} maxOutputTokens={maxOutputTokens} setMaxOutputTokens={setMaxOutputTokens}
              maxThinkingTokens={maxThinkingTokens} setMaxThinkingTokens={setMaxThinkingTokens}
              disableNonEssentialModelCalls={disableNonEssentialModelCalls} setDisableNonEssentialModelCalls={setDisableNonEssentialModelCalls}
              isCmdAgent={isCmdAgent} sessionRolloverChoice={sessionRolloverChoice} setSessionRolloverChoice={setSessionRolloverChoice}
            />

            <SkillsSection
              isProviderAgent={isProviderAgent} t={t} FIELD_TIPS={FIELD_TIPS} diffDot={diffDot} skills={skills}
              availableSkills={availableSkills} skillInstalling={skillInstalling} skillError={skillError} activateSkill={activateSkill}
              removeSkill={removeSkill} skillPicker={skillPicker} addSkill={addSkill}
            />

            {/* Color */}
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.color')}<InfoTip text={FIELD_TIPS.color} /></label>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setShowColorPicker(!showColorPicker)} className="flex items-center gap-2 rounded border border-gray-700 bg-gray-800 px-2.5 py-1.5 hover:border-gray-600">
                  <div className="h-4 w-4 rounded-full border border-gray-600" style={{ backgroundColor: color }} />
                  <span className="font-mono text-xs text-gray-300">{color}</span>
                </button>
              </div>
              {showColorPicker && (
                <div className="mt-1"><HexColorPicker color={color} onChange={setColor} /></div>
              )}
            </div>

            {/* §5.1 #3-5 — 최근 사용 링 개수. 캔버스 표시 축이라 엔진 종류와 무관하게 늘 보인다. */}
            <div className="flex flex-col gap-1.5">
              <label className="flex items-center text-xs font-medium text-gray-400">{t('panel.agentConfig.recentUseRings.label')}<InfoTip text={FIELD_TIPS.recentUseRings} />{diffDot('recentUseRings')}</label>
              <div className="flex items-center gap-2">
                <div className="flex w-32 items-stretch rounded border border-gray-700 bg-gray-800 focus-within:border-blue-500">
                  <button type="button" aria-label={t('panel.agentConfig.recentUseRings.fewer')} onClick={() => setRecentUseRings((v) => normalizeRecentUseRingCount(v - 1))} disabled={recentUseRings <= RECENT_USE_RING.countMin} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 disabled:opacity-40 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /></svg>
                  </button>
                  <input type="number" min={RECENT_USE_RING.countMin} max={RECENT_USE_RING.countMax} value={recentUseRings} aria-label={t('panel.agentConfig.recentUseRings.label')} onChange={(e) => setRecentUseRings(normalizeRecentUseRingCount(Number(e.target.value)))} className="w-full min-w-0 flex-1 border-x border-gray-700 bg-transparent px-2 py-1.5 text-center text-sm text-gray-200 outline-none [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none" />
                  <button type="button" aria-label={t('panel.agentConfig.recentUseRings.more')} onClick={() => setRecentUseRings((v) => normalizeRecentUseRingCount(v + 1))} disabled={recentUseRings >= RECENT_USE_RING.countMax} className="flex w-7 items-center justify-center text-gray-500 transition-colors hover:bg-gray-700 hover:text-gray-200 disabled:opacity-40 pointer-coarse:w-9">
                    <svg className="h-3 w-3" viewBox="0 0 12 12" fill="none" stroke="currentColor" strokeWidth={2}><line x1="2" y1="6" x2="10" y2="6" /><line x1="6" y1="2" x2="6" y2="10" /></svg>
                  </button>
                </div>
                <span className="min-w-0 text-xs text-gray-500">{recentUseRings === 0 ? t('panel.agentConfig.recentUseRings.off') : t('panel.agentConfig.recentUseRings.hint')}</span>
              </div>
            </div>

          </div>
        </ScrollFade>

        {/* Footer — 긴 번역에서 [오버레이]·[취소]·[저장]이 한 줄을 넘으면 줄을 바꾼다. */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-gray-700 px-4 py-3">
          {/* §5.5 #17-6 — 오버레이 위젯 토글. packaged + customCreated 한정. */}
          {hasOverlayApi && isCustomAgent ? (
            <button
              type="button"
              onClick={handleToggleOverlay}
              title={isInOverlay
                ? t('overlay.removeFromOverlay', { defaultValue: 'Remove this bubble from the desktop overlay' })
                : t('overlay.sendToOverlay', { defaultValue: 'Pop this bubble out as an always-on-top desktop widget' })}
              className={`flex items-center gap-1.5 rounded px-2.5 py-1.5 text-xs font-medium transition-colors ${
                isInOverlay
                  ? 'bg-violet-500/20 text-violet-300 hover:bg-violet-500/30'
                  : 'text-gray-400 hover:bg-gray-800 hover:text-gray-200'
              }`}
            >
              <svg className="h-3.5 w-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <rect x="3" y="4" width="13" height="13" rx="2" />
                <path d="M21 8v10a2 2 0 0 1-2 2H9" />
              </svg>
              {isInOverlay
                ? t('overlay.removeFromOverlayLabel', { defaultValue: 'In overlay' })
                : t('overlay.sendToOverlayLabel', { defaultValue: 'Overlay' })}
            </button>
          ) : <span />}
          <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
            {!showRulesEditor && saveFailedNote}
            <button type="button" onClick={onClose} className="rounded px-3 py-1.5 text-xs text-gray-400 hover:bg-gray-800 hover:text-gray-200">{t('panel.agentConfig.cancel')}</button>
            <button type="button" onClick={handleSave} disabled={saving} className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-500 disabled:opacity-50">{saving ? t('panel.agentConfig.saving') : t('panel.agentConfig.save')}</button>
          </div>
        </div>
      </div>

      <RulesEditor
        showRulesEditor={showRulesEditor} t={t} rulesBackdrop={rulesBackdrop} setShowRulesEditor={setShowRulesEditor} rules={rules}
        setRules={setRules} setHistoryPreviewTs={setHistoryPreviewTs} agentId={agentId} narrowViewport={narrowViewport}
        rulesHistoryOpen={rulesHistoryOpen} setRulesHistoryOpen={setRulesHistoryOpen} rulesHistory={rulesHistory}
        historyPreviewTs={historyPreviewTs} saveFailedNote={saveFailedNote} handleSaveRules={handleSaveRules} saving={saving}
      />

      {/* §4 (CLI 사양 추종) (6) — 자율 압축을 켜기 전 비용 확인. 취소하면 꺼진 채로 남는다. */}
      {selfCompactConfirmOpen && (
        <SelfCompactConfirm onCancel={() => setSelfCompactConfirmOpen(false)} onConfirm={confirmSelfCompact} />
      )}
    </LayerRoot>
  );
}
