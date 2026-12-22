import { useState, useCallback, useMemo } from 'react';
import { type CmdCliKind } from '@vibisual/shared';
import { permissionModeForCliChange } from '../cmdCliView.js';
import type { AgentConfig, AgentProvider } from '@vibisual/shared';
import { resolveCodexPermission, resolveAgentDefaults } from '@vibisual/shared';
import { type CodexAdvancedDraft } from '../../Codex/CodexAdvancedSettings.js';
import { normalizeCodexToolPolicy, type CodexToolPolicy } from '@vibisual/shared';
import { codexReasoningLevelsOf, type CodexInheritedField } from '../../Codex/codexModelEntry.js';
import { codexModelOptionsFor, codexEffortOptionsFor } from '../../Codex/codexSelectionOptions.js';
import { codexInheritedOptionFor, codexInheritedValueText } from '../../Codex/codexInheritedLabel.js';
import { useCodexEffectiveConfig } from '../../Codex/useCodexEffectiveConfig.js';
import { useGraphStore } from '../../../stores/graphStore.js';
import { clientPathPlatform } from '../../../utils/platform.js';
import { type SelectOption } from './agentConfigParts.js';
import type { CodexModelCatalog, UserDefaults } from '@vibisual/shared';
import type { TFunction } from 'i18next';
import type { Dispatch, SetStateAction } from 'react';

interface CodexConfigFormDeps {
  readonly isCmdAgent: boolean;
  readonly config: AgentConfig | null;
  readonly provider: AgentProvider | undefined;
  readonly isCodex: boolean;
  readonly agentId: string;
  readonly codexModels: CodexModelCatalog | null;
  readonly t: TFunction<"translation", undefined>;
  readonly userDefaults: UserDefaults | null;
  readonly projectPath: string | null;
  readonly isCodexCmd: boolean;
  readonly strictStripSet: Set<string>;
  readonly permissionMode: string;
  readonly setPermissionMode: Dispatch<SetStateAction<string>>;
  readonly cliKind: CmdCliKind | undefined;
  readonly setCliKind: Dispatch<SetStateAction<CmdCliKind | undefined>>;
}

/** Codex 버블에서만 쓰는 폼 값과 고를 것들. */
export function useCodexConfigForm({
  isCmdAgent, config, provider, isCodex, agentId, codexModels, t, userDefaults, projectPath, isCodexCmd, strictStripSet,
  permissionMode, setPermissionMode, cliKind, setCliKind,
}: CodexConfigFormDeps) {
  // CMD 는 지금 다른 CLI 로 열려 있어도 저장해 둔 코덱스 칸에서 출발한다 — 창 안에서 코덱스로 바꿨을 때 빈칸이면 저장이 그 값을 지운다.
  const codexSeed = isCmdAgent ? config?.cmdProvider : provider;
  const [codexModelId, setCodexModelId] = useState(codexSeed?.modelId ?? '');
  const [codexEffort, setCodexEffort] = useState(codexSeed?.reasoningEffort ?? '');
  const [codexAdvanced, setCodexAdvanced] = useState<CodexAdvancedDraft>(() => ({ reasoningSummary: codexSeed?.reasoningSummary, personality: codexSeed?.personality, serviceTier: codexSeed?.serviceTier, autoCompactTokenLimit: codexSeed?.autoCompactTokenLimit }));
  const [codexWebSearch, setCodexWebSearch] = useState(codexSeed?.webSearch ?? '');
  const [codexTools, setCodexTools] = useState<CodexToolPolicy>(() => normalizeCodexToolPolicy(codexSeed?.codexTools) ?? {});
  const [codexVerbosity, setCodexVerbosity] = useState(codexSeed?.modelVerbosity ?? '');
  const [codexNetwork, setCodexNetwork] = useState(codexSeed?.networkAccess === undefined ? '' : String(codexSeed.networkAccess));
  /** §5.25 (G-2) — 빈 칸에 실제 적용될 값의 근거(코덱스가 작업 폴더에서 읽을 설정 파일). 못 읽으면 `'failed'` — 빈 목록이면 파일 값을 없는 것으로 읽는다. */
  const codexConfig = useCodexEffectiveConfig(isCodex, agentId);
  const codexModelOptions: SelectOption[] = useMemo(
    () => codexModelOptionsFor(codexModels?.models ?? [], codexModelId, t('providers.retainedModelHint')),
    [codexModels, codexModelId, t],
  );
  /** 이 모델이 **신고한** 단계만 고를 수 있다 — 없는 단계를 보이면 그것을 고를 수 있는 것으로 읽는다. */
  const codexEffortLevels = useMemo(
    () => codexReasoningLevelsOf(codexModelId || resolveAgentDefaults(userDefaults, 'codex', projectPath, clientPathPlatform()).provider?.modelId, codexModels?.models),
    [codexModelId, codexModels, userDefaults, projectPath],
  );
  const codexEffortOptions: SelectOption[] = useMemo(
    () => codexEffortOptionsFor(codexEffortLevels, codexEffort),
    [codexEffortLevels, codexEffort],
  );
  /** 비워 둔 칸의 선택지 한 줄 — 지금 고른 모델·권한 모드(저장 전 값)로 판정한다. */
  const codexParentProvider = resolveAgentDefaults(userDefaults, 'codex', projectPath, clientPathPlatform()).provider;
  // 앱이 거는 위임 제한은 턴을 앱이 띄울 때만 걸린다 — 터미널의 코덱스에는 없다.
  const codexDelegation = !isCodexCmd && strictStripSet.size > 0;
  const codexInheritedFor = (field: CodexInheritedField): { label: string; description: string } => (
    codexParentProvider?.[field] !== undefined && !(field === 'webSearch' && codexDelegation)
      ? { label: t('panel.agentConfig.effective.resolved', { value: codexInheritedValueText(t, field, String(codexParentProvider[field])), source: t('providers.inheritProject') }), description: t('providers.individualSettingsHint', { inherit: t('providers.inheritProject') }) }
      : codexInheritedOptionFor(t, field, {
      config: codexConfig,
      model: codexModels?.models.find((m) => m.slug === (codexModelId || codexParentProvider?.modelId)),
      // 목록은 스냅샷으로 온다 — 창이 열릴 때 비어 있으면 서버에도 없는 것이라 "확인 중"이 아니라 "읽지 못함"이다.
      modelsLoaded: true,
      sandbox: resolveCodexPermission(permissionMode).sandbox,
      delegation: codexDelegation,
    })
  );
  const handleCliKindChange = (next: CmdCliKind): void => {
    setPermissionMode(permissionModeForCliChange({
      from: cliKind,
      to: next,
      permissionMode,
      defaultFor: (engine) => resolveAgentDefaults(userDefaults, engine, projectPath, clientPathPlatform()).permissionMode,
    }));
    setCliKind(next);
  };
  // 조회·새로고침은 저장된 강도도 바꾸지 않는다. 모델을 직접 고른 순간에만 강도를 상속으로 돌린다.
  const handleCodexModelChange = (value: string): void => {
    if (value === codexModelId) return;
    setCodexModelId(value);
    setCodexEffort('');
  };

  /** 저장할 코덱스 `provider` — 바닥은 지금 스토어 값이다(연 시점 사본이면 왕복이 갱신한 토큰 값이 뒤로 간다). */
  const buildCodexProvider = useCallback((): AgentProvider | undefined => {
    const live = useGraphStore.getState().agentConfigs[agentId]?.[isCodexCmd ? 'cmdProvider' : 'provider'] ?? provider;
    if (!live) return undefined;
    const picked = codexModels?.models.find((m) => m.slug === codexModelId);
    const next: AgentProvider = { ...live, kind: 'codex-cli', modelId: codexModelId };
    Object.assign(next, codexAdvanced);
    next.codexTools = codexTools;
    if (picked?.displayName) next.modelName = picked.displayName;
    else if (codexModelId !== live.modelId) delete next.modelName;
    // 빈 값은 "안 정함"이라 키 자체를 없앤다 — 빈 문자열을 실으면 `-c` 오버라이드가 빈 값으로 붙는다.
    if (codexEffort) next.reasoningEffort = codexEffort;
    else delete next.reasoningEffort;
    if (codexWebSearch) next.webSearch = codexWebSearch as AgentProvider['webSearch'];
    else delete next.webSearch;
    if (codexVerbosity) next.modelVerbosity = codexVerbosity as AgentProvider['modelVerbosity'];
    else delete next.modelVerbosity;
    if (codexNetwork) next.networkAccess = codexNetwork === 'true';
    else delete next.networkAccess;
    return next;
  }, [agentId, provider, isCodexCmd, codexModelId, codexEffort, codexModels, codexWebSearch, codexVerbosity, codexNetwork, codexTools, codexAdvanced]);

  return {
    codexModelId, codexEffort, setCodexEffort, codexAdvanced, setCodexAdvanced, codexWebSearch, setCodexWebSearch,
    codexTools, setCodexTools, codexVerbosity, setCodexVerbosity, codexNetwork, setCodexNetwork, codexModelOptions,
    codexEffortOptions, codexParentProvider, codexInheritedFor, handleCliKindChange, handleCodexModelChange,
    buildCodexProvider,
  };
}
